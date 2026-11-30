#!/usr/bin/env python3
"""tools/build_1m_token_scene_lora.py
Builds zero-leakage RoPE-native (`<= 2048` token) modular 3D animated architectural `.tlora` training data
and the 1,000,000+ token spatial & pure-time director blueprint for:
  - Held-Out Showcase Scene: "Pyramid U Grand Celestial Cathedral Library & Cloister"

Upgraded Default Capabilities:
  1. True Pinned KV Attention Sink Header (`SINK_HEADER`, < 64 tokens) shared across training and 1M inference
     with verified zero-boundary token seam (`encode(SINK + P) == encode(SINK) + encode(P)`).
  2. Parametric Intra-Zone Diversity (`VAR=0, 1, 2`) + Distinct Kaizo vs Phillips++ Persona Aesthetics:
     - Varied telescope azimuths/elevations, mosaic astrolabe/sunburst/compass floors, varied book alcoves,
       and multi-season (crimson maple / golden ginkgo / emerald cedar) courtyard groves.
  3. Full InstancedMesh Batching (`B` box, `C` cyl, `T` torus) -> slashes draw calls from ~349 down to ~26!
  4. Warm Luminous Wood Albedo + Dual-Sun Bounce + Strided 16-Light Pool (eliminates dark mahogany shelves).
  5. Plant It / Millimeter Pure-Time `update(t)` Director's Cut + `#piBar` Scrubber Bar + Immediate Frame-0
     HUD Telemetry (`#st` populated before first render, full `waterMeshes` & `rotors` in `__sceneProbe()`).
"""
import json
import os
import random
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
VOCAB_PATH = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")
OUT_ROOT = os.path.join(ROOT, "data", "kp_1m_scene_lora")

BANNED_BRAND_RE = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|"
    r"Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|"
    r"FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio|ElevenLabs)\b",
    re.IGNORECASE,
)
BANNED_HUMAN_RE = re.compile(
    r"\b(makeAvatar|makeDummy|makeMannequin|makeStickman|makePuppet|boxperson|mannequin)\b",
    re.IGNORECASE,
)

HELDOUT_TITLE = "Pyramid U Grand Celestial Cathedral Library & Cloister"
SINK_HEADER = "/* [ROY3_SINK] MATS,BUCKETS,B,C,T,update(t) */\n"


def load_subword_vocab_fast(vocab_path: str) -> dict:
    data = json.load(open(vocab_path, "r", encoding="utf-8"))
    tokens = ["", ""] + [chr(i) for i in range(2, 256)]
    seen = set()
    for ex in data.get("extra", []):
        s = str(ex)
        if len(s) >= 2 and s not in seen:
            seen.add(s)
            tokens.append(s)
    by_first = [[] for _ in range(256)]
    for idx in range(256, len(tokens)):
        s = tokens[idx]
        by_first[ord(s[0]) & 0xFF].append((len(s), idx, s))
    for c0 in range(256):
        by_first[c0].sort(key=lambda x: -x[0])

    def encode(text: str) -> list[int]:
        out = []
        i, n = 0, len(text)
        while i < n:
            c0 = ord(text[i]) & 0xFF
            hit = -1
            for slen, tid, s in by_first[c0]:
                if i + slen <= n and text[i:i + slen] == s:
                    hit = tid
                    i += slen
                    break
            if hit >= 0:
                out.append(hit)
            else:
                out.append(32 if c0 <= 1 else c0)
                i += 1
        return out

    return {"tokens": tokens, "encode": encode}


def build_module_target(kind: str, persona: str, var_id: int = 0) -> str:
    is_phil = (persona == "phillips_pp")
    acc = "#22d3ee" if is_phil else "#fbbf24"
    acc_sub = "#38bdf8" if is_phil else "#67e8f9"
    badge = (
        "Phillips++ Systems WebGL &bull; RoPE-Native Pure-t Show"
        if is_phil else
        "Kaizo Cinematic PBR &bull; Director's Cut Pure-t Show"
    )
    bpm = 128 if is_phil else 120
    bg_hex = "0x0f192d" if is_phil else "0x182034"
    wood_mahog = "0x824829" if is_phil else "0x94522e"
    wood_oak = "0x543622" if is_phil else "0x633e24"
    rng_fn = (
        "let sd=0x9e3779b9;const R=()=>{sd^=sd<<13;sd^=sd>>>17;sd^=sd<<5;return((sd>>>0)%10000)/10000;};"
        if is_phil else
        "let sd=1337;const R=()=>{sd=(sd*16807)%2147483647;return(sd-1)/2147483646;};"
    )

    if kind == "CORE_A_HTML_HUD":
        return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sovereign 1M-Token Animated Architectural Show</title>
<style>
body{{margin:0;overflow:hidden;background:#09101d;color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:12px;left:12px;z-index:10;background:rgba(9,15,28,.88);border:1px solid {acc}77;border-radius:12px;padding:12px 15px;max-width:430px}}
#hud h1{{margin:0 0 4px;font-size:15px;color:{acc}}}
.sub{{font-size:11px;color:#cbd5e1;margin-bottom:4px}}
.row{{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}}
button,select{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:600;cursor:pointer}}
#st{{margin-top:6px;font-size:11px;color:{acc_sub};font-family:monospace}}
#piBar{{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:20;display:flex;gap:8px;align-items:center;background:rgba(9,14,26,.92);border:1px solid {acc}66;border-radius:10px;padding:7px 12px}}
</style>
</head>
<body>
<div id="hud">
  <h1 id="sceneTitle">Grand Architectural Estate</h1>
  <div class="sub">{badge} &bull; {bpm} BPM</div>
  <div id="clipTag" style="font-size:11px;color:#94a3b8">Director's Cut + WASD+QE Fly &bull; Drag Orbit &bull; Wheel Zoom</div>
  <div class="row">
    <button id="c0">1 Nave</button><button id="c1">2 Rotunda</button><button id="c2">3 Alcove</button><button id="c3">4 Mezzanine</button>
    <button id="c4">5 Orrery</button><button id="c5">6 Stair</button><button id="c6">7 Cloister</button><button id="c7">8 Aerial</button>
  </div>
  <div class="row"><button id="l0">Daylight</button><button id="l1">Golden Hour</button><button id="l2">Astral Night</button></div>
  <div id="st">Building 1M-token instanced geometry...</div>
</div>
<div id="piBar">
  <button id="piPlay">Pause</button><button id="piNext">Next Shot</button>
  <input id="piScrub" type="range" min="0" max="48" step="0.02" value="0" style="width:190px;accent-color:{acc}">
  <span id="piT" style="font-family:monospace;font-size:11px;min-width:46px">0.0s</span>
  <select id="piCam"><option value="director">Director Cut</option><option value="free">Free / Preset</option></select>
</div>
<script type="module">
import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';"""

    if kind == "CORE_B_SCENE_TEXTURES":
        return f"""const META_TITLE = window.__SCENE_TITLE || 'Grand Celestial Cathedral Library';
document.title = META_TITLE;
document.getElementById('sceneTitle').textContent = META_TITLE;
{rng_fn}
const BPM = {bpm}, BEAT = 60 / BPM, SHOW_DUR = 48.0;
const scene = new THREE.Scene();
scene.background = new THREE.Color({bg_hex});
scene.fog = new THREE.FogExp2({bg_hex}, 0.0048);
const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.15, 560);
const renderer = new THREE.WebGLRenderer({{ antialias: true, preserveDrawingBuffer: true }});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.24;
document.body.appendChild(renderer.domElement);
const hemi = new THREE.HemisphereLight(0xe6f0ff, 0x7c5d46, 1.38); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4dc, 2.65); sun.position.set(42, 68, 44); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -80; sun.shadow.camera.right = 80; sun.shadow.camera.top = 80; sun.shadow.camera.bottom = -80;
sun.shadow.camera.near = 4; sun.shadow.camera.far = 210; scene.add(sun);
const bounceLight = new THREE.DirectionalLight(0xffdfb5, 1.05); bounceLight.position.set(-44, 38, -36); scene.add(bounceLight);
function tex(mode, cA, cB, rep) {{
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d'); g.fillStyle = cA; g.fillRect(0, 0, 128, 128); g.fillStyle = cB;
  if (mode === 'tile') {{ for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 32) if (((x + y) >> 5) & 1) g.fillRect(x, y, 32, 32); }}
  else if (mode === 'wood') {{ for (let y = 0; y < 128; y += 14) {{ g.fillRect(0, y, 128, 2); for (let k = 0; k < 7; k++) g.fillRect((R() * 110) | 0, y + 4, 16, 2); }} }}
  else {{ for (let y = 0; y < 128; y += 24) {{ g.fillRect(0, y, 128, 2); for (let x = (y % 48 ? 16 : 0); x < 128; x += 32) g.fillRect(x, y, 2, 24); }} }}
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); return t;
}}"""

    if kind == "CORE_C_MATERIALS":
        return f"""const MATS = {{
  mahogany: new THREE.MeshPhysicalMaterial({{ color: {wood_mahog}, roughness: 0.36, metalness: 0.08, clearcoat: 0.26, map: tex('wood', '#9c5832', '#61341b', 6) }}),
  darkOak: new THREE.MeshPhysicalMaterial({{ color: {wood_oak}, roughness: 0.42, metalness: 0.1, clearcoat: 0.18, map: tex('wood', '#6e4528', '#422815', 8) }}),
  marble: new THREE.MeshPhysicalMaterial({{ color: 0xf1f5f9, roughness: 0.24, metalness: 0.05, clearcoat: 0.32, map: tex('tile', '#f8fafc', '#cbd5e1', 14) }}),
  limestone: new THREE.MeshStandardMaterial({{ color: 0xdad4c8, roughness: 0.7, metalness: 0.04, map: tex('stone', '#e2dcd0', '#bcb4a4', 10) }}),
  slate: new THREE.MeshStandardMaterial({{ color: 0x26354d, roughness: 0.42, metalness: 0.65 }}),
  brass: new THREE.MeshPhysicalMaterial({{ color: 0xe0ad3e, roughness: 0.18, metalness: 0.88, clearcoat: 0.28 }}),
  carpet: new THREE.MeshStandardMaterial({{ color: 0x8f2424, roughness: 0.82, metalness: 0.03, map: tex('tile', '#992626', '#691515', 12) }}),
  parchment: new THREE.MeshStandardMaterial({{ color: 0xfef3c7, roughness: 0.68, metalness: 0.02 }}),
  bookTint: new THREE.MeshStandardMaterial({{ color: 0xffffff, roughness: 0.56, metalness: 0.06 }}),
  foliage: new THREE.MeshStandardMaterial({{ color: 0xffffff, roughness: 0.62, metalness: 0.02 }}),
  bark: new THREE.MeshStandardMaterial({{ color: 0x5c3820, roughness: 0.82, map: tex('wood', '#694126', '#422714', 5) }}),
  turf: new THREE.MeshStandardMaterial({{ color: 0x345e39, roughness: 0.85, map: tex('stone', '#3c6b42', '#284a2c', 12) }}),
  glass: new THREE.MeshPhysicalMaterial({{ color: 0xbae6fd, transmission: 0.72, roughness: 0.08, transparent: true, opacity: 0.46 }}),
  emeraldGlow: new THREE.MeshStandardMaterial({{ color: 0x22c55e, emissive: 0x34d399, emissiveIntensity: 1.35, roughness: 0.2 }}),
  amberGlow: new THREE.MeshStandardMaterial({{ color: 0xfef08a, emissive: 0xfbbf24, emissiveIntensity: 1.75, roughness: 0.18 }})
}};"""

    if kind == "CORE_D_BATCHER":
        return """const BUCKETS = {};
const animRotors = [], animLights = [], animWaters = [];
let totalInstances = 0, totalZonesBuilt = 0, drawBuckets = 0;
function pushInst(kind, matKey, w, h, d, x, y, z, rx, ry, rz, hex) {
  const key = kind + ':' + matKey;
  if (!BUCKETS[key]) BUCKETS[key] = { kind, matKey, list: [] };
  BUCKETS[key].list.push([w, h, d, x, y, z, rx || 0, ry || 0, rz || 0, hex == null ? -1 : hex]);
  totalInstances++;
}
const B = (m, w, h, d, x, y, z, rx, ry, rz, hex) => pushInst('box', m, w, h, d, x, y, z, rx, ry, rz, hex);
const C = (m, rt, rb, h, x, y, z, rx, ry, rz, hex) => pushInst('cyl', m, rt * 2, h, rb * 2, x, y, z, rx, ry, rz, hex);
const T = (m, rMaj, rTube, x, y, z, rx, ry, rz, hex) => pushInst('torus', m, rMaj, rMaj, rTube / 0.045, x, y, z, rx, ry, rz, hex);
function addPoint(col, inten, dist, x, y, z) {
  if (animLights.length >= 16) return;
  const p = new THREE.PointLight(col, inten, dist, 1.6); p.position.set(x, y, z); scene.add(p); animLights.push(p);
}"""

    if kind == "NAVE_MOSAIC_FLOOR":
        spokes = 6 + var_id * 2
        ring_r = round(1.12 + var_id * 0.22, 2)
        rug_mat = "'slate'" if (is_phil and var_id == 2) else "'carpet'"
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  B('marble', 8.8, 0.34, 7.8, x0, y0 - 0.17, z0);
  B('limestone', 8.95, 0.06, 0.24, x0, y0 + 0.01, z0 - 3.82);
  B('limestone', 8.95, 0.06, 0.24, x0, y0 + 0.01, z0 + 3.82);
  B('limestone', 0.24, 0.06, 7.85, x0 - 4.35, y0 + 0.01, z0);
  B('limestone', 0.24, 0.06, 7.85, x0 + 4.35, y0 + 0.01, z0);
  B({rug_mat}, 5.2, 0.035, 6.4, x0, y0 + 0.02, z0);
  B('brass', 5.36, 0.025, 0.12, x0, y0 + 0.026, z0 - 3.2);
  B('brass', 5.36, 0.025, 0.12, x0, y0 + 0.026, z0 + 3.2);
  B('brass', 0.12, 0.025, 6.4, x0 - 2.64, y0 + 0.026, z0);
  B('brass', 0.12, 0.025, 6.4, x0 + 2.64, y0 + 0.026, z0);
  C('brass', {ring_r}, {round(ring_r + 0.04, 2)}, 0.03, x0, y0 + 0.03, z0);
  C('slate', 0.78, 0.8, 0.034, x0, y0 + 0.034, z0);
  T('brass', {round(ring_r * 0.85, 2)}, 0.035, x0, y0 + 0.04, z0, 1.5708, 0, 0);
  for (let r = 0; r < {spokes}; r++) {{
    const a = (r / {spokes}) * Math.PI * 2 + {round(var_id * 0.26, 2)};
    B('brass', 0.11, 0.038, 1.52, x0 + Math.cos(a) * 0.72, y0 + 0.038, z0 + Math.sin(a) * 0.72, 0, -a, 0);
    C('marble', 0.14, 0.14, 0.04, x0 + Math.cos(a) * 1.65, y0 + 0.025, z0 + Math.sin(a) * 1.65);
  }}
  for (let cx of [-3.6, 3.6]) for (let cz of [-3.1, 3.1]) {{
    B('slate', 0.68, 0.05, 0.68, x0 + cx, y0 + 0.02, z0 + cz);
    B('brass', 0.42, 0.055, 0.42, x0 + cx, y0 + 0.025, z0 + cz, 0, 0.785, 0);
  }}
}}"""

    if kind == "MAHOGANY_BOOK_ALCOVE":
        shelves = 5 + (var_id % 2)
        pal_str = (
            "[0x0e7490, 0x1d4ed8, 0x0f766e, 0x4338ca, 0xb45309, 0x334155, 0x0369a1, 0x6d28d9]"
            if is_phil else
            "[0x9f1239, 0x1e40af, 0x166534, 0x92400e, 0x5b21b6, 0x0f766e, 0xb45309, 0x374151]"
        )
        lamp_glow = "'amberGlow'" if var_id == 2 else "'emeraldGlow'"
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z, dir = S.s || 1;
  const pal = {pal_str};
  B('limestone', 0.45, 5.1, 5.6, x0 - dir * 1.95, y0 + 2.55, z0);
  B('darkOak', 0.52, 0.95, 5.55, x0 - dir * 1.78, y0 + 0.48, z0);
  B('mahogany', 0.62, 4.55, 5.35, x0 - dir * 1.48, y0 + 2.32, z0);
  B('darkOak', 0.78, 0.24, 5.52, x0 - dir * 1.44, y0 + 4.72, z0);
  for (let cz of [-2.68, 0, 2.68]) {{
    C('darkOak', 0.18, 0.22, 4.65, x0 - dir * 1.12, y0 + 2.35, z0 + cz);
    B('brass', 0.34, 0.18, 0.34, x0 - dir * 1.12, y0 + 4.62, z0 + cz);
    B('brass', 0.38, 0.22, 0.38, x0 - dir * 1.12, y0 + 0.11, z0 + cz);
  }}
  for (let sh = 0; sh < {shelves}; sh++) {{
    const sy = y0 + 0.54 + sh * 0.68;
    B('darkOak', 0.56, 0.07, 5.24, x0 - dir * 1.42, sy, z0);
    B('brass', 0.04, 0.05, 0.42, x0 - dir * 1.13, sy + 0.01, z0 - 1.32);
    B('brass', 0.04, 0.05, 0.42, x0 - dir * 1.13, sy + 0.01, z0 + 1.32);
    for (let b = 0; b < 22; b++) {{
      const bz = z0 - 2.38 + b * 0.216 + (b >= 11 ? 0.16 : 0);
      const bh = 0.36 + ((b * 7 + sh * 3 + S.i + {var_id}) % 5) * 0.042;
      const tilt = ((b + sh + {var_id}) % 8 === 0) ? 0.09 : 0;
      const col = pal[(b * 3 + sh * 5 + S.i + {var_id}) % 8];
      B('bookTint', 0.28, bh, 0.088, x0 - dir * 1.34, sy + 0.04 + bh * 0.5, bz, tilt, 0, 0, col);
    }}
  }}
  B('mahogany', 1.45, 0.09, 2.35, x0 + dir * 0.55, y0 + 0.78, z0);
  for (let lx of [-0.58, 0.58]) for (let lz of [-0.98, 0.98]) {{
    C('darkOak', 0.06, 0.045, 0.76, x0 + dir * 0.55 + lx, y0 + 0.38, z0 + lz);
  }}
  B('parchment', 0.44, 0.03, 0.62, x0 + dir * 0.48, y0 + 0.84, z0 - 0.35, 0, {round(0.08 + var_id * 0.06, 2)}, 0);
  C('brass', 0.13, 0.16, 0.05, x0 + dir * 0.55, y0 + 0.85, z0 + 0.45);
  C('brass', 0.025, 0.025, 0.34, x0 + dir * 0.55, y0 + 1.03, z0 + 0.45);
  C({lamp_glow}, 0.11, 0.22, 0.15, x0 + dir * 0.55, y0 + 1.21, z0 + 0.45);
  if (S.i % 56 === 3) addPoint(0xffdfb0, 7.5, 42, x0 + dir * 2.5, y0 + 3.2, z0);
}}"""

    if kind == "MEZZANINE_GALLERY":
        lad_off = round((var_id - 1) * 1.35, 2)
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z, dir = S.s || 1;
  const pal = [0x9a3412, 0x1d4ed8, 0x047857, 0xb91c1c, 0x6d28d9, 0xa16207];
  B('darkOak', 3.45, 0.24, 5.6, x0, y0 - 0.12, z0);
  B('mahogany', 3.48, 0.12, 0.22, x0, y0 - 0.28, z0 - 2.65);
  B('mahogany', 3.48, 0.12, 0.22, x0, y0 - 0.28, z0 + 2.65);
  B('brass', 0.09, 0.08, 5.6, x0 + dir * 1.62, y0 + 1.04, z0);
  B('darkOak', 0.14, 0.12, 5.6, x0 + dir * 1.62, y0 + 0.06, z0);
  for (let sp = -2.6; sp <= 2.6; sp += 0.325) {{
    C('brass', 0.022, 0.028, 0.94, x0 + dir * 1.62, y0 + 0.54, z0 + sp);
  }}
  B('mahogany', 0.58, 4.15, 5.32, x0 - dir * 1.38, y0 + 2.08, z0);
  B('darkOak', 0.72, 0.2, 5.46, x0 - dir * 1.34, y0 + 4.22, z0);
  C('brass', 0.025, 0.025, 5.35, x0 - dir * 1.02, y0 + 3.68, z0, 1.5708, 0, 0);
  for (let sh = 0; sh < 5; sh++) {{
    const sy = y0 + 0.46 + sh * 0.72;
    B('darkOak', 0.52, 0.065, 5.2, x0 - dir * 1.34, sy, z0);
    for (let b = 0; b < 20; b++) {{
      const bz = z0 - 2.32 + b * 0.242;
      const bh = 0.38 + ((b * 5 + sh + S.i + {var_id}) % 4) * 0.045;
      B('bookTint', 0.26, bh, 0.095, x0 - dir * 1.26, sy + 0.035 + bh * 0.5, bz, 0, 0, 0, pal[(b + sh * 3 + S.i + {var_id}) % 6]);
    }}
  }}
  const lz = z0 + {lad_off};
  for (let s of [-0.22, 0.22]) B('mahogany', 0.06, 3.85, 0.09, x0 - dir * 0.88, y0 + 1.9, lz + s, 0, 0, dir * 0.14);
  for (let r = 0; r < 11; r++) {{
    const ry = y0 + 0.28 + r * 0.33;
    C('brass', 0.018, 0.018, 0.44, x0 - dir * (0.64 + r * 0.046), ry, lz, 1.5708, 0, 0);
  }}
}}"""

    if kind == "SCHOLAR_READING_DESK":
        shade = "'amberGlow'" if var_id == 1 else "'emeraldGlow'"
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  B('mahogany', 3.65, 0.13, 1.78, x0, y0 + 0.82, z0);
  B('darkOak', 3.42, 0.16, 1.54, x0, y0 + 0.69, z0);
  for (let lx of [-1.56, 1.56]) for (let lz of [-0.72, 0.72]) {{
    C('darkOak', 0.085, 0.065, 0.78, x0 + lx, y0 + 0.39, z0 + lz);
    B('brass', 0.16, 0.08, 0.16, x0 + lx, y0 + 0.04, z0 + lz);
  }}
  C('darkOak', 0.045, 0.045, 3.12, x0, y0 + 0.22, z0, 0, 0, 1.5708);
  for (let dx of [-1.05, 0, 1.05]) {{
    B('mahogany', 0.88, 0.12, 0.04, x0 + dx, y0 + 0.69, z0 - 0.78);
    B('mahogany', 0.88, 0.12, 0.04, x0 + dx, y0 + 0.69, z0 + 0.78);
    C('brass', 0.024, 0.024, 0.05, x0 + dx, y0 + 0.69, z0 - 0.81, 1.5708, 0, 0);
    C('brass', 0.024, 0.024, 0.05, x0 + dx, y0 + 0.69, z0 + 0.81, 1.5708, 0, 0);
  }}
  for (let lx of [-0.95, 0.95]) {{
    C('brass', 0.15, 0.19, 0.06, x0 + lx, y0 + 0.91, z0);
    C('brass', 0.028, 0.028, 0.38, x0 + lx, y0 + 1.11, z0);
    C({shade}, 0.12, 0.25, 0.17, x0 + lx, y0 + 1.31, z0);
    B('parchment', 0.52, 0.035, 0.38, x0 + lx, y0 + 0.9, z0 + 0.46, 0, {round(0.06 + var_id * 0.05, 2)}, 0);
    B('parchment', 0.52, 0.035, 0.38, x0 + lx, y0 + 0.9, z0 - 0.46, 0, -{round(0.06 + var_id * 0.05, 2)}, 0);
    C('slate', 0.04, 0.05, 0.07, x0 + lx + 0.34, y0 + 0.92, z0 + 0.32);
  }}
  for (let cs of [-1.18, 1.18]) for (let cx of [-1.02, 1.02]) {{
    const chX = x0 + cx, chZ = z0 + cs, face = cs > 0 ? -1 : 1;
    B('darkOak', 0.52, 0.07, 0.5, chX, y0 + 0.48, chZ);
    B('carpet', 0.46, 0.04, 0.44, chX, y0 + 0.525, chZ);
    B('mahogany', 0.52, 0.52, 0.06, chX, y0 + 0.77, chZ - face * 0.22);
    for (let sp of [-0.16, 0, 0.16]) C('darkOak', 0.018, 0.018, 0.44, chX + sp, y0 + 0.74, chZ - face * 0.22);
    for (let ax of [-0.21, 0.21]) for (let az of [-0.2, 0.2]) C('darkOak', 0.03, 0.024, 0.48, chX + ax, y0 + 0.24, chZ + az);
  }}
}}"""

    if kind == "MULLIONED_LANCET_WINDOW":
        rosette_glow = "'emeraldGlow'" if (is_phil and var_id == 1) else "'amberGlow'"
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z, dir = S.s || 1;
  B('limestone', 0.62, 8.8, 1.15, x0, y0 + 4.4, z0 - 2.25);
  B('limestone', 0.62, 8.8, 1.15, x0, y0 + 4.4, z0 + 2.25);
  B('limestone', 0.68, 0.45, 5.65, x0, y0 + 0.22, z0);
  B('limestone', 0.68, 1.25, 5.65, x0, y0 + 8.35, z0);
  C('limestone', 1.72, 1.72, 0.64, x0, y0 + 7.25, z0, 0, 0, 1.5708);
  B('glass', 0.09, 6.85, 3.32, x0, y0 + 3.85, z0);
  C('glass', 1.58, 1.58, 0.09, x0, y0 + 7.22, z0, 0, 0, 1.5708);
  T('brass', 1.48, 0.055, x0, y0 + 7.22, z0, 0, 1.5708, 0);
  for (let mz of [-1.1, 0, 1.1]) {{
    B('slate', 0.16, 6.95, 0.09, x0, y0 + 3.88, z0 + mz);
  }}
  for (let ty = 1.6; ty <= 6.8; ty += 1.3) {{
    B('slate', 0.16, 0.085, 3.36, x0, y0 + ty, z0);
  }}
  for (let r = 0; r < {6 + var_id * 2}; r++) {{
    const a = (r / {6 + var_id * 2}) * Math.PI;
    B('slate', 0.15, 0.07, 1.52, x0, y0 + 7.22 + Math.sin(a) * 0.72, z0 + Math.cos(a) * 0.72, a, 0, 0);
  }}
  C({rosette_glow}, 0.24, 0.24, 0.11, x0, y0 + 7.22, z0, 0, 0, 1.5708);
  for (let cz of [-2.25, 2.25]) {{
    C('marble', 0.22, 0.26, 8.2, x0 + dir * 0.42, y0 + 4.25, z0 + cz);
    B('brass', 0.56, 0.28, 0.56, x0 + dir * 0.42, y0 + 8.42, z0 + cz);
    B('marble', 0.6, 0.32, 0.6, x0 + dir * 0.42, y0 + 0.16, z0 + cz);
  }}
}}"""

    if kind == "SPIRAL_STAIR_TOWER":
        twist = -1 if var_id == 1 else 1
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  C('marble', 2.45, 2.55, 0.32, x0, y0 + 0.16, z0);
  C('limestone', 0.36, 0.4, 5.25, x0, y0 + 2.62, z0);
  C('brass', 0.46, 0.46, 0.22, x0, y0 + 5.22, z0);
  for (let st = 0; st < 20; st++) {{
    const a = {twist} * (st / 20) * Math.PI * 2.5;
    const sy = y0 + 0.28 + st * 0.245;
    const mx = x0 + Math.cos(a) * 1.22, mz = z0 + Math.sin(a) * 1.22;
    const ox = x0 + Math.cos(a) * 2.12, oz = z0 + Math.sin(a) * 2.12;
    B('darkOak', 1.75, 0.09, 0.52, mx, sy, mz, 0, -a, 0);
    B('brass', 1.72, 0.03, 0.06, mx, sy + 0.05, mz, 0, -a, 0);
    C('slate', 0.03, 0.035, 0.96, ox, sy + 0.48, oz);
    C('brass', 0.055, 0.055, 0.38, ox, sy + 0.98, oz, 0.24, -a + 1.5708, 0);
  }}
  for (let p = 0; p < 6; p++) {{
    const a = (p / 6) * Math.PI * 2;
    C('limestone', 0.16, 0.18, 5.1, x0 + Math.cos(a) * 2.38, y0 + 2.55, z0 + Math.sin(a) * 2.38);
    B('brass', 0.38, 0.18, 0.38, x0 + Math.cos(a) * 2.38, y0 + 5.12, z0 + Math.sin(a) * 2.38);
  }}
  B('darkOak', 2.4, 0.22, 1.8, x0, y0 + 5.05, z0 + 1.85);
  B('brass', 2.4, 0.07, 0.07, x0, y0 + 6.02, z0 + 2.72);
}}"""

    if kind == "COFFERED_VAULT_CHANDELIER":
        # Instanced torus rings via T() -> zero per-chandelier raw Mesh draw calls!
        candles = 10 + var_id * 2
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  B('darkOak', 9.2, 0.34, 7.8, x0, y0 + 0.42, z0);
  for (let rx of [-4.2, -1.4, 1.4, 4.2]) {{
    B('mahogany', 0.34, 0.48, 7.75, x0 + rx, y0 + 0.12, z0);
  }}
  for (let rz of [-3.6, -1.2, 1.2, 3.6]) {{
    B('mahogany', 9.15, 0.48, 0.34, x0, y0 + 0.12, z0 + rz);
  }}
  for (let cx of [-2.8, 0, 2.8]) for (let cz of [-2.4, 0, 2.4]) {{
    B('limestone', 2.15, 0.08, 1.88, x0 + cx, y0 + 0.24, z0 + cz);
    C('brass', 0.28, 0.32, 0.12, x0 + cx, y0 + 0.17, z0 + cz);
  }}
  C('slate', 0.045, 0.045, 3.85, x0, y0 - 1.75, z0);
  C('brass', 0.28, 0.16, 0.42, x0, y0 - 3.65, z0);
  T('brass', 1.65, 0.065, x0, y0 - 3.68, z0, 1.5708, 0, 0);
  T('brass', 0.95, 0.048, x0, y0 - 3.26, z0, 1.5708, 0, 0);
  for (let k = 0; k < {candles}; k++) {{
    const a = (k / {candles}) * Math.PI * 2;
    const cx = x0 + Math.cos(a) * 1.65, cz = z0 + Math.sin(a) * 1.65;
    C('brass', 0.09, 0.06, 0.08, cx, y0 - 3.6, cz);
    C('parchment', 0.038, 0.038, 0.28, cx, y0 - 3.42, cz);
    C('amberGlow', 0.028, 0.06, 0.15, cx, y0 - 3.22, cz);
    if (k % 3 === 0) B('brass', 0.03, 0.03, 1.62, x0 + Math.cos(a) * 0.82, y0 - 3.48, z0 + Math.sin(a) * 0.82, 0.25, -a, 0);
  }}
  if (S.i % 48 === 7) addPoint(0xffc980, 9.5, 44, x0, y0 - 5.2, z0);
}}"""

    if kind == "ASTRAL_ROTUNDA_DOME":
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  for (let i = 0; i < 12; i++) {{
    const a = (i / 12) * Math.PI * 2, R0 = 11.4, ry = -a + 1.5708;
    const px = x0 + Math.cos(a) * R0, pz = z0 + Math.sin(a) * R0;
    C('marble', 0.42, 0.48, 7.6, px, y0 + 3.8, pz);
    B('brass', 1.08, 0.36, 1.08, px, y0 + 7.68, pz, 0, ry, 0);
    B('marble', 1.16, 0.42, 1.16, px, y0 + 0.21, pz, 0, ry, 0);
    B('limestone', 5.95, 0.65, 0.55, px * 0.96, y0 + 8.05, pz * 0.96, 0, ry, 0);
    B('glass', 5.4, 4.8, 0.09, x0 + Math.cos(a + 0.26) * 11.1, y0 + 4.4, z0 + Math.sin(a + 0.26) * 11.1, 0, -a - 0.26 + 1.5708, 0);
    B('slate', 0.18, 0.22, 11.6, x0 + Math.cos(a) * 5.8, y0 + 11.2, z0 + Math.sin(a) * 5.8, 0.48 * Math.sin(a), -a, 0.48 * Math.cos(a));
  }}
  T('brass', 2.45, 0.16, x0, y0 + 13.85, z0, 1.5708, 0, 0);
  const orrery = new THREE.Group(); orrery.position.set(x0, y0 + 8.8, z0); scene.add(orrery);
  for (let g = 0; g < 3; g++) {{
    const tr = new THREE.Mesh(new THREE.TorusGeometry(2.8 - g * 0.65, 0.055, 10, 28), MATS.brass);
    tr.rotation.set(0.35 * g, 0.5 * g, 0.2); orrery.add(tr); totalInstances++;
  }}
  animRotors.push({{ obj: orrery, speed: 0.32, phase: S.i * 0.4 }});
  addPoint(0xffe8a3, 11.0, 46, x0, y0 + 8.2, z0);
}}"""

    if kind == "CANDOR_ORRERY_TELESCOPE":
        tilt_z = round(0.58 + var_id * 0.24, 2)
        base_yaw = round(var_id * 1.12 - 0.55, 2)
        spd = round(0.18 + var_id * 0.09, 2)
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  C('marble', 1.55, 1.75, 0.36, x0, y0 + 0.18, z0);
  C('limestone', 1.15, 1.28, 0.52, x0, y0 + 0.62, z0);
  C('slate', 0.32, 0.44, 1.45, x0, y0 + 1.58, z0);
  T('brass', 0.82, 0.045, x0, y0 + 2.38, z0, 0.42, {base_yaw}, 0);
  const eq = new THREE.Group(); eq.position.set(x0, y0 + 2.42, z0); scene.add(eq);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.95, 16), MATS.brass);
  tube.rotation.z = {tilt_z}; tube.castShadow = true; eq.add(tube);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.18, 16), MATS.glass);
  lens.rotation.z = {tilt_z}; lens.position.set(-Math.sin({tilt_z}) * 1.45, Math.cos({tilt_z}) * 1.45, 0); eq.add(lens);
  totalInstances += 2;
  animRotors.push({{ obj: eq, speed: {spd}, phase: {base_yaw} + S.i * 0.53 }});
  for (let k = 0; k < 4; k++) {{
    const a = (k / 4) * Math.PI * 2 + {round(var_id * 0.38, 2)};
    const px = x0 + Math.cos(a) * 2.15, pz = z0 + Math.sin(a) * 2.15;
    B('darkOak', 0.78, 0.92, 0.78, px, y0 + 0.46, pz, 0, -a, 0);
    B('glass', 0.68, 0.56, 0.68, px, y0 + 1.2, pz, 0, -a, 0);
    C('brass', 0.18, 0.12, 0.34, px, y0 + 1.08, pz);
    C('amberGlow', 0.09, 0.09, 0.16, px, y0 + 1.3, pz);
  }}
}}"""

    if kind == "APOTHECARY_MAP_CABINET":
        cols_n = 5 + (var_id % 2)
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z, dir = S.s || 1;
  B('darkOak', 3.92, 2.45, 0.86, x0, y0 + 1.22, z0);
  B('marble', 4.06, 0.09, 0.96, x0, y0 + 2.49, z0);
  for (let r = 0; r < 5; r++) {{
    for (let c = 0; c < {cols_n}; c++) {{
      const dx = x0 - 1.52 + c * {round(3.04 / max(1, cols_n - 1), 3)}, dy = y0 + 0.32 + r * 0.42;
      B('mahogany', 0.54, 0.36, 0.06, dx, dy, z0 + dir * 0.44);
      B('brass', 0.14, 0.05, 0.04, dx, dy + 0.06, z0 + dir * 0.48);
      C('brass', 0.022, 0.022, 0.05, dx, dy - 0.05, z0 + dir * 0.48, 1.5708, 0, 0);
    }}
  }}
  for (let sx of [-1.35, 0, 1.35]) {{
    C('brass', 0.24, 0.28, 0.08, x0 + sx, y0 + 2.58, z0);
    C('parchment', 0.065, 0.065, 0.62, x0 + sx - 0.08, y0 + 2.88, z0, 0, 0.2, 0.18);
    C('parchment', 0.065, 0.065, 0.58, x0 + sx + 0.09, y0 + 2.86, z0, 0.15, -0.2, -0.14);
  }}
  B('darkOak', 3.85, 0.18, 0.48, x0, y0 + 3.45, z0 - dir * 0.15);
  for (let j = -1.5; j <= 1.5; j += 0.5) {{
    C('glass', 0.13, 0.13, 0.36, x0 + j, y0 + 3.72, z0 - dir * 0.15);
    C('brass', 0.09, 0.09, 0.06, x0 + j, y0 + 3.93, z0 - dir * 0.15);
  }}
}}"""

    if kind == "CLOISTER_COLONNADE_POOL":
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  B('limestone', 9.2, 0.36, 8.4, x0, y0 - 0.18, z0);
  B('slate', 5.8, 0.42, 6.2, x0, y0 + 0.06, z0);
  const wGeo = new THREE.PlaneGeometry(5.3, 5.7, 14, 14); wGeo.rotateX(-1.5708);
  const wMesh = new THREE.Mesh(wGeo, new THREE.MeshPhysicalMaterial({{ color: 0x0e7490, roughness: 0.08, metalness: 0.18, clearcoat: 0.4 }}));
  wMesh.position.set(x0, y0 + 0.3, z0); scene.add(wMesh); totalInstances++;
  animWaters.push(wGeo);
  for (let side of [-1, 1]) {{
    for (let kz of [-3.2, 0, 3.2]) {{
      const cx = x0 + side * 3.85, cz = z0 + kz;
      B('marble', 0.72, 0.32, 0.72, cx, y0 + 0.16, cz);
      C('marble', 0.24, 0.28, 3.85, cx, y0 + 2.24, cz);
      B('marble', 0.76, 0.28, 0.76, cx, y0 + 4.28, cz);
    }}
    B('limestone', 0.82, 0.52, 8.35, x0 + side * 3.85, y0 + 4.68, z0);
  }}
  for (let i = -3; i <= 3; i++) {{
    const bz = z0 + i * 0.62, by = y0 + 0.36 + Math.cos((i / 3.5) * 1.57) * 0.58;
    B('marble', 1.85, 0.12, 0.56, x0, by, bz);
    B('brass', 0.08, 0.48, 0.52, x0 - 0.86, by + 0.28, bz);
    B('brass', 0.08, 0.48, 0.52, x0 + 0.86, by + 0.28, bz);
  }}
  for (let lx of [-3.1, 3.1]) {{
    B('limestone', 0.52, 0.2, 0.52, x0 + lx, y0 + 0.1, z0 - 3.5);
    C('limestone', 0.14, 0.18, 0.95, x0 + lx, y0 + 0.68, z0 - 3.5);
    B('amberGlow', 0.42, 0.38, 0.42, x0 + lx, y0 + 1.34, z0 - 3.5);
    C('slate', 0.08, 0.48, 0.32, x0 + lx, y0 + 1.68, z0 - 3.5);
  }}
}}"""

    if kind == "MAPLE_COURTYARD_GROVE":
        leaf_pals = [
            "[0xc2410c, 0xd97706, 0xb45309, 0xea580c, 0x9a3412]",
            "[0xeab308, 0xf59e0b, 0xca8a04, 0xfbbf24, 0xa16207]",
            "[0x15803d, 0x0f766e, 0x166534, 0x059669, 0x14532d]",
        ]
        return f"""{{
  const S = window.__S; totalZonesBuilt++;
  const x0 = S.x, y0 = S.y, z0 = S.z;
  const leafPal = {leaf_pals[var_id % 3]};
  B('turf', 8.6, 0.36, 8.2, x0, y0 - 0.18, z0);
  B('limestone', 8.75, 0.28, 0.26, x0, y0 + 0.14, z0 - 4.02);
  B('limestone', 8.75, 0.28, 0.26, x0, y0 + 0.14, z0 + 4.02);
  for (const [tx, tz] of [[-2.3, -2.1], [2.4, 2.0]]) {{
    const rx = x0 + tx, rz = z0 + tz;
    C('bark', 0.22, 0.38, 2.75, rx, y0 + 1.35, rz, 0.05, 0, -0.04);
    for (let b = 0; b < 5; b++) {{
      const ba = (b / 5) * Math.PI * 2 + {round(0.25 + var_id * 0.42, 2)};
      const bx = rx + Math.cos(ba) * 1.05, bz = rz + Math.sin(ba) * 1.05;
      C('bark', 0.09, 0.16, 2.05, (rx + bx) * 0.5, y0 + 3.15, (rz + bz) * 0.5, Math.sin(ba) * 0.56, 0, -Math.cos(ba) * 0.56);
      for (let k = 0; k < 14; k++) {{
        const ka = (k / 14) * Math.PI * 2, kr = 0.38 + (k % 4) * 0.34;
        const lx = bx + Math.cos(ka) * kr, ly = y0 + 3.85 + (k % 3) * 0.36, lz = bz + Math.sin(ka) * kr;
        B('foliage', 0.42, 0.18, 0.42, lx, ly, lz, 0.28 * (k % 3), ka, 0.18, leafPal[(k + b + S.i) % 5]);
      }}
    }}
  }}
  B('darkOak', 1.95, 0.09, 0.56, x0, y0 + 0.48, z0);
  B('slate', 0.12, 0.46, 0.52, x0 - 0.82, y0 + 0.23, z0);
  B('slate', 0.12, 0.46, 0.52, x0 + 0.82, y0 + 0.23, z0);
}}"""

    if kind == "FINAL_A_INSTANCED_MESHES":
        return """{
  const dummy = new THREE.Object3D(), colTmp = new THREE.Color();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
  const torusGeo = new THREE.TorusGeometry(1, 0.045, 10, 24);
  for (const key of Object.keys(BUCKETS)) {
    const bk = BUCKETS[key], arr = bk.list, cnt = arr.length;
    if (!cnt) continue;
    const geo = bk.kind === 'cyl' ? cylGeo : (bk.kind === 'torus' ? torusGeo : boxGeo);
    const mat = MATS[bk.matKey] || MATS.limestone;
    const im = new THREE.InstancedMesh(geo, mat, cnt);
    im.castShadow = bk.kind !== 'torus'; im.receiveShadow = true;
    for (let i = 0; i < cnt; i++) {
      const it = arr[i];
      dummy.position.set(it[3], it[4], it[5]);
      dummy.rotation.set(it[6], it[7], it[8]);
      dummy.scale.set(it[0], it[1], it[2]);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      if (it[9] >= 0) im.setColorAt(i, colTmp.setHex(it[9]));
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im); drawBuckets++;
  }
}"""

    if kind == "FINAL_B_CAMERA_PRESETS":
        return """const P = [
  [0.42, 0.22, 26.0, 0, 3.8, 8.0],
  [0.12, 0.34, 22.0, 0, 8.5, -24.0],
  [-1.18, 0.16, 9.5, -18.5, 2.4, -8.0],
  [0.78, 0.24, 18.0, -14.0, 7.2, 4.0],
  [-0.35, 0.26, 11.5, 0, 2.8, -16.0],
  [0.92, 0.28, 12.5, 24.0, 4.2, -28.0],
  [0.24, 0.22, 21.0, 0, 2.6, 68.0],
  [0.58, 0.48, 78.0, 0, 6.0, 0.0]
];
const CLIPS = [
  { id: 'C01', shot: 'nave_orrery_glide', t0: 0, t1: 10, p0: [-14, 5.2, 34], p1: [-8, 4.4, -18], g0: [0, 2.6, 8], g1: [0, 3.0, -28] },
  { id: 'C02', shot: 'astral_rotunda_sweep', t0: 10, t1: 20, p0: [-18, 9.5, -8], p1: [18, 11.2, -16], g0: [0, 8.8, 0], g1: [0, 9.2, -24] },
  { id: 'C03', shot: 'scholar_alcove_track', t0: 20, t1: 30, p0: [-22, 2.8, -32], p1: [-20, 6.6, 16], g0: [-30, 2.6, -24], g1: [-30, 6.2, 22] },
  { id: 'C04', shot: 'cloister_water_courtyard', t0: 30, t1: 40, p0: [-16, 4.6, 62], p1: [16, 5.4, 96], g0: [0, 1.2, 74], g1: [0, 1.5, 88] },
  { id: 'C05', shot: 'cathedral_aerial_finale', t0: 40, t1: 48, p0: [42, 24, 48], p1: [-36, 22, -42], g0: [0, 6, 0], g1: [0, 5, -12] }
];"""

    if kind == "FINAL_C_INPUT_CONTROLS":
        return """let yaw = P[0][0], pitch = P[0][1], dist = P[0][2], drag = false, lx = 0, ly = 0, showT = 0, playing = true, camMode = 'director', lastMs = performance.now();
const tgt = new THREE.Vector3(P[0][3], P[0][4], P[0][5]), keys = {};
function syncCam() {
  camera.position.set(tgt.x + dist * Math.cos(pitch) * Math.sin(yaw), Math.max(0.7, tgt.y + dist * Math.sin(pitch)), tgt.z + dist * Math.cos(pitch) * Math.cos(yaw));
  camera.lookAt(tgt);
}
for (let i = 0; i < 8; i++) {
  const el = document.getElementById('c' + i);
  if (el) el.onclick = () => { camMode = 'free'; document.getElementById('piCam').value = 'free'; yaw = P[i][0]; pitch = P[i][1]; dist = P[i][2]; tgt.set(P[i][3], P[i][4], P[i][5]); syncCam(); };
}
const setLight = (bg, sc, si, hi, fg) => { scene.background.setHex(bg); scene.fog.color.setHex(bg); scene.fog.density = fg; sun.color.setHex(sc); sun.intensity = si; hemi.intensity = hi; };
document.getElementById('l0').onclick = () => setLight(0x87b5db, 0xfff3d6, 2.8, 1.35, 0.0038);
document.getElementById('l1').onclick = () => setLight(0x2e1726, 0xff9a52, 2.4, 0.92, 0.005);
document.getElementById('l2').onclick = () => setLight(0x09101d, 0x94a3b8, 0.85, 0.62, 0.006);
addEventListener('pointerdown', (e) => { if (!/BUTTON|INPUT|SELECT/.test(e.target.tagName)) { drag = true; camMode = 'free'; document.getElementById('piCam').value = 'free'; lx = e.clientX; ly = e.clientY; } });
addEventListener('pointerup', () => { drag = false; });
addEventListener('pointermove', (e) => { if (!drag) return; yaw -= (e.clientX - lx) * 0.006; pitch = Math.max(0.04, Math.min(1.38, pitch + (e.clientY - ly) * 0.006)); lx = e.clientX; ly = e.clientY; syncCam(); });
addEventListener('wheel', (e) => { camMode = 'free'; dist = Math.max(2.5, Math.min(130, dist + e.deltaY * 0.025)); syncCam(); });
addEventListener('keydown', (e) => { keys[e.code] = true; });
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });"""

    if kind == "FINAL_D_PURE_UPDATE":
        return """const stEl = document.getElementById('st'), clipEl = document.getElementById('clipTag');
const clipAt = (t) => CLIPS.find((c) => t >= c.t0 && t < c.t1) || CLIPS[CLIPS.length - 1];
function updateHudStats(cl) {
  if (stEl) stEl.textContent = '1M+ Tokens | Zones: ' + totalZonesBuilt + ' | 3D Meshes: ' + totalInstances.toLocaleString() + ' | Calls: ' + drawBuckets;
  if (clipEl && cl) clipEl.textContent = cl.id + ' • ' + cl.shot + ' • WASD/Orbit/Scrub';
}
function update(t) {
  const pulse = Math.exp(-(((t / BEAT) % 1 + 1) % 1) * 5.0);
  MATS.amberGlow.emissiveIntensity = 1.45 + pulse * 0.75;
  for (let i = 0; i < animRotors.length; i++) animRotors[i].obj.rotation.y = animRotors[i].phase + t * animRotors[i].speed;
  for (let i = 0; i < animLights.length; i++) animLights[i].intensity = 8.2 + Math.sin(t * 2.8 + i) * 0.85;
  for (let w = 0; w < animWaters.length; w++) {
    const pos = animWaters[w].attributes.position;
    for (let k = 0; k < pos.count; k++) pos.setY(k, Math.sin(pos.getX(k) * 1.3 + t * 2.2) * 0.035 + Math.cos(pos.getZ(k) * 1.4 - t * 1.8) * 0.03);
    pos.needsUpdate = true;
  }
  const cl = clipAt(t);
  if (camMode === 'director') {
    const u = Math.max(0, Math.min(1, (t - cl.t0) / Math.max(0.001, cl.t1 - cl.t0)));
    const s = u * u * (3 - 2 * u);
    camera.position.set(cl.p0[0] + (cl.p1[0] - cl.p0[0]) * s, cl.p0[1] + (cl.p1[1] - cl.p0[1]) * s, cl.p0[2] + (cl.p1[2] - cl.p0[2]) * s);
    camera.lookAt(cl.g0[0] + (cl.g1[0] - cl.g0[0]) * s, cl.g0[1] + (cl.g1[1] - cl.g0[1]) * s, cl.g0[2] + (cl.g1[2] - cl.g0[2]) * s);
  }
  const piT = document.getElementById('piT'); if (piT) piT.textContent = t.toFixed(1) + 's';
  updateHudStats(cl);
}"""

    # FINAL_E_ANIMATE_BOOT
    return """document.getElementById('piPlay').onclick = (e) => { playing = !playing; e.target.textContent = playing ? 'Pause' : 'Play'; };
document.getElementById('piNext').onclick = () => { const c = clipAt(showT); showT = CLIPS[(CLIPS.indexOf(c) + 1) % CLIPS.length].t0 + 0.01; update(showT); };
document.getElementById('piScrub').oninput = (e) => { showT = +e.target.value; update(showT); };
document.getElementById('piCam').onchange = (e) => { camMode = e.target.value; if (camMode === 'free') syncCam(); };
window.__sceneProbe = () => ({ zones: totalZonesBuilt, instances: totalInstances, drawCalls: drawBuckets, waterMeshes: animWaters.length, rotors: animRotors.length, title: document.title });
update(0);
renderer.render(scene, camera);
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.1, ((now || performance.now()) - lastMs) / 1000); lastMs = now || performance.now();
  const spd = (keys.ShiftLeft || keys.ShiftRight) ? 0.42 : 0.16;
  const fx = -Math.sin(yaw) * spd, fz = -Math.cos(yaw) * spd;
  if (keys.KeyW || keys.ArrowUp) { camMode = 'free'; tgt.x += fx; tgt.z += fz; syncCam(); }
  if (keys.KeyS || keys.ArrowDown) { camMode = 'free'; tgt.x -= fx; tgt.z -= fz; syncCam(); }
  if (keys.KeyA || keys.ArrowLeft) { camMode = 'free'; tgt.x += fz; tgt.z -= fx; syncCam(); }
  if (keys.KeyD || keys.ArrowRight) { camMode = 'free'; tgt.x -= fz; tgt.z += fx; syncCam(); }
  if (keys.KeyE) { camMode = 'free'; tgt.y += spd * 0.7; syncCam(); }
  if (keys.KeyQ) { camMode = 'free'; tgt.y = Math.max(0.8, tgt.y - spd * 0.7); syncCam(); }
  if (playing) { showT = (showT + Math.max(0.016, dt)) % SHOW_DUR; const sc = document.getElementById('piScrub'); if (sc) sc.value = showT; }
  update(showT);
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
</script>
</body>
</html>"""


CORE_FINAL_KINDS = [
    "CORE_A_HTML_HUD",
    "CORE_B_SCENE_TEXTURES",
    "CORE_C_MATERIALS",
    "CORE_D_BATCHER",
    "FINAL_A_INSTANCED_MESHES",
    "FINAL_B_CAMERA_PRESETS",
    "FINAL_C_INPUT_CONTROLS",
    "FINAL_D_PURE_UPDATE",
    "FINAL_E_ANIMATE_BOOT",
]

ZONE_KINDS = [
    "NAVE_MOSAIC_FLOOR",
    "MAHOGANY_BOOK_ALCOVE",
    "MEZZANINE_GALLERY",
    "SCHOLAR_READING_DESK",
    "MULLIONED_LANCET_WINDOW",
    "SPIRAL_STAIR_TOWER",
    "COFFERED_VAULT_CHANDELIER",
    "ASTRAL_ROTUNDA_DOME",
    "CANDOR_ORRERY_TELESCOPE",
    "APOTHECARY_MAP_CABINET",
    "CLOISTER_COLONNADE_POOL",
    "MAPLE_COURTYARD_GROVE",
]

MODULE_KINDS = CORE_FINAL_KINDS[:4] + ZONE_KINDS + CORE_FINAL_KINDS[4:]


def make_zone_prompt(kind: str, estate_tag: str, var_id: int | None = None) -> str:
    if var_id is not None and kind in ZONE_KINDS:
        return f"[THREE_1M_ZONE] Estate={estate_tag} | KIND={kind} | VAR={var_id}:"
    return f"[THREE_1M_ZONE] Estate={estate_tag} | Emit Three.js architectural zone module KIND={kind}:"


def build_1m_cathedral_spatial_plan(tok: dict, persona: str) -> tuple[list[dict], int, dict]:
    tok_counts = {}
    for k in CORE_FINAL_KINDS:
        tok_counts[k] = len(tok["encode"](build_module_target(k, persona, 0)))
    for k in ZONE_KINDS:
        for v in range(3):
            tok_counts[f"{k}:v{v}"] = len(tok["encode"](build_module_target(k, persona, v)))

    plan = [
        {"kind": "CORE_A_HTML_HUD", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": 0},
        {"kind": "CORE_B_SCENE_TEXTURES", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": 0},
        {"kind": "CORE_C_MATERIALS", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": 0},
        {"kind": "CORE_D_BATCHER", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": 0},
    ]
    running_toks = sum(tok_counts[k] for k in CORE_FINAL_KINDS)
    idx = 1

    def add_z(kind: str, x: float, y: float, z: float, s: int = 1):
        nonlocal running_toks, idx
        v = (idx * 5 + int(abs(x) + abs(z))) % 3
        plan.append({"kind": kind, "x": round(x, 2), "y": round(y, 2), "z": round(z, 2), "s": s, "i": idx, "v": v})
        running_toks += tok_counts[f"{kind}:v{v}"]
        idx += 1

    for x in (-27.0, -18.0, -9.0, 0.0, 9.0, 18.0, 27.0):
        for z in range(-48, 52, 8):
            add_z("NAVE_MOSAIC_FLOOR", x, 0.0, float(z), 1)

    for wing_x, dir_s in ((-31.5, 1), (31.5, -1), (-15.5, 1), (15.5, -1)):
        for b in range(18):
            add_z("MAHOGANY_BOOK_ALCOVE", wing_x, 0.0, -48.0 + b * 5.6, dir_s)

    for tier_y in (5.2, 10.4):
        for wing_x, dir_s in ((-31.5, 1), (31.5, -1), (-15.5, 1), (15.5, -1)):
            for b in range(18):
                add_z("MEZZANINE_GALLERY", wing_x, tier_y, -48.0 + b * 5.6, dir_s)

    for x in (-23.5, -7.5, 7.5, 23.5):
        for b in range(16):
            add_z("SCHOLAR_READING_DESK", x, 0.0, -44.0 + b * 5.8, 1)

    for tier_y in (0.0, 15.6):
        for wall_x, dir_s in ((-34.2, 1), (34.2, -1)):
            for b in range(16):
                add_z("MULLIONED_LANCET_WINDOW", wall_x, tier_y, -45.0 + b * 6.0, dir_s)

    for sx in (-30.0, -14.0, 14.0, 30.0):
        for sz in (-52.0, -18.0, 18.0, 52.0):
            for ty in (0.0, 5.2):
                add_z("SPIRAL_STAIR_TOWER", sx, ty, sz, 1)

    for x in (-27.0, -18.0, -9.0, 0.0, 9.0, 18.0, 27.0):
        for b in range(11):
            add_z("COFFERED_VAULT_CHANDELIER", x, 24.8, -45.0 + b * 9.0, 1)

    for rx, rz in ((0.0, -24.0), (0.0, 0.0), (0.0, 24.0), (-22.0, 0.0), (22.0, 0.0)):
        add_z("ASTRAL_ROTUNDA_DOME", rx, 16.5, rz, 1)

    for z in range(-42, 46, 7):
        add_z("CANDOR_ORRERY_TELESCOPE", 0.0, 0.0, float(z), 1)
    for x in (-23.5, 23.5):
        for z in (-52.0, -26.0, 0.0, 26.0, 52.0):
            add_z("CANDOR_ORRERY_TELESCOPE", x, 5.2, z, 1)

    for z_wall, dir_s in ((-54.5, 1), (54.5, -1)):
        for ty in (0.0, 5.2):
            for k in range(10):
                add_z("APOTHECARY_MAP_CABINET", -27.0 + k * 6.0, ty, z_wall, dir_s)

    for z in (64.0, 73.0, 82.0, 91.0, 100.0, 109.0):
        for x in (-18.0, 0.0, 18.0):
            add_z("CLOISTER_COLONNADE_POOL", x, 0.0, z, 1)
        for x in (-30.0, -9.0, 9.0, 30.0):
            add_z("MAPLE_COURTYARD_GROVE", x, 0.0, z, 1)

    ext_ring = 0
    while running_toks < 1042000:
        z_ext = -64.0 - (ext_ring // 8) * 8.6
        slot = ext_ring % 8
        if slot in (0, 1):
            add_z("MAHOGANY_BOOK_ALCOVE", -28.0 if slot == 0 else 28.0, 0.0, z_ext, 1 if slot == 0 else -1)
        elif slot in (2, 3):
            add_z("MEZZANINE_GALLERY", -28.0 if slot == 2 else 28.0, 5.2, z_ext, 1 if slot == 2 else -1)
        elif slot == 4:
            add_z("NAVE_MOSAIC_FLOOR", 0.0, 0.0, z_ext, 1)
        elif slot == 5:
            add_z("SCHOLAR_READING_DESK", -9.5 if (ext_ring % 16) < 8 else 9.5, 0.0, z_ext, 1)
        elif slot == 6:
            add_z("COFFERED_VAULT_CHANDELIER", 0.0, 24.8, z_ext, 1)
        else:
            add_z("MAPLE_COURTYARD_GROVE", -38.0 if (ext_ring % 16) < 8 else 38.0, 0.0, z_ext, 1)
        ext_ring += 1

    plan.extend([
        {"kind": "FINAL_A_INSTANCED_MESHES", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": idx},
        {"kind": "FINAL_B_CAMERA_PRESETS", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": idx + 1},
        {"kind": "FINAL_C_INPUT_CONTROLS", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": idx + 2},
        {"kind": "FINAL_D_PURE_UPDATE", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": idx + 3},
        {"kind": "FINAL_E_ANIMATE_BOOT", "x": 0.0, "y": 0.0, "z": 0.0, "s": 1, "i": idx + 4},
    ])
    return plan, running_toks, tok_counts


TRAIN_ESTATE_TAGS = [
    "Meridian_Treatise_Sanctuary",
    "Chancellor_Vellum_Basilica",
    "Astronomer_Oak_Athenaeum",
    "Sovereign_Folio_Conservatory",
    "CandOR_Reference_Citadel",
    "WuTaeB_Archive_Concourse",
]


def build_persona_dataset(persona: str, tok: dict, seed: int) -> dict:
    p_dir = os.path.join(OUT_ROOT, persona)
    os.makedirs(p_dir, exist_ok=True)
    rng = random.Random(seed)
    rows = []
    max_seq = 0
    max_tgt = 0

    sink_ids = tok["encode"](SINK_HEADER)
    assert len(sink_ids) <= 64, f"Sink header {len(sink_ids)} > 64 tokens"

    module_specs = [(k, None) for k in CORE_FINAL_KINDS] + [(k, v) for k in ZONE_KINDS for v in range(3)]

    for kind, var_id in module_specs:
        tgt = build_module_target(kind, persona, var_id or 0)
        assert HELDOUT_TITLE.lower() not in tgt.lower(), "Held-out title leaked into target"
        assert "pyramid u" not in tgt.lower(), "Held-out name leaked into target"
        assert not BANNED_BRAND_RE.search(tgt), f"Brand leak in {kind}"
        assert not BANNED_HUMAN_RE.search(tgt), f"Human stand-in leak in {kind}"
        t_ids = tok["encode"](tgt)
        max_tgt = max(max_tgt, len(t_ids))
        repeats = 3 if kind in CORE_FINAL_KINDS else 1
        for _rep in range(repeats):
            for tag in TRAIN_ESTATE_TAGS:
                zone_p = make_zone_prompt(kind, tag, var_id)
                full_p = SINK_HEADER + zone_p
                full_p_ids = tok["encode"](full_p)
                assert full_p_ids == sink_ids + tok["encode"](zone_p), "Sink seam token merge mismatch!"
                max_seq = max(max_seq, len(full_p_ids) + 1 + len(t_ids) + 1)
                rows.append({"prompt": full_p, "target": tgt, "kind": kind, "var": var_id})

    assert max_seq <= 2032, f"Module sequence {max_seq} exceeds RoPE-native 2048 window!"
    rng.shuffle(rows)
    jsonl_path = os.path.join(p_dir, f"lora_{persona}_1m_env.jsonl")
    with open(jsonl_path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    manifest = [
        {
            "name": f"lora_{persona}_1m_env",
            "train": f"lora_{persona}_1m_env.jsonl",
            "rank": 32,
            "alpha": 64.0,
            "epochs": 14,
            "resize_ctx": 2048,
            "max_target": max_tgt + 32,
            "lr": 0.0028,
            "dropout": 0.0,
            "val_frac": 0.08,
            "loopControl": {
                "resizeContext": 1048576
            },
        }
    ]
    with open(os.path.join(p_dir, "manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)

    plan, est_tokens, tok_counts = build_1m_cathedral_spatial_plan(tok, persona)
    plan_payload = {
        "heldOutTitle": HELDOUT_TITLE,
        "estateTag": "Pyramid_U_Grand_Cathedral_Complex",
        "sinkHeader": SINK_HEADER,
        "sinkTokenCount": len(sink_ids),
        "ropeNativeWindow": 2048,
        "targetMinGeneratedTokens": 1000000,
        "estimatedGeneratedTokens": est_tokens,
        "zoneCount": len(plan),
        "moduleTokenCounts": tok_counts,
        "zones": plan,
    }
    plan_path = os.path.join(p_dir, "heldout_1m_scene_plan.json")
    with open(plan_path, "w", encoding="utf-8") as pf:
        json.dump(plan_payload, pf, indent=2)

    return {
        "persona": persona,
        "trainRows": len(rows),
        "sinkTokens": len(sink_ids),
        "maxModuleSeqTokens": max_seq,
        "maxModuleTargetTokens": max_tgt,
        "planZones": len(plan),
        "estimated1mSceneTokens": est_tokens,
        "planPath": plan_path,
    }


def main():
    tok = load_subword_vocab_fast(VOCAB_PATH)
    k_info = build_persona_dataset("kaizo", tok, seed=2026112861)
    p_info = build_persona_dataset("phillips_pp", tok, seed=2026112862)
    print(json.dumps({
        "heldOutTitle": HELDOUT_TITLE,
        "zeroLeakageVerified": True,
        "ropeNativeVerified": True,
        "kaizo": k_info,
        "phillips_pp": p_info,
    }, indent=2))


if __name__ == "__main__":
    main()
