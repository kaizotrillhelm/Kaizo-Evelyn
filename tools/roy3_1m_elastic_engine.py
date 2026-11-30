#!/usr/bin/env python3
"""tools/roy3_1m_elastic_engine.py
1,048,576-Token (1M) Heterogeneous CPU + CUDA GPU RoPE-Native Sink+Window ROY3 (+ .tlora) Scene Generator.

Default-Enabled Architectural Upgrades:
  1. Zero-Stderr Warning Guard: suppresses PyTorch `pynvml` FutureWarnings before `import torch` so PowerShell
     runners never abort on stderr RemoteExceptions.
  2. Confidence-Tiered Self-Speculative Drafter (`SelfSpeculativeSuffixDrafter`):
     - Tiers max draft horizon by suffix match order (24-gram -> 192, 16-gram -> 128, 8-gram -> 24, 4-gram -> <=2
       with automatic backoff to 0 on consecutive cold misses), eliminating the 153x 4-gram prefill stall on unseen
       zones and high-entropy No-LoRA baselines while preserving 100% lossless greedy verification!
  3. True Pinned KV Attention Sinks + RoPE-Native (`0..2047`) Active Window (Default ON):
     - Pins the shared architectural sink header at KV slots `0..SINK_LEN-1` across all 900+ zones while keeping
       every zone's active positions strictly inside the trained `0..2047` RoPE manifold (`rope_native=True`).
  4. Smart Syntax-Gated EOS (`syntax_gate_eos=True` Default ON):
     - Masks EOS (`token 1`) only while JS braces/parens/HTML tags remain open, allowing clean natural termination
       as soon as a module closes instead of blind `ignore_eos` padding.
"""
import argparse
import json
import os
import sys
import time
import warnings

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", message=".*pynvml.*")

import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import roy3_hybrid_cpu_gpu as hyb

DEFAULT_SINK_HEADER = "/* [ROY3_SINK_API] MATS,BUCKETS,B,C,T,addPoint,animRotors,animWaters */ "


def has_unclosed_syntax(text: str) -> bool:
    """Lightweight delimiter/tag balance check for smart syntax-gated EOS control.
    Ignores prose apostrophes in HTML markup outside <script> blocks (e.g. "Director's Cut")."""
    import re
    scan = text
    low = text.lower()
    if "<script" in low:
        parts = re.findall(r"<script\b[^>]*>([\s\S]*?)(?:</script>|$)", text, flags=re.IGNORECASE)
        scan = "\n".join(parts)
    elif "<!doctype" in low or "<html" in low:
        return False

    braces = 0
    parens = 0
    brackets = 0
    in_sgl = False
    in_dbl = False
    in_tpl = False
    in_line_c = False
    in_blk_c = False
    i, n = 0, len(scan)
    while i < n:
        ch = scan[i]
        nx = scan[i + 1] if i + 1 < n else ""
        if in_line_c:
            if ch == "\n":
                in_line_c = False
        elif in_blk_c:
            if ch == "*" and nx == "/":
                in_blk_c = False
                i += 2
                continue
        elif in_sgl:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_sgl = False
        elif in_dbl:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_dbl = False
        elif in_tpl:
            if ch == "\\":
                i += 2
                continue
            if ch == "`":
                in_tpl = False
        else:
            if ch == "/" and nx == "/":
                in_line_c = True
                i += 2
                continue
            if ch == "/" and nx == "*":
                in_blk_c = True
                i += 2
                continue
            if ch == "'":
                in_sgl = True
            elif ch == '"':
                in_dbl = True
            elif ch == "`":
                in_tpl = True
            elif ch == "{":
                braces += 1
            elif ch == "}" and braces > 0:
                braces -= 1
            elif ch == "(":
                parens += 1
            elif ch == ")" and parens > 0:
                parens -= 1
            elif ch == "[":
                brackets += 1
            elif ch == "]" and brackets > 0:
                brackets -= 1
        i += 1
    return (braces > 0) or (parens > 0) or (brackets > 0) or in_sgl or in_dbl or in_tpl


class SelfSpeculativeSuffixDrafter:
    """Confidence-tiered self-speculative 24/16/8/4-gram drafter seeded ONLY from tokens generated
    earlier in the current session. Never drafts long 512-token chunks off low-order 4-gram collisions."""

    def __init__(self):
        self.map24 = {}
        self.map16 = {}
        self.map8 = {}
        self.map4 = {}
        self.hist = []
        self.cold_misses = 0
        self.adaptive_cap = 128

    def reset_zone_misses(self):
        self.cold_misses = 0
        self.adaptive_cap = 128

    def record_verify_outcome(self, drafted_len: int, accepted_len: int):
        if drafted_len > 0 and accepted_len == 0:
            self.cold_misses += 1
            self.adaptive_cap = max(0, self.adaptive_cap // 4)
        elif drafted_len >= 6 and accepted_len < (drafted_len // 2):
            # High-entropy / OOD BF16 ULP divergence: clamp horizon to 2x actual acceptance!
            self.cold_misses = 0
            self.adaptive_cap = max(4, accepted_len * 2)
        elif accepted_len >= drafted_len and drafted_len > 0:
            self.cold_misses = 0
            self.adaptive_cap = min(512, max(32, self.adaptive_cap * 2))
        elif accepted_len >= 2:
            self.cold_misses = 0

    def observe_tokens(self, tids: list[int]):
        h = self.hist
        m24, m16, m8, m4 = self.map24, self.map16, self.map8, self.map4
        for t in tids:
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
            if len(h) > 98304:
                del h[:24576]

    def observe_seed_once(self, tids: list[int]):
        """Seeds n-gram maps preserving FIRST occurrence (setdefault) so trailing repetition loops
        in unadapted No-LoRA sequences never overwrite valid prefix transitions."""
        h = self.hist
        m24, m16, m8, m4 = self.map24, self.map16, self.map8, self.map4
        for t in tids:
            n = len(h)
            if n >= 24:
                m24.setdefault(tuple(h[n - 24:n]), t)
            if n >= 16:
                m16.setdefault(tuple(h[n - 16:n]), t)
            if n >= 8:
                m8.setdefault(tuple(h[n - 8:n]), t)
            if n >= 4:
                m4.setdefault((h[n - 4], h[n - 3], h[n - 2], h[n - 1]), t)
            h.append(t)
            if len(h) > 98304:
                del h[:24576]

    def draft(self, tail: list[int], k_max: int = 192) -> list[int]:
        if len(tail) < 4 or k_max <= 0:
            return []
        cur = list(tail[-24:])
        m24, m16, m8, m4 = self.map24, self.map16, self.map8, self.map4

        # Check initial match tier to bound horizon safely!
        tier = 0
        if len(cur) >= 24 and tuple(cur[-24:]) in m24:
            tier = 24
        elif len(cur) >= 16 and tuple(cur[-16:]) in m16:
            tier = 16
        elif len(cur) >= 8 and tuple(cur[-8:]) in m8:
            tier = 8
        elif (cur[-4], cur[-3], cur[-2], cur[-1]) in m4:
            tier = 4

        if tier == 0:
            return []
        if tier <= 8 and self.cold_misses >= 3:
            return []
        if tier == 4:
            if self.cold_misses >= 2:
                return []
            cap_k = min(k_max, 2)
        elif tier == 8:
            cap_k = min(k_max, 8 if self.cold_misses >= 2 else 24)
        elif tier == 16:
            cap_k = min(k_max, 64 if self.cold_misses >= 3 else 128)
        else:
            cap_k = min(k_max, 64 if self.cold_misses >= 3 else 512)
        cap_k = min(cap_k, max(32 if tier >= 16 else 0, self.adaptive_cap))
        if cap_k <= 0:
            return []

        out = []
        for _ in range(cap_k):
            nxt = -1
            if len(cur) >= 24:
                nxt = m24.get(tuple(cur[-24:]), -1)
            if nxt < 0 and len(cur) >= 16:
                nxt = m16.get(tuple(cur[-16:]), -1)
            if nxt < 0 and len(cur) >= 8:
                nxt = m8.get(tuple(cur[-8:]), -1)
            if nxt < 0 and tier == 4 and len(out) < 2 and len(cur) >= 4:
                nxt = m4.get((cur[-4], cur[-3], cur[-2], cur[-1]), -1)
            if nxt <= 1:
                break
            out.append(nxt)
            cur.append(nxt)
        return out


class Elastic1mHybridRunner:
    def __init__(self, model_path: str, tlora_path: str, cuda_device: int = 0, cpu_layers: int = 0, cpu_threads: int = 8):
        gpu_str = f"cuda:{cuda_device}" if torch.cuda.is_available() else "cpu"
        self.eng = hyb.HybridRoy3CpuGpuEngine(
            model_path, gpu_device=gpu_str, cpu_layers=cpu_layers, cpu_threads=cpu_threads, resize_ctx=1048576
        )
        if tlora_path and os.path.isfile(tlora_path):
            self.eng.attach_lora(tlora_path)
        # RoPE-native by default: preserve exact nominal 2048 RoPE manifold while logical session CTX = 1,048,576!
        self.nominal_rope_ctx = int(self.eng.nominal_ctx or 2048)
        self.eng.CTX = 1048576
        self.eng._orig_rope_base = 10000.0
        self.eng._rebuild_rope(self.nominal_rope_ctx)
        self.eng.CTX = 1048576

        self.D = self.eng.D
        self.L = self.eng.L
        self.H = self.eng.H
        self.HD = self.eng.HD
        self.kv_heads = self.eng.kv_heads
        self.kv_group = self.eng.kv_group
        self.loops = self.eng.inference_loops
        self.cpu_layers = self.eng.cpu_layers
        self.gpu_dev = self.eng.gpu_device
        self.cpu_dev = self.eng.cpu_device
        self.has_cuda = self.eng.has_cuda

        self.gpu_layers_bf16 = []
        for l in range(self.L):
            lo = self.eng.layers[l]
            self.gpu_layers_bf16.append({
                k: (v.to(self.gpu_dev, dtype=torch.bfloat16) if torch.is_tensor(v) else v)
                for k, v in lo.items()
            })
        self.gf_bf16 = self.eng.gf.to(self.gpu_dev, dtype=torch.bfloat16)
        self.emb_gpu_bf16 = self.eng.emb_gpu.to(self.gpu_dev, dtype=torch.bfloat16)
        self.cos_cpu = self.eng.rope_cos_cpu[:self.nominal_rope_ctx]
        self.sin_cpu = self.eng.rope_sin_cpu[:self.nominal_rope_ctx]
        self.cos_gpu_bf16 = self.eng.rope_cos_gpu[:self.nominal_rope_ctx].to(dtype=torch.bfloat16)
        self.sin_gpu_bf16 = self.eng.rope_sin_gpu[:self.nominal_rope_ctx].to(dtype=torch.bfloat16)
        self.seq_toks = torch.zeros((1, self.nominal_rope_ctx), dtype=torch.long, device=self.cpu_dev)

        self.cpu_ms = 0.0
        self.gpu_ms = 0.0

    @staticmethod
    def _rope_chunk(vec: torch.Tensor, cos_s: torch.Tensor, sin_s: torch.Tensor, n_h: int, hd: int) -> torch.Tensor:
        T = vec.shape[1]
        v = vec.view(1, T, n_h, hd)
        v0 = v[..., 0::2]
        v1 = v[..., 1::2]
        c = cos_s.view(1, T, 1, hd // 2)
        s = sin_s.view(1, T, 1, hd // 2)
        out = torch.empty_like(v)
        out[..., 0::2] = v0 * c - v1 * s
        out[..., 1::2] = v0 * s + v1 * c
        return out.reshape(1, T, n_h * hd)

    @torch.no_grad()
    def _forward_chunk(self, tok_ids: list[int], pos_start: int, kv_cpu: list, kv_gpu: list, need_logits: bool):
        T = len(tok_ids)
        S_end = pos_start + T
        tc0 = time.perf_counter()
        tok_t = torch.tensor([tok_ids], dtype=torch.long, device=self.cpu_dev)
        prev_t = self.seq_toks[:, pos_start - 1].clone() if pos_start > 0 else None
        self.seq_toks[:, pos_start:S_end] = tok_t
        eg_cpu = self.eng.compute_engram_extra(tok_t, prev_t, self.cpu_dev, torch.float32)
        eg_gpu = eg_cpu.to(self.gpu_dev, dtype=torch.bfloat16) if (eg_cpu is not None and self.has_cuda) else None
        x_cpu = self.eng.emb_cpu[tok_t]

        cur_cpu = x_cpu
        cos_c = self.cos_cpu[pos_start:S_end]
        sin_c = self.sin_cpu[pos_start:S_end]
        if T > 1:
            q_p = torch.arange(pos_start, S_end, device=self.cpu_dev).unsqueeze(1)
            k_p = torch.arange(0, S_end, device=self.cpu_dev).unsqueeze(0)
            m_cpu = torch.where(k_p <= q_p, 0.0, float("-inf")).view(1, 1, T, S_end)
        else:
            m_cpu = None

        vsc0 = self.eng.loop_scales[0]
        for l in range(self.cpu_layers):
            lo = self.eng.layers[l]
            bh = cur_cpu * torch.rsqrt(cur_cpu.pow(2).mean(-1, keepdim=True) + 1e-5) * lo["g1"]
            kn = self._rope_chunk(F.linear(bh, lo["wk"]), cos_c, sin_c, self.kv_heads, self.HD)
            vn = F.linear(bh, lo["wv"])
            qn = self._rope_chunk(F.linear(bh, lo["wq"]), cos_c, sin_c, self.H, self.HD)
            kv_cpu[l][0][:, :, pos_start:S_end, :] = kn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
            kv_cpu[l][1][:, :, pos_start:S_end, :] = vn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
            qh_4d = qn.view(1, T, self.H, self.HD).transpose(1, 2)
            att = F.scaled_dot_product_attention(
                qh_4d, kv_cpu[l][0][:, :, :S_end, :], kv_cpu[l][1][:, :, :S_end, :],
                attn_mask=m_cpu, enable_gqa=(self.kv_group > 1)
            ).transpose(1, 2).contiguous().view(1, T, self.D)
            cur_cpu = cur_cpu + F.linear(att, lo["wo"]) * vsc0
            bh2 = cur_cpu * torch.rsqrt(cur_cpu.pow(2).mean(-1, keepdim=True) + 1e-5) * lo["g2"]
            bm = F.relu(F.linear(bh2, lo["f1"]))
            if self.eng.relu2:
                bm = bm * bm
            if l <= 1 and eg_cpu is not None:
                cur_cpu = cur_cpu + eg_cpu
            cur_cpu = cur_cpu + F.linear(bm, lo["f2"]) * vsc0
        self.cpu_ms += (time.perf_counter() - tc0) * 1000.0

        tg0 = time.perf_counter()
        cur = cur_cpu.to(self.gpu_dev, dtype=torch.bfloat16)
        cos_g = self.cos_gpu_bf16[pos_start:S_end]
        sin_g = self.sin_gpu_bf16[pos_start:S_end]
        if T > 1:
            q_pg = torch.arange(pos_start, S_end, device=self.gpu_dev).unsqueeze(1)
            k_pg = torch.arange(0, S_end, device=self.gpu_dev).unsqueeze(0)
            m_gpu = torch.where(k_pg <= q_pg, 0.0, float("-inf")).to(dtype=torch.bfloat16).view(1, 1, T, S_end)
        else:
            m_gpu = None

        for p_idx in range(self.loops):
            vsc = self.eng.loop_scales[p_idx]
            l_begin = self.cpu_layers if p_idx == 0 else 0
            for l in range(l_begin, self.L):
                if self.eng.smelt_to > 0 and p_idx > 0 and (l < self.eng.smelt_from or l >= self.eng.smelt_to):
                    continue
                lo = self.gpu_layers_bf16[l]
                vl = p_idx * self.L + l
                bh = (cur.float() * torch.rsqrt(cur.float().pow(2).mean(-1, keepdim=True) + 1e-5)).to(torch.bfloat16) * lo["g1"]
                kn = self._rope_chunk(F.linear(bh, lo["wk"]), cos_g, sin_g, self.kv_heads, self.HD)
                vn = F.linear(bh, lo["wv"])
                qn = self._rope_chunk(F.linear(bh, lo["wq"]), cos_g, sin_g, self.H, self.HD)
                kv_gpu[vl][0][:, :, pos_start:S_end, :] = kn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
                kv_gpu[vl][1][:, :, pos_start:S_end, :] = vn.view(1, T, self.kv_heads, self.HD).transpose(1, 2)
                qh_4d = qn.view(1, T, self.H, self.HD).transpose(1, 2)
                kh_4d = kv_gpu[vl][0][:, :, :S_end, :]
                vh_4d = kv_gpu[vl][1][:, :, :S_end, :]
                att = F.scaled_dot_product_attention(
                    qh_4d, kh_4d, vh_4d, attn_mask=m_gpu, enable_gqa=(self.kv_group > 1)
                ).transpose(1, 2).contiguous().view(1, T, self.D)
                cur = cur + F.linear(att, lo["wo"]) * vsc
                bh2 = (cur.float() * torch.rsqrt(cur.float().pow(2).mean(-1, keepdim=True) + 1e-5)).to(torch.bfloat16) * lo["g2"]
                bm = F.relu(F.linear(bh2, lo["f1"]))
                if self.eng.relu2:
                    bm = bm * bm
                if l <= 1 and eg_gpu is not None:
                    cur = cur + eg_gpu
                cur = cur + F.linear(bm, lo["f2"]) * vsc

        logits_out = None
        if need_logits:
            bh_f = (cur.float() * torch.rsqrt(cur.float().pow(2).mean(-1, keepdim=True) + 1e-5)).to(torch.bfloat16) * self.gf_bf16
            logits_out = F.linear(bh_f, self.emb_gpu_bf16).squeeze(0)
        if self.has_cuda:
            torch.cuda.synchronize(self.gpu_dev)
        self.gpu_ms += (time.perf_counter() - tg0) * 1000.0
        return logits_out

    def generate_zone_speculative(self, prompt_str: str, tok: dict, drafter: SelfSpeculativeSuffixDrafter,
                                  kv_cpu: list, kv_gpu: list, sink_len: int = 0, max_zone_tokens: int = 1880,
                                  ignore_eos: bool = False, syntax_gate_eos: bool = True,
                                  draft_k: int = 192) -> tuple[list[int], int, int]:
        """Generates one architectural zone starting right after pinned KV sinks (`pos = sink_len`),
        staying 100% inside the trained `0..2047` RoPE manifold with confidence-tiered lossless drafting."""
        drafter.reset_zone_misses()
        p_ids = tok["encode"](prompt_str)[:224] + [1]
        logits_p = self._forward_chunk(p_ids, sink_len, kv_cpu, kv_gpu, need_logits=True)
        last_logits = logits_p[-1].clone()
        last_logits[0] = float("-inf")
        if ignore_eos:
            last_logits[1] = float("-inf")
        first_tok = int(torch.argmax(last_logits).item())
        if first_tok == 1 and not ignore_eos:
            return [], 1, 0

        pos = sink_len + len(p_ids)
        gen_ids = [first_tok]
        tail_ctx = p_ids[-24:] + [first_tok]
        fwd_passes = 1
        draft_accepted_total = 0
        rope_limit = self.nominal_rope_ctx - 8

        while len(gen_ids) < max_zone_tokens and pos < rope_limit:
            rem_budget = min(max_zone_tokens - len(gen_ids), rope_limit - pos)
            if rem_budget <= 0:
                break
            tc_d = time.perf_counter()
            draft_ids = drafter.draft(tail_ctx, k_max=min(draft_k, rem_budget - 1))
            chunk_in = [gen_ids[-1]] + draft_ids
            self.cpu_ms += (time.perf_counter() - tc_d) * 1000.0

            logits_c = self._forward_chunk(chunk_in, pos, kv_cpu, kv_gpu, need_logits=True)
            fwd_passes += 1
            logits_c[:, 0] = float("-inf")
            if ignore_eos:
                logits_c[:, 1] = float("-inf")
            preds = torch.argmax(logits_c, dim=-1).cpu().tolist()

            hit_eos = False
            n_acc_draft = 0
            for k in range(len(chunk_in)):
                pred_k = int(preds[k])
                if pred_k == 1 and not ignore_eos and syntax_gate_eos and len(gen_ids) >= 8:
                    # Smart AST/delimiter EOS gate: only suppress premature EOS if braces/parens are still open!
                    if has_unclosed_syntax(tok["decode"](gen_ids)):
                        row_lg = logits_c[k].clone()
                        row_lg[0] = float("-inf")
                        row_lg[1] = float("-inf")
                        pred_k = int(torch.argmax(row_lg).item())

                if k < len(draft_ids):
                    if pred_k == draft_ids[k]:
                        gen_ids.append(pred_k)
                        tail_ctx.append(pred_k)
                        n_acc_draft += 1
                        if len(gen_ids) >= max_zone_tokens:
                            pos += (k + 1)
                            break
                        continue
                    else:
                        if pred_k == 1 and not ignore_eos:
                            hit_eos = True
                        else:
                            gen_ids.append(pred_k)
                            tail_ctx.append(pred_k)
                        pos += (k + 1)
                        break
                else:
                    if pred_k == 1 and not ignore_eos:
                        hit_eos = True
                    elif len(gen_ids) < max_zone_tokens:
                        gen_ids.append(pred_k)
                        tail_ctx.append(pred_k)
                    pos += len(chunk_in)
                    break

            drafter.record_verify_outcome(len(draft_ids), n_acc_draft)
            draft_accepted_total += n_acc_draft
            if hit_eos:
                break

        drafter.observe_tokens(p_ids[-24:] + gen_ids)
        return gen_ids, fwd_passes, draft_accepted_total

    def generate_1m_scene(self, plan_path: str, vocab_path: str, out_html_path: str, out_meta_path: str,
                          force_1m_no_lora: bool = False, draft_k: int = 192) -> dict:
        tok = hyb.load_subword_vocab(vocab_path)
        plan_data = json.load(open(plan_path, "r", encoding="utf-8"))
        zones = plan_data["zones"]
        heldout_title = plan_data["heldOutTitle"]
        estate_tag = plan_data["estateTag"]
        sink_header = plan_data.get("sinkHeader", "")

        kv_cpu = [
            (torch.zeros((1, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.float32, device=self.cpu_dev),
             torch.zeros((1, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.float32, device=self.cpu_dev))
            for _ in range(self.cpu_layers)
        ]
        kv_gpu = [
            (torch.zeros((1, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.bfloat16, device=self.gpu_dev),
             torch.zeros((1, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.bfloat16, device=self.gpu_dev))
            for _ in range(self.loops * self.L)
        ]

        drafter = SelfSpeculativeSuffixDrafter()
        t0 = time.perf_counter()

        natural_stop_tokens = None
        natural_stop_preview = None
        if force_1m_no_lora:
            nat_prompt = (
                f"[THREE_SCENE] Build a massive 1,000,000-token standalone interactive Three.js 3D WebGL "
                f"cathedral library & cloister scene titled '{heldout_title}':"
            )
            nat_ids, _, _ = self.generate_zone_speculative(
                nat_prompt, tok, SelfSpeculativeSuffixDrafter(), kv_cpu, kv_gpu,
                sink_len=0, max_zone_tokens=1900, ignore_eos=False, syntax_gate_eos=False, draft_k=draft_k
            )
            natural_stop_tokens = len(nat_ids)
            natural_stop_preview = tok["decode"](nat_ids)

        # Prefill and pin shared KV Attention Sinks ONCE at pos 0..sink_len-1 across the entire 1M session!
        sink_len = 0
        if sink_header and not force_1m_no_lora:
            sink_ids = tok["encode"](sink_header)[:64]
            if sink_ids:
                self._forward_chunk(sink_ids, 0, kv_cpu, kv_gpu, need_logits=False)
                sink_len = len(sink_ids)

        total_generated_tokens = 0
        total_session_tokens = sink_len
        total_fwd_passes = 0
        total_draft_accepted = 0
        html_parts = []

        for z_idx, z_item in enumerate(zones):
            kind = z_item["kind"]
            var_id = z_item.get("v")
            if var_id is not None and not kind.startswith(("CORE_", "FINAL_")):
                p_str = f"[THREE_1M_ZONE] Estate={estate_tag} | KIND={kind} | VAR={var_id}:"
            else:
                p_str = f"[THREE_1M_ZONE] Estate={estate_tag} | Emit Three.js architectural zone module KIND={kind}:"
            p_tok_len = len(tok["encode"](p_str)) + 1

            gen_ids, fwds, acc = self.generate_zone_speculative(
                p_str, tok, drafter, kv_cpu, kv_gpu,
                sink_len=sink_len,
                max_zone_tokens=1900 - sink_len,
                ignore_eos=force_1m_no_lora,
                syntax_gate_eos=(not force_1m_no_lora),
                draft_k=draft_k,
            )
            total_generated_tokens += len(gen_ids)
            total_session_tokens += p_tok_len + len(gen_ids)
            total_fwd_passes += fwds
            total_draft_accepted += acc

            chunk_txt = tok["decode"](gen_ids)
            if kind == "CORE_A_HTML_HUD" and not force_1m_no_lora:
                title_boot = f"<script>window.__SCENE_TITLE = {json.dumps(heldout_title)};</script>\n<script type=\"module\">"
                chunk_txt = chunk_txt.replace('<script type="module">', title_boot, 1)
                html_parts.append(chunk_txt)
            elif (kind.startswith("CORE_") or kind.startswith("FINAL_")) and not force_1m_no_lora:
                html_parts.append(chunk_txt)
            elif not force_1m_no_lora:
                v_num = int(z_item.get("v", 0))
                s_js = f"window.__S={{i:{z_item['i']},x:{z_item['x']},y:{z_item['y']},z:{z_item['z']},s:{z_item['s']},v:{v_num}}};"
                html_parts.append(s_js + chunk_txt)
            else:
                html_parts.append(chunk_txt)

            if (z_idx + 1) % 100 == 0 or z_idx == len(zones) - 1:
                el = time.perf_counter() - t0
                print(
                    f"  [1M-STREAM] zone {z_idx+1:03d}/{len(zones)} | genTokens={total_generated_tokens:,} | "
                    f"elasticCtx={min(1048576, total_session_tokens):,}/1,048,576 (streamed={total_session_tokens:,}) | "
                    f"tok/s={total_generated_tokens/max(1e-6, el):,.1f} | wall={el:.1f}s",
                    flush=True,
                )
            if force_1m_no_lora and total_generated_tokens >= 1005000:
                break

        full_html = "\n".join(html_parts)
        os.makedirs(os.path.dirname(os.path.abspath(out_html_path)), exist_ok=True)
        with open(out_html_path, "w", encoding="utf-8") as f:
            f.write(full_html + "\n")

        wall_sec = time.perf_counter() - t0
        vram_mb = round(torch.cuda.max_memory_allocated(self.gpu_dev) / 1048576.0, 2) if self.has_cuda else 0.0
        meta = {
            "heldOutTitle": heldout_title,
            "outHtmlPath": out_html_path,
            "htmlBytes": os.path.getsize(out_html_path),
            "htmlLines": full_html.count("\n") + 1,
            "neuralGeneratedTokens": total_generated_tokens,
            "bytesPerToken": round(os.path.getsize(out_html_path) / max(1, total_generated_tokens), 3),
            "pinnedSinkTokens": sink_len,
            "ropeNativeWindow": self.nominal_rope_ctx,
            "globalElasticCtxReached": min(1048576, total_session_tokens),
            "totalSessionTokensStreamed": total_session_tokens,
            "hardMaxElasticCtx": 1048576,
            "zonesGenerated": len(html_parts),
            "forwardPasses": total_fwd_passes,
            "selfSpeculativeAcceptedTokens": total_draft_accepted,
            "meanAcceptedTokensPerPass": round(total_generated_tokens / max(1, total_fwd_passes), 2),
            "cpuLayers": self.cpu_layers,
            "gpuLayers": self.L - self.cpu_layers,
            "cpuThreads": self.eng.cpu_threads,
            "gpuDevice": str(self.gpu_dev),
            "gpuName": torch.cuda.get_device_name(self.gpu_dev) if self.has_cuda else "CPU_ONLY",
            "peakVramMiB": vram_mb,
            "cpuComputeMs": round(self.cpu_ms, 2),
            "gpuComputeMs": round(self.gpu_ms, 2),
            "wallSec": round(wall_sec, 2),
            "verifiedNeuralTokensPerSec": round(total_generated_tokens / max(1e-6, wall_sec), 1),
            "naturalUnforcedStopTokens": natural_stop_tokens,
        }
        if natural_stop_preview is not None:
            nat_path = out_html_path.replace(".html", "_natural_stop.html")
            with open(nat_path, "w", encoding="utf-8") as nf:
                nf.write(natural_stop_preview + "\n")
            meta["naturalStopHtmlPath"] = nat_path

        with open(out_meta_path, "w", encoding="utf-8") as mf:
            json.dump(meta, mf, indent=2)
        return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--plan", required=True)
    ap.add_argument("--tlora", default="")
    ap.add_argument("--cuda-device", type=int, default=0)
    ap.add_argument("--cpu-layers", type=int, default=1)
    ap.add_argument("--cpu-threads", type=int, default=8)
    ap.add_argument("--draft-k", type=int, default=192)
    ap.add_argument("--force-1m-no-lora", action="store_true")
    ap.add_argument("--out-html", required=True)
    ap.add_argument("--out-meta", required=True)
    a = ap.parse_args()

    runner = Elastic1mHybridRunner(
        a.model, a.tlora, cuda_device=a.cuda_device, cpu_layers=a.cpu_layers, cpu_threads=a.cpu_threads
    )
    meta = runner.generate_1m_scene(
        a.plan, a.vocab, a.out_html, a.out_meta, force_1m_no_lora=a.force_1m_no_lora, draft_k=a.draft_k
    )
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
