#!/usr/bin/env bash
set -euo pipefail

# tools/run_kaizo245_clean_code_h100.sh
# Ready-to-launch full Kaizo 245M (`kaizo_245m.roy3` + `kaizo_120m_micro.roy3`) training script
# using the 16-byte-capped 8192 syntax tokenizer (`kaizo_code_vocab8192.json`),
# the zero-leakage AST/VM-verified compositional code + Three.js corpus (`kaizo_clean_code_train.jsonl`),
# 3-loop Banach contraction, Int8 STE QAT cooldown, EMA shadow weights, and reloaded .roy3 verification.
#
# PROJECT RULE #1 GATE: Run ONLY after explicit user sign-off on the <20-minute proxy proof artifacts!

ROOT_DIR="${ROOT_DIR:-/workspace}"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="${OUT_DIR:-/runpod-volume/kaizo_245m_clean_code_out}"
mkdir -p "$OUT_DIR/logs"

TOK="$ROOT_DIR/models/kaizo_clean_code_8k/kaizo_code_vocab8192.json"
DATA="$ROOT_DIR/data/kaizo_clean_code_8k/kaizo_clean_code_train.jsonl"
EPOCHS="${EPOCHS:-6}"

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] TRAINING CLEAN KAIZO 245M (8K 16B-CAP VOCAB + INT8 QAT + EMA) ==="
python3 -u tools/train_roy3.py "$DATA" "$OUT_DIR/kaizo_245m.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 --max-target-tokens 7200 \
  --D 1280 --L 18 --H 20 --HID 3584 --kv-heads 4 \
  --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 1.2e-3 --muon-lr 0.010 \
  --warmup-steps 80 --decay-frac 0.45 --qat-cooldown-frac 0.25 --ema 0.995 \
  --bf16 --sdpa --grad-ckpt --chunked-ce --length-bucket --z-loss 1e-4 \
  --matryoshka --matryoshka-width 0.5 --export-micro "$OUT_DIR/kaizo_245m_micro.roy3" \
  --batch 8 --grad-accum 3 --epochs "$EPOCHS" --val-frac 0.03 --save-every 2 \
  --seed 2245 --cuda-device 0 \
  --checkpoint "$OUT_DIR/kaizo_245m.pt" \
  | tee "$OUT_DIR/logs/kaizo_245m_clean_code.log"

ls -lh "$OUT_DIR/kaizo_245m.roy3" "$OUT_DIR/kaizo_245m_micro.roy3"
echo "KAIZO_245M_CLEAN_CODE_COMPLETE"
