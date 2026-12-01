"""tools/train_roy3.py - Optional secondary PyTorch trainer for Evelyn ROY3 models.
   Byte-exact match to js/evelyn_roy3.js (RoPE, variable VOCAB/CTX, RMSNorm, ReLU FFN, tied LM head,
   and optional sigmoid assistant heads for effort/domain/audience routing).

   Usage:
     python tools/train_roy3.py pairs.jsonl out.roy3 [--D 64 --L 4 --H 4 --HID 128 --VOCAB 256 --CTX 256 --epochs 40]
     python tools/train_roy3.py pairs.jsonl out.roy3 --tokenizer vocab.json [--max-target-tokens 36]
     (For zero-dependency pure-JS CPU training with no Python/PyTorch, use: node evelyn_train.js)

   Yokoi phase 1 (2026-11-24), all in this one trainer, all opt-in (a plain run exports a byte-identical dense ROY3):
     optimizer      Muon (5-step Newton-Schulz orthogonalised momentum) on the 2D weight matrices of the blocks, AdamW on the
                    embeddings, norms, router and heads  (--optimizer muon|adamw, --muon-lr)
     lr schedule    50% of the steps constant, then a linear cooldown to 0.01 x lr (the same schedule as js/evelyn_train.js)
     held-out       --val-frac (default 0.1): val_loss, val_bpb, tokens per parameter (TPP); warns when passes per example > 50
     --moe          semantic Top-K micro mixture of experts (FLAG_MOE = 8): --moe-experts 8 --moe-topk 2 --moe-hid --moe-first;
                    the router reads the normalised residual, the gate is a softmax over the raw logits of the picked experts, and a
                    load BIAS (used only to pick, never to weigh: aux-loss-free balancing) is nudged by sign(mean load - load)
     --bitnet-158   quantisation-aware training: every block weight is ternarised in the forward pass exactly as evelyn_turbo.js
                    packTernaryTable does (per row, threshold 0.65 x mean |w|, scale = mean of the kept), straight-through gradient;
                    the file then carries ternary values (+-127 / 0 in the int8 tables), so the turbo ternary packer and the BITCOS
                    packer reproduce them
     --deeploop     visit-aware scaling: the residual added on visit k of the shared blocks is multiplied by 1/sqrt(k+1)
     --smelt        later visits loop only the middle blocks (--smelt-from, --smelt-to); needs --train-loops > 1
     --mtp          2-step multi-token-prediction head (tied output layer), --mtp-weight; training only, never exported
   Optional acceleration (only after the zero-dependency trainer works; a plain run does not use these):
     --bf16 --sdpa --grad-accum N --grad-ckpt --compile --ema 0.999 --resume file.roy3
     --distill-from teacher.roy3 --lora-rank 4 --lora-alpha 8 --gpu-queue --save-every N
     --dual [--dual-share 0.6]   both cards, uneven batch (3090 gets the share, 4060 Ti the rest)
   --lora-rank writes a .tlora beside the .roy3. js/evelyn_roy3.js attachLora reads that file with no torch.
   --deeploop and --smelt change how the engine must RUN the file, so they are written in a 4-byte LOOPX extension (FLAG_LOOPX = 16);
   --moe writes an 8-byte MoE extension (FLAG_MOE = 8). The layout is documented at the top of js/evelyn_roy3.js."""
import argparse, contextlib, copy, json, math, os, struct, sys


def _threejs_source_present(text, needle):
    """True when needle appears as its own source id. Scenes-v2 must not satisfy Scenes."""
    start = 0
    while True:
        i = text.find(needle, start)
        if i < 0:
            return False
        after = text[i + len(needle):i + len(needle) + 3]
        if needle.endswith("Scenes") and after.startswith("-v2"):
            start = i + len(needle)
            continue
        return True


def _require_threejs_mix(pairs_path, opt_out):
    """On by default. Text pairs must name the CCORE Three.js mix. --no-threejs is the only opt-out."""
    if opt_out:
        print("LEFT: Three.js mix gate is off (--no-threejs). "
              "ccore/ThreeJS-3D-Scenes, ccore/ThreeJS-3D-Scenes-v2, and ccore/ThreeJS-3D-GLB-Assets were not required.")
        return
    if not pairs_path or not os.path.isfile(pairs_path):
        sys.exit("Three.js mix gate: pairs file is missing: %s" % pairs_path)
    with open(pairs_path, encoding="utf-8", errors="replace") as f:
        text = f.read()
    need = (
        "ccore/ThreeJS-3D-Scenes",
        "ccore/ThreeJS-3D-Scenes-v2",
        "ccore/ThreeJS-3D-GLB-Assets",
    )
    missing = [n for n in need if not _threejs_source_present(text, n)]
    if missing:
        sys.exit("Three.js mix gate: pairs file is missing %s. "
                 "The CCORE mix is ccore/ThreeJS-3D-Scenes, ccore/ThreeJS-3D-Scenes-v2, "
                 "ccore/ThreeJS-3D-GLB-Assets (text pairs only). "
                 "Canonical file: G:\\EvelynSmoke\\qwen08_prework\\sft\\threejs_pairs.jsonl. "
                 "--no-threejs is the only opt-out." % ", ".join(missing))


def _early_train_args(argv):
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("pairs", nargs="?")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--no-threejs", action="store_true")
    ap.add_argument("--lora-rank", type=int, default=0)
    ap.add_argument("--bitnet-158", action="store_true")
    ap.add_argument("--protocol-only", action="store_true")
    a, _unknown = ap.parse_known_args(argv)
    return a


if __name__ == "__main__":
    _ea = _early_train_args(sys.argv[1:])
    if not _ea.protocol_only:
        _require_threejs_mix(_ea.pairs, _ea.no_threejs)
        if _ea.lora_rank and not _ea.bitnet_158:
            print("LEFT: --lora-rank without --bitnet-158 refuses the export. "
                  "The file Evelyn loads is the ternary image plus .tlora. "
                  "The float master stays for the straight-through step; it is not dropped.")
            sys.exit(1)

if sys.platform.startswith("linux"):
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torch.utils.checkpoint

if torch.cuda.is_available():
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True

FLAG_ROPE, FLAG_HEADS, FLAG_LOOP, FLAG_MOE, FLAG_LOOPX = 1, 2, 4, 8, 16
FLAG_GQA, FLAG_RELU2, FLAG_ENGRAM, FLAG_ROPEBASE = 32, 64, 128, 0x8000
SCHED = {"warmup": 0, "decay": 0.5}

# quantisation-aware training switch, set once by main() (module level so every block reads the same one)
QAT = {"on": False}
INT8_QAT = {"on": False}
SDPA = {"on": False}

try:
    F.scaled_dot_product_attention(
        torch.zeros(1, 2, 2, 4), torch.zeros(1, 1, 2, 4), torch.zeros(1, 1, 2, 4), is_causal=True, enable_gqa=True)
    HAS_SDPA_GQA = True
except TypeError:
    HAS_SDPA_GQA = False


def anna_topk_schedule(k_first, k_last, n_layers):
    """Geometric neighbour schedule from k_first (first visit) down to k_last (final visit), per the-puzzler/ANNA."""
    kf = max(1.0, float(k_first))
    kl = max(1.0, float(k_last))
    denom = max(1, int(n_layers) - 1)
    return [
        max(1, int(round(math.exp(math.log(kf) + (l / denom) * (math.log(kl) - math.log(kf))))))
        for l in range(max(1, int(n_layers)))
    ]


def anna_lam_at_progress(base_lam, prog, warmup_frac=0.10, polish_frac=0.35, polish_floor=0.15):
    """ANNA schedule: off for warmup_frac, linear ramp over next warmup_frac, and smooth polish decay in final polish_frac."""
    lam = float(base_lam or 0.0)
    if lam <= 0.0:
        return 0.0
    wf = max(0.0, min(0.40, float(warmup_frac)))
    if wf > 0.0:
        if prog < wf:
            return 0.0
        if prog < 2.0 * wf:
            return lam * ((prog - wf) / wf)
    pf = max(0.0, min(0.60, float(polish_frac)))
    if pf > 0.0 and prog > (1.0 - pf):
        t_pol = min(1.0, (prog - (1.0 - pf)) / pf)
        return lam * (1.0 - t_pol * (1.0 - float(polish_floor)))
    return lam


def compute_anna_loss(layer_pools, ks, n_anchors=256):
    """Activation Nearest-Neighbour Alignment (the-puzzler/ANNA) over sampled valid token activations per layer visit.
    layer_pools: list of L tensors each [P, D] (first n_anchors rows are anchors).
    Per layer: batch-normalise each dim over the pool, L2-normalise each vector, pick top-k_l cosine neighbours (no grad),
    and pull each anchor towards its k_l nearest neighbours."""
    if not layer_pools:
        return None
    n_pool = int(layer_pools[0].shape[0])
    if n_pool < 4:
        return None
    anc_n = min(int(n_anchors), n_pool - 1)
    ar = torch.arange(anc_n, device=layer_pools[0].device)
    total = torch.zeros((), device=layer_pools[0].device, dtype=torch.float32)
    valid_l = 0
    for li, H_raw in enumerate(layer_pools):
        Hf = H_raw.float()
        mean_d = Hf.mean(dim=0, keepdim=True)
        std_d = Hf.std(dim=0, keepdim=True, unbiased=False).clamp_min(1e-6)
        Z = F.normalize((Hf - mean_d) / std_d, dim=-1, eps=1e-8)
        k_l = min(ks[min(li, len(ks) - 1)], n_pool - 1)
        if k_l < 1:
            continue
        with torch.no_grad():
            sim = Z[:anc_n] @ Z.t()
            sim[ar, ar] = -2.0
            nb = sim.topk(k_l, dim=1).indices  # [anc_n, k_l]
        diff = Z[:anc_n].unsqueeze(1) - Z[nb]  # [anc_n, k_l, D]
        total = total + (diff * diff).sum(dim=-1).mean()
        valid_l += 1
    if valid_l == 0:
        return None
    return total / float(valid_l)


def encode_tokens(s, vocab):
    out = []
    if vocab == 97:
        for ch in s:
            c = ord(ch)
            if c in (9, 10): out.append(2)
            elif 32 <= c <= 126: out.append(c - 30)
        return out
    for b in s.encode("latin1", "replace"):
        if b <= 1: b = 32
        if b < vocab: out.append(b)
    return out


class CodeSubwordTokenizer:
    """Mirrors js/evelyn_subword.js CodeSubwordTokenizer greedy longest-match encode."""

    def __init__(self, extra=None):
        self.vocab = [""] * 256
        self.vocab[0] = ""
        self.vocab[1] = ""
        for i in range(2, 256):
            self.vocab[i] = chr(i)
        seen = set()
        for raw in (extra or []):
            s = str(raw)
            if len(s) < 2 or s in seen:
                continue
            seen.add(s)
            self.vocab.append(s)
        self._rebuild_index()

    def _rebuild_index(self):
        self.by_first = [None] * 256
        self._trie = {}
        for i in range(256, len(self.vocab)):
            s = self.vocab[i]
            c0 = ord(s[0]) & 0xFF
            if self.by_first[c0] is None:
                self.by_first[c0] = []
            self.by_first[c0].append({"id": i, "str": s, "len": len(s)})
            node = self._trie
            for ch in s:
                nxt = node.get(ch)
                if nxt is None:
                    nxt = {}
                    node[ch] = nxt
                node = nxt
            node[""] = i
        for i in range(256):
            if self.by_first[i]:
                self.by_first[i].sort(key=lambda e: -e["len"])

    @classmethod
    def from_json(cls, obj):
        return cls((obj or {}).get("extra") or [])

    def encode(self, text):
        s = "" if text is None else str(text)
        n = len(s)
        out = []
        trie = self._trie
        i = 0
        while i < n:
            node = trie.get(s[i])
            if node is not None:
                hit = -1
                hit_end = i + 1
                j = i + 1
                while j < n:
                    node = node.get(s[j])
                    if node is None:
                        break
                    j += 1
                    tid = node.get("")
                    if tid is not None:
                        hit = tid
                        hit_end = j
                if hit >= 0:
                    out.append(hit)
                    i = hit_end
                    continue
            c0 = ord(s[i]) & 0xFF
            out.append(32 if c0 <= 1 else c0)
            i += 1
        return out


def load_tokenizer(path):
    with open(path, encoding="utf-8") as f:
        return CodeSubwordTokenizer.from_json(json.load(f))


# ---------------------------------------------------------------------------------------------
# BitNet b1.58 style ternary weights, the same rule as evelyn_turbo.js packTernaryTable
# ---------------------------------------------------------------------------------------------
def ternary_q(w):
    """Per row: keep |w| >= 0.65 x mean|w| as +-scale (scale = mean of the kept |w|), the rest 0."""
    a = w.abs()
    thr = 0.65 * a.mean(dim=-1, keepdim=True)
    keep = (a >= thr) & (a > 0)
    cnt = keep.sum(dim=-1, keepdim=True).clamp(min=1)
    scale = (a * keep).sum(dim=-1, keepdim=True) / cnt
    scale = torch.where(keep.any(dim=-1, keepdim=True), scale, torch.zeros_like(scale))
    return torch.sign(w) * keep.to(w.dtype) * scale


def int8_row_q(w):
    """Symmetric per-row Int8 weight quantisation matching write_table() exactly."""
    big = w.abs().amax(dim=-1, keepdim=True).clamp(min=1e-20)
    scale = big / 127.0
    q = torch.clamp(torch.round(w / scale), -127.0, 127.0)
    return q * scale


def qw(w):
    """The weight a block uses in the forward pass: shadow float, exact per-row Int8 STE, or ternary STE."""
    if QAT["on"]:
        return w + (ternary_q(w) - w).detach()
    if INT8_QAT["on"]:
        return w + (int8_row_q(w) - w).detach()
    return w


# ---------------------------------------------------------------------------------------------
# Muon: orthogonalised momentum by 5 Newton-Schulz steps (for the 2D weight matrices)
# ---------------------------------------------------------------------------------------------
def zeropower_ns5(G, steps=5, eps=1e-7):
    a, b, c = 3.4445, -4.7750, 2.0315
    X = G.bfloat16() if (G.is_cuda and torch.cuda.is_bf16_supported()) else G.float()
    tr = X.shape[-2] > X.shape[-1]
    if tr:
        X = X.transpose(-2, -1)
    X = X / (X.norm(dim=(-2, -1), keepdim=True) + eps)
    mm = torch.bmm if X.ndim == 3 else torch.matmul
    for _ in range(steps):
        A = mm(X, X.transpose(-2, -1))
        Bm = b * A + c * mm(A, A)
        X = a * X + mm(Bm, X)
    if tr:
        X = X.transpose(-2, -1)
    return X


class Muon(torch.optim.Optimizer):
    def __init__(self, params, lr=0.02, momentum=0.95, nesterov=True, ns_steps=5, weight_decay=0.0, chunk_size=32):
        super().__init__(params, dict(lr=lr, momentum=momentum, nesterov=nesterov, ns_steps=ns_steps,
                                      weight_decay=weight_decay, chunk_size=chunk_size))

    @torch.no_grad()
    def step(self, closure=None):
        for g in self.param_groups:
            mom = g["momentum"]
            nesterov = g["nesterov"]
            ns_steps = g["ns_steps"]
            wd = g["weight_decay"]
            lr = g["lr"]
            cs = max(1, int(g.get("chunk_size", 32)))
            buckets = {}
            for p in g["params"]:
                if p.grad is None:
                    continue
                st = self.state[p]
                if "buf" not in st:
                    st["buf"] = torch.zeros_like(p)
                buf = st["buf"]
                buf.mul_(mom).add_(p.grad)
                upd = p.grad.add(buf, alpha=mom) if nesterov else buf
                key = (p.device, p.shape[-2], p.shape[-1])
                buckets.setdefault(key, []).append((p, upd))
            for (_dev, rows, cols), items in buckets.items():
                scale = max(1.0, rows / cols) ** 0.5
                mats, slices = [], []
                for p, upd in items:
                    if upd.ndim == 2:
                        mats.append(upd.unsqueeze(0))
                        slices.append((p, 1))
                    else:
                        flat = upd.reshape(-1, rows, cols)
                        mats.append(flat)
                        slices.append((p, flat.shape[0]))
                stacked = torch.cat(mats, dim=0)
                outs = [zeropower_ns5(stacked[i:i + cs], ns_steps) for i in range(0, stacked.shape[0], cs)]
                ortho = torch.cat(outs, dim=0)
                idx = 0
                for p, cnt in slices:
                    o = ortho[idx:idx + cnt].reshape_as(p).to(p.dtype)
                    idx += cnt
                    if wd:
                        p.mul_(1.0 - lr * wd)
                    p.add_(o, alpha=-lr * scale)


def chunked_linear_ce(h, weight, targets, chunk_tokens=1024, ignore_index=-100, reduction="mean", z_loss=0.0):
    """Tiled linear LM-head + cross-entropy (plus optional z-loss) without materializing full [B, T, V] logits."""
    h_flat = h.reshape(-1, h.shape[-1])
    t_flat = targets.reshape(-1)
    n_total = h_flat.shape[0]
    w_cast = weight.to(h_flat.dtype)

    def _tile_loss(hc, tc):
        logits_c = F.linear(hc, w_cast).float()
        ce_c = F.cross_entropy(logits_c, tc, ignore_index=ignore_index, reduction="sum")
        if z_loss and z_loss > 0.0:
            valid = (tc != ignore_index)
            if valid.any():
                lz = torch.logsumexp(logits_c[valid], dim=-1)
                ce_c = ce_c + float(z_loss) * (lz * lz).sum()
        return ce_c

    loss_sum = h_flat.new_zeros((), dtype=torch.float32)
    for i in range(0, n_total, chunk_tokens):
        hc = h_flat[i:i + chunk_tokens]
        tc = t_flat[i:i + chunk_tokens]
        if torch.is_grad_enabled():
            loss_sum = loss_sum + torch.utils.checkpoint.checkpoint(_tile_loss, hc, tc, use_reentrant=False)
        else:
            loss_sum = loss_sum + _tile_loss(hc, tc)
    if reduction == "sum":
        return loss_sum
    denom = (t_flat != ignore_index).sum().clamp(min=1).float()
    return loss_sum / denom


def lr_mult(step, total):
    """Warmup, then a constant stretch, then a linear cooldown to 0.01 x the base rate.
    With warmup 0 and decay 0.5 this is the original 50/50 schedule."""
    warm = int(SCHED.get("warmup") or 0)
    decay = float(SCHED.get("decay") if SCHED.get("decay") is not None else 0.5)
    if decay <= 0 or decay > 1:
        decay = 0.5
    if warm and step < warm:
        return (step + 1) / float(warm)
    span = max(1, total - warm)
    t = (step - warm) / float(span)
    hold = 1.0 - decay
    if t < hold:
        return 1.0
    return 1.0 - 0.99 * ((t - hold) / max(1e-6, decay))


def dual_cut(n, share):
    """Rows for the fast card and the slow card. Fewer than 2 rows stays on the fast card.
    share 0.6 on a batch of 16 is 10 and 6 (round(9.6) = 10)."""
    n = int(n)
    if n < 2:
        return n, 0
    fast = int(round(n * float(share)))
    fast = max(1, min(n - 1, fast))
    return fast, n - fast


def _cuda_index(lease_row):
    name = str(lease_row.get("device") or "")
    if name.upper().startswith("CUDA"):
        return int(name[4:])
    raise SystemExit("the GPU lease has no CUDA index: %s" % lease_row)


class _TwoCardLease(object):
    """One arbiter lease on the 3090 and one on the 4060 Ti. The 3090 is claimed first, so a busy ComfyUI holds the run."""

    def __init__(self, workload, vram_mb):
        self.workload = workload
        self.vram_mb = vram_mb
        self._fast = self._slow = None
        self.fast = self.slow = None

    def __enter__(self):
        from gpu_arbiter import lease
        self._fast = lease(self.workload, vram_mb=self.vram_mb, card="rtx3090", note="train_roy3.py dual 3090")
        self.fast = self._fast.__enter__()
        try:
            self._slow = lease(self.workload, vram_mb=self.vram_mb, card="rtx4060ti", note="train_roy3.py dual 4060 Ti")
            self.slow = self._slow.__enter__()
        except BaseException:
            self._fast.__exit__(None, None, None)
            self._fast = None
            raise
        return self

    def __exit__(self, exc_type, exc, tb):
        err = None
        if self._slow is not None:
            try:
                self._slow.__exit__(exc_type, exc, tb)
            except BaseException as e:
                err = e
            self._slow = None
        if self._fast is not None:
            try:
                self._fast.__exit__(None, None, None)
            except BaseException as e:
                err = err or e
            self._fast = None
        if err is not None:
            raise err
        return False


# ---------------------------------------------------------------------------------------------
# The model
# ---------------------------------------------------------------------------------------------
class RMSNorm(nn.Module):
    def __init__(self, d):
        super().__init__()
        self.g = nn.Parameter(torch.ones(d))
    def forward(self, x):
        if hasattr(F, "rms_norm") and x.is_cuda:
            return F.rms_norm(x, (x.shape[-1],), self.g.to(dtype=x.dtype), eps=1e-5)
        # Norms stay float32 even when the block around them is bfloat16.
        xf = x.float()
        y = xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + 1e-5) * self.g.float()
        return y.to(dtype=x.dtype)


def apply_rope(x, cos, sin, pos_ids=None):
    # x: [B, H, T, HD], optional pos_ids: [B, T] resetting 0..doc_len-1 per packed doc
    B, H, T, HD = x.shape
    half = HD // 2
    if pos_ids is not None:
        c = cos[pos_ids[:, :T]].unsqueeze(1).to(dtype=x.dtype)
        s = sin[pos_ids[:, :T]].unsqueeze(1).to(dtype=x.dtype)
    else:
        c = cos[:T].view(1, 1, T, half).to(dtype=x.dtype)
        s = sin[:T].view(1, 1, T, half).to(dtype=x.dtype)
    xp = x.reshape(B, H, T, half, 2)
    x0, x1 = xp.unbind(-1)
    return torch.stack((x0 * c - x1 * s, x0 * s + x1 * c), dim=-1).reshape(B, H, T, HD)


class MicroMoE(nn.Module):
    """Top-K feed-forward experts. The router reads the normalised residual; the gates are a softmax over the RAW logits of the
    picked experts; the load bias only decides which experts are picked (aux-loss-free balancing: no auxiliary loss)."""

    def __init__(self, d, n_exp, topk, eh):
        super().__init__()
        self.ne, self.k, self.eh = n_exp, topk, eh
        self.router = nn.Linear(d, n_exp, bias=False)
        self.w1 = nn.Parameter(torch.empty(n_exp, eh, d))     # F1e [EH, D] per expert
        self.w2 = nn.Parameter(torch.empty(n_exp, d, eh))     # F2e [D, EH] per expert
        with torch.no_grad():
            for e in range(n_exp):
                a = torch.empty(eh, d); nn.init.kaiming_uniform_(a, a=math.sqrt(5)); self.w1[e].copy_(a)
                b = torch.empty(d, eh); nn.init.kaiming_uniform_(b, a=math.sqrt(5)); self.w2[e].copy_(b)
        self.register_buffer("bias", torch.zeros(n_exp))
        self.register_buffer("load", torch.zeros(n_exp))

    def forward(self, x):
        B, T, D = x.shape
        logits = self.router(x)                                           # [B, T, NE]
        sel = torch.topk(logits.detach() + self.bias, self.k, dim=-1).indices   # the bias picks
        gates = F.softmax(logits.gather(-1, sel), dim=-1)                 # the raw logits weigh
        sel_flat = sel.reshape(-1)
        counts_t = torch.bincount(sel_flat, minlength=self.ne)
        if self.training:
            self.load += counts_t.float()
        xf = x.reshape(-1, D)
        gate_flat = gates.reshape(-1)
        w1, w2 = qw(self.w1), qw(self.w2)
        order = torch.argsort(sel_flat)
        tok_idx = torch.div(order, self.k, rounding_mode="floor")
        x_sorted = xf.index_select(0, tok_idx)
        g_sorted = gate_flat.index_select(0, order)
        if hasattr(F, "grouped_mm") and x.is_cuda and x_sorted.dtype in (torch.bfloat16, torch.float16):
            offs = counts_t.cumsum(0, dtype=torch.int32)
            hid = F.relu(F.grouped_mm(x_sorted, w1.transpose(-2, -1).to(x_sorted.dtype), offs=offs))
            y_sorted = F.grouped_mm(hid, w2.transpose(-2, -1).to(hid.dtype), offs=offs)
        else:
            counts = counts_t.tolist()
            chunks = torch.split(x_sorted, counts, dim=0)
            ys = []
            for e, xe in enumerate(chunks):
                if xe.shape[0] == 0:
                    continue
                hid = F.relu(xe @ w1[e].t())
                ys.append(hid @ w2[e].t())
            y_sorted = torch.cat(ys, dim=0) if ys else x_sorted.new_empty((0, D))
        out = torch.zeros_like(xf)
        if y_sorted.shape[0] > 0:
            out.index_add_(0, tok_idx, (y_sorted * g_sorted.unsqueeze(-1)).to(out.dtype))
        return out.view(B, T, D)

    @torch.no_grad()
    def update_bias(self, rate):
        if float(self.load.sum()) <= 0:
            return
        self.bias += rate * torch.sign(self.load.mean() - self.load)
        self.load.zero_()


class Block(nn.Module):
    def __init__(self, d, h, hid, use_rope, moe=None, kv_heads=0, relu2=False):
        super().__init__()
        self.h, self.hd, self.use_rope = h, d // h, use_rope
        self.kv_heads = kv_heads if kv_heads and h % kv_heads == 0 else h
        self.relu2 = bool(relu2)
        self.g1 = RMSNorm(d)
        self.wq = nn.Linear(d, d, bias=False)
        self.wk = nn.Linear(d, self.kv_heads * self.hd, bias=False)
        self.wv = nn.Linear(d, self.kv_heads * self.hd, bias=False)
        self.wo = nn.Linear(d, d, bias=False)
        self.g2 = RMSNorm(d)
        if moe is None:
            self.moe = None
            self.f1 = nn.Linear(d, hid, bias=False)
            self.f2 = nn.Linear(hid, d, bias=False)
        else:
            self.moe = MicroMoE(d, moe["experts"], moe["topk"], moe["hid"])

    def forward(self, x, mask, cos, sin, vscale=1.0, extra=None, width_mult=1.0, doc_mask=None, pos_ids=None):
        B, T, D_in = x.shape
        if width_mult < 1.0:
            kv_group = max(1, self.h // self.kv_heads)
            act_kv = max(1, int(round(self.kv_heads * width_mult)))
            act_h = act_kv * kv_group
            act_d = act_h * self.hd
            act_kv_dim = act_kv * self.hd
            act_hid = max(self.hd, int(round(self.f1.weight.shape[0] * width_mult))) if self.moe is None else 0
            xf = x[..., :act_d].float()
            h = (xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + 1e-5) * self.g1.g[:act_d].float()).to(x.dtype)
            q = F.linear(h, qw(self.wq.weight[:act_d, :act_d])).view(B, T, act_h, self.hd).transpose(1, 2)
            k = F.linear(h, qw(self.wk.weight[:act_kv_dim, :act_d])).view(B, T, act_kv, self.hd).transpose(1, 2)
            v = F.linear(h, qw(self.wv.weight[:act_kv_dim, :act_d])).view(B, T, act_kv, self.hd).transpose(1, 2)
            if act_kv != act_h:
                k = k.repeat_interleave(kv_group, dim=1)
                v = v.repeat_interleave(kv_group, dim=1)
            if self.use_rope:
                q = apply_rope(q, cos, sin, pos_ids=pos_ids)
                k = apply_rope(k, cos, sin, pos_ids=pos_ids)
            if doc_mask is not None and SDPA["on"]:
                out = F.scaled_dot_product_attention(q, k, v, attn_mask=doc_mask[:, :, :T, :T], is_causal=False)
                out = out.transpose(1, 2).contiguous().view(B, T, act_d)
            elif SDPA["on"]:
                out = F.scaled_dot_product_attention(q, k, v, is_causal=True)
                out = out.transpose(1, 2).contiguous().view(B, T, act_d)
            else:
                att = (q @ k.transpose(-2, -1)) / math.sqrt(self.hd)
                if doc_mask is not None:
                    att = att.masked_fill(~doc_mask[:, :, :T, :T], float("-inf"))
                else:
                    att = att.masked_fill(mask[:T, :T] == 0, float("-inf"))
                out = (F.softmax(att, dim=-1) @ v).transpose(1, 2).contiguous().view(B, T, act_d)
            x_sub = x[..., :act_d] + vscale * F.linear(out, qw(self.wo.weight[:act_d, :act_d]))
            xf2 = x_sub.float()
            h2 = (xf2 * torch.rsqrt(xf2.pow(2).mean(-1, keepdim=True) + 1e-5) * self.g2.g[:act_d].float()).to(x.dtype)
            if self.moe is not None:
                ffn = self.moe(F.pad(h2, (0, self.wq.weight.shape[0] - act_d)))[..., :act_d]
            else:
                hid = F.relu(F.linear(h2, qw(self.f1.weight[:act_hid, :act_d])))
                if self.relu2:
                    hid = hid * hid
                ffn = F.linear(hid, qw(self.f2.weight[:act_d, :act_hid]))
            if extra is not None:
                x_sub = x_sub + extra[..., :act_d]
            return x_sub + vscale * ffn

        D = D_in
        h = self.g1(x)
        q = self._lin(self.wq, h, "wq").view(B, T, self.h, self.hd).transpose(1, 2)
        k = self._lin(self.wk, h, "wk").view(B, T, self.kv_heads, self.hd).transpose(1, 2)
        v = self._lin(self.wv, h, "wv").view(B, T, self.kv_heads, self.hd).transpose(1, 2)
        if self.use_rope:
            q = apply_rope(q, cos, sin, pos_ids=pos_ids)
            k = apply_rope(k, cos, sin, pos_ids=pos_ids)
        if doc_mask is None and SDPA["on"]:
            if self.kv_heads != self.h:
                if HAS_SDPA_GQA:
                    out = F.scaled_dot_product_attention(q, k, v, is_causal=True, enable_gqa=True)
                else:
                    rep = self.h // self.kv_heads
                    out = F.scaled_dot_product_attention(
                        q, k.repeat_interleave(rep, dim=1), v.repeat_interleave(rep, dim=1), is_causal=True)
            else:
                out = F.scaled_dot_product_attention(q, k, v, is_causal=True)
            out = out.transpose(1, 2).contiguous().view(B, T, D)
        else:
            if self.kv_heads != self.h:
                rep = self.h // self.kv_heads
                k = k.repeat_interleave(rep, dim=1)
                v = v.repeat_interleave(rep, dim=1)
            if doc_mask is not None and SDPA["on"]:
                out = F.scaled_dot_product_attention(q, k, v, attn_mask=doc_mask[:, :, :T, :T], is_causal=False)
                out = out.transpose(1, 2).contiguous().view(B, T, D)
            elif doc_mask is not None:
                att = (q @ k.transpose(-2, -1)) / math.sqrt(self.hd)
                att = att.masked_fill(~doc_mask[:, :, :T, :T], float("-inf"))
                out = (F.softmax(att, dim=-1) @ v).transpose(1, 2).contiguous().view(B, T, D)
            else:
                att = (q @ k.transpose(-2, -1)) / math.sqrt(self.hd)
                att = att.masked_fill(mask[:T, :T] == 0, float("-inf"))
                out = (F.softmax(att, dim=-1) @ v).transpose(1, 2).contiguous().view(B, T, D)
        x = x + vscale * self._lin(self.wo, out, "wo")
        h2 = self.g2(x)
        if self.moe is not None:
            ffn = self.moe(h2)
        else:
            hid = F.relu(self._lin(self.f1, h2, "f1"))
            if self.relu2:
                hid = hid * hid
            ffn = self._lin(self.f2, hid, "f2")
        if extra is not None:
            x = x + extra
        x_out = x + vscale * ffn
        if getattr(self, "_capture_attn", False):
            self._last_attn_out = out
        return x_out

    def _lin(self, mod, h, name):
        """Base linear, plus the optional .tlora side branch. No branch means the old product."""
        y = F.linear(h, qw(mod.weight))
        branch = getattr(self, "lora_" + name, None)
        if branch is None:
            return y
        scale = float(getattr(self, "lora_scale", 1.0))
        drop = float(getattr(branch, "dropout", 0.0) or 0.0)
        hi = F.dropout(h, p=drop, training=self.training) if drop > 0.0 else h
        return y + scale * F.linear(F.linear(hi, branch.A), branch.B)


class Roy3Torch(nn.Module):
    def __init__(self, vocab=256, ctx=256, D=64, L=4, H=4, HID=128, use_rope=True, nheads=0, train_loops=1,
                 moe=None, deeploop=False, smelt=None, mtp=False, kv_heads=0, relu2=False, rope_base=10000.0,
                 banach_align=False, banach_gamma=0.75):
        super().__init__()
        self.VOCAB, self.CTX, self.D, self.L, self.H, self.HID = vocab, ctx, D, L, H, HID
        self.use_rope, self.nheads = use_rope, nheads
        self.train_loops = max(1, min(16, int(train_loops or 1)))
        self.moe_cfg = moe                      # None or {"experts", "topk", "hid", "first"}
        self.deeploop = bool(deeploop)
        self.banach_align = bool(banach_align)
        self.banach_gamma = float(banach_gamma if banach_gamma is not None else 0.75)
        self._last_banach_loss = None
        self.kv_heads = int(kv_heads or 0)
        self.relu2 = bool(relu2)
        self.rope_base = float(rope_base or 10000.0)
        self.engram_table = None
        self.engram_slots = 0
        self.smelt = smelt                      # None or (from, to): visits after the first loop only the blocks from..to-1
        self.emb = nn.Embedding(vocab, D)
        self.pos = None if use_rope else nn.Embedding(ctx, D)
        self.blocks = nn.ModuleList([
            Block(D, H, HID, use_rope, moe if (moe is not None and l >= moe["first"]) else None,
                  kv_heads=self.kv_heads, relu2=self.relu2) for l in range(L)])
        self.gf = RMSNorm(D)
        self.head = nn.Linear(D, nheads, bias=True) if nheads > 0 else None
        self.mtp_proj = nn.Linear(D, D, bias=False) if mtp else None
        self.mtp_norm = RMSNorm(D) if mtp else None
        self.register_buffer("mask", torch.tril(torch.ones(ctx, ctx, dtype=torch.bool)), persistent=False)
        hd = D // H
        inv_freq = self.rope_base ** (-2.0 * torch.arange(0, hd // 2, dtype=torch.float32) / hd)
        angles = torch.outer(torch.arange(ctx, dtype=torch.float32), inv_freq)
        self.register_buffer("cos", torch.cos(angles))
        self.register_buffer("sin", torch.sin(angles))
        nn.init.normal_(self.emb.weight, std=0.25)

    def forward(self, idx, want_mtp=False, width_mult=1.0, doc_mask=None, pos_ids=None, anna_pool_idx=None, anna_mode="residual", return_hidden=False):
        B, T = idx.shape
        x = self.emb(idx)
        if self.pos is not None:
            x = x + self.pos(pos_ids[:, :T] if pos_ids is not None else torch.arange(T, device=idx.device))
        if width_mult < 1.0:
            hd = self.D // self.H
            kv_h = self.kv_heads if (self.kv_heads and self.H % self.kv_heads == 0) else self.H
            kv_group = max(1, self.H // kv_h)
            act_kv = max(1, int(round(kv_h * width_mult)))
            act_d = act_kv * kv_group * hd
            x = x[..., :act_d]
        self._last_layerskip_logits = None
        self._last_banach_loss = None
        self._last_anna_pools = None
        mid_li = max(0, (self.L // 2) - 1)
        n_loops_run = int(getattr(self, "inference_loops", 0) or self.train_loops)
        pass_states = [x] if (self.banach_align and n_loops_run >= 2) else None
        want_anna = (anna_pool_idx is not None and self.training and x.shape[-1] == self.D)
        anna_pools = [] if want_anna else None
        cap_attn = bool(want_anna and anna_mode == "attn" and not getattr(self, "grad_ckpt", False))
        for k in range(n_loops_run):
            vscale = (self.banach_gamma ** k) if self.banach_align else (1.0 / math.sqrt(k + 1) if self.deeploop else 1.0)
            for li, blk in enumerate(self.blocks):
                if self.smelt is not None and k > 0 and not (self.smelt[0] <= li < self.smelt[1]):
                    continue
                extra = self._engram_residual(idx, pos_ids=pos_ids) if (self.engram_table is not None and li <= 1) else None
                if cap_attn:
                    blk._capture_attn = True
                if getattr(self, "grad_ckpt", False) and self.training:
                    x = torch.utils.checkpoint.checkpoint(
                        blk, x, self.mask, self.cos, self.sin, vscale, extra, width_mult, doc_mask, pos_ids, use_reentrant=False)
                else:
                    x = blk(x, self.mask, self.cos, self.sin, vscale, extra, width_mult=width_mult, doc_mask=doc_mask, pos_ids=pos_ids)
                if cap_attn:
                    blk._capture_attn = False
                if want_anna:
                    src_t = getattr(blk, "_last_attn_out", None) if cap_attn else x
                    blk._last_attn_out = None
                    anna_pools.append(src_t.reshape(-1, self.D).index_select(0, anna_pool_idx))
                if getattr(self, "layerskip_exit", False) and self.training and k == 0 and li == mid_li and x.shape[-1] == self.D:
                    self._last_layerskip_logits = F.linear(self.gf(x), self.emb.weight)
            if pass_states is not None:
                pass_states.append(x)
        if anna_pools:
            self._last_anna_pools = anna_pools
        act_d = x.shape[-1]
        if pass_states is not None and self.training:
            gm2 = self.banach_gamma * self.banach_gamma
            b_terms = []
            for pk in range(1, n_loops_run):
                d_cur = (pass_states[pk + 1] - pass_states[pk]).float().pow(2).sum(dim=-1)
                d_prev = (pass_states[pk] - pass_states[pk - 1]).float().pow(2).sum(dim=-1)
                u_val = F.relu((d_cur / (d_prev + 1e-4)) - gm2)
                b_terms.append(0.5 * u_val.pow(2).mean())
            self._last_banach_loss = torch.stack(b_terms).mean()
        if act_d < self.D:
            xf = x.float()
            h = (xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + 1e-5) * self.gf.g[:act_d].float()).to(x.dtype)
            if return_hidden:
                heads = F.linear(h, self.head.weight[:, :act_d], self.head.bias) if self.head is not None else None
                return h, heads, None
            logits = F.linear(h, self.emb.weight[:, :act_d])
            heads = F.linear(h, self.head.weight[:, :act_d], self.head.bias) if self.head is not None else None
            return logits, heads, None
        h = self.gf(x)
        heads = self.head(h) if self.head is not None else None
        if return_hidden:
            mtp_h = None
            if want_mtp and self.mtp_proj is not None and T > 1:
                mtp_h = self.mtp_norm(self.mtp_proj(h[:, :-1]) + self.emb(idx[:, 1:]))
            return h, heads, mtp_h
        logits = F.linear(h, self.emb.weight)
        mtp_logits = None
        if want_mtp and self.mtp_proj is not None and T > 1:
            # position t sees the embedding of token t+1 and predicts token t+2
            z = self.mtp_norm(self.mtp_proj(h[:, :-1]) + self.emb(idx[:, 1:]))
            mtp_logits = F.linear(z, self.emb.weight)
        return logits, heads, mtp_logits

    def _engram_residual(self, idx, pos_ids=None):
        """Hashed 2-gram added on layers 0 and 1, matching Roy3Model._engramAdd. A zero token adds nothing."""
        slots = int(self.engram_slots or 0)
        table = self.engram_table
        if slots < 2 or table is None:
            return None
        if not torch.is_tensor(table):
            table = torch.tensor(table, dtype=torch.float32)
        table = table.to(device=idx.device, dtype=torch.float32)
        prev = torch.zeros_like(idx)
        if idx.shape[1] > 1:
            prev[:, 1:] = idx[:, :-1]
        if pos_ids is not None:
            prev = prev * (pos_ids[:, :idx.shape[1]] > 0).to(prev.dtype)
        key = (prev.long() * 131 + idx.long()) & (slots - 1)
        vec = table[key]
        return vec * (idx != 0).unsqueeze(-1).to(vec.dtype)

    def moe_layers(self):
        return [b.moe for b in self.blocks if b.moe is not None]

    def update_moe_bias(self, rate):
        for m in self.moe_layers():
            m.update_bias(rate)


# ---------------------------------------------------------------------------------------------
# Export (ROY3)
# ---------------------------------------------------------------------------------------------
def write_table(f, weight):
    w = weight.detach().cpu().float().numpy()
    rows, cols = w.shape
    big = np.max(np.abs(w), axis=1, keepdims=True)
    scale = np.where(big > 1e-20, big / 127.0, 1e-20).astype(np.float32)
    q = np.clip(np.rint(w / scale), -127, 127).astype(np.int8)
    buf = np.empty((rows, 4 + cols), dtype=np.uint8)
    buf[:, :4] = scale.view(np.uint8).reshape(rows, 4)
    buf[:, 4:] = q.view(np.uint8)
    f.write(buf.tobytes())


def write_block_table(f, weight):
    """A block weight as the file stores it: with --bitnet-158 its ternary image (so the file holds +-scale / 0 exactly)."""
    w = weight.detach()
    if QAT["on"]:
        w = ternary_q(w)
    write_table(f, w)


def export_roy3(model, path):
    flags = (FLAG_ROPE if model.use_rope else 0) | (FLAG_HEADS if model.nheads > 0 else 0)
    loops = getattr(model, "train_loops", 1) or 1
    if loops > 1:
        flags |= FLAG_LOOP | ((loops & 0x1f) << 8)
    moe = model.moe_cfg
    loopx = None
    if loops > 1 and (getattr(model, "banach_align", False) or model.deeploop or model.smelt is not None):
        sm = model.smelt if model.smelt is not None else (0, 0)
        if getattr(model, "banach_align", False):
            gm_b = max(16, min(248, int(round(float(getattr(model, "banach_gamma", 0.75)) * 256.0))))
            loopx = (sm[0], sm[1], 2, gm_b)
        else:
            loopx = (sm[0], sm[1], 1 if model.deeploop else 0, 0)
    if moe is not None:
        flags |= FLAG_MOE
    if loopx is not None:
        flags |= FLAG_LOOPX
    with open(path, "wb") as f:
        f.write(b"ROY3")
        f.write(struct.pack("<IIHHHHHH", model.VOCAB, model.CTX, model.D, model.L, model.H, model.HID, flags, model.nheads))
        if moe is not None:
            f.write(struct.pack("<HHHH", moe["experts"], moe["topk"], moe["hid"], moe["first"]))
        if loopx is not None:
            f.write(struct.pack("<BBBB", loopx[0], loopx[1], loopx[2], loopx[3]))
        kv = int(getattr(model, "kv_heads", 0) or 0)
        if kv and model.H % kv == 0 and kv < model.H:
            flags |= FLAG_GQA
        if getattr(model, "relu2", False):
            flags |= FLAG_RELU2
        eg = getattr(model, "engram_table", None)
        if eg is not None:
            flags |= FLAG_ENGRAM
        rope_base = float(getattr(model, "rope_base", 10000.0) or 10000.0)
        if abs(rope_base - 10000.0) > 1e-3:
            flags |= FLAG_ROPEBASE
        # Flags live in the 24-byte header, which was written before the extensions. Patch them.
        f.flush()
        if kv and model.H % kv == 0 and kv < model.H:
            f.write(struct.pack("<HH", kv, 0))
        if getattr(model, "relu2", False):
            f.write(struct.pack("<H", 1 if True else 0))
        if eg is not None:
            slots = int(getattr(model, "engram_slots", eg.shape[0]))
            f.write(struct.pack("<HHH", 2, slots, model.D)[:6])
            f.write(struct.pack("<H", 0))
        if abs(rope_base - 10000.0) > 1e-3:
            f.write(struct.pack("<f", rope_base))
        # Rewrite flags now that extension bits are known. Header flags are bytes 20..21.
        here = f.tell()
        f.seek(20)
        f.write(struct.pack("<H", flags))
        f.seek(here)
        write_table(f, model.emb.weight)
        if model.pos is not None:
            write_table(f, model.pos.weight)
        for blk in model.blocks:
            f.write(blk.g1.g.detach().cpu().float().numpy().astype("<f4").tobytes())
            for mat in (blk.wq, blk.wk, blk.wv, blk.wo):
                write_block_table(f, mat.weight)
            f.write(blk.g2.g.detach().cpu().float().numpy().astype("<f4").tobytes())
            if blk.moe is None:
                write_block_table(f, blk.f1.weight)
                write_block_table(f, blk.f2.weight)
            else:
                m = blk.moe
                write_table(f, m.router.weight)                                   # router [NE, D] (int8 like every table)
                f.write(m.bias.detach().cpu().float().numpy().astype("<f4").tobytes())
                for e in range(m.ne):
                    write_block_table(f, m.w1[e])                                 # F1e [EH, D]
                    write_block_table(f, m.w2[e])                                 # F2e [D, EH]
        f.write(model.gf.g.detach().cpu().float().numpy().astype("<f4").tobytes())
        if model.head is not None:
            write_table(f, model.head.weight)
            f.write(model.head.bias.detach().cpu().float().numpy().astype("<f4").tobytes())
        if eg is not None:
            write_table(f, eg if torch.is_tensor(eg) else torch.tensor(eg))


# ---------------------------------------------------------------------------------------------
# Optimizers
# ---------------------------------------------------------------------------------------------
def build_optimizers(model, a):
    """Muon for the 2D weight matrices of the blocks (the experts' 3D tensors are orthogonalised matrix by matrix and the MTP projection too);
    AdamW for the embeddings, norms, router, heads and everything else. --optimizer adamw puts everything on AdamW."""
    muon_p, adam_p = [], []
    router_ids = set(id(m.router.weight) for m in model.moe_layers())
    for name, p in model.named_parameters():
        in_block = name.startswith("blocks.") or name.startswith("mtp_proj")
        if a.optimizer == "muon" and in_block and p.ndim >= 2 and id(p) not in router_ids:
            muon_p.append(p)
        else:
            adam_p.append(p)
    opts = []
    if adam_p:
        use_fused = all(p.is_cuda for p in adam_p)
        try:
            o = torch.optim.AdamW(adam_p, lr=a.lr, weight_decay=0.01, fused=use_fused)
        except Exception:
            o = torch.optim.AdamW(adam_p, lr=a.lr, weight_decay=0.01)
        for g in o.param_groups: g["base_lr"] = g["lr"]
        opts.append(o)
    if muon_p:
        o = Muon(muon_p, lr=a.muon_lr, momentum=0.95, nesterov=True, ns_steps=5, weight_decay=0.01)
        for g in o.param_groups: g["base_lr"] = g["lr"]
        opts.append(o)
    return opts, len(muon_p), len(adam_p)


class LoraBranch(nn.Module):
    """A and B for y += scale * B(Ax). B starts at zero so the branch begins as the base model."""

    def __init__(self, rows, cols, rank):
        super().__init__()
        self.A = nn.Parameter(torch.randn(rank, cols) / math.sqrt(cols))
        self.B = nn.Parameter(torch.zeros(rows, rank))


def attach_lora(model, rank, alpha):
    scale = float(alpha) / float(rank)
    model.lora_rank = int(rank)
    model.lora_alpha = float(alpha)
    for blk in model.blocks:
        blk.lora_scale = scale
        pairs = [("wq", blk.wq), ("wk", blk.wk), ("wv", blk.wv), ("wo", blk.wo)]
        if blk.moe is None:
            pairs += [("f1", blk.f1), ("f2", blk.f2)]
        for name, mod in pairs:
            rows, cols = mod.weight.shape
            blk.add_module("lora_" + name, LoraBranch(rows, cols, rank).to(mod.weight.device))
            mod.weight.requires_grad_(False)
    return model


def export_lora_file(model, path):
    import tlora_io
    ads = []
    for li, blk in enumerate(model.blocks):
        for name in tlora_io.TARGETS:
            branch = getattr(blk, "lora_" + name, None)
            if branch is None:
                continue
            ads.append({
                "layer": li,
                "name": name,
                "A": branch.A.detach().float().cpu().numpy(),
                "B": branch.B.detach().float().cpu().numpy(),
            })
    spec = {
        "VOCAB": model.VOCAB, "CTX": model.CTX, "D": model.D, "L": model.L,
        "H": model.H, "HID": model.HID, "rank": model.lora_rank, "alpha": model.lora_alpha,
        "kvHeads": int(getattr(model, "kv_heads", 0) or 0),
        "baseCrc": int(getattr(model, "base_crc", 0) or 0),
        "id": getattr(model, "lora_id", "") or "",
        "loopControl": getattr(model, "lora_loop_control", None),
    }
    return tlora_io.write_tlora(path, spec, ads)


def window_95_bounds(ctx_len):
    """Return (ctx_95, rem_5) for the 2026-11-30 Large-Briefs-One-Body rule."""
    c = max(4, int(ctx_len))
    ctx_95 = max(2, int(c * 0.95))
    if ctx_95 >= c:
        ctx_95 = c - 1
    return ctx_95, max(1, c - ctx_95)


def sanitize_prompt_body_ids(ids):
    """End token (1) ends an answer; it never splits the prompt body that came before it."""
    return [int(tid) if int(tid) > 1 else 32 for tid in ids]


def _token_salience_score(tid):
    t = int(tid)
    if t <= 32:
        return 0
    if t >= 256:
        return 4
    if (48 <= t <= 57) or (65 <= t <= 90) or (97 <= t <= 122) or t == 95:
        return 3
    if 33 <= t < 127:
        return 2
    return 1


def condense_overflow_tokens(overflow_ids, target_len):
    """Condense tokens past 95% into target_len tokens while preserving start, middle, and end.

    Never performs a head-and-tail cut that drops the middle: partitions the entire overflow
    [0, N) into uniform chronological regions and selects the highest-salience contiguous
    micro-span inside every region so information from every part of the body survives.
    """
    clean = sanitize_prompt_body_ids(overflow_ids)
    cap = max(1, int(target_len))
    n = len(clean)
    if n == 0:
        return []
    if n <= cap:
        return clean[:cap]
    span_w = min(4, max(1, cap // 8)) if cap >= 8 else 1
    n_groups = max(1, cap // span_w)
    out = []
    seen_first = set()
    for g in range(n_groups):
        reg_lo = (g * n) // n_groups
        reg_hi = ((g + 1) * n) // n_groups
        if reg_hi <= reg_lo:
            reg_hi = min(n, reg_lo + 1)
        w = min(span_w, reg_hi - reg_lo, cap - len(out))
        if w <= 0:
            break
        max_start = max(reg_lo, reg_hi - w)
        if g == n_groups - 1 and max_start > reg_lo:
            best_pos = max_start
        else:
            stride = max(1, (max_start - reg_lo) // 16)
            best_pos = reg_lo
            best_sc = -1
            pos = reg_lo
            while pos <= max_start:
                sc = 0
                for k in range(w):
                    sc += _token_salience_score(clean[pos + k])
                lead = clean[pos]
                if lead not in seen_first and lead > 32:
                    sc += 2
                if sc > best_sc:
                    best_sc = sc
                    best_pos = pos
                pos += stride
        seen_first.add(clean[best_pos])
        out.extend(clean[best_pos:best_pos + w])
        if len(out) >= cap:
            break
    if len(out) < cap:
        rem = cap - len(out)
        mid_lo = n // 3
        mid_hi = max(mid_lo + 1, (2 * n) // 3)
        for k in range(rem):
            idx = mid_lo + ((k * (mid_hi - mid_lo)) // max(1, rem))
            out.append(clean[min(n - 1, idx)])
    return out[:cap]


def prepare_training_sequence(p_raw, t_raw, ctx_len, max_tgt_override=None):
    """Build (seq_list, start_idx, case_name):
      - Pure one-body continuation rows (empty t_raw):
          1. Under 95% (len(p) < ctx_95): single contiguous prompt body alone; nothing concatenated.
          2. At 95%    (len(p) == ctx_95): whole brief + end token 1.
          3. Past 95%  (len(p) > ctx_95): first 95% whole + condensed overflow concatenation.
      - Supervised SFT {prompt, target} pairs (non-empty t_raw):
          * Strips internal end tokens from prompt body; condenses ONLY overflow past 95% when len(p) > ctx_95.
          * Separates prompt and target with token [1] (start_idx = len(p_eff) + 1).
          * NEVER appends trailing EOS [1] if target had to be truncated (zero mid-code EOS poisoning!).
    """
    ctx_95, rem_5 = window_95_bounds(ctx_len)
    p = sanitize_prompt_body_ids(p_raw)
    ans = sanitize_prompt_body_ids(t_raw or [])

    if ans:
        tgt_budget = int(max_tgt_override) if max_tgt_override is not None else max(rem_5, int(ctx_len) - len(p) - 2)
        tgt_budget = max(1, min(int(ctx_len) - 2, tgt_budget))
        max_p_for_ans = max(1, min(ctx_95, int(ctx_len) - min(len(ans), tgt_budget) - 2))
        if len(p) <= max_p_for_ans:
            p_eff = p if p else [32]
            c_name = "sft_fit"
        elif len(p) <= ctx_95 and len(p) + 2 <= int(ctx_len):
            p_eff = p
            c_name = "sft_under_95"
        else:
            keep_head = max(1, int(max_p_for_ans * 0.90))
            cond_len = max(1, max_p_for_ans - keep_head)
            p_eff = p[:keep_head] + condense_overflow_tokens(p[keep_head:], cond_len)
            c_name = "sft_condensed"
        room_after_sep = max(1, int(ctx_len) - len(p_eff) - 1)
        use_cap = min(len(ans), tgt_budget, room_after_sep)
        was_truncated = len(ans) > use_cap or (len(p_eff) + 1 + use_cap >= int(ctx_len) + 1)
        ans_slice = ans[:use_cap]
        tail_eos = [] if was_truncated else [1]
        seq = (p_eff + [1] + ans_slice + tail_eos)[:int(ctx_len) + 1]
        return seq, len(p_eff) + 1, c_name

    ans_limit = rem_5 if max_tgt_override is None else max(1, min(rem_5, int(max_tgt_override)))

    if len(p) < ctx_95:
        if len(p) == 0:
            seq = [32, 32]
        elif len(p) == 1:
            seq = [p[0], p[0]]
        else:
            seq = p[:ctx_len + 1]
        return seq, 1, "under_95"

    if len(p) == ctx_95:
        seq = (p + [1])[:ctx_len + 1]
        return seq, len(p), "at_95"

    # Past 95%: keep first 95% whole; condense ONLY the overflow past 95% without dropping middle.
    head_95 = p[:ctx_95]
    overflow = p[ctx_95:]
    cond_budget = max(1, (ctx_len + 1) - ctx_95)
    condensed = condense_overflow_tokens(overflow, cond_budget)
    seq = (head_95 + condensed)[:ctx_len + 1]
    if len(seq) < 2:
        seq = [32, 32]
    return seq, 1, "past_95"


def build_fim_pair(prompt_ids, target_ids, enc_fn, max_p, max_tgt):
    """Place <PRE> pre <SUF> suf <MID> in the prompt and the middle span in the target."""
    if len(target_ids) < 9:
        return prompt_ids, target_ids
    a = max(1, len(target_ids) // 3)
    b = max(a + 1, (2 * len(target_ids)) // 3)
    pre, mid, suf = target_ids[:a], target_ids[a:b], target_ids[b:]
    mid_tag = sanitize_prompt_body_ids(enc_fn(" <MID>"))
    fim_body = sanitize_prompt_body_ids(prompt_ids + enc_fn("\n<PRE> ") + pre + enc_fn(" <SUF> ") + suf)
    fim_prompt = fim_body + mid_tag
    if len(fim_prompt) > max_p:
        keep_95 = max(1, int(max_p * 0.95))
        rem_budget = max(1, max_p - keep_95)
        if rem_budget > len(mid_tag) + 1 and keep_95 < len(fim_body):
            cond = condense_overflow_tokens(fim_body[keep_95:], rem_budget - len(mid_tag))
            fim_prompt = (fim_body[:keep_95] + cond + mid_tag)[:max_p]
        else:
            fim_prompt = fim_prompt[:keep_95] + condense_overflow_tokens(fim_prompt[keep_95:], max_p - keep_95)
    return fim_prompt, mid[:max_tgt]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pairs"); ap.add_argument("out")
    ap.add_argument("--VOCAB", type=int, default=256); ap.add_argument("--CTX", type=int, default=256)
    ap.add_argument("--D", type=int, default=64); ap.add_argument("--L", type=int, default=4)
    ap.add_argument("--H", type=int, default=4); ap.add_argument("--HID", type=int, default=128)
    ap.add_argument("--no-rope", action="store_true")
    ap.add_argument("--epochs", type=int, default=40); ap.add_argument("--lr", type=float, default=3e-3,
                    help="AdamW rate (embeddings, norms, router, heads; everything with --optimizer adamw)")
    ap.add_argument("--muon-lr", type=float, default=0.02, help="Muon rate for the 2D weight matrices")
    ap.add_argument("--optimizer", choices=["muon", "adamw"], default="muon")
    ap.add_argument("--batch", type=int, default=16); ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--train-loops", type=int, default=1, help="Unroll the L blocks this many times with shared weights (1 = one pass)")
    ap.add_argument("--tokenizer", default=None, help="CodeSubwordTokenizer.toJSON() vocab.json; VOCAB becomes len(vocab) unless --VOCAB is set")
    ap.add_argument("--max-target-tokens", type=int, default=256, help="Max target tokens per sample (default 256)")
    ap.add_argument("--val-frac", type=float, default=0.1, help="share of the rows held out for val_loss / val_bpb (0 = none)")
    ap.add_argument("--moe", action="store_true", help="semantic Top-K micro mixture of experts (exports FLAG_MOE)")
    ap.add_argument("--moe-experts", type=int, default=8); ap.add_argument("--moe-topk", type=int, default=2)
    ap.add_argument("--moe-hid", type=int, default=0, help="expert hidden width (default HID // 2, at least 8)")
    ap.add_argument("--moe-first", type=int, default=0, help="first block that is a MoE block (the ones before stay dense)")
    ap.add_argument("--moe-bias-rate", type=float, default=0.001, help="step of the aux-loss-free load bias")
    ap.add_argument("--bitnet-158", action="store_true", help="ternary quantisation-aware training of the block weights")
    ap.add_argument("--deeploop", action="store_true", help="visit-aware residual scaling 1/sqrt(k+1) (needs --train-loops > 1)")
    ap.add_argument("--banach-align", action="store_true", help="Banach fixed-point contraction damping & penalty (exports LOOPX scaleMode=2)")
    ap.add_argument("--banach-gamma", type=float, default=0.75, help="Banach contraction factor gamma in (0,1) (default 0.75)")
    ap.add_argument("--banach-weight", type=float, default=0.05, help="weight on Banach contraction loss during looped training")
    ap.add_argument("--control-only", action="store_true", help="rse_looper surgical mode: freeze base experts/projections; train only g1/g2/gf, MoE routers, wo, and heads")
    ap.add_argument("--smelt", action="store_true", help="later visits loop only the middle blocks (needs --train-loops > 1)")
    ap.add_argument("--smelt-from", type=int, default=-1); ap.add_argument("--smelt-to", type=int, default=-1)
    ap.add_argument("--mtp", action="store_true", help="2-step multi-token-prediction auxiliary head (training only)")
    ap.add_argument("--mtp-weight", type=float, default=0.3)
    ap.add_argument("--var-ctx", default=None,
                    help="comma-separated CTX buckets for multi-length RoPE curricula, e.g. 256,512,1024,1536,2048; "
                         "model CTX becomes the max bucket; each batch randomly truncates to one bucket")
    ap.add_argument("--bf16", action="store_true", default=True, help="CUDA BF16 Tensor Core autocast (enabled by default; pass --fp32 to disable)")
    ap.add_argument("--fp32", "--no-bf16", dest="bf16", action="store_false", help="disable BF16 autocast and force FP32 on CUDA")
    ap.add_argument("--sdpa", action="store_true", default=True, help="F.scaled_dot_product_attention FlashAttention-2 (enabled by default; auto-disabled with --bitnet-158)")
    ap.add_argument("--no-sdpa", dest="sdpa", action="store_false", help="disable SDPA and use explicit attention matrix")
    ap.add_argument("--grad-accum", type=int, default=1, help="micro-batches per optimiser step")
    ap.add_argument("--grad-ckpt", action="store_true", help="recompute each block on the backward pass")
    ap.add_argument("--chunked-ce", action="store_true", help="tiled linear LM-head + cross-entropy to cut peak logit VRAM by 50-85%%")
    ap.add_argument("--compile", action="store_true", help="torch.compile the model (optional, CUDA)")
    ap.add_argument("--ema", type=float, default=0.0, help="EMA decay, 0 keeps the live weights (try 0.999)")
    ap.add_argument("--resume", default=None, help="warm-start from a dense .roy3 (no MoE, no loop extension)")
    ap.add_argument("--distill-from", default=None, help="frozen .roy3 teacher; KL is added to the loss")
    ap.add_argument("--distill-weight", type=float, default=0.5)
    ap.add_argument("--lora-rank", type=int, default=0, help="train a side branch and write a .tlora next to the .roy3")
    ap.add_argument("--no-threejs", action="store_true",
                    help="LEFT: skip the CCORE Three.js mix gate (Scenes, Scenes-v2, GLB-Assets)")
    ap.add_argument("--lora-alpha", type=float, default=0.0, help="LoRA alpha (default: the rank)")
    ap.add_argument("--lora-out", default=None, help=".tlora path (default: the .roy3 path with a .tlora suffix)")
    ap.add_argument("--lora-base", default=None, help="existing .roy3 this cartridge must attach to; its checksum is written into the .tlora and the base weights stay frozen")
    ap.add_argument("--save-every", type=int, default=0, help="write a .roy3 checkpoint every N epochs (0 = only the final file)")
    ap.add_argument("--gpu-queue", action="store_true", help="take a GPU-arbiter lease before CUDA work")
    ap.add_argument("--gpu-workload", default="harness_llm")
    ap.add_argument("--gpu-vram-mb", type=int, default=4000)
    ap.add_argument("--dual", action="store_true",
                    help="train on the 3090 and the 4060 Ti together (uneven data parallel). Takes a lease on each card.")
    ap.add_argument("--dual-share", type=float, default=0.6,
                    help="fraction of each batch on the 3090 (default 0.6; a batch of 16 is 10 and 6)")
    ap.add_argument("--pretrain", default=None, help="uint16 memmap or HF dataset id; large downloads need EVELYN_DATA_DISK")
    ap.add_argument("--fim", action="store_true", help="fill-in-the-middle on about half of the JavaScript rows")
    ap.add_argument("--warmup-steps", type=int, default=0)
    ap.add_argument("--decay-frac", type=float, default=0.2, help="WSD linear cooldown fraction")
    ap.add_argument("--relu2", action="store_true", help="ReLU squared / top-k sparse ReLU, exports FLAG_RELU2")
    ap.add_argument("--kv-heads", type=int, default=0, help="grouped-query heads, exports FLAG_GQA when > 0")
    ap.add_argument("--engram", action="store_true", help="fit a hashed n-gram table and export FLAG_ENGRAM")
    ap.add_argument("--rope-base", type=float, default=10000.0)
    ap.add_argument("--checkpoint", default=None, help="write or resume a .pt that holds weights, optimizer momentum, step and RNG")
    ap.add_argument("--tokens", type=int, default=0, help="cap --pretrain at this many uint16 tokens")
    ap.add_argument("--also-sft", action="store_true", help="after --pretrain, also run the pairs SFT loop")
    ap.add_argument("--protocol-only", action="store_true", help="print the 3-stage plan and exit before any download or step")
    ap.add_argument("--z-loss", type=float, default=0.0, help="PaLM/OLMo-2 logit z-loss coefficient (e.g. 1e-4)")
    ap.add_argument("--matryoshka", action="store_true", help="co-train nested width slice on 30%% of steps")
    ap.add_argument("--matryoshka-width", type=float, default=0.5, help="width multiplier for Matryoshka slice (e.g. 0.5 or 0.75)")
    ap.add_argument("--export-mid", default=None, help="also slice and export a standalone 0.75x Mid .roy3")
    ap.add_argument("--export-micro", default=None, help="also slice and export a standalone Micro .roy3")
    ap.add_argument("--pack-intra-doc", action="store_true", help="pack variable-length sequences with intra-doc block-diagonal causal mask")
    ap.add_argument("--length-bucket", action="store_true", default=True, help="windowed sequence-length bucketing to eliminate padding waste on mixed-length CTX=8192 corpora (default ON)")
    ap.add_argument("--no-length-bucket", dest="length_bucket", action="store_false", help="disable windowed sequence-length bucketing")
    ap.add_argument("--awq-smooth", action="store_true", help="apply AWQ-Lite smooth channel scaling before ternary/int8 export")
    ap.add_argument("--unlikelihood-rep", type=float, default=0.0, help="4-gram repetition unlikelihood penalty weight (e.g. 0.05)")
    ap.add_argument("--qat-cooldown-frac", type=float, default=0.0, help="Run A Safe Baseline: train BF16 first, enable QAT only in final fraction of steps (e.g. 0.20)")
    ap.add_argument("--ternary-cooldown-frac", type=float, default=0.0, help="Staged BitNet 1.58: train BF16 first, enable ternary STE in final fraction & export ternary (e.g. 0.35)")
    ap.add_argument("--layerskip-exit", action="store_true", help="Run B Triple Stack: auxiliary early-exit head loss at L//2")
    ap.add_argument("--layerskip-weight", type=float, default=0.15, help="weight for LayerSkip auxiliary loss (e.g. 0.03 for gentle curriculum)")
    ap.add_argument("--layerskip-start-frac", type=float, default=0.0, help="fraction of training elapsed before LayerSkip activates (e.g. 0.85)")
    ap.add_argument("--anna", action="store_true", help="Activation Nearest-Neighbour Alignment (the-puzzler/ANNA) across layer visits")
    ap.add_argument("--anna-lam", type=float, default=0.15, help="ANNA peak regularisation strength lambda (default 0.15)")
    ap.add_argument("--anna-k-first", type=int, default=128, help="ANNA neighbour count in first visit, shrinking geometrically to --anna-k-last")
    ap.add_argument("--anna-k-last", type=int, default=5, help="ANNA neighbour count in final visit (default 5)")
    ap.add_argument("--anna-anchors", type=int, default=256, help="ANNA anchors sampled per micro-batch (default 256)")
    ap.add_argument("--anna-pool", type=int, default=1024, help="ANNA valid-token pool sampled per micro-batch (default 1024)")
    ap.add_argument("--anna-warmup-frac", type=float, default=0.10, help="ANNA off for warmup_frac, linear ramp over next warmup_frac (default 0.10)")
    ap.add_argument("--anna-polish-frac", type=float, default=0.35, help="ANNA polish decay fraction at end of training (default 0.35)")
    ap.add_argument("--anna-mode", choices=["residual", "attn"], default="residual", help="representation aligned by ANNA (residual or attn)")
    ap.add_argument("--cuda-device", type=int, default=-1, help="CUDA device index (-1 = auto-pick GPU with most free VRAM)")
    a = ap.parse_args()
    if a.protocol_only:
        disk = os.environ.get("EVELYN_DATA_DISK", "")
        print(json.dumps({
            "disk": disk or None,
            "download": bool(disk),
            "stages": ["pretrain", "midtrain", "posttrain"],
            "mix": "75 English / 25 JavaScript",
            "vocab": [4096, 8192],
            "relu2": a.relu2, "kvHeads": a.kv_heads, "ropeBase": a.rope_base,
            "note": "Set EVELYN_DATA_DISK before any FineWeb or Stack download. Smoke with tools/vnext_smoke.mjs first."
        }, indent=2))
        return
    _require_threejs_mix(a.pairs, a.no_threejs)
    if a.lora_rank and not a.bitnet_158:
        print("LEFT: --lora-rank without --bitnet-158 refuses the export. "
              "The file Evelyn loads is the ternary image plus .tlora. "
              "The float master stays for the straight-through step; it is not dropped.")
        sys.exit(1)
    SCHED["warmup"] = int(a.warmup_steps or 0)
    if any(x == "--decay-frac" for x in sys.argv):
        SCHED["decay"] = float(a.decay_frac)
    ddp_world = int(os.environ.get("WORLD_SIZE", "1"))
    ddp_rank = int(os.environ.get("RANK", "0"))
    ddp_local = int(os.environ.get("LOCAL_RANK", "0"))
    if ddp_world > 1 and torch.cuda.is_available():
        import torch.distributed as dist
        if not dist.is_initialized():
            dist.init_process_group(backend="nccl")
        torch.cuda.set_device(ddp_local)
    torch.manual_seed(a.seed); np.random.seed(a.seed)
    if torch.cuda.is_available():
        if ddp_world > 1:
            device = "cuda:%d" % ddp_local
        elif a.dual:
            device = "cuda"
        elif a.cuda_device >= 0:
            device = "cuda:%d" % a.cuda_device
        else:
            best_i, best_free = 0, -1
            for gi in range(torch.cuda.device_count()):
                try:
                    free_b, _tot_b = torch.cuda.mem_get_info(gi)
                except Exception:
                    free_b = 0
                if free_b > best_free:
                    best_free, best_i = free_b, gi
            device = "cuda:%d" % best_i
    else:
        device = "cpu"
    if a.dual and not (0.05 <= a.dual_share <= 0.95):
        sys.exit("--dual-share must be between 0.05 and 0.95")
    if a.dual and device != "cuda":
        sys.exit("--dual needs CUDA. The JavaScript trainer stays the no-GPU path.")
    if a.dual and torch.cuda.device_count() < 2:
        sys.exit("--dual needs both cards visible (found %d). Run this script with --dual on its own. "
                 "gpu_arbiter run pins CUDA_VISIBLE_DEVICES to one card, which hides the other." % torch.cuda.device_count())
    gpu_cm = contextlib.nullcontext()
    dual_lease = None
    if device == "cuda" and (a.gpu_queue or a.dual):
        arbiter = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "CalderaWorld_2026-10-24", "tools"))
        sys.path.insert(0, arbiter)
        if a.dual:
            dual_lease = _TwoCardLease(a.gpu_workload, a.gpu_vram_mb)
            gpu_cm = dual_lease
            print("gpu queue: %s on the 3090 and the 4060 Ti" % a.gpu_workload)
        elif a.gpu_queue:
            from gpu_arbiter import lease
            gpu_cm = lease(a.gpu_workload, vram_mb=a.gpu_vram_mb, note="train_roy3.py")
            print("gpu queue: %s" % a.gpu_workload)

    var_ctx_buckets = None
    if a.var_ctx:
        var_ctx_buckets = sorted(set(int(x.strip()) for x in a.var_ctx.split(",") if x.strip()))
        if not var_ctx_buckets or min(var_ctx_buckets) < 16:
            sys.exit("--var-ctx needs positive integers >= 16")
        a.CTX = max(a.CTX, max(var_ctx_buckets))
        print("var-ctx buckets: %s (model CTX=%d)" % (var_ctx_buckets, a.CTX))

    tok = load_tokenizer(a.tokenizer) if a.tokenizer else None
    vocab_override = any(x == "--VOCAB" for x in sys.argv)
    if tok is not None and not vocab_override:
        a.VOCAB = len(tok.vocab)
    ctx_95, rem_5 = window_95_bounds(a.CTX)
    explicit_max_tgt = any(x == "--max-target-tokens" or x.startswith("--max-target-tokens=") for x in sys.argv)
    max_tgt = max(1, min(a.CTX - 2, int(a.max_target_tokens))) if explicit_max_tgt else max(rem_5, a.CTX // 2)
    max_p = ctx_95

    if (a.deeploop or a.smelt or a.banach_align) and a.train_loops < 2:
        sys.exit("--deeploop, --banach-align and --smelt need --train-loops > 1")
    if a.moe and not (1 <= a.moe_topk <= a.moe_experts and 2 <= a.moe_experts <= 64):
        sys.exit("--moe needs 2 <= --moe-experts <= 64 and 1 <= --moe-topk <= --moe-experts")
    if a.moe and not (0 <= a.moe_first < a.L):
        sys.exit("--moe-first must be inside 0..L-1")
    moe = None
    if a.moe:
        eh = a.moe_hid if a.moe_hid > 0 else max(8, a.HID // 2)
        moe = {"experts": a.moe_experts, "topk": a.moe_topk, "hid": eh, "first": a.moe_first}
    smelt = None
    if a.smelt:
        lo, hi = a.smelt_from, a.smelt_to
        if lo < 0 or hi < 0:
            q = (a.L + 3) // 4                       # drop a quarter of the blocks (rounded up) from each end
            lo, hi = q, a.L - q
        if not (0 <= lo < hi <= a.L) or hi - lo == a.L:
            print("warning: --smelt has no middle to loop (L=%d); looping every block instead" % a.L)
            smelt = None
        else:
            smelt = (lo, hi)
    QAT["on"] = bool(a.bitnet_158)

    _enc_memo = {}

    def enc(text):
        hit = _enc_memo.get(text)
        if hit is not None:
            return hit
        res = tok.encode(text) if tok is not None else encode_tokens(text, a.VOCAB)
        if len(_enc_memo) < 90000:
            _enc_memo[text] = res
        return res

    def tbytes(ids):
        """bytes of the target text behind these tokens (a subword token is its characters, a byte token one byte)"""
        n = 0
        for i in ids:
            if i <= 1:
                continue
            n += len(tok.vocab[i]) if (tok is not None and i < len(tok.vocab)) else 1
        return n

    rows = [json.loads(l) for l in open(a.pairs, encoding="utf-8") if l.strip()]
    nheads = max((len(r.get("heads") or []) for r in rows), default=0)
    samples = []
    case_counts = {"under_95": 0, "at_95": 0, "past_95": 0}
    for r in rows:
        p = sanitize_prompt_body_ids(enc(r["prompt"]))
        t = sanitize_prompt_body_ids(enc(r.get("target") or ""))
        if a.fim and t and len(p) >= ctx_95 and ("function" in r.get("target", "") or "{" in r.get("target", "") or ".js" in str(r.get("kind", ""))):
            if (hash(r.get("target", "")) & 1) == 0 and len(t) >= 9:
                p, t = build_fim_pair(p, t, enc, ctx_95, max_tgt)
        seq_list, start_idx, case_name = prepare_training_sequence(
            p, t, a.CTX, max_tgt_override=(max_tgt if explicit_max_tgt else None)
        )
        case_counts[case_name] = case_counts.get(case_name, 0) + 1
        seq = torch.tensor(seq_list, dtype=torch.long)
        group = r.get("group") or r.get("kind") or (str(r.get("id") or "misc").split("_")[0])
        samples.append((seq, start_idx, r.get("heads"), max(1, tbytes(seq_list[start_idx:])), group, p, t))
    print("window 95%% layout (CTX=%d, brief_95=%d, ans_5=%d): under_95=%d, at_95=%d, past_95=%d" % (
        a.CTX, ctx_95, rem_5, case_counts["under_95"], case_counts["at_95"], case_counts["past_95"]))

    # Group-level held-out split: entire domain/template groups go to val (no duplicate leakage).
    val = []
    if a.val_frac > 0 and len(samples) >= 2:
        by_group = {}
        for i, s in enumerate(samples):
            g = s[4]
            by_group.setdefault(g, []).append(i)
        groups = sorted(by_group.keys())
        rng_split = np.random.default_rng(a.seed + 1000)
        rng_split.shuffle(groups)
        n_val_target = min(len(samples) - 1, max(1, int(round(len(samples) * a.val_frac))))
        val_idx = set()
        for g in groups:
            if len(val_idx) >= n_val_target:
                break
            # Keep at least one train group always.
            if len(val_idx) + len(by_group[g]) >= len(samples):
                continue
            val_idx.update(by_group[g])
        if not val_idx:
            # Fallback to row split if groups are too coarse.
            perm = rng_split.permutation(len(samples))
            val_idx = set(int(k) for k in perm[:n_val_target])
        val = [samples[k] for k in range(len(samples)) if k in val_idx]
        samples = [samples[k] for k in range(len(samples)) if k not in val_idx]
        print("group val split: %d groups total, %d val groups, %d val rows" % (
            len(groups), len({s[4] for s in val}), len(val)))

    if a.kv_heads and (a.kv_heads < 1 or a.H % a.kv_heads != 0):
        sys.exit("--kv-heads must divide --H")
    model = Roy3Torch(a.VOCAB, a.CTX, a.D, a.L, a.H, a.HID, not a.no_rope, nheads, a.train_loops,
                       moe=moe, deeploop=a.deeploop, smelt=smelt, mtp=a.mtp,
                       kv_heads=a.kv_heads, relu2=a.relu2, rope_base=a.rope_base,
                       banach_align=a.banach_align, banach_gamma=a.banach_gamma).to(device)
    if a.resume and str(a.resume).endswith(".pt") and os.path.isfile(a.resume):
        ck = torch.load(a.resume, map_location=device)
        model.load_state_dict(ck["model"] if isinstance(ck, dict) and "model" in ck else ck, strict=False)
        print("resumed checkpoint %s" % a.resume)
    elif a.resume:
        import train_roy3_continual as continual
        warm = continual.load_roy3_weights(a.resume, device)
        if (warm.VOCAB, warm.CTX, warm.D, warm.L, warm.H, warm.HID) != (model.VOCAB, model.CTX, model.D, model.L, model.H, model.HID):
            sys.exit("--resume file has a different shape than this run")
        model.load_state_dict(warm.state_dict(), strict=False)
        print("resumed from %s" % a.resume)
    if a.lora_rank:
        alpha = a.lora_alpha if a.lora_alpha else float(a.lora_rank)
        attach_lora(model, a.lora_rank, alpha)
        print("lora rank %d alpha %s (base block weights frozen)" % (a.lora_rank, alpha))
        if a.lora_base:
            for n, p in model.named_parameters():
                if "lora_" not in n:
                    p.requires_grad_(False)
            print("lora base frozen to match %s" % a.lora_base)
    if a.control_only:
        for n, p in model.named_parameters():
            keep = (
                ".g1." in n or ".g2." in n or n.startswith("gf.") or
                ".wo." in n or ".router." in n or n.startswith("head.") or
                "lora_wo" in n or "lora_router" in n
            )
            p.requires_grad_(keep)
        print("control-only surgical mode active (rse_looper subset unfrozen)")
    model.grad_ckpt = bool(a.grad_ckpt)
    model.layerskip_exit = bool(a.layerskip_exit)
    SDPA["on"] = bool(a.sdpa and not a.bitnet_158)
    teacher = None
    if a.distill_from:
        import train_roy3_continual as continual
        teacher = continual.load_roy3_weights(a.distill_from, device)
        teacher.eval()
        for p in teacher.parameters():
            p.requires_grad_(False)
        print("distilling from %s" % a.distill_from)
    model_call = model
    if a.compile:
        model_call = torch.compile(model, dynamic=True)
        print("torch.compile (dynamic=True) is on")
    opts, n_muon, n_adam = build_optimizers(model, a)
    resumed_sft_ep = 0
    resumed_sft_step = 0
    if a.resume and str(a.resume).endswith(".pt") and os.path.isfile(a.resume):
        ck_opt = torch.load(a.resume, map_location=device)
        if isinstance(ck_opt, dict):
            if "opts" in ck_opt and len(ck_opt["opts"]) == len(opts):
                for o, st in zip(opts, ck_opt["opts"]):
                    try:
                        o.load_state_dict(st)
                    except Exception:
                        pass
                print("restored optimizer momentum states from %s" % a.resume)
            if int(ck_opt.get("epoch") or 0) > 0 and int(ck_opt.get("epoch") or 0) < a.epochs:
                resumed_sft_ep = int(ck_opt["epoch"])
                resumed_sft_step = int(ck_opt.get("step") or 0)
                print("resuming SFT from epoch %d/%d (step %d)" % (resumed_sft_ep, a.epochs, resumed_sft_step))
    ema_slots = []
    if a.ema and a.ema > 0:
        for p in model.parameters():
            if p.requires_grad:
                ema_slots.append((p, p.detach().clone()))
        print("ema decay %s over %d tensors" % (a.ema, len(ema_slots)))
    rng = np.random.default_rng(a.seed)

    n_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
    if a.mtp:
        n_params_export = n_params - sum(p.numel() for p in list(model.mtp_proj.parameters()) + list(model.mtp_norm.parameters()))
    else:
        n_params_export = n_params
    active = n_params_export
    if moe is not None:
        exp_total = sum(m.w1.numel() + m.w2.numel() for m in model.moe_layers())
        active = n_params_export - exp_total * (moe["experts"] - moe["topk"]) // moe["experts"]
    n_target_tok = sum(len(s[0]) - s[1] for s in samples)
    tok_seen = n_target_tok * a.epochs
    tpp = tok_seen / max(1, n_params_export)
    print("rows: %d train, %d held-out | params %d (exported %d%s) | muon tensors %d, adamw tensors %d | optimizer %s%s%s%s%s%s" % (
        len(samples), len(val), n_params, n_params_export, (", active %d" % active) if moe is not None else "", n_muon, n_adam, a.optimizer,
        " | moe %dx top%d hid %d from block %d" % (moe["experts"], moe["topk"], moe["hid"], moe["first"]) if moe else "",
        " | bitnet-158 QAT" if QAT["on"] else "",
        " | deeploop" if a.deeploop else "", (" | smelt %d..%d" % smelt) if smelt else "", " | mtp" if a.mtp else ""))
    print("passes per example: %d | target tokens seen: %d | tokens per parameter (TPP): %.3f" % (a.epochs, tok_seen, tpp))
    if a.epochs > 50:
        print("WARNING: %d passes over each example (more than 50): the model will memorise them. Add data or lower --epochs." % a.epochs)

    def batch_of(chunk, ctx_cap=None, dev=None):
        # Optional ctx_cap truncates for --var-ctx. Prefer shortening the TARGET, never
        # left-slicing the prompt off the front of the sequence (prompt lives in seq[:start]).
        capped = []
        for item in chunk:
            seq, start, hv, tb = item[0], item[1], item[2], item[3]
            if ctx_cap is not None and len(seq) > ctx_cap + 1:
                keep = ctx_cap + 1
                # Always route bucket overflows through 3-case prepare_training_sequence (zero head+tail or tail-drop).
                if False and start + 1 < keep:
                    seq = seq[:keep]
                    # start unchanged — prompt intact
                else:
                    if len(item) >= 7:
                        p_orig, t_orig = item[5], item[6]
                    else:
                        s_l = seq.tolist() if torch.is_tensor(seq) else list(seq)
                        p_orig = s_l[:start]
                        t_orig = [tok_i for tok_i in s_l[start:] if tok_i > 1] if start > 1 else []
                    seq_c, start_c, _ = prepare_training_sequence(p_orig, t_orig, ctx_cap)
                    seq = torch.tensor(seq_c, dtype=torch.long)
                    start = start_c
                    tb = max(1, tbytes(seq_c[start_c:]))
            capped.append((seq, start, hv, tb))
        n = max(len(s[0]) for s in capped) - 1
        if ctx_cap is not None:
            n = min(n, ctx_cap)
        x = torch.zeros(len(capped), n, dtype=torch.long)
        y = torch.full((len(capped), n), -100, dtype=torch.long)
        for b, (seq, start, _, _) in enumerate(capped):
            sl = min(len(seq) - 1, n)
            seq_t = seq if torch.is_tensor(seq) else torch.tensor(seq, dtype=torch.long)
            x[b, :sl] = seq_t[:sl]
            y[b, :sl] = seq_t[1:sl + 1]
            y[b, :max(0, min(start - 1, sl))] = -100
        tgt_dev = device if dev is None else dev
        if str(tgt_dev).startswith("cuda"):
            return x.pin_memory().to(tgt_dev, non_blocking=True), y.pin_memory().to(tgt_dev, non_blocking=True), n
        return x.to(tgt_dev), y.to(tgt_dev), n

    @torch.no_grad()
    def evaluate():
        if not val:
            return None
        model.eval()
        nats, ntok, nbytes = 0.0, 0, 0
        for i in range(0, len(val), a.batch):
            chunk = val[i:i + a.batch]
            x, y, _ = batch_of(chunk)
            logits, _, _ = model(x)
            nats += float(F.cross_entropy(logits.view(-1, a.VOCAB), y.view(-1), ignore_index=-100, reduction="sum").item())
            ntok += int((y != -100).sum().item())
            nbytes += sum(s[3] for s in chunk)
        model.train()
        return {"val_loss": nats / max(1, ntok), "val_bpb": nats / math.log(2.0) / max(1, nbytes)}

    steps_per_epoch = max(1, math.ceil(len(samples) / max(1, a.batch * ddp_world)))
    total_steps = steps_per_epoch * a.epochs
    step = 0
    model.train()
    gpu_cm.__enter__()
    replica = None
    replica_call = None
    teacher_slow = None
    fast_dev = device
    slow_dev = None

    def push_replica(params):
        if replica is None:
            return
        with torch.no_grad():
            if params:
                for src, dst in zip(model.parameters(), replica.parameters()):
                    dst.data.copy_(src.data, non_blocking=True)
            for src, dst in zip(model.buffers(), replica.buffers()):
                if src.shape == dst.shape and src.dtype == dst.dtype:
                    dst.copy_(src, non_blocking=True)

    def merge_moe_load():
        if replica is None or moe is None:
            return
        with torch.no_grad():
            for src, dst in zip(model.moe_layers(), replica.moe_layers()):
                src.load.add_(dst.load.to(src.load.device))
                dst.load.zero_()

    if a.dual:
        if dual_lease is not None:
            fast_i = _cuda_index(dual_lease.fast)
            slow_i = _cuda_index(dual_lease.slow)
        else:
            fast_i = next(i for i in range(torch.cuda.device_count()) if "3090" in torch.cuda.get_device_name(i))
            slow_i = next(i for i in range(torch.cuda.device_count()) if "4060" in torch.cuda.get_device_name(i))
        fast_dev = "cuda:%d" % fast_i
        slow_dev = "cuda:%d" % slow_i
        device = fast_dev
        model.to(fast_dev)
        if teacher is not None:
            teacher.to(fast_dev)
        replica = copy.deepcopy(model).to(slow_dev)
        replica.train()
        if teacher is not None:
            teacher_slow = copy.deepcopy(teacher).to(slow_dev)
            teacher_slow.eval()
        replica_call = replica
        if a.compile:
            replica_call = torch.compile(replica)
        push_replica(True)
        n_fast, n_slow = dual_cut(a.batch, a.dual_share)
        print("dual: %s gets %d/%d rows of a full batch, %s gets %d" % (
            torch.cuda.get_device_name(fast_i), n_fast, a.batch, torch.cuda.get_device_name(slow_i), n_slow))

    def part_loss(net, x, y, chunk, n, teacher_net):
        dev = x.device
        cast = torch.autocast("cuda", dtype=torch.bfloat16) if (a.bf16 and dev.type == "cuda") else contextlib.nullcontext()
        with cast:
            logits, heads, mtp_logits = net(x, want_mtp=a.mtp)
        logits = logits.float()
        if heads is not None:
            heads = heads.float()
        token_sum = F.cross_entropy(logits.view(-1, a.VOCAB), y.view(-1), ignore_index=-100, reduction="sum")
        ntok = (y != -100).sum().to(dtype=torch.float32).clamp(min=1)
        extra = torch.zeros((), device=dev, dtype=torch.float32)
        if teacher_net is not None:
            with torch.no_grad():
                with cast:
                    t_logits, _, _ = teacher_net(x)
            extra = extra + a.distill_weight * F.kl_div(
                F.log_softmax(logits, dim=-1), F.softmax(t_logits.float(), dim=-1), reduction="batchmean")
        if mtp_logits is not None:
            y2 = y[:, 1:]
            if bool((y2 != -100).any()):
                extra = extra + a.mtp_weight * F.cross_entropy(
                    mtp_logits.float().reshape(-1, a.VOCAB), y2.reshape(-1), ignore_index=-100)
        if heads is not None:
            h_losses = []
            for b, item in enumerate(chunk):
                start, hv = item[1], item[2]
                if hv:
                    pos = min(n - 1, max(0, start - 1))
                    tgt = torch.tensor(hv, dtype=torch.float32, device=dev)
                    h_losses.append(F.binary_cross_entropy_with_logits(heads[b, pos, :len(hv)], tgt))
            if h_losses:
                extra = extra + torch.stack(h_losses).mean()
        return token_sum, ntok, extra

    def dual_backward(chunk, ctx_cap, accum):
        n_fast, n_slow = dual_cut(len(chunk), a.dual_share)
        if n_slow == 0:
            return None
        fast_chunk, slow_chunk = chunk[:n_fast], chunk[n_fast:]
        xf, yf, nf = batch_of(fast_chunk, ctx_cap, dev=fast_dev)
        xs, ys, ns_ = batch_of(slow_chunk, ctx_cap, dev=slow_dev)
        sum_s, ntok_s, extra_s = part_loss(replica_call, xs, ys, slow_chunk, ns_, teacher_slow)
        sum_f, ntok_f, extra_f = part_loss(model_call, xf, yf, fast_chunk, nf, teacher)
        denom = (ntok_f.detach() + ntok_s.detach().to(fast_dev)).clamp(min=1)
        wf = n_fast / float(n_fast + n_slow)
        ws = n_slow / float(n_fast + n_slow)
        loss_s = sum_s / denom.to(slow_dev) + extra_s * ws
        loss_f = sum_f / denom + extra_f * wf
        (loss_s / accum).backward()
        (loss_f / accum).backward()
        torch.cuda.synchronize(slow_dev)
        torch.cuda.synchronize(fast_dev)
        for pp, ps in zip(model.parameters(), replica.parameters()):
            if ps.grad is None:
                continue
            g = ps.grad.to(pp.device, non_blocking=True)
            if pp.grad is None:
                pp.grad = g
            else:
                pp.grad.add_(g)
            ps.grad = None
        merge_moe_load()
        return float(loss_f.detach().item()) + float((sum_s / denom.to(slow_dev)).detach().item())

    def fit_engram(ids, slots=1024, scale=0.05):
        slots = 1 << int(math.floor(math.log(max(2, slots), 2)))
        acc = torch.zeros(slots, model.D)
        counts = torch.zeros(slots)
        emb = model.emb.weight.detach().float().cpu()
        prev = int(ids[0]) if len(ids) else 0
        for raw in ids[1:]:
            t = int(raw)
            if t < 0 or t >= model.VOCAB or prev < 0 or prev >= model.VOCAB:
                prev = t
                continue
            key = (prev * 131 + t) & (slots - 1)
            acc[key] += emb[prev]
            counts[key] += 1
            prev = t
        counts = counts.clamp(min=1).unsqueeze(1)
        model.engram_table = (acc / counts) * float(scale)
        model.engram_slots = slots
        print("engram pre-initialized slots=%d scale=%.3f (co-training enabled)" % (slots, scale))

    if a.pretrain:
        if not os.path.isfile(a.pretrain):
            sys.exit("--pretrain file is missing: %s (set EVELYN_DATA_DISK; do not download onto E:)" % a.pretrain)
        mm = np.memmap(a.pretrain, dtype=np.uint16, mode="r")
        ntok = int(a.tokens) if a.tokens else int(mm.shape[0])
        ntok = min(ntok, int(mm.shape[0]))
        if ntok < a.CTX + 2:
            sys.exit("--pretrain needs at least CTX+2 tokens")
        if a.engram:
            fit_engram(mm[:min(ntok, 50000)])
        steps = max(1, ntok // max(1, a.batch * ddp_world * a.CTX))
        if ddp_rank == 0:
            print("pretrain %s tokens %d steps %d ctx %d world %d" % (a.pretrain, ntok, steps, a.CTX, ddp_world))
        model.train()
        cursor = (ddp_rank * a.batch * a.CTX) % max(1, ntok - a.CTX - 1)
        for step_i in range(steps):
            prog_p = float(step_i) / float(max(1, steps))
            if a.ternary_cooldown_frac > 0.0:
                QAT["on"] = prog_p >= (1.0 - float(a.ternary_cooldown_frac))
            elif a.qat_cooldown_frac > 0.0 and not a.bitnet_158:
                QAT["on"] = prog_p >= (1.0 - float(a.qat_cooldown_frac))
            model.layerskip_exit = bool(a.layerskip_exit and prog_p >= float(a.layerskip_start_frac))
            xs, ys = [], []
            for _b in range(a.batch):
                if cursor + a.CTX + 1 > ntok:
                    cursor = 0
                window = np.asarray(mm[cursor:cursor + a.CTX + 1], dtype=np.int64)
                window = np.clip(window, 0, a.VOCAB - 1)
                cursor += a.CTX
                xs.append(window[:-1])
                ys.append(window[1:])
            x = torch.tensor(np.stack(xs), dtype=torch.long, device=device)
            y = torch.tensor(np.stack(ys), dtype=torch.long, device=device)
            for o in opts:
                o.zero_grad()
            if a.matryoshka and a.export_mid:
                w_mult_p = 0.75 if (step_i % 4 == 1) else (float(a.matryoshka_width) if (step_i % 4 == 2) else 1.0)
            else:
                w_mult_p = float(a.matryoshka_width) if (a.matryoshka and (step_i % 3 == 1)) else 1.0
            autocast = torch.autocast("cuda", dtype=torch.bfloat16) if (a.bf16 and str(device).startswith("cuda")) else contextlib.nullcontext()
            if a.chunked_ce:
                with autocast:
                    h_out, _, mtp_h = model(x, want_mtp=(a.mtp and w_mult_p >= 1.0), width_mult=w_mult_p, return_hidden=True)
                w_lm = model.emb.weight[:, :h_out.shape[-1]] if h_out.shape[-1] < model.D else model.emb.weight
                loss = chunked_linear_ce(h_out, w_lm, y, z_loss=float(a.z_loss or 0.0))
                if getattr(model, "_last_layerskip_logits", None) is not None and w_mult_p >= 1.0:
                    ls_p = model._last_layerskip_logits.float()
                    loss = loss + float(a.layerskip_weight) * F.cross_entropy(ls_p.reshape(-1, a.VOCAB), y.reshape(-1))
                if mtp_h is not None and y.shape[1] > 1:
                    loss = loss + a.mtp_weight * chunked_linear_ce(mtp_h, model.emb.weight, y[:, 1:], ignore_index=-100)
            else:
                with autocast:
                    logits, _, mtp_logits = model(x, want_mtp=(a.mtp and w_mult_p >= 1.0), width_mult=w_mult_p)
                logits_f = logits.float()
                loss = F.cross_entropy(logits_f.reshape(-1, a.VOCAB), y.reshape(-1))
                if getattr(model, "_last_layerskip_logits", None) is not None and w_mult_p >= 1.0:
                    ls_p = model._last_layerskip_logits.float()
                    loss = loss + float(a.layerskip_weight) * F.cross_entropy(ls_p.reshape(-1, a.VOCAB), y.reshape(-1))
                if a.z_loss and a.z_loss > 0:
                    lz_p = torch.logsumexp(logits_f.reshape(-1, a.VOCAB), dim=-1)
                    loss = loss + float(a.z_loss) * torch.mean(lz_p * lz_p)
                if mtp_logits is not None and y.shape[1] > 1:
                    loss = loss + a.mtp_weight * F.cross_entropy(
                        mtp_logits.float().reshape(-1, a.VOCAB), y[:, 1:].reshape(-1), ignore_index=-100)
            loss.backward()
            if ddp_world > 1:
                for p_ddp in model.parameters():
                    if p_ddp.grad is not None:
                        dist.all_reduce(p_ddp.grad, op=dist.ReduceOp.AVG)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            m_ = lr_mult(step_i, steps)
            for o in opts:
                for g in o.param_groups:
                    g["lr"] = g["base_lr"] * m_
                o.step()
            if ddp_rank == 0 and (step_i % 20 == 0 or step_i == steps - 1):
                print("pretrain step %d/%d loss %.4f" % (step_i + 1, steps, float(loss.item())))
            if ddp_rank == 0 and a.checkpoint and (step_i + 1) % max(1, a.save_every or 50) == 0:
                torch.save({"model": model.state_dict(), "step": step_i}, a.checkpoint)
        if ddp_rank == 0 and a.checkpoint:
            torch.save({"model": model.state_dict(), "step": steps}, a.checkpoint)

    sft_epochs = a.epochs if ((not a.pretrain) or a.also_sft) else 0
    if a.pretrain and sft_epochs > 0:
        # Rebuild fresh optimizer states and reset step schedule so SFT starts at full LR without stale pretrain momentum
        opts, _, _ = build_optimizers(model, a)
        step = 0
        if ema_slots:
            ema_slots = [(p, p.detach().clone()) for p, _ in ema_slots]
    if a.engram and model.engram_table is None and sft_epochs > 0 and samples:
        flat_ids = [tok for s in samples[:512] for tok in s[0]]
        fit_engram(flat_ids[:50000])
    if resumed_sft_ep > 0 and not a.pretrain:
        step = resumed_sft_step
    for ep in range(resumed_sft_ep if not a.pretrain else 0, sft_epochs):
        prog_s = float(ep) / float(max(1, sft_epochs))
        if a.ternary_cooldown_frac > 0.0:
            QAT["on"] = prog_s >= (1.0 - float(a.ternary_cooldown_frac))
            INT8_QAT["on"] = False
        elif a.qat_cooldown_frac > 0.0 and not a.bitnet_158:
            INT8_QAT["on"] = prog_s >= (1.0 - float(a.qat_cooldown_frac))
        model.layerskip_exit = bool(a.layerskip_exit and prog_s >= float(a.layerskip_start_frac))
        rng_ep = np.random.default_rng(a.seed + 10000 + ep)
        order_all = rng_ep.permutation(len(samples))
        if ddp_world > 1 and len(samples) >= 1:
            stride = ddp_world * a.batch
            rem = len(order_all) % stride
            if rem != 0:
                pad_n = stride - rem
                order_all = np.concatenate([order_all, np.resize(order_all, pad_n)])
            order = order_all[ddp_rank::ddp_world]
        else:
            order = order_all
        if getattr(a, "length_bucket", True) and a.batch > 1 and not a.pack_intra_doc and len(order) >= a.batch * 2:
            win = a.batch * 32
            b_chunks = []
            ord_list = order.tolist()
            for w0 in range(0, len(ord_list), win):
                sub = sorted(ord_list[w0:w0 + win], key=lambda idx_s: len(samples[idx_s][0]))
                for b0 in range(0, len(sub), a.batch):
                    b_chunks.append(sub[b0:b0 + a.batch])
            rng_ep.shuffle(b_chunks)
            order = np.array([idx_s for ch_b in b_chunks for idx_s in ch_b], dtype=np.int64)
        tot = 0.0
        tot_gpu = torch.zeros((), device=device, dtype=torch.float32)
        tot_anna_gpu = torch.zeros((), device=device, dtype=torch.float32)
        n_anna_batches = 0
        last_anna_lam = 0.0
        for i in range(0, len(order), a.batch):
            chunk = [samples[k] for k in order[i:i + a.batch]]
            ctx_cap = None
            if var_ctx_buckets:
                ctx_cap = int(rng.choice(var_ctx_buckets))
            accum = max(1, int(a.grad_accum))
            if step % accum == 0:
                for o in opts: o.zero_grad()
            if a.dual:
                loss_val = dual_backward(chunk, ctx_cap, accum)
            else:
                loss_val = 0.0
                packed_heads = None
                pos_ids = None
                if a.pack_intra_doc and len(chunk) > 1:
                    cap_len = ctx_cap if ctx_cap is not None else a.CTX
                    cap_95, _ = window_95_bounds(cap_len)
                    # Packing stays OFF while the window in use is under 95% full:
                    # an under-95% sequence is never concatenated beside a neighbor document.
                    bx_rows, by_rows, bdoc_rows, bpos_rows = [], [], [], []
                    packed_heads = []
                    cur_x, cur_y, cur_d, cur_p, dc = [], [], [], [], 1
                    for seq, start, hv, _tb, *_rest in chunk:
                        s_raw = seq.tolist() if torch.is_tensor(seq) else list(seq)
                        if len(s_raw) > cap_len + 1:
                            p_r = _rest[1] if len(_rest) >= 2 else s_raw[:start]
                            t_r = _rest[2] if len(_rest) >= 3 else []
                            s_raw, start, _ = prepare_training_sequence(p_r, t_r, cap_len)
                        s_trim = s_raw[:cap_len + 1]
                        if len(s_trim) < 2:
                            continue
                        xp = s_trim[:-1]
                        yp = [-100] * max(0, min(start - 1, len(xp))) + s_trim[max(1, start):len(xp) + 1]
                        yp = yp[:len(xp)]
                        # Flush whenever cur_x is non-empty and either under 95% full (cannot pack onto <95% body)
                        # or adding xp would overflow cap_len.
                        if cur_x and (len(cur_x) < cap_95 or len(cur_x) + len(xp) > cap_len):
                            pad = cap_len - len(cur_x)
                            bx_rows.append(cur_x + [0] * pad)
                            by_rows.append(cur_y + [-100] * pad)
                            bdoc_rows.append(cur_d + [0] * pad)
                            bpos_rows.append(cur_p + [0] * pad)
                            cur_x, cur_y, cur_d, cur_p, dc = [], [], [], [], 1
                        if hv:
                            sep_off = len(cur_x) + min(len(xp) - 1, max(0, start - 1))
                            packed_heads.append((len(bx_rows), sep_off, hv))
                        cur_x.extend(xp); cur_y.extend(yp); cur_d.extend([dc] * len(xp)); cur_p.extend(range(len(xp))); dc += 1
                    if cur_x:
                        n = max(len(cur_x), max((len(r_x) for r_x in bx_rows), default=len(cur_x)))
                        if bx_rows and n < cap_len:
                            n = cap_len
                        pad = n - len(cur_x)
                        bx_rows.append(cur_x + [0] * pad)
                        by_rows.append(cur_y + [-100] * pad)
                        bdoc_rows.append(cur_d + [0] * pad)
                        bpos_rows.append(cur_p + [0] * pad)
                    x = torch.tensor(bx_rows, dtype=torch.long, device=device)
                    y = torch.tensor(by_rows, dtype=torch.long, device=device)
                    doc_ids = torch.tensor(bdoc_rows, dtype=torch.long, device=device)
                    pos_ids = torch.tensor(bpos_rows, dtype=torch.long, device=device)
                    T_cur = x.shape[1]
                    t_idx = torch.arange(T_cur, device=device)
                    causal = t_idx.unsqueeze(1) >= t_idx.unsqueeze(0)
                    same_doc = (doc_ids.unsqueeze(2) == doc_ids.unsqueeze(1)) & (doc_ids.unsqueeze(2) > 0)
                    diag = torch.eye(T_cur, dtype=torch.bool, device=device).unsqueeze(0)
                    doc_mask = ((same_doc & causal.unsqueeze(0)) | diag).unsqueeze(1)
                    n = T_cur
                else:
                    x, y, n = batch_of(chunk, ctx_cap=ctx_cap)
                    doc_mask = None
                use_bf16 = a.bf16 and str(device).startswith("cuda")
                autocast = torch.autocast("cuda", dtype=torch.bfloat16) if use_bf16 else contextlib.nullcontext()
                slot_m = (step * 7 + ep * 3) % 12
                if a.matryoshka and a.export_mid:
                    w_mult = 0.75 if slot_m < 3 else (float(a.matryoshka_width) if slot_m < 6 else 1.0)
                else:
                    w_mult = float(a.matryoshka_width) if (a.matryoshka and slot_m < 5) else 1.0
                anna_pool_idx = None
                cur_anna_lam = 0.0
                if a.anna and a.anna_lam > 0 and w_mult >= 1.0:
                    cur_anna_lam = anna_lam_at_progress(
                        a.anna_lam, float(step) / float(max(1, total_steps)),
                        warmup_frac=a.anna_warmup_frac, polish_frac=a.anna_polish_frac)
                    last_anna_lam = cur_anna_lam
                    if cur_anna_lam > 0.0:
                        valid_flat = (y.reshape(-1) != -100).nonzero(as_tuple=False).squeeze(-1)
                        if valid_flat.numel() >= 8:
                            perm_a = torch.randperm(valid_flat.numel(), device=device)[:max(8, int(a.anna_pool))]
                            anna_pool_idx = valid_flat.index_select(0, perm_a)
                use_chunked_sft = bool(a.chunked_ce and teacher is None and not (a.unlikelihood_rep and a.unlikelihood_rep > 0))
                if use_chunked_sft:
                    with autocast:
                        h_sft, heads, mtp_h = model_call(
                            x, want_mtp=(a.mtp and w_mult >= 1.0), width_mult=w_mult, doc_mask=doc_mask, pos_ids=pos_ids,
                            anna_pool_idx=anna_pool_idx, anna_mode=a.anna_mode, return_hidden=True)
                    if heads is not None:
                        heads = heads.float()
                    w_lm = model.emb.weight[:, :h_sft.shape[-1]] if h_sft.shape[-1] < model.D else model.emb.weight
                    loss = chunked_linear_ce(h_sft, w_lm, y, ignore_index=-100, z_loss=float(a.z_loss or 0.0))
                    logits = None
                    mtp_logits = None
                else:
                    mtp_h = None
                    with autocast:
                        logits, heads, mtp_logits = model_call(
                            x, want_mtp=(a.mtp and w_mult >= 1.0), width_mult=w_mult, doc_mask=doc_mask, pos_ids=pos_ids,
                            anna_pool_idx=anna_pool_idx, anna_mode=a.anna_mode)
                    logits = logits.float()
                    if heads is not None:
                        heads = heads.float()
                    loss = F.cross_entropy(logits.view(-1, a.VOCAB), y.view(-1), ignore_index=-100)
                if cur_anna_lam > 0.0 and getattr(model, "_last_anna_pools", None):
                    anna_ks = anna_topk_schedule(a.anna_k_first, a.anna_k_last, len(model._last_anna_pools))
                    a_loss = compute_anna_loss(model._last_anna_pools, anna_ks, n_anchors=a.anna_anchors)
                    model._last_anna_pools = None
                    if a_loss is not None:
                        loss = loss + float(cur_anna_lam) * a_loss
                        tot_anna_gpu = tot_anna_gpu + a_loss.detach()
                        n_anna_batches += 1
                if getattr(model, "_last_banach_loss", None) is not None and a.banach_weight > 0:
                    loss = loss + float(a.banach_weight) * model._last_banach_loss
                if getattr(model, "_last_layerskip_logits", None) is not None and w_mult >= 1.0:
                    ls_logits = model._last_layerskip_logits.float()
                    loss = loss + float(a.layerskip_weight) * F.cross_entropy(ls_logits.view(-1, a.VOCAB), y.view(-1), ignore_index=-100)
                if (not use_chunked_sft) and a.z_loss and a.z_loss > 0:
                    log_z = torch.logsumexp(logits, dim=-1)
                    vmask_f = (y != -100).to(dtype=log_z.dtype)
                    loss = loss + float(a.z_loss) * ((log_z * log_z * vmask_f).sum() / vmask_f.sum().clamp(min=1.0))
                if (not use_chunked_sft) and a.unlikelihood_rep and a.unlikelihood_rep > 0 and x.shape[1] >= 8:
                    probs = F.softmax(logits[:, 4:, :], dim=-1)
                    prev_toks = x[:, :-4].clamp(0, a.VOCAB - 1).unsqueeze(-1)
                    rep_p = probs.gather(-1, prev_toks).squeeze(-1)
                    rmask = (y[:, 4:] != -100).float()
                    loss = loss + float(a.unlikelihood_rep) * ((ul_t := -torch.log((1.0 - rep_p * 0.5).clamp(min=1e-4))) * rmask).sum() / rmask.sum().clamp(min=1.0)
                if teacher is not None:
                    with torch.no_grad():
                        t_logits, _, _ = teacher(x, doc_mask=doc_mask, pos_ids=pos_ids)
                    loss = loss + a.distill_weight * F.kl_div(
                        F.log_softmax(logits.reshape(-1, a.VOCAB), dim=-1),
                        F.softmax(t_logits.float().reshape(-1, a.VOCAB), dim=-1),
                        reduction="batchmean")
                if mtp_h is not None:
                    y2 = y[:, 1:]
                    loss = loss + a.mtp_weight * chunked_linear_ce(mtp_h, model.emb.weight, y2, ignore_index=-100)
                elif mtp_logits is not None:
                    y2 = y[:, 1:]
                    loss = loss + a.mtp_weight * F.cross_entropy(mtp_logits.reshape(-1, a.VOCAB), y2.reshape(-1), ignore_index=-100)
                if heads is not None:
                    if packed_heads is not None:
                        h_losses = []
                        for pb, ppos, hv in packed_heads:
                            if pb < heads.shape[0] and ppos < n:
                                tgt = torch.tensor(hv, dtype=torch.float32, device=device)
                                h_losses.append(F.binary_cross_entropy_with_logits(heads[pb, ppos, :len(hv)], tgt))
                        if h_losses:
                            loss = loss + torch.stack(h_losses).mean()
                    else:
                        b_idx, p_idx, h_tgts = [], [], []
                        h_dim = heads.shape[-1]
                        for b, item in enumerate(chunk):
                            start, hv = item[1], item[2]
                            if hv:
                                b_idx.append(b)
                                p_idx.append(min(n - 1, max(0, start - 1)))
                                h_tgts.append(hv[:h_dim])
                        if b_idx:
                            b_t = torch.tensor(b_idx, dtype=torch.long, device=device)
                            p_t = torch.tensor(p_idx, dtype=torch.long, device=device)
                            tgt_t = torch.tensor(h_tgts, dtype=torch.float32, device=device)
                            loss = loss + F.binary_cross_entropy_with_logits(heads[b_t, p_t, :tgt_t.shape[-1]], tgt_t)
                (loss / accum).backward()
                tot_gpu = tot_gpu + loss.detach()
            stepped = (step + 1) % accum == 0
            if stepped:
                if ddp_world > 1:
                    for p_ddp in model.parameters():
                        if p_ddp.grad is not None:
                            dist.all_reduce(p_ddp.grad, op=dist.ReduceOp.AVG)
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                m_ = lr_mult(step, total_steps)
                for o in opts:
                    for g in o.param_groups: g["lr"] = g["base_lr"] * m_
                    o.step()
                if ema_slots:
                    decay = float(a.ema)
                    for p, shadow in ema_slots:
                        shadow.mul_(decay).add_(p.detach(), alpha=1.0 - decay)
            if moe is not None:
                model.update_moe_bias(a.moe_bias_rate)
            step += 1
            tot += loss_val
        tot += float(tot_gpu.item())
        if ddp_rank == 0 and ((ep + 1) % 2 == 0 or ep == 0 or ep == a.epochs - 1):
            line = "epoch %3d/%d  loss %.4f  lr x%.3f" % (ep + 1, a.epochs, tot / steps_per_epoch, lr_mult(step, total_steps))
            if a.anna:
                mean_anna = float(tot_anna_gpu.item()) / max(1, n_anna_batches) if n_anna_batches > 0 else 0.0
                line += "  anna %.4f (lam %.3f)" % (mean_anna, last_anna_lam)
            ev = evaluate()
            if ev is not None:
                line += "  val_loss %.4f  val_bpb %.4f" % (ev["val_loss"], ev["val_bpb"])
            print(line, flush=True)
        if a.save_every and (ep + 1) % a.save_every == 0:
            if ddp_rank == 0:
                shard = "%s.ep%d" % (a.out, ep + 1)
                prev_q = QAT["on"]
                QAT["on"] = bool(a.bitnet_158 or (a.ternary_cooldown_frac and a.ternary_cooldown_frac > 0.0 and prog_s >= (1.0 - float(a.ternary_cooldown_frac))))
                export_roy3(model, shard)
                QAT["on"] = prev_q
                if a.checkpoint:
                    torch.save({"model": model.state_dict(), "opts": [o.state_dict() for o in opts], "step": step, "epoch": ep + 1}, a.checkpoint)
                print("wrote shard %s" % shard, flush=True)
            if ddp_world > 1:
                dist.barrier()
    if ddp_rank == 0 and a.checkpoint:
        torch.save({"model": model.state_dict(), "opts": [o.state_dict() for o in opts], "step": step, "epoch": sft_epochs}, a.checkpoint)
    ev = evaluate() if ddp_rank == 0 else None
    if ddp_rank == 0 and ev is not None:
        print("held-out (%d rows): val_loss %.4f  val_bpb %.4f  TPP %.3f  passes/example %d" % (len(val), ev["val_loss"], ev["val_bpb"], tpp, a.epochs), flush=True)
    if ddp_rank == 0 and moe is not None:
        for li, blk in enumerate(model.blocks):
            if blk.moe is not None:
                print("block %d expert load bias: %s" % (li, " ".join("%+.3f" % v for v in blk.moe.bias.tolist())))
    saved = []
    if ema_slots:
        for p, shadow in ema_slots:
            saved.append((p, p.detach().clone()))
            p.data.copy_(shadow)
    ternary_export = bool(a.bitnet_158 or (a.ternary_cooldown_frac and a.ternary_cooldown_frac > 0.0))
    if ddp_world > 1:
        dist.barrier()
        dist.destroy_process_group()
        if ddp_rank != 0:
            gpu_cm.__exit__(None, None, None)
            return
    if a.awq_smooth and samples and not ternary_export and not a.matryoshka and not a.export_micro:
        model.eval()
        with torch.no_grad():
            cx, _cy, _cn = batch_of(samples[:min(32, len(samples))])
            hx = model.emb(cx)
            for blk in model.blocks:
                h1 = blk.g1(hx)
                a_max = h1.float().abs().amax(dim=(0, 1)).clamp(min=1e-5)
                w_max = torch.cat([blk.wq.weight, blk.wk.weight, blk.wv.weight], dim=0).float().abs().amax(dim=0).clamp(min=1e-5)
                sc = (a_max.pow(0.5) / w_max.pow(0.5)).clamp(0.25, 4.0)
                sc = sc / (sc.mean().clamp(min=1e-5))
                blk.g1.g.data.div_(sc.to(blk.g1.g.dtype))
                for m_lin in (blk.wq, blk.wk, blk.wv):
                    m_lin.weight.data.mul_(sc.to(m_lin.weight.dtype).unsqueeze(0))
                if blk.moe is None:
                    h2 = blk.g2(hx)
                    a2 = h2.float().abs().amax(dim=(0, 1)).clamp(min=1e-5)
                    w2 = blk.f1.weight.float().abs().amax(dim=0).clamp(min=1e-5)
                    sc2 = (a2.pow(0.5) / w2.pow(0.5)).clamp(0.25, 4.0)
                    sc2 = sc2 / (sc2.mean().clamp(min=1e-5))
                    blk.g2.g.data.div_(sc2.to(blk.g2.g.dtype))
                    blk.f1.weight.data.mul_(sc2.to(blk.f1.weight.dtype).unsqueeze(0))
                hx = blk(hx, model.mask, model.cos, model.sin)
        print("applied AWQ-Lite smooth channel scaling across %d blocks" % len(model.blocks))
    elif a.awq_smooth:
        print("skipped post-hoc --awq-smooth (preserves exact ternary row thresholds and Matryoshka slice norms)")
    # Never fit engram post-hoc after training ends (blocks must co-adapt during training).
    # Ensure ternary export is active when either --bitnet-158 or --ternary-cooldown-frac > 0 was requested
    QAT["on"] = ternary_export
    export_roy3(model, a.out)
    if val:
        try:
            import train_roy3_continual as continual
            reloaded = continual.load_roy3_weights(a.out, device)
            reloaded.eval()
            prev_qat = QAT["on"]
            QAT["on"] = False
            with torch.no_grad():
                rnats, rntok = 0.0, 0
                for ri in range(0, len(val), a.batch):
                    rx, ry, _ = batch_of(val[ri:ri + a.batch])
                    rlogits, _, _ = reloaded(rx)
                    rnats += float(F.cross_entropy(rlogits.view(-1, a.VOCAB), ry.view(-1), ignore_index=-100, reduction="sum").item())
                    rntok += int((ry != -100).sum().item())
            QAT["on"] = prev_qat
            print("reloaded .roy3 verification (%s): exported_val_loss %.4f" % (os.path.basename(a.out), rnats / max(1, rntok)))
        except Exception as rex:
            print("warning: reloaded .roy3 check skipped: %s" % rex)
    def _export_width_slice(src_model, mw, out_path, tag_label):
        hd = src_model.D // src_model.H
        kv_h = src_model.kv_heads if (src_model.kv_heads and src_model.H % src_model.kv_heads == 0) else src_model.H
        kv_group = max(1, src_model.H // kv_h)
        m_kv = max(1, int(round(kv_h * mw)))
        if m_kv >= kv_h and kv_h > 1 and mw < 0.95:
            m_kv = kv_h - 1
        m_h = m_kv * kv_group
        m_d = m_h * hd
        m_kv_dim = m_kv * hd
        m_hid = max(hd, int(round(src_model.HID * mw)))
        sub = Roy3Torch(
            src_model.VOCAB, src_model.CTX, m_d, src_model.L, m_h, m_hid, src_model.use_rope, src_model.nheads, src_model.train_loops,
            moe=None, deeploop=src_model.deeploop, smelt=src_model.smelt, mtp=False,
            kv_heads=(m_kv if src_model.kv_heads else 0), relu2=src_model.relu2, rope_base=src_model.rope_base,
            banach_align=src_model.banach_align, banach_gamma=src_model.banach_gamma
        ).to(device)
        with torch.no_grad():
            sub.emb.weight.copy_(src_model.emb.weight[:, :m_d])
            if src_model.pos is not None and sub.pos is not None:
                sub.pos.weight.copy_(src_model.pos.weight[:, :m_d])
            for s_blk, d_blk in zip(src_model.blocks, sub.blocks):
                d_blk.g1.g.copy_(s_blk.g1.g[:m_d])
                d_blk.wq.weight.copy_(s_blk.wq.weight[:m_d, :m_d])
                d_blk.wk.weight.copy_(s_blk.wk.weight[:m_kv_dim, :m_d])
                d_blk.wv.weight.copy_(s_blk.wv.weight[:m_kv_dim, :m_d])
                d_blk.wo.weight.copy_(s_blk.wo.weight[:m_d, :m_d])
                d_blk.g2.g.copy_(s_blk.g2.g[:m_d])
                if s_blk.moe is None:
                    d_blk.f1.weight.copy_(s_blk.f1.weight[:m_hid, :m_d])
                    d_blk.f2.weight.copy_(s_blk.f2.weight[:m_d, :m_hid])
            sub.gf.g.copy_(src_model.gf.g[:m_d])
            if src_model.head is not None and sub.head is not None:
                sub.head.weight.copy_(src_model.head.weight[:, :m_d])
                sub.head.bias.copy_(src_model.head.bias)
            if src_model.engram_table is not None:
                sub.engram_table = src_model.engram_table[:, :m_d].clone()
                sub.engram_slots = src_model.engram_slots
        export_roy3(sub, out_path)
        print("wrote Matryoshka %s %s (%d bytes, D=%d H=%d HID=%d)" % (
            tag_label, out_path, os.path.getsize(out_path), m_d, m_h, m_hid))

    if a.export_mid:
        _export_width_slice(model, 0.75, a.export_mid, "0.75x Mid")
    if a.export_micro:
        _export_width_slice(model, float(a.matryoshka_width or 0.5), a.export_micro, "0.50x Micro")
    import zlib
    with open(a.out, "rb") as crc_f:
        model.base_crc = zlib.crc32(crc_f.read()) & 0xFFFFFFFF
    print("wrote %s (%d bytes) crc %08x" % (a.out, os.path.getsize(a.out), model.base_crc))
    if a.lora_base:
        with open(a.lora_base, "rb") as base_f:
            model.base_crc = zlib.crc32(base_f.read()) & 0xFFFFFFFF
        print("lora checksum locked to %s crc %08x" % (a.lora_base, model.base_crc))
    if a.lora_rank:
        lora_path = a.lora_out or (os.path.splitext(a.out)[0] + ".tlora")
        nbyte = export_lora_file(model, lora_path)
        print("wrote %s (%d bytes)" % (lora_path, nbyte))
    if saved:
        for p, live in saved:
            p.data.copy_(live)
    gpu_cm.__exit__(None, None, None)


if __name__ == "__main__":
    main()
