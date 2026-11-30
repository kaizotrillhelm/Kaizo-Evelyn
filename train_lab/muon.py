"""muon.py
Checkpointable Hybrid Muon (5-Step Newton-Schulz Orthogonalized Momentum) + AdamW Optimizer.
Includes Audit Pass 4 Bug 2 Fix: Full momentum buffer state_dict() & load_state_dict() persistence.
"""
import torch


def zeropower_via_newtonschulz5(G: torch.Tensor, steps: int = 5, eps: float = 1e-7) -> torch.Tensor:
    assert G.ndim >= 2
    a, b, c = (3.4445, -4.7750, 2.0315)
    X = G.bfloat16() if G.is_cuda else G.float()
    transposed = X.size(-2) > X.size(-1)
    if transposed:
        X = X.mT
    X = X / (X.norm(dim=(-2, -1), keepdim=True) + eps)
    for _ in range(steps):
        A = X @ X.mT
        B = b * A + c * (A @ A)
        X = a * X + B @ X
    if transposed:
        X = X.mT
    return X


class CheckpointableMuonAdamW:
    def __init__(self, named_params, muon_lr=0.02, adam_lr=3e-4, momentum=0.95, weight_decay=0.01):
        self.muon_names, self.muon_params, self.muon_bufs = [], [], []
        adam_params = []
        for name, p in named_params:
            if not p.requires_grad:
                continue
            is_embed_or_head = ("embed" in name) or ("emb" in name) or ("head" in name) or ("norm" in name) or ("router" in name)
            if p.ndim >= 2 and not is_embed_or_head:
                self.muon_names.append(name)
                self.muon_params.append(p)
                self.muon_bufs.append(torch.zeros_like(p.data))
            else:
                adam_params.append(p)
        self.muon_lr = muon_lr
        self.base_muon_lr = muon_lr
        self.momentum = momentum
        self.wd = weight_decay
        self.adamw = torch.optim.AdamW(adam_params, lr=adam_lr, betas=(0.9, 0.95), weight_decay=weight_decay) if adam_params else None

    def set_lr_Scale(self, mult: float):
        self.muon_lr = self.base_muon_lr * mult
        if self.adamw is not None:
            for g in self.adamw.param_groups:
                if "base_lr" not in g:
                    g["base_lr"] = g["lr"]
                g["lr"] = g["base_lr"] * mult

    def zero_grad(self):
        for p in self.muon_params:
            if p.grad is not None:
                p.grad.zero_()
        if self.adamw is not None:
            self.adamw.zero_grad(set_to_none=True)

    @torch.no_grad()
    def step(self):
        for p, buf in zip(self.muon_params, self.muon_bufs):
            if p.grad is None:
                continue
            g = p.grad
            buf.mul_(self.momentum).add_(g)
            g_nesterov = g.add(buf, alpha=self.momentum)
            orig_shape = g_nesterov.shape
            g_2d = g_nesterov.reshape(orig_shape[0], -1)
            update = zeropower_via_newtonschulz5(g_2d, steps=5).reshape(orig_shape)
            scale = max(1.0, p.size(0) / max(1, p.size(-1))) ** 0.5
            p.data.mul_(1.0 - self.muon_lr * self.wd)
            p.data.add_(update.to(p.dtype), alpha=-self.muon_lr * scale)
        if self.adamw is not None:
            self.adamw.step()

    def state_dict(self):
        return {
            "muon_lr": self.muon_lr,
            "momentum": self.momentum,
            "wd": self.wd,
            "muon_bufs": {name: b.detach().cpu().clone() for name, b in zip(self.muon_names, self.muon_bufs)},
            "adamw": self.adamw.state_dict() if self.adamw is not None else None,
        }

    def load_state_dict(self, state):
        self.muon_lr = state.get("muon_lr", self.muon_lr)
        self.momentum = state.get("momentum", self.momentum)
        self.wd = state.get("wd", self.wd)
        saved_bufs = state.get("muon_bufs", {})
        for name, buf, p in zip(self.muon_names, self.muon_bufs, self.muon_params):
            if name in saved_bufs and saved_bufs[name].shape == buf.shape:
                buf.copy_(saved_bufs[name].to(device=p.device, dtype=p.dtype))
        if self.adamw is not None and state.get("adamw") is not None:
            self.adamw.load_state_dict(state["adamw"])
