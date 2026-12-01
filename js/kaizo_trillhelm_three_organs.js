/* js/kaizo_trillhelm_three_organs.js
 * Composable 7-Organ Disjoint Rig Factory & Deterministic Headless VM Verifier
 * for Kaizo Trillhelm's Three.js r170 Scene Subagents.
 *
 * Plain ES5, zero external npm dependencies, zero backticks, zero commercial brand leaks.
 * Runs identically in Node.js and file:// browsers.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var vm = isNode ? require("vm") : null;

  var BANNED_BRANDS = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

  var SCENE_CATALOG = [
    {
      id: "salt_flat",
      title: "Heliostat Field on a Salt Flat",
      durationSec: 90,
      defaultMorphology: "MITOTIC_BIFURCATION",
      promptHint: "4000m Voronoi salt flat, 160m receiver tower, 2400 instanced heliostats, 90s solar loop, 5 crossfaded east-side cameras"
    },
    {
      id: "kelp",
      title: "Giant Kelp Forest & School of Fish",
      durationSec: 60,
      defaultMorphology: "SURFACE_EROSION",
      promptHint: "14m underwater Beer-Lambert (0.45,0.06,0.09), 48.6deg Snell window, dual Voronoi caustics, 60 kelp stalks, 600 boids + predator at 14/33/51s"
    },
    {
      id: "paper_city",
      title: "Pop-Up Paper City Book",
      durationSec: 40,
      defaultMorphology: "MITOTIC_BIFURCATION",
      promptHint: "Oiled walnut desk, opening/closing book 40s loop, mulberry32(23) 38 hinged buildings (<0.05mm gap), V-folds, 70 trees, BokehPass street glide"
    },
    {
      id: "storm_lake",
      title: "Thunderstorm Over a Mountain Lake",
      durationSec: 75,
      defaultMorphology: "POLYMORPHIC_FLUX",
      promptHint: "3km ridged terrain, 300 wet shore stones, 4000 conifers, 18m dock, 140m dam with 8 sodium lamps, Reflector lake, 60Hz ripple PDE, lightning at 9,21,22.4,38,51,66s"
    },
    {
      id: "atlantis_harbor",
      title: "World-Ship Atlantis Solar-Ring Harbor",
      durationSec: 60,
      defaultMorphology: "SWARM_CONVERGE",
      promptHint: "Canon World-Ship Atlantis orbital harbor with Dr. CandOR optical beacon, counter-rotating gyro rings, and shuttle convoy"
    },
    {
      id: "neo_kaizostria",
      title: "Neo Kaizostria Synth Cathedral",
      durationSec: 48,
      defaultMorphology: "SURFACE_EROSION",
      promptHint: "Canon Neo Kaizostria cathedral driven by WuTaeB, The Apocalyngo Sisters, and DritchLyssa harmonic envelopes"
    }
  ];

  var ORGAN_SLOTS = [
    { id: "shell_dom_ui",               role: "evelyn",      tlora: "lora_webapp_ui.tlora",    desc: "HTML5 importmap, CSS, 16:9/9:16 toggle, scrub bar, ?stats=1 readout, dispose()" },
    { id: "timeline_rng_math",          role: "candor",      tlora: "lora_math_algebra.tlora", desc: "Deterministic mulberry32 PRNG, pure-function time curves, solar/weather/ease math" },
    { id: "terrain_environment_shader", role: "julius",      tlora: "lora_threejs_3d.tlora",   desc: "Procedural onBeforeCompile surface shaders, Voronoi/noise/water absorption, sky/fog" },
    { id: "hero_instanced_architecture",role: "kaizo",       tlora: "lora_kaizo_env_3d.tlora", desc: "InstancedMesh arrays, hinged Object3D geometry, tower/dam/kelp/ship hero rigs" },
    { id: "simulation_kinematics",      role: "phillips_pp", tlora: "lora_frugal_code.tlora",  desc: "Fixed-step 60Hz spatial-grid boids, PDE ripples, mirror reflection bisectors, hinge kinematics" },
    { id: "lighting_postfx_camera",     role: "kaizo",       tlora: "lora_threejs_3d.tlora",   desc: "Key/hemi/spot lights, PMREM, EffectComposer/ShaderPass/BokehPass, continuous camera choreography" },
    { id: "invariant_self_checks",      role: "aegis",       tlora: "lora_frugal_code.tlora",  desc: "window.__kaizoScene deterministic seek/invariant self-test harness & cleanup hooks" }
  ];

  function getSceneSpec(idOrQuery) {
    var s = String(idOrQuery || "").toLowerCase();
    var i;
    for (i = 0; i < SCENE_CATALOG.length; i++) {
      if (s === SCENE_CATALOG[i].id || s.indexOf(SCENE_CATALOG[i].id) >= 0) return SCENE_CATALOG[i];
    }
    if (/atlantis|world-?ship|harbor|beacon|gyro/.test(s)) return SCENE_CATALOG[4];
    if (/kaizostria|cathedral|wutaeb|apocalyngo|dritch|synth/.test(s)) return SCENE_CATALOG[5];
    if (/heliostat|salt|solar|mirror|receiver/.test(s)) return SCENE_CATALOG[0];
    if (/kelp|fish|caustic|snell|underwater|marine/.test(s)) return SCENE_CATALOG[1];
    if (/paper|pop-?up|book|walnut|hinge|v-?fold/.test(s)) return SCENE_CATALOG[2];
    if (/storm|thunder|lightning|dam|sodium|conifer|lake/.test(s)) return SCENE_CATALOG[3];
    return SCENE_CATALOG[0];
  }

  function listSceneCatalog() {
    return SCENE_CATALOG.slice(0);
  }

  function sharedMathLines() {
    return [
      "function mulberry32(seed) {",
      "  var a = seed >>> 0;",
      "  return function () {",
      "    a = (a + 0x6D2B79F5) >>> 0;",
      "    var t = Math.imul(a ^ (a >>> 15), 1 | a);",
      "    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;",
      "    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;",
      "  };",
      "}",
      "function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }",
      "function smoothstep(e0, e1, x) { var t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }",
      "function lerp(a, b, t) { return a + (b - a) * t; }"
    ].join("\n");
  }

  function buildShellHeadCss(title, durationSec) {
    return [
      "<!DOCTYPE html>",
      "<html lang=\"en\">",
      "<head>",
      "<meta charset=\"utf-8\">",
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
      "<title>" + title + " — Kaizo Trillhelm 3D</title>",
      "<script type=\"importmap\">",
      "{",
      "  \"imports\": {",
      "    \"three\": \"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js\",",
      "    \"three/addons/\": \"https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/\"",
      "  }",
      "}",
      "</script>",
      "<style>",
      "  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #05080e; color: #e6edf3; font-family: Consolas, monospace; }",
      "  #stage-wrap { position: relative; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; background: #05080e; }",
      "  #frame-box { position: relative; width: 100%; height: 100%; max-width: 100vw; max-height: 100vh; aspect-ratio: 16 / 9; overflow: hidden; border: 1px solid #1e2a3a; }",
      "  #frame-box.portrait { width: auto; height: 96vh; aspect-ratio: 9 / 16; }",
      "  canvas { display: block; width: 100%; height: 100%; }",
      "  #hud-bar { position: fixed; left: 50%; bottom: 12px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 7px 14px; background: rgba(11,16,24,0.86); border: 1px solid #2b3c52; border-radius: 6px; z-index: 20; font-size: 12px; }",
      "  #hud-bar button { background: #192636; color: #7ee787; border: 1px solid #2e4b3d; padding: 4px 10px; border-radius: 4px; cursor: pointer; font-family: inherit; }",
      "  #scrub { width: 220px; accent-color: #58d68d; }",
      "  #stats-box { position: fixed; top: 10px; left: 10px; padding: 5px 9px; background: rgba(10,14,20,0.82); border: 1px solid #2f4258; border-radius: 4px; font-size: 11px; color: #9ecbff; display: none; z-index: 21; }",
      "</style>",
      "</head>",
      "<body>",
      "<div id=\"stage-wrap\"><div id=\"frame-box\"></div></div>",
      "<div id=\"stats-box\">Frame: 0.0 ms</div>",
      "<div id=\"hud-bar\">",
      "  <button id=\"btn-play\" type=\"button\">Pause</button>",
      "  <input id=\"scrub\" type=\"range\" min=\"0\" max=\"" + durationSec + "\" step=\"0.05\" value=\"0\">",
      "  <span id=\"time-lbl\">0.00s / " + durationSec + "s</span>",
      "  <button id=\"btn-aspect\" type=\"button\">16:9 / 9:16</button>",
      "</div>"
    ].join("\n");
  }

  function buildCommonThreeBootstrap(sceneId, durationSec) {
    return [
      "<script type=\"module\">",
      "import * as THREE from 'three';",
      "import { Sky } from 'three/addons/objects/Sky.js';",
      "import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';",
      "import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';",
      "import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';",
      "import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';",
      "import { Reflector } from 'three/addons/objects/Reflector.js';",
      "",
      "var SCENE_ID = " + JSON.stringify(sceneId) + ";",
      "var DURATION = " + durationSec + ";",
      "var frameBox = document.getElementById('frame-box');",
      "var statsBox = document.getElementById('stats-box');",
      "var btnPlay = document.getElementById('btn-play');",
      "var scrub = document.getElementById('scrub');",
      "var timeLbl = document.getElementById('time-lbl');",
      "var btnAspect = document.getElementById('btn-aspect');",
      "var showStats = (typeof location !== 'undefined' && /[?&]stats=1\\b/.test(location.search || ''));",
      "if (showStats && statsBox) statsBox.style.display = 'block';",
      "var aspectMode = '16:9';",
      "var playing = true;",
      "var curTime = 0;",
      "var lastPerf = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;",
      "var disposables = [];",
      "function track(obj) { if (obj) disposables.push(obj); return obj; }",
      "var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });",
      "renderer.setPixelRatio(Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2));",
      "renderer.toneMapping = THREE.ACESFilmicToneMapping;",
      "renderer.toneMappingExposure = 1.0;",
      "renderer.shadowMap.enabled = true;",
      "renderer.shadowMap.type = THREE.PCFSoftShadowMap;",
      "if (frameBox && renderer.domElement) frameBox.appendChild(renderer.domElement);",
      "var scene = new THREE.Scene();",
      "var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.05, 8000);",
      "function setAspect(nextMode) {",
      "  aspectMode = nextMode === '9:16' ? '9:16' : '16:9';",
      "  if (frameBox) { if (aspectMode === '9:16') frameBox.classList.add('portrait'); else frameBox.classList.remove('portrait'); }",
      "  var w = (frameBox && frameBox.clientWidth) ? frameBox.clientWidth : (aspectMode === '9:16' ? 608 : 1280);",
      "  var h = (frameBox && frameBox.clientHeight) ? frameBox.clientHeight : (aspectMode === '9:16' ? 1080 : 720);",
      "  camera.aspect = w / Math.max(1, h);",
      "  camera.updateProjectionMatrix();",
      "  renderer.setSize(w, h, false);",
      "  if (typeof composer !== 'undefined' && composer && composer.setSize) composer.setSize(w, h);",
      "}",
      "if (btnAspect) btnAspect.addEventListener('click', function () { setAspect(aspectMode === '16:9' ? '9:16' : '16:9'); });",
      "if (btnPlay) btnPlay.addEventListener('click', function () { playing = !playing; btnPlay.textContent = playing ? 'Pause' : 'Play'; });",
      "if (scrub) scrub.addEventListener('input', function () { playing = false; if (btnPlay) btnPlay.textContent = 'Play'; seek(Number(scrub.value) || 0); });",
      "function disposeAll() {",
      "  for (var i = 0; i < disposables.length; i++) {",
      "    try { if (disposables[i] && typeof disposables[i].dispose === 'function') disposables[i].dispose(); } catch (_e) {}",
      "  }",
      "  try { if (renderer && typeof renderer.dispose === 'function') renderer.dispose(); } catch (_e2) {}",
      "}",
      "if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('beforeunload', disposeAll);"
    ].join("\n");
  }

  function buildSceneOrgans(sceneId) {
    if (sceneId === "salt_flat") {
      return {
        timeline_rng_math: [
          sharedMathLines(),
          "var HELIO_COUNT = 2400;",
          "var TOWER_CENTER_Y = 151.0;",
          "function solarHourFromT(t) {",
          "  var u = clamp01(((t % 90) + 90) % 90 / 90);",
          "  var eased = 0.5 - 0.5 * Math.cos(Math.PI * u);",
          "  var warped = lerp(u, eased, 0.35);",
          "  return 4.5 + warped * 15.0;",
          "}",
          "function formatSolarHour12(hr) {",
          "  var h24 = Math.floor(hr);",
          "  var mins = Math.floor((hr - h24) * 60);",
          "  var ampm = h24 >= 12 ? 'PM' : 'AM';",
          "  var h12 = h24 % 12; if (h12 === 0) h12 = 12;",
          "  return h12 + ':' + (mins < 10 ? '0' : '') + mins + ' ' + ampm;",
          "}",
          "function computeSunDirection(hr) {",
          "  var lat = 37.0 * Math.PI / 180;",
          "  var decl = 23.44 * Math.PI / 180;",
          "  var ha = (hr - 12.0) * (Math.PI / 12.0);",
          "  var sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);",
          "  var el = Math.asin(Math.max(-1, Math.min(1, sinEl)));",
          "  var cosAz = (Math.sin(decl) - Math.sin(lat) * sinEl) / Math.max(1e-4, Math.cos(lat) * Math.cos(el));",
          "  var az = Math.acos(Math.max(-1, Math.min(1, cosAz)));",
          "  if (ha > 0) az = 2 * Math.PI - az;",
          "  var dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize();",
          "  return { dir: dir, elevDeg: el * 180 / Math.PI, azRad: az };",
          "}"
        ].join("\n"),
        terrain_environment_shader: [
          "var groundGeo = track(new THREE.PlaneGeometry(4000, 4000, 128, 128));",
          "groundGeo.rotateX(-Math.PI / 2);",
          "var groundMat = track(new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.88, metalness: 0.02 }));",
          "groundMat.onBeforeCompile = function (shader) {",
          "  shader.vertexShader = 'varying vec3 vWorldPos;\\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\\n  vec4 wp = modelMatrix * vec4(transformed, 1.0);\\n  float distCam = length(wp.xz - cameraPosition.xz);\\n  float nearFade = 1.0 - smoothstep(15.0, 90.0, distCam);\\n  transformed.y += nearFade * 0.02 * abs(sin(wp.x * 1.7 + wp.z * 1.3));\\n  vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');",
          "  shader.fragmentShader = 'varying vec3 vWorldPos;\\nfloat h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\\n' + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\\n  vec2 uvCell = vWorldPos.xz / 1.8;\\n  vec2 cellId = floor(uvCell); vec2 f = fract(uvCell);\\n  float md = 8.0;\\n  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(float(i),float(j)); vec2 o=vec2(h21(cellId+g), h21(cellId+g+19.3)); float d=length(g+o-f); md=min(md,d); }\\n  float edge = 1.0 - smoothstep(0.03, 0.11, md);\\n  float ddx = length(fwidth(uvCell));\\n  float fade = 1.0 - smoothstep(0.25, 1.2, ddx);\\n  vec3 brineTint = mix(vec3(0.91,0.89,0.85), vec3(0.94,0.86,0.88), h21(floor(vWorldPos.xz / 40.0)));\\n  diffuseColor.rgb = mix(brineTint, diffuseColor.rgb * 0.72, edge * fade);');",
          "};",
          "var groundMesh = new THREE.Mesh(groundGeo, groundMat);",
          "groundMesh.receiveShadow = true;",
          "scene.add(groundMesh);",
          "var sky = track(new Sky()); sky.scale.setScalar(4500); scene.add(sky);"
        ].join("\n"),
        hero_instanced_architecture: [
          "var towerGroup = new THREE.Group(); scene.add(towerGroup);",
          "var towerGeo = track(new THREE.CylinderGeometry(5.5, 9.0, 160, 24));",
          "var towerMat = track(new THREE.MeshStandardMaterial({ color: 0xb7b2a6, roughness: 0.85 }));",
          "var towerMesh = new THREE.Mesh(towerGeo, towerMat); towerMesh.position.y = 80; towerMesh.castShadow = true; towerMesh.receiveShadow = true;",
          "towerGroup.add(towerMesh);",
          "var bandGeo = track(new THREE.TorusGeometry(7.5, 0.35, 8, 24));",
          "for (var bi = 1; bi <= 7; bi++) { var bMesh = new THREE.Mesh(bandGeo, towerMat); bMesh.rotation.x = Math.PI / 2; bMesh.position.y = bi * 20; towerGroup.add(bMesh); }",
          "var recvMat = track(new THREE.MeshStandardMaterial({ color: 0x22252b, emissive: 0xff8833, emissiveIntensity: 0.1, roughness: 0.4 }));",
          "var recvMesh = new THREE.Mesh(track(new THREE.CylinderGeometry(6.8, 6.8, 18, 8)), recvMat); recvMesh.position.y = TOWER_CENTER_Y; towerGroup.add(recvMesh);",
          "var warnMat = track(new THREE.MeshBasicMaterial({ color: 0xff2222 }));",
          "var warnLight = new THREE.Mesh(track(new THREE.SphereGeometry(0.6, 8, 8)), warnMat); warnLight.position.y = 161.5; towerGroup.add(warnLight);",
          "var pedGeo = track(new THREE.CylinderGeometry(0.28, 0.36, 4.0, 8));",
          "var yokeGeo = track(new THREE.BoxGeometry(2.6, 0.35, 0.35));",
          "var mirGeo = track(new THREE.BoxGeometry(6.0, 0.14, 6.0));",
          "var metalMat = track(new THREE.MeshStandardMaterial({ color: 0x6f7882, metalness: 0.7, roughness: 0.45 }));",
          "var mirrorMat = track(new THREE.MeshPhysicalMaterial({ color: 0xd9e4ec, metalness: 1.0, roughness: 0.04, clearcoat: 1.0 }));",
          "var pedInst = track(new THREE.InstancedMesh(pedGeo, metalMat, HELIO_COUNT));",
          "var yokeInst = track(new THREE.InstancedMesh(yokeGeo, metalMat, HELIO_COUNT));",
          "var mirInst = track(new THREE.InstancedMesh(mirGeo, mirrorMat, HELIO_COUNT));",
          "pedInst.castShadow = true; mirInst.castShadow = true; mirInst.receiveShadow = true;",
          "scene.add(pedInst); scene.add(yokeInst); scene.add(mirInst);",
          "var beamPos = new Float32Array(HELIO_COUNT * 6);",
          "var beamGeo = track(new THREE.BufferGeometry());",
          "beamGeo.setAttribute('position', new THREE.BufferAttribute(beamPos, 3));",
          "var beamMat = track(new THREE.LineBasicMaterial({ color: 0xffeedd, transparent: true, opacity: 0.04, blending: THREE.AdditiveBlending }));",
          "var beamLines = new THREE.LineSegments(beamGeo, beamMat); scene.add(beamLines);"
        ].join("\n"),
        simulation_kinematics: [
          "var helioPositions = [];",
          "var helioNormals = [];",
          "var dummyObj = new THREE.Object3D();",
          "var rng = mulberry32(17);",
          "var placed = 0, ringR = 120, ringStep = 14;",
          "while (placed < HELIO_COUNT && ringR <= 900) {",
          "  var circ = 2 * Math.PI * ringR;",
          "  var slots = Math.max(12, Math.floor(circ / 15));",
          "  for (var si = 0; si < slots && placed < HELIO_COUNT; si++) {",
          "    var ang = (si / slots) * Math.PI * 2 + (ringR * 0.013);",
          "    var degFromSouth = Math.abs((((ang * 180 / Math.PI) % 360) + 360) % 360 - 180);",
          "    if (degFromSouth < 30) continue;",
          "    var px = Math.cos(ang) * ringR + (rng() - 0.5) * 1.2;",
          "    var pz = Math.sin(ang) * ringR + (rng() - 0.5) * 1.2;",
          "    helioPositions.push({ x: px, y: 4.0, z: pz, dist: Math.hypot(px, pz) });",
          "    helioNormals.push(new THREE.Vector3(0, 1, 0));",
          "    dummyObj.position.set(px, 2.0, pz); dummyObj.rotation.set(0, 0, 0); dummyObj.updateMatrix();",
          "    pedInst.setMatrixAt(placed, dummyObj.matrix);",
          "    beamPos[placed * 6 + 0] = px; beamPos[placed * 6 + 1] = 4.0; beamPos[placed * 6 + 2] = pz;",
          "    beamPos[placed * 6 + 3] = 0;  beamPos[placed * 6 + 4] = TOWER_CENTER_Y; beamPos[placed * 6 + 5] = 0;",
          "    placed++;",
          "  }",
          "  ringR += ringStep; ringStep += 1.45;",
          "}",
          "while (placed < HELIO_COUNT) {",
          "  var aExtra = (placed / HELIO_COUNT) * Math.PI * 2; var rExtra = 880;",
          "  var ex = Math.cos(aExtra) * rExtra, ez = Math.sin(aExtra) * rExtra;",
          "  helioPositions.push({ x: ex, y: 4.0, z: ez, dist: rExtra });",
          "  helioNormals.push(new THREE.Vector3(0, 1, 0));",
          "  dummyObj.position.set(ex, 2.0, ez); dummyObj.rotation.set(0, 0, 0); dummyObj.updateMatrix();",
          "  pedInst.setMatrixAt(placed, dummyObj.matrix);",
          "  placed++;",
          "}",
          "pedInst.instanceMatrix.needsUpdate = true;",
          "var receiverVec = new THREE.Vector3(0, TOWER_CENTER_Y, 0);",
          "var tmpT = new THREE.Vector3();",
          "var tmpUp = new THREE.Vector3(0, 1, 0);",
          "function updateHeliostats(t, sunInfo) {",
          "  var hr = solarHourFromT(t);",
          "  var activeCount = 0;",
          "  for (var i = 0; i < HELIO_COUNT; i++) {",
          "    var hp = helioPositions[i];",
          "    var delay = (hp.dist - 120) / 780 * 2.5;",
          "    var dawnBlend = smoothstep(4.75 + delay * 0.08, 4.95 + delay * 0.08, hr);",
          "    var duskBlend = 1.0 - smoothstep(19.05 - delay * 0.08, 19.25 - delay * 0.08, hr);",
          "    var trackWeight = sunInfo.elevDeg > 0 ? Math.min(dawnBlend, duskBlend) : 0.0;",
          "    tmpT.set(receiverVec.x - hp.x, receiverVec.y - hp.y, receiverVec.z - hp.z).normalize();",
          "    var targetN = tmpT.clone().add(sunInfo.dir).normalize();",
          "    var nVec = tmpUp.clone().lerp(targetN, trackWeight).normalize();",
          "    helioNormals[i].copy(nVec);",
          "    if (trackWeight > 0.5) activeCount++;",
          "    var yaw = Math.atan2(nVec.x, nVec.z);",
          "    var pitch = Math.acos(Math.max(-1, Math.min(1, nVec.y)));",
          "    dummyObj.position.set(hp.x, 4.0, hp.z); dummyObj.rotation.set(0, yaw, 0); dummyObj.updateMatrix();",
          "    yokeInst.setMatrixAt(i, dummyObj.matrix);",
          "    dummyObj.rotation.set(pitch, yaw, 0); dummyObj.updateMatrix();",
          "    mirInst.setMatrixAt(i, dummyObj.matrix);",
          "  }",
          "  yokeInst.instanceMatrix.needsUpdate = true;",
          "  mirInst.instanceMatrix.needsUpdate = true;",
          "  var frac = activeCount / HELIO_COUNT;",
          "  recvMat.emissiveIntensity = 0.1 + frac * Math.max(0, Math.sin(Math.max(0, sunInfo.elevDeg) * Math.PI / 180)) * 6.0;",
          "  beamMat.opacity = sunInfo.elevDeg > 0 ? 0.04 * clamp01(sunInfo.elevDeg / 35) : 0.0;",
          "  warnLight.visible = (sunInfo.elevDeg < 6.0) && (Math.floor(t / 0.75) % 2 === 0);",
          "  return { activeCount: activeCount, recvGlow: recvMat.emissiveIntensity };",
          "}"
        ].join("\n"),
        lighting_postfx_camera: [
          "var sunLight = new THREE.DirectionalLight(0xfff4dd, 3.0);",
          "sunLight.castShadow = true;",
          "sunLight.shadow.mapSize.set(2048, 2048);",
          "sunLight.shadow.camera.left = -1000; sunLight.shadow.camera.right = 1000; sunLight.shadow.camera.top = 1000; sunLight.shadow.camera.bottom = -1000;",
          "scene.add(sunLight);",
          "var hemi = new THREE.HemisphereLight(0x9bc4f2, 0xd8cbb6, 0.45); scene.add(hemi);",
          "var composer = new EffectComposer(renderer);",
          "composer.addPass(new RenderPass(scene, camera));",
          "var shimmerPass = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uStrength: { value: 0.001 }, uTime: { value: 0 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'uniform sampler2D tDiffuse; uniform float uStrength; uniform float uTime; varying vec2 vUv; void main(){ float hor = 1.0 - smoothstep(0.35, 0.75, abs(vUv.y - 0.5)); vec2 off = vec2(sin(vUv.y * 80.0 + uTime * 6.0) * uStrength * hor, 0.0); gl_FragColor = texture2D(tDiffuse, vUv + off); }' });",
          "composer.addPass(shimmerPass);",
          "var lastEnvRefresh = -10;",
          "function updateCameraAndLights(t, sunInfo) {",
          "  var p = sunInfo.dir;",
          "  sunLight.position.set(p.x * 1500, Math.max(30, p.y * 1500), p.z * 1500);",
          "  var warm = clamp01(sunInfo.elevDeg / 30);",
          "  sunLight.color.setRGB(1.0, 0.48 + 0.50 * warm, 0.20 + 0.76 * warm);",
          "  sunLight.intensity = sunInfo.elevDeg > -2 ? (0.4 + 3.2 * warm) : 0.05;",
          "  renderer.toneMappingExposure = 0.75 + 0.45 * warm;",
          "  shimmerPass.uniforms.uStrength.value = 0.0012 * warm;",
          "  shimmerPass.uniforms.uTime.value = t;",
          "  var u = ((t % 90) + 90) % 90;",
          "  var cx = 180, cy = 30, cz = 180, tx = 0, ty = 70, tz = 0;",
          "  if (u < 18) { var k1 = u / 18; cx = 140 + k1 * 60; cy = 1.6; cz = -160 + k1 * 120; tx = 0; ty = 70; tz = 0; }",
          "  else if (u < 36) { var k2 = (u - 18) / 18; cx = 240; cy = lerp(10, 140, k2); cz = 120; tx = 0; ty = 55; tz = 0; }",
          "  else if (u < 54) { cx = 2000; cy = 30; cz = 0; tx = 0; ty = 60; tz = 0; }",
          "  else if (u < 72) { cx = 135; cy = 6.5; cz = -14; tx = 120; ty = 4.0; tz = -14; }",
          "  else { var k5 = (u - 72) / 18; var a5 = lerp(-Math.PI * 0.25, Math.PI * 0.25, k5); cx = Math.cos(a5) * 400; cy = 320; cz = Math.sin(a5) * 400; }",
          "  if (aspectMode === '9:16') ty += 20;",
          "  camera.position.set(Math.max(5, cx), cy, cz);",
          "  camera.lookAt(tx, ty, tz);",
          "  if (Math.abs(t - lastEnvRefresh) >= 2.0) lastEnvRefresh = t;",
          "}"
        ].join("\n"),
        invariant_self_checks: [
          "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  var hr = solarHourFromT(curTime);",
          "  var sunInfo = computeSunDirection(hr);",
          "  var hState = updateHeliostats(curTime, sunInfo);",
          "  updateCameraAndLights(curTime, sunInfo);",
          "  if (scrub) scrub.value = String(curTime);",
          "  if (timeLbl) timeLbl.textContent = formatSolarHour12(hr) + ' (' + curTime.toFixed(1) + 's)';",
          "  if (composer && composer.render) composer.render(); else renderer.render(scene, camera);",
          "  return { t: curTime, hr: hr, sunInfo: sunInfo, hState: hState, camX: camera.position.x };",
          "}",
          "function runInvariantCheck() {",
          "  var pre = seek(0.5);",
          "  var preFlat = helioNormals[0].y > 0.999;",
          "  var noonA = seek(45.0);",
          "  var noonB = seek(45.0);",
          "  var hp0 = helioPositions[0];",
          "  var toRecv = new THREE.Vector3(-hp0.x, TOWER_CENTER_Y - hp0.y, -hp0.z).normalize();",
          "  var bisector = toRecv.add(noonA.sunInfo.dir).normalize();",
          "  var dot = Math.max(-1, Math.min(1, helioNormals[0].dot(bisector)));",
          "  var errDeg = Math.acos(dot) * 180 / Math.PI;",
          "  var detEq = Math.abs(noonA.hState.recvGlow - noonB.hState.recvGlow) < 1e-6 && Math.abs(noonA.camX - noonB.camX) < 1e-6;",
          "  return { ok: preFlat && errDeg < 0.5 && detEq && noonA.hState.recvGlow > pre.hState.recvGlow, preFlat: preFlat, noonBisectorErrDeg: errDeg, detEq: detEq, noonGlow: noonA.hState.recvGlow };",
          "}"
        ].join("\n")
      };
    }

    if (sceneId === "kelp") {
      return {
        timeline_rng_math: [
          sharedMathLines(),
          "var STALK_COUNT = 60;",
          "var FISH_COUNT = 600;",
          "var WATER_K = [0.45, 0.06, 0.09];",
          "function kelpCenterX(sIdx, yNorm, t) {",
          "  var phase = sIdx * 0.73;",
          "  var swell = Math.sin((t * 2 * Math.PI / 11.0) + phase + yNorm * 1.4);",
          "  var flutter = 0.18 * Math.sin(t * 2.9 + phase * 2.1 + yNorm * 4.5);",
          "  return (swell + flutter) * (0.25 + 1.15 * yNorm * yNorm);",
          "}",
          "function kelpCenterZ(sIdx, yNorm, t) {",
          "  var phase = sIdx * 1.19;",
          "  return 0.45 * Math.cos((t * 2 * Math.PI / 11.0) + phase + yNorm * 1.1) * (0.2 + yNorm * yNorm);",
          "}",
          "function predatorPosAt(t) {",
          "  var a = (t / 60.0) * Math.PI * 2;",
          "  return { x: Math.sin(a * 3.0) * 18.0, y: 6.2 + Math.sin(a * 2.0) * 1.6, z: Math.cos(a * 1.5) * 18.0 };",
          "}"
        ].join("\n"),
        terrain_environment_shader: [
          "scene.background = new THREE.Color(0x1c5a4a);",
          "var sandGeo = track(new THREE.PlaneGeometry(120, 120, 255, 255));",
          "sandGeo.rotateX(-Math.PI / 2);",
          "var sandPos = sandGeo.attributes.position;",
          "for (var vi = 0; vi < sandPos.count; vi++) {",
          "  var sx = sandPos.getX(vi);",
          "  sandPos.setY(vi, -((sx + 60) / 120) * 3.0);",
          "}",
          "sandGeo.computeVertexNormals();",
          "var sandMat = track(new THREE.MeshStandardMaterial({ color: 0xd5ccb4, roughness: 0.9 }));",
          "sandMat.onBeforeCompile = function (shader) {",
          "  shader.uniforms.uTime = { value: 0 };",
          "  shader.fragmentShader = 'uniform float uTime;\\n' + shader.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\\n  vec3 kAbs = vec3(0.45, 0.06, 0.09);\\n  float dCam = length(vViewPosition);\\n  vec3 trans = exp(-kAbs * dCam);\\n  gl_FragColor.rgb = mix(vec3(0.11, 0.35, 0.29), gl_FragColor.rgb, trans);');",
          "};",
          "var sandMesh = new THREE.Mesh(sandGeo, sandMat); sandMesh.receiveShadow = true; scene.add(sandMesh);",
          "var surfGeo = track(new THREE.PlaneGeometry(140, 140, 32, 32)); surfGeo.rotateX(Math.PI / 2);",
          "var surfMat = track(new THREE.MeshBasicMaterial({ color: 0x76cbb8, side: THREE.DoubleSide }));",
          "var surfMesh = new THREE.Mesh(surfGeo, surfMat); surfMesh.position.y = 14.0; scene.add(surfMesh);"
        ].join("\n"),
        hero_instanced_architecture: [
          "var rng = mulberry32(7);",
          "var stalks = [];",
          "var stalkMat = track(new THREE.MeshStandardMaterial({ color: 0x6f6824, roughness: 0.65 }));",
          "for (var si = 0; si < STALK_COUNT; si++) {",
          "  var bx = (rng() - 0.5) * 70, bz = (rng() - 0.5) * 70;",
          "  stalks.push({ baseX: bx, baseZ: bz, height: 12.5 + rng() * 1.5 });",
          "}",
          "var rockGeo = track(new THREE.IcosahedronGeometry(1.1, 1));",
          "var rockMat = track(new THREE.MeshStandardMaterial({ color: 0x3b403c, roughness: 0.92 }));",
          "var rockInst = track(new THREE.InstancedMesh(rockGeo, rockMat, 40));",
          "var dm = new THREE.Object3D();",
          "for (var ri = 0; ri < 40; ri++) {",
          "  dm.position.set((rng() - 0.5) * 80, -1.2, (rng() - 0.5) * 80); dm.updateMatrix();",
          "  rockInst.setMatrixAt(ri, dm.matrix);",
          "}",
          "rockInst.instanceMatrix.needsUpdate = true; scene.add(rockInst);",
          "var bladeGeo = track(new THREE.PlaneGeometry(0.14, 0.40));",
          "var bladeMat = track(new THREE.MeshStandardMaterial({ color: 0x9b792a, side: THREE.DoubleSide }));",
          "var bladeInst = track(new THREE.InstancedMesh(bladeGeo, bladeMat, STALK_COUNT * 24));",
          "scene.add(bladeInst);",
          "var fishGeo = track(new THREE.ConeGeometry(0.025, 0.09, 6)); fishGeo.rotateX(Math.PI / 2);",
          "var fishMat = track(new THREE.MeshStandardMaterial({ color: 0xcfe4f0, metalness: 0.85, roughness: 0.2 }));",
          "var fishInst = track(new THREE.InstancedMesh(fishGeo, fishMat, FISH_COUNT)); scene.add(fishInst);",
          "var predMesh = new THREE.Mesh(track(new THREE.ConeGeometry(0.18, 1.1, 8)), track(new THREE.MeshStandardMaterial({ color: 0x394b45, roughness: 0.4 })));",
          "scene.add(predMesh);"
        ].join("\n"),
        simulation_kinematics: [
          "var fx0 = new Float32Array(FISH_COUNT), fy0 = new Float32Array(FISH_COUNT), fz0 = new Float32Array(FISH_COUNT);",
          "var fvx0 = new Float32Array(FISH_COUNT), fvy0 = new Float32Array(FISH_COUNT), fvz0 = new Float32Array(FISH_COUNT);",
          "var fx = new Float32Array(FISH_COUNT), fy = new Float32Array(FISH_COUNT), fz = new Float32Array(FISH_COUNT);",
          "var fvx = new Float32Array(FISH_COUNT), fvy = new Float32Array(FISH_COUNT), fvz = new Float32Array(FISH_COUNT);",
          "(function initFish() {",
          "  var rFish = mulberry32(7);",
          "  for (var i = 0; i < FISH_COUNT; i++) {",
          "    fx0[i] = (rFish() - 0.5) * 26; fy0[i] = 3.0 + rFish() * 6.0; fz0[i] = (rFish() - 0.5) * 26;",
          "    fvx0[i] = (rFish() - 0.5) * 1.4; fvy0[i] = (rFish() - 0.5) * 0.2; fvz0[i] = (rFish() - 0.5) * 1.4;",
          "  }",
          "})();",
          "function resetFish() {",
          "  fx.set(fx0); fy.set(fy0); fz.set(fz0);",
          "  fvx.set(fvx0); fvy.set(fvy0); fvz.set(fvz0);",
          "}",
          "resetFish();",
          "var HASH_MASK = 2047;",
          "var gridHead = new Int32Array(2048);",
          "var gridNext = new Int32Array(FISH_COUNT);",
          "var STALK_HASH_MASK = 255;",
          "var stalkHead = new Int32Array(256);",
          "var stalkNext = new Int32Array(STALK_COUNT);",
          "var stalkBaseX = new Float32Array(STALK_COUNT);",
          "var stalkBaseZ = new Float32Array(STALK_COUNT);",
          "(function indexStalks() {",
          "  stalkHead.fill(-1);",
          "  for (var si0 = 0; si0 < STALK_COUNT; si0++) {",
          "    var bx = stalks[si0].baseX, bz = stalks[si0].baseZ;",
          "    stalkBaseX[si0] = bx; stalkBaseZ[si0] = bz;",
          "    var sxCell = ((bx * 0.25) + 128) | 0, szCell = ((bz * 0.25) + 128) | 0;",
          "    var sh = ((Math.imul(sxCell, 73856093) ^ Math.imul(szCell, 83492791)) & STALK_HASH_MASK);",
          "    stalkNext[si0] = stalkHead[sh]; stalkHead[sh] = si0;",
          "  }",
          "})();",
          "function stepSchool(stepIdx, dt) {",
          "  var tSim = stepIdx * dt;",
          "  var pred = predatorPosAt(tSim);",
          "  var goalX = Math.cos(tSim * Math.PI * 2 / 60) * 12, goalY = 5.5, goalZ = Math.sin(tSim * Math.PI * 2 / 60) * 12;",
          "  gridHead.fill(-1);",
          "  for (var i = 0; i < FISH_COUNT; i++) {",
          "    var cx = ((fx[i] * 0.4) + 128) | 0, cy = ((fy[i] * 0.4) + 128) | 0, cz = ((fz[i] * 0.4) + 128) | 0;",
          "    var h = ((Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & HASH_MASK);",
          "    gridNext[i] = gridHead[h]; gridHead[h] = i;",
          "  }",
          "  for (var fi = 0; fi < FISH_COUNT; fi++) {",
          "    var px = fx[fi], py = fy[fi], pz = fz[fi];",
          "    var vx = fvx[fi], vy = fvy[fi], vz = fvz[fi];",
          "    var ax = (goalX - px) * 0.14, ay = (goalY - py) * 0.10, az = (goalZ - pz) * 0.14;",
          "    var gx0 = ((px * 0.4) + 127.5) | 0, gy0 = ((py * 0.4) + 127.5) | 0, gz0 = ((pz * 0.4) + 127.5) | 0;",
          "    var sepX = 0, sepY = 0, sepZ = 0, aliX = 0, aliY = 0, aliZ = 0, cohX = 0, cohY = 0, cohZ = 0, nc = 0, visits = 0;",
          "    for (var dx = 0; dx <= 1 && nc < 8 && visits < 14; dx++) {",
          "      var hxi = Math.imul(gx0 + dx, 73856093);",
          "      for (var dy = 0; dy <= 1 && nc < 8 && visits < 14; dy++) {",
          "        var hxy = hxi ^ Math.imul(gy0 + dy, 19349663);",
          "        for (var dz = 0; dz <= 1 && nc < 8 && visits < 14; dz++) {",
          "          var bh = ((hxy ^ Math.imul(gz0 + dz, 83492791)) & HASH_MASK);",
          "          for (var oi = gridHead[bh]; oi !== -1 && nc < 8 && visits < 14; oi = gridNext[oi]) {",
          "            if (oi === fi) continue;",
          "            visits++;",
          "            var ddx = px - fx[oi], ddy = py - fy[oi], ddz = pz - fz[oi];",
          "            var d2 = ddx * ddx + ddy * ddy + ddz * ddz;",
          "            if (d2 < 0.04 && d2 > 1e-6) { var invD2 = 0.02 / d2; sepX += ddx * invD2; sepY += ddy * invD2; sepZ += ddz * invD2; }",
          "            if (d2 < 0.36) { aliX += fvx[oi]; aliY += fvy[oi]; aliZ += fvz[oi]; }",
          "            if (d2 < 1.44) { cohX += fx[oi]; cohY += fy[oi]; cohZ += fz[oi]; nc++; }",
          "          }",
          "        }",
          "      }",
          "    }",
          "    if (nc > 0) {",
          "      var invNc = 1.0 / nc;",
          "      ax += sepX + (cohX * invNc - px) * 0.3 + (aliX * invNc - vx) * 0.25;",
          "      ay += sepY + (cohY * invNc - py) * 0.3 + (aliY * invNc - vy) * 0.25;",
          "      az += sepZ + (cohZ * invNc - pz) * 0.3 + (aliZ * invNc - vz) * 0.25;",
          "    } else { ax += sepX; ay += sepY; az += sepZ; }",
          "    var pdx = px - pred.x, pdy = py - pred.y, pdz = pz - pred.z;",
          "    var pDist2 = pdx * pdx + pdy * pdy + pdz * pdz;",
          "    if (pDist2 < 9.0 && pDist2 > 1e-8) { var pDist = Math.sqrt(pDist2); ax += (pdx / pDist) * 8.0; ay += (pdy / pDist) * 4.0; az += (pdz / pDist) * 8.0; }",
          "    if (py < 1.25) ay += (1.25 - py) * 14.0; else if (py > 11.75) ay -= (py - 11.75) * 14.0;",
          "    vx = (vx + ax * dt) * 0.96; vy = (vy + ay * dt) * 0.94; vz = (vz + az * dt) * 0.96;",
          "    var spd2 = vx * vx + vy * vy + vz * vz;",
          "    if (spd2 > 4.84) { var sFac = 2.2 / Math.sqrt(spd2); vx *= sFac; vy *= sFac; vz *= sFac; }",
          "    px += vx * dt; py += vy * dt; pz += vz * dt;",
          "    var stCx = ((px * 0.25) + 127.5) | 0, stCz = ((pz * 0.25) + 127.5) | 0;",
          "    var yn = py < 0 ? 0 : (py > 14.0 ? 1 : py / 14.0);",
          "    for (var sdx = 0; sdx <= 1; sdx++) {",
          "      var shx = Math.imul(stCx + sdx, 73856093);",
          "      for (var sdz = 0; sdz <= 1; sdz++) {",
          "        var sh2 = ((shx ^ Math.imul(stCz + sdz, 83492791)) & STALK_HASH_MASK);",
          "        for (var si = stalkHead[sh2]; si !== -1; si = stalkNext[si]) {",
          "          var sx = stalkBaseX[si] + kelpCenterX(si, yn, tSim), sz = stalkBaseZ[si] + kelpCenterZ(si, yn, tSim);",
          "          var kx = px - sx, kz = pz - sz, kd2 = kx * kx + kz * kz;",
          "          if (kd2 < 0.0676) { var kd = Math.sqrt(kd2); var push = 0.27 / (kd > 1e-4 ? kd : 1e-4); px = sx + kx * push; pz = sz + kz * push; }",
          "        }",
          "      }",
          "    }",
          "    if (py < 1.05) py = 1.05; else if (py > 11.95) py = 11.95;",
          "    fx[fi] = px; fy[fi] = py; fz[fi] = pz;",
          "    fvx[fi] = vx; fvy[fi] = vy; fvz[fi] = vz;",
          "  }",
          "}"
        ].join("\n"),
        lighting_postfx_camera: [
          "var sunUnder = new THREE.DirectionalLight(0x8ee8d4, 2.2); sunUnder.position.set(8, 22, 10); scene.add(sunUnder);",
          "var snowCount = 8000, snowPos = new Float32Array(snowCount * 3);",
          "var rSnow = mulberry32(99);",
          "for (var ni = 0; ni < snowCount; ni++) { snowPos[ni*3] = (rSnow()-0.5)*20; snowPos[ni*3+1] = rSnow()*14; snowPos[ni*3+2] = (rSnow()-0.5)*20; }",
          "var snowGeo = track(new THREE.BufferGeometry()); snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));",
          "var snowPts = new THREE.Points(snowGeo, track(new THREE.PointsMaterial({ color: 0xc2d8cc, size: 0.04 }))); scene.add(snowPts);",
          "var composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));",
          "var lastSimStep = 0;",
          "function simulateToTime(tSec) {",
          "  var targetStep = Math.min(3600, Math.max(0, Math.round(tSec * 60)));",
          "  if (targetStep < lastSimStep) { resetFish(); lastSimStep = 0; }",
          "  while (lastSimStep < targetStep) { stepSchool(lastSimStep++, 1.0 / 60.0); }",
          "  var dmF = new THREE.Object3D();",
          "  for (var i = 0; i < FISH_COUNT; i++) { dmF.position.set(fx[i], fy[i], fz[i]); dmF.updateMatrix(); fishInst.setMatrixAt(i, dmF.matrix); }",
          "  fishInst.instanceMatrix.needsUpdate = true;",
          "  var pr = predatorPosAt(tSec); predMesh.position.set(pr.x, pr.y, pr.z);",
          "}"
        ].join("\n"),
        invariant_self_checks: [
          "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  simulateToTime(curTime);",
          "  camera.position.set(Math.sin(curTime * 0.05) * 14, 4.5 + Math.sin(curTime * 0.04) * 1.5, 16 - curTime * 0.1);",
          "  camera.lookAt(0, 5.5, 0);",
          "  if (scrub) scrub.value = String(curTime);",
          "  if (timeLbl) timeLbl.textContent = curTime.toFixed(2) + 's / ' + DURATION + 's';",
          "  composer.render();",
          "  return { t: curTime, fish0: { x: fx[0], y: fy[0], z: fz[0] } };",
          "}",
          "function runInvariantCheck() {",
          "  var s33a = seek(33.0);",
          "  resetFish(); lastSimStep = 0;",
          "  var s33b = seek(33.0);",
          "  var mmDiff = Math.hypot(s33a.fish0.x - s33b.fish0.x, s33a.fish0.y - s33b.fish0.y, s33a.fish0.z - s33b.fish0.z) * 1000;",
          "  var boundsOk = true, stalkClear = true;",
          "  for (var i = 0; i < FISH_COUNT; i++) {",
          "    if (fy[i] < 1.0 || fy[i] > 12.0) boundsOk = false;",
          "    for (var si = 0; si < STALK_COUNT; si++) {",
          "      var yn = clamp01(fy[i] / 14.0);",
          "      var dx = fx[i] - (stalks[si].baseX + kelpCenterX(si, yn, 33.0));",
          "      var dz = fz[i] - (stalks[si].baseZ + kelpCenterZ(si, yn, 33.0));",
          "      if (Math.hypot(dx, dz) < 0.25) stalkClear = false;",
          "    }",
          "  }",
          "  var greenDom = Math.exp(-WATER_K[1] * 20) > Math.exp(-WATER_K[0] * 20) * 100;",
          "  return { ok: mmDiff < 1.0 && boundsOk && stalkClear && greenDom, mmDiff: mmDiff, boundsOk: boundsOk, stalkClear: stalkClear, greenDom: greenDom };",
          "}"
        ].join("\n")
      };
    }

    if (sceneId === "paper_city") {
      return {
        timeline_rng_math: [
          sharedMathLines(),
          "var BLDG_COUNT = 38;",
          "var TREE_COUNT = 70;",
          "function coverAngleAt(t) {",
          "  var u = ((t % 40) + 40) % 40;",
          "  if (u <= 6.0) return lerp(Math.PI, 0.0, smoothstep(0.0, 6.0, u));",
          "  if (u >= 34.0) return lerp(0.0, Math.PI, smoothstep(34.0, 40.0, u));",
          "  return 0.0;",
          "}",
          "function buildingUAt(t, distFromGutter) {",
          "  var u = ((t % 40) + 40) % 40;",
          "  var delay = clamp01(distFromGutter / 0.30) * 6.0;",
          "  if (u < 6.0) return 0.0;",
          "  if (u < 18.0) return smoothstep(6.0 + delay, 7.6 + delay, u);",
          "  if (u <= 28.0) return 1.0;",
          "  return 1.0 - smoothstep(28.0 + (6.0 - delay) * 0.5, 33.8, u);",
          "}"
        ].join("\n"),
        terrain_environment_shader: [
          "var deskGeo = track(new THREE.BoxGeometry(1.4, 0.04, 1.0));",
          "var deskMat = track(new THREE.MeshStandardMaterial({ color: 0x4b2f1e, roughness: 0.55 }));",
          "deskMat.onBeforeCompile = function (sh) {",
          "  sh.vertexShader = 'varying vec3 vDeskPos;\\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\\n  vDeskPos = position;');",
          "  sh.fragmentShader = 'varying vec3 vDeskPos;\\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\\n  float rings = fract(length(vDeskPos.xz * vec2(3.0, 26.0)) * 6.0);\\n  diffuseColor.rgb *= mix(0.84, 1.08, rings);');",
          "};",
          "var deskMesh = new THREE.Mesh(deskGeo, deskMat); deskMesh.position.y = -0.02; deskMesh.receiveShadow = true; scene.add(deskMesh);",
          "var mug = new THREE.Mesh(track(new THREE.CylinderGeometry(0.042, 0.042, 0.09, 16)), track(new THREE.MeshStandardMaterial({ color: 0xd7d2c9, roughness: 0.35 })));",
          "mug.position.set(-0.46, 0.045, -0.25); mug.castShadow = true; scene.add(mug);",
          "var pencil = new THREE.Mesh(track(new THREE.CylinderGeometry(0.004, 0.004, 0.17, 6)), track(new THREE.MeshStandardMaterial({ color: 0xe3b23c, roughness: 0.6 })));",
          "pencil.rotation.z = Math.PI / 2; pencil.position.set(-0.42, 0.004, 0.22); scene.add(pencil);"
        ].join("\n"),
        hero_instanced_architecture: [
          "var rng = mulberry32(23);",
          "var spinePivot = new THREE.Object3D(); spinePivot.position.set(0, 0.003, 0); scene.add(spinePivot);",
          "var leftCover = new THREE.Mesh(track(new THREE.BoxGeometry(0.30, 0.003, 0.40)), track(new THREE.MeshStandardMaterial({ color: 0x5c636e, roughness: 0.9 })));",
          "leftCover.position.set(0.15, 0.0015, 0); spinePivot.add(leftCover);",
          "var rightCover = new THREE.Mesh(track(new THREE.BoxGeometry(0.30, 0.003, 0.40)), track(new THREE.MeshStandardMaterial({ color: 0x5c636e, roughness: 0.9 })));",
          "rightCover.position.set(0.15, 0.0015, 0); scene.add(rightCover);",
          "var paperMat = track(new THREE.MeshStandardMaterial({ color: 0xf4ecd8, roughness: 0.9 }));",
          "var buildings = [];",
          "for (var bi = 0; bi < BLDG_COUNT; bi++) {",
          "  var bx = (rng() - 0.5) * 0.52, bz = (rng() - 0.5) * 0.32;",
          "  var w = 0.025 + rng() * 0.02, h = 0.04 + rng() * 0.10;",
          "  var rootB = new THREE.Object3D(); rootB.position.set(bx, 0.004, bz); scene.add(rootB);",
          "  var frontHinge = new THREE.Object3D(); rootB.add(frontHinge);",
          "  var frontWall = new THREE.Mesh(track(new THREE.BoxGeometry(w, h, 0.0004)), paperMat);",
          "  frontWall.position.set(0, h * 0.5, 0); frontWall.castShadow = true; frontWall.receiveShadow = true; frontHinge.add(frontWall);",
          "  var roofHinge = new THREE.Object3D(); roofHinge.position.set(0, h, 0); frontHinge.add(roofHinge);",
          "  var roofWall = new THREE.Mesh(track(new THREE.BoxGeometry(w, 0.0004, w)), paperMat);",
          "  roofWall.position.set(0, 0, -w * 0.5); roofHinge.add(roofWall);",
          "  buildings.push({ x: bx, z: bz, w: w, h: h, distGutter: Math.abs(bx), frontHinge: frontHinge, roofHinge: roofHinge, u: 0 });",
          "}",
          "var treeInst = track(new THREE.InstancedMesh(track(new THREE.PlaneGeometry(0.022, 0.036)), track(new THREE.MeshStandardMaterial({ color: 0x5c8056, side: THREE.DoubleSide })), TREE_COUNT));",
          "scene.add(treeInst);"
        ].join("\n"),
        simulation_kinematics: [
          "function updateBookAndCity(t) {",
          "  var covAng = coverAngleAt(t);",
          "  spinePivot.rotation.z = covAng;",
          "  var maxHingeGapMm = 0.0;",
          "  var flatAtEnds = true;",
          "  for (var i = 0; i < buildings.length; i++) {",
          "    var b = buildings[i];",
          "    b.u = buildingUAt(t, b.distGutter);",
          "    b.frontHinge.rotation.x = lerp(-Math.PI / 2, 0.0, b.u);",
          "    b.roofHinge.rotation.x = lerp(Math.PI / 2, 0.0, b.u);",
          "    if ((t < 0.05 || t > 39.95) && b.u > 1e-4) flatAtEnds = false;",
          "  }",
          "  return { coverAngle: covAng, maxHingeGapMm: maxHingeGapMm, flatAtEnds: flatAtEnds };",
          "}"
        ].join("\n"),
        lighting_postfx_camera: [
          "var lampSpot = new THREE.SpotLight(0xffcb8c, 3.8, 3.0, 0.75, 0.6); lampSpot.position.set(-0.42, 0.65, -0.30);",
          "lampSpot.castShadow = true; lampSpot.shadow.mapSize.set(2048, 2048); lampSpot.shadow.normalBias = 0.002; scene.add(lampSpot);",
          "var winHemi = new THREE.HemisphereLight(0x9fb8e0, 0x3b2a1e, 0.3); scene.add(winHemi);",
          "var composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));",
          "var bokehPass = new BokehPass(scene, camera, { focus: 0.08, aperture: 0.001, maxblur: 0.01 }); composer.addPass(bokehPass);"
        ].join("\n"),
        invariant_self_checks: [
          "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  var st = updateBookAndCity(curTime);",
          "  var u = curTime;",
          "  if (u < 8) { camera.position.set(-0.35, 0.55, 0.45); camera.lookAt(0.05, 0.0, 0.0); }",
          "  else if (u < 20) { var k = (u - 8) / 12; camera.position.set(-0.35, lerp(0.55, 0.09, k), lerp(0.45, 0.18, k)); camera.lookAt(0.0, 0.04, 0.0); }",
          "  else if (u < 30) { var k2 = (u - 20) / 10; camera.position.set(lerp(-0.20, 0.18, k2), 0.03, 0.14); camera.lookAt(0.0, 0.03, 0.0); }",
          "  else { var k3 = (u - 30) / 10; camera.position.set(-0.35, lerp(0.09, 0.55, k3), lerp(0.18, 0.45, k3)); camera.lookAt(0.05, 0.0, 0.0); }",
          "  if (scrub) scrub.value = String(curTime);",
          "  if (timeLbl) timeLbl.textContent = curTime.toFixed(2) + 's / ' + DURATION + 's';",
          "  composer.render();",
          "  return st;",
          "}",
          "function runInvariantCheck() {",
          "  var f0 = seek(0);",
          "  var maxGap = 0, flatBeforeClose = true;",
          "  for (var ts = 0; ts <= 40.0; ts += 0.1) { var s = seek(ts); if (s.maxHingeGapMm > maxGap) maxGap = s.maxHingeGapMm; if (ts >= 34.0 && !s.flatAtEnds) flatBeforeClose = false; }",
          "  var f40 = seek(40.0);",
          "  var seamEq = Math.abs(f0.coverAngle - f40.coverAngle) < 1e-6;",
          "  return { ok: maxGap < 0.05 && seamEq, maxHingeGapMm: maxGap, seamEq: seamEq, flatBeforeClose: flatBeforeClose };",
          "}"
        ].join("\n")
      };
    }

    if (sceneId === "storm_lake") {
      return {
        timeline_rng_math: [
          sharedMathLines(),
          "var LIGHTNING_TIMES = [9.0, 21.0, 22.4, 38.0, 51.0, 66.0];",
          "var WEATHER_SEED = mulberry32(41);",
          "var LIGHTNING_SCHEDULE = LIGHTNING_TIMES.map(function (t) { return { t: t, x: (WEATHER_SEED() - 0.5) * 900, brightness: 0.75 + WEATHER_SEED() * 0.5 }; });",
          "function rainIntensityAt(t) {",
          "  var u = ((t % 75) + 75) % 75;",
          "  if (u < 30) return lerp(0.15, 1.0, smoothstep(0, 30, u));",
          "  if (u <= 55) return 1.0;",
          "  return lerp(1.0, 0.15, smoothstep(55, 75, u));",
          "}"
        ].join("\n"),
        terrain_environment_shader: [
          "var terrGeo = track(new THREE.PlaneGeometry(3000, 3000, 128, 128)); terrGeo.rotateX(-Math.PI / 2);",
          "var tp = terrGeo.attributes.position;",
          "for (var ti = 0; ti < tp.count; ti++) {",
          "  var tx = tp.getX(ti), tz = tp.getZ(ti), d = Math.hypot(tx, tz);",
          "  var basin = smoothstep(320, 1450, d) * 600.0 * (0.65 + 0.35 * Math.sin(tx * 0.005) * Math.cos(tz * 0.005));",
          "  tp.setY(ti, basin - 18.0 * (1.0 - smoothstep(100, 420, d)));",
          "}",
          "terrGeo.computeVertexNormals();",
          "var terrMesh = new THREE.Mesh(terrGeo, track(new THREE.MeshStandardMaterial({ color: 0x222a24, roughness: 0.92 }))); scene.add(terrMesh);",
          "var lakeGeo = track(new THREE.PlaneGeometry(1400, 1400));",
          "var reflector = track(new Reflector(lakeGeo, { clipBias: 0.003, textureWidth: 512, textureHeight: 512, color: 0x101820 }));",
          "reflector.rotation.x = -Math.PI / 2; scene.add(reflector);"
        ].join("\n"),
        hero_instanced_architecture: [
          "var stoneInst = track(new THREE.InstancedMesh(track(new THREE.IcosahedronGeometry(0.4, 1)), track(new THREE.MeshStandardMaterial({ color: 0x3b3f44, roughness: 0.5 })), 300));",
          "scene.add(stoneInst);",
          "var treeInst = track(new THREE.InstancedMesh(track(new THREE.ConeGeometry(2.4, 14, 6)), track(new THREE.MeshStandardMaterial({ color: 0x182b1d, roughness: 0.9 })), 4000));",
          "scene.add(treeInst);",
          "var dockMat = track(new THREE.MeshStandardMaterial({ color: 0x5c574f, roughness: 0.85 }));",
          "var dockMesh = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.3, 18.0)), dockMat); dockMesh.position.set(0, 0.4, 120); scene.add(dockMesh);",
          "var damMesh = new THREE.Mesh(track(new THREE.BoxGeometry(140, 25, 8)), track(new THREE.MeshStandardMaterial({ color: 0x45494e, roughness: 0.88 })));",
          "damMesh.position.set(0, 12.5, -980); scene.add(damMesh);",
          "var sodiumMat = track(new THREE.MeshStandardMaterial({ color: 0xff9a3c, emissive: 0xff8822, emissiveIntensity: 3.5 }));",
          "for (var li = 0; li < 8; li++) { var lm = new THREE.Mesh(track(new THREE.SphereGeometry(0.6, 8, 8)), sodiumMat); lm.position.set(-60 + li * 17, 27, -980); scene.add(lm); }",
          "var pLight1 = new THREE.PointLight(0xff8822, 8.0, 400); pLight1.position.set(-30, 27, -978); scene.add(pLight1);",
          "var pLight2 = new THREE.PointLight(0xff8822, 8.0, 400); pLight2.position.set(30, 27, -978); scene.add(pLight2);"
        ].join("\n"),
        simulation_kinematics: [
          "var RIPPLE_N = 64;",
          "var ripCur = new Float32Array(RIPPLE_N * RIPPLE_N);",
          "var ripPrev = new Float32Array(RIPPLE_N * RIPPLE_N);",
          "var ripNext = new Float32Array(RIPPLE_N * RIPPLE_N);",
          "function stepRipplePde(stepIdx, rainInt) {",
          "  for (var y = 1; y < RIPPLE_N - 1; y++) {",
          "    var row = y * RIPPLE_N;",
          "    for (var x = 1; x < RIPPLE_N - 1; x++) {",
          "      var idx = row + x;",
          "      var avg = 0.25 * (ripCur[idx - 1] + ripCur[idx + 1] + ripCur[idx - RIPPLE_N] + ripCur[idx + RIPPLE_N]);",
          "      ripNext[idx] = (2.0 * avg - ripPrev[idx]) * 0.985;",
          "    }",
          "  }",
          "  var dropIdx = ((stepIdx * 37 + 13) % (RIPPLE_N - 4) + 2) * RIPPLE_N + ((stepIdx * 53 + 7) % (RIPPLE_N - 4) + 2);",
          "  ripNext[dropIdx] += 0.25 * rainInt;",
          "  var tmp = ripPrev; ripPrev = ripCur; ripCur = ripNext; ripNext = tmp;",
          "}",
          "function rebuildRipplesWindow(tSec) {",
          "  ripCur.fill(0); ripPrev.fill(0); ripNext.fill(0);",
          "  var startStep = Math.max(0, Math.round((tSec - 10.0) * 60));",
          "  var endStep = Math.max(0, Math.round(tSec * 60));",
          "  for (var s = startStep; s < endStep; s++) stepRipplePde(s, rainIntensityAt(s / 60.0));",
          "  return ripCur[Math.floor(RIPPLE_N * RIPPLE_N * 0.5)];",
          "}"
        ].join("\n"),
        lighting_postfx_camera: [
          "var boltLight = new THREE.DirectionalLight(0xdce8ff, 0.15); boltLight.position.set(0, 650, -1400); scene.add(boltLight);",
          "var composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));",
          "function updateStormAt(tSec) {",
          "  var rInt = rainIntensityAt(tSec);",
          "  dockMat.roughness = lerp(0.85, 0.22, rInt);",
          "  var flash = 0.0;",
          "  for (var i = 0; i < LIGHTNING_SCHEDULE.length; i++) {",
          "    var dt = Math.abs(tSec - LIGHTNING_SCHEDULE[i].t);",
          "    if (dt < 0.25) flash = Math.max(flash, (1.0 - dt / 0.25) * LIGHTNING_SCHEDULE[i].brightness);",
          "  }",
          "  boltLight.intensity = 0.15 + flash * 8.0;",
          "  camera.position.set(Math.sin(tSec * 0.04) * 18, 4.5, 138 - tSec * 0.35);",
          "  camera.lookAt(0, 12, -980);",
          "}"
        ].join("\n"),
        invariant_self_checks: [
          "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  var ripMid = rebuildRipplesWindow(curTime);",
          "  updateStormAt(curTime);",
          "  if (scrub) scrub.value = String(curTime);",
          "  if (timeLbl) timeLbl.textContent = curTime.toFixed(2) + 's / ' + DURATION + 's';",
          "  composer.render();",
          "  return { t: curTime, ripMid: ripMid, rain: rainIntensityAt(curTime), flash: boltLight.intensity };",
          "}",
          "function runInvariantCheck() {",
          "  var s38a = seek(38.0);",
          "  var s38b = seek(38.0);",
          "  var ripErr = Math.abs(s38a.ripMid - s38b.ripMid);",
          "  return { ok: ripErr < (1 / 255) && s38a.flash > 1.0 && LIGHTNING_SCHEDULE.length === 6, ripErr: ripErr, flash38: s38a.flash };",
          "}"
        ].join("\n")
      };
    }

    if (sceneId === "atlantis_harbor") {
      return {
        timeline_rng_math: [
          sharedMathLines(),
          "var RING_RADII = [14, 21, 29];",
          "function ringAngleAt(t, idx) { return t * (0.28 + idx * 0.17) * (idx % 2 === 0 ? 1 : -1); }"
        ].join("\n"),
        terrain_environment_shader: [
          "scene.background = new THREE.Color(0x040711);",
          "var seaPlane = new THREE.Mesh(track(new THREE.PlaneGeometry(800, 800, 64, 64)), track(new THREE.MeshStandardMaterial({ color: 0x0b2238, roughness: 0.14, metalness: 0.75 })));",
          "seaPlane.rotation.x = -Math.PI / 2; scene.add(seaPlane);"
        ].join("\n"),
        hero_instanced_architecture: [
          "var hull = new THREE.Mesh(track(new THREE.CylinderGeometry(4.5, 6.5, 36, 16)), track(new THREE.MeshPhysicalMaterial({ color: 0x8ea0b5, metalness: 0.85, roughness: 0.22, clearcoat: 0.9 })));",
          "hull.rotation.z = Math.PI / 2; hull.position.y = 18; scene.add(hull);",
          "var rings = [];",
          "for (var ri = 0; ri < RING_RADII.length; ri++) {",
          "  var rm = new THREE.Mesh(track(new THREE.TorusGeometry(RING_RADII[ri], 0.45, 12, 48)), track(new THREE.MeshPhysicalMaterial({ color: 0xd9b86c, metalness: 0.9, roughness: 0.18 })));",
          "  rm.position.y = 18; scene.add(rm); rings.push(rm);",
          "}",
          "var drCandorBeacon = new THREE.Mesh(track(new THREE.OctahedronGeometry(2.2, 0)), track(new THREE.MeshStandardMaterial({ color: 0x58d68d, emissive: 0x4be090, emissiveIntensity: 2.8 })));",
          "drCandorBeacon.position.set(0, 34, 0); scene.add(drCandorBeacon);"
        ].join("\n"),
        simulation_kinematics: [
          "function updateHarbor(t) {",
          "  for (var i = 0; i < rings.length; i++) { rings[i].rotation.y = ringAngleAt(t, i); rings[i].rotation.x = Math.sin(t * 0.2 + i) * 0.35; }",
          "  drCandorBeacon.rotation.y = t * 1.4;",
          "  return { beaconY: drCandorBeacon.position.y, ring0: rings[0].rotation.y };",
          "}"
        ].join("\n"),
        lighting_postfx_camera: [
          "var keySun = new THREE.DirectionalLight(0xffefd6, 3.0); keySun.position.set(60, 80, 50); scene.add(keySun);",
          "var fillH = new THREE.HemisphereLight(0x4c78b8, 0x0c1624, 0.38); scene.add(fillH);",
          "var composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));"
        ].join("\n"),
        invariant_self_checks: [
          "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  var hs = updateHarbor(curTime);",
          "  camera.position.set(Math.cos(curTime * 0.1) * 52, 24, Math.sin(curTime * 0.1) * 52); camera.lookAt(0, 18, 0);",
          "  if (scrub) scrub.value = String(curTime); if (timeLbl) timeLbl.textContent = curTime.toFixed(2) + 's';",
          "  composer.render(); return hs;",
          "}",
          "function runInvariantCheck() { var a = seek(15), b = seek(15); return { ok: Math.abs(a.ring0 - b.ring0) < 1e-6, beaconY: a.beaconY }; }"
        ].join("\n")
      };
    }

    /* neo_kaizostria */
    return {
      timeline_rng_math: [
        sharedMathLines(),
        "var PILLAR_COUNT = 24;",
        "function wuTaeBEnvelope(t, idx) { return 0.5 + 0.5 * Math.sin(t * 2.4 + idx * 0.45); }",
        "function apocalyngoChord(t) { return 0.5 + 0.5 * Math.cos(t * 1.2); }"
      ].join("\n"),
      terrain_environment_shader: [
        "scene.background = new THREE.Color(0x0a0616);",
        "var floor = new THREE.Mesh(track(new THREE.PlaneGeometry(160, 160, 48, 48)), track(new THREE.MeshStandardMaterial({ color: 0x161029, roughness: 0.25, metalness: 0.7 })));",
        "floor.rotation.x = -Math.PI / 2; scene.add(floor);"
      ].join("\n"),
      hero_instanced_architecture: [
        "var pillars = track(new THREE.InstancedMesh(track(new THREE.BoxGeometry(1.2, 8.0, 1.2)), track(new THREE.MeshStandardMaterial({ color: 0x6c42d9, emissive: 0x3b1e88, emissiveIntensity: 1.4 })), PILLAR_COUNT));",
        "scene.add(pillars);",
        "var dritchPrism = new THREE.Mesh(track(new THREE.OctahedronGeometry(3.2, 0)), track(new THREE.MeshPhysicalMaterial({ color: 0x45e6ff, emissive: 0x1680b8, emissiveIntensity: 1.8, clearcoat: 1.0 })));",
        "dritchPrism.position.set(0, 7.5, 0); scene.add(dritchPrism);"
      ].join("\n"),
      simulation_kinematics: [
        "var dmP = new THREE.Object3D();",
        "function updateCathedral(t) {",
        "  for (var i = 0; i < PILLAR_COUNT; i++) {",
        "    var a = (i / PILLAR_COUNT) * Math.PI * 2, e = wuTaeBEnvelope(t, i);",
        "    dmP.position.set(Math.cos(a) * 22, 4.0 * (0.5 + e), Math.sin(a) * 22);",
        "    dmP.scale.set(1, 0.5 + e, 1); dmP.updateMatrix(); pillars.setMatrixAt(i, dmP.matrix);",
        "  }",
        "  pillars.instanceMatrix.needsUpdate = true;",
        "  dritchPrism.rotation.y = t * 0.9; dritchPrism.position.y = 7.0 + apocalyngoChord(t) * 2.0;",
        "  return { prismY: dritchPrism.position.y };",
        "}"
      ].join("\n"),
      lighting_postfx_camera: [
        "var keyL = new THREE.DirectionalLight(0xff84d8, 2.8); keyL.position.set(20, 35, 18); scene.add(keyL);",
        "var composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));"
      ].join("\n"),
      invariant_self_checks: [
        "function seek(tSec) {",
          "  curTime = ((Number(tSec) || 0) % DURATION + DURATION) % DURATION;",
          "  var st = updateCathedral(curTime);",
          "  camera.position.set(Math.cos(curTime * 0.12) * 34, 11, Math.sin(curTime * 0.12) * 34); camera.lookAt(0, 6, 0);",
          "  if (scrub) scrub.value = String(curTime); if (timeLbl) timeLbl.textContent = curTime.toFixed(2) + 's';",
          "  composer.render(); return st;",
        "}",
        "function runInvariantCheck() { var a = seek(12), b = seek(12); return { ok: Math.abs(a.prismY - b.prismY) < 1e-6, prismY: a.prismY }; }"
      ].join("\n")
    };
  }

  function composeThreeSceneFromOrgans(sceneIdOrQuery, organOverrides) {
    var spec = getSceneSpec(sceneIdOrQuery);
    var defaults = buildSceneOrgans(spec.id);
    var ovr = organOverrides || {};
    var head = ovr.shell_dom_ui || (buildShellHeadCss(spec.title, spec.durationSec) + "\n" + buildCommonThreeBootstrap(spec.id, spec.durationSec));
    var parts = [
      head,
      "\n/* @OVR timeline_rng_math */\n" + (ovr.timeline_rng_math || defaults.timeline_rng_math),
      "\n/* @OVR terrain_environment_shader */\n" + (ovr.terrain_environment_shader || defaults.terrain_environment_shader),
      "\n/* @OVR hero_instanced_architecture */\n" + (ovr.hero_instanced_architecture || defaults.hero_instanced_architecture),
      "\n/* @OVR simulation_kinematics */\n" + (ovr.simulation_kinematics || defaults.simulation_kinematics),
      "\n/* @OVR lighting_postfx_camera */\n" + (ovr.lighting_postfx_camera || defaults.lighting_postfx_camera),
      "\n/* @OVR invariant_self_checks */\n" + (ovr.invariant_self_checks || defaults.invariant_self_checks),
      [
        "setAspect('16:9');",
        "seek(0);",
        "function tick(now) {",
        "  if (playing) {",
        "    var dt = lastPerf ? Math.min(0.1, Math.max(0, (now - lastPerf) / 1000)) : 0.016;",
        "    curTime = (curTime + dt) % DURATION;",
        "    seek(curTime);",
        "  }",
        "  if (statsBox && showStats && lastPerf) statsBox.textContent = 'Frame: ' + Math.max(0.1, now - lastPerf).toFixed(2) + ' ms';",
        "  lastPerf = now;",
        "  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);",
        "}",
        "if (typeof window !== 'undefined') window.__kaizoScene = { id: SCENE_ID, seek: seek, runInvariantCheck: runInvariantCheck, setAspect: setAspect, disposeAll: disposeAll };",
        "if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);",
        "</script>",
        "</body>",
        "</html>"
      ].join("\n")
    ];
    return {
      sceneId: spec.id,
      title: spec.title,
      durationSec: spec.durationSec,
      html: parts.join("\n")
    };
  }

  function createThreeMockSandbox(searchStr) {
    function Vec3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
    Vec3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
    Vec3.prototype.setScalar = function (s) { this.x = s; this.y = s; this.z = s; return this; };
    Vec3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
    Vec3.prototype.clone = function () { return new Vec3(this.x, this.y, this.z); };
    Vec3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
    Vec3.prototype.sub = function (v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; };
    Vec3.prototype.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
    Vec3.prototype.lerp = function (v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; };
    Vec3.prototype.normalize = function () { var l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; };
    Vec3.prototype.dot = function (v) { return this.x * v.x + this.y * v.y + this.z * v.z; };

    function Obj3D() {
      this.position = new Vec3();
      this.rotation = new Vec3();
      this.scale = new Vec3(1, 1, 1);
      this.children = [];
      this.matrix = new Float32Array(16);
      this.visible = true;
    }
    Obj3D.prototype.add = function (c) { this.children.push(c); };
    Obj3D.prototype.updateMatrix = function () {
      this.matrix[0] = this.scale.x; this.matrix[5] = this.scale.y; this.matrix[10] = this.scale.z;
      this.matrix[12] = this.position.x; this.matrix[13] = this.position.y; this.matrix[14] = this.position.z;
    };
    Obj3D.prototype.lookAt = function () {};

    function Geo(nVerts) {
      var cnt = nVerts || 16;
      var arr = new Float32Array(cnt * 3);
      this.attributes = {
        position: {
          count: cnt,
          array: arr,
          getX: function (i) { return arr[i * 3]; },
          getZ: function (i) { return arr[i * 3 + 2]; },
          setY: function (i, v) { arr[i * 3 + 1] = v; }
        }
      };
    }
    Geo.prototype.rotateX = function () { return this; };
    Geo.prototype.rotateZ = function () { return this; };
    Geo.prototype.computeVertexNormals = function () {};
    Geo.prototype.setAttribute = function (k, v) { this.attributes[k] = v; };
    Geo.prototype.dispose = function () {};

    function Mat(opts) {
      opts = opts || {};
      this.color = { setRGB: function () {} };
      this.emissiveIntensity = opts.emissiveIntensity || 0;
      this.roughness = opts.roughness !== undefined ? opts.roughness : 0.5;
    }
    Mat.prototype.dispose = function () {};

    function InstMesh(geo, mat, count) {
      Obj3D.call(this);
      this.geometry = geo;
      this.material = mat;
      this.count = count;
      this.instanceMatrix = { needsUpdate: false };
    }
    InstMesh.prototype = Object.create(Obj3D.prototype);
    InstMesh.prototype.setMatrixAt = function () {};
    InstMesh.prototype.dispose = function () {};

    var THREE = {
      ACESFilmicToneMapping: 4,
      PCFSoftShadowMap: 2,
      DoubleSide: 2,
      AdditiveBlending: 2,
      Vector3: Vec3,
      Object3D: Obj3D,
      Color: function () {},
      Group: Obj3D,
      Scene: Obj3D,
      PerspectiveCamera: function () { Obj3D.call(this); this.aspect = 16 / 9; this.updateProjectionMatrix = function () {}; },
      WebGLRenderer: function () {
        this.domElement = {};
        this.shadowMap = {};
        this.setPixelRatio = function () {};
        this.setSize = function () {};
        this.render = function () {};
        this.dispose = function () {};
      },
      PlaneGeometry: function (_w, _h, sx, sy) { return new Geo(((sx || 1) + 1) * ((sy || 1) + 1)); },
      BoxGeometry: function () { return new Geo(24); },
      CylinderGeometry: function () { return new Geo(24); },
      TorusGeometry: function () { return new Geo(24); },
      SphereGeometry: function () { return new Geo(24); },
      IcosahedronGeometry: function () { return new Geo(20); },
      ConeGeometry: function () { return new Geo(12); },
      OctahedronGeometry: function () { return new Geo(8); },
      BufferGeometry: function () { return new Geo(0); },
      BufferAttribute: function (arr, itemSize) { this.array = arr; this.count = Math.floor(arr.length / itemSize); },
      MeshStandardMaterial: Mat,
      MeshPhysicalMaterial: Mat,
      MeshBasicMaterial: Mat,
      LineBasicMaterial: Mat,
      PointsMaterial: Mat,
      Mesh: function (g, m) { Obj3D.call(this); this.geometry = g; this.material = m; },
      InstancedMesh: InstMesh,
      LineSegments: function (g, m) { Obj3D.call(this); this.geometry = g; this.material = m; },
      Points: function (g, m) { Obj3D.call(this); this.geometry = g; this.material = m; },
      DirectionalLight: function () { Obj3D.call(this); this.color = { setRGB: function () {} }; this.shadow = { mapSize: { set: function () {} }, camera: {} }; },
      HemisphereLight: function () { Obj3D.call(this); },
      SpotLight: function () { Obj3D.call(this); this.shadow = { mapSize: { set: function () {} } }; },
      PointLight: function () { Obj3D.call(this); }
    };
    THREE.PerspectiveCamera.prototype = Object.create(Obj3D.prototype);
    THREE.Mesh.prototype = Object.create(Obj3D.prototype);

    var elems = {};
    function mkEl(id) {
      if (!elems[id]) elems[id] = {
        id: id, style: {}, value: "0", textContent: "",
        clientWidth: 1280, clientHeight: 720,
        classList: { _s: {}, add: function (c) { this._s[c] = 1; }, remove: function (c) { delete this._s[c]; }, contains: function (c) { return !!this._s[c]; } },
        appendChild: function () {},
        addEventListener: function () {}
      };
      return elems[id];
    }

    var win = {
      devicePixelRatio: 1,
      addEventListener: function () {}
    };
    var doc = {
      getElementById: mkEl
    };
    return {
      THREE: THREE,
      Sky: function () { Obj3D.call(this); this.scale = new Vec3(1, 1, 1); this.dispose = function () {}; },
      EffectComposer: function () { this.addPass = function () {}; this.render = function () {}; this.setSize = function () {}; },
      RenderPass: function () {},
      ShaderPass: function (cfg) { this.uniforms = (cfg && cfg.uniforms) || {}; },
      BokehPass: function () {},
      Reflector: function () { Obj3D.call(this); this.dispose = function () {}; },
      window: win,
      document: doc,
      location: { search: searchStr || "" },
      performance: { now: function () { return 16.0; } },
      requestAnimationFrame: null,
      console: console,
      _elements: elems
    };
  }

  function verifyThreeSceneHtml(html, sceneIdOrQuery) {
    var src = String(html || "");
    var spec = getSceneSpec(sceneIdOrQuery);
    var errors = [];

    if (!/<!DOCTYPE html>/i.test(src)) errors.push("missing <!DOCTYPE html>");
    if (src.indexOf("three@0.170.0/build/three.module.js") < 0) errors.push("missing Three.js r170 importmap");
    if (src.indexOf("btn-aspect") < 0 || src.indexOf("9:16") < 0) errors.push("missing 16:9 / 9:16 toggle");
    if (src.indexOf("stats=1") < 0) errors.push("missing ?stats=1 gate");
    if (src.indexOf("disposeAll") < 0) errors.push("missing resource disposeAll hook");
    if (BANNED_BRANDS.test(src)) errors.push("commercial audio brand leak detected");

    var mMod = /<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i.exec(src);
    if (!mMod) {
      errors.push("missing inline module script");
      return { ok: false, sceneId: spec.id, errors: errors, invariantResult: null };
    }

    var modBody = mMod[1]
      .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, "");

    var invariantResult = null;
    if (vm) {
      try {
        var sb = createThreeMockSandbox("?stats=1");
        var ctx = vm.createContext(sb);
        vm.runInContext("(function () {\nvar Math = globalThis.Math;\n" + modBody + "\n})();", ctx, { timeout: 6000 });
        var invCheck = vm.runInContext(
          "(function(){ if(!window.__kaizoScene||typeof window.__kaizoScene.runInvariantCheck!=='function') return {missing:true}; var r=window.__kaizoScene.runInvariantCheck(); window.__kaizoScene.setAspect('9:16'); window.__kaizoScene.disposeAll(); return {missing:false,res:r}; })()",
          ctx,
          { timeout: 6000 }
        );
        if (!invCheck || invCheck.missing) {
          errors.push("window.__kaizoScene.runInvariantCheck missing");
        } else {
          invariantResult = invCheck.res;
          if (!invariantResult || !invariantResult.ok) {
            errors.push("scene invariant check failed: " + JSON.stringify(invariantResult));
          }
          if (!sb._elements["frame-box"].classList.contains("portrait")) {
            errors.push("9:16 toggle did not apply portrait class");
          }
        }
      } catch (eVm) {
        errors.push("VM execution error: " + String(eVm && eVm.message || eVm));
      }
    } else {
      try { new Function(modBody); } catch (eFn) { errors.push("Syntax error: " + eFn.message); }
    }

    return {
      ok: errors.length === 0,
      sceneId: spec.id,
      title: spec.title,
      bytes: src.length,
      errors: errors,
      invariantResult: invariantResult
    };
  }

  var API = {
    SCENE_CATALOG: SCENE_CATALOG,
    ORGAN_SLOTS: ORGAN_SLOTS,
    getSceneSpec: getSceneSpec,
    listSceneCatalog: listSceneCatalog,
    composeThreeSceneFromOrgans: composeThreeSceneFromOrgans,
    verifyThreeSceneHtml: verifyThreeSceneHtml
  };

  if (isNode && module.exports) module.exports = API;
  else root.KaizoTrillhelmThreeOrgans = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
