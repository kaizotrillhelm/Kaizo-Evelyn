#!/usr/bin/env bash
set -euo pipefail

# tools/run_kaizo_waves_h100.sh
# Runs 100%-WorldViewer-Mastery (all 1,475 .js modules) Kaizo 3-Loop 8k-BPE models on Secure H100 SXM 80GB:
#   1. Launches kaizo_60m.roy3 immediately alongside finishing Wave-1 non-JS models (phillips_pp_60m, candor_60m, evelyn_60m)
#   2. Waits for all 4 Wave-1 60MB models (63,261,514 bytes each)
#   3. Launches Wave-2 kaizo_120m.roy3 (123,575,562 B) + kaizo_245m.roy3 (246,724,874 B) simultaneously in parallel
#   4. Mirrors all 6 models + logs + .eshf shelves to /runpod-volume and builds /workspace/quartet_3loop_8k_results.tar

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
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] LAUNCHING KAIZO 60MB (1,475-FILE WORLDVIEWER MASTERY, 3-LOOP, 8K BPE) ==="

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 768 --L 12 --H 12 --HID 2048 \
  --lr 2.0e-3 --muon-lr 0.014 --batch 12 --grad-accum 2 --grad-ckpt --seed 101 \
  > "$OUT_DIR/logs/kaizo_60m_1475.log" 2>&1 &
PID_K60=$!

echo "Waiting for Kaizo 60MB (PID $PID_K60) and any active Wave-1 non-JS 60MB jobs (PIDs 846, 847, 848)..."
if wait "$PID_K60"; then
  cp -f "$OUT_DIR/logs/kaizo_60m_1475.log" "$OUT_DIR/logs/kaizo_60m.log"
  echo "[$(date -u +%H:%M:%SZ)] kaizo_60m.roy3 COMPLETE ($(stat -c%s "$OUT_DIR/kaizo_60m.roy3") bytes)"
else
  echo "[$(date -u +%H:%M:%SZ)] ERROR: kaizo_60m FAILED!"
  tail -n 50 "$OUT_DIR/logs/kaizo_60m_1475.log" || true
  exit 1
fi

while kill -0 846 2>/dev/null || kill -0 847 2>/dev/null || kill -0 848 2>/dev/null; do
  sleep 5
done

for m60 in kaizo_60m phillips_pp_60m candor_60m evelyn_60m; do
  if [ ! -f "$OUT_DIR/${m60}.roy3" ]; then
    echo "ERROR: Missing $OUT_DIR/${m60}.roy3 after Wave 1!"
    tail -n 40 "$OUT_DIR/logs/${m60}.log" || true
    exit 1
  fi
  sz=$(stat -c%s "$OUT_DIR/${m60}.roy3")
  echo "Verified Wave 1 ${m60}.roy3 = ${sz} bytes"
done

if [ -d "/runpod-volume" ]; then
  cp -f "$OUT_DIR"/*_60m.roy3 "$VOL_MIRROR/"
  cp -f "$OUT_DIR/logs"/*.log "$VOL_MIRROR/logs/"
fi

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 2 LAUNCH: kaizo_120m.roy3 + kaizo_245m.roy3 IN PARALLEL ==="
W2_START=$(date +%s)

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1024 --L 15 --H 16 --HID 2816 \
  --lr 1.6e-3 --muon-lr 0.012 --batch 12 --grad-accum 2 --grad-ckpt --seed 1201 \
  > "$OUT_DIR/logs/kaizo_120m.log" 2>&1 &
PID_K120=$!

python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m.roy3" \
  "${COMMON[@]}" --CTX 8192 --max-target-tokens 6000 --D 1280 --L 18 --H 20 --HID 3584 \
  --lr 1.3e-3 --muon-lr 0.010 --batch 8 --grad-accum 3 --grad-ckpt --seed 2451 \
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
    tail -n 50 "$OUT_DIR/logs/${name}.log" || true
    FAIL_W2=1
  fi
done

if [ "$FAIL_W2" -ne 0 ]; then
  echo "WAVE_2_FAILED"
  exit 1
fi

W2_END=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 2 COMPLETE IN $((W2_END - W2_START))s (KAIZO SCRIPT TOTAL $((W2_END - T0))s) ==="

cp -f "$TOK" "$OUT_DIR/quartet_vocab8192_bpe.json"
if [ -d "models/quartet_3loop_8k" ]; then
  cp -f models/quartet_3loop_8k/*.eshf "$OUT_DIR/" 2>/dev/null || true
fi

if [ -d "/runpod-volume" ]; then
  cp -rf "$OUT_DIR"/* "$VOL_MIRROR/"
fi

tar -cf /workspace/quartet_3loop_8k_results.tar -C "$OUT_DIR" .
ls -lh "$OUT_DIR"/*.roy3 /workspace/quartet_3loop_8k_results.tar
echo "ALL_6_MODELS_COMPLETE_OK"
