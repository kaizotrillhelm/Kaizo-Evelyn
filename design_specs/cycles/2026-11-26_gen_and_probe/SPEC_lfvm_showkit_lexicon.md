# Design spec — LoRA `showkit_lexicon`

**Audience:** LLM planning **LoRA training** upgrades for showkit word cleanup.  
**Generated:** 2026-11-25.  
**Artifact:** `G:\EvelynSmoke\lfvm_loras\out\showkit_lexicon.tlora`  
**Base:** `evelyn_80m_looped.roy3`  
**Data:** `G:\EvelynSmoke\lfvm_loras\showkit_lexicon\{train,tests}.jsonl`

---

## 1. Job

Rewrite messy English into **planner-friendly** showkit words (places, weather, looks, cast, props) so LFVM `plan_video` / `make_video` UNDERSTANDS more and IGNORES less.

Attach **before** `make_video` (after router decides to make/plan).

---

## 2. Latest tests — **BORDERLINE**

`PROBE_METRICS.json`:

| Metric | Value | Soft gate |
|---|---:|---|
| ok/total | **11/16** | |
| rate | **0.6875** | aim **≥ 0.80** for E2E comfort |

### Examples

| expect (truncated) | got | hit |
|---|---|---|
| Crystulysses… park… beach… dusk | drops beach, keeps park/dusk | true (fuzzy) |
| Airi waving… street… field, anime | wrong places (“Street in a rain…”) | false |
| breaking news… Cel-shaded | truncated / mangled | false |
| punk band… garage… rooftop… snow | kitchen instead of garage | true (loose match) |

Matching appears **substring / fuzzy** — planner quality may still be weak even when `hit: true`.

---

## 3. Failure modes

1. Drops cast names / swaps places.
2. Fuzzy hit metric overstates usefulness for real `plan()` ignored-word counts.
3. News / partial-kind phrasings leak into lexicon outputs.

---

## 4. Upgrade tracks

### Track A — Base training

- Small showkit lexicon wordlist exposure in English mix helps; keep tiny.

### Track B — LoRA training (focus)

1. Grade with **real LFVM `plan()`**: count ignored tokens / expected place+char hits vs raw prompt (as in original build plan).
2. Prefer exact place ids / cast names from showkit index over prose synonyms the planner doesn’t score.
3. Add rows that preserve character names (Airi, Crystulysses, …) under paraphrase.
4. Exclude partial-kind tutorial/news prompts from lexicon targets (those belong to REFUSE).

### Track C — Agent features

- Compare plan(raw) vs plan(lexicon); if lexicon worsens ignored count, fall back to raw.
- Log UNDERSTOOD/IGNORED for the user.

---

## 5. Pass criteria

1. Probe rate ≥ 0.80 on sealed set **or** LFVM plan-hit rate improvement ≥ +20% abs vs raw on 20 seeds.
2. Cast name preservation ≥ 90% when present in input.
3. No `THREE.` / HTML in outputs.

---

## 6. Related

- Showkit kinds / places live under Caldera `viewer/bud/parts/showkit/`
- Build: `Evelyn_2026-11-22/tools/build_lfvm_lora_pairs.mjs`
