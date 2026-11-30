#!/usr/bin/env python3
"""run_exhaustive_gpu_telemetry.py
Captures maximum empirical GPU, weight-forensics, per-bucket held-out validation,
Banach loop-scaling, 5-head calibration, and A100 throughput telemetry across all 3
20MB ROY3 models (kaizo_20m.roy3, candor_20m.roy3, evelyn_20m.roy3) on Runpod.
"""
import hashlib
import json
import math
import multiprocessing
import os
import re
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


EPOCH_RE = re.compile(
    r"epoch\s+(\d+)/(\d+)\s+loss\s+([0-9.]+)\s+lr\s+x([0-9.]+)(?:\s+val_loss\s+([0-9.]+)\s+val_bpb\s+([0-9.]+))?"
)
FINAL_RE = re.compile(r"wrote\s+(\S+)\s+\((\d+)\s+bytes\)(?:\s+crc\s+([0-9a-fA-F]+))?")
RELOAD_RE = re.compile(r"exported_val_loss\s+([0-9.]+)")


def parse_train_log(log_path: str) -> dict:
    if not os.path.isfile(log_path):
        return {"exists": False, "epochs": []}
    raw = open(log_path, encoding="utf-8", errors="ignore").read()
    epochs = []
    exported_bytes = None
    exported_val_loss = None
    tpp_line = None
    split_line = None
    for ln in raw.splitlines():
        if "passes per example:" in ln:
            tpp_line = ln.strip()
        if "group val split:" in ln:
            split_line = ln.strip()
        m = EPOCH_RE.search(ln)
        if m:
            epochs.append({
                "epoch": int(m.group(1)),
                "totalEpochs": int(m.group(2)),
                "trainLoss": float(m.group(3)),
                "lrMult": float(m.group(4)),
                "valLoss": float(m.group(5)) if m.group(5) else None,
                "valBpb": float(m.group(6)) if m.group(6) else None,
            })
        mf = FINAL_RE.search(ln)
        if mf:
            exported_bytes = int(mf.group(2))
        mr = RELOAD_RE.search(ln)
        if mr:
            exported_val_loss = float(mr.group(1))
    return {
        "exists": True,
        "tppSummary": tpp_line,
        "splitSummary": split_line,
        "epochsLogged": len(epochs),
        "initialTrainLoss": epochs[0]["trainLoss"] if epochs else None,
        "finalTrainLoss": epochs[-1]["trainLoss"] if epochs else None,
        "bestValLossPreExport": min((e["valLoss"] for e in epochs if e["valLoss"] is not None), default=None),
        "finalValLossPreExport": next((e["valLoss"] for e in reversed(epochs) if e["valLoss"] is not None), None),
        "finalValBpbPreExport": next((e["valBpb"] for e in reversed(epochs) if e["valBpb"] is not None), None),
        "exportedBytes": exported_bytes,
        "exportedValLoss": exported_val_loss,
        "int8QuantLossDeltaNats": (
            round(exported_val_loss - next((e["valLoss"] for e in reversed(epochs) if e["valLoss"] is not None), exported_val_loss), 6)
            if exported_val_loss is not None and any(e["valLoss"] is not None for e in epochs)
            else None
        ),
        "curve": epochs,
    }


def analyze_weights(model, model_bytes: bytes) -> dict:
    total_params = sum(p.numel() for p in model.parameters())
    emb_params = model.emb.weight.numel()
    head_params = sum(p.numel() for p in model.head.parameters()) if model.head is not None else 0
    norm_params = model.gf.g.numel() + sum(b.g1.g.numel() + b.g2.g.numel() for b in model.blocks)
    block_2d_params = total_params - emb_params - head_params - norm_params

    layers = []
    for li, blk in enumerate(model.blocks):
        mats = {
            "wq": blk.wq.weight.detach().float(),
            "wk": blk.wk.weight.detach().float(),
            "wv": blk.wv.weight.detach().float(),
            "wo": blk.wo.weight.detach().float(),
            "f1": blk.f1.weight.detach().float(),
            "f2": blk.f2.weight.detach().float(),
        }
        m_stats = {}
        for mname, W in mats.items():
            svals = torch.linalg.svdvals(W)
            s_max = float(svals[0].item())
            frob2 = float((svals ** 2).sum().item())
            stable_rank = frob2 / max(s_max * s_max, 1e-12)
            p_sv = (svals / max(float(svals.sum().item()), 1e-12)).clamp_min(1e-12)
            eff_rank = float(torch.exp(-(p_sv * torch.log(p_sv)).sum()).item())
            row_max = W.abs().amax(dim=1)
            m_stats[mname] = {
                "shape": list(W.shape),
                "spectralNorm": round(s_max, 4),
                "frobeniusNorm": round(math.sqrt(frob2), 4),
                "stableRank": round(stable_rank, 2),
                "effectiveRank": round(eff_rank, 2),
                "nearZeroFrac": round(float((W.abs() < 1e-4).float().mean().item()), 5),
                "int8ScaleMedian": round(float((row_max / 127.0).median().item()), 6),
                "int8ScaleMax": round(float((row_max / 127.0).max().item()), 6),
            }
        layers.append({
            "layer": li,
            "g1Mean": round(float(blk.g1.g.detach().float().mean().item()), 4),
            "g2Mean": round(float(blk.g2.g.detach().float().mean().item()), 4),
            "matrices": m_stats,
        })

    return {
        "fileBytes": len(model_bytes),
        "fileMB": round(len(model_bytes) / 1e6, 4),
        "fileMiB": round(len(model_bytes) / 1048576.0, 4),
        "crc32Hex": f"{zlib.crc32(model_bytes) & 0xFFFFFFFF:08x}",
        "sha256Hex": hashlib.sha256(model_bytes).hexdigest(),
        "totalParameters": total_params,
        "parameterBreakdown": {
            "tiedTokenEmbedding": emb_params,
            "transformer2DMatrices": block_2d_params,
            "rmsNormGains": norm_params,
            "fiveHeadRouter": head_params,
        },
        "effectiveParametersWith2Loops": emb_params + head_params + norm_params + 2 * block_2d_params,
        "bitsPerParameterOnDisk": round((len(model_bytes) * 8.0) / total_params, 4),
        "compressionVsFp32": round((total_params * 4.0) / len(model_bytes), 3),
        "finalNormMean": round(float(model.gf.g.detach().float().mean().item()), 4),
        "layers": layers,
    }


def build_val_split(jsonl_path: str, tok, seed: int, ctx: int = 2048, max_tgt: int = 1900, val_frac: float = 0.04):
    max_p = max(1, ctx - max_tgt - 2)
    rows = [json.loads(l) for l in open(jsonl_path, encoding="utf-8") if l.strip()]

    def tbytes(ids):
        n = 0
        for i in ids:
            if i <= 1:
                continue
            n += len(tok.vocab[i]) if i < len(tok.vocab) else 1
        return n

    samples = []
    for r in rows:
        p = tok.encode(r["prompt"])
        if len(p) > max_p:
            hn = max(8, max_p // 2)
            p = p[:hn] + p[-(max_p - hn):]
        t = tok.encode(r["target"])[:max_tgt]
        seq = (p + [1] + t + [1])[: ctx + 1]
        group = r.get("group") or "misc"
        bucket = r.get("bucket") or "general"
        persp = r.get("perspective")
        samples.append({
            "seq": seq,
            "sep_len": len(p) + 1,
            "heads": r.get("heads") or [0.0] * 5,
            "target_bytes": tbytes(seq[len(p) + 1:]),
            "group": group,
            "bucket": bucket,
            "perspective": persp,
        })

    by_group = {}
    for i, s in enumerate(samples):
        by_group.setdefault(s["group"], []).append(i)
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
    val_samples = [samples[k] for k in range(len(samples)) if k in val_idx]
    train_samples = [samples[k] for k in range(len(samples)) if k not in val_idx]
    return train_samples, val_samples, len(groups), len({s["group"] for s in val_samples})


@torch.no_grad()
def eval_subset_metrics(model, subset: list[dict], device: str, batch_size: int = 24) -> dict:
    if not subset:
        return {}
    total_nll = 0.0
    total_toks = 0
    total_bytes = 0
    top1_hits = 0
    top5_hits = 0
    total_conf = 0.0
    head_abs_err = np.zeros(5, dtype=np.float64)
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
            nll = F.cross_entropy(logits_f[valid], tgt[valid], reduction="sum")
            total_nll += float(nll.item())
            total_toks += n_val
            probs = F.softmax(logits_f[valid], dim=-1)
            preds1 = logits_f[valid].argmax(dim=-1)
            top1_hits += int((preds1 == tgt[valid]).sum().item())
            top5 = logits_f[valid].topk(5, dim=-1).indices
            top5_hits += int((top5 == tgt[valid].unsqueeze(-1)).any(dim=-1).sum().item())
            total_conf += float(probs.gather(-1, tgt[valid].unsqueeze(-1)).sum().item())

        if heads is not None:
            h_prob = torch.sigmoid(heads.float())
            for bi, s in enumerate(chunk):
                pred_h = h_prob[bi, sep_pos[bi]].cpu().numpy()
                gt_h = np.array(s["heads"][:5], dtype=np.float64)
                head_abs_err += np.abs(pred_h - gt_h)
                head_count += 1

    mean_nll = total_nll / max(1, total_toks)
    bpb = (total_nll / math.log(2.0)) / max(1, total_bytes)
    head_names = ["halt", "tool", "cite", "safety", "media"]
    return {
        "examples": len(subset),
        "targetTokens": total_toks,
        "targetBytes": total_bytes,
        "nllNats": round(mean_nll, 5),
        "perplexity": round(math.exp(min(20.0, mean_nll)), 4),
        "bitsPerByte": round(bpb, 5),
        "top1AccuracyPct": round(100.0 * top1_hits / max(1, total_toks), 2),
        "top5AccuracyPct": round(100.0 * top5_hits / max(1, total_toks), 2),
        "meanTrueTokenProb": round(total_conf / max(1, total_toks), 4),
        "fiveHeadMae": {
            head_names[hi]: round(float(head_abs_err[hi] / max(1, head_count)), 4)
            for hi in range(5)
        },
    }


@torch.no_grad()
def measure_banach_and_relu2(model, val_samples: list[dict], device: str) -> dict:
    # Measure empirical Banach contraction ratio ||x^(2)-x^(1)|| / ||x^(1)-x^(0)|| and ReLU^2 sparsity
    sample_chunk = val_samples[: min(64, len(val_samples))]
    max_len = min(512, max(len(s["seq"]) for s in sample_chunk))
    B = len(sample_chunk)
    idx = torch.zeros((B, max_len), dtype=torch.long, device=device)
    for bi, s in enumerate(sample_chunk):
        sq = s["seq"][:max_len]
        idx[bi, :len(sq)] = torch.tensor(sq, dtype=torch.long, device=device)

    relu2_zeros = []
    hooks = []
    for blk in model.blocks:
        def _hk(_mod, _inp, out):
            a = F.relu(out)
            a2 = a * a
            relu2_zeros.append(float((a2 == 0).float().mean().item()))
        hooks.append(blk.f1.register_forward_hook(_hk))

    # Trace pass_states manually across 3 loops
    x = model.emb(idx)
    states = [x.float().clone()]
    for k in range(3):
        vscale = (model.banach_gamma ** k) if model.banach_align else 1.0
        for blk in model.blocks:
            x = blk(x, model.mask, model.cos, model.sin, vscale, None)
        states.append(x.float().clone())

    for h in hooks:
        h.remove()

    d1 = (states[1] - states[0]).norm(dim=-1)
    d2 = (states[2] - states[1]).norm(dim=-1)
    d3 = (states[3] - states[2]).norm(dim=-1)
    r12 = (d2 / d1.clamp_min(1e-6)).flatten().cpu().numpy()
    r23 = (d3 / d2.clamp_min(1e-6)).flatten().cpu().numpy()

    loop_scaling = {}
    orig_loops = getattr(model, "inference_loops", 0)
    for lp in (1, 2, 3, 4):
        model.inference_loops = lp
        m_lp = eval_subset_metrics(model, val_samples, device, batch_size=24)
        loop_scaling[f"loops_{lp}"] = {
            "nllNats": m_lp["nllNats"],
            "bitsPerByte": m_lp["bitsPerByte"],
            "top1AccuracyPct": m_lp["top1AccuracyPct"],
            "perplexity": m_lp["perplexity"],
        }
    model.inference_loops = orig_loops

    width_scaling = {}
    for wm in (0.5, 0.75, 1.0):
        # Quick forward loss check at width_mult
        with torch.amp.autocast("cuda", dtype=torch.bfloat16):
            lg, _, _ = model(idx[:, :-1], width_mult=wm)
        finite_ok = bool(torch.isfinite(lg).all().item())
        width_scaling[f"width_{wm}"] = {"finiteLogits": finite_ok, "vocabDim": lg.shape[-1]}

    return {
        "configuredGamma": model.banach_gamma,
        "loop1to2RatioMean": round(float(np.mean(r12)), 4),
        "loop1to2RatioMedian": round(float(np.median(r12)), 4),
        "loop1to2RatioP95": round(float(np.percentile(r12, 95)), 4),
        "loop1to2ContractivePct": round(float(np.mean(r12 < 1.0) * 100.0), 2),
        "loop2to3RatioMean": round(float(np.mean(r23)), 4),
        "loop2to3ContractivePct": round(float(np.mean(r23 < 1.0) * 100.0), 2),
        "relu2ActivationZeroSparsityPct": round(float(np.mean(relu2_zeros) * 100.0), 2),
        "loopDepthValScaling": loop_scaling,
        "matryoshkaWidthSanity": width_scaling,
    }


@torch.no_grad()
def benchmark_a100_throughput(model, device: str) -> dict:
    torch.cuda.reset_peak_memory_stats(device)
    grid = []
    for B in (1, 8, 32, 64):
        for T in (256, 512, 1024, 2048):
            if B * T > 65536:
                continue
            x = torch.randint(2, model.VOCAB, (B, T), dtype=torch.long, device=device)
            # Warmup
            with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                _ = model(x)
            torch.cuda.synchronize(device)
            iters = 8 if (B * T <= 16384) else 4
            t0 = time.perf_counter()
            with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                for _ in range(iters):
                    _ = model(x)
            torch.cuda.synchronize(device)
            dt = (time.perf_counter() - t0) / iters
            tok_s = (B * T) / max(dt, 1e-9)
            grid.append({
                "batch": B,
                "seqLen": T,
                "latencyMs": round(dt * 1000.0, 3),
                "prefillTokPerSec": round(tok_s, 1),
            })

    # Autoregressive greedy rollout benchmark on GPU (B=1 and B=32, 128 tokens)
    decode_bench = {}
    for B in (1, 32):
        cur = torch.randint(2, model.VOCAB, (B, 32), dtype=torch.long, device=device)
        torch.cuda.synchronize(device)
        t0 = time.perf_counter()
        steps = 96
        with torch.amp.autocast("cuda", dtype=torch.bfloat16):
            for _ in range(steps):
                lg, _, _ = model(cur)
                nxt = lg[:, -1:, :].argmax(dim=-1)
                cur = torch.cat([cur, nxt], dim=1)
        torch.cuda.synchronize(device)
        dt = time.perf_counter() - t0
        decode_bench[f"batch_{B}"] = {
            "steps": steps,
            "totalTokensGenerated": B * steps,
            "elapsedMs": round(dt * 1000.0, 2),
            "aggregateTokPerSec": round((B * steps) / max(dt, 1e-9), 1),
            "perStreamTokPerSec": round(steps / max(dt, 1e-9), 1),
        }

    peak_mb = torch.cuda.max_memory_allocated(device) / (1024.0 * 1024.0)
    return {
        "gpuName": torch.cuda.get_device_name(device),
        "cudaDevice": device,
        "peakVramAllocatedMiB": round(peak_mb, 2),
        "bf16SdpaPrefillGrid": grid,
        "autoregressiveGpuDecode": decode_bench,
    }


def evaluate_single_persona(spec: tuple[str, int, int, str, str, str]) -> tuple[str, dict]:
    name, gpu_idx, seed, model_path, jsonl_path, log_path = spec
    device = f"cuda:{gpu_idx}" if torch.cuda.is_available() and gpu_idx < torch.cuda.device_count() else "cuda:0"
    torch.cuda.set_device(device)
    t3.SDPA["on"] = True

    vocab_path = os.path.join(ROOT, "data", "trinity_20mb", "trinity_20mb_vocab512.json")
    tok = t3.load_tokenizer(vocab_path)
    model_bytes = open(model_path, "rb").read()
    model = continual.load_roy3_weights(model_path, device)
    model.eval()

    log_info = parse_train_log(log_path)
    w_info = analyze_weights(model, model_bytes)
    train_s, val_s, total_groups, val_groups = build_val_split(jsonl_path, tok, seed=seed)

    overall_val = eval_subset_metrics(model, val_s, device)
    # Also evaluate a 512-row train subsample to quantify exact generalization gap!
    train_sub = eval_subset_metrics(model, train_s[:512], device)

    by_bucket = {}
    for s in val_s:
        by_bucket.setdefault(s["bucket"], []).append(s)
    # If group split left any bucket sparse in val, also evaluate full bucket across dataset (marked clearly)
    bucket_metrics = {}
    for b_name, b_rows in sorted(by_bucket.items()):
        bucket_metrics[b_name] = eval_subset_metrics(model, b_rows, device)

    all_by_bucket = {}
    for s in (val_s + train_s):
        all_by_bucket.setdefault(s["bucket"], []).append(s)
    full_bucket_audit = {}
    for b_name, b_rows in sorted(all_by_bucket.items()):
        full_bucket_audit[b_name] = eval_subset_metrics(model, b_rows[:240], device)

    banach_info = measure_banach_and_relu2(model, val_s, device)
    bench_info = benchmark_a100_throughput(model, device)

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
        "generalizationGapNats": round(overall_val["nllNats"] - train_sub["nllNats"], 5),
        "heldOutValByBucket": bucket_metrics,
        "perBucket240SampleAudit": full_bucket_audit,
        "banachAndRelu2Forensics": banach_info,
        "a100ThroughputBenchmark": bench_info,
    }


def main():
    t0 = time.perf_counter()
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "/workspace/out"
    data_dir = os.path.join(ROOT, "data", "trinity_20mb")

    all_candidates = [
        ("kaizo",       0, 101, os.path.join(out_dir, "kaizo_20m.roy3"),       os.path.join(data_dir, "kaizo_train.jsonl"),       os.path.join(out_dir, "kaizo_train.log")),
        ("candor",      1, 202, os.path.join(out_dir, "candor_20m.roy3"),      os.path.join(data_dir, "candor_train.jsonl"),      os.path.join(out_dir, "candor_train.log")),
        ("evelyn",      2, 303, os.path.join(out_dir, "evelyn_20m.roy3"),      os.path.join(data_dir, "evelyn_train.jsonl"),      os.path.join(out_dir, "evelyn_train.log")),
        ("phillips_pp", 1, 404, os.path.join(out_dir, "phillips_pp_20m.roy3"), os.path.join(data_dir, "phillips_pp_train.jsonl"), os.path.join(out_dir, "phillips_pp_train.log")),
    ]
    specs = []
    ngpu = max(1, torch.cuda.device_count())
    for idx_sp, (nm, _, sd, mp, jp, lp) in enumerate(all_candidates):
        if os.path.isfile(mp) and os.path.isfile(jp):
            specs.append((nm, len(specs) % ngpu, sd, mp, jp, lp))

    results = {}
    with ProcessPoolExecutor(max_workers=min(len(specs), ngpu), mp_context=multiprocessing.get_context("spawn")) as ex:
        futs = [ex.submit(evaluate_single_persona, sp) for sp in specs]
        for f in as_completed(futs):
            k, v = f.result()
            results[k] = v
            print(f"[GPU-TELEMETRY] Completed {k}: heldOut nll={v['heldOutValOverall']['nllNats']} bpb={v['heldOutValOverall']['bitsPerByte']} top1={v['heldOutValOverall']['top1AccuracyPct']}%")

    payload = {
        "generatedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "pytorchVersion": torch.__version__,
        "cudaVersion": torch.version.cuda,
        "gpuCount": torch.cuda.device_count(),
        "gpuNames": [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())],
        "wallTimeSec": round(time.perf_counter() - t0, 2),
        "models": {sp[0]: results[sp[0]] for sp in specs},
    }
    out_json = os.path.join(out_dir, "runpod_gpu_exhaustive_telemetry.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"[GPU-TELEMETRY] Wrote {out_json} in {payload['wallTimeSec']}s")


if __name__ == "__main__":
    main()
