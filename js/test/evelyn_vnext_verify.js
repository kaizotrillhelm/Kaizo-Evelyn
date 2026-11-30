/* js/test/evelyn_vnext_verify.js - Deterministic verification & benchmark harness for Evelyn vNext.
   Run: node js/test/evelyn_vnext_verify.js */
"use strict";

var Train = require("../evelyn_train.js");
var T3 = require("../evelyn_roy3.js");
var Turbo = require("../evelyn_turbo.js");
var MB = require("../evelyn_memory_budget.js");
var MF = require("../evelyn_manual_forge.js");
var Boost = require("../evelyn_invention_boosters.js");
var Inv = require("../evelyn_invention_loop.js");
var Synth = require("../evelyn_synth_coder.js");

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  PASS: " + name + (detail ? " (" + detail + ")" : "")); }
  else { failed++; console.log("  FAIL: " + name + (detail ? " -> " + detail : "")); }
}

console.log("=== 1. CORE BUG REGRESSION CHECKS ===");

/* 1A. CTX overflow / NaN regression (the exact _probe_nan.mjs scenario!) */
var tr = new Train.EvelynTrainer({ format: "roy3", D: 32, L: 2, H: 4, HID: 64, CTX: 64, NHEADS: 5, seed: 8, maxTargetTokens: 40 });
var longRow = [{ prompt: new Array(120).join("function foo(x) { return x + 1; } "), target: "function clamp(x,a,b){return Math.max(a,Math.min(b,x));}", heads: [0.2, 0, 1, 0, 0] }];
var hist = tr.train(longRow, { epochs: 3, batchSize: 1, lr: 0.01 });
check("evelyn_train.js CTX overflow produces finite loss (0 NaNs)",
  isFinite(hist[hist.length - 1].lmLoss) && isFinite(hist[hist.length - 1].headLoss),
  "lmLoss=" + hist[hist.length - 1].lmLoss.toFixed(4));

/* 1B. EvelynTurbo trainLoops=2 exactness vs unpatched Roy3Model */
var trL2 = new Train.EvelynTrainer({ format: "roy3", D: 32, L: 2, H: 4, HID: 64, CTX: 128, NHEADS: 5, trainLoops: 2, seed: 5 });
var binL2 = trL2.exportBinary();
var mBase = new T3.Roy3Model(); mBase.loadFromArrayBuffer(binL2.buffer);
var mTurb = new T3.Roy3Model(); mTurb.loadFromArrayBuffer(binL2.buffer);
Turbo.install(mTurb, { wasmSimd: true, bitSparse: true });
var rB = mBase.thinkWithMargin("RT:build scene", 16);
var rT = mTurb.thinkWithMargin("RT:build scene", 16);
check("EvelynTurbo preserves trainLoops=2 output parity vs Roy3Model",
  rB.text === rT.text && Math.abs(rB.headsProb[0] - rT.headsProb[0]) < 1e-4,
  "match=" + (rB.text === rT.text));

/* 1C. MemoryBudgetLedger releasedCumulative no longer NaN */
var led = new MB.MemoryBudgetLedger({ budgetBytes: 4096 });
var tk = led.reserve("kv_page", 512, "p1");
led.release(tk);
check("MemoryBudgetLedger.releasedCumulative tracks exact bytes (not NaN)",
  led.snapshot().releasedCumulative === 512, "released=" + led.snapshot().releasedCumulative);

/* 1D. ManualForge comment/template delimiter safety */
var forge = new MF.ManualForge({ lang: "javascript", apiName: "Demo" });
var vCmt = forge.verifyApiCode("function ok() { // smiley :) and unmatched (\n  var s = `template (`; return 1; }");
check("ManualForge ignores delimiters inside comments & template strings", vCmt.ok, vCmt.errors.join("; "));

console.log("\n=== 2. FINITE-DIFFERENCE GRADIENT CHECK (DualHeadPolicyValueNet) ===");
var net = new Synth.DualHeadPolicyValueNet(Synth.FEATURE_DIM, 16);
var xVec = Synth.featurizeStateGoal([-4, 2, 6, 10], 3);
function lossOnly(n, x, targetOpIdx, targetDistNorm) {
  var fwd = n.forward(x);
  var policyLoss = -Math.log(Math.max(fwd.probs[targetOpIdx], 1e-12));
  var valueDiff = fwd.value - targetDistNorm;
  return policyLoss + 1.5 * (0.5 * valueDiff * valueDiff);
}
net.zeroGrad();
net.accumulateSample(xVec, 3, 0.5);
var eps = 1e-5, maxRelErr = 0, layers = [net.fc1, net.fc2, net.policyHead, net.valueHead];
for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  for (var wi = 0; wi < Math.min(6, L.W.length); wi++) {
    var orig = L.W[wi], analytic = L.dW[wi];
    L.W[wi] = orig + eps; var lPlus = lossOnly(net, xVec, 3, 0.5);
    L.W[wi] = orig - eps; var lMinus = lossOnly(net, xVec, 3, 0.5);
    L.W[wi] = orig;
    var numeric = (lPlus - lMinus) / (2 * eps);
    var rel = Math.abs(analytic - numeric) / Math.max(1e-6, Math.abs(analytic) + Math.abs(numeric));
    if (rel > maxRelErr) maxRelErr = rel;
  }
}
check("Hand-written Policy+Value backprop matches finite differences (< 1e-4)",
  maxRelErr < 1e-4, "maxRelErr=" + maxRelErr.toExponential(2));

console.log("\n=== 3. WAKE-SLEEP NEURO-SYMBOLIC SYNTHESIS & BENCHMARK ===");
var coder = new Synth.EvelynSynthCoder({ seed: 2026 });
var tTrain0 = Date.now();
var tr1 = coder.train({ epochs: 10, numDreams: 3200 });
var trainMs1 = Date.now() - tTrain0;

var curriculum = [
  [{ input: [-3, 4, 8, -1, 12], output: 10 }, { input: [2, -5, 6, 10, -2], output: 8 }, { input: [-1, 10, 2, 14], output: 8 }],
  [{ input: [-2, 4, 6, -9, 8], output: 12 }, { input: [10, -1, 2, 4], output: 9 }, { input: [-5, 2, 8, 4, -3], output: 11 }],
  [{ input: [-4, 2, 6, -1, 10], output: 1 }, { input: [8, -9, 4, 12, 6], output: 3 }, { input: [-2, 1, 3, 9, -5, 11], output: 2 }]
];
var cSolved = 0;
for (var ci = 0; ci < curriculum.length; ci++) if (coder.synthesizeProgram(curriculum[ci]).found) cSolved++;
check("Wake 1 curriculum solve rate", cSolved === 3, cSolved + "/3 solved (train " + trainMs1 + " ms)");

var macroRes = coder.discoverAndInstallMacro(2);
check("Sleep MDL macro invention & dynamic policy expansion",
  !!macroRes && macroRes.macro.name.indexOf("filterPos_movingAvg2") >= 0,
  macroRes ? macroRes.macro.name : "none");

coder.train({ epochs: 10, numDreams: 3400 });

var bossSpec = [
  { input: [-4, 12, 2, -1, 10, 4], output: 4 },
  { input: [10, -3, 2, 4, 14],     output: 18 },
  { input: [-7, 4, 14, 2, 6, -2],  output: 10 }
];
var bossHoldout = [{ input: [8, -2, 12, 2, 8], output: 10 }];

var tB0 = Date.now();
var blindBoss = coder.synthesizePipeline(bossSpec, { useNeural: false, maxDepth: 6, maxExpansions: 25000, remember: false });
var blindMs = Date.now() - tB0;

var tN0 = Date.now();
var neuralBoss = coder.synthesizeProgram(bossSpec, { useNeural: true, maxDepth: 6, maxExpansions: 25000 });
var neuralMs = Date.now() - tN0;

var bossOk = false;
try {
  bossOk = neuralBoss.found && coder.verifyGeneratedJS(neuralBoss.code, bossSpec.concat(bossHoldout));
} catch (eBoss) {
  bossOk = false;
}
check("6-step novel cross-manual program solved & passes unseen holdout",
  bossOk,
  "blind=" + (blindBoss.found ? blindBoss.explored : ">" + blindBoss.explored) + " (" + blindMs + "ms) vs neural=" + neuralBoss.explored + " (" + neuralMs + "ms)");

var branchSpec = [
  { input: [-5, 3, 7], output: 10 }, { input: [4, -2, 9, -1], output: 13 },
  { input: [2, 6, 10], output: 8 },  { input: [4, 12, 6, 2], output: 9 }
];
var branchHoldout = [{ input: [-1, 5, 5], output: 10 }, { input: [10, 20, 4], output: 15 }];
var br = coder.synthesizeProgram(branchSpec, { useNeural: true });
var brOk = false;
try {
  brOk = br.found && br.kind === "branch" && coder.verifyGeneratedJS(br.code, branchSpec.concat(branchHoldout));
} catch (eBr) {
  brOk = false;
}
check("Conditional `if / else` novel synthesis passes unseen holdout",
  brOk,
  "explored=" + br.explored);

/* Serialization roundtrip */
var restored = Synth.EvelynSynthCoder.fromJSON(coder.toJSON());
var br2 = restored.synthesizeProgram(branchSpec, { useNeural: true });
check("Brain JSON round-trip preserves weights & invented macros", br2.found && restored.library.length === coder.library.length);

console.log("\n=== 4. FUSED DUAL-PHASE INVENTOR + BOOSTERS + E-GRAPH TEST ===");
var shaper = new Boost.SmoothScoreShaper({
  fnName: "distSq",
  rungs: [
    { name: "basic", input: [3, 4], check: function (o) { return o === 25; } },
    { name: "zero",  input: [0, 0], check: function (o) { return o === 0; } }
  ]
});
/* Mock client: Gen 1 emits partial rung (passes zero, fails basic); Gen 2 emits unoptimized passing code (Math.pow) */
var callIdx = 0;
var mockReplies = [
  "Idea: baseline\n```js\nfunction distSq(p) { return 0; }\n```",
  "Idea: partial fix\n```js\nfunction distSq(p) { return Math.pow(p[0], 2) + Math.pow(p[1], 2); }\n```",
  "Idea: clean\n```js\nfunction distSq(p) { return p[0]*p[0] + p[1]*p[1]; }\n```"
];
var mockClient = {
  temperature: 0.4,
  chat: function (msgs, eff, cb) { cb(null, mockReplies[Math.min(callIdx++, mockReplies.length - 1)]); }
};
var inv = new Inv.DualPhaseInventor({ client: mockClient, shaper: shaper, generations: 1, refineSteps: 1 });
inv.invent("Compute squared Euclidean distance distSq([x,y])", function (err, res) {
  check("DualPhaseInventor climbs partial rung, applies E-Graph rewrite, lifts concept & records taste",
    !err && res.bestPassing && res.bestPassing.ok && res.egraphWins >= 1 && res.liftedConcepts >= 1 && res.tastePairs >= 1,
    "egraphWins=" + (res && res.egraphWins) + " lifted=" + (res && res.liftedConcepts) + " tastePairs=" + (res && res.tastePairs));

  console.log("\n==========================================");
  console.log("EVELYN vNEXT VERIFY: " + passed + " passed, " + failed + " failed.");
  console.log("==========================================");
  process.exit(failed ? 1 : 0);
});
