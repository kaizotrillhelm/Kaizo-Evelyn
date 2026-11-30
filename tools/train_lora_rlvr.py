"""tools/train_lora_rlvr.py - PyTorch Harness-Adapter GRPO & Reward-Weighted DPO/RLVR trainer for ROY3 & HF models.
   Integrates:
     - Goldilocks (0 < wins < K) difficulty group filter
     - Cached old_lp & ref_lp inside rollout trajectories (Audit Pass 1)
     - Overflow-safe STE Schulman KL penalty (Audit Pass 2)
     - lr=2e-5 Harness-Adapter GRPO for ROY3 .tlora cartridges
     - w=0.5 Rank-Concatenated Super-Adapter merging (--merge-tlora a.tlora,b.tlora)
"""
import argparse, json, math, os, sys, zlib
import numpy as np
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT_EVELYN = os.path.abspath(os.path.join(HERE, ".."))
if ROOT_EVELYN not in sys.path:
    sys.path.insert(0, ROOT_EVELYN)

from train_lab.harness_adapter_grpo import (
    annotate_rollouts_with_baseline_logprobs,
    grpo_harness_step,
)


def pick_best_cuda():
    if not torch.cuda.is_available():
        return "cpu"
    best_i, best_free = 0, -1
    for gi in range(torch.cuda.device_count()):
        try:
            free_b, _ = torch.cuda.mem_get_info(gi)
        except Exception:
            free_b = 0
        if free_b > best_free:
            best_free, best_i = free_b, gi
    return "cuda:%d" % best_i


def seq_logprob(model, input_ids, prompt_len):
    logits = model(input_ids=input_ids).logits[:, :-1, :]
    targets = input_ids[:, 1:]
    logp = F.log_softmax(logits, dim=-1).gather(-1, targets.unsqueeze(-1)).squeeze(-1)
    mask = torch.zeros_like(logp)
    mask[:, max(0, prompt_len - 1):] = 1.0
    return (logp * mask).sum(dim=-1) / mask.sum(dim=-1).clamp_min(1.0)


def merge_tloras_cat(paths, base_roy3, out_path, weights=None):
    import parity_roy3 as pr
    import tlora_io
    m = pr.load_file(base_roy3)
    base_crc = zlib.crc32(open(base_roy3, "rb").read()) & 0xFFFFFFFF
    parsed = [pr.load_tlora(p, m) for p in paths]
    n = len(paths)
    ws = weights if weights is not None else [1.0 / n] * n
    all_keys = sorted(parsed[0].keys())
    merged_ads = []
    total_rank = 0
    for li, name in all_keys:
        a_parts, b_parts = [], []
        r_sum = 0
        for idx, ad_map in enumerate(parsed):
            ad = ad_map[(li, name)]
            eff = float(ws[idx]) * float(ad["scale"])
            s = math.sqrt(abs(eff))
            sgn = -1.0 if eff < 0 else 1.0
            a_parts.append(ad["A"].astype(np.float32) * s)
            b_parts.append(ad["B"].astype(np.float32) * (s * sgn))
            r_sum += ad["A"].shape[0]
        total_rank = r_sum
        merged_ads.append({
            "layer": li,
            "name": name,
            "A": np.concatenate(a_parts, axis=0),
            "B": np.concatenate(b_parts, axis=1),
        })
    spec = {
        "VOCAB": m["vocab"], "CTX": m["ctx"], "D": m["D"], "L": m["L"],
        "H": m["H"], "HID": m["HID"], "rank": total_rank, "alpha": float(total_rank),
        "kvHeads": int(m["kv"]) if m["kv"] != m["H"] else 0,
        "baseCrc": base_crc,
        "id": "merged_super_harness_tlora",
    }
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    nb = tlora_io.write_tlora(out_path, spec, merged_ads)
    print("Merged %d .tlora adapters -> %s (rank=%d, %d bytes, crc=%08x)" % (n, out_path, total_rank, nb, base_crc), flush=True)
    return nb


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("jsonl", nargs="?", default="", help="RLVR/GRPO JSONL")
    ap.add_argument("--base", required=True, help="Local .roy3 path or HF model id")
    ap.add_argument("--out", default="evelyn_rlvr_lora")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--lr", type=float, default=2e-5)
    ap.add_argument("--beta", type=float, default=0.02, help="KL / DPO coefficient")
    ap.add_argument("--sft-alpha", type=float, default=0.25)
    ap.add_argument("--rank", type=int, default=16)
    ap.add_argument("--max-len", type=int, default=1536)
    ap.add_argument("--tokenizer", default=None, help="Optional ROY3 subword vocab.json")
    ap.add_argument("--merge", action="store_true")
    ap.add_argument("--grpo", action="store_true")
    ap.add_argument("--group", type=int, default=8)
    ap.add_argument("--dr-grpo", action="store_true")
    ap.add_argument("--tlora-out", default=None)
    ap.add_argument("--init-tlora", default=None, help="Warm-start ROY3 GRPO from an SFT .tlora")
    ap.add_argument("--merge-tloras", default=None, help="Comma-separated .tlora files to rank-concat merge (w=1/N)")
    a = ap.parse_args()

    if a.merge_tloras:
        paths = [p.strip() for p in a.merge_tloras.split(",") if p.strip()]
        dest = a.tlora_out or os.path.join(a.out, "merged_super_harness.tlora")
        merge_tloras_cat(paths, a.base, dest)
        return

    if str(a.base).endswith(".roy3"):
        import train_roy3 as t3
        import train_roy3_continual as tc
        import parity_roy3 as pr

        device = pick_best_cuda()
        t3.SDPA["on"] = True
        base_model = tc.load_roy3_weights(a.base, device)
        base_model.eval()
        for p in base_model.parameters():
            p.requires_grad_(False)

        model = tc.load_roy3_weights(a.base, device)
        model.grad_ckpt = True
        t3.attach_lora(model, a.rank, float(a.rank * 2))
        model.base_crc = zlib.crc32(open(a.base, "rb").read()) & 0xFFFFFFFF
        model.lora_id = "harness_grpo_r%d" % a.rank

        if a.init_tlora and os.path.isfile(a.init_tlora):
            m_meta = pr.load_file(a.base)
            ad_map = pr.load_tlora(a.init_tlora, m_meta)
            with torch.no_grad():
                for li, blk in enumerate(model.blocks):
                    for nm in pr.TARGETS:
                        br = getattr(blk, "lora_" + nm, None)
                        if br is not None and (li, nm) in ad_map:
                            ad = ad_map[(li, nm)]
                            if br.A.shape == tuple(ad["A"].shape):
                                br.A.copy_(torch.from_numpy(ad["A"]).to(device))
                                br.B.copy_(torch.from_numpy(ad["B"]).to(device))
                                blk.lora_scale = float(ad["scale"])

        for p in model.parameters():
            p.requires_grad_(False)
        lora_params = []
        for blk in model.blocks:
            for nm, mod in blk.named_modules():
                if nm.startswith("lora_"):
                    for p in mod.parameters():
                        p.requires_grad_(True)
                        lora_params.append(p)

        tok = t3.load_tokenizer(a.tokenizer) if a.tokenizer else None
        enc_fn = (lambda s: tok.encode(s)) if tok is not None else (lambda s: t3.encode_tokens(s, model.VOCAB))

        raw_rows = [json.loads(l) for l in open(a.jsonl, encoding="utf-8") if l.strip()]
        grouped = {}
        for r in raw_rows:
            prompt = r["prompt"]
            grouped.setdefault(prompt, [])
            if "chosen" in r and "rejected" in r:
                grouped[prompt].append({"target": r["chosen"], "reward": float(r.get("reward", 1.05))})
                grouped[prompt].append({"target": r["rejected"], "reward": 0.0})
            else:
                grouped[prompt].append({
                    "target": r.get("target", r.get("completion", "")),
                    "reward": float(r.get("reward", 0.0)),
                })

        opt = torch.optim.AdamW(lora_params, lr=a.lr, weight_decay=0.01)
        active_groups = 0
        for ep in range(a.epochs):
            tot_loss, steps = 0.0, 0
            for prompt, items in grouped.items():
                p_ids = enc_fn(prompt)[:max(16, model.CTX // 2)]
                rollouts = []
                for it in items:
                    t_ids = enc_fn(it["target"])[:max(16, model.CTX - len(p_ids) - 4)]
                    seq = (p_ids + [1] + t_ids + [1])[:model.CTX]
                    if len(seq) <= len(p_ids) + 1:
                        continue
                    amask = [0] * (len(p_ids) + 1) + [1] * (len(seq) - len(p_ids) - 1)
                    rollouts.append({"token_ids": seq, "action_mask": amask, "reward": it["reward"]})
                if len(rollouts) < 2:
                    continue
                wins = sum(1 for r in rollouts if r["reward"] >= 1.0)
                if not (0 < wins < len(rollouts)):
                    continue
                annotate_rollouts_with_baseline_logprobs(model, base_model, rollouts, device=device)
                for _inner in range(2):
                    res = grpo_harness_step(model, opt, rollouts, clip_eps=0.2, kl_beta=a.beta, device=device)
                tot_loss += res["loss"]
                steps += 1
                if ep == 0:
                    active_groups += 1
            print("ROY3 Harness-GRPO epoch %d/%d groups=%d loss=%.4f" % (
                ep + 1, a.epochs, active_groups, tot_loss / max(1, steps)), flush=True)

        dest = a.tlora_out or os.path.join(a.out, "rlvr_grpo.tlora")
        os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
        nbytes = t3.export_lora_file(model, dest)
        print("Wrote ROY3 Harness-GRPO .tlora %s (%d bytes, %d Goldilocks groups)" % (dest, nbytes, active_groups), flush=True)
        return

    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import LoraConfig, get_peft_model

    device = pick_best_cuda()
    dtype = torch.bfloat16 if (str(device).startswith("cuda") and torch.cuda.is_bf16_supported()) else torch.float16
    rows = [json.loads(l) for l in open(a.jsonl, encoding="utf-8") if l.strip()]
    assert rows, "No RLVR traces in " + a.jsonl

    tok = AutoTokenizer.from_pretrained(a.base)
    if tok.pad_token_id is None:
        tok.pad_token = tok.eos_token
    base = AutoModelForCausalLM.from_pretrained(a.base, torch_dtype=dtype, device_map="auto" if str(device).startswith("cuda") else None)
    base.gradient_checkpointing_enable()
    lora_cfg = LoraConfig(
        r=a.rank, lora_alpha=a.rank * 2, lora_dropout=0.05, bias="none",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        task_type="CAUSAL_LM"
    )
    model = get_peft_model(base, lora_cfg)
    samples = []
    model.eval()
    with torch.no_grad(), model.disable_adapter():
        for r in rows:
            p_ids = tok.encode(r["prompt"] + "\n", add_special_tokens=True)
            c_ids = (p_ids + tok.encode(r["chosen"], add_special_tokens=False) + [tok.eos_token_id])[:a.max_len]
            j_ids = (p_ids + tok.encode(r["rejected"], add_special_tokens=False) + [tok.eos_token_id])[:a.max_len]
            if len(c_ids) <= len(p_ids) + 1 or len(j_ids) <= len(p_ids) + 1:
                continue
            ct = torch.tensor([c_ids], device=device)
            jt = torch.tensor([j_ids], device=device)
            ref_c = float(seq_logprob(model, ct, len(p_ids)).item())
            ref_j = float(seq_logprob(model, jt, len(p_ids)).item())
            w = min(3.0, math.log1p(max(0.1, float(r.get("reward_delta", 1.0)))))
            samples.append((ct, jt, len(p_ids), ref_c, ref_j, w))

    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.01)
    model.train()
    for ep in range(a.epochs):
        tot = 0.0
        for ct, jt, plen, ref_c, ref_j, w in samples:
            lp_c = seq_logprob(model, ct, plen)
            lp_j = seq_logprob(model, jt, plen)
            margin = a.beta * ((lp_c - ref_c) - (lp_j - ref_j))
            dpo_loss = -F.logsigmoid(margin).mean()
            sft_loss = -lp_c.mean()
            adv = w / max(1.0, float(ct.shape[-1])) if (a.grpo and a.dr_grpo) else w
            loss = adv * (dpo_loss + a.sft_alpha * sft_loss)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            tot += float(loss.item())
        print("epoch %d/%d  rlvr_loss %.4f" % (ep + 1, a.epochs, tot / max(1, len(samples))))

    os.makedirs(a.out, exist_ok=True)
    model.save_pretrained(a.out)
    tok.save_pretrained(a.out)


if __name__ == "__main__":
    main()
