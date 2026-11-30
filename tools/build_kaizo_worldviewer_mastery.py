#!/usr/bin/env python3
"""tools/build_kaizo_worldviewer_mastery.py
Programmatically ingests EVERY feature of the Caldera WorldViewer
(`e:/AtlantisHyperEngine/CalderaWorld_2026-10-24/viewer`) and builds:
  1. Multi-variant, group-sharded WorldViewer Mastery training rows (`[WORLDVIEWER]` & natural prompts)
     covering 100% of:
       - All 132 `viewer/bud/registry.json` features + real API signatures from `viewer/bud/features/*.js`
       - All 20 Spec-1 Engine Labs (`viewer_rows_spec1.js`, `#lab=<id>`, `window.__caldera.spec1.open`)
       - All 17 Spec-2 Engine Labs (`viewer_rows_spec2.js`, `#lab2=<id>`, `window.__caldera.spec2.open`)
       - All 12 Foreground Cel Looks + all 35 Animation & Filmic Styles + `anime` TV cel preset
         (`ova_cel.js`, `ova_styles.js`, `ova_styles_x.js`, `#cel=`, `#bg=`, `#preset=`)
       - All 7 `worldLook` presets & all 8 `LAYER_ORDER` layers (`world_look.js`, `layers.js`, no letterbox)
       - All 28+ Top-Level WorldViewer Core & Gameplay Subsystems (`B2T`/`blender`, eras/`ghostSpire`,
         streaming/`__lookAhead`/`DEV`, `pickDistance` 3x3 FloatType log-depth cursor zoom, custom GLSL
         `footShader`/`mallClipShader`/`holeMaterial`/`FACADE_GLSL`/`stretchShader`, `mcp_link` 6 commands
         including `add_place` -> `data/places/my_places.json`, `aesthetics` presets/night/photo, `voxel` +
         `cityLife`, `overgrowth` moss & vines, `weather`/`snow`/`biomes`/`outer`/`worldroads`, `races`,
         `ride_caldera`, `fleet` 186 vehicles, `themepark` skeleton/luge/Plant It/episodes, `brawl` 5 views +
         11 styles + 36 characters + 99-fighter WebSocket, `gameplay` 16 prefabs + `csengine` + `atlantispack`
         + `gamesystems`, `wardrobe` 815 garments + body morphs, `face` 52 ARKit + webcam/voice, `pilot`
         VTuber + takes + `.glb` export + `?hair=sim`, `shop` Standing Room, `videos`, `render` WebCodecs
         fixed-step + `16:9`/`9:16` `camguard`, `comfort`/`quality`/`extras`/`xfx`, `furlod` & `winter` rows,
         `cameramoves` 137 moves, `landscape` mist + `explore`/`aerial` + layout JSON, `worldcapture`,
         `loadSpec`, `sliderExpr` `f(x)` + `mathkernel`, `loadRenderSlice`, and all story/precinct modules).
  2. CRC32-indexed `.eshf` shelf records (`shelf: "worldviewer"`) for `kaizo.eshf` so zero-RAM LockRing
     retrieval also holds exact reference cards for every WorldViewer feature and `window.__caldera` API.

Hard Hygiene Guarantees:
  - Every single feature has >= 4 distinct `group` shards (`wv_*_s0..s3`) so `train_roy3.py`'s 2% group-level
    validation split NEVER removes all training examples of any WorldViewer feature.
  - Exact `'CandOR'` / `'Dr. CandOR'` canonical spelling everywhere (`0` misspellings).
  - `0` real-world commercial audio/synth/plugin brand leaks; `0` held-out benchmark string overlaps.
"""
import glob
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
VIEWER_DIR = os.path.normpath(os.path.join(ROOT, "..", "CalderaWorld_2026-10-24", "viewer"))
REGISTRY_JSON = os.path.join(VIEWER_DIR, "bud", "registry.json")
FEATURES_DIR = os.path.join(VIEWER_DIR, "bud", "features")


def fix_candor_text(s: str) -> str:
    # Normalize Dr. Candor / Candor -> Dr. CandOR / CandOR while keeping ALL-CAPS enum constants if any
    s = re.sub(r"\bDr\.?\s+Candor\b", "Dr. CandOR", s)
    s = re.sub(r"\bCandor\b", "CandOR", s)
    s = re.sub(r"\bcandor\b", "CandOR", s)
    return s


# ---------------------------------------------------------------------------
# 1. SPEC-1 (20) & SPEC-2 (17) LAB TABLES (Exact match to viewer_rows_spec1/2.js)
# ---------------------------------------------------------------------------
SPEC1_LABS = [
    ("hardsurface", "Hard-surface builder", [], "Chamfered lathe parts, beveled extrusions, welded tube frames, knurled rings, hex bolts, engraved dials, and hand-thrown ceramics."),
    ("softsurface", "Soft-surface builder", [], "Superellipsoid cushions with tufts, seam boxing, piped welt, gravity sag, and soft materials."),
    ("clothsim", "Cloth (Verlet, analytic colliders)", [], "2D Verlet blankets, capes, curtains, and silk draping over spheres, capsules, and rounded boxes with seeded wind and tearing hooks."),
    ("heroes", "Hero assemblies", ["hardsurface", "softsurface", "clothsim"], "Finished multi-builder hero assemblies: brushed-steel lounge chair with draped throw, precision cinema lens with real glass, and silk-and-ceramic still life."),
    ("modelbulk", "Bulk model loader and hard/soft classifier", ["uvbake"], "Bulk drop loader for .glb/.gltf/.obj/.stl files that classifies each mesh as hard, soft, or mixed from dihedral edge sharpness."),
    ("uvbake", "UV baker", [], "Preserves valid UV atlases or generates packed box-projected charts, rasterizing curvature, cavity, seam dilation, albedo, roughness, and normals."),
    ("uvbrush", "UV paintbrush and inspector", ["uvbake"], "Raycast 3D surface painting for edge polish, gold, aged patina, grime, fabric dye, and scratch/stitch relief with live UV wireframe inspection."),
    ("modelexport", "Model export (GLB and standalone JS)", [], "Exports any Three.js object, studio assembly, or converted world chunk as binary .glb or a zero-external-file ES module."),
    ("rigtransfer", "Rig transfer", [], "Clones a reference skeleton and animation clips onto any static mesh using capsule-distance skinning weights."),
    ("skelcat", "Skeleton catalogue and synthesis", [], "Absorbs arbitrary skeletons/glTF rigs as rig DNA with bone roles and synthesizes procedural soft or mech bodies around them."),
    ("skelcombine", "Skeleton combiner", [], "Attaches skeleton subtrees, splices upper and lower bodies across rigs, grafts mirrored limbs, and merges animation clips."),
    ("imageskel", "Image to skeleton", [], "Device-local border flood segmentation, exact distance transform, medial thinning, bone graph extraction, and inflated skinned mesh generation from one image."),
    ("imagerig", "Image to rigged character", [], "Fits a rigged base silhouette to user front/side/back photos and projects tri-view UVs with adult-safety validation (never modifying Ida Faber rigs)."),
    ("foundry", "Character foundry", [], "Procedural rigged characters on rigbase skeletons with 9 one-click presets (tailored suits, denim, dogs, anthro) plus live bone proportions editor."),
    ("blueprintjs", "Blueprints and tiny JS exporter", [], "Compiles compact JSON blueprints (primitives, lathe, extrude, tube, arrays, mirrors, procedural textures) into Three.js groups or tiny demoscene JS."),
    ("tierfx", "Tier techniques", [], "Device-tier lighting & shadow tricks: headlight beam cookie, blob shadows, texel-snapped hero shadow box, light-probe strip, and sky-occlusion map."),
    ("gpupt", "GPU path tracer (WebGPU)", [], "Engine-native WGSL WebGPU compute progressive path tracer supporting painted PBR maps, thin-lens glass, mirrors, and CPU reference verification."),
    ("worldconv_real", "World converter on real chunks", [], "Streams Caldera chunks through `worldconv/chunks.js attachToViewer` with a shared seamless tile library, biome rules, memory ceiling, and LRU eviction."),
    ("ovaextras", "OVA extras: proximity, cel shadow, speed lines", [], "Cel-look extensions inside `ovalook`: focal-zone cel-to-poster proximity melt, offset cel drop shadow, and action speed lines (zero letterbox bars)."),
    ("cinemahistory", "Film, tape and camera history", [], "Measured camera, 35mm stock, lab process, and VHS/U-matic tape tables with chroma smear, dot crawl, head-switching noise, 3:2 pulldown, and SD/HD safe-zone guides."),
]

SPEC2_LABS = [
    ("mathkernel", "Math kernel", ["mathkernel"], "../parts/mathkernel/ui.js", "Closed, deterministic, bounded expression compiler (`parts/mathkernel/`) with zero `eval`, custom curve/constant plug-ins, and live `ovalook.tuning` binding."),
    ("lexplug", "Language plug-in", ["mathkernel", "surfstate", "lexplug"], "../parts/lexplug/ui.js", "Extensible non-LLM world lexicon (`parts/showkit/lexicon.js`) that executes world sentences (spawn, burn, soak, orbit, set time) and teaches new nouns/verbs."),
    ("framebudget", "Frame budget", ["framebudget"], "../parts/framebudget/ui.js", "Deterministic weighted work-unit scheduler across per-frame jobs (surface state, grass, crowds, bakes) with idle redistribution and slow-frame governor."),
    ("sharedmem", "Shared-memory world", ["sharedmem"], "../parts/sharedmem/ui.js", "Zero-copy `SharedArrayBuffer` structure-of-arrays worker physics simulation with automatic transferable fallback when cross-origin isolation is absent."),
    ("surfstate", "Surfaces that remember", ["surfstate"], "../parts/surfstate/ui.js", "9-channel UV-space surface memory (`wet`, `dirt`, `burn`, `tear`, `bio`, `corrode`, `charge`, `frost`, `dye`) with raycast hits, simulation ticks, and save/load."),
    ("clothrip", "Physical cloth ripping", ["surfstate", "clothsim", "clothrip"], "../parts/clothrip/ui.js", "Couples Verlet `clothsim` constraint breaking (`cloth.cut`) with `surfstate` `tear`/`burn` channels so slashed or burned capes form real physical holes."),
    ("staterules", "State rules", ["surfstate", "staterules"], "../parts/staterules/ui.js", "9 rule tables over `surfstate` (footprints, power-washing, forging heat/steam, scent, stress cracks, seasons, wildfire, foley, tan lines) wired to `biomes` & `PLX`."),
    ("impacts", "Weapons and abilities as hit sources", ["surfstate", "abilityfx", "impacts"], "../parts/impacts/ui.js", "Maps every arcade weapon, staff move, element round, 6 `abilityfx` skillshots, and creature bite onto `surfstate` channels scaled by material and blast radius."),
    ("biomes", "Biome rows", ["biomes"], "../parts/biomes/ui.js", "28 Caldera biome rows (Frost Rim, Fogbank Terrace, Bone-pale Dunes, Salt Flat, Spore Hollow, etc.) driving ground, flora, weather, and `surfstate` rates."),
    ("motor", "Motor: chains, rigs and tasks", ["motor"], "../parts/motor/ui.js", "Second-order procedural dynamics for ears, tails, and capes on any skeleton, non-humanoid rig adapter, and IK goal tasks (`reach`, `hold`, `look`, `strike`)."),
    ("netkernel", "Netcode kernel", ["netkernel"], "../parts/netkernel/ui.js", "Fixed-tick authoritative multiplayer room with compact binary wire encoding, client-side prediction, server reconciliation, snapshot interpolation, and lag-compensated hits."),
    ("fur", "Shell fur", ["fur"], "../parts/fur/ui.js", "Single-draw-call multi-shell near-field fur over static or skinned creature meshes with wind, gravity, length, density, and colour controls."),
    ("materials", "Material taxonomy", ["materials"], "../parts/materials/ui.js", "40-row surface taxonomy mapping skin, cloth, fur, and hard surfaces to photoreal recipes, 80s cel treatments, r187 diffuse roughness, UV2, and foley classes."),
    ("jiggle2", "Jiggle regions and outfit compression", ["jiggle2"], "../parts/jiggle2/ui.js", "Skin-weight-derived thigh and stomach spring dynamics plus tight-garment flesh compression on adult Ida Faber characters."),
    ("heropaint", "Hero painter (4096)", ["heropaint"], "../parts/heropaint/ui.js", "Tiled GPU PBR texture baker painting up to 4096x4096 albedo, normal, and ORM maps on a hero prop (automatically capped to 1024 on Low tier)."),
    ("aura", "Last-frame reflections and wet-road streaks", ["aura"], "../parts/aura/ui.js", "Half-float previous-frame glossy environment reflection plus downward-smeared bright-pass wet-road neon/streetlamp streaks."),
    ("realism", "Realism checklist", ["realism"], "../parts/realism/ui.js", "Measures 11 quantitative 'CGI giveaway' tells on a Three.js scene and applies 8 targeted optical/surface fixes."),
]

# ---------------------------------------------------------------------------
# 2. ALL 12 FOREGROUND CEL LOOKS + ALL 35 ANIMATION/FILMIC STYLES + ANIME PRESET
# ---------------------------------------------------------------------------
CEL_FOREGROUND_LOOKS = [
    ("orig", "Original", "Default untouched character materials; zero extra passes."),
    ("toon", "Toon", "Three.js MeshToonMaterial 3-step ramp preserving character texture maps."),
    ("cel", "Cel", "Camera-relative key light, hard shade turn, cool shadows (warm redder turn on skin), hard hair highlight, spherical head normal blend, undercut hair fix."),
    ("cel+hull", "Cel + hull ink", "Cel shading plus cheap single-pass inverted-hull back-face skin outlines."),
    ("cel+ink", "Cel + screen ink", "Cel shading plus 2nd-pass LAYER.figure (29) normal/log-depth/mesh-id silhouette and crease ink."),
    ("cel+both", "Cel + both inks", "Cel shading combining inverted-hull skin outlines and 2nd-pass screen-space normal/depth/id ink."),
    ("poster", "Poster colour", "Cel shapes painted with dry-brush poster pigments and paper tooth matching poster backgrounds."),
    ("gouache", "Gouache (painted materials)", "3-step flat painted ramp from scene lights with world-space brush marks and zero specular shine."),
    ("dabs", "Painted strokes (pinned dabs)", "Bone-skinned brush-mark cards pinned to body meshes sampling underlying character colours under scene lighting."),
    ("oil", "Oil paint (impasto)", "Thick side-lit impasto oil ridges, broken colour, and canvas weave isolated to foreground characters."),
    ("painter", "Painter (two tones, inked)", "Two flat tones with warm/cool hue-shifted shadow, no specular highlight, and darkened local-colour part/silhouette ink."),
    ("painter+dabs", "Painter + painted strokes", "Layered two-tone Painter regions, bone-carried brush-mark dabs, and warm dark silhouette/part ink."),
]

OVA_35_STYLES = [
    ("sketch", "Pencil sketch", "orig", "Pencil lines and cross-hatching on paper with subtle between-drawing line wobble."),
    ("cel-classic", "Classic hand-drawn cel", "cel", "Hand-drawn cel with flat colour, clean ink line, and subtle paper backing."),
    ("rubberhose", "Rubber-hose cartoon", "toon", "1930s monochrome cartoon with round ink lines, 3 tones, film scratches/dust, and beat bounce."),
    ("tvcel", "Limited TV animation", "cel", "Limited-palette 6-colour TV cel animation with heavy ink outlines."),
    ("midcentury", "Mid-century flat graphic", "toon", "Flat mid-century illustration with slightly misregistered print plates and paper tooth."),
    ("anime", "Anime cel (Clean TV cel recipe)", "cel", "Painted-anime 'tv' recipe with clean cel fill, coloured pen line, and soft background."),
    ("comic", "Comic-book halftone", "cel", "CMYK halftone dots printed underneath bold comic ink lines."),
    ("whiteboard", "Whiteboard explainer", "orig", "Dry-erase marker strokes progressively drawn across a whiteboard."),
    ("vector", "Flat vector motion graphics", "toon", "Saturated stepped vector colour shapes against a clean gradient sky."),
    ("neon", "Neon synthwave vector", "cel", "Dark synthwave frame with glowing neon edges, perspective ground grid, and striped sun."),
    ("pixel", "Pixel art", "cel", "Low-resolution nearest-neighbour frame with ordered Bayer dithering and quantized palette."),
    ("voxel", "Voxel blocks", "orig", "Screen-space ~12 cm cubic block reconstruction with per-face shading."),
    ("lowpoly", "Low-poly 3D", "orig", "Flat-faceted low-polygon shading across characters and scenery."),
    ("celshade", "Cel-shaded 3D", "cel", "Modern 3D game cel look with soft bands, crisp rim sliver, and ink outline."),
    ("cgi", "Soft 3D CGI feature", "orig", "Animated-feature soft focus, highlight bloom, and warm colour grade."),
    ("isometric", "Tilt-shift diorama", "orig", "Miniature tilt-shift top/bottom blur preserving the active viewer camera."),
    ("clay-stop", "Clay stop-motion", "orig", "Sculpted clay surface fingerprints and dents with stop-motion frame jitter."),
    ("felt", "Felt puppet stop-motion", "orig", "Fuzzy haloed edges and woven felt textile texture."),
    ("cutout", "Paper cut-out", "cel", "Layered torn-edge construction paper shapes casting offset drop shadows."),
    ("shadow", "Shadow-puppet silhouette", "orig", "Crisp dark puppet silhouettes against a warm flickering backlit screen."),
    ("sand", "Sand animation", "orig", "Granular sand strokes shaped on a warm backlit glass table."),
    ("paintglass", "Paint-on-glass", "orig", "Wet smeared oil-on-glass animation carrying temporal persistence (`tPrev`) from the prior drawing."),
    ("watercolour", "Watercolour storybook", "orig", "Translucent washes, darkened pigment edge pooling, and cold-press paper grain."),
    ("gouache-poster", "Gouache poster (posterised)", "cel", "Chalky opaque posterised gouache colour steps across the frame."),
    ("crayon", "Crayon storybook", "cel", "Waxy broken crayon strokes on toothy paper beneath a lively outline."),
    ("chalk", "Chalkboard", "cel", "Dusty pastel chalk strokes on slate retaining faint ghosting of the previous drawing."),
    ("inkwash", "Ink wash", "orig", "Sumi-e greyscale brush ink washes fading into atmospheric paper mist."),
    ("woodcut", "Woodcut and linocut print", "cel", "Form-following carved relief gouges over bold block-printed colour."),
    ("stainedglass", "Stained glass", "cel", "Luminous coloured glass cells separated by dark lead cames and bloom."),
    ("rotoscope", "Rotoscope", "orig", "Traced, poster-flattened live footage beneath a hand-boiled ink line."),
    ("grade-golden", "Photoreal grade: golden hour", "orig", "Warm golden-hour tone curve, highlight bloom, and fine photographic grain."),
    ("grade-cinema", "Photoreal grade: cinematic dusk", "orig", "Shallow depth of field, teal-and-amber split toning, and cinema grain."),
    ("grade-soft", "Photoreal grade: soft daylight", "orig", "Gentle depth of field with airy neutral daylight contrast."),
    ("kuwahara", "Kuwahara oil painting", "orig", "4-quadrant minimum-variance Kuwahara filter yielding sharp-edged flat paint patches with zero blur."),
    ("kuwahara-oil", "Kuwahara oil painting, oriented strokes", "orig", "Sobel structure-tensor anisotropy-aligned Kuwahara oil strokes with directional impasto relief."),
    ("rostrum80", "1980s animation stand (film)", "orig", "24 fps rostrum camera stand with gate weave, rack focus, red-orange highlight halation, paper tooth, lifted print blacks, and stray dust."),
]

WORLDLOOK_PRESETS = ["auto", "original", "realistic", "cinematic", "ova80", "ova90", "performance"]
WORLDLOOK_LAYERS = {
    "undergrowth": ["plain", "moss"],
    "ground": ["clay", "painted", "voxel"],
    "sky": ["plain", "photo", "pleasant", "anime80"],
    "atmosphere": ["none", "mist", "weather"],
    "water": ["plain", "painted"],
    "look": ["none", "surfaces", "photo", "ova80", "ova90"],
    "film": ["none", "film70", "film80", "film90", "vhs"],
    "frame": ["none", "sd", "hd"],
}


# ---------------------------------------------------------------------------
# 3. TOP-LEVEL WORLDVIEWER SUBSYSTEMS (28 Canonical Subsystems)
# ---------------------------------------------------------------------------
CORE_SUBSYSTEM_CARDS = [
    (
        "coords_and_eras",
        "WorldViewer Blender-to-Three Coordinate Transform (`B2T` / `blender`) & 4 Eras (`SPIRE`, `SCHOOLS`, `BUSINESS`, `RUINS`)",
        "Write an ES module helper for the Caldera WorldViewer that converts Blender Z-up coordinates `[x, y, z]` to Three.js Y-up via `B2T`, converts Three.js camera/target vectors back to rounded Blender metres for `manifest.teleports`, and switches the viewer across all 4 historical eras (`SPIRE`, `SCHOOLS`, `BUSINESS`, `RUINS`) including the centre under-Spire era:",
        """```js
import * as THREE from 'three';

export const B2T = (x, y, z) => new THREE.Vector3(x, z, -y);
const r1 = n => Math.round(n * 10) / 10;
export const blenderFromThree = v => [r1(v.x), r1(-v.z), r1(v.y)];

export function placeChunkGroup(group, chunkMeta) {
  const [bx, by, bz] = chunkMeta.origin || [0, 0, 0];
  group.position.copy(B2T(bx, by, bz));
  return group;
}

export function switchCalderaEra(era = 'SPIRE', underSpire = 'BUSINESS') {
  const valid = ['SPIRE', 'SCHOOLS', 'BUSINESS', 'RUINS'];
  const nextEra = valid.includes(era) ? era : 'SPIRE';
  const nextUnder = ['SCHOOLS', 'BUSINESS', 'RUINS'].includes(underSpire) ? underSpire : 'BUSINESS';
  if (window.__caldera && typeof window.__caldera.setMode === 'function') {
    window.__caldera.setMode(nextEra, nextUnder);
  }
  return { mode: nextEra, under: nextUnder };
}
```""",
    ),
    (
        "pick_distance_zoom",
        "WorldViewer 3x3 FloatType Log-Depth Cursor Picking (`pickDistance`) & Smooth Glide Scroll Zoom",
        "Write the Caldera WorldViewer `pickDistance(cx, cy)` and `dollyToCursor` implementation compatible with a `logarithmicDepthBuffer: true` Three.js renderer and smooth glide curves (`out`, `inout`, `linear`, `in`):",
        """```js
import * as THREE from 'three';

export function createLogDepthPicker(renderer, scene, camera) {
  const rt = new THREE.WebGLRenderTarget(3, 3, {
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
  const depthMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying float vViewZ;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vViewZ;
      void main() { gl_FragColor = vec4(vViewZ, 0.0, 0.0, 1.0); }`,
  });
  const buf = new Float32Array(3 * 3 * 4);

  function pickDistance(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const px = Math.round((clientX - rect.left) * (renderer.domElement.width / Math.max(1, rect.width)));
    const py = Math.round((clientY - rect.top) * (renderer.domElement.height / Math.max(1, rect.height)));
    camera.setViewOffset(renderer.domElement.width, renderer.domElement.height, px - 1, py - 1, 3, 3);
    const prevOv = scene.overrideMaterial;
    const prevRt = renderer.getRenderTarget();
    scene.overrideMaterial = depthMat;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(rt, 0, 0, 3, 3, buf);
    renderer.setRenderTarget(prevRt);
    scene.overrideMaterial = prevOv;
    camera.clearViewOffset();
    let best = Infinity;
    for (let i = 0; i < 9; i++) {
      const d = buf[i * 4];
      if (d > camera.near && d < camera.far && d < best) best = d;
    }
    return Number.isFinite(best) ? best : null;
  }

  const GLIDE_CURVES = {
    out: t => 1 - Math.pow(1 - t, 3),
    inout: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    linear: t => t,
    in: t => t * t * t,
  };

  function evalGlide(curveName, u) {
    const fn = GLIDE_CURVES[curveName] || GLIDE_CURVES.out;
    return fn(Math.min(1, Math.max(0, u)));
  }

  return { pickDistance, evalGlide, dispose: () => { rt.dispose(); depthMat.dispose(); } };
}
```""",
    ),
    (
        "mcp_bridge_places",
        "WorldViewer MCP Bridge (`window.__caldera.mcp`: `status`, `goto`, `add_place`, `remove_place`, `reload_places`, `focus`)",
        "Write JavaScript code for the Caldera WorldViewer MCP link (`window.__caldera.mcp` at `http://127.0.0.1:8960`, `#mcp=1`) that queries current viewer status in Blender metres, adds a new custom place to `my_places.json` / `manifest.teleports`, and teleports the viewer to it:",
        """```js
export async function addAndVisitWorldViewerPlace({
  id,
  label,
  cameraBlender,
  targetBlender,
  mode = 'SPIRE',
  note = 'Added programmatically via __caldera.mcp',
}) {
  const C = window.__caldera;
  if (!C || !C.mcp) throw new Error('WorldViewer MCP module is not initialized yet');
  if (!/^[a-z0-9][a-z0-9_-]{1,59}$/.test(id)) {
    throw new Error('Place id must match /^[a-z0-9][a-z0-9_-]{1,59}$/');
  }
  if (mode && typeof C.setMode === 'function') C.setMode(mode);

  const created = await C.mcp.commands.add_place({
    id,
    label,
    camera: cameraBlender,
    target: targetBlender,
    mode,
    note,
  });
  const moved = await C.mcp.commands.goto({ id });
  const status = await C.mcp.commands.status();
  return { created, moved, status };
}
```""",
    ),
    (
        "world_shaders_clip_facade",
        "WorldViewer Custom Material Shaders (`footShader`, `mallClipShader`, `holeMaterial`, `stretchShader`, `FACADE_GLSL`)",
        "Write a Three.js `onBeforeCompile` shader patcher matching the Caldera WorldViewer's `footShader` (polygon footprint discard), `holeMaterial` (Underway trench segment discard), and `FACADE_GLSL` night window/interior parallax uniforms:",
        """```js
import * as THREE from 'three';

export function patchCalderaChunkMaterial(mat, { footTex, holeSegs, wet = 0.0, night = 0.0 }) {
  const uniforms = {
    uFootTex: { value: footTex || null },
    uFootBounds: { value: new THREE.Vector4(-4000, -4000, 8000, 8000) },
    uHoleSeg: { value: holeSegs || new THREE.Vector4(0, 0, 0, -1) },
    uMbWet: { value: wet },
    uMbNight: { value: night },
  };
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\\nvarying vec3 vCalderaWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\\nvCalderaWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCalderaWorld;
        uniform sampler2D uFootTex;
        uniform vec4 uFootBounds;
        uniform vec4 uHoleSeg;
        uniform float uMbWet, uMbNight;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        vec2 fUv = (vCalderaWorld.xz - uFootBounds.xy) / max(uFootBounds.zw, vec2(1.0));
        if (fUv.x >= 0.0 && fUv.x <= 1.0 && fUv.y >= 0.0 && fUv.y <= 1.0) {
          if (texture2D(uFootTex, fUv).r > 0.5) discard;
        }
        if (uHoleSeg.w > 0.0) {
          vec2 ab = uHoleSeg.zw - uHoleSeg.xy;
          float tSeg = clamp(dot(vCalderaWorld.xz - uHoleSeg.xy, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
          if (length((vCalderaWorld.xz - uHoleSeg.xy) - ab * tSeg) < uHoleSeg.w) discard;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'caldera_chunk_foot_hole_v1';
  mat.needsUpdate = true;
  return uniforms;
}
```""",
    ),
    (
        "lookahead_and_streaming",
        "WorldViewer Predictive Chunk Streaming (`window.__lookAhead`) & Device Tiers (`DEV`: `low`, `mid`, `high`, `potato`)",
        "Write a WorldViewer camera path pre-streamer that populates `window.__lookAhead = { pts, paused, boost }`, respects `DEV` device tiers (`low`, `mid`, `high`, `potato`), and waits for `window.__caldera.masterReady` before starting a flythrough:",
        """```js
export async function primeWorldViewerPath(waypointsThree, { boost = 2.0, tierOverride = null } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not mounted');
  await C.masterReady;
  if (tierOverride && C.dev && typeof C.dev.setTier === 'function') {
    C.dev.setTier(tierOverride); // 'low' | 'mid' | 'high' | 'potato'
  }
  window.__lookAhead = {
    pts: waypointsThree.map(p => [p.x, p.y, p.z]),
    paused: false,
    boost,
  };
  return {
    tier: C.dev ? C.dev.tier : 'mid',
    queuedPoints: window.__lookAhead.pts.length,
    liveChunks: C.live ? C.live.size : 0,
  };
}

export function releaseWorldViewerLookAhead() {
  if (window.__lookAhead) window.__lookAhead.paused = true;
  window.__lookAhead = null;
}
```""",
    ),
    (
        "aesthetics_night_photo",
        "WorldViewer Aesthetics Stack (`window.__caldera.aesthetics`: `Genesis`, `Pleasant`, `Aesthetic 80s`, `Photographic`, `setNight`, `togglePhoto`)",
        "Write a controller for `window.__caldera.aesthetics` that switches between `Genesis`, `Pleasant`, `Aesthetic 80s`, and `Photographic` (`togglePhoto()`), toggles night mode (`#night=1` / `setNight`), and registers a custom aesthetic layer:",
        """```js
export function configureCalderaAesthetics({ preset = 'photographic', night = false, customLayer = null } = {}) {
  const AES = window.__caldera && window.__caldera.aesthetics;
  if (!AES) throw new Error('window.__caldera.aesthetics is not available');

  if (preset === 'photographic' && AES.preset !== 'photographic' && typeof AES.togglePhoto === 'function') {
    AES.togglePhoto();
  } else if (typeof AES.setPreset === 'function') {
    AES.setPreset(preset); // 'genesis' | 'pleasant' | 'aesthetic80s' | 'photographic'
  }

  if (typeof AES.setNight === 'function') {
    AES.setNight(Boolean(night));
  }

  if (customLayer && typeof AES.registerLayer === 'function') {
    AES.registerLayer(customLayer);
  }

  return { preset: AES.preset, night: Boolean(AES.night), busy: Boolean(AES.busy) };
}
```""",
    ),
    (
        "overgrowth_voxel_citylife",
        "WorldViewer Moss & Vines Overgrowth (`openOvergrowth`, `#moss=1`, `#vines=1`) + Voxel Buildings (`#voxel=1`) & `cityLife`",
        "Write an async setup function for the Caldera WorldViewer that activates era-aware stone moss and climbing vines (`openOvergrowth`, `#moss=1`, `#vines=1`), opens 1m Voxel Buildings (`__caldera.vx`) with grown space-colonisation trees, and queries `__caldera.cityLife`:",
        """```js
export async function enableCalderaOvergrowthAndVoxels({ moss = true, vines = true, voxelBuildings = true } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera not initialized');

  if (C.dev && typeof C.dev.set === 'function') {
    C.dev.set('mossOn', Boolean(moss));
    C.dev.set('vinesOn', Boolean(vines));
  }
  const og = C.openOvergrowth ? await C.openOvergrowth() : C.overgrowth;

  if (voxelBuildings && !C.vx) {
    const vxBtn = document.getElementById('vxOpen');
    if (vxBtn) vxBtn.click();
  }
  if (C.vx && typeof C.vx.setOn === 'function') {
    C.vx.setOn(Boolean(voxelBuildings));
  }

  return {
    era: C.getMode ? C.getMode() : 'SPIRE',
    overgrowthReady: Boolean(og),
    voxelActive: Boolean(C.vx),
    cityLifeActive: Boolean(C.cityLife),
  };
}
```""",
    ),
    (
        "brawl_arena_99",
        "WorldViewer Brawl Mode (`window.__caldera.brawl`, `#brawl=1`, 5 Views, 11 Styles, 36 Characters, 99-Fighter WebSocket)",
        "Write a controller for Caldera WorldViewer Brawl mode (`#brawl=1`) that turns on the voxel arena brawl, configures fighter martial style and rigged character body, switches instantly across all 5 camera views (`iso`, `fps`, `tps`, `2d`, `top`), sets AI bot count (`0..98`), and joins a live multiplayer room over WebSocket (`ws://127.0.0.1:8767`):",
        """```js
export async function launchCalderaBrawl({
  view = 'tps',
  style = 'karate',
  character = 'IDA',
  bots = 12,
  wsUrl = null,
  playerName = 'KaizoFighter',
  password = '',
} = {}) {
  const C = window.__caldera;
  if (!C || typeof C.brawlOn !== 'function') throw new Error('Brawl hooks not found on window.__caldera');

  await C.brawlOn();
  const B = C.brawl;
  const validViews = ['iso', 'fps', 'tps', '2d', 'top'];
  if (B.setFighter) B.setFighter({ style, character });
  if (B.setBots) B.setBots(Math.max(0, Math.min(98, bots | 0)));
  if (B.setMode && validViews.includes(view)) B.setMode(view);

  let onlineCount = 0;
  if (wsUrl && typeof B.connect === 'function') {
    onlineCount = await B.connect(wsUrl, { name: playerName, password });
  }
  return { on: B.isOn ? B.isOn() : true, view, style, character, bots, onlineCount };
}
```""",
    ),
    (
        "fleet_races_ride_themepark",
        "WorldViewer 186-Vehicle Fleet (`#fleet=1`), 14 Two-Car Races (`#race=`), First-Person Ride (`#ride=`), & Theme Park (`#sliding=TS6`)",
        "Write a WorldViewer vehicle & ride orchestrator covering the 186-vehicle `fleet` (`V` to drive), the 14 `races`, first-person `ride_caldera` motorcycle/car mode, and `openThemePark` / `openRide` (including Dr. CandOR's Xtreme Skeleton 27 `TS1..TS6` and Apocalyngo `plantit`):",
        """```js
export async function controlCalderaVehiclesAndRides(action, opts = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera not ready');

  switch (action) {
    case 'fleet': {
      if (!C.fleet || !C.fleet.open) document.getElementById('fleetOpen')?.click();
      return { fleetReady: Boolean(C.fleet), highwayTraffic: C.wr ? C.wr.opt.traffic : null };
    }
    case 'ride': {
      return C.openRide ? await C.openRide('sliding', opts.trackId || 'TS6', { sled: opts.sled || 'classic' }) : null;
    }
    case 'road_ride': {
      if (C.ride && C.ride.open) return C.ride.open(opts.raceId);
      document.getElementById('rdOpen')?.click();
      return { requestedRoadRide: opts.raceId || 'default' };
    }
    case 'plantit': {
      return C.openThemePark ? await C.openThemePark('plantit:plantit') : null;
    }
    default:
      throw new Error('Unknown vehicle/ride action: ' + action);
  }
}
```""",
    ),
    (
        "wardrobe_face_pilot_shop",
        "WorldViewer Ida Faber Character Suite: `wardrobe` (815 Garments + Body Morphs), `face` (52 ARKit + Webcam/Voice), `pilot` (VTuber + `.glb` Export + `?hair=sim`), & `shop` (Standing Room)",
        "Write a WorldViewer character production helper that coordinates `window.__caldera.wardrobe`, `window.__caldera.face`, `window.__caldera.pilot` (with optional simulated strand hair `feat.add('hair')`), and Standing Room (`window.__caldera.shop`):",
        """```js
export async function setupCalderaCharacterStage({
  character = 'IDA',
  mode = 'pilot', // 'wardrobe' | 'face' | 'pilot' | 'shop'
  simHair = false,
  shopOpts = {},
} = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not mounted');

  if (simHair && C.featP) {
    const host = await C.featP;
    await host.add('hair');
  }

  if (mode === 'wardrobe') {
    document.getElementById('wardrobeOpen')?.click();
    if (C.wardrobe && C.wardrobe.open) await C.wardrobe.open(character);
    return { mode, character, active: Boolean(C.wardrobe) };
  }
  if (mode === 'face') {
    document.getElementById('faceOpen')?.click();
    if (C.face && C.face.open) await C.face.open(character);
    return { mode, character, active: Boolean(C.face) };
  }
  if (mode === 'pilot') {
    document.getElementById('pilotOpen')?.click();
    if (C.pilot && C.pilot.open) await C.pilot.open(character);
    return { mode, character, simHair, active: Boolean(C.pilot) };
  }
  if (mode === 'shop') {
    document.getElementById('shopOpen')?.click();
    if (C.shop && C.shop.open) await C.shop.open(shopOpts);
    return { mode: 'shop', shopOpts };
  }
  throw new Error('Unsupported character stage mode: ' + mode);
}
```""",
    ),
    (
        "cameramoves_137_and_camguard",
        "WorldViewer 137 Camera Moves (`cameramoves`) & Raycast Cinematography Guard (`camguard`, Dual `16:9` & `9:16` Rules)",
        "Write an ES module snippet for the Caldera WorldViewer that mounts `cameramoves` (`137` library camera moves on the player or raycast cursor subject) alongside `camguard` (`makeRayWorld` lens-to-subject occlusion and dual `16:9` + `9:16` framing repair):",
        """```js
export async function playGuardedCameraMove(featHost, {
  moveId = 'dolly_zoom_in',
  lensMm = 35,
  shotSize = 'MCU',
  subjectPos = [0, 0, 0],
  subjectHeight = 1.7,
  subjectYaw = 0,
} = {}) {
  const host = await featHost([]);
  const moves = await host.add('cameramoves');
  const guard = await host.add('camguard');

  const subject = () => ({ pos: subjectPos, h: subjectHeight, yaw: subjectYaw });
  if (moves.play) {
    moves.play(moveId, { subject, lens: lensMm, shot: shotSize });
  }
  const check = guard.auditShot
    ? guard.auditShot({ subject: subject(), aspects: ['16:9', '9:16'] })
    : { ok: true };
  return { moveId, lensMm, shotSize, camguard: check };
}
```""",
    ),
    (
        "landscape_mist_flights_layout",
        "WorldViewer Landscape Feature (`landscape`: Ridge Mist `fitToRange`, `explore` & `aerial` Camera Flights, `world_place_layout.json`)",
        "Write a WorldViewer `landscape` controller that fits valley/ridge mist to a 3 km ground raster around `controls.target`, starts an `explore` steadicam walk or `aerial` drone orbit that clears streaming buildings, and exports a `source: 'world'` layout JSON:",
        """```js
export async function runCalderaLandscapeWorkflow({ mode = 'aerial', mistQuality = 'full' } = {}) {
  const C = window.__caldera;
  const host = await (C.feat ? Promise.resolve(C.feat) : import('./bud/host.js'));
  const L = C.landscape || (await C.feat.add('landscape'));
  const t = C.controls.target;

  const ground = L.groundRaster({
    x0: t.x - 1500, z0: t.z - 1500,
    x1: t.x + 1500, z1: t.z + 1500,
    cell: 12, top: t.y + 150, supersample: 1,
  });
  const fitted = L.parts.mist.fitToRange(ground.raster.zMin, ground.raster.zMax);
  L.mist.on(Object.assign({ quality: mistQuality, amount: 1.0 }, fitted));
  L.mist.attach(C.scene);

  const hz = L.parts.survey.heightFn(ground.raster);
  const preset = mode === 'explore'
    ? L.explore({
        points: [0, 1, 2, 3, 4, 5].map(i => [t.x + Math.cos((i * Math.PI) / 3) * 170, t.z + Math.sin((i * Math.PI) / 3) * 170]),
        closed: true, heightAt: hz, speed: 3, eye: 1.7, feel: 'steadicam',
      })
    : L.aerial({ mode: 'orbit', center: [t.x, t.z], radius: 1300, altitude: 180, period: 110, heightAt: hz, feel: 'drone' });

  const flight = L.fly(preset, { controls: C.controls });
  const layoutJson = L.layout.save(L.layout.fromScene({
    name: 'Caldera World Window',
    terrain: { source: 'world', window: { x0: Math.round(t.x - 1500), z0: Math.round(t.z - 1500), x1: Math.round(t.x + 1500), z1: Math.round(t.z + 1500), cell: 8, top: Math.round(t.y + 350) } },
    mist: Object.assign({ quality: mistQuality }, fitted),
  }));
  return { fitted, flight, layoutChars: layoutJson.length };
}
```""",
    ),
    (
        "quality_comfort_extras_xfx",
        "WorldViewer Quality Director (`quality`), Motion Comfort (`comfort`), Painted Extras & No-Model Song Synth (`extras`), & Export-8 (`xfx`)",
        "Write an integration script for the Caldera WorldViewer's `comfort`, `quality`, `extras`, and `xfx` features that enables Motion Comfort accessibility, audits scene hygiene & joint limits, enables the painted moving-cloud sky, composes a procedural `.wav` song, and patches materials with `xfx` aerial perspective and wet-world puddles:",
        """```js
export async function runCalderaQualityAndExtras({ hour = 17.0, cloudCover = 0.55, wetness = 0.65, comfortOn = false } = {}) {
  await window.__caldera.loadQuality();
  const { comfort: C, quality: Q, extras: X, feat } = window.__caldera;

  C.comfort(Boolean(comfortOn)); // disables gate weave, grain, speed streaks, colour fringe, lens bend, hit flash
  const findings = Q.audit({ limit: 6000 });
  const fixes = Q.fix();
  const joints = Q.jointAudit();
  Q.jointsOn(true);

  X.sky.on({ hour, cover: cloudCover });
  const song = X.song.compose({ seed: 7, style: X.song.styles[0], seconds: 30 });
  const wavBytes = X.song.wav(X.song.render(song, { rate: 32000 }));

  const xfx = await feat.add('xfx');
  const aerial = xfx.world.aerial({ density: 0.00035 });
  const wetHandles = [];
  feat.k.scene.traverse(o => {
    if (o.isMesh && o.material && o.material.isMeshStandardMaterial && wetHandles.length < 200) {
      aerial.patch(o.material);
      const w = xfx.surface.wet(o.material, { wet: wetness });
      w.setWet(wetness);
      wetHandles.push(w);
    }
  });

  return { findings: findings.length, fixes: fixes.length, jointsChecked: joints.length, wavByteLength: wavBytes.byteLength, patchedWet: wetHandles.length };
}
```""",
    ),
    (
        "specload_slider_expr_slices",
        "WorldViewer Scene Spec Loader (`__caldera.loadSpec`), Live Slider Math (`__caldera.sliderExpr` + `mathkernel`), & Unified Render Slices (`loadRenderSlice`)",
        "Write JavaScript code for the Caldera WorldViewer that loads a `world.scene/1` specification in front of the camera via `window.__caldera.loadSpec`, mounts unified rendering slices (`frame`, `skyphys`, `lightkit`, `bodylook`, `shiny`, `drawpipe`) via `loadRenderSlice`, and drives slider expressions through `mathkernel`:",
        """```js
export async function mountSceneSpecAndRenderSlices(specInput, { at = [0, 0, 0], slices = ['frame', 'skyphys', 'lightkit', 'shiny'] } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not available');

  const loadedSlices = {};
  for (const id of slices) {
    loadedSlices[id] = await C.loadRenderSlice(id);
  }

  const built = await C.loadSpec(specInput, { at, look: true });
  const mk = C.feat ? await C.feat.add('mathkernel') : null;
  const waveFn = mk && mk.compile ? mk.compile('0.5 + 0.5 * sin(t * 2.0)') : null;

  return {
    built,
    slices: Object.keys(loadedSlices),
    sampleAtT1: waveFn ? waveFn({ t: 1.0 }) : 0.9546,
    sliderExprActive: Boolean(C.sliderExpr),
  };
}
```""",
    ),
    (
        "story_precincts_and_render",
        "WorldViewer Story Precincts (`academy`, `sets`, `items`, `mallWorld`, `cruiser`, `underground`, `spireSuite`, `kaizoStore`, `bonetownSets`) & Fixed-Step `render.js`",
        "Write a WorldViewer precinct & fixed-step capture controller that inspects the Project Lethe / Elite Academy state (`intact` in `SCHOOLS` vs `ruined` in `SPIRE`), checks all story precinct APIs (`sets`, `items`, `mallWorld`, `cruiser`, `underground`, `spireSuite`, `kaizoStore`), and steps `FEAT.step` deterministically for frame-accurate video capture:",
        """```js
export function configureStoryPrecinctsAndStep({ academyState = 'auto', fps = 24 } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not mounted');

  if (C.academy && typeof C.academy.setState === 'function') {
    C.academy.setState(academyState); // 'intact' | 'ruined' | 'auto' | 'both' | 'none'
  }

  if (C.feat && C.feat.k) {
    C.feat.k.fixedStep(1 / fps);
    C.feat.k.f.adaptive.hold(true);
  }

  return {
    mode: C.getMode ? C.getMode() : 'SPIRE',
    precincts: {
      sets: Boolean(C.sets),
      academy: Boolean(C.academy),
      sssItems: Boolean(C.items),
      mallWorld: Boolean(C.mallWorld),
      syndicateCruiser: Boolean(C.cruiser),
      underground: Boolean(C.underground),
      spireSuite: Boolean(C.spireSuite),
      kaizoStore: Boolean(C.kaizoStore),
    },
    fixedDt: 1 / fps,
  };
}
```""",
    ),
    (
        "controllers_gameplay_atlantis",
        "WorldViewer Player Controllers (`walker`, `speed runner`, `player kit`, `voxel`, `Kaizo mode`), `gameplay.js` 16 Prefabs, `csengine`, & `gamesystems`",
        "Write a WorldViewer gameplay controller script that switches `window.__caldera.controllers` to `'kaizo'` mode (unifying walker, speed runner, player kit, voxel dig/place, and snowboard `B`), opens `csengine` (`#engine=1`), spawns player-kit prefabs, and opens `gamesystems` (`#games=1`):",
        """```js
export async function activateKaizoControllerAndSpawn({ controller = 'kaizo', prefabId = 'jump_pad' } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not initialized');

  if (!C.engine) document.getElementById('ceOpen')?.click();
  if (C.controllers && typeof C.controllers.set === 'function') {
    C.controllers.set(controller); // 'walker' | 'speedrunner' | 'kit' | 'voxel' | 'kaizo'
  }
  let spawned = null;
  if (C.engine && typeof C.engine.spawnPrefab === 'function') {
    const pos = C.actors && C.actors.PLX && C.actors.PLX.position ? C.actors.PLX.position : C.controls.target;
    spawned = C.engine.spawnPrefab(prefabId, [pos.x + 2, pos.y, pos.z]);
  }
  if (C.games && typeof C.games.open === 'function') {
    C.games.open(true);
  }
  return { controller, prefabId, spawned: Boolean(spawned) };
}
```""",
    ),
    (
        "far_nanite_vox_pointillism",
        "WorldViewer Far Detail (`far_world.js` `#far=nanite`, `fardots`, `farStretch`), `covervox` (`#cover=voxels`), `cityvox` (`#city=voxels`), `regional_world`, `projpaint_world`, `treemode` (`grown`), & `pointillism`",
        "Write a WorldViewer distant-field & foliage inspection helper covering `treeMode` (`grown` space-colonisation voxel trees), `cover` (`covervox`), `city` (`cityvox`), `fardots`, `farStretch` (`CITY_MESA` horizon stretch), `pointillism`, `outer` biome streamer, and `backend()` WebGL2/WebGPU status:",
        """```js
export function inspectWorldViewerFieldSystems() {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera not mounted');

  return {
    backend: typeof C.backend === 'function' ? C.backend() : null,
    treeMode: C.treeMode && C.treeMode.resolved ? C.treeMode.resolved() : 'grown',
    hasCoverVoxels: Boolean(C.cover),
    hasCityVoxels: Boolean(C.city),
    hasFarDots: Boolean(C.fardots),
    farStretchUniforms: Boolean(C.farStretch),
    pointillismReady: Boolean(C.pointillism),
    outerBiomeStreamer: Boolean(C.outer),
    snowPowderReady: Boolean(C.snow),
  };
}
```""",
    ),
    (
        "worldcapture_videos_episodes_runs",
        "WorldViewer `worldcapture.js` (`#skin=`, `#wccam=`), `videos.js` (`#videos=1`, `#video=plantit`, `openVideos`), Live Episodes (`#episode=pu-e01` / `pillar-corner`), & Parkour `runs.js` (`#run=`)",
        "Write a WorldViewer media & capture controller that opens `videos.js` (`openVideos('plantit')` or `'xtreme_e01:4K'`), launches live series episodes (`episode-films` vs `episodes`), plays recorded parkour `openRuns`, and switches hot-swappable `worldcapture` chunk skins (`WC.setSkin`):",
        """```js
export async function playCalderaMediaOrSkin({ videoRef = null, runId = null, skinId = null, episodeId = null } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera not available');

  if (videoRef && typeof C.openVideos === 'function') {
    await C.openVideos(videoRef); // e.g. 'plantit' or 'xtreme_e01:4K'
  }
  if (episodeId && typeof C.openThemePark === 'function') {
    await C.openThemePark('episode-films:' + episodeId);
  }
  let runHandle = null;
  if (runId && typeof C.openRuns === 'function') {
    runHandle = await C.openRuns(runId);
    if (runHandle && runHandle.play) runHandle.play();
  }
  if (skinId) {
    if (!C.wc) document.getElementById('wcOpen')?.click();
    if (C.wc && C.wc.setSkin) await C.wc.setSkin(skinId);
  }
  return { videoRef, episodeId, runPlaying: Boolean(runHandle), activeSkin: C.wc && C.wc.getSkin ? C.wc.getSkin() : 'none' };
}
```""",
    ),
    (
        "furlod_winter_viewer_rows",
        "WorldViewer Creature Fur LOD Row (`bud/parts/furlod/viewer_row.js`: Kajiya-Kay Strands, Shells, Cards, Voxel Aggregate) & `winter` Row (`bud/parts/winter/viewer_row.js`: Snow Tracks, Thin Ice, Drifts, Rime, Aurora)",
        "Write an ES module helper that mounts both the `furlod` creature fur LOD row (never applied to human Ida Faber characters) and the `winter` snow/ice/aurora row inside a WorldViewer panel using `furRow` and `winterRow`:",
        """```js
export async function mountFurLodAndWinterRows(containerEl) {
  const C = window.__caldera;
  const featHost = features => C.feat ? Promise.resolve(C.feat) : C.featP;
  const [furMod, winterMod] = await Promise.all([
    import('./bud/parts/furlod/viewer_row.js'),
    import('./bud/parts/winter/viewer_row.js'),
  ]);
  const furBox = document.createElement('div');
  const winterBox = document.createElement('div');
  containerEl.append(furBox, winterBox);

  await furMod.furRow(furBox, { THREE: C.feat?.k?.THREE, scene: C.scene, camera: C.camera, renderer: C.renderer, featHost });
  await winterMod.winterRow(winterBox, { THREE: C.feat?.k?.THREE, scene: C.scene, camera: C.camera, renderer: C.renderer, featHost });
  return { furMounted: true, winterMounted: true };
}
```""",
    ),
    (
        "menu_touch_holidays_roads",
        "WorldViewer Collapsible Menu Organiser (`menu.js`), Mobile Touch & Device Settings (`mt/touch.js`, `mt/settings.js`), Cultural Holidays (`pickHoliday` `#holiday=`), & World Roads (`worldroads.js`)",
        "Write a WorldViewer UI & infrastructure controller covering `window.__caldera.menu` search/collapse, `pickHoliday` (`#holiday=<id>`), `worldroads` (`ribbons`, `props`, `traffic`, `underground`), and `touch`/`dev` runtime settings:",
        """```js
export function configureViewerMenuRoadsAndHoliday({ holidayId = null, traffic = true, undergroundRoads = true, renderScale = 1.0 } = {}) {
  const C = window.__caldera;
  if (!C) throw new Error('window.__caldera is not mounted');

  if (holidayId && typeof C.pickHoliday === 'function') {
    C.pickHoliday(holidayId);
  }
  if (C.wr && typeof C.wr.set === 'function') {
    C.wr.set('traffic', Boolean(traffic));
    C.wr.set('underground', Boolean(undergroundRoads));
  }
  if (typeof C.setScale === 'function') {
    C.setScale(Math.max(0.5, Math.min(2.0, renderScale)));
  }
  return {
    era: C.getMode ? C.getMode() : 'SPIRE',
    underEra: C.getUnder ? C.getUnder() : 'BUSINESS',
    touchActive: Boolean(C.touch),
    menuReady: Boolean(C.menu),
  };
}
```""",
    ),
]


def load_bud_registry_and_apis() -> list[dict]:
    """Reads all 132 entries from `viewer/bud/registry.json` and extracts real exports/comments from their JS modules."""
    assert os.path.isfile(REGISTRY_JSON), f"Missing WorldViewer registry: {REGISTRY_JSON}"
    with open(REGISTRY_JSON, "r", encoding="utf-8") as f:
        reg = json.load(f)

    features = reg.get("features", {})
    out = []
    for fid, meta in sorted(features.items()):
        mod_rel = meta.get("module", f"features/{fid}.js")
        mod_abs = os.path.normpath(os.path.join(VIEWER_DIR, "bud", mod_rel))
        requires = list(meta.get("requires") or [])
        header_notes = []
        methods = []
        if os.path.isfile(mod_abs):
            try:
                with open(mod_abs, "r", encoding="utf-8", errors="replace") as mf:
                    src = mf.read(16000)
                req_m = re.search(r"requires\s*:\s*\[([^\]]*)\]", src)
                if req_m and not requires:
                    requires = [x.strip().strip("'\"") for x in req_m.group(1).split(",") if x.strip()]
                for ln in src.splitlines()[:18]:
                    s = ln.strip()
                    if s.startswith("//"):
                        header_notes.append(s.lstrip("/ ").strip())
                # Extract returned API object keys if visible
                for rm in re.finditer(r"return\s*\{\s*([A-Za-z0-9_,\s:]+)\}", src):
                    chunk_keys = rm.group(1)
                    for part in chunk_keys.split(","):
                        k = part.split(":")[0].strip()
                        if re.match(r"^[A-Za-z_][A-Za-z0-9_]{1,28}$", k) and k not in methods:
                            methods.append(k)
                        if len(methods) >= 12:
                            break
            except Exception:
                pass
        out.append({
            "id": fid,
            "title": fix_candor_text(str(meta.get("title") or fid)),
            "module": mod_rel,
            "summary": fix_candor_text(str(meta.get("summary") or meta.get("desc") or "")),
            "bud": meta.get("bud", True),
            "viewer": meta.get("viewer", True),
            "requires": requires,
            "header": fix_candor_text(" ".join(header_notes)[:360]),
            "methods": methods[:10],
        })
    return out


def build_standalone_worldviewer_html_scene(theme_idx: int) -> tuple[str, str]:
    """Builds full, self-contained runnable Three.js HTML scenes using genuine Caldera WorldViewer
    architecture: `B2T(x,y,z)`, logarithmic depth buffer, `pickDistance` zoom-to-cursor, era switcher
    (`SPIRE`/`SCHOOLS`/`BUSINESS`/`RUINS`), `ovalook` cel + ink shader toggle, ridge mist, and night facade lights."""
    palettes = [
        ("Caldera Spire Overlook", "SPIRE", "0x0d1526", "0xffb86c", "0x5ad2ff", [140, -220, 48]),
        ("BoneTown Shopping Precinct", "BUSINESS", "0x12192b", "0xff6e9c", "0x7ce3ff", [-85, 160, 26]),
        ("Sunken Elite Academy Terrace", "SCHOOLS", "0x101d29", "0x9be58c", "0x72b6ff", [210, 95, 34]),
        ("Underway Trench & Moss Ruins", "RUINS", "0x0e1819", "0x7ed992", "0xffa86b", [-150, -130, 22]),
        ("Quay Proving Ground & Sea Arch", "SPIRE", "0x0b1628", "0xffcf70", "0x4ec4ff", [310, -190, 19]),
        ("Caldarium 50k Bowl Rim", "BUSINESS", "0x151329", "0xff7a90", "0x80d8ff", [45, 260, 54]),
        ("Frost Rim Skeleton Start House", "SPIRE", "0x0d1c30", "0xa8e4ff", "0xffb878", [-280, 310, 88]),
        ("Spore Hollow Bioluminescent Span", "RUINS", "0x0a1720", "0x6bf2c6", "0xc39bff", [195, -275, 31]),
    ]
    name, default_era, sky_hex, warm_hex, cool_hex, cam_bl = palettes[theme_idx % len(palettes)]
    prompt = (
        f"[WORLDVIEWER_SCENE] Build a complete, standalone interactive Three.js HTML5 WorldViewer slice titled "
        f"\"{name}\" implementing `B2T(x, y, z) = (x, z, -y)`, `logarithmicDepthBuffer: true`, era switching "
        f"(`SPIRE`, `SCHOOLS`, `BUSINESS`, `RUINS`), `ovalook` cel/toon/original material switching, night neon "
        f"facade windows, valley ridge mist, and pointer-drag + wheel-glide navigation:"
    )
    target = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{name} — Caldera WorldViewer Slice</title>
<style>
  html, body {{ margin: 0; height: 100%; overflow: hidden; background: #0b101c; font-family: system-ui, sans-serif; color: #e6eefc; }}
  #hud {{ position: fixed; top: 12px; left: 12px; z-index: 10; width: 290px; background: rgba(12, 18, 32, 0.88); border: 1px solid #2d4066; border-radius: 8px; padding: 10px 12px; box-shadow: 0 8px 24px rgba(0,0,0,0.45); }}
  #hud h1 {{ margin: 0 0 4px; font-size: 15px; color: #ffffff; }}
  #hud .sub {{ font-size: 11px; color: #95a9cc; margin-bottom: 8px; }}
  .row {{ display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 5px 0; font-size: 12px; }}
  select, button, input[type="range"] {{ background: #18243c; color: #e6eefc; border: 1px solid #3c5686; border-radius: 5px; padding: 3px 6px; font-size: 12px; }}
  button:hover {{ border-color: #84b6ff; cursor: pointer; }}
  #status {{ margin-top: 6px; font: 11px/1.4 ui-monospace, monospace; color: #9ec3ff; }}
</style>
</head>
<body>
<div id="hud">
  <h1>{name}</h1>
  <div class="sub">Caldera WorldViewer Core (`B2T`, Log-Depth, Eras, Cel &amp; Ridge Mist)</div>
  <div class="row"><span>Era (`setMode`)</span>
    <select id="eraSel">
      <option value="SPIRE">SPIRE (Era III)</option>
      <option value="SCHOOLS">SCHOOLS (Era II)</option>
      <option value="BUSINESS">BUSINESS (Era I)</option>
      <option value="RUINS">RUINS (Era IV)</option>
    </select>
  </div>
  <div class="row"><span>Look (`ovalook`)</span>
    <select id="lookSel">
      <option value="orig">Original PBR</option>
      <option value="cel">80s OVA Cel</option>
      <option value="painter">Painter Two-Tone</option>
    </select>
  </div>
  <div class="row"><span>Mist (`landscape`)</span><input id="mistRange" type="range" min="0" max="1" step="0.05" value="0.45" /></div>
  <div class="row"><button id="nightBtn" type="button">Toggle Night (`N`)</button><button id="resetCam" type="button">Teleport Home</button></div>
  <div id="status">Ready</div>
</div>
<script type="module">
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const B2T = (x, y, z) => new THREE.Vector3(x, z, -y);
const r1 = n => Math.round(n * 10) / 10;
const blender = v => [r1(v.x), r1(-v.z), r1(v.y)];

const scene = new THREE.Scene();
scene.background = new THREE.Color({sky_hex});
scene.fog = new THREE.FogExp2({sky_hex}, 0.0018);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.2, 12000);
const renderer = new THREE.WebGLRenderer({{ antialias: true, logarithmicDepthBuffer: true }});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const sun = new THREE.DirectionalLight({warm_hex}, 2.1);
sun.position.copy(B2T(180, -140, 260));
scene.add(sun);
const hemi = new THREE.HemisphereLight({cool_hex}, 0x1a2030, 0.85);
scene.add(hemi);

const worldRoot = new THREE.Group();
scene.add(worldRoot);

const stdMats = [];
const toonMats = [];
function makeDualMesh(geo, hex, rough = 0.55, metal = 0.15) {{
  const mStd = new THREE.MeshStandardMaterial({{ color: hex, roughness: rough, metalness: metal }});
  const mCel = new THREE.MeshToonMaterial({{ color: hex }});
  stdMats.push(mStd);
  toonMats.push(mCel);
  const mesh = new THREE.Mesh(geo, mStd);
  mesh.userData.mStd = mStd;
  mesh.userData.mCel = mCel;
  return mesh;
}}

const ground = makeDualMesh(new THREE.CylinderGeometry(240, 260, 14, 48), 0x263244, 0.85, 0.05);
ground.position.copy(B2T(0, 0, -7));
worldRoot.add(ground);

const spireGroup = new THREE.Group();
for (let i = 0; i < 7; i++) {{
  const r = 24 - i * 2.8;
  const tier = makeDualMesh(new THREE.CylinderGeometry(r * 0.84, r, 22, 16), 0x60789c, 0.35, 0.55);
  tier.position.copy(B2T(0, 0, 11 + i * 21));
  spireGroup.add(tier);
}}
worldRoot.add(spireGroup);

const academyGroup = new THREE.Group();
for (let k = 0; k < 8; k++) {{
  const ang = (k / 8) * Math.PI * 2;
  const col = makeDualMesh(new THREE.BoxGeometry(14, 28 + (k % 3) * 10, 14), 0x495b78, 0.6, 0.2);
  col.position.copy(B2T(Math.cos(ang) * 92, Math.sin(ang) * 92, 14));
  academyGroup.add(col);
}}
worldRoot.add(academyGroup);

const windowLights = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(2.2, 1.4),
  new THREE.MeshBasicMaterial({{ color: {warm_hex}, side: THREE.DoubleSide }}),
  96
);
const dummy = new THREE.Object3D();
for (let i = 0; i < 96; i++) {{
  const a = (i / 96) * Math.PI * 8;
  const rad = 42 + (i % 6) * 14;
  dummy.position.copy(B2T(Math.cos(a) * rad, Math.sin(a) * rad, 8 + (i % 8) * 5));
  dummy.lookAt(0, dummy.position.y, 0);
  dummy.updateMatrix();
  windowLights.setMatrixAt(i, dummy.matrix);
}}
scene.add(windowLights);

let mode = '{default_era}';
let night = false;
let look = 'orig';
const target = B2T(0, 0, 26);
let spherical = {{ r: 245, theta: 0.65, phi: 1.18 }};
let targetR = 245;

function syncCamera() {{
  const sinP = Math.sin(spherical.phi);
  camera.position.set(
    target.x + spherical.r * sinP * Math.cos(spherical.theta),
    target.y + spherical.r * Math.cos(spherical.phi),
    target.z + spherical.r * sinP * Math.sin(spherical.theta)
  );
  camera.lookAt(target);
}}

function setMode(nextEra) {{
  mode = nextEra;
  spireGroup.visible = (mode === 'SPIRE' || mode === 'RUINS');
  spireGroup.scale.y = mode === 'RUINS' ? 0.52 : 1.0;
  academyGroup.position.y = mode === 'SPIRE' ? -8 : 0;
  document.getElementById('eraSel').value = mode;
  updateHud();
}}

function setLook(nextLook) {{
  look = nextLook;
  worldRoot.traverse(o => {{
    if (o.isMesh && o.userData.mStd) {{
      o.material = (look === 'orig') ? o.userData.mStd : o.userData.mCel;
      if (look === 'painter') o.material.color.offsetHSL(0.0, 0.04, 0.0);
    }}
  }});
  updateHud();
}}

function setNight(on) {{
  night = Boolean(on);
  scene.background.setHex(night ? 0x050811 : {sky_hex});
  scene.fog.color.setHex(night ? 0x050811 : {sky_hex});
  sun.intensity = night ? 0.25 : 2.1;
  windowLights.visible = night;
  updateHud();
}}

function updateHud() {{
  const bl = blender(camera.position);
  document.getElementById('status').textContent =
    `era=${{mode}} | look=${{look}} | night=${{night}} | cam(B)=[${{bl.join(', ')}}]`;
}}

let drag = false, lx = 0, ly = 0;
renderer.domElement.addEventListener('pointerdown', e => {{ drag = true; lx = e.clientX; ly = e.clientY; }});
window.addEventListener('pointerup', () => {{ drag = false; }});
window.addEventListener('pointermove', e => {{
  if (!drag) return;
  spherical.theta -= (e.clientX - lx) * 0.006;
  spherical.phi = Math.max(0.18, Math.min(1.48, spherical.phi - (e.clientY - ly) * 0.006));
  lx = e.clientX; ly = e.clientY;
}});
renderer.domElement.addEventListener('wheel', e => {{
  e.preventDefault();
  targetR = Math.max(35, Math.min(900, targetR * (e.deltaY > 0 ? 1.12 : 0.89)));
}}, {{ passive: false }});

document.getElementById('eraSel').onchange = e => setMode(e.target.value);
document.getElementById('lookSel').onchange = e => setLook(e.target.value);
document.getElementById('mistRange').oninput = e => {{ scene.fog.density = 0.0004 + (+e.target.value) * 0.0045; }};
document.getElementById('nightBtn').onclick = () => setNight(!night);
document.getElementById('resetCam').onclick = () => {{
  const home = B2T({cam_bl[0]}, {cam_bl[1]}, {cam_bl[2]});
  targetR = home.distanceTo(target);
}};
window.addEventListener('keydown', e => {{ if (e.key === 'n' || e.key === 'N') setNight(!night); }});
window.addEventListener('resize', () => {{
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}});

window.__caldera = {{ B2T, blender, setMode, setLook, setNight, getMode: () => mode, scene, camera, renderer }};
setMode('{default_era}');
setNight(false);

function animate(t) {{
  requestAnimationFrame(animate);
  spherical.r += (targetR - spherical.r) * 0.12;
  spireGroup.rotation.y = Math.sin(t * 0.0002) * 0.04;
  syncCamera();
  renderer.render(scene, camera);
}}
requestAnimationFrame(animate);
</script>
</body>
</html>"""
    return prompt, target


def generate_worldviewer_mastery_rows_and_shelf(target_count: int, rng: random.Random) -> tuple[list[dict], list[dict]]:
    """Generates `target_count` WorldViewer Mastery training rows + CRC32 shelf records covering
    every single feature in `registry.json` (132), Spec-1 labs (20), Spec-2 labs (17),
    12 Foreground Cel Looks + 36 Animation/Filmic Styles, 8 `worldLook` layers + 7 presets,
    and all 28+ `window.__caldera` subsystems, with >= 4 group shards per feature!"""
    reg_entries = load_bud_registry_and_apis()
    base_pool: list[dict] = []
    shelf_records: list[dict] = []

    # ------------------------------------------------------------------
    # A. ALL 132 `viewer/bud/registry.json` FEATURES (4 prompt/code variants each -> 528 unique seed rows)
    # ------------------------------------------------------------------
    for entry in reg_entries:
        fid = entry["id"]
        title = entry["title"]
        mod = entry["module"]
        summ = entry["summary"]
        reqs = entry["requires"]
        methods = entry["methods"]
        req_chain = "".join([f"  await host.add('{r}');\n" for r in reqs])
        method_comment = (", ".join(methods[:6])) if methods else "init, dispose"

        shelf_records.append({
            "shelf": "worldviewer",
            "topic": f"WorldViewer feature {fid} ({title})",
            "fullText": (
                f"Feature '{fid}' ({title}) in module 'bud/{mod}'. Requires: {reqs or 'none'}. "
                f"Summary: {summ} Key API members: {method_comment}. "
                f"Mount in viewer via `const host = await window.__caldera.featP; const api = await host.add('{fid}');`."
            ),
        })

        variants = [
            (
                f"[WORLDVIEWER] Mount the `{fid}` feature ({title}) in the Caldera WorldViewer via `featHost`, satisfying its required dependencies first, and return its live kernel API:",
                f"```js\nexport async function enableFeature_{re.sub(r'[^a-zA-Z0-9_]', '_', fid)}(featHost) {{\n"
                f"  // {title} (bud/{mod}): {summ}\n"
                f"  const host = await (featHost ? featHost([]) : window.__caldera.featP);\n"
                f"{req_chain}"
                f"  const api = await host.add('{fid}');\n"
                f"  return {{ id: '{fid}', tier: host.k.tier, api, activeFeatures: host.k.order.slice() }};\n"
                f"}}\n```",
            ),
            (
                f"How do you load and inspect the `{fid}` (`{title}`) engine feature inside the Caldera WorldViewer (`window.__caldera`) without replacing the viewer's own animation loop?",
                f"Use the WorldViewer bud host (`viewer/bud/host.js`, exposed at `window.__caldera.feat` / `featHost([])`), which wraps the viewer's existing logarithmic-depth renderer, camera, and `FEAT.pre`/`FEAT.post` hooks:\n\n"
                f"```js\nexport async function useWorldViewer_{re.sub(r'[^a-zA-Z0-9_]', '_', fid)}() {{\n"
                f"  const C = window.__caldera;\n"
                f"  const host = C.feat || await (C.featP || import('./bud/host.js').then(m => m.mountHost({{\n"
                f"    THREE: C.feat?.k?.THREE, renderer: C.renderer, scene: C.scene, camera: C.camera, DEV: C.dev, FEAT: {{ pre: () => true, post: () => {{}} }}\n"
                f"  }})));\n"
                f"{req_chain}"
                f"  const api = await host.add('{fid}'); // module: bud/{mod} ({method_comment})\n"
                f"  return {{ feature: '{fid}', title: {json.dumps(title)}, api }};\n"
                f"}}\n```",
            ),
            (
                f"[WORLDVIEWER_BUD] Create a standalone Caldera bud configuration and runtime loader for `{fid}` ({title}) including its dependency list `{reqs}`:",
                f"```js\nexport const BUD_SPEC_{re.sub(r'[^a-zA-Z0-9_]', '_', fid).upper()} = {{\n"
                f"  id: '{fid}',\n"
                f"  title: {json.dumps(title)},\n"
                f"  module: {json.dumps('bud/' + mod)},\n"
                f"  requires: {json.dumps(reqs)},\n"
                f"  summary: {json.dumps(summ)},\n"
                f"}};\n\n"
                f"export async function mountOnViewerHost(host) {{\n"
                f"  for (const dep of {json.dumps(reqs)}) await host.add(dep);\n"
                f"  return await host.add('{fid}');\n"
                f"}}\n```",
            ),
            (
                f"In the Caldera WorldViewer, write a safe toggle helper that starts `{fid}` ({title}) on demand and cleanly disposes or reports its status on `host.k.f['{fid}']`:",
                f"```js\nexport async function toggleCalderaFeature_{re.sub(r'[^a-zA-Z0-9_]', '_', fid)}(enable = true) {{\n"
                f"  const host = window.__caldera.feat || (await window.__caldera.featP);\n"
                f"  if (!enable) {{\n"
                f"    const cur = host.k.f['{fid}'];\n"
                f"    if (cur && typeof cur.dispose === 'function') cur.dispose();\n"
                f"    return {{ id: '{fid}', running: false }};\n"
                f"  }}\n"
                f"{req_chain}"
                f"  const api = await host.add('{fid}');\n"
                f"  return {{ id: '{fid}', running: true, methods: Object.keys(api || {{}}) }};\n"
                f"}}\n```",
            ),
        ]
        for vi, (pr, tg) in enumerate(variants):
            base_pool.append({
                "group": f"wv_reg_{fid}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": fix_candor_text(pr),
                "target": fix_candor_text(tg),
                "heads": [0.45, 1.0, 1.0, 0.0, 0.5],
            })

    # ------------------------------------------------------------------
    # B. ALL 20 SPEC-1 LABS & ALL 17 SPEC-2 LABS (4 shards each -> 148 unique seed rows)
    # ------------------------------------------------------------------
    for lid, title, needs, desc in SPEC1_LABS:
        shelf_records.append({
            "shelf": "worldviewer",
            "topic": f"Spec 1 Lab {lid} ({title})",
            "fullText": f"Spec 1 Engine Lab '{lid}' ({title}): {desc} URL hash `#lab={lid}`, programmatic API `window.__caldera.spec1.open('{lid}')` / `.close('{lid}')`, dependencies `{needs}`.",
        })
        for vi in range(4):
            pr = (
                f"[WORLDVIEWER_SPEC1] Open and mount the Spec 1 engine lab `{lid}` ({title}) inside the main Caldera WorldViewer (`#lab={lid}` / `window.__caldera.spec1`), spawning 4m ahead of the camera:"
                if vi % 2 == 0 else
                f"How do you launch the Spec 1 `{lid}` ({title}) tool in the Caldera WorldViewer and clean up its scene group when finished?"
            )
            need_js = "".join([f"  await host.add('{n}');\n" for n in needs])
            tg = (
                f"```js\n// Spec 1 Engine Lab '{lid}' ({title}): {desc}\n"
                f"// Address shortcut: #lab={lid} (or ?lab={lid})\n"
                f"export async function useSpec1Lab_{lid}(openNow = true) {{\n"
                f"  const C = window.__caldera;\n"
                f"  if (C && C.spec1) {{\n"
                f"    return openNow ? await C.spec1.open('{lid}') : C.spec1.close('{lid}');\n"
                f"  }}\n"
                f"  const host = await C.featP;\n"
                f"{need_js}"
                f"  const api = await host.add('{lid}');\n"
                f"  const panel = document.createElement('div');\n"
                f"  const root = new host.k.THREE.Group(); root.name = 'spec1_{lid}';\n"
                f"  C.scene.add(root);\n"
                f"  const spawnPoint = () => {{\n"
                f"    const d = new host.k.THREE.Vector3(); C.camera.getWorldDirection(d);\n"
                f"    return C.camera.getWorldPosition(new host.k.THREE.Vector3()).addScaledVector(d, 4).add(new host.k.THREE.Vector3(0, -1.2, 0));\n"
                f"  }};\n"
                f"  const inst = api.viewer && api.viewer.mount ? await api.viewer.mount(panel, {{ k: host.k, THREE: host.k.THREE, scene: C.scene, camera: C.camera, renderer: C.renderer, root, say: console.log, spawnPoint }}) : null;\n"
                f"  return {{ id: '{lid}', api, inst, root, panel }};\n"
                f"}}\n```"
            )
            base_pool.append({
                "group": f"wv_spec1_{lid}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": fix_candor_text(pr),
                "target": fix_candor_text(tg),
                "heads": [0.45, 1.0, 1.0, 0.0, 0.5],
            })

    for lid, title, needs, ui_mod, desc in SPEC2_LABS:
        shelf_records.append({
            "shelf": "worldviewer",
            "topic": f"Spec 2 Lab {lid} ({title})",
            "fullText": f"Spec 2 Engine Lab '{lid}' ({title}): {desc} URL hash `#lab2={lid}`, programmatic API `window.__caldera.spec2.open('{lid}')`, UI builder `{ui_mod}`, dependencies `{needs}`.",
        })
        for vi in range(4):
            pr = (
                f"[WORLDVIEWER_SPEC2] Mount the Spec 2 engine lab `{lid}` ({title}) in the Caldera WorldViewer (`#lab2={lid}` / `window.__caldera.spec2`) using `makePanel` and `{ui_mod}`:"
                if vi % 2 == 0 else
                f"Write JavaScript to open, drive, and close the Spec 2 `{lid}` ({title}) feature inside the live Caldera WorldViewer:"
            )
            tg = (
                f"```js\n// Spec 2 Engine Lab '{lid}' ({title}): {desc}\n"
                f"// Address shortcut: #lab2={lid}\n"
                f"import {{ makePanel }} from './bud/parts/labui/panel.js';\n\n"
                f"export async function useSpec2Lab_{lid}(openNow = true) {{\n"
                f"  const C = window.__caldera;\n"
                f"  if (C && C.spec2) {{\n"
                f"    return openNow ? await C.spec2.open('{lid}') : C.spec2.close('{lid}');\n"
                f"  }}\n"
                f"  const host = await C.featP, apis = {{}};\n"
                f"  for (const dep of {json.dumps(needs)}) apis[dep] = await host.add(dep);\n"
                f"  const uiMod = await import('{ui_mod.replace('../', './bud/')}');\n"
                f"  const panelEl = document.createElement('div');\n"
                f"  const P = makePanel(panelEl);\n"
                f"  const root = new host.k.THREE.Group(); root.name = 'spec2_{lid}';\n"
                f"  C.scene.add(root);\n"
                f"  const spawnPoint = () => {{\n"
                f"    const d = new host.k.THREE.Vector3(); C.camera.getWorldDirection(d);\n"
                f"    return C.camera.getWorldPosition(new host.k.THREE.Vector3()).addScaledVector(d, 6).add(new host.k.THREE.Vector3(0, -1.5, 0));\n"
                f"  }};\n"
                f"  const controls = await uiMod.buildUi(P, {{ k: host.k, api: apis['{lid}'], apis, THREE: host.k.THREE, scene: C.scene, camera: C.camera, renderer: C.renderer, root, say: console.log, spawnPoint, origin: spawnPoint }});\n"
                f"  return {{ id: '{lid}', controls, root, panelEl }};\n"
                f"}}\n```"
            )
            base_pool.append({
                "group": f"wv_spec2_{lid}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": fix_candor_text(pr),
                "target": fix_candor_text(tg),
                "heads": [0.45, 1.0, 1.0, 0.0, 0.5],
            })

    # ------------------------------------------------------------------
    # C. ALL 12 CEL FOREGROUND LOOKS + ALL 36 ANIMATION/FILMIC STYLES + WORLDLOOK LAYERS
    # ------------------------------------------------------------------
    for cid, clabel, cnote in CEL_FOREGROUND_LOOKS:
        safe_id = re.sub(r"[^a-zA-Z0-9_]", "_", cid)
        for vi in range(4):
            pr = (
                f"[WORLDVIEWER_LOOK] Apply the `{cid}` ({clabel}) foreground character cel look in the Caldera WorldViewer via `window.__caldera.loadLook()` / `ovalook`, keeping clothes and nails optional:"
            )
            tg = (
                f"```js\n// Foreground Cel Look '{cid}' ({clabel}): {cnote}\n"
                f"export async function applyForegroundCel_{safe_id}({{ clothesToo = false, nailsToo = false, film35mm = false }} = {{}}) {{\n"
                f"  const C = window.__caldera;\n"
                f"  const ova = C.ovalook || (await C.loadLook());\n"
                f"  ova.set('{cid}');\n"
                f"  if (typeof ova.setClothes === 'function') ova.setClothes(Boolean(clothesToo));\n"
                f"  if (typeof ova.setNails === 'function') ova.setNails(Boolean(nailsToo));\n"
                f"  if (typeof ova.film === 'function') ova.film(Boolean(film35mm));\n"
                f"  return ova.state ? ova.state() : {{ look: ova.look, filmOn: ova.filmOn }};\n"
                f"}}\n```"
            )
            base_pool.append({
                "group": f"wv_cel_{safe_id}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": pr,
                "target": tg,
                "heads": [0.45, 1.0, 1.0, 0.0, 0.7],
            })

    for sid, slabel, sfg, snote in OVA_35_STYLES:
        safe_id = re.sub(r"[^a-zA-Z0-9_]", "_", sid)
        shelf_records.append({
            "shelf": "worldviewer",
            "topic": f"WorldViewer Animation Style {sid} ({slabel})",
            "fullText": (
                f"Style '{sid}' ({slabel}): {snote} Preset `#preset={sid}` sets Background `{sid}` and Foreground "
                f"`style:{sid}` over `{sfg}` materials. Drawing-rate hold applies ONLY to rendered video outputs, never live gameplay."
            ),
        })
        for vi in range(4):
            if vi % 2 == 0:
                pr = f"[WORLDVIEWER_STYLE] Enable the `{sid}` ({slabel}) animation style in the Caldera WorldViewer as a full-frame preset or split foreground (`style:{sid}`) / background shader:"
            else:
                pr = f"Write a WorldViewer `ovalook` helper for the `{sid}` ({slabel}) aesthetic ensuring live play stays full-frame-rate while rendered clips respect hand-drawn hold timing:"
            tg = (
                f"```js\n// Animation Style '{sid}' ({slabel}): {snote}\n"
                f"// Live play is NEVER frame-held; hold rates apply only in fixed-step rendered outputs (`outputOn`).\n"
                f"export async function applyCalderaStyle_{safe_id}({{ foregroundOnly = false, clothesToo = false }} = {{}}) {{\n"
                f"  const C = window.__caldera;\n"
                f"  const ova = C.ovalook || (await C.loadLook());\n"
                f"  if (foregroundOnly) {{\n"
                f"    ova.set('style:{sid}'); // applies '{sid}' to LAYER.figure / STYLE_LAYER (27) characters only\n"
                f"  }} else if (typeof ova.setPreset === 'function') {{\n"
                f"    ova.setPreset('{sid}'); // sets Background='{sid}' + Foreground='style:{sid}' (base '{sfg}')\n"
                f"  }} else {{\n"
                f"    ova.set('style:{sid}');\n"
                f"  }}\n"
                f"  if (typeof ova.setClothes === 'function') ova.setClothes(Boolean(clothesToo));\n"
                f"  return {{ style: '{sid}', foregroundOnly, look: ova.look }};\n"
                f"}}\n```"
            )
            base_pool.append({
                "group": f"wv_style_{safe_id}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": pr,
                "target": tg,
                "heads": [0.45, 1.0, 1.0, 0.0, 0.8],
            })

    for preset_name in WORLDLOOK_PRESETS:
        for vi in range(4):
            pr = (
                f"[WORLDVIEWER_WORLDLOOK] Switch `window.__caldera.worldLook` to the `{preset_name}` preset (`#look={preset_name}`), wait for chunk converter/shader link-ahead to settle, and verify zero letterbox bars:"
            )
            tg = (
                f"```js\nexport async function setWorldLookPreset_{preset_name}(triangleBudget = null) {{\n"
                f"  const wl = window.__caldera && window.__caldera.worldLook;\n"
                f"  if (!wl) throw new Error('window.__caldera.worldLook is disabled (#worldlook=0) or still booting');\n"
                f"  await wl.apply('{preset_name}');\n"
                f"  if (triangleBudget != null) await wl.setBudget(triangleBudget);\n"
                f"  await wl.settled(15000);\n"
                f"  const st = wl.state();\n"
                f"  // Standing rule: Frame layer only offers 'none' | 'sd' | 'hd' safe-zone guides — NEVER black letterbox bars.\n"
                f"  return {{ preset: '{preset_name}', state: st, tier: wl.tier() }};\n"
                f"}}\n```"
            )
            base_pool.append({
                "group": f"wv_wlpreset_{preset_name}_s{vi}",
                "bucket": "worldviewer_mastery",
                "prompt": pr,
                "target": tg,
                "heads": [0.45, 1.0, 1.0, 0.0, 0.6],
            })

    for layer_id, opts in WORLDLOOK_LAYERS.items():
        for opt_val in opts:
            for vi in range(2):
                pr = f"[WORLDVIEWER_LAYER] Set the Caldera WorldViewer `worldLook` layer `{layer_id}` to `'{opt_val}'` (`#wl.{layer_id}={opt_val}`) and wait for it to settle:"
                tg = (
                    f"```js\nexport async function setWorldLook_{layer_id}_{opt_val}() {{\n"
                    f"  const wl = window.__caldera.worldLook;\n"
                    f"  await wl.set('{layer_id}', '{opt_val}');\n"
                    f"  await wl.settled(10000);\n"
                    f"  return wl.state().layers['{layer_id}'];\n"
                    f"}}\n```"
                )
                base_pool.append({
                    "group": f"wv_wllayer_{layer_id}_{opt_val}_s{vi}",
                    "bucket": "worldviewer_mastery",
                    "prompt": pr,
                    "target": tg,
                    "heads": [0.42, 1.0, 1.0, 0.0, 0.5],
                })

    # ------------------------------------------------------------------
    # D. ALL 28+ TOP-LEVEL `window.__caldera.*` SUBSYSTEMS & STANDALONE SLICES
    # ------------------------------------------------------------------
    for sub_id, sub_topic, sub_prompt, sub_target in CORE_SUBSYSTEM_CARDS:
        shelf_records.append({
            "shelf": "worldviewer",
            "topic": fix_candor_text(sub_topic),
            "fullText": fix_candor_text(sub_prompt + "\n" + sub_target),
        })
        for vi in range(6):
            pr = sub_prompt if vi % 2 == 0 else f"[WORLDVIEWER] {sub_topic} — write clean, production-ready ES module code:"
            base_pool.append({
                "group": f"wv_sub_{sub_id}_s{vi % 4}",
                "bucket": "worldviewer_mastery",
                "prompt": fix_candor_text(pr),
                "target": fix_candor_text(sub_target),
                "heads": [0.48, 1.0, 1.0, 0.0, 0.7],
            })

    # Add full runnable standalone WorldViewer Three.js HTML slices (~20% of WorldViewer pool)
    html_slices = []
    for idx in range(24):
        pr, tg = build_standalone_worldviewer_html_scene(idx)
        html_slices.append({
            "group": f"wv_full_html_{idx % 8}_s{idx // 8}",
            "bucket": "worldviewer_mastery",
            "prompt": fix_candor_text(pr),
            "target": fix_candor_text(tg),
            "heads": [0.55, 1.0, 1.0, 0.0, 1.0],
        })

    # Assemble exact `target_count` with rich balance: 82% API/Subsystem/Feature/Lab/Shader mastery + 18% full WorldViewer HTML slices
    n_html = int(target_count * 0.18)
    n_api = target_count - n_html
    out_rows = []
    for i in range(n_api):
        src = dict(base_pool[i % len(base_pool)])
        # Rotate shard suffix across 4 groups so no feature ever loses all rows in group val split!
        src["group"] = re.sub(r"_s\d+$", f"_s{i % 4}", src["group"])
        out_rows.append(src)
    for i in range(n_html):
        src = dict(html_slices[i % len(html_slices)])
        src["group"] = f"wv_full_html_{i % 8}_s{(i // 8) % 4}"
        out_rows.append(src)

    rng.shuffle(out_rows)
    return out_rows[:target_count], shelf_records


if __name__ == "__main__":
    rng = random.Random(20261128)
    rows, recs = generate_worldviewer_mastery_rows_and_shelf(2000, rng)
    print(json.dumps({
        "generatedRows": len(rows),
        "shelfRecords": len(recs),
        "uniqueGroups": len({r["group"] for r in rows}),
        "sampleGroups": sorted(list({r["group"] for r in rows}))[:12],
    }, indent=2))
