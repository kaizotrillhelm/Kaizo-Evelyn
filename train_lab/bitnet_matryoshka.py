"""bitnet_matryoshka.py
Elastic Matryoshka 1.58-Bit Ternary Transformer (1.0x Full + 0.5x Micro Nested Width Slicing)
with Mixture-of-Loops Attention (MoLA) cross-loop KV memory reuse (hustvl/MoLT).
"""
import math
import torch
import torch.nn as nn
import torch.nn.functional as F


class RMSNormSliceable(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-5):
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor, active_dim: int) -> torch.Tensor:
        x_slice = x[..., :active_dim]
        rms = torch.rsqrt(x_slice.float().pow(2).mean(-1, keepdim=True) + self.eps).to(x.dtype)
        return x_slice * rms * self.weight[:active_dim]


def ste_ternary_weight(w: torch.Tensor) -> torch.Tensor:
    scale = w.abs().mean().clamp(min=1e-5)
    w_ternary = (w / scale).round().clamp(-1.0, 1.0) * scale
    return w + (w_ternary - w).detach()


def ste_int8_activation(x: torch.Tensor) -> torch.Tensor:
    scale = (127.0 / x.abs().amax(dim=-1, keepdim=True).clamp(min=1e-5))
    x_q = (x * scale).round().clamp(-128.0, 127.0) / scale
    return x + (x_q - x).detach()


class TernaryLinearMatryoshka(nn.Module):
    def __init__(self, in_features: int, out_features: int):
        super().__init__()
        self.in_features = in_features
        self.out_features = out_features
        self.weight = nn.Parameter(torch.randn(out_features, in_features) / math.sqrt(in_features))

    def forward(self, x: torch.Tensor, active_in: int, active_out: int) -> torch.Tensor:
        w_sub = self.weight[:active_out, :active_in]
        return F.linear(ste_int8_activation(x[..., :active_in]), ste_ternary_weight(w_sub))


def _strict_preceding_pos_sdpa(q: torch.Tensor, k_mem: torch.Tensor, v_mem: torch.Tensor) -> torch.Tensor:
    """MoLT-KV strictly-earlier-position attention (j < i, eliminating same-position cross-loop dependency).

    At token position i = 0 there are zero preceding positions j < 0, so row 0 outputs exact zeros
    (avoiding all-masked softmax NaNs), while rows i = 1..T-1 attend causally to k_mem[:, :, 0..i-1, :].
    """
    B, H, T, HD = q.shape
    out = torch.zeros_like(q)
    if T <= 1:
        return out
    q_tail = q[:, :, 1:, :]          # [B, H, T-1, HD] (queries at positions 1..T-1)
    k_prev = k_mem[:, :, :-1, :]     # [B, H, T-1, HD] (keys at positions 0..T-2)
    v_prev = v_mem[:, :, :-1, :]     # [B, H, T-1, HD]
    # Standard causal mask on (T-1)x(T-1) makes query (i=1+r) attend to keys 0..r == positions 0..i-1!
    out[:, :, 1:, :] = F.scaled_dot_product_attention(q_tail, k_prev, v_prev, is_causal=True)
    return out


class MatryoshkaBitNetBlock(nn.Module):
    def __init__(self, d_model: int, ffn_dim: int, n_heads: int, n_kv_heads: int):
        super().__init__()
        self.d_model = d_model
        self.ffn_dim = ffn_dim
        self.n_heads = n_heads
        self.n_kv_heads = n_kv_heads
        self.head_dim = d_model // n_heads
        self.kv_group = n_heads // n_kv_heads

        self.attn_norm = RMSNormSliceable(d_model)
        self.q_proj = TernaryLinearMatryoshka(d_model, d_model)
        self.k_proj = TernaryLinearMatryoshka(d_model, n_kv_heads * self.head_dim)
        self.v_proj = TernaryLinearMatryoshka(d_model, n_kv_heads * self.head_dim)
        self.o_proj = TernaryLinearMatryoshka(d_model, d_model)

        # MoLA (Mixture-of-Loops Attention): per-head learnable gate blending local KV and cross-loop memory KV
        self.mola_gate = nn.Parameter(torch.zeros(n_heads))

        self.ffn_norm = RMSNormSliceable(d_model)
        self.gate_proj = TernaryLinearMatryoshka(d_model, ffn_dim)
        self.up_proj = TernaryLinearMatryoshka(d_model, ffn_dim)
        self.down_proj = TernaryLinearMatryoshka(ffn_dim, d_model)

    def forward(
        self,
        x: torch.Tensor,
        width_mult: float = 1.0,
        attn_mask=None,
        past_loop_kvs=None,
        molt_kv_strict_causal: bool = False,
        return_kv: bool = False,
    ):
        B, T, _ = x.shape
        act_kv_heads = max(1, int(round(self.n_kv_heads * width_mult)))
        act_q_heads = act_kv_heads * self.kv_group
        act_d = act_q_heads * self.head_dim
        act_kv_dim = act_kv_heads * self.head_dim
        act_ffn = max(self.head_dim, int(round(self.ffn_dim * width_mult)))

        h = self.attn_norm(x, act_d)
        q = self.q_proj(h, act_d, act_d).view(B, T, act_q_heads, self.head_dim).transpose(1, 2)
        k_raw = self.k_proj(h, act_d, act_kv_dim).view(B, T, act_kv_heads, self.head_dim).transpose(1, 2)
        v_raw = self.v_proj(h, act_d, act_kv_dim).view(B, T, act_kv_heads, self.head_dim).transpose(1, 2)

        if self.kv_group > 1:
            k = k_raw.repeat_interleave(self.kv_group, dim=1)
            v = v_raw.repeat_interleave(self.kv_group, dim=1)
        else:
            k, v = k_raw, v_raw

        if attn_mask is not None:
            attn_local = F.scaled_dot_product_attention(q, k, v, attn_mask=attn_mask, is_causal=False)
        else:
            attn_local = F.scaled_dot_product_attention(q, k, v, is_causal=True)

        # MoLA cross-loop KV memory reuse when preceding loop KVs are provided
        if past_loop_kvs:
            mem_acc = torch.zeros_like(attn_local)
            valid_mem = 0
            for k_prev_raw, v_prev_raw in past_loop_kvs:
                k_m = k_prev_raw[:, :act_kv_heads, :, :]
                v_m = v_prev_raw[:, :act_kv_heads, :, :]
                if self.kv_group > 1:
                    k_m = k_m.repeat_interleave(self.kv_group, dim=1)
                    v_m = v_m.repeat_interleave(self.kv_group, dim=1)
                if molt_kv_strict_causal:
                    mem_out = _strict_preceding_pos_sdpa(q, k_m, v_m)
                elif attn_mask is not None:
                    mem_out = F.scaled_dot_product_attention(q, k_m, v_m, attn_mask=attn_mask, is_causal=False)
                else:
                    mem_out = F.scaled_dot_product_attention(q, k_m, v_m, is_causal=True)
                mem_acc = mem_acc + mem_out
                valid_mem += 1
            if valid_mem > 0:
                mem_mean = mem_acc / float(valid_mem)
                gate = torch.sigmoid(self.mola_gate[:act_q_heads]).view(1, act_q_heads, 1, 1).to(attn_local.dtype)
                if molt_kv_strict_causal and T > 0:
                    # Position 0 has no preceding-position memory; keep 100% local attention at t=0
                    pos_mask = torch.ones((1, 1, T, 1), device=attn_local.device, dtype=attn_local.dtype)
                    pos_mask[:, :, 0, :] = 0.0
                    eff_gate = gate * pos_mask
                    attn_out = (1.0 - eff_gate) * attn_local + eff_gate * mem_mean
                else:
                    attn_out = (1.0 - gate) * attn_local + gate * mem_mean
            else:
                attn_out = attn_local
        else:
            attn_out = attn_local

        attn_out = attn_out.transpose(1, 2).contiguous().view(B, T, act_d)
        x_res = x[..., :act_d] + self.o_proj(attn_out, act_d, act_d)

        h2 = self.ffn_norm(x_res, act_d)
        gated = F.silu(self.gate_proj(h2, act_d, act_ffn)) * self.up_proj(h2, act_d, act_ffn)
        out = x_res + self.down_proj(gated, act_ffn, act_d)

        if return_kv:
            return out, (k_raw, v_raw)
        return out
