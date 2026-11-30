"""Logit check of an exported .roy3 against the ES5 engine's score dump.

The Python side repeats Roy3Model.step: int8 key/value cache, DeepLoop scales,
SMELT, grouped-query heads, ReLU squared, and the hashed Engram add on layers 0 and 1.
python tools/parity_roy3.py G:/EvelynSmoke/smoke.roy3 G:/EvelynSmoke/js_logits.json
"""
import json, math, struct, sys
import numpy as np

FLAG_ROPE, FLAG_HEADS, FLAG_LOOP, FLAG_MOE, FLAG_LOOPX = 1, 2, 4, 8, 16
FLAG_GQA, FLAG_RELU2, FLAG_ENGRAM, FLAG_ROPEBASE = 32, 64, 128, 0x8000


def read_f32(buf, off, n):
    arr = np.frombuffer(buf, dtype="<f4", count=n, offset=off).astype(np.float32).copy()
    return arr, off + 4 * n


def read_i8_table(buf, off, rows, cols):
    scale = np.zeros(rows, np.float32)
    w = np.zeros((rows, cols), np.int8)
    for r in range(rows):
        scale[r] = struct.unpack_from("<f", buf, off)[0]
        off += 4
        w[r] = np.frombuffer(buf, dtype=np.int8, count=cols, offset=off)
        off += cols
    return scale, w, off


def matvec(scale, w, x, lora=None):
    y = (w.astype(np.float32) @ x.astype(np.float32)) * scale
    if lora is not None:
        ax = lora["A"] @ x.astype(np.float32)
        y = y + lora["scale"] * (lora["B"] @ ax)
    return y


def rms(x, g):
    inv = 1.0 / math.sqrt(float(np.dot(x, x)) / x.shape[0] + 1e-5)
    return x * inv * g


def store_i8(src):
    big = float(np.max(np.abs(src)))
    if big < 1e-20:
        big = 1e-20
    v = src * (127.0 / big)
    rounded = np.where(v < 0, v - 0.5, v + 0.5)
    q = np.trunc(rounded).astype(np.int32)
    q = np.clip(q, -128, 127).astype(np.int8)
    return q, big / 127.0


def apply_rope(vec, p, nheads, hd, cos, sin):
    out = vec.copy()
    half = hd // 2
    for h in range(nheads):
        ho = h * hd
        for i in range(half):
            c, s = float(cos[p, i]), float(sin[p, i])
            a, b = float(vec[ho + 2 * i]), float(vec[ho + 2 * i + 1])
            out[ho + 2 * i] = a * c - b * s
            out[ho + 2 * i + 1] = a * s + b * c
    return out


def load_file(path):
    buf = open(path, "rb").read()
    if buf[:4] != b"ROY3":
        raise SystemExit("not a ROY3 file")
    vocab, ctx, D, L, H, HID, flags, nheads = struct.unpack_from("<IIHHHHHH", buf, 4)
    loops = ((flags >> 8) & 0x1f) if (flags & FLAG_LOOP) else 1
    ext = 24
    moe_cfg = None
    loopx = None
    kv = 0
    engram = None
    rope = 10000.0
    if flags & FLAG_MOE:
        ex, tk, eh, fi = struct.unpack_from("<HHHH", buf, ext)
        moe_cfg = dict(experts=ex, topk=tk, hid=eh, first=fi)
        ext += 8
    if flags & FLAG_LOOPX:
        fr, to, mode, gamma_b = struct.unpack_from("<BBBB", buf, ext)
        gamma = (gamma_b / 256.0) if (16 <= gamma_b <= 248) else 0.75
        loopx = (fr, to, mode, gamma)
        ext += 4
    if flags & FLAG_GQA:
        kv = struct.unpack_from("<H", buf, ext)[0]
        ext += 4
    if flags & FLAG_RELU2:
        ext += 2
    if flags & FLAG_ENGRAM:
        ngram, slots, dim = struct.unpack_from("<HHH", buf, ext)
        engram = (ngram, slots, dim)
        ext += 8
    if flags & FLAG_ROPEBASE:
        rope = struct.unpack_from("<f", buf, ext)[0]
        ext += 4
    kd = (D // H) * kv if kv else D
    off = ext
    emb_s, emb_w, off = read_i8_table(buf, off, vocab, D)
    pos_tbl = None
    if not (flags & FLAG_ROPE):
        pos_s, pos_w, off = read_i8_table(buf, off, ctx, D)
        pos_tbl = (pos_s, pos_w)
    blocks = []
    for l_idx in range(L):
        g1, off = read_f32(buf, off, D)
        wq_s, wq, off = read_i8_table(buf, off, D, D)
        wk_s, wk, off = read_i8_table(buf, off, kd, D)
        wv_s, wv, off = read_i8_table(buf, off, kd, D)
        wo_s, wo, off = read_i8_table(buf, off, D, D)
        g2, off = read_f32(buf, off, D)
        if moe_cfg is not None and l_idx >= moe_cfg["first"]:
            rt_s, rt_w, off = read_i8_table(buf, off, moe_cfg["experts"], D)
            rt_b, off = read_f32(buf, off, moe_cfg["experts"])
            ex_f1, ex_f2 = [], []
            for _e in range(moe_cfg["experts"]):
                e1_s, e1_w, off = read_i8_table(buf, off, moe_cfg["hid"], D)
                e2_s, e2_w, off = read_i8_table(buf, off, D, moe_cfg["hid"])
                ex_f1.append((e1_s, e1_w))
                ex_f2.append((e2_s, e2_w))
            blocks.append(dict(g1=g1, wq=(wq_s, wq), wk=(wk_s, wk), wv=(wv_s, wv), wo=(wo_s, wo),
                               g2=g2, f1=None, f2=None,
                               moe=dict(router=(rt_s, rt_w), bias=rt_b, f1=ex_f1, f2=ex_f2)))
        else:
            f1_s, f1, off = read_i8_table(buf, off, HID, D)
            f2_s, f2, off = read_i8_table(buf, off, D, HID)
            blocks.append(dict(g1=g1, wq=(wq_s, wq), wk=(wk_s, wk), wv=(wv_s, wv), wo=(wo_s, wo),
                               g2=g2, f1=(f1_s, f1), f2=(f2_s, f2), moe=None))
    gf, off = read_f32(buf, off, D)
    if (flags & FLAG_HEADS) and nheads > 0:
        _hs, _hw, off = read_i8_table(buf, off, nheads, D)
        _hb, off = read_f32(buf, off, nheads)
    eg = None
    if engram:
        ngram, slots, dim = engram
        eg_s, eg_w, off = read_i8_table(buf, off, slots, dim)
        eg = dict(slots=slots, vecs=eg_w.astype(np.float32) * eg_s[:, None], scale=1.0)
    hd = D // H
    half = hd // 2
    inv = rope ** (-2.0 * np.arange(half, dtype=np.float64) / hd)
    pos = np.arange(ctx, dtype=np.float64)[:, None]
    ang = pos * inv
    return dict(vocab=vocab, ctx=ctx, D=D, L=L, H=H, HID=HID, loops=loops, kv=kv or H, kd=kd,
                hd=hd, rope=rope, use_rope=bool(flags & FLAG_ROPE), pos_tbl=pos_tbl,
                moe=moe_cfg, loopx=loopx, relu2=bool(flags & FLAG_RELU2),
                emb=(emb_s, emb_w), blocks=blocks, gf=gf, eg=eg, nheads=nheads,
                cos=np.cos(ang), sin=np.sin(ang), leftover=len(buf) - off, bytes=len(buf))


TARGETS = ["wq", "wk", "wv", "wo", "f1", "f2", "router"]


def load_tlora(path, m):
    buf = open(path, "rb").read()
    if buf[:4] != b"TLRA":
        raise SystemExit("not a TLRA file")
    ver = buf[4]
    rank, alpha = struct.unpack_from("<Hf", buf, 6)
    n_ad = struct.unpack_from("<H", buf, 32)[0]
    kv = struct.unpack_from("<H", buf, 34)[0] if ver == 2 else 0
    moe_ex = struct.unpack_from("<H", buf, 36)[0] if ver == 2 else 0
    spec = dict(D=m["D"], H=m["H"], HID=m["HID"], kvHeads=kv or m["kv"],
                moeExperts=moe_ex or (m["moe"]["experts"] if m.get("moe") else 2))
    o = 40
    ads = {}
    scale = alpha / rank if rank else 1.0
    for _i in range(n_ad):
        layer, ti = struct.unpack_from("<HB", buf, o)
        o += 4
        name = TARGETS[ti]
        rows, cols = _shape(name, spec)
        A, o = _dequant(buf, o, rank, cols)
        B, o = _dequant(buf, o, rows, rank)
        ads[(layer, name)] = dict(A=A, B=B, scale=scale)
    if ver == 2 and o + 4 <= len(buf):
        mlen = struct.unpack_from("<I", buf, o)[0]
        o += 4
        if o + mlen <= len(buf):
            try:
                meta = json.loads(buf[o:o + mlen].decode("utf-8"))
                if isinstance(meta, dict) and meta.get("loopControl"):
                    ads["_loopControl"] = meta["loopControl"]
            except Exception:
                pass
    return ads


def _shape(name, spec):
    D, HID = spec["D"], spec["HID"]
    if name == "f1":
        return HID, D
    if name == "f2":
        return D, HID
    if name == "router":
        return int(spec.get("moeExperts") or 2), D
    if spec.get("kvHeads") and name in ("wk", "wv") and spec.get("H"):
        return int(spec["kvHeads"] * (D / spec["H"])), D
    return D, D


def _dequant(buf, off, rows, cols):
    w = np.zeros((rows, cols), np.float32)
    for r in range(rows):
        scale = struct.unpack_from("<f", buf, off)[0]
        off += 4
        q = np.frombuffer(buf, dtype=np.int8, count=cols, offset=off).astype(np.float32)
        off += cols
        w[r] = q * scale
    return w, off


def step_sequence(m, tokens, loras=None, inference_loops=None):
    """Step a full sequence of tokens with causal int8 KV cache, matching Roy3Model.step."""
    D, L, H, HID = m["D"], m["L"], m["H"], m["HID"]
    kd, hd = m["kd"], m["hd"]
    kvH = m["kv"]
    group = H // kvH
    lc = loras.get("_loopControl") if isinstance(loras, dict) else None
    lx = m["loopx"]
    nloops = int(inference_loops) if inference_loops else m["loops"]
    if lc:
        if lc.get("inferenceLoops"):
            nloops = int(lc["inferenceLoops"])
        if lc.get("banachGamma") is not None or lc.get("scaleMode") is not None:
            fr = int(lc.get("from", lx[0] if lx else 0))
            to = int(lc.get("to", lx[1] if lx else 0))
            sm = int(lc.get("scaleMode", lx[2] if lx else 2))
            gm = float(lc.get("banachGamma", lx[3] if (lx and len(lx) > 3) else 0.75))
            lx = (fr, to, sm, gm)
    scales = [1.0] * nloops
    if lx is not None:
        if lx[2] == 2:
            gm = lx[3] if len(lx) > 3 else 0.75
            scales = [gm ** i for i in range(nloops)]
        elif lx[2] == 1:
            scales = [1.0 / math.sqrt(i + 1) for i in range(nloops)]
    g1_eff = [blk["g1"].copy() for blk in m["blocks"]]
    g2_eff = [blk["g2"].copy() for blk in m["blocks"]]
    gf_eff = m["gf"].copy()
    moe_bias_eff = [blk["moe"]["bias"].copy() if blk.get("moe") else None for blk in m["blocks"]]
    if lc:
        for l_i, d in enumerate(lc.get("g1") or []):
            if l_i < L and d:
                g1_eff[l_i][:len(d)] += np.asarray(d, dtype=np.float32)[:D]
        for l_i, d in enumerate(lc.get("g2") or []):
            if l_i < L and d:
                g2_eff[l_i][:len(d)] += np.asarray(d, dtype=np.float32)[:D]
        if lc.get("gf"):
            gf_eff[:len(lc["gf"])] += np.asarray(lc["gf"], dtype=np.float32)[:D]
        for l_i, d in enumerate(lc.get("moeBias") or []):
            if l_i < L and d and moe_bias_eff[l_i] is not None:
                n_b = min(len(d), moe_bias_eff[l_i].shape[0])
                moe_bias_eff[l_i][:n_b] += np.asarray(d[:n_b], dtype=np.float32)

    att_div = math.sqrt(hd)
    total_kv = nloops * L
    T = len(tokens)
    kc = np.zeros((total_kv, T, kd), dtype=np.int8)
    vc = np.zeros((total_kv, T, kd), dtype=np.int8)
    ks = np.zeros((total_kv, T), dtype=np.float32)
    vs = np.zeros((total_kv, T), dtype=np.float32)

    prev = 0
    last_bx = None
    for p, tok in enumerate(tokens):
        tok = int(tok) % m["vocab"]
        bx = (m["emb"][1][tok].astype(np.float32) * m["emb"][0][tok]).copy()
        if not m.get("use_rope", True) and m.get("pos_tbl") is not None:
            bx = bx + (m["pos_tbl"][1][p].astype(np.float32) * m["pos_tbl"][0][p])
        for pas in range(nloops):
            vsc = scales[pas]
            for l in range(L):
                if lx is not None and lx[1] > 0 and pas > 0 and (l < lx[0] or l >= lx[1]):
                    continue
                vl = pas * L + l
                blk = m["blocks"][l]
                bh = rms(bx, g1_eff[l])
                k = matvec(*blk["wk"], bh, _ad(loras, l, "wk"))
                if m.get("use_rope", True):
                    k = apply_rope(k, p, kvH, hd, m["cos"], m["sin"])
                kq, ksc = store_i8(k)
                kc[vl, p] = kq
                ks[vl, p] = ksc
                v = matvec(*blk["wv"], bh, _ad(loras, l, "wv"))
                vq, vsc_v = store_i8(v)
                vc[vl, p] = vq
                vs[vl, p] = vsc_v
                q = matvec(*blk["wq"], bh, _ad(loras, l, "wq"))
                if m.get("use_rope", True):
                    q = apply_rope(q, p, H, hd, m["cos"], m["sin"])
                ba = np.zeros(D, np.float32)
                for h in range(H):
                    qh = q[h * hd:(h + 1) * hd]
                    kv_off = (h // group) * hd
                    scores = np.empty(p + 1, dtype=np.float32)
                    for t in range(p + 1):
                        k_t = kc[vl, t, kv_off:kv_off + hd].astype(np.float32)
                        scores[t] = (float(np.dot(qh, k_t)) * float(ks[vl, t])) / att_div
                    mx = float(np.max(scores))
                    ex = np.exp(scores - mx)
                    probs = ex / float(np.sum(ex))
                    acc = np.zeros(hd, dtype=np.float32)
                    for t in range(p + 1):
                        v_t = vc[vl, t, kv_off:kv_off + hd].astype(np.float32)
                        acc += (float(probs[t]) * float(vs[vl, t])) * v_t
                    ba[h * hd:(h + 1) * hd] = acc
                bt = matvec(*blk["wo"], ba, _ad(loras, l, "wo"))
                if vsc != 1:
                    bt = bt * vsc
                bx = bx + bt
                bh = rms(bx, g2_eff[l])
                if blk.get("moe") is not None:
                    mo = blk["moe"]
                    ne = m["moe"]["experts"]
                    topk = m["moe"]["topk"]
                    lg = matvec(*mo["router"], bh, _ad(loras, l, "router"))
                    sel = []
                    for _k in range(topk):
                        best_e, best_v = -1, -1e30
                        for e in range(ne):
                            if e in sel:
                                continue
                            vv = float(lg[e]) + float(moe_bias_eff[l][e])
                            if best_e < 0 or vv > best_v:
                                best_v = vv
                                best_e = e
                        sel.append(best_e)
                    raw_sel = np.array([lg[e] for e in sel], dtype=np.float64)
                    gt = np.exp(raw_sel - np.max(raw_sel))
                    gt = gt / np.sum(gt)
                    bt = np.zeros(D, dtype=np.float32)
                    for kk, ee in enumerate(sel):
                        eh_v = np.maximum(matvec(*mo["f1"][ee], bh), 0)
                        bt = bt + float(gt[kk]) * matvec(*mo["f2"][ee], eh_v)
                else:
                    hid = matvec(*blk["f1"], bh, _ad(loras, l, "f1"))
                    hid = np.maximum(hid, 0)
                    if m["relu2"]:
                        hid = hid * hid
                    if m["eg"] is not None and l <= 1 and tok:
                        slots = m["eg"]["slots"]
                        key = ((prev or 0) * 131 + tok) & (slots - 1)
                        bx = bx + m["eg"]["vecs"][key] * m["eg"]["scale"]
                    bt = matvec(*blk["f2"], hid, _ad(loras, l, "f2"))
                if vsc != 1:
                    bt = bt * vsc
                bx = bx + bt
        prev = tok
        last_bx = bx
    bh = rms(last_bx, gf_eff)
    return matvec(*m["emb"], bh)


def step_logits(m, tok, p, prev, loras=None):
    return step_sequence(m, [tok], loras=loras)


def _ad(loras, layer, name):
    if not loras:
        return None
    return loras.get((layer, name))


def cosine(a, b):
    a = np.asarray(a, np.float64)
    b = np.asarray(b, np.float64)
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < 1e-12 or nb < 1e-12:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


def main():
    path, js_path = sys.argv[1], sys.argv[2]
    tok_arg = sys.argv[3] if len(sys.argv) > 3 else ""
    lora_path = sys.argv[4] if len(sys.argv) > 4 else ""
    if tok_arg and tok_arg.endswith(".tlora") and not lora_path:
        lora_path = tok_arg
        tok_arg = ""
    js = json.load(open(js_path, encoding="utf-8"))
    m = load_file(path)
    loras = load_tlora(lora_path, m) if lora_path else None
    inf_loops = js.get("inferenceLoops")
    if "tokens" in js and isinstance(js["tokens"], list) and len(js["tokens"]) > 0:
        tokens = [int(t) for t in js["tokens"]]
        py = step_sequence(m, tokens, loras=loras, inference_loops=inf_loops)
        pos = len(tokens) - 1
    else:
        tok = int(tok_arg) if tok_arg else 2
        tokens = [tok]
        py = step_sequence(m, [tok], loras=loras, inference_loops=inf_loops)
        pos = 0
    js_score = np.asarray(js["score"], np.float32)
    finite = bool(np.all(np.isfinite(py)) and np.all(np.isfinite(js_score)))
    c = cosine(py, js_score) if finite else 0.0
    mx = float(np.max(np.abs(py - js_score))) if finite else float("inf")
    print(json.dumps({
        "pos": pos, "ntokens": len(tokens), "lora": bool(loras),
        "finite": finite, "cosine": round(c, 8), "maxAbs": mx,
        "loops": m["loops"], "rope": m["rope"], "kv": m["kv"],
        "engram": bool(m["eg"]), "leftover": m["leftover"], "bytes": m["bytes"],
        "pass": bool(finite and c >= 0.999)
    }))
    return 0 if (finite and c >= 0.999) else 1


if __name__ == "__main__":
    sys.exit(main())
