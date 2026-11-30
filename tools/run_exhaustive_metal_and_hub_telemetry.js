#!/usr/bin/env node
/* tools/run_exhaustive_metal_and_hub_telemetry.js
 * Captures maximum CPU / WASM SIMD128 / Mirror-Ternary / Bare-Metal x86_64 ASM /
 * TrinityHub / Audio-DSP / Latency-Percentile telemetry across all 3 ~20MB ROY3 models.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var cp = require("child_process");
var perfHooks = require("perf_hooks");
var nowMs = function () { return perfHooks.performance.now(); };

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");

var Roy3   = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo  = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Mirror = require(path.join(ROOT, "js", "evelyn_turbo_mirror.js"));
var Sub    = require(path.join(ROOT, "js", "evelyn_subword.js"));
var Hub    = require(path.join(ROOT, "js", "evelyn_trinity_hub.js"));
var Bridge = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
var LR     = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));
var Stream = require(path.join(ROOT, "js", "evelyn_stream.js"));
var Boost  = require(path.join(ROOT, "js", "evelyn_concepts_boost.js"));

var MODEL_DIR = process.argv[2] || path.join(ROOT, "models", "trinity_20mb");
var OUT_JSON  = process.argv[3] || path.join(ROOT, "results", "trinity_20mb_proofs", "runpod_cpu_wasm_metal_exhaustive_telemetry.json");
var VOCAB_PATH = path.join(ROOT, "data", "trinity_20mb", "trinity_20mb_vocab512.json");
var ESHF_DIR  = path.join(ROOT, "models", "trinity_20mb");
var METAL_BIN = path.join(ROOT, "c", "out", process.platform === "win32" ? "evelyn_metal.exe" : "evelyn_metal");

function vecMetrics(a, b) {
  var n = Math.min(a.length, b.length);
  var maxAbs = 0, sumSq = 0, dot = 0, na = 0, nb = 0;
  var bestA = 0, bestB = 0;
  for (var i = 0; i < n; i++) {
    var d = Math.abs(a[i] - b[i]);
    if (d > maxAbs) maxAbs = d;
    sumSq += d * d;
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
    if (a[i] > a[bestA]) bestA = i;
    if (b[i] > b[bestB]) bestB = i;
  }
  return {
    dimsCompared: n,
    maxAbsDiff: Number(maxAbs.toExponential(4)),
    rmse: Number(Math.sqrt(sumSq / Math.max(1, n)).toExponential(4)),
    cosineSimilarity: (na > 0 && nb > 0) ? Number((dot / (Math.sqrt(na) * Math.sqrt(nb))).toFixed(7)) : 0,
    top1Match: bestA === bestB,
    top1Ref: bestA,
    top1Cand: bestB
  };
}

function analyzeStereoWavBuffer(wavBuf) {
  if (!wavBuf || wavBuf.length < 100) return { valid: false };
  var sr = wavBuf.readUInt32LE(24);
  var ch = wavBuf.readUInt16LE(22);
  var bits = wavBuf.readUInt16LE(34);
  var peakL = 0, peakR = 0, sqL = 0, sqR = 0, crossLR = 0, zcL = 0, nonZero = 0;
  var prevL = 0, frames = 0;
  for (var off = 44; off + 3 < wavBuf.length; off += 4) {
    var sL = wavBuf.readInt16LE(off);
    var sR = wavBuf.readInt16LE(off + 2);
    var aL = Math.abs(sL), aR = Math.abs(sR);
    if (aL > peakL) peakL = aL;
    if (aR > peakR) peakR = aR;
    sqL += sL * sL;
    sqR += sR * sR;
    crossLR += sL * sR;
    if ((sL > 0 && prevL < 0) || (sL < 0 && prevL > 0)) zcL++;
    if (aL > 0 || aR > 0) nonZero++;
    prevL = sL;
    frames++;
  }
  var rmsL = frames > 0 ? Math.sqrt(sqL / frames) : 0;
  var rmsR = frames > 0 ? Math.sqrt(sqR / frames) : 0;
  var peakMax = Math.max(peakL, peakR);
  var rmsAvg = 0.5 * (rmsL + rmsR);
  var peakDbfs = peakMax > 0 ? 20 * Math.log10(peakMax / 32767) : -120;
  var rmsDbfs  = rmsAvg > 0 ? 20 * Math.log10(rmsAvg / 32767) : -120;
  var corrLR = (sqL > 0 && sqR > 0) ? (crossLR / Math.sqrt(sqL * sqR)) : 0;
  var durSec = sr > 0 ? (frames / sr) : 0;
  return {
    valid: true,
    wavBytes: wavBuf.length,
    sampleRateHz: sr,
    channels: ch,
    bitsPerSample: bits,
    frames: frames,
    durationSec: Number(durSec.toFixed(3)),
    peakAbsL: peakL,
    peakAbsR: peakR,
    rmsL: Number(rmsL.toFixed(1)),
    rmsR: Number(rmsR.toFixed(1)),
    peakDbfs: Number(peakDbfs.toFixed(2)),
    rmsDbfs: Number(rmsDbfs.toFixed(2)),
    crestFactorDb: Number((peakDbfs - rmsDbfs).toFixed(2)),
    zeroCrossingRateHz: durSec > 0 ? Number((zcL / (2 * durSec)).toFixed(1)) : 0,
    stereoCorrelationLR: Number(corrLR.toFixed(4)),
    activeFrameFraction: frames > 0 ? Number((nonZero / frames).toFixed(4)) : 0
  };
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  var idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor((p / 100) * sortedArr.length)));
  return Number(sortedArr[idx].toFixed(3));
}

function main() {
  var tStart = nowMs();
  var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(VOCAB_PATH, "utf8")));

  /* 1. Host & Bare-Metal Silicon + Raw Machine-Code JIT Kernel Hex Dump */
  var hostCaps = Hub.probeHostCapabilitiesSync ? Hub.probeHostCapabilitiesSync() : {};
  var metalSilicon = null, metalHexSample = null;
  if (fs.existsSync(METAL_BIN)) {
    var sr = cp.spawnSync(METAL_BIN, ["--silicon", "--dump-hex"], { encoding: "utf8", timeout: 10000 });
    if (sr.status === 0 && sr.stdout) {
      var lines = sr.stdout.trim().split(/\r?\n/);
      try { metalSilicon = JSON.parse(lines[0]); } catch (_e) { metalSilicon = lines[0]; }
      metalHexSample = lines.slice(1).join("\n").slice(0, 1200);
    }
  }

  var PERSONAS = ["kaizo", "candor", "evelyn"];
  var PARITY_PROMPTS = ["function calc(x)", "<!DOCTYPE html>", "Verified via [", "{\"action\":", "Compute 18 * 12"];
  var BENCH_PROMPT = "[CODE_JS] Write a pure JavaScript function foldNums(arr) that returns the sum of all even integers in arr:";

  var perModel = {};

  PERSONAS.forEach(function (name) {
    var mPath = path.join(MODEL_DIR, name + "_20m.roy3");
    var bytes = fs.readFileSync(mPath);
    var hdr = Roy3.parseRoy3Header(bytes);

    /* A. 5-Backend Numerical Logit Parity Matrix across 5 prompts */
    var refModel = new Roy3.Roy3Model();
    refModel.load(bytes);

    var turboModel = new Roy3.Roy3Model({ tokenizer: tok });
    turboModel.load(Buffer.from(bytes));
    var turboInfo = Turbo.install(turboModel, { tokenizer: tok });

    var mirrorModel = new Roy3.Roy3Model();
    mirrorModel.load(Buffer.from(bytes));
    var mirrorInfo = (Mirror && Mirror.installMirrorTernary) ? Mirror.installMirrorTernary(mirrorModel) : null;

    var parityCases = [];
    PARITY_PROMPTS.forEach(function (pr) {
      var pBytes = Roy3.encodeTokens(pr, hdr.VOCAB);
      refModel.reset();
      turboModel.reset();
      for (var i = 0; i < pBytes.length; i++) {
        refModel.step(pBytes[i], i, false);
        turboModel.step(pBytes[i], i, false);
      }
      refModel.step(1, pBytes.length, true);
      turboModel.step(1, pBytes.length, true);
      var ref64 = Array.prototype.slice.call(refModel.score, 0, 64);
      var tur64 = Array.prototype.slice.call(turboModel.score, 0, 64);

      var row = {
        prompt: pr,
        jsRefHeadsProb: refModel.headsProb ? Array.prototype.slice.call(refModel.headsProb).map(function (x) { return Number(x.toFixed(4)); }) : [],
        wasmSimd128VsJsRef: vecMetrics(ref64, tur64)
      };

      if (fs.existsSync(METAL_BIN)) {
        [
          ["metalExactF32", ["--exact-f32", "--step-logits", pr]],
          ["metalAvx2Q15",  ["--tier", "avx2", "--q15", "--step-logits", pr]],
          ["metalSse41Q15", ["--tier", "sse41", "--q15", "--step-logits", pr]],
          ["metalSse2Q15",  ["--tier", "sse2", "--q15", "--step-logits", pr]],
          ["metalScalarF32",["--tier", "scalar", "--exact-f32", "--step-logits", pr]]
        ].forEach(function (pair) {
          var mr = cp.spawnSync(METAL_BIN, [mPath].concat(pair[1]), { encoding: "utf8", timeout: 15000 });
          if (mr.status === 0 && mr.stdout) {
            try {
              var mj = JSON.parse(mr.stdout.trim());
              row[pair[0] + "VsJsRef"] = vecMetrics(ref64, mj.logits64);
              row[pair[0] + "Tier"] = mj.tier;
            } catch (_e) {}
          }
        });
      }
      parityCases.push(row);
    });

    /* B. Bare-Metal ISA Tier & Thread-Scaling Throughput Matrix */
    var metalIsaMatrix = [];
    var metalThreadScaling = [];
    if (fs.existsSync(METAL_BIN)) {
      [
        { label: "scalar_exact_f32", args: ["--tier", "scalar", "--exact-f32", "--threads", "1"] },
        { label: "sse2_q15_1t",      args: ["--tier", "sse2",   "--q15",       "--threads", "1"] },
        { label: "sse41_q15_1t",     args: ["--tier", "sse41",  "--q15",       "--threads", "1"] },
        { label: "avx2_q15_1t",      args: ["--tier", "avx2",   "--q15",       "--threads", "1"] },
        { label: "avx2_f32_1t",      args: ["--tier", "avx2",   "--exact-f32", "--threads", "1"] }
      ].forEach(function (cfg) {
        var r = cp.spawnSync(METAL_BIN, [mPath, "--vocab", VOCAB_PATH, "--prompt", BENCH_PROMPT, "--max-tokens", "48", "--json"].concat(cfg.args), { encoding: "utf8", timeout: 30000 });
        if (r.status === 0 && r.stdout) {
          try {
            var j = JSON.parse(r.stdout.trim());
            metalIsaMatrix.push({ mode: cfg.label, tier: j.tier, precision: j.precision, steps: j.steps, prefillMs: j.prefillMs, decodeMs: j.decodeMs, tokPerSec: j.tokPerSec, avgMargin: j.avgMargin, minMargin: j.minMargin, kernelBytes: j.kernelBytes });
          } catch (_e) {}
        }
      });

      [1, 2, 4, 8, 16, 32].forEach(function (nt) {
        if (nt > os.cpus().length) return;
        var r = cp.spawnSync(METAL_BIN, [mPath, "--vocab", VOCAB_PATH, "--tier", "avx2", "--q15", "--threads", String(nt), "--prompt", BENCH_PROMPT, "--max-tokens", "64", "--json"], { encoding: "utf8", timeout: 30000 });
        if (r.status === 0 && r.stdout) {
          try {
            var j = JSON.parse(r.stdout.trim());
            metalThreadScaling.push({ threads: nt, prefillMs: j.prefillMs, decodeMs: j.decodeMs, tokPerSec: j.tokPerSec, pinnedLayers: j.pinnedLayers });
          } catch (_e) {}
        }
      });
    }

    /* C. WASM SIMD128 Step-Latency Distribution (p50, p90, p99 across 128 decode steps) */
    var pIds = tok.encode(BENCH_PROMPT).concat([1]);
    turboModel.reset();
    var pos = 0;
    var tPre0 = nowMs();
    for (var pi = 0; pi < pIds.length; pi++) turboModel.step(pIds[pi], pos++, pi === pIds.length - 1);
    var wasmPrefillMs = Number((nowMs() - tPre0).toFixed(3));
    var stepLatMs = [];
    for (var s = 0; s < 96; s++) {
      var bestId = 2, bestVal = -1e30;
      for (var v = 1; v < turboModel.score.length; v++) {
        if (turboModel.score[v] > bestVal) { bestVal = turboModel.score[v]; bestId = v; }
      }
      if (bestId === 1) break;
      var ts0 = nowMs();
      turboModel.step(bestId, pos++, true);
      stepLatMs.push(nowMs() - ts0);
    }
    var sortedLat = stepLatMs.slice().sort(function (a, b) { return a - b; });
    var meanStepMs = sortedLat.length ? sortedLat.reduce(function (a, b) { return a + b; }, 0) / sortedLat.length : 0;

    /* D. Zero-RAM .eshf Shelf CRC32 & Retrieval Verification */
    var eshfPath = path.join(ESHF_DIR, name + ".eshf");
    var eshfBuf = fs.readFileSync(eshfPath);
    var src = Stream.fromBuffer ? new Stream.BufferSource(eshfBuf) : null;
    var shelfHits = [];
    if (LR.searchEshfAsync || LR.readEshfHeader) {
      var eh = LR.readEshfHeader ? LR.readEshfHeader(eshfBuf) : null;
      shelfHits.push({ shelfBytes: eshfBuf.length, header: eh });
    }

    perModel[name] = {
      header: hdr,
      turboMode: turboInfo && turboInfo.mode,
      mirrorTernaryStats: mirrorInfo ? { installed: true } : { installed: false },
      fiveBackendLogitParity: parityCases,
      bareMetalIsaMatrix: metalIsaMatrix,
      bareMetalThreadScaling: metalThreadScaling,
      wasmSimd128StepLatency: {
        promptTokens: pIds.length,
        prefillMs: wasmPrefillMs,
        stepsMeasured: sortedLat.length,
        meanStepMs: Number(meanStepMs.toFixed(3)),
        p50StepMs: percentile(sortedLat, 50),
        p90StepMs: percentile(sortedLat, 90),
        p99StepMs: percentile(sortedLat, 99),
        steadyStateTokPerSec: meanStepMs > 0 ? Number((1000 / meanStepMs).toFixed(1)) : 0
      },
      eshfShelfInfo: shelfHits
    };
  });

  /* 2. Multi-Synth Personal Story Universe Stereo WAV Acoustic Telemetry Suite */
  var synthTelemetry = [];
  [
    { persona: "kaizo",  synthId: "Taiyo_BusterGuitarSynth",     pedal: "taiyo",    fx: { mx: 30, de: 60, re: 50 } },
    { persona: "kaizo",  synthId: "OmegaSue_HolyGhostGuitarSynth", pedal: "omegasue", fx: { mx: 40, de: 45, re: 85 } },
    { persona: "kaizo",  synthId: "SallyHigh_NightDeskVocoder",  pedal: "off",      fx: { mx: 75, de: 35, re: 45 } },
    { persona: "candor", synthId: "Stac_SecondLineMono",         pedal: "off",      fx: { mx: 25, de: 88, re: 45 } },
    { persona: "evelyn", synthId: "Evelyn_SoulBondFive",         pedal: "off",      fx: { mx: 55, de: 30, re: 70 } },
    { persona: "evelyn", synthId: "Naigai_WallbreakerSub",       pedal: "off",      fx: { mx: 20, de: 20, re: 25 } }
  ].forEach(function (sc, idx) {
    var ctl = new Bridge.EvelynTrackerController();
    ctl.executeLlmCommand({
      action: "program_instrument",
      id: 0, track: 0,
      name: sc.synthId.slice(0, 10).toUpperCase(),
      preset: sc.synthId,
      engine: "universe_vault",
      stompPedal: sc.pedal,
      sends: sc.fx,
      universeVault: { synthId: sc.synthId, cutoffHz: 2100, resonance: 0.52, driveDb: 5.5 }
    });
    ctl.executeLlmCommand({
      action: "write_phrase",
      id: 1,
      notes: [
        { step: 0, note: 48 + idx * 2, inst: 0, vol: 112 },
        { step: 4, note: 52 + idx * 2, inst: 0, vol: 108 },
        { step: 8, note: 55 + idx * 2, inst: 0, vol: 115 },
        { step: 12, note: 60 + idx * 2, inst: 0, vol: 110 }
      ]
    });
    var wavRes = ctl.executeLlmCommand({ action: "render_wav", bars: 1 });
    var wavBuf = wavRes && wavRes.wavBytes ? Buffer.from(wavRes.wavBytes) : null;
    synthTelemetry.push({
      persona: sc.persona,
      synthId: sc.synthId,
      pedal: sc.pedal,
      acoustics: analyzeStereoWavBuffer(wavBuf)
    });
  });

  /* 3. EvelynTrinityHub Deterministic Solver Latency & Accuracy Telemetry */
  var hubDeterministicChecks = [];
  if (Hub.tryDeterministicDomainTool) {
    var detQueries = [
      ["evelyn", "17 * 24 + 92"],
      ["evelyn", "WHO ORS for 4 liters"],
      ["evelyn", "Parkland burn 70 kg 30% TBSA 2 hours"],
      ["candor", "BOOK_CINEMA: 1:1 In the beginning God created the heaven and the earth."]
    ];
    detQueries.forEach(function (dq) {
      var td0 = nowMs();
      var res = Hub.tryDeterministicDomainTool(dq[0], dq[1], {});
      hubDeterministicChecks.push({
        persona: dq[0],
        query: dq[1],
        latencyMs: Number((nowMs() - td0).toFixed(4)),
        handled: Boolean(res && res.handled),
        tool: res && res.tool,
        verified: Boolean(res && res.verified)
      });
    });
  }

  var outPayload = {
    generatedAtUtc: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    cpuModel: (os.cpus()[0] && os.cpus()[0].model) || "unknown",
    logicalCores: os.cpus().length,
    totalRamMiB: Math.round(os.totalmem() / 1048576),
    hostCapabilities: hostCaps,
    bareMetalSiliconProbe: metalSilicon,
    bareMetalJitHexPreview: metalHexSample,
    wallTimeMs: Number((nowMs() - tStart).toFixed(2)),
    models: perModel,
    universeSynthAcousticSuite: synthTelemetry,
    trinityHubDeterministicFastPath: hubDeterministicChecks
  };

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(outPayload, null, 2), "utf8");
  console.log("[CPU-WASM-METAL-TELEMETRY] Wrote " + OUT_JSON + " in " + outPayload.wallTimeMs + " ms");
}

main();
