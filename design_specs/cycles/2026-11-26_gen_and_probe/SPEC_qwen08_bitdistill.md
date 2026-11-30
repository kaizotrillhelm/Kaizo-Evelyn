# Design spec — Qwen 0.8 BitDistill (text-only) — incomplete run

**Audience:** LLM planning how to **finish or redo** this student correctly.  
**Started:** 2026-11-25 Secure H100 pod `evelyn-factory` (`2shq0ql4kjzdq6`).  
**Status:** **Cancelled** (too slow vs ~6 hr recipe; ~19 hr ETA at ~29k tok/s). Checkpoint left on volume (~211 M / 2 B tokens). **No finished local shippable student** as of 2026-11-26 morning.

---

## 1. Intended product

`vllm-project/Qwen3.5-0.8B-text-only` student via BitDistill:

- Vision **dropped**
- Recipe target: loops=1, no DeepLoop, batch 8×1024, BitNet + SubLN + 8K prune, ~2B tokens, ~6 hr on H100
- **Required data:** `threejs_pairs.jsonl` (CCORE Three.js scenes + GLB text pairs)

Plan: `G:\EvelynSmoke\qwen08_prework\PLAN_300MB_EVELYN_AND_QWEN.md`  
Prework: `G:\EvelynSmoke\qwen08_prework\` (`STATUS.json`, `remote_train.sh`, `sft/threejs_pairs.jsonl`)

---

## 2. Latest “tests”

No full local gen suite (job cancelled). Operational findings:

| Check | Result |
|---|---|
| Community H100 stock | Empty → Secure $4.39/hr fallback |
| Kernel install | causal-conv1d + fla installed; train restarted |
| Throughput | ~29–30k tok/s → **not** on 6–8 hr track |
| Owner cancel gate | If not clearly faster within 1 hr of 20:48 local → stop train + stop pod, **keep volume** |
| Outcome | Stopped; ckpt on volume `t8ebqvf6bs` / related volumes in STATUS |

---

## 3. Upgrade tracks

### Track A — Training process

1. Before relaunch: confirm Community vs Secure price; quote hours from a 5‑minute tok/s probe.
2. Keep vision dropped; keep Three.js mix as `--data`.
3. Optionally shrink token budget or raise batch/ctx efficiency to hit cost box; document new ETA.
4. Resume from ~211 M checkpoint **only if** sample health at that step is sane; else fresh.
5. Do not disturb other pods’ volumes; stop idle H100s after.

### Track B — LoRA training

- N/A until a finished student exists.
- After finish: optional LFVM/director LoRAs — but Qwen is **overkill** as LFVM driver (prefer 80M).

### Track C — Agent features

- Wire as optional **coding / Three.js repair** backend behind Evelyn gateway (thinking off for coding schedules already tested green in Gate1).
- Do not make it the default LFVM chat model.

---

## 4. Pass criteria (when a run is “done”)

1. Student checkpoint + export on `G:\EvelynSmoke` or `G:\EvelynModels`.
2. Same multi-cat gen suite as Smol/Evelyn: readable coding + threejs + QA; no collapse.
3. Three.js mix present in train command line / STATUS.
4. Cost report: GPU $/hr × hours, tok/s, whether Community or Secure.

---

## 5. Standing constraints

- Text-only / vision dropped unless owner asks otherwise.
- Three.js mix required (Cursor rule `evelyn-threejs-mix`).
- Do not restart an **already-running** SmolLM BitDistill solely for that mix rule (Smol already finished).
