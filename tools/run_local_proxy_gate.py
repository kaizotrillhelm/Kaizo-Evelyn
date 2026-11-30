#!/usr/bin/env python3
"""Runs the < 15 min Mandatory Pre-Scale Proxy Gate on local RTX 3090 + RTX 4060 Ti in parallel:
  - RTX 3090 (24 GB): warm-starts kaizo_60m.roy3 (+ exports 0.5x micro slice) on kaizo_comp_train.jsonl
  - RTX 4060 Ti (16 GB): warm-starts phillips_pp_60m.roy3, evelyn_60m.roy3, and candor_60m.roy3 sequentially
"""
import os
import subprocess
import sys
import time
import torch
from pathlib import Path

ROOT = Path(r"E:\AtlantisHyperEngine\Evelyn_2026-11-22")
PY = r"G:\conda_envs\3dwithtrellis\python.exe"
TOK = str(ROOT / "models" / "quartet_3loop_8k" / "quartet_vocab8192_bpe.json")
DATA = ROOT / "data" / "quartet_compositional_8k"
BASE_DIR = ROOT / "models" / "quartet_3loop_8k"
OUT_DIR = ROOT / "models" / "proxy_gate_2026-11-29"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def pick_gpu_indices() -> tuple[int, int]:
    idx_3090, idx_4060 = 0, (1 if torch.cuda.device_count() > 1 else 0)
    for i in range(torch.cuda.device_count()):
        nm = torch.cuda.get_device_name(i)
        if "3090" in nm:
            idx_3090 = i
        elif "4060" in nm:
            idx_4060 = i
    return idx_3090, idx_4060


def spawn_train(name: str, cuda_idx: int, pairs: Path, resume_roy3: Path, out_roy3: Path, ctx: int, max_tgt: int, batch: int, ga: int, epochs: int, lr: str, muon_lr: str, extra: list[str]) -> tuple[subprocess.Popen, Path]:
    log_p = OUT_DIR / f"{name}.log"
    cmd = [
        PY, "-u", str(ROOT / "tools" / "train_roy3.py"),
        str(pairs), str(out_roy3),
        "--resume", str(resume_roy3),
        "--tokenizer", TOK, "--VOCAB", "8192", "--CTX", str(ctx),
        "--D", "768", "--L", "12", "--H", "12", "--HID", "2048", "--kv-heads", "4",
        "--max-target-tokens", str(max_tgt),
        "--train-loops", "3", "--banach-align", "--banach-gamma", "0.75", "--banach-weight", "0.03",
        "--relu2", "--optimizer", "muon", "--lr", lr, "--muon-lr", muon_lr,
        "--warmup-steps", "20", "--decay-frac", "0.50", "--ema", "0.99",
        "--bf16", "--sdpa", "--length-bucket", "--z-loss", "1e-4",
        "--batch", str(batch), "--grad-accum", str(ga), "--epochs", str(epochs),
        "--val-frac", "0.03", "--seed", "2026", "--cuda-device", str(cuda_idx),
    ] + extra
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    lf = open(log_p, "w", encoding="utf-8")
    proc = subprocess.Popen(cmd, cwd=str(ROOT), env=env, stdout=lf, stderr=subprocess.STDOUT)
    return proc, log_p


def main() -> None:
    t0 = time.time()
    idx_3090, idx_4060 = pick_gpu_indices()
    print(f"[PROXY GATE] PyTorch cuda:{idx_3090}={torch.cuda.get_device_name(idx_3090)} | cuda:{idx_4060}={torch.cuda.get_device_name(idx_4060)}", flush=True)

    p_kaizo, log_kaizo = spawn_train(
        "kaizo_60m_proxy", idx_3090,
        DATA / "kaizo_comp_train.jsonl",
        BASE_DIR / "kaizo_60m.roy3",
        OUT_DIR / "kaizo_60m.roy3",
        ctx=8192, max_tgt=1800, batch=4, ga=3, epochs=2, lr="9e-4", muon_lr="0.006",
        extra=["--grad-ckpt", "--matryoshka", "--matryoshka-width", "0.5", "--export-micro", str(OUT_DIR / "kaizo_60m_micro.roy3")],
    )

    gpu1_jobs = [
        ("phillips_pp_60m", DATA / "phillips_comp_train.jsonl", BASE_DIR / "phillips_pp_60m.roy3", OUT_DIR / "phillips_pp_60m.roy3", 4096, 450, 8, 2, 2),
        ("evelyn_60m", DATA / "evelyn_comp_train.jsonl", BASE_DIR / "evelyn_60m.roy3", OUT_DIR / "evelyn_60m.roy3", 4096, 450, 8, 2, 2),
        ("candor_60m", DATA / "candor_comp_train.jsonl", BASE_DIR / "candor_60m.roy3", OUT_DIR / "candor_60m.roy3", 4096, 450, 8, 2, 2),
    ]

    for slug, pairs, res_p, out_p, ctx, mtgt, bsz, ga, ep in gpu1_jobs:
        ts = time.time()
        print(f"  [4060 Ti] START {slug}...", flush=True)
        # Note: phillips/evelyn/candor base models have nominal CTX=4096 in header, so pass ctx=4096!
        pr, lg = spawn_train(slug + "_proxy", idx_4060, pairs, res_p, out_p, 4096, mtgt, bsz, ga, ep, "9e-4", "0.006", ["--no-threejs"])
        rc = pr.wait()
        print(f"  [4060 Ti] DONE {slug} rc={rc} in {time.time() - ts:.1f}s (log={lg})", flush=True)
        if rc != 0:
            print(Path(lg).read_text(encoding="utf-8")[-2000:], flush=True)
            p_kaizo.kill()
            sys.exit(rc)

    print("  [3090] Waiting for kaizo_60m_proxy...", flush=True)
    rc_k = p_kaizo.wait()
    print(f"  [3090] DONE kaizo_60m_proxy rc={rc_k} in {time.time() - t0:.1f}s (log={log_kaizo})", flush=True)
    if rc_k != 0:
        print(Path(log_kaizo).read_text(encoding="utf-8")[-2000:], flush=True)
        sys.exit(rc_k)

    print(f"[PROXY GATE] ALL 4 MODELS + MICRO SLICE COMPLETE IN {time.time() - t0:.1f}s!", flush=True)


if __name__ == "__main__":
    main()
