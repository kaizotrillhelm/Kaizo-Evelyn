#!/usr/bin/env bash
set -euo pipefail

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export OMP_NUM_THREADS=4
export MKL_NUM_THREADS=4

WORK_DIR="/workspace/quartet_3loop_8k"
OUT_DIR="/workspace/h100_out"
VOL_DIR="/runpod-volume/quartet_3loop_8k"

mkdir -p "$OUT_DIR" "$VOL_DIR"
cd "$WORK_DIR"

TOK="$WORK_DIR/data/quartet_vocab8192_bpe.json"

echo "=== [H100 SXM] GPU Verification ===" | tee "$OUT_DIR/orchestrator.log"
nvidia-smi | tee -a "$OUT_DIR/orchestrator.log"
T_START=$(date +%s)

echo "" | tee -a "$OUT_DIR/orchestrator.log"
echo "=== [WAVE 1] Launching All 4 x 60MB 3-Loop 8k-BPE Models Simultaneously ===" | tee -a "$OUT_DIR/orchestrator.log"
W1_START=$(date +%s)

python3 -u tools/train_roy3.py data/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 \
  --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 \
  --max-target-tokens 5400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 \
  --warmup-steps 100 --decay-frac 0.50 --ema 0.994 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 8 --grad-accum 4 --epochs 6 --val-frac 0.03 --seed 60101 \
  > "$OUT_DIR/kaizo_60m.log" 2>&1 &
PID_K60=$!

python3 -u tools/train_roy3.py data/phillips_pp_60m_train.jsonl "$OUT_DIR/phillips_pp_60m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 4096 \
  --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 \
  --max-target-tokens 2400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 \
  --warmup-steps 100 --decay-frac 0.50 --ema 0.994 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 16 --grad-accum 2 --epochs 6 --val-frac 0.03 --seed 60404 \
  > "$OUT_DIR/phillips_pp_60m.log" 2>&1 &
PID_P60=$!

python3 -u tools/train_roy3.py data/candor_60m_train.jsonl "$OUT_DIR/candor_60m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 4096 \
  --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 \
  --max-target-tokens 2400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 \
  --warmup-steps 100 --decay-frac 0.50 --ema 0.994 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 16 --grad-accum 2 --epochs 6 --val-frac 0.03 --seed 60303 \
  > "$OUT_DIR/candor_60m.log" 2>&1 &
PID_C60=$!

python3 -u tools/train_roy3.py data/evelyn_60m_train.jsonl "$OUT_DIR/evelyn_60m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 4096 \
  --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 \
  --max-target-tokens 2400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 \
  --warmup-steps 100 --decay-frac 0.50 --ema 0.994 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 16 --grad-accum 2 --epochs 6 --val-frac 0.03 --seed 60202 \
  > "$OUT_DIR/evelyn_60m.log" 2>&1 &
PID_E60=$!

echo "Wave 1 PIDs: kaizo=$PID_K60 phillips=$PID_P60 candor=$PID_C60 evelyn=$PID_E60" | tee -a "$OUT_DIR/orchestrator.log"

W1_FAIL=0
for name_pid in "kaizo_60m:$PID_K60" "phillips_pp_60m:$PID_P60" "candor_60m:$PID_C60" "evelyn_60m:$PID_E60"; do
  nm="${name_pid%%:*}"
  pd="${name_pid##*:}"
  if wait "$pd"; then
    echo "[WAVE 1 DONE] $nm exited 0 at $(date -u +%H:%M:%SZ)" | tee -a "$OUT_DIR/orchestrator.log"
  else
    rc=$?
    echo "[WAVE 1 ERROR] $nm exited $rc" | tee -a "$OUT_DIR/orchestrator.log"
    tail -n 40 "$OUT_DIR/${nm}.log" | tee -a "$OUT_DIR/orchestrator.log"
    W1_FAIL=1
  fi
done

W1_END=$(date +%s)
echo "=== [WAVE 1 COMPLETE] Wall=$((W1_END - W1_START))s (fail=$W1_FAIL) ===" | tee -a "$OUT_DIR/orchestrator.log"
if [ "$W1_FAIL" -ne 0 ]; then
  exit 2
fi

cp -f "$OUT_DIR"/*_60m_3loop_8k.roy3 "$OUT_DIR"/*_60m.log "$VOL_DIR/" || true
ls -lh "$OUT_DIR"/*_60m_3loop_8k.roy3 | tee -a "$OUT_DIR/orchestrator.log"

echo "" | tee -a "$OUT_DIR/orchestrator.log"
echo "=== [WAVE 2] Launching Kaizo 120MB + Kaizo 245MB 3-Loop 8k-BPE Models Simultaneously ===" | tee -a "$OUT_DIR/orchestrator.log"
W2_START=$(date +%s)

python3 -u tools/train_roy3.py data/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 \
  --D 1024 --L 15 --H 16 --HID 2816 --kv-heads 4 \
  --max-target-tokens 5400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 1.8e-3 --muon-lr 0.013 \
  --warmup-steps 120 --decay-frac 0.50 --ema 0.995 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 8 --grad-accum 4 --epochs 6 --val-frac 0.03 --seed 120101 \
  > "$OUT_DIR/kaizo_120m.log" 2>&1 &
PID_K120=$!

python3 -u tools/train_roy3.py data/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m_3loop_8k.roy3" \
  --tokenizer "$TOK" --VOCAB 8192 --CTX 8192 \
  --D 1280 --L 18 --H 20 --HID 3584 --kv-heads 4 \
  --max-target-tokens 5400 --train-loops 3 \
  --banach-align --banach-gamma 0.75 --banach-weight 0.03 \
  --relu2 --optimizer muon --lr 1.6e-3 --muon-lr 0.012 \
  --warmup-steps 140 --decay-frac 0.50 --ema 0.995 \
  --bf16 --sdpa --grad-ckpt --length-bucket --z-loss 1e-4 \
  --batch 6 --grad-accum 5 --epochs 6 --val-frac 0.03 --seed 245101 \
  > "$OUT_DIR/kaizo_245m.log" 2>&1 &
PID_K245=$!

echo "Wave 2 PIDs: kaizo_120m=$PID_K120 kaizo_245m=$PID_K245" | tee -a "$OUT_DIR/orchestrator.log"

W2_FAIL=0
for name_pid in "kaizo_120m:$PID_K120" "kaizo_245m:$PID_K245"; do
  nm="${name_pid%%:*}"
  pd="${name_pid##*:}"
  if wait "$pd"; then
    echo "[WAVE 2 DONE] $nm exited 0 at $(date -u +%H:%M:%SZ)" | tee -a "$OUT_DIR/orchestrator.log"
  else
    rc=$?
    echo "[WAVE 2 ERROR] $nm exited $rc" | tee -a "$OUT_DIR/orchestrator.log"
    tail -n 40 "$OUT_DIR/${nm}.log" | tee -a "$OUT_DIR/orchestrator.log"
    W2_FAIL=1
  fi
done

W2_END=$(date +%s)
T_END=$(date +%s)
echo "=== [WAVE 2 COMPLETE] Wall=$((W2_END - W2_START))s | TOTAL_WALL=$((T_END - T_START))s (fail=$W2_FAIL) ===" | tee -a "$OUT_DIR/orchestrator.log"
if [ "$W2_FAIL" -ne 0 ]; then
  exit 3
fi

cp -f "$OUT_DIR"/kaizo_120m_3loop_8k.roy3 "$OUT_DIR"/kaizo_245m_3loop_8k.roy3 "$OUT_DIR"/kaizo_120m.log "$OUT_DIR"/kaizo_245m.log "$OUT_DIR"/orchestrator.log "$VOL_DIR/" || true
ls -lh "$OUT_DIR"/*.roy3 | tee -a "$OUT_DIR/orchestrator.log"
echo "ALL_SIX_MODELS_COMPLETE" | tee "$OUT_DIR/DONE.flag"
