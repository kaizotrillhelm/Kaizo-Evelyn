# Evelyn coding Echo — training commands

Non-held-out coding corpus + BPE vocab + ROY3 Echo for Evelyn.

**Session note (2026-11-23):** Cursor Shell was dead (Windows banner only), so `pairs.jsonl`, `corpus_texts.txt`, and a starter `vocab.json` (~656 tokens) were materialized under `data/coding_corpus/`. Re-run `train_coding_vocab.mjs` for BPE→2048, then `train_coding_echo_js.mjs` or `train_coding_echo.mjs` for a real `.roy3`.

**Held-out IDs (never as solutions):** `web_landing`, `web_dashboard`, `three_lighthouse`, `three_orrery`, `cube`, `solar`, `island`, `photo`.

## 1. Build corpus

```bat
cd /d E:\AtlantisHyperEngine\Evelyn_2026-11-22
node tools\build_coding_corpus.mjs
```

Writes:

- `data/coding_corpus/pairs.jsonl`
- `data/coding_corpus/corpus_texts.txt`
- `data/coding_corpus/build_meta.json`

## 2. Train BPE vocab (target 2048)

```bat
node tools\train_coding_vocab.mjs
```

Writes `data/coding_corpus/vocab.json` (`CodeSubwordTokenizer.toJSON()`).

## 3. Train coding Echo (PyTorch preferred)

Smoke first (small real `.roy3`):

```bat
node tools\train_coding_echo.mjs --smoke-only
```

Mid-size compare `trainLoops` 1 vs 2 (default when CUDA works):

```bat
node tools\train_coding_echo.mjs --skip-smoke
```

Full size (D=256 L=6 H=8 HID=768 CTX=1024 epochs=20):

```bat
node tools\train_coding_echo.mjs --full
```

Or one-shot wrapper:

```bat
tools\train_coding_echo.bat
powershell -File tools\train_coding_echo.ps1
```

### Direct PyTorch (with GPU arbiter)

Workload used: `llama_server` from `CalderaWorld_2026-10-24/data/gpu/gpu_policy.json` (GPU LLM slot; waits for ComfyUI on the 3090).

```bat
cd /d E:\AtlantisHyperEngine
node CalderaWorld_2026-10-24\tools\gpu_arbiter.mjs run llama_server -- python Evelyn_2026-11-22\tools\train_roy3.py Evelyn_2026-11-22\data\coding_corpus\pairs.jsonl Evelyn_2026-11-22\models\evelyn_coding_echo_loops1.roy3 --tokenizer Evelyn_2026-11-22\data\coding_corpus\vocab.json --max-target-tokens 256 --D 256 --L 6 --H 8 --HID 768 --CTX 1024 --epochs 20 --train-loops 1

node CalderaWorld_2026-10-24\tools\gpu_arbiter.mjs run llama_server -- python Evelyn_2026-11-22\tools\train_roy3.py Evelyn_2026-11-22\data\coding_corpus\pairs.jsonl Evelyn_2026-11-22\models\evelyn_coding_echo_loops2.roy3 --tokenizer Evelyn_2026-11-22\data\coding_corpus\vocab.json --max-target-tokens 256 --D 256 --L 6 --H 8 --HID 768 --CTX 1024 --epochs 20 --train-loops 2
```

Without arbiter:

```bat
cd /d E:\AtlantisHyperEngine\Evelyn_2026-11-22
python tools\train_roy3.py data\coding_corpus\pairs.jsonl models\evelyn_coding_echo_loops1.roy3 --tokenizer data\coding_corpus\vocab.json --max-target-tokens 256 --D 256 --L 6 --H 8 --HID 768 --CTX 1024 --epochs 20 --train-loops 1
```

Smoke dims:

```bat
python tools\train_roy3.py data\coding_corpus\pairs.jsonl models\evelyn_coding_echo_smoke.roy3 --tokenizer data\coding_corpus\vocab.json --max-target-tokens 128 --D 64 --L 2 --H 4 --HID 128 --CTX 256 --epochs 3 --train-loops 1
```

## 4. JS / CPU fallback (always available)

```bat
cd /d E:\AtlantisHyperEngine\Evelyn_2026-11-22
node tools\train_coding_echo_js.mjs
```

Uses `EvelynTrainer` with D=64 L=2 H=4 HID=128 CTX=256, `maxTargetTokens` 128, compares loops 1 vs 2.

## Outputs

| Path | Role |
|------|------|
| `models/evelyn_coding_echo.roy3` | Best Echo |
| `models/evelyn_coding_echo_vocab.json` | Vocab copy |
| `models/vocab.json` | Same vocab (loader-friendly name) |
| `models/evelyn_coding_echo_meta.json` | `trainLoops`, loss, dims, vocab size |
| `results/bench_4task_2026-11-23/training/` | Logs |

## Notes

- Prefer `node` / `python` from a working terminal if Cursor Shell only prints a Windows banner.
- `train_coding_echo.mjs` auto-falls back to the JS trainer when PyTorch fails (unless `--no-js-fallback`).
