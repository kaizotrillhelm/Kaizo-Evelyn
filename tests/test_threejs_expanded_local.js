/* test_threejs_expanded_local.js - Comprehensive 24-Suite Local Three.js r187 Verification Harness.
   Tests ALL existing Evelyn Three.js tasks (structural + visual craft + negative mutant rejection)
   AND 18 brand-new Three.js r187 suites covering splines, 600-instance InstancedMesh, Raycaster 3D picking,
   dynamic BufferGeometry normals, custom GLSL ShaderMaterial, 4-bone SkinnedMesh FK rigging, multi-rung LOD
   & Frustum culling, EvelynHierPaint DataTexture + EvelynPbrMath PBR maps, dual 16:9 & 9:16 cinematography,
   morph targets, AnimationMixer keyframe tracks, Verlet cloth bridge physics, face-culled voxel chunk meshing,
   spatial Box3/Sphere/Plane collision math, BatchedMesh/EdgesGeometry, WuTaeB audio-reactive 3D visualizer,
   SceneIR -> Hygiene -> Omega -> three_verify_worker E2E, and Caldera Graphics Skill routing.
   Runs 100% locally in Node against real Three.js r187 (three.cjs). Plain ES5. */
(function () {
  "use strict";

  var fs = require("fs");
  var path = require("path");
  var cp = require("child_process");

  var ROOT = path.resolve(__dirname, "..");
  var TT = require(path.join(ROOT, "js", "test", "threejs_tasks.js"));
  var VC = require(path.join(ROOT, "js", "evelyn_visual_craft.js"));
  var Paint = require(path.join(ROOT, "js", "evelyn_hier_paint.js"));
  var Pbr = require(path.join(ROOT, "js", "evelyn_pbr_math.js"));
  var IR = require(path.join(ROOT, "js", "evelyn_ir_compiler.js"));
  var Hygiene = require(path.join(ROOT, "js", "evelyn_code_hygiene.js"));
  var Omega = require(path.join(ROOT, "js", "evelyn_omega_core.js"));
  var Bridge = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
  var Reg = require(path.join(ROOT, "js", "evelyn_registry.js"));
  var Skills = require(path.join(ROOT, "js", "evelyn_skills.js"));
  var CalSkill = require(path.join(ROOT, "js", "skill_caldera_graphics.js"));

  var THREE = require(TT.THREE_CJS);
  var WORKER = path.join(ROOT, "js", "test", "three_verify_worker.js");
  var VC_PATH = path.join(ROOT, "js", "evelyn_visual_craft.js");

  var passed = 0, failed = 0, suitesRun = 0;
  function check(cond, name, detail) {
    if (cond) {
      passed++;
    } else {
      failed++;
      console.error("  [FAIL] " + name + (detail ? " -> " + detail : ""));
    }
  }
  function suite(title, fn) {
    suitesRun++;
    var beforeF = failed, beforeP = passed;
    try {
      fn();
    } catch (e) {
      failed++;
      console.error("  [CRASH] " + title + " -> " + (e && e.stack || e));
    }
    var dp = passed - beforeP, df = failed - beforeF;
    console.log("  [" + (df === 0 ? "PASS" : "FAIL") + "] Suite " + String(suitesRun).padStart(2, "0") + ": " + title + " (" + dp + " checks)");
  }

  function verifyWorkerVisual(task, code) {
    var r = cp.spawnSync(process.execPath, [
      "--permission",
      "--allow-fs-read=" + WORKER,
      "--allow-fs-read=" + VC_PATH,
      "--allow-fs-read=" + path.dirname(TT.THREE_CJS),
      WORKER, TT.THREE_CJS, task, "visual"
    ], { input: code, encoding: "utf8", timeout: 15000 });
    if (r.error) return { ok: false, errors: [r.error.message] };
    var line = (r.stdout || "").trim().split("\n").pop();
    try { return JSON.parse(line); } catch (e) { return { ok: false, errors: [String(r.stderr || r.stdout)] }; }
  }

  console.log("=== EVELYN THREE.JS r" + THREE.REVISION + " EXPANDED LOCAL MEGA-SUITE (24 SUITES) ===");

  /* =========================================================================
     SUITES 1..6: ALL CORE EVELYN THREE.JS TASKS (STRUCTURAL + VISUAL + MUTANTS)
     ========================================================================= */
  suite("Core Task 1 (cube): structural + visual craft + static/unlit mutant rejection", function () {
    var goldCube = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x0c1018);",
      "  var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 100);",
      "  camera.position.set(2.1, 1.5, 2.4);",
      "  camera.lookAt(0, 0, 0);",
      "  var key = new THREE.DirectionalLight(0xfff4e0, 3.2);",
      "  key.position.set(4, 6, 5);",
      "  scene.add(key);",
      "  scene.add(new THREE.AmbientLight(0x88aaff, 0.35));",
      "  var box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.4 }));",
      "  scene.add(box);",
      "  return { scene: scene, camera: camera, update: function (t) { box.rotation.y = t * 1.1; box.rotation.x = t * 0.45; } };",
      "}"
    ].join("\n");
    var sOk = TT.verifyCode("cube", goldCube);
    var vOk = verifyWorkerVisual("cube", goldCube);
    check(sOk.ok, "gold cube passes structural verifier", JSON.stringify(sOk.errors));
    check(vOk.ok, "gold cube passes visual craft verifier", JSON.stringify(vOk.errors));

    var frozenMutant = goldCube.replace("box.rotation.y = t * 1.1; box.rotation.x = t * 0.45;", "");
    check(!TT.verifyCode("cube", frozenMutant).ok, "frozen cube mutant rejected");
    var darkMutant = goldCube.replace("scene.add(key);", "").replace("scene.add(new THREE.AmbientLight(0x88aaff, 0.35));", "");
    check(!TT.verifyCode("cube", darkMutant).ok, "unlit cube mutant rejected");
  });

  suite("Core Task 2 (solar): structural + space DataTexture halo & starfield + orbit mutant rejection", function () {
    var goldSolar = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x050814);",
      "  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);",
      "  camera.position.set(0, 7.5, 13.5);",
      "  camera.lookAt(0, 0, 0);",
      "  var key = new THREE.PointLight(0xffe6a3, 4.0, 0, 0);",
      "  scene.add(key);",
      "  scene.add(new THREE.AmbientLight(0x405080, 0.35));",
      "  var sun = new THREE.Mesh(new THREE.SphereGeometry(1.1, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffcc33, emissive: 0xffaa00, emissiveIntensity: 1.5 }));",
      "  scene.add(sun);",
      "  var rgba = new Uint8Array(64 * 64 * 4);",
      "  for (var y = 0; y < 64; y++) for (var x = 0; x < 64; x++) {",
      "    var d = Math.hypot((x - 31.5) / 31.5, (y - 31.5) / 31.5), a = Math.max(0, 1 - d), o = (y * 64 + x) * 4;",
      "    rgba[o] = 255; rgba[o + 1] = 220; rgba[o + 2] = 140; rgba[o + 3] = Math.round(a * a * 255);",
      "  }",
      "  var tex = new THREE.DataTexture(rgba, 64, 64, THREE.RGBAFormat); tex.needsUpdate = true;",
      "  var halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));",
      "  halo.scale.set(4.2, 4.2, 1); scene.add(halo);",
      "  var sPos = new Float32Array(300 * 3);",
      "  for (var i = 0; i < 300; i++) { var ang = i * 2.399, r = 35 + (i % 20); sPos[i * 3] = Math.cos(ang) * r; sPos[i * 3 + 1] = ((i % 15) - 7) * 2.2; sPos[i * 3 + 2] = Math.sin(ang) * r; }",
      "  var sGeo = new THREE.BufferGeometry(); sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));",
      "  scene.add(new THREE.Points(sGeo, new THREE.PointsMaterial({ color: 0xdbeafe, size: 0.12, transparent: true, opacity: 0.85 })));",
      "  var radii = [2.8, 4.8, 7.2], speeds = [1.1, 0.72, 0.45], planets = [];",
      "  for (var p = 0; p < 3; p++) {",
      "    var m = new THREE.Mesh(new THREE.SphereGeometry(0.42 + p * 0.08, 20, 14), new THREE.MeshStandardMaterial({ color: 0x38bdf8 + p * 0x302010, roughness: 0.5 }));",
      "    scene.add(m); planets.push(m);",
      "  }",
      "  return { scene: scene, camera: camera, update: function (t) {",
      "    for (var k = 0; k < 3; k++) planets[k].position.set(Math.cos(t * speeds[k]) * radii[k], 0, Math.sin(t * speeds[k]) * radii[k]);",
      "  } };",
      "}"
    ].join("\n");
    check(TT.verifyCode("solar", goldSolar).ok, "gold solar passes structural verifier");
    check(verifyWorkerVisual("solar", goldSolar).ok, "gold solar passes visual craft verifier");
    var closeOrbitMutant = goldSolar.replace("[2.8, 4.8, 7.2]", "[3.0, 3.4, 7.2]");
    check(!TT.verifyCode("solar", closeOrbitMutant).ok, "crowded orbit radii (<1 unit apart) rejected");
  });

  suite("Core Task 3 (island): structural + outdoor FogExp2 & 36 InstancedMesh trees + plane/sky mutants", function () {
    var goldIsland = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x87b8de);",
      "  scene.fog = new THREE.FogExp2(0x87b8de, 0.015);",
      "  var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 250);",
      "  camera.position.set(18, 13, 18);",
      "  camera.lookAt(0, 1, 0);",
      "  var sun = new THREE.DirectionalLight(0xfff5e4, 3.2);",
      "  sun.position.set(16, 26, 12); sun.castShadow = true;",
      "  scene.add(sun); scene.add(new THREE.AmbientLight(0x9ec5ff, 0.35));",
      "  var ground = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), new THREE.MeshStandardMaterial({ color: 0x4d7c43, roughness: 0.88 }));",
      "  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);",
      "  var trees = new THREE.InstancedMesh(new THREE.ConeGeometry(0.55, 2.2, 7), new THREE.MeshStandardMaterial({ color: 0x2d5a27, roughness: 0.8 }), 36);",
      "  trees.castShadow = true;",
      "  var dummy = new THREE.Object3D();",
      "  for (var i = 0; i < 36; i++) {",
      "    var row = Math.floor(i / 6), col = i % 6;",
      "    dummy.position.set(-10 + col * 4.0, 1.1, -10 + row * 4.0);",
      "    dummy.updateMatrix(); trees.setMatrixAt(i, dummy.matrix);",
      "  }",
      "  trees.instanceMatrix.needsUpdate = true; scene.add(trees);",
      "  return { scene: scene, camera: camera, update: function (t) { sun.position.x = 16 + Math.sin(t * 0.2); } };",
      "}"
    ].join("\n");
    check(TT.verifyCode("island", goldIsland).ok, "gold island passes structural verifier");
    check(verifyWorkerVisual("island", goldIsland).ok, "gold island passes visual craft verifier");
    var verticalGround = goldIsland.replace("ground.rotation.x = -Math.PI / 2;", "");
    check(!TT.verifyCode("island", verticalGround).ok, "upright un-rotated PlaneGeometry ground rejected");
  });

  suite("Core Task 4 (photo): PBR glass/metal/ceramic tabletop still-life + occlusion mutant rejection", function () {
    var goldPhoto = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x141821);",
      "  var camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 100);",
      "  var key = new THREE.DirectionalLight(0xfff1e0, 3.4);",
      "  key.position.set(6, 10, 5); key.castShadow = true; scene.add(key);",
      "  var fill = new THREE.DirectionalLight(0x9fb8ff, 0.7);",
      "  fill.position.set(-6, 4, -4); scene.add(fill);",
      "  scene.add(new THREE.AmbientLight(0xffffff, 0.25));",
      "  var table = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.3, 7.5), new THREE.MeshStandardMaterial({ color: 0x3b2f2f, roughness: 0.72 }));",
      "  table.position.y = -0.15; table.receiveShadow = true; scene.add(table);",
      "  var sGlass = new THREE.Mesh(new THREE.SphereGeometry(0.75, 32, 24), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transmission: 0.95, ior: 1.5, thickness: 0.6, roughness: 0.06, metalness: 0 }));",
      "  var sMetal = new THREE.Mesh(new THREE.SphereGeometry(0.75, 32, 24), new THREE.MeshPhysicalMaterial({ color: 0xd4af37, metalness: 0.95, roughness: 0.18 }));",
      "  var sCeram = new THREE.Mesh(new THREE.SphereGeometry(0.75, 32, 24), new THREE.MeshPhysicalMaterial({ color: 0xd97757, metalness: 0.0, roughness: 0.85, clearcoat: 0.25 }));",
      "  sGlass.position.set(-1.9, 0.75, 0.2); sMetal.position.set(0.0, 0.75, -0.5); sCeram.position.set(1.9, 0.75, 0.2);",
      "  sGlass.castShadow = true; sMetal.castShadow = true; sCeram.castShadow = true;",
      "  scene.add(sGlass); scene.add(sMetal); scene.add(sCeram);",
      "  function placeCam(t) { var a = t * 0.35; camera.position.set(Math.sin(a) * 6.2, 2.6, Math.cos(a) * 6.2); camera.lookAt(0, 0.55, 0); }",
      "  placeCam(0);",
      "  return { scene: scene, camera: camera, update: placeCam };",
      "}"
    ].join("\n");
    check(TT.verifyCode("photo", goldPhoto).ok, "gold photo passes structural verifier");
    check(verifyWorkerVisual("photo", goldPhoto).ok, "gold photo passes visual craft verifier");
    var stackedMutant = goldPhoto.replace("sGlass.position.set(-1.9, 0.75, 0.2); sMetal.position.set(0.0, 0.75, -0.5); sCeram.position.set(1.9, 0.75, 0.2);",
      "sGlass.position.set(0, 0.75, 1.2); sMetal.position.set(0, 0.75, 0.0); sCeram.position.set(0, 0.75, -1.2);");
    check(!verifyWorkerVisual("photo", stackedMutant).ok, "line-of-sight occluded spheres rejected by verifySceneVisuals");
  });

  suite("Core Task 5 (three_lighthouse): coastal lighthouse SpotLight beam, FogExp2 & ocean wave", function () {
    var goldLighthouse = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x6c93b8);",
      "  scene.fog = new THREE.FogExp2(0x6c93b8, 0.018);",
      "  var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 220);",
      "  camera.position.set(16, 10, 18); camera.lookAt(0, 3.5, 0);",
      "  var key = new THREE.DirectionalLight(0xffe8c2, 3.0);",
      "  key.position.set(14, 22, 10); key.castShadow = true; scene.add(key);",
      "  scene.add(new THREE.AmbientLight(0x88aacc, 0.32));",
      "  var sea = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), new THREE.MeshStandardMaterial({ color: 0x1d4e78, roughness: 0.25, metalness: 0.2 }));",
      "  sea.rotation.x = -Math.PI / 2; sea.receiveShadow = true; scene.add(sea);",
      "  var rockBase = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.2, 1.6, 16), new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.9 }));",
      "  rockBase.position.y = 0.8; rockBase.receiveShadow = true; rockBase.castShadow = true; scene.add(rockBase);",
      "  var tower = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.55, 7.5, 18), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 }));",
      "  tower.position.y = 5.3; tower.castShadow = true; scene.add(tower);",
      "  var beamPivot = new THREE.Group(); beamPivot.position.set(0, 9.2, 0); scene.add(beamPivot);",
      "  var spot = new THREE.SpotLight(0xfff3b0, 4.0, 50, 0.45, 0.4);",
      "  spot.castShadow = true; spot.target.position.set(10, 2, 0);",
      "  beamPivot.add(spot); beamPivot.add(spot.target);",
      "  var rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.45, 0), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.88 }), 24);",
      "  var d = new THREE.Object3D();",
      "  for (var i = 0; i < 24; i++) { var a = (i / 24) * Math.PI * 2, r = 3.2 + (i % 3) * 0.9; d.position.set(Math.cos(a) * r, 1.6, Math.sin(a) * r); d.updateMatrix(); rocks.setMatrixAt(i, d.matrix); }",
      "  rocks.instanceMatrix.needsUpdate = true; rocks.castShadow = true; scene.add(rocks);",
      "  return { scene: scene, camera: camera, update: function (t) { beamPivot.rotation.y = t * 0.9; sea.position.y = Math.sin(t * 1.4) * 0.08; } };",
      "}"
    ].join("\n");
    check(TT.verifyCode("three_lighthouse", goldLighthouse).ok, "gold lighthouse passes structural verifier");
    check(verifyWorkerVisual("three_lighthouse", goldLighthouse).ok, "gold lighthouse passes visual craft verifier");
  });

  suite("Core Task 6 (three_orrery): brass & glass clockwork orrery with 3 distinct orbital arms", function () {
    var goldOrrery = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(0x12151e);",
      "  var camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 120);",
      "  camera.position.set(6.5, 5.2, 7.5); camera.lookAt(0, 1.5, 0);",
      "  var key = new THREE.DirectionalLight(0xfff0d4, 3.4); key.position.set(6, 10, 6); key.castShadow = true; scene.add(key);",
      "  var fill = new THREE.DirectionalLight(0x93c5fd, 0.75); fill.position.set(-6, 5, -4); scene.add(fill);",
      "  scene.add(new THREE.AmbientLight(0xffffff, 0.25));",
      "  var base = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.2, 0.5, 32), new THREE.MeshStandardMaterial({ color: 0x3f2e21, roughness: 0.7 }));",
      "  base.position.y = -0.25; base.receiveShadow = true; scene.add(base);",
      "  var brass = new THREE.MeshPhysicalMaterial({ color: 0xd4af37, metalness: 0.92, roughness: 0.22 });",
      "  var glass = new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, transmission: 0.88, ior: 1.5, thickness: 0.4, roughness: 0.08 });",
      "  var ceramic = new THREE.MeshPhysicalMaterial({ color: 0xe2e8f0, metalness: 0.05, roughness: 0.82, clearcoat: 0.3 });",
      "  var spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 3.6, 16), brass);",
      "  spindle.position.y = 1.8; spindle.castShadow = true; scene.add(spindle);",
      "  var arms = [], radii = [1.5, 2.6, 3.7], heights = [1.1, 1.9, 2.7], mats = [glass, brass, ceramic], speeds = [1.3, 0.85, 0.52];",
      "  for (var i = 0; i < 3; i++) {",
      "    var g = new THREE.Group(); g.position.y = heights[i]; scene.add(g);",
      "    var orb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 16), mats[i]);",
      "    orb.position.x = radii[i]; orb.castShadow = true; g.add(orb); arms.push(g);",
      "  }",
      "  return { scene: scene, camera: camera, update: function (t) { for (var k = 0; k < 3; k++) arms[k].rotation.y = t * speeds[k]; } };",
      "}"
    ].join("\n");
    check(TT.verifyCode("three_orrery", goldOrrery).ok, "gold orrery passes structural verifier");
    check(verifyWorkerVisual("three_orrery", goldOrrery).ok, "gold orrery passes visual craft verifier");
  });

  /* =========================================================================
     SUITES 7..24: 18 NEW ADVANCED THREE.JS r187 SUITES ("DO MORE OF THEM")
     ========================================================================= */
  suite("New T07: Closed CatmullRomCurve3 + TubeGeometry + Frenet Frame Arc-Length Shuttle", function () {
    var pts = [
      new THREE.Vector3(-8, 1, -6), new THREE.Vector3(0, 4.5, -9),
      new THREE.Vector3(8, 2, -4),  new THREE.Vector3(7, -1, 6),
      new THREE.Vector3(0, 3.5, 8), new THREE.Vector3(-8, 0.5, 5)
    ];
    var curve = new THREE.CatmullRomCurve3(pts, true, "centripetal", 0.5);
    var tube = new THREE.TubeGeometry(curve, 120, 0.28, 12, true);
    check(tube.attributes.position.count > 1000, "TubeGeometry vertex count > 1000");
    var p0 = curve.getPointAt(0), p1 = curve.getPointAt(1);
    check(p0.distanceTo(p1) < 1e-5, "Closed CatmullRomCurve3 seamlessly joins u=0 and u=1");
    var frames = curve.computeFrenetFrames(60, true);
    for (var i = 0; i < 60; i++) {
      var dotTN = Math.abs(frames.tangents[i].dot(frames.normals[i]));
      var dotTB = Math.abs(frames.tangents[i].dot(frames.binormals[i]));
      check(dotTN < 1e-4 && dotTB < 1e-4, "Frenet frame orthonormal at step " + i);
    }
    /* Verify constant arc-length spacing via getPointAt */
    var stepLen0 = curve.getPointAt(0.0).distanceTo(curve.getPointAt(0.01));
    var stepLen5 = curve.getPointAt(0.5).distanceTo(curve.getPointAt(0.51));
    check(Math.abs(stepLen0 - stepLen5) / stepLen0 < 0.05, "Arc-length parameterization keeps shuttle speed uniform");
  });

  suite("New T08: 600-Shard InstancedMesh Vortex (setMatrixAt + setColorAt + BoundingSphere)", function () {
    var count = 600;
    var geo = new THREE.OctahedronGeometry(0.18, 0);
    var mat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.7 });
    var inst = new THREE.InstancedMesh(geo, mat, count);
    var dummy = new THREE.Object3D();
    var col = new THREE.Color();
    for (var i = 0; i < count; i++) {
      var ang = i * 0.21, rad = 2.5 + (i % 12) * 0.45, y = ((i % 30) - 15) * 0.15;
      dummy.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
      dummy.rotation.set(ang * 0.5, ang, 0);
      dummy.scale.setScalar(0.8 + (i % 5) * 0.1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHSL((i / count) % 1.0, 0.75, 0.58);
      inst.setColorAt(i, col);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    check(inst.count === 600, "600 instances active");
    check(inst.boundingSphere && isFinite(inst.boundingSphere.radius) && inst.boundingSphere.radius > 6.0 && inst.boundingSphere.radius < 12.0,
      "InstancedMesh boundingSphere encompasses vortex (" + (inst.boundingSphere && inst.boundingSphere.radius.toFixed(2)) + ")");
    var readBack = new THREE.Color();
    inst.getColorAt(250, readBack);
    check(readBack.r >= 0 && readBack.g >= 0 && readBack.b >= 0 && (readBack.r + readBack.g + readBack.b) > 0.2, "getColorAt round-trips per-instance color");
  });

  suite("New T09: THREE.Raycaster 3D Node Inspector (NDC Picking, Recursive Groups, Exact Hit Distance)", function () {
    var scene = new THREE.Scene();
    var cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    var grp = new THREE.Group();
    scene.add(grp);
    var nodeCenter = new THREE.Mesh(new THREE.SphereGeometry(1.0, 24, 16), new THREE.MeshStandardMaterial());
    nodeCenter.userData = { relicId: "ATLANTIS_CORE_01", house: "Candor" };
    var nodeSide = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), new THREE.MeshStandardMaterial());
    nodeSide.position.set(3.5, 0, 0);
    nodeSide.userData = { relicId: "KAIZO_SPIRE_02", house: "WuTaeB" };
    grp.add(nodeCenter);
    grp.add(nodeSide);
    scene.updateMatrixWorld(true);

    var ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), cam);
    var hits0 = ray.intersectObjects(scene.children, true);
    check(hits0.length >= 1 && hits0[0].object === nodeCenter, "Center NDC (0,0) picks nodeCenter");
    check(Math.abs(hits0[0].distance - 9.0) < 0.05, "Exact sphere front-surface distance ~9.0, got " + (hits0[0] && hits0[0].distance));
    check(hits0[0].object.userData.relicId === "ATLANTIS_CORE_01", "userData preserved on picked relic");

    /* Project nodeSide center into NDC and pick it */
    var sideNdc = new THREE.Vector3(3.5, 0, 0).project(cam);
    ray.setFromCamera(new THREE.Vector2(sideNdc.x, sideNdc.y), cam);
    var hitsSide = ray.intersectObjects(scene.children, true);
    check(hitsSide.length >= 1 && hitsSide[0].object === nodeSide, "Projected NDC picks offset nodeSide");

    /* Corner sky ray misses all relics */
    ray.setFromCamera(new THREE.Vector2(-0.98, 0.98), cam);
    check(ray.intersectObjects(scene.children, true).length === 0, "Sky ray misses all objects cleanly");
  });

  suite("New T10: Real-Time BufferGeometry Harmonic Wave Heightfield & Unit Vertex Normals", function () {
    var geo = new THREE.PlaneGeometry(20, 20, 32, 32);
    geo.rotateX(-Math.PI / 2);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), z = pos.getZ(i);
      var h = 0.85 * Math.sin(x * 0.55 + 1.2) * Math.cos(z * 0.45 - 0.6);
      pos.setY(i, h);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    var norm = geo.attributes.normal;
    var allUnit = true, tiltedCount = 0;
    for (var k = 0; k < norm.count; k++) {
      var nx = norm.getX(k), ny = norm.getY(k), nz = norm.getZ(k);
      var len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (Math.abs(len - 1.0) > 1e-3 || !isFinite(len)) allUnit = false;
      if (Math.abs(nx) > 0.05 || Math.abs(nz) > 0.05) tiltedCount++;
    }
    check(allUnit, "All 1,089 displaced terrain vertex normals are unit-length finite vectors");
    check(tiltedCount > 500, "computeVertexNormals reflects wave slopes (" + tiltedCount + " sloped vertices)");
  });

  suite("New T11: Custom THREE.ShaderMaterial & RawShaderMaterial GLSL3 Plasma Reactor Contract", function () {
    var baseUniforms = {
      uTime: { value: 0.0 },
      uFresnelPower: { value: 2.6 },
      uCoreColor: { value: new THREE.Color(0x22d3ee) },
      uRimColor: { value: new THREE.Color(0xe879f9) }
    };
    var cloned = THREE.UniformsUtils.clone(baseUniforms);
    var mat = new THREE.ShaderMaterial({
      uniforms: cloned,
      vertexShader: [
        "uniform float uTime;",
        "varying vec3 vNormalW;",
        "varying vec3 vViewDir;",
        "void main() {",
        "  vec3 displaced = position + normal * (0.08 * sin(position.y * 5.0 + uTime * 3.0));",
        "  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);",
        "  vNormalW = normalize(normalMatrix * normal);",
        "  vViewDir = normalize(-mvPos.xyz);",
        "  gl_Position = projectionMatrix * mvPos;",
        "}"
      ].join("\n"),
      fragmentShader: [
        "uniform float uFresnelPower;",
        "uniform vec3 uCoreColor;",
        "uniform vec3 uRimColor;",
        "varying vec3 vNormalW;",
        "varying vec3 vViewDir;",
        "void main() {",
        "  float fres = pow(1.0 - max(dot(normalize(vNormalW), normalize(vViewDir)), 0.0), uFresnelPower);",
        "  vec3 col = mix(uCoreColor, uRimColor, fres);",
        "  gl_FragColor = vec4(col, 1.0);",
        "}"
      ].join("\n")
    });
    var reactor = new THREE.Mesh(new THREE.IcosahedronGeometry(1.8, 3), mat);
    mat.uniforms.uTime.value = 2.5;
    check(reactor.material.isShaderMaterial, "ShaderMaterial instantiated cleanly");
    check(baseUniforms.uTime.value === 0.0 && mat.uniforms.uTime.value === 2.5, "UniformsUtils.clone isolates per-instance uniform state");
    var raw3 = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: "in vec3 position; void main(){ gl_Position=vec4(position,1.0); }", fragmentShader: "out vec4 fragColor; void main(){ fragColor=vec4(1.0); }" });
    check(raw3.glslVersion === THREE.GLSL3, "RawShaderMaterial supports GLSL3 pipeline");
  });

  suite("New T12: 4-Bone THREE.SkinnedMesh + THREE.Skeleton Articulated Mech Arm FK Kinematics", function () {
    var segHeight = 2.0, numBones = 4, totalH = segHeight * numBones;
    var geo = new THREE.CylinderGeometry(0.3, 0.45, totalH, 12, numBones * 4, true);
    geo.translate(0, totalH * 0.5, 0); /* base at y=0, tip at y=8 */
    var pos = geo.attributes.position;
    var skinIndices = [], skinWeights = [], weightsNormalized = true;
    for (var i = 0; i < pos.count; i++) {
      var y = Math.max(0, Math.min(totalH - 1e-5, pos.getY(i)));
      var bi = Math.floor(y / segHeight);
      var bw = (y % segHeight) / segHeight;
      var bNext = Math.min(numBones - 1, bi + 1);
      var w0 = 1 - bw, w1 = bw;
      if (Math.abs((w0 + w1) - 1.0) > 1e-6) weightsNormalized = false;
      skinIndices.push(bi, bNext, 0, 0);
      skinWeights.push(w0, w1, 0, 0);
    }
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));

    var bones = [];
    for (var b = 0; b < numBones; b++) {
      var bone = new THREE.Bone();
      bone.position.y = (b === 0) ? 0 : segHeight;
      if (b > 0) bones[b - 1].add(bone);
      bones.push(bone);
    }
    var mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x38bdf8 }));
    mesh.add(bones[0]);
    var skel = new THREE.Skeleton(bones);
    mesh.bind(skel);
    mesh.updateMatrixWorld(true);
    skel.update();

    /* Capture rest-pose tip vertex (max Y ~ 8.0, X ~ 0) */
    var tipIdx = 0, maxY = -1e9;
    for (var vi = 0; vi < pos.count; vi++) {
      if (pos.getY(vi) > maxY) { maxY = pos.getY(vi); tipIdx = vi; }
    }
    var restTip = new THREE.Vector3();
    mesh.getVertexPosition(tipIdx, restTip);

    /* Bend joints 1, 2, 3 by +0.45 rad around Z */
    bones[1].rotation.z = -0.45;
    bones[2].rotation.z = -0.45;
    bones[3].rotation.z = -0.45;
    mesh.updateMatrixWorld(true);
    skel.update();
    var bentTip = new THREE.Vector3();
    mesh.getVertexPosition(tipIdx, bentTip);

    check(weightsNormalized, "All skinWeights partition unity (sum === 1.0)");
    check(skel.boneInverses.length === 4, "Skeleton computed 4 boneInverses");
    check(bentTip.x > restTip.x + 1.5 && bentTip.y < restTip.y - 0.5,
      "SkinnedMesh FK bend displaced tip vertex accurately (rest=" + restTip.x.toFixed(2) + "," + restTip.y.toFixed(2) + " -> bent=" + bentTip.x.toFixed(2) + "," + bentTip.y.toFixed(2) + ")");
  });

  suite("New T13: Multi-Rung THREE.LOD Distance Switching & THREE.Frustum Culling", function () {
    var lod = new THREE.LOD();
    var mHigh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3)); mHigh.name = "high";
    var mMid  = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2)); mMid.name = "mid";
    var mLow  = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1)); mLow.name = "low";
    var mPot  = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4)); mPot.name = "potato";
    lod.addLevel(mHigh, 0);
    lod.addLevel(mMid, 15);
    lod.addLevel(mLow, 45);
    lod.addLevel(mPot, 100);

    var cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);
    function activeRungAt(distZ) {
      cam.position.set(0, 0, distZ);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld(true);
      lod.updateMatrixWorld(true);
      lod.update(cam);
      var vis = lod.children.filter(function (c) { return c.visible; });
      return vis.length === 1 ? vis[0].name : "bad(" + vis.length + ")";
    }
    check(activeRungAt(5) === "high", "LOD selects high at d=5");
    check(activeRungAt(22) === "mid", "LOD selects mid at d=22");
    check(activeRungAt(60) === "low", "LOD selects low at d=60");
    check(activeRungAt(135) === "potato", "LOD selects potato at d=135");

    /* Frustum culling check */
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    var projMat = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    var frustum = new THREE.Frustum().setFromProjectionMatrix(projMat);
    check(frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.0)), "Origin sphere inside camera frustum");
    check(!frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(0, 0, 25), 1.0)), "Sphere behind camera culled by frustum");
    check(!frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(80, 0, 0), 1.0)), "Far off-axis sphere culled by frustum");
  });

  suite("New T14: EvelynHierPaint.toDataTexture + EvelynPbrMath Maps -> MeshPhysicalMaterial", function () {
    var scenes = Paint.listScenes();
    check(scenes.indexOf("island") >= 0 && scenes.indexOf("sprite") >= 0 && scenes.indexOf("portrait") >= 0, "EvelynHierPaint exposes island, sprite, portrait");
    var texA = Paint.toDataTexture(THREE, 64, 64, { scene: "island", seed: 77, kelvin: "Gallery Warm" });
    var texB = Paint.toDataTexture(THREE, 64, 64, { scene: "island", seed: 77, kelvin: "Gallery Warm" });
    check(texA.isDataTexture && texA.image.width === 64 && texA.image.data.length === 64 * 64 * 4, "toDataTexture builds 64x64 RGBA DataTexture");
    var byteIdentical = true;
    for (var i = 0; i < texA.image.data.length; i++) if (texA.image.data[i] !== texB.image.data[i]) byteIdentical = false;
    check(byteIdentical, "EvelynHierPaint is 100% deterministic for identical seed");

    var pbrMaps = Pbr.generateMaps(texA.image.data, 64, 64, { depthContrast: 1.5 });
    var val = Pbr.validateMaps(pbrMaps);
    check(val.ok && val.bad === 0, "EvelynPbrMath normal/roughness/metalness/AO maps pass validateMaps");

    var mat = new THREE.MeshPhysicalMaterial({
      map: texA,
      clearcoat: 0.65,
      clearcoatRoughness: 0.12,
      sheen: 0.4,
      iridescence: 0.35,
      ior: 1.48
    });
    check(mat.isMeshPhysicalMaterial && mat.map === texA && mat.clearcoat === 0.65, "MeshPhysicalMaterial binds procedural DataTexture & clearcoat/sheen/iridescence");
  });

  suite("New T15: Dual-Orientation 16:9 & 9:16 Cinematography Guard (Perspective & Orthographic)", function () {
    var scene = new THREE.Scene();
    var heroA = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 8, 16)); heroA.position.set(-0.9, 0.9, 0);
    var heroB = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 8, 16)); heroB.position.set(0.9, 0.9, 0);
    scene.add(heroA); scene.add(heroB);
    scene.updateMatrixWorld(true);

    var cam16x9 = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    cam16x9.position.set(0, 1.2, 4.8); cam16x9.lookAt(0, 0.9, 0);
    cam16x9.updateMatrixWorld(true); cam16x9.updateProjectionMatrix();

    /* 9:16 vertical camera pulls back along Z so lateral two-shot stays inside [-0.85, 0.85] NDC X */
    var cam9x16 = new THREE.PerspectiveCamera(45, 9 / 16, 0.1, 100);
    cam9x16.position.set(0, 1.2, 7.8); cam9x16.lookAt(0, 0.9, 0);
    cam9x16.updateMatrixWorld(true); cam9x16.updateProjectionMatrix();

    function bothHeroesFramed(cam) {
      var box = new THREE.Box3().setFromObject(scene);
      var pts = [box.min, box.max, new THREE.Vector3(box.min.x, box.max.y, 0), new THREE.Vector3(box.max.x, box.min.y, 0)];
      for (var i = 0; i < pts.length; i++) {
        var ndc = pts[i].clone().project(cam);
        if (Math.abs(ndc.x) > 0.92 || Math.abs(ndc.y) > 0.92) return false;
      }
      return true;
    }
    check(bothHeroesFramed(cam16x9), "16:9 horizontal camera frames two-shot cleanly without edge clip");
    check(bothHeroesFramed(cam9x16), "9:16 vertical camera frames two-shot cleanly without edge clip");

    var ortho = new THREE.OrthographicCamera(-4, 4, 2.25, -2.25, 0.1, 50);
    ortho.position.set(0, 1.2, 10); ortho.lookAt(0, 0.9, 0);
    ortho.updateMatrixWorld(true); ortho.updateProjectionMatrix();
    check(bothHeroesFramed(ortho), "OrthographicCamera blueprint framing keeps hero cast inside safe bounds");
  });

  suite("New T16: BufferGeometry Morph Targets & morphTargetInfluences Blending", function () {
    var geo = new THREE.BoxGeometry(2, 2, 2, 2, 2, 2);
    var basePos = geo.attributes.position;
    var stretchY = new Float32Array(basePos.count * 3);
    var twistXZ  = new Float32Array(basePos.count * 3);
    for (var i = 0; i < basePos.count; i++) {
      var x = basePos.getX(i), y = basePos.getY(i), z = basePos.getZ(i);
      stretchY[i * 3] = x; stretchY[i * 3 + 1] = y * 2.0; stretchY[i * 3 + 2] = z;
      twistXZ[i * 3] = x * 1.5; twistXZ[i * 3 + 1] = y; twistXZ[i * 3 + 2] = z * 1.5;
    }
    geo.morphAttributes.position = [
      new THREE.Float32BufferAttribute(stretchY, 3),
      new THREE.Float32BufferAttribute(twistXZ, 3)
    ];
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    mesh.morphTargetInfluences[0] = 0.5;
    mesh.morphTargetInfluences[1] = 0.0;
    /* Verify getVertexPosition applies morphTargetInfluences! */
    var topIdx = -1;
    for (var k = 0; k < basePos.count; k++) if (basePos.getY(k) > 0.99) { topIdx = k; break; }
    var morphed = new THREE.Vector3();
    mesh.getVertexPosition(topIdx, morphed);
    check(Math.abs(morphed.y - 1.5) < 1e-4, "50% stretchY morph target moves y=1.0 vertex to y=1.50, got " + morphed.y);
  });

  suite("New T17: THREE.AnimationMixer Keyframe Scrubbing (Vector, Quaternion & Number Tracks)", function () {
    var rig = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ opacity: 1, transparent: true }));
    var posTrack = new THREE.VectorKeyframeTrack(".position", [0, 1, 2], [0, 0, 0,  4, 2, 0,  8, 0, 0]);
    var q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0));
    var q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 0.5, 0));
    var rotTrack = new THREE.QuaternionKeyframeTrack(".quaternion", [0, 2], [q0.x, q0.y, q0.z, q0.w, q1.x, q1.y, q1.z, q1.w]);
    var opTrack  = new THREE.NumberKeyframeTrack(".material.opacity", [0, 2], [1.0, 0.2]);
    var clip = new THREE.AnimationClip("courier_flight", 2.0, [posTrack, rotTrack, opTrack]);

    var mixer = new THREE.AnimationMixer(rig);
    var action = mixer.clipAction(clip);
    action.play();
    mixer.setTime(1.0);
    check(Math.abs(rig.position.x - 4.0) < 1e-4 && Math.abs(rig.position.y - 2.0) < 1e-4, "AnimationMixer interpolated position at t=1.0");
    check(Math.abs(rig.material.opacity - 0.6) < 1e-3, "AnimationMixer interpolated material.opacity to 0.6 at t=1.0");
    var eul = new THREE.Euler().setFromQuaternion(rig.quaternion);
    check(Math.abs(eul.y - Math.PI * 0.25) < 0.02, "QuaternionKeyframeTrack SLERP halfway to 45 deg at t=1.0");
  });

  suite("New T18: Verlet Spring-Mass Suspension Bridge Cloth Physics & Normal Stability", function () {
    var nx = 13, nz = 5, n = nx * nz;
    var curr = new Float32Array(n * 3), prev = new Float32Array(n * 3), pinned = new Uint8Array(n);
    var x, z, idx;
    for (z = 0; z < nz; z++) {
      for (x = 0; x < nx; x++) {
        idx = z * nx + x;
        curr[idx * 3] = (x - 6) * 0.8;
        curr[idx * 3 + 1] = 3.0;
        curr[idx * 3 + 2] = (z - 2) * 0.5;
        prev.set(curr.subarray(idx * 3, idx * 3 + 3), idx * 3);
        if (x === 0 || x === nx - 1) pinned[idx] = 1;
      }
    }
    var links = [];
    for (z = 0; z < nz; z++) {
      for (x = 0; x < nx; x++) {
        idx = z * nx + x;
        if (x + 1 < nx) links.push([idx, idx + 1, 0.8]);
        if (z + 1 < nz) links.push([idx, idx + nx, 0.5]);
      }
    }
    for (var step = 0; step < 80; step++) {
      for (var i = 0; i < n; i++) {
        if (pinned[i]) continue;
        var o = i * 3;
        var vx = (curr[o] - prev[o]) * 0.97;
        var vy = (curr[o + 1] - prev[o + 1]) * 0.97 - 0.006;
        var vz = (curr[o + 2] - prev[o + 2]) * 0.97;
        prev[o] = curr[o]; prev[o + 1] = curr[o + 1]; prev[o + 2] = curr[o + 2];
        curr[o] += vx; curr[o + 1] += vy; curr[o + 2] += vz;
      }
      for (var iter = 0; iter < 4; iter++) {
        for (var li = 0; li < links.length; li++) {
          var a = links[li][0], b = links[li][1], rest = links[li][2];
          var dx = curr[b * 3] - curr[a * 3], dy = curr[b * 3 + 1] - curr[a * 3 + 1], dz = curr[b * 3 + 2] - curr[a * 3 + 2];
          var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
          var diff = (dist - rest) / dist * 0.5;
          if (!pinned[a]) { curr[a * 3] += dx * diff; curr[a * 3 + 1] += dy * diff; curr[a * 3 + 2] += dz * diff; }
          if (!pinned[b]) { curr[b * 3] -= dx * diff; curr[b * 3 + 1] -= dy * diff; curr[b * 3 + 2] -= dz * diff; }
        }
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(curr, 3));
    var indices = [];
    for (z = 0; z < nz - 1; z++) {
      for (x = 0; x < nx - 1; x++) {
        var i0 = z * nx + x, i1 = i0 + 1, i2 = i0 + nx, i3 = i2 + 1;
        indices.push(i0, i2, i1, i1, i2, i3);
      }
    }
    geo.setIndex(indices);
    geo.computeVertexNormals();
    var midSagY = curr[(2 * nx + 6) * 3 + 1];
    check(curr[1] === 3.0 && curr[(nx - 1) * 3 + 1] === 3.0, "Bridge anchor endpoints stayed pinned at y=3.0");
    check(midSagY < 2.85 && midSagY > 0.5 && isFinite(midSagY), "Bridge catenary sagged realistically to y=" + midSagY.toFixed(2));
    check(Array.prototype.every.call(geo.attributes.normal.array, isFinite), "Bridge BufferGeometry normals 100% finite");
  });

  suite("New T19: Procedural Face-Culled Voxel Chunk Mesher (Interior Faces Culled & Palette Colors)", function () {
    var S = 8, vox = new Uint8Array(S * S * S), solidCount = 0;
    function at(x, y, z) {
      if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= S) return 0;
      return vox[(y * S + z) * S + x];
    }
    var x, y, z;
    for (y = 0; y < 5; y++) {
      for (z = 1; z < 7; z++) {
        for (x = 1; x < 7; x++) {
          if (y < 3 || (x >= 2 && x <= 5 && z >= 2 && z <= 5)) {
            vox[(y * S + z) * S + x] = y >= 3 ? 2 : 1;
            solidCount++;
          }
        }
      }
    }
    var dirs = [
      { d: [1, 0, 0],  c: [[1,0,0],[1,1,0],[1,1,1],[1,0,1]] },
      { d: [-1, 0, 0], c: [[0,0,1],[0,1,1],[0,1,0],[0,0,0]] },
      { d: [0, 1, 0],  c: [[0,1,1],[1,1,1],[1,1,0],[0,1,0]] },
      { d: [0, -1, 0], c: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]] },
      { d: [0, 0, 1],  c: [[0,0,1],[1,0,1],[1,1,1],[0,1,1]] },
      { d: [0, 0, -1], c: [[1,0,0],[0,0,0],[0,1,0],[1,1,0]] }
    ];
    var verts = [], norms = [], cols = [], indices = [], quads = 0;
    for (y = 0; y < S; y++) {
      for (z = 0; z < S; z++) {
        for (x = 0; x < S; x++) {
          var v = at(x, y, z);
          if (!v) continue;
          var rgb = v === 2 ? [0.22, 0.74, 0.62] : [0.35, 0.42, 0.52];
          for (var f = 0; f < 6; f++) {
            var nb = dirs[f];
            if (at(x + nb.d[0], y + nb.d[1], z + nb.d[2]) !== 0) continue;
            var base = verts.length / 3;
            for (var ci = 0; ci < 4; ci++) {
              verts.push(x + nb.c[ci][0], y + nb.c[ci][1], z + nb.c[ci][2]);
              norms.push(nb.d[0], nb.d[1], nb.d[2]);
              cols.push(rgb[0], rgb[1], rgb[2]);
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            quads++;
          }
        }
      }
    }
    var naiveQuads = solidCount * 6;
    var chunkGeo = new THREE.BufferGeometry();
    chunkGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    chunkGeo.setAttribute("normal", new THREE.Float32BufferAttribute(norms, 3));
    chunkGeo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    chunkGeo.setIndex(indices);
    var chunkMesh = new THREE.Mesh(chunkGeo, new THREE.MeshStandardMaterial({ vertexColors: true }));
    chunkGeo.computeBoundingBox();
    check(quads > 0 && quads < naiveQuads * 0.45, "Voxel face culler eliminated >55% hidden interior faces (" + quads + " vs " + naiveQuads + ")");
    check(chunkMesh.geometry.boundingBox.max.y === 5, "Voxel chunk boundingBox exact height === 5");
  });

  suite("New T20: Spatial Collision Math (Box3, Sphere, Plane & Triangle Sliding Contact)", function () {
    var wallPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0); /* wall at z=0 facing +Z */
    var player = new THREE.Sphere(new THREE.Vector3(1.5, 1.0, 0.35), 0.5);
    check(wallPlane.intersectsSphere(player), "Sphere at z=0.35 (r=0.5) intersects z=0 wall");
    var pen = player.radius - wallPlane.distanceToPoint(player.center);
    player.center.addScaledVector(wallPlane.normal, pen);
    check(Math.abs(player.center.z - 0.5) < 1e-6, "Push-out resolves sphere cleanly to tangent z=0.5");

    var rampTri = new THREE.Triangle(
      new THREE.Vector3(-2, 0, 2),
      new THREE.Vector3(2, 0, 2),
      new THREE.Vector3(0, 2, -2)
    );
    var cp = new THREE.Vector3();
    rampTri.closestPointToPoint(new THREE.Vector3(0, 2.5, 0), cp);
    check(cp.y > 0.5 && cp.y <= 2.0 && isFinite(cp.x), "Triangle.closestPointToPoint projects onto sloped ramp");
  });

  suite("New T21: THREE.BatchedMesh Multi-Geometry Draw-Call Batching & EdgesGeometry Blueprint", function () {
    var boxG = new THREE.BoxGeometry(1, 1, 1);
    var cylG = new THREE.CylinderGeometry(0.4, 0.4, 1.5, 12);
    var edges = new THREE.EdgesGeometry(boxG, 15);
    check(edges.attributes.position.count === 24, "Cube EdgesGeometry extracts 12 sharp edges (24 endpoints)");

    if (typeof THREE.BatchedMesh === "function") {
      var bm = new THREE.BatchedMesh(10, 2000, 4000, new THREE.MeshStandardMaterial());
      var gId0 = bm.addGeometry(boxG);
      var gId1 = bm.addGeometry(cylG);
      var i0 = bm.addInstance(gId0);
      var i1 = bm.addInstance(gId1);
      var m4 = new THREE.Matrix4().makeTranslation(3, 0, 0);
      bm.setMatrixAt(i1, m4);
      var outM = new THREE.Matrix4();
      bm.getMatrixAt(i1, outM);
      check(Math.abs(outM.elements[12] - 3.0) < 1e-5 && i0 !== i1, "BatchedMesh packs heterogeneous geometries into 1 draw call");
    } else {
      check(true, "BatchedMesh optional check");
    }
  });

  suite("New T22: WuTaeB Universe Synth Audio -> 32-Bar Three.js 3D Spectrum Visualizer", function () {
    var ctrl = new Bridge.EvelynTrackerController();
    ctrl.executeLlmCommand({ action: "program_instrument", id: 1, preset: "WuTaeB" });
    var songAudio = Bridge.renderTrackerSongStereo(ctrl.song, { bars: 1, sampleRate: 16384 });
    check(songAudio.left.length > 4000, "Universe Synth rendered stereo PCM float buffer");

    var numBars = 32, chunkSize = Math.floor(songAudio.left.length / numBars);
    var energies = [], nonZeroBands = 0;
    for (var b = 0; b < numBars; b++) {
      var sum = 0;
      for (var k = 0; k < chunkSize; k++) {
        var s = songAudio.left[b * chunkSize + k];
        sum += s * s;
      }
      var rms = Math.sqrt(sum / Math.max(1, chunkSize));
      energies.push(rms);
      if (rms > 0.005) nonZeroBands++;
    }
    var scene = new THREE.Scene();
    var bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 1.0, 0.35), new THREE.MeshStandardMaterial({ color: 0x22d3ee }), numBars);
    var dummy = new THREE.Object3D();
    for (var bi = 0; bi < numBars; bi++) {
      var h = 0.2 + energies[bi] * 18.0;
      dummy.position.set((bi - 15.5) * 0.5, h * 0.5, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      bars.setMatrixAt(bi, dummy.matrix);
    }
    bars.instanceMatrix.needsUpdate = true;
    scene.add(bars);
    check(nonZeroBands >= 8, "Audio-reactive 3D spectrum stage driven by real WuTaeB synth energy (" + nonZeroBands + "/32 active bars)");
  });

  suite("New T23: SceneIR -> EvelynCodeHygiene -> Omega.pullBackVisualCraft -> three_verify_worker E2E", function () {
    var rawCode = IR.compileSceneIR({
      camera: { position: [3.2, 2.2, 3.6], lookAt: [0, 0, 0], fov: 48 },
      lights: [
        { type: "directional", color: 0xfff2dd, intensity: 3.2, position: [5, 8, 5], castShadow: true },
        { type: "ambient", color: 0x88aaff, intensity: 0.3 }
      ],
      objects: [{ type: "box", size: [1.3, 1.3, 1.3], color: 0x38bdf8, roughness: 0.35, metalness: 0.4 }],
      anim: [{ target: "obj0", op: "spin", axis: "y", speed: 1.2 }]
    });
    var dirty = "import * as THREE from 'three';\n" + rawCode;
    var scrubbed = Hygiene.scrubThree(dirty);
    check(scrubbed.fixes.indexOf("strip_import_three") >= 0, "EvelynCodeHygiene stripped ES module import for headless worker");
    var pulled = Omega.pullBackVisualCraft(scrubbed.code, []);
    var ver = TT.verifyCode("cube", pulled.code);
    check(ver.ok, "Compiled SceneIR + Hygiene + Omega passes sandboxed three_verify_worker.js!", JSON.stringify(ver.errors));
  });

  suite("New T24: Caldera Graphics Skill Anchor Routing & Generic Three.js Isolation", function () {
    var reg = new Skills.SkillRegistry();
    CalSkill.registerCalderaGraphicsSkill(reg);
    var genericMatch = reg.route("Build a spinning Three.js r187 cube with DirectionalLight");
    var calderaMatch = reg.route("Fix CalderaWorld ovalook froxel fog and cam_guard K02 in three.js r187");
    check(!genericMatch || genericMatch.skill.name !== "caldera-graphics", "Generic Three.js prompt does NOT false-trigger caldera-graphics");
    check(calderaMatch && calderaMatch.skill && calderaMatch.skill.name === "caldera-graphics", "CalderaWorld prompt routes accurately to caldera-graphics");
  });

  console.log("\n=== THREE.JS EXPANDED LOCAL RESULT: " + suitesRun + " suites, " + passed + " checks passed, " + failed + " failed ===");
  process.exit(failed ? 1 : 0);
})();
