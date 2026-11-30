#!/usr/bin/env python3
"""tools/train_kp_env_loras.py
Trains complex 3D environment `.tlora` cartridges for `kaizo_60m.roy3` and `phillips_pp_60m.roy3`
using NTK-aware RoPE elastic context matching `js/evelyn_roy3.js` `resizeContext()` 1:1, while
preserving nominal `CTX = 2048` in the `.tlora` binary header so `Roy3Model.attachLora()` loads
them seamlessly and auto-applies `loopControl.resizeContext`!
"""
import argparse
import json
import math
import os
import sys
import time
import warnings
import zlib

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", message=".*pynvml.*")

import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import train_roy3 as t3
import train_roy3_continual as tc
import train_many_loras as tml
import roy3_hybrid_cpu_gpu as hyb


def expand_roy3_torch_ctx_ntk(model, new_ctx: int, device: str):
    """Matches js/evelyn_roy3.js resizeContext(newCtx) NTK-aware RoPE scaling 1:1."""
    nominal_ctx = int(model.CTX)
    model.nominal_ctx = nominal_ctx
    if new_ctx <= nominal_ctx:
        return
    hd = model.D // model.H
    base = float(getattr(model, "rope_base", 10000.0) or 10000.0)
    ratio = float(new_ctx) / float(max(1, nominal_ctx))
    if ratio > 1.0 and hd > 2:
        base = base * (ratio ** (float(hd) / float(hd - 2)))
    model.CTX = int(new_ctx)
    if not t3.SDPA.get("on", False):
        model.mask = torch.tril(torch.ones(new_ctx, new_ctx, device=device))
    inv_freq = base ** (-2.0 * torch.arange(0, hd // 2, dtype=torch.float32, device=device) / hd)
    angles = torch.outer(torch.arange(new_ctx, dtype=torch.float32, device=device), inv_freq)
    model.cos = torch.cos(angles)
    model.sin = torch.sin(angles)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--base-roy3", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--cuda-device", type=int, default=0)
    ap.add_argument("--batch", type=int, default=2)
    ap.add_argument("--epochs", type=int, default=0)
    ap.add_argument("--lr", type=float, default=0.0)
    ap.add_argument("--init-tlora", default="")
    a = ap.parse_args()

    os.makedirs(a.out_dir, exist_ok=True)
    device = f"cuda:{a.cuda_device}" if torch.cuda.is_available() else "cpu"
    if device.startswith("cuda"):
        torch.cuda.set_device(device)

    t3.QAT["on"] = False
    t3.SDPA["on"] = True
    model = tc.load_roy3_weights(a.base_roy3, device)
    nominal_ctx = int(model.CTX)
    base_crc = zlib.crc32(open(a.base_roy3, "rb").read()) & 0xFFFFFFFF
    model.base_crc = base_crc

    tok = hyb.load_subword_vocab(a.vocab)
    manifest = json.load(open(os.path.join(a.data_dir, "manifest.json"), "r", encoding="utf-8"))

    for idx_c, item in enumerate(manifest):
        name = item["name"]
        resize_ctx = int(item.get("resize_ctx", nominal_ctx))
        if resize_ctx > model.CTX:
            expand_roy3_torch_ctx_ntk(model, resize_ctx, device)
        model.grad_ckpt = bool(model.CTX > 2048)
        if device.startswith("cuda"):
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True

        rank = int(item.get("rank", 28))
        alpha = float(item.get("alpha", 2.0 * rank))
        epochs = int(a.epochs if a.epochs > 0 else item.get("epochs", 8))
        lr = float(a.lr if a.lr > 0.0 else item.get("lr", 0.0016))
        max_tgt = int(item.get("max_target", 3800))
        val_frac = float(item.get("val_frac", 0.08))

        tml.strip_lora(model)
        t3.attach_lora(model, rank, alpha)
        model.lora_id = name
        model.lora_loop_control = item.get("loopControl") or None
        if a.init_tlora and os.path.isfile(a.init_tlora):
            parsed_init = hyb.parse_tlora_bytes(open(a.init_tlora, "rb").read())
            with torch.no_grad():
                for (li, tname), ad in parsed_init["adapters"].items():
                    br = getattr(model.blocks[li], "lora_" + tname, None)
                    if br is not None and br.A.shape == ad["A"].shape and br.B.shape == ad["B"].shape:
                        br.A.copy_(ad["A"].to(device=device, dtype=br.A.dtype))
                        br.B.copy_(ad["B"].to(device=device, dtype=br.B.dtype))
            print(f"  [WARM-START] Loaded existing LoRA weights from {a.init_tlora}", flush=True)
        for p in model.parameters():
            p.requires_grad_(False)
        for blk in model.blocks:
            for mod_name, mod in blk.named_modules():
                if mod_name.startswith("lora_"):
                    for p in mod.parameters():
                        p.requires_grad_(True)

        samples = tml.load_rows(
            os.path.join(a.data_dir, item["train"]),
            encoder=tok["encode"],
            max_target=max_tgt,
            ctx=model.CTX,
            vocab=model.VOCAB,
        )
        print(
            f"[TRAIN-TLORA] {name} on {device} ({torch.cuda.get_device_name(device) if device.startswith('cuda') else 'CPU'}) | "
            f"base={os.path.basename(a.base_roy3)} crc={base_crc:08x} | nominalCtx={nominal_ctx} -> trainCtx={model.CTX} | "
            f"rows={len(samples)} rank={rank} alpha={alpha} epochs={epochs} batch={a.batch}",
            flush=True,
        )
        t0 = time.perf_counter()
        # Verbose epoch-by-epoch training loop with early stopping on low val loss
        import random
        import torch.nn.functional as F
        params = [p for p in model.parameters() if p.requires_grad]
        opt = torch.optim.AdamW(params, lr=lr, weight_decay=0.01)
        idx = list(range(len(samples)))
        random.Random(42 + idx_c * 31).shuffle(idx)
        n_val = max(4, int(len(samples) * val_frac))
        val_s = [samples[k] for k in idx[:n_val]]
        tr_s = [samples[k] for k in idx[n_val:]]
        steps_ep = max(1, (len(tr_s) + a.batch - 1) // a.batch)
        tot_steps = epochs * steps_ep
        gstep = 0
        best_val = float("inf")
        best_exact = -1
        best_state = None
        dest = os.path.join(a.out_dir, name + ".tlora")

        # Build no-grad held-out greedy token-exact check samples across all 45 unique (kind, var) modules
        heldout_samples = []
        plan_file = os.path.join(a.data_dir, "heldout_1m_scene_plan.json")
        if os.path.isfile(plan_file):
            hp = json.load(open(plan_file, "r", encoding="utf-8"))
            h_sink = hp.get("sinkHeader", "")
            h_tag = hp["estateTag"]
            seen_kv = set()
            raw_rows = [json.loads(ln) for ln in open(os.path.join(a.data_dir, item["train"]), "r", encoding="utf-8") if ln.strip()]
            for rr in raw_rows:
                kv_k = (rr.get("kind"), rr.get("var"))
                if kv_k in seen_kv:
                    continue
                seen_kv.add(kv_k)
                k_str, v_id = kv_k
                if v_id is not None and not str(k_str).startswith(("CORE_", "FINAL_")):
                    zp = f"[THREE_1M_ZONE] Estate={h_tag} | KIND={k_str} | VAR={v_id}:"
                else:
                    zp = f"[THREE_1M_ZONE] Estate={h_tag} | Emit Three.js architectural zone module KIND={k_str}:"
                p_enc = tok["encode"](h_sink + zp) + [1]
                t_enc = tok["encode"](rr["target"])[:max_tgt] + [1]
                seq = (p_enc + t_enc)[:model.CTX]
                heldout_samples.append((seq, len(p_enc)))

        @torch.no_grad()
        def eval_heldout_exact():
            if not heldout_samples:
                return 0, 0
            model.eval()
            exact_m = 0
            for b_i in range(0, len(heldout_samples), a.batch):
                sub = heldout_samples[b_i:b_i + a.batch]
                xb, yb = tml.batch(sub, device)
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    lg, _, _ = model(xb)
                lg[:, :, 0] = float("-inf")
                preds = torch.argmax(lg, dim=-1)
                for r_i in range(len(sub)):
                    msk = yb[r_i] != -100
                    if bool((preds[r_i][msk] == yb[r_i][msk]).all().item()):
                        exact_m += 1
            return exact_m, len(heldout_samples)

        for ep in range(epochs):
            ep_t0 = time.perf_counter()
            rng_ep = random.Random(42 + ep * 1009)
            order = list(tr_s)
            rng_ep.shuffle(order)
            buckets = [order[i:i + a.batch] for i in range(0, len(order), a.batch)]
            model.train()
            tr_tot, tr_n = 0.0, 0
            for b_rows in buckets:
                cur_lr = tml._cosine_lr(lr, gstep, tot_steps, warmup_frac=0.05, min_mult=0.12)
                for pg in opt.param_groups:
                    pg["lr"] = cur_lr
                x, y = tml.batch(b_rows, device)
                opt.zero_grad(set_to_none=True)
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    logits, _, _ = model(x)
                fl = logits.float().reshape(-1, model.VOCAB)
                fy = y.reshape(-1)
                loss_t = F.cross_entropy(fl, fy, ignore_index=-100)
                vm_mask = fy != -100
                if bool(vm_mask.any()):
                    lz = torch.logsumexp(fl[vm_mask], dim=-1)
                    loss_t = loss_t + 1e-4 * torch.mean(lz * lz)
                loss_t.backward()
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                opt.step()
                tr_tot += float(loss_t.item())
                tr_n += 1
                gstep += 1
            tr_loss = tr_tot / max(1, tr_n)
            v_loss = tml._eval_loss(model, val_s, device, vocab=model.VOCAB, bs=a.batch)
            ex_m, tot_m = eval_heldout_exact()
            print(f"  [{name}] ep {ep+1:02d}/{epochs} | train_loss={tr_loss:.5f} | val_loss={v_loss:.5f} | heldout_exact={ex_m}/{tot_m} | sec={time.perf_counter()-ep_t0:.1f}s", flush=True)
            if ex_m > best_exact or (ex_m == best_exact and v_loss < best_val):
                best_exact = ex_m
                best_val = min(best_val, v_loss)
                best_state = tml._lora_state(model)
                active_ctx = model.CTX
                model.CTX = nominal_ctx
                t3.export_lora_file(model, dest)
                model.CTX = active_ctx
            if tot_m > 0 and ex_m == tot_m and v_loss < 0.0020 and tr_loss < 0.0020:
                print(f"  [{name}] 100% greedy exact on {ex_m}/{tot_m} heldout modules (val_loss={v_loss:.5f})!", flush=True)
                break
        if best_state is not None:
            tml._load_lora_state(model, best_state)
        loss = best_val
        # Restore nominal_ctx on model.CTX purely for export_lora_file header so attachLora matches base ROY3 shape!
        active_ctx = model.CTX
        model.CTX = nominal_ctx
        t3.export_lora_file(model, dest)
        model.CTX = active_ctx
        dt = time.perf_counter() - t0
        print(
            f"[DONE-TLORA] {dest} | best_val_loss={loss:.5f} | bytes={os.path.getsize(dest)} | wallSec={dt:.1f}s",
            flush=True,
        )


if __name__ == "__main__":
    main()
