#!/usr/bin/env bash
set -euo pipefail
export PYTHONUNBUFFERED=1

# Hard 60-minute container watchdog so zero runaway billing can ever occur
nohup bash -c 'sleep 3600 && kill -9 1' >/dev/null 2>&1 &

mkdir -p /workspace/trinity /workspace/out
cd /workspace/trinity
tar -xzf /workspace/trinity_bundle.tar.gz

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

echo "[TRINITY-20MB] Python: $PY_BIN"
"$PY_BIN" -c "import torch; print('GPUs:', torch.cuda.device_count(), [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])"

COMMON_FLAGS="--tokenizer data/trinity_20mb/trinity_20mb_vocab512.json --CTX 2048 --D 512 --L 8 --H 8 --HID 1536 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.5e-3 --muon-lr 0.016 --warmup-steps 50 --decay-frac 0.50 --ema 0.992 --bf16 --sdpa --z-loss 1e-4 --batch 24 --epochs 8 --val-frac 0.04"

NGPU=$("$PY_BIN" -c "import torch; print(torch.cuda.device_count())")

if [ "$NGPU" -ge 3 ]; then
  echo "[TRINITY-20MB] Launching KAIZO (cuda:0), CANDOR (cuda:1), and EVELYN (cuda:2) in PARALLEL..."
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/kaizo_train.jsonl  /workspace/out/kaizo_20m.roy3  $COMMON_FLAGS --cuda-device 0 --seed 101 > /workspace/out/kaizo_train.log  2>&1 &
  PID_K=$!
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/candor_train.jsonl /workspace/out/candor_20m.roy3 $COMMON_FLAGS --cuda-device 1 --seed 202 > /workspace/out/candor_train.log 2>&1 &
  PID_C=$!
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/evelyn_train.jsonl /workspace/out/evelyn_20m.roy3 $COMMON_FLAGS --cuda-device 2 --seed 303 > /workspace/out/evelyn_train.log 2>&1 &
  PID_E=$!

  FAIL=0
  while kill -0 $PID_K 2>/dev/null || kill -0 $PID_C 2>/dev/null || kill -0 $PID_E 2>/dev/null; do
    sleep 20
    echo "--- [PROGRESS $(date -u +%H:%M:%S)] ---"
    for f in /workspace/out/kaizo_train.log /workspace/out/candor_train.log /workspace/out/evelyn_train.log; do
      if [ -f "$f" ]; then
        echo "$(basename "$f"): $(tail -n 1 "$f")"
      fi
    done
  done
  wait $PID_K || FAIL=1
  wait $PID_C || FAIL=1
  wait $PID_E || FAIL=1
  if [ "$FAIL" -ne 0 ]; then
    echo "=== ONE OR MORE TRAINING JOBS FAILED ==="
    tail -n 40 /workspace/out/kaizo_train.log /workspace/out/candor_train.log /workspace/out/evelyn_train.log
    exit 1
  fi
else
  echo "[TRINITY-20MB] Launching KAIZO, CANDOR, and EVELYN sequentially on cuda:0..."
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/kaizo_train.jsonl  /workspace/out/kaizo_20m.roy3  $COMMON_FLAGS --cuda-device 0 --seed 101 | tee /workspace/out/kaizo_train.log
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/candor_train.jsonl /workspace/out/candor_20m.roy3 $COMMON_FLAGS --cuda-device 0 --seed 202 | tee /workspace/out/candor_train.log
  "$PY_BIN" -u tools/train_roy3.py data/trinity_20mb/evelyn_train.jsonl /workspace/out/evelyn_20m.roy3 $COMMON_FLAGS --cuda-device 0 --seed 303 | tee /workspace/out/evelyn_train.log
fi

echo "=== TRAINING SUMMARIES ==="
tail -n 6 /workspace/out/kaizo_train.log /workspace/out/candor_train.log /workspace/out/evelyn_train.log
ls -lh /workspace/out/*.roy3

tar -czf /workspace/trinity_20mb_results.tar.gz -C /workspace/out .
echo "[TRINITY-20MB] ALL_3_MODELS_COMPLETE_OK"
