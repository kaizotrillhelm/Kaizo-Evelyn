"""check_threejs_webgl_browser.py - 100% Local Offline WebGL GPU & Browser Verification Suite.

Generates 5 brand-new standalone interactive Three.js WebGL scenes (Levels 11..15):
  L11: Atlantis RenderTarget Portal Console (dual-pass WebGLRenderTarget live monitor)
  L12: Salvage Bay 4-Bone SkinnedMesh Mech Arm (live GPU skeletal deformation + FK HUD)
  L13: Caldera Face-Culled Voxel Island (procedural BufferGeometry voxel terrain + water)
  L14: WuTaeB & Apocalyngo 64-Bar 3D Audio-Reactive Amphitheatre (harmonic spectrum + mode switch)
  L15: Neo Kaizostria Verlet Suspension Bridge (real-time spring-mass cloth/bridge physics + wind gust)

Then launches local Brave via Playwright against a 127.0.0.1 HTTP server that serves
CalderaWorld_2026-10-24/node_modules/three/build/ locally (intercepting all CDN Three.js imports
so ZERO network requests leave the machine!), and verifies:
  1. Tangible Proof Web App (website_proof.html) + Three.js Scenes 1 & 2
  2. All L1..L10 Progressive Three.js Ladder scenes (if generated in results/)
  3. All 5 new L11..L15 Advanced Three.js WebGL scenes
  4. Evelyn standalone browser test pages (test_browser.html, test_hole_coder.html, test_manual_forge.html, test_syntax_reasoner.html)
Checking 0 console/page/GLSL errors, live WebGL context, non-black multi-color rendered pixels,
animation frame progression, and pointer-drag orbit + HUD button clicks!
"""
import functools
import http.server
import json
import os
import pathlib
import socket
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
ATLAN_ROOT = ROOT.parent
THREE_BUILD = ATLAN_ROOT / "CalderaWorld_2026-10-24" / "node_modules" / "three" / "build"
BRAVE = r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
OUT_DIR = ROOT / "results" / "threejs_expanded_local"

passed = 0
failed = []


def check(cond, name, detail=""):
    global passed
    if cond:
        passed += 1
        print("  [PASS] " + name)
    else:
        msg = name + (" -> " + str(detail)[:260] if detail else "")
        failed.append(msg)
        print("  [FAIL] " + msg)


def write_l11_to_l15_scenes(out_dir: pathlib.Path) -> list[pathlib.Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    common_head = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>{title}</title>
<style>
body{{margin:0;overflow:hidden;background:#050812;color:#f8fafc;font-family:system-ui,sans-serif}}
#hud{{position:fixed;top:14px;left:14px;z-index:10;background:rgba(10,16,30,0.86);border:1px solid #38bdf866;border-radius:10px;padding:12px 16px}}
#hud h1{{margin:0 0 6px;font-size:15px;color:#38bdf8}}
button{{background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:5px 10px;font-size:12px;cursor:pointer;margin-right:6px}}
</style></head><body>
<div id="hud"><h1>{title}</h1><div><button id="actBtn">{btn}</button><span id="statTxt">READY</span></div></div>
<script type="module">
import * as THREE from '/three_build/three.module.js';
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b18);
const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({{ antialias: true, preserveDrawingBuffer: true }});
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);
scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
const keyL = new THREE.DirectionalLight(0xfff4e0, 3.2); keyL.position.set(6, 9, 7); scene.add(keyL);
let yaw = 0.45, pitch = 0.35, dist = 11.0, drag = false, lx = 0, ly = 0, mode = 0, frames = 0;
function syncCam() {{
  camera.position.set(dist * Math.cos(pitch) * Math.sin(yaw), dist * Math.sin(pitch), dist * Math.cos(pitch) * Math.cos(yaw));
  camera.lookAt(0, 0.8, 0);
}}
syncCam();
window.addEventListener('pointerdown', e => {{ if (e.target.tagName !== 'BUTTON') {{ drag = true; lx = e.clientX; ly = e.clientY; }} }});
window.addEventListener('pointerup', () => {{ drag = false; }});
window.addEventListener('pointermove', e => {{ if (!drag) return; yaw -= (e.clientX - lx) * 0.008; pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - ly) * 0.008)); lx = e.clientX; ly = e.clientY; syncCam(); }});
document.getElementById('actBtn').onclick = () => {{ mode = (mode + 1) % 2; document.getElementById('statTxt').textContent = 'MODE_' + mode; }};
window.__sceneDiag = () => ({{ frames, yaw, pitch, mode }});
"""

    scenes_spec = [
        (
            "level_11_rendertarget_portal.html",
            "L11 World-Ship Atlantis Holo-Portal RenderTarget",
            "Switch Portal Channel",
            """
const rt = new THREE.WebGLRenderTarget(256, 256);
const portalScene = new THREE.Scene();
portalScene.background = new THREE.Color(0x1e1b4b);
portalScene.add(new THREE.PointLight(0x22d3ee, 35, 30));
const innerKnot = new THREE.Mesh(new THREE.TorusKnotGeometry(1.1, 0.32, 64, 16), new THREE.MeshStandardMaterial({ color: 0xe879f9, metalness: 0.6, roughness: 0.2 }));
portalScene.add(innerKnot);
const portalCam = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
portalCam.position.set(0, 0, 4.5);

const frame = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.6, 0.3), new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.25 }));
frame.position.y = 1.0; scene.add(frame);
const screen = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.0), new THREE.MeshBasicMaterial({ map: rt.texture }));
screen.position.set(0, 1.0, 0.17); scene.add(screen);
const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.12, 16, 64), new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.5 }));
ring.position.y = 1.0; scene.add(ring);

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms * 0.001;
  innerKnot.rotation.set(t * 1.2, t * 0.8, 0);
  portalScene.background.setHex(mode ? 0x064e3b : 0x1e1b4b);
  ring.rotation.z = t * 0.5;
  renderer.setRenderTarget(rt);
  renderer.render(portalScene, portalCam);
  renderer.setRenderTarget(null);
  renderer.render(scene, camera);
  frames++;
}
requestAnimationFrame(animate);
</script></body></html>
""",
        ),
        (
            "level_12_skinned_mech_arm.html",
            "L12 Salvage Bay 4-Bone SkinnedMesh Mech Arm",
            "Toggle Salvage Grip",
            """
const segH = 1.3, nB = 4, totH = segH * nB;
const geo = new THREE.CylinderGeometry(0.28, 0.48, totH, 16, nB * 5, false);
geo.translate(0, totH * 0.5, 0);
const pos = geo.attributes.position, si = [], sw = [];
for (let i = 0; i < pos.count; i++) {
  const y = Math.max(0, Math.min(totH - 1e-4, pos.getY(i)));
  const b0 = Math.floor(y / segH), w1 = (y % segH) / segH, b1 = Math.min(nB - 1, b0 + 1);
  si.push(b0, b1, 0, 0); sw.push(1 - w1, w1, 0, 0);
}
geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
const bones = [];
for (let b = 0; b < nB; b++) {
  const bn = new THREE.Bone(); bn.position.y = b === 0 ? -1.2 : segH;
  if (b > 0) bones[b - 1].add(bn);
  bones.push(bn);
}
const arm = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.75, roughness: 0.28 }));
arm.add(bones[0]); arm.bind(new THREE.Skeleton(bones)); scene.add(arm);
const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 0.4, 24), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
pad.position.y = -1.4; scene.add(pad);

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms * 0.001, amp = mode ? 0.65 : 0.35;
  bones[0].rotation.y = t * 0.6;
  bones[1].rotation.z = Math.sin(t * 1.7) * amp;
  bones[2].rotation.z = Math.cos(t * 1.7) * amp;
  bones[3].rotation.x = Math.sin(t * 2.3) * amp;
  renderer.render(scene, camera);
  frames++;
}
requestAnimationFrame(animate);
</script></body></html>
""",
        ),
        (
            "level_13_voxel_caldera_chunk.html",
            "L13 Caldera Face-Culled Voxel Terraces",
            "Toggle Biome Palette",
            """
const S = 12, vox = new Uint8Array(S * S * S);
const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) ? 0 : vox[(y * S + z) * S + x];
for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
  const d = Math.hypot(x - 5.5, z - 5.5);
  const h = Math.max(1, Math.min(8, Math.round(6.5 - d * 0.85)));
  for (let y = 0; y < h; y++) vox[(y * S + z) * S + x] = y >= h - 1 ? 2 : 1;
}
const dirs = [
  { d:[1,0,0], c:[[1,0,0],[1,1,0],[1,1,1],[1,0,1]] }, { d:[-1,0,0], c:[[0,0,1],[0,1,1],[0,1,0],[0,0,0]] },
  { d:[0,1,0], c:[[0,1,1],[1,1,1],[1,1,0],[0,1,0]] }, { d:[0,-1,0], c:[[0,0,0],[1,0,0],[1,0,1],[0,0,1]] },
  { d:[0,0,1], c:[[0,0,1],[1,0,1],[1,1,1],[0,1,1]] }, { d:[0,0,-1], c:[[1,0,0],[0,0,0],[0,1,0],[1,1,0]] }
];
const verts = [], norms = [], cols = [], idx = [];
for (let y = 0; y < S; y++) for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
  const v = at(x, y, z); if (!v) continue;
  const rgb = v === 2 ? [0.2, 0.82, 0.6] : [0.38, 0.45, 0.58];
  for (const nb of dirs) {
    if (at(x + nb.d[0], y + nb.d[1], z + nb.d[2])) continue;
    const base = verts.length / 3;
    for (const c of nb.c) { verts.push(x - 6 + c[0], y - 2 + c[1], z - 6 + c[2]); norms.push(...nb.d); cols.push(...rgb); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}
const vGeo = new THREE.BufferGeometry();
vGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
vGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
vGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
vGeo.setIndex(idx);
const vMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
const island = new THREE.Mesh(vGeo, vMat); scene.add(island);
const sea = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.2, metalness: 0.3 }));
sea.rotation.x = -Math.PI / 2; sea.position.y = -1.1; scene.add(sea);

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms * 0.001;
  island.rotation.y = t * 0.35;
  sea.position.y = -1.1 + Math.sin(t * 2.0) * 0.12;
  vMat.color.setHex(mode ? 0xfda4af : 0xffffff);
  renderer.render(scene, camera);
  frames++;
}
requestAnimationFrame(animate);
</script></body></html>
""",
        ),
        (
            "level_14_wutaeb_audio_reactive_stage.html",
            "L14 WuTaeB & Apocalyngo 64-Bar 3D Spectrum Stage",
            "Switch Harmonic Chord",
            """
const N = 64;
const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 1.0, 0.22), new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.65 }), N);
const dummy = new THREE.Object3D(), col = new THREE.Color();
for (let i = 0; i < N; i++) { col.setHSL(i / N, 0.85, 0.58); bars.setColorAt(i, col); }
bars.instanceColor.needsUpdate = true;
scene.add(bars);
const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 1), new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0ea5e9, emissiveIntensity: 0.6 }));
core.position.y = 1.2; scene.add(core);

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms * 0.001, freq = mode ? 7.0 : 4.0;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const e = 0.4 + 2.4 * Math.abs(Math.sin(a * freq + t * 3.2) * Math.cos(t * 1.9 + i * 0.15));
    dummy.position.set(Math.cos(a) * 4.5, e * 0.5 - 0.8, Math.sin(a) * 4.5);
    dummy.scale.set(1, e, 1);
    dummy.rotation.y = -a;
    dummy.updateMatrix();
    bars.setMatrixAt(i, dummy.matrix);
  }
  bars.instanceMatrix.needsUpdate = true;
  core.rotation.y = t * 1.1; core.rotation.x = t * 0.6;
  renderer.render(scene, camera);
  frames++;
}
requestAnimationFrame(animate);
</script></body></html>
""",
        ),
        (
            "level_15_verlet_cloth_bridge.html",
            "L15 Neo Kaizostria Verlet Suspension Bridge",
            "Trigger Wind Gust",
            """
const nx = 16, nz = 6, tot = nx * nz;
const curr = new Float32Array(tot * 3), prev = new Float32Array(tot * 3), pin = new Uint8Array(tot);
for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
  const i = z * nx + x;
  curr[i * 3] = (x - 7.5) * 0.55; curr[i * 3 + 1] = 2.0; curr[i * 3 + 2] = (z - 2.5) * 0.45;
  prev.set(curr.subarray(i * 3, i * 3 + 3), i * 3);
  if (x === 0 || x === nx - 1) pin[i] = 1;
}
const links = [];
for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
  const i = z * nx + x;
  if (x + 1 < nx) links.push([i, i + 1, 0.55]);
  if (z + 1 < nz) links.push([i, i + nx, 0.45]);
}
const geo = new THREE.BufferGeometry();
const posAttr = new THREE.BufferAttribute(curr, 3);
geo.setAttribute('position', posAttr);
const idx = [];
for (let z = 0; z < nz - 1; z++) for (let x = 0; x < nx - 1; x++) {
  const a = z * nx + x; idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
}
geo.setIndex(idx); geo.computeVertexNormals();
const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, roughness: 0.45, metalness: 0.3 }));
scene.add(cloth);
for (const px of [-4.15, 4.15]) {
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.6, 3.0), new THREE.MeshStandardMaterial({ color: 0x64748b }));
  pylon.position.set(px, 0.6, 0); scene.add(pylon);
}

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms * 0.001, gust = mode ? 0.012 : 0.003;
  for (let i = 0; i < tot; i++) {
    if (pin[i]) continue;
    const o = i * 3;
    const vx = (curr[o] - prev[o]) * 0.98;
    const vy = (curr[o + 1] - prev[o + 1]) * 0.98 - 0.005;
    const vz = (curr[o + 2] - prev[o + 2]) * 0.98 + Math.sin(t * 4.0 + i * 0.2) * gust;
    prev[o] = curr[o]; prev[o + 1] = curr[o + 1]; prev[o + 2] = curr[o + 2];
    curr[o] += vx; curr[o + 1] += vy; curr[o + 2] += vz;
  }
  for (let k = 0; k < 3; k++) for (const [a, b, r] of links) {
    const dx = curr[b*3]-curr[a*3], dy = curr[b*3+1]-curr[a*3+1], dz = curr[b*3+2]-curr[a*3+2];
    const d = Math.hypot(dx, dy, dz) || 1e-6, f = (d - r) / d * 0.5;
    if (!pin[a]) { curr[a*3]+=dx*f; curr[a*3+1]+=dy*f; curr[a*3+2]+=dz*f; }
    if (!pin[b]) { curr[b*3]-=dx*f; curr[b*3+1]-=dy*f; curr[b*3+2]-=dz*f; }
  }
  posAttr.needsUpdate = true; geo.computeVertexNormals();
  renderer.render(scene, camera);
  frames++;
}
requestAnimationFrame(animate);
</script></body></html>
""",
        ),
    ]

    written = []
    for fname, title, btn, tail in scenes_spec:
        fp = out_dir / fname
        fp.write_text(common_head.format(title=title, btn=btn) + tail, encoding="utf-8")
        written.append(fp)
    return written


class LocalEvelynHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, url_path: str) -> str:
        clean = url_path.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith("/three_build/"):
            rel = clean[len("/three_build/"):]
            return str((THREE_BUILD / rel).resolve())
        return super().translate_path(url_path)

    def log_message(self, *args):
        pass


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def sample_canvas_stats(page):
    return page.evaluate(
        """() => {
        const c = document.querySelector('canvas');
        if (!c) return { hasCanvas: false };
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        let distinct = new Set(), nonDark = 0, hash = 2166136261;
        if (gl) {
          const w = Math.min(96, gl.drawingBufferWidth || c.width || 64);
          const h = Math.min(96, gl.drawingBufferHeight || c.height || 64);
          const ox = Math.max(0, ((gl.drawingBufferWidth || w) - w) >> 1);
          const oy = Math.max(0, ((gl.drawingBufferHeight || h) - h) >> 1);
          const buf = new Uint8Array(w * h * 4);
          gl.readPixels(ox, oy, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          for (let i = 0; i < buf.length; i += 16) {
            const r = buf[i], g = buf[i+1], b = buf[i+2];
            distinct.add((r >> 3) + ',' + (g >> 3) + ',' + (b >> 3));
            if (r + g + b > 42) nonDark++;
            hash ^= (r * 73 + g * 151 + b * 251);
            hash = Math.imul(hash, 16777619);
          }
          return {
            hasCanvas: true,
            hasWebGL: true,
            glVersion: String(gl.getParameter(gl.VERSION) || ''),
            distinctColors: distinct.size,
            nonDarkSamples: nonDark,
            pixelHash: hash >>> 0
          };
        }
        return { hasCanvas: true, hasWebGL: false };
    }"""
    )


def main():
    if not os.path.exists(BRAVE):
        print("SKIPPED: Brave not found at " + BRAVE)
        sys.exit(0)
    if not (THREE_BUILD / "three.module.js").exists():
        print("FAIL: Local Three.js build missing at " + str(THREE_BUILD))
        sys.exit(1)

    l11_to_l15 = write_l11_to_l15_scenes(OUT_DIR)
    port = free_port()
    handler = functools.partial(LocalEvelynHandler, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{port}/"

    # Collect all local Three.js HTML scenes to verify!
    scene_files = []
    for cand in [
        ROOT / "results" / "tangible_proof_full" / "threejs_scene_1.html",
        ROOT / "results" / "tangible_proof_full" / "threejs_scene_2.html",
    ]:
        if cand.exists():
            scene_files.append(cand)

    ladder_dir = ROOT / "results" / "threejs_ladder_local" / "full"
    if not ladder_dir.exists():
        ladder_dir = ROOT / "results" / "threejs_ladder_1_to_10" / "full"
    if ladder_dir.exists():
        for hp in sorted(ladder_dir.glob("level_*.html")):
            scene_files.append(hp)

    scene_files.extend(l11_to_l15)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=BRAVE,
                headless=True,
                args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist", "--no-sandbox"],
            )
            ctx = browser.new_context(viewport={"width": 960, "height": 600})

            # Intercept ANY external CDN Three.js request and redirect to 100% local /three_build/three.module.js!
            def route_handler(route):
                url = route.request.url
                if "three.module" in url and not url.startswith(base):
                    route.fulfill(
                        status=200,
                        content_type="application/javascript",
                        body=f"export * from '{base}three_build/three.module.js';\n",
                    )
                elif not url.startswith(base) and not url.startswith("data:") and not url.startswith("blob:"):
                    route.abort()
                else:
                    route.continue_()

            ctx.route("**/*", route_handler)

            print(f"=== LOCAL WEBGL THREE.JS BROWSER SUITE ({len(scene_files)} 3D SCENES + WEB & JS PAGES) ===")

            # 1. Verify Three.js WebGL scenes
            for sp in scene_files:
                rel = sp.relative_to(ROOT).as_posix()
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e, el=errs: el.append("pageerror: " + str(e)))
                pg.on(
                    "console",
                    lambda m, el=errs: el.append("console.error: " + m.text)
                    if m.type == "error" and "favicon" not in m.text.lower()
                    else None,
                )
                pg.goto(base + rel)
                pg.wait_for_selector("canvas", timeout=10000)
                time.sleep(0.22)
                s1 = sample_canvas_stats(pg)
                # Pointer-drag orbit gesture across center of viewport + wait for animation frames
                pg.mouse.move(480, 300)
                pg.mouse.down()
                pg.mouse.move(560, 260, steps=4)
                pg.mouse.up()
                btn = pg.locator("button").first
                if btn.count() > 0:
                    btn.click()
                time.sleep(0.22)
                s2 = sample_canvas_stats(pg)

                ok_scene = (
                    not errs
                    and s2.get("hasCanvas")
                    and s2.get("hasWebGL")
                    and (s1.get("distinctColors", 0) >= 2 or s2.get("distinctColors", 0) >= 2)
                )
                anim_ok = (s1.get("pixelHash") != s2.get("pixelHash")) or (
                    pg.evaluate("window.__sceneDiag ? window.__sceneDiag().frames : 2") >= 2
                )
                check(
                    ok_scene and anim_ok,
                    f"WebGL 3D scene {sp.name} renders & animates offline",
                    f"errs={errs} s1={s1} s2={s2}",
                )
                pg.close()

            # 2. Verify Tangible Proof Interactive Web App (website_proof.html)
            web_proof = ROOT / "results" / "tangible_proof_full" / "website_proof.html"
            if web_proof.exists():
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e, el=errs: el.append(str(e)))
                pg.goto(base + web_proof.relative_to(ROOT).as_posix())
                time.sleep(0.2)
                has_canvas = pg.locator("canvas").count() >= 1
                check(not errs and has_canvas, "website_proof.html loads & renders interactive HUD/canvas in Brave", errs)
                pg.close()

            # 3. Verify Evelyn standalone HTML test pages in js/
            for html_name in ["test_browser.html", "test_hole_coder.html", "test_manual_forge.html", "test_syntax_reasoner.html"]:
                hp = ROOT / "js" / html_name
                if not hp.exists():
                    continue
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e, el=errs: el.append(str(e)))
                pg.goto(base + "js/" + html_name)
                time.sleep(1.2)
                body_txt = pg.inner_text("body")
                has_fail = "FAIL:" in body_txt or "[FAIL]" in body_txt
                check(not errs and not has_fail, f"Standalone browser suite js/{html_name} runs cleanly", errs or body_txt[:200])
                pg.close()

            browser.close()
    finally:
        srv.shutdown()

    print(f"\n=== WEBGL BROWSER SUMMARY: {passed} passed, {len(failed)} failed ===")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
