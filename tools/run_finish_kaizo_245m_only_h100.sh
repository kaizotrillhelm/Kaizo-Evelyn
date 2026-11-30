#!/usr/bin/env bash
set -euo pipefail

# tools/run_finish_kaizo_245m_only_h100.sh
# Finishes ONLY kaizo_245m.roy3 on 1x H100 (zero multi-GPU overhead, zero other models).
# Warm-starts from kaizo_245m.roy3 (or kaizo_245m.pt on /runpod-volume if mounted),
# anneals LR cleanly to 0.01x across the cleaned standalone Three.js + compositional corpus,
# exports kaizo_245m.roy3, and exits immediately so the pod can be deleted with zero idle billing.

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="${OUT_DIR:-/runpod-volume/kaizo_245m_final_out}"
mkdir -p "$OUT_DIR/logs"

TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
FINISH_MODE="${FINISH_MODE:-B}"
if [ "$FINISH_MODE" = "A" ]; then
  DATA="/workspace/data/quartet_compositional_8k/kaizo_comp_train.jsonl"
  EPOCHS="${EPOCHS:-5}"
else
  DATA="/workspace/data/quartet_compositional_8k/kaizo_245m_deep_clean.jsonl"
  EPOCHS="${EPOCHS:-4}"
fi

if [ -f "/runpod-volume/quartet_3loop_8k_out/kaizo_245m.roy3" ]; then
  BASE="/runpod-volume/quartet_3loop_8k_out/kaizo_245m.roy3"
else
  BASE="/workspace/models/kaizo_245m.roy3"
fi

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] FINISHING ONLY KAIZO 245M FROM $BASE ==="
python3 -u tools/train_roy3.py "$DATA" "$OUT_DIR/kaizo_245m.roy3" \
  --resume "$BASE" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 --max-target-tokens 4096 \
  --D 1280 --L 18 --H 20 --HID 3584 --kv-heads 4 \
  --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 7e-4 --muon-lr 0.005 \
  --warmup-steps 40 --decay-frac 0.60 --ema 0.993 \
  --bf16 --sdpa --length-bucket --z-loss 1e-4 --unlikelihood-rep 0.04 \
  --batch 6 --grad-accum 4 --epochs "$EPOCHS" --val-frac 0.03 --save-every 1 \
  --seed 2245 --cuda-device 0 \
  --checkpoint "$OUT_DIR/kaizo_245m.pt" \
  | tee "$OUT_DIR/logs/kaizo_245m_finish.log"

ls -lh "$OUT_DIR/kaizo_245m.roy3"
echo "KAIZO_245M_ONLY_COMPLETE"
