# Evelyn Sovereign `ROY3` Training Lab (`train_lab/`)

Core PyTorch training primitives behind Evelyn's `ROY3` (`.roy3`) base models and `.tlora` (`TLRA`) cartridges. Every model trained here exports byte-identical binaries that load with **zero external dependencies** in pure ES5 JavaScript ([`../js/evelyn_roy3.js`](../js/evelyn_roy3.js)) and bare-metal C89/x86 AVX2 JIT ([`../c/evelyn_roy3.c`](../c/evelyn_roy3.c)).

## Modules

| File | What it implements |
| --- | --- |
| [`muon.py`](muon.py) | **Muon** 5-step Newton-Schulz orthogonalized momentum optimizer for 2D transformer block weight matrices (paired with AdamW on embeddings, RMSNorm gains, routers, and assistant heads). |
| [`bitnet_matryoshka.py`](bitnet_matryoshka.py) | **BitNet 1.58-bit QAT + Matryoshka Slicing**: straight-through ternary weight quantization (`{-1, 0, +1}` per-row scale matching `js/evelyn_turbo.js`) and nested sub-width loss so a single checkpoint slices cleanly into full and micro `.roy3` tiers. |
| [`nested_loop_model.py`](nested_loop_model.py) | **Looped Depth, DeepLoop & MoLT/SMELT**: shared-weight Universal Transformer unrolling (`trainLoops`), `1/sqrt(k+1)` DeepLoop residual scaling, Banach contraction (`LOOPX` `scaleMode=2`), and MoLA/MoLT cross-loop KV gating (`scaleMode=3..5`). |
| [`packed_dataset.py`](packed_dataset.py) | **Intra-Document Sequence Packing**: zero-padding token packing with document-boundary attention masks and position resets so unrelated samples never attend across boundaries. |
| [`harness_adapter_grpo.py`](harness_adapter_grpo.py) | **Critic-Free Harness-Adapter GRPO**: Goldilocks (`0 < wins < K`) group difficulty filter, cached baseline/reference logprobs, and overflow-safe Schulman KL penalty for `.tlora` skill cartridges. |
| [`stability_and_awq.py`](stability_and_awq.py) | **Z-Loss & Activation-Aware Quantization (AWQ)**: logit norm stabilization (`z_loss`) for BF16/looped runs and salient-channel activation scaling before `int8` / ternary export. |
| [`go_nogo_ablation_gate.py`](go_nogo_ablation_gate.py) | **Pre-Scale Go/No-Go Ablation Gate**: runs short (`< 20 min`) proxy ablations and checks loss, bits-per-byte (`val_bpb`), tokens-per-parameter, and runtime parity before scaling up. |
| [`spot_safe_runner.py`](spot_safe_runner.py) | **Spot-Safe Checkpoint Runner**: atomic step/epoch checkpointing and clean SIGTERM/preemption recovery for local or cloud GPU runs. |

## Primary Entry Points (in [`../tools/`](../tools/))

- [`../tools/train_roy3.py`](../tools/train_roy3.py) — Scratch & SFT `ROY3` trainer (`--optimizer muon`, `--bitnet-158`, `--moe`, `--train-loops`, `--deeploop`, `--smelt`, `--mtp`, `--bf16`, `--sdpa`, `--dual`, `--lora-rank`).
- [`../tools/train_roy3_continual.py`](../tools/train_roy3_continual.py) — Continual `ROY3` Echo trainer (`--resume`, replay buffer, EWC-Lite).
- [`../tools/train_lora_rlvr.py`](../tools/train_lora_rlvr.py) — Harness-Adapter GRPO & RLVR `.tlora` trainer + rank-concatenated super-adapter merger (`--merge-tlora`).
- [`../tools/train_many_loras.py`](../tools/train_many_loras.py) & [`../tools/tlora_io.py`](../tools/tlora_io.py) — Multi-cartridge `.tlora` suite trainer and `TLRA` binary serializer.
- [`../tools/synth_data_gpu.py`](../tools/synth_data_gpu.py) — Seed-to-synthetic verified dataset forge and adaptive GPU trainer (`--gpu own|stronger|dual|cloud-bundle|cpu`).
- [`../tools/prove_tangible_work_gate.js`](../tools/prove_tangible_work_gate.js) — Multi-domain physical work proof gate (HTML UI, Three.js 3D, sandboxed JS unit assertions, exact math, and audible WAV output).

## Smoke & Parity Tests

```powershell
python tools/test_trainers_smoke.py
python tests/test_molt_train_lab.py
python tests/check_tny2_parity.py
```
