#!/usr/bin/env node
/* tests/run_everything_local.js - Unified Exhaustive Local Master Test Runner for Evelyn & Three.js.
   Executes EVERY subsystem, edition (JS / C x64 / C x86 32-bit / BASIC / Python / WASM SIMD / Browser WebGL),
   upgrade (Banach RSI Looper, Cortheon V2 Consensus, Continual Echo Trainer, Bare-Metal Silicon Chameleon,
   120-Feature Sovereign Architecture, Universe Analog DSP & Clamshell Tracker), Tangible Physical Work Gate,
   ALL Three.js r187 suites (6 core + 18 new Three.js suites + L1..L10 model ladder + L11..L15 WebGL scenes +
   Evelyn3D software rasterizer + CalderaWorld Three.js r187 suites), and writes a structured JSON report.
   100% local execution — zero cloud or external network calls. */
"use strict";

var fs = require("fs");
var os = require("os");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var ATLAN = path.resolve(ROOT, "..");
var NODE = process.execPath;
var EXE = process.platform === "win32" ? ".exe" : "";

var results = [];
var tStartAll = Date.now();

function runProc(cmd, args, cwd, timeoutMs) {
  var r = cp.spawnSync(cmd, args || [], {
    cwd: cwd || ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: timeoutMs || 300000,
    shell: false
  });
  return {
    code: r.status === null ? 124 : r.status,
    out: String(r.stdout || "") + String(r.stderr || ""),
    error: r.error
  };
}

function extractNote(out) {
  var lines = String(out || "").trim().split(/\r?\n/).filter(Boolean);
  for (var i = lines.length - 1; i >= 0; i--) {
    var l = lines[i].trim();
    if (/passed|PASS|agree|current|TOTAL:|Score|summary|checks|ok/i.test(l)) return l.slice(0, 120);
  }
  return lines.length ? lines[lines.length - 1].slice(0, 120) : "";
}

function step(phase, name, fn) {
  var label = "[" + phase + "] " + name;
  process.stdout.write(("  " + label + " ... ").padEnd(76));
  var t0 = Date.now(), r;
  try {
    r = fn();
  } catch (e) {
    r = { status: "FAIL", note: String(e && e.message || e), detail: String(e && e.stack || e) };
  }
  var ms = Date.now() - t0;
  console.log(r.status + (r.note ? "  " + r.note : "") + "  (" + ms + " ms)");
  results.push({ phase: phase, name: name, status: r.status, ms: ms, note: r.note || "", detail: r.detail || "" });
  if (r.status === "FAIL" && r.detail) {
    console.log(r.detail.split(/\r?\n/).slice(-25).map(function (l) { return "      " + l; }).join("\n"));
  }
}

function nodeStep(phase, name, relScript, args, cwd) {
  step(phase, name, function () {
    var full = path.isAbsolute(relScript) ? relScript : path.join(ROOT, relScript);
    if (!fs.existsSync(full)) return { status: "SKIP", note: "missing " + relScript };
    var r = runProc(NODE, [full].concat(args || []), cwd || ROOT);
    return {
      status: r.code === 0 ? "PASS" : "FAIL",
      note: extractNote(r.out),
      detail: r.code === 0 ? "" : r.out.slice(-3500)
    };
  });
}

function pyStep(phase, name, relScript, args, cwd, timeoutMs) {
  step(phase, name, function () {
    var full = path.isAbsolute(relScript) ? relScript : path.join(ROOT, relScript);
    if (!fs.existsSync(full)) return { status: "SKIP", note: "missing " + relScript };
    var r = runProc("python", [full].concat(args || []), cwd || ROOT, timeoutMs || 300000);
    var skipped = /SKIPPED/.test(r.out);
    return {
      status: r.code === 0 ? (skipped ? "SKIP" : "PASS") : "FAIL",
      note: extractNote(r.out),
      detail: r.code === 0 ? "" : r.out.slice(-3500)
    };
  });
}

console.log("================================================================================");
console.log("  EVELYN SOVEREIGN & THREE.JS EXHAUSTIVE LOCAL MASTER TEST SUITE (100% OFFLINE)");
console.log("================================================================================\n");

/* ============================================================================
   PHASE 1: CODEGEN, BASIC KEYWORDS, DOCS SYNC & CONTROL-CHAR HYGIENE
   ============================================================================ */
nodeStep("P1-Hygiene", "Generated C/BASIC data files current", "tools/gen_data.js", ["--check"]);
nodeStep("P1-Hygiene", "Generated BASIC declarations current", "tools/gen_decl.js", ["--check"]);
nodeStep("P1-Hygiene", "BASIC identifier keyword collision check", "tools/check_bas_names.js");
nodeStep("P1-Hygiene", "README & module/CLI docs sync check", "tools/check_docs_sync.js");
step("P1-Hygiene", "Zero stray ASCII control characters across repo", function () {
  var bad = [];
  function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
      var p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (d.name !== "tmp" && d.name !== "out" && d.name !== "node_modules" && d.name !== "results" && d.name !== "__pycache__") walk(p);
        return;
      }
      if (!/\.(js|c|h|bas|bi|html|md|txt|bat|json|ps1|sh)$/.test(d.name) && d.name !== "Makefile") return;
      var b = fs.readFileSync(p);
      for (var i = 0; i < b.length; i++) {
        var c = b[i];
        if (c < 32 && c !== 9 && c !== 10 && c !== 13) { bad.push(path.relative(ROOT, p) + " byte " + i + "=" + c); break; }
      }
    });
  }
  walk(ROOT);
  return { status: bad.length ? "FAIL" : "PASS", note: bad.length ? bad.length + " bad files" : "clean", detail: bad.join("\n") };
});

step("P1-NativeBuild", "Build C bare-metal & C89 binaries first (evelyn_metal x64/x86, evelyn_test)", function () {
  var r = process.platform === "win32"
    ? runProc("cmd.exe", ["/c", ".\\build.bat"], path.join(ROOT, "c"))
    : runProc("make", [], path.join(ROOT, "c"));
  return { status: r.code === 0 ? "PASS" : "FAIL", note: "C bare-metal toolchain build", detail: r.code === 0 ? "" : r.out.slice(-3000) };
});

/* ============================================================================
   PHASE 2: ALL CORE + UPGRADE JAVASCRIPT SUITES (30 SUITES)
   ============================================================================ */
var jsSuites = [
  ["Core Evelyn tutor & arithmetic/logic engine", "js/test/test_evelyn.js"],
  ["Layer-streaming & OffsetShelfStore", "js/test/evelyn_stream_tests.js"],
  ["Inkling agent, cascade, driver & ROY3 headers", "js/test/evelyn_inkling_tests.js"],
  ["Memory budget, ClassLRU & adaptive draft", "js/test/evelyn_budget_tests.js"],
  ["MDL accounting, note keep & held-out seal", "js/test/evelyn_mdl_tests.js"],
  ["Cortheon V2 Execution-Verified Parallel Consensus", "js/test/evelyn_consensus_tests.js"],
  ["Skill registry, anchors & visual craft", "js/test/evelyn_skills_tests.js"],
  ["LLM loader, agent & CLI mock server", "js/test/evelyn_llm_tests.js"],
  ["Local code execution runner, agent loop & CLI E2E", "js/test/evelyn_code_exec_tests.js"],
  ["Upgrade suite (visual check, thinking budget, lock)", "js/test/evelyn_upgrade_tests.js"],
  ["Phase 2 ROY3 engine, training & cartridges", "js/test/evelyn_phase2_tests.js"],
  ["Typed-hole coder (Mini-LSP, Best-of-N, surgical)", "js/test/evelyn_hole_coder_tests.js"],
  ["Book cinema (verbatim lock, USFM/OSIS, math gate)", "js/test/evelyn_book_cinema_tests.js"],
  ["Elastic context (paged KV, YaRN)", "js/test/evelyn_elastic_ctx_tests.js"],
  ["MemT native episodic memory", "js/test/evelyn_memt_tests.js"],
  ["Zero-dep .tlora, WebGPU fallback & sidecar", "js/test/evelyn_tlora_tests.js"],
  ["LoRA atomic CRC safety & multi-instance Turbo isolation", "js/test/evelyn_lora_safety_tests.js"],
  ["LFVM closed-enum FSM guard & cast preservation", "js/test/evelyn_lfvm_guard_tests.js"],
  ["LFVM conversational driver E2E", "js/test/evelyn_lfvm_driver_tests.js"],
  ["Capacity-split smoke (card mask, copy, repair)", "js/test/evelyn_capacity_split_tests.js"],
  ["Skills bench runner logging (mock server)", "js/test/evelyn_skills_bench_tests.js"],
  ["Historical skills bench consistency check", "tests/check_bench_results.js", ["results/skills_bench_2026-11-23/results.json"]],
  ["Speed-work parity tests", "js/test/evelyn_fast_tests.js"],
  ["Missing-feature modules (PBR, CircularEP, MeMo, shield)", "js/test/evelyn_missing_features_tests.js"],
  ["Inference roofline, PagedKV & AI gateway", "js/test/test_infer_gateway.js"],
  ["Magnitude + Overmind loop", "js/test/test_magnitude_overmind.js"],
  ["Gate 1 audit fixes (trainLoops KV, WASM pin, MemT, Qwen)", "js/test/evelyn_audit_fixes_tests.js"],
  ["Coding-fix suite (Hygiene, Copilot, TokenGovernor, SceneIR/WebIR)", "js/test/evelyn_coding_fix_tests.js"],
  ["Omega paradigms (Optics, PDA, TRM, Levin, Continuum, Huxley)", "js/test/evelyn_omega_tests.js"],
  ["TinyForge evolution, LoRA numerical grad & gated rollback", "js/test/evelyn_tinyforge_tests.js"],
  ["Evelyn vNext Wake-Sleep neuro-symbolic synthesis & E-Graph", "js/test/evelyn_vnext_verify.js"],
  ["Yokoi Synergy Phases 1-4 (MoE, BITCOS, PackHub, HierPaint, Pxl1)", "js/test/evelyn_yokoi_synergy_tests.js"],
  ["Local RSI Looper (Banach LOOPX, TLRA v2 loopControl, SelfWrite)", "js/test/evelyn_rsi_looper_tests.js"],
  ["Sovereign 120-feature architecture & Audit Passes 1-4", "js/test/verify_all_120_features.js"],
  ["Sovereign 16-concept micro-to-macro progressive ladder", "js/test/test_concepts_micro_to_macro.js"],
  ["Trinity 10,000-seed differential LUT, Kaizo/Candor/Evelyn & C parity", "js/test/test_trinity_exhaustive.js"],
  ["Tangible outputs & 1.0-10.0 capability scorecard", "js/test/test_tangible_outputs_1to10.js"],
  ["Sovereign Ark extended stress, 80-scene 3D & Path B daemon parity", "js/test/test_sovereign_ark_extended.js"],
  ["ContinualEchoTrainer, x86 32-bit Metal, RSI .tlora & Universe DSP", "js/test/evelyn_continual_and_upgrades_tests.js"],
  ["Evelyn quick benchmark parity (sections 1,2,4,5,6)", "tests/bench_evelyn.js", ["--quick", "--only=1,2,4,5,6"]]
];
for (var ji = 0; ji < jsSuites.length; ji++) {
  nodeStep("P2-JS", jsSuites[ji][0], jsSuites[ji][1], jsSuites[ji][2] || []);
}

/* ============================================================================
   PHASE 3: NATIVE C BUILD, BARE-METAL x64/x86, BASIC & CONFORMANCE
   ============================================================================ */
step("P3-Native", "C edition unit tests (c/out/evelyn_test)", function () {
  var exe = path.join(ROOT, "c", "out", "evelyn_test" + EXE);
  if (!fs.existsSync(exe)) return { status: "SKIP", note: "not built" };
  var r = runProc(exe, []);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: extractNote(r.out), detail: r.code === 0 ? "" : r.out };
});
nodeStep("P3-Native", "Bare-Metal Silicon Chameleon x64 (CPUID, raw x86 hex, daemon, fallback)", "tests/test_roy3_metal.js");
step("P3-Native", "Bare-Metal C/ASM mirror-ternary, Banach & TLRA v2 unit tests (evelyn_metal_test)", function () {
  var exe = path.join(ROOT, "c", "out", "evelyn_metal_test" + EXE);
  if (!fs.existsSync(exe)) return { status: "SKIP", note: "not built" };
  var r = runProc(exe, []);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: extractNote(r.out), detail: r.code === 0 ? "" : r.out };
});
nodeStep("P3-Native", "QBI BASIC interpreter suite", "tests/test_qbi.js");
nodeStep("P3-Native", "Cross-edition conformance (JS <-> C <-> BASIC)", "tests/run_conformance.js");
nodeStep("P3-Native", "Command-line binaries & flags", "tests/test_clis.js");

/* ============================================================================
   PHASE 4: ALL 28 CALDARIUM SUITES + MASTER RUNNER + CHUM LINKS
   ============================================================================ */
nodeStep("P4-Caldarium", "Caldarium 28-suite master runner (includes Evelyn3D)", "caldarium/evelyn_run_all_tests.js", [], path.join(ROOT, "caldarium"));
nodeStep("P4-Caldarium", "Evelyn3D software rasterizer, OBJ codec, Z-buffer & Raycaster25D", "caldarium/evelyn_3d_tests.js", [], path.join(ROOT, "caldarium"));
if (fs.existsSync(path.join(ATLAN, "CharacterDatabase", "database", "characters.json"))) {
  nodeStep("P4-Caldarium", "CharacterDatabase chum species sync", "tools/gen_chums.js", ["--check"]);
}
if (fs.existsSync(path.join(ATLAN, "BocaDeAmourGame_2026-11-21", "tools", "test_chums_link.js"))) {
  nodeStep("P4-Caldarium", "Scar Brand (BocaDeAmourGame) chum link", path.join(ATLAN, "BocaDeAmourGame_2026-11-21", "tools", "test_chums_link.js"), [], path.join(ATLAN, "BocaDeAmourGame_2026-11-21", "tools"));
}

/* ============================================================================
   PHASE 5: PYTHON TRAINERS, MULTI-TOKEN JS<->PY PARITY & INKBLOT RECIPE
   ============================================================================ */
pyStep("P5-Python", "PyTorch <-> Engine TNY2/ROY3 binary parity", "tests/check_tny2_parity.py");
pyStep("P5-Python", "Python trainer smoke (BitDistill KL, FIM, Continual ROY3, LoRA shuffle)", "tools/test_trainers_smoke.py");
pyStep("P5-Python", "Inkblot-2-mini mixed-precision GGUF tensor preservation recipe", "tools/prepare_inkblot_gguf.py", ["--print-recipe"]);
step("P5-Python", "16-token JS <-> Python parity on real evelyn_coding_echo_micro.roy3", function () {
  var mp = path.join(ROOT, "models", "evelyn_coding_echo_micro.roy3");
  if (!fs.existsSync(mp)) return { status: "SKIP", note: "micro.roy3 absent" };
  var outJ = path.join(os.tmpdir(), "evl_master_parity16.json");
  var r = runProc(NODE, [path.join(ROOT, "tools", "test_parity_multitoken.mjs"), mp, "--out", outJ]);
  try { fs.unlinkSync(outJ); } catch (e) {}
  return { status: r.code === 0 ? "PASS" : "FAIL", note: extractNote(r.out), detail: r.code === 0 ? "" : r.out };
});

/* ============================================================================
   PHASE 6: REAL LOCAL .ROY3 MULTI-DOMAIN TANGIBLE PHYSICAL WORK PROOF GATE
   ============================================================================ */
var web3dFull = "G:\\EvelynSmoke\\models\\runpod_web3d_gate\\polish_full.roy3";
var web3dMicro = "G:\\EvelynSmoke\\models\\runpod_web3d_gate\\polish_micro.roy3";
var ladder10Full = "G:\\EvelynSmoke\\models\\runpod_web3d_gate\\test2_ladder10_full.roy3";
var ladder10Micro = "G:\\EvelynSmoke\\models\\runpod_web3d_gate\\test2_ladder10_micro.roy3";
var web3dVocab = path.join(ROOT, "data", "coding_corpus", "sovereign_web3d_vocab.json");

if (fs.existsSync(web3dFull) && fs.existsSync(web3dVocab)) {
  nodeStep("P6-Tangible", "5-Domain Tangible Physical Work Gate (Full .roy3 -> Web, 2x Three.js, JS, Math, WAV)",
    "tools/prove_tangible_work_gate.js",
    [web3dFull, path.join(ROOT, "results", "tangible_proof_local_full"), web3dVocab]);
}
if (fs.existsSync(web3dMicro) && fs.existsSync(web3dVocab)) {
  nodeStep("P6-Tangible", "5-Domain Tangible Physical Work Gate (Matryoshka Micro .roy3)",
    "tools/prove_tangible_work_gate.js",
    [web3dMicro, path.join(ROOT, "results", "tangible_proof_local_micro"), web3dVocab]);
}

/* ============================================================================
   PHASE 7: EXHAUSTIVE THREE.JS SUITES (24-SUITE EXPANDED + L1..L10 + CALDERAWORLD)
   ============================================================================ */
nodeStep("P7-ThreeJS", "Evelyn 24-Suite Expanded Three.js r187 Mega-Suite (Core 1-6 + New T07-T24)", "tests/test_threejs_expanded_local.js");

var lFull = fs.existsSync(ladder10Full) ? ladder10Full : (fs.existsSync(web3dFull) ? web3dFull : null);
var lMicro = fs.existsSync(ladder10Micro) ? ladder10Micro : (fs.existsSync(web3dMicro) ? web3dMicro : null);
if (lFull && lMicro && fs.existsSync(web3dVocab)) {
  step("P7-ThreeJS", "Progressive Three.js L1..L10 Model Generation Ladder (Full + Micro .roy3)", function () {
    var outDir = path.join(ROOT, "results", "threejs_ladder_local");
    var r = runProc(NODE, [path.join(ROOT, "tools", "run_threejs_1_to_10_benchmark.js"), lFull, lMicro, outDir, web3dVocab]);
    var repFile = path.join(outDir, "threejs_1_to_10_report.json");
    var rep = fs.existsSync(repFile) ? JSON.parse(fs.readFileSync(repFile, "utf8")) : null;
    var ok = r.code === 0 && rep && rep.full && rep.full.passedLevels >= 9;
    return {
      status: ok ? "PASS" : "FAIL",
      note: rep ? ("Full " + rep.full.passedLevels + "/10, Micro " + rep.micro.passedLevels + "/10 (" + rep.micro.avgTokPerSec + " tok/s)") : extractNote(r.out),
      detail: ok ? "" : r.out.slice(-3000)
    };
  });
}

var calderaDir = path.join(ATLAN, "CalderaWorld_2026-10-24");
var calderaThreeTests = [
  ["CalderaWorld Three.js raycam K01-K09 camera guard", "tools/test_camguard.mjs"],
  ["CalderaWorld Three.js dual-camera framecheck", "tools/test_framecheck.mjs"],
  ["CalderaWorld Three.js 16:9 & 9:16 orientation D01-D06", "tools/test_orientation.mjs"],
  ["CalderaWorld Three.js 137-move camera rig catalog", "tools/test_cameramoves.mjs"],
  ["CalderaWorld Three.js shotsheet & craft scorer", "tools/test_shotsheet.mjs"],
  ["CalderaWorld Three.js showkit & episode timeline", "tools/test_showkit.mjs"],
  ["CalderaWorld Three.js pace gate", "tools/test_pace_check.mjs"],
  ["CalderaWorld Three.js opening shot audit", "tools/test_opening_audit.mjs"],
  ["CalderaWorld Three.js looper judge scorer", "tools/test_judge.mjs"],
  ["CalderaWorld Three.js potato/low/mid/high device tiers", "tools/test_tiers.mjs"],
  ["CalderaWorld Three.js cluster LOD (clod)", "tools/test_clod.mjs"],
  ["CalderaWorld Three.js voxel vegetation (voxveg)", "tools/test_voxveg.mjs"],
  ["CalderaWorld Three.js JONSWAP ocean & water", "tools/test_water_ocean.mjs"],
  ["CalderaWorld Three.js subsurface skin profile (SSS)", "tools/test_sss_profile.mjs"],
  ["CalderaWorld Three.js cloth simulation", "tools/test_clothsim.mjs"],
  ["CalderaWorld Three.js core Rust/JS WASM parity", "tools/test_core_wasm.mjs"]
];
if (fs.existsSync(calderaDir)) {
  for (var ci = 0; ci < calderaThreeTests.length; ci++) {
    nodeStep("P7-ThreeJS", calderaThreeTests[ci][0], path.join(calderaDir, calderaThreeTests[ci][1]), [], calderaDir);
  }
}

/* ============================================================================
   PHASE 8: REAL LOCAL BROWSER & WEBGL GPU SUITES (BRAVE + PLAYWRIGHT OFFLINE)
   ============================================================================ */
pyStep("P8-Browser", "Evelyn index.html over file:// + Model Agent tab + 3s infinite-loop breaker", "tests/check_gui_llm_browser.py", [], ROOT, 300000);
pyStep("P8-Browser", "Caldarium 26 browser suites, Concourse, Chum Loft, Lab 3D & IndexedDB", "tests/check_caldarium_browser.py", [], ROOT, 300000);
pyStep("P8-Browser", "Three.js WebGL GPU pixel, animation & orbit verification (L1..L15 + Tangible + JS pages)", "tests/check_threejs_webgl_browser.py", [], ROOT, 300000);

/* ============================================================================
   SUMMARY & REPORT PERSISTENCE
   ============================================================================ */
var totalMs = Date.now() - tStartAll;
var nPass = results.filter(function (r) { return r.status === "PASS"; }).length;
var nFail = results.filter(function (r) { return r.status === "FAIL"; }).length;
var nSkip = results.filter(function (r) { return r.status === "SKIP"; }).length;

var outReportDir = path.join(ROOT, "results");
fs.mkdirSync(outReportDir, { recursive: true });
var reportPath = path.join(outReportDir, "full_local_system_test_report.json");
fs.writeFileSync(reportPath, JSON.stringify({
  timestamp: new Date().toISOString(),
  totalSteps: results.length,
  passed: nPass,
  failed: nFail,
  skipped: nSkip,
  totalSeconds: Number((totalMs / 1000).toFixed(2)),
  results: results
}, null, 2), "utf8");

console.log("\n================================================================================");
console.log("  FINAL SUMMARY: " + nPass + " PASSED, " + nFail + " FAILED, " + nSkip + " SKIPPED  (" + (totalMs / 1000).toFixed(1) + " s)");
console.log("  Report written to: " + reportPath);
console.log("================================================================================");
process.exit(nFail ? 1 : 0);
