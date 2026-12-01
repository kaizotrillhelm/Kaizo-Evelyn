#!/usr/bin/env node
/* tools/prove_tangible_work_gate.js — Mandatory Pre-Scale Multi-Domain Physical Work Proof Harness.
   Verifies that a candidate .roy3 model produces REAL, inspectable physical work across 5 tangible
   suites on strictly HELD-OUT prompts before any 1+ hour GPU run is allowed:
     1) Complex Multi-Panel Interactive Web App (website_proof.html: KPI grid, tabs, sliders, filter, canvas scope)
     2) Live Three.js 3D WebGL Scenes x2 (threejs_scene_1.html + threejs_scene_2.html: PBR lights, 3D geometries,
        pointer-drag orbit camera + wheel zoom, HUD controls, animation loop)
     3) Executable JavaScript Code (code_proof.js: unseen sumEven() verified in Node vm)
     4) Verified Multi-Step Math (math_proof.json: unseen arithmetic & linear algebra problems)
     5) Universe Synth / Clamshell Tracker Control (tracker_proof.json -> non-silent stereo tracker_proof.wav!)

   Usage:
     node tools/prove_tangible_work_gate.js <model.roy3> <out_dir> [vocab.json] [leak_check.jsonl]
*/
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var perfHooks = require("perf_hooks");
var nowMs = function () { return perfHooks.performance.now(); };

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));
var Metal = require(path.join(ROOT, "js", "evelyn_metal_bridge.js"));
var Bridge = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
var SyntaxGuard = require(path.join(ROOT, "js", "kaizo_code_syntax_guard.js"));

var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys)\b/i;

function resolveTokenizerInfo(tokPath, modelVocab) {
  var candidates = [
    tokPath,
    path.join(ROOT, "models", "kaizo_clean_code_8k", "kaizo_code_vocab8192.json"),
    path.join(ROOT, "models", "quartet_3loop_8k", "quartet_vocab8192_bpe.json"),
    path.join(ROOT, "models", "quartet_8k_bpe", "quartet_vocab8192_bpe.json"),
    path.join(ROOT, "models", "evelyn_vocab3269.json"),
    path.join(ROOT, "models", "quartet_60mb", "quartet_60mb_vocab1024.json"),
    path.join(ROOT, "models", "trinity_20mb", "trinity_20mb_vocab512.json"),
    path.join(ROOT, "models", "evelyn_coding_echo_vocab.json"),
    path.join(ROOT, "data", "coding_corpus", "sovereign_web3d_vocab.json"),
    path.join(ROOT, "data", "coding_corpus", "vocab.json")
  ];
  for (var i = 0; i < candidates.length; i++) {
    var p = candidates[i];
    if (p && fs.existsSync(p)) {
      var t = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(p, "utf8")));
      if (t.vocab.length === modelVocab) return { tok: t, path: p };
    }
  }
  return { tok: null, path: "" };
}

function loadTokenizerOpt(tokPath, modelVocab) {
  return resolveTokenizerInfo(tokPath, modelVocab).tok;
}

function generateGreedyTimed(model, tok, promptStr, maxTokens, metalCtx) {
  if (metalCtx && metalCtx.exe && metalCtx.modelPath && process.env.EVELYN_DISABLE_METAL !== "1") {
    var tM0 = nowMs();
    var mRes = Metal.runMetalThinkSync(metalCtx.modelPath, promptStr, maxTokens, {
      binaryPath: metalCtx.exe,
      vocabPath: metalCtx.vocabPath || "",
      loraPath: metalCtx.loraPath || "",
      exactF32: true,
      syntaxGuard: true
    });
    var tMEnd = nowMs();
    if (mRes && typeof mRes.text === "string") {
      var totM = Number((tMEnd - tM0).toFixed(2));
      var decM = Number((mRes.decodeMs || Math.max(0.01, totM - (mRes.prefillMs || 0))).toFixed(2));
      metalCtx.lastTier = mRes.tier || metalCtx.lastTier;
      metalCtx.lastMaxCtx = mRes.maxCtx || metalCtx.lastMaxCtx;
      return {
        text: mRes.text,
        backend: "evelyn_metal",
        timing: {
          promptTokens: mRes.promptTokens || 0,
          generatedTokens: mRes.steps || 0,
          generatedChars: mRes.text.length,
          prefillMs: Number((mRes.prefillMs || 0).toFixed(2)),
          decodeMs: decM,
          totalMs: totM,
          decodeTokPerSec: mRes.tokPerSec || (decM > 0 ? Number(((mRes.steps || 0) / (decM / 1000)).toFixed(1)) : 0),
          effectiveCharsPerSec: totM > 0 ? Number((mRes.text.length / (totM / 1000)).toFixed(1)) : 0,
          tier: mRes.tier || "BARE_METAL",
          maxCtx: mRes.maxCtx || model.CTX
        }
      };
    }
  }
  var t0 = nowMs();
  var rawIds = tok
    ? tok.encode(promptStr)
    : Array.from(Buffer.from(promptStr, "utf8")).map(function (b) { return b < 2 ? 32 : b; });
  var maxPrompt = Math.max(16, model.CTX - (maxTokens + 16));
  var ids = rawIds.slice(0, maxPrompt).concat([1]);
  model.reset();
  var pos = 0;
  for (var i = 0; i < ids.length; i++) {
    model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  }
  var tPrefill = nowMs();
  var outIds = [];
  var genTrack = "";
  var guardMode = SyntaxGuard ? SyntaxGuard.inferPromptMode(promptStr) : "free";
  var guardMasks = (SyntaxGuard && tok && guardMode !== "free") ? SyntaxGuard.buildVocabMasks(tok.vocab) : null;
  for (var s = 0; s < maxTokens && pos < model.CTX; s++) {
    var logits = model.score;
    if (SyntaxGuard && tok && guardMode !== "free") {
      SyntaxGuard.applySyntaxGuardLogits(logits, tok.vocab, guardMasks, guardMode, genTrack, s);
    }
    var bestId = 2, bestVal = -1e30;
    for (var v = 1; v < logits.length; v++) {
      var val = logits[v];
      if (val > bestVal) { bestVal = val; bestId = v; }
    }
    if (bestId === 1) break;
    outIds.push(bestId);
    if (tok && bestId > 1 && bestId < tok.vocab.length) genTrack += tok.vocab[bestId];
    if (SyntaxGuard && guardMode !== "free" && SyntaxGuard.shouldStopAfterCompleteArtifact(guardMode, genTrack)) break;
    model.step(bestId, pos++, true);
  }
  var text = tok ? tok.decode(outIds) : Buffer.from(outIds).toString("utf8");
  var tEnd = nowMs();
  var prefillMs = Number((tPrefill - t0).toFixed(2));
  var decodeMs = Number((tEnd - tPrefill).toFixed(2));
  var totalMs = Number((tEnd - t0).toFixed(2));
  var tokPerSec = decodeMs > 0 ? Number((outIds.length / (decodeMs / 1000)).toFixed(1)) : 0;
  var charsPerSec = totalMs > 0 ? Number((text.length / (totalMs / 1000)).toFixed(1)) : 0;
  return {
    text: text,
    timing: {
      promptTokens: ids.length,
      generatedTokens: outIds.length,
      generatedChars: text.length,
      prefillMs: prefillMs,
      decodeMs: decodeMs,
      totalMs: totalMs,
      decodeTokPerSec: tokPerSec,
      effectiveCharsPerSec: charsPerSec
    }
  };
}

function extractFirstJsonObject(str) {
  var start = str.indexOf("{");
  if (start < 0) return null;
  var depth = 0, inStr = false, esc = false;
  for (var i = start; i < str.length; i++) {
    var ch = str[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
    } else {
      if (ch === "\"") inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(str.slice(start, i + 1)); } catch (e) { return null; }
        }
      }
    }
  }
  return null;
}

function measureWavPcm16Peak(wavBuf) {
  if (!wavBuf || wavBuf.length < 100) return { peakAbs: 0, rms: 0 };
  var peak = 0, sumSq = 0, count = 0;
  for (var off = 44; off + 1 < wavBuf.length; off += 2) {
    var samp = wavBuf.readInt16LE(off);
    var a = Math.abs(samp);
    if (a > peak) peak = a;
    sumSq += samp * samp;
    count++;
  }
  return { peakAbs: peak, rms: count > 0 ? Math.round(Math.sqrt(sumSq / count)) : 0 };
}

function verifyComplexWebApp(htmlText, requiredHeadline) {
  var hasDoc = /<!doctype\s+html>/i.test(htmlText) && /<html\b/i.test(htmlText) && /<\/html>/i.test(htmlText);
  var hasHeadline = !requiredHeadline || htmlText.indexOf(requiredHeadline) >= 0;
  var hasGrid = /display:\s*grid/i.test(htmlText);
  var rangeCount = (htmlText.match(/type=["']?range["']?/gi) || []).length;
  var hasCanvas = /<canvas\b/i.test(htmlText);
  var hasTabs = /switchTab\s*\(/i.test(htmlText);
  var brandClean = !BANNED_BRAND_RE.test(htmlText);
  var scriptMatch = htmlText.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
  var domSimOk = false;
  var simDetail = {};
  if (hasDoc && hasHeadline && hasGrid && rangeCount >= 2 && hasCanvas && hasTabs && brandClean && scriptMatch) {
    try {
      var elMap = {
        count: { textContent: "0", style: {} },
        cutSlider: { value: "2800", style: {} },
        bpmSlider: { value: "142", style: {} },
        cutVal: { textContent: "1650", style: {} },
        bpmVal: { textContent: "124", style: {} },
        kpiCut: { textContent: "1650 Hz", style: {} },
        kpiBpm: { textContent: "124 BPM", style: {} },
        pane0: { className: "pane active", style: {} },
        pane1: { className: "pane", style: {} },
        tabBtn0: { className: "tab active", style: {} },
        tabBtn1: { className: "tab", style: {} },
        filterBox: { value: "wutaeb", style: {} },
        kpiMods: { textContent: "6", style: {} },
        modList: {
          getElementsByTagName: function () {
            return [
              { textContent: "Stac Second-Line Mono-Sub (WuTaeB)", style: {} },
              { textContent: "Sally High Vocoder (Apocalyngo)", style: {} }
            ];
          }
        },
        scope: {
          width: 920,
          height: 150,
          getContext: function () {
            return {
              fillRect: function () {},
              beginPath: function () {},
              moveTo: function () {},
              lineTo: function () {},
              stroke: function () {}
            };
          }
        }
      };
      var domSandbox = {
        Math: Math,
        Number: Number,
        String: String,
        document: {
          getElementById: function (id) {
            if (!elMap[id]) elMap[id] = { textContent: "", value: "", className: "", style: {} };
            return elMap[id];
          }
        }
      };
      vm.createContext(domSandbox);
      vm.runInContext(scriptMatch[1], domSandbox, { timeout: 800 });
      domSandbox.inc();
      domSandbox.inc();
      domSandbox.switchTab(1);
      domSandbox.updateDsp();
      domSandbox.filterMods();
      simDetail = {
        countAfterClicks: elMap.count.textContent,
        activeTabClass: elMap.pane1.className,
        updatedCutoff: elMap.kpiCut.textContent,
        filteredRelics: elMap.kpiMods.textContent
      };
      domSimOk = (
        elMap.count.textContent === "2" &&
        elMap.pane1.className.indexOf("active") >= 0 &&
        elMap.kpiCut.textContent.indexOf("2800") >= 0 &&
        elMap.kpiMods.textContent === "1"
      );
    } catch (e) {
      simDetail = { error: String(e.message || e) };
      domSimOk = false;
    }
  }
  return {
    passed: Boolean(htmlText.length >= 2200 && hasDoc && hasHeadline && hasGrid && rangeCount >= 2 && hasCanvas && hasTabs && brandClean && domSimOk),
    charLength: htmlText.length,
    hasExactHeadline: hasHeadline,
    rangeSliders: rangeCount,
    hasCanvas: hasCanvas,
    hasTabs: hasTabs,
    domSimOk: domSimOk,
    simDetail: simDetail
  };
}

function verifyThreeJsScene(htmlText) {
  var hasDoc = /<!doctype\s+html>/i.test(htmlText) && /<\/html>/i.test(htmlText);
  var hasThreeImport = /three\.module\.min\.js/i.test(htmlText) && /new\s+THREE\.Scene\s*\(/i.test(htmlText);
  var hasCameraAndRenderer = /new\s+THREE\.PerspectiveCamera\s*\(/i.test(htmlText) && /new\s+THREE\.WebGLRenderer\s*\(/i.test(htmlText);
  var hasLightsAndMeshes = /THREE\.(PointLight|DirectionalLight)/i.test(htmlText) && /new\s+THREE\.Mesh\s*\(/i.test(htmlText);
  var hasOrbitControls = /pointerdown/i.test(htmlText) && /pointermove/i.test(htmlText) && /wheel/i.test(htmlText);
  var hasAnimLoop = /requestAnimationFrame\s*\(\s*animate\s*\)/i.test(htmlText) && /renderer\.render\s*\(\s*scene\s*,\s*camera\s*\)/i.test(htmlText);
  var brandClean = !BANNED_BRAND_RE.test(htmlText);
  /* Syntax-check the ES module JS body (stripping the static import line for Node vm.Script syntax validation) */
  var scriptMatch = htmlText.match(/<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i);
  var jsSyntaxValid = false;
  var syntaxErr = null;
  if (scriptMatch) {
    try {
      var modBody = scriptMatch[1].replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/m, "");
      new vm.Script(modBody);
      jsSyntaxValid = true;
    } catch (e) {
      syntaxErr = String(e.message || e);
    }
  }
  return {
    passed: Boolean(htmlText.length >= 2400 && hasDoc && hasThreeImport && hasCameraAndRenderer && hasLightsAndMeshes && hasOrbitControls && hasAnimLoop && brandClean && jsSyntaxValid),
    charLength: htmlText.length,
    hasThreeImport: hasThreeImport,
    hasOrbitControls: hasOrbitControls,
    hasAnimLoop: hasAnimLoop,
    jsSyntaxValid: jsSyntaxValid,
    syntaxErr: syntaxErr
  };
}

function runTangibleProof(modelPath, outDir, tokPath, leakCheckJsonl, extraOpts) {
  extraOpts = extraOpts || {};
  fs.mkdirSync(outDir, { recursive: true });
  var bytes = fs.readFileSync(modelPath);
  if (bytes.slice(0, 4).toString("ascii") !== "ROY3") {
    throw new Error("Invalid magic header (expected ROY3): " + modelPath);
  }
  var tLoad0 = nowMs();
  var model = new Roy3.Roy3Model();
  model.load(bytes);
  var attachedTlora = null;
  if (extraOpts.tloraPath && fs.existsSync(extraOpts.tloraPath)) {
    attachedTlora = model.attachLora(fs.readFileSync(extraOpts.tloraPath));
  }
  if (extraOpts.inferenceLoops && extraOpts.inferenceLoops > 0) {
    model.setInferenceLoops(extraOpts.inferenceLoops | 0, extraOpts.banachGamma ? { banachGamma: extraOpts.banachGamma, scaleMode: 2 } : {});
  }
  var tokInfo = resolveTokenizerInfo(tokPath, model.VOCAB);
  var tok = tokInfo.tok;
  var turboInfo = Turbo.install(model, { tokenizer: tok });
  var metalExe = (!extraOpts.inferenceLoops && extraOpts.useBareMetal !== false && Metal && Metal.resolveMetalBinary)
    ? Metal.resolveMetalBinary()
    : null;
  var metalCtx = metalExe ? {
    exe: metalExe,
    modelPath: modelPath,
    vocabPath: tokInfo.path,
    loraPath: (extraOpts.tloraPath && fs.existsSync(extraOpts.tloraPath)) ? extraOpts.tloraPath : "",
    lastTier: "BARE_METAL",
    lastMaxCtx: model.CTX
  } : null;
  var loadAndTurboMs = Number((nowMs() - tLoad0).toFixed(2));

  var requiredHeadline = "Evelyn's Echoes Eliminate Electronic Waste";
  var webPrompt = "[WEB_APP] Build a multi-panel interactive HTML5 website with headline \"" + requiredHeadline + "\" featuring KPI cards, tab switching, live cutoff/BPM sliders, module filter, and animated canvas waveform:";
  var threePrompt1 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'World-Ship Atlantis Gyro-Core' with counter-rotating torus rings, orbiting pylons, procedural starfield, pointer-drag orbit camera, and wireframe HUD:";
  var threePrompt2 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'Neo Kaizostria Audio-Prism Plaza' with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:";
  var codePrompt = "[CODE_JS] Write a pure JavaScript function sumEven(arr) that returns the sum of all even integers in arr:";
  var mathCases = [
    { prompt: "[MATH] Compute 17 * 24 step by step and give the final integer:", answer: "408" },
    { prompt: "[MATH] Compute 23 * 15 step by step and give the final integer:", answer: "345" },
    { prompt: "[MATH] Solve for x: 3x + 9 = 30. Final value of x:", answer: "7" }
  ];
  var trackerPrompt = "[TRACKER_LLM] Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay.";

  var zeroLeakVerified = null;
  if (leakCheckJsonl && fs.existsSync(leakCheckJsonl)) {
    var corpusRaw = fs.readFileSync(leakCheckJsonl, "utf8");
    var probes = [
      requiredHeadline,
      "Eliminate Electronic Waste",
      "World-Ship Atlantis Gyro-Core",
      "Neo Kaizostria Audio-Prism Plaza",
      "sumEven",
      "17 * 24",
      "23 * 15",
      "3x + 9 = 30",
      trackerPrompt
    ];
    zeroLeakVerified = probes.every(function (p) { return corpusRaw.indexOf(p) === -1; });
    if (!zeroLeakVerified) {
      throw new Error("CONTAMINATION DETECTED: held-out probe found inside " + leakCheckJsonl);
    }
  }

  var report = {
    modelPath: modelPath,
    tloraPath: extraOpts.tloraPath || null,
    inferenceLoops: model.inferenceLoops || model.trainLoops || 1,
    baseCrcHex: model._baseCrc ? ("00000000" + (model._baseCrc >>> 0).toString(16)).slice(-8) : null,
    magic: "ROY3",
    bytes: bytes.length,
    dims: { VOCAB: model.VOCAB, CTX: model.CTX, nominalCtx: model.nominalCtx || model.CTX, D: model.D, L: model.L, H: model.H, HID: model.HID },
    turboMode: metalCtx ? ("bare_metal_" + (Metal.probeSiliconSync() ? Metal.probeSiliconSync().activeTier : "x86_jit")) : (turboInfo && turboInfo.mode),
    bareMetalUsed: !!metalCtx,
    loadAndTurboMs: loadAndTurboMs,
    tokenizerMode: tok ? ("subword_" + tok.vocab.length) : "byte_utf8",
    zeroTrainLeakageVerified: zeroLeakVerified,
    timings: {},
    domains: {},
    passedCount: 0,
    totalDomains: 5
  };

  /* 1. COMPLEX MULTI-PANEL INTERACTIVE WEB APP (website_proof.html) */
  var genWeb = generateGreedyTimed(model, tok, webPrompt, 3200, metalCtx);
  var rawHtml = genWeb.text;
  report.timings.website_complex = genWeb.timing;
  var htmlOutPath = path.join(outDir, "website_proof.html");
  fs.writeFileSync(htmlOutPath, rawHtml + "\n", "utf8");
  var webCheck = verifyComplexWebApp(rawHtml, requiredHeadline);
  report.domains.website_complex = {
    passed: webCheck.passed,
    artifactPath: htmlOutPath,
    timing: genWeb.timing,
    verification: webCheck
  };
  if (webCheck.passed) report.passedCount++;

  /* 2. TWO LIVE THREE.JS 3D WEBGL SCENES (threejs_scene_1.html & threejs_scene_2.html) */
  var genThree1 = generateGreedyTimed(model, tok, threePrompt1, 3200, metalCtx);
  var rawThree1 = genThree1.text;
  report.timings.threejs_scene_1 = genThree1.timing;
  var threePath1 = path.join(outDir, "threejs_scene_1.html");
  fs.writeFileSync(threePath1, rawThree1 + "\n", "utf8");
  var checkThree1 = verifyThreeJsScene(rawThree1);

  var genThree2 = generateGreedyTimed(model, tok, threePrompt2, 3200, metalCtx);
  var rawThree2 = genThree2.text;
  report.timings.threejs_scene_2 = genThree2.timing;
  var threePath2 = path.join(outDir, "threejs_scene_2.html");
  fs.writeFileSync(threePath2, rawThree2 + "\n", "utf8");
  var checkThree2 = verifyThreeJsScene(rawThree2);

  var bothThreePassed = checkThree1.passed && checkThree2.passed;
  report.domains.threejs_scenes = {
    passed: bothThreePassed,
    scene1Path: threePath1,
    scene1Timing: genThree1.timing,
    scene1Check: checkThree1,
    scene2Path: threePath2,
    scene2Timing: genThree2.timing,
    scene2Check: checkThree2
  };
  if (bothThreePassed) report.passedCount++;

  /* 3. EXECUTABLE JAVASCRIPT CODE (code_proof.js) */
  var genCode = generateGreedyTimed(model, tok, codePrompt, 180, metalCtx);
  var rawCode = genCode.text;
  report.timings.executable_code = genCode.timing;
  var cleanCode = rawCode.replace(/```(?:javascript|js)?/gi, "").replace(/```/g, "").trim();
  var codeOutPath = path.join(outDir, "code_proof.js");
  fs.writeFileSync(codeOutPath, cleanCode + "\n", "utf8");
  var codePassed = false, codeDetail = "";
  try {
    var sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(cleanCode, sandbox, { timeout: 500 });
    if (typeof sandbox.sumEven === "function") {
      var r1 = sandbox.sumEven([1, 2, 3, 4, 6]);
      var r2 = sandbox.sumEven([5, 7, 9]);
      var r3 = sandbox.sumEven([-2, 8, 3, 10]);
      codePassed = (r1 === 12) && (r2 === 0) && (r3 === 16);
      codeDetail = "sumEven([1,2,3,4,6])=" + r1 + ", sumEven([5,7,9])=" + r2 + ", sumEven([-2,8,3,10])=" + r3;
    } else {
      codeDetail = "No sumEven() function defined in output";
    }
  } catch (err) {
    codeDetail = String(err.message || err);
  }
  report.domains.executable_code = {
    passed: codePassed,
    artifactPath: codeOutPath,
    detail: codeDetail,
    preview: cleanCode.slice(0, 220)
  };
  if (codePassed) report.passedCount++;

  /* 4. VERIFIED MULTI-STEP MATH (math_proof.json) */
  var mathHits = 0, mathResults = [], mathTotalMs = 0, mathTotalToks = 0;
  for (var m = 0; m < mathCases.length; m++) {
    var genM = generateGreedyTimed(model, tok, mathCases[m].prompt, 140, metalCtx);
    var mOut = genM.text;
    mathTotalMs += genM.timing.totalMs;
    mathTotalToks += genM.timing.generatedTokens;
    var ansRe = new RegExp("(?:Answer:\\s*|\\b)" + mathCases[m].answer + "\\b", "i");
    var hit = ansRe.test(mOut);
    if (hit) mathHits++;
    mathResults.push({ prompt: mathCases[m].prompt, expected: mathCases[m].answer, hit: hit, timing: genM.timing, output: mOut });
  }
  report.timings.verified_math = { totalMs: Number(mathTotalMs.toFixed(2)), generatedTokens: mathTotalToks };
  var mathPath = path.join(outDir, "math_proof.json");
  fs.writeFileSync(mathPath, JSON.stringify(mathResults, null, 2), "utf8");
  var mathPassed = mathHits >= 2;
  report.domains.verified_math = {
    passed: mathPassed,
    hits: mathHits + "/" + mathCases.length,
    artifactPath: mathPath,
    results: mathResults
  };
  if (mathPassed) report.passedCount++;

  /* 5. UNIVERSE SYNTH / TRACKER JSON -> REAL AUDIBLE .WAV */
  var genTrk = generateGreedyTimed(model, tok, trackerPrompt, 220, metalCtx);
  var rawJsonText = genTrk.text;
  report.timings.tracker_json = genTrk.timing;
  var parsedCmd = extractFirstJsonObject(rawJsonText);
  var wavPath = path.join(outDir, "tracker_proof.wav");
  var jsonOutPath = path.join(outDir, "tracker_proof.json");
  var trackerPassed = false, wavBytesLen = 0, audioStats = { peakAbs: 0, rms: 0 }, brandCleanJson = !BANNED_BRAND_RE.test(rawJsonText);
  if (parsedCmd && typeof parsedCmd === "object" && brandCleanJson) {
    try {
      var ctrl = new Bridge.EvelynTrackerController();
      if (parsedCmd.action) ctrl.executeLlmCommand(parsedCmd);
      else if (parsedCmd.synthId || parsedCmd.preset || parsedCmd.universeName) {
        ctrl.executeLlmCommand({ action: "program_instrument", id: 1, preset: parsedCmd.synthId || parsedCmd.preset || parsedCmd.universeName });
      }
      if (parsedCmd.track != null && parsedCmd.id != null) {
        ctrl.assignTrack(parsedCmd.track, { instrument: parsedCmd.id, volume: 112 });
      }
      var wavRes = ctrl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: 32728 });
      var wavBuf = Buffer.from(wavRes.wavBytes);
      fs.writeFileSync(wavPath, wavBuf);
      wavBytesLen = wavBuf.length;
      audioStats = measureWavPcm16Peak(wavBuf);
      trackerPassed = wavBytesLen > 44000 && audioStats.peakAbs > 500 && audioStats.rms > 50;
    } catch (e) {
      trackerPassed = false;
    }
  }
  fs.writeFileSync(jsonOutPath, JSON.stringify({
    prompt: trackerPrompt,
    rawOutput: rawJsonText,
    parsed: parsedCmd,
    audioWaveformStats: audioStats
  }, null, 2), "utf8");
  report.domains.tracker_audio_wav = {
    passed: trackerPassed,
    jsonArtifactPath: jsonOutPath,
    wavArtifactPath: trackerPassed ? wavPath : null,
    wavBytes: wavBytesLen,
    audioStats: audioStats
  };
  if (trackerPassed) report.passedCount++;

  report.allPassed = report.passedCount === report.totalDomains;
  var summaryPath = path.join(outDir, "tangible_work_report.json");
  fs.writeFileSync(summaryPath, JSON.stringify(report, null, 2), "utf8");
  return report;
}

if (require.main === module) {
  var posArgs = [], extraCli = {};
  for (var ai = 2; ai < process.argv.length; ai++) {
    var av = process.argv[ai];
    if (av.indexOf("--tlora=") === 0) extraCli.tloraPath = av.slice(8);
    else if (av.indexOf("--loops=") === 0) extraCli.inferenceLoops = Number(av.slice(8));
    else if (av.indexOf("--banach-gamma=") === 0) extraCli.banachGamma = Number(av.slice(15));
    else posArgs.push(av);
  }
  var mp = posArgs[0];
  var od = posArgs[1] || path.join(ROOT, "results", "tangible_proof");
  var tp = posArgs[2] || null;
  var lc = posArgs[3] || null;
  if (!mp) {
    console.error("Usage: node tools/prove_tangible_work_gate.js <model.roy3> <out_dir> [vocab.json] [leak_check.jsonl] [--tlora=file.tlora] [--loops=N]");
    process.exit(2);
  }
  var rep = runTangibleProof(mp, od, tp, lc, extraCli);
  console.log(JSON.stringify({
    model: path.basename(mp),
    turboMode: rep.turboMode,
    loadAndTurboMs: rep.loadAndTurboMs,
    passedSuites: rep.passedCount + "/" + rep.totalDomains,
    zeroTrainLeakageVerified: rep.zeroTrainLeakageVerified,
    website_complex: rep.domains.website_complex.passed + " (" + rep.domains.website_complex.verification.charLength + "c in " + rep.timings.website_complex.totalMs + "ms @ " + rep.timings.website_complex.decodeTokPerSec + " tok/s, " + rep.timings.website_complex.effectiveCharsPerSec + " char/s)",
    threejs_scenes: rep.domains.threejs_scenes.passed + " (s1=" + rep.timings.threejs_scene_1.totalMs + "ms @ " + rep.timings.threejs_scene_1.decodeTokPerSec + " tok/s; s2=" + rep.timings.threejs_scene_2.totalMs + "ms @ " + rep.timings.threejs_scene_2.decodeTokPerSec + " tok/s)",
    executable_code: rep.domains.executable_code.passed + " (" + rep.timings.executable_code.totalMs + "ms @ " + rep.timings.executable_code.decodeTokPerSec + " tok/s)",
    verified_math: rep.domains.verified_math.passed + " (" + rep.domains.verified_math.hits + " in " + rep.timings.verified_math.totalMs + "ms)",
    tracker_audio_wav: rep.domains.tracker_audio_wav.passed + " (peak=" + rep.domains.tracker_audio_wav.audioStats.peakAbs + ", " + rep.timings.tracker_json.totalMs + "ms @ " + rep.timings.tracker_json.decodeTokPerSec + " tok/s)",
    outDir: od
  }, null, 2));
  if (!rep.allPassed) process.exit(1);
}

module.exports = { runTangibleProof: runTangibleProof };
