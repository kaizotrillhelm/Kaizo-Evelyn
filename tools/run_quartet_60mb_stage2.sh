#!/usr/bin/env bash
# tools/run_quartet_60mb_stage2.sh
# Next-Stage (~58 MB Dense ROY3 Sweet-Spot) Parallel Quartet Trainer
# Requires explicit user sign-off after all 4 ~20 MB Quartet models pass prove_tangible_work_gate.js (AGENTS.md Rule 1).
set -euo pipefail
export PYTHONUNBUFFERED=1

OUT_DIR="${1:-/runpod-volume/quartet_60mb}"
mkdir -p "$OUT_DIR"

PY_BIN=$(python3 -c "import sys; print(sys.executable)")
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then
    PY_BIN="$cand"
    break
  fi
done

STAGE2_FLAGS="--tokenizer data/quartet_60mb/quartet_60mb_vocab1024.json --CTX 2048 --D 768 --L 12 --H 12 --HID 2048 --kv-heads 4 --max-target-tokens 1900 --train-loops 2 --banach-align --banach-gamma 0.75 --banach-weight 0.03 --relu2 --optimizer muon --lr 2.0e-3 --muon-lr 0.014 --warmup-steps 120 --decay-frac 0.50 --ema 0.994 --bf16 --sdpa --z-loss 1e-4 --batch 24 --epochs 6 --val-frac 0.03"

echo "[STAGE-2 60MB QUARTET] Ready to train Kaizo, CandOR, Evelyn, and Phillips++ (~57.9 MB ROY3 each, 114M effective 2-loop params)"
"$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/candor_train.jsonl      "$OUT_DIR/candor_60m.roy3"      $STAGE2_FLAGS --cuda-device 0 --seed 202 > "$OUT_DIR/candor_60m.log"      2>&1 &
"$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/evelyn_train.jsonl      "$OUT_DIR/evelyn_60m.roy3"      $STAGE2_FLAGS --cuda-device 1 --seed 303 > "$OUT_DIR/evelyn_60m.log"      2>&1 &
"$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/kaizo_train.jsonl       "$OUT_DIR/kaizo_60m.roy3"       $STAGE2_FLAGS --cuda-device 2 --seed 101 > "$OUT_DIR/kaizo_60m.log"       2>&1 &
"$PY_BIN" -u tools/train_roy3.py data/quartet_60mb/phillips_pp_train.jsonl "$OUT_DIR/phillips_pp_60m.roy3" $STAGE2_FLAGS --cuda-device 3 --seed 404 > "$OUT_DIR/phillips_pp_60m.log" 2>&1 &
wait
echo "[STAGE-2 60MB QUARTET] ALL_4_MODELS_COMPLETE_OK"
