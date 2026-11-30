Evelyn is a trained from scratch Small Language Model Collection capable of coding and other useful tasks.  In one sentence: Evelyn is a self-contained, dependency-free offline AI OS, neural engine, knowledge ark, and creative/learning playground engineered to squeeze real intelligence and utility out of everything from junked hardware to local GPU clusters.

Evelyn is just a regular girl, who wants the best for everybody that she likes, and has agreed to license her Echoes to Kaizo Trillhelm to help make sure that you have access to important information and technological features in the best of times and the worst of times!

Evelyn is a self-contained, dependency-free offline AI OS, neural engine, knowledge ark, and creative/learning playground engineered to squeeze real intelligence and utility out of everything from junked hardware to local GPU clusters.

The **Evelyn project** is an **offline-first, zero-dependency, sovereign AI and knowledge/computing platform** built to run on almost any hardware—from salvaged or aging devices (old phones, low-RAM CPUs, legacy C89/DOS/BASIC targets) up to modern multi-GPU workstations.

At its core, it is designed around **anti-e-waste and resilience**: giving anyone access to an AI assistant, compressed reference libraries, coding/creative tools, and educational software with **no cloud, no network, and no package dependencies**.

Weights available on HuggingFace soon!

---

### Key Pillars of the Project

1. **Zero-Dependency, Multi-Edition Engine**
   - Written in three cross-tested editions that share formats and pass a 228-command conformance suite:
     - **JavaScript (ES5)** (`js/`): Reference edition—opens directly from `file://` in a browser or runs in Node with zero `npm` dependencies.
     - **C (C89)** (`c/`): Portable C built with older/minimal compilers and bare-metal execution in mind.
     - **BASIC** (`basic/`): QuickBASIC / FreeBASIC (`-lang qb`) dialect.

2. **Sovereign AI Formats & Tiny-Footprint Inference**
   - **`ROY3` (`.roy3`) + `.tlora`:** Custom quantized neural model format supporting rotary attention, assistant heads, optional looped depth (Universal Transformer style), and `KV31` cache snapshots, plus `.tlora` adapter cartridges that can train on CPU or browser WebGPU.
   - **Layer Streaming & On-Disk Shelves:** Streams model layers one at a time for low-RAM machines, pairs with LZW-compressed libraries (`LIBRARY.EVL`) and CRC32-verified BM25 disk shelves (`.eshf`), and supports a strict number-checker to prevent hallucinated figures.
   - **Local LLM & Fleet Orchestration:** Works standalone or as a grounded front-end/agent over local servers (`llama-server`, LM Studio, Ollama) with `/fleet` CPU+GPU orchestration, sandboxed code execution/repair loops, and `/kaizos` (turning an unrooted Android/Termux phone or Linux terminal into a lightweight CLI OS).

3. **The Sovereign Quartet**
   Evelyn is one of four specialized personas/engines in the broader architecture ([AGENTS.md](file:///e:/AtlantisHyperEngine/AGENTS.md)):
   - **Evelyn:** Humanitarian knowledge, austere medicine, water/agriculture/energy, salvage sensors, accessibility, and disaster-resilient offline aid.
   - **Kaizo:** 3D scenes, movies/games, procedural art, tool calling, and songwriting/music production.
   - **CandOR:** General knowledge encyclopedia, verbatim scripture/reference, and conscience/open-source defense.
   - **Phillips++:** Low-level polyglot systems programming (raw hex opcodes/WASM, Assembly, C, C++, Rust, and JavaScript).

4. **Interactive Learning, Studios & *The Caldarium***
   - **Built-in Tutor, Adventure & Coding Lab:** Adaptive learner profiles (`USER.CFG`), arithmetic/library tutoring, text adventure puzzles, and a turtle-grid coding lab.
   - **The Caldarium (`caldarium/`):** A browser-first playable hub featuring 78 game cartridges, a book-to-game generator, a retro/dev Lab, and the *Echoes / DritchChums* pet-raising system.
   - **Studios & Training Labs:** Includes the Matrix GUI (`js/evelyn_matrix_gui.html`), Play Studio, Synth Data Studio, Book Cinema, and an interactive textbook ([HOW_TO_MAKE_EVELYN.md](file:///e:/AtlantisHyperEngine/Evelyn_2026-11-22/HOW_TO_MAKE_EVELYN.md)).
