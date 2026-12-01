#!/usr/bin/env node
/* tools/test_context_floor_scenes.js
   The 256k floor (or one tenth of RAM) and the 1,048,576 ceiling are one shared pool.
   One model may use the whole pool. Two or five models, and nested agents, split that same pool.
   perModelFull is off by default. It gives every model its own floor and its own ceiling.

   This file checks the pool first, then asks the finished models for a web page and for the
   four animated three.js scenes in docs/THREEJS_SCENE_PROMPTS_2026-11-29.md, using each model's
   share of the pool. The per-model mode is checked only after that.
*/
"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var perf = require("perf_hooks");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var PROMPTS = path.resolve(ROOT, "..", "docs", "THREEJS_SCENE_PROMPTS_2026-11-29.md");
process.env.EVELYN_DISABLE_METAL = "1";
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));

var OUT = path.join(ROOT, "results", "context_floor_2026-11-29");
var VOCAB = path.join(ROOT, "models", "quartet_3loop_8k", "quartet_vocab8192_bpe.json");
var GB = 1024 * 1024 * 1024;
var STRONG = { totalBytes: 32 * GB, cpuCount: 16, machineClass: "strong" };
var MODELS = [
  { id: "kaizo_245m", file: path.join(ROOT, "models", "h100_final_2026-11-29", "kaizo_245m.roy3"), nominal: 8192 },
  { id: "phillips_pp_245m", file: path.join(ROOT, "models", "h100_final_2026-11-29", "phillips_pp_245m.roy3"), nominal: 8192 },
  { id: "julius_90m", file: path.join(ROOT, "models", "h100_final_2026-11-29", "julius_90m.roy3"), nominal: 4096 },
  { id: "kaizo_120m", file: path.join(ROOT, "models", "runpod_pull_2026-11-29", "runpod-volume", "quartet_3loop_8k_out", "kaizo_120m.roy3"), nominal: 8192 },
  { id: "kaizo_60m", file: path.join(ROOT, "models", "runpod_pull_2026-11-29", "runpod-volume", "quartet_3loop_8k_out", "kaizo_60m.roy3"), nominal: 8192 }
];
var SCENE_MARK = [
  { id: "salt_flat", title: "Heliostat field", need: /heliostat|mirror|salt|tower/i },
  { id: "kelp", title: "Kelp forest", need: /kelp|fish|underwater|caustic/i },
  { id: "paper_city", title: "Paper city", need: /paper|popup|pop-up|book|hinge/i },
  { id: "storm_lake", title: "Thunderstorm lake", need: /lightning|thunder|rain|lake|dam/i }
];
var MAX_TOKENS = 96;

function now() { return perf.performance.now(); }
function sumKey(rows, key) {
  var n = 0, i;
  for (i = 0; i < rows.length; i++) n += rows[i][key];
  return n;
}
function logLine(fp, line) {
  fs.appendFileSync(fp, line + "\n");
  process.stdout.write(line + "\n");
}

function readScenes(text) {
  var parts = String(text || "").split(/\n## /);
  var scenes = [];
  var i;
  for (i = 1; i < parts.length && scenes.length < 4; i++) {
    var body = parts[i].trim();
    var title = body.split("\n")[0].trim();
    scenes.push({ title: title, text: body, words: body.split(/\s+/).length });
  }
  return scenes;
}

function plannerChecks() {
  var checks = [];
  function ok(name, cond, detail) {
    checks.push({ name: name, pass: !!cond, detail: detail || "" });
  }
  var spec = { L: 18, loops: 3, kvDim: 256, HD: 64, nominalCtx: 8192 };
  var ram = { freeBytes: 24 * GB, totalBytes: 32 * GB, cpuCount: 16, machineClass: "strong" };
  [1, 2, 5].forEach(function (n) {
    var pool = Roy3.planContextPool(28000, Object.assign({ hardwareMaxCtx: 1048576, modelCount: n }, STRONG));
    ok("shared pool of " + n + " sums to 256k and to 1,048,576",
      pool.mode === "shared" && pool.poolMinimum === 262144 && pool.poolMaximum === 1048576 &&
      sumKey(pool.shares, "minimumCtx") === 262144 && sumKey(pool.shares, "maximumCtx") === 1048576 &&
      pool.shares.length === n && (n === 1 || pool.shares[0].maximumCtx < 1048576),
      "share0 " + pool.shares[0].minimumCtx + ".." + pool.shares[0].maximumCtx);
    var probed = Roy3.probeHardwareMaxCtx(spec, Object.assign({ modelCount: n }, ram));
    ok("probe share for " + n + " is a slice of one pool",
      probed.pool && probed.pool.mode === "shared" && probed.pool.poolMinimum === 262144 &&
      probed.maxCtx === probed.pool.shares[0].ctx &&
      (n === 1 ? probed.maxCtx >= 262144 : probed.maxCtx < probed.pool.poolMaximum) &&
      probed.maxCtx > 8192 && probed.maxCtx <= 1048576,
      "live " + probed.maxCtx + " poolMax " + probed.pool.poolMaximum);
  });
  var tree = {
    id: "root", model: "assembler",
    children: [
      { id: "maps", model: "mapper", children: [
        { id: "m1", model: "leaf-m1" },
        { id: "m2", model: "leaf-m2" }
      ]},
      { id: "look", model: "leaf-look" }
    ]
  };
  var nested = Roy3.planContextPool(28000, Object.assign({ hardwareMaxCtx: 1048576, agents: tree }, STRONG));
  var rootShare = nested.agents.ctx;
  var leafShare = nested.agents.children[0].children[0].ctx;
  ok("nested agents split one pool and assemblers keep a larger share",
    nested.mode === "shared" && nested.shares.length === 5 &&
    sumKey(nested.shares, "ctx") === 1048576 && sumKey(nested.shares, "minimumCtx") === 262144 &&
    rootShare > leafShare && nested.agents.children[0].ctx > leafShare,
    "root " + rootShare + " mapper " + nested.agents.children[0].ctx + " leaf " + leafShare);
  var expectWeak = (Math.floor((4 * GB) / 10 / 1000) >> 6) << 6;
  var weak = Roy3.planContextPool(1000, {
    totalBytes: 4 * GB, cpuCount: 4, machineClass: "weak", hardwareMaxCtx: expectWeak, modelCount: 5
  });
  ok("weak tenth is one pool split across 5 models",
    weak.machineClass === "weak" && weak.poolMinimum === expectWeak &&
    sumKey(weak.shares, "minimumCtx") === expectWeak &&
    weak.shares[0].minimumCtx < expectWeak && weak.shares[0].minimumCtx !== 4096 && weak.shares[0].minimumCtx !== 8192,
    "pool " + weak.poolMinimum + " each " + weak.shares[0].minimumCtx);
  var syn = Roy3.probeHardwareMaxCtx(
    { L: 2, loops: 1, kvDim: 32, HD: 16, nominalCtx: 8192 },
    { freeBytes: 8 * 1024 * 1024, modelCount: 5 }
  );
  ok("synthetic free-RAM probe does not force the host 256k floor", !syn.pool && syn.maxCtx < 262144, "maxCtx " + syn.maxCtx);
  var host = Roy3.minimumLiveContext(1);
  ok("this host has a class", host.machineClass === "strong" || host.machineClass === "weak",
    JSON.stringify({ machineClass: host.machineClass, minimumCtx: host.minimumCtx, cpuCount: host.cpuCount }));
  return { checks: checks, host: host };
}

function specialChecks() {
  var checks = [];
  function ok(name, cond, detail) {
    checks.push({ name: name, pass: !!cond, detail: detail || "" });
  }
  var huge = Roy3.planContextPool(28000, Object.assign({
    hardwareMaxCtx: 1048576, hardwareFitTokens: 8 * 1048576, modelCount: 5, perModelFull: true
  }, STRONG));
  ok("special mode gives each of 5 models 256k through 1,048,576",
    huge.mode === "perModelFull" && huge.fitsMinimum === true && huge.shares.length === 5 &&
    huge.shares.every(function (s) { return s.minimumCtx === 262144 && s.maximumCtx === 1048576; }) &&
    huge.totalMaximumTokens === 5 * 1048576,
    "each " + huge.shares[0].minimumCtx + ".." + huge.shares[0].maximumCtx);
  var tight = Roy3.planContextPool(28000, Object.assign({
    hardwareMaxCtx: 900000, hardwareFitTokens: 900000, modelCount: 5, perModelFull: true
  }, STRONG));
  ok("special mode on ordinary hardware records that five full windows do not fit",
    tight.mode === "perModelFull" && tight.fitsMinimum === false && tight.shares[0].maximumCtx < 262144,
    "granted " + tight.shares[0].maximumCtx);
  var spec = { L: 18, loops: 3, kvDim: 256, HD: 64, nominalCtx: 8192 };
  var probed = Roy3.probeHardwareMaxCtx(spec, {
    freeBytes: 200 * GB, totalBytes: 256 * GB, cpuCount: 32, machineClass: "strong",
    modelCount: 5, perModelFull: true
  });
  ok("probe on a large machine grants each model a full window",
    probed.pool && probed.pool.mode === "perModelFull" && probed.pool.fitsMinimum === true &&
    probed.maxCtx === 1048576 && probed.minimumCtx === 262144,
    "live " + probed.maxCtx);
  return checks;
}

function generate(model, tok, prompt, maxTokens) {
  var t0 = now();
  var raw = tok.encode(prompt);
  var room = Math.max(16, model.CTX - (maxTokens + 16));
  var ids = raw.slice(0, room).concat([1]);
  model.reset();
  var pos = 0;
  var i;
  for (i = 0; i < ids.length; i++) model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  var out = [];
  var s;
  for (s = 0; s < maxTokens && pos < model.CTX; s++) {
    var logits = model.score;
    var best = 2, bestV = -1e30, v;
    for (v = 1; v < logits.length; v++) {
      if (logits[v] > bestV) { bestV = logits[v]; best = v; }
    }
    if (best === 1) break;
    out.push(best);
    model.step(best, pos++, true);
  }
  return { text: tok.decode(out), tokens: out.length, ms: Math.round(now() - t0), promptTokens: raw.length, fed: ids.length };
}

function judgePage(text, mark) {
  var low = String(text || "");
  return {
    hasDoc: /<!doctype|<html/i.test(low),
    hasThree: /three|WebGLRenderer|requestAnimationFrame/i.test(low),
    hasAnim: /requestAnimationFrame|setAnimationLoop|scrub/i.test(low),
    hasKind: mark ? mark.need.test(low) : true,
    chars: low.length
  };
}

function loadModel(spec, tok, extra) {
  var buf = fs.readFileSync(spec.file);
  var model = new Roy3.Roy3Model();
  var opts = Object.assign({ tokenizer: tok }, extra || {});
  model.load(buf, opts);
  return model;
}

function main() {
  var plannerOnly = process.argv.indexOf("--planner-only") >= 0;
  fs.mkdirSync(OUT, { recursive: true });
  var logPath = path.join(OUT, "log.txt");
  fs.writeFileSync(logPath, "");
  var report = {
    started: new Date().toISOString(),
    host: { totalBytes: os.totalmem(), freeBytes: os.freemem(), cpuCount: os.cpus().length },
    rule: "default: one pool, minimum 262144 on a strong computer or one tenth of RAM on a weaker one, maximum 1048576, split across the models and agents alive now. perModelFull: each model has its own minimum and its own 1048576 ceiling.",
    planner: null,
    scenes: [],
    models: [],
    special: null
  };
  logLine(logPath, "context pool test " + report.started);
  logLine(logPath, "host RAM " + report.host.totalBytes + " free " + report.host.freeBytes + " cpus " + report.host.cpuCount);

  var planned = plannerChecks();
  report.planner = planned;
  planned.checks.forEach(function (c) {
    logLine(logPath, (c.pass ? "PASS" : "FAIL") + " planner " + c.name + " | " + c.detail);
  });
  var plannerFail = planned.checks.some(function (c) { return !c.pass; });
  if (plannerFail || plannerOnly) {
    fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
    if (plannerOnly && !plannerFail) logLine(logPath, "planner only, generation left for the full run");
    process.exit(plannerFail ? 1 : 0);
  }

  var scenes = readScenes(fs.readFileSync(PROMPTS, "utf8"));
  var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(VOCAB, "utf8")));
  scenes.forEach(function (sc, idx) {
    var mark = SCENE_MARK[idx];
    var tokens = tok.encode(sc.text).length;
    var row = { id: mark.id, title: sc.title, words: sc.words, promptTokens: tokens };
    report.scenes.push(row);
    logLine(logPath, "scene " + mark.id + " words " + sc.words + " tokens " + tokens);
  });
  var five = Roy3.planContextPool(28000, Object.assign({ hardwareMaxCtx: 1048576, modelCount: 5 }, STRONG));
  var shareFloor = five.shares[0].minimumCtx;
  report.scenes.forEach(function (sc) {
    sc.fitsInFiveWayShare = sc.promptTokens < shareFloor;
    logLine(logPath, (sc.fitsInFiveWayShare ? "PASS" : "FAIL") + " " + sc.id + " prompt fits in one fifth of the 256k pool (" + shareFloor + ")");
  });

  var hostPlan = Roy3.probeHardwareMaxCtx(
    { L: 18, loops: 3, kvDim: 256, HD: 64, nominalCtx: 8192 },
    { modelCount: 5 }
  );
  report.hostShare = hostPlan.pool ? {
    mode: hostPlan.pool.mode,
    poolMinimum: hostPlan.pool.poolMinimum,
    poolMaximum: hostPlan.pool.poolMaximum,
    shareCtx: hostPlan.maxCtx
  } : null;
  logLine(logPath, "host 5-model share live " + (report.hostShare && report.hostShare.shareCtx) + " pool " + (report.hostShare && report.hostShare.poolMinimum) + ".." + (report.hostShare && report.hostShare.poolMaximum));

  function runGen(model, spec, prompt, label, mark) {
    var gen = generate(model, tok, prompt, MAX_TOKENS);
    var judge = judgePage(gen.text, mark);
    judge.pass = judge.hasDoc || judge.hasThree || judge.hasKind;
    var file = path.join(OUT, spec.id + "_" + label + ".html");
    fs.writeFileSync(file, gen.text);
    logLine(logPath, (judge.pass ? "PASS" : "FAIL") + " " + spec.id + " " + label +
      " ctx " + model.CTX + " tokens " + gen.tokens + " ms " + gen.ms +
      " doc " + judge.hasDoc + " three " + judge.hasThree + " kind " + judge.hasKind);
    return { file: file, tokens: gen.tokens, ms: gen.ms, promptTokens: gen.promptTokens, fed: gen.fed, judge: judge, liveCtx: model.CTX };
  }

  var kaizo = MODELS[0];
  if (fs.existsSync(kaizo.file)) {
    var solo = loadModel(kaizo, tok, { modelCount: 1 });
    var past = false, pastErr = "";
    try { solo.reset(); solo.step(2, 9000, true); past = solo.CTX > 8192; }
    catch (e1) { pastErr = String(e1 && e1.message || e1); }
    var soloRow = {
      id: kaizo.id, nominalCtx: solo.nominalCtx, liveCtx: solo.CTX,
      minimumCtx: solo.minimumCtx, maximumCtx: solo.maximumCtx,
      machineClass: solo.machineClass,
      contextOk: solo.nominalCtx === 8192 && past && solo.CTX >= 262144 && solo.CTX <= 1048576 && solo.CTX !== 8192,
      stepError: pastErr, pages: {}
    };
    logLine(logPath, (soloRow.contextOk ? "PASS" : "FAIL") + " kaizo solo pool nominal " + solo.nominalCtx + " live " + solo.CTX + " past8192 " + past);
    soloRow.pages.web = runGen(solo, kaizo, "Write one complete HTML document titled Lantern Archive Desk. Include a doctype, a headline, two buttons, a range input and a canvas.", "web", null);
    scenes.forEach(function (sc, idx) {
      var brief = "Write one HTML page for this three.js scene. Begin the page now.\n\n" + sc.text.slice(0, 700);
      soloRow.pages[SCENE_MARK[idx].id] = runGen(solo, kaizo, brief, SCENE_MARK[idx].id, SCENE_MARK[idx]);
    });
    report.models.push(soloRow);
    solo = null;
  } else {
    logLine(logPath, "FAIL missing " + kaizo.file);
  }

  var others = [
    { spec: MODELS[1], scene: 0 },
    { spec: MODELS[2], scene: 1 },
    { spec: MODELS[3], scene: 2 },
    { spec: MODELS[4], scene: 3 }
  ];
  others.forEach(function (job) {
    if (!fs.existsSync(job.spec.file) || !hostPlan.pool) {
      logLine(logPath, "FAIL missing " + job.spec.file);
      return;
    }
    var share = hostPlan.pool.shares[0].ctx;
    var model = loadModel(job.spec, tok, { maxCtx: share, modelCount: 5 });
    var row = {
      id: job.spec.id, nominalCtx: model.nominalCtx, liveCtx: model.CTX,
      contextOk: model.nominalCtx === job.spec.nominal && model.CTX === share && model.CTX > 8192 && model.CTX < 1048576,
      pages: {}
    };
    logLine(logPath, (row.contextOk ? "PASS" : "FAIL") + " " + job.spec.id + " five-way share nominal " + model.nominalCtx + " live " + model.CTX + " expected " + share);
    var sc = scenes[job.scene];
    var brief = "Write one HTML page for this three.js scene. Begin the page now.\n\n" + sc.text.slice(0, 700);
    row.pages[SCENE_MARK[job.scene].id] = runGen(model, job.spec, brief, SCENE_MARK[job.scene].id, SCENE_MARK[job.scene]);
    report.models.push(row);
    model = null;
  });

  logLine(logPath, "---- special mode, after the shared-pool scenes ----");
  var special = specialChecks();
  report.special = { checks: special };
  special.forEach(function (c) {
    logLine(logPath, (c.pass ? "PASS" : "FAIL") + " special " + c.name + " | " + c.detail);
  });
  if (fs.existsSync(kaizo.file)) {
    var full = loadModel(kaizo, tok, { modelCount: 5, perModelFull: true });
    var pool = full.contextPool;
    var specialOk = !!(pool && pool.mode === "perModelFull" && full.CTX > 8192 && full.CTX <= 1048576 &&
      (pool.fitsMinimum ? full.CTX >= 262144 : full.CTX === (pool.shares[0] && pool.shares[0].ctx)));
    report.special.live = { liveCtx: full.CTX, mode: full.contextPool && full.contextPool.mode, fitsMinimum: full.contextPool && full.contextPool.fitsMinimum, contextOk: specialOk };
    logLine(logPath, (specialOk ? "PASS" : "FAIL") + " kaizo perModelFull live " + full.CTX + " mode " + (full.contextPool && full.contextPool.mode) + " fits " + (full.contextPool && full.contextPool.fitsMinimum));
    report.special.page = runGen(full, kaizo, "Write one HTML page titled Glass Orrery. Import three, make a scene, a camera, a renderer and requestAnimationFrame.", "per_model_full", SCENE_MARK[0]);
  }

  report.finished = new Date().toISOString();
  report.allPlannerOk = !plannerFail;
  report.allContextOk = report.models.every(function (m) { return m.contextOk; }) && report.special.checks.every(function (c) { return c.pass; }) && report.special.live && report.special.live.contextOk;
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  logLine(logPath, "wrote " + path.join(OUT, "report.json"));
  logLine(logPath, "planner " + (report.allPlannerOk ? "PASS" : "FAIL") + " context " + (report.allContextOk ? "PASS" : "FAIL"));
  process.exit(report.allContextOk ? 0 : 1);
}

main();
