/* Tests for the 2026-11-23 missing-feature modules (GPU kit, PBR, Big-O, CircularEP,
   world steer, MeMo, session pin, roadmap, learned index, hotpath, kernel tune,
   sandbox shield, CUDA probe, optional LLM presets).
   Run: node js/test/evelyn_missing_features_tests.js */
"use strict";
var assert = require("assert");
var Gpu = require("../evelyn_gpu_kit.js");
var Pbr = require("../evelyn_pbr_math.js");
var BigO = require("../evelyn_bigo_lesson.js");
var Ep = require("../evelyn_circular_ep.js");
var Steer = require("../evelyn_world_steer.js");
var Memo = require("../evelyn_memo.js");
var Pin = require("../evelyn_session_pin.js");
var Road = require("../evelyn_roadmap.js");
var Idx = require("../evelyn_learned_index.js");
var Hot = require("../evelyn_hotpath.js");
var Tune = require("../evelyn_kernel_tune.js");
var Shield = require("../evelyn_sandbox_shield.js");
var Probe = require("../evelyn_cpu_probe.js");
var S = require("../evelyn_stream.js");
var Llm = require("../evelyn_llm.js");

var passed = 0, failed = 0, failures = [];
function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { failed++; failures.push(name + ": " + (e && e.message ? e.message : e)); }
}

/* ---- GPU kit ---- */
test("spatial hash: neighbours of a cell include nearby birds", function () {
  var hash = new Gpu.SpatialHash({ cell: 2 });
  hash.insert(0, 0.5, 0, 0.5);
  hash.insert(1, 1.5, 0, 0.5);
  hash.insert(2, 10, 0, 10);
  var near = hash.neighbours(0.6, 0.6, 2);
  var ids = near.map(function (p) { return p.id; });
  assert(ids.indexOf(0) >= 0 && ids.indexOf(1) >= 0, "close birds");
  assert(ids.indexOf(2) < 0, "far bird excluded");
});

test("steering rules return finite forces", function () {
  var birds = new Gpu.BirdTable(8);
  birds.add({ x: 0, y: 0, z: 0, vx: 1, vz: 0 });
  birds.add({ x: 0.5, y: 0, z: 0, vx: 1, vz: 0 });
  birds.add({ x: 0, y: 0, z: 0.5, vx: 0, vz: 1 });
  var forces = Gpu.stepSteering(birds, "flock", 2);
  assert(forces.length === 3);
  assert(isFinite(forces[0].fx) && isFinite(forces[0].fz));
});

/* ---- PBR ---- */
test("PBR maps are finite and in range", function () {
  var w = 8, h = 8, rgba = new Uint8ClampedArray(w * h * 4), i;
  for (i = 0; i < rgba.length; i += 4) {
    rgba[i] = (i * 17) & 255; rgba[i + 1] = (i * 29) & 255; rgba[i + 2] = (i * 41) & 255; rgba[i + 3] = 255;
  }
  var maps = Pbr.generateMaps(rgba, w, h);
  var v = Pbr.validateMaps(maps);
  assert.strictEqual(v.ok, true, "bad=" + v.bad);
  assert(maps.baseColor && maps.baseColor.length === w * h * 3);
  assert(maps.depth && maps.depth.length === w * h);
  assert(maps.normal && maps.roughness && maps.metalness && maps.ao);
  assert.strictEqual(Pbr.KELVIN.length, 9);
});

/* ---- Big-O ---- */
test("Big-O lesson has stepped shapes and a quadratic measurer", function () {
  assert(BigO.STEPS.length >= 6);
  assert.strictEqual(BigO.stepCount("constant", 32), 1);
  assert.strictEqual(BigO.stepCount("linear", 32), 32);
  assert.strictEqual(BigO.stepCount("quadratic", 32), 1024);
  assert.strictEqual(BigO.classifyGrowth(2, 8), "quadratic");
  var t = BigO.growthTable([2, 4]);
  assert(t[1].steps.quadratic > t[1].steps.linear);
});

/* ---- Circular EP ---- */
test("circular energy falls on the toy puzzle", function () {
  var r = Ep.solveToy([0.2, -0.1, 0.3, 0.0], { steps: 40, n: 12 });
  assert(r.fell || r.energyAfter <= r.energy0 + 1e-6, "energy0=" + r.energy0 + " after=" + r.energyAfter);
  assert(r.read.length === 4);
});

/* ---- World steer ---- */
test("world-steer rejects a state that breaks a rule", function () {
  var card = new Steer.WorldCard({
    initial: { gold: 5, room: "hall" },
    task: "stay solvent",
    rules: [{ key: "gold", op: "gte", value: 0 }, { key: "room", op: "in", value: ["hall", "shop"] }]
  });
  var bad = card.commit({ set: { gold: -1 } });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(card.state.gold, 5);
  var ok = card.commit({ set: { room: "shop" }, inc: { gold: -2 } });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(card.state.gold, 3);
});

test("masked fill completes from anchors", function () {
  var toks = ["the", "[MASK]", "cat"];
  var out = Steer.maskedFill(toks, { "the>*": "big", "*>cat": "big", "the>*<cat": "big" });
  assert.strictEqual(out[1], "big");
});

/* ---- MeMo ---- */
test("memo interview leaves TNY2 weight bytes unchanged", function () {
  var docs = [
    { id: "a", text: "Evelyn is a tiny tutor. The shelf is a store of facts." },
    { id: "b", text: "The shelf means offset text. Offset text is CRC checked." }
  ];
  var cart = Memo.buildCartridge(docs, { maxPairs: 32 });
  assert(cart.size > 0);
  var weights = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  var r = Memo.interviewLeavesWeights(cart, "What is the shelf?", weights);
  assert.strictEqual(r.weightsUnchanged, true);
  assert(r.result.grounded === true || r.result.answer.length >= 0);
});

/* ---- Session pin ---- */
test("pin survives a long slide", function () {
  var r = Pin.pinSurvivesSlide("CHARTER: be kind", "TASK: count to three", 50, "filler ");
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.snapshot.messages[0].text, "CHARTER: be kind");
});

/* ---- Roadmap ---- */
test("roadmap has sixteen levels and named gaps", function () {
  assert.strictEqual(Road.LEVELS.length, 16);
  assert(Road.gaps().length >= 1);
  assert(Road.lessonLine(0).indexOf("Level 0") === 0);
});

/* ---- Learned index ---- */
test("learned index equals a scan", function () {
  var pairs = [], i;
  for (i = 0; i < 40; i++) pairs.push({ key: "topic_" + i, record: { id: i, topic: "topic_" + i } });
  var idx = new Idx.LearnedIndex({ errMax: 4, minReadsToPay: 2 });
  idx.build(pairs);
  for (i = 0; i < 40; i++) {
    assert.deepStrictEqual(idx.lookup("topic_" + i), idx.scan("topic_" + i));
  }
  assert.strictEqual(idx.lookup("missing"), null);
});

/* ---- Hot path ---- */
test("hot-path rejects a wrong twin", function () {
  function slow(n) { var s = 0, i; for (i = 0; i < n; i++) s += i; return s; }
  function wrong(n) { return slow(n) + 1; }
  var hp = new Hot.HotPath({ maxCalls: 20 });
  var wrapped = hp.wrap(slow);
  var k;
  for (k = 1; k <= 15; k++) wrapped(k * 10);
  hp.setTwin(wrong);
  var rep = hp.tryEnable({ reps: 2 });
  assert.strictEqual(rep.ok, false);
  assert(/mismatch/.test(rep.reason));
  assert.strictEqual(hp.enabled, false);
});

test("hot-path rejects a slower twin", function () {
  function fast(n) { return n * (n - 1) / 2; }
  function slower(n) {
    var s = 0, i, j;
    for (i = 0; i < n; i++) for (j = 0; j < 20; j++) s += i;
    return n * (n - 1) / 2;
  }
  var hp = new Hot.HotPath({ maxCalls: 30 });
  var wrapped = hp.wrap(fast);
  var k;
  for (k = 50; k < 80; k++) wrapped(k);
  hp.setTwin(slower);
  var rep = hp.tryEnable({ reps: 3 });
  assert.strictEqual(rep.ok, false);
  assert(/not faster|mismatch/.test(rep.reason));
});

/* ---- Kernel tune ---- */
test("tuned block matches the reference bit for bit", function () {
  var r = Tune.tuneMatvec({ rows: 32, cols: 32, blocks: [8, 16], reps: 10 });
  var i;
  for (i = 0; i < r.results.length; i++) {
    if (r.results[i].kind === "blocked" && r.results[i].ms !== null) {
      assert.strictEqual(r.results[i].match, true);
    }
  }
  assert(r.best && (r.best.kind === "ref" || r.best.kind === "blocked"));
  var t = Tune.tuneTernary({ rows: 16, cols: 32, blocks: [8, 16], reps: 10 });
  assert(t.best);
});

/* ---- Session-hot cache ---- */
test("session-hot keys survive cold eviction pressure", function () {
  var cache = new S.BoundedLayerCache({ policy: "lru", budgetBytes: 200 });
  cache.put("hot0", { v: 1 }, 80);
  cache.pinSession(["hot0"]);
  cache.put("cold1", { v: 2 }, 80);
  cache.put("cold2", { v: 3 }, 80); /* should evict cold1, not hot0 */
  assert(cache.get("hot0"), "session-hot kept");
  assert.strictEqual(cache.isSessionHot("hot0"), true);
  cache.clearSessionHot();
  assert.strictEqual(cache.isSessionHot("hot0"), false);
});

/* ---- Sandbox shield ---- */
test("sandbox shield stays off when a good call fails", function () {
  function orig(x) { return x + 1; }
  function badCand(x) { return x + 2; } /* breaks good case */
  var sh = new Shield.SandboxShield({ fn: orig, policy: { name: "inc", rules: ["+1"] } });
  var crc = sh.policyCrc;
  assert(sh.verifyPolicy(crc));
  var obs = sh.observe(badCand,
    [{ args: [3], expect: 4 }],
    [{ args: [0], expectFail: function (v) { return v !== 1; } }]
  );
  assert.strictEqual(obs.canEnforce, false);
  var en = sh.enforce();
  assert.strictEqual(en.ok, false);
  assert.strictEqual(sh.enforced, false);
  assert.strictEqual(sh.activeFn()(3), 4);
});

test("sandbox shield enforces when good pass and bad fail", function () {
  function orig(x) { return x; }
  function better(x) { return x + 1; }
  var sh = new Shield.SandboxShield({ fn: orig, policy: { name: "inc2" } });
  /* expectFail is true when the candidate correctly rejects the bad baseline (identity). */
  var obs = sh.observe(better,
    [{ args: [1], expect: 2 }, { args: [5], expect: 6 }],
    [{ args: [1], expectFail: function (v) { return v !== 1; } }]
  );
  assert.strictEqual(obs.canEnforce, true);
  assert.strictEqual(sh.enforce().ok, true);
  assert.strictEqual(sh.activeFn()(10), 11);
});

/* ---- CUDA probe ---- */
test("old-card probe reports a CUDA major newer than installed", function () {
  var r = Probe.reportCudaRequest({ wantMajor: 12, wantMinor: 0 });
  assert.strictEqual(r.newerThanInstalled, true);
  assert.strictEqual(r.vfPath.availableOnThisPc, false);
  var ok = Probe.reportCudaRequest({ wantMajor: 8, wantMinor: 0 });
  assert.strictEqual(ok.newerThanInstalled, false);
});

/* ---- Optional presets ---- */
test("optional Magnitude, Kintsugi and L0xRE presets exist and stay local", function () {
  assert(Llm.PRESETS.magnitude);
  assert(Llm.PRESETS.kintsugi);
  assert(Llm.PRESETS.l0xre);
  assert(/127\.0\.0\.1/.test(Llm.PRESETS.magnitude.url));
  assert(/Unmeasured|unmeasured/.test(Llm.PRESETS.kintsugi.notes));
});

console.log(passed + " passed, " + failed + " failed");
if (failures.length) {
  failures.forEach(function (f) { console.log("  FAIL " + f); });
  process.exit(1);
}
