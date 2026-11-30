#!/usr/bin/env bash
set -euo pipefail

# tools/run_pod1_kaizo245b_then_julius90.sh
# Runs on Pod 1 (1x H100 SXM in US-CA-2, mounted to volume csurwtuxbi):
#   Job 1: Option B Kaizo 245m Deep Clean + Compositional Finish (~1.5 - 2.2 hrs)
#   Job 2: Julius 90m (+ 45m Matryoshka Micro) Vision-Patch & Video-to-Code Critic (~1.5 - 2.0 hrs)
# Packages outputs onto /runpod-volume and exits immediately so Pod 1 can be terminated (`delete-pod`).

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="${OUT_DIR:-/runpod-volume/wave_k245b_j90_p245}"
mkdir -p "$OUT_DIR/logs"

TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
KAIZO_DATA="/workspace/data/quartet_compositional_8k/kaizo_245m_deep_clean.jsonl"
JULIUS_DATA="/workspace/data/pantheon_fast_sft_8k/julius_90m_train.jsonl"

if [ -f "/runpod-volume/quartet_3loop_8k_out/kaizo_245m.roy3" ]; then
  BASE_K245="/runpod-volume/quartet_3loop_8k_out/kaizo_245m.roy3"
else
  BASE_K245="/workspace/models/kaizo_245m.roy3"
fi

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] POD 1 STEP 1/2: OPTION B KAIZO 245M DEEP FINISH ==="
python3 -u tools/train_roy3.py "$KAIZO_DATA" "$OUT_DIR/kaizo_245m.roy3" \
  --resume "$BASE_K245" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 --max-target-tokens 4096 \
  --D 1280 --L 18 --H 20 --HID 3584 --kv-heads 4 \
  --train-loops 3 --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 7e-4 --muon-lr 0.005 \
  --warmup-steps 50 --decay-frac 0.60 --ema 0.994 \
  --bf16 --sdpa --length-bucket --z-loss 1e-4 --unlikelihood-rep 0.04 \
  --batch 4 --grad-accum 6 --epochs 4 --val-frac 0.02 --save-every 1 \
  --seed 2245 --cuda-device 0 \
  --checkpoint "$OUT_DIR/kaizo_245m.pt" \
  | tee "$OUT_DIR/logs/kaizo_245m_optB.log"

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] POD 1 STEP 2/2: JULIUS 90M (+ 45M MICRO) ==="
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

tar -cf /workspace/pod1_kaizo245_julius90.tar -C "$OUT_DIR" kaizo_245m.roy3 julius_90m.roy3 julius_45m_micro.roy3 logs
ls -lh "$OUT_DIR"/*.roy3 /workspace/pod1_kaizo245_julius90.tar
echo "POD1_KAIZO245B_AND_JULIUS90_DONE"
