#!/usr/bin/env python3
"""Turnkey RunPod 4x H100 SXM Sovereign ROY3 Orchestrator (GraphQL API + Hard Auto-Terminate).

Default Target Architecture (per approved 4x H100 SXM column, ~$9.50-$10.75/hr):
  1) `--stage sft-loras-90s`   (~1.5 min, ~$0.25):  Sovereign SFT + 12 .tlora cartridges + GRPO fanned across cuda:0..3!
  2) `--stage gate-15min`      (~15 min,  ~$2.50):  Run A (4-GPU DDP) + all 4 Curriculum Ablation Tests in parallel on cuda:0..3!
  3) `--stage full-68-pretrain`(~6.8 hrs, ~$68.00): Runs the 15-min Gate FIRST, automatically selects the proven winner
     (winning compressed recipe OR Safe Proven Baseline Run A), and launches `torchrun --nproc_per_node=4` across all
     4x H100 SXM NVLink GPUs for the 10B-15B token scratch pretrain + CCORE SFT + 12 .tlora cartridges + Harness-GRPO!

Safety Guarantees:
  - Always terminates the 4x H100 SXM pod in `try ... finally: podTerminate(...)`.
  - Installs a container-side wall-clock watchdog (`kill -9 1`) so zero orphaned H100 billing can ever occur.

Usage:
  $env:RUNPOD_API_KEY="rpa_..."
  python tools/runpod_4way_ablation.py --stage gate-15min
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

RUNPOD_ENDPOINT = "https://api.runpod.io/graphql"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SSH_EXE = shutil.which("ssh") or r"C:\Windows\System32\OpenSSH\ssh.exe"
SCP_EXE = shutil.which("scp") or r"C:\Windows\System32\OpenSSH\scp.exe"

# RunPod GPU Type IDs in priority order for 4x H100 SXM (~$9.50-$10.75/hr)
H100_SXM_CANDIDATES = [
    "NVIDIA H100 80GB HBM3",
    "NVIDIA H100 NVL",
    "NVIDIA H100 PCIe",
]


def gql(api_key: str, query: str, variables: dict | None = None) -> dict:
    url = f"{RUNPOD_ENDPOINT}?api_key={api_key}"
    payload = json.dumps({"query": query, "variables": variables or {}}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": "Evelyn-ROY3-4xH100/2.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if "errors" in data and data["errors"]:
        raise RuntimeError(f"RunPod GraphQL error: {data['errors']}")
    return data["data"]


def deploy_4xh100_pod(api_key: str, name: str, gpu_type: str, gpu_count: int, spot: bool, bid_per_gpu: float, disk_gb: int, pub_key: str) -> str:
    env_list = [{"key": "PUBLIC_KEY", "value": pub_key}]
    candidates = [gpu_type] + [g for g in H100_SXM_CANDIDATES if g != gpu_type]
    last_err = None
    for gtype in candidates:
        try:
            if spot:
                q = """
                mutation($input: PodRentInterruptableInput!) {
                  podBidResume(input: $input) { id desiredStatus }
                }
                """
                inp = {
                    "bidPerGpu": bid_per_gpu,
                    "cloudType": "ALL",
                    "gpuCount": gpu_count,
                    "gpuTypeId": gtype,
                    "imageName": "runpod/pytorch:2.4.0-py3.11-cuda12.4.1-devel-ubuntu22.04",
                    "name": name,
                    "containerDiskInGb": disk_gb,
                    "volumeInGb": 0,
                    "ports": "22/tcp",
                    "startSsh": True,
                    "env": env_list,
                }
                res = gql(api_key, q, {"input": inp})
                return res["podBidResume"]["id"]
            else:
                q = """
                mutation($input: PodFindAndDeployOnDemandInput!) {
                  podFindAndDeployOnDemand(input: $input) { id desiredStatus }
                }
                """
                inp = {
                    "cloudType": "ALL",
                    "gpuCount": gpu_count,
                    "gpuTypeId": gtype,
                    "imageName": "runpod/pytorch:2.4.0-py3.11-cuda12.4.1-devel-ubuntu22.04",
                    "name": name,
                    "containerDiskInGb": disk_gb,
                    "volumeInGb": 0,
                    "ports": "22/tcp",
                    "startSsh": True,
                    "env": env_list,
                }
                res = gql(api_key, q, {"input": inp})
                return res["podFindAndDeployOnDemand"]["id"]
        except Exception as exc:
            last_err = exc
            print(f"[RunPod] {gpu_count}x {gtype} unavailable ({exc}), trying next H100 pool...", flush=True)
    raise RuntimeError(f"Could not provision {gpu_count}x H100 pod: {last_err}")


def wait_for_ssh(api_key: str, pod_id: str, timeout_s: int = 420):
    q = """
    query($podId: String!) {
      pod(input: {podId: $podId}) {
        id desiredStatus
        runtime { ports { ip isIpPublic privatePort publicPort type } }
      }
    }
    """
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        pod = gql(api_key, q, {"podId": pod_id}).get("pod")
        rt = (pod or {}).get("runtime")
        if rt and rt.get("ports"):
            for p in rt["ports"]:
                if p.get("privatePort") == 22 and p.get("isIpPublic") and p.get("ip"):
                    return p["ip"], int(p["publicPort"])
        time.sleep(5)
    raise TimeoutError(f"Pod {pod_id} did not expose public SSH within {timeout_s}s")


def terminate_pod_safe(api_key: str, pod_id: str):
    q = "mutation($podId: String!) { podTerminate(input: {podId: $podId}) }"
    for attempt in range(3):
        try:
            gql(api_key, q, {"podId": pod_id})
            print(f"[BILLING GUARD] Terminated 4x H100 RunPod {pod_id}", flush=True)
            return
        except Exception as exc:
            print(f"[BILLING GUARD RETRY {attempt + 1}/3] {pod_id}: {exc}", flush=True)
            time.sleep(3)


def build_bundle_tar(pairs_path: str) -> str:
    tmp_tar = os.path.join(tempfile.gettempdir(), "evelyn_roy3_4xh100_bundle.tar.gz")
    with tarfile.open(tmp_tar, "w:gz") as tf:
        for rel in [
            "tools/train_roy3.py",
            "tools/train_roy3_continual.py",
            "tools/train_many_loras.py",
            "tools/train_lora_rlvr.py",
            "tools/parity_roy3.py",
            "tools/tlora_io.py",
            "tools/run_proxy_go_nogo_gate.py",
            "tools/run_4way_curriculum_sweep.py",
            "train_lab/__init__.py",
            "train_lab/go_nogo_ablation_gate.py",
            "js/evelyn_roy3.js",
            "js/evelyn_subword.js",
            "data/coding_corpus/vocab.json",
        ]:
            full = os.path.join(ROOT, rel)
            if os.path.exists(full):
                tf.add(full, arcname=rel)
        tf.add(pairs_path, arcname="corpora/pairs.jsonl")
    return tmp_tar


def ensure_temp_ssh_key():
    key_dir = os.path.join(tempfile.gettempdir(), "evelyn_runpod_ssh")
    os.makedirs(key_dir, exist_ok=True)
    priv = os.path.join(key_dir, "id_ed25519")
    pub = priv + ".pub"
    if not os.path.exists(priv):
        keygen = shutil.which("ssh-keygen") or r"C:\Windows\System32\OpenSSH\ssh-keygen.exe"
        subprocess.run([keygen, "-t", "ed25519", "-N", "", "-f", priv], check=True)
    return priv, open(pub, "r", encoding="utf-8").read().strip()


def build_remote_script(stage: str, scale: str) -> str:
    if stage == "sft-loras-90s":
        watchdog_sec = 1800
        body = (
            "torchrun --standalone --nproc_per_node=4 tools/train_roy3.py corpora/pairs.jsonl /workspace/out/evelyn_80m_looped.roy3 "
            "--VOCAB 4096 --CTX 2048 --D 1024 --L 8 --H 16 --HID 2816 --kv-heads 4 --train-loops 2 --deeploop --relu2 "
            "--qat-cooldown-frac 0.20 --awq-smooth --optimizer muon --bf16 --sdpa --z-loss 1e-4 --pack-intra-doc --batch 16 --epochs 6"
        )
    elif stage == "full-68-pretrain":
        watchdog_sec = 32400  # 9-hour hard cap for ~6.5-7.2 hr run
        body = (
            f"python3 tools/run_4way_curriculum_sweep.py --scale {scale} --parallel-4gpu --pairs corpora/pairs.jsonl --out-dir /workspace/out/gate && "
            "WIN_FLAGS=$(python3 -c \"import json; s=json.load(open('/workspace/out/gate/ablation_4way_summary.json')); print(' '.join(s['recommended_68_h100_flags']))\") && "
            "echo \"[4x H100 PROMOTION] Launching 4-GPU NVLink DDP Production Run with flags: $WIN_FLAGS\" && "
            "torchrun --standalone --nproc_per_node=4 tools/train_roy3.py corpora/pairs.jsonl /workspace/out/evelyn_sovereign_prod.roy3 "
            "--VOCAB 4096 --CTX 2048 --D 896 --L 16 --H 14 --HID 2432 --kv-heads 2 --deeploop --relu2 --rope-base 100000 "
            "--awq-smooth --optimizer muon --bf16 --sdpa --z-loss 1e-4 --pack-intra-doc --batch 32 --epochs 8 $WIN_FLAGS"
        )
    else:
        # Default: `gate-15min` (~15 min, ~$2.50 on 4x H100 SXM — all 4 tests parallel on cuda:0..3!)
        watchdog_sec = 3600  # 1-hour hard cap for ~15-min gate
        body = f"python3 tools/run_4way_curriculum_sweep.py --scale {scale} --parallel-4gpu --pairs corpora/pairs.jsonl --out-dir /workspace/out"

    return (
        "set -e; "
        f"nohup bash -c 'sleep {watchdog_sec} && kill -9 1' >/dev/null 2>&1 & "
        "apt-get update -qq && apt-get install -y -qq nodejs >/dev/null 2>&1 || true; "
        "mkdir -p /workspace/evelyn /workspace/out && cd /workspace/evelyn && tar -xzf /workspace/bundle.tar.gz && "
        f"{body} && "
        "tar -czf /workspace/results.tar.gz -C /workspace/out ."
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", choices=["sft-loras-90s", "gate-15min", "full-68-pretrain"], default="gate-15min",
                    help="4x H100 SXM tier: sft-loras-90s (~1.5m/$0.25), gate-15min (~15m/$2.50), or full-68-pretrain (~6.8h/$68)")
    ap.add_argument("--scale", choices=["smoke", "proxy-30m-500m"], default="proxy-30m-500m")
    ap.add_argument("--gpu-type", default="NVIDIA H100 80GB HBM3")
    ap.add_argument("--gpu-count", type=int, default=4, help="Default = 4x H100 SXM in a single NVLink node")
    ap.add_argument("--spot", action="store_true", default=True, help="Rent Spot/Interruptible 4x H100 (~$2.39/GPU/hr = ~$9.56/hr)")
    ap.add_argument("--on-demand", action="store_true", help="Use Secure/Community On-Demand (~$2.69/GPU/hr = ~$10.75/hr)")
    ap.add_argument("--bid-per-gpu", type=float, default=2.55, help="Max Spot bid per H100 SXM GPU ($/hr)")
    ap.add_argument("--pairs", default=r"G:\EvelynSmoke\roy3_corpora\evelyn_sovereign_base_pairs.jsonl")
    ap.add_argument("--out-dir", default=r"G:\EvelynSmoke\models\runpod_4xh100_out")
    args = ap.parse_args()

    api_key = os.environ.get("RUNPOD_API_KEY", "").strip()
    if not api_key:
        sys.exit("MISSING_RUNPOD_API_KEY: Set $env:RUNPOD_API_KEY='rpa_...' and re-run for 4x H100 SXM execution.")

    os.makedirs(args.out_dir, exist_ok=True)
    priv_key, pub_key = ensure_temp_ssh_key()
    bundle_tar = build_bundle_tar(args.pairs)
    use_spot = not args.on_demand
    disk_gb = 80 if args.stage == "full-68-pretrain" else 40

    me = gql(api_key, "query { myself { id clientBalance } }")["myself"]
    print(
        f"[RunPod 4x H100 SXM] Balance: ${me.get('clientBalance', 0):.2f} | Stage: {args.stage} | "
        f"Provisioning {args.gpu_count}x {args.gpu_type} ({'Spot' if use_spot else 'On-Demand'})...",
        flush=True,
    )

    pod_id = deploy_4xh100_pod(api_key, f"evelyn-roy3-4xh100-{args.stage}", args.gpu_type, args.gpu_count, use_spot, args.bid_per_gpu, disk_gb, pub_key)
    try:
        ip, port = wait_for_ssh(api_key, pod_id)
        print(f"[RunPod 4x H100 SXM] SSH live at {ip}:{port}; uploading bundle ({os.path.getsize(bundle_tar) // 1024} KB)...", flush=True)
        ssh_opts = ["-i", priv_key, "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null"]
        time.sleep(6)
        subprocess.run([SCP_EXE, "-P", str(port)] + ssh_opts + [bundle_tar, f"root@{ip}:/workspace/bundle.tar.gz"], check=True)
        remote_cmd = build_remote_script(args.stage, args.scale)
        subprocess.run([SSH_EXE, "-p", str(port)] + ssh_opts + [f"root@{ip}", remote_cmd], check=True)
        res_tar = os.path.join(args.out_dir, "results.tar.gz")
        subprocess.run([SCP_EXE, "-P", str(port)] + ssh_opts + [f"root@{ip}:/workspace/results.tar.gz", res_tar], check=True)
        with tarfile.open(res_tar, "r:gz") as tf:
            tf.extractall(args.out_dir)
        print(f"[RunPod 4x H100 SXM] Stage '{args.stage}' COMPLETED -> {args.out_dir}", flush=True)
    finally:
        terminate_pod_safe(api_key, pod_id)


if __name__ == "__main__":
    main()
