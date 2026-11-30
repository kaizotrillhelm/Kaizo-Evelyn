/* evelyn_budget_tests.js - Atomic Engine ports: memory budget ledger, P05 pressure,
   BoundedLayerCache / ClassLRU / ATET replay, windowed prefill parity, StreamingTokenEmb,
   PromptLookupProposer and AdaptiveDraftDepth.
   node js/test/evelyn_budget_tests.js
   Plain ES5, no GPU. */
(function () {
  "use strict";

  var path = require("path");
  var MB = require("../evelyn_memory_budget.js");
  var S = require("../evelyn_stream.js");
  var T3 = require("../evelyn_roy3.js");
  var Spec = require("../evelyn_speculate.js");
  var maker = require("../../tools/make_test_model.js");

  var tests = [], passed = 0, failed = 0;
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }
  function buf2ab(b) { return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }

  /* ---------- ledger ---------- */
  test("ledger: pre-allocation denial and reservation rollback", function () {
    var L = new MB.MemoryBudgetLedger({ budgetBytes: 1000, largestUnitBytes: 100, stagingHeadroomBytes: 50 });
    var t1 = L.reserve("weights", 600, "w1");
    assert(t1 !== null, "first reserve");
    var t2 = L.reserve("kv", 500, "k1");
    assertEq(t2, null, "denied over budget");
    assertEq(L.used, 600);
    L.release(t1);
    assertEq(L.used, 0);
    var t3 = L.reserve("kv", 500, "k1");
    assert(t3 !== null, "after release");
    L.release(t3);
  });

  test("ledger: lease pinning blocks shrink victims", function () {
    var L = new MB.MemoryBudgetLedger({ budgetBytes: 2000, fixedBytes: 0, largestUnitBytes: 100, stagingHeadroomBytes: 50, runtimeReserveBytes: 0 });
    var a = L.reserve("cache", 600, "leaseA");
    var b = L.reserve("cache", 400, null);
    assert(L.isPinned(a), "leaseId reserves are pinned");
    assert(!L.isPinned(b));
    L.requestResize(500);
    var r = L.applyAtBoundary();
    assertEq(r.ok, false, "pinned 600 exceeds target 500");
    assertEq(r.reason, "pinned_exceeds_target");
    assertEq(L.applied, 2000, "applied unchanged on reject");
    L.unpinLease("leaseA");
    L.requestResize(500);
    r = L.applyAtBoundary();
    assert(r.ok, "shrink after unpin");
    assertEq(L.applied, 500);
    /* Victims are oldest-first: the former pin (600) is released; 400 then fits under 500. */
    assert(!L.entries[a], "oldest unpinned victim released");
    assert(L.entries[b], "newer entry kept once used fits");
    assert(L.used <= 500, "used under target");
  });

  test("ledger: below-floor rejection does not mutate active state", function () {
    var L = new MB.MemoryBudgetLedger({ budgetBytes: 5000, fixedBytes: 1000, largestUnitBytes: 500, stagingHeadroomBytes: 200, runtimeReserveBytes: 100 });
    var floor = L.floorBytes();
    var t = L.reserve("scratch", 100, null);
    L.requestResize(floor - 1);
    var r = L.applyAtBoundary();
    assertEq(r.ok, false);
    assertEq(r.reason, "below_floor");
    assertEq(L.applied, 5000);
    assert(L.entries[t], "reservation kept");
    L.release(t);
  });

  test("ledger: grow then shrink at boundary", function () {
    var L = new MB.MemoryBudgetLedger({ budgetBytes: 1000, largestUnitBytes: 50, stagingHeadroomBytes: 50 });
    L.requestResize(2000);
    var g = L.applyAtBoundary();
    assertEq(g.status, "grown");
    assertEq(L.applied, 2000);
    L.reserve("a", 100, null);
    L.requestResize(800);
    var s = L.applyAtBoundary();
    assert(s.ok);
    assertEq(L.applied, 800);
  });

  /* ---------- P05 pressure ---------- */
  test("P05: unknown initial; warning steps; critical coalesces; recovery; manual suspend", function () {
    var clock = { t: 0 };
    var ledger = new MB.MemoryBudgetLedger({
      budgetBytes: 10 * 1024 * 1024,
      minCapBytes: 2 * 1024 * 1024,
      largestUnitBytes: 1024 * 1024,
      stagingHeadroomBytes: 512 * 1024
    });
    var P = new MB.PressureController({
      ledger: ledger,
      clockMs: function () { return clock.t; },
      minCapBytes: 2 * 1024 * 1024,
      preferredBytes: 10 * 1024 * 1024,
      warningStepBytes: 1 * 1024 * 1024,
      growthStepBytes: 512 * 1024,
      warningIntervalMs: 1000,
      recoveryMs: 30000,
      systemReserveBytes: 1000
    });
    assertEq(P.level, "unknown");
    P.configure({ mode: "automatic" });

    var d = P.submit({ level: "warning", headroomBytes: 5 * 1024 * 1024 });
    assertEq(d.action, "resize");
    assertEq(d.reason, "warning_shrink");
    ledger.requestResize(d.targetBytes);
    ledger.applyAtBoundary();
    var applied1 = ledger.applied;

    clock.t += 500;
    d = P.submit({ level: "warning", headroomBytes: 5 * 1024 * 1024 });
    assertEq(d.action, "none", "warning at most once per second");

    clock.t += 600;
    d = P.submit({ level: "warning", headroomBytes: 5 * 1024 * 1024 });
    assertEq(d.action, "resize");
    ledger.requestResize(d.targetBytes);
    ledger.applyAtBoundary();
    assert(ledger.applied < applied1);

    d = P.submit({ level: "critical", headroomBytes: 0 });
    assertEq(d.action, "resize");
    assertEq(d.reason, "critical_shrink");
    ledger.requestResize(d.targetBytes);
    ledger.applyAtBoundary();
    var floor = Math.max(2 * 1024 * 1024, ledger.floorBytes());
    assertEq(ledger.applied, floor);

    /* Renewed critical after coalescing still at floor. */
    clock.t += 10;
    d = P.submit({ level: "critical", headroomBytes: 0 });
    assert(d.action === "none" || d.targetBytes === floor);

    /* Recovery: 30s continuous normal + headroom. Re-submit so the sample is fresh
       (silence is never treated as normal; sampleMaxAgeMs defaults to 5s). */
    clock.t += 100;
    P.submit({ level: "normal", headroomBytes: 50 * 1024 * 1024 });
    clock.t += 30000;
    d = P.submit({ level: "normal", headroomBytes: 50 * 1024 * 1024 });
    assertEq(d.action, "resize");
    assertEq(d.reason, "normal_grow");
    ledger.requestResize(d.targetBytes);
    ledger.applyAtBoundary();

    /* Manual suspend. */
    P.manualResize(floor);
    d = P.submit({ level: "warning", headroomBytes: 0 });
    assertEq(d.action, "none");
    assertEq(d.reason, "manual_suspended");
    P.resumeAutomatic();
    assertEq(P.status().suspended, false);
  });

  test("P05: stale / unknown headroom inhibits growth", function () {
    var clock = { t: 0 };
    var ledger = new MB.MemoryBudgetLedger({ budgetBytes: 4 * 1024 * 1024, largestUnitBytes: 100, stagingHeadroomBytes: 100, minCapBytes: 1 * 1024 * 1024 });
    var P = new MB.PressureController({
      ledger: ledger, clockMs: function () { return clock.t; },
      preferredBytes: 8 * 1024 * 1024, minCapBytes: 1 * 1024 * 1024,
      recoveryMs: 1000, sampleMaxAgeMs: 500, growthStepBytes: 1024 * 1024, systemReserveBytes: 100
    });
    P.configure({ mode: "automatic" });
    P.submit({ level: "normal" }); /* no headroom */
    clock.t += 2000;
    var d = P.poll();
    assertEq(d.action, "none");
    P.submit({ level: "normal", headroomBytes: 100 });
    clock.t += 2000;
    d = P.poll();
    assertEq(d.action, "none", "insufficient headroom vs reserve");
  });

  /* ---------- cache + ATET ---------- */
  test("BoundedLayerCache LRU and ClassLRU + ATET exact offline replay", function () {
    var trace = new S.DemandTrace();
    var cache = new S.BoundedLayerCache({ policy: "lru", budgetBytes: 150, trace: trace });
    assert(cache.put("a", { v: 1 }, 80));
    assert(cache.put("b", { v: 2 }, 80)); /* evicts a */
    assertEq(cache.get("a"), null);
    assert(cache.get("b"));
    var events = trace.toJSON().filter(function (e) {
      return e.kind === "acquire" || e.kind === "hit" || e.kind === "miss" || e.kind === "release";
    });
    var replay = S.replayDemandTrace(events, { policy: "lru", budgetBytes: 150, fillOnMiss: false });
    assert(replay.ok, "LRU replay mismatches: " + JSON.stringify(replay.mismatches));

    /* metaBytes (64) is counted in the budget: room for two 70-byte entries but not three. */
    var t2 = new S.DemandTrace();
    var c2 = new S.BoundedLayerCache({ policy: "classlru", budgetBytes: 210, trace: t2 });
    c2.put("0", { v: 0 }, 70); c2.put("1", { v: 1 }, 70);
    c2.get("0"); c2.get("0"); c2.get("0"); /* raise class of 0 */
    c2.put("2", { v: 2 }, 70); /* should prefer evicting cold 1 */
    assert(c2.get("0") !== null, "hot entry kept");
    assertEq(c2.get("1"), null, "cold entry evicted");
    var r2 = S.replayDemandTrace(t2.toJSON().filter(function (e) {
      return e.kind === "acquire" || e.kind === "hit" || e.kind === "miss" || e.kind === "release";
    }), { policy: "classlru", budgetBytes: 210, fillOnMiss: false });
    assert(r2.ok, "ClassLRU replay: " + JSON.stringify(r2.mismatches));
  });

  test("Tiny2StreamModel: budgeted cache + windowed prefill matches unbudgeted control", function () {
    var ab = buf2ab(maker.build({ D: 24, L: 2, H: 2, HID: 48, seed: 11 }));
    var man = S.buildSovereignManifest(ab);
    var ctrl = new S.Tiny2StreamModel();
    ctrl.loadFromBuffer(ab, "slice", man);
    var q = "where is frostgate";
    var a = ctrl.think(q, 16);

    var ledger = new MB.MemoryBudgetLedger({
      budgetBytes: 4 * 1024 * 1024,
      largestUnitBytes: S.layerBytes(24, 48),
      stagingHeadroomBytes: S.layerBytes(24, 48)
    });
    var bud = new S.Tiny2StreamModel();
    bud.loadFromBuffer(ab, "slice", man, {
      cachePolicy: "lru", budgetBytes: 1024 * 1024, ledger: ledger, windowSize: 3
    });
    var b = bud.think(q, 16);
    assertEq(a.text, b.text, "text parity");
    assert(b.stats.windowBatches > 0, "window batches ran");
    var snap = ledger.snapshot();
    assert(snap.highWater <= snap.applied, "budget_ok");
  });

  /* ---------- ROY3 streaming emb ---------- */
  test("ROY3 StreamingTokenEmb parity against eager Roy3Model", function () {
    /* VOCAB 97 = printable ASCII path used by encodeTokens. */
    var VOCAB = 97, CTX = 32, D = 16, L = 1, H = 2, HID = 32;
    var hdr = T3.buildRoy3Header({
      VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HID: HID, useRoPE: true, hasAssistantHeads: false, assistantOutputs: 0
    });
    var h = T3.parseRoy3Header(hdr);
    var need = T3.roy3FileBytes(h);
    var buf = new ArrayBuffer(need);
    var u8 = new Uint8Array(buf);
    u8.set(new Uint8Array(hdr), 0);
    var view = new DataView(buf), off = T3.HEADER_BYTES, r, c;
    function writeTable(rows, cols, sc) {
      for (r = 0; r < rows; r++) {
        view.setFloat32(off, sc, true); off += 4;
        for (c = 0; c < cols; c++) view.setInt8(off++, ((r * 13 + c * 7) % 200) - 100);
      }
    }
    function writeGains(n) { for (r = 0; r < n; r++) { view.setFloat32(off, 1.0, true); off += 4; } }
    writeTable(VOCAB, D, 0.02);
    writeGains(D);
    writeTable(D, D, 0.02); writeTable(D, D, 0.02); writeTable(D, D, 0.02); writeTable(D, D, 0.02);
    writeGains(D);
    writeTable(HID, D, 0.02); writeTable(D, HID, 0.02);
    writeGains(D);
    assertEq(off, need, "roy3 size");

    var eager = new T3.Roy3Model();
    eager.loadFromArrayBuffer(buf);
    var stream = new T3.Roy3Model();
    stream.loadFromArrayBuffer(buf, { streamEmb: true, embCacheRows: 8 });
    assert(stream.emb.streaming);

    var q = "hi";
    var e = eager.thinkWithMargin(q, 8);
    var s = stream.thinkWithMargin(q, 8);
    assertEq(e.text, s.text, "streaming emb text");
    assert(stream.emb.stats.rowReads > 0, "rows were streamed");
  });

  /* ---------- speculate ---------- */
  test("PromptLookupProposer: 32-token n-gram continuation", function () {
    var P = new Spec.PromptLookupProposer({ nGram: 16, minMatch: 4, maxPropose: 20 });
    var corpus = "The Frostgate heating stack burns 12 tonnes a week. ";
    P.setCorpus(corpus);
    var prefix = "burns 12 tonnes a ";
    var cont = P.propose(prefix);
    assert(cont.indexOf("week") >= 0, "proposed continuation: " + cont);
    assertEq(P.propose("zzzz-no-match-xxxx"), "");
  });

  test("AdaptiveDraftDepth: probe every 8th, cost fit, chooseK", function () {
    var A = new Spec.AdaptiveDraftDepth({ maxK: 6, priorCost: 0.5, probeEvery: 8, window: 32 });
    var i;
    for (i = 0; i < 7; i++) {
      A.recordRound([1, 1, 0, 0, 0, 0], 0.4);
    }
    var k = A.chooseK(1);
    assert(k >= 0 && k <= 6, "k in range " + k);
    /* 8th round probes full depth */
    A.recordRound([1, 1, 1, 0, 0, 0], 0.4);
    assertEq(A.chooseK(1), 6, "probe every 8th");
  });

  test("SpeculativeBridge: lookup first, then model; adaptive recordVerification", function () {
    var lookup = new Spec.PromptLookupProposer({ nGram: 12, minMatch: 4, maxPropose: 10 });
    lookup.setCorpus("function buildScene(THREE) { return 1; }");
    var bridge = new Spec.SpeculativeBridge({ lookup: lookup, maxK: 8, initialK: 4, marginGate: 0 });
    var d = bridge.draftSpan("function buildScene");
    assert(d.length > 0, "lookup draft");
    assertEq(bridge.lastSource, "lookup");
    var v = bridge.recordVerification(d, d + "extra", 0.3);
    assert(v.matched === d.length);
    assert(v.nextK >= 0);
  });

  test("ES5 clean: memory_budget and speculate have no arrow/let/const/template", function () {
    var fs = require("fs");
    ["evelyn_memory_budget.js", "evelyn_speculate.js"].forEach(function (f) {
      var src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      assert(src.indexOf("=>") < 0, f + " arrow");
      assert(src.indexOf("`") < 0, f + " template");
      assert(!/(^|[\s;(])(let|const)\s+[A-Za-z_$]/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), f + " let/const");
    });
  });

  /* runner */
  (function run() {
    console.log("=== EVELYN BUDGET / ATOMIC-PORT TESTS (" + tests.length + ") ===");
    for (var i = 0; i < tests.length; i++) {
      try {
        tests[i].fn();
        passed++;
        console.log("[PASS] " + tests[i].name);
      } catch (e) {
        failed++;
        console.log("[FAIL] " + tests[i].name + "\n       " + (e.stack || e));
      }
    }
    console.log("\n=== BUDGET SUITE: " + passed + " passed, " + failed + " failed ===");
    process.exit(failed ? 1 : 0);
  })();
})();
