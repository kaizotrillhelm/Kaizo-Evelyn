#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/workspace"
cd "$ROOT_DIR"
export CUDA_VISIBLE_DEVICES=1
export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/quartet_3loop_8k_out"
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
  --ema 0.994
  --bf16
  --sdpa
  --z-loss 1e-4
  --val-frac 0.02
  --save-every 1
  --cuda-device 0
)

t0=$(date +%s)
if [ ! -f "$OUT_DIR/kaizo_60m.roy3" ]; then
  echo "[$(date -u +%H:%M:%SZ)] [GPU 1] RESUME kaizo_60m.roy3 Ep 3/3 cooldown (batch=8 grad_accum=3)" >> /workspace/lane_b_gpu1.log
  python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m.roy3" \
    "${COMMON[@]}" --epochs 3 --decay-frac 0.34 --resume "$OUT_DIR/kaizo_60m.pt" \
    --CTX 8192 --max-target-tokens 6000 \
    --D 768 --L 12 --H 12 --HID 2048 \
    --lr 2.0e-3 --muon-lr 0.014 --batch 8 --grad-accum 3 --seed 101 \
    --checkpoint "$OUT_DIR/kaizo_60m.pt" \
    >> "$OUT_DIR/logs/kaizo_60m.log" 2>&1
fi
t1=$(date +%s)
sz60=$(stat -c%s "$OUT_DIR/kaizo_60m.roy3")
echo "[$(date -u +%H:%M:%SZ)] [GPU 1] DONE kaizo_60m.roy3 (${sz60} bytes) in $((t1 - t0))s" >> /workspace/lane_b_gpu1.log

t2=$(date +%s)
RES120=()
if [ -f "$OUT_DIR/kaizo_120m.pt" ]; then
  RES120=(--resume "$OUT_DIR/kaizo_120m.pt")
fi
echo "[$(date -u +%H:%M:%SZ)] [GPU 1] START kaizo_120m.roy3 3-epoch (batch=5 grad_accum=5)" >> /workspace/lane_b_gpu1.log
python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m.roy3" \
  "${COMMON[@]}" --epochs 3 --decay-frac 0.50 "${RES120[@]}" \
  --CTX 8192 --max-target-tokens 6000 \
  --D 1024 --L 15 --H 16 --HID 2816 \
  --lr 1.6e-3 --muon-lr 0.012 --batch 5 --grad-accum 5 --seed 1201 \
  --checkpoint "$OUT_DIR/kaizo_120m.pt" \
  > "$OUT_DIR/logs/kaizo_120m.log" 2>&1
t3=$(date +%s)
sz120=$(stat -c%s "$OUT_DIR/kaizo_120m.roy3")
echo "[$(date -u +%H:%M:%SZ)] [GPU 1] DONE kaizo_120m.roy3 (${sz120} bytes) in $((t3 - t2))s" >> /workspace/lane_b_gpu1.log
echo "LANE_B_COMPLETE_OK" >> /workspace/lane_b_gpu1.log
