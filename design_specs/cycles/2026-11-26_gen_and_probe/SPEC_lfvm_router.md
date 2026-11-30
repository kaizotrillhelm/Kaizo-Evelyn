# Design spec — LoRA `lfvm_router`

**Audience:** LLM planning **LoRA training** + light **agent** changes so this cartridge clears its gate.  
**Generated:** 2026-11-25 evening (local 3090 / `train_many_loras.py`).  
**Artifact:** `G:\EvelynSmoke\lfvm_loras\out\lfvm_router.tlora` (~1.1 MB)  
**Base CRC:** `evelyn_80m_looped.roy3`  
**Data:** `G:\EvelynSmoke\lfvm_loras\lfvm_router\{train,tests}.jsonl`

---

## 1. Job

Map conversational user text → **one line**:

- `TOOL make_video` | `plan_video` | `search_parts` | `gate_spec` | `edit_spec` | `get_job` | …
- or `REFUSE partial:<kind>`

**Never** emit HTML/JS/`THREE.`.

Hot-swap: **always on** for LFVM driver turns.

---

## 2. Latest tests — **FAIL**

`G:\EvelynSmoke\lfvm_loras\PROBE_METRICS.json`:

| Metric | Value | Gate |
|---|---:|---|
| ok/total | **11/40** | |
| rate | **0.275** | need **≥ 0.85** |

### Failure examples

| expect | got |
|---|---|
| `TOOL make_video` | `REFUSE partial:cooking` |
| `TOOL make_video` | `REFUSE partial:game-trailer` |
| `TOOL make_video` | `TOOL setryric-video` (invented) |
| `REFUSE partial:short-vertical` | `REFUSE partial:documentary` |
| `TOOL make_video` | `TOOL get_spec` |

Some REFUSE tutorial / news-package rows **hit** correctly.

E2E: `js/test/evelyn_lfvm_driver_tests.js` depends on this cartridge clearing the probe bar.

---

## 3. Failure modes

1. Confuses **made** scene asks with **partial** catalogue kinds.
2. Invents near-miss tool names outside MCP ISA allowlist.
3. Undersized / low-contrast train set (~90 KB train.jsonl) vs 40 held-out styles.
4. Base 80M repetition may derail format even when LoRA is right — agent parser must still allowlist.

---

## 4. Upgrade tracks

### Track A — Base training

- Optional: tiny “tool line only” SFT in 80M refresh; don’t flood with Three.js.

### Track B — LoRA training (focus)

1. Expand pairs: more made-kind meadow/cafe/music positives labeled `TOOL make_video`.
2. Hard negatives: partial kinds that must REFUSE; decoy tool names.
3. Constrain targets to a **closed enum** of opcodes (same list as `evelyn_mcp_isa` / LFVM tools).
4. Train longer or bump rank only if enum accuracy plateaus (try r16 before r64).
5. Rebuild via `tools/build_lfvm_lora_pairs.mjs` verified against real LFVM when possible.

### Track C — Agent features

- Parse first line; if tool not in allowlist → repair prompt or default `plan_video`.
- Never execute invented opcodes.
- Keep separator token protocol consistent with training.

---

## 5. Pass criteria

1. Probe rate ≥ **0.85** on sealed tests.jsonl (rewrite sealed set only with version bump).
2. 0 invented tool names on sealed set.
3. ≥ 90% correct made→`make_video`/`plan_video` vs partial→`REFUSE` confusion matrix.
4. E2E driver: no JS/HTML; partial chats all REFUSE.

---

## 6. Related

- Manifest: `G:\EvelynSmoke\lfvm_loras\manifest.json`
- Driver: `Evelyn_2026-11-22/tools/lfvm_driver.mjs`
- Sibling specs: `SPEC_lfvm_kind_router.md`, `SPEC_lfvm_showkit_lexicon.md`, `SPEC_lfvm_gate_repair.md`, `SPEC_evelyn_agent.md`
