"""stability_and_awq.py
PaLM / OLMo-2 Logit Z-Loss Regularizer + AWQ-Lite Activation-Aware Smooth Channel Scaling.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F


def cross_entropy_with_z_loss(
    logits: torch.Tensor,
    targets: torch.Tensor,
    z_weight: float = 1e-4,
    ignore_index: int = -100,
):
    flat_logits = logits.float().reshape(-1, logits.size(-1))
    flat_targets = targets.reshape(-1)
    ce_loss = F.cross_entropy(flat_logits, flat_targets, ignore_index=ignore_index)

    valid_mask = flat_targets != ignore_index
    if z_weight > 0.0 and valid_mask.any():
        log_z = torch.logsumexp(flat_logits[valid_mask], dim=-1)
        z_loss = z_weight * torch.mean(log_z * log_z)
    else:
        z_loss = flat_logits.new_zeros(())
    return ce_loss + z_loss, ce_loss.detach(), z_loss.detach()


@torch.no_grad()
def apply_awq_smooth_scaling(prev_proj_or_norm: nn.Module, linear_layer: nn.Linear, calib_act: torch.Tensor, alpha: float = 0.5):
    act_max = calib_act.detach().float().abs().amax(dim=(0, 1)).clamp(min=1e-5)
    w_max = linear_layer.weight.data.float().abs().amax(dim=0).clamp(min=1e-5)
    scales = (act_max.pow(alpha) / w_max.pow(1.0 - alpha)).clamp(min=0.1, max=10.0)
    scales = scales / (scales.prod().pow(1.0 / scales.numel()).clamp(min=1e-5))

    linear_layer.weight.data.mul_(scales.to(linear_layer.weight.dtype).unsqueeze(0))
    if hasattr(prev_proj_or_norm, "weight") and prev_proj_or_norm.weight.shape[0] == scales.numel():
        prev_proj_or_norm.weight.data.div_(scales.to(prev_proj_or_norm.weight.dtype).view(-1, *([1] * (prev_proj_or_norm.weight.ndim - 1))))
    elif hasattr(prev_proj_or_norm, "g") and prev_proj_or_norm.g.numel() == scales.numel():
        prev_proj_or_norm.g.data.div_(scales.to(prev_proj_or_norm.g.dtype))
    return scales
