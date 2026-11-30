#!/usr/bin/env bash
set -euo pipefail
VOL_OUT="/runpod-volume/quartet_kp_60mb"
cd /workspace/kp60
PY_BIN="/usr/local/bin/python"
for cand in /venv/main/bin/python /opt/conda/bin/python /usr/local/bin/python /usr/bin/python3; do
  if [ -x "$cand" ] && "$cand" -c "import torch" 2>/dev/null; then PY_BIN="$cand"; break; fi
done
# Hide kaizo_60m.roy3 temporarily so telemetry only evaluates phillips_pp_60m.roy3 in ~45s (kaizo was already evaluated on H100!)
mv "$VOL_OUT/kaizo_60m.roy3" "$VOL_OUT/kaizo_60m.roy3.done" 2>/dev/null || true
"$PY_BIN" -u tools/run_exhaustive_gpu_telemetry_60mb.py "$VOL_OUT" | tee "$VOL_OUT/phillips_pp_gpu_telemetry.log"
mv "$VOL_OUT/runpod_60mb_gpu_exhaustive_telemetry.json" "$VOL_OUT/phillips_pp_60mb_gpu_exhaustive_telemetry.json"
mv "$VOL_OUT/kaizo_60m.roy3.done" "$VOL_OUT/kaizo_60m.roy3" 2>/dev/null || true
tar -czf /workspace/phillips_pp_60mb_results.tar.gz -C "$VOL_OUT" phillips_pp_60m.roy3 phillips_pp_60m.log phillips_pp.eshf phillips_pp_60mb_gpu_exhaustive_telemetry.json pod_environment_verbose.log gpu_live_utilization.log phillips_pp_gpu_telemetry.log
echo "[PHILLIPS-PP-60MB] FINALIZE_OK"