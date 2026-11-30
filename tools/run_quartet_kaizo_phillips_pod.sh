#!/usr/bin/env bash
set -euo pipefail
export PYTHONUNBUFFERED=1

mkdir -p /workspace/quartet /workspace/out
cd /workspace/quartet
tar -xzf /workspace/quartet_kp_bundle.tar.gz

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

echo "[QUARTET-20MB] Python: $PY_BIN"
"$PY_BIN" -c "import torch; print('GPUs:', torch.cuda.device_count(), [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])"

COMMON_FLAGS="--tokenizer data/trinity_20mb/trinity_20mb_vocab512.json --CTX 2048 --D 512 --L 8 --H 8 --HID 1536 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.5e-3 --muon-lr 0.016 --warmup-steps 50 --decay-frac 0.50 --ema 0.992 --bf16 --sdpa --z-loss 1e-4 --batch 24 --epochs 8 --val-frac 0.04"

NGPU=$("$PY_BIN" -c "import torch; print(torch.cuda.device_count())")

if [ "$NGPU" -ge 2 ]; then
  echo "[QUARTET-20MB] Launching KAIZO v3 (cuda:0) and PHILLIPS++ (cuda:1) in PARALLEL..."
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/kaizo_train.jsonl       /workspace/out/kaizo_20m.roy3       $COMMON_FLAGS --cuda-device 0 --seed 101 > /workspace/out/kaizo_train.log       2>&1 &
  PID_K=$!
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/phillips_pp_train.jsonl /workspace/out/phillips_pp_20m.roy3 $COMMON_FLAGS --cuda-device 1 --seed 404 > /workspace/out/phillips_pp_train.log 2>&1 &
  PID_P=$!

  FAIL=0
  while kill -0 $PID_K 2>/dev/null || kill -0 $PID_P 2>/dev/null; do
    sleep 15
    echo "--- [PROGRESS $(date -u +%H:%M:%S)] ---"
    for f in /workspace/out/kaizo_train.log /workspace/out/phillips_pp_train.log; do
      if [ -f "$f" ]; then
        echo "$(basename "$f"): $(tail -n 1 "$f")"
      fi
    done
  done
  wait $PID_K || FAIL=1
  wait $PID_P || FAIL=1
  if [ "$FAIL" -ne 0 ]; then
    echo "=== ONE OR MORE TRAINING JOBS FAILED ==="
    tail -n 40 /workspace/out/kaizo_train.log /workspace/out/phillips_pp_train.log
    exit 1
  fi
else
  echo "[QUARTET-20MB] Launching KAIZO v3 and PHILLIPS++ sequentially on cuda:0..."
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/kaizo_train.jsonl       /workspace/out/kaizo_20m.roy3       $COMMON_FLAGS --cuda-device 0 --seed 101 | tee /workspace/out/kaizo_train.log
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/phillips_pp_train.jsonl /workspace/out/phillips_pp_20m.roy3 $COMMON_FLAGS --cuda-device 0 --seed 404 | tee /workspace/out/phillips_pp_train.log
fi

echo "=== RUNNING EXHAUSTIVE GPU TELEMETRY ON KAIZO v3 & PHILLIPS++ ==="
"$PY_BIN" -u tools/run_exhaustive_gpu_telemetry.py /workspace/out

echo "=== TRAINING & TELEMETRY SUMMARIES ==="
tail -n 6 /workspace/out/kaizo_train.log /workspace/out/phillips_pp_train.log
ls -lh /workspace/out/

tar -czf /workspace/quartet_kp_results.tar.gz -C /workspace/out .
echo "[QUARTET-20MB] KAIZO_AND_PHILLIPS_PP_COMPLETE_OK"
