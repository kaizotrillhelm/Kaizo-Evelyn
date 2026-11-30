#!/usr/bin/env python3
"""Detaches /workspace/tools/run_3_kaizo_2xh100.sh cleanly without holding SSH stdout open."""
import subprocess

log_f = open("/workspace/kaizo_2xh100_driver.log", "ab")
p = subprocess.Popen(
    ["bash", "/workspace/tools/run_3_kaizo_2xh100.sh"],
    stdin=open("/dev/null", "rb"),
    stdout=log_f,
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
print(f"SPAWNED_3_KAIZO_2XH100_PID={p.pid}", flush=True)
