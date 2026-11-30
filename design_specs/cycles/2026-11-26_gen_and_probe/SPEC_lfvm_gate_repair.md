# Design spec — LoRA `gate_repair`

**Audience:** LLM planning how to **keep** this LoRA green while upgrading siblings / agent loop.  
**Generated:** 2026-11-25.  
**Artifact:** `G:\EvelynSmoke\lfvm_loras\out\gate_repair.tlora`  
**Base:** `evelyn_80m_looped.roy3`  
**Data:** `G:\EvelynSmoke\lfvm_loras\gate_repair\{train,tests}.jsonl`

---

## 1. Job

Given prior request + IGNORED / gate failure text → emit:

- `text=<rewritten request>` or
- a single `edit_spec` search/replace pair

Attach **only on failure turns** after `gate_spec` fails.

---

## 2. Latest tests — **PASS**

`PROBE_METRICS.json`:

| Metric | Value | Gate |
|---|---:|---|
| ok/total | **12/12** | |
| rate | **1.0** | keep ≥ 0.95 |

Examples are exact `text=…` rewrites matching expect (Coach/Tsubaki/Gideon/Reina/… rows).

---

## 3. Risks when upgrading others

1. Retraining all four LoRAs together might regress gate_repair — pin this cartridge or regression-test it every train.
2. Agent might call gate_repair on success turns (waste / drift).
3. If lexicon/router change IGNORED formats, repair pairs become stale — rebuild from real gate blobs.

---

## 4. Upgrade tracks

### Track A — Base training

- N/A unless base CRC changes (then retrain all LFVM LoRAs).

### Track B — LoRA training

1. When expanding data, keep a sealed 12+ row regression that must stay 12/12.
2. Add rows where repair must emit `edit_spec` (currently probe samples are mostly `text=`).
3. Verify second `gate_spec` improves after repair on real LFVM (build script rule from original plan).

### Track C — Agent features

- Invoke only after failure; max 1–2 repair attempts then surface UNDERSTOOD/IGNORED to the user.
- Don’t let repair invent new kinds or tools.

---

## 5. Pass criteria

1. Probe ≥ 0.95 (prefer 1.0 on current sealed size).
2. On canned LFVM failures: ≥ 70% second-gate pass or reduced error count.
3. No regression in router/kind gates caused by joint training (report deltas).

---

## 6. Related

- Weak siblings: `SPEC_lfvm_router.md`, `SPEC_lfvm_kind_router.md`
- Agent loop: `SPEC_evelyn_agent.md`
