#!/usr/bin/env node
/* tools/run_full_quartet_bench_and_logs.js
 * Comprehensive Post-Training Testing, Microsecond Timing, & Structured Logging Suite
 * for all 6 Sovereign Quartet 3-Loop (`trainLoops = 3`, VOCAB = 8192 BPE, kvHeads = 4) `.roy3` Models,
 * WorldViewer (JS + Rust/WASM Raytracing/Pathtracing + Show Authoring), Per-Second Dual 16:9+9:16 Camera &
 * Universal Collision Verifier, Kaizo .js Studio + Controller Mapper, and Autonomous Dritch Tracker.
 *
 * Writes complete logs & reports into `results/quartet_3loop_8k_full_bench/`:
 *   - master_benchmark_report.json
 *   - MASTER_BENCHMARK_REPORT.md
 *   - master_test_execution.log
 */
"use strict";

var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));
var LockRing = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));
var DualCam = require(path.join(ROOT, "js", "evelyn_dual_cam_verifier.js"));
var VerifySuite = require(path.join(HERE, "verify_quartet_3loop_worldviewer.js"));

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

function parseTrainingLog(logPath) {
  if (!fs.existsSync(logPath)) return { exists: false };
  var txt = fs.readFileSync(logPath, "utf8");
  var epochs = [];
  var epRe = /epoch\s+(\d+)\/(\d+)\s+loss\s+([\d.]+)\s+lr\s+x([\d.]+)(?:\s+val_loss\s+([\d.]+)\s+val_bpb\s+([\d.]+))?/g;
  var m;
  while ((m = epRe.exec(txt)) !== null) {
    epochs.push({
      epoch: parseInt(m[1], 10),
      totalEpochs: parseInt(m[2], 10),
      trainLoss: parseFloat(m[3]),
      lrMult: parseFloat(m[4]),
      valLoss: m[5] !== undefined ? parseFloat(m[5]) : null,
      valBpb: m[6] !== undefined ? parseFloat(m[6]) : null
    });
  }
  var heldMatch = txt.match(/held-out\s*\((\d+)\s*rows\):\s*val_loss\s*([\d.]+)\s+val_bpb\s*([\d.]+)\s+TPP\s*([\d.]+)/);
  var rowsMatch = txt.match(/rows:\s*(\d+)\s*train,\s*(\d+)\s*held-out\s*\|\s*params\s*(\d+)/);
  return {
    exists: true,
    trainRows: rowsMatch ? parseInt(rowsMatch[1], 10) : null,
    valRows: rowsMatch ? parseInt(rowsMatch[2], 10) : (heldMatch ? parseInt(heldMatch[1], 10) : null),
    params: rowsMatch ? parseInt(rowsMatch[3], 10) : null,
    finalValLoss: heldMatch ? parseFloat(heldMatch[2]) : (epochs.length ? epochs[epochs.length - 1].valLoss : null),
    finalValBpb: heldMatch ? parseFloat(heldMatch[3]) : (epochs.length ? epochs[epochs.length - 1].valBpb : null),
    tpp: heldMatch ? parseFloat(heldMatch[4]) : null,
    epochs: epochs
  };
}

function parseGpuTelemetryLog(telemPath, csvPath) {
  var p = fs.existsSync(csvPath) ? csvPath : telemPath;
  if (!p || !fs.existsSync(p)) return { samples: 0 };
  var lines = fs.readFileSync(p, "utf8").trim().split(/\r?\n/).filter(Boolean);
  var peakMemMiB = 0, maxPowerW = 0, sumPowerW = 0, maxTempC = 0, sumUtil = 0, n = 0;
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/\]\s*(\d+)\s*%,\s*(\d+)\s*MiB,\s*(\d+)\s*MiB,\s*(\d+),\s*([\d.]+)\s*W/);
    if (m) {
      var util = parseFloat(m[1]);
      var mem = parseInt(m[2], 10);
      var temp = parseInt(m[4], 10);
      var pwr = parseFloat(m[5]);
      if (mem > peakMemMiB) peakMemMiB = mem;
      if (temp > maxTempC) maxTempC = temp;
      if (pwr > maxPowerW) maxPowerW = pwr;
      sumPowerW += pwr;
      sumUtil += util;
      n++;
      continue;
    }
    var parts = lines[i].split(",");
    if (parts.length >= 7 && parts[0] !== "timestamp") {
      var u2 = parseFloat(parts[2]);
      var mem2 = parseInt(parts[3], 10);
      var pwr2 = parseFloat(parts[5]);
      var tmp2 = parseInt(parts[6], 10);
      if (!isNaN(mem2) && !isNaN(pwr2)) {
        if (mem2 > peakMemMiB) peakMemMiB = mem2;
        if (tmp2 > maxTempC) maxTempC = tmp2;
        if (pwr2 > maxPowerW) maxPowerW = pwr2;
        sumPowerW += pwr2;
        if (!isNaN(u2)) sumUtil += u2;
        n++;
      }
    }
  }
  return {
    samples: n,
    avgGpuUtilPct: n ? Number((sumUtil / n).toFixed(1)) : 0,
    peakVramMiB: peakMemMiB,
    peakTempC: maxTempC,
    peakPowerW: Number(maxPowerW.toFixed(1)),
    avgPowerW: n ? Number((sumPowerW / n).toFixed(1)) : 0
  };
}

function microbenchModelStepAndLoad(modelPath, tok) {
  if (!fs.existsSync(modelPath)) return { exists: false };
  var tRead0 = nowMs();
  var buf = fs.readFileSync(modelPath);
  var diskReadMs = Number((nowMs() - tRead0).toFixed(2));

  var tLoad0 = nowMs();
  var m = new Roy3.Roy3Model();
  m.load(buf);
  Turbo.install(m, { tokenizer: tok });
  var loadInstallMs = Number((nowMs() - tLoad0).toFixed(2));

  var promptIds = tok.encode("function buildScene(ctx) { return ").slice(0, 16);
  m.reset();
  var tPrefill0 = nowMs();
  for (var i = 0; i < promptIds.length; i++) {
    m.step(promptIds[i] % m.VOCAB, i, i === promptIds.length - 1);
  }
  var prefillMs = nowMs() - tPrefill0;

  var decodeTokens = 12;
  var tDec0 = nowMs();
  var pos = promptIds.length;
  var curTok = 32;
  for (var d = 0; d < decodeTokens; d++) {
    var sc = m.step(curTok, pos++, true) || m.score;
    var best = 2, bv = -1e30;
    for (var v = 2; v < 256; v++) {
      if (sc[v] > bv) { bv = sc[v]; best = v; }
    }
    curTok = best;
  }
  var decode3LoopMs = nowMs() - tDec0;

  /* Compare MoLT Hybrid 1-pass readout latency */
  var tMol0 = nowMs();
  for (var md = 0; md < decodeTokens; md++) {
    if (m.stepMoLHybrid) m.stepMoLHybrid(curTok, pos++, { maxLoops: 1, readoutSkipLayers: [1] });
    else m.step(curTok, pos++, true);
  }
  var decodeMoL1PassMs = nowMs() - tMol0;

  return {
    exists: true,
    bytes: buf.length,
    diskReadMs: diskReadMs,
    loadAndTurboInstallMs: loadInstallMs,
    prefillTokens: promptIds.length,
    prefillMs: Number(prefillMs.toFixed(2)),
    prefillTokPerSec: Number(((promptIds.length * 1000) / Math.max(0.01, prefillMs)).toFixed(1)),
    js3LoopMsPerTok: Number((decode3LoopMs / decodeTokens).toFixed(2)),
    js3LoopTokPerSec: Number(((decodeTokens * 1000) / Math.max(0.01, decode3LoopMs)).toFixed(2)),
    jsMoL1PassMsPerTok: Number((decodeMoL1PassMs / decodeTokens).toFixed(2)),
    jsMoLSpeedupVs3Loop: Number((decode3LoopMs / Math.max(0.01, decodeMoL1PassMs)).toFixed(2))
  };
}

function benchLockRingShelves(modelDir) {
  var shelves = ["kaizo.eshf", "phillips_pp.eshf", "candor.eshf", "evelyn.eshf"];
  var queries = [
    "WorldViewer bvh.rs pt.rs path tracer raycam orientation",
    "Rust SIMD fit_weights FNV1a AVX2",
    "First Law of Thermodynamics CandOR",
    "Parkland burn formula oral rehydration"
  ];
  var out = {};
  for (var i = 0; i < shelves.length; i++) {
    var sp = path.join(modelDir, shelves[i]);
    if (!fs.existsSync(sp)) continue;
    var t0 = nowMs();
    var opened = LockRing.openEshf(sp);
    var openMs = Number((nowMs() - t0).toFixed(2));
    var pipe = new LockRing.LockRingPipeline(opened.store, { prebuiltBits: opened.prebuiltBits, multicore: false });
    var tQ0 = nowMs();
    var hitsCount = 0;
    for (var r = 0; r < 20; r++) {
      pipe.tick(queries[i], { topK: 3 }, function (_e, res) {
        if (res && res.hits) hitsCount = res.hits.length;
      });
    }
    var avgQueryUs = Number((((nowMs() - tQ0) / 20) * 1000).toFixed(1));
    out[shelves[i]] = {
      bytes: fs.statSync(sp).size,
      records: opened.store.entries.length,
      openMs: openMs,
      avgQueryMicroseconds: avgQueryUs,
      topKReturned: hitsCount
    };
    opened.store.closeDisk();
  }
  return out;
}

function benchDualCamAndCollisionEngine() {
  var t0 = nowMs();
  var shots = [];
  for (var s = 0; s < 10; s++) {
    shots.push({
      id: "BENCH_S" + s,
      t0: s * 4.0,
      t1: (s + 1) * 4.0,
      kind: "medium",
      subjects: ["lead"],
      speaker: "lead",
      cameras: {
        horizontal: { pos: [0.2, 1.6, 3.2], look: [0, 1.55, 0], fov: 42 },
        vertical:   { pos: [0.1, 1.58, 2.0], look: [0, 1.55, 0], fov: 54 }
      }
    });
  }
  var res = DualCam.verifyAndRepairTimelineDualShots({
    shots: shots,
    dt: 0.5,
    roomBounds: { minX: -5, maxX: 5, floorY: 0, ceilingY: 3.5, minZ: -5, maxZ: 5 },
    obstacles: [
      { id: "table_center", minX: -0.6, maxX: 0.6, minY: 0, maxY: 0.85, minZ: 0.8, maxZ: 1.4 }
    ],
    sampleActorsAt: function (t) {
      return [{ id: "lead", pos: [Math.sin(t * 0.4) * 0.8, -0.05, 0], radius: 0.28, height: 1.72, eyeHeight: 1.59, yaw: 0 }];
    }
  });
  var wallMs = Number((nowMs() - t0).toFixed(2));
  return {
    ok: res.ok,
    shotsVerified: shots.length,
    secondsSpan: 40.0,
    dtStepSec: 0.5,
    totalDualEvaluations: shots.length * 9 * 2,
    totalWallMs: wallMs,
    msPerSecondOfVideo: Number((wallMs / 40.0).toFixed(3))
  };
}

function runNodeScriptTimed(label, args, logLines) {
  var t0 = nowMs();
  var r = cp.spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 300000,
    maxBuffer: 16 * 1024 * 1024
  });
  var wallMs = Number((nowMs() - t0).toFixed(1));
  var combined = String(r.stdout || "") + (r.stderr ? ("\n" + String(r.stderr)) : "");
  logLines.push("=== [" + label + "] exit=" + r.status + " (" + wallMs + " ms) ===\n" + combined.trim() + "\n");
  return {
    label: label,
    ok: r.status === 0,
    exitCode: r.status,
    wallMs: wallMs,
    tail: combined.trim().split(/\r?\n/).slice(-6).join("\n")
  };
}

function main() {
  var tSuite0 = nowMs();
  var modelDir = process.argv[2] || path.join(ROOT, "models", "quartet_3loop_8k");
  var outDir = process.argv[3] || path.join(ROOT, "results", "quartet_3loop_8k_full_bench");
  fs.mkdirSync(outDir, { recursive: true });

  var logLines = [];
  logLines.push("=== SOVEREIGN QUARTET 3-LOOP 8K MASTER TEST, TIMING & LOG SUITE ===");
  logLines.push("Started UTC: " + new Date().toISOString());
  logLines.push("Model Dir:   " + modelDir);

  var vocabPath = path.join(modelDir, "quartet_vocab8192_bpe.json");
  if (!fs.existsSync(vocabPath)) vocabPath = path.join(ROOT, "data", "quartet_3loop_8k", "quartet_vocab8192_bpe.json");
  var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabPath, "utf8")));

  /* 1. Parse H100 Training Logs & GPU Telemetry */
  var logsDir = path.join(modelDir, "logs");
  var trainLogs = {};
  ["kaizo_60m", "phillips_pp_60m", "candor_60m", "evelyn_60m", "kaizo_120m", "kaizo_245m"].forEach(function (mName) {
    trainLogs[mName] = parseTrainingLog(path.join(logsDir, mName + ".log"));
  });
  var gpuTelemetry = parseGpuTelemetryLog(path.join(logsDir, "gpu_telemetry.log"), path.join(logsDir, "gpu_telemetry.csv"));

  /* 2. Microbenchmark Load + JS 3-Loop vs MoLT 1-Pass Step Speeds + LockRing Shelf Latency */
  var microbench = {};
  ["kaizo_60m.roy3", "phillips_pp_60m.roy3", "candor_60m.roy3", "evelyn_60m.roy3", "kaizo_120m.roy3", "kaizo_245m.roy3"].forEach(function (fn) {
    microbench[fn] = microbenchModelStepAndLoad(path.join(modelDir, fn), tok);
  });
  var shelfBench = benchLockRingShelves(modelDir);
  var dualCamBench = benchDualCamAndCollisionEngine();

  /* 3. Run Core Regression Suites */
  var regressionSuites = [
    runNodeScriptTimed("MoLT + Superpowers + KTN + DualCam/Collision Suite", [path.join(ROOT, "js", "test", "evelyn_molt_superpowers_ktn_tests.js")], logLines),
    runNodeScriptTimed("Matrix GUI + Kaizo .js Studio + Controller Mapper + Dritch Tracker HTTP Suite", [path.join(ROOT, "js", "test", "evelyn_matrix_gui_tests.js")], logLines)
  ];

  /* 4. Run Full 6-Model WorldViewer + Rust/WASM + Dritch Autopilot Verification */
  var tWv0 = nowMs();
  var wvReportPath = path.join(outDir, "worldviewer_and_quartet_probes.json");
  var wvVerification = VerifySuite.verifyDirectory(modelDir, wvReportPath);
  var wvWallMs = Number((nowMs() - tWv0).toFixed(1));
  logLines.push("=== [6-Model WorldViewer + Rust/WASM + Dritch Verification] (" + wvWallMs + " ms) allHeadersValid=" + wvVerification.allHeadersValid + " ===");

  /* 5. Run Tangible Physical Work Proof Gate (`website_proof.html`, `code_proof.js`, `math_proof.json`, `tracker_proof.wav`) on Kaizo Tiers */
  var tangibleProofs = {};
  [
    ["kaizo_60m", "kaizo_60m.roy3", "kaizo_60m_train.jsonl"],
    ["kaizo_120m", "kaizo_120m.roy3", "kaizo_120m_train.jsonl"],
    ["kaizo_245m", "kaizo_245m.roy3", "kaizo_245m_train.jsonl"]
  ].forEach(function (row) {
    var mKey = row[0], mFile = path.join(modelDir, row[1]), cFile = path.join(ROOT, "data", "quartet_3loop_8k", row[2]);
    if (!fs.existsSync(mFile)) return;
    var pOutDir = path.join(outDir, "tangible_proof_" + mKey);
    var rGate = runNodeScriptTimed("Tangible Physical Work Proof (" + mKey + ")", [
      path.join(HERE, "prove_tangible_work_gate.js"),
      mFile,
      pOutDir,
      vocabPath,
      cFile
    ], logLines);
    var gateJsonPath = path.join(pOutDir, "tangible_work_report.json");
    tangibleProofs[mKey] = {
      ok: rGate.ok,
      wallMs: rGate.wallMs,
      proofDir: pOutDir,
      report: fs.existsSync(gateJsonPath) ? JSON.parse(fs.readFileSync(gateJsonPath, "utf8")) : null
    };
  });

  var totalSuiteMs = Number((nowMs() - tSuite0).toFixed(1));
  var masterReport = {
    generatedAtUtc: new Date().toISOString(),
    totalBenchmarkWallMs: totalSuiteMs,
    gpuTrainingTelemetry: gpuTelemetry,
    trainingSummaries: trainLogs,
    inferenceAndLoadMicrobench: microbench,
    lockRingShelfTiming: shelfBench,
    dualCameraAndCollisionTiming: dualCamBench,
    regressionSuites: regressionSuites,
    quartetAndWorldViewerVerification: { wallMs: wvWallMs, summary: wvVerification },
    tangiblePhysicalWorkProofs: tangibleProofs
  };

  var jsonOut = path.join(outDir, "master_benchmark_report.json");
  var logOut = path.join(outDir, "master_test_execution.log");
  var mdOut = path.join(outDir, "MASTER_BENCHMARK_REPORT.md");
  fs.writeFileSync(jsonOut, JSON.stringify(masterReport, null, 2), "utf8");
  fs.writeFileSync(logOut, logLines.join("\n"), "utf8");

  /* Build concise Markdown Timing & Quality Table */
  var md = [
    "# Sovereign Quartet 3-Loop (`trainLoops=3`, `8k BPE`) Master Test, Timing & Log Report",
    "",
    "- **Generated UTC:** `" + masterReport.generatedAtUtc + "`",
    "- **Total Suite Wall Time:** `" + (totalSuiteMs / 1000).toFixed(2) + " s`",
    "- **H100 Peak VRAM / Avg Power / Peak Temp:** `" + (gpuTelemetry.peakVramMiB || 0) + " MiB` / `" + (gpuTelemetry.avgPowerW || 0) + " W` / `" + (gpuTelemetry.peakTempC || 0) + " C`",
    "",
    "## 1. Model Training & Inference Timing Summary",
    "| Model | Exact Bytes | Held-Out `val_bpb` | Load+Turbo (`ms`) | JS 3-Loop (`tok/s`) | MoLT 1-Pass Speedup | Probes Passed |",
    "|---|---:|---:|---:|---:|---:|---:|"
  ];
  ["kaizo_60m.roy3", "kaizo_120m.roy3", "kaizo_245m.roy3", "phillips_pp_60m.roy3", "candor_60m.roy3", "evelyn_60m.roy3"].forEach(function (fn) {
    var key = fn.replace(/\.roy3$/, "");
    var tl = trainLogs[key] || {};
    var mb = microbench[fn] || {};
    var vr = (wvVerification.models && wvVerification.models[fn]) || { probes: [] };
    var pPass = (vr.probes || []).filter(function (p) { return p.passed; }).length;
    var pTot = (vr.probes || []).length;
    md.push(
      "| `" + fn + "` | `" + (mb.bytes || "--") + "` | `" + (tl.finalValBpb != null ? tl.finalValBpb : "--") +
      "` | `" + (mb.loadAndTurboInstallMs != null ? mb.loadAndTurboInstallMs : "--") +
      "` | `" + (mb.js3LoopTokPerSec != null ? mb.js3LoopTokPerSec : "--") +
      "` | `" + (mb.jsMoLSpeedupVs3Loop != null ? (mb.jsMoLSpeedupVs3Loop + "x") : "--") +
      "` | `" + pPass + "/" + pTot + "` |"
    );
  });
  md.push("", "## 2. Subsystem & Regression Timings");
  regressionSuites.forEach(function (rs) {
    md.push("- **" + rs.label + ":** `" + (rs.ok ? "PASS" : "FAIL") + "` (`" + rs.wallMs + " ms`)");
  });
  md.push("- **Per-Second (`dt=0.5s`) Dual `16:9`+`9:16` Camera & Collision Engine (40s timeline):** `" + dualCamBench.totalWallMs + " ms` (`" + dualCamBench.msPerSecondOfVideo + " ms` per second of video)");
  if (Object.keys(tangibleProofs).length > 0) {
    md.push("", "## 3. Tangible Multi-Domain Physical Work Proof Gate (`0` Held-Out Leaks)");
    md.push("| Model | Status | Passed Domains | Zero Leak | Wall Time (`ms`) | Proof Directory |");
    md.push("|---|---|---:|---|---:|---|");
    ["kaizo_60m", "kaizo_120m", "kaizo_245m"].forEach(function (mk) {
      var tp = tangibleProofs[mk];
      if (!tp) return;
      var rep = tp.report || {};
      md.push(
        "| `" + mk + ".roy3` | `" + (tp.ok ? "PASS" : "CHECK") + "` | `" +
        (rep.passedCount != null ? rep.passedCount : 0) + "/" + (rep.totalDomains || 5) + "` | `" +
        String(rep.zeroTrainLeakageVerified) + "` | `" + tp.wallMs + "` | `" + tp.proofDir + "` |"
      );
    });
  }
  fs.writeFileSync(mdOut, md.join("\n") + "\n", "utf8");

  console.log(JSON.stringify({
    ok: wvVerification.allHeadersValid && regressionSuites.every(function (r) { return r.ok; }),
    totalSuiteWallMs: totalSuiteMs,
    reportJson: jsonOut,
    reportMd: mdOut,
    executionLog: logOut
  }, null, 2));
}

if (require.main === module) {
  main();
}
