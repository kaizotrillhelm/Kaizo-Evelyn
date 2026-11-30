#!/usr/bin/env bash
set -euo pipefail

# tools/run_quartet_compositional_h100_pod.sh
# Warm-starts all 6 Sovereign Quartet 3-Loop 8k-BPE ROY3 models (kaizo_245m, kaizo_120m, kaizo_60m,
# phillips_pp_60m, evelyn_60m, candor_60m) on the zero-leakage compositional corpora on Runpod H100,
# writes durable checkpoints to /runpod-volume/quartet_compositional_8k_out, and packages a clean .tar
# ready for immediate scp download + delete-pod termination (< 35 minutes total wall time).

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/quartet_compositional_8k_out"
BASE_KAIZO="/runpod-volume/quartet_3loop_8k_out"
BASE_60="/workspace/models/quartet_3loop_8k"
TOK="/workspace/models/quartet_3loop_8k/quartet_vocab8192_bpe.json"
DATA="/workspace/data/quartet_compositional_8k"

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
  --warmup-steps 40
  --decay-frac 0.50
  --ema 0.992
  --bf16
  --sdpa
  --length-bucket
  --z-loss 1e-4
  --unlikelihood-rep 0.04
  --epochs 4
  --val-frac 0.03
)

T0=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] STARTING SOVEREIGN QUARTET COMPOSITIONAL H100 RUN ==="

# 1. Fast non-JS 60M trio (phillips_pp_60m, evelyn_60m, candor_60m)
for spec in \
  "phillips_pp_60m:phillips_comp_train.jsonl" \
  "evelyn_60m:evelyn_comp_train.jsonl" \
  "candor_60m:candor_comp_train.jsonl"; do
  slug="${spec%%:*}"
  jfile="${spec##*:}"
  echo "[$(date -u +%H:%M:%SZ)] Training ${slug}.roy3..."
  python3 -u tools/train_roy3.py "$DATA/$jfile" "$OUT_DIR/${slug}.roy3" \
    "${COMMON[@]}" --no-threejs \
    --resume "$BASE_60/${slug}.roy3" \
    --CTX 4096 --max-target-tokens 1000 \
    --D 768 --L 12 --H 12 --HID 2048 \
    --lr 9e-4 --muon-lr 0.006 --batch 16 --grad-accum 2 --seed 2026 \
    > "$OUT_DIR/logs/${slug}.log" 2>&1
done

# 2. Kaizo 60M -> 120M -> 245M (warm-started from H100 base checkpoints)
echo "[$(date -u +%H:%M:%SZ)] Training kaizo_60m.roy3..."
python3 -u tools/train_roy3.py "$DATA/kaizo_comp_train.jsonl" "$OUT_DIR/kaizo_60m.roy3" \
  "${COMMON[@]}" --resume "$BASE_KAIZO/kaizo_60m.roy3" \
  --CTX 8192 --max-target-tokens 4000 \
  --D 768 --L 12 --H 12 --HID 2048 \
  --lr 9e-4 --muon-lr 0.006 --batch 12 --grad-accum 2 --seed 2060 \
  > "$OUT_DIR/logs/kaizo_60m.log" 2>&1

echo "[$(date -u +%H:%M:%SZ)] Training kaizo_120m.roy3..."
python3 -u tools/train_roy3.py "$DATA/kaizo_comp_train.jsonl" "$OUT_DIR/kaizo_120m.roy3" \
  "${COMMON[@]}" --resume "$BASE_KAIZO/kaizo_120m.roy3" \
  --CTX 8192 --max-target-tokens 4000 \
  --D 1024 --L 15 --H 16 --HID 2816 \
  --lr 8e-4 --muon-lr 0.0055 --batch 10 --grad-accum 2 --seed 2120 \
  > "$OUT_DIR/logs/kaizo_120m.log" 2>&1

echo "[$(date -u +%H:%M:%SZ)] Training kaizo_245m.roy3..."
python3 -u tools/train_roy3.py "$DATA/kaizo_comp_train.jsonl" "$OUT_DIR/kaizo_245m.roy3" \
  "${COMMON[@]}" --resume "$BASE_KAIZO/kaizo_245m.roy3" \
  --CTX 8192 --max-target-tokens 4000 \
  --D 1280 --L 18 --H 20 --HID 3584 \
  --lr 7e-4 --muon-lr 0.005 --batch 6 --grad-accum 4 --grad-ckpt --seed 2245 \
  > "$OUT_DIR/logs/kaizo_245m.log" 2>&1

T1=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] ALL 6 COMPOSITIONAL MODELS COMPLETE IN $((T1 - T0))s ==="
tar -cf /workspace/quartet_compositional_8k_models.tar -C "$OUT_DIR" \
  kaizo_245m.roy3 kaizo_120m.roy3 kaizo_60m.roy3 phillips_pp_60m.roy3 evelyn_60m.roy3 candor_60m.roy3 logs
ls -lh "$OUT_DIR"/*.roy3 /workspace/quartet_compositional_8k_models.tar
echo "QUARTET_COMPOSITIONAL_H100_OK"
