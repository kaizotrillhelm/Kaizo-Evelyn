"""Online 1-pass / looped pretrain with real JS + capped Three.js mix, WSD LR schedule,
full checkpointing (model + opts + step + tokens + rng + hashes), subword tokenizer
enforcement, and live 4-prompt rep3 sample-health gate.

Never writes large checkpoints onto E:; defaults to G:\\EvelynSmoke or /workspace/out.
"""
import argparse, hashlib, json, math, os, random, sys
import torch
import torch.nn.functional as F
import train_roy3 as t3

GOLDEN_PROMPTS = [
    "def fib(n):\n",
    "The capital of France is ",
    "17 * 19 = ",
    "const scene = new THREE.Scene();\n",
]


def sha256_file(path):
    if not path or not os.path.isfile(path):
        return ""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(1 << 20)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def rep3_rate(tokens):
    if len(tokens) < 4:
        return 0.0
    grams = [tuple(tokens[i:i + 4]) for i in range(len(tokens) - 3)]
    return 1.0 - (len(set(grams)) / float(len(grams)))


def wsd_mult(step, total_steps, warm_frac=0.02, cool_frac=0.20, min_mult=0.01):
    if total_steps <= 1:
        return 1.0
    warm = max(1, int(total_steps * warm_frac))
    cool = max(1, int(total_steps * cool_frac))
    if step < warm:
        return float(step + 1) / float(warm)
    if step >= total_steps - cool:
        rem = max(0, total_steps - step)
        return max(min_mult, min_mult + (1.0 - min_mult) * (float(rem) / float(cool)))
    return 1.0


def load_subword_encoder(tok_path, vocab, allow_bytes=False):
    if tok_path:
        if not os.path.isfile(tok_path):
            raise SystemExit("Missing --tokenizer file: %s" % tok_path)
        if hasattr(t3, "load_tokenizer"):
            tok = t3.load_tokenizer(tok_path)
            if tok is not None:
                return tok.encode, getattr(tok, "decode", None)
        data = json.load(open(tok_path, encoding="utf-8"))
        tokens = data.get("tokens") or []
        vmap = {s: i for i, s in enumerate(tokens)}
        max_len = max((len(s) for s in vmap), default=1)
        def _enc(text):
            ids = []
            i, n = 0, len(text)
            while i < n:
                hit = None
                for L in range(min(max_len, n - i), 0, -1):
                    sub = text[i:i + L]
                    if sub in vmap:
                        hit = (vmap[sub], L)
                        break
                if hit is not None:
                    ids.append(hit[0])
                    i += hit[1]
                else:
                    for bv in text[i].encode("utf-8", errors="ignore"):
                        ids.append(min(vocab - 1, bv if bv >= 2 else 2))
                    i += 1
            return ids
        def _dec(ids):
            return "".join(tokens[i] if 0 <= i < len(tokens) else "" for i in ids)
        return _enc, _dec
    if vocab > 256 and not allow_bytes:
        raise SystemExit("Refusing raw byte encoding into VOCAB=%d; pass --tokenizer vocab.json (or --allow-bytes for smoke)" % vocab)
    return (lambda text: [min(vocab - 1, b if b >= 2 else 2) for b in text.encode("utf-8", errors="ignore")]), None


def _cycle_jsonl(path):
    if not path or not os.path.isfile(path):
        return
    while True:
        with open(path, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                row = json.loads(line)
                txt = (row.get("prompt") or "") + ("\n" if row.get("prompt") and row.get("target") else "") + (row.get("target") or row.get("text") or "")
                if txt.strip():
                    yield txt[:4000]


def _js_stream(local_js_path=""):
    if local_js_path and os.path.isfile(local_js_path):
        yield from _cycle_jsonl(local_js_path)
        return
    try:
        from datasets import load_dataset
        ds = load_dataset("HuggingFaceTB/stack-edu", "JavaScript", split="train", streaming=True)
        for item in ds:
            txt = (item.get("text") or item.get("content") or "")[:4000]
            if len(txt) >= 80:
                yield txt
    except Exception:
        return


def batches(n_tokens, batch, ctx, vocab, enc_fn, threejs_path="", js_path="",
            en_share=0.65, js_share=0.20, threejs_share=0.15, seed=42, check_subword=True):
    from datasets import load_dataset
    ds_en = load_dataset("HuggingFaceFW/fineweb-edu", "sample-10BT", split="train", streaming=True)
    it_en = iter(ds_en)
    it_js = iter(_js_stream(js_path))
    it_3js = iter(_cycle_jsonl(threejs_path)) if (threejs_path and os.path.isfile(threejs_path)) else None
    rng = random.Random(seed)
    buf = []
    seen = 0
    max_tok_seen = 0
    checked = False
    need = batch * (ctx + 1)

    while seen < n_tokens:
        r = rng.random()
        text = ""
        if r < threejs_share and it_3js is not None:
            text = next(it_3js, "")
        elif r < threejs_share + js_share:
            text = next(it_js, "")
        if not text:
            item = next(it_en, None)
            if item is None:
                break
            text = (item.get("text") or "")[:4000]
        if not text:
            continue
        ids = enc_fn(text)
        if ids:
            max_tok_seen = max(max_tok_seen, max(ids))
        buf.extend(ids)
        buf.append(1)
        if check_subword and not checked and len(buf) >= 2048 and vocab > 256:
            checked = True
            if max_tok_seen <= 255:
                raise RuntimeError("Subword assertion failed: max(token_id)=%d <= 255 for VOCAB=%d" % (max_tok_seen, vocab))
        while len(buf) >= need:
            chunk = buf[:need]
            del buf[:need]
            arr = torch.tensor(chunk, dtype=torch.long).view(batch, ctx + 1)
            yield arr[:, :-1], arr[:, 1:]
            seen += batch * ctx
            if seen >= n_tokens:
                return


@torch.no_grad()
def health_probe(model, enc_fn, device, vocab, max_new=32):
    was_train = model.training
    model.eval()
    rep_vals = []
    for p in GOLDEN_PROMPTS:
        ids = enc_fn(p)
        if not ids:
            continue
        cur = torch.tensor([ids[:model.CTX - max_new - 1]], dtype=torch.long, device=device)
        gen = []
        for _ in range(max_new):
            logits, _, _ = model(cur)
            nxt = int(torch.argmax(logits[0, -1, :vocab]).item())
            if nxt == 1:
                break
            gen.append(nxt)
            cur = torch.cat([cur, torch.tensor([[nxt]], dtype=torch.long, device=device)], dim=1)
        rep_vals.append(rep3_rate(gen))
    if was_train:
        model.train()
    return sum(rep_vals) / max(1, len(rep_vals))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tokens", type=int, default=int(os.environ.get("EVELYN_TOKENS", "10000000000")))
    ap.add_argument("--batch", type=int, default=int(os.environ.get("EVELYN_BATCH", "32")))
    ap.add_argument("--vocab", type=int, default=4096)
    ap.add_argument("--ctx", type=int, default=2048)
    ap.add_argument("--tokenizer", default=os.environ.get("EVELYN_TOKENIZER", ""))
    ap.add_argument("--allow-bytes", action="store_true")
    ap.add_argument("--threejs", default=os.environ.get("EVELYN_THREEJS", r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl"))
    ap.add_argument("--js-corpus", default=os.environ.get("EVELYN_JS_CORPUS", ""))
    ap.add_argument("--en-share", type=float, default=0.65)
    ap.add_argument("--js-share", type=float, default=0.20)
    ap.add_argument("--threejs-share", type=float, default=0.15)
    ap.add_argument("--resume", default=os.environ.get("EVELYN_RESUME", "/workspace/out/evelyn_80m_1pass.pt"))
    ap.add_argument("--ckpt", default=os.environ.get("EVELYN_CKPT", "/workspace/out/evelyn_80m_1pass.pt"))
    ap.add_argument("--manifest-out", default="")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()

    drive = os.path.splitdrive(os.path.abspath(a.ckpt))[0].upper()
    if drive == "E:" and not os.environ.get("EVELYN_ALLOW_E"):
        sys.exit("Refusing to write checkpoint onto E: (%s); use G:\\EvelynSmoke or /workspace" % a.ckpt)

    enc_fn, _ = load_subword_encoder(a.tokenizer, a.vocab, allow_bytes=a.allow_bytes)
    tok_sha = sha256_file(a.tokenizer)
    manifest = {
        "vocab": a.vocab, "ctx": a.ctx, "tokens": a.tokens, "batch": a.batch,
        "shares": {"en": a.en_share, "js": a.js_share, "threejs": a.threejs_share},
        "threejs_path": a.threejs, "threejs_sha256": sha256_file(a.threejs),
        "js_corpus": a.js_corpus, "tokenizer": a.tokenizer, "tokenizer_sha256": tok_sha,
        "seed": a.seed,
    }
    man_path = a.manifest_out or (os.path.splitext(a.ckpt)[0] + "_data_manifest.json")
    os.makedirs(os.path.dirname(os.path.abspath(man_path)) or ".", exist_ok=True)
    with open(man_path, "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)
    man_sha = sha256_file(man_path)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = t3.Roy3Torch(a.vocab, a.ctx, 1024, 8, 16, 2816, True, 0, 1,
                          mtp=True, kv_heads=4, relu2=True, rope_base=10000.0).to(device)
    t3.QAT["on"] = True
    model.grad_ckpt = True

    class OptArgs(object):
        optimizer = "muon"
        lr = 3e-3
        muon_lr = 0.02

    opts, nmuon, nadam = t3.build_optimizers(model, OptArgs())
    step = 0
    seen = 0
    if a.resume and os.path.isfile(a.resume):
        ck = torch.load(a.resume, map_location=device)
        model.load_state_dict(ck["model"] if isinstance(ck, dict) and "model" in ck else ck, strict=False)
        if isinstance(ck, dict) and "opts" in ck and len(ck["opts"]) == len(opts):
            for o, sd in zip(opts, ck["opts"]):
                try:
                    o.load_state_dict(sd)
                except Exception:
                    pass
        step = int(ck.get("step", 0)) if isinstance(ck, dict) else 0
        seen = int(ck.get("tokens", 0)) if isinstance(ck, dict) else 0
        print("resumed %s step=%d tokens=%d" % (a.resume, step, seen), flush=True)

    total_steps = max(1, a.tokens // max(1, a.batch * a.ctx))
    model.train()
    print("stream tokens=%d batch=%d total_steps=%d muon=%d adam=%d" % (a.tokens, a.batch, total_steps, nmuon, nadam), flush=True)
    bad_rep = 0
    try:
        stream = batches(
            a.tokens - seen, a.batch, a.ctx, a.vocab, enc_fn,
            threejs_path=a.threejs, js_path=a.js_corpus,
            en_share=a.en_share, js_share=a.js_share, threejs_share=a.threejs_share,
            seed=a.seed, check_subword=bool(a.tokenizer),
        )
        for x, y in stream:
            x, y = x.to(device), y.to(device)
            mult = wsd_mult(step, total_steps)
            for o in opts:
                o.zero_grad(set_to_none=True)
                for g in o.param_groups:
                    g["lr"] = g["base_lr"] * mult
            with torch.autocast("cuda", dtype=torch.bfloat16) if device == "cuda" else torch.no_grad():
                logits, _, mtp = model(x, want_mtp=True)
            loss = F.cross_entropy(logits.float().reshape(-1, a.vocab), y.reshape(-1))
            if mtp is not None:
                loss = loss + 0.3 * F.cross_entropy(mtp.float().reshape(-1, a.vocab), y[:, 1:].reshape(-1))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            for o in opts:
                o.step()
            seen += int(x.numel())
            step += 1
            if step == 1 or step % 20 == 0:
                print("stream step %d/%d tokens %d loss %.4f lr_x %.3f" % (step, total_steps, seen, float(loss), mult), flush=True)
            if step % 500 == 0:
                r3 = health_probe(model, enc_fn, device, a.vocab)
                val_bpb = float(loss.detach()) / math.log(2.0)
                print("HEALTH step=%d val_bpb=%.4f rep3=%.4f" % (step, val_bpb, r3), flush=True)
                if r3 > 0.35:
                    bad_rep += 1
                    if bad_rep >= 2:
                        print("ABORT_COLLAPSE rep3=%.4f for 2 consecutive checks" % r3, flush=True)
                        break
                else:
                    bad_rep = 0
            if step % 50 == 0:
                torch.save({
                    "model": model.state_dict(),
                    "opts": [o.state_dict() for o in opts],
                    "step": step, "tokens": seen,
                    "rng": torch.get_rng_state(),
                    "manifest_sha256": man_sha, "tokenizer_sha256": tok_sha,
                }, a.ckpt)
    finally:
        torch.save({
            "model": model.state_dict(),
            "opts": [o.state_dict() for o in opts],
            "step": step, "tokens": seen,
            "rng": torch.get_rng_state(),
            "manifest_sha256": man_sha, "tokenizer_sha256": tok_sha,
        }, a.ckpt)
        print("saved %s step %d tokens %d" % (a.ckpt, step, seen), flush=True)


if __name__ == "__main__":
    main()
