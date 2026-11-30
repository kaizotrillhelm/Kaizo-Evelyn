/* evelyn_superpowers.js - Disciplined Software Engineering Workflow Gates for Evelyn & Phillips++.
   Plain ES5, zero dependencies. Works in Node and browsers.

   Implements the core mechanics from obra/superpowers adapted for Evelyn Sovereign Quartet:
     1. WorkflowGatekeeper: enforces Brainstorm/Spec -> Plan -> Red-Green-Refactor TDD ->
        Subagent Execution -> Two-Stage Review -> Verification-Before-Completion.
     2. Watch-It-Fail TDD Runner (runRedGreenRefactor): requires writing a test first and
        confirming it FAILS (RED) against a stub/baseline before implementation code is
        allowed to turn it GREEN, followed by optional refactor verification.
     3. SystematicDebugger: 4-phase root-cause protocol (Evidence -> Reference Pattern ->
        Single-Variable Hypothesis -> Fix) with a hard 3-Strike Architecture Escalation Stop
        so failed guesses never pollute ContinualEchoTrainer._repair_pairs.
     4. SubagentTaskRunner & TwoStageReviewer: fresh-context micro-task execution with
        isolated Stage-1 Spec Compliance check + Stage-2 Code/Craft Quality check.
     5. VerificationBeforeCompletionGate: blocks completion claims without fresh deterministic
        execution evidence and regression checks. */
(function (root) {
  "use strict";

  var STAGES = [
    "spec",
    "plan",
    "tdd_red",
    "tdd_green",
    "review",
    "verified"
  ];

  var STAGE_INDEX = Object.create(null);
  (function () {
    for (var i = 0; i < STAGES.length; i++) STAGE_INDEX[STAGES[i]] = i;
  })();

  /* ======================================================================
     1. WORKFLOW GATEKEEPER STATE MACHINE
     ====================================================================== */
  function WorkflowGatekeeper(opts) {
    opts = opts || {};
    this.task = String(opts.task || "");
    this.strictTdd = opts.strictTdd !== false;
    this.maxStrikes = opts.maxStrikes !== undefined ? (opts.maxStrikes | 0) : 3;
    if (this.maxStrikes < 1) this.maxStrikes = 3;
    this.stage = "init";
    this.specDoc = null;
    this.planTasks = [];
    this.redEvidence = null;
    this.greenEvidence = null;
    this.reviewReport = null;
    this.verificationEvidence = null;
    this.auditTrail = [];
  }

  WorkflowGatekeeper.prototype._record = function (stage, ok, summary, meta) {
    var entry = {
      step: this.auditTrail.length + 1,
      stage: stage,
      ok: !!ok,
      summary: String(summary || ""),
      meta: meta || null
    };
    this.auditTrail.push(entry);
    return entry;
  };

  WorkflowGatekeeper.prototype.approveSpec = function (spec) {
    if (!spec || typeof spec !== "object") throw new Error("WorkflowGatekeeper.approveSpec: spec object required");
    var goal = String(spec.goal || spec.summary || "").replace(/^\s+|\s+$/g, "");
    var reqs = spec.requirements || spec.acceptanceCriteria || [];
    if (!goal || !reqs.length) {
      this._record("spec", false, "Spec missing goal or acceptanceCriteria");
      throw new Error("WorkflowGatekeeper.approveSpec: goal and non-empty requirements/acceptanceCriteria required");
    }
    this.specDoc = {
      goal: goal,
      requirements: reqs.slice(0),
      constraints: (spec.constraints || []).slice(0),
      nonGoals: (spec.nonGoals || []).slice(0)
    };
    this.stage = "spec";
    this._record("spec", true, "Approved spec with " + reqs.length + " requirement(s)");
    return this.specDoc;
  };

  WorkflowGatekeeper.prototype.approvePlan = function (tasks) {
    if (this.stage === "init" || !this.specDoc) {
      this._record("plan", false, "Attempted planning before spec approval");
      throw new Error("WorkflowGatekeeper: cannot approve plan before spec is approved");
    }
    if (!tasks || !tasks.length) {
      this._record("plan", false, "Empty implementation plan");
      throw new Error("WorkflowGatekeeper: plan requires at least 1 bite-sized task");
    }
    var cleaned = [], i, t;
    for (i = 0; i < tasks.length; i++) {
      t = tasks[i];
      if (!t || !t.id || !t.title) throw new Error("WorkflowGatekeeper: each plan task needs id and title");
      cleaned.push({
        id: String(t.id),
        title: String(t.title),
        files: (t.files || []).slice(0),
        testSpec: String(t.testSpec || ""),
        verifyCmd: String(t.verifyCmd || "")
      });
    }
    this.planTasks = cleaned;
    this.stage = "plan";
    this._record("plan", true, "Approved plan with " + cleaned.length + " granular task(s)");
    return this.planTasks;
  };

  WorkflowGatekeeper.prototype.recordTddRed = function (testRunResult) {
    if (!this.planTasks.length) {
      this._record("tdd_red", false, "Attempted TDD RED before plan approval");
      throw new Error("WorkflowGatekeeper: cannot run TDD before plan is approved");
    }
    if (!testRunResult || typeof testRunResult !== "object") {
      throw new Error("WorkflowGatekeeper.recordTddRed: testRunResult required");
    }
    /* Watch-It-Fail: the test MUST fail (ok === false) for a meaningful assertion failure, NOT syntax crash in test harness if flagged */
    if (testRunResult.ok === true) {
      this._record("tdd_red", false, "Tautological test passed before implementation");
      throw new Error("WorkflowGatekeeper TDD violation: test passed BEFORE implementation (did not watch it fail)");
    }
    if (testRunResult.harnessBroken) {
      this._record("tdd_red", false, "Test harness crashed before assertion");
      throw new Error("WorkflowGatekeeper TDD violation: test harness crashed instead of failing assertion");
    }
    this.redEvidence = {
      ok: false,
      errors: (testRunResult.errors || ["assertion failed"]).slice(0),
      testCode: String(testRunResult.testCode || "")
    };
    this.stage = "tdd_red";
    this._record("tdd_red", true, "Watched test fail cleanly: " + this.redEvidence.errors[0]);
    return this.redEvidence;
  };

  WorkflowGatekeeper.prototype.assertCanImplement = function () {
    if (!this.specDoc) throw new Error("WorkflowGatekeeper: spec required before implementation");
    if (!this.planTasks.length) throw new Error("WorkflowGatekeeper: plan required before implementation");
    if (this.strictTdd && !this.redEvidence) {
      throw new Error("WorkflowGatekeeper: Watch-It-Fail TDD RED evidence required before writing production code");
    }
    return true;
  };

  WorkflowGatekeeper.prototype.recordTddGreen = function (testRunResult) {
    this.assertCanImplement();
    if (!testRunResult || !testRunResult.ok) {
      this._record("tdd_green", false, "Implementation did not turn tests GREEN");
      throw new Error("WorkflowGatekeeper: tests are still RED; cannot advance to GREEN");
    }
    this.greenEvidence = {
      ok: true,
      passed: testRunResult.passed !== undefined ? testRunResult.passed : 1,
      total: testRunResult.total !== undefined ? testRunResult.total : 1,
      code: String(testRunResult.code || "")
    };
    this.stage = "tdd_green";
    this._record("tdd_green", true, "Tests turned GREEN (" + this.greenEvidence.passed + "/" + this.greenEvidence.total + ")");
    return this.greenEvidence;
  };

  WorkflowGatekeeper.prototype.recordTwoStageReview = function (reviewResult) {
    if (this.stage !== "tdd_green" && this.strictTdd) {
      throw new Error("WorkflowGatekeeper: TDD GREEN required before two-stage review");
    }
    if (!reviewResult || !reviewResult.specCompliance || !reviewResult.specCompliance.ok) {
      this._record("review", false, "Stage-1 Spec Compliance failed", reviewResult && reviewResult.specCompliance);
      throw new Error("WorkflowGatekeeper: Stage-1 Spec Compliance review failed");
    }
    if (!reviewResult.codeQuality || !reviewResult.codeQuality.ok) {
      this._record("review", false, "Stage-2 Code Quality failed", reviewResult && reviewResult.codeQuality);
      throw new Error("WorkflowGatekeeper: Stage-2 Code Quality review failed");
    }
    this.reviewReport = reviewResult;
    this.stage = "review";
    this._record("review", true, "Passed Stage-1 Spec Compliance and Stage-2 Code Quality");
    return this.reviewReport;
  };

  WorkflowGatekeeper.prototype.verifyBeforeCompletion = function (evidence) {
    if (this.stage !== "review") {
      this._record("verified", false, "Attempted completion claim before review");
      throw new Error("WorkflowGatekeeper: cannot claim completion before Two-Stage Review passes");
    }
    if (!evidence || !evidence.commandRun || evidence.exitCode !== 0 || !evidence.freshOutput) {
      this._record("verified", false, "Missing fresh command verification output");
      throw new Error("WorkflowGatekeeper: verification-before-completion requires fresh command execution with exitCode 0 and output");
    }
    if (evidence.regressions && evidence.regressions > 0) {
      this._record("verified", false, "Regressions detected: " + evidence.regressions);
      throw new Error("WorkflowGatekeeper: cannot complete while regressions > 0");
    }
    this.verificationEvidence = evidence;
    this.stage = "verified";
    this._record("verified", true, "Verified fresh execution: " + evidence.commandRun);
    return { completed: true, stage: this.stage, auditSteps: this.auditTrail.length };
  };

  /* ======================================================================
     2. WATCH-IT-FAIL TDD RUNNER (RED -> GREEN -> REFACTOR)
     ====================================================================== */
  function runRedGreenRefactor(opts, cb) {
    opts = opts || {};
    var testCode = String(opts.testCode || "");
    var stubCode = String(opts.stubCode || "/* stub before implementation */");
    var runTests = opts.runTests; /* function(implCode, testCode) -> { ok, errors, passed, total, harnessBroken } */
    var implementFn = opts.implementFn; /* function(context, done(err, implCode)) */
    var refactorFn = opts.refactorFn || null; /* optional function(greenCode, done(err, refactoredCode)) */

    if (typeof runTests !== "function" || typeof implementFn !== "function") {
      throw new Error("runRedGreenRefactor requires runTests(impl, test) and implementFn(ctx, cb)");
    }

    var gate = opts.gatekeeper || new WorkflowGatekeeper({ task: opts.task || "tdd-task", strictTdd: true });
    if (!gate.specDoc) {
      gate.approveSpec({
        goal: opts.task || "Implement verified unit",
        requirements: opts.requirements || ["Pass deterministic test suite"]
      });
    }
    if (!gate.planTasks.length) {
      gate.approvePlan([{ id: "t1", title: opts.task || "Implement unit", testSpec: testCode }]);
    }

    /* Phase 1: RED - run tests against stub and verify they FAIL */
    var redVerdict;
    try {
      redVerdict = runTests(stubCode, testCode);
    } catch (eRed) {
      redVerdict = { ok: false, errors: [String(eRed.message || eRed)] };
    }
    if (redVerdict && redVerdict.ok) {
      var errTaut = new Error("TDD RED gate failed: test passed on empty/stub implementation (tautological test)");
      if (cb) return cb(errTaut, { ok: false, stage: "tdd_red", tautological: true, redVerdict: redVerdict });
      throw errTaut;
    }
    if (redVerdict && redVerdict.harnessBroken) {
      var errHarn = new Error("TDD RED gate failed: test harness broken before assertion");
      if (cb) return cb(errHarn, { ok: false, stage: "tdd_red", harnessBroken: true, redVerdict: redVerdict });
      throw errHarn;
    }
    redVerdict.testCode = testCode;
    gate.recordTddRed(redVerdict);

    /* Phase 2: GREEN - allow minimal implementation to satisfy the failing test */
    implementFn({
      task: opts.task || "",
      testCode: testCode,
      redErrors: redVerdict.errors || []
    }, function (errImpl, implCode) {
      if (errImpl) return cb ? cb(errImpl) : null;
      var greenVerdict;
      try {
        greenVerdict = runTests(implCode, testCode);
      } catch (eGr) {
        greenVerdict = { ok: false, errors: [String(eGr.message || eGr)] };
      }
      if (!greenVerdict || !greenVerdict.ok) {
        return cb ? cb(null, {
          ok: false,
          stage: "tdd_green",
          code: implCode,
          redVerdict: redVerdict,
          greenVerdict: greenVerdict,
          errors: (greenVerdict && greenVerdict.errors) || ["implementation failed tests"]
        }) : null;
      }
      greenVerdict.code = implCode;
      gate.recordTddGreen(greenVerdict);

      /* Phase 3: Optional REFACTOR - must stay GREEN; rollback to implCode if refactor breaks tests */
      if (!refactorFn) {
        return cb ? cb(null, {
          ok: true,
          stage: "tdd_green",
          code: implCode,
          refactored: false,
          redVerdict: redVerdict,
          greenVerdict: greenVerdict,
          gatekeeper: gate
        }) : null;
      }
      refactorFn(implCode, function (errRef, refactoredCode) {
        if (errRef || !refactoredCode) {
          return cb ? cb(null, {
            ok: true, stage: "tdd_green", code: implCode, refactored: false,
            redVerdict: redVerdict, greenVerdict: greenVerdict, gatekeeper: gate
          }) : null;
        }
        var refVerdict;
        try { refVerdict = runTests(refactoredCode, testCode); } catch (eRf) { refVerdict = { ok: false }; }
        var finalCode = (refVerdict && refVerdict.ok) ? refactoredCode : implCode;
        return cb ? cb(null, {
          ok: true,
          stage: "tdd_green",
          code: finalCode,
          refactored: !!(refVerdict && refVerdict.ok),
          refactorRolledBack: !(refVerdict && refVerdict.ok),
          redVerdict: redVerdict,
          greenVerdict: (refVerdict && refVerdict.ok) ? refVerdict : greenVerdict,
          gatekeeper: gate
        }) : null;
      });
    });
  }

  /* ======================================================================
     3. 4-PHASE SYSTEMATIC DEBUGGER + 3-STRIKE ARCHITECTURE STOP
     ====================================================================== */
  function SystematicDebugger(opts) {
    opts = opts || {};
    this.maxStrikes = opts.maxStrikes !== undefined ? (opts.maxStrikes | 0) : 3;
    if (this.maxStrikes < 1) this.maxStrikes = 3;
    this.strikes = 0;
    this.haltedForArchitecture = false;
    this.hypotheses = [];
    this.evidenceLog = [];
  }

  /* Phase 1 (Evidence) + Phase 2 (Reference Pattern) + Phase 3 (Single Hypothesis) */
  SystematicDebugger.prototype.diagnoseFailure = function (errors, code, referenceNotes) {
    var errs = errors || [];
    var primaryError = String(errs[0] || "unknown failure");
    var locMatch = primaryError.match(/(?:line|row|:)\s*(\d+)/i);
    var evidence = {
      errorCount: errs.length,
      primaryError: primaryError.slice(0, 180),
      lineHint: locMatch ? parseInt(locMatch[1], 10) : null,
      codeLines: String(code || "").split("\n").length
    };
    this.evidenceLog.push(evidence);

    var refPattern = "";
    if (referenceNotes && referenceNotes.length) {
      var firstNote = referenceNotes[0];
      refPattern = typeof firstNote === "string"
        ? firstNote.slice(0, 200)
        : String((firstNote && (firstNote.fullText || firstNote.topic)) || "").slice(0, 200);
    }

    var hypothesis = "Isolate single root cause for [" + evidence.primaryError + "]" +
      (evidence.lineHint !== null ? (" near line " + evidence.lineHint) : "") +
      (refPattern ? (" using verified pattern: " + refPattern.slice(0, 90)) : "") +
      "; change one variable at a time without symptom masking.";

    return {
      phase1_evidence: evidence,
      phase2_referencePattern: refPattern,
      phase3_hypothesis: hypothesis,
      strikesSoFar: this.strikes,
      maxStrikes: this.maxStrikes
    };
  };

  /* Phase 4: Record outcome of a single-hypothesis fix attempt.
     After maxStrikes (default 3) consecutive failures, triggers hard architectural escalation. */
  SystematicDebugger.prototype.recordFixAttempt = function (hypothesis, verdict) {
    var ok = !!(verdict && verdict.ok);
    this.hypotheses.push({
      attempt: this.hypotheses.length + 1,
      hypothesis: String(hypothesis || ""),
      ok: ok,
      errors: ok ? [] : ((verdict && verdict.errors) || ["failed"]).slice(0, 4)
    });
    if (ok) {
      this.strikes = 0;
      return { ok: true, escalateArchitecture: false, strikes: 0 };
    }
    this.strikes++;
    if (this.strikes >= this.maxStrikes) {
      this.haltedForArchitecture = true;
      return {
        ok: false,
        escalateArchitecture: true,
        strikes: this.strikes,
        reason: "3-strike systematic-debugging stop: " + this.strikes +
          " consecutive root-cause hypotheses failed; halt symptom patching and question architecture/spec."
      };
    }
    return { ok: false, escalateArchitecture: false, strikes: this.strikes };
  };

  SystematicDebugger.prototype.buildPromptDirective = function (errors, code, referenceNotes) {
    var diag = this.diagnoseFailure(errors, code, referenceNotes);
    return "\nSYSTEMATIC DEBUGGING PROTOCOL (Strike " + (this.strikes + 1) + "/" + this.maxStrikes + "):\n" +
      "1. Evidence: " + diag.phase1_evidence.primaryError + " (" + diag.phase1_evidence.errorCount + " total check failure(s)).\n" +
      (diag.phase2_referencePattern ? ("2. Reference pattern: " + diag.phase2_referencePattern + "\n") : "") +
      "3. Single-variable hypothesis: " + diag.phase3_hypothesis + "\n" +
      "4. Fix root cause only — NEVER mask errors with empty try/catch or hardcoded outputs.";
  };

  /* ======================================================================
     4. TWO-STAGE REVIEW + FRESH-CONTEXT SUBAGENT TASK RUNNER
     ====================================================================== */
  function runTwoStageReview(taskSpec, code, opts) {
    opts = opts || {};
    var errorsSpec = [], errorsQuality = [], i;
    var src = String(code || "");

    /* Stage 1: Spec Compliance (did it implement every required symbol/contract without extras/stubs?) */
    var reqPatterns = (taskSpec && taskSpec.requiredPatterns) || [];
    for (i = 0; i < reqPatterns.length; i++) {
      var pat = reqPatterns[i];
      var re = pat instanceof RegExp ? pat : new RegExp(String(pat));
      if (!re.test(src)) errorsSpec.push("Missing required spec pattern: " + String(pat));
    }
    var forbidden = (taskSpec && taskSpec.forbiddenPatterns) || [/\bTODO\b/, /\bFIXME\b/, /NotImplemented/i];
    for (i = 0; i < forbidden.length; i++) {
      var fRe = forbidden[i] instanceof RegExp ? forbidden[i] : new RegExp(String(forbidden[i]));
      if (fRe.test(src)) errorsSpec.push("Forbidden placeholder/spec violation matched: " + String(forbidden[i]));
    }
    if (typeof opts.specCheck === "function") {
      var customSpec = opts.specCheck(src, taskSpec);
      if (customSpec && !customSpec.ok && customSpec.errors) {
        errorsSpec = errorsSpec.concat(customSpec.errors);
      }
    }
    var stage1 = { ok: errorsSpec.length === 0, stage: "spec_compliance", errors: errorsSpec };

    /* Stage 2: Code & Craft Quality (only authoritative after Stage 1 passes) */
    if (!src.replace(/\s+/g, "").length) errorsQuality.push("Empty code artifact");
    if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(src)) {
      errorsQuality.push("Silent empty catch block swallows errors");
    }
    if (typeof opts.qualityCheck === "function") {
      var customQual = opts.qualityCheck(src, taskSpec);
      if (customQual && !customQual.ok && customQual.errors) {
        errorsQuality = errorsQuality.concat(customQual.errors);
      }
    }
    var stage2 = { ok: errorsQuality.length === 0, stage: "code_quality", errors: errorsQuality };

    return {
      ok: stage1.ok && stage2.ok,
      specCompliance: stage1,
      codeQuality: stage2
    };
  }

  /* Executes a decomposed plan task-by-task, giving each subagent a FRESH context window
     (zero accumulated chat pollution across tasks) and gating each task with Two-Stage Review. */
  function SubagentTaskRunner(opts) {
    opts = opts || {};
    this.spawnSubagent = opts.spawnSubagent; /* function(freshContext, cb(err, { code, testResult })) */
    this.specCheck = opts.specCheck || null;
    this.qualityCheck = opts.qualityCheck || null;
  }

  SubagentTaskRunner.prototype.runPlan = function (planTasks, globalSpec, cb) {
    var self = this;
    if (typeof this.spawnSubagent !== "function") {
      throw new Error("SubagentTaskRunner requires spawnSubagent(freshContext, cb)");
    }
    var results = [], idx = 0;

    function nextTask() {
      if (idx >= planTasks.length) {
        return cb(null, { ok: true, completedTasks: results.length, results: results });
      }
      var t = planTasks[idx];
      /* Fresh isolated context: ONLY the global goal, this single task's spec, and clean interface summaries */
      var freshContext = {
        isolatedContextId: "subagent_task_" + (idx + 1) + "_" + String(t.id),
        goal: globalSpec ? String(globalSpec.goal || "") : "",
        task: t,
        priorArtifactSummaries: results.map(function (r) {
          return { id: r.id, title: r.title, files: r.files };
        }),
        messageHistory: [] /* Strictly empty chat history per subagent! */
      };

      self.spawnSubagent(freshContext, function (err, out) {
        if (err) return cb(err, { ok: false, failedTaskId: t.id, results: results });
        var code = (out && out.code) || "";
        var testOk = out && out.testResult ? !!out.testResult.ok : true;
        if (!testOk) {
          return cb(null, {
            ok: false,
            failedTaskId: t.id,
            stage: "tdd",
            errors: (out.testResult && out.testResult.errors) || ["subagent task failed tests"],
            results: results
          });
        }
        var review = runTwoStageReview(t, code, {
          specCheck: self.specCheck,
          qualityCheck: self.qualityCheck
        });
        if (!review.ok) {
          return cb(null, {
            ok: false,
            failedTaskId: t.id,
            stage: !review.specCompliance.ok ? "spec_compliance" : "code_quality",
            review: review,
            results: results
          });
        }
        results.push({
          id: t.id,
          title: t.title,
          files: t.files || [],
          isolatedContextId: freshContext.isolatedContextId,
          code: code,
          review: review
        });
        idx++;
        nextTask();
      });
    }

    nextTask();
  };

  /* ======================================================================
     5. BUILT-IN SOVEREIGN SUPERPOWERS SKILL DEFINITIONS (for SkillRegistry)
     ====================================================================== */
  var SUPERPOWERS_SKILLS = [
    {
      name: "superpowers-tdd",
      description: "Red-Green-Refactor gatekeeper: write failing test first, watch it fail, then write minimal code to pass.",
      anchors: ["tdd", "red-green", "unit test", "failing test", "phillips++"],
      triggers: ["test", "assert", "refactor", "verify", "spec"],
      minScore: 2,
      effortWithNotes: 0.35,
      workflowGate: "tdd",
      invariants: [
        "NEVER write production implementation code before running the new test and watching it FAIL (RED).",
        "Reject tautological tests that pass against an empty or stub implementation.",
        "Write only the minimal code required to turn the failing test GREEN, then refactor while keeping tests GREEN."
      ],
      records: [
        {
          shelf: "superpowers-tdd",
          topic: "red green refactor watch test fail first",
          fullText: "Step 1 (RED): Write a deterministic unit assertion and run it against a stub; confirm it fails for the expected reason. Step 2 (GREEN): Implement the minimal logic needed to pass. Step 3 (REFACTOR): Clean up duplication while re-running assertions."
        }
      ]
    },
    {
      name: "superpowers-systematic-debugging",
      description: "4-phase root-cause debugging protocol with a hard 3-strike architecture escalation stop.",
      anchors: ["debug", "bug", "regression", "crash", "failing", "error", "fix"],
      triggers: ["trace", "broken", "nan", "exception", "mismatch", "stall"],
      minScore: 3,
      effortWithNotes: 0.40,
      workflowGate: "systematic-debugging",
      invariants: [
        "Follow 4 phases strictly: (1) Evidence gathering, (2) Working reference pattern comparison, (3) Single-variable hypothesis, (4) Root-cause fix with regression test.",
        "NEVER apply symptom-masking patches (empty catch blocks, magic sleeps, or hardcoded test return values).",
        "3-Strike Stop: If 3 consecutive fixes fail, STOP patching immediately and re-evaluate the architecture/spec."
      ],
      records: [
        {
          shelf: "superpowers-systematic-debugging",
          topic: "four phase root cause analysis three strike architecture stop",
          fullText: "Read the exact error message and line first, compare against a working reference module, test one hypothesis at a time, and halt after 3 failed repair attempts instead of thrashing."
        }
      ]
    },
    {
      name: "superpowers-subagent-execution",
      description: "Decomposes plans into bite-sized fresh-context subagent tasks gated by Two-Stage Review and Verification-Before-Completion.",
      anchors: ["subagent", "multi-step", "implementation plan", "worktree", "two-stage review"],
      triggers: ["plan", "tasks", "isolated", "review", "complete"],
      minScore: 2,
      effortWithNotes: 0.35,
      workflowGate: "subagent-driven-development",
      invariants: [
        "Execute each plan task in a fresh context window so long-horizon context pollution never degrades small ROY3 models.",
        "Run Stage-1 Spec Compliance review BEFORE Stage-2 Code Quality review after every task.",
        "Verification-Before-Completion: NEVER declare a task done without running the verification command fresh and confirming exit code 0."
      ],
      records: [
        {
          shelf: "superpowers-subagent-execution",
          topic: "fresh context subagent two stage review verification before completion",
          fullText: "Break specs into 2-5 minute isolated tasks. Each subagent receives only its task contract, writes tests + code, passes Stage-1 Spec Compliance and Stage-2 Code Quality, and proves completion with fresh command output."
        }
      ]
    }
  ];

  function registerSuperpowersSkills(registry) {
    if (!registry || typeof registry.register !== "function") {
      throw new Error("registerSuperpowersSkills requires a SkillRegistry instance");
    }
    var added = [], i;
    for (i = 0; i < SUPERPOWERS_SKILLS.length; i++) {
      added.push(registry.register(SUPERPOWERS_SKILLS[i]));
    }
    return added;
  }

  function checkWorkspaceIsolation(info) {
    info = info || {};
    var inWorktree = !!(info.isGitWorktree || info.isolatedSandbox || info.branch && info.branch !== "main" && info.branch !== "master");
    var dirtyCount = info.uncommittedFiles !== undefined ? (info.uncommittedFiles | 0) : 0;
    return {
      isolated: inWorktree,
      cleanEnough: inWorktree || dirtyCount === 0,
      recommendation: inWorktree
        ? "Workspace isolated; safe for parallel subagent execution."
        : "Main checkout detected; create an isolated git worktree or sandbox branch before parallel mutations."
    };
  }

  var API = {
    STAGES: STAGES,
    WorkflowGatekeeper: WorkflowGatekeeper,
    runRedGreenRefactor: runRedGreenRefactor,
    SystematicDebugger: SystematicDebugger,
    runTwoStageReview: runTwoStageReview,
    SubagentTaskRunner: SubagentTaskRunner,
    SUPERPOWERS_SKILLS: SUPERPOWERS_SKILLS,
    registerSuperpowersSkills: registerSuperpowersSkills,
    checkWorkspaceIsolation: checkWorkspaceIsolation
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSuperpowers = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
