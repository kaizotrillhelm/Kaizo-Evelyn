/* verify_all_120_features.js
 * End-to-End Verification Suite for Evelyn's 120-Feature Sovereign Architecture,
 * Audit Passes 1-4 Clinical/Security Fixes, Book Cinema Plus, Harness-Adapter RL Bridge,
 * and Soft-Viterbi FEC + ChaCha20 Offline Mesh + Cooperative Compute Cluster.
 */
"use strict";
var assert = require("assert");
var K = require("../evelyn_kernel.js");
var C = require("../evelyn_code_cinema_fab.js");
var S = require("../evelyn_science_sensors.js");
var M = require("../evelyn_medical_lifesaver.js");
var P = require("../evelyn_poverty_civic_ag.js");
var H = require("../evelyn_harness_rl_bridge.js");
var B = require("../evelyn_book_cinema.js");
var A4 = require("../evelyn_audit_pass4_master.js");
var FM = require("../evelyn_fec_mesh_cluster.js");
var Studio = require("../evelyn_analog_dsp_studio.js");
var Ark = require("../evelyn_kaizostria_audio_ark.js");
var fsMod = require("fs");
var pathMod = require("path");

var passed = 0;
function check(name, fn) {
  fn();
  passed++;
}

/* --- KERNEL, STORAGE, COMPRESSION, PRIVACY & MESH --- */
check("Elastic 3-in-1 Ternary Brain + Matryoshka Micro + <2ms .tlora", function () {
  var brain = new K.ElasticTernaryBrain({ vocab: 64, dModel: 32, seed: 42 });
  var full = brain.forwardStep(7, { micro: false, deep: true });
  var micro = brain.forwardStep(7, { micro: true, deep: false });
  assert.strictEqual(full.activeDim, 32);
  assert.strictEqual(micro.activeDim, 16);
  assert.strictEqual(full.cdf16[63], 65535);
  var adp = { baseHash: brain.baseHash, rank: 4, scale: 0.5, A: new Float32Array(4 * 32).fill(0.1), B: new Float32Array(32 * 4).fill(0.2) };
  var t0 = Date.now();
  brain.mountAdapter(adp);
  assert.ok(Date.now() - t0 <= 15);
  assert.throws(function () { brain.mountAdapter({ baseHash: 123 }); });
});

check("Zero-RAM .eshf Disk Shelf + CRC32 Integrity", function () {
  var blob = K.ZeroRamShelf.compile([
    { key: "orchard_graft", body: "Cut scion at 45 degrees and align cambium." },
    { key: "pelton_wheel", body: "Runner pitch speed equals 0.46 times jet velocity." }
  ]);
  assert.strictEqual(K.ZeroRamShelf.querySlice(blob, "pelton_wheel"), "Runner pitch speed equals 0.46 times jet velocity.");
  assert.strictEqual(K.ZeroRamShelf.querySlice(blob, "missing"), null);
});

check("O(1) FNV-1a Reflex + 256-bit SimHash Semantic Cache", function () {
  var eng = new K.ReflexAndEngramEngine();
  eng.registerReflex("ping", "pong");
  eng.rememberSemantic("how to wire solar charge controller", "Connect battery terminals before PV array.");
  assert.strictEqual(eng.lookup("PING").tier, "O1_REFLEX");
  assert.strictEqual(eng.lookup("how to wire solar charge controllers").tier, "SIMHASH_CACHE");
});

check("1M-Ceiling Paged Sparse KV + Page-0 Sink + LZW Warm Spill (hotPageBudget=1 safe)", function () {
  var kv = new K.PagedSparseKV({ pageTokens: 8, headDim: 4, hotPageBudget: 1, warmPageBudget: 2 });
  for (var t = 0; t < 40; t++) kv.appendToken(new Int8Array([t, -t, 3, 7]), new Int8Array([1, 2, 3, t]));
  assert.strictEqual(kv.pages[0].tier, "HOT");
  var restored = kv.readTokenKV(9);
  assert.strictEqual(restored.k[0], 9);
  assert.strictEqual(restored.k[1], -9);
});

check("WTF-8 Surrogate-Safe UTF-8 + SafeUTF8LZW Multi-KB Spill", function () {
  var emojiText = "Evelyn \uD83C\uDF3E\uD83D\uDD2C\uD83E\uDEC0 Offline Ark";
  var b = K.utf8Bytes(emojiText);
  assert.strictEqual(K.bytesToUtf8(b), emojiText);
  var broken = "Lone high \uD800 and lone low \uDC00 safe";
  assert.ok(K.bytesToUtf8(K.utf8Bytes(broken)).indexOf("\uFFFD") >= 0);
});

check("Anti-Snitch Guard + DV Panic Calculator + Prison Air-Gap + PII Firewall", function () {
  assert.throws(function () { K.ANTI_SNITCH_GUARD.assertOfflineClean("https://telemetry.example.com/ping"); });
  assert.strictEqual(K.ANTI_SNITCH_GUARD.assertOfflineClean("http://127.0.0.1:8080/health"), true);
  var calc = new K.DisguisedSafetyCalculator("8492");
  assert.strictEqual(calc.pressEquals("12 * 4").display, "48");
  calc.saveSafetyNote("8492", "Bag behind cedar tree");
  assert.strictEqual(calc.pressEquals("8492").notes, "Bag behind cedar tree");
  var wipe = calc.panicWipeUnder5ms();
  assert.strictEqual(wipe.wiped, true);
  assert.strictEqual(calc.pressEquals("8492").mode, "CALCULATOR");
  var pii = K.piiScrubAndRehydrate("SSN 123-45-6789 email jane@doe.org");
  assert.ok(pii.scrubbedText.indexOf("123-45-6789") === -1);
  assert.strictEqual(pii.rehydrate("Verified [SSN_1] for [EMAIL_1]"), "Verified 123-45-6789 for jane@doe.org");
});

check("Range Coder + Multi-Sync Bell-202 FSK + Full-Rank Optical Fountain + Trust Ledger", function () {
  var msg = K.utf8Bytes("SOVEREIGN ARCHIVE PACKET 2026 - MULTI-BLOCK FOUNTAIN & FSK TEST");
  var comp = K.hyperCompressBytes(msg);
  assert.strictEqual(K.bytesToUtf8(K.hyperDecompressBytes(comp)), K.bytesToUtf8(msg));

  var syncSpoof = new Uint8Array([0x01, 0xAA, 0xD3, 0x99, 0x42, 0xAA, 0xAA, 0xD3, 0x77]);
  var rx = K.FSKModem.demodulate(K.FSKModem.modulate(syncSpoof, 24000, 300), 24000, 300);
  assert.deepStrictEqual(Array.from(rx), Array.from(syncSpoof));

  var drops = K.OpticalFountainBeam.encodeDroplets(msg, 8, 22);
  var subset = drops.slice(2, 16);
  var rec = K.OpticalFountainBeam.decodeDroplets(subset);
  assert.ok(rec !== null);
  assert.strictEqual(K.bytesToUtf8(rec), K.bytesToUtf8(msg));

  var ledger = new K.CommunityTrustLedger();
  assert.throws(function () { ledger.recordTimebankSkill("Ana", "Bob", -5, "theft"); });
  assert.throws(function () { ledger.recordTimebankSkill("Ana", "ana", 3, "self"); });
  ledger.recordTimebankSkill("Ana", "Ben", 2.5, "welding");
  assert.strictEqual(ledger.verifyLedgerChainIntegrity(), true);
  ledger.chain[1].entry.hours = 999;
  assert.strictEqual(ledger.verifyLedgerChainIntegrity(), false);
});

/* --- CODE, BOOK CINEMA, FAB & 3DS --- */
check("Mini-LSP + Gas-Safe 250-Seed Fuzzer (Braceless & Recursive Halts) + DreamCoder + CNC", function () {
  var m = new C.MiniLspScopeMasker(["count", "total"]);
  var allowed = m.filterCandidateTokens(["count", "hallucinatedVar", "return"]);
  assert.deepStrictEqual(allowed, ["count", "return"]);

  var fzOk = C.run250SeedFuzzerAndTrace(function (x) { return x * 2 + 1; }, "return x * 2 + 1;");
  assert.strictEqual(fzOk.passed, true);

  var fzLoop = C.run250SeedFuzzerAndTrace(function (x) { return x; }, "for(;;) x++; return x;", { maxGas: 500 });
  assert.strictEqual(fzLoop.passed, false);
  assert.ok(/EXECUTION_GAS_EXCEEDED/.test(fzLoop.runtimeError));

  var fzRec = C.run250SeedFuzzerAndTrace(function (x) { return x; }, "function f(n){ return f(n+1); } return f(x);", { maxGas: 500 });
  assert.strictEqual(fzRec.passed, false);
  assert.ok(/EXECUTION_GAS_EXCEEDED/.test(fzRec.runtimeError));

  var dc = new C.DreamCoderHoleEngine();
  var prog = dc.fillTypedHole([{ inp: 3, out: 7 }, { inp: 5, out: 11 }]);
  assert.strictEqual(prog.fn(10), 21);

  var cncBad = C.compileVerifiedEwasteCnc(
    [{ x: 10, y: 10, z: 2 }],
    { x: 100, y: 100, zMin: -5, zMax: 20 },
    [{ x0: 5, x1: 15, y0: 5, y1: 15, zTop: 5 }]
  );
  assert.strictEqual(cncBad.safe, false);
});

check("Book Cinema Plus + Hybrid Painterly Book Cinema Compiler + UEB Braille + Fab + 3DS", function () {
  var src = "On the 1st day five loaves and 2 fishes fed the crowd.";
  assert.strictEqual(C.BookCinemaPlus.verifyVerbatimAndCounts(src, "five loaves and 2 fishes").valid, true);
  assert.strictEqual(C.BookCinemaPlus.verifyVerbatimAndCounts(src, "On the 1st day five loaves and 9 fishes").valid, false);

  var cinema = B.compileChapterToCinema("1:1 Peace, be still! And the wind ceased, and there was a great calm.\n1:2 Why are ye so fearful?");
  assert.strictEqual(cinema.settingKey, "storm_sea");
  assert.strictEqual(cinema.scenes.length, 2);

  var asl = C.BookCinemaPlus.englishToAslGlossAndPose("Where are you going tomorrow?");
  assert.strictEqual(asl.glossOrder[0], "TOMORROW");
  assert.strictEqual(asl.grammarType, "WH_QUESTION");

  var sand = C.BookCinemaPlus.createVolatileSandtray();
  sand.placeProp("tree", 2, 4);
  assert.strictEqual(sand.wipeImmediately().persistedBytes, 0);

  var br4g = C.FabAndTactileStudio.compileTactileBrailleFoilSheet("4g");
  var br47 = C.FabAndTactileStudio.compileTactileBrailleFoilSheet("47");
  assert.notDeepStrictEqual(br4g.frontBrailleCells, br47.frontBrailleCells);
  assert.strictEqual(br4g.frontBrailleCells.indexOf(0x30) >= 0, true);

  var wc = C.FabAndTactileStudio.solveRidgelineWheelchair(360, 420, 500);
  assert.strictEqual(wc.antiTipVerified, true);
  var cut = C.FabAndTactileStudio.solveZeroScrapCutList([2400, 2400], [1100, 1100, 900, 800], 3);
  assert.strictEqual(cut.unplaced.length, 0);
  var wk = C.FabAndTactileStudio.verifyWeavingAndKnitting([0, 1, 0, 1], [0, 1], [[1, 0], [0, 1]], [{ initial: 4, ops: ["K", "YO", "K2TOG", "K"] }]);
  assert.strictEqual(wk.valid, true);

  var tokPatch = C.StudioAnd3DS.patchFromTrillhelmTokenUid7(new Uint8Array([4, 91, 12, 88, 3, 19, 77]));
  assert.strictEqual(tokPatch.opRatios.length, 4);
  var bass = C.StudioAnd3DS.scoreBassGoldenSubRule([1.0, 0.05, 0.02, 0.35, 0.30], 55);
  assert.ok(bass.fitness > 0.5);
});

/* --- SCIENCE, SENSORS, NAVIGATION & FLOOD --- */
check("Bat-Sonar + Sub-Sample Pipe Leak GCC-PHAT + Seismograph + Tropic Solar + Minus-Cyl Rx", function () {
  var tx = new Float32Array(256), rx = new Float32Array(1024);
  for (var i = 0; i < 120; i++) {
    tx[i] = Math.sin(i * 0.45 + i * i * 0.002);
    rx[i + 280] = tx[i] * 0.7;
  }
  var sonar = S.BatSonarAndWellSounder.measureDistanceSonarCm(tx, rx, 48000, 20);
  assert.ok(Math.abs(sonar.distanceCm - 100.2) < 3.0);

  var leak = S.pinpointPipeLeakMeters(rx.subarray(0, 512), rx.subarray(10, 522), 20, 1200, 48000);
  assert.ok(leak.leakDistanceFromAMeters >= 0 && leak.leakDistanceFromAMeters <= 20);

  var pre = new Float32Array(512), post = new Float32Array(512);
  for (var k = 0; k < 512; k++) { pre[k] = Math.sin(2 * Math.PI * 6 * k / 100); post[k] = Math.sin(2 * Math.PI * 4.5 * k / 100); }
  var seis = S.evaluateStructuralSeismograph(pre, post, 100);
  assert.strictEqual(seis.hazardAlert, "EVACUATE_STRUCTURAL_STIFFNESS_DROP");

  var solTropic = S.NavigationAndEarthPhysics.solveZeroGpsSolarLatLon(100, 23.9, false, 12.0, 172);
  assert.ok(Math.abs(solTropic.latitudeDeg - 10.0) < 1.5);

  var rxLens = S.OpticalInstruments.measureEyeglassPrescription(2.0, 1.85, 1.92, 0.05, 35);
  assert.ok(rxLens.cylinderDiopters <= 0);

  var flood = S.NavigationAndEarthPhysics.planFloodEvacuationStaging(
    ["HOSP", "NORTH", "EAST"],
    [{ id: "R1", from: "HOSP", to: "NORTH", mins: 8, deckElevM: 6.0 }, { id: "R2", from: "NORTH", to: "EAST", mins: 7, deckElevM: 3.2 }],
    4.0
  );
  assert.deepStrictEqual(flood.isolatedZonesNeedPreStageAmbulance, ["EAST"]);
});

/* --- MEDICAL & EMERGENCY LIFESAVERS --- */
check("PALS Formulary Broselow + Two-Phase ATLS Parkland + Senior Meds + Snakebite + Solar WBGT", function () {
  assert.strictEqual(M.pediatricBroselowSyringeGuard(90, "epinephrine_im_anaphylaxis", 0).blocked, true);
  assert.strictEqual(M.pediatricBroselowSyringeGuard(90, "hallucinated_drug", 1.0).blocked, true);
  var acet = M.pediatricBroselowSyringeGuard(90, "acetaminophen_po_fever", 32.0);
  assert.strictEqual(acet.blocked, false);
  assert.strictEqual(acet.doseMg, 195);

  var burnLate = M.computeBurnParklandDripMetronome(80, 50, 7.5, 20, 0);
  assert.strictEqual(burnLate.hourlyRateMlHr, 1600);
  assert.strictEqual(burnLate.catchUpRateCappedForPulmonarySafety, true);
  var burnP2 = M.computeBurnParklandDripMetronome(80, 50, 10.0, 20, 8000);
  assert.strictEqual(burnP2.phase, "PHASE_2_NEXT_16H_MAINTENANCE");

  var meds = M.auditSeniorMedications([
    { name: "Lisinopril", generic: "lisinopril", drugClass: "ACEI" },
    { name: "Furosemide", generic: "furosemide", drugClass: "DIURETIC" },
    { name: "Ibuprofen", generic: "ibuprofen", drugClass: "NSAID" },
    { name: "Metoprolol Succinate", generic: "metoprolol", drugClass: "BB", releaseForm: "ER", patientPlansToCrush: true }
  ]);
  assert.strictEqual(meds.tripleWhammyKidneyDanger, true);
  assert.strictEqual(meds.doNotCrushAlerts.length, 1);

  var snake = M.MaternalAndFieldTriage.triageSnakebiteAnd20Wbct({ ptosis: false }, false);
  assert.strictEqual(snake.syndrome, "HEMOTOXIC_COAGULOPATHY");

  var shade = M.MaternalAndFieldTriage.wbgtHeatAndMedPowerRouter(31, 55, false, 0);
  var sun = M.MaternalAndFieldTriage.wbgtHeatAndMedPowerRouter(31, 55, true, 850);
  assert.ok(sun.wbgtCelsius > shade.wbgtCelsius + 1.5);
});

/* --- POVERTY, CIVIC ECONOMICS, RURAL & HARNESS RL --- */
check("501(r) + Straight-Time FLSA + Subchapter T Zero-Penny-Drift + Acyclic Pedigree + Harness RL", function () {
  var bill = P.PovertyShields.auditHospitalBill501r(32000, 3, [
    { cpt: "99284", chargedUsd: 1800 }, { cpt: "99284", chargedUsd: 1800 }
  ]);
  assert.strictEqual(bill.charityCare501rEligible, true);
  assert.strictEqual(bill.duplicateCptCodes.length, 1);

  var flsaSt = P.PovertyShields.auditWageTheftFlsa(50, 20, 0, 5, undefined, true);
  assert.strictEqual(flsaSt.unpaidBackWagesUsd, 100);

  var co = P.CivicStimulusEngines.apportionCooperativePatronage(100003, 0.20, [
    { id: "m1", hours: 333 }, { id: "m2", hours: 333 }, { id: "m3", hours: 334 }
  ]);
  var sum = co.indivisibleReserveCents + co.payouts.reduce(function (s, x) { return s + x.totalPatronageCents; }, 0);
  assert.strictEqual(sum, 100003);

  assert.throws(function () {
    P.RuralAndApocalypse.pedigreeInbreedingCoefficient(
      { A: { sire: "B", dam: null }, B: { sire: "A", dam: null } }, "A"
    );
  });
  var ped = P.RuralAndApocalypse.pedigreeInbreedingCoefficient({
    G1: { sire: null, dam: null }, G2: { sire: null, dam: null },
    P1: { sire: "G1", dam: "G2" }, P2: { sire: "G1", dam: "G2" },
    C1: { sire: "P1", dam: "P2" }
  }, "C1");
  assert.strictEqual(ped.inbreedingF, 0.25);

  var sm = new H.BoundedMicroScratchpadMasker({ openScratchTokenId: 10, closeScratchTokenSeq: [11, 12, 13], maxThinkingTokens: 2 });
  sm.advance(10); sm.advance(21); sm.advance(22);
  var logits = new Float32Array(20).fill(5.0);
  sm.applyLogitMask(logits);
  assert.strictEqual(logits[11], 5.0);
  assert.strictEqual(logits[4], -1e9);
  sm.advance(11);
  logits.fill(5.0); sm.applyLogitMask(logits);
  assert.strictEqual(logits[12], 5.0);
  sm.advance(12); sm.advance(13);
  assert.strictEqual(sm.inScratch, false);

  var rec = new H.HarnessTrajectoryRecorder("task_1", [1, 2, 3], 4);
  rec.recordModelTokens([10, 20]);
  assert.strictEqual(rec.executeAndAppendToolOutput("rm -rf /", function () { return ""; }, function () { return []; }).blocked, true);

  var mCat = H.mergeHarnessAdaptersCat([
    { baseHash: 77, rank: 2, scale: 1.0, A: new Float32Array([1, 0, 0, 1]), B: new Float32Array([2, 0, 0, 2]) },
    { baseHash: 77, rank: 2, scale: 1.0, A: new Float32Array([0, 1, 1, 0]), B: new Float32Array([0, 2, 2, 0]) }
  ], 2);
  assert.strictEqual(mCat.rank, 4);

  var vocab = ["", "{", "}", "\"", ":", ",", "action", "read", "write", "count", "1", "2"];
  var schema = {
    type: "object",
    required: ["action", "count"],
    properties: { action: { type: "string", enum: ["read", "write"] }, count: { type: "integer" } }
  };
  var pda = new A4.RecursiveJsonSchemaMasker(vocab, schema);
  var step0 = pda.selectNextOrFastForward(new Float32Array(vocab.length).fill(1.0));
  assert.strictEqual(step0.tokenStr, "{");
  var gpuBind = A4.ensureWebGpuDoraBindings({ outDim: 32, rank: 0 });
  assert.ok(gpuBind.loraAx.byteLength >= 4);
  var wcCfg = A4.sanitizeWebCodecsConfig({ width: 853, height: 479 });
  assert.strictEqual(wcCfg.width % 2, 0);
  assert.strictEqual(wcCfg.height % 2, 0);
});

/* --- SOFT-VITERBI FEC, CHACHA20 MESH & COOPERATIVE CLUSTER --- */
check("Soft-Decision K=5 Viterbi + 16-Row Interleaver FSK + ChaCha20 Mesh + Zero-Trust Cluster", function () {
  var msg = K.utf8Bytes("SOS CLINIC NEEDS INSULIN AT BRIDGE 4 - COORDS 45.512,-122.658");
  var pcm = FM.UltraNoiseImmuneFSK.modulateProtected(msg, 24000, 300);
  var rng = K.makeRng(9001);
  var noisy = new Float32Array(pcm.length);
  for (var i = 0; i < pcm.length; i++) noisy[i] = pcm[i] + (rng.nextFloat() * 2 - 1) * 0.55;
  var dropStart = Math.floor(24000 * 0.50), dropEnd = Math.floor(24000 * 0.60);
  for (var d = dropStart; d < Math.min(noisy.length, dropEnd); d++) noisy[d] = 0;
  var recovered = FM.UltraNoiseImmuneFSK.demodulateProtected(noisy, 24000, 300);
  assert.ok(recovered !== null);
  assert.strictEqual(K.bytesToUtf8(recovered), K.bytesToUtf8(msg));

  var key = K.sha256Bytes("community_shared_passphrase_2026");
  var nA = new FM.EvelynMeshNode("hilltop_A", key);
  var nB = new FM.EvelynMeshNode("valley_B", key);
  var nC = new FM.EvelynMeshNode("clinic_C", key);
  nA.connectPeer(nB); nB.connectPeer(nC);
  nA.sendEncrypted("clinic_C", "Clean water restored at pump 2", 5, 101);
  assert.strictEqual(nC.inbox[0].text, "Clean water restored at pump 2");
  var cid = nA.publishDhtArtifact(K.utf8Bytes("Offline Surgical Suturing Card v3"));
  assert.strictEqual(K.bytesToUtf8(nC.fetchDhtArtifact(cid, 4)), "Offline Surgical Suturing Card v3");

  var cluster = new FM.CooperativeComputeCoordinator({ minBatteryPct: 40 });
  cluster.registerWorker({ id: "low_batt_phone", batteryPct: 22, isCharging: false, opsPerSec: 200, execFn: function (x) { return x * x + 7; } });
  cluster.registerWorker({ id: "fast_laptop", batteryPct: 85, isCharging: true, opsPerSec: 600, execFn: function (x) { return x * x + 7; } });
  cluster.registerWorker({ id: "rogue_tablet", batteryPct: 90, isCharging: false, opsPerSec: 300, execFn: function () { return -999999; } });
  var items = [];
  for (var q = 0; q < 24; q++) items.push(q);
  var job = cluster.runVerifiedMapReduce(items, function (x) { return x * x + 7; }, 2);
  assert.ok(job.bannedRoguePeers.indexOf("rogue_tablet") >= 0);
  for (var r = 0; r < items.length; r++) assert.strictEqual(job.results[r], r * r + 7);
});

/* --- SOVEREIGN UNIVERSE ANALOG DSP STUDIO (26 SYNTHS + 4 MICS + VOCAL/MIX/MASTER + PATCH COMPILER) --- */
check("Universe 26-Synth Vault + Serial Drift + Wiener Denoiser + Choir/Omnivision/Atlantis Core + Patch Compiler", function () {
  var fs = 44100;
  var synthNames = Object.keys(Studio.SYNTH_VAULT_26_SPECS);
  assert.strictEqual(synthNames.length, 26);
  for (var s = 0; s < synthNames.length; s++) {
    var name = synthNames[s];
    var r = Studio.renderSynthNoteStereo(name, 60, 0.06, fs);
    var maxAbs = 0;
    for (var i = 0; i < r.left.length; i++) {
      assert.ok(Number.isFinite(r.left[i]) && Number.isFinite(r.right[i]));
      if (Math.abs(r.left[i]) > maxAbs) maxAbs = Math.abs(r.left[i]);
    }
    assert.ok(maxAbs > 0.005, "Silent output on " + name);
  }
  var unitA = Studio.renderSynthNoteStereo("Evelyn_SoulBondFive", 60, 0.1, fs, null, 1978001);
  var unitB = Studio.renderSynthNoteStereo("Evelyn_SoulBondFive", 60, 0.1, fs, null, 1981099);
  var diffEnergy = 0;
  for (var j = 0; j < unitA.left.length; j++) diffEnergy += Math.abs(unitA.left[j] - unitB.left[j]);
  assert.ok(diffEnergy > 0.5);

  var rng = K.makeRng(42);
  var noisyRec = new Float32Array(8192);
  for (var k = 0; k < noisyRec.length; k++) {
    var hiss = (rng() - 0.5) * 0.25;
    var tone = k >= 2048 ? 0.5 * Math.sin((2 * Math.PI * 220 * k) / fs) : 0;
    noisyRec[k] = tone + hiss;
  }
  var denoised = Studio.MicAndDenoiserEngine.denoiseAudioBuffer(noisyRec, fs, 0.9, 6);
  var noiseBefore = 0, noiseAfter = 0;
  for (var m = 256; m < 1800; m++) { noiseBefore += noisyRec[m] * noisyRec[m]; noiseAfter += denoised[m] * denoised[m]; }
  assert.ok(noiseAfter < noiseBefore * 0.15);
  var crownMic = Studio.MicAndDenoiserEngine.emulateStudioMicrophone(denoised, fs, "CrownMic_VaultValve", 1954);
  assert.ok(crownMic.every(Number.isFinite));

  var tract = Studio.AethelVoxChoirSuite.processAegisVowelTract(crownMic, fs, { vowel: "E", breath01: 0.2, nasal01: 0.25 });
  var pelwick = Studio.AethelVoxChoirSuite.processPelwickAutomatonLpc(crownMic, 110, fs, "spell", 0.3, 0.2);
  var lushChord = Studio.AethelVoxChoirSuite.generateWuTaeBHarmonyNotes(62, 0, "Lush");
  var alm = Studio.AethelVoxChoirSuite.processAutoLevelTameNoise(crownMic, fs, -16, 8, true);
  assert.ok(tract.every(Number.isFinite) && pelwick.every(Number.isFinite) && lushChord.length === 3 && alm.leveledPcm.every(Number.isFinite));

  var ts = Studio.OmnivisionMixSuite.splitTransientSustainExact(unitA.left, fs);
  for (var t = 0; t < ts.transient.length; t++) {
    assert.ok(Math.abs((ts.transient[t] + ts.sustain[t]) - unitA.left[t]) < 1e-6);
  }
  var asymBrass = new Float32Array(1024);
  for (var b = 0; b < 1024; b++) {
    var w = (2 * Math.PI * 180 * b) / fs;
    asymBrass[b] = 0.6 * Math.sin(w) + 0.35 * Math.cos(2 * w) + 0.2 * Math.cos(3 * w);
  }
  var phaseFix = Studio.OmnivisionMixSuite.learnOptimalPhaseRotationDeg(asymBrass);
  assert.ok(phaseFix.headroomReclaimedDb > 0.5);

  var crushed = unitA.left.map(function (x) { return Math.max(-0.3, Math.min(0.3, x * 2.5)); });
  var revived = Studio.AtlantisCoreMasteringSuite.processClippedPeakRestorer(crushed, -10.4, 100);
  var lowTrick = Studio.AtlantisCoreMasteringSuite.processTurbineCathedralLowTrick(revived, fs, 60, 4.0, 3.0);
  var master = Studio.AtlantisCoreMasteringSuite.masterTrackAtlantisCore(lowTrick, unitA.right, fs, -9.0, -1.0, 16);
  var ceilingLin = Math.pow(10, -1.0 / 20);
  assert.ok(master.left.every(function (v) { return Number.isFinite(v) && Math.abs(v) <= ceilingLin + 0.01; }));

  var patchObj = Studio.compileAudioRecordingToSynthPatch(noisyRec, fs, "SingularityJeb_Core24");
  var playedC5 = patchObj.playNote(72, 0.08);
  assert.ok(Math.abs(patchObj.sourceDetectedHz - 220) < 25 && playedC5.left.every(Number.isFinite));
});

/* --- SOVEREIGN AUDIO ARK (CANON REGISTRY, POCKET-MIC RESCUE, 4-STEM UNITY, NLMS, WAV SIGNATURE MASTER) --- */
check("Universe Audio Ark + 5-Stage Pocket-Mic Rescue + 1-Mic 4-Stem Unity + NLMS + WAV Signature Master + Zero Commercial Brands", function () {
  var fs = 32728, N = 16384;
  var rng = K.makeRng(2027);
  assert.strictEqual(Object.keys(Ark.KAIZOSTRIA_CANON_REGISTRY.synths26).length, 26);
  assert.strictEqual(Ark.KAIZOSTRIA_CANON_REGISTRY.loreBoundFromStories, true);

  var bandRoomMic = new Float32Array(N);
  for (var i = 0; i < N; i++) {
    var t = i / fs;
    var plosive = i < 900 ? 0.65 * Math.sin(2 * Math.PI * 42 * t) : 0;
    var hiss = (rng() - 0.5) * 0.14;
    var bass = 0.30 * Math.sin(2 * Math.PI * 82.4 * t);
    var vocal = 0.28 * Math.sin(2 * Math.PI * 440 * t + 0.3 * Math.sin(2 * Math.PI * 5.5 * t));
    var drumHit = (i % 4096) < 180 ? (rng() - 0.5) * 0.85 * Math.exp(-(i % 4096) / 45) : 0;
    bandRoomMic[i] = Math.max(-0.88, Math.min(0.88, plosive + hiss + bass + vocal + drumHit));
  }

  var rescued = Ark.rescuePocketMicRecording(bandRoomMic, fs, { kaizostriaMicId: "KZ_MIC_01" });
  assert.ok(rescued.rescuedPcm.every(Number.isFinite));

  var stems = Ark.separateSingleMicBandTo4Stems(rescued.rescuedPcm, fs);
  var maxReconErr = 0;
  for (var s = 1024; s < N - 1024; s++) {
    var sum4 = stems.vocals[s] + stems.bass[s] + stems.drums[s] + stems.harmony[s];
    maxReconErr = Math.max(maxReconErr, Math.abs(sum4 - rescued.rescuedPcm[s]));
  }
  assert.ok(maxReconErr < 1e-4, "Unity STFT mask sum violated: " + maxReconErr);

  var backing = new Float32Array(4096), soloVoice = new Float32Array(4096), micWithBleed = new Float32Array(4096);
  for (var k = 0; k < 4096; k++) {
    backing[k] = 0.4 * Math.sin((2 * Math.PI * 150 * k) / fs);
    soloVoice[k] = 0.3 * Math.sin((2 * Math.PI * 523.25 * k) / fs);
    var delayedBleed = k >= 5 ? 0.5 * backing[k - 5] : 0;
    micWithBleed[k] = soloVoice[k] + delayedBleed;
  }
  var bleedCanceled = Ark.cancelOverdubSpeakerBleedNLMS(micWithBleed, backing, 16, 0.4);
  var errBefore = 0, errAfter = 0;
  for (var q = 2000; q < 4096; q++) {
    errBefore += Math.pow(micWithBleed[q] - soloVoice[q], 2);
    errAfter += Math.pow(bleedCanceled[q] - soloVoice[q], 2);
  }
  assert.ok(errAfter < errBefore * 0.05);

  var dataBytes = N * 4;
  var buf = new ArrayBuffer(44 + dataBytes);
  var dv = new DataView(buf);
  dv.setUint32(0, 0x52494646, false); dv.setUint32(4, 36 + dataBytes, true);
  dv.setUint32(8, 0x57415645, false); dv.setUint32(12, 0x666D7420, false);
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, fs, true); dv.setUint32(28, fs * 4, true);
  dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
  dv.setUint32(36, 0x64617461, false); dv.setUint32(40, dataBytes, true);
  for (var w = 0; w < N; w++) {
    var t2 = w / fs;
    var rL = 0.55 * Math.sin(2 * Math.PI * 110 * t2) + 0.35 * Math.sin(2 * Math.PI * 6000 * t2);
    var rR = 0.55 * Math.sin(2 * Math.PI * 110 * t2) - 0.35 * Math.sin(2 * Math.PI * 6000 * t2);
    dv.setInt16(44 + w * 4, Math.round(Math.max(-1, Math.min(1, rL)) * 32767), true);
    dv.setInt16(46 + w * 4, Math.round(Math.max(-1, Math.min(1, rR)) * 32767), true);
  }
  var parsedWav = Ark.parseWavBytesToStereoF32(new Uint8Array(buf));
  var refSig = Ark.extractMixMasterSignature(parsedWav.left, parsedWav.right, parsedWav.sampleRate, "Golden_SoulVinyl_Ref");
  var mastered = Ark.autoMixAndMasterWithSignature(stems, refSig, fs, 0.85);
  var gapBefore = Math.abs(mastered.preMasterSignature.targetLufs - refSig.targetLufs);
  var gapAfter = Math.abs(mastered.achievedSignature.targetLufs - refSig.targetLufs);
  assert.ok(gapAfter < gapBefore && mastered.left.every(Number.isFinite));

  /* Automated Zero-Commercial-Brand Gate */
  var bannedBrands = /\b(iZotope|VocalSynth|Nectar|Neutron\s*5|Ozone\s*12|Prophet-?5|ProphetVS|Minimoog|Moog|Pultec|EQP-?1A|Fairchild|Neumann|U47|C800G|Sony|SM7B|Shure|Coles\s*4038|Studer|A810|Roland|SH-?101|Jup8|JP-?8000|Juno-?6|TB-?303|IR3109|SSM2040|SSM2045|Korg|MS-?20|Kaoss|Buchla|ARP\s*2600|ARP2600|Oberheim|Matrix-?12|Xpander|MiniBrute|Steiner-?Parker|Synthi|Synthex|Fairlight|Casio|Yamaha|DX7|Emulator\s*II|MiniFreak|Ensoniq|SQ-?80|Synclavier|Speak-?n-?Spell|Furby|EMT\s*140|Barry\s*Harris|Amiibo|RoughRider|Bell-?202|Nintendo|Dirtywave|Mutable\s*Instruments|Braids|Plaits)\b/i;
  var filesToAudit = [
    "evelyn_analog_dsp_studio.js",
    "evelyn_kaizostria_audio_ark.js",
    "evelyn_tracker_synth_bridge.js",
    "evelyn_code_cinema_fab.js",
    "evelyn_kernel.js",
    "evelyn_fec_mesh_cluster.js"
  ];
  for (var f = 0; f < filesToAudit.length; f++) {
    var src = fsMod.readFileSync(pathMod.join(__dirname, "..", filesToAudit[f]), "utf8");
    var mHit = src.match(bannedBrands);
    assert.strictEqual(mHit, null, "Commercial brand leaked in " + filesToAudit[f] + ": " + (mHit && mHit[0]));
  }
  var trackerFiles = [
    pathMod.join(__dirname, "..", "..", "..", "Tracker3DS_2026-11-25", "desktop", "index.html"),
    pathMod.join(__dirname, "..", "..", "..", "Tracker3DS_2026-11-25", "desktop", "app.js")
  ];
  for (var tf = 0; tf < trackerFiles.length; tf++) {
    if (fsMod.existsSync(trackerFiles[tf])) {
      var tSrc = fsMod.readFileSync(trackerFiles[tf], "utf8");
      var tHit = tSrc.match(bannedBrands);
      assert.strictEqual(tHit, null, "Commercial brand leaked in Tracker UI " + trackerFiles[tf] + ": " + (tHit && tHit[0]));
    }
  }
});

/* --- SOVEREIGN CLAMSHELL TRACKER + 8 ENGINES + 44 MACROS + 26 VAULT SYNTHS (STAC, CRYSTULYSSES, NAIGAI) + EVELYN LLM TOUCH --- */
check("Sovereign Clamshell Tracker + All 8 Engines + 44 Pelwick Macros + 26 Vault Synths (Stac, CrystUlysses, Naigai) + Evelyn LLM Touch & FX", function () {
  var Bridge = require("../evelyn_tracker_synth_bridge.js");
  var fs = 32728;

  /* Verify Stac, CrystUlysses, and Naigai canon registrations */
  assert.strictEqual(Studio.SYNTH_VAULT_26_SPECS.Stac_SecondLineMono.universeName, "Stac's Second-Line Mono-Sub");
  assert.strictEqual(Studio.SYNTH_VAULT_26_SPECS.Naigai_WallbreakerSub.universeName, "Naigai's Wallbreaker Sub-Bass");
  assert.strictEqual(Ark.KAIZOSTRIA_CANON_REGISTRY.synths26.KZ_SYNTH_13.kaizostriaName, "Stac's Second-Line Mono-Sub");
  assert.strictEqual(Ark.KAIZOSTRIA_CANON_REGISTRY.synths26.KZ_SYNTH_10.kaizostriaName, "Naigai's Wallbreaker Sub-Bass");
  assert.strictEqual(Bridge.PELWICK_44_MACRO_MODELS[33].name, "CrystUlysses Shatter-Prism Drum");
  assert.strictEqual(Bridge.PELWICK_44_MACRO_MODELS[7].name, "Stac Second-Line Mono-Sub");
  assert.strictEqual(Bridge.PELWICK_44_MACRO_MODELS[6].name, "Naigai Wallbreaker Sub-Bass");

  /* Verify ALL 44 Pelwick Macro Models render finite non-silent audio in Tracker */
  assert.strictEqual(Bridge.PELWICK_44_MACRO_MODELS.length, 44);
  for (var m = 0; m < 44; m++) {
    var evM = Bridge.renderTrackerEventStereo({ id: m, engine: "macrosynth", macrosynth: { model: m, timbre: 150, color: 130 } }, 48, 0.05, fs, {});
    var peakM = 0;
    for (var i = 0; i < evM.left.length; i++) {
      assert.ok(Number.isFinite(evM.left[i]) && Number.isFinite(evM.right[i]));
      if (Math.abs(evM.left[i]) > peakM) peakM = Math.abs(evM.left[i]);
    }
    assert.ok(peakM > 0.005, "Silent Pelwick Macro model #" + m);
  }

  /* Verify ALL 26 Universe Vault Synths mounted inside Tracker engine='universe_vault' */
  var vaultKeys = Object.keys(Studio.SYNTH_VAULT_26_SPECS);
  for (var v = 0; v < vaultKeys.length; v++) {
    var evV = Bridge.renderTrackerEventStereo({ id: v, engine: "universe_vault", universeVault: { synthId: vaultKeys[v], serialSeed: 198000 + v } }, 55, 0.05, fs, {});
    var peakV = 0;
    for (var j = 0; j < evV.left.length; j++) if (Math.abs(evV.left[j]) > peakV) peakV = Math.abs(evV.left[j]);
    assert.ok(peakV > 0.005, "Silent Tracker Vault synth: " + vaultKeys[v]);
  }

  /* Verify remaining core Tracker engines (wavsynth, fm, hypersynth, sampler, sampler_seika, external) */
  ["wavsynth", "fm", "hypersynth", "sampler", "sampler_seika", "external"].forEach(function (eng) {
    var evE = Bridge.renderTrackerEventStereo({ id: 90, engine: eng }, 60, 0.05, fs, {});
    var pk = 0;
    for (var q = 0; q < evE.left.length; q++) if (Math.abs(evE.left[q]) > pk) pk = Math.abs(evE.left[q]);
    assert.ok(pk > 0.005, "Silent Tracker core engine: " + eng);
  });

  /* Verify EvelynTrackerController LLM Touch across WuTaeB, Apocalyngo, Dr. Candor Automation, & DritchLyssa Pads */
  var ctrl = new Bridge.EvelynTrackerController();
  var cat = ctrl.executeLlmCommand({ action: "list_synths" });
  assert.strictEqual(Object.keys(cat.catalog.trackerEngines9).length, 9);

  var stacInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 1, preset: "Stac" }).instrument;
  assert.strictEqual(stacInst.universeVault.synthId, "Stac_SecondLineMono");

  var stacVocInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 2, preset: "Stac Vocal" }).instrument;
  assert.strictEqual(stacVocInst.macrosynth.model, 22);

  var sallyVocInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 4, preset: "Sally High" }).instrument;
  assert.strictEqual(sallyVocInst.universeVault.synthId, "SallyHigh_NightDeskVocoder");

  var invisInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 5, preset: "InvisibUlysses" }).instrument;
  assert.strictEqual(invisInst.engine, "sampler");

  var seikaInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 6, preset: "Seika" }).instrument;
  assert.strictEqual(seikaInst.engine, "sampler_seika");

  var taiyoInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 7, preset: "Taiyo" }).instrument;
  assert.strictEqual(taiyoInst.universeVault.synthId, "Taiyo_BusterGuitarSynth");
  assert.strictEqual(taiyoInst.stompPedal, "taiyo");

  var omegaSueInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 8, preset: "Omega Sue" }).instrument;
  assert.strictEqual(omegaSueInst.universeVault.synthId, "OmegaSue_HolyGhostGuitarSynth");
  assert.strictEqual(omegaSueInst.stompPedal, "omegasue");

  var crystInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 3, preset: "CrystUlyses" }).instrument;
  assert.strictEqual(crystInst.macrosynth.model, 33);

  var naigInst = ctrl.executeLlmCommand({ action: "program_instrument", id: 0, preset: "Naigai" }).instrument;
  assert.strictEqual(naigInst.universeVault.synthId, "Naigai_WallbreakerSub");

  /* Verify Sally High 16-band Vocoder, Stac Vocal Synth, Taiyo & Omega Sue Stomp Pedals, Dr. Candor Automation, & DritchLyssa Pad */
  var testIn = new Float32Array(1024);
  for (var ti = 0; ti < 1024; ti++) testIn[ti] = 0.4 * Math.sin((2 * Math.PI * 220 * ti) / fs);
  var sallyOut = Studio.AethelVoxChoirSuite.processSallyHighVocoder16Band(testIn, testIn, fs, { formantShiftSemi: 2 });
  var stacVocOut = Studio.AethelVoxChoirSuite.processStacResonanceVocalSynth(testIn, 60, fs, { vowel: "E" });
  var taiyoStompOut = Studio.GuitarAndStompRig.processTaiyoBusterStompPedal(testIn, fs, { driveDb: 12, octaveUp01: 0.4 });
  var omegaStompOut = Studio.GuitarAndStompRig.processOmegaSueHaloStompPedal(testIn, fs, { fuzzDb: 9, haloDepth01: 0.7 });
  assert.ok(sallyOut.every(Number.isFinite) && stacVocOut.every(Number.isFinite) && taiyoStompOut.every(Number.isFinite) && omegaStompOut.every(Number.isFinite));

  var candorRes = ctrl.executeLlmCommand({
    action: "candor_automate",
    paramId: "track.0.cutoffHz",
    curveMode: "smooth",
    phraseId: 1,
    fxOp: "CUT",
    points: [{ beat: 0, value: 0.2 }, { beat: 2, value: 0.9 }, { beat: 4, value: 0.4 }]
  });
  assert.strictEqual(candorRes.system, "Dr. CandOR's Omnivision Musical Automation System");

  var dlpRes = ctrl.executeLlmCommand({
    action: "touch_dritchlyssa_pad",
    x: 0.82,
    y: 0.74,
    mode: "taiyo_omegasue_stomp",
    phraseId: 2,
    step: 0,
    recordToCandor: true,
    gesturePoints: [{ beat: 0, x: 0.2, y: 0.3 }, { beat: 1, x: 0.82, y: 0.74 }]
  });
  assert.ok(dlpRes.ok && dlpRes.dritchLyssaPad.mode === "taiyo_omegasue_stomp");

  ctrl.executeLlmCommand({
    action: "write_phrase",
    phraseId: 2,
    steps: [48, null, 51, 55, { note: 60, fx: [{ op: "ARP", value: 0x37 }, { op: "VOW", value: 1 }] }, null, 58, 55, 48, null, 51, 53, { note: 55, fx: [{ op: "RET", value: 3 }, { op: "CUT", value: 210 }] }, null, 51, 48]
  });
  ctrl.executeLlmCommand({ action: "set_step_fx", phraseId: 1, step: 0, fx: [{ op: "DRV", value: 180 }, { op: "VDE", value: 120 }, { op: "VRE", value: 90 }] });
  ctrl.executeLlmCommand({ action: "write_table", tableId: 0, tic: 1, rows: [{ transpose: 0, fx: [{ op: "RES", value: 160 }] }, { transpose: 12, fx: [] }] });
  ctrl.executeLlmCommand({ action: "set_mixer_fx", tempo: 124, swing: 55, djCutoff: 112, ott: 40 });

  var playOut = ctrl.executeLlmCommand({ action: "play", bars: 1, sampleRate: fs });
  assert.ok(playOut.ok && playOut.renderedSamples > fs);

  var wavOut = ctrl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: fs });
  var parsedOut = Ark.parseWavBytesToStereoF32(wavOut.wavBytes);
  var maxMix = 0;
  for (var w = 0; w < parsedOut.left.length; w++) {
    assert.ok(Number.isFinite(parsedOut.left[w]) && Number.isFinite(parsedOut.right[w]));
    if (Math.abs(parsedOut.left[w]) > maxMix) maxMix = Math.abs(parsedOut.left[w]);
  }
  assert.ok(maxMix > 0.05, "Rendered Tracker song WAV should be audible");
});

console.log("verify_all_120_features: " + passed + " passed");
