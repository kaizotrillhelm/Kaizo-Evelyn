# Design spec — Evelyn 80M bases (`1pass` + `looped`)

**Audience:** LLM planning upgrades to **base model training** and how LoRAs attach.  
**Generated / finalized:** 2026-11-25 (local).  
**Role:** Primary small conversational base for LFVM driver + subject cartridges (~69 MB runtime).

---

## 1. Artifacts

| File | Size | Shape (from RESULTS.jsonl) |
|---|---:|---|
| `G:\EvelynSmoke\models\evelyn_80m_1pass.roy3` | 72,646,698 B (~69.3 MB) | vocab 4096, ctx 2048, D 1024, L 8, H 16, kvDim 256, GQA, **loops=1**, ropeBase 1e5, relu2, engram |
| `G:\EvelynSmoke\models\evelyn_80m_looped.roy3` | 72,646,702 B | same, **loops=2** |
| `evelyn_80m_1pass.pt` / `evelyn_80m_looped.pt` | ~293 MB each | train/resume checkpoints |
| Twins | `html_export_1pass.roy3`, `html_export_looped.roy3` | same size; HTML-export variants |

Prefer **looped** as the LFVM + LoRA host. CRC of the `.roy3` is baked into every compatible `.tlora`.

---

## 2. Training recipe (as built)

- Family: Evelyn ROY3 BitNet / ternary pack (`tools/train_roy3.py` path).
- Features on looped: train-loops 2, GQA, ReLU², engram, long RoPE base.
- Data: earlier 80M mix (not the same as today’s 300 MB Three.js-only job). Treat exact corpus as partially documented; upgrades must **restate and freeze a data manifest**.

Standing rule for any **new** train of this class: include CCORE Three.js SFT mix  
`G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl`  
**or** name it LEFT in the report. For the **LFVM driver role**, Three.js must **not** dominate the mix (see agent + LFVM specs).

---

## 3. Latest tests

### 3.1 Engine / parity — **PASS**

`G:\EvelynSmoke\models\RESULTS.jsonl`:

- `80m-1pass`: pass true; parity cosine 1.0, maxAbs ~7.6e-6
- `80m-looped`: pass true; parity cosine 1.0, maxAbs ~4.8e-6

### 3.2 Freeform suite `EVELYN_ROY3_EVAL.jsonl` — **WEAK**

12 prompts × 4 models (1pass, looped, html_export twins). Example 1pass outputs:

| Prompt | Continuation (truncated) |
|---|---|
| `def fib(n):` | `" The state of the state of the state of …"` (loop) |
| `function sum(arr) {\n` | short JS-ish completion (relatively best) |
| `The capital of France is ` | `"a statement of the property of the property…"` |

**Failure mode:** cyclic phrase repetition; factual QA collapse; coding only sporadically coherent.

### 3.3 Cart-rank baseline (no LoRA, rank 0) — **FAIL match**

`CART_RANK_EVAL.jsonl` on `80m_looped`, rank 0: coding/html/json/math/question/threejs/writing all **matched 0**.

With domain LoRAs r8–r64: many short probes **matched** (see `SPEC_cart_rank_loras.md`). So the base is a **carrier**, not a specialist.

### 3.4 LoRA attach

- Gen1/Gen2 / LFVM / cart_rank cartridges target **looped** CRC.
- `smoke.tlora` rejected on both 80M models for **shape**.
- Cross-attaching looped cartridges to 1pass / 300 MB must keep failing.

---

## 4. Intended jobs after upgrades

1. Host LFVM LoRAs (conversational video maker driver).
2. Host subject / cart-rank LoRAs (coding, QA, HTML, Three.js specialists).
3. Short chat without inventing tools or long JS pages unless a coding LoRA is attached.

**Not** intended: sole Three.js HTML page writer (that’s 300 MB / Qwen’s lane).

---

## 5. Upgrade tracks

### Track A — Base training

- Freeze a **75/25-style** or explicit mix: English/prose + tool/director pairs + **capped** Three.js (not majority for LFVM host).
- Keep shape near D1024 L8 (~69 MB) unless owner raises budget.
- Anti-repetition: stronger loop detection in train loss / length packing; eval must measure `rep3` and cyclic n-grams (already logged in cart-rank rows).
- Preserve FLAG_LOOP / trainLoops=2 parity with JS (`evelyn_audit_fixes_tests` already green — don’t break KV bank layout).

### Track B — LoRA training

- Retrain cartridges after any base CRC change.
- Prefer rank 8–16 first (cart-rank shows r8 already matches short probes on several cats).

### Track C — Agent features

- Separator token `1` for cartridge decode.
- Use looped for LFVM; keep 1pass as A/B twin for parity probes only.

---

## 6. Pass criteria

1. `RESULTS.jsonl`-style engine+parity still pass.
2. On the 12-prompt suite: **no** contiguous 4-gram loop in ≥10/12; at least one correct capital/HTTP style factual; fib/sum produce parseable stubs.
3. LFVM LoRAs attach (CRC) and probe thresholds in LFVM specs.
4. Cart-rank r0 may still be weak; r8 coding/threejs/html match ≥ existing rates after retrain.

---

## 7. Evidence paths

- `G:\EvelynSmoke\models\RESULTS.jsonl`
- `G:\EvelynSmoke\models\EVELYN_ROY3_EVAL.jsonl`
- `G:\EvelynSmoke\models\CART_RANK_EVAL.jsonl`
- `G:\EvelynSmoke\models\LORA_TESTS.jsonl`
- Train tools: `Evelyn_2026-11-22/tools/train_roy3.py`, `parity_roy3.py`
