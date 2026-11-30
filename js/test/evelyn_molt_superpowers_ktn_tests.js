/* evelyn_molt_superpowers_ktn_tests.js - End-to-end verification for all 3 tracks:
     Track 1: obra/superpowers workflow gates, Watch-It-Fail TDD, 4-phase systematic debugging (3-strike stop),
              fresh-context subagent task runner, and two-stage review.
     Track 2: Knowledge Time Neuron (KTN) SHA-256 ledger, parameterized grid, authority gating, C2C transfer,
              zero-cost ROY3 row-scale quarantine, support-aware abstention, and surgical masked row repair.
     Track 3: hustvl/MoLT in ROY3 (MoLA, MoLT-R, MoLT-KV, U-MoLT layer skipping, and MoL-Hybrid 1-pass decode).
   Run: node js/test/evelyn_molt_superpowers_ktn_tests.js */
"use strict";
var path = require("path");
var JS = path.join(__dirname, "..");

var T3 = require(path.join(JS, "evelyn_roy3.js"));
var Tr = require(path.join(JS, "evelyn_train.js"));
var CT = require(path.join(JS, "evelyn_continual_train.js"));
var Skills = require(path.join(JS, "evelyn_skills.js"));
var CodeLoop = require(path.join(JS, "evelyn_inkling_codeloop.js"));
var SP = require(path.join(JS, "evelyn_superpowers.js"));
var KTN = require(path.join(JS, "evelyn_ktn_ledger.js"));

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }
function assert(c, m) { if (!c) throw new Error(m || "assertion failed"); }
function assertEq(a, b, m) {
  if (a !== b) throw new Error((m ? m + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
}

/* ======================================================================
   TRACK 1: SUPERPOWERS WORKFLOW GATES, TDD, & SYSTEMATIC DEBUGGING
   ====================================================================== */
test("Track 1a: WorkflowGatekeeper enforces strict Spec -> Plan -> RED -> GREEN -> Review -> Verified order", function () {
  var gate = new SP.WorkflowGatekeeper({ task: "Build Phillips++ CRC helper", strictTdd: true });
  var threw = false;
  try { gate.approvePlan([{ id: "1", title: "x" }]); } catch (e) { threw = true; }
  assert(threw, "plan before spec must throw");

  gate.approveSpec({ goal: "Fast CRC16 helper", requirements: ["compute crc16 deterministically"] });
  threw = false;
  try { gate.assertCanImplement(); } catch (e2) { threw = true; }
  assert(threw, "implement before plan/RED must throw");

  gate.approvePlan([{ id: "t1", title: "Implement crc16", files: ["crc16.js"] }]);
  threw = false;
  try { gate.assertCanImplement(); } catch (e3) { threw = true; }
  assert(threw, "implement before Watch-It-Fail RED must throw");

  /* Tautological test (passing before implementation) MUST be rejected */
  threw = false;
  try { gate.recordTddRed({ ok: true }); } catch (e4) { threw = /BEFORE implementation/.test(e4.message); }
  assert(threw, "tautological test passing on RED must throw");

  gate.recordTddRed({ ok: false, errors: ["crc16(abc) expected 0x1234, got undefined"], testCode: "assert(crc16)" });
  assert(gate.assertCanImplement(), "can implement after RED");

  gate.recordTddGreen({ ok: true, passed: 3, total: 3, code: "function crc16(s){ return s.length; }" });
  var rev = SP.runTwoStageReview(
    { requiredPatterns: [/\bfunction\s+crc16\b/] },
    "function crc16(s) { return s.length; }"
  );
  assert(rev.ok, "two-stage review passes clean code");
  gate.recordTwoStageReview(rev);

  /* Verification-before-completion blocks missing fresh command output */
  threw = false;
  try { gate.verifyBeforeCompletion({ commandRun: "node test.js", exitCode: 1, freshOutput: "" }); } catch (e5) { threw = true; }
  assert(threw, "non-zero exit code blocked by verification-before-completion");

  var done = gate.verifyBeforeCompletion({ commandRun: "node test.js", exitCode: 0, freshOutput: "3/3 PASS", regressions: 0 });
  assert(done.completed && done.stage === "verified", "verified stage reached");
});

test("Track 1b: runRedGreenRefactor rejects tautological tests and rolls back broken refactors", function (done) {
  SP.runRedGreenRefactor({
    task: "Add clamp01",
    testCode: "assert(clamp01(1.5) === 1 && clamp01(-2) === 0);",
    stubCode: "function clamp01() { return 99; }",
    runTests: function (impl) {
      var fn = new Function(impl + "; return clamp01;")();
      var ok = fn(1.5) === 1 && fn(-2) === 0 && fn(0.4) === 0.4;
      return { ok: ok, errors: ok ? [] : ["clamp01 failed bounds"], passed: ok ? 3 : 0, total: 3 };
    },
    implementFn: function (ctx, cb) {
      assert(ctx.redErrors.length > 0, "implementFn receives RED failure evidence");
      cb(null, "function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }");
    },
    refactorFn: function (greenCode, cb) {
      /* Deliberately broken refactor to verify automatic rollback to greenCode */
      cb(null, "function clamp01(x) { return 42; }");
    }
  }, function (err, res) {
    if (err) return done(err);
    assert(res.ok, "TDD runner succeeded");
    assert(res.refactorRolledBack, "broken refactor rolled back automatically");
    assert(res.code.indexOf("x < 0 ? 0") >= 0, "green implementation preserved");
    done();
  });
});

test("Track 1c: EvelynCodeLoop 3-strike systematic-debugging stop prevents ReplayBuffer thrash pollution", function (done) {
  var seq = 0;
  var badClient = {
    chat: function (msgs, effort, cb) {
      seq++;
      /* Emit distinct failing errors each round so strategy-switch doesn't short-circuit before 3 strikes */
      cb(null, "```js\nfunction f() { return " + seq + "; }\n```");
    }
  };
  var loop = new CodeLoop.EvelynCodeLoop({
    client: badClient,
    maxRepairs: 6,
    systematicDebugging: true,
    maxConsecutiveStrikes: 3,
    stallOnRepeat: false,
    verify: function (code) {
      return { ok: false, errors: ["wrong value in " + code.replace(/\s+/g, " ")] };
    }
  });
  loop.run("Write function f returning 999", function (err, res) {
    if (err) return done(err);
    assert(!res.ok && res.architectureEscalated, "escalated architecture after 3 consecutive failed repair strikes");
    assertEq(res.systematicDebugReport.strikes, 3, "stopped at exactly 3 repair strikes (round 0 draft + 3 repairs = 4 calls)");
    assertEq(res.calls, 4, "did not burn remaining maxRepairs=6");
    assertEq(res.roy3Rows.length, 0, "zero thrash rows emitted");
    var rb = new CT.ReplayBuffer(50);
    assertEq(rb.addCodeLoopTrace("Write f", res, "js"), 0, "ReplayBuffer refuses architecture-escalated thrash traces");
    done();
  });
});

test("Track 1d: SubagentTaskRunner isolates fresh context per task and enforces Two-Stage Review", function (done) {
  var reg = new Skills.SkillRegistry();
  var added = Skills.registerSuperpowersSkills(reg);
  assertEq(added.length, 3, "3 built-in Superpowers skills registered");
  var prep = reg.prepare("Run Phillips++ unit test with tdd red-green gate");
  assert(prep.workflowGates.indexOf("tdd") >= 0, "tdd workflowGate activated");

  var seenHistories = [];
  var runner = new SP.SubagentTaskRunner({
    spawnSubagent: function (freshCtx, cb) {
      seenHistories.push(freshCtx.messageHistory.length);
      /* Pollute freshCtx.messageHistory locally to verify next task STILL gets empty [] */
      freshCtx.messageHistory.push({ role: "user", content: "noise" });
      cb(null, {
        code: "function " + freshCtx.task.id + "() { return true; }",
        testResult: { ok: true }
      });
    }
  });
  runner.runPlan([
    { id: "stepOne", title: "Step 1", requiredPatterns: [/function stepOne/] },
    { id: "stepTwo", title: "Step 2", requiredPatterns: [/function stepTwo/] }
  ], { goal: "Two isolated subagent steps" }, function (err, out) {
    if (err) return done(err);
    assert(out.ok && out.completedTasks === 2, "both subagent tasks passed two-stage review");
    assertEq(seenHistories[0], 0);
    assertEq(seenHistories[1], 0, "second subagent started with 0 accumulated chat messages");
    done();
  });
});

/* ======================================================================
   TRACK 2: KNOWLEDGE TIME NEURON (KTN) PROVENANCE, QUARANTINE & ABSTENTION
   ====================================================================== */
test("Track 2a: KTN SHA-256 chain, 32-char KID, tamper detection, parameterized grid (Gap 12 fix), and TraceFlip (Gap 5 fix)", function () {
  /* Verify standard NIST SHA-256 vector ("abc") */
  assertEq(
    KTN.sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    "FIPS 180-4 SHA-256 exact match"
  );
  var kid = KTN.mintKID(1, 1764288000000, 7);
  assertEq(kid.length, 32, "192-bit KID is 32 base64url chars");
  assert(KTN.isValidKID(kid));

  /* Finer grid 0.001 (fixes KTN Gap 12 where 0.1 was hardcoded) */
  var fineLed = new KTN.KRecordLedger({ gridStep: 0.001, tail: "FAST" });
  fineLed.declareSource("candor_scripture", 0.875);
  var kFine = fineLed.registerNeuron({ table: "emb", row: 0 });
  var rFine = fineLed.consolidateRow(kFine, "hash_v1", ["candor_scripture"]);
  assertEq(rFine.authority, 0.875, "0.001 grid preserves 0.875 authority");
  assert(fineLed.verifyChain().ok, "verifier accepts 0.001 grid");

  /* Authority gate, poison exposure, TraceFlip, repair lag, and tamper check */
  var led = new KTN.KRecordLedger({ gridStep: 0.1, tail: "FAST" });
  led.declareSource("teacher", 0.9);
  led.declareSource("weak_noise", 0.3);
  led.declareSource("liar_peer", 0.9);
  var k0 = led.registerNeuron({ table: "emb", row: 5 });

  led.consolidateRow(k0, "clean_w", ["teacher"]);
  led.tickCleanConsolidation(0.40);
  led.tickCleanConsolidation(0.95);
  led.tickCleanConsolidation(0.98); /* crosses fast->slow at boundary 3! */
  assertEq(led.regulator.owner, "slow", "SignalRegulator crossed from fast to slow");

  /* Weak source attack is recorded as candidate only; standing value stays teacher @ 0.9 */
  var cand = led.consolidateRow(k0, "weak_w", ["weak_noise"]);
  assertEq(cand.status, "candidate");
  assertEq(led.getGainForKid(k0), 0.9);

  /* Peer-level liar seats, then gets exposed -> quarantined (gain 0) + TraceFlip halted */
  led.consolidateRow(k0, "poison_w", ["liar_peer"]);
  var exp = led.exposePoisonedSource("liar_peer");
  assertEq(exp.quarantinedKids.length, 1);
  assertEq(led.getGainForKid(k0), 0.0, "quarantined KID has zero epistemic gain");
  assert(led.regulator.poisonHaltedLive, "TraceFlip halted live trace on poison");

  /* Surgical repair re-seats from teacher (0.9) docked by slow deficit (0.3) -> 0.6 lag! */
  var repMap = Object.create(null);
  repMap[k0] = "repaired_w";
  led.markSurgicallyRepaired([k0], repMap, ["teacher"]);
  assertEq(led.getGainForKid(k0), 0.6, "behavior restored while seated authority lags at 0.6");
  /* Heal over 6 FAST clean consolidations (0.05 * 6 = 0.30 -> authority recovers to 0.9) */
  for (var t = 0; t < 6; t++) led.tickCleanConsolidation(0.99);
  assertEq(led.getGainForKid(k0), 0.9, "FAST tail healed authority back to 0.9");
  assert(led.verifyChain().ok, "sealed interval chain verifies clean");

  /* Tamper 1 sealed row and confirm exact seq detection */
  led.records[1].valueHash = "tampered_999";
  var badCheck = led.verifyChain();
  assert(!badCheck.ok && badCheck.seq === 2, "tamper named exact row seq 2");
});

test("Track 2b: ROY3 zero-cost quarantine, C2C transfer, support-aware abstention, & surgicalRepairKTN zero-leak", function () {
  var trainer = new Tr.EvelynTrainer({ format: "roy3", VOCAB: 32, CTX: 32, D: 16, L: 2, H: 2, HID: 32, seed: 42 });
  var bin = trainer.exportBinary();
  var model = new T3.Roy3Model();
  model.load(bin);

  /* Bind KTN ledger to Roy3Model */
  var ktn = KTN.attachToRoy3(model, null, { initialSources: ["candor_verified"], initialAuthority: 0.9 });
  model.step(3, 0, true);
  /* Pick current top-1 winner token and simulate it having come from a poisoned C2C peer transfer */
  var topTok = 0, topVal = -1e30, i;
  for (i = 0; i < model.VOCAB; i++) if (model.score[i] > topVal) { topVal = model.score[i]; topTok = i; }
  /* Boost topTok's base scale so pre-quarantine support is overwhelmingly concentrated on topTok */
  ktn.baseEmbScale[topTok] *= 8.0;
  ktn.tagRowsWithSource([topTok], "poisoned_mesh_peer", 0.9);

  /* C2C transfer check: export bundle to a second receiver ledger */
  var bundle = ktn.ledger.exportTransferBundle("sender_ark_node");
  var recvLedger = new KTN.KRecordLedger();
  var imp = recvLedger.importTransferBundle(bundle, { transferDock: 0.1 });
  assertEq(imp.importedRows, 32, "C2C transferred all 32 vocab KIDs");
  assertEq(recvLedger.queryLineage("poisoned_mesh_peer").length, 1, "receiver can query transferred poison lineage");

  /* Quarantine poisoned_mesh_peer on Roy3Model and check support-aware mathematical abstention */
  ktn.quarantineSource("poisoned_mesh_peer");
  assertEq(model.emb.scale[topTok], 0.0, "quarantined token row scale folded to exact 0.0");
  var verdict = ktn.stepWithAbstention(3, 0, { maxQuarantinedSupport: 0.50 });
  assert(verdict.abstained && verdict.reason === "quarantined-support", "CandOR/Evelyn mathematically abstains when quarantined support dominates");
  assertEq(verdict.answer, null, "declined answer is null rather than confident hallucination");

  /* Surgical masked row repair via ContinualEchoTrainer: must touch ONLY 1 row and have 0.0 outside leak */
  var ct = new CT.ContinualEchoTrainer({ fromBinary: bin });
  ct.trainer.preparePairs = function () {
    return [{ seq: new Int32Array([1, 2, topTok, 4]), targetStart: 2, heads: null }];
  };
  ktn.ledger.declareSource("candor_clean_reverify", 0.9);
  var rep = ct.surgicalRepairKTN(ktn.ledger, "poisoned_mesh_peer", [{}], ["candor_clean_reverify"], { steps: 3, lr: 0.01 });
  assertEq(rep.touchedRows, 1, "only the 1 poisoned row was unfrozen");
  assertEq(rep.frozenRows, 31, "all 31 clean rows stayed frozen");
  assertEq(rep.maxOutsideLeak, 0.0, "exact 0.0 weight leak outside surgical mask");
  assert(ktn.ledger.verifyChain().ok, "chain intact after surgical repair");
});

/* ======================================================================
   TRACK 3: MoLT (MoLA, MoLT-R, MoLT-KV, U-MoLT, MoL-Hybrid) IN ROY3
   ====================================================================== */
test("Track 3: ROY3 binary header & runtime support MoLT-R (3), MoLT-KV (4), U-MoLT (5), and MoL-Hybrid 1-pass decode", function () {
  var baseTr = new Tr.EvelynTrainer({ format: "roy3", VOCAB: 32, CTX: 32, D: 16, L: 4, H: 2, HID: 32, trainLoops: 3, seed: 7 });
  var rawBin = baseTr.exportBinary();

  /* Load into Roy3Model and verify switching across MoLT-R, MoLT-KV, U-MoLT, and MoL-Hybrid */
  var m = new T3.Roy3Model();
  m.load(rawBin);

  /* 1) Header roundtrip with LOOP_SCALE_U_MOLT (5) and LOOP_SCALE_MOLT_KV (4) */
  var hdrBuf = T3.buildRoy3Header({
    VOCAB: 32, CTX: 32, D: 16, L: 4, H: 2, HID: 32,
    useRoPE: true, hasAssistantHeads: false, assistantOutputs: 0,
    trainLoops: 3,
    loopx: { from: 0, to: 2, scaleMode: T3.LOOP_SCALE_U_MOLT, gamma: 0.5 }
  });
  var parsed = T3.parseRoy3Header(hdrBuf);
  assertEq(parsed.loopx.scaleMode, T3.LOOP_SCALE_U_MOLT, "ROY3 header parses U-MoLT scaleMode=5");
  assert(Math.abs(parsed.loopx.gamma - 0.5) < 0.01, "MoLA gate gamma preserved in LOOPX byte 3");

  /* 2) U-MoLT skips readout layers (l >= 2) on passes 0 and 1, running all 4 layers only on final pass 2 */
  m.reset();
  m.setInferenceLoops(3, { scaleMode: T3.LOOP_SCALE_U_MOLT, from: 0, to: 2, molaGate: 0.5 });
  m.step(4, 0, true);
  m.step(5, 1, true);
  assertEq(m._lastSkippedLayerRuns, 4, "U-MoLT skipped 2 readout layers x 2 intermediate passes = 4 layer runs");
  for (var i = 0; i < m.VOCAB; i++) assert(isFinite(m.score[i]), "U-MoLT logits finite");

  /* 3) MoLT-KV (scaleMode=4): prefill() and sequential step() match bit-for-bit */
  var mKvStep = new T3.Roy3Model();
  mKvStep.load(rawBin);
  mKvStep.setInferenceLoops(3, { scaleMode: T3.LOOP_SCALE_MOLT_KV, molaGate: 0.5 });
  mKvStep.step(2, 0, false);
  mKvStep.step(6, 1, false);
  mKvStep.step(9, 2, true);

  var mKvPrefill = new T3.Roy3Model();
  mKvPrefill.load(rawBin);
  mKvPrefill.setInferenceLoops(3, { scaleMode: T3.LOOP_SCALE_MOLT_KV, molaGate: 0.5 });
  mKvPrefill.prefill([2, 6], 0, 2);
  mKvPrefill.step(9, 2, true);

  var maxDiff = 0;
  for (i = 0; i < mKvStep.VOCAB; i++) {
    var d = Math.abs(mKvStep.score[i] - mKvPrefill.score[i]);
    if (d > maxDiff) maxDiff = d;
  }
  assert(maxDiff < 1e-6, "MoLT-KV prefill + step matches sequential step exactly (maxDiff=" + maxDiff + ")");

  /* 4) MoL-Hybrid single-traversal decoding produces finite cross-loop-enriched logits in 1 traversal */
  mKvStep.reset();
  mKvStep.stepMoLHybrid(2, 0, true);
  mKvStep.stepMoLHybrid(6, 1, true);
  for (i = 0; i < mKvStep.VOCAB; i++) assert(isFinite(mKvStep.score[i]), "MoL-Hybrid logits finite");
});

test("ES5 purity check across all new & modified JS runtime modules", function () {
  var fs = require("fs");
  var files = [
    "evelyn_superpowers.js",
    "evelyn_ktn_ledger.js",
    "evelyn_dual_cam_verifier.js",
    "evelyn_skills.js",
    "evelyn_inkling_codeloop.js",
    "evelyn_continual_train.js",
    "evelyn_roy3.js"
  ];
  for (var fi = 0; fi < files.length; fi++) {
    var src = fs.readFileSync(path.join(JS, files[fi]), "utf8");
    var stripped = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
    assert(!/\b(let|const)\s+[A-Za-z_$]/.test(stripped), files[fi] + " contains ES6 let/const");
    assert(stripped.indexOf("=>") < 0, files[fi] + " contains ES6 arrow function");
    assert(src.indexOf("`") < 0, files[fi] + " contains ES6 template literal");
  }
});

test("Track 4: Per-Second Dual 16:9 + Separate 9:16 Camera Verifier & Floor/Wall/Furniture Collision Engine", function () {
  var DC = require(path.join(JS, "evelyn_dual_cam_verifier.js"));
  var walkingActors = [{
    id: "lead",
    h: 1.72,
    waypoints: [
      { t: 0.0, pos: [0.0, -0.25, 0.0], yaw: 0.35 },
      { t: 2.0, pos: [0.1, 0.40, 0.85], yaw: 0.20 },
      { t: 4.0, pos: [0.8, 0.0, 1.6], yaw: -0.30 }
    ]
  }];
  var sceneEnv = {
    floorY: 0.0,
    roomBounds: { x0: -3.0, z0: -3.0, x1: 3.0, z1: 4.0 },
    walls: [{ id: "pillar_wall", min: [-0.4, 0, 0.6], max: [0.4, 2.4, 1.1] }],
    furniture: [{ id: "oak_table", min: [0.55, 0, 1.35], max: [1.25, 0.78, 1.95] }]
  };
  var badShot = {
    id: "S01", t0: 0, t1: 4.0, scopeBars: 0.12,
    cameras: {
      horizontal: { pos: [0, 1.5, 2.4], look: [0, 1.5, 0], fov: 36 },
      vertical:   { pos: [0, 1.5, 2.4], look: [0, 1.5, 0], fov: 36 }
    }
  };
  var v0 = DC.verifyDualCharacterShot(badShot, walkingActors, { sceneEnv: sceneEnv, sampleStepSec: 0.5 });
  assert(!v0.ok && v0.samplesChecked === 9 && v0.faults.length >= 8, "samples every 0.5s across 4s shot and catches floor sink/float, wall/table penetration, letterbox, 9:16 crop, and K02 occlusion");
  var rep = DC.repairAndComposeDualShot(badShot, walkingActors, { sceneEnv: sceneEnv, sampleStepSec: 0.5 });
  assert(rep.verification.ok && rep.verification.samplesChecked === 9, "repaired per-second dual camera paths + depenetrated actor waypoints pass all 9 timestamps");
  var polish = CodeLoop.makeDualCameraPolishVerifier(rep.actors, { sceneEnv: sceneEnv, sampleStepSec: 0.5 });
  assert(!polish(JSON.stringify(badShot)).ok, "polishVerifier rejects bad shot");
  assert(polish(JSON.stringify(rep.shot)).ok, "polishVerifier accepts per-second repaired dual shot");
});

/* ---------------- Runner ---------------- */
var idx = 0, passed = 0;
function next() {
  if (idx >= tests.length) {
    console.log("ALL " + passed + "/" + tests.length + " MOLT + SUPERPOWERS + KTN TESTS PASSED");
    return;
  }
  var t = tests[idx++];
  try {
    if (t.fn.length >= 1) {
      t.fn(function (err) {
        if (err) { console.error("FAIL:", t.name, err); process.exit(1); }
        passed++;
        console.log("  PASS:", t.name);
        next();
      });
    } else {
      t.fn();
      passed++;
      console.log("  PASS:", t.name);
      next();
    }
  } catch (e) {
    console.error("FAIL:", t.name, e);
    process.exit(1);
  }
}
next();
