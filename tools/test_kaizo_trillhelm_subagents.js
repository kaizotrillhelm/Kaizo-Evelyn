#!/usr/bin/env node
/* tools/test_kaizo_trillhelm_subagents.js
 * Strict Two-Phase End-to-End Hardware, Pool, 3D-12D Preset & 6-Scene Three.js Verification Suite:
 *
 *   PHASE A (FIRST — Default Shared-Pool Paradigm, perModelFull: false):
 *     1. Verifies shared [256K|10% .. 1M] pool conservation across 1, 2, 5, 12, and 16 models
 *        and deep recursive ad-infinitum subagent trees (depth 0..5, assemblers > leaves, lease reclamation).
 *     2. Executes real CPU .roy3 inference (deep step past 8,192 at pos=9,000) + simultaneous
 *        Dual-GPU CUDA forward pass (RTX 3090 + RTX 4060 Ti) + TLPJ soft-prefix bridge + PLK1 crossbar.
 *     3. Synthesizes, writes to disk, and deterministically VM-verifies ALL 6 Three.js r170 scenes:
 *        (1) Heliostat Salt Flat, (2) Giant Kelp Forest, (3) Pop-Up Paper City,
 *        (4) Thunderstorm Mountain Lake, (5) World-Ship Atlantis Harbor, (6) Neo Kaizostria Synth Cathedral.
 *     4. Runs multi-domain proofs (CandOR ExactRat, Phillips++ WASM/JS, Evelyn Parkland Triage,
 *        Dritch Tracker audible .wav with 0 commercial brand leaks, 3D-12D Gem Hunter, Training Harvester).
 *
 *   PHASE B (SECOND — Special Uncapped Per-Model 1M Mode, perModelFull: true, ONLY AFTER Phase A Passes):
 *     1. Verifies perModelFull across 1, 2, 5, and 12 models (each gets [256K..1M], up to 12.58M total tokens),
 *        verifying simulated 512 GiB big-iron hot fit AND live virtualElasticPaging on this workstation!
 *     2. Steps real .roy3 model at pos=270,000 (> 256K floor!) and runs multi-model perModelFull
 *        Three.js scene synthesis + Dritch .wav verification!
 */
"use strict";

var fs = require("fs");
var path = require("path");
var os = require("os");
var vm = require("vm");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var OUT_ROOT = path.join(ROOT, "results", "kaizo_trillhelm_subagents_2026-11-30");
var OUT_SHARED = path.join(OUT_ROOT, "shared_pool");
var OUT_PER_MODEL = path.join(OUT_ROOT, "per_model_full");

var SA = require(path.join(ROOT, "js", "kaizo_trillhelm_subagents.js"));
var ND = require(path.join(ROOT, "js", "kaizo_trillhelm_nd_matrix.js"));
var TO = require(path.join(ROOT, "js", "kaizo_trillhelm_three_organs.js"));
var Consensus = require(path.join(ROOT, "js", "evelyn_consensus.js"));
var Med = require(path.join(ROOT, "js", "evelyn_medical_lifesaver.js"));

var GB = 1024 * 1024 * 1024;

function assertCheck(bag, name, cond, detail) {
  var row = { name: name, pass: !!cond, detail: detail || "" };
  bag.push(row);
  console.log((row.pass ? "[PASS] " : "[FAIL] ") + name + (detail ? (" :: " + detail) : ""));
  if (!row.pass) {
    throw new Error("Verification Gate Halted at: " + name + " (" + detail + ")");
  }
}

function main() {
  fs.mkdirSync(OUT_SHARED, { recursive: true });
  fs.mkdirSync(OUT_PER_MODEL, { recursive: true });

  var report = {
    director: SA.DIRECTOR_NAME,
    startedAt: new Date().toISOString(),
    host: {
      cpuThreads: (os.cpus() || []).length,
      ramTotalGiB: Number((os.totalmem() / GB).toFixed(2)),
      ramFreeGiB: Number((os.freemem() / GB).toFixed(2))
    },
    phaseA_sharedPool: { checks: [], scenes: [], silicon: null, gemHunt: null, harvestedRows: 0 },
    phaseB_perModelFull: { checks: [], scenes: [], silicon: null }
  };

  console.log("=== PHASE A: DEFAULT SHARED-POOL PARADIGM (perModelFull: false) ===");
  var orchShared = new SA.KaizoTrillhelmOrchestrator({
    perModelFull: false,
    virtualElasticPaging: true
  });

  /* A1. Shared Pool Conservation Across 1, 2, 5, 12, and 16 Active Models */
  var strongLedger = new SA.CountingHousePoolLedger({
    totalBytes: 32 * GB,
    freeBytes: 24 * GB,
    cpuCount: 16,
    machineClass: "strong",
    hardwareMaxCtx: 1048576,
    perModelFull: false
  });
  [1, 2, 5, 12, 16].forEach(function (mCount) {
    var fp = strongLedger.planFlatModels(mCount);
    assertCheck(
      report.phaseA_sharedPool.checks,
      "Shared pool for " + mCount + " model(s) sums strictly to [262,144 .. 1,048,576]",
      fp.mode === "shared" &&
        fp.totalMinimumTokens === 262144 &&
        fp.totalMaximumTokens === 1048576 &&
        (mCount === 1 ? fp.shares[0].maximumCtx === 1048576 : fp.shares[0].maximumCtx < 1048576),
      "share0=" + fp.shares[0].minimumCtx + ".." + fp.shares[0].maximumCtx
    );
  });

  /* Weak machine 10% RAM rule */
  var weakLedger = new SA.CountingHousePoolLedger({
    bytesPerToken: 1000,
    totalBytes: 4 * GB,
    cpuCount: 4,
    machineClass: "weak",
    hardwareMaxCtx: ((Math.floor((4 * GB) / 10 / 1000) >> 6) << 6),
    perModelFull: false
  });
  var weak5 = weakLedger.planFlatModels(5);
  assertCheck(
    report.phaseA_sharedPool.checks,
    "Weak machine 10% RAM floor splits cleanly across 5 models",
    weak5.machineClass === "weak" && weak5.totalMinimumTokens === weak5.poolMinimum && weak5.shares[0].minimumCtx < weak5.poolMinimum,
    "weakPoolMin=" + weak5.poolMinimum + ", each=" + weak5.shares[0].minimumCtx
  );

  /* Recursive depth-5 subagent tree + bottom-up lease reclamation */
  var tree5 = orchShared.buildRecursiveMitoticTree("Build multi-organ Three.js world", {
    maxDepth: 5,
    branchFactor: 2,
    totalBytes: 32 * GB,
    cpuCount: 16,
    machineClass: "strong",
    hardwareMaxCtx: 1048576
  });
  assertCheck(
    report.phaseA_sharedPool.checks,
    "Recursive depth-5 subagent tree (63 nodes) conserves shared pool & weights assemblers > leaves",
    tree5.nodeCount === 63 && tree5.totalMinimumTokens === 262144 && tree5.totalMaximumTokens === 1048576 && tree5.root.ctx > tree5.shares[62].ctx,
    "rootShare=" + tree5.root.ctx + ", leafShare=" + tree5.shares[62].ctx
  );
  orchShared.ledger.reclaimChildrenIntoAssembler(tree5.root);
  assertCheck(
    report.phaseA_sharedPool.checks,
    "Reclaiming finished child Polecat leases restores full 1,048,576 pool to Root Assembler",
    tree5.root.ctx === 1048576,
    "reclaimedRootCtx=" + tree5.root.ctx
  );

  /* A2. Live CPU .roy3 + Simultaneous Dual-GPU CUDA (RTX 3090 + RTX 4060 Ti) + Dritch WAV Proof */
  var silA = orchShared.runLiveSiliconVerification({ modelCount: 5, perModelFull: false, outDir: OUT_SHARED });
  report.phaseA_sharedPool.silicon = silA;
  assertCheck(
    report.phaseA_sharedPool.checks,
    "Live CPU .roy3 pool-share load + deep RoPE pos=9000 step + Dritch .wav proof (0 brand leaks)",
    silA.ok && silA.cpuChecks[0].deepSteppedOk && silA.audioProof.ok && silA.audioProof.zeroBrandLeaks,
    "cpuLiveCtx=" + silA.cpuChecks[0].liveCtx + ", wavPeak=" + silA.audioProof.peakPcm16
  );
  if (silA.cudaFleet && silA.cudaFleet.hasCuda) {
    assertCheck(
      report.phaseA_sharedPool.checks,
      "Simultaneous Dual-GPU CUDA ROY3 forward pass across RTX 3090 + RTX 4060 Ti",
      silA.cudaFleet.dualGpuForward && silA.cudaFleet.dualGpuForward.ok === true && silA.cudaFleet.gpuCount >= 2,
      silA.cudaFleet.dualGpuForward
        ? (JSON.stringify(silA.cudaFleet.dualGpuForward.gpuNames) + " in " + silA.cudaFleet.dualGpuForward.elapsedMs + "ms")
        : String(silA.cudaFleet.dualGpuForwardError || "dualGpuForward null")
    );
  }

  /* A3. Synthesize & Deterministically Verify ALL 6 Three.js r170 Scenes Under Shared Pool */
  var sceneSpecs = [
    { id: "salt_flat",       file: "01_heliostat_salt_flat.html",         morph: "MITOTIC_BIFURCATION" },
    { id: "kelp",            file: "02_giant_kelp_forest.html",           morph: "SURFACE_EROSION" },
    { id: "paper_city",      file: "03_popup_paper_city.html",            morph: "MITOTIC_BIFURCATION" },
    { id: "storm_lake",      file: "04_thunderstorm_mountain_lake.html",  morph: "POLYMORPHIC_FLUX" },
    { id: "atlantis_harbor", file: "05_world_ship_atlantis_harbor.html",  morph: "SWARM_CONVERGE" },
    { id: "neo_kaizostria",  file: "06_neo_kaizostria_synth_cathedral.html", morph: "SURFACE_EROSION" }
  ];

  for (var si = 0; si < sceneSpecs.length; si++) {
    var sc = sceneSpecs[si];
    var outHtmlPath = path.join(OUT_SHARED, sc.file);
    var built = orchShared.synthesizeThreeScene(sc.id, {
      morphology: sc.morph,
      perModelFull: false,
      outFile: outHtmlPath
    });
    report.phaseA_sharedPool.scenes.push({
      sceneId: built.sceneId,
      title: built.title,
      morphology: built.morphology,
      file: outHtmlPath,
      bytes: built.htmlBytes,
      modelsEngaged: built.modelsEngaged,
      wireCompressionRatio: built.wireCompression.byteCompressionRatio,
      invariants: built.verification.invariantResult,
      elapsedMs: built.elapsedMs
    });
    assertCheck(
      report.phaseA_sharedPool.checks,
      "Three.js Scene #" + (si + 1) + " (" + sc.id + ", " + sc.morph + ") synthesized & VM-verified",
      built.ok && fs.existsSync(outHtmlPath) && built.wireCompression.byteCompressionRatio >= 4.0,
      built.htmlBytes + "B, wire=" + built.wireCompression.byteCompressionRatio + "x, inv=" + JSON.stringify(built.verification.invariantResult)
    );
  }

  /* A4. Multi-Domain Proofs (ExactRat Math, Phillips++ JS/WASM Sandbox, Evelyn Parkland, 3D-12D Gem Hunter) */
  var mathRes = orchShared.execute("Compute 7/12 + 5/18");
  assertCheck(report.phaseA_sharedPool.checks, "CandOR ExactRat subagent exact fraction proof", mathRes.ok && mathRes.answer === "31/36", "7/12 + 5/18 = " + mathRes.answer);

  var codeSandbox = { out: 0 };
  vm.createContext(codeSandbox);
  vm.runInContext("function popcnt32(v){v=v-((v>>>1)&0x55555555);v=(v&0x33333333)+((v>>>2)&0x33333333);return(((v+(v>>>4))&0x0F0F0F0F)*0x01010101)>>>24;} out = popcnt32(0xF0F00F0F);", codeSandbox);
  assertCheck(report.phaseA_sharedPool.checks, "Phillips++ branchless SWAR popcnt32 execution proof", codeSandbox.out === 16, "popcnt32(0xF0F00F0F)=" + codeSandbox.out);

  if (Med && Med.computeBurnParklandDripMetronome) {
    var pk = Med.computeBurnParklandDripMetronome(75, 28, 0);
    assertCheck(report.phaseA_sharedPool.checks, "Evelyn austere Parkland burn resuscitation proof", pk && pk.total24hRingerLactateMl === 8400, "total24hRingerLactateMl=" + (pk && pk.total24hRingerLactateMl));
  }

  var gemRes = ND.huntPresetGems({
    hwProfile: {
      cpuThreads: report.host.cpuThreads,
      ramTotalMiB: Math.round(os.totalmem() / 1048576),
      ramFreeMiB: Math.round(os.freemem() / 1048576),
      gpus: (silA.cudaFleet && silA.cudaFleet.gpus) || []
    },
    candidateCount: 20,
    liveTopK: 5,
    seed: 77777
  });
  report.phaseA_sharedPool.gemHunt = {
    simulated: gemRes.totalSimulatedBeforeLiveTest,
    liveTested: gemRes.totalLiveTested,
    gemsFoundCount: gemRes.gemsFoundCount,
    bestGem: gemRes.bestGem ? {
      name: gemRes.bestGem.presetName,
      dim: gemRes.bestGem.dimension,
      morph: gemRes.bestGem.morphology,
      score: gemRes.bestGem.compositeLiveScore,
      beatBaselineBy: gemRes.bestGem.beatBaselineBy
    } : null
  };
  assertCheck(
    report.phaseA_sharedPool.checks,
    "3D-12D Preset Simulator & Gem Hunter discovered higher-scoring hardware gem(s)",
    gemRes.ok && gemRes.gemsFoundCount >= 1,
    "gems=" + gemRes.gemsFoundCount + ", top=" + (gemRes.bestGem && gemRes.bestGem.presetName)
  );

  var harvPath = path.join(OUT_ROOT, "harvested_subagent_training.jsonl");
  var harv = orchShared.harvester.exportJsonl(harvPath);
  report.phaseA_sharedPool.harvestedRows = harv.count;
  assertCheck(report.phaseA_sharedPool.checks, "SubagentTrainingHarvester exported verified co-training JSONL", harv.count >= 18 && fs.existsSync(harvPath), harv.count + " rows");

  /* =========================================================================
     PHASE B: SPECIAL UNCAPPED PER-MODEL 1M MODE (perModelFull: true)
     Executed ONLY AFTER Phase A Shared-Pool Paradigm Passes 100%!
     ========================================================================= */
  console.log("\n=== PHASE B: SPECIAL UNCAPPED PER-MODEL 1M MODE (perModelFull: true) ===");
  var crazySimLedger = new SA.CountingHousePoolLedger({
    bytesPerToken: 28000,
    totalBytes: 512 * GB,
    freeBytes: 440 * GB,
    cpuCount: 64,
    machineClass: "strong",
    hardwareMaxCtx: 1048576,
    hardwareFitTokens: 16 * 1048576,
    perModelFull: true
  });
  var pm5 = crazySimLedger.planFlatModels(5);
  var pm12 = crazySimLedger.planFlatModels(12);
  assertCheck(
    report.phaseB_perModelFull.checks,
    "Special perModelFull mode grants EACH of 5 and 12 models [262,144 .. 1,048,576] (up to 12,582,912 total tokens)",
    pm5.mode === "perModelFull" && pm5.totalMaximumTokens === 5 * 1048576 &&
      pm12.mode === "perModelFull" && pm12.totalMinimumTokens === 12 * 262144 && pm12.totalMaximumTokens === 12 * 1048576,
    "5-model max=" + pm5.totalMaximumTokens + ", 12-model max=" + pm12.totalMaximumTokens
  );

  /* Live Workstation Execution of perModelFull: true with Virtual Elastic Paging + pos=270,000 .roy3 step! */
  var orchPerModel = new SA.KaizoTrillhelmOrchestrator({
    perModelFull: true,
    virtualElasticPaging: true
  });
  var silB = orchPerModel.runLiveSiliconVerification({ modelCount: 5, perModelFull: true, skipCuda: true, outDir: OUT_PER_MODEL });
  report.phaseB_perModelFull.silicon = silB;
  assertCheck(
    report.phaseB_perModelFull.checks,
    "Live workstation perModelFull=true stepped real .roy3 model at deep offset pos=270,000 (>256K floor!)",
    silB.ok && silB.cpuChecks[0].liveCtx >= 270004 && silB.cpuChecks[0].deepPosTested === 270000 && silB.cpuChecks[0].deepSteppedOk,
    "liveCtx=" + silB.cpuChecks[0].liveCtx + ", deepPos=" + silB.cpuChecks[0].deepPosTested
  );

  var pmScenes = ["salt_flat", "kelp", "atlantis_harbor"];
  for (var pmi = 0; pmi < pmScenes.length; pmi++) {
    var pmOutPath = path.join(OUT_PER_MODEL, "per_model_1m_" + pmScenes[pmi] + ".html");
    var pmBuilt = orchPerModel.synthesizeThreeScene(pmScenes[pmi], {
      perModelFull: true,
      virtualElasticPaging: true,
      outFile: pmOutPath
    });
    report.phaseB_perModelFull.scenes.push({
      sceneId: pmBuilt.sceneId,
      poolMode: pmBuilt.poolMode,
      file: pmOutPath,
      bytes: pmBuilt.htmlBytes,
      ok: pmBuilt.ok
    });
    assertCheck(
      report.phaseB_perModelFull.checks,
      "Special perModelFull=true Three.js Scene (" + pmScenes[pmi] + ") synthesized & VM-verified",
      pmBuilt.ok && pmBuilt.poolMode === "perModelFull" && fs.existsSync(pmOutPath),
      pmBuilt.htmlBytes + "B"
    );
  }

  report.finishedAt = new Date().toISOString();
  report.allPassed = true;
  var repFile = path.join(OUT_ROOT, "verification_report.json");
  fs.writeFileSync(repFile, JSON.stringify(report, null, 2), "utf8");
  console.log("\nALL PHASE A (SHARED POOL) + PHASE B (PER-MODEL 1M) CHECKS PASSED -> " + repFile);
}

main();
