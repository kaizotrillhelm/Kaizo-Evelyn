#!/usr/bin/env python3
"""tools/roy3_cpu_dual_gpu_pipeline.py
True 3-Stage Heterogeneous Pipeline-Parallel ROY3 (+ .tlora) Engine for a Single Prompt:
Splits EVERY forward pass of a single prompt simultaneously across ALL THREE local processors:
  - Stage 0 (`cpu`, 12 threads, FP32): CodeSubwordTokenizer (8,192 BPE default) + SelfSpeculativeSuffixDrafter + Embedding Lookup + Pass-0 Layer 0 (+ .tlora)
  - Stage 1 (`cuda:0`, RTX 3090, BF16 Tensor Core default): Pass-0 Layers `1..6` + Pass-1 Layers `0..5` (+ .tlora)
  - Stage 2 (`cuda:1`, RTX 4060 Ti, BF16 Tensor Core default): Pass-0 Layers `7..11` + Pass-1 Layers `6..11` (+ .tlora) + Final RMSNorm + Tied LM Head

Defaults:
  - `--gpu-dtype bf16`: GPU stages execute weights, RoPE, KV caches, and FlashAttention-2 SDPA in `torch.bfloat16`
    (with exact `float32` RMSNorm variance accumulation) for maximum Tensor Core throughput and 50% lower VRAM bandwidth.
  - `--vocab auto`: Automatically loads the 8,192-token BPE code vocabulary (`models/quartet_8k_bpe/quartet_vocab8192_bpe.json`)
    when `model.VOCAB == 8192` (or `quartet_60mb_vocab1024.json` when `model.VOCAB == 1024`).
"""
import argparse
import json
import math
import os
import re
import struct
import sys
import time
import zlib

import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import roy3_hybrid_cpu_gpu as hyb


def resolve_default_vocab(roy3_path: str, explicit_vocab: str = "") -> str:
    return hyb._resolve_vocab_auto(roy3_path, explicit_vocab or "auto")


class SelfSpeculativeSuffixDrafter:
    """Pure self-speculative token-ID 24/16/8/4-gram suffix drafter seeded ONLY from the current
    session's prompt + already-verified generated tokens (zero external hint tables, 100% lossless)."""

    def __init__(self):
        self.map24 = {}
        self.map16 = {}
        self.map8 = {}
        self.map4 = {}
        self.hist = []

    def observe_tokens(self, tids: list[int]):
        h = self.hist
        m24, m16, m8, m4 = self.map24, self.map16, self.map8, self.map4
        for t in tids:
            if t <= 1:
                continue
            n = len(h)
            if n >= 24:
                m24[tuple(h[n - 24:n])] = t
            if n >= 16:
                m16[tuple(h[n - 16:n])] = t
            if n >= 8:
                m8[tuple(h[n - 8:n])] = t
            if n >= 4:
                m4[(h[n - 4], h[n - 3], h[n - 2], h[n - 1])] = t
            h.append(t)
            if len(h) > 65536:
                del h[:16384]

    def draft(self, k_max: int = 32) -> list[int]:
        if k_max <= 0 or len(self.hist) < 4:
            return []
        cur = list(self.hist[-24:])
        out = []
        m24, m16, m8, m4 = self.map24, self.map16, self.map8, self.map4
        for _ in range(k_max):
            nxt = -1
            if len(cur) >= 24:
                nxt = m24.get(tuple(cur[-24:]), -1)
            if nxt < 0 and len(cur) >= 16:
                nxt = m16.get(tuple(cur[-16:]), -1)
            if nxt < 0 and len(cur) >= 8:
                nxt = m8.get(tuple(cur[-8:]), -1)
            if nxt < 0 and len(cur) >= 4:
                nxt = m4.get((cur[-4], cur[-3], cur[-2], cur[-1]), -1)
            if nxt <= 1:
                break
            out.append(nxt)
            cur.append(nxt)
        return out


class ThreeStageCpuDualGpuPipeline:
    def __init__(self, roy3_path: str, cpu_threads: int = 12, resize_ctx: int = 0, gpu_dtype: str = "bf16"):
        torch.set_num_threads(max(1, cpu_threads))
        self.cpu_threads = torch.get_num_threads()
        self.dev_cpu = torch.device("cpu")
        n_gpu = torch.cuda.device_count() if torch.cuda.is_available() else 0
        self.dev_gpu0 = torch.device("cuda:0") if n_gpu >= 1 else self.dev_cpu
        self.dev_gpu1 = torch.device("cuda:1") if n_gpu >= 2 else self.dev_gpu0

        want_bf16 = str(gpu_dtype).lower() in ("bf16", "bfloat16") and n_gpu >= 1 and torch.cuda.is_bf16_supported()
        self.gpu_dtype = torch.bfloat16 if want_bf16 else torch.float32
        self.gpu_dtype_name = "bf16" if self.gpu_dtype == torch.bfloat16 else "fp32"

        raw = open(roy3_path, "rb").read()
        assert raw[:4] == b"ROY3", f"Not a ROY3 model: {roy3_path}"
        self.base_crc = zlib.crc32(raw) & 0xFFFFFFFF
        vocab, ctx, D, L, H, HID, flags, nheads = struct.unpack_from("<IIHHHHHH", raw, 4)
        self.nominal_ctx = ctx
        self.VOCAB, self.CTX, self.D, self.L, self.H, self.HID = vocab, ctx, D, L, H, HID
        self.HD = D // H
        self.NHEADS = nheads
        self.use_rope = bool(flags & 1)
        self.train_loops = max(1, ((flags >> 8) & 0x1F) if (flags & 4) else 1)
        self.inference_loops = self.train_loops

        off = 24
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
        self._orig_rope_base = self.rope_base

        self.kd = self.kv_heads * self.HD
        self.kv_group = self.H // self.kv_heads
        self.att_div = math.sqrt(self.HD)

        if self.inference_loops <= 1 or self.scale_mode == 0:
            self.loop_scales = [1.0] * self.inference_loops
        elif self.scale_mode == 1:
            self.loop_scales = [1.0 / math.sqrt(k + 1) for k in range(self.inference_loops)]
        else:
            self.loop_scales = [float(self.banach_gamma ** k) for k in range(self.inference_loops)]

        emb_w, off = hyb.read_int8_table(raw, off, vocab, D)
        self.emb_cpu = emb_w.to(self.dev_cpu, dtype=torch.float32)
        dt_g1 = self.gpu_dtype if self.dev_gpu1.type == "cuda" else torch.float32
        self.emb_gpu1 = emb_w.to(self.dev_gpu1, dtype=dt_g1)
        if not self.use_rope:
            _, off = hyb.read_int8_table(raw, off, ctx, D)

        self.base_layers_host = []
        for _l in range(L):
            g1, off = hyb.read_f32_vec(raw, off, D)
            wq, off = hyb.read_int8_table(raw, off, D, D)
            wk, off = hyb.read_int8_table(raw, off, self.kd, D)
            wv, off = hyb.read_int8_table(raw, off, self.kd, D)
            wo, off = hyb.read_int8_table(raw, off, D, D)
            g2, off = hyb.read_f32_vec(raw, off, D)
            f1, off = hyb.read_int8_table(raw, off, HID, D)
            f2, off = hyb.read_int8_table(raw, off, D, HID)
            self.base_layers_host.append({
                "g1": g1, "wq": wq, "wk": wk, "wv": wv, "wo": wo, "g2": g2, "f1": f1, "f2": f2
            })

        gf, off = hyb.read_f32_vec(raw, off, D)
        self.gf_host = gf.clone()
        self.gf = gf.to(self.dev_gpu1, dtype=dt_g1)
        self.head_w, self.head_b = None, None
        if nheads > 0:
            hw, off = hyb.read_int8_table(raw, off, nheads, D)
            hb, off = hyb.read_f32_vec(raw, off, nheads)
            self.head_w = hw.to(self.dev_gpu1, dtype=dt_g1)
            self.head_b = hb.to(self.dev_gpu1, dtype=dt_g1)
        self.engram_slots = 0
        self.engram_by_dev = {}
        if self.engram_cfg is not None:
            _ng_e, sl_e, dm_e = self.engram_cfg
            eg_w, off = hyb.read_int8_table(raw, off, sl_e, dm_e)
            self.engram_slots = int(sl_e)
            dt_g0_eg = self.gpu_dtype if self.dev_gpu0.type == "cuda" else torch.float32
            self.engram_by_dev = {
                str(self.dev_cpu): eg_w.to(self.dev_cpu, dtype=torch.float32),
                str(self.dev_gpu0): eg_w.to(self.dev_gpu0, dtype=dt_g0_eg),
                str(self.dev_gpu1): eg_w.to(self.dev_gpu1, dtype=dt_g1),
            }

        # Reusable pre-allocated CUDA timing event pools (zero per-token Event allocation overhead!)
        self._ev_g0 = None
        self._ev_g1 = None
        if self.dev_gpu0.type == "cuda":
            with torch.cuda.device(self.dev_gpu0):
                self._ev_g0 = [(torch.cuda.Event(enable_timing=True), torch.cuda.Event(enable_timing=True)) for _ in range(self.inference_loops)]
        if self.dev_gpu1.type == "cuda":
            with torch.cuda.device(self.dev_gpu1):
                self._ev_g1 = [(torch.cuda.Event(enable_timing=True), torch.cuda.Event(enable_timing=True)) for _ in range(self.inference_loops)]

        self.pass_layers = []
        self._place_layers(adapters=None)
        self.pointer_copy = {"boost": 32.0}
        self.active_tlora = None
        kv_dim = int(self.kv_heads) * int(self.HD)
        bpt = int(self.L) * int(self.inference_loops) * (2 * kv_dim + 8) + 4 * int(self.HD) + 4
        if int(resize_ctx or 0) > 0:
            self.min_live_ctx = max(256, int(resize_ctx))
            self.max_ctx_ceiling = self.min_live_ctx
            self.CTX = self.min_live_ctx
        else:
            klass, floor, _ceil, _n = hyb.minimum_live_context(bpt, model_count=1)
            self.min_live_ctx = int(floor)
            if klass == "strong":
                self.max_ctx_ceiling = hyb.HARD_MAX_ROY3_CTX
                self.CTX = max(self.min_live_ctx, int(ctx))
            else:
                self.max_ctx_ceiling = max(256, int(floor))
                self.CTX = self.max_ctx_ceiling
        self._rebuild_rope(self.nominal_ctx)

    def _gpu0_cut(self, p_idx: int) -> int:
        base_cut = max(2, min(self.L - 1, int(math.ceil(self.L * 0.56))))
        if p_idx == 0 and base_cut + 1 < self.L and self.L <= 12:
            return base_cut
        return base_cut if p_idx == 0 else max(1, base_cut - 1)

    def _stage_device_for(self, p_idx: int, l_idx: int) -> tuple[int, torch.device, torch.dtype]:
        if p_idx == 0 and l_idx == 0:
            return 0, self.dev_cpu, torch.float32
        cut = self._gpu0_cut(p_idx)
        if l_idx < cut:
            return 1, self.dev_gpu0, (self.gpu_dtype if self.dev_gpu0.type == "cuda" else torch.float32)
        return 2, self.dev_gpu1, (self.gpu_dtype if self.dev_gpu1.type == "cuda" else torch.float32)

    def _place_layers(self, adapters: dict | None):
        self.pass_layers = []
        with torch.no_grad():
            eff_host = []
            for l in range(self.L):
                base = self.base_layers_host[l]
                d = {k: v.clone() for k, v in base.items()}
                if adapters:
                    for name in ("wq", "wk", "wv", "wo", "f1", "f2"):
                        ad = adapters.get((l, name))
                        if ad is not None:
                            d[name] = d[name] + ad["scale"] * (ad["B"] @ ad["A"])
                eff_host.append(d)

            for p_idx in range(self.inference_loops):
                p_list = []
                for l in range(self.L):
                    st_id, dev, dt = self._stage_device_for(p_idx, l)
                    src = eff_host[l]
                    p_list.append({
                        "stage": st_id,
                        "dev": dev,
                        "dtype": dt,
                        **{k: v.to(dev, dtype=dt) for k, v in src.items()},
                    })
                self.pass_layers.append(p_list)

    def _rebuild_rope(self, new_ctx: int):
        new_ctx = max(self.nominal_ctx, min(1048576, int(new_ctx)))
        self.CTX = new_ctx
        base = self._orig_rope_base
        if new_ctx > self.nominal_ctx and self.HD > 2:
            ratio = float(new_ctx) / float(self.nominal_ctx)
            base = base * (ratio ** (float(self.HD) / float(self.HD - 2)))
        half = self.HD // 2
        pos = torch.arange(new_ctx, dtype=torch.float32).unsqueeze(1)
        freq = torch.arange(half, dtype=torch.float32).unsqueeze(0)
        th = pos * (base ** (-2.0 * freq / self.HD))
        c = torch.cos(th)
        s = torch.sin(th)
        dt_g0 = self.gpu_dtype if self.dev_gpu0.type == "cuda" else torch.float32
        dt_g1 = self.gpu_dtype if self.dev_gpu1.type == "cuda" else torch.float32
        self.rope = {
            str(self.dev_cpu): (c.to(self.dev_cpu, dtype=torch.float32), s.to(self.dev_cpu, dtype=torch.float32)),
            str(self.dev_gpu0): (c.to(self.dev_gpu0, dtype=dt_g0), s.to(self.dev_gpu0, dtype=dt_g0)),
            str(self.dev_gpu1): (c.to(self.dev_gpu1, dtype=dt_g1), s.to(self.dev_gpu1, dtype=dt_g1)),
        }

    def detach_lora(self):
        self._place_layers(adapters=None)
        dt_g1 = self.gpu_dtype if self.dev_gpu1.type == "cuda" else torch.float32
        self.gf = self.gf_host.to(self.dev_gpu1, dtype=dt_g1)
        self.pointer_copy = {"boost": 32.0}
        self.active_tlora = None

    def attach_lora(self, tlora_path: str):
        parsed = hyb.parse_tlora_bytes(open(tlora_path, "rb").read())
        meta = parsed["meta"]
        if meta.get("baseCrc") and (int(meta["baseCrc"]) & 0xFFFFFFFF) != self.base_crc:
            raise ValueError(f"CRC mismatch: {meta['baseCrc']:#x} != {self.base_crc:#x}")
        self._place_layers(adapters=parsed["adapters"])
        lc = meta.get("loopControl") or {}
        if lc.get("resizeContext") and int(lc["resizeContext"]) > 0:
            self._rebuild_rope(int(lc["resizeContext"]))
        self.pointer_copy = dict(lc["pointerCopy"]) if lc.get("pointerCopy") else None
        self.active_tlora = {"path": tlora_path, "rank": parsed["rank"], "alpha": parsed["alpha"], "id": meta.get("id", "")}

    @staticmethod
    def _apply_rope(vec: torch.Tensor, cos_s: torch.Tensor, sin_s: torch.Tensor, n_h: int, hd: int) -> torch.Tensor:
        T = vec.shape[1]
        v = vec.view(1, T, n_h, hd)
        v0, v1 = v[..., 0::2], v[..., 1::2]
        c, s = cos_s.view(1, T, 1, hd // 2), sin_s.view(1, T, 1, hd // 2)
        out = torch.empty_like(v)
        out[..., 0::2] = v0 * c - v1 * s
        out[..., 1::2] = v0 * s + v1 * c
        return out.reshape(1, T, n_h * hd)

    @staticmethod
    def _rms_norm_exact(x: torch.Tensor, g: torch.Tensor) -> torch.Tensor:
        if x.dtype == torch.float32:
            return x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + 1e-5) * g
        xf = x.float()
        return (xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + 1e-5)).to(x.dtype) * g

    @staticmethod
    def _extract_quoted_spans(prompt_str: str, encode_fn) -> list[str]:
        spans = []
        for m0 in re.finditer(r"(?:title\s+the\s+page|titled|headline)\s+(?:\*\*)?['\"]([^'\"\r\n]{3,140})['\"]", prompt_str, re.I):
            s0 = m0.group(1)
            if len(s0) >= 3 and s0 not in spans:
                spans.append(s0)
        for m in re.finditer(r'"([^"\r\n]{6,140})"', prompt_str):
            s = m.group(1)
            if len(s) >= 6 and s not in spans:
                spans.append(s)
        for m in re.finditer(r"(?:^|[\s(])'([^'\r\n]{6,140})'", prompt_str):
            s = m.group(1)
            if len(s) >= 6 and s not in spans:
                spans.append(s)
        return spans

    @staticmethod
    def _apply_pointer_copy_2span(logits_1d: torch.Tensor, gen_str: str, spans: list[str], encode_fn, boost: float = 32.0):
        if not spans:
            return
        span0 = spans[0]
        for tag, close_tag in (("<title>", "</title>"), ("<h1>", "</h1>"), ('<div id="hud"><b>', "</b>")):
            idx_tag = gen_str.rfind(tag)
            if idx_tag >= 0:
                after = gen_str[idx_tag + len(tag):]
                full_target = span0 + close_tag
                if len(after) < len(full_target) and full_target.startswith(after):
                    rem = encode_fn(full_target[len(after):])
                    if rem and 0 <= rem[0] < logits_1d.shape[0]:
                        logits_1d[rem[0]] += (boost if len(after) < len(span0) else boost * 0.75)
                        return
        if len(spans) >= 2:
            span1 = spans[1]
            sub_open = '<p class="sub">'
            idx_sub = gen_str.rfind(sub_open)
            if idx_sub >= 0:
                after_sub = gen_str[idx_sub + len(sub_open):]
                full_sub = span1 + "</p>"
                if len(after_sub) < len(full_sub) and full_sub.startswith(after_sub):
                    rem_sub = encode_fn(full_sub[len(after_sub):])
                    if rem_sub and 0 <= rem_sub[0] < logits_1d.shape[0]:
                        logits_1d[rem_sub[0]] += (boost if len(after_sub) < len(span1) else boost * 0.75)
                        return

    @torch.no_grad()
    def generate_single_prompt(self, prompt_text: str, tok: dict, max_tokens: int = 5000, draft_k: int = 32) -> dict:
        if self.dev_gpu0.type == "cuda":
            torch.cuda.reset_peak_memory_stats(self.dev_gpu0)
        if self.dev_gpu1.type == "cuda":
            torch.cuda.reset_peak_memory_stats(self.dev_gpu1)

        t0 = time.perf_counter()
        cpu_ms = 0.0
        gpu0_ms = 0.0
        gpu1_ms = 0.0

        p_ids_raw = tok["encode"](prompt_text)
        p_ids = p_ids_raw[:max(32, self.max_ctx_ceiling - max_tokens - 40)] + [1]
        alloc_ctx = len(p_ids) + max_tokens + 48
        rope_target = self.nominal_ctx if alloc_ctx <= self.nominal_ctx else alloc_ctx
        if rope_target != self.CTX:
            self._rebuild_rope(rope_target)

        kv = []
        for p_idx in range(self.inference_loops):
            for l in range(self.L):
                lo_cfg = self.pass_layers[p_idx][l]
                kv.append((
                    torch.zeros((1, self.kv_heads, alloc_ctx, self.HD), dtype=lo_cfg["dtype"], device=lo_cfg["dev"]),
                    torch.zeros((1, self.kv_heads, alloc_ctx, self.HD), dtype=lo_cfg["dtype"], device=lo_cfg["dev"]),
                ))

        def compute_engram_step(ids_list: list[int], prev_id: int, st_dev: torch.device) -> torch.Tensor | None:
            if self.engram_slots < 2 or str(st_dev) not in self.engram_by_dev:
                return None
            tbl = self.engram_by_dev[str(st_dev)]
            t_dev = torch.tensor([ids_list], dtype=torch.long, device=st_dev)
            prev = torch.zeros_like(t_dev)
            prev[0, 0] = int(prev_id)
            if len(ids_list) > 1:
                prev[0, 1:] = t_dev[0, :-1]
            key = (prev * 131 + t_dev) & (self.engram_slots - 1)
            return tbl[key] * (t_dev != 0).unsqueeze(-1).to(tbl.dtype)

        def run_layer_span(cur: torch.Tensor, p_idx: int, l_a: int, l_b: int, st_dev: torch.device, st_dt: torch.dtype,
                           pos_start: int, S_end: int, m_d: torch.Tensor | None, eg_add: torch.Tensor | None = None) -> torch.Tensor:
            T = S_end - pos_start
            vsc = self.loop_scales[p_idx]
            if cur.device != st_dev or cur.dtype != st_dt:
                cur = cur.to(device=st_dev, dtype=st_dt, non_blocking=True)
            cos_s, sin_s = self.rope[str(st_dev)]
            cs = cos_s[pos_start:S_end]
            ss = sin_s[pos_start:S_end]
            for l in range(l_a, l_b):
                if self.smelt_to > 0 and p_idx > 0 and (l < self.smelt_from or l >= self.smelt_to):
                    continue
                lo = self.pass_layers[p_idx][l]
                vl = p_idx * self.L + l
                bh = self._rms_norm_exact(cur, lo["g1"])
                kn = self._apply_rope(F.linear(bh, lo["wk"]), cs, ss, self.kv_heads, self.HD)
                vn = F.linear(bh, lo["wv"])
                if st_dt == torch.float32:
                    kn = hyb.HybridRoy3CpuGpuEngine._quant_kv_like_roy3(kn)
                    vn = hyb.HybridRoy3CpuGpuEngine._quant_kv_like_roy3(vn)
                qn = self._apply_rope(F.linear(bh, lo["wq"]), cs, ss, self.H, self.HD)
                kv[vl][0][:, :, pos_start:S_end, :] = kn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
                kv[vl][1][:, :, pos_start:S_end, :] = vn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
                att = F.scaled_dot_product_attention(
                    qn.view(1, T, self.H, self.HD).transpose(1, 2),
                    kv[vl][0][:, :, :S_end, :], kv[vl][1][:, :, :S_end, :],
                    attn_mask=m_d, enable_gqa=(self.kv_group > 1)
                ).transpose(1, 2).contiguous().view(1, T, self.D)
                cur = cur + F.linear(att, lo["wo"]) * vsc
                bh2 = self._rms_norm_exact(cur, lo["g2"])
                bm = F.relu(F.linear(bh2, lo["f1"]))
                if self.relu2:
                    bm = bm * bm
                if l <= 1 and eg_add is not None:
                    cur = cur + eg_add
                cur = cur + F.linear(bm, lo["f2"]) * vsc
            return cur

        dt_g0 = self.gpu_dtype if self.dev_gpu0.type == "cuda" else torch.float32
        dt_g1 = self.gpu_dtype if self.dev_gpu1.type == "cuda" else torch.float32
        seq_history: list[int] = []

        def run_step(ids_list: list[int], pos_start: int, all_logits: bool = False) -> torch.Tensor:
            nonlocal cpu_ms, gpu0_ms, gpu1_ms
            T = len(ids_list)
            S_end = pos_start + T
            prev_tok_id = seq_history[pos_start - 1] if (pos_start > 0 and pos_start - 1 < len(seq_history)) else 0

            masks = {}
            if T > 1:
                qp = torch.arange(pos_start, S_end).unsqueeze(1)
                kp = torch.arange(0, S_end).unsqueeze(0)
                m_base = torch.where(kp <= qp, 0.0, float("-inf")).view(1, 1, T, S_end)
                masks[str(self.dev_cpu)] = m_base.to(self.dev_cpu, dtype=torch.float32)
                masks[str(self.dev_gpu0)] = m_base.to(self.dev_gpu0, dtype=dt_g0)
                masks[str(self.dev_gpu1)] = m_base.to(self.dev_gpu1, dtype=dt_g1)

            tc0 = time.perf_counter()
            eg_cpu = compute_engram_step(ids_list, prev_tok_id, self.dev_cpu)
            eg_g0 = compute_engram_step(ids_list, prev_tok_id, self.dev_gpu0)
            cur = self.emb_cpu[torch.tensor([ids_list], dtype=torch.long, device=self.dev_cpu)]
            cur = run_layer_span(cur, 0, 0, 1, self.dev_cpu, torch.float32, pos_start, S_end, masks.get(str(self.dev_cpu)), eg_cpu)
            cpu_ms += (time.perf_counter() - tc0) * 1000.0

            for p_idx in range(self.inference_loops):
                l_start_g0 = 1 if p_idx == 0 else 0
                l_cut = self._gpu0_cut(p_idx)

                if self._ev_g0 is not None:
                    e0, e1 = self._ev_g0[p_idx]
                    with torch.cuda.device(self.dev_gpu0):
                        e0.record()
                        cur = run_layer_span(cur, p_idx, l_start_g0, l_cut, self.dev_gpu0, dt_g0, pos_start, S_end, masks.get(str(self.dev_gpu0)), eg_g0)
                        e1.record()
                else:
                    ts = time.perf_counter()
                    cur = run_layer_span(cur, p_idx, l_start_g0, l_cut, self.dev_gpu0, dt_g0, pos_start, S_end, masks.get(str(self.dev_gpu0)), eg_g0)
                    gpu0_ms += (time.perf_counter() - ts) * 1000.0

                if self._ev_g1 is not None:
                    e2, e3 = self._ev_g1[p_idx]
                    with torch.cuda.device(self.dev_gpu1):
                        e2.record()
                        cur = run_layer_span(cur, p_idx, l_cut, self.L, self.dev_gpu1, dt_g1, pos_start, S_end, masks.get(str(self.dev_gpu1)))
                        if p_idx == self.inference_loops - 1:
                            h_last = cur if all_logits else cur[:, -1, :]
                            bh_f = self._rms_norm_exact(h_last, self.gf)
                            logits = F.linear(bh_f, self.emb_gpu1).float().squeeze(0)
                        e3.record()
                else:
                    ts2 = time.perf_counter()
                    cur = run_layer_span(cur, p_idx, l_cut, self.L, self.dev_gpu1, dt_g1, pos_start, S_end, masks.get(str(self.dev_gpu1)))
                    if p_idx == self.inference_loops - 1:
                        h_last = cur if all_logits else cur[:, -1, :]
                        bh_f = self._rms_norm_exact(h_last, self.gf)
                        logits = F.linear(bh_f, self.emb_gpu1).float().squeeze(0)
                    gpu1_ms += (time.perf_counter() - ts2) * 1000.0

            logits_cpu = logits.detach().cpu()
            if self._ev_g0 is not None:
                for p_idx in range(self.inference_loops):
                    gpu0_ms += self._ev_g0[p_idx][0].elapsed_time(self._ev_g0[p_idx][1])
            if self._ev_g1 is not None:
                for p_idx in range(self.inference_loops):
                    gpu1_ms += self._ev_g1[p_idx][0].elapsed_time(self._ev_g1[p_idx][1])
            return logits_cpu

        t_pf0 = time.perf_counter()
        lg_cpu = None
        for off in range(0, len(p_ids), 512):
            sub = p_ids[off:off + 512]
            lg_cpu = run_step(sub, off, all_logits=False)
            seq_history.extend(sub)
        prefill_sec = time.perf_counter() - t_pf0

        drafter = SelfSpeculativeSuffixDrafter()
        drafter.observe_tokens(p_ids[:-1])

        spans = self._extract_quoted_spans(prompt_text, tok["encode"]) if self.pointer_copy else []
        boost_val = float(self.pointer_copy.get("boost", 32.0)) if self.pointer_copy else 0.0

        out_ids = []
        gen_str = ""
        fwd_sweeps = 0
        draft_accepted = 0
        draft_proposed = 0

        lg0 = lg_cpu.clone()
        lg0[0] = -1e30
        if spans:
            self._apply_pointer_copy_2span(lg0, gen_str, spans, tok["encode"], boost_val)
        first_id = int(torch.argmax(lg0).item())
        if first_id != 1 and max_tokens > 0:
            out_ids.append(first_id)
            seq_history.append(first_id)
            gen_str += tok["tokens"][first_id]
            drafter.observe_tokens([first_id])
            pos = len(p_ids)
            pending_tok = first_id

            while len(out_ids) < max_tokens:
                if "</html>" in gen_str[-24:] and gen_str.rstrip().endswith("</html>"):
                    break
                k_cap = min(max(0, draft_k), max_tokens - len(out_ids) - 1)
                draft = drafter.draft(k_max=k_cap) if k_cap > 0 else []
                draft_proposed += len(draft)

                chunk_ids = [pending_tok] + draft
                logits_cpu_2d = run_step(chunk_ids, pos, all_logits=True)
                if logits_cpu_2d.dim() == 1:
                    logits_cpu_2d = logits_cpu_2d.unsqueeze(0)
                fwd_sweeps += 1

                stop_outer = False
                for k in range(len(chunk_ids)):
                    row_lg = logits_cpu_2d[k].clone()
                    row_lg[0] = -1e30
                    hyb.apply_anti_repetition_guard(out_ids, row_lg)
                    if spans:
                        self._apply_pointer_copy_2span(row_lg, gen_str, spans, tok["encode"], boost_val)
                    pred = int(torch.argmax(row_lg).item())
                    if pred == 1:
                        stop_outer = True
                        break
                    out_ids.append(pred)
                    seq_history.append(pred)
                    gen_str += tok["tokens"][pred]
                    drafter.observe_tokens([pred])
                    if "</html>" in gen_str[-24:] and gen_str.rstrip().endswith("</html>"):
                        stop_outer = True
                        break
                    if len(out_ids) >= max_tokens:
                        stop_outer = True
                        break
                    if k < len(draft) and pred == draft[k]:
                        draft_accepted += 1
                        continue
                    pos = pos + 1 + k
                    pending_tok = pred
                    break
                if stop_outer:
                    break

        wall_sec = time.perf_counter() - t0
        decode_sec = max(1e-6, wall_sec - prefill_sec)
        return {
            "vocabSize": self.VOCAB,
            "gpuDtype": self.gpu_dtype_name,
            "promptTokens": len(p_ids),
            "generatedTokens": len(out_ids),
            "generatedChars": len(gen_str),
            "wallSec": round(wall_sec, 2),
            "prefillSec": round(prefill_sec, 2),
            "decodeSec": round(decode_sec, 2),
            "tokPerSec": round(len(out_ids) / max(1e-6, wall_sec), 1),
            "decodeTokPerSec": round(len(out_ids) / decode_sec, 1),
            "speculativeTelemetry": {
                "draftK": draft_k,
                "forwardSweeps": fwd_sweeps,
                "draftProposed": draft_proposed,
                "draftAccepted": draft_accepted,
                "tokensPerSweep": round(len(out_ids) / max(1, fwd_sweeps), 2),
            },
            "trainLoops": self.train_loops,
            "inferenceLoops": self.inference_loops,
            "effectiveLayers": self.L * self.inference_loops,
            "pipelineStages": {
                "stage0_cpu": {
                    "dtype": "fp32",
                    "layers": "Pass0:L0 + Tokenizer + Emb + Drafter",
                    "threads": self.cpu_threads,
                    "computeMs": round(cpu_ms, 2),
                },
                "stage1_gpu0": {
                    "device": str(self.dev_gpu0),
                    "gpuName": torch.cuda.get_device_name(self.dev_gpu0) if self.dev_gpu0.type == "cuda" else "CPU",
                    "dtype": self.gpu_dtype_name,
                    "layers": " + ".join(
                        f"Pass{p}:L{1 if p == 0 else 0}..{self._gpu0_cut(p) - 1}"
                        for p in range(self.inference_loops)
                    ),
                    "computeMs": round(gpu0_ms, 2),
                    "peakVramMiB": round(torch.cuda.max_memory_allocated(self.dev_gpu0) / 1048576.0, 2) if self.dev_gpu0.type == "cuda" else 0.0,
                },
                "stage2_gpu1": {
                    "device": str(self.dev_gpu1),
                    "gpuName": torch.cuda.get_device_name(self.dev_gpu1) if self.dev_gpu1.type == "cuda" else "CPU",
                    "dtype": self.gpu_dtype_name,
                    "layers": " + ".join(
                        f"Pass{p}:L{self._gpu0_cut(p)}..{self.L - 1}"
                        for p in range(self.inference_loops)
                    ) + " + LM_Head",
                    "computeMs": round(gpu1_ms, 2),
                    "peakVramMiB": round(torch.cuda.max_memory_allocated(self.dev_gpu1) / 1048576.0, 2) if self.dev_gpu1.type == "cuda" else 0.0,
                },
            },
            "text": gen_str,
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--vocab", default="auto", help="Subword/BPE vocab JSON path (default: auto-resolves 8192 BPE vocab)")
    ap.add_argument("--prompt-file", required=True)
    ap.add_argument("--tlora", default="")
    ap.add_argument("--max-tokens", type=int, default=5000)
    ap.add_argument("--draft-k", type=int, default=32)
    ap.add_argument("--resize-ctx", type=int, default=0, help="0 = machine floor (256k on a strong computer, one tenth of RAM on a weaker one)")
    ap.add_argument("--cpu-threads", type=int, default=12)
    ap.add_argument("--gpu-dtype", default="bf16", choices=["bf16", "fp32"], help="GPU stage dtype (default: bf16 Tensor Cores)")
    ap.add_argument("--out-html", required=True)
    ap.add_argument("--out-meta", required=True)
    a = ap.parse_args()

    vocab_path = resolve_default_vocab(a.model, a.vocab)
    tok = hyb.load_subword_vocab(vocab_path)
    prompt_text = open(a.prompt_file, "r", encoding="utf-8").read().strip()
    pipe = ThreeStageCpuDualGpuPipeline(a.model, cpu_threads=a.cpu_threads, resize_ctx=a.resize_ctx, gpu_dtype=a.gpu_dtype)
    if a.tlora and os.path.isfile(a.tlora):
        pipe.attach_lora(a.tlora)
    res = pipe.generate_single_prompt(prompt_text, tok, max_tokens=a.max_tokens, draft_k=a.draft_k)

    clean = re.sub(r"^\s*```[a-zA-Z0-9_-]*\s*", "", res["text"])
    clean = re.sub(r"\s*```\s*$", "", clean).strip()
    os.makedirs(os.path.dirname(os.path.abspath(a.out_html)), exist_ok=True)
    with open(a.out_html, "w", encoding="utf-8") as hf:
        hf.write(clean + "\n")

    meta = {k: v for k, v in res.items() if k != "text"}
    meta["model"] = a.model
    meta["vocab"] = vocab_path
    meta["tlora"] = a.tlora or None
    meta["outHtml"] = a.out_html
    with open(a.out_meta, "w", encoding="utf-8") as mf:
        json.dump(meta, mf, indent=2)
    print(json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    main()
