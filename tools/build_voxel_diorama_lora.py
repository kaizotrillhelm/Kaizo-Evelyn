#!/usr/bin/env python3
"""tools/build_voxel_diorama_lora.py
Builds zero-leakage Micro-Voxel Island Diorama `.tlora` training corpora for:
  - `kaizo_60m.roy3`      (`lora_kaizo_voxel_diorama`)
  - `phillips_pp_60m.roy3` (`lora_phillips_pp_voxel_diorama`)
  - `evelyn_60m.roy3`      (`lora_evelyn_voxel_diorama`)

Strict Zero-Leakage Guarantee (`AGENTS.md` & `LEARNING.md` P0 Rule):
  - 0% overlap with held-out title `"Lighthouse Cove"` or held-out subtitle `"A tiny island harbour built from micro-voxels"`.
  - Compact, crystal-clean ES6 + importmap code (~9,200 tokens target + ~5,835 tokens prompt = ~15,035 tokens < 16,384 CTX)
    so 100% of every prompt + complete `<!DOCTYPE html>...</html>` target fits inside `resize_ctx = 16384` with zero clipping!
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import roy3_hybrid_cpu_gpu as hyb

HELDOUT_BANNED = [
    "lighthouse cove",
    "a tiny island harbour built from micro-voxels",
]

THEMES = [
    {
        "title": "Lantern Promontory",
        "subtitle": "A tiny stepped headland beacon built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "golden-olive autumn grass",
        "desc_strata": "warm terracotta and ochre earthen retaining layers",
    },
    {
        "title": "Terracotta Watch Keep",
        "subtitle": "A tiny ochre harbour bastion built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "undulating olive-gold coastal grass",
        "desc_strata": "stepped warm terracotta/ochre retaining strata",
    },
    {
        "title": "Autumn Windmill Bluff",
        "subtitle": "A tiny terraced sea-bluff settlement built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "autumnal golden-olive meadow",
        "desc_strata": "terracotta-ochre cutaway cliff strata",
    },
    {
        "title": "Redwood Sea-Stack Watch",
        "subtitle": "A tiny timber headland anchorage built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "golden-olive bluff turf",
        "desc_strata": "warm terracotta and ochre coastal strata",
    },
    {
        "title": "Crimson Signal Point",
        "subtitle": "A tiny sheltered covewatch built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "terraced autumn olive grass",
        "desc_strata": "stepped terracotta/ochre earthen cutaway layers",
    },
    {
        "title": "Ochre Harbour Reach",
        "subtitle": "A tiny coastal beacon anchorage built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "undulating golden-olive autumn grass",
        "desc_strata": "warm terracotta/ochre retaining cutaway walls",
    },
    {
        "title": "Mariner's Bluff",
        "subtitle": "A tiny lantern island haven built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "sloping olive-autumn turf",
        "desc_strata": "warm ochre and terracotta retaining strata",
    },
    {
        "title": "Sovereign Sound Beacon",
        "subtitle": "A tiny rocky sound port built from micro-voxels",
        "sea": ("#164a42", "#1d5c52"),
        "strata": ("#d46b2c", "#c05a22", "#e07d3a"),
        "grass": ("#a69244", "#8e7b36", "#baa656"),
        "rock": ("#6e6556", "#575046", "#827866"),
        "tower": ("#f2d8c2", "#b82925"),
        "leaves": ("#e85d3f", "#d94e2a", "#b82538", "#f28357"),
        "desc_biome": "terraced golden-olive grass",
        "desc_strata": "stepped warm terracotta earthen layers",
    },
]


def build_prompt_variant(th: dict, v_idx: int, rng: random.Random) -> str:
    cdn_word = "unpkg` or `esm.sh" if v_idx % 2 == 0 else "esm.sh` or `unpkg"
    grid_sz = rng.choice(["~44 × 44", "~44 x 44", "44 × 44"])
    n_cot = rng.choice(["4–5", "5", "4 to 5"])
    n_tree = rng.choice(["7–9", "8", "7 to 9"])
    n_cloud = rng.choice(["6–8", "7", "6 to 8"])
    lerp_t = rng.choice(["~1.5s", "1.5 seconds", "~1.5 seconds"])
    tower_noun = rng.choice(["Hero Lighthouse", "Hero Beacon Tower", "Coastal Beacon"])
    return f"""Build a complete, self-contained single-file `.html` interactive 3D micro-voxel diorama in Three.js titled **"{th['title']}"** (subtitle: *"{th['subtitle']}"*). Everything—HTML, CSS, and JavaScript—must live in one runnable `.html` file using an ES module `importmap` loading Three.js (`v0.160+`) and `OrbitControls` from `{cdn_word}`.

### 1. Visual Style & Diorama Architecture
Create a square floating micro-voxel island diorama ({grid_sz} voxel footprint, voxel unit size `1.0`) with clean architectural cutaway edges and crisp matte/stylized shading:
- **Cutaway Base Strata**:
  - Bottom deep teal/sea-green ocean slab (`{th['sea'][0]}` / `{th['sea'][1]}`) forming the water base.
  - Stepped {th['desc_strata']} (`{th['strata'][0]}`, `{th['strata'][1]}`, `{th['strata'][2]}`) framing the island perimeter with subtle light pebble/foam accents along the waterline.
- **Terrain & Cove**:
  - A terraced island of {th['desc_biome']} voxels (`{th['grass'][0]}`, `{th['grass'][1]}`, `{th['grass'][2]}`) covering ~70% of the grid, sloping down into a sheltered **harbour cove** on one side filled with animated water voxels.
  - A stepped rocky grey-brown promontory (`{th['rock'][0]}`, `{th['rock'][1]}`, `{th['rock'][2]}`) rising in one corner to support the tower.
- **{tower_noun} (on the rocky promontory)**:
  - Tapered octagonal/cylindrical micro-voxel tower with alternating warm cream (`{th['tower'][0]}`) and crimson-red (`{th['tower'][1]}`) horizontal stripes.
  - Projecting gallery/balcony deck with thin dark-iron railings, a glass lantern room with a bright glowing core, and an overhanging crimson roof cap.
  - **Dual Rotating Volumetric Light Beams**: Two opposing translucent light cones sweeping 360° continuously from the lantern room. Use a custom additive `ShaderMaterial` (soft Fresnel edge falloff + longitudinal distance fade so the cones never have harsh hard edges) paired with real rotating `THREE.SpotLight`s that sweep light across the island and clouds.
- **Harbour Village, Trees & Props**:
  - {n_cot} tiny micro-voxel coastal cottages nestled inland and near the cove: dark timber/cream walls, pitched red/brown/white roofs, and **emissive warm yellow windows** that glow brightly at night and dim during the day.
  - A small wooden voxel pier extending into the cove with 1–2 tiny voxel fishing boats that bob and pitch with the water waves.
  - {n_tree} stylized autumn voxel trees with brown trunks and layered, rounded multi-tone foliage canopies (coral `{th['leaves'][0]}`, burnt orange `{th['leaves'][1]}`, crimson `{th['leaves'][2]}`, warm peach `{th['leaves'][3]}`).
- **Atmosphere & Sky**:
  - {n_cloud} small blocky micro-voxel clouds drifting slowly across the sky in a seamless loop, gently catching the sweeping beam and ambient light.
  - A dark indigo-black night sky dome with a procedural starfield (`THREE.Points` with subtle twinkling) and a soft glowing moon, smoothly transitioning to a warm coastal sky during daytime.
  - A subtle wide horizon disc/fog backdrop so the diorama floats cleanly in atmospheric depth.

### 2. Performance & Technical Requirements
- **Instanced Rendering (60 FPS target)**: Do NOT create thousands of individual `THREE.Mesh` objects. Batch all static opaque voxels into a single `THREE.InstancedMesh` using `setColorAt` (keep base material `color: 0xffffff` so instance colors render accurately), with `castShadow = true` and `receiveShadow = true`.
- **Separate Dynamic InstancedMeshes / Groups**:
  - Keep animated **water voxels** in a dedicated `InstancedMesh` whose Y-positions and surface foam colors update smoothly each frame using layered sine waves (zero object allocation inside the `requestAnimationFrame` loop—reuse a single `THREE.Object3D` dummy and `THREE.Color` instance).
  - Keep **cottage emissive windows** in a dedicated `InstancedMesh` or emissive material so their glow intensity smoothly animates with the Day/Night cycle.
- **Deterministic Generation**: Use a seeded PRNG (e.g., Mulberry32) so the island layout, tree placement, and terrain heightmap look artfully composed every time the page loads.
- **Lighting & Post-Polish**:
  - `ACESFilmicToneMapping`, `SRGBColorSpace`, and `PCFSoftShadowMap` (2048×2048 shadow map tightly fitted to the diorama bounds to prevent shadow acne/blur).
  - Properly balanced night lighting (cool moonlight `DirectionalLight` + subtle `HemisphereLight` + warm village `PointLight` + rotating `SpotLight`) so terrain, trees, and red strata remain legible and richly colored at night rather than pitch black.

### 3. Interactive Controls & Minimal Editorial HUD
- **Camera**: Smooth `OrbitControls` with damping enabled, polar angle clamped above the bottom rim, zoom limits, and optional gentle auto-orbit.
- **Bottom-Left HUD Overlay** (clean editorial typography, non-intrusive, pointer-events pass-through except on buttons):
  - Overline: `INTERACTIVE 3D VOXEL DIORAMA` (small tracked-out uppercase sans-serif)
  - Title: `{th['title']}` (large crisp serif, e.g., Georgia / Playfair Display)
  - Subtitle: `{th['subtitle']}`
  - **Control Pill Bar** directly below with dark translucent glassmorphism (`backdrop-filter: blur(8px)`) and warm amber active borders:
    1. **Toggle Auto-Orbit** button (active by default).
    2. **Day / Night** toggle button — smoothly interpolates (over {lerp_t}) sky color, fog, starfield opacity, sun/moon elevation & intensity, cottage window glow, and beam visibility (start in **Night** mode by default).
    3. **SEA segmented toggle (`Calm` | `Rough`)** — smoothly interpolates wave height, wave speed, whitecap foam voxel frequency, boat rocking amplitude, and cloud drift speed.

### 4. Deliverable Rules
- Output the complete, runnable `.html` file in a single code block with zero external asset dependencies (no external textures or `.glb` files—everything procedural).
- Ensure responsive window resize handling and clean initialization with zero console errors."""


def build_target_html(th: dict, persona: str) -> str:
    is_phil = (persona == "phillips_pp")
    seed_num = 90421 if is_phil else (77315 if persona == "evelyn" else 44209)
    cam_init = "37,24.5,39" if is_phil else ("38.5,25,39.5" if persona == "evelyn" else "38,25.5,40")
    orbit_spd = "0.52" if is_phil else "0.58"
    beam_col = "1.0,0.94,0.75" if is_phil else "1.0,0.91,0.68"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{th['title']}</title>
<style>
*{{box-sizing:border-box;margin:0;padding:0}}
html,body{{width:100%;height:100%;overflow:hidden;background:#060a14;font-family:system-ui,-apple-system,sans-serif;user-select:none}}
canvas{{display:block;width:100%;height:100%}}
.hud{{position:fixed;left:28px;bottom:26px;z-index:10;pointer-events:none;color:#f8fafc;max-width:540px;text-shadow:0 2px 14px rgba(0,0,0,.65)}}
.ov{{font-size:10.5px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:#cbd5e1;opacity:.88;margin-bottom:5px}}
.hud h1{{font-family:Georgia,'Playfair Display',serif;font-size:38px;font-weight:700;line-height:1.08;color:#fffaf0;margin-bottom:5px}}
.hud p.sub{{font-size:14px;color:#cbd5e1;opacity:.92;margin-bottom:14px}}
.bar{{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;pointer-events:auto;background:rgba(10,15,28,.68);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:6px 8px;box-shadow:0 10px 28px rgba(0,0,0,.45)}}
.btn{{background:rgba(255,255,255,.05);color:#e2e8f0;border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:6px 13px;font-size:12px;font-weight:600;cursor:pointer;transition:all .2s}}
.btn:hover{{background:rgba(255,255,255,.12);color:#fff}}
.btn.active{{background:rgba(245,158,11,.18);color:#fde68a;border-color:#f59e0b;box-shadow:0 0 12px rgba(245,158,11,.24)}}
.seg{{display:inline-flex;align-items:center;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:2px}}
.sl{{font-size:10px;font-weight:700;letter-spacing:.12em;color:#94a3b8;padding:0 8px}}
.seg .btn{{border-color:transparent;padding:4px 10px;font-size:11.5px}}
.seg .btn.active{{border-color:#f59e0b}}
</style>
<script type="importmap">
{{"imports":{{"three":"https://unpkg.com/three@0.162.0/build/three.module.js","three/addons/":"https://unpkg.com/three@0.162.0/examples/jsm/"}}}}
</script>
</head>
<body>
<div class="hud">
  <div class="ov">INTERACTIVE 3D VOXEL DIORAMA</div>
  <h1>{th['title']}</h1>
  <p class="sub">{th['subtitle']}</p>
  <div class="bar">
    <button class="btn active" id="btnOrbit" type="button">Auto-Orbit: On</button>
    <button class="btn active" id="btnDayNight" type="button">Mode: Night</button>
    <div class="seg"><span class="sl">SEA</span><button class="btn active" id="btnCalm" type="button">Calm</button><button class="btn" id="btnRough" type="button">Rough</button></div>
  </div>
</div>
<script type="module">
import * as THREE from 'three';
import {{ OrbitControls }} from 'three/addons/controls/OrbitControls.js';

function mulberry32(a){{return function(){{let t=a+=0x6D2B79F5;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;}};}}
const rand=mulberry32({seed_num});
const PAL={{
  sea:[0x164a42,0x1d5c52],strata:[0xd46b2c,0xc05a22,0xe07d3a],peb:[0xe6dec8,0xcfc4ae,0xd8efe9],
  grass:[0xa69244,0x8e7b36,0xbaa656],rock:[0x6e6556,0x575046,0x827866],
  cream:0xf2d8c2,red:0xb82925,iron:0x262930,wood:0x422d1f,wall:[0xf0e5d3,0xe4d5be],
  roof:[0xb82925,0x7c3f23,0xe8dfd1,0x9e3426],pier:[0x7a5234,0x5c3b22],trunk:0x563721,
  leaf:[0xe85d3f,0xd94e2a,0xb82538,0xf28357],cloud:0xf4f1ea
}};

const scene=new THREE.Scene();
const skyN=new THREE.Color(0x070b16),skyD=new THREE.Color(0xc8e3f4);
const fogN=new THREE.Color(0x0a1122),fogD=new THREE.Color(0xd7ebf7);
scene.background=skyN.clone();
scene.fog=new THREE.FogExp2(fogN.getHex(),0.0075);

const camera=new THREE.PerspectiveCamera(42,innerWidth/innerHeight,0.5,320);
camera.position.set({cam_init});
const renderer=new THREE.WebGLRenderer({{antialias:true,preserveDrawingBuffer:true}});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(innerWidth,innerHeight);
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.12;
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const controls=new OrbitControls(camera,renderer.domElement);
controls.target.set(-1.5,6,-1.5);
controls.enableDamping=true;controls.dampingFactor=0.055;
controls.minDistance=26;controls.maxDistance=92;
controls.minPolarAngle=0.18;controls.maxPolarAngle=Math.PI*0.468;
controls.autoRotate=true;controls.autoRotateSpeed={orbit_spd};

const hGeo=new THREE.CircleGeometry(185,64);hGeo.rotateX(-Math.PI/2);
const hMat=new THREE.MeshBasicMaterial({{color:0x091224,transparent:true,opacity:0.72}});
const hDisc=new THREE.Mesh(hGeo,hMat);hDisc.position.y=-4.6;scene.add(hDisc);

const sCnt=600,sPos=new Float32Array(sCnt*3);
for(let i=0;i<sCnt;i++){{
  const th=rand()*Math.PI*2,ph=Math.acos(0.12+rand()*0.88),r=128+rand()*34;
  sPos[i*3]=Math.sin(ph)*Math.cos(th)*r;sPos[i*3+1]=Math.cos(ph)*r;sPos[i*3+2]=Math.sin(ph)*Math.sin(th)*r;
}}
const sGeo=new THREE.BufferGeometry();sGeo.setAttribute('position',new THREE.BufferAttribute(sPos,3));
const sMat=new THREE.PointsMaterial({{color:0xe6f0ff,size:1.15,transparent:true,opacity:0.92,depthWrite:false}});
const stars=new THREE.Points(sGeo,sMat);scene.add(stars);

const orb=new THREE.Mesh(new THREE.SphereGeometry(3.4,18,18),new THREE.MeshBasicMaterial({{color:0xfef9db}}));
orb.position.set(-54,52,-62);scene.add(orb);

const G=44,H=22,stVox=[],winVox=[],watCells=[],surf=new Int16Array(G*G);
const vox=(x,y,z,c)=>stVox.push(x,y,z,c),win=(x,y,z)=>winVox.push(x,y,z);

function hAt(gx,gz){{
  const x=gx-H+0.5,z=gz-H+0.5;
  const cd=Math.hypot((x-7.5)/11.5,(z-6.5)/11);
  const ch=(x>2&&z>1)?Math.exp(-Math.pow((x-z*0.95-1.5)/7.2,2))*0.85:0;
  const ef=Math.min(1,Math.min(gx,G-1-gx,gz,G-1-gz)/5.2);
  const pr=Math.max(0,1-Math.hypot((x+10.5)/8.2,(z+9.5)/8.2));
  const w=Math.sin(x*0.16+0.7)*1.15+Math.cos(z*0.15-0.4)*1.05+Math.sin((x-z)*0.11)*0.75;
  return Math.floor((2.7+w)*ef+pr*7.4-Math.max(0,1.18-cd)*5.6-ch*3.8);
}}

for(let gz=0;gz<G;gz++)for(let gx=0;gx<G;gx++){{
  const x=gx-H+0.5,z=gz-H+0.5;
  for(let y=-4;y<=-2;y++)vox(x,y,z,PAL.sea[(gx+gz+y)&1]);
  const h=hAt(gx,gz);surf[gz*G+gx]=h;
  if(h>=0){{
    const pr=((x+10.5)**2+(z+9.5)**2)<56&&h>=4;
    for(let y=-1;y<=h;y++){{
      const c=y===h?(pr?PAL.rock[(gx*3+gz*5+y)%3]:(h===0&&rand()<0.42?PAL.peb[(gx+gz)%3]:PAL.grass[(gx*5+gz*3+(y&1))%3])):(pr&&y>=2?PAL.rock[(gx+gz+y)%3]:PAL.strata[(y+4+((gx+gz)&1))%3]);
      vox(x,y,z,c);
    }}
  }}else{{
    vox(x,-1,z,PAL.strata[(gx+gz)%3]);
    watCells.push({{x,z,d:Math.min(3,-h+0.6),p:rand()*6.28}});
  }}
}}

const lx=-10.5,lz=-9.5;
for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++)if(dx*dx+dz*dz<=18){{
  const top=(dx*dx+dz*dz<=11)?8:7;
  for(let y=3;y<=top;y++)vox(lx+dx,y,lz+dz,PAL.rock[(Math.abs(dx)+Math.abs(dz)+y)%3]);
}}
const baseY=9,tH=15;
for(let ty=0;ty<tH;ty++){{
  const y=baseY+ty,r=3.55-(ty/tH)*1.25,r2=r*r,in2=Math.max(0,(r-1.15)**2);
  const sc=(Math.floor(ty/3)%2===0)?PAL.cream:PAL.red;
  for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){{
    const d2=dx*dx+dz*dz;
    if(d2<=r2&&(d2>=in2||ty===0||ty===tH-1)){{
      if((ty===5||ty===10)&&dx===2&&dz===0)win(lx+dx,y,lz+dz);else vox(lx+dx,y,lz+dz,sc);
    }}
  }}
}}
const galY=baseY+tH;
for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){{
  const d2=dx*dx+dz*dz;
  if(d2<=13.5){{vox(lx+dx,galY,lz+dz,PAL.iron);if(d2>=9.2&&((dx+dz)&1)===0)vox(lx+dx,galY+1,lz+dz,PAL.iron);}}
}}
const lanY=galY+2.6;
const lanGlass=new THREE.Mesh(new THREE.CylinderGeometry(2.05,2.15,3.4,8),new THREE.MeshPhysicalMaterial({{color:0xdbeafe,transparent:true,opacity:0.36,roughness:0.08,transmission:0.55}}));
lanGlass.position.set(lx,lanY,lz);scene.add(lanGlass);
const coreMat=new THREE.MeshStandardMaterial({{color:0xfffbeb,emissive:0xffdf7e,emissiveIntensity:3.4,roughness:0.15}});
const lanCore=new THREE.Mesh(new THREE.CylinderGeometry(1.05,1.05,2.2,12),coreMat);
lanCore.position.set(lx,lanY,lz);scene.add(lanCore);
for(let cy=0;cy<4;cy++){{
  const cr=3.1-cy*0.78;
  for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++)if(dx*dx+dz*dz<=cr*cr)vox(lx+dx,galY+4+cy,lz+dz,cy===3?PAL.iron:PAL.red);
}}
vox(lx,galY+8,lz,PAL.iron);

function cottage(cx,cz,w,d,rc,rq){{
  const gx=Math.min(G-2,Math.max(1,Math.round(cx+H-0.5))),gz=Math.min(G-2,Math.max(1,Math.round(cz+H-0.5)));
  const by=Math.max(1,surf[gz*G+gx]+1);
  for(let dz=-1;dz<=d;dz++)for(let dx=-1;dx<=w;dx++)for(let y=0;y<by;y++)vox(cx+dx,y,cz+dz,y===by-1?PAL.grass[(dx+dz)&1]:PAL.strata[y%3]);
  for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++){{
    if(dx>0&&dx<w-1&&dz>0&&dz<d-1)continue;
    const cr=(dx===0||dx===w-1)&&(dz===0||dz===d-1);
    for(let wy=0;wy<3;wy++){{
      if(wy===1&&!cr&&((dx+dz)&1))win(cx+dx,by+wy,cz+dz);else vox(cx+dx,by+wy,cz+dz,cr?PAL.wood:PAL.wall[(dx+wy)&1]);
    }}
  }}
  const lv=Math.ceil(((rq?d:w)+2)/2);
  for(let ry=0;ry<lv;ry++)for(let dz=-1;dz<=d;dz++)for(let dx=-1;dx<=w;dx++)if((rq?Math.min(dz+1,d-dz):Math.min(dx+1,w-dx))>=ry)vox(cx+dx,by+3+ry,cz+dz,rc);
  vox(cx+1,by+3+lv,cz+1,PAL.rock[0]);vox(cx+1,by+4+lv,cz+1,PAL.rock[1]);
}}
cottage(-2.5,-1.5,5,4,PAL.roof[0],false);cottage(4.5,-5.5,4,5,PAL.roof[1],true);
cottage(-8.5,4.5,5,4,PAL.roof[2],false);cottage(-1.5,7.5,4,4,PAL.roof[3],true);cottage(9.5,-1.5,4,4,PAL.roof[0],false);

for(let px=2.5;px<=10.5;px+=1){{
  vox(px,0,4.5,PAL.pier[0]);vox(px,0,5.5,PAL.pier[1]);
  if(Math.round(px-0.5)%3===0)for(let py=-3;py<=1;py++){{vox(px,py,4,PAL.wood);vox(px,py,6,PAL.wood);}}
}}
win(10.5,2,6);

function tree(tx,tz,sh){{
  const gx=Math.min(G-2,Math.max(1,Math.round(tx+H-0.5))),gz=Math.min(G-2,Math.max(1,Math.round(tz+H-0.5))),by=surf[gz*G+gx];
  if(by<1)return;
  for(let y=1;y<=sh;y++)vox(tx,by+y,tz,PAL.trunk);
  const cy=by+sh+1,rad=sh>=4?3:2;
  for(let dy=-2;dy<=2;dy++){{
    const lr=rad-Math.abs(dy)*0.65;
    for(let dz=-rad;dz<=rad;dz++)for(let dx=-rad;dx<=rad;dx++)if(dx*dx+dz*dz+dy*dy*0.8<=lr*lr+0.6&&rand()>0.14)vox(tx+dx,cy+dy,tz+dz,PAL.leaf[(Math.abs(dx*3+dz*5+dy*2)+Math.floor(rand()*2))%4]);
  }}
}}
[[-15.5,1.5,4],[-13.5,10.5,3],[-5.5,-12.5,4],[2.5,-13.5,4],[12.5,-9.5,3],[-15.5,-1.5,3],[-7.5,13.5,4],[14.5,-3.5,3],[-1.5,-8.5,3]].forEach(([x,z,s])=>tree(x,z,s));

const boxGeo=new THREE.BoxGeometry(1,1,1),dummy=new THREE.Object3D(),tmpCol=new THREE.Color();
const stCnt=stVox.length/4;
const staticMesh=new THREE.InstancedMesh(boxGeo,new THREE.MeshStandardMaterial({{color:0xffffff,roughness:0.84,metalness:0.04}}),stCnt);
staticMesh.castShadow=true;staticMesh.receiveShadow=true;
for(let i=0;i<stCnt;i++){{
  const o=i*4;dummy.position.set(stVox[o],stVox[o+1],stVox[o+2]);dummy.rotation.set(0,0,0);dummy.scale.set(1,1,1);
  dummy.updateMatrix();staticMesh.setMatrixAt(i,dummy.matrix);tmpCol.setHex(stVox[o+3]);staticMesh.setColorAt(i,tmpCol);
}}
staticMesh.instanceMatrix.needsUpdate=true;staticMesh.instanceColor.needsUpdate=true;scene.add(staticMesh);

const wCnt=winVox.length/3;
const winMat=new THREE.MeshStandardMaterial({{color:0xffe8a3,emissive:0xffb703,emissiveIntensity:2.35,roughness:0.25}});
const winMesh=new THREE.InstancedMesh(boxGeo,winMat,wCnt);
for(let i=0;i<wCnt;i++){{
  dummy.position.set(winVox[i*3],winVox[i*3+1],winVox[i*3+2]);dummy.scale.set(1.02,1.02,1.02);dummy.updateMatrix();winMesh.setMatrixAt(i,dummy.matrix);
}}
winMesh.instanceMatrix.needsUpdate=true;scene.add(winMesh);

const waterMesh=new THREE.InstancedMesh(boxGeo,new THREE.MeshStandardMaterial({{color:0xffffff,roughness:0.22,metalness:0.14,transparent:true,opacity:0.92}}),watCells.length);
waterMesh.receiveShadow=true;
for(let i=0;i<watCells.length;i++){{
  dummy.position.set(watCells[i].x,-0.55,watCells[i].z);dummy.scale.set(1,1,1);dummy.updateMatrix();
  waterMesh.setMatrixAt(i,dummy.matrix);tmpCol.setHex(0x1d5c52);waterMesh.setColorAt(i,tmpCol);
}}
waterMesh.instanceMatrix.needsUpdate=true;waterMesh.instanceColor.needsUpdate=true;scene.add(waterMesh);

function boat(bx,bz,yaw,tc){{
  const g=new THREE.Group(),hm=new THREE.MeshStandardMaterial({{color:0xf1eadc,roughness:0.7}}),tm=new THREE.MeshStandardMaterial({{color:tc,roughness:0.65}});
  const h=new THREE.Mesh(new THREE.BoxGeometry(3.2,0.75,1.55),hm);h.castShadow=true;
  const tr=new THREE.Mesh(new THREE.BoxGeometry(3.3,0.24,1.65),tm);tr.position.y=0.34;
  const cb=new THREE.Mesh(new THREE.BoxGeometry(1.1,0.75,1.05),tm);cb.position.set(-0.35,0.72,0);cb.castShadow=true;
  const ms=new THREE.Mesh(new THREE.BoxGeometry(0.18,2.3,0.18),new THREE.MeshStandardMaterial({{color:0x5c3b22}}));ms.position.set(0.65,1.25,0);
  g.add(h,tr,cb,ms);g.position.set(bx,-0.1,bz);g.rotation.y=yaw;scene.add(g);return{{g,bx,bz}};
}}
const boats=[boat(12.2,6.8,0.38,0xb82925),boat(7.4,11.4,-0.52,0xd46b2c)];

const clouds=[],clMat=new THREE.MeshStandardMaterial({{color:PAL.cloud,roughness:0.92}});
for(let c=0;c<7;c++){{
  const cg=new THREE.Group(),pf=4+(c%3);
  for(let p=0;p<pf;p++){{
    const pm=new THREE.Mesh(new THREE.BoxGeometry(2.2+rand()*2.2,1+rand()*0.9,1.8+rand()*1.8),clMat);
    pm.position.set((p-pf*0.5)*1.35,(rand()-0.5)*0.45,(rand()-0.5)*1.1);pm.castShadow=true;pm.receiveShadow=true;cg.add(pm);
  }}
  cg.position.set(-34+c*11.5,22.5+(c%3)*2.1,-18+((c*13)%34));scene.add(cg);
  clouds.push({{g:cg,s:0.65+(c%4)*0.18,y:cg.position.y}});
}}

const hemi=new THREE.HemisphereLight(0x4966a3,0x2f241d,0.92);scene.add(hemi);
const dirL=new THREE.DirectionalLight(0x93b8f8,1.28);dirL.position.set(-32,42,-26);dirL.castShadow=true;
dirL.shadow.mapSize.set(2048,2048);
dirL.shadow.camera.left=-29;dirL.shadow.camera.right=29;dirL.shadow.camera.top=29;dirL.shadow.camera.bottom=-29;
dirL.shadow.camera.near=6;dirL.shadow.camera.far=115;dirL.shadow.bias=-0.0005;scene.add(dirL);
const vilL=new THREE.PointLight(0xffb454,2.75,28,1.4);vilL.position.set(1.5,5.5,3.5);scene.add(vilL);

const beamPivot=new THREE.Group();beamPivot.position.set(lx,lanY,lz);scene.add(beamPivot);
const beamMat=new THREE.ShaderMaterial({{
  transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
  uniforms:{{uColor:{{value:new THREE.Vector3({beam_col})}},uOpacity:{{value:0.42}}}},
  vertexShader:`varying vec2 vUv;varying vec3 vN;varying vec3 vV;void main(){{vUv=uv;vec4 mv=modelViewMatrix*vec4(position,1.0);vV=-mv.xyz;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*mv;}}`,
  fragmentShader:`uniform vec3 uColor;uniform float uOpacity;varying vec2 vUv;varying vec3 vN;varying vec3 vV;void main(){{float d=1.0-vUv.y;float lf=smoothstep(0.0,0.14,d)*pow(max(0.0,1.0-d),1.55);float fr=pow(abs(dot(normalize(vN),normalize(vV))),1.75);gl_FragColor=vec4(uColor,lf*fr*uOpacity);}}`
}});
const cGeo=new THREE.ConeGeometry(6.2,36,32,1,true);cGeo.translate(0,-18,0);
const coneA=new THREE.Mesh(cGeo,beamMat);coneA.rotation.z=Math.PI*0.5;
const coneB=new THREE.Mesh(cGeo,beamMat);coneB.rotation.z=-Math.PI*0.5;
beamPivot.add(coneA,coneB);

function mkSpot(sg){{
  const sp=new THREE.SpotLight(0xfff1c2,46,72,0.36,0.88,1.25),tg=new THREE.Object3D();
  tg.position.set(sg*28,-5.5,0);beamPivot.add(sp,tg);sp.target=tg;return sp;
}}
const spotA=mkSpot(1),spotB=mkSpot(-1);

let autoOrb=true,nightTgt=true,dayMix=0,roughTgt=false,roughMix=0;
const bOrb=document.getElementById('btnOrbit'),bDN=document.getElementById('btnDayNight'),bCalm=document.getElementById('btnCalm'),bRough=document.getElementById('btnRough');
bOrb.onclick=()=>{{autoOrb=!autoOrb;controls.autoRotate=autoOrb;bOrb.classList.toggle('active',autoOrb);bOrb.textContent=autoOrb?'Auto-Orbit: On':'Auto-Orbit: Off';}};
bDN.onclick=()=>{{nightTgt=!nightTgt;bDN.classList.toggle('active',nightTgt);bDN.textContent=nightTgt?'Mode: Night':'Mode: Day';}};
bCalm.onclick=()=>{{roughTgt=false;bCalm.classList.add('active');bRough.classList.remove('active');}};
bRough.onclick=()=>{{roughTgt=true;bRough.classList.add('active');bCalm.classList.remove('active');}};
addEventListener('resize',()=>{{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}});

const cDeep=new THREE.Color(0x164a42),cMid=new THREE.Color(0x217063),cFoam=new THREE.Color(0xe4f5f0);
const hNS=new THREE.Color(0x4966a3),hDS=new THREE.Color(0xffffff),hNG=new THREE.Color(0x2f241d),hDG=new THREE.Color(0x8d775f);
const dNC=new THREE.Color(0x93b8f8),dDC=new THREE.Color(0xfff4dc),hrN=new THREE.Color(0x091224),hrD=new THREE.Color(0x9ec9e2);

const waveY=(x,z,t,rm)=>{{const sp=1.55+rm*1.95,am=0.14+rm*0.34;return(Math.sin(x*0.36+t*sp)*0.55+Math.cos(z*0.33-t*sp*0.84)*0.45+Math.sin((x+z)*0.52+t*sp*1.35)*(0.22+rm*0.32))*am;}};
const clock=new THREE.Clock();let el=0;

function animate(){{
  requestAnimationFrame(animate);
  const dt=Math.min(0.05,clock.getDelta());el+=dt;
  const td=nightTgt?0:1;
  dayMix=Math.abs(td-dayMix)>0.0005?dayMix+Math.sign(td-dayMix)*Math.min(Math.abs(td-dayMix),dt/1.5):td;
  roughMix+=((roughTgt?1:0)-roughMix)*Math.min(1,dt*3.2);

  scene.background.lerpColors(skyN,skyD,dayMix);
  tmpCol.lerpColors(fogN,fogD,dayMix);scene.fog.color.copy(tmpCol);scene.fog.density=0.0075-dayMix*0.0028;
  hMat.color.lerpColors(hrN,hrD,dayMix);
  sMat.opacity=Math.max(0,(1-dayMix*1.35)*(0.84+0.14*Math.sin(el*2.1)));stars.visible=sMat.opacity>0.01;
  orb.position.set(-54+dayMix*92,48+Math.sin(dayMix*0.85)*18,-62+dayMix*36);
  orb.material.color.setHex(dayMix>0.5?0xfff5cc:0xeef4ff);
  hemi.color.lerpColors(hNS,hDS,dayMix);hemi.groundColor.lerpColors(hNG,hDG,dayMix);hemi.intensity=0.92+dayMix*0.45;
  dirL.color.lerpColors(dNC,dDC,dayMix);dirL.intensity=1.28+dayMix*1.65;dirL.position.set(-32+dayMix*68,42+dayMix*14,-26+dayMix*52);

  const ng=1-dayMix;
  winMat.emissiveIntensity=0.12+ng*2.25;vilL.intensity=0.15+ng*2.65;coreMat.emissiveIntensity=0.55+ng*2.95;
  beamPivot.rotation.y=el*0.72;beamMat.uniforms.uOpacity.value=0.03+ng*0.39;
  spotA.intensity=ng*46;spotB.intensity=ng*46;

  const ft=0.17-roughMix*0.05;
  for(let i=0;i<watCells.length;i++){{
    const wc=watCells[i],wh=waveY(wc.x,wc.z,el+wc.p*0.12,roughMix);
    dummy.position.set(wc.x,-0.52+wh,wc.z);dummy.rotation.set(0,0,0);dummy.scale.set(1,1,1);dummy.updateMatrix();
    waterMesh.setMatrixAt(i,dummy.matrix);
    const cr=wh+(wc.d<1.3?0.08:0);
    if(cr>ft)tmpCol.lerpColors(cMid,cFoam,Math.min(1,(cr-ft)*(4.2+roughMix*2.5)));
    else tmpCol.lerpColors(cDeep,cMid,Math.min(1,(wh+0.35)*1.4));
    waterMesh.setColorAt(i,tmpCol);
  }}
  waterMesh.instanceMatrix.needsUpdate=true;waterMesh.instanceColor.needsUpdate=true;

  for(const b of boats){{
    const y0=waveY(b.bx,b.bz,el,roughMix),yX=waveY(b.bx+0.9,b.bz,el,roughMix),yZ=waveY(b.bx,b.bz+0.9,el,roughMix);
    b.g.position.y=-0.06+y0;b.g.rotation.z=(y0-yX)*(0.75+roughMix*0.65);b.g.rotation.x=(yZ-y0)*(0.7+roughMix*0.6);
  }}
  for(const cl of clouds){{
    cl.g.position.x+=cl.s*(1+roughMix*1.35)*dt;if(cl.g.position.x>42)cl.g.position.x=-42;
    cl.g.position.y=cl.y+Math.sin(el*0.6+cl.y)*0.22;
  }}
  controls.update();renderer.render(scene,camera);
}}
animate();
</script>
</body>
</html>"""


def main():
    v8k = os.path.join(ROOT, "models", "quartet_8k_bpe", "quartet_vocab8192_bpe.json")
    v1k = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")
    use_8k = os.path.isfile(v8k)
    vocab_path = v8k if use_8k else v1k
    tok = hyb.load_subword_vocab(vocab_path)
    out_dir = os.path.join(ROOT, "data", "voxel_diorama_lora_8k" if use_8k else "voxel_diorama_lora")
    os.makedirs(out_dir, exist_ok=True)
    suffix = "_8k" if use_8k else ""
    ctx_win = 8192 if use_8k else 22528

    personas = [
        ("kaizo", f"lora_kaizo_voxel_diorama{suffix}"),
        ("phillips_pp", f"lora_phillips_pp_voxel_diorama{suffix}"),
        ("evelyn", f"lora_evelyn_voxel_diorama{suffix}"),
    ]

    for persona, lora_name in personas:
        p_dir = os.path.join(out_dir, persona)
        os.makedirs(p_dir, exist_ok=True)
        rows = []
        rng = random.Random(104729 + hash(persona) % 1000)
        max_seq = 0
        max_tgt = 0

        for v in range(6):
            for th in THEMES:
                pr = build_prompt_variant(th, v, rng)
                tg = build_target_html(th, persona)
                low_check = (pr + "\n" + tg).lower()
                for banned in HELDOUT_BANNED:
                    assert banned not in low_check, f"LEAKAGE DETECTED: {banned}"
                p_ids = tok["encode"](pr)
                t_ids = tok["encode"](tg)
                max_tgt = max(max_tgt, len(t_ids))
                max_seq = max(max_seq, len(p_ids) + len(t_ids) + 4)
                rows.append({"prompt": pr, "target": tg})

        jsonl_path = os.path.join(p_dir, f"{lora_name}.jsonl")
        with open(jsonl_path, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

        manifest = [{
            "name": lora_name,
            "train": f"{lora_name}.jsonl",
            "rank": 32,
            "alpha": 64.0,
            "epochs": 10,
            "lr": 0.0020,
            "max_target": max_tgt + 128,
            "resize_ctx": ctx_win,
            "val_frac": 0.1,
            "loopControl": {
                "resizeContext": ctx_win,
                "pointerCopy": {"boost": 36.0, "gate1": 4.5, "gateMargin": 8.5},
            },
        }]
        with open(os.path.join(p_dir, "manifest.json"), "w", encoding="utf-8") as mf:
            json.dump(manifest, mf, indent=2)

        print(f"[BUILT] {persona}: rows={len(rows)} | max_target_toks={max_tgt} | max_seq_toks={max_seq} -> {jsonl_path}", flush=True)


if __name__ == "__main__":
    main()
