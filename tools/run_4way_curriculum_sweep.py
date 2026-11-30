#!/usr/bin/env python3
"""4-Recipe Curriculum Unstacking Sweep (Optimized for 4x H100 SXM Parallel Execution).

Tests all 4 candidate recipes against Run A (Safe Proven Baseline) to eliminate
triple-stack gradient interference on <250M scratch ROY3 models:
  - Test 1 (cuda:0 - staged_curriculum): BF16+Matryoshka(0..65%) -> Ternary Cooldown(35%) -> Late LayerSkip(80..100%, w=0.03)
  - Test 2 (cuda:1 - no_layerskip_r2):   BF16 -> Ternary Cooldown(35%) + Matryoshka 50% + R=2 (no LayerSkip, no R=3)
  - Test 3 (cuda:2 - matryoshka_75pct):  BF16 -> Ternary Cooldown(35%) + Matryoshka 75% (0.75x) + R=2
  - Test 4 (cuda:3 - distilled_triple):  Run A Teacher Logit-Distilled (--distill-from) + Ternary Cooldown(35%) + Matryoshka 50% + LayerSkip(0.03)

On a 4x H100 SXM pod (`--parallel-4gpu`), all 4 candidate recipes run simultaneously on
cuda:0, cuda:1, cuda:2, and cuda:3, completing the entire 500M-token gate in ~15 minutes (~$2.50)!
"""
import argparse
import concurrent.futures
import json
import os
import re
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

from train_lab.go_nogo_ablation_gate import (
    GoNoGoThresholds,
    ProxyRunMetrics,
    evaluate_go_nogo_gate,
    score_micro_generations,
)
from run_proxy_go_nogo_gate import probe_micro_roy3_generations

VAL_RE = re.compile(r"val_loss\s+([0-9]+\.[0-9]+)\s+val_bpb\s+([0-9]+\.[0-9]+)")


def parse_last_val(stdout_text: str):
    matches = VAL_RE.findall(stdout_text.replace("\r", "\n"))
    if not matches:
        return float("nan"), float("nan")
    return float(matches[-1][0]), float(matches[-1][1])


def run_one_candidate(key: str, cfg: dict, gpu_id: int, train_py: str, pairs: str, tok_args: list,
                      arch: list, pre: list, base_common: list, tokenizer_path: str | None,
                      out_dir: str, run_a_metrics: ProxyRunMetrics) -> tuple[str, dict, float]:
    out_full = os.path.join(out_dir, f"{key}_full.roy3")
    out_micro = os.path.join(out_dir, f"{key}_micro.roy3")
    print(f"=== [{key.upper()} on cuda:{gpu_id}] {cfg['title']} ===", flush=True)
    t0 = time.time()
    cmd = (
        [sys.executable, train_py, pairs, out_full]
        + tok_args + arch + pre + base_common
        + ["--cuda-device", str(gpu_id)]
        + cfg["flags"]
        + ["--export-micro", out_micro]
    )
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    dt = time.time() - t0
    vl, vb = parse_last_val(proc.stdout)
    samples = probe_micro_roy3_generations(out_micro, tokenizer_path)
    fl = score_micro_generations(samples)
    cand_m = ProxyRunMetrics(
        name=key,
        val_loss_nats=vl,
        val_bpb=vb,
        exported_bytes=os.path.getsize(out_full),
        micro_exported_bytes=os.path.getsize(out_micro),
        micro_json_parse_rate=round(fl["json_parse_rate"], 4),
        micro_3gram_rep_rate=round(fl["avg_3gram_rep_rate"], 4),
        micro_printable_ratio=round(fl["avg_printable_ratio"], 4),
        wall_seconds=round(dt, 2),
    )
    verdict = evaluate_go_nogo_gate(run_a_metrics, cand_m, GoNoGoThresholds())
    verdict["title"] = cfg["title"]
    verdict["gpu_id"] = gpu_id
    verdict["flags"] = cfg["flags"]
    verdict["micro_samples"] = samples
    with open(os.path.join(out_dir, f"{key}_verdict.json"), "w", encoding="utf-8") as f:
        json.dump(verdict, f, indent=2)
    print(f"  -> [{key} cuda:{gpu_id}] val_loss={vl:.4f} (delta={verdict['val_loss_gap_nats']:+.4f} nats vs Run A) | {verdict['decision']} | {dt:.1f}s", flush=True)
    return key, verdict, vl


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", choices=["smoke", "proxy-30m-500m"], default="proxy-30m-500m")
    ap.add_argument("--only-test", choices=["all", "run_a", "test_1", "test_2", "test_3", "test_4"], default="all")
    ap.add_argument("--parallel-4gpu", action="store_true", help="Assign test_1..test_4 simultaneously across cuda:0..3 on 4x H100 SXM (~15 min total)")
    ap.add_argument("--pairs", default=os.path.join(ROOT, "corpora", "pairs.jsonl"))
    ap.add_argument("--pretrain", default=None)
    ap.add_argument("--tokenizer", default=os.path.join(ROOT, "data", "coding_corpus", "vocab.json"))
    ap.add_argument("--out-dir", default=os.path.join(ROOT, "results", "ablation_4way"))
    ap.add_argument("--run-a-teacher", default=None, help="Existing Run A .roy3 to reuse without re-running Run A")
    ap.add_argument("--cuda-device", type=int, default=0)
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    train_py = os.path.join(ROOT, "tools", "train_roy3.py")
    tok_path = args.tokenizer if (args.tokenizer and os.path.exists(args.tokenizer)) else None
    tok_args = ["--tokenizer", tok_path] if tok_path else ["--VOCAB", "4096"]

    if args.scale == "proxy-30m-500m":
        arch = ["--CTX", "1024", "--D", "512", "--L", "8", "--H", "8", "--HID", "1408", "--kv-heads", "4", "--epochs", "16", "--batch", "32", "--max-target-tokens", "512"]
        pre_toks = os.environ.get("EVELYN_GATE_PRETRAIN_TOKENS", "150000000")
        pre = ["--pretrain", args.pretrain, "--tokens", pre_toks, "--also-sft"] if args.pretrain else []
    else:
        arch = ["--CTX", "768", "--D", "256", "--L", "6", "--H", "8", "--HID", "768", "--kv-heads", "4", "--epochs", "24", "--batch", "16", "--max-target-tokens", "512"]
        pre = []

    base_common = [
        "--deeploop", "--relu2", "--optimizer", "muon",
        "--bf16", "--sdpa", "--z-loss", "1e-4", "--pack-intra-doc",
        "--val-frac", "0.10", "--seed", "101",
    ]

    run_a_path = args.run_a_teacher or os.path.join(args.out_dir, "run_a_baseline.roy3")
    run_a_metrics_path = os.path.join(args.out_dir, "run_a_metrics.json")

    if args.only_test in ("all", "run_a") and not (args.run_a_teacher and os.path.exists(args.run_a_teacher) and os.path.exists(run_a_metrics_path)):
        print("=== [BASELINE] Running Run A (BF16 -> AWQ + 20% QAT Cooldown + R=2) ===", flush=True)
        t0 = time.time()
        # On 4x H100 SXM, if torchrun DDP is desired for Run A, 4 GPUs crush 500M tokens in ~3.5 min!
        run_a_cmd = (
            ["torchrun", "--standalone", "--nproc_per_node=4", train_py, args.pairs, run_a_path]
            if args.parallel_4gpu else
            [sys.executable, train_py, args.pairs, run_a_path, "--cuda-device", str(args.cuda_device)]
        ) + tok_args + arch + pre + base_common + ["--train-loops", "2", "--qat-cooldown-frac", "0.20"]
        pa = subprocess.run(run_a_cmd, capture_output=True, text=True, check=True)
        va, ba = parse_last_val(pa.stdout)
        ra_dict = {
            "name": "Run_A_Safe_Proven_Baseline",
            "val_loss_nats": va,
            "val_bpb": ba,
            "exported_bytes": os.path.getsize(run_a_path),
            "wall_seconds": round(time.time() - t0, 2),
        }
        with open(run_a_metrics_path, "w", encoding="utf-8") as f:
            json.dump(ra_dict, f, indent=2)
    else:
        ra_dict = json.load(open(run_a_metrics_path, encoding="utf-8"))

    if args.only_test == "run_a":
        return

    run_a_metrics = ProxyRunMetrics(**ra_dict)

    recipes = {
        "test_1": {
            "gpu": 0,
            "title": "Test 1: Staged Curriculum Unstacking (BF16->35% Ternary Cooldown + Matryoshka 50% + Late 0.03 LayerSkip)",
            "flags": ["--train-loops", "2", "--matryoshka", "--matryoshka-width", "0.5", "--ternary-cooldown-frac", "0.35", "--layerskip-exit", "--layerskip-weight", "0.03", "--layerskip-start-frac", "0.80"],
        },
        "test_2": {
            "gpu": 1,
            "title": "Test 2: Drop LayerSkip + R=2 Cap (BF16->35% Ternary Cooldown + Matryoshka 50% + R=2)",
            "flags": ["--train-loops", "2", "--matryoshka", "--matryoshka-width", "0.5", "--ternary-cooldown-frac", "0.35"],
        },
        "test_3": {
            "gpu": 2,
            "title": "Test 3: 75% Matryoshka Slice (0.75x Width + 35% Ternary Cooldown + R=2)",
            "flags": ["--train-loops", "2", "--matryoshka", "--matryoshka-width", "0.75", "--ternary-cooldown-frac", "0.35"],
        },
        "test_4": {
            "gpu": 3,
            "title": "Test 4: Run-A Teacher Logit-Distilled Triple Stack (--distill-from Run A + 35% Ternary Cooldown + Matryoshka 50% + 0.03 LayerSkip)",
            "flags": ["--train-loops", "2", "--matryoshka", "--matryoshka-width", "0.5", "--ternary-cooldown-frac", "0.35", "--layerskip-exit", "--layerskip-weight", "0.03", "--layerskip-start-frac", "0.80", "--distill-from", run_a_path, "--distill-weight", "0.35"],
        },
    }

    selected = [k for k in recipes if args.only_test in ("all", k)]
    summary = {"run_a_baseline": ra_dict, "candidates": {}, "winner": None, "recommended_68_h100_flags": None}
    best_key, best_loss = None, 1e9

    if args.parallel_4gpu and len(selected) > 1:
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(selected)) as ex:
            futs = [
                ex.submit(
                    run_one_candidate, k, recipes[k], recipes[k]["gpu"],
                    train_py, args.pairs, tok_args, arch, pre, base_common, tok_path, args.out_dir, run_a_metrics
                )
                for k in selected
            ]
            for fut in concurrent.futures.as_completed(futs):
                k, verdict, vl = fut.result()
                summary["candidates"][k] = verdict
                if verdict["decision"] == "GO_RUN_B_TRIPLE_STACK" and vl < best_loss:
                    best_loss = vl
                    best_key = k
    else:
        for k in selected:
            _, verdict, vl = run_one_candidate(
                k, recipes[k], args.cuda_device,
                train_py, args.pairs, tok_args, arch, pre, base_common, tok_path, args.out_dir, run_a_metrics
            )
            summary["candidates"][k] = verdict
            if verdict["decision"] == "GO_RUN_B_TRIPLE_STACK" and vl < best_loss:
                best_loss = vl
                best_key = k

    if best_key is not None:
        summary["winner"] = best_key
        # Strip --distill-from path if promoting to 200M scratch unless teacher is scaled too
        summary["recommended_68_h100_flags"] = [f for f in recipes[best_key]["flags"] if f != run_a_path]
    else:
        summary["winner"] = "run_a_proven_baseline"
        summary["recommended_68_h100_flags"] = ["--train-loops", "2", "--qat-cooldown-frac", "0.20"]

    out_summary = os.path.join(args.out_dir, "ablation_4way_summary.json")
    with open(out_summary, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"\n=== [4x H100 SWEEP COMPLETE] Winner: {summary['winner']} -> {out_summary} ===", flush=True)


if __name__ == "__main__":
    main()
