# Design spec — Evelyn agent (feature / harness process)

**Audience:** LLM planning upgrades to the **agent feature process** so weight + LoRA + harness pass the latest rounds.  
**Date of evidence:** 2026-11-25 → 2026-11-26  
**Code root:** `E:\AtlantisHyperEngine\Evelyn_2026-11-22\`

---

## 1. What this is

Evelyn is a **plain ES5 / Node JS agent stack** (zero npm deps for the core path) that:

- Loads packed ternary models (`.roy3`) and LoRA cartridges (`.tlora`)
- Routes tools through **MCP ISA** (`js/evelyn_mcp_isa.js`)
- Hosts coding / knowledge loops (Inkling, MemT, hole coder, cascade, lock ring)
- Is being wired as a **conversational driver for LlmFreeVideoMaker (LFVM)** via `tools/lfvm_driver.mjs`

It is **not** the weight file. The agent must stay correct even when the base model is weak: it owns tool choice, refusals, separator protocol, JS bans, and repair loops.

---

## 2. Surface map (files that matter for upgrades)

| Layer | Files | Job |
|---|---|---|
| Core runtime | `js/evelyn_core.js`, `js/evelyn_roy3.js`, `js/evelyn_turbo.js`, `js/evelyn_llm.js` | Load/generate, loops, KV |
| Cartridges | `js/evelyn_cartridges.js` | Attach `.tlora`, CRC match to base |
| Tools / MCP | `js/evelyn_mcp_isa.js`, `js/evelyn_codemode_mcp.js` | Opcode compile, tool schema |
| LFVM driver | `tools/lfvm_driver.mjs`, `tools/build_lfvm_lora_pairs.mjs`, `tools/probe_lfvm_loras.mjs` | Chat → TOOL lines → LFVM API |
| Agents | `js/evelyn_inkling_agent.js`, `js/evelyn_inkling_codeloop.js`, `js/evelyn_cascade.js`, `js/evelyn_memt_loop.js` | Grounded Q&A, code loops |
| Infra | `js/evelyn_infer_engine.js`, `js/evelyn_ai_gateway.js`, `js/evelyn_token_governor.js` | Batching, gateway, budgets |
| Train helpers | `tools/train_roy3.py`, `tools/train_many_loras.py`, `tools/bitdistill_convert.py` | Weight / LoRA factories |

LFVM product (must not be casually edited by agent upgrades): `E:\AtlantisHyperEngine\LlmFreeVideoMaker_2026-11-21\`.

---

## 3. Latest test rounds

### 3.1 Gate1 node suite — **PASS** (2026-11-25)

Launcher: `models/_run_gate1_node.mjs` / Frida spawn; log `models/_gate1_results.txt`.

| Suite | Result |
|---|---|
| `evelyn_audit_fixes_tests.js` | 18/18 PASS |
| `evelyn_vnext_verify.js` | 11/11 PASS |
| `evelyn_memt_tests.js` | 9/9 PASS |
| `evelyn_mdl_tests.js` | 31/31 PASS |
| `evelyn_fast_tests.js` | 33/33 PASS |
| `evelyn_upgrade_tests.js` | 16/16 PASS |
| `evelyn_inkling_tests.js` | 70 PASS (suite header) |

**Implication for planners:** agent *unit* correctness for KV loops, MemT, MDL, Inkling grounding, visual craft verifiers is currently green. Do not “fix” those by rewriting them unless a new regression appears. Focus upgrades on **LFVM driver + LoRA attach + generation harness**.

### 3.2 LFVM LoRA probe — **FAIL** (harness metrics)

Source: `G:\EvelynSmoke\lfvm_loras\PROBE_METRICS.json`

| Cartridge | ok/total | rate | Gate |
|---|---:|---:|---|
| `lfvm_router` | 11/40 | **0.275** | need ≥ 0.85 |
| `showkit_lexicon` | 11/16 | 0.6875 | soft ≥ ~0.80 for E2E |
| `kind_router` | 9/36 | **0.25** | need ≥ 0.75 |
| `gate_repair` | 12/12 | **1.0** | keep |

Aggregate probe: `pass: 22`, `fail: 2` with failures exactly on router and kind thresholds.

### 3.3 LFVM E2E driver tests

`js/test/evelyn_lfvm_driver_tests.js` — 20 scripted chats (made kinds → make/plan; partial kinds → REFUSE; no JS/HTML).

**Status:** can run only when all four `.tlora` exist under `G:\EvelynSmoke\lfvm_loras\out\`. Even with files present, **probe accuracy below thresholds means E2E cannot honestly pass** until router/kind improve or the driver hardens around them.

### 3.4 4-task coding benches (agent + backends)

Dirs under `results/bench_4task_coding_*` (2026-11-24/25 remediation). Evelyn-solo IR logs exist; treat as **separate coding quality lane**, not as Gate1. Plans that touch hole-coder / IR / cascade should re-run those benches after changes.

---

## 4. Intended conversational LFVM loop (feature contract)

1. User chat → attach `lfvm_router` (always) → emit `TOOL <opcode>` or `REFUSE partial:<kind>`.
2. Before `make_video`, attach `showkit_lexicon` → rewrite messy English into planner words.
3. Attach `kind_router` when choosing route; refuse `partial` kinds from `showkit/kinds.js`.
4. On gate failure, attach `gate_repair` → `text=` rewrite or one `edit_spec` → re-gate.
5. **Hard ban:** if model emits `` ```html ``, `THREE.`, `buildScene`, fail the turn and force `make_video` with lexicon text (never freeform JS as the product).

Base weight for this role: `G:\EvelynSmoke\models\evelyn_80m_looped.roy3` (~69 MB), **not** the 300 MB / Qwen scene-coder jobs.

---

## 5. Known agent-side failure modes

1. **Over-trusting LoRA freeform text** — probe shows router invents near-miss tools (`TOOL setryric-video`, `TOOL get_spec` instead of `make_video`).
2. **Missing separator token protocol** — cartridge training used token `1` between prompt and answer; some probes omit it → false zeros. Agent must use the same think separator the cartridges were trained with.
3. **JS temptation** — Three.js-trained bases try to write scenes; driver must own the ban, not hope the LoRA always wins.
4. **CRC / base mismatch** — `.tlora` for looped base must refuse 1pass and 300 MB bases; `smoke.tlora` was rejected for shape on both 80M models.
5. **Partial-kind honesty** — kind_router confuses `partial:*` with `kind:sketch` / other made kinds; agent must validate against `kinds.js` allowlist before calling LFVM.

---

## 6. Upgrade tracks (what to ask an LLM to plan)

### Track A — Agent feature process (this file’s focus)

- Strengthen `lfvm_driver.mjs`: deterministic opcode parser + allowlist; reject near-miss tool names; force REFUSE for partial kinds from a static table (model suggestion advisory only).
- Always inject separator token `1` for cartridge inference.
- Hot-swap LoRA order: router → lexicon → kind → (on fail) gate_repair.
- Add metrics exporter that writes the same shape as `PROBE_METRICS.json` after every E2E run.
- Keep LFVM `lib/` / `bin/` / `mcp/` hash unchanged (existing test).

### Track B — LoRA training (see LFVM SPEC_*.md)

- Rebuild pairs with verified LFVM `plan`/`make`/`gate` labels; increase contrastive negatives for near-miss tools and partial kinds.

### Track C — Base training (see 80M / 300MB specs)

- Do **not** retrain the agent’s LFVM driver base on `threejs_pairs` as the main mix; that fights the tool protocol.

---

## 7. Pass criteria (“agent feature process done”)

1. Gate1 suite still green.
2. `PROBE_METRICS.json`: router ≥ 0.85, kind ≥ 0.75, lexicon ≥ 0.80, gate_repair ≥ 0.95.
3. `evelyn_lfvm_driver_tests.js`: ≥ 70% of **made** chats gate or single-repair-then-gate; **100%** of partial chats REFUSE; **0** JS/HTML tool args; LFVM code hash unchanged.
4. Wrong-base CRC attach still refused.

---

## 8. Out of scope

- Expanding showkit `partial` kinds to `made` pipelines.
- Game Maker MCP (still unwired).
- Restarting cancelled Qwen solely to help the agent.
- Committing multi‑GB weights into the Atlantis git repo.
