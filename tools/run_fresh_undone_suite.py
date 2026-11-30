#!/usr/bin/env python3
"""Fresh undone ROY3 tests: four device modes, a clock, and a log for every run.

Does not train and does not edit the two inference engines. Device order for every
item is cpu_both_gpus, cpu_only, cpu_gpu0, cpu_gpu1. Kaizo 245 MB runs first.
"""
from __future__ import annotations

import argparse
import filecmp
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PULL = ROOT / "models" / "runpod_pull_2026-11-29" / "runpod-volume"
BANKS = ROOT / "data" / "fresh_undone_2026-11-29"
RESULTS = ROOT / "results" / "fresh_undone_2026-11-29"
DUAL = ROOT / "tools" / "roy3_cpu_dual_gpu_pipeline.py"
HYBRID = ROOT / "tools" / "roy3_hybrid_cpu_gpu.py"

DEVICES = ("cpu_both_gpus", "cpu_only", "cpu_gpu0", "cpu_gpu1")
PY_CANDIDATES = (
    Path(r"G:\conda_envs\3dwithtrellis\python.exe"),
    Path(sys.executable),
)

BANNED_BRAND = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|"
    r"Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|"
    r"Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|"
    r"Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b",
    re.I,
)
BANNED_HUMAN = re.compile(
    r"\b(makeAvatar|makeDummy|makeMannequin|makeStickman|makePuppet|boxperson|mannequin)\b",
    re.I,
)
FENCE_RE = re.compile(r"```([A-Za-z0-9_+-]*)\s*([\s\S]*?)```")

LANG_EXT = {"cpp": "cpp", "rust": "rs", "python": "py", "asm": "asm"}
FENCE_LANG = {
    "cpp": ("cpp", "c++", "cc"),
    "rust": ("rust", "rs"),
    "python": ("python", "py"),
    "asm": ("nasm", "asm", "s"),
}


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def token_cap(level: int) -> int:
    if level <= 3:
        return 700
    if level <= 6:
        return 1400
    if level <= 8:
        return 2200
    return 3500


def run_timeout(device: str, level: int) -> int:
    if device == "cpu_only":
        return 6 * 3600 if level >= 7 else 3 * 3600
    return 2 * 3600 if level >= 7 else 3600


def find_python() -> str:
    for cand in PY_CANDIDATES:
        if cand.is_file():
            return str(cand)
    found = shutil.which("python")
    if found:
        return found
    raise SystemExit("No Python interpreter found for the ROY3 engines.")


def same_bytes(a: Path, b: Path) -> bool:
    if not a.is_file() or not b.is_file():
        return False
    if a.stat().st_size != b.stat().st_size:
        return False
    return filecmp.cmp(a, b, shallow=False)


def pick_first_existing(*paths: Path) -> Path:
    for p in paths:
        if p.is_file():
            return p
    return paths[0]


def model_roster() -> list[dict]:
    q3_local = ROOT / "models" / "quartet_3loop_8k"
    q3_pull = PULL / "quartet_3loop_8k_out"
    rows = [
        {"slug": "kaizo_245m", "persona": "kaizo", "path": pick_first_existing(q3_local / "kaizo_245m.roy3", q3_pull / "kaizo_245m.roy3")},
        {"slug": "kaizo_120m", "persona": "kaizo", "path": pick_first_existing(q3_local / "kaizo_120m.roy3", q3_pull / "kaizo_120m.roy3")},
        {"slug": "kaizo_60m", "persona": "kaizo", "path": pick_first_existing(q3_local / "kaizo_60m.roy3", q3_pull / "kaizo_60m.roy3")},
    ]
    eight = PULL / "quartet_8k_bpe" / "kaizo_60m_8k.roy3"
    three = rows[2]["path"]
    if eight.is_file() and not same_bytes(eight, three):
        rows.append({"slug": "kaizo_60m_8k", "persona": "kaizo", "path": eight})
    rows.append({"slug": "kaizo_60m_quartet", "persona": "kaizo", "path": PULL / "quartet_60mb" / "kaizo_60m.roy3"})
    rows.append({"slug": "phillips_pp_60m", "persona": "phillips", "path": pick_first_existing(q3_local / "phillips_pp_60m.roy3", PULL / "quartet_60mb" / "phillips_pp_60m.roy3")})
    rows.append({"slug": "evelyn_sovereign_100m_full", "persona": "evelyn", "path": pick_first_existing(ROOT / "models" / "evelyn" / "evelyn_sovereign_100m_full.roy3", PULL / "evelyn" / "evelyn_sovereign_100m_full.roy3")})
    rows.append({"slug": "evelyn_sovereign_100m_mid", "persona": "evelyn", "path": pick_first_existing(ROOT / "models" / "evelyn" / "evelyn_sovereign_100m_mid.roy3", PULL / "evelyn" / "evelyn_sovereign_100m_mid.roy3")})
    rows.append({"slug": "evelyn_sovereign_100m_micro", "persona": "evelyn", "path": pick_first_existing(ROOT / "models" / "evelyn" / "evelyn_sovereign_100m_micro.roy3", PULL / "evelyn" / "evelyn_sovereign_100m_micro.roy3")})
    rows.append({"slug": "evelyn_60m", "persona": "evelyn", "path": pick_first_existing(q3_local / "evelyn_60m.roy3", PULL / "quartet_60mb" / "evelyn_60m.roy3")})
    rows.append({"slug": "candor_60m", "persona": "candor", "path": pick_first_existing(q3_local / "candor_60m.roy3", PULL / "quartet_60mb" / "candor_60m.roy3")})
    return rows


def load_bank(persona: str) -> list[dict]:
    name = {
        "kaizo": "kaizo_threejs_1to10.json",
        "phillips": "phillips_code_1to10.json",
        "evelyn": "evelyn_facts_1to10.json",
        "candor": "candor_facts_1to10.json",
    }[persona]
    rows = json.loads((BANKS / name).read_text(encoding="utf-8"))
    rows.sort(key=lambda r: (int(r["level"]), r["id"]))
    return rows


def find_browser() -> str | None:
    for cand in (
        r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ):
        if Path(cand).is_file():
            return cand
    return None


def nvidia_smi() -> str:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return "nvidia-smi not on PATH\n"
    try:
        r = subprocess.run(
            [exe, "--query-gpu=index,name,utilization.gpu,memory.used,memory.total", "--format=csv"],
            capture_output=True, text=True, timeout=30,
        )
        return (r.stdout or "") + (r.stderr or "")
    except Exception as exc:
        return "nvidia-smi failed: %s\n" % exc


def strip_one_fence(text: str) -> str:
    clean = re.sub(r"^\s*```[A-Za-z0-9_+-]*\s*", "", text or "")
    clean = re.sub(r"\s*```\s*$", "", clean).strip()
    return clean


def extract_fenced(text: str, lang: str) -> str:
    wanted = FENCE_LANG.get(lang, ())
    found = FENCE_RE.findall(text or "")
    for tag, body in found:
        if tag.lower() in wanted:
            return body.strip()
    if found:
        return found[0][1].strip()
    return strip_one_fence(text)


def parse_json_blob(text: str) -> dict | None:
    if not text:
        return None
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        return json.loads(text[start:end + 1])
    except json.JSONDecodeError:
        return None


def finished(run_dir: Path) -> bool:
    path = run_dir / "timing.json"
    if not path.is_file():
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return False
    return data.get("exitCode") == 0 and "wallClockSec" in data


def audit_html(html: str) -> dict:
    importmap_ok = None
    exec_scripts: list[str] = []
    for attrs, body in re.findall(r"<script([^>]*)>([\s\S]*?)</script>", html, re.I):
        if re.search(r'type\s*=\s*["\']?importmap["\']?', attrs, re.I):
            try:
                parsed_im = json.loads(body.strip())
                importmap_ok = isinstance(parsed_im, dict) and isinstance(parsed_im.get("imports"), dict)
            except Exception:
                importmap_ok = False
        else:
            if body.strip():
                exec_scripts.append(body)

    script = "\n".join(exec_scripts).strip()
    node = shutil.which("node")
    if not script:
        syntax = {"ok": False, "stderr": "no executable <script> tag found in output"}
    elif node:
        tmp = RESULTS / "_syntax_check.mjs"
        tmp.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(script, encoding="utf-8")
        try:
            r = subprocess.run([node, "--check", str(tmp)], capture_output=True, text=True, timeout=20)
            syntax = {"ok": r.returncode == 0, "stderr": (r.stderr or "")[:2000]}
        except Exception as exc:
            syntax = {"ok": False, "stderr": str(exc)}
        try:
            tmp.unlink()
        except OSError:
            pass
    else:
        syntax = {"ok": None, "stderr": "node not on PATH"}

    return {
        "hasDoctype": bool(re.search(r"<!doctype\s+html>", html, re.I)) and bool(re.search(r"</html>\s*$", html.strip(), re.I)),
        "hasImportMap": importmap_ok is True,
        "hasThreeScene": "THREE.Scene" in html or "new THREE.Scene" in html,
        "hasRenderer": "WebGLRenderer" in html,
        "hasAnimLoop": "requestAnimationFrame" in html,
        "brandClean": BANNED_BRAND.search(html) is None,
        "noMannequin": BANNED_HUMAN.search(html) is None,
        "nodeSyntax": syntax,
    }


def audit_fact(text: str, persona: str) -> dict:
    stripped = (text or "").strip()
    return {
        "nonEmpty": len(stripped) >= 20,
        "charLength": len(stripped),
        "brandClean": BANNED_BRAND.search(stripped) is None,
        "candorSpellingClean": re.search(r"\bCandor\b|\bcandor\b", stripped) is None,
        "noCodeLeak": not bool(re.search(r"<!doctype\s+html>|new\s+THREE\.|export\s+function\s+", stripped, re.I)),
    }


def screenshot(browser: str | None, html_path: Path, png_path: Path) -> dict:
    if not browser:
        return {"taken": False, "reason": "no Brave, Chrome, or Edge on this PC"}
    if not html_path.is_file():
        return {"taken": False, "reason": "no html file"}
    raw_html = html_path.read_text(encoding="utf-8", errors="replace")
    if not (re.search(r"<!doctype\s+html>|<html\b", raw_html, re.I) and re.search(r"<script\b|<canvas\b", raw_html, re.I)):
        return {"taken": False, "reason": "output is not a runnable HTML/canvas document"}
    url = "file:///" + str(html_path).replace("\\", "/")
    try:
        subprocess.run(
            [
                browser, "--headless=new", "--enable-webgl", "--ignore-gpu-blocklist",
                "--use-angle=d3d11", "--window-size=1280,720", "--virtual-time-budget=5800",
                "--hide-scrollbars", "--screenshot=" + str(png_path), url,
            ],
            capture_output=True, text=True, timeout=45,
        )
    except Exception as exc:
        return {"taken": False, "reason": str(exc)}
    ok = png_path.is_file() and png_path.stat().st_size > 5000
    return {"taken": ok, "path": str(png_path) if ok else None, "browser": browser}


def find_vcvars64() -> str | None:
    for root_pf in (os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")):
        for ver in ("2022", "18"):
            for ed in ("Community", "Professional", "Enterprise", "BuildTools"):
                cand = Path(root_pf) / "Microsoft Visual Studio" / ver / ed / "VC" / "Auxiliary" / "Build" / "vcvars64.bat"
                if cand.is_file():
                    return str(cand)
    return None


def compile_code(lang: str, src: Path, log_path: Path) -> dict:
    lines = []
    use_shell = False
    compiler_name = lang
    if lang == "python":
        exe = find_python()
        cmd = [exe, "-m", "py_compile", str(src)]
        compiler_name = Path(exe).name
    elif lang == "cpp":
        exe = shutil.which("g++")
        if exe:
            cmd = [exe, "-fsyntax-only", str(src)]
            compiler_name = "g++"
        else:
            vcvars = find_vcvars64()
            if not vcvars:
                log_path.write_text("g++ and cl.exe not found\n", encoding="utf-8")
                return {"compiler": "g++", "present": False, "exitCode": None}
            cmd = f'cmd /s /c ""{vcvars}" >nul && cl /nologo /Zs /EHsc /std:c++20 "{src}""'
            use_shell = True
            compiler_name = "cl.exe"
    elif lang == "rust":
        exe = shutil.which("rustc")
        if not exe:
            cargo_rustc = Path.home() / ".cargo" / "bin" / "rustc.exe"
            if cargo_rustc.is_file():
                exe = str(cargo_rustc)
        if not exe:
            log_path.write_text("rustc not on PATH\n", encoding="utf-8")
            return {"compiler": "rustc", "present": False, "exitCode": None}
        meta = src.with_suffix(".rmeta")
        cmd = [exe, "--edition", "2021", "--crate-type", "lib", "--emit=metadata", "-o", str(meta), str(src)]
        compiler_name = "rustc"
    else:
        exe = shutil.which("nasm")
        if not exe:
            log_path.write_text("nasm not on PATH\n", encoding="utf-8")
            return {"compiler": "nasm", "present": False, "exitCode": None}
        obj = src.with_suffix(".obj")
        cmd = [exe, "-f", "win64", "-o", str(obj), str(src)]
        compiler_name = "nasm"
    lines.append(cmd if isinstance(cmd, str) else " ".join(cmd))
    try:
        r = subprocess.run(cmd, shell=use_shell, capture_output=True, text=True, timeout=60)
        lines.append(r.stdout or "")
        lines.append(r.stderr or "")
        lines.append("exit %s" % r.returncode)
        code = r.returncode
    except Exception as exc:
        lines.append(str(exc))
        code = None
    log_path.write_text("\n".join(lines), encoding="utf-8")
    for extra in (src.with_suffix(".obj"), src.with_suffix(".rmeta"), src.with_suffix(".pyc")):
        try:
            extra.unlink()
        except OSError:
            pass
    pycache = src.parent / "__pycache__"
    if pycache.is_dir():
        shutil.rmtree(pycache, ignore_errors=True)
    return {"compiler": compiler_name, "present": True, "exitCode": code}


def child_env(device: str) -> dict:
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    if device == "cpu_both_gpus":
        env.pop("CUDA_VISIBLE_DEVICES", None)
    elif device == "cpu_only":
        env["CUDA_VISIBLE_DEVICES"] = ""
    elif device == "cpu_gpu0":
        env["CUDA_VISIBLE_DEVICES"] = "0"
    else:
        env["CUDA_VISIBLE_DEVICES"] = "1"
    return env


def engine_cmd(python: str, device: str, model: Path, prompt_path: Path, run_dir: Path, kind: str, lang: str, max_tokens: int) -> tuple[list[str], Path]:
    if device == "cpu_both_gpus":
        if kind == "threejs":
            out_path = run_dir / "output.html"
        elif kind == "code":
            out_path = run_dir / ("output." + LANG_EXT[lang])
        else:
            out_path = run_dir / "output.txt"
        cmd = [
            python, "-u", str(DUAL),
            "--model", str(model),
            "--vocab", "auto",
            "--prompt-file", str(prompt_path),
            "--max-tokens", str(max_tokens),
            "--resize-ctx", "0",
            "--cpu-threads", "12",
            "--out-html", str(out_path),
            "--out-meta", str(run_dir / "engine_meta.json"),
        ]
        return cmd, out_path
    out_json = run_dir / "engine_out.json"
    jobs = run_dir / "jobs.json"
    jobs.write_text(json.dumps([{"prompt": prompt_path.read_text(encoding="utf-8"), "maxTokens": max_tokens}]), encoding="utf-8")
    cmd = [
        python, "-u", str(HYBRID),
        "--model", str(model),
        "--vocab", "auto",
        "--cpu-layers", "99" if device == "cpu_only" else "2",
        "--cpu-threads", "8",
        "--cuda-device", "0",
        "--resize-ctx", "0",
        "--max-tokens", str(max_tokens),
        "--jobs-json", str(jobs),
        "--out-json", str(out_json),
    ]
    return cmd, out_json


def materialize_hybrid(run_dir: Path, kind: str, lang: str) -> Path | None:
    payload_path = run_dir / "engine_out.json"
    if not payload_path.is_file():
        return None
    try:
        payload = json.loads(payload_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    results = payload.get("results") or []
    text = results[0].get("text", "") if results else ""
    (run_dir / "raw.txt").write_text(text, encoding="utf-8")
    if kind == "threejs":
        dest = run_dir / "output.html"
        dest.write_text(strip_one_fence(text) + "\n", encoding="utf-8")
        return dest
    if kind == "code":
        body = extract_fenced(text, lang)
        dest = run_dir / ("output." + LANG_EXT[lang])
        dest.write_text(body + "\n", encoding="utf-8")
        (run_dir / "output.txt").write_text(body + "\n", encoding="utf-8")
        return dest
    dest = run_dir / "output.txt"
    dest.write_text(strip_one_fence(text) + "\n", encoding="utf-8")
    return dest


def timing_from_engine(device: str, run_dir: Path, stdout: str) -> dict:
    info: dict = {}
    if device == "cpu_both_gpus":
        meta_path = run_dir / "engine_meta.json"
        if meta_path.is_file():
            try:
                info = json.loads(meta_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                info = {}
        if not info:
            info = parse_json_blob(stdout) or {}
    else:
        payload_path = run_dir / "engine_out.json"
        if payload_path.is_file():
            try:
                payload = json.loads(payload_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                payload = {}
            results = payload.get("results") or [{}]
            row = results[0] if results else {}
            tel = row.get("batchTelemetry") or {}
            info = {
                "generatedTokens": row.get("generatedTokens"),
                "wallSec": round((tel.get("wallMs") or 0) / 1000.0, 2),
                "prefillSec": round((tel.get("prefillMs") or 0) / 1000.0, 2),
                "decodeSec": round((tel.get("decodeMs") or 0) / 1000.0, 2),
                "tokPerSec": tel.get("batchAggregateTokPerSec"),
                "gpuName": payload.get("gpuName") or tel.get("gpuName"),
                "cpuLayers": payload.get("cpuLayers"),
                "gpuLayers": payload.get("gpuLayers"),
                "cpuComputeMs": tel.get("cpuComputeMs"),
                "gpuComputeMs": tel.get("gpuComputeMs"),
                "peakVramMiB": tel.get("peakVramMiB"),
            }
    keep = (
        "wallSec", "prefillSec", "decodeSec", "tokPerSec", "decodeTokPerSec",
        "generatedTokens", "promptTokens", "gpuName", "cpuLayers", "gpuLayers",
        "pipelineStages", "cpuComputeMs", "gpuComputeMs", "peakVramMiB", "speculativeTelemetry",
    )
    return {k: info.get(k) for k in keep if k in info}


class Log:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.fh = path.open("a", encoding="utf-8")

    def line(self, text: str) -> None:
        print(text, flush=True)
        self.fh.write(text + "\n")
        self.fh.flush()

    def close(self) -> None:
        self.fh.close()


def append_suite(row: dict) -> None:
    path = RESULTS / "suite.jsonl"
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def one_run(python: str, browser: str | None, model: dict, item: dict, device: str, log: Log) -> None:
    level = int(item["level"])
    kind = item.get("kind") or ("threejs" if model["persona"] == "kaizo" else "fact")
    lang = item.get("lang") or ""
    run_dir = RESULTS / model["slug"] / device / ("L%02d_%s" % (level, item["id"]))
    run_dir.mkdir(parents=True, exist_ok=True)
    if finished(run_dir):
        log.line("SKIP %s %s L%d %s" % (model["slug"], device, level, item["id"]))
        return
    prompt_path = run_dir / "prompt.txt"
    prompt_path.write_text(item["prompt"].strip() + "\n", encoding="utf-8")
    cap = token_cap(level)
    cmd, _out = engine_cmd(python, device, model["path"], prompt_path, run_dir, kind, lang, cap)
    (run_dir / "command.txt").write_text(" ".join(cmd) + "\n", encoding="utf-8")
    smi_before = ""
    if device != "cpu_only":
        smi_before = "=== before %s ===\n%s" % (utc_now(), nvidia_smi())
    started = utc_now()
    t0 = time.perf_counter()
    log.line("RUN %s %s L%d %s cap=%d" % (model["slug"], device, level, item["id"], cap))
    timed_out = False
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(ROOT),
            env=child_env(device),
            capture_output=True,
            text=True,
            timeout=run_timeout(device, level),
            errors="replace",
        )
        code = proc.returncode
        stdout, stderr = proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired as exc:
        timed_out = True
        code = None
        stdout = exc.stdout or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode("utf-8", "replace")
        stderr = exc.stderr or ""
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", "replace")
        stderr += "\nTIMEOUT after %ss\n" % run_timeout(device, level)
    wall = round(time.perf_counter() - t0, 2)
    (run_dir / "stdout.log").write_text(stdout, encoding="utf-8")
    (run_dir / "stderr.log").write_text(stderr, encoding="utf-8")
    if device != "cpu_only":
        (run_dir / "nvidia-smi.txt").write_text(smi_before + "=== after %s ===\n%s" % (utc_now(), nvidia_smi()), encoding="utf-8")
    artifact = None
    if device != "cpu_both_gpus":
        artifact = materialize_hybrid(run_dir, kind, lang)
    else:
        if kind == "threejs":
            artifact = run_dir / "output.html"
        elif kind == "code":
            artifact = run_dir / ("output." + LANG_EXT[lang])
            if artifact.is_file():
                (run_dir / "output.txt").write_text(artifact.read_text(encoding="utf-8"), encoding="utf-8")
        else:
            artifact = run_dir / "output.txt"
        if artifact.is_file() and not (run_dir / "raw.txt").is_file():
            (run_dir / "raw.txt").write_text(artifact.read_text(encoding="utf-8"), encoding="utf-8")
    audit = None
    shot = None
    compiled = None
    if kind == "threejs" and artifact and artifact.is_file():
        html = artifact.read_text(encoding="utf-8", errors="replace")
        audit = audit_html(html)
        shot = screenshot(browser, artifact, run_dir / "screenshot.png")
        audit["screenshot"] = shot
        (run_dir / "audit.json").write_text(json.dumps(audit, indent=2), encoding="utf-8")
    if kind == "code" and artifact and artifact.is_file():
        compiled = compile_code(lang, artifact, run_dir / "compile.log")
    if kind == "fact" and artifact and artifact.is_file():
        fact_txt = artifact.read_text(encoding="utf-8", errors="replace")
        audit = audit_fact(fact_txt, model["persona"])
        (run_dir / "audit.json").write_text(json.dumps(audit, indent=2), encoding="utf-8")
    engine_info = timing_from_engine(device, run_dir, stdout)
    timing = {
        "model": model["slug"],
        "modelPath": str(model["path"]),
        "device": device,
        "level": level,
        "id": item["id"],
        "kind": kind,
        "lang": lang or None,
        "maxTokens": cap,
        "startedAt": started,
        "endedAt": utc_now(),
        "wallClockSec": wall,
        "exitCode": 0 if code == 0 and not timed_out else code,
        "timedOut": timed_out,
        "output": str(artifact) if artifact else None,
        "engine": engine_info,
        "compile": compiled,
    }
    (run_dir / "timing.json").write_text(json.dumps(timing, indent=2), encoding="utf-8")
    suite_row = {
        "model": model["slug"],
        "device": device,
        "level": level,
        "id": item["id"],
        "seconds": wall,
        "generatedTokens": engine_info.get("generatedTokens"),
        "output": str(artifact) if artifact else None,
        "exitCode": timing["exitCode"],
        "timedOut": timed_out,
    }
    append_suite(suite_row)
    log.line("DONE %s %s L%d %s exit=%s wall=%.1fs tokens=%s" % (
        model["slug"], device, level, item["id"], timing["exitCode"], wall, engine_info.get("generatedTokens")))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--persona", default="all", choices=("all", "kaizo", "phillips", "evelyn", "candor"))
    ap.add_argument("--from-model", default="", help="Skip models before this slug, then continue.")
    ap.add_argument("--model", default="", help="Run only this model slug.")
    ap.add_argument("--device", default="", choices=("",) + DEVICES)
    ap.add_argument("--level", type=int, default=0, help="Run only this level. 0 means every level.")
    args = ap.parse_args()

    python = find_python()
    browser = find_browser()
    RESULTS.mkdir(parents=True, exist_ok=True)
    log = Log(RESULTS / "suite_driver.log")
    roster = model_roster()
    (RESULTS / "models_used.json").write_text(json.dumps([
        {"slug": m["slug"], "persona": m["persona"], "path": str(m["path"]), "bytes": m["path"].stat().st_size if m["path"].is_file() else None}
        for m in roster
    ], indent=2), encoding="utf-8")
    log.line("python %s" % python)
    log.line("browser %s" % (browser or "none"))
    log.line("models %s" % ", ".join(m["slug"] for m in roster))
    started = False
    if args.from_model:
        pass
    devices = (args.device,) if args.device else DEVICES
    for model in roster:
        if args.model and model["slug"] != args.model:
            continue
        if args.from_model and not started:
            if model["slug"] != args.from_model:
                continue
            started = True
        if args.persona != "all" and model["persona"] != args.persona:
            continue
        if not model["path"].is_file():
            log.line("MISSING %s %s" % (model["slug"], model["path"]))
            append_suite({"model": model["slug"], "missing": str(model["path"]), "exitCode": None})
            continue
        bank = load_bank(model["persona"])
        for device in devices:
            for item in bank:
                if args.level and int(item["level"]) != args.level:
                    continue
                one_run(python, browser, model, item, device, log)
    log.line("SUITE_DONE")
    log.close()


if __name__ == "__main__":
    main()
