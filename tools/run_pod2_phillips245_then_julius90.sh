#!/usr/bin/env bash
set -euo pipefail

# tools/run_pod2_phillips245_then_julius90.sh
# Runs on Pod 2 (1x NVIDIA H100 80GB HBM3 in US-MO-1, mounted to volume maxht8me3i at /runpod-volume):
#   Step 1: Phillips++ 245m (`phillips_pp_245m.roy3`)
#   Step 2: Immediately runs Julius 90m (`julius_90m.roy3` + `julius_45m_micro.roy3`) since Phillips++ finishes well before Option B Kaizo 245m!
# Writes durable checkpoints to /runpod-volume/phillips245_julius90_out and packages tar for download + immediate delete-pod.

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/phillips245_julius90_out"
mkdir -p "$OUT_DIR/logs"

TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
PHILLIPS_DATA="/workspace/data/pantheon_fast_sft_8k/phillips_pp_245m_train.jsonl"
JULIUS_DATA="/workspace/data/pantheon_fast_sft_8k/julius_90m_train.jsonl"

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] POD 2 STEP 1/2: PHILLIPS++ 245M ==="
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

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] POD 2 STEP 2/2: JULIUS 90M (+ 45M MICRO) ==="
python3 -u tools/train_roy3.py "$JULIUS_DATA" "$OUT_DIR/julius_90m.roy3" \
  --no-threejs \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 4096 --max-target-tokens 2048 \
  --D 896 --L 14 --H 14 --HID 2432 --kv-heads 2 \
  --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 1.5e-3 --muon-lr 0.011 \
  --warmup-steps 40 --decay-frac 0.55 --ema 0.993 \
  --bf16 --sdpa --length-bucket --z-loss 1e-4 \
  --batch 16 --grad-accum 2 --epochs 6 --val-frac 0.03 --save-every 1 \
  --matryoshka --matryoshka-width 0.5 --export-micro "$OUT_DIR/julius_45m_micro.roy3" \
  --seed 3090 --cuda-device 0 \
  --checkpoint "$OUT_DIR/julius_90m.pt" \
  | tee "$OUT_DIR/logs/julius_90m.log"

tar -cf /workspace/pod2_phillips245_julius90.tar -C "$OUT_DIR" phillips_pp_245m.roy3 julius_90m.roy3 julius_45m_micro.roy3 logs
ls -lh "$OUT_DIR"/*.roy3 /workspace/pod2_phillips245_julius90.tar
echo "POD2_PHILLIPS245_AND_JULIUS90_COMPLETE"
