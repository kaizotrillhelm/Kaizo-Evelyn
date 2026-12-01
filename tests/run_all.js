/* run_all.js - every test of the three editions, one summary.
   node tests/run_all.js [--no-build]
   Steps: generated files current, BASIC names, stray control characters, JS unit tests, BASIC interpreter tests,
   C build and unit tests, cross-edition conformance, command line programs. */
"use strict";
var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var NODE = process.execPath;
var EXE = process.platform === "win32" ? ".exe" : "";
var noBuild = process.argv.indexOf("--no-build") >= 0;
var results = [];

function step(name, fn) {
  process.stdout.write(("  " + name + " ...").padEnd(46));
  var t0 = Date.now(), r;
  try { r = fn(); } catch (e) { r = { status: "FAIL", note: String(e.message || e) }; }
  var ms = Date.now() - t0;
  console.log(r.status + (r.note ? "  " + r.note : "") + "  (" + ms + " ms)");
  results.push({ name: name, status: r.status, detail: r.detail });
  if (r.status === "FAIL" && r.detail) console.log(r.detail.split("\n").map(function (l) { return "      " + l; }).join("\n"));
}

function run(cmd, args, cwd) {
  var r = cp.spawnSync(cmd, args, { cwd: cwd || ROOT, encoding: "latin1", maxBuffer: 256 * 1024 * 1024, shell: false });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || ""), error: r.error };
}

function node(script, args) {
  var r = run(NODE, [path.join(ROOT, script)].concat(args || []));
  var last = r.out.trim().split("\n").filter(function (l) { return /\d+ passed|agree|current|collides/.test(l); }).pop() || "";
  return { status: r.code === 0 ? "PASS" : "FAIL", note: last.trim(), detail: r.code === 0 ? "" : r.out.slice(-3000) };
}

function controlCharScan() {
  var bad = [];
  function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
      var p = path.join(dir, d.name);
      if (d.isDirectory()) { if (d.name !== "tmp" && d.name !== "out" && d.name !== "node_modules" && d.name !== "results" && d.name !== "__pycache__") walk(p); return; }
      if (!/\.(js|c|h|bas|bi|html|md|txt|bat|json|ps1|sh)$/.test(d.name) && d.name !== "Makefile") return;
      var b = fs.readFileSync(p);
      for (var i = 0; i < b.length; i++) {
        var c = b[i];
        if (c < 32 && c !== 9 && c !== 10 && c !== 13) { bad.push(path.relative(ROOT, p) + " byte " + i + " = " + c); break; }
      }
    });
  }
  walk(ROOT);
  return { status: bad.length ? "FAIL" : "PASS", detail: bad.join("\n") };
}

console.log("Evelyn tests");
step("generated data files are current", function () { return node("tools/gen_data.js", ["--check"]); });
step("generated BASIC declarations are current", function () { return node("tools/gen_decl.js", ["--check"]); });
step("BASIC names avoid keywords", function () { return node("tools/check_bas_names.js"); });
step("no stray control characters", controlCharScan);

var cBuilt = fs.existsSync(path.join(ROOT, "c", "out", "evelyn_test" + EXE)) &&
             fs.existsSync(path.join(ROOT, "c", "out", "evelyn_metal" + EXE));
step("C build (bare-metal ROY3 + C89 edition)", function () {
  if (noBuild && cBuilt) return { status: "SKIP", note: "--no-build, using the existing build" };
  var r;
  if (process.platform === "win32") r = run("cmd.exe", ["/c", ".\\build.bat"], path.join(ROOT, "c"));
  else r = run("make", [], path.join(ROOT, "c"));
  if (r.error || (r.code !== 0 && /not found|not recognized|No such file|cannot find/i.test(r.out + (r.error || "")))) return { status: "SKIP", note: "no C compiler found" };
  cBuilt = r.code === 0;
  return { status: r.code === 0 ? "PASS" : "FAIL", detail: r.code === 0 ? "" : r.out.slice(-3000) };
});

step("JavaScript unit tests", function () { return node("js/test/test_evelyn.js"); });
step("JavaScript layer-streaming tests", function () { return node("js/test/evelyn_stream_tests.js"); });
step("JavaScript Inkling agent, cascade, driver and ROY3 header tests", function () { return node("js/test/evelyn_inkling_tests.js"); });
step("JavaScript memory-budget, ClassLRU, streaming emb and adaptive draft tests", function () { return node("js/test/evelyn_budget_tests.js"); });
step("JavaScript MDL accounting (note keep, niche, prequential faults, held-out seal)", function () { return node("js/test/evelyn_mdl_tests.js"); });
step("JavaScript execution-verified parallel consensus (ExactRat, Wave-1 abort, SpecVerify, Guard, Rescue)", function () { return node("js/test/evelyn_consensus_tests.js"); });
step("trained-model file: torch and the engine agree (skips without torch)", function () {
  var r = run("python", [path.join(ROOT, "tests", "check_tny2_parity.py")]);
  var skipped = /SKIPPED/.test(r.out);
  return { status: r.code === 0 ? (skipped ? "SKIP" : "PASS") : "FAIL", note: r.out.trim().split("\n").pop(), detail: r.code === 0 ? "" : r.out.slice(-2000) };
});
step("JavaScript registry, skills and visual-check tests", function () { return node("js/test/evelyn_skills_tests.js"); });
step("JavaScript model loader, agent and command-line tests (mock server)", function () { return node("js/test/evelyn_llm_tests.js"); });
step("JavaScript local code execution runner, agent loop and CLI tests", function () { return node("js/test/evelyn_code_exec_tests.js"); });
step("JavaScript upgrade tests: visual check, skill anchors, thinking budget, rotating lock", function () { return node("js/test/evelyn_upgrade_tests.js"); });
step("JavaScript phase 2 tests: own training, ROY3 engine, disk shelves, cartridges", function () { return node("js/test/evelyn_phase2_tests.js"); });
step("Typed-hole coder: Mini-LSP, Best-of-N, surgical repair, .tlora swap", function () { return node("js/test/evelyn_hole_coder_tests.js"); });
step("Book cinema: verbatim lock, USFM/OSIS, parent math gate", function () { return node("js/test/evelyn_book_cinema_tests.js"); });
step("Book film planner: speech, speakers, places, cuts", function () { return node("js/test/evelyn_book_film_tests.js"); });
step("Elastic context: auto/manual planner, paged KV, YaRN", function () { return node("js/test/evelyn_elastic_ctx_tests.js"); });
step("MemT native memory tests", function () { return node("js/test/evelyn_memt_tests.js"); });
step("Docs stay in sync with modules and CLI commands", function () { return node("tools/check_docs_sync.js"); });
step("JavaScript zero-dependency .tlora, WebGPU fallback and corpus sidecar", function () { return node("js/test/evelyn_tlora_tests.js"); });
step("LFVM driver LoRAs: conversational tool use E2E (skips without cartridges)", function () { return node("js/test/evelyn_lfvm_driver_tests.js"); });
step("JavaScript capacity-split smoke (card mask, copy pairs, repair strategy)", function () { return node("js/test/evelyn_capacity_split_tests.js"); });
step("skills bench runner: what it logs (mock server)", function () { return node("js/test/evelyn_skills_bench_tests.js"); });
step("skills bench results.json of 2026-11-23 is consistent", function () { return node("tests/check_bench_results.js", ["results/skills_bench_2026-11-23/results.json"]); });
step("JavaScript speed-work parity tests", function () { return node("js/test/evelyn_fast_tests.js"); });
step("JavaScript missing-feature modules (GPU kit, PBR, CircularEP, MeMo, hotpath, shield)", function () { return node("js/test/evelyn_missing_features_tests.js"); });
step("JavaScript inference engine and AI gateway (KV/Roofline, PagedKV, FinOps, semantic cache)", function () { return node("js/test/test_infer_gateway.js"); });
step("JavaScript Magnitude + Overmind loop (driver, drafter, traces, improve, activation, admission)", function () { return node("js/test/test_magnitude_overmind.js"); });
step("JavaScript RSI Looper (Banach LOOPX, setInferenceLoops, TLRA loopControl, Inkblot, Py parity)", function () { return node("js/test/evelyn_rsi_looper_tests.js"); });
step("Sovereign 120-feature architecture, Audit Passes 1-4, FEC/Mesh/Cluster", function () { return node("js/test/verify_all_120_features.js"); });
step("Sovereign 16-concept micro-to-macro ladder", function () { return node("js/test/test_concepts_micro_to_macro.js"); });
step("Trinity 10,000-seed differential LUT, Kaizo/Candor/Evelyn & C parity", function () { return node("js/test/test_trinity_exhaustive.js"); });
step("Tangible outputs & 1.0-10.0 capability scorecard", function () { return node("js/test/test_tangible_outputs_1to10.js"); });
step("Sovereign Ark extended stress, 80-scene 3D & Path B daemon parity", function () { return node("js/test/test_sovereign_ark_extended.js"); });
step("OmniLink universal USB/Serial/Parallel/IR/Radio vape salvage & USB patchbay", function () { return node("js/test/test_omnilink_bridge.js"); });
step("PhoneBorg e-waste Android/TV assimilator, RssAnon/bandwidth, 1-token Quartet router & epoch ring", function () { return node("js/test/test_phoneborg_ark.js"); });
step("KaizOS shell-first Termux/Android CLI, touch keyboard Extra Keys, GPU/dpkg & Android 10+ guards", function () { return node("js/test/test_kaizos_shell.js"); });
step("Seed-driven synthetic data forge & adaptive own/stronger GPU planner", function () { return node("js/test/evelyn_synth_data_tests.js"); });
step("Multi-core CPU + multi-GPU Evelyn massive fleet & 3-mode specialist interaction", function () { return node("js/test/evelyn_multi_device_agent_tests.js"); });
step("Matrix Chat GUI state, topology max-context math & localhost telemetry bridge", function () { return node("js/test/evelyn_matrix_gui_tests.js"); });
step("benchmark suite runs and agrees with the old code (quick)", function () {
  var r = run(NODE, [path.join(ROOT, "tests", "bench_evelyn.js"), "--quick", "--only=1,2,4,5"]);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: "sections 1, 2, 4, 5", detail: r.code === 0 ? "" : r.out.slice(-3000) };
});
step("BASIC interpreter tests", function () { return node("tests/test_qbi.js"); });
step("C unit tests", function () {
  var exe = path.join(ROOT, "c", "out", "evelyn_test" + EXE);
  if (!fs.existsSync(exe)) return { status: "SKIP", note: "C edition not built" };
  var r = run(exe, []);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: r.out.trim().split("\n").pop(), detail: r.code === 0 ? "" : r.out };
});
step("Bare-metal ROY3 Silicon Chameleon (CPUID, raw x86 hex JIT, Q15/F32 parity, 127.0.0.1 daemon)", function () {
  return node("tests/test_roy3_metal.js");
});
step("Bare-metal C/ASM mirror-ternary, Banach & TLRA v2 unit tests", function () {
  var exe = path.join(ROOT, "c", "out", "evelyn_metal_test" + EXE);
  if (!fs.existsSync(exe)) return { status: "SKIP", note: "evelyn_metal_test not built" };
  var r = run(exe, []);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: r.out.trim().split("\n").pop(), detail: r.code === 0 ? "" : r.out };
});
step("cross-edition conformance", function () {
  var r = run(NODE, [path.join(ROOT, "tests", "run_conformance.js")]);
  var skipped = /\[c\] skipped/.test(r.out);
  var summary = r.out.trim().split("\n").filter(function (l) { return /^\[(c|basic|basic-fbc)\] OK/.test(l); }).map(function (l) { return l.replace(/ output lines match.*/, "").replace("OK  ", ""); }).join(", ");
  return { status: r.code === 0 ? "PASS" : "FAIL", note: (summary ? "agree: js, " + summary : "") + (skipped ? " (C skipped)" : ""), detail: r.code === 0 ? "" : r.out.slice(-4000) };
});
step("command line programs", function () { return node("tests/test_clis.js"); });

/* The CALDARIUM stack (caldarium/): concourse, 78 cartridges, adaptive evolution, doctor, guard, director, frontier,
   robotics, sentinel, charter and the Chum Loft (Echoes and DritchChums). Each suite runs in its own process. */
step("chum species data is current", function () {
  var db = path.resolve(ROOT, "..", "CharacterDatabase", "database", "characters.json");
  if (!fs.existsSync(db)) return { status: "SKIP", note: "CharacterDatabase not found" };
  return node("tools/gen_chums.js", ["--check"]);
});
/* Round 2 (the 2236 export) added the retro-game, asset, 3D, code and paper-boost suites below. */
["evelyn_tests", "evelyn_doctor_tests", "evelyn_suite_tests", "evelyn_director_voice_tests", "evelyn_frontier_tests",
 "evelyn_robotics_tests", "evelyn_fuzz_tests", "evelyn_charter_tests", "evelyn_chums_tests",
 "evelyn_game_xray_tests", "evelyn_game_xray_gen6_tests", "evelyn_asset_studio_tests", "evelyn_3d_tests",
 "evelyn_code_forge_tests", "evelyn_turbo_tests", "evelyn_hybrid_rag_tests", "evelyn_code_power_tests",
 "evelyn_lang_core_tests", "evelyn_manual_compiler_tests", "evelyn_paper_boost_tests", "evelyn_paper_boost2_tests",
 "evelyn_paper_boost3_tests", "evelyn_paper_boost4_tests", "evelyn_window_engine_tests", "evelyn_late2026_tests", "evelyn_agent_os_tests",
 "evelyn_sovereign_local_tests", "evelyn_bookgames_tests"].forEach(function (name) {
  step("caldarium: " + name.replace("evelyn_", ""), function () {
    var r = run(NODE, [path.join(ROOT, "caldarium", name + ".js")], path.join(ROOT, "caldarium"));
    var lines = r.out.split("\n");
    var summary = lines.filter(function (l) { return /\d+ passed/.test(l); }).pop() || "";
    return { status: r.code === 0 ? "PASS" : "FAIL", note: summary.replace(/=/g, "").trim(), detail: r.code === 0 ? "" : r.out.slice(-3000) };
  });
});
step("caldarium: the chat's own master runner (28 suites)", function () {
  var r = run(NODE, [path.join(ROOT, "caldarium", "evelyn_run_all_tests.js")], path.join(ROOT, "caldarium"));
  var line = r.out.split("\n").filter(function (l) { return /TOTAL:/.test(l); }).pop() || "";
  var ok = r.code === 0 && /28 passed, 0 failed, 0 missing/.test(line);
  return { status: ok ? "PASS" : "FAIL", note: line.replace(/=/g, "").trim(), detail: ok ? "" : r.out.slice(-3000) };
});
step("Scar Brand game chum data is current", function () {
  var game = path.resolve(ROOT, "..", "BocaDeAmourGame_2026-11-21", "tools", "test_chums_link.js");
  if (!fs.existsSync(game)) return { status: "SKIP", note: "BocaDeAmourGame not found" };
  var r = run(NODE, [game], path.dirname(game));
  var last = r.out.split("\n").filter(function (l) { return /\d+ passed/.test(l); }).pop() || "";
  return { status: r.code === 0 ? "PASS" : "FAIL", note: last.replace(/=/g, "").trim(), detail: r.code === 0 ? "" : r.out.slice(-3000) };
});
step("index.html from a file, with the model agent tab (real Brave)", function () {
  var brave = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
  if (!fs.existsSync(brave)) return { status: "SKIP", note: "Brave not found" };
  var probe = run("python", ["-c", "from playwright.sync_api import sync_playwright"]);
  if (probe.code !== 0) return { status: "SKIP", note: "Playwright for Python not installed" };
  var rr = cp.spawnSync("python", [path.join(ROOT, "tests", "check_gui_llm_browser.py")], { cwd: ROOT, encoding: "latin1", timeout: 300000 });
  var r = { code: rr.status === null ? 124 : rr.status, out: (rr.stdout || "") + (rr.stderr || "") };
  return { status: r.code === 0 ? "PASS" : "FAIL", note: r.out.trim().split("\n").filter(function (l) { return /passed/.test(l); }).pop() || "", detail: r.code === 0 ? "" : r.out.slice(-3000) };
});
step("caldarium: real browser (Brave)", function () {
  var brave = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
  if (!fs.existsSync(brave)) return { status: "SKIP", note: "Brave not found" };
  var probe = run("python", ["-c", "from playwright.sync_api import sync_playwright"]);
  if (probe.code !== 0) return { status: "SKIP", note: "Playwright for Python not installed" };
  var r = run("python", [path.join(ROOT, "tests", "check_caldarium_browser.py")]);
  return { status: r.code === 0 ? "PASS" : "FAIL", note: r.out.trim().split("\n").pop(), detail: r.code === 0 ? "" : r.out.slice(-3000) };
});

step("Kaizo Omega 12-Core Suite (28 JS modules, 23 C99 binaries, portable HTML & 31 landmine guards)", function () {
  return node("kaizo_suite/run_all_kaizo_tests.js");
});

var failed = results.filter(function (r) { return r.status === "FAIL"; }).length;
var skipped = results.filter(function (r) { return r.status === "SKIP"; }).length;
console.log(failed ? "\n" + failed + " step(s) FAILED" : "\nAll steps passed" + (skipped ? " (" + skipped + " skipped)" : ""));
process.exit(failed ? 1 : 0);
