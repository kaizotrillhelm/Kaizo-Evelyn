#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="/workspace"
cd "$ROOT_DIR"
export CUDA_VISIBLE_DEVICES=0
export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/quartet_3loop_8k_out"
TOK="data/quartet_3loop_8k/quartet_vocab8192_bpe.json"

t0=$(date +%s)
echo "[$(date -u +%H:%M:%SZ)] [GPU 0] RESUME kaizo_245m.roy3 Ep 2/2 cooldown (batch=4 grad_accum=6)" >> /workspace/lane_a_gpu0.log
python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --kv-heads 4 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 \
  --optimizer muon --warmup-steps 120 --epochs 2 --decay-frac 0.50 \
  --ema 0.994 --bf16 --sdpa --z-loss 1e-4 --val-frac 0.02 --save-every 1 --cuda-device 0 \
  --resume "$OUT_DIR/kaizo_245m.pt" \
  --CTX 8192 --max-target-tokens 6000 \
  --D 1280 --L 18 --H 20 --HID 3584 \
  --lr 1.3e-3 --muon-lr 0.010 --batch 4 --grad-accum 6 --seed 2451 \
  --checkpoint "$OUT_DIR/kaizo_245m.pt" \
  >> "$OUT_DIR/logs/kaizo_245m.log" 2>&1
t1=$(date +%s)
sz=$(stat -c%s "$OUT_DIR/kaizo_245m.roy3")
echo "[$(date -u +%H:%M:%SZ)] [GPU 0] DONE kaizo_245m.roy3 (${sz} bytes) in $((t1 - t0))s" >> /workspace/lane_a_gpu0.log
echo "LANE_A_COMPLETE_OK" >> /workspace/lane_a_gpu0.log
