#!/usr/bin/env node
/* tools/test_kaizo245_code_reliability.js
 * Comprehensive 7-Suite Anti-Goodhart Diagnostic & Reliability Gate for Kaizo (.roy3).
 *
 * Suites:
 *   1. Training Corpus Poisoning Audit (0 unclosed HTML, 0 >max_tgt sliced EOS, <=65% [TAG] prompts, >=5 WebApp skeletons)
 *   2. Tokenizer & Bare-Metal C Buffer Audit (0 tokens >32B, 0 tokens >=63B, C piece[1024] verified)
 *   3. Checkpoint Provenance Audit (verifies final .roy3 CRC != un-annealed .ep1/.ep2 shard)
 *   4. Untagged vs [TAG] Compositional JS Fuzz Matrix (10 unseen functions & signatures executed in node:vm)
 *   5. Prompt-Length Stress Probe (~1,850-char multi-paragraph engineering spec -> pure JS function)
 *   6. 1,635-Char CSS-Cliff & Standalone Three.js HTML Completion Gate (full <!DOCTYPE html>...<script>...</html> + vm.Script)
 *   7. Ralph @TMB Tombstone Repair Probe (fixes broken JS syntax/logic from @TMB error diagnostic)
 *
 * Usage:
 *   node tools/test_kaizo245_code_reliability.js [model.roy3] [--vocab=path.json] [--corpus=path.jsonl] [--audit-only] [--out=path.json]
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var zlib = require("zlib");
var cp = require("child_process");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));
var Metal = require(path.join(ROOT, "js", "evelyn_metal_bridge.js"));
var SyntaxGuard = require(path.join(ROOT, "js", "kaizo_code_syntax_guard.js"));

var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

function loadVocab(vocabPath) {
  var raw = JSON.parse(fs.readFileSync(vocabPath, "utf8"));
  return { raw: raw, tok: Sub.CodeSubwordTokenizer.fromJSON(raw) };
}

/* -------------------------------------------------------------------------
   SUITE 1: TRAINING CORPUS POISONING & DISTRIBUTION AUDIT
   ------------------------------------------------------------------------- */
function auditTrainingCorpus(jsonlPath, tok, maxTargetTokens) {
  if (!fs.existsSync(jsonlPath)) {
    return { passed: false, skipped: true, issues: ["Corpus not found: " + jsonlPath] };
  }
  var lines = fs.readFileSync(jsonlPath, "utf8").split(/\r?\n/);
  var total = 0;
  var taggedPrompts = 0;
  var longSpecPrompts = 0;
  var unclosedHtmlTargets = 0;
  var unclosedFenceTargets = 0;
  var overMaxTargetToks = 0;
  var webAppCount = 0;
  var webAppSkeletons = Object.create(null);

  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i].trim();
    if (!ln) continue;
    var r = JSON.parse(ln);
    var p = String(r.prompt || "");
    var t = String(r.target || "");
    total++;
    if (p.charAt(0) === "[") taggedPrompts++;
    if (p.length > 600) longSpecPrompts++;
    if ((t.indexOf("<!DOCTYPE html") >= 0 || t.indexOf("<html") >= 0) && t.indexOf("</html>") < 0) {
      unclosedHtmlTargets++;
    }
    var fences = (t.match(/```/g) || []).length;
    if (fences % 2 === 1) unclosedFenceTargets++;
    if (p.indexOf("[WEB_APP]") === 0 || /interactive HTML5 (?:website|dashboard)/i.test(p)) {
      webAppCount++;
      var skel = t.replace(/<title>[\s\S]*?<\/title>/, "<title>X</title>").slice(0, 220);
      webAppSkeletons[skel] = (webAppSkeletons[skel] || 0) + 1;
    }
    if (t.length > maxTargetTokens * 2.5 && tok) {
      if (tok.encode(t).length > maxTargetTokens) overMaxTargetToks++;
    }
  }

  var uniqueWebSkeletons = Object.keys(webAppSkeletons).length;
  var taggedPct = total > 0 ? Number(((taggedPrompts * 100) / total).toFixed(1)) : 0;
  var issues = [];
  if (unclosedHtmlTargets > 0) {
    issues.push(unclosedHtmlTargets + " HTML targets lack </html> (trains premature EOS mid-CSS/HTML)");
  }
  if (overMaxTargetToks > 0) {
    issues.push(overMaxTargetToks + " targets exceed --max-target-tokens=" + maxTargetTokens + " (sliced mid-code)");
  }
  if (unclosedFenceTargets > 0) {
    issues.push(unclosedFenceTargets + " targets have odd/unclosed markdown ``` fences");
  }
  if (taggedPct > 65) {
    issues.push(taggedPct + "% of prompts require rigid [TAG] prefixes (causes plain-English prompt OOD collapse)");
  }
  if (webAppCount > 200 && uniqueWebSkeletons < 5) {
    issues.push(webAppCount + " WebApp rows share only " + uniqueWebSkeletons + " skeleton(s) (memorization monoculture)");
  }

  return {
    passed: issues.length === 0,
    totalRows: total,
    taggedPromptPct: taggedPct,
    longSpecPromptsOver600Chars: longSpecPrompts,
    unclosedHtmlTargets: unclosedHtmlTargets,
    overMaxTargetTokens: overMaxTargetToks,
    unclosedFenceTargets: unclosedFenceTargets,
    webAppRows: webAppCount,
    uniqueWebAppSkeletons: uniqueWebSkeletons,
    issues: issues
  };
}

/* -------------------------------------------------------------------------
   SUITE 2: TOKENIZER MEGA-TOKEN & C ENGINE BUFFER SAFETY AUDIT
   ------------------------------------------------------------------------- */
function auditTokenizerAndCBuffers(vocabRaw, cSourcePath) {
  var extra = (vocabRaw && vocabRaw.extra) || [];
  var over16 = 0, over32 = 0, over63 = 0, maxLen = 0, maxSample = "";
  for (var i = 0; i < extra.length; i++) {
    var s = String(extra[i]);
    var bLen = Buffer.byteLength(s, "utf8");
    if (bLen > 16) over16++;
    if (bLen > 32) over32++;
    if (bLen >= 63) over63++;
    if (bLen > maxLen) { maxLen = bLen; maxSample = s.slice(0, 72); }
  }
  var cPiece64Bug = false;
  if (fs.existsSync(cSourcePath)) {
    var cSrc = fs.readFileSync(cSourcePath, "utf8");
    cPiece64Bug = /char\s+piece\s*\[\s*64\s*\]/.test(cSrc);
  }
  var issues = [];
  if (over32 > 0) {
    issues.push(over32 + " BPE tokens exceed 32 bytes (max=" + maxLen + "B: " + JSON.stringify(maxSample) + ")");
  }
  if (cPiece64Bug) {
    issues.push("c/evelyn_roy3.c still contains char piece[64] truncation hazard");
  }
  return {
    passed: issues.length === 0,
    vocabSize: 256 + extra.length,
    tokensOver16Bytes: over16,
    tokensOver32Bytes: over32,
    tokensAtOrOver63Bytes: over63,
    maxTokenBytes: maxLen,
    cEngineHasPiece64Truncation: cPiece64Bug,
    issues: issues
  };
}

/* -------------------------------------------------------------------------
   SUITE 3: CHECKPOINT PROVENANCE & SHARD AUDIT
   ------------------------------------------------------------------------- */
function auditCheckpointProvenance(modelPath) {
  if (!fs.existsSync(modelPath)) return { passed: false, issues: ["Missing model: " + modelPath] };
  var dir = path.dirname(modelPath);
  var base = path.basename(modelPath);
  var stem = base.replace(/\.roy3$/, "");
  var mainCrc = zlib.crc32(fs.readFileSync(modelPath)) >>> 0;
  var mainHex = ("00000000" + mainCrc.toString(16)).slice(-8);
  var shardMatches = [];
  var siblings = fs.readdirSync(dir);
  for (var i = 0; i < siblings.length; i++) {
    var fn = siblings[i];
    if (fn === base) continue;
    if (fn.indexOf(stem + ".roy3.ep") === 0) {
      var sp = path.join(dir, fn);
      if (fs.statSync(sp).isFile()) {
        var c = zlib.crc32(fs.readFileSync(sp)) >>> 0;
        var hex = ("00000000" + c.toString(16)).slice(-8);
        if (c === mainCrc) shardMatches.push(fn + " (0x" + hex + ")");
      }
    }
  }
  var issues = [];
  for (var m = 0; m < shardMatches.length; m++) {
    if (/\.ep[12]\b/.test(shardMatches[m])) {
      issues.push(base + " (0x" + mainHex + ") is byte-identical to early shard " + shardMatches[m] + " (un-cooled LR, no final EMA!)");
    }
  }
  return {
    passed: issues.length === 0,
    modelCrcHex: "0x" + mainHex,
    identicalSiblings: shardMatches,
    issues: issues
  };
}

/* -------------------------------------------------------------------------
   BATCHED GPU / BARE-METAL / JS GENERATION ENGINE
   ------------------------------------------------------------------------- */
function generateBatchAuto(modelPath, vocabPath, tok, jobs) {
  var gpuPy = "G:\\conda_envs\\3dwithtrellis\\python.exe";
  var hybridPy = path.join(ROOT, "tools", "roy3_hybrid_cpu_gpu.py");
  if (fs.existsSync(gpuPy) && fs.existsSync(hybridPy) && process.env.EVELYN_FORCE_CPU !== "1") {
    var tmpJobs = path.join(ROOT, "results", "_tmp_diag_jobs_" + process.pid + ".json");
    var tmpOut = path.join(ROOT, "results", "_tmp_diag_out_" + process.pid + ".json");
    fs.mkdirSync(path.dirname(tmpJobs), { recursive: true });
    var maxTok = 160;
    for (var j = 0; j < jobs.length; j++) if ((jobs[j].maxTokens || 160) > maxTok) maxTok = jobs[j].maxTokens;
    fs.writeFileSync(tmpJobs, JSON.stringify(jobs.map(function (x) {
      return { prompt: x.prompt, maxTokens: maxTok };
    })), "utf8");
    var r = cp.spawnSync(gpuPy, [
      "-u", hybridPy,
      "--model", modelPath,
      "--vocab", vocabPath,
      "--cpu-layers", "0",
      "--cuda-device", "0",
      "--gpu-dtype", "bf16",
      "--max-tokens", String(maxTok),
      "--jobs-json", tmpJobs,
      "--out-json", tmpOut
    ], { encoding: "utf8", timeout: 240000 });
    try { fs.unlinkSync(tmpJobs); } catch (_e1) {}
    if (r.status === 0 && fs.existsSync(tmpOut)) {
      var parsed = JSON.parse(fs.readFileSync(tmpOut, "utf8"));
      try { fs.unlinkSync(tmpOut); } catch (_e2) {}
      if (parsed && Array.isArray(parsed.results) && parsed.results.length === jobs.length) {
        return parsed.results.map(function (it) {
          return { text: it.text || "", steps: it.generatedTokens || 0, backend: "hybrid_cuda_bf16" };
        });
      }
    }
  }

  /* Bare-Metal C / JS fallback */
  var metalExe = (Metal && Metal.resolveMetalBinary) ? Metal.resolveMetalBinary() : null;
  var model = null;
  return jobs.map(function (job) {
    var maxTokens = job.maxTokens || 160;
    if (metalExe && process.env.EVELYN_DISABLE_METAL !== "1") {
      var mr = Metal.runMetalThinkSync(modelPath, job.prompt, maxTokens, {
        binaryPath: metalExe,
        vocabPath: vocabPath,
        exactF32: true,
        syntaxGuard: true
      });
      if (mr && typeof mr.text === "string") {
        return { text: mr.text, steps: mr.steps || 0, backend: "evelyn_metal" };
      }
    }
    if (!model) {
      model = new Roy3.Roy3Model();
      model.load(fs.readFileSync(modelPath));
      Turbo.install(model, { tokenizer: tok });
    }
    var ids = tok.encode(job.prompt).slice(0, model.CTX - maxTokens - 8).concat([1]);
    model.reset();
    var pos = 0;
    for (var i = 0; i < ids.length; i++) model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
    var out = [], genTrack = "";
    var gMode = SyntaxGuard.inferPromptMode(job.prompt);
    var gMasks = SyntaxGuard.buildVocabMasks(tok.vocab);
    for (var s = 0; s < maxTokens && pos < model.CTX; s++) {
      var lg = model.score;
      if (gMode !== "free") SyntaxGuard.applySyntaxGuardLogits(lg, tok.vocab, gMasks, gMode, genTrack, s);
      var best = 2, bv = -1e30;
      for (var v = 1; v < lg.length; v++) if (lg[v] > bv) { bv = lg[v]; best = v; }
      if (best === 1) break;
      out.push(best);
      if (best > 1 && best < tok.vocab.length) genTrack += tok.vocab[best];
      if (gMode !== "free" && SyntaxGuard.shouldStopAfterCompleteArtifact(gMode, genTrack)) break;
      model.step(best, pos++, true);
    }
    return { text: tok.decode(out), steps: out.length, backend: "js_roy3" };
  });
}

function stripCodeFences(raw) {
  var m = String(raw || "").match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  if (m) return m[1].trim();
  return String(raw || "").replace(/```(?:javascript|js)?/gi, "").replace(/```/g, "").trim();
}

function evalJsFunctionCase(rawText, fnName, checks) {
  var code = stripCodeFences(rawText)
    .replace(/\bexport\s+(function|const|let|var)\b/g, "$1");
  try {
    var sandbox = { Math: Math, Array: Array, Object: Object, Number: Number, String: String, Float32Array: Float32Array };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { timeout: 500 });
    var fn = sandbox[fnName];
    if (typeof fn !== "function") {
      return { passed: false, syntaxOk: true, error: "Missing function " + fnName, preview: code.slice(0, 180) };
    }
    for (var i = 0; i < checks.length; i++) {
      var got = fn.apply(null, checks[i].args);
      var exp = checks[i].expect;
      var ok = typeof exp === "function" ? exp(got) : JSON.stringify(got) === JSON.stringify(exp);
      if (!ok) {
        return { passed: false, syntaxOk: true, error: "Assertion #" + i + " failed: got " + JSON.stringify(got), preview: code.slice(0, 180) };
      }
    }
    return { passed: true, syntaxOk: true, preview: code.slice(0, 180) };
  } catch (e) {
    return { passed: false, syntaxOk: false, error: String(e.message || e), preview: code.slice(0, 180) };
  }
}

function verifyStandaloneThreeHtml(htmlText, reqTitle) {
  var s = String(htmlText || "");
  var m = s.match(/<!doctype\s+html[\s\S]*?<\/html>/i);
  if (m) s = m[0];
  var hasDoc = /<!doctype\s+html>/i.test(s) && /<\/html>/i.test(s);
  var hasTitle = !reqTitle || s.indexOf(reqTitle) >= 0;
  var hasThree = /new\s+THREE\.Scene\s*\(/i.test(s) && /new\s+THREE\.WebGLRenderer\s*\(/i.test(s);
  var hasAnim = /requestAnimationFrame\s*\(/i.test(s) && /renderer\.render\s*\(/i.test(s);
  var brandClean = !BANNED_BRAND_RE.test(s);
  var scriptMatch = s.match(/<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i);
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
  return {
    passed: Boolean(s.length >= 2200 && hasDoc && hasTitle && hasThree && hasAnim && brandClean && jsSyntaxValid),
    charLength: s.length,
    hasTitle: hasTitle,
    hasThree: hasThree,
    hasAnim: hasAnim,
    jsSyntaxValid: jsSyntaxValid,
    syntaxErr: syntaxErr
  };
}

/* -------------------------------------------------------------------------
   SUITES 4..7: LIVE ANTI-GOODHART CODE, LONG-SPEC, CSS-CLIFF & @TMB GATES
   ------------------------------------------------------------------------- */
function runLiveSuites(modelPath, vocabPath, tok) {
  /* Suite 4: 10 Unseen Function Signatures (50% Tagged, 50% Plain English — 0% in train corpus!) */
  var codeMatrix = [
    {
      id: "tagged_clamp", tagged: true, fn: "clampVal",
      prompt: "[CODE_JS] Write a pure JavaScript function clampVal(x, lo, hi) that clamps x to [lo, hi]:",
      checks: [{ args: [5, 0, 10], expect: 5 }, { args: [-3, 0, 10], expect: 0 }, { args: [25, -5, 12], expect: 12 }]
    },
    {
      id: "plain_clamp", tagged: false, fn: "clampVal",
      prompt: "Write a JavaScript function clampVal(x, lo, hi) that returns lo when x < lo, hi when x > hi, and x otherwise.",
      checks: [{ args: [5, 0, 10], expect: 5 }, { args: [-3, 0, 10], expect: 0 }, { args: [25, -5, 12], expect: 12 }]
    },
    {
      id: "plain_cap_between", tagged: false, fn: "capBetween",
      prompt: "Implement a JavaScript function capBetween(v, minV, maxV) that returns minV when v < minV, maxV when v > maxV, and v otherwise.",
      checks: [{ args: [4, 1, 9], expect: 4 }, { args: [-2, 1, 9], expect: 1 }, { args: [15, 1, 9], expect: 9 }]
    },
    {
      id: "tagged_dot3", tagged: true, fn: "dot3",
      prompt: "[CODE_JS] Write a pure JavaScript function dot3(a, b) that returns a[0]*b[0] + a[1]*b[1] + a[2]*b[2]:",
      checks: [{ args: [[1, 2, 3], [4, 5, 6]], expect: 32 }, { args: [[2, -1, 0], [3, 6, 9]], expect: 0 }]
    },
    {
      id: "plain_dot3", tagged: false, fn: "dot3",
      prompt: "Implement a JavaScript function dot3(a, b) returning the 3D dot product of two 3-element arrays a and b.",
      checks: [{ args: [[1, 2, 3], [4, 5, 6]], expect: 32 }, { args: [[2, -1, 0], [3, 6, 9]], expect: 0 }]
    },
    {
      id: "plain_prod3d", tagged: false, fn: "prod3D",
      prompt: "Write a JavaScript function prod3D(u, v) returning the 3D dot product of two 3-element arrays u and v.",
      checks: [{ args: [[2, 3, 4], [1, 0, -1]], expect: -2 }, { args: [[5, 2, 1], [2, 3, 4]], expect: 20 }]
    },
    {
      id: "organ_mirror_normal", tagged: true, fn: "heliostatNormal",
      prompt: "[CODE_JS] Write a pure JavaScript function heliostatNormal(sx, sy, sz, tx, ty, tz) returning the normalized bisector [nx, ny, nz] of unit vectors S and T:",
      checks: [{
        args: [0, 1, 0, 0, 0, 1],
        expect: function (v) {
          return Array.isArray(v) && v.length === 3 && Math.abs(v[0]) < 1e-3 && Math.abs(v[1] - Math.SQRT1_2) < 1e-2 && Math.abs(v[2] - Math.SQRT1_2) < 1e-2;
        }
      }]
    },
    {
      id: "tagged_reflect3", tagged: true, fn: "reflectVec3",
      prompt: "[CODE_JS] Write a pure JavaScript function reflectVec3(d, n) that reflects incident 3D vector d across unit normal n as d - 2*dot(d,n)*n:",
      checks: [{
        args: [[1, -1, 0], [0, 1, 0]],
        expect: function (v) { return Array.isArray(v) && Math.abs(v[0] - 1) < 1e-5 && Math.abs(v[1] - 1) < 1e-5 && Math.abs(v[2]) < 1e-5; }
      }]
    },
    {
      id: "plain_count_neg", tagged: false, fn: "countBelowZero",
      prompt: "Write a JavaScript function countBelowZero(vals) returning how many numbers in vals are strictly less than 0.",
      checks: [{ args: [[-5, 0, -1, 4, -9]], expect: 3 }, { args: [[0, 2, 8]], expect: 0 }]
    },
    {
      id: "tagged_linear_blend", tagged: true, fn: "linearBlend",
      prompt: "[CODE_JS] Write a pure JavaScript function linearBlend(v0, v1, alpha) that clamps alpha to [0, 1] and linearly interpolates from v0 to v1:",
      checks: [{ args: [10, 30, 0.25], expect: 15 }, { args: [10, 30, -2], expect: 10 }, { args: [10, 30, 4], expect: 30 }]
    }
  ];

  /* Suite 5: Long Engineering Spec -> Pure Function */
  var paddingSpec = (
    "### Engineering Context\n" +
    "In an offshore wave-power array, 1,200 articulated buoys report heave telemetry across a 60-second cycle " +
    "at 60 Hz while a WebGL monitor renders crest height and cable tension on an instanced ocean grid.\n\n"
  ).repeat(7);
  var longPrompt = paddingSpec + "Write ONLY a pure JavaScript function countPositive(arr) that returns how many numbers in arr are strictly greater than 0:";

  /* Suite 6: 1,635-Char CSS-Cliff & Standalone Three.js HTML Completion */
  var cssCliffTitle = "Neo Kaizostria Audio-Prism Plaza";
  var cssCliffPrompt = "[THREE_SCENE] Build a standalone interactive Three.js 3D WebGL scene titled '" + cssCliffTitle + "' with procedural spire skyline, animated harmonic wave floor, floating octahedron prism, drag-orbit camera, and palette switcher HUD:";

  /* Suite 7: Ralph @TMB Tombstone Repair */
  var tmbPrompt = "[REPAIR_TMB] Fix the JavaScript syntax/runtime error (@TMB: Identifier 'L' has already been declared; must return 3-element normalized [nx, ny, nz]):\nfunction fixUnit3(x, y, z) {\n  const L = Math.hypot(x, y, z), L = 1;\n  return [x / L, y / L];\n}";

  var codeJobs = codeMatrix.map(function (c) { return { prompt: c.prompt, maxTokens: 160 }; });
  codeJobs.push({ prompt: longPrompt, maxTokens: 160 });
  codeJobs.push({ prompt: tmbPrompt, maxTokens: 160 });

  var batchOut = generateBatchAuto(modelPath, vocabPath, tok, codeJobs);
  var threeOut = generateBatchAuto(modelPath, vocabPath, tok, [{ prompt: cssCliffPrompt, maxTokens: 2600 }])[0];

  var codeResults = [];
  var taggedHits = 0, taggedTot = 0, plainHits = 0, plainTot = 0;
  for (var i = 0; i < codeMatrix.length; i++) {
    var c = codeMatrix[i];
    var gen = batchOut[i];
    var ev = evalJsFunctionCase(gen.text, c.fn, c.checks);
    if (c.tagged) { taggedTot++; if (ev.passed) taggedHits++; }
    else { plainTot++; if (ev.passed) plainHits++; }
    codeResults.push({
      id: c.id, tagged: c.tagged, passed: ev.passed, syntaxOk: ev.syntaxOk,
      steps: gen.steps, backend: gen.backend, error: ev.error || null, preview: ev.preview
    });
  }

  var genLong = batchOut[codeMatrix.length];
  var evLong = evalJsFunctionCase(genLong.text, "countPositive", [
    { args: [[-2, 0, 3, 7, -1, 4]], expect: 3 },
    { args: [[0, -5]], expect: 0 }
  ]);

  var genTmb = batchOut[codeMatrix.length + 1];
  var evTmb = evalJsFunctionCase(genTmb.text, "fixUnit3", [{
    args: [3, 0, 4],
    expect: function (v) { return Array.isArray(v) && v.length === 3 && Math.abs(v[0] - 0.6) < 1e-3 && Math.abs(v[2] - 0.8) < 1e-3; }
  }]);

  var checkThree = verifyStandaloneThreeHtml(threeOut.text, cssCliffTitle);

  return {
    suite4_codeFuzzMatrix: {
      passed: (taggedHits >= 4) && (plainHits >= 4),
      taggedPassRate: taggedHits + "/" + taggedTot,
      plainEnglishPassRate: plainHits + "/" + plainTot,
      totalPassRate: (taggedHits + plainHits) + "/" + codeMatrix.length,
      cases: codeResults
    },
    suite5_longSpecProbe: {
      passed: evLong.passed,
      promptChars: longPrompt.length,
      syntaxOk: evLong.syntaxOk,
      steps: genLong.steps,
      error: evLong.error || null,
      preview: evLong.preview
    },
    suite6_cssCliffThreeJs: checkThree,
    suite7_tmbRepairProbe: {
      passed: evTmb.passed,
      syntaxOk: evTmb.syntaxOk,
      steps: genTmb.steps,
      error: evTmb.error || null,
      preview: evTmb.preview
    }
  };
}

function main() {
  var modelPath = path.join(ROOT, "models", "kaizo_clean_code_8k", "kaizo_proxy_clean.roy3");
  if (!fs.existsSync(modelPath)) {
    modelPath = path.join(ROOT, "models", "h100_final_2026-11-29", "kaizo_245m.roy3");
  }
  var vocabPath = path.join(ROOT, "models", "kaizo_clean_code_8k", "kaizo_code_vocab8192.json");
  if (!fs.existsSync(vocabPath)) {
    vocabPath = path.join(ROOT, "models", "quartet_3loop_8k", "quartet_vocab8192_bpe.json");
  }
  var corpusPath = path.join(ROOT, "data", "kaizo_clean_code_8k", "kaizo_clean_code_train.jsonl");
  if (!fs.existsSync(corpusPath)) {
    corpusPath = path.join(ROOT, "data", "quartet_compositional_8k", "kaizo_245m_deep_clean.jsonl");
  }

  var auditOnly = false;
  var outPath = path.join(ROOT, "results", "kaizo245_reliability_diag.json");
  for (var i = 2; i < process.argv.length; i++) {
    var a = process.argv[i];
    if (a === "--audit-only") auditOnly = true;
    else if (a.indexOf("--vocab=") === 0) vocabPath = path.resolve(a.slice(8));
    else if (a.indexOf("--corpus=") === 0) corpusPath = path.resolve(a.slice(9));
    else if (a.indexOf("--out=") === 0) outPath = path.resolve(a.slice(6));
    else if (a.charAt(0) !== "-") modelPath = path.resolve(a);
  }

  var cSourcePath = path.join(ROOT, "c", "evelyn_roy3.c");
  var vb = loadVocab(vocabPath);
  var s1 = auditTrainingCorpus(corpusPath, vb.tok, 7200);
  var s2 = auditTokenizerAndCBuffers(vb.raw, cSourcePath);
  var s3 = auditCheckpointProvenance(modelPath);
  var live = auditOnly ? null : runLiveSuites(modelPath, vocabPath, vb.tok);

  var suitesPassed = (s1.passed ? 1 : 0) + (s2.passed ? 1 : 0) + (s3.passed ? 1 : 0);
  var suitesTotal = auditOnly ? 3 : 7;
  if (live) {
    if (live.suite4_codeFuzzMatrix.passed) suitesPassed++;
    if (live.suite5_longSpecProbe.passed) suitesPassed++;
    if (live.suite6_cssCliffThreeJs.passed) suitesPassed++;
    if (live.suite7_tmbRepairProbe.passed) suitesPassed++;
  }

  var report = {
    timestamp: new Date().toISOString(),
    modelPath: modelPath,
    vocabPath: vocabPath,
    corpusPath: corpusPath,
    suitesPassed: suitesPassed + "/" + suitesTotal,
    allPassed: suitesPassed === suitesTotal,
    suite1_corpusAudit: s1,
    suite2_tokenizerAndCEngineAudit: s2,
    suite3_checkpointAudit: s3,
    liveSuites: live
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    model: path.basename(modelPath),
    suitesPassed: report.suitesPassed,
    allPassed: report.allPassed,
    suite1_corpus: s1.passed,
    suite2_vocab_c: s2.passed,
    suite3_checkpoint: s3.passed,
    suite4_codeFuzz: live ? live.suite4_codeFuzzMatrix.totalPassRate + " (tagged=" + live.suite4_codeFuzzMatrix.taggedPassRate + ", plain=" + live.suite4_codeFuzzMatrix.plainEnglishPassRate + ")" : "skipped",
    suite5_longSpec: live ? live.suite5_longSpecProbe.passed : "skipped",
    suite6_cssCliffThreeJs: live ? live.suite6_cssCliffThreeJs.passed + " (" + live.suite6_cssCliffThreeJs.charLength + "c)" : "skipped",
    suite7_tmbRepair: live ? live.suite7_tmbRepairProbe.passed : "skipped",
    reportPath: outPath
  }, null, 2));
  if (!report.allPassed) process.exit(1);
}

if (require.main === module) {
  main();
}
