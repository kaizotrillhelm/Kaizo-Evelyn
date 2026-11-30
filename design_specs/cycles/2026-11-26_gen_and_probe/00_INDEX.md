# Cycle 1 — 2026-11-25/26 generation + probe round

**Cycle folder:** `design_specs/cycles/2026-11-26_gen_and_probe/`  
**Register:** [`../../CYCLES.md`](../../CYCLES.md) · **House rules:** [`../../README.md`](../../README.md)

Frozen snapshot of evidence from this testing round. Later rounds get their **own** folders under `cycles/` (appended at the bottom of `CYCLES.md`) — do not overwrite this one.

Hand these files to an LLM (one at a time, or INDEX + one model) to plan upgrades to **base training**, **LoRA training**, and **agent feature wiring** so each artifact passes **this cycle’s** failing tests.

## How to use with an LLM

Paste the prompt prefix from [`../../README.md`](../../README.md), then attach **one** `SPEC_*.md` from **this** cycle only.

## Specs in this folder

| File | What it covers | Latest gate status (high level) |
|---|---|---|
| `SPEC_evelyn_agent.md` | JS agent stack, MCP ISA, LFVM driver, Gate1 unit suite | Gate1 node suite **PASS**; LFVM E2E **blocked** by LoRA accuracy |
| `SPEC_evelyn_80m_bases.md` | `evelyn_80m_1pass` / `evelyn_80m_looped` (~69 MB `.roy3`) | Engine/parity **PASS**; freeform gen **weak** (repetition) |
| `SPEC_evelyn_300mb_loops2.md` | `evelyn_300mb_loops2.roy3` (~252–305 MB, 2-loop) | Local eval: **garbled** continuations |
| `SPEC_smol135_bitdistill_2b.md` | SmolLM-135 BitDistill 2B student `.pt` | Generation **collapsed**; hub probe env issues |
| `SPEC_qwen08_bitdistill.md` | Qwen3.5-0.8B text-only BitDistill (cancelled mid-run) | Incomplete (~211M/2B tokens); no usable local artifact |
| `SPEC_html_page_loras.md` | `html_page_1pass` / `html_page_looped` `.tlora` | Separator expect strong on HTML close tags; weak page memorization |
| `SPEC_subject_cartridges_gen1_gen2.md` | Gen1/Gen2 domain `.tlora` (art, math, story, …) | Gen1 separator often 10/10; math/story weak; Gen2 sample degraded |
| `SPEC_lfvm_router.md` | LFVM tool-router LoRA | **27.5%** (need ≥85%) |
| `SPEC_lfvm_showkit_lexicon.md` | Showkit word cleanup LoRA | **68.75%** (usable but short of E2E bar) |
| `SPEC_lfvm_kind_router.md` | Kind / partial-kind LoRA | **25%** (need ≥75%) |
| `SPEC_lfvm_gate_repair.md` | Gate rewrite LoRA | **100%** on held-out probe; keep while fixing others |
| `SPEC_cart_rank_loras.md` | Rank sweep coding/html/json/qa/threejs/writing on 80M looped | Base r0 fail; r8–r64 often match on short probes; writing ranks incomplete |

## Canonical paths

- Weights / evals: `G:\EvelynSmoke\models\`
- LFVM LoRAs: `G:\EvelynSmoke\lfvm_loras\` (+ `out\*.tlora`)
- Rank LoRAs: `G:\EvelynSmoke\models\cart_ranks\80m_looped\`
- Code / tests: `E:\AtlantisHyperEngine\Evelyn_2026-11-22\`
- LFVM product: `E:\AtlantisHyperEngine\LlmFreeVideoMaker_2026-11-21\`
- Three.js SFT mix (required for new Evelyn/Qwen student jobs): `G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl`

## Standing constraints (do not violate in upgrade plans)

- Three.js CCORE mix required on every new BitDistill / ROY3 / `.tlora` student job unless the report names it LEFT.
- Qwen 0.8 stays text-only / vision dropped unless owner asks.
- Do not restart an already-running SmolLM BitDistill solely for the mix rule.
- Store / viewer / Plant It are N/A for these weight jobs unless a plan explicitly ports an Evelyn feature into those buds.
- E: disk is near full — large dumps stay on `G:\EvelynSmoke` / `G:\EvelynModels`.

## Suggested planning order

1. Agent + LFVM router/kind (unblocks conversational video driver).
2. 80M base quality (stops repetition that LoRAs cannot fully mask).
3. Cart-rank / subject LoRAs (specialists on a healthy base).
4. 300 MB + Smol + Qwen (retrain / finish with director + English mix, not Three.js-only).
