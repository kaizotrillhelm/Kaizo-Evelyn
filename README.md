# Evelyn and her Echoes

Evelyn is a trained from scratch Small Language Model Collection capable of coding and other useful tasks. In one sentence: Evelyn is a self-contained, dependency-free offline AI OS, neural engine, knowledge ark, and creative/learning playground engineered to squeeze real intelligence and utility out of everything from junked hardware to local GPU clusters.

Evelyn is just a regular girl, who wants the best for everybody that she likes, and has agreed to license her Echoes to Kaizo Trillhelm to help make sure that you have access to important information and technological features in the best of times and the worst of times!

Evelyn is a self-contained, dependency-free offline AI OS, neural engine, knowledge ark, and creative/learning playground engineered to squeeze real intelligence and utility out of everything from junked hardware to local GPU clusters.

The **Evelyn project** is an **offline-first, zero-dependency, sovereign AI and knowledge/computing platform** built to run on almost any hardware—from salvaged or aging devices (old phones, low-RAM CPUs, legacy C89/DOS/BASIC targets) up to modern multi-GPU workstations.

At its core, it is designed around **anti-e-waste and resilience**: giving anyone access to an AI assistant, compressed reference libraries, coding/creative tools, and educational software with **no cloud, no network, and no package dependencies**.

Weights available on HuggingFace soon!

---

## Key Pillars of the Project

1. **Zero-Dependency, Multi-Edition Engine**
   - Written in three cross-tested editions that share formats and pass a 228-command conformance suite:
     - **JavaScript (ES5)** ([`js/`](js/)): Reference edition—opens directly from `file://` in a browser or runs in Node with zero `npm` dependencies.
     - **C (C89 / Bare-Metal x86 JIT)** ([`c/`](c/)): Portable C89 plus optional AVX2/FMA/SSE2 `ROY3` bare-metal daemon (`c/evelyn_roy3.c`, `c/evelyn_metal.c`, `c/evelyn_x86_jit.c`).
     - **BASIC** ([`basic/`](basic/)): QuickBASIC / FreeBASIC (`-lang qb`) dialect.

2. **Sovereign AI Formats & Tiny-Footprint Inference**
   - **`ROY3` (`.roy3`) + `.tlora`:** Custom quantized neural model format supporting rotary attention (RoPE), assistant heads, looped depth (Universal Transformer / DeepLoop / Banach `LOOPX` / MoLT), Top-K micro-MoE, BitNet 1.58-bit ternary tables, and `KV31` cache snapshots, plus hot-swappable `.tlora` (`TLRA`) adapter cartridges that train on CPU, browser WebGPU, or PyTorch CUDA.
   - **Layer Streaming & On-Disk Shelves:** Streams model layers one at a time for low-RAM machines (`js/evelyn_stream.js`), pairs with LZW-compressed libraries (`LIBRARY.EVL`) and CRC32-verified BM25 disk shelves (`.eshf`), and enforces a strict number-checker to prevent hallucinated figures.
   - **Local LLM & Fleet Orchestration:** Works standalone or as a grounded front-end/agent over local servers (`llama-server`, LM Studio, Ollama) with `/fleet` multi-core CPU + multi-GPU orchestration (`js/evelyn_multi_device_agent.js`), sandboxed code execution/repair loops (`js/evelyn_code_exec.js`, `js/evelyn_inkling_codeloop.js`), and `/kaizos` (`js/evelyn_kaizos_shell.js` + [`kaizos/kaizos-setup.sh`](kaizos/kaizos-setup.sh), turning an unrooted Android/Termux phone or Linux terminal into a lightweight CLI OS).

3. **The Sovereign Quartet**
   Evelyn is one of four specialized personas/engines in the Sovereign architecture:
   - **Evelyn:** Humanitarian knowledge, austere medicine, water/agriculture/energy, salvage sensors, accessibility, and disaster-resilient offline aid.
   - **Kaizo:** JavaScript 3D scenes, movies/games, photorealism, procedural art, tool calling, and hit songwriting/music production ([`kaizo_suite/`](kaizo_suite/)).
   - **CandOR:** General knowledge encyclopedia, verbatim scripture/reference (`js/evelyn_book_cinema.js`), the book film planner that reads a Bible chapter into scenes with speakers, places and actions (`js/evelyn_book_film.js`, its tables `js/evelyn_book_film_data.js`, design in `../BookFilm_2026-11-30/README.md`), and conscience/open-source castle defense.
   - **Phillips++:** Low-level polyglot systems programming (raw hex opcodes/WASM, Assembly, C, C++, Rust, and JavaScript).

4. **Interactive Learning, Studios & *The Caldarium***
   - **Built-in Tutor, Adventure & Coding Lab:** Adaptive learner profiles (`USER.CFG`), arithmetic/library tutoring, text adventure puzzles, and a turtle-grid coding lab.
   - **The Caldarium ([`caldarium/`](caldarium/)):** A browser-first playable hub featuring 78 game cartridges, a book-to-game generator, a retro/dev Lab, and the *Echoes / DritchChums* pet-raising system.
   - **Studios & Training Labs:** Includes the Matrix Chat & System Resources GUI ([`js/evelyn_matrix_gui.html`](js/evelyn_matrix_gui.html)), Play Studio ([`js/play_studio.html`](js/play_studio.html)), Synth Data Studio ([`js/synth_data_studio.html`](js/synth_data_studio.html)), OmniLink Salvage Studio ([`js/omnilink_studio.html`](js/omnilink_studio.html)), Dritch Tracker ([`js/dritch_tracker.html`](js/dritch_tracker.html)), and the interactive textbook ([`HOW_TO_MAKE_EVELYN.md`](HOW_TO_MAKE_EVELYN.md) / [`js/how_to_make_evelyn.html`](js/how_to_make_evelyn.html)).

---

## Evelyn's Sovereign Training Stack (`ROY3` + `.tlora`)

Every piece of Evelyn's from-scratch, continual, synthetic-data, distillation, and RLVR/GRPO training stack is included in this repository across **pure zero-dependency JavaScript/WebGPU** ([`js/`](js/)) and **PyTorch CUDA / Multi-GPU** ([`train_lab/`](train_lab/) and [`tools/`](tools/)). Both paths export the exact same `.roy3` and `.tlora` binaries read by `js/evelyn_roy3.js` and `c/evelyn_roy3.c`.

### 1. Zero-Dependency JavaScript & Browser WebGPU Trainers (`js/`)

| File | Role |
| --- | --- |
| [`js/evelyn_train.js`](js/evelyn_train.js) | Pure ES5 exact back-propagation trainer for `.roy3` and `TNY2` (RoPE, RMSNorm, looped depth `--train-loops`, assistant routing heads, Muon/EMA options, int8 quantization). Runs in Node or directly inside `js/index.html`. |
| [`js/evelyn_continual_train.js`](js/evelyn_continual_train.js) | Continual Echo trainer with experience replay, EWC-Lite fisher penalties, sleep consolidation, and QAT-Lite. |
| [`js/evelyn_webgpu_train.js`](js/evelyn_webgpu_train.js) & [`js/train_webgpu.html`](js/train_webgpu.html) | Browser WebGPU `.tlora` (`TLRA`) cartridge trainer with automatic ES5 CPU fallback when WebGPU is absent. |
| [`js/evelyn_synth_data.js`](js/evelyn_synth_data.js) & [`js/synth_data_studio.html`](js/synth_data_studio.html) | `/synth` seed-to-synthetic data forge: profiles JSONL/CSV/TSV/JSON/text seeds, discovers equations, synthesizes verified pairs, and trains `.roy3` or `.tlora` adapters. |
| [`js/evelyn_rsi_looper.js`](js/evelyn_rsi_looper.js) & [`js/evelyn_tinyforge.js`](js/evelyn_tinyforge.js) | Recursive self-improvement (`SelfWrite`), Banach fixed-point contraction (`LOOPX` `scaleMode=2`), `TLRA` v2 `loopControl` cartridges, and gated evolutionary TinyForge updates. |

### 2. PyTorch CUDA, Multi-GPU & Cluster Training Stack (`train_lab/` & `tools/`)

| File / Folder | Role |
| --- | --- |
| [`tools/train_roy3.py`](tools/train_roy3.py) | Primary PyTorch `ROY3` scratch & SFT trainer (byte-exact export for `js/evelyn_roy3.js`). Supports **Muon** (`--optimizer muon`), **BitNet 1.58-bit QAT** (`--bitnet-158`), **Top-K Micro-MoE** (`--moe`, aux-loss-free load bias), **DeepLoop / SMELT** (`--train-loops`, `--deeploop`, `--smelt`), **2-step MTP** (`--mtp`), teacher distillation (`--distill-from`), BF16/SDPA/compile, `.tlora` sidecar export (`--lora-rank`), and uneven multi-GPU splitting (`--dual --dual-share`). |
| [`train_lab/`](train_lab/) | Modular training research lab ([`train_lab/README.md`](train_lab/README.md)): [`muon.py`](train_lab/muon.py) (Newton-Schulz Muon), [`bitnet_matryoshka.py`](train_lab/bitnet_matryoshka.py) (1.58-bit + nested Matryoshka full/micro slicing), [`nested_loop_model.py`](train_lab/nested_loop_model.py) (DeepLoop & MoLA/MoLT cross-loop KV gates), [`packed_dataset.py`](train_lab/packed_dataset.py) (intra-doc sequence packing), [`harness_adapter_grpo.py`](train_lab/harness_adapter_grpo.py) (critic-free Goldilocks GRPO + Schulman KL), [`stability_and_awq.py`](train_lab/stability_and_awq.py) (Z-loss + AWQ), [`go_nogo_ablation_gate.py`](train_lab/go_nogo_ablation_gate.py), and [`spot_safe_runner.py`](train_lab/spot_safe_runner.py). |
| [`tools/train_roy3_continual.py`](tools/train_roy3_continual.py) | PyTorch continual `ROY3` trainer (`--resume` from any `.roy3` binary with replay & anti-forgetting guards). |
| [`tools/train_lora_rlvr.py`](tools/train_lora_rlvr.py) & [`tools/train_many_loras.py`](tools/train_many_loras.py) | Harness-Adapter GRPO / reward-weighted RLVR trainer for `.tlora` cartridges, multi-domain `.tlora` suite trainer, and rank-concatenated super-adapter merger (`--merge-tlora`, [`tools/tlora_io.py`](tools/tlora_io.py)). |
| [`tools/synth_data_gpu.py`](tools/synth_data_gpu.py) | Bridges `js/evelyn_synth_data.js` with CUDA PyTorch (`--gpu own\|stronger\|dual\|cloud-bundle\|cpu`), optional GPU `SelfWrite` rollout amplification, and automatic JS runtime verification. |
| [`tools/bitdistill_convert.py`](tools/bitdistill_convert.py) & [`tools/rsi_looper_roy3.py`](tools/rsi_looper_roy3.py) | Path-B 1.58-bit BitDistill teacher-to-ternary student converter + looped middle-block distillation, and autonomous multi-generation `ROY3` RSI looper. |
| [`tools/train_pxl1.py`](tools/train_pxl1.py), [`tools/train_stream.py`](tools/train_stream.py), [`tools/distilabel/`](tools/distilabel/) | Hierarchical `PXL1` visual synthesizer trainer, streaming binary pretrainer (`tools/stream_sovereign_pretrain_bin.py`), and Socratic / typed-hole / RLVR synthetic data pipelines. |
| [`tools/build_coding_corpus.mjs`](tools/build_coding_corpus.mjs), [`tools/train_coding_vocab.mjs`](tools/train_coding_vocab.mjs), [`tools/train_coding_echo.mjs`](tools/train_coding_echo.mjs) | Non-held-out coding corpus builder, `CodeSubwordTokenizer` BPE trainer (`js/evelyn_subword.js`), and end-to-end Coding Echo builder (see [`RUN_TRAINING.md`](RUN_TRAINING.md) and Quartet corpus builders `tools/build_quartet_*.py`, `tools/build_evelyn_*.py`, `tools/build_phillips_pp_corpus.py`). |
| [`tools/prove_tangible_work_gate.js`](tools/prove_tangible_work_gate.js) & [`tools/parity_roy3.py`](tools/parity_roy3.py) | **Mandatory Pre-Scale Tangible Work Proof Gate**: verifies any `.roy3` model produces real inspectable HTML UI, Three.js 3D scenes, passing sandboxed JS code, exact math, and an audible `.wav` synth render, plus exact PyTorch ↔ ES5 JS ↔ C/x86 parity. |

### Quickstart Training Commands

```powershell
# 1. Pure ES5 JavaScript CPU training (zero dependencies — Node or browser, ~4 seconds)
node js/evelyn_train.js --builtin-demo echo.roy3 --D 24 --L 2 --H 4 --HID 48 --epochs 40
node js/evelyn_train.js --builtin-demo echo_loop.roy3 --train-loops 2 --epochs 25

# 2. Build non-held-out coding corpus + BPE vocab + train a Coding Echo (RUN_TRAINING.md)
node tools/build_coding_corpus.mjs
node tools/train_coding_vocab.mjs
node tools/train_coding_echo.mjs --smoke-only

# 3. Seed-to-Synthetic Data Forge + Adaptive GPU / CPU Trainer
python tools/synth_data_gpu.py --gpu auto --mode scratch --epochs 10

# 4. Full PyTorch ROY3 trainer (Muon + BitNet 1.58-bit QAT + DeepLoop + .tlora sidecar)
python tools/train_roy3.py pairs.jsonl out.roy3 --no-threejs --D 256 --L 6 --H 8 --HID 768 --CTX 1024 --train-loops 2 --deeploop --bitnet-158 --lora-rank 8 --optimizer muon --bf16 --sdpa

# 5. Verify trainer math, train_lab primitives, and PyTorch <-> JS/C binary parity
python tools/test_trainers_smoke.py
python tests/test_molt_train_lab.py
python tests/check_tny2_parity.py
```

Full step-by-step training guides and notebooks: [`RUN_TRAINING.md`](RUN_TRAINING.md), [`HOW_TO_MAKE_EVELYN.md`](HOW_TO_MAKE_EVELYN.md), and [`tools/colab_train_tlora.ipynb`](tools/colab_train_tlora.ipynb).

---

## 60-Second Runbook

Open [`js/index.html`](js/index.html), [`js/evelyn_matrix_gui.html`](js/evelyn_matrix_gui.html), [`js/play_studio.html`](js/play_studio.html), or [`js/synth_data_studio.html`](js/synth_data_studio.html) directly from disk (or run `START_EVELYN_GUI.bat`). The interactive textbook is [`js/how_to_make_evelyn.html`](js/how_to_make_evelyn.html). The hole-coder lab is [`js/test_hole_coder.html`](js/test_hole_coder.html).

In a terminal:

```powershell
node js/evelyn_cli.js                        # Interactive REPL
node js/evelyn_cli.js "what is gravity"      # One-shot CLI answer
```

CLI commands: `/mode` `/adv` `/code` `/run` `/runtimes` `/exec` `/omnilink` `/synth` `/fleet` `/gui` `/app` `/kaizos` `/profile` `/llm` `/agent` `/write` `/holes` `/ctx` `/learn` `/effort` `/ring` `/bins` `/metrics` `/quit`.

| Command | What it does |
| --- | --- |
| `/kaizos` | `js/evelyn_kaizos_shell.js` + `kaizos/kaizos-setup.sh`. Turns an unrooted Android phone (Termux) or Linux shell into KaizOS: under 10 MB of C, under 100 MB with Node and `ROY3`, zero X11 bloat. Installs `evelyn`, `kaizo`, `candor` (**CandOR**), `phillips` (**Phillips++**), and `? <question>`, plus a 2-row Termux Extra Keys bar. |
| `/gui` | Evelyn Matrix Chat & System Resources Studio (`js/evelyn_matrix_gui.html`, `tools/evelyn_gui_server.js`, or `START_EVELYN_GUI.bat`): 6-option CPU/multi-GPU matrix, model × device pinning, live CPU/RAM/VRAM gauges, elastic context sliders up to 1M tokens, and an interactive Capability & Calibration Tree. |
| `/app` | Lists, tests, and launches the built-in Sovereign application catalog (`js/evelyn_app_catalog.js`). |
| `/fleet` | Orchestrates CPU workers and every GPU together (`massive`), CPU Evelyn beside external GPU models (`others`), or both Evelyns plus specialist GPU models (`full`) with speculative verification, logit fusion, and execution-verified repair (`js/evelyn_multi_device_agent.js`, `tools/roy3_multi_gpu_fleet.py`). |
| `/synth` | Synthesizes verified training rows from any seed file (JSONL, CSV/TSV, JSON, or plain text) and trains a `.roy3` or `.tlora` on WebGPU, CPU, or PyTorch CUDA (`js/evelyn_synth_data.js`, `tools/synth_data_gpu.py`). |
| `/omnilink` | Scans USB, Serial, Parallel, Infrared, and Radio transports to inspect and safely reprogram salvaged microcontrollers and USB controllers (`js/evelyn_omnilink_bridge.js`). |
| `/run`, `/exec` | `/run js console.log(6*7)` or `/run python print(2**10)` executes local code (`js/evelyn_code_exec.js`). `/exec <question>` enables multi-turn sandboxed code execution inside `/agent`. |
| `/ctx`, `/holes`, `/learn` | `/ctx auto` fits free RAM/VRAM; `/ctx 300k` or `/ctx 1m` activates LZW cold-page KV spill (`js/evelyn_elastic_ctx.js`, `tools/roy3_1m_elastic_engine.py`). `/holes file.js` fills typed holes (`js/evelyn_hole_coder.js`). `/learn kids\|teens\|adults` explains how Evelyn works offline. |

Build and run all three core editions:

```powershell
node js\evelyn_cli.js                      # JavaScript (Node)
start js\index.html                        # Browser (file://, zero install)
c\build.bat ; c\out\evelyn.exe             # C89 + Bare-Metal ROY3 (or: make -C c)
node tests\qbi.js basic\evelyn.bas         # BASIC in bundled strict interpreter
basic\build.bat ; basic\evelyn.exe         # BASIC with FreeBASIC (fbc on PATH)
```

---

## Repository Map

```text
js/            ES5 reference engine, ROY3 + .tlora runtime & trainer, studios, agents, 40+ test suites
c/             C89 edition + bare-metal ROY3 engine, CPUID dispatch, raw x86 AVX2/FMA JIT & 127.0.0.1 daemon
basic/         QuickBASIC / FreeBASIC (-lang qb) edition
train_lab/     PyTorch training lab: Muon, BitNet 1.58-bit Matryoshka, DeepLoop/MoLT, GRPO, AWQ, packing
tools/         PyTorch ROY3/continual/LoRA/RLVR/BitDistill trainers, synthetic data forge, parity & gates
kaizos/        Unrooted Android (Termux) & Linux shell kit
kaizo_suite/   Kaizo Omega 12-Core JS + C99 suite, single-file portable studio & Sovereign hygiene guards
caldarium/     Browser-first playable concourse, 78 cartridges, Echo/DritchChum loft, retro Game X-Ray & Lab
design_specs/  Architecture & training cycle specifications
tests/         Master runners (run_all.js, run_everything_local.js), cross-edition conformance & browser checks
```

---

## Layer Streaming, CPU Turbo & Bare-Metal C (`js/` & `c/`)

- **Layer Streaming (`js/evelyn_stream.js`):** AirLLM-inspired (`CREDITS.md`) single-layer streaming (`resident`, `slice`, or async `prefetch`) with per-shard CRC32 pins (`SovereignManifest`) and byte-offset BM25 shelves (`OffsetShelfStore`). Matches resident inference byte for byte.
- **CPU & WASM SIMD Turbo (`js/evelyn_turbo.js`, `js/evelyn_turbo_mirror.js`):** T-MAC 4-weight ternary lookup tables, WASM SIMD `i8x16.swizzle`, 14-entry mirror-folded ternary kernels, GQA, `PrefixKVTree`, and speculative drafting (`js/evelyn_speculate.js`).
- **Bare-Metal C & Raw x86 JIT (`c/evelyn_roy3.c`, `c/evelyn_x86_jit.c`, `c/evelyn_metal.c`):** Hardware CPUID probe (`c/evelyn_cpuid.c`, x86 SSE2/AVX2/FMA + ARM64 `dotprod`/`fp16` `big.LITTLE` awareness), runtime-emitted AVX2/FMA Q15/F32 machine-code kernels, `FLAG_LOOP` / `FLAG_LOOPX` / `TLRA` v2 execution, and an optional `127.0.0.1` daemon (`js/evelyn_metal_bridge.js`) with automatic ES5 fallback.
- **PhoneBorg E-Waste Assimilator (`js/evelyn_phoneborg_ark.js`):** Clean-room mechanisms (`CREDITS.md`) for repurposing old Android phones and TV boxes over ADB with `RssAnon` memory budgeting, 1-token `top_logprobs` Quartet routing, and thermal/watchdog guards.

---

## Working with Local LLM Servers & `/fleet`

Evelyn can stand in front of any local OpenAI-compatible server (`llama-server`, LM Studio, Ollama) while enforcing library grounding, exact citation checks, whole-number verification, and execution-verified code repair:

```powershell
node js/evelyn_cli.js --llm http://127.0.0.1:1234 --llm-model thinkingmachines/inkling-2-mini
```

- **Grounded Q&A & Number Gate (`js/evelyn_inkling_agent.js`, `js/evelyn_cascade.js`):** Answers arithmetic directly; searches `.eshf` / offset shelves (`js/evelyn_lock_ring.js`); checks every number in the draft against the retrieved sources and the question.
- **Retrieve → Generate → Execute → Repair (`js/evelyn_inkling_codeloop.js`, `js/evelyn_consensus.js`):** Runs generated code against deterministic verifiers (including Three.js scene/visual checks in `js/evelyn_visual_craft.js` and `js/skill_caldera_graphics.js`) and feeds exact runtime errors back, plus Cortheon-style execution-verified parallel consensus (`BigZ` / `ExactRat`, Wave-1 early abort, mutant gates).
- **Benchmark Evidence (`results/skills_bench_2026-11-23/`):** Full side-by-side Three.js GIFs, 102,400-token shelf vs. haystack latency/token tables, and schema-4 MDL logs (`js/evelyn_mdl.js`), verified by `node tests/check_bench_results.js`.

---

## Tests & Verification

```powershell
node tests/run_all.js                  # Cross-edition JS, C, BASIC, Caldarium, Kaizo Suite & docs sync
node tests/run_everything_local.js     # Exhaustive 8-phase local master suite (JS, C, BASIC, Python, Three.js, Browser)
```

`tests/conformance.txt` runs 228 commands across JavaScript, C, and BASIC and verifies exact output agreement (1,135 lines JS ↔ C; core agreement in BASIC) and byte-identical `LIBRARY.EVL`, `USER.CFG`, and `KV21` files. `tools/gen_data.js` and `tools/gen_decl.js` keep C and BASIC starter data synchronized with `js/evelyn_core.js`, and `tools/check_docs_sync.js` verifies every `js/evelyn_*.js` module and CLI command stays documented.

---

## File Formats

- **`ROY3` (`.roy3`):** Magic `ROY3` (`0x33594F52`), 24-byte header (vocabulary, context length, width, layers, heads, FFN size, RoPE/loop/MoE/LOOPX flags, assistant head count) + optional `MoE` / `LOOPX` extension bytes and quantized per-row tables (`float32` scale + `int8` / 1.58-bit ternary weights). Layout documented at the top of [`js/evelyn_roy3.js`](js/evelyn_roy3.js).
- **`.tlora` (`TLRA`):** Hot-swappable low-rank adapter cartridge (`y = Wx + scale * B(Ax)`) with base-model CRC/shape guards and optional v2 `loopControl`.
- **`KV31` / `KV21`:** Portable quantized KV cache snapshots for `ROY3` and `TNY2`.
- **`.eshf`:** On-disk shelf format with 128-bit SimHash, BM25 postings, and CRC32-verified slices (`tools/compile_eshf.js`).
- **`TNY2` / `LIBRARY.EVL` / `USER.CFG`:** Cross-edition character transformer weights, LZW+base64 knowledge library, and learner profile shared by JS, C, and BASIC.

---

## Disclaimer: No Warranty, No Protection

I offer no warranty of any kind, and no protection of any device that runs this software. You run it at your own risk. I am not responsible for any damage, data loss, crash, security problem or other harm to a computer, a phone, a network or anything connected to them, nor for any result the software produces. This includes the old machines Evelyn is written for, the code the optional language-model loop generates and runs, and the commands, scripts and test programs in this folder. Back up what matters first, run the code loop's generated programs only in a sandbox, and read what a script does before you run it. [`LICENSE`](LICENSE) has the full terms; this paragraph adds to them and does not replace them.

Credits and upstream licenses for every paper and open-source idea referenced in clean-room implementations are documented in [`CREDITS.md`](CREDITS.md). Evelyn is released under the MIT License ([`LICENSE`](LICENSE)).
