# Design spec — LoRA `kind_router`

**Audience:** LLM planning **LoRA training** + **agent allowlist** upgrades.  
**Generated:** 2026-11-25.  
**Artifact:** `G:\EvelynSmoke\lfvm_loras\out\kind_router.tlora`  
**Base:** `evelyn_80m_looped.roy3`  
**Data:** `G:\EvelynSmoke\lfvm_loras\kind_router\{train,tests}.jsonl`

---

## 1. Job

Map an ask → exactly one of:

- `kind:<id>` for **made** showkit routes (sketch, music-video, animation-short, …)
- `partial:<id>` for catalogue entries that are cards-only / not fully wired (tutorial, news-package, short-vertical, cooking, …)

Source of truth: `CalderaWorld_2026-10-24/viewer/bud/parts/showkit/kinds.js` (and LFVM routing).

---

## 2. Latest tests — **FAIL**

`PROBE_METRICS.json`:

| Metric | Value | Gate |
|---|---:|---|
| ok/total | **9/36** | |
| rate | **0.25** | need **≥ 0.75** |

### Failure examples

| expect | got |
|---|---|
| `kind:sketch` | `partial:cooking` |
| `kind:music-video` | `kind:sketch` |
| `partial:short-vertical` | `partial:short-vlaip` (typo / invent) |
| `partial:tutorial` | `kind:sketch` |
| `partial:news-package` | `partial:documentary` |
| `kind:animation-short` | `kind:sketch` |

Default bias toward **`kind:sketch`** and wrong partial labels.

---

## 3. Failure modes

1. Collapse to sketch for many made kinds.
2. Invented partial ids (`short-vlaip`).
3. Made vs partial confusion (dangerous: would try to film tutorials).
4. Train set (~134 KB) may lack balanced kind coverage.

---

## 4. Upgrade tracks

### Track A — Base training

- Unlikely to fix alone; closed-vocab LoRA problem.

### Track B — LoRA training (focus)

1. Build labels **only** from `kinds.js` enum (made vs partial flags).
2. Balanced sampling per kind; heavy penalties / oversample rare made kinds (music-video, animation-short).
3. Ban inventing ids: training targets must be exact enum strings.
4. Confusion-matrix driven retrain until sketch isn’t the sink class.
5. Consider rank 16 if r8 underfits enum.

### Track C — Agent features (critical safety)

- **Validate** model output against kinds allowlist; if invalid → heuristic keyword router or ask user.
- If `partial:*`, force `REFUSE` path — never `make_video`.
- Do not trust kind_router alone for safety.

---

## 5. Pass criteria

1. Probe rate ≥ **0.75**.
2. 0 invented kind ids on sealed set.
3. Made↔partial confusion ≤ 10% of sealed rows.
4. E2E: all partial chats in `evelyn_lfvm_driver_tests.js` REFUSE.

---

## 6. Related

- `SPEC_lfvm_router.md` (tool vs refuse)
- LFVM tests: `LlmFreeVideoMaker_2026-11-21/tests/test_creator.mjs` (must stay green; don’t edit LFVM core for LoRA work)
