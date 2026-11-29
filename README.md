# Evelyn and her Echoes

Evelyn is an offline tutor, adventure game and coding lab for computers with little memory and no network. It follows Tiny2.1's idea of a small language model that answers one letter at a time, and it contains no code, data or trained weights from that project (`CREDITS.md`). This folder holds three editions (JavaScript, C and BASIC), each with its own tests, plus tests that run the same script through all three and compare the output.

**Evelyn eliminates e-waste.** A computer that is too old for today's software is still a computer. Evelyn is plain code, with no network, no installs and little memory. [How old a machine can run it](#how-old-a-machine-can-run-it) is the design floor of each edition, and what has actually been tried.

This page is the published abridgement. The complete record (bench tables, scene pictures, placement notes and the module-by-module write-up) is [`README_FULL.md`](README_FULL.md). That file stays beside this one and is gitignored. Write new README material there first, then compress it into this page.

## 60-second runbook

Open `js/index.html`, `js/play_studio.html` or `js/synth_data_studio.html` from the folder. The textbook is `js/how_to_make_evelyn.html`. The hole-coder lab is `js/test_hole_coder.html`.

In a terminal: `node js/evelyn_cli.js` (REPL) or `node js/evelyn_cli.js "what is gravity"` (one shot).

Commands: `/mode` `/adv` `/code` `/run` `/runtimes` `/exec` `/omnilink` `/synth` `/fleet` `/gui` `/kaizos` `/profile` `/llm` `/agent` `/write` `/holes` `/ctx` `/learn` `/effort` `/ring` `/bins` `/metrics` `/quit`.

| Command | What it does |
| --- | --- |
| `/kaizos` | `js/evelyn_kaizos_shell.js` + `kaizos/kaizos-setup.sh`. An unrooted Android phone (Termux) or a Linux shell becomes KaizOS: under 10 MB of C, under 100 MB with Node and `ROY3`, no X11. Installs `evelyn`, `kaizo`, `candor` (**CandOR**), `phillips` (**Phillips++**) and `? <question>`, plus a 2-row Termux Extra Keys bar. |
| `/gui` | Evelyn Matrix Chat and System Resources Studio (`js/evelyn_matrix_gui.html`, or `START_EVELYN_GUI.bat`): a 6-option CPU/multi-GPU matrix, model pinning, live CPU/RAM/VRAM gauges, context sliders at the real max, and a capability tree. |
| `/fleet` | CPU workers and every GPU together (`massive`), CPU Evelyn beside other GPU models (`others`), or both Evelyns plus those models (`full`), with speculative verification, logit fusion and execution-verified repair. |
| `/synth` | Verified synthetic rows from a seed file (JSONL, CSV/TSV, JSON or plain text), then a `.roy3` or `.tlora` on her own WebGPU or a stronger GPU. |
| `/run`, `/exec` | `/run js console.log(6*7)` or `/run python print(2**10)` runs local code (`js/evelyn_code_exec.js`). `/exec <question>` turns on the multi-turn code tool inside `/agent`. |
| `/ctx`, `/holes`, `/learn` | `/ctx auto` fits free memory. `/ctx 300k` or `/ctx 1m` asks for a long window and spills cold pages. `/holes file.js` fills typed holes through the local model. `/learn kids` explains how she runs, offline. |

Train on the CPU with `node js/evelyn_train.js`. The full suite is `node tests/run_all.js`. Optional GPU and Colab recipes are in [`HOW_TO_MAKE_EVELYN.md`](HOW_TO_MAKE_EVELYN.md) and `tools/colab_train_tlora.ipynb`. A large download waits until `EVELYN_DATA_DISK` names a disk. Book and Bible cinema is `js/evelyn_book_cinema.js` and `node tools/compile_book_cinema.mjs`. The studio bridge is `js/evelyn_studio_bridge.js`. Data filtering is `python tools/prepare_75_25_data.py`.

## Disclaimer: no warranty, no protection

I offer no warranty of any kind, and no protection of any device that runs this software. You run it at your own risk. I am not responsible for any damage, data loss, crash, security problem or other harm to a computer, a phone, a network or anything connected to them, nor for any result the software produces. This includes the old machines Evelyn is written for, the code the optional language-model loop generates and runs, and the commands, scripts and test programs in this folder. Back up what matters first, run the code loop's generated programs only in a sandbox, and read what a script does before you run it. [LICENSE](LICENSE) has the full terms; this paragraph adds to them and does not replace them.

## Zero dependencies first (owner, 2026-11-24, HARD)

Every function in this folder works with no packages, no model server and no GPU toolkit. The JavaScript edition is plain ES5: open `js/index.html` from a file, or run `node`, and the library, the `ROY3` engine, training (`js/evelyn_train.js`), `.tlora` cartridges and the browser store all run. A graphics card in the browser is used only when the page already has WebGPU; otherwise the same call uses the CPU. Python trainers (`tools/train_roy3.py`, `tools/train_pxl1.py`, `tools/train_lora_rlvr.py`) and a local llama-server are optional faster paths. They write the same files the standalone code reads. The project-wide wording is in `CLAUDE.md` ("Every function works with no dependencies first").

| Folder | Edition | Runs on |
| --- | --- | --- |
| `js/` | JavaScript (ES5, no dependencies) | any browser from a file, or Node |
| `c/` | C (C89 style) | any C compiler; written with old DOS compilers in mind |
| `basic/` | BASIC (QuickBASIC dialect, FreeBASIC `-lang qb`) | FreeBASIC, including DOS and Raspberry Pi targets |

The JavaScript edition is the reference. C and BASIC are checked against it.

## What is in it

- **Library.** Text is 16-bit LZW, stored as base64, indexed by word. `LIBRARY.EVL` is the file all three editions read and write. Sixteen facts are built in, and any `.txt` can be added. BASIC holds 1000 entries and a dictionary of 4095 codes.
- **Neural engine.** A `TNY2` reader (4 layers of width 96 for a real `TINY.BIN`) with an 8-bit KV cache. It answers one character at a time. `KV21` moves a cache from one model to another. No trained `TINY.BIN` shipped here, so the tests use generated weights.
- **`ROY3`.** The later weight file: rotary attention, assistant heads, optional looped depth and `KV31` snapshots. `Tiny2Model` refuses a `ROY3` file. `Roy3Model` and `BinRegistry` read it. The first four bytes decide the format.
- **Learner profile.** Reading, audio, doing or mixed style, points, topics and the adventure state. `USER.CFG`.
- **Tutor.** Arithmetic is answered directly. Anything else is looked up in the library, shaped to the learner, and joined with the neural text when a model is loaded.
- **Adventure.** Four rooms, one puzzle each. A solved puzzle awards the points its reward text names (20, 20, 20 and 50).
- **Coding lab.** `LET`, `PRINT`, `IF..THEN`, `REPEAT`/`END`, `MOVE`, `TURN`, `CLEAR` on a 12 by 12 turtle grid, stopping after 500 steps.
- **JavaScript and C extras.** Several shelves searched together, a checker that rejects a number the sources do not hold, a 12-byte game packet, a bot packet, and an integer dot product for weak CPUs.

| Part | JS | C | BASIC |
| --- | --- | --- | --- |
| Library, `TNY2` greedy answers, profile, tutor, adventure, coding lab | yes | yes | yes |
| Sampling, `KV21` export, several shelves, packets, integer dot | yes | yes | no (a primed prefix stands in for `KV21`) |
| Layer streaming, browser page, Caldarium, pets, Lab | yes | no | no |

## Running it

```powershell
node js\evelyn_cli.js                      # terminal
start js\index.html                        # browser, nothing to install
c\build.bat ; c\out\evelyn.exe             # C, Visual Studio compiler (or: make -C c)
node tests\qbi.js basic\evelyn.bas         # BASIC in the bundled interpreter
basic\build.bat ; basic\evelyn.exe         # BASIC with FreeBASIC (fbc on the PATH)
```

All three programs take the same commands: a question, `/mode R|A|D|M`, `/adv`, `/code LET a=4;PRINT a*a`, `/profile` and `/quit`. Pass a `.BIN` to load a `TNY2` model, and any other file to add it to the library. Use the programs as a library with `require` or a script tag (JavaScript) or `evelyn.h` (C).

## Layer streaming and speed (JavaScript)

`js/evelyn_stream.js` runs a `TNY2` file one layer at a time, the same idea as [AirLLM](https://github.com/lyogavin/airllm) (Apache-2.0) with none of its code (`CREDITS.md`). A layer comes from memory (`resident`), from the file buffer when asked (`slice`) or from a fetcher such as IndexedDB (`prefetch`). The streamed text and every cache byte match `Evelyn.Tiny2Model` (`js/test/evelyn_stream_tests.js`, including the real `TINY.BIN` shape of 381,808 bytes). For that shape one layer is 89,728 bytes. Slice mode saves no memory, because the file buffer is already whole. The saving is a shard source: one layer in flight is 215,024 bytes against 484,208 for the whole file plus caches. `SovereignManifest` pins a CRC32 on every layer. `OffsetShelfStore` keeps the search index in memory and reads entry text by byte offset.

Speed work on 2026-11-23 rewrote the LZW compressor (about 7 to 13 times on the measured texts), base64, the coding lab, library search, the number checker and the second feed-forward product, and kept a change only when it was faster and the bytes still matched. The number checker was changed on purpose: a draft that says 100 against a source that says 1000 is refused. The integer engine (`js/evelyn_potato.js`) stays optional and off. On a current JIT it is slower, and it moves scores, so C and BASIC cannot match it. Unrolling the matrix product by four was slower on a current JIT and was left out. No old machine, old browser or trained `TINY.BIN` was timed, so a claim about a 1995 computer is a reading of the interpreter-only run. Run `node tests\bench_evelyn.js` and `node js\test\evelyn_fast_tests.js`.

## Working with a local model

Evelyn can stand in front of a language model on the same machine that speaks the OpenAI chat format (llama-server, LM Studio, Ollama). Nothing is sent except to the address you give, and nothing here starts or stops the server.

| File | Role |
| --- | --- |
| `js/evelyn_inkling_agent.js` | Shelf search, then the model at effort `low` when excerpts were found and `medium` when none were. Every number must be a whole number of the excerpts or of the question. One repair, then the shelf text. A sum of two whole numbers is answered with no model call. Parentheses, decimals and nesting up to 20 are included. |
| `js/evelyn_cascade.js` | A small model holds role caches (`ROUTE:`, `KEYWORDS:`) as `KV21` snapshots. The gap between the best and second letter picks the effort. An unsure router gets `medium`. |
| `js/evelyn_gguf_driver.js` | llama-server: a grammar from the shelf ids that were found, a cut when a stretch repeats, a shelf read ahead while the model thinks, and slot checkpoint / rewind. |
| `js/evelyn_inkling_codeloop.js` | For a coding task: search the notes, ask the model, run the code, send the exact errors back. Graphics tasks (`graphics: true`) may take 8 repairs. The same errors twice ends the loop. |
| `js/evelyn_llm.js` | The same agent in the terminal and in the page, including Qwen, Nemotron and placeholder Muse effort fields. |
| `js/evelyn_skills.js` | Triggers, invariants, BM25 shelves with a CRC32 on every card, and `SKILL.md` loading. |
| `js/evelyn_registry.js` | Tiers `potato`, `standard`, `workstation`, and `BinRegistry` for a role `.bin`. No trained role `.bin` ships. |
| `js/evelyn_mdl.js` | Three description-length scores. Ideas from Ryan Greene, *Compression and Intelligence* (2026); no source copied. |

```powershell
node js\evelyn_cli.js --llm http://127.0.0.1:1234 --llm-model thinkingmachines/inkling-2-mini
```

`/llm` lists models. `/agent <question>` answers from the library and checks numbers. `/write <task>` runs the code loop in a vm with no `require`, no `process` and a 3 second limit. `/bins` shows which pack file each role resolves to. `/ring <query>` reads a shelf through the rotating lock. Options: `--llm-preset` (`llama.cpp`, `lmstudio`, `ollama`, and the local presets `atomic-engine`, `atomic-cuda`, `magnitude`, `kintsugi`, `l0xre`), `--backend`, `--effort`, `--no-notes`, `--no-skills`, `--skill <SKILL.md>`, `--pack <manifest.json> --tier`, `--bin`. LM Studio's server must be started by you (default port 1234). A page opened as a file reaches the server only when the server allows cross-origin requests. llama-server does. LM Studio needs **Enable CORS**. Tab 4 of `js/index.html` is this agent. The page's own code check parses and looks for the function name. **Run in sandbox** runs the last code in a hidden frame with no network and a 3 second limit.

**What the Inkling runs showed (2026-11-23, Inkling 2 Mini Q4_K_M, RTX 3090, small samples).** A repair loop with notes passed the three.js scene checks in 6 of 6 runs and used fewer tokens than one high-effort draft (3 of 6). The notes were written by the same hand as the checks, so that shows retrieval when the right note exists. Skill setups were slower, and they were the ones whose passing scenes also cleared the visual checks, because their checker runs those checks and sends the errors back. At 102,400 tokens, a haystack of 2,700 invented records and Evelyn's shelf search both found 6 of 6 needles. The shelf path sent about 194 prompt tokens; the whole pile sent about 84,000, and its first question took 238 seconds. A small `TINY.BIN` trained as a router and expander did not earn a cascade: the expander made shelf search worse on questions written to avoid the notes' own words. The full tables, the eight side-by-side GIFs and the `results.json` schema (through schema 4) are in [`results/skills_bench_2026-11-23/README.md`](results/skills_bench_2026-11-23/README.md) and in `README_FULL.md`. `node tests/check_bench_results.js` checks that a log agrees with the runner. It does not judge the pictures or the answers.

A DSpark drafter exists for this tokenizer. Published DSpark numbers for it are Apple Silicon Metal. Windows CUDA on the RTX 3090 is unmeasured.

## Training your own Echoes

Plain ES5, in Node and in a page opened from a file. Tests live in `js/test/evelyn_phase2_tests.js` and `js/test/evelyn_upgrade_tests.js`. The Echoes tab of `js/index.html` trains in the page.

```powershell
node js\evelyn_train.js --builtin-demo echo.roy3 --D 24 --L 2 --H 4 --HID 48 --epochs 40
node js\evelyn_train.js --builtin-demo echo_loop.roy3 --train-loops 2 --epochs 25
node js\evelyn_train.js --builtin-demo echo_best.roy3 --loop-test --loop-max 4 --epochs 15
node js\evelyn_train.js pairs.jsonl out.bin --format tny2 --D 32 --L 2 --H 4 --HID 64 --epochs 60
```

A row is `{"prompt": "RT:make a bouncing ball for a child", "target": "LOW|KIDS|JSVIDEO", "heads": [0.25, 1, 1, 0, 0]}`. `tools\train_roy3.py` is the optional PyTorch route to the same `ROY3` file. On this machine the 20-row starter set (width 24, 2 layers, 40 epochs) trained in about 4 seconds to 18,392 bytes and, after int8 rounding, wrote the right target on all 20 rows it was trained on. That checks the format, the back-propagation and the quantisation.

A `.tlora` cartridge is a side branch, magic `TLRA`, computed as `y = Wx + scale * B(Ax)` beside frozen int8 weights. `exportBinary()` can still fold adapters into the base file. `js/train_webgpu.html` trains a small adapter on WebGPU when the browser has it, and with the same JavaScript when it does not.

Looped depth (`--train-loops N`, Universal Transformer style) unrolls the same layers N times with shared weights. The header stores N. `model.setInferenceLoops(n)` can drop to fewer loops on a weak machine, or add a contractive pass, with no retraining. Bare-metal C (`c/out/evelyn_metal.exe`) executes `FLAG_LOOP` and `FLAG_LOOPX`. `TNY2` stays one pass.

**Shelves on disk** (`js/evelyn_lock_ring.js`) are `.eshf` files: a 128-bit hash per entry, the BM25 index, and text that is never loaded whole. Each slice is CRC32-checked. A ring of 64-byte slots can read on a second core. `tools\compile_eshf.js` builds one from the `.txt` shelves.

**Cartridges** (`js/evelyn_cartridges.js`) are a domain times an audience (`kids`, `teens`, `adults`). One shared model keeps a cache snapshot per pair. Switching copies the snapshot and rotates a 64-bit lock (about 0.03 ms on the small model here). Built in: `js-graphics-video` (deterministic three.js scenes, checked for wall-clock time, unseeded `Math.random`, `requestAnimationFrame` and DOM calls), `coding-foundations`, and `papercraft` (matte card dioramas; ideas from `xikhar/papercraft`, MIT, no code copied).

The rotating lock is a retrieval structure. It does not make a language model faster. No trained `ROY3` router has been compared again with shelf search on questions it was not trained on.

## How old a machine can run it

No machine older than a current PC was used for any test. "Written for" comes from the language features the code uses. It is a design floor.

| Edition | Written for | Actually run |
| --- | --- | --- |
| JavaScript, in a browser | About 2011 to 2012: Internet Explorer 10, Firefox 15, Chrome 9, Safari 5.1, Android 4.0. ES5, typed arrays and `DataView`. Opened from a file. | Brave (current) |
| JavaScript, in Node | Any Node with typed arrays. No packages. | Node 25 |
| C | Any C89 compiler with a 32-bit `unsigned long` and IEEE `float`. Written with Turbo C and other DOS-era compilers in mind. | Visual Studio `cl` only. gcc, Turbo C and DOS were not tried |
| BASIC | FreeBASIC `-lang qb` for DOS, Windows, Linux and Raspberry Pi. The model tables are about 700 KB, so more than the 640 KB of plain DOS, which means the 32-bit DOS target (a 386 or later). | `tests/qbi.js` only. FreeBASIC was not installed |
| Layer streaming | The same JavaScript floor, plus `Date.now` and `Object.create`. | Node 25 |

Still open: a C build of layer streaming, BASIC streaming, and a run on a real old browser or a real DOS machine.

## Tests, and what was checked

```powershell
node tests\run_all.js
```

That runs, in order: generated files are current, BASIC names avoid keywords, no stray control characters, the JavaScript unit tests (streaming, Inkling mock server, memory budget, upgrade and phase 2, speed parity, MDL, skills, the missing-feature lessons), a short benchmark, the BASIC interpreter, the C build and unit tests, cross-edition conformance, and the three command-line programs.

`tests/conformance.txt` is 228 commands. JavaScript and C agreed on 1135 output lines here, and BASIC agreed on the 1011 core lines, with byte-identical `LIBRARY.EVL`, `USER.CFG` and `KV21` files. Score lines may differ in the sixth decimal. Planted faults (a ranking weight, KV rounding, a C note frequency, a BASIC rounding rule) were each reported by at least one test.

Checked on this machine: the JavaScript edition in Node 25 and in a real browser; the C edition with Visual Studio's `cl`; the BASIC edition in `tests/qbi.js`; the Caldarium's Node suites and a Brave pass of the concourse. The C Makefile targets gcc with `-std=c89 -pedantic`, and that compiler was not here. The Arduino sketch was not compiled. The robot bridge never touched hardware. Speech was not listened to. No phone, old browser or real `TINY.BIN` was used. When a `TINY.BIN` is available, run the same question through `TINY.EXE` and `node js\evelyn_cli.js --bin TINY.BIN`.

## Design decisions

The three editions share these rules so the tests can demand exact answers.

- The namespace is `Evelyn`. In a browser, `Oasis` stays as an alias.
- In a browser the profile and library live in `localStorage`. Node uses a folder (`Storage.useDirectory`), because Node 25 warns when its global `localStorage` is touched.
- Library search lists higher scores first and, on a tie, the lower entry number. The multi-shelf checker ignores `[shelf#id]` tags. With the tags counted, almost every answer was rejected.
- `bestLearnedMode` returns the current mode when no mode has a count yet.
- The coding lab accepts `=` and `==`, ignores case in names, joins strings with `+`, and prints numbers with at most six decimals.
- The `KV21` header is width, then layers, then length. `Tiny2Model.prime(text)` stays in the cache and can be imported by another model, which continues where the first stood.
- Layer streaming matches `Tiny2Model` letter for letter, so a machine that cannot hold the whole weight file can still use it.
- The micro game demo (a Verlet rope and bots that evolve on the CPU) is `caldarium/game_engine_demo.html`, JavaScript only.

## Folders

```
js/         evelyn_core.js  evelyn_stream.js  evelyn_roy3.js  evelyn_train.js  evelyn_cli.js  index.html  test/
c/          evelyn.h  evelyn.c  evelyn_cli.c  evelyn_proto.c  build.bat  Makefile
basic/      the QuickBASIC edition, evelyn.bas, evelyn_proto.bas, build.bat
caldarium/  concourse, 78 games, DritchChum loft, Lab, book games
kaizos/     unrooted Android / Linux shell kit
tools/      gen_data.js  gen_decl.js  compile_eshf.js  train_roy3.py  and the other trainers
tests/      run_all.js  bench_evelyn.js  run_conformance.js  conformance.txt  qbi.js
```

`evelyn_data.h` and `evelyn_data.bi` are generated from `js/evelyn_core.js` by `node tools\gen_data.js`. `evelyn_decl.bi` is generated by `node tools\gen_decl.js`. After a fact, a room or a procedure header changes, run both. `run_all.js` fails when they are stale. The file-by-file map of the architecture-guide modules is in `README_FULL.md`.

## How to make Evelyn

Handbook: [`HOW_TO_MAKE_EVELYN.md`](HOW_TO_MAKE_EVELYN.md). Interactive lab, opened from a file and linked from Play Studio: [`js/how_to_make_evelyn.html`](js/how_to_make_evelyn.html).

| Module | Role |
| --- | --- |
| `js/evelyn_infer_engine.js` | KV and roofline math, paged attention with copy-on-write and hot, warm and cold pages, continuous batching, chunked prefill |
| `js/evelyn_ai_gateway.js` | Cost per million tokens, latency percentiles, a scale hint, a semantic cache, rate limit, fallback and a chaos switch |
| `js/test/test_infer_gateway.js` | Unit tests, also a step of `node tests/run_all.js` |

The architecture-guide modules are plain ES5 beside `js/`. Open the matching `bench_*.html`, `test_*.html` or `affect_lab.html` from a file. They are not wired into the Caldarium or the store theme.

| Group | What it is |
| --- | --- |
| Manuals and training | Multi-book forge and continual Echo training. JavaScript is the default. PyTorch is optional (`evelyn_manual_forge.js`, `evelyn_continual_train.js`, `tools/train_roy3.py`). |
| CPU turbo | WASM SIMD, a mirror-folded ternary path, subwords, speculative draft, a hardware probe, and an optional `127.0.0.1` bare-metal `ROY3` daemon (`c/out/evelyn_metal.exe`) with an ES5 fallback. |
| Sovereign Trinity | Kaizo, **CandOR** and Evelyn permutations, an adaptive hub, the OmniLink salvage reprogrammer (USB, serial, parallel, IR, radio) and a 1-to-10 grader. |
| Invention | A dual-phase invent loop, score shapers and an induced syntax (`evelyn_invention_loop.js`). |
| Frontier | MCP opcodes, a neural MMU, an HDC world, an affect coach, a worker swarm, a Code Mode sandbox and MemT loop memory. |
| Lessons added the same day | Spatial hash and flocking, PBR map math, a Big-O lesson, a toy predictive-coding loop, a steerable text world, a reflection cartridge, a pinned charter, a 16-level roadmap, a learned index, a hot path that switches on only when every replay matches and is faster, kernel tile search that must stay bit-identical, session-hot keys that cold lookahead cannot evict, a sandbox shield that stays off when a known-good call fails, and execution-verified consensus. |
| Phone-cluster mechanisms | `js/evelyn_phoneborg_ark.js` and `c/evelyn_cpuid.c`: clean-room notes from phoneborg (Apache-2.0, no Go copied) for an old Android phone or TV box. Real phones were not measured on this PC. |

Left out on purpose: editing refusal tokens into compliance tokens, a live kernel exploit shield, and third-party weight files inside the repo. Presets `magnitude`, `kintsugi` and `l0xre` name local servers the owner starts. Their weights are not in this folder, and they are unmeasured here until those servers run.

## File formats

- **`TNY2`**: magic `TNY2`, then width, layers, heads and hidden size as 16-bit numbers; the token table (97 rows), the position table (128 rows); for each layer the gains, the q, k, v and o tables, the gains and the two feed-forward tables; then the final gains. A row is a 32-bit float scale and one signed byte per column. Little endian.
- **`KV21`**: magic `KV21`, then width, layers and length as 16-bit numbers; for each layer and position the key scale, the key bytes, the value scale and the value bytes.
- **`ROY3`**: a 24-byte header (vocabulary, context length, width, layers, heads, feed-forward size, a rotary-position flag and a count of assistant outputs) and the weight layout written at the top of `js/evelyn_roy3.js`. Looped depth sits in the flags.
- **`LIBRARY.EVL`**: one line per entry, `topic TAB category TAB fact TAB example`. The fact and the example are base64 of the LZW codes.
- **`USER.CFG`**: `KEY=value` lines (`NAME`, `MODE`, `PACE`, `XP`, `FB`, `ROOM`, `SOLVED`, `INV`, `MASTERED`, `RECENT`). Lists are joined with `|`.
- **Game packet**: player, buttons, sequence (16 bits), then x, y (units of 1/16) and vx, vy (units of 1/256) as signed 16-bit numbers. **Bot packet**: weight count (16 bits), a 32-bit float scale, one signed byte per weight.
- **`.tlora`**: magic `TLRA`. **`.eshf`**: the on-disk shelf (hashes, BM25, CRC32 slices).

## The Caldarium

`caldarium/` is a second, browser-first JavaScript stack. It is ES5, with no dependencies, and it is separate from the `js/` reference edition (its own backend, IndexedDB shelves, a Worker `TNY2`). Open `caldarium/evelyn_concourse.html` from a file.

It holds the playable hub (15 doors, 78 cartridges, decks of 24), a voice filter, a director for camera and world state, a robot simulator with a safety governor, CRC envelopes and a charter gate, and the Lab: game X-ray (NES through PS2, on files the learner picks; no ROMs ship), an asset studio and IPS patcher, a CPU z-buffer and `.OBJ` viewer, SQL and a code check, and book games. The one module that can run a program is `evelyn_bridge.js`. It binds only to `127.0.0.1`, opens a port only when started as `node evelyn_bridge.js`, and checks a per-start token, Host, Origin and the workspace path.

**DritchChums and Echoes** (owner ruling, 2026-11-22) are the pet-raising system of Scar Brand. "Echo" and "DritchChum" are two words for the same creatures and the same code (`EvelynChums`). By convention the nicer creatures are Echoes and the nastier ones DritchChums, and every pair can become friends (a shared meal, a story night, a storm shelter, and races or duels as friendly rivals). Pets are never humanoid women. Species come only from the `creature` records (111: 52 Echoes, 59 DritchChums). Stats (Stand, Reach, Glide, Keep, Hum) show as thread weight and colour. Nothing is hurt on screen. Three days without care releases a creature to its home. Kin inherit palette, stitch affinity and a 36-byte brain. A wrong care answer costs nothing. Generate the species file with `node tools/gen_chums.js`. The Scar Brand game copies it with that game's `tools/build_chums.js`.

**Book games** (`caldarium/evelyn_bookgames.js`) turn a book the learner already has (a `.txt`, pasted text, the archive or a shelf) into an ordinary `.cart.json` that the cartridge validator checks. Questions are cut from the book, the same seed makes the same game, and a filter keeps out violent words and anything the canon rules reject. Find it under Lab, Book Game.

Coding shelves (`tools/fetch_coding_refs.sh`, then `tools/build_shelves.js`) and the reading library (`tools/fetch_reading_refs.py`) are downloads. They are not part of this repository. Their licences are in `CREDITS.md`. Evelyn does not train on them.

`node tests/run_all.js` runs the Caldarium's Node suites, and `tests/check_caldarium_browser.py` drives the concourse in Brave (doors, cartridges, adopting an Echo and a DritchChum, the loft surviving a reload). Left unchecked: real console ROMs, real hardware, a phone, an old browser, a real `TINY.BIN`, and any C or BASIC edition of these modules.

Credits and licences are in `CREDITS.md`. Evelyn is under the MIT licence (`LICENSE`).
