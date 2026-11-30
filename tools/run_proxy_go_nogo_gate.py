#!/usr/bin/env python3
"""Mandatory $1.60 Go/No-Go Head-to-Head Proxy Runner (Run A Baseline vs Run B Triple Stack).

Usage:
  1) Local GPU Smoke / Calibration ($0.00 on RTX 4060 Ti / RTX 3090):
       python tools/run_proxy_go_nogo_gate.py --mode local-smoke --cuda-device 1

  2) Mandatory $1.60 Pre-H100 Go/No-Go Gate (4 hrs on 1x RTX 4090 Spot, 30M proxy @ 500M tokens):
       python tools/run_proxy_go_nogo_gate.py --mode proxy-30m-500m --pretrain G:/EvelynSmoke/pretrain_tokens.u16

Compares:
  - Run A (Safe Proven Baseline): Standard BF16 -> AWQ-Lite + late QAT cooldown + R=1..2 loop
  - Run B (Full Triple Stack):    Scratch BitNet b1.58 + Matryoshka 50% + LayerSkip + R=1..3 loop

Hard Rule:
  Only green-light Run B for the $68 H100 run if:
    - val_loss_B - val_loss_A <= 0.20 nats (strict target <= 0.15 nats), AND
    - Run B's exported 50% width slice produces coherent English + valid JSON.
  Otherwise, fall back to Run A (working ~45 MB model > broken ~14 MB experiment).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from train_lab.go_nogo_ablation_gate import (
    GoNoGoThresholds,
    ProxyRunMetrics,
    evaluate_go_nogo_gate,
    score_micro_generations,
)

VAL_RE = re.compile(r"val_loss\s+([0-9]+\.[0-9]+)\s+val_bpb\s+([0-9]+\.[0-9]+)")


def parse_last_val(stdout_text: str):
    matches = VAL_RE.findall(stdout_text.replace("\r", "\n"))
    if not matches:
        return float("nan"), float("nan")
    last_loss, last_bpb = matches[-1]
    return float(last_loss), float(last_bpb)


def probe_micro_roy3_generations(micro_roy3_path: str, tokenizer_path: str | None) -> list:
    """Run exported 50% Micro .roy3 through Node evelyn_roy3.js to test English + JSON fluency."""
    probe_js = r"""
const fs = require("fs");
const Roy3 = require(process.argv[1]);
const modelBytes = fs.readFileSync(process.argv[2]);
const tokPath = process.argv[3];
let tok = null;
if (tokPath && tokPath !== "NONE" && fs.existsSync(tokPath)) {
  const Sub = require(process.argv[4]);
  tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(tokPath, "utf8")));
}
const m = new Roy3.Roy3Model();
m.load(modelBytes);
function gen(promptStr, maxNew) {
  const rawIds = tok ? tok.encode(promptStr) : Array.from(Buffer.from(promptStr, "utf8"));
  const ids = rawIds.slice(-Math.max(8, m.CTX - maxNew - 2)).concat([1]);
  m.reset();
  let pos = 0;
  for (let i = 0; i < ids.length; i++) m.step(ids[i] % m.VOCAB, pos++, i === ids.length - 1);
  const outIds = [];
  for (let s = 0; s < maxNew && pos < m.CTX; s++) {
    const logits = m.score;
    let bestId = 2, bestVal = -1e30;
    for (let v = 2; v < logits.length; v++) {
      let val = logits[v];
      if (outIds.slice(-8).indexOf(v) >= 0) val -= 1.2;
      if (val > bestVal) { bestVal = val; bestId = v; }
    }
    if (bestId === 1) break;
    outIds.push(bestId);
    m.step(bestId, pos++, true);
  }
  return tok ? tok.decode(outIds) : Buffer.from(outIds).toString("utf8");
}
const prompts = [
  { kind: "json", prompt: "[AUDIO_STUDIO] Configure control-rate Virtual Serial Number & ZDF circuit patch for Evelyn's Soul-Bond Five (Yggdrasil Loom & Elite High, Echoes of Evelyn / Elite High)." },
  { kind: "json", prompt: "[AUDIO_ARK] Rescue pocket mic take with Old Kaizostrian Crown-Mic, separate 4 unity stems, and master via Atlantis Core Bridge for Echoes of Evelyn (Gutter Canal)." },
  { kind: "english", prompt: "Explain how Zero-Delay-Feedback filters preserve analog circuit stability:" },
  { kind: "english", prompt: "In Neo Kaizostria under the Elysium Spire, Evelyn" }
];
const res = prompts.map(p => ({ kind: p.kind, output: gen(p.prompt, 48) }));
console.log(JSON.stringify(res));
"""
    cmd = [
        "node",
        "-e",
        probe_js,
        os.path.join(ROOT, "js", "evelyn_roy3.js"),
        micro_roy3_path,
        tokenizer_path or "NONE",
        os.path.join(ROOT, "js", "evelyn_subword.js"),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        return [{"kind": "json", "output": ""}, {"kind": "english", "output": ""}]
    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    return json.loads(lines[-1]) if lines else []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["local-smoke", "proxy-30m-500m"], default="local-smoke")
    ap.add_argument("--pairs", default=r"G:\EvelynSmoke\roy3_corpora\specialist_loras\dora_audio_studio_pairs.jsonl")
    ap.add_argument("--pretrain", default=None, help="Optional uint16 token memmap for 500M-token RunPod 4090 gate")
    ap.add_argument("--tokenizer", default=os.path.join(ROOT, "data", "coding_corpus", "vocab.json"))
    ap.add_argument("--out-dir", default=r"G:\EvelynSmoke\models\go_nogo_gate")
    ap.add_argument("--cuda-device", type=int, default=1)
    ap.add_argument("--max-nats-gap", type=float, default=0.20)
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    train_py = os.path.join(ROOT, "tools", "train_roy3.py")
    tok_args = ["--tokenizer", args.tokenizer] if (args.tokenizer and os.path.exists(args.tokenizer)) else ["--VOCAB", "4096"]

    if args.mode == "proxy-30m-500m":
        # Exact 30M Proxy Spec (~29.8M params) for the $1.60 4-hour 1x RTX 4090 Spot Go/No-Go Gate
        arch_args = ["--CTX", "1024", "--D", "512", "--L", "8", "--H", "8", "--HID", "1408", "--kv-heads", "2", "--epochs", "6", "--batch", "16"]
        pre_args = ["--pretrain", args.pretrain, "--tokens", "500000000", "--also-sft"] if args.pretrain else []
    else:
        # Fast GPU calibration smoke on identical architecture family
        arch_args = ["--CTX", "512", "--D", "192", "--L", "6", "--H", "6", "--HID", "512", "--kv-heads", "2", "--epochs", "8", "--batch", "8"]
        pre_args = []

    run_a_out = os.path.join(args.out_dir, "run_a_proven_baseline.roy3")
    run_b_out = os.path.join(args.out_dir, "run_b_triple_stack.roy3")
    run_b_micro = os.path.join(args.out_dir, "run_b_triple_stack_micro.roy3")

    # 1. Run A (Safe Proven Baseline): BF16 -> AWQ-Lite + late QAT cooldown + R=2 loop
    cmd_a = (
        [sys.executable, train_py, args.pairs, run_a_out]
        + tok_args + arch_args + pre_args
        + [
            "--train-loops", "2", "--deeploop", "--relu2",
            "--qat-cooldown-frac", "0.20", "--awq-smooth",
            "--optimizer", "muon", "--bf16", "--sdpa", "--z-loss", "1e-4",
            "--pack-intra-doc", "--val-frac", "0.12",
            "--cuda-device", str(args.cuda_device), "--seed", "101",
        ]
    )
    print("=== [GO/NO-GO GATE] Running Run A (Safe Proven Baseline: BF16 -> AWQ + QAT Cooldown + R=2) ===")
    t0 = time.time()
    proc_a = subprocess.run(cmd_a, capture_output=True, text=True, check=True)
    dt_a = time.time() - t0
    val_loss_a, val_bpb_a = parse_last_val(proc_a.stdout)
    print(f"  Run A finished in {dt_a:.1f}s | val_loss={val_loss_a:.4f} | bytes={os.path.getsize(run_a_out)}")

    # 2. Run B (Full Triple Stack): Scratch BitNet b1.58 + Matryoshka 50% + LayerSkip + R=3 loop
    cmd_b = (
        [sys.executable, train_py, args.pairs, run_b_out]
        + tok_args + arch_args + pre_args
        + [
            "--train-loops", "3", "--deeploop", "--relu2",
            "--bitnet-158", "--matryoshka", "--export-micro", run_b_micro,
            "--layerskip-exit", "--awq-smooth",
            "--optimizer", "muon", "--bf16", "--sdpa", "--z-loss", "1e-4",
            "--pack-intra-doc", "--val-frac", "0.12",
            "--cuda-device", str(args.cuda_device), "--seed", "101",
        ]
    )
    print("=== [GO/NO-GO GATE] Running Run B (Full Triple Stack: BitNet 1.58 + Matryoshka 50% + LayerSkip + R=3) ===")
    t1 = time.time()
    proc_b = subprocess.run(cmd_b, capture_output=True, text=True, check=True)
    dt_b = time.time() - t1
    val_loss_b, val_bpb_b = parse_last_val(proc_b.stdout)
    print(f"  Run B finished in {dt_b:.1f}s | val_loss={val_loss_b:.4f} | full={os.path.getsize(run_b_out)}B | micro={os.path.getsize(run_b_micro)}B")

    # 3. Probe Run B's 50% Matryoshka Micro slice in pure JS Roy3Model
    micro_samples = probe_micro_roy3_generations(run_b_micro, args.tokenizer if os.path.exists(args.tokenizer or "") else None)
    fluency = score_micro_generations(micro_samples)

    metrics_a = ProxyRunMetrics(
        name="Run_A_Safe_Proven_Baseline",
        val_loss_nats=val_loss_a,
        val_bpb=val_bpb_a,
        exported_bytes=os.path.getsize(run_a_out),
        wall_seconds=round(dt_a, 2),
    )
    metrics_b = ProxyRunMetrics(
        name="Run_B_Full_Triple_Stack",
        val_loss_nats=val_loss_b,
        val_bpb=val_bpb_b,
        exported_bytes=os.path.getsize(run_b_out),
        micro_exported_bytes=os.path.getsize(run_b_micro),
        micro_json_parse_rate=round(fluency["json_parse_rate"], 4),
        micro_3gram_rep_rate=round(fluency["avg_3gram_rep_rate"], 4),
        micro_printable_ratio=round(fluency["avg_printable_ratio"], 4),
        wall_seconds=round(dt_b, 2),
    )

    verdict = evaluate_go_nogo_gate(
        metrics_a,
        metrics_b,
        GoNoGoThresholds(max_val_nats_gap=args.max_nats_gap),
    )
    verdict["micro_sample_previews"] = micro_samples
    verdict_path = os.path.join(args.out_dir, "go_nogo_verdict.json")
    with open(verdict_path, "w", encoding="utf-8") as f:
        json.dump(verdict, f, indent=2)

    print("=======================================================================")
    print(f"[PRE-H100 GO/NO-GO VERDICT] {verdict['decision']}")
    print(f"  Run A (Safe Baseline) val_loss : {val_loss_a:.4f} nats")
    print(f"  Run B (Triple Stack)  val_loss : {val_loss_b:.4f} nats (delta = {verdict['val_loss_gap_nats']:+.4f} nats)")
    print(f"  50% Micro JSON valid rate      : {metrics_b.micro_json_parse_rate:.1%}")
    print(f"  50% Micro 3-gram rep / print   : {metrics_b.micro_3gram_rep_rate:.2f} / {metrics_b.micro_printable_ratio:.2f}")
    for r in verdict["reasons"]:
        print(f"  * {r}")
    print(f"  Verdict saved -> {verdict_path}")
    print("=======================================================================")


if __name__ == "__main__":
    main()
