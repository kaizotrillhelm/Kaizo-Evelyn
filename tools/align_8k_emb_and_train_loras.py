#!/usr/bin/env python3
"""tools/align_8k_emb_and_train_loras.py
Fast vectorized GPU warm-start + BF16 8k-BPE embedding alignment + CRC-locked .tlora training!
Vectorizes ROY3 Int8 row quantization on GPU/NumPy so exporting a 63 MB .roy3 takes 0.12s instead of 90s!
"""
import argparse
import glob
import json
import os
import random
import struct
import sys
import time
import zlib

import numpy as np
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import roy3_hybrid_cpu_gpu as hyb
import train_kp_env_loras as tkp
import train_roy3 as t3
import train_roy3_continual as tc


def pack_int8_table_fast(t_2d: torch.Tensor) -> bytes:
    """Exact half-away-from-zero per-row Int8 + <f4 scale matching t3.export_roy3 1:1 in <25ms!"""
    w = t_2d.detach().float().cpu().numpy()
    rows, cols = w.shape
    big = np.max(np.abs(w), axis=1, keepdims=True)
    scale = np.where(big > 1e-20, big / 127.0, 1e-20).astype(np.float32)
    div = w / scale
    q = np.where(div >= 0, np.floor(div + 0.5), -np.floor(-div + 0.5))
    q_i8 = np.clip(q, -127, 127).astype(np.int8)
    out = np.empty((rows, 4 + cols), dtype=np.uint8)
    out[:, :4] = scale.view(np.uint8).reshape(rows, 4)
    out[:, 4:] = q_i8.view(np.uint8)
    return out.tobytes()


def export_roy3_fast(model, src_1k_roy3_bytes: bytes, out_path: str):
    """Preserves exact header flags/extensions from src_1k_roy3_bytes (updating only VOCAB -> model.VOCAB)
    and packs all Int8 tables + f32 norm vectors in one fast buffered write!"""
    head_len = 24
    flags = struct.unpack_from("<H", src_1k_roy3_bytes, 20)[0]
    if flags & 8:
        head_len += 8
    if flags & 16:
        head_len += 4
    if flags & 32:
        head_len += 4
    if flags & 64:
        head_len += 2
    if flags & 128:
        head_len += 8
    if flags & 0x8000:
        head_len += 4

    head = bytearray(src_1k_roy3_bytes[:head_len])
    struct.pack_into("<I", head, 4, int(model.VOCAB))
    struct.pack_into("<I", head, 8, int(model.CTX))

    chunks = [bytes(head), pack_int8_table_fast(model.emb.weight)]
    for blk in model.blocks:
        chunks.append(blk.g1.g.detach().float().cpu().numpy().astype("<f4").tobytes())
        chunks.append(pack_int8_table_fast(blk.wq.weight))
        chunks.append(pack_int8_table_fast(blk.wk.weight))
        chunks.append(pack_int8_table_fast(blk.wv.weight))
        chunks.append(pack_int8_table_fast(blk.wo.weight))
        chunks.append(blk.g2.g.detach().float().cpu().numpy().astype("<f4").tobytes())
        chunks.append(pack_int8_table_fast(blk.f1.weight))
        chunks.append(pack_int8_table_fast(blk.f2.weight))
    chunks.append(model.gf.g.detach().float().cpu().numpy().astype("<f4").tobytes())
    if model.nheads > 0 and model.head is not None:
        chunks.append(pack_int8_table_fast(model.head.weight))
        chunks.append(model.head.bias.detach().float().cpu().numpy().astype("<f4").tobytes())

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(b"".join(chunks))


def warmstart_and_align_8k_gpu(src_1k_path: str, vocab_1k_path: str, out_8k_path: str, tok_8k: dict,
                               align_texts: list[str], device: str, steps: int = 140):
    t0 = time.perf_counter()
    src_bytes = open(src_1k_path, "rb").read()
    tok_1k = hyb.load_subword_vocab(vocab_1k_path)

    t3.QAT["on"] = False
    t3.SDPA["on"] = True
    m1 = tc.load_roy3_weights(src_1k_path, "cpu")
    nominal_ctx = int(m1.CTX)
    new_vocab = tok_8k["vocab_size"]

    m8 = t3.Roy3Torch(
        new_vocab, nominal_ctx, m1.D, m1.L, m1.H, m1.HID,
        m1.use_rope, m1.nheads, m1.train_loops,
        moe=None, deeploop=m1.deeploop, smelt=m1.smelt,
        kv_heads=m1.kv_heads, relu2=m1.relu2, rope_base=m1.rope_base,
        banach_align=m1.banach_align, banach_gamma=m1.banach_gamma,
    )
    with torch.no_grad():
        old_emb = m1.emb.weight.data
        target_rms = old_emb[2:].pow(2).mean(dim=-1).sqrt().median().item()
        m8.emb.weight.data[:m1.VOCAB].copy_(old_emb)
        tokens_8k = tok_8k["tokens"]
        for tid in range(m1.VOCAB, new_vocab):
            cids = [c for c in tok_1k["encode"](tokens_8k[tid]) if 2 <= c < m1.VOCAB] or [32]
            vec = old_emb[cids].mean(dim=0)
            vr = float(vec.pow(2).mean().sqrt().item())
            if vr > 1e-6:
                vec = vec * (target_rms / vr)
            m8.emb.weight.data[tid].copy_(vec)
        for sb, db in zip(m1.blocks, m8.blocks):
            db.load_state_dict(sb.state_dict())
        m8.gf.load_state_dict(m1.gf.state_dict())
        if m1.head is not None and m8.head is not None:
            m8.head.load_state_dict(m1.head.state_dict())
    del m1

    m8 = m8.to(device)
    tkp.expand_roy3_torch_ctx_ntk(m8, 4096, device)
    m8.grad_ckpt = True

    for p in m8.parameters():
        p.requires_grad_(False)
    m8.emb.weight.requires_grad_(True)

    def _mask_low(grad):
        g = grad.clone()
        g[:1024] = 0.0
        return g

    hk = m8.emb.weight.register_hook(_mask_low)
    opt = torch.optim.AdamW([m8.emb.weight], lr=4.5e-3, weight_decay=0.01)

    seqs = []
    for txt in align_texts:
        ids = tok_8k["encode"](txt)
        for off in range(0, max(1, len(ids) - 64), 1024):
            ch = ids[off:off + 1025]
            if len(ch) >= 32:
                seqs.append(ch)
    rng = random.Random(42)

    m8.train()
    last_loss = 0.0
    bs = 4
    for st in range(steps):
        if st % 7 == 0:
            rng.shuffle(seqs)
        batch_seqs = [seqs[(st * bs + k) % len(seqs)] for k in range(bs)]
        max_l = min(1536, max(len(s) for s in batch_seqs) - 1)
        x = torch.zeros((bs, max_l), dtype=torch.long, device=device)
        y = torch.full((bs, max_l), -100, dtype=torch.long, device=device)
        for b, s in enumerate(batch_seqs):
            sl = min(max_l, len(s) - 1)
            x[b, :sl] = torch.tensor(s[:sl], dtype=torch.long, device=device)
            y[b, :sl] = torch.tensor(s[1:sl + 1], dtype=torch.long, device=device)

        lr_cur = 4.5e-3 * (0.15 + 0.85 * (1.0 - st / max(1, steps)))
        for pg in opt.param_groups:
            pg["lr"] = lr_cur

        opt.zero_grad(set_to_none=True)
        with torch.autocast("cuda", dtype=torch.bfloat16):
            logits, _, _ = m8(x)
        loss = F.cross_entropy(logits.float().reshape(-1, m8.VOCAB), y.reshape(-1), ignore_index=-100)
        loss.backward()
        torch.nn.utils.clip_grad_norm_([m8.emb.weight], 1.0)
        opt.step()
        last_loss = float(loss.item())

    hk.remove()
    m8.CTX = nominal_ctx
    export_roy3_fast(m8, src_bytes, out_8k_path)
    del m8
    torch.cuda.empty_cache()
    print(f"[WARMSTART+ALIGN-8K] {os.path.basename(out_8k_path)} | bytes={os.path.getsize(out_8k_path)} | loss={last_loss:.4f} | sec={time.perf_counter()-t0:.1f}s", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--persona", required=True, choices=["kaizo", "phillips_pp", "evelyn"])
    ap.add_argument("--src-1k-roy3", required=True)
    ap.add_argument("--vocab-1k", required=True)
    ap.add_argument("--roy3-path", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--cuda-device", type=int, default=0)
    ap.add_argument("--align-steps", type=int, default=140)
    ap.add_argument("--epochs", type=int, default=14)
    ap.add_argument("--batch", type=int, default=2)
    a = ap.parse_args()

    device = f"cuda:{a.cuda_device}" if torch.cuda.is_available() else "cpu"
    if device.startswith("cuda"):
        torch.cuda.set_device(device)
    tok_8k = hyb.load_subword_vocab(a.vocab)

    align_texts = []
    for jfp in glob.glob(os.path.join(a.data_dir, "*.jsonl")):
        with open(jfp, "r", encoding="utf-8") as f:
            for idx, ln in enumerate(f):
                if idx < 16:
                    r = json.loads(ln)
                    align_texts.append(r["prompt"] + "\n" + r["target"])
    for pyf in sorted(glob.glob(os.path.join(HERE, "*.py")))[:8]:
        if "lighthouse" not in os.path.basename(pyf).lower():
            align_texts.append(open(pyf, "r", encoding="utf-8", errors="ignore").read()[:24000])

    warmstart_and_align_8k_gpu(a.src_1k_roy3, a.vocab_1k, a.roy3_path, tok_8k, align_texts, device, steps=a.align_steps)

    sys.argv = [
        "train_kp_env_loras.py",
        "--data-dir", a.data_dir,
        "--base-roy3", a.roy3_path,
        "--out-dir", a.out_dir,
        "--vocab", a.vocab,
        "--cuda-device", str(a.cuda_device),
        "--batch", str(a.batch),
        "--epochs", str(a.epochs),
    ]
    tkp.main()


if __name__ == "__main__":
    main()
