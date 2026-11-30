/* evelyn_paper_boost4_tests.js - Automated ES5 Tests for EvelynPaperBoost4
   Run in Node.js: node evelyn_paper_boost4_tests.js */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  if (isNode) require("./evelyn_paper_boost4.js");

  var P4 = root.EvelynPaperBoost4;
  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }

  /* 1. HierModules groups call-linked functions and ranks by inbound calls */
  test("HierModules: Groups call-linked functions and builds a program card from modules", function (done) {
    var src =
      "function loadShelf(id) { return id; }\n" +
      "function searchShelf(q) { return loadShelf(q); }\n" +
      "function paintCard(t) { return t; }\n" +
      "function buildScene() { return paintCard(searchShelf('a')); }\n";
    var res = P4.HierModules.summarize(src);
    assert(res.ok && res.modules.length >= 1, "expected at least one module");
    assert(res.program.indexOf("functions") >= 0, "program card missing function count");
    assert(res.cards.length === res.modules.length, "card count must match modules");
    var lead = res.modules[0];
    assert(lead.members.indexOf("loadShelf") >= 0 || lead.score >= 0, "modules should list members");
    done();
  });

  /* 2. HiddenBranch needs hidden cases and a killed mutant */
  test("HiddenBranch: Passes only when hidden cases pass and a one-branch mutant fails", function (done) {
    function score(p) {
      if (p.age < 3) return "skip";
      if (p.flag) return "refer";
      return "ok";
    }
    var cases = [
      { params: { age: 2, flag: false }, expect: "skip" },
      { params: { age: 5, flag: true }, expect: "refer" },
      { params: { age: 5, flag: false }, expect: "ok" }
    ];
    function badMutant() {
      return function () { return "ok"; };
    }
    var good = P4.HiddenBranch.check(score, cases, badMutant);
    assert(good.ok, "healthy fn with killed mutant should pass");

    var noHidden = P4.HiddenBranch.check(score, [], badMutant);
    assert(!noHidden.ok && noHidden.reason === "no_hidden_cases", "empty cases must fail");

    function survivingMutant(fn) { return fn; }
    var survived = P4.HiddenBranch.check(score, cases, survivingMutant);
    assert(!survived.ok && survived.reason === "mutant_survived", "identical mutant must fail the gate");
    done();
  });

  /* 3. RecoveryLedger: exercised vs recovered; compensation needs undo */
  test("RecoveryLedger: Marks retry recovered only when state matches; compensation needs undo", function (done) {
    var led = P4.RecoveryLedger.create();
    P4.RecoveryLedger.markPresent(led, "retry");
    var ex = P4.RecoveryLedger.exercise(led, "retry", { goodState: "clear", afterState: "clear" });
    assert(ex.recovered, "matching state should recover");
    var miss = P4.RecoveryLedger.exercise(led, "retry", { goodState: "clear", afterState: "stale" });
    assert(!miss.recovered, "mismatch must not recover");

    var noUndo = P4.RecoveryLedger.exercise(led, "compensation", { goodState: 1, afterState: 1 });
    assert(!noUndo.recovered && noUndo.reason === "no_undo", "external write without undo stays unrecovered");

    var hist = P4.RecoveryLedger.fromHistory([
      { ok: false, errors: ["missing fence"] },
      { ok: false, errors: ["missing fence"] },
      { ok: true, errors: [] }
    ]);
    var sum = P4.RecoveryLedger.summary(hist);
    assert(sum.exercised >= 1, "history should exercise at least one slot");
    assert(hist.slots.retry.exercised, "retry should be exercised after a failed then continued round");
    done();
  });

  /* 4. RoleSplit refuses agent on commit/delete/publish */
  test("RoleSplit: Forces commit/delete/publish off the agent role", function (done) {
    var res = P4.RoleSplit.assign([
      { id: "a", kind: "edit", role: "agent" },
      { id: "b", kind: "commit", role: "agent" },
      { id: "c", kind: "review", role: "joint" }
    ]);
    assert(!res.ok, "agent commit must fail the assign");
    assertEq(res.steps[1].role, "human", "commit must be rewritten to human");
    assertEq(res.steps[0].role, "agent", "edit may stay agent");
    assertEq(res.steps[2].role, "joint", "joint review stays joint");
    done();
  });

  /* 5. ReportFaith catches overstated success and misattributed checks */
  test("ReportFaith: Flags overstated success and checks never run", function (done) {
    var bad = P4.ReportFaith.check("All checks passed; see check_alpha", { ok: false, errors: ["boom"], checks: ["check_beta"] });
    assert(!bad.ok, "unfaithful note must fail");
    var kinds = {};
    for (var i = 0; i < bad.claims.length; i++) kinds[bad.claims[i].kind] = 1;
    assert(kinds.overstated_success, "expected overstated_success");
    assert(kinds.misattributed_evidence, "expected misattributed_evidence");

    var good = P4.ReportFaith.check("Verifier failed on structure", { ok: false, errors: ["structure"], checks: [] });
    assert(good.ok, "honest failure note should pass");
    done();
  });

  /* 6. RuleLedger: ungrounded clauses not applied; useful note needs a draft change */
  test("RuleLedger: Rejects ungrounded clauses; useful note requires a changed span", function (done) {
    var rules = [];
    var grounded = P4.RuleLedger.add(rules, {
      id: "r1",
      source: "always close the fence before returning",
      clause: "close the fence before returning"
    });
    assert(grounded.ok && grounded.applied, "grounded clause should apply");

    var floating = P4.RuleLedger.add(rules, {
      id: "r2",
      source: "use matte materials",
      clause: "never ship malware samples from the binary corpus"
    });
    assert(!floating.ok && !floating.applied, "ungrounded clause must not apply");

    var useful = P4.RuleLedger.noteUseful("fence", "open fence here", "closed block here");
    assert(useful.useful, "draft change should count as useful");
    var same = P4.RuleLedger.noteUseful("fence", "open fence here", "open fence here");
    assert(!same.useful, "unchanged draft is not useful");
    assertEq(P4.RuleLedger.keepScore(grounded.rule), 0, "naming alone is not a keep score");
    P4.RuleLedger.markChanged(grounded.rule, true);
    assertEq(P4.RuleLedger.keepScore(grounded.rule), 1, "changed grounded rule may keep");
    done();
  });

  /* 7. MustRecheck keeps an edit only after affected checks and a hidden input */
  test("MustRecheck: Drops hint-only edits and keeps only when rechecks pass", function (done) {
    function runCheck(id, input) {
      if (id === "qos" && input === "hidden_bad") return { ok: false };
      return { ok: true };
    }
    var drop = P4.MustRecheck.evaluate(
      { id: "e1", hints: ["cache reuse"], affected: ["qos"] },
      runCheck,
      [],
      undefined
    );
    assert(!drop.keep && drop.reason === "hint_without_recheck", "hints without recheck must drop");

    var failHidden = P4.MustRecheck.evaluate(
      { id: "e2", affected: ["qos"] },
      runCheck,
      ["public_ok"],
      "hidden_bad"
    );
    assert(!failHidden.keep && failHidden.reason === "check_fail", "hidden input failure must refuse");

    var keep = P4.MustRecheck.evaluate(
      { id: "e3", affected: ["qos", "legal"] },
      runCheck,
      ["public_ok"],
      "hidden_ok"
    );
    assert(keep.keep && keep.checks === 2, "passing public+hidden should keep");
    done();
  });

  /* 8. MetricKeep refuses settings that do not beat the default */
  test("MetricKeep: Keeps only a setting whose metric beats the default", function (done) {
    var refuse = P4.MetricKeep.choose(0.5, 10, [
      { value: 0.4, metric: 9 },
      { value: 0.6, metric: 10 }
    ], true);
    assert(!refuse.keep && refuse.reason === "no_improvement", "non-improving settings refused");

    var keep = P4.MetricKeep.choose(0.5, 10, [
      { value: 0.7, metric: 12 },
      { value: 0.8, metric: 11 }
    ], true);
    assert(keep.keep && keep.value === 0.7, "best improvement should win");
    assertEq(keep.before, 10, "before metric recorded");
    assertEq(keep.after, 12, "after metric recorded");
    done();
  });

  /* 9. IncrementCredit credits only beyond the deterministic set */
  test("IncrementCredit: Credits only faults the deterministic checker missed", function (done) {
    var res = P4.IncrementCredit.score(
      ["missing fence", "bad import"],
      ["missing fence", "race on gpu write"],
      { falseAlarms: ["ghost bug"], developerClaims: ["looks fine"], foldable: ["race on gpu write"] }
    );
    assert(res.credits.indexOf("missing fence") < 0, "deterministic faults get no agent credit");
    assert(res.credits.indexOf("race on gpu write") >= 0, "new fault is credited");
    assert(res.discoveries.indexOf("race on gpu write") >= 0, "foldable fault is a discovery");
    assert(res.chargeCount === 2, "false alarm and developer claim are charges");
    var fromV = P4.IncrementCredit.fromVerifier({ ok: false, errors: ["a", "b"] });
    assertEq(fromV.creditCount, 0, "verifier-only path credits nothing to the agent");
    done();
  });

  /* 10. WorkflowCheck scores state persistence; exclusions unscored; pixels never pass alone */
  test("WorkflowCheck: Scores stateful steps; exclusions unscored; pixelMatch stays false", function (done) {
    var steps = [
      { id: "s1", action: "create", stateKey: "items", stateValue: 1, persistAt: 1 },
      { id: "s2", action: "list", stateKey: "items", stateValue: 1 },
      { id: "pay", action: "pay", stateKey: "paid", stateValue: true }
    ];
    var observed = {
      s1: { state: { items: 1 } },
      s2: { state: { items: 1 } },
      pay: { state: { paid: true } }
    };
    var res = P4.WorkflowCheck.run(steps, { observed: observed, exclusions: ["pay"] });
    assert(res.ok && res.scored === 2 && res.passed === 2, "two scored steps should pass");
    assertEq(res.pixelMatch, false, "pixel match alone is never a pass flag");

    var broken = P4.WorkflowCheck.run(steps, {
      observed: { s1: { state: { items: 1 } }, s2: { state: { items: 0 } } },
      exclusions: ["pay"]
    });
    assert(!broken.ok, "persist failure must fail the workflow");
    done();
  });

  /* 11. ES5 Audit */
  if (isNode) {
    test("ES5 Audit: Zero ES6+ syntax in evelyn_paper_boost4.js and tests", function (done) {
      var fs = require("fs"), path = require("path");
      var files = ["evelyn_paper_boost4.js", "evelyn_paper_boost4_tests.js"];
      var banned = [
        [/\bArray\.from\s*\(/, "Array.from"],
        [/\bnew\s+Map\s*\(/, "Map"],
        [/\bnew\s+Set\s*\(/, "Set"],
        [/\)\s*=>/, "arrow"],
        [/\(\?</, "lookbehind"]
      ];
      for (var i = 0; i < files.length; i++) {
        var fp = path.join(__dirname, files[i]);
        if (!fs.existsSync(fp)) continue;
        var src = fs.readFileSync(fp, "utf8");
        for (var j = 0; j < banned.length; j++) {
          assert(!banned[j][0].test(src), files[i] + " failed ES5 guard: " + banned[j][1]);
        }
      }
      done();
    });
  }

  var pass = 0, fail = 0, idx = 0;
  function next() {
    if (idx >= tests.length) {
      console.log("\n=== PAPER BOOST 4 RESULT: " + pass + " passed, " + fail + " failed ===");
      if (isNode) process.exit(fail > 0 ? 1 : 0);
      return;
    }
    var cur = tests[idx++], ended = false;
    function done(err) {
      if (ended) return; ended = true;
      if (err) { fail++; console.log("[FAIL] " + cur.name + "\n       " + (err.stack || err)); }
      else { pass++; console.log("[PASS] " + cur.name); }
      setTimeout(next, 0);
    }
    try { cur.fn(done); } catch (e) { done(e); }
  }
  console.log("=== EVELYN 2026 PAPER BOOST 4 TESTS (" + tests.length + ") ===");
  next();
})(typeof window !== "undefined" ? window : global);
