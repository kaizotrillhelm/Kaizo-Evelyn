#!/usr/bin/env bash
set -euo pipefail

# tools/run_3_kaizo_2xh100_fused.sh
# Fused PyTorch 2.8 Hopper GQA (`enable_gqa=True`), fused `F.rms_norm`, contiguous RoPE, static z-loss,
# zero CPU-GPU microbatch stalls, and `torch.compile(dynamic=True)` across 2x NVIDIA H100 80GB HBM3:
#   - Lane A (GPU 0): kaizo_245m.roy3 (246,724,874 B)
#   - Lane B (GPU 1): kaizo_60m.roy3 (resumed from completed Ep 1 kaizo_60m.pt!) -> kaizo_120m.roy3 (123,575,562 B)

ROOT_DIR="/workspace"
cd "$ROOT_DIR"

export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"
export PYTHONUNBUFFERED=1

OUT_DIR="/runpod-volume/quartet_3loop_8k_out"
mkdir -p "$OUT_DIR/logs"
TOK="data/quartet_3loop_8k/quartet_vocab8192_bpe.json"
TELEM_CSV="$OUT_DIR/logs/gpu_telemetry.csv"

if [ ! -f "$TELEM_CSV" ]; then
  echo "timestamp,gpu_idx,util_gpu_pct,mem_used_mib,mem_total_mib,power_w,temp_c" > "$TELEM_CSV"
fi
(
  while true; do
    ts=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    nvidia-smi --query-gpu=index,utilization.gpu,memory.used,memory.total,power.draw,temperature.gpu --format=csv,noheader,nounits | \
      awk -v t="$ts" -F', *' '{printf "%s,%s,%s,%s,%s,%s,%s\n", t, $1, $2, $3, $4, $5, $6}' >> "$TELEM_CSV" 2>/dev/null || true
    sleep 15
  done
) &
TELEM_PID=$!
trap 'kill "$TELEM_PID" 2>/dev/null || true' EXIT

echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] VERIFYING FUSED HOPPER GQA + COMPILE VRAM & THROUGHPUT ==="
COMPILE_FLAG=""
if CUDA_VISIBLE_DEVICES=0 python3 - <<'PY'
import sys, time, torch
sys.path.insert(0, "tools")
import train_roy3 as tr

dev = "cuda:0"
tr.SDPA["on"] = True
m = tr.Roy3Torch(8192, 8192, 1280, 18, 20, 3584, True, 5, 3, kv_heads=4, relu2=True, banach_align=True, banach_gamma=0.75).to(dev)
mc = torch.compile(m, dynamic=True)
for seq_len in (2048, 6200):
    torch.cuda.reset_peak_memory_stats(dev)
    t0 = time.perf_counter()
    x = torch.randint(2, 8192, (6, seq_len), device=dev)
    y = torch.randint(2, 8192, (6, seq_len), device=dev)
    with torch.autocast("cuda", dtype=torch.bfloat16):
        logits, _, _ = mc(x)
    logits = logits.float()
    loss = torch.nn.functional.cross_entropy(logits.view(-1, 8192), y.view(-1)) + 0.03 * m._last_banach_loss
    lz = torch.logsumexp(logits, dim=-1)
    loss = loss + 1e-4 * (lz * lz).mean()
    loss.backward()
    torch.cuda.synchronize(dev)
    dt = time.perf_counter() - t0
    pk = torch.cuda.max_memory_allocated(dev) / (1024**3)
    print(f"COMPILE CHECK kaizo_245m batch=6 seq={seq_len}: {dt:.2f}s, peak={pk:.2f} GiB", flush=True)
    assert pk < 72.0
    m.zero_grad(set_to_none=True)
PY
then
  COMPILE_FLAG="--compile"
  B245=6; GA245=4
  B120=10; GA120=3
  B60=16; GA60=2
  echo "ENABLED --compile (dynamic=True) + high-throughput microbatches (6 / 10 / 16)"
else
  COMPILE_FLAG=""
  B245=6; GA245=4
  B120=8; GA120=3
  B60=12; GA60=2
  echo "FALLBACK to fused eager Hopper GQA + F.rms_norm (microbatches 6 / 8 / 12)"
fi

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
  --decay-frac 0.50
  --ema 0.994
  --bf16
  --sdpa
  --z-loss 1e-4
  --epochs 6
  --val-frac 0.02
  --save-every 1
  --cuda-device 0
)
if [ -n "$COMPILE_FLAG" ]; then
  COMMON+=("$COMPILE_FLAG")
fi

T_START=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] LAUNCHING FUSED 2x-H100 PARALLEL KAIZO SUITE ==="

# Lane A (GPU 0): kaizo_245m.roy3 (resumes if kaizo_245m.pt exists!)
(
  export CUDA_VISIBLE_DEVICES=0
  RES245=()
  if [ -f "$OUT_DIR/kaizo_245m.pt" ]; then
    RES245=(--resume "$OUT_DIR/kaizo_245m.pt")
  fi
  t0=$(date +%s)
  echo "[$(date -u +%H:%M:%SZ)] [GPU 0] START kaizo_245m.roy3 (batch=$B245 grad_accum=$GA245 $COMPILE_FLAG)"
  python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_245m_train.jsonl "$OUT_DIR/kaizo_245m.roy3" \
    "${COMMON[@]}" "${RES245[@]}" --CTX 8192 --max-target-tokens 6000 \
    --D 1280 --L 18 --H 20 --HID 3584 \
    --lr 1.3e-3 --muon-lr 0.010 --batch "$B245" --grad-accum "$GA245" --seed 2451 \
    --checkpoint "$OUT_DIR/kaizo_245m.pt" \
    >> "$OUT_DIR/logs/kaizo_245m.log" 2>&1
  t1=$(date +%s)
  sz=$(stat -c%s "$OUT_DIR/kaizo_245m.roy3")
  echo "[$(date -u +%H:%M:%SZ)] [GPU 0] DONE kaizo_245m.roy3 (${sz} bytes) in $((t1 - t0))s"
) &
PID_LANE_A=$!

# Lane B (GPU 1): kaizo_60m.roy3 (resumes from Ep 1 kaizo_60m.pt!) -> kaizo_120m.roy3
(
  export CUDA_VISIBLE_DEVICES=1
  t0=$(date +%s)
  if [ ! -f "$OUT_DIR/kaizo_60m.roy3" ]; then
    RES60=()
    if [ -f "$OUT_DIR/kaizo_60m.pt" ]; then
      RES60=(--resume "$OUT_DIR/kaizo_60m.pt")
    fi
    echo "[$(date -u +%H:%M:%SZ)] [GPU 1] RESUME/START kaizo_60m.roy3 (batch=$B60 grad_accum=$GA60 $COMPILE_FLAG)"
    python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_60m_train.jsonl "$OUT_DIR/kaizo_60m.roy3" \
      "${COMMON[@]}" "${RES60[@]}" --CTX 8192 --max-target-tokens 6000 \
      --D 768 --L 12 --H 12 --HID 2048 \
      --lr 2.0e-3 --muon-lr 0.014 --batch "$B60" --grad-accum "$GA60" --seed 101 \
      --checkpoint "$OUT_DIR/kaizo_60m.pt" \
      >> "$OUT_DIR/logs/kaizo_60m.log" 2>&1
  fi
  t1=$(date +%s)
  sz60=$(stat -c%s "$OUT_DIR/kaizo_60m.roy3")
  echo "[$(date -u +%H:%M:%SZ)] [GPU 1] DONE kaizo_60m.roy3 (${sz60} bytes) in $((t1 - t0))s"

  t2=$(date +%s)
  RES120=()
  if [ -f "$OUT_DIR/kaizo_120m.pt" ]; then
    RES120=(--resume "$OUT_DIR/kaizo_120m.pt")
  fi
  echo "[$(date -u +%H:%M:%SZ)] [GPU 1] START kaizo_120m.roy3 (batch=$B120 grad_accum=$GA120 $COMPILE_FLAG)"
  python3 tools/train_roy3.py data/quartet_3loop_8k/kaizo_120m_train.jsonl "$OUT_DIR/kaizo_120m.roy3" \
    "${COMMON[@]}" "${RES120[@]}" --CTX 8192 --max-target-tokens 6000 \
    --D 1024 --L 15 --H 16 --HID 2816 \
    --lr 1.6e-3 --muon-lr 0.012 --batch "$B120" --grad-accum "$GA120" --seed 1201 \
    --checkpoint "$OUT_DIR/kaizo_120m.pt" \
    >> "$OUT_DIR/logs/kaizo_120m.log" 2>&1
  t3=$(date +%s)
  sz120=$(stat -c%s "$OUT_DIR/kaizo_120m.roy3")
  echo "[$(date -u +%H:%M:%SZ)] [GPU 1] DONE kaizo_120m.roy3 (${sz120} bytes) in $((t3 - t2))s"
) &
PID_LANE_B=$!

FAIL=0
if ! wait "$PID_LANE_B"; then
  echo "ERROR: Lane B failed!"
  tail -n 50 "$OUT_DIR/logs/kaizo_60m.log" "$OUT_DIR/logs/kaizo_120m.log" 2>/dev/null || true
  FAIL=1
fi
if ! wait "$PID_LANE_A"; then
  echo "ERROR: Lane A failed!"
  tail -n 50 "$OUT_DIR/logs/kaizo_245m.log" 2>/dev/null || true
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then
  echo "KAIZO_2XH100_FAILED"
  exit 1
fi

T_END=$(date +%s)
echo "=== [$(date -u +%Y-%m-%dT%H:%M:%SZ)] ALL 3 KAIZO MODELS COMPLETE IN $((T_END - T_START))s ==="
ls -lh "$OUT_DIR"/kaizo_*.roy3 "$OUT_DIR/logs"/*.log "$TELEM_CSV"

tar -cf /workspace/kaizo_3models_final.tar -C "$OUT_DIR" \
  kaizo_60m.roy3 kaizo_120m.roy3 kaizo_245m.roy3 \
  logs/kaizo_60m.log logs/kaizo_120m.log logs/kaizo_245m.log logs/gpu_telemetry.csv

echo "ALL_3_KAIZO_COMPLETE_OK"
