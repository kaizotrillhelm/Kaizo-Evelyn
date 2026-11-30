# Design spec — Evelyn 300 MB 2-loop (`evelyn_300mb_loops2`)

**Audience:** LLM planning **base training** upgrades (and what LoRAs cannot fix).  
**Generated:** 2026-11-25/26 on Secure H100 (`evelyn-300mb-secure`).  
**Local artifact:** `G:\EvelynSmoke\models\evelyn_300mb_loops2.roy3` (~252 MB packed; probe export ~305 MB during shape lock).

---

## 1. Intended product

Large ternary Evelyn with **two middle-layer train loops** (deeploop + smelt) for denser English + Three.js scene/HTML coding. Planned as a **scene maker**, not the minimum LFVM conversational driver.

Plan doc: `G:\EvelynSmoke\qwen08_prework\PLAN_300MB_EVELYN_AND_QWEN.md`  
Status snapshot: `G:\EvelynSmoke\qwen08_prework\STATUS.json`

---

## 2. Locked shape (STATUS)

| Knob | Value |
|---|---|
| D | 1152 |
| L | 22 |
| H | 18 |
| HID | 3456 |
| VOCAB | 8192 |
| CTX | 1024 |
| kv_heads | 6 |
| params | ~263.9 M |
| probe_export_mb | ~304.8 |

**Flags:** `--train-loops 2`, `--deeploop`, `--smelt`, `--bitnet-158`, `--engram`, `--mtp` (train-only), `--relu2`, `--fim`, `--bf16`.

**Data actually pointed at during the run:** `/workspace/evelyn300/data/threejs_pairs.jsonl` (Three.js-dominated).  
**LEFT vs plan:** director / LFVM SFT pack and broad English mix were planned but **not** the live STATUS data path.

Training reported finished ~ep40 (val_loss ~0.65 in session notes). MTP aux head is **not** in the exported `.roy3`.

---

## 3. Latest tests — **FAIL generation quality**

### 3.1 `EVELYN_300MB_EVAL.jsonl` (12 prompts)

All categories produce **near-gibberish / repetitive shards**, e.g.:

| cat | prompt | text (truncated) |
|---|---|---|
| coding | `def fib(n):` | `sBmeduled.edmla ld llat as as as tole…` |
| writing | `This ceramic mug ` | `lollolowe wololololololololololo…` |
| threejs | `const scene = new THREE.Scene();\n` | markdown-ish noise, not a working scene |
| math | `17 * 19 = ` | spaces + noise, not `323` |

Inference cost ~28–37 s / 96 tokens on the eval host (slow vs 80M).

### 3.2 `CART_RANK_EVAL.jsonl` base=300mb, rank 0

All categories **matched 0/n** (coding, html, json, math, question, threejs, writing). Rank LoRAs in this round were built for **80m_looped**, not 300 MB (CRC mismatch expected if attached).

---

## 4. Diagnosis hypotheses (for planners)

1. **Tokenizer / vocab mismatch** at export vs train (8192 vocab vs 80M’s 4096) — eval host may be decoding with wrong table.
2. **Export / pack bug** after BitNet QAT (weights finite in train loss but decode collapsed).
3. **Overfit to Three.js pair format** without enough plain English → character salad on open prompts.
4. **Loop/smelt inference path** in JS not matching train-time visit schedule for L=22.
5. Eval used wrong checkpoint shard (ep mid vs ep40) — verify file provenance before retrain.

Any upgrade plan must **first** run a parity/logit probe (`parity_roy3.py` / engine dump) before blaming only the data mix.

---

## 5. Upgrade tracks

### Track A — Base training (priority)

1. Parity check: JS vs Py logits on a fixed prompt; if cosine fails, fix export before more GPU hours.
2. Rebuild data mix per plan: Three.js pairs **plus** English/prose **plus** director/LFVM instruction pack; held-out `threejs_heldout.jsonl`.
3. Keep shape near 280–320 MB unless owner changes budget.
4. Checkpoint smoke every N epochs: greedy 32-token samples must stay printable English/JS, not `lololo` loops.
5. Optional: 1-loop control of same D/L to isolate smelt/loop bugs.

### Track B — LoRA training

- Do **not** expect 80M cart_rank / LFVM LoRAs to attach (CRC).
- After base is sane, train a **small** Three.js / HTML LoRA family on this CRC if specialists are needed.

### Track C — Agent features

- Keep 300 MB off the default LFVM driver path until freeform suite is readable.
- If used as a scene specialist behind MCP, wrap with a hard “code-only” tool, never as chat director.

---

## 6. Pass criteria

1. Engine load + finite logits; parity cosine ≥ 0.99 vs training forward on a golden prompt.
2. On the 12-prompt suite: readable English/JS in ≥10/12; zero `lololo`-style single-token storms; at least one Three.js continuation that parses as JS.
3. Cart-rank-style short probes: nonempty keyword hits on threejs/coding without LoRA **or** documented need for LoRA with CRC-matched adapters.
4. Report lists whether director pack was included or LEFT.

---

## 7. Cost / ops notes

- Secure H100 was ~$4.39/hr (Community stock empty when started).
- Do not terminate the network volume; stop idle pods after train.
- Large files stay on G:, not E:.
