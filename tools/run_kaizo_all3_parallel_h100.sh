#!/usr/bin/env bash
set -euo pipefail

# tools/run_kaizo_all3_parallel_h100.sh
# Launches updated Kaizo 60MB + 120MB + 245MB (with 1,475 WorldViewer mastery + Rust/WASM ray/PT +
# Photoreal GLSL Raymarching/Volumetrics/Shaders + Durable Agent Harness) ALL THREE IN PARALLEL
# on a single Secure H100 SXM 80GB using matched effective batch=24 (6x4, 6x4, 4x6) for ~55 GiB peak VRAM.

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/workspace/out_quartet_3loop_8k"
VOL_MIRROR="/runpod-volume/quartet_3loop_8k_out"
mkdir -p "$OUT_DIR/logs"
if [ -d "/runpod-volume" ]; then
  mkdir -p "$VOL_MIRROR/logs"
fi

TOK="data/quartet_3loop_8k/quartet_vocab8192_bpe.json"
COMMON=(
  --tokenizer "$TOK"
  --VOCAB 8192
  --kv-heads 4
  --train-loops 3
  --banach-align
  --banach-gamma 0.75
  --banach-weight 0.03
  --relu2
  --optimizer muon
  --warmup-steps 120
  --decay-frac 0.50
  --ema 0.994
  --bf16
  --sdpa
  --z-loss 1e-4
  --epochs 6
  --val-frac 0.02
  --cuda-device 0
)

T0=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] LAUNCHING UPDATED KAIZO 60MB + 120MB + 245MB ALL 3 IN PARALLEL ==="

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 6 --grad-accum 4 --grad-ckpt --seed 101 \
  > "$OUT_DIR/logs/kaizo_60m_photoreal.log" 2>&1 &
PID_K60=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1024 --L 15 --H 16 --HID 2816 \
  --lr 1.6e-3 --muon-lr 0.012 --batch 6 --grad-accum 4 --grad-ckpt --seed 1201 \
  > "$OUT_DIR/logs/kaizo_120m_photoreal.log" 2>&1 &
PID_K120=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1280 --L 18 --H 20 --HID 3584 \
  --lr 1.3e-3 --muon-lr 0.010 --batch 4 --grad-accum 6 --grad-ckpt --seed 2451 \
  > "$OUT_DIR/logs/kaizo_245m_photoreal.log" 2>&1 &
PID_K245=$!

echo "Launched parallel PIDs: kaizo_60m=$PID_K60, kaizo_120m=$PID_K120, kaizo_245m=$PID_K245"

FAIL=0
for pid_pair in "$PID_K60:kaizo_60m" "$PID_K120:kaizo_120m" "$PID_K245:kaizo_245m"; do
  pid="${pid_pair%%:*}"
  name="${pid_pair##*:}"
  if wait "$pid"; then
    cp -f "$OUT_DIR/logs/${name}_photoreal.log" "$OUT_DIR/logs/${name}.log" 2>/dev/null || true
    sz=$(stat -c%s "$OUT_DIR/${name}.roy3")
    echo "[$(date -u +%H:%M:%SZ)] DONE: ${name}.roy3 (${sz} bytes)"
  else
    echo "[$(date -u +%H:%M:%SZ)] ERROR: FAILED on ${name}!"
    tail -n 40 "$OUT_DIR/logs/${name}_photoreal.log" || true
    FAIL=1
  fi
done

if [ "$FAIL" -ne 0 ]; then
  echo "PARALLEL_KAIZO_FAILED"
  exit 1
fi

T1=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] ALL 3 UPDATED KAIZO MODELS COMPLETE IN $((T1 - T0))s ==="

cp -f "$TOK" "$OUT_DIR/quartet_vocab8192_bpe.json"
if [ -d "models/quartet_3loop_8k" ]; then
  cp -f models/quartet_3loop_8k/*.eshf "$OUT_DIR/" 2>/dev/null || true
fi
if [ -d "/runpod-volume" ]; then
  cp -rf "$OUT_DIR"/* "$VOL_MIRROR/"
fi
tar -cf /workspace/quartet_3loop_8k_results.tar -C "$OUT_DIR" .
ls -lh "$OUT_DIR"/*.roy3 /workspace/quartet_3loop_8k_results.tar
echo "ALL_3_KAIZO_PHOTOREAL_COMPLETE_OK"
