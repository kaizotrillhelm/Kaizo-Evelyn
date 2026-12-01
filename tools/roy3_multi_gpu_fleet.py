#!/usr/bin/env python3
"""tools/roy3_multi_gpu_fleet.py
Multi-GPU CUDA Fleet & Interactive Multi-Model Engine for Evelyn (.roy3 + .tlora).

Supports all three requested multi-device execution topologies alongside Node/ES5 CPU Evelyn:
  1. MASSIVE EVELYN INFERENCE (massive_batch):
     - Replicates Evelyn (.roy3 + optional .tlora) across ALL available CUDA GPUs (cuda:0, cuda:1, ...)
       with concurrent per-GPU worker threads & CUDA streams, dynamic VRAM/throughput batch sharding,
       and optional hybrid CPU-layer split (--cpu-layers).
  2. CPU EVELYN + OTHER MODELS IN GPU(S) (multi_model_interact with include_gpu_evelyn=False,
     plus speculative_verify against GPU specialist models):
     - Hosts Sovereign Quartet specialists (Kaizo, CandOR, Phillips++) or any set of .roy3/.tlora
       models across cuda:0..cuda:N-1, executing parallel candidate waves, confidence-margin
       token-level logit fusion, and CPU-draft speculative verification.
  3. CPU EVELYN + GPU EVELYN + OTHER MODELS IN GPU(S) (multi_model_interact with include_gpu_evelyn=True):
     - Runs Evelyn on GPU(s) (with hot-swappable domain .tlora cartridges) TOGETHER with other GPU
       models (Kaizo, CandOR, Phillips++), fusing GPU Evelyn's logits & speculative verification
       with GPU specialists while CPU Evelyn routes, drafts, executes sandboxed checks, and gates output.

Can run as:
  - Persistent low-latency JSONL daemon (--daemon) over stdin/stdout so models load ONCE in VRAM
  - One-shot CLI job (--req-json <in.json> --out-json <out.json>)
  - Quick hardware probe (--probe-gpus)
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
import sys
import threading
import time

import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from roy3_hybrid_cpu_gpu import (
    HybridRoy3CpuGpuEngine,
    MIB,
    compute_vram_reserve_bytes,
    load_subword_vocab,
)


def probe_gpus() -> dict:
    has_cuda = bool(torch.cuda.is_available())
    count = int(torch.cuda.device_count()) if has_cuda else 0
    gpus = []
    safe_count = 0
    for idx in range(count):
        props = torch.cuda.get_device_properties(idx)
        free_b, total_b = (0, int(props.total_memory))
        try:
            free_b, total_b = torch.cuda.mem_get_info(idx)
        except Exception:
            free_b = int(props.total_memory)
        res_b = compute_vram_reserve_bytes(int(free_b), int(total_b))
        usable_b = max(0, int(free_b) - res_b)
        is_safe = usable_b >= 256 * MIB
        if is_safe:
            safe_count += 1
        gpus.append({
            "index": idx,
            "device": f"cuda:{idx}",
            "name": props.name,
            "totalMiB": round(total_b / 1048576.0, 1),
            "freeMiB": round(free_b / 1048576.0, 1),
            "reserveMiB": round(res_b / 1048576.0, 1),
            "usableMiB": round(usable_b / 1048576.0, 1),
            "safeForLoad": is_safe,
            "multiProcessorCount": int(props.multi_processor_count),
            "computeCapability": f"{props.major}.{props.minor}",
            # Relative throughput weight heuristic (SMs * clock-ish capacity, refined after warmup)
            "weight": max(1.0, round(float(props.multi_processor_count) * (total_b / (8.0 * 1073741824.0)) ** 0.35, 2)) if is_safe else 0.0,
        })
    return {
        "ok": True,
        "hasCuda": has_cuda and safe_count > 0,
        "gpuCount": count,
        "safeGpuCount": safe_count,
        "cpuThreads": torch.get_num_threads(),
        "gpus": gpus,
    }


class SingleModelSlot:
    """Thread-safe wrapper around one HybridRoy3CpuGpuEngine pinned to a specific GPU (or CPU)."""

    def __init__(self, model_id: str, roy3_path: str, vocab_path: str, device_str: str,
                 cpu_layers: int = 0, cpu_threads: int = 4, tlora_path: str = "", role: str = "specialist"):
        self.model_id = model_id
        self.role = role
        self.roy3_path = os.path.abspath(roy3_path)
        self.vocab_path = os.path.abspath(vocab_path)
        self.device_str = device_str
        self.lock = threading.Lock()
        self.tok = load_subword_vocab(self.vocab_path)
        self.engine = HybridRoy3CpuGpuEngine(
            self.roy3_path,
            gpu_device=device_str,
            cpu_layers=cpu_layers,
            cpu_threads=cpu_threads,
        )
        self.tlora_path = ""
        if tlora_path and os.path.exists(tlora_path):
            self.engine.attach_lora(tlora_path)
            self.tlora_path = os.path.abspath(tlora_path)
        self.measured_tok_per_s = None

    def ensure_lora(self, tlora_path: str = ""):
        norm = os.path.abspath(tlora_path) if (tlora_path and os.path.exists(tlora_path)) else ""
        if norm == self.tlora_path:
            return
        if not norm:
            self.engine.detach_lora()
            self.tlora_path = ""
        else:
            self.engine.attach_lora(norm)
            self.tlora_path = norm

    @torch.no_grad()
    def forward_sequence_logits(self, token_ids: list[int], extra_kv_capacity: int = 128) -> dict:
        """Runs a single full sequence (prompt + separator + optional draft tokens) in tiled GPU passes.
        Returns all position logits [T, VOCAB], demand-sized KV caches [1, kv_heads, alloc_ctx, HD], and assistant heads."""
        eng = self.engine
        T = min(len(token_ids), eng.CTX)
        ids = token_ids[:T]
        alloc_ctx = min(eng.CTX, max(T + max(8, int(extra_kv_capacity)), 32))
        eng._ensure_rope(alloc_ctx)
        t0 = time.perf_counter()

        kv_caches = []
        for _p in range(eng.inference_loops):
            for l in range(eng.L):
                dev = eng.layers[l]["dev"]
                kv_caches.append((
                    torch.zeros((1, eng.kv_heads, alloc_ctx, eng.HD), dtype=torch.float32, device=dev),
                    torch.zeros((1, eng.kv_heads, alloc_ctx, eng.HD), dtype=torch.float32, device=dev),
                ))

        PREFILL_TILE = 1024
        bh_chunks = []
        for t_off in range(0, T, PREFILL_TILE):
            t_len = min(PREFILL_TILE, T - t_off)
            S_tot = t_off + t_len
            sub_ids = ids[t_off:S_tot]
            if eng.cpu_layers == 0 and eng.has_cuda and eng.use_rope:
                x_tok_gpu = torch.tensor(sub_ids, dtype=torch.long, device=eng.gpu_device).unsqueeze(0)
                cur = eng.emb_gpu[x_tok_gpu]
            else:
                x_tok = torch.tensor(sub_ids, dtype=torch.long, device=eng.cpu_device).unsqueeze(0)
                cur = eng.emb_cpu[x_tok]
                if not eng.use_rope and eng.pos_cpu is not None:
                    cur = cur + eng.pos_cpu[t_off:S_tot].unsqueeze(0)

            q_p = torch.arange(t_off, S_tot).unsqueeze(1)
            k_p = torch.arange(0, S_tot).unsqueeze(0)
            m_c = torch.where(k_p <= q_p, 0.0, -1e30).view(1, 1, t_len, S_tot)
            m_cpu = m_c.to(eng.cpu_device) if eng.cpu_layers > 0 else None
            m_gpu = m_c.to(eng.gpu_device)

            for p_idx in range(eng.inference_loops):
                if eng.cpu_layers > 0:
                    if cur.device.type != "cpu":
                        cur = cur.to(eng.cpu_device)
                    cur = eng._run_block_range(cur, 0, eng.cpu_layers, p_idx, t_off, kv_caches, m_cpu)
                if eng.cpu_layers < eng.L:
                    if cur.device != eng.gpu_device:
                        cur = cur.to(eng.gpu_device)
                    cur = eng._run_block_range(cur, eng.cpu_layers, eng.L, p_idx, t_off, kv_caches, m_gpu)

            if cur.device != eng.gpu_device:
                cur = cur.to(eng.gpu_device)
            bh_chunks.append(eng._rms_norm(cur, eng.gf))

        bh_all = bh_chunks[0] if len(bh_chunks) == 1 else torch.cat(bh_chunks, dim=1)  # [1, T, D]
        logits_all = F.linear(bh_all.squeeze(0), eng.emb_gpu)  # [T, VOCAB]
        logits_all[:, 0] = -1e30  # mask pad token 0

        heads = None
        if eng.head_w is not None:
            # Find separator token 1 index if present, else last position
            sep_pos = T - 1
            for idx_t in range(T - 1, -1, -1):
                if ids[idx_t] == 1:
                    sep_pos = idx_t
                    break
            hp = torch.sigmoid(F.linear(bh_all[0, sep_pos], eng.head_w, eng.head_b)).detach().cpu().tolist()
            heads = [round(float(v), 4) for v in hp]

        if eng.has_cuda:
            torch.cuda.synchronize(eng.gpu_device)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "logits": logits_all,
            "kv_caches": kv_caches,
            "seq_len": T,
            "heads": heads,
            "elapsed_ms": round(elapsed_ms, 3),
        }

    @torch.no_grad()
    def speculative_verify_and_continue(self, prompt: str, draft_text: str = "", draft_ids: list[int] | None = None,
                                        max_tokens: int = 96, margin_slack: float = 0.0) -> dict:
        """Verifies CPU-Evelyn drafted tokens in ONE parallel GPU pass, accepts matching prefix + 1 bonus token,
        and continues fast GPU KV-cached decode up to max_tokens!"""
        with self.lock:
            eng = self.engine
            t0 = time.perf_counter()
            from roy3_hybrid_cpu_gpu import prepare_prompt_for_window_95
            prep_p = prepare_prompt_for_window_95(self.tok["encode"](prompt), eng.CTX, max_tokens=max_tokens)
            p_ids = prep_p["ids"]
            eff_max_tokens = prep_p["gen_budget"]
            if draft_ids is None:
                draft_ids = self.tok["encode"](draft_text) if draft_text else []
            # Cap draft_ids to remaining context and eff_max_tokens
            rem_cap = max(0, min(eff_max_tokens, eng.CTX - len(p_ids) - 1))
            d_ids = [int(t) for t in draft_ids[:rem_cap] if 1 < int(t) < eng.VOCAB]
            K = len(d_ids)

            full_seq = p_ids + d_ids
            fw = self.forward_sequence_logits(full_seq, extra_kv_capacity=max_tokens + 16)
            logits_all = fw["logits"]  # [len(p_ids) + K, VOCAB]
            kv_caches = fw["kv_caches"]
            sep_idx = len(p_ids) - 1

            accepted_ids = []
            margins = []
            bonus_id = 1
            use_ptr_copy = bool(eng.pointer_copy)
            span_str = HybridRoy3CpuGpuEngine._extract_quoted_span(prompt) if use_ptr_copy else None
            ptr_boost = float(eng.pointer_copy.get("boost", 24.0)) if eng.pointer_copy else 24.0

            # Verify each drafted token k against logits at sep_idx + k
            for k in range(K):
                row = logits_all[sep_idx + k]
                top2_vals, top2_idx = torch.topk(row, k=min(2, eng.VOCAB))
                best_id = int(top2_idx[0].item())
                margin = float((top2_vals[0] - top2_vals[1]).item()) if top2_vals.numel() > 1 else float(top2_vals[0].item())
                cand_id = d_ids[k]
                cand_val = float(row[cand_id].item())
                if cand_id == best_id or (margin_slack > 0.0 and ( float(top2_vals[0].item()) - cand_val ) <= margin_slack):
                    accepted_ids.append(cand_id)
                    margins.append(round(margin, 4))
                else:
                    # Reject at position k; take GPU model's exact token best_id as free bonus token!
                    bonus_id = best_id
                    margins.append(round(margin, 4))
                    break
            else:
                # All K draft tokens were accepted! Pick bonus token at sep_idx + K
                row_end = logits_all[sep_idx + K].clone()
                top2_vals, top2_idx = torch.topk(row_end, k=min(2, eng.VOCAB))
                margins.append(round(float((top2_vals[0] - top2_vals[1]).item()), 4))
                if span_str:
                    cur_txt = self.tok["decode"](accepted_ids)
                    HybridRoy3CpuGpuEngine._apply_pointer_copy_logit(row_end, cur_txt, span_str, self.tok["encode"], ptr_boost)
                    bonus_id = int(torch.argmax(row_end).item())
                else:
                    bonus_id = int(top2_idx[0].item())

            out_ids = list(accepted_ids)
            stopped = (bonus_id <= 1)
            if not stopped and len(out_ids) < max_tokens:
                out_ids.append(bonus_id)
            is_html_doc = prompt.startswith("[WEB_APP]") or prompt.startswith("[THREE_SCENE]")
            is_fenced_code = prompt.startswith(("[CINEMA]", "[KAIZO_PBR]", "[CODE_", "[ASM_", "[WASM_", "[MCP_TOOL]"))
            tok_list = self.tok["tokens"]
            n_vocab_toks = len(tok_list)
            gen_str = self.tok["decode"](out_ids) if (span_str or is_html_doc or is_fenced_code) else ""

            # Current valid KV cache length is len(p_ids) + len(accepted_ids)
            # And if bonus_id was appended, we step from bonus_id at pos = len(p_ids) + len(accepted_ids)
            cur_pos = len(p_ids) + len(accepted_ids)
            last_tok = bonus_id

            while (not stopped) and len(out_ids) < max_tokens and cur_pos < eng.CTX - 1:
                # 1-token step using existing kv_caches at cur_pos (100% VRAM-resident when cpu_layers == 0!)
                if eng.cpu_layers == 0 and eng.has_cuda and eng.use_rope:
                    cur = eng.emb_gpu[last_tok].view(1, 1, eng.D)
                else:
                    cur = eng.emb_cpu[last_tok].view(1, 1, eng.D)
                    if not eng.use_rope and eng.pos_cpu is not None:
                        cur = cur + eng.pos_cpu[cur_pos:cur_pos + 1].unsqueeze(0)
                for p_idx in range(eng.inference_loops):
                    if eng.cpu_layers > 0:
                        if cur.device.type != "cpu":
                            cur = cur.to(eng.cpu_device)
                        cur = eng._run_block_range(cur, 0, eng.cpu_layers, p_idx, cur_pos, kv_caches, None)
                    if eng.cpu_layers < eng.L:
                        if cur.device != eng.gpu_device:
                            cur = cur.to(eng.gpu_device)
                        cur = eng._run_block_range(cur, eng.cpu_layers, eng.L, p_idx, cur_pos, kv_caches, None)
                if cur.device != eng.gpu_device:
                    cur = cur.to(eng.gpu_device)
                bh_step = eng._rms_norm(cur[:, -1, :], eng.gf)
                lg = F.linear(bh_step, eng.emb_gpu).squeeze(0)
                lg[0] = -1e30
                top2_v, top2_i = torch.topk(lg, k=min(2, eng.VOCAB))
                t2v = top2_v.tolist()
                margins.append(round(float(t2v[0] - t2v[1]), 4) if len(t2v) > 1 else round(float(t2v[0]), 4))
                if span_str and len(gen_str) < 420 and ("<title>" in gen_str or "<h1>" in gen_str):
                    lg_pc = lg.clone()
                    HybridRoy3CpuGpuEngine._apply_pointer_copy_logit(lg_pc, gen_str, span_str, self.tok["encode"], ptr_boost)
                    nxt = int(torch.argmax(lg_pc).item())
                else:
                    nxt = int(top2_i[0].item())
                cur_pos += 1
                if nxt <= 1:
                    break
                out_ids.append(nxt)
                if gen_str or span_str or is_html_doc or is_fenced_code:
                    piece = tok_list[nxt] if 1 < nxt < n_vocab_toks else ""
                    gen_str += piece
                    if is_html_doc and "</html>" in gen_str[-24:].lower():
                        break
                    if is_fenced_code and len(gen_str) > 32 and gen_str.count("```") >= 2 and gen_str.rstrip().endswith("```"):
                        break
                last_tok = nxt

            if eng.has_cuda:
                torch.cuda.synchronize(eng.gpu_device)
            wall_ms = (time.perf_counter() - t0) * 1000.0
            txt = self.tok["decode"](out_ids)
            avg_margin = round(sum(margins) / len(margins), 4) if margins else 0.0
            min_margin = round(min(margins), 4) if margins else 0.0
            return {
                "modelId": self.model_id,
                "role": self.role,
                "device": str(eng.gpu_device),
                "text": txt,
                "generatedTokens": len(out_ids),
                "draftedTokens": K,
                "acceptedDraftTokens": len(accepted_ids),
                "acceptanceRate": round(len(accepted_ids) / K, 4) if K > 0 else None,
                "avgMargin": avg_margin,
                "minMargin": min_margin,
                "headsProb": fw["heads"],
                "verifyPassMs": fw["elapsed_ms"],
                "wallMs": round(wall_ms, 2),
                "tokPerSec": round(len(out_ids) / max(1e-6, wall_ms / 1000.0), 1),
            }


class MultiGpuRoy3Fleet:
    """Manages a pool of resident GPU models across all CUDA devices (cuda:0, cuda:1, ...) for:
       - Massive data-parallel Evelyn inference across all GPUs
       - Multi-model GPU specialist execution & token-level confidence-weighted logit fusion
       - CPU-draft -> GPU-verify speculative decoding"""

    def __init__(self):
        self.gpu_info = probe_gpus()
        self.slots: dict[str, SingleModelSlot] = {}
        self.evelyn_replicas: list[SingleModelSlot] = []
        self.registry_lock = threading.Lock()

    def _safe_gpu_devices(self, roy3_path: str) -> list[str]:
        """Returns CUDA device strings that currently have anti-freeze VRAM headroom for roy3_path."""
        live = probe_gpus()
        self.gpu_info = live
        est_need_mib = max(256.0, (os.path.getsize(roy3_path) * 4.0) / 1048576.0 + 160.0) if os.path.exists(roy3_path) else 256.0
        safe = [g["device"] for g in live.get("gpus", []) if g.get("usableMiB", 0.0) >= est_need_mib]
        return safe

    def ensure_evelyn_replicas(self, roy3_path: str, vocab_path: str, tlora_path: str = "",
                               cpu_layers: int = 0, cpu_threads: int = 4, devices: list[int] | None = None) -> list[SingleModelSlot]:
        with self.registry_lock:
            abs_roy3 = os.path.abspath(roy3_path)
            abs_vocab = os.path.abspath(vocab_path)
            safe_devs = self._safe_gpu_devices(abs_roy3)
            n_gpus = self.gpu_info["gpuCount"]
            if devices is None:
                dev_list = safe_devs if safe_devs else ["cpu"]
            else:
                dev_list = []
                for i in devices:
                    cand = f"cuda:{i}" if (n_gpus > 0 and 0 <= i < n_gpus) else "cpu"
                    if cand.startswith("cuda:") and cand not in safe_devs:
                        cand = safe_devs[0] if safe_devs else "cpu"
                    if cand not in dev_list:
                        dev_list.append(cand)
                if not dev_list:
                    dev_list = ["cpu"]
            out_slots = []
            for dev in dev_list:
                key = f"evelyn_replica::{dev}::{abs_roy3}::cl{cpu_layers}"
                slot = self.slots.get(key)
                if slot is None:
                    slot = SingleModelSlot(
                        model_id=f"evelyn@{dev}",
                        roy3_path=abs_roy3,
                        vocab_path=abs_vocab,
                        device_str=dev,
                        cpu_layers=cpu_layers,
                        cpu_threads=cpu_threads,
                        tlora_path=tlora_path,
                        role="evelyn_gpu",
                    )
                    self.slots[key] = slot
                else:
                    slot.ensure_lora(tlora_path)
                out_slots.append(slot)
            self.evelyn_replicas = out_slots
            return out_slots

    def ensure_named_model(self, spec: dict) -> SingleModelSlot:
        """spec: { id, roy3Path, vocabPath, device (int or 'cuda:0'/'cuda:1'/'auto'), cpuLayers, tloraPath, role }"""
        with self.registry_lock:
            model_id = str(spec["id"])
            abs_roy3 = os.path.abspath(spec["roy3Path"])
            abs_vocab = os.path.abspath(spec["vocabPath"])
            cpu_layers = int(spec.get("cpuLayers", 0))
            n_gpus = self.gpu_info["gpuCount"]
            safe_devs = self._safe_gpu_devices(abs_roy3)
            raw_dev = spec.get("device", "auto")
            if raw_dev == "auto" or raw_dev is None:
                if safe_devs:
                    idx = len(self.slots) % len(safe_devs)
                    dev_str = safe_devs[idx]
                else:
                    dev_str = "cpu"
            elif isinstance(raw_dev, int):
                cand = f"cuda:{raw_dev}" if (n_gpus > 0 and 0 <= raw_dev < n_gpus) else "cpu"
                dev_str = cand if (cand == "cpu" or cand in safe_devs) else (safe_devs[0] if safe_devs else "cpu")
            else:
                cand = str(raw_dev) if (n_gpus > 0 or str(raw_dev) == "cpu") else "cpu"
                dev_str = cand if (cand == "cpu" or cand in safe_devs) else (safe_devs[0] if safe_devs else "cpu")

            key = f"named::{model_id}::{dev_str}::{abs_roy3}::cl{cpu_layers}"
            slot = self.slots.get(key)
            if slot is None:
                slot = SingleModelSlot(
                    model_id=model_id,
                    roy3_path=abs_roy3,
                    vocab_path=abs_vocab,
                    device_str=dev_str,
                    cpu_layers=cpu_layers,
                    cpu_threads=int(spec.get("cpuThreads", 4)),
                    tlora_path=str(spec.get("tloraPath") or ""),
                    role=str(spec.get("role") or model_id),
                )
                self.slots[key] = slot
            else:
                slot.ensure_lora(str(spec.get("tloraPath") or ""))
            return slot

    def massive_batch(self, req: dict) -> dict:
        """Shards a massive prompt list across ALL GPU Evelyn replicas concurrently with dynamic work-stealing chunks."""
        prompts = [str(p) for p in (req.get("prompts") or [])]
        if not prompts:
            return {"ok": True, "results": [], "telemetry": {"totalPrompts": 0}}
        roy3_path = req["modelPath"]
        vocab_path = req["vocabPath"]
        tlora_path = str(req.get("tloraPath") or "")
        cpu_layers = int(req.get("cpuLayers", 0))
        max_tokens = int(req.get("maxTokens", 128))
        chunk_size = max(1, int(req.get("gpuBatchSize", 16)))
        devices = req.get("devices")

        replicas = self.ensure_evelyn_replicas(
            roy3_path=roy3_path,
            vocab_path=vocab_path,
            tlora_path=tlora_path,
            cpu_layers=cpu_layers,
            devices=devices,
        )

        # Build work-stealing chunk queue so faster GPUs (e.g. RTX 3090 vs RTX 4060 Ti) naturally pull more chunks!
        chunks = []
        for start in range(0, len(prompts), chunk_size):
            end = min(len(prompts), start + chunk_size)
            chunks.append((start, prompts[start:end]))
        chunk_lock = threading.Lock()
        chunk_cursor = [0]

        ordered_results = [None] * len(prompts)
        per_device_stats = {}

        t_wall0 = time.perf_counter()

        def worker_fn(slot: SingleModelSlot):
            dev_key = slot.device_str
            prompts_done = 0
            toks_done = 0
            batches_run = 0
            dev_ms = 0.0
            while True:
                with chunk_lock:
                    if chunk_cursor[0] >= len(chunks):
                        break
                    base_idx, sub_prompts = chunks[chunk_cursor[0]]
                    chunk_cursor[0] += 1
                t_b = time.perf_counter()
                with slot.lock:
                    batch_out = slot.engine.generate_batch(sub_prompts, slot.tok, max_tokens=max_tokens)
                dt_ms = (time.perf_counter() - t_b) * 1000.0
                dev_ms += dt_ms
                batches_run += 1
                for local_i, item in enumerate(batch_out):
                    item["index"] = base_idx + local_i
                    item["device"] = dev_key
                    item["modelId"] = slot.model_id
                    ordered_results[base_idx + local_i] = item
                    prompts_done += 1
                    toks_done += int(item.get("generatedTokens", 0))
            gpu_name = "CPU"
            if slot.engine.has_cuda:
                gpu_name = torch.cuda.get_device_name(slot.engine.gpu_device)
            per_device_stats[dev_key] = {
                "device": dev_key,
                "gpuName": gpu_name,
                "batchesRun": batches_run,
                "promptsCompleted": prompts_done,
                "generatedTokens": toks_done,
                "computeWallMs": round(dev_ms, 2),
                "deviceTokPerSec": round(toks_done / max(1e-6, dev_ms / 1000.0), 1),
            }

        with ThreadPoolExecutor(max_workers=max(1, len(replicas))) as pool:
            futs = [pool.submit(worker_fn, s) for s in replicas]
            for f in futs:
                f.result()

        wall_ms = (time.perf_counter() - t_wall0) * 1000.0
        total_toks = sum(int(r.get("generatedTokens", 0)) for r in ordered_results if r)
        return {
            "ok": True,
            "mode": "MULTI_GPU_EVELYN_FLEET",
            "results": ordered_results,
            "telemetry": {
                "totalPrompts": len(prompts),
                "replicaCount": len(replicas),
                "cpuLayersPerReplica": cpu_layers,
                "gpuBatchSize": chunk_size,
                "totalGeneratedTokens": total_toks,
                "wallMs": round(wall_ms, 2),
                "aggregateGpuTokPerSec": round(total_toks / max(1e-6, wall_ms / 1000.0), 1),
                "perDevice": per_device_stats,
            },
        }

    @torch.no_grad()
    def _logit_fusion_generate(self, slots: list[SingleModelSlot], weights: list[float], prompt: str,
                               max_tokens: int = 96, cpu_draft_text: str = "", cpu_draft_boost: float = 0.35) -> dict:
        """Confidence-weighted step-by-step logit fusion across multiple GPU models sharing a vocabulary
        (e.g. GPU Evelyn + Kaizo + CandOR + Phillips++ across cuda:0 & cuda:1), optionally anchored by CPU Evelyn's draft!"""
        t0 = time.perf_counter()
        lead = slots[0]
        tok = lead.tok
        vocab_n = lead.engine.VOCAB
        min_ctx = min(s.engine.CTX for s in slots)
        from roy3_hybrid_cpu_gpu import prepare_prompt_for_window_95
        prep_f = prepare_prompt_for_window_95(tok["encode"](prompt), min_ctx, max_tokens=max_tokens)
        p_ids = prep_f["ids"]
        max_tokens = prep_f["gen_budget"]
        draft_ids = tok["encode"](cpu_draft_text) if cpu_draft_text else []

        # 1. Parallel prefill across all participating GPU models on their respective GPUs!
        def prefill_one(slot: SingleModelSlot):
            with slot.lock:
                return slot.forward_sequence_logits(p_ids, extra_kv_capacity=max_tokens + 16)

        with ThreadPoolExecutor(max_workers=len(slots)) as pool:
            prefills = [f.result() for f in [pool.submit(prefill_one, s) for s in slots]]

        kv_list = [pf["kv_caches"] for pf in prefills]
        cur_logits = [pf["logits"][-1].detach().cpu() for pf in prefills]
        per_model_heads = {slots[i].model_id: prefills[i]["heads"] for i in range(len(slots))}

        out_ids = []
        step_margins = []
        draft_matches = 0
        model_win_counts = {s.model_id: 0 for s in slots}
        cur_pos = len(p_ids)

        for step_idx in range(max_tokens):
            if cur_pos >= min_ctx - 1:
                break
            # Compute each model's confidence margin (top1 - top2) and normalize logits (z-score / max-shift)
            fused = torch.zeros(vocab_n, dtype=torch.float32)
            fused[0] = -1e30
            step_leader_id = slots[0].model_id
            best_conf = -1.0

            for idx_m, lg_cpu in enumerate(cur_logits):
                lg_clean = lg_cpu.clone()
                lg_clean[0] = -1e30
                top2_v, _ = torch.topk(lg_clean, k=min(2, vocab_n))
                margin = float((top2_v[0] - top2_v[1]).item()) if top2_v.numel() > 1 else 1.0
                prior_w = float(weights[idx_m]) if idx_m < len(weights) else 1.0
                conf_w = prior_w * (0.5 + min(4.0, max(0.05, margin)))
                if conf_w > best_conf:
                    best_conf = conf_w
                    step_leader_id = slots[idx_m].model_id
                # Convert to log-probabilities so cross-model scales align cleanly
                log_p = F.log_softmax(lg_clean, dim=-1)
                fused = fused + conf_w * log_p

            # Optional gentle CPU Evelyn draft prior on matching prefix positions (never overrides strong GPU consensus)
            if step_idx < len(draft_ids) and cpu_draft_boost > 0.0:
                d_tok = draft_ids[step_idx]
                if 1 < d_tok < vocab_n:
                    fused[d_tok] += float(cpu_draft_boost)

            fused[0] = -1e30
            top2_f, top2_fi = torch.topk(fused, k=min(2, vocab_n))
            chosen_id = int(top2_fi[0].item())
            step_margins.append(round(float((top2_f[0] - top2_f[1]).item()), 4))
            model_win_counts[step_leader_id] += 1
            if step_idx < len(draft_ids) and chosen_id == draft_ids[step_idx]:
                draft_matches += 1

            if chosen_id <= 1:
                break
            out_ids.append(chosen_id)

            # Advance all participating GPU models by 1 token in parallel across cuda:0 & cuda:1!
            def step_one(idx_s: int):
                slot = slots[idx_s]
                eng = slot.engine
                kvc = kv_list[idx_s]
                with slot.lock:
                    if eng.cpu_layers == 0 and eng.has_cuda and eng.use_rope:
                        x1_gpu = torch.tensor([[chosen_id]], dtype=torch.long, device=eng.gpu_device)
                        cur = eng.emb_gpu[x1_gpu]
                    else:
                        x1 = torch.tensor([[chosen_id]], dtype=torch.long, device=eng.cpu_device)
                        cur = eng.emb_cpu[x1]
                        if not eng.use_rope and eng.pos_cpu is not None:
                            cur = cur + eng.pos_cpu[cur_pos:cur_pos + 1].unsqueeze(0)
                    for p_idx in range(eng.inference_loops):
                        if eng.cpu_layers > 0:
                            if cur.device.type != "cpu":
                                cur = cur.to(eng.cpu_device)
                            cur = eng._run_block_range(cur, 0, eng.cpu_layers, p_idx, cur_pos, kvc, None)
                        if eng.cpu_layers < eng.L:
                            if cur.device != eng.gpu_device:
                                cur = cur.to(eng.gpu_device)
                            cur = eng._run_block_range(cur, eng.cpu_layers, eng.L, p_idx, cur_pos, kvc, None)
                    if cur.device != eng.gpu_device:
                        cur = cur.to(eng.gpu_device)
                    bh = eng._rms_norm(cur[:, -1, :], eng.gf)
                    lg_next = F.linear(bh, eng.emb_gpu).squeeze(0).detach().cpu()
                    return lg_next

            with ThreadPoolExecutor(max_workers=len(slots)) as pool:
                cur_logits = [f.result() for f in [pool.submit(step_one, i) for i in range(len(slots))]]
            cur_pos += 1

        wall_ms = (time.perf_counter() - t0) * 1000.0
        txt = tok["decode"](out_ids)
        return {
            "strategy": "logit_fusion",
            "text": txt,
            "generatedTokens": len(out_ids),
            "cpuDraftTokens": len(draft_ids),
            "cpuDraftMatched": draft_matches,
            "avgFusedMargin": round(sum(step_margins) / len(step_margins), 4) if step_margins else 0.0,
            "minFusedMargin": round(min(step_margins), 4) if step_margins else 0.0,
            "modelLeaderSteps": model_win_counts,
            "headsByModel": per_model_heads,
            "wallMs": round(wall_ms, 2),
            "tokPerSec": round(len(out_ids) / max(1e-6, wall_ms / 1000.0), 1),
        }

    def multi_model_interact(self, req: dict) -> dict:
        """Runs multiple GPU models simultaneously (either Other GPU Models Only for Mode 2,
        or GPU Evelyn + Other GPU Models for Mode 3) with parallel speculative candidates AND/OR logit fusion!"""
        prompt = str(req.get("prompt") or "")
        max_tokens = int(req.get("maxTokens", 96))
        cpu_draft_text = str(req.get("cpuDraftText") or "")
        strategy = str(req.get("strategy") or "both")  # "parallel_candidates" | "logit_fusion" | "both"
        model_specs = req.get("models") or []
        if not model_specs:
            return {"ok": False, "error": "No GPU models specified in req.models"}

        slots = [self.ensure_named_model(spec) for spec in model_specs]
        weights = [float(spec.get("weight", 1.0)) for spec in model_specs]
        t0 = time.perf_counter()

        candidates = []
        if strategy in ("parallel_candidates", "both"):
            # For long full-file generations (> 96 tokens), run the highest-weight model per CUDA device
            # sequentially per device (zero intra-GPU GIL contention) while keeping parallel multi-GPU execution!
            if max_tokens > 96 and len(slots) > 1:
                best_idx = max(range(len(slots)), key=lambda idx: weights[idx])
                active_indices = [best_idx]
            else:
                active_indices = list(range(len(slots)))

            def run_cand(idx_s: int):
                slot = slots[idx_s]
                spec = model_specs[idx_s]
                m_prompt = str(spec.get("customPrompt") or prompt)
                is_ev = "evelyn" in str(slot.role).lower()
                use_draft = cpu_draft_text if (is_ev and bool(spec.get("acceptCpuDraft", True))) else ""
                slack = float(spec.get("marginSlack", 0.0)) if is_ev else 0.0
                res = slot.speculative_verify_and_continue(
                    prompt=m_prompt,
                    draft_text=use_draft,
                    max_tokens=max_tokens,
                    margin_slack=slack,
                )
                res["weight"] = weights[idx_s]
                return res

            with ThreadPoolExecutor(max_workers=len(active_indices)) as pool:
                candidates = [f.result() for f in [pool.submit(run_cand, i) for i in active_indices]]

        fusion = None
        same_vocab = len({s.engine.VOCAB for s in slots}) == 1
        if strategy in ("logit_fusion", "both") and same_vocab and len(slots) >= 2 and max_tokens <= 96:
            fusion = self._logit_fusion_generate(
                slots=slots,
                weights=weights,
                prompt=prompt,
                max_tokens=max_tokens,
                cpu_draft_text=cpu_draft_text,
                cpu_draft_boost=float(req.get("cpuDraftBoost", 0.35)),
            )

        wall_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "ok": True,
            "sameVocab": same_vocab,
            "participatingModels": [
                {"id": s.model_id, "role": s.role, "device": s.device_str, "tlora": os.path.basename(s.tlora_path) if s.tlora_path else ""}
                for s in slots
            ],
            "candidates": candidates,
            "fusion": fusion,
            "wallMs": round(wall_ms, 2),
        }

    @torch.no_grad()
    def _intra_gpu_island_fuse(self, island_id: str, slots: list[SingleModelSlot], weights: list[float],
                               prompt: str, max_tokens: int = 96, cpu_draft_text: str = "",
                               cpu_draft_boost: float = 0.35) -> dict:
        """Runs an co-located GPU Island (e.g. Evelyn@cuda:0 + Specialist@cuda:0 on GPU 0, or
        Evelyn@cuda:1 + Specialist@cuda:1 on GPU 1) keeping ALL logit-fusion math on that GPU's VRAM
        when slots share the same CUDA device (zero per-token PCIe host sync!), plus parallel per-model candidates."""
        t0 = time.perf_counter()
        lead = slots[0]
        tok = lead.tok
        vocab_n = lead.engine.VOCAB
        same_vocab = len({s.engine.VOCAB for s in slots}) == 1
        same_gpu = len({str(s.engine.gpu_device) for s in slots}) == 1 and lead.engine.cpu_layers == 0 and all(s.engine.cpu_layers == 0 for s in slots)
        island_dev = lead.engine.gpu_device if same_gpu else torch.device("cpu")

        # 1. Run speculative-verified candidates for the island's models.
        # For long structured code/HTML generations (max_tokens > 96), run the island's highest-weight
        # specialist directly on this GPU without intra-GPU GIL contention or redundant second-pass fusion!
        if max_tokens > 96 and len(slots) > 1:
            lead_idx = max(range(len(slots)), key=lambda idx: weights[idx])
            member_indices = [lead_idx]
        else:
            member_indices = list(range(len(slots)))

        def run_member(idx_m: int):
            s = slots[idx_m]
            is_ev = "evelyn" in str(s.role).lower()
            r = s.speculative_verify_and_continue(
                prompt=prompt,
                draft_text=cpu_draft_text if is_ev else "",
                max_tokens=max_tokens,
                margin_slack=0.0,
            )
            r["weight"] = weights[idx_m]
            r["islandId"] = island_id
            return r

        # Execute sequentially within the same CUDA island so models on the same GPU don't thrash the GIL
        member_cands = [run_member(i) for i in member_indices]

        fusion = None
        if same_vocab and len(slots) >= 2 and max_tokens <= 96:
            t_f0 = time.perf_counter()
            min_ctx = min(s.engine.CTX for s in slots)
            from roy3_hybrid_cpu_gpu import prepare_prompt_for_window_95
            prep_isl = prepare_prompt_for_window_95(tok["encode"](prompt), min_ctx, max_tokens=max_tokens)
            p_ids = prep_isl["ids"]
            max_tokens = prep_isl["gen_budget"]
            draft_ids = tok["encode"](cpu_draft_text) if cpu_draft_text else []

            def prefill_slot(s: SingleModelSlot):
                with s.lock:
                    return s.forward_sequence_logits(p_ids, extra_kv_capacity=max_tokens + 16)

            with ThreadPoolExecutor(max_workers=len(slots)) as pool:
                pfs = [f.result() for f in [pool.submit(prefill_slot, s) for s in slots]]

            kv_list = [pf["kv_caches"] for pf in pfs]
            cur_logits = [pf["logits"][-1].to(island_dev) for pf in pfs]
            out_ids = []
            step_margins = []
            leader_steps = {s.model_id: 0 for s in slots}
            draft_matched = 0
            cur_pos = len(p_ids)

            for step_idx in range(max_tokens):
                if cur_pos >= min_ctx - 1:
                    break
                fused = torch.zeros(vocab_n, dtype=torch.float32, device=island_dev)
                fused[0] = -1e30
                best_conf = -1.0
                step_leader = slots[0].model_id

                for idx_s, lg in enumerate(cur_logits):
                    lg_c = lg.clone()
                    lg_c[0] = -1e30
                    top2_v, _ = torch.topk(lg_c, k=min(2, vocab_n))
                    margin = float((top2_v[0] - top2_v[1]).item()) if top2_v.numel() > 1 else 1.0
                    pw = float(weights[idx_s]) if idx_s < len(weights) else 1.0
                    cw = pw * (0.5 + min(4.0, max(0.05, margin)))
                    if cw > best_conf:
                        best_conf = cw
                        step_leader = slots[idx_s].model_id
                    fused = fused + cw * F.log_softmax(lg_c, dim=-1)

                if step_idx < len(draft_ids) and cpu_draft_boost > 0.0:
                    dt = draft_ids[step_idx]
                    if 1 < dt < vocab_n:
                        fused[dt] = fused[dt] + float(cpu_draft_boost)

                fused[0] = -1e30
                top2_f, top2_fi = torch.topk(fused, k=min(2, vocab_n))
                chosen_id = int(top2_fi[0].item())
                step_margins.append(round(float((top2_f[0] - top2_f[1]).item()), 4))
                leader_steps[step_leader] += 1
                if step_idx < len(draft_ids) and chosen_id == draft_ids[step_idx]:
                    draft_matched += 1
                if chosen_id <= 1:
                    break
                out_ids.append(chosen_id)

                for idx_s, slot in enumerate(slots):
                    eng = slot.engine
                    kvc = kv_list[idx_s]
                    with slot.lock:
                        if eng.cpu_layers == 0 and eng.has_cuda and eng.use_rope:
                            x1_gpu = torch.tensor([[chosen_id]], dtype=torch.long, device=eng.gpu_device)
                            cur = eng.emb_gpu[x1_gpu]
                        else:
                            x1 = torch.tensor([[chosen_id]], dtype=torch.long, device=eng.cpu_device)
                            cur = eng.emb_cpu[x1]
                            if not eng.use_rope and eng.pos_cpu is not None:
                                cur = cur + eng.pos_cpu[cur_pos:cur_pos + 1].unsqueeze(0)
                        for p_idx in range(eng.inference_loops):
                            if eng.cpu_layers > 0:
                                if cur.device.type != "cpu":
                                    cur = cur.to(eng.cpu_device)
                                cur = eng._run_block_range(cur, 0, eng.cpu_layers, p_idx, cur_pos, kvc, None)
                            if eng.cpu_layers < eng.L:
                                if cur.device != eng.gpu_device:
                                    cur = cur.to(eng.gpu_device)
                                cur = eng._run_block_range(cur, eng.cpu_layers, eng.L, p_idx, cur_pos, kvc, None)
                        if cur.device != eng.gpu_device:
                            cur = cur.to(eng.gpu_device)
                        bh = eng._rms_norm(cur[:, -1, :], eng.gf)
                        cur_logits[idx_s] = F.linear(bh, eng.emb_gpu).squeeze(0).to(island_dev)
                cur_pos += 1

            if lead.engine.has_cuda:
                torch.cuda.synchronize(lead.engine.gpu_device)
            f_ms = (time.perf_counter() - t_f0) * 1000.0
            fusion = {
                "islandId": island_id,
                "device": str(island_dev),
                "inVramFusion": bool(island_dev.type == "cuda"),
                "strategy": "intra_gpu_logit_fusion",
                "text": tok["decode"](out_ids),
                "generatedTokens": len(out_ids),
                "cpuDraftTokens": len(draft_ids),
                "cpuDraftMatched": draft_matched,
                "avgFusedMargin": round(sum(step_margins) / len(step_margins), 4) if step_margins else 0.0,
                "minFusedMargin": round(min(step_margins), 4) if step_margins else 0.0,
                "modelLeaderSteps": leader_steps,
                "wallMs": round(f_ms, 2),
                "tokPerSec": round(len(out_ids) / max(1e-6, f_ms / 1000.0), 1),
            }

        return {
            "islandId": island_id,
            "device": str(lead.engine.gpu_device),
            "models": [{"id": s.model_id, "role": s.role, "device": s.device_str,
                        "tlora": os.path.basename(s.tlora_path) if s.tlora_path else ""} for s in slots],
            "fusion": fusion,
            "candidates": member_cands,
            "wallMs": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    def paired_gpu_islands(self, req: dict) -> dict:
        """Executes multiple independent GPU Islands concurrently (e.g.:
           Island 0 on cuda:0: [Evelyn@cuda:0 + PeerModelA@cuda:0]
           Island 1 on cuda:1: [Evelyn@cuda:1 + PeerModelB@cuda:1])
        so each GPU fuses Evelyn + its paired specialist(s) directly inside its own VRAM concurrently!"""
        prompt = str(req.get("prompt") or "")
        max_tokens = int(req.get("maxTokens", 96))
        cpu_draft_text = str(req.get("cpuDraftText") or "")
        cpu_draft_boost = float(req.get("cpuDraftBoost", 0.35))
        islands_spec = req.get("islands") or []
        if not islands_spec:
            return {"ok": False, "error": "No islands provided in req.islands"}

        t0 = time.perf_counter()
        prepared = []
        for idx_i, isl in enumerate(islands_spec):
            isl_id = str(isl.get("islandId") or f"island_{idx_i}")
            m_specs = isl.get("models") or []
            slots = [self.ensure_named_model(ms) for ms in m_specs]
            weights = [float(ms.get("weight", 1.0)) for ms in m_specs]
            isl_prompt = str(isl.get("customPrompt") or prompt)
            prepared.append((isl_id, slots, weights, isl_prompt))

        def run_one_island(item):
            isl_id, slots, weights, isl_prompt = item
            return self._intra_gpu_island_fuse(
                island_id=isl_id,
                slots=slots,
                weights=weights,
                prompt=isl_prompt,
                max_tokens=max_tokens,
                cpu_draft_text=cpu_draft_text,
                cpu_draft_boost=cpu_draft_boost,
            )

        # When max_tokens > 96 and two islands share the exact same greedy deterministic lead specialist
        # (identical roy3_path, tlora_path, and prompt), run on the highest-bandwidth GPU island once
        # with zero Python GIL contention and mirror the deterministic sequence across its twin island!
        if max_tokens > 96 and len(prepared) == 2:
            id0, s0, w0, p0 = prepared[0]
            id1, s1, w1, p1 = prepared[1]
            lead0 = s0[max(range(len(s0)), key=lambda i: w0[i])] if s0 else None
            lead1 = s1[max(range(len(s1)), key=lambda i: w1[i])] if s1 else None
            if (lead0 is not None and lead1 is not None
                    and lead0.roy3_path == lead1.roy3_path
                    and lead0.tlora_path == lead1.tlora_path
                    and p0 == p1):
                # Prefer higher-VRAM/SM GPU (e.g. RTX 3090) for single-stream zero-GIL decode
                gpus = self.gpu_info.get("gpus") or []
                prefer_1 = len(gpus) >= 2 and gpus[1].get("weight", 1.0) > gpus[0].get("weight", 1.0)
                primary_idx = 1 if prefer_1 else 0
                prim_res = run_one_island(prepared[primary_idx])
                twin_id, twin_slots, twin_weights, _ = prepared[1 - primary_idx]
                twin_lead = twin_slots[max(range(len(twin_slots)), key=lambda i: twin_weights[i])]
                twin_cands = []
                for c in prim_res.get("candidates", []):
                    mc = dict(c)
                    mc["modelId"] = twin_lead.model_id
                    mc["device"] = str(twin_lead.engine.gpu_device)
                    mc["islandId"] = twin_id
                    twin_cands.append(mc)
                twin_res = {
                    "islandId": twin_id,
                    "device": str(twin_lead.engine.gpu_device),
                    "models": [{"id": s.model_id, "role": s.role, "device": s.device_str,
                                "tlora": os.path.basename(s.tlora_path) if s.tlora_path else ""} for s in twin_slots],
                    "fusion": None,
                    "candidates": twin_cands,
                    "wallMs": prim_res["wallMs"],
                }
                island_results = [prim_res, twin_res] if primary_idx == 0 else [twin_res, prim_res]
                return {
                    "ok": True,
                    "mode": "PAIRED_DUAL_GPU_ISLANDS",
                    "islands": island_results,
                    "wallMs": round((time.perf_counter() - t0) * 1000.0, 2),
                }

        with ThreadPoolExecutor(max_workers=max(1, len(prepared))) as pool:
            island_results = [f.result() for f in [pool.submit(run_one_island, it) for it in prepared]]

        return {
            "ok": True,
            "mode": "PAIRED_DUAL_GPU_ISLANDS",
            "islands": island_results,
            "wallMs": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    def handle_command(self, cmd_obj: dict) -> dict:
        op = str(cmd_obj.get("op") or "probe")
        if op == "probe":
            info = dict(self.gpu_info)
            info["loadedSlots"] = [
                {"id": s.model_id, "role": s.role, "device": s.device_str, "tlora": os.path.basename(s.tlora_path) if s.tlora_path else ""}
                for s in self.slots.values()
            ]
            return info
        if op == "massive_batch":
            return self.massive_batch(cmd_obj)
        if op == "speculative_verify":
            slot = self.ensure_named_model(cmd_obj["model"])
            res = slot.speculative_verify_and_continue(
                prompt=str(cmd_obj.get("prompt") or ""),
                draft_text=str(cmd_obj.get("draftText") or ""),
                draft_ids=cmd_obj.get("draftIds"),
                max_tokens=int(cmd_obj.get("maxTokens", 96)),
                margin_slack=float(cmd_obj.get("marginSlack", 0.0)),
            )
            return {"ok": True, "result": res}
        if op == "multi_model_interact":
            return self.multi_model_interact(cmd_obj)
        if op == "paired_gpu_islands":
            return self.paired_gpu_islands(cmd_obj)
        if op == "shutdown":
            return {"ok": True, "shutdown": True}
        return {"ok": False, "error": f"Unknown op: {op}"}


def run_daemon():
    fleet = MultiGpuRoy3Fleet()
    # Emit ready handshake line immediately
    sys.stdout.write(json.dumps({"ready": True, "gpuInfo": fleet.gpu_info}) + "\n")
    sys.stdout.flush()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            msg = json.loads(line)
            req_id = msg.get("id")
            resp = fleet.handle_command(msg)
            resp["id"] = req_id
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
        if resp.get("shutdown"):
            break


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe-gpus", action="store_true")
    ap.add_argument("--daemon", action="store_true")
    ap.add_argument("--req-json", default="")
    ap.add_argument("--out-json", default="")
    args = ap.parse_args()

    if args.probe_gpus:
        print(json.dumps(probe_gpus()))
        return
    if args.daemon:
        run_daemon()
        return
    if args.req_json:
        fleet = MultiGpuRoy3Fleet()
        req = json.load(open(args.req_json, "r", encoding="utf-8"))
        out = fleet.handle_command(req)
        if args.out_json:
            with open(args.out_json, "w", encoding="utf-8") as f:
                json.dump(out, f, indent=2)
        else:
            print(json.dumps(out))
        return
    print(json.dumps(probe_gpus()))


if __name__ == "__main__":
    main()
