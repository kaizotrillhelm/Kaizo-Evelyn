"""Mandatory $1.60 Pre-H100 Go/No-Go Ablation Gate (Run A Baseline vs Run B Triple Stack).

Prevents wasting a $68 H100 pretraining budget on simultaneous gradient interference
from stacking 3 experimental techniques at once on a <250M scratch model:
  1. BitNet b1.58 ternary quantization STE from step 0
  2. LayerSkip early-exit + R=1..3 latent recurrent core looping
  3. Matryoshka 50% width slicing (e.g. 896d + 448d / D + 0.5*D)

Compares head-to-head on identical data & token budget:
  - Run A (Safe Proven Baseline): Standard BF16 -> AWQ-Lite + late QAT cooldown + R=1..2 loop
  - Run B (Full Triple Stack):    Scratch BitNet b1.58 + Matryoshka 50% + LayerSkip + R=1..3 loop

Hard Go/No-Go Rule:
  Only green-light Run B for the $68 H100 run if:
    1) val_loss_B - val_loss_A <= max_nats_gap (default 0.20 nats; strict 0.15 nats), AND
    2) Run B's exported 50% Matryoshka Micro slice produces coherent English
       (low 3-gram repetition, printable ASCII/UTF-8 structure) AND valid JSON.
  Otherwise, automatically fall back to Run A (a working ~45 MB model beats a
  broken ~14 MB research experiment every time).
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, asdict
from typing import Any, Dict, List


@dataclass
class GoNoGoThresholds:
    max_val_nats_gap: float = 0.20
    strict_val_nats_gap: float = 0.15
    min_micro_json_parse_rate: float = 0.75
    max_micro_3gram_rep_rate: float = 0.25
    min_micro_printable_ratio: float = 0.92


@dataclass
class ProxyRunMetrics:
    name: str
    val_loss_nats: float
    val_bpb: float
    exported_bytes: int
    micro_exported_bytes: int = 0
    micro_json_parse_rate: float = 0.0
    micro_3gram_rep_rate: float = 1.0
    micro_printable_ratio: float = 0.0
    wall_seconds: float = 0.0


def compute_3gram_repetition_rate(text: str) -> float:
    words = [w for w in text.strip().split() if w]
    if len(words) < 6:
        # Character 3-grams fallback for compact JSON/short strings
        if len(text) < 9:
            return 0.0
        grams = [text[i : i + 3] for i in range(len(text) - 2)]
        return 1.0 - (len(set(grams)) / float(len(grams)))
    grams = [tuple(words[i : i + 3]) for i in range(len(words) - 2)]
    return 1.0 - (len(set(grams)) / float(len(grams)))


def compute_printable_ratio(text: str) -> float:
    if not text:
        return 0.0
    good = sum(1 for ch in text if ch.isprintable() or ch in ("\n", "\t", "\r"))
    return good / float(len(text))


def score_micro_generations(samples: List[Dict[str, str]]) -> Dict[str, float]:
    """Score exported 50%-slice generations for coherent English & valid JSON."""
    if not samples:
        return {
            "json_parse_rate": 0.0,
            "avg_3gram_rep_rate": 1.0,
            "avg_printable_ratio": 0.0,
        }
    json_total = 0
    json_ok = 0
    rep_rates: List[float] = []
    print_ratios: List[float] = []

    for item in samples:
        kind = item.get("kind", "english")
        out = (item.get("output") or "").strip()
        rep_rates.append(compute_3gram_repetition_rate(out))
        print_ratios.append(compute_printable_ratio(out))
        if kind == "json":
            json_total += 1
            # Extract first {...} object if surrounded by text, or parse directly
            candidate = out
            l_brace = out.find("{")
            r_brace = out.rfind("}")
            if 0 <= l_brace < r_brace:
                candidate = out[l_brace : r_brace + 1]
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict) and len(parsed) > 0:
                    json_ok += 1
            except Exception:
                pass

    return {
        "json_parse_rate": (json_ok / float(json_total)) if json_total > 0 else 1.0,
        "avg_3gram_rep_rate": sum(rep_rates) / float(len(rep_rates)),
        "avg_printable_ratio": sum(print_ratios) / float(len(print_ratios)),
    }


def evaluate_go_nogo_gate(
    run_a: ProxyRunMetrics,
    run_b: ProxyRunMetrics,
    thresholds: GoNoGoThresholds | None = None,
) -> Dict[str, Any]:
    th = thresholds or GoNoGoThresholds()
    nats_gap = float(run_b.val_loss_nats - run_a.val_loss_nats)
    finite_ok = math.isfinite(run_a.val_loss_nats) and math.isfinite(run_b.val_loss_nats)
    loss_ok = finite_ok and (nats_gap <= th.max_val_nats_gap)
    strict_loss_ok = finite_ok and (nats_gap <= th.strict_val_nats_gap)
    json_ok = run_b.micro_json_parse_rate >= th.min_micro_json_parse_rate
    fluency_ok = (
        run_b.micro_3gram_rep_rate <= th.max_micro_3gram_rep_rate
        and run_b.micro_printable_ratio >= th.min_micro_printable_ratio
    )

    green_light_b = bool(loss_ok and json_ok and fluency_ok)
    reasons: List[str] = []
    if not finite_ok:
        reasons.append("Non-finite validation loss detected.")
    if not loss_ok:
        reasons.append(
            f"Run B val_loss ({run_b.val_loss_nats:.4f}) exceeds Run A ({run_a.val_loss_nats:.4f}) "
            f"by {nats_gap:+.4f} nats > limit {th.max_val_nats_gap:.2f} nats (gradient interference)."
        )
    if not json_ok:
        reasons.append(
            f"50% Micro JSON parse rate {run_b.micro_json_parse_rate:.1%} < {th.min_micro_json_parse_rate:.1%}."
        )
    if not fluency_ok:
        reasons.append(
            f"50% Micro fluency degraded (3-gram rep={run_b.micro_3gram_rep_rate:.2f}, "
            f"printable={run_b.micro_printable_ratio:.2f})."
        )
    if green_light_b:
        tier = "STRICT_PASS (<=0.15 nats)" if strict_loss_ok else "PASS (<=0.20 nats)"
        reasons.append(f"Triple-stack passed {tier} with coherent 50% Micro English & valid JSON.")

    h100_recommended_flags = (
        "--D 896 --L 12 --H 14 --HID 2432 --kv-heads 2 --train-loops 3 --loop-mode u_molt --deeploop --layerskip-exit "
        "--bitnet-158 --matryoshka --export-micro evelyn_main_micro.roy3 --awq-smooth --bf16 --sdpa --z-loss 1e-4"
        if green_light_b
        else "--D 896 --L 12 --H 14 --HID 2432 --kv-heads 2 --train-loops 2 --loop-mode molt_kv --deeploop "
             "--qat-cooldown-frac 0.20 --awq-smooth --bf16 --sdpa --z-loss 1e-4"
    )

    return {
        "decision": "GO_RUN_B_TRIPLE_STACK" if green_light_b else "FALLBACK_RUN_A_PROVEN_BASELINE",
        "green_light_triple_stack": green_light_b,
        "val_loss_gap_nats": round(nats_gap, 4),
        "thresholds": asdict(th),
        "run_a_baseline": asdict(run_a),
        "run_b_triple_stack": asdict(run_b),
        "reasons": reasons,
        "recommended_h100_flags": h100_recommended_flags,
    }
