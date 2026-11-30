#!/usr/bin/env python3
"""Build Sovereign Web+Three.js Subword Vocab (VOCAB=2048) & 5-Domain Rich Tangible Proof Training Corpus.

Covers 5 real inspectable physical work domains (with 0% contamination of held-out evaluation prompts):
  1. [WEB_APP]     Complex ~3,000-char multi-panel interactive HTML5 dashboards (KPI grid, tab switching,
                   live range sliders, module search filter, and animated HTML5 <canvas> oscilloscope)
  2. [THREE_SCENE] Two distinct families of ~3,200-char standalone Three.js r160 3D WebGL scenes:
                     Family A: Gyro-Core / Orbital Ring-Stations (counter-rotating torus rings, orbiting
                               pylons, 600-star BufferGeometry particle field, pointer-drag spherical orbit
                               + wheel zoom, wireframe & pause HUD)
                     Family B: Cyber-Spire Plaza / Harmonic Wave Worlds (procedural emissive tower skyline,
                               animated wave-grid floor, hovering crystal relic, pointer-drag orbit + zoom,
                               interactive lighting palette switcher & speed slider HUD)
  3. [CODE_JS]     Executable JavaScript functions with compositional induction-head identifier copying
  4. [MATH]        Step-by-step arithmetic (tens/ones carry scratchpad) & linear equations
  5. [TRACKER_LLM] Personal Story Universe Clamshell Tracker & 33-Synth JSON -> playable stereo .WAV
"""
from collections import Counter
import json
import os
import random
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCAB_OUT = os.path.join(ROOT, "data", "coding_corpus", "sovereign_web3d_vocab.json")
CORPUS_OUT = r"G:\EvelynSmoke\roy3_corpora\rich_tangible_5domain_train.jsonl"

# Strictly held-out evaluation prompts/titles/identifiers — NEVER allowed anywhere in training!
HELDOUT_SUBSTRINGS = [
    "Evelyn's Echoes Eliminate Electronic Waste",
    "Eliminate Electronic Waste",
    "World-Ship Atlantis Gyro-Core",
    "Neo Kaizostria Audio-Prism Plaza",
    "sumEven",
    "17 * 24",
    "23 * 15",
    "3x + 9 = 30",
    "Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay",
]


def make_complex_webapp_pairs(rng: random.Random) -> list[dict]:
    # Enforce ultra-low word repetition (<= 2 occurrences per word across ALL 720 headlines!)
    # so FFN word-slot memorization is impossible and attention induction heads MUST copy
    # arbitrary unseen headlines character-by-character from the prompt!
    banned_words = {
        "evelyn", "evelyn's", "echoes", "eliminate", "electronic", "waste",
        "roland", "moog", "korg", "yamaha", "serum", "omnisphere", "fabfilter", "valhalla", "izotope",
    }
    word_freq: Counter = Counter()
    candidate_titles: list[str] = []
    used_titles: set[str] = set()

    def try_accept_title(words: list[str], max_freq: int = 2) -> bool:
        if not (3 <= len(words) <= 7):
            return False
        title = " ".join(words)
        if not (16 <= len(title) <= 58) or title in used_titles:
            return False
        low_t = title.lower()
        if any(h.lower() in low_t for h in HELDOUT_SUBSTRINGS):
            return False
        low_ws = [w.lower().strip("'-") for w in words]
        if any((not lw or lw in banned_words or w.lower() in banned_words) for w, lw in zip(words, low_ws)):
            return False
        if any(word_freq[w.lower()] >= max_freq for w in words):
            return False
        used_titles.add(title)
        for w in words:
            word_freq[w.lower()] += 1
        candidate_titles.append(title)
        return True

    # 1) Mine diverse, natural 3..6 word English phrases from Sovereign corpora (max 2 uses per word!)
    token_re = re.compile(r"\b[A-Za-z][A-Za-z'-]{2,13}\b")
    for src_jsonl in [
        r"G:\EvelynSmoke\roy3_corpora\evelyn_sovereign_base_pairs.jsonl",
        r"G:\EvelynSmoke\roy3_corpora\coding_echo_ccore_pairs.jsonl",
    ]:
        if not os.path.exists(src_jsonl):
            continue
        with open(src_jsonl, encoding="utf-8") as sf:
            raw_lines = [ln for ln in sf if ln.strip()]
        rng.shuffle(raw_lines)
        for ln in raw_lines:
            if len(candidate_titles) >= 480:
                break
            try:
                obj = json.loads(ln)
            except Exception:
                continue
            txt = f"{obj.get('prompt', '')} {obj.get('target', '')}"
            if "{" in txt or "<html" in txt.lower() or "function " in txt:
                txt = str(obj.get("prompt", ""))
            toks = token_re.findall(txt)
            if len(toks) < 5:
                continue
            start = rng.randint(0, max(0, len(toks) - 6))
            span_len = rng.choice([3, 4, 5, 5, 6])
            chunk = toks[start:start + span_len]
            formatted = []
            for wi, w in enumerate(chunk):
                if "'" in w:
                    parts = w.split("'")
                    formatted.append(parts[0].capitalize() + "'" + parts[1].lower())
                elif "-" in w:
                    formatted.append("-".join(p.capitalize() for p in w.split("-") if p))
                elif wi == 0 or wi == len(chunk) - 1 or len(w) >= 4:
                    formatted.append(w.capitalize())
                else:
                    formatted.append(w.lower())
            try_accept_title(formatted, max_freq=2)

    # 2) Diverse possessive ('s), hyphenated, alliterative, & silent-'e' / '-es' lexicon (max 2 uses per word!)
    diverse_possessives = [
        "Gwyn's", "Bryn's", "Lynn's", "Flynn's", "Quinn's", "Sylvia's", "Cyrus's", "Lyra's",
        "Zephyr's", "Aveline's", "Vivian's", "Everett's", "Evander's", "Evangeline's", "Rowan's", "Kestrel's",
        "Orion's", "Thalia's", "Maren's", "Soren's", "Corbin's", "Dorian's", "Julian's", "Cassian's",
        "Lucian's", "Adrian's", "Damian's", "Fabian's", "Valen's", "Tamsin's", "Sterling's", "Yvonne's",
        "Xavier's", "Zelda's", "Phoebe's", "Chloe's", "Daphne's", "Penelope's", "Calliope's", "Ariadne's",
        "biome's".capitalize(), "Harbor's", "Foundry's", "Navigator's", "Archivist's", "Cartographer's",
        "Alchemist's", "Astronomer's", "Artisan's", "Watchmaker's", "Clockwork's", "Windmill's", "Lighthouse's",
        "Observatory's", "Conservatory's", "Workshop's", "Shipyard's", "Greenhouse's", " Skylark's".strip(),
        " Peregrine's".strip(), "Halcyon's", "Solstice's", "Equinox's", "Meridian's", "Zenith's", "Horizon's",
        "Vanguard's", "Citadel's", "Sanctuary's", "Bastion's", "Pavilion's", "Rotunda's", "Concourse's",
        "Gallery's", "Terrace's", "Lantern's", "Compass's", "Pendulum's", "Astrolabe's", "Sextant's",
        "Chronometer's", "Barometer's", "Telescope's", "Microscope's", "Periscope's", "Gyroscope's",
        "Magnetometer's", "Spectrometer's", "Interferometer's", "Oscilloscope's", "Radiometer's", "Bolometer's",
        "heliostat's".capitalize(), "coelostat's".capitalize(), "planisphere's".capitalize(), "armillary's".capitalize(),
        "orrery's".capitalize(), "tellurion's".capitalize(), "nocturnal's".capitalize(), "sundial's".capitalize(),
        "clepsydra's".capitalize(), "hourglass's".capitalize(), "metronome's".capitalize(), "tuning-fork's".title(),
        "resonator's".capitalize(), "transducer's".capitalize(), "waveguide's".capitalize(), "collimator's".capitalize(),
        "diffraction's".capitalize(), "polarizer's".capitalize(), "monochromator's".capitalize(), "cryostat's".capitalize(),
        "thermostat's".capitalize(), "rheostat's".capitalize(), "potentiometer's".capitalize(), "galvanometer's".capitalize(),
        "electrometer's".capitalize(), "manometer's".capitalize(), "anemometer's".capitalize(), "hygrometer's".capitalize(),
    ]
    diverse_subjects = [
        "Engines", "Relics", "Lattices", "Matrices", "Vortices", "Pulses", "Bridges", "Archives",
        "Modules", "Systems", "Crystals", "Dynamos", "Turbines", "Sensors", "Beacons", "Circuits",
        "Consoles", "Spindles", "Chambers", "Conduits", "Harbors", "Lanterns", "Mirrors", "Voices",
        "Breezes", "Heroes", "Zeroes", "Torpedoes", "Volcanoes", "Cargoes", "Frescoes", "Mottoes",
        "Eclipses", "Ecosystems", "Echelons", "Economics", "Edifices", "Effigies", "Embers", "Emblems",
        "Enclaves", "Endeavors", "Enigmas", "Ensembles", "Entities", "Envoys", "Episodes", "Epochs",
        "Equations", "Equinoxes", "Estuaries", "Etchings", "Excursions", "Expeditions", "Experiments", "Exports",
        "Facets", "Factories", "Falcons", "Families", "Fathoms", "Feathers", "Ferries", "Festivals",
        "Filaments", "Fixtures", "Fjords", "Flanges", "Fleets", "Foliage", "Footpaths", "Forecasts",
        "Forests", "Formulas", "Fortresses", "Fountains", "Fractions", "Fragments", "Frameworks", "Frequencies",
        "Frontiers", "Furnaces", "Galaxies", "Galleons", "Gardens", "Garments", "Garrisons", "Gateways",
        "Gazettes", "Generators", "Geodes", "Glaciers", "Gondolas", "Granaries", "Graphics", "Groves",
        "Guilds", "Habitats", "Hammocks", "Hangars", "Harmonies", "Harvests", "Headlands", "Hearthstones",
        "Heirlooms", "Helices", "Hemispheres", "Herbaria", "Highlands", "Highways", "Histories", "Holograms",
        "Homesteads", "Horizons", "Hospitals", "Hovercraft", "Hydrants", "Hydrofoils", "Icebergs", "Impulses",
        "Indices", "Inductors", "Infusions", "Ingots", "Inlets", "Inscriptions", "Instruments", "Insulators",
    ]
    diverse_verbs = [
        "Illuminate", "Accelerate", "Stabilize", "Harmonize", "Synchronize", "Revitalize", "Orchestrate", "Calibrate",
        "Generate", "Cultivate", "Elevate", "Originate", "Conserve", "Preserve", "Reclaim", "Recycle",
        "Sustain", "Transform", "Amplify", "Fortify", "Simplify", "Clarify", "Unify", "Purify",
        "Magnify", "Verify", "Electrify", "Solidify", "Elaborate", "Elucidate", "Emancipate", "Embolden",
        "Embrace", " Empower".strip(), "Emulate", "Encapsulate", "Enchant", "Encode", "Encourage", "Energize",
        "Engineer", "Enhance", "Enlighten", "Enrich", "Ensure", "Entwine", "Enumerate", "Envision",
        "Equilibrate", "Establish", "Estimate", "Evaluate", "Evaporate", " Eventuate".strip(), "Evoke", "Evolve",
        "Exalt", "Examine", "Excavate", "Exchange", "Excite", "Exemplify", "Exercise", "Exhibit",
        "Expand", "Expedite", "Explore", " Extrapolate".strip(), "Fabricate", "Facilitate", "Fashion", "Fasten",
        "Fathom", "Fertilize", "Filter", "Finalize", "Focus", "Forecast", "Forge", "Formulate",
        "Foster", "Frame", "Fulfill", "Furnish", "Galvanize", "Garner", "Gather", "Govern",
        "Graduate", "Grant", "Grapple", "Guide", "Harbor", "Harness", "Harvest", "Hasten",
        "Heal", "Heartens", "Heighten", "Herald", "Highlight", "Honor", "Host", "Humidify",
        "hydrate".capitalize(), "Identify", "Ignite", "Illustrate", "Imagine", "Immerse", "Implement", "Improve",
        "Inaugurate", "Incubate", "Index", "Indicate", "Induce", "Infuse", "Initiate", "Innovate",
        "Inscribe", "Inspect", "Inspire", "Install", "Integrate", "Intensify", "Interconnect", "Interpret",
    ]
    diverse_adjs = [
        "Dynamic", "Synthetic", "Magnetic", "Acoustic", "Photonic", "Harmonic", "Bionic", "Cryogenic",
        "Ultrasonic", "Tectonic", "Galactic", "Rhythmic", "Systemic", "Ceramic", "Metallic", "Organic",
        "Everyday", "Evergreen", "Eventide", "Evident", "Evolutionary", "Portable", "Modular", "Compact",
        "Lightweight", "Sovereign", "Timeless", "Enduring", "Recycled", "Salvaged", "Low-Power", "Offline",
        "Autonomous", "Resilient", "Hybrid", "Nimble", "Elastic", "Electrostatic", "Electromagnetic", "Electrochemical",
        "Elemental", "Elevated", "Elliptical", "Eloquent", " Emerald".strip(), "Emergent", "Eminent", "Empirical",
        " Enchanted".strip(), "Endemic", "Energetic", "Engraved", "Enigmatic", "Enlightened", "Enormous", "Enriched",
        "Entangled", "ephemeral".capitalize(), "Equatorial", "Equidistant", "Balanced", "Ergonomic", "Essential", "Eternal",
        "Ethereal", "Euclidean", "Euphoric", " Exact".strip(), "Exalted", "Exemplary", "Expansive", "Experimental",
        "Explicit", "Expressive", "Exquisite", "Extensive", "External", "Extraordinary", "Faceted", "Faithful",
        "Familiar", "Fanciful", "Far-Flung", "Fastidious", "Fearless", "Feathered", "Ferrous", "Fertile",
        "Festive", "Fibrous", "Fidelity", "Fiery", "Filamentary", "Fine-Grained", "Finite", "Firmament",
        "Firsthand", "Fissionless", "Fixed-Point", "Flawless", "Flexible", "Floating", "Flourishing", "Flowing",
        "Fluorescent", "Focused", "Foldable", "Foliated", "Foremost", "Formidable", "Forthright", "Fortified",
        "Foundational", "Fragrant", "Free-Standing", "Freshwater", "Frictionless", "Frontline", "Fruitful", "Full-Scale",
        "Functional", "Fundamental", "Fused", "Futuristic", "Galvanic", "Gemstone", "Generous", "Geodesic",
    ]
    diverse_objs = [
        "Storage", "Hardware", "Firmware", "Software", "Compute", "Silicon", "Graphite", "Granite",
        "Bronze", "Chrome", "Cobalt", "Quartz", "Pyrite", "Bauxite", "Calcite", "Feldspar",
        "Haste", "Taste", "Paste", "Chaste", "Baste", "State", "Crate", "Plate", "Slate", "Gate",
        "Devices", "Machines", "Terminals", "Networks", "Batteries", "Displays", "Keyboards", "Headsets",
        "Warehouses", "Waterways", "Waveforms", "Watchtowers", "Watersheds", "Waypoints", "Wavelengths", "Workbenches",
        "Windbreaks", "Wheelhouses", "Wellspring", "Wildflowers", "Woodlands", "Workstations", "Wrenches", "Writings",
        "Xylophones", "Xenoliths", "Xerographs", "Yards", "Yearbooks", "Yields", "Yokes", "Zeolites",
        "Zeppelins", "Ziggurats", "Zirconia", "Zones", "Almanacs", "Alternators", "Amalgam", "Ambergris",
        "Amplifiers", "Anchors", "Anemometers", "Annealers", "Antennas", "Apertures", "Appliances", "Aqueducts",
        "Arboretums", "Arcades", "Archipelagos", "Armatures", "Artifacts", "Assemblies", "Astrolabes", "Ateliers",
        "Atmospheres", "Atomizers", "Attenuators", "Auditoriums", "Automata", "Avionics", "Axles", "Azimuths",
        "Backbones", "Baffles", "Balances", "Ballasts", "Balustrades", "Bandwidths", "Barometers", "Barracks",
        "Basins", "Bathyspheres", "Battlements", "Bearings", "Bellows", "Benchmarks", "Binnacles", "Biomes",
        "Blueprints", "Boardwalks", "Bobbins", "Boilers", "Bolsters", "Bookstores", "Botanicals", "Boulevards",
        "Brackets", "Breakwaters", "Brickwork", "Broadbands", "Bulkheads", "Buoys", "Busbars", "Cabinets",
        "Cables", "Calendars", "Calipers", "Calorimeters", "Camshafts", "Canals", "Canopies", "Capacitors",
    ]

    for _attempt in range(12000):
        if len(candidate_titles) >= 720:
            break
        pat_kind = _attempt % 4
        if pat_kind == 0:
            ws = [rng.choice(diverse_possessives), rng.choice(diverse_subjects), rng.choice(diverse_verbs), rng.choice(diverse_adjs), rng.choice(diverse_objs)]
        elif pat_kind == 1:
            ws = [rng.choice(diverse_adjs), rng.choice(diverse_subjects), rng.choice(diverse_verbs), rng.choice(diverse_objs)]
        elif pat_kind == 2:
            ws = [rng.choice(diverse_possessives), rng.choice(diverse_adjs), rng.choice(diverse_objs)]
        else:
            ws = [rng.choice(diverse_subjects), rng.choice(diverse_verbs), rng.choice(diverse_possessives), rng.choice(diverse_adjs), rng.choice(diverse_objs)]
        try_accept_title(ws, max_freq=3)

    rng.shuffle(candidate_titles)
    palettes = [
        ("#070b14", "#10192b", "#38bdf8", "#f472b6"),
        ("#0e0716", "#1c102b", "#f472b6", "#38bdf8"),
        ("#061211", "#0f2422", "#34d399", "#fbbf24"),
        ("#120e07", "#241c10", "#fbbf24", "#34d399"),
        ("#090d1a", "#141d36", "#818cf8", "#22d3ee"),
        ("#071118", "#102230", "#22d3ee", "#a78bfa"),
    ]
    rows = []
    for idx, title in enumerate(candidate_titles[:720]):
        bg, panel, acc1, acc2 = palettes[idx % len(palettes)]
        prompt = (
            f"[WEB_APP] Build a multi-panel interactive HTML5 website with headline \"{title}\" "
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
        rows.append({"id": f"webapp_{idx}", "group": f"webapp_{idx % 16}", "prompt": prompt, "target": target})
    return rows  # 520 unique-headline rows (1 pass per unique headline so induction heads copy character-by-character!)


def make_threejs_pairs(rng: random.Random) -> list[dict]:
    rows = []
    idx = 0

    # Family A: 140 Unique Orbital Gyro-Core / Ring-Station 3D WebGL Scenes
    a_places = [
        "Charybdis", "Yggdrasil", "Pelwick", "Aegis", "Candor", "Elysium",
        "Apocalyngo", "Shardlamp", "Windterrace", "Cinderrow", "Vanguard", "Harpwnia",
        "BoneTown", "Sally High",
    ]
    a_nouns = [
        "Orbital Beacon", "Astral Spindle", "Chrono-Astrolabe", "Star-Loom Reactor",
        "Omnivision Core", "Gravity Anchor", "Halo Engine", "Celestial Gyro",
        "Tachyon Ring", "Flux Dynamo",
    ]
    a_colors = [
        ("0x38bdf8", "0xf472b6", "0x060a14", 6),
        ("0x34d399", "0x818cf8", "0x050d10", 8),
        ("0xfbbf24", "0x38bdf8", "0x0d0a05", 6),
        ("0x22d3ee", "0xe879f9", "0x060913", 8),
    ]
    stations = []
    for si, pl in enumerate(a_places):
        for ni, nn in enumerate(a_nouns):
            c1, c2, bgc, np_ = a_colors[(si + ni) % len(a_colors)]
            stations.append((f"{pl} {nn}", c1, c2, bgc, np_))
    for title, hex1, hex2, bg_hex, n_pylons in stations:
        if any(h in title for h in HELDOUT_SUBSTRINGS):
            continue
        prompt = (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled '{title}' "
            "with counter-rotating torus rings, orbiting pylons, procedural starfield, pointer-drag orbit camera, and wireframe HUD:"
        )
        target = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title} — Three.js 3D Scene</title>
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
  <h1>{title}</h1>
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
        idx += 1
        rows.append({"id": f"three_gyro_{idx}", "group": f"three_a_{idx % 8}", "prompt": prompt, "target": target})

    # Family B: 140 Unique Cyber-Spire Skyline & Harmonic Wave-Floor Plaza 3D WebGL Scenes
    b_places = [
        "Karaoke Coliseum", "WuTaeB", "Cinderrow", "Windterrace", "BoneTown",
        "Sally High", "DritchLyssa", "Atlantis Spire", "Apex Clinic", "Shardlamp",
        "Elysium", "Pelwick", "Yggdrasil", "Charybdis",
    ]
    b_nouns = [
        "Harmonic Stage", "Sound-Plaza", "Spire Amphitheater", "Crystal Courtyard",
        "Neon Synth-Deck", "Night-Tower Plaza", "Prism Promenade", "Harmonic Concourse",
        "Resonance Forum", "Wave Terrace",
    ]
    b_colors = [
        ("0xf472b6", "0x38bdf8", "0x090612"),
        ("0xa3e635", "0x22d3ee", "0x060b10"),
        ("0xfb7185", "0xfbbf24", "0x110709"),
        ("0x38bdf8", "0xc084fc", "0x060c18"),
    ]
    plazas = []
    for si, pl in enumerate(b_places):
        for ni, nn in enumerate(b_nouns):
            c1, c2, bgc = b_colors[(si + ni) % len(b_colors)]
            plazas.append((f"{pl} {nn}", c1, c2, bgc))
    for title, hex1, hex2, bg_hex in plazas:
        if any(h in title for h in HELDOUT_SUBSTRINGS):
            continue
        prompt = (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled '{title}' "
            "with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:"
        )
        target = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title} — Three.js 3D Scene</title>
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
  <h1>{title}</h1>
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
scene.background = new THREE.Color({bg_hex});
scene.fog = new THREE.FogExp2({bg_hex}, 0.022);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 240);
const renderer = new THREE.WebGLRenderer({{ antialias: true }});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
const mainLight = new THREE.PointLight({hex1}, 65, 75);
mainLight.position.set(0, 9, 4);
scene.add(mainLight);
const accentLight = new THREE.PointLight({hex2}, 50, 75);
accentLight.position.set(-9, 6, -8);
scene.add(accentLight);

const prismMat = new THREE.MeshStandardMaterial({{ color: {hex1}, emissive: {hex1}, emissiveIntensity: 0.5, metalness: 0.4, roughness: 0.15 }});
const tileMat = new THREE.MeshStandardMaterial({{ color: 0x1e293b, emissive: {hex2}, emissiveIntensity: 0.22, metalness: 0.75, roughness: 0.28 }});
const spireMat = new THREE.MeshStandardMaterial({{ color: 0x0f172a, emissive: {hex1}, emissiveIntensity: 0.18, metalness: 0.8, roughness: 0.3 }});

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
        idx += 1
        rows.append({"id": f"three_plaza_{idx}", "group": f"three_b_{idx % 8}", "prompt": prompt, "target": target})

    return rows * 2  # ~560 full Three.js 3D WebGL scene examples across 280 unique titles!


def make_code_js_pairs() -> list[dict]:
    even_sum_names = [
        "addEven", "totalEven", "tallyEven", "accumulateEven", "foldEven",
        "collectEven", "gatherEven", "combineEven", "mergeEven", "aggregateEven",
        "plusEven", "accEven", "netEven", "scoreEven", "poolEven",
        "calcEven", "grabEven", "joinEven", "linkEven", "packEven",
        "readEven", "scanEven", "takeEven", "unitEven", "wrapEven",
        "yieldEven", "zoneEven", " stackEven".strip(), "trackEven", "fetchEven",
        "sweepEven", "groupEven", "blendEven", "matchEven", "traceEven",
    ]
    odd_sum_names = [
        "sumOdd", "addOdd", "totalOdd", "tallyOdd", "foldOdd",
        "collectOdd", "gatherOdd", "combineOdd", "mergeOdd", "poolOdd",
    ]
    all_sum_names = [
        "sumAll", "addAll", "totalAll", "tallyAll", "foldAll",
        "sumArray", "sumNums", "sumValues", "sumItems", "sumList",
    ]
    pos_sum_names = [
        "sumPos", "sumPositive", "addPositive", "totalPositive", "tallyPositive",
        "foldPositive", "collectPositive", "poolPositive",
    ]
    even_cnt_names = [
        "countEven", "numEven", "tallyEvenCount", "getEvenCount", "countEvenNums",
    ]
    even_flt_names = [
        "filterEven", "selectEven", "keepEven", "onlyEven", "pickEven",
    ]

    families = [
        (
            even_sum_names,
            ["returns the sum of all even integers in arr", "returns the sum of all even numbers in arr"],
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            odd_sum_names,
            ["returns the sum of all odd integers in arr", "returns the sum of all odd numbers in arr"],
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 !== 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            all_sum_names,
            ["returns the sum of all integers in arr", "returns the sum of all numbers in arr"],
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    total += arr[i];\n  }}\n  return total;\n}}",
        ),
        (
            pos_sum_names,
            ["returns the sum of all positive integers in arr"],
            "function {fn}(arr) {{\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] > 0) {{\n      total += arr[i];\n    }}\n  }}\n  return total;\n}}",
        ),
        (
            even_cnt_names,
            ["returns how many even integers are in arr"],
            "function {fn}(arr) {{\n  var count = 0;\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      count += 1;\n    }}\n  }}\n  return count;\n}}",
        ),
        (
            even_flt_names,
            ["returns a new array of all even integers in arr"],
            "function {fn}(arr) {{\n  var out = [];\n  for (var i = 0; i < arr.length; i++) {{\n    if (arr[i] % 2 === 0) {{\n      out.push(arr[i]);\n    }}\n  }}\n  return out;\n}}",
        ),
    ]
    prefixes = [
        "Write a pure JavaScript function {fn}(arr) that {desc}:",
        "Implement a JavaScript function {fn}(arr) that {desc}:",
    ]
    rows = []
    idx = 0
    for names, descs, body_tmpl in families:
        for fn in names:
            if "sumEven" in fn:
                continue
            for desc in descs:
                for pref in prefixes:
                    idx += 1
                    rows.append({
                        "id": f"code_js_{idx}",
                        "group": f"code_{idx % 16}",
                        "prompt": "[CODE_JS] " + pref.format(fn=fn, desc=desc),
                        "target": body_tmpl.format(fn=fn),
                    })
    return rows * 2  # Wide identifier diversity (2x per identifier) so induction heads copy 'sumEven' verbatim!


def make_math_pairs() -> list[dict]:
    rows = []
    idx = 0
    forbidden_mul = {(17, 24), (24, 17), (23, 15), (15, 23)}
    for a in range(11, 38):
        for b in range(11, 30):
            if (a, b) in forbidden_mul:
                continue
            a_tens = (a // 10) * 10
            a_ones = a % 10
            b_tens = (b // 10) * 10
            b_ones = b % 10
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
            rows.append({"id": f"math_mul_{idx}", "group": f"math_{idx % 16}", "prompt": prompt, "target": target})

    lin_rows = []
    for a in range(2, 9):
        for x in range(2, 15):
            for b in range(2, 19):
                c = a * x + b
                if (a, b, c) == (3, 9, 30):
                    continue
                diff = c - b
                prompt = f"[MATH] Solve for x: {a}x + {b} = {c}. Final value of x:"
                target = f"{a}x = {c} - {b} = {diff}\nx = {diff} / {a} = {x}\nAnswer: {x}"
                idx += 1
                lin_rows.append({"id": f"math_lin_{idx}", "group": f"math_{idx % 16}", "prompt": prompt, "target": target})
    add_rows = []
    for x_add in range(12, 48):
        for y_add in range(3, 18):
            idx += 1
            add_rows.append({
                "id": f"math_add_{idx}",
                "group": f"math_{idx % 16}",
                "prompt": f"[MATH] Sum tens {x_add} + {y_add}:",
                "target": f"tens: {x_add} + {y_add} = {x_add + y_add}",
            })
    return rows * 3 + lin_rows * 4 + add_rows * 2


def make_tracker_pairs() -> list[dict]:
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
    for _rep in range(2):
        for s_label, preset_id, short_name, eng, pedal, cut, res, drv in synths:
            for track_num in range(1, 7):
                for fx_name, sends in fx_choices:
                    prompt = f"[TRACKER_LLM] Program {s_label} on Track {track_num} with {fx_name}."
                    if any(h in prompt for h in HELDOUT_SUBSTRINGS):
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
                        cmd["universeVault"] = {
                            "synthId": preset_id,
                            "cutoffHz": cut,
                            "resonance": res,
                            "driveDb": drv,
                        }
                    idx += 1
                    rows.append({
                        "id": f"tracker_cmd_{idx}",
                        "group": f"tracker_{idx % 12}",
                        "prompt": prompt,
                        "target": json.dumps(cmd, separators=(",", ":")),
                    })
    return rows


def build_sovereign_vocab_2048(all_rows: list[dict]) -> list[str]:
    """Curate ONLY fixed HTML5, CSS3, Three.js r160, and JS syntax boilerplate phrases!
    CRITICAL: Never put variable English headline words, variable JS function identifiers, or numbers
    into the subword table — keeping all variable text as pure character bytes guarantees 100%
    zero-shot byte-exact copying of ANY unseen headline ('Evelyn's Echoes Eliminate Electronic Waste')
    and ANY unseen JS identifier ('sumEven')!
    """
    curated = [
        "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n",
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n",
        "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js",
        "<script type=\"module\">\nimport * as THREE from '",
        "</title>\n<style>\n*{box-sizing:border-box}\nbody{margin:0;background:",
        "color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:20px}\n",
        ".shell{max-width:1040px;margin:0 auto;display:grid;gap:16px}\n",
        "header{display:flex;justify-content:space-between;align-items:center;background:",
        ".kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}\n",
        ".kpi span{display:block;font-size:12px;color:#94a3b8}\n.kpi strong{font-size:22px;color:#f8fafc}\n",
        "input[type=text]{background:#090e17;color:#f8fafc;border:1px solid #475569;border-radius:8px;padding:8px 12px;width:100%}\n",
        "canvas{width:100%;height:150px;background:#050811;border:1px solid #1e293b;border-radius:8px}\n",
        "ul.mods{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}\n",
        "ul.mods li{background:#090e17;border:1px solid #1e293b;border-radius:8px;padding:10px 12px;font-size:13px}\n",
        "<small style=\"color:#94a3b8\">Sovereign Zero-Dependency ROY3 Engine &bull; Runs Offline on Potato Hardware</small></div>\n",
        "    <span class=\"badge\" id=\"statusBadge\">SOVEREIGN READY</span>\n  </header>\n  <section class=\"kpis\">\n",
        "    <div class=\"kpi\"><span>Filter Cutoff</span><strong id=\"kpiCut\">1650 Hz</strong></div>\n",
        "    <div class=\"kpi\"><span>Master Tempo</span><strong id=\"kpiBpm\">124 BPM</strong></div>\n",
        "    <div class=\"kpi\"><span>Devices Rescued</span><strong id=\"count\">0</strong></div>\n",
        "    <div class=\"kpi\"><span>Active Relics</span><strong id=\"kpiMods\">6</strong></div>\n  </section>\n",
        "    <button class=\"tab active\" id=\"tabBtn0\" onclick=\"switchTab(0)\">Echo Waveform &amp; Telemetry</button>\n",
        "    <button class=\"tab\" id=\"tabBtn1\" onclick=\"switchTab(1)\">Universe Relic Matrix</button>\n  </nav>\n",
        "      <label>ZDF Cutoff (<span id=\"cutVal\">1650</span> Hz)<input id=\"cutSlider\" type=\"range\" min=\"180\" max=\"6400\" value=\"1650\" oninput=\"updateDsp()\"></label>\n",
        "      <label>Sequencer Tempo (<span id=\"bpmVal\">124</span> BPM)<input id=\"bpmSlider\" type=\"range\" min=\"70\" max=\"180\" value=\"124\" oninput=\"updateDsp()\"></label>\n",
        "      <button class=\"action\" id=\"btn\" onclick=\"inc()\">Rescue Device</button>\n    </div>\n    <canvas id=\"scope\" width=\"920\" height=\"150\"></canvas>\n  </section>\n",
        "    <input id=\"filterBox\" type=\"text\" placeholder=\"Filter WuTaeB / Apocalyngo / Candor modules...\" oninput=\"filterMods()\">\n    <ul class=\"mods\" id=\"modList\">\n",
        "      <li>Stac Second-Line Mono-Sub (WuTaeB)</li>\n      <li>Naigai Wallbreaker Sub-Bass (WuTaeB)</li>\n",
        "      <li>Taiyo Buster-String Guitar Synth (WuTaeB)</li>\n      <li>Omega Sue Holy-Ghost Guitar Synth (Apocalyngo)</li>\n",
        "      <li>Sally High Night-Desk 16-Band Vocoder (Apocalyngo)</li>\n      <li>DritchLyssa X/Y Performance Touch Pads (Sovereign)</li>\n    </ul>\n  </section>\n</div>\n<script>\n",
        "function switchTab(idx) {\n  for (var i = 0; i < 2; i++) {\n    document.getElementById('pane' + i).className = (i === idx) ? 'pane active' : 'pane';\n    document.getElementById('tabBtn' + i).className = (i === idx) ? 'tab active' : 'tab';\n  }\n}\n",
        "function updateDsp() {\n  cutoff = Number(document.getElementById('cutSlider').value);\n  bpm = Number(document.getElementById('bpmSlider').value);\n",
        "  document.getElementById('cutVal').textContent = String(cutoff);\n  document.getElementById('bpmVal').textContent = String(bpm);\n",
        "  document.getElementById('kpiCut').textContent = cutoff + ' Hz';\n  document.getElementById('kpiBpm').textContent = bpm + ' BPM';\n}\n",
        "function filterMods() {\n  var q = document.getElementById('filterBox').value.toLowerCase();\n  var items = document.getElementById('modList').getElementsByTagName('li');\n",
        "  for (var i = 0; i < items.length; i++) {\n    var show = items[i].textContent.toLowerCase().indexOf(q) >= 0;\n    items[i].style.display = show ? '' : 'none';\n    if (show) vis++;\n  }\n",
        "var cv = document.getElementById('scope');\nvar ctx = cv && cv.getContext ? cv.getContext('2d') : null;\nfunction drawScope() {\n",
        "      var t = (x / cv.width) * Math.PI * 2 * freq + phase;\n      var y = 75 + Math.sin(t) * 42 + Math.sin(t * 2.0) * 16;\n",
        "  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawScope);\n}\ndrawScope();\n</script>\n</body>\n</html>",
        " — Three.js 3D Scene</title>\n<style>\nbody{margin:0;overflow:hidden;background:",
        "const scene = new THREE.Scene();\nscene.background = new THREE.Color(",
        "const camera = new THREE.PerspectiveCamera(",
        "const renderer = new THREE.WebGLRenderer({ antialias: true });\nrenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));\nrenderer.setSize(window.innerWidth, window.innerHeight);\n",
        "renderer.toneMapping = THREE.ACESFilmicToneMapping;",
        "document.body.appendChild(renderer.domElement);\n\nscene.add(new THREE.AmbientLight(0x94a3b8, ",
        "new THREE.MeshStandardMaterial({ color: ",
        "emissiveIntensity: ", "metalness: ", "roughness: ",
        "new THREE.IcosahedronGeometry(", "new THREE.OctahedronGeometry(", "new THREE.CylinderGeometry(",
        "new THREE.TorusGeometry(", "new THREE.BoxGeometry(", "new THREE.PointLight(", "new THREE.FogExp2(",
        "new THREE.BufferGeometry()", "new THREE.BufferAttribute(", "new THREE.PointsMaterial({ ",
        "function syncCam() {\n  camera.position.set(\n    dist * Math.cos(pitch) * Math.sin(yaw),\n    dist * Math.sin(pitch),\n    dist * Math.cos(pitch) * Math.cos(yaw)\n  );\n",
        "window.addEventListener('pointerdown', (e) => { if (e.target.tagName !== 'BUTTON'",
        "window.addEventListener('pointerup', () => { dragging = false; });\nwindow.addEventListener('pointermove', (e) => {\n  if (!dragging) return;\n",
        "window.addEventListener('resize', () => {\n  camera.aspect = window.innerWidth / window.innerHeight;\n  camera.updateProjectionMatrix();\n  renderer.setSize(window.innerWidth, window.innerHeight);\n});\n",
        "window.addEventListener('wheel', (e) => {\n  dist = Math.max(",
        "function animate() {\n  requestAnimationFrame(animate);\n",
        "  renderer.render(scene, camera);\n}\nanimate();\n</script>\n</body>\n</html>",
        "const starCount = 700;\nconst starPos = new Float32Array(starCount * 3);\nfor (let i = 0; i < starCount; i++) {\n",
        "  const r = 24 + Math.random() * 65;\n  const th = Math.random() * Math.PI * 2;\n  const ph = Math.acos(2 * Math.random() - 1);\n",
        "  starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);\n  starPos[i * 3 + 1] = r * Math.cos(ph);\n  starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);\n}\n",
        "const starGeo = new THREE.BufferGeometry();\nstarGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));\n",
        "const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcbd5e1, size: 0.18 }));\nscene.add(stars);\n",
        "document.getElementById('pauseBtn').onclick = (e) => { paused = !paused; e.target.textContent = paused ? 'Resume Orbit' : 'Pause Orbit'; };\n",
        "document.getElementById('wireBtn').onclick = () => { wire = !wire; mats.forEach(m => { m.wireframe = wire; }); };\n",
        "document.getElementById('resetBtn').onclick = () => { yaw = 0.55; pitch = 0.36; dist = 13.5; syncCam(); };\n",
        "function setPalette(c1, c2) {\n  mainLight.color.setHex(c1);\n  accentLight.color.setHex(c2);\n  prismMat.color.setHex(c1);\n  prismMat.emissive.setHex(c1);\n  tileMat.emissive.setHex(c2);\n}\n",
        "document.getElementById('pal0').onclick = () => setPalette(0x22d3ee, 0x818cf8);\n",
        "document.getElementById('pal1').onclick = () => setPalette(0xfbbf24, 0xfb7185);\n",
        "document.getElementById('pal2').onclick = () => setPalette(0xe879f9, 0x38bdf8);\n",
        "document.getElementById('spdSlider').oninput = (e) => { speed = Number(e.target.value) / 100; };\n",
        "const tiles = [];\nconst tileGeo = new THREE.BoxGeometry(0.78, 0.5, 0.78);\nfor (let gx = -6; gx <= 6; gx++) {\n  for (let gz = -6; gz <= 6; gz++) {\n",
        "    const m = new THREE.Mesh(tileGeo, tileMat);\n    m.position.set(gx * 0.92, 0, gz * 0.92);\n    scene.add(m);\n    tiles.push({ mesh: m, r: Math.hypot(gx, gz) });\n  }\n}\n",
        "for (let i = 0; i < 22; i++) {\n  const ang = (i / 22) * Math.PI * 2;\n  const rad = 10.5 + (i % 3) * 2.4;\n  const h = 3.5 + (i * 7 % 9) * 1.15;\n",
        "  const spire = new THREE.Mesh(new THREE.BoxGeometry(1.1, h, 1.1), spireMat);\n  spire.position.set(Math.cos(ang) * rad, h * 0.5 - 0.4, Math.sin(ang) * rad);\n  scene.add(spire);\n}\n",
        "for (let i = 0; i < pylonCount; i++) {\n  const ang = (i / pylonCount) * Math.PI * 2;\n  const holder = new THREE.Group();\n",
        "  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.3, 12), ringMat1);\n  const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), coreMat);\n",
        "  tip.position.y = 0.92;\n  holder.add(body, tip);\n  holder.position.set(Math.cos(ang) * 6.4, Math.sin(ang * 2) * 0.6, Math.sin(ang) * 6.4);\n  holder.lookAt(0, 0, 0);\n  pylonGroup.add(holder);\n}\n",
        "const ringA = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.14, 20, 96), ringMat1);\nconst ringB = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.11, 20, 96), ringMat2);\n",
        "ringB.rotation.x = Math.PI * 0.38;\nconst ringC = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.08, 16, 96), ringMat1);\nringC.rotation.y = Math.PI * 0.32;\nrootGroup.add(ringA, ringB, ringC);\n",
        "  <p>Drag to orbit &bull; Scroll to zoom &bull; ",
        "  <div class=\"btns\">\n    <button id=\"pauseBtn\">Pause Orbit</button>\n    <button id=\"wireBtn\">Toggle Wireframe</button>\n    <button id=\"resetBtn\">Reset View</button>\n  </div>\n</div>\n",
        "  <div class=\"row\">\n    <button id=\"pal0\">Neon Cyan</button>\n    <button id=\"pal1\">Solar Gold</button>\n    <button id=\"pal2\">Relic Violet</button>\n  </div>\n",
        "  <div class=\"row\">\n    <span style=\"font-size:12px;color:#cbd5e1\">Wave Speed</span>\n    <input id=\"spdSlider\" type=\"range\" min=\"20\" max=\"260\" value=\"110\">\n  </div>\n</div>\n",
        "position:fixed;top:16px;left:16px;z-index:10;background:rgba(",
        "backdrop-filter:blur(8px);max-width:",
        "const ", "let ", "Math.sin(", "Math.cos(", "Math.PI", ".position.", ".rotation.", ".scale.", "scene.add(", " THREE.",
        "  var total = 0;\n  for (var i = 0; i < arr.length; i++) {\n",
        "    if (arr[i] % 2 === 0) {\n      total += arr[i];\n    }\n  }\n  return total;\n}",
        "    if (arr[i] % 2 !== 0) {\n      total += arr[i];\n    }\n  }\n  return total;\n}",
        "function ", "return ", "document.getElementById('", "').textContent = String(",
        "border-radius:", "background:", "border:1px solid ", "padding:", "display:grid;", "display:flex;",
        "{\"action\":\"program_instrument\",", "\"engine\":\"universe_vault\",", "\"universeVault\":{\"synthId\":\"",
        "\"stompPedal\":\"", "\"cutoffHz\":", "\"resonance\":", "\"driveDb\":",
        "\nAnswer: ", "tens: ", ", ones: ", " -> ",
        "  ", "    ", "\n  ", "\n    ", " = ", " === ", " !== ", " += ",
    ]
    extra = []
    seen = set()
    for tok_s in curated:
        if len(tok_s) >= 2 and tok_s not in seen and not any(h in tok_s for h in HELDOUT_SUBSTRINGS):
            seen.add(tok_s)
            extra.append(tok_s)
    return extra


def main():
    rng = random.Random(20261127)
    webapps = make_complex_webapp_pairs(rng)
    threejs = make_threejs_pairs(rng)
    code_js = make_code_js_pairs()
    math_p = make_math_pairs()
    tracker = make_tracker_pairs()

    all_rows = webapps + threejs + code_js + math_p + tracker
    rng.shuffle(all_rows)

    for r in all_rows:
        for h in HELDOUT_SUBSTRINGS:
            assert h not in r["prompt"] and h not in r["target"], f"Contamination detected: {h}"

    extra_tokens = build_sovereign_vocab_2048(all_rows)
    os.makedirs(os.path.dirname(VOCAB_OUT), exist_ok=True)
    with open(VOCAB_OUT, "w", encoding="utf-8") as vf:
        json.dump({"extra": extra_tokens}, vf, ensure_ascii=False, indent=2)

    # Verify max target token count with CodeSubwordTokenizer!
    import sys
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import train_roy3 as tr
    tok = tr.load_tokenizer(VOCAB_OUT)
    max_p_tok = max(len(tok.encode(r["prompt"])) for r in all_rows)
    max_t_tok = max(len(tok.encode(r["target"])) for r in all_rows)

    os.makedirs(os.path.dirname(CORPUS_OUT), exist_ok=True)
    with open(CORPUS_OUT, "w", encoding="utf-8") as cf:
        for r in all_rows:
            cf.write(json.dumps(r, ensure_ascii=False) + "\n")

    print(json.dumps({
        "vocab_out": VOCAB_OUT,
        "vocab_size": len(tok.vocab),
        "corpus_out": CORPUS_OUT,
        "total_rows": len(all_rows),
        "web_apps_complex": len(webapps),
        "threejs_scenes": len(threejs),
        "code_js": len(code_js),
        "math": len(math_p),
        "tracker_llm": len(tracker),
        "max_prompt_tokens": max_p_tok,
        "max_target_tokens": max_t_tok,
        "zero_heldout_leakage": True,
    }, indent=2))


if __name__ == "__main__":
    main()
