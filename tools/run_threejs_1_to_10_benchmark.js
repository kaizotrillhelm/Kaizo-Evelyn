#!/usr/bin/env node
/* tools/run_threejs_1_to_10_benchmark.js — Progressive L1..L10 Three.js Benchmark Runner.
   Evaluates BOTH Full and Matryoshka Micro ROY3 models across 10 escalating Three.js levels
   (Level 1 Basic Lit Cube -> Level 10 Absolute Expert 5-System GLSL + InstancedMesh + Spline + Raycaster Observatory),
   saving all standalone .html scenes to disk and timing every generation via js/evelyn_turbo.js (WASM SIMD128).

   Usage:
     node tools/run_threejs_1_to_10_benchmark.js <full.roy3> <micro.roy3> <out_dir> [vocab.json] [leak_check.jsonl]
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

var LEVELS_1_TO_10 = [
  {
    level: 1,
    tier: "L1 Novice",
    slug: "level_01_lit_cube",
    heldoutKey: "Atlantis Bronze Calibration Cube",
    prompt: "[THREE_L1] Build a Level 1 Three.js scene titled 'Atlantis Bronze Calibration Cube' with a lit rotating BoxGeometry, DirectionalLight, AmbientLight, and window resize support:",
    maxTokens: 1600,
    minChars: 900,
    requiredPatterns: [
      /new\s+THREE\.Scene\s*\(/,
      /new\s+THREE\.PerspectiveCamera\s*\(/,
      /new\s+THREE\.WebGLRenderer\s*\(/,
      /new\s+THREE\.BoxGeometry\s*\(/,
      /new\s+THREE\.DirectionalLight\s*\(/,
      /requestAnimationFrame\s*\(/
    ]
  },
  {
    level: 2,
    tier: "L2 Beginner",
    slug: "level_02_solar_groups",
    heldoutKey: "Charybdis Trinary Clockwork Orrery",
    prompt: "[THREE_L2] Build a Level 2 Three.js scene titled 'Charybdis Trinary Clockwork Orrery' using nested THREE.Group pivots for a central sun, orbiting planet, and sub-orbiting moon:",
    maxTokens: 2000,
    minChars: 1300,
    requiredPatterns: [
      /new\s+THREE\.Group\s*\(/,
      /new\s+THREE\.SphereGeometry\s*\(/,
      /new\s+THREE\.TorusGeometry\s*\(/,
      /\.add\s*\(/,
      /rotation\.y/
    ]
  },
  {
    level: 3,
    tier: "L3 Intermediate I",
    slug: "level_03_orbit_fog",
    heldoutKey: "Shardlamp Foggy Monolith Courtyard",
    prompt: "[THREE_L3] Build a Level 3 Three.js scene titled 'Shardlamp Foggy Monolith Courtyard' with custom pointer-drag spherical orbit camera, wheel zoom, FogExp2, and monolith pillars:",
    maxTokens: 2400,
    minChars: 1800,
    requiredPatterns: [
      /new\s+THREE\.FogExp2\s*\(/,
      /pointerdown/,
      /pointermove/,
      /wheel/,
      /camera\.lookAt\s*\(/
    ]
  },
  {
    level: 4,
    tier: "L4 Intermediate II",
    slug: "level_04_datatexture_pbr",
    heldoutKey: "Pelwick Clearcoat Relic Pedestals",
    prompt: "[THREE_L4] Build a Level 4 Three.js scene titled 'Pelwick Clearcoat Relic Pedestals' with a procedural Uint8Array THREE.DataTexture floor and MeshPhysicalMaterial clearcoat sculptures:",
    maxTokens: 2600,
    minChars: 2000,
    requiredPatterns: [
      /new\s+THREE\.DataTexture\s*\(/,
      /Uint8Array/,
      /RepeatWrapping/,
      /new\s+THREE\.MeshPhysicalMaterial\s*\(/,
      /clearcoat/
    ]
  },
  {
    level: 5,
    tier: "L5 Upper-Intermediate",
    slug: "level_05_vertex_wave",
    heldoutKey: "Elysium Harmonic Terrain Basin",
    prompt: "[THREE_L5] Build a Level 5 Three.js scene titled 'Elysium Harmonic Terrain Basin' with real-time BufferGeometry vertex displacement, computeVertexNormals, and wave HUD sliders:",
    maxTokens: 2800,
    minChars: 2200,
    requiredPatterns: [
      /new\s+THREE\.PlaneGeometry\s*\(/,
      /attributes\.position/,
      /needsUpdate\s*=\s*true/,
      /computeVertexNormals\s*\(\s*\)/,
      /type=["']?range["']?/
    ]
  },
  {
    level: 6,
    tier: "L6 Advanced I",
    slug: "level_06_spline_coaster",
    heldoutKey: "Kaizostria Sky-Rail Conduit Loop",
    prompt: "[THREE_L6] Build a Level 6 Three.js scene titled 'Kaizostria Sky-Rail Conduit Loop' with a closed CatmullRomCurve3, TubeGeometry track, curve-following shuttle pod, and Ride/Orbit camera toggle:",
    maxTokens: 3000,
    minChars: 2400,
    requiredPatterns: [
      /new\s+THREE\.CatmullRomCurve3\s*\(/,
      /new\s+THREE\.TubeGeometry\s*\(/,
      /getPointAt\s*\(/,
      /getTangentAt\s*\(/
    ]
  },
  {
    level: 7,
    tier: "L7 Advanced II",
    slug: "level_07_instanced_swarm",
    heldoutKey: "Yggdrasil 600-Shard Instanced Vortex",
    prompt: "[THREE_L7] Build a Level 7 Three.js scene titled 'Yggdrasil 600-Shard Instanced Vortex' using THREE.InstancedMesh with 600 animated crystal shards updated via setMatrixAt and setColorAt:",
    maxTokens: 3000,
    minChars: 2400,
    requiredPatterns: [
      /new\s+THREE\.InstancedMesh\s*\(/,
      /setMatrixAt\s*\(/,
      /setColorAt\s*\(/,
      /instanceMatrix\.needsUpdate\s*=\s*true/
    ]
  },
  {
    level: 8,
    tier: "L8 Specialist",
    slug: "level_08_raycaster_picker",
    heldoutKey: "Candor Omnivision 3D Node Inspector",
    prompt: "[THREE_L8] Build a Level 8 Three.js scene titled 'Candor Omnivision 3D Node Inspector' using THREE.Raycaster pointer picking to highlight and inspect 3D relic nodes in a live HUD:",
    maxTokens: 3200,
    minChars: 2500,
    requiredPatterns: [
      /new\s+THREE\.Raycaster\s*\(/,
      /setFromCamera\s*\(/,
      /intersectObjects\s*\(/,
      /userData/
    ]
  },
  {
    level: 9,
    tier: "L9 Master",
    slug: "level_09_glsl_shader",
    heldoutKey: "Apocalyngo Custom GLSL Plasma Reactor",
    prompt: "[THREE_L9] Build a Level 9 Three.js scene titled 'Apocalyngo Custom GLSL Plasma Reactor' using THREE.ShaderMaterial with custom GLSL vertexShader displacement, Fresnel fragmentShader, and uniform sliders:",
    maxTokens: 3400,
    minChars: 2600,
    requiredPatterns: [
      /new\s+THREE\.ShaderMaterial\s*\(/,
      /vertexShader\s*:/,
      /fragmentShader\s*:/,
      /gl_Position/,
      /gl_FragColor/,
      /uniforms\s*:/
    ]
  },
  {
    level: 10,
    tier: "L10 Absolute Expert",
    slug: "level_10_expert_observatory",
    heldoutKey: "World-Ship Atlantis Sovereign Astral Observatory",
    prompt: "[THREE_L10] Build a Level 10 Expert Three.js scene titled 'World-Ship Atlantis Sovereign Astral Observatory' combining a custom GLSL ShaderMaterial core, multi-axis Group gimbal astrolabe, 800-shard InstancedMesh belt, CatmullRomCurve3 energy conduit with courier pod, and Raycaster 3D node inspector HUD:",
    maxTokens: 3800,
    minChars: 3400,
    requiredPatterns: [
      /new\s+THREE\.ShaderMaterial\s*\(/,
      /gl_FragColor/,
      /new\s+THREE\.InstancedMesh\s*\(/,
      /setMatrixAt\s*\(/,
      /new\s+THREE\.CatmullRomCurve3\s*\(/,
      /new\s+THREE\.TubeGeometry\s*\(/,
      /new\s+THREE\.Raycaster\s*\(/,
      /intersectObjects\s*\(/,
      /ACESFilmicToneMapping/
    ]
  }
];

function resolveTokenizerInfo(tokPath, modelVocab) {
  var candidates = [
    tokPath,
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

function generateTimed(model, tok, promptStr, maxTokens, metalCtx) {
  if (metalCtx && metalCtx.exe && metalCtx.modelPath && process.env.EVELYN_DISABLE_METAL !== "1") {
    var tM0 = nowMs();
    var mr = Metal.runMetalThinkSync(metalCtx.modelPath, promptStr, maxTokens, {
      binaryPath: metalCtx.exe,
      vocabPath: metalCtx.vocabPath || "",
      exactF32: true
    });
    var tMEnd = nowMs();
    if (mr && typeof mr.text === "string") {
      var totM = Number((tMEnd - tM0).toFixed(2));
      var decM = Number((mr.decodeMs || Math.max(0.01, totM - (mr.prefillMs || 0))).toFixed(2));
      return {
        text: mr.text,
        backend: "evelyn_metal",
        timing: {
          promptTokens: mr.promptTokens || 0,
          generatedTokens: mr.steps || 0,
          generatedChars: mr.text.length,
          prefillMs: Number((mr.prefillMs || 0).toFixed(2)),
          decodeMs: decM,
          totalMs: totM,
          decodeTokPerSec: mr.tokPerSec || (decM > 0 ? Number(((mr.steps || 0) / (decM / 1000)).toFixed(1)) : 0),
          charsPerSec: totM > 0 ? Number((mr.text.length / (totM / 1000)).toFixed(1)) : 0,
          tier: mr.tier || "BARE_METAL",
          maxCtx: mr.maxCtx || model.CTX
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
  for (var s = 0; s < maxTokens && pos < model.CTX; s++) {
    var logits = model.score;
    var bestId = 2, bestVal = -1e30;
    for (var v = 1; v < logits.length; v++) {
      var val = logits[v];
      if (val > bestVal) { bestVal = val; bestId = v; }
    }
    if (bestId === 1) break;
    outIds.push(bestId);
    model.step(bestId, pos++, true);
  }
  var text = tok ? tok.decode(outIds) : Buffer.from(outIds).toString("utf8");
  var tEnd = nowMs();
  var prefillMs = Number((tPrefill - t0).toFixed(2));
  var decodeMs = Number((tEnd - tPrefill).toFixed(2));
  var totalMs = Number((tEnd - t0).toFixed(2));
  return {
    text: text,
    timing: {
      promptTokens: ids.length,
      generatedTokens: outIds.length,
      generatedChars: text.length,
      prefillMs: prefillMs,
      decodeMs: decodeMs,
      totalMs: totalMs,
      decodeTokPerSec: decodeMs > 0 ? Number((outIds.length / (decodeMs / 1000)).toFixed(1)) : 0,
      charsPerSec: totalMs > 0 ? Number((text.length / (totalMs / 1000)).toFixed(1)) : 0
    }
  };
}

function verifyLevelHtml(spec, htmlText) {
  var hasDoc = /<!doctype\s+html>/i.test(htmlText) && /<\/html>/i.test(htmlText);
  var hasTitle = htmlText.indexOf(spec.heldoutKey) >= 0;
  var scriptMatch = htmlText.match(/<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i);
  var jsSyntaxValid = false, syntaxErr = null;
  if (scriptMatch) {
    try {
      var modBody = scriptMatch[1].replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, "");
      new vm.Script(modBody);
      jsSyntaxValid = true;
    } catch (e) {
      syntaxErr = String(e.message || e);
    }
  }
  var missingApis = [];
  for (var i = 0; i < spec.requiredPatterns.length; i++) {
    if (!spec.requiredPatterns[i].test(htmlText)) {
      missingApis.push(String(spec.requiredPatterns[i]));
    }
  }
  var sizeOk = htmlText.length >= spec.minChars;
  var passed = Boolean(hasDoc && jsSyntaxValid && missingApis.length === 0 && sizeOk);
  return {
    passed: passed,
    hasDoc: hasDoc,
    copiedExactTitle: hasTitle,
    jsSyntaxValid: jsSyntaxValid,
    syntaxErr: syntaxErr,
    charLength: htmlText.length,
    missingApis: missingApis
  };
}

function evaluateModelOnLadder(label, modelPath, subOutDir, tokPath) {
  fs.mkdirSync(subOutDir, { recursive: true });
  var tLoad = nowMs();
  var bytes = fs.readFileSync(modelPath);
  var model = new Roy3.Roy3Model();
  model.load(bytes);
  var tokInfo = resolveTokenizerInfo(tokPath, model.VOCAB);
  var tok = tokInfo.tok;
  var turbo = Turbo.install(model, { tokenizer: tok });
  var metalExe = (Metal && Metal.resolveMetalBinary) ? Metal.resolveMetalBinary() : null;
  var metalCtx = metalExe ? { exe: metalExe, modelPath: modelPath, vocabPath: tokInfo.path } : null;
  var loadMs = Number((nowMs() - tLoad).toFixed(2));

  var results = [];
  var passedLevels = 0;
  var totalDecodeMs = 0, totalGenToks = 0, totalGenChars = 0;

  for (var i = 0; i < LEVELS_1_TO_10.length; i++) {
    var spec = LEVELS_1_TO_10[i];
    var gen = generateTimed(model, tok, spec.prompt, spec.maxTokens, metalCtx);
    var outPath = path.join(subOutDir, spec.slug + ".html");
    fs.writeFileSync(outPath, gen.text + "\n", "utf8");
    var check = verifyLevelHtml(spec, gen.text);
    if (check.passed) passedLevels++;
    totalDecodeMs += gen.timing.decodeMs;
    totalGenToks += gen.timing.generatedTokens;
    totalGenChars += gen.timing.generatedChars;
    results.push({
      level: spec.level,
      tier: spec.tier,
      title: spec.heldoutKey,
      filePath: outPath,
      passed: check.passed,
      copiedExactTitle: check.copiedExactTitle,
      jsSyntaxValid: check.jsSyntaxValid,
      syntaxErr: check.syntaxErr,
      missingApis: check.missingApis,
      timing: gen.timing
    });
    console.log(
      "[" + label + " L" + spec.level + "] " + (check.passed ? "PASS" : "FAIL") +
      " | " + gen.timing.generatedChars + " chars (" + gen.timing.generatedTokens + " tok) in " +
      gen.timing.totalMs + " ms (" + gen.timing.decodeTokPerSec + " tok/s, titleCopy=" + check.copiedExactTitle + ")" +
      (check.missingApis.length ? " missing=" + check.missingApis.join(",") : "") +
      (check.syntaxErr ? " syntaxErr=" + check.syntaxErr : "")
    );
  }

  return {
    label: label,
    modelPath: modelPath,
    bytes: bytes.length,
    dims: { VOCAB: model.VOCAB, CTX: model.CTX, nominalCtx: model.nominalCtx || model.CTX, D: model.D, L: model.L, H: model.H, HID: model.HID },
    turboMode: metalCtx ? ("bare_metal_" + (Metal.probeSiliconSync() ? Metal.probeSiliconSync().activeTier : "x86_jit")) : (turbo && turbo.mode),
    bareMetalUsed: !!metalCtx,
    loadMs: loadMs,
    passedLevels: passedLevels,
    totalLevels: LEVELS_1_TO_10.length,
    aggregateDecodeMs: Number(totalDecodeMs.toFixed(2)),
    aggregateTokens: totalGenToks,
    aggregateChars: totalGenChars,
    avgTokPerSec: totalDecodeMs > 0 ? Number((totalGenToks / (totalDecodeMs / 1000)).toFixed(1)) : 0,
    avgCharsPerSec: totalDecodeMs > 0 ? Number((totalGenChars / (totalDecodeMs / 1000)).toFixed(1)) : 0,
    levels: results
  };
}

if (require.main === module) {
  var fullPath = process.argv[2];
  var microPath = process.argv[3];
  var outRoot = process.argv[4] || path.join(ROOT, "results", "threejs_ladder_1_to_10");
  var tokPath = process.argv[5] || null;
  var leakJsonl = process.argv[6] || null;

  if (!fullPath || !microPath) {
    console.error("Usage: node tools/run_threejs_1_to_10_benchmark.js <full.roy3> <micro.roy3> <out_dir> [vocab.json] [leak_check.jsonl]");
    process.exit(2);
  }

  var zeroLeakVerified = null;
  if (leakJsonl && fs.existsSync(leakJsonl)) {
    var raw = fs.readFileSync(leakJsonl, "utf8");
    zeroLeakVerified = LEVELS_1_TO_10.every(function (s) { return raw.indexOf(s.heldoutKey) === -1; });
    if (!zeroLeakVerified) {
      throw new Error("CONTAMINATION DETECTED: held-out L1..L10 scene title found in " + leakJsonl);
    }
  }

  fs.mkdirSync(outRoot, { recursive: true });
  var fullRep = evaluateModelOnLadder("FULL", fullPath, path.join(outRoot, "full"), tokPath);
  var microRep = evaluateModelOnLadder("MICRO", microPath, path.join(outRoot, "micro"), tokPath);

  var summary = {
    zeroTrainLeakageVerified: zeroLeakVerified,
    speedupMicroVsFullTokPerSec: fullRep.avgTokPerSec > 0 ? Number((microRep.avgTokPerSec / fullRep.avgTokPerSec).toFixed(2)) : null,
    full: fullRep,
    micro: microRep
  };
  var summaryFile = path.join(outRoot, "threejs_1_to_10_report.json");
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2), "utf8");
  console.log("\n=== L1..L10 THREE.JS LADDER SUMMARY ===");
  console.log(JSON.stringify({
    zeroTrainLeakageVerified: zeroLeakVerified,
    fullScore: fullRep.passedLevels + "/10 (" + fullRep.avgTokPerSec + " tok/s, " + fullRep.avgCharsPerSec + " char/s)",
    microScore: microRep.passedLevels + "/10 (" + microRep.avgTokPerSec + " tok/s, " + microRep.avgCharsPerSec + " char/s)",
    microSpeedupFactor: summary.speedupMicroVsFullTokPerSec + "x faster",
    reportPath: summaryFile
  }, null, 2));
}

module.exports = { LEVELS_1_TO_10: LEVELS_1_TO_10, generateTimed: generateTimed, verifyLevelHtml: verifyLevelHtml, loadTokenizerOpt: loadTokenizerOpt };
