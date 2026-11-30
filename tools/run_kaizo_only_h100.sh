#!/usr/bin/env bash
set -euo pipefail
export PYTHONUNBUFFERED=1
VOL_OUT="/runpod-volume/quartet_kp_60mb"
mkdir -p "$VOL_OUT" /workspace/kp60
cd /workspace/kp60
tar -xzf /workspace/kp_60mb_bundle.tar.gz

PY_BIN="/usr/bin/python3"
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

{
  echo "=== KAIZO 60MB H100 HOST ENVIRONMENT ==="
  date -u +"UTC_START=%Y-%m-%dT%H:%M:%SZ"
  uname -a
  nvidia-smi
} | tee "$VOL_OUT/kaizo_h100_env.log"

STAGE2_FLAGS="--tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --VOCAB 1024 --CTX 2048 --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 --warmup-steps 120 --decay-frac 0.50 --ema 0.994 --bf16 --sdpa --z-loss 1e-4 --batch 32 --epochs 6 --val-frac 0.03 --save-every 2"

cp -f data/quartet_60mb/quartet_60mb_vocab1024.json "$VOL_OUT/"
cp -f models/quartet_60mb/kaizo.eshf "$VOL_OUT/"

echo "[KAIZO-60MB-H100] Starting Kaizo 60MB training on H100..."
"$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/kaizo_train.jsonl "$VOL_OUT/kaizo_60m.roy3" $STAGE2_FLAGS --checkpoint "$VOL_OUT/kaizo_60m.ckpt.pt" --cuda-device 0 --seed 101 | tee "$VOL_OUT/kaizo_60m.log"

echo "[KAIZO-60MB-H100] Running exhaustive 60MB GPU telemetry..."
"$PY_BIN" -u tools/run_exhaustive_gpu_telemetry_60mb.py "$VOL_OUT" | tee "$VOL_OUT/kaizo_gpu_telemetry.log"

tar -czf /workspace/kaizo_60mb_only_results.tar.gz -C "$VOL_OUT" kaizo_60m.roy3 kaizo_60m.log kaizo.eshf runpod_60mb_gpu_exhaustive_telemetry.json kaizo_h100_env.log kaizo_gpu_telemetry.log
echo "[KAIZO-60MB-H100] COMPLETE_OK"