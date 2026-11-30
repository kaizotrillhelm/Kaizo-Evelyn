"""spot_safe_runner.py
Atomic Preemption-Safe Checkpoint Saver & Restorer (Model + Optimizer Momentum + Step).
"""
import os, signal
import torch


class PreemptionSafeFlag:
    def __init__(self):
        self.stop_requested = False
        signal.signal(signal.SIGINT, self._handle)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, self._handle)

    def _handle(self, signum, frame):
        self.stop_requested = True


def atomic_save_checkpoint(ckpt_dir: str, step: int, model: torch.nn.Module, optimizer, extra: dict = None):
    os.makedirs(ckpt_dir, exist_ok=True)
    tmp_path = os.path.join(ckpt_dir, "latest.pt.tmp")
    final_path = os.path.join(ckpt_dir, "latest.pt")
    payload = {
        "step": int(step),
        "model": model.state_dict(),
        "optimizer": optimizer.state_dict() if hasattr(optimizer, "state_dict") else None,
        "extra": extra or {},
    }
    torch.save(payload, tmp_path)
    os.replace(tmp_path, final_path)
    return final_path


def resume_if_exists(ckpt_dir: str, model: torch.nn.Module, optimizer=None, map_location="cpu") -> int:
    final_path = os.path.join(ckpt_dir, "latest.pt")
    if not os.path.isfile(final_path):
        return 0
    ckpt = torch.load(final_path, map_location=map_location)
    model.load_state_dict(ckpt["model"], strict=False)
    if optimizer is not None and ckpt.get("optimizer") is not None and hasattr(optimizer, "load_state_dict"):
        optimizer.load_state_dict(ckpt["optimizer"])
    return int(ckpt.get("step", 0))
