#!/usr/bin/env bash
set -euo pipefail

# tools/run_pantheon_fast_sft_2xh100.sh
# Master 2x NVIDIA H100 80GB HBM3 SXM launcher (US-CA-2, mounted to volume csurwtuxbi)
# Wave 1 (Priority): Finish Kaizo 245m + Kaizo 120m SFT, train Julius 90m & Phillips++ 245m
# Wave 2 (Remaining Fast Curated SFT): Train Walker 120m, Sally 245m, Mini-Qui 120m, 303 35m & Aegis 20m
# Writes durable .roy3 + .pt checkpoints every epoch to /runpod-volume/pantheon_fast_sft_out.

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/pantheon_fast_sft_out"
BASE_KAIZO="/runpod-volume/quartet_3loop_8k_out"
TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
COMP_DATA="/workspace/data/quartet_compositional_8k"
PANTHEON_DATA="/workspace/data/pantheon_fast_sft_8k"

mkdir -p "$OUT_DIR/logs"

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
  --warmup-steps 60
  --decay-frac 0.55
  --ema 0.993
  --bf16
  --sdpa
  --length-bucket
  --z-loss 1e-4
  --save-every 1
  --val-frac 0.03
  --cuda-device 0
)

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 1: KAIZO 245M/120M FINISH + JULIUS 90M + PHILLIPS++ 245M ==="

# GPU 0 (Wave 1): Kaizo 245m Compositional SFT Finish -> Phillips++ 245m
(
  export CUDA_VISIBLE_DEVICES=0
  echo "[GPU 0] Warm-start finishing kaizo_245m.roy3..."
  python3 -u tools/train_roy3.py "$COMP_DATA/kaizo_comp_train.jsonl" "$OUT_DIR/kaizo_245m.roy3" \
    "${COMMON[@]}" --resume "$BASE_KAIZO/kaizo_245m.roy3" \
    --CTX 8192 --max-target-tokens 4096 \
    --D 1280 --L 18 --H 20 --HID 3584 \
    --lr 7e-4 --muon-lr 0.005 --batch 6 --grad-accum 4 --epochs 5 --seed 2245 \
    --checkpoint "$OUT_DIR/kaizo_245m.pt" \
    > "$OUT_DIR/logs/kaizo_245m.log" 2>&1

  echo "[GPU 0] Training phillips_pp_245m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/phillips_pp_245m_train.jsonl" "$OUT_DIR/phillips_pp_245m.roy3" \
    "${COMMON[@]}" --no-threejs \
    --CTX 8192 --max-target-tokens 4096 \
    --D 1280 --L 18 --H 20 --HID 3584 \
    --lr 1.2e-3 --muon-lr 0.009 --batch 8 --grad-accum 3 --epochs 6 --seed 3245 \
    --checkpoint "$OUT_DIR/phillips_pp_245m.pt" \
    > "$OUT_DIR/logs/phillips_pp_245m.log" 2>&1
) &
PID_W1_A=$!

# GPU 1 (Wave 1): Kaizo 120m Compositional SFT Finish -> Julius 90m -> Aegis 20m -> 303 35m
(
  export CUDA_VISIBLE_DEVICES=1
  echo "[GPU 1] Warm-start finishing kaizo_120m.roy3..."
  python3 -u tools/train_roy3.py "$COMP_DATA/kaizo_comp_train.jsonl" "$OUT_DIR/kaizo_120m.roy3" \
    "${COMMON[@]}" --resume "$BASE_KAIZO/kaizo_120m.roy3" \
    --CTX 8192 --max-target-tokens 4096 \
    --D 1024 --L 15 --H 16 --HID 2816 \
    --lr 8e-4 --muon-lr 0.0055 --batch 10 --grad-accum 2 --epochs 5 --seed 2120 \
    --checkpoint "$OUT_DIR/kaizo_120m.pt" \
    > "$OUT_DIR/logs/kaizo_120m.log" 2>&1

  echo "[GPU 1] Training julius_90m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/julius_90m_train.jsonl" "$OUT_DIR/julius_90m.roy3" \
    "${COMMON[@]}" --no-threejs \
    --CTX 4096 --max-target-tokens 2048 \
    --D 896 --L 14 --H 14 --HID 2432 \
    --lr 1.5e-3 --muon-lr 0.011 --batch 16 --grad-accum 2 --epochs 6 --seed 3090 \
    --matryoshka --matryoshka-width 0.5 --export-micro "$OUT_DIR/julius_45m_micro.roy3" \
    --checkpoint "$OUT_DIR/julius_90m.pt" \
    > "$OUT_DIR/logs/julius_90m.log" 2>&1

  echo "[GPU 1] Training m303_35m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/m303_35m_train.jsonl" "$OUT_DIR/m303_35m.roy3" \
    "${COMMON[@]}" --no-threejs --kv-heads 2 \
    --CTX 2048 --max-target-tokens 1024 \
    --D 640 --L 9 --H 10 --HID 1792 \
    --lr 1.8e-3 --muon-lr 0.012 --batch 24 --grad-accum 1 --epochs 6 --seed 3303 \
    > "$OUT_DIR/logs/m303_35m.log" 2>&1

  echo "[GPU 1] Training aegis_20m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/aegis_20m_train.jsonl" "$OUT_DIR/aegis_20m.roy3" \
    "${COMMON[@]}" --no-threejs --kv-heads 2 \
    --CTX 2048 --max-target-tokens 1024 \
    --D 512 --L 8 --H 8 --HID 1408 \
    --lr 2.0e-3 --muon-lr 0.014 --batch 32 --grad-accum 1 --epochs 6 --seed 3020 \
    > "$OUT_DIR/logs/aegis_20m.log" 2>&1
) &
PID_W1_B=$!

wait "$PID_W1_A" "$PID_W1_B"
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] WAVE 1 COMPLETE! STARTING WAVE 2 (SALLY 245M + WALKER 120M + MINI-QUI 120M) ==="

if [ "${WAVE1_ONLY:-0}" = "1" ]; then
  echo "WAVE1_ONLY=1 set; packaging Wave 1 checkpoints and exiting cleanly."
  tar -cf /workspace/pantheon_wave1_roy3.tar -C "$OUT_DIR" .
  exit 0
fi

# GPU 0 (Wave 2): Sally 245m
(
  export CUDA_VISIBLE_DEVICES=0
  echo "[GPU 0] Training sally_245m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/sally_245m_train.jsonl" "$OUT_DIR/sally_245m.roy3" \
    "${COMMON[@]}" --no-threejs \
    --CTX 8192 --max-target-tokens 4096 \
    --D 1280 --L 18 --H 20 --HID 3584 \
    --lr 1.2e-3 --muon-lr 0.009 --batch 8 --grad-accum 3 --epochs 6 --seed 4245 \
    --matryoshka --matryoshka-width 0.5 --export-micro "$OUT_DIR/sally_120m_micro.roy3" \
    --checkpoint "$OUT_DIR/sally_245m.pt" \
    > "$OUT_DIR/logs/sally_245m.log" 2>&1
) &
PID_W2_A=$!

# GPU 1 (Wave 2): Walker 120m -> Mini-Qui 120m
(
  export CUDA_VISIBLE_DEVICES=1
  echo "[GPU 1] Training walker_120m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/walker_120m_train.jsonl" "$OUT_DIR/walker_120m.roy3" \
    "${COMMON[@]}" --no-threejs \
    --CTX 8192 --max-target-tokens 2048 \
    --D 1024 --L 15 --H 16 --HID 2816 \
    --lr 1.4e-3 --muon-lr 0.010 --batch 12 --grad-accum 2 --epochs 6 --seed 4120 \
    --checkpoint "$OUT_DIR/walker_120m.pt" \
    > "$OUT_DIR/logs/walker_120m.log" 2>&1

  echo "[GPU 1] Training mini_qui_120m.roy3..."
  python3 -u tools/train_roy3.py "$PANTHEON_DATA/mini_qui_120m_train.jsonl" "$OUT_DIR/mini_qui_120m.roy3" \
    "${COMMON[@]}" --no-threejs \
    --CTX 8192 --max-target-tokens 2048 \
    --D 1024 --L 15 --H 16 --HID 2816 \
    --lr 1.4e-3 --muon-lr 0.010 --batch 12 --grad-accum 2 --epochs 6 --seed 5120 \
    --matryoshka --matryoshka-width 0.5 --export-micro "$OUT_DIR/mini_qui_60m_micro.roy3" \
    --checkpoint "$OUT_DIR/mini_qui_120m.pt" \
    > "$OUT_DIR/logs/mini_qui_120m.log" 2>&1
) &
PID_W2_B=$!

wait "$PID_W2_A" "$PID_W2_B"
tar -cf /workspace/pantheon_full_sft_roy3.tar -C "$OUT_DIR" .
ls -lh "$OUT_DIR"/*.roy3 /workspace/pantheon_full_sft_roy3.tar
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] PANTHEON FAST CURATED SFT COMPLETE ==="
