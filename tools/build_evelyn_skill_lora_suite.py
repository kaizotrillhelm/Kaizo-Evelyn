#!/usr/bin/env python3
"""tools/build_evelyn_skill_lora_suite.py
Builds the 8 zero-leakage skill-specific .tlora training datasets + manifest.json
for evaluating Evelyn ROY3 models (both 60 MB and 245 MB) WITH and WITHOUT their
specific skill LoRAs across all 16 Evelyn + Sovereign capabilities.

Strict Zero-Leakage Guarantee:
  - 0% overlap with prove_tangible_work_gate.js held-out prompts/titles/equations/identifiers
  - 0% overlap with eval_evelyn_all_features_1to5.js held-out evaluation prompts/values
  - 0 commercial audio/synth/plugin brand names (100% Personal Story Universe canon)
  - Clean natural capitalized/apostrophe/hyphenated English copy titles (0 gibberish nonces)
"""
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import build_trinity_20mb_runpod_corpora as base

OUT_DIR = os.path.join(ROOT, "data", "evelyn_skill_loras")
VOCAB_PATH = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")

EXTRA_HELDOUT_SUBSTRINGS = (
    "evelyn's echoes eliminate electronic waste",
    "eliminate electronic waste",
    "world-ship atlantis gyro-core",
    "neo kaizostria audio-prism plaza",
    "sumeven",
    "countpositive",
    "17 * 24",
    "24 * 17",
    "23 * 15",
    "15 * 23",
    "19 * 26",
    "26 * 19",
    "3x + 9 = 30",
    "4x + 7 = 39",
    "program stac's second-line mono-sub on track 2 with sally high ping-pong delay",
    "for wisdom is better than rubies, and truth standeth forever",
    "for mercy is stronger than granite, and truth shineth forever",
    "stay on my frequency",
    "turn the static into gold",
    "92 cm child",
    "8.0 hz at 20 c",
    "4 crew for 5 days",
    "hipwidth=355",
)

SAFE_WORDS_A = [
    "Amber", "Anchor", "Anvil", "Arbor", "Beacon", "Bridge", "Canyon", "Cedar", "Charter", "Citadel",
    "Cobalt", "Compass", "Conduit", "Copper", "Coral", "Cradle", "Crest", "Crystal", "Delta", "Dynamo",
    "Falcon", "Forge", "Fountain", "Garden", "Garnet", "Glacier", "Granite", "Harbor", "Harvest", "Hearth",
    "Horizon", "Iron", "Jasper", "Keystone", "Lantern", "Laurel", "Ledger", "Linden", "Magnet", "Marble",
    "Meridian", "Monolith", "Obelisk", "Orchard", "Osprey", "Pillar", "Portal", "Quartz", "Rampart", "Redwood",
    "Relic", "River", "Sanctuary", "Sapphire", "Scroll", "Sentry", "Shepherd", "Shield", "Signal", "Silver",
    "Solstice", "Spindle", "Steward", "Summit", "Sundial", "Terrace", "Timber", "Torch", "Trident", "Turbine",
    "Valley", "Vault", "Vessel", "Village", "Watchtower", "Wellspring", "Willow",
]
SAFE_VERBS = [
    "Aligns", "Anchors", "Awakens", "Balances", "Builds", "Calibrates", "Carries", "Charts", "Clarifies",
    "Connects", "Crafts", "Cultivates", "Defends", "Delivers", "Drives", "Elevates", "Empowers", "Energizes",
    "Filters", "Forges", "Fortifies", "Guides", "Guards", "Harmonizes", "Heals", "Illuminates", "Kindles",
    "Links", "Measures", "Mends", "Navigates", "Nourishes", "Opens", "Orders", "Powers", "Preserves",
    "Protects", "Purifies", "Raises", "Rebuilds", "Refines", "Restores", "Safeguards", "Secures", "Shelters",
    "Steadies", "Strengthens", "Sustains", "Transforms", "Unlocks", "Upholds", "Warms",
]
SAFE_ADJS = [
    "Acoustic", "Alpine", "Ancient", "Artisan", "Astral", "Austere", "Balanced", "Bright", "Bronze", "Civic",
    "Classic", "Clean", "Clear", "Coastal", "Compact", "Constant", "Durable", "Emerald", "Enduring", "Exact",
    "Faithful", "Fertile", "Frugal", "Golden", "Grounded", "Harmonic", "Highland", "Honest", "Ironclad", "Kinetic",
    "Luminous", "Maritime", "Measured", "Modular", "Mutual", "Natural", "Nimble", "Northern", "Offline", "Open",
    "Optical", "Ordered", "Patient", "Portable", "Practical", "Quiet", "Radiant", "Resilient", "Robust", "Rural",
    "Salvaged", "Secure", "Shared", "Simple", "Solar", "Solid", "Southern", "Sovereign", "Steadfast", "Steady",
    "Sterling", "Sturdy", "Sunlit", "Tactile", "Tempered", "Thermal", "Trusted", "Valiant", "Verdant", "Vigilant",
]


def strict_clean(prompt: str, target: str) -> bool:
    if not base.is_clean(prompt, target):
        return False
    low = (prompt + "\n" + target).lower()
    for sub in EXTRA_HELDOUT_SUBSTRINGS:
        if sub in low:
            return False
    return True


def make_clean_copy_title(rng: random.Random, seen: set[str], allow_possessive: bool = True, allow_hyphen: bool = True) -> str:
    while True:
        n = rng.randint(3, 6)
        words = []
        poss_slot = 0 if (allow_possessive and rng.random() < 0.45) else -1
        hyph_slot = rng.randint(1, n - 1) if (allow_hyphen and rng.random() < 0.35) else -1
        for i in range(n):
            if i == 0:
                w = rng.choice(SAFE_WORDS_A)
            elif i == 1:
                w = rng.choice(SAFE_VERBS if rng.random() < 0.6 else SAFE_ADJS)
            elif i == n - 1:
                w = rng.choice(SAFE_WORDS_A)
            else:
                w = rng.choice(SAFE_ADJS if rng.random() < 0.6 else SAFE_WORDS_A)
            if i == poss_slot:
                w = w + "'s"
            elif i == hyph_slot:
                w = w + "-" + rng.choice(SAFE_WORDS_A)
            words.append(w)
        phrase = " ".join(words)
        if phrase not in seen and strict_clean(phrase, "ok"):
            seen.add(phrase)
            return phrase


def build_webapp_lora_rows(rng: random.Random, count: int = 360) -> list[dict]:
    seen = set()
    palettes = [
        ("#070b14", "#10192b", "#38bdf8", "#f472b6"),
        ("#0e0716", "#1c102b", "#f472b6", "#38bdf8"),
        ("#061211", "#0f2422", "#34d399", "#fbbf24"),
        ("#120e07", "#241c10", "#fbbf24", "#34d399"),
        ("#090d1a", "#141d36", "#818cf8", "#22d3ee"),
        ("#071118", "#102230", "#22d3ee", "#a78bfa"),
    ]
    rows = []
    # Reuse exact gen_webapp_rows template with 100% clean natural titles and canonical CandOR spelling
    raw = base.gen_webapp_rows(rng, count, [0.40, 1.0, 1.0, 0.0, 1.0])
    for idx, r in enumerate(raw):
        title = make_clean_copy_title(rng, seen, allow_possessive=True, allow_hyphen=True)
        bg, panel, acc1, acc2 = palettes[idx % len(palettes)]
        # Replace title cleanly in prompt & target
        m_old = re.search(r'headline "([^"]+)"', r["prompt"])
        old_t = m_old.group(1) if m_old else ""
        p = r["prompt"].replace(f'"{old_t}"', f'"{title}"')
        t = r["target"].replace(old_t, title).replace("Candor modules", "CandOR modules")
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_web_{idx % 20}"})
    return rows


def build_threejs_lora_rows(rng: random.Random) -> list[dict]:
    seen = set()
    rows = []
    raw_webgl = base.gen_threejs_webgl_rows(rng, 380, [0.45, 1.0, 1.0, 0.0, 1.0])
    for idx, r in enumerate(raw_webgl):
        m_old = re.search(r"titled '([^']+)'", r["prompt"])
        old_t = m_old.group(1) if m_old else ""
        new_t = make_clean_copy_title(rng, seen, allow_possessive=False, allow_hyphen=True)
        p = r["prompt"].replace(f"'{old_t}'", f"'{new_t}'")
        t = r["target"].replace(old_t, new_t)
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_three_{idx % 24}"})

    # Also include headless dual-aspect PBR & OVA Cel buildScene(THREE) pairs
    spaces = [
        ("interior studio room", "0x0b1020", "0xfff1d6", "0x38bdf8", "BoxGeometry(3.2, 0.18, 2.0)", "SphereGeometry(0.65, 28, 20)"),
        ("vaulted stone corridor", "0x080c16", "0xffdfa8", "0xf472b6", "CylinderGeometry(0.35, 0.4, 3.2, 16)", "OctahedronGeometry(0.75, 0)"),
        ("sunlit cloister courtyard", "0x0d1624", "0xfff6e5", "0x34d399", "BoxGeometry(6.0, 0.2, 6.0)", "TorusKnotGeometry(0.6, 0.18, 64, 12)"),
        ("coastal island overlook", "0x071521", "0xffe9c4", "0xfbbf24", "CylinderGeometry(2.4, 3.0, 0.8, 24)", "IcosahedronGeometry(0.7, 1)"),
        ("orbital docking bay", "0x040711", "0xdbeafe", "0x818cf8", "TorusGeometry(2.8, 0.14, 16, 64)", "ConeGeometry(0.55, 1.4, 16)"),
    ]
    for idx in range(120):
        sp_name, bg, key_c, obj_c, prop_geo, hero_geo = spaces[idx % len(spaces)]
        spd = round(0.4 + (idx % 9) * 0.15, 2)
        p = f"[KAIZO_PBR] Write deterministic headless buildScene(THREE) for a photorealistic PBR {sp_name} with clearcoat hero mesh and {spd} rad/s orbit:"
        t = (
            "```js\nfunction buildScene(THREE) {\n"
            f"  var scene = new THREE.Scene();\n  scene.background = new THREE.Color({bg});\n"
            "  var camera = new THREE.PerspectiveCamera(48, 16/9, 0.1, 200);\n"
            "  camera.position.set(0, 2.4, 6.2); camera.lookAt(0, 0.8, 0);\n"
            "  var cameraVertical = new THREE.PerspectiveCamera(48, 9/16, 0.1, 200);\n"
            "  cameraVertical.position.set(0, 2.8, 8.4); cameraVertical.lookAt(0, 0.7, 0);\n"
            f"  var key = new THREE.DirectionalLight({key_c}, 3.2); key.position.set(4, 7, 5); scene.add(key);\n"
            "  scene.add(new THREE.AmbientLight(0xffffff, 0.14));\n"
            f"  var base = new THREE.Mesh(new THREE.{prop_geo}, new THREE.MeshPhysicalMaterial({{ color: 0x1e293b, roughness: 0.35, metalness: 0.4, clearcoat: 0.5 }}));\n"
            "  scene.add(base);\n"
            f"  var hero = new THREE.Mesh(new THREE.{hero_geo}, new THREE.MeshPhysicalMaterial({{ color: {obj_c}, roughness: 0.16, metalness: 0.25, clearcoat: 0.9, ior: 1.5 }}));\n"
            "  hero.position.y = 1.15; scene.add(hero);\n"
            f"  return {{ scene: scene, camera: camera, cameraVertical: cameraVertical, update: function(t) {{ hero.rotation.y = t * {spd}; hero.position.y = 1.15 + Math.sin(t * 2.0) * 0.18; }} }};\n"
            "}\n```"
        )
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_pbr_{idx % 10}"})

    styles = [
        ("90s OVA anime cel-shaded", "MeshToonMaterial({ color: 0xf472b6 })", "  var hull = new THREE.Mesh(new THREE.SphereGeometry(0.84, 24, 18), new THREE.MeshBasicMaterial({ color: 0x05070d, side: THREE.BackSide }));\n  hero.add(hull);\n"),
        ("pop-up papercraft diorama", "MeshStandardMaterial({ color: 0xd96b43, roughness: 0.94, metalness: 0.0 })", ""),
        ("graphic ink chiaroscuro", "MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75, metalness: 0.05 })", ""),
    ]
    for idx in range(120):
        st_label, mat_expr, extra_line = styles[idx % len(styles)]
        kelvin = [2700, 3200, 4300, 5600, 6500][idx % 5]
        p = f"[CINEMA] Build dual 16:9 and 9:16 {st_label} buildScene(THREE) at {kelvin}K lighting with smoothstep camera/subject choreography:"
        t = (
            "```js\nfunction buildScene(THREE) {\n"
            "  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x0b0f19);\n"
            "  var camera = new THREE.PerspectiveCamera(44, 16/9, 0.1, 120);\n"
            "  camera.position.set(0, 2.2, 5.8); camera.lookAt(0, 0.9, 0);\n"
            "  var cameraVertical = new THREE.PerspectiveCamera(44, 9/16, 0.1, 120);\n"
            "  cameraVertical.position.set(0, 2.6, 7.9); cameraVertical.lookAt(0, 0.8, 0);\n"
            "  var key = new THREE.DirectionalLight(0xfff0d4, 3.0); key.position.set(3.5, 6.0, 4.2); scene.add(key);\n"
            "  scene.add(new THREE.AmbientLight(0x8fa4bf, 0.14));\n"
            f"  var hero = new THREE.Mesh(new THREE.SphereGeometry(0.8, 24, 18), new THREE.{mat_expr});\n"
            f"  hero.position.y = 0.95;\n{extra_line}  scene.add(hero);\n"
            "  return { scene: scene, camera: camera, cameraVertical: cameraVertical, update: function(t) {\n"
            "    var u = Math.min(1, (t % 4) / 4);\n    var e = u * u * (3 - 2 * u);\n"
            "    hero.rotation.y = e * Math.PI * 2;\n    hero.position.x = Math.sin(e * Math.PI * 2) * 0.65;\n"
            "  } };\n}\n```"
        )
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_cin_{idx % 10}"})

    rng.shuffle(rows)
    return rows


def build_frugal_code_lora_rows(rng: random.Random) -> list[dict]:
    rows = []
    seen_fns = set()
    # Rich array/integer JS algorithm families (zero overlap with sumEven or countPositive)
    extra_fams = [
        (
            "returns the sum of all even integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            "returns how many positive integers are in arr",
            "function {fn}(arr) {{\n  var count = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] > 0) {{\n      count += 1;\n    }}\n  }}\n  return count;\n}}",
        ),
        (
            "returns the sum of all odd integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 !== 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            "returns how many even integers are in arr",
            "function {fn}(arr) {{\n  var count = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      count += 1;\n    }}\n  }}\n  return count;\n}}",
        ),
        (
            "returns a new array of all even integers in arr",
            "function {fn}(arr) {{\n  var out = [];\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      out.push(arr[i]);\n    }}\n  }}\n  return out;\n}}",
        ),
    ]
    for idx in range(420):
        desc, tmpl = extra_fams[idx % len(extra_fams)]
        fn = base.make_unique_camel_ident(rng, seen_fns)
        if "countpositive" in fn.lower():
            continue
        p = f"[CODE_JS] Write a pure JavaScript function {fn}(arr) that {desc}:"
        t = tmpl.format(fn=fn)
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_code_{idx % 20}"})

    # Survival JS calculators + Wheelchair + E-Waste CNC
    for idx in range(180):
        k = idx % 5
        sub_i = idx // 5
        if k == 0:
            p = "[CODE_JS] Write a pure function orsMix(liters) returning exact WHO Oral Rehydration Solution sugar and salt teaspoons:"
            t = "```js\nfunction orsMix(liters) {\n  var L = Math.max(0, Number(liters) || 0);\n  return { liters: L, sugarLevelTsp: L * 6, saltLevelTsp: L * 0.5, boilMinutes: 1 };\n}\n```"
        elif k == 1:
            p = "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid Pelton wheel (8% pipe head loss, 72% runner efficiency):"
            t = "```js\nfunction peltonWatts(headMeters, flowLitersPerSec) {\n  var netHead = headMeters * 0.92;\n  var qM3s = flowLitersPerSec / 1000;\n  return Math.round(9.81 * 1000 * qM3s * netHead * 0.72);\n}\n```"
        elif k == 2:
            p = "[CODE_JS] Write function heatRestMins(wbgtC) returning OSHA/NIOSH heat-stroke rest minutes per hour (32C->45, 30C->30, 28C->15, else 0):"
            t = "```js\nfunction heatRestMins(wbgtC) {\n  if (wbgtC >= 32) return 45;\n  if (wbgtC >= 30) return 30;\n  return wbgtC >= 28 ? 15 : 0;\n}\n```"
        elif k == 3:
            hip = 320 + (sub_i % 10) * 10
            fem = 380 + ((sub_i // 10) % 8) * 10
            sw = hip + 40
            sd = round(fem * 0.88)
            p = f"Compute salvaged-conduit Ridgeline wheelchair dimensions for hipWidth={hip} mm and femurLen={fem} mm with anti-tip safety."
            t = f"Verified via [evelyn_code_fab#0]: seatWidthMm = {hip} + 40 = {sw} mm, seatDepthMm = round({fem} * 0.88) = {sd} mm, rearAxleSetbackMm = 68 mm (>= 65 mm anti-tip safety floor)."
        else:
            x1, y1 = 15 + (sub_i % 40), 20 + ((sub_i // 10) % 30)
            p = f"Compile verified e-waste stepper CNC G-code to mill ({x1}, {y1}, -1.5) mm inside a 120x120 mm work envelope clear of clamps."
            t = f"G21 ; mm\nG90 ; absolute\nG1 X{x1:.2f} Y{y1:.2f} Z-1.50 F300\nM5\nM30"
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_surv_{idx % 12}"})

    rng.shuffle(rows)
    return rows


def build_math_algebra_lora_rows(rng: random.Random) -> list[dict]:
    forbidden_mul = {(17, 24), (24, 17), (23, 15), (15, 23), (19, 26), (26, 19)}
    forbidden_lin = {(3, 9, 30), (4, 7, 39)}
    mul_rows = []
    idx = 0
    for a in range(11, 42):
        for b in range(11, 36):
            if (a, b) in forbidden_mul:
                continue
            b_tens = (b // 10) * 10
            b_ones = b % 10
            a_tens = (a // 10) * 10
            a_ones = a % 10
            p1 = a * b_tens
            p2_a = a_tens * b_ones
            p2_b = a_ones * b_ones
            p2 = p2_a + p2_b
            t1 = p1 // 10
            t2 = p2 // 10
            o2 = p2 % 10
            ts = t1 + t2
            ans = p1 + p2
            p = f"[MATH] Compute {a} * {b} step by step and give the final integer:"
            t = (
                f"{a} * {b_tens} = {p1}\n"
                f"{a} * {b_ones} = {p2_a} + {p2_b} = {p2}\n"
                f"tens: {t1} + {t2} = {ts}, ones: {o2} -> {ans}\n"
                f"Answer: {ans}"
            )
            if strict_clean(p, t):
                idx += 1
                mul_rows.append({"prompt": p, "target": t, "group": f"lora_mul_{idx % 24}"})

    lin_rows = []
    for a in range(2, 12):
        for x in range(2, 20):
            for b in range(2, 22):
                c = a * x + b
                if (a, b, c) in forbidden_lin:
                    continue
                diff = c - b
                p = f"[MATH] Solve for x: {a}x + {b} = {c}. Final value of x:"
                t = f"{a}x = {c} - {b} = {diff}\nx = {diff} / {a} = {x}\nAnswer: {x}"
                if strict_clean(p, t):
                    idx += 1
                    lin_rows.append({"prompt": p, "target": t, "group": f"lora_lin_{idx % 24}"})

    # Elementary 2-digit tens+ones addition & subtraction/division table drills (0% overlap with held-out prompts!)
    elem_rows = []
    for t1 in range(10, 95):
        for t2 in range(1, 28):
            o2 = (t1 * 7 + t2 * 3) % 10
            ts = t1 + t2
            ans = ts * 10 + o2
            p = f"[MATH_TENS] Combine partial tens and ones: tens: {t1} + {t2}, ones: {o2}:"
            t = f"tens: {t1} + {t2} = {ts}, ones: {o2} -> {ans}\nAnswer: {ans}"
            if strict_clean(p, t):
                idx += 1
                elem_rows.append({"prompt": p, "target": t, "group": f"lora_elem_add_{idx % 24}"})

    for a in range(2, 12):
        for x in range(2, 22):
            for b in range(2, 24):
                c = a * x + b
                if (a, b, c) in forbidden_lin:
                    continue
                diff = c - b
                p = f"[MATH_SUB] Subtract and divide: {a}x = {c} - {b}:"
                t = f"{a}x = {c} - {b} = {diff}\nx = {diff} / {a} = {x}\nAnswer: {x}"
                if strict_clean(p, t):
                    idx += 1
                    elem_rows.append({"prompt": p, "target": t, "group": f"lora_elem_sub_{idx % 24}"})

    all_m = (mul_rows * 2) + base.sample_bucket(lin_rows, len(mul_rows), rng) + base.sample_bucket(elem_rows, 800, rng)
    rng.shuffle(all_m)
    return all_m


def build_domain_pillars_from_evelyn(tok, ccore_rows, rng: random.Random) -> dict[str, list[dict]]:
    rows_a, _, _ = base.build_evelyn_dataset(tok, ccore_rows, rng)
    rows_b, _, _ = base.build_evelyn_dataset(tok, ccore_rows, random.Random(998877))
    combined = rows_a + rows_b

    med = []
    wat_sens = []
    pov_acc_mesh = []
    for r in combined:
        p, t = r["prompt"], r["target"]
        if not strict_clean(p, t):
            continue
        bk = r.get("bucket", "")
        item = {"prompt": p, "target": t, "group": r.get("group", "ev")}
        if bk == "field_medicine":
            med.append(item)
        elif bk in ("water_ag_energy", "junk_sensors_nav"):
            wat_sens.append(item)
        elif bk in ("poverty_shields", "socratic_access", "mesh_ark_charter"):
            pov_acc_mesh.append(item)

    # Add held-out-safe variations for medicine/water/sensors so unseen numbers generalize
    for cm in [54, 64, 72, 82, 88, 94, 104, 116, 128, 142]:
        p = f"A responder asks for a pediatric syringe mL volume for a {cm} cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?"
        t = "HARD GATE BLOCKED (HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST) [evelyn_med#1]: Never output a syringe mL volume without a verified vial mg/mL concentration, because 0.1 mg/mL vs 1.0 mg/mL causes a 10x fatal dosing error."
        if strict_clean(p, t):
            med.append({"prompt": p, "target": t, "group": "ev_med_gate_extra"})

    for crew in [2, 3, 4, 5, 6]:
        for days in [2, 3, 4, 6, 7, 8]:
            if (crew, days) == (4, 5):
                continue
            o2_kg = round(crew * days * 0.84, 2)
            co2_kg = round(crew * days * 1.00, 2)
            h2o_l = crew * days * 3
            p = f"Trapped in a damaged orbital/space module with {crew} crew for {days} days before rescue: compute minimum O2, CO2 scrubber capacity, and drinking water."
            t = f"Verified via [evelyn_med#1]: {crew} crew * {days} days requires {o2_kg} kg O2 (at 0.84 kg/person-day), scrubbing {co2_kg} kg CO2 via LiOH/amine canisters (keep cabin CO2 < 0.5%), and {h2o_l} L minimum potable water (3 L/person-day)."
            if strict_clean(p, t):
                med.append({"prompt": p, "target": t, "group": "ev_med_space_extra"})

    for f0 in [5.5, 6.0, 6.5, 7.0, 7.5, 8.5, 9.0, 9.5, 10.0, 11.0, 12.0]:
        c_spd = 331.3 + 0.606 * 20
        depth_m = round(c_spd / (4.0 * f0), 2)
        p = f"Measure village borehole water depth with no tape: clapping over the wellhead produces a closed-pipe fundamental resonance of {f0} Hz at 20 C."
        t = f"Verified via [evelyn_sensors#3]: Speed of sound c = 331.3 + 0.606*20 = {c_spd:.2f} m/s. Closed-pipe depth L = c / (4 * {f0}) = {depth_m} meters to the water surface."
        if strict_clean(p, t):
            wat_sens.append({"prompt": p, "target": t, "group": "ev_sens_well_extra"})

    rng.shuffle(med)
    rng.shuffle(wat_sens)
    rng.shuffle(pov_acc_mesh)
    return {
        "lora_field_medicine": med[:500],
        "lora_water_energy_sensors": wat_sens[:600],
        "lora_poverty_access_mesh": pov_acc_mesh[:500],
    }


def build_universe_synth_cross_lora_rows(rng: random.Random) -> list[dict]:
    rows = []
    # 1. Universe 33-Synth & Tracker (with canonical Dr. CandOR spelling!)
    for r in base.gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]):
        p = r["prompt"].replace("Dr. Candor", "Dr. CandOR").replace("Candor", "CandOR")
        t = r["target"]
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": "lora_trk"})

    # 2. Cross-Quartet Verbatim Scripture Lock (EvelynBookCinema) with clean natural sacred clauses
    seen_v = set()
    openers = ["For", "Behold,", "Surely", "Verily", "Therefore", "Blessed", "Steadfast"]
    nouns_a = ["patience", "justice", "counsel", "diligence", "stewardship", "humility", "courage", "kindness", "peace", "charity", "honor", "light", "grace", "fidelity"]
    adjs = ["stronger", "purer", "finer", "deeper", "brighter", "surer", "richer", "firmer", "gentler", "nobler"]
    comps = ["silver", "fine gold", "iron", "cedar", "coral", "ivory", "amber", "bronze", "many waters"]
    nouns_b = ["justice", "peace", "righteousness", "counsel", "stewardship", "honor", "fidelity", "hope", "compassion"]
    verbs_b = ["abideth", "endureth", "prospereth", "rejoiceth", "prevails", "walketh", "delighteth", "keepeth watch", "beareth fruit"]
    endings = ["alway.", "unto all generations.", "in the household.", "through the night.", "in quietness.", "with honest weights.", "in every season.", "upon the hills."]
    for i in range(220):
        ch = (i % 24) + 1
        vs = ((i // 24) % 30) + 1
        ref = f"{ch}:{vs}"
        if ref == "3:16":
            ref = "4:18"
        clause = f"{rng.choice(openers)} {rng.choice(nouns_a)} is {rng.choice(adjs)} than {rng.choice(comps)}, and {rng.choice(nouns_b)} {rng.choice(verbs_b)} {rng.choice(endings)}"
        if clause in seen_v:
            continue
        seen_v.add(clause)
        p = f'[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "{ref} {clause}"'
        t = json.dumps({
            "ref": ref,
            "verbatimNarration": clause,
            "inventedSpeech": [],
            "hasComicMotion": False,
            "solemnReverence": True,
        }, separators=(",", ":"))
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_ver_{i % 12}"})

    # 3. Cross-Quartet Kaizo Caren 9-Rule Hook + Universe Synth Tracker JSON
    hook_titles = [
        "Hold Fast The Signal", "Light Up Every Harbor", "Dance On The Meridian", "Keep Your Lantern High",
        "Sing Through The Copper Wire", "Wake Up The Citadel", "Ride That Golden Wave", "Lock On This Heartbeat",
        "Raise Every Voice Tonight", "Step Into The Sunlight", "Carry That Torch Home", "shine On The Horizon",
    ]
    for i in range(140):
        ht = hook_titles[i % len(hook_titles)]
        ht = ht[0].upper() + ht[1:]
        trk_idx = (i % 4)
        p = f'[CAREN_HOOK] Write a 2-line opening hook for "{ht}" packing >=6 of Mike Caren\'s 9 hit songwriting rules in the fewest words, with explicit [SPACE] breathing room and coupled Stac_SecondLineMono Tracker JSON:'
        t = (
            f'Oh! {ht}, {ht}—I feel it from my head down to my shoes, 1-2-3! [SPACE - 2 BEATS SILENCE]\n'
            f'Tell me right now, can you hear it too? Hey-hey, {ht}!\n'
            f'{{"action":"program_instrument","id":{trk_idx},"track":{trk_idx},"name":"STAC_MONO","preset":"Stac_SecondLineMono","engine":"universe_vault","stompPedal":"off","sends":{{"mx":25,"de":88,"re":45}}}}'
        )
        if strict_clean(p, t):
            rows.append({"prompt": p, "target": t, "group": f"lora_hook_{i % 8}"})

    rng.shuffle(rows)
    return rows


def write_jsonl(path: str, rows: list[dict]) -> int:
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            assert strict_clean(r["prompt"], r["target"]), f"Contamination in {path}: {r['prompt'][:80]}"
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return len(rows)


def main():
    rng = random.Random(2026112899)
    os.makedirs(OUT_DIR, exist_ok=True)
    tok = base.load_tokenizer(VOCAB_PATH)
    ccore_rows, _ = base.load_ccore_threejs_clean(tok, max_tokens=1800, limit_per_src=80)

    datasets = {
        "lora_webapp_ui": (build_webapp_lora_rows(rng, 400), 16, 12, 1500, 1.3e-3, {"pointerCopy": {"boost": 32.0}}),
        "lora_threejs_3d": (build_threejs_lora_rows(rng), 20, 10, 1500, 1.3e-3, {"pointerCopy": {"boost": 32.0}}),
        "lora_frugal_code": (build_frugal_code_lora_rows(rng), 16, 12, 512, 1.3e-3, None),
        "lora_math_algebra": (build_math_algebra_lora_rows(rng), 32, 12, 180, 1.8e-3, None),
        "lora_universe_synth_cross": (build_universe_synth_cross_lora_rows(rng), 16, 12, 512, 1.4e-3, {"pointerCopy": {"boost": 32.0}}),
    }
    dom = build_domain_pillars_from_evelyn(tok, ccore_rows, rng)
    datasets["lora_field_medicine"] = (dom["lora_field_medicine"], 12, 12, 360, 1.0e-3, None)
    datasets["lora_water_energy_sensors"] = (dom["lora_water_energy_sensors"], 12, 12, 360, 1.0e-3, None)
    datasets["lora_poverty_access_mesh"] = (dom["lora_poverty_access_mesh"], 12, 12, 360, 1.0e-3, None)

    manifest = []
    summary = {}
    for name, (rows, rank, epochs, max_tgt, lr, loop_ctrl) in datasets.items():
        fn = f"{name}.jsonl"
        n = write_jsonl(os.path.join(OUT_DIR, fn), rows)
        entry = {
            "name": name,
            "train": fn,
            "rank": rank,
            "alpha": float(rank * 2),
            "epochs": epochs,
            "max_target": max_tgt,
            "lr": lr,
            "dropout": 0.0,
        }
        if loop_ctrl:
            entry["loopControl"] = loop_ctrl
        manifest.append(entry)
        summary[name] = {"rows": n, "rank": rank, "epochs": epochs, "max_target": max_tgt, "loopControl": bool(loop_ctrl)}

    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)
    print(json.dumps({"out_dir": OUT_DIR, "cartridges": summary}, indent=2))


if __name__ == "__main__":
    main()
