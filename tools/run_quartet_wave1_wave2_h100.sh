#!/usr/bin/env bash
set -euo pipefail

# tools/run_quartet_wave1_wave2_h100.sh
# Executes the 6-Model 3-Loop (`trainLoops = 3`, Banach gamma = 0.75, VOCAB = 8192 BPE, kvHeads = 4)
# Sovereign Quartet Training Plan in two back-to-back simultaneous waves on 1 x Secure H100 SXM 80GB:
#   Wave 1 (Parallel): kaizo_60m.roy3 + phillips_pp_60m.roy3 + candor_60m.roy3 + evelyn_60m.roy3
#   Wave 2 (Parallel): kaizo_120m.roy3 + kaizo_245m.roy3

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="${OUT_DIR:-$ROOT_DIR/out_quartet_3loop_8k}"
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

T_START=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] STARTING SOVEREIGN QUARTET 3-LOOP 8K H100 RUN ==="
nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv

# Start lightweight 30-second GPU telemetry logger in background
(
  while true; do
    echo "[GPU $(date -u +%H:%M:%SZ)] $(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.free,temperature.gpu,power.draw --format=csv,noheader)" >> "$OUT_DIR/logs/gpu_telemetry.log"
    sleep 30
  done
) &
TELEM_PID=$!
trap 'kill $TELEM_PID 2>/dev/null || true' EXIT

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 1 LAUNCH: 4 x 60MB (3-Loop, 8k BPE) IN PARALLEL ==="
W1_START=$(date +%s)

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 8 --grad-accum 3 --grad-ckpt --seed 101 \
  > "$OUT_DIR/logs/kaizo_60m.log" 2>&1 &
PID_K60=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/phillips_pp_60m_train.jsonl "$OUT_DIR/phillips_pp_60m.roy3" \
  "${COMMON[@]}" --CTX 4096 --max-target-tokens 2800 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 12 --grad-accum 2 --grad-ckpt --seed 404 \
  > "$OUT_DIR/logs/phillips_pp_60m.log" 2>&1 &
PID_P60=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/candor_60m_train.jsonl "$OUT_DIR/candor_60m.roy3" \
  "${COMMON[@]}" --CTX 4096 --max-target-tokens 2800 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 12 --grad-accum 2 --grad-ckpt --seed 202 \
  > "$OUT_DIR/logs/candor_60m.log" 2>&1 &
PID_C60=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/evelyn_60m_train.jsonl "$OUT_DIR/evelyn_60m.roy3" \
  "${COMMON[@]}" --CTX 4096 --max-target-tokens 2800 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 12 --grad-accum 2 --grad-ckpt --seed 303 \
  > "$OUT_DIR/logs/evelyn_60m.log" 2>&1 &
PID_E60=$!

FAIL_W1=0
for pid_pair in "$PID_P60:phillips_pp_60m" "$PID_C60:candor_60m" "$PID_E60:evelyn_60m" "$PID_K60:kaizo_60m"; do
  pid="${pid_pair%%:*}"
  name="${pid_pair##*:}"
  if wait "$pid"; then
    sz=$(stat -c%s "$OUT_DIR/${name}.roy3")
    echo "[$(date -u +%H:%M:%SZ)] WAVE 1 DONE: ${name}.roy3 (${sz} bytes)"
  else
    echo "[$(date -u +%H:%M:%SZ)] ERROR: WAVE 1 FAILED on ${name}!"
    tail -n 40 "$OUT_DIR/logs/${name}.log" || true
    FAIL_W1=1
  fi
done

if [ "$FAIL_W1" -ne 0 ]; then
  echo "WAVE_1_FAILED"
  exit 1
fi

W1_END=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 1 COMPLETE IN $((W1_END - W1_START))s ==="

if [ -d "/runpod-volume" ]; then
  cp -f "$OUT_DIR"/*_60m.roy3 "$VOL_MIRROR/"
  cp -f "$OUT_DIR/logs"/*.log "$VOL_MIRROR/logs/"
fi

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 2 LAUNCH: kaizo_120m.roy3 + kaizo_245m.roy3 IN PARALLEL ==="
W2_START=$(date +%s)

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1024 --L 15 --H 16 --HID 2816 \
  --lr 1.6e-3 --muon-lr 0.012 --batch 8 --grad-accum 3 --grad-ckpt --seed 1201 \
  > "$OUT_DIR/logs/kaizo_120m.log" 2>&1 &
PID_K120=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1280 --L 18 --H 20 --HID 3584 \
  --lr 1.3e-3 --muon-lr 0.010 --batch 6 --grad-accum 4 --grad-ckpt --seed 2451 \
  > "$OUT_DIR/logs/kaizo_245m.log" 2>&1 &
PID_K245=$!

FAIL_W2=0
for pid_pair in "$PID_K120:kaizo_120m" "$PID_K245:kaizo_245m"; do
  pid="${pid_pair%%:*}"
  name="${pid_pair##*:}"
  if wait "$pid"; then
    sz=$(stat -c%s "$OUT_DIR/${name}.roy3")
    echo "[$(date -u +%H:%M:%SZ)] WAVE 2 DONE: ${name}.roy3 (${sz} bytes)"
  else
    echo "[$(date -u +%H:%M:%SZ)] ERROR: WAVE 2 FAILED on ${name}!"
    tail -n 40 "$OUT_DIR/logs/${name}.log" || true
    FAIL_W2=1
  fi
done

if [ "$FAIL_W2" -ne 0 ]; then
  echo "WAVE_2_FAILED"
  exit 1
fi

W2_END=$(date +%s)
TOTAL_SEC=$((W2_END - T_START))
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 2 COMPLETE IN $((W2_END - W2_START))s (TOTAL ${TOTAL_SEC}s) ==="

cp -f "$TOK" "$OUT_DIR/quartet_vocab8192_bpe.json"
if [ -d "models/quartet_3loop_8k" ]; then
  cp -f models/quartet_3loop_8k/*.eshf "$OUT_DIR/" 2>/dev/null || true
fi

if [ -d "/runpod-volume" ]; then
  cp -rf "$OUT_DIR"/* "$VOL_MIRROR/"
fi

# Create fast uncompressed tar bundle of .roy3 binaries + logs + shelves for single-stream scp download
tar -cf "$ROOT_DIR/quartet_3loop_8k_results.tar" -C "$OUT_DIR" .
ls -lh "$OUT_DIR"/*.roy3 "$ROOT_DIR/quartet_3loop_8k_results.tar"
echo "ALL_6_MODELS_COMPLETE_OK total_sec=${TOTAL_SEC} wave1_sec=$((W1_END - W1_START)) wave2_sec=$((W2_END - W2_START))"
