#!/usr/bin/env bash
# tools/run_ec_60mb_pod.sh
# Stage-2 (~57.73 MB Dense ROY3 Sweet-Spot) Parallel Trainer for CandOR & Evelyn
# Writes durable checkpoints and final .roy3 models directly to /runpod-volume/quartet_60mb (with /workspace/out mirror).
set -euo pipefail
export PYTHONUNBUFFERED=1

VOL_OUT="/runpod-volume/quartet_60mb"
if [ ! -d "/runpod-volume" ]; then
  VOL_OUT="/workspace/quartet_60mb"
fi
mkdir -p "$VOL_OUT" /workspace/ec60 /workspace/out

cd /workspace/ec60
tar -xzf /workspace/ec_60mb_bundle.tar.gz

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

echo "[STAGE-2 60MB CANDOR+EVELYN] Python: $PY_BIN"
"$PY_BIN" -c "import torch; print('GPUs:', torch.cuda.device_count(), [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())], [round(torch.cuda.get_device_properties(i).total_memory/1073741824,1) for i in range(torch.cuda.device_count())])"

NGPU=$("$PY_BIN" -c "import torch; print(torch.cuda.device_count())")
VRAM_GB=$("$PY_BIN" -c "import torch; print(int(torch.cuda.get_device_properties(0).total_memory // 1073741824))")

# Stage-2 60MB ROY3 exact flags (VOCAB=1024, CTX=2048, D=768, L=12, H=12, HID=2048, kvHeads=4, trainLoops=2, Banach 0.75, ReLU^2)
STAGE2_FLAGS="--tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --VOCAB 1024 --CTX 2048 --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 --warmup-steps 120 --decay-frac 0.50 --ema 0.994 --bf16 --sdpa --z-loss 1e-4 --batch 32 --epochs 6 --val-frac 0.03 --save-every 2"

cp -f data/quartet_60mb/quartet_60mb_vocab1024.json "$VOL_OUT/"
cp -f models/quartet_60mb/candor.eshf "$VOL_OUT/"
cp -f models/quartet_60mb/evelyn.eshf "$VOL_OUT/"

DEV_CANDOR=0
DEV_EVELYN=0
if [ "$NGPU" -ge 2 ]; then
  DEV_EVELYN=1
fi

if [ "$NGPU" -ge 2 ] || [ "$VRAM_GB" -ge 40 ]; then
  echo "[STAGE-2 60MB] Launching CandOR (cuda:$DEV_CANDOR) and Evelyn (cuda:$DEV_EVELYN) IN PARALLEL -> $VOL_OUT"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/candor_train.jsonl "$VOL_OUT/candor_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/candor_60m.ckpt.pt" --cuda-device "$DEV_CANDOR" --seed 202 > "$VOL_OUT/candor_60m.log" 2>&1 &
  PID_C=$!
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/evelyn_train.jsonl "$VOL_OUT/evelyn_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/evelyn_60m.ckpt.pt" --cuda-device "$DEV_EVELYN" --seed 303 > "$VOL_OUT/evelyn_60m.log" 2>&1 &
  PID_E=$!

  FAIL=0
  while kill -0 $PID_C 2>/dev/null || kill -0 $PID_E 2>/dev/null; do
    sleep 20
    echo "--- [60MB PROGRESS $(date -u +%H:%M:%S)] ---"
    for f in "$VOL_OUT/candor_60m.log" "$VOL_OUT/evelyn_60m.log"; do
      if [ -f "$f" ]; then
        echo "$(basename "$f"): $(tail -n 1 "$f")"
      fi
    done
  done
  wait $PID_C || FAIL=1
  wait $PID_E || FAIL=1
  if [ "$FAIL" -ne 0 ]; then
    echo "=== TRAINING JOB FAILED ==="
    tail -n 50 "$VOL_OUT/candor_60m.log" "$VOL_OUT/evelyn_60m.log"
    exit 1
  fi
else
  echo "[STAGE-2 60MB] Launching CandOR then Evelyn sequentially on cuda:0 -> $VOL_OUT"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/candor_train.jsonl "$VOL_OUT/candor_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/candor_60m.ckpt.pt" --cuda-device 0 --seed 202 | tee "$VOL_OUT/candor_60m.log"
  "$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/evelyn_train.jsonl "$VOL_OUT/evelyn_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/evelyn_60m.ckpt.pt" --cuda-device 0 --seed 303 | tee "$VOL_OUT/evelyn_60m.log"
fi

echo "=== TRAINING SUMMARIES ==="
tail -n 8 "$VOL_OUT/candor_60m.log" "$VOL_OUT/evelyn_60m.log"
ls -lh "$VOL_OUT"/*.roy3 "$VOL_OUT"/*.eshf

tar -czf /workspace/ec_60mb_results.tar.gz -C "$VOL_OUT" candor_60m.roy3 evelyn_60m.roy3 candor_60m.log evelyn_60m.log candor.eshf evelyn.eshf quartet_60mb_vocab1024.json
cp -f /workspace/ec_60mb_results.tar.gz "$VOL_OUT/ec_60mb_results.tar.gz"
echo "[STAGE-2 60MB] CANDOR_AND_EVELYN_60MB_COMPLETE_OK"
