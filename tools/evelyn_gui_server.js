#!/usr/bin/env node
/* tools/evelyn_gui_server.js
 * Zero-Dependency Localhost HTTP + CORS Bridge for Evelyn's Matrix Chat & System Resource GUI.
 *
 * Binds strictly to 127.0.0.1 (Sovereign Offline / Loopback Rule — zero external exposure) and serves:
 *   - GET  /                         -> js/evelyn_matrix_gui.html
 *   - GET  /js/*                     -> static ES5 modules & HTML studios
 *   - GET  /api/resources            -> live CPU core utilization %, OS RAM, nvidia-smi GPU % / VRAM / temp / power,
 *                                       discovered .roy3 & .tlora cartridges, and topology max-context limits
 *   - POST /api/context-plan         -> exact computeTopologyMaxContext() for any slider/text/matrix combination
 *   - POST /api/chat                 -> runs chat message or batch through EvelynMultiDeviceAgent / CPU Evelyn
 *                                       using the live Matrix selection, custom pins, .tlora cartridges & context!
 *
 * Usage:
 *   node tools/evelyn_gui_server.js [--port 8787] [--open]
 */
"use strict";

var http = require("http");
var fs = require("fs");
var path = require("path");
var os = require("os");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..");
var JS_DIR = path.join(ROOT, "js");
var MODELS_DIR = path.join(ROOT, "models");

var MDA = require(path.join(JS_DIR, "evelyn_multi_device_agent.js"));
var MatrixGui = require(path.join(JS_DIR, "evelyn_matrix_gui.js"));
var Trinity = require(path.join(JS_DIR, "evelyn_trinity_hub.js"));
var CapTree = require(path.join(JS_DIR, "evelyn_capability_tree.js"));
var AppCat = require(path.join(JS_DIR, "evelyn_app_catalog.js"));
var KaizosShell = null;
try { KaizosShell = require(path.join(JS_DIR, "evelyn_kaizos_shell.js")); } catch (_eKzSrv) { KaizosShell = null; }
var KaizoOmega = null;
try { KaizoOmega = require(path.join(ROOT, "kaizo_suite", "kaizo_omega_master.js")); } catch (_eOmSrv) { KaizoOmega = null; }
var KaizoSubagents = null;
try { KaizoSubagents = require(path.join(JS_DIR, "kaizo_trillhelm_subagents.js")); } catch (_eSubSrv) { KaizoSubagents = null; }
var KaizoNdMatrix = null;
try { KaizoNdMatrix = require(path.join(JS_DIR, "kaizo_trillhelm_nd_matrix.js")); } catch (_eNdSrv) { KaizoNdMatrix = null; }
var KaizoSpatialLattice = null;
try { KaizoSpatialLattice = require(path.join(JS_DIR, "kaizo_trillhelm_spatial_lattice.js")); } catch (_eSpSrv) { KaizoSpatialLattice = null; }

/* Whitelist of allowed regression test suites referenced by CapTree.LEAF_SPECS */
var ALLOWED_CAP_SUITES = (function () {
  var map = Object.create(null);
  var ids = CapTree.listLeafIds();
  for (var i = 0; i < ids.length; i++) {
    var sp = CapTree.getLeafSpec(ids[i]);
    if (sp && sp.testSuite) map[sp.testSuite] = true;
  }
  return map;
})();

var port = 8787;
var autoOpen = false;
var bindLan = false;
var args = process.argv.slice(2);
for (var i = 0; i < args.length; i++) {
  if (args[i] === "--port" && args[i + 1] !== undefined) {
    var parsedPort = Number(args[++i]);
    if (!isNaN(parsedPort) && parsedPort >= 0) port = parsedPort;
  }
  else if (args[i] === "--open") autoOpen = true;
  else if (args[i] === "--lan") bindLan = true;
}

/* Measure real live CPU utilization % between ticks via os.cpus() times */
function snapshotCpuTimes() {
  var cpus = os.cpus() || [];
  var idle = 0, total = 0;
  for (var c = 0; c < cpus.length; c++) {
    var t = cpus[c].times;
    var sum = t.user + t.nice + t.sys + t.idle + t.irq;
    idle += t.idle;
    total += sum;
  }
  return { idle: idle, total: total, count: cpus.length, model: (cpus[0] && cpus[0].model ? cpus[0].model.trim() : "CPU") };
}

var prevCpuSnap = snapshotCpuTimes();
var lastCpuPct = 0.0;
setInterval(function () {
  var cur = snapshotCpuTimes();
  var dTot = cur.total - prevCpuSnap.total;
  var dIdle = cur.idle - prevCpuSnap.idle;
  if (dTot > 0) lastCpuPct = Number((((dTot - dIdle) / dTot) * 100).toFixed(1));
  prevCpuSnap = cur;
}, 1200).unref();

/* Live nvidia-smi query (cached for 1000 ms so rapid GUI polling stays feather-light) */
var gpuCache = { ts: 0, gpus: [] };
function queryLiveNvidiaGpus() {
  var now = Date.now();
  if (now - gpuCache.ts < 1000 && gpuCache.gpus.length) return gpuCache.gpus;
  try {
    var r = cp.spawnSync("nvidia-smi", [
      "--query-gpu=index,name,utilization.gpu,memory.used,memory.free,memory.total,temperature.gpu,power.draw",
      "--format=csv,noheader,nounits"
    ], { encoding: "utf8", timeout: 2500 });
    if (r.status === 0 && r.stdout) {
      var lines = r.stdout.trim().split(/\r?\n/).filter(Boolean);
      var out = [];
      for (var k = 0; k < lines.length; k++) {
        var parts = lines[k].split(",").map(function (s) { return s.trim(); });
        if (parts.length >= 6) {
          out.push({
            index: Number(parts[0]) || k,
            device: "cuda:" + (Number(parts[0]) || k),
            name: parts[1],
            utilPct: Number(parts[2]) || 0,
            usedMiB: Number(parts[3]) || 0,
            freeMiB: Number(parts[4]) || 0,
            totalMiB: Number(parts[5]) || 0,
            tempC: parts[6] !== undefined && !isNaN(Number(parts[6])) ? Number(parts[6]) : null,
            powerW: parts[7] !== undefined && !isNaN(Number(parts[7])) ? Number(parts[7]) : null
          });
        }
      }
      gpuCache = { ts: now, gpus: out };
      return out;
    }
  } catch (_eNv) {}
  return gpuCache.gpus;
}

function listAvailableTloras() {
  var dir8k = path.join(MODELS_DIR, "evelyn_8k_loras");
  var dir = fs.existsSync(dir8k) ? dir8k : path.join(MODELS_DIR, "evelyn_60mb_loras");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(function (f) { return /\.tlora$/i.test(f); }).sort();
}

/* Lazy-cached Multi-Device Agent per model tier ("60mb" | "20mb") */
var agentsByTier = Object.create(null);
function getAgentForTier(tier, cpuWorkers) {
  var key = (tier === "20mb" ? "20mb" : "60mb");
  if (!agentsByTier[key]) {
    agentsByTier[key] = MDA.createFromLocalModelsDir(MODELS_DIR, {
      tier: key,
      cpuWorkers: cpuWorkers || 4
    });
  }
  return agentsByTier[key];
}

function sendJson(res, statusCode, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".gif": "image/gif",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg"
};

var KAIZO_STUDIO_DIR = path.join(ROOT, "projects", "kaizo_studio");
var DRITCH_TRACKER_DIR = path.join(ROOT, "projects", "dritch_tracker");
function sanitizeStudioId(rawId) {
  return String(rawId || "game").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "game";
}

function readBodyJson(req, cb) {
  var chunks = [];
  var total = 0;
  req.on("data", function (d) {
    total += d.length;
    if (total > 8 * 1024 * 1024) { req.destroy(); return; }
    chunks.push(d);
  });
  req.on("end", function () {
    try {
      var raw = Buffer.concat(chunks).toString("utf8");
      cb(null, raw ? JSON.parse(raw) : {});
    } catch (e) {
      cb(e);
    }
  });
  req.on("error", cb);
}

/* Execute a single dequeued chat job on CPU / Multi-GPU hardware */
function executeChatJob(body, doneJob) {
  var msgText = String(body.message || "").trim();
  if (!msgText) { doneJob(new Error("Empty message")); return; }

  var modeId = String(body.mode || "paired_islands_1cpu_2gpu");
  var tier = body.tier === "20mb" ? "20mb" : "60mb";
  var maxTokens = Math.max(8, Math.min(2048, Number(body.maxTokens) || 512));
  var cpuWorkers = Math.max(1, Math.min(32, Number(body.cpuWorkers) || 4));
  var agent = getAgentForTier(tier, cpuWorkers);

  var totalMemMiB = Math.round(os.totalmem() / 1048576);
  var freeMemMiB = Math.round(os.freemem() / 1048576);
  var ctxPlan = MatrixGui.computeTopologyMaxContext({
    modeId: modeId,
    modelTier: tier,
    kvQuant: body.kvQuant || "int8",
    cpuWorkers: cpuWorkers,
    ramTotalMiB: totalMemMiB,
    ramFreeMiB: freeMemMiB,
    gpus: queryLiveNvidiaGpus(),
    requestedCtx: body.ctx !== undefined ? body.ctx : "auto",
    allowSpill: body.allowSpill !== false,
    pins: body.pins || null
  });

  /* The training length stays the RoPE nominal. The live window is this model's share of the
     agent pool (the whole pool when it is the only model). Never pull a loaded model back
     down to the 4,096 or 8,192 training length. */
  if (agent.cpuEvelyn && agent.cpuEvelyn.loaded && typeof agent.cpuEvelyn.resizeContext === "function" && agent.cpuEvelyn.useRoPE) {
    var shareFloor = ctxPlan.perModelMinimumCtx || 0;
    var shareCeil = ctxPlan.perModelMaximumCtx || 1048576;
    if (agent.cpuEvelyn.CTX < shareFloor && shareFloor >= 256) {
      var targetCpuCtx = Math.max(shareFloor, Math.min(ctxPlan.selectedCtx || shareFloor, shareCeil));
      try { agent.cpuEvelyn.resizeContext(targetCpuCtx); } catch (_eRc) {}
    } else if (agent.cpuEvelyn.CTX > shareCeil && shareCeil >= 256) {
      try { agent.cpuEvelyn.resizeContext(shareCeil); } catch (_eRc2) {}
    }
  }

  /* Resolve optional .tlora paths */
  var tloraBase = path.join(MODELS_DIR, "evelyn_60mb_loras");
  var gpu0Tlora = (tier === "60mb" && body.gpu0Tlora && fs.existsSync(path.join(tloraBase, body.gpu0Tlora)))
    ? path.join(tloraBase, body.gpu0Tlora)
    : "";
  var gpu1Tlora = (tier === "60mb" && body.gpu1Tlora && fs.existsSync(path.join(tloraBase, body.gpu1Tlora)))
    ? path.join(tloraBase, body.gpu1Tlora)
    : "";

  /* Optional external HTTP GPU model configured by the user in the GUI */
  var httpModels = [];
  if (body.httpLlmUrl && String(body.httpLlmUrl).trim()) {
    var mUrl = /^http:\/\/([^\/:]+)(?::(\d+))?/i.exec(String(body.httpLlmUrl).trim());
    if (mUrl) {
      httpModels.push({
        id: body.httpLlmModel || "external_gpu_llm",
        role: "gpu_external_llm",
        host: mUrl[1],
        port: mUrl[2] ? Number(mUrl[2]) : 1234,
        model: body.httpLlmModel || "local-model",
        maxTokens: maxTokens,
        weight: 2.0
      });
    }
  }

  /* Build custom GPU ROY3 peer list if user customized the Models x Devices Matrix pins */
  var customRoy3Peers = null;
  if (body.pins && typeof body.pins === "object") {
    var basePeers = agent.gpuRoy3Models || [];
    var filtered = [];
    for (var pi = 0; pi < basePeers.length; pi++) {
      var bp = basePeers[pi];
      var rk = String(bp.role || bp.id).toLowerCase();
      var pinRow = body.pins[rk];
      if (pinRow) {
        if (pinRow.gpu0) filtered.push({ id: bp.id, role: bp.role, roy3Path: bp.roy3Path, vocabPath: bp.vocabPath, device: 0 });
        if (pinRow.gpu1) filtered.push({ id: bp.id + (pinRow.gpu0 ? "_g1" : ""), role: bp.role, roy3Path: bp.roy3Path, vocabPath: bp.vocabPath, device: 1 });
      } else {
        filtered.push(bp);
      }
    }
    if (filtered.length > 0) customRoy3Peers = filtered;
  }

  /* Mode 0: Kaizo Trillhelm Recursive Subagents & 12+ Model Matrix */
  if (modeId === "subagents" || modeId === "kaizo_trillhelm" || modeId === "kaizo_trillhelm_subagents") {
    if (!KaizoSubagents) { doneJob(new Error("kaizo_trillhelm_subagents not loaded")); return; }
    var tSub0 = Date.now();
    var orchSub = new KaizoSubagents.KaizoTrillhelmOrchestrator({
      perModelFull: !!body.perModelFull,
      virtualElasticPaging: body.virtualElasticPaging !== false
    });
    var resSub = orchSub.execute(msgText, {
      perModelFull: !!body.perModelFull,
      morphology: body.morphology || undefined,
      maxDepth: Number(body.maxDepth) || 2
    });
    resSub.contextPlan = ctxPlan;
    resSub.wallMs = Date.now() - tSub0;
    doneJob(null, resSub);
    return;
  }

  /* Mode 1: CPU Only */
  if (modeId === "cpu_only") {
    var t0 = Date.now();
    var det = Trinity && Trinity.tryDeterministicDomainTool ? Trinity.tryDeterministicDomainTool("evelyn", msgText, {}) : null;
    if (det && det.handled) {
      doneJob(null, {
        ok: true,
        mode: "cpu_only",
        answer: det.output,
        verified: true,
        selectedSource: "cpu:evelyn_deterministic_" + det.tool,
        devicesUsed: ["cpu:coordinator"],
        contextPlan: ctxPlan,
        wallMs: Date.now() - t0
      });
      return;
    }
    var cpuVocabN = (agent.cpuEvelyn && agent.cpuEvelyn.VOCAB) || 1024;
    var cpuAdapted = MDA.adaptQueryForQuartetRoy3 ? MDA.adaptQueryForQuartetRoy3(msgText, cpuVocabN, {}) : { prompt: msgText, minTokens: 0 };
    var cpuMaxTok = (maxTokens >= 32 && cpuAdapted.minTokens > maxTokens) ? cpuAdapted.minTokens : maxTokens;
    agent.cpuPool.runChunk([cpuAdapted.prompt], cpuMaxTok, function (errC, outC) {
      if (errC) { doneJob(errC); return; }
      var r0 = (outC.results && outC.results[0]) || { text: "" };
      doneJob(null, {
        ok: true,
        mode: "cpu_only",
        answer: r0.text || "(empty response)",
        verified: true,
        selectedSource: "cpu:evelyn_worker_" + (outC.workerIndex || 0),
        devicesUsed: ["cpu:worker_" + (outC.workerIndex || 0)],
        avgMargin: r0.avgMargin,
        contextPlan: ctxPlan,
        wallMs: Date.now() - t0
      });
    });
    return;
  }

  /* Mode 2: Massive CPU + GPU(s) Batch Mode */
  if (modeId === "massive_evelyn") {
    var batchCount = Math.max(1, Math.min(256, Number(body.batchCount) || 12));
    var prompts = [];
    if (msgText.indexOf("\n") >= 0) {
      prompts = msgText.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    } else {
      for (var b = 0; b < batchCount; b++) {
        prompts.push(batchCount === 1 ? msgText : (msgText + " [#" + (b + 1) + "]"));
      }
    }
    agent.runMassiveInference(prompts, {
      maxTokens: maxTokens,
      gpuBatchSize: Math.max(2, Math.ceil(prompts.length / 3)),
      tloraPath: gpu0Tlora
    }, function (errM, resM) {
      if (errM) { doneJob(errM); return; }
      var previewLines = [];
      for (var k = 0; k < Math.min(6, resM.results.length); k++) {
        var it = resM.results[k];
        previewLines.push("#" + (k + 1) + " [" + it.device + "]: " + String(it.text || "").slice(0, 140));
      }
      if (resM.results.length > 6) previewLines.push("... (+" + (resM.results.length - 6) + " more completed prompts)");
      doneJob(null, {
        ok: true,
        mode: "massive_evelyn",
        answer: previewLines.join("\n"),
        verified: true,
        selectedSource: "fleet(" + resM.telemetry.cpuWorkersUsed + " CPU workers + " + resM.telemetry.gpuDevicesUsed + " GPUs)",
        devicesUsed: Object.keys(resM.telemetry.perDevice || {}),
        telemetry: resM.telemetry,
        contextPlan: ctxPlan,
        wallMs: resM.telemetry.wallMs
      });
    });
    return;
  }

  /* Modes 3, 4, 5, 6: Interactive Multi-Device Modes */
  var callOpts = {
    mode: modeId,
    maxTokens: maxTokens,
    gpu0TloraPath: gpu0Tlora,
    gpu1TloraPath: gpu1Tlora,
    evelynTloraPath: gpu0Tlora
  };
  if (customRoy3Peers) callOpts.gpuRoy3Models = customRoy3Peers;
  if (httpModels.length) {
    var tempAgent = new MDA.EvelynMultiDeviceAgent({
      cpuEvelynModel: agent.cpuEvelyn,
      evelynModelPath: agent.evelynModelPath,
      evelynVocabPath: agent.evelynVocabPath,
      tloraDir: agent.tloraDir,
      gpuRoy3Models: customRoy3Peers || agent.gpuRoy3Models,
      gpuHttpModels: httpModels,
      useWorkerThreads: false
    });
    callOpts.gpuHttpModels = tempAgent.gpuHttpModels;
  }

  agent.ask(msgText, callOpts, function (errA, resA) {
    if (errA) { doneJob(errA); return; }
    var devs = [];
    if (resA.cpuEvelynUsed) devs.push("CPU:Evelyn");
    if (resA.gpuEvelynUsed) devs.push("GPU:Evelyn" + (resA.gpuEvelynTlora ? ("+" + resA.gpuEvelynTlora) : ""));
    if (resA.gpuOtherModelsUsed && resA.gpuOtherModelsUsed.length) devs = devs.concat(resA.gpuOtherModelsUsed);
    if (resA.islands && resA.islands.length) {
      for (var ii = 0; ii < resA.islands.length; ii++) {
        devs.push(resA.islands[ii].islandId + "(" + resA.islands[ii].device + ")");
      }
    }
    resA.devicesUsed = devs;
    resA.contextPlan = ctxPlan;
    doneJob(null, resA);
  });
}

/* Authoritative Server-Side Visible & Editable Request Queue */
var chatQueue = new MatrixGui.RequestQueue({
  maxConcurrent: 1,
  paused: false,
  executor: executeChatJob
});

function buildResourcesPayload(queryParams) {
  queryParams = queryParams || {};
  var cpuInfo = snapshotCpuTimes();
  var totalMemMiB = Math.round(os.totalmem() / 1048576);
  var freeMemMiB = Math.round(os.freemem() / 1048576);
  var usedMemMiB = Math.max(0, totalMemMiB - freeMemMiB);
  var gpus = queryLiveNvidiaGpus();
  var tloras = listAvailableTloras();

  var ctxPlan = MatrixGui.computeTopologyMaxContext({
    modeId: queryParams.mode || "paired_islands_1cpu_2gpu",
    modelTier: queryParams.tier || "60mb",
    kvQuant: queryParams.kvQuant || "int8",
    cpuWorkers: Number(queryParams.cpuWorkers) || 4,
    ramTotalMiB: totalMemMiB,
    ramFreeMiB: freeMemMiB,
    gpus: gpus,
    requestedCtx: queryParams.ctx || "auto",
    allowSpill: queryParams.allowSpill !== "false",
    pins: queryParams.pins || null
  });

  var activeTierKeys = Object.keys(agentsByTier);
  var loadedFleetSlots = [];
  for (var i = 0; i < activeTierKeys.length; i++) {
    var st = agentsByTier[activeTierKeys[i]].status();
    loadedFleetSlots.push({ tier: activeTierKeys[i], cpuWorkers: st.cpuWorkerThreads, cudaGpus: st.cudaGpuCount, stats: st.stats });
  }

  return {
    ok: true,
    timestamp: Date.now(),
    host: {
      platform: os.platform() + " " + os.arch(),
      cpuModel: cpuInfo.model,
      cpuThreads: cpuInfo.count,
      cpuUtilPct: lastCpuPct,
      ramTotalMiB: totalMemMiB,
      ramUsedMiB: usedMemMiB,
      ramFreeMiB: freeMemMiB,
      ramUtilPct: Number(((usedMemMiB / Math.max(1, totalMemMiB)) * 100).toFixed(1))
    },
    gpus: gpus,
    availableTloras: tloras,
    availableTiers: ["60mb", "20mb"],
    loadedFleets: loadedFleetSlots,
    contextPlan: ctxPlan,
    queue: chatQueue.snapshot()
  };
}

var server = http.createServer(function (req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  var urlParts = String(req.url || "/").split("?");
  var pathname = decodeURIComponent(urlParts[0] || "/");
  var qs = urlParts[1] || "";
  var qObj = Object.create(null);
  if (qs) {
    qs.split("&").forEach(function (pair) {
      var kv = pair.split("=");
      if (kv[0]) qObj[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || "");
    });
  }

  if (req.method === "GET" && pathname === "/api/resources") {
    sendJson(res, 200, buildResourcesPayload(qObj));
    return;
  }

  if (req.method === "GET" && pathname === "/api/capabilities") {
    sendJson(res, 200, { ok: true, catalog: CapTree.exportCatalogSnapshot() });
    return;
  }

  if (req.method === "POST" && pathname === "/api/capabilities/verify") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      body = body || {};
      var out = body.id
        ? CapTree.verifyCapability(String(body.id), body.opts || {})
        : CapTree.verifyBranch(body.branchId ? String(body.branchId) : null, body.opts || {});
      sendJson(res, 200, out);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/capabilities/calibrate") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      body = body || {};
      var calOpts = { toleranceScale: Number(body.toleranceScale) || 1.0 };
      var out = body.id
        ? CapTree.calibrateCapability(String(body.id), calOpts)
        : CapTree.calibrateBranch(body.branchId ? String(body.branchId) : null, calOpts);
      sendJson(res, 200, out);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/capabilities/run-suite") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      var suiteRel = String((body && body.testSuite) || "").replace(/\\/g, "/");
      if (!suiteRel || !ALLOWED_CAP_SUITES[suiteRel]) {
        sendJson(res, 400, { ok: false, error: "Test suite not in capability whitelist: " + suiteRel });
        return;
      }
      var absSuite = path.resolve(ROOT, suiteRel);
      if (absSuite.indexOf(ROOT) !== 0 || !fs.existsSync(absSuite)) {
        sendJson(res, 404, { ok: false, error: "Suite file missing: " + suiteRel });
        return;
      }
      var runCwd = suiteRel.indexOf("caldarium/") === 0 ? path.join(ROOT, "caldarium") : ROOT;
      var t0 = Date.now();
      cp.execFile(process.execPath, [absSuite], { cwd: runCwd, timeout: 45000, maxBuffer: 8 * 1024 * 1024 }, function (exErr, stdout, stderr) {
        var combined = String(stdout || "") + (stderr ? ("\n" + String(stderr)) : "");
        var lines = combined.trim().split(/\r?\n/);
        var passLine = lines.filter(function (l) { return /passed|COMPLETE|TOTAL:/i.test(l); }).pop() || lines[lines.length - 1] || "";
        sendJson(res, 200, {
          ok: !exErr,
          suite: suiteRel,
          summary: passLine.trim(),
          output: combined.slice(-4000),
          wallMs: Date.now() - t0
        });
      });
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/apps/list") {
    sendJson(res, 200, {
      ok: true,
      text: AppCat.formatList(),
      apps: AppCat.apps().length,
      kernel: AppCat.kernelRows().length,
      defer: AppCat.deferRows().length
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/apps/run") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      body = body || {};
      if (body.path || body.file || body.cwd || body.exe || body.command || body.testSuite) {
        sendJson(res, 400, { ok: false, error: "rejected: arbitrary path" });
        return;
      }
      var plan = AppCat.resolveLaunch(body.id, body.mode || "");
      if (!plan.ok) {
        sendJson(res, 400, { ok: false, error: plan.error || "rejected" });
        return;
      }
      if (plan.absPath && !AppCat.acceptSpawn(plan.absPath, plan.id)) {
        sendJson(res, 400, { ok: false, error: "rejected: path outside atlantis_58 canonical folder or named kernel script" });
        return;
      }
      AppCat.spawnLaunch(plan, { timeout: 45000, openDemo: false }, function (aRes) {
        sendJson(res, 200, aRes);
      });
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/apps/asset") {
    var assetId = qObj.id || "";
    var assetRel = qObj.rel || "";
    var assetAbs = AppCat.resolveAsset(assetId, assetRel);
    if (!assetAbs) {
      sendJson(res, 400, { ok: false, error: "rejected: demo asset outside the catalog row" });
      return;
    }
    var assetExt = path.extname(assetAbs).toLowerCase();
    var assetType = MIME_TYPES[assetExt] || "application/octet-stream";
    fs.readFile(assetAbs, function (assetErr, assetBuf) {
      if (assetErr) { sendJson(res, 404, { ok: false, error: "Demo asset missing" }); return; }
      res.writeHead(200, {
        "Content-Type": assetType,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store"
      });
      res.end(assetBuf);
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/queue") {
    sendJson(res, 200, chatQueue.snapshot());
    return;
  }

  if (req.method === "POST" && pathname === "/api/queue/control") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      sendJson(res, 200, chatQueue.setControl(body || {}));
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/queue/update") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!body || !body.id) { sendJson(res, 400, { ok: false, error: "Missing queue item id" }); return; }
      var out = chatQueue.updateItem(String(body.id), body);
      sendJson(res, out.ok ? 200 : 404, out);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/queue/remove") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (body && body.clearAll) {
        sendJson(res, 200, chatQueue.clearWaiting());
        return;
      }
      if (!body || !body.id) { sendJson(res, 400, { ok: false, error: "Missing queue item id" }); return; }
      var out = chatQueue.removeItem(String(body.id));
      sendJson(res, out.ok ? 200 : 404, out);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/context-plan") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      var totalMemMiB = Math.round(os.totalmem() / 1048576);
      var freeMemMiB = Math.round(os.freemem() / 1048576);
      var plan = MatrixGui.computeTopologyMaxContext({
        modeId: body.mode || "paired_islands_1cpu_2gpu",
        modelTier: body.tier || "60mb",
        kvQuant: body.kvQuant || "int8",
        cpuWorkers: Number(body.cpuWorkers) || 4,
        ramTotalMiB: totalMemMiB,
        ramFreeMiB: freeMemMiB,
        gpus: queryLiveNvidiaGpus(),
        requestedCtx: body.ctx !== undefined ? body.ctx : "auto",
        allowSpill: body.allowSpill !== false,
        sinkTokens: body.sinkTokens,
        localWindow: body.localWindow,
        pins: body.pins || null
      });
      sendJson(res, 200, { ok: true, contextPlan: plan });
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/kaizo-studio/list") {
    var listOut = [];
    try {
      if (fs.existsSync(KAIZO_STUDIO_DIR)) {
        var fnames = fs.readdirSync(KAIZO_STUDIO_DIR).filter(function (f) { return /\.json$/i.test(f); }).sort();
        for (var fi = 0; fi < fnames.length; fi++) {
          try {
            var rec = JSON.parse(fs.readFileSync(path.join(KAIZO_STUDIO_DIR, fnames[fi]), "utf8"));
            if (rec && rec.id && rec.code) listOut.push(rec);
          } catch (_eRf) {}
        }
      }
    } catch (_eLs) {}
    sendJson(res, 200, { ok: true, projects: listOut });
    return;
  }

  if (req.method === "POST" && pathname === "/api/kaizo-studio/save") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      body = body || {};
      var id = sanitizeStudioId(body.id || body.title || "game");
      var title = String(body.title || id).slice(0, 120);
      var code = String(body.code || "");
      if (!code) { sendJson(res, 400, { ok: false, error: "Missing project code" }); return; }
      fs.mkdirSync(KAIZO_STUDIO_DIR, { recursive: true });
      var savedRec = { id: id, title: title, code: code, updatedAt: Date.now() };
      var jsonPath = path.join(KAIZO_STUDIO_DIR, id + ".json");
      var htmlPath = path.join(KAIZO_STUDIO_DIR, id + ".html");
      fs.writeFileSync(jsonPath, JSON.stringify(savedRec, null, 2), "utf8");
      fs.writeFileSync(htmlPath, code, "utf8");
      sendJson(res, 200, { ok: true, id: id, title: title, htmlFile: "projects/kaizo_studio/" + id + ".html" });
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/dritch-tracker/list") {
    var songsOut = [];
    try {
      if (fs.existsSync(DRITCH_TRACKER_DIR)) {
        var sfiles = fs.readdirSync(DRITCH_TRACKER_DIR).filter(function (f) { return /\.json$/i.test(f); }).sort();
        for (var si = 0; si < sfiles.length; si++) {
          try {
            var srec = JSON.parse(fs.readFileSync(path.join(DRITCH_TRACKER_DIR, sfiles[si]), "utf8"));
            if (srec && srec.id && srec.song) {
              songsOut.push({ id: srec.id, title: srec.title || srec.id, isAutosave: !!srec.isAutosave, updatedAt: srec.updatedAt || 0 });
            }
          } catch (_eSr) {}
        }
      }
    } catch (_eSl) {}
    sendJson(res, 200, { ok: true, songs: songsOut });
    return;
  }

  if (req.method === "GET" && pathname === "/api/dritch-tracker/load") {
    var qMatch = (req.url || "").match(/[?&]id=([^&]+)/);
    var reqId = sanitizeStudioId(qMatch ? decodeURIComponent(qMatch[1]) : "_autosave");
    var sPath = path.join(DRITCH_TRACKER_DIR, reqId + ".t3s.json");
    if (!fs.existsSync(sPath)) {
      sendJson(res, 404, { ok: false, error: "Saved Dritch Tracker song not found: " + reqId });
      return;
    }
    try {
      var loadedObj = JSON.parse(fs.readFileSync(sPath, "utf8"));
      sendJson(res, 200, { ok: true, id: loadedObj.id, title: loadedObj.title, song: loadedObj.song, updatedAt: loadedObj.updatedAt });
    } catch (eLd) {
      sendJson(res, 500, { ok: false, error: String(eLd.message || eLd) });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/dritch-tracker/save") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      body = body || {};
      var isAuto = !!body.isAutosave;
      var id = isAuto ? "_autosave" : sanitizeStudioId(body.id || body.title || "dritch_song");
      var songObj = body.song;
      if (!songObj || typeof songObj !== "object") {
        sendJson(res, 400, { ok: false, error: "Missing Dritch Tracker song object" });
        return;
      }
      var title = String(body.title || songObj.title || id).slice(0, 120);
      songObj.title = title;
      fs.mkdirSync(DRITCH_TRACKER_DIR, { recursive: true });
      var recToSave = { id: id, title: title, isAutosave: isAuto, updatedAt: Date.now(), song: songObj };
      var outFile = path.join(DRITCH_TRACKER_DIR, id + ".t3s.json");
      fs.writeFileSync(outFile, JSON.stringify(recToSave, null, 2), "utf8");
      sendJson(res, 200, { ok: true, id: id, title: title, isAutosave: isAuto, file: "projects/dritch_tracker/" + id + ".t3s.json" });
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/omega/verify") {
    if (!KaizoOmega) { sendJson(res, 503, { ok: false, error: "kaizo_omega_master not loaded" }); return; }
    var ctrlV = KaizoOmega.createOmegaController();
    sendJson(res, 200, { ok: true, verification: ctrlV.verifyOmega() });
    return;
  }

  if (req.method === "POST" && pathname === "/api/omega/ask") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!KaizoOmega) { sendJson(res, 503, { ok: false, error: "kaizo_omega_master not loaded" }); return; }
      var ctrlA = KaizoOmega.createOmegaController();
      var qTxt = String((body && (body.prompt || body.message || body.q)) || "");
      var pMode = String((body && body.mode) || "everyday");
      sendJson(res, 200, { ok: true, result: ctrlA.askOmega(qTxt, pMode) });
    });
    return;
  }

  if ((req.method === "GET" || req.method === "POST") && pathname === "/api/subagents/pool-plan") {
    if (!KaizoSubagents) { sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_subagents not loaded" }); return; }
    var buildPoolPlan = function (params) {
      params = params || {};
      var perModel = params.perModelFull === true || params.perModelFull === "1" || params.perModelFull === "true";
      var virtualPaging = params.virtualElasticPaging !== false && params.virtualElasticPaging !== "0" && params.virtualElasticPaging !== "false";
      var orchP = new KaizoSubagents.KaizoTrillhelmOrchestrator({
        perModelFull: perModel,
        virtualElasticPaging: virtualPaging
      });
      var modeP = String(params.mode || "flat").toLowerCase();
      var planOut = modeP === "tree"
        ? orchP.buildRecursiveMitoticTree(String(params.goal || "Recursive subagent pool plan"), {
            maxDepth: Math.max(1, Math.min(6, Number(params.maxDepth) || 2)),
            branchFactor: Math.max(2, Math.min(4, Number(params.branchFactor) || 2)),
            perModelFull: perModel,
            virtualElasticPaging: virtualPaging
          })
        : orchP.ledger.planFlatModels(Math.max(1, Math.min(16, Number(params.modelCount) || 5)), {
            perModelFull: perModel,
            virtualElasticPaging: virtualPaging
          });
      sendJson(res, 200, { ok: true, director: "Kaizo Trillhelm", mode: modeP, plan: planOut });
    };
    if (req.method === "GET") {
      buildPoolPlan(qObj);
    } else {
      readBodyJson(req, function (err, body) {
        if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
        buildPoolPlan(body);
      });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/subagents/presets") {
    if (!KaizoNdMatrix) { sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_nd_matrix not loaded" }); return; }
    var hwNow = {
      cpuThreads: (os.cpus() || []).length || 4,
      ramTotalMiB: Math.round(os.totalmem() / 1048576),
      ramFreeMiB: Math.round(os.freemem() / 1048576),
      gpus: queryLiveNvidiaGpus()
    };
    var vaultSrv = new KaizoNdMatrix.UnifiedPresetVault();
    sendJson(res, 200, { ok: true, director: "Kaizo Trillhelm", hardware: hwNow, presets: vaultSrv.listAll(hwNow) });
    return;
  }

  if (req.method === "POST" && pathname === "/api/subagents/presets") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!KaizoNdMatrix) { sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_nd_matrix not loaded" }); return; }
      var hwSave = {
        cpuThreads: (os.cpus() || []).length || 4,
        ramTotalMiB: Math.round(os.totalmem() / 1048576),
        ramFreeMiB: Math.round(os.freemem() / 1048576),
        gpus: queryLiveNvidiaGpus()
      };
      var vaultS = new KaizoNdMatrix.UnifiedPresetVault();
      var savedOut = vaultS.saveTweakedPreset((body && body.basePreset) || (body && body.id) || "preset_3d_balanced_trio", body || {}, hwSave);
      sendJson(res, 200, savedOut);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/subagents/hunt-gems") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!KaizoNdMatrix) { sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_nd_matrix not loaded" }); return; }
      var hwGem = {
        cpuThreads: (os.cpus() || []).length || 4,
        ramTotalMiB: Math.round(os.totalmem() / 1048576),
        ramFreeMiB: Math.round(os.freemem() / 1048576),
        gpus: queryLiveNvidiaGpus()
      };
      var gemOut = KaizoNdMatrix.huntPresetGems({
        hwProfile: hwGem,
        candidateCount: Number(body && body.candidateCount) || 18,
        liveTopK: Number(body && body.liveTopK) || 5,
        dimension: body && body.dimension,
        allowPerModelFull: !!(body && body.allowPerModelFull)
      });
      sendJson(res, 200, gemOut);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/subagents/run") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!KaizoSubagents) { sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_subagents not loaded" }); return; }
      var orchR = new KaizoSubagents.KaizoTrillhelmOrchestrator({
        perModelFull: !!(body && body.perModelFull),
        virtualElasticPaging: !body || body.virtualElasticPaging !== false
      });
      var qR = String((body && (body.prompt || body.message)) || "Heliostat field on a salt flat");
      sendJson(res, 200, orchR.execute(qR, body || {}));
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/subagents/lattice") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      if (!KaizoSpatialLattice || !KaizoSubagents) {
        sendJson(res, 503, { ok: false, error: "kaizo_trillhelm_spatial_lattice not loaded" });
        return;
      }
      body = body || {};
      var hwLat = {
        cpuThreads: (os.cpus() || []).length || 4,
        ramTotalMiB: Math.round(os.totalmem() / 1048576),
        ramFreeMiB: Math.round(os.freemem() / 1048576),
        gpus: queryLiveNvidiaGpus()
      };
      var act = String(body.action || "run").toLowerCase();
      if (act === "benchmark") {
        var bRes = KaizoSpatialLattice.benchmarkLatticeVsNaiveBaseline({
          rank: Number(body.rank) || 4,
          sideLength: Number(body.sideLength) || 4,
          shape: body.shape || "tesseract",
          ticks: Number(body.ticks) || 5,
          hwProfile: hwLat
        });
        sendJson(res, 200, bRes);
        return;
      }
      var orchL = new KaizoSubagents.KaizoTrillhelmOrchestrator({
        perModelFull: !!body.perModelFull,
        virtualElasticPaging: body.virtualElasticPaging !== false
      });
      var lOut = orchL.runSpatialLattice(String(body.prompt || "Sparse N-D Spatial Lattice"), {
        rank: Number(body.rank) || 3,
        shape: body.shape || undefined,
        sideLength: body.sideLength ? Number(body.sideLength) : undefined,
        perModelFull: !!body.perModelFull,
        hwProfile: hwLat
      });
      sendJson(res, 200, lOut);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/chat") {
    readBodyJson(req, function (err, body) {
      if (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      var msgText = String((body && body.message) || "").trim();
      if (!msgText) { sendJson(res, 400, { ok: false, error: "Empty message" }); return; }

      /* Enqueue into the live inspectable/editable RequestQueue and resolve HTTP response when done or cancelled */
      chatQueue.enqueue(body, function (errJob, resJob) {
        if (errJob) {
          sendJson(res, 500, { ok: false, error: String(errJob.message || errJob) });
          return;
        }
        if (resJob && resJob.cancelled) {
          sendJson(res, 200, resJob);
          return;
        }
        resJob.queue = chatQueue.snapshot();
        sendJson(res, 200, resJob);
      });
    });
    return;
  }

  /* Static file serving (strictly inside ROOT) */
  var relPath = pathname === "/" ? "js/evelyn_matrix_gui.html" : pathname.replace(/^\/+/, "");
  if (relPath.indexOf("..") >= 0) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  var diskPath = path.resolve(ROOT, relPath);
  var altJsPath = path.resolve(JS_DIR, relPath);
  var targetFile = fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()
    ? diskPath
    : (fs.existsSync(altJsPath) && fs.statSync(altJsPath).isFile() ? altJsPath : null);

  if (!targetFile || targetFile.indexOf(ROOT) !== 0) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found: " + pathname);
    return;
  }
  var ext = path.extname(targetFile).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store"
  });
  fs.createReadStream(targetFile).pipe(res);
});

var bindHost = bindLan ? "0.0.0.0" : "127.0.0.1";
server.listen(port, bindHost, function () {
  var addr = server.address();
  var actualPort = (addr && addr.port) || port;
  var url = "http://127.0.0.1:" + actualPort + "/js/evelyn_matrix_gui.html";
  var lanInfo = (bindLan && KaizosShell) ? KaizosShell.safeDetectLanIp() : null;
  var readyObj = { ready: true, port: actualPort, url: url };
  if (lanInfo) {
    readyObj.lanUrl = "http://" + lanInfo.ip + ":" + actualPort + "/js/evelyn_matrix_gui.html";
    readyObj.lanIpSource = lanInfo.source;
  }
  console.log(JSON.stringify(readyObj));
  if (autoOpen) {
    if (KaizosShell) {
      KaizosShell.openUrlCrossPlatform(url);
    } else {
      try {
        if (process.platform === "win32") cp.spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
      } catch (_eOpen) {}
    }
  }
});

process.on("SIGINT", function () {
  Object.keys(agentsByTier).forEach(function (k) { try { agentsByTier[k].close(); } catch (_e) {} });
  process.exit(0);
});
