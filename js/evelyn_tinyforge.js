/* evelyn_tinyforge.js - Pure-JS port of TinyForge-style verifier-driven self-play.
   Plain ES5, zero deps, browser file:// and Node.
   Lessons from ranausmanai/tinyforge + LocalLLaMA:
     - Small models learn to USE feedback, not memorize answers.
     - Evolutionary search (pop~4, gen~3, temp~0.6) beats linear repair.
     - Rank by (passed, ok, -len); top-3 concrete evidence lines.
     - One gated generalization rewrite after pass.
     - Weak->strong repair pairs + 5:1 rehearsal + quality gate.
   UMD export: EvelynTinyForge */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var MDL = null;
  try { MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl; } catch (eM) { MDL = null; }

  var DEFAULTS = {
    population: 4,
    elites: 2,
    generations: 3,
    temperature: 0.6,
    maxPopulation: 5,
    minTemperature: 0.45,
    minDelta: 1,
    rehearsalRatio: 5,
    maxRepairPairs: 30,
    evidenceCap: 3,
    generalize: true
  };

  function clampOpts(opts) {
    opts = opts || {};
    var o = {};
    var k;
    for (k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) o[k] = DEFAULTS[k];
    for (k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    var warn = [];
    if (o.population > o.maxPopulation) {
      warn.push("population " + o.population + " clamped to " + o.maxPopulation + " (TinyForge: wider search hurt hidden+)");
      o.population = o.maxPopulation;
    }
    if (o.population < 1) o.population = 1;
    if (o.elites < 1) o.elites = 1;
    if (o.elites > o.population) o.elites = o.population;
    if (o.generations < 1) o.generations = 1;
    if (o.temperature < o.minTemperature) {
      warn.push("temperature " + o.temperature + " raised to " + o.minTemperature + " (cold sampling hurt TinyForge)");
      o.temperature = o.minTemperature;
    }
    o._warnings = warn;
    return o;
  }

  /* ---------- Verifier normalization ---------- */
  function normalizeVerdict(v, opts) {
    opts = opts || {};
    var cap = opts.evidenceCap != null ? (opts.evidenceCap | 0) : DEFAULTS.evidenceCap;
    if (cap < 1) cap = 3;
    v = v || {};
    var errors = Array.isArray(v.errors) ? v.errors.slice(0) : [];
    var evidence = Array.isArray(v.evidence) ? v.evidence.slice(0)
      : (Array.isArray(v.evidenceLines) ? v.evidenceLines.slice(0) : []);
    var total = v.total != null ? (v.total | 0) : null;
    var passed = v.passed != null ? (v.passed | 0) : null;
    var ok = !!v.ok;

    if (total == null) {
      if (passed != null && errors.length) total = passed + errors.length;
      else if (errors.length) { total = errors.length; passed = ok ? errors.length : 0; }
      else { total = 1; passed = ok ? 1 : 0; }
    }
    if (passed == null) {
      if (ok) passed = total;
      else passed = Math.max(0, total - errors.length);
    }
    if (passed > total) passed = total;
    if (passed < 0) passed = 0;

    if (!evidence.length && errors.length) {
      var i;
      for (i = 0; i < errors.length && evidence.length < cap; i++) {
        evidence.push(String(errors[i]).replace(/\s+/g, " ").slice(0, 220));
      }
    } else if (evidence.length > cap) {
      evidence = evidence.slice(0, cap);
    }

    var score = total > 0 ? (passed / total) : (ok ? 1 : 0);
    return {
      ok: ok && passed >= total && total > 0,
      passed: passed,
      total: total,
      score: score,
      errors: errors.slice(0, 12),
      evidenceLines: evidence,
      evidence: evidence
    };
  }

  function candidateKey(c) {
    var code = String((c && (c.code != null ? c.code : c.output)) || "");
    var passed = (c && c.passed != null) ? (c.passed | 0) : 0;
    var ok = !!(c && c.ok);
    return [passed, ok ? 1 : 0, -code.length];
  }

  function compareKey(a, b) {
    var ka = candidateKey(a), kb = candidateKey(b), i;
    for (i = 0; i < 3; i++) {
      if (ka[i] > kb[i]) return 1;
      if (ka[i] < kb[i]) return -1;
    }
    return 0;
  }

  function normCode(s) {
    return String(s || "").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  }

  function topUniqueElites(cands, elites) {
    elites = elites | 0;
    if (elites < 1) elites = 1;
    var sorted = (cands || []).slice().sort(function (a, b) { return -compareKey(a, b); });
    var out = [], seen = Object.create(null), i, key;
    for (i = 0; i < sorted.length && out.length < elites; i++) {
      key = normCode(sorted[i].code);
      if (!key || seen[key]) continue;
      seen[key] = 1;
      out.push(sorted[i]);
    }
    return out;
  }

  /* ---------- Prompt builders ---------- */
  function buildRepairPrompt(task, code, verdict, opts) {
    opts = opts || {};
    var v = normalizeVerdict(verdict, opts);
    var lines = v.evidenceLines.length ? v.evidenceLines : (v.errors || []).slice(0, 3);
    var fence = "```";
    return {
      role: "user",
      content:
        "Task:\n" + String(task || "") + "\n\n" +
        "Current solution scored " + v.passed + "/" + v.total +
        (v.ok ? " (all checks passed)." : ".") + "\n" +
        (lines.length ? ("Failing checks (fix these):\n- " + lines.join("\n- ") + "\n") : "") +
        "You may rewrite the whole solution. Return the complete fixed code in one fenced block.\n" +
        "Do not leave TODO stubs or placeholder comments.\n\n" +
        "Current code:\n" + fence + "\n" + String(code || "") + "\n" + fence
    };
  }

  function buildGeneralizePrompt(task, code) {
    var fence = "```";
    return {
      role: "user",
      content:
        "Task:\n" + String(task || "") + "\n\n" +
        "The solution below already passes the visible checks. Rewrite it to be simpler and more general: " +
        "remove hardcoded special cases that only serve the visible tests; prefer the simplest general rule. " +
        "Keep behavior correct. Return one complete fenced code block.\n\n" +
        fence + "\n" + String(code || "") + "\n" + fence
    };
  }

  function buildSeedMessages(task, system) {
    return [
      { role: "system", content: system || "You are a careful engineer. Reply with one fenced code block. No TODO stubs." },
      { role: "user", content: String(task || "") }
    ];
  }

  /* ---------- Fast pre-verifier (hollow stubs + JS syntax) ---------- */
  function preVerifyCode(code, opts) {
    opts = opts || {};
    var s = String(code || "");
    var errors = [], evidence = [], passed = 0, total = 0;

    function check(ok, failMsg) {
      total++;
      if (ok) passed++;
      else {
        errors.push(failMsg);
        evidence.push(failMsg);
      }
    }

    check(!!s.replace(/\s+/g, "").length, "empty code");
    var todoRe = /\/\/\s*TODO\b|\/\*\s*TODO\b/i;
    check(!todoRe.test(s), "hollow stub: literal TODO comment found");
    var placeRe = /\/\/\s*add meshes|\/\*\s*update DOM from state\s*\*\/|<!--\s*structure\s*-->/i;
    check(!placeRe.test(s), "hollow stub: placeholder structure left in output");

    if (opts.checkSyntax !== false) {
      var scriptBodies = [];
      var html = /^\s*(<!DOCTYPE\s+html|<html)\b/i.test(s);
      if (html) {
        var re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi, m;
        while ((m = re.exec(s)) !== null) {
          if (!/\bsrc\s*=/i.test(m[0].slice(0, m[0].indexOf(">")))) scriptBodies.push(m[1]);
        }
      } else if (/\bfunction\b|\bconst\b|\blet\b|\bvar\b/.test(s)) {
        scriptBodies.push(s);
      }
      var si;
      for (si = 0; si < scriptBodies.length; si++) {
        var body = scriptBodies[si];
        if (!body || !body.replace(/\s+/g, "").length) continue;
        try {
          /* eslint-disable no-new-func */
          new Function(body);
          /* eslint-enable no-new-func */
          passed++; total++;
        } catch (eSyn) {
          total++;
          var msg = "JS syntax: " + String(eSyn && eSyn.message || eSyn).slice(0, 160);
          errors.push(msg);
          evidence.push(msg);
        }
      }
    }

    var ok = errors.length === 0;
    return normalizeVerdict({ ok: ok, passed: passed, total: Math.max(total, 1), errors: errors, evidence: evidence }, opts);
  }

  /* ---------- Evolutionary search ---------- */
  /**
   * evolveTask(opts, cb)
   * opts: {
   *   task, generate(messages, genOpts, cb),  // cb(err, text)
   *   verify(code) -> verdict | verifyAsync(code, cb),
   *   extractCode(text) -> code|null,
   *   population, elites, generations, temperature, generalize,
   *   system, seed
   * }
   * cb(err, { best, history, candidates, repairPairs, generalized, warnings })
   */
  function evolveTask(opts, cb) {
    opts = clampOpts(opts);
    var task = opts.task || "";
    var generate = opts.generate;
    var extractCode = opts.extractCode || function (t) { return String(t || ""); };
    var verifySync = opts.verify || null;
    var verifyAsync = opts.verifyAsync || null;
    if (typeof generate !== "function") {
      cb(new Error("evolveTask needs opts.generate(messages, genOpts, cb)"));
      return;
    }

    function runVerify(code, done) {
      var pre = preVerifyCode(code, { checkSyntax: opts.preVerifySyntax !== false });
      if (!pre.ok && opts.preVerifyFailFast !== false) {
        done(null, pre);
        return;
      }
      function merge(v) {
        var n = normalizeVerdict(v, opts);
        if (!pre.ok) {
          n.errors = (pre.errors || []).concat(n.errors || []).slice(0, 12);
          n.evidenceLines = (pre.evidenceLines || []).concat(n.evidenceLines || []).slice(0, opts.evidenceCap);
          n.evidence = n.evidenceLines;
          n.passed = Math.min(n.passed, Math.max(0, n.total - n.errors.length));
          n.ok = false;
          n.score = n.total > 0 ? n.passed / n.total : 0;
        }
        done(null, n);
      }
      if (verifyAsync) {
        try {
          verifyAsync(code, function (err, v) {
            if (err) merge({ ok: false, errors: [String(err.message || err)] });
            else merge(v);
          });
        } catch (eA) {
          merge({ ok: false, errors: [String(eA.message || eA)] });
        }
      } else if (verifySync) {
        try { merge(verifySync(code)); } catch (eV) {
          merge({ ok: false, errors: [String(eV.message || eV)] });
        }
      } else {
        merge(pre);
      }
    }

    var allCands = [];
    var history = [];
    var gen = 0;
    var elites = [];
    var generalized = false;

    function makeCand(code, verdict, meta) {
      var v = normalizeVerdict(verdict, opts);
      return {
        code: String(code || ""),
        ok: v.ok,
        passed: v.passed,
        total: v.total,
        score: v.score,
        errors: v.errors,
        evidenceLines: v.evidenceLines,
        generation: meta && meta.generation != null ? meta.generation : gen,
        seedIndex: meta && meta.seedIndex != null ? meta.seedIndex : 0,
        kind: (meta && meta.kind) || "seed"
      };
    }

    function generateOne(messages, genOpts, done) {
      generate(messages, genOpts || {}, function (err, text) {
        if (err) { done(err); return; }
        var code = extractCode(text);
        if (!code) {
          done(null, makeCand("", { ok: false, errors: ["no_fenced_block"], passed: 0, total: 1 }, genOpts));
          return;
        }
        runVerify(code, function (e2, v) {
          if (e2) { done(e2); return; }
          done(null, makeCand(code, v, genOpts));
        });
      });
    }

    function seedPopulation(done) {
      var left = opts.population, i, got = [], failed = null;
      if (left === 0) { done(null, []); return; }
      for (i = 0; i < opts.population; i++) {
        (function (idx) {
          var msgs = buildSeedMessages(task, opts.system);
          generateOne(msgs, {
            temperature: opts.temperature,
            seed: (opts.seed || 0) + idx * 17 + 1,
            generation: 0,
            seedIndex: idx,
            kind: "seed"
          }, function (err, cand) {
            if (failed) return;
            if (err) { failed = err; done(err); return; }
            got.push(cand);
            allCands.push(cand);
            left--;
            if (left === 0) done(null, got);
          });
        })(i);
      }
    }

    function mutateElites(parents, done) {
      var jobs = [], i, j;
      for (i = 0; i < parents.length; i++) {
        for (j = 0; j < Math.max(1, Math.ceil(opts.population / Math.max(1, parents.length))); j++) {
          jobs.push({ parent: parents[i], slot: i * 10 + j });
        }
      }
      jobs = jobs.slice(0, opts.population);
      var left = jobs.length, got = [], failed = null;
      if (!left) { done(null, []); return; }
      jobs.forEach(function (job) {
        var p = job.parent;
        var repairMsg = buildRepairPrompt(task, p.code, p, opts);
        var msgs = [
          { role: "system", content: opts.system || "You are a careful engineer. Reply with one fenced code block." },
          repairMsg
        ];
        generateOne(msgs, {
          temperature: opts.temperature,
          seed: (opts.seed || 0) + 1000 + gen * 50 + job.slot,
          generation: gen,
          seedIndex: job.slot,
          kind: "mutate"
        }, function (err, cand) {
          if (failed) return;
          if (err) { failed = err; done(err); return; }
          got.push(cand);
          allCands.push(cand);
          left--;
          if (left === 0) done(null, got);
        });
      });
    }

    function maybeGeneralize(best, done) {
      if (!opts.generalize || !best || !best.ok) {
        done(null, best);
        return;
      }
      var msgs = [
        { role: "system", content: opts.system || "You are a careful engineer." },
        buildGeneralizePrompt(task, best.code)
      ];
      generateOne(msgs, {
        temperature: Math.max(opts.minTemperature, opts.temperature * 0.5),
        seed: (opts.seed || 0) + 9000,
        generation: gen,
        kind: "generalize"
      }, function (err, refined) {
        if (err) { done(null, best); return; }
        allCands.push(refined);
        if (compareKey(refined, best) >= 0) {
          generalized = true;
          history.push({ stage: "generalize", kept: true, passed: refined.passed, len: refined.code.length });
          done(null, refined);
        } else {
          history.push({ stage: "generalize", kept: false, passed: refined.passed, len: refined.code.length });
          done(null, best);
        }
      });
    }

    function afterGen(pop) {
      elites = topUniqueElites(allCands, opts.elites);
      history.push({
        generation: gen,
        population: pop.length,
        bestPassed: elites[0] ? elites[0].passed : 0,
        bestOk: !!(elites[0] && elites[0].ok),
        bestLen: elites[0] ? elites[0].code.length : 0
      });
      if (elites[0] && elites[0].ok) {
        maybeGeneralize(elites[0], finish);
        return;
      }
      gen++;
      if (gen >= opts.generations) {
        finish(null, elites[0] || null);
        return;
      }
      mutateElites(elites.length ? elites : pop, function (err, kids) {
        if (err) { cb(err); return; }
        afterGen(kids);
      });
    }

    function finish(err, best) {
      if (err) { cb(err); return; }
      var finalBest = best || elites[0] || null;
      var pairs = extractRepairPairs(allCands, {
        task: task,
        taskId: opts.taskId,
        minDelta: opts.minDelta
      });
      cb(null, {
        best: finalBest,
        history: history,
        candidates: allCands,
        repairPairs: pairs.pairs,
        roy3Rows: pairs.roy3Rows,
        chatPairs: pairs.chatPairs,
        generalized: generalized,
        warnings: opts._warnings || [],
        opts: {
          population: opts.population,
          elites: opts.elites,
          generations: opts.generations,
          temperature: opts.temperature
        }
      });
    }

    seedPopulation(function (err, pop) {
      if (err) { cb(err); return; }
      afterGen(pop);
    });
  }

  /* ---------- Repair pair extraction ---------- */
  function isHeldOut(taskId) {
    if (!taskId) return false;
    if (MDL && MDL.isHeldOutTaskId) return !!MDL.isHeldOutTaskId(taskId);
    return false;
  }

  function extractRepairPairs(candidates, opts) {
    opts = opts || {};
    var minDelta = opts.minDelta != null ? (opts.minDelta | 0) : DEFAULTS.minDelta;
    if (minDelta < 1) minDelta = 1;
    var taskId = opts.taskId || null;
    var task = opts.task || "";
    var sealed = isHeldOut(taskId);
    var pairs = [], roy3Rows = [], chatPairs = [], i, j, a, b, delta;

    if (sealed) {
      return { pairs: [], roy3Rows: [], chatPairs: [], sealed: true, reason: "held-out taskId" };
    }

    var list = (candidates || []).slice().sort(function (x, y) { return -compareKey(x, y); });
    for (i = 0; i < list.length; i++) {
      for (j = i + 1; j < list.length; j++) {
        a = list[i]; /* stronger first after sort */
        b = list[j];
        if (!a.code || !b.code) continue;
        if (normCode(a.code) === normCode(b.code)) continue;
        delta = (a.passed | 0) - (b.passed | 0);
        if (delta < minDelta) continue;
        var weak = b, strong = a;
        var evidence = (weak.evidenceLines || weak.errors || []).slice(0, DEFAULTS.evidenceCap);
        var prompt =
          "FIX code that scored " + weak.passed + "/" + weak.total + ".\n" +
          (task ? ("Task: " + String(task).slice(0, 400) + "\n") : "") +
          (evidence.length ? ("Errors:\n- " + evidence.join("\n- ") + "\n") : "") +
          "Broken:\n" + String(weak.code).slice(0, 1200);
        var target = String(strong.code).slice(0, 1600);
        var pair = {
          prompt: prompt,
          target: target,
          weakCode: weak.code,
          strongCode: strong.code,
          weakPassed: weak.passed,
          strongPassed: strong.passed,
          delta: delta,
          evidence: evidence,
          taskId: taskId,
          heads: [0.55, 0, 1, /three|SceneIR|buildScene/i.test(task) ? 1 : 0, /html|WebIR|landing|dashboard/i.test(task) ? 1 : 0]
        };
        pairs.push(pair);
        roy3Rows.push({ prompt: prompt, target: target, heads: pair.heads, meta: { kind: "repair", delta: delta, taskId: taskId } });
        chatPairs.push({
          messages: [
            { role: "user", content: prompt },
            { role: "assistant", content: "```\n" + target + "\n```" }
          ],
          meta: { delta: delta, taskId: taskId }
        });
      }
    }
    return { pairs: pairs, roy3Rows: roy3Rows, chatPairs: chatPairs, sealed: false };
  }

  /* Extract repair pairs from EvelynCodeLoop history (linear or evo). */
  function pairsFromLoopResult(task, loopResult, opts) {
    opts = opts || {};
    var taskId = opts.taskId || null;
    if (isHeldOut(taskId)) return { pairs: [], roy3Rows: [], chatPairs: [], sealed: true };
    var hist = (loopResult && loopResult.history) || [];
    var cands = [];
    var i, h;
    for (i = 0; i < hist.length; i++) {
      h = hist[i];
      if (h.code == null && h.draft == null) continue;
      var code = h.code != null ? h.code : h.draft;
      var v = normalizeVerdict({
        ok: !!h.ok,
        passed: h.passed,
        total: h.total,
        errors: h.errors || []
      }, opts);
      cands.push({
        code: code,
        ok: v.ok,
        passed: v.passed,
        total: v.total,
        errors: v.errors,
        evidenceLines: v.evidenceLines
      });
    }
    if (loopResult && loopResult.code) {
      cands.push({
        code: loopResult.code,
        ok: !!loopResult.ok,
        passed: loopResult.passed != null ? loopResult.passed : (loopResult.ok ? 1 : 0),
        total: loopResult.total != null ? loopResult.total : 1,
        errors: [],
        evidenceLines: loopResult.evidenceLines || []
      });
    }
    return extractRepairPairs(cands, { task: task, taskId: taskId, minDelta: opts.minDelta });
  }

  /* ---------- Rehearsal mixer ---------- */
  function mixWithRehearsal(repairPairs, rehearsalPairs, opts) {
    opts = opts || {};
    var ratio = opts.rehearsalRatio != null ? Number(opts.rehearsalRatio) : DEFAULTS.rehearsalRatio;
    if (!(ratio > 0)) ratio = 5;
    var maxR = opts.maxRepairPairs != null ? (opts.maxRepairPairs | 0) : DEFAULTS.maxRepairPairs;
    if (maxR < 1) maxR = 30;
    var repairs = (repairPairs || []).slice(0, maxR);
    var rehearse = rehearsalPairs || [];
    var want = Math.round(repairs.length * ratio);
    var out = repairs.slice();
    var i, rng = opts.rng;
    if (!rehearse.length) return { rows: out, repairCount: repairs.length, rehearsalCount: 0, ratio: ratio };
    for (i = 0; i < want; i++) {
      var idx = rng && typeof rng.next === "function"
        ? Math.floor(rng.next() * rehearse.length)
        : (i % rehearse.length);
      out.push(rehearse[idx]);
    }
    return { rows: out, repairCount: repairs.length, rehearsalCount: want, ratio: ratio };
  }

  /* ---------- Dual-mode quality gate ---------- */
  /**
   * runQualityGate({ before, after, minInLoopDelta, minColdDelta })
   * before/after: { coldPassed, coldTotal, loopPassed, loopTotal } or probe summaries
   */
  function summarizeProbe(probe) {
    probe = probe || {};
    return {
      coldPassed: probe.coldPassed | 0,
      coldTotal: probe.coldTotal | 0,
      loopPassed: probe.loopPassed | 0,
      loopTotal: probe.loopTotal | 0,
      taskPass: probe.taskPass | 0,
      taskTotal: probe.taskTotal | 0
    };
  }

  function runQualityGate(opts) {
    opts = opts || {};
    var before = summarizeProbe(opts.before);
    var after = summarizeProbe(opts.after);
    var minLoop = opts.minInLoopDelta != null ? Number(opts.minInLoopDelta) : 0;
    var minCold = opts.minColdDelta != null ? Number(opts.minColdDelta) : -1e9;
    var loopDelta = after.loopPassed - before.loopPassed;
    var coldDelta = after.coldPassed - before.coldPassed;
    var taskDelta = after.taskPass - before.taskPass;

    if (after.loopTotal > 0 && before.loopTotal > 0 && loopDelta < minLoop) {
      return { keep: false, reason: "in-loop feedback regress (" + before.loopPassed + "->" + after.loopPassed + ")", before: before, after: after, loopDelta: loopDelta, coldDelta: coldDelta };
    }
    if (after.taskTotal > 0 && taskDelta < 0) {
      return { keep: false, reason: "task pass regress (" + before.taskPass + "->" + after.taskPass + ")", before: before, after: after, loopDelta: loopDelta, coldDelta: coldDelta };
    }
    if (coldDelta < minCold) {
      return { keep: false, reason: "cold pass below floor", before: before, after: after, loopDelta: loopDelta, coldDelta: coldDelta };
    }
    return {
      keep: true,
      reason: loopDelta > 0 ? "in-loop improved" : (coldDelta > 0 ? "cold improved" : "no regress"),
      before: before,
      after: after,
      loopDelta: loopDelta,
      coldDelta: coldDelta
    };
  }

  /* ---------- Experiment journal ---------- */
  function ExperimentJournal(opts) {
    opts = opts || {};
    this.runs = [];
    this.targetHiddenPlus = opts.targetHiddenPlus != null ? opts.targetHiddenPlus : null;
    this.targetPassed = opts.targetPassed != null ? opts.targetPassed : null;
  }

  ExperimentJournal.prototype.addRun = function (row) {
    row = row || {};
    row.ts = row.ts || Date.now();
    this.runs.push(row);
    return row;
  };

  ExperimentJournal.prototype.shouldStop = function () {
    var i, r;
    for (i = 0; i < this.runs.length; i++) {
      r = this.runs[i];
      if (this.targetHiddenPlus != null && (r.hiddenPlus | 0) >= this.targetHiddenPlus) return true;
      if (this.targetPassed != null && (r.passed | 0) >= this.targetPassed) return true;
    }
    return false;
  };

  ExperimentJournal.prototype.ranked = function () {
    return this.runs.slice().sort(function (a, b) {
      /* Primary: public passed; then hidden+; then faster. */
      var ap = a.passed | 0, bp = b.passed | 0;
      if (bp !== ap) return bp - ap;
      var ah = a.hiddenPlus | 0, bh = b.hiddenPlus | 0;
      if (bh !== ah) return bh - ah;
      var at = a.ms | 0, bt = b.ms | 0;
      return at - bt;
    });
  };

  ExperimentJournal.prototype.toJsonl = function () {
    var i, lines = [];
    for (i = 0; i < this.runs.length; i++) lines.push(JSON.stringify(this.runs[i]));
    return lines.join("\n") + (lines.length ? "\n" : "");
  };

  ExperimentJournal.prototype.toMarkdown = function () {
    var ranked = this.ranked(), i, r, lines = [];
    lines.push("# TinyForge experiment journal");
    lines.push("");
    lines.push("| rank | name | passed | hidden+ | ms | note |");
    lines.push("| --- | --- | ---: | ---: | ---: | --- |");
    for (i = 0; i < ranked.length; i++) {
      r = ranked[i];
      lines.push("| " + (i + 1) + " | " + (r.name || r.id || "?") + " | " +
        (r.passed != null ? r.passed : "") + "/" + (r.total != null ? r.total : "") + " | " +
        (r.hiddenPlus != null ? r.hiddenPlus : "") + " | " + (r.ms | 0) + " | " +
        String(r.note || r.reason || "").replace(/\|/g, "/") + " |");
    }
    lines.push("");
    if (this.shouldStop()) lines.push("Early stop target met.");
    return lines.join("\n");
  };

  var API = {
    DEFAULTS: DEFAULTS,
    clampOpts: clampOpts,
    normalizeVerdict: normalizeVerdict,
    candidateKey: candidateKey,
    compareKey: compareKey,
    topUniqueElites: topUniqueElites,
    buildRepairPrompt: buildRepairPrompt,
    buildGeneralizePrompt: buildGeneralizePrompt,
    buildSeedMessages: buildSeedMessages,
    preVerifyCode: preVerifyCode,
    evolveTask: evolveTask,
    extractRepairPairs: extractRepairPairs,
    pairsFromLoopResult: pairsFromLoopResult,
    mixWithRehearsal: mixWithRehearsal,
    runQualityGate: runQualityGate,
    ExperimentJournal: ExperimentJournal,
    isHeldOut: isHeldOut
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTinyForge = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
