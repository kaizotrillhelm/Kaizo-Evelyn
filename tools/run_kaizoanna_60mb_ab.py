#!/usr/bin/env python3
"""Seed-Paired 60MB KAIZOANNA vs Baseline A/B Training & Internal Representation Forensics
for Runpod 80GB GPU (writes checkpoints & .roy3 outputs durably to /runpod-volume/kaizoanna_60m_test).

Trains ~57.73 MB ROY3 models (VOCAB=1024, CTX=2048, D=768, L=12, H=12, HID=2048, kv_heads=4, 2-Loop Banach + ReLU^2):
  1. kaizoanna_60m.roy3          — From scratch WITH ANNA (--anna --anna-lam 0.15 --anna-k-first 128 --anna-k-last 5, seed=101)
  2. kaizo_baseline_60m.roy3     — From scratch WITHOUT ANNA (exact paired seed=101, identical batches & hyperparams)
  3. kaizoanna_polished_60m.roy3 — If kaizo_60m_orig.roy3 is staged, 2-epoch ANNA alignment polish (seed=101)

Evaluates all models on held-out validation rows for:
  - 2-loop val_loss / val_bpb vs 1-loop (2x faster early-exit) val_loss / val_bpb
  - Banach fixed-point contraction ratio ||x^(2) - x^(1)|| / ||x^(1) - x^(0)||
  - ReLU^2 FFN sparsity (% exact zeros, governing evelyn_turbo.js ctz32 sparse matvec speed)
  - Early-layer vs deep-layer ANNA kNN cosine alignment
"""
import json
import math
import os
import subprocess
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

import train_roy3 as tr
import train_roy3_continual as continual

DATA_PATH = os.path.join(ROOT, "data", "kaizoanna_60mb_test", "kaizoanna_test_6k.jsonl")
TOK_PATH = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")

VOL_BASE = "/runpod-volume/kaizoanna_60m_test" if os.path.isdir("/runpod-volume") else os.path.join(ROOT, "models", "kaizoanna_60m_test")
OUT_DIR = os.path.join(VOL_BASE, "models") if os.path.isdir("/runpod-volume") else VOL_BASE
RES_DIR = os.path.join(VOL_BASE, "results") if os.path.isdir("/runpod-volume") else os.path.join(ROOT, "results", "kaizoanna_60m_test")

ORIG_CANDIDATES = [
    os.path.join(VOL_BASE, "kaizo_60m_orig.roy3"),
    "/runpod-volume/quartet_kp_60mb/kaizo_60m.roy3",
    "/runpod-volume/quartet_60mb/kaizo_60m.roy3",
    os.path.join(ROOT, "models", "quartet_60mb", "kaizo_60m.roy3"),
]
ORIG_KAIZO_60M = next((p for p in ORIG_CANDIDATES if os.path.isfile(p)), "")

VRAM_GB = int(torch.cuda.get_device_properties(0).total_memory // (1024 ** 3)) if torch.cuda.is_available() else 0
BATCH_SZ = "32" if VRAM_GB >= 40 else "8"
GRAD_ACCUM = "1" if VRAM_GB >= 40 else "2"

COMMON_ARCH_FLAGS = [
    "--tokenizer", TOK_PATH,
    "--VOCAB", "1024",
    "--CTX", "2048",
    "--D", "768",
    "--L", "12",
    "--H", "12",
    "--HID", "2048",
    "--kv-heads", "4",
    "--max-target-tokens", "1900",
    "--train-loops", "2",
    "--banach-align",
    "--banach-gamma", "0.75",
    "--banach-weight", "0.03",
    "--relu2",
    "--optimizer", "muon",
    "--bf16",
    "--sdpa",
    "--z-loss", "1e-4",
    "--batch", BATCH_SZ,
    "--grad-accum", GRAD_ACCUM,
    "--val-frac", "0.05",
    "--no-threejs",
    "--cuda-device", "0",
    "--seed", "101",
]


def run_arm(name: str, out_roy3: str, extra_flags: list[str], log_path: str) -> dict:
    ckpt_path = out_roy3 + ".ckpt.pt"
    cmd = (
        [sys.executable, "-u", os.path.join(ROOT, "tools", "train_roy3.py"), DATA_PATH, out_roy3]
        + COMMON_ARCH_FLAGS
        + ["--checkpoint", ckpt_path]
        + extra_flags
    )
    print(f"\n=== [{name}] STARTING @ {time.strftime('%H:%M:%S')} (VRAM={VRAM_GB}GB, batch={BATCH_SZ}x{GRAD_ACCUM}) ===", flush=True)
    print("CMD:", " ".join(cmd), flush=True)
    t0 = time.perf_counter()
    with open(log_path, "w", encoding="utf-8") as lf:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        lines = []
        assert proc.stdout is not None
        for line in proc.stdout:
            sys.stdout.write(f"[{name}] {line}")
            sys.stdout.flush()
            lf.write(line)
            lf.flush()
            lines.append(line.rstrip("\n"))
        rc = proc.wait()
    wall_s = time.perf_counter() - t0
    if rc != 0:
        raise RuntimeError(f"{name} failed with exit code {rc}")
    size_bytes = os.path.getsize(out_roy3)
    print(f"=== [{name}] FINISHED in {wall_s:.2f}s ({wall_s/60.0:.2f} min) | {size_bytes:,} bytes ===", flush=True)
    return {
        "name": name,
        "roy3Path": out_roy3,
        "checkpointPath": ckpt_path,
        "logPath": log_path,
        "wallSeconds": round(wall_s, 2),
        "wallMinutes": round(wall_s / 60.0, 2),
        "fileBytes": size_bytes,
        "epochLogs": [ln for ln in lines if ln.startswith("epoch ") or ln.startswith("held-out") or ln.startswith("reloaded")],
    }


def build_heldout_val_batches(tok, max_tgt=1900, ctx=2048, seed=101, val_frac=0.05, batch_sz=16):
    rows = [json.loads(l) for l in open(DATA_PATH, encoding="utf-8") if l.strip()]
    max_p = max(1, ctx - max_tgt - 2)
    samples = []
    for r in rows:
        p = tok.encode(r["prompt"])
        if len(p) > max_p:
            hn = max(8, max_p // 2)
            p = p[:hn] + p[-(max_p - hn):]
        t = tok.encode(r["target"])[:max_tgt]
        seq_ids = (p + [1] + t + [1])[:ctx + 1]
        tb = sum(len(tok.vocab[i]) for i in seq_ids[len(p) + 1:] if 1 < i < len(tok.vocab))
        group = r.get("group") or r.get("kind") or (str(r.get("id") or "misc").split("_")[0])
        samples.append((torch.tensor(seq_ids, dtype=torch.long), len(p) + 1, tb, group))

    by_group = {}
    for i, s in enumerate(samples):
        by_group.setdefault(s[3], []).append(i)
    groups = sorted(by_group.keys())
    rng_split = np.random.default_rng(seed + 1000)
    rng_split.shuffle(groups)
    n_val_target = min(len(samples) - 1, max(1, int(round(len(samples) * val_frac))))
    val_idx = set()
    for g in groups:
        if len(val_idx) >= n_val_target:
            break
        if len(val_idx) + len(by_group[g]) >= len(samples):
            continue
        val_idx.update(by_group[g])
    val = [samples[k] for k in range(len(samples)) if k in val_idx]
    batches = []
    for i in range(0, len(val), batch_sz):
        chunk = val[i:i + batch_sz]
        n = max(len(s[0]) for s in chunk) - 1
        x = torch.zeros(len(chunk), n, dtype=torch.long)
        y = torch.full((len(chunk), n), -100, dtype=torch.long)
        for b, (seq, start, _, _) in enumerate(chunk):
            sl = min(len(seq) - 1, n)
            x[b, :sl] = seq[:sl]
            y[b, :sl] = seq[1:sl + 1]
            y[b, :max(0, min(start - 1, sl))] = -100
        batches.append((x, y, sum(s[2] for s in chunk)))
    return val, batches


@torch.no_grad()
def analyze_exported_model(label: str, path: str, batches, device="cuda:0") -> dict:
    tr.SDPA["on"] = True
    tr.QAT["on"] = False
    m = continual.load_roy3_weights(path, device).to(device)
    m.eval()

    loop_metrics = {}
    for loops in (2, 1):
        m.inference_loops = loops
        nats, ntok, nbytes = 0.0, 0, 0
        # warmup
        x0 = batches[0][0].to(device)
        with torch.autocast("cuda", dtype=torch.bfloat16):
            m(x0)
        torch.cuda.synchronize()
        t0 = time.perf_counter()
        for x_cpu, y_cpu, b_bytes in batches:
            x = x_cpu.to(device)
            y = y_cpu.to(device)
            with torch.autocast("cuda", dtype=torch.bfloat16):
                logits, _, _ = m(x)
            nats += float(F.cross_entropy(logits.float().view(-1, m.VOCAB), y.view(-1), ignore_index=-100, reduction="sum").item())
            ntok += int((y != -100).sum().item())
            nbytes += b_bytes
        torch.cuda.synchronize()
        dt = time.perf_counter() - t0
        loop_metrics[f"loops_{loops}"] = {
            "val_loss": round(nats / max(1, ntok), 5),
            "val_bpb": round(nats / math.log(2.0) / max(1, nbytes), 5),
            "eval_tok_per_sec": round(ntok / max(1e-6, dt), 1),
        }
    m.inference_loops = 2

    contraction_ratios = []
    relu_zero_counts = 0
    relu_total_counts = 0
    early_knn_dists = []
    deep_knn_dists = []

    ks_probe = tr.anna_topk_schedule(128, 5, 24)
    for x_cpu, y_cpu, _ in batches[:8]:
        x_tok = x_cpu.to(device)
        y_tok = y_cpu.to(device)
        valid_mask = (y_tok != -100)
        valid_flat = valid_mask.reshape(-1).nonzero(as_tuple=False).squeeze(-1)
        if valid_flat.numel() < 16:
            continue
        perm = torch.randperm(valid_flat.numel(), device=device)[:min(512, valid_flat.numel())]
        pool_idx = valid_flat.index_select(0, perm)

        B, T = x_tok.shape
        h_cur = m.emb(x_tok)
        pass_states = [h_cur.float().clone()]
        visit_pools = []
        for k in range(2):
            vscale = (m.banach_gamma ** k) if m.banach_align else 1.0
            for blk in m.blocks:
                h1 = blk.g1(h_cur)
                q = F.linear(h1, blk.wq.weight).view(B, T, blk.h, blk.hd).transpose(1, 2)
                kk = F.linear(h1, blk.wk.weight).view(B, T, blk.kv_heads, blk.hd).transpose(1, 2)
                vv = F.linear(h1, blk.wv.weight).view(B, T, blk.kv_heads, blk.hd).transpose(1, 2)
                q = tr.apply_rope(q, m.cos, m.sin)
                kk = tr.apply_rope(kk, m.cos, m.sin)
                rep = blk.h // blk.kv_heads
                out = F.scaled_dot_product_attention(q, kk.repeat_interleave(rep, dim=1), vv.repeat_interleave(rep, dim=1), is_causal=True)
                out = out.transpose(1, 2).contiguous().view(B, T, m.D)
                h_mid = h_cur + vscale * F.linear(out, blk.wo.weight)
                h2 = blk.g2(h_mid)
                pre_ffn = F.linear(h2, blk.f1.weight)
                valid_pre = pre_ffn[valid_mask]
                relu_zero_counts += int((valid_pre <= 0).sum().item())
                relu_total_counts += int(valid_pre.numel())
                hid = F.relu(pre_ffn)
                if blk.relu2:
                    hid = hid * hid
                h_cur = h_mid + vscale * F.linear(hid, blk.f2.weight)
                visit_pools.append(h_cur.reshape(-1, m.D).index_select(0, pool_idx))
            pass_states.append(h_cur.float().clone())

        d1 = (pass_states[1] - pass_states[0]).pow(2).sum(dim=-1).sqrt()[valid_mask]
        d2 = (pass_states[2] - pass_states[1]).pow(2).sum(dim=-1).sqrt()[valid_mask]
        ratio = (d2 / d1.clamp_min(1e-5)).mean().item()
        contraction_ratios.append(ratio)

        e_loss = tr.compute_anna_loss(visit_pools[:4], ks_probe[:4], n_anchors=min(128, pool_idx.numel() - 2))
        d_loss = tr.compute_anna_loss(visit_pools[-4:], ks_probe[-4:], n_anchors=min(128, pool_idx.numel() - 2))
        if e_loss is not None:
            early_knn_dists.append(float(e_loss.item()))
        if d_loss is not None:
            deep_knn_dists.append(float(d_loss.item()))

    return {
        "label": label,
        "path": path,
        "bytes": os.path.getsize(path),
        "loops_2": loop_metrics["loops_2"],
        "loops_1_early_exit": loop_metrics["loops_1"],
        "one_loop_loss_penalty": round(loop_metrics["loops_1"]["val_loss"] - loop_metrics["loops_2"]["val_loss"], 5),
        "banach_contraction_ratio_d2_over_d1": round(float(np.mean(contraction_ratios)), 4) if contraction_ratios else None,
        "relu2_ffn_zero_sparsity_pct": round(100.0 * relu_zero_counts / max(1, relu_total_counts), 2),
        "anna_knn_dist_early_visits_1_4": round(float(np.mean(early_knn_dists)), 4) if early_knn_dists else None,
        "anna_knn_dist_deep_visits_21_24": round(float(np.mean(deep_knn_dists)), 4) if deep_knn_dists else None,
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(RES_DIR, exist_ok=True)
    t_global = time.perf_counter()

    kaizoanna_roy3 = os.path.join(OUT_DIR, "kaizoanna_60m.roy3")
    baseline_roy3 = os.path.join(OUT_DIR, "kaizo_baseline_60m.roy3")
    polished_roy3 = os.path.join(OUT_DIR, "kaizoanna_polished_60m.roy3")

    # 1. Seed-paired From-Scratch KAIZOANNA (6 epochs on 80GB A100/H100)
    arm_anna = run_arm(
        "KAIZOANNA_60M_SCRATCH",
        kaizoanna_roy3,
        [
            "--lr", "2.0e-3", "--muon-lr", "0.014", "--warmup-steps", "40", "--decay-frac", "0.50",
            "--ema", "0.992", "--epochs", "6",
            "--anna", "--anna-lam", "0.15", "--anna-k-first", "128", "--anna-k-last", "5",
            "--anna-warmup-frac", "0.10", "--anna-polish-frac", "0.35", "--anna-mode", "residual",
        ],
        os.path.join(RES_DIR, "kaizoanna_60m_scratch.log"),
    )

    # 2. Seed-paired From-Scratch KAIZO Baseline (exact same seed=101, 6 epochs, ANNA off)
    arm_base = run_arm(
        "KAIZO_BASELINE_60M_SCRATCH",
        baseline_roy3,
        [
            "--lr", "2.0e-3", "--muon-lr", "0.014", "--warmup-steps", "40", "--decay-frac", "0.50",
            "--ema", "0.992", "--epochs", "6",
        ],
        os.path.join(RES_DIR, "kaizo_baseline_60m_scratch.log"),
    )

    # 3. Optional Continual ANNA Alignment Polish on Stage-2 kaizo_60m.roy3 if staged
    elapsed_min = (time.perf_counter() - t_global) / 60.0
    arm_polish = None
    if ORIG_KAIZO_60M and os.path.isfile(ORIG_KAIZO_60M) and elapsed_min < 16.5:
        arm_polish = run_arm(
            "KAIZOANNA_60M_POLISHED",
            polished_roy3,
            [
                "--resume", ORIG_KAIZO_60M,
                "--lr", "4.0e-4", "--muon-lr", "0.003", "--warmup-steps", "15", "--decay-frac", "0.60",
                "--ema", "0.995", "--epochs", "2",
                "--anna", "--anna-lam", "0.12", "--anna-k-first", "128", "--anna-k-last", "5",
                "--anna-warmup-frac", "0.0", "--anna-polish-frac", "0.50", "--anna-mode", "residual",
            ],
            os.path.join(RES_DIR, "kaizoanna_60m_polished.log"),
        )

    print("\n=== RUNNING HELD-OUT REPRESENTATION, SPARSITY & EARLY-EXIT FORENSICS ===", flush=True)
    tok = tr.load_tokenizer(TOK_PATH)
    val_rows, val_batches = build_heldout_val_batches(tok)
    print(f"Held-out validation set: {len(val_rows)} rows across {len(val_batches)} batches", flush=True)

    forensics = [
        analyze_exported_model("KAIZOANNA_60M (Scratch + ANNA)", kaizoanna_roy3, val_batches),
        analyze_exported_model("KAIZO_BASELINE_60M (Scratch Control)", baseline_roy3, val_batches),
    ]
    if arm_polish is not None and os.path.isfile(polished_roy3):
        forensics.append(analyze_exported_model("KAIZOANNA_POLISHED_60M (kaizo_60m + ANNA)", polished_roy3, val_batches))
    if ORIG_KAIZO_60M and os.path.isfile(ORIG_KAIZO_60M):
        forensics.append(analyze_exported_model("KAIZO_60M_ORIG (Reference 40k x 6ep)", ORIG_KAIZO_60M, val_batches))

    total_s = time.perf_counter() - t_global
    summary = {
        "gpu": torch.cuda.get_device_name(0),
        "vramGb": VRAM_GB,
        "pytorch": torch.__version__,
        "cuda": torch.version.cuda,
        "batchSize": f"{BATCH_SZ}x{GRAD_ACCUM}",
        "totalWallSeconds": round(total_s, 2),
        "totalWallMinutes": round(total_s / 60.0, 2),
        "trainStepOverheadPct": round((arm_anna["wallSeconds"] / max(1e-6, arm_base["wallSeconds"]) - 1.0) * 100.0, 2),
        "arms": {
            "kaizoanna_scratch": arm_anna,
            "kaizo_baseline_scratch": arm_base,
            "kaizoanna_polished": arm_polish,
        },
        "forensics": forensics,
    }
    summary_path = os.path.join(RES_DIR, "kaizoanna_60m_ab_summary.json")
    with open(summary_path, "w", encoding="utf-8") as sf:
        json.dump(summary, sf, indent=2)
    print("\n=== SUMMARY JSON ===", flush=True)
    print(json.dumps(summary, indent=2), flush=True)
    print("\nALL_KAIZOANNA_DONE_OK", flush=True)


if __name__ == "__main__":
    main()
