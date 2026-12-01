#!/usr/bin/env python3
"""Capture animated GIFs from local Three.js HTML pages (Playwright + ffmpeg)."""
from __future__ import annotations

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright


def capture(html: Path, out_gif: Path, seconds: float = 2.5, fps: int = 12, width: int = 640, height: int = 360) -> None:
    html = html.resolve()
    out_gif.parent.mkdir(parents=True, exist_ok=True)
    url = html.as_uri()
    frames = max(8, int(seconds * fps))
    with tempfile.TemporaryDirectory(prefix="roy3_gif_") as td:
        tdir = Path(td)
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle"])
            page = browser.new_page(viewport={"width": width, "height": height})
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(1200)
            for i in range(frames):
                page.screenshot(path=str(tdir / f"f{i:03d}.png"), type="png")
                page.wait_for_timeout(int(1000 / fps))
            browser.close()
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise SystemExit("ffmpeg not on PATH")
        # palette for smaller, cleaner gif
        palette = tdir / "palette.png"
        pattern = str(tdir / "f%03d.png")
        subprocess.check_call([
            ffmpeg, "-y", "-framerate", str(fps), "-i", pattern,
            "-vf", f"fps={fps},scale={width}:-1:flags=lanczos,palettegen=stats_mode=diff",
            str(palette),
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.check_call([
            ffmpeg, "-y", "-framerate", str(fps), "-i", pattern, "-i", str(palette),
            "-lavfi", f"fps={fps},scale={width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5",
            "-loop", "0", str(out_gif),
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"wrote {out_gif} ({out_gif.stat().st_size} bytes) from {html.name}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("html")
    ap.add_argument("out_gif")
    ap.add_argument("--seconds", type=float, default=2.5)
    ap.add_argument("--fps", type=int, default=12)
    ap.add_argument("--width", type=int, default=640)
    ap.add_argument("--height", type=int, default=360)
    a = ap.parse_args()
    capture(Path(a.html), Path(a.out_gif), a.seconds, a.fps, a.width, a.height)


if __name__ == "__main__":
    main()
