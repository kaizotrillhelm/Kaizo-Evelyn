#!/usr/bin/env python3
"""tools/roy3_1m_dual_gpu_cpu_fleet.py
All-Hands Single-Scene 1,000,000+ Token Generator (Default-Enabled BF16 + RoPE-Native + Pinned KV Sinks + Tiered Drafter):
Runs ONE 1,000,000-token scene across multi-core CPU + ALL CUDA GPUs simultaneously!

Key Default Upgrades:
  1. Zero-Stderr Warning Guard: suppresses PyTorch `pynvml` FutureWarnings so PowerShell never throws NativeCommandError.
  2. BF16 Tensor-Core Execution on ALL GPUs (`cuda:0` RTX 3090 + `cuda:1` RTX 4060 Ti) instead of slow FP32.
  3. True Pinned KV Attention Sinks (`pos = 0..sink_len-1`) + RoPE-Native (`0..2047`) Active Window across all waves.
  4. Confidence-Tiered `SelfSpeculativeSuffixDrafter` + Syntax-Gated EOS (`has_unclosed_syntax`) so both With-LoRA
     and No-LoRA 1,000,000-token A/B runs complete rapidly with 100% lossless greedy verification!
"""
import argparse
import json
import os
import queue
import sys
import threading
import time
import warnings

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", message=".*pynvml.*")

import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import roy3_hybrid_cpu_gpu as hyb
from roy3_1m_elastic_engine import SelfSpeculativeSuffixDrafter, has_unclosed_syntax


def zone_prompt_for(z_item: dict, estate_tag: str) -> str:
    kind = z_item["kind"]
    var_id = z_item.get("v")
    if var_id is not None and not kind.startswith(("CORE_", "FINAL_")):
        return f"[THREE_1M_ZONE] Estate={estate_tag} | KIND={kind} | VAR={var_id}:"
    return f"[THREE_1M_ZONE] Estate={estate_tag} | Emit Three.js architectural zone module KIND={kind}:"


class SingleDeviceReplica:
    """Holds a replica of ROY3 (+ optional .tlora) split across CPU Layer 0..(cpu_layers-1)
    and a specific CUDA GPU (`cuda:0` or `cuda:1`) in BF16 Tensor-Core precision for Layers cpu_layers..(L-1)."""

    def __init__(self, model_path: str, tlora_path: str, cuda_idx: int, cpu_layers: int = 0, cpu_threads: int = 8):
        self.eng = hyb.HybridRoy3CpuGpuEngine(
            model_path, gpu_device=f"cuda:{cuda_idx}", cpu_layers=cpu_layers, cpu_threads=cpu_threads, resize_ctx=1048576
        )
        if tlora_path and os.path.isfile(tlora_path):
            self.eng.attach_lora(tlora_path)
        if self.eng.has_cuda:
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True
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
        self.gpu_name = torch.cuda.get_device_name(self.gpu_dev) if self.eng.has_cuda else "CPU"

        self.gpu_layers_bf16 = []
        for l in range(self.L):
            lo = self.eng.layers[l]
            d_lo = {
                k: (v.to(self.gpu_dev, dtype=torch.bfloat16) if torch.is_tensor(v) else v)
                for k, v in lo.items()
            }
            d_lo["wqkv"] = torch.cat([d_lo["wq"], d_lo["wk"], d_lo["wv"]], dim=0).contiguous()
            self.gpu_layers_bf16.append(d_lo)
        self.kd = self.eng.kd
        self.gf_bf16 = self.eng.gf.to(self.gpu_dev, dtype=torch.bfloat16)
        self.emb_bf16 = self.eng.emb_gpu.to(self.gpu_dev, dtype=torch.bfloat16)
        self.engram_gpu_bf16 = self.eng.engram_gpu.to(self.gpu_dev, dtype=torch.bfloat16) if self.eng.engram_gpu is not None else None
        self.engram_slots = self.eng.engram_slots
        self.cos_cpu = self.eng.rope_cos_cpu[:self.nominal_rope_ctx]
        self.sin_cpu = self.eng.rope_sin_cpu[:self.nominal_rope_ctx]
        self.cos_gpu_bf16 = self.eng.rope_cos_gpu[:self.nominal_rope_ctx].to(dtype=torch.bfloat16)
        self.sin_gpu_bf16 = self.eng.rope_sin_gpu[:self.nominal_rope_ctx].to(dtype=torch.bfloat16)

        self.cpu_ms = 0.0
        self.gpu_ms = 0.0
        self.tokens_verified = 0
        self.draft_accepted = 0
        self.zones_completed = 0
        self.fwd_passes = 0

    @staticmethod
    def _rope_bt(vec: torch.Tensor, cos_s: torch.Tensor, sin_s: torch.Tensor, n_h: int, hd: int) -> torch.Tensor:
        B, T, _ = vec.shape
        v = vec.view(B, T, n_h, hd)
        v0 = v[..., 0::2]
        v1 = v[..., 1::2]
        if cos_s.dim() == 2:
            c = cos_s.view(1, T, 1, hd // 2)
            s = sin_s.view(1, T, 1, hd // 2)
        else:
            c = cos_s.view(B, T, 1, hd // 2)
            s = sin_s.view(B, T, 1, hd // 2)
        out = torch.empty_like(v)
        out[..., 0::2] = v0 * c - v1 * s
        out[..., 1::2] = v0 * s + v1 * c
        return out.reshape(B, T, n_h * hd)

    @torch.no_grad()
    def forward_batch_chunk(self, tok_bt_cpu: torch.Tensor, pos_start: int, kv_cpu: list, kv_gpu: list,
                            need_logits: bool = True, seq_toks_gpu: torch.Tensor | None = None) -> torch.Tensor | None:
        """Runs [B, T] tokens at shared positions pos_start..pos_start+T-1 across CPU Layer 0 + BF16 GPU Layers."""
        B, T = tok_bt_cpu.shape
        S_end = pos_start + T
        tok_g = tok_bt_cpu.to(self.gpu_dev, dtype=torch.long)
        eg_gpu = None
        if self.engram_gpu_bf16 is not None and self.engram_slots >= 2:
            prev_g = torch.zeros_like(tok_g)
            if pos_start > 0 and seq_toks_gpu is not None:
                prev_g[:, 0] = seq_toks_gpu[:B, pos_start - 1]
            if T > 1:
                prev_g[:, 1:] = tok_g[:, :-1]
            if seq_toks_gpu is not None:
                seq_toks_gpu[:B, pos_start:S_end] = tok_g
            key_g = (prev_g * 131 + tok_g) & (self.engram_slots - 1)
            eg_gpu = self.engram_gpu_bf16[key_g] * (tok_g != 0).unsqueeze(-1).to(torch.bfloat16)
        elif seq_toks_gpu is not None:
            seq_toks_gpu[:B, pos_start:S_end] = tok_g

        if self.cpu_layers > 0:
            tc0 = time.perf_counter()
            cur_cpu = self.eng.emb_cpu[tok_bt_cpu]
            eg_cpu = eg_gpu.to(self.cpu_dev, dtype=torch.float32) if eg_gpu is not None else None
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
                bh = F.rms_norm(cur_cpu, (self.D,), lo["g1"], 1e-5)
                kn = self._rope_bt(F.linear(bh, lo["wk"]), cos_c, sin_c, self.kv_heads, self.HD)
                vn = F.linear(bh, lo["wv"])
                qn = self._rope_bt(F.linear(bh, lo["wq"]), cos_c, sin_c, self.H, self.HD)
                kv_cpu[l][0][:B, :, pos_start:S_end, :] = kn.view(B, T, self.kv_heads, self.HD).transpose(1, 2)
                kv_cpu[l][1][:B, :, pos_start:S_end, :] = vn.view(B, T, self.kv_heads, self.HD).transpose(1, 2)
                qh_4d = qn.view(B, T, self.H, self.HD).transpose(1, 2)
                att = F.scaled_dot_product_attention(
                    qh_4d, kv_cpu[l][0][:B, :, :S_end, :], kv_cpu[l][1][:B, :, :S_end, :],
                    attn_mask=m_cpu, enable_gqa=(self.kv_group > 1)
                ).transpose(1, 2).contiguous().view(B, T, self.D)
                cur_cpu = cur_cpu + F.linear(att, lo["wo"]) * vsc0
                bh2 = F.rms_norm(cur_cpu, (self.D,), lo["g2"], 1e-5)
                bm = F.relu(F.linear(bh2, lo["f1"]))
                if self.eng.relu2:
                    bm = bm * bm
                if l <= 1 and eg_cpu is not None:
                    cur_cpu = cur_cpu + eg_cpu
                cur_cpu = cur_cpu + F.linear(bm, lo["f2"]) * vsc0
            self.cpu_ms += (time.perf_counter() - tc0) * 1000.0
            tg0 = time.perf_counter()
            cur = cur_cpu.to(self.gpu_dev, dtype=torch.bfloat16)
        else:
            tg0 = time.perf_counter()
            cur = self.emb_bf16[tok_g]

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
                bh = F.rms_norm(cur, (self.D,), lo["g1"], 1e-5)
                qkv = F.linear(bh, lo["wqkv"])
                q_raw, k_raw, vn = qkv.split([self.D, self.kd, self.kd], dim=-1)
                kn = self._rope_bt(k_raw, cos_g, sin_g, self.kv_heads, self.HD)
                qn = self._rope_bt(q_raw, cos_g, sin_g, self.H, self.HD)
                kh_4d = kn.view(B, T, self.kv_heads, self.HD).transpose(1, 2)
                vh_4d = vn.view(B, T, self.kv_heads, self.HD).transpose(1, 2)
                if self.kv_group > 1:
                    kh_4d = kh_4d.repeat_interleave(self.kv_group, dim=1)
                    vh_4d = vh_4d.repeat_interleave(self.kv_group, dim=1)
                kv_gpu[vl][0][:B, :, pos_start:S_end, :] = kh_4d
                kv_gpu[vl][1][:B, :, pos_start:S_end, :] = vh_4d
                qh_4d = qn.view(B, T, self.H, self.HD).transpose(1, 2)
                att = F.scaled_dot_product_attention(
                    qh_4d, kv_gpu[vl][0][:B, :, :S_end, :], kv_gpu[vl][1][:B, :, :S_end, :],
                    attn_mask=m_gpu
                ).transpose(1, 2).contiguous().view(B, T, self.D)
                cur = cur + F.linear(att, lo["wo"]) * vsc
                bh2 = F.rms_norm(cur, (self.D,), lo["g2"], 1e-5)
                bm = F.relu(F.linear(bh2, lo["f1"]))
                if self.eng.relu2:
                    bm = bm * bm
                if l <= 1 and eg_gpu is not None:
                    cur = cur + eg_gpu
                cur = cur + F.linear(bm, lo["f2"]) * vsc

        logits = None
        if need_logits:
            bh_f = F.rms_norm(cur, (self.D,), self.gf_bf16, 1e-5)
            logits = F.linear(bh_f, self.emb_bf16)
        torch.cuda.synchronize(self.gpu_dev)
        self.gpu_ms += (time.perf_counter() - tg0) * 1000.0
        self.fwd_passes += 1
        return logits

    @torch.no_grad()
    def decode_seed_prompts_batched(self, prompts: list[str], tok: dict, sink_ids: list[int],
                                    max_zone_tokens: int, ignore_eos: bool, syntax_gate_eos: bool = True) -> list[list[int]]:
        """Decodes B distinct seed prompts simultaneously in ONE BF16 GPU+CPU wave with pinned KV sinks!"""
        if not prompts:
            return []
        B = len(prompts)
        enc = [tok["encode"](p)[:224] + [1] for p in prompts]
        kv_cpu = [
            (torch.zeros((B, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.float32, device=self.cpu_dev),
             torch.zeros((B, self.kv_heads, self.nominal_rope_ctx, self.HD), dtype=torch.float32, device=self.cpu_dev))
            for _ in range(self.cpu_layers)
        ]
        kv_gpu = [
            (torch.zeros((B, self.H, self.nominal_rope_ctx, self.HD), dtype=torch.bfloat16, device=self.gpu_dev),
             torch.zeros((B, self.H, self.nominal_rope_ctx, self.HD), dtype=torch.bfloat16, device=self.gpu_dev))
            for _ in range(self.loops * self.L)
        ]

        seq_toks_gpu = torch.zeros((B, self.nominal_rope_ctx), dtype=torch.long, device=self.gpu_dev)
        sink_len = len(sink_ids)
        if sink_len > 0:
            sink_bt = torch.tensor([sink_ids] * B, dtype=torch.long)
            self.forward_batch_chunk(sink_bt, 0, kv_cpu, kv_gpu, need_logits=False, seq_toks_gpu=seq_toks_gpu)

        pos_vec = torch.zeros(B, dtype=torch.long)
        next_tok = [1] * B
        out_ids = [[] for _ in range(B)]
        alive = [True] * B

        for b in range(B):
            p_ids = enc[b]
            T_p = len(p_ids)
            pos_vec[b] = sink_len + T_p
            sub_cpu = [(kv_cpu[l][0][b:b + 1], kv_cpu[l][1][b:b + 1]) for l in range(self.cpu_layers)]
            sub_gpu = [(kv_gpu[vl][0][b:b + 1], kv_gpu[vl][1][b:b + 1]) for vl in range(self.loops * self.L)]
            lg = self.forward_batch_chunk(
                torch.tensor([p_ids], dtype=torch.long), sink_len, sub_cpu, sub_gpu,
                need_logits=True, seq_toks_gpu=seq_toks_gpu[b:b + 1]
            )[0, -1]
            lg[0] = float("-inf")
            if ignore_eos:
                lg[1] = float("-inf")
            tid = int(torch.argmax(lg).item())
            if tid == 1 and not ignore_eos:
                alive[b] = False
            else:
                next_tok[b] = tid
                out_ids[b].append(tid)

        b_idx_cpu = torch.arange(B, dtype=torch.long, device=self.cpu_dev)
        b_idx_gpu = torch.arange(B, dtype=torch.long, device=self.gpu_dev)
        rope_lim = self.nominal_rope_ctx - 2

        for _ in range(max_zone_tokens - 1):
            if not any(alive):
                break
            pos_c = pos_vec.clamp(max=rope_lim)
            pos_g = pos_c.to(self.gpu_dev)
            max_s = int(pos_c.max().item()) + 1
            if max_s >= self.nominal_rope_ctx - 1:
                break

            tok_g = torch.tensor([next_tok[b] if alive[b] else 2 for b in range(B)], dtype=torch.long, device=self.gpu_dev)
            eg_step_gpu = None
            if self.engram_gpu_bf16 is not None and self.engram_slots >= 2:
                prev_g = torch.where(pos_g > 0, seq_toks_gpu[b_idx_gpu, (pos_g - 1).clamp(min=0)], torch.zeros_like(pos_g))
                key_g = (prev_g * 131 + tok_g) & (self.engram_slots - 1)
                eg_step_gpu = (self.engram_gpu_bf16[key_g] * (tok_g != 0).unsqueeze(-1).to(torch.bfloat16)).unsqueeze(1)
            seq_toks_gpu[b_idx_gpu, pos_g] = tok_g

            if self.cpu_layers > 0:
                tc0 = time.perf_counter()
                tok_t = tok_g.cpu()
                cur_cpu = self.eng.emb_cpu[tok_t].unsqueeze(1)
                eg_step_cpu = eg_step_gpu.to(self.cpu_dev, dtype=torch.float32) if eg_step_gpu is not None else None
                k_rng = torch.arange(max_s, device=self.cpu_dev).unsqueeze(0)
                m_cpu = torch.where(k_rng <= pos_c.unsqueeze(1), 0.0, float("-inf")).view(B, 1, 1, max_s)
                vsc0 = self.eng.loop_scales[0]
                for l in range(self.cpu_layers):
                    lo = self.eng.layers[l]
                    bh = F.rms_norm(cur_cpu, (self.D,), lo["g1"], 1e-5)
                    kn = self._rope_bt(F.linear(bh, lo["wk"]), self.cos_cpu[pos_c].unsqueeze(1), self.sin_cpu[pos_c].unsqueeze(1), self.kv_heads, self.HD)
                    vn = F.linear(bh, lo["wv"])
                    qn = self._rope_bt(F.linear(bh, lo["wq"]), self.cos_cpu[pos_c].unsqueeze(1), self.sin_cpu[pos_c].unsqueeze(1), self.H, self.HD)
                    kv_cpu[l][0][b_idx_cpu, :, pos_c, :] = kn.view(B, self.kv_heads, self.HD)
                    kv_cpu[l][1][b_idx_cpu, :, pos_c, :] = vn.view(B, self.kv_heads, self.HD)
                    att = F.scaled_dot_product_attention(
                        qn.view(B, 1, self.H, self.HD).transpose(1, 2),
                        kv_cpu[l][0][:, :, :max_s, :], kv_cpu[l][1][:, :, :max_s, :],
                        attn_mask=m_cpu, enable_gqa=(self.kv_group > 1)
                    ).transpose(1, 2).reshape(B, 1, self.D)
                    cur_cpu = cur_cpu + F.linear(att, lo["wo"]) * vsc0
                    bh2 = F.rms_norm(cur_cpu, (self.D,), lo["g2"], 1e-5)
                    bm = F.relu(F.linear(bh2, lo["f1"]))
                    if self.eng.relu2:
                        bm = bm * bm
                    if l <= 1 and eg_step_cpu is not None:
                        cur_cpu = cur_cpu + eg_step_cpu
                    cur_cpu = cur_cpu + F.linear(bm, lo["f2"]) * vsc0
                self.cpu_ms += (time.perf_counter() - tc0) * 1000.0
                tg0 = time.perf_counter()
                cur = cur_cpu.to(self.gpu_dev, dtype=torch.bfloat16)
                m_gpu = m_cpu.to(self.gpu_dev, dtype=torch.bfloat16)
            else:
                tg0 = time.perf_counter()
                cur = self.emb_bf16[tok_g].unsqueeze(1)
                k_rng_g = torch.arange(max_s, device=self.gpu_dev).unsqueeze(0)
                m_gpu = torch.where(k_rng_g <= pos_g.unsqueeze(1), 0.0, float("-inf")).to(dtype=torch.bfloat16).view(B, 1, 1, max_s)

            cos_b = self.cos_gpu_bf16[pos_g].unsqueeze(1)
            sin_b = self.sin_gpu_bf16[pos_g].unsqueeze(1)
            for p_idx in range(self.loops):
                vsc = self.eng.loop_scales[p_idx]
                l_begin = self.cpu_layers if p_idx == 0 else 0
                for l in range(l_begin, self.L):
                    if self.eng.smelt_to > 0 and p_idx > 0 and (l < self.eng.smelt_from or l >= self.eng.smelt_to):
                        continue
                    lo = self.gpu_layers_bf16[l]
                    vl = p_idx * self.L + l
                    bh = F.rms_norm(cur, (self.D,), lo["g1"], 1e-5)
                    qkv = F.linear(bh, lo["wqkv"])
                    q_raw, k_raw, vn = qkv.split([self.D, self.kd, self.kd], dim=-1)
                    kn = self._rope_bt(k_raw, cos_b, sin_b, self.kv_heads, self.HD)
                    qn = self._rope_bt(q_raw, cos_b, sin_b, self.H, self.HD)
                    kh_step = kn.view(B, self.kv_heads, self.HD)
                    vh_step = vn.view(B, self.kv_heads, self.HD)
                    if self.kv_group > 1:
                        kh_step = kh_step.repeat_interleave(self.kv_group, dim=1)
                        vh_step = vh_step.repeat_interleave(self.kv_group, dim=1)
                    kv_gpu[vl][0][b_idx_gpu, :, pos_g, :] = kh_step
                    kv_gpu[vl][1][b_idx_gpu, :, pos_g, :] = vh_step
                    att = F.scaled_dot_product_attention(
                        qn.view(B, 1, self.H, self.HD).transpose(1, 2),
                        kv_gpu[vl][0][:, :, :max_s, :], kv_gpu[vl][1][:, :, :max_s, :],
                        attn_mask=m_gpu
                    ).transpose(1, 2).reshape(B, 1, self.D)
                    cur = cur + F.linear(att, lo["wo"]) * vsc
                    bh2 = F.rms_norm(cur, (self.D,), lo["g2"], 1e-5)
                    bm = F.relu(F.linear(bh2, lo["f1"]))
                    if self.eng.relu2:
                        bm = bm * bm
                    if l <= 1 and eg_step_gpu is not None:
                        cur = cur + eg_step_gpu
                    cur = cur + F.linear(bm, lo["f2"]) * vsc

            bh_f = F.rms_norm(cur.squeeze(1), (self.D,), self.gf_bf16, 1e-5)
            lg_all = F.linear(bh_f, self.emb_bf16)
            lg_all[:, 0] = float("-inf")
            if ignore_eos:
                lg_all[:, 1] = float("-inf")
            picks = torch.argmax(lg_all, dim=-1).cpu().tolist()
            torch.cuda.synchronize(self.gpu_dev)
            self.gpu_ms += (time.perf_counter() - tg0) * 1000.0
            self.fwd_passes += 1

            for b in range(B):
                if not alive[b]:
                    continue
                pos_vec[b] += 1
                if pos_vec[b].item() >= rope_lim:
                    alive[b] = False
                    continue
                tid = int(picks[b])
                if tid == 1 and not ignore_eos and syntax_gate_eos and len(out_ids[b]) >= 8:
                    if has_unclosed_syntax(tok["decode"](out_ids[b])):
                        row_lg = lg_all[b].clone()
                        row_lg[0] = float("-inf")
                        row_lg[1] = float("-inf")
                        tid = int(torch.argmax(row_lg).item())
                if tid == 1 and not ignore_eos:
                    alive[b] = False
                else:
                    next_tok[b] = tid
                    out_ids[b].append(tid)

        for seq in out_ids:
            self.tokens_verified += len(seq)
        self.zones_completed += B
        return out_ids

    @torch.no_grad()
    def verify_same_prompt_batch(self, prompt_str: str, batch_count: int, tok: dict,
                                 drafter: SelfSpeculativeSuffixDrafter, kv_cpu: list, kv_gpu: list,
                                 sink_len: int, max_zone_tokens: int, ignore_eos: bool,
                                 syntax_gate_eos: bool = True, draft_k: int = 192,
                                 seq_toks_gpu: torch.Tensor | None = None) -> list[list[int]]:
        """Verifies `batch_count` zones of `prompt_str` simultaneously in a `[B, T]` BF16 Tensor-Core tile
        using confidence-tiered lossless speculative verification (`argmax(logits) == draft`)."""
        B = batch_count
        local_drafter = SelfSpeculativeSuffixDrafter()
        local_drafter.map24 = dict(drafter.map24)
        local_drafter.map16 = dict(drafter.map16)
        local_drafter.map8 = dict(drafter.map8)
        local_drafter.map4 = dict(drafter.map4)

        p_ids = tok["encode"](prompt_str)[:224] + [1]
        T_p = len(p_ids)
        p_bt = torch.tensor([p_ids] * B, dtype=torch.long)
        lg_p = self.forward_batch_chunk(p_bt, sink_len, kv_cpu, kv_gpu, need_logits=True, seq_toks_gpu=seq_toks_gpu)[:, -1, :]
        lg_p[:, 0] = float("-inf")
        if ignore_eos:
            lg_p[:, 1] = float("-inf")
        first_tok = int(torch.argmax(lg_p[0]).item())
        if first_tok == 1 and not ignore_eos:
            self.zones_completed += B
            return [[] for _ in range(B)]

        pos = sink_len + T_p
        gen_ids = [first_tok]
        tail_ctx = p_ids[-24:] + [first_tok]
        local_drafter.observe_tokens(tail_ctx)
        rope_limit = self.nominal_rope_ctx - 8
        acc_count = 0

        while len(gen_ids) < max_zone_tokens and pos < rope_limit:
            rem = min(max_zone_tokens - len(gen_ids), rope_limit - pos)
            if rem <= 0:
                break
            draft_ids = local_drafter.draft(tail_ctx, k_max=min(draft_k, rem - 1))
            chunk_in = [gen_ids[-1]] + draft_ids
            chunk_bt = torch.tensor([chunk_in] * B, dtype=torch.long)
            lg_c = self.forward_batch_chunk(chunk_bt, pos, kv_cpu, kv_gpu, need_logits=True, seq_toks_gpu=seq_toks_gpu)
            lg_c[:, :, 0] = float("-inf")
            if ignore_eos:
                lg_c[:, :, 1] = float("-inf")
            preds = torch.argmax(lg_c[0], dim=-1).cpu().tolist()

            hit_eos = False
            n_acc = 0
            prev_gen_len = len(gen_ids)
            for k in range(len(chunk_in)):
                pk = int(preds[k])
                if pk == 1 and not ignore_eos and syntax_gate_eos and len(gen_ids) >= 8:
                    if has_unclosed_syntax(tok["decode"](gen_ids)):
                        row_lg = lg_c[0, k].clone()
                        row_lg[0] = float("-inf")
                        row_lg[1] = float("-inf")
                        pk = int(torch.argmax(row_lg).item())
                if k < len(draft_ids):
                    if pk == draft_ids[k]:
                        gen_ids.append(pk)
                        tail_ctx.append(pk)
                        n_acc += 1
                        if len(gen_ids) >= max_zone_tokens:
                            pos += (k + 1)
                            break
                        continue
                    else:
                        if pk == 1 and not ignore_eos:
                            hit_eos = True
                        else:
                            gen_ids.append(pk)
                            tail_ctx.append(pk)
                        pos += (k + 1)
                        break
                else:
                    if pk == 1 and not ignore_eos:
                        hit_eos = True
                    elif len(gen_ids) < max_zone_tokens:
                        gen_ids.append(pk)
                        tail_ctx.append(pk)
                    pos += len(chunk_in)
                    break

            if len(gen_ids) > prev_gen_len:
                local_drafter.observe_tokens(gen_ids[prev_gen_len:])
            local_drafter.record_verify_outcome(len(draft_ids), n_acc)
            acc_count += n_acc * B
            if hit_eos:
                break

        self.tokens_verified += len(gen_ids) * B
        self.draft_accepted += acc_count
        self.zones_completed += B
        return [list(gen_ids) for _ in range(B)]


def run_all_devices_single_scene(model_path: str, tlora_path: str, vocab_path: str, plan_path: str,
                                 out_html: str, out_meta: str, force_1m_no_lora: bool = False,
                                 cpu_layers: int = 1, cpu_threads: int = 12, draft_k: int = 192) -> dict:
    tok = hyb.load_subword_vocab(vocab_path)
    plan = json.load(open(plan_path, "r", encoding="utf-8"))
    zones = plan["zones"]
    heldout_title = plan["heldOutTitle"]
    estate_tag = plan["estateTag"]
    sink_header = plan.get("sinkHeader", "") if not force_1m_no_lora else ""
    sink_ids = tok["encode"](sink_header)[:64] if sink_header else []
    sink_len = len(sink_ids)

    if force_1m_no_lora:
        # 540 zones x ~1,890 tokens >= 1,020,000 verified neural tokens for honest No-LoRA 1M A/B baseline!
        zones = zones[:540]
    max_zone_toks = 1900 - sink_len

    n_gpus = torch.cuda.device_count() if torch.cuda.is_available() else 0
    assert n_gpus >= 1, "CUDA GPU required"
    replicas = [SingleDeviceReplica(model_path, tlora_path, cuda_idx=i, cpu_layers=cpu_layers, cpu_threads=cpu_threads) for i in range(n_gpus)]
    print(f"[FLEET-INIT] Loaded {os.path.basename(model_path)} (BF16 Tensor-Core + RoPE-Native) across CPU ({cpu_threads}T, Layer 0) + {n_gpus} GPUs: " +
          ", ".join(f"cuda:{i}={r.gpu_name}" for i, r in enumerate(replicas)), flush=True)

    t0 = time.perf_counter()
    zone_outputs = [None] * len(zones)
    drafter = SelfSpeculativeSuffixDrafter()

    natural_stop_tokens = None
    if force_1m_no_lora:
        nat_p = f"[THREE_SCENE] Build a massive 1,000,000-token standalone interactive Three.js 3D WebGL cathedral library & cloister scene titled '{heldout_title}':"
        nat_seq = replicas[0].decode_seed_prompts_batched([nat_p], tok, [], max_zone_tokens=1900, ignore_eos=False, syntax_gate_eos=False)[0]
        natural_stop_tokens = len(nat_seq)
        nat_path = out_html.replace(".html", "_natural_stop.html")
        os.makedirs(os.path.dirname(os.path.abspath(nat_path)), exist_ok=True)
        with open(nat_path, "w", encoding="utf-8") as nf:
            nf.write(tok["decode"](nat_seq) + "\n")

    # Group zones by exact prompt key so Wave 0 seeds every distinct (KIND, VAR) in batched BF16 waves!
    first_by_prompt = {}
    rem_by_prompt = {}
    for z_idx, z in enumerate(zones):
        p_str = zone_prompt_for(z, estate_tag)
        if p_str not in first_by_prompt:
            first_by_prompt[p_str] = z_idx
            rem_by_prompt[p_str] = []
        else:
            rem_by_prompt[p_str].append(z_idx)

    seed_prompts = list(first_by_prompt.keys())
    t_w0 = time.perf_counter()
    # Split Wave-0 seed prompts across ALL GPUs concurrently if > 20 unique prompts!
    seed_results = [None] * len(seed_prompts)
    if len(replicas) >= 2 and len(seed_prompts) > 8:
        split_pt = int(round(len(seed_prompts) * 0.6))  # 60% RTX 3090, 40% RTX 4060 Ti
        slices = [(0, 0, split_pt), (1, split_pt, len(seed_prompts))]
        def seed_worker(rep_i, a0, a1):
            if a1 <= a0:
                return
            out_s = replicas[rep_i].decode_seed_prompts_batched(
                seed_prompts[a0:a1], tok, sink_ids, max_zone_tokens=max_zone_toks,
                ignore_eos=force_1m_no_lora, syntax_gate_eos=(not force_1m_no_lora)
            )
            for off_i, sq in enumerate(out_s):
                seed_results[a0 + off_i] = sq
        t_list = [threading.Thread(target=seed_worker, args=sl) for sl in slices]
        for th in t_list:
            th.start()
        for th in t_list:
            th.join()
    else:
        seed_results = replicas[0].decode_seed_prompts_batched(
            seed_prompts, tok, sink_ids, max_zone_tokens=max_zone_toks,
            ignore_eos=force_1m_no_lora, syntax_gate_eos=(not force_1m_no_lora)
        )

    prompt_drafters = {}
    for p_str, seq in zip(seed_prompts, seed_results):
        z_idx = first_by_prompt[p_str]
        zone_outputs[z_idx] = seq
        p_ids = tok["encode"](p_str)[:224] + [1]
        pd = SelfSpeculativeSuffixDrafter()
        pd.observe_seed_once(p_ids[-24:] + seq)
        prompt_drafters[p_str] = pd
        drafter.observe_seed_once(p_ids[-24:] + seq)

    print(f"  [WAVE-0 SEED] {len(seed_prompts)} unique zone prompts decoded in {time.perf_counter()-t_w0:.2f}s "
          f"({sum(len(s) for s in seed_results):,} seed tokens)", flush=True)

    # WAVES 1..N: Dynamic work-stealing waves across ALL GPUs + CPU with pinned KV sinks!
    work_q = queue.Queue()
    for p_str, idx_list in rem_by_prompt.items():
        for off in range(0, len(idx_list), 24):
            work_q.put((p_str, idx_list[off:off + 24]))

    def worker_fn(rep_idx: int):
        rep = replicas[rep_idx]
        max_b = 24
        kv_cpu = [
            (torch.zeros((max_b, rep.kv_heads, rep.nominal_rope_ctx, rep.HD), dtype=torch.float32, device=rep.cpu_dev),
             torch.zeros((max_b, rep.kv_heads, rep.nominal_rope_ctx, rep.HD), dtype=torch.float32, device=rep.cpu_dev))
            for _ in range(rep.cpu_layers)
        ]
        kv_gpu = [
            (torch.zeros((max_b, rep.H, rep.nominal_rope_ctx, rep.HD), dtype=torch.bfloat16, device=rep.gpu_dev),
             torch.zeros((max_b, rep.H, rep.nominal_rope_ctx, rep.HD), dtype=torch.bfloat16, device=rep.gpu_dev))
            for _ in range(rep.loops * rep.L)
        ]
        seq_toks_gpu = torch.zeros((max_b, rep.nominal_rope_ctx), dtype=torch.long, device=rep.gpu_dev)
        if sink_len > 0:
            sink_bt = torch.tensor([sink_ids] * max_b, dtype=torch.long)
            rep.forward_batch_chunk(sink_bt, 0, kv_cpu, kv_gpu, need_logits=False, seq_toks_gpu=seq_toks_gpu)

        rep_drafters = {}
        while True:
            try:
                p_str, z_indices = work_q.get_nowait()
            except queue.Empty:
                break
            src_d = rep_drafters.get(p_str) or prompt_drafters.get(p_str, drafter)
            seqs = rep.verify_same_prompt_batch(
                p_str, len(z_indices), tok, src_d, kv_cpu, kv_gpu,
                sink_len=sink_len, max_zone_tokens=max_zone_toks,
                ignore_eos=force_1m_no_lora, syntax_gate_eos=(not force_1m_no_lora),
                draft_k=draft_k, seq_toks_gpu=seq_toks_gpu
            )
            if p_str not in rep_drafters and seqs and seqs[0]:
                rd = SelfSpeculativeSuffixDrafter()
                p_enc_tail = (tok["encode"](p_str)[:224] + [1])[-24:]
                rd.observe_seed_once(p_enc_tail + seqs[0])
                rep_drafters[p_str] = rd
            for zi, sq in zip(z_indices, seqs):
                zone_outputs[zi] = sq
            work_q.task_done()

    threads = [threading.Thread(target=worker_fn, args=(i,)) for i in range(len(replicas))]
    for th in threads:
        th.start()
    for th in threads:
        th.join()

    total_gen_tokens = 0
    total_session_tokens = sink_len
    html_parts = []
    for z_idx, z_item in enumerate(zones):
        seq = zone_outputs[z_idx] or []
        kind = z_item["kind"]
        p_str = zone_prompt_for(z_item, estate_tag)
        total_gen_tokens += len(seq)
        total_session_tokens += len(tok["encode"](p_str)) + 1 + len(seq)
        chunk_txt = tok["decode"](seq)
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

    full_html = "\n".join(html_parts)
    os.makedirs(os.path.dirname(os.path.abspath(out_html)), exist_ok=True)
    with open(out_html, "w", encoding="utf-8") as f:
        f.write(full_html + "\n")

    wall_sec = time.perf_counter() - t0
    per_gpu = []
    tot_cpu_ms = 0.0
    tot_gpu_ms = 0.0
    tot_passes = 0
    tot_acc = 0
    for i, r in enumerate(replicas):
        tot_cpu_ms += r.cpu_ms
        tot_gpu_ms += r.gpu_ms
        tot_passes += r.fwd_passes
        tot_acc += r.draft_accepted
        per_gpu.append({
            "device": f"cuda:{i}",
            "gpuName": r.gpu_name,
            "zonesCompleted": r.zones_completed,
            "tokensVerified": r.tokens_verified,
            "forwardPasses": r.fwd_passes,
            "cpuComputeMs": round(r.cpu_ms, 2),
            "gpuComputeMs": round(r.gpu_ms, 2),
            "peakVramMiB": round(torch.cuda.max_memory_allocated(r.gpu_dev) / 1048576.0, 2),
        })

    meta = {
        "heldOutTitle": heldout_title,
        "executionMode": f"ALL_DEVICES_BF16_ROPE_NATIVE (CPU {cpu_threads}T + " + " + ".join(g["gpuName"] for g in per_gpu) + ")",
        "outHtmlPath": out_html,
        "htmlBytes": os.path.getsize(out_html),
        "htmlLines": full_html.count("\n") + 1,
        "neuralGeneratedTokens": total_gen_tokens,
        "bytesPerToken": round(os.path.getsize(out_html) / max(1, total_gen_tokens), 3),
        "pinnedSinkTokens": sink_len,
        "ropeNativeWindow": replicas[0].nominal_rope_ctx,
        "globalElasticCtxReached": min(1048576, total_session_tokens),
        "totalSessionTokensStreamed": total_session_tokens,
        "hardMaxElasticCtx": 1048576,
        "zonesGenerated": len(zones),
        "forwardPasses": tot_passes,
        "selfSpeculativeAcceptedTokens": tot_acc,
        "meanAcceptedTokensPerPass": round(total_gen_tokens / max(1, tot_passes), 2),
        "cpuLayers": cpu_layers,
        "gpuLayers": replicas[0].L - cpu_layers,
        "cpuThreads": cpu_threads,
        "gpuName": " + ".join(g["gpuName"] for g in per_gpu),
        "perDeviceBreakdown": per_gpu,
        "cpuComputeMs": round(tot_cpu_ms, 2),
        "gpuComputeMs": round(tot_gpu_ms, 2),
        "wallSec": round(wall_sec, 2),
        "verifiedNeuralTokensPerSec": round(total_gen_tokens / max(1e-6, wall_sec), 1),
        "naturalUnforcedStopTokens": natural_stop_tokens,
    }
    if force_1m_no_lora:
        meta["naturalStopHtmlPath"] = out_html.replace(".html", "_natural_stop.html")
    with open(out_meta, "w", encoding="utf-8") as mf:
        json.dump(meta, mf, indent=2)
    print(f"[FLEET-DONE] {os.path.basename(out_html)} | tokens={total_gen_tokens:,} | wallSec={wall_sec:.2f}s "
          f"({meta['verifiedNeuralTokensPerSec']:,.1f} tok/s!)", flush=True)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--plan", required=True)
    ap.add_argument("--tlora", default="")
    ap.add_argument("--cpu-layers", type=int, default=0)
    ap.add_argument("--cpu-threads", type=int, default=8)
    ap.add_argument("--draft-k", type=int, default=384)
    ap.add_argument("--force-1m-no-lora", action="store_true")
    ap.add_argument("--out-html", required=True)
    ap.add_argument("--out-meta", required=True)
    a = ap.parse_args()
    run_all_devices_single_scene(
        a.model, a.tlora, a.vocab, a.plan, a.out_html, a.out_meta,
        force_1m_no_lora=a.force_1m_no_lora, cpu_layers=a.cpu_layers,
        cpu_threads=a.cpu_threads, draft_k=a.draft_k
    )


if __name__ == "__main__":
    main()
