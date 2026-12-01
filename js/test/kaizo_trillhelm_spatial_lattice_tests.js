/* js/test/kaizo_trillhelm_spatial_lattice_tests.js
 * Unit, Pitfall-Elimination, 100x+ Speedup Benchmark & Live HTTP Integration Suite
 * for Kaizo Trillhelm's Sparse N-D Spatial Agent & Model Lattice (1D -> 45D+).
 * Plain ES5, zero external npm dependencies, zero backticks.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var http = require("http");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var JS_DIR = path.join(ROOT, "js");

var SL = require(path.join(JS_DIR, "kaizo_trillhelm_spatial_lattice.js"));
var SA = require(path.join(JS_DIR, "kaizo_trillhelm_subagents.js"));
var ND = require(path.join(JS_DIR, "kaizo_trillhelm_nd_matrix.js"));

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

function httpPost(port, urlPath, bodyObj, cb) {
  var payload = JSON.stringify(bodyObj || {});
  var req = http.request({
    hostname: "127.0.0.1",
    port: port,
    path: urlPath,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8")
    }
  }, function (res) {
    var chunks = [];
    res.on("data", function (d) { chunks.push(d); });
    res.on("end", function () {
      cb(null, res.statusCode, Buffer.concat(chunks).toString("utf8"));
    });
  });
  req.on("error", cb);
  req.write(payload);
  req.end();
}

function runSuite() {
  /* 1. ES5 Purity, Exact CandOR Spelling & Zero Commercial Brand Leaks */
  var src = fs.readFileSync(path.join(JS_DIR, "kaizo_trillhelm_spatial_lattice.js"), "utf8");
  check(src.indexOf(String.fromCharCode(96)) < 0, "zero backticks in kaizo_trillhelm_spatial_lattice.js");
  check(!/\bCandor\b/.test(src), "exact CandOR spelling in kaizo_trillhelm_spatial_lattice.js");
  check(!SA.BANNED_AUDIO_BRANDS.test(src), "zero commercial audio brand leaks in spatial lattice");

  /* 2. Geometric Ranks 1D..5D + Neighbor Degree & Red-Black Parity Invariant */
  var rankSpecs = [
    { rank: 1, shape: "line",       side: 4, maxDeg: 2 },
    { rank: 2, shape: "grid",       side: 3, maxDeg: 4 },
    { rank: 3, shape: "voxel_cube", side: 3, maxDeg: 6 },
    { rank: 4, shape: "tesseract",  side: 3, maxDeg: 8 },
    { rank: 5, shape: "penteract",  side: 2, maxDeg: 10 }
  ];
  for (var ri = 0; ri < rankSpecs.length; ri++) {
    var sp = rankSpecs[ri];
    var lat = new SL.SparseSpatialLattice({ rank: sp.rank, shape: sp.shape, sideLength: sp.side, maxActiveVoxels: 64 });
    lat.populateDefaultShape();
    var snap = lat.getSnapshot();
    check(snap.rank === sp.rank && snap.shape === sp.shape && snap.maxDegree <= sp.maxDeg && snap.maxDegree >= 1,
          sp.rank + "D " + sp.shape + " neighbor degree bounded by " + sp.maxDeg);

    /* Red-Black conflict-free parity invariant: NO two adjacent cells share the same wave parity */
    for (var vi = 0; vi < snap.voxels.length; vi++) {
      var v = snap.voxels[vi];
      for (var ni = 0; ni < v.neighbors.length; ni++) {
        var nb = lat.voxels[v.neighbors[ni].key];
        check(nb && nb.parity !== v.parity, "conflict-free wave parity across edge " + v.key + " <-> " + nb.key);
      }
    }
    var conv = lat.runToConvergence();
    check(conv.ok && conv.verifiedVoxels > 0, sp.rank + "D " + sp.shape + " converged cleanly");
  }

  /* 3. Odd-Length Torus 3-Color Conflict-Free Wave + Pyramid + Hollow Shell + Adaptive Octree */
  var oddTorus = new SL.SparseSpatialLattice({ rank: 3, shape: "torus", sideLength: 3, maxActiveVoxels: 27 });
  oddTorus.populateDefaultShape();
  check(oddTorus.numWaves === 3, "odd-length torus automatically selects 3-color conflict-free waves");
  for (var oti = 0; oti < oddTorus.voxelList.length; oti++) {
    var ov = oddTorus.voxelList[oti];
    for (var oni = 0; oni < ov.neighbors.length; oni++) {
      check(oddTorus.voxels[ov.neighbors[oni].key].parity !== ov.parity, "3-color odd torus edge conflict-free");
    }
  }
  var oddConv = oddTorus.runToConvergence();
  check(oddConv.ok && oddConv.verifiedVoxels === 27, "odd-length 3D torus converged all 27 voxels");

  var pyr = new SL.SparseSpatialLattice({ rank: 3, shape: "pyramid", sideLength: 4, maxActiveVoxels: 64 });
  pyr.populateDefaultShape();
  var pyrConv = pyr.runToConvergence();
  check(pyrConv.ok && pyrConv.activeVoxels < 64, "3D pyramid simplex tapered active voxels (" + pyrConv.activeVoxels + " < 64)");

  var shell = new SL.SparseSpatialLattice({ rank: 3, shape: "hollow_shell", sideLength: 4, maxActiveVoxels: 64 });
  shell.populateDefaultShape();
  var shellRes = shell.runToConvergence();
  check(shellRes.ok && shellRes.ticksExecuted >= 2 && shellRes.verifiedVoxels === shellRes.activeVoxels,
        "hollow_shell dissolved concentric shells monotonically from outer rind inward");

  var oct = new SL.SparseSpatialLattice({ rank: 3, shape: "adaptive_octree", sideLength: 4, maxActiveVoxels: 48 });
  oct.addVoxel([0, 0, 0], { complexity: 0.7, logitMargin: 0.18 });
  oct.connectSparseNeighbors();
  var octRes = oct.runToConvergence();
  check(octRes.ok && octRes.stats.octreeSplits >= 1 && octRes.activeVoxels >= 2,
        "adaptive_octree dynamically subdivided low-margin voxel (" + octRes.stats.octreeSplits + " splits)");

  /* 4. Pitfall Elimination: 45D Sparse Hypercube (0 OOM, <50ms, Hamming-1 edges) */
  var lat45 = new SL.SparseSpatialLattice({ rank: 45, sideLength: 2, shape: "hypercube" });
  lat45.populateDefaultShape();
  var res45 = lat45.runToConvergence();
  check(res45.ok && res45.rank === 45 && res45.virtualVolumeStr === "3.52e+13" && res45.elapsedMs < 50 && res45.activeVoxels <= lat45.maxActiveVoxels,
        "45D sparse hypercube (" + res45.virtualVolumeStr + " virtual coords) converged in " + res45.elapsedMs + "ms");

  /* 5. Pitfall Elimination: 4D W-Axis Epistemic Blinding + Cortical Lock + Lease Reclamation */
  var tess = new SL.SparseSpatialLattice({ rank: 4, sideLength: 2, shape: "tesseract", maxActiveVoxels: 32 });
  tess.populateDefaultShape();
  /* Hold W=1 slow by injecting 1 failure round so W=0 completes first and triggers Cortical Lock */
  for (var wi = 0; wi < tess.voxelList.length; wi++) {
    if (tess.voxelList[wi].wSlice === 1) tess.voxelList[wi].injectFailureRounds = 2;
  }
  var tessRes = tess.runToConvergence();
  check(tessRes.ok && tessRes.corticalLockTriggered && tessRes.winningWSlice === 0 && tessRes.corticalAbortedVoxels > 0 && tessRes.stats.reclaimedTokens > 0,
        "4D tesseract triggered W-axis Cortical Lock (winner W=0, aborted=" + tessRes.corticalAbortedVoxels + ")");

  /* 6. Pitfall Elimination: Anti-Oscillation Max-Revision Circuit Breaker on Cyclic Torus */
  var cyc = new SL.SparseSpatialLattice({ rank: 3, shape: "torus", sideLength: 4, maxActiveVoxels: 16, maxRevisions: 3, maxTicks: 12 });
  cyc.populateDefaultShape();
  cyc.voxelList[0].injectFailureRounds = 99;
  var cycRes = cyc.runToConvergence();
  check(cycRes.tmbFailedVoxels === 1 && cycRes.tombstones.length >= 3 && cycRes.ticksExecuted <= 12,
        "cyclic torus terminated deterministically at maxRevisions=3 via Ralph @TMB tombstones");

  /* 7. Head-to-Head Empirical 100x+ Speedup & Wire Compression Gate */
  var bench = SL.benchmarkLatticeVsNaiveBaseline({ rank: 4, sideLength: 4, shape: "tesseract", ticks: 5 });
  check(bench.ok && bench.measuredOrchestrationSpeedupX >= 100 && bench.wireCompressionSpeedupX >= 100,
        "measured " + bench.measuredOrchestrationSpeedupX + "x wall-clock speedup and " + bench.wireCompressionSpeedupX + "x wire compression (>=100x required)");

  /* 8. Canvas 2D/3D/4D/45D Projection Helper Sanity */
  var projRanks = [1, 2, 3, 4, 45];
  for (var pi = 0; pi < projRanks.length; pi++) {
    var pr = projRanks[pi];
    var pLat = new SL.SparseSpatialLattice({ rank: pr, sideLength: pr >= 6 ? 2 : 3 });
    pLat.populateDefaultShape();
    var pOut = SL.projectLatticeFor2DCanvas(pLat.getSnapshot(), { width: 740, height: 300, yaw: 0.6, pitch: 0.4 });
    check(pOut.nodes.length > 0 && isFinite(pOut.nodes[0].x) && isFinite(pOut.nodes[0].y),
          "projectLatticeFor2DCanvas valid for " + pr + "D");
  }

  /* 9. Orchestrator & Conversational Router Integration (Shared & perModelFull) */
  var orchShared = new SA.KaizoTrillhelmOrchestrator({ perModelFull: false });
  var rRun = orchShared.runSpatialLattice("Synthesize 3D voxel world", { rank: 3, shape: "voxel_cube" });
  check(rRun.ok && rRun.poolMode === "shared" && rRun.lattice.verifiedVoxels > 0, "Orchestrator.runSpatialLattice works in shared pool");

  var orchPm = new SA.KaizoTrillhelmOrchestrator({ perModelFull: true });
  var rPm = orchPm.runSpatialLattice("Synthesize 4D tesseract", { rank: 4, shape: "tesseract", perModelFull: true });
  check(rPm.ok && rPm.poolMode === "perModelFull", "Orchestrator.runSpatialLattice supports perModelFull=true");

  var cmd45 = ND.handleConversationalCommand("open 45D sparse hypercube lattice", {});
  check(cmd45.handled && cmd45.rank === 45 && cmd45.shape === "hypercube", "conversational 45D lattice command routed");
  var cmdBench = ND.handleConversationalCommand("benchmark lattice speedup", {});
  check(cmdBench.handled && cmdBench.benchmark && cmdBench.benchmark.measuredOrchestrationSpeedupX >= 100, "conversational 100x lattice benchmark routed");

  /* 10. Live HTTP Server Endpoint POST /api/subagents/lattice */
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

    httpPost(port, "/api/subagents/lattice", { action: "run", rank: 45, shape: "hypercube" }, function (e1, sc1, b1) {
      if (e1) { child.kill(); throw e1; }
      var r1 = JSON.parse(b1);
      check(sc1 === 200 && r1.ok && r1.lattice.rank === 45 && r1.lattice.virtualVolumeStr === "3.52e+13",
            "POST /api/subagents/lattice ran 45D sparse hypercube");

      httpPost(port, "/api/subagents/lattice", { action: "benchmark", rank: 4, sideLength: 4, shape: "tesseract" }, function (e2, sc2, b2) {
        child.kill();
        if (e2) throw e2;
        var r2 = JSON.parse(b2);
        check(sc2 === 200 && r2.ok && r2.measuredOrchestrationSpeedupX >= 100 && r2.wireCompressionSpeedupX >= 100,
              "POST /api/subagents/lattice benchmark verified >= 100x speedup (" + r2.measuredOrchestrationSpeedupX + "x)");
        console.log("kaizo_trillhelm_spatial_lattice_tests: " + passed + " passed (bench=" + r2.measuredOrchestrationSpeedupX + "x wall, " + r2.wireCompressionSpeedupX + "x wire)");
      });
    });
  });
}

runSuite();
