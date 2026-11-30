#!/usr/bin/env python
"""train_pxl1.py - PyTorch trainer for Evelyn's TinyPxl1Model (js/evelyn_pxl1.js).

The model: ONE forward pass (1 NFE), no guidance (CFG = 1), no VAE, HiT-style patch grouping:
noise -> patch tokens -> group g x g tokens into compact group tokens -> one attention + MLP block ->
ungroup and ADD back onto the fine tokens (skip) -> RGBA pixels (32x32 or 64x64, alpha = the cut-out).
The file it writes is a PXL1 blob that js/evelyn_pxl1.js loads with loadFromArrayBuffer(); the layout is
described at the top of that file and must stay in step with it (tensor order, [in,out] row-major).

Training, per the same recipe as tools/train_roy3.py (Stage 1):
  - Muon (5-step Newton-Schulz) on the hidden 2-D matrices (group, attention, MLP, ungroup);
    AdamW on the embeddings, biases, class table, and the input and output projections.
  - 50% constant learning rate, then a 50% linear cooldown down to 0.01 x the base rate.
  - A held-out set with FIXED noise: the same noise for the same sprite every time, so the held-out MSE
    is comparable between steps, between runs, and with js: model.heldOutMse(...). The class-mean
    baseline MSE is printed beside it, so a model that only learned the class average is visible.

Noise and sprites are paired by seed (a sprite's noise is fixed: makeRng(seed) below equals the
xorshift + Box-Muller of js/evelyn_pxl1.js). In --builtin-sprites mode the sprite's small variations
(hue shift, size, height, eye spacing) are a function of the FIRST noise pixel, so a one-step map from
noise to picture is learnable; it is a smoke-test dataset, not art.

Smoke run (CPU, about a minute):
    python tools/train_pxl1.py --builtin-sprites --out models/builtin_sprites.pxl1

GPU QUEUE (project rule "every graphics-card job waits its turn"): the default device is the CPU. With
--device cuda this script takes a lease first through CalderaWorld_2026-10-24/tools/gpu_arbiter.py
(`from gpu_arbiter import lease`; workload harness_llm with --gpu-vram-mb 2000, because gpu_policy.json
has no pxl1 row yet) and gives it back at the end. Without the helper it refuses to use CUDA unless
--no-gpu-queue is given. Equivalent from a shell:
    node CalderaWorld_2026-10-24/tools/gpu_arbiter.mjs run harness_llm -- python tools/train_pxl1.py --device cuda ...
"""
import argparse
import colorsys
import contextlib
import json
import math
import os
import struct
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

M32 = 0xFFFFFFFF
HERE = os.path.dirname(os.path.abspath(__file__))
ARBITER_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "CalderaWorld_2026-10-24", "tools"))


# ----------------------------------------------------------------------------- noise (same as the JS)
class Rng(object):
    """xorshift32 + Box-Muller, identical to makeRng() in js/evelyn_pxl1.js."""

    def __init__(self, seed):
        s = ((int(seed) & M32) ^ 0x9E3779B9) & M32
        if s == 0:
            s = 0x1234567
        self.s = s

    def u(self):
        s = self.s
        s = (s ^ (s << 13)) & M32
        s = s ^ (s >> 17)
        s = (s ^ (s << 5)) & M32
        self.s = s
        return (s % 16777216) / 16777216.0

    def g(self):
        a = self.u()
        b = self.u()
        if a < 1e-7:
            a = 1e-7
        return math.sqrt(-2.0 * math.log(a)) * math.cos(6.283185307179586 * b)


def fixed_noise(seed, size):
    r = Rng(seed)
    out = np.empty(size * size * 4, dtype=np.float32)
    for i in range(out.size):
        out[i] = r.g()
    return out.reshape(size, size, 4)


# ----------------------------------------------------------------------------- builtin sprites
def builtin_sprite(cls, noise, size):
    """A tiny creature, RGBA float32 in [0,1]; its jitter comes from noise[0,0,:] (learnable in one step)."""
    j = np.tanh(noise[0, 0, :].astype(np.float64))
    hue = (cls / 8.0 + 0.04 * j[0]) % 1.0
    sc = 1.0 + 0.12 * j[1]
    dy = 0.03 * j[2]
    eye = 0.07 + 0.015 * j[3]
    ys, xs = np.mgrid[0:size, 0:size]
    u = (xs + 0.5) / size
    v = (ys + 0.5) / size
    img = np.zeros((size, size, 4), dtype=np.float32)

    def blob(cx, cy, rx, ry, col, flat=False):
        dx = (u - cx) / rx
        dyy = (v - cy) / ry
        d2 = dx * dx + dyy * dyy
        m = d2 <= 1.0
        shade = 1.0 if flat else np.clip(0.68 + 0.32 * np.sqrt(np.clip(1.0 - d2, 0, 1)) - 0.12 * (dx * 0.6 + dyy * 0.8), 0, 1.2)
        for c in range(3):
            img[..., c] = np.where(m, np.clip(col[c] * shade, 0, 1), img[..., c])
        img[..., 3] = np.where(m, 1.0, img[..., 3])

    body = colorsys.hsv_to_rgb(hue, 0.65, 0.95)
    head = colorsys.hsv_to_rgb(hue, 0.6, 0.97)
    belly = colorsys.hsv_to_rgb(hue, 0.22, 1.0)
    wid = 0.9 + 0.05 * (cls % 4)
    ear = cls % 3
    if ear == 1:
        blob(0.3, 0.17 + dy, 0.07, 0.07, body)
        blob(0.7, 0.17 + dy, 0.07, 0.07, body)
    elif ear == 2:
        blob(0.32, 0.13 + dy, 0.05, 0.11, body)
        blob(0.68, 0.13 + dy, 0.05, 0.11, body)
    blob(0.5, 0.64 + dy, 0.26 * wid * sc, 0.24 * sc, body)
    if cls % 2 == 1:
        blob(0.5, 0.7 + dy, 0.15 * sc, 0.14 * sc, belly)
    blob(0.5, 0.36 + dy, 0.2 * sc, 0.18 * sc, head)
    blob(0.5 - eye, 0.34 + dy, 0.035, 0.035, (0.08, 0.08, 0.12), flat=True)
    blob(0.5 + eye, 0.34 + dy, 0.035, 0.035, (0.08, 0.08, 0.12), flat=True)
    return img


def make_builtin(n, seed0, ncls, size):
    seeds = [seed0 + i for i in range(n)]
    labels = np.array([i % ncls for i in range(n)], dtype=np.int64)
    noise = np.stack([fixed_noise(s, size) for s in seeds])
    target = np.stack([builtin_sprite(int(labels[i]), noise[i], size) for i in range(n)])
    return seeds, labels, noise, target


def load_npz(path, ncls, size, heldout):
    d = np.load(path)
    sprites = d["sprites"].astype(np.float32) / 255.0
    labels = d["labels"].astype(np.int64)
    if sprites.shape[1] != size or sprites.shape[2] != size or sprites.shape[3] != 4:
        raise SystemExit("--data sprites must be uint8 [N,%d,%d,4]" % (size, size))
    n = sprites.shape[0]
    seeds = [1000 + i for i in range(n)]
    noise = np.stack([fixed_noise(s, size) for s in seeds])
    cut = n - heldout
    if cut < 1:
        raise SystemExit("--heldout is as large as the dataset")
    return (seeds[:cut], labels[:cut], noise[:cut], sprites[:cut]), (seeds[cut:], labels[cut:], noise[cut:], sprites[cut:])


# ----------------------------------------------------------------------------- the model
def rms(x):
    return x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + 1e-5)


def gelu_tanh(x):
    return 0.5 * x * (1.0 + torch.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x)))


class Pxl1(nn.Module):
    def __init__(self, size=32, patch=4, group=2, D=24, Dg=32, heads=2, ncls=8, hidden=64):
        super().__init__()
        if size not in (32, 64) or size % patch or (size // patch) % group or Dg % heads:
            raise SystemExit("bad shape: size 32|64, size divisible by patch, (size/patch) divisible by group, Dg divisible by heads")
        self.size, self.patch, self.group, self.D, self.Dg = size, patch, group, D, Dg
        self.heads, self.ncls, self.hidden = heads, ncls, hidden
        self.grid = size // patch
        self.T = self.grid * self.grid
        self.gg = self.grid // group
        self.G = self.gg * self.gg
        self.pin = patch * patch * 4
        self.gin = group * group * D
        self.patch_in = nn.Linear(self.pin, D)
        self.pos = nn.Parameter(torch.randn(self.T, D) * 0.02)
        self.group_in = nn.Linear(self.gin, Dg)
        self.cls = nn.Embedding(ncls, Dg)
        self.wq = nn.Linear(Dg, Dg, bias=False)
        self.wk = nn.Linear(Dg, Dg, bias=False)
        self.wv = nn.Linear(Dg, Dg, bias=False)
        self.wo = nn.Linear(Dg, Dg)
        self.w1 = nn.Linear(Dg, hidden)
        self.w2 = nn.Linear(hidden, Dg)
        self.ung = nn.Linear(Dg, self.gin)
        self.out = nn.Linear(D, self.pin)
        self.reset()

    def reset(self):
        for lin in (self.patch_in, self.group_in, self.wq, self.wk, self.wv, self.wo, self.w1, self.w2, self.ung, self.out):
            nn.init.normal_(lin.weight, 0.0, 1.0 / math.sqrt(lin.weight.shape[1]))
            if lin.bias is not None:
                nn.init.zeros_(lin.bias)
        for lin in (self.wo, self.w2, self.ung):
            lin.weight.data.mul_(0.5)
        nn.init.normal_(self.cls.weight, 0.0, 0.02)

    def forward(self, z, cls):
        B = z.shape[0]
        p, g, grid, gg, D, Dg = self.patch, self.group, self.grid, self.gg, self.D, self.Dg
        x = z.reshape(B, grid, p, grid, p, 4).permute(0, 1, 3, 2, 4, 5).reshape(B, self.T, self.pin)
        tok = self.patch_in(x) + self.pos
        gv = tok.reshape(B, gg, g, gg, g, D).permute(0, 1, 3, 2, 4, 5).reshape(B, self.G, self.gin)
        xg = self.group_in(gv) + self.cls(cls)[:, None, :]
        h = rms(xg)
        dh = Dg // self.heads
        q = self.wq(h).reshape(B, self.G, self.heads, dh).transpose(1, 2)
        k = self.wk(h).reshape(B, self.G, self.heads, dh).transpose(1, 2)
        v = self.wv(h).reshape(B, self.G, self.heads, dh).transpose(1, 2)
        att = torch.softmax(q @ k.transpose(-1, -2) / math.sqrt(dh), dim=-1) @ v
        att = att.transpose(1, 2).reshape(B, self.G, Dg)
        xg = xg + self.wo(att)
        xg = xg + self.w2(gelu_tanh(self.w1(rms(xg))))
        up = self.ung(xg).reshape(B, gg, gg, g, g, D).permute(0, 1, 3, 2, 4, 5).reshape(B, self.T, D)
        tok = tok + up                                  # skip connection onto the fine tokens
        o = torch.sigmoid(self.out(tok))
        return o.reshape(B, grid, grid, p, p, 4).permute(0, 1, 3, 2, 4, 5).reshape(B, self.size, self.size, 4)


def expected_bytes(m):
    n = (m.pin * m.D + m.D + m.T * m.D + m.gin * m.Dg + m.Dg + m.ncls * m.Dg + 4 * m.Dg * m.Dg + m.Dg
         + m.Dg * m.hidden + m.hidden + m.hidden * m.Dg + m.Dg + m.Dg * m.gin + m.gin + m.D * m.pin + m.pin)
    return 16 + 4 * n


def export_pxl1(m, path):
    def t(lin):
        return np.ascontiguousarray(lin.weight.detach().cpu().numpy().T.astype("<f4"))

    def vec(x):
        return np.ascontiguousarray(x.detach().cpu().numpy().astype("<f4"))

    parts = [t(m.patch_in), vec(m.patch_in.bias), vec(m.pos), t(m.group_in), vec(m.group_in.bias), vec(m.cls.weight),
             t(m.wq), t(m.wk), t(m.wv), t(m.wo), vec(m.wo.bias), t(m.w1), vec(m.w1.bias), t(m.w2), vec(m.w2.bias),
             t(m.ung), vec(m.ung.bias), t(m.out), vec(m.out.bias)]
    head = struct.pack("<4sBBBBBBBBHH", b"PXL1", 1, m.size, m.patch, m.group, m.D, m.Dg, m.heads, m.ncls, m.hidden, 0)
    blob = head + b"".join(p.tobytes() for p in parts)
    if len(blob) != expected_bytes(m):
        raise SystemExit("export size %d != expected %d (layout out of step with js/evelyn_pxl1.js)" % (len(blob), expected_bytes(m)))
    d = os.path.dirname(os.path.abspath(path))
    if d and not os.path.isdir(d):
        os.makedirs(d)
    with open(path, "wb") as f:
        f.write(blob)
    return len(blob)


# ----------------------------------------------------------------------------- Muon
def newton_schulz5(G, steps=5):
    a, b, c = 3.4445, -4.7750, 2.0315
    X = G.float()
    flip = X.shape[0] > X.shape[1]
    if flip:
        X = X.t()
    X = X / (X.norm() + 1e-7)
    for _ in range(steps):
        A = X @ X.t()
        B = b * A + c * (A @ A)
        X = a * X + B @ X
    return X.t() if flip else X


class Muon(torch.optim.Optimizer):
    def __init__(self, params, lr=0.02, momentum=0.95, nesterov=True, ns_steps=5, weight_decay=0.0):
        super().__init__(params, dict(lr=lr, base_lr=lr, momentum=momentum, nesterov=nesterov, ns_steps=ns_steps, weight_decay=weight_decay))

    @torch.no_grad()
    def step(self):
        for grp in self.param_groups:
            for p in grp["params"]:
                if p.grad is None:
                    continue
                st = self.state[p]
                if "buf" not in st:
                    st["buf"] = torch.zeros_like(p.grad)
                buf = st["buf"]
                buf.mul_(grp["momentum"]).add_(p.grad)
                g = p.grad.add(buf, alpha=grp["momentum"]) if grp["nesterov"] else buf
                u = newton_schulz5(g, grp["ns_steps"]).to(p.dtype)
                u = u * max(1.0, p.shape[0] / p.shape[1]) ** 0.5
                if grp["weight_decay"]:
                    p.mul_(1.0 - grp["lr"] * grp["weight_decay"])
                p.add_(u, alpha=-grp["lr"])


def lr_mult(step, total, cooldown=0.5, final=0.01):
    """Constant for the first (1 - cooldown) of the steps, then linear down to `final`."""
    start = int(total * (1.0 - cooldown))
    if step < start:
        return 1.0
    frac = (step - start) / max(1, total - start)
    return 1.0 + (final - 1.0) * min(1.0, frac)


# ----------------------------------------------------------------------------- evaluation
@torch.no_grad()
def heldout_mse(model, held, device, bs=64):
    seeds, labels, noise, target = held
    model.eval()
    tot, n = 0.0, 0
    for i in range(0, len(labels), bs):
        z = torch.from_numpy(noise[i:i + bs]).to(device)
        c = torch.from_numpy(labels[i:i + bs]).to(device)
        y = torch.from_numpy(target[i:i + bs]).to(device)
        tot += float(((model(z, c) - y) ** 2).sum())
        n += y.numel()
    model.train()
    return tot / max(1, n)


def class_mean_baseline(train, held, ncls):
    _, tl, _, tt = train
    _, hl, _, ht = held
    means = {}
    for c in range(ncls):
        sel = tt[tl == c]
        means[c] = sel.mean(axis=0) if len(sel) else tt.mean(axis=0)
    tot, n = 0.0, 0
    for i in range(len(hl)):
        d = means[int(hl[i])] - ht[i]
        tot += float((d * d).sum())
        n += d.size
    return tot / max(1, n)


# ----------------------------------------------------------------------------- GPU queue
def gpu_lease(args):
    if args.device != "cuda":
        return contextlib.nullcontext()
    if args.no_gpu_queue:
        print("WARNING: --no-gpu-queue: using CUDA without a lease from the GPU queue", file=sys.stderr)
        return contextlib.nullcontext()
    sys.path.insert(0, ARBITER_DIR)
    try:
        from gpu_arbiter import lease
    except ImportError:
        raise SystemExit("--device cuda needs the GPU queue helper (%s/gpu_arbiter.py); use --no-gpu-queue only if the owner said so" % ARBITER_DIR)
    return lease(args.gpu_workload, vram_mb=args.gpu_vram_mb, note="train_pxl1.py")


def main():
    ap = argparse.ArgumentParser(description="Train TinyPxl1Model (1 NFE, CFG=1, 0 VAE, HiT grouping) and write a .pxl1 blob")
    ap.add_argument("--builtin-sprites", action="store_true", help="smoke mode: train on generated creature sprites")
    ap.add_argument("--data", help="npz with sprites uint8 [N,S,S,4] and labels int [N]")
    ap.add_argument("--out", default=os.path.join(HERE, "..", "models", "builtin_sprites.pxl1"))
    ap.add_argument("--size", type=int, default=32, choices=(32, 64))
    ap.add_argument("--patch", type=int, default=4)
    ap.add_argument("--group", type=int, default=2)
    ap.add_argument("--D", type=int, default=24)
    ap.add_argument("--Dg", type=int, default=32)
    ap.add_argument("--heads", type=int, default=2)
    ap.add_argument("--hidden", type=int, default=64)
    ap.add_argument("--ncls", type=int, default=8)
    ap.add_argument("--train-n", type=int, default=256, help="builtin sprites: training examples")
    ap.add_argument("--heldout", type=int, default=32, help="held-out examples with fixed noise")
    ap.add_argument("--steps", type=int, default=120)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--muon-lr", type=float, default=0.02)
    ap.add_argument("--adamw-lr", type=float, default=0.003)
    ap.add_argument("--cooldown", type=float, default=0.5, help="share of the steps spent on the linear cooldown (0.5 = 50%%)")
    ap.add_argument("--eval-every", type=int, default=40)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--device", default="cpu", choices=("cpu", "cuda"))
    ap.add_argument("--gpu-workload", default="harness_llm", help="gpu_policy.json row used for the lease (CUDA only)")
    ap.add_argument("--gpu-vram-mb", type=int, default=2000)
    ap.add_argument("--no-gpu-queue", action="store_true")
    ap.add_argument("--x-pred", action="store_true",
                    help="predict the clean sprite (the file's pixels). This is the default target; the flag records it")
    ap.add_argument("--adaptive-loss", action="store_true",
                    help="weight each sample by 1 / (its error + eps), MiniT2I style")
    ap.add_argument("--ema", type=float, default=0.0, help="EMA decay, 0 leaves the live weights (try 0.999)")
    ap.add_argument("--distill-ema", action="store_true",
                    help="add a loss toward a frozen copy that follows the EMA (needs --ema)")
    args = ap.parse_args()

    if not args.builtin_sprites and not args.data:
        raise SystemExit("give --builtin-sprites (smoke data) or --data sprites.npz")
    if args.device == "cuda" and not torch.cuda.is_available():
        raise SystemExit("--device cuda but CUDA is not available")

    torch.manual_seed(args.seed)
    np.random.seed(args.seed)

    t0 = time.time()
    if args.builtin_sprites:
        train = make_builtin(args.train_n, 1000, args.ncls, args.size)
        held = make_builtin(args.heldout, 900000, args.ncls, args.size)
    else:
        train, held = load_npz(args.data, args.ncls, args.size, args.heldout)
    print(json.dumps({"event": "data", "train": len(train[1]), "heldout": len(held[1]), "seconds": round(time.time() - t0, 2)}))

    with gpu_lease(args) as lease_info:
        if lease_info:
            print(json.dumps({"event": "gpu_lease", "lease": lease_info}))
        device = torch.device("cuda" if args.device == "cuda" else "cpu")
        model = Pxl1(args.size, args.patch, args.group, args.D, args.Dg, args.heads, args.ncls, args.hidden).to(device)
        n_par = sum(p.numel() for p in model.parameters())
        muon_params = [model.group_in.weight, model.wq.weight, model.wk.weight, model.wv.weight, model.wo.weight,
                       model.w1.weight, model.w2.weight, model.ung.weight]
        ids = set(id(p) for p in muon_params)
        adam_params = [p for p in model.parameters() if id(p) not in ids]
        opt_m = Muon(muon_params, lr=args.muon_lr)
        opt_a = torch.optim.AdamW(adam_params, lr=args.adamw_lr, betas=(0.9, 0.95), weight_decay=0.0)
        base_a = args.adamw_lr

        _, tl, tn, tt = train
        Z = torch.from_numpy(tn).to(device)
        C = torch.from_numpy(tl).to(device)
        Y = torch.from_numpy(tt).to(device)
        N = Z.shape[0]
        baseline = class_mean_baseline(train, held, args.ncls)
        m0 = heldout_mse(model, held, device)
        print(json.dumps({"event": "start", "params": n_par, "bytes": expected_bytes(model), "heldout_mse": round(m0, 6),
                          "class_mean_baseline_mse": round(baseline, 6), "device": str(device)}))

        gen = torch.Generator()
        gen.manual_seed(args.seed)
        ema_shadow = None
        teacher = None
        if args.ema and args.ema > 0:
            ema_shadow = [p.detach().clone() for p in model.parameters()]
        if args.distill_ema:
            if ema_shadow is None:
                raise SystemExit("--distill-ema needs --ema")
            teacher = Pxl1(args.size, args.patch, args.group, args.D, args.Dg, args.heads, args.ncls, args.hidden).to(device)
            teacher.load_state_dict(model.state_dict())
            teacher.eval()
            for p in teacher.parameters():
                p.requires_grad_(False)
        if args.x_pred:
            print(json.dumps({"event": "target", "kind": "x-prediction", "note": "the network predicts the clean sprite"}))
        t1 = time.time()
        for step in range(args.steps):
            mult = lr_mult(step, args.steps, args.cooldown)
            for grp in opt_m.param_groups:
                grp["lr"] = grp["base_lr"] * mult
            for grp in opt_a.param_groups:
                grp["lr"] = base_a * mult
            idx = torch.randint(0, N, (min(args.batch, N),), generator=gen).to(device)
            pred = model(Z[idx], C[idx])
            # x-prediction: the output is already the clean sprite (sigmoid pixels), so the target is Y.
            err = (pred - Y[idx]).pow(2).mean(dim=(1, 2, 3))
            if args.adaptive_loss:
                w = 1.0 / (err.detach() + 1e-3)
                w = w / w.mean().clamp_min(1e-8)
                loss = (w * err).mean()
            else:
                loss = err.mean()
            if teacher is not None:
                with torch.no_grad():
                    tgt = teacher(Z[idx], C[idx])
                loss = loss + F.mse_loss(pred, tgt)
            opt_m.zero_grad(set_to_none=True)
            opt_a.zero_grad(set_to_none=True)
            loss.backward()
            opt_m.step()
            opt_a.step()
            if ema_shadow is not None:
                decay = float(args.ema)
                for shadow, p in zip(ema_shadow, model.parameters()):
                    shadow.mul_(decay).add_(p.detach(), alpha=1.0 - decay)
                if teacher is not None and (step + 1) % 4 == 0:
                    for tp, shadow in zip(teacher.parameters(), ema_shadow):
                        tp.data.copy_(shadow)
            if (step + 1) % args.eval_every == 0 or step + 1 == args.steps:
                print(json.dumps({"event": "eval", "step": step + 1, "lr_mult": round(mult, 4), "train_loss": round(float(loss), 6),
                                  "heldout_mse": round(heldout_mse(model, held, device), 6)}))
        final = heldout_mse(model, held, device)
        if ema_shadow is not None:
            live = [p.detach().clone() for p in model.parameters()]
            for p, shadow in zip(model.parameters(), ema_shadow):
                p.data.copy_(shadow)
            size_bytes = export_pxl1(model, args.out)
            for p, was in zip(model.parameters(), live):
                p.data.copy_(was)
        else:
            size_bytes = export_pxl1(model, args.out)
        print(json.dumps({"event": "done", "heldout_mse": round(final, 6), "class_mean_baseline_mse": round(baseline, 6),
                          "start_heldout_mse": round(m0, 6), "improved": final < m0, "out": os.path.abspath(args.out),
                          "bytes": size_bytes, "train_seconds": round(time.time() - t1, 2)}))


if __name__ == "__main__":
    main()
