#!/usr/bin/env python3
"""Detaches /workspace/tools/run_kaizo_waves_h100.sh cleanly without holding SSH stdout open."""
import subprocess

log_f = open("/workspace/kaizo_waves.log", "ab")
p = subprocess.Popen(
    ["bash", "/workspace/tools/run_kaizo_waves_h100.sh"],
    stdin=open("/dev/null", "rb"),
    stdout=log_f,
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
print(f"SPAWNED_KAIZO_WAVES_PID={p.pid}", flush=True)
