/* js/test/test_magnitude_overmind.js - Magnitude server wiring, measured drafter,
   capability traces, prompt-then-finetune, atomic activation, admission order. */
"use strict";
var assert = require("assert");
var path = require("path");
var J = path.join(__dirname, "..");

var Drv = require(path.join(J, "evelyn_gguf_driver.js"));
var Llm = require(path.join(J, "evelyn_llm.js"));
var Spec = require(path.join(J, "evelyn_speculate.js"));
var Cap = require(path.join(J, "evelyn_capability_traces.js"));
var Imp = require(path.join(J, "evelyn_improve_loop.js"));
var Act = require(path.join(J, "evelyn_activation.js"));
var GW = require(path.join(J, "evelyn_ai_gateway.js"));
var Cascade = require(path.join(J, "evelyn_cascade.js"));

var passed = 0, failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    failed++;
    console.log("FAIL " + name + ": " + (e && e.message ? e.message : e));
  }
}

function checkAsync(name, fn) {
  return new Promise(function (resolve) {
    try {
      fn(function (err) {
        if (err) {
          failed++;
          console.log("FAIL " + name + ": " + (err && err.message ? err.message : err));
        } else {
          passed++;
          console.log("ok   " + name);
        }
        resolve();
      });
    } catch (e) {
      failed++;
      console.log("FAIL " + name + ": " + (e && e.message ? e.message : e));
      resolve();
    }
  });
}

/* ---- 1. Magnitude server wiring ---- */
check("Magnitude preset exists and forces driver + chatOnly", function () {
  assert.ok(Llm.PRESETS.magnitude);
  assert.strictEqual(Llm.PRESETS.magnitude.engine, "magnitude");
  assert.strictEqual(Llm.PRESETS.magnitude.chatOnly, true);
  assert.ok(/127\.0\.0\.1/.test(Llm.PRESETS.magnitude.url));
});

check("createMagnitudeDriver sets engine magnitude and chatOnly", function () {
  var d = Drv.createMagnitudeDriver({ model: "qwen3" });
  assert.strictEqual(d.engine, "magnitude");
  assert.strictEqual(d.chatOnly, true);
  assert.strictEqual(d.model, "qwen3");
  assert.ok(typeof d.checkBudget === "function");
});

check("checkContextBudget refuses when prompt + reserve exceeds soft cap", function () {
  var bad = Drv.checkContextBudget({
    contextTokens: 4096,
    softCapRatio: 0.9,
    reservedOutputTokens: 2048,
    promptTokens: 3000
  });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.reason, "context_length_exceeded");
  var good = Drv.checkContextBudget({
    contextTokens: 8192,
    reservedOutputTokens: 1024,
    promptTokens: 1000
  });
  assert.strictEqual(good.ok, true);
});

check("LLM create(preset:magnitude) exposes cascadeClient and driver", function () {
  var llm = Llm.create({ preset: "magnitude", useDriver: true });
  assert.strictEqual(llm.engine, "magnitude");
  assert.ok(llm.useDriver);
  assert.ok(typeof llm.cascadeClient === "function");
  assert.ok(typeof llm.driver === "function");
  var drv = llm.driver();
  assert.strictEqual(drv.engine, "magnitude");
});

check("streamWithDriver refuses over-budget before contacting the server", function () {
  var d = Drv.createMagnitudeDriver({ contextTokens: 1024, reservedOutputTokens: 512 });
  var saw = null;
  d.streamWithDriver({
    messages: [{ role: "user", content: new Array(4000).join("x") }],
    maxTokens: 64
  }, function (err) {
    saw = err;
  });
  assert.ok(saw);
  assert.ok(/context_length_exceeded/.test(String(saw.message)));
});

/* ---- 2. Measured drafter policy ---- */
check("MeasuredDrafterPolicy: prefill stays undrafted", function () {
  var pol = new Spec.MeasuredDrafterPolicy({
    bridge: new Spec.SpeculativeBridge({
      lookup: new Spec.PromptLookupProposer({ corpus: "hello world hello world again" }),
      adaptive: false,
      initialK: 4
    }),
    minRounds: 0
  });
  var r = pol.draft("hello world ", "prefill");
  assert.strictEqual(r.text, "");
  assert.strictEqual(r.reason, "prefill_undrafted");
  assert.ok(pol.stats.prefillSkipped >= 1);
});

check("MeasuredDrafterPolicy: unmeasured model path is off; lookup still allowed", function () {
  var lookup = new Spec.PromptLookupProposer({ corpus: "alpha beta gamma alpha beta gamma" });
  var pol = new Spec.MeasuredDrafterPolicy({
    bridge: new Spec.SpeculativeBridge({ lookup: lookup, adaptive: false, initialK: 8 }),
    minRounds: 100
  });
  var hit = pol.draft("alpha beta ", "decode");
  assert.ok(hit.text.indexOf("gamma") === 0 || hit.source === "lookup");
  var missLookup = new Spec.PromptLookupProposer({ corpus: "" });
  var pol2 = new Spec.MeasuredDrafterPolicy({
    bridge: new Spec.SpeculativeBridge({ lookup: missLookup, adaptive: false }),
    minRounds: 100
  });
  var off = pol2.draft("no match here", "decode");
  assert.strictEqual(off.text, "");
  assert.strictEqual(off.reason, "unmeasured_off");
});

check("MeasuredDrafterPolicy: width follows measured acceptance vs cost", function () {
  var bridge = new Spec.SpeculativeBridge({
    lookup: new Spec.PromptLookupProposer({ corpus: "" }),
    adaptive: false,
    maxK: 6,
    initialK: 4
  });
  var pol = new Spec.MeasuredDrafterPolicy({
    bridge: bridge,
    minRounds: 4,
    minAcceptance: 0.5,
    draftCost: 0.2,
    verifyRowCost: 0.5
  });
  var i;
  for (i = 0; i < 6; i++) {
    bridge.stats.rounds++;
    bridge.stats.drafted += 4;
    bridge.stats.accepted += 4;
    bridge.recordVerification("abcd", "abcd", 0.3);
  }
  assert.ok(pol.enabled());
  assert.ok(pol.chooseWidth() >= 1);
  /* Low acceptance turns it off */
  bridge.stats.accepted = 0;
  assert.strictEqual(pol.enabled(), false);
});

/* ---- 3. Capability traces + sealed splits ---- */
check("CapabilityGraph seeds cascade roles", function () {
  var g = new Cap.CapabilityGraph();
  assert.ok(g.get("arithmetic"));
  assert.ok(g.get("expander"));
  assert.ok(g.get("router"));
  assert.ok(g.get("llm"));
  assert.ok(g.list().length >= 5);
});

check("TraceStore deliver + score; unknown stays null", function () {
  var ts = new Cap.TraceStore();
  var span = ts.begin({ capabilityId: "llm", intent: "2+2", tier: 2 });
  ts.deliver(span, "4");
  assert.strictEqual(span.status, "delivered");
  assert.strictEqual(span.score, null);
  var unk = ts.score(span, null);
  assert.strictEqual(unk.score, null);
  var sc = ts.score(span, "4");
  assert.strictEqual(sc.score, 1);
});

check("partitionTraces seals train/dev/calibration/final; recipe only on train+dev", function () {
  var ts = new Cap.TraceStore();
  var i, s;
  for (i = 0; i < 40; i++) {
    s = ts.begin({ capabilityId: "llm", intent: "q" + i });
    ts.deliver(s, "a" + i);
    ts.score(s, "a" + i);
  }
  var part = Cap.partitionTraces(ts.spans, { seed: 7 });
  assert.ok(part.train.length > 0);
  assert.ok(part.development.length > 0);
  assert.ok(part.calibration.length > 0);
  assert.ok(part.final.length > 0);
  assert.strictEqual(part.recipeAllowed("train"), true);
  assert.strictEqual(part.recipeAllowed("development"), true);
  assert.strictEqual(part.recipeAllowed("final"), false);
  assert.strictEqual(part.recipeAllowed("calibration"), false);
});

check("prepareTrainingRows refuses over-context and zero supervision", function () {
  var ts = new Cap.TraceStore();
  var a = ts.begin({ capabilityId: "llm", intent: "hi" });
  ts.deliver(a, "");
  var b = ts.begin({ capabilityId: "llm", intent: new Array(200).join("word ") });
  ts.deliver(b, new Array(200).join("ans "));
  var c = ts.begin({ capabilityId: "llm", intent: "ok" });
  ts.deliver(c, "yes");
  var prep = Cap.prepareTrainingRows(ts.spans, { maxContextTokens: 20 });
  assert.ok(prep.refused.length >= 2);
  assert.ok(prep.accepted.some(function (r) { return r.messages[1].content === "yes"; }));
});

/* ---- 4. Prompt then finetune ---- */
check("PromptOptimiser returns a git-diff-like patch for the winner", function () {
  var opt = new Imp.PromptOptimiser({
    scorer: function (v) {
      return { score: (v.prompt || "").indexOf("cite") >= 0 ? 0.9 : 0.2 };
    }
  });
  var baseline = { id: "base", prompt: "Be helpful.", tools: [] };
  var variants = [
    { id: "v1", prompt: "Be helpful and cite sources.", tools: ["search"] }
  ];
  var r = opt.run(baseline, variants, [{ intent: "x", answer: "y" }]);
  assert.strictEqual(r.winnerId, "v1");
  assert.ok(r.improved);
  assert.ok(r.promptPatch.changed);
  assert.ok(r.promptPatch.patch.indexOf("+") >= 0);
  assert.strictEqual(r.evalRole, "development");
});

check("EscalationTrainer builds assistant-only rows from escalated failures", function () {
  var ts = new Cap.TraceStore();
  var ok = ts.begin({ capabilityId: "llm", intent: "good", tier: 2, meta: { escalated: true } });
  ts.deliver(ok, "right");
  ts.score(ok, "right");
  var bad = ts.begin({ capabilityId: "llm", intent: "hard", tier: 2, meta: { escalated: true } });
  ts.deliver(bad, "wrong");
  ts.score(bad, "right");
  var trainer = new Imp.EscalationTrainer();
  var built = trainer.buildFromTraces(ts);
  assert.strictEqual(built.count, 1);
  assert.strictEqual(built.rows[0].loss, "assistant_only");
  assert.strictEqual(built.rows[0].trainingMessages[1].generation, true);
  assert.strictEqual(built.policy, "prompt_then_finetune");
});

check("improvePlan orders prompt before finetune before activate", function () {
  var plan = Imp.improvePlan("llm");
  assert.strictEqual(plan[0].action, "optimise_prompts_tools");
  assert.strictEqual(plan[2].action, "finetune_escalated_failures");
  assert.strictEqual(plan[3].action, "atomic_activate");
});

/* ---- 5. Atomic activation ---- */
check("ActivationController keeps previous until backtest passes", function () {
  var ctrl = new Act.ActivationController({ minBacktestScore: 0.4, minBacktestRows: 1 });
  ctrl.propose("llm", { id: "m1", kind: "prompt", prompt: "answer clearly about cats" });
  var first = ctrl.activate("llm", {
    force: true,
    smoke: function () { return { ok: true }; },
    spans: [{ capabilityId: "llm", intent: "cats", answer: "cats", status: "delivered", meta: {} }],
    runner: function () { return "cats"; }
  });
  assert.ok(first.ok);
  assert.strictEqual(ctrl.getActive("llm").id, "m1");

  ctrl.propose("llm", { id: "m2", kind: "prompt", prompt: "totally unrelated" });
  var fail = ctrl.activate("llm", {
    spans: [{ capabilityId: "llm", intent: "cats", answer: "meow", status: "delivered", meta: { reference: "meow" } }],
    runner: function () { return "dogs only"; },
    scorer: function (got, ref) { return got === ref ? 1 : 0; }
  });
  assert.strictEqual(fail.ok, false);
  assert.strictEqual(ctrl.getActive("llm").id, "m1"); /* previous still serving */

  ctrl.propose("llm", { id: "m3", kind: "prompt", prompt: "meow cats" });
  var ok2 = ctrl.activate("llm", {
    spans: [{ capabilityId: "llm", intent: "cats", answer: "meow", status: "delivered", meta: { reference: "meow" } }],
    runner: function () { return "meow"; },
    scorer: function (got, ref) { return got === ref ? 1 : 0; }
  });
  assert.ok(ok2.ok);
  assert.strictEqual(ctrl.getActive("llm").id, "m3");
  assert.strictEqual(ctrl.getPrevious("llm").id, "m1");
  var rb = ctrl.rollback("llm");
  assert.ok(rb.ok);
  assert.strictEqual(ctrl.getActive("llm").id, "m1");
});

check("recordUse ignores probes and optimiser traffic", function () {
  var ctrl = new Act.ActivationController();
  assert.strictEqual(ctrl.recordUse("llm", { probe: true }), false);
  assert.strictEqual(ctrl.recordUse("llm", { optimiser: true }), false);
  assert.strictEqual(ctrl.recordUse("llm", {}), true);
});

/* ---- 6. Admission order ---- */
check("AdmissionLedger refuses over-budget instead of truncating", function () {
  var led = new GW.AdmissionLedger({ contextTokens: 2048, reservedOutputTokens: 1024, softCapRatio: 0.9 });
  var r = led.admit({ promptTokens: 1500, phase: "decode", sessionId: "a" });
  assert.strictEqual(r.ok, false);
  assert.ok(/context_length_exceeded/.test(r.reason));
  assert.strictEqual(r.action, "refuse");
});

check("AdmissionLedger: decode before prefill under contention", function () {
  var led = new GW.AdmissionLedger({ contextTokens: 0 });
  var a = led.admit({ sessionId: "d1", phase: "decode", prompt: "hi" });
  assert.ok(a.ok);
  var b = led.admit({ sessionId: "p1", phase: "prefill", prompt: "long" });
  assert.strictEqual(b.ok, false);
  assert.strictEqual(b.reason, "decode_priority");
  led.complete("d1");
  var c = led.admit({ sessionId: "p1", phase: "prefill", prompt: "long" });
  assert.ok(c.ok);
});

check("AdmissionLedger: shared prefix and idle KV release", function () {
  var led = new GW.AdmissionLedger({ contextTokens: 0, idleKvMs: 10 });
  var a = led.admit({ sessionId: "s1", phase: "decode", prefixKey: "sys", prompt: "a", kvBytes: 100 });
  assert.ok(a.ok);
  led.complete("s1");
  var b = led.admit({ sessionId: "s1", phase: "decode", prefixKey: "sys", prompt: "b" });
  assert.ok(b.sharedPrefix);
  led.complete("s1");
  led.sessions.s1.lastUsed = Date.now() - 1000;
  led.releaseIdleKv(Date.now());
  assert.ok(led.stats.idleKvReleased >= 1);
});

check("AdmissionLedger: unload on persistent shortage, refuse while unloaded", function () {
  var led = new GW.AdmissionLedger({ shortageNeeded: 2 });
  led.noteMemoryPressure(true);
  assert.strictEqual(led.modelLoaded, true);
  led.noteMemoryPressure(true);
  assert.strictEqual(led.modelLoaded, false);
  var r = led.admit({ sessionId: "x", phase: "decode", prompt: "hi" });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, "model_unloaded");
  var r2 = led.admit({ sessionId: "x", phase: "decode", prompt: "hi", allowReload: true });
  assert.ok(r2.ok);
});

check("PrefixAwareGateway.route uses admission refuse", function () {
  var gw = new GW.PrefixAwareGateway({
    rateLimitPerMin: 1000,
    admissionOpts: { contextTokens: 512, reservedOutputTokens: 400 },
    replicas: [{ id: "r1", queueDepth: 0, prefixes: {}, handler: function (req, cb) { cb(null, { text: "ok" }); } }]
  });
  var err = null;
  gw.route({ tenantId: "t", prompt: new Array(2000).join("x"), promptTokens: 400 }, function (e) { err = e; });
  assert.ok(err);
  assert.ok(/context_length_exceeded/.test(String(err.message)));
});

/* ---- Cascade capability delivery ---- */
function runCascadeChecks() {
  return checkAsync("Cascade delivers capability traces for arithmetic", function (done) {
    var orch = new Cascade.TieredEvelynOrchestrator({
      pm: { profile: { mode: "tutor" } },
      inkling: null,
      lib: null
    });
    orch.handle("3 + 4", function (err, res) {
      if (err) return done(err);
      try {
        assert.strictEqual(res.tier, 0);
        assert.strictEqual(res.capabilityId, "arithmetic");
        assert.ok(res.spanId);
        assert.ok(orch.traceStore.spans.length >= 1);
        done();
      } catch (e) { done(e); }
    }, { reference: "3 + 4 = 7" });
  });
}

runCascadeChecks().then(function () {
  console.log(passed + " passed, " + failed + " failed");
  if (failed) process.exit(1);
});
