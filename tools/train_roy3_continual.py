"""tools/train_roy3_continual.py - Optional secondary PyTorch continual trainer for ROY3.
   Warm-starts from an existing .roy3 binary (--resume), mixes replay pairs (--replay),
   and applies EWC-lite anchor regularization + straight-through Int8 QAT.
   Zero-dependency default alternative: evelyn_continual_train.js (browser & Node)."""
import argparse, json, math, os, struct
import numpy as np
import torch
import torch.nn.functional as F
import train_roy3 as t3


def read_table_tensor(buf, off, rows, cols):
    stride = 4 + cols
    chunk = np.frombuffer(buf, dtype=np.uint8, count=rows * stride, offset=off).reshape(rows, stride)
    scales = np.frombuffer(chunk[:, :4].tobytes(), dtype="<f4").reshape(rows, 1)
    q = chunk[:, 4:].view(np.int8).astype(np.float32)
    return torch.from_numpy(q * scales), off + rows * stride


def read_f32_tensor(buf, off, n):
    arr = np.frombuffer(buf, dtype="<f4", count=n, offset=off).copy()
    return torch.from_numpy(arr), off + 4 * n


def load_roy3_weights(path, device):
    buf = open(path, "rb").read()
    assert buf[:4] == b"ROY3", "Not a ROY3 file"
    vocab, ctx, D, L, H, HID, flags, nheads = struct.unpack_from("<IIHHHHHH", buf, 4)
    use_rope = bool(flags & t3.FLAG_ROPE)
    train_loops = ((flags >> 8) & 0x1f) if (flags & t3.FLAG_LOOP) else 1
    if train_loops < 1:
        train_loops = 1
    off = 24
    moe_cfg = None
    deeploop = False
    banach_align = False
    banach_gamma = 0.75
    smelt = None
    kv_heads = 0
    relu2 = bool(flags & t3.FLAG_RELU2)
    engram_cfg = None
    rope_base = 10000.0
    if flags & t3.FLAG_MOE:
        ex, tk, eh, fi = struct.unpack_from("<HHHH", buf, off)
        moe_cfg = {"experts": ex, "topk": tk, "hid": eh, "first": fi}
        off += 8
    if flags & t3.FLAG_LOOPX:
        fr, to, mode, gm_b = struct.unpack_from("<BBBB", buf, off)
        deeploop = (mode == 1)
        banach_align = (mode == 2)
        if 16 <= gm_b <= 248:
            banach_gamma = gm_b / 256.0
        if to > 0:
            smelt = (fr, to)
        off += 4
    if flags & t3.FLAG_GQA:
        kv_heads = struct.unpack_from("<H", buf, off)[0]
        off += 4
    if flags & t3.FLAG_RELU2:
        off += 2
    if flags & t3.FLAG_ENGRAM:
        ngram, slots, dim = struct.unpack_from("<HHH", buf, off)
        engram_cfg = (ngram, slots, dim)
        off += 8
    if flags & t3.FLAG_ROPEBASE:
        rope_base = struct.unpack_from("<f", buf, off)[0]
        off += 4
    kd = (D // H) * kv_heads if kv_heads else D
    m = t3.Roy3Torch(
        vocab, ctx, D, L, H, HID, use_rope, nheads, train_loops,
        moe=moe_cfg, deeploop=deeploop, smelt=smelt,
        kv_heads=kv_heads, relu2=relu2, rope_base=rope_base,
        banach_align=banach_align, banach_gamma=banach_gamma,
    )
    with torch.no_grad():
        w, off = read_table_tensor(buf, off, vocab, D); m.emb.weight.copy_(w)
        if not use_rope and m.pos is not None:
            w, off = read_table_tensor(buf, off, ctx, D); m.pos.weight.copy_(w)
        for blk in m.blocks:
            g, off = read_f32_tensor(buf, off, D); blk.g1.g.copy_(g)
            w, off = read_table_tensor(buf, off, D, D); blk.wq.weight.copy_(w)
            w, off = read_table_tensor(buf, off, kd, D); blk.wk.weight.copy_(w)
            w, off = read_table_tensor(buf, off, kd, D); blk.wv.weight.copy_(w)
            w, off = read_table_tensor(buf, off, D, D); blk.wo.weight.copy_(w)
            g, off = read_f32_tensor(buf, off, D); blk.g2.g.copy_(g)
            if blk.moe is None:
                w, off = read_table_tensor(buf, off, HID, D); blk.f1.weight.copy_(w)
                w, off = read_table_tensor(buf, off, D, HID); blk.f2.weight.copy_(w)
            else:
                mm = blk.moe
                w, off = read_table_tensor(buf, off, mm.ne, D); mm.router.weight.copy_(w)
                b, off = read_f32_tensor(buf, off, mm.ne); mm.bias.copy_(b)
                for e in range(mm.ne):
                    w, off = read_table_tensor(buf, off, mm.eh, D); mm.w1[e].copy_(w)
                    w, off = read_table_tensor(buf, off, D, mm.eh); mm.w2[e].copy_(w)
        g, off = read_f32_tensor(buf, off, D); m.gf.g.copy_(g)
        if nheads > 0 and m.head is not None:
            w, off = read_table_tensor(buf, off, nheads, D); m.head.weight.copy_(w)
            b, off = read_f32_tensor(buf, off, nheads); m.head.bias.copy_(b)
        if engram_cfg is not None:
            _ng, slots, dim = engram_cfg
            eg, off = read_table_tensor(buf, off, slots, dim)
            m.engram_table = eg
            m.engram_slots = slots
    return m.to(device)


def ste_quant_hook(model):
    """Straight-through per-row Int8 quantization shadow for QAT-lite."""
    backups = []
    with torch.no_grad():
        for p in model.parameters():
            if p.ndim == 2:
                backups.append((p, p.data.clone()))
                scale = p.data.abs().amax(dim=1, keepdim=True).clamp_min(1e-20) / 127.0
                p.data.copy_(torch.clamp(torch.round(p.data / scale), -127, 127) * scale)
    return backups


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("new_pairs"); ap.add_argument("out")
    ap.add_argument("--resume", required=True, help="Existing .roy3 binary to warm-start from")
    ap.add_argument("--replay", default=None, help="Optional older pairs.jsonl for replay mixing")
    ap.add_argument("--replay-ratio", type=float, default=5.0, help="Rehearsal ratio of replay:new rows (default 5:1)")
    ap.add_argument("--ewc", type=float, default=0.15); ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--lr", type=float, default=1e-3); ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--tokenizer", default=None, help="Optional subword vocab JSON path")
    ap.add_argument("--max-target-tokens", type=int, default=128, help="Cap target tokens (was hardcoded 36)")
    a = ap.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"

    model = load_roy3_weights(a.resume, device)
    anchor = [p.detach().clone() for p in model.parameters()]

    encode = t3.encode_tokens
    if a.tokenizer:
        tok = t3.load_tokenizer(a.tokenizer) if hasattr(t3, "load_tokenizer") else None
        if tok is None:
            # Fall back to CodeSubwordTokenizer via a tiny shim if train_roy3 exposes one later.
            try:
                from pathlib import Path
                import sys
                js_root = Path(__file__).resolve().parents[1] / "js"
                sys.path  # keep import side quiet
            except Exception:
                pass
            encode = lambda text, vocab: t3.encode_tokens(text, vocab)
        else:
            encode = lambda text, vocab: tok.encode(text)

    new_rows = [json.loads(l) for l in open(a.new_pairs, encoding="utf-8") if l.strip()]
    old_rows = [json.loads(l) for l in open(a.replay, encoding="utf-8") if l.strip()] if a.replay else []
    rng = np.random.default_rng(7)
    if old_rows:
        take = min(len(old_rows), max(16, int(len(new_rows) * float(a.replay_ratio))))
        idx = rng.choice(len(old_rows), size=take, replace=False)
        rows = new_rows + [old_rows[i] for i in idx]
    else:
        rows = new_rows

    max_tgt = max(8, int(a.max_target_tokens))
    samples = []
    for r in rows:
        p = encode(r["prompt"], model.VOCAB)[:model.CTX - max_tgt - 4]
        tg = encode(r["target"], model.VOCAB)[:max_tgt]
        samples.append((p + [1] + tg + [1], len(p) + 1, r.get("heads")))

    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.01)
    for ep in range(a.epochs):
        order = rng.permutation(len(samples))
        tot = 0.0
        for i in range(0, len(samples), a.batch):
            chunk = [samples[k] for k in order[i:i + a.batch]]
            n = max(len(s[0]) for s in chunk) - 1
            x = torch.zeros(len(chunk), n, dtype=torch.long)
            y = torch.full((len(chunk), n), -100, dtype=torch.long)
            for b, (seq, start, _) in enumerate(chunk):
                x[b, :len(seq) - 1] = torch.tensor(seq[:-1])
                y[b, :len(seq) - 1] = torch.tensor(seq[1:])
                y[b, :start - 1] = -100
            x, y = x.to(device), y.to(device)
            backups = ste_quant_hook(model)
            logits, heads, _ = model(x)
            loss = F.cross_entropy(logits.view(-1, model.VOCAB), y.view(-1), ignore_index=-100)
            if heads is not None:
                hl = [F.binary_cross_entropy_with_logits(heads[b, min(n - 1, max(0, st - 1)), :len(hv)],
                      torch.tensor(hv, dtype=torch.float32, device=device)) for b, (_, st, hv) in enumerate(chunk) if hv]
                if hl: loss = loss + torch.stack(hl).mean()
            if a.ewc > 0:
                loss = loss + a.ewc * sum((p - p0).pow(2).mean() for p, p0 in zip(model.parameters(), anchor))
            opt.zero_grad(); loss.backward()
            with torch.no_grad():
                for p, orig in backups: p.data.copy_(orig)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step(); tot += float(loss.item())
        if (ep + 1) % 5 == 0 or ep == 0:
            print("continual epoch %2d/%d  loss %.4f" % (ep + 1, a.epochs, tot / max(1, math.ceil(len(samples) / a.batch))))
    t3.export_roy3(model, a.out)
    print("wrote %s (%d bytes)" % (a.out, os.path.getsize(a.out)))


if __name__ == "__main__":
    main()
