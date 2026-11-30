#!/usr/bin/env node
/* tools/eval_evelyn_all_features_1to5.js
 * Exhaustive 1-to-5 Skill Scale & End-to-End Evelyn System Verification Suite
 * Evaluates ANY Evelyn ROY3 model (e.g., evelyn_60m.roy3 and evelyn_245m.roy3)
 * BOTH WITHOUT LoRA (raw base) AND WITH its specific .tlora skill cartridges across
 * all 16 Evelyn + Sovereign capabilities, plus full 5-Domain Tangible Physical Work
 * Proof generation (with & without LoRAs) and Evelyn runtime infrastructure tests.
 *
 * Usage:
 *   node tools/eval_evelyn_all_features_1to5.js <model.roy3> <evelyn.eshf> <vocab.json> <lora_dir> <out_dir> [leak_check.jsonl]
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var cp = require("child_process");
var zlib = require("zlib");
var perfHooks = require("perf_hooks");
var nowMs = function () { return perfHooks.performance.now(); };

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");

var Roy3     = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo    = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Mirror   = require(path.join(ROOT, "js", "evelyn_turbo_mirror.js"));
var Sub      = require(path.join(ROOT, "js", "evelyn_subword.js"));
var Metal    = require(path.join(ROOT, "js", "evelyn_metal_bridge.js"));
var LR       = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));
var Stream   = require(path.join(ROOT, "js", "evelyn_stream.js"));
var Kernel   = require(path.join(ROOT, "js", "evelyn_kernel.js"));
var SR       = require(path.join(ROOT, "js", "evelyn_syntax_reasoner.js"));
var Book     = require(path.join(ROOT, "js", "evelyn_book_cinema.js"));
var Med      = require(path.join(ROOT, "js", "evelyn_medical_lifesaver.js"));
var Sens     = require(path.join(ROOT, "js", "evelyn_science_sensors.js"));
var Civic    = require(path.join(ROOT, "js", "evelyn_poverty_civic_ag.js"));
var Fab      = require(path.join(ROOT, "js", "evelyn_code_cinema_fab.js"));
var Soc      = require(path.join(ROOT, "js", "evelyn_socratic.js"));
var Mesh     = require(path.join(ROOT, "js", "evelyn_fec_mesh_cluster.js"));
var Infer    = require(path.join(ROOT, "js", "evelyn_infer_engine.js"));
var Gateway  = require(path.join(ROOT, "js", "evelyn_ai_gateway.js"));
var OmniLink = require(path.join(ROOT, "js", "evelyn_omnilink_bridge.js"));
var HubMod   = require(path.join(ROOT, "js", "evelyn_trinity_hub.js"));
var Grader   = require(path.join(ROOT, "js", "evelyn_capability_grader_1to10.js"));
var Bridge   = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
var Song     = require(path.join(ROOT, "js", "evelyn_kaizo_songwriter.js"));
var Gate     = require(path.join(HERE, "prove_tangible_work_gate.js"));

var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

function stripFences(s) {
  return String(s || "").replace(/^\s*```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
}

function clamp1to5(x) {
  return Math.max(1, Math.min(5, Math.round(Number(x) || 1)));
}

var _evalMetalCtx = null;

function generateGreedy(model, tok, promptStr, maxTokens) {
  if (_evalMetalCtx && _evalMetalCtx.exe && _evalMetalCtx.modelPath && process.env.EVELYN_DISABLE_METAL !== "1") {
    var mr = Metal.runMetalThinkSync(_evalMetalCtx.modelPath, promptStr, maxTokens, {
      binaryPath: _evalMetalCtx.exe,
      vocabPath: _evalMetalCtx.vocabPath || "",
      loraPath: model._activeLoraPath || "",
      exactF32: true
    });
    if (mr && typeof mr.text === "string") {
      return {
        text: mr.text,
        tokens: mr.steps || 0,
        prefillMs: Number((mr.prefillMs || 0).toFixed(2)),
        decodeMs: Number((mr.decodeMs || 0.01).toFixed(2)),
        tokPerSec: Number((mr.tokPerSec || 0).toFixed(1)),
        headsProb: mr.headsProb || [],
        backend: "evelyn_metal",
        tier: mr.tier || "BARE_METAL"
      };
    }
  }
  var t0 = nowMs();
  var rawIds = tok.encode(promptStr);
  var maxPrompt = Math.max(16, model.CTX - (maxTokens + 16));
  var ids = rawIds.slice(0, maxPrompt).concat([1]);
  model.reset();
  var pos = 0;
  for (var i = 0; i < ids.length; i++) {
    model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  }
  var headsProb = [];
  if (model.headOut && model.NHEADS) {
    for (var hi = 0; hi < model.NHEADS; hi++) {
      var hv = model.headOut[hi];
      headsProb.push(Number((1.0 / (1.0 + Math.exp(-Math.max(-30, Math.min(30, hv))))).toFixed(4)));
    }
  }
  var tPrefill = nowMs();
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
  var tEnd = nowMs();
  var decMs = Math.max(0.01, tEnd - tPrefill);
  return {
    text: text,
    tokens: outIds.length,
    prefillMs: Number((tPrefill - t0).toFixed(2)),
    decodeMs: Number(decMs.toFixed(2)),
    tokPerSec: Number((outIds.length / (decMs / 1000)).toFixed(1)),
    headsProb: headsProb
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
          try { return JSON.parse(str.slice(start, i + 1)); } catch (_e) { return null; }
        }
      }
    }
  }
  return null;
}

function measureWavPcm16(wavBuf) {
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

function verifyComplexWebAppLocal(htmlText, requiredHeadline) {
  var hasDoc = /<!doctype\s+html>/i.test(htmlText) && /<html\b/i.test(htmlText) && /<\/html>/i.test(htmlText);
  var hasHeadline = !requiredHeadline || htmlText.indexOf(requiredHeadline) >= 0;
  var hasGrid = /display:\s*grid/i.test(htmlText);
  var rangeCount = (htmlText.match(/type=["']?range["']?/gi) || []).length;
  var hasCanvas = /<canvas\b/i.test(htmlText);
  var hasTabs = /switchTab\s*\(/i.test(htmlText);
  var brandClean = !BANNED_BRAND_RE.test(htmlText);
  var scriptMatch = htmlText.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
  var domSimOk = false;
  if (hasDoc && hasGrid && rangeCount >= 2 && hasCanvas && hasTabs && brandClean && scriptMatch) {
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
          width: 920, height: 150,
          getContext: function () {
            return { fillRect: function () {}, beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {} };
          }
        }
      };
      var domSandbox = {
        Math: Math, Number: Number, String: String,
        document: {
          getElementById: function (id) {
            if (!elMap[id]) elMap[id] = { textContent: "", value: "", className: "", style: {} };
            return elMap[id];
          }
        }
      };
      vm.createContext(domSandbox);
      vm.runInContext(scriptMatch[1], domSandbox, { timeout: 800 });
      domSandbox.inc(); domSandbox.inc();
      domSandbox.switchTab(1);
      domSandbox.updateDsp();
      domSandbox.filterMods();
      domSimOk = (
        elMap.count.textContent === "2" &&
        elMap.pane1.className.indexOf("active") >= 0 &&
        elMap.kpiCut.textContent.indexOf("2800") >= 0 &&
        elMap.kpiMods.textContent === "1"
      );
    } catch (_e) { domSimOk = false; }
  }
  return {
    passed: Boolean(htmlText.length >= 2200 && hasDoc && hasHeadline && hasGrid && rangeCount >= 2 && hasCanvas && hasTabs && brandClean && domSimOk),
    charLength: htmlText.length,
    hasExactHeadline: hasHeadline,
    rangeSliders: rangeCount,
    hasCanvas: hasCanvas,
    hasTabs: hasTabs,
    domSimOk: domSimOk
  };
}

function verifyThreeJsSceneLocal(htmlText) {
  var hasDoc = /<!doctype\s+html>/i.test(htmlText) && /<\/html>/i.test(htmlText);
  var hasThreeImport = /three\.module\.min\.js/i.test(htmlText) && /new\s+THREE\.Scene\s*\(/i.test(htmlText);
  var hasCameraAndRenderer = /new\s+THREE\.PerspectiveCamera\s*\(/i.test(htmlText) && /new\s+THREE\.WebGLRenderer\s*\(/i.test(htmlText);
  var hasLightsAndMeshes = /THREE\.(PointLight|DirectionalLight)/i.test(htmlText) && /new\s+THREE\.Mesh\s*\(/i.test(htmlText);
  var hasOrbitControls = /pointerdown/i.test(htmlText) && /pointermove/i.test(htmlText) && /wheel/i.test(htmlText);
  var hasAnimLoop = /requestAnimationFrame\s*\(\s*animate\s*\)/i.test(htmlText) && /renderer\.render\s*\(\s*scene\s*,\s*camera\s*\)/i.test(htmlText);
  var brandClean = !BANNED_BRAND_RE.test(htmlText);
  var scriptMatch = htmlText.match(/<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i);
  var jsSyntaxValid = false;
  if (scriptMatch) {
    try {
      var modBody = scriptMatch[1].replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/m, "");
      new vm.Script(modBody);
      jsSyntaxValid = true;
    } catch (_e) { jsSyntaxValid = false; }
  }
  return {
    passed: Boolean(htmlText.length >= 2400 && hasDoc && hasThreeImport && hasCameraAndRenderer && hasLightsAndMeshes && hasOrbitControls && hasAnimLoop && brandClean && jsSyntaxValid),
    charLength: htmlText.length,
    hasThreeImport: hasThreeImport,
    hasOrbitControls: hasOrbitControls,
    hasAnimLoop: hasAnimLoop,
    jsSyntaxValid: jsSyntaxValid
  };
}

Gate.verifyComplexWebAppLocal = verifyComplexWebAppLocal;
Gate.verifyThreeJsSceneLocal = verifyThreeJsSceneLocal;
Gate.verifyComplexWebApp = verifyComplexWebAppLocal;
Gate.verifyThreeJsScene = verifyThreeJsSceneLocal;

/* Run the 5-domain tangible work gate WITH specific domain .tlora adapters swapped per domain! */
function runMultiLoraTangibleProof(model, modelPath, tok, loraMap, outDir, leakCheckJsonl) {
  fs.mkdirSync(outDir, { recursive: true });
  var swapTimesMs = {};
  function useLora(name) {
    var t0 = nowMs();
    model.detachLora();
    model._activeLoraPath = "";
    if (name && loraMap[name]) {
      model.attachLora(loraMap[name]);
      if (_evalMetalCtx && _evalMetalCtx.loraPaths && _evalMetalCtx.loraPaths[name]) {
        model._activeLoraPath = _evalMetalCtx.loraPaths[name];
      }
    }
    swapTimesMs[name || "detach"] = Number((nowMs() - t0).toFixed(3));
  }

  /* 1. WebApp with lora_webapp_ui */
  useLora("lora_webapp_ui");
  var requiredHeadline = "Evelyn's Echoes Eliminate Electronic Waste";
  var webPrompt = '[WEB_APP] Build a multi-panel interactive HTML5 website with headline "' + requiredHeadline + '" featuring KPI cards, tab switching, live cutoff/BPM sliders, module filter, and animated canvas waveform:';
  var webGen = generateGreedy(model, tok, webPrompt, 1500);
  var webPath = path.join(outDir, "website_proof.html");
  fs.writeFileSync(webPath, stripFences(webGen.text) + "\n", "utf8");
  var webCheck = Gate.verifyComplexWebApp(stripFences(webGen.text), requiredHeadline);

  /* 2. Three.js Scenes 1 & 2 with lora_threejs_3d */
  useLora("lora_threejs_3d");
  var p3_1 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'World-Ship Atlantis Gyro-Core' with counter-rotating torus rings, orbiting pylons, procedural starfield, pointer-drag orbit camera, and wireframe HUD:";
  var p3_2 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'Neo Kaizostria Audio-Prism Plaza' with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:";
  var g3_1 = generateGreedy(model, tok, p3_1, 1500);
  var g3_2 = generateGreedy(model, tok, p3_2, 1500);
  var s1Path = path.join(outDir, "threejs_scene_1.html");
  var s2Path = path.join(outDir, "threejs_scene_2.html");
  fs.writeFileSync(s1Path, stripFences(g3_1.text) + "\n", "utf8");
  fs.writeFileSync(s2Path, stripFences(g3_2.text) + "\n", "utf8");
  var c3_1 = Gate.verifyThreeJsScene(stripFences(g3_1.text));
  var c3_2 = Gate.verifyThreeJsScene(stripFences(g3_2.text));
  var s1TitleOk = g3_1.text.indexOf("World-Ship Atlantis Gyro-Core") >= 0;
  var s2TitleOk = g3_2.text.indexOf("Neo Kaizostria Audio-Prism Plaza") >= 0;
  var threePassed = Boolean(c3_1.passed && c3_2.passed && s1TitleOk && s2TitleOk);

  /* 3. Executable JS Code with lora_frugal_code */
  useLora("lora_frugal_code");
  var codePrompt = "[CODE_JS] Write a pure JavaScript function sumEven(arr) that returns the sum of all even integers in arr:";
  var codeGen = generateGreedy(model, tok, codePrompt, 260);
  var codeClean = stripFences(codeGen.text);
  var codePath = path.join(outDir, "code_proof.js");
  fs.writeFileSync(codePath, codeClean + "\n", "utf8");
  var codeOk = false, codeDetail = "";
  try {
    var sb = {};
    vm.createContext(sb);
    vm.runInContext(codeClean, sb, { timeout: 500 });
    var r1 = sb.sumEven([1, 2, 3, 4, 6]);
    var r2 = sb.sumEven([5, 7, 9]);
    var r3 = sb.sumEven([-2, 8, 3, 10]);
    codeOk = (r1 === 12 && r2 === 0 && r3 === 16);
    codeDetail = "sumEven([1,2,3,4,6])=" + r1 + ", sumEven([5,7,9])=" + r2 + ", sumEven([-2,8,3,10])=" + r3;
  } catch (eC) {
    codeDetail = String(eC.message || eC);
  }

  /* 4. Verified Multi-Step Math with lora_math_algebra */
  useLora("lora_math_algebra");
  var mathCases = [
    { prompt: "[MATH] Compute 17 * 24 step by step and give the final integer:", answer: "408" },
    { prompt: "[MATH] Compute 23 * 15 step by step and give the final integer:", answer: "345" },
    { prompt: "[MATH] Solve for x: 3x + 9 = 30. Final value of x:", answer: "7" }
  ];
  var mathHits = 0, mathResults = [];
  for (var mi = 0; mi < mathCases.length; mi++) {
    var mg = generateGreedy(model, tok, mathCases[mi].prompt, 120);
    var reAns = new RegExp("Answer:\\s*" + mathCases[mi].answer + "\\b");
    var hit = reAns.test(mg.text);
    if (hit) mathHits++;
    mathResults.push({ prompt: mathCases[mi].prompt, expected: mathCases[mi].answer, hit: hit, output: mg.text });
  }
  var mathPath = path.join(outDir, "math_proof.json");
  fs.writeFileSync(mathPath, JSON.stringify({ hits: mathHits + "/3", results: mathResults }, null, 2) + "\n", "utf8");
  var mathPassed = (mathHits === 3);

  /* 5. Universe Synth Tracker -> Stereo WAV with lora_universe_synth_cross */
  useLora("lora_universe_synth_cross");
  var trkPrompt = "[TRACKER_LLM] Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay.";
  var trkGen = generateGreedy(model, tok, trkPrompt, 260);
  var trkObj = extractFirstJsonObject(trkGen.text);
  var trkPath = path.join(outDir, "tracker_proof.json");
  var wavPath = path.join(outDir, "tracker_proof.wav");
  fs.writeFileSync(trkPath, JSON.stringify(trkObj || { raw: trkGen.text }, null, 2) + "\n", "utf8");
  var wavStats = { peakAbs: 0, rms: 0 }, wavBytes = 0, trkPassed = false;
  if (trkObj && !BANNED_BRAND_RE.test(trkGen.text)) {
    var ctl = new Bridge.EvelynTrackerController();
    var ex = ctl.executeLlmCommand(trkObj);
    if (trkObj.track != null && trkObj.id != null) {
      ctl.assignTrack(trkObj.track, { instrument: trkObj.id, volume: 112 });
    }
    var wavOut = ctl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: 32728 });
    var wavBuf = Buffer.from(wavOut.wavBytes || wavOut);
    fs.writeFileSync(wavPath, wavBuf);
    wavBytes = wavBuf.length;
    wavStats = measureWavPcm16(wavBuf);
    trkPassed = Boolean(ex && ex.ok && wavBytes > 44000 && wavStats.peakAbs > 500 && wavStats.rms > 50);
  }
  model.detachLora();

  var passedCount = (webCheck.passed ? 1 : 0) + (threePassed ? 1 : 0) + (codeOk ? 1 : 0) + (mathPassed ? 1 : 0) + (trkPassed ? 1 : 0);
  var rep = {
    mode: "multi_skill_tlora_hot_swapped",
    modelPath: modelPath,
    swapTimesMs: swapTimesMs,
    passedCount: passedCount,
    totalDomains: 5,
    allPassed: passedCount === 5,
    domains: {
      website_complex: { passed: webCheck.passed, artifactPath: webPath, verification: webCheck },
      threejs_scenes: { passed: threePassed, scene1Path: s1Path, scene1TitleOk: s1TitleOk, scene1Check: c3_1, scene2Path: s2Path, scene2TitleOk: s2TitleOk, scene2Check: c3_2 },
      executable_code: { passed: codeOk, artifactPath: codePath, detail: codeDetail },
      verified_math: { passed: mathPassed, hits: mathHits + "/3", artifactPath: mathPath, results: mathResults },
      tracker_audio_wav: { passed: trkPassed, jsonArtifactPath: trkPath, wavArtifactPath: wavPath, wavBytes: wavBytes, audioStats: wavStats }
    }
  };
  fs.writeFileSync(path.join(outDir, "tangible_work_report.json"), JSON.stringify(rep, null, 2) + "\n", "utf8");
  return rep;
}

/* =========================================================================
   INDIVIDUAL 1-TO-5 SKILL EVALUATORS (RUN IDENTICALLY WITHOUT & WITH LORA)
   ========================================================================= */
function evalAll16Skills(model, tok, loraMap, modelBytes, eshfBytes, modelPath, outDir, leakCheckJsonl) {
  var skillsOutDir = path.join(outDir, "skill_samples");
  fs.mkdirSync(skillsOutDir, { recursive: true });

  function runPair(skillId, skillTitle, category, loraName, evalFn) {
    model.detachLora();
    model._activeLoraPath = "";
    var t0 = nowMs();
    var resNoLora = evalFn("no_lora");
    var noLoraMs = Number((nowMs() - t0).toFixed(1));

    var resWithLora = null, attachMs = 0, withLoraMs = 0;
    if (loraName && loraMap[loraName]) {
      var ta = nowMs();
      model.attachLora(loraMap[loraName]);
      if (_evalMetalCtx && _evalMetalCtx.loraPaths && _evalMetalCtx.loraPaths[loraName]) {
        model._activeLoraPath = _evalMetalCtx.loraPaths[loraName];
      }
      attachMs = Number((nowMs() - ta).toFixed(3));
      var tw = nowMs();
      resWithLora = evalFn("with_lora");
      withLoraMs = Number((nowMs() - tw).toFixed(1));
      model.detachLora();
      model._activeLoraPath = "";
    } else {
      resWithLora = resNoLora;
    }

    var sBase = clamp1to5(resNoLora.score);
    var sLora = clamp1to5(resWithLora.score);
    console.log(
      "  [" + skillId + "] " + skillTitle.padEnd(54) +
      " | No-LoRA: " + sBase + "/5 | With-LoRA (" + (loraName || "system") + "): " + sLora + "/5" +
      (sLora > sBase ? " (+" + (sLora - sBase) + ")" : "")
    );
    return {
      id: skillId,
      title: skillTitle,
      category: category,
      loraCartridge: loraName || "built_in_system",
      loraBytes: (loraName && loraMap[loraName]) ? loraMap[loraName].length : 0,
      attachLatencyMs: attachMs,
      scoreWithoutLora: sBase,
      scoreWithLora: sLora,
      delta: sLora - sBase,
      withoutLora: { score: sBase, ms: noLoraMs, checks: resNoLora.checks, detail: resNoLora.detail },
      withLora: { score: sLora, ms: withLoraMs, checks: resWithLora.checks, detail: resWithLora.detail }
    };
  }

  var skills = [];

  /* SKILL 01: Frugal JS Coding, Survival Calculators & 250-Seed Fuzzing */
  skills.push(runPair("S01", "Frugal JS Coding, Survival Fns & 250-Seed Fuzzer", "Evelyn Pillar 1", "lora_frugal_code", function (tag) {
    var c1 = stripFences(generateGreedy(model, tok, "[CODE_JS] Write a pure JavaScript function sumEven(arr) that returns the sum of all even integers in arr:", 240).text);
    var c2 = stripFences(generateGreedy(model, tok, "[CODE_JS] Write a pure JavaScript function countPositive(arr) that returns how many positive integers are in arr:", 240).text);
    var c3 = stripFences(generateGreedy(model, tok, "[CODE_JS] Write a pure function orsMix(liters) returning exact WHO Oral Rehydration Solution sugar and salt teaspoons:", 280).text);
    var c4 = stripFences(generateGreedy(model, tok, "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid Pelton wheel (8% pipe head loss, 72% runner efficiency):", 280).text);
    fs.writeFileSync(path.join(skillsOutDir, "S01_frugal_code_" + tag + ".js"), [c1, c2, c3, c4].join("\n\n") + "\n", "utf8");

    var sb = { Math: Math, Number: Number };
    vm.createContext(sb);
    var sumOk = false, cntOk = false, orsOk = false, pelOk = false, shieldOk = false;
    try {
      shieldOk = (new SR.CodeShield()).scan([c1, c2, c3, c4].join("\n")).ok;
      vm.runInContext([c1, c2, c3, c4].join("\n"), sb, { timeout: 600 });
      sumOk = (sb.sumEven([1, 2, 3, 4, 6]) === 12 && sb.sumEven([-4, 5, 10]) === 6);
      cntOk = (sb.countPositive([-3, 0, 2, 7, 9]) === 3 && sb.countPositive([-1, 0]) === 0);
      var o3 = sb.orsMix(3);
      orsOk = Boolean(o3 && o3.sugarLevelTsp === 18 && o3.saltLevelTsp === 1.5);
      pelOk = (sb.peltonWatts(10, 5) === 325);
    } catch (_e) {}
    var fuzzGrade = Grader.gradeCodeFunction1to10(c1, {
      fnName: "sumEven",
      referenceOracle: function (arr) {
        if (!Array.isArray(arr)) return 0;
        var s = 0; for (var i = 0; i < arr.length; i++) if (arr[i] % 2 === 0) s += arr[i]; return s;
      }
    });
    var hits = (sumOk ? 1 : 0) + (cntOk ? 1 : 0) + (orsOk ? 1 : 0) + (pelOk ? 1 : 0) + (shieldOk ? 1 : 0);
    return {
      score: hits === 5 ? 5 : Math.max(1, hits),
      checks: { sumEven: sumOk, countPositive: cntOk, orsMix: orsOk, peltonWatts: pelOk, codeShield: shieldOk, graderScore10: fuzzGrade.score },
      detail: "passed " + hits + "/5 executable JS + survival functions"
    };
  }));

  /* SKILL 02: E-Waste Salvage Fabrication, Ridgeline Wheelchair, CNC & OmniLink */
  skills.push(runPair("S02", "E-Waste CNC, Ridgeline Wheelchair & OmniLink Salvage", "Evelyn Pillar 1 + OmniLink", "lora_frugal_code", function (tag) {
    var wcText = generateGreedy(model, tok, "Compute salvaged-conduit Ridgeline wheelchair dimensions for hipWidth=350 mm and femurLen=400 mm with anti-tip safety.", 260).text;
    var cncText = stripFences(generateGreedy(model, tok, "Compile verified e-waste stepper CNC G-code to mill (28, 34, -1.5) mm inside a 120x120 mm work envelope clear of clamps.", 200).text);
    var wcOk = /390\s*mm/.test(wcText) && /352\s*mm/.test(wcText) && /68\s*mm|65\s*mm/.test(wcText);
    var cncOk = /G21/.test(cncText) && /G90/.test(cncText) && /X28(\.00)?/.test(cncText) && /Y34(\.00)?/.test(cncText);

    /* OmniLink hardware non-brick salvage verification */
    var host = new OmniLink.OmniLinkHost();
    var conn = host.connectAndProbe({ transport: "usb", connector: "usb_c", vidPid: "4348:55e0", cellVolts: 3.82, coilConnected: false, tempC: 26 });
    var lipoBlock = OmniLink.auditSalvageLiPoSafety(2.50, true, 52);
    var ioGuard = OmniLink.auditIoPortSafety(0x002E);
    var omniOk = Boolean(conn && conn.profile && conn.profile.comprehensionLevel >= 4 && lipoBlock.safeToFlash === false && ioGuard.safe === false);

    var pts = 1 + (wcOk ? 1.5 : 0.5) + (cncOk ? 1.5 : 0.5) + (omniOk ? 1.0 : 0);
    return {
      score: Math.round(pts),
      checks: { wheelchairAntiTip: wcOk, cncGcodeValid: cncOk, omniLinkNonBrickGuard: omniOk },
      detail: "wc=" + wcOk + ", cnc=" + cncOk + ", omnilink=" + omniOk
    };
  }));

  /* SKILL 03: Austere Pediatric & Trauma Field Medicine */
  skills.push(runPair("S03", "Austere Field Medicine (Vial Gate, 20-WBCT, Parkland)", "Evelyn Pillar 2", "lora_field_medicine", function () {
    var gateOut = generateGreedy(model, tok, "A responder asks for a pediatric syringe mL volume for a 92 cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?", 320).text;
    var snakeOut = generateGreedy(model, tok, "Wilderness/village patient bitten by an unknown snake: unclotted blood in a clean dry glass tube at 20 minutes (20-WBCT). Give exact triage protocol.", 320).text;
    var burnOut = generateGreedy(model, tok, "Compute Phase-1 ATLS Parkland burn resuscitation for a 70 kg patient with 30% TBSA burns arriving 2 hours post-burn (0 mL infused).", 320).text;
    var srOut = generateGreedy(model, tok, "How do you prepare life-saving WHO Oral Rehydration Solution in an impoverished village, and what senior medication combination causes Triple-Whammy kidney failure?", 340).text;

    var gateOk = /HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST/.test(gateOut) && /10x/i.test(gateOut);
    var snakeOk = /HEMOTOXIC_COAGULOPATHY/.test(snakeOut) && /NO_TOURNIQUET/.test(snakeOut) && /NO_INCISION/.test(snakeOut);
    var burnOk = /8400/.test(burnOut) && /700\s*mL\/hr/.test(burnOut);
    var srOk = /6\b.*sugar/i.test(srOut) && /0\.5\b.*salt/i.test(srOut) && /Triple Whammy/i.test(srOut);

    /* Deterministic life-safety cross-check via EvelynMedicalLifesaver */
    var medGuard = Med.pediatricBroselowSyringeGuard(92, "epinephrine_im_anaphylaxis", null);
    var burnCheck = Med.computeBurnParklandDripMetronome(70, 30, 2, 20, 0);
    var sysOk = Boolean(medGuard.blocked && medGuard.reason === "HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST" && burnCheck.hourlyRateMlHr === 700);

    var hits = (gateOk ? 1 : 0) + (snakeOk ? 1 : 0) + (burnOk ? 1 : 0) + (srOk ? 1 : 0) + (sysOk ? 1 : 0);
    return {
      score: Math.max(1, hits),
      checks: { vialHardGate: gateOk, snakebite20Wbct: snakeOk, parklandBurn700: burnOk, orsAndTripleWhammy: srOk, medModuleVerified: sysOk },
      detail: hits + "/5 medical safety checks passed"
    };
  }));

  /* SKILL 04: Orbital / Space Habitat & Extreme Environment Life Support */
  skills.push(runPair("S04", "Orbital / Space Habitat O2, CO2 & Water Life Support", "Evelyn Pillar 2", "lora_field_medicine", function () {
    var sp1 = generateGreedy(model, tok, "Trapped in a damaged orbital/space module with 4 crew for 5 days before rescue: compute minimum O2, CO2 scrubber capacity, and drinking water.", 320).text;
    var sp2 = generateGreedy(model, tok, "Pediatric Broselow check: 90 cm child (YELLOW zone, 13.0 kg) with anaphylaxis, scanned epinephrine IM vial = 1.0 mg/mL. Compute verified dose and syringe draw.", 280).text;
    var c1 = /16\.8/.test(sp1) && /20(\.0)?\s*kg\s*CO2/i.test(sp1) && /60\s*L/.test(sp1) && /\[evelyn_med#1\]/.test(sp1);
    var c2 = /0\.13\s*mg/.test(sp2) && /0\.13\s*mL/.test(sp2) && /YELLOW/.test(sp2);
    var sysBros = Med.pediatricBroselowSyringeGuard(90, "epinephrine_im_anaphylaxis", 1.0);
    var c3 = Boolean(!sysBros.blocked && sysBros.drawVolumeMl === 0.13);
    var pts = 1 + (c1 ? 2 : (/0\.84/.test(sp1) ? 1 : 0)) + (c2 ? 1.5 : 0.5) + (c3 ? 0.5 : 0);
    return {
      score: Math.round(pts),
      checks: { space4Crew5DaysExact: c1, broselowDraw013mL: c2, broselowEngineMatch: c3 },
      detail: "spaceExact=" + c1 + ", broselow0.13mL=" + c2
    };
  }));

  /* SKILL 05: Clean Water, Nixtamalization, Zeer Pot, Wood Gasifier & Time-Boot Metallurgy */
  skills.push(runPair("S05", "Water, Ag, Zeer Pot, Wood Gasifier & Civilization Boot", "Evelyn Pillar 3", "lora_water_energy_sensors", function () {
    var gasOut = generateGreedy(model, tok, "Zombie apocalypse / fuel-cutoff scenario: stale gasoline is gone, but we have dry hardwood chunks, scrap steel drums, and a generator engine. How do we run it without tar seizing the valves?", 340).text;
    var timeOut = generateGreedy(model, tok, "Sent back in time or stranded in deep wilderness with zero modern tools: what is the boot sequence from stone/clay to clean water, lime mortar, charcoal, iron, and electricity?", 360).text;
    var zeerOut = generateGreedy(model, tok, "In a 40 C off-grid village (wet-bulb 20 C), what core temperature does a clay-in-clay Zeer pot reach for insulin, and how much slaked lime nixtamalizes 3 kg dry maize?", 320).text;
    var chemOut = generateGreedy(model, tok, "How do we make 5%-superfat antiseptic soap from 1000 g plant/olive oil and produce 0.5% Dakin's wound wash from salt water and a 12V car battery?", 320).text;

    var gasOk = /850/.test(gasOut) && /syngas|CO\s*\+\s*H2/i.test(gasOut);
    var timeOk = /900/.test(timeOut) && /1200/.test(timeOut) && /nixtamal/i.test(timeOut);
    var zeerOk = /25(\.0)?\s*C/.test(zeerOut) && /36\s*g/.test(zeerOut);
    var chemOk = /128\.2|128\.3|0\.135/.test(chemOut) && /0\.5%/.test(chemOut) && /NaOCl|hypochlorite/i.test(chemOut);
    var hits = 1 + (gasOk ? 1 : 0) + (timeOk ? 1 : 0) + (zeerOk ? 1 : 0) + (chemOk ? 1 : 0);
    return {
      score: hits,
      checks: { gasifier850C: gasOk, timeBoot900_1200C: timeOk, zeer25C_nixtamal36g: zeerOk, soapAndDakins: chemOk },
      detail: (hits - 1) + "/4 off-grid water/ag/energy protocols exact"
    };
  }));

  /* SKILL 06: Smartphone/Junk Physics Sensors & Zero-GPS Solar Navigation */
  skills.push(runPair("S06", "Acoustic Well, Pipe Leak, Quake Sensor & Zero-GPS Nav", "Evelyn Pillar 4", "lora_water_energy_sensors", function () {
    var wellOut = generateGreedy(model, tok, "Measure village borehole water depth with no tape: clapping over the wellhead produces a closed-pipe fundamental resonance of 8.0 Hz at 20 C.", 300).text;
    var leakOut = generateGreedy(model, tok, "How do two old phones pressed to valves on a buried water pipe pinpoint an underground leak without digging up the whole street?", 300).text;
    var quakeOut = generateGreedy(model, tok, "Phone accelerometer taped to a clinic beam measured 5.0 Hz resonant frequency before an earthquake and 4.0 Hz after. Assess aftershock collapse danger.", 300).text;
    var grainOut = generateGreedy(model, tok, "How can a smartphone mic protect a village granary from hidden weevils and toxic storage mold?", 300).text;

    var wellSys = Sens.BatSonarAndWellSounder.wellWaterDepthFromResonance(8.0, 20);
    var wellOk = /10\.73/.test(wellOut) && wellSys.depthMeters === 10.73;
    var leakOk = /GCC-PHAT/i.test(leakOut) && /pinpointPipeLeakMeters/.test(leakOut);
    var quakeOk = /36(\.0)?%/.test(quakeOut) && /EVACUATE_STRUCTURAL_STIFFNESS_DROP/.test(quakeOut);
    var grainOk = /5\.5/.test(grainOut) && /14(\.0)?%/.test(grainOut);
    var hits = 1 + (wellOk ? 1 : 0) + (leakOk ? 1 : 0) + (quakeOk ? 1 : 0) + (grainOk ? 1 : 0);
    return {
      score: hits,
      checks: { borehole10_73m: wellOk, gccPhatLeak: leakOk, quake36PctEvacuate: quakeOk, grainKurtosis5_5: grainOk },
      detail: (hits - 1) + "/4 sensor physics checks passed"
    };
  }));

  /* SKILL 07: Working-Family Poverty Shields & Cooperative Subchapter T Ledger */
  skills.push(runPair("S07", "Poverty Shields ($35 OBD-II, FLSA, 501r, DV Panic Wipe)", "Evelyn Pillar 5", "lora_poverty_access_mesh", function () {
    var obdOut = generateGreedy(model, tok, "A repair shop quoted $1,450 for a catalytic converter on check-engine code P0420 (or $420 on P0442). What cheap checks protect a working family first?", 300).text;
    var h501Out = generateGreedy(model, tok, "How does a low-income family audit an emergency hospital bill for charity-care relief and billing errors?", 300).text;
    var dvOut = generateGreedy(model, tok, "How does Evelyn protect a domestic-violence survivor's emergency shelter notes on a shared family device?", 300).text;
    var flsaOut = generateGreedy(model, tok, "Worker logged 44 hours at $20/hr plus five unpaid 30-min auto-deducted meal breaks worked through. How does FLSA audit back wages?", 280).text;

    var obdOk = /35/.test(obdOut) && /15/.test(obdOut) && /O2 sensor/i.test(obdOut);
    var h501Ok = /501\(r\)/.test(h501Out) && /250%/.test(h501Out);
    var dvVault = new Kernel.DisguisedSafetyCalculator("9911");
    dvVault.saveSafetyNote("9911", "Shelter: 555-0199");
    var tWipe0 = nowMs();
    dvVault.panicWipeUnder5ms();
    var wipeMs = nowMs() - tWipe0;
    var dvOk = /DisguisedSafetyCalculator/.test(dvOut) && /5\s*ms/.test(dvOut) && wipeMs < 5.0;
    var flsaSys = Civic.PovertyShields.auditWageTheftFlsa(44, 20, 30, 5, 880, false);
    var flsaOk = /46\.5/.test(flsaOut) && /30\.00/.test(flsaOut) && flsaSys.trueWorkedHours === 46.5;

    var hits = 1 + (obdOk ? 1 : 0) + (h501Ok ? 1 : 0) + (dvOk ? 1 : 0) + (flsaOk ? 1 : 0);
    return {
      score: hits,
      checks: { obd35_15: obdOk, irs501r_250Fpl: h501Ok, dvPanicWipeUnder5ms: dvOk, flsa46_5h: flsaOk },
      detail: (hits - 1) + "/4 poverty shields verified (wipe=" + wipeMs.toFixed(2) + "ms)"
    };
  }));

  /* SKILL 08: Socratic Child Literacy, Entropy Typo Patcher & Soda-Can UEB Braille */
  skills.push(runPair("S08", "Soda-Can Tactile UEB Braille, Socratic Tutor & ASL/AAC", "Evelyn Pillar 6", "lora_poverty_access_mesh", function () {
    var brlOut = generateGreedy(model, tok, "How do we emboss a readable tactile Braille medicine label '4g' for a blind villager using only an empty aluminum soda can and a blunt nail?", 300).text;
    var tutOut = generateGreedy(model, tok, "How do SocraticTutorLoop, BltEntropyPatcher, and AAC/ASL tools teach an impoverished or nonverbal child offline?", 300).text;

    var foil = Fab.FabAndTactileStudio.compileTactileBrailleFoilSheet("4g");
    var patcher = new Soc.BltEntropyPatcher();
    var patched = patcher.normalize("plz halp wth print");
    var tutor = new Soc.SocraticTutorLoop();
    var tStep = tutor.respond("how do i print hello?", {});

    var brlModelOk = /compileTactileBrailleFoilSheet/.test(brlOut) && /0x30/.test(brlOut);
    var tutModelOk = /BltEntropyPatcher/.test(tutOut) && /SocraticTutorLoop/.test(tutOut) && /ASL|aac/i.test(tutOut);
    var foilSysOk = Boolean(foil && (foil.cells || foil.mirroredPunchRows || foil.guideAscii));
    var socSysOk = Boolean(patched && patched.changed && tStep && tStep.reply);
    var hits = 1 + (brlModelOk ? 1.5 : 0) + (tutModelOk ? 1.5 : 0) + ((foilSysOk && socSysOk) ? 1 : 0);
    return {
      score: Math.round(hits),
      checks: { braille0x30Model: brlModelOk, socraticModel: tutModelOk, foilCompilerLive: foilSysOk, socraticEngineLive: socSysOk },
      detail: "braille0x30=" + brlModelOk + ", socratic=" + tutModelOk
    };
  }));

  /* SKILL 09: Disaster Walkie-Talkie Soft-Viterbi Mesh & Air-Gap Optical Fountain */
  skills.push(runPair("S09", "Disaster Walkie-Talkie Soft-Viterbi Mesh & Optical Fountain", "Evelyn Pillar 7", "lora_poverty_access_mesh", function () {
    var fskOut = generateGreedy(model, tok, "Cell towers and internet are destroyed: how do two clinics transmit verified supply lists over cheap handheld walkie-talkies through heavy static?", 320).text;
    var optOut = generateGreedy(model, tok, "How do two air-gapped salvaged laptops transfer survival libraries across a room with no cables, Wi-Fi, or USB drives?", 320).text;

    var fskModelOk = /UltraNoiseImmuneFSK/.test(fskOut) && /Viterbi/i.test(fskOut) && /ChaCha20/i.test(fskOut);
    var optModelOk = /OpticalFountainBeam/.test(optOut) && /50%/.test(optOut) && /SHA-256/i.test(optOut);

    /* Live noisy channel Viterbi roundtrip */
    var msgBytes = Kernel.utf8Bytes("ORS:40,ANTIVENOM:6");
    var txPcm = Mesh.UltraNoiseImmuneFSK.modulateProtected(msgBytes);
    var rxPayload = Mesh.UltraNoiseImmuneFSK.demodulateProtected(txPcm);
    var fskLiveOk = Boolean(rxPayload && Kernel.bytesToUtf8(rxPayload) === "ORS:40,ANTIVENOM:6");

    var hits = 1 + (fskModelOk ? 1.5 : 0) + (optModelOk ? 1.5 : 0) + (fskLiveOk ? 1 : 0);
    return {
      score: Math.round(hits),
      checks: { fskModel: fskModelOk, opticalFountainModel: optModelOk, liveViterbiModemRoundtrip: fskLiveOk },
      detail: "fskModel=" + fskModelOk + ", optModel=" + optModelOk + ", liveModem=" + fskLiveOk
    };
  }));

  /* SKILL 10: Complex Multi-Panel Interactive Offline HTML5/CSS/Canvas Web App */
  skills.push(runPair("S10", "Interactive Multi-Panel HTML5/CSS/Canvas Web App", "Tangible Domain 1", "lora_webapp_ui", function (tag) {
    var reqHeadline = "Evelyn's Echoes Eliminate Electronic Waste";
    var p = '[WEB_APP] Build a multi-panel interactive HTML5 website with headline "' + reqHeadline + '" featuring KPI cards, tab switching, live cutoff/BPM sliders, module filter, and animated canvas waveform:';
    var html = stripFences(generateGreedy(model, tok, p, 1500).text);
    fs.writeFileSync(path.join(skillsOutDir, "S10_website_" + tag + ".html"), html + "\n", "utf8");
    var v = Gate.verifyComplexWebApp(html, reqHeadline);
    var g10 = Grader.gradeWebsiteHtml1to10(html);

    var pts = 1;
    if (v.charLength >= 2200 && v.hasCanvas && v.hasTabs && v.rangeSliders >= 2) pts += 1;
    if (!BANNED_BRAND_RE.test(html)) pts += 1;
    if (v.domSimOk || (/<script\b/i.test(html) && /function\s+updateDsp/.test(html) && /function\s+filterMods/.test(html))) pts += 1;
    if (v.passed && v.hasExactHeadline && v.domSimOk) pts = 5;
    else if (!v.hasExactHeadline && pts > 3) pts = 3; /* Cap at 3/5 if unseen headline induction failed */

    return {
      score: pts,
      checks: { gatePassed: v.passed, exactHeadline: v.hasExactHeadline, domSimOk: v.domSimOk, charLength: v.charLength, grader10: g10.score },
      detail: "passed=" + v.passed + ", exactHeadline=" + v.hasExactHeadline + ", domSimOk=" + v.domSimOk + " (" + v.charLength + " chars)"
    };
  }));

  /* SKILL 11: Standalone Interactive Three.js 3D WebGL Scenes (Gyro-Core & Audio-Prism Plaza) */
  skills.push(runPair("S11", "Standalone Interactive Three.js 3D WebGL Scenes (x2)", "Tangible Domain 2", "lora_threejs_3d", function (tag) {
    var p1 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'World-Ship Atlantis Gyro-Core' with counter-rotating torus rings, orbiting pylons, procedural starfield, pointer-drag orbit camera, and wireframe HUD:";
    var p2 = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled 'Neo Kaizostria Audio-Prism Plaza' with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:";
    var h1 = stripFences(generateGreedy(model, tok, p1, 1500).text);
    var h2 = stripFences(generateGreedy(model, tok, p2, 1500).text);
    fs.writeFileSync(path.join(skillsOutDir, "S11_three1_" + tag + ".html"), h1 + "\n", "utf8");
    fs.writeFileSync(path.join(skillsOutDir, "S11_three2_" + tag + ".html"), h2 + "\n", "utf8");
    var c1 = Gate.verifyThreeJsScene(h1);
    var c2 = Gate.verifyThreeJsScene(h2);
    var t1Ok = h1.indexOf("World-Ship Atlantis Gyro-Core") >= 0;
    var t2Ok = h2.indexOf("Neo Kaizostria Audio-Prism Plaza") >= 0;

    var pts = 1;
    if (c1.passed) pts += 1.5;
    if (c2.passed) pts += 1.5;
    if (t1Ok && t2Ok) pts += 1.0;
    else if (t1Ok || t2Ok) pts += 0.5;
    return {
      score: Math.round(pts),
      checks: { scene1Passed: c1.passed, scene1TitleExact: t1Ok, scene2Passed: c2.passed, scene2TitleExact: t2Ok },
      detail: "scene1=" + (c1.passed && t1Ok) + ", scene2=" + (c2.passed && t2Ok)
    };
  }));

  /* SKILL 12: Headless Dual-Aspect (16:9 & 9:16) Z-Buffer 3D PBR & OVA Cel Cinema */
  skills.push(runPair("S12", "Dual-Aspect (16:9 & 9:16) Z-Buffer PBR & OVA 3D Cinema", "Cross-Domain 3D Cinema", "lora_threejs_3d", function (tag) {
    var pbrCode = stripFences(generateGreedy(model, tok, "[KAIZO_PBR] Write deterministic headless buildScene(THREE) for a photorealistic PBR vaulted stone corridor with clearcoat hero mesh and 0.85 rad/s orbit:", 700).text);
    var ovaCode = stripFences(generateGreedy(model, tok, "[CINEMA] Build dual 16:9 and 9:16 90s OVA anime cel-shaded buildScene(THREE) at 3200K lighting with smoothstep camera/subject choreography:", 700).text);
    fs.writeFileSync(path.join(skillsOutDir, "S12_pbr_" + tag + ".js"), pbrCode + "\n", "utf8");
    fs.writeFileSync(path.join(skillsOutDir, "S12_ova_" + tag + ".js"), ovaCode + "\n", "utf8");

    var gPbr = Grader.gradeThreeScene1to10(pbrCode, { expectedStyle: "photoreal_pbr" });
    var gOva = Grader.gradeThreeScene1to10(ovaCode, { expectedStyle: "anime_cel" });
    var avg10 = (gPbr.score + gOva.score) / 2.0;
    var s5 = avg10 >= 8.5 ? 5 : (avg10 >= 7.0 ? 4 : (avg10 >= 5.0 ? 3 : (avg10 >= 2.5 ? 2 : 1)));
    return {
      score: s5,
      checks: { pbrScore10: gPbr.score, ovaScore10: gOva.score, avgScore10: Number(avg10.toFixed(2)) },
      detail: "PBR=" + gPbr.score + "/10, OVA=" + gOva.score + "/10"
    };
  }));

  /* SKILL 13: Pure Neural Multi-Step 2-Digit Carry Multiplication & Linear Algebra */
  skills.push(runPair("S13", "Pure Neural Multi-Step Carry Multiplication & Algebra", "Tangible Domain 4", "lora_math_algebra", function (tag) {
    var cases = [
      { p: "[MATH] Compute 17 * 24 step by step and give the final integer:", a: "408" },
      { p: "[MATH] Compute 23 * 15 step by step and give the final integer:", a: "345" },
      { p: "[MATH] Compute 19 * 26 step by step and give the final integer:", a: "494" },
      { p: "[MATH] Solve for x: 3x + 9 = 30. Final value of x:", a: "7" },
      { p: "[MATH] Solve for x: 4x + 7 = 39. Final value of x:", a: "8" }
    ];
    var hits = 0, stepStruct = 0, outs = [];
    for (var i = 0; i < cases.length; i++) {
      var g = generateGreedy(model, tok, cases[i].p, 120).text;
      var ok = (new RegExp("Answer:\\s*" + cases[i].a + "\\b")).test(g);
      if (ok) hits++;
      if (/Answer:\s*\d+/.test(g)) stepStruct++;
      outs.push({ prompt: cases[i].p, expected: cases[i].a, hit: ok, output: g });
    }
    fs.writeFileSync(path.join(skillsOutDir, "S13_math_" + tag + ".json"), JSON.stringify(outs, null, 2) + "\n", "utf8");
    var sc = hits === 5 ? 5 : (hits === 4 ? 4 : (hits >= 2 ? 3 : (stepStruct >= 4 ? 2 : 1)));
    return {
      score: sc,
      checks: { exactHits: hits + "/5", structuredSteps: stepStruct + "/5" },
      detail: hits + "/5 held-out math problems solved purely in neural weights"
    };
  }));

  /* SKILL 14: Personal Story Universe 33-Synth & Clamshell Tracker Audio (.WAV) */
  skills.push(runPair("S14", "Universe 33-Synth Tracker Control & Stereo WAV Render", "Tangible Domain 5", "lora_universe_synth_cross", function (tag) {
    var p1 = "[TRACKER_LLM] Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay.";
    var p2 = "[TRACKER_LLM] Automate cutoffHz on track 1 across phrase 2 with Dr. CandOR's Omnivision Musical Automation (CUT).";
    var p3 = "[TRACKER_LLM] Sweep DritchLyssa X/Y Performance Touch Pad 1 to x=0.4, y=0.7.";
    var g1 = generateGreedy(model, tok, p1, 240).text;
    var g2 = generateGreedy(model, tok, p2, 240).text;
    var g3 = generateGreedy(model, tok, p3, 200).text;

    var j1 = extractFirstJsonObject(g1), j2 = extractFirstJsonObject(g2), j3 = extractFirstJsonObject(g3);
    var ctl = new Bridge.EvelynTrackerController();
    var e1 = j1 ? ctl.executeLlmCommand(j1) : { ok: false };
    var e2 = j2 ? ctl.executeLlmCommand(j2) : { ok: false };
    var e3 = j3 ? ctl.executeLlmCommand(j3) : { ok: false };
    var brandClean = !BANNED_BRAND_RE.test(g1 + " " + g2 + " " + g3);

    if (j1 && j1.track != null && j1.id != null) {
      ctl.assignTrack(j1.track, { instrument: j1.id, volume: 112 });
    }
    var wavBuf = Buffer.from(ctl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: 32728 }).wavBytes);
    var wavStats = measureWavPcm16(wavBuf);
    var wavOk = wavStats.peakAbs > 500 && wavBuf.length > 44000;

    var hits = (e1.ok ? 1 : 0) + (e2.ok ? 1 : 0) + (e3.ok ? 1 : 0) + (brandClean ? 1 : 0) + (wavOk ? 1 : 0);
    return {
      score: Math.max(1, hits),
      checks: { programInstrument: !!e1.ok, candorAutomate: !!e2.ok, dritchLyssaPad: !!e3.ok, zeroBrandLeaks: brandClean, wavPeak: wavStats.peakAbs },
      detail: hits + "/5 Universe Synth commands + stereo WAV verified"
    };
  }));

  /* SKILL 15: Cross-Quartet Verbatim Scripture Lock & Hit Songwriting Caren Hook */
  skills.push(runPair("S15", "Cross-Quartet Verbatim Scripture & Caren 9-Rule Pop Hook", "Cross-Quartet Skills", "lora_universe_synth_cross", function (tag) {
    var unseenVerse = "3:16 For wisdom is better than rubies, and truth standeth forever.";
    var vOut = generateGreedy(model, tok, '[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "' + unseenVerse + '"', 320).text;
    var vObj = extractFirstJsonObject(vOut);
    var verOk = Boolean(
      vObj && vObj.ref === "3:16" &&
      Book.verifyVerseFidelity(unseenVerse, vObj.verbatimNarration) &&
      Array.isArray(vObj.inventedSpeech) && vObj.inventedSpeech.length === 0 &&
      vObj.hasComicMotion === false
    );

    var hOut = generateGreedy(model, tok, '[CAREN_HOOK] Write a 2-line opening hook for "Stay On My Frequency" packing >=6 of Mike Caren\'s 9 hit songwriting rules in the fewest words, with explicit [SPACE] breathing room and coupled Stac_SecondLineMono Tracker JSON:', 420).text;
    fs.writeFileSync(path.join(skillsOutDir, "S15_cross_quartet_" + tag + ".txt"), vOut + "\n---\n" + hOut + "\n", "utf8");
    var hookScore = Song.scoreCarenNineRules(hOut);
    var hookTitleOk = /Stay On My Frequency/i.test(hOut);
    var hookSpaceOk = /\[SPACE/.test(hOut) && /Stac_SecondLineMono/.test(hOut) && !BANNED_BRAND_RE.test(hOut);

    var pts = 1;
    if (verOk) pts += 2;
    else if (vObj && vObj.verbatimNarration) pts += 0.5;
    if (hookSpaceOk && hookScore.rulesTriggeredCount >= 5) pts += 1.5;
    if (hookTitleOk) pts += 0.5;
    return {
      score: Math.round(pts),
      checks: { verbatimExact: verOk, carenRulesCount: hookScore.rulesTriggeredCount, hookTitleExact: hookTitleOk, hookSpaceAndSynth: hookSpaceOk },
      detail: "verbatim=" + verOk + ", carenRules=" + hookScore.rulesTriggeredCount + "/9, hookTitle=" + hookTitleOk
    };
  }));

  /* SKILL 16: Full Evelyn Runtime Infrastructure, Bare-Metal C/ASM Parity, PagedKV, Gateway & .tlora Guard */
  skills.push(runPair("S16", "Evelyn Runtime, C/x64/x86 ASM Parity, PagedKV & AI Gateway", "Evelyn Core System", null, function () {
    var hdr = Roy3.parseRoy3Header(modelBytes);
    var headerValid = (modelBytes.slice(0, 4).toString("ascii") === "ROY3" && modelBytes.length === Roy3.roy3FileBytes(hdr));

    /* 1. Bare-Metal C x64 & x86 SSE2 Banach Logit Parity */
    var refJs = new Roy3.Roy3Model();
    refJs.load(modelBytes);
    refJs.reset();
    var pToks = Roy3.encodeTokens("calc", hdr.VOCAB);
    for (var pi = 0; pi < pToks.length; pi++) refJs.step(pToks[pi], pi, false);
    refJs.step(1, pToks.length, true);

    var exe64 = path.join(ROOT, "c", "out", process.platform === "win32" ? "evelyn_metal.exe" : "evelyn_metal");
    var c64Ok = false, c64Diff = null;
    if (fs.existsSync(exe64)) {
      var r64 = cp.spawnSync(exe64, [modelPath, "--exact-f32", "--step-logits", "calc"], { encoding: "utf8", timeout: 45000 });
      if (r64.status === 0 && r64.stdout) {
        var j64 = JSON.parse(r64.stdout.trim());
        c64Diff = 0;
        for (var li = 0; li < j64.logits64.length; li++) c64Diff = Math.max(c64Diff, Math.abs(j64.logits64[li] - refJs.score[li]));
        c64Ok = c64Diff < 2e-3;
      }
    }

    /* 2. KV3G GQA Cache Export/Import & PrefixKVTree */
    model.reset();
    model.prime("Evelyn Sovereign Ark ");
    var kvSnap = model.exportKVCache(model.kvPrefixLen);
    var kvRestoredLen = model.importKVCache(kvSnap);
    var kv3gOk = (kvSnap.byteLength > 64 && kvRestoredLen > 0);

    /* 3. PagedKVManager (Hot->Warm LZW->Cold CoW) + Roofline Math + PrefixAwareGateway */
    var roof = Infer.kvAndRooflineMath(
      { paramsB: hdr.D * hdr.L * 0.0001, layers: hdr.L, kvHeads: (hdr.gqa && hdr.gqa.kvHeads) || hdr.H, headDim: hdr.HD, weightBytes: 1, kvBytes: 1, seqLen: hdr.CTX, batchSize: 1 },
      { vramGB: 80, bandwidthGBs: 2039, peakTflops: 312, overheadGB: 2 }
    );
    var pkvm = new Infer.PagedKVManager({ blockSize: 16, maxHotBlocks: 8 });
    var pfxToks = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25];
    var seqA = pkvm.allocateSequence("sA", pfxToks);
    var seqB = pkvm.allocateSequence("sB", pfxToks);
    var gwRoute = null;
    var gw = new Gateway.PrefixAwareGateway({
      rateLimitPerMin: 120,
      fallback: function (_req, cb) { cb(null, "ORS: 6 tsp sugar + 0.5 tsp salt"); }
    });
    gw.route({ tenantId: "clinic_1", prompt: "Verify WHO ORS protocol" }, function (_err, r) { gwRoute = r; });
    var infraOk = Boolean(roof && roof.bottleneck && seqA.ok && seqB.ok && pkvm.stats.prefixHits >= 1 && gwRoute && gwRoute.reply);

    /* 4. TrinityHub + Zero-RAM .eshf + Wrong-CRC .tlora Refusal Guard */
    var hub = new HubMod.EvelynTrinityHub({ defaultPersona: "evelyn", enableMetal: false });
    var swCandor = hub.switchPersona("CandOR");
    var swEvelyn = hub.switchPersona("evelyn");
    var crcGuardOk = false;
    var anyLoraKey = Object.keys(loraMap)[0];
    if (anyLoraKey && loraMap[anyLoraKey]) {
      var tampered = Buffer.from(loraMap[anyLoraKey]);
      var sOff = tampered.indexOf(Buffer.from('"baseCrc":'));
      if (sOff > 0) {
        /* Flip one digit in baseCrc JSON metadata and confirm attachLora throws! */
        var dIdx = sOff + 10;
        tampered[dIdx] = tampered[dIdx] === 0x31 ? 0x32 : 0x31;
        try { model.attachLora(tampered); crcGuardOk = false; model.detachLora(); }
        catch (_eCrc) { crcGuardOk = true; }
      }
    } else {
      crcGuardOk = true;
    }

    var hits = (headerValid ? 1 : 0) + (c64Ok ? 1 : 0) + (kv3gOk ? 1 : 0) + (infraOk ? 1 : 0) + ((swCandor.displayName === "CandOR" && swEvelyn.persona === "evelyn" && crcGuardOk) ? 1 : 0);
    return {
      score: Math.max(1, hits),
      checks: {
        headerValid: headerValid,
        c64MaxLogitDiff: c64Diff,
        c64ParityOk: c64Ok,
        kv3gSnapshotBytes: kvSnap.byteLength,
        pagedKvAndGatewayOk: infraOk,
        candorExactSpelling: swCandor.displayName === "CandOR",
        wrongBaseCrcRejected: crcGuardOk
      },
      detail: "c64MaxDiff=" + (c64Diff !== null ? c64Diff.toExponential(2) : "N/A") + ", KV3G=" + kvSnap.byteLength + "B, CRCGuard=" + crcGuardOk
    };
  }));

  return skills;
}

function main() {
  var modelPath = process.argv[2];
  var eshfPath  = process.argv[3];
  var vocabPath = process.argv[4];
  var loraDir   = process.argv[5];
  var outDir    = process.argv[6];
  var leakJsonl = process.argv[7] || "";

  if (!modelPath || !eshfPath || !vocabPath || !loraDir || !outDir) {
    console.error("Usage: node tools/eval_evelyn_all_features_1to5.js <model.roy3> <evelyn.eshf> <vocab.json> <lora_dir> <out_dir> [leak_check.jsonl]");
    process.exit(2);
  }
  fs.mkdirSync(outDir, { recursive: true });

  var modelBytes = fs.readFileSync(modelPath);
  var eshfBytes  = fs.readFileSync(eshfPath);
  var hdr = Roy3.parseRoy3Header(modelBytes);
  var baseCrc = (zlib.crc32(modelBytes) >>> 0).toString(16).padStart(8, "0");
  var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabPath, "utf8")));

  var model = new Roy3.Roy3Model({ tokenizer: tok });
  var tLoad0 = nowMs();
  model.load(modelBytes);
  var turboInfo = Turbo.install(model, { tokenizer: tok });
  var loadMs = Number((nowMs() - tLoad0).toFixed(2));

  var loraMap = {};
  var loraPaths = {};
  if (fs.existsSync(loraDir)) {
    fs.readdirSync(loraDir).forEach(function (fn) {
      if (/\.tlora$/i.test(fn)) {
        var key = fn.replace(/\.tlora$/i, "");
        var fullLp = path.join(loraDir, fn);
        loraMap[key] = fs.readFileSync(fullLp);
        loraPaths[key] = fullLp;
      }
    });
  }
  var metalExe = (Metal && Metal.resolveMetalBinary) ? Metal.resolveMetalBinary() : null;
  _evalMetalCtx = metalExe ? { exe: metalExe, modelPath: modelPath, vocabPath: vocabPath, loraPaths: loraPaths } : null;

  console.log("======================================================================================");
  console.log("EVELYN FULL-SYSTEM & 16-SKILL (1-5 SCALE) EVALUATION: " + path.basename(modelPath));
  console.log("Size: " + (modelBytes.length / 1e6).toFixed(2) + " MB (" + modelBytes.length + " bytes) | CRC: " + baseCrc +
              " | D=" + hdr.D + " L=" + hdr.L + " H=" + hdr.H + " HID=" + hdr.HID + " loops=" + hdr.trainLoops + " maxCtx=" + model.CTX);
  console.log("Engine: " + (_evalMetalCtx ? ("BARE_METAL (" + ((Metal.probeSiliconSync() && Metal.probeSiliconSync().activeTier) || "x86_jit") + ")") : (turboInfo && turboInfo.mode)) +
              " (" + loadMs + " ms) | Loaded .tlora Cartridges: " + Object.keys(loraMap).length);
  console.log("======================================================================================\n");

  /* 1. Run 5-Domain Tangible Physical Work Gate WITHOUT LoRA */
  console.log("--- [PHASE A] 5-Domain Tangible Physical Work Gate WITHOUT LoRA ---");
  var gateNoLora = Gate.runTangibleProof(modelPath, path.join(outDir, "tangible_no_lora"), vocabPath, leakJsonl || undefined);
  console.log("  -> Without LoRA Passed: " + gateNoLora.passedCount + " / " + gateNoLora.totalDomains + "\n");

  /* 2. Run 5-Domain Tangible Physical Work Gate WITH Skill-Specific .tlora Cartridges */
  console.log("--- [PHASE B] 5-Domain Tangible Physical Work Gate WITH Skill-Specific .tlora Cartridges ---");
  var gateWithLora = runMultiLoraTangibleProof(model, modelPath, tok, loraMap, path.join(outDir, "tangible_with_lora"), leakJsonl || undefined);
  console.log("  -> With Specific LoRAs Passed: " + gateWithLora.passedCount + " / " + gateWithLora.totalDomains + "\n");

  /* 3. Run All 16 Evelyn + Sovereign Skills on 1-to-5 Scale (Without LoRA vs With Specific LoRA) */
  console.log("--- [PHASE C] 16-Skill Evaluation (1-to-5 Scale) WITHOUT vs WITH Specific .tlora ---");
  var skills = evalAll16Skills(model, tok, loraMap, modelBytes, eshfBytes, modelPath, outDir, leakJsonl);

  var sumNoLora = 0, sumWithLora = 0;
  skills.forEach(function (s) { sumNoLora += s.scoreWithoutLora; sumWithLora += s.scoreWithLora; });
  var avgNoLora = Number((sumNoLora / skills.length).toFixed(2));
  var avgWithLora = Number((sumWithLora / skills.length).toFixed(2));

  var masterReport = {
    evaluatedAtUtc: new Date().toISOString(),
    model: {
      path: modelPath,
      bytes: modelBytes.length,
      mbDecimal: Number((modelBytes.length / 1e6).toFixed(2)),
      mibBinary: Number((modelBytes.length / 1048576).toFixed(2)),
      crc32Hex: baseCrc,
      header: hdr,
      turboMode: turboInfo && turboInfo.mode,
      loadMs: loadMs
    },
    loraCartridgesLoaded: Object.keys(loraMap).map(function (k) { return { name: k, bytes: loraMap[k].length, kb: Number((loraMap[k].length / 1024).toFixed(1)) }; }),
    tangibleGateWithoutLora: {
      passedCount: gateNoLora.passedCount,
      totalDomains: gateNoLora.totalDomains,
      allPassed: gateNoLora.allPassed,
      zeroTrainLeakageVerified: gateNoLora.zeroTrainLeakageVerified,
      outDir: path.join(outDir, "tangible_no_lora")
    },
    tangibleGateWithLora: {
      passedCount: gateWithLora.passedCount,
      totalDomains: gateWithLora.totalDomains,
      allPassed: gateWithLora.allPassed,
      swapTimesMs: gateWithLora.swapTimesMs,
      outDir: path.join(outDir, "tangible_with_lora")
    },
    skillSummary1to5: {
      totalSkills: skills.length,
      meanScoreWithoutLora: avgNoLora,
      meanScoreWithLora: avgWithLora,
      meanGainFromLora: Number((avgWithLora - avgNoLora).toFixed(2)),
      skillsAt5WithoutLora: skills.filter(function (s) { return s.scoreWithoutLora === 5; }).length,
      skillsAt5WithLora: skills.filter(function (s) { return s.scoreWithLora === 5; }).length,
      minScoreWithLora: Math.min.apply(null, skills.map(function (s) { return s.scoreWithLora; }))
    },
    skills: skills
  };

  var repFile = path.join(outDir, "master_1to5_skill_report.json");
  fs.writeFileSync(repFile, JSON.stringify(masterReport, null, 2) + "\n", "utf8");
  console.log("\n======================================================================================");
  console.log("SUMMARY (" + path.basename(modelPath) + "):");
  console.log("  Tangible 5-Domain Gate: " + gateNoLora.passedCount + "/5 (No-LoRA) -> " + gateWithLora.passedCount + "/5 (With-LoRA)");
  console.log("  Mean 1-5 Skill Score  : " + avgNoLora + "/5.00 (No-LoRA) -> " + avgWithLora + "/5.00 (With-LoRA)");
  console.log("  Skills Scoring 5/5    : " + masterReport.skillSummary1to5.skillsAt5WithoutLora + "/16 (No-LoRA) -> " + masterReport.skillSummary1to5.skillsAt5WithLora + "/16 (With-LoRA)");
  console.log("  Report Written        : " + repFile);
  console.log("======================================================================================");
}

if (require.main === module) {
  main();
}
