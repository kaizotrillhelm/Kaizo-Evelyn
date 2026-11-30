/* js/test/evelyn_synth_data_tests.js - Comprehensive tests for Seed-to-Synthetic Data Forge
   & Own-vs-Stronger GPU Training Planner (js/evelyn_synth_data.js).
   Run: node js/test/evelyn_synth_data_tests.js */
"use strict";

var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var SD = require(path.join(ROOT, "js", "evelyn_synth_data.js"));
var T3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));

var pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log("  ok   " + msg); }
  else { fail++; console.log("  FAIL " + msg); }
}

/* 1. Multi-format seed parsing & profiling (JSONL, CSV with linear laws, Markdown/Text) */
var csvSeed = [
  "site,head_m,flow_ls,net_head_m,watts",
  "Cedar,10,5,9.2,325",
  "Granite,20,5,18.4,650",
  "Willow,30,5,27.6,975",
  "Beacon,40,5,36.8,1300"
].join("\n");
var csvProf = SD.profileSeedDataset(csvSeed);
ok(csvProf.format === "csv" && csvProf.seedTabularCount === 4, "CSV seed parsed with 4 tabular rows");
ok(csvProf.tabular.relations.length >= 2, "Tabular analyzer discovers exact linear laws (net_head_m & watts vs head_m)");

var textSeed = [
  "# Field Rehydration",
  "Mix 6 level teaspoons sugar and 0.5 level teaspoon salt into 1 L boiled cooled water.",
  "",
  "Q: How should Dr. Candor verify borehole depth?",
  "A: Measure closed-pipe fundamental resonance in Hz and divide speed of sound by 4 * f0."
].join("\n");
var txtProf = SD.profileSeedDataset(textSeed);
ok(txtProf.format === "text" && txtProf.seedPairCount === 2, "Plain text / Q&A seed parsed into pairs");
ok(txtProf.records[1].prompt.indexOf("Dr. CandOR") >= 0, "Canon sanitizer enforces exact Dr. CandOR capitalization");

/* 2. Canon & decontamination guards */
ok(!SD.isContaminationFree("Synth patch", "Use a Roland TB-303 bassline").ok, "Commercial brand leak rejected");
ok(!SD.isContaminationFree("Headline", "Evelyn's Echoes Eliminate Electronic Waste").ok, "Held-out headline rejected");
ok(!SD.isContaminationFree("Task", "solve 17 * 24", { id: "three_lighthouse" }).ok, "Held-out math & taskId rejected");
ok(SD.isContaminationFree("WuTaeB synth", "Dr. CandOR calibrated Neo Kaizostria prism").ok, "Universe canon accepted");

/* 3. Realistic synthesis across all 9 Evelyn feature pillars + mandatory Three.js mix */
var mixedSeed = [
  JSON.stringify({
    prompt: "Prepare 2 L of emergency WHO Oral Rehydration Solution (ORS):",
    target: "Verified via [evelyn_med#0]: Mix sugar = 2 * 6 = 12 level teaspoons and salt = 2 * 0.5 = 1 level teaspoon."
  }),
  JSON.stringify({
    prompt: "[CODE_JS] Write a pure ES5 function sumQuadruples(arr) returning the sum of integers divisible by 4:",
    target: "```js\nfunction sumQuadruples(arr) {\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) if (arr[i] % 4 === 0) total += arr[i];\n  return total;\n}\n```"
  })
].join("\n");

var synthAll = SD.generateSyntheticDataset(mixedSeed, { count: 45, features: "all", seed: 12345 });
ok(synthAll.syntheticRows.length === 45, "Synthesizes exact requested 45 verified diverse pairs");
ok(!!synthAll.stats.byFeature.threejs_3d, "Includes mandatory Three.js 3D mix per CLAUDE.md");
ok(Object.keys(synthAll.stats.byFeature).length >= 6, "Covers broad Evelyn feature pillars");

var allVerified = synthAll.allRows.every(function (r) { return SD.verifySyntheticPair(r).ok; });
ok(allVerified, "100% of generated + seed pairs pass deterministic domain & equation verifiers");

/* 4. Coupled equation perturbation from custom user seed preserves exact arithmetic */
var customSeed = [
  { prompt: "Crate batch has 5 boxes with 12 solar cells each. Total cells:", target: "Cells: 5 * 12 = 60 solar cells." }
];
var synthCustom = SD.generateSyntheticDataset(customSeed, { count: 14, features: ["seed_custom"], includeThreeJsMix: false, seed: 77 });
ok(synthCustom.syntheticRows.length >= 10, "Custom seed generates diverse perturbed rows");
var eqValid = synthCustom.syntheticRows.every(function (r) { return SD.checkInlineEquations(r.target).valid; });
ok(eqValid, "Every perturbed equation in custom synthetic targets is mathematically exact");

/* 5. Hardware-adaptive GPU planning (Own GPU vs Stronger GPU vs Cloud Proxy Gate) */
var ownPlan = SD.planGpuTraining(synthAll, { gpuTier: "own_gpu" });
var strongPlan = SD.planGpuTraining(synthAll, { gpuTier: "stronger_local_gpu" });
var cloudPlan = SD.planGpuTraining(90000, { gpuTier: "stronger_cloud_gpu" });
ok(strongPlan.roy3Dims.D > ownPlan.roy3Dims.D && strongPlan.estimatedParams > ownPlan.estimatedParams, "Stronger GPU scales ROY3 model capacity above Own GPU");
ok(cloudPlan.requiresMandatoryProxyGate === true, "Cloud / >=1h GPU tier enforces AGENTS.md Rule 1 mandatory proxy gate");

/* 6. Zero-dep in-process training (.roy3 Echo, .tlora cartridge, WebGPU linear .tlora, Continual) */
var smallSet = synthAll.trainRows.slice(0, 12);
var roy3Out = SD.trainOnOwnDevice(smallSet, { mode: "roy3", D: 16, L: 2, H: 4, HID: 32, CTX: 128, epochs: 8, lr: 0.02 });
ok(roy3Out.format === "roy3" && roy3Out.binary[0] === 82 && roy3Out.binary[1] === 79 && roy3Out.binary[2] === 89 && roy3Out.binary[3] === 51, "Trained in-process ROY3 binary has magic ROY3");
ok(roy3Out.finalLoss < roy3Out.initialLoss, "In-process ROY3 training reduces loss (" + roy3Out.initialLoss.toFixed(3) + " -> " + roy3Out.finalLoss.toFixed(3) + ")");

var model = new T3.Roy3Model();
model.loadFromArrayBuffer(roy3Out.binary.buffer);
ok(model.loaded && model.D === 16 && model.L === 2, "Trained ROY3 loads cleanly into EvelynRoy3.Roy3Model");

var loraOut = SD.trainOnOwnDevice(smallSet, {
  mode: "tlora", baseBinary: roy3Out.binary, rank: 4, epochs: 6, lr: 0.02
});
ok(loraOut.format === "tlora" && loraOut.binary[0] === 84 && loraOut.binary[1] === 76 && loraOut.binary[2] === 82 && loraOut.binary[3] === 65, "Trained in-process .tlora cartridge has magic TLRA");
model.attachLora(loraOut.binary);
var probeTxt = model.think(smallSet[0].prompt, 12);
ok(typeof probeTxt === "string", "Roy3Model attaches trained .tlora cartridge and decodes cleanly");

var wgOut = SD.trainOnOwnDevice(smallSet, { mode: "webgpu_tlora", D: 16, L: 2, H: 4, HID: 32, CTX: 128, rank: 4, epochs: 8 });
ok(wgOut.format === "tlora" && wgOut.finalLoss <= wgOut.initialLoss, "WebGpuTrainer path produces valid .tlora cartridge");

/* 7. Bundle export + CLI /synth smoke test */
var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evl_synth_test_"));
try {
  var bundle = SD.buildStrongerGpuBundle(synthAll, { outDir: tmpDir, gpuTier: "stronger_local_gpu" });
  ok(fs.existsSync(path.join(tmpDir, "train_pairs.jsonl")) && fs.existsSync(path.join(tmpDir, "skill_loras", "manifest.json")), "Stronger-GPU bundle writes train_pairs.jsonl and skill_loras/manifest.json");
  ok(bundle.manifest.length >= 4, "Skill LoRA manifest lists per-feature cartridges");

  var cliModel = path.join(tmpDir, "cli_echo.roy3");
  var cliRun = cp.spawnSync(process.execPath, [path.join(ROOT, "js", "evelyn_cli.js")], {
    cwd: ROOT,
    input: "/synth library --count 8 --train " + cliModel + "\n/quit\n",
    encoding: "utf8"
  });
  ok(cliRun.status === 0 && /Synthesized 8 verified pairs/.test(cliRun.stdout) && fs.existsSync(cliModel), "CLI /synth command synthesizes pairs from library and writes trained .roy3");
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (eRm) { /* ignore */ }
}

console.log(pass + " passed, " + fail + " failed");
if (fail > 0) process.exit(1);
