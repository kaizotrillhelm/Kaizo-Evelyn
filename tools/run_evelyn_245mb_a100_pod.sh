#!/usr/bin/env bash
# tools/run_evelyn_245mb_a100_pod.sh
# Stage-3 ~245.40 MB ROY3 3-Loop Banach-Aligned Evelyn Sovereign Trainer + 8 Skill .tlora Cartridges
# Runs on Runpod Secure Cloud A100 80GB GPUs (supports 1x, 2x, 4x, or 8x A100 via torchrun DDP).
# Writes durable checkpoints, final evelyn_245m.roy3, and all 8 245MB .tlora cartridges directly to /runpod-volume/evelyn_245mb.
set -euo pipefail
export PYTHONUNBUFFERED=1

VOL_OUT="/runpod-volume/evelyn_245mb"
if [ ! -d "/runpod-volume" ]; then
  VOL_OUT="/workspace/evelyn_245mb"
fi
mkdir -p "$VOL_OUT" "$VOL_OUT/loras" /workspace/ev245

cd /workspace/ev245
tar -xzf /workspace/evelyn_245mb_bundle.tar.gz

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done
TORCHRUN_BIN="$(dirname "$PY_BIN")/torchrun"

{
  echo "=== STAGE-3 EVELYN 245MB (3-LOOP BANACH) SECURE A100 ENVIRONMENT ==="
  date -u +"UTC_START=%Y-%m-%dT%H:%M:%SZ"
  nvidia-smi
  "$PY_BIN" -c "import torch; print('PYTORCH:', torch.__version__, 'CUDA:', torch.version.cuda, 'GPUS:', torch.cuda.device_count(), [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])"
} | tee "$VOL_OUT/pod_environment.log"

NGPU=$("$PY_BIN" -c "import torch; print(torch.cuda.device_count())")

# Global batch = 32 across DDP GPUs (e.g. 4x A100 -> batch 8/GPU; 2x A100 -> batch 16/GPU; 1x A100 -> batch 16 x grad_accum 2)
if [ "$NGPU" -ge 4 ]; then
  PER_GPU_BATCH=8
  GRAD_ACCUM=1
elif [ "$NGPU" -ge 2 ]; then
  PER_GPU_BATCH=16
  GRAD_ACCUM=1
else
  PER_GPU_BATCH=16
  GRAD_ACCUM=2
fi

# Exact 245,396,042 bytes (245.40 MB) ROY3 with 3 trainLoops (54 effective layers, Banach gamma=0.75, ReLU^2, GQA kvHeads=4)
STAGE3_FLAGS="--tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --VOCAB 1024 --CTX 2048 --D 1280 --L 18 --H 20 --HID 3744 --kv-heads 4 --max-target-tokens 1900 --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 1.6e-3 --muon-lr 0.012 --warmup-steps 150 --decay-frac 0.50 --ema 0.995 --bf16 --sdpa --grad-ckpt --z-loss 1e-4 --batch $PER_GPU_BATCH --grad-accum $GRAD_ACCUM --epochs 6 --val-frac 0.03 --save-every 2"

cp -f data/quartet_60mb/quartet_60mb_vocab1024.json "$VOL_OUT/"
cp -f models/evelyn_245mb/evelyn_245m.eshf "$VOL_OUT/"

T0=$(date +%s)
if [ "$NGPU" -ge 2 ] && [ -x "$TORCHRUN_BIN" ]; then
  echo "[EVELYN-245MB-3LOOP] Launching DDP across $NGPU Secure A100 GPUs (batch/gpu=$PER_GPU_BATCH) -> $VOL_OUT/evelyn_245m.roy3"
  "$TORCHRUN_BIN" --standalone --nproc_per_node="$NGPU" tools/train_roy3.py \
    data/evelyn_245mb/evelyn_245m_train.jsonl "$VOL_OUT/evelyn_245m.roy3" \
    $STAGE3_FLAGS --checkpoint "$VOL_OUT/evelyn_245m.ckpt.pt" --seed 2453 2>&1 | tee "$VOL_OUT/evelyn_245m.log"
else
  echo "[EVELYN-245MB-3LOOP] Launching on cuda:0 -> $VOL_OUT/evelyn_245m.roy3"
  "$PY_BIN" -u tools/train_roy3.py \
    data/evelyn_245mb/evelyn_245m_train.jsonl "$VOL_OUT/evelyn_245m.roy3" \
    $STAGE3_FLAGS --checkpoint "$VOL_OUT/evelyn_245m.ckpt.pt" --cuda-device 0 --seed 2453 2>&1 | tee "$VOL_OUT/evelyn_245m.log"
fi
T1=$(date +%s)
echo "BASE_245MB_TRAIN_SECONDS=$((T1 - T0))" | tee -a "$VOL_OUT/pod_environment.log"

echo "=== TRAINING ALL 8 MATCHING 245MB .TLORA SKILL CARTRIDGES ON SECURE A100 ==="
T2=$(date +%s)
if [ "$NGPU" -ge 4 ]; then
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 24 --cuda-device 0 \
    --only lora_webapp_ui,lora_field_medicine > "$VOL_OUT/loras_gpu0.log" 2>&1 &
  PID_L0=$!
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 24 --cuda-device 1 \
    --only lora_threejs_3d,lora_poverty_access_mesh > "$VOL_OUT/loras_gpu1.log" 2>&1 &
  PID_L1=$!
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 32 --cuda-device 2 \
    --only lora_math_algebra,lora_frugal_code > "$VOL_OUT/loras_gpu2.log" 2>&1 &
  PID_L2=$!
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 32 --cuda-device 3 \
    --only lora_universe_synth_cross,lora_water_energy_sensors > "$VOL_OUT/loras_gpu3.log" 2>&1 &
  PID_L3=$!
  wait $PID_L0; wait $PID_L1; wait $PID_L2; wait $PID_L3
  cat "$VOL_OUT/loras_gpu0.log" "$VOL_OUT/loras_gpu1.log" "$VOL_OUT/loras_gpu2.log" "$VOL_OUT/loras_gpu3.log" | tee "$VOL_OUT/loras_245m.log"
elif [ "$NGPU" -ge 2 ]; then
  # Split the 8 LoRA cartridges across cuda:0 and cuda:1 in parallel for 2x faster turnaround!
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 24 --cuda-device 0 \
    --only lora_webapp_ui,lora_frugal_code,lora_field_medicine,lora_poverty_access_mesh \
    > "$VOL_OUT/loras_gpu0.log" 2>&1 &
  PID_L0=$!
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 24 --cuda-device 1 \
    --only lora_threejs_3d,lora_math_algebra,lora_universe_synth_cross,lora_water_energy_sensors \
    > "$VOL_OUT/loras_gpu1.log" 2>&1 &
  PID_L1=$!
  wait $PID_L0
  wait $PID_L1
  cat "$VOL_OUT/loras_gpu0.log" "$VOL_OUT/loras_gpu1.log" | tee "$VOL_OUT/loras_245m.log"
else
  "$PY_BIN" -u tools/train_many_loras.py data/evelyn_skill_loras "-" "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras" \
    --tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --batch 24 --cuda-device 0 \
    2>&1 | tee "$VOL_OUT/loras_245m.log"
fi
T3=$(date +%s)
echo "LORA_245MB_TRAIN_SECONDS=$((T3 - T2))" | tee -a "$VOL_OUT/pod_environment.log"

ls -lh "$VOL_OUT/evelyn_245m.roy3" "$VOL_OUT/loras"/*.tlora

tar -czf /workspace/evelyn_245mb_results.tar.gz -C "$VOL_OUT" \
  evelyn_245m.roy3 evelyn_245m.log evelyn_245m.eshf quartet_60mb_vocab1024.json \
  pod_environment.log loras_245m.log loras
cp -f /workspace/evelyn_245mb_results.tar.gz "$VOL_OUT/evelyn_245mb_results.tar.gz"
echo "[EVELYN-245MB-3LOOP] ALL_COMPLETE_OK"
