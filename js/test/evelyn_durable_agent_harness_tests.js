/* js/test/evelyn_durable_agent_harness_tests.js */
"use strict";

var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");
var H = require("../evelyn_durable_agent_harness.js");

var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evelyn-durable-"));
var tClock = 1000;
function clock() { return tClock; }

/* 1. PersonalWikiMemory: Anti-Context-Rot + Pinned Invariants never evicted */
var wikiPath = path.join(tmpDir, "wiki.json");
var wiki = new H.PersonalWikiMemory({ storePath: wikiPath, clock: clock });
wiki.pin("sovereign_format", "Exclusively ROY3 (.roy3 + .tlora), never legacy .tny3");
wiki.pin("candor_spelling", "Always spell CandOR and Dr. CandOR with capital C and OR");
wiki.upsertPage("kaizo_raymarch", {
  title: "Kaizo Photoreal Raymarching",
  kind: "skill",
  sections: { sdf: "Lipschitz-safe SDF with softShadow and AgX tonemap", fog: "aerial perspective matched to sky" },
  links: ["vesper_beat"],
  reason: "shader-skills ingestion"
});
wiki.upsertPage("vesper_beat", {
  title: "Vesper Beat v2 Monitor",
  kind: "telemetry",
  sections: { metric: "strict >50ms unrounded rAF and 25ms loop lateness" },
  reason: "responsiveness tracking"
});
/* Flood recent turns so context is tight — pinned invariants MUST survive */
var noisyTurns = [];
for (var i = 0; i < 40; i++) noisyTurns.push("turn " + i + ": long-tail chatter about unrelated stuff " + "x".repeat(80));
var packed = wiki.packContext({
  query: "raymarching AgX tonemap",
  activeContract: "Deliver verified GLSL raymarcher",
  recentTurns: noisyTurns,
  budgetChars: 900
});
assert(packed.text.indexOf("Exclusively ROY3") !== -1, "Pinned invariant 1 survived compression");
assert(packed.text.indexOf("Always spell CandOR") !== -1, "Pinned invariant 2 survived compression");
assert(packed.text.indexOf("Kaizo Photoreal Raymarching") !== -1, "Relevant wiki page retrieved");
assert(packed.droppedRecentCount > 0, "Old noisy turns dropped instead of pinned invariants");

/* Reload from disk to verify persistence across restarts */
var wiki2 = new H.PersonalWikiMemory({ storePath: wikiPath, clock: clock });
assert.strictEqual(wiki2.pinned["candor_spelling"].value, "Always spell CandOR and Dr. CandOR with capital C and OR");

/* 2. DreamingRuleEngine: 2x implicit -> rule, 1x direct -> rule, quiet hours */
var dream = new H.DreamingRuleEngine({ quietStartHour: 22, quietEndHour: 8 });
assert.strictEqual(dream.recordFeedback("deliveries", "stay_silent", false).promoted, false);
assert.strictEqual(dream.recordFeedback("deliveries", "stay_silent", false).promoted, true);
assert.strictEqual(dream.decide("deliveries", 14), "stay_silent");
assert.strictEqual(dream.recordFeedback("client_replies", "tell_now", true).promoted, true);
assert.strictEqual(dream.decide("client_replies", 14), "tell_now");
assert.strictEqual(dream.decide("client_replies", 23), "record_quiet_hours");

/* 3. DurableTaskScheduler: survives crash/upgrade + idempotency + postCondition */
var walPath = path.join(tmpDir, "sched.wal.jsonl");
var sched1 = new H.DurableTaskScheduler({ walPath: walPath, clock: clock, leaseTtlMs: 5000 });
var s1 = sched1.schedule({ name: "mirror_models", idempotencyKey: "mirror-v1", payload: { target: "vol" } });
var sDup = sched1.schedule({ name: "mirror_models", idempotencyKey: "mirror-v1", payload: { target: "vol" } });
assert.strictEqual(sDup.deduplicated, true, "Idempotency key prevents duplicate schedule");
/* Simulate crash mid-task by manually failing postCondition once, then upgrading/restarting */
var failRun = sched1.executeTask(s1.task.id, function () { return { copied: false }; }, function (r) { return r.copied === true; });
assert.strictEqual(failRun.ok, false, "Task not marked VERIFIED when postCondition fails");

/* Restart fresh scheduler instance from WAL */
tClock += 10000;
var sched2 = new H.DurableTaskScheduler({ walPath: walPath, clock: clock, leaseTtlMs: 5000 });
sched2.recoverOnBoot();
assert.strictEqual(sched2.listDue().length, 1, "Unverified task survives restart and is due");
var okRun = sched2.executeTask(s1.task.id, function () { return { copied: true }; }, function (r) { return r.copied === true; });
assert.strictEqual(okRun.ok, true);
assert.strictEqual(okRun.task.status, "VERIFIED");

/* 4. Anti-Reward-Hacking ProofOfWorkGate */
var pow = new H.ProofOfWorkGate();
var badClaim = pow.verifyClaim({ requiredFiles: [path.join(tmpDir, "does_not_exist.glb")] });
assert.strictEqual(badClaim.verdict, "REJECTED_UNPROVEN_CLAIM");
var realArtifact = path.join(tmpDir, "proof.glsl");
fs.writeFileSync(realArtifact, "void mainImage(out vec4 O, vec2 U){O=vec4(1.);}\n", "utf8");
var goodClaim = pow.verifyClaim({
  requiredFiles: [realArtifact],
  checks: [{ name: "has_mainImage", fn: function () { return fs.readFileSync(realArtifact, "utf8").indexOf("mainImage") !== -1; } }]
});
assert.strictEqual(goodClaim.verdict, "VERIFIED_PROOF_OF_WORK");
assert.strictEqual(goodClaim.verifiedArtifacts.length, 1);

/* 5. IntegrationCircuitBreaker: catches contract mismatch & trips open */
var cb = new H.IntegrationCircuitBreaker({ name: "image_gen_api", failureThreshold: 2, cooldownMs: 5000, maxRetries: 0, clock: clock });
var r1 = cb.call(function () { return { width: 512, height: 512 }; }, function (o) { return o.width === 1024; });
assert.strictEqual(r1.ok, false);
var r2 = cb.call(function () { return { width: 512, height: 512 }; }, function (o) { return o.width === 1024; });
assert.strictEqual(r2.circuitOpen, true, "Circuit trips OPEN after threshold contract mismatches");
tClock += 6000;
var r3 = cb.call(function () { return { width: 1024, height: 1024 }; }, function (o) { return o.width === 1024; });
assert.strictEqual(r3.ok, true, "Circuit recovers after cooldown when contract passes");

/* 6. AtomicUpgradeManager & ModelAutopilot */
var upg = new H.AtomicUpgradeManager({ initialVersion: "2.0.0" });
var rolled = upg.applyUpgrade("2.1.0-broken", {
  doctor: function () { return true; },
  realQuestionCanary: function () { return false; }
});
assert.strictEqual(rolled.outcome, "ROLLED_BACK");
assert.strictEqual(upg.activeVersion, "2.0.0");
var committed = upg.applyUpgrade("2.1.0", {
  doctor: function () { return true; },
  realQuestionCanary: function () { return true; },
  schedulerContinuity: function () { return true; }
});
assert.strictEqual(committed.outcome, "COMMITTED");
assert.strictEqual(upg.activeVersion, "2.1.0");

var pick = H.selectModelAutopilot({ vramGB: 12, ramGB: 64, minCtx: 8192 }, [
  { name: "kaizo_245m", vramGB: 1.5, ramGB: 2, maxCtx: 8192, qualityScore: 88, tokPerSec: 120 },
  { name: "kaizo_60m", vramGB: 0.5, ramGB: 1, maxCtx: 8192, qualityScore: 76, tokPerSec: 260 }
]);
assert.strictEqual(pick.name, "kaizo_245m");

/* 7. VesperBeatMonitor */
var beat = new H.VesperBeatMonitor({ startMs: 0, tickMs: 25 });
beat.onFrame(16.6);
beat.onFrame(66.6); /* exact 50.0ms -> NOT over 50 */
assert.strictEqual(beat.report().totals.visible.rafIntervalOver[0], 0, "Strict >50.0ms threshold");
beat.onFrame(130.0); /* 63.4ms -> over 50 */
assert.strictEqual(beat.report().totals.visible.rafIntervalOver[0], 1);
beat.onTick(100.0); /* lateness 75ms -> over 50 */
assert.strictEqual(beat.report().totals.visible.loopLatenessOver[0], 1);
assert.strictEqual(beat.report().complete, true);

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log("ALL EVELYN DURABLE AGENT HARNESS TESTS PASSED (7/7 subsystems verified)");
