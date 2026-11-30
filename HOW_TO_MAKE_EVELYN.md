# How To Make Evelyn

Interactive twin: open [`js/how_to_make_evelyn.html`](js/how_to_make_evelyn.html) from a file (no server). This handbook is the same material as plain Markdown.

Evelyn’s design philosophy: **plain ES5 JavaScript, zero external dependencies, runs from `file://` on discarded hardware, and scales up to GPUs when available.**

---

## PART 1 — 12-Week Inference Infrastructure Lesson Plan

### Core Study Loop (every week)

Never just read — always **Calculate → Measure → Explain the Gap**:

1. Calculate on paper what VRAM, latency, and tokens/sec should be.
2. Measure on real code (`evelyn_cpu_probe.js`, `evelyn_infer_engine.js`, or a rented GPU).
3. Explain the gap (memory stall, fragmentation, CPU overhead, or cache miss).

### Interactive Mini-Tutorial: Four Core Equations

#### Lesson 1 — Memory Hierarchy & The Roofline (Stages 1, 2, 8)

Every processor has two ceilings: Peak Compute (FLOPs/s) and Memory Bandwidth (Bytes/s). Their ratio is the **Ridge Point**:

\[
\text{Ridge Point} = \frac{\text{Peak FLOPs/s}}{\text{Peak Bytes/s}}
\]

Examples: H100 FP16 ≈ 295 FLOPs/byte; RTX 4090/3090 FP16 ≈ 330; old DDR3 laptop ≈ 2.

Arithmetic Intensity \(\text{AI} = \text{FLOPs} / \text{Bytes}\). If AI &lt; ridge → **memory-bandwidth bound** (shrink bytes or raise batch B). If AI &gt; ridge → **compute bound** (faster kernels / SIMD).

#### Lesson 2 — Prefill vs Decode & Why Batching Works (Stage 3)

Linear layer \(X(B\times K)\cdot W(K\times N)\): FLOPs ≈ \(2BKN\), Bytes ≈ \(b_w KN\), so \(\text{AI} = 2B / b_w\).

- Prefill (\(B\) = prompt length): high AI → compute-bound (TTFT).
- Decode (\(B\) = 1): low AI → memory-bound (ITL). Batching \(B=64\) reuses loaded weights ~64×.

#### Lesson 3 — KV Cache Math (Stages 3 & 5)

\[
\text{KV bytes/token} = 2 \times L \times H_{\text{kv}} \times d_{\text{head}} \times b_{\text{kv}}
\]

Drill with `EvelynInferEngine.kvAndRooflineMath(...)` or the HTML lab:

| Model | Result |
| --- | --- |
| Evelyn ROY3 (L=4, Hkv=1, d=16, INT8) | **128 bytes/token** (1024 tok ≈ 128 KB) |
| Qwen3 8B (L=36, Hkv=8, d=128, BF16) | **147.5 KiB/token** (32k ≈ 4.6 GB/user) |
| Same with FP8 KV | ~half VRAM → ~2× concurrency |

#### Lesson 4 — FinOps & Why Embeddings Are Cheap (Stage 10)

\[
\text{Cost per 1M tokens} = \frac{\text{GPU \$/hour}}{\text{tok/s} \times 3600} \times 10^6
\]

Example: $2/hr at 1000 tok/s → **$0.56 / 1M tokens**. Continuous batching + FP8 + prefix cache that doubles throughput → ~$0.28 / 1M.

For **single-pass embeddings** (`Roy3Model.embed` / Qwen3-Embedding `[EOS]` without LM head) and **long agentic prefills**, the workload is **compute-bound, not memory-bound** (`prefillAndEmbeddingMath`, `compareEmbeddingGpus` in `js/evelyn_infer_engine.js`):
- Sustained Tensor Core matmuls dominate (~85–94% of wall time), so batching beyond `B = 4` barely lifts `tok/s` while multiplying user latency linearly.
- Optimize **sustained `FLOPS/$`**, not HBM bandwidth or paper specs: H100 SXM5 power-throttles from 989 to ~750 TFLOPS (~375 TFLOPS/$ at $2/hr), whereas RTX 4090 sustains ~165 TFLOPS at ~$0.37/hr (~445 TFLOPS/$) — ~36% cheaper (< $0.01 / 1M tokens, ~1B tokens/day for < $9).

### Hands-On Schedule

| Week | Stages | Focus | Lab in Evelyn |
| --- | --- | --- | --- |
| 1 | 1 & 3 | Hierarchy, prefill/decode, roofline, KV | `js/bench_cpu_probe.html`; `kvAndRooflineMath` on HF configs |
| 2 | 4 | Continuous batching, PagedAttention, constrained decode | `PagedKVManager` + `ContinuousChunkedScheduler`; `evelyn_syntax_reasoner.js` (XGrammar, CodeShield) |
| 3 | 5 | Prefix cache, chunked prefill, KV quant, 3-tier offload | `PrefixKVTree` in `evelyn_roy3.js`; chunked prefill stepper |
| 4 | 6 | INT8/FP8/ternary/BITCOS Pareto | `bench_turbo.html`; `evelyn_potato.js` `compare()` |
| 5 | 7 | Speculative decode, MTP, parallelism | `evelyn_speculate.js`; BLT tools in `evelyn_socratic.js` |
| 6 | 2 & 8 | Kernels, fusion, InfraRSI | `evelyn_kernel_tune.js`; `evelyn_infra_rsi.js` |
| 7 | 9 & 10 | Disagg P/D, MFU, $/1M, KEDA | `modelDisaggregatedPD`; FinOps tracker |
| 8 | 11 & 12 | Gateway, semantic cache, SLOs, chaos, edge | `EvelynAiGateway` in front of llama-server + Roy3 fallback |

---

## PART 2 — Code Added to Evelyn (Inference Infra)

### Gap audit

**Already present:** CPU probe, memory budget, GQA/SIMD/ternary/BITCOS (`evelyn_turbo.js`, `evelyn_roy3.js`), speculative drafting, constrained decoding (`evelyn_syntax_reasoner.js`), `PrefixKVTree`, kernel tune + InfraRSI.

**Added:**

1. [`js/evelyn_infer_engine.js`](js/evelyn_infer_engine.js) — `kvAndRooflineMath`, `PagedKVManager` (CoW + Hot→Warm LZW→Cold; logical IDs ≠ hot slots), `ContinuousChunkedScheduler`, `modelDisaggregatedPD`.
2. [`js/evelyn_ai_gateway.js`](js/evelyn_ai_gateway.js) — `SloAndFinOpsTracker`, `SemanticSimHashCache` (via `EvelynLockRing.simhash128`), `PrefixAwareGateway` (rate limit, prefix-sticky routing, fallback, chaos).
3. [`js/evelyn_rsi_looper.js`](js/evelyn_rsi_looper.js) — Autonomous Multi-Generation Recursive Self-Improvement (`SelfWrite` & `rse_looper`), Banach Fixed-Point Contraction Alignment (`LOOPX` `scaleMode = 2` & `setInferenceLoops`), `TLRA` v2 `loopControl` cartridges, plus `inkblot` (`Ex0bit/Inkblot-2-mini`) backend profile in `evelyn_registry.js`.
4. [`js/test/test_infer_gateway.js`](js/test/test_infer_gateway.js) & [`js/test/evelyn_rsi_looper_tests.js`](js/test/evelyn_rsi_looper_tests.js) — registered in `tests/run_all.js`.

```js
var IE = require("./js/evelyn_infer_engine.js");
var m = IE.kvAndRooflineMath(
  { paramsB: 8, layers: 32, kvHeads: 8, headDim: 128, weightBytes: 2, kvBytes: 2, seqLen: 8192, batchSize: 1 },
  { vramGB: 24, bandwidthGBs: 1000, peakTflops: 330, overheadGB: 2 }
);
// m.kvKiBPerTok === 128, m.maxConcurrentUsers === 6, m.bottleneck === "memory_bandwidth_bound"
```

```powershell
node js\test\test_infer_gateway.js
```

---

## PART 3 — Complete Guide to Literally Everything in Evelyn

Think of Evelyn as **seven concentric layers**, plus the Caldarium playground and the C / BASIC editions.

### Layer 1 — Core offline engine & front doors

| Path | Role |
| --- | --- |
| `js/evelyn_core.js` | LZCodec, LibraryStore, Tiny2Model, ProfileManager, CodeSandbox, AdventureEngine, SwarmTutor, AudioDriver, EvelynNet |
| `js/index.html` | 5-tab reference workbench |
| `js/play_studio.html` | Zero-jargon Pocket Studio |
| `js/evelyn_cli.js` | Terminal REPL |
| `js/evelyn_proto.js` | JS/C/BASIC conformance driver |
| `js/evelyn_browser_store.js` | IndexedDB vault |

### Layer 2 — Tiny nets, streaming, memory, CPU speedups

| Path | Role |
| --- | --- |
| `js/evelyn_roy3.js` | Roy3Model, RoPE, heads, BITCOS, **PrefixKVTree**, MoE flag |
| `js/evelyn_train.js` / `evelyn_continual_train.js` | Exact BP + continual (Replay / EWC-Lite / QAT-Lite) |
| `js/evelyn_stream.js` | Layer streaming, OffsetShelfStore, DeepLoop/SMELT/TaH2/RLT |
| `js/evelyn_memory_budget.js` | Byte-budget ledger + pressure |
| `js/evelyn_turbo.js` / `evelyn_potato.js` | SIMD / GQA / ternary hooks; Int8 potato path |
| `js/evelyn_subword.js` / `evelyn_speculate.js` / `evelyn_memt_loop.js` | BPE; speculative draft; MemT |
| `js/evelyn_socratic.js` | BltEntropyPatcher, SocraticTutorLoop, UniversalStateBus |

### Layer 3 — Zero-RAM storage, cartridges, skills, fusion

| Path | Role |
| --- | --- |
| `js/evelyn_lock_ring.js` | `.eshf`, simhash128, ContextLock, ring buffer |
| `js/evelyn_learned_index.js` | Piecewise-linear learned index |
| `js/evelyn_manual_forge.js` | Multi-manual fuse + 2-hop retrieval |
| `js/evelyn_cartridges.js` / `evelyn_skills.js` / `evelyn_pack_hub.js` | Cartridges, SKILL.md, `.epack.json` |
| `js/evelyn_memo.js` / `evelyn_mdl.js` | Reflection cartridge; MDL guards |

### Layer 4 — Local LLM agent, tools, serving infra

| Path | Role |
| --- | --- |
| `js/evelyn_llm.js`, `evelyn_registry.js`, `evelyn_inkling_agent.js`, `evelyn_roy3_client.js` | Front, tiers, HTTP agent, Roy3 chat |
| `js/evelyn_gguf_driver.js`, `evelyn_effort_model.js`, `evelyn_cascade.js`, `evelyn_session_pin.js` | SSE driver, effort, tiers, pin |
| `js/evelyn_inkling_codeloop.js` | Retrieve → generate → verify → repair |
| `js/evelyn_code_exec.js` | Local multi-runtime code runner (JS/Node, Python, PowerShell, cmd, bash) + agent tool protocol |
| `js/evelyn_codemode_mcp.js`, `evelyn_mcp_isa.js` | MCP collapse + opcode masking |
| **`js/evelyn_infer_engine.js`**, **`js/evelyn_ai_gateway.js`**, **`js/evelyn_hybrid_cpu_gpu.js`**, **`js/evelyn_multi_device_agent.js`**, **`js/evelyn_matrix_gui.js`**, **`js/evelyn_capability_tree.js`**, **`js/evelyn_app_catalog.js`**, **`js/evelyn_durable_agent_harness.js`** | PagedAttention / CB / FinOps / gateway / hybrid CPU+GPU / multi-CPU + multi-GPU fleet, Matrix Chat GUI (`evelyn_matrix_gui.html`), interactive Capability + Calibration Tree, `/app` catalog & durable WAL agent harness |

### Layer 5 — Neuro-symbolic synthesis, self-improvement, probing

| Path | Role |
| --- | --- |
| `js/evelyn_synth_coder.js` | Zero-LLM synthesizer |
| `js/evelyn_syntax_reasoner.js` | **CodeShield**, **XGrammar** |
| `js/evelyn_consensus.js`, `js/evelyn_superpowers.js`, `js/evelyn_ktn_ledger.js` | Execution-verified parallel consensus (`BigZ` / `ExactRat`), sovereign agent superpowers & KTN ledger |
| `js/evelyn_neural_mmu.js` | KV3G pages, **union-find EGraph**, bit-plane ternary |
| `js/evelyn_omega_core.js` | Optics, LevinTS, ContinuumMemory, ActiveCompiler |
| `js/evelyn_ir_compiler.js` | SceneIR / WebIR compiler |
| `js/evelyn_invention_loop.js` / `evelyn_invention_boosters.js` | Evolutionary inventor + boosters |
| `js/evelyn_cpu_probe.js`, `evelyn_hotpath.js`, `evelyn_kernel_tune.js`, `evelyn_matvec_install.js`, `evelyn_sandbox_shield.js`, `evelyn_infra_rsi.js`, `evelyn_web_swarm.js` | Probe / tune / matvec installer / verify / workers |

### Layer 6 — Visual craft, affect, curriculum

Visual: `evelyn_visual_craft.js`, `evelyn_dual_cam_verifier.js`, `evelyn_kaizo_js_studio.js`, `evelyn_video_to_game.js`, `evelyn_papercraft.js`, `evelyn_web_craft.js`, `skill_caldera_graphics.js`, `evelyn_pbr_math.js`, `evelyn_hier_paint.js`, `evelyn_pxl1.js`, `evelyn_gpu_kit.js`, `evelyn_world_hdc.js`, `evelyn_world_steer.js`.

Human: `evelyn_affect_coach.js` (+ `affect_lab.html`), `evelyn_bigo_lesson.js`, `evelyn_roadmap.js`, `evelyn_circular_ep.js`.

### Layer 7 — Forge tooling & HTML labs

Compilers / train / eval under `tools/` (`compile_eshf.js`, `train_roy3*.py`, `export_play_bundle.mjs`, `gen_data.js`, …). Browser labs: `bench_*.html`, `test_*.html`, **`how_to_make_evelyn.html`**.

### Also on disk

- **`caldarium/`** — Concourse, cartridges, doctor, robotics, paper boosts, agent OS (browser playground).
- **`c/`** — C89 edition of the core.
- **`basic/`** — QuickBASIC / FreeBASIC edition.

### Trace a single action

**Offline child path (`play_studio.html`):** messy input → `BltEntropyPatcher` → Roy3 heads → LockRing / state bus `.eshf` card → `SocraticTutorLoop` (+ audio / paint) → pack hub.

**Developer path (`evelyn_cli.js` / `evelyn_llm.js`):** task → **PrefixAwareGateway** (rate + semantic cache + warm replica) → skills / ManualForge → EffortModel → InklingDriver → CodeLoop / inventor + InfraRSI → distill.

---

## Build, Update, Modify & Deploy

### Build from scratch (five primitives)

1. LZW library + inverted index (`LZCodec`, `LibraryStore`).
2. Tiny transformer + KV (`Tiny2Model` / `Roy3Model`).
3. Tutor: sandbox arithmetic → retrieve → optional model → number check.
4. Adventure + coding lab (turtle BASIC, step cap).
5. ES5 `file://` UI (relative scripts, IndexedDB for large blobs).

### Add a feature the Evelyn way

- New module: plain ES5 IIFE, `module.exports` + `root.EvelynThing`, optional soft `require` of siblings.
- New test: `js/test/test_….js`, register in `tests/run_all.js`.
- Use the boilerplate generator tab in `how_to_make_evelyn.html`.

### Recipes

| Goal | Command / file |
| --- | --- |
| Skill | `SKILL.md` + `evelyn_skills.js` |
| Cartridge | `evelyn_cartridges.js` domain × audience |
| Pack | `.epack.json` via Play Studio / `evelyn_pack_hub.js` |
| Train Echo | `node js/evelyn_train.js` or `python tools/train_roy3.py` |
| Shelf | `node tools/compile_eshf.js` |
| Sync C/BASIC | `node tools/gen_data.js`, `node tools/gen_decl.js` |
| USB deploy | `node tools/export_play_bundle.mjs --with-workshop` |
| Local LLM + gateway | `PrefixAwareGateway` → llama-server / LM Studio; Roy3 / library fallback |
| Tests | `node js/test/test_infer_gateway.js`; `node tests/run_all.js --no-build` |

### Curriculum map

Sixteen AI-engineering levels live in [`js/evelyn_roadmap.js`](js/evelyn_roadmap.js) and point at real Evelyn files (listed gaps stay listed gaps).

---

## Filename reconciliations (draft names → disk)

| Draft name | Actual location |
| --- | --- |
| `evelyn_bitcos_flash.js` / PrefixKVTree | `js/evelyn_roy3.js` (+ turbo) |
| `evelyn_egraph_shield.js` / XGrammarCodeShield | `js/evelyn_syntax_reasoner.js` + `js/evelyn_neural_mmu.js` |
| `evelyn_blt_mtp.js` | BLT tools in `js/evelyn_socratic.js`; speculative MTP in speculate / roy3 paths |
| `evelyn_co_evolve.js` | Invention / socratic / omega stack |

Evelyn Eliminates E-Waste. Run at your own risk; see the top-level [README.md](README.md) disclaimer.

## Weeks 9 to 12

Week 9. BitNet 1.58-bit weights and the T-MAC lookup table (`evelyn_turbo.js`). Count lookups against multiplies.

Week 10. Looped refinement, Engram n-grams, Titans surprise momentum, and the sleep replay in `evelyn_continual_train.js`.

Week 11. Optional distilabel pipes, GRPO, and `.tlora` cartridges. The zero-dependency path is expert iteration in JavaScript.

Week 12. Typed holes (`evelyn_typed_holes.js`, `evelyn_hole_coder.js`), elastic context to one million tokens (`evelyn_elastic_ctx.js`), and the studio guards in `evelyn_studio_bridge.js`.

## Learn the science

The same widgets are on the Learn the Science tab of `js/how_to_make_evelyn.html`: context calculator, T-MAC counter, Aho-Corasick tracer, surprise slider, GRPO advantage, hole stepper, framing checker.

## Module index

evelyn_activation.js evelyn_affect_coach.js evelyn_ai_gateway.js evelyn_analog_dsp_studio.js evelyn_audit_pass4_master.js evelyn_bigo_lesson.js evelyn_browser_store.js evelyn_capability_grader_1to10.js evelyn_capability_traces.js evelyn_capability_tree.js evelyn_cartridges.js evelyn_cascade.js evelyn_circular_ep.js evelyn_cli.js evelyn_code_cinema_fab.js evelyn_code_exec.js evelyn_code_hygiene.js evelyn_codemode_mcp.js evelyn_concepts_boost.js evelyn_continual_train.js evelyn_copilot.js evelyn_core.js evelyn_cpu_probe.js evelyn_effort_model.js evelyn_elastic_ctx.js evelyn_fec_mesh_cluster.js evelyn_gguf_driver.js evelyn_gpu_kit.js evelyn_harness_rl_bridge.js evelyn_hier_paint.js evelyn_hole_coder.js evelyn_hotpath.js evelyn_improve_loop.js evelyn_infer_engine.js evelyn_infra_rsi.js evelyn_inkling_agent.js evelyn_inkling_codeloop.js evelyn_invention_boosters.js evelyn_invention_loop.js evelyn_ir_compiler.js evelyn_kaizo_songwriter.js evelyn_kaizostria_audio_ark.js evelyn_kernel.js evelyn_kernel_tune.js evelyn_learned_index.js evelyn_lessons_data.js evelyn_llm.js evelyn_lock_ring.js evelyn_manual_forge.js evelyn_mcp_isa.js evelyn_mdl.js evelyn_medical_lifesaver.js evelyn_memory_budget.js evelyn_memo.js evelyn_memt_loop.js evelyn_metal_bridge.js evelyn_neural_mmu.js evelyn_omega_core.js evelyn_omnilink_bridge.js evelyn_pack_hub.js evelyn_papercraft.js evelyn_pbr_math.js evelyn_permutations.js evelyn_phoneborg_ark.js evelyn_platos_key.js evelyn_potato.js evelyn_poverty_civic_ag.js evelyn_proto.js evelyn_pxl1.js evelyn_registry.js evelyn_roadmap.js evelyn_rsi_looper.js evelyn_sandbox_shield.js evelyn_science_sensors.js evelyn_session_pin.js evelyn_skills.js evelyn_socratic.js evelyn_speculate.js evelyn_stream.js evelyn_studio_bridge.js evelyn_subword.js evelyn_synth_coder.js evelyn_synth_data.js evelyn_syntax_reasoner.js evelyn_tinyforge.js evelyn_roy3.js evelyn_roy3_client.js evelyn_token_governor.js evelyn_tracker_synth_bridge.js evelyn_train.js evelyn_trinity_hub.js evelyn_turbo.js evelyn_turbo_mirror.js evelyn_typed_holes.js evelyn_visual_craft.js evelyn_web_craft.js evelyn_web_swarm.js evelyn_webgpu.js evelyn_webgpu_train.js evelyn_world_hdc.js evelyn_world_steer.js evelyn_book_cinema.js

