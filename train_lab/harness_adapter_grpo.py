"""harness_adapter_grpo.py
Sovereign Harness-Conditioned Adapter RL (GRPO) + OpenEnv 4-Gate Verifier Audit +
Goldilocks Difficulty Filter + Overflow-Safe STE Schulman KL + w=0.5 Super-Adapter Merger + MOPD.
Includes Audit Passes 1 & 2 Fixes:
 - Cached old_lp & ref_lp inside rollout trajectories (valid PPO/GRPO importance ratio across inner steps)
 - Overflow-safe STE Schulman KL preserving exact gradient d(KL)/d(cur_lp) = 1 - exp(delta) when clamped
"""
import math
import torch
import torch.nn as nn
import torch.nn.functional as F


def audit_verifier_gates(task_spec: dict, verifier_fn) -> dict:
    empty_pass = bool(verifier_fn(task_spec, ""))
    trivial_pass = bool(verifier_fn(task_spec, "return null; // TODO"))
    r1 = bool(verifier_fn(task_spec, task_spec["gold_solution"]))
    r2 = bool(verifier_fn(task_spec, task_spec["gold_solution"]))
    bad_pass = bool(verifier_fn(task_spec, task_spec["known_wrong_solution"]))
    passed_all = (not empty_pass) and (not trivial_pass) and r1 and (r1 == r2) and (not bad_pass)
    return {
        "gate1_rejects_empty_and_stub": (not empty_pass) and (not trivial_pass),
        "gate2_deterministic_gold_pass": r1 and (r1 == r2),
        "gate3_rejects_known_wrong": not bad_pass,
        "approved_for_rl": passed_all,
    }


def goldilocks_filter_group(rollouts: list) -> bool:
    wins = sum(1 for r in rollouts if r["reward"] >= 1.0)
    return 0 < wins < len(rollouts)


def compute_token_logprobs(logits: torch.Tensor, token_ids: torch.Tensor) -> torch.Tensor:
    shift_logits = logits[:, :-1, :].float()
    shift_targets = token_ids[:, 1:].unsqueeze(-1)
    log_probs = F.log_softmax(shift_logits, dim=-1)
    return log_probs.gather(-1, shift_targets).squeeze(-1)


@torch.no_grad()
def annotate_rollouts_with_baseline_logprobs(policy_with_lora, frozen_base_model, rollouts: list, device="cpu"):
    policy_with_lora.eval()
    frozen_base_model.eval()
    for r in rollouts:
        ids = torch.tensor([r["token_ids"]], dtype=torch.long, device=device)
        out_old = policy_with_lora(ids)
        logits_old = out_old[0] if isinstance(out_old, tuple) else out_old
        out_ref = frozen_base_model(ids)
        logits_ref = out_ref[0] if isinstance(out_ref, tuple) else out_ref
        r["old_lp"] = compute_token_logprobs(logits_old, ids).squeeze(0).cpu()
        r["ref_lp"] = compute_token_logprobs(logits_ref, ids).squeeze(0).cpu()
    policy_with_lora.train()
    return rollouts


def safe_schulman_kl(cur_lp: torch.Tensor, ref_lp: torch.Tensor) -> torch.Tensor:
    raw_delta = ref_lp - cur_lp
    clamped_delta = torch.clamp(raw_delta, min=-15.0, max=15.0)
    delta = raw_delta + (clamped_delta - raw_delta).detach()
    return torch.exp(delta) - delta - 1.0


def grpo_harness_step(
    policy_model: nn.Module,
    optimizer: torch.optim.Optimizer,
    annotated_group: list,
    clip_eps: float = 0.2,
    kl_beta: float = 0.01,
    device: str = "cpu",
):
    if not goldilocks_filter_group(annotated_group):
        return {"skipped_goldilocks": True, "loss": 0.0}

    rewards = torch.tensor([r["reward"] for r in annotated_group], dtype=torch.float32, device=device)
    adv = (rewards - rewards.mean()) / (rewards.std(unbiased=False) + 1e-6)

    total_loss = torch.zeros((), dtype=torch.float32, device=device)
    optimizer.zero_grad()

    for idx, r in enumerate(annotated_group):
        ids = torch.tensor([r["token_ids"]], dtype=torch.long, device=device)
        mask = torch.tensor(r["action_mask"][1:], dtype=torch.float32, device=device)
        old_lp = r["old_lp"].to(device)
        ref_lp = r["ref_lp"].to(device)

        out_cur = policy_model(ids)
        logits_cur = out_cur[0] if isinstance(out_cur, tuple) else out_cur
        cur_lp = compute_token_logprobs(logits_cur, ids).squeeze(0)

        log_ratio = torch.clamp(cur_lp - old_lp, min=-10.0, max=10.0)
        ratio = torch.exp(log_ratio)
        a_i = adv[idx]
        surr1 = ratio * a_i
        surr2 = torch.clamp(ratio, 1.0 - clip_eps, 1.0 + clip_eps) * a_i
        policy_obj = torch.minimum(surr1, surr2)

        kl = safe_schulman_kl(cur_lp, ref_lp)
        denom = mask.sum().clamp(min=1.0)
        traj_loss = -((policy_obj - kl_beta * kl) * mask).sum() / denom
        total_loss = total_loss + traj_loss / len(annotated_group)

    total_loss.backward()
    lora_params = [p for p in policy_model.parameters() if p.requires_grad]
    torch.nn.utils.clip_grad_norm_(lora_params, 1.0)
    optimizer.step()
    return {"skipped_goldilocks": False, "loss": float(total_loss.item()), "mean_reward": float(rewards.mean().item())}


def merge_lora_cat(adapters: list, weights: list = None) -> dict:
    n = len(adapters)
    ws = weights if weights is not None else [1.0 / n] * n
    a_list, b_list = [], []
    for adp, w in zip(adapters, ws):
        eff = float(w) * float(adp.get("scale", 1.0))
        s = math.sqrt(abs(eff))
        sgn = -1.0 if eff < 0 else 1.0
        a_list.append(adp["A"].float() * s)
        b_list.append(adp["B"].float() * (s * sgn))
    return {
        "A": torch.cat(a_list, dim=0),
        "B": torch.cat(b_list, dim=1),
        "rank": sum(int(a["A"].shape[0]) for a in adapters),
        "scale": 1.0,
    }


def distill_super_adapter_mopd(student_model, teacher_experts: dict, on_policy_batches: list, lr: float = 1e-4, epochs: int = 3, device: str = "cpu"):
    params = [p for p in student_model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=lr, weight_decay=0.01)
    student_model.train()
    for t in teacher_experts.values():
        t.eval()
    last_loss = 0.0
    for _ep in range(epochs):
        for domain, token_batch, action_mask in on_policy_batches:
            teacher = teacher_experts[domain]
            x = token_batch.to(device)
            m = action_mask.to(device).float()
            with torch.no_grad():
                t_out = teacher(x)
                t_logits = (t_out[0] if isinstance(t_out, tuple) else t_out).float()
            s_out = student_model(x)
            s_logits = (s_out[0] if isinstance(s_out, tuple) else s_out).float()
            kl_per_tok = F.kl_div(F.log_softmax(s_logits, dim=-1), F.softmax(t_logits, dim=-1), reduction="none").sum(-1)
            loss = (kl_per_tok * m).sum() / m.sum().clamp(min=1.0)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            opt.step()
            last_loss = float(loss.item())
    return last_loss
