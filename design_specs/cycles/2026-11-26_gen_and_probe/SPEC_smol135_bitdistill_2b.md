# Design spec — SmolLM-135 BitDistill 2B (`smol135_bitdistill_2b`)

**Audience:** LLM planning **student / BitDistill training** upgrades.  
**Generated:** 2026-11-25 (Runpod `evelyn-bitdistill-2b`, then pulled local).  
**Artifact:** `G:\EvelynSmoke\models\smol135_bitdistill_2b.pt` (~221 MB).

---

## 1. Intended product

Compact **BitDistill student** (~135M class) after ~2B tokens — closest “default Evelyn brain” size for GGUF / hole-coder style work, and a candidate LFVM host if ROY3 80M stays weak. Standing rule: train on CCORE Three.js text pairs mix (Scenes + Scenes-v2 + GLB-Assets), not FineWeb-only, unless LEFT is named.

---

## 2. Latest tests — **FAIL**

### 2.1 `RESULTS.jsonl` entry `bitdistill-2b`

`pass: false` — local probe raised:

```
ImportError: huggingface-hub>=0.34.0,<1.0 is required ... found huggingface-hub==2.4.0
```

Env note from session: `PYTHONNOUSERSITE` helped some hub probes; treat packaging as part of the gate.

### 2.2 `SMOL_BITDISTILL_EVAL.jsonl` (30 rows)

Generation **collapsed** across coding / question / writing / threejs:

- Repeated `'s's's's…`
- Repeated `or or or…`
- Repeated `ellectellect…`

Modes include `train_match` and others; none show usable answers in the sampled head of the file.

### 2.3 Full suite logs

- `G:\EvelynSmoke\models\SMOL_FULL_SUITE\` (+ `SMOL_FULL_SUITE_run.log`)
- Three.js-only follow-up: `SMOL_FULL_SUITE\only_threejs\` + `SMOL_THREEJS_run.log` (into 2026-11-26)

Treat as **not shippable** for chat or coding until collapse is fixed.

---

## 3. Diagnosis hypotheses

1. Checkpoint is mid-train / wrong student head exported.
2. Tokenizer mismatch or BOS/special-token handling at eval.
3. Ternary / BitNet packing path broken for this student (weights finite, decode degenerate).
4. Sampling temperature / greedy bug (always argmax into a sink token).
5. Data stream ended in a pathological shard (repetitive tokens).

---

## 4. Upgrade tracks

### Track A — Base / BitDistill training

1. Fix eval env (hub pin) so probes are trustworthy.
2. Logit dump on a golden prompt vs teacher; verify not NaN and not concentrated on one id.
3. If collapsed: resume or retrain with Three.js mix required (`threejs_pairs.jsonl`), English share capped but nonzero, early-stop on greedy sample health.
4. Do **not** restart a still-running BitDistill job solely for the mix rule (standing Cursor rule); this job already finished — a **new** run may include the mix.

### Track B — LoRA training

- Useless until base decode works.
- After fix: LFVM LoRAs can be retargeted to this CRC if GGUF path is preferred over ROY3 80M.

### Track C — Agent features

- Keep Smol off default Inkling / LFVM until eval texts are readable.
- Hole-coder / MDL benches should record SKIP vs FAIL distinctly when model is collapsed.

---

## 5. Pass criteria

1. `RESULTS.jsonl`-style probe `pass: true` (or equivalent engine load).
2. On coding/QA/writing/threejs prompts: nonempty non-repetitive text; fib/capital-style items score with simple string checks.
3. `rep3` / cyclic detector clear on ≥80% of suite rows.
4. Report states Three.js mix included or LEFT.

---

## 6. Related tools

- `Evelyn_2026-11-22/tools/bitdistill_convert.py`
- Eval writers used in the 2026-11-25 session (smol eval scripts under Evelyn tools / G:\EvelynSmoke)
- Mix rebuild: `python G:\EvelynSmoke\prepare_qwen08_prework.py`
