"""Train many .tlora cartridges from a loaded ROY3 model or checkpoint.

The base weights stay frozen (loaded directly from base.roy3 so PyTorch forward
matches js/evelyn_roy3.js quantized weights 1:1, or from a .pt checkpoint).
Includes PaLM z-loss (1e-4), warmup + cosine LR decay, weight decay, and
validation-split best-checkpoint early stopping.

Usage:
  python tools/train_many_loras.py <dir> <resume.pt|base.roy3|-> <base.roy3> <out_dir> [epochs]
    [--tokenizer vocab.json] [--seed 42] [--weight-decay 0.01] [--dropout 0.05]
    [--val-frac 0.1] [--z-loss 1e-4] [--force-pinned] [--only name1,name2]
"""
import argparse, json, math, os, random, sys, time, zlib
import torch
import torch.nn.functional as F
import train_roy3 as t3
import train_roy3_continual as tc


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


def make_encoder(tokenizer_path=None, vocab=4096):
    if tokenizer_path:
        tok = t3.load_tokenizer(tokenizer_path) if hasattr(t3, "load_tokenizer") else None
        if tok is not None:
            return lambda text: tok.encode(text)
        data = json.load(open(tokenizer_path, encoding="utf-8"))
        if isinstance(data, dict) and "tokens" in data:
            vocab_map = {s: i for i, s in enumerate(data["tokens"])}
            max_len = max((len(s) for s in vocab_map), default=1)
            def _enc(text):
                ids, i, n = [], 0, len(text)
                while i < n:
                    hit = None
                    for L in range(min(max_len, n - i), 0, -1):
                        sub = text[i:i + L]
                        if sub in vocab_map:
                            hit = (vocab_map[sub], L)
                            break
                    if hit is not None:
                        ids.append(hit[0]); i += hit[1]
                    else:
                        for bv in text[i].encode("utf-8", errors="ignore"):
                            ids.append(min(vocab - 1, bv if bv >= 2 else 2))
                        i += 1
                return ids
            return _enc
    return lambda text: t3.encode_tokens(text, vocab)


def enc(text, vocab=4096):
    return t3.encode_tokens(text, vocab)


def load_rows(path, encoder=None, max_target=160, ctx=2048, vocab=4096):
    encode_fn = encoder or (lambda s: enc(s, vocab))
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    samples = []
    max_tok = 0
    for r in rows:
        p = encode_fn(r["prompt"])
        t = encode_fn(r["target"])[:max_target]
        seq = (p + [1] + t + [1])[:ctx + 1]
        if seq:
            max_tok = max(max_tok, max(seq))
        samples.append((seq, len(p) + 1))
    if encoder is not None and vocab > 256 and samples and max_tok <= 255:
        raise ValueError("Tokenizer produced only byte-range IDs (max=%d) for vocab=%d" % (max_tok, vocab))
    return samples


def strip_lora(model):
    for blk in model.blocks:
        for name in list(blk._modules):
            if name.startswith("lora_"):
                del blk._modules[name]


def batch(samples, device):
    n = max(len(s[0]) for s in samples) - 1
    x = torch.zeros(len(samples), n, dtype=torch.long, device=device)
    y = torch.full((len(samples), n), -100, dtype=torch.long, device=device)
    for b, (seq, start) in enumerate(samples):
        sl = min(len(seq) - 1, n)
        x[b, :sl] = torch.tensor(seq[:sl], device=device)
        y[b, :sl] = torch.tensor(seq[1:sl + 1], device=device)
        y[b, :max(0, min(start - 1, sl))] = -100
    return x, y


def _lora_state(model):
    out = {}
    for bi, blk in enumerate(model.blocks):
        for name, mod in blk.named_modules():
            if name.startswith("lora_"):
                for pn, p in mod.named_parameters():
                    out[(bi, name, pn)] = p.detach().cpu().clone()
    return out


def _load_lora_state(model, state):
    with torch.no_grad():
        for bi, blk in enumerate(model.blocks):
            for name, mod in blk.named_modules():
                if name.startswith("lora_"):
                    for pn, p in mod.named_parameters():
                        k = (bi, name, pn)
                        if k in state:
                            p.copy_(state[k].to(p.device, dtype=p.dtype))


def _eval_loss(model, samples, device, vocab=4096, bs=8):
    if not samples:
        return None
    model.eval()
    total, steps = 0.0, 0
    use_amp = str(device).startswith("cuda")
    with torch.no_grad():
        for i in range(0, len(samples), bs):
            x, y = batch(samples[i:i + bs], device)
            if use_amp:
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    logits, _, _ = model(x)
            else:
                logits, _, _ = model(x)
            loss = F.cross_entropy(logits.float().reshape(-1, vocab), y.reshape(-1), ignore_index=-100)
            total += float(loss.item())
            steps += 1
    model.train()
    return total / max(1, steps)


def _cosine_lr(base_lr, step, total_steps, warmup_frac=0.10, min_mult=0.05):
    if total_steps <= 1:
        return base_lr
    warm = max(1, int(total_steps * warmup_frac))
    if step < warm:
        return base_lr * float(step + 1) / float(warm)
    prog = float(step - warm) / float(max(1, total_steps - warm))
    prog = min(1.0, max(0.0, prog))
    mult = min_mult + 0.5 * (1.0 - min_mult) * (1.0 + math.cos(math.pi * prog))
    return base_lr * mult


def train_one(model, samples, device, epochs=16, lr=1e-3, weight_decay=0.01,
              seed=42, val_frac=0.10, bs=8, dropout=0.0, patience=6, z_loss=1e-4):
    vocab = int(getattr(model, "VOCAB", 4096))
    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=lr, weight_decay=weight_decay)

    rng_split = random.Random(seed)
    idx = list(range(len(samples)))
    rng_split.shuffle(idx)
    if val_frac > 0 and len(samples) >= 20:
        n_val = max(2, int(len(samples) * val_frac))
        val_samples = [samples[k] for k in idx[:n_val]]
        train_samples = [samples[k] for k in idx[n_val:]]
    else:
        val_samples = []
        train_samples = [samples[k] for k in idx]

    steps_per_ep = max(1, (len(train_samples) + bs - 1) // bs)
    total_steps = max(1, epochs * steps_per_ep)
    use_amp = str(device).startswith("cuda")

    for blk in model.blocks:
        for name, mod in blk.named_modules():
            if name.startswith("lora_"):
                mod.dropout = float(dropout or 0.0)

    model.train()
    gstep = 0
    best_val = float("inf")
    best_state = None
    bad_eps = 0
    last = None
    try:
        for ep in range(epochs):
            ep_order = list(train_samples)
            random.Random(seed + ep * 1009).shuffle(ep_order)
            total, steps = 0.0, 0
            for i in range(0, len(ep_order), bs):
                chunk = ep_order[i:i + bs]
                cur_lr = _cosine_lr(lr, gstep, total_steps)
                for pg in opt.param_groups:
                    pg["lr"] = cur_lr
                x, y = batch(chunk, device)
                opt.zero_grad(set_to_none=True)
                if use_amp:
                    with torch.autocast("cuda", dtype=torch.bfloat16):
                        logits, _, _ = model(x)
                else:
                    logits, _, _ = model(x)
                flat_l = logits.float().reshape(-1, vocab)
                flat_y = y.reshape(-1)
                loss = F.cross_entropy(flat_l, flat_y, ignore_index=-100)
                if z_loss and z_loss > 0:
                    vm = flat_y != -100
                    if bool(vm.any()):
                        lz = torch.logsumexp(flat_l[vm], dim=-1)
                        loss = loss + float(z_loss) * torch.mean(lz * lz)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                opt.step()
                total += float(loss.item())
                steps += 1
                gstep += 1
            last = total / max(1, steps)
            if val_samples:
                vloss = _eval_loss(model, val_samples, device, vocab=vocab, bs=bs)
                if vloss is not None and vloss < best_val - 1e-4:
                    best_val = vloss
                    best_state = _lora_state(model)
                    bad_eps = 0
                    if vloss < 8e-4:
                        break
                else:
                    bad_eps += 1
                    if patience and bad_eps >= patience:
                        break
        if best_state is not None:
            _load_lora_state(model, best_state)
    finally:
        for blk in model.blocks:
            for name, mod in blk.named_modules():
                if name.startswith("lora_"):
                    mod.dropout = 0.0
    return best_val if best_state is not None else last


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("root")
    ap.add_argument("resume")
    ap.add_argument("base_roy3")
    ap.add_argument("out_dir")
    ap.add_argument("epochs", nargs="?", type=int, default=16)
    ap.add_argument("--tokenizer", default=None)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--weight-decay", type=float, default=0.01)
    ap.add_argument("--dropout", type=float, default=0.05)
    ap.add_argument("--val-frac", type=float, default=0.10)
    ap.add_argument("--z-loss", type=float, default=1e-4)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--cuda-device", type=int, default=-1)
    ap.add_argument("--force-pinned", action="store_true")
    ap.add_argument("--only", default="")
    a = ap.parse_args()

    os.makedirs(a.out_dir, exist_ok=True)
    device = ("cuda:%d" % a.cuda_device) if (torch.cuda.is_available() and a.cuda_device >= 0) else pick_best_cuda()

    # Load exact quantized ROY3 weights directly so forward pass matches js/evelyn_roy3.js 1:1
    t3.QAT["on"] = False
    t3.SDPA["on"] = True
    model = tc.load_roy3_weights(a.base_roy3, device)
    model.grad_ckpt = True
    if a.resume and a.resume != "-" and a.resume != a.base_roy3 and str(a.resume).endswith(".pt") and os.path.isfile(a.resume):
        ck = torch.load(a.resume, map_location=device)
        model.load_state_dict(ck["model"] if isinstance(ck, dict) and "model" in ck else ck, strict=False)
        t3.QAT["on"] = True

    base_crc = zlib.crc32(open(a.base_roy3, "rb").read()) & 0xFFFFFFFF
    model.base_crc = base_crc
    encoder = make_encoder(a.tokenizer, vocab=model.VOCAB) if a.tokenizer else None
    manifest = json.load(open(os.path.join(a.root, "manifest.json"), encoding="utf-8"))
    only_set = set(s.strip() for s in a.only.split(",") if s.strip()) if a.only else None
    print("loaded %s on %s (D=%d L=%d VOCAB=%d CTX=%d) crc %08x cartridges %d tokenizer %s" % (
        a.base_roy3, device, model.D, model.L, model.VOCAB, model.CTX, base_crc, len(manifest), a.tokenizer or "bytes"), flush=True)

    for idx_c, item in enumerate(manifest):
        name = item["name"]
        if only_set is not None and name not in only_set:
            continue
        dest = os.path.join(a.out_dir, name + ".tlora")
        if item.get("pin") and os.path.isfile(dest) and not a.force_pinned:
            print("PINNED %s kept at %s" % (name, dest), flush=True)
            continue
        rank = int(item.get("rank", 8))
        alpha = float(item.get("alpha", 2.0 * rank))
        ep = int(item.get("epochs", a.epochs))
        lr = float(item.get("lr", 1e-3))
        default_max_tgt = 512 if (name.startswith("html") or name.startswith("coding") or name.startswith("threejs")) else 160
        max_tgt = int(item.get("max_target", default_max_tgt))
        wd = float(item.get("weight_decay", a.weight_decay))
        drop = float(item.get("dropout", a.dropout))

        strip_lora(model)
        t3.attach_lora(model, rank, alpha)
        model.lora_id = name
        model.lora_loop_control = item.get("loopControl") or None
        for p in model.parameters():
            p.requires_grad_(False)
        for blk in model.blocks:
            for mod_name, mod in blk.named_modules():
                if mod_name.startswith("lora_"):
                    for p in mod.parameters():
                        p.requires_grad_(True)
        samples = load_rows(os.path.join(a.root, item["train"]), encoder=encoder, max_target=max_tgt, ctx=model.CTX, vocab=model.VOCAB)
        vram_gb = 0.0
        if str(device).startswith("cuda"):
            try:
                dev_idx = int(str(device).split(":")[1]) if ":" in str(device) else 0
                vram_gb = torch.cuda.get_device_properties(dev_idx).total_memory / (1024.0 ** 3)
            except Exception:
                vram_gb = 24.0
        model.grad_ckpt = bool(max_tgt > 900 and vram_gb < 40.0)
        eff_bs = a.batch * 2 if (max_tgt <= 300 and vram_gb >= 20.0) else a.batch
        t0 = time.time()
        loss = train_one(
            model, samples, device,
            epochs=ep, lr=lr, weight_decay=wd,
            seed=a.seed + idx_c * 31, val_frac=a.val_frac, bs=eff_bs, dropout=drop, z_loss=a.z_loss,
        )
        t3.export_lora_file(model, dest)
        print("CARTRIDGE %s r=%d ep=%d rows=%d max_tgt=%d loss=%.4f bytes=%d sec=%.1f" % (
            name, rank, ep, len(samples), max_tgt, loss, os.path.getsize(dest), time.time() - t0), flush=True)
    print("MANY_DONE", flush=True)


if __name__ == "__main__":
    main()
