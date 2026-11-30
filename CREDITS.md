# Credits and sources

Evelyn is original code. The ideas, formats and reference texts it builds on come from the work below. Every entry has a link.

**How to read this file.** Links to papers are built from the id or the title in the research notes the code was written from; they were not each opened and checked, and the descriptions of what a paper says are the notes' descriptions. Where only a title is known the link is an arXiv search. Where no link could be given, none is invented.

**Licence of Evelyn itself.** Evelyn's own code and documents are under the MIT licence (see `LICENSE`). That does not cover the works listed below: the downloaded reference texts and the ideas, projects and papers credited here keep their own licences. Evelyn is **not** a copy of any of them. In particular it contains no code, data or trained weights from Tiny-2.1: that repository's data licences (ODbL and CC BY-SA for three fact files and the trained network) do not carry over.

---

## 1. The starting point

| Project | Link | Licence | What Evelyn takes from it |
| --- | --- | --- | --- |
| Tiny-2.1 (WollyMonjac) | https://github.com/WollyMonjac/Tiny-2.1 | MIT | The idea of a tiny character-level question-answering transformer that fits on a 1.44 MB floppy and runs under MS-DOS, and the shape of its model file. Evelyn's `TNY2` and `KV21` formats and the JavaScript, C and BASIC editions were written from a description of that project; its source files were not read, so no code is copied from it. If you merge code from the repository, keep its MIT notice. |

## 2. Software projects whose ideas are used (no code copied)

| Project | Link | Licence | Idea used |
| --- | --- | --- | --- |
| BitNet / bitnet.cpp (Microsoft) | https://github.com/microsoft/BitNet | MIT | ternary weights, add-only inference (`TernaryPacked`) |
| llguidance | https://github.com/guidance-ai/llguidance | MIT | masking invalid tokens by grammar before sampling |
| XGrammar | https://github.com/mlc-ai/xgrammar | Apache-2.0 | same |
| exo | https://github.com/exo-explore/exo | Apache-2.0 | splitting a model's layers across several cheap devices (`LanLayerPool`, a simulation) |
| **AirLLM** (lyogavin) | https://github.com/lyogavin/airllm | Apache-2.0 | **Inspiration for `js/evelyn_stream.js`**: run a model that does not fit in memory by loading one layer at a time, running it and dropping it; read the next layer ahead while the current one computes; check each layer shard. Evelyn takes the ideas only: the `layerAt(l)` accessor, per-layer prefetch, per-layer CRC32 pins (`SovereignManifest`), layer-order prefill, and a text store addressed by byte offset (`OffsetShelfStore`). No AirLLM code and no Python is included; the implementation is written fresh in ES5 for the `TNY2` file. |
| **A benchmark and optimisation review** (Google AI Studio chat, saved 2026-11-23) | the chat export, not a project | not applicable | The list of what to measure (speed, size, accuracy, memory, against a baseline) and these ideas: a hash-table LZW compressor and a lookup table for base64, a coding lab that decodes each line once, cached topics and typed scores in the library search, skipping the zero columns after the ReLU, integer activations and an exponential table (`js/evelyn_potato.js`), and the fix for the number checker that accepted 100 against 1000. The code was written again here and every change is compared with the old code (`js/test/legacy/`); two of its claims did not hold when measured (the unrolled product loop is slower on a JIT, the integer engine is slower on a JIT) and are described in the README section "Speed work and benchmarks". |
| **A design for pairing Evelyn with a local Inkling** (Google AI Studio chat, saved 2026-11-23) | the chat export, not a project | not applicable | Three code files and a header layout: an agent that answers sums itself, retrieves from the offset shelves, picks the reasoning effort and checks the draft's numbers (`js/evelyn_inkling_agent.js`); a pool of small KV21 subagents with a confidence gate from the gap between the best and second best letter score (`js/evelyn_cascade.js`); a driver for llama-server with a grammar made from the shelf ids, a loop cut on the token stream, prefetch of named shelves and slot checkpoints (`js/evelyn_gguf_driver.js`); and the `ROY3` header with free vocabulary, context length and assistant heads (`js/evelyn_roy3.js`). The code was changed where reading it showed a fault and is tested against a mock server (`js/test/evelyn_inkling_tests.js`). The chat's claims about speed and accuracy were not measured and are not repeated as results; see the README section "Working with a local Inkling". |
| **A review of the skills benchmark, and a design for training Echoes and a rotating lock** (Google AI Studio chats, saved 2026-11-23) | the chat exports, not a project | not applicable | From reading the benchmark's pictures: the scene-aware visual check, the `DataTexture` glow, skill anchors and a composite store, the backend effort format, the thinking budget of the streaming driver and a second check stage in the code loop (`js/evelyn_visual_craft.js`, `evelyn_skills.js`, `evelyn_gguf_driver.js`, `evelyn_inkling_codeloop.js`, `evelyn_llm.js`). From the design chats: the `ROY3` engine, a pure JavaScript trainer with a PyTorch twin, `.eshf` shelves that stay on disk, a bit-sliced index with a second-core reader, and the cartridge deck (`js/evelyn_roy3.js`, `evelyn_train.js`, `tools/train_roy3.py`, `js/evelyn_lock_ring.js`, `js/evelyn_cartridges.js`). The code was rewritten and checked on reading: the back-propagation against numerical gradients, the file formats against the original `Tiny2Model` and against PyTorch, and the ring against bursts and changed bytes. Claims in the chats about speed, accuracy and "infinite" compression were not measured and are not repeated; see the README section "Training your own Echoes". |
| **The Evelyn Architecture Guide** (Google AI Studio chat export, saved 2026-11-23) | the chat export, not a project | not applicable | Drop-in ES5 modules for manuals, continual training, CPU turbo, invention, MCP/Code Mode, MemT loop memory, HDC world, affect coach and related benches (`js/evelyn_manual_forge.js`, `evelyn_continual_train.js`, `evelyn_turbo.js`, `evelyn_invention_loop.js`, `evelyn_codemode_mcp.js`, `evelyn_memt_loop.js`, and the rest listed in the README section "Architecture guide modules"). Ideas from MemT-1.0 (arXiv:2610.26825), Cloudflare Code Mode and related notes are used as designs only; no third-party source was copied. Speed and accuracy claims in the chat were not re-measured here. |
| **Atomic Engine** (AtomicBot-ai) | https://github.com/AtomicBot-ai/atomic-engine | MIT | Algorithms only (clean-room ES5): unified byte-budget ledger with pre-allocation admission and lease pinning (`js/evelyn_memory_budget.js`); deterministic P05 memory-pressure controller; budget-admitted layer/page cache with LRU default and opt-in ClassLRU; ATET-style demand traces and offline replay; layer-major prefill windows and K-shard lookahead (`js/evelyn_stream.js`, `js/evelyn_neural_mmu.js`); on-demand ROY3 token-embedding row streaming (`js/evelyn_roy3.js`); 32-token Prompt Lookup proposer and DFLASH2-style adaptive draft depth (`js/evelyn_speculate.js`); optional `atomic-engine` / `atomic-cuda` llama-server presets, SSE TTFT/timings capture and `/metrics` gauge scrape (`js/evelyn_gguf_driver.js`, `js/evelyn_llm.js`). No C++/ObjC++/Metal code is copied. Apple Silicon Metal Inkling DSpark speeds and Linux CUDA profiles are not claimed for Windows RTX 3090 until measured. Branch referenced in design notes: `codex/expert-weight-source`. |
| **Cortheon** (ashhart) | https://github.com/ashhart/Cortheon | MIT | Algorithms only (clean-room ES5 in `js/evelyn_consensus.js`, tested in `js/test/evelyn_consensus_tests.js` and `js/test/evelyn_consensus_ab_bench.js`): parallel PAL/code Wave-1 consensus with 2-of-B early stream abort and conditional Wave-2 tie-break, tiny-to-big speculative execution-verification (`specVerifyCascade`), oracle-free behavioral clustering with boundary mutant gate, proof-carrying critic (`proofCarryingGuard`, prose reviews ignored without a failing sandboxed reproducer), graveyard death-spiral backtracking, and verified `(loser, winner)` DPO/ROY3 pair harvest. Pure ES5 `BigZ` / `ExactRat` + finite CSP replace Python/SymPy/Z3; no Python or POSIX sandbox code is copied, and Cortheon's Apple Silicon TensorFold benchmark numbers are not claimed for Evelyn until live `--port` runs are measured. |
| **PhoneBorg** (dzaczek) | https://github.com/dzaczek/phoneborg | Apache-2.0 | Algorithms, state machines and hardware-measurement formulas only (clean-room ES5 in `js/evelyn_phoneborg_ark.js`, wired into `js/evelyn_memory_budget.js`, `js/evelyn_omnilink_bridge.js`, `js/evelyn_ai_gateway.js`, `js/evelyn_gguf_driver.js`, `js/evelyn_cpu_probe.js`, `caldarium/evelyn_sovereign_local.js`, and clean-room C89 in `c/evelyn_cpuid.h`/`.c`; tested in `js/test/test_phoneborg_ark.js` and `c/evelyn_metal_test.c`): zero-APK `/data/local/tmp` ADB e-waste phone and Android TV-box assimilation (`ADR-001`, `ADR-003`, `ADR-019`, `ADR-035`: 32-bit userland over 64-bit `aarch64` kernel rescue via `uname -m`, `0123456789ABCDEF` placeholder/duplicate serial guards, 30 s–10 m backoff, CIDR/range scan cap, 15 s `adb reverse`/`forward` link healer); idempotent reversible Android/TV RAM slimming with `neverDisableSubstrings` brick-guard and `max_cached_processes 4` (`provisioner/slim.go`, `docs/TVBOXES.md`); `RssAnon`-only switch memory budget so `mmap` weight pages are not double-counted, 10% sparse row-streamed embedding allowance, `f16 -> q8_0 -> halve ctx -> 1 slot` fit cascade, and `gen_gbps` effective-bandwidth `tok/s` predictor (`ADR-011`, `ADR-012`, `ADR-015`); zero-decode 1-token `top_logprobs` Sovereign Quartet semantic router with `routerMinMass = 0.5` drift guard (`ADR-033`); constant-context stateless job runner with two-strike `FinishAsked` verification gate, worker language lock, and 3-step `noTool` circuit breaker (`ADR-021`); `prima.cpp`-style single-tunnel port-offset pipeline ring and monotonic `Epoch` self-restart barrier (`ADR-037`); two-phase retryable `firstTokenTimeoutMs` vs non-retryable `idleTimeoutMs` stream watchdog, 1 s suspect-node reaper, and 75 C thermal spill (`ADR-006`, `ADR-008`, `ADR-010`, `ADR-024`); and ARM64 `/proc/cpuinfo` ISA variant dispatch (`armv8.2-a+dotprod+fp16`, `armv8.2-a+fp16`, `armv8-a`) plus unpinned `big.LITTLE` `core_ctl` thread selection (`ADR-007`, `ADR-009`, `ADR-034`). No Go, Docker, Prometheus or Grafana code is copied; real-phone speeds from PhoneBorg's Mi 8 / Shield TV / Pixel 8 Pro cluster are cited as reference data only and not claimed as measured on this PC. |
| **linux-android** (Mayukh Bagchi) | https://github.com/mayukh4/linux-android | MIT | Standalone unrooted Android/Termux user-space mechanisms adapted clean-room for KaizOS (`js/evelyn_kaizos_shell.js`, `kaizos/kaizos-setup.sh`, `tools/evelyn_gui_server.js`, tested in `js/test/test_kaizos_shell.js`): dynamic `$PREFIX` secondary-profile detection, `/dev/tty` pipe-safe unattended installer flags, foreground `pkg upgrade` `libpcre` crash guard, conflict-safe `dpkg`/`apt` versioned `Conflicts`/`Provides`/`Replaces` evaluation (`ndk-sysroot (<< 23b-6)`, `vulkan-loader-generic`), `ro.hardware.egl` / `ro.hardware` Adreno Turnip vs Zink GPU stack detection (ignoring `ro.product.brand`), Android 10+ `getifaddrs()` `EACCES` guard with `ip addr show wlan0` fallback, `termux-wake-lock` + bounded PulseAudio startup, replacing the 2.5 GB X11 desktop with instant CLI shims (`evelyn`, `kaizo`, `candor`, `phillips`, `?`), Termux's touch Extra Keys bar above Android's native on-screen keyboard, and `termux-open-url` browser launch. |
| **papercraft** (xikhar) | https://github.com/xikhar/papercraft | MIT | Material model and critique-loop ideas only for Evelyn's `papercraft` cartridge and skill (`js/evelyn_papercraft.js`, domain in `evelyn_cartridges.js`): matte cardstock, cut edges, tinted shadows, hinge motion from `t`, tilt-shift framing, both 16:9 and 9:16. No skill files, no three.js library, and no demo worlds are copied. |
| **Compression and Intelligence** (Ryan Greene) | https://www.greene.sh/compression-and-intelligence/ | essay (ideas only; no code licence to copy) | Accounting rule only: a program bit earns its keep when reused (`js/evelyn_mdl.js`). Shelf-note keep/refuse, niche shorter-program replacement, repair-loop `prequentialFaults` + `programBytes` (bench schema 4), trainer `prequentialNats` / `heldOutNats`, held-out seal for cube/solar/island. No gzip/zstd/arithmetic coding, no nncp, no Qwen compressor tables, no Solomonoff search. Constriction and slowrun stay out. |
| **Universal Transformer** (Dehghani et al.) | [arXiv:1807.03819](https://arxiv.org/abs/1807.03819) | paper (ideas only) | Fixed depth reuse: train and run the same L layers N times with shared weights (`trainLoops` in `js/evelyn_train.js`, `js/evelyn_roy3.js`, `tools/train_roy3.py`). No Adaptive Computation Time / ponder cost in training. No GLM weights or code are used; the looped-Echo shape is written fresh. |
| **Brush** (ArthurBrussee) | https://github.com/ArthurBrussee/brush | Apache-2.0 | Capture/reconstruction method note only (`THREE_METHOD_NOTES` in `js/evelyn_visual_craft.js`): mask movers, sync cameras on a shared frame counter, keep a compressed viewer file apart from the full cloud. No Rust, Burn, or WebGPU code is included; Evelyn stays plain ES5. |
| llama.cpp | https://github.com/ggml-org/llama.cpp | MIT | the local model server the optional bridge can talk to |
| whisper.cpp | https://github.com/ggml-org/whisper.cpp | MIT | offline speech-to-text path (`LocalTranscriptPipe`) |
| uzu | https://github.com/trymirai/uzu | MIT | an example of benchmarking local engines (`RuntimeBenchSelector`) |
| MLX | https://github.com/ml-explore/mlx | MIT | named in the design notes as a backend the benchmark could pick |
| Ollama | https://github.com/ollama/ollama | MIT | named in the design notes as a backend the benchmark could pick |

## 3. Research

### 3.1 Frontier systems (`caldarium/evelyn_frontier.js`, `caldarium/evelyn_window_engine.js`)

| Work | As cited | Link | Used for |
| --- | --- | --- | --- |
| Titans: Learning to Memorize at Test Time | Behrouz, Zhong, Mirrokni; NeurIPS 2025 | [arXiv:2501.00663](https://arxiv.org/abs/2501.00663) | `ContinuumMemory` in `evelyn_frontier.js` |
| Nested Learning | Behrouz et al.; NeurIPS 2025 | [arXiv:2512.24695](https://arxiv.org/abs/2512.24695) | same module (multi-speed memory) |
| Persona Vectors | Chen et al. | [arXiv:2507.21509](https://arxiv.org/abs/2507.21509) | `ActivationSteerer` in `evelyn_frontier.js` |
| HippoRAG 2: From RAG to Memory | Gutierrez et al.; ICML 2025 | [search](https://arxiv.org/search/?searchtype=all&query=HippoRAG%202%3A%20From%20RAG%20to%20Memory) | `GraphMemory` (graph memory with Personalized PageRank) |
| Byte Latent Transformer | Pagnoni et al.; ACL 2025 | [search](https://arxiv.org/search/?searchtype=all&query=Byte%20Latent%20Transformer) | `EntropyPatcher` |
| XGrammar | Dong et al.; MLSys 2025 | [search](https://arxiv.org/search/?searchtype=all&query=XGrammar) | `GrammarDecoder` (token masking by grammar) |
| CRANE (grammar-constrained decoding) | ICML 2025 | [search](https://arxiv.org/search/?searchtype=all&query=CRANE%20(grammar-constrained%20decoding)) | alternating free and constrained decoding windows |
| Activation-Steered Compression | Azizi et al.; NeurIPS 2026 | [search](https://arxiv.org/search/?searchtype=all&query=Activation-Steered%20Compression) | steering ideas in `ActivationSteerer` |
| Huginn recurrent-depth model | Geiping et al.; February 2025 | [search](https://arxiv.org/search/?searchtype=all&query=Huginn%20recurrent-depth%20model) | `LoopedReasoner`, `evelyn_window_engine.js` |
| Tiny Recursive Models | NeurIPS 2026 | [search](https://arxiv.org/search/?searchtype=all&query=Tiny%20Recursive%20Models) | `LoopedReasoner` |

### 3.2 Writing-tic research (`caldarium/evelyn_voice_guard.js`)

| Work | As cited | Link | Used for |
| --- | --- | --- | --- |
| StoryScope | UMD and Google DeepMind | [arXiv:2604.03136](https://arxiv.org/abs/2604.03136) | dialogue and narrative tics in `evelyn_voice_guard.js` |

Also read for the same module (no links available for most): corpus studies on AI vocabulary (Kobak et al. 2024; Juzek and Ward 2025), Reinhart et al. (PNAS 2025) on nominalizations and trailing participle clauses, and The Economist's article "How to Spot AI Writing" (30 July 2026). The community page [Wikipedia: Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (text under CC BY-SA 4.0) informed the rule list; the rules in the code are written in our own words.

### 3.3 Manual compiler and agent memory (`caldarium/evelyn_manual_compiler.js`)

| Work | As cited | Link | Used for |
| --- | --- | --- | --- |
| Doc-to-LoRA | Sakana AI; 2026 | [arXiv:2602.15902](https://arxiv.org/abs/2602.15902) | roadmap idea only (not built): documents to small adapters |
| Text-to-LoRA | Sakana AI; ICML 2025 | [search](https://arxiv.org/search/?searchtype=all&query=Text-to-LoRA) | roadmap idea only |
| TabAgent | - | [search](https://arxiv.org/search/?searchtype=all&query=TabAgent) | `TabAgentRouter` in `evelyn_manual_compiler.js` |
| Corpus2Skill | - | [search](https://arxiv.org/search/?searchtype=all&query=Corpus2Skill) | `buildSkillTree` and `navigateSkillTree` |
| L-RAG | - | [search](https://arxiv.org/search/?searchtype=all&query=L-RAG) | `LazyEntropyGate` |
| VIGIL (verify before commit) | - | [search](https://arxiv.org/search/?searchtype=all&query=VIGIL%20(verify%20before%20commit)) | `verifyRuntimePack` |
| SD-RAG | - | [search](https://arxiv.org/search/?searchtype=all&query=SD-RAG) | `sanitizeRetrievedChunk` |
| Who Remembers What? | - | [search](https://arxiv.org/search/?searchtype=all&query=Who%20Remembers%20What%3F) | `ScopedMemoryBank` |
| CompactRAG | - | [search](https://arxiv.org/search/?searchtype=all&query=CompactRAG) | atomic question-answer nuggets |
| GRACE | - | [search](https://arxiv.org/search/?searchtype=all&query=GRACE) | charter design |
| Warp-Cortex | - | [search](https://arxiv.org/search/?searchtype=all&query=Warp-Cortex) | one shared weight buffer for many Echoes |
| SPARK | - | [search](https://arxiv.org/search/?searchtype=all&query=SPARK) | noted, not built |
| DRIFT | - | [search](https://arxiv.org/search/?searchtype=all&query=DRIFT) | noted, not built |
| Spotter | - | [search](https://arxiv.org/search/?searchtype=all&query=Spotter) | fast controller with reflection on error (robotics) |

### 3.4 Paper boosts (`caldarium/evelyn_paper_boost.js`, `evelyn_paper_boost2.js`, `evelyn_paper_boost3.js`, `evelyn_paper_boost4.js`)

| Work | As cited | Link | Used for |
| --- | --- | --- | --- |
| Parallel Context-of-Experts Decoding | - | [search](https://arxiv.org/search/?searchtype=all&query=Parallel%20Context-of-Experts%20Decoding) | `ContextOfExperts` (`evelyn_paper_boost.js`) |
| JitRL | - | [search](https://arxiv.org/search/?searchtype=all&query=JitRL) | `JitRLModulator` |
| FadeMem | - | [search](https://arxiv.org/search/?searchtype=all&query=FadeMem) | `FadeMemory` |
| SWE-Pruner | - | [search](https://arxiv.org/search/?searchtype=all&query=SWE-Pruner) | `CodeLineSkimmer` |
| Topo-RAG | - | [search](https://arxiv.org/search/?searchtype=all&query=Topo-RAG) | `CellAwareTableIndex` (table-aware retrieval) |
| Epistemic Context Learning | - | [search](https://arxiv.org/search/?searchtype=all&query=Epistemic%20Context%20Learning) | `TrustBroker` (`evelyn_paper_boost.js`) |
| SWE-Replay | - | [search](https://arxiv.org/search/?searchtype=all&query=SWE-Replay) | trajectory branching |
| StepShield | - | [search](https://arxiv.org/search/?searchtype=all&query=StepShield) | `TrajGuard` |
| TrajAD | - | [search](https://arxiv.org/search/?searchtype=all&query=TrajAD) | `TrajGuard` |
| DRAINCODE | - | [search](https://arxiv.org/search/?searchtype=all&query=DRAINCODE) | `TrajGuard` defence |
| CommCP | - | [search](https://arxiv.org/search/?searchtype=all&query=CommCP) | `ConformalFilter` (`evelyn_paper_boost2.js`) |
| BudgetMem | - | [search](https://arxiv.org/search/?searchtype=all&query=BudgetMem) | `BudgetCascade` |
| ShardMemo | - | [search](https://arxiv.org/search/?searchtype=all&query=ShardMemo) | `ShardBloomRouter` |
| SCATE | - | [search](https://arxiv.org/search/?searchtype=all&query=SCATE) | `UCBBandit` |
| OptimAI | - | [search](https://arxiv.org/search/?searchtype=all&query=OptimAI) | `UCBBandit` |
| Membox | - | [search](https://arxiv.org/search/?searchtype=all&query=Membox) | `MemboxLoom` |
| AgentDevel | - | [search](https://arxiv.org/search/?searchtype=all&query=AgentDevel) | `FlipRegressionGate` |
| MonoScale | - | [search](https://arxiv.org/search/?searchtype=all&query=MonoScale) | `FlipRegressionGate` |
| RuleSmith | - | [search](https://arxiv.org/search/?searchtype=all&query=RuleSmith) | cartridge self-play balancing (planned) |
| ROMA | - | [search](https://arxiv.org/search/?searchtype=all&query=ROMA) | `TaskTreeDAG` (`evelyn_paper_boost3.js`) |
| Dep-Search | - | [search](https://arxiv.org/search/?searchtype=all&query=Dep-Search) | task DAG |
| Less is More for RAG | - | [search](https://arxiv.org/search/?searchtype=all&query=Less%20is%20More%20for%20RAG) | `InfoGainPruner` |
| Context Bubble Construction | - | [search](https://arxiv.org/search/?searchtype=all&query=Context%20Bubble%20Construction) | `InfoGainPruner` |
| CacheAttack | - | [search](https://arxiv.org/search/?searchtype=all&query=CacheAttack) | `SafeSemanticCache` |
| CaMeLs Can Use Computers Too | - | [search](https://arxiv.org/search/?searchtype=all&query=CaMeLs%20Can%20Use%20Computers%20Too) | control-flow integrity (`TaintCFI`) |
| POLARIS | - | [search](https://arxiv.org/search/?searchtype=all&query=POLARIS) | data taint tracking |
| InfiAgent | - | [search](https://arxiv.org/search/?searchtype=all&query=InfiAgent) | fixed-budget state card |
| Active Context Compression | - | [search](https://arxiv.org/search/?searchtype=all&query=Active%20Context%20Compression) | fixed-budget state card |
| Capture the Flags: Family-Based Evaluation | - | [search](https://arxiv.org/search/?searchtype=all&query=Capture%20the%20Flags%3A%20Family-Based%20Evaluation) | `MetamorphicQuizzer` |
| Task2Quiz | - | [search](https://arxiv.org/search/?searchtype=all&query=Task2Quiz) | `MetamorphicQuizzer` |
| AutoSR | - | [search](https://arxiv.org/search/?searchtype=all&query=AutoSR) | `MiniAutoSR` |
| AutoNumerics | - | [search](https://arxiv.org/search/?searchtype=all&query=AutoNumerics) | `MiniAutoSR` |
| BinXSight | Liu et al. | [arXiv:2611.27816](https://arxiv.org/abs/2611.27816) | `HierModules` (`evelyn_paper_boost4.js`); ideas only |
| TEA-Bench-BR | Estevam | [arXiv:2611.27895](https://arxiv.org/abs/2611.27895) | `HiddenBranch`; ideas only; no clinical instruments |
| Exercised, Rarely Recovered | Hapuarachchi | [arXiv:2611.27090](https://arxiv.org/abs/2611.27090) | `RecoveryLedger`; ideas only |
| How developers split roles… | Ververs et al. | [arXiv:2611.26668](https://arxiv.org/abs/2611.26668) | `RoleSplit`; ideas only |
| Characterizing Unfaithful Work Reports | Yang et al. | [arXiv:2611.25760](https://arxiv.org/abs/2611.25760) | `ReportFaith`; ideas only |
| From Code Review Comments to Reuse | Asada et al. | [arXiv:2611.25918](https://arxiv.org/abs/2611.25918) | `RuleLedger` (with CodeReviewBench); ideas only |
| CodeReviewBench | Zhang et al. | [arXiv:2611.26942](https://arxiv.org/abs/2611.26942) | `RuleLedger` useful-note rule; ideas only |
| EDAGoat | Li et al. | [arXiv:2611.27196](https://arxiv.org/abs/2611.27196) | `MustRecheck`; ideas only; no EDA projects |
| MSRyzen | Liao et al. | [arXiv:2611.27246](https://arxiv.org/abs/2611.27246) | `MetricKeep`; DAG stays `TaskTreeDAG`; ideas only |
| Separating Automation Gains… | Achachlouei | [arXiv:2611.27094](https://arxiv.org/abs/2611.27094) | `IncrementCredit`; ideas only |
| SWE-Recreation | Xu et al. | [arXiv:2611.26311](https://arxiv.org/abs/2611.26311) | `WorkflowCheck`; ideas only; no app corpus |

### 3.5 Late-2026 adaptations (`caldarium/evelyn_late2026_core.js`)

Patterns from product and research announcements in late 2026, rebuilt as small local mechanisms (steerable planning, a pose-indexed spatial cache, dynamic resolution scaling, prosody direction, specification guards, lease-based safety, worktree pools, the MCP and A2A bus). The announcements named were from Google DeepMind (Genie), Tencent (Worldcrafter), Skywork (Matrix-Game), ByteDance (OmniHuman), Fish Audio (Drama), Liquid AI (LFM2.5), Anthropic (Model Context Protocol) and Google (Agent2Agent). No code or model from any of them is used. The claims were taken from a search summary and were not checked.

## 4. Posts and pages

| Source | Link | Used for |
| --- | --- | --- |
| "Agent platform of 2027", post by @john_ssuh | https://x.com/john_ssuh/status/2124336124172935336 | the eight pillars in `caldarium/evelyn_agent_os.js` |
| Thread on local models, open weights and private inference (21 November 2026) and its replies, including [@gladstein](https://x.com/gladstein), [@natolambert](https://x.com/natolambert), [@jperla](https://x.com/jperla), [@Melt_Dem](https://x.com/Melt_Dem) | no link kept | the ideas in `caldarium/evelyn_sovereign_local.js` (benchmark the engines, pool old devices, scrub personal data before any online step, offline transcription, pin the model files by checksum) |
| Human Rights Foundation, AI program | https://hrf.org/ai | named in that thread |
| encrypteveryprompt.org | https://encrypteveryprompt.org | named in that thread (privacy-first routing) |
| Interconnects | https://interconnects.ai | named in that thread |
| Large Text Compression Benchmark (Matt Mahoney) | https://mattmahoney.net/dc/text.html | background for the compressed-library design |

---

## 5. Reference libraries used to fill the shelves (not in this repository)

Evelyn's memory is text shelves. The coding shelves were made from the open sources below with `tools/fetch_coding_refs.sh` (downloads them) and `tools/build_shelves.js` (cuts them into short entries). The downloaded files and the shelves are **not** in this repository (`library/` and `shelves/` are ignored): they are other people's work under their own licences. Each entry is a cut of the source text, 178 characters at most, with the source's heading in front.

| Source | Link | Version | Licence | Terms that matter |
| --- | --- | --- | --- | --- |
| MDN Web Docs, JavaScript | https://github.com/mdn/content | `ea7722e` | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) (prose), CC0 (code samples) | credit MDN contributors; share alike |
| Learn X in Y Minutes | https://github.com/adambard/learnxinyminutes-docs | `78548dd` | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | credit the authors; share alike |
| Structure and Interpretation of Computer Programs, HTML edition | https://github.com/sarabander/sicp | `bda03f7` | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | credit Abelson, Sussman and the HTML edition; share alike |
| Eloquent JavaScript, Marijn Haverbeke | https://github.com/marijnh/Eloquent-JavaScript | `4a58fbd` | [CC BY-NC 3.0](https://creativecommons.org/licenses/by-nc/3.0/) | non-commercial only |
| The JavaScript Language, Ilya Kantor | https://github.com/javascript-tutorial/en.javascript.info | `2020876` | CC BY-NC 4.0-based; see the repository's `LICENSE.md` | non-commercial; credit; ask the author for anything beyond that |
| Node.js API documentation | https://github.com/nodejs/node | `660c104` | [MIT](https://github.com/nodejs/node/blob/main/LICENSE) | keep the notice |
| The Rust Programming Language | https://github.com/rust-lang/book | `5c23042` | MIT or Apache-2.0 | keep the notice |
| Python 3.13 documentation | https://docs.python.org/3.13/download.html | text archive of 3.13 | [PSF licence](https://docs.python.org/3.13/license.html) | keep the notice |
| Think Python 2e, Allen Downey | https://github.com/AllenDowney/ThinkPython2 | `cf3d99c` | repository under MIT; the book carries its own licence in its front matter | check the book's front matter before sharing |

### 5b. Reading library (texts fetched for the shelves; not in this repository)

Fetched with `tools/fetch_reading_refs.py` from the `gutenberg.pglaf.org` mirror and the pages below, kept in `G:CandorPixEvelynLibrary` (outside the repository). The Project Gutenberg header and footer were removed from the shelves; if you share these texts with the Project Gutenberg name, follow [its terms](https://www.gutenberg.org/policy/license.html).

| Text | Link | Licence |
| --- | --- | --- |
| Aesop's Fables | https://www.gutenberg.org/ebooks/21 | public domain |
| Alice's Adventures in Wonderland (Lewis Carroll) | https://www.gutenberg.org/ebooks/11 | public domain |
| The Princess and the Goblin (George MacDonald) | https://www.gutenberg.org/ebooks/34339 | public domain |
| Beatrix Potter, eight tales (Peter Rabbit, Benjamin Bunny, Tom Kitten, Squirrel Nutkin, Tailor of Gloucester, Samuel Whiskers and two more) | Gutenberg ebooks 14304, 14407, 14814, 14837, 14838, 14868, 14872, 15575 (https://www.gutenberg.org/ebooks/14838 for Peter Rabbit) | public domain (US) |
| The Declaration of Independence | https://www.gutenberg.org/ebooks/1 and the [National Archives transcription](https://www.archives.gov/founding-docs/declaration-transcript) | public domain; US government work |
| The Constitution of the United States | https://www.gutenberg.org/ebooks/5 | public domain |
| The Federalist Papers | https://www.gutenberg.org/ebooks/1404 | public domain |
| The Law (Frederic Bastiat) | https://www.gutenberg.org/ebooks/44800 | public domain |
| On Liberty (John Stuart Mill) | https://www.gutenberg.org/ebooks/34901 | public domain |
| Civil Disobedience (Henry David Thoreau) | https://www.gutenberg.org/ebooks/71 | public domain |
| Narrative of the Life of Frederick Douglass | https://www.gutenberg.org/ebooks/23 | public domain |
| The Jungle (Upton Sinclair) | https://www.gutenberg.org/ebooks/140 | public domain (US) |
| I, Pencil (Leonard E. Read), as hosted by Econlib | https://www.econlib.org/library/Essays/rdPncl1.html | freely published by FEE and Econlib; see the page for terms |
| Economics in One Lesson (Henry Hazlitt), as hosted by FEE | https://fee.org/ebooks/economics-in-one-lesson/ | free ebook published by FEE; see the page for terms |
| Where There Is No Dentist, contents page (Hesperian Health Guides) | https://en.hesperian.org/hhg/Where_There_Is_No_Dentist | free for non-commercial use; do not redistribute |

**Asked for but not retrieved, and why.** The Mises Institute page for *Economics in One Lesson* answered 403 to an automated request, so it was not worked around (FEE hosts the same book). Hesperian's *Where There Is No Doctor*, *Water for Life* and *Sanitation and Cleanliness* have no page at the addresses tried, so only the Dentist contents page was saved; their free PDFs are on hesperian.org. The Hillsdale 1776 curriculum, Ashbrook's *Teaching American History* and the Bill of Rights Institute curricula are large sets of pages and downloads behind site navigation, and were not collected. *Flowers and Their Friends* could not be matched to a Gutenberg id.

**Not used, on purpose.**
- The JavaScript book list at https://github.com/EOEboh/Free-Software-Books/blob/main/books/dev-books/JavaScript/javascript.md links mostly to Google Drive and pdfdrive copies of commercial books (for example Flanagan's *JavaScript: The Definitive Guide*). Those copies are not licensed for download, so none was taken. The titles on it that have an official free edition (Eloquent JavaScript and The JavaScript Language) were taken from their official repositories instead.
- *You Don't Know JS* (Kyle Simpson, https://github.com/getify/You-Dont-Know-JS) is CC BY-NC-ND 4.0. The no-derivatives term does not allow cutting it into shelves that are then shared, so it is left out.
- Not-for-sharing licences (NonCommercial, ShareAlike) mean that if you hand out a shelf made from these sources, you must keep the credit above, keep the same licence for share-alike sources, and keep non-commercial sources out of anything sold.

## 5c. Missing-feature round (2026-11-23): ideas only, no code or weights copied

| Source | Link | Licence / notes | What Evelyn takes |
| --- | --- | --- | --- |
| TypeGPU Kit (Software Mansion) | https://docs.swmansion.com/typegpu-kit/ | docs | Module-name map onto Caldera; CPU spatial hash and three steering rules in `js/evelyn_gpu_kit.js`. No TypeGPU import. |
| ComfyUI-PBR-Material-Generator (aimpowerment) | https://github.com/aimpowerment/ComfyUI-PBR-Material-Generator | Apache-2.0 | Feature list only → plain arithmetic PBR maps in `js/evelyn_pbr_math.js`. No ComfyUI node. |
| fast-anything (EL4CTEO) | https://github.com/EL4CTEO/fast-anything | MIT | Record/replay and twin enable rules → `js/evelyn_hotpath.js`. No Rust crate. |
| The Case for Learned Index Structures | [arXiv:2005.14213](https://arxiv.org/abs/2005.14213) | paper | Greedy piecewise-linear shelf index → `js/evelyn_learned_index.js`. |
| CircularEP / Salvatori et al. | [arXiv:2611.27610](https://arxiv.org/abs/2611.27610), https://github.com/rel-int/CircularEP | paper / code | Toy circular energy loop → `js/evelyn_circular_ep.js`. No JAX, no CIFAR. |
| Patronus steerable world modeling | [arXiv:2607.16204](https://arxiv.org/abs/2607.16204) | paper | Transition card + rule checker → `js/evelyn_world_steer.js`. No SDAR/WeDLM/GRPO train. |
| MeMo (memory as a model) | [arXiv:2605.15156](https://arxiv.org/abs/2605.15156) | paper | Reflection cartridge + three-turn interview → `js/evelyn_memo.js`. Never writes TNY2 weights. |
| PersonaPlex (NVIDIA) | https://github.com/NVIDIA/personaplex | NVIDIA Open Model (gated) | Pin charter/task for the session → `js/evelyn_session_pin.js`. No 7B weights, no speech-to-speech. |
| Magnitude | https://github.com/magnitudedev/magnitude | Apache-2.0 | Optional OpenAI-compatible preset + kernel-tune lesson → `js/evelyn_llm.js` preset `magnitude`, `js/evelyn_kernel_tune.js`. |
| Kintsugi / L0xRE runtime ideas | public posts / READMEs (weights not shipped) | weights out of repo | Optional presets only; EXL3 not claimed for llama.cpp; speeds unmeasured here. |
| Shirudo (OpenAI announcement) | https://openai.com/index/introducing-shirudo/ | announcement | Observe-then-enforce sandbox shield → `js/evelyn_sandbox_shield.js`. No eBPF, no exploit payloads. |
| volta-forever (nbald) | https://github.com/nbald/volta-forever | LGPL tables | Old-card / CUDA major report in `js/evelyn_cpu_probe.js`. Shim and instruction tables **not** vendored. |
| AI engineer roadmap structure | https://ai-engineer-roadmap-2026.vercel.app/ | site | Sixteen level names mapped onto Evelyn modules → `js/evelyn_roadmap.js`. Lesson sentences are original. |
| **Linger** (SimplexAI Labs) | https://github.com/simplexai-labs/linger | open-source | Entity-graph personal wiki memory, Dreaming recursive rule learning, and Model Autopilot hardware-tier selection adapted clean-room in `js/evelyn_durable_agent_harness.js`. |
| **Vesper-Beat v2** | https://vesper-world-ten.vercel.app/ | web telemetry | Zero-alloc unrounded `rAF` vs `25ms` event-loop stall monitor (`VesperBeatMonitor`) in `js/evelyn_durable_agent_harness.js`. |
| **Shader Skills, GLSL Studies, Chained Canyon City, Submerged Temple Loop** (gokayfem) | https://github.com/gokayfem/shader-skills, https://github.com/gokayfem/glsl-studies, https://github.com/gokayfem/chained-canyon-city, https://github.com/gokayfem/submerged-temple-loop | MIT | GPU-verified GLSL ES 3.00 / WebGL2 raymarching, Lipschitz-safe SDFs, PCG integer hashes, Beer-Powder volumetric clouds, ocean/PBR shaders, and AgX tonemapping injected into Kaizo datasets (`tools/inject_photoreal_raymarch_and_durable_agent.py`). |
| **Multiview-to-Real, Image-to-LowPoly, Image-to-Sculpt, Reference-to-Game** (gokayfem) | https://github.com/gokayfem/multiview-to-real, https://github.com/gokayfem/image-to-lowpoly, https://github.com/gokayfem/image-to-sculpt, https://github.com/gokayfem/reference-to-game | MIT | Verified 3D UV projection, 4-way triangle budget counting, registered exact-SDF sculpting, and style-locked Three.js game workflows injected into Kaizo datasets. |
| **Video to Game** (Lovis Odin) | https://github.com/lovisdotio/video-to-game | MIT | Converted to pure JavaScript + Three.js + GLSL raymarching + Rust/WASM raytracing in `js/evelyn_video_to_game.js`, `js/evelyn_multi_device_agent.js`, Caldera WorldViewer `viewer/video_to_game_bridge.js`, and injected into Kaizo/Evelyn datasets (`tools/inject_video_to_game_mastery.py`). |

**Explicitly left out (refusal-removal and exploit shields).** Editing embedding rows so refusal tokens become compliance tokens (vocab surgery / SojalSec-style jailbreak) is not implemented. Shirudo as a kernel eBPF shield, Java4Shell payloads, and live process attach are not implemented. PersonaPlex, Kintsugi and L0xRE weight files are not downloaded into this repository.

## 6. Data in this repository

- The 111 creature species in `caldarium/evelyn_chums_data.js` are generated from the author's own character database (`tools/gen_chums.js`); they are original and not taken from any source above.
- The starter facts, rooms and lessons in the three editions were written in the conversation the code came from. No third-party dataset file is embedded (the country and periodic-table datasets that appeared in that conversation are not part of Evelyn).
- The BASIC keyword list in `tools/bas_keywords.json` is a plain list of language keywords used to check names.

## 7. Not in this repository, and why

Real game ROMs and discs, learner profiles, model weight files (`TINY.BIN`), downloaded books and shelves, build output, test scratch files and the private design notes are ignored by `.gitignore`.
