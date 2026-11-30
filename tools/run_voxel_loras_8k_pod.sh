#!/usr/bin/env bash
set -euo pipefail
export PYTHONUNBUFFERED=1

VOL_DIR="/runpod-volume/quartet_8k_bpe"
LOCAL_OUT="/workspace/out_8k"
mkdir -p "$VOL_DIR" "$LOCAL_OUT" /workspace/vox8k/models/quartet_60mb

cd /workspace/vox8k
pkill -f align_8k_emb_and_train_loras.py 2>/dev/null || true
pkill -f build_quartet_8k_bpe_and_models.py 2>/dev/null || true

cp -f /workspace/models/*_60m.roy3 /workspace/vox8k/models/quartet_60mb/
cp -f models/quartet_8k_bpe/quartet_vocab8192_bpe.json "$LOCAL_OUT/quartet_vocab8192_bpe.json"

PY_BIN="/usr/bin/python3"
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

echo "=== BUILDING 8K-BPE ZERO-LEAKAGE VOXEL DIORAMA CORPORA ==="
"$PY_BIN" tools/build_voxel_diorama_lora.py

echo "=== LAUNCHING PARALLEL BF16 8K WARMSTART + ALIGNMENT + TLORA TRAINING ON L40S ==="
for p in kaizo phillips_pp evelyn; do
  "$PY_BIN" -u tools/align_8k_emb_and_train_loras.py \
    --persona "$p" \
    --src-1k-roy3 "models/quartet_60mb/${p}_60m.roy3" \
    --vocab-1k "data/quartet_60mb/quartet_60mb_vocab1024.json" \
    --roy3-path "$LOCAL_OUT/${p}_60m_8k.roy3" \
    --vocab "$LOCAL_OUT/quartet_vocab8192_bpe.json" \
    --data-dir "data/voxel_diorama_lora_8k/$p" \
    --out-dir "$LOCAL_OUT" \
    --cuda-device 0 --align-steps 140 --epochs 14 --batch 2 > "$LOCAL_OUT/${p}_8k_train.log" 2>&1 &
  eval "PID_$p=$!"
done

FAIL=0
while kill -0 $PID_kaizo 2>/dev/null || kill -0 $PID_phillips_pp 2>/dev/null || kill -0 $PID_evelyn 2>/dev/null; do
  sleep 8
  echo "--- [8K PROGRESS $(date -u +%H:%M:%S)] ---"
  nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader || true
  for f in "$LOCAL_OUT/kaizo_8k_train.log" "$LOCAL_OUT/phillips_pp_8k_train.log" "$LOCAL_OUT/evelyn_8k_train.log"; do
    [ -f "$f" ] && echo "$(basename "$f"): $(tail -n 1 "$f")"
  done
done

wait $PID_kaizo || FAIL=1
wait $PID_phillips_pp || FAIL=1
wait $PID_evelyn || FAIL=1

if [ "$FAIL" -ne 0 ]; then
  echo "=== 8K TRAINING FAILED ==="
  tail -n 50 "$LOCAL_OUT"/*_8k_train.log
  exit 1
fi

cp -f "$LOCAL_OUT"/*.roy3 "$LOCAL_OUT"/*.tlora "$LOCAL_OUT"/*.json "$LOCAL_OUT"/*.log "$VOL_DIR/"
ls -lh "$VOL_DIR"/*.roy3 "$VOL_DIR"/*.tlora "$VOL_DIR"/*.log
tar -czf /workspace/quartet_8k_aligned_and_loras.tar.gz -C "$LOCAL_OUT" \
  kaizo_60m_8k.roy3 phillips_pp_60m_8k.roy3 evelyn_60m_8k.roy3 \
  lora_kaizo_voxel_diorama_8k.tlora lora_phillips_pp_voxel_diorama_8k.tlora lora_evelyn_voxel_diorama_8k.tlora \
  quartet_vocab8192_bpe.json \
  kaizo_8k_train.log phillips_pp_8k_train.log evelyn_8k_train.log
echo "=== QUARTET_8K_BPE_AND_TLORAS_COMPLETE_OK ==="
