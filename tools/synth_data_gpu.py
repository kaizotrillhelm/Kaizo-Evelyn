#!/usr/bin/env python3
"""tools/synth_data_gpu.py - Evelyn Seed-to-Synthetic Data Forge & Adaptive GPU Trainer.

Bridges js/evelyn_synth_data.js with PyTorch CUDA training so Evelyn can take ANY seed
dataset (.jsonl, .json, .csv, .tsv, .txt, .md), synthesize realistic verified training
data across her features, optionally amplify rollouts on GPU from an existing .roy3 model,
and train .roy3 / .tlora models on either:
  - `--gpu own`          : Evelyn's own baseline local GPU (e.g. RTX 4060 Ti 16GB, or single card)
  - `--gpu stronger`     : Stronger local GPU (e.g. RTX 3090 24GB with larger dims, BF16, Muon)
  - `--gpu dual`         : Multi-GPU pool across both cards (`train_roy3.py --dual`)
  - `--gpu cloud-bundle` : Turnkey A100/H100 bundle with mandatory <20-min proxy gate script
  - `--gpu cpu`          : CPU / zero-dep fallback

Hard Safety & Canon Guarantees (AGENTS.md & CLAUDE.md):
  - Exclusively ROY3 (.roy3 + .tlora); never legacy .tny3.
  - Mandatory CCORE Three.js mix (or explicit fallback report when drive is unmounted).
  - Exact `CandOR` / `Dr. CandOR` spelling, 0 commercial audio/synth brand leaks, 0 held-out leaks.
  - Zero blind >=1h GPU runs: enforces <20-min proxy proof gate before any 1+ hour run.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
JS_DIR = ROOT / "js"
NODE_EXE = shutil.which("node") or "node"


def _find_cuda_python() -> str | None:
    """Locate a Python interpreter on this workstation with CUDA-enabled PyTorch."""
    env_py = os.environ.get("EVELYN_CUDA_PYTHON")
    home = Path.home()
    candidates = [
        env_py,
        str(home / ".conda" / "envs" / "musicgen" / "python.exe"),
        str(home / ".conda" / "envs" / "storyline" / "python.exe"),
        str(home / ".conda" / "envs" / "tooncrafter" / "python.exe"),
    ]
    seen = set()
    for cand in candidates:
        if not cand or cand in seen:
            continue
        seen.add(cand)
        if not os.path.isfile(cand):
            continue
        if os.path.normcase(os.path.abspath(cand)) == os.path.normcase(os.path.abspath(sys.executable)):
            continue
        try:
            probe = subprocess.run(
                [cand, "-c", "import torch; raise SystemExit(0 if torch.cuda.is_available() else 1)"],
                capture_output=True,
                timeout=12,
            )
            if probe.returncode == 0:
                return cand
        except Exception:
            continue
    return None


def maybe_reexec_for_cuda(argv: list[str]) -> None:
    """If the caller requested GPU training and current Python lacks CUDA, hop to CUDA Python."""
    if os.environ.get("_EVELYN_CUDA_REEXEC") == "1":
        return
    want_gpu = True
    for i, tok in enumerate(argv):
        if tok == "--gpu" and i + 1 < len(argv):
            if argv[i + 1].lower() in ("cpu", "cloud-bundle", "none"):
                want_gpu = False
        elif tok.startswith("--gpu="):
            if tok.split("=", 1)[1].lower() in ("cpu", "cloud-bundle", "none"):
                want_gpu = False
        elif tok == "--no-cuda-reexec":
            return
    if not want_gpu:
        return
    try:
        import torch
        if torch.cuda.is_available():
            return
    except Exception:
        pass
    cuda_py = _find_cuda_python()
    if cuda_py:
        env = dict(os.environ)
        env["_EVELYN_CUDA_REEXEC"] = "1"
        res = subprocess.run([cuda_py, str(Path(__file__).resolve()), *argv], env=env)
        raise SystemExit(res.returncode)


def discover_gpus() -> list[dict]:
    """Return all CUDA GPUs sorted from modest ('own') to strongest ('stronger')."""
    try:
        import torch
    except Exception:
        return []
    if not torch.cuda.is_available():
        return []
    gpus = []
    for idx in range(torch.cuda.device_count()):
        props = torch.cuda.get_device_properties(idx)
        total_mb = int(props.total_memory // (1024 * 1024))
        try:
            free_b, _ = torch.cuda.mem_get_info(idx)
            free_mb = int(free_b // (1024 * 1024))
        except Exception:
            free_mb = total_mb
        # Score combines VRAM (primary capacity ceiling) + SM count
        score = total_mb + int(getattr(props, "multi_processor_count", 0)) * 64
        gpus.append({
            "cuda_index": idx,
            "name": props.name,
            "total_mb": total_mb,
            "free_mb": free_mb,
            "sm_count": int(getattr(props, "multi_processor_count", 0)),
            "major": int(props.major),
            "minor": int(props.minor),
            "bf16": bool(props.major >= 8),
            "score": score,
        })
    gpus.sort(key=lambda g: (g["score"], g["free_mb"]))
    return gpus


def select_hardware_target(gpu_arg: str, gpus: list[dict], row_count: int) -> dict:
    """Resolve `own`, `stronger`, `dual`, `cloud-bundle`, `cpu`, or `auto` onto concrete device & dims."""
    choice = (gpu_arg or "auto").lower().strip()
    if choice == "auto":
        if not gpus:
            choice = "cpu"
        elif row_count > 1200 and len(gpus) >= 2:
            choice = "stronger"
        else:
            choice = "own"

    if choice == "cloud-bundle":
        return {
            "tier": "stronger_cloud_gpu",
            "device": "cloud_bundle_only",
            "cuda_indices": [],
            "dual": False,
            "dual_share": 0.5,
            "bf16": True,
            "dims": {"D": 512, "L": 12, "H": 8, "HID": 1536, "CTX": 2048, "batch": 32, "lr": 8e-4},
            "gpu_summary": "Cloud Stronger GPU Bundle (A100/H100 target, proxy-gated)",
        }

    if not gpus or choice == "cpu":
        return {
            "tier": "cpu",
            "device": "cpu",
            "cuda_indices": [],
            "dual": False,
            "dual_share": 0.5,
            "bf16": False,
            "dims": {"D": 64, "L": 2, "H": 4, "HID": 128, "CTX": 256, "batch": 8, "lr": 2e-3},
            "gpu_summary": "CPU fallback (0 CUDA devices selected)",
        }

    if choice in ("dual", "multi") and len(gpus) >= 2:
        # Order strongest first for dual-share calculation (cuda:0 vs cuda:1 in PyTorch)
        by_idx = {g["cuda_index"]: g for g in gpus}
        g0 = by_idx.get(0, gpus[-1])
        g1 = by_idx.get(1, gpus[0])
        share0 = round(max(0.25, min(0.75, g0["total_mb"] / max(1, g0["total_mb"] + g1["total_mb"]))), 2)
        return {
            "tier": "dual_local_gpu",
            "device": "cuda:0,1",
            "cuda_indices": [g0["cuda_index"], g1["cuda_index"]],
            "dual": True,
            "dual_share": share0,
            "bf16": bool(g0["bf16"] and g1["bf16"]),
            "dims": {"D": 256, "L": 6, "H": 8, "HID": 768, "CTX": 1024, "batch": 16, "lr": 1.2e-3},
            "gpu_summary": f"Dual CUDA GPUs: cuda:0 {g0['name']} ({g0['total_mb']} MiB) + cuda:1 {g1['name']} ({g1['total_mb']} MiB), share={share0}",
        }

    if choice in ("stronger", "stronger-gpu", "strong"):
        picked = gpus[-1]  # Highest VRAM + SM score (e.g. RTX 3090 24GB)
        tier_name = "stronger_local_gpu"
        dims = {"D": 256, "L": 6, "H": 8, "HID": 768, "CTX": 1024, "batch": 12, "lr": 1.2e-3}
    else:
        picked = gpus[0]   # Baseline / own GPU (e.g. RTX 4060 Ti 16GB when 2 cards exist, or sole GPU)
        tier_name = "own_gpu"
        dims = {"D": 128, "L": 4, "H": 4, "HID": 384, "CTX": 512, "batch": 8, "lr": 1.5e-3}

    return {
        "tier": tier_name,
        "device": f"cuda:{picked['cuda_index']}",
        "cuda_indices": [picked["cuda_index"]],
        "dual": False,
        "dual_share": 0.5,
        "bf16": picked["bf16"],
        "dims": dims,
        "picked_gpu": picked,
        "gpu_summary": f"cuda:{picked['cuda_index']} {picked['name']} ({picked['total_mb']} MiB total, {picked['free_mb']} MiB free)",
    }


def run_node_synth_forge(
    seed_text: str,
    out_dir: Path,
    count: int | None,
    multiplier: float,
    features: str,
    seed_num: int,
    include_threejs: bool,
    gpu_tier_hint: str,
) -> dict:
    """Invoke js/evelyn_synth_data.js to profile the seed and build verified synthetic JSONLs + bundle."""
    out_dir.mkdir(parents=True, exist_ok=True)
    seed_tmp = out_dir / "_raw_seed_input.txt"
    seed_tmp.write_text(seed_text, encoding="utf-8")
    summary_json = out_dir / "_forge_summary.json"

    js_code = r"""
const fs = require("fs");
const path = require("path");
const SD = require(process.argv[1]);
const seedPath = process.argv[2];
const outDir = process.argv[3];
const opts = JSON.parse(process.argv[4]);
const raw = fs.readFileSync(seedPath, "utf8");
const synth = SD.generateSyntheticDataset(raw, {
  count: opts.count || undefined,
  multiplier: opts.multiplier,
  features: opts.features,
  seed: opts.seed,
  includeThreeJsMix: opts.includeThreeJsMix
});
const bundle = SD.buildStrongerGpuBundle(synth, {
  outDir: outDir,
  gpuTier: opts.gpuTier
});
fs.writeFileSync(process.argv[5], JSON.stringify({
  seedFormat: synth.profile.format,
  seedPairs: synth.profile.seedPairCount,
  seedTabularRows: synth.profile.seedTabularCount,
  detectedFeatures: synth.profile.detectedFeatures,
  syntheticCount: synth.syntheticRows.length,
  trainCount: synth.trainRows.length,
  valCount: synth.valRows.length,
  stats: synth.stats,
  loraManifest: bundle.manifest,
  gpuPlan: bundle.plan
}, null, 2));
"""
    opts_payload = json.dumps({
        "count": count,
        "multiplier": multiplier,
        "features": features,
        "seed": seed_num,
        "includeThreeJsMix": include_threejs,
        "gpuTier": gpu_tier_hint,
    })
    proc = subprocess.run(
        [NODE_EXE, "-e", js_code, str(JS_DIR / "evelyn_synth_data.js"), str(seed_tmp), str(out_dir), opts_payload, str(summary_json)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    try:
        seed_tmp.unlink()
    except OSError:
        pass
    if proc.stderr.strip():
        print("[SynthForge-JS]", proc.stderr.strip(), flush=True)
    return json.loads(summary_json.read_text(encoding="utf-8"))


def amplify_with_gpu_roy3(
    base_roy3_path: Path,
    tokenizer_path: Path | None,
    train_jsonl: Path,
    device_str: str,
    rollout_count: int = 12,
    seed_num: int = 2026,
) -> int:
    """Optional GPU-accelerated SelfWrite rollout amplification using an existing .roy3 model."""
    import torch
    sys.path.insert(0, str(HERE))
    import train_roy3 as t3
    import train_roy3_continual as tc

    model = tc.load_roy3_weights(str(base_roy3_path), device_str)
    model.eval()
    tok = t3.load_tokenizer(str(tokenizer_path)) if (tokenizer_path and tokenizer_path.is_file()) else None

    rows = [json.loads(ln) for ln in train_jsonl.read_text(encoding="utf-8").splitlines() if ln.strip()]
    if not rows:
        return 0

    candidates = []
    torch.manual_seed(seed_num)
    with torch.no_grad():
        for idx in range(min(rollout_count, len(rows))):
            r = rows[idx]
            prompt = r["prompt"]
            p_ids = tok.encode(prompt) if tok is not None else t3.encode_tokens(prompt, model.VOCAB)
            p_ids = p_ids[: max(16, model.CTX - 96)] + [1]
            x = torch.tensor([p_ids], dtype=torch.long, device=device_str)
            out_ids = []
            for _ in range(64):
                if x.shape[1] >= model.CTX:
                    break
                logits, _, _ = model(x)
                nxt_logits = logits[0, -1] / 0.65
                probs = torch.softmax(nxt_logits, dim=-1)
                nxt = int(torch.multinomial(probs, num_samples=1).item())
                if nxt == 1:
                    break
                if nxt >= 2:
                    out_ids.append(nxt)
                x = torch.cat([x, torch.tensor([[max(2, nxt)]], dtype=torch.long, device=device_str)], dim=1)
            if tok is not None:
                text = "".join(tok.vocab[i] if 0 <= i < len(tok.vocab) else "" for i in out_ids)
            else:
                text = bytes([i if 32 <= i < 127 else 32 for i in out_ids]).decode("ascii", errors="ignore")
            text = text.strip()
            if len(text) >= 8:
                candidates.append({
                    "prompt": prompt,
                    "target": text,
                    "heads": r.get("heads") or [0.4, 0.0, 0.2, 0.6, 1.0],
                    "feature": r.get("feature") or "seed_custom",
                    "group": "gpu_rollout",
                    "strategy": "gpu_roy3_selfwrite",
                })

    if not candidates:
        return 0

    # Verify every GPU-drafted candidate through EvelynSynthData.verifySyntheticPair!
    cand_file = train_jsonl.parent / "_gpu_cands.json"
    kept_file = train_jsonl.parent / "_gpu_kept.json"
    cand_file.write_text(json.dumps(candidates), encoding="utf-8")
    verify_js = r"""
const fs = require("fs");
const SD = require(process.argv[1]);
const cands = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const kept = cands.filter(c => SD.verifySyntheticPair(c).ok);
fs.writeFileSync(process.argv[3], JSON.stringify(kept));
"""
    subprocess.run(
        [NODE_EXE, "-e", verify_js, str(JS_DIR / "evelyn_synth_data.js"), str(cand_file), str(kept_file)],
        check=True,
    )
    kept = json.loads(kept_file.read_text(encoding="utf-8"))
    for tmp in (cand_file, kept_file):
        try:
            tmp.unlink()
        except OSError:
            pass
    if kept:
        with open(train_jsonl, "a", encoding="utf-8") as fb:
            for kr in kept:
                fb.write(json.dumps(kr) + "\n")
    return len(kept)


def verify_roy3_in_js_runtime(roy3_path: Path, tlora_path: Path | None = None) -> dict:
    """Verify that the trained .roy3 (and optional .tlora) loads & steps cleanly in js/evelyn_roy3.js."""
    probe_js = r"""
const fs = require("fs");
const T3 = require(process.argv[1]);
const mBuf = fs.readFileSync(process.argv[2]);
const m = new T3.Roy3Model();
const hdr = m.loadFromArrayBuffer(mBuf.buffer.slice(mBuf.byteOffset, mBuf.byteOffset + mBuf.byteLength));
let loraAttached = false;
if (process.argv[3] && fs.existsSync(process.argv[3])) {
  const lBuf = fs.readFileSync(process.argv[3]);
  m.attachLora(new Uint8Array(lBuf.buffer, lBuf.byteOffset, lBuf.byteLength));
  loraAttached = true;
}
const sample = m.think("Explain:", 16);
console.log(JSON.stringify({
  ok: m.loaded === true,
  magic: "ROY3",
  D: m.D,
  L: m.L,
  H: m.H,
  VOCAB: m.VOCAB,
  CTX: m.CTX,
  bytes: mBuf.length,
  loraAttached: loraAttached,
  samplePreview: String(sample || "").slice(0, 64)
}));
"""
    args = [NODE_EXE, "-e", probe_js, str(JS_DIR / "evelyn_roy3.js"), str(roy3_path)]
    if tlora_path and tlora_path.is_file():
        args.append(str(tlora_path))
    proc = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(proc.stdout.strip().splitlines()[-1])


def main() -> None:
    maybe_reexec_for_cuda(sys.argv[1:])

    ap = argparse.ArgumentParser(description="Evelyn Seed-to-Synthetic Data Forge & Own-vs-Stronger GPU Trainer")
    ap.add_argument("--seed-file", default=None, help="Path to seed dataset (.jsonl, .json, .csv, .tsv, .txt, .md)")
    ap.add_argument("--seed-text", default=None, help="Inline seed text / JSONL string when no file is given")
    ap.add_argument("--out-dir", default=str(ROOT / "data" / "synth_forge"), help="Output folder for synthetic corpus & bundle")
    ap.add_argument("--out-model", default=None, help="Output .roy3 model path (omit with --mode data-only)")
    ap.add_argument("--count", type=int, default=None, help="Exact number of synthetic pairs to generate")
    ap.add_argument("--multiplier", type=float, default=4.0, help="Synthetic expansion factor over seed count")
    ap.add_argument("--features", default="auto", help="Comma-separated features, 'auto', or 'all'")
    ap.add_argument("--no-threejs-mix", action="store_true", help="Disable mandatory Three.js mix (reports LEFT reason)")
    ap.add_argument("--gpu", default="auto", choices=["auto", "own", "stronger", "dual", "cloud-bundle", "cpu"],
                    help="Target compute tier: Evelyn's own GPU, a stronger GPU, dual GPUs, cloud bundle, or CPU")
    ap.add_argument("--mode", default="scratch", choices=["scratch", "continual", "lora", "data-only"],
                    help="Training mode: scratch .roy3, continual .roy3, skill .tlora suite, or data-only")
    ap.add_argument("--base-roy3", default=None, help="Existing .roy3 model for continual or lora mode")
    ap.add_argument("--amplify-from", default=None, help="Optional .roy3 model for GPU rollout SelfWrite amplification")
    ap.add_argument("--tokenizer", default=None, help="Optional CodeSubwordTokenizer vocab.json path")
    ap.add_argument("--epochs", type=int, default=None, help="Override training epochs")
    ap.add_argument("--D", type=int, default=None, help="Override model width D")
    ap.add_argument("--L", type=int, default=None, help="Override layer count L")
    ap.add_argument("--H", type=int, default=None, help="Override attention head count H")
    ap.add_argument("--HID", type=int, default=None, help="Override FFN hidden width HID")
    ap.add_argument("--CTX", type=int, default=None, help="Override context window CTX")
    ap.add_argument("--train-loops", type=int, default=2, help="Looped depth passes for ROY3")
    ap.add_argument("--seed", type=int, default=20261128, help="Deterministic RNG seed")
    ap.add_argument("--proxy-gate-passed", action="store_true", help="Confirm <20-min proxy gate passed for >=1h runs")
    ap.add_argument("--no-cuda-reexec", action="store_true", help="Do not auto-hop to conda CUDA Python")
    a = ap.parse_args()

    t0 = time.time()
    out_dir = Path(a.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if a.seed_file:
        seed_path = Path(a.seed_file).resolve()
        if not seed_path.is_file():
            raise SystemExit(f"Seed file not found: {seed_path}")
        seed_text = seed_path.read_text(encoding="utf-8")
    elif a.seed_text:
        seed_text = a.seed_text
    else:
        # Built-in compact multi-domain starter seed if none passed
        seed_text = "\n".join([
            json.dumps({"prompt": "Prepare 2 L of emergency WHO Oral Rehydration Solution (ORS):", "target": "Verified via [evelyn_med#0]: Mix sugar = 2 * 6 = 12 level teaspoons and salt = 2 * 0.5 = 1 level teaspoon in 2 L boiled cooled water."}),
            json.dumps({"prompt": "[CODE_JS] Write a pure ES5 function sumTriples(arr) summing numbers divisible by 3:", "target": "```js\nfunction sumTriples(arr) {\n  var s = 0;\n  for (var i = 0; i < arr.length; i++) if (arr[i] % 3 === 0) s += arr[i];\n  return s;\n}\n```"}),
        ])

    gpus = discover_gpus()
    tier_hint = {
        "own": "own_gpu",
        "stronger": "stronger_local_gpu",
        "dual": "stronger_local_gpu",
        "cloud-bundle": "stronger_cloud_gpu",
        "cpu": "webgpu_or_cpu",
        "auto": "stronger_local_gpu" if len(gpus) >= 2 else ("own_gpu" if gpus else "webgpu_or_cpu"),
    }[a.gpu]

    forge_info = run_node_synth_forge(
        seed_text=seed_text,
        out_dir=out_dir,
        count=a.count,
        multiplier=a.multiplier,
        features=a.features,
        seed_num=a.seed,
        include_threejs=not a.no_threejs_mix,
        gpu_tier_hint=tier_hint,
    )
    if a.no_threejs_mix:
        print("[CLAUDE.md Notice] LEFT: Three.js mix skipped by explicit --no-threejs-mix flag.", flush=True)

    hw = select_hardware_target(a.gpu, gpus, forge_info["trainCount"])
    train_jsonl = out_dir / "train_pairs.jsonl"

    amplified_added = 0
    if a.amplify_from and Path(a.amplify_from).is_file() and hw["tier"] not in ("stronger_cloud_gpu",):
        amp_dev = f"cuda:{hw['cuda_indices'][0]}" if hw["cuda_indices"] else "cpu"
        tok_p = Path(a.tokenizer).resolve() if a.tokenizer else None
        amplified_added = amplify_with_gpu_roy3(
            Path(a.amplify_from).resolve(), tok_p, train_jsonl, amp_dev, rollout_count=12, seed_num=a.seed
        )

    # Apply any explicit CLI dimension overrides
    dims = dict(hw["dims"])
    for key in ("D", "L", "H", "HID", "CTX"):
        val = getattr(a, key)
        if val is not None:
            dims[key] = int(val)
    epochs = int(a.epochs) if a.epochs is not None else (8 if hw["tier"] == "cpu" else 12)

    # Hard AGENTS.md Rule 1 guard against blind >=1h GPU runs
    est_sec = float(forge_info["gpuPlan"].get("estimatedSeconds") or 0.0)
    if est_sec >= 3600.0 and not a.proxy_gate_passed and a.mode != "data-only" and hw["tier"] != "stronger_cloud_gpu":
        raise SystemExit(
            f"HARD GATE BLOCKED (AGENTS.md Rule 1): Estimated run ({est_sec:.0f}s >= 1h) requires running a <20-min proxy "
            "and tools/prove_tangible_work_gate.js first, then passing --proxy-gate-passed."
        )

    result_report = {
        "pythonExecutable": sys.executable,
        "discoveredGpus": gpus,
        "selectedHardware": hw,
        "forgeSummary": forge_info,
        "gpuAmplifiedPairsAdded": amplified_added,
        "mode": a.mode,
        "trainJsonl": str(train_jsonl),
        "trainedArtifact": None,
        "jsRuntimeVerification": None,
    }

    if a.mode == "data-only" or hw["tier"] == "stronger_cloud_gpu":
        result_report["elapsedSec"] = round(time.time() - t0, 2)
        report_path = out_dir / "synth_run_report.json"
        report_path.write_text(json.dumps(result_report, indent=2), encoding="utf-8")
        print(json.dumps(result_report, indent=2), flush=True)
        return

    env = dict(os.environ)
    if hw["cuda_indices"] and not hw["dual"]:
        # Pin single-GPU runs ("own" vs "stronger") cleanly onto the exact chosen physical GPU!
        env["CUDA_VISIBLE_DEVICES"] = str(hw["cuda_indices"][0])

    tok_args = ["--tokenizer", str(Path(a.tokenizer).resolve())] if a.tokenizer else []
    vocab_size = 256
    if a.tokenizer and Path(a.tokenizer).is_file():
        vj = json.loads(Path(a.tokenizer).read_text(encoding="utf-8"))
        vocab_size = 256 + len(vj.get("extra") or [])

    if a.mode == "scratch":
        out_model = Path(a.out_model).resolve() if a.out_model else (out_dir / f"evelyn_synth_{hw['tier']}.roy3")
        out_model.parent.mkdir(parents=True, exist_ok=True)
        cmd = [
            sys.executable, str(HERE / "train_roy3.py"),
            str(train_jsonl), str(out_model),
            *tok_args,
            "--VOCAB", str(vocab_size),
            "--D", str(dims["D"]),
            "--L", str(dims["L"]),
            "--H", str(dims["H"]),
            "--HID", str(dims["HID"]),
            "--CTX", str(dims["CTX"]),
            "--epochs", str(epochs),
            "--batch", str(dims["batch"]),
            "--lr", str(dims["lr"]),
            "--train-loops", str(a.train_loops),
            "--max-target-tokens", "192",
            "--seed", str(a.seed % 100000),
        ]
        if hw["cuda_indices"]:
            cmd.append("--sdpa")
            if hw["bf16"]:
                cmd.append("--bf16")
            if hw["tier"] in ("stronger_local_gpu", "dual_local_gpu"):
                cmd.extend(["--optimizer", "muon"])
        if hw["dual"]:
            cmd.extend(["--dual", "--dual-share", str(hw["dual_share"])])

        print(f"[SynthTrain] Running on {hw['gpu_summary']}: {' '.join(cmd)}", flush=True)
        subprocess.run(cmd, env=env, check=True)
        js_ver = verify_roy3_in_js_runtime(out_model)
        result_report["trainedArtifact"] = str(out_model)
        result_report["jsRuntimeVerification"] = js_ver

    elif a.mode == "continual":
        if not a.base_roy3 or not Path(a.base_roy3).is_file():
            raise SystemExit("--mode continual requires --base-roy3 pointing to an existing .roy3 file")
        out_model = Path(a.out_model).resolve() if a.out_model else (out_dir / "evelyn_synth_continual.roy3")
        out_model.parent.mkdir(parents=True, exist_ok=True)
        cmd = [
            sys.executable, str(HERE / "train_roy3_continual.py"),
            str(train_jsonl), str(out_model),
            "--resume", str(Path(a.base_roy3).resolve()),
            "--epochs", str(epochs),
            "--batch", str(dims["batch"]),
            "--lr", str(min(1e-3, dims["lr"])),
            "--max-target-tokens", "192",
            *tok_args,
        ]
        print(f"[SynthContinual] Running on {hw['gpu_summary']}: {' '.join(cmd)}", flush=True)
        subprocess.run(cmd, env=env, check=True)
        js_ver = verify_roy3_in_js_runtime(out_model)
        result_report["trainedArtifact"] = str(out_model)
        result_report["jsRuntimeVerification"] = js_ver

    elif a.mode == "lora":
        if not a.base_roy3 or not Path(a.base_roy3).is_file():
            raise SystemExit("--mode lora requires --base-roy3 pointing to an existing .roy3 file")
        lora_root = out_dir / "skill_loras"
        lora_out = Path(a.out_model).resolve() if a.out_model else (lora_root / "out")
        lora_out.mkdir(parents=True, exist_ok=True)
        cuda_dev = "0" if hw["cuda_indices"] else "-1"
        cmd = [
            sys.executable, str(HERE / "train_many_loras.py"),
            str(lora_root), "-", str(Path(a.base_roy3).resolve()), str(lora_out), str(epochs),
            "--batch", str(dims["batch"]),
            "--cuda-device", cuda_dev,
            *tok_args,
        ]
        print(f"[SynthLoRA] Running on {hw['gpu_summary']}: {' '.join(cmd)}", flush=True)
        subprocess.run(cmd, env=env, check=True)
        built_tloras = sorted(lora_out.glob("*.tlora"))
        first_tlora = built_tloras[0] if built_tloras else None
        js_ver = verify_roy3_in_js_runtime(Path(a.base_roy3).resolve(), first_tlora)
        result_report["trainedArtifact"] = [str(p) for p in built_tloras]
        result_report["jsRuntimeVerification"] = js_ver

    result_report["elapsedSec"] = round(time.time() - t0, 2)
    report_path = out_dir / "synth_run_report.json"
    report_path.write_text(json.dumps(result_report, indent=2), encoding="utf-8")
    print(json.dumps(result_report, indent=2), flush=True)


if __name__ == "__main__":
    main()
