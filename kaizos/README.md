# KaizOS Shell-First Kit (Unrooted Android / Termux & POSIX Linux)

Turns an old Android phone or tablet (no root, no PC, **0 MB of X11/desktop bloat**) or any Linux shell into **KaizOS**, where opening the terminal immediately gives command-line and touch-bar access to **Evelyn** and the Sovereign Quartet (**Kaizo**, **CandOR**, **Evelyn**, **Phillips++**).

## Footprint Modes

| Mode | Flag | Added Disk Space | What Runs |
| :--- | :--- | :--- | :--- |
| **Native C89 Ultra-Tiny** | `--c-only` | **< 10 MB** | Compiled `c/out/evelyn` + `LIBRARY.EVL` + touch keyboard bar |
| **KaizOS Standard (Default)** | `--lite` | **< 100 MB** | Node.js LTS + all `ROY3` (`.roy3` + `.tlora`) CLI & HTML Studios in Android's native browser |
| **Vulkan Compute** | `--gpu` | **~250 MB** | `--lite` + Snapdragon Adreno Turnip / Zink Vulkan compute (`~/.config/kaizos-gpu.sh`) |

## Quick Start (Termux from F-Droid)

```bash
termux-wake-lock
pkg upgrade -y
bash kaizos/kaizos-setup.sh -y
source ~/.bashrc
```

## Immediate CLI & On-Screen Touch Keyboard Access

- **Android On-Screen Touch Keyboard + Extra Keys Bar (`~/.termux/termux.properties`):**
  Android's built-in touch keyboard (swipe, voice mic, TalkBack/Braille) works out of the box, with a 2-row KaizOS touch bar mounted directly above it:
  - Row 1: `ESC`, `? Ask`, `Evelyn`, `/gui`, `UP`, `TAB`, `CTRL`
  - Row 2: `Kaizo`, `CandOR`, `Phillips++`, `/mode`, `LEFT`, `DOWN`, `RIGHT`
- **From any prompt:**
  - `evelyn` — launches the interactive Evelyn REPL (`js/evelyn_cli.js` or `c/out/evelyn` fallback).
  - `? how do I make oral rehydration salts` — answers in one shot directly in the terminal.
  - `dmesg | phillips -p "diagnose kernel log"` — pipes stdin into **Phillips++**.
  - `kaizo "three.js spinning crystal"` / `candor "what is gravity"` — invokes **Kaizo** or **CandOR** directly.
  - `kaizos-gui` (or `/gui` inside Evelyn) — starts `tools/evelyn_gui_server.js` and opens `js/evelyn_matrix_gui.html` in Android's built-in browser via `termux-open-url` with zero desktop/X11 install.
  - `bash ~/start-kaizos.sh` / `bash ~/stop-kaizos.sh` — runs Evelyn as a wake-locked background LAN/SSH Ark server.
