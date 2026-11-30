# Design spec — Cart-rank LoRA sweep (coding / threejs / html / writing / qa / json)

**Audience:** LLM planning **LoRA rank / data** upgrades on the 80M looped base.  
**Generated:** 2026-11-26 ~05:16–05:26 local.  
**Dir:** `G:\EvelynSmoke\models\cart_ranks\80m_looped\`  
**Eval:** `G:\EvelynSmoke\models\CART_RANK_EVAL.jsonl` (61 rows)  
**Suite data:** `G:\EvelynSmoke\cartridges_suite\` (+ `pod_upload\cart_ranks_bundle\`)

---

## 1. What was generated

Per-category `.tlora` at multiple ranks (typically r8 / r16 / r32 / r64), e.g.:

- `coding_r8.tlora` … `coding_r64.tlora`
- `threejs_r8` … `threejs_r64`
- `html_r8` … `html_r64`
- `json_r8` … `json_r64`
- `qa_r8` … `qa_r64`
- `writing_r16`, `writing_r32` (writing set looks **incomplete** vs others — no r8/r64 in the timed dump)

Train jsonl sizes are small (coding ~6 KB, threejs ~8 KB, html ~2.6 KB, …) — specialist micro-cartridges, not full Gen1 subject packs.

Manifest shape: `G:\EvelynSmoke\cartridges_suite\manifest.json`.

---

## 2. Latest tests (`CART_RANK_EVAL.jsonl`)

Protocol: short continuation probes; `matched` flag; also logs `rep3`, `attachError`, `printable`.

### 2.1 Base without LoRA (rank 0) — **FAIL**

`80m_looped` r0: coding/html/json/math/question/threejs/writing → **matched 0**.  
Example: `def fib(n):` → `" The structure of the structure of the structure"`.

`300mb` r0: all cats **matched 0** (and 300 MB is out of CRC for these LoRAs).

### 2.2 With LoRAs on `80m_looped` — **mostly MATCH on short probes**

| cat | ranks seen | matched |
|---|---|---|
| coding | r8,r16,r32,r64 | **2/2** each |
| threejs | r8–r64 | **2/2** each |
| html | r8–r64 | **1/1** each |
| json | r8–r64 | **1/1** each |
| question (qa) | r8–r64 | **2/2** each |
| math | r8–r64 | **1/1** each |
| writing | r16 (and partial) | **2/2** on logged r16 |

One attach error row: `80m_looped|None|r32` matched 0 attachErr 1 (bad/missing cat labeling).

**Caveat:** `matched` on tiny prompts can be keyword/substring success — not proof of HumanEval-quality coding. Still useful as a rank smoke.

---

## 3. Failure modes / gaps

1. Base quality still poor; LoRA masks only short probes.
2. Writing rank grid incomplete.
3. Tiny train jsonl → risk of memorize-only (like Gen1 math/story pattern).
4. No sealed long-form coding bench wired into `CART_RANK_EVAL` yet.
5. 300 MB cannot use these adapters without rebuild.

---

## 4. Upgrade tracks

### Track A — Base training

- Improve 80M anti-repetition so r0 isn’t pure failure; LoRAs then specialize rather than resuscitate.

### Track B — LoRA training (focus)

1. Finish writing r8/r64 symmetry.
2. Add held-out long prompts (20–40 lines) with parse/run checks for coding/threejs.
3. Prefer **smallest rank that matches** (r8 already green on many cats) to save RAM when stacking.
4. Version CRC whenever looped base is retrained.
5. Deduplicate vs Gen1 `js3d_*` / HTML cartridges — one specialist family per intent.

### Track C — Agent features

- Intent → attach one cart-rank LoRA (don’t stack coding+threejs+html).
- Log `matched`/`rep3` from the same eval schema after each train.

---

## 5. Pass criteria

1. r0 documented; r8 coding+threejs+html+qa match ≥ current rates on short probes.
2. New long-form coding/threejs subset: ≥ 50% parseable stubs (define checker in plan).
3. writing ranks complete and match ≥ 1/1 on product/story short probes.
4. Zero unexpected attachError on CRC-correct base.

---

## 6. Related

- `SPEC_evelyn_80m_bases.md`
- `SPEC_subject_cartridges_gen1_gen2.md`
- `SPEC_html_page_loras.md`
- Train: `Evelyn_2026-11-22/tools/train_many_loras.py`
