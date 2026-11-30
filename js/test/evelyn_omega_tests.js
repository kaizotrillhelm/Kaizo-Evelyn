/* evelyn_omega_tests.js - Stage 2D: Omega paradigms + IR compiler + batched matvec.
   Run: node js/test/evelyn_omega_tests.js */
"use strict";

var Omega = require("../evelyn_omega_core.js");
var IR = require("../evelyn_ir_compiler.js");
var Turbo = require("../evelyn_turbo.js");
var Spec = require("../evelyn_speculate.js");
var MDL = require("../evelyn_mdl.js");
var Synth = require("../evelyn_synth_coder.js");
var Train = require("../evelyn_train.js");
var Mem = require("../evelyn_memt_loop.js");
var T3 = require("../evelyn_roy3.js");

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  PASS: " + name + (detail ? " (" + detail + ")" : "")); }
  else { failed++; console.log("  FAIL: " + name + (detail ? " -> " + detail : "")); }
}

console.log("=== OMEGA: optics / PDA / TRM / Levin / Continuum / Probe / EFE / Huxley ===");
(function () {
  /* Immutable prop lens + structural eq — laws must hold without mutating the source record. */
  function shallowEq(a, c) {
    var k;
    if (a === c) return true;
    if (!a || !c || typeof a !== "object" || typeof c !== "object") return false;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k) && a[k] !== c[k]) return false;
    for (k in c) if (Object.prototype.hasOwnProperty.call(c, k) && a[k] !== c[k]) return false;
    return true;
  }
  var lens = Omega.propLens(
    function (s) { return s.x; },
    function (s, v) {
      var o = {}, k;
      for (k in s) if (Object.prototype.hasOwnProperty.call(s, k)) o[k] = s[k];
      o.x = v;
      return o;
    }
  );
  var laws = Omega.verifyLensLaws(lens, { x: 1, y: 2 }, 9, shallowEq);
  check("propLens laws hold", laws.ok, JSON.stringify(laws));

  var pulled = Omega.pullBackVisualCraft("var scene=new THREE.Scene();\nscene.background=new THREE.Color(0);\nvar camera=new THREE.PerspectiveCamera(50,1,0.1,100);\ncamera.position.set(1,1,1);", ["camera framing"]);
  check("pullBackVisualCraft adds lookAt", /camera\.lookAt/.test(pulled.code), (pulled.fixes || []).join(","));

  var pda = new Omega.ReachablePdaMask({ mode: "js", budget: 64 });
  pda.observe("function f(){");
  check("PDA tracks open brace", pda.stack.length === 1 && pda.stack[0] === "{");
  pda.observe("}");
  check("PDA closes brace", pda.stack.length === 0);

  var trm = new Omega.TinyRecursivePlanner({ D: 8, steps: 2, seed: 1 });
  var x = [0.1, 0.2, 0.3, 0, 0, 0, 0, 0], y = [0.5, 0.4, 0.3, 0, 0, 0, 0, 0];
  var loss0 = trm.trainStep(x, y);
  var loss1 = trm.trainStep(x, y);
  check("TRM trains (finite loss)", isFinite(loss0) && isFinite(loss1), "l0=" + loss0);

  var lev = Omega.levinEGraphSearch({
    start: "",
    ops: [
      function (e) { return e + "a"; },
      function (e) { return e + "b"; }
    ],
    goal: function (e) { return e === "ab"; },
    budget: 40
  });
  check("levinEGraphSearch finds ab", !!(lev.best && lev.best.expr === "ab"), "exp=" + lev.expanded);

  var cm = new Omega.ContinuumMemory({ D: 16, eta: 0.5, surpriseGate: 0.01, decay: 0.9 });
  var k = new Float32Array(16), v = new Float32Array(16), i;
  for (i = 0; i < 16; i++) { k[i] = (i === 0 ? 1 : 0); v[i] = i / 16; }
  var wr = cm.write(k, v);
  var got = cm.read(k);
  check("ContinuumMemory write fires", wr && wr.wrote === true, "s=" + (wr && wr.surprise));
  check("ContinuumMemory read tracks value", got && Math.abs(got[1] - v[1]) < 0.35, "g1=" + (got && got[1]));

  var pl = new Omega.ProbeLadder();
  pl.add(0, "syntax", 1, function (c) { return { ok: String(c).indexOf("{") >= 0 }; });
  pl.add(1, "value", 5, function (c) { return { ok: /return/.test(c) }; });
  var prOk = pl.run("function f(){ return 1; }");
  var prBad = pl.run("no braces");
  check("ProbeLadder passes good candidate", prOk.ok === true);
  check("ProbeLadder fails cheap tier first", prBad.ok === false && prBad.failedAt && prBad.failedAt.name === "syntax");

  var agent = new Omega.ActiveCompilerAgent();
  var ch = agent.choose({ visualErrors: 2, structuralErrors: 0, cost: 1 });
  check("ActiveCompilerAgent chooses an action", !!(ch && ch.action), ch && ch.action);
  var obs = agent.observe(1, 0);
  check("Lyapunov observe returns V", isFinite(obs.V), "V=" + obs.V);

  var hx = new Omega.HuxleyGodelArchive({ seed: 5 });
  hx.record("niche_a", { code: "1" }, 0.8, true);
  hx.record("niche_a", { code: "2" }, 0.9, true);
  var best = hx.niches.niche_a && hx.niches.niche_a.best;
  check("Huxley keeps best niche score", best && best.score >= 0.8, "s=" + (best && best.score));
})();

console.log("\n=== OMEGA: SceneIR / WebIR (no held-out widgets) ===");
(function () {
  var scene = IR.compileSceneIR(IR.defaultSceneIR());
  check("SceneIR emits buildScene", /function buildScene\(THREE\)/.test(scene), "len=" + scene.length);
  check("SceneIR has no lighthouse/orrery tokens", !/lighthouse|orrery|hasModal|hasCrudList/i.test(scene));

  var web = IR.compileWebIR(IR.defaultWebIR());
  check("WebIR emits HTML", /^<!DOCTYPE html>/i.test(web) && /<main>/.test(web));
  check("WebIR has no held-out task ids",
    !/web_landing|web_dashboard|three_lighthouse|three_orrery/.test(web));

  var det = IR.detectAndCompile(JSON.stringify(IR.defaultSceneIR()));
  check("detectAndCompile scene", det.ok && det.kind === "scene");
  var detW = IR.detectAndCompile(JSON.stringify(IR.defaultWebIR()));
  check("detectAndCompile web", detW.ok && detW.kind === "web");

  if (MDL && MDL.isHeldOutTaskId) {
    check("MDL still marks held-out ids", MDL.isHeldOutTaskId("web_landing") === true);
  }
})();

console.log("\n=== OMEGA: batched matvec + ParallelVerification ===");
(function () {
  var rows = 8, cols = 8;
  var w = new Int8Array(rows * cols), sc = new Float32Array(rows), r, c;
  for (r = 0; r < rows; r++) {
    sc[r] = 0.01;
    for (c = 0; c < cols; c++) w[r * cols + c] = ((r + c) % 7) - 3;
  }
  var t = { rows: rows, cols: cols, w: w, scale: sc };
  var x0 = new Float32Array(cols), x1 = new Float32Array(cols);
  for (c = 0; c < cols; c++) { x0[c] = c / cols; x1[c] = 1 - c / cols; }
  var y0 = new Float32Array(rows), y1 = new Float32Array(rows);
  var y0s = new Float32Array(rows), y1s = new Float32Array(rows);
  Turbo.matvecBatch4(t, x0, x1, null, null, y0, y1, null, null);
  Turbo.matvecBlocked4(t, x0, y0s);
  Turbo.matvecBlocked4(t, x1, y1s);
  var maxD = 0;
  for (r = 0; r < rows; r++) {
    maxD = Math.max(maxD, Math.abs(y0[r] - y0s[r]), Math.abs(y1[r] - y1s[r]));
  }
  check("matvecBatch4 matches matvecBlocked4", maxD < 1e-5, "maxDiff=" + maxD);

  var pv = new Spec.ParallelVerification({ maxBatch: 4 });
  var vr = pv.verify(["hel", "hello", "nope"], "hello world");
  check("ParallelVerification picks longest prefix", vr.best && vr.best.text === "hello" && vr.best.ok);
})();

console.log("\n=== OMEGA: ContinuumMemory on MemT + synth exports ===");
(function () {
  var tr = new Train.EvelynTrainer({
    format: "roy3", D: 32, L: 2, H: 4, HID: 64, CTX: 96,
    NHEADS: 0, trainLoops: 1, seed: 21, maxTargetTokens: 16
  });
  tr.train([{ prompt: "RT:add", target: "function add(a,b){return a+b;}" }], { epochs: 1, batchSize: 1, lr: 0.02 });
  var m = new T3.Roy3Model();
  m.loadFromArrayBuffer(tr.exportBinary().buffer);
  Mem.installAdaptiveLoopAndMemT(m, { continuum: true });
  if (m.beginMemCapture) m.beginMemCapture();
  m.reset();
  m.step(65, 0, true);
  var n = m.commitTurn();
  check("commitTurn returns count", n >= 0, "n=" + n);
  check("getContinuumMemory present", !!(m.getContinuumMemory && m.getContinuumMemory()), "ok");
  check("EvelynSynthCoder export", !!(Synth && Synth.EvelynSynthCoder));
})();

console.log("\n=== OMEGA RESULTS: " + passed + " passed, " + failed + " failed ===");
process.exit(failed ? 1 : 0);
