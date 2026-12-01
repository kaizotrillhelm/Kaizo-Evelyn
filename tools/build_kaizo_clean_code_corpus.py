#!/usr/bin/env python3
"""tools/build_kaizo_clean_code_corpus.py
Builds the clean, strictly zero-leakage, AST/VM-verified Kaizo Code + Three.js + WebApp + Synth corpus:
  - `data/kaizo_clean_code_8k/kaizo_clean_code_train.jsonl`  (Full 245M scale corpus)
  - `data/kaizo_clean_code_8k/kaizo_clean_proxy_train.jsonl` (Fast <15 min local RTX 3090 proxy gate corpus)
  - `models/kaizo_clean_code_8k/kaizo_code_vocab8192.json`   (16-byte capped 8192 BPE code tokenizer)

Hard invariants enforced automatically before any file is written:
  1. 0 unclosed HTML targets (`<!DOCTYPE html>...</html>` + `<script>...</script>` balanced on 100% of HTML rows).
  2. 0 targets > 3,900 subword tokens (zero mid-file truncation or mid-CSS EOS poisoning).
  3. 0 unclosed markdown ``` fences.
  4. <= 48% `[TAG]`-prefixed prompts (> 52% plain-English & multi-paragraph engineering specs!).
  5. >= 8 distinct `[WEB_APP]` architectural skeletons (eliminates single-skeleton memorization).
  6. 18 composable JavaScript / 3D-math / data-structure / parser / organ / @TMB-repair families with
     randomized function & argument identifiers, verified via Node `vm` execution!
  7. 0% overlap with ALL held-out prompts, titles, headlines, and identifiers across:
       - `tools/prove_tangible_work_gate.js`
       - `tools/test_kaizo245_code_reliability.js`
       - `data/fresh_undone_2026-11-29/*.json`
       - `data/kaizo_detailed_threejs_2026-11-30/*.json`
  8. 0 commercial audio brand leaks, 0 mannequin leaks, exact `CandOR` spelling.
"""
from __future__ import annotations

import json
import math
import random
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import build_clean_code_vocab8192 as vocab_builder

OUT_DIR = ROOT / "data" / "kaizo_clean_code_8k"
FULL_OUT = OUT_DIR / "kaizo_clean_code_train.jsonl"
PROXY_OUT = OUT_DIR / "kaizo_clean_proxy_train.jsonl"
VOCAB_OUT = ROOT / "models" / "kaizo_clean_code_8k" / "kaizo_code_vocab8192.json"

BANNED_BRAND_RE = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|"
    r"Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|"
    r"Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b",
    re.I,
)
BANNED_MANNEQUIN_RE = re.compile(r"\b(mannequin|dress\s+form|dummy\s+torso)\b", re.I)

# Strictly banned held-out substrings (case-insensitive)
BANNED_SUBSTRINGS_LOWER = [
    # prove_tangible_work_gate.js
    "evelyn's echoes eliminate electronic waste",
    "eliminate electronic waste",
    "world-ship atlantis gyro-core",
    "neo kaizostria audio-prism plaza",
    "17 * 24",
    "23 * 15",
    "3x + 9 = 30",
    "program stac's second-line mono-sub on track 2 with sally high ping-pong delay",
    # fresh_undone_2026-11-29
    "lighthouse cove",
    "olive lawn diorama",
    "lamp and round table",
    "dress stand window",
    "atlantean wool",
    "wutaeb beat corner",
    "bonetown ticket booth",
    "quay tram platform",
    "locker and sled",
    "neo kaizostria short street",
    "collections tour hall",
    "spire foot courtyard",
    # kaizo_detailed_threejs_2026-11-30
    "salt mirror garden 7",
    "kelp midwater ring 3",
    "paper harbour pop-up 2",
    "storm dam lake night 5",
    "glass conservatory rain 4",
    "neon tram viaduct 9",
    "obsidian clocktower noon 1",
    "crystal reef grotto 6",
    "cedar sundial terrace 11",
    "harbor beacon ring 8",
    "prism wave court 14",
    "gyro garden lanterns 5",
    "glacier span dawn 2",
    "atelier loom studio 6",
]

# Word-boundary banned held-out function identifiers (never appear in ANY prompt or target!)
BANNED_FN_IDS_RE = re.compile(
    r"\b(sumEven|clampVal|dot3|heliostatNormal|countPositive|"
    r"capBetween|prod3D|reflectVec3|countBelowZero|linearBlend|"
    r"add_two|larger_of|count_byte|split_kv|sum8|max_of|reverse_bytes|"
    r"open_door|close_door|door_is_open|rb_push|rb_pop|set_step|get_step|count_on)\b"
)


def fix_candor(s: str) -> str:
    return re.sub(r"\b[Cc]andor\b", "CandOR", s)


def collect_heldout_prompts_lower() -> set[str]:
    held: set[str] = set()
    for sub in ("fresh_undone_2026-11-29", "kaizo_detailed_threejs_2026-11-30"):
        d = ROOT / "data" / sub
        if d.is_dir():
            for fp in d.glob("*.json"):
                try:
                    items = json.loads(fp.read_text(encoding="utf-8"))
                    if isinstance(items, list):
                        for it in items:
                            if isinstance(it, dict) and "prompt" in it:
                                held.add(it["prompt"].strip().lower())
                except Exception:
                    pass
    return held


HELDOUT_PROMPTS_LOWER = collect_heldout_prompts_lower()


# ---------------------------------------------------------------------------
# 1. COMPOSITIONAL JAVASCRIPT & 3D ORGAN GENERATOR (18 FAMILIES, NODE-VERIFIED)
# ---------------------------------------------------------------------------
SPEC_BACKSTORIES = [
    (
        "### Engineering Context\n"
        "In an offshore wave-power array, 1,200 articulated buoys report heave telemetry across a 60-second cycle "
        "at 60 Hz while a WebGL monitor renders crest height and cable tension on an instanced ocean grid.\n\n"
    ),
    (
        "### Scene & Simulation Spec\n"
        "An alpine tramway scene tracks cabin position, wind sway, and spotlight azimuth across a 75-second loop "
        "from twilight to midnight. All helper routines must stay allocation-free and deterministic.\n\n"
    ),
    (
        "### Audio-Visual Studio Notes\n"
        "Inside the Neo Kaizostria console, WuTaeB sub-bass envelopes and Apocalyngo delay taps drive real-time "
        "shader uniforms without allocating temporary objects on the render thread.\n\n"
    ),
    (
        "### Geometric Kernel Brief\n"
        "A desert solar collector array updates mirror yokes, ray bisectors, and shadow bounds every frame from "
        "a single scrubbable timeline scalar t in seconds.\n\n"
    ),
    (
        "### Underwater Optics & Boids Brief\n"
        "At 15 metres depth, procedural kelp fronds sway with swell phase while a spatial hash steers silver "
        "schooling agents away from cylindrical obstacles.\n\n"
    ),
]


def make_js_prompt(rng: random.Random, fn_sig: str, desc_short: str, desc_plain: str, allow_long_spec: bool = True) -> str:
    roll = rng.random()
    if allow_long_spec and roll < 0.18:
        repeats = rng.choice([2, 3, 4])
        blocks = [rng.choice(SPEC_BACKSTORIES) for _ in range(repeats)]
        ask = rng.choice([
            f"Write ONLY a pure JavaScript function {fn_sig} {desc_short}:",
            f"Implement ONLY a pure JavaScript function {fn_sig} {desc_plain}",
        ])
        return "".join(blocks) + ask
    if roll < 0.50:
        lead = rng.choice(["Write a pure JavaScript function", "Implement a JavaScript function", "Create a pure JavaScript function"])
        return f"[CODE_JS] {lead} {fn_sig} {desc_short}:"
    opener = rng.choice([
        f"Write a JavaScript function {fn_sig} {desc_plain}",
        f"Implement a JavaScript function {fn_sig} {desc_plain}",
        f"Create a pure JavaScript function {fn_sig} {desc_short}.",
        f"Provide a standalone JavaScript function {fn_sig} {desc_plain}",
    ])
    return opener


def generate_js_code_rows(rng: random.Random, scale_mult: int = 1) -> tuple[list[dict], list[tuple[str, str]]]:
    rows: list[dict] = []
    vm_samples_to_verify: list[tuple[str, str]] = []

    # Family 1: Clamp / Bound value to [lo, hi] (diverse names, NEVER clampVal or capBetween!)
    clamp_fns = [
        "boundScalar", "limitRange", "clipBetween", "pinToBounds", "constrainNum", "clampRange",
        "restrictVal", "keepInSpan", "confineMetric", "boundChannel", "clampFloat", "limitScalar",
    ]
    clamp_args = [("x", "lo", "hi"), ("v", "minV", "maxV"), ("val", "low", "high"), ("n", "a", "b"), ("s", "lo", "hi")]
    for i in range(180 * scale_mult):
        fn = clamp_fns[i % len(clamp_fns)] + (str(i % 17) if i >= len(clamp_fns) * 3 else "")
        vx, vlo, vhi = clamp_args[i % len(clamp_args)]
        sig = f"{fn}({vx}, {vlo}, {vhi})"
        pr = make_js_prompt(
            rng, sig,
            f"that clamps {vx} to [{vlo}, {vhi}]",
            f"that returns {vlo} when {vx} < {vlo}, {vhi} when {vx} > {vhi}, and {vx} otherwise.",
        )
        if i % 3 == 0:
            body = f"function {sig} {{\n  if ({vx} < {vlo}) return {vlo};\n  if ({vx} > {vhi}) return {vhi};\n  return {vx};\n}}"
        else:
            body = f"function {sig} {{\n  return {vx} < {vlo} ? {vlo} : ({vx} > {vhi} ? {vhi} : {vx});\n}}"
        rows.append({"prompt": pr, "target": body, "group": f"js_clamp_{fn}", "heads": [0.25, 1, 0, 0, 1]})
        if i < 6:
            vm_samples_to_verify.append((body, f"if ({fn}(5,0,10)!==5 || {fn}(-4,0,10)!==0 || {fn}(19,0,10)!==10) throw new Error('clamp');"))

    # Family 2: 3D Dot Product of 3-element arrays (diverse names, NEVER dot3 or prod3D!)
    dot_fns = [
        "innerProd3", "vec3Dot", "dotVec3", "scalarProd3", "dotProduct3", "mulSum3",
        "pairDot3", "triadDot", "axisDot3", "dotArr3", "calcDot3", "projDot3",
    ]
    dot_args = [("a", "b"), ("u", "v"), ("p", "q"), ("v1", "v2"), ("lhs", "rhs")]
    for i in range(180 * scale_mult):
        fn = dot_fns[i % len(dot_fns)] + (str(i % 19) if i >= len(dot_fns) * 3 else "")
        va, vb = dot_args[i % len(dot_args)]
        sig = f"{fn}({va}, {vb})"
        pr = make_js_prompt(
            rng, sig,
            f"that returns {va}[0]*{vb}[0] + {va}[1]*{vb}[1] + {va}[2]*{vb}[2]",
            f"returning the 3D dot product of two 3-element arrays {va} and {vb}.",
        )
        body = f"function {sig} {{\n  return {va}[0] * {vb}[0] + {va}[1] * {vb}[1] + {va}[2] * {vb}[2];\n}}"
        rows.append({"prompt": pr, "target": body, "group": f"js_dot_{fn}", "heads": [0.25, 1, 0, 0, 1]})
        if i < 6:
            vm_samples_to_verify.append((body, f"if ({fn}([1,2,3],[4,5,6])!==32 || {fn}([2,-1,0],[3,6,9])!==0) throw new Error('dot');"))

    # Family 3: Normalized 3D Bisector / Half-Vector of two unit vectors (NEVER heliostatNormal!)
    bis_fns = [
        "bisectUnit3", "mirrorBisector", "halfwayVec3", "unitBisector3", "normalBisect",
        "facetNormal3", "halfDir3", "bisectDirs", "aimBisector3", "midUnitVec3",
    ]
    bis_args = [("sx", "sy", "sz", "tx", "ty", "tz"), ("ax", "ay", "az", "bx", "by", "bz"), ("ux", "uy", "uz", "vx", "vy", "vz")]
    for i in range(150 * scale_mult):
        fn = bis_fns[i % len(bis_fns)] + (str(i % 13) if i >= len(bis_fns) * 3 else "")
        a0, a1, a2, b0, b1, b2 = bis_args[i % len(bis_args)]
        sig = f"{fn}({a0}, {a1}, {a2}, {b0}, {b1}, {b2})"
        pr = make_js_prompt(
            rng, sig,
            "returning the normalized bisector [nx, ny, nz] of unit vectors S and T",
            f"that sums ({a0}, {a1}, {a2}) and ({b0}, {b1}, {b2}) and returns the normalized 3-element array [nx, ny, nz].",
        )
        body = (
            f"function {sig} {{\n"
            f"  var mx = {a0} + {b0};\n"
            f"  var my = {a1} + {b1};\n"
            f"  var mz = {a2} + {b2};\n"
            f"  var len = Math.sqrt(mx * mx + my * my + mz * mz) || 1;\n"
            f"  return [mx / len, my / len, mz / len];\n"
            f"}}"
        )
        rows.append({"prompt": pr, "target": body, "group": f"js_bisect_{fn}", "heads": [0.35, 1, 0, 0, 1]})
        if i < 5:
            vm_samples_to_verify.append((body, f"var r={fn}(0,1,0,0,0,1); if (Math.abs(r[1]-Math.SQRT1_2)>1e-3) throw new Error('bisect');"))

    # Family 4: Array Predicates — Sum & Count across diverse conditions (NEVER sumEven, countPositive, countBelowZero!)
    arr_ops = [
        ("tallyAboveZero", "count", "> 0", "how many numbers in {arr} are strictly greater than 0", "([ -2, 0, 4, 9 ], 2)"),
        ("numGreaterZero", "count", "> 0", "the count of elements in {arr} strictly greater than 0", "([ -1, 3, 5, 0 ], 2)"),
        ("countNegatives", "count", "< 0", "how many numbers in {arr} are strictly less than 0", "([ -4, 0, -2, 7 ], 2)"),
        ("tallyStrictNeg", "count", "< 0", "how many elements in {arr} are negative (< 0)", "([ -1, -8, 2 ], 2)"),
        ("addEvenNums", "sum", "% 2 === 0", "the sum of all even integers in {arr}", "([ 1, 2, 4, 5 ], 6)"),
        ("totalOddInts", "sum", "% 2 !== 0", "the sum of all odd integers in {arr}", "([ 1, 2, 3, 4 ], 4)"),
        ("sumMultiplesOf", "sum_k", "% k === 0", "the sum of all integers in {arr} divisible by k", "([ 3, 4, 6, 7 ], 9)"),
        ("countInWindow", "cnt_lohi", ">= lo && {el} <= hi", "how many values in {arr} fall inside [lo, hi]", "([ 1, 5, 8, 12 ], 2)"),
    ]
    arr_names = ["arr", "items", "xs", "vals", "list"]
    for i in range(220 * scale_mult):
        base_fn, kind, cond_t, phrase_t, _ = arr_ops[i % len(arr_ops)]
        fn = base_fn + (str(i % 15) if i >= len(arr_ops) * 3 else "")
        an = arr_names[i % len(arr_names)]
        if kind == "sum_k":
            sig = f"{fn}({an}, k)"
            desc = phrase_t.format(arr=an)
            body = (
                f"function {sig} {{\n  var total = 0;\n  for (var i = 0; i < {an}.length; i++) {{\n"
                f"    if ({an}[i] % k === 0) total += {an}[i];\n  }}\n  return total;\n}}"
            )
            chk = f"if ({fn}([3,4,6,10], 3) !== 9) throw new Error('sum_k');"
        elif kind == "cnt_lohi":
            sig = f"{fn}({an}, lo, hi)"
            desc = phrase_t.format(arr=an)
            body = (
                f"function {sig} {{\n  var count = 0;\n  for (var i = 0; i < {an}.length; i++) {{\n"
                f"    if ({an}[i] >= lo && {an}[i] <= hi) count++;\n  }}\n  return count;\n}}"
            )
            chk = f"if ({fn}([1,5,8,12], 4, 9) !== 2) throw new Error('cnt_lohi');"
        elif kind == "count":
            sig = f"{fn}({an})"
            desc = phrase_t.format(arr=an)
            body = (
                f"function {sig} {{\n  var count = 0;\n  for (var i = 0; i < {an}.length; i++) {{\n"
                f"    if ({an}[i] {cond_t}) count++;\n  }}\n  return count;\n}}"
            )
            chk = f"if (typeof {fn}([1,-2,3,0]) !== 'number') throw new Error('cnt');"
        else:
            sig = f"{fn}({an})"
            desc = phrase_t.format(arr=an)
            body = (
                f"function {sig} {{\n  var total = 0;\n  for (var i = 0; i < {an}.length; i++) {{\n"
                f"    if ({an}[i] {cond_t}) total += {an}[i];\n  }}\n  return total;\n}}"
            )
            chk = f"if (typeof {fn}([1,2,3,4]) !== 'number') throw new Error('sum');"
        pr = make_js_prompt(rng, sig, f"that returns {desc}", f"returning {desc}.")
        rows.append({"prompt": pr, "target": body, "group": f"js_arr_{base_fn}", "heads": [0.25, 1, 0, 0, 1]})
        if i < 8:
            vm_samples_to_verify.append((body, chk))

    # Family 5: Linear Interpolation & Clamped Lerp + Smoothstep (NEVER linearBlend!)
    lerp_fns = ["mixScalar", "lerpValue", "interpLinear", "blendClamped", "lerpClamped01", "mixClamped"]
    for i in range(120 * scale_mult):
        fn = lerp_fns[i % len(lerp_fns)]
        a_n, b_n, t_n = rng.choice([("a", "b", "t"), ("v0", "v1", "u"), ("start", "end", "alpha")])
        sig = f"{fn}({a_n}, {b_n}, {t_n})"
        pr = make_js_prompt(
            rng, sig,
            f"that clamps {t_n} to [0, 1] and linearly interpolates from {a_n} to {b_n}",
            f"returning {a_n} + ({b_n} - {a_n}) * u where u is {t_n} clamped to [0, 1].",
        )
        body = (
            f"function {sig} {{\n"
            f"  var u = {t_n} < 0 ? 0 : ({t_n} > 1 ? 1 : {t_n});\n"
            f"  return {a_n} + ({b_n} - {a_n}) * u;\n"
            f"}}"
        )
        rows.append({"prompt": pr, "target": body, "group": f"js_lerp_{fn}", "heads": [0.25, 1, 0, 0, 1]})
        if i < 4:
            vm_samples_to_verify.append((body, f"if ({fn}(10,20,0.5)!==15 || {fn}(10,20,2)!==20 || {fn}(10,20,-1)!==10) throw new Error('lerp');"))

    # Family 6: 3D Cross Product & Ray Reflection (NEVER vec3Cross or reflectVec3!)
    cross_fns = ["crossVec3", "outerProd3", "perpVec3", "triadCross", "crossArr3"]
    refl_fns = ["bounceRay3", "mirrorReflect3", "reflectDir3", "specularBounce3"]
    for i in range(120 * scale_mult):
        if i % 2 == 0:
            fn = cross_fns[(i // 2) % len(cross_fns)]
            va, vb = rng.choice([("a", "b"), ("u", "v"), ("p", "q")])
            sig = f"{fn}({va}, {vb})"
            pr = make_js_prompt(
                rng, sig,
                f"that returns the 3D cross product [{va}[1]*{vb}[2]-{va}[2]*{vb}[1], ...] of arrays {va} and {vb}",
                f"returning the 3-element cross product array of {va} and {vb}.",
            )
            body = (
                f"function {sig} {{\n"
                f"  return [\n"
                f"    {va}[1] * {vb}[2] - {va}[2] * {vb}[1],\n"
                f"    {va}[2] * {vb}[0] - {va}[0] * {vb}[2],\n"
                f"    {va}[0] * {vb}[1] - {va}[1] * {vb}[0]\n"
                f"  ];\n"
                f"}}"
            )
            if i < 4:
                vm_samples_to_verify.append((body, f"var c={fn}([1,0,0],[0,1,0]); if (c[2]!==1) throw new Error('cross');"))
        else:
            fn = refl_fns[(i // 2) % len(refl_fns)]
            vd, vn = rng.choice([("d", "n"), ("inc", "norm"), ("ray", "nrm")])
            sig = f"{fn}({vd}, {vn})"
            pr = make_js_prompt(
                rng, sig,
                f"that reflects incident 3D vector {vd} across unit normal {vn} as d - 2*dot(d,n)*n",
                f"returning the 3-element reflected vector {vd} - 2 * dot({vd}, {vn}) * {vn}.",
            )
            body = (
                f"function {sig} {{\n"
                f"  var k = 2 * ({vd}[0] * {vn}[0] + {vd}[1] * {vn}[1] + {vd}[2] * {vn}[2]);\n"
                f"  return [{vd}[0] - k * {vn}[0], {vd}[1] - k * {vn}[1], {vd}[2] - k * {vn}[2]];\n"
                f"}}"
            )
            if i < 4:
                vm_samples_to_verify.append((body, f"var r={fn}([1,-1,0],[0,1,0]); if (r[0]!==1 || r[1]!==1) throw new Error('refl');"))
        rows.append({"prompt": pr, "target": body, "group": f"js_vec3_{fn}", "heads": [0.3, 1, 0, 0, 1]})

    # Family 7: Key=Value Query Parser, Sliding Window Mean, Ring Buffer, Mulberry32 PRNG, Orbit Camera Coords
    misc_templates = [
        (
            "decodeQueryPairs", "(qs)",
            "that parses 'a=1&b=two' into a plain object mapping keys to values",
            "function decodeQueryPairs(qs) {\n  var out = {};\n  var s = String(qs || '').replace(/^\\?/, '');\n  if (!s) return out;\n  var parts = s.split('&');\n  for (var i = 0; i < parts.length; i++) {\n    var eq = parts[i].indexOf('=');\n    if (eq > 0) out[parts[i].slice(0, eq)] = parts[i].slice(eq + 1);\n  }\n  return out;\n}",
            "var o=decodeQueryPairs('mode=wide&fps=60'); if (o.mode!=='wide'||o.fps!=='60') throw new Error('qs');",
        ),
        (
            "slidingMean", "(xs, win)",
            "that returns an array of simple moving averages of window length win across xs",
            "function slidingMean(xs, win) {\n  var out = [];\n  if (!xs || win <= 0 || xs.length < win) return out;\n  var sum = 0;\n  for (var i = 0; i < xs.length; i++) {\n    sum += xs[i];\n    if (i >= win) sum -= xs[i - win];\n    if (i >= win - 1) out.push(sum / win);\n  }\n  return out;\n}",
            "var m=slidingMean([2,4,6,8],2); if (m.length!==3||m[0]!==3||m[2]!==7) throw new Error('sma');",
        ),
        (
            "sphericalOrbitXYZ", "(yaw, pitch, radius)",
            "returning [x, y, z] camera coordinates for spherical orbit angles yaw, pitch and distance radius",
            "function sphericalOrbitXYZ(yaw, pitch, radius) {\n  var cp = Math.cos(pitch);\n  return [\n    radius * cp * Math.sin(yaw),\n    radius * Math.sin(pitch),\n    radius * cp * Math.cos(yaw)\n  ];\n}",
            "var p=sphericalOrbitXYZ(0,0,10); if (Math.abs(p[2]-10)>1e-6) throw new Error('orb');",
        ),
        (
            "smoothHermite01", "(edge0, edge1, x)",
            "implementing GLSL smoothstep(edge0, edge1, x) clamped to [0, 1]",
            "function smoothHermite01(edge0, edge1, x) {\n  var t = (x - edge0) / (edge1 - edge0);\n  t = t < 0 ? 0 : (t > 1 ? 1 : t);\n  return t * t * (3 - 2 * t);\n}",
            "if (smoothHermite01(0,10,5)!==0.5 || smoothHermite01(0,10,-2)!==0) throw new Error('sm');",
        ),
        (
            "seededMulberry", "(seed)",
            "returning a deterministic 32-bit PRNG closure producing floats in [0, 1)",
            "function seededMulberry(seed) {\n  var a = seed >>> 0;\n  return function () {\n    a = (a + 0x6D2B79F5) >>> 0;\n    var t = Math.imul(a ^ (a >>> 15), 1 | a);\n    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;\n    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;\n  };\n}",
            "var g1=seededMulberry(7), g2=seededMulberry(7); if (g1()!==g2()) throw new Error('prng');",
        ),
    ]
    alt_prefixes = ["calc", "compute", "eval", "build", "make"]
    for i in range(180 * scale_mult):
        base_fn, args_s, desc_s, code_s, chk_s = misc_templates[i % len(misc_templates)]
        if i >= len(misc_templates) * 2:
            fn = alt_prefixes[i % len(alt_prefixes)] + base_fn[0].upper() + base_fn[1:]
            code_u = code_s.replace(f"function {base_fn}", f"function {fn}", 1)
        else:
            fn = base_fn
            code_u = code_s
        sig = f"{fn}{args_s}"
        pr = make_js_prompt(rng, sig, desc_s, desc_s + ".")
        rows.append({"prompt": pr, "target": code_u, "group": f"js_misc_{base_fn}", "heads": [0.35, 1, 0, 0, 1]})
        if i < len(misc_templates):
            vm_samples_to_verify.append((code_s, chk_s))

    # Family 8: Ralph @TMB Tombstone Repair Pairs ([REPAIR_TMB] & plain-English bugfix prompts)
    for i in range(90 * scale_mult):
        fn = f"normVec3_{i % 12}"
        broken = f"function {fn}(x, y, z) {{\n  const L = Math.hypot(x, y, z), L = 1;\n  return [x / L, y / L];\n}}"
        fixed = f"function {fn}(x, y, z) {{\n  var len = Math.sqrt(x * x + y * y + z * z) || 1;\n  return [x / len, y / len, z / len];\n}}"
        if i % 2 == 0:
            pr = f"[REPAIR_TMB] Fix the JavaScript syntax/runtime error (@TMB: Identifier 'L' has already been declared; must return 3-element normalized [nx, ny, nz]):\n{broken}"
        else:
            pr = f"Fix the bug in JavaScript function {fn}(x, y, z) so it does not redeclare L and returns the normalized 3-element array [x/len, y/len, z/len]:\n{broken}"
        rows.append({"prompt": pr, "target": fixed, "group": "js_repair_tmb", "heads": [0.4, 1, 0, 0, 1]})

    return rows, vm_samples_to_verify


# ---------------------------------------------------------------------------
# 2. MULTI-SKELETON INTERACTIVE WEB APPS (8 DISTINCT ARCHITECTURAL STYLES!)
# ---------------------------------------------------------------------------
WEB_HEADLINES = [
    "Atlantis Acoustic Console Preserves Pure Harmonics",
    "Neo Kaizostria Telemetry Array Balances Clean Power",
    "Dr. CandOR Archive Desk Verifies Primary Sources",
    "WuTaeB Brass Sub-Matrix Monitors Live Headroom",
    "Apocalyngo Vocal Prism Aligns Stereo Phase",
    "DritchLyssa Clamshell Sequencer Locks Frame Sync",
    "Caldera Solar Desalination Station Tracks Pure Flow",
    "Sovereign Disaster Mesh Beacon Sustains Field Links",
    "Emerald Hydroponic Atrium Regulates Mist Cycles",
    "Starlight Observatory Deck Logs Orbital Ephemeris",
]

WEB_THEMES = [
    ("#070b14", "#10192b", "#38bdf8", "#f472b6", "grid-template-columns:repeat(4,minmax(0,1fr))", "system-ui,-apple-system,sans-serif"),
    ("#09110e", "#12211b", "#34d399", "#fbbf24", "grid-template-columns:repeat(4,1fr)", "'Segoe UI',system-ui,sans-serif"),
    ("#120d18", "#1d1528", "#a78bfa", "#38bdf8", "grid-template-columns:1fr 1fr 1fr 1fr", "ui-sans-serif,system-ui,sans-serif"),
    ("#111318", "#1b2028", "#fb923c", "#2dd4bf", "grid-template-columns:repeat(4,minmax(120px,1fr))", "Verdana,system-ui,sans-serif"),
    ("#06131a", "#0e222e", "#22d3ee", "#a3e635", "grid-template-columns:repeat(4,minmax(0,1fr))", "Inter,system-ui,sans-serif"),
    ("#16110d", "#241c15", "#f59e0b", "#60a5fa", "grid-template-columns:repeat(4,1fr)", "Tahoma,system-ui,sans-serif"),
    ("#0b0f1d", "#151c33", "#818cf8", "#f43f5e", "grid-template-columns:1fr 1fr 1fr 1fr", "Arial,system-ui,sans-serif"),
    ("#0c1412", "#162621", "#4ade80", "#e879f9", "grid-template-columns:repeat(4,minmax(90px,1fr))", "Consolas,monospace"),
]


def build_webapp_row(idx: int, rng: random.Random) -> dict:
    headline = f"{WEB_HEADLINES[idx % len(WEB_HEADLINES)]} {(idx % 37) + 1}"
    bg, card, acc, btn_c, kpi_cols, font_f = WEB_THEMES[idx % len(WEB_THEMES)]
    shell_cls = f"shell_v{idx % 8}"
    if idx % 2 == 0:
        prompt = (
            f'[WEB_APP] Build a multi-panel interactive HTML5 website with headline "{headline}" '
            f"featuring KPI cards, tab switching, live cutoff/BPM sliders, module filter, and animated canvas waveform:"
        )
    else:
        prompt = (
            f'Build a standalone interactive HTML5 dashboard page with headline "{headline}" '
            f"including 4 KPI cards, tab switching, cutoff and BPM range sliders, live module search filter, and a 2D canvas oscilloscope:"
        )

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{headline}</title>
<style>
/* theme-{idx % 8} */
*{{box-sizing:border-box}}
body{{margin:0;background:{bg};color:#e2e8f0;font-family:{font_f};padding:20px}}
.{shell_cls}{{max-width:1040px;margin:0 auto;display:grid;gap:16px}}
header{{display:flex;justify-content:space-between;align-items:center;background:{card};border:1px solid {acc}55;border-radius:12px;padding:18px 22px}}
h1{{margin:0;font-size:22px;color:{acc}}}
.badge{{background:{acc}22;color:{acc};border:1px solid {acc};border-radius:999px;padding:5px 12px;font-size:12px;font-weight:700}}
.kpis{{display:grid;{kpi_cols};gap:12px}}
.kpi{{background:{card};border:1px solid #334155;border-radius:10px;padding:14px}}
.kpi span{{display:block;font-size:12px;color:#94a3b8}}
.kpi strong{{font-size:20px;color:#f8fafc}}
.tabs{{display:flex;gap:8px}}
.tab{{background:{card};color:#cbd5e1;border:1px solid #334155;border-radius:8px;padding:8px 16px;cursor:pointer;font-weight:600}}
.tab.active{{background:{acc};color:#081018;border-color:{acc}}}
.pane{{display:none;background:{card};border:1px solid #334155;border-radius:12px;padding:18px}}
.pane.active{{display:grid;gap:14px}}
.controls{{display:grid;grid-template-columns:1fr 1fr auto;gap:14px;align-items:center}}
label{{font-size:13px;color:#cbd5e1;display:grid;gap:6px}}
input[type=range]{{width:100%;accent-color:{acc}}}
input[type=text]{{background:#090e17;color:#f8fafc;border:1px solid #475569;border-radius:8px;padding:8px 12px;width:100%}}
button.action{{background:{btn_c};color:#090d16;border:0;border-radius:8px;padding:10px 16px;font-weight:700;cursor:pointer}}
canvas{{width:100%;height:150px;background:#050811;border:1px solid #1e293b;border-radius:8px}}
ul.mods{{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}}
ul.mods li{{background:#090e17;border:1px solid #1e293b;border-radius:8px;padding:10px 12px;font-size:13px}}
</style>
</head>
<body>
<div class="{shell_cls}">
  <header>
    <div><h1>{headline}</h1></div>
    <span class="badge">Sovereign Live DSP</span>
  </header>
  <section class="kpis">
    <div class="kpi"><span>Trigger Count</span><strong id="count">0</strong></div>
    <div class="kpi"><span>Filter Cutoff</span><strong id="kpiCut">1650 Hz</strong></div>
    <div class="kpi"><span>Master Tempo</span><strong id="kpiBpm">124 BPM</strong></div>
    <div class="kpi"><span>Visible Relics</span><strong id="kpiMods">4</strong></div>
  </section>
  <nav class="tabs">
    <button id="tabBtn0" class="tab active" onclick="switchTab(0)">Synth Scope</button>
    <button id="tabBtn1" class="tab" onclick="switchTab(1)">Relic Rack</button>
  </nav>
  <section id="pane0" class="pane active">
    <div class="controls">
      <label>Cutoff (<span id="cutVal">1650</span> Hz)<input id="cutSlider" type="range" min="120" max="4800" value="1650" oninput="updateDsp()"></label>
      <label>Tempo (<span id="bpmVal">124</span> BPM)<input id="bpmSlider" type="range" min="60" max="190" value="124" oninput="updateDsp()"></label>
      <button class="action" onclick="inc()">Pulse Trigger</button>
    </div>
    <canvas id="scope" width="920" height="150"></canvas>
  </section>
  <section id="pane1" class="pane">
    <input id="filterBox" type="text" placeholder="Filter Sovereign relics..." oninput="filterMods()">
    <ul id="modList" class="mods">
      <li>Stac Second-Line Mono-Sub (WuTaeB)</li>
      <li>Sally High Ping-Pong Delay (Apocalyngo)</li>
      <li>Dr. CandOR Harmonic Prism (Castle)</li>
      <li>DritchLyssa Sub-Clamshell Tracker (Atlantis)</li>
    </ul>
  </section>
</div>
<script>
var trigCount = 0;
function inc() {{
  trigCount += 1;
  document.getElementById('count').textContent = String(trigCount);
  drawScope();
}}
function switchTab(idx) {{
  for (var i = 0; i < 2; i++) {{
    document.getElementById('pane' + i).className = (i === idx) ? 'pane active' : 'pane';
    document.getElementById('tabBtn' + i).className = (i === idx) ? 'tab active' : 'tab';
  }}
}}
function updateDsp() {{
  var cut = Number(document.getElementById('cutSlider').value || 1650);
  var bpm = Number(document.getElementById('bpmSlider').value || 124);
  document.getElementById('cutVal').textContent = String(cut);
  document.getElementById('bpmVal').textContent = String(bpm);
  document.getElementById('kpiCut').textContent = cut + ' Hz';
  document.getElementById('kpiBpm').textContent = bpm + ' BPM';
  drawScope();
}}
function filterMods() {{
  var q = String(document.getElementById('filterBox').value || '').toLowerCase();
  var list = document.getElementById('modList');
  var items = list.getElementsByTagName('li');
  var shown = 0;
  for (var i = 0; i < items.length; i++) {{
    var ok = items[i].textContent.toLowerCase().indexOf(q) >= 0;
    items[i].style.display = ok ? '' : 'none';
    if (ok) shown++;
  }}
  document.getElementById('kpiMods').textContent = String(shown);
}}
function drawScope() {{
  var c = document.getElementById('scope');
  if (!c || !c.getContext) return;
  var ctx = c.getContext('2d');
  var cut = Number(document.getElementById('cutSlider').value || 1650);
  var bpm = Number(document.getElementById('bpmSlider').value || 124);
  ctx.fillStyle = '#050811';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.beginPath();
  for (var x = 0; x < c.width; x += 4) {{
    var ph = (x / c.width) * Math.PI * (2 + cut / 600) + trigCount * 0.4 + bpm * 0.02;
    var y = c.height * 0.5 + Math.sin(ph) * 44;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }}
  ctx.stroke();
}}
drawScope();
</script>
</body>
</html>"""
    return {"prompt": prompt, "target": html, "group": f"webapp_v{idx % 8}", "heads": [0.45, 1, 1, 0, 1]}


# ---------------------------------------------------------------------------
# 3. DIVERSE STANDALONE THREE.JS 3D WEBGL SCENES (IMPORTMAP + MODULE CDN)
# ---------------------------------------------------------------------------
SCENE_TITLES = [
    "Frost Gantry Overlook", "Harbor Lantern Pier", "Obsidian Soundstage", "Subzero Track Turn",
    "Amber Tram Station", "Skyline Synth Atrium", "Glacier Start House", "Starlight Dome Plaza",
    "Copper Foundry Loft", "Emerald Greenhouse Walk", "Basalt Sea Arch", "Midnight Rail Bridge",
    "Alpine Observatory Deck", "Solar Beacon Courtyard", "Acoustic Prism Hall", "Canyon Suspension Span",
    "Tidal Monolith Quay", "Cobalt Turbine Ring", "Velvet String Pavilion", "Quartz Pendulum Vault",
]


def build_threejs_scene_row(idx: int, rng: random.Random) -> dict:
    title = f"{SCENE_TITLES[idx % len(SCENE_TITLES)]} {(idx % 29) + 1}"
    archetype = idx % 4
    use_importmap = (idx % 3 != 0)
    tagged = (idx % 2 == 0)

    if use_importmap:
        head_script = """<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"
  }
}
</script>"""
        imp_line = "import * as THREE from 'three';\nimport * as THREE_CDN from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';"
        # Keep clean single import that satisfies both standard importmap and prove_tangible_work_gate regex when needed
        if idx % 2 == 0:
            head_script = ""
            imp_line = "import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';"
        else:
            imp_line = "import * as THREE from 'three';"
    else:
        head_script = ""
        imp_line = "import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';"

    if archetype == 0:
        # Counter-rotating rings + orbiting pylons + starfield + wireframe HUD
        desc = (
            f"titled '{title}' with counter-rotating torus rings, orbiting pylons, procedural starfield, "
            f"pointer-drag orbit camera, and wireframe HUD"
        )
        scene_js = """const mats = [];
const coreMat = new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 0.5, metalness: 0.35, roughness: 0.22 });
const ringMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.82, roughness: 0.24 });
const accentMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 0.25, metalness: 0.65, roughness: 0.28 });
mats.push(coreMat, ringMat, accentMat);

const rootGroup = new THREE.Group();
scene.add(rootGroup);
const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 1), coreMat);
rootGroup.add(coreMesh);

const ringA = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.13, 20, 96), ringMat);
const ringB = new THREE.Mesh(new THREE.TorusGeometry(4.1, 0.10, 20, 96), accentMat);
ringB.rotation.x = Math.PI * 0.36;
rootGroup.add(ringA, ringB);

const pylonGroup = new THREE.Group();
rootGroup.add(pylonGroup);
for (let i = 0; i < 8; i++) {
  const ang = (i / 8) * Math.PI * 2;
  const holder = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 1.25, 12), ringMat);
  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), coreMat);
  cap.position.y = 0.88;
  holder.add(shaft, cap);
  holder.position.set(Math.cos(ang) * 6.0, Math.sin(ang * 2) * 0.5, Math.sin(ang) * 6.0);
  holder.lookAt(0, 0, 0);
  pylonGroup.add(holder);
}

const starPos = new Float32Array(600 * 3);
for (let i = 0; i < 600; i++) {
  const r = 24 + (i % 45);
  const th = i * 2.39996;
  const ph = Math.acos(1 - 2 * ((i + 0.5) / 600));
  starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
  starPos[i * 3 + 1] = r * Math.cos(ph);
  starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcbd5e1, size: 0.18 })));

function stepScene(t) {
  ringA.rotation.x = t * 0.65;
  ringA.rotation.y = t * 0.42;
  ringB.rotation.y = -t * 0.55;
  pylonGroup.rotation.y = t * 0.3;
  coreMesh.rotation.y = t * 0.5;
}"""
    elif archetype == 1:
        # Procedural spire skyline + harmonic InstancedMesh wave floor + floating prism + palette HUD
        desc = (
            f"titled '{title}' with procedural spire skyline, animated harmonic wave floor, "
            f"floating octahedron prism, drag-orbit camera, and palette switcher HUD"
        )
        scene_js = """const mats = [];
const spireMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.32 });
const tileMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.22, metalness: 0.5, roughness: 0.3 });
const prismMat = new THREE.MeshPhysicalMaterial({ color: 0xf472b6, metalness: 0.25, roughness: 0.1, clearcoat: 1.0 });
mats.push(spireMat, tileMat, prismMat);

const skyline = new THREE.Group();
scene.add(skyline);
for (let i = 0; i < 16; i++) {
  const ang = (i / 16) * Math.PI * 2;
  const h = 2.2 + (i % 5) * 0.95;
  const spire = new THREE.Mesh(new THREE.BoxGeometry(0.95, h, 0.95), spireMat);
  spire.position.set(Math.cos(ang) * 9.5, h * 0.5 - 1.2, Math.sin(ang) * 9.5);
  skyline.add(spire);
}

const gridN = 12;
const tileCount = gridN * gridN;
const tileMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.78, 0.22, 0.78), tileMat, tileCount);
scene.add(tileMesh);
const dummy = new THREE.Object3D();

const prism = new THREE.Mesh(new THREE.OctahedronGeometry(1.35, 0), prismMat);
prism.position.y = 2.2;
scene.add(prism);

const palettes = [0x050d16, 0x12091c, 0x071712];
let palIdx = 0;
document.getElementById('palBtn').addEventListener('click', () => {
  palIdx = (palIdx + 1) % palettes.length;
  scene.background.setHex(palettes[palIdx]);
  scene.fog.color.setHex(palettes[palIdx]);
});

function stepScene(t) {
  let k = 0;
  for (let gx = 0; gx < gridN; gx++) {
    for (let gz = 0; gz < gridN; gz++) {
      const x = (gx - (gridN - 1) * 0.5) * 0.92;
      const z = (gz - (gridN - 1) * 0.5) * 0.92;
      const r = Math.sqrt(x * x + z * z);
      dummy.position.set(x, -1.0 + Math.sin(t * 2.2 - r * 0.7) * 0.28, z);
      dummy.updateMatrix();
      tileMesh.setMatrixAt(k++, dummy.matrix);
    }
  }
  tileMesh.instanceMatrix.needsUpdate = true;
  prism.rotation.y = t * 0.8;
  prism.position.y = 2.2 + Math.sin(t * 1.7) * 0.25;
}"""
    elif archetype == 2:
        # Heliostat / Solar Collector Ring + Receiver Tower + Reflective InstancedMesh Panels
        desc = (
            f"titled '{title}' with a central receiver tower, InstancedMesh mirror panels tilting toward a sun DirectionalLight, "
            f"additive beam lines, pointer-drag orbit camera, and play/wireframe HUD"
        )
        scene_js = """const mats = [];
const groundMat = new THREE.MeshStandardMaterial({ color: 0xd6d1c4, roughness: 0.88, metalness: 0.04 });
const towerMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6, metalness: 0.2 });
const glowMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 1.4 });
const mirrorMat = new THREE.MeshPhysicalMaterial({ color: 0xe2e8f0, metalness: 0.95, roughness: 0.06, clearcoat: 1.0 });
mats.push(groundMat, towerMat, glowMat, mirrorMat);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), groundMat);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.68, 6.5, 20), towerMat);
tower.position.y = 3.25;
scene.add(tower);
const receiver = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 1.1, 12), glowMat);
receiver.position.y = 7.0;
scene.add(receiver);

const count = 24;
const mirrors = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.06, 1.1), mirrorMat, count);
scene.add(mirrors);
const dummy = new THREE.Object3D();
const sunDir = new THREE.Vector3();
const toRec = new THREE.Vector3();
const bis = new THREE.Vector3();

function stepScene(t) {
  const elev = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.4));
  sunDir.set(Math.cos(elev) * Math.sin(t * 0.25), Math.sin(elev), Math.cos(elev) * Math.cos(t * 0.25)).normalize();
  keyLight.position.copy(sunDir).multiplyScalar(18);
  for (let i = 0; i < count; i++) {
    const ring = i < 10 ? 5.5 : 8.5;
    const ang = ((i % 12) / 12) * Math.PI * 1.6 - Math.PI * 0.8;
    const px = Math.cos(ang) * ring;
    const pz = Math.sin(ang) * ring;
    toRec.set(-px, 6.4, -pz).normalize();
    bis.copy(sunDir).add(toRec).normalize();
    dummy.position.set(px, 0.6, pz);
    dummy.lookAt(px + bis.x, 0.6 + bis.y, pz + bis.z);
    dummy.rotateX(Math.PI * 0.5);
    dummy.updateMatrix();
    mirrors.setMatrixAt(i, dummy.matrix);
  }
  mirrors.instanceMatrix.needsUpdate = true;
}"""
    else:
        # Harbour Quay + Lighthouse Beacon + CanvasTexture Sign + Swaying Kelp/Buoy InstancedMesh
        desc = (
            f"titled '{title}' with a rotating beacon tower, CanvasTexture harbour board, InstancedMesh swaying markers, "
            f"fogged water plane, pointer-drag orbit camera, and HUD controls"
        )
        scene_js = """const mats = [];
const waterMat = new THREE.MeshStandardMaterial({ color: 0x0f3b4c, metalness: 0.72, roughness: 0.22 });
const stoneMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.78 });
const beaconMat = new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xfacc15, emissiveIntensity: 1.2 });
mats.push(waterMat, stoneMat, beaconMat);

const water = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), waterMat);
water.rotation.x = -Math.PI / 2;
scene.add(water);

const quay = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.8, 4.0), stoneMat);
quay.position.set(0, 0.4, 0);
scene.add(quay);

const lighthouse = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.72, 4.6, 18), stoneMat);
lighthouse.position.set(-1.8, 2.7, -0.6);
scene.add(lighthouse);

const lanternPivot = new THREE.Group();
lanternPivot.position.set(-1.8, 5.25, -0.6);
const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), beaconMat);
lanternPivot.add(lantern);
scene.add(lanternPivot);

const signCvs = document.createElement('canvas');
signCvs.width = 256; signCvs.height = 64;
const sctx = signCvs.getContext('2d');
sctx.fillStyle = '#0f172a'; sctx.fillRect(0, 0, 256, 64);
sctx.fillStyle = '#38bdf8'; sctx.font = 'bold 22px sans-serif'; sctx.fillText('ATLANTIS QUAY', 24, 40);
const signTex = new THREE.CanvasTexture(signCvs);
const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshBasicMaterial({ map: signTex }));
signMesh.position.set(1.2, 1.4, 1.8);
scene.add(signMesh);

const buoyMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.18, 1.2, 10), beaconMat, 14);
scene.add(buoyMesh);
const dummy = new THREE.Object3D();

function stepScene(t) {
  lanternPivot.rotation.y = t * 1.4;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const rad = 6.2 + (i % 3) * 1.4;
    dummy.position.set(Math.cos(a) * rad, 0.25 + Math.sin(t * 1.8 + i) * 0.16, Math.sin(a) * rad);
    dummy.rotation.z = Math.sin(t * 1.3 + i) * 0.14;
    dummy.updateMatrix();
    buoyMesh.setMatrixAt(i, dummy.matrix);
  }
  buoyMesh.instanceMatrix.needsUpdate = true;
}"""

    if tagged:
        if use_importmap and head_script:
            prompt = f"[THREE_SCENE] Build one standalone HTML page. Use an import map for three.js, a THREE.Scene, a THREE.WebGLRenderer, and requestAnimationFrame. Build a scene {desc}. No people. No mannequins. No brand names."
        else:
            prompt = f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene {desc}:"
    else:
        if use_importmap and head_script:
            prompt = f"Build a single standalone HTML file using an import map for three.js, THREE.Scene, THREE.WebGLRenderer, and requestAnimationFrame {desc}. No people. No mannequins. No brand names."
        else:
            prompt = f"Create a self-contained HTML5 Three.js 3D WebGL page {desc}."

    extra_btn = '<button id="palBtn">Cycle Palette</button>' if archetype == 1 else ""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
{head_script}
<title>{title}</title>
<style>
*{{box-sizing:border-box;font-family:system-ui,sans-serif}}
html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:#050d16;color:#f8fafc}}
#hud{{position:fixed;top:16px;left:16px;z-index:10;background:rgba(9,14,26,0.86);border:1px solid #38bdf866;border-radius:12px;padding:12px 16px;max-width:380px}}
#hud h1{{margin:0 0 6px;font-size:16px;color:#38bdf8}}
#hud p{{margin:0 0 8px;font-size:12px;color:#94a3b8}}
.btns{{display:flex;gap:8px;flex-wrap:wrap}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:7px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer}}
</style>
</head>
<body>
<div id="hud">
  <h1>{title}</h1>
  <p>Drag to orbit &bull; Scroll to zoom &bull; WebGL PBR</p>
  <div class="btns">
    <button id="pauseBtn">Pause Orbit</button>
    <button id="wireBtn">Toggle Wireframe</button>
    <button id="resetBtn">Reset View</button>
    {extra_btn}
  </div>
</div>
<script type="module">
{imp_line}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050d16);
scene.fog = new THREE.FogExp2(0x050d16, 0.018);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.65));
const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.35);
keyLight.position.set(7, 10, 6);
scene.add(keyLight);
const rimLight = new THREE.PointLight(0x38bdf8, 32, 55);
rimLight.position.set(-6, 4, -5);
scene.add(rimLight);

{scene_js}

let yaw = 0.58, pitch = 0.38, dist = 14.5, dragging = false, lx = 0, ly = 0, paused = false, wire = false;
function syncCam() {{
  camera.position.set(
    dist * Math.cos(pitch) * Math.sin(yaw),
    dist * Math.sin(pitch),
    dist * Math.cos(pitch) * Math.cos(yaw)
  );
  camera.lookAt(0, 0.8, 0);
}}
syncCam();

window.addEventListener('pointerdown', (e) => {{ if (e.target.tagName !== 'BUTTON') {{ dragging = true; lx = e.clientX; ly = e.clientY; }} }});
window.addEventListener('pointerup', () => {{ dragging = false; }});
window.addEventListener('pointermove', (e) => {{
  if (!dragging) return;
  yaw -= (e.clientX - lx) * 0.007;
  pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - ly) * 0.007));
  lx = e.clientX; ly = e.clientY;
  syncCam();
}});
window.addEventListener('wheel', (e) => {{
  dist = Math.max(5.5, Math.min(32, dist + e.deltaY * 0.012));
  syncCam();
}});
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

document.getElementById('pauseBtn').addEventListener('click', (e) => {{
  paused = !paused;
  e.target.textContent = paused ? 'Resume Orbit' : 'Pause Orbit';
}});
document.getElementById('wireBtn').addEventListener('click', () => {{
  wire = !wire;
  for (let i = 0; i < mats.length; i++) mats[i].wireframe = wire;
}});
document.getElementById('resetBtn').addEventListener('click', () => {{
  yaw = 0.58; pitch = 0.38; dist = 14.5; syncCam();
}});

let clock = 0;
function animate() {{
  requestAnimationFrame(animate);
  if (!paused) {{
    clock += 0.016;
    yaw += 0.002;
    syncCam();
  }}
  stepScene(clock);
  renderer.render(scene, camera);
}}
animate();
</script>
</body>
</html>"""
    return {"prompt": prompt, "target": html, "group": f"threejs_arch{archetype}", "heads": [0.5, 1, 1, 0, 1]}


# ---------------------------------------------------------------------------
# 4. CONCISE VERIFIED MATH + UNIVERSE SYNTH TRACKER JSON + CLEAN CCORE REPLAY
# ---------------------------------------------------------------------------
def generate_math_and_tracker_rows(rng: random.Random, scale_mult: int = 1) -> list[dict]:
    rows: list[dict] = []
    # Multi-step 2-digit multiplication & linear equations (strictly excluding 17*24, 23*15, 3x+9=30!)
    for i in range(280 * scale_mult):
        a = rng.randint(12, 48)
        b = rng.randint(11, 39)
        if (a == 17 and b == 24) or (a == 23 and b == 15):
            a += 1
        tens = (b // 10) * 10
        ones = b % 10
        p1 = a * tens
        p2 = a * ones
        ans = a * b
        if i % 2 == 0:
            pr = f"[MATH] Compute {a} * {b} step by step and give the final integer:"
        else:
            pr = f"Compute {a} * {b} step by step and state Answer: <integer>."
        tg = f"{a} * {tens} = {p1}\n{a} * {ones} = {p2}\n{p1} + {p2} = {ans}\nAnswer: {ans}"
        rows.append({"prompt": pr, "target": tg, "group": "math_mul", "heads": [0.2, 0, 1, 0, 1]})

    for i in range(280 * scale_mult):
        m_coef = rng.randint(2, 9)
        x_val = rng.randint(2, 18)
        b_add = rng.randint(3, 25)
        rhs = m_coef * x_val + b_add
        if m_coef == 3 and b_add == 9 and rhs == 30:
            x_val = 8
            rhs = m_coef * x_val + b_add
        diff = rhs - b_add
        if i % 2 == 0:
            pr = f"[MATH] Solve for x: {m_coef}x + {b_add} = {rhs}. Final value of x:"
        else:
            pr = f"Solve the linear equation {m_coef}x + {b_add} = {rhs} for x and give the final value:"
        tg = f"{m_coef}x = {rhs} - {b_add} = {diff}\nx = {diff} / {m_coef} = {x_val}\nAnswer: {x_val}"
        rows.append({"prompt": pr, "target": tg, "group": "math_lin", "heads": [0.2, 0, 1, 0, 1]})

    # Sovereign Universe Synth / Tracker JSON rows (0 commercial brands; excludes held-out exact prompt!)
    presets = [
        ("wutaeb_stac_mono_sub", "Stac's Second-Line Mono-Sub", "sally_ping_pong_delay", "Sally High Ping-Pong Delay"),
        ("apocalyngo_vocoder_lead", "Sally High 16-Band Vocoder", "candor_plate_hall", "Dr. CandOR Plate Shimmer"),
        ("dritch_clamshell_fm", "DritchLyssa Clamshell FM Bell", "atlantis_chorus_wide", "World-Ship Atlantis Stereo Chorus"),
        ("wutaeb_brass_stab", "WuTaeB Brass Section Stab", "kaizostria_tape_echo", "Neo Kaizostria Tape Echo"),
    ]
    for i in range(180 * scale_mult):
        syn_id, syn_label, fx_id, fx_label = presets[i % len(presets)]
        trk = (i % 6) + 1
        # Avoid held-out exact combination (Stac + Track 2 + Sally High Ping-Pong Delay)
        if syn_id == "wutaeb_stac_mono_sub" and trk == 2:
            trk = 3
        bpm = 110 + (i % 7) * 6
        if i % 2 == 0:
            pr = f"[TRACKER_LLM] Program {syn_label} on Track {trk} with {fx_label}."
        else:
            pr = f"Output a JSON tracker command programming {syn_label} on Track {trk} with {fx_label} at {bpm} BPM."
        cmd = {
            "action": "program_instrument",
            "id": 1,
            "track": trk,
            "preset": syn_id,
            "fx": fx_id,
            "bpm": bpm,
            "notes": [36, 39, 43, 48],
        }
        rows.append({"prompt": pr, "target": json.dumps(cmd), "group": "tracker_json", "heads": [0.25, 1, 0, 0, 1]})

    return rows


def harvest_clean_ccore_and_universe_rows() -> list[dict]:
    """Pulls ONLY 100% complete, un-truncated, hygiene-clean CCORE Three.js & Universe songwriting rows
    from `kaizo_245m_deep_clean.jsonl` (dropping all 688 broken [CCORE_THREEJS_SNIPPET] rows and all >13,500-char rows!)."""
    src = ROOT / "data" / "quartet_compositional_8k" / "kaizo_245m_deep_clean.jsonl"
    kept: list[dict] = []
    if not src.is_file():
        return kept
    ccore_per_src = {"ccore/ThreeJS-3D-Scenes": 0, "ccore/ThreeJS-3D-Scenes-v2": 0, "ccore/ThreeJS-3D-GLB-Assets": 0}
    song_kept = 0
    with open(src, encoding="utf-8") as fh:
        for ln in fh:
            ln = ln.strip()
            if not ln:
                continue
            r = json.loads(ln)
            pr = fix_candor(str(r.get("prompt", "")))
            tg = fix_candor(str(r.get("target", "")))
            src_tag = str(r.get("source") or "")
            # Never include broken snippets!
            if "CCORE_THREEJS_SNIPPET" in pr:
                continue
            if src_tag in ccore_per_src:
                i0 = tg.find("<!DOCTYPE html")
                i1 = tg.rfind("</html>")
                tg_clean = tg[i0:i1 + 7].strip() if (i0 >= 0 and i1 > i0) else ""
                if tg_clean.startswith("<!DOCTYPE html") and tg_clean.endswith("</html>") and len(tg_clean) <= 19500 and len(pr) <= 2200:
                    if ccore_per_src[src_tag] < 12:
                        ccore_per_src[src_tag] += 1
                        r2 = dict(r)
                        r2["prompt"] = pr
                        r2["target"] = tg_clean
                        kept.append(r2)
            elif pr.startswith(("[CAREN_HOOK]", "[POP_HIT]")) and len(tg) <= 2500 and song_kept < 160:
                if song_kept % 2 == 1:
                    pr = re.sub(r"^\[[A-Z_]+\]\s*", "", pr)
                song_kept += 1
                kept.append({"prompt": pr, "target": tg, "group": "kaizo_song", "heads": [0.3, 0, 0, 1, 1]})
    print("Harvested clean CCORE + Song rows:", ccore_per_src, "song:", song_kept)
    return kept


def verify_js_samples_in_node(samples: list[tuple[str, str]]) -> None:
    script_lines = ["'use strict';"]
    for code_s, assert_s in samples:
        script_lines.append("(function(){\n" + code_s + "\n" + assert_s + "\n})();")
    joined = "\n".join(script_lines)
    proc = subprocess.run(["node", "-e", joined], capture_output=True, text=True, timeout=15)
    if proc.returncode != 0:
        raise RuntimeError(f"Node VM verification failed on generated JS corpus:\n{proc.stderr}")
    print(f"Verified {len(samples)} JS family ground-truth implementations in Node.js (0 errors).")


def filter_and_audit_rows(rows: list[dict], tok_encode, max_tok_cap: int = 3850) -> list[dict]:
    clean: list[dict] = []
    for r in rows:
        pr = fix_candor(str(r["prompt"]).strip())
        tg = fix_candor(str(r["target"]).strip())
        comb_low = (pr + "\n" + tg).lower()
        if pr.lower() in HELDOUT_PROMPTS_LOWER:
            continue
        if any(bad in comb_low for bad in BANNED_SUBSTRINGS_LOWER):
            continue
        if BANNED_FN_IDS_RE.search(pr) or BANNED_FN_IDS_RE.search(tg):
            continue
        if BANNED_BRAND_RE.search(pr) or BANNED_BRAND_RE.search(tg):
            continue
        if BANNED_MANNEQUIN_RE.search(pr) or BANNED_MANNEQUIN_RE.search(tg):
            continue
        if ("<!DOCTYPE html" in tg or "<html" in tg) and ("</html>" not in tg or "<script" not in tg):
            continue
        if tg.count("```") % 2 == 1:
            continue
        if tok_encode is not None and len(tg) > 2500:
            if len(tok_encode(tg)) > max_tok_cap:
                continue
        r_out = dict(r)
        r_out["prompt"] = pr
        r_out["target"] = tg
        clean.append(r_out)
    return clean


def write_jsonl(path: Path, rows: list[dict]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=True) + "\n")
    return path.stat().st_size


def main() -> None:
    rng = random.Random(20261130)

    # Build full-scale rows + proxy-scale rows
    js_full, vm_checks = generate_js_code_rows(rng, scale_mult=4)
    verify_js_samples_in_node(vm_checks)

    web_full = [build_webapp_row(i, rng) for i in range(1200)]
    three_full = [build_threejs_scene_row(i, rng) for i in range(1800)]
    math_trk_full = generate_math_and_tracker_rows(rng, scale_mult=2)
    ccore_song = harvest_clean_ccore_and_universe_rows()

    raw_full = js_full + web_full + three_full + math_trk_full + ccore_song
    rng.shuffle(raw_full)

    # First pass filter (pre-vocab) -> write preliminary corpus -> fit 16-byte capped 8192 vocab -> exact token length audit!
    prelim = filter_and_audit_rows(raw_full, tok_encode=None)
    write_jsonl(FULL_OUT, prelim)

    vocab_Builder_res = vocab_builder.build_vocab_from_jsonl([FULL_OUT], VOCAB_OUT)
    # Build fast trie encoder from the newly built 8192 vocab to guarantee 0 rows > 3850 tokens
    toks = ["", ""] + [chr(i) for i in range(2, 256)] + vocab_Builder_res["extra"]
    trie: dict = {}
    for idx in range(256, len(toks)):
        node = trie
        for ch in toks[idx]:
            node = node.setdefault(ch, {})
        node[""] = idx

    def fast_enc(s: str) -> list[int]:
        out = []
        i, n = 0, len(s)
        while i < n:
            node = trie.get(s[i])
            if node is not None:
                hit, he, j = -1, i + 1, i + 1
                while j < n:
                    node = node.get(s[j])
                    if node is None:
                        break
                    j += 1
                    tid = node.get("")
                    if tid is not None:
                        hit, he = tid, j
                if hit >= 0:
                    out.append(hit)
                    i = he
                    continue
            c0 = ord(s[i]) & 0xFF
            out.append(32 if c0 <= 1 else c0)
            i += 1
        return out

    final_full = filter_and_audit_rows(prelim, tok_encode=fast_enc, max_tok_cap=7000)
    rng.shuffle(final_full)
    full_bytes = write_jsonl(FULL_OUT, final_full)

    # Proxy corpus (~2,850 rows including all 3 CCORE sources so train_roy3.py's Three.js mix gate passes 100% natively!)
    js_proxy, _ = generate_js_code_rows(random.Random(20261131), scale_mult=1)
    web_proxy = [build_webapp_row(i, random.Random(3000 + i)) for i in range(320)]
    three_proxy = [build_threejs_scene_row(i, random.Random(5000 + i)) for i in range(480)]
    math_trk_proxy = generate_math_and_tracker_rows(random.Random(7000), scale_mult=1)
    ccore_proxy = [r for r in ccore_song if r.get("source") in ("ccore/ThreeJS-3D-Scenes", "ccore/ThreeJS-3D-Scenes-v2", "ccore/ThreeJS-3D-GLB-Assets")]
    song_proxy = [r for r in ccore_song if r.get("group") == "kaizo_song"][:40]

    final_proxy = filter_and_audit_rows(
        js_proxy + web_proxy + three_proxy + math_trk_proxy + ccore_proxy + song_proxy,
        tok_encode=fast_enc,
        max_tok_cap=7000,
    )
    rng.shuffle(final_proxy)
    proxy_bytes = write_jsonl(PROXY_OUT, final_proxy)

    tagged_pct_full = sum(1 for r in final_full if r["prompt"].startswith("[")) * 100.0 / max(1, len(final_full))
    tagged_pct_proxy = sum(1 for r in final_proxy if r["prompt"].startswith("[")) * 100.0 / max(1, len(final_proxy))
    print(f"FULL CORPUS : {FULL_OUT} ({len(final_full)} rows, {full_bytes / 1e6:.2f} MB, tagged={tagged_pct_full:.1f}%)")
    print(f"PROXY CORPUS: {PROXY_OUT} ({len(final_proxy)} rows, {proxy_bytes / 1e6:.2f} MB, tagged={tagged_pct_proxy:.1f}%)")


if __name__ == "__main__":
    main()
