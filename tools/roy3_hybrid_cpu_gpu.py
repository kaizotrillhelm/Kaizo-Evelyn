#!/usr/bin/env python3
"""tools/roy3_hybrid_cpu_gpu.py
Genuine Heterogeneous CPU + CUDA GPU ROY3 (+ .tlora) Inference & Parity Engine.

Splits work across BOTH the host CPU and the local NVIDIA GPU:
  - CPU side (multi-thread OpenMP AVX2 + Python control):
      * CodeSubwordTokenizer exact encoding & subword decoding
      * Token embedding lookup + early Transformer blocks 0..(cpu_layers-1) on CPU
        (configurable `--cpu-layers`, default 2 of 12 layers -> ~17% CPU / ~83% GPU compute,
         plus 100% CPU control, pointer-copy span boost, and syntax/AST checks)
      * Pointer-copy exact quoted-title span tracking (`<title>` / `<h1>`, matching js/evelyn_roy3.js)
  - CUDA GPU side (Tensor Core / FP32-BF16 KV-cached execution):
      * Upper Transformer blocks cpu_layers..(L-1) across all Banach Contraction passes (`trainLoops`)
      * Hot-swapped Int8-dequantized `.tlora` adapters (`y += (alpha/rank) * B(Ax)`)
      * Tied `VOCAB x D` LM-head projection + 5-head assistant router
      * Batched multi-prompt KV-cached prefill & decode (`generate_batch`) for rapid 10+ scene runs

Usage (CLI JSON batch mode):
  python tools/roy3_hybrid_cpu_gpu.py --model <path.roy3> --vocab <vocab.json> \
      [--tlora <path.tlora>] [--cpu-layers 2] [--cuda-device 0] \
      --jobs-json <jobs.json> --out-json <results.json>
"""
import argparse
import ctypes
import json
import math
import os
import re
import struct
import sys
import time
import warnings
import zlib

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", message=".*pynvml.*")

import numpy as np
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tlora_io

HARD_MAX_ROY3_CTX = 1048576
STRONG_MIN_CTX = 262144
STRONG_RAM_BYTES = 16 * 1024 * 1024 * 1024
STRONG_MIN_CPUS = 8
MIB = 1024 * 1024


def query_host_ram_bytes() -> tuple[int, int]:
    """Returns (free_bytes, total_bytes) of host physical RAM."""
    if os.name == "nt":
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            ms = MEMORYSTATUSEX()
            ms.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
                return int(ms.ullAvailPhys), int(ms.ullTotalPhys)
        except Exception:
            pass
    else:
        try:
            pg = int(os.sysconf("SC_PAGE_SIZE"))
            tot = int(os.sysconf("SC_PHYS_PAGES"))
            av = int(os.sysconf("SC_AVPHYS_PAGES")) if "SC_AVPHYS_PAGES" in os.sysconf_names else (tot // 2)
            if pg > 0 and tot > 0:
                return max(pg, av * pg), tot * pg
        except Exception:
            pass
    return 2048 * MIB, 8192 * MIB


def minimum_live_context(bytes_per_token, total_bytes=None, cpu_count=None, model_count=1):
    """Pool floor shared by every agent and every model alive at once.
    A strong machine keeps 256k. A weaker machine uses one tenth of total RAM.
    The pool ceiling is 1,048,576. model_count does not change this floor; plan_context_pool splits it.
    Returns (machine class, floor tokens, ceiling tokens, model count)."""
    if total_bytes is None:
        _free, total_bytes = query_host_ram_bytes()
    if cpu_count is None:
        cpu_count = os.cpu_count() or 1
    n = max(1, int(model_count or 1))
    bpt = max(1, int(bytes_per_token))
    strong = int(total_bytes) >= STRONG_RAM_BYTES and int(cpu_count) >= STRONG_MIN_CPUS
    if strong:
        return "strong", STRONG_MIN_CTX, HARD_MAX_ROY3_CTX, n
    budget = int(total_bytes) // 10
    toks = budget // bpt
    aligned = (toks >> 6) << 6
    if aligned < 256:
        aligned = 256
    if aligned > HARD_MAX_ROY3_CTX:
        aligned = HARD_MAX_ROY3_CTX
    return "weak", aligned, HARD_MAX_ROY3_CTX, n


def plan_context_pool(bytes_per_token, model_count=1, per_model_full=False, total_bytes=None, cpu_count=None, hardware_max_ctx=None, hardware_fit_tokens=None):
    """Shared pool by default: one 256k-or-tenth floor and one 1,048,576 ceiling, split across models.
    per_model_full gives every model its own floor and its own ceiling."""
    klass, floor, _ceil, _n = minimum_live_context(bytes_per_token, total_bytes, cpu_count, model_count)
    cap = HARD_MAX_ROY3_CTX if hardware_max_ctx is None else min(HARD_MAX_ROY3_CTX, int(hardware_max_ctx))
    pool_min = min(int(floor), cap)
    n = max(1, int(model_count))
    if per_model_full:
        fit = cap if hardware_fit_tokens is None else int(hardware_fit_tokens)
        grant = min(HARD_MAX_ROY3_CTX, fit // n)
        grant = HARD_MAX_ROY3_CTX if grant >= HARD_MAX_ROY3_CTX else (grant >> 6) << 6
        each_max = grant
        each_min = min(int(floor), each_max)
        shares = [{"minimumCtx": each_min, "maximumCtx": each_max, "ctx": each_max} for _ in range(n)]
        return {"mode": "perModelFull", "machineClass": klass, "poolMinimum": int(floor), "poolMaximum": HARD_MAX_ROY3_CTX,
                "fitsMinimum": each_max >= int(floor), "shares": shares,
                "totalMaximumTokens": HARD_MAX_ROY3_CTX * n}
    weights = [1] * n
    def split_exact(total):
        piece = (int(total) // n) >> 6 << 6
        out = [piece] * n
        rem = int(total) - piece * n
        i = 0
        while rem >= 64:
            out[i % n] += 64
            rem -= 64
            i += 1
        if rem > 0:
            out[0] += rem
        return out
    mins = split_exact(pool_min)
    maxs = split_exact(cap)
    shares = [{"minimumCtx": mins[i], "maximumCtx": maxs[i], "ctx": maxs[i]} for i in range(n)]
    return {"mode": "shared", "machineClass": klass, "poolMinimum": pool_min, "poolMaximum": cap,
            "fitsMinimum": cap >= int(floor), "shares": shares, "totalMaximumTokens": cap}


def compute_ram_reserve_bytes(free_b: int, total_b: int) -> int:
    """Anti-freeze host RAM safety buffer (~8% of total RAM clamped to [512 MiB, 2048 MiB])."""
    if total_b > 0:
        res = max(512 * MIB, min(2048 * MIB, int(total_b * 0.08)))
        if free_b <= res + 64 * MIB:
            return max(16 * MIB, int(free_b * 0.20))
        return res
    return max(16 * MIB, min(2048 * MIB, int(free_b * 0.15)))


def compute_vram_reserve_bytes(free_b: int, total_b: int) -> int:
    """Anti-freeze GPU VRAM safety buffer (~8% of total VRAM clamped to [512 MiB, 1536 MiB])."""
    base = max(512 * MIB, min(1536 * MIB, int(total_b * 0.08))) if total_b > 0 else (512 * MIB)
    return base


def select_safe_cuda_device(requested_dev: str, min_usable_bytes: int = 256 * MIB) -> torch.device:
    """Picks requested CUDA device if it has safe anti-freeze VRAM headroom; otherwise picks best safe GPU or CPU."""
    if not torch.cuda.is_available():
        return torch.device("cpu")
    n = torch.cuda.device_count()
    req_idx = 0
    if ":" in str(requested_dev):
        try:
            req_idx = int(str(requested_dev).split(":")[1])
        except Exception:
            req_idx = 0
    best_idx = -1
    best_usable = 0
    for idx in range(n):
        try:
            free_b, total_b = torch.cuda.mem_get_info(idx)
        except Exception:
            props = torch.cuda.get_device_properties(idx)
            free_b, total_b = int(props.total_memory), int(props.total_memory)
        usable = max(0, int(free_b) - compute_vram_reserve_bytes(int(free_b), int(total_b)))
        if idx == req_idx and usable >= min_usable_bytes:
            return torch.device(f"cuda:{idx}")
        if usable >= min_usable_bytes and usable > best_usable:
            best_usable = usable
            best_idx = idx
    if best_idx >= 0:
        return torch.device(f"cuda:{best_idx}")
    return torch.device("cpu")


def load_subword_vocab(vocab_path: str):
    data = json.load(open(vocab_path, "r", encoding="utf-8"))
    if isinstance(data, dict) and "extra" in data:
        tokens = ["", ""] + [chr(i) for i in range(2, 256)]
        seen = set()
        for ex in data["extra"]:
            s = str(ex)
            if len(s) >= 2 and s not in seen:
                seen.add(s)
                tokens.append(s)
    elif isinstance(data, dict) and "tokens" in data:
        tokens = data["tokens"]
    else:
        tokens = data

    trie = {}
    for idx in range(256, len(tokens)):
        s = tokens[idx]
        node = trie
        for ch in s:
            nxt = node.get(ch)
            if nxt is None:
                nxt = {}
                node[ch] = nxt
            node = nxt
        node[""] = idx

    def encode(text: str) -> list[int]:
        out = []
        i, n = 0, len(text)
        while i < n:
            node = trie.get(text[i])
            if node is not None:
                hit = -1
                hit_end = i + 1
                j = i + 1
                while j < n:
                    node = node.get(text[j])
                    if node is None:
                        break
                    j += 1
                    tid = node.get("")
                    if tid is not None:
                        hit = tid
                        hit_end = j
                if hit >= 0:
                    out.append(hit)
                    i = hit_end
                    continue
            c0 = ord(text[i]) & 0xFF
            out.append(32 if c0 <= 1 else c0)
            i += 1
        return out

    def decode(ids: list[int]) -> str:
        parts = []
        for tid in ids:
            if 1 < tid < len(tokens):
                parts.append(tokens[tid])
        return "".join(parts)

    return {"tokens": tokens, "encode": encode, "decode": decode, "vocab_size": len(tokens)}


def read_int8_table(buf: bytes, off: int, rows: int, cols: int):
    # Vectorized read of [rows * (4-byte float32 scale + cols int8)]
    row_stride = 4 + cols
    chunk = np.frombuffer(buf, dtype=np.uint8, count=rows * row_stride, offset=off).reshape(rows, row_stride)
    scales = np.frombuffer(chunk[:, :4].tobytes(), dtype="<f4").reshape(rows, 1)
    weights_q = chunk[:, 4:].view(np.int8).astype(np.float32)
    w_f32 = weights_q * scales
    return torch.from_numpy(w_f32), off + rows * row_stride


def read_f32_vec(buf: bytes, off: int, n: int):
    arr = np.frombuffer(buf, dtype="<f4", count=n, offset=off).copy()
    return torch.from_numpy(arr), off + 4 * n


def parse_tlora_bytes(buf: bytes) -> dict:
    assert buf[:4] == b"TLRA", "Invalid TLORA magic"
    ver = buf[4]
    assert ver in (1, 2), f"Unsupported TLORA version {ver}"
    rank = struct.unpack_from("<H", buf, 6)[0]
    alpha = struct.unpack_from("<f", buf, 8)[0]
    crc = struct.unpack_from("<I", buf, 12)[0]
    dims_raw = buf[16:32]
    assert (zlib.crc32(dims_raw) & 0xFFFFFFFF) == crc, "TLORA dims CRC mismatch"
    vocab, ctx, D, L, H, HID = struct.unpack_from("<IIHHHH", buf, 16)
    n_ad = struct.unpack_from("<H", buf, 32)[0]
    kv_heads = struct.unpack_from("<H", buf, 34)[0] if ver >= 2 else 0
    moe_exp = struct.unpack_from("<H", buf, 36)[0] if ver >= 2 else 0
    off = 40
    adapters = {}
    for _ in range(n_ad):
        layer, ti, _pad = struct.unpack_from("<HBB", buf, off)
        off += 4
        name = tlora_io.TARGETS[ti]
        if name == "f1":
            rows, cols = HID, D
        elif name == "f2":
            rows, cols = D, HID
        elif name == "router":
            rows, cols = (moe_exp or 2), D
        elif kv_heads and name in ("wk", "wv"):
            rows, cols = (kv_heads * (D // H)), D
        else:
            rows, cols = D, D
        A_t, off = read_int8_table(buf, off, rank, cols)
        B_t, off = read_int8_table(buf, off, rows, rank)
        adapters[(layer, name)] = {"A": A_t, "B": B_t, "scale": float(alpha) / float(rank)}
    meta = None
    if ver >= 2 and off + 4 <= len(buf):
        mlen = struct.unpack_from("<I", buf, off)[0]
        off += 4
        if off + mlen <= len(buf):
            try:
                meta = json.loads(buf[off:off + mlen].decode("utf-8"))
            except Exception:
                meta = None
    return {
        "version": ver,
        "rank": rank,
        "alpha": alpha,
        "scale": float(alpha) / float(rank),
        "spec": {"VOCAB": vocab, "CTX": ctx, "D": D, "L": L, "H": H, "HID": HID, "kvHeads": kv_heads},
        "adapters": adapters,
        "meta": meta or {},
    }


def window_95_bounds_infer(eff_ctx: int) -> tuple[int, int]:
    c = max(4, int(eff_ctx))
    ctx_95 = max(2, int(c * 0.95))
    if ctx_95 >= c:
        ctx_95 = c - 1
    return ctx_95, max(1, c - ctx_95)


def _salience_infer(tid: int) -> int:
    t = int(tid)
    if t <= 32:
        return 0
    if t >= 256:
        return 4
    if (48 <= t <= 57) or (65 <= t <= 90) or (97 <= t <= 122) or t == 95:
        return 3
    if 33 <= t < 127:
        return 2
    return 1


def condense_overflow_tokens_infer(overflow_ids: list[int], target_len: int) -> list[int]:
    """Condense overflow tokens past 95% into target_len tokens while keeping start, middle, and end."""
    clean = [int(tid) if int(tid) > 1 else 32 for tid in overflow_ids]
    cap = max(1, int(target_len))
    n = len(clean)
    if n == 0:
        return []
    if n <= cap:
        return clean[:cap]
    span_w = min(4, max(1, cap // 8)) if cap >= 8 else 1
    n_groups = max(1, cap // span_w)
    out: list[int] = []
    seen_first: set[int] = set()
    for g in range(n_groups):
        reg_lo = (g * n) // n_groups
        reg_hi = ((g + 1) * n) // n_groups
        if reg_hi <= reg_lo:
            reg_hi = min(n, reg_lo + 1)
        w = min(span_w, reg_hi - reg_lo, cap - len(out))
        if w <= 0:
            break
        max_start = max(reg_lo, reg_hi - w)
        if g == n_groups - 1 and max_start > reg_lo:
            best_pos = max_start
        else:
            stride = max(1, (max_start - reg_lo) // 16)
            best_pos = reg_lo
            best_sc = -1
            pos = reg_lo
            while pos <= max_start:
                sc = 0
                for k in range(w):
                    sc += _salience_infer(clean[pos + k])
                lead = clean[pos]
                if lead not in seen_first and lead > 32:
                    sc += 2
                if sc > best_sc:
                    best_sc = sc
                    best_pos = pos
                pos += stride
        seen_first.add(clean[best_pos])
        out.extend(clean[best_pos:best_pos + w])
        if len(out) >= cap:
            break
    while len(out) < cap:
        mid_idx = (n // 3) + (len(out) % max(1, n // 3))
        out.append(clean[min(n - 1, mid_idx)])
    return out[:cap]


def prepare_prompt_for_window_95(raw_ids: list[int], eff_ctx: int, max_tokens: int = 1650) -> dict:
    """Applies the 2026-11-30 Large-Briefs-One-Body rule for inference up to 1,048,576 tokens:
      - Strips any internal end token (1) so an end token never splits the prompt body.
      - Under 95% (len < ctx_95): prefilled whole with nothing concatenated and zero slicing.
      - At 95%    (len == ctx_95): prefilled whole; generation uses the remaining 5%.
      - Past 95%  (len > ctx_95): first 95% kept whole; ONLY overflow past 95% is condensed.
    """
    ctx_95, rem_5 = window_95_bounds_infer(eff_ctx)
    clean = [int(tid) if int(tid) > 1 else 32 for tid in raw_ids]
    if not clean:
        clean = [32]
    n_sub = len(clean)
    if n_sub < ctx_95:
        gen_room = max(0, int(eff_ctx) - n_sub)
        return {
            "ids": clean,
            "window_case": "under_95",
            "ctx_95": ctx_95,
            "rem_5": rem_5,
            "submitted_tokens": n_sub,
            "uncondensed_tokens": n_sub,
            "overflow_tokens": 0,
            "condensed_tokens": 0,
            "gen_budget": min(max(0, int(max_tokens)), gen_room),
        }
    if n_sub == ctx_95:
        return {
            "ids": clean,
            "window_case": "at_95",
            "ctx_95": ctx_95,
            "rem_5": rem_5,
            "submitted_tokens": n_sub,
            "uncondensed_tokens": n_sub,
            "overflow_tokens": 0,
            "condensed_tokens": 0,
            "gen_budget": min(max(0, int(max_tokens)), rem_5),
        }
    head_95 = clean[:ctx_95]
    overflow = clean[ctx_95:]
    if int(max_tokens) <= 0:
        cond_budget = rem_5
    else:
        cond_budget = max(1, min(len(overflow), max(1, rem_5 // 2)))
    condensed = condense_overflow_tokens_infer(overflow, cond_budget)
    seq_ids = head_95 + condensed
    gen_room = max(0, int(eff_ctx) - len(seq_ids))
    return {
        "ids": seq_ids,
        "window_case": "past_95",
        "ctx_95": ctx_95,
        "rem_5": rem_5,
        "submitted_tokens": n_sub,
        "uncondensed_tokens": ctx_95,
        "overflow_tokens": len(overflow),
        "condensed_tokens": len(condensed),
        "gen_budget": min(max(0, int(max_tokens)), gen_room),
    }


class HybridRoy3CpuGpuEngine:
    """Runs ROY3 + .tlora across BOTH multi-core CPU and CUDA GPU with KV caching (BF16 Tensor Cores by default)."""

    def __init__(self, roy3_path: str, gpu_device: str = "cuda:0", cpu_layers: int = 2, cpu_threads: int = 8, resize_ctx: int = 0, gpu_dtype: str = "bf16"):
        if cpu_threads > 0:
            torch.set_num_threads(cpu_threads)
        self.cpu_threads = torch.get_num_threads()
        self.cpu_device = torch.device("cpu")

        raw = open(roy3_path, "rb").read()
        assert raw[:4] == b"ROY3", f"Not a ROY3 file: {roy3_path}"
        est_f32_weight_bytes = int(len(raw) * 3) + 128 * MIB
        if str(gpu_device).startswith("cuda") and torch.cuda.is_available():
            self.gpu_device = select_safe_cuda_device(gpu_device, min_usable_bytes=est_f32_weight_bytes)
        else:
            self.gpu_device = torch.device("cpu")
        self.has_cuda = (self.gpu_device.type == "cuda")
        self.use_gpu_bf16 = bool(self.has_cuda and str(gpu_dtype).lower() in ("bf16", "bfloat16") and torch.cuda.is_bf16_supported())
        self.gpu_dtype = torch.bfloat16 if self.use_gpu_bf16 else torch.float32
        self.gpu_dtype_name = "bf16" if self.use_gpu_bf16 else "fp32"
        self.base_crc = zlib.crc32(raw) & 0xFFFFFFFF
        vocab, ctx, D, L, H, HID, flags, nheads = struct.unpack_from("<IIHHHHHH", raw, 4)
        self.nominal_ctx = ctx
        self.VOCAB, self.CTX, self.D, self.L, self.H, self.HID = vocab, ctx, D, L, H, HID
        self.HD = D // H
        self.NHEADS = nheads
        self.use_rope = bool(flags & 1)
        self.train_loops = ((flags >> 8) & 0x1F) if (flags & 4) else 1
        if self.train_loops < 1:
            self.train_loops = 1
        self.inference_loops = self.train_loops

        off = 24
        assert not (flags & 8), "HybridRoy3CpuGpuEngine expects dense/GQA ROY3"
        self.scale_mode = 0
        self.banach_gamma = 0.75
        self.smelt_from, self.smelt_to = 0, 0
        if flags & 16:
            fr, to, mode, gm_b = struct.unpack_from("<BBBB", raw, off)
            self.smelt_from, self.smelt_to = fr, to
            self.scale_mode = mode
            if 16 <= gm_b <= 248:
                self.banach_gamma = gm_b / 256.0
            off += 4
        self.kv_heads = H
        if flags & 32:
            self.kv_heads = struct.unpack_from("<H", raw, off)[0]
            off += 4
        self.relu2 = bool(flags & 64)
        if flags & 64:
            off += 2
        self.engram_cfg = None
        if flags & 128:
            ng_e, sl_e, dm_e = struct.unpack_from("<HHH", raw, off)
            self.engram_cfg = (ng_e, sl_e, dm_e)
            off += 8
        self.rope_base = 10000.0
        if flags & 0x8000:
            self.rope_base = struct.unpack_from("<f", raw, off)[0]
            off += 4

        self.kd = self.kv_heads * self.HD
        self.kv_group = self.H // self.kv_heads
        self.att_div = math.sqrt(self.HD)
        self.cpu_layers = max(0, min(self.L, int(cpu_layers))) if self.has_cuda else self.L

        # Compute Banach / DeepLoop pass scales matching js/evelyn_roy3.js
        self.loop_scales = self._compute_loop_scales(self.inference_loops, self.scale_mode, self.banach_gamma)

        # Read weights and pin layers 0..(cpu_layers-1) + token lookup on CPU,
        # and layers cpu_layers..(L-1) + LM head on CUDA GPU!
        emb_w, off = read_int8_table(raw, off, vocab, D)
        self.emb_cpu = emb_w.to(self.cpu_device)
        self.emb_gpu = emb_w.to(self.gpu_device)
        self.pos_cpu = None
        if not self.use_rope:
            pos_w, off = read_int8_table(raw, off, ctx, D)
            self.pos_cpu = pos_w.to(self.cpu_device)

        self.layers = []
        for l in range(L):
            dev = self.cpu_device if l < self.cpu_layers else self.gpu_device
            g1, off = read_f32_vec(raw, off, D)
            wq, off = read_int8_table(raw, off, D, D)
            wk, off = read_int8_table(raw, off, self.kd, D)
            wv, off = read_int8_table(raw, off, self.kd, D)
            wo, off = read_int8_table(raw, off, D, D)
            g2, off = read_f32_vec(raw, off, D)
            f1, off = read_int8_table(raw, off, HID, D)
            f2, off = read_int8_table(raw, off, D, HID)
            self.layers.append({
                "dev": dev,
                "g1": g1.to(dev), "g1_orig": g1.to(dev).clone(),
                "wq_base": wq.to(dev), "wq": wq.to(dev).clone(),
                "wk_base": wk.to(dev), "wk": wk.to(dev).clone(),
                "wv_base": wv.to(dev), "wv": wv.to(dev).clone(),
                "wo_base": wo.to(dev), "wo": wo.to(dev).clone(),
                "g2": g2.to(dev), "g2_orig": g2.to(dev).clone(),
                "f1_base": f1.to(dev), "f1": f1.to(dev).clone(),
                "f2_base": f2.to(dev), "f2": f2.to(dev).clone(),
            })

        gf, off = read_f32_vec(raw, off, D)
        self.gf = gf.to(self.gpu_device)
        self.gf_orig = self.gf.clone()
        self.head_w, self.head_b = None, None
        if nheads > 0:
            hw, off = read_int8_table(raw, off, nheads, D)
            hb, off = read_f32_vec(raw, off, nheads)
            self.head_w = hw.to(self.gpu_device)
            self.head_b = hb.to(self.gpu_device)
        self.engram_slots = 0
        self.engram_cpu = None
        self.engram_gpu = None
        if self.engram_cfg is not None:
            _ng_e, sl_e, dm_e = self.engram_cfg
            eg_w, off = read_int8_table(raw, off, sl_e, dm_e)
            self.engram_slots = int(sl_e)
            self.engram_cpu = eg_w.to(self.cpu_device)
            self.engram_gpu = eg_w.to(self.gpu_device)

        # Probe live hardware-state maximum token window (minus anti-freeze RAM & VRAM buffers) up to 1,048,576!
        self._orig_rope_base = self.rope_base
        self._rope_cap = 0
        self.lora_train_ctx = 0
        hw_max_ctx = self._probe_hardware_max_ctx()
        target_max_ctx = int(resize_ctx) if (resize_ctx and int(resize_ctx) > 0) else hw_max_ctx
        if not self.use_rope:
            target_max_ctx = ctx
        self.CTX = max(ctx, min(HARD_MAX_ROY3_CTX, target_max_ctx))
        # Always initialize RoPE at exact nominal_ctx so sequences <= nominal_ctx preserve 100% native training
        # RoPE frequencies; _ensure_rope lazily scales up toward self.CTX only when a sequence actually exceeds nominal_ctx.
        self._ensure_rope(self.nominal_ctx)

        self.pointer_copy = {"boost": 32.0}
        self.active_tlora = None

    def _probe_hardware_max_ctx(self, batch_size: int = 1) -> int:
        if not self.use_rope:
            return self.nominal_ctx
        B = max(1, int(batch_size))
        free_ram, tot_ram = query_host_ram_bytes()
        usable_ram = max(16 * MIB, free_ram - compute_ram_reserve_bytes(free_ram, tot_ram))
        cpu_l = max(1, self.cpu_layers) if self.cpu_layers > 0 else 0
        ram_bpt = B * cpu_l * self.inference_loops * 2 * self.kv_heads * self.HD * 4 + self.HD * 4
        max_by_ram = HARD_MAX_ROY3_CTX if ram_bpt <= 0 else (usable_ram // max(64, ram_bpt))

        max_by_vram = HARD_MAX_ROY3_CTX
        if self.has_cuda:
            try:
                free_v, tot_v = torch.cuda.mem_get_info(self.gpu_device)
            except Exception:
                props = torch.cuda.get_device_properties(self.gpu_device)
                free_v, tot_v = int(props.total_memory), int(props.total_memory)
            reserve_v = compute_vram_reserve_bytes(int(free_v), int(tot_v)) + 256 * MIB
            usable_v = max(0, int(free_v) - reserve_v)
            gpu_l = max(1, self.L - self.cpu_layers)
            elem_bytes = 2 if self.use_gpu_bf16 else 4
            vram_bpt = B * gpu_l * self.inference_loops * 2 * self.kv_heads * self.HD * elem_bytes + self.HD * elem_bytes
            if usable_v <= 0:
                max_by_vram = self.nominal_ctx
            else:
                max_by_vram = usable_v // max(64, vram_bpt)

        fit = int(min(HARD_MAX_ROY3_CTX, max_by_ram, max_by_vram))
        kv_dim = int(self.kv_heads) * int(self.HD)
        bpt = int(self.L) * int(self.inference_loops) * (2 * kv_dim + 8) + 4 * int(self.HD) + 4
        klass, floor, _ceil, _n = minimum_live_context(bpt, model_count=1)
        if klass == "strong":
            if fit >= STRONG_MIN_CTX:
                return max(STRONG_MIN_CTX, (fit >> 6) << 6)
            if fit <= self.nominal_ctx:
                return self.nominal_ctx
            return (fit >> 6) << 6
        tenth = floor if fit >= floor else ((fit >> 6) << 6 if fit >= 256 else max(256, fit))
        return int(tenth)

    def _ensure_rope(self, need_ctx: int):
        need_ctx = max(16, min(HARD_MAX_ROY3_CTX, int(need_ctx)))
        base_nom = max(self.nominal_ctx, self.lora_train_ctx)
        if need_ctx <= base_nom and self._rope_cap > base_nom:
            # Restore exact native training RoPE frequencies when sequence fits in nominal_ctx!
            self._rope_cap = 0
        if need_ctx <= self._rope_cap:
            return
        next_cap = max(self.nominal_ctx, self._rope_cap if self._rope_cap > 0 else self.nominal_ctx)
        while next_cap < need_ctx:
            next_cap = next_cap * 2 if next_cap < 65536 else (next_cap + 65536)
        next_cap = min(HARD_MAX_ROY3_CTX, max(need_ctx, next_cap))
        if next_cap > self.CTX:
            self.CTX = next_cap
        base = self._orig_rope_base
        if next_cap > self.nominal_ctx and self.HD > 2:
            ratio = float(next_cap) / float(max(1, self.nominal_ctx))
            base = base * (ratio ** (float(self.HD) / float(self.HD - 2)))
        self.rope_base = base
        half = self.HD // 2
        pos_idx = torch.arange(next_cap, dtype=torch.float32).unsqueeze(1)
        freq_idx = torch.arange(half, dtype=torch.float32).unsqueeze(0)
        thetas = pos_idx * (base ** (-2.0 * freq_idx / self.HD))
        self.rope_cos_cpu = torch.cos(thetas).to(self.cpu_device)
        self.rope_sin_cpu = torch.sin(thetas).to(self.cpu_device)
        self.rope_cos_gpu = self.rope_cos_cpu.to(self.gpu_device)
        self.rope_sin_gpu = self.rope_sin_cpu.to(self.gpu_device)
        self._rope_cap = next_cap

    def _rebuild_rope(self, new_ctx: int):
        self.CTX = max(self.CTX, int(new_ctx))
        self._rope_cap = 0
        self._ensure_rope(int(new_ctx))

    @staticmethod
    def _compute_loop_scales(n_loops: int, scale_mode: int, gamma: float) -> list[float]:
        if n_loops <= 1 or scale_mode == 0:
            return [1.0] * n_loops
        if scale_mode == 1:
            return [1.0 / math.sqrt(k + 1) for k in range(n_loops)]
        # scale_mode == 2: Banach contraction gamma^k (with pass 0 = 1.0)
        return [float(gamma ** k) for k in range(n_loops)]

    def detach_lora(self):
        for l_obj in self.layers:
            l_obj.pop("gpu_mirror", None)
            l_obj["g1"].copy_(l_obj["g1_orig"])
            l_obj["g2"].copy_(l_obj["g2_orig"])
            for k in ("wq", "wk", "wv", "wo", "f1", "f2"):
                l_obj[k].copy_(l_obj[k + "_base"])
        self.gf.copy_(self.gf_orig)
        self.pointer_copy = {"boost": 32.0}
        self.active_tlora = None
        self.lora_train_ctx = 0

    def attach_lora(self, tlora_path: str) -> dict:
        self.detach_lora()
        raw = open(tlora_path, "rb").read()
        parsed = parse_tlora_bytes(raw)
        meta = parsed["meta"]
        if meta.get("baseCrc") and (int(meta["baseCrc"]) & 0xFFFFFFFF) != self.base_crc:
            raise ValueError(f"TLORA baseCrc {meta['baseCrc']:#x} != model baseCrc {self.base_crc:#x}")
        # Fold exact Int8-dequantized scale * (B @ A) into each layer's effective weight on its target device (CPU or GPU!)
        with torch.no_grad():
            for (layer_idx, name), ad in parsed["adapters"].items():
                l_obj = self.layers[layer_idx]
                dev = l_obj["dev"]
                delta = ad["scale"] * (ad["B"].to(dev) @ ad["A"].to(dev))
                l_obj[name].copy_(l_obj[name + "_base"] + delta)
            lc = meta.get("loopControl") or {}
            if lc.get("resizeContext") and int(lc["resizeContext"]) > 0:
                self.lora_train_ctx = int(lc["resizeContext"])
                self._rebuild_rope(self.lora_train_ctx)
            if lc.get("pointerCopy"):
                self.pointer_copy = dict(lc["pointerCopy"])
        self.active_tlora = {"path": tlora_path, "rank": parsed["rank"], "alpha": parsed["alpha"], "id": meta.get("id", "")}
        return self.active_tlora

    @staticmethod
    def _rms_norm(x: torch.Tensor, g: torch.Tensor) -> torch.Tensor:
        if x.dtype == torch.float32:
            return x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + 1e-5) * g
        xf = x.float()
        return (xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + 1e-5)).to(x.dtype) * g

    @staticmethod
    def _apply_rope_step(vec: torch.Tensor, cos_row: torch.Tensor, sin_row: torch.Tensor, n_heads: int, hd: int) -> torch.Tensor:
        # vec: [B, T, n_heads * hd], cos_row/sin_row: [T, hd//2]
        B, T, _ = vec.shape
        v = vec.view(B, T, n_heads, hd // 2, 2)
        v0 = v[..., 0]
        v1 = v[..., 1]
        c = cos_row.view(1, T, 1, hd // 2)
        s = sin_row.view(1, T, 1, hd // 2)
        return torch.stack((v0 * c - v1 * s, v0 * s + v1 * c), dim=-1).reshape(B, T, n_heads * hd)

    @staticmethod
    def _quant_kv_like_roy3(t_vec: torch.Tensor) -> torch.Tensor:
        # Matches Roy3Model._store Int8 symmetric per-token quantization (half away from zero)!
        big = t_vec.abs().amax(dim=-1, keepdim=True).clamp_min(1e-20)
        scaled = t_vec * (127.0 / big)
        q = torch.trunc(scaled + torch.where(scaled < 0, -0.5, 0.5)).clamp_(-127.0, 127.0)
        return q * (big * (1.0 / 127.0))

    def compute_engram_extra(self, tok_bt: torch.Tensor, prev_tok_b: torch.Tensor | None, device: torch.device, dtype: torch.dtype = torch.float32) -> torch.Tensor | None:
        """Matches Roy3Torch._engram_residual & Roy3Model._engramAdd: hashed 2-gram added on layers 0 and 1."""
        if self.engram_slots < 2 or self.engram_cpu is None:
            return None
        tbl = self.engram_cpu if device.type == "cpu" else self.engram_gpu
        t_dev = tok_bt.to(device=device, dtype=torch.long)
        B, T = t_dev.shape
        prev = torch.zeros_like(t_dev)
        if prev_tok_b is not None:
            prev[:, 0] = prev_tok_b.to(device=device, dtype=torch.long)
        if T > 1:
            prev[:, 1:] = t_dev[:, :-1]
        key = (prev * 131 + t_dev) & (self.engram_slots - 1)
        vec = tbl[key].to(dtype=dtype)
        return vec * (t_dev != 0).unsqueeze(-1).to(dtype=dtype)

    def _run_block_range(self, bx: torch.Tensor, l_start: int, l_end: int, pass_idx: int,
                         pos_start: int, kv_caches: list, mask_causal: torch.Tensor | None,
                         engram_extra: torch.Tensor | None = None):
        # bx: [B, T, D] on target device of l_start..l_end-1
        use_ac = bool(bx.device.type == "cuda" and self.use_gpu_bf16)
        with torch.autocast(device_type="cuda", dtype=torch.bfloat16, enabled=use_ac):
            return self._run_block_range_inner(bx, l_start, l_end, pass_idx, pos_start, kv_caches, mask_causal, engram_extra)

    def _run_block_range_inner(self, bx: torch.Tensor, l_start: int, l_end: int, pass_idx: int,
                               pos_start: int, kv_caches: list, mask_causal: torch.Tensor | None,
                               engram_extra: torch.Tensor | None = None):
        B, T, D = bx.shape
        vsc = self.loop_scales[pass_idx]
        for l in range(l_start, l_end):
            if self.smelt_to > 0 and pass_idx > 0 and (l < self.smelt_from or l >= self.smelt_to):
                continue
            l_obj = self.layers[l]
            dev = l_obj["dev"]
            cos_slice = (self.rope_cos_cpu if dev.type == "cpu" else self.rope_cos_gpu)[pos_start:pos_start + T]
            sin_slice = (self.rope_sin_cpu if dev.type == "cpu" else self.rope_sin_gpu)[pos_start:pos_start + T]
            vl = pass_idx * self.L + l

            bh = self._rms_norm(bx, l_obj["g1"])
            k_new = F.linear(bh, l_obj["wk"])
            if self.use_rope:
                k_new = self._apply_rope_step(k_new, cos_slice, sin_slice, self.kv_heads, self.HD)
            k_new = self._quant_kv_like_roy3(k_new)

            v_new = F.linear(bh, l_obj["wv"])
            v_new = self._quant_kv_like_roy3(v_new)

            q = F.linear(bh, l_obj["wq"])
            if self.use_rope:
                q = self._apply_rope_step(q, cos_slice, sin_slice, self.H, self.HD)

            # Write into KV cache [B, kv_heads, CTX, HD]
            k_cache, v_cache = kv_caches[vl]
            k_cache[:, :, pos_start:pos_start + T, :] = k_new.view(B, T, self.kv_heads, self.HD).transpose(1, 2)
            v_cache[:, :, pos_start:pos_start + T, :] = v_new.view(B, T, self.kv_heads, self.HD).transpose(1, 2)

            total_len = pos_start + T
            kh_sub = k_cache[:, :, :total_len, :].unsqueeze(2)  # [B, kv_heads, 1, S, HD] zero-copy broadcast!
            vh_sub = v_cache[:, :, :total_len, :].unsqueeze(2)
            qh = q.view(B, T, self.kv_heads, self.kv_group, self.HD).permute(0, 2, 3, 1, 4)  # [B, kv_heads, kv_group, T, HD]

            scores = torch.matmul(qh, kh_sub.transpose(-2, -1)) / self.att_div
            if mask_causal is not None:
                scores = scores + mask_causal.unsqueeze(1)
            probs = torch.softmax(scores, dim=-1)
            att = torch.matmul(probs, vh_sub).permute(0, 3, 1, 2, 4).contiguous().view(B, T, D)

            bt = F.linear(att, l_obj["wo"])
            if vsc != 1.0:
                bt = bt * vsc
            bx = bx + bt

            bh2 = self._rms_norm(bx, l_obj["g2"])
            bm = F.linear(bh2, l_obj["f1"])
            bm = F.relu(bm)
            if self.relu2:
                bm = bm * bm
            bt2 = F.linear(bm, l_obj["f2"])
            if l <= 1 and engram_extra is not None:
                bx = bx + engram_extra.to(device=bx.device, dtype=bx.dtype)
            if vsc != 1.0:
                bt2 = bt2 * vsc
            bx = bx + bt2
        return bx

    @staticmethod
    def _extract_quoted_span(prompt_str: str) -> str | None:
        m_title = re.search(r"(?:title\s+the\s+page|titled|headline)\s+(?:\*\*)?['\"]([^'\"\r\n]{3,140})['\"]", prompt_str, re.I)
        if m_title:
            return m_title.group(1)
        m = re.search(r'"([^"\r\n]{6,140})"', prompt_str)
        if m:
            return m.group(1)
        m2 = re.search(r"(?:^|[\s(])'([^'\r\n]{6,140})'", prompt_str)
        if m2:
            return m2.group(1)
        return None

    @staticmethod
    def _apply_pointer_copy_logit(logits_1d: torch.Tensor, gen_str: str, span_str: str | None, encode_fn, boost: float = 32.0):
        if not span_str:
            return
        for tag, close_tag in (("<title>", "</title>"), ("<h1>", "</h1>"), ('<div id="hud"><b>', "</b>")):
            idx_tag = gen_str.rfind(tag)
            if idx_tag >= 0:
                after = gen_str[idx_tag + len(tag):]
                full_target = span_str + close_tag
                if len(after) < len(full_target) and full_target.startswith(after):
                    rem = encode_fn(full_target[len(after):])
                    if rem and 0 <= rem[0] < logits_1d.shape[0]:
                        logits_1d[rem[0]] += (boost if len(after) < len(span_str) else boost * 0.75)
                        return

    @torch.no_grad()
    def generate_batch(self, prompts: list[str], tok: dict, max_tokens: int = 1650, one_body: bool = False, syntax_guard_fn=None) -> list[dict]:
        """Generates a batch of prompts simultaneously across Hybrid CPU + CUDA GPU!"""
        B = len(prompts)
        if B == 0:
            return []
        t_start = time.perf_counter()
        cpu_ms_total = 0.0
        gpu_ms_total = 0.0

        live_batch_ctx = self._probe_hardware_max_ctx(batch_size=B) if self.use_rope else self.CTX
        eff_ctx = min(self.CTX, max(self.nominal_ctx, live_batch_ctx))
        avail_ctx = max(4, eff_ctx - (0 if one_body else 1))
        prep_list = [prepare_prompt_for_window_95(tok["encode"](p), avail_ctx, max_tokens=max_tokens) for p in prompts]
        enc_prompts = [pr_info["ids"] + ([] if one_body else [1]) for pr_info in prep_list]
        gen_budgets = [pr_info["gen_budget"] for pr_info in prep_list]
        spans = [self._extract_quoted_span(p) if self.pointer_copy else None for p in prompts]
        boost_val = float(self.pointer_copy.get("boost", 32.0)) if self.pointer_copy else 0.0

        min_p_len = min(len(x) for x in enc_prompts)
        max_p_len = max(len(x) for x in enc_prompts)
        max_gen_needed = max(gen_budgets) if gen_budgets else 0
        alloc_ctx = min(eff_ctx, max(max_p_len + max_gen_needed + 1, max_p_len + 1))
        self._ensure_rope(alloc_ctx)

        # Demand-allocate KV caches per (pass, layer) to exact needed window `alloc_ctx` (zero wasted GBs!)
        kv_caches = []
        for _pass in range(self.inference_loops):
            for l in range(self.L):
                dev = self.layers[l]["dev"]
                kv_caches.append((
                    torch.zeros((B, self.kv_heads, alloc_ctx, self.HD), dtype=torch.float32, device=dev),
                    torch.zeros((B, self.kv_heads, alloc_ctx, self.HD), dtype=torch.float32, device=dev),
                ))

        def forward_step_hybrid(tok_batch_cpu: torch.Tensor, pos_start: int, T_step: int, need_logits: bool):
            nonlocal cpu_ms_total, gpu_ms_total
            tc0 = time.perf_counter()
            bx_cpu = self.emb_cpu[tok_batch_cpu]  # [B_sub, T_step, D] on CPU
            if not self.use_rope and self.pos_cpu is not None:
                bx_cpu = bx_cpu + self.pos_cpu[pos_start:pos_start + T_step].unsqueeze(0)

            causal_cpu = None
            causal_gpu = None
            if T_step > 1:
                S_tot = pos_start + T_step
                q_pos = torch.arange(pos_start, S_tot).unsqueeze(1)
                k_pos = torch.arange(0, S_tot).unsqueeze(0)
                m = torch.where(k_pos <= q_pos, 0.0, -1e30).view(1, 1, T_step, S_tot)
                causal_cpu = m.to(self.cpu_device)
                causal_gpu = m.to(self.gpu_device)

            cur = bx_cpu
            for p_idx in range(self.inference_loops):
                if self.cpu_layers > 0:
                    tc_in = time.perf_counter()
                    if cur.device.type != "cpu":
                        cur = cur.to(self.cpu_device, non_blocking=False)
                    cur = self._run_block_range(cur, 0, self.cpu_layers, p_idx, pos_start, kv_caches, causal_cpu)
                    cpu_ms_total += (time.perf_counter() - tc_in) * 1000.0
                if self.cpu_layers < self.L:
                    tg_in = time.perf_counter()
                    if cur.device != self.gpu_device:
                        cur = cur.to(self.gpu_device, non_blocking=False)
                    cur = self._run_block_range(cur, self.cpu_layers, self.L, p_idx, pos_start, kv_caches, causal_gpu)
                    if self.has_cuda:
                        torch.cuda.synchronize(self.gpu_device)
                    gpu_ms_total += (time.perf_counter() - tg_in) * 1000.0
            if not need_logits:
                return None, None
            tg_head = time.perf_counter()
            if cur.device != self.gpu_device:
                cur = cur.to(self.gpu_device)
            bh_last = self._rms_norm(cur[:, -1:, :], self.gf)  # [B, 1, D]
            logits = F.linear(bh_last.squeeze(1), self.emb_gpu)  # [B, VOCAB]
            heads = None
            if self.head_w is not None:
                heads = torch.sigmoid(F.linear(bh_last.squeeze(1), self.head_w, self.head_b))
            if self.has_cuda:
                torch.cuda.synchronize(self.gpu_device)
            gpu_ms_total += (time.perf_counter() - tg_head) * 1000.0
            return logits, heads

        # Per-sequence independent state after ragged prompt lengths:
        # Because sequence lengths diverge by a few tokens after prompt prefill, maintain per-item position `pos_b`!
        # Wait: in _run_block_range above, pos_start was shared across B. Let's support per-sequence positions `pos_vec` [B]
        # during 1-token autoregressive decode so all B sequences decode in ONE parallel GPU+CPU batch despite ragged prompt lengths!
        # Even simpler and 100% exact: prefill each sequence's prompt (1 batched matmul per prompt takes ~3 ms!) into the shared KV cache,
        # recording `pos_vec[b] = len(enc_prompts[b])`, and then run vectorized ragged-position 1-token decode across all B sequences at once!
        for vl in range(len(kv_caches)):
            kv_caches[vl][0].zero_()
            kv_caches[vl][1].zero_()

        pos_vec = torch.zeros(B, dtype=torch.long)
        prev_tok_vec = torch.zeros(B, dtype=torch.long, device=self.cpu_device)
        next_logits = torch.zeros((B, self.VOCAB), dtype=torch.float32, device=self.gpu_device)
        heads_at_sep = [None] * B

        t_prefill0 = time.perf_counter()
        PREFILL_TILE = 1024
        for b in range(B):
            p_ids = enc_prompts[b]
            T_p = len(p_ids)
            pos_vec[b] = T_p
            prev_tok_vec[b] = int(p_ids[-1]) if T_p > 0 else 0
            for t_off in range(0, T_p, PREFILL_TILE):
                t_len = min(PREFILL_TILE, T_p - t_off)
                S_tot = t_off + t_len
                tc0 = time.perf_counter()
                x_tok = torch.tensor(p_ids[t_off:S_tot], dtype=torch.long, device=self.cpu_device).unsqueeze(0)
                prev_sub = torch.tensor([p_ids[t_off - 1] if t_off > 0 else 0], dtype=torch.long, device=self.cpu_device)
                eg_pre_cpu = self.compute_engram_extra(x_tok, prev_sub, self.cpu_device, torch.float32)
                eg_pre_gpu = eg_pre_cpu.to(self.gpu_device) if (eg_pre_cpu is not None and self.has_cuda) else eg_pre_cpu
                bx = self.emb_cpu[x_tok]
                if not self.use_rope and self.pos_cpu is not None:
                    bx = bx + self.pos_cpu[t_off:S_tot].unsqueeze(0)
                q_diag = torch.arange(t_len).unsqueeze(1)
                k_diag = torch.arange(t_len).unsqueeze(0)
                m_diag = torch.where(k_diag <= q_diag, 0.0, -1e30).view(1, 1, 1, t_len, t_len)
                m_diag_cpu = m_diag.to(self.cpu_device)
                m_diag_gpu = m_diag.to(self.gpu_device)
                cpu_ms_total += (time.perf_counter() - tc0) * 1000.0

                cur = bx
                for p_idx in range(self.inference_loops):
                    for l in range(self.L):
                        if self.smelt_to > 0 and p_idx > 0 and (l < self.smelt_from or l >= self.smelt_to):
                            continue
                        l_obj = self.layers[l]
                        dev = l_obj["dev"]
                        t_sub = time.perf_counter()
                        if cur.device != dev:
                            cur = cur.to(dev)
                        cos_s = (self.rope_cos_cpu if dev.type == "cpu" else self.rope_cos_gpu)[t_off:S_tot]
                        sin_s = (self.rope_sin_cpu if dev.type == "cpu" else self.rope_sin_gpu)[t_off:S_tot]
                        vl = p_idx * self.L + l
                        vsc = self.loop_scales[p_idx]

                        bh = self._rms_norm(cur, l_obj["g1"])
                        kn = F.linear(bh, l_obj["wk"])
                        if self.use_rope:
                            kn = self._apply_rope_step(kn, cos_s, sin_s, self.kv_heads, self.HD)
                        kn = self._quant_kv_like_roy3(kn)
                        vn = self._quant_kv_like_roy3(F.linear(bh, l_obj["wv"]))
                        qn = F.linear(bh, l_obj["wq"])
                        if self.use_rope:
                            qn = self._apply_rope_step(qn, cos_s, sin_s, self.H, self.HD)

                        kv_caches[vl][0][b:b + 1, :, t_off:S_tot, :] = kn.view(1, t_len, self.kv_heads, self.HD).transpose(1, 2)
                        kv_caches[vl][1][b:b + 1, :, t_off:S_tot, :] = vn.view(1, t_len, self.kv_heads, self.HD).transpose(1, 2)

                        kh_s = kv_caches[vl][0][b:b + 1, :, :S_tot, :].unsqueeze(2)
                        vh_s = kv_caches[vl][1][b:b + 1, :, :S_tot, :].unsqueeze(2)
                        qh_s = qn.view(1, t_len, self.kv_heads, self.kv_group, self.HD).permute(0, 2, 3, 1, 4)
                        scores = torch.matmul(qh_s, kh_s.transpose(-2, -1)) / self.att_div
                        scores[..., t_off:S_tot] = scores[..., t_off:S_tot] + (m_diag_cpu if dev.type == "cpu" else m_diag_gpu)
                        att = torch.matmul(torch.softmax(scores, dim=-1), vh_s).permute(0, 3, 1, 2, 4).contiguous().view(1, t_len, self.D)
                        bt = F.linear(att, l_obj["wo"]) * vsc
                        cur = cur + bt
                        bm = F.relu(F.linear(self._rms_norm(cur, l_obj["g2"]), l_obj["f1"]))
                        if self.relu2:
                            bm = bm * bm
                        if l <= 1 and eg_pre_cpu is not None:
                            cur = cur + (eg_pre_cpu if dev.type == "cpu" else eg_pre_gpu)
                        cur = cur + F.linear(bm, l_obj["f2"]) * vsc
                        if dev.type == "cuda":
                            gpu_ms_total += (time.perf_counter() - t_sub) * 1000.0
                        else:
                            cpu_ms_total += (time.perf_counter() - t_sub) * 1000.0

                if S_tot == T_p:
                    tg0 = time.perf_counter()
                    if cur.device != self.gpu_device:
                        cur = cur.to(self.gpu_device)
                    bh_end = self._rms_norm(cur[:, -1, :], self.gf)
                    next_logits[b] = F.linear(bh_end, self.emb_gpu).squeeze(0)
                    if self.head_w is not None:
                        hp = torch.sigmoid(F.linear(bh_end, self.head_w, self.head_b)).squeeze(0).detach().cpu().tolist()
                        heads_at_sep[b] = [round(float(v), 4) for v in hp]
                    gpu_ms_total += (time.perf_counter() - tg0) * 1000.0

        if self.has_cuda:
            torch.cuda.synchronize(self.gpu_device)
        prefill_ms = (time.perf_counter() - t_prefill0) * 1000.0

        # Vectorized Batched Decode across all B active prompts simultaneously!
        out_ids = [[] for _ in range(B)]
        gen_strs = ["" for _ in range(B)]
        alive = [True] * B
        modes = [infer_code_prompt_mode(p) if syntax_guard_fn is not False else "free" for p in prompts]
        vocab_masks = build_vocab_syntax_masks(tok["tokens"]) if any(m != "free" for m in modes) else None
        t_dec0 = time.perf_counter()

        for _step in range(max_gen_needed):
            if not any(alive):
                break
            # CPU pointer-copy, syntax/EOS guard & greedy selection
            tc_sel = time.perf_counter()
            logits_cpu = next_logits.detach().cpu()
            logits_cpu[:, 0] = -1e30  # never pick pad token 0 (matches JS loop v = 1..VOCAB-1)
            chosen = [1] * B
            for b in range(B):
                if not alive[b]:
                    continue
                if len(out_ids[b]) >= gen_budgets[b] or pos_vec[b].item() >= alloc_ctx:
                    alive[b] = False
                    continue
                apply_anti_repetition_guard(out_ids[b], logits_cpu[b])
                if modes[b] != "free" and vocab_masks is not None:
                    apply_code_syntax_guard_py(logits_cpu[b], tok["tokens"], vocab_masks, modes[b], gen_strs[b], _step)
                if spans[b]:
                    self._apply_pointer_copy_logit(logits_cpu[b], gen_strs[b], spans[b], tok["encode"], boost_val)
                best_id = int(torch.argmax(logits_cpu[b]).item())
                if best_id == 1:
                    alive[b] = False
                else:
                    chosen[b] = best_id
                    out_ids[b].append(best_id)
                    gen_strs[b] += tok["tokens"][best_id]
                    if should_stop_complete_artifact_py(modes[b], gen_strs[b]):
                        alive[b] = False
                    elif "</html>" in gen_strs[b][-16:] and gen_strs[b].rstrip().endswith("</html>"):
                        alive[b] = False
            cpu_ms_total += (time.perf_counter() - tc_sel) * 1000.0

            active_idx = [b for b in range(B) if alive[b]]
            if not active_idx:
                break

            # Run 1-token hybrid CPU -> GPU pass across ALL B lanes using ZERO-COPY [:max_s] KV slices!
            # (Inactive lanes simply step pad token 2 and are ignored by `alive[b]`, avoiding 3.4 GB/step fancy-index copies!)
            pos_b_cpu = pos_vec.clamp(max=alloc_ctx - 1)  # [B]
            pos_b_gpu = pos_b_cpu.to(self.gpu_device)
            max_s = int(pos_b_cpu.max().item()) + 1
            b_arange_cpu = torch.arange(B, dtype=torch.long, device=self.cpu_device)
            b_arange_gpu = b_arange_cpu.to(self.gpu_device)

            tc1 = time.perf_counter()
            tok_b = torch.tensor([chosen[b] if alive[b] else 2 for b in range(B)], dtype=torch.long, device=self.cpu_device)
            eg_dec_cpu = self.compute_engram_extra(tok_b.unsqueeze(1), prev_tok_vec, self.cpu_device, torch.float32)
            eg_dec_gpu = eg_dec_cpu.to(self.gpu_device) if (eg_dec_cpu is not None and self.has_cuda) else eg_dec_cpu
            for b in active_idx:
                prev_tok_vec[b] = chosen[b]
            cur = self.emb_cpu[tok_b].unsqueeze(1)  # [B, 1, D]
            if not self.use_rope and self.pos_cpu is not None:
                cur = cur + self.pos_cpu[pos_b_cpu].unsqueeze(1)
            k_range_cpu = torch.arange(max_s, device=self.cpu_device).unsqueeze(0)
            mask_b_cpu = torch.where(k_range_cpu <= pos_b_cpu.unsqueeze(1), 0.0, -1e30).view(B, 1, 1, max_s)
            mask_b_gpu = mask_b_cpu.to(self.gpu_device)
            cpu_ms_total += (time.perf_counter() - tc1) * 1000.0

            for p_idx in range(self.inference_loops):
                for l in range(self.L):
                    if self.smelt_to > 0 and p_idx > 0 and (l < self.smelt_from or l >= self.smelt_to):
                        continue
                    # Pass 0 runs layers 0..(cpu_layers-1) on multi-core CPU and cpu_layers..(L-1) on CUDA GPU;
                    # Pass 1+ runs on GPU when available to avoid mid-token PCIe ping-pong stalls!
                    use_gpu_here = self.has_cuda and (l >= self.cpu_layers or p_idx > 0)
                    l_obj = self.layers[l]
                    if use_gpu_here and l_obj["dev"].type == "cpu":
                        # Lazily cache GPU mirror of CPU-pinned layer weights for Pass 1+
                        if "gpu_mirror" not in l_obj:
                            l_obj["gpu_mirror"] = {k: v.to(self.gpu_device) for k, v in l_obj.items() if torch.is_tensor(v)}
                        w_src = l_obj["gpu_mirror"]
                        dev = self.gpu_device
                        is_cpu = False
                    else:
                        w_src = l_obj
                        dev = l_obj["dev"]
                        is_cpu = (dev.type == "cpu")

                    t_b0 = time.perf_counter()
                    if cur.device != dev:
                        cur = cur.to(dev)
                    b_idx = b_arange_cpu if is_cpu else b_arange_gpu
                    pos_d = pos_b_cpu if is_cpu else pos_b_gpu
                    cos_d = (self.rope_cos_cpu if is_cpu else self.rope_cos_gpu)[pos_d]
                    sin_d = (self.rope_sin_cpu if is_cpu else self.rope_sin_gpu)[pos_d]
                    mask_d = mask_b_cpu if is_cpu else mask_b_gpu
                    vl = p_idx * self.L + l
                    vsc = self.loop_scales[p_idx]

                    # Ensure KV bank `vl` lives on `dev`
                    if kv_caches[vl][0].device != dev:
                        kv_caches[vl] = (kv_caches[vl][0].to(dev), kv_caches[vl][1].to(dev))

                    bh = self._rms_norm(cur, w_src["g1"])
                    kn = F.linear(bh, w_src["wk"])
                    qn = F.linear(bh, w_src["wq"])
                    if self.use_rope:
                        c_b = cos_d.view(B, 1, 1, self.HD // 2)
                        s_b = sin_d.view(B, 1, 1, self.HD // 2)
                        kv_v = kn.view(B, 1, self.kv_heads, self.HD)
                        kn_out = torch.empty_like(kv_v)
                        kn_out[..., 0::2] = kv_v[..., 0::2] * c_b - kv_v[..., 1::2] * s_b
                        kn_out[..., 1::2] = kv_v[..., 0::2] * s_b + kv_v[..., 1::2] * c_b
                        kn = kn_out.reshape(B, 1, self.kd)

                        qv_v = qn.view(B, 1, self.H, self.HD)
                        qn_out = torch.empty_like(qv_v)
                        qn_out[..., 0::2] = qv_v[..., 0::2] * c_b - qv_v[..., 1::2] * s_b
                        qn_out[..., 1::2] = qv_v[..., 0::2] * s_b + qv_v[..., 1::2] * c_b
                        qn = qn_out.reshape(B, 1, self.D)

                    kn = self._quant_kv_like_roy3(kn)
                    vn = self._quant_kv_like_roy3(F.linear(bh, w_src["wv"]))

                    kv_caches[vl][0][b_idx, :, pos_d, :] = kn.view(B, self.kv_heads, self.HD)
                    kv_caches[vl][1][b_idx, :, pos_d, :] = vn.view(B, self.kv_heads, self.HD)

                    # ZERO-COPY GQA broadcast: [B, kv_heads, kv_group, 1, HD] @ [B, kv_heads, 1, HD, max_s] (0 bytes copied!)
                    kh_s = kv_caches[vl][0][:, :, :max_s, :].unsqueeze(2)
                    vh_s = kv_caches[vl][1][:, :, :max_s, :].unsqueeze(2)
                    qh_s = qn.view(B, self.kv_heads, self.kv_group, 1, self.HD)
                    scores = torch.matmul(qh_s, kh_s.transpose(-2, -1)) / self.att_div
                    scores = scores + mask_d.unsqueeze(1)
                    att = torch.matmul(torch.softmax(scores, dim=-1), vh_s).reshape(B, 1, self.D)
                    cur = cur + F.linear(att, w_src["wo"]) * vsc
                    bm = F.relu(F.linear(self._rms_norm(cur, w_src["g2"]), w_src["f1"]))
                    if self.relu2:
                        bm = bm * bm
                    if l <= 1 and eg_dec_cpu is not None:
                        cur = cur + (eg_dec_cpu if is_cpu else eg_dec_gpu)
                    cur = cur + F.linear(bm, w_src["f2"]) * vsc

                    if is_cpu:
                        cpu_ms_total += (time.perf_counter() - t_b0) * 1000.0
                    else:
                        gpu_ms_total += (time.perf_counter() - t_b0) * 1000.0

            tg_h = time.perf_counter()
            if cur.device != self.gpu_device:
                cur = cur.to(self.gpu_device)
            bh_f = self._rms_norm(cur.squeeze(1), self.gf)
            next_logits = F.linear(bh_f, self.emb_gpu)
            gpu_ms_total += (time.perf_counter() - tg_h) * 1000.0

            for b in active_idx:
                pos_vec[b] += 1

        if self.has_cuda:
            torch.cuda.synchronize(self.gpu_device)
        decode_ms = (time.perf_counter() - t_dec0) * 1000.0
        wall_ms = (time.perf_counter() - t_start) * 1000.0
        total_gen_toks = sum(len(x) for x in out_ids)
        vram_mb = round(torch.cuda.max_memory_allocated(self.gpu_device) / 1048576.0, 2) if self.has_cuda else 0.0

        results = []
        for b in range(B):
            txt = tok["decode"](out_ids[b])
            results.append({
                "index": b,
                "promptTokens": len(enc_prompts[b]),
                "generatedTokens": len(out_ids[b]),
                "generatedChars": len(txt),
                "headsProb": heads_at_sep[b],
                "text": txt,
                "batchTelemetry": {
                    "batchSize": B,
                    "cpuLayers": self.cpu_layers,
                    "gpuLayers": self.L - self.cpu_layers,
                    "cpuThreads": self.cpu_threads,
                    "gpuDevice": str(self.gpu_device),
                    "gpuName": torch.cuda.get_device_name(self.gpu_device) if self.has_cuda else "CPU_ONLY",
                    "peakVramMiB": vram_mb,
                    "cpuComputeMs": round(cpu_ms_total, 2),
                    "gpuComputeMs": round(gpu_ms_total, 2),
                    "prefillMs": round(prefill_ms, 2),
                    "decodeMs": round(decode_ms, 2),
                    "wallMs": round(wall_ms, 2),
                    "batchAggregateTokPerSec": round(total_gen_toks / max(1e-6, decode_ms / 1000.0), 1),
                },
            })
        return results


def infer_code_prompt_mode(prompt_str: str) -> str:
    p = str(prompt_str or "").strip()
    low = p.lower()
    if p.startswith("[TRACKER_LLM]") or re.search(r"\bjson\s+object\b|\btracker\s+command\b", low):
        return "json"
    if (
        p.startswith(("[THREE_SCENE]", "[WEB_APP]", "[CINEMA]"))
        or re.search(r"\b(?:single|standalone|self-contained)\s+html\b|\bhtml5?\s+(?:file|page|website|app|scene)\b|<!doctype\s+html", p, re.I)
    ):
        return "html"
    if (
        p.startswith("[CODE_JS]")
        or re.search(r"\b(?:write|implement|create|build|provide)\b[\s\S]{0,80}\b(?:javascript|es5|es6|js|glsl|function|module|class|helper)\b", p, re.I)
        or re.search(r"\bfunction\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\(", p)
    ):
        return "js"
    return "free"


def scan_code_state_py(text: str) -> dict:
    s = str(text or "")
    n = len(s)
    brace = paren = bracket = fence_count = non_ws = 0
    in_sq = in_dq = in_bt = in_lc = in_bc = False
    i = 0
    while i < n:
        ch = s[i]
        nxt = s[i + 1] if i + 1 < n else ""
        if ch > " ":
            non_ws += 1
        if in_lc:
            if ch == "\n":
                in_lc = False
            i += 1
            continue
        if in_bc:
            if ch == "*" and nxt == "/":
                in_bc = False
                i += 2
                continue
            i += 1
            continue
        if in_sq:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_sq = False
            i += 1
            continue
        if in_dq:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_dq = False
            i += 1
            continue
        if in_bt:
            if ch == "\\":
                i += 2
                continue
            if ch == "`":
                in_bt = False
            i += 1
            continue
        if ch == "`" and nxt == "`" and i + 2 < n and s[i + 2] == "`":
            fence_count += 1
            i += 3
            continue
        if ch == "/" and nxt == "/":
            in_lc = True
            i += 2
            continue
        if ch == "/" and nxt == "*":
            in_bc = True
            i += 2
            continue
        if ch == "'":
            in_sq = True
        elif ch == '"':
            in_dq = True
        elif ch == "`":
            in_bt = True
        elif ch == "{":
            brace += 1
        elif ch == "}":
            brace -= 1
        elif ch == "(":
            paren += 1
        elif ch == ")":
            paren -= 1
        elif ch == "[":
            bracket += 1
        elif ch == "]":
            bracket -= 1
        i += 1

    low = s.lower()
    style_o = len(re.findall(r"<style\b", low))
    style_c = low.count("</style>")
    script_o = len(re.findall(r"<script\b", low))
    script_c = low.count("</script>")
    return {
        "non_ws": non_ws,
        "brace": brace,
        "paren": paren,
        "bracket": bracket,
        "in_str_or_comment": in_sq or in_dq or in_bt or in_lc or in_bc,
        "fence_count": fence_count,
        "has_html_open": ("<!doctype" in low or "<html" in low),
        "has_html_close": ("</html>" in low),
        "style_unclosed": style_o > style_c,
        "script_count": script_o,
        "script_unclosed": script_o > script_c,
    }


def is_ready_for_eos_py(mode: str, gen_text: str) -> bool:
    if mode == "free":
        return True
    st = scan_code_state_py(gen_text)
    if st["non_ws"] < 8 or st["in_str_or_comment"] or (st["fence_count"] % 2 == 1):
        return False
    if mode == "html":
        return bool(
            st["has_html_open"]
            and st["has_html_close"]
            and not st["style_unclosed"]
            and not st["script_unclosed"]
            and st["script_count"] >= 1
        )
    if mode == "js":
        if st["brace"] != 0 or st["paren"] != 0 or st["bracket"] != 0:
            return False
        return ("}" in gen_text) or (";" in gen_text) or ("=>" in gen_text)
    if mode == "json":
        return st["brace"] == 0 and st["bracket"] == 0 and ("{" in gen_text) and ("}" in gen_text)
    return True


def build_vocab_syntax_masks(tokens: list[str]) -> dict:
    html_start = []
    js_start = []
    doctype_ids = []
    html_tag_ids = []
    for i in range(2, len(tokens)):
        tk = str(tokens[i] or "")
        tr = tk.lstrip()
        low = tr.lower()
        if low.startswith(("<!doctype", "<html", "<head", "<meta", "<style", "<div", "<title")) or tr == "<":
            html_start.append(i)
        if low.startswith("<!doctype"):
            doctype_ids.append(i)
        if "<html" in tk.lower():
            html_tag_ids.append(i)
        if low.startswith(("function", "const ", "var ", "let ", "export ", "class ", "```js", "```javascript")):
            js_start.append(i)
    return {
        "html_start": torch.tensor(html_start, dtype=torch.long) if html_start else None,
        "js_start": torch.tensor(js_start, dtype=torch.long) if js_start else None,
        "doctype": torch.tensor(doctype_ids, dtype=torch.long) if doctype_ids else None,
        "html_tag": torch.tensor(html_tag_ids, dtype=torch.long) if html_tag_ids else None,
    }


def apply_code_syntax_guard_py(logits_1d: torch.Tensor, tokens: list[str], masks: dict, mode: str, gen_str: str, step_idx: int) -> None:
    if mode == "free":
        return
    if not is_ready_for_eos_py(mode, gen_str):
        logits_1d[1] = -1e30
    if mode == "js" and step_idx < 6:
        if masks["html_start"] is not None:
            logits_1d[masks["html_start"]] = -1e30
        if step_idx == 0 and masks["js_start"] is not None:
            logits_1d[masks["js_start"]] += 4.0
    elif mode == "html" and step_idx == 0 and masks["doctype"] is not None:
        logits_1d[masks["doctype"]] += 6.0
    if mode == "html" and step_idx >= 2 and len(gen_str) > 24:
        if masks["doctype"] is not None:
            logits_1d[masks["doctype"]] = -1e30
        if masks["html_tag"] is not None:
            logits_1d[masks["html_tag"]] = -1e30


def should_stop_complete_artifact_py(mode: str, gen_str: str) -> bool:
    trim = str(gen_str or "").rstrip()
    if not trim:
        return False
    if mode == "html":
        return trim.lower().endswith("</html>") and is_ready_for_eos_py("html", trim)
    if mode == "js":
        st = scan_code_state_py(trim)
        if st["in_str_or_comment"] or st["brace"] != 0 or st["paren"] != 0 or st["bracket"] != 0:
            return False
        if st["fence_count"] >= 2 and st["fence_count"] % 2 == 0 and trim.endswith("```"):
            return True
        if st["fence_count"] == 0 and trim.endswith("}") and "function " in trim:
            return True
    if mode == "json":
        st = scan_code_state_py(trim)
        return (not st["in_str_or_comment"]) and st["brace"] == 0 and st["bracket"] == 0 and trim.endswith("}")
    return False


def apply_anti_repetition_guard(out_ids: list[int], logits_1d: torch.Tensor) -> None:
    """Deterministic contiguous cycle breaker: only suppresses exact back-to-back token loops
    (period 1..20 repeated >= 4 times adjacently, e.g. voxveg/voxveg/voxveg/voxveg), never valid
    repeated Three.js/C++/Rust calls separated by other code."""
    n = len(out_ids)
    if n < 4:
        return
    max_p = min(20, n // 4)
    for p in range(1, max_p + 1):
        seg = out_ids[n - p:n]
        if (
            out_ids[n - 2 * p:n - p] == seg
            and out_ids[n - 3 * p:n - 2 * p] == seg
            and out_ids[n - 4 * p:n - 3 * p] == seg
        ):
            nxt_tok = seg[0]
            if 1 < nxt_tok < logits_1d.shape[0]:
                logits_1d[nxt_tok] = -1e30


def _resolve_vocab_auto(model_path: str, vocab_arg: str) -> str:
    root_dir = os.path.dirname(HERE)
    head = open(model_path, "rb").read(16)
    vsz = struct.unpack_from("<I", head, 4)[0] if len(head) >= 8 and head[:4] == b"ROY3" else 8192

    if vocab_arg and vocab_arg != "auto" and os.path.isfile(vocab_arg):
        tok_chk = load_subword_vocab(vocab_arg)
        if vsz <= 256 or tok_chk["vocab_size"] == vsz:
            return vocab_arg
        raise ValueError(f"Explicit vocab {vocab_arg} has size {tok_chk['vocab_size']} != model VOCAB {vsz}")

    known_by_size = {
        8192: [
            os.path.join(root_dir, "models", "kaizo_clean_code_8k", "kaizo_code_vocab8192.json"),
            os.path.join(root_dir, "models", "quartet_3loop_8k", "quartet_vocab8192_bpe.json"),
            os.path.join(root_dir, "models", "quartet_8k_bpe", "quartet_vocab8192_bpe.json"),
            os.path.join(root_dir, "data", "quartet_3loop_8k", "quartet_vocab8192_bpe.json"),
            os.path.join(root_dir, "data", "quartet_8k_bpe", "quartet_vocab8192_bpe.json"),
            os.path.join(root_dir, "data", "coding_corpus", "vocab.json"),
        ],
        3269: [
            os.path.join(root_dir, "models", "evelyn_vocab3269.json"),
            r"G:\EvelynSmoke\roy3_corpora\sovereign_fullscale_vocab4096.json",
        ],
        1024: [
            os.path.join(root_dir, "models", "quartet_60mb", "quartet_60mb_vocab1024.json"),
            os.path.join(root_dir, "data", "quartet_60mb", "quartet_60mb_vocab1024.json"),
        ],
        512: [
            os.path.join(root_dir, "models", "trinity_20mb", "trinity_20mb_vocab512.json"),
            os.path.join(root_dir, "data", "trinity_20mb", "trinity_20mb_vocab512.json"),
        ],
        496: [
            os.path.join(root_dir, "models", "evelyn_coding_echo_vocab.json"),
            os.path.join(root_dir, "models", "vocab.json"),
        ],
        466: [
            os.path.join(root_dir, "data", "coding_corpus", "sovereign_web3d_vocab.json"),
        ],
    }
    for c in known_by_size.get(vsz, []):
        if os.path.isfile(c):
            tok_chk = load_subword_vocab(c)
            if tok_chk["vocab_size"] == vsz:
                return c

    # Fallback scan across models/ and data/ for any JSON tokenizer whose exact vocab_size == vsz
    for sub in ("models", "data"):
        sub_p = os.path.join(root_dir, sub)
        if not os.path.isdir(sub_p):
            continue
        for dp, _dn, fns in os.walk(sub_p):
            for fn in fns:
                if fn.endswith(".json") and "vocab" in fn.lower():
                    cp = os.path.join(dp, fn)
                    try:
                        if load_subword_vocab(cp)["vocab_size"] == vsz:
                            return cp
                    except Exception:
                        pass
    raise FileNotFoundError(f"Could not auto-resolve exact tokenizer JSON for ROY3 VOCAB={vsz} ({model_path})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--vocab", default="auto", help="Vocab JSON path (default: auto-resolves 8192 BPE vocab)")
    ap.add_argument("--tlora", default="")
    ap.add_argument("--cpu-layers", type=int, default=2)
    ap.add_argument("--cpu-threads", type=int, default=8)
    ap.add_argument("--cuda-device", type=int, default=0)
    ap.add_argument("--gpu-dtype", default="bf16", choices=["bf16", "fp32"], help="GPU stage dtype (default: bf16 Tensor Cores)")
    ap.add_argument("--resize-ctx", type=int, default=0)
    ap.add_argument("--max-tokens", type=int, default=1750)
    ap.add_argument("--jobs-json", default="")
    ap.add_argument("--out-json", default="")
    ap.add_argument("--one-body", action="store_true", help="Continuation mode without [1] prompt separator")
    ap.add_argument("--no-syntax-guard", action="store_true", help="Disable incremental JS/HTML/JSON syntax & EOS guard")
    ap.add_argument("--step-logits-prompt", default="", help="Emit first 64 logits after prompt+[1] for parity proof")
    a = ap.parse_args()

    gpu_str = f"cuda:{a.cuda_device}" if torch.cuda.is_available() else "cpu"
    vocab_resolved = _resolve_vocab_auto(a.model, a.vocab)
    tok = load_subword_vocab(vocab_resolved)
    eng = HybridRoy3CpuGpuEngine(a.model, gpu_device=gpu_str, cpu_layers=a.cpu_layers, cpu_threads=a.cpu_threads, resize_ctx=a.resize_ctx, gpu_dtype=a.gpu_dtype)
    if a.tlora and os.path.isfile(a.tlora):
        eng.attach_lora(a.tlora)

    if a.step_logits_prompt:
        # Compute exact logits after prompt + [1] and print JSON
        p_ids = tok["encode"](a.step_logits_prompt) + [1]
        T_p = len(p_ids)
        eng._ensure_rope(T_p + 8)
        kv_caches = []
        for _p in range(eng.inference_loops):
            for l in range(eng.L):
                dev = eng.layers[l]["dev"]
                kv_caches.append((
                    torch.zeros((1, eng.kv_heads, T_p + 8, eng.HD), dtype=torch.float32, device=dev),
                    torch.zeros((1, eng.kv_heads, T_p + 8, eng.HD), dtype=torch.float32, device=dev),
                ))
        with torch.no_grad():
            bx = eng.emb_cpu[torch.tensor([p_ids], dtype=torch.long)]
            m_c = torch.where(torch.arange(T_p).unsqueeze(0) <= torch.arange(T_p).unsqueeze(1), 0.0, -1e30).view(1, 1, T_p, T_p)
            cur = bx
            for p_idx in range(eng.inference_loops):
                if eng.cpu_layers > 0:
                    cur = eng._run_block_range(cur.to(eng.cpu_device), 0, eng.cpu_layers, p_idx, 0, kv_caches, m_c.to(eng.cpu_device))
                if eng.cpu_layers < eng.L:
                    cur = eng._run_block_range(cur.to(eng.gpu_device), eng.cpu_layers, eng.L, p_idx, 0, kv_caches, m_c.to(eng.gpu_device))
            bh_f = eng._rms_norm(cur.to(eng.gpu_device)[:, -1, :], eng.gf)
            logits = F.linear(bh_f, eng.emb_gpu).squeeze(0).detach().cpu().tolist()
        print(json.dumps({
            "cpuLayers": eng.cpu_layers,
            "gpuLayers": eng.L - eng.cpu_layers,
            "gpuName": torch.cuda.get_device_name(eng.gpu_device) if eng.has_cuda else "CPU",
            "logits64": logits[:64],
        }))
        return

    jobs = json.load(open(a.jobs_json, "r", encoding="utf-8-sig"))
    prompts = [j["prompt"] if isinstance(j, dict) else str(j) for j in jobs]
    max_toks = int(jobs[0].get("maxTokens", a.max_tokens)) if (jobs and isinstance(jobs[0], dict) and "maxTokens" in jobs[0]) else a.max_tokens
    res = eng.generate_batch(prompts, tok, max_tokens=max_toks, one_body=bool(a.one_body), syntax_guard_fn=(False if a.no_syntax_guard else True))
    payload = {
        "model": a.model,
        "vocab": vocab_resolved,
        "gpuDtype": eng.gpu_dtype_name,
        "tlora": a.tlora or None,
        "cpuLayers": eng.cpu_layers,
        "gpuLayers": eng.L - eng.cpu_layers,
        "cpuThreads": eng.cpu_threads,
        "gpuDevice": gpu_str,
        "gpuName": torch.cuda.get_device_name(eng.gpu_device) if eng.has_cuda else "CPU_ONLY",
        "results": res,
    }
    if a.out_json:
        os.makedirs(os.path.dirname(os.path.abspath(a.out_json)), exist_ok=True)
        with open(a.out_json, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
    else:
        print(json.dumps(payload, indent=2))


if __name__ == "__main__":
    main()
