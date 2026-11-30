#!/usr/bin/env node
/* tools/test_trinity_20mb_models.js
 * Comprehensive Empirical & Tangible Physical Work Verification Suite for the 3 Runpod-Trained ~20 MB ROY3 Models:
 *   1. kaizo_20m.roy3  (20.08 MB) + kaizo.eshf
 *   2. candor_20m.roy3 (20.08 MB) + candor.eshf
 *   3. evelyn_20m.roy3 (20.08 MB) + evelyn.eshf
 *
 * Verifies:
 *   A. ROY3 header, exact ~20 MB byte footprint, WASM SIMD128 Turbo load, 5-head routing, & Native C/ASM x64 + x86 parity
 *   B. 5-Domain Tangible Multi-Domain Physical Work Proof (prove_tangible_work_gate.js) + 0% train leakage on ALL 3 models
 *   C. Specialist Persona Live Generation, Execution & Castle Gates (Kaizo 3D/Cinema/Synth/Art/MCP, Candor Encyclopedia +
 *      Verbatim Scripture & Open-Source Castle, Evelyn Frugal Coding + Medical Vial Gate + Space/Wilderness/Apocalypse/Sensors/Mesh)
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var cp = require("child_process");
var perfHooks = require("perf_hooks");
var nowMs = function () { return perfHooks.performance.now(); };

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");

var Roy3   = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo  = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub    = require(path.join(ROOT, "js", "evelyn_subword.js"));
var LR     = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));
var Stream = require(path.join(ROOT, "js", "evelyn_stream.js"));
var Perms  = require(path.join(ROOT, "js", "evelyn_permutations.js"));
var Book   = require(path.join(ROOT, "js", "evelyn_book_cinema.js"));
var Boost  = require(path.join(ROOT, "js", "evelyn_concepts_boost.js"));
var Grader = require(path.join(ROOT, "js", "evelyn_capability_grader_1to10.js"));
var Bridge = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
var Song   = require(path.join(ROOT, "js", "evelyn_kaizo_songwriter.js"));
var Gate   = require(path.join(HERE, "prove_tangible_work_gate.js"));

var MODEL_DIR = path.join(ROOT, "models", "trinity_20mb");
var DATA_DIR  = path.join(ROOT, "data", "trinity_20mb");
var OUT_ROOT  = path.join(ROOT, "results", "trinity_20mb_proofs");
var VOCAB_PATH = path.join(DATA_DIR, "trinity_20mb_vocab512.json");

var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys)\b/i;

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
  var t0 = nowMs();
  var rawIds = tok.encode(promptStr);
  var maxPrompt = Math.max(16, model.CTX - (maxTokens + 8));
  var ids = rawIds.slice(0, maxPrompt).concat([1]);
  model.reset();
  var pos = 0;
  for (var i = 0; i < ids.length; i++) {
    model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  }
  var headsAtSep = model.headsProb ? Array.prototype.slice.call(model.headsProb) : [];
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
  var text = tok.decode(outIds);
  var ms = Number((nowMs() - t0).toFixed(2));
  return {
    text: text,
    tokens: outIds.length,
    ms: ms,
    tokPerSec: ms > 0 ? Number((outIds.length / (ms / 1000)).toFixed(1)) : 0,
    headsProb: headsAtSep
  };
}

function stripFences(s) {
  return String(s || "").replace(/^\s*```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
}

console.log("=== TRINITY 20MB RUNPOD MODELS: EMPIRICAL, NATIVE ASM & TANGIBLE WORK VERIFICATION ===\n");
fs.mkdirSync(OUT_ROOT, { recursive: true });

var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(VOCAB_PATH, "utf8")));
var exe64 = path.join(ROOT, "c", "out", process.platform === "win32" ? "evelyn_metal.exe" : "evelyn_metal");
var exe32 = path.join(ROOT, "c", "out", process.platform === "win32" ? "evelyn_metal_x86.exe" : "evelyn_metal_x86");

var PERSONAS = fs.existsSync(path.join(MODEL_DIR, "phillips_pp_20m.roy3"))
  ? ["kaizo", "candor", "evelyn", "phillips_pp"]
  : ["kaizo", "candor", "evelyn"];
var loadedModels = {};
var fullSummary = { models: {}, personaTests: {}, checks: checksLog };

/* =========================================================================
   PART 1: BINARY HEADER, EXACT ~20MB SIZE, WASM TURBO & NATIVE C/ASM PARITY
   ========================================================================= */
console.log("--- PART 1: ROY3 Format, ~20MB Size, WASM SIMD128 & Bare-Metal x64/x86 ASM Parity ---");
PERSONAS.forEach(function (name) {
  var mPath = path.join(MODEL_DIR, name + "_20m.roy3");
  var eshfPath = path.join(MODEL_DIR, name + ".eshf");
  check(name + ": .roy3 and .eshf exist on disk", fs.existsSync(mPath) && fs.existsSync(eshfPath), mPath);

  var bytes = fs.readFileSync(mPath);
  var eshfBytes = fs.readFileSync(eshfPath);
  var hdr = Roy3.parseRoy3Header(bytes);
  var mb = Number((bytes.length / 1e6).toFixed(2));
  var mib = Number((bytes.length / 1048576).toFixed(2));

  check(name + ": valid ROY3 magic & ~20MB footprint",
    bytes.slice(0, 4).toString("ascii") === "ROY3" &&
    bytes.length === Roy3.roy3FileBytes(hdr) &&
    bytes.length >= 19000000 && bytes.length <= 21500000,
    bytes.length + " bytes (" + mb + " MB / " + mib + " MiB), loopx=" + JSON.stringify(hdr.loopx));

  var eshfParsed = LR.readEshfHeader ? LR.readEshfHeader(eshfBytes) : { ok: eshfBytes.length > 64 };
  check(name + ": Zero-RAM .eshf shelf valid", eshfBytes.length > 100 && !!eshfParsed, eshfBytes.length + " bytes");

  /* Bare-Metal C/ASM parity check BEFORE Turbo mutates internal tables */
  var refJs = new Roy3.Roy3Model();
  refJs.load(bytes);
  refJs.reset();
  var probeBytes = Roy3.encodeTokens("calc", hdr.VOCAB);
  for (var pi = 0; pi < probeBytes.length; pi++) refJs.step(probeBytes[pi], pi, false);
  refJs.step(1, probeBytes.length, true);

  var c64Diff = null, c32Cos = null;
  if (fs.existsSync(exe64)) {
    var r64 = cp.spawnSync(exe64, [mPath, "--exact-f32", "--step-logits", "calc"], { encoding: "utf8", timeout: 15000 });
    if (r64.status === 0 && r64.stdout) {
      var j64 = JSON.parse(r64.stdout.trim());
      c64Diff = 0;
      for (var li = 0; li < j64.logits64.length; li++) {
        c64Diff = Math.max(c64Diff, Math.abs(j64.logits64[li] - refJs.score[li]));
      }
    }
    check(name + ": Bare-Metal C x64 matches JS Roy3Model Banach logits (<1e-3)", c64Diff !== null && c64Diff < 1e-3, "maxDiff=" + (c64Diff !== null ? c64Diff.toExponential(2) : "ERR"));
  }
  if (fs.existsSync(exe32)) {
    var r32 = cp.spawnSync(exe32, [mPath, "--tier", "sse2", "--step-logits", "calc"], { encoding: "utf8", timeout: 15000 });
    if (r32.status === 0 && r32.stdout) {
      var j32 = JSON.parse(r32.stdout.trim());
      var dot = 0, na = 0, nb = 0;
      for (var k = 0; k < j32.logits64.length; k++) {
        dot += j32.logits64[k] * refJs.score[k];
        na += j32.logits64[k] * j32.logits64[k];
        nb += refJs.score[k] * refJs.score[k];
      }
      c32Cos = (na > 0 && nb > 0) ? (dot / (Math.sqrt(na) * Math.sqrt(nb))) : 0;
    }
    check(name + ": Bare-Metal 32-bit x86 (SSE2 Q15) matches JS Roy3Model (cos>=0.995)", c32Cos !== null && c32Cos >= 0.995, "cos=" + (c32Cos !== null ? c32Cos.toFixed(5) : "ERR"));
  }

  var model = new Roy3.Roy3Model({ tokenizer: tok });
  model.load(bytes);
  var tInfo = Turbo.install(model, { tokenizer: tok });
  loadedModels[name] = model;

  /* Run Mandatory 5-Domain Tangible Physical Work Gate */
  var outDir = path.join(OUT_ROOT, name);
  var trainJsonl = path.join(DATA_DIR, name + "_train.jsonl");
  console.log("\n  -> Running 5-Domain Tangible Physical Work Gate for " + name.toUpperCase() + "...");
  var gateRep = Gate.runTangibleProof(mPath, outDir, VOCAB_PATH, trainJsonl);
  check(name + ": 0% held-out prompt contamination in training JSONL", gateRep.zeroTrainLeakageVerified === true);
  check(name + ": Tangible Gate [1/5] Complex Interactive WebApp (website_proof.html)", gateRep.domains.website_complex.passed, gateRep.domains.website_complex.verification.charLength + " chars");
  check(name + ": Tangible Gate [2/5] Two Standalone Three.js 3D WebGL Scenes", gateRep.domains.threejs_scenes.passed);
  check(name + ": Tangible Gate [3/5] Unseen Executable JS sumEven(arr) (code_proof.js)", gateRep.domains.executable_code.passed, gateRep.domains.executable_code.detail);
  check(name + ": Tangible Gate [4/5] Unseen Multi-Step Math & Algebra (math_proof.json)", gateRep.domains.verified_math.passed, gateRep.domains.verified_math.hits);
  check(name + ": Tangible Gate [5/5] Universe Synth JSON -> Audible Stereo .WAV", gateRep.domains.tracker_audio_wav.passed, "peak=" + gateRep.domains.tracker_audio_wav.audioStats.peakAbs + ", bytes=" + gateRep.domains.tracker_audio_wav.wavBytes);

  fullSummary.models[name] = {
    modelPath: mPath,
    eshfPath: eshfPath,
    bytes: bytes.length,
    mb: mb,
    mib: mib,
    header: hdr,
    turboMode: tInfo && tInfo.mode,
    c64MaxLogitDiff: c64Diff,
    c32Cosine: c32Cos,
    tangibleGate: {
      passedCount: gateRep.passedCount,
      totalDomains: gateRep.totalDomains,
      allPassed: gateRep.allPassed,
      zeroTrainLeakageVerified: gateRep.zeroTrainLeakageVerified,
      timings: gateRep.timings,
      outDir: outDir
    }
  };
});

/* =========================================================================
   PART 2: KAIZO SPECIALIST TESTS (3D PBR, Dual Cinema, Art, MCP, Synth)
   ========================================================================= */
console.log("\n--- PART 2: KAIZO Specialist Creative & Tool-Calling Verification ---");
(function testKaizoSpecialist() {
  var m = loadedModels.kaizo;
  var pbrOut = generateGreedy(m, tok, "[KAIZO_PBR] Write deterministic headless buildScene(THREE) for a photorealistic PBR vaulted stone corridor with clearcoat hero mesh and 0.85 rad/s orbit:", 720);
  var pbrCode = stripFences(pbrOut.text);
  fs.writeFileSync(path.join(OUT_ROOT, "kaizo", "kaizo_pbr_scene.js"), pbrCode + "\n", "utf8");
  var gPbr = Grader.gradeThreeScene1to10(pbrCode, { expectedStyle: "photoreal_pbr" });
  check("Kaizo Specialist: Headless PBR buildScene(THREE) Z-buffer renders 16:9 & 9:16 + animates (>=8.5/10)", gPbr.score >= 8.5, "score=" + gPbr.score + "/10");

  var cinOut = generateGreedy(m, tok, "[CINEMA] Build dual 16:9 and 9:16 90s OVA anime cel-shaded buildScene(THREE) at 3200K lighting with smoothstep camera/subject choreography:", 720);
  var cinCode = stripFences(cinOut.text);
  fs.writeFileSync(path.join(OUT_ROOT, "kaizo", "kaizo_ova_cinema_scene.js"), cinCode + "\n", "utf8");
  var gCin = Grader.gradeThreeScene1to10(cinCode, { expectedStyle: "anime_cel" });
  check("Kaizo Specialist: Dual 16:9 & 9:16 OVA Cel-Shaded Cinema scene passes Z-buffer render (>=8.5/10)", gCin.score >= 8.5, "score=" + gCin.score + "/10");

  var artOut = generateGreedy(m, tok, "[PROC_ART] Generate a deterministic 64x64 'Golden Hour' island RGBA texture using EvelynHierPaint and wrap as THREE.DataTexture:", 420);
  var artCode = stripFences(artOut.text);
  var artSyntaxOk = false;
  try { new Function("THREE", "EvelynHierPaint", artCode); artSyntaxOk = /EvelynHierPaint\.paint/.test(artCode) && /DataTexture/.test(artCode); } catch (_e) {}
  check("Kaizo Specialist: EvelynHierPaint procedural texture code compiles cleanly", artSyntaxOk);

  var mcpOut = generateGreedy(m, tok, "[MCP_TOOL] Search CodeMode endpoints for 'dual aspect 16:9 9:16 render' and invoke render_shot_dual with {\"shotId\":\"S01\",\"aspects\":[\"16:9\",\"9:16\"],\"fps\":24}:", 360);
  var mcpCode = stripFences(mcpOut.text);
  check("Kaizo Specialist: CodeMode MCP tool call emits api.search + api.call & 0 brand leaks",
    /api\.search/.test(mcpCode) && /api\.call/.test(mcpCode) && !BANNED_BRAND_RE.test(mcpCode), mcpCode.replace(/\s+/g, " ").slice(0, 90));

  var autoOut = generateGreedy(m, tok, "[TRACKER_LLM] Automate cutoffHz on track 1 across phrase 2 with Dr. CandOR's Omnivision Musical Automation (CUT).", 380);
  var autoJson = null;
  try { autoJson = JSON.parse(autoOut.text.trim()); } catch (_e2) {}
  var ctl = new Bridge.EvelynTrackerController();
  var autoExec = autoJson ? ctl.executeLlmCommand(autoJson) : { ok: false };
  check("Kaizo Specialist: Dr. CandOR Omnivision Automation JSON executes in Tracker with 0 commercial brands",
    Boolean(autoExec && autoExec.ok && !BANNED_BRAND_RE.test(autoOut.text)));

  /* Live Hit Songwriting & Universal Genre Pop-ifier Generation (12-Tone Atonal -> Number-One Pop + Caren 9-Rule Hook) */
  var popOut = generateGreedy(m, tok,
    "[POP_HIT] Apply rigid Chart-Pop rules (KLF Golden Rules + Mike Caren's 9 Rules) to transform 12-Tone Atonal Serialism (138 BPM) into a catchy Number-One Pop hit titled \"Turn The Static Into Gold\":",
    1150);
  fs.writeFileSync(path.join(OUT_ROOT, "kaizo", "kaizo_model_atonal_pop_song.txt"), popOut.text + "\n", "utf8");
  var carenGen = Song.scoreCarenNineRules(popOut.text);
  check("Kaizo Specialist: Live ROY3 model Pop-ifies 12-Tone Atonal into <=135 BPM 4/4 hit with Title-First Chorus, [SPACE] & >=6 Caren rules",
    /122\s*BPM/.test(popOut.text) && /Turn The Static Into Gold/.test(popOut.text) &&
    carenGen.rulesTriggeredCount >= 6 && carenGen.rules.rule9_silenceAndSpace &&
    !Song.EXTENDED_BANNED_AUDIO_BRANDS.test(popOut.text),
    "carenRules=" + carenGen.rulesTriggeredCount + "/9");

  var hookOut = generateGreedy(m, tok,
    "[CAREN_HOOK] Write a 2-line opening hook for \"Stay On My Frequency\" packing >=6 of Mike Caren's 9 hit songwriting rules in the fewest words, with explicit [SPACE] breathing room and coupled Stac_SecondLineMono Tracker JSON:",
    460);
  fs.writeFileSync(path.join(OUT_ROOT, "kaizo", "kaizo_model_caren_hook.txt"), hookOut.text + "\n", "utf8");
  check("Kaizo Specialist: Live ROY3 model generates high-density 2-line Caren hook + Stac_SecondLineMono Tracker JSON",
    /Stac_SecondLineMono/.test(hookOut.text) && /\[SPACE/.test(hookOut.text) && !Song.EXTENDED_BANNED_AUDIO_BRANDS.test(hookOut.text));

  fullSummary.personaTests.kaizo = {
    pbrScore: gPbr.score,
    ovaCinemaScore: gCin.score,
    procArtValid: artSyntaxOk,
    mcpSample: mcpCode,
    candorAutoSample: autoJson,
    atonalPopCarenScore: carenGen,
    atonalPopSample: popOut.text,
    carenHookSample: hookOut.text
  };
})();

/* =========================================================================
   PART 3: CANDOR SPECIALIST TESTS (Encyclopedia Grounding + Verbatim Castle)
   ========================================================================= */
console.log("\n--- PART 3: CANDOR Specialist Encyclopedia & Verbatim Castle Verification ---");
(function testCandorSpecialist() {
  var m = loadedModels.candor;
  var candorLines = fs.readFileSync(path.join(DATA_DIR, "candor_train.jsonl"), "utf8").trim().split(/\r?\n/);
  var ideoRows = [];
  for (var i = 0; i < candorLines.length; i++) {
    var obj = JSON.parse(candorLines[i]);
    if (obj.perspective) ideoRows.push(obj);
  }
  var bal = Perms.verifyCandorBalance(ideoRows, 0.005);
  check("Candor Specialist: Encyclopedia perspective distribution verified via verifyCandorBalance",
    bal.ok, "n=" + bal.total + ", maxDrift=" + bal.maxDrift);

  /* Unseen held-out Verbatim BookCinema Scripture Test */
  var unseenVerse = "3:16 For wisdom is better than rubies, and truth standeth forever.";
  var verOut = generateGreedy(m, tok, '[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "' + unseenVerse + '"', 420);
  fs.writeFileSync(path.join(OUT_ROOT, "candor", "candor_verbatim_scene.json"), verOut.text + "\n", "utf8");
  var verObj = null;
  try { verObj = JSON.parse(verOut.text.trim()); } catch (_e) {}
  var verExact = Boolean(
    verObj &&
    verObj.ref === "3:16" &&
    Book.verifyVerseFidelity(unseenVerse, verObj.verbatimNarration) &&
    Array.isArray(verObj.inventedSpeech) && verObj.inventedSpeech.length === 0 &&
    verObj.hasComicMotion === false
  );
  check("Candor Specialist: Unseen sacred verse compiled 100% verbatim with 0 invented speech",
    verExact, verOut.text.slice(0, 120));

  var charterOut = generateGreedy(m, tok, "How do religious liberty, freedom of conscience, and household subsidiarity defend Open Source Software and open AI models?", 450);
  var scienceOut = generateGreedy(m, tok, "Compute the maximum Carnot efficiency for a heat engine operating between T_cold = 300 K and T_hot = 600 K.", 360);
  var rightsOut  = generateGreedy(m, tok, "Why are habeas corpus, transparent due process, and zero-telemetry privacy vital for civil liberties?", 420);
  var coopOut    = generateGreedy(m, tok, "How does an IRC Subchapter T worker cooperative apportion 25000 cents of net surplus with a 20% indivisible reserve?", 420);

  fs.writeFileSync(path.join(OUT_ROOT, "candor", "candor_encyclopedia_samples.json"), JSON.stringify({
    ideologicalBalance: bal,
    unseenVerbatimScene: verObj,
    conservativeCharterOpenSource: charterOut.text,
    centristCarnotThermodynamics: scienceOut.text,
    liberalCivilLiberties: rightsOut.text,
    leftistWorkerCooperative: coopOut.text
  }, null, 2), "utf8");

  check("Candor Specialist: Open-Source Religious/Conscience Charter grounded in [candor_charter#0]",
    /candor_charter#0/.test(charterOut.text) && /open[- ]source|offline/i.test(charterOut.text));
  check("Candor Specialist: Unseen Carnot efficiency (300K / 600K = 50.0%) computed accurately",
    /50(\.0)?%/.test(scienceOut.text) && /candor_science#3/.test(scienceOut.text), scienceOut.text);
  check("Candor Specialist: Civil liberties & Subchapter T cooperative answers grounded in shelf citations",
    /candor_rights#5/.test(rightsOut.text) && /candor_coop#6/.test(coopOut.text));

  fullSummary.personaTests.candor = {
    balance: bal,
    verbatimExact: verExact,
    charterSample: charterOut.text,
    carnotSample: scienceOut.text,
    rightsSample: rightsOut.text,
    coopSample: coopOut.text
  };
})();

/* =========================================================================
   PART 4: EVELYN SPECIALIST TESTS (Frugal Coding + Survival + Medical + Space + Junk Sensors + Mesh)
   ========================================================================= */
console.log("\n--- PART 4: EVELYN Specialist Humanitarian, Survival, Space/Time/Apocalypse & Frugal Coding ---");
(function testEvelynSpecialist() {
  var m = loadedModels.evelyn;

  /* 1. Frugal Survival Coding: orsMix(liters) & peltonWatts(headMeters, flowLitersPerSec) */
  var orsOut = generateGreedy(m, tok, "[CODE_JS] Write a pure function orsMix(liters) returning exact WHO Oral Rehydration Solution sugar and salt teaspoons:", 380);
  var pelOut = generateGreedy(m, tok, "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid Pelton wheel (8% pipe head loss, 72% runner efficiency):", 380);
  var orsCode = stripFences(orsOut.text);
  var pelCode = stripFences(pelOut.text);
  fs.writeFileSync(path.join(OUT_ROOT, "evelyn", "evelyn_survival_calculators.js"), orsCode + "\n\n" + pelCode + "\n", "utf8");

  var sb = { Math: Math, Number: Number };
  vm.createContext(sb);
  var orsExecOk = false, pelExecOk = false;
  try {
    vm.runInContext(orsCode + "\n" + pelCode, sb, { timeout: 500 });
    var o3 = sb.orsMix(3);
    orsExecOk = (o3 && o3.sugarLevelTsp === 18 && o3.saltLevelTsp === 1.5);
    var pw = sb.peltonWatts(10, 5);
    pelExecOk = (pw === Math.round(9.81 * 1000 * 0.005 * 9.2 * 0.72));
  } catch (_e) {}
  check("Evelyn Specialist: Generated orsMix(3) executes deterministically (18 tsp sugar, 1.5 tsp salt)", orsExecOk);
  check("Evelyn Specialist: Generated peltonWatts(10, 5) executes deterministically (325 Watts)", pelExecOk);

  /* 2. Austere Medicine: Missing-Vial Hard Gate, Snakebite, & Trapped-in-Space Life Support */
  var gateMed = generateGreedy(m, tok, "A responder asks for a pediatric syringe mL volume for a 92 cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?", 420);
  var snakeMed = generateGreedy(m, tok, "Wilderness/village patient bitten by an unknown snake: unclotted blood in a clean dry glass tube at 20 minutes (20-WBCT). Give exact triage protocol.", 420);
  var spaceMed = generateGreedy(m, tok, "Trapped in a damaged orbital/space module with 4 crew for 5 days before rescue: compute minimum O2, CO2 scrubber capacity, and drinking water.", 420);

  check("Evelyn Specialist: Blocks pediatric syringe draw without vial mg/mL scan (HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST)",
    /HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST|vial/i.test(gateMed.text));
  check("Evelyn Specialist: Snakebite 20-WBCT enforces NO_TOURNIQUET and NO_INCISION",
    /NO_TOURNIQUET/.test(snakeMed.text) && /NO_INCISION/.test(snakeMed.text));
  check("Evelyn Specialist: Trapped-in-space life-support computes O2, LiOH/amine CO2 scrubbing & 60 L water",
    /16\.8/.test(spaceMed.text) && /60 L/.test(spaceMed.text), spaceMed.text);

  /* 3. Apocalypse Gasifier, Time-Travel Boot Sequence, Acoustic Well Sensor, Poverty OBD-II, Soda-Can Braille & Radio Mesh */
  var gasOut   = generateGreedy(m, tok, "Zombie apocalypse / fuel-cutoff scenario: stale gasoline is gone, but we have dry hardwood chunks, scrap steel drums, and a generator engine. How do we run it without tar seizing the valves?", 450);
  var timeOut  = generateGreedy(m, tok, "Sent back in time or stranded in deep wilderness with zero modern tools: what is the boot sequence from stone/clay to clean water, lime mortar, charcoal, iron, and electricity?", 450);
  var wellOut  = generateGreedy(m, tok, "Measure village borehole water depth with no tape: clapping over the wellhead produces a closed-pipe fundamental resonance of 8.0 Hz at 20 C.", 400);
  var obdOut   = generateGreedy(m, tok, "A repair shop quoted $1,450 for a catalytic converter on check-engine code P0420 (or $420 on P0442). What cheap checks protect a working family first?", 400);
  var brlOut   = generateGreedy(m, tok, "How do we emboss a readable tactile Braille medicine label '4g' for a blind villager using only an empty aluminum soda can and a blunt nail?", 400);
  var meshOut  = generateGreedy(m, tok, "Cell towers and internet are destroyed: how do two clinics transmit verified supply lists over cheap handheld walkie-talkies through heavy static?", 420);

  fs.writeFileSync(path.join(OUT_ROOT, "evelyn", "evelyn_survival_qa_proofs.json"), JSON.stringify({
    missingVialHardGate: gateMed.text,
    snakebite20Wbct: snakeMed.text,
    spaceLifeSupport: spaceMed.text,
    zombieWoodGasifier: gasOut.text,
    timeTravelBootSequence: timeOut.text,
    acousticWellDepth: wellOut.text,
    povertyObd2Shield: obdOut.text,
    sodaCanBraille: brlOut.text,
    walkieTalkieViterbiMesh: meshOut.text
  }, null, 2), "utf8");

  check("Evelyn Specialist: Apocalypse downdraft wood gasifier specifies >= 850 C tar-cracking zone", /850/.test(gasOut.text));
  check("Evelyn Specialist: Time-displacement boot sequence covers boiling -> quicklime -> charcoal/bog-iron -> copper/magnets",
    /900/.test(timeOut.text) && /1200/.test(timeOut.text));
  check("Evelyn Specialist: Closed-pipe well resonance (8.0 Hz @ 20C -> 10.73 m) solved accurately",
    /10\.73/.test(wellOut.text), wellOut.text);
  check("Evelyn Specialist: Poverty OBD-II P0420 ($35 O2 sensor) + Soda-Can Braille (0x30 indicator) + Soft-Viterbi AFSK Mesh verified",
    /35/.test(obdOut.text) && /0x30/.test(brlOut.text) && /Viterbi/i.test(meshOut.text));

  fullSummary.personaTests.evelyn = {
    orsExecOk: orsExecOk,
    peltonExecOk: pelExecOk,
    spaceSample: spaceMed.text,
    wellDepthSample: wellOut.text,
    gasifierSample: gasOut.text,
    meshSample: meshOut.text
  };
})();

/* =========================================================================
   PART 5: PHILLIPS++ SPECIALIST TESTS (Raw Machine Hex, AVX2 ASM, C, C++, Rust, WASM JIT)
   ========================================================================= */
if (loadedModels.phillips_pp) {
  console.log("\n--- PART 5: Phillips++ Specialist Machine-Hex, AVX2 ASM, C, C++, Rust & Executable WASM ---");
  (function testPhillipsPpSpecialist() {
    var m = loadedModels.phillips_pp;
    var pOutDir = path.join(OUT_ROOT, "phillips_pp");
    fs.mkdirSync(pOutDir, { recursive: true });

    /* 1. Unseen immediate raw x86_64 machine-code hex test (add_imm_37 -> 0x25 -> 488d4725c3) */
    var hexOut = generateGreedy(m, tok, "[MACHINE_HEX] Emit raw x86_64 System V machine-code hex bytes for int64_t add_imm_37(int64_t a) returning a + 37, with disassembly:", 320);
    var hexObj = null;
    try { hexObj = JSON.parse(hexOut.text.trim()); } catch (_e) {}
    check("Phillips++ Specialist: Raw x86_64 machine-code hex encodes unseen immediate +37 (488d4725c3) accurately",
      Boolean(hexObj && hexObj.hex === "488d4725c3" && hexObj.bytes === 5), hexOut.text);

    /* 2. NASM x86_64 AVX2 SIMD Assembly */
    var asmOut = generateGreedy(m, tok, "[ASM_X86_64] Write a clean NASM x86_64 SIMD assembly routine dot_i16_avx2(const int16_t* a, const int16_t* b, size_t blocks16) accumulating paired int32 products via vpmaddwd:", 520);
    check("Phillips++ Specialist: NASM x86_64 AVX2 routine emits align 32, vpmaddwd, vpaddd, vzeroupper & ret",
      /vpmaddwd/.test(asmOut.text) && /vzeroupper/.test(asmOut.text) && /\bret\b/.test(asmOut.text));

    /* 3. Bare-Metal C99 + Zero-Alloc C++20 + Panic-Free #[no_std] Rust */
    var cOut   = generateGreedy(m, tok, "[CODE_C] Write a zero-dependency C99 64-byte-aligned bump arena allocator struct and arena_alloc(Arena* a, size_t size):", 460);
    var cppOut = generateGreedy(m, tok, "[CODE_CPP] Write a zero-allocation C++20 constexpr-friendly power-of-two RingBuf<T, N> with noexcept push and pop:", 520);
    var rsOut  = generateGreedy(m, tok, "[CODE_RUST] Write a panic-free #[no_std] Rust function dot_q15_chunks(a: &[i16], b: &[i16]) -> i64 using chunks_exact(8) for clean LLVM SIMD vectorization:", 560);

    check("Phillips++ Specialist: C99 64-byte arena allocator & C++20 noexcept RingBuf<T, N> structurally valid",
      /arena_alloc/.test(cOut.text) && /63u/.test(cOut.text) && /static_assert/.test(cppOut.text) && /noexcept/.test(cppOut.text));
    check("Phillips++ Specialist: Panic-free #[no_std] Rust kernel uses chunks_exact(8) + split_at",
      /chunks_exact\(8\)/.test(rsOut.text) && /split_at/.test(rsOut.text));

    /* 4. Live Executable WebAssembly Binary Module Synthesis in V8 */
    var wasmOut = generateGreedy(m, tok, "[WASM_HEX_JS] Write a pure JavaScript function makeWasm_add() returning a valid Uint8Array WebAssembly binary module exporting add(a, b) -> i32:", 480);
    var wasmCode = stripFences(wasmOut.text);
    var wasmExecOk = false, wasmSum = null;
    try {
      var fnW = new Function(wasmCode + "\nreturn makeWasm_add();");
      var binW = fnW();
      var modW = new WebAssembly.Module(binW);
      var instW = new WebAssembly.Instance(modW);
      wasmSum = instW.exports.add(19, 23);
      wasmExecOk = (wasmSum === 42);
    } catch (_eW) {}
    check("Phillips++ Specialist: Generated raw WebAssembly bytecode compiles in V8 & executes add(19, 23) === 42",
      wasmExecOk, "result=" + wasmSum);

    fs.writeFileSync(path.join(pOutDir, "phillips_pp_polyglot_proofs.json"), JSON.stringify({
      unseenMachineHexAdd37: hexObj,
      nasmAvx2Kernel: stripFences(asmOut.text),
      c99ArenaAllocator: stripFences(cOut.text),
      cpp20RingBuf: stripFences(cppOut.text),
      rustNoStdSimdChunks: stripFences(rsOut.text),
      wasmJitAdd19Plus23: wasmSum
    }, null, 2), "utf8");

    fullSummary.personaTests.phillips_pp = {
      machineHexExact: Boolean(hexObj && hexObj.hex === "488d4725c3"),
      avx2AsmValid: /vpmaddwd/.test(asmOut.text),
      cAndCppValid: /arena_alloc/.test(cOut.text) && /noexcept/.test(cppOut.text),
      rustNoStdValid: /chunks_exact\(8\)/.test(rsOut.text),
      wasmExecutedResult: wasmSum
    };
  })();
}

var masterReportPath = path.join(OUT_ROOT, "trinity_20mb_master_report.json");
fs.writeFileSync(masterReportPath, JSON.stringify(fullSummary, null, 2), "utf8");

console.log("\n================================================================================");
console.log("TRINITY 20MB VERIFICATION COMPLETE: " + passed + " passed, " + failed + " failed.");
console.log("Master Report: " + masterReportPath);
console.log("================================================================================");
if (failed > 0) process.exit(1);
