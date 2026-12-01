/* js/test/kaizo_trillhelm_subagents_tests.js
 * Unit + Live HTTP Integration Suite for Kaizo Trillhelm Recursive Subagents,
 * Unified 2D-12D Hyper-Matrix, Project Rule #3 Immutable Presets ("Name-1/2/3"),
 * Pre-Flight Simulator & Random Gem Hunter, Snappable GUI Window, and Bottom Chat Bridge.
 * Plain ES5, zero external npm dependencies, zero backticks.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var http = require("http");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var JS_DIR = path.join(ROOT, "js");

var SA = require(path.join(JS_DIR, "kaizo_trillhelm_subagents.js"));
var ND = require(path.join(JS_DIR, "kaizo_trillhelm_nd_matrix.js"));
var MW = require(path.join(JS_DIR, "kaizo_trillhelm_matrix_win.js"));
var TO = require(path.join(JS_DIR, "kaizo_trillhelm_three_organs.js"));
var MDA = require(path.join(JS_DIR, "evelyn_multi_device_agent.js"));
var MG = require(path.join(JS_DIR, "evelyn_matrix_gui.js"));

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

function httpReq(method, port, urlPath, bodyObj, cb) {
  var payload = bodyObj ? JSON.stringify(bodyObj) : "";
  var req = http.request({
    hostname: "127.0.0.1",
    port: port,
    path: urlPath,
    method: method,
    headers: bodyObj ? {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8")
    } : {}
  }, function (res) {
    var chunks = [];
    res.on("data", function (d) { chunks.push(d); });
    res.on("end", function () {
      cb(null, res.statusCode, Buffer.concat(chunks).toString("utf8"));
    });
  });
  req.on("error", cb);
  if (bodyObj) req.write(payload);
  req.end();
}

function runSuite() {
  /* 1. ES5 Purity (Zero Backticks), Exact CandOR Spelling & Zero Brand Leaks */
  var newFiles = [
    "kaizo_trillhelm_three_organs.js",
    "kaizo_trillhelm_subagents.js",
    "kaizo_trillhelm_nd_matrix.js",
    "kaizo_trillhelm_matrix_win.js"
  ];
  for (var fi = 0; fi < newFiles.length; fi++) {
    var src = fs.readFileSync(path.join(JS_DIR, newFiles[fi]), "utf8");
    check(src.indexOf(String.fromCharCode(96)) < 0, "zero backticks in " + newFiles[fi]);
    check(!/\bCandor\b/.test(src), "exact CandOR spelling in " + newFiles[fi]);
  }
  check(SA.DIRECTOR_NAME === "Kaizo Trillhelm" && MG.DIRECTOR_NAME === "Kaizo Trillhelm", "root director renamed to Kaizo Trillhelm");
  check(typeof MDA.KaizoTrillhelmAgent === "function", "MDA exports KaizoTrillhelmAgent");

  /* 2. 12+ Model Matrix Roster & Domain Routing */
  var disc = SA.discoverLocalModels();
  check(disc.totalProfiles >= 16, "16 specialist profiles across all 12 Pantheon Cores registered");
  var router = new SA.ModelMatrixRouter12();
  var r3d = router.rankModelsForTask("Three.js r170 heliostat PBR shader and InstancedMesh", { count: 4 });
  check(r3d[0].model.coreName === "Kaizo", "routes Three.js shader task to Kaizo");
  var rSys = router.rankModelsForTask("Write x86_64 AVX2 SIMD kernel and spatial hash boids simulation", { count: 4 });
  check(rSys[0].model.coreName === "Phillips++", "routes SIMD + simulation task to Phillips++");
  var rCan = router.rankModelsForTask("Verify ExactRat rational fraction and CandOR verbatim archive", { count: 4 });
  check(rCan[0].model.coreName === "CandOR", "routes ExactRat + archive task to CandOR");
  var rEvl = router.rankModelsForTask("Emergency Parkland burn hydration triage", { count: 4 });
  check(rEvl[0].model.coreName === "Evelyn", "routes Parkland burn triage to Evelyn");

  /* 3. Recursive Ad-Infinitum Tree Apportionment (Depth 0..6 = 127 Nodes!) & Lease Reclamation */
  var GB = 1024 * 1024 * 1024;
  var orch = new SA.KaizoTrillhelmOrchestrator({
    totalBytes: 32 * GB,
    freeBytes: 24 * GB,
    cpuCount: 16,
    machineClass: "strong",
    hardwareMaxCtx: 1048576,
    perModelFull: false
  });
  var deepTree = orch.buildRecursiveMitoticTree("Deep recursive decomposition test", { maxDepth: 6, branchFactor: 2 });
  check(deepTree.mode === "shared" && deepTree.nodeCount === 127 && deepTree.maxDepth === 6, "built depth-6 binary mitotic tree with 127 subagent nodes");
  check(deepTree.totalMinimumTokens === 262144 && deepTree.totalMaximumTokens === 1048576, "all 127 active subagent shares sum strictly to [262144 .. 1048576]");
  var rootBefore = deepTree.root.ctx;
  var leafSample = deepTree.shares[deepTree.shares.length - 1].ctx;
  check(rootBefore > leafSample && leafSample >= 256, "assemblers retain strictly larger share than simple leaf workers");
  orch.ledger.reclaimChildrenIntoAssembler(deepTree.root);
  check(deepTree.root.ctx === 1048576 && deepTree.root.minimumCtx === 262144, "bottom-up lease reclamation returns 100% of 126 descendant slices back to root Kaizo Trillhelm");

  /* 4. Morphologies: SWARM_CONVERGE Cortical Lock & SURFACE_EROSION + Ralph @TMB Recovery */
  var swarmRes = orch.runSwarmConverge({
    prompt: "Solve ExactRat boundary invariant",
    swarmSize: 5,
    candidates: [
      function () { return "bad_draft_0"; },
      function () { return "VERIFIED_BREACH"; },
      function () { throw new Error("should have been aborted by cortical lock!"); }
    ],
    verify: function (txt) { return { ok: txt === "VERIFIED_BREACH", errors: ["mismatch"] }; }
  }, { swarmSize: 5 });
  check(swarmRes.ok && swarmRes.corticalLockTriggered && swarmRes.abortedSiblingsCount === 3 && swarmRes.reclaimedTokens > 0,
        "SWARM_CONVERGE triggered Zona Pellucida cortical lock, aborted 3 siblings, and reclaimed tokens");

  var erosionRes = orch.runSurfaceErosion({
    shells: [
      { id: "rind_0", prompt: "HTML DOM shell", solve: function () { return "dom_ok"; }, verify: function (x) { return { ok: x === "dom_ok" }; } },
      {
        id: "shell_1",
        prompt: "Voronoi shader",
        solve: function (_st, round, tombs) { return round === 0 ? "broken_shader" : ("fixed_shader_after_" + tombs.length); },
        verify: function (x) { return { ok: x.indexOf("fixed_shader") === 0, errors: ["undeclared uniform uVoronoi"] }; }
      },
      { id: "core_2", prompt: "Camera spline", solve: function () { return "spline_ok"; }, verify: function (x) { return { ok: x === "spline_ok" }; } }
    ]
  });
  check(erosionRes.ok && erosionRes.strictlyMonotonicDissolution && erosionRes.tombstonesRecorded.length === 1,
        "SURFACE_EROSION dissolved 3 concentric shells monotonically and recovered via Ralph @TMB tombstone");

  /* 5. Fast-Tongue 4-Tier Wire Compression >= 4.5x + Bijective Round-Trip */
  check(erosionRes.wireCompression.byteCompressionRatio >= 4.5,
        "Fast-Tongue @OP wire language achieved >= 4.5x byte compression over English (" + erosionRes.wireCompression.byteCompressionRatio + "x)");
  var roundTripPkt = {
    sender: "kaizo_trillhelm",
    target: "kaizo_245m",
    domain: "three_scene",
    morph: "MITOTIC_BIFURCATION",
    depth: 2,
    ctxMin: 65536,
    ctxMax: 262144,
    bead: { id: "b_hero", parentId: "kaizo_trillhelm", status: "VERIFIED", modelId: "kaizo_245m", device: "cuda:0" },
    split: { parentId: "kaizo_trillhelm", childIds: ["refinery_foundation", "refinery_world"], furrowCrc: "9f4b21c0" },
    tlpj: { kPrefix: 8, dHalo: 2048, rms: 0.08, crc: "abcd1234" },
    shelves: [{ shelf: "three_r170", id: "4", crc: "81a0c211", fact: "hero_instanced_architecture" }],
    overlay: { slot: "hero_instanced_architecture", crc: "c0d1e2f3", bytes: 2714 },
    verdict: { beadId: "b_hero", ok: true, passed: 7, total: 7 }
  };
  var wireEnc = SA.FastTongueCodec.encodePacket(roundTripPkt);
  var wireDec = SA.FastTongueCodec.decodePacket(wireEnc);
  var wireCmp = SA.FastTongueCodec.measureCompressionVsEnglish(roundTripPkt);
  check(wireDec.sender === "kaizo_trillhelm" && wireDec.morph === "MITOTIC_BIFURCATION" && wireDec.ctxMin === 65536 && wireDec.ctxMax === 262144 &&
        wireDec.bead.status === "VERIFIED" && wireDec.overlay.bytes === 2714 && wireDec.verdict.ok === true && wireCmp.byteCompressionRatio >= 4.5,
        "FastTongueCodec preserved 100% bijective round-trip & >=4.5x compression (" + wireCmp.byteCompressionRatio + "x)");

  /* 6. Unified 2D..12D Hyper-Matrix Gain Curve & 13D+ Over-Fragmentation Drop */
  var d2 = ND.getDimensionSpec(2), d7 = ND.getDimensionSpec(7), d12 = ND.getDimensionSpec(12), d13 = ND.getDimensionSpec(13);
  check(d12.speedGainFactor > d7.speedGainFactor && d7.speedGainFactor > d2.speedGainFactor,
        "unbundled orthogonal dimensions gain monotonically from 2D -> 7D -> 12D");
  check(d13.overFragmented === true && d13.speedGainFactor < d12.speedGainFactor,
        "13D+ honestly models batch/slot over-fragmentation drop below 12D apex");

  /* 7. Hardware-First Auto-Trimming & Project Rule #3 Immutable Non-Destructive Saves ("Name-1/2/3") */
  var lowHw = { cpuThreads: 2, ramTotalMiB: 2048, ramFreeMiB: 900, gpus: [] };
  var trimmedLow = ND.trimPresetToHardware(ND.FACTORY_PRESETS[7], lowHw);
  check(trimmedLow.hardwareFit.fitsHardware && trimmedLow.gpu0Models.length === 0 && trimmedLow.gpu1Models.length === 0 && trimmedLow.leafKvQuant === "q4",
        "trimPresetToHardware safely demoted GPU models and stepped KV to q4 on 0-GPU / low-RAM host");

  var tmpPresetDir = path.join(ROOT, "results", "_tmp_preset_vault_test");
  fs.rmSync(tmpPresetDir, { recursive: true, force: true });
  var vault = new ND.UnifiedPresetVault({ diskDir: tmpPresetDir });
  var delOrig = vault.deletePreset("preset_3d_balanced_trio");
  check(delOrig.ok === false, "Project Rule #3 blocks deleting factory preset");

  var sv1 = vault.saveTweakedPreset("preset_3d_balanced_trio", { maxDepth: 3 }, lowHw);
  var sv2 = vault.saveTweakedPreset("preset_3d_balanced_trio", { maxDepth: 4 }, lowHw);
  var sv3 = vault.saveTweakedPreset(sv1.preset, { branchFactor: 3 }, lowHw);
  check(sv1.savedName === "3D Balanced Sovereign Trio-1" && sv2.savedName === "3D Balanced Sovereign Trio-2" && sv3.savedName === "3D Balanced Sovereign Trio-3",
        "Project Rule #3 saved tweaks sequentially as -1, -2, -3 without touching original");
  var origUntouched = vault.getByIdOrName("preset_3d_balanced_trio");
  check(origUntouched.maxDepth === 2 && origUntouched.builtin === true, "original factory preset remained 100% untouched");
  fs.rmSync(tmpPresetDir, { recursive: true, force: true });

  /* 8. Simulator -> Random Gem Hunter -> Live Benchmark */
  var dualGpuHw = {
    cpuThreads: 32,
    ramTotalMiB: 98213,
    ramFreeMiB: 34000,
    gpus: [
      { index: 0, name: "RTX 3090", freeMiB: 23500, totalMiB: 24576 },
      { index: 1, name: "RTX 4060 Ti", freeMiB: 14200, totalMiB: 16380 }
    ]
  };
  var gemHunt = ND.huntPresetGems({ hwProfile: dualGpuHw, candidateCount: 16, liveTopK: 4, seed: 4242 });
  check(gemHunt.ok && gemHunt.totalSimulatedBeforeLiveTest === 16 && gemHunt.totalLiveTested === 4 && gemHunt.gemsFoundCount >= 1,
        "Preset Gem Hunter simulated 16 random 3D-12D presets first and discovered live gem(s) beating 3D baseline");

  /* 9. Snappable GUI Window Geometry (Preserves Bottom Chat Bar) & Cross-Window Conversational Commands */
  var snapL = MW.computeSnappedGeometry("snap_left", 1600, 900);
  var snapR = MW.computeSnappedGeometry("snap_right", 1600, 900);
  var snapMax = MW.computeSnappedGeometry("maximize", 1600, 900);
  check(snapL.left === 4 && snapR.left > 790 && (snapMax.top + snapMax.height) <= 900 - 70,
        "Snap Left, Snap Right, and Expand geometries preserve >=70px at bottom for persistent chat box");

  var cmdWin = ND.handleConversationalCommand("please snap right the subagent matrix window", { hwProfile: dualGpuHw });
  check(cmdWin.handled && cmdWin.targetWindow === "subagent_matrix" && cmdWin.action === "snap_right", "conversational window snap command routed");
  var cmdDim = ND.handleConversationalCommand("switch to 12D preset", { hwProfile: dualGpuHw });
  check(cmdDim.handled && cmdDim.preset.dimension === 12, "conversational 12D preset switch routed");
  var cmdDaw = ND.handleConversationalCommand("dritch: set tempo to 142 bpm and load WuTaeB synth", { hwProfile: dualGpuHw });
  check(cmdDaw.handled && cmdDaw.targetWindow === "dritch_tracker" && cmdDaw.tempo === 142, "conversational DAW/Dritch command routed");
  var cmdAdv = ND.handleConversationalCommand("what preset do you recommend for my hardware?", { hwProfile: dualGpuHw });
  check(cmdAdv.handled && cmdAdv.action === "advice", "conversational hardware advice routed");

  /* 10. Live Ephemeral HTTP Server Endpoints (/api/subagents/presets, /api/subagents/hunt-gems, /api/subagents/run) */
  var srvPath = path.join(ROOT, "tools", "evelyn_gui_server.js");
  var child = cp.spawn(process.execPath, [srvPath, "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  var outBuf = "", bound = false;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", function (ch) {
    if (bound) return;
    outBuf += ch;
    var nl = outBuf.indexOf("\n");
    if (nl < 0) return;
    bound = true;
    var port = JSON.parse(outBuf.slice(0, nl).trim()).port;

    httpReq("GET", port, "/api/subagents/presets", null, function (e1, sc1, b1) {
      if (e1) { child.kill(); throw e1; }
      var r1 = JSON.parse(b1);
      check(sc1 === 200 && r1.ok && r1.director === "Kaizo Trillhelm" && r1.presets.length >= 16, "GET /api/subagents/presets returned hardware-trimmed 3D-12D presets");

      httpReq("POST", port, "/api/subagents/hunt-gems", { candidateCount: 10, liveTopK: 3 }, function (e2, sc2, b2) {
        if (e2) { child.kill(); throw e2; }
        var r2 = JSON.parse(b2);
        check(sc2 === 200 && r2.ok && r2.totalLiveTested === 3, "POST /api/subagents/hunt-gems ran simulate-then-benchmark gem hunt");

        httpReq("GET", port, "/api/subagents/pool-plan?modelCount=5", null, function (eP1, scP1, bP1) {
          if (eP1) { child.kill(); throw eP1; }
          var rP1 = JSON.parse(bP1);
          check(scP1 === 200 && rP1.ok && rP1.plan && rP1.plan.mode === "shared", "GET /api/subagents/pool-plan returned shared pool plan");

          httpReq("GET", port, "/api/subagents/pool-plan?modelCount=5&perModelFull=1", null, function (eP2, scP2, bP2) {
            if (eP2) { child.kill(); throw eP2; }
            var rP2 = JSON.parse(bP2);
            check(scP2 === 200 && rP2.ok && rP2.plan && rP2.plan.mode === "perModelFull" && rP2.plan.shares.length === 5, "GET /api/subagents/pool-plan?perModelFull=1 returned uncapped per-model pool plan");

            httpReq("POST", port, "/api/subagents/run", { prompt: "World-Ship Atlantis Solar-Ring Harbor" }, function (e3, sc3, b3) {
              child.kill();
              if (e3) throw e3;
              var r3 = JSON.parse(b3);
              check(sc3 === 200 && r3.ok && r3.sceneId === "atlantis_harbor" && r3.verification.ok && r3.wireCompression.byteCompressionRatio >= 4.5,
                    "POST /api/subagents/run synthesized & VM-verified Three.js scene");
              console.log("kaizo_trillhelm_subagents_tests: " + passed + " passed");
            });
          });
        });
      });
    });
  });
}

runSuite();
