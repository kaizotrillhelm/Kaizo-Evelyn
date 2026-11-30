"""PyTorch verification suite for Track 3: hustvl/MoLT in train_lab
(MoLA cross-loop KV memory, MoLT-R, MoLT-KV strict preceding-pos causality, U-MoLT readout skipping,
Matryoshka 0.5x width slicing, and Loop-Forced / MoL-Hybrid single-traversal pass).
"""
import sys
from pathlib import Path
import torch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from train_lab.nested_loop_model import NestedLoopEvelynModel
from train_lab.go_nogo_ablation_gate import ProxyRunMetrics, evaluate_go_nogo_gate


def test_standard_and_molt_modes_forward_backward():
    torch.manual_seed(7)
    x = torch.randint(0, 128, (2, 12))

    for mode in ("standard", "molt_r", "molt_kv", "u_molt"):
        model = NestedLoopEvelynModel(
            vocab_size=128,
            d_model=64,
            ffn_dim=128,
            n_heads=4,
            n_kv_heads=2,
            n_prelude=1,
            n_core=4,
            n_coda=1,
            banach_gamma=0.75,
            loop_mode=mode,
            u_molt_mem_blocks=2,
        )
        # Full 1.0x width + 0.5x Matryoshka Micro slice
        logits_full = model(x, width_mult=1.0, core_loops=3)
        logits_micro = model(x, width_mult=0.5, core_loops=3)
        assert logits_full.shape == (2, 12, 128), f"{mode} full shape mismatch"
        assert logits_micro.shape == (2, 12, 128), f"{mode} micro shape mismatch"
        assert torch.isfinite(logits_full).all(), f"{mode} full logits non-finite"
        assert torch.isfinite(logits_micro).all(), f"{mode} micro logits non-finite"

        if mode == "u_molt":
            # 2 intermediate loops * (4 - 2) skipped readout blocks = 4 skipped block runs
            assert model.last_skipped_block_runs == 4, f"expected 4 skipped block runs, got {model.last_skipped_block_runs}"

        loss = logits_full.mean() + logits_micro.mean() + (model.last_banach_loss or 0.0)
        loss.backward()
        if mode != "standard":
            gate_grad_norm = sum(blk.mola_gate.grad.abs().sum().item() for blk in model.core_loop if blk.mola_gate.grad is not None)
            assert gate_grad_norm > 0.0, f"{mode} MoLA gate received zero gradient"


def test_molt_kv_strict_causality_and_loop_forcing():
    torch.manual_seed(19)
    model = NestedLoopEvelynModel(
        vocab_size=64,
        d_model=32,
        ffn_dim=64,
        n_heads=4,
        n_kv_heads=2,
        n_prelude=1,
        n_core=2,
        n_coda=1,
        loop_mode="molt_kv",
    )
    model.eval()
    seq_a = torch.tensor([[3, 7, 11, 15, 19, 23]])
    seq_b = torch.tensor([[3, 7, 11, 60, 61, 62]])  # diverges strictly at index >= 3

    with torch.no_grad():
        out_a = model(seq_a, core_loops=3)
        out_b = model(seq_b, core_loops=3)
        # Prefix positions 0, 1, 2 MUST be strictly identical (zero future leak across loops)
        max_prefix_diff = (out_a[:, :3, :] - out_b[:, :3, :]).abs().max().item()
        assert max_prefix_diff < 1e-5, f"MoLT-KV leaked future tokens across loops: diff={max_prefix_diff}"

        # Loop-forced single-traversal pass produces exact 2-loop MoLT-KV logits
        out_2loop = model(seq_a, core_loops=2)
        out_forced, built_kvs = model.forward_loop_forced_molt_kv(seq_a)
        forced_diff = (out_2loop - out_forced).abs().max().item()
        assert forced_diff < 1e-5, f"Loop-forced single-traversal mismatch: diff={forced_diff}"
        assert len(built_kvs) == 2


def test_go_nogo_gate_includes_molt_flags():
    a = ProxyRunMetrics("RunA", val_loss_nats=2.10, val_bpb=3.03, exported_bytes=40_000_000)
    b = ProxyRunMetrics(
        "RunB",
        val_loss_nats=2.18,
        val_bpb=3.14,
        exported_bytes=14_000_000,
        micro_exported_bytes=7_000_000,
        micro_json_parse_rate=0.90,
        micro_3gram_rep_rate=0.10,
        micro_printable_ratio=0.99,
    )
    res = evaluate_go_nogo_gate(a, b)
    assert res["green_light_triple_stack"] is True
    assert "--loop-mode u_molt" in res["recommended_h100_flags"]


if __name__ == "__main__":
    test_standard_and_molt_modes_forward_backward()
    print("  PASS: test_standard_and_molt_modes_forward_backward")
    test_molt_kv_strict_causality_and_loop_forcing()
    print("  PASS: test_molt_kv_strict_causality_and_loop_forcing")
    test_go_nogo_gate_includes_molt_flags()
    print("  PASS: test_go_nogo_gate_includes_molt_flags")
    print("ALL PYTHON MOLT TRAIN_LAB TESTS PASSED")
