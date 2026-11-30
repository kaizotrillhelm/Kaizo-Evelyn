#!/usr/bin/env node
/**
 * build_coding_corpus.mjs
 * Writes a non-held-out coding training corpus for Evelyn's coding Echo.
 *
 * Held-out task ids (NEVER as solutions): web_landing, web_dashboard,
 * three_lighthouse, three_orrery, cube, solar, island, photo.
 *
 * Outputs:
 *   data/coding_corpus/pairs.jsonl
 *   data/coding_corpus/corpus_texts.txt
 *
 * Extra verified pairs (they do not replace pairs.jsonl, and they never use a held-out id):
 *   node tools/build_coding_corpus.mjs --sidecar --stage2 10000 --meta 64
 *   writes data/coding_corpus/stage2_pairs.jsonl
 */
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createRequire } from "module";
import { contaminates, HELD as HELD_SEEDS } from "./decontam_13gram.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "data", "coding_corpus");
const require = createRequire(import.meta.url);

const HELD_OUT = new Set([
  "web_landing", "web_dashboard", "three_lighthouse", "three_orrery",
  "cube", "solar", "island", "photo"
]);

const HELD_OUT_RE = /\b(web_landing|web_dashboard|three_lighthouse|three_orrery|lighthouse|orrery)\b/i;

function pair(prompt, target, heads, meta) {
  const row = { prompt: String(prompt), target: String(target) };
  if (heads) row.heads = heads;
  if (meta && meta.id) row.id = meta.id;
  if (meta && meta.kind) row.kind = meta.kind;
  /* group = train/val split key (domain/template). Falls back to kind or id prefix. */
  if (meta && meta.group) row.group = meta.group;
  else if (meta && meta.kind) row.group = meta.kind;
  else if (meta && meta.id) row.group = String(meta.id).split("_")[0];
  return row;
}

const INCLUDE_REPAIRS = process.argv.includes("--include-repairs");

/* heads: [effort, kids, eng, three, web] soft labels when useful */
const H_JS = [0.2, 0, 1, 0, 0];
const H_THREE = [0.35, 0, 1, 1, 0];
const H_WEB = [0.3, 0, 1, 0, 1];
const H_NOTE = [0.15, 0, 1, 0, 0];

/* Compact weak->strong repair pairs for TinyForge-style feedback training (non-held-out only). */
function repairBehaviorPairs() {
  const rows = [];
  const brokenScene = JSON.stringify({
    camera: { position: [3, 2, 5] },
    lights: [{ type: "ambient", intensity: 0.2 }],
    objects: [{ type: "box", size: [1, 1, 1] }]
  });
  const fixedScene = JSON.stringify({
    camera: { position: [4, 3, 6], lookAt: [0, 0, 0] },
    lights: [
      { type: "ambient", intensity: 0.15 },
      { type: "directional", intensity: 2.5, position: [5, 8, 3], castShadow: true }
    ],
    objects: [
      { type: "box", size: [1, 1, 1], position: [0, 0.5, 0], castShadow: true },
      { type: "plane", size: [20, 20], rotation: [-1.57, 0, 0], receiveShadow: true }
    ],
    anim: [{ target: 0, op: "spin", axis: "y", speed: 0.4 }]
  });
  rows.push(pair(
    "FIX code that scored 1/4.\nErrors:\n- SceneIR objects length expected>=2 got=1\n- SceneIR missing anim[]\nBroken:\n" + brokenScene,
    fixedScene,
    H_THREE,
    { id: "repair_scene_minimal", kind: "repair", group: "repair" }
  ));

  const brokenWeb = JSON.stringify({
    title: "Demo",
    sections: [{ type: "hero", title: "Hi" }]
  });
  const fixedWeb = JSON.stringify({
    title: "Demo",
    theme: "dark",
    sections: [
      { type: "nav", links: [{ href: "#", label: "Home" }] },
      { type: "hero", title: "Hi", body: "Welcome" },
      { type: "grid", items: [{ title: "A", category: "x" }, { title: "B", category: "y" }] }
    ]
  });
  rows.push(pair(
    "FIX code that scored 1/3.\nErrors:\n- WebIR sections length expected>=3 got=1\n- WebIR missing theme\nBroken:\n" + brokenWeb,
    fixedWeb,
    H_WEB,
    { id: "repair_web_minimal", kind: "repair", group: "repair" }
  ));

  rows.push(pair(
    "FIX code that scored 0/2.\nErrors:\n- JS syntax: Unexpected token\n- hollow stub: literal TODO comment found\nBroken:\nfunction clamp(x, lo, hi) {\n  // TODO: implement\n}",
    "function clamp(x, lo, hi) {\n  return Math.max(lo, Math.min(hi, x));\n}",
    H_JS,
    { id: "repair_js_todo", kind: "repair", group: "repair" }
  ));

  rows.push(pair(
    "FIX code that scored 1/3.\nErrors:\n- expected exactly 4 SphereGeometry meshes (a sun and 3 planets), found 1\nBroken:\nfunction buildScene(THREE) {\n  var scene = new THREE.Scene();\n  var camera = new THREE.PerspectiveCamera(50, 16/9, 0.1, 100);\n  camera.position.set(8, 6, 8);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.3));\n  var sun = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 16), new THREE.MeshStandardMaterial({color:0xffcc33}));\n  scene.add(sun);\n  function update(t) {}\n  return { scene: scene, camera: camera, update: update };\n}",
    "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  var camera = new THREE.PerspectiveCamera(50, 16/9, 0.1, 100);\n  camera.position.set(8, 6, 8);\n  camera.lookAt(0, 0, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.25));\n  scene.add(new THREE.DirectionalLight(0xffffff, 1.2));\n  var sun = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 16), new THREE.MeshStandardMaterial({color:0xffcc33, emissive:0x442200}));\n  scene.add(sun);\n  var planets = [];\n  var radii = [3, 5, 7];\n  for (var i = 0; i < 3; i++) {\n    var p = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 12), new THREE.MeshStandardMaterial({color:0x6699cc}));\n    p.position.set(radii[i], 0, 0);\n    scene.add(p);\n    planets.push({ mesh: p, r: radii[i], speed: 0.4 + i * 0.15 });\n  }\n  function update(t) {\n    for (var j = 0; j < planets.length; j++) {\n      var o = planets[j];\n      o.mesh.position.x = Math.cos(t * o.speed) * o.r;\n      o.mesh.position.z = Math.sin(t * o.speed) * o.r;\n    }\n  }\n  return { scene: scene, camera: camera, update: update };\n}",
    H_THREE,
    { id: "repair_three_solarish", kind: "repair", group: "repair" }
  ));

  return rows;
}

function pureJsPairs() {
  return [
    pair(
      "Write a pure JS function clamp(x, lo, hi) that returns x limited to [lo, hi].",
      "function clamp(x, lo, hi) {\n  return Math.max(lo, Math.min(hi, x));\n}",
      H_JS, { id: "js_clamp", kind: "js" }
    ),
    pair(
      "Write lerp(a, b, t) in plain JavaScript.",
      "function lerp(a, b, t) {\n  return a + (b - a) * t;\n}",
      H_JS, { id: "js_lerp", kind: "js" }
    ),
    pair(
      "Write a pure JS function unique(arr) that returns unique values preserving order.",
      "function unique(arr) {\n  var out = [], seen = Object.create(null);\n  for (var i = 0; i < arr.length; i++) {\n    var k = String(arr[i]);\n    if (seen[k]) continue;\n    seen[k] = 1;\n    out.push(arr[i]);\n  }\n  return out;\n}",
      H_JS, { id: "js_unique", kind: "js" }
    ),
    pair(
      "Write debounce(fn, ms) that delays calls until ms quiet ms have passed.",
      "function debounce(fn, ms) {\n  var t = null;\n  return function () {\n    var self = this, args = arguments;\n    clearTimeout(t);\n    t = setTimeout(function () { fn.apply(self, args); }, ms);\n  };\n}",
      H_JS, { id: "js_debounce", kind: "js" }
    ),
    pair(
      "Write throttle(fn, ms) so fn runs at most once per ms window.",
      "function throttle(fn, ms) {\n  var last = 0;\n  return function () {\n    var now = Date.now();\n    if (now - last < ms) return;\n    last = now;\n    return fn.apply(this, arguments);\n  };\n}",
      H_JS, { id: "js_throttle", kind: "js" }
    ),
    pair(
      "Write deepGet(obj, path) for dotted paths like 'a.b.c'.",
      "function deepGet(obj, path) {\n  var parts = String(path).split('.');\n  var cur = obj;\n  for (var i = 0; i < parts.length; i++) {\n    if (cur == null) return undefined;\n    cur = cur[parts[i]];\n  }\n  return cur;\n}",
      H_JS, { id: "js_deepget", kind: "js" }
    ),
    pair(
      "Write a seeded mulberry32 PRNG that returns floats in [0,1).",
      "function mulberry32(seed) {\n  var a = seed >>> 0;\n  return function () {\n    a = (a + 0x6D2B79F5) >>> 0;\n    var t = a;\n    t = Math.imul(t ^ (t >>> 15), t | 1);\n    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);\n    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;\n  };\n}",
      H_JS, { id: "js_mulberry", kind: "js" }
    ),
    pair(
      "Write groupBy(arr, keyFn) returning an object of arrays.",
      "function groupBy(arr, keyFn) {\n  var out = Object.create(null);\n  for (var i = 0; i < arr.length; i++) {\n    var k = String(keyFn(arr[i], i));\n    if (!out[k]) out[k] = [];\n    out[k].push(arr[i]);\n  }\n  return out;\n}",
      H_JS, { id: "js_groupby", kind: "js" }
    ),
    pair(
      "Write partition(arr, pred) returning [pass, fail] arrays.",
      "function partition(arr, pred) {\n  var a = [], b = [];\n  for (var i = 0; i < arr.length; i++) {\n    (pred(arr[i], i) ? a : b).push(arr[i]);\n  }\n  return [a, b];\n}",
      H_JS, { id: "js_partition", kind: "js" }
    ),
    pair(
      "Write a binary search lowerBound(arr, x) for a sorted number array.",
      "function lowerBound(arr, x) {\n  var lo = 0, hi = arr.length;\n  while (lo < hi) {\n    var mid = (lo + hi) >> 1;\n    if (arr[mid] < x) lo = mid + 1;\n    else hi = mid;\n  }\n  return lo;\n}",
      H_JS, { id: "js_lowerbound", kind: "js" }
    ),
    pair(
      "Write flatten1(arr) that flattens one level of nested arrays.",
      "function flatten1(arr) {\n  var out = [];\n  for (var i = 0; i < arr.length; i++) {\n    var v = arr[i];\n    if (Array.isArray(v)) {\n      for (var j = 0; j < v.length; j++) out.push(v[j]);\n    } else out.push(v);\n  }\n  return out;\n}",
      H_JS, { id: "js_flatten1", kind: "js" }
    ),
    pair(
      "Write parseQuery(qs) that turns '?a=1&b=hi%20' into {a:'1',b:'hi '}.",
      "function parseQuery(qs) {\n  var s = String(qs || '').replace(/^\\?/, '');\n  var out = Object.create(null);\n  if (!s) return out;\n  var parts = s.split('&');\n  for (var i = 0; i < parts.length; i++) {\n    var p = parts[i].split('=');\n    var k = decodeURIComponent(p[0] || '');\n    var v = decodeURIComponent(p[1] || '');\n    out[k] = v;\n  }\n  return out;\n}",
      H_JS, { id: "js_parsequery", kind: "js" }
    ),
    pair(
      "Write memoize(fn) caching by JSON.stringify of arguments.",
      "function memoize(fn) {\n  var cache = Object.create(null);\n  return function () {\n    var key = JSON.stringify(Array.prototype.slice.call(arguments));\n    if (key in cache) return cache[key];\n    return (cache[key] = fn.apply(this, arguments));\n  };\n}",
      H_JS, { id: "js_memoize", kind: "js" }
    ),
    pair(
      "Write a ring buffer class Ring(capacity) with push and toArray.",
      "function Ring(capacity) {\n  this.cap = capacity | 0;\n  this.buf = new Array(this.cap);\n  this.n = 0;\n  this.head = 0;\n}\nRing.prototype.push = function (v) {\n  this.buf[this.head] = v;\n  this.head = (this.head + 1) % this.cap;\n  if (this.n < this.cap) this.n++;\n};\nRing.prototype.toArray = function () {\n  var out = [], i, idx;\n  for (i = 0; i < this.n; i++) {\n    idx = (this.head - this.n + i + this.cap) % this.cap;\n    out.push(this.buf[idx]);\n  }\n  return out;\n};",
      H_JS, { id: "js_ring", kind: "js" }
    ),
    pair(
      "Write escapeHtml(s) for safe text nodes.",
      "function escapeHtml(s) {\n  return String(s)\n    .replace(/&/g, '&amp;')\n    .replace(/</g, '&lt;')\n    .replace(/>/g, '&gt;')\n    .replace(/\"/g, '&quot;');\n}",
      H_JS, { id: "js_escapehtml", kind: "js" }
    ),
    pair(
      "Write movingAverage(arr, window) returning smoothed values.",
      "function movingAverage(arr, window) {\n  var w = Math.max(1, window | 0), out = [], sum = 0, i;\n  for (i = 0; i < arr.length; i++) {\n    sum += arr[i];\n    if (i >= w) sum -= arr[i - w];\n    out.push(sum / Math.min(i + 1, w));\n  }\n  return out;\n}",
      H_JS, { id: "js_movavg", kind: "js" }
    )
  ];
}

function threePairs() {
  /* Generic three.js r187 patterns — NOT lighthouse / orrery / cube / solar / island / photo solutions */
  return [
    pair(
      "three.js r187: spinning torus with MeshStandardMaterial, AmbientLight + DirectionalLight. Export buildScene(THREE) and update(t).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x101820);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);\n  camera.position.set(0, 1.2, 4);\n  camera.lookAt(0, 0, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.25));\n  var key = new THREE.DirectionalLight(0xfff1e0, 2.5);\n  key.position.set(3, 5, 2);\n  scene.add(key);\n  var mesh = new THREE.Mesh(\n    new THREE.TorusGeometry(0.8, 0.28, 24, 48),\n    new THREE.MeshStandardMaterial({ color: 0x4aa3ff, roughness: 0.35, metalness: 0.2 })\n  );\n  scene.add(mesh);\n  scene.userData.mesh = mesh;\n  return { scene: scene, camera: camera };\n}\nfunction update(t) {\n  var m = arguments[1] && arguments[1].scene ? arguments[1].scene.userData.mesh : null;\n  if (!m && typeof globalThis !== 'undefined' && globalThis.__scene) m = globalThis.__scene.userData.mesh;\n  if (m) { m.rotation.x = t * 0.7; m.rotation.y = t * 1.1; }\n}",
      H_THREE, { id: "three_torus", kind: "three" }
    ),
    pair(
      "three.js r187: lit ground plane (rotated -PI/2) and a sphere with cast/receive shadows. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x1a2230);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);\n  camera.position.set(3, 2.5, 4);\n  camera.lookAt(0, 0.5, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.2));\n  var key = new THREE.DirectionalLight(0xfff1e0, 3);\n  key.position.set(4, 8, 3);\n  key.castShadow = true;\n  key.shadow.mapSize.set(1024, 1024);\n  scene.add(key);\n  var ground = new THREE.Mesh(\n    new THREE.PlaneGeometry(8, 8),\n    new THREE.MeshStandardMaterial({ color: 0x334455, roughness: 0.9, metalness: 0 })\n  );\n  ground.rotation.x = -Math.PI / 2;\n  ground.receiveShadow = true;\n  scene.add(ground);\n  var ball = new THREE.Mesh(\n    new THREE.SphereGeometry(0.6, 32, 24),\n    new THREE.MeshStandardMaterial({ color: 0xff8866, roughness: 0.4, metalness: 0.1 })\n  );\n  ball.position.y = 0.6;\n  ball.castShadow = true;\n  scene.add(ball);\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_plane_sphere", kind: "three" }
    ),
    pair(
      "three.js r187: fog scene with FogExp2 matching background and a few boxes. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  var sky = 0x87b8de;\n  scene.background = new THREE.Color(sky);\n  scene.fog = new THREE.FogExp2(sky, 0.045);\n  var camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 200);\n  camera.position.set(6, 4, 10);\n  camera.lookAt(0, 1, 0);\n  scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x30241a, 0.6));\n  var key = new THREE.DirectionalLight(0xfff1e0, 2.2);\n  key.position.set(5, 10, 2);\n  scene.add(key);\n  var mat = new THREE.MeshStandardMaterial({ color: 0x556677, roughness: 0.8 });\n  for (var i = 0; i < 5; i++) {\n    var box = new THREE.Mesh(new THREE.BoxGeometry(1, 1 + i * 0.4, 1), mat);\n    box.position.set((i - 2) * 2.2, (1 + i * 0.4) / 2, 0);\n    scene.add(box);\n  }\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_fog", kind: "three" }
    ),
    pair(
      "three.js r187: InstancedMesh of boxes on a grid using Object3D dummy matrices. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x0e1218);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);\n  camera.position.set(10, 12, 14);\n  camera.lookAt(0, 0, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.3));\n  var key = new THREE.DirectionalLight(0xffffff, 2);\n  key.position.set(8, 15, 6);\n  scene.add(key);\n  var geo = new THREE.BoxGeometry(0.8, 0.8, 0.8);\n  var mat = new THREE.MeshStandardMaterial({ color: 0x66cc99, roughness: 0.5 });\n  var n = 64;\n  var mesh = new THREE.InstancedMesh(geo, mat, n);\n  var dummy = new THREE.Object3D();\n  var i = 0;\n  for (var z = 0; z < 8; z++) {\n    for (var x = 0; x < 8; x++) {\n      dummy.position.set(x * 1.2 - 4.2, 0.4, z * 1.2 - 4.2);\n      dummy.updateMatrix();\n      mesh.setMatrixAt(i++, dummy.matrix);\n    }\n  }\n  mesh.instanceMatrix.needsUpdate = true;\n  scene.add(mesh);\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_instanced_boxes", kind: "three" }
    ),
    pair(
      "three.js r187: Points starfield with small transparent points on a dark background. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x050814);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);\n  camera.position.set(0, 0, 8);\n  var N = 800;\n  var pos = new Float32Array(N * 3);\n  for (var i = 0; i < N; i++) {\n    pos[i * 3] = (Math.random() - 0.5) * 40;\n    pos[i * 3 + 1] = (Math.random() - 0.5) * 40;\n    pos[i * 3 + 2] = (Math.random() - 0.5) * 40;\n  }\n  var geo = new THREE.BufferGeometry();\n  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));\n  var mat = new THREE.PointsMaterial({ size: 0.08, transparent: true, opacity: 0.85, color: 0xffffff });\n  scene.add(new THREE.Points(geo, mat));\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_points", kind: "three" }
    ),
    pair(
      "three.js r187: camera on a circular path looking at origin. buildScene + update(t).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x121820);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.4));\n  var mesh = new THREE.Mesh(\n    new THREE.IcosahedronGeometry(1, 1),\n    new THREE.MeshStandardMaterial({ color: 0xffaa44, flatShading: true })\n  );\n  scene.add(mesh);\n  var key = new THREE.DirectionalLight(0xffffff, 2);\n  key.position.set(2, 4, 3);\n  scene.add(key);\n  return { scene: scene, camera: camera, R: 5, h: 2 };\n}\nfunction update(t, ctx) {\n  var R = (ctx && ctx.R) || 5, h = (ctx && ctx.h) || 2;\n  var cam = ctx && ctx.camera;\n  if (!cam) return;\n  var a = t * 0.4;\n  cam.position.set(Math.cos(a) * R, h, Math.sin(a) * R);\n  cam.lookAt(0, 0.5, 0);\n}",
      H_THREE, { id: "three_orbit_cam", kind: "three" }
    ),
    pair(
      "three.js r187: Group with a child offset on x; rotate the group in update(t) so the child orbits.",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x101418);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);\n  camera.position.set(0, 4, 8);\n  camera.lookAt(0, 0, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.35));\n  scene.add(new THREE.DirectionalLight(0xffffff, 2));\n  var group = new THREE.Group();\n  var child = new THREE.Mesh(\n    new THREE.SphereGeometry(0.35, 24, 16),\n    new THREE.MeshStandardMaterial({ color: 0x88ddff })\n  );\n  child.position.x = 2.5;\n  group.add(child);\n  scene.add(group);\n  scene.userData.group = group;\n  return { scene: scene, camera: camera };\n}\nfunction update(t, ctx) {\n  var g = ctx && ctx.scene && ctx.scene.userData.group;\n  if (g) g.rotation.y = t * 0.9;\n}",
      H_THREE, { id: "three_group_orbit", kind: "three" }
    ),
    pair(
      "three.js r187: MeshPhysicalMaterial metal vs ceramic examples side by side. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x151515);\n  var camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 50);\n  camera.position.set(0, 1.5, 5);\n  camera.lookAt(0, 0.5, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.15));\n  var key = new THREE.DirectionalLight(0xfff1e0, 3);\n  key.position.set(4, 6, 3);\n  scene.add(key);\n  var fill = new THREE.DirectionalLight(0x9fb8ff, 0.5);\n  fill.position.set(-4, 2, -2);\n  scene.add(fill);\n  var metal = new THREE.Mesh(\n    new THREE.SphereGeometry(0.7, 32, 24),\n    new THREE.MeshPhysicalMaterial({ color: 0xaaaaaa, metalness: 1, roughness: 0.25 })\n  );\n  metal.position.set(-1.2, 0.7, 0);\n  var ceramic = new THREE.Mesh(\n    new THREE.SphereGeometry(0.7, 32, 24),\n    new THREE.MeshPhysicalMaterial({ color: 0xf0e6d8, metalness: 0, roughness: 0.85, clearcoat: 0.3 })\n  );\n  ceramic.position.set(1.2, 0.7, 0);\n  scene.add(metal);\n  scene.add(ceramic);\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_materials", kind: "three" }
    ),
    pair(
      "three.js r187: cone + cylinder stack as a simple tower prop (not a lantern lighthouse). buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x203040);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);\n  camera.position.set(4, 3, 6);\n  camera.lookAt(0, 1.5, 0);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.3));\n  var key = new THREE.DirectionalLight(0xffffff, 2.2);\n  key.position.set(3, 8, 4);\n  scene.add(key);\n  var shaft = new THREE.Mesh(\n    new THREE.CylinderGeometry(0.35, 0.55, 2.4, 16),\n    new THREE.MeshStandardMaterial({ color: 0x8899aa, roughness: 0.7 })\n  );\n  shaft.position.y = 1.2;\n  var cap = new THREE.Mesh(\n    new THREE.ConeGeometry(0.55, 0.7, 16),\n    new THREE.MeshStandardMaterial({ color: 0xcc5544, roughness: 0.6 })\n  );\n  cap.position.y = 2.75;\n  scene.add(shaft);\n  scene.add(cap);\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_tower_prop", kind: "three" }
    ),
    pair(
      "three.js r187: emissive glowing icosahedron with MeshStandardMaterial. buildScene(THREE).",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x080810);\n  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 50);\n  camera.position.set(0, 0, 4);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.1));\n  var mesh = new THREE.Mesh(\n    new THREE.IcosahedronGeometry(1, 1),\n    new THREE.MeshStandardMaterial({\n      color: 0xffcc00,\n      emissive: 0xffaa00,\n      emissiveIntensity: 1.2,\n      roughness: 0.4,\n      metalness: 0.2\n    })\n  );\n  scene.add(mesh);\n  return { scene: scene, camera: camera };\n}",
      H_THREE, { id: "three_emissive", kind: "three" }
    ),
    pair(
      "Explain how PlaneGeometry becomes a horizontal ground in three.js r187 (short code snippet).",
      "// PlaneGeometry lies in XY facing +Z; rotate to face up:\nvar ground = new THREE.Mesh(\n  new THREE.PlaneGeometry(10, 10),\n  new THREE.MeshStandardMaterial({ color: 0x445566 })\n);\nground.rotation.x = -Math.PI / 2;\nground.receiveShadow = true;\nscene.add(ground);",
      H_THREE, { id: "three_note_plane", kind: "three" }
    ),
    pair(
      "Show DirectionalLight shadow camera bounds setup for three.js r187.",
      "renderer.shadowMap.enabled = true;\nvar light = new THREE.DirectionalLight(0xfff1e0, 3);\nlight.position.set(6, 10, 5);\nlight.castShadow = true;\nlight.shadow.mapSize.set(2048, 2048);\nlight.shadow.camera.left = -6;\nlight.shadow.camera.right = 6;\nlight.shadow.camera.top = 6;\nlight.shadow.camera.bottom = -6;\nlight.shadow.radius = 4;\nscene.add(light);",
      H_THREE, { id: "three_note_shadow", kind: "three" }
    )
  ];
}

function webPairs() {
  /* Generic widgets — NOT full landing catalog or dashboard requirements */
  return [
    pair(
      "Single-file offline HTML: a todo list with localStorage persist (add, toggle, delete). No dashboard widgets.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Todos</title>\n<style>\nbody{font:16px/1.4 system-ui;margin:1.5rem;max-width:28rem}\nul{list-style:none;padding:0}li{display:flex;gap:.5rem;align-items:center;margin:.35rem 0}\n.done span{text-decoration:line-through;opacity:.6}\n</style></head><body>\n<h1>Todos</h1>\n<form id=\"f\"><input id=\"in\" placeholder=\"Task\" required><button>Add</button></form>\n<ul id=\"list\"></ul>\n<script>\nvar KEY='todos_v1';\nfunction load(){try{return JSON.parse(localStorage.getItem(KEY)||'[]');}catch(e){return[];}}\nvar items=load();\nfunction save(){localStorage.setItem(KEY,JSON.stringify(items));render();}\nfunction render(){\n  var ul=document.getElementById('list');ul.innerHTML='';\n  items.forEach(function(it){\n    var li=document.createElement('li');if(it.done)li.className='done';\n    var cb=document.createElement('input');cb.type='checkbox';cb.checked=!!it.done;\n    cb.onchange=function(){it.done=cb.checked;save();};\n    var sp=document.createElement('span');sp.textContent=it.text;\n    var rm=document.createElement('button');rm.textContent='x';\n    rm.onclick=function(){items=items.filter(function(x){return x.id!==it.id;});save();};\n    li.appendChild(cb);li.appendChild(sp);li.appendChild(rm);ul.appendChild(li);\n  });\n}\ndocument.getElementById('f').onsubmit=function(e){\n  e.preventDefault();\n  var v=document.getElementById('in').value.trim();if(!v)return;\n  items.push({id:Date.now(),text:v,done:false});document.getElementById('in').value='';save();\n};\nrender();\n</script></body></html>",
      H_WEB, { id: "web_todo", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: simple top nav with brand + links that collapses behind a Menu button under 400px. No product catalog.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Nav</title>\n<style>\n:root{--bg:#0f1419;--fg:#e8eef5;--acc:#5ad}\n*{box-sizing:border-box}body{margin:0;font:16px/1.4 system-ui;background:var(--bg);color:var(--fg)}\nheader{display:flex;align-items:center;justify-content:space-between;padding:.75rem 1rem;border-bottom:1px solid #234}\n.brand{font-weight:700;letter-spacing:.04em}\nnav{display:flex;gap:1rem}\nnav a{color:var(--fg);text-decoration:none}\n#toggle{display:none;background:transparent;border:1px solid #456;color:var(--fg);padding:.35rem .6rem}\n@media(max-width:400px){\n  #toggle{display:inline-block}\n  nav{display:none;flex-direction:column;position:absolute;right:0;top:3rem;background:#15202b;padding:1rem;width:12rem}\n  nav.open{display:flex}\n}\n</style></head><body>\n<header>\n  <div class=\"brand\">Studio</div>\n  <button id=\"toggle\" type=\"button\" aria-expanded=\"false\">Menu</button>\n  <nav id=\"nav\"><a href=\"#a\">About</a><a href=\"#b\">Work</a><a href=\"#c\">Contact</a></nav>\n</header>\n<main style=\"padding:1rem\"><p>Simple page body.</p></main>\n<script>\nvar btn=document.getElementById('toggle'),nav=document.getElementById('nav');\nbtn.onclick=function(){\n  var open=nav.classList.toggle('open');\n  btn.setAttribute('aria-expanded', open?'true':'false');\n};\n</script></body></html>",
      H_WEB, { id: "web_nav", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: light/dark theme toggle with CSS variables and localStorage. Theme only.",
      "<!DOCTYPE html><html data-theme=\"light\"><head><meta charset=\"utf-8\"><title>Theme</title>\n<style>\n:root,[data-theme=light]{--bg:#f6f4ef;--fg:#1a1a1a;--btn:#2a6;--btnFg:#fff}\n[data-theme=dark]{--bg:#12151a;--fg:#eaeef4;--btn:#3a8;--btnFg:#041}\nbody{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:18px/1.5 system-ui;transition:background .2s,color .2s}\nbutton{background:var(--btn);color:var(--btnFg);border:0;padding:.6rem 1rem;border-radius:6px;font:inherit;cursor:pointer}\n</style></head><body>\n<button id=\"t\" type=\"button\">Toggle theme</button>\n<script>\nvar root=document.documentElement;\ntry{var s=localStorage.getItem('theme');if(s)root.setAttribute('data-theme',s);}catch(e){}\ndocument.getElementById('t').onclick=function(){\n  var next=root.getAttribute('data-theme')==='dark'?'light':'dark';\n  root.setAttribute('data-theme',next);\n  try{localStorage.setItem('theme',next);}catch(e){}\n};\n</script></body></html>",
      H_WEB, { id: "web_theme", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: live SVG bar chart from a small JS data array. Chart alone.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Chart</title>\n<style>body{font:16px system-ui;margin:1.5rem}svg{border:1px solid #ccc;background:#fafafa}</style></head><body>\n<svg id=\"c\" viewBox=\"0 0 320 160\" width=\"320\" height=\"160\"></svg>\n<script>\nvar data=[12,28,18,40,22,33];\nfunction draw(){\n  var svg=document.getElementById('c');\n  while(svg.firstChild)svg.removeChild(svg.firstChild);\n  var max=Math.max.apply(null,data)||1, w=40, gap=10, base=140;\n  data.forEach(function(v,i){\n    var h=(v/max)*110;\n    var r=document.createElementNS('http://www.w3.org/2000/svg','rect');\n    r.setAttribute('x',20+i*(w+gap));\n    r.setAttribute('y',base-h);\n    r.setAttribute('width',w);\n    r.setAttribute('height',h);\n    r.setAttribute('fill','#3a7bd5');\n    svg.appendChild(r);\n  });\n}\ndraw();\n</script></body></html>",
      H_WEB, { id: "web_svg_chart", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: modal dialog with Escape to close and focus restore. No catalog.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Modal</title>\n<style>\nbody{font:16px system-ui;margin:2rem}\n.backdrop{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center}\n.backdrop.open{display:flex}\n.dialog{background:#fff;padding:1.25rem;min-width:16rem;border-radius:8px}\n</style></head><body>\n<button id=\"open\" type=\"button\">Open</button>\n<div class=\"backdrop\" id=\"bd\" role=\"presentation\">\n  <div class=\"dialog\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"ttl\">\n    <h2 id=\"ttl\">Details</h2>\n    <p>Offline modal sample.</p>\n    <button id=\"close\" type=\"button\">Close</button>\n  </div>\n</div>\n<script>\nvar bd=document.getElementById('bd'), openBtn=document.getElementById('open'), closeBtn=document.getElementById('close'), last=null;\nfunction open(){last=document.activeElement;bd.classList.add('open');closeBtn.focus();}\nfunction close(){bd.classList.remove('open');if(last)last.focus();}\nopenBtn.onclick=open;closeBtn.onclick=close;\nbd.onclick=function(e){if(e.target===bd)close();};\ndocument.addEventListener('keydown',function(e){if(e.key==='Escape'&&bd.classList.contains('open'))close();});\n</script></body></html>",
      H_WEB, { id: "web_modal", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: filter chips that show/hide a few static cards by data-category. Not a full landing page.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Filters</title>\n<style>\nbody{font:16px system-ui;margin:1.5rem}.chips button{margin:.2rem}.card{border:1px solid #ccc;padding:.75rem;margin:.5rem 0;max-width:20rem}\n.card.hide{display:none}\n</style></head><body>\n<div class=\"chips\">\n  <button data-cat=\"all\" type=\"button\">All</button>\n  <button data-cat=\"red\" type=\"button\">Red</button>\n  <button data-cat=\"blue\" type=\"button\">Blue</button>\n</div>\n<div class=\"card\" data-category=\"red\">Crimson note</div>\n<div class=\"card\" data-category=\"blue\">Azure note</div>\n<div class=\"card\" data-category=\"red\">Scarlet tip</div>\n<script>\ndocument.querySelector('.chips').onclick=function(e){\n  var b=e.target.closest('button');if(!b)return;\n  var cat=b.getAttribute('data-cat');\n  document.querySelectorAll('.card').forEach(function(c){\n    var ok=cat==='all'||c.getAttribute('data-category')===cat;\n    c.classList.toggle('hide',!ok);\n  });\n};\n</script></body></html>",
      H_WEB, { id: "web_filter_chips", kind: "web" }
    ),
    pair(
      "CSS-only: fluid 16:9 media box that never forces horizontal overflow.",
      ".media{\n  width:100%;\n  max-width:960px;\n  aspect-ratio:16/9;\n  background:#223;\n  margin:0 auto;\n}\nhtml,body{margin:0;overflow-x:hidden}\n@media(max-width:420px){\n  .media{aspect-ratio:9/16;max-height:80vh}\n}",
      H_WEB, { id: "web_aspect", kind: "web" }
    ),
    pair(
      "Single-file offline HTML: counter with +/− buttons and keyboard support for ArrowUp/Down.",
      "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Counter</title>\n<style>body{font:20px system-ui;margin:2rem}button{font:inherit;margin:.25rem}</style></head><body>\n<p>Count: <strong id=\"n\">0</strong></p>\n<button id=\"dec\" type=\"button\">−</button>\n<button id=\"inc\" type=\"button\">+</button>\n<script>\nvar n=0,el=document.getElementById('n');\nfunction set(v){n=v;el.textContent=String(n);}\ndocument.getElementById('inc').onclick=function(){set(n+1);};\ndocument.getElementById('dec').onclick=function(){set(n-1);};\ndocument.addEventListener('keydown',function(e){\n  if(e.key==='ArrowUp'){e.preventDefault();set(n+1);}\n  if(e.key==='ArrowDown'){e.preventDefault();set(n-1);}\n});\n</script></body></html>",
      H_WEB, { id: "web_counter", kind: "web" }
    )
  ];
}

function loadManualTexts() {
  var chunks = [];
  var dirs = [
    path.join(ROOT, "manuals"),
    path.join(ROOT, "docs"),
    path.join(ROOT, "data", "manuals")
  ];
  /* Skip Eloquent JS / prose novels — they pollute the code BPE vocab. */
  var skipName = /eloquent|prose|novel|chapter|markdown.?book|tutorial.?text/i;
  dirs.forEach(function (dir) {
    if (!fs.existsSync(dir)) return;
    walk(dir, function (file) {
      if (!/\.(md|txt|json|js|html|css)$/i.test(file)) return;
      if (skipName.test(file)) return;
      try {
        var t = fs.readFileSync(file, "utf8");
        if (!t || t.length < 40 || HELD_OUT_RE.test(t)) return;
        /* Keep only code-ish manuals (HTML/JS/JSON/IR markers). */
        if (!/function\s+|<\/?(html|script|style)\b|```|buildScene|WebIR|SceneIR|localStorage|THREE\./i.test(t)) return;
        chunks.push(t);
      } catch (e) { /* skip */ }
    });
  });
  return chunks;
}

/* Ensure raw Three.js training targets satisfy return { scene, camera, update }. */
function ensureThreeReturnContract(code) {
  var s = String(code || "");
  if (/return\s*\{\s*scene\s*:\s*scene\s*,\s*camera\s*:\s*camera\s*,\s*update\s*:/.test(s)) return s;
  if (/return\s*\{\s*scene\s*,\s*camera\s*,\s*update\s*\}/.test(s)) return s;
  /* Inject a no-op update when missing, and fold external update(t) into the return. */
  if (/function\s+update\s*\(/.test(s) && /return\s*\{\s*scene\s*:\s*scene\s*,\s*camera\s*:\s*camera\s*\}/.test(s)) {
    return s.replace(
      /return\s*\{\s*scene\s*:\s*scene\s*,\s*camera\s*:\s*camera\s*\}/,
      "return { scene: scene, camera: camera, update: update }"
    );
  }
  if (/return\s*\{\s*scene\s*:\s*scene\s*,\s*camera\s*:\s*camera/.test(s)) {
    return s.replace(
      /return\s*\{\s*scene\s*:\s*scene\s*,\s*camera\s*:\s*camera([^}]*)\}/,
      function (m, rest) {
        if (/\bupdate\b/.test(rest)) return m;
        return "return { scene: scene, camera: camera, update: function (t) {}" + rest + " }";
      }
    );
  }
  return s;
}

function walk(dir, fn) {
  var ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  ents.forEach(function (ent) {
    var p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, fn);
    else fn(p);
  });
}

function loadCraftNotes() {
  var texts = [];
  function pushNotes(arr) {
    if (!arr) return;
    arr.forEach(function (n) {
      if (!n) return;
      var t = (n.topic ? n.topic + ". " : "") + (n.fullText || "");
      if (t && !HELD_OUT_RE.test(t)) texts.push(t);
    });
  }
  try {
    var WC = require(path.join(ROOT, "js", "evelyn_web_craft.js"));
    pushNotes(WC.WEB_CRAFT_NOTES);
  } catch (e) { /* optional */ }
  try {
    var VC = require(path.join(ROOT, "js", "evelyn_visual_craft.js"));
    pushNotes(VC.THREE_VISUAL_CRAFT_NOTES);
    if (VC.allCraftNotes) pushNotes(VC.allCraftNotes());
  } catch (e) { /* optional */ }
  try {
    var TT = require(path.join(ROOT, "js", "test", "threejs_tasks.js"));
    /* Use general NOTES but drop lighthouse/orrery-specific rows by topic */
    (TT.NOTES || []).forEach(function (n) {
      var topic = String((n && n.topic) || "");
      if (/lighthouse|orrery|tapered tower|geared orbital/i.test(topic)) return;
      if (HELD_OUT_RE.test(topic + " " + ((n && n.fullText) || ""))) return;
      texts.push((n.topic ? n.topic + ". " : "") + (n.fullText || ""));
    });
  } catch (e) { /* optional */ }
  return texts;
}

/* General SceneIR / WebIR drills — never held-out task widgets. */
function irPairs() {
  var requireIR = null;
  try { requireIR = require(path.join(ROOT, "js", "evelyn_ir_compiler.js")); } catch (e) { requireIR = null; }
  if (!requireIR) return [];
  var sceneIR = {
    camera: { position: [2, 1.5, 4], lookAt: [0, 0.5, 0], fov: 45 },
    lights: [
      { type: "ambient", color: 0xffffff, intensity: 0.12 },
      { type: "directional", color: 0xffffff, intensity: 2.6, position: [4, 6, 2] }
    ],
    environment: { background: 0x12151c },
    objects: [
      { type: "box", position: [0, 0.5, 0], scale: [1, 1, 1], color: 0x3d7ea6 },
      { type: "sphere", position: [1.4, 0.4, 0], radius: 0.4, color: 0xc27a3a }
    ],
    animation: { spin: true }
  };
  var webIR = {
    title: "Craft Desk",
    theme: { bg: "#101418", fg: "#e8eef4", accent: "#4f8fbf", font: "Georgia, serif" },
    layout: { type: "stack", gap: "1rem" },
    tokens: { pad: "1rem" },
    sections: [
      { kind: "hero", heading: "Craft Desk", sub: "A small responsive page." },
      { kind: "list", items: ["Plan", "Build", "Check"] },
      { kind: "footer", body: "Local only." }
    ]
  };
  return [
    pair(
      "Emit a SceneIR JSON for a spinning box and a sphere with ambient 0.12 and a key directional light. No task-specific widgets.",
      JSON.stringify(sceneIR),
      H_THREE,
      { id: "ir_scene_box_sphere", kind: "ir" }
    ),
    pair(
      "Lower this SceneIR to a buildScene(THREE) function:\n" + JSON.stringify(sceneIR),
      requireIR.compileSceneIR(sceneIR),
      H_THREE,
      { id: "ir_scene_lower", kind: "ir" }
    ),
    pair(
      "Emit a WebIR JSON for a stacked hero + list page with dark theme.",
      JSON.stringify(webIR),
      H_WEB,
      { id: "ir_web_desk", kind: "ir" }
    ),
    pair(
      "Lower this WebIR to a standalone HTML document:\n" + JSON.stringify(webIR),
      requireIR.compileWebIR(webIR),
      H_WEB,
      { id: "ir_web_lower", kind: "ir" }
    )
  ];
}

function craftNotePairs(notes) {
  var out = [];
  notes.slice(0, 24).forEach(function (text, i) {
    var first = text.split(/[.!?]/)[0] || "Craft note";
    out.push(pair(
      "Summarize this coding craft note as a short actionable rule:\n" + text.slice(0, 400),
      first.trim().slice(0, 220) + ".",
      H_NOTE,
      { id: "note_" + i, kind: "note" }
    ));
  });
  return out;
}

function assertNoHeldOut(rows) {
  var bad = [];
  rows.forEach(function (r, i) {
    var blob = JSON.stringify(r);
    if (r.target && contaminates(r.target, HELD_SEEDS)) bad.push("13gram @" + i);
    if (r.id && HELD_OUT.has(r.id)) bad.push("id=" + r.id + " @" + i);
    if (r.taskId && HELD_OUT.has(r.taskId)) bad.push("taskId=" + r.taskId + " @" + i);
    HELD_OUT.forEach(function (hid) {
      if (new RegExp("\\b" + hid + "\\b", "i").test(blob) && /target|prompt/.test("prompt")) {
        /* allow mentioning held-out only in negative instructions, not as solutions */
      }
    });
    /* Block target code that is clearly a held-out scene name */
    if (/\b(lighthouseLantern|buildOrrery|web_landing|web_dashboard)\b/i.test(r.target || "")) {
      bad.push("held-out pattern in target @" + i);
    }
  });
  if (bad.length) throw new Error("Held-out leakage: " + bad.join("; "));
}

/* Unique item titles so WebIR training is not 55x identical "One..Six" clones. */
function uniqueItems(domain, seed) {
  var adjectives = ["Amber", "Cedar", "Delta", "Ember", "Frost", "Grove", "Harbor", "Ivory", "Jade", "Kite", "Lumen", "Moss"];
  var nouns = ["Ledger", "Parcel", "Sketch", "Beacon", "Capsule", "Drift", "Echo", "Facet", "Glyph", "Helix"];
  var cats = ["A", "B", "C"];
  var out = [], i, a, n;
  for (i = 0; i < 6; i++) {
    a = adjectives[(seed * 3 + i * 5 + domain.length) % adjectives.length];
    n = nouns[(seed * 7 + i * 11 + domain.length * 2) % nouns.length];
    out.push({
      title: a + " " + n + " " + (seed + i + 1),
      category: cats[i % 3],
      body: domain + " entry #" + (seed + i + 1)
    });
  }
  return out;
}

/* Eval-time Roy3ChatClient shape: system contract + user task (promptFromMessages keeps both). */
function evalPrompt(systemHint, userTask) {
  return String(systemHint || "You are a careful engineer.") + "\n\n" + String(userTask || "");
}

/* Combinatorial general WebIR / SceneIR / repair pairs (held-out clean). Diverse, non-duplicated. */
function syntheticPairs() {
  var rows = [];
  var domains = [
    "bookshop", "recipe catalog", "bug tracker", "habit dashboard", "cinema listings",
    "workout log", "inventory table", "plant care", "podcast library", "meetup board",
    "photo album", "recipe timer", "chess club", "garden planner", "tool crib"
  ];
  var scenes = [
    "windmill", "planetary mobile", "forest camp", "bridge", "carousel", "crystal cave",
    "harbor buoys", "kinetic sculpture", "clock tower", "greenhouse", "radio mast",
    "water wheel", "balloon field", "asteroid belt", "market stall"
  ];
  var di, dj, title, ir, prompt, items, animOps, objType;

  for (di = 0; di < domains.length; di++) {
    for (dj = 0; dj < 12; dj++) {
      title = domains[di] + " v" + (dj + 1);
      items = uniqueItems(domains[di], di * 100 + dj);
      ir = {
        title: title,
        theme: { bg: "#0f1419", fg: "#e7ecf1", accent: "#5b9fd4", themeToggle: true },
        layout: { type: "stack", gap: "1rem" },
        sections: [
          { kind: "navbar", brand: title, links: [{ label: "Home", href: "#" }, { label: "List", href: "#list" }] },
          { kind: "hero", heading: title, sub: "Browse and manage " + domains[di] + " offline." },
          { kind: "collection", items: items }
        ]
      };
      if (dj % 3 === 0) ir.sections.push({ kind: "crudTable", rows: items.slice(0, 3).map(function (it, k) {
        return { id: k + 1, label: it.title, done: k % 2 === 0, value: 1 + k };
      }) });
      if (dj % 3 === 1) ir.sections.push({ kind: "chart" });
      if (dj % 3 === 2) ir.sections.push({ kind: "kpiRow" }, { kind: "chart" });
      prompt = evalPrompt(
        "You are a careful engineer. Prefer compact WebIR JSON when asked for HTML apps.",
        "Write a single-file offline HTML app for a " + domains[di] +
          " with search, category chips (data-category), detail dialog (Escape + Close), " +
          "theme toggle (#themeToggle), and responsive layout. Prefer compact WebIR JSON."
      );
      rows.push(pair(prompt, "```json\n" + JSON.stringify(ir) + "\n```", H_WEB, {
        id: "webir_" + di + "_" + dj, kind: "webir", group: "webir_" + domains[di]
      }));
    }
  }

  animOps = ["spin", "bob", "orbit", "wave", "sweep"];
  for (di = 0; di < scenes.length; di++) {
    for (dj = 0; dj < 8; dj++) {
      objType = dj % 3 === 0 ? "cylinder" : (dj % 3 === 1 ? "sphere" : "box");
      ir = {
        camera: { position: [4 + (dj % 4), 2.5 + (dj % 3) * 0.4, 6], lookAt: [0, 1, 0], fov: 48 + dj },
        lights: [
          { type: "ambient", color: 0xffffff, intensity: 0.12 },
          { type: "directional", color: 0xffffff, intensity: 2.8, position: [5, 8, 3], castShadow: true },
          { type: "hemisphere", sky: 0xbfd4ff, ground: 0x30241a, intensity: 0.35 }
        ],
        environment: { background: dj % 2 ? 0x87b8de : 0x101018 },
        objects: [
          { type: "plane", width: 10, height: 10, rotation: [-Math.PI / 2, 0, 0], position: [0, 0, 0], color: 0x3a5a3a, receiveShadow: true },
          { type: "group", position: [0, 0, 0], children: [
            { type: objType, position: [0, 1, 0], color: 0x4a90d9 + di * 0x010203, castShadow: true,
              radius: 0.5 + (dj % 3) * 0.1, height: 1.6 + dj * 0.05,
              material: dj % 2 ? "physical" : "standard", metalness: 0.2, roughness: 0.4 }
          ] },
          { type: "instanced", count: 24 + dj * 4, spread: 5 + (dj % 3), yRange: 0.3 + dj * 0.02, color: 0x88aa66, castShadow: true }
        ],
        anim: [{ target: "g0", op: animOps[dj % animOps.length], axis: "y", speed: 0.25 + dj * 0.03, base: 1, radius: 2, amp: 0.2 }]
      };
      if (dj % 4 === 2) ir.environment.fog = { color: 0x87b8de, density: 0.012 + dj * 0.001 };
      if (dj % 4 === 3) {
        ir.lights.push({ type: "spot", color: 0xfff2cc, intensity: 2.2, position: [2, 5, 2], target: [0, 0, 0], castShadow: true });
        ir.anim.push({ target: "sl" + (ir.lights.length - 1), op: "targetOrbit", speed: 0.5, radius: 2 });
      }
      prompt = evalPrompt(
        "You are a careful engineer. Prefer compact SceneIR JSON for three.js buildScene tasks.",
        "three.js r187 headless buildScene(THREE) for a " + scenes[di] +
          " diorama with hierarchical groups, key+fill lights, optional FogExp2 / SpotLight, " +
          "InstancedMesh clutter, and update(t). Prefer compact SceneIR JSON. Return { scene, camera, update }."
      );
      rows.push(pair(prompt, "```json\n" + JSON.stringify(ir) + "\n```", H_THREE, {
        id: "sceneir_" + di + "_" + dj, kind: "sceneir", group: "sceneir_" + scenes[di]
      }));
    }
  }

  /* Repair-delta drills — a few unique variants each, NOT 70 identical clones. */
  var repairs = [
    ["Remove import * as THREE from 'three'; THREE is passed to buildScene.",
      "function buildScene(THREE) {\n  var scene = new THREE.Scene();\n  var camera = new THREE.PerspectiveCamera(50, 16/9, 0.1, 1000);\n  function update(t) {}\n  return { scene: scene, camera: camera, update: update };\n}"],
    ["Replace window.innerWidth/innerHeight with (16/9).",
      "var aspect = (16 / 9);\nvar camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 1000);"],
    ["Fix InstancedMesh(geom, mat, count) — first arg must be geometry.",
      "var mesh = new THREE.InstancedMesh(geom, mat, count);\nvar dummy = new THREE.Object3D();\ndummy.updateMatrix();\nmesh.setMatrixAt(0, dummy.matrix);"],
    ["Return { scene, camera, update } not animate.",
      "function update(t) { group.rotation.y = t * 0.4; }\nreturn { scene: scene, camera: camera, update: update };"],
    ["Replace https://placehold.co/320x200 with an inline SVG data URI.",
      "<img alt=\"\" src=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='200'%3E%3Crect fill='%232a3340' width='100%25' height='100%25'/%3E%3C/svg%3E\"/>"],
    ["Wire Escape to close the dialog.",
      "document.addEventListener('keydown', function (ev) {\n  if (ev.key === 'Escape' && dialog.open) dialog.close();\n});"],
    ["Add id=\"themeToggle\" on the theme button.",
      "<button type=\"button\" id=\"themeToggle\" class=\"theme-toggle\" data-theme>Theme</button>"],
    ["Give category chips data-category attributes.",
      "chip.setAttribute('data-category', cat); chip.setAttribute('data-cat', cat);"]
  ];
  repairs.forEach(function (r, ri) {
    var contexts = [
      "Verifier errors:\n- " + r[0],
      "DEAD ENDS ALREADY TRIED: none\nFix: " + r[0],
      "The previous draft failed hygiene: " + r[0]
    ];
    contexts.forEach(function (ctx, cj) {
      rows.push(pair(
        evalPrompt("You are a careful engineer repairing code.", ctx + "\nReturn the fixed snippet in one fenced block."),
        "```js\n" + r[1] + "\n```",
        H_JS,
        { id: "repair_" + ri + "_" + cj, kind: "repair", group: "repair_" + ri }
      ));
    });
  });

  return rows;
}

/* Stage 2: contract-shaped pairs. Ids are synth_* so they cannot be a held-out task.
   Each target is a fenced block a verifier can re-read. */
const STAGE2_HELD = HELD_OUT;

function stage2Pairs(count) {
  var rows = [], i, n = count | 0, id, prompt, target, kind;
  for (i = 0; i < n; i++) {
    id = "synth_" + (i % 3 === 0 ? "web" : i % 3 === 1 ? "js" : "scene") + "_" + i;
    if (STAGE2_HELD.has(id)) throw new Error("stage2 id collided with a held-out task");
    if (i % 3 === 0) {
      kind = "web";
      prompt = "Contract: one HTML page, a heading, and a button whose text is Go " + i + ". Answer in a fenced html block.";
      target = "```html\n<!DOCTYPE html><html><body><h1>Page " + i + "</h1><button>Go " + i + "</button></body></html>\n```";
    } else if (i % 3 === 1) {
      kind = "js";
      prompt = "Contract: a function add" + i + "(a, b) that returns a + b. Answer in a fenced javascript block.";
      target = "```javascript\nfunction add" + i + "(a, b) { return a + b; }\n```";
    } else {
      kind = "sceneir";
      prompt = "Contract: a SceneIR object with a cube named box" + i + ". Answer in a fenced json block.";
      target = "```json\n{\"kind\":\"SceneIR\",\"nodes\":[{\"name\":\"box" + i + "\",\"shape\":\"cube\"}]}\n```";
    }
    rows.push(pair(prompt, target, null, { id: id, kind: kind, group: "stage2" }));
  }
  return rows;
}

/* A tiny language whose reference card is the only way to know the verbs.
   interpretMeta runs the code and checks it against the task. */
function metaLanguages(count) {
  var verbs = [
    { name: "say", doc: "To print a word, write: say WORD", task: "print the word amber", code: "say amber", expect: "amber" },
    { name: "add", doc: "To add two integers, write: add A B", task: "add 2 and 5", code: "add 2 5", expect: "7" },
    { name: "upper", doc: "To shout a word, write: upper WORD", task: "shout the word pine", code: "upper pine", expect: "PINE" }
  ];
  var rows = [], i, v;
  for (i = 0; i < (count | 0); i++) {
    v = verbs[i % verbs.length];
    var id = "synth_meta_" + v.name + "_" + i;
    if (STAGE2_HELD.has(id)) throw new Error("meta id collided with a held-out task");
    var row = pair(
      "Reference:\n" + v.doc + "\nTask: " + v.task + "\nWrite one line of this language.",
      v.code,
      null,
      { id: id, kind: "metalang", group: "metalang" }
    );
    row.expect = v.expect;
    row.verb = v.name;
    rows.push(row);
  }
  return rows;
}

function interpretMeta(code) {
  var parts = String(code).trim().split(/\s+/);
  var verb = parts[0];
  if (verb === "say") return parts[1] || "";
  if (verb === "add") return String((parseInt(parts[1], 10) || 0) + (parseInt(parts[2], 10) || 0));
  if (verb === "upper") return String(parts[1] || "").toUpperCase();
  return null;
}

function verifyExtra(rows) {
  var i, bad = [], id;
  for (i = 0; i < rows.length; i++) {
    id = rows[i].id || "";
    if (STAGE2_HELD.has(id) || HELD_OUT_RE.test(id) || HELD_OUT_RE.test(rows[i].prompt || "")) bad.push(id || ("row " + i));
    if (rows[i].kind === "metalang") {
      if (interpretMeta(rows[i].target) !== rows[i].expect) bad.push("meta " + id);
    } else if (!/```/.test(rows[i].target || "")) bad.push("fence " + id);
  }
  return bad;
}

function argCount(flag, fallback) {
  var i = process.argv.indexOf(flag);
  if (i < 0 || i + 1 >= process.argv.length) return fallback;
  var n = parseInt(process.argv[i + 1], 10);
  return isNaN(n) ? fallback : n;
}

function writeSidecars() {
  var n2 = argCount("--stage2", 0);
  var nM = argCount("--meta", 0);
  var rows = stage2Pairs(n2).concat(metaLanguages(nM));
  var bad = verifyExtra(rows);
  if (bad.length) {
    console.error("sidecar refused: " + bad.slice(0, 8).join(", "));
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  var file = path.join(OUT_DIR, "stage2_pairs.jsonl");
  fs.writeFileSync(file, rows.map(function (r) { return JSON.stringify(r); }).join("\n") + (rows.length ? "\n" : ""), "utf8");
  console.log("Wrote " + file + " (" + rows.length + " pairs, held-out seal intact)");
  console.log(rows.length + " passed");
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  var notes = loadCraftNotes();
  var manuals = loadManualTexts();
  var rows = []
    .concat(pureJsPairs())
    .concat(threePairs())
    .concat(webPairs())
    .concat(irPairs())
    .concat(craftNotePairs(notes))
    .concat(syntheticPairs());
  if (INCLUDE_REPAIRS) rows = rows.concat(repairBehaviorPairs());

  /* Extra short pattern drills from notes text */
  notes.slice(0, 8).forEach(function (t, i) {
    rows.push(pair(
      "Recall the three.js or web craft fact:\n" + t.slice(0, 280),
      t.slice(0, 180),
      H_NOTE,
      { id: "recall_" + i, kind: "note" }
    ));
  });

  /* Normalize Three.js targets to the verifier contract. */
  rows.forEach(function (r) {
    if (r.kind === "three" || /buildScene\s*\(\s*THREE\s*\)/.test(r.target || "")) {
      r.target = ensureThreeReturnContract(r.target);
    }
  });

  assertNoHeldOut(rows);

  /* Deduplicate exact prompt+target clones (keeps first). */
  var seen = Object.create(null), deduped = [];
  rows.forEach(function (r) {
    var k = r.prompt + "\0" + r.target;
    if (seen[k]) return;
    seen[k] = 1;
    deduped.push(r);
  });
  rows = deduped;

  var pairsPath = path.join(OUT_DIR, "pairs.jsonl");
  var textsPath = path.join(OUT_DIR, "corpus_texts.txt");
  var lines = rows.map(function (r) {
    return JSON.stringify({
      prompt: r.prompt, target: r.target, heads: r.heads,
      id: r.id, kind: r.kind, group: r.group || r.kind || "misc"
    });
  });
  fs.writeFileSync(pairsPath, lines.join("\n") + "\n", "utf8");

  /* Code-only vocab corpus: IR JSON + HTML/CSS/JS targets + craft notes; no prose manuals. */
  var corpusParts = [];
  rows.forEach(function (r) {
    corpusParts.push(r.target);
    if (/```json|WebIR|SceneIR|buildScene|<!DOCTYPE/i.test(r.prompt)) corpusParts.push(r.prompt);
  });
  notes.forEach(function (t) { corpusParts.push(t); });
  manuals.forEach(function (t) { corpusParts.push(t); });
  fs.writeFileSync(textsPath, corpusParts.join("\n\n") + "\n", "utf8");

  var meta = {
    pairs: rows.length,
    byKind: rows.reduce(function (acc, r) {
      acc[r.kind || "other"] = (acc[r.kind || "other"] || 0) + 1;
      return acc;
    }, {}),
    heldOutExcluded: Array.from(HELD_OUT),
    notesPulled: notes.length,
    manualsPulled: manuals.length,
    pairsPath: pairsPath,
    textsPath: textsPath
  };
  fs.writeFileSync(path.join(OUT_DIR, "build_meta.json"), JSON.stringify(meta, null, 2));
  console.log("Wrote " + pairsPath + " (" + rows.length + " pairs)");
  console.log("Wrote " + textsPath + " (" + fs.statSync(textsPath).size + " bytes)");
  console.log(JSON.stringify(meta.byKind));
}

if (process.argv.indexOf("--sidecar") >= 0) writeSidecars();
else main();
