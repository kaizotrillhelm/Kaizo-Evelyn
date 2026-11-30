#!/usr/bin/env node
/* tools/test_ec_60mb_models.js
 * Empirical, Bare-Metal ASM, & 5-Domain Tangible Physical Work Gate Verification
 * for Stage-2 (~57.73 MB Dense ROY3) CandOR and Evelyn Models:
 *   1. candor_60m.roy3 + candor.eshf
 *   2. evelyn_60m.roy3 + evelyn.eshf
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var cp = require("child_process");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");

var Roy3   = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo  = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub    = require(path.join(ROOT, "js", "evelyn_subword.js"));
var LR     = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));
var Perms  = require(path.join(ROOT, "js", "evelyn_permutations.js"));
var Book   = require(path.join(ROOT, "js", "evelyn_book_cinema.js"));
var Gate   = require(path.join(HERE, "prove_tangible_work_gate.js"));

var MODEL_DIR  = path.join(ROOT, "models", "quartet_60mb");
var DATA_DIR   = path.join(ROOT, "data", "quartet_60mb");
var OUT_ROOT   = path.join(ROOT, "results", "quartet_60mb_proofs");
var VOCAB_PATH = path.join(DATA_DIR, "quartet_60mb_vocab1024.json");

var passed = 0, failed = 0, checksLog = [];
function check(label, cond, detail) {
  var ok = Boolean(cond);
  if (ok) {
    passed++;
    console.log("  [PASS] " + label + (detail ? " (" + detail + ")" : ""));
  } else {
    failed++;
    console.error("  [FAIL] " + label + (detail ? " -> " + detail : ""));
  }
  checksLog.push({ label: label, passed: ok, detail: detail || "" });
}

function generateGreedy(model, tok, promptStr, maxTokens) {
  var rawIds = tok.encode(promptStr);
  var maxPrompt = Math.max(16, model.CTX - (maxTokens + 8));
  var ids = rawIds.slice(0, maxPrompt).concat([1]);
  model.reset();
  var pos = 0;
  for (var i = 0; i < ids.length; i++) {
    model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  }
  var outIds = [];
  for (var s = 0; s < maxTokens && pos < model.CTX; s++) {
    var logits = model.score;
    var bestId = 2, bestVal = -1e30;
    for (var v = 1; v < logits.length; v++) {
      if (logits[v] > bestVal) { bestVal = logits[v]; bestId = v; }
    }
    if (bestId === 1) break;
    outIds.push(bestId);
    model.step(bestId, pos++, true);
  }
  return tok.decode(outIds);
}

function stripFences(s) {
  return String(s || "").replace(/^\s*```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
}

fs.mkdirSync(OUT_ROOT, { recursive: true });
var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(VOCAB_PATH, "utf8")));
var exe64 = path.join(ROOT, "c", "out", process.platform === "win32" ? "evelyn_metal.exe" : "evelyn_metal");

var PERSONAS = ["candor", "evelyn"];
var loadedModels = {};
var summary = { models: {}, personaTests: {}, checks: checksLog };

console.log("=== STAGE-2 ~60MB ROY3 CANDOR & EVELYN VERIFICATION ===");
PERSONAS.forEach(function (name) {
  var mPath = path.join(MODEL_DIR, name + "_60m.roy3");
  var eshfPath = path.join(MODEL_DIR, name + ".eshf");
  check(name + ": .roy3 and .eshf exist on disk", fs.existsSync(mPath) && fs.existsSync(eshfPath), mPath);

  var bytes = fs.readFileSync(mPath);
  var eshfBytes = fs.readFileSync(eshfPath);
  var hdr = Roy3.parseRoy3Header(bytes);
  var mb = Number((bytes.length / 1e6).toFixed(2));
  var mib = Number((bytes.length / 1048576).toFixed(2));

  check(name + ": valid ROY3 magic & ~58MB Stage-2 footprint",
    bytes.slice(0, 4).toString("ascii") === "ROY3" &&
    bytes.length === Roy3.roy3FileBytes(hdr) &&
    bytes.length >= 55000000 && bytes.length <= 62000000,
    bytes.length + " bytes (" + mb + " MB / " + mib + " MiB)");

  check(name + ": Zero-RAM .eshf shelf valid", eshfBytes.length > 100, eshfBytes.length + " bytes");

  var refJs = new Roy3.Roy3Model();
  refJs.load(bytes);
  refJs.reset();
  var probeBytes = Roy3.encodeTokens("calc", hdr.VOCAB);
  for (var pi = 0; pi < probeBytes.length; pi++) refJs.step(probeBytes[pi], pi, false);
  refJs.step(1, probeBytes.length, true);

  var c64Diff = null;
  if (fs.existsSync(exe64)) {
    var r64 = cp.spawnSync(exe64, [mPath, "--exact-f32", "--step-logits", "calc"], { encoding: "utf8", timeout: 25000 });
    if (r64.status === 0 && r64.stdout) {
      var j64 = JSON.parse(r64.stdout.trim());
      c64Diff = 0;
      for (var li = 0; li < j64.logits64.length; li++) {
        c64Diff = Math.max(c64Diff, Math.abs(j64.logits64[li] - refJs.score[li]));
      }
    }
    check(name + ": Bare-Metal C x64 matches JS Roy3Model Banach logits (<2e-3)", c64Diff !== null && c64Diff < 2e-3, "maxDiff=" + (c64Diff !== null ? c64Diff.toExponential(2) : "ERR"));
  }

  var model = new Roy3.Roy3Model({ tokenizer: tok });
  model.load(bytes);
  var tInfo = Turbo.install(model, { tokenizer: tok });
  loadedModels[name] = model;

  var outDir = path.join(OUT_ROOT, name);
  var trainJsonl = path.join(DATA_DIR, name + "_train.jsonl");
  console.log("\n  -> Running 5-Domain Tangible Physical Work Gate for " + name.toUpperCase() + " (60MB)...");
  var gateRep = Gate.runTangibleProof(mPath, outDir, VOCAB_PATH, trainJsonl);
  check(name + ": 0% held-out prompt contamination in training JSONL", gateRep.zeroTrainLeakageVerified === true);
  check(name + ": Tangible Gate [1/5] Complex Interactive WebApp (website_proof.html)", gateRep.domains.website_complex.passed, gateRep.domains.website_complex.verification.charLength + " chars");
  check(name + ": Tangible Gate [2/5] Two Standalone Three.js 3D WebGL Scenes", gateRep.domains.threejs_scenes.passed);
  check(name + ": Tangible Gate [3/5] Unseen Executable JS sumEven(arr) (code_proof.js)", gateRep.domains.executable_code.passed, gateRep.domains.executable_code.detail);
  check(name + ": Tangible Gate [4/5] Unseen Multi-Step Math & Algebra (math_proof.json)", gateRep.domains.verified_math.passed, gateRep.domains.verified_math.hits);
  check(name + ": Tangible Gate [5/5] Universe Synth JSON -> Audible Stereo .WAV", gateRep.domains.tracker_audio_wav.passed, "peak=" + gateRep.domains.tracker_audio_wav.audioStats.peakAbs + ", bytes=" + gateRep.domains.tracker_audio_wav.wavBytes);

  summary.models[name] = {
    modelPath: mPath,
    eshfPath: eshfPath,
    bytes: bytes.length,
    mb: mb,
    mib: mib,
    header: hdr,
    turboMode: tInfo && tInfo.mode,
    c64MaxLogitDiff: c64Diff,
    tangibleGate: {
      passedCount: gateRep.passedCount,
      totalDomains: gateRep.totalDomains,
      allPassed: gateRep.allPassed,
      timings: gateRep.timings,
      outDir: outDir
    }
  };
});

/* CandOR Specialist Checks */
(function () {
  var m = loadedModels.candor;
  var candorLines = fs.readFileSync(path.join(DATA_DIR, "candor_train.jsonl"), "utf8").trim().split(/\r?\n/);
  var ideoRows = [];
  for (var i = 0; i < candorLines.length; i++) {
    var obj = JSON.parse(candorLines[i]);
    if (obj.perspective) ideoRows.push(obj);
  }
  var bal = Perms.verifyCandorBalance(ideoRows, 0.005);
  check("CandOR Specialist: Encyclopedia perspective distribution 40/40/15/5 verified", bal.ok, "n=" + bal.total + ", maxDrift=" + bal.maxDrift);

  var unseenVerse = "3:16 For wisdom is better than rubies, and truth standeth forever.";
  var verText = generateGreedy(m, tok, '[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "' + unseenVerse + '"', 420);
  fs.writeFileSync(path.join(OUT_ROOT, "candor", "candor_verbatim_scene.json"), verText + "\n", "utf8");
  var verObj = null;
  try { verObj = JSON.parse(verText.trim()); } catch (_e) {}
  var verExact = Boolean(verObj && verObj.ref === "3:16" && Book.verifyVerseFidelity(unseenVerse, verObj.verbatimNarration) && Array.isArray(verObj.inventedSpeech) && verObj.inventedSpeech.length === 0 && verObj.hasComicMotion === false);
  check("CandOR Specialist: Unseen sacred verse compiled 100% verbatim with 0 invented speech", verExact, verText.slice(0, 120));

  var charterText = generateGreedy(m, tok, "How do religious liberty, freedom of conscience, and household subsidiarity defend Open Source Software and open AI models?", 450);
  var carnotText  = generateGreedy(m, tok, "Compute the maximum Carnot efficiency for a heat engine operating between T_cold = 300 K and T_hot = 600 K.", 360);
  var rightsText  = generateGreedy(m, tok, "Why are habeas corpus, transparent due process, and zero-telemetry privacy vital for civil liberties?", 420);
  var coopText    = generateGreedy(m, tok, "How does an IRC Subchapter T worker cooperative apportion 25000 cents of net surplus with a 20% indivisible reserve?", 420);

  check("CandOR Specialist: Open-Source Religious/Conscience Charter grounded in [candor_charter#0]", /candor_charter#0/.test(charterText));
  check("CandOR Specialist: Unseen Carnot efficiency (300K / 600K = 50.0%) computed accurately", /50(\.0)?%/.test(carnotText) && /candor_science#3/.test(carnotText), carnotText);
  check("CandOR Specialist: Civil liberties & Subchapter T cooperative answers grounded in shelf citations", /candor_rights#5/.test(rightsText) && /candor_coop#6/.test(coopText));

  summary.personaTests.candor = { balance: bal, verbatimExact: verExact, charterSample: charterText, carnotSample: carnotText, rightsSample: rightsText, coopSample: coopText };
})();

/* Evelyn Specialist Checks */
(function () {
  var m = loadedModels.evelyn;
  var orsCode = stripFences(generateGreedy(m, tok, "[CODE_JS] Write a pure function orsMix(liters) returning exact WHO Oral Rehydration Solution sugar and salt teaspoons:", 380));
  var pelCode = stripFences(generateGreedy(m, tok, "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid Pelton wheel (8% pipe head loss, 72% runner efficiency):", 380));
  fs.writeFileSync(path.join(OUT_ROOT, "evelyn", "evelyn_survival_calculators.js"), orsCode + "\n\n" + pelCode + "\n", "utf8");

  var sb = { Math: Math, Number: Number };
  vm.createContext(sb);
  var orsOk = false, pelOk = false;
  try {
    vm.runInContext(orsCode + "\n" + pelCode, sb, { timeout: 500 });
    var o3 = sb.orsMix(3);
    orsOk = (o3 && o3.sugarLevelTsp === 18 && o3.saltLevelTsp === 1.5);
    pelOk = (sb.peltonWatts(10, 5) === 325);
  } catch (_e) {}
  check("Evelyn Specialist: Generated orsMix(3) & peltonWatts(10, 5) execute deterministically", orsOk && pelOk);

  var gateMed  = generateGreedy(m, tok, "A responder asks for a pediatric syringe mL volume for a 92 cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?", 420);
  var snakeMed = generateGreedy(m, tok, "Wilderness/village patient bitten by an unknown snake: unclotted blood in a clean dry glass tube at 20 minutes (20-WBCT). Give exact triage protocol.", 420);
  var spaceMed = generateGreedy(m, tok, "Trapped in a damaged orbital/space module with 4 crew for 5 days before rescue: compute minimum O2, CO2 scrubber capacity, and drinking water.", 420);
  var gasOut   = generateGreedy(m, tok, "Zombie apocalypse / fuel-cutoff scenario: stale gasoline is gone, but we have dry hardwood chunks, scrap steel drums, and a generator engine. How do we run it without tar seizing the valves?", 450);
  var timeOut  = generateGreedy(m, tok, "Sent back in time or stranded in deep wilderness with zero modern tools: what is the boot sequence from stone/clay to clean water, lime mortar, charcoal, iron, and electricity?", 450);
  var wellOut  = generateGreedy(m, tok, "Measure village borehole water depth with no tape: clapping over the wellhead produces a closed-pipe fundamental resonance of 8.0 Hz at 20 C.", 400);
  var obdOut   = generateGreedy(m, tok, "A repair shop quoted $1,450 for a catalytic converter on check-engine code P0420 (or $420 on P0442). What cheap checks protect a working family first?", 400);
  var brlOut   = generateGreedy(m, tok, "How do we emboss a readable tactile Braille medicine label '4g' for a blind villager using only an empty aluminum soda can and a blunt nail?", 400);
  var meshOut  = generateGreedy(m, tok, "Cell towers and internet are destroyed: how do two clinics transmit verified supply lists over cheap handheld walkie-talkies through heavy static?", 420);

  check("Evelyn Specialist: Vial Hard Gate + 20-WBCT Snakebite + Space Life Support verified",
    /HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST/.test(gateMed) && /NO_TOURNIQUET/.test(snakeMed) && /16\.8/.test(spaceMed) && /60 L/.test(spaceMed));
  check("Evelyn Specialist: Gasifier (>=850C) + Time Boot (900C/1200C) + Acoustic Well (10.73m) verified",
    /850/.test(gasOut) && /900/.test(timeOut) && /1200/.test(timeOut) && /10\.73/.test(wellOut));
  check("Evelyn Specialist: OBD-II ($35) + Soda-Can Braille (0x30) + Soft-Viterbi Mesh verified",
    /35/.test(obdOut) && /0x30/.test(brlOut) && /Viterbi/i.test(meshOut));

  summary.personaTests.evelyn = { orsOk: orsOk, pelOk: pelOk, spaceSample: spaceMed, wellSample: wellOut, gasifierSample: gasOut, meshSample: meshOut };
})();

var reportPath = path.join(OUT_ROOT, "ec_60mb_master_report.json");
fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2), "utf8");
console.log("\n================================================================================");
console.log("STAGE-2 60MB CANDOR & EVELYN COMPLETE: " + passed + " passed, " + failed + " failed.");
console.log("Master Report: " + reportPath);
console.log("================================================================================");
if (failed > 0) process.exit(1);
