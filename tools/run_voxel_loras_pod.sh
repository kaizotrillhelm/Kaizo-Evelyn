#!/usr/bin/env bash
# tools/run_voxel_loras_pod.sh
# Runs zero-leakage Micro-Voxel Island Diorama .tlora training in parallel on RunPod L40S (48 GB VRAM)
# and writes durable checkpoints + logs to /runpod-volume/voxel_diorama_loras.
set -euo pipefail
export PYTHONUNBUFFERED=1

VOL_DIR="/runpod-volume/voxel_diorama_loras"
mkdir -p "$VOL_DIR" /workspace/vox_lora

cd /workspace/vox_lora
tar -xzf /workspace/voxel_lora_code.tar.gz

PY_BIN="/usr/bin/python3"
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

echo "=== RUNPOD VOXEL DIORAMA TLORA ENVIRONMENT ==="
nvidia-smi --query-gpu=index,name,memory.total,memory.free --format=csv,noheader
"$PY_BIN" -c "import torch; print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'Device:', torch.cuda.get_device_name(0))"

echo "=== BUILDING ZERO-LEAKAGE VOXEL DIORAMA CORPORA ==="
"$PY_BIN" tools/build_voxel_diorama_lora.py

echo "=== LAUNCHING PARALLEL TLORA TRAINING (KAIZO + PHILLIPS++ + EVELYN) ON L40S 48GB ==="
"$PY_BIN" -u tools/train_kp_env_loras.py \
  --data-dir data/voxel_diorama_lora/kaizo \
  --base-roy3 /workspace/models/kaizo_60m.roy3 \
  --out-dir "$VOL_DIR" \
  --vocab data/quartet_60mb/quartet_60mb_vocab1024.json \
  --cuda-device 0 --batch 1 --epochs 10 > "$VOL_DIR/kaizo_voxel_lora.log" 2>&1 &
PID_K=$!

"$PY_BIN" -u tools/train_kp_env_loras.py \
  --data-dir data/voxel_diorama_lora/phillips_pp \
  --base-roy3 /workspace/models/phillips_pp_60m.roy3 \
  --out-dir "$VOL_DIR" \
  --vocab data/quartet_60mb/quartet_60mb_vocab1024.json \
  --cuda-device 0 --batch 1 --epochs 10 > "$VOL_DIR/phillips_pp_voxel_lora.log" 2>&1 &
PID_P=$!

"$PY_BIN" -u tools/train_kp_env_loras.py \
  --data-dir data/voxel_diorama_lora/evelyn \
  --base-roy3 /workspace/models/evelyn_60m.roy3 \
  --out-dir "$VOL_DIR" \
  --vocab data/quartet_60mb/quartet_60mb_vocab1024.json \
  --cuda-device 0 --batch 1 --epochs 10 > "$VOL_DIR/evelyn_voxel_lora.log" 2>&1 &
PID_E=$!

FAIL=0
while kill -0 $PID_K 2>/dev/null || kill -0 $PID_P 2>/dev/null || kill -0 $PID_E 2>/dev/null; do
  sleep 10
  echo "--- [PROGRESS $(date -u +%H:%M:%S)] ---"
  nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader || true
  for f in "$VOL_DIR/kaizo_voxel_lora.log" "$VOL_DIR/phillips_pp_voxel_lora.log" "$VOL_DIR/evelyn_voxel_lora.log"; do
    [ -f "$f" ] && echo "$(basename "$f"): $(tail -n 1 "$f")"
  done
done

wait $PID_K || FAIL=1
wait $PID_P || FAIL=1
wait $PID_E || FAIL=1

if [ "$FAIL" -ne 0 ]; then
  echo "=== TLORA TRAINING FAILED ==="
  tail -n 40 "$VOL_DIR"/*.log
  exit 1
fi

ls -lh "$VOL_DIR"/*.tlora "$VOL_DIR"/*.log
tar -czf /workspace/voxel_diorama_loras_out.tar.gz -C "$VOL_DIR" \
  lora_kaizo_voxel_diorama.tlora \
  lora_phillips_pp_voxel_diorama.tlora \
  lora_evelyn_voxel_diorama.tlora \
  kaizo_voxel_lora.log \
  phillips_pp_voxel_lora.log \
  evelyn_voxel_lora.log
echo "=== VOXEL_DIORAMA_TLORAS_COMPLETE_OK ==="
