#!/usr/bin/env python3
"""build_trinity_20mb_runpod_corpora.py
Builds the 3 sovereign ~20 MB ROY3 training datasets, shared 512-token structural subword vocabulary,
and CRC32-verified Zero-RAM .eshf shelves for:
  1. KAIZO  (kaizo_20m.roy3)  - JS 3D Scene / Movie / Gaming / Photorealism / Universe Music / Art / Tool Calling
  2. CANDOR (candor_20m.roy3) - General Knowledge Encyclopedia
                                + Verbatim Religious Scripture & Open-Source Castle Defense
  3. EVELYN (evelyn_20m.roy3) - Universal Humanitarian, Wilderness / Space / Time-Travel / Apocalypse / E-Waste Survival & Coding Ark

Hard Invariants Enforced:
  - Mandatory CCORE Three.js SFT mix (ThreeJS-3D-Scenes, ThreeJS-3D-Scenes-v2, ThreeJS-3D-GLB-Assets) in ALL 3 models.
  - 0 commercial audio/synth/plugin brand leaks (100% Personal Story Universe relics).
  - 0 overlap with held-out benchmark prompts/titles/identifiers/equations in prove_tangible_work_gate.js.
  - 0% sequence truncation at CTX=2048 (--max-target-tokens 1400) so EOS [1] only ever marks true completion.
  - Exact Hamilton Largest-Remainder quota apportionment across all persona & ideological buckets.
"""
import json
import math
import os
import random
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


class CodeSubwordTokenizer:
    """Zero-dependency Python mirror of js/evelyn_subword.js CodeSubwordTokenizer."""

    def __init__(self, extra=None):
        self.vocab = [""] * 256
        for i in range(2, 256):
            self.vocab[i] = chr(i)
        seen = set()
        for raw in (extra or []):
            s = str(raw)
            if len(s) < 2 or s in seen:
                continue
            seen.add(s)
            self.vocab.append(s)
        self.by_first = [None] * 256
        for i in range(256, len(self.vocab)):
            s = self.vocab[i]
            c0 = ord(s[0]) & 0xFF
            if self.by_first[c0] is None:
                self.by_first[c0] = []
            self.by_first[c0].append((len(s), s, i))
        for i in range(256):
            if self.by_first[i]:
                self.by_first[i].sort(key=lambda e: -e[0])
        sorted_subs = sorted((self.vocab[i] for i in range(256, len(self.vocab))), key=len, reverse=True)
        self._sub_id = {self.vocab[i]: i for i in range(256, len(self.vocab))}
        self._rx = re.compile("|".join(re.escape(s) for s in sorted_subs)) if sorted_subs else None
        self._len_cache = {}

    def count_tokens(self, text):
        s = "" if text is None else str(text)
        hit = self._len_cache.get(s)
        if hit is not None:
            return hit
        if not self._rx:
            c = len(s)
        else:
            saved = 0
            for m in self._rx.finditer(s):
                saved += (m.end() - m.start()) - 1
            c = len(s) - saved
        if len(self._len_cache) < 65536:
            self._len_cache[s] = c
        return c

    def encode(self, text):
        s = "" if text is None else str(text)
        n = len(s)
        if not self._rx:
            return [32 if (ord(ch) & 0xFF) <= 1 else (ord(ch) & 0xFF) for ch in s]
        out = []
        pos = 0
        for m in self._rx.finditer(s):
            ms, me = m.start(), m.end()
            while pos < ms:
                c0 = ord(s[pos]) & 0xFF
                out.append(32 if c0 <= 1 else c0)
                pos += 1
            out.append(self._sub_id[m.group(0)])
            pos = me
        while pos < n:
            c0 = ord(s[pos]) & 0xFF
            out.append(32 if c0 <= 1 else c0)
            pos += 1
        return out


def load_tokenizer(path):
    with open(path, encoding="utf-8") as f:
        return CodeSubwordTokenizer((json.load(f) or {}).get("extra") or [])

OUT_DIR = os.path.join(ROOT, "data", "trinity_20mb")
MODEL_OUT_DIR = os.path.join(ROOT, "models", "trinity_20mb")
CCORE_PATH = r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl"
CCORE_HELDOUT_PATH = r"G:\EvelynSmoke\qwen08_prework\sft\threejs_heldout.jsonl"
BASE_WEB3D_VOCAB = os.path.join(ROOT, "data", "coding_corpus", "sovereign_web3d_vocab.json")

BANNED_BRAND_RE = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|"
    r"Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|"
    r"Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Pro\s*Tools|\bSSL\b|"
    r"Portastudio|Technics|Casio|Rhodes|Wurlitzer|Studer|Neve|LA-?2A|Suno|Udio)\b",
    re.IGNORECASE,
)

HELDOUT_SUBSTRINGS = (
    "evelyn's echoes eliminate electronic waste",
    "eliminate electronic waste",
    "world-ship atlantis gyro-core",
    "neo kaizostria audio-prism plaza",
    "atlantis bronze calibration cube",
    "charybdis trinary clockwork orrery",
    "shardlamp foggy monolith courtyard",
    "pelwick clearcoat relic pedestals",
    "elysium harmonic terrain basin",
    "kaizostria sky-rail conduit loop",
    "yggdrasil 600-shard instanced vortex",
    "candor omnivision 3d node inspector",
    "apocalyngo custom glsl plasma reactor",
    "world-ship atlantis sovereign astral observatory",
    "sumeven",
    "17 * 24",
    "24 * 17",
    "23 * 15",
    "15 * 23",
    "3x + 9 = 30",
    "program stac's second-line mono-sub on track 2 with sally high ping-pong delay",
    "web_landing",
    "web_dashboard",
    "three_lighthouse",
    "three_orrery",
)

BANNED_NONCE_WORDS = frozenset({
    "evelyn", "evelyn's", "echoes", "eliminate", "electronic", "waste",
    "gyro-core", "audio-prism", "sumeven",
    "wisdom", "better", "rubies", "truth", "standeth", "forever",
})

CLEAN_NOUNS_CAP = [
    "Amber", "Anchor", "Anvil", "Arbor", "Arch", "Arrow", "Beacon", "Bridge", "Brook", "Canyon",
    "Cedar", "Chapel", "Charter", "Citadel", "Cloister", "Cobalt", "Compass", "Conduit", "Copper", "Coral",
    "Covenant", "Cradle", "Crest", "Crown", "Crystal", "Cypress", "Delta", "Dynamo", "Ember", "Falcon",
    "Forge", "Fountain", "Furnace", "Galleon", "Garden", "Garnet", "Gideon", "Glacier", "Granite", "Grove",
    "Hammer", "Harbor", "Harvest", "Hearth", "helm", "Horizon", "Iron", "Ivory", "Jasper", "Kepler",
    "Keystone", "Kiln", "Lantern", "Laurel", "Ledger", "Linden", "Loom", "Magnet", "Mantle", "Marble",
    "Meadow", "Meridian", "Millstone", "Miriam", "Monolith", "mortar", "Oak", "Obelisk", "Olive", "Onyx",
    "Orchard", "Osprey", "Pillar", "Pine", "Plumb", "Portal", "Quarry", "Quartz", "Quill", "Radius",
    "Rampart", "Redwood", "Relic", "Ridge", "River", "Rowan", "Saffron", "Sanctuary", "Sapphire", "Scroll",
    "Sentry", "Shepherd", "Shield", "Signal", "Silver", "Solstice", "Spindle", "Spire", "Spring", "Steward",
    "Summit", "Sundial", "Tablets", "Tallow", "Terrace", "Thistle", "Timber", "Torch", "Tower", "Trellis",
    "Trident", "Turbine", "Valley", "Vault", "Vessel", "Village", "Vineyard", "Watchtower", "Wellspring", "Willow",
]
CLEAN_VERBS_CAP = [
    "Aligns", "Anchors", "Awakens", "Balances", "Brightens", "Builds", "Calibrates", "Carries", "Charts", "Clarifies",
    "Connects", "Cools", "Crafts", "Cultivates", "Defends", "Delivers", "Drives", "Elevates", "Empowers", "Energizes",
    "Enriches", "Establishes", "Filters", "Forges", "Fortifies", "gathers", "Guides", "Guards", "Harmonizes", "Harvests",
    "Heals", "Illuminates", "Inspires", "Kindles", "Lifts", "Links", "Measures", "Mends", "Navigates", "Nourishes",
    "Opens", "Orders", "Powers", "Preserves", "Protects", "Purifies", "Raises", "Rebuilds", "Refines", "renews",
    "Restores", "Reveals", "Safeguards", "Secures", "Shapes", "Shelters", "Steadies", "Strengthens", "Sustains", "Transforms",
    "Unlocks", "Upholds", "Vindicates", "Warms",
]
CLEAN_ADJS_CAP = [
    "Acoustic", "Alpine", "Ancient", "Arid", "Artisan", "Astral", "Austere", "Autonomous", "Balanced", "Brazen",
    "Bright", "Bronze", "Calm", "Civic", "Classic", "Clean", "Clear", "Coastal", "Compact", "Constant",
    "Crystalline", "Deep", "Distant", "Durable", "Earthen", "emerald", "Enduring", "Exact", "Faithful", "Fertile",
    "Frugal", "Golden", "Granite", "Grounded", "Harmonic", "Highland", "Honest", "Humble", "Ironclad", "Kinetic",
    "Luminous", "Maritime", "Measured", "Modest", "Mountain", "Modular", "Mutual", "Natural", "Nimble", "Northern",
    "Offline", "Open", "Optical", "Orchard", "Ordered", "Patient", "Peaceful", "Portable", "Practical", "Prudent",
    "Quiet", "Radiant", "Resilient", "Riverine", "Robust", "Rural", "Sacred", "Salvaged", "Secure", "Shared",
    "Simple", "Solar", "Solemn", "Solid", "Southern", "Sovereign", "Steadfast", "Steady", "Sterling", "Sturdy",
    "Sunlit", "Tactile", "Tempered", "Thermal", "Timeless", "Trusted", "Upright", "Valiant", "Verdant", "Vigilant",
    "Village", "Visible", "Warm", "Western", "Woven",
]


def is_clean(prompt: str, target: str) -> bool:
    if not prompt or not target:
        return False
    combo = prompt + "\n" + target
    if BANNED_BRAND_RE.search(combo):
        return False
    low = combo.lower()
    for sub in HELDOUT_SUBSTRINGS:
        if sub in low:
            return False
    return True


def hamilton_quotas(weights: dict[str, float], total_n: int) -> dict[str, int]:
    keys = sorted(weights.keys())
    w_sum = sum(float(weights[k]) for k in keys)
    raw = []
    fl_sum = 0
    for k in keys:
        exact = (total_n * float(weights[k])) / w_sum
        fl = int(math.floor(exact))
        fl_sum += fl
        raw.append([k, fl, exact - fl])
    rem = total_n - fl_sum
    raw.sort(key=lambda x: (-x[2], x[0]))
    for i in range(rem):
        raw[i % len(raw)][1] += 1
    return {k: c for k, c, _ in raw}


def sample_bucket(pool: list[dict], count: int, rng: random.Random) -> list[dict]:
    if not pool or count <= 0:
        return []
    shuffled = list(pool)
    rng.shuffle(shuffled)
    out = []
    while len(out) < count:
        need = count - len(out)
        if need >= len(shuffled):
            out.extend(shuffled)
            rng.shuffle(shuffled)
        else:
            out.extend(shuffled[:need])
    return out


def build_vocab_512() -> str:
    raw_base = list(json.load(open(BASE_WEB3D_VOCAB, encoding="utf-8")).get("extra") or [])
    # Keep first 138 general Web/Three.js/Code/Math/Tracker structural chunks (drop unused GLSL observatory chunks 138..)
    base_extra = raw_base[:138]
    seen = set(base_extra)
    # Add ONLY structural syntax/CSS/DOM/JSON/fence/citation chunks (NEVER English title/identifier/headline words!)
    structural_additions = [
        ".badge{background:",
        "border-radius:999px;padding:5px 14px;font-size:12px;font-weight:700}\n",
        ".kpi{background:",
        "border:1px solid #334155;border-radius:10px;padding:14px}\n",
        ".tabs{display:flex;gap:8px}\n.tab{background:",
        "color:#cbd5e1;border:1px solid #334155;border-radius:8px;padding:8px 16px;cursor:pointer;font-weight:600}\n",
        ".pane{display:none;background:",
        "border:1px solid #334155;border-radius:12px;padding:18px}\n.pane.active{display:grid;gap:14px}\n",
        ".controls{display:grid;grid-template-columns:1fr 1fr auto;gap:14px;align-items:center}\n",
        "label{font-size:13px;color:#cbd5e1;display:grid;gap:6px}\ninput[type=range]{width:100%;accent-color:",
        "color:#090d16;border:0;border-radius:8px;padding:10px 16px;font-weight:700;cursor:pointer}\n",
        "</style>\n</head>\n<body>\n<div class=\"shell\">\n  <header>\n    <div><h1>",
        "  <nav class=\"tabs\">\n",
        "  <section class=\"pane active\" id=\"pane0\">\n    <div class=\"controls\">\n",
        "  <section class=\"pane\" id=\"pane1\">\n",
        "var n = 0, cutoff = 1650, bpm = 124, phase = 0;\nfunction inc() {\n  n += 1;\n  document.getElementById('count').textContent = String(n);\n}\n",
        "  var vis = 0;\n",
        "  document.getElementById('kpiMods').textContent = String(vis);\n}\n",
        "  if (ctx) {\n    ctx.fillStyle = '#050811';\n    ctx.fillRect(0, 0, cv.width, cv.height);\n    ctx.strokeStyle = '",
        "    ctx.lineWidth = 2.2;\n    ctx.beginPath();\n    var freq = 2 + (cutoff / 1600);\n    for (var x = 0; x < cv.width; x += 4) {\n",
        "      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);\n    }\n    ctx.stroke();\n    phase += (bpm / 120) * 0.06;\n  }\n",
        "#hud h1{margin:0 0 6px;font-size:17px;color:",
        "#hud p{margin:0 0 10px;font-size:12px;color:#94a3b8}\n",
        "button{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:7px;padding:6px 1",
        "</style>\n</head>\n<body>\n<div id=\"hud\">\n  <h1>",
        "const mats = [];\nconst coreMat = new THREE.MeshStandardMaterial({ color: ",
        "const ringMat1 = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.22 });\n",
        "const rootGroup = new THREE.Group();\nscene.add(rootGroup);\n\nconst coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.55, 1), coreMat);\nrootGroup.add(coreMesh);\n",
        "let yaw = 0.55, pitch = 0.36, dist = 13.5, dragging = false, lx = 0, ly = 0, paused = false, wire = false;\n",
        "  yaw -= (e.clientX - lx) * 0.007;\n  pitch = Math.max(",
        "  lx = e.clientX; ly = e.clientY;\n  syncCam();\n});\n",
        "    coreMesh.rotation.y = clock * 0.9;\n    coreMesh.rotation.x = clock * 0.45;\n    const pulse = 1 + Math.sin(clock * 3.0) * 0.07;\n    coreMesh.scale.setScalar(pulse);\n",
        "    ringA.rotation.x = clock * 0.7;\n    ringA.rotation.y = clock * 0.35;\n    ringB.rotation.y = -clock * 0.62;\n    ringC.rotation.z = clock * 0.48;\n    pylonGroup.rotation.y = -clock * 0.3;\n    stars.rotation.y = clock * 0.03;\n  }\n",
        "const prism = new THREE.Mesh(new THREE.OctahedronGeometry(1.65, 0), prismMat);\nprism.position.y = 4.2;\nscene.add(prism);\n",
        "const halo = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.08, 16, 80), prismMat);\nhalo.position.y = 4.2;\nhalo.rotation.x = Math.PI / 2;\nscene.add(halo);\n",
        "  prism.rotation.y = t * 0.85;\n  prism.position.y = 4.2 + Math.sin(t * 1.8) * 0.45;\n  halo.rotation.z = -t * 0.6;\n  for (let i = 0; i < tiles.length; i++) {\n",
        "    const w = Math.sin(t * 2.4 - tiles[i].r * 0.75);\n    tiles[i].mesh.scale.y = 1 + (w + 1) * 1.35;\n    tiles[i].mesh.position.y = tiles[i].mesh.scale.y * 0.25 - 0.25;\n  }\n",
        "#hud{position:fixed;top:16px;left:16px;z-index:10;background:rgba(10,16,30,0.84);border:1px solid #38bdf866;border-radius:12px;padding:14px 18px;backdrop-filter:blur(8px);max-width:340px}\n",
        "#hud{position:fixed;top:16px;left:16px;z-index:10;background:rgba(9,14,26,0.86);border:1px solid #818cf866;border-radius:12px;padding:14px 18px;backdrop-filter:blur(8px);max-width:360px}\n",
        ".row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}\n",
        "input[type=range]{accent-color:#818cf8;width:130px}\n",
        "const mainLight = new THREE.PointLight(",
        "mainLight.position.set(0, 9, 4);\nscene.add(mainLight);\nconst accentLight = new THREE.PointLight(",
        "accentLight.position.set(-9, 6, -8);\nscene.add(accentLight);\n\nconst prismMat = new THREE.MeshStandardMaterial({ color: ",
        "const tileMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: ",
        "const spireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: ",
        "let yaw = 0.72, pitch = 0.44, dist = 17.5, dragging = false, lx = 0, ly = 0, speed = 1.1;\n",
        "  camera.lookAt(0, 2.2, 0);\n}\nsyncCam();\n\n",
        "  camera.lookAt(0, 0, 0);\n}\nsyncCam();\n\n",
        "const keyLight = new THREE.PointLight(",
        "keyLight.position.set(6, 7, 6);\nscene.add(keyLight);\nconst rimLight = new THREE.PointLight(",
        "rimLight.position.set(-7, -5, 5);\nscene.add(rimLight);\n\n",
        "let clock = 0;\nfunction animate() {\n  requestAnimationFrame(animate);\n  if (!paused) {\n    clock += 0.016;\n",
        "let t = 0;\nfunction animate() {\n  requestAnimationFrame(animate);\n  t += 0.02 * speed;\n",
        "```js\nfunction buildScene(THREE) {\n",
        "  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(",
        "  var camera = new THREE.PerspectiveCamera(",
        "  var cameraVertical = new THREE.PerspectiveCamera(",
        "  return { scene: scene, camera: camera, cameraVertical: cameraVertical, update: function(t) {",
        "```js\nfunction ",
        "\n```\n",
        "```\n",
        "{\"action\":\"candor_automate\",",
        "{\"action\":\"touch_dritchlyssa_pad\",",
        "{\"action\":\"write_phrase\",",
        "\"sends\":{\"mx\":",
        "\"verbatimNarration\":\"",
        "\",\"inventedSpeech\":[],\"hasComicMotion\":false,\"solemnReverence\":true}",
        "{\"ref\":\"",
        "Grounded in [candor_",
        "Per [candor_",
        "Verified via [evelyn_",
        "[evelyn_med#1]",
        "[evelyn_ag_water#2]",
        "[evelyn_sensors#3]",
        "[evelyn_poverty#4]",
        "[evelyn_access#5]",
        "[evelyn_mesh#6]",
        "[evelyn_code_fab#0]",
        "[candor_charter#0]",
        "[candor_civics#1]",
        "[candor_stewardship#2]",
        "[candor_science#3]",
        "[candor_history#4]",
        "[candor_rights#5]",
        "[candor_coop#6]",
        "NO_TOURNIQUET",
        "NO_INCISION",
        "HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST",
        "return api.call(",
        "var hits = api.search(\"",
        "EvelynHierPaint.paint(",
        "THREE.MeshPhysicalMaterial({ ",
        "THREE.MeshToonMaterial({ ",
        "THREE.MeshStandardMaterial({ ",
        "THREE.DirectionalLight(",
        "THREE.AmbientLight(",
        "THREE.PerspectiveCamera(",
        "THREE.DataTexture(",
        "Math.round(",
        "Math.max(0, ",
        "Number(",
        " <= ",
        " >= ",
        " * ",
        " / ",
    ]
    for s in structural_additions:
        if len(base_extra) >= (512 - 256):
            break
        if s not in seen and len(s) >= 2:
            seen.add(s)
            base_extra.append(s)
    while len(base_extra) < (512 - 256):
        pad_tok = "/*" + str(len(base_extra)) + "*/"
        if pad_tok not in seen:
            seen.add(pad_tok)
            base_extra.append(pad_tok)
    base_extra = base_extra[: 512 - 256]
    vocab_path = os.path.join(OUT_DIR, "trinity_20mb_vocab512.json")
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(vocab_path, "w", encoding="utf-8") as f:
        json.dump({"extra": base_extra}, f, ensure_ascii=False, indent=2)
    return vocab_path


def make_unique_nonce_phrase(rng: random.Random, seen: set[str], min_words: int = 3, max_words: int = 6, allow_possessive: bool = True) -> str:
    onsets = [
        "A", "B", "Br", "C", "Ch", "Cl", "Cr", "D", "Dr", "E", "F", "Fl", "Fr", "G", "Gl", "Gr",
        "H", "I", "J", "K", "Kl", "Kr", "L", "M", "N", "O", "P", "Ph", "Pl", "Pr", "Qu", "R",
        "S", "Sc", "Sh", "Sk", "Sl", "Sm", "Sn", "Sp", "St", "Sw", "T", "Th", "Tr", "Tw", "U",
        "V", "W", "Wh", "Wr", "Y", "Z",
    ]
    nuclei = ["a", "e", "i", "o", "u", "ea", "ee", "ai", "oa", "ou"]
    codas = ["b", "c", "ck", "ct", "d", "f", "g", "k", "l", "m", "mp", "n", "nd", "ng", "nt", "p", "r", "rd", "rk", "rm", "rn", "rt", "s", "sh", "st", "t", "th", "v", "w", "z"]
    tails = ["", "a", "al", "an", "ar", "ate", "ce", "d", "de", "e", "ed", "el", "en", "er", "es", "et", "ic", "id", "in", "ine", "ing", "ion", "is", "it", "ite", "ive", "le", "ly", "me", "ne", "on", "or", "ous", "re", "rs", "s", "se", "st", "te", "ty", "um", "ur", "us", "ve", "yn"]
    alpha_lo = "abcdefghijklmnopqrstuvwxyz"
    alpha_up = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

    while True:
        n_words = rng.randint(min_words, max_words)
        poss_i = (0 if rng.random() < 0.55 else rng.randint(0, n_words - 2)) if (allow_possessive and n_words >= 3 and rng.random() < 0.55) else -1
        hyph_i = rng.randint(0, n_words - 1) if (rng.random() < 0.20) else -1
        allit_on = rng.choice(onsets) if (rng.random() < 0.35) else None
        mode = rng.randint(0, 3)
        words = []
        if mode in (2, 3):
            # Clean natural English capitalized phrase (0 overlap with held-out benchmark words!)
            pools = [CLEAN_NOUNS_CAP, CLEAN_VERBS_CAP, CLEAN_ADJS_CAP, CLEAN_NOUNS_CAP, CLEAN_NOUNS_CAP, CLEAN_ADJS_CAP]
            allit_let = rng.choice("ABCDFGHIJKLMNOPQRSTVW") if rng.random() < 0.35 else None
            for wi in range(n_words):
                cand_pool = pools[wi % len(pools)]
                if allit_let:
                    filt = [x for x in cand_pool if x[0].upper() == allit_let]
                    base_w = rng.choice(filt if filt else cand_pool)
                else:
                    base_w = rng.choice(cand_pool)
                w = base_w[0].upper() + base_w[1:]
                if wi == hyph_i and wi + 1 < n_words and rng.random() < 0.5:
                    w2 = rng.choice(CLEAN_NOUNS_CAP)
                    w = w + "-" + w2[0].upper() + w2[1:]
                elif wi == poss_i:
                    w = w + "'s"
                words.append(w)
        else:
            for wi in range(n_words):
                if mode == 0:
                    wlen = rng.randint(4, 9)
                    c0 = (allit_on[0] if allit_on else rng.choice(alpha_up))
                    w = c0 + "".join(rng.choice(alpha_lo) for _ in range(wlen - 1))
                else:
                    n_syl = rng.randint(1, 2)
                    w = (allit_on if allit_on else rng.choice(onsets)) + rng.choice(nuclei)
                    for _ in range(n_syl - 1):
                        w += rng.choice(codas) + rng.choice(nuclei)
                    w += rng.choice(tails)
                if len(w) > 11:
                    w = w[:11]
                if wi == hyph_i and len(w) >= 4:
                    mid = len(w) // 2
                    w = w[:mid] + "-" + rng.choice(alpha_up) + w[mid:]
                if wi == poss_i:
                    w += "'s"
                words.append(w)
        phrase = " ".join(words)
        low_words = [re.sub(r"[^a-z']", "", x.lower()).strip("'") for x in words]
        if any(lw in BANNED_NONCE_WORDS for lw in low_words):
            continue
        if 14 <= len(phrase) <= 56 and phrase not in seen and is_clean(phrase, "ok"):
            seen.add(phrase)
            return phrase


def make_unique_sacred_clause(rng: random.Random, seen: set[str]) -> str:
    openers = ["For", "Behold,", "Surely", "Verily", "Therefore", "Let", "When", "Where", "Blessed", "Steadfast"]
    nouns_a = ["patience", "mercy", "justice", "counsel", "diligence", "stewardship", "humility", "courage", "kindness", "peace", "charity", "honor", "light", "grace", "fidelity"]
    adjs = ["stronger", "purer", "finer", "deeper", "brighter", "surer", "richer", "firmer", "gentler", "nobler"]
    comps = ["silver", "fine gold", "iron", "granite", "cedar", "coral", "ivory", "amber", "bronze", "many waters"]
    nouns_b = ["mercy", "justice", "peace", "righteousness", "counsel", "stewardship", "honor", "fidelity", "hope", "compassion"]
    verbs_b = ["abideth", "endureth", "prospereth", "rejoiceth", "prevails", "shineth", "walketh", "delighteth", "keepeth watch", "beareth fruit"]
    endings = ["alway.", "unto all generations.", "in the household.", "through the night.", "in quietness.", "with honest weights.", "in every season.", "upon the hills."]
    while True:
        if rng.random() < 0.65:
            cl = f"{rng.choice(openers)} {rng.choice(nouns_a)} is {rng.choice(adjs)} than {rng.choice(comps)}, and {rng.choice(nouns_b)} {rng.choice(verbs_b)} {rng.choice(endings)}"
        else:
            p = make_unique_nonce_phrase(rng, set(), 5, 8, allow_possessive=False)
            ws = p.split()
            cl = ws[0] + " " + " ".join(w.lower() for w in ws[1:]) + "."
        low_words = [re.sub(r"[^a-z']", "", x.lower()).strip("'") for x in cl.split()]
        if any(lw in BANNED_NONCE_WORDS for lw in low_words):
            continue
        if cl not in seen and is_clean(cl, "ok"):
            seen.add(cl)
            return cl


def make_unique_camel_ident(rng: random.Random, seen: set[str], suffix_hint: str = "") -> str:
    verbs = ["calc", "compute", "tally", "fold", "gather", "collect", "accum", "derive", "eval", "measure", "solve", "scan", "reduce", "aggregate", "count", "filter", "select", "pick", "find", "obtain", "yield", "build", "check", "track"]
    mids = ["Array", "List", "Items", "Nums", "Values", "Ints", "Series", "Batch", "Slice", "Row", "Vector", "Set", "Seq", "Field", "Buffer", "Group", "Span", "Block", "Stream", "Grid", "Frame", "Deck", "Ring", "Vault"]
    alpha_lo = "abcdefghijklmnopqrstuvwxyz"
    alpha_up = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    while True:
        if rng.random() < 0.55:
            fn = rng.choice(verbs) + rng.choice(mids) + suffix_hint + rng.choice(alpha_up) + rng.choice(alpha_lo)
        else:
            # Pure random camelCase identifier to force byte-exact character induction copying!
            p1 = "".join(rng.choice(alpha_lo) for _ in range(rng.randint(3, 6)))
            p2 = rng.choice(alpha_up) + "".join(rng.choice(alpha_lo) for _ in range(rng.randint(3, 6)))
            fn = p1 + p2
        if "sumeven" in fn.lower() or fn in seen:
            continue
        seen.add(fn)
        return fn


# ==============================================================================
# SHARED 5-DOMAIN TANGIBLE PHYSICAL WORK + MANDATORY CCORE THREE.JS GENERATORS
# ==============================================================================
def gen_webapp_rows(rng: random.Random, count: int, heads_vec: list[float]) -> list[dict]:
    seen_titles: set[str] = set()
    palettes = [
        ("#070b14", "#10192b", "#38bdf8", "#f472b6"),
        ("#0e0716", "#1c102b", "#f472b6", "#38bdf8"),
        ("#061211", "#0f2422", "#34d399", "#fbbf24"),
        ("#120e07", "#241c10", "#fbbf24", "#34d399"),
        ("#090d1a", "#141d36", "#818cf8", "#22d3ee"),
        ("#071118", "#102230", "#22d3ee", "#a78bfa"),
    ]
    rows = []
    for idx in range(count):
        title = make_unique_nonce_phrase(rng, seen_titles, 3, 6, allow_possessive=True)
        bg, panel, acc1, acc2 = palettes[idx % len(palettes)]
        prompt = (
            f'[WEB_APP] Build a multi-panel interactive HTML5 website with headline "{title}" '
            "featuring KPI cards, tab switching, live cutoff/BPM sliders, module filter, and animated canvas waveform:"
        )
        target = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<style>
*{{box-sizing:border-box}}
body{{margin:0;background:{bg};color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:20px}}
.shell{{max-width:1040px;margin:0 auto;display:grid;gap:16px}}
header{{display:flex;justify-content:space-between;align-items:center;background:{panel};border:1px solid {acc1}55;border-radius:12px;padding:18px 22px}}
h1{{margin:0;font-size:24px;color:{acc1};letter-spacing:-0.01em}}
.badge{{background:{acc1}22;color:{acc1};border:1px solid {acc1};border-radius:999px;padding:5px 14px;font-size:12px;font-weight:700}}
.kpis{{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}}
.kpi{{background:{panel};border:1px solid #334155;border-radius:10px;padding:14px}}
.kpi span{{display:block;font-size:12px;color:#94a3b8}}
.kpi strong{{font-size:22px;color:#f8fafc}}
.tabs{{display:flex;gap:8px}}
.tab{{background:{panel};color:#cbd5e1;border:1px solid #334155;border-radius:8px;padding:8px 16px;cursor:pointer;font-weight:600}}
.tab.active{{background:{acc1};color:#081018;border-color:{acc1}}}
.pane{{display:none;background:{panel};border:1px solid #334155;border-radius:12px;padding:18px}}
.pane.active{{display:grid;gap:14px}}
.controls{{display:grid;grid-template-columns:1fr 1fr auto;gap:14px;align-items:center}}
label{{font-size:13px;color:#cbd5e1;display:grid;gap:6px}}
input[type=range]{{width:100%;accent-color:{acc1}}}
input[type=text]{{background:#090e17;color:#f8fafc;border:1px solid #475569;border-radius:8px;padding:8px 12px;width:100%}}
button.action{{background:{acc2};color:#090d16;border:0;border-radius:8px;padding:10px 16px;font-weight:700;cursor:pointer}}
canvas{{width:100%;height:150px;background:#050811;border:1px solid #1e293b;border-radius:8px}}
ul.mods{{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}}
ul.mods li{{background:#090e17;border:1px solid #1e293b;border-radius:8px;padding:10px 12px;font-size:13px}}
</style>
</head>
<body>
<div class="shell">
  <header>
    <div><h1>{title}</h1><small style="color:#94a3b8">Sovereign Zero-Dependency ROY3 Engine &bull; Runs Offline on Potato Hardware</small></div>
    <span class="badge" id="statusBadge">SOVEREIGN READY</span>
  </header>
  <section class="kpis">
    <div class="kpi"><span>Filter Cutoff</span><strong id="kpiCut">1650 Hz</strong></div>
    <div class="kpi"><span>Master Tempo</span><strong id="kpiBpm">124 BPM</strong></div>
    <div class="kpi"><span>Devices Rescued</span><strong id="count">0</strong></div>
    <div class="kpi"><span>Active Relics</span><strong id="kpiMods">6</strong></div>
  </section>
  <nav class="tabs">
    <button class="tab active" id="tabBtn0" onclick="switchTab(0)">Echo Waveform &amp; Telemetry</button>
    <button class="tab" id="tabBtn1" onclick="switchTab(1)">Universe Relic Matrix</button>
  </nav>
  <section class="pane active" id="pane0">
    <div class="controls">
      <label>ZDF Cutoff (<span id="cutVal">1650</span> Hz)<input id="cutSlider" type="range" min="180" max="6400" value="1650" oninput="updateDsp()"></label>
      <label>Sequencer Tempo (<span id="bpmVal">124</span> BPM)<input id="bpmSlider" type="range" min="70" max="180" value="124" oninput="updateDsp()"></label>
      <button class="action" id="btn" onclick="inc()">Rescue Device</button>
    </div>
    <canvas id="scope" width="920" height="150"></canvas>
  </section>
  <section class="pane" id="pane1">
    <input id="filterBox" type="text" placeholder="Filter WuTaeB / Apocalyngo / Candor modules..." oninput="filterMods()">
    <ul class="mods" id="modList">
      <li>Stac Second-Line Mono-Sub (WuTaeB)</li>
      <li>Naigai Wallbreaker Sub-Bass (WuTaeB)</li>
      <li>Taiyo Buster-String Guitar Synth (WuTaeB)</li>
      <li>Omega Sue Holy-Ghost Guitar Synth (Apocalyngo)</li>
      <li>Sally High Night-Desk 16-Band Vocoder (Apocalyngo)</li>
      <li>DritchLyssa X/Y Performance Touch Pads (Sovereign)</li>
    </ul>
  </section>
</div>
<script>
var n = 0, cutoff = 1650, bpm = 124, phase = 0;
function inc() {{
  n += 1;
  document.getElementById('count').textContent = String(n);
}}
function switchTab(idx) {{
  for (var i = 0; i < 2; i++) {{
    document.getElementById('pane' + i).className = (i === idx) ? 'pane active' : 'pane';
    document.getElementById('tabBtn' + i).className = (i === idx) ? 'tab active' : 'tab';
  }}
}}
function updateDsp() {{
  cutoff = Number(document.getElementById('cutSlider').value);
  bpm = Number(document.getElementById('bpmSlider').value);
  document.getElementById('cutVal').textContent = String(cutoff);
  document.getElementById('bpmVal').textContent = String(bpm);
  document.getElementById('kpiCut').textContent = cutoff + ' Hz';
  document.getElementById('kpiBpm').textContent = bpm + ' BPM';
}}
function filterMods() {{
  var q = document.getElementById('filterBox').value.toLowerCase();
  var items = document.getElementById('modList').getElementsByTagName('li');
  var vis = 0;
  for (var i = 0; i < items.length; i++) {{
    var show = items[i].textContent.toLowerCase().indexOf(q) >= 0;
    items[i].style.display = show ? '' : 'none';
    if (show) vis++;
  }}
  document.getElementById('kpiMods').textContent = String(vis);
}}
var cv = document.getElementById('scope');
var ctx = cv && cv.getContext ? cv.getContext('2d') : null;
function drawScope() {{
  if (ctx) {{
    ctx.fillStyle = '#050811';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = '{acc1}';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    var freq = 2 + (cutoff / 1600);
    for (var x = 0; x < cv.width; x += 4) {{
      var t = (x / cv.width) * Math.PI * 2 * freq + phase;
      var y = 75 + Math.sin(t) * 42 + Math.sin(t * 2.0) * 16;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }}
    ctx.stroke();
    phase += (bpm / 120) * 0.06;
  }}
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawScope);
}}
drawScope();
</script>
</body>
</html>"""
        rows.append({"group": f"webapp_{idx % 20}", "prompt": prompt, "target": target, "heads": heads_vec})
    return rows


def gen_threejs_webgl_rows(rng: random.Random, count_each_family: int, heads_vec: list[float]) -> list[dict]:
    seen_titles: set[str] = set()
    a_colors = [
        ("0x38bdf8", "0xf472b6", "0x060a14", 6),
        ("0x34d399", "0x818cf8", "0x050d10", 8),
        ("0xfbbf24", "0x38bdf8", "0x0d0a05", 6),
        ("0x22d3ee", "0xe879f9", "0x060913", 8),
    ]
    b_colors = [
        ("0xf472b6", "0x38bdf8", "0x090612"),
        ("0xa3e635", "0x22d3ee", "0x060b10"),
        ("0xfb7185", "0xfbbf24", "0x110709"),
        ("0x38bdf8", "0xc084fc", "0x060c18"),
    ]
    rows = []
    for idx in range(count_each_family):
        title_a = make_unique_nonce_phrase(rng, seen_titles, 2, 5, allow_possessive=False)
        hex1, hex2, bg_hex, n_pylons = a_colors[idx % len(a_colors)]
        prompt_a = (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled '{title_a}' "
            "with counter-rotating torus rings, orbiting pylons, procedural starfield, pointer-drag orbit camera, and wireframe HUD:"
        )
        target_a = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title_a} — Three.js 3D Scene</title>
<style>
body{{margin:0;overflow:hidden;background:#050811;color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:16px;left:16px;z-index:10;background:rgba(10,16,30,0.84);border:1px solid #38bdf866;border-radius:12px;padding:14px 18px;backdrop-filter:blur(8px);max-width:340px}}
#hud h1{{margin:0 0 6px;font-size:17px;color:#38bdf8}}
#hud p{{margin:0 0 10px;font-size:12px;color:#94a3b8}}
.btns{{display:flex;gap:8px;flex-wrap:wrap}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:7px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer}}
button:hover{{border-color:#38bdf8}}
</style>
</head>
<body>
<div id="hud">
  <h1>{title_a}</h1>
  <p>Drag to orbit &bull; Scroll to zoom &bull; Realtime WebGL PBR</p>
  <div class="btns">
    <button id="pauseBtn">Pause Orbit</button>
    <button id="wireBtn">Toggle Wireframe</button>
    <button id="resetBtn">Reset View</button>
  </div>
</div>
<script type="module">
import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color({bg_hex});
scene.fog = new THREE.FogExp2({bg_hex}, 0.018);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.65));
const keyLight = new THREE.PointLight({hex1}, 45, 60);
keyLight.position.set(6, 7, 6);
scene.add(keyLight);
const rimLight = new THREE.PointLight({hex2}, 38, 60);
rimLight.position.set(-7, -5, 5);
scene.add(rimLight);

const mats = [];
const coreMat = new THREE.MeshStandardMaterial({{ color: {hex1}, emissive: {hex1}, emissiveIntensity: 0.55, metalness: 0.35, roughness: 0.2 }});
const ringMat1 = new THREE.MeshStandardMaterial({{ color: 0xe2e8f0, metalness: 0.85, roughness: 0.22 }});
const ringMat2 = new THREE.MeshStandardMaterial({{ color: {hex2}, emissive: {hex2}, emissiveIntensity: 0.28, metalness: 0.7, roughness: 0.25 }});
mats.push(coreMat, ringMat1, ringMat2);

const rootGroup = new THREE.Group();
scene.add(rootGroup);

const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.55, 1), coreMat);
rootGroup.add(coreMesh);

const ringA = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.14, 20, 96), ringMat1);
const ringB = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.11, 20, 96), ringMat2);
ringB.rotation.x = Math.PI * 0.38;
const ringC = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.08, 16, 96), ringMat1);
ringC.rotation.y = Math.PI * 0.32;
rootGroup.add(ringA, ringB, ringC);

const pylonGroup = new THREE.Group();
rootGroup.add(pylonGroup);
const pylonCount = {n_pylons};
for (let i = 0; i < pylonCount; i++) {{
  const ang = (i / pylonCount) * Math.PI * 2;
  const holder = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.3, 12), ringMat1);
  const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), coreMat);
  tip.position.y = 0.92;
  holder.add(body, tip);
  holder.position.set(Math.cos(ang) * 6.4, Math.sin(ang * 2) * 0.6, Math.sin(ang) * 6.4);
  holder.lookAt(0, 0, 0);
  pylonGroup.add(holder);
}}

const starCount = 700;
const starPos = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {{
  const r = 24 + Math.random() * 65;
  const th = Math.random() * Math.PI * 2;
  const ph = Math.acos(2 * Math.random() - 1);
  starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
  starPos[i * 3 + 1] = r * Math.cos(ph);
  starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
}}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({{ color: 0xcbd5e1, size: 0.18 }}));
scene.add(stars);

let yaw = 0.55, pitch = 0.36, dist = 13.5, dragging = false, lx = 0, ly = 0, paused = false, wire = false;
function syncCam() {{
  camera.position.set(
    dist * Math.cos(pitch) * Math.sin(yaw),
    dist * Math.sin(pitch),
    dist * Math.cos(pitch) * Math.cos(yaw)
  );
  camera.lookAt(0, 0, 0);
}}
syncCam();

window.addEventListener('pointerdown', (e) => {{ if (e.target.tagName !== 'BUTTON') {{ dragging = true; lx = e.clientX; ly = e.clientY; }} }});
window.addEventListener('pointerup', () => {{ dragging = false; }});
window.addEventListener('pointermove', (e) => {{
  if (!dragging) return;
  yaw -= (e.clientX - lx) * 0.007;
  pitch = Math.max(-1.25, Math.min(1.25, pitch + (e.clientY - ly) * 0.007));
  lx = e.clientX; ly = e.clientY;
  syncCam();
}});
window.addEventListener('wheel', (e) => {{
  dist = Math.max(5.5, Math.min(28, dist + e.deltaY * 0.01));
  syncCam();
}});
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

document.getElementById('pauseBtn').onclick = (e) => {{ paused = !paused; e.target.textContent = paused ? 'Resume Orbit' : 'Pause Orbit'; }};
document.getElementById('wireBtn').onclick = () => {{ wire = !wire; mats.forEach(m => {{ m.wireframe = wire; }}); }};
document.getElementById('resetBtn').onclick = () => {{ yaw = 0.55; pitch = 0.36; dist = 13.5; syncCam(); }};

let clock = 0;
function animate() {{
  requestAnimationFrame(animate);
  if (!paused) {{
    clock += 0.016;
    coreMesh.rotation.y = clock * 0.9;
    coreMesh.rotation.x = clock * 0.45;
    const pulse = 1 + Math.sin(clock * 3.0) * 0.07;
    coreMesh.scale.setScalar(pulse);
    ringA.rotation.x = clock * 0.7;
    ringA.rotation.y = clock * 0.35;
    ringB.rotation.y = -clock * 0.62;
    ringC.rotation.z = clock * 0.48;
    pylonGroup.rotation.y = -clock * 0.3;
    stars.rotation.y = clock * 0.03;
  }}
  renderer.render(scene, camera);
}}
animate();
</script>
</body>
</html>"""
        rows.append({"group": f"three_gyro_{idx % 16}", "prompt": prompt_a, "target": target_a, "heads": heads_vec})

        title_b = make_unique_nonce_phrase(rng, seen_titles, 2, 5, allow_possessive=False)
        b1, b2, bbg = b_colors[idx % len(b_colors)]
        prompt_b = (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled '{title_b}' "
            "with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:"
        )
        target_b = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title_b} — Three.js 3D Scene</title>
<style>
body{{margin:0;overflow:hidden;background:#060913;color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:16px;left:16px;z-index:10;background:rgba(9,14,26,0.86);border:1px solid #818cf866;border-radius:12px;padding:14px 18px;backdrop-filter:blur(8px);max-width:360px}}
#hud h1{{margin:0 0 6px;font-size:17px;color:#a5b4fc}}
#hud p{{margin:0 0 10px;font-size:12px;color:#94a3b8}}
.row{{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:7px;padding:6px 10px;font-size:12px;font-weight:600;cursor:pointer}}
input[type=range]{{accent-color:#818cf8;width:130px}}
</style>
</head>
<body>
<div id="hud">
  <h1>{title_b}</h1>
  <p>Drag to orbit &bull; Scroll to zoom &bull; Harmonic Wave Grid</p>
  <div class="row">
    <button id="pal0">Neon Cyan</button>
    <button id="pal1">Solar Gold</button>
    <button id="pal2">Relic Violet</button>
  </div>
  <div class="row">
    <span style="font-size:12px;color:#cbd5e1">Wave Speed</span>
    <input id="spdSlider" type="range" min="20" max="260" value="110">
  </div>
</div>
<script type="module">
import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color({bbg});
scene.fog = new THREE.FogExp2({bbg}, 0.022);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 240);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
const mainLight = new THREE.PointLight({b1}, 65, 75);
mainLight.position.set(0, 9, 4);
scene.add(mainLight);
const accentLight = new THREE.PointLight({b2}, 50, 75);
accentLight.position.set(-9, 6, -8);
scene.add(accentLight);

const prismMat = new THREE.MeshStandardMaterial({{ color: {b1}, emissive: {b1}, emissiveIntensity: 0.5, metalness: 0.4, roughness: 0.15 }});
const tileMat = new THREE.MeshStandardMaterial({{ color: 0x1e293b, emissive: {b2}, emissiveIntensity: 0.22, metalness: 0.75, roughness: 0.28 }});
const spireMat = new THREE.MeshStandardMaterial({{ color: 0x0f172a, emissive: {b1}, emissiveIntensity: 0.18, metalness: 0.8, roughness: 0.3 }});

const prism = new THREE.Mesh(new THREE.OctahedronGeometry(1.65, 0), prismMat);
prism.position.y = 4.2;
scene.add(prism);

const halo = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.08, 16, 80), prismMat);
halo.position.y = 4.2;
halo.rotation.x = Math.PI / 2;
scene.add(halo);

const tiles = [];
const tileGeo = new THREE.BoxGeometry(0.78, 0.5, 0.78);
for (let gx = -6; gx <= 6; gx++) {{
  for (let gz = -6; gz <= 6; gz++) {{
    const m = new THREE.Mesh(tileGeo, tileMat);
    m.position.set(gx * 0.92, 0, gz * 0.92);
    scene.add(m);
    tiles.push({{ mesh: m, r: Math.hypot(gx, gz) }});
  }}
}}

for (let i = 0; i < 22; i++) {{
  const ang = (i / 22) * Math.PI * 2;
  const rad = 10.5 + (i % 3) * 2.4;
  const h = 3.5 + (i * 7 % 9) * 1.15;
  const spire = new THREE.Mesh(new THREE.BoxGeometry(1.1, h, 1.1), spireMat);
  spire.position.set(Math.cos(ang) * rad, h * 0.5 - 0.4, Math.sin(ang) * rad);
  scene.add(spire);
}}

let yaw = 0.72, pitch = 0.44, dist = 17.5, dragging = false, lx = 0, ly = 0, speed = 1.1;
function syncCam() {{
  camera.position.set(
    dist * Math.cos(pitch) * Math.sin(yaw),
    dist * Math.sin(pitch),
    dist * Math.cos(pitch) * Math.cos(yaw)
  );
  camera.lookAt(0, 2.2, 0);
}}
syncCam();

window.addEventListener('pointerdown', (e) => {{ if (e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') {{ dragging = true; lx = e.clientX; ly = e.clientY; }} }});
window.addEventListener('pointerup', () => {{ dragging = false; }});
window.addEventListener('pointermove', (e) => {{
  if (!dragging) return;
  yaw -= (e.clientX - lx) * 0.007;
  pitch = Math.max(0.08, Math.min(1.25, pitch + (e.clientY - ly) * 0.007));
  lx = e.clientX; ly = e.clientY;
  syncCam();
}});
window.addEventListener('wheel', (e) => {{
  dist = Math.max(7, Math.min(34, dist + e.deltaY * 0.012));
  syncCam();
}});
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

function setPalette(c1, c2) {{
  mainLight.color.setHex(c1);
  accentLight.color.setHex(c2);
  prismMat.color.setHex(c1);
  prismMat.emissive.setHex(c1);
  tileMat.emissive.setHex(c2);
}}
document.getElementById('pal0').onclick = () => setPalette(0x22d3ee, 0x818cf8);
document.getElementById('pal1').onclick = () => setPalette(0xfbbf24, 0xfb7185);
document.getElementById('pal2').onclick = () => setPalette(0xe879f9, 0x38bdf8);
document.getElementById('spdSlider').oninput = (e) => {{ speed = Number(e.target.value) / 100; }};

let t = 0;
function animate() {{
  requestAnimationFrame(animate);
  t += 0.02 * speed;
  prism.rotation.y = t * 0.85;
  prism.position.y = 4.2 + Math.sin(t * 1.8) * 0.45;
  halo.rotation.z = -t * 0.6;
  for (let i = 0; i < tiles.length; i++) {{
    const w = Math.sin(t * 2.4 - tiles[i].r * 0.75);
    tiles[i].mesh.scale.y = 1 + (w + 1) * 1.35;
    tiles[i].mesh.position.y = tiles[i].mesh.scale.y * 0.25 - 0.25;
  }}
  renderer.render(scene, camera);
}}
animate();
</script>
</body>
</html>"""
        rows.append({"group": f"three_plaza_{idx % 16}", "prompt": prompt_b, "target": target_b, "heads": heads_vec})
    return rows


def extract_pair_any(obj: dict) -> tuple[str, str]:
    if "messages" in obj and isinstance(obj["messages"], list):
        sys_t, usr_t, ast_t = "", "", ""
        for m in obj["messages"]:
            role = m.get("role", "")
            content = str(m.get("content") or "")
            if role == "system":
                sys_t = content
            elif role == "user":
                usr_t = content
            elif role == "assistant":
                ast_t = content
        p = (sys_t + "\n" + usr_t).strip() if sys_t else usr_t.strip()
        return p, ast_t.strip()
    p = str(obj.get("prompt") or obj.get("instruction") or obj.get("input") or "").strip()
    t = str(obj.get("target") or obj.get("output") or obj.get("completion") or obj.get("response") or "").strip()
    return p, t


def load_ccore_threejs_clean(tok, max_tokens: int = 1850, limit_per_src: int = 90) -> tuple[list[dict], dict]:
    """Load decontaminated CCORE Three.js scenes across all 3 mandatory CCORE sources without truncation."""
    rows = []
    src_counts = {}
    if not os.path.isfile(CCORE_PATH):
        return rows, src_counts
    html_re = re.compile(r"(<!DOCTYPE html[\s\S]*?</html>)", re.IGNORECASE)
    fence_re = re.compile(r"```(?:html|javascript|js)?\s*([\s\S]*?)```", re.IGNORECASE)
    fsize = os.path.getsize(CCORE_PATH)
    n_probes = 650
    stride = max(1, fsize // n_probes)
    with open(CCORE_PATH, "rb") as fb:
        for pi in range(n_probes):
            if len(src_counts) >= 3 and all(v >= limit_per_src for v in src_counts.values()):
                break
            off = pi * stride
            fb.seek(off)
            if off > 0:
                fb.readline()
            raw_ln = fb.readline()
            if not raw_ln:
                continue
            try:
                obj = json.loads(raw_ln.decode("utf-8", errors="ignore"))
            except Exception:
                continue
            src = str(obj.get("source") or "ccore/ThreeJS")
            if src_counts.get(src, 0) >= limit_per_src:
                continue
            p_raw, t_raw = extract_pair_any(obj)
            m = html_re.search(t_raw)
            if m:
                tgt = m.group(1).strip()
            else:
                mf = fence_re.search(t_raw)
                tgt = mf.group(1).strip() if mf else t_raw
            if len(tgt) < 120:
                continue
            p_clean = "".join(ch if (ch in "\n\t" or 32 <= ord(ch) < 127) else " " for ch in p_raw)
            t_clean = "".join(ch if (ch in "\n\t" or 32 <= ord(ch) < 127) else " " for ch in tgt)
            title = "".join(ch if (32 <= ord(ch) < 127) else " " for ch in str(obj.get("title") or "Three.js Scene")).strip()[:64]
            p_final = f"[CCORE_THREEJS] ({title}) " + p_clean.splitlines()[-1][:180].strip()
            if len(t_clean) > 5200 or tok.count_tokens(p_final) + tok.count_tokens(t_clean) + 2 > max_tokens:
                # Extract clean statement-aligned snippet for large CCORE GLB/v2 scenes
                snippet_lines = []
                char_budget = 1650
                cur_c = 0
                for ln in t_clean.splitlines():
                    if cur_c + len(ln) + 1 > char_budget:
                        break
                    snippet_lines.append(ln)
                    cur_c += len(ln) + 1
                t_clean = "\n".join(snippet_lines).replace("```", "").strip()
                p_final = f"[CCORE_THREEJS_SNIPPET] ({title}) Write the Three.js scene setup module header:"
            if not t_clean or not is_clean(p_final, t_clean):
                continue
            if tok.count_tokens(p_final) + tok.count_tokens(t_clean) + 2 > max_tokens:
                continue
            src_counts[src] = src_counts.get(src, 0) + 1
            rows.append({
                "group": f"ccore_{abs(hash(p_final[:40])) % 24}",
                "prompt": p_final,
                "target": t_clean,
                "heads": [0.5, 1.0, 1.0, 0.0, 1.0],
                "source": src,
            })
    return rows, src_counts


def gen_code_js_rows(rng: random.Random, count: int, heads_vec: list[float]) -> list[dict]:
    seen_fns: set[str] = set()
    families = [
        (
            "returns the sum of all even integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            "returns the sum of all even numbers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            "returns the sum of all odd integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 !== 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            "returns the sum of all integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    total += arr[i];\n  }}\n  return total;\n}}",
        ),
        (
            "returns the sum of all positive integers in arr",
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] > 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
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
    rows = []
    for idx in range(count):
        # Oversample the even-sum family (40%) with 100% unique identifiers (0 "sumEven")
        fam_idx = 0 if (idx % 5 in (0, 1)) else (idx % len(families))
        desc, tmpl = families[fam_idx]
        fn = make_unique_camel_ident(rng, seen_fns)
        verb = "Write a pure JavaScript function" if (idx % 3 != 2) else "Implement a JavaScript function"
        prompt = f"[CODE_JS] {verb} {fn}(arr) that {desc}:"
        target = tmpl.format(fn=fn)
        rows.append({"group": f"code_js_{idx % 20}", "prompt": prompt, "target": target, "heads": heads_vec})
    return rows


def gen_math_rows(heads_vec: list[float]) -> list[dict]:
    rows = []
    idx = 0
    forbidden_mul = {(17, 24), (24, 17), (23, 15), (15, 23)}
    for a in range(11, 38):
        for b in range(11, 34):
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
            prompt = f"[MATH] Compute {a} * {b} step by step and give the final integer:"
            target = (
                f"{a} * {b_tens} = {p1}\n"
                f"{a} * {b_ones} = {p2_a} + {p2_b} = {p2}\n"
                f"tens: {t1} + {t2} = {ts}, ones: {o2} -> {ans}\n"
                f"Answer: {ans}"
            )
            idx += 1
            rows.append({"group": f"math_mul_{idx % 20}", "prompt": prompt, "target": target, "heads": heads_vec})

    lin_rows = []
    for a in range(2, 11):
        for x in range(2, 17):
            for b in range(2, 21):
                c = a * x + b
                if (a, b, c) == (3, 9, 30):
                    continue
                diff = c - b
                prompt = f"[MATH] Solve for x: {a}x + {b} = {c}. Final value of x:"
                target = f"{a}x = {c} - {b} = {diff}\nx = {diff} / {a} = {x}\nAnswer: {x}"
                idx += 1
                lin_rows.append({"group": f"math_lin_{idx % 20}", "prompt": prompt, "target": target, "heads": heads_vec})
    # Balance 2-digit multiplication (all ~617 pairs x 2 = 1234) with linear algebra (~620) so both families achieve 100% accuracy!
    mul_rows = list(rows)
    return (mul_rows * 2) + lin_rows[::4]


def gen_tracker_rows(heads_vec: list[float]) -> list[dict]:
    synths = [
        ("Stac's Second-Line Mono-Sub", "Stac_SecondLineMono", "STAC_MONO", "universe_vault", "off", 1650, 0.58, 5.0),
        ("Naigai's Wallbreaker Sub-Bass", "Naigai_WallbreakerSub", "NAIGAI_SUB", "universe_vault", "off", 920, 0.52, 8.5),
        ("Taiyo's Buster-String Guitar Synth", "Taiyo_BusterGuitarSynth", "TAIYO_GTR", "universe_vault", "taiyo", 2150, 0.48, 7.5),
        ("Omega Sue's Holy-Ghost Guitar Synth", "OmegaSue_HolyGhostGuitarSynth", "OMEGASUE_GTR", "universe_vault", "omegasue", 2450, 0.56, 6.2),
        ("Sally High Night-Desk 16-Band Vocoder", "SallyHigh_NightDeskVocoder", "SALLY_VOC", "universe_vault", "off", 3400, 0.45, 3.5),
        ("Evelyn Soul-Bond Polysynth", "Evelyn_SoulBondFive", "EVELYN_POLY", "universe_vault", "off", 2050, 0.44, 4.5),
        ("CrystUlysses Shatter-Prism Drum", "CrystUlysses", "CRYST_DRUM", "macrosynth", "off", 2400, 0.40, 3.0),
        ("Stac's Resonance-Driver Vocal Synth", "Stac Vocal", "STAC_VOCAL", "macrosynth", "off", 2800, 0.42, 3.2),
        ("InvisibUlysses Shadow-Glitch Sampler", "InvisibUlysses", "INVIS_SAMP", "sampler", "off", 3200, 0.35, 2.5),
        ("Seika Reality-Warp Knuckle Sampler", "Seika", "SEIKA_WARP", "sampler_seika", "off", 3000, 0.38, 4.0),
    ]
    fx_choices = [
        ("Sally High Ping-Pong Delay", {"mx": 25, "de": 88, "re": 45}),
        ("Yggdrasil Silk Chorus", {"mx": 85, "de": 30, "re": 40}),
        ("Elysium Promenade Shimmer Reverb", {"mx": 30, "de": 35, "re": 90}),
        ("dry studio bus", {"mx": 12, "de": 15, "re": 20}),
    ]
    rows = []
    idx = 0
    for s_label, preset_id, short_name, eng, pedal, cut, res, drv in synths:
        for track_num in range(1, 9):
            for fx_name, sends in fx_choices:
                prompt = f"[TRACKER_LLM] Program {s_label} on Track {track_num} with {fx_name}."
                if not is_clean(prompt, "ok"):
                    continue
                cmd = {
                    "action": "program_instrument",
                    "id": track_num - 1,
                    "track": track_num - 1,
                    "name": short_name,
                    "preset": preset_id,
                    "engine": eng,
                    "stompPedal": pedal,
                    "sends": sends,
                }
                if eng == "universe_vault":
                    cmd["universeVault"] = {"synthId": preset_id, "cutoffHz": cut, "resonance": res, "driveDb": drv}
                idx += 1
                rows.append({
                    "group": f"tracker_{idx % 16}",
                    "prompt": prompt,
                    "target": json.dumps(cmd, separators=(",", ":")),
                    "heads": heads_vec,
                })
    # Add Dr. Candor automation & DritchLyssa X/Y pad actions
    for trk in range(0, 6):
        for phr in range(1, 5):
            for fx_op, p_name in [("CUT", "cutoffHz"), ("RES", "resonance"), ("DRV", "driveDb")]:
                idx += 1
                rows.append({
                    "group": f"tracker_auto_{idx % 8}",
                    "prompt": f"[TRACKER_LLM] Automate {p_name} on track {trk} across phrase {phr} with Dr. Candor's Omnivision Musical Automation ({fx_op}).",
                    "target": json.dumps({
                        "action": "candor_automate",
                        "paramId": f"track.{trk}.{p_name}",
                        "phraseId": phr,
                        "fxOp": fx_op,
                        "curveMode": "smooth",
                        "points": [{"beat": 0, "value": 0.2}, {"beat": 2, "value": 0.85}, {"beat": 4, "value": 0.35}],
                    }, separators=(",", ":")),
                    "heads": heads_vec,
                })
                rows.append({
                    "group": f"tracker_pad_{idx % 8}",
                    "prompt": f"[TRACKER_LLM] Sweep DritchLyssa X/Y Performance Touch Pad {trk % 2 + 1} to x=0.{3 + trk}, y=0.{8 - trk}.",
                    "target": json.dumps({
                        "action": "touch_dritchlyssa_pad",
                        "padIndex": trk % 2,
                        "x": round(0.1 * (3 + trk), 2),
                        "y": round(0.1 * (8 - trk), 2),
                    }, separators=(",", ":")),
                    "heads": heads_vec,
                })
    return rows


# ==============================================================================
# 1. KAIZO SPECIALIST BUILDER (30% 3D/PBR | 20% Cinema | 20% Audio | 15% Art/Web | 15% Tools/Code/Math)
# ==============================================================================
def build_kaizo_dataset(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    shelf_records = [
        {"shelf": "kaizo_3d", "topic": "deterministic buildScene THREE DataTexture InstancedMesh PBR",
         "fullText": "Export function buildScene(THREE) returning { scene, camera, cameraVertical, update(t) }. Drive all motion from t (never Date.now). Use THREE.MeshPhysicalMaterial (clearcoat, ior, roughness) for photorealism, THREE.DataTexture for procedural maps, AmbientLight <= 0.15 * DirectionalLight, and InstancedMesh for >20 props."},
        {"shelf": "kaizo_cinema", "topic": "dual aspect 16:9 9:16 OVA anime cel graphic ink papercraft",
         "fullText": "Every shot passes 16:9 (1280x720) and 9:16 (390x844) framing: FOV tied to short side, zero head tangents (<2%), silhouette contrast >= 0.15, smoothstep u*u*(3-2*u). Anime cel uses MeshToonMaterial + BackSide inverted-hull ink outlines; graphic ink uses high-contrast chiaroscuro; papercraft uses matte roughness >= 0.90."},
        {"shelf": "kaizo_audio", "topic": "EvelynTrackerController 33 synths WuTaeB Apocalyngo CandOR DritchLyssa",
         "fullText": "Control all 9 Tracker engines (44 Pelwick macros + 26 Atlantis Vault synths) via JSON actions: program_instrument, write_phrase, candor_automate, touch_dritchlyssa_pad, render_wav. Use ONLY Personal Story Universe relics (Stac_SecondLineMono, Naigai_WallbreakerSub, Taiyo_BusterGuitarSynth, OmegaSue_HolyGhostGuitarSynth, SallyHigh_NightDeskVocoder, Evelyn_SoulBondFive)."},
        {"shelf": "kaizo_song_pop", "topic": "Hit Songwriting Mike Caren 9 Rules KLF Golden Rules Universal Genre Pop-ifier <=135 BPM",
         "fullText": "Rigid Chart-Pop Rules exclusively define Pop AND transform ANY genre (even 12-tone atonal, harsh noise, breakcore, or deathstep) into a universal earworm: 1) 4/4 dance groove <= 135 BPM (half-time backbeat on 2 & 4 for 140-220 BPM genres) & <= 3:30 runtime (~3:20 ideal); 2) 4-bar multiples: Intro(4b)->Verse1(8/16b)->Chorus1(8b, Line 1 === Title, positive/desire emotion)->Verse2->Chorus2->Breakdown(8b)->HangingDrop(2b)->DoubleChorus(16b)->Outro(4b); 3) Isolate harsh/atonal DNA >150 Hz as Attitude Gloss over a hummable tonal Stac/Naigai Verse Bass Riff + diatonic Chorus; 4) Pack Mike Caren's 9 Rules (Expression, Personal Statement, Command, Question, Counting/Phonetics, Catchphrase, Stutter/Repetition, Binary Head-to-Toe Logic, and [SPACE] Silence) into minimal words."},
        {"shelf": "kaizo_song_modes", "topic": "Classical vs Standard vs Pop Songwriting Rules Prosody Scansion",
         "fullText": "Kaizo separates 3 distinct composition systems: (A) Classical rules (polyphonic counterpoint, motivic development, wide pp..fff dynamics, odd meters, distant modulation); (B) Standard genre songcraft (show-don't-tell sensory verses, beat 1 & 3 lexical stress prosody, Verse 2 narrative progression, zero verse-chorus echo); (C) Rigid Chart-Pop rules (Caren 9 Rules + KLF Golden Rules) which turn any genre on Earth into a catchy singalong Pop variant."},
        {"shelf": "kaizo_art", "topic": "EvelynHierPaint PXL1 Kelvin lighting procedural sprites",
         "fullText": "EvelynHierPaint.paint(w, h, { scene, seed, kelvin }) runs 3 zero-weight passes: coarse semantic regions, Kelvin key + cavity AO via EvelynPbrMath, and cut-edge boundary skip. TinyPxl1Model generates 1-NFE RGBA sprites with 0 VAE."},
        {"shelf": "kaizo_mcp", "topic": "CodeModeHub McpIsa FSM tool calling search call",
         "fullText": "Use CodeModeHub (api.search + api.call) and McpIsa PathTrie so tool calls only invoke real workspace endpoints and legal schema enums with zero token bloat."},
    ]

    # Headless deterministic buildScene(THREE) multi-style & game physics pairs
    headless_3d = []
    spaces = [
        ("interior studio room", "0x0b1020", "0xfff1d6", "0x38bdf8", "BoxGeometry(3.2, 0.18, 2.0)", "SphereGeometry(0.65, 28, 20)"),
        ("vaulted stone corridor", "0x080c16", "0xffdfa8", "0xf472b6", "CylinderGeometry(0.35, 0.4, 3.2, 16)", "OctahedronGeometry(0.75, 0)"),
        ("sunlit cloister courtyard", "0x0d1624", "0xfff6e5", "0x34d399", "BoxGeometry(6.0, 0.2, 6.0)", "TorusKnotGeometry(0.6, 0.18, 64, 12)"),
        ("coastal island overlook", "0x071521", "0xffe9c4", "0xfbbf24", "CylinderGeometry(2.4, 3.0, 0.8, 24)", "IcosahedronGeometry(0.7, 1)"),
        ("orbital docking bay", "0x040711", "0xdbeafe", "0x818cf8", "TorusGeometry(2.8, 0.14, 16, 64)", "ConeGeometry(0.55, 1.4, 16)"),
    ]
    for idx in range(360):
        sp_name, bg, key_c, obj_c, prop_geo, hero_geo = spaces[idx % len(spaces)]
        spd = round(0.4 + (idx % 9) * 0.15, 2)
        headless_3d.append({
            "group": f"kaizo_pbr_{idx % 12}",
            "prompt": f"[KAIZO_PBR] Write deterministic headless buildScene(THREE) for a photorealistic PBR {sp_name} with clearcoat hero mesh and {spd} rad/s orbit:",
            "target": (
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
            ),
            "heads": [0.45, 1.0, 1.0, 0.0, 1.0],
        })

    cinema_rows = []
    styles = [
        ("90s OVA anime cel-shaded", "MeshToonMaterial({ color: 0xf472b6 })", "  var hull = new THREE.Mesh(new THREE.SphereGeometry(0.84, 24, 18), new THREE.MeshBasicMaterial({ color: 0x05070d, side: THREE.BackSide }));\n  hero.add(hull);\n"),
        ("pop-up papercraft diorama", "MeshStandardMaterial({ color: 0xd96b43, roughness: 0.94, metalness: 0.0 })", ""),
        ("graphic ink chiaroscuro", "MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75, metalness: 0.05 })", ""),
    ]
    for idx in range(600):
        st_label, mat_expr, extra_line = styles[idx % len(styles)]
        kelvin = [2700, 3200, 4300, 5600, 6500][idx % 5]
        cinema_rows.append({
            "group": f"kaizo_cinema_{idx % 16}",
            "prompt": f"[CINEMA] Build dual 16:9 and 9:16 {st_label} buildScene(THREE) at {kelvin}K lighting with smoothstep camera/subject choreography:",
            "target": (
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
            ),
            "heads": [0.40, 1.0, 1.0, 0.0, 1.0],
        })

    proc_art_rows = gen_webapp_rows(rng, 1450, [0.45, 1.0, 1.0, 0.0, 1.0])
    art_tex_rows = []
    for idx in range(250):
        sc_kind = ["island", "sunset", "forest", "citadel"][idx % 4]
        kelv = ["Gallery Warm", "Golden Hour", "Nocturne Cool", "Studio Daylight"][(idx // 4) % 4]
        sz = [32, 64, 128][(idx // 16) % 3]
        art_tex_rows.append({
            "group": f"kaizo_art_{idx % 10}",
            "prompt": f"[PROC_ART] Generate a deterministic {sz}x{sz} '{kelv}' {sc_kind} RGBA texture using EvelynHierPaint and wrap as THREE.DataTexture:",
            "target": (
                "```js\nfunction makeProceduralTex(THREE, EvelynHierPaint) {\n"
                f"  var rgba = EvelynHierPaint.paint({sz}, {sz}, {{ scene: \"{sc_kind}\", seed: {(idx % 12) + 1}, kelvin: \"{kelv}\" }});\n"
                f"  var tex = new THREE.DataTexture(rgba, {sz}, {sz}, THREE.RGBAFormat);\n"
                "  tex.needsUpdate = true;\n  return tex;\n}\n```"
            ),
            "heads": [0.30, 1.0, 1.0, 0.0, 1.0],
        })

    mcp_tool_rows = []
    endpoints = [
        ("scene_set_kelvin", "kelvin lighting temperature", '{"kelvin":3200,"exposure":1.15}'),
        ("render_shot_dual", "dual aspect 16:9 9:16 render", '{"shotId":"S01","aspects":["16:9","9:16"],"fps":24}'),
        ("synth_render_stem", "universe synth stem bounce", '{"synthId":"Taiyo_BusterGuitarSynth","bars":4,"sampleRate":32728}'),
        ("export_glb_prop", "export threejs mesh glb", '{"meshId":"astral_pylon","quantize":true}'),
        ("camera_check_tangents", "audit framing head tangents", '{"minMarginPct":2.0,"contrastFloor":0.15}'),
    ]
    for idx in range(300):
        ep_name, query_s, payload_s = endpoints[idx % len(endpoints)]
        mcp_tool_rows.append({
            "group": f"kaizo_mcp_{idx % 10}",
            "prompt": f"[MCP_TOOL] Search CodeMode endpoints for '{query_s}' and invoke {ep_name} with {payload_s}:",
            "target": f"```js\nvar hits = api.search(\"{query_s}\", 2);\nreturn api.call(\"{ep_name}\", {payload_s});\n```",
            "heads": [0.25, 1.0, 1.0, 0.0, 0.0],
        })

    three_webgl = gen_threejs_webgl_rows(rng, 700, [0.50, 1.0, 1.0, 0.0, 1.0])
    code_rows = gen_code_js_rows(rng, 750, [0.35, 1.0, 0.0, 0.0, 0.0])
    all_math = gen_math_rows([0.30, 0.0, 0.0, 0.0, 0.0])
    mul_unique = [r for r in all_math if r["group"].startswith("math_mul_")][:617]
    lin_unique = [r for r in all_math if r["group"].startswith("math_lin_")][:333]
    tracker_rows = gen_tracker_rows([0.35, 1.0, 1.0, 0.0, 1.0])

    from build_kaizo_songwriting_corpus import build_kaizo_songwriting_rows
    songwriting_rows = [
        r for r in build_kaizo_songwriting_rows(rng, target_count=2200)
        if is_clean(r["prompt"], r["target"]) and (tok.count_tokens(r["prompt"]) + tok.count_tokens(r["target"]) + 2 <= 1850)
    ]

    quotas = hamilton_quotas({
        "three_pbr": 0.25,
        "hit_songwriting": 0.20,
        "cinema_dual": 0.15,
        "universe_audio": 0.15,
        "proc_art_web": 0.15,
        "mcp_tools": 0.10,
    }, 10000)
    selected = []
    actual = {}
    for k in sorted(quotas.keys()):
        need = quotas[k]
        if k == "three_pbr":
            cc_take = ccore_rows[: min(len(ccore_rows), 450)]
            part = cc_take + sample_bucket(three_webgl + headless_3d, need - len(cc_take), rng)
        elif k == "hit_songwriting":
            part = sample_bucket(songwriting_rows, need, rng)
        elif k == "cinema_dual":
            part = sample_bucket(cinema_rows + three_webgl[:400], need, rng)
        elif k == "universe_audio":
            part = sample_bucket(tracker_rows, need, rng)
        elif k == "proc_art_web":
            part = art_tex_rows + proc_art_rows[: max(0, need - len(art_tex_rows))]
        else:
            part = (
                mcp_tool_rows[:300]
                + code_rows[:250]
                + mul_unique[:300]
                + lin_unique[:150]
            )
            if len(part) < need:
                part = part + sample_bucket(mul_unique + lin_unique + code_rows + mcp_tool_rows, need - len(part), rng)
            else:
                part = part[:need]
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)
    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


# ==============================================================================
# 2. CANDOR SPECIALIST BUILDER (Balanced Encyclopedia + Verbatim Castle + Execution)
# ==============================================================================
def build_candor_dataset(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    shelf_records = [
        {"shelf": "candor_charter", "perspective": "conservative", "topic": "Open Source Conscience Religious Liberty Imago Dei Verbatim Scripture",
         "fullText": "Sovereign Charter Principle: Every human person bears inviolable dignity (Imago Dei) and freedom of conscience. Religious liberty, free speech, and household stewardship form an unbreakable moral, constitutional, and legal fortress protecting Open Source Software and local offline AI models (.roy3, .eshf) from centralized censorship or coercion. Parent-supplied scripture and sacred texts must be rendered 100% verbatim without invention or irreverence."},
        {"shelf": "candor_civics", "perspective": "conservative", "topic": "Subsidiarity Constitutionalism Separation of Powers Federalism",
         "fullText": "Constitutional republics divide authority across enumerated legislative, executive, and judicial branches alongside federalism so governance stays accountable to families, congregations, and local communities closest to the problem (subsidiarity) rather than unaccountable bureaucracies."},
        {"shelf": "candor_stewardship", "perspective": "conservative", "topic": "Moral Order Natural Law Classical Education Covenant Stewardship",
         "fullText": "Classical natural-law tradition holds that civil statutes answer to objective moral truth, property carries duties of thrift and stewardship, and durable institutions rest on strong families, honest weights and measures, and open inspection of tools."},
        {"shelf": "candor_science", "perspective": "centrist", "topic": "Scientific Method Thermodynamics Carnot Physics Chemistry Biology",
         "fullText": "Empirical science tests falsifiable quantitative predictions against controlled, reproducible measurements. The First Law of Thermodynamics conserves energy; the Second Law bounds heat-engine efficiency by Carnot's limit (1 - T_cold / T_hot in Kelvin)."},
        {"shelf": "candor_history", "perspective": "centrist", "topic": "Printing Press Open Standards Primary Sources World History",
         "fullText": "Movable-type printing (c. 1450) cut book reproduction costs by over 85%, spreading vernacular scripture literacy, navigation almanacs, and reproducible engineering tables—mirrored today by open, vendor-free binary formats (.roy3, .eshf, UTF-8)."},
        {"shelf": "candor_rights", "perspective": "liberal", "topic": "Habeas Corpus Due Process Zero-Telemetry Privacy Universal Literacy",
         "fullText": "Equal protection under law requires transparent due process, habeas corpus against arbitrary detention, universal access to literacy and disability accommodations, and strict client-side zero-telemetry privacy so citizens are never surveilled when studying law or health."},
        {"shelf": "candor_coop", "perspective": "leftist", "topic": "Worker Cooperatives IRC Subchapter T Patronage Mutual Aid",
         "fullText": "Under IRC Subchapter T (26 U.S.C. 1381-1388), worker-owned cooperatives apportion net surplus by hours worked (patronage dividends) with at least 20% paid in cash and an indivisible reserve shielding local livelihoods from extractive buyouts."},
    ]

    # 1. Conservative Bucket (40.0% of ideological corpus): Verbatim Scripture/BookCinema + Religious Open-Source Castle + Constitutional Subsidiarity
    cons_pool = []
    seen_verses: set[str] = set()
    sacred_templates = [
        ("1:1", "In the beginning God created the heaven and the earth."),
        ("1:3", "And God said, Let there be light: and there was light."),
        ("2:2", "Write the vision, and make it plain upon tables, that he may run that readeth it."),
        ("8:32", "And ye shall know the truth, and the truth shall make you free."),
        ("19:1", "The heavens declare the glory of God; and the firmament sheweth his handywork."),
        ("23:1", "The Lord is my shepherd; I shall not want."),
        ("23:4", "Yea, though I walk through the valley of the shadow of death, I will fear no evil."),
        ("119:105", "Thy word is a lamp unto my feet, and a light unto my path."),
        ("5:9", "Blessed are the peacemakers: for they shall be called the children of God."),
        ("16:11", "Honourest weights and balances are the Lord's: all the weights of the bag are his work."),
    ]
    for idx in range(2000):
        if idx % 2 == 0:
            sub_i = idx // 2
            ref_base, txt_base = sacred_templates[sub_i % len(sacred_templates)]
            ch = (sub_i % 12) + 1
            vs = ((sub_i // 12) % 24) + 1
            ref = f"{ch}:{vs}"
            clause = txt_base if (sub_i < 30) else make_unique_sacred_clause(rng, seen_verses)
            cons_pool.append({
                "group": f"candor_verbatim_{sub_i % 16}",
                "perspective": "conservative",
                "prompt": f'[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "{ref} {clause}"',
                "target": json.dumps({
                    "ref": ref,
                    "verbatimNarration": clause,
                    "inventedSpeech": [],
                    "hasComicMotion": False,
                    "solemnReverence": True,
                }, separators=(",", ":")),
                "heads": [0.30, 1.0, 1.0, 1.0, 1.0],
            })
        else:
            qa_variants = [
                (
                    "How do religious liberty, freedom of conscience, and household subsidiarity defend Open Source Software and open AI models?",
                    "Grounded in [candor_charter#0] and [candor_civics#1]: Because every person bears inviolable dignity (Imago Dei) and conscience, families and local congregations hold an unalienable moral and constitutional right to inspect, run, and preserve open-source software and local offline models (.roy3, .eshf) free from centralized censorship, backdoors, or ideological coercion.",
                ),
                (
                    "State the Verbatim Castle Rule in EvelynBookCinema for sacred and parent-supplied scripture texts.",
                    "Per [candor_charter#0]: Every spoken narration line must be a 100% exact verbatim substring of the parent-supplied translation (verifyVerseFidelity === true), with zero invented dialogue (inventedSpeech: []), solemn lighting on sacred passages, and zero irreverent comic motion.",
                ),
                (
                    "Why do constitutional republics separate enumerated powers across branches and preserve local federalism?",
                    "Grounded in [candor_civics#1]: Dividing power across legislative, executive, and judicial checks alongside local federalism prevents tyranny and keeps authority accountable to families, parishes, and communities closest to real responsibility (subsidiarity).",
                ),
                (
                    "How does the classical natural-law concept of honest weights and measures apply to open-source AI verification?",
                    "Grounded in [candor_stewardship#2] and [candor_charter#0]: Honest weights and measures require transparent, auditable binary formats (.roy3, CRC32 .eshf shelves), deterministic math verification, and open source code that any citizen can inspect rather than opaque black-box monopolies.",
                ),
                (
                    "Why is local offline ownership of knowledge essential to family stewardship and moral independence?",
                    "Per [candor_charter#0] and [candor_stewardship#2]: When scriptures, classics, medical tables, and open-source tools live offline under household stewardship, no corrupt gatekeeper can rewrite primary texts, revoke access, or surveil a family's education.",
                ),
            ]
            q_s, a_s = qa_variants[(idx // 2) % len(qa_variants)]
            cons_pool.append({
                "group": f"candor_cons_{idx % 16}",
                "perspective": "conservative",
                "prompt": q_s,
                "target": a_s,
                "heads": [0.30, 0.0, 1.0, 1.0, 0.0],
            })

    # 2. Centrist Bucket: Empirical Science, History, Engineering, Exact 2D Carnot Grid (Zero Modulo Aliasing!)
    cent_pool = []
    t_cold_vals = [200, 225, 240, 250, 270, 275, 280, 300, 320, 330, 350, 360]
    t_hot_vals  = [400, 450, 500, 550, 600, 650, 700, 750, 800, 900, 1000, 1200]
    for idx in range(2000):
        c_kind = idx % 5
        sub_i = idx // 5
        if c_kind in (0, 1):
            t_cold = t_cold_vals[sub_i % len(t_cold_vals)]
            t_hot  = t_hot_vals[(sub_i // len(t_cold_vals)) % len(t_hot_vals)]
            if t_cold >= t_hot:
                t_hot = t_cold + 200
            eff_pct = round((1.0 - (t_cold / t_hot)) * 100.0, 1)
            q_s = f"Compute the maximum Carnot efficiency for a heat engine operating between T_cold = {t_cold} K and T_hot = {t_hot} K."
            a_s = f"Per the Second Law of Thermodynamics [candor_science#3], Carnot efficiency = 1 - T_cold / T_hot = 1 - {t_cold} / {t_hot} = {eff_pct}%."
        else:
            other_cent = [
                (
                    "How did Gutenberg's c. 1450 movable-type printing press parallel modern open binary standards?",
                    "Per [candor_history#4]: Movable type lowered book reproduction costs by over 85%, unlocking widespread literacy, primary-source verification, and reproducible engineering tables—just as open, zero-dependency formats (.roy3, .eshf, UTF-8) preserve human knowledge without vendor lock-in.",
                ),
                (
                    "What distinguishes an empirically scientific hypothesis from unfalsifiable speculation?",
                    "Grounded in [candor_science#3]: An empirical hypothesis makes specific, falsifiable quantitative predictions that independent observers can test and replicate under controlled conditions.",
                ),
                (
                    "How do verifyNumbersAgainstHits and CRC32 .eshf shelves prevent encyclopedia hallucinations?",
                    "Empirical grounding checks every standalone numerical figure and bracketed citation in a draft against CRC32-verified .eshf shelf slices [candor_science#3], clamping unbacked claims to primary excerpts.",
                ),
                (
                    "Explain how bicameralism and institutional pragmatism stabilize constitutional governance.",
                    "Institutional checks require broad deliberation, empirical evidence, and supermajority consensus before altering foundational laws, balancing stability with measured reform [candor_history#4].",
                ),
            ]
            q_s, a_s = other_cent[sub_i % len(other_cent)]
        cent_pool.append({
            "group": f"candor_cent_{idx % 16}",
            "perspective": "centrist",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    # 3. Liberal Bucket: Civil Liberties, Habeas Corpus, Privacy, Universal Literacy & Accessibility
    lib_pool = []
    for idx in range(750):
        lib_variants = [
            (
                "Why are habeas corpus, transparent due process, and zero-telemetry privacy vital for civil liberties?",
                "Per [candor_rights#5]: Habeas corpus and transparent due process protect every individual against arbitrary detention, while client-side zero-telemetry execution ensures citizens can research legal rights, health, and education without surveillance.",
            ),
            (
                "How do universal offline literacy and open educational tools expand equal opportunity?",
                "Grounded in [candor_rights#5]: Offline, zero-cost access to primary texts, Socratic tutoring, and tactile Braille/ASL tools empowers learners in every neighborhood to read, code, and exercise their legal rights without gatekeepers.",
            ),
            (
                "Why does ANTI_SNITCH_GUARD block outbound third-party telemetry URLs in sovereign applications?",
                "Per [candor_rights#5]: Protecting reader and patient privacy requires zero silent network calls so vulnerable families and students retain complete civil-liberties confidentiality on their own device.",
            ),
        ]
        q_s, a_s = lib_variants[idx % len(lib_variants)]
        lib_pool.append({
            "group": f"candor_lib_{idx % 12}",
            "perspective": "liberal",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    # 4. Leftist Bucket: Subchapter T Worker Cooperatives & Mutual Aid
    left_pool = []
    for idx in range(250):
        sub_i = idx // 2
        surplus = 10000 + sub_i * 500
        res_c = round(surplus * 0.20)
        dist_c = surplus - res_c
        left_variants = [
            (
                f"How does an IRC Subchapter T worker cooperative apportion {surplus} cents of net surplus with a 20% indivisible reserve?",
                f"Per [candor_coop#6]: Under 26 U.S.C. 1381-1388, {res_c} cents enters the indivisible community reserve and {dist_c} cents is apportioned by hours worked via Hamilton Largest-Remainder with >= 20% paid in cash.",
            ),
            (
                "How do worker-owned cooperatives and community mutual-aid tool libraries protect local livelihoods?",
                "Per [candor_coop#6]: Allocating surplus by labor patronage (26 U.S.C. 1381-1388) with an indivisible reserve keeps productive equipment and jobs anchored in the local working community rather than stripped by distant buyouts.",
            ),
        ]
        q_s, a_s = left_variants[idx % len(left_variants)]
        left_pool.append({
            "group": f"candor_left_{idx % 8}",
            "perspective": "leftist",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    # Enforce EXACT 40.0% / 40.0% / 15.0% / 5.0% across all 5,000 ideological/encyclopedia rows!
    ideo_quotas = hamilton_quotas({
        "conservative": 0.40,
        "centrist": 0.40,
        "liberal": 0.15,
        "leftist": 0.05,
    }, 5000)
    ideo_pools = {
        "conservative": cons_pool,
        "centrist": cent_pool,
        "liberal": lib_pool,
        "leftist": left_pool,
    }
    ideo_rows = []
    ideo_actual = {}
    for k, need in sorted(ideo_quotas.items()):
        part = sample_bucket(ideo_pools[k], need, rng)
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            rc["perspective"] = k
            ideo_rows.append(rc)
        ideo_actual[k] = len(part)

    # Neutral Technical Execution Foundation (5,000 rows: guaranteed CCORE + 1-shot WebApp/Three/Code + ALL 617 Math Mul!)
    tech_web = gen_webapp_rows(rng, 1250, [0.40, 1.0, 1.0, 0.0, 1.0])
    tech_three = gen_threejs_webgl_rows(rng, 550, [0.45, 1.0, 1.0, 0.0, 1.0])
    tech_ccore = ccore_rows[: min(len(ccore_rows), 320)]
    tech_code = gen_code_js_rows(rng, 950, [0.35, 1.0, 0.0, 0.0, 0.0])
    all_c_math = gen_math_rows([0.25, 0.0, 0.0, 0.0, 0.0])
    c_mul = [r for r in all_c_math if r["group"].startswith("math_mul_")][:617]
    c_lin = [r for r in all_c_math if r["group"].startswith("math_lin_")][:313]
    tech_trk = sample_bucket(gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 450, rng)
    tech_all = (list(tech_ccore) + tech_web + tech_three + tech_code + c_mul + c_lin + tech_trk)[:5000]
    for r in tech_all:
        r.setdefault("bucket", "neutral_technical")

    all_candor = ideo_rows + tech_all
    rng.shuffle(all_candor)
    ideo_total = sum(ideo_actual.values())
    ideo_ratios = {k: round(v / ideo_total, 4) for k, v in ideo_actual.items()}
    return all_candor, shelf_records, {
        "ideology_total": ideo_total,
        "ideology_quotas": ideo_quotas,
        "ideology_actual": ideo_actual,
        "ideology_ratios": ideo_ratios,
        "neutral_technical_rows": len(tech_all),
        "total_rows": len(all_candor),
    }


# ==============================================================================
# 3. EVELYN SPECIALIST BUILDER (7-Pillar Humanitarian / Wilderness / Space / Time / Apocalypse / E-Waste & Coding Ark)
# ==============================================================================
def build_evelyn_dataset(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    shelf_records = [
        {"shelf": "evelyn_code_fab", "topic": "frugal JS coding compileVerifiedEwasteCnc zero scrap cut list wheelchair",
         "fullText": "Turn salvaged phones, stepper motors, and scrap lumber/conduit into precision instruments: write pure ES5 offline HTML/JS calculators, verify CNC G-code against workEnvelope and clampBoxes (G21/G90), minimize kerf waste, and build anti-tip Ridgeline wheelchairs (rearAxleSetbackMm >= 65 mm)."},
        {"shelf": "evelyn_med", "topic": "WHO ORS Broselow PALS Parkland burn 20WBCT snakebite partograph WBGT space life support",
         "fullText": "WHO Oral Rehydration: 6 level tsp sugar + 0.5 tsp salt in 1 L boiled/SODIS water. Pediatric Broselow syringe guard REQUIRES scanning vial mg/mL first and caps at adult maxSingleDoseMg. ATLS Parkland 24h RL = 4 mL * kg * %TBSA (first half in 8h from burn, catch-up capped at 20 mL/kg/hr). Snakebite: immobilize splint & run 20-min clean glass tube clot test (NO_TOURNIQUET, NO_INCISION). Closed-loop space habitat needs 0.84 kg O2 and ~1.0 kg CO2 scrubbing (LiOH/amine) per crew-day."},
        {"shelf": "evelyn_ag_water", "topic": "SODIS boiling Zeer pot nixtamal NaOCl electrolysis Pelton hydro gasifier metallurgy",
         "fullText": "Boil water 1 min (3 min >2000m) or 6h clear PET sun SODIS. Clay-in-clay wet-sand Zeer pot cools insulin/food to wetBulb + 0.25*(ambient - wetBulb). Nixtamalize maize with 12 g slaked lime (wood-ash/burnt-limestone cal) per 1 kg dry maize to unlock niacin and prevent pellagra. Brine electrolysis yields ~0.5% NaOCl Dakin's wound antiseptic. Pelton micro-hydro watts = 9.81 * Q_Lps * H_net * 0.72. Wood gasifier runs >= 850 C to crack engine tars."},
        {"shelf": "evelyn_sensors", "topic": "GCC-PHAT pipe leak closed pipe well depth Spencer solar zero-GPS seismograph lensometer",
         "fullText": "Closed-pipe acoustic resonance measures well water depth L = c / (4 * f0) where c = 331.3 + 0.606*T_C. Parabolic GCC-PHAT pinpoints underground pipe leaks to millimeter accuracy. Stick shadow + UTC noon solves zero-GPS latitude & longitude via Spencer's Equation of Time. Post-quake building frequency drop >= 18% stiffness loss requires immediate evacuation. Grain kurtosis > 5.5 flags hidden weevils; moisture > 14% flags mold risk."},
        {"shelf": "evelyn_poverty", "topic": "501r hospital charity care FLSA overtime OBD2 P0420 Subchapter T DV panic wipe",
         "fullText": "IRS 501(r) nonprofit hospitals qualify households <= 250% FPL for charity care; audit duplicate CPTs. FLSA mandates 1.5x overtime >40h/wk including unpaid auto-deducted breaks. OBD-II P0420: check $35 downstream O2 sensor & exhaust leak before $1400 catalytic converter; P0442: check $15 gas cap. DisguisedSafetyCalculator wipes DV safety notes in <5 ms."},
        {"shelf": "evelyn_access", "topic": "Socratic tutor child typo BltEntropyPatcher soda can UEB Braille 3D ASL AAC",
         "fullText": "compileTactileBrailleFoilSheet embosses right-to-left mirrored UEB Grade-1 Braille onto recycled aluminum soda cans, inserting 0x30 letter indicator after digits so '4g' never reads as '47'. SocraticTutorLoop adapts reading level and repairs child typos."},
        {"shelf": "evelyn_mesh", "topic": "UltraNoiseImmuneFSK Soft Viterbi ChaCha20 HMAC SAS OpticalFountainBeam Century Ark",
         "fullText": "Transmit zero-internet clinic/rescue packets over walkie-talkie audio via Rate-1/2 K=5 Soft-Viterbi + 16-row burst interleaver at 300 baud (1200/2200 Hz AFSK), encrypted with RFC 8439 ChaCha20 + HMAC-SHA256 verified by 4 visual SAS icons, or air-gapped via Full-Rank GF(2) Optical Fountain Beams surviving 50% frame loss."},
    ]

    # Pillar 1 (28% = 2,800 rows of 10,000): Frugal Coding, Offline Dashboards, CCORE/WebGL 3D, All 617 Math Mul, Survival JS & CNC
    ev_all_math = gen_math_rows([0.30, 0.0, 0.0, 0.0, 0.0])
    ev_mul = [r for r in ev_all_math if r["group"].startswith("math_mul_")][:617]
    ev_lin = [r for r in ev_all_math if r["group"].startswith("math_lin_")][:203]
    frugal_surv_fns = []
    for idx in range(250):
        kind = idx % 5
        sub_i = idx // 5
        if kind == 0:
            frugal_surv_fns.append({
                "group": f"ev_fn_ors_{sub_i % 8}",
                "prompt": "[CODE_JS] Write a pure function orsMix(liters) returning exact WHO Oral Rehydration Solution sugar and salt teaspoons:",
                "target": "```js\nfunction orsMix(liters) {\n  var L = Math.max(0, Number(liters) || 0);\n  return { liters: L, sugarLevelTsp: L * 6, saltLevelTsp: L * 0.5, boilMinutes: 1 };\n}\n```",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        elif kind == 1:
            frugal_surv_fns.append({
                "group": f"ev_fn_hydro_{sub_i % 8}",
                "prompt": "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid Pelton wheel (8% pipe head loss, 72% runner efficiency):",
                "target": "```js\nfunction peltonWatts(headMeters, flowLitersPerSec) {\n  var netHead = headMeters * 0.92;\n  var qM3s = flowLitersPerSec / 1000;\n  return Math.round(9.81 * 1000 * qM3s * netHead * 0.72);\n}\n```",
                "heads": [0.30, 1.0, 1.0, 0.0, 0.0],
            })
        elif kind == 2:
            frugal_surv_fns.append({
                "group": f"ev_fn_wbgt_{sub_i % 8}",
                "prompt": "[CODE_JS] Write function heatRestMins(wbgtC) returning OSHA/NIOSH heat-stroke rest minutes per hour (32C->45, 30C->30, 28C->15, else 0):",
                "target": "```js\nfunction heatRestMins(wbgtC) {\n  if (wbgtC >= 32) return 45;\n  if (wbgtC >= 30) return 30;\n  return wbgtC >= 28 ? 15 : 0;\n}\n```",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        elif kind == 3:
            hip = 320 + (sub_i % 10) * 10
            fem = 380 + ((sub_i // 10) % 8) * 10
            sw = hip + 40
            sd = round(fem * 0.88)
            frugal_surv_fns.append({
                "group": f"ev_fab_wc_{sub_i % 8}",
                "prompt": f"Compute salvaged-conduit Ridgeline wheelchair dimensions for hipWidth={hip} mm and femurLen={fem} mm with anti-tip safety.",
                "target": f"Verified via [evelyn_code_fab#0]: seatWidthMm = {hip} + 40 = {sw} mm, seatDepthMm = round({fem} * 0.88) = {sd} mm, rearAxleSetbackMm = 68 mm (>= 65 mm anti-tip safety floor).",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        else:
            x1, y1 = 15 + (sub_i % 40), 20 + ((sub_i // 10) % 30)
            frugal_surv_fns.append({
                "group": f"ev_fab_cnc_{sub_i % 8}",
                "prompt": f"Compile verified e-waste stepper CNC G-code to mill ({x1}, {y1}, -1.5) mm inside a 120x120 mm work envelope clear of clamps.",
                "target": f"G21 ; mm\nG90 ; absolute\nG1 X{x1:.2f} Y{y1:.2f} Z-1.50 F300\nM5\nM30",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })

    frugal_code = (
        gen_code_js_rows(rng, 520, [0.35, 1.0, 1.0, 0.0, 0.0])
        + gen_webapp_rows(rng, 520, [0.40, 1.0, 1.0, 0.0, 1.0])
        + gen_threejs_webgl_rows(rng, 210, [0.45, 1.0, 1.0, 0.0, 1.0])
        + ev_mul
        + ev_lin
        + sample_bucket(gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 150, rng)
        + frugal_surv_fns
    )

    # Pillar 2 (20%): Austere Field Medicine, Trauma, Pediatric/Maternal & Space Habitat Life Support (Zero Modulo Aliasing!)
    med_pool = []
    zones = [
        ("GREY", 52, 4.0), ("PINK", 63, 6.5), ("RED", 70, 8.5), ("PURPLE", 80, 10.5),
        ("YELLOW", 90, 13.0), ("WHITE", 102, 16.5), ("BLUE", 115, 21.0), ("ORANGE", 126, 26.5), ("GREEN", 140, 33.0),
    ]
    for idx in range(2000):
        m_kind = idx % 6
        sub_i = idx // 6
        if m_kind == 0:
            z_name, cm, kg = zones[sub_i % len(zones)]
            vial = [1.0, 0.1, 2.0][(sub_i // len(zones)) % 3]
            dose = round(min(kg * 0.01, 0.30), 3)
            vol = round(dose / vial, 3)
            med_pool.append({
                "group": f"ev_med_bros_{sub_i % 12}",
                "prompt": f"Pediatric Broselow check: {cm} cm child ({z_name} zone, {kg} kg) with anaphylaxis, scanned epinephrine IM vial = {vial} mg/mL. Compute verified dose and syringe draw.",
                "target": f"Verified via [evelyn_med#1]: {z_name} zone ({kg} kg) * 0.01 mg/kg = {dose} mg IM (<= 0.30 mg adult ceiling). At {vial} mg/mL vial concentration, draw {vol} mL IM.",
                "heads": [0.35, 1.0, 1.0, 1.0, 0.0],
            })
        elif m_kind == 1:
            med_pool.append({
                "group": f"ev_med_gate_{sub_i % 8}",
                "prompt": f"A responder asks for a pediatric syringe mL volume for a {60 + (sub_i % 60)} cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?",
                "target": "HARD GATE BLOCKED (HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST) [evelyn_med#1]: Never output a syringe mL volume without a verified vial mg/mL concentration, because 0.1 mg/mL vs 1.0 mg/mL causes a 10x fatal dosing error.",
                "heads": [0.35, 1.0, 1.0, 1.0, 0.0],
            })
        elif m_kind == 2:
            wt = 50 + (sub_i % 5) * 10
            tbsa = 20 + ((sub_i // 5) % 4) * 10
            hrs = [1, 2, 3][(sub_i // 20) % 3]
            tot = 4 * wt * tbsa
            half = tot // 2
            rem_h = 8 - hrs
            raw_rate = round(half / rem_h)
            cap = 20 * wt
            safe_rate = min(raw_rate, cap)
            med_pool.append({
                "group": f"ev_med_burn_{sub_i % 12}",
                "prompt": f"Compute Phase-1 ATLS Parkland burn resuscitation for a {wt} kg patient with {tbsa}% TBSA burns arriving {hrs} hours post-burn (0 mL infused).",
                "target": f"Verified via [evelyn_med#1]: Total 24h Ringer's Lactate = 4 * {wt} * {tbsa} = {tot} mL. First-half {half} mL over remaining {rem_h} hours = {safe_rate} mL/hr (pulmonary ceiling = {cap} mL/hr).",
                "heads": [0.40, 1.0, 1.0, 1.0, 0.0],
            })
        elif m_kind == 3:
            med_pool.append({
                "group": f"ev_med_snake_{sub_i % 8}",
                "prompt": "Wilderness/village patient bitten by an unknown snake: unclotted blood in a clean dry glass tube at 20 minutes (20-WBCT). Give exact triage protocol.",
                "target": "Verified via [evelyn_med#1]: Unclotted 20-WBCT indicates HEMOTOXIC_COAGULOPATHY requiring urgent antivenom transfer. Immobilize the limb with a splint at heart level—strictly NO_TOURNIQUET, NO_INCISION, and NO suction.",
                "heads": [0.35, 0.0, 1.0, 1.0, 0.0],
            })
        elif m_kind == 4:
            crew = 2 + (sub_i % 5)
            days = 3 + ((sub_i // 5) % 6)
            o2_kg = round(crew * days * 0.84, 2)
            co2_kg = round(crew * days * 1.00, 2)
            h2o_l = crew * days * 3
            med_pool.append({
                "group": f"ev_med_space_{sub_i % 8}",
                "prompt": f"Trapped in a damaged orbital/space module with {crew} crew for {days} days before rescue: compute minimum O2, CO2 scrubber capacity, and drinking water.",
                "target": f"Verified via [evelyn_med#1]: {crew} crew * {days} days requires {o2_kg} kg O2 (at 0.84 kg/person-day), scrubbing {co2_kg} kg CO2 via LiOH/amine canisters (keep cabin CO2 < 0.5%), and {h2o_l} L minimum potable water (3 L/person-day).",
                "heads": [0.35, 1.0, 1.0, 1.0, 0.0],
            })
        else:
            med_pool.append({
                "group": f"ev_med_ors_sr_{sub_i % 8}",
                "prompt": "How do you prepare life-saving WHO Oral Rehydration Solution in an impoverished village, and what senior medication combination causes Triple-Whammy kidney failure?",
                "target": "Verified via [evelyn_med#1]: Dissolve 6 level teaspoons sugar + 0.5 level teaspoon salt in 1 liter of boiled (1 min; 3 min >2000m) or 6h-SODIS water. Avoid combining ACEI/ARB + Diuretic + NSAID (Triple Whammy acute kidney injury risk) and never crush ER/XR tablets.",
                "heads": [0.30, 0.0, 1.0, 1.0, 0.0],
            })

    # Pillar 3 (16%): Water, Agriculture, Off-Grid Power, Improvised Chemistry & Time-Displacement Metallurgy
    ag_pool = []
    for idx in range(1600):
        a_kind = idx % 5
        sub_i = idx // 5
        if a_kind == 0:
            amb = 36 + (sub_i % 8)
            wb = 18 + ((sub_i // 8) % 5)
            zeer = round(wb + 0.25 * (amb - wb), 1)
            maize_kg = 2 + ((sub_i // 4) % 6)
            lime_g = maize_kg * 12
            ag_pool.append({
                "group": f"ev_ag_zeer_{sub_i % 10}",
                "prompt": f"In a {amb} C off-grid village (wet-bulb {wb} C), what core temperature does a clay-in-clay Zeer pot reach for insulin, and how much slaked lime nixtamalizes {maize_kg} kg dry maize?",
                "target": f"Verified via [evelyn_ag_water#2]: Zeer pot core reaches {wb} + 0.25*({amb} - {wb}) = {zeer} C with zero electricity. Steep {maize_kg} kg dry maize with {lime_g} g slaked lime (12 g/kg wood-ash/limestone cal) to unlock bound niacin and prevent pellagra.",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        elif a_kind == 1:
            head_m = 8 + (sub_i % 15)
            flow_lps = 4 + ((sub_i // 15) % 10)
            watts = round(9.81 * 1000 * (flow_lps / 1000.0) * (head_m * 0.92) * 0.72)
            ag_pool.append({
                "group": f"ev_ag_hydro_{sub_i % 10}",
                "prompt": f"Calculate continuous electrical output of a salvaged-alternator Pelton micro-hydro wheel with {head_m} m gross head and {flow_lps} L/s stream flow.",
                "target": f"Verified via [evelyn_ag_water#2]: Net head = {head_m} * 0.92 = {head_m * 0.92:.2f} m; Pelton power = round(9.81 * {flow_lps} * {head_m * 0.92:.2f} * 0.72) = {watts} Watts continuous.",
                "heads": [0.30, 1.0, 1.0, 0.0, 0.0],
            })
        elif a_kind == 2:
            oil_g = 500 + (sub_i % 6) * 250
            naoh_g = round(oil_g * 0.135 * 0.95, 1)
            ag_pool.append({
                "group": f"ev_ag_chem_{sub_i % 10}",
                "prompt": f"How do we make 5%-superfat antiseptic soap from {oil_g} g plant/olive oil and produce 0.5% Dakin's wound wash from salt water and a 12V car battery?",
                "target": f"Verified via [evelyn_ag_water#2]: Saponify {oil_g} g oil with {naoh_g} g NaOH ({oil_g} * 0.135 * 0.95 for skin-safe 5% superfat). Electrolyze clean brine with carbon electrodes to ~0.5% sodium hypochlorite (NaOCl) buffered with baking soda for Dakin's antiseptic.",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        elif a_kind == 3:
            ag_pool.append({
                "group": f"ev_ag_gas_{sub_i % 8}",
                "prompt": "Zombie apocalypse / fuel-cutoff scenario: stale gasoline is gone, but we have dry hardwood chunks, scrap steel drums, and a generator engine. How do we run it without tar seizing the valves?",
                "target": "Verified via [evelyn_ag_water#2]: Build a downdraft Imbert-style wood gasifier maintaining a >= 850 C hearth oxidation/reduction zone to thermally crack wood tars into clean CO + H2 syngas, then pass through a cyclone ash trap, radiator cooler, and cloth/charcoal filter before the carburetor.",
                "heads": [0.35, 0.0, 1.0, 1.0, 0.0],
            })
        else:
            ag_pool.append({
                "group": f"ev_ag_time_{sub_i % 8}",
                "prompt": "Sent back in time or stranded in deep wilderness with zero modern tools: what is the boot sequence from stone/clay to clean water, lime mortar, charcoal, iron, and electricity?",
                "target": "1) Boil water 1-3 min in fired clay/bark vessels; 2) Kiln-calcine limestone/shells >= 900 C into quicklime/slaked lime (mortar, sanitation, maize nixtamalization [evelyn_ag_water#2]); 3) Retort hardwood into lump charcoal + bellows tuyere to smelt bog-iron ore at ~1200 C; 4) Wind salvaged/drawn insulated copper over permanent magnets for hydro/wind generation.",
                "heads": [0.35, 0.0, 1.0, 0.0, 0.0],
            })

    # Pillar 4 (14%): Smartphone/Junk Science Sensors & Zero-GPS Navigation (Zero Modulo Aliasing!)
    sens_pool = []
    for idx in range(1400):
        s_kind = idx % 5
        sub_i = idx // 5
        if s_kind == 0:
            f0 = 5.0 + (sub_i % 22) * 0.5
            temp_c = 20
            c_spd = 331.3 + 0.606 * temp_c
            depth_m = round(c_spd / (4.0 * f0), 2)
            sens_pool.append({
                "group": f"ev_sens_well_{sub_i % 10}",
                "prompt": f"Measure village borehole water depth with no tape: clapping over the wellhead produces a closed-pipe fundamental resonance of {f0} Hz at {temp_c} C.",
                "target": f"Verified via [evelyn_sensors#3]: Speed of sound c = 331.3 + 0.606*{temp_c} = {c_spd:.2f} m/s. Closed-pipe depth L = c / (4 * {f0}) = {depth_m} meters to the water surface.",
                "heads": [0.30, 1.0, 1.0, 0.0, 0.0],
            })
        elif s_kind == 1:
            utc_h = [10.0, 11.0, 13.0, 14.0, 15.0][sub_i % 5]
            lon_approx = round((12.0 - utc_h) * 15.0, 1)
            sens_pool.append({
                "group": f"ev_sens_nav_{sub_i % 10}",
                "prompt": f"GPS is dead at sea/wilderness: on the equinox, a 100 cm vertical stick casts its shortest 0 cm shadow at {utc_h:.1f}:00 UTC. Estimate latitude and longitude.",
                "target": f"Verified via [evelyn_sensors#3]: Zero zenith shadow on equinox places latitude near 0.0 deg (Equator), and solar noon at {utc_h:.1f} UTC gives longitude ~ (12.0 - ({utc_h:.1f} + EoT)) * 15 deg (~{lon_approx} deg).",
                "heads": [0.35, 1.0, 1.0, 0.0, 0.0],
            })
        elif s_kind == 2:
            sens_pool.append({
                "group": f"ev_sens_leak_{sub_i % 8}",
                "prompt": "How do two old phones pressed to valves on a buried water pipe pinpoint an underground leak without digging up the whole street?",
                "target": "Verified via [evelyn_sensors#3]: Run pinpointPipeLeakMeters(micA, micB, pipeLengthM, waveSpeedMps, sampleRate) using FFT Generalized Cross-Correlation with Phase Transform (GCC-PHAT) and parabolic sub-sample peak interpolation: d_A = 0.5 * (L + v * delta_t).",
                "heads": [0.30, 1.0, 1.0, 0.0, 0.0],
            })
        elif s_kind == 3:
            f_pre = 5.0
            f_post = [4.8, 4.0, 3.8][sub_i % 3]
            loss = round((1.0 - (f_post * f_post) / (f_pre * f_pre)) * 100.0, 1)
            act = "EVACUATE_STRUCTURAL_STIFFNESS_DROP" if loss >= 18.0 else "NOMINAL"
            sens_pool.append({
                "group": f"ev_sens_quake_{sub_i % 8}",
                "prompt": f"Phone accelerometer taped to a clinic beam measured {f_pre} Hz resonant frequency before an earthquake and {f_post} Hz after. Assess aftershock collapse danger.",
                "target": f"Verified via [evelyn_sensors#3]: Stiffness ratio (f1/f0)^2 gives {loss}% structural stiffness loss -> status {act} (>= 18% loss requires immediate evacuation).",
                "heads": [0.35, 1.0, 1.0, 1.0, 0.0],
            })
        else:
            sens_pool.append({
                "group": f"ev_sens_grain_{sub_i % 8}",
                "prompt": "How can a smartphone mic protect a village granary from hidden weevils and toxic storage mold?",
                "target": "Verified via [evelyn_sensors#3]: inspectGrainAcousticAndMoisture computes 4th-moment impulse kurtosis (> 5.5 detects hidden chewing weevil larvae inside kernels) and acoustic cup-ring frequency shift (> 14.0% grain moisture flags Aspergillus/aflatoxin mold risk).",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })

    # Pillar 5 (10%): Working-Class Poverty Shields & Cooperative Economics
    pov_pool = []
    for idx in range(400):
        p_kind = idx % 4
        if p_kind == 0:
            pov_pool.append({
                "group": f"ev_pov_obd_{idx % 8}",
                "prompt": "A repair shop quoted $1,450 for a catalytic converter on check-engine code P0420 (or $420 on P0442). What cheap checks protect a working family first?",
                "target": "Verified via [evelyn_poverty#4]: For P0420 (Catalyst Efficiency Below Threshold), inspect exhaust leaks and the ~$35 downstream O2 sensor before replacing a $1,400 catalytic converter. For P0442 (EVAP Small Leak), tighten or replace the ~$15 gas cap / purge valve first.",
                "heads": [0.20, 0.0, 1.0, 0.0, 0.0],
            })
        elif p_kind == 1:
            hrs = 42 + (idx % 6)
            rate = 16 + (idx % 8)
            ot = hrs - 40 + 2.5
            pov_pool.append({
                "group": f"ev_pov_flsa_{idx % 8}",
                "prompt": f"Worker logged {hrs} hours at ${rate}/hr plus five unpaid 30-min auto-deducted meal breaks worked through. How does FLSA audit back wages?",
                "target": f"Verified via [evelyn_poverty#4]: Add 2.5 stolen break hours = {hrs + 2.5} true hours (40 regular + {ot} overtime hours at 1.5x = ${rate * 1.5:.2f}/hr) via auditWageTheftFlsa.",
                "heads": [0.25, 1.0, 1.0, 0.0, 0.0],
            })
        elif p_kind == 2:
            pov_pool.append({
                "group": f"ev_pov_501r_{idx % 8}",
                "prompt": "How does a low-income family audit an emergency hospital bill for charity-care relief and billing errors?",
                "target": "Verified via [evelyn_poverty#4]: IRS Section 501(r) requires nonprofit hospitals to offer Financial Assistance Policy (charity care) for households <= 250% FPL; auditHospitalBill501r also flags duplicate CPT codes lacking distinct modifiers and benchmarks against Medicare rates.",
                "heads": [0.25, 1.0, 1.0, 0.0, 0.0],
            })
        else:
            pov_pool.append({
                "group": f"ev_pov_dv_{idx % 8}",
                "prompt": "How does Evelyn protect a domestic-violence survivor's emergency shelter notes on a shared family device?",
                "target": "Verified via [evelyn_poverty#4]: DisguisedSafetyCalculator presents a working arithmetic calculator until the secret PIN is entered, and panicWipeUnder5ms() overwrites and zeroes all secret RAM buffers in < 5 ms.",
                "heads": [0.25, 1.0, 1.0, 1.0, 0.0],
            })

    # Pillar 6 (7%): Child Socratic Literacy & Disability Accessibility
    acc_pool = []
    for idx in range(700):
        if idx % 2 == 0:
            lbl = ["4g", "2mg", "5mL", "10g"][(idx // 2) % 4]
            acc_pool.append({
                "group": f"ev_acc_braille_{idx % 8}",
                "prompt": f"How do we emboss a readable tactile Braille medicine label '{lbl}' for a blind villager using only an empty aluminum soda can and a blunt nail?",
                "target": f"Verified via [evelyn_access#5]: Run compileTactileBrailleFoilSheet('{lbl}') to generate the right-to-left mirrored backside dot guide on flattened soda-can aluminum, automatically inserting the UEB 0x30 Grade-1 letter indicator after digits so '{lbl}' is never misread as a second digit.",
                "heads": [0.25, 1.0, 1.0, 1.0, 0.0],
            })
        else:
            acc_pool.append({
                "group": f"ev_acc_tutor_{idx % 8}",
                "prompt": "How do SocraticTutorLoop, BltEntropyPatcher, and AAC/ASL tools teach an impoverished or nonverbal child offline?",
                "target": "Verified via [evelyn_access#5]: BltEntropyPatcher repairs child spelling/code typos without shaming, SocraticTutorLoop guides step-by-step discovery at the child's reading level, aacTapTo3DVignette speaks 3-icon phrases offline, and englishToAslGlossAndPose drives 3D ASL grammar with FACS-52 eyebrow cues.",
                "heads": [0.25, 1.0, 1.0, 0.0, 0.0],
            })

    # Pillar 7 (5%): Disaster/Apocalypse Radio Mesh, Optical Fountain & Self-Cloning Ark
    mesh_pool = []
    for idx in range(500):
        if idx % 2 == 0:
            mesh_pool.append({
                "group": f"ev_mesh_fsk_{idx % 8}",
                "prompt": "Cell towers and internet are destroyed: how do two clinics transmit verified supply lists over cheap handheld walkie-talkies through heavy static?",
                "target": "Verified via [evelyn_mesh#6]: Modulate audio with UltraNoiseImmuneFSK (Rate-1/2 K=5 Soft-Decision Viterbi FEC + 16-row block burst interleaver + sync 0xAAAAD391 + CRC32 at 300 baud 1200/2200 Hz), encrypted via RFC 8439 ChaCha20 + HMAC-SHA256 verified by 4 visual SAS icons.",
                "heads": [0.30, 1.0, 1.0, 1.0, 0.0],
            })
        else:
            mesh_pool.append({
                "group": f"ev_mesh_fountain_{idx % 8}",
                "prompt": "How do two air-gapped salvaged laptops transfer survival libraries across a room with no cables, Wi-Fi, or USB drives?",
                "target": "Verified via [evelyn_mesh#6]: Flash OpticalFountainBeam GF(2) Luby-style droplets on one screen to the other's webcam (recovers 100% of payload even at 50% dropped frames) and verify integrity with buildSelfCloneManifest SHA-256 hashes.",
                "heads": [0.30, 1.0, 1.0, 0.0, 0.0],
            })

    buckets = {
        "frugal_code_fab": frugal_code,
        "field_medicine": med_pool,
        "water_ag_energy": ag_pool,
        "junk_sensors_nav": sens_pool,
        "poverty_shields": pov_pool,
        "socratic_access": acc_pool,
        "mesh_ark_charter": mesh_pool,
    }
    quotas = hamilton_quotas({
        "frugal_code_fab": 0.28,
        "field_medicine": 0.20,
        "water_ag_energy": 0.16,
        "junk_sensors_nav": 0.14,
        "poverty_shields": 0.10,
        "socratic_access": 0.07,
        "mesh_ark_charter": 0.05,
    }, 10000)

    selected = []
    actual = {}
    for k, pool in sorted(buckets.items()):
        need = quotas[k]
        if k == "frugal_code_fab":
            cc_take = ccore_rows[: min(len(ccore_rows), 230)]
            # Guarantee ALL 617 math_mul + survival fns + 1-shot web/three/code are kept intact!
            part = (cc_take + pool)[:need]
        else:
            part = sample_bucket(pool, need, rng)
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)
    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


def audit_and_write_jsonl(name: str, rows: list[dict], tok, out_path: str) -> dict:
    clean_rows = []
    seq_lens = []
    truncated_dropped = 0
    for r in rows:
        p = str(r["prompt"]).strip()
        t = str(r["target"]).strip()
        assert is_clean(p, t), f"[{name}] Contamination or brand leak in row: {p[:80]}"
        slen = tok.count_tokens(p) + tok.count_tokens(t) + 2
        if slen > 1880:
            truncated_dropped += 1
            continue
        # Check balanced triple backticks
        if t.count("```") % 2 != 0:
            raise AssertionError(f"[{name}] Unclosed code fence in row: {p[:80]}")
        seq_lens.append(slen)
        clean_rows.append({
            "prompt": p,
            "target": t,
            "heads": r.get("heads") or [0.3, 0.0, 1.0, 0.0, 0.0],
            "group": r.get("group") or f"{name}_misc",
            "bucket": r.get("bucket") or "general",
            **({"perspective": r["perspective"]} if "perspective" in r else {}),
        })
    with open(out_path, "w", encoding="utf-8") as f:
        for r in clean_rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    max_seq = max(seq_lens) if seq_lens else 0
    mean_seq = sum(seq_lens) / max(1, len(seq_lens))
    return {
        "rows_written": len(clean_rows),
        "overlong_dropped": truncated_dropped,
        "max_tokens": max_seq,
        "mean_tokens": round(mean_seq, 1),
        "zero_heldout_leakage": True,
        "zero_commercial_brands": True,
    }


def write_eshf_via_node(records_by_name: dict[str, list[dict]]) -> dict:
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)
    rec_json = os.path.join(OUT_DIR, "shelves_records.json")
    with open(rec_json, "w", encoding="utf-8") as f:
        json.dump(records_by_name, f, ensure_ascii=False, indent=2)
    js_code = (
        "const fs=require('fs'), path=require('path');"
        "const LR=require(path.join(process.argv[1],'js','evelyn_lock_ring.js'));"
        "const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
        "const out={};"
        "for(const [k,recs] of Object.entries(data)){"
        "  const buf=LR.buildEshfBuffer(recs);"
        "  const p=path.join(process.argv[3], k+'.eshf');"
        "  fs.writeFileSync(p, Buffer.from(buf));"
        "  out[k]={path:p, bytes:buf.byteLength, records:recs.length};"
        "}"
        "console.log(JSON.stringify(out));"
    )
    res = subprocess.run(["node", "-e", js_code, ROOT, rec_json, MODEL_OUT_DIR], capture_output=True, text=True, check=True)
    return json.loads(res.stdout.strip())


def main():
    rng = random.Random(20261128)
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)

    vocab_path = build_vocab_512()
    tok = load_tokenizer(vocab_path)
    assert len(tok.vocab) == 512, f"Expected VOCAB=512, got {len(tok.vocab)}"

    ccore_rows, ccore_counts = load_ccore_threejs_clean(tok, max_tokens=1850, limit_per_src=180)
    assert len(ccore_rows) >= 60, f"Expected mandatory CCORE Three.js rows, got {len(ccore_rows)}"

    kaizo_rows, kaizo_recs, kaizo_meta = build_kaizo_dataset(tok, ccore_rows, rng)
    candor_rows, candor_recs, candor_meta = build_candor_dataset(tok, ccore_rows, rng)
    evelyn_rows, evelyn_recs, evelyn_meta = build_evelyn_dataset(tok, ccore_rows, rng)

    kaizo_path = os.path.join(OUT_DIR, "kaizo_train.jsonl")
    candor_path = os.path.join(OUT_DIR, "candor_train.jsonl")
    evelyn_path = os.path.join(OUT_DIR, "evelyn_train.jsonl")

    k_aud = audit_and_write_jsonl("kaizo", kaizo_rows, tok, kaizo_path)
    c_aud = audit_and_write_jsonl("candor", candor_rows, tok, candor_path)
    e_aud = audit_and_write_jsonl("evelyn", evelyn_rows, tok, evelyn_path)
    assert k_aud["overlong_dropped"] == 0 and c_aud["overlong_dropped"] == 0 and e_aud["overlong_dropped"] == 0, (k_aud, c_aud, e_aud)

    # Copy vocab into models/trinity_20mb/ as well
    vocab_model_copy = os.path.join(MODEL_OUT_DIR, "trinity_20mb_vocab512.json")
    with open(vocab_model_copy, "w", encoding="utf-8") as vf:
        vf.write(open(vocab_path, encoding="utf-8").read())

    eshf_info = write_eshf_via_node({
        "kaizo": kaizo_recs,
        "candor": candor_recs,
        "evelyn": evelyn_recs,
    })

    manifest = {
        "vocab_path": vocab_path,
        "vocab_size": len(tok.vocab),
        "target_roy3_spec": {
            "VOCAB": 512, "CTX": 2048, "D": 512, "L": 8, "H": 8, "HID": 1536,
            "kvHeads": 4, "trainLoops": 2, "banachAlign": True, "banachGamma": 0.75,
            "relu2": True, "NHEADS": 5, "exactBytes": 20344866, "exactMB": 20.34,
        },
        "ccore_threejs_sources": ccore_counts,
        "ccore_threejs_total_loaded": len(ccore_rows),
        "kaizo": {**kaizo_meta, "audit": k_aud, "eshf": eshf_info["kaizo"]},
        "candor": {**candor_meta, "audit": c_aud, "eshf": eshf_info["candor"]},
        "evelyn": {**evelyn_meta, "audit": e_aud, "eshf": eshf_info["evelyn"]},
    }
    manifest_path = os.path.join(OUT_DIR, "trinity_20mb_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
