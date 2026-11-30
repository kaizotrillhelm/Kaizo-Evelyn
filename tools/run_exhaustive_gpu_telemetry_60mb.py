#!/usr/bin/env python3
"""run_exhaustive_gpu_telemetry_60mb.py
Ultra-verbose GPU weight forensics, per-layer SVD spectrum (all 12 layers x 6 matrices = 72 matrices/model),
per-bucket held-out NLL / Perplexity / Bits-Per-Byte / Top-1 / Top-5 / Entropy / 5-Head Router Calibration,
Banach Fixed-Point Contraction (loops 1..4), ReLU^2 activation sparsity, Matryoshka width slicing,
and BF16 SDPA Prefill + Autoregressive Decode throughput benchmarks for Stage-2 ~60 MB ROY3 Quartet models.
"""
import hashlib
import json
import math
import multiprocessing
import os
import sys
import time
import zlib
from concurrent.futures import ProcessPoolExecutor, as_completed

import numpy as np
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import train_roy3 as t3
import train_roy3_continual as continual
import run_exhaustive_gpu_telemetry as g20


@torch.no_grad()
def eval_subset_verbose(model, subset: list[dict], device: str, batch_size: int = 24) -> dict:
    if not subset:
        return {}
    total_nll = 0.0
    total_toks = 0
    total_bytes = 0
    top1_hits = 0
    top5_hits = 0
    top10_hits = 0
    total_conf = 0.0
    total_entropy = 0.0
    per_seq_nlls = []
    head_abs_err = np.zeros(5, dtype=np.float64)
    head_sq_err = np.zeros(5, dtype=np.float64)
    head_count = 0

    for i in range(0, len(subset), batch_size):
        chunk = subset[i:i + batch_size]
        max_len = max(len(s["seq"]) for s in chunk)
        B = len(chunk)
        idx = torch.zeros((B, max_len - 1), dtype=torch.long, device=device)
        tgt = torch.full((B, max_len - 1), -100, dtype=torch.long, device=device)
        sep_pos = []
        for bi, s in enumerate(chunk):
            seq = s["seq"]
            L = len(seq) - 1
            idx[bi, :L] = torch.tensor(seq[:-1], dtype=torch.long, device=device)
            st = max(0, s["sep_len"] - 1)
            tgt[bi, st:L] = torch.tensor(seq[1:][st:L], dtype=torch.long, device=device)
            sep_pos.append(min(st, max_len - 2))
            total_bytes += s["target_bytes"]

        with torch.amp.autocast("cuda", dtype=torch.bfloat16):
            logits, heads, _ = model(idx)
        logits_f = logits.float()
        valid = tgt != -100
        n_val = int(valid.sum().item())
        if n_val > 0:
            v_logits = logits_f[valid]
            v_tgt = tgt[valid]
            nll_vec = F.cross_entropy(v_logits, v_tgt, reduction="none")
            total_nll += float(nll_vec.sum().item())
            total_toks += n_val
            log_p = F.log_softmax(v_logits, dim=-1)
            probs = log_p.exp()
            ent = -(probs * log_p).sum(dim=-1)
            total_entropy += float(ent.sum().item())
            preds1 = v_logits.argmax(dim=-1)
            top1_hits += int((preds1 == v_tgt).sum().item())
            top5 = v_logits.topk(min(5, v_logits.shape[-1]), dim=-1).indices
            top5_hits += int((top5 == v_tgt.unsqueeze(-1)).any(dim=-1).sum().item())
            top10 = v_logits.topk(min(10, v_logits.shape[-1]), dim=-1).indices
            top10_hits += int((top10 == v_tgt.unsqueeze(-1)).any(dim=-1).sum().item())
            total_conf += float(probs.gather(-1, v_tgt.unsqueeze(-1)).sum().item())

            # Per-sequence mean NLL distribution
            for bi in range(B):
                row_m = valid[bi]
                if int(row_m.sum().item()) > 0:
                    seq_nll = float(F.cross_entropy(logits_f[bi][row_m], tgt[bi][row_m], reduction="mean").item())
                    per_seq_nlls.append(seq_nll)

        if heads is not None:
            h_prob = torch.sigmoid(heads.float())
            for bi, s in enumerate(chunk):
                pred_h = h_prob[bi, sep_pos[bi]].cpu().numpy()
                gt_h = np.array(s["heads"][:5], dtype=np.float64)
                diff = np.abs(pred_h - gt_h)
                head_abs_err += diff
                head_sq_err += diff * diff
                head_count += 1

    mean_nll = total_nll / max(1, total_toks)
    bpb = (total_nll / math.log(2.0)) / max(1, total_bytes)
    seq_arr = np.array(per_seq_nlls, dtype=np.float64) if per_seq_nlls else np.zeros(1)
    head_names = ["halt", "tool", "cite", "safety", "media"]
    return {
        "examples": len(subset),
        "targetTokens": total_toks,
        "targetBytes": total_bytes,
        "nllNats": round(mean_nll, 6),
        "perplexity": round(math.exp(min(20.0, mean_nll)), 5),
        "bitsPerByte": round(bpb, 6),
        "meanPredictiveEntropyNats": round(total_entropy / max(1, total_toks), 6),
        "top1AccuracyPct": round(100.0 * top1_hits / max(1, total_toks), 3),
        "top5AccuracyPct": round(100.0 * top5_hits / max(1, total_toks), 3),
        "top10AccuracyPct": round(100.0 * top10_hits / max(1, total_toks), 3),
        "meanTrueTokenProb": round(total_conf / max(1, total_toks), 5),
        "perSequenceNllPercentiles": {
            "min": round(float(np.min(seq_arr)), 6),
            "p10": round(float(np.percentile(seq_arr, 10)), 6),
            "p25": round(float(np.percentile(seq_arr, 25)), 6),
            "p50_median": round(float(np.percentile(seq_arr, 50)), 6),
            "p75": round(float(np.percentile(seq_arr, 75)), 6),
            "p90": round(float(np.percentile(seq_arr, 90)), 6),
            "p95": round(float(np.percentile(seq_arr, 95)), 6),
            "p99": round(float(np.percentile(seq_arr, 99)), 6),
            "max": round(float(np.max(seq_arr)), 6),
            "std": round(float(np.std(seq_arr)), 6),
        },
        "fiveHeadMae": {head_names[hi]: round(float(head_abs_err[hi] / max(1, head_count)), 5) for hi in range(5)},
        "fiveHeadRmse": {head_names[hi]: round(math.sqrt(float(head_sq_err[hi] / max(1, head_count))), 5) for hi in range(5)},
    }


def evaluate_60mb_persona(spec: tuple[str, int, int, str, str, str, str]) -> tuple[str, dict]:
    name, gpu_idx, seed, model_path, jsonl_path, log_path, vocab_path = spec
    device = f"cuda:{gpu_idx}" if torch.cuda.is_available() and gpu_idx < torch.cuda.device_count() else "cuda:0"
    torch.cuda.set_device(device)
    t3.SDPA["on"] = True

    tok = t3.load_tokenizer(vocab_path)
    model_bytes = open(model_path, "rb").read()
    model = continual.load_roy3_weights(model_path, device)
    model.eval()

    log_info = g20.parse_train_log(log_path)
    w_info = g20.analyze_weights(model, model_bytes)
    train_s, val_s, total_groups, val_groups = g20.build_val_split(jsonl_path, tok, seed=seed, val_frac=0.03)

    overall_val = eval_subset_verbose(model, val_s, device, batch_size=24)
    train_sub = eval_subset_verbose(model, train_s[:512], device, batch_size=24)

    by_bucket = {}
    for s in val_s:
        by_bucket.setdefault(s["bucket"], []).append(s)
    bucket_metrics = {b_name: eval_subset_verbose(model, b_rows, device, batch_size=24) for b_name, b_rows in sorted(by_bucket.items())}

    all_by_bucket = {}
    for s in (val_s + train_s):
        all_by_bucket.setdefault(s["bucket"], []).append(s)
    full_bucket_audit = {b_name: eval_subset_verbose(model, b_rows[:300], device, batch_size=24) for b_name, b_rows in sorted(all_by_bucket.items())}

    banach_info = g20.measure_banach_and_relu2(model, val_s, device)
    bench_info = g20.benchmark_a100_throughput(model, device)

    return name, {
        "trainingCurve": log_info,
        "weightsAndBinary": w_info,
        "splitInfo": {
            "trainExamples": len(train_s),
            "valExamples": len(val_s),
            "totalGroups": total_groups,
            "heldOutValGroups": val_groups,
        },
        "heldOutValOverall": overall_val,
        "trainSubsample512": train_sub,
        "generalizationGapNats": round(overall_val["nllNats"] - train_sub["nllNats"], 6),
        "heldOutValByBucket": bucket_metrics,
        "perBucket300SampleAudit": full_bucket_audit,
        "banachAndRelu2Forensics": banach_info,
        "gpuThroughputBenchmark": bench_info,
    }


def main():
    t0 = time.perf_counter()
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "/workspace/out"
    data_dir = os.path.join(ROOT, "data", "quartet_60mb")
    vocab_path = os.path.join(data_dir, "quartet_60mb_vocab1024.json")

    all_candidates = [
        ("kaizo",       0, 101, os.path.join(out_dir, "kaizo_60m.roy3"),       os.path.join(data_dir, "kaizo_train.jsonl"),       os.path.join(out_dir, "kaizo_60m.log")),
        ("candor",      1, 202, os.path.join(out_dir, "candor_60m.roy3"),      os.path.join(data_dir, "candor_train.jsonl"),      os.path.join(out_dir, "candor_60m.log")),
        ("evelyn",      2, 303, os.path.join(out_dir, "evelyn_60m.roy3"),      os.path.join(data_dir, "evelyn_train.jsonl"),      os.path.join(out_dir, "evelyn_60m.log")),
        ("phillips_pp", 1, 404, os.path.join(out_dir, "phillips_pp_60m.roy3"), os.path.join(data_dir, "phillips_pp_train.jsonl"), os.path.join(out_dir, "phillips_pp_60m.log")),
    ]
    specs = []
    ngpu = max(1, torch.cuda.device_count())
    for nm, _, sd, mp, jp, lp in all_candidates:
        if os.path.isfile(mp) and os.path.isfile(jp):
            specs.append((nm, len(specs) % ngpu, sd, mp, jp, lp, vocab_path))

    results = {}
    with ProcessPoolExecutor(max_workers=min(max(1, len(specs)), ngpu), mp_context=multiprocessing.get_context("spawn")) as ex:
        futs = [ex.submit(evaluate_60mb_persona, sp) for sp in specs]
        for f in as_completed(futs):
            k, v = f.result()
            results[k] = v
            print(f"[GPU-TELEMETRY-60MB] Completed {k}: heldOut nll={v['heldOutValOverall']['nllNats']} bpb={v['heldOutValOverall']['bitsPerByte']} top1={v['heldOutValOverall']['top1AccuracyPct']}%")

    payload = {
        "generatedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "stage": "STAGE_2_SWEET_SPOT_60MB_QUARTET",
        "pytorchVersion": torch.__version__,
        "cudaVersion": torch.version.cuda,
        "gpuCount": torch.cuda.device_count(),
        "gpuNames": [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())],
        "wallTimeSec": round(time.perf_counter() - t0, 2),
        "models": {sp[0]: results[sp[0]] for sp in specs},
    }
    out_json = os.path.join(out_dir, "runpod_60mb_gpu_exhaustive_telemetry.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"[GPU-TELEMETRY-60MB] Wrote {out_json} in {payload['wallTimeSec']}s")


if __name__ == "__main__":
    main()
