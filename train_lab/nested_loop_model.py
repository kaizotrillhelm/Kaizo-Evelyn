"""nested_loop_model.py
3-in-1 Elastic Nested-Loop & Mixture-of-Loops Transformer (MoLT):
  - "standard": Prelude -> Shared Recurrent Core (1/sqrt(l+1) DeepLoop or Banach) -> Coda
  - "molt_r":   MoLT-R (retains residual stream + MoLA cross-loop KV memory reuse)
  - "molt_kv":  MoLT-KV (restarts loops from initial prelude embeddings + reads current-loop local KV
                and strictly-earlier-position preceding-loop memory KV; supports loop-forced parallel training
                and MoL-Hybrid single-traversal decoding)
  - "u_molt":   U-Shaped MoLT (decouples KV memory construction on encoder core blocks from final readout,
                skipping redundant intermediate decoder/coda traversals)
"""
import math
import torch
import torch.nn as nn
import torch.nn.functional as F
from .bitnet_matryoshka import MatryoshkaBitNetBlock, RMSNormSliceable


VALID_LOOP_MODES = ("standard", "molt_r", "molt_kv", "u_molt")


class NestedLoopEvelynModel(nn.Module):
    def __init__(
        self,
        vocab_size: int = 4096,
        d_model: int = 512,
        ffn_dim: int = 1536,
        n_heads: int = 8,
        n_kv_heads: int = 2,
        n_prelude: int = 2,
        n_core: int = 4,
        n_coda: int = 2,
        banach_gamma=None,
        loop_mode: str = "standard",
        u_molt_mem_blocks: int | None = None,
    ):
        super().__init__()
        if loop_mode not in VALID_LOOP_MODES:
            raise ValueError(f"Invalid loop_mode={loop_mode!r}; expected one of {VALID_LOOP_MODES}")
        self.vocab_size = vocab_size
        self.d_model = d_model
        self.loop_mode = loop_mode
        self.u_molt_mem_blocks = (
            max(1, min(n_core, int(u_molt_mem_blocks)))
            if u_molt_mem_blocks is not None
            else max(1, (n_core + 1) // 2)
        )
        self.banach_gamma = float(banach_gamma) if banach_gamma is not None else None
        self.last_banach_loss = None
        self.last_skipped_block_runs = 0

        self.embed = nn.Embedding(vocab_size, d_model)
        self.prelude = nn.ModuleList(
            [MatryoshkaBitNetBlock(d_model, ffn_dim, n_heads, n_kv_heads) for _ in range(n_prelude)]
        )
        self.core_loop = nn.ModuleList(
            [MatryoshkaBitNetBlock(d_model, ffn_dim, n_heads, n_kv_heads) for _ in range(n_core)]
        )
        self.coda = nn.ModuleList(
            [MatryoshkaBitNetBlock(d_model, ffn_dim, n_heads, n_kv_heads) for _ in range(n_coda)]
        )
        self.final_norm = RMSNormSliceable(d_model)
        self.lm_head = nn.Linear(d_model, vocab_size, bias=False)
        self.lm_head.weight = self.embed.weight

    def _loop_scale(self, loop_idx: int) -> float:
        if self.banach_gamma is not None:
            return self.banach_gamma ** loop_idx
        return 1.0 / math.sqrt(loop_idx + 1.0)

    def forward(
        self,
        input_ids: torch.Tensor,
        width_mult: float = 1.0,
        core_loops: int = 2,
        attn_mask=None,
        loop_mode: str | None = None,
    ) -> torch.Tensor:
        mode = loop_mode or self.loop_mode
        if mode not in VALID_LOOP_MODES:
            raise ValueError(f"Invalid loop_mode={mode!r}")

        x = self.embed(input_ids)
        for blk in self.prelude:
            x = blk(x, width_mult=width_mult, attn_mask=attn_mask)
        act_d = x.size(-1)
        x_anchor = x

        states = [x]
        n_core = len(self.core_loop)
        layer_kv_bank = [[] for _ in range(n_core)]
        skipped_runs = 0

        for loop_idx in range(core_loops):
            loop_scale = self._loop_scale(loop_idx)
            is_final_loop = (loop_idx == core_loops - 1)

            # MoLT-KV restarts each loop from the clean prelude anchor embedding (eliminating residual drift/dependency)
            if mode == "molt_kv" and loop_idx > 0:
                h = x_anchor
            else:
                h = x

            # U-MoLT runs only memory-construction blocks on intermediate loops, skipping unused readout blocks
            active_blocks = (
                self.u_molt_mem_blocks
                if (mode == "u_molt" and not is_final_loop)
                else n_core
            )
            skipped_runs += (n_core - active_blocks)

            for b_idx in range(active_blocks):
                blk = self.core_loop[b_idx]
                if mode == "standard":
                    h = blk(h, width_mult=width_mult, attn_mask=attn_mask)
                else:
                    past_kvs = layer_kv_bank[b_idx] if loop_idx > 0 else None
                    strict_prev = (mode == "molt_kv")
                    h, kv_pair = blk(
                        h,
                        width_mult=width_mult,
                        attn_mask=attn_mask,
                        past_loop_kvs=past_kvs,
                        molt_kv_strict_causal=strict_prev,
                        return_kv=True,
                    )
                    layer_kv_bank[b_idx].append(kv_pair)

            if mode == "molt_kv":
                # MoLT-KV reads preceding loops strictly through KV memory, so final loop output directly feeds readout
                x = h
            elif mode == "u_molt" and not is_final_loop:
                # U-MoLT memory-construction passes update anchor lightly on memory blocks while saving readout for final pass
                x = x + loop_scale * (h - x)
            else:
                x = x + loop_scale * (h - x)
            states.append(x)

        self.last_skipped_block_runs = skipped_runs

        if self.banach_gamma is not None and core_loops >= 2:
            gm2 = self.banach_gamma * self.banach_gamma
            penalties = []
            for p in range(1, core_loops):
                d_cur = (states[p + 1] - states[p]).float().pow(2).sum(dim=-1)
                d_prev = (states[p] - states[p - 1]).float().pow(2).sum(dim=-1)
                u = F.relu((d_cur / (d_prev + 1e-4)) - gm2)
                penalties.append(0.5 * u.pow(2).mean())
            self.last_banach_loss = torch.stack(penalties).mean()
        else:
            self.last_banach_loss = None

        for blk in self.coda:
            x = blk(x, width_mult=width_mult, attn_mask=attn_mask)
        x = self.final_norm(x, act_d)
        return F.linear(x, self.lm_head.weight[:, :act_d])

    def forward_loop_forced_molt_kv(
        self,
        input_ids: torch.Tensor,
        teacher_mem_kvs=None,
        width_mult: float = 1.0,
    ):
        """Single-traversal Loop-Forced MoLT-KV / MoL-Hybrid pass.

        When teacher_mem_kvs (pass-0 KV memory) is supplied (or built in one detached/cached sweep),
        prediction readout executes in ONE single core traversal with non-looped 1-pass latency.
        """
        x0 = self.embed(input_ids)
        for blk in self.prelude:
            x0 = blk(x0, width_mult=width_mult)
        act_d = x0.size(-1)
        n_core = len(self.core_loop)

        if teacher_mem_kvs is None:
            teacher_mem_kvs = []
            h_mem = x0
            for b_idx in range(n_core):
                h_mem, kv0 = self.core_loop[b_idx](h_mem, width_mult=width_mult, return_kv=True)
                teacher_mem_kvs.append([kv0])

        h = x0
        built_kvs = []
        for b_idx in range(n_core):
            h, kv_cur = self.core_loop[b_idx](
                h,
                width_mult=width_mult,
                past_loop_kvs=teacher_mem_kvs[b_idx],
                molt_kv_strict_causal=True,
                return_kv=True,
            )
            built_kvs.append(kv_cur)

        for blk in self.coda:
            h = blk(h, width_mult=width_mult)
        h = self.final_norm(h, act_d)
        logits = F.linear(h, self.lm_head.weight[:, :act_d])
        return logits, built_kvs
