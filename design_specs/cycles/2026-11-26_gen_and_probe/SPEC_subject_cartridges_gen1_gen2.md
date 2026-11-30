# Design spec — Subject cartridges Gen1 / Gen2 (domain `.tlora` family)

**Audience:** LLM planning **LoRA / cartridge training** upgrades across the domain pack.  
**Generated:** 2026-11-25.  
**Homes:** `G:\EvelynSmoke\cartridges\`, `G:\EvelynSmoke\cartridges_gen2\`, `G:\EvelynSmoke\models\gen1\`, `G:\EvelynSmoke\models\gen2\`, makers `make_cartridge_set.py`, `make_cartridge_gen2.py`, `make_cartridge_gen3.py` (Gen3 not trained).

---

## 1. What this family is

Many small ~1.1 MB `.tlora` files, typically **10 levels (L1–L10)** per subject, CRC-locked to an 80M Evelyn base. Subjects include:

`art`, `business`, `games`, `health`, `js3d`, `math`, `music`, `science`, `story`, `work`, plus HTML page cartridges (see separate HTML spec).

**Training protocol:** `model.think` feeds **token 1** between prompt and answer.

**Gen2** was a **sample** evaluation (10 cartridges scored); many Gen2 files were trained but not fully scored. **Gen3** not trained.

---

## 2. Latest tests (separator scores)

Compiled: `G:\EvelynSmoke\ALL_LORA_TEST_RESULTS.md`  
Raw: `GEN1_S0`…`GEN1_S7`, `GEN2_A`, `GEN2_B`, `CARTRIDGE_TESTS.jsonl`, shards `cart_shard_*.jsonl`.

### 2.1 Gen1 headline

- **1022** separator tests → **846** expect hits, **983** memorized hits (aggregate).
- Most `art` / `business` / `games` / `health` / `js3d` / `music` / `science` / `work` levels: **10/10 expect, 10/10 memorized**.
- **Weak domains:**

| Cartridge | Expect | Memorized | Note |
|---|---:|---:|---|
| `math_L1`…`L9` (esp. L1–L8) | often **0–2**/10 | often 10 | memorizes train phrasing, fails expect |
| `math_L10` | 10 | 10 | OK |
| `story_L1`…`L9` | **0**/10 | 10 | same pattern |
| `story_L10` | 10 | 10 | OK |

### 2.2 Gen2 sample (degraded)

Examples: `art_L1` 2/10 expect; `js3d_L1` 3/10; `math_L1` 0/10 expect (10 mem); `story_L1` 0/10; `story_L10` 10/10 expect 0 mem; `science_L10` 7/10; `work_L10` 8/10.

### 2.3 Probe-without-separator lane

`probe_cartridges.mjs` / `CARTRIDGE_TESTS` / shards — **not** the same score. Use only after aligning separator protocol.

---

## 3. Failure modes

1. **Expect vs memorize split** on math/story: overfit to train surface forms; held-out phrasings fail.
2. **Gen2 recipe regression** vs Gen1 (data quality, steps, rank, or base CRC drift).
3. **Case-sensitivity** in early pilot (`GEN1_PILOT`: `Red is a color.` vs expect `red`) — later shards case-insensitive.
4. Mixing separator and non-separator probes in one dashboard.

---

## 4. Upgrade tracks

### Track A — Base training

- Mild math / narrative English in base helps; cartridges should still carry domain facts.

### Track B — LoRA training (focus)

1. For math/story: diversify prompts (Quiz/Held-out/Check already exist — add numeric variants and paraphrase targets); reduce exact-string memorize pressure; grade with normalized answers.
2. Freeze Gen2→Gen3 checklist: only promote recipes that beat Gen1 on a sealed 10-prompt set per subject.
3. Always train+eval with separator token `1`.
4. Per-level early stop on held-out expect, not train loss alone.
5. Keep file size ~1 MB rank-8 class unless cart-rank sweep says otherwise.

### Track C — Agent features

- Subject router: pick cartridge by intent; don’t stack all LoRAs.
- Never use story/math cartridges as LFVM tool routers.

---

## 5. Pass criteria

1. Gen1 regression: previously green subjects stay ≥ 9/10 expect on sealed set.
2. math_L1–L9 and story_L1–L9: **expect ≥ 7/10** on sealed paraphrases (not only memorize).
3. Gen3 (when trained): sample of 10 cartridges mean expect ≥ Gen1 mean on same protocol.
4. Document separator vs probe scores separately.

---

## 6. Evidence

- `G:\EvelynSmoke\ALL_LORA_TEST_RESULTS.md` (large; start at summary tables)
- `G:\EvelynSmoke\models\CARTRIDGE_TESTS.jsonl`, `GEN1_*.jsonl`, `GEN2_*.jsonl`
- `Evelyn_2026-11-22/tools/train_many_loras.py`, `probe_cartridges.mjs`, `test_gen1_cartridges.mjs`
