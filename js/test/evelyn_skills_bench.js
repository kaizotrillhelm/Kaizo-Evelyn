/* evelyn_skills_bench.js - Inkling with and without Evelyn's notes and skills, on basic tasks and on three.js scenes.
   node js/test/evelyn_skills_bench.js --port 1249 --backend llama.cpp --model inkling --out tests/tmp/skills_bench/llama
   node js/test/evelyn_skills_bench.js --port 1234 --backend lmstudio --model thinkingmachines/inkling-2-mini --out tests/tmp/skills_bench/lmstudio
   Options: --suite basic,three,photo  --trials 2  --conds alone,loop,notes,skill,skillcal  --maxtokens 6000  --wait-idle 1
   Nothing is started or stopped here: the server is the caller's, and it took its turn in the GPU queue.

   Conditions (same task, same seed in every condition; the seed makes a run repeatable, it does not make it a fair sample):
     alone     one call, effort high, no notes, the code is not run before the score
     loop      the run-and-repair loop with no notes (notes OFF)
     notes     the loop plus verified notes retrieved from an OffsetShelfStore (notes ON)
     skill     the loop with a skill: its invariants and its BM25 cards (the same notes, plus the craft notes and a visual-quality
               system prompt for three.js), the effort the skill suggests; for three.js the loop's checker also runs the visual checks
     skillcal  the same, with the Caldera graphics skill registered next to the craft skill (shows what a trigger that is too wide does)
   The grounded questions (suite basic, kind qa) have no loop: alone, notes and skill only.
   Every final code is also run through the visual checks of js/evelyn_visual_craft.js and the result is recorded (visualErrors),
   whatever the condition, so the conditions can be compared on it. The notes were written by the same hand as the checks.
   Plain ES5. */
(function () {
  "use strict";
  var fs = require("fs");
  var path = require("path");
  var http = require("http");
  var cp = require("child_process");
  var crypto = require("crypto");
  var os = require("os");
  var S = require("../evelyn_stream.js");
  var A = require("../evelyn_inkling_agent.js");
  var CL = require("../evelyn_inkling_codeloop.js");
  var Skills = require("../evelyn_skills.js");
  var Caldera = require("../skill_caldera_graphics.js");
  var VC = require("../evelyn_visual_craft.js");
  var MDL = require("../evelyn_mdl.js");
  var TT = require("./threejs_tasks.js");
  var BT = require("./basic_tasks.js");

  function arg(n, d) { var i = process.argv.indexOf("--" + n); return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d; }
  var PORT = Number(arg("port", 1249)), HOST = arg("host", "127.0.0.1"), MODEL = arg("model", "inkling"), BACKEND = arg("backend", "llama.cpp");
  var TRIALS = Number(arg("trials", 2)), MAXTOK = Number(arg("maxtokens", 6000));
  var SUITES = String(arg("suite", "basic,three")).split(",");
  var CONDS = String(arg("conds", "alone,loop,notes,skill,skillcal")).split(",");
  var OUT = path.resolve(arg("out", path.join(__dirname, "..", "..", "tests", "tmp", "skills_bench", BACKEND)));
  var WAIT_IDLE = arg("wait-idle", "0") === "1";
  var ONLY = arg("only", null) ? String(arg("only", "")).split(",") : null;   /* task ids, for a short run */
  var SERVER_INFO = arg("server-info", null);   /* a file whose last JSON line is the server start line (card, cache type, context) */
  var AB_REVERSE = arg("ab-reverse", "0") === "1";   /* run [A,B] then [B,A] per budget/config to cancel OS file-cache warmth bias */
  var USE_DRIVER = arg("stream-driver", "0") === "1"; /* SSE driver: captures ttftMs, promptTps, decodeTps, timings */
  var CAPTURE_METRICS = arg("metrics", "0") === "1";  /* before/after GET /metrics deltas */
  var META = null;
  var Drv = null;
  try { Drv = require("../evelyn_gguf_driver.js"); } catch (eD) { Drv = null; }
  fs.mkdirSync(path.join(OUT, "code"), { recursive: true });

  var VISUAL_WORKER = path.join(__dirname, "three_verify_worker.js");
  var VISUAL_MODULE = path.join(__dirname, "..", "evelyn_visual_craft.js");
  function isThree(s) { return s === "three" || s === "photo"; }
  var SYSTEM_PLAIN = "You are a careful engineer.";

  /* ---------- stores and skills ---------- */
  function store(records) { var s = new S.OffsetShelfStore(); s.buildFromRecords(records); return s; }
  var STORES = { three: store(TT.NOTES), photo: store(TT.NOTES.concat(TT.NOTES_PHOTO)), basic: store(BT.NOTES), qa: store(BT.QA_NOTES) };

  function skillRegistry(suite, withCaldera) {
    var reg = new Skills.SkillRegistry();
    if (isThree(suite)) {
      reg.register({
        name: "threejs-craft", description: "three.js r187 scenes: verified API notes and visual craft",
        triggers: ["three.js", "buildscene"], effortWithNotes: 0.30, effortNoNotes: 0.50,
        invariants: [
          "Reply with one function buildScene(THREE) that returns { scene, camera, update }; update(t) sets all animated state as a pure function of t.",
          "Obey every object count, geometry type and API name of the task exactly; add visual quality without adding meshes (Points, Sprite, fog).",
          "Use a strong key light with a weak ambient light, MeshStandardMaterial on lit objects, and frame the subject to fill about 60 percent of the view."
        ],
        records: TT.NOTES.concat(suite === "photo" ? TT.NOTES_PHOTO : [], VC.allCraftNotes ? VC.allCraftNotes() : VC.THREE_VISUAL_CRAFT_NOTES)
      });
    } else if (suite === "basic") {
      reg.register({
        name: "js-functions", description: "small pure JavaScript functions",
        triggers: ["function"], effortWithNotes: 0.30, effortNoNotes: 0.50,
        invariants: ["Define the function with the exact name and parameter order of the task; return the result; do not print it; do not change the input."],
        records: BT.NOTES
      });
    } else {
      reg.register({
        name: "brindlewick-lore", description: "facts about Brindlewick", triggers: ["brindlewick"],
        effortWithNotes: 0.30, effortNoNotes: 0.50,
        invariants: ["Answer only from the verified notes; if they do not hold the fact, say so."],
        records: BT.QA_NOTES
      });
    }
    if (withCaldera) Caldera.registerCalderaGraphicsSkill(reg);
    return reg;
  }

  /* ---------- jobs ---------- */
  var jobs = [];
  SUITES.forEach(function (suite) {
    var items = suite === "basic"
      ? Object.keys(BT.TASKS).map(function (id) { return { suite: "basic", kind: "code", task: id, text: BT.TASKS[id].text }; })
          .concat(Object.keys(BT.QA).map(function (id) { return { suite: "basic", kind: "qa", task: id, text: BT.QA[id].text }; }))
      : Object.keys(TT.TASKS).filter(function (id) { return (suite === "photo") === (id === "photo"); })
          .map(function (id) { return { suite: suite, kind: "code", task: id, text: TT.TASKS[id].text }; });
    if (ONLY) items = items.filter(function (it) { return ONLY.indexOf(it.task) >= 0; });
    items.forEach(function (it, ti) {
      for (var tr = 0; tr < TRIALS; tr++) CONDS.forEach(function (cond) {
        if (it.kind === "qa" && (cond === "loop" || cond === "skillcal")) return;
        if (cond === "skillcal" && !isThree(suite)) return;
        jobs.push({ suite: it.suite, kind: it.kind, task: it.task, text: it.text, trial: tr, cond: cond, seed: 2000 + ti * 100 + tr, abPass: 0 });
      });
    });
  });
  /* Reversed-order A/B: append a second pass with conditions reversed so OS file-cache warmth cannot bias one setup. */
  if (AB_REVERSE) {
    var rev = [];
    for (var ji = jobs.length - 1; ji >= 0; ji--) {
      var j2 = {};
      for (var jk in jobs[ji]) j2[jk] = jobs[ji][jk];
      j2.abPass = 1;
      rev.push(j2);
    }
    jobs = jobs.concat(rev);
  }
  var key = function (j) { return [j.suite, j.task, j.trial, j.cond, "ab" + (j.abPass || 0)].join("/"); };

  var resultsPath = path.join(OUT, "results.json"), results = [], probe = null, serverCtx = null;
  if (fs.existsSync(resultsPath)) { try { var prev = JSON.parse(fs.readFileSync(resultsPath, "utf8")); results = prev.results || []; probe = prev.probe || null; META = prev.meta || null; } catch (e) { results = []; } }
  var done = {};
  results.forEach(function (r) { done[key(r)] = true; });

  /* log: an array; every call is recorded in it with its messages, its reply, its thinking text and its numbers */
  function client(seed, log) {
    var c = new A.InklingClient({ host: HOST, port: PORT, model: MODEL, maxTokens: MAXTOK, temperature: 0.6, timeoutMs: 900000, extra: { seed: seed } });
    if (!log) return c;
    var inner = c.chat;
    c.chat = function (messages, effort, cb) {
      var t0 = Date.now(), entry = { round: log.length, effort: effort, promptChars: JSON.stringify(messages).length };
      c.lastRaw = null; c.lastFinish = null; c.lastThinkingChars = 0;
      inner.call(c, messages, effort, function (err, text) {
        entry.ms = Date.now() - t0;
        entry.promptTokens = c.lastUsage ? c.lastUsage.prompt_tokens : null;
        entry.completionTokens = c.lastUsage ? c.lastUsage.completion_tokens : null;
        entry.finishReason = c.lastFinish || null;
        entry.thinkingChars = c.lastThinkingChars || 0;
        entry.replyChars = text ? text.length : 0;
        entry.error = err ? String(err.message || err).slice(0, 200) : null;
        log.push({ meta: entry, messages: messages, reply: text || null, reasoning: (c.lastRaw && c.lastRaw.reasoning_content) || null });
        cb(err, text);
      });
    };
    return c;
  }

  /* what the search found for a task: the topics and scores, and how sure it was */
  function retrievalOf(st, text) {
    if (!st || typeof st.searchScored !== "function") return null;
    var sc = st.searchScored(text, 4);
    return { topScore: sc.topScore, relGap: sc.relGap, hits: sc.hits.map(function (h) { return { shelf: h.shelf, id: h.id, topic: h.topic, score: h.score }; }) };
  }

  /* ---------- verifiers ---------- */
  function verifyThree(task, code, visual) {
    var args = ["--permission", "--allow-fs-read=" + VISUAL_WORKER, "--allow-fs-read=" + path.dirname(TT.THREE_CJS)];
    if (visual) args.push("--allow-fs-read=" + VISUAL_MODULE);
    args.push(VISUAL_WORKER, TT.THREE_CJS, task);
    if (visual) args.push("visual");
    var r = cp.spawnSync(process.execPath, args, { input: code, encoding: "utf8", timeout: 20000 });
    if (r.error) return { ok: false, errors: ["verifier could not run: " + r.error.message] };
    var line = (r.stdout || "").trim().split("\n").pop();
    try { return JSON.parse(line); } catch (e) { return { ok: false, errors: ["verifier gave no result: " + String((r.stderr || r.stdout || "").slice(0, 200))] }; }
  }
  function verifier(job, visual) {
    if (isThree(job.suite)) return function (code) { return verifyThree(job.task, code, visual); };
    return function (code) { return BT.verifyCode(job.task, code); };
  }

  /* ---------- the conditions ---------- */
  function finishCode(job, code, base, cb) {
    if (code) {
      var dir = path.join(OUT, "code", job.suite, job.task);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, job.cond + "_run" + (job.trial + 1) + ".js"), code.replace(/\s+$/, "") + "\n");
      if (isThree(job.suite) && base.ok) {
        var v = verifyThree(job.task, code, true);
        base.visualErrors = v.ok ? [] : v.errors;
      }
    }
    base.code = code || null;
    cb(base);
  }

  function runCode(job, cb) {
    var c = client(job.seed, job.log), t0 = Date.now(), tokens = 0, marker = isThree(job.suite) ? "buildScene" : BT.TASKS[job.task].fn;
    var tools = { activeSkills: [], hits: 0 }, loopOpts = { client: c, marker: marker, maxRepairs: 2, verify: verifier(job, false), system: SYSTEM_PLAIN,
      onCall: function (info) { if (info.usage) tokens += info.usage.completion_tokens || 0; } };

    if (job.cond === "alone") {
      c.chat([{ role: "system", content: SYSTEM_PLAIN }, { role: "user", content: job.text }], "high", function (err, text) {
        var tk = c.lastUsage ? c.lastUsage.completion_tokens : 0;
        if (err) return cb({ ok: false, firstDraftOk: false, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: ["no reply: " + err.message] });
        var code = CL.extractCode(text, marker);
        if (!code) return cb({ ok: false, firstDraftOk: false, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: ["the reply has no closed fenced code block"] });
        var v = verifier(job, false)(code);
        finishCode(job, code, {
          ok: v.ok, firstDraftOk: v.ok, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: v.errors,
          prequentialFaults: v.ok ? 0 : Math.min(8, (v.errors || []).length),
          programBytes: 0
        }, cb);
      });
      return;
    }
    if (job.cond === "notes") loopOpts.store = STORES[job.suite];
    if (job.cond === "skill" || job.cond === "skillcal") {
      var pkt = skillRegistry(job.suite, job.cond === "skillcal").prepare(job.text, { topK: 4, maxSkills: 2 });
      tools.activeSkills = pkt.activeSkills;
      if (pkt.activeSkills.length) {
        loopOpts.store = pkt.store;
        loopOpts.system = (isThree(job.suite) ? VC.VISUAL_SYSTEM : SYSTEM_PLAIN) + "\n\n" + pkt.systemAddition;
        loopOpts.scheduleWith = [pkt.suggestedEffort, pkt.suggestedEffort / 2, 0.05];
        if (isThree(job.suite)) loopOpts.verify = verifier(job, true);
      }
    }
    /* three.js loop/notes/skill: many moderate repair passes (stall if the same errors repeat). */
    if (isThree(job.suite) && CL.graphicsLoopOpts) loopOpts = CL.graphicsLoopOpts(loopOpts);
    var retr = retrievalOf(loopOpts.store, job.text);
    new CL.EvelynCodeLoop(loopOpts).run(job.text, function (err, r) {
      if (err) return cb({ ok: false, firstDraftOk: false, calls: 0, rounds: 0, tokens: tokens, ms: Date.now() - t0, errors: [String(err.message || err)], activeSkills: tools.activeSkills });
      var last = r.history[r.history.length - 1];
      /* the pass is always the structural checker; a skill run that passed its own (structural + visual) checker also passes this one */
      var ok = r.ok;
      if (ok && job.cond.indexOf("skill") === 0 && isThree(job.suite)) ok = verifyThree(job.task, r.code, false).ok;
      finishCode(job, r.code, {
        ok: ok, firstDraftOk: r.firstDraftOk, calls: r.calls, rounds: r.rounds, tokens: tokens, ms: Date.now() - t0,
        errors: ok ? [] : last.errors, retrieval: retr, history: r.history, hits: r.hits, efforts: r.efforts, exhausted: r.exhausted,
        activeSkills: tools.activeSkills,
        prequentialFaults: r.prequentialFaults !== undefined ? r.prequentialFaults : (MDL.prequentialFaults ? MDL.prequentialFaults(r.history) : 0),
        programBytes: r.programBytes !== undefined ? r.programBytes : 0
      }, cb);
    });
  }

  function runQa(job, cb) {
    var c = client(job.seed, job.log), t0 = Date.now(), messages, effort = "high", active = [], qaHits = null;
    if (job.cond === "alone") messages = [{ role: "system", content: SYSTEM_PLAIN }, { role: "user", content: job.text }];
    else {
      var hits, system = SYSTEM_PLAIN + " Answer only from the verified notes; if they do not hold the fact, say so.";
      effort = job.cond === "notes" ? "low" : 0.3;
      if (job.cond === "notes") hits = STORES.qa.searchFull(job.text, 3);
      else {
        var pkt = skillRegistry("qa", false).prepare(job.text, { topK: 3 });
        active = pkt.activeSkills; hits = pkt.excerpts;
        if (pkt.systemAddition) system += "\n\n" + pkt.systemAddition;
      }
      qaHits = { hits: hits.map(function (h) { return { shelf: h.shelf, id: h.id, topic: h.topic, score: h.score }; }) };
      messages = [{ role: "system", content: system }, { role: "user", content: (hits.length ? "Verified notes:\n" + hits.map(function (h) { return "[" + h.shelf + "#" + h.id + " | " + h.topic + "] " + h.fullText; }).join("\n") + "\n\n" : "") + job.text }];
    }
    c.chat(messages, effort, function (err, text) {
      var tk = c.lastUsage ? c.lastUsage.completion_tokens : 0;
      if (err) return cb({ ok: false, firstDraftOk: false, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: ["no reply: " + err.message], activeSkills: active, prequentialFaults: 1, programBytes: 0 });
      var v = BT.checkAnswer(job.task, text);
      cb({
        ok: v.ok, firstDraftOk: v.ok, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: v.errors,
        answer: String(text).slice(0, 300), activeSkills: active, retrieval: qaHits,
        prequentialFaults: v.ok ? 0 : Math.min(8, (v.errors || []).length),
        programBytes: 0
      });
    });
  }

  /* ---------- the effort probe: does this server honour a numeric effort in chat_template_kwargs? ---------- */
  function runProbe(cb) {
    if (probe) return cb();
    var out = { question: "What is 17 + 25? Reply with the number only.", runs: [] }, efforts = [0.0, 0.9], i = 0;
    function next() {
      if (i >= efforts.length) { probe = out; return cb(); }
      var c = new A.InklingClient({ host: HOST, port: PORT, model: MODEL, maxTokens: 3000, temperature: 0.6, timeoutMs: 300000, extra: { seed: 7 } }), e = efforts[i++];
      c.chat([{ role: "user", content: out.question }], e, function (err, text) {
        out.runs.push({ effort: e, tokens: c.lastUsage ? c.lastUsage.completion_tokens : null, answer: err ? String(err.message).slice(0, 80) : String(text).slice(0, 40) });
        next();
      });
    }
    next();
  }

  function slotsBusy(cb) {
    http.get({ host: HOST, port: PORT, path: "/slots" }, function (res) {
      var b = []; res.on("data", function (d) { b.push(d); });
      res.on("end", function () { try { cb(JSON.parse(Buffer.concat(b).toString("utf8")).some(function (s) { return s.is_processing; })); } catch (e) { cb(false); } });
    }).on("error", function () { cb(false); });
  }
  function waitIdle(cb) {
    if (!WAIT_IDLE) return cb();
    var idleFor = 0;
    (function tick() {
      slotsBusy(function (busy) {
        idleFor = busy ? 0 : idleFor + 1;
        if (idleFor >= 4) return cb();
        if (!busy || idleFor === 0) process.stdout.write(busy ? "." : "");
        setTimeout(tick, 5000);
      });
    })();
  }

  function readMetrics(cb) {
    if (!CAPTURE_METRICS || !Drv) { cb(null, null); return; }
    var d = new Drv.EvelynInklingDriver({ host: HOST, port: PORT });
    d.readEngineMetrics(function (err, m) { cb(err ? null : m, err); });
  }

  /* Schema 2 = base log. Schema 3 adds TTFT/metrics/A-B when those flags are on.
     Schema 4 always: prequentialFaults + programBytes (MDL accounting from Greene 2026). */
  var RESULT_SCHEMA = 4;

  /* Held-out seal: cube/solar/island code must not appear verbatim as a skill note. */
  function heldOutSealOk(taskId, codeSha) {
    if (!MDL.isHeldOutTaskId(taskId) || !codeSha) return { ok: true };
    var noteLists = [TT.NOTES, TT.NOTES_PHOTO || [], BT.NOTES, VC.allCraftNotes ? VC.allCraftNotes() : (VC.THREE_VISUAL_CRAFT_NOTES || [])];
    var i, j, text, h;
    for (i = 0; i < noteLists.length; i++) {
      for (j = 0; j < noteLists[i].length; j++) {
        text = noteLists[i][j].fullText || "";
        h = crypto.createHash("sha256").update(String(text).replace(/\s+$/, "") + "\n").digest("hex");
        if (h === codeSha) return { ok: false, reason: "skill note matches held-out task " + taskId };
      }
    }
    return { ok: true };
  }

  function save() {
    var top = {
      schema: RESULT_SCHEMA, backend: BACKEND, model: MODEL, port: PORT, serverCtx: serverCtx, trials: TRIALS,
      abReverse: AB_REVERSE, streamDriver: USE_DRIVER, captureMetrics: CAPTURE_METRICS,
      meta: META, probe: probe,
      results: results.map(function (r) { var c = {}, k; for (k in r) if (k !== "code") c[k] = r[k]; return c; })
    };
    fs.writeFileSync(resultsPath, JSON.stringify(top, null, 1));
  }

  function summary() {
    var lines = [];
    SUITES.forEach(function (suite) {
      ["code", "qa"].forEach(function (kind) {
        var rs0 = results.filter(function (r) { return r.suite === suite && r.kind === kind; });
        if (!rs0.length) return;
        lines.push("\n" + suite + " / " + kind + "      runs  first-draft  final pass  calls  tokens  seconds" + (isThree(suite) ? "  visual-clean" : ""));
        CONDS.forEach(function (cond) {
          var rs = rs0.filter(function (r) { return r.cond === cond; });
          if (!rs.length) return;
          var n = rs.length, f = rs.filter(function (r) { return r.firstDraftOk; }).length, p = rs.filter(function (r) { return r.ok; }).length;
          var sum = function (k) { return rs.reduce(function (a, r) { return a + (r[k] || 0); }, 0); };
          var vis = rs.filter(function (r) { return r.ok && r.visualErrors; }), vclean = vis.filter(function (r) { return !r.visualErrors.length; }).length;
          lines.push("  " + cond.padEnd(9) + String(n).padStart(4) + "  " + (f + "/" + n).padStart(10) + "  " + (p + "/" + n).padStart(10) + "  " + (sum("calls") / n).toFixed(1).padStart(5) + "  " + String(Math.round(sum("tokens") / n)).padStart(6) + "  " + (sum("ms") / n / 1000).toFixed(0).padStart(7) +
            (isThree(suite) ? "  " + (vclean + "/" + vis.length).padStart(10) : ""));
        });
      });
    });
    return lines.join("\n");
  }

  var idx = 0;
  function next() {
    if (idx >= jobs.length) { if (META) { META.finishedAt = new Date().toISOString(); META.gpuEnd = gpuNow(); } save(); console.log(summary()); console.log("\nresults: " + resultsPath); process.exit(0); }
    var job = jobs[idx++];
    if (done[key(job)]) return next();
    waitIdle(function () {
      job.log = [];
      var startMs = Date.now();
      readMetrics(function (metricsBefore) {
        (job.kind === "qa" ? runQa : runCode)(job, function (r) {
          readMetrics(function (metricsAfter) {
            r.schema = RESULT_SCHEMA;
            r.startedAt = new Date(startMs).toISOString();
            r.finishedAt = new Date().toISOString();
            var pt = 0, ct = 0;
            job.log.forEach(function (e) { pt += e.meta.promptTokens || 0; ct += e.meta.completionTokens || 0; });
            r.promptTokens = pt; r.completionTokens = ct;
            r.tokensPerSecond = r.ms > 0 && ct ? Math.round(ct / (r.ms / 1000) * 10) / 10 : null;
            r.calls_detail = job.log.map(function (e) { return e.meta; });
            /* Schema 3+: TTFT / prompt+decode tok/s and /metrics deltas when captured. */
            r.ttftMs = r.ttftMs || null;
            r.promptTps = r.promptTps || null;
            r.decodeTps = r.decodeTps || null;
            r.cachedTokens = r.cacheN || r.cachedTokens || null;
            if (Drv && metricsBefore && metricsAfter) {
              var diff = Drv.diffEngineMetrics(metricsBefore, metricsAfter);
              r.metrics = {
                peakManagedBytes: diff.peakManagedBytes,
                expertLogicalReadBytes: diff.expertLogicalReadBytes,
                expertCacheMisses: diff.expertCacheMisses,
                budgetUsedBytes: diff.budgetUsedBytes,
                budgetAppliedBytes: diff.budgetAppliedBytes,
                budget_ok: (diff.peakManagedBytes === null || diff.budgetAppliedBytes === null)
                  ? null
                  : (diff.peakManagedBytes <= diff.budgetAppliedBytes)
              };
            } else r.metrics = null;
            /* Schema 4: prequential fault area and pasted-note program bytes. */
            if (r.prequentialFaults === undefined) {
              r.prequentialFaults = r.history ? MDL.prequentialFaults(r.history) : (r.ok ? 0 : Math.min(8, (r.errors || []).length));
            }
            if (r.programBytes === undefined) r.programBytes = 0;
            r.heldOut = !!MDL.isHeldOutTaskId(job.task);
            r.abPass = job.abPass || 0;
            if (r.code) {
              var norm = r.code.replace(/\s+$/, "") + String.fromCharCode(10);
              r.codeSha256 = crypto.createHash("sha256").update(norm).digest("hex");
              r.codeChars = norm.length;
              var seal = heldOutSealOk(job.task, r.codeSha256);
              r.heldOutSealOk = seal.ok;
              if (!seal.ok) r.heldOutSealReason = seal.reason;
            } else {
              r.heldOutSealOk = true;
            }
            var tdir = path.join(OUT, "transcripts", job.suite, job.task);
            fs.mkdirSync(tdir, { recursive: true });
            r.transcript = ["transcripts", job.suite, job.task, job.cond + "_run" + (job.trial + 1) + (job.abPass ? "_ab1" : "") + ".json"].join("/");
            fs.writeFileSync(path.join(OUT, r.transcript), JSON.stringify({ suite: job.suite, task: job.task, cond: job.cond, trial: job.trial, seed: job.seed, ok: r.ok, calls: job.log }, null, 1));
            r.suite = job.suite; r.kind = job.kind; r.task = job.task; r.trial = job.trial; r.cond = job.cond; r.seed = job.seed;
            var keep = {}, k; for (k in r) if (k !== "code") keep[k] = r[k];
            results.push(keep); save();
            console.log("[" + idx + "/" + jobs.length + "] " + job.suite + "/" + job.task + " " + job.cond + " t" + job.trial +
              (job.abPass ? " ab1" : "") + ": " + (r.ok ? "PASS" : "FAIL") +
              (r.firstDraftOk ? " (first)" : (r.ok ? " (repaired)" : "")) + "  " + r.calls + " call(s), " + r.tokens + " tok, " + Math.round(r.ms / 1000) + " s" +
              (r.ttftMs !== null && r.ttftMs !== undefined ? "  ttft=" + r.ttftMs + "ms" : "") +
              (r.activeSkills && r.activeSkills.length ? "  skills=" + r.activeSkills.join("+") : "") +
              (r.visualErrors && r.visualErrors.length ? "  visual:" + r.visualErrors.length : "") + (r.ok ? "" : "  | " + String((r.errors || ["?"])[0]).slice(0, 110)));
            next();
          });
        });
      });
    });
  }

  http.get({ host: HOST, port: PORT, path: "/props" }, function (res) {
    var b = []; res.on("data", function (d) { b.push(d); });
    res.on("end", function () {
      try {
        var pj = JSON.parse(Buffer.concat(b).toString("utf8"));
        serverCtx = pj.default_generation_settings.n_ctx;
        serverProps = { model_path: pj.model_path || null, build_info: pj.build_info || null, total_slots: pj.total_slots || null, modalities: pj.modalities || null, n_ctx: serverCtx };
      } catch (e) { serverCtx = null; }
      start();
    });
  }).on("error", function () { serverCtx = null; start(); });

  var serverProps = null;
  function sh(cmd, args) { try { return cp.execFileSync(cmd, args, { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch (e) { return null; } }
  function gpuNow() { var o = sh("nvidia-smi", ["--query-gpu=index,name,memory.used,memory.total", "--format=csv,noheader,nounits"]); return o ? o.split(String.fromCharCode(10)).map(function (l) { return l.trim(); }) : null; }
  function makeMeta() {
    var now = new Date().toISOString(), m = META || {};
    if (META) { m.resumedAt = (m.resumedAt || []).concat(now); return m; }
    var three = null;
    try { three = JSON.parse(fs.readFileSync(path.join(path.dirname(TT.THREE_CJS), "..", "package.json"), "utf8")).version; } catch (e) { three = null; }
    var startLine = null;
    if (SERVER_INFO) {
      try {
        var lines = fs.readFileSync(SERVER_INFO, "utf8").split(String.fromCharCode(10)).filter(function (l) { return l.charAt(0) === "{" && l.indexOf("ready") > 0; });
        if (lines.length) startLine = JSON.parse(lines[lines.length - 1]);
      } catch (e) { startLine = null; }
    }
    return {
      startedAt: now, nodeVersion: process.version, platform: process.platform + " " + os.release(), host: os.hostname() ? "recorded" : null,
      repoCommit: sh("git", ["-C", path.join(__dirname, "..", ".."), "rev-parse", "HEAD"]), threeVersion: three,
      serverProps: serverProps, serverStart: startLine, gpuStart: gpuNow(),
      settings: { maxTokens: MAXTOK, temperature: 0.6, suites: SUITES, conds: CONDS, only: ONLY, waitIdle: WAIT_IDLE }
    };
  }

  function start() {
    META = makeMeta();
    console.log("=== " + BACKEND + " " + MODEL + " port " + PORT + ", server context " + serverCtx + ": " + jobs.length + " runs (" + results.length + " already done) ===");
    waitIdle(function () { runProbe(function () { console.log("effort probe: " + JSON.stringify(probe.runs)); next(); }); });
  }
})();
