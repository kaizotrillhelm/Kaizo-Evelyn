"""Path B: BitNet distillation of a small pretrained model into 1.58-bit + a looped middle block.
Optional. Needs torch and transformers, and EVELYN_DATA_DISK or HF_HOME off a full E: drive.
--self-test checks the flag wiring and writes a tiny manifest without a download.
"""
import argparse, json, os, sys


def ternarize(row):
    """BitNet 1.58: one scale per row, weights in {-1, 0, +1}."""
    if not row:
        return 1.0, []
    scale = sum(abs(float(x)) for x in row) / float(len(row))
    if scale < 1e-8:
        scale = 1e-8
    out = []
    for x in row:
        v = float(x) / scale
        if v > 0.5:
            out.append(1)
        elif v < -0.5:
            out.append(-1)
        else:
            out.append(0)
    return scale, out


def disk_ok():
    home = os.environ.get("HF_HOME") or os.environ.get("EVELYN_DATA_DISK") or ""
    if not home:
        return False
    drive = os.path.splitdrive(os.path.abspath(home))[0].upper()
    return drive != "E:"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="HuggingFaceTB/SmolLM2-135M")
    ap.add_argument("--vision", choices=("drop", "freeze", "train"), default="drop",
                    help="drop=text-only (default for the 0.8 job). freeze/train reserved; not used when base is already text-only.")
    ap.add_argument("--prune-vocab", type=int, default=8192)
    ap.add_argument("--prune-keep-ids", default="", help="json file: list of token ids to keep, length == --prune-vocab. Frequency keep-list for Three.js / English. Without this, rows 0..n-1 are kept (SmolLM path).")
    ap.add_argument("--data", default="",
                    help="prompt/target jsonl. For Evelyn jobs while the Three.js rule is on, pass "
                         "G:/EvelynSmoke/qwen08_prework/sft/threejs_pairs.jsonl (or /workspace/qwen08/sft/threejs_pairs.jsonl).")
    ap.add_argument("--tokens", type=int, default=0)
    ap.add_argument("--subln", action="store_true")
    ap.add_argument("--bitnet-158", action="store_true")
    ap.add_argument("--loop-middle", default="10:20")
    ap.add_argument("--train-loops", type=int, default=3,
                    help="How many times to run the middle-block DeepLoop pass (default 3).")
    ap.add_argument("--deeploop", action="store_true")
    ap.add_argument("--rope-base", type=float, default=100000.0)
    ap.add_argument("--fim", action="store_true")
    ap.add_argument("--bf16", action="store_true")
    ap.add_argument("--compile", action="store_true")
    ap.add_argument("--distill-temp", type=float, default=5.0)
    ap.add_argument("--distill-lambda", type=float, default=1.0)
    ap.add_argument("--distill-gamma", type=float, default=2.0)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--min-lr", type=float, default=3e-5)
    ap.add_argument("--grad-accum", type=int, default=1)
    ap.add_argument("--rel-stride", type=int, default=4, help="Strided token slice for MiniLM relation KL (saves O(T^2) compute)")
    ap.add_argument("--no-rel", action="store_true", help="Disable QKVTap relation loss during stage-1 BitNet recovery")
    ap.add_argument("--allow-unmapped-prune", action="store_true", help="Allow 0..n-1 vocab truncation without --prune-keep-ids (not recommended)")
    ap.add_argument("--checkpoint", default="")
    ap.add_argument("--resume", default="")
    ap.add_argument("--out-gguf", default="")
    ap.add_argument("--out-roy3", default="")
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--gpu-queue", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--ctx", type=int, default=1024)
    a = ap.parse_args()
    plan = {
        "base": a.base,
        "vision": a.vision,
        "prune_vocab": a.prune_vocab,
        "tokens": a.tokens,
        "subln": a.subln,
        "bitnet_158": a.bitnet_158,
        "loop_middle": a.loop_middle,
        "train_loops": a.train_loops,
        "deeploop": a.deeploop,
        "rope_base": a.rope_base,
        "distill_temp": a.distill_temp,
        "data": a.data,
        "note": "Middle-block DeepLoop keeps pass 1 close to the teacher. Pass 2 refines. Vocab prune drops unused tokens before the 1.58-bit export. vision=drop for the 0.8 text-only job.",
    }
    if a.self_test or (a.smoke and not a.tokens):
        scale, bits = ternarize([1.0, 0.1, -1.0, 0.0])
        if bits != [1, 0, -1, 0]:
            sys.exit("ternary quantizer drifted: %s" % bits)
        plan["ternary_ok"] = True
        plan["ternary_scale"] = scale
        print(json.dumps(plan))
        return 0
    if not disk_ok():
        sys.exit("Set HF_HOME or EVELYN_DATA_DISK to a disk that is not E: before a BitDistill download.")
    if a.tokens <= 0:
        sys.exit("BitDistill training needs --tokens. --self-test checks the quantizer without a download.")
    # Standing rule (2026-11-25): default to the CCORE Three.js / scenes / GLB mix when --data is empty.
    if not a.data:
        candidates = []
        root = os.environ.get("EVELYN_DATA_DISK") or ""
        if root:
            candidates.append(os.path.join(root, "qwen08_prework", "sft", "threejs_pairs.jsonl"))
        candidates.append("/workspace/qwen08/sft/threejs_pairs.jsonl")
        candidates.append(r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl")
        for c in candidates:
            if c and os.path.isfile(c):
                a.data = c
                print("DATA default threejs mix %s" % c, flush=True)
                break
        if not a.data:
            sys.exit(
                "Evelyn Three.js rule is on: pass --data to threejs_pairs.jsonl "
                "(Scenes + Scenes-v2 + GLB-Assets), or place it under EVELYN_DATA_DISK/qwen08_prework/sft/."
            )
    return train(a, plan)


def ste_ternary(w):
    """BitNet 1.58 straight-through: forward is {-scale, 0, +scale}, backward sees w."""
    import torch
    scale = w.abs().mean(dim=1, keepdim=True).clamp(min=1e-8)
    q = w / scale
    hard = torch.where(q > 0.5, torch.ones_like(q), torch.where(q < -0.5, -torch.ones_like(q), torch.zeros_like(q)))
    return w + (hard * scale - w).detach()


# BitNet targets: plain attn/MLP (SmolLM) plus Qwen3.5 Gated DeltaNet projections.
TERNARY_LINEAR_SUFFIXES = (
    "q_proj", "k_proj", "v_proj", "o_proj",
    "gate_proj", "up_proj", "down_proj",
    "in_proj_qkv", "in_proj_z", "in_proj_a", "in_proj_b", "out_proj",
)


def install_ternary(model):
    import torch.nn as nn
    import torch.nn.functional as F
    n = 0
    for name, mod in model.named_modules():
        if not isinstance(mod, nn.Linear) or not any(name.endswith(s) for s in TERNARY_LINEAR_SUFFIXES):
            continue
        def forward(x, _m=mod):
            w = ste_ternary(_m.weight)
            if w.dtype != x.dtype:
                w = w.to(dtype=x.dtype)
            bias = _m.bias if _m.bias is None or _m.bias.dtype == x.dtype else _m.bias.to(dtype=x.dtype)
            return F.linear(x, w, bias)
        mod.forward = forward
        n += 1
    return n


def load_keep_ids(path, n, vocab_size):
    """Return a length-n list of source token ids, or None for the old 0..n-1 cut."""
    if not path:
        return None
    ids = json.load(open(path, encoding="utf-8"))
    if isinstance(ids, dict):
        ids = ids.get("ids") or ids.get("keep_ids") or []
    ids = [int(x) for x in ids]
    if len(ids) != n:
        raise SystemExit("prune-keep-ids has %d entries, need %d" % (len(ids), n))
    if any(i < 0 or i >= vocab_size for i in ids):
        raise SystemExit("prune-keep-ids has an id outside 0..%d" % (vocab_size - 1))
    if len(set(ids)) != n:
        raise SystemExit("prune-keep-ids has duplicate ids")
    return ids


def prune_vocab(model, n, keep_ids=None):
    import torch
    import torch.nn as nn
    emb = model.get_input_embeddings()
    n = min(n, emb.weight.shape[0])
    if keep_ids is None:
        keep_ids = list(range(n))
    idx = torch.tensor(keep_ids, dtype=torch.long)
    # nn.Embedding/Linear default to float32; build weights in the base dtype (bf16 on Qwen).
    rows = emb.weight.data.index_select(0, idx).to(dtype=emb.weight.dtype).contiguous()
    new_emb = nn.Embedding(n, emb.embedding_dim)
    new_emb.weight = nn.Parameter(rows)
    model.set_input_embeddings(new_emb)
    head = model.get_output_embeddings()
    if head is not None and getattr(head, "weight", None) is not None and head.weight.shape[0] >= max(keep_ids) + 1:
        w = head.weight.data.index_select(0, idx).to(dtype=head.weight.dtype).contiguous()
        new_head = nn.Linear(head.in_features, n, bias=head.bias is not None)
        new_head.weight = nn.Parameter(w)
        if head.bias is not None:
            new_head.bias = nn.Parameter(head.bias.data.index_select(0, idx).to(dtype=head.bias.dtype).contiguous())
        model.set_output_embeddings(new_head)
    model.config.vocab_size = n
    model._evelyn_keep_ids = list(keep_ids)
    return n


def _layer_hidden(layer, hidden, mask, pos, pos_emb):
    """One decoder layer. Qwen3.5 requires position_embeddings=(cos,sin); SmolLM often does not."""
    kwargs = {"position_ids": pos, "use_cache": False, "cache": None}
    if mask is not None:
        kwargs["attention_mask"] = mask
    if pos_emb is not None:
        kwargs["position_embeddings"] = pos_emb
    try:
        out = layer(hidden, **kwargs)
    except TypeError:
        kwargs.pop("cache", None)
        try:
            out = layer(hidden, **kwargs)
        except TypeError:
            kwargs.pop("use_cache", None)
            kwargs.pop("position_embeddings", None)
            out = layer(hidden, attention_mask=mask, position_ids=pos)
    return out[0] if isinstance(out, tuple) else out


def forward_student(model, ids, loop, nloops, deeploop, subln):
    """Manual stack with optional DeepLoop over middle layers.

    Works for SmolLM-style CausalLMs and Qwen3.5 text (`Qwen3_5ForCausalLM`):
    both expose model.model.{embed_tokens,layers,norm,rotary_emb} and lm_head.
    Pass 1 runs every layer; pass 2+ re-runs only [lo, hi) with a 1/sqrt(k) residual
    blend when --deeploop is set. SubLN (if installed) sits before each layer call.
    """
    import math
    import torch
    base = model.model
    hidden = base.embed_tokens(ids)
    # Match layer weight dtype (bf16). Pruned embeddings or SubLN can drift to float32.
    try:
        layer0 = base.layers[0]
        ref = next(layer0.parameters())
        if hidden.dtype != ref.dtype:
            hidden = hidden.to(dtype=ref.dtype)
    except StopIteration:
        pass
    b, t, _d = hidden.shape
    pos = torch.arange(t, device=ids.device).unsqueeze(0).expand(b, t)
    # Qwen3.5 hybrid layers build their own causal behaviour; a dense additive
    # 4D mask breaks linear-attn. SmolLM still accepts None or a 4D mask.
    mask = None
    model_type = str(getattr(model.config, "model_type", "") or "")
    if model_type not in ("qwen3_5_text", "qwen3_5") and "qwen3_5" not in model_type:
        mask = torch.full((b, 1, t, t), torch.finfo(hidden.dtype).min, device=hidden.device, dtype=hidden.dtype)
        mask = torch.triu(mask, diagonal=1)
    pos_emb = None
    rotary = getattr(base, "rotary_emb", None)
    if rotary is not None:
        try:
            pos_emb = rotary(hidden, pos)
        except TypeError:
            try:
                pos_emb = rotary(hidden, position_ids=pos)
            except TypeError:
                pos_emb = None
    lo, hi = loop
    norm = getattr(model, "_subln", None) if subln else None
    for k in range(nloops):
        scale = (1.0 / math.sqrt(k + 1)) if (deeploop and k > 0) else 1.0
        for i, layer in enumerate(base.layers):
            if k > 0 and not (lo <= i < hi):
                continue
            h0 = hidden
            if norm is not None:
                hidden = norm(hidden).to(dtype=h0.dtype)
            h2 = _layer_hidden(layer, hidden, mask, pos, pos_emb)
            if k > 0 and deeploop:
                hidden = h0 + scale * (h2 - h0)
            else:
                hidden = h2
            if hidden.dtype != h0.dtype:
                hidden = hidden.to(dtype=h0.dtype)
    hidden = base.norm(hidden)
    return model.lm_head(hidden)


def install_per_layer_subln(model, device, dtype):
    """Per-layer SubLN before o_proj and down_proj (matching BitDistill paper)."""
    import torch.nn as nn
    count = 0
    for name, mod in model.named_modules():
        if isinstance(mod, nn.Linear) and (name.endswith("o_proj") or name.endswith("down_proj")):
            in_f = mod.in_features
            ln = nn.RMSNorm(in_f, eps=1e-5).to(device=device, dtype=dtype)
            mod.add_module("_subln", ln)
            orig_fwd = mod.forward
            def _wrap(x, _ln=ln, _f=orig_fwd):
                return _f(_ln(x).to(dtype=x.dtype))
            mod.forward = _wrap
            count += 1
    return count


def compute_kl_loss(s_logits, t_logits, temp):
    """True per-token mean KL divergence (fixes 1024x [B, T, V] batchmean bug)."""
    import torch.nn.functional as F
    n = s_logits.shape[-1]
    t = max(0.1, float(temp))
    log_p = F.log_softmax(s_logits.float().reshape(-1, n) / t, dim=-1)
    q = F.softmax(t_logits.float().reshape(-1, n) / t, dim=-1)
    return F.kl_div(log_p, q, reduction="batchmean") * (t * t)


def wsd_lr(base_lr, min_lr, step, total_steps, warm_frac=0.03, cool_frac=0.20):
    if total_steps <= 1:
        return base_lr
    warm = max(1, int(total_steps * warm_frac))
    cool = max(1, int(total_steps * cool_frac))
    if step < warm:
        return base_lr * float(step + 1) / float(warm)
    if step >= total_steps - cool:
        rem = max(0, total_steps - step)
        frac = float(rem) / float(cool)
        return min_lr + (base_lr - min_lr) * frac
    return base_lr


def _map_ids(ids, vocab_n, keep_ids):
    """Remap raw tokenizer ids into the pruned 0..vocab_n-1 space when a keep-list is set."""
    if not keep_ids:
        return [i if i < vocab_n else 0 for i in ids]
    inv = getattr(_map_ids, "_inv", None)
    if inv is None or getattr(_map_ids, "_keep_sig", None) != (vocab_n, len(keep_ids), keep_ids[0], keep_ids[-1]):
        inv = {src: i for i, src in enumerate(keep_ids)}
        _map_ids._inv = inv
        _map_ids._keep_sig = (vocab_n, len(keep_ids), keep_ids[0], keep_ids[-1])
    return [inv[i] if i in inv else 0 for i in ids]


def _batches(tokenizer, n_tokens, batch, ctx, vocab_n, data_path="", keep_ids=None):
    """Stream FineWeb by default, or cycle a prompt/target jsonl when --data is set."""
    import torch
    buf = []
    seen = 0
    docs = 0
    eos = tokenizer.eos_token_id or 0
    need = batch * (ctx + 1)

    def push_text(text):
        nonlocal docs, buf
        docs += 1
        ids = tokenizer.encode(text, add_special_tokens=False)
        ids = _map_ids(ids, vocab_n, keep_ids)
        buf.extend(ids)
        if keep_ids:
            buf.append(_map_ids([eos], vocab_n, keep_ids)[0])
        else:
            buf.append(eos if eos < vocab_n else 0)

    def drain():
        nonlocal buf, seen
        while len(buf) >= need and seen < n_tokens:
            chunk = buf[:need]
            del buf[:need]
            arr = torch.tensor(chunk, dtype=torch.long).view(batch, ctx + 1)
            seen += batch * ctx
            yield arr[:, :-1], arr[:, 1:]

    if data_path and os.path.isfile(data_path):
        print("DATA jsonl %s" % data_path, flush=True)
        while seen < n_tokens:
            with open(data_path, encoding="utf-8") as f:
                for line in f:
                    row = json.loads(line)
                    text = (row.get("prompt") or "") + (row.get("target") or "")
                    if not text.strip():
                        continue
                    push_text(text)
                    for batch_xy in drain():
                        yield batch_xy
                        if seen >= n_tokens:
                            return
            print("DATA epoch wrap docs %d tokens %d" % (docs, seen), flush=True)
        return

    from datasets import load_dataset
    ds = load_dataset("HuggingFaceFW/fineweb-edu", "sample-10BT", split="train", streaming=True)
    for item in ds:
        text = (item.get("text") or "")[:3000]
        if not text.strip():
            continue
        push_text(text)
        for batch_xy in drain():
            yield batch_xy
            if seen >= n_tokens:
                return


def relation_probs(x):
    """MiniLMv2 relation: softmax of the scaled dot-product of one attention vector with itself."""
    import math
    import torch
    x = x.float()
    logits = torch.matmul(x, x.transpose(-1, -2)) / math.sqrt(x.size(-1))
    return torch.softmax(logits, dim=-1)


def relation_kl(teacher_x, student_x):
    """Mean per-position KL of teacher relation rows against student relation rows."""
    import torch
    teacher = relation_probs(teacher_x).detach()
    student = relation_probs(student_x)
    kl = (teacher * (teacher.clamp_min(1e-8).log() - student.clamp_min(1e-8).log())).sum(dim=-1)
    return kl.mean()


class QKVTap(object):
    """Keeps the last layer's query, key and value projections from one forward."""

    def __init__(self, attn):
        self.q = self.k = self.v = None
        self.hooks = [
            attn.q_proj.register_forward_hook(self._save("q")),
            attn.k_proj.register_forward_hook(self._save("k")),
            attn.v_proj.register_forward_hook(self._save("v")),
        ]

    def _save(self, slot):
        def fn(mod, inp, out):
            setattr(self, slot, out)
        return fn

    def triple(self):
        return (self.q, self.k, self.v)

    def close(self):
        for hook in self.hooks:
            hook.remove()


def last_attention(model):
    return model.model.layers[-1].self_attn


def attention_relation_loss(teacher_qkv, student_qkv):
    """Single-layer MiniLM relation loss, averaged over query, key and value."""
    total = None
    n = 0
    for teacher_x, student_x in zip(teacher_qkv, student_qkv):
        if teacher_x is None or student_x is None or teacher_x.shape != student_x.shape:
            continue
        part = relation_kl(teacher_x, student_x)
        total = part if total is None else total + part
        n += 1
    if n == 0:
        return None
    return total / float(n)


def train(a, plan):
    import copy
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
    from transformers import AutoModelForCausalLM, AutoTokenizer
    os.environ.setdefault("HF_HOME", os.environ.get("EVELYN_DATA_DISK") or "/workspace/hf_cache")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if a.bf16 and device == "cuda" else torch.float32
    tok = AutoTokenizer.from_pretrained(a.base)
    load_kw = {"torch_dtype": dtype}
    if device == "cuda":
        load_kw["attn_implementation"] = "sdpa"
    try:
        student = AutoModelForCausalLM.from_pretrained(a.base, **load_kw)
    except TypeError:
        load_kw.pop("attn_implementation", None)
        student = AutoModelForCausalLM.from_pretrained(a.base, **load_kw)
    orig_vocab = student.get_input_embeddings().weight.shape[0]
    if a.prune_vocab and a.prune_vocab < orig_vocab and not a.prune_keep_ids and not a.allow_unmapped_prune:
        raise SystemExit(
            "Refusing to truncate vocab %d -> %d without --prune-keep-ids (maps OOV to token 0). "
            "Pass a frequency keep-list or --prune-vocab 0 to keep full vocab." % (orig_vocab, a.prune_vocab)
        )
    keep = load_keep_ids(a.prune_keep_ids, a.prune_vocab, orig_vocab) if a.prune_keep_ids else None
    n = prune_vocab(student, a.prune_vocab or orig_vocab, keep_ids=keep) if (a.prune_vocab and a.prune_vocab < orig_vocab) else orig_vocab
    if keep is not None:
        print("prune keep-list %d ids from %s" % (len(keep), a.prune_keep_ids), flush=True)
    # Teacher matches the pruned student so logits stay n-wide.
    teacher = copy.deepcopy(student).to(device).eval()
    for p in teacher.parameters():
        p.requires_grad_(False)
    student.to(device=device, dtype=dtype)
    n_subln = install_per_layer_subln(student, device, dtype) if a.subln else 0
    n_lin = install_ternary(student) if a.bitnet_158 else 0
    if a.compile and device == "cuda" and hasattr(torch, "compile"):
        student = torch.compile(student)
        teacher = torch.compile(teacher)
    lo, hi = [int(x) for x in str(a.loop_middle).split(":")]
    n_layers = len(student.model.layers)
    if not (0 <= lo < hi <= n_layers):
        raise SystemExit("loop-middle %s out of range for %d layers" % (a.loop_middle, n_layers))
    plan["embedding_rows_kept"] = n
    plan["orig_vocab"] = orig_vocab
    plan["ternary_linears"] = n_lin
    plan["per_layer_subln"] = n_subln
    plan["n_layers"] = n_layers
    plan["model_type"] = str(getattr(student.config, "model_type", ""))
    plan["loaded_params"] = sum(p.numel() for p in student.parameters())
    plan["attention_relation"] = "off" if a.no_rel else ("minilm-last-layer-stride-%d" % max(1, int(a.rel_stride)))
    plan["keep_ids"] = keep
    require_manual = bool(a.deeploop and a.train_loops > 1)
    use_manual = require_manual or (a.train_loops > 1)
    out_dir = a.out_dir or os.path.dirname(a.checkpoint or a.out_roy3 or ".") or "."
    os.makedirs(out_dir, exist_ok=True)
    if keep is not None:
        with open(os.path.join(out_dir, "tokenizer_map.json"), "w", encoding="utf-8") as mf:
            json.dump({"base": a.base, "orig_vocab": orig_vocab, "vocab": n, "keep_ids": keep}, mf)
    step = 0
    seen = 0
    if a.resume and os.path.isfile(a.resume):
        ck = torch.load(a.resume, map_location=device)
        student.load_state_dict(ck["model"], strict=False)
        step = int(ck.get("step") or 0)
        seen = int(ck.get("tokens") or 0)
        print("resumed %s step %d tokens %d" % (a.resume, step, seen), flush=True)
    opt = torch.optim.AdamW([p for p in student.parameters() if p.requires_grad], lr=a.lr, weight_decay=0.01)
    student.train()
    student_tap = teacher_tap = None
    if not a.no_rel:
        try:
            student_tap = QKVTap(last_attention(student))
            teacher_tap = QKVTap(last_attention(teacher))
        except Exception as e:
            print("ATTN_TAP_SKIP %s" % e, flush=True)
            student_tap = teacher_tap = None
    total_steps = max(1, a.tokens // max(1, a.batch * a.ctx))
    accum = max(1, int(a.grad_accum))
    printed = False
    print(json.dumps({
        "train": True, "device": device, "vocab": n, "ternary": n_lin, "per_layer_subln": n_subln,
        "params": plan["loaded_params"], "gamma": float(a.distill_gamma),
        "model_type": plan["model_type"], "layers": n_layers,
        "loop": [lo, hi], "train_loops": a.train_loops, "deeploop": a.deeploop, "subln": a.subln,
        "require_manual": require_manual, "use_manual": use_manual, "compile": bool(a.compile),
        "recipe": "6hr-single-pass" if (a.train_loops <= 1 and not a.deeploop) else "deeploop",
    }), flush=True)
    opt.zero_grad(set_to_none=True)
    for x, y in _batches(tok, a.tokens, a.batch, a.ctx, n, data_path=a.data, keep_ids=keep):
        x = x.to(device)
        y = y.to(device)
        with torch.no_grad():
            t_logits = teacher(input_ids=x).logits[..., :n]
        if use_manual:
            try:
                s_logits = forward_student(student, x, (lo, hi), a.train_loops, a.deeploop, False)
            except Exception as e:
                import traceback
                traceback.print_exc()
                if require_manual:
                    raise SystemExit("Qwen/DeepLoop manual forward failed (no silent fallback): %s" % e)
                print("FORWARD_FALLBACK %s" % e, flush=True)
                use_manual = False
                s_logits = student(input_ids=x).logits[..., :n]
        else:
            s_logits = student(input_ids=x).logits[..., :n]
        ce = F.cross_entropy(s_logits.float().reshape(-1, n), y.reshape(-1))
        kl = compute_kl_loss(s_logits, t_logits, a.distill_temp)
        if student_tap is None or teacher_tap is None:
            rel = torch.zeros((), device=ce.device)
        else:
            stride = max(1, int(a.rel_stride))
            t_tr = tuple(t[:, ::stride, :] if t is not None else None for t in teacher_tap.triple())
            s_tr = tuple(s[:, ::stride, :] if s is not None else None for s in student_tap.triple())
            rel = attention_relation_loss(t_tr, s_tr)
            if rel is None or not torch.isfinite(rel):
                print("ATTN_RELATION_SKIP", flush=True)
                rel = torch.zeros((), device=ce.device)
        if step == 0:
            ce_v, kl_v, rel_v = float(ce.detach()), float(kl.detach()), float(rel.detach())
            print("STEP1_SCALE_CHECK ce=%.4f kl=%.4f (w=%.4f) rel=%.4f (w=%.4f)" % (
                ce_v, kl_v, float(a.distill_lambda) * kl_v, rel_v, float(a.distill_gamma) * rel_v), flush=True)
            if ce_v > 0.1 and (float(a.distill_lambda) * kl_v > 10.0 * ce_v or float(a.distill_gamma) * rel_v > 10.0 * ce_v):
                raise RuntimeError("Loss scale mismatch on step 1: ce=%.4f kl*lam=%.4f rel*gam=%.4f" % (
                    ce_v, float(a.distill_lambda) * kl_v, float(a.distill_gamma) * rel_v))
        loss = ce + float(a.distill_lambda) * kl + float(a.distill_gamma) * rel
        (loss / accum).backward()
        seen += int(x.numel())
        step += 1
        if step % accum == 0:
            cur_lr = wsd_lr(a.lr, a.min_lr, step, total_steps)
            for pg in opt.param_groups:
                pg["lr"] = cur_lr
            torch.nn.utils.clip_grad_norm_(student.parameters(), 1.0)
            opt.step()
            opt.zero_grad(set_to_none=True)
        if not printed or step % 20 == 0:
            printed = True
            print("bitdistill step %d/%d tokens %d ce %.4f kl %.4f rel %.4f" % (
                step, total_steps, seen, float(ce.detach()), float(kl.detach()), float(rel.detach())), flush=True)
        if a.checkpoint and (step == 1 or step % 50 == 0):
            torch.save({"model": student.state_dict(), "step": step, "tokens": seen, "plan": plan, "keep_ids": keep}, a.checkpoint)
        if seen >= a.tokens:
            break
    if a.checkpoint:
        torch.save({"model": student.state_dict(), "step": step, "tokens": seen, "plan": plan, "keep_ids": keep}, a.checkpoint)
    print(json.dumps({"done": True, "steps": step, "tokens": seen}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
