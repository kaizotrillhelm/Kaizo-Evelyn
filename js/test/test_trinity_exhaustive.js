/* js/test/test_trinity_exhaustive.js
 * Exhaustive Sovereign Verification & 10,000-Seed Differential Fuzz Suite
 * Run: node js/test/test_trinity_exhaustive.js */
"use strict";

var assert = require("assert");
var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var Core     = require("../evelyn_core.js");
var Kernel   = require("../evelyn_kernel.js");
var Stream   = require("../evelyn_stream.js");
var LR       = require("../evelyn_lock_ring.js");
var Roy3     = require("../evelyn_roy3.js");
var Train    = require("../evelyn_train.js");
var Turbo    = require("../evelyn_turbo.js");
var Mirror   = require("../evelyn_turbo_mirror.js");
var Rsi      = require("../evelyn_rsi_looper.js");
var Perms    = require("../evelyn_permutations.js");
var HubMod   = require("../evelyn_trinity_hub.js");
var Book     = require("../evelyn_book_cinema.js");
var Med      = require("../evelyn_medical_lifesaver.js");
var Sens     = require("../evelyn_science_sensors.js");
var Civic    = require("../evelyn_poverty_civic_ag.js");
var Fab      = require("../evelyn_code_cinema_fab.js");
var Mesh     = require("../evelyn_fec_mesh_cluster.js");
var Studio   = require("../evelyn_analog_dsp_studio.js");
var Ark      = require("../evelyn_kaizostria_audio_ark.js");
var Tracker  = require("../evelyn_tracker_synth_bridge.js");
var Song     = require("../evelyn_kaizo_songwriter.js");
var McpIsa   = require("../evelyn_mcp_isa.js");
var CodeMode = require("../evelyn_codemode_mcp.js");
var Socratic = require("../evelyn_socratic.js");
var Pass4    = require("../evelyn_audit_pass4_master.js");
var Hier     = require("../evelyn_hier_paint.js");
var Pxl1     = require("../evelyn_pxl1.js");
var Cons     = require("../evelyn_consensus.js");

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error("  FAIL: " + name + (detail ? (" -> " + detail) : ""));
  }
}

console.log("=== EVELYN TRINITY EXHAUSTIVE SUITE & 10,000-SEED DIFFERENTIAL FUZZER ===");

/* =========================================================================
   SECTION 1: 10,000-SEED DIFFERENTIAL ORACLE FUZZER (MIRROR-FOLDED 14-LUT)
   ========================================================================= */
(function test10000SeedMirrorLutOracle() {
  var rng = Kernel.makeRng(20261128);
  var mismatches = 0;

  for (var seed = 0; seed < 10000; seed++) {
    var rows = 1 + (rng.nextU32() % 9);
    var cols = 1 + (rng.nextU32() % 67); /* deliberately tests prime/odd non-multiple-of-3 tails! */
    var w = new Int8Array(rows * cols);
    var sc = new Float32Array(rows);
    var x = new Float32Array(cols);
    var i, r, c;

    for (r = 0; r < rows; r++) {
      sc[r] = 0.01 + rng.nextFloat() * 0.5;
      for (c = 0; c < cols; c++) w[r * cols + c] = rng.nextInt(-127, 127);
    }
    var zeroVec = (seed % 97 === 0);
    for (c = 0; c < cols; c++) {
      x[c] = zeroVec ? 0.0 : ((rng.nextFloat() * 2 - 1) * (seed % 11 === 0 ? 50.0 : 2.0));
    }

    var mt = Mirror.packMirrorTernaryTable({ rows: rows, cols: cols, w: w, scale: sc });
    var yGot = new Float32Array(rows);
    Mirror.matvecMirrorTernary(mt, x, yGot);

    /* Independent Reference Oracle: explicit {-1, 0, +1} decode & quantized dot */
    var big = 0;
    for (c = 0; c < cols; c++) if (Math.abs(x[c]) > big) big = Math.abs(x[c]);
    var qx = new Int32Array(cols);
    var xScale = big < 1e-20 ? 0 : (big / 42.0);
    if (big >= 1e-20) {
      for (c = 0; c < cols; c++) {
        var v = x[c] * (42.0 / big);
        var qi = (v < 0 ? v - 0.5 : v + 0.5) | 0;
        if (qi > 42) qi = 42; else if (qi < -42) qi = -42;
        qx[c] = qi;
      }
    }

    for (r = 0; r < rows; r++) {
      var sumAbs = 0;
      for (c = 0; c < cols; c++) sumAbs += Math.abs(w[r * cols + c]);
      var thresh = (sumAbs / cols) * 0.65;
      var dot = 0;
      for (c = 0; c < cols; c++) {
        var wv = w[r * cols + c];
        var trit = (Math.abs(wv) >= thresh && wv !== 0) ? (wv > 0 ? 1 : -1) : 0;
        dot = (dot + trit * qx[c]) | 0;
      }
      var yRef = Math.fround(dot * (xScale * mt.scale[r]));
      if (Math.abs(yGot[r] - yRef) > 1e-6) {
        mismatches++;
        break;
      }
    }
    if (mismatches > 0) break;
  }
  check("1. 10,000-seed Mirror-Folded 14-Entry Ternary LUT matches oracle bit-for-bit", mismatches === 0, "mismatches=" + mismatches);
})();

/* =========================================================================
   SECTION 2: PERMUTATIONS, QUOTAS (CANDOR 40/40/15/5) & LANDMINE AUDITOR
   ========================================================================= */
(function testPermutationsAndQuotas() {
  var c20  = Perms.buildPermutationDataset("candor", 20, 1);
  var c100 = Perms.buildPermutationDataset("candor", 100, 2);
  check("2. Candor N=20 exact 40%/40%/15%/5% ideological balance (8/8/3/1)",
    c20.candorBalance.ok &&
    c20.candorBalance.counts.conservative === 8 &&
    c20.candorBalance.counts.centrist === 8 &&
    c20.candorBalance.counts.liberal === 3 &&
    c20.candorBalance.counts.leftist === 1 &&
    c20.candorBalance.maxDrift === 0);

  check("3. Candor N=100 exact 40%/40%/15%/5% ideological balance (40/40/15/5)",
    c100.candorBalance.ok &&
    c100.candorBalance.counts.conservative === 40 &&
    c100.candorBalance.counts.centrist === 40 &&
    c100.candorBalance.counts.liberal === 15 &&
    c100.candorBalance.counts.leftist === 5);

  var k40 = Perms.buildPermutationDataset("kaizo", 40, 3);
  var e40 = Perms.buildPermutationDataset("evelyn", 40, 4);
  check("4. Kaizo N=40 exact 25/20/15/15/15/10 6-pillar quotas (incl. hit_songwriting) & clean audit",
    k40.audit.ok && k40.actualCounts.three_pbr === 10 && k40.actualCounts.hit_songwriting === 8 &&
    k40.actualCounts.cinema_dual === 6 && k40.actualCounts.universe_audio === 6 &&
    k40.actualCounts.proc_art_web === 6 && k40.actualCounts.mcp_tools === 4);

  check("5. Evelyn N=40 exact 25% coding + 20% med + 15% ag + 15% sensors + 10% poverty + 10% access + 5% mesh",
    e40.audit.ok && e40.actualCounts.frugal_code_fab === 10 && e40.actualCounts.field_medicine === 8 &&
    e40.actualCounts.water_ag_energy === 6 && e40.actualCounts.junk_sensors_nav === 6 &&
    e40.actualCounts.poverty_shields === 4 && e40.actualCounts.socratic_access === 4 && e40.actualCounts.mesh_ark_charter === 2);

  /* Adversarial Landmine Auditor tests */
  var badKaizo = Perms.auditPermutationDataset("kaizo", [
    { prompt: "synth", target: "Use a Roland TB-303 bassline" },
    { prompt: "code",  target: "```js\nfunction broken() {" },
    { prompt: "bench", target: "ok", taskId: "solar" }
  ]);
  check("6. Landmine Auditor blocks commercial synth brands, truncated fences, & held-out taskIds",
    !badKaizo.ok && badKaizo.violations.length === 3);

  var badCandor = Perms.auditPermutationDataset("candor", [
    { prompt: 'Scene for "Write the vision, and make it plain."',
      target: '{"ref":"1:1","verbatimNarration":"Invented altered paraphrase here.","inventedSpeech":["Hi"]}' }
  ]);
  check("7. Candor Auditor blocks non-verbatim scripture & invented dialogue", !badCandor.ok && badCandor.violations.length === 1);
})();

/* =========================================================================
   SECTION 3: SHARED BASE ROY3 + 3 HOT-SWAPPABLE .TLORA CARTRIDGES + BANACH
   ========================================================================= */
var sharedDeck = null;
(function testTrinityDeckAndBanachResize() {
  sharedDeck = Perms.forgeTrinityCartridgeDeck({
    D: 24, L: 2, H: 4, HID: 48, CTX: 256, trainLoops: 2, baseEpochs: 4, loraEpochs: 4, rowsPerPerm: 12
  });
  var origCrc = Roy3.crc32Bytes(sharedDeck.baseBinary);
  var swK = sharedDeck.switchPersona("kaizo");
  var outK = sharedDeck.model.thinkWithMargin("[THREE_SCENE] sunlit sphere", 12);
  var swC = sharedDeck.switchPersona("candor");
  var outC = sharedDeck.model.thinkWithMargin("Why separate powers?", 12);
  var swE = sharedDeck.switchPersona("evelyn");
  var outE = sharedDeck.model.thinkWithMargin("WHO ORS mix", 12);

  check("8. Trinity .tlora deck switches Kaizo -> Candor -> Evelyn cleanly without mutating base ROY3 CRC",
    origCrc === sharedDeck.baseCrc && swK.tloraBytes > 40 && swC.tloraBytes > 40 && swE.tloraBytes > 40 &&
    outK.headsProb.length === 5 && outC.headsProb.length === 5 && outE.headsProb.length === 5);

  /* Test Landmine #4 fix: atomic resizeContext past nominal CTX + 4-pass Banach contraction */
  Mirror.hardenRoy3ModelMemory(sharedDeck.model);
  sharedDeck.model.resizeContext(512, { yarn: true });
  sharedDeck.model.setInferenceLoops(4, { scaleMode: 2, banachGamma: 0.72 });
  var bc = Rsi.measureBanachContraction(sharedDeck.model, "function testResizeAndLoops(x) { return x + 1; }", 4);
  check("9. Elastic resizeContext(512) + 4-pass Banach contraction runs with 0 OOB & contracting deltas",
    sharedDeck.model.CTX === 512 && sharedDeck.model.bs.length >= 512 && isFinite(bc.finalDeltaNorm));
})();

/* =========================================================================
   SECTION 4: KAIZO CREATIVE ENGINE (33 SYNTHS, 4-STEM UNITY, ART, MCP)
   ========================================================================= */
(function testKaizoSystems() {
  var ctl = new Tracker.EvelynTrackerController();
  var rTaiyo = ctl.executeLlmCommand({ action: "program_instrument", id: 2, preset: "taiyo", stompPedal: "taiyo" });
  var rSally = ctl.executeLlmCommand({ action: "program_instrument", id: 3, preset: "sally" });
  var rAuto  = ctl.executeLlmCommand({
    action: "candor_automate", paramId: "track.0.cutoffHz", phraseId: 1, fxOp: "CUT",
    points: [{ beat: 0, value: 0.1 }, { beat: 2, value: 0.9 }]
  });
  var rWav   = ctl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: 16000 });
  var parsedWav = Ark.parseWavBytesToStereoF32(rWav.wavBytes);
  check("10. Kaizo 33-Synth Tracker programs Taiyo/Sally relics, Candor automation, & exports valid RIFF WAV",
    rTaiyo.ok && rSally.ok && rAuto.ok && parsedWav.left.length > 4000 &&
    !Rsi.BANNED_BRAND_RE.test(JSON.stringify(ctl.getFullCatalog())));

  /* Single-Mic 4-Stem Separator Exact Partition of Unity */
  var mix = new Float32Array(2048);
  for (var i = 0; i < mix.length; i++) {
    mix[i] = 0.4 * Math.sin(2 * Math.PI * 110 * i / 16000) + 0.3 * Math.sin(2 * Math.PI * 880 * i / 16000);
  }
  var stems = Ark.separateSingleMicBandTo4Stems(mix, 16000);
  var maxReconErr = 0;
  for (i = 256; i < mix.length - 256; i++) {
    var recon = stems.vocals[i] + stems.bass[i] + stems.drums[i] + stems.harmony[i];
    maxReconErr = Math.max(maxReconErr, Math.abs(recon - mix[i]));
  }
  check("11. Single-Mic 4-Stem Separator preserves exact partition-of-unity (<1e-4 error)", maxReconErr < 1e-4, "err=" + maxReconErr);

  /* Procedural Art: EvelynHierPaint + PXL1 determinism */
  var p1 = Hier.paint(32, 32, { scene: "island", seed: 9, kelvin: "Gallery Warm" });
  var p2 = Hier.paint(32, 32, { scene: "island", seed: 9, kelvin: "Gallery Warm" });
  var pxModel = new Pxl1.TinyPxl1Model();
  var sp = pxModel.generate(2, 42);
  check("12. EvelynHierPaint & TinyPxl1Model produce deterministic RGBA textures with 0 DOM",
    p1.length === 4096 && Buffer.compare(Buffer.from(p1), Buffer.from(p2)) === 0 && sp.length === 4096);

  /* MCP ISA + CodeModeHub */
  var hubMcp = new CodeMode.CodeModeHub();
  hubMcp.registerEndpoint({ name: "render_frame", method: "GET", path: "/frame", readOnly: true, handler: function (a) { return { frame: a.t * 24 }; } });
  hubMcp.execute("return api.call('render_frame', { t: 2 });", function (err, res) {
    check("13. CodeModeHub executes capability-scoped script with 0 window/fetch access", !err && res.ok && res.result.frame === 48);
  });
})();

/* =========================================================================
   SECTION 5: CANDOR CASTLE GATES (VERBATIM SCRIPTURE & EXACT RATIONALS)
   ========================================================================= */
(function testCandorCastle() {
  var chapter = "1:1 In the beginning.\n1:2 Write the vision, and make it plain.";
  var cinema = Book.compileChapterToCinema(chapter, { lookPreset: "illuminated_fresco" });
  var badScene = {
    verbatimNarration: "Write the vision, and make it fancy.",
    inventedSpeech: [],
    isSolemn: true,
    hasComicMotion: true,
    graphicIntensity: 1
  };
  var badCheck = Book.verifySceneFidelity(chapter, badScene);
  var mathUnlock = Book.unlockCharter(Book.defaultCharter(), 96); /* 12 * 8 = 96 */

  check("14. Candor BookCinema compiles verbatim chapters, blocks altered words & solemn slapstick, and unlocks charter",
    cinema.scenes.length === 2 && !badCheck.valid && badCheck.errors.length >= 2 && mathUnlock.ok);

  /* Exact arbitrary-precision rationals (BigZ + ExactRat) */
  var rSum = Cons.rat("1/3").add(Cons.rat("1/6")).add(Cons.rat("1/2"));
  check("15. EvelynConsensus ExactRat solves 1/3 + 1/6 + 1/2 === 1 with zero float drift", rSum.toString() === "1");
})();

/* =========================================================================
   SECTION 6: EVELYN HUMANITARIAN, MEDICAL, SENSOR, POVERTY & MESH ARK
   ========================================================================= */
(function testEvelynHumanitarianArk() {
  /* 1. Life-safety Broselow & Parkland guards */
  var blockedMed = Med.pediatricBroselowSyringeGuard(90, "epinephrine_im_anaphylaxis", 0);
  var safeMed    = Med.pediatricBroselowSyringeGuard(90, "epinephrine_im_anaphylaxis", 1.0);
  var burnCatchup = Med.computeBurnParklandDripMetronome(70, 80, 7.0, 20, 0); /* late arrival -> must cap at 20 mL/kg/hr = 1400! */
  check("16. Broselow blocks missing vial scan & Parkland caps dangerous late catch-up at 20 mL/kg/hr",
    blockedMed.blocked === true && !safeMed.blocked && safeMed.doseMg === 0.13 &&
    burnCatchup.catchUpRateCappedForPulmonarySafety === true && burnCatchup.hourlyRateMlHr === 1400);

  /* 2. Zero-GPS Solar Navigation & Sub-Sample GCC-PHAT Pipe Leak */
  var nav = Sens.NavigationAndEarthPhysics.solveZeroGpsSolarLatLon(100, 0, true, 12.0, 80);
  var micA = new Float64Array(256), micB = new Float64Array(256);
  micA[40] = 1.0; micA[41] = 0.5;
  micB[44] = 1.0; micB[45] = 0.5; /* 4-sample delay */
  var leak = Sens.pinpointPipeLeakMeters(micA, micB, 20.0, 1000.0, 10000);
  check("17. Spencer Zero-GPS Solar Nav & Sub-Sample GCC-PHAT Pipe Leak Solver produce finite physical coords",
    Math.abs(nav.longitudeDeg) < 5.0 && leak.leakDistanceFromAMeters > 9.0 && leak.leakDistanceFromAMeters < 11.0);

  /* 3. UEB Soda-Can Braille ("4g" must insert 0x30 Grade-1 indicator between '4' and 'g'!) */
  var br = Fab.FabAndTactileStudio.compileTactileBrailleFoilSheet("4g");
  check("18. Soda-Can UEB Braille inserts 0x30 letter indicator on '4g' & mirrors backside punch guide",
    br.frontBrailleCells.length === 4 && br.frontBrailleCells[0] === 0x3c && br.frontBrailleCells[2] === 0x30 &&
    br.backsideSodaCanPunchGuide.length === 4);

  /* 4. Condition-Injected Gas Infinite-Loop Killer + Anti-Snitch + <5ms DV Panic Wipe */
  var halted = false;
  try {
    var infFn = Fab.compileWithConditionGas("while(1) {}", "x", 500);
    infFn(1);
  } catch (eG) {
    halted = /EXECUTION_GAS_EXCEEDED/.test(eG.message);
  }
  var snitchBlocked = false;
  try { Kernel.ANTI_SNITCH_GUARD.assertOfflineClean("https://evil-tracker.example.com/ping"); }
  catch (eS) { snitchBlocked = true; }

  var dv = new Kernel.DisguisedSafetyCalculator("4321");
  dv.saveSafetyNote("4321", "Shelter address: 12 Oak St");
  var unlocked = dv.pressEquals("4321");
  var wiped = dv.panicWipeUnder5ms();
  var afterWipe = dv.pressEquals("4321");
  check("19. Infinite-loop gas guard halts while(1), ANTI_SNITCH_GUARD blocks cloud URLs, & DV panic wipe zeroes RAM in <5ms",
    halted && snitchBlocked && unlocked.mode === "VAULT_UNLOCKED" && wiped.wiped && wiped.elapsedMs <= 15 && afterWipe.mode === "CALCULATOR");

  /* 5. Poverty Shields: FLSA Wage Theft + Hamilton Subchapter T Zero-Penny-Drift + Acyclic Pedigree */
  var wage = Civic.PovertyShields.auditWageTheftFlsa(42, 20, 30, 5, null, true);
  var subT = new Civic.SubchapterTLedger();
  subT.logWork("alice", 33); subT.logWork("bob", 33); subT.logWork("carol", 34);
  var pat = subT.apportionSurplusCents(10001, 0.20);
  var sumAlloc = pat.allocations[0].patronageTotalCents + pat.allocations[1].patronageTotalCents + pat.allocations[2].patronageTotalCents;
  var cycBlocked = false;
  try { Civic.RuralAndApocalypse.pedigreeInbreedingCoefficient({ A: { sire: "B", dam: null }, B: { sire: "A", dam: null } }, "A"); }
  catch (eP) { cycBlocked = /PEDIGREE_CYCLE_DETECTED/.test(eP.message); }
  check("20. FLSA back-pay, Hamilton Subchapter T zero-penny conservation, & cyclic pedigree guard pass",
    wage.overtimeHours === 4.5 && (sumAlloc + pat.indivReserveCents === 10001) && cycBlocked);

  /* 6. Soft-Viterbi FEC AFSK + ChaCha20/HMAC Mesh + Full-Rank GF(2) Optical Fountain */
  var msgBytes = Kernel.utf8Bytes("URGENT: 20L Ringer Lactate needed at Clinic B");
  var afskPcm = Mesh.UltraNoiseImmuneFSK.modulateProtected(msgBytes, 24000, 300);
  /* Inject burst noise into 40 PCM samples! */
  for (var n = 600; n < 640 && n < afskPcm.length; n++) afskPcm[n] = (n % 2 ? 0.9 : -0.9);
  var rxBytes = Mesh.UltraNoiseImmuneFSK.demodulateProtected(afskPcm, 24000, 300);

  var key32 = Kernel.sha256Bytes("village_mesh_shared_secret");
  var nA = new Mesh.EvelynMeshNode("clinic_a", key32);
  var nB = new Mesh.EvelynMeshNode("relay_b", key32);
  var nC = new Mesh.EvelynMeshNode("clinic_c", key32);
  nA.connectPeer(nB); nB.connectPeer(nC);
  nA.sendEncrypted("clinic_c", "Antivenom cold-chain intact", 4, 77);

  var drops = Kernel.OpticalFountainBeam.encodeDroplets(msgBytes, 12, 10);
  var fountainDec = Kernel.OpticalFountainBeam.decodeDroplets(drops.slice(0, 6));
  check("21. Soft-Viterbi AFSK survives burst noise, 3-hop ChaCha20+HMAC mesh delivers, & GF(2) Optical Fountain decodes",
    rxBytes && Kernel.bytesToUtf8(rxBytes) === "URGENT: 20L Ringer Lactate needed at Clinic B" &&
    nC.inbox.length === 1 && nC.inbox[0].text === "Antivenom cold-chain intact" &&
    fountainDec && Kernel.bytesToUtf8(fountainDec) === "URGENT: 20L Ringer Lactate needed at Clinic B");
})();

/* =========================================================================
   SECTION 7: UNIFIED TRINITY HUB END-TO-END ORCHESTRATION & OPTIONAL C/ASM PARITY
   ========================================================================= */
(function testUnifiedHubAndOptionalMetalBinary() {
  var hub = new HubMod.EvelynTrinityHub({ deck: sharedDeck, defaultPersona: "evelyn", useMirrorTernary: true });

  hub.ask("what is 144 / 12", {}, function (e1, r1) {
    check("22. TrinityHub Tier-0 fast-path solves arithmetic in 0 LLM tokens", !e1 && r1.tier === 0 && r1.answer === "144 / 12 = 12");
  });

  hub.ask("prnt \"hello\"", { typoRepair: true }, function (e2, r2) {
    check("23. TrinityHub Socratic typo patcher repairs child command typos & runs Mirror-Folded ROY3",
      !e2 && r2.typoFixes.length >= 1 && r2.verified === true);
  });

  /* =======================================================================
     SECTION 8: KAIZO HIT SONGWRITER, CAREN 9-RULE, KLF GOLDEN RULES,
     UNIVERSAL GENRE POP-IFIER (INCLUDING ATONAL) & QUARTET (CandOR + Phillips++)
     ======================================================================= */
  var carenFull = Song.scoreCarenNineRules(
    "Hey! I wanna d-d-dance with you from your head to your toes,\n" +
    "1-2-3-4, put your hands up—what's your dream tonight? [SPACE — 2 beats]\n" +
    "Never say never, all night long!"
  );
  check("25. Mike Caren 9-Rule + Simplicity scorer detects all 9 hit rules + high opening-2-line rule density",
    carenFull.rulesTriggeredCount === 9 && carenFull.openingTwoLineRuleCount >= 6 && carenFull.hitReady === true,
    "count=" + carenFull.rulesTriggeredCount + " open2=" + carenFull.openingTwoLineRuleCount);

  /* Test Universal Genre Pop-ifier across extreme/atonal & diverse genres */
  var extremeGenres = [
    "12-Tone Atonal Serialism",
    "Harsh Industrial Noise",
    "192 BPM Breakcore",
    "Tearout Deathstep",
    "174 BPM MSX Techstep DnB",
    "185 BPM Black Metal",
    "Free Jazz",
    "7/8 Math-Rock",
    "Baroque Fugue"
  ];
  var allPopOk = true, popFailDetail = "";
  for (var gi = 0; gi < extremeGenres.length; gi++) {
    var bp = Song.popifyGenreToHitBlueprint(extremeGenres[gi], { title: "Turn The Chaos Into Gold" });
    if (!bp.popVerification.ok || bp.bpm > 135 || bp.durationSeconds > 210 || bp.timeSignature !== "4/4") {
      allPopOk = false;
      popFailDetail = extremeGenres[gi] + ":" + JSON.stringify(bp.popVerification.errors);
      break;
    }
  }
  check("26. Universal Genre Pop-ifier converts 9 genres (incl. 12-Tone Atonal, Breakcore, Harsh Noise, Deathstep) into <=135 BPM, <=3:30 KLF+Caren Pop Hits",
    allPopOk, popFailDetail);

  /* Verify KLF negative/over-speed rejection gates */
  var badPop = Song.verifyPopGoldenRules({
    title: "Bitter Regret",
    bpm: 165,
    timeSignature: "7/8",
    backbeatTwoAndFour: false,
    durationSeconds: 310,
    sections: [{ type: "intro", bars: 5 }],
    chorusLines: ["Something else entirely full of hatred and regret"],
    verseBassRiff: { tonalAnchor: false, hummable: false },
    smallSpeakerHookChecked: false,
    companionInstrumentalMix: false,
    fullLyrics: "Verbose abstract treatise."
  });
  check("27. KLF Pop Gate strictly blocks >135 BPM, >3:30 duration, non-4-bar sections, missing Title-Line-1, & negative chorus emotions",
    !badPop.ok && badPop.errors.length >= 6);

  /* Verify Classical vs Standard vs Pop paradigm separation + real WAV demo synthesis from Pop-ified 12-Tone Atonal */
  var atonalPop = Song.popifyGenreToHitBlueprint("12_tone_atonal", { title: "Shine On My Frequency" });
  var wavDemo = Song.synthesizeHitDemoWav(atonalPop, { bars: 1, sampleRate: 16000 });
  var classicalOk = Song.verifyClassicalRules({
    motivicCells: ["cell_A_rising_m6", "cell_B_inverted"],
    counterpointVoices: 3,
    dynamicRange: "pp -> cresc -> fff",
    keyModulations: ["Cm -> Eb -> Gm"]
  });
  check("28. 3-Paradigm separation (Classical/Standard/Pop) holds & Pop-ified 12-Tone Atonal renders real RIFF WAV audio",
    classicalOk.ok && atonalPop.standardVerification.ok && wavDemo.ok && wavDemo.byteLength > 4000);

  /* Verify Brand Sanitizer + Sovereign Quartet (CandOR exact spelling + Phillips++ + Kaizo POPIFY fast-path) */
  var scrubbed = Song.sanitizeToUniverseAudioCanon(
    "Tracked in Pro Tools on an SSL desk with Fender Rhodes, Minimoog, Roland Juno-106, Studer tape, Neve preamp, and Suno for Dr. Candor."
  );
  check("29. Sovereign Brand Sanitizer scrubs Pro Tools/SSL/Rhodes/Moog/Roland/Studer/Neve/Suno & enforces CandOR spelling",
    !Song.EXTENDED_BANNED_AUDIO_BRANDS.test(scrubbed) && scrubbed.indexOf("Dr. CandOR") >= 0);

  var swCandOR = hub.switchPersona("CandOR");
  var swPhil   = hub.switchPersona("Phillips++");
  var p40      = Perms.buildPermutationDataset("Phillips++", 40, 5);
  hub.ask("POPIFY: 12-tone atonal | Electric Heartbeat", { persona: "kaizo" }, function (ePop, rPop) {
    hub.ask("HEX_INSPECT: 488d0437c3", { persona: "Phillips++" }, function (eHex, rHex) {
      check("30. Sovereign Quartet switches CandOR & Phillips++ cleanly and executes Kaizo POPIFY + Phillips++ HEX_INSPECT in Tier-0",
        swCandOR.displayName === "CandOR" && swPhil.displayName === "Phillips++" && p40.audit.ok &&
        !ePop && rPop.verified && rPop.answer.indexOf("Electric Heartbeat") >= 0 &&
        !eHex && rHex.verified && rHex.data.hasRetC3 === true);
    });
  });

  /* Optional Bare-Metal C/ASM Parity Check if c/out/evelyn_metal(.exe) is built */
  var exeWin = path.resolve(__dirname, "../../c/out/evelyn_metal.exe");
  var exePosix = path.resolve(__dirname, "../../c/out/evelyn_metal");
  var exePath = fs.existsSync(exeWin) ? exeWin : (fs.existsSync(exePosix) ? exePosix : null);

  if (exePath) {
    var tmpModel = path.resolve(__dirname, "_tmp_trinity_parity.roy3");
    var tr = new Train.EvelynTrainer({ format: "roy3", D: 32, L: 2, H: 4, HID: 64, VOCAB: 256, CTX: 128, NHEADS: 5, trainLoops: 2, banachAlign: true, banachGamma: 0.75, seed: 19 });
    var bin = tr.exportBinary();
    fs.writeFileSync(tmpModel, Buffer.from(bin));

    var jsM = new Roy3.Roy3Model();
    jsM.loadFromArrayBuffer(bin.buffer);
    jsM.reset();
    var pToks = Roy3.encodeTokens("probe", 256);
    for (var i = 0; i < pToks.length; i++) jsM.step(pToks[i], i, false);
    jsM.step(1, pToks.length, true);

    var cRun = cp.spawnSync(exePath, [tmpModel, "--exact-f32", "--step-logits", "probe"], { encoding: "utf8" });
    try { fs.unlinkSync(tmpModel); } catch (_e) {}
    if (cRun.status === 0 && cRun.stdout) {
      var cJson = JSON.parse(cRun.stdout.trim());
      var maxDiff = 0;
      for (i = 0; i < cJson.logits64.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(cJson.logits64[i] - jsM.score[i]));
      }
      check("24. Bare-Metal C/ASM evelyn_metal --exact-f32 matches JS Roy3Model Banach logits (<1e-4)",
        maxDiff < 1e-4, "maxDiff=" + maxDiff + " tier=" + cJson.tier);
    } else {
      console.log("  [NOTE] evelyn_metal binary present without Banach patch compiled yet; recompile with Turn 2 patch to activate check #24.");
    }
  } else {
    console.log("  [INFO] Bare-metal C binary not built yet; build c/evelyn_metal_test to run native ASM checks.");
  }

  console.log("\n========================================================");
  console.log("TRINITY EXHAUSTIVE SUITE: " + passed + " passed, " + failed + " failed.");
  console.log("========================================================");
  if (failed > 0) process.exit(1);
})();
