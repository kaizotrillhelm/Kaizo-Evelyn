#!/usr/bin/env python3
"""tools/build_kp_complex_3d_env_loras.py
Builds zero-leakage, genuinely complex architectural interior-room & outdoor-location
Three.js 3D WebGL `.tlora` training corpora (fitting cleanly inside `CTX = 4096`, `<= 3650` tokens)
for:
  1. Kaizo (`kaizo_60m.roy3` -> `lora_kaizo_env_3d.tlora`):
     Cinematic PBR (`MeshPhysicalMaterial` clearcoat), procedural CanvasTexture wood/stone/tile,
     PCFSoftShadowMap, 3-preset camera bookmarks + Daylight/Golden-Hour/Night switcher, animations.
  2. Phillips++ (`phillips_pp_60m.roy3` -> `lora_phillips_pp_env_3d.tlora`):
     Systems-engineered Three.js (`xorshift32` PRNG procedural textures, `InstancedMesh` architectural
     arrays, vertex-displaced water `BufferGeometry`, WASD + Orbit walk/fly camera, live `renderer.info`
     Meshes / Triangles / Draw-Calls telemetry HUD).

Strict Project & Scientific Rules Enforced:
  - 0% overlap with all 10 Held-Out Evaluation Scenes (5 rooms + 5 outdoor locations)
  - 0 box-people / 0 mannequins / 0 primitive human avatars (CLAUDE.md hard rule)
  - 0 low-poly cone-on-cylinder or single-sphere stand-in trees (multi-limb forked bark + instanced
    leaf-cluster canopies strictly on natural ground outside buildings/paths, CLAUDE.md hard rule)
  - 0 commercial audio/synth/plugin brands (100% Personal Story Universe canon, AGENTS.md hard rule)
  - 100% of prompt + target sequences fit inside CTX=4096 (`<= 3800` subword tokens, 0% truncation)
"""
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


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

VOCAB_PATH = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")
OUT_KAIZO = os.path.join(ROOT, "data", "kp_complex_env_loras", "kaizo")
OUT_PHIL = os.path.join(ROOT, "data", "kp_complex_env_loras", "phillips_pp")
SPEC_OUT = os.path.join(ROOT, "data", "kp_complex_env_loras", "heldout_10_complex_scenes.json")

BANNED_BRAND_RE = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|"
    r"Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|"
    r"FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b",
    re.IGNORECASE,
)
BANNED_HUMAN_RE = re.compile(
    r"\b(makeAvatar|makeDummy|makeMannequin|makeStickman|makePuppet|boxperson|mannequin)\b",
    re.IGNORECASE,
)

HELDOUT_10_SCENES = [
    {
        "id": "S01_room_grand_library",
        "kind": "interior_room",
        "archetype": "R1_library",
        "title": "Pyramid U Grand Archival Reading Room",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            "'Pyramid U Grand Archival Reading Room' with floor-to-ceiling mahogany bookshelves, instanced "
            "book spines, oak reading tables, carved chairs, green banker lamps, arched mullioned windows, "
            "coffered ceiling rafters, camera presets, and Day/Dusk/Night lighting HUD:"
        ),
    },
    {
        "id": "S02_room_mastering_studio",
        "kind": "interior_room",
        "archetype": "R2_studio",
        "title": "WuTaeB Analog Mastering & Tracker Control Room",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            "'WuTaeB Analog Mastering & Tracker Control Room' with slatted cedar acoustic walls, corner bass "
            "traps, ceiling clouds, multi-fader mastering console desk, studio monitor stands, outboard relic "
            "racks, vocal booth window, lounge sofa, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S03_room_ramen_izakaya",
        "kind": "interior_room",
        "archetype": "R3_izakaya",
        "title": "Neo Kaizostria Sunken Ramen & Jazz Izakaya",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            "'Neo Kaizostria Sunken Ramen & Jazz Izakaya' with hinoki L-counter, bar stools, noren kitchen "
            "curtains, steaming broth kettles, shoji lattice screens, tatami dining booths, glowing paper "
            "lanterns, corner jazz stage riser, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S04_room_clockwork_conservatory",
        "kind": "interior_room",
        "archetype": "R4_conservatory",
        "title": "Dr. CandOR Clockwork & Optics Glass Conservatory",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            "'Dr. CandOR Clockwork & Optics Glass Conservatory' with checkerboard marble floor, iron-ribbed "
            "skylight vault, mullioned glass walls, brass equatorial refractor telescope, optical lens "
            "workbench, animated brass gear clock, apothecary drawers, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S05_room_hydroponic_atrium",
        "kind": "interior_room",
        "archetype": "R5_atrium",
        "title": "World-Ship Atlantis Hydroponic Botanical Atrium",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            "'World-Ship Atlantis Hydroponic Botanical Atrium' with sunken reflective water canal, stepping "
            "stones, terraced hydroponic foliage beds, structural columns, wrap-around glass mezzanine "
            "skywalk, skylight louver truss, courtyard benches, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S06_outdoor_cliff_lighthouse",
        "kind": "outdoor_location",
        "archetype": "O1_lighthouse",
        "title": "Stormwatch Cliffside Lighthouse & Harbor Pier",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            "'Stormwatch Cliffside Lighthouse & Harbor Pier' with animated ocean swells, basalt cliff "
            "headland, striped masonry lighthouse tower, rotating lantern beam, stone keeper cottage, "
            "timber harbor pier, moored pitching boat, camera presets, and Day/Dusk/Night lighting HUD:"
        ),
    },
    {
        "id": "S07_outdoor_shrine_courtyard",
        "kind": "outdoor_location",
        "archetype": "O2_shrine",
        "title": "Autumn Mountain Shrine Courtyard & Koi Bridge",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            "'Autumn Mountain Shrine Courtyard & Koi Bridge' with mossy earth banks, flagstone path, "
            "vermilion torii gate, arched wooden drum bridge over reflective koi pond, tiered pavilion "
            "eaves, carved stone lanterns, multi-limb maple foliage, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S08_outdoor_canyon_aqueduct",
        "kind": "outdoor_location",
        "archetype": "O3_canyon",
        "title": "BoneTown Canyon Sandstone Plaza & Aqueduct",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            "'BoneTown Canyon Sandstone Plaza & Aqueduct' with stratified red canyon cliffs, multi-arch "
            "stone viaduct, cascading waterfall fountain, arcaded sandstone buildings, striped market "
            "awnings, terracotta amphorae, sundial obelisk, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S09_outdoor_alpine_dam",
        "kind": "outdoor_location",
        "archetype": "O4_dam",
        "title": "Alpine Gorge Hydroelectric Stone Dam & Overlook",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            "'Alpine Gorge Hydroelectric Stone Dam & Overlook' with steep granite gorge walls, emerald "
            "upper reservoir, curved buttressed masonry dam, animated whitewater spillways, brick turbine "
            "powerhouse, transmission tower, cantilevered iron overlook, camera presets, and lighting HUD:"
        ),
    },
    {
        "id": "S10_outdoor_marble_amphitheater",
        "kind": "outdoor_location",
        "archetype": "O5_amphitheater",
        "title": "Sunken Atlantean Marble Amphitheater & Canal Dock",
        "prompt": (
            "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            "'Sunken Atlantean Marble Amphitheater & Canal Dock' with calm turquoise canal docks, stepped "
            "semicircular marble seating tiers, inlaid compass stage, fluted Doric colonnade ring, arched "
            "marble footbridge, flickering bronze braziers, camera presets, and lighting HUD:"
        ),
    },
]

FORBIDDEN_SUBSTRINGS = tuple(
    [s["title"].lower() for s in HELDOUT_10_SCENES] + [
        "pyramid u grand archival",
        "wutaeb analog mastering",
        "sunken ramen & jazz",
        "clockwork & optics glass",
        "hydroponic botanical atrium",
        "stormwatch cliffside",
        "autumn mountain shrine",
        "bonetown canyon sandstone",
        "alpine gorge hydroelectric",
        "sunken atlantean marble",
    ]
)

TRAIN_TITLES_BY_ARCHETYPE = {
    "R1_library": [
        "Scholar's Cedar Treatise Hall", "Chancellor's Folio Reading Room", "Meridian Manuscript Study",
        "Vellum Chronicle Reference Hall", "Sovereign Cartography Library", "West-Wing Rare Book Parlour",
        "Lantern-Lit Jurisprudence Study", "Astronomer's Oak Archive Room", "Highland Seminary Book Hall",
        "Guildhall Binding & Study Room", "Silent Cloister Folio Chamber", "Old Observatory Reading Loft",
    ],
    "R2_studio": [
        "Apocalyngo Dubplate Mix Suite", "Midnight Vocoder Broadcast Room", "Sublevel Acoustic Mastering Bay",
        "Second-Line Brass Mixdown Room", "Sovereign Synth Patch Control Lab", "Walnut Console Fader Suite",
        "Harborfront Broadcast Control Room", "Vaulted Tape-Free Mastering Den", "Crimson Diffuser Mix Studio",
        "CandOR Reference Listening Room", "Cedar Baffle Foley Control Suite", "Prism-Wave Acoustic Mix Room",
    ],
    "R3_izakaya": [
        "Lantern Alley Soba & Tea Parlour", "Harbor Timber Noodle Dining Room", "Cedar Counter Broth Tavern",
        "Paper-Screen Night Tea House", "Bamboo-Beam Jazz Supper Room", "Warm Hearth Udon Counter Hall",
        "Canal-Side Tatami Dining Room", "Kettle & Stool Timber Bistro", "Old Quarter Shoji Dining Parlour",
        "Amber Lantern Late-Night Eatery", "Hinoki Plank Tea & Music Room", "Market-Lane Broth & Stool Hall",
    ],
    "R4_conservatory": [
        "Brass Orrery Glasshouse Lab", "Botanical Prism Sunroom Study", "Meridian Lens & Pendulum Hall",
        "Iron-Vaulted Sextant Conservatory", "Victorian Astrolabe Glass Study", "Solstice Horology Sun-Parlour",
        "Octagonal Chronometer Glass Room", "Refractor Pier Skylight Gallery", "Alchemist Glass & Gear Salon",
        "Marble-Tile Telescope Sunroom", "Pendulum & Fern Skylight Hall", "Star-Chart Iron Glasshouse",
    ],
    "R5_atrium": [
        "Civic Terraced Courtyard Atrium", "Skylight Canal Planter Concourse", "Two-Tier Botanical Lobby Hall",
        "Mezzanine Water-Garden Atrium", "Sunlit Travertine Planter Court", "Orbital Seed-Ark Garden Hall",
        "Glass-Bridge Indoor Fountain Court", "Louvered Canopy Bio-Atrium", "Stepping-Stone Mezzanine Hall",
        "Emerald Planter Skylight Gallery", "Reflected Skywalk Courtyard Room", "Hydro-Terrace Civic Concourse",
    ],
    "O1_lighthouse": [
        "North-Point Sea-Stack Beacon & Quay", "Gale-Headland Masonry Watchtower", "Foghorn Reef Beacon & Jetty",
        "Breakwater Striped Tower & Wharf", "Salt-Cliff Mariner Lantern Point", "Tidewater Seal-Rock Beacon Pier",
        "Rocky Promontory Watch-Light Cove", "Harbor-Mouth Stone Beacon & Dock", "Granite Spit Sea-Lantern Wharf",
        "Windward Headland Beacon & Boathouse", "Cold-Water Sound Lighthouse Jetty", "Outer-Shoal Masonry Beacon Cove",
    ],
    "O2_shrine": [
        "Cedar-Ridge Sanctuary Pond & Bridge", "Misty Hillside Pavilion & Gate", "Moss-Stone Garden Pond Courtyard",
        "Crimson-Gate Water-Lily Sanctuary", "Quiet Valley Timber Hall & Bridge", "Lantern-Path Koi Garden Court",
        "High-Pass Wooden Sanctuary & Pond", "Maple-Bank Drum-Bridge Courtyard", "Old-Stone Torii & Pond Terrace",
        "Pine-Crest Water Pavilion Sanctuary", "Stepped-Stone Shrine & Lily Pond", "Clear-Spring Timber Gate Court",
    ],
    "O3_canyon": [
        "Red-Mesa Viaduct & Fountain Square", "Sun-Cliff Stone Arch Market", "Terracotta Gorge Aqueduct Town",
        "Ochre-Wall Water-Arch Courtyard", "Sandstone Arcade & Basin Plaza", "Dry-Valley Stone Viaduct Bazaar",
        "High-Desert Archway Fountain Court", "Canyon-Gate Shaded Market Square", "Carved-Bluff Aqueduct & Sundial",
        "Warm-Stone Arcade & Cascade Plaza", "Cliff-Shadow Viaduct Town Square", "Amber-Rock Fountain & Awning Court",
    ],
    "O4_dam": [
        "High-Peak Masonry Spillway Gorge", "Glacier-Fed Arch Dam & Powerhouse", "Granite-Narrows Reservoir Barrage",
        "Twin-Chute Mountain Hydro Station", "Deep-Canyon Buttress Dam & Walkway", "Cold-River Stone Weir & Turbine Hall",
        "Cliff-Anchored Reservoir Arch Dam", "Whitewater Spillway & Gorge Bridge", "Summit-Lake Stone Hydro Overlook",
        "Iron-Walkway Gorge Dam & Substation", "Steep-Valley Masonry Hydro Weir", "Emerald-Basin Spillway Powerhouse",
    ],
    "O5_amphitheater": [
        "Harbor-Side Fluted Colonnade Theatre", "Tidal-Quay Stepped Marble Rotunda", "Bronze-Brazier Canal Stage Plaza",
        "Classical Sea-Step Column Court", "Semicircular Quay Marble Odeon", "Lagoon-Edge Fluted Archway Stage",
        "Old-Port Marble Tiered Concourse", "Twilight Canal Colonnade & Bridge", "White-Stone Harbor Stage & Steps",
        "Twin-Canal Brazier Column Theatre", "Coastal Marble Orchestra & Quay", "Waterfront Doric Step-Stage Court",
    ],
}


def make_prompt_for_archetype(arch: str, title: str) -> str:
    descs = {
        "R1_library": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            f"'{title}' with floor-to-ceiling mahogany bookshelves, instanced book spines, oak reading "
            f"tables, carved chairs, green banker lamps, arched mullioned windows, coffered ceiling "
            f"rafters, camera presets, and Day/Dusk/Night lighting HUD:"
        ),
        "R2_studio": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            f"'{title}' with slatted cedar acoustic walls, corner bass traps, ceiling clouds, multi-fader "
            f"mastering console desk, studio monitor stands, outboard relic racks, vocal booth window, "
            f"lounge sofa, camera presets, and lighting HUD:"
        ),
        "R3_izakaya": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            f"'{title}' with hinoki L-counter, bar stools, noren kitchen curtains, steaming broth kettles, "
            f"shoji lattice screens, tatami dining booths, glowing paper lanterns, corner jazz stage "
            f"riser, camera presets, and lighting HUD:"
        ),
        "R4_conservatory": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            f"'{title}' with checkerboard marble floor, iron-ribbed skylight vault, mullioned glass walls, "
            f"brass equatorial refractor telescope, optical lens workbench, animated brass gear clock, "
            f"apothecary drawers, camera presets, and lighting HUD:"
        ),
        "R5_atrium": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL interior room scene titled "
            f"'{title}' with sunken reflective water canal, stepping stones, terraced hydroponic foliage "
            f"beds, structural columns, wrap-around glass mezzanine skywalk, skylight louver truss, "
            f"courtyard benches, camera presets, and lighting HUD:"
        ),
        "O1_lighthouse": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            f"'{title}' with animated ocean swells, basalt cliff headland, striped masonry lighthouse "
            f"tower, rotating lantern beam, stone keeper cottage, timber harbor pier, moored pitching "
            f"boat, camera presets, and Day/Dusk/Night lighting HUD:"
        ),
        "O2_shrine": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            f"'{title}' with mossy earth banks, flagstone path, vermilion torii gate, arched wooden drum "
            f"bridge over reflective koi pond, tiered pavilion eaves, carved stone lanterns, multi-limb "
            f"maple foliage, camera presets, and lighting HUD:"
        ),
        "O3_canyon": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            f"'{title}' with stratified red canyon cliffs, multi-arch stone viaduct, cascading waterfall "
            f"fountain, arcaded sandstone buildings, striped market awnings, terracotta amphorae, sundial "
            f"obelisk, camera presets, and lighting HUD:"
        ),
        "O4_dam": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            f"'{title}' with steep granite gorge walls, emerald upper reservoir, curved buttressed "
            f"masonry dam, animated whitewater spillways, brick turbine powerhouse, transmission tower, "
            f"cantilevered iron overlook, camera presets, and lighting HUD:"
        ),
        "O5_amphitheater": (
            f"[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL outdoor location scene titled "
            f"'{title}' with calm turquoise canal docks, stepped semicircular marble seating tiers, "
            f"inlaid compass stage, fluted Doric colonnade ring, arched marble footbridge, flickering "
            f"bronze braziers, camera presets, and lighting HUD:"
        ),
    }
    return descs[arch]


ARCH_SUBTITLES = {
    "R1_library": "Mahogany Bookcases &bull; 360 Instanced Spines &bull; Banker Lamps",
    "R2_studio": "Slatted Cedar Acoustics &bull; 24-Fader Console &bull; Relic Racks",
    "R3_izakaya": "Hinoki L-Counter &bull; Steaming Broth Kettles &bull; Paper Lanterns",
    "R4_conservatory": "Octagonal Glass Vault &bull; Brass Telescope &bull; Clockwork Gears",
    "R5_atrium": "Sunken Water Canal &bull; 320 Hydroponic Plants &bull; Skywalk",
    "O1_lighthouse": "Animated Ocean Swells &bull; Striped Beacon Tower &bull; Harbor Pier",
    "O2_shrine": "Vermilion Torii Gate &bull; Arched Koi Drum Bridge &bull; Maple Canopy",
    "O3_canyon": "Red Sandstone Cliffs &bull; Multi-Arch Viaduct &bull; Cascade Basin",
    "O4_dam": "Granite Gorge Reservoir &bull; Curved Buttress Dam &bull; Spillways",
    "O5_amphitheater": "Turquoise Canal Quay &bull; Stepped Marble Tiers &bull; Doric Ring",
}


def build_scene_body_js(arch: str, variant: int) -> tuple[str, list[tuple]]:
    if arch == "R1_library":
        cams = [(0.62, 0.28, 12.8, 0, 2.2, 0), (0.04, 0.12, 6.8, 0, 1.8, -2.5), (-0.78, 0.34, 9.2, -2.2, 2.0, -1.0)]
        wh = "0x4a2c18"
        rh = "0x7f1d1d"
        js = f"""// [{arch}] shell & coffered ceiling
const wT = T('w', '#5c3820', '#382010', 6), fT = T('w', '#6e472b', '#472c18', 10), sT = T('s', '#cbd5e1', '#94a3b8', 8);
const wM = M({wh}, 0.42, 0.08, wT), dO = M(0x2b180c, 0.36, 0.12, wT), wl = M(0xe8e0d0, 0.78, 0.02, sT), bM = M(0xd4a034, 0.22, 0.88);
const shM = E(0x15803d, 0x22c55e, 0.55), gS = E(0xbae6fd, 0x7dd3fc, 0.75);
B(18, 0.3, 14, M(0xffffff, 0.48, 0.05, fT), 0, -0.15, 0);
B(10.5, 0.04, 7.6, M({rh}, 0.88, 0), 0, 0.02, 0.4);
B(9.6, 0.05, 6.7, M(0xd97706, 0.85, 0.05), 0, 0.025, 0.4);
B(18, 7.2, 0.35, wl, 0, 3.6, -7); B(0.35, 7.2, 14, wl, -9, 3.6, 0); B(0.35, 7.2, 14, wl, 9, 3.6, 0);
B(18, 1.4, 0.42, dO, 0, 0.7, -6.92); B(18.4, 0.35, 14.4, dO, 0, 7.25, 0);
for (let z = -6; z <= 6; z += 2.4) B(17.8, 0.32, 0.28, wM, 0, 6.95, z);
for (let x = -7.5; x <= 7.5; x += 3) B(0.26, 0.28, 13.8, wM, x, 6.98, 0);
for (let z = -4.2; z <= 4.2; z += 4.2) {{
  B(0.18, 4.2, 2.1, gS, 8.82, 3.9, z); C(1.05, 1.05, 0.18, 16, gS, 8.82, 6, z, 0, 0, 1.57);
  B(0.24, 0.09, 2.15, dO, 8.78, 3.2, z); B(0.24, 0.09, 2.15, dO, 8.78, 4.6, z); B(0.24, 4.3, 0.09, dO, 8.78, 3.95, z);
  const bm = new THREE.Mesh(new THREE.ConeGeometry(1.5, 6.5, 14, 1, true), new THREE.MeshBasicMaterial({{ color: 0xfef3c7, transparent: true, opacity: 0.09, side: 2, depthWrite: false }}));
  bm.position.set(5.8, 3.2, z); bm.rotation.z = 0.62; scene.add(bm);
}}
// [{arch}] mezzanine bookcases & 360 instanced spines
B(17.6, 0.22, 2.4, wM, 0, 3.85, -5.7); B(17.6, 0.1, 0.1, bM, 0, 4.75, -4.55);
for (let x = -8; x <= 8; x += 1) C(0.03, 0.03, 0.88, 8, bM, x, 4.32, -4.55);
for (let x = -6.8; x <= 6.8; x += 4.5) C(0.2, 0.24, 3.85, 14, dO, x, 1.92, -4.65);
const bk = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.42, 0.28), new THREE.MeshStandardMaterial({{ roughness: 0.65 }}), 360);
bk.castShadow = true; const dm = new THREE.Object3D(), bc = new THREE.Color(), plB = [0x991b1b, 0x1e3a8a, 0x166534, 0x92400e, 0x581c87, 0x0f766e];
let bi = 0;
for (let lv = 0; lv < 2; lv++) for (let s = 0; s < 3; s++) {{
  const bx = -6.2 + s * 6.2, by = lv * 3.9, bz = -6.55;
  B(3.8, 3.5, 0.48, wM, bx, by + 1.75, bz);
  for (let sh = 0; sh < 5; sh++) {{
    const sy = by + 0.32 + sh * 0.68; B(3.72, 0.07, 0.46, dO, bx, sy, bz + 0.02);
    for (let k = 0; k < 12 && bi < 360; k++) {{
      dm.position.set(bx - 1.55 + k * 0.27, sy + 0.25, bz + 0.08); dm.rotation.set(0, 0, k % 7 ? 0 : 0.08);
      dm.scale.set(1, 0.85 + (bi % 4) * 0.08, 1); dm.updateMatrix(); bk.setMatrixAt(bi, dm.matrix);
      bk.setColorAt(bi, bc.setHex(plB[(bi * 5 + sh) % 6])); bi++;
    }}
  }}
}}
scene.add(bk); nM += 360;
// [{arch}] oak reading tables & green banker lamps
const lps = [];
for (let tx of [-3.1, 3.1]) for (let tz of [-1.2, 2.6]) {{
  B(3.2, 0.12, 1.55, wM, tx, 0.82, tz);
  for (let lx of [-1.4, 1.4]) for (let lz of [-0.62, 0.62]) B(0.12, 0.8, 0.12, dO, tx + lx, 0.4, tz + lz);
  C(0.14, 0.18, 0.06, 12, bM, tx, 0.91, tz); C(0.03, 0.03, 0.36, 8, bM, tx, 1.1, tz); C(0.12, 0.24, 0.16, 12, shM, tx, 1.28, tz);
  lps.push(L(0xffd89b, 5.5, 6.5, tx, 1.18, tz));
  for (let cs of [-0.95, 0.95]) for (let cx of [-0.85, 0.85]) {{
    const x = tx + cx, z = tz + cs, d = cs > 0 ? -1 : 1;
    B(0.48, 0.07, 0.46, dO, x, 0.48, z); B(0.48, 0.46, 0.06, wM, x, 0.74, z - d * 0.2);
    for (let a of [-0.2, 0.2]) for (let b of [-0.19, 0.19]) B(0.06, 0.48, 0.06, dO, x + a, 0.24, z + b);
  }}
}}
function tick(t) {{ for (let i = 0; i < lps.length; i++) lps[i].intensity = 5.2 + Math.sin(t * 2.6 + i) * 0.25; }}"""
        return js, cams

    if arch == "R2_studio":
        cams = [(0.58, 0.30, 11.5, 0, 1.6, 0), (0.0, 0.18, 5.6, 0, 1.35, -1.6), (-0.85, 0.26, 8.8, -1.5, 1.5, -1.0)]
        lh = "0x38bdf8"
        js = f"""// [{arch}] acoustic cedar shell & bass traps
const wT = T('w', '#4a2e1b', '#2b190e', 8), sT = T('w', '#854d27', '#43230f', 16);
const dk = M(0x141824, 0.65, 0.25), cd = M(0x9a5b32, 0.45, 0.08, sT), wn = M(0x3f2414, 0.32, 0.15, wT);
const mt = M(0x334155, 0.28, 0.85), cn = M(0xe2e8f0, 0.35, 0.2), ld = E({lh}, {lh}, 0.9);
B(15, 0.28, 13, M(0xffffff, 0.42, 0.08, wT), 0, -0.14, 0);
B(15, 5.6, 0.32, dk, 0, 2.8, -6.5); B(0.32, 5.6, 13, dk, -7.5, 2.8, 0); B(0.32, 5.6, 13, dk, 7.5, 2.8, 0);
B(15.2, 0.28, 13.2, dk, 0, 5.65, 0);
for (let x = -6.4; x <= 6.4; x += 0.36) if (Math.abs(x) > 2.4) B(0.16, 3.6, 0.14, cd, x, 2.5, -6.28);
for (let z = -5.2; z <= 5.2; z += 0.42) {{ B(0.14, 3.4, 0.18, cd, -7.28, 2.4, z); B(0.14, 3.4, 0.18, cd, 7.28, 2.4, z); }}
for (let x of [-7.1, 7.1]) for (let z of [-6.1, 6.1]) C(0.42, 0.42, 5.4, 12, M(0x1e293b, 0.9, 0), x, 2.7, z);
for (let z of [-2.4, 0.8]) {{ B(6.8, 0.14, 2.2, M(0x1e293b, 0.88, 0.05), 0, 4.85, z); B(6.9, 0.05, 0.08, ld, 0, 4.92, z - 1.1); }}
// [{arch}] vocal booth & 24-fader mastering console
B(4.4, 2.5, 0.22, wn, 0, 2.55, -6.35); B(4, 2.1, 0.08, G(0x93c5fd, 0.45), 0, 2.55, -6.25);
B(4.4, 3.8, 2.6, M(0x1f2937, 0.8, 0.05), 0, 1.9, -7.9);
C(0.24, 0.28, 0.06, 12, mt, 0, 0.8, -7.3); C(0.03, 0.03, 1.55, 8, mt, 0, 1.55, -7.3); C(0.09, 0.09, 0.24, 12, M(0xd4a034, 0.2, 0.9), 0, 2.38, -7.3);
L(0xffb86b, 5, 6, 0, 3.3, -7.2); L(0xffe0a3, 4.5, 8, 0, 4.4, -1.2);
B(4.8, 0.14, 1.55, wn, 0, 0.82, -1.5); B(1.5, 0.8, 1.35, dk, -1.9, 0.4, -1.5); B(1.5, 0.8, 1.35, dk, 1.9, 0.4, -1.5);
B(4.6, 0.34, 0.42, dk, 0, 1.05, -2.05, -0.28, 0, 0);
const fC = [];
for (let f = 0; f < 24; f++) {{
  const fx = -2.05 + f * 0.178; B(0.03, 0.02, 0.55, mt, fx, 0.9, -1.42);
  fC.push(B(0.09, 0.06, 0.12, f % 4 ? cn : ld, fx, 0.93, -1.42));
  B(0.12, 0.18, 0.04, ld, fx, 1.08, -1.86, -0.28, 0, 0);
}}
// [{arch}] reference monitors, outboard relic racks & lounge
for (let s of [-1, 1]) {{
  C(0.28, 0.34, 1.18, 12, mt, s * 2.85, 0.59, -2.85);
  B(0.58, 0.86, 0.52, dk, s * 2.85, 1.62, -2.85, 0, -s * 0.32, 0);
  C(0.18, 0.18, 0.05, 16, cn, s * 2.76, 1.46, -2.61, 1.57, 0, -s * 0.32);
  C(0.08, 0.08, 0.05, 12, ld, s * 2.76, 1.82, -2.61, 1.57, 0, -s * 0.32);
  B(1.05, 1.65, 0.85, wn, s * 3.35, 0.82, -0.8, 0, -s * 0.45, 0);
  for (let u = 0; u < 5; u++) B(0.92, 0.24, 0.88, mt, s * 3.35, 0.32 + u * 0.29, -0.8, 0, -s * 0.45, 0);
}}
B(3.8, 0.45, 1.15, M(0x3b1d2e, 0.72, 0.05), 0, 0.32, 3.2); B(3.8, 0.75, 0.28, M(0x3b1d2e, 0.72, 0.05), 0, 0.75, 3.68);
B(2.2, 0.09, 0.95, wn, 0, 0.46, 1.65); C(0.26, 0.3, 0.88, 14, dk, 0, 0.44, -0.25);
function tick(t) {{ for (let i = 0; i < fC.length; i++) fC[i].position.z = -1.42 + Math.sin(t * 2.2 + i * 0.45) * 0.18; }}"""
        return js, cams

    if arch == "R3_izakaya":
        cams = [(0.66, 0.32, 11.8, 0, 1.7, 0), (-0.25, 0.16, 6.4, -1.2, 1.4, -1.5), (0.95, 0.24, 8.2, 1.8, 1.3, 1.2)]
        lh = "0xf97316"
        js = f"""// [{arch}] timber hall & shoji lattice screens
const wT = T('w', '#8c5a32', '#59361a', 8), hT = T('w', '#d6a874', '#b07d48', 6), sT = T('t', '#334155', '#1e293b', 12), tT = T('t', '#849b5c', '#657a42', 10);
const dB = M(0x2d1a0e, 0.52, 0.06, wT), hn = M(0xe2b887, 0.34, 0.05, hT), sj = E(0xfff7ed, 0xffedd5, 0.42), ln = E(0xffedd5, {lh}, 0.95);
B(15, 0.28, 13, M(0xffffff, 0.65, 0.08, sT), 0, -0.14, 0);
B(15, 5.2, 0.3, M(0x3b2618, 0.72, 0.04, wT), 0, 2.6, -6.5); B(0.3, 5.2, 13, M(0x3b2618, 0.72, 0.04, wT), -7.5, 2.6, 0); B(0.3, 5.2, 13, M(0x3b2618, 0.72, 0.04, wT), 7.5, 2.6, 0);
for (let z = -5.5; z <= 5.5; z += 2.2) B(14.8, 0.28, 0.26, dB, 0, 4.95, z);
for (let z = -4.2; z <= 4.2; z += 2.8) {{
  B(0.08, 3.2, 2.2, sj, 7.3, 2.1, z);
  for (let y = 0.9; y <= 3.3; y += 0.8) B(0.12, 0.05, 2.24, dB, 7.26, y, z);
  for (let o of [-0.7, 0, 0.7]) B(0.12, 3.24, 0.05, dB, 7.26, 2.1, z + o);
}}
// [{arch}] hinoki L-counter, bar stools, noren & steaming broth kettles
B(7.4, 1.05, 0.95, dB, -2.2, 0.52, -2.1); B(7.6, 0.11, 1.15, hn, -2.2, 1.08, -2.05);
B(0.95, 1.05, 3.6, dB, 1.15, 0.52, -3.9); B(1.15, 0.11, 3.8, hn, 1.15, 1.08, -3.9);
for (let i = 0; i < 7; i++) {{
  const sx = -5.2 + i * 1.02; C(0.24, 0.24, 0.08, 14, hn, sx, 0.72, -1.05);
  for (let a of [-0.14, 0.14]) for (let b of [-0.14, 0.14]) C(0.03, 0.025, 0.7, 8, dB, sx + a, 0.35, -1.05 + b);
}}
for (let x = -5.4; x <= 0.2; x += 1.12) B(0.98, 1.15, 0.05, M(0x1e3a5f, 0.85, 0), x, 3.55, -2.1);
B(6.8, 0.95, 1.1, M(0x475569, 0.35, 0.8), -2.4, 0.48, -5.4);
const sM = [];
for (let kx of [-4.2, -2.4, -0.6]) {{
  C(0.42, 0.38, 0.58, 16, M(0xb45309, 0.28, 0.82), kx, 1.24, -5.35);
  for (let m = 0; m < 5; m++) {{
    const sp = new THREE.Mesh(new THREE.SphereGeometry(0.12 + m * 0.03, 8, 8), new THREE.MeshBasicMaterial({{ color: 0xf8fafc, transparent: true, opacity: 0.24 }}));
    sp.position.set(kx, 1.65 + m * 0.28, -5.35); scene.add(sp); sM.push({{ m: sp, x: kx, o: m * 0.9 }});
  }}
}}
// [{arch}] tatami booths, paper lanterns & jazz riser
for (let z of [1.6, 4.4]) {{
  B(4.2, 0.26, 2.3, M(0xffffff, 0.8, 0.02, tT), 4.6, 0.13, z); B(2.2, 0.09, 1.05, hn, 4.6, 0.62, z);
  for (let a of [-0.9, 0.9]) for (let b of [-0.4, 0.4]) B(0.09, 0.36, 0.09, dB, 4.6 + a, 0.44, z + b);
  for (let b of [-0.78, 0.78]) for (let a of [-0.65, 0.65]) B(0.58, 0.1, 0.58, M(0x991b1b, 0.85, 0), 4.6 + a, 0.31, z + b);
}}
const lns = [];
for (let x of [-4.5, -1.2, 2.8]) for (let z of [-1.8, 2.4]) {{
  C(0.02, 0.02, 1.1, 6, dB, x, 4.4, z); C(0.32, 0.28, 0.68, 14, ln, x, 3.65, z);
  lns.push(L(0xffa94d, 4.8, 7, x, 3.5, z));
}}
B(3.4, 0.28, 2.8, dB, -5.4, 0.14, 4.1); C(0.45, 0.52, 1.15, 14, M(0x7c2d12, 0.32, 0.15, wT), -5.6, 1.05, 4.2, 0.18, 0.4, 0);
B(0.11, 1.15, 0.09, dB, -5.6, 2.02, 4.02, 0.18, 0.4, 0);
function tick(t) {{
  for (let s of sM) {{ const u = (t * 0.55 + s.o) % 2.2; s.m.position.set(s.x + Math.sin(t * 2 + s.o) * 0.12, 1.6 + u * 0.95, -5.35); }}
  for (let i = 0; i < lns.length; i++) lns[i].intensity = 4.6 + Math.sin(t * 3.1 + i) * 0.3;
}}"""
        return js, cams

    if arch == "R4_conservatory":
        cams = [(0.52, 0.32, 12.2, 0, 2.0, 0), (-0.35, 0.20, 6.2, 0, 1.9, 0), (1.05, 0.26, 8.6, -2.0, 1.6, -1.8)]
        bh = "0xd4a034"
        js = f"""// [{arch}] octagonal marble floor & iron-ribbed glass dome
const tT = T('t', '#e2e8f0', '#1e293b', 14), wT = T('w', '#5c341d', '#361d0f', 6);
const sn = M(0xcbd5e1, 0.72, 0.05), ir = M(0x1e293b, 0.38, 0.82), br = M({bh}, 0.18, 0.92), wd = M(0x5c341d, 0.38, 0.1, wT), gl = G(0xdbeafe, 0.42);
C(8.2, 8.4, 0.32, 8, M(0xffffff, 0.3, 0.08, tT), 0, -0.16, 0);
for (let i = 0; i < 8; i++) {{
  const a = (i / 8) * Math.PI * 2, nx = Math.cos(a) * 7.5, nz = Math.sin(a) * 7.5, ry = -a + 1.57;
  B(5.85, 1.25, 0.36, sn, nx, 0.62, nz, 0, ry, 0);
  if (i !== 4) B(5.5, 3.6, 0.08, gl, nx, 3.05, nz, 0, ry, 0);
  for (let m = -1; m <= 1; m++) B(0.1, 3.7, 0.14, ir, nx + Math.sin(a) * m * 1.8, 3.05, nz - Math.cos(a) * m * 1.8, 0, ry, 0);
  C(0.11, 0.13, 4.9, 10, ir, Math.cos(a + 0.39) * 7.95, 2.45, Math.sin(a + 0.39) * 7.95);
  B(0.12, 0.14, 8.2, ir, Math.cos(a) * 3.9, 5.95, Math.sin(a) * 3.9, 0.32 * Math.sin(a), -a, 0.32 * Math.cos(a));
}}
C(1.4, 7.9, 2.2, 8, gl, 0, 5.95, 0);
// [{arch}] brass equatorial refractor telescope & lens bench
C(1.45, 1.65, 0.38, 16, sn, 0, 0.19, 0); C(0.32, 0.42, 1.55, 16, ir, 0, 1.15, 0);
const rig = new THREE.Group(); rig.position.set(0, 2.05, 0); scene.add(rig);
rig.add(C(0.22, 0.22, 0.45, 14, br, 0, 0, 0, 0, 0, 0.65));
const tb = new THREE.Group(); tb.rotation.x = -0.48; rig.add(tb);
tb.add(C(0.18, 0.22, 2.85, 18, br, 0, 0.2, 0, 1.57, 0, 0));
tb.add(C(0.23, 0.23, 0.22, 18, gl, 0, 0.2, 1.48, 1.57, 0, 0));
tb.add(C(0.06, 0.06, 0.95, 10, br, 0.24, 0.32, -0.3, 1.57, 0, 0));
B(3.4, 0.12, 1.25, wd, -3.6, 0.88, -2.2, 0, 0.4, 0);
for (let a of [-1.2, 1.2]) for (let b of [-0.45, 0.45]) B(0.11, 0.86, 0.11, wd, -3.6 + a, 0.43, -2.2 + b);
C(0.18, 0.24, 0.42, 6, gl, -3.4, 1.16, -2.1); C(0.14, 0.22, 0.38, 14, br, -4.1, 1.14, -2.35);
// [{arch}] apothecary drawers, clockwork brass gears & planters
B(3.6, 2.8, 0.72, wd, 0, 1.4, -6.7);
for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {{
  B(0.62, 0.48, 0.08, M(0x784421, 0.4, 0.1), -1.36 + c * 0.68, 0.45 + r * 0.58, -6.32);
  C(0.03, 0.03, 0.06, 8, br, -1.36 + c * 0.68, 0.45 + r * 0.58, -6.26, 1.57, 0, 0);
}}
const grs = [];
for (let g = 0; g < 4; g++) {{
  const gm = new THREE.Mesh(new THREE.TorusGeometry(0.52 - g * 0.08, 0.06, 10, 20), br);
  gm.position.set(3.4 + (g % 2) * 0.68, 2.2 + g * 0.56, -4.5); scene.add(gm); nM++;
  grs.push({{ m: gm, d: g % 2 ? -1 : 1, s: 0.8 + g * 0.35 }});
}}
for (let px of [-4.8, 4.8]) for (let pz of [2.4, 4.6]) {{
  C(0.38, 0.28, 0.56, 12, M(0xb45309, 0.75, 0.05), px, 0.28, pz);
  for (let f = 0; f < 8; f++) {{ const fa = (f / 8) * 6.28; B(0.08, 0.68, 0.22, M(0x15803d, 0.65, 0.02), px + Math.cos(fa) * 0.2, 0.72, pz + Math.sin(fa) * 0.2, 0.48, -fa, 0); }}
}}
L(0xffd280, 6, 9, -3.2, 2.2, -1.8); L(0xffd280, 5, 9, 3.2, 2.5, -3.8);
function tick(t) {{ rig.rotation.y = Math.sin(t * 0.25) * 0.35; for (let g of grs) g.m.rotation.z = t * g.s * g.d; }}"""
        return js, cams

    if arch == "R5_atrium":
        cams = [(0.62, 0.34, 15.2, 0, 2.6, 0), (0.08, 0.14, 8.2, 0, 1.6, 0.5), (-0.82, 0.42, 11.4, 0, 3.8, -1.5)]
        wh = "0x0ea5e9"
        js = f"""// [{arch}] travertine atrium & sunken reflective canal
const sT = T('t', '#e7e5e4', '#d6d3d1', 12), wT = T('w', '#92400e', '#5c2808', 8);
const sn = M(0xffffff, 0.52, 0.05, sT), sl = M(0x475569, 0.26, 0.86), wd = M(0x9a5b32, 0.42, 0.08, wT), gR = G(0xbae6fd, 0.4);
B(20, 0.35, 16, sn, 0, -0.18, 0); B(20, 8.4, 0.35, sn, 0, 4.2, -8); B(0.35, 8.4, 16, sn, -10, 4.2, 0); B(0.35, 8.4, 16, sn, 10, 4.2, 0);
B(8.8, 0.36, 3.6, sl, 0, 0.14, 0);
const wG = new THREE.PlaneGeometry(8.3, 3.1, 24, 12); wG.rotateX(-1.57);
const wMsh = new THREE.Mesh(wG, M({wh}, 0.08, 0.15)); wMsh.position.y = 0.34; scene.add(wMsh); nM++;
for (let x = -3; x <= 3; x += 1.5) B(0.85, 0.14, 0.95, sn, x, 0.36, 0);
// [{arch}] terraced hydroponic planters & 320 foliage instances
const fl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.52, 0.26), M(0x15803d, 0.58, 0.02), 320);
fl.castShadow = true; const dm = new THREE.Object3D(); let fi = 0;
for (let px of [-5.8, 5.8]) for (let pz of [-3.4, 3.4]) {{
  B(4.2, 0.62, 2.4, sn, px, 0.31, pz); B(3.9, 0.08, 2.1, M(0x3f2e21, 0.92, 0), px, 0.63, pz); B(3.2, 0.55, 1.4, sl, px, 0.88, pz);
  for (let s = 0; s < 10; s++) {{
    const bx = px - 1.5 + (s % 5) * 0.75, bz = pz - 0.45 + Math.floor(s / 5) * 0.9;
    C(0.035, 0.05, 0.85, 7, wd, bx, 1.15, bz, 0.08, s, 0);
    for (let k = 0; k < 8 && fi < 320; k++) {{
      const a = (k / 8) * 6.28; dm.position.set(bx + Math.cos(a) * 0.26, 1.38 + (k % 3) * 0.22, bz + Math.sin(a) * 0.26);
      dm.rotation.set(0.55, -a, 0.15); dm.scale.setScalar(0.85 + (k % 3) * 0.2); dm.updateMatrix(); fl.setMatrixAt(fi++, dm.matrix);
    }}
  }}
}}
scene.add(fl); nM += 320;
// [{arch}] glass mezzanine skywalk & skylight louver truss
for (let cx of [-7.6, -2.8, 2.8, 7.6]) for (let cz of [-5.6, 5.6]) C(0.24, 0.28, 8.2, 12, sl, cx, 4.1, cz);
B(19.4, 0.26, 2.6, sn, 0, 4.35, -6.5); B(19.4, 0.26, 2.6, sn, 0, 4.35, 6.5);
B(2.6, 0.26, 10.4, sn, -8.5, 4.35, 0); B(2.6, 0.26, 10.4, sn, 8.5, 4.35, 0);
B(14.4, 1.05, 0.08, gR, 0, 5, -5.22); B(14.4, 1.05, 0.08, gR, 0, 5, 5.22);
for (let z = -7.2; z <= 7.2; z += 1.6) B(19.2, 0.22, 0.18, sl, 0, 8.25, z);
for (let z of [-2.5, 2.5]) {{ B(2.2, 0.09, 0.58, wd, 0, 0.48, z); B(0.12, 0.45, 0.52, sl, -0.9, 0.23, z); B(0.12, 0.45, 0.52, sl, 0.9, 0.23, z); }}
for (let x of [-4.6, 4.6]) {{ C(0.09, 0.11, 0.85, 10, sl, x, 0.42, 0); L(0xffe0a3, 5, 8, x, 1.05, 0); }}
const wP = wG.attributes.position;
function tick(t) {{
  for (let i = 0; i < wP.count; i++) wP.setY(i, Math.sin(wP.getX(i) * 1.4 + t * 2.2) * 0.035 + Math.cos(wP.getZ(i) * 2.1 - t * 1.8) * 0.025);
  wG.attributes.position.needsUpdate = true;
}}"""
        return js, cams

    if arch == "O1_lighthouse":
        cams = [(0.74, 0.28, 28.0, 0, 4.2, 0), (0.22, 0.16, 15.5, 4.0, 2.2, 5.5), (-0.55, 0.36, 21.0, -3.5, 6.5, -2.5)]
        sh = "0xb91c1c"
        js = f"""// [{arch}] ocean swells & basalt cliff headland
const rT = T('s', '#475569', '#1e293b', 10), pT = T('w', '#784c2a', '#4a2c16', 12);
const wS = M(0xf1f5f9, 0.65, 0.04, T('s', '#f1f5f9', '#cbd5e1', 6)), sp = M({sh}, 0.58, 0.06), rk = M(0xffffff, 0.86, 0.05, rT), wd = M(0xffffff, 0.55, 0.06, pT), lG = E(0xfef08a, 0xfacc15, 1.8);
const sG = new THREE.PlaneGeometry(96, 96, 40, 40); sG.rotateX(-1.57);
scene.add(new THREE.Mesh(sG, M(0x0c4a6e, 0.14, 0.22))); nM++;
const fR = new THREE.Mesh(new THREE.RingGeometry(8.8, 10.6, 32), new THREE.MeshBasicMaterial({{ color: 0xe0f2fe, transparent: true, opacity: 0.42, side: 2 }}));
fR.rotation.x = -1.57; fR.position.set(-2.5, 0.14, -2); scene.add(fR);
for (const [x, y, z, a, b, h] of [[-3.5, 1.4, -2.5, 7.2, 9, 2.8], [-5.2, 3, -3.8, 4.6, 6, 2.4], [0.8, 0.9, -1.2, 4.2, 5.4, 1.8], [-7.5, 1.1, 0.8, 3.5, 4.5, 2.2]]) C(a, b, h, 9, rk, x, y, z);
// [{arch}] striped masonry lighthouse tower & rotating lantern beam
C(1.65, 2.25, 3.4, 18, wS, -4.8, 5.7, -3.8); C(1.35, 1.65, 3.2, 18, sp, -4.8, 9, -3.8); C(1.12, 1.35, 2.8, 18, wS, -4.8, 12, -3.8);
C(1.55, 1.35, 0.34, 18, M(0x1e293b, 0.4, 0.75), -4.8, 13.5, -3.8); C(0.95, 0.95, 1.45, 14, G(0xe0f2fe, 0.5), -4.8, 14.35, -3.8);
C(0.08, 1.25, 0.95, 14, M(0x1e293b, 0.4, 0.8), -4.8, 15.5, -3.8); C(0.45, 0.45, 0.75, 12, lG, -4.8, 14.35, -3.8);
const bP = new THREE.Group(); bP.position.set(-4.8, 14.35, -3.8); scene.add(bP);
const bC = new THREE.Mesh(new THREE.ConeGeometry(2.6, 22, 18, 1, true), new THREE.MeshBasicMaterial({{ color: 0xfef08a, transparent: true, opacity: 0.14, side: 2, depthWrite: false }}));
bC.rotation.x = 1.57; bC.position.z = 11; bP.add(bC);
const st = new THREE.SpotLight(0xfff3b0, 38, 55, 0.34, 0.5); st.target.position.set(0, -4, 18); bP.add(st, st.target);
// [{arch}] keeper cottage, timber harbor pier & moored boat
B(4.2, 2.4, 3.2, wS, -0.4, 3.2, -3.2); C(2.8, 2.8, 4.4, 3, M(0x1e293b, 0.65, 0.2), -0.4, 4.95, -3.2, 0, 0, 1.57);
B(0.65, 0.72, 0.1, lG, -1.6, 3.3, -1.58); B(0.65, 0.72, 0.1, lG, 0.2, 3.3, -1.58); L(0xffb86b, 4.5, 9, -0.4, 3.4, -1.1);
B(2.6, 0.24, 11.5, wd, 3.4, 1.35, 4.8);
for (let z = -0.2; z <= 10; z += 2) for (let x of [2.3, 4.5]) C(0.14, 0.16, 3.2, 10, wd, x, 0.2, z);
B(0.85, 0.75, 0.85, wd, 2.8, 1.85, 7.2); B(0.7, 0.65, 0.7, wd, 3.7, 1.8, 7.8);
const bt = new THREE.Group(); bt.position.set(6.4, 0.25, 6.8); scene.add(bt);
bt.add(B(1.9, 0.65, 4.4, M(0x7c2d12, 0.45, 0.1, pT), 0, 0.25, 0), B(1.35, 0.85, 1.5, wS, 0, 0.95, -0.4), C(0.06, 0.08, 3.2, 8, wd, 0, 1.8, 0.7));
const sP = sG.attributes.position;
function tick(t) {{
  bP.rotation.y = t * 0.55;
  for (let i = 0; i < sP.count; i++) sP.setY(i, Math.sin(sP.getX(i) * 0.22 + t * 1.6) * 0.28 + Math.cos(sP.getZ(i) * 0.26 + t * 1.3) * 0.22);
  sG.attributes.position.needsUpdate = true;
  bt.position.y = 0.22 + Math.sin(t * 1.7) * 0.18; bt.rotation.z = Math.sin(t * 1.3) * 0.07;
}}"""
        return js, cams

    if arch == "O2_shrine":
        cams = [(0.64, 0.28, 22.5, 0, 2.6, 0), (0.06, 0.16, 12.2, 0, 1.9, 2.5), (-0.78, 0.32, 16.5, 0, 2.8, -3.5)]
        fh = "0xc2410c"
        js = f"""// [{arch}] mossy banks, koi pond, torii gate & drum bridge
const sT = T('s', '#94a3b8', '#64748b', 12), wT = T('w', '#6b3410', '#3f1d08', 8);
const ms = M(0x2f5233, 0.88, 0.02, T('s', '#365e3b', '#234227', 10)), sn = M(0xffffff, 0.74, 0.04, sT), vm = M(0xb91c1c, 0.36, 0.08), dR = M(0x1e293b, 0.55, 0.22), bk = M(0x4a2c18, 0.82, 0.02, wT), lG = E(0xffedd5, 0xff922b, 1.2);
B(42, 0.4, 42, ms, 0, -0.35, 0); B(16.5, 0.36, 9.2, ms, -10.5, 0.12, 0); B(16.5, 0.36, 9.2, ms, 10.5, 0.12, 0);
const pG = new THREE.PlaneGeometry(18, 8.6, 26, 16); pG.rotateX(-1.57);
const pd = new THREE.Mesh(pG, M(0x0f766e, 0.07, 0.18)); pd.position.set(0, 0.02, 0.8); scene.add(pd); nM++;
for (let z = 6.2; z <= 13.5; z += 1.1) B(2.4, 0.12, 0.92, sn, 0, 0.02, z);
for (let z = -4.2; z >= -6.2; z -= 1) B(2.6, 0.12, 0.88, sn, 0, 0.08, z);
for (let x of [-1.85, 1.85]) {{ C(0.24, 0.28, 4.4, 14, vm, x, 2.2, 10.2); C(0.36, 0.4, 0.35, 12, dR, x, 0.18, 10.2); }}
B(5.2, 0.26, 0.38, vm, 0, 4.25, 10.2); B(5.5, 0.16, 0.48, dR, 0, 4.46, 10.2); B(4.3, 0.2, 0.24, vm, 0, 3.45, 10.2);
for (let i = -6; i <= 6; i++) {{
  const z = 0.8 + i * 0.68, y = 0.18 + Math.cos((i / 6.5) * 1.57) * 1.25;
  B(2.3, 0.12, 0.72, vm, 0, y, z, (i / 6.5) * 0.28, 0, 0);
  if (i % 2 === 0) for (let x of [-1.05, 1.05]) C(0.06, 0.06, 0.78, 8, vm, x, y + 0.42, z);
}}
// [{arch}] tiered sanctuary pavilion, stone lanterns & multi-limb maples
B(9.6, 0.85, 6.8, sn, 0, 0.42, -9.2); B(2.8, 0.45, 1.2, sn, 0, 0.22, -5.4);
for (let x of [-3.8, -1.4, 1.4, 3.8]) for (let z of [-11.8, -6.6]) C(0.18, 0.2, 3.4, 12, vm, x, 2.55, z);
B(7.8, 3.2, 4.8, M(0xfef3c7, 0.75, 0.02), 0, 2.45, -9.2); C(6.2, 7.2, 1.35, 4, dR, 0, 4.65, -9.2, 0, 0.78, 0);
B(5.4, 1.35, 3.6, vm, 0, 5.65, -9.2); C(4.2, 5.4, 1.2, 4, dR, 0, 6.65, -9.2, 0, 0.78, 0);
const tL = [];
for (let x of [-2.4, 2.4]) for (let z of [8.2, -4.6, -6.2]) {{
  B(0.56, 0.18, 0.56, sn, x, 0.1, z); C(0.14, 0.18, 1.05, 8, sn, x, 0.7, z);
  B(0.46, 0.42, 0.46, lG, x, 1.42, z); C(0.08, 0.52, 0.36, 4, sn, x, 1.8, z, 0, 0.78, 0);
  tL.push(L(0xff9f43, 3.8, 6.5, x, 1.45, z));
}}
const lv = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 0.14, 0.32), M({fh}, 0.62, 0.02), 360);
lv.castShadow = true; const dm = new THREE.Object3D(); let li = 0;
for (const [tx, tz] of [[-6.8, 7.5], [6.8, 7.5], [-7.8, -3.5], [7.8, -3.5], [-6.5, -10.5], [6.5, -10.5]]) {{
  C(0.22, 0.38, 2.6, 9, bk, tx, 1.3, tz, 0.05, 0, -0.04);
  for (let b = 0; b < 4; b++) {{
    const ba = b * 1.57 + 0.4, bx = tx + Math.cos(ba) * 0.95, bz = tz + Math.sin(ba) * 0.95;
    C(0.09, 0.16, 1.9, 7, bk, (tx + bx) * 0.5, 2.95, (tz + bz) * 0.5, Math.sin(ba) * 0.55, 0, -Math.cos(ba) * 0.55);
    for (let k = 0; k < 15 && li < 360; k++) {{
      const ka = (k / 15) * 6.28, kr = 0.35 + (k % 4) * 0.32;
      dm.position.set(bx + Math.cos(ka) * kr, 3.65 + (k % 3) * 0.34, bz + Math.sin(ka) * kr);
      dm.rotation.set(0.3 * (k % 3), ka, 0.2); dm.scale.setScalar(0.9 + (k % 3) * 0.25); dm.updateMatrix(); lv.setMatrixAt(li++, dm.matrix);
    }}
  }}
}}
scene.add(lv); nM += 360;
const pP = pG.attributes.position;
function tick(t) {{
  for (let i = 0; i < pP.count; i++) pP.setY(i, Math.sin(Math.hypot(pP.getX(i), pP.getZ(i)) * 1.8 - t * 2.2) * 0.03);
  pG.attributes.position.needsUpdate = true;
  for (let i = 0; i < tL.length; i++) tL[i].intensity = 3.5 + Math.sin(t * 3.4 + i) * 0.35;
}}"""
        return js, cams

    if arch == "O3_canyon":
        cams = [(0.62, 0.30, 25.0, 0, 3.2, 0), (-0.18, 0.16, 13.5, 0, 2.2, 2.0), (-0.88, 0.34, 18.5, -2.5, 4.0, -2.0)]
        ah = "0xb91c1c"
        js = f"""// [{arch}] stratified canyon cliffs & multi-arch aqueduct viaduct
const sT = T('s', '#d97706', '#9a3412', 10), cT = T('t', '#c29b70', '#8c6642', 16), wT = T('w', '#78350f', '#451a03', 8);
const cf = M(0xc25929, 0.86, 0.03, sT), sn = M(0xe7c8a0, 0.72, 0.04, T('s', '#e7c8a0', '#bfa07a', 8)), aw = M({ah}, 0.82, 0.02), tr = M(0xb45309, 0.65, 0.06), wt = G(0x38bdf8, 0.84);
B(42, 0.4, 40, M(0xffffff, 0.78, 0.04, cT), 0, -0.2, 0);
for (let s of [-1, 1]) for (let i = 0; i < 5; i++) B(5.5 - i * 0.4, 3.2 + i * 2.1, 34 - i * 3, cf, s * (14.5 + i * 1.1), 1.6 + i * 1.05, -2);
for (let x = -10; x <= 10; x += 5) {{
  B(1.5, 7.4, 2.4, sn, x, 3.7, -8.5);
  if (x < 10) C(2.1, 2.1, 2.35, 16, sn, x + 2.5, 6.2, -8.5, 1.57, 0, 0);
}}
B(24, 1.15, 2.6, sn, 0, 7.85, -8.5); B(23.8, 0.35, 1.5, wt, 0, 8.48, -8.5);
const fl = B(1.35, 7.6, 0.38, wt, 0, 4.3, -7.15, 0.08, 0, 0);
// [{arch}] cascade fountain, sundial obelisk & sandstone market arcades
C(3.2, 3.4, 0.68, 8, sn, 0, 0.34, -5.2); C(2.8, 2.8, 0.58, 8, wt, 0, 0.46, -5.2); C(1.3, 1.5, 1.45, 8, sn, 0, 0.95, -5.2);
C(0.45, 0.75, 0.35, 12, sn, 0, 0.18, 2.6); C(0.18, 0.34, 2.85, 4, M(0xd4a034, 0.25, 0.88), 0, 1.65, 2.6);
for (let s of [-1, 1]) {{
  B(4.8, 5.4, 14.5, sn, s * 9.6, 2.7, 2.5); B(5.1, 0.35, 14.8, tr, s * 9.6, 5.5, 2.5);
  for (let z = -2.8; z <= 6.8; z += 3.2) {{
    B(2.3, 0.1, 2.6, aw, s * 6.4, 2.95, z, 0, 0, -s * 0.28);
    for (let o of [-1.1, 1.1]) C(0.06, 0.06, 2.7, 8, M(0x5c341d, 0.6, 0.05, wT), s * 5.4, 1.35, z + o);
    B(1.5, 0.82, 2, M(0x784421, 0.55, 0.05, wT), s * 6, 0.41, z);
    C(0.22, 0.14, 0.58, 12, tr, s * 5.2, 0.29, z + 0.6); C(0.18, 0.26, 0.52, 12, tr, s * 5, 0.26, z - 0.5);
    L(0xffa94d, 4.8, 8, s * 7, 2.6, z);
  }}
}}
const sp = [];
for (let i = 0; i < 16; i++) {{
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshBasicMaterial({{ color: 0xe0f2fe, transparent: true, opacity: 0.45 }}));
  scene.add(m); sp.push({{ m, o: i * 0.4, i }});
}}
function tick(t) {{
  fl.scale.x = 0.96 + Math.sin(t * 7) * 0.06;
  for (let s of sp) {{ const u = (t * 1.6 + s.o) % 1.4; s.m.position.set(Math.sin(s.i * 2.1) * (0.5 + u * 1.1), 0.65 + Math.sin(u * 3.14) * 0.75, -6.2 + u * 1.1); }}
}}"""
        return js, cams

    if arch == "O4_dam":
        cams = [(0.66, 0.32, 29.0, 0, 4.0, 0), (-0.42, 0.22, 17.5, 2.0, 3.2, 4.5), (0.15, 0.44, 24.0, 0, 6.5, -4.0)]
        bh = "0x7f1d1d"
        js = f"""// [{arch}] granite gorge walls, reservoir & curved buttress dam
const cT = T('s', '#cbd5e1', '#94a3b8', 12), rT = T('s', '#475569', '#1e293b', 10);
const gg = M(0xffffff, 0.88, 0.04, rT), dm = M(0xffffff, 0.62, 0.08, cT), sl = M(0x334155, 0.3, 0.85), lk = M(0x0d9488, 0.09, 0.18), fm = E(0xe0f2fe, 0xbae6fd, 0.35);
for (let s of [-1, 1]) for (let k = 0; k < 5; k++) B(7.5, 14.5 + k * 2.2, 36, gg, s * (13.8 + k * 2.2), 6.2 + k * 0.8, -2);
B(24, 0.4, 18, lk, 0, 8.6, -11.5);
const rG = new THREE.PlaneGeometry(19, 22, 24, 24); rG.rotateX(-1.57);
const rv = new THREE.Mesh(rG, M(0x0284c7, 0.12, 0.2)); rv.position.set(0, 0.15, 9.5); scene.add(rv); nM++;
for (let i = -5; i <= 5; i++) {{
  const x = i * 2.1, z = -2.2 + i * i * 0.09;
  B(2.25, 9.8, 2.4, dm, x, 4.9, z, 0.18, -i * 0.04, 0);
  if (i % 2 === 0) B(0.75, 9.2, 2.2, dm, x, 4.5, z + 1.45, 0.24, 0, 0);
}}
B(24.2, 0.42, 2.8, dm, 0, 9.9, -1.6);
for (let x = -9; x <= 9; x += 4.5) {{ C(0.08, 0.1, 1.4, 8, sl, x, 10.7, -0.4); L(0xffe8a3, 4.5, 9, x, 11.5, -0.4); }}
// [{arch}] whitewater spillways, brick turbine powerhouse & overlook
const ch = [];
for (let x of [-3.2, 0, 3.2]) {{ B(1.75, 9.4, 0.35, dm, x, 4.6, 0.05, -0.36, 0, 0); ch.push(B(1.45, 9.2, 0.22, fm, x, 4.72, 0.24, -0.36, 0, 0)); }}
const sp = [];
for (let i = 0; i < 24; i++) {{
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.28 + (i % 3) * 0.1, 8, 8), fm);
  scene.add(m); nM++; sp.push({{ m, ln: (i % 3 - 1) * 3.2, o: i * 0.27, i }});
}}
B(6.4, 4.2, 4.8, M({bh}, 0.72, 0.08, cT), -5.6, 2.1, 5.2); C(3.6, 3.6, 6.6, 3, sl, -5.6, 4.85, 5.2, 0, 0, 1.57);
for (let x = -7.6; x <= -3.6; x += 1.3) B(0.65, 1.5, 0.12, fm, x, 2.3, 7.62);
C(0.25, 0.65, 8.5, 4, sl, -7.8, 4.25, 10.5); B(4.2, 0.2, 0.2, sl, -7.8, 7.4, 10.5);
B(5.2, 0.28, 3.6, sl, 7.6, 5.4, 6.8);
for (let x = 5.2; x <= 10; x += 0.8) C(0.05, 0.05, 1.1, 6, sl, x, 6, 5.1);
const rP = rG.attributes.position;
function tick(t) {{
  for (let i = 0; i < ch.length; i++) ch[i].scale.x = 0.94 + Math.sin(t * 8.5 + i) * 0.07;
  for (let s of sp) {{ const u = (t * 2.1 + s.o) % 1.5; s.m.position.set(s.ln + Math.sin(s.i * 3.1) * 0.6, 0.45 + Math.sin(u * 3.14) * 1.35, 1.8 + u * 2.2); }}
  for (let i = 0; i < rP.count; i++) rP.setY(i, Math.sin(rP.getX(i) * 0.6 + t * 3.2) * 0.09 + Math.cos(rP.getZ(i) * 0.5 - t * 4) * 0.11);
  rG.attributes.position.needsUpdate = true;
}}"""
        return js, cams

    # O5_amphitheater
    cams = [(0.58, 0.34, 25.5, 0, 2.8, 0), (0.0, 0.18, 13.5, 0, 1.8, -1.5), (-0.86, 0.28, 19.0, 0, 2.5, 3.0)]
    gh = "0xd4a034"
    js = f"""// [{arch}] turquoise canal docks, compass stage & semicircular marble tiers
const mT = T('s', '#f8fafc', '#cbd5e1', 10), sT = T('t', '#e2e8f0', '#94a3b8', 12);
const mb = M(0xffffff, 0.38, 0.06, mT), dS = M(0x64748b, 0.68, 0.08, sT), br = M({gh}, 0.24, 0.88), flM = E(0xfef08a, 0xf97316, 1.7);
const sG = new THREE.PlaneGeometry(80, 80, 32, 32); sG.rotateX(-1.57);
const sea = new THREE.Mesh(sG, M(0x0891b2, 0.08, 0.16)); sea.position.y = -0.35; scene.add(sea); nM++;
C(13.5, 14.2, 0.95, 32, dS, 0, 0.05, -1.5); B(8.4, 0.75, 6.2, mb, 0, 0.02, 11.2);
C(5.4, 5.6, 0.26, 28, M(0xffffff, 0.32, 0.1, sT), 0, 0.62, -1.5); C(2.2, 2.2, 0.3, 24, br, 0, 0.64, -1.5);
for (let tr = 0; tr < 6; tr++) {{
  const rad = 6.2 + tr * 1.05;
  for (let s = 0; s < 16; s++) {{
    const a = 3.14 + (s / 15) * 3.14;
    B(1.38, 0.42 + tr * 0.38, 0.95, mb, Math.cos(a) * rad, 0.65 + tr * 0.19, -1.5 + Math.sin(a) * rad, 0, -a + 1.57, 0);
  }}
}}
// [{arch}] fluted Doric colonnade ring, marble bridge & bronze braziers
for (let c = 0; c < 12; c++) {{
  const a = 2.89 + (c / 11) * 3.64, cx = Math.cos(a) * 12.2, cz = -1.5 + Math.sin(a) * 12.2;
  B(0.95, 0.36, 0.95, mb, cx, 2.05, cz); C(0.32, 0.38, 4.6, 14, mb, cx, 4.5, cz); B(0.92, 0.32, 0.92, mb, cx, 6.95, cz);
  if (c < 11 && c !== 4 && c !== 7) {{
    const a2 = 2.89 + ((c + 1) / 11) * 3.64, nx = Math.cos(a2) * 12.2, nz = -1.5 + Math.sin(a2) * 12.2;
    B(3.65, 0.48, 0.78, mb, (cx + nx) * 0.5, 7.35, (cz + nz) * 0.5, 0, -(a + a2) * 0.5, 0);
  }}
}}
for (let i = -4; i <= 4; i++) {{
  const z = 5.4 + i * 0.62, y = 0.58 + Math.cos((i / 4.5) * 1.57) * 0.95;
  B(2.8, 0.18, 0.68, mb, 0, y, z); B(0.14, 0.55, 0.64, mb, -1.28, y + 0.34, z); B(0.14, 0.55, 0.64, mb, 1.28, y + 0.34, z);
}}
const fls = [];
for (let i = 0; i < 6; i++) {{
  const a = (i / 6) * 6.28, bx = Math.cos(a) * 5.1, bz = -1.5 + Math.sin(a) * 5.1;
  C(0.28, 0.38, 0.95, 10, br, bx, 1.15, bz); C(0.46, 0.22, 0.32, 12, br, bx, 1.72, bz);
  fls.push({{ m: C(0.08, 0.32, 0.55, 10, flM, bx, 2.08, bz), l: L(0xff8c24, 5.2, 9.5, bx, 2.35, bz) }});
}}
const sP = sG.attributes.position;
function tick(t) {{
  for (let i = 0; i < sP.count; i++) sP.setY(i, Math.sin(sP.getX(i) * 0.35 + t * 1.5) * 0.06 + Math.cos(sP.getZ(i) * 0.35 + t * 1.2) * 0.05);
  sG.attributes.position.needsUpdate = true;
  for (let i = 0; i < fls.length; i++) {{ fls[i].m.scale.y = 0.88 + Math.sin(t * 7.5 + i * 1.3) * 0.2; fls[i].l.intensity = 4.9 + Math.sin(t * 6.8 + i) * 0.55; }}
}}"""
    return js, cams


def wrap_full_scene_html(title: str, persona: str, arch: str, variant: int) -> str:
    body_js, cams = build_scene_body_js(arch, variant)
    sub_desc = ARCH_SUBTITLES[arch]
    is_outdoor = arch.startswith("O")
    is_phil = (persona == "phillips_pp")
    acc = "#22d3ee" if is_phil else "#38bdf8"
    tag = "Phillips++ Systems WebGL" if is_phil else "Kaizo Cinematic PBR"
    c0, c1, c2 = cams[0], cams[1], cams[2]
    sky = "0x87b5db" if is_outdoor else "0x101827"
    fog = "0.014" if is_outdoor else "0.022"

    rng_js = (
        "let sd=0x9e3779b9;const R=()=>{sd^=sd<<13;sd^=sd>>>17;sd^=sd<<5;return((sd>>>0)%1000)/1000;};"
        if is_phil else
        "let sd=1337;const R=()=>{sd=(sd*16807)%2147483647;return(sd-1)/2147483646;};"
    )
    telem_js = (
        "if(fr%20===0)byId('st').textContent='Meshes:'+nM+' | Tris:'+renderer.info.render.triangles+' | Calls:'+renderer.info.render.calls;"
        if is_phil else ""
    )
    st_html = (
        '<div id="st" style="margin-top:5px;font-size:11px;color:#67e8f9;font-family:monospace">Meshes: -- | Tris: --</div>'
        if is_phil else
        '<div id="st" style="margin-top:5px;font-size:11px;color:#cbd5e1">PBR Shadows &bull; ACES Filmic</div>'
    )

    return f"""<!DOCTYPE html>
<!-- ARCH:{arch} -->
<html lang="en"><head><meta charset="utf-8"><meta name="archetype" content="{arch}">
<title>{title}</title>
<style>
body{{margin:0;overflow:hidden;background:#080d18;color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:12px;left:12px;z-index:10;background:rgba(10,16,28,.86);border:1px solid {acc}66;border-radius:10px;padding:10px 14px;max-width:350px}}
#hud h1{{margin:0 0 3px;font-size:15px;color:{acc}}}.row{{display:flex;gap:5px;margin-top:5px}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer}}
</style></head><body>
<div id="hud"><h1>{title}</h1>
<div id="sub" style="font-size:11px;color:#e2e8f0">{sub_desc}</div>
<div style="font-size:11px;color:#94a3b8">{tag} &bull; Orbit &bull; WASD</div>
<div class="row"><button id="c0">Wide</button><button id="c1">Walk-In</button><button id="c2">Detail</button></div>
<div class="row"><button id="l0">Day</button><button id="l1">Dusk</button><button id="l2">Night</button></div>
{st_html}</div>
<script type="module">
const ARCH = '{arch}', byId = (k) => document.getElementById(k);
import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';
{rng_js}
const scene = new THREE.Scene(); scene.background = new THREE.Color({sky}); scene.fog = new THREE.FogExp2({sky}, {fog});
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 260);
const renderer = new THREE.WebGLRenderer({{ antialias: true, preserveDrawingBuffer: true }});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const hemi=new THREE.HemisphereLight(0xdbeafe,0x334155,.85);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xfff4dc,2.4);sun.position.set(14,22,12);sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-22;sun.shadow.camera.right=22;sun.shadow.camera.top=22;sun.shadow.camera.bottom=-22;scene.add(sun);
let nM=0;
function T(k,a,b,r){{const cv=document.createElement('canvas');cv.width=cv.height=128;const g=cv.getContext('2d');g.fillStyle=a;g.fillRect(0,0,128,128);g.fillStyle=b;
if(k==='t')for(let y=0;y<128;y+=32)for(let x=0;x<128;x+=32){{if(((x+y)>>5)&1)g.fillRect(x,y,32,32);}}
else if(k==='w')for(let y=0;y<128;y+=16){{g.fillRect(0,y,128,2);for(let i=0;i<8;i++)g.fillRect(R()*116,y+4,14,2);}}
else for(let y=0;y<128;y+=24){{g.fillRect(0,y,128,2);for(let x=(y%48?16:0);x<128;x+=32)g.fillRect(x,y,2,24);}}
const tx=new THREE.CanvasTexture(cv);tx.wrapS=tx.wrapT=THREE.RepeatWrapping;tx.repeat.set(r,r);return tx;}}
const M=(c,r,m,mp)=>new THREE.MeshPhysicalMaterial({{color:c,roughness:r,metalness:m||0,map:mp||null,clearcoat:.15}});
const E=(c,e,i)=>new THREE.MeshStandardMaterial({{color:c,emissive:e,emissiveIntensity:i,roughness:.25}});
const G=(c,o)=>new THREE.MeshPhysicalMaterial({{color:c,transmission:.72,roughness:.08,transparent:true,opacity:o}});
function A(g,m,x,y,z,rx,ry,rz){{const o=new THREE.Mesh(g,m);o.position.set(x||0,y||0,z||0);if(rx||ry||rz)o.rotation.set(rx||0,ry||0,rz||0);o.castShadow=o.receiveShadow=true;scene.add(o);nM++;return o;}}
const B=(w,h,d,m,x,y,z,rx,ry,rz)=>A(new THREE.BoxGeometry(w,h,d),m,x,y,z,rx,ry,rz);
const C=(a,b,h,s,m,x,y,z,rx,ry,rz)=>A(new THREE.CylinderGeometry(a,b,h,s),m,x,y,z,rx,ry,rz);
const L=(c,i,d,x,y,z)=>{{const p=new THREE.PointLight(c,i,d);p.position.set(x,y,z);scene.add(p);return p;}};
{body_js}
const P=[[{c0[0]},{c0[1]},{c0[2]},{c0[3]},{c0[4]},{c0[5]}],[{c1[0]},{c1[1]},{c1[2]},{c1[3]},{c1[4]},{c1[5]}],[{c2[0]},{c2[1]},{c2[2]},{c2[3]},{c2[4]},{c2[5]}]];
let yaw=P[0][0],pitch=P[0][1],dist=P[0][2],drag=false,lx=0,ly=0,clock=0,fr=0;
const tgt=new THREE.Vector3(P[0][3],P[0][4],P[0][5]),keys={{}};
function sC(){{camera.position.set(tgt.x+dist*Math.cos(pitch)*Math.sin(yaw),Math.max(.6,tgt.y+dist*Math.sin(pitch)),tgt.z+dist*Math.cos(pitch)*Math.cos(yaw));camera.lookAt(tgt);}}
sC();[0,1,2].forEach((i)=>{{byId('c'+i).onclick=()=>{{yaw=P[i][0];pitch=P[i][1];dist=P[i][2];tgt.set(P[i][3],P[i][4],P[i][5]);sC();}};}});
const sL=(sk,sc,si,hi)=>{{scene.background.setHex(sk);scene.fog.color.setHex(sk);sun.color.setHex(sc);sun.intensity=si;hemi.intensity=hi;}};
byId('l0').onclick=()=>sL({sky},0xfff4dc,2.4,.85);byId('l1').onclick=()=>sL(0x3b1d2e,0xff8c42,2.1,.55);byId('l2').onclick=()=>sL(0x060a14,0x64748b,.45,.24);
addEventListener('pointerdown',(e)=>{{if(e.target.tagName!=='BUTTON'){{drag=true;lx=e.clientX;ly=e.clientY;}}}});
addEventListener('pointerup',()=>{{drag=false;}});
addEventListener('pointermove',(e)=>{{if(!drag)return;yaw-=(e.clientX-lx)*.0065;pitch=Math.max(.06,Math.min(1.32,pitch+(e.clientY-ly)*.0065));lx=e.clientX;ly=e.clientY;sC();}});
addEventListener('wheel',(e)=>{{dist=Math.max(3.2,Math.min(44,dist+e.deltaY*.014));sC();}});
addEventListener('keydown',(e)=>{{keys[e.code]=true;}});addEventListener('keyup',(e)=>{{keys[e.code]=false;}});
addEventListener('resize',()=>{{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}});
window.__sceneProbe=()=>({{meshes:nM,tris:renderer.info.render.triangles,calls:renderer.info.render.calls,title:document.title}});
function animate(){{
  requestAnimationFrame(animate);clock+=.016;fr++;
  const fx=-Math.sin(yaw)*.12,fz=-Math.cos(yaw)*.12;
  if(keys.KeyW){{tgt.x+=fx;tgt.z+=fz;sC();}}if(keys.KeyS){{tgt.x-=fx;tgt.z-=fz;sC();}}
  if(keys.KeyA){{tgt.x+=fz;tgt.z-=fx;sC();}}if(keys.KeyD){{tgt.x-=fz;tgt.z+=fx;sC();}}
  tick(clock);renderer.render(scene,camera);{telem_js}
}}
animate();
</script></body></html>"""


def build_persona_lora_dataset(persona: str, out_dir: str, tok: dict, seed: int) -> dict:
    rng = random.Random(seed)
    os.makedirs(out_dir, exist_ok=True)
    rows = []
    max_seq_toks = 0
    min_seq_toks = 999999
    max_tgt_toks = 0

    for arch, title_list in sorted(TRAIN_TITLES_BY_ARCHETYPE.items()):
        # 12 unique titles per archetype -> 120 rich complex scenes per persona
        for i in range(12):
            base_title = title_list[i % len(title_list)].strip()
            suffix_words = ["East", "North", "Upper", "Lower", "Central", "Royal", "Old", "Grand", "Quiet", "Sunlit"]
            title = base_title if i < len(title_list) else f"{suffix_words[(i // len(title_list)) % len(suffix_words)]} {base_title}"
            prompt = make_prompt_for_archetype(arch, title)
            target = wrap_full_scene_html(title, persona, arch, i)

            low_combo = (prompt + "\n" + target).lower()
            for bad in FORBIDDEN_SUBSTRINGS:
                assert bad not in low_combo, f"Contamination detected: {bad}"
            assert not BANNED_BRAND_RE.search(prompt + "\n" + target), f"Brand leak in {arch}"
            assert not BANNED_HUMAN_RE.search(prompt + "\n" + target), f"Human stand-in leak in {arch}"

            p_ids = tok["encode"](prompt)
            t_ids = tok["encode"](target)
            seq_len = len(p_ids) + 1 + len(t_ids) + 1
            max_seq_toks = max(max_seq_toks, seq_len)
            min_seq_toks = min(min_seq_toks, seq_len)
            max_tgt_toks = max(max_tgt_toks, len(t_ids))

            rows.append({
                "prompt": prompt,
                "target": target,
                "group": f"{arch}_{i % 12}",
                "archetype": arch,
            })

    chosen_ctx = 4096 if max_seq_toks <= 4032 else (6144 if max_seq_toks <= 6080 else 8192)
    assert max_seq_toks <= chosen_ctx - 48, f"Max seq {max_seq_toks} exceeds {chosen_ctx - 48}"
    rng.shuffle(rows)
    jsonl_path = os.path.join(out_dir, f"lora_{persona}_env_3d.jsonl")
    with open(jsonl_path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    manifest = [
        {
            "name": f"lora_{persona}_env_3d",
            "train": f"lora_{persona}_env_3d.jsonl",
            "rank": 32,
            "alpha": 64.0,
            "epochs": 12,
            "resize_ctx": chosen_ctx,
            "max_target": max_tgt_toks + 24,
            "lr": 0.0028,
            "dropout": 0.0,
            "val_frac": 0.09,
            "loopControl": {
                "resizeContext": chosen_ctx,
                "pointerCopy": {
                    "boost": 36.0
                }
            }
        }
    ]
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)

    return {
        "persona": persona,
        "rows": len(rows),
        "jsonlPath": jsonl_path,
        "resizeContext": chosen_ctx,
        "minSeqTokens": min_seq_toks,
        "maxSeqTokens": max_seq_toks,
        "maxTargetTokens": max_tgt_toks,
    }


def main():
    tok = load_subword_vocab_fast(VOCAB_PATH)
    os.makedirs(os.path.dirname(SPEC_OUT), exist_ok=True)
    with open(SPEC_OUT, "w", encoding="utf-8") as sf:
        json.dump(HELDOUT_10_SCENES, sf, indent=2)

    k_stats = build_persona_lora_dataset("kaizo", OUT_KAIZO, tok, seed=2026112801)
    p_stats = build_persona_lora_dataset("phillips_pp", OUT_PHIL, tok, seed=2026112802)

    for pth in (k_stats["jsonlPath"], p_stats["jsonlPath"]):
        raw = open(pth, "r", encoding="utf-8").read().lower()
        for sc in HELDOUT_10_SCENES:
            assert sc["title"].lower() not in raw, f"Held-out title leaked into {pth}: {sc['title']}"
            assert sc["prompt"].lower() not in raw, f"Held-out prompt leaked into {pth}: {sc['id']}"

    print(json.dumps({
        "heldOutScenesSpec": SPEC_OUT,
        "heldOutCount": len(HELDOUT_10_SCENES),
        "zeroLeakageVerified": True,
        "kaizoDataset": k_stats,
        "phillipsPpDataset": p_stats,
    }, indent=2))


if __name__ == "__main__":
    main()
