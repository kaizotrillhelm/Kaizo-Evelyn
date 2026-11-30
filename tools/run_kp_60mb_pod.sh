#!/usr/bin/env bash
# tools/run_kp_60mb_pod.sh
# Stage-2 (~57.73 MB Dense ROY3 Sweet-Spot) Parallel Trainer + Verbose GPU/Native Forensics
# for Kaizo (kaizo_60m.roy3) & Phillips++ (phillips_pp_60m.roy3).
# Writes durable checkpoints, per-epoch shards, full training logs, GPU SVD/Banach/Throughput telemetry,
# and GCC/G++/NASM compiler environment diagnostics to /runpod-volume/quartet_kp_60mb.
set -euo pipefail
export PYTHONUNBUFFERED=1

VOL_OUT="/runpod-volume/quartet_kp_60mb"
if [ ! -d "/runpod-volume" ]; then
  VOL_OUT="/workspace/quartet_kp_60mb"
fi
mkdir -p "$VOL_OUT" /workspace/kp60 /workspace/out

cd /workspace/kp60
tar -xzf /workspace/kp_60mb_bundle.tar.gz

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

{
  echo "=== STAGE-2 60MB KAIZO + PHILLIPS++ HOST ENVIRONMENT SNAPSHOT ==="
  date -u +"UTC_START=%Y-%m-%dT%H:%M:%SZ"
  uname -a
  lscpu | head -n 28 || true
  nvidia-smi || true
  "$PY_BIN" -c "import torch; print('PYTORCH:', torch.__version__, 'CUDA:', torch.version.cuda, 'GPUS:', torch.cuda.device_count(), [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])"
} | tee "$VOL_OUT/pod_environment_verbose.log"

NGPU=$("$PY_BIN" -c "import torch; print(torch.cuda.device_count())")
VRAM_GB=$("$PY_BIN" -c "import torch; print(int(torch.cuda.get_device_properties(0).total_memory // 1073741824))")

# Exact Stage-2 60MB ROY3 architecture & optimizer flags matching candor_60m.roy3 & evelyn_60m.roy3 byte-for-byte (57,727,818 bytes)
BATCH_SZ=32
GRAD_ACCUM=1
if [ "$VRAM_GB" -lt 30 ]; then
  BATCH_SZ=16
  GRAD_ACCUM=2
fi

STAGE2_FLAGS="--tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --VOCAB 1024 --CTX 2048 --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 --warmup-steps 120 --decay-frac 0.50 --ema 0.994 --bf16 --sdpa --z-loss 1e-4 --batch $BATCH_SZ --grad-accum $GRAD_ACCUM --epochs 6 --val-frac 0.03 --save-every 2"

cp -f data/quartet_60mb/quartet_60mb_vocab1024.json "$VOL_OUT/"
cp -f models/quartet_60mb/kaizo.eshf "$VOL_OUT/"
cp -f models/quartet_60mb/phillips_pp.eshf "$VOL_OUT/"

if [ "$NGPU" -ge 2 ]; then
  echo "[STAGE-2 60MB] Launching Kaizo (cuda:0) and Phillips++ (cuda:1) IN PARALLEL across 2 dedicated GPUs -> $VOL_OUT"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/kaizo_train.jsonl "$VOL_OUT/kaizo_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/kaizo_60m.ckpt.pt" --cuda-device 0 --seed 101 > "$VOL_OUT/kaizo_60m.log" 2>&1 &
  PID_K=$!
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/phillips_pp_train.jsonl "$VOL_OUT/phillips_pp_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/phillips_pp_60m.ckpt.pt" --cuda-device 1 --seed 404 > "$VOL_OUT/phillips_pp_60m.log" 2>&1 &
  PID_P=$!

  FAIL=0
  while kill -0 $PID_K 2>/dev/null || kill -0 $PID_P 2>/dev/null; do
    sleep 20
    echo "--- [60MB KP PROGRESS $(date -u +%H:%M:%S)] ---" | tee -a "$VOL_OUT/gpu_live_utilization.log"
    nvidia-smi --query-gpu=index,name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader >> "$VOL_OUT/gpu_live_utilization.log" 2>&1 || true
    for f in "$VOL_OUT/kaizo_60m.log" "$VOL_OUT/phillips_pp_60m.log"; do
      if [ -f "$f" ]; then
        echo "$(basename "$f"): $(tail -n 1 "$f")"
      fi
    done
  done
  wait $PID_K || FAIL=1
  wait $PID_P || FAIL=1
  if [ "$FAIL" -ne 0 ]; then
    echo "=== TRAINING JOB FAILED ==="
    tail -n 60 "$VOL_OUT/kaizo_60m.log" "$VOL_OUT/phillips_pp_60m.log"
    exit 1
  fi
elif [ "$VRAM_GB" -ge 45 ]; then
  echo "[STAGE-2 60MB] Launching Kaizo and Phillips++ IN PARALLEL on high-VRAM cuda:0 (${VRAM_GB}GB) -> $VOL_OUT"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/kaizo_train.jsonl "$VOL_OUT/kaizo_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/kaizo_60m.ckpt.pt" --cuda-device 0 --seed 101 > "$VOL_OUT/kaizo_60m.log" 2>&1 &
  PID_K=$!
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/phillips_pp_train.jsonl "$VOL_OUT/phillips_pp_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/phillips_pp_60m.ckpt.pt" --cuda-device 0 --seed 404 > "$VOL_OUT/phillips_pp_60m.log" 2>&1 &
  PID_P=$!

  FAIL=0
  while kill -0 $PID_K 2>/dev/null || kill -0 $PID_P 2>/dev/null; do
    sleep 20
    echo "--- [60MB KP PROGRESS $(date -u +%H:%M:%S)] ---" | tee -a "$VOL_OUT/gpu_live_utilization.log"
    nvidia-smi --query-gpu=index,name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader >> "$VOL_OUT/gpu_live_utilization.log" 2>&1 || true
    for f in "$VOL_OUT/kaizo_60m.log" "$VOL_OUT/phillips_pp_60m.log"; do
      if [ -f "$f" ]; then
        echo "$(basename "$f"): $(tail -n 1 "$f")"
      fi
    done
  done
  wait $PID_K || FAIL=1
  wait $PID_P || FAIL=1
  if [ "$FAIL" -ne 0 ]; then
    echo "=== TRAINING JOB FAILED ==="
    tail -n 60 "$VOL_OUT/kaizo_60m.log" "$VOL_OUT/phillips_pp_60m.log"
    exit 1
  fi
else
  echo "[STAGE-2 60MB] Launching Kaizo then Phillips++ sequentially on cuda:0 -> $VOL_OUT"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/kaizo_train.jsonl "$VOL_OUT/kaizo_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/kaizo_60m.ckpt.pt" --cuda-device 0 --seed 101 | tee "$VOL_OUT/kaizo_60m.log"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/phillips_pp_train.jsonl "$VOL_OUT/phillips_pp_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/phillips_pp_60m.ckpt.pt" --cuda-device 0 --seed 404 | tee "$VOL_OUT/phillips_pp_60m.log"
fi

echo "=== RUNNING ULTRA-VERBOSE 60MB GPU TELEMETRY & SVD/BANACH FORENSICS ==="
"$PY_BIN" -u tools/run_exhaustive_gpu_telemetry_60mb.py "$VOL_OUT" | tee "$VOL_OUT/gpu_telemetry_stdout.log"

echo "=== TRAINING & TELEMETRY SUMMARIES ==="
tail -n 10 "$VOL_OUT/kaizo_60m.log" "$VOL_OUT/phillips_pp_60m.log"
ls -lh "$VOL_OUT"/*.roy3 "$VOL_OUT"/*.eshf "$VOL_OUT"/*.json "$VOL_OUT"/*.log

tar -czf /workspace/kp_60mb_results.tar.gz -C "$VOL_OUT" \
  kaizo_60m.roy3 phillips_pp_60m.roy3 \
  kaizo_60m.log phillips_pp_60m.log \
  kaizo.eshf phillips_pp.eshf \
  quartet_60mb_vocab1024.json \
  runpod_60mb_gpu_exhaustive_telemetry.json \
  pod_environment_verbose.log gpu_live_utilization.log gpu_telemetry_stdout.log

cp -f /workspace/kp_60mb_results.tar.gz "$VOL_OUT/kp_60mb_results.tar.gz"
echo "[STAGE-2 60MB] KAIZO_AND_PHILLIPS_PP_60MB_COMPLETE_OK"
