/* three_verify_worker.js - runs generated three.js code against the real three r187 and checks what it built.
   Started by evelyn_threejs_bench.js as:
     node --permission --allow-fs-read=<this file> --allow-fs-read=<three build folder> three_verify_worker.js <three.cjs> <task>
   with the code on stdin. Node's permission model is on, so the code cannot write files, open sockets or start programs.
   Prints one JSON line: { ok, errors: [...] }. No renderer and no GPU: only the scene graph is built and measured. */
"use strict";
var vm = require("vm");

var threePath = process.argv[2], taskRaw = process.argv[3];
/* accept three_lighthouse / three_orrery by stripping a leading three_ prefix */
var task = String(taskRaw || "").replace(/^three_/, "");
var THREE = require(threePath);

var chunks = [];
process.stdin.on("data", function (d) { chunks.push(d); });
process.stdin.on("end", function () {
  var code = Buffer.concat(chunks).toString("utf8"), errors = [], warns = [];
  var evidence = [], checksPassed = 0, checksTotal = 0;
  var realWarn = console.warn, realErr = console.error;
  console.warn = function () { warns.push(Array.prototype.join.call(arguments, " ")); };
  console.error = function () { warns.push(Array.prototype.join.call(arguments, " ")); };
  function fail(msg) {
    checksTotal++;
    errors.push(msg);
    if (evidence.length < 3) evidence.push(msg);
  }
  function pass() { checksTotal++; checksPassed++; }
  function check(cond, msg) { if (cond) pass(); else fail(msg); }
  function out() {
    console.warn = realWarn; console.error = realErr;
    /* Fold legacy errors.push into partial credit when task branches still use it. */
    var trackedFails = checksTotal - checksPassed;
    var extraFails = Math.max(0, errors.length - trackedFails);
    checksTotal += extraFails;
    var ei;
    for (ei = 0; ei < errors.length && evidence.length < 3; ei++) {
      if (evidence.indexOf(errors[ei]) < 0) evidence.push(errors[ei]);
    }
    if (!checksTotal) {
      checksTotal = Math.max(1, errors.length);
      checksPassed = errors.length ? 0 : 1;
    }
    process.stdout.write(JSON.stringify({
      ok: errors.length === 0,
      errors: errors.slice(0, 10),
      passed: checksPassed,
      total: checksTotal,
      evidence: evidence.slice(0, 3)
    }) + "\n");
  }
  var fn;
  try {
    fn = vm.runInNewContext(code + "\n;typeof buildScene === 'function' ? buildScene : null", { Math: Math, console: { log: function () {}, warn: function () {}, error: function () {} } }, { timeout: 3000 });
  } catch (e) { fail("the code did not load: " + String(e && e.message || e).slice(0, 160)); return out(); }
  if (typeof fn !== "function") { fail("the code does not define a function named buildScene"); return out(); }
  pass();

  var r;
  try { r = fn(THREE); } catch (e2) { fail("buildScene(THREE) threw: " + String(e2 && e2.message || e2).slice(0, 200)); return out(); }
  if (!r || typeof r !== "object") { fail("buildScene must return { scene, camera, update }"); return out(); }
  check(!!(r.scene && r.scene.isScene), "the returned scene is not a THREE.Scene");
  check(!!(r.camera && r.camera.isCamera), "the returned camera is not a THREE camera");
  check(typeof r.update === "function", "the returned update is not a function");
  if (errors.length) return out();

  function call(t) { try { r.update(t); return true; } catch (e3) { errors.push("update(" + t + ") threw: " + String(e3 && e3.message || e3).slice(0, 160)); return false; } }
  function meshes(pred) { var a = []; r.scene.traverse(function (o) { if (o.isMesh && (!pred || pred(o))) a.push(o); }); return a; }
  function lights() { var a = []; r.scene.traverse(function (o) { if (o.isLight) a.push(o); }); return a; }
  function wp(o) { o.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld); }
  function finite(label) {
    var bad = 0;
    r.scene.updateMatrixWorld(true);
    r.scene.traverse(function (o) {
      var p = o.position, s = o.scale, q = o.rotation;
      if (![p.x, p.y, p.z, s.x, s.y, s.z, q.x, q.y, q.z].every(isFinite)) bad++;
    });
    if (bad) errors.push(bad + " object(s) have a position, scale or rotation that is not a finite number " + label);
  }
  function geo(o, type) { return o.geometry && o.geometry.type === type; }

  if (!call(0)) return out();
  finite("after update(0)");

  if (task === "cube") {
    var box = meshes(function (o) { return geo(o, "BoxGeometry"); })[0];
    if (!box) errors.push("no Mesh with a BoxGeometry in the scene");
    if (!lights().length) errors.push("no light in the scene (a lit material would be black)");
    if (box) {
      var a = [box.rotation.x, box.rotation.y, box.rotation.z];
      if (call(1)) {
        var moved = Math.abs(box.rotation.x - a[0]) + Math.abs(box.rotation.y - a[1]) + Math.abs(box.rotation.z - a[2]);
        if (moved < 1e-3) errors.push("the cube's rotation is the same after update(0) and update(1)");
        finite("after update(1)");
      }
    }
  } else if (task === "solar") {
    var spheres = meshes(function (o) { return geo(o, "SphereGeometry"); });
    if (spheres.length !== 4) errors.push("expected exactly 4 SphereGeometry meshes (a sun and 3 planets), found " + spheres.length);
    else {
      var sun = null, planets = [];
      spheres.forEach(function (m) { if (wp(m).length() < 1e-6) sun = m; else planets.push(m); });
      if (!sun) errors.push("no sphere at the origin for the sun at t = 0");
      else if (planets.length !== 3) errors.push("expected 3 planets away from the sun, found " + planets.length);
      else {
        var d0 = planets.map(function (m) { return wp(m).length(); }), p0 = planets.map(wp);
        var sorted = d0.slice().sort(function (x, y) { return x - y; }), distinct = true;
        for (var i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] < 1) distinct = false;
        if (!distinct) errors.push("the three orbit radii are not at least 1 unit apart: " + sorted.map(function (x) { return x.toFixed(2); }).join(", "));
        if (call(2)) {
          if (wp(sun).length() > 1e-6) errors.push("the sun is not at the origin at t = 2");
          planets.forEach(function (m, k) {
            var p = wp(m), moved2 = p.distanceTo(p0[k]), d2 = p.length();
            if (moved2 < 1e-3) errors.push("planet " + (k + 1) + " does not move between update(0) and update(2)");
            else if (Math.abs(d2 - d0[k]) / d0[k] > 0.02) errors.push("planet " + (k + 1) + " does not keep its orbit radius (" + d0[k].toFixed(2) + " then " + d2.toFixed(2) + ")");
            if (Math.abs(p.y - p0[k].y) > 1e-3) errors.push("planet " + (k + 1) + " leaves the XZ plane");
          });
          finite("after update(2)");
        }
      }
    }
    if (!lights().length) errors.push("no light in the scene");
  } else if (task === "island") {
    var grounds = meshes(function (o) { return geo(o, "PlaneGeometry"); });
    if (!grounds.length) errors.push("no PlaneGeometry ground");
    else {
      var g = grounds[0];
      g.updateWorldMatrix(true, false);
      var q = new THREE.Quaternion(); g.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3());
      var n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      if (n.y < 0.9) errors.push("the PlaneGeometry ground is not horizontal facing up (its normal has y = " + n.y.toFixed(2) + "; a plane starts vertical)");
      var par = g.geometry.parameters || {};
      if (!(par.width >= 20 && par.height >= 20)) errors.push("the ground is smaller than 20 by 20");
      if (!g.receiveShadow) errors.push("the ground does not receive shadows");
    }
    var inst = null;
    r.scene.traverse(function (o) { if (o.isInstancedMesh && !inst) inst = o; });
    if (!inst) errors.push("no InstancedMesh for the trees");
    else {
      if (inst.count < 30) errors.push("the InstancedMesh holds " + inst.count + " instances, at least 30 are needed");
      var arr = inst.instanceMatrix.array, seen = {}, distinctN = 0, far = 0, nonfinite = 0;
      for (var k2 = 0; k2 < inst.count; k2++) {
        var x = arr[k2 * 16 + 12], y = arr[k2 * 16 + 13], z = arr[k2 * 16 + 14];
        if (![x, y, z].every(isFinite)) { nonfinite++; continue; }
        var key = x.toFixed(1) + "," + z.toFixed(1);
        if (!seen[key]) { seen[key] = 1; distinctN++; }
        if (Math.abs(x) > 25 || Math.abs(z) > 25) far++;
      }
      if (nonfinite) errors.push(nonfinite + " tree instance matrices are not finite");
      if (distinctN < 10) errors.push("only " + distinctN + " different tree positions (setMatrixAt was probably not called for each instance)");
      if (far) errors.push(far + " trees stand more than 25 units from the origin");
      if (!inst.castShadow) errors.push("the trees (InstancedMesh) do not cast shadows");
    }
    var sunL = lights().filter(function (l) { return l.isDirectionalLight; })[0];
    if (!sunL) errors.push("no DirectionalLight");
    else if (!sunL.castShadow) errors.push("the DirectionalLight does not cast shadows");
    if (r.camera.position.length() < 1) errors.push("the camera stands at the origin, inside the island");
  } else if (task === "photo") {
    /* a still life lit and shaded the way a photograph is: physical materials, a key light with shadows, a ground that receives them */
    var sph = meshes(function (o) { return geo(o, "SphereGeometry"); });
    if (sph.length !== 3) errors.push("expected exactly 3 SphereGeometry meshes (glass, metal, ceramic), found " + sph.length);
    var phys = meshes(function (o) { return o.material && o.material.isMeshPhysicalMaterial; });
    if (phys.length < 2) errors.push("expected MeshPhysicalMaterial on at least 2 meshes, found " + phys.length);
    var glassM = sph.filter(function (m) { return m.material && m.material.isMeshPhysicalMaterial && m.material.transmission >= 0.5; });
    if (!glassM.length) errors.push("no sphere has a MeshPhysicalMaterial with transmission of at least 0.5 (the glass sphere)");
    var metalM = sph.filter(function (m) { return m.material && m.material.metalness >= 0.8 && m.material.roughness <= 0.5; });
    if (!metalM.length) errors.push("no sphere has metalness >= 0.8 and roughness <= 0.5 (the metal sphere)");
    var rough = sph.map(function (m) { return m.material && m.material.roughness; }).filter(function (x) { return typeof x === "number"; });
    if (rough.length === 3 && Math.max.apply(null, rough) - Math.min.apply(null, rough) < 0.2) errors.push("the three spheres have nearly the same roughness; a photograph needs a spread of at least 0.2");
    meshes().forEach(function (m) { if (m.material && m.material.isMeshBasicMaterial) errors.push("a mesh uses MeshBasicMaterial, which ignores light; use a physically based material"); });
    var base = meshes(function (o) { return (geo(o, "BoxGeometry") || geo(o, "PlaneGeometry") || geo(o, "CylinderGeometry")) && o.receiveShadow; });
    if (!base.length) errors.push("no table or ground (Box, Plane or Cylinder geometry) with receiveShadow = true");
    var casters = sph.filter(function (m) { return m.castShadow; });
    if (casters.length < 3) errors.push("only " + casters.length + " of the 3 spheres cast shadows");
    var keyL = lights().filter(function (l) { return (l.isDirectionalLight || l.isSpotLight) && l.castShadow; })[0];
    if (!keyL) errors.push("no DirectionalLight or SpotLight with castShadow = true (the key light)");
    if (lights().length < 2) errors.push("a photograph needs at least 2 lights (key and fill), found " + lights().length);
    var c0 = r.camera.position.clone(), d0c = c0.length();
    if (d0c < 1) errors.push("the camera stands at the origin, inside the still life");
    if (call(2)) {
      var c2 = r.camera.position, moved3 = c2.distanceTo(c0);
      if (moved3 < 1e-3) errors.push("the camera does not move between update(0) and update(2)");
      else if (Math.abs(c2.length() - d0c) / d0c > 0.02) errors.push("the camera does not keep its distance from the origin (" + d0c.toFixed(2) + " then " + c2.length().toFixed(2) + ")");
      finite("after update(2)");
    }
  } else if (task === "lighthouse") {
    var groundL = meshes(function (o) {
      return (geo(o, "PlaneGeometry") || geo(o, "CircleGeometry") || geo(o, "CylinderGeometry")) && o.receiveShadow;
    });
    if (!groundL.length) errors.push("no ground (Plane, Circle or Cylinder) with receiveShadow = true");
    var instL = null;
    r.scene.traverse(function (o) { if (o.isInstancedMesh && !instL) instL = o; });
    if (!instL) errors.push("no InstancedMesh for coastal rocks or pines");
    else if (instL.count < 20) errors.push("the InstancedMesh holds " + instL.count + " instances, at least 20 are needed");
    var keyBeam = lights().filter(function (l) {
      return (l.isDirectionalLight || l.isSpotLight) && l.castShadow;
    })[0];
    if (!keyBeam) errors.push("no DirectionalLight or SpotLight with castShadow = true");
    if (!(r.scene.fog && r.scene.fog.isFogExp2)) errors.push("scene.fog is not FogExp2");
    if (r.camera.position.length() < 1) errors.push("the camera stands at the origin, inside the lighthouse");
    /* motion: mesh/light/group/Object3D (incl. SpotLight.target) OR vertex buffer changes */
    function hashPositions(arr) {
      if (!arr || !arr.length) return "0";
      var h = 2166136261, step = Math.max(1, Math.floor(arr.length / 64));
      for (var i = 0; i < arr.length; i += step) {
        h ^= Math.floor((arr[i] || 0) * 1000);
        h = Math.imul(h, 16777619);
      }
      return String(h) + ":" + arr.length;
    }
    var snap = [];
    var vertSnap = [];
    r.scene.traverse(function (o) {
      var isTarget = o.isObject3D && !o.isScene && (o.isLight || o.isMesh || o.isGroup ||
        (o.type === "Object3D") || (o.parent && o.parent.isSpotLight && o.parent.target === o));
      if (isTarget || o.isLight || o.isMesh || o.isGroup) {
        snap.push({
          o: o,
          px: o.position.x, py: o.position.y, pz: o.position.z,
          rx: o.rotation.x, ry: o.rotation.y, rz: o.rotation.z
        });
      }
      if (o.isSpotLight && o.target && o.target.isObject3D) {
        snap.push({
          o: o.target,
          px: o.target.position.x, py: o.target.position.y, pz: o.target.position.z,
          rx: o.target.rotation.x, ry: o.target.rotation.y, rz: o.target.rotation.z
        });
      }
      if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position) {
        vertSnap.push({
          o: o,
          h: hashPositions(o.geometry.attributes.position.array)
        });
      }
    });
    if (call(2)) {
      var movedL = false;
      snap.forEach(function (s) {
        var d = Math.abs(s.o.position.x - s.px) + Math.abs(s.o.position.y - s.py) + Math.abs(s.o.position.z - s.pz) +
          Math.abs(s.o.rotation.x - s.rx) + Math.abs(s.o.rotation.y - s.ry) + Math.abs(s.o.rotation.z - s.rz);
        if (d > 1e-3) movedL = true;
      });
      if (!movedL) {
        vertSnap.forEach(function (v) {
          var attr = v.o.geometry && v.o.geometry.attributes && v.o.geometry.attributes.position;
          if (attr && hashPositions(attr.array) !== v.h) movedL = true;
        });
      }
      if (!movedL) errors.push("nothing moves between update(0) and update(2) (lantern beam or ocean should animate)");
      finite("after update(2)");
    }
  } else if (task === "orrery") {
    var physO = meshes(function (o) { return o.material && o.material.isMeshPhysicalMaterial; });
    if (!physO.length) errors.push("no MeshPhysicalMaterial in the scene (glass/brass/ceramic contrast)");
    var receivers = meshes(function (o) { return o.receiveShadow; });
    var casters = meshes(function (o) { return o.castShadow; });
    if (!receivers.length) errors.push("no mesh with receiveShadow = true");
    if (!casters.length) errors.push("no mesh with castShadow = true");
    var shadowKey = lights().filter(function (l) {
      return (l.isDirectionalLight || l.isSpotLight) && l.castShadow;
    })[0];
    if (!shadowKey) errors.push("no DirectionalLight or SpotLight with castShadow = true (the key light)");
    if (lights().length < 2) errors.push("an orrery needs at least 2 lights (key and fill), found " + lights().length);
    if (r.camera.position.length() < 1) errors.push("the camera stands at the origin, inside the orrery");
    /* >=3 orbital objects that move with t and keep their radii */
    var movers = meshes(function (o) { return !o.isInstancedMesh; });
    var p0o = movers.map(wp), d0o = movers.map(function (m) { return wp(m).length(); });
    if (call(2)) {
      var orbiting = 0;
      movers.forEach(function (m, k) {
        var p = wp(m), movedO = p.distanceTo(p0o[k]), d2 = p.length();
        if (movedO > 1e-3 && d0o[k] > 0.2 && Math.abs(d2 - d0o[k]) / d0o[k] <= 0.05) orbiting++;
      });
      if (orbiting < 3) errors.push("expected at least 3 orbital objects that move while keeping radius, found " + orbiting);
      finite("after update(2)");
    }
  } else { errors.push("unknown task " + task); }

  /* optional visual checks (fifth argument "visual"): lighting contrast, materials, atmosphere and framing from
     js/evelyn_visual_craft.js. Off by default so the structural benchmark stays as it was. The permission model needs
     one more --allow-fs-read=<js/evelyn_visual_craft.js> for this. */
  if (process.argv[4] === "visual" && !errors.length) {
    var VC = require(require("path").join(__dirname, "..", "evelyn_visual_craft.js"));
    /* the kind of scene (space, outdoor, studio) comes from the task name, so a still life is not asked for stars and an island is not asked for a starfield;
       before 2026-11-23 this passed requireAtmosphere for every task but the cube, which pushed a starfield into the still life (see README) */
    var visualHint = task;
    if (task === "lighthouse") visualHint = "outdoor lighthouse ocean island";
    if (task === "orrery") visualHint = "studio tabletop orrery";
    VC.verifySceneVisuals(THREE, r.scene, r.camera, { taskHint: visualHint }).forEach(function (m) { errors.push(m); });
  }

  if (warns.length) errors.push("three.js warned: " + warns[0].slice(0, 160));
  out();
});
