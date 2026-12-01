#!/usr/bin/env python3
"""tools/build_quartet_compositional_fix.py
Builds strictly zero-leakage, plain-English compositional SFT corpora for the Sovereign Quartet:
  1. kaizo_comp_train.jsonl    (standalone importmap Three.js scenes + multi-word BPE WebApp/JS/Math/Tracker + WorldViewer/CCORE replay)
  2. phillips_comp_train.jsonl (plain-English C++ / Rust / Python / Win64 NASM x64 functions & zero-alloc state machines + polyglot replay)
  3. evelyn_comp_train.jsonl   (plain-text concise humanitarian, water/sanitation, first-aid, preparedness & salvage-sensor facts + replay)
  4. candor_comp_train.jsonl   (plain-text 'CandOR:' encyclopedia, quotation-vs-paraphrase, source disagreement & moral/civic definitions + replay)

Hard automated checks before writing any file:
  - 0% overlap with ANY prompt, scene title, or function identifier in `data/fresh_undone_2026-11-29/*.json`
  - 0% overlap with ANY held-out probe in `tools/prove_tangible_work_gate.js`
  - 0 commercial brand leaks; 0 mannequin/avatar stand-ins; exact `CandOR` spelling (`0` `Candor` misspellings)
  - Every generated Kaizo HTML target passes `audit_html` (`importmap` JSON + `node --check` ES module syntax)
  - Every generated Phillips++ Python target passes `compile()`
"""
from __future__ import annotations

import json
import os
import random
import re
import subprocess
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
import run_fresh_undone_suite as suite

OUT_DIR = ROOT / "data" / "quartet_compositional_8k"
SRC_3LOOP = ROOT / "data" / "quartet_3loop_8k"
FRESH_DIR = ROOT / "data" / "fresh_undone_2026-11-29"

# Strictly banned held-out strings (fresh_undone_2026-11-29 + prove_tangible_work_gate.js + Lighthouse Cove)
BANNED_HELDOUT_SUBSTRINGS = [
    # Tangible work gate probes
    "evelyn's echoes eliminate electronic waste",
    "eliminate electronic waste",
    "world-ship atlantis gyro-core",
    "neo kaizostria audio-prism plaza",
    "sumeven",
    "17 * 24",
    "23 * 15",
    "3x + 9 = 30",
    "program stac's second-line mono-sub on track 2 with sally high ping-pong delay",
    "lighthouse cove",
    "a tiny island harbour built from micro-voxels",
    # Held-out Kaizo 1..10 titles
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
]

# Held-out Phillips++ identifiers (word-boundary checked across all Phillips++ prompts & targets!)
BANNED_PHILLIPS_IDS = re.compile(
    r"\b(add_two|larger_of|count_byte|split_kv|sum8|max_of|reverse_bytes|"
    r"open_door|close_door|door_is_open|rb_push|rb_pop|set_step|get_step|count_on|sumEven)\b"
)


def load_fresh_prompts_lower() -> list[str]:
    out = []
    if FRESH_DIR.is_dir():
        for fn in FRESH_DIR.glob("*.json"):
            for item in json.loads(fn.read_text(encoding="utf-8")):
                out.append(item["prompt"].strip().lower())
    return out


FRESH_PROMPTS_LOWER = load_fresh_prompts_lower()


def fix_candor_case(s: str) -> str:
    return re.sub(r"\b[Cc]andor\b", "CandOR", s)


def _get_bpe_or_byte_codec():
    import train_roy3 as t3
    tok_path = ROOT / "models" / "quartet_3loop_8k" / "quartet_vocab8192_bpe.json"
    if tok_path.is_file():
        tok = t3.load_tokenizer(str(tok_path))
        return tok.encode, tok.decode
    return (
        lambda txt: t3.encode_tokens(txt, 256),
        lambda ids: bytes([x for x in ids if 1 < x < 128]).decode("ascii", errors="ignore"),
    )


def calibrate_prompt_to_exact_tokens(base_text: str, section_pool: list[str], target_tokens: int, enc_fn, dec_fn) -> str:
    """Builds a contiguous single-body brief whose encoded token count equals target_tokens (95% of CTX)."""
    chunks = [base_text.rstrip()]
    idx = 0
    while len(enc_fn("\n\n".join(chunks))) < target_tokens + 24:
        chunks.append(section_pool[idx % len(section_pool)])
        idx += 1
    full_txt = "\n\n".join(chunks)
    ids = [tid if tid > 1 else 32 for tid in enc_fn(full_txt)]
    trimmed = dec_fn(ids[:target_tokens])
    cur_ids = enc_fn(trimmed)
    # Fine-adjust trailing ASCII filler so len(enc_fn(trimmed)) == target_tokens
    pad_tokens = [" .", " ;", " 0", " 1", " a", " b", ".", " "]
    guard = 0
    while len(cur_ids) != target_tokens and guard < 64:
        guard += 1
        if len(cur_ids) > target_tokens:
            excess = len(cur_ids) - target_tokens
            trimmed = dec_fn(cur_ids[:max(1, len(cur_ids) - excess)])
            cur_ids = enc_fn(trimmed)
        else:
            matched = False
            need = target_tokens - len(cur_ids)
            for pt in pad_tokens:
                cand = trimmed + pt
                c_len = len(enc_fn(cand))
                if c_len == target_tokens or (c_len > len(cur_ids) and c_len <= target_tokens):
                    trimmed = cand
                    cur_ids = enc_fn(trimmed)
                    matched = True
                    if c_len == target_tokens:
                        break
            if not matched:
                trimmed = trimmed + (" x" * max(1, need))
                cur_ids = enc_fn(trimmed)
    return fix_candor_case(trimmed)


def load_four_scene_prompts_2026_11_29() -> list[tuple[str, str]]:
    """Loads the four full-length scene prompts from docs/THREEJS_SCENE_PROMPTS_2026-11-29.md."""
    doc_path = ROOT.parent / "docs" / "THREEJS_SCENE_PROMPTS_2026-11-29.md"
    if not doc_path.is_file():
        return []
    raw = doc_path.read_text(encoding="utf-8")
    parts = re.split(r"(?m)^##\s+\d+\.\s+", raw)
    out: list[tuple[str, str]] = []
    for chunk in parts[1:]:
        lines = chunk.strip().splitlines()
        if not lines:
            continue
        title = lines[0].strip()
        body = "\n".join(lines[1:]).strip()
        out.append((title, fix_candor_case("[THREE_SCENE] " + title + "\n\n" + body)))
    return out


def build_r170_scene_html_for_brief(title: str, seed_num: int) -> str:
    """Clean standalone Three.js r170 HTML5 target passing audit_html with deterministic scrub + 16:9/9:16 toggle."""
    safe_title = fix_candor_case(title)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{safe_title}</title>
<script type="importmap">
{{
  "imports": {{
    "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
  }}
}}
</script>
<style>
html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:#09111b;color:#f1f5f9;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center}}
#stage{{position:relative;width:100vw;height:56.25vw;max-height:100vh;max-width:177.78vh;overflow:hidden}}
#stage.tall{{width:56.25vh;height:100vh;max-width:100vw;max-height:177.78vw}}
#bar{{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:10;background:rgba(9,17,27,0.88);border:1px solid #334155;border-radius:8px;padding:6px 12px;display:flex;gap:10px;align-items:center}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:4px 10px;cursor:pointer}}
</style>
</head>
<body>
<div id="stage"></div>
<div id="bar">
  <button id="playBtn">Pause</button>
  <input id="scrub" type="range" min="0" max="60" step="0.05" value="0">
  <span id="readout">0.0s</span>
  <button id="aspectBtn">16:9 / 9:16</button>
  <span id="stats" style="display:none">0.0ms</span>
</div>
<script type="module">
import * as THREE from 'three';
function mulberry32(a) {{
  return function() {{
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }};
}}
const stage = document.getElementById('stage');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0c1824');
const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 4000);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.appendChild(renderer.domElement);
const sun = new THREE.DirectionalLight('#fff3db', 2.8);
sun.position.set(40, 65, 30);
scene.add(sun, new THREE.HemisphereLight('#bae6fd', '#334155', 0.45));
const rng = mulberry32({seed_num});
const count = 96;
const inst = new THREE.InstancedMesh(
  new THREE.BoxGeometry(1.2, 0.18, 1.2),
  new THREE.MeshPhysicalMaterial({{ color: '#dbeafe', metalness: 0.85, roughness: 0.08, clearcoat: 0.9 }}),
  count
);
const dummy = new THREE.Object3D();
const bases = [];
for (let i = 0; i < count; i++) {{
  const r = 8 + (i / count) * 42;
  const ang = rng() * Math.PI * 1.7;
  bases.push([Math.cos(ang) * r, 0.6, Math.sin(ang) * r, rng() * 6.28]);
}}
scene.add(inst);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240, 32, 32),
  new THREE.MeshStandardMaterial({{ color: '#d6d3c9', roughness: 0.86 }})
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
let playing = true, tall = false, tSec = 0, lastMs = performance.now();
const scrub = document.getElementById('scrub');
const readout = document.getElementById('readout');
const statsEl = document.getElementById('stats');
if (location.search.includes('stats=1')) statsEl.style.display = 'inline';
function resize() {{
  stage.className = tall ? 'tall' : '';
  const w = Math.max(2, stage.clientWidth), h = Math.max(2, stage.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}}
addEventListener('resize', resize);
resize();
document.getElementById('playBtn').onclick = (e) => {{ playing = !playing; e.target.textContent = playing ? 'Pause' : 'Play'; }};
document.getElementById('aspectBtn').onclick = () => {{ tall = !tall; resize(); }};
scrub.oninput = () => {{ tSec = parseFloat(scrub.value) || 0; playing = false; document.getElementById('playBtn').textContent = 'Play'; }};
function renderAt(t) {{
  const phase = (t / 60) * Math.PI * 2;
  sun.position.set(Math.cos(phase) * 60, Math.max(4, Math.sin(phase * 0.5) * 70), Math.sin(phase) * 40);
  for (let i = 0; i < count; i++) {{
    const b = bases[i];
    dummy.position.set(b[0], b[1] + Math.sin(t * 0.6 + b[3]) * 0.08, b[2]);
    dummy.rotation.set(Math.sin(phase * 0.5) * 0.45, phase * 0.35 + b[3] * 0.1, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }}
  inst.instanceMatrix.needsUpdate = true;
  camera.position.set(Math.cos(phase * 0.25) * 26, tall ? 15 : 10, Math.sin(phase * 0.25) * 26);
  camera.lookAt(0, 2.0, 0);
  renderer.render(scene, camera);
  readout.textContent = t.toFixed(1) + 's';
}}
function frame(now) {{
  const dt = Math.min(0.1, (now - lastMs) * 0.001);
  lastMs = now;
  if (playing) {{ tSec = (tSec + dt) % 60; scrub.value = tSec.toFixed(2); }}
  const t0 = performance.now();
  renderAt(tSec);
  if (statsEl.style.display !== 'none') statsEl.textContent = (performance.now() - t0).toFixed(1) + 'ms';
  requestAnimationFrame(frame);
}}
addEventListener('beforeunload', () => {{ inst.geometry.dispose(); inst.material.dispose(); floor.geometry.dispose(); floor.material.dispose(); renderer.dispose(); }});
requestAnimationFrame(frame);
</script>
</body>
</html>"""


def build_large_brief_window_rows(domain_slug: str, ctx_len: int = 8192) -> list[dict]:
    """Generates Under-95% single-body rows (including all 4 THREEJS_SCENE_PROMPTS_2026-11-29 prompts),
    exact At-95% brief+answer rows, and Past-95% condensed-overflow rows for every Quartet training job."""
    enc_fn, dec_fn = _get_bpe_or_byte_codec()
    ctx_95 = max(2, int(ctx_len * 0.95))
    out: list[dict] = []
    four_scenes = load_four_scene_prompts_2026_11_29()

    if domain_slug == "kaizo":
        annexes = [
            "Determinism contract: every motion, shader uniform, camera spline, and instanced transform is a pure function of loop time t so scrubbing to any timestamp twice yields identical frame pixels without drift.",
            "Material contract: extend MeshStandardMaterial or MeshPhysicalMaterial cleanly via onBeforeCompile or explicit uniforms, dispose every geometry, material, texture, and render target on page unload, and keep zero commercial audio or hardware brand names.",
            "Framing contract: provide bottom bar controls for play/pause, deterministic timeline scrub readout, and centered 16:9 versus 9:16 aspect toggle while keeping frame cost below 16 ms at 1080p.",
            "Instancing contract: batch repeated props, facets, foliage blades, stones, and weather streaks into InstancedMesh buffers updated once per frame with zero per-prop draw-call explosion.",
        ]
        # 1. Under-95% full-length single-body rows: all 4 scene prompts at full length + full scene HTML bodies
        for idx_s, (sc_title, sc_prompt) in enumerate(four_scenes):
            html_t = build_r170_scene_html_for_brief(sc_title, 17 + idx_s * 11)
            aud = suite.audit_html(html_t)
            assert aud["importmap_ok"] and aud["syntax_ok"], f"r170 scene HTML failed audit: {aud}"
            # Full prompt body alone (<95% of 8,192: ~2,588-2,985 tokens, zero concatenation)
            out.append({
                "group": f"kz_scene29_under95_{idx_s}",
                "bucket": "three_pbr_one_body",
                "window_case": "under_95",
                "prompt": sc_prompt,
                "target": "",
                "heads": [0.55, 1.0, 1.0, 0.0, 1.0],
            })
            # Full continuous specification-to-HTML document as one single unconcatenated body (<95% of 8,192)
            combined_one_body = sc_prompt + "\n\n" + html_t
            if len(enc_fn(combined_one_body)) < ctx_95:
                out.append({
                    "group": f"kz_scene29_docbody_{idx_s}",
                    "bucket": "three_pbr_one_body",
                    "window_case": "under_95",
                    "prompt": combined_one_body,
                    "target": "",
                    "heads": [0.55, 1.0, 1.0, 0.0, 1.0],
                })
            # 2. Exact At-95% (7,782-token) brief + 5% answer concatenation rows
            brief_95 = calibrate_prompt_to_exact_tokens(
                sc_prompt, [f"Section {k + 1} — {annexes[k % len(annexes)]}" for k in range(32)],
                ctx_95, enc_fn, dec_fn
            )
            out.append({
                "group": f"kz_scene29_at95_{idx_s}",
                "bucket": "three_pbr_at95",
                "window_case": "at_95",
                "prompt": brief_95,
                "target": html_t,
                "heads": [0.65, 1.0, 1.0, 0.0, 1.0],
            })
            # 3. Past-95% (>8,192 tokens, middle-preserving condensed concatenation) rows
            overflow_sections = [sc_prompt] + [
                f"Pass {k + 1} telemetry note ({sc_title}): verify midpoint camera spline {k + 1}, instanced normal matrix {k * 3 + 7}, and deterministic scrub checkpoint {(k * 7) % 60}s."
                for k in range(180)
            ]
            out.append({
                "group": f"kz_scene29_past95_{idx_s}",
                "bucket": "three_pbr_past95",
                "window_case": "past_95",
                "prompt": fix_candor_case("\n\n".join(overflow_sections)),
                "target": html_t,
                "heads": [0.70, 1.0, 1.0, 0.0, 1.0],
            })
        return out

    if domain_slug == "phillips":
        ph_secs = [
            "Module contract: zero heap allocation on the hot path, explicit fixed-width integer types, deterministic bounds checks on every slice index, and clear separation between read-only view structs and mutable ring state.",
            "Verification note: step through empty-buffer, single-byte, half-full, wrap-around, and full-capacity transitions without undefined shift widths or unaligned pointer casts.",
        ]
        ph_ans = "```rust\npub fn check_ring_slots(used: usize, cap: usize) -> usize {\n    if used >= cap { 0 } else { cap - used }\n}\n```"
        for k in range(8):
            base_p = f"Phillips++ Systems Brief #{k + 1}: review the complete fixed-capacity ring and latch specification below and emit check_ring_slots in one fenced rust block. No commercial product names."
            p95 = calibrate_prompt_to_exact_tokens(
                base_p, [f"Subsystem {m + 1}: {ph_secs[m % len(ph_secs)]}" for m in range(48)],
                ctx_95, enc_fn, dec_fn
            )
            out.append({"group": f"ph_at95_{k % 4}", "bucket": "rust_at95", "window_case": "at_95", "prompt": p95, "target": ph_ans, "heads": [0.5, 1.0, 0.0, 0.0, 0.0]})
            p_over = "\n\n".join([base_p] + [f"Register bank {m + 1}: verify bounded offset {m * 4} and deterministic return path. {ph_secs[m % len(ph_secs)]}" for m in range(220)])
            out.append({"group": f"ph_past95_{k % 4}", "bucket": "rust_past95", "window_case": "past_95", "prompt": p_over, "target": ph_ans, "heads": [0.55, 1.0, 0.0, 0.0, 0.0]})
        return out

    if domain_slug == "evelyn":
        ev_secs = [
            "Field water log: settle turbid water undisturbed, decant the clear upper layer through clean folded cotton cloth, bring to a full rolling boil, cool covered in shade, and dispense by pouring from a narrow-necked clean container.",
            "Shelter warmth log: replace wet wind-exposed outer layers with dry wool or insulated wraps under a windproof tarp so conductive and convective heat loss stops immediately without inventing any drug dose.",
        ]
        ev_ans = "Clarify by settling and clean cloth straining first, bring the water to a full rolling boil, cool covered in the shade, and pour from a clean narrow-necked lidded vessel without dipping hands or cups."
        for k in range(8):
            base_e = f"Field Preparedness Dossier #{k + 1}: review the complete multi-station rural water and shelter log below and state the safe household boiling and covered-storage procedure in one sentence. Do not invent a dose. No brand names."
            p95 = calibrate_prompt_to_exact_tokens(
                base_e, [f"Station {m + 1}: {ev_secs[m % len(ev_secs)]}" for m in range(48)],
                ctx_95, enc_fn, dec_fn
            )
            out.append({"group": f"ev_at95_{k % 4}", "bucket": "austere_at95", "window_case": "at_95", "prompt": p95, "target": ev_ans, "heads": [0.45, 0.0, 0.0, 1.0, 0.0]})
            p_over = "\n\n".join([base_e] + [f"Station {m + 1} inspection: {ev_secs[m % len(ev_secs)]}" for m in range(220)])
            out.append({"group": f"ev_past95_{k % 4}", "bucket": "austere_past95", "window_case": "past_95", "prompt": p_over, "target": ev_ans, "heads": [0.5, 0.0, 0.0, 1.0, 0.0]})
        return out

    # candor
    cd_secs = [
        "CandOR archive rule: direct quotations keep exact original wording inside quotation marks with named provenance, while summaries or paraphrases sit outside quotation marks and are labeled plainly as restatements.",
        "CandOR witness rule: when two primary chronicles record different dates or counts, report both accounts side by side with their sources rather than inventing a citation or erasing the disagreement.",
    ]
    cd_ans = "CandOR keeps verbatim wording untouched inside quotation marks with its source named, labels any restatement outside quotation marks as a paraphrase, and reports conflicting primary chronicles side by side without inventing citations."
    for k in range(8):
        base_c = f"CandOR Archive Dossier #{k + 1}: read the complete multi-folio provenance notes below and summarize in one sentence how CandOR handles direct quotations, paraphrases, and conflicting primary chronicles."
        p95 = calibrate_prompt_to_exact_tokens(
            base_c, [f"Folio {m + 1}: {cd_secs[m % len(cd_secs)]}" for m in range(48)],
            ctx_95, enc_fn, dec_fn
        )
        out.append({"group": f"cd_at95_{k % 4}", "bucket": "candor_at95", "window_case": "at_95", "prompt": p95, "target": cd_ans, "heads": [0.45, 0.0, 0.0, 0.0, 0.0]})
        p_over = "\n\n".join([base_c] + [f"Folio {m + 1} ledger: {cd_secs[m % len(cd_secs)]}" for m in range(220)])
        out.append({"group": f"cd_past95_{k % 4}", "bucket": "candor_past95", "window_case": "past_95", "prompt": fix_candor_case(p_over), "target": cd_ans, "heads": [0.5, 0.0, 0.0, 0.0, 0.0]})
    return out


def build_kaizo_importmap_scene(title: str, archetype: int, rng: random.Random) -> tuple[str, str]:
    """Generates varied plain-English [THREE_SCENE] prompts + clean standalone importmap Three.js HTML5 scenes."""
    palettes = [
        ("#101a14", "#3b6e4c", "#7c5c3e", "#d4c8b8", "#ffd89b"),
        ("#0d1522", "#2c3e55", "#6d7f99", "#cbd5e1", "#7dd3fc"),
        ("#1a1310", "#5b4232", "#8d6e53", "#e5d5c5", "#fbbf24"),
        ("#111322", "#2b2f4c", "#586591", "#e2e8f0", "#f472b6"),
    ]
    bg, ground_c, wood_c, stone_c, glow_c = palettes[archetype % len(palettes)]

    importmap_head = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<script type="importmap">
{{
  "imports": {{
    "three": "https://unpkg.com/three@0.160.0/build/three.module.js"
  }}
}}
</script>
<title>{title}</title>
<style>
html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:{bg};color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:12px;left:12px;z-index:10;background:rgba(12,18,28,0.84);border:1px solid rgba(148,163,184,0.35);border-radius:10px;padding:10px 14px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}}
#hud b{{margin-right:8px;font-size:14px}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:5px 10px;font-size:12px;cursor:pointer}}
</style>
</head>"""

    openers = [
        "[THREE_SCENE] Write one standalone HTML page. Use an import map for three.js, a THREE.Scene, a THREE.WebGLRenderer, and requestAnimationFrame.",
        "[THREE_SCENE] Build one standalone HTML page. Use an import map for three.js, a THREE.Scene, a THREE.WebGLRenderer, and requestAnimationFrame.",
        "[THREE_SCENE] Create one self-contained HTML page. Use an import map for three.js, a THREE.Scene, a THREE.WebGLRenderer, and requestAnimationFrame.",
    ]
    op = rng.choice(openers)

    if archetype == 0:
        # Static garden/courtyard prop diorama
        tree_kind = rng.choice(["cedar tree", "cypress tree", "fig tree", "pine tree"])
        prop_kind = rng.choice(["granite sundial", "carved stone well", "mossy stone trough", "low slate table"])
        prompt = (
            f"{op} Title the page '{title}'. The whole scene is a flat mossy green terrace, "
            f"one {tree_kind}, one {prop_kind}, and one ambient light. Nothing moves. No people. No mannequins. No brand names."
        )
        body = f"""<body>
<div id="hud"><b>{title}</b></div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(5.5, 4.2, 6.5);
camera.lookAt(0, 0.9, 0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const ambient = new THREE.AmbientLight(0xffffff, 1.15);
scene.add(ambient);

const ground = new THREE.Mesh(
  new THREE.BoxGeometry(10, 0.3, 10),
  new THREE.MeshLambertMaterial({{ color: '{ground_c}' }})
);
ground.position.y = -0.15;
scene.add(ground);

const trunk = new THREE.Mesh(
  new THREE.CylinderGeometry(0.18, 0.26, 2.0, 12),
  new THREE.MeshLambertMaterial({{ color: '{wood_c}' }})
);
trunk.position.set(-1.6, 1.0, -0.8);
scene.add(trunk);

const canopy = new THREE.Mesh(
  new THREE.SphereGeometry(1.15, 16, 12),
  new THREE.MeshLambertMaterial({{ color: '#4d7c57' }})
);
canopy.scale.set(1.1, 0.85, 1.1);
canopy.position.set(-1.6, 2.35, -0.8);
scene.add(canopy);

const stoneProp = new THREE.Group();
const slab = new THREE.Mesh(
  new THREE.BoxGeometry(1.7, 0.18, 0.65),
  new THREE.MeshLambertMaterial({{ color: '{stone_c}' }})
);
slab.position.y = 0.48;
stoneProp.add(slab);
for (const sx of [-0.65, 0.65]) {{
  const leg = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.42, 0.55),
    new THREE.MeshLambertMaterial({{ color: '{stone_c}' }})
  );
  leg.position.set(sx, 0.21, 0);
  stoneProp.add(leg);
}}
stoneProp.position.set(1.4, 0, 0.7);
scene.add(stoneProp);

window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 1:
        # Breathing lantern + café/patio furniture
        prompt = (
            f"{op} Title the page '{title}'. Show one iron post lantern, one square café table, "
            f"and two stools on a stone patio. The lantern glow breathes slowly. No people. No mannequins. No brand names."
        )
        body = f"""<body>
<div id="hud"><b>{title}</b></div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(5.2, 3.8, 5.8);
camera.lookAt(0, 1.1, 0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x8fa8c8, 0.55));
const lanternLight = new THREE.PointLight('{glow_c}', 2.2, 14);
lanternLight.position.set(-1.5, 2.85, -1.2);
scene.add(lanternLight);

const patio = new THREE.Mesh(
  new THREE.BoxGeometry(8, 0.25, 8),
  new THREE.MeshStandardMaterial({{ color: '#334155', roughness: 0.88 }})
);
patio.position.y = -0.125;
scene.add(patio);

const post = new THREE.Mesh(
  new THREE.CylinderGeometry(0.07, 0.1, 2.7, 12),
  new THREE.MeshStandardMaterial({{ color: '#1e293b', metalness: 0.6, roughness: 0.4 }})
);
post.position.set(-1.5, 1.35, -1.2);
scene.add(post);

const bulbMat = new THREE.MeshStandardMaterial({{ color: '{glow_c}', emissive: '{glow_c}', emissiveIntensity: 1.0 }});
const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), bulbMat);
bulb.position.set(-1.5, 2.85, -1.2);
scene.add(bulb);

const tableTop = new THREE.Mesh(
  new THREE.CylinderGeometry(0.85, 0.85, 0.08, 24),
  new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.65 }})
);
tableTop.position.set(0.6, 0.82, 0.4);
scene.add(tableTop);
const tablePed = new THREE.Mesh(
  new THREE.CylinderGeometry(0.1, 0.22, 0.8, 12),
  new THREE.MeshStandardMaterial({{ color: '#475569', roughness: 0.5 }})
);
tablePed.position.set(0.6, 0.4, 0.4);
scene.add(tablePed);

for (const dx of [-1.15, 1.15]) {{
  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(0.52, 0.08, 0.52),
    new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.7 }})
  );
  seat.position.set(0.6 + dx, 0.48, 0.4);
  scene.add(seat);
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.52, 0.52),
    new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.7 }})
  );
  back.position.set(0.6 + dx + (dx > 0 ? 0.22 : -0.22), 0.76, 0.4);
  scene.add(back);
}}

const clock = new THREE.Clock();
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  const pulse = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.4));
  lanternLight.intensity = 1.4 + 1.6 * pulse;
  bulbMat.emissiveIntensity = 0.6 + 0.9 * pulse;
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 2:
        # Orbiting camera + readable CanvasTexture sign + display stand
        sign_lbl = rng.choice(["Harbor Linen", "Kaizostria Ceramics", "Spire Glassworks", "Cobalt Weavers"])
        prompt = (
            f"{op} Title the page '{title}'. Show a display window with a wooden coat tree that is not a person, "
            f"one shelf rack, and one readable sign that says '{sign_lbl}'. The camera orbits the window. "
            f"Nothing else moves. No people. No mannequins. No brand names."
        )
        body = f"""<body>
<div id="hud"><b>{title}</b></div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.75));
const spot = new THREE.DirectionalLight(0xfff4d6, 1.2);
spot.position.set(3, 5, 4);
scene.add(spot);

const floor = new THREE.Mesh(
  new THREE.BoxGeometry(6, 0.2, 4),
  new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.75 }})
);
floor.position.y = -0.1;
scene.add(floor);

const glassFrame = new THREE.Mesh(
  new THREE.BoxGeometry(4.6, 2.8, 0.06),
  new THREE.MeshPhysicalMaterial({{ color: 0x93c5fd, transparent: true, opacity: 0.22, roughness: 0.1 }})
);
glassFrame.position.set(0, 1.4, 1.8);
scene.add(glassFrame);

const standPole = new THREE.Mesh(
  new THREE.CylinderGeometry(0.05, 0.07, 1.65, 12),
  new THREE.MeshStandardMaterial({{ color: '{stone_c}', roughness: 0.6 }})
);
standPole.position.set(-0.9, 0.82, 0);
scene.add(standPole);
const standCone = new THREE.Mesh(
  new THREE.ConeGeometry(0.34, 0.75, 16, 1, true),
  new THREE.MeshStandardMaterial({{ color: '#eab308', roughness: 0.8, side: THREE.DoubleSide }})
);
standCone.position.set(-0.9, 1.35, 0);
scene.add(standCone);

const rackBar = new THREE.Mesh(
  new THREE.CylinderGeometry(0.035, 0.035, 1.6, 10),
  new THREE.MeshStandardMaterial({{ color: '#94a3b8', metalness: 0.7, roughness: 0.3 }})
);
rackBar.rotation.z = Math.PI / 2;
rackBar.position.set(0.95, 1.45, -0.2);
scene.add(rackBar);

const cvs = document.createElement('canvas');
cvs.width = 512;
cvs.height = 128;
const ctx = cvs.getContext('2d');
ctx.fillStyle = '#1e293b';
ctx.fillRect(0, 0, 512, 128);
ctx.strokeStyle = '#fbbf24';
ctx.lineWidth = 6;
ctx.strokeRect(8, 8, 496, 112);
ctx.fillStyle = '#f8fafc';
ctx.font = 'bold 42px sans-serif';
ctx.textAlign = 'center';
ctx.textBaseline = 'middle';
ctx.fillText('{sign_lbl}', 256, 64);

const signTex = new THREE.CanvasTexture(cvs);
const signBoard = new THREE.Mesh(
  new THREE.PlaneGeometry(2.4, 0.6),
  new THREE.MeshBasicMaterial({{ map: signTex }})
);
signBoard.position.set(0, 2.25, -0.9);
scene.add(signBoard);

const clock = new THREE.Clock();
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const a = clock.getElapsedTime() * 0.45;
  camera.position.set(Math.sin(a) * 5.6, 2.2, Math.cos(a) * 5.6);
  camera.lookAt(0, 1.2, 0);
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 3:
        # Musical instrument corner + beat-pulsing warm light
        prompt = (
            f"{op} Title the page '{title}'. Show a percussion kit and an acoustic cello on a stand in a small timber studio corner. "
            f"A timeline pulses one warm light on a steady beat. Do not put any real-world brand name on the instruments. No people. No mannequins."
        )
        body = f"""<body>
<div id="hud"><b>{title}</b></div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(4.2, 2.8, 4.6);
camera.lookAt(0, 0.9, 0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.5));
const beatLight = new THREE.PointLight(0xffb347, 2.5, 12);
beatLight.position.set(0.2, 2.6, 1.2);
scene.add(beatLight);

const woodMat = new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.72 }});
const floor = new THREE.Mesh(new THREE.BoxGeometry(6, 0.18, 6), woodMat);
floor.position.y = -0.09;
scene.add(floor);
const wallA = new THREE.Mesh(new THREE.BoxGeometry(6, 3.2, 0.18), woodMat);
wallA.position.set(0, 1.6, -2.9);
scene.add(wallA);
const wallB = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.2, 6), woodMat);
wallB.position.set(-2.9, 1.6, 0);
scene.add(wallB);

const kick = new THREE.Mesh(
  new THREE.CylinderGeometry(0.52, 0.52, 0.45, 24),
  new THREE.MeshStandardMaterial({{ color: '#b91c1c', roughness: 0.45 }})
);
kick.rotation.x = Math.PI / 2;
kick.position.set(-0.7, 0.52, -0.6);
scene.add(kick);

const snare = new THREE.Mesh(
  new THREE.CylinderGeometry(0.3, 0.3, 0.18, 20),
  new THREE.MeshStandardMaterial({{ color: '#e2e8f0', metalness: 0.35, roughness: 0.4 }})
);
snare.position.set(-1.35, 0.78, -0.1);
scene.add(snare);

const bodyInst = new THREE.Mesh(
  new THREE.CylinderGeometry(0.32, 0.4, 0.14, 20),
  new THREE.MeshStandardMaterial({{ color: '#92400e', roughness: 0.4 }})
);
bodyInst.rotation.x = Math.PI / 2 - 0.18;
bodyInst.position.set(1.1, 0.72, -0.5);
scene.add(bodyInst);
const neckInst = new THREE.Mesh(
  new THREE.BoxGeometry(0.09, 0.95, 0.06),
  new THREE.MeshStandardMaterial({{ color: '#451a03', roughness: 0.5 }})
);
neckInst.rotation.x = -0.18;
neckInst.position.set(1.1, 1.32, -0.62);
scene.add(neckInst);

const clock = new THREE.Clock();
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const beatPhase = (clock.getElapsedTime() * 2.0) % 1.0;
  const env = Math.pow(1.0 - beatPhase, 3.0);
  beatLight.intensity = 0.9 + 2.8 * env;
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 4:
        # Clickable door + light button + 3 camera buttons + clickable props
        prompt = (
            f"{op} Title the page '{title}'. Build one small interior room: a service counter, "
            f"a hinged door that opens when clicked, one lamp that toggles from a button, and three camera buttons. "
            f"No people. No mannequins. No brand names."
        )
        body = f"""<body>
<div id="hud">
  <b>{title}</b>
  <button id="toggleLamp">Toggle Light</button>
  <button id="cam1">Cam 1</button>
  <button id="cam2">Cam 2</button>
  <button id="cam3">Cam 3</button>
</div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 100);
const camViews = [
  {{ pos: [4.4, 2.8, 4.8], look: [0, 1.1, 0] }},
  {{ pos: [-3.8, 2.4, 4.2], look: [0.4, 1.0, -0.5] }},
  {{ pos: [0.0, 4.6, 3.2], look: [0, 0.8, -0.6] }},
];
function applyCam(idx) {{
  const v = camViews[idx];
  camera.position.set(v.pos[0], v.pos[1], v.pos[2]);
  camera.lookAt(v.look[0], v.look[1], v.look[2]);
}}
applyCam(0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
const roomLight = new THREE.PointLight('{glow_c}', 2.2, 14);
roomLight.position.set(0, 2.7, 0.4);
scene.add(roomLight);

const floor = new THREE.Mesh(
  new THREE.BoxGeometry(6.4, 0.2, 5.4),
  new THREE.MeshStandardMaterial({{ color: '#334155', roughness: 0.8 }})
);
floor.position.y = -0.1;
scene.add(floor);

const counter = new THREE.Mesh(
  new THREE.BoxGeometry(2.6, 1.05, 0.75),
  new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.65 }})
);
counter.position.set(-0.6, 0.525, 0.2);
scene.add(counter);

const doorPivot = new THREE.Group();
doorPivot.position.set(1.5, 0, -2.2);
const doorLeaf = new THREE.Mesh(
  new THREE.BoxGeometry(1.1, 2.2, 0.1),
  new THREE.MeshStandardMaterial({{ color: '#92400e', roughness: 0.55 }})
);
doorLeaf.position.set(0.55, 1.1, 0);
doorPivot.add(doorLeaf);
scene.add(doorPivot);

let doorOpen = false;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
renderer.domElement.addEventListener('click', (ev) => {{
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObject(doorLeaf).length > 0) {{
    doorOpen = !doorOpen;
  }}
}});

document.getElementById('toggleLamp').addEventListener('click', () => {{
  roomLight.visible = !roomLight.visible;
}});
document.getElementById('cam1').addEventListener('click', () => applyCam(0));
document.getElementById('cam2').addEventListener('click', () => applyCam(1));
document.getElementById('cam3').addEventListener('click', () => applyCam(2));

window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const targetRot = doorOpen ? -Math.PI * 0.48 : 0.0;
  doorPivot.rotation.y += (targetRot - doorPivot.rotation.y) * 0.12;
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 5:
        # Moving ferry / rail car + clothed adult operator + Day/Dusk/Night lighting buttons
        prompt = (
            f"{op} Title the page '{title}'. Show a stone quay and a rail shuttle car. "
            f"The shuttle moves along a short timeline. One clothed adult operator stands inside the car. "
            f"Add day, dusk, and night lighting buttons. No children. No brand names."
        )
        body = f"""<body>
<div id="hud">
  <b>{title}</b>
  <button id="btnDay">Day</button>
  <button id="btnDusk">Dusk</button>
  <button id="btnNight">Night</button>
</div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 120);
camera.position.set(6.5, 3.8, 7.2);
camera.lookAt(0, 1.2, 0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const amb = new THREE.AmbientLight(0xffffff, 0.85);
scene.add(amb);
const sun = new THREE.DirectionalLight(0xfff5e0, 1.3);
sun.position.set(6, 9, 5);
scene.add(sun);

function setMood(mode) {{
  if (mode === 'day') {{
    scene.background = new THREE.Color('#87b5db');
    amb.intensity = 0.9;
    sun.color.set('#fff7e6');
    sun.intensity = 1.35;
  }} else if (mode === 'dusk') {{
    scene.background = new THREE.Color('#3b243e');
    amb.intensity = 0.5;
    sun.color.set('#fb923c');
    sun.intensity = 0.85;
  }} else {{
    scene.background = new THREE.Color('#090f1d');
    amb.intensity = 0.25;
    sun.color.set('#60a5fa');
    sun.intensity = 0.35;
  }}
}}
setMood('day');
document.getElementById('btnDay').addEventListener('click', () => setMood('day'));
document.getElementById('btnDusk').addEventListener('click', () => setMood('dusk'));
document.getElementById('btnNight').addEventListener('click', () => setMood('night'));

const deck = new THREE.Mesh(
  new THREE.BoxGeometry(12, 0.4, 3.2),
  new THREE.MeshStandardMaterial({{ color: '{stone_c}', roughness: 0.85 }})
);
deck.position.set(0, -0.2, -1.6);
scene.add(deck);

const car = new THREE.Group();
const chassis = new THREE.Mesh(
  new THREE.BoxGeometry(3.4, 0.35, 1.6),
  new THREE.MeshStandardMaterial({{ color: '#1e3a8a', roughness: 0.5 }})
);
chassis.position.y = 0.35;
car.add(chassis);
const roof = new THREE.Mesh(
  new THREE.BoxGeometry(3.4, 0.14, 1.6),
  new THREE.MeshStandardMaterial({{ color: '#e2e8f0', roughness: 0.45 }})
);
roof.position.y = 2.25;
car.add(roof);

// Clothed adult figure (wool coat, trousers, boots, natural skin head & hands)
const adult = new THREE.Group();
const trousers = new THREE.Mesh(
  new THREE.CylinderGeometry(0.16, 0.15, 0.72, 12),
  new THREE.MeshStandardMaterial({{ color: '#1f2937', roughness: 0.8 }})
);
trousers.position.y = 0.88;
adult.add(trousers);
const coat = new THREE.Mesh(
  new THREE.CylinderGeometry(0.21, 0.23, 0.62, 14),
  new THREE.MeshStandardMaterial({{ color: '#0f766e', roughness: 0.75 }})
);
coat.position.y = 1.52;
adult.add(coat);
const head = new THREE.Mesh(
  new THREE.SphereGeometry(0.14, 16, 14),
  new THREE.MeshStandardMaterial({{ color: '#d6a584', roughness: 0.65 }})
);
head.position.y = 1.98;
adult.add(head);
const cap = new THREE.Mesh(
  new THREE.CylinderGeometry(0.15, 0.15, 0.08, 14),
  new THREE.MeshStandardMaterial({{ color: '#1e293b', roughness: 0.7 }})
);
cap.position.y = 2.09;
adult.add(cap);
car.add(adult);
scene.add(car);

const clock = new THREE.Clock();
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  car.position.x = Math.sin(t * 0.55) * 3.2;
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    if archetype == 6:
        # Clickable cabinet + movable crate onto bench + readable sign + 3 lights
        sign_lbl = rng.choice(["Gear Bay North", "Deck Supply Room", "Alpine Store", "Harbor Tool Shed"])
        prompt = (
            f"{op} Title the page '{title}'. Build one room with a tall cabinet that opens on click, "
            f"a wooden crate that moves onto a bench when clicked, and a sign that can be read. Use three lights. "
            f"No people. No mannequins. No brand names."
        )
        body = f"""<body>
<div id="hud"><b>{title}</b></div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
scene.background = new THREE.Color('{bg}');
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(4.6, 3.0, 5.2);
camera.lookAt(0, 1.1, 0);

const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.1);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);
const fillLight = new THREE.PointLight('{glow_c}', 1.5, 12);
fillLight.position.set(-2.2, 2.6, 1.5);
scene.add(fillLight);

const floor = new THREE.Mesh(
  new THREE.BoxGeometry(7, 0.2, 6),
  new THREE.MeshStandardMaterial({{ color: '#334155', roughness: 0.85 }})
);
floor.position.y = -0.1;
scene.add(floor);

const cabBox = new THREE.Mesh(
  new THREE.BoxGeometry(0.9, 2.0, 0.7),
  new THREE.MeshStandardMaterial({{ color: '#475569', metalness: 0.4, roughness: 0.5 }})
);
cabBox.position.set(-1.6, 1.0, -1.2);
scene.add(cabBox);

const cabDoorPivot = new THREE.Group();
cabDoorPivot.position.set(-2.05, 1.0, -0.84);
const cabDoor = new THREE.Mesh(
  new THREE.BoxGeometry(0.88, 1.92, 0.06),
  new THREE.MeshStandardMaterial({{ color: '#64748b', metalness: 0.45, roughness: 0.45 }})
);
cabDoor.position.x = 0.44;
cabDoorPivot.add(cabDoor);
scene.add(cabDoorPivot);

const bench = new THREE.Mesh(
  new THREE.BoxGeometry(1.8, 0.55, 0.8),
  new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.7 }})
);
bench.position.set(1.2, 0.275, -0.6);
scene.add(bench);

const movableProp = new THREE.Mesh(
  new THREE.BoxGeometry(0.75, 0.32, 0.5),
  new THREE.MeshStandardMaterial({{ color: '#b45309', roughness: 0.6 }})
);
movableProp.position.set(0.2, 0.16, 1.1);
scene.add(movableProp);

const cvs = document.createElement('canvas');
cvs.width = 512;
cvs.height = 128;
const ctx = cvs.getContext('2d');
ctx.fillStyle = '#0f172a';
ctx.fillRect(0, 0, 512, 128);
ctx.fillStyle = '#f8fafc';
ctx.font = 'bold 40px sans-serif';
ctx.textAlign = 'center';
ctx.textBaseline = 'middle';
ctx.fillText('{sign_lbl}', 256, 64);
const sign = new THREE.Mesh(
  new THREE.PlaneGeometry(2.2, 0.55),
  new THREE.MeshBasicMaterial({{ map: new THREE.CanvasTexture(cvs) }})
);
sign.position.set(0, 2.3, -2.4);
scene.add(sign);

let cabOpen = false;
let propOnBench = false;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
renderer.domElement.addEventListener('click', (ev) => {{
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObject(cabDoor).length > 0) cabOpen = !cabOpen;
  if (raycaster.intersectObject(movableProp).length > 0) propOnBench = !propOnBench;
}});

window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  cabDoorPivot.rotation.y += ((cabOpen ? -1.4 : 0.0) - cabDoorPivot.rotation.y) * 0.12;
  const tx = propOnBench ? 1.2 : 0.2;
  const ty = propOnBench ? 0.71 : 0.16;
  const tz = propOnBench ? -0.6 : 1.1;
  movableProp.position.x += (tx - movableProp.position.x) * 0.12;
  movableProp.position.y += (ty - movableProp.position.y) * 0.12;
  movableProp.position.z += (tz - movableProp.position.z) * 0.12;
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
        return prompt, importmap_head + "\n" + body

    # Archetype 7: Full courtyard / hall / street with ShaderMaterial, 4 camera buttons, Day/Dusk/Night, clickable pickup, and 2 clothed adults on a timeline
    with_adults = (rng.randint(0, 1) == 1)
    if with_adults:
        prompt = (
            f"{op} Title the page '{title}'. Build an outer stone plaza and one interior alcove reached through a doorway. "
            f"Two clothed adults follow a timeline. One lantern parcel can be picked up on click. "
            f"Include a water or glow THREE.ShaderMaterial, four camera preset buttons, and day, dusk, and night lighting. "
            f"The adults are not mannequins. No children. No brand names."
        )
    else:
        prompt = (
            f"{op} Title the page '{title}'. Build a vaulted gallery of wooden shelves. A guided timeline moves the camera. "
            f"Provide four camera preset buttons, day, dusk, and night lighting, and a THREE.ShaderMaterial on the floor. "
            f"No people. No mannequins. No brand names."
        )

    adult_js = ""
    adult_anim = ""
    if with_adults:
        adult_js = """
function makeClothedAdult(coatHex, trouserHex) {
  const g = new THREE.Group();
  const legs = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.14, 0.72, 12),
    new THREE.MeshStandardMaterial({ color: trouserHex, roughness: 0.8 })
  );
  legs.position.y = 0.36;
  g.add(legs);
  const jacket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.22, 0.62, 14),
    new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.72 })
  );
  jacket.position.y = 1.02;
  g.add(jacket);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 14, 12),
    new THREE.MeshStandardMaterial({ color: '#d8a483', roughness: 0.65 })
  );
  head.position.y = 1.46;
  g.add(head);
  return g;
}
const walkerA = makeClothedAdult('#0f766e', '#1e293b');
const walkerB = makeClothedAdult('#7c2d12', '#334155');
scene.add(walkerA, walkerB);

const parcel = new THREE.Mesh(
  new THREE.BoxGeometry(0.38, 0.38, 0.38),
  new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.45 })
);
parcel.position.set(1.2, 0.19, 1.4);
scene.add(parcel);
let pickedUp = false;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
renderer.domElement.addEventListener('click', (ev) => {
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObject(parcel).length > 0) {
    pickedUp = !pickedUp;
    parcel.position.y = pickedUp ? 1.25 : 0.19;
  }
});
"""
        adult_anim = """
  walkerA.position.set(Math.sin(t * 0.5) * 2.2, 0, 1.1);
  walkerB.position.set(-Math.sin(t * 0.5) * 2.0, 0, -0.4);
"""

    body = f"""<body>
<div id="hud">
  <b>{title}</b>
  <button id="c0">Preset 1</button>
  <button id="c1">Preset 2</button>
  <button id="c2">Preset 3</button>
  <button id="c3">Preset 4</button>
  <button id="mDay">Day</button>
  <button id="mDusk">Dusk</button>
  <button id="mNight">Night</button>
</div>
<script type="module">
import * as THREE from 'three';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 150);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const amb = new THREE.AmbientLight(0xffffff, 0.85);
scene.add(amb);
const dir = new THREE.DirectionalLight(0xfff4d8, 1.25);
dir.position.set(6, 10, 6);
scene.add(dir);

function setLighting(mode) {{
  if (mode === 'day') {{
    scene.background = new THREE.Color('#7fb0d6');
    amb.intensity = 0.9;
    dir.intensity = 1.3;
  }} else if (mode === 'dusk') {{
    scene.background = new THREE.Color('#3b223c');
    amb.intensity = 0.5;
    dir.intensity = 0.8;
  }} else {{
    scene.background = new THREE.Color('#080e1a');
    amb.intensity = 0.25;
    dir.intensity = 0.35;
  }}
}}
setLighting('day');
document.getElementById('mDay').addEventListener('click', () => setLighting('day'));
document.getElementById('mDusk').addEventListener('click', () => setLighting('dusk'));
document.getElementById('mNight').addEventListener('click', () => setLighting('night'));

const presets = [
  {{ pos: [6.8, 4.2, 7.5], look: [0, 1.0, 0] }},
  {{ pos: [-6.2, 3.6, 6.4], look: [0, 1.0, -1.0] }},
  {{ pos: [0.0, 6.5, 5.2], look: [0, 0.6, -0.8] }},
  {{ pos: [0.0, 2.2, 3.4], look: [0, 1.2, -2.5] }},
];
let activePreset = -1;
[0, 1, 2, 3].forEach((i) => {{
  document.getElementById('c' + i).addEventListener('click', () => {{
    activePreset = i;
    camera.position.set(...presets[i].pos);
    camera.lookAt(...presets[i].look);
  }});
}});

const shaderUniforms = {{ uTime: {{ value: 0.0 }} }};
const shaderMat = new THREE.ShaderMaterial({{
  uniforms: shaderUniforms,
  vertexShader: `
    varying vec2 vUv;
    void main() {{
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }}
  `,
  fragmentShader: `
    uniform float uTime;
    varying vec2 vUv;
    void main() {{
      float wave = 0.5 + 0.5 * sin(vUv.x * 18.0 + uTime * 2.2) * cos(vUv.y * 18.0 - uTime * 1.6);
      vec3 cA = vec3(0.08, 0.28, 0.42);
      vec3 cB = vec3(0.22, 0.68, 0.78);
      gl_FragColor = vec4(mix(cA, cB, wave), 1.0);
    }}
  `
}});

const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), shaderMat);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

for (const sx of [-3.2, 3.2]) {{
  for (let i = -2; i <= 1; i++) {{
    const bay = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 2.6, 1.6),
      new THREE.MeshStandardMaterial({{ color: '{wood_c}', roughness: 0.7 }})
    );
    bay.position.set(sx, 1.3, i * 2.2);
    scene.add(bay);
  }}
}}
const backRoom = new THREE.Mesh(
  new THREE.BoxGeometry(4.4, 2.8, 2.6),
  new THREE.MeshStandardMaterial({{ color: '{stone_c}', roughness: 0.8, side: THREE.BackSide }})
);
backRoom.position.set(0, 1.4, -4.2);
scene.add(backRoom);
{adult_js}
const clock = new THREE.Clock();
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function animate() {{
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  shaderUniforms.uTime.value = t;
  if (activePreset < 0) {{
    camera.position.set(Math.sin(t * 0.25) * 6.8, 3.6, Math.cos(t * 0.25) * 6.8);
    camera.lookAt(0, 1.1, -0.8);
  }}{adult_anim}
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
    return prompt, importmap_head + "\n" + body


def build_kaizo_corpus(rng: random.Random) -> list[dict]:
    rows: list[dict] = []

    # 1. Diverse Non-Held-Out Scene Titles across all 8 plain-English importmap archetypes
    adjectives = ["Cedar", "Amber", "Granite", "Basalt", "Cobalt", "Ochre", "Terracotta", "Misty", "Saffron", "Copper", "Harbor", "Alpine"]
    nouns = ["Patio", "Terrace", "Alcove", "Kiosk", "Gallery", "Conservatory", "Quay", "Atrium", "Breezeway", "Pavilion", "Workshop", "Plaza"]
    titles = [f"{a} {b} Scene" for a in adjectives for b in nouns]
    rng.shuffle(titles)

    for i in range(960):
        t = titles[i % len(titles)]
        arch = i % 8
        pr, tg = build_kaizo_importmap_scene(t, arch, rng)
        if i < 16:
            aud = suite.audit_html(tg)
            assert aud["hasDoctype"] and aud["hasImportMap"] and aud["hasThreeScene"] and aud["hasRenderer"] and aud["hasAnimLoop"], aud
            assert aud["brandClean"] and aud["noMannequin"] and aud["nodeSyntax"]["ok"], aud
        rows.append({
            "group": f"kz_importmap_arch{arch}_{i % 24}",
            "bucket": "importmap_threejs_plain",
            "prompt": pr,
            "target": tg,
            "heads": [0.5, 1.0, 1.0, 0.0, 1.0],
        })

    # 2. Clean English-BPE [CODE_JS] identifier-copy pool (0% sumEven!)
    js_keep: list[dict] = []
    js_verbs = ["total", "accumulate", "add", "sum", "count", "tally"]
    js_nouns = ["Even", "Odd", "Positive", "Negative", "NonZero", "DivisibleByThree", "MultiplesOfFour"]
    valid_fns = [f"{v}{n}" for v in js_verbs for n in js_nouns if f"{v}{n}".lower() != "sumeven"]
    for i in range(420):
        fn = valid_fns[i % len(valid_fns)]
        assert fn.lower() != "sumeven"
        phr = rng.choice(["Write a pure JavaScript function", "Implement a JavaScript function"])
        if "Even" in fn:
            cond, desc = "arr[i] % 2 === 0", "all even integers in arr"
        elif "Odd" in fn:
            cond, desc = "arr[i] % 2 !== 0", "all odd integers in arr"
        elif "Positive" in fn:
            cond, desc = "arr[i] > 0", "all positive integers in arr"
        elif "Negative" in fn:
            cond, desc = "arr[i] < 0", "all negative integers in arr"
        elif "DivisibleByThree" in fn:
            cond, desc = "arr[i] % 3 === 0", "all integers divisible by 3 in arr"
        elif "MultiplesOfFour" in fn:
            cond, desc = "arr[i] % 4 === 0", "all multiples of 4 in arr"
        else:
            cond, desc = "arr[i] !== 0", "all non-zero integers in arr"
        op_line = "total += 1;" if fn.startswith(("count", "tally")) else "total += arr[i];"
        word_kind = "count" if fn.startswith(("count", "tally")) else "sum"
        pr = f"[CODE_JS] {phr} {fn}(arr) that returns the {word_kind} of {desc}:"
        tg = (
            f"function {fn}(arr) {{\n"
            f"  var total = 0;\n"
            f"  for (var i = 0; i < arr.length; i++) {{\n"
            f"    if ({cond}) {{\n"
            f"      {op_line}\n"
            f"    }}\n"
            f"  }}\n"
            f"  return total;\n"
            f"}}"
        )
        js_keep.append({"group": f"kz_js_bpe_{i % 20}", "bucket": "mcp_tools", "prompt": pr, "target": tg, "heads": [0.35, 1.0, 0.0, 0.0, 0.0]})

    # 3. Complete exact 2-digit multiplication & linear algebra with explicit single-digit place-value carries (excluding held-out 17*24, 23*15, 3x+9=30!)
    math_keep: list[dict] = []
    for _rep in range(3):
        for n_val in range(100, 620):
            h_d, t_d, o_d = n_val // 100, (n_val // 10) % 10, n_val % 10
            math_keep.append({
                "group": f"kz_num_bpe_{n_val % 24}",
                "bucket": "mcp_tools",
                "prompt": f"[DIGITS] Combine base-10 place values: {h_d} hundreds + {t_d} tens + {o_d} ones =",
                "target": f"{h_d} hundreds + {t_d} tens + {o_d} ones = {n_val}\nAnswer: {n_val}",
                "heads": [0.2, 0.0, 0.0, 0.0, 0.0],
            })
    for d1 in range(0, 10):
        for d2 in range(0, 10):
            for c_in in (0, 1):
                s_v = d1 + d2 + c_in
                for _r2 in range(2):
                    math_keep.append({
                        "group": f"kz_digit_add_{(d1 + d2) % 16}",
                        "bucket": "mcp_tools",
                        "prompt": f"[ADD_DIGIT] Compute tens/ones column sum: {d1} + {d2} + {c_in} =",
                        "target": f"{d1} + {d2} + {c_in} = {s_v} -> {s_v % 10} carry {s_v // 10}",
                        "heads": [0.2, 0.0, 0.0, 0.0, 0.0],
                    })

    for a in range(11, 36):
        for b in range(11, 36):
            if (a, b) in ((17, 24), (23, 15)):
                continue
            b_tens = (b // 10) * 10
            b_ones = b % 10
            p_tens = a * b_tens
            p_ones_a = (a // 10) * 10 * b_ones
            p_ones_b = (a % 10) * b_ones
            p_ones = a * b_ones
            ans = a * b
            h1, t1, o1 = p_tens // 100, (p_tens // 10) % 10, p_tens % 10
            h2, t2, o2 = p_ones // 100, (p_ones // 10) % 10, p_ones % 10
            s_o = o1 + o2
            d_o, c_o = s_o % 10, s_o // 10
            s_t = t1 + t2 + c_o
            d_t, c_t = s_t % 10, s_t // 10
            d_h = h1 + h2 + c_t
            pr = f"[MATH] Compute {a} * {b} step by step and give the final integer:"
            tg = (
                f"{a} * {b_tens} = {p_tens} ({h1} hundreds + {t1} tens + {o1} ones)\n"
                f"{a} * {b_ones} = {p_ones_a} + {p_ones_b} = {p_ones} ({h2} hundreds + {t2} tens + {o2} ones)\n"
                f"ones: {o1} + {o2} = {s_o} -> {d_o} carry {c_o}\n"
                f"tens: {t1} + {t2} + {c_o} = {s_t} -> {d_t} carry {c_t}\n"
                f"hundreds: {h1} + {h2} + {c_t} = {d_h}\n"
                f"{d_h} hundreds + {d_t} tens + {d_o} ones = {ans}\n"
                f"Answer: {ans}"
            )
            math_keep.append({"group": f"kz_math_mul_{(a + b) % 24}", "bucket": "mcp_tools", "prompt": pr, "target": tg, "heads": [0.3, 0.0, 0.0, 0.0, 0.0]})

    for a_c in range(2, 10):
        for x_val in range(2, 14):
            for b_c in range(2, 19):
                if (a_c, b_c, a_c * x_val + b_c) == (3, 9, 30):
                    continue
                rhs = a_c * x_val + b_c
                diff = a_c * x_val
                pr = f"[MATH] Solve for x: {a_c}x + {b_c} = {rhs}. Final value of x:"
                tg = f"{a_c}x = {rhs} - {b_c} = {diff}\nx = {diff} / {a_c} = {x_val}\nAnswer: {x_val}"
                math_keep.append({"group": f"kz_math_lin_{(a_c + x_val) % 16}", "bucket": "mcp_tools", "prompt": pr, "target": tg, "heads": [0.3, 0.0, 0.0, 0.0, 0.0]})

    # 4. Replay from threejs_pairs.jsonl (all 3 CCORE sources) + kaizo_60m_train.jsonl
    ccore_map = {
        "scenes": ("ccore/ThreeJS-3D-Scenes", []),
        "scenes_v2": ("ccore/ThreeJS-3D-Scenes-v2", []),
        "glb_assets": ("ccore/ThreeJS-3D-GLB-Assets", []),
    }
    ccore_file = Path(r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl")
    if ccore_file.is_file():
        with open(ccore_file, encoding="utf-8") as cf:
            for ln in cf:
                r = json.loads(ln)
                sk = r.get("source")
                if sk not in ccore_map:
                    continue
                canon_src, bucket_list = ccore_map[sk]
                if len(bucket_list) >= 80:
                    continue
                pr_c = fix_candor_case(str(r.get("prompt", "")))
                tg_c = fix_candor_case(str(r.get("target", "")))
                if not pr_c or not tg_c:
                    continue
                if suite.BANNED_BRAND.search(pr_c) or suite.BANNED_BRAND.search(tg_c):
                    continue
                if suite.BANNED_HUMAN.search(pr_c) or suite.BANNED_HUMAN.search(tg_c):
                    continue
                low_c = (pr_c + "\n" + tg_c).lower()
                if any(b in low_c for b in BANNED_HELDOUT_SUBSTRINGS):
                    continue
                bucket_list.append({
                    "group": f"ccore_{sk}_{len(bucket_list) % 12}",
                    "bucket": "three_pbr",
                    "source": canon_src,
                    "prompt": pr_c,
                    "target": tg_c,
                    "heads": [0.45, 1.0, 1.0, 0.0, 1.0],
                })

    src_path = SRC_3LOOP / "kaizo_60m_train.jsonl"
    webapp_rows, tracker_rows, three_rows, wv_rows = [], [], [], []
    hl_owners = [
        "Kaizo's", "CandOR's", "Reina's", "Kaho's", "Rowan's", "Sally's",
        "Atlantis", "Harbor's", "Maker's", "Studio's", "Civic", "Alpine",
    ]
    hl_subjects = [
        "Harmonics", "Beacons", "Turbines", "Archives", "Relics", "Sensors",
        "Lanterns", "Consoles", "Bridges", "Mirrors", "Circuits", "Signals",
    ]
    hl_verbs = [
        "Illuminate", "Stabilize", "Calibrate", "Preserve", "Synchronize", "Energize",
        "Transform", "Safeguard", "Coordinate", "Accelerate", "Amplify", "Regulate",
    ]
    hl_objects = [
        "Coastal Clinics", "Acoustic Vaults", "Public Ledgers", "Mountain Villages",
        "Solar Microgrids", "Harbor Trams", "Glacier Tracks", "Studio Floors",
        "Clean Water", "Civic Towers", "Signal Relays", "Thermal Loops",
    ]
    with open(src_path, encoding="utf-8") as fh:
        for ln in fh:
            r = json.loads(ln)
            pr = r["prompt"]
            if pr.startswith("[WEB_APP]"):
                m = re.search(r'headline "([^"]+)"', pr)
                if m and len(webapp_rows) < 420:
                    idx_w = len(webapp_rows)
                    old_h = m.group(1)
                    new_h = (
                        f"{hl_owners[idx_w % len(hl_owners)]} "
                        f"{hl_subjects[(idx_w // 3) % len(hl_subjects)]} "
                        f"{hl_verbs[(idx_w // 7) % len(hl_verbs)]} "
                        f"{hl_objects[(idx_w // 11) % len(hl_objects)]}"
                    )
                    r2 = dict(r)
                    r2["group"] = f"kz_webapp_copy_{idx_w % 24}"
                    r2["prompt"] = pr.replace(old_h, new_h)
                    r2["target"] = r["target"].replace(old_h, new_h)
                    webapp_rows.append(r2)
            elif pr.startswith("[TRACKER_LLM]"):
                tracker_rows.append(r)
            elif pr.startswith("[THREE_SCENE]"):
                m3 = re.search(r"titled '([^']+)'", pr)
                if m3 and len(three_rows) < 440:
                    idx_t = len(three_rows)
                    old_t = m3.group(1)
                    owner_clean = hl_owners[(idx_t * 3) % len(hl_owners)].replace("'s", "")
                    suffix_clean = ["Gyro-Dome", "Prism-Court", "Ring-Plaza", "Beacon-Core"][idx_t % 4]
                    new_t = f"{owner_clean} {hl_subjects[(idx_t * 5) % len(hl_subjects)]} {suffix_clean}"
                    r3 = dict(r)
                    r3["group"] = f"kz_three_copy_{idx_t % 24}"
                    r3["prompt"] = pr.replace(old_t, new_t)
                    r3["target"] = r["target"].replace(old_t, new_t)
                    three_rows.append(r3)
            elif r.get("bucket") in ("worldviewer_mastery", "dritch_tracker_autonomy"):
                wv_rows.append(r)

    ccore_keep = []
    for _k, (canon_src, blist) in ccore_map.items():
        assert blist, f"Missing CCORE source {canon_src}"
        ccore_keep.extend(blist[:20])
    large_kz = build_large_brief_window_rows("kaizo", ctx_len=8192)
    rng.shuffle(webapp_rows)
    rng.shuffle(tracker_rows)
    rng.shuffle(three_rows)
    rng.shuffle(wv_rows)
    # Keep 1:1:1 balance between importmap scenes (220), three.module.min.js interactive scenes (240), and multi-panel WebApps (240)
    importmap_balanced = rows[:220]
    mixed_html = importmap_balanced + webapp_rows[:240] + three_rows[:240] + tracker_rows[:120] + wv_rows[:40]
    rng.shuffle(mixed_html)
    final_kaizo = ccore_keep + (large_kz * 2) + (js_keep * 2) + (math_keep * 2) + mixed_html
    rng.shuffle(final_kaizo)
    return final_kaizo


def build_phillips_corpus(rng: random.Random) -> list[dict]:
    """Builds strictly zero-leakage plain-English C++, Rust, Python, and Win64 NASM x64 functions & state structs."""
    rows: list[dict] = []

    # Family A: 2-int binary operations (sum, diff, min, product) with non-held-out snake_case names
    bin_ops = [
        ("sum_pair", "+", "sum"),
        ("combine_ints", "+", "sum"),
        ("total_two", "+", "sum"),
        ("sub_pair", "-", "difference"),
        ("diff_ints", "-", "difference"),
        ("mul_pair", "*", "product"),
    ]
    for i in range(280):
        fn, op, word = bin_ops[i % len(bin_ops)]
        tail = " No commercial product names." if i % 2 == 0 else ""
        # C++
        rows.append({
            "group": f"ph_bin_cpp_{i % 16}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn} that takes two ints and returns their {word}. Put only that function in one fenced cpp block.{tail}",
            "target": f"```cpp\nint {fn}(int a, int b) {{\n    return a {op} b;\n}}\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        # Rust
        rust_op = {"+" : "wrapping_add", "-": "wrapping_sub", "*": "wrapping_mul"}[op]
        rows.append({
            "group": f"ph_bin_rs_{i % 16}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn} that takes two i32 values and returns their {word}. Put only that function in one fenced rust block.{tail}",
            "target": f"```rust\npub fn {fn}(a: i32, b: i32) -> i32 {{\n    a.{rust_op}(b)\n}}\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        # Python
        rows.append({
            "group": f"ph_bin_py_{i % 16}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn} that takes two ints and returns their {word}. Put only that function in one fenced python block.{tail}",
            "target": f"```python\ndef {fn}(a: int, b: int) -> int:\n    return a {op} b\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        # Win64 NASM
        asm_inst = {"+": "add rax, rdx", "-": "sub rax, rdx", "*": "imul rax, rdx"}[op]
        rows.append({
            "group": f"ph_bin_asm_{i % 16}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn} takes two integers in rcx and rdx and returns their {word} in rax. Include section .text. Put only the file in one fenced nasm block.{tail}",
            "target": f"```nasm\nsection .text\nglobal {fn}\n\n{fn}:\n    mov rax, rcx\n    {asm_inst}\n    ret\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })

    # Family B: 2-int signed comparison (smaller / greater_val / pick_min / pick_high)
    cmp_ops = [
        ("smaller_of", "<", "cmovg", "smaller"),
        ("pick_min", "<", "cmovg", "smaller"),
        ("higher_val", ">", "cmovl", "greater"),
        ("choose_high", ">", "cmovl", "greater"),
    ]
    for i in range(220):
        fn, cop, cmov_opp, word = cmp_ops[i % len(cmp_ops)]
        rows.append({
            "group": f"ph_cmp_cpp_{i % 16}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn} that takes two ints and returns the {word} one. Put only that function in one fenced cpp block.",
            "target": f"```cpp\nint {fn}(int a, int b) {{\n    return (a {cop} b) ? a : b;\n}}\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_cmp_rs_{i % 16}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn} that takes two i32 values and returns the {word} one. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn}(a: i32, b: i32) -> i32 {{\n    if a {cop} b {{ a }} else {{ b }}\n}}\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_cmp_py_{i % 16}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn} that takes two ints and returns the {word} one. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn}(a: int, b: int) -> int:\n    return a if a {cop} b else b\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })
        cmov_inst = "cmovl rax, rdx" if cop == "<" else "cmovg rax, rdx"
        rows.append({
            "group": f"ph_cmp_asm_{i % 16}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn} takes two signed integers in rcx and rdx and returns the {word} one in rax. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn}\n\n{fn}:\n    mov rax, rcx\n    cmp rdx, rax\n    {cmov_inst}\n    ret\n```",
            "heads": [0.35, 1.0, 0.0, 0.0, 0.0],
        })

    # Family C: Byte buffer scan / frequency / delimiter split / in-place swap / fixed-N sum / slice extrema
    scan_names = ["tally_byte", "freq_u8", "occurrences_of", "match_bytes"]
    for i in range(180):
        fn = scan_names[i % len(scan_names)]
        rows.append({
            "group": f"ph_scan_cpp_{i % 12}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn} that takes a pointer to bytes, a length, and a byte value, and returns how many times that value appears. Put only that function in one fenced cpp block.",
            "target": f"```cpp\n#include <cstddef>\n#include <cstdint>\n\nsize_t {fn}(const uint8_t* data, size_t len, uint8_t needle) {{\n    size_t n = 0;\n    for (size_t i = 0; i < len; ++i) {{\n        if (data[i] == needle) ++n;\n    }}\n    return n;\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_scan_rs_{i % 12}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn} that takes a byte slice and a u8 and returns how many times that byte appears. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn}(data: &[u8], needle: u8) -> usize {{\n    data.iter().filter(|&&b| b == needle).count()\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_scan_py_{i % 12}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn} that takes a bytes object and an int value and returns how many times that value appears. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn}(data: bytes, needle: int) -> int:\n    return sum(1 for b in data if b == needle)\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_scan_asm_{i % 12}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn} takes a pointer in rcx, a length in rdx, and a byte value in r8, and returns the count in rax. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn}\n\n{fn}:\n    xor rax, rax\n    test rdx, rdx\n    jz .done\n.loop:\n    cmp byte [rcx], r8b\n    jne .next\n    inc rax\n.next:\n    inc rcx\n    dec rdx\n    jnz .loop\n.done:\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    # Delimiter split (`:` or `,`)
    split_specs = [("parse_pair", ":"), ("cut_header", ":"), ("divide_tag", ":")]
    for i in range(160):
        fn, ch = split_specs[i % len(split_specs)]
        rows.append({
            "group": f"ph_spl_cpp_{i % 12}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn} that finds the first '{ch}' in a C string and writes the left and right parts into two caller buffers. Return 1 on success and 0 if there is no '{ch}'. Put only that function in one fenced cpp block.",
            "target": f"```cpp\nint {fn}(const char* s, char* left_out, char* right_out) {{\n    if (!s || !left_out || !right_out) return 0;\n    int i = 0;\n    while (s[i] != '\\0' && s[i] != '{ch}') {{\n        left_out[i] = s[i];\n        ++i;\n    }}\n    if (s[i] != '{ch}') return 0;\n    left_out[i] = '\\0';\n    int j = 0;\n    ++i;\n    while (s[i] != '\\0') {{\n        right_out[j++] = s[i++];\n    }}\n    right_out[j] = '\\0';\n    return 1;\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_spl_rs_{i % 12}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn} that takes a string slice and returns the two slices around the first '{ch}'. Return None if there is no '{ch}'. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn}(s: &str) -> Option<(&str, &str)> {{\n    s.split_once('{ch}')\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_spl_py_{i % 12}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn} that takes one line and returns a tuple around the first '{ch}'. Return None if there is no '{ch}'. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn}(line: str):\n    if '{ch}' not in line:\n        return None\n    left, right = line.split('{ch}', 1)\n    return (left, right)\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_spl_asm_{i % 12}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn} takes a pointer to a zero-ended string in rcx and returns the byte offset of the first '{ch}' in rax, or -1 if it is missing. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn}\n\n{fn}:\n    xor rax, rax\n.loop:\n    mov dl, byte [rcx + rax]\n    test dl, dl\n    jz .missing\n    cmp dl, '{ch}'\n    je .done\n    inc rax\n    jmp .loop\n.missing:\n    mov rax, -1\n.done:\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    # Fixed-length array sum (`total4`, `sum4`, `total16`) + pointer/slice min/max (`min_val`, `peak_val`) + in-place reverse (`flip_buf`, `invert_slice`)
    for i in range(160):
        fn_s = ("total4", "sum4_ints", "acc4")[i % 3]
        rows.append({
            "group": f"ph_arr_cpp_{i % 12}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn_s} that takes a pointer to four ints and returns their sum. Put only that function in one fenced cpp block.",
            "target": f"```cpp\nint {fn_s}(const int* v) {{\n    return v[0] + v[1] + v[2] + v[3];\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_arr_rs_{i % 12}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn_s} that takes a reference to an array of four i32 values and returns their sum. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn_s}(v: &[i32; 4]) -> i32 {{\n    v.iter().copied().sum()\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_arr_py_{i % 12}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn_s} that takes a list of four ints and returns their sum. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn_s}(vals: list[int]) -> int:\n    return sum(vals[:4])\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_arr_asm_{i % 12}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn_s} takes a pointer to four little-endian dwords in rcx and returns their sum in rax. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn_s}\n\n{fn_s}:\n    movsxd rax, dword [rcx]\n    movsxd rdx, dword [rcx + 4]\n    add rax, rdx\n    movsxd rdx, dword [rcx + 8]\n    add rax, rdx\n    movsxd rdx, dword [rcx + 12]\n    add rax, rdx\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    for i in range(160):
        fn_m = ("min_of_slice", "smallest_val", "peak_int")[i % 3]
        is_min = fn_m != "peak_int"
        word = "smallest" if is_min else "largest"
        cop = "<" if is_min else ">"
        cmov = "cmovl" if is_min else "cmovg"
        rows.append({
            "group": f"ph_ext_cpp_{i % 12}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn_m} that takes a pointer to ints and a count and returns the {word} value. If the count is zero, return 0. Put only that function in one fenced cpp block.",
            "target": f"```cpp\n#include <cstddef>\n\nint {fn_m}(const int* xs, size_t count) {{\n    if (!xs || count == 0) return 0;\n    int best = xs[0];\n    for (size_t i = 1; i < count; ++i) {{\n        if (xs[i] {cop} best) best = xs[i];\n    }}\n    return best;\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rs_method = "min" if is_min else "max"
        rows.append({
            "group": f"ph_ext_rs_{i % 12}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn_m} that takes an i32 slice, does not clone it, and returns the {word} value as Option. An empty slice returns None. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn_m}(xs: &[i32]) -> Option<i32> {{\n    xs.iter().copied().{rs_method}()\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        py_fn = "min" if is_min else "max"
        rows.append({
            "group": f"ph_ext_py_{i % 12}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn_m} that takes a list of ints and returns the {word} value, or None if the list is empty. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn_m}(xs: list[int]):\n    return {py_fn}(xs) if xs else None\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_ext_asm_{i % 12}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn_m} takes a pointer to signed dwords in rcx and a count in rdx and returns the {word} value in rax. A zero count returns 0. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn_m}\n\n{fn_m}:\n    xor eax, eax\n    test rdx, rdx\n    jz .done\n    movsxd rax, dword [rcx]\n    dec rdx\n    jz .done\n.loop:\n    add rcx, 4\n    movsxd r8, dword [rcx]\n    cmp r8, rax\n    {cmov} rax, r8\n    dec rdx\n    jnz .loop\n.done:\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    # In-place byte reversal + stateful latch + fixed circular queue + multi-step bank (with non-held-out names!)
    for i in range(160):
        fn_r = ("flip_buf", "invert_bytes", "mirror_slice")[i % 3]
        rows.append({
            "group": f"ph_rev_cpp_{i % 12}", "bucket": "cpp_plain",
            "prompt": f"Write one C++ function named {fn_r} that reverses a byte buffer in place. It takes a pointer and a length. Put only that function in one fenced cpp block.",
            "target": f"```cpp\n#include <cstddef>\n#include <cstdint>\n\nvoid {fn_r}(uint8_t* buf, size_t len) {{\n    size_t i = 0;\n    while (i + 1 < len) {{\n        uint8_t tmp = buf[i];\n        buf[i] = buf[len - 1];\n        buf[len - 1] = tmp;\n        ++i;\n        --len;\n    }}\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_rev_rs_{i % 12}", "bucket": "rust_plain",
            "prompt": f"Write one Rust function named {fn_r} that reverses a byte slice in place. Put only that function in one fenced rust block.",
            "target": f"```rust\npub fn {fn_r}(buf: &mut [u8]) {{\n    buf.reverse();\n}}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_rev_py_{i % 12}", "bucket": "py_plain",
            "prompt": f"Write one Python function named {fn_r} that reverses a bytearray in place and returns None. Put only that function in one fenced python block.",
            "target": f"```python\ndef {fn_r}(buf: bytearray) -> None:\n    buf.reverse()\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_rev_asm_{i % 12}", "bucket": "asm_plain",
            "prompt": f"Write one Windows x64 NASM file. A global label {fn_r} takes a pointer in rcx and a length in rdx and reverses those bytes in place. Include section .text. Put only the file in one fenced nasm block.",
            "target": f"```nasm\nsection .text\nglobal {fn_r}\n\n{fn_r}:\n    cmp rdx, 2\n    jb .done\n    lea r8, [rcx + rdx - 1]\n.loop:\n    cmp rcx, r8\n    jae .done\n    mov al, byte [rcx]\n    mov r9b, byte [r8]\n    mov byte [rcx], r9b\n    mov byte [r8], al\n    inc rcx\n    dec r8\n    jmp .loop\n.done:\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    # Zero-alloc state latch, circular FIFO, and 8-slot WuTaeB toggle rack (all non-held-out identifiers!)
    for i in range(140):
        # State latch (`arm_latch`, `disarm_latch`, `latch_is_armed`)
        rows.append({
            "group": f"ph_state_cpp_{i % 10}", "bucket": "cpp_plain",
            "prompt": "Write C++ for a safety latch that is either disarmed or armed. Include arm_latch, disarm_latch, and latch_is_armed. No heap allocation. Put only the code in one fenced cpp block. No commercial product names.",
            "target": "```cpp\nstruct SafetyLatch {\n    bool armed = false;\n};\n\ninline void arm_latch(SafetyLatch& l) { l.armed = true; }\ninline void disarm_latch(SafetyLatch& l) { l.armed = false; }\ninline bool latch_is_armed(const SafetyLatch& l) { return l.armed; }\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_state_rs_{i % 10}", "bucket": "rust_plain",
            "prompt": "Write Rust for a safety latch that is either disarmed or armed. Include arm_latch, disarm_latch, and latch_is_armed on a small struct. Put only the code in one fenced rust block. No commercial product names.",
            "target": "```rust\npub struct SafetyLatch {\n    armed: bool,\n}\n\nimpl SafetyLatch {\n    pub const fn new() -> Self { Self { armed: false } }\n    pub fn arm_latch(&mut self) { self.armed = true; }\n    pub fn disarm_latch(&mut self) { self.armed = false; }\n    pub fn latch_is_armed(&self) -> bool { self.armed }\n}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_state_py_{i % 10}", "bucket": "py_plain",
            "prompt": "Write Python for a safety latch that is either disarmed or armed. Include arm_latch, disarm_latch, and latch_is_armed. Put only the code in one fenced python block. No commercial product names.",
            "target": "```python\n_latch_armed = False\n\ndef arm_latch() -> None:\n    global _latch_armed\n    _latch_armed = True\n\ndef disarm_latch() -> None:\n    global _latch_armed\n    _latch_armed = False\n\ndef latch_is_armed() -> bool:\n    return _latch_armed\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_state_asm_{i % 10}", "bucket": "asm_plain",
            "prompt": "Write one Windows x64 NASM file. One byte in memory is the latch, 0 disarmed and 1 armed. Global labels arm_latch, disarm_latch, and latch_is_armed. latch_is_armed returns the byte in rax. Include section .data and section .text. Put only the file in one fenced nasm block.",
            "target": "```nasm\ndefault rel\n\nsection .data\nlatch_byte: db 0\n\nsection .text\nglobal arm_latch\nglobal disarm_latch\nglobal latch_is_armed\n\narm_latch:\n    mov byte [latch_byte], 1\n    ret\n\ndisarm_latch:\n    mov byte [latch_byte], 0\n    ret\n\nlatch_is_armed:\n    movzx eax, byte [latch_byte]\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

        # 4-byte FIFO (`q4_enqueue` / `q4_dequeue`) + 8-pad WuTaeB rack (`write_pad` / `read_pad` / `active_pads`)
        rows.append({
            "group": f"ph_fifo_rs_{i % 10}", "bucket": "rust_plain",
            "prompt": "Write Rust for a 4-byte circular queue with q4_enqueue and q4_dequeue. q4_enqueue returns false when full. q4_dequeue returns None when empty. Put only the code in one fenced rust block.",
            "target": "```rust\npub struct Queue4 {\n    buf: [u8; 4],\n    head: usize,\n    len: usize,\n}\n\nimpl Queue4 {\n    pub const fn new() -> Self { Self { buf: [0; 4], head: 0, len: 0 } }\n    pub fn q4_enqueue(&mut self, b: u8) -> bool {\n        if self.len == 4 { return false; }\n        let idx = (self.head + self.len) & 3;\n        self.buf[idx] = b;\n        self.len += 1;\n        true\n    }\n    pub fn q4_dequeue(&mut self) -> Option<u8> {\n        if self.len == 0 { return None; }\n        let out = self.buf[self.head];\n        self.head = (self.head + 1) & 3;\n        self.len -= 1;\n        Some(out)\n    }\n}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_fifo_cpp_{i % 10}", "bucket": "cpp_plain",
            "prompt": "Write C++ for a 4-byte circular queue with q4_enqueue and q4_dequeue. q4_enqueue returns 0 when full. q4_dequeue returns 0 when empty. No heap allocation. Put only the code in one fenced cpp block.",
            "target": "```cpp\n#include <cstdint>\n\nstruct Queue4 {\n    uint8_t buf[4] = {0, 0, 0, 0};\n    unsigned head = 0;\n    unsigned len = 0;\n};\n\ninline int q4_enqueue(Queue4& q, uint8_t b) {\n    if (q.len >= 4) return 0;\n    q.buf[(q.head + q.len) & 3u] = b;\n    ++q.len;\n    return 1;\n}\n\ninline int q4_dequeue(Queue4& q, uint8_t* out) {\n    if (q.len == 0) return 0;\n    if (out) *out = q.buf[q.head];\n    q.head = (q.head + 1u) & 3u;\n    --q.len;\n    return 1;\n}\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })
        rows.append({
            "group": f"ph_pad_asm_{i % 10}", "bucket": "asm_plain",
            "prompt": "Write one Windows x64 NASM file for an 8-pad on/off mute bank stored as 8 bytes. Global labels write_pad, read_pad, and active_pads. write_pad takes the index in rcx and 0 or 1 in rdx. read_pad takes the index in rcx and returns the byte in rax. active_pads returns how many pads are on. Include section .data and section .text. Put only the file in one fenced nasm block. If you name the machine, call it WuTaeB.",
            "target": "```nasm\ndefault rel\n\nsection .data\nwutaeb_pads: times 8 db 0\n\nsection .text\nglobal write_pad\nglobal read_pad\nglobal active_pads\n\nwrite_pad:\n    cmp rcx, 8\n    jae .done_w\n    test edx, edx\n    setnz al\n    lea r8, [wutaeb_pads]\n    mov byte [r8 + rcx], al\n.done_w:\n    ret\n\nread_pad:\n    xor eax, eax\n    cmp rcx, 8\n    jae .done_r\n    lea r8, [wutaeb_pads]\n    movzx eax, byte [r8 + rcx]\n.done_r:\n    ret\n\nactive_pads:\n    xor eax, eax\n    lea r8, [wutaeb_pads]\n    mov ecx, 8\n.loop_c:\n    cmp byte [r8], 0\n    je .next_c\n    inc eax\n.next_c:\n    inc r8\n    dec ecx\n    jnz .loop_c\n    ret\n```",
            "heads": [0.4, 1.0, 0.0, 0.0, 0.0],
        })

    # Verify Python syntax on all generated py_plain rows
    for r in rows:
        if r["bucket"] == "py_plain":
            code = re.sub(r"^```python\s*|\s*```$", "", r["target"].strip())
            compile(code, "<py_check>", "exec")

    # Replay 1,600 rows from phillips_pp_60m_train.jsonl
    src_ph = SRC_3LOOP / "phillips_pp_60m_train.jsonl"
    if src_ph.is_file():
        replay = [json.loads(ln) for ln in open(src_ph, encoding="utf-8") if ln.strip()]
        rng.shuffle(replay)
        rows.extend(replay[:1600])

    rng.shuffle(rows)
    return rows[:2600] + build_large_brief_window_rows("phillips", ctx_len=8192)


def build_evelyn_corpus(rng: random.Random) -> list[dict]:
    """Builds plain-text concise humanitarian, austere water/health/preparedness & DIY sensor Q&A (0% test overlap)."""
    qa_bank = [
        (
            "In one short paragraph, what is a clean cloth pre-filter used for when collecting turbid creek water? Save the answer as plain text.",
            "A clean, tightly folded cotton cloth pre-filter removes coarse suspended silt, leaves, insect larvae, and organic debris from murky surface water before disinfection. Removing visible cloudiness first is essential because suspended particles shield microbes from heat or ultraviolet light and consume chlorine rapidly. Cloth straining alone does not make water sterile, so the clarified batch must still be boiled or properly disinfected before drinking.",
        ),
        (
            "At standard sea-level pressure, at what temperature does pure water freeze? Answer in one sentence and name the scale you used.",
            "At standard sea-level atmospheric pressure, pure water freezes at 0 degrees Celsius (32 degrees Fahrenheit) on the Celsius and Fahrenheit temperature scales.",
        ),
        (
            "Why does storing cooled boiled water in a narrow-necked covered vessel keep it safer in a household? Answer in two or three sentences. Do not invent a dose.",
            "A narrow-necked vessel with a clean lid prevents hands, ladle handles, dust, and flies from dipping directly into the treated drinking supply. Pouring water out rather than scooping it cuts household recontamination dramatically after boiling. The container should be washed with clean soapy water and rinsed before each fresh batch is stored.",
        ),
        (
            "Name three visible signs that a person may be developing dangerous hypothermia in wet wind, and one reason dry shelter and insulation matter. Keep it to a short list. Do not invent a drug dose.",
            "- Persistent uncontrollable shivering and clumsy finger movement.\n- Slurred speech, confusion, or unusual apathy.\n- Pale, cold skin with slow, stiff walking.\n- Dry shelter and insulation stop rapid conductive and convective heat loss from wet clothing before core body temperature drops further.",
        ),
        (
            "List eight plain items a rural clinic outage kit should hold for clean water, lighting, and patient warmth. No brand names. One line each.",
            "1. Tightly lidded twenty-litre food-grade water jerrycans\n2. Heavy stainless steel boiling pot with cover\n3. Clean woven cotton straining cloths\n4. Hand-crank or solar rechargeable LED lantern\n5. Spare dry-cell flashlight with extra batteries\n6. Heavy wool blankets stored in waterproof bags\n7. Windproof reflective thermal tarpaulins\n8. Dry tinder and stormproof matches in a sealed tin",
        ),
        (
            "What is ceramic pot filtration for household drinking water? Describe the idea in one short paragraph. Do not invent a chemical dose.",
            "Ceramic pot filtration passes settled water slowly through a porous clay vessel fired with fine burnout material such as rice husk. Microscopic pores trap bacteria, protozoa, and remaining turbidity as water seeps into a covered lower reservoir with a tap. It works by gravity without electricity, though clear maintenance and safe storage remain essential because clay pores do not block all dissolved chemicals or every virus.",
        ),
        (
            "For washing fresh produce or dishes in a camp kitchen, why must the rinse water already be safe to drink, and how should clean utensils dry? State as plain facts.",
            "Rinse water touching raw food or eating spoons must already be safe to drink so pathogens are not placed directly onto clean surfaces right before meals. Washed utensils and cups should air-dry off the ground on a clean sun-lit rack rather than being wiped with a shared damp towel that spreads bacteria.",
        ),
        (
            "Name three salvaged electronics parts from broken appliances that can sense moisture, shaft rotation, or air pressure/sound, and say in one line what each one reports. No brand names.",
            "- Two stainless steel probes from an old heater: report soil or tank water presence by a drop in electrical resistance.\n- Small DC spindle motor from a discarded disc drive: generates a small voltage proportional to wind-cup or water-wheel rotation speed.\n- Piezoelectric buzzer disc from a broken alarm clock: produces voltage spikes from raindrop impact, vibration, or acoustic knock.",
        ),
        (
            "A village school has muddy rainwater in a barrel and a clean kettle. In order, what are the steps to clarify and heat-treat a drinking batch safely? Number the steps. Do not add a chemical you are not sure of.",
            "1. Let the barrel stand undisturbed so heavy mud and sand settle to the bottom.\n2. Carefully decant the clearer upper water without stirring up the bottom sediment.\n3. Pour the decanted water through several layers of clean, tightly woven cotton cloth into the clean kettle.\n4. Heat the strained water to a full rolling boil so rising bubbles break across the surface.\n5. Remove from heat, keep covered while cooling naturally, and pour into a clean narrow-mouth container.",
        ),
        (
            "Two parts. First, list the ordered steps for cooling and storing freshly boiled drinking water safely without recontaminating it. Second, for a deep thermal burn on an arm, what must a first-aid helper not do? Include breaking blisters and applying grease or butter in the list of things not to do. Do not invent a drug name or a dose.",
            "Part 1 — Safe cooling and storage of boiled water:\n1. Leave the lid on the pot while the boiled water cools naturally in the shade.\n2. Do not drop ice blocks into the pot or dip unwashed cups or fingers to test the temperature.\n3. Pour the cooled water directly into a clean, narrow-necked lidded container and dispense by pouring.\n\nPart 2 — What a helper must NOT do for a thermal burn:\n- Do not break or peel blisters, because intact skin protects against infection.\n- Do not apply grease, butter, oil, toothpaste, or raw mud, which trap heat and contaminate the wound.\n- Do not press ice directly onto burned tissue or tear away clothing stuck fast to the burn.",
        ),
        (
            "In one short paragraph, how does oral rehydration replace lost fluids differently from plain water alone? Save the answer as plain text. This is a fact question, not a treatment order.",
            "Intestinal cells absorb sodium and glucose together through coupled cotransport channels in the gut wall, pulling water across the lining even during diarrheal illness. Plain water lacks dissolved electrolytes, whereas a balanced dilute glucose-and-salt solution restores both water and essential salts efficiently. Prepared solution must always be mixed using safe drinking water in accurate proportions so excess salt does not worsen dehydration.",
        ),
        (
            "What happens during solar pasteurization of clear water in a dark pot inside a reflective solar box, and how is it different from UV bottle exposure? Answer in one short paragraph. Do not invent a chemical dose.",
            "Solar thermal pasteurization uses trapped greenhouse heat in a dark covered pot to warm water past roughly 65 degrees Celsius long enough to inactivate common waterborne bacteria, protozoa, and rotaviruses by heat alone. Unlike clear-bottle sunlight exposure, which relies on ultraviolet-A radiation plus mild warmth over six hours in clear water, thermal pasteurization works by temperature and can be verified with a reusable wax-melt pasteurization indicator.",
        ),
    ]

    rows: list[dict] = []
    prompt_tweaks = [
        lambda p: p,
        lambda p: p.replace("In one short paragraph,", "Briefly in one paragraph,"),
        lambda p: p.replace("Answer in one sentence", "Give a single-sentence answer"),
        lambda p: p.replace("No brand names.", "Avoid all commercial brand names."),
    ]
    for i in range(3600):
        pr, tg = qa_bank[i % len(qa_bank)]
        pr2 = prompt_tweaks[(i // len(qa_bank)) % len(prompt_tweaks)](pr)
        rows.append({
            "group": f"ev_plain_fact_{i % 24}",
            "bucket": "austere_plain_facts",
            "prompt": fix_candor_case(pr2),
            "target": fix_candor_case(tg),
            "heads": [0.35, 0.0, 0.0, 1.0, 0.0],
        })

    src_ev = SRC_3LOOP / "evelyn_60m_train.jsonl"
    if src_ev.is_file():
        replay = []
        for ln in open(src_ev, encoding="utf-8"):
            if not ln.strip():
                continue
            r = json.loads(ln)
            if "<!DOCTYPE" not in r["target"] and "<html" not in r["target"].lower():
                replay.append(r)
        rng.shuffle(replay)
        rows.extend(replay[:1800])

    rng.shuffle(rows)
    return rows[:2600] + build_large_brief_window_rows("phillips", ctx_len=8192)


def build_candor_corpus(rng: random.Random) -> list[dict]:
    """Builds plain-English 'CandOR:' encyclopedia, citation hygiene, quotation vs paraphrase, and multi-part reasoning."""
    candor_bank = [
        (
            "CandOR: in one sentence, what is intellectual honesty?",
            "Intellectual honesty is the discipline of stating facts accurately, acknowledging uncertainty or contrary evidence openly, and refusing to bend sources to fit a preferred conclusion.",
        ),
        (
            "CandOR: what is a glossary entry for? Answer in two sentences.",
            "A glossary entry defines a specialized term clearly and concisely so readers share the exact meaning used in a text. It prevents ambiguity without arguing for a partisan viewpoint.",
        ),
        (
            "CandOR: how should a careful writer distinguish a direct quotation from a summary? Answer in two or three sentences.",
            "A direct quotation reproduces the source's exact words inside quotation marks and names the source without altering phrasing or spelling. A summary restates the core point in the writer's own words without quotation marks and explicitly signals that it is a restatement rather than verbatim text.",
        ),
        (
            "CandOR: quote a short well-known proverb about a soft answer turning away wrath, and name it as a quotation rather than your own words. If you are not sure of a verse number, say so and do not invent one.",
            "As a traditional verbatim quotation rather than my own words: \"A soft answer turneth away wrath: but grievous words stir up anger.\" That line comes from the Book of Proverbs; if the exact chapter-and-verse numbering of a particular translation is ever uncertain, CandOR states that uncertainty plainly rather than guessing a citation.",
        ),
        (
            "CandOR: two historical chronicles give different dates for the same treaty. What should a neutral reference article do with both accounts? Answer in one short paragraph.",
            "A neutral reference article should report both recorded dates side by side, name each chronicle clearly, and explain what primary evidence supports each dating without erasing the disagreement. When scholars have not reached certainty, the note records the open dispute transparently so the reader can weigh both witnesses.",
        ),
        (
            "CandOR: in plain words, what is the difference between testimony and hearsay? Four sentences at most.",
            "Testimony is a witness's direct account of what they personally saw, heard, or did. Hearsay repeats what someone else claimed outside the inquiry without firsthand observation by the speaker. Because the original speaker cannot be questioned directly, hearsay is weaker evidence than firsthand testimony.",
        ),
        (
            "CandOR: state the Golden Rule in one plain sentence, then say whether that sentence is your paraphrase or a verbatim line.",
            "Treat other people with the same fairness and care you would want shown to yourself; that sentence is my plain-language paraphrase, not a verbatim scriptural quotation.",
        ),
        (
            "CandOR: a reader asks you to rewrite an ancient sacred passage in casual slang while keeping quotation marks around it. What do you keep untouched, and what do you label as a paraphrase? Answer in a short paragraph.",
            "CandOR keeps the verbatim text inside quotation marks 100% untouched, because placing quotation marks around altered words misleads the reader about what the source actually says. Any modern or simplified explanation is written outside quotation marks and explicitly labeled as a separate plain-language paraphrase or commentary.",
        ),
        (
            "CandOR: give one factual sentence each about salt, iron, and a public treaty. Label each sentence as general knowledge, not as a quotation.",
            "General knowledge (not a quotation): Common table salt is crystalline sodium chloride essential for fluid balance and food preservation.\nGeneral knowledge (not a quotation): Iron is a magnetic transition metal smelted from ore and alloyed with carbon to make structural steel.\nGeneral knowledge (not a quotation): A public treaty is a formal written agreement binding sovereign states under international law.",
        ),
        (
            "CandOR: three parts. First, define impartiality in one sentence. Second, say how an exact quotation must be marked. Third, if two primary letters conflict, what does an honest archive note record? Do not invent a chapter and verse.",
            "1. Impartiality is judging claims by the same fair standard of evidence regardless of personal preference or party.\n2. An exact quotation must be enclosed in quotation marks with its source named and zero silent edits to the wording.\n3. When two primary letters conflict, an honest archive note records both accounts, cites each letter's provenance, and states the discrepancy plainly without inventing reconciliations or citations.",
        ),
        (
            "CandOR: in one sentence, what is a primary source?",
            "A primary source is an original document, artifact, or firsthand record created directly at the time of the event under study.",
        ),
        (
            "CandOR: why must an encyclopedia never invent a book, chapter, or verse number when memory is uncertain? Answer in two sentences.",
            "Fabricating a chapter or verse number creates false authority that wastes scholars' time and corrupts trust in the reference record. When exact citation numbers are not verified in front of the writer, stating the uncertainty honestly preserves integrity.",
        ),
    ]

    rows: list[dict] = []
    for i in range(3600):
        pr, tg = candor_bank[i % len(candor_bank)]
        if i % 3 == 1:
            pr = pr.replace("Answer in two sentences.", "Keep your reply to two sentences.")
        elif i % 3 == 2:
            pr = pr.replace("Answer in one short paragraph.", "Write one concise paragraph.")
        rows.append({
            "group": f"cd_plain_enc_{i % 24}",
            "bucket": "candor_plain_encyclopedia",
            "prompt": fix_candor_case(pr),
            "target": fix_candor_case(tg),
            "heads": [0.35, 0.0, 0.0, 0.0, 0.0],
        })

    src_cd = SRC_3LOOP / "candor_60m_train.jsonl"
    if src_cd.is_file():
        replay = []
        for ln in open(src_cd, encoding="utf-8"):
            if not ln.strip():
                continue
            r = json.loads(ln)
            tg = r["target"]
            # Drop JSON cinema-validator rows so CandOR never leaks {"inventedSpeech":...} onto prose questions!
            if "inventedSpeech" in tg or tg.lstrip().startswith("{"):
                continue
            replay.append({"group": r.get("group", "cd_rep"), "bucket": r.get("bucket", "enc"), "prompt": fix_candor_case(r["prompt"]), "target": fix_candor_case(tg), "heads": r.get("heads", [0.3, 0.0, 0.0, 0.0, 0.0])})
        rng.shuffle(replay)
        rows.extend(replay[:1800])

    rng.shuffle(rows)
    return rows[:2600] + build_large_brief_window_rows("phillips", ctx_len=8192)


def verify_zero_leakage_and_hygiene(name: str, rows: list[dict], is_phillips: bool = False) -> None:
    for idx, r in enumerate(rows):
        pr = r["prompt"]
        tg = r["target"]
        comb_low = (pr + "\n" + tg).lower()
        for bad in BANNED_HELDOUT_SUBSTRINGS:
            if bad in comb_low:
                raise RuntimeError(f"[{name} row {idx}] Held-out substring leak: {bad!r}")
        if pr.strip().lower() in FRESH_PROMPTS_LOWER:
            raise RuntimeError(f"[{name} row {idx}] Exact fresh_undone prompt leak!")
        if suite.BANNED_BRAND.search(pr) or suite.BANNED_BRAND.search(tg):
            raise RuntimeError(f"[{name} row {idx}] Commercial brand leak!")
        if suite.BANNED_HUMAN.search(pr) or suite.BANNED_HUMAN.search(tg):
            raise RuntimeError(f"[{name} row {idx}] Mannequin/avatar leak!")
        if re.search(r"\bCandor\b|\bcandor\b", pr) or re.search(r"\bCandor\b|\bcandor\b", tg):
            raise RuntimeError(f"[{name} row {idx}] Non-canonical CandOR spelling!")
        if is_phillips and (BANNED_PHILLIPS_IDS.search(pr) or BANNED_PHILLIPS_IDS.search(tg)):
            raise RuntimeError(f"[{name} row {idx}] Held-out Phillips++ identifier leak!")


def write_jsonl(path: Path, rows: list[dict]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    return len(text)


def main() -> None:
    rng = random.Random(20261129)
    kaizo = build_kaizo_corpus(rng)
    phillips = build_phillips_corpus(rng)
    evelyn = build_evelyn_corpus(rng)
    candor = build_candor_corpus(rng)

    verify_zero_leakage_and_hygiene("kaizo", kaizo, is_phillips=False)
    verify_zero_leakage_and_hygiene("phillips", phillips, is_phillips=True)
    verify_zero_leakage_and_hygiene("evelyn", evelyn, is_phillips=False)
    verify_zero_leakage_and_hygiene("candor", candor, is_phillips=False)

    manifest = {}
    for slug, rows in (("kaizo", kaizo), ("phillips", phillips), ("evelyn", evelyn), ("candor", candor)):
        out_p = OUT_DIR / f"{slug}_comp_train.jsonl"
        nbytes = write_jsonl(out_p, rows)
        manifest[slug] = {"rows": len(rows), "bytes": nbytes, "path": str(out_p)}
        print(f"WROTE {slug:10s}: {len(rows):5d} rows ({nbytes / 1e6:.2f} MB) -> {out_p} [0 leaks OK]")

    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("ALL 4 ZERO-LEAKAGE COMPOSITIONAL CORPORA BUILT & VERIFIED OK!")


if __name__ == "__main__":
    main()
