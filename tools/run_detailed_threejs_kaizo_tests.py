#!/usr/bin/env python3
"""Run detailed [THREE_SCENE] prompts on Kaizo 245M, audit HTML, capture GIFs for passes."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
HYBRID = ROOT / "tools" / "roy3_hybrid_cpu_gpu.py"
PROMPTS = ROOT / "data" / "kaizo_detailed_threejs_2026-11-30" / "prompts.json"
MODEL = ROOT / "models" / "h100_final_2026-11-29" / "kaizo_245m.roy3"
VOCAB = ROOT / "models" / "quartet_3loop_8k" / "quartet_vocab8192_bpe.json"
OUT = ROOT / "results" / "kaizo_detailed_threejs_2026-11-30"
PY = Path(r"G:\conda_envs\3dwithtrellis\python.exe")
if not PY.is_file():
    PY = Path(sys.executable)

sys.path.insert(0, str(ROOT / "tools"))
from roy3_hybrid_cpu_gpu import load_subword_vocab  # noqa: E402
from run_fresh_undone_suite import audit_html, strip_one_fence  # noqa: E402

BANNED_HELD = ("World-Ship Atlantis Gyro-Core", "Neo Kaizostria Audio-Prism Plaza")


def utc() -> str:
    return datetime.now(timezone.utc).isoformat()


def extract_html(text: str) -> str:
    clean = strip_one_fence(text or "")
    m = re.search(r"<!doctype\s+html|<html\b", clean, re.I)
    return (clean[m.start():] if m else clean).strip()


def structural_pass(audit: dict) -> bool:
    syn = (audit.get("nodeSyntax") or {}).get("ok")
    return bool(
        audit.get("hasDoctype")
        and audit.get("hasThreeScene")
        and audit.get("hasRenderer")
        and audit.get("hasAnimLoop")
        and audit.get("brandClean")
        and syn
    )


def capture_gif(html_path: Path, gif_path: Path, port: int) -> dict:
    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:
        return {"ok": False, "reason": f"playwright missing: {exc}"}
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return {"ok": False, "reason": "ffmpeg missing"}
    url = f"http://127.0.0.1:{port}/{html_path.name}"
    fps, seconds, w, h = 10, 2.8, 640, 360
    frames = max(8, int(seconds * fps))
    with tempfile.TemporaryDirectory(prefix="kz3d_") as td:
        tdir = Path(td)
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(
                    headless=True,
                    args=["--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle"],
                )
                page = browser.new_page(viewport={"width": w, "height": h})
                page.goto(url, wait_until="networkidle", timeout=90000)
                page.wait_for_timeout(1400)
                for i in range(frames):
                    page.screenshot(path=str(tdir / f"f{i:03d}.png"), type="png")
                    page.wait_for_timeout(int(1000 / fps))
                browser.close()
        except Exception as exc:
            return {"ok": False, "reason": str(exc)}
        pal = tdir / "palette.png"
        pat = str(tdir / "f%03d.png")
        try:
            subprocess.check_call(
                [ffmpeg, "-y", "-framerate", str(fps), "-i", pat,
                 "-vf", f"fps={fps},scale={w}:-1:flags=lanczos,palettegen=stats_mode=diff", str(pal)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            subprocess.check_call(
                [ffmpeg, "-y", "-framerate", str(fps), "-i", pat, "-i", str(pal),
                 "-lavfi", f"fps={fps},scale={w}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5",
                 "-loop", "0", str(gif_path)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except subprocess.CalledProcessError as exc:
            return {"ok": False, "reason": f"ffmpeg failed: {exc}"}
    ok = gif_path.is_file() and gif_path.stat().st_size > 8000
    return {"ok": ok, "path": str(gif_path) if ok else None, "bytes": gif_path.stat().st_size if gif_path.is_file() else 0}


def required_title_of(prompt: str) -> str | None:
    m = re.search(r"Title the page '([^']+)'", prompt)
    if m:
        return m.group(1)
    m = re.search(r"titled '([^']+)'", prompt)
    return m.group(1) if m else None


def main() -> int:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompts", type=Path, default=PROMPTS)
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args()
    prompts_path = a.prompts
    out = a.out
    out.mkdir(parents=True, exist_ok=True)
    items = json.loads(prompts_path.read_text(encoding="utf-8"))
    for it in items:
        for bad in BANNED_HELD:
            if bad in it["prompt"]:
                raise SystemExit(f"held-out title leaked into {it['id']}")
    tok = load_subword_vocab(str(VOCAB))
    jobs = []
    meta = []
    for it in items:
        n = len(tok["encode"](it["prompt"]))
        jobs.append({"prompt": it["prompt"], "maxTokens": 3200, "id": it["id"]})
        meta.append({"id": it["id"], "promptTokens": n})
        print(f"prompt {it['id']}: {n} tokens")
    jobs_path = out / "jobs.json"
    jobs_path.write_text(json.dumps(jobs, indent=2), encoding="utf-8")
    engine_out = out / "engine_out.json"
    cmd = [
        str(PY), "-u", str(HYBRID),
        "--model", str(MODEL),
        "--vocab", str(VOCAB),
        "--cpu-layers", "0",
        "--cpu-threads", "8",
        "--cuda-device", "0",
        "--gpu-dtype", "bf16",
        "--resize-ctx", "0",
        "--max-tokens", "3200",
        "--jobs-json", str(jobs_path),
        "--out-json", str(engine_out),
    ]
    (out / "command.txt").write_text(" ".join(cmd) + "\n", encoding="utf-8")
    print("RUN", " ".join(cmd))
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, errors="replace")
    wall = round(time.perf_counter() - t0, 2)
    (out / "stdout.log").write_text(proc.stdout or "", encoding="utf-8")
    (out / "stderr.log").write_text(proc.stderr or "", encoding="utf-8")
    if proc.returncode != 0 or not engine_out.is_file():
        print("ENGINE_FAIL", proc.returncode)
        print(proc.stderr[-2000:] if proc.stderr else "")
        return 1
    payload = json.loads(engine_out.read_text(encoding="utf-8"))
    results = payload.get("results") or []
    html_dir = out / "html"
    gif_dir = out / "gifs"
    html_dir.mkdir(exist_ok=True)
    gif_dir.mkdir(exist_ok=True)
    rows = []
    for i, it in enumerate(items):
        r = results[i] if i < len(results) else {}
        text = r.get("text") or ""
        html = extract_html(text)
        html_path = html_dir / f"{it['id']}.html"
        html_path.write_text(html + "\n", encoding="utf-8")
        (html_dir / f"{it['id']}.raw.txt").write_text(text, encoding="utf-8")
        audit = audit_html(html)
        required_title = required_title_of(it["prompt"])
        has_title = bool(required_title and required_title in html)
        ok = structural_pass(audit)
        near = bool(
            audit.get("hasThreeScene") and audit.get("hasRenderer") and audit.get("hasAnimLoop")
            and (audit.get("nodeSyntax") or {}).get("ok")
        )
        row = {
            "id": it["id"],
            "promptTokens": meta[i]["promptTokens"],
            "generatedTokens": r.get("generatedTokens"),
            "generatedChars": r.get("generatedChars"),
            "htmlChars": len(html),
            "requiredTitle": required_title,
            "hasRequiredTitle": has_title,
            "structuralPass": ok,
            "nearPass": near,
            "audit": audit,
            "html": str(html_path),
            "telemetry": r.get("batchTelemetry"),
        }
        rows.append(row)
        print(
            f"{it['id']}: structural={'PASS' if ok else 'FAIL'} near={'Y' if near else 'n'} "
            f"title={has_title} genTok={r.get('generatedTokens')} chars={len(html)}"
        )

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(html_dir), **kwargs)

        def log_message(self, *args):
            return

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = httpd.server_address[1]
    thr = Thread(target=httpd.serve_forever, daemon=True)
    thr.start()
    try:
        for row in rows:
            if not (row["structuralPass"] or row["nearPass"]):
                row["gif"] = {"ok": False, "reason": "structural fail"}
                continue
            gif_path = gif_dir / f"{row['id']}.gif"
            src = Path(row["html"])
            # wrap near-misses missing doctype so the browser can run the module
            if row["nearPass"] and not row["structuralPass"]:
                raw = src.read_text(encoding="utf-8", errors="replace")
                if not re.search(r"<!doctype", raw, re.I):
                    idx = raw.find("<script")
                    body = raw[idx:] if idx >= 0 else raw
                    wrapped = "<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">\n" + body
                    if "</html>" not in wrapped.lower():
                        wrapped += "\n</html>\n"
                    src = html_dir / f"{row['id']}_wrapped.html"
                    src.write_text(wrapped, encoding="utf-8")
            row["gif"] = capture_gif(src, gif_path, port)
            print(f"  gif {row['id']}: {row['gif']}")
    finally:
        httpd.shutdown()

    report = {
        "startedAt": utc(),
        "model": str(MODEL),
        "vocab": str(VOCAB),
        "promptsFile": str(prompts_path),
        "wallSec": wall,
        "gpu": payload.get("gpuName"),
        "engineExit": proc.returncode,
        "counts": {
            "prompts": len(rows),
            "structuralPass": sum(1 for r in rows if r["structuralPass"]),
            "nearPass": sum(1 for r in rows if r["nearPass"]),
            "titleHit": sum(1 for r in rows if r["hasRequiredTitle"]),
            "gifOk": sum(1 for r in rows if (r.get("gif") or {}).get("ok")),
        },
        "rows": rows,
    }
    (out / "suite_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    md = ["# Kaizo 245M detailed Three.js suite", "",
          f"- Prompts: `{prompts_path.name}`",
          f"- Wall: {wall}s on `{payload.get('gpuName')}`",
          f"- Structural: **{report['counts']['structuralPass']}/{report['counts']['prompts']}**",
          f"- Near-pass (scene+renderer+raf+syntax): **{report['counts']['nearPass']}/{report['counts']['prompts']}**",
          f"- Required title in HTML: **{report['counts']['titleHit']}/{report['counts']['prompts']}**",
          f"- GIFs captured: **{report['counts']['gifOk']}**",
          "",
          "| id | promptTok | genTok | structural | near | title | gif |",
          "|---|---:|---:|---|---|---|---|"]
    for r in rows:
        md.append(
            f"| `{r['id']}` | {r['promptTokens']} | {r.get('generatedTokens')} | "
            f"{'PASS' if r['structuralPass'] else 'FAIL'} | "
            f"{'Y' if r['nearPass'] else 'n'} | "
            f"{'yes' if r['hasRequiredTitle'] else 'no'} | "
            f"{'yes' if (r.get('gif') or {}).get('ok') else 'no'} |"
        )
    (out / "SUMMARY.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(json.dumps(report["counts"], indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
