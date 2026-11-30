#!/usr/bin/env python3
import subprocess
log_f = open("/workspace/lane_a_gpu0.log", "ab")
p = subprocess.Popen(
    ["bash", "/workspace/tools/run_lane_a_gpu0.sh"],
    stdin=open("/dev/null", "rb"),
    stdout=log_f,
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
print(f"SPAWNED_LANE_A_PID={p.pid}", flush=True)
