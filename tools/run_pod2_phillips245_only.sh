#!/usr/bin/env bash
set -euo pipefail

# tools/run_pod2_phillips245_only.sh
# Runs on Pod 2 (1x H100 SXM or 1x H100 NVL — completely independent of Pod 1):
#   Trains Phillips++ 245m (`phillips_pp_245m.roy3`), tars the checkpoint + log, and exits immediately
#   so Pod 2 is deleted (`delete-pod`) the exact minute Phillips++ 245m finishes (zero idle billing!).

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="${OUT_DIR:-/workspace/out_phillips245}"
mkdir -p "$OUT_DIR/logs"

TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
PHILLIPS_DATA="/workspace/data/pantheon_fast_sft_8k/phillips_pp_245m_train.jsonl"

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] POD 2: PHILLIPS++ 245M ==="
python3 -u tools/train_roy3.py "$PHILLIPS_DATA" "$OUT_DIR/phillips_pp_245m.roy3" \
  --no-threejs \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 --max-target-tokens 4096 \
  --D 1280 --L 18 --H 20 --HID 3584 --kv-heads 4 \
  --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 1.2e-3 --muon-lr 0.009 \
  --warmup-steps 60 --decay-frac 0.55 --ema 0.993 \
  --bf16 --sdpa --length-bucket --z-loss 1e-4 \
  --batch 6 --grad-accum 4 --epochs 6 --val-frac 0.03 --save-every 1 \
  --seed 3245 --cuda-device 0 \
  --checkpoint "$OUT_DIR/phillips_pp_245m.pt" \
  | tee "$OUT_DIR/logs/phillips_pp_245m.log"

tar -cf /workspace/pod2_phillips245.tar -C "$OUT_DIR" phillips_pp_245m.roy3 logs
ls -lh "$OUT_DIR/phillips_pp_245m.roy3" /workspace/pod2_phillips245.tar
echo "POD2_PHILLIPS245_DONE"
