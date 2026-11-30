/* evelyn_4test_bench.js - unified 4-task coding bench (web_landing, web_dashboard, three_lighthouse, three_orrery).
   Extends schema-4 patterns from evelyn_skills_bench.js (RESULT_SCHEMA, USE_DRIVER, CAPTURE_METRICS,
   timings, code SHA-256, conditions alone/loop/notes/skill; solo_raw/solo_full for Evelyn Roy3).

   Arms: --arm qwen_lms|qwen_unsloth|inkling|evelyn_solo
   node js/test/evelyn_4test_bench.js --arm inkling --port 1249 --backend inkling --model inkling \
     --conds alone,loop,notes,skill --tasks web_landing,web_dashboard,three_lighthouse,three_orrery \
     --trials 2 --out results/bench_4task_2026-11-23/inkling --stream-driver 1 --metrics 1

   Evelyn solo (no llama server):
   node js/test/evelyn_4test_bench.js --arm evelyn_solo --solo-mode raw --roy3 path/to/model.roy3 --vocab path/to/vocab.json \
     --out results/bench_4task_2026-11-23/evelyn_solo

   Nothing is started or stopped here for GGUF arms: the server is the caller's (see tools/run_4test_arm.mjs).
   Seal: never harvest notes from held-out task solutions (MDL already seals IDs). Plain ES5. */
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
  var VC = require("../evelyn_visual_craft.js");
  var WebCraft = require("../evelyn_web_craft.js");
  var MDL = require("../evelyn_mdl.js");
  var Tax = require("./evelyn_4test_taxonomy.js");
  var TT = require("./threejs_tasks.js");
  var WT = require("./web_tasks.js");
  var Reg = null;
  try { Reg = require("../evelyn_registry.js"); } catch (eR) { Reg = null; }
  var Copilot = null, Hygiene = null;
  try { Copilot = require("../evelyn_copilot.js"); } catch (eCo) { Copilot = null; }
  try { Hygiene = require("../evelyn_code_hygiene.js"); } catch (eHy) { Hygiene = null; }
  var Roy3Client = null;
  try { Roy3Client = require("../evelyn_roy3_client.js"); } catch (eT) { Roy3Client = null; }

  function arg(n, d) {
    var i = process.argv.indexOf("--" + n);
    return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d;
  }
  var ARM = String(arg("arm", "inkling"));
  var PORT = Number(arg("port", 1249)), HOST = arg("host", "127.0.0.1");
  var MODEL = arg("model", ARM === "inkling" ? "inkling" : "qwen");
  var BACKEND = arg("backend", ARM.indexOf("qwen") === 0 ? "qwen" : (ARM === "evelyn_solo" ? "tiny3" : "inkling"));
  var TRIALS = Number(arg("trials", 2)), MAXTOK = Number(arg("maxtokens", 6000));
  var TASK_IDS = String(arg("tasks", "web_landing,web_dashboard,three_lighthouse,three_orrery")).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
  var CONDS_RAW = String(arg("conds", "alone,loop,notes,skill")).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
  var SOLO_MODE_FLAG = arg("solo-mode", null);
  var OUT = path.resolve(arg("out", path.join(__dirname, "..", "..", "results", "bench_4task_2026-11-23", ARM)));
  var SERVER_INFO = arg("server-info", null);
  var USE_DRIVER = arg("stream-driver", "0") === "1";
  var CAPTURE_METRICS = arg("metrics", "0") === "1";
  var ROY3_PATH = arg("roy3", null);
  var VOCAB_PATH = arg("vocab", null);
  var WAIT_IDLE = arg("wait-idle", "0") === "1";
  /* --ir-mode: 0 = raw code, 1 = compact WebIR/SceneIR. Default 1 for evelyn_solo, 0 otherwise. */
  var IR_MODE_ARG = arg("ir-mode", null);
  var IR_MODE = IR_MODE_ARG != null
    ? (String(IR_MODE_ARG) === "1" || String(IR_MODE_ARG) === "true")
    : (ARM === "evelyn_solo");
  var TEMPERATURE = Number(arg("temperature", BACKEND === "qwen" ? 0.25 : 0.4));
  var EVO = arg("evo", "0") === "1";
  var EVO_POP = Number(arg("evo-pop", 3));
  var EVO_GEN = Number(arg("evo-gen", 2));
  var EVO_TEMP = Number(arg("evo-temp", 0.6));
  var EVO_GEN_REWRITE = arg("evo-gen-rewrite", "1") !== "0";
  var META = null;
  var Drv = null;
  try { Drv = require("../evelyn_gguf_driver.js"); } catch (eD) { Drv = null; }

  fs.mkdirSync(path.join(OUT, "code"), { recursive: true });

  var VISUAL_WORKER = path.join(__dirname, "three_verify_worker.js");
  var VISUAL_MODULE = path.join(__dirname, "..", "evelyn_visual_craft.js");
  var SYSTEM_PLAIN = "You are a careful engineer.";
  var RESULT_SCHEMA = 5; /* schema 4 fields plus failure taxonomy and richer timings */

  /* ---------- condition normalisation (evelyn_solo) ---------- */
  var SOLO_MODE = null; /* null | "raw" | "full" */
  var CONDS = [];
  (function normConds() {
    var i, c, hasSoloRaw = false, hasSoloFull = false;
    if (SOLO_MODE_FLAG === "raw" || SOLO_MODE_FLAG === "full") SOLO_MODE = SOLO_MODE_FLAG;
    for (i = 0; i < CONDS_RAW.length; i++) {
      c = CONDS_RAW[i];
      if (c === "solo_raw") { hasSoloRaw = true; continue; }
      if (c === "solo_full") { hasSoloFull = true; continue; }
      if (c === "alone" || c === "loop" || c === "notes" || c === "skill") CONDS.push(c);
    }
    if (ARM === "evelyn_solo") {
      if (SOLO_MODE === "raw" || (hasSoloRaw && !hasSoloFull && SOLO_MODE !== "full")) {
        SOLO_MODE = "raw";
        CONDS = ["solo_raw"];
      } else if (SOLO_MODE === "full" || hasSoloFull) {
        SOLO_MODE = "full";
        if (!CONDS.length) CONDS = ["alone", "loop", "notes", "skill"];
        /* keep alone/loop/notes/skill; solo_full means Roy3 mode=full */
      } else if (!CONDS.length) {
        SOLO_MODE = "raw";
        CONDS = ["solo_raw"];
      } else {
        SOLO_MODE = SOLO_MODE || "full";
      }
    } else {
      if (!CONDS.length) CONDS = ["alone", "loop", "notes", "skill"];
    }
  })();

  function isWeb(task) { return String(task).indexOf("web_") === 0; }
  function isThree(task) { return String(task).indexOf("three_") === 0; }
  function suiteOf(task) { return isWeb(task) ? "web" : "three"; }
  function condIsAlone(cond) { return cond === "alone" || cond === "solo_raw"; }

  /* ---------- stores and skills (sealed: craft notes only, never held-out solutions) ---------- */
  function store(records) { var s = new S.OffsetShelfStore(); s.buildFromRecords(records); return s; }
  var STORES = {
    web: store(WT.NOTES || WebCraft.WEB_CRAFT_NOTES || []),
    three: store(TT.NOTES.concat(VC.allCraftNotes ? VC.allCraftNotes() : (VC.THREE_VISUAL_CRAFT_NOTES || [])))
  };

  function skillRegistry(suite) {
    var reg = new Skills.SkillRegistry();
    if (suite === "web") {
      var sk = WT.WEB_CRAFT_SKILL || WebCraft.WEB_CRAFT_SKILL;
      if (sk) reg.register(sk);
      else {
        reg.register({
          name: "web-craft",
          description: "Single-file offline HTML/CSS/JS",
          triggers: ["html", "css", "landing", "dashboard"],
          effortWithNotes: 0.25, effortNoNotes: 0.45,
          invariants: WebCraft.WEB_CRAFT_SKILL ? WebCraft.WEB_CRAFT_SKILL.invariants : [],
          records: WT.NOTES || []
        });
      }
    } else {
      reg.register({
        name: "threejs-craft",
        description: "three.js r187 scenes: verified API notes and visual craft",
        triggers: ["three.js", "buildscene", "lighthouse", "orrery"],
        effortWithNotes: 0.30, effortNoNotes: 0.50,
        invariants: [
          "Reply with one function buildScene(THREE) that returns { scene, camera, update }; update(t) sets all animated state as a pure function of t.",
          "Obey every object count, geometry type and API name of the task exactly; add visual quality without adding meshes (Points, Sprite, fog).",
          "Use a strong key light with a weak ambient light, MeshStandardMaterial on lit objects, and frame the subject to fill about 60 percent of the view."
        ],
        records: TT.NOTES.concat(VC.allCraftNotes ? VC.allCraftNotes() : (VC.THREE_VISUAL_CRAFT_NOTES || []))
      });
    }
    return reg;
  }

  function taskText(id) {
    if (isWeb(id) && WT.TASKS[id]) return WT.TASKS[id].text;
    if (TT.TASKS[id]) return TT.TASKS[id].text;
    throw new Error("unknown task id: " + id);
  }

  /* ---------- jobs ---------- */
  var jobs = [];
  TASK_IDS.forEach(function (task, ti) {
    if (!WT.TASKS[task] && !TT.TASKS[task]) {
      console.error("skip unknown task: " + task);
      return;
    }
    for (var tr = 0; tr < TRIALS; tr++) {
      CONDS.forEach(function (cond) {
        jobs.push({
          suite: suiteOf(task), kind: "code", task: task, text: taskText(task),
          trial: tr, cond: cond, seed: 4000 + ti * 100 + tr, soloMode: SOLO_MODE
        });
      });
    }
  });
  var key = function (j) { return [j.suite, j.task, j.trial, j.cond].join("/"); };

  var resultsPath = path.join(OUT, "results.json"), results = [], probe = null, serverCtx = null, serverProps = null;
  if (fs.existsSync(resultsPath)) {
    try {
      var prev = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
      results = prev.results || [];
      probe = prev.probe || null;
      META = prev.meta || null;
    } catch (ePrev) { results = []; }
  }
  var done = {};
  results.forEach(function (r) { done[key(r)] = true; });

  /* ---------- backend effort formatter + schedules ---------- */
  function backendProfile() {
    if (Reg && Reg.getBackend) return Reg.getBackend(BACKEND) || null;
    return null;
  }
  function formatEffortFn() {
    var bp = backendProfile();
    if (bp && typeof bp.formatEffort === "function") return bp.formatEffort;
    return A.effortFields;
  }
  function backendMaxReasoningChars() {
    var bp = backendProfile();
    if (bp && bp.maxReasoningChars) return bp.maxReasoningChars;
    if (BACKEND === "qwen") return 2400;
    return 0;
  }
  function backendModelSizeB() {
    var bp = backendProfile();
    if (bp && bp.modelSizeB != null) return bp.modelSizeB;
    if (BACKEND === "qwen" || ARM === "evelyn_solo") return 0.8;
    return 7;
  }

  /* ---------- shared Roy3 client (loaded once) ---------- */
  var SOLO_CLIENT_RAW = null, SOLO_CLIENT_FULL = null, modelLoadMs = null;
  function ensureSoloClient(mode) {
    if (ARM !== "evelyn_solo") return null;
    if (!Roy3Client || !Roy3Client.Roy3ChatClient) throw new Error("evelyn_roy3_client.js not available");
    if (!ROY3_PATH) throw new Error("--roy3 path required for arm evelyn_solo");
    var want = mode === "full" ? "full" : "raw";
    if (want === "raw" && SOLO_CLIENT_RAW) return SOLO_CLIENT_RAW;
    if (want === "full" && SOLO_CLIENT_FULL) return SOLO_CLIENT_FULL;
    var t0 = Date.now();
    var opts = {
      roy3Path: path.resolve(ROY3_PATH),
      mode: want,
      maxTokens: MAXTOK,
      forge: want === "full" ? true : false,
      reasoner: want === "full" ? true : false
    };
    if (VOCAB_PATH) opts.vocabJSON = path.resolve(VOCAB_PATH);
    var c = new Roy3Client.Roy3ChatClient(opts);
    if (modelLoadMs === null) modelLoadMs = Date.now() - t0;
    else modelLoadMs += Date.now() - t0;
    if (want === "raw") SOLO_CLIENT_RAW = c; else SOLO_CLIENT_FULL = c;
    return c;
  }

  /* ---------- HTTP / driver client with logging ---------- */
  function wrapLog(c, log) {
    if (!log) return c;
    var inner = c.chat;
    c.chat = function (messages, effort, cb) {
      var t0 = Date.now(), entry = { round: log.length, effort: effort, promptChars: JSON.stringify(messages).length };
      c.lastRaw = null; c.lastFinish = null; c.lastThinkingChars = 0;
      c.lastTtftMs = null; c.lastPromptTps = null; c.lastDecodeTps = null; c.lastTimings = null;
      inner.call(c, messages, effort, function (err, text) {
        entry.ms = Date.now() - t0;
        entry.promptTokens = c.lastUsage ? c.lastUsage.prompt_tokens : null;
        entry.completionTokens = c.lastUsage ? c.lastUsage.completion_tokens : null;
        entry.finishReason = c.lastFinish || null;
        entry.thinkingChars = c.lastThinkingChars || 0;
        entry.replyChars = text ? text.length : 0;
        entry.ttftMs = c.lastTtftMs != null ? c.lastTtftMs : null;
        entry.promptTps = c.lastPromptTps != null ? c.lastPromptTps : null;
        entry.decodeTps = c.lastDecodeTps != null ? c.lastDecodeTps : null;
        entry.error = err ? String(err.message || err).slice(0, 200) : null;
        log.push({
          meta: entry,
          messages: messages,
          reply: text || null,
          reasoning: (c.lastRaw && (c.lastRaw.reasoning_content || c.lastRaw.reasoningText)) || null
        });
        cb(err, text);
      });
    };
    return c;
  }

  function makeDriverClient(seed) {
    var drv = new Drv.EvelynInklingDriver({
      host: HOST, port: PORT, model: MODEL, timeoutMs: 900000,
      maxReasoningChars: backendMaxReasoningChars(),
      loopRepeats: 2
    });
    drv.formatEffort = formatEffortFn();
    var adapter = {
      maxTokens: MAXTOK,
      lastUsage: null, lastRaw: null, lastFinish: null, lastThinkingChars: 0,
      lastTtftMs: null, lastPromptTps: null, lastDecodeTps: null, lastTimings: null,
      _rethinkOff: false,
      chat: function (messages, effort, cb) {
        adapter.lastUsage = null;
        adapter.lastRaw = null;
        function once(eff, allowRetry) {
          drv.streamWithDriver({
            messages: messages,
            model: MODEL,
            effort: eff,
            maxTokens: adapter.maxTokens || MAXTOK,
            temperature: TEMPERATURE,
            maxReasoningChars: backendMaxReasoningChars(),
            loopRepeats: 2,
            extra: { seed: seed }
          }, function (err, r) {
            if (err) { cb(err); return; }
            adapter.lastTtftMs = r.ttftMs != null ? r.ttftMs : null;
            adapter.lastPromptTps = r.promptTps != null ? r.promptTps : null;
            adapter.lastDecodeTps = r.decodeTps != null ? r.decodeTps : null;
            adapter.lastTimings = r.timings || null;
            adapter.lastRaw = {
              content: r.contentText,
              reasoning_content: r.reasoningText,
              aborted: r.aborted,
              rethinkOff: adapter._rethinkOff
            };
            adapter.lastUsage = r.usage || {
              completion_tokens: r.predictedN || Math.ceil(String(r.contentText || "").length / 4),
              prompt_tokens: null
            };
            var fr = r.finishReason || r.aborted ||
              (r.timings && r.timings.predicted_n >= (adapter.maxTokens || MAXTOK) ? "length" : "stop");
            if (fr === "max_tokens") fr = "length";
            adapter.lastFinish = fr;
            adapter.lastThinkingChars = r.reasoningText ? r.reasoningText.length : 0;
            var out = r.contentText || "";
            var empty = !String(out).replace(/\s+/g, "");
            /* Auto rethink-off: same turn, effort=0, once — do not burn a repair round. */
            if (empty && allowRetry &&
                (r.aborted === "reasoning_budget" || r.aborted === "loop_detected" ||
                 (fr === "length" && (r.reasoningText || "").length > 0)) &&
                !(typeof eff === "number" && eff === 0)) {
              adapter._rethinkOff = true;
              return once(0, false);
            }
            if (r.aborted === "reasoning_budget" || r.aborted === "loop_detected") {
              if (empty) {
                cb(new Error("stream aborted (" + r.aborted + "): no answer text"));
                return;
              }
            }
            if (empty) {
              cb(new Error("Inkling sent no answer text (finish: length); reasoning may have filled the budget"));
              return;
            }
            cb(null, out);
          });
        }
        once(effort, true);
      }
    };
    return adapter;
  }

  function client(seed, log, job) {
    if (ARM === "evelyn_solo") {
      var mode = (job && job.cond === "solo_raw") ? "raw" : (SOLO_MODE || "raw");
      if (job && job.soloMode) mode = job.soloMode === "full" && job.cond !== "solo_raw" ? "full" : (job.cond === "solo_raw" ? "raw" : job.soloMode);
      var sc = ensureSoloClient(mode);
      return wrapLog(sc, log);
    }
    if (USE_DRIVER && Drv) return wrapLog(makeDriverClient(seed), log);
    var c = new A.InklingClient({
      host: HOST, port: PORT, model: MODEL, maxTokens: MAXTOK, temperature: TEMPERATURE,
      timeoutMs: 900000, extra: { seed: seed }, formatEffort: formatEffortFn()
    });
    return wrapLog(c, log);
  }

  function retrievalOf(st, text) {
    if (!st || typeof st.searchScored !== "function") return null;
    var sc = st.searchScored(text, 4);
    return {
      topScore: sc.topScore, relGap: sc.relGap,
      hits: sc.hits.map(function (h) { return { shelf: h.shelf, id: h.id, topic: h.topic, score: h.score }; })
    };
  }

  /* ---------- verifiers ---------- */
  function verifyThree(task, code, visual) {
    var args = ["--permission", "--allow-fs-read=" + VISUAL_WORKER, "--allow-fs-read=" + path.dirname(TT.THREE_CJS)];
    if (visual) args.push("--allow-fs-read=" + VISUAL_MODULE);
    args.push(VISUAL_WORKER, TT.THREE_CJS, task);
    if (visual) args.push("visual");
    var t0 = Date.now();
    var r = cp.spawnSync(process.execPath, args, { input: code, encoding: "utf8", timeout: 20000 });
    var ms = Date.now() - t0;
    if (r.error) return { ok: false, errors: ["verifier could not run: " + r.error.message], verifierMs: { node: ms } };
    var line = (r.stdout || "").trim().split("\n").pop();
    try {
      var j = JSON.parse(line);
      j.verifierMs = { node: ms };
      return j;
    } catch (e) {
      return { ok: false, errors: ["verifier gave no result: " + String((r.stderr || r.stdout || "").slice(0, 200))], verifierMs: { node: ms } };
    }
  }

  function verifyWeb(task, code) {
    var t0 = Date.now();
    var j = WT.verifyCode(task, code, { timeoutMs: 120000 });
    var ms = Date.now() - t0;
    j = j || { ok: false, errors: ["no verifier result"] };
    j.verifierMs = j.verifierMs || {};
    j.verifierMs.brave = ms;
    if (j.viewports) {
      if (j.viewports["16:9"] != null) j.verifierMs.brave16x9 = j.viewports["16:9"].ms || null;
      if (j.viewports["9:16"] != null) j.verifierMs.brave9x16 = j.viewports["9:16"].ms || null;
    }
    /* always record both keys for schema consumers */
    if (j.verifierMs.brave16x9 === undefined) j.verifierMs.brave16x9 = null;
    if (j.verifierMs.brave9x16 === undefined) j.verifierMs.brave9x16 = null;
    return j;
  }

  function verifier(job, visual) {
    if (isThree(job.task)) return function (code) { return verifyThree(job.task, code, visual); };
    return function (code) { return verifyWeb(job.task, code); };
  }

  function markerOf(job) {
    if (isThree(job.task)) return "buildScene";
    return "<html";
  }

  function systemOf(job) {
    if (isWeb(job.task)) return WebCraft.WEB_SYSTEM || SYSTEM_PLAIN;
    return SYSTEM_PLAIN;
  }

  function codeExt(job) { return isWeb(job.task) ? ".html" : ".js"; }

  function writeCodeDrafts(job, code, round) {
    if (!code) return null;
    var dir = path.join(OUT, "code", job.task);
    fs.mkdirSync(dir, { recursive: true });
    var name = job.cond + "_run" + (job.trial + 1) + (round != null ? "_r" + round : "") + codeExt(job);
    var norm = String(code).replace(/\s+$/, "") + "\n";
    var fp = path.join(dir, name);
    fs.writeFileSync(fp, norm);
    return { path: ["code", job.task, name].join("/"), sha256: crypto.createHash("sha256").update(norm).digest("hex"), chars: norm.length };
  }

  function heldOutSealOk(taskId, codeSha) {
    if (!MDL.isHeldOutTaskId(taskId) || !codeSha) return { ok: true };
    var noteLists = [
      TT.NOTES, TT.NOTES_PHOTO || [], WT.NOTES || [],
      WebCraft.WEB_CRAFT_NOTES || [],
      VC.allCraftNotes ? VC.allCraftNotes() : (VC.THREE_VISUAL_CRAFT_NOTES || [])
    ];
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

  function finishCode(job, code, base, cb) {
    var fileInfo = writeCodeDrafts(job, code, base.rounds != null ? base.rounds : 0);
    if (fileInfo) {
      base.codePath = fileInfo.path;
      base.codeSha256 = fileInfo.sha256;
      base.codeChars = fileInfo.chars;
      var seal = heldOutSealOk(job.task, fileInfo.sha256);
      base.heldOutSealOk = seal.ok;
      if (!seal.ok) base.heldOutSealReason = seal.reason;
    } else {
      base.heldOutSealOk = true;
    }
    if (code && isThree(job.task) && base.ok) {
      var v = verifyThree(job.task, code, true);
      base.visualErrors = v.ok ? [] : v.errors;
      if (v.verifierMs) {
        base.verifierMs = base.verifierMs || {};
        base.verifierMs.visualNode = v.verifierMs.node;
      }
    }
    if (code && isWeb(job.task) && base.ok === false && !base.verifierMs) {
      /* already verified */
    }
    base.code = code || null;
    cb(base);
  }

  function aggregateDriverTimings(log) {
    var ttft = null, pt = null, dt = null, i, m;
    for (i = 0; i < (log || []).length; i++) {
      m = log[i].meta || {};
      if (m.ttftMs != null && ttft === null) ttft = m.ttftMs;
      if (m.promptTps != null) pt = m.promptTps;
      if (m.decodeTps != null) dt = m.decodeTps;
    }
    return { ttftMs: ttft, promptTps: pt, decodeTps: dt };
  }

  /* ---------- conditions ---------- */
  function runCode(job, cb) {
    var c = client(job.seed, job.log, job), t0 = Date.now(), tokens = 0;
    var marker = markerOf(job);
    var tools = { activeSkills: [] };
    var bp = backendProfile();
    var wantIR = !!IR_MODE;
    var expectedKind = isThree(job.task) ? "scene" : (isWeb(job.task) ? "web" : null);
    var loopOpts = {
      client: c, marker: marker, verify: verifier(job, false), system: systemOf(job),
      modelSizeB: backendModelSizeB(),
      surgicalDiffs: backendModelSizeB() > 2,
      wantIR: wantIR,
      expectedKind: expectedKind,
      taskId: job.task,
      onCall: function (info) { if (info.usage) tokens += info.usage.completion_tokens || 0; }
    };
    /* Non-graphics keep maxRepairs=2; Three.js uses graphicsLoopOpts (8) below. */
    if (!isThree(job.task)) loopOpts.maxRepairs = 2;
    /* Wire backend-specific effort schedules so Qwen 0.8B keeps thinking OFF on repair. */
    if (bp) {
      if (bp.effortScheduleWithNotes) loopOpts.scheduleWith = bp.effortScheduleWithNotes.slice();
      if (bp.effortScheduleNoNotes) loopOpts.scheduleWithout = bp.effortScheduleNoNotes.slice();
    }

    if (condIsAlone(job.cond)) {
      /* Qwen: keep thinking off/low on alone (profile rule). Inkling: bounded high with maxReasoningChars. */
      var aloneEffort = (BACKEND === "qwen") ? 0.15 : (BACKEND === "inkling" ? 0.35 : "high");
      var aloneSystem = systemOf(job);
      if (Copilot && Copilot.plan && backendModelSizeB() <= 2) {
        var alonePlan = Copilot.plan(job.text, { preferIR: wantIR, injectShell: false });
        aloneSystem = aloneSystem + "\n\n" + alonePlan.systemAddition;
      }
      c.chat([{ role: "system", content: aloneSystem }, { role: "user", content: job.text }], aloneEffort, function (err, text) {
        var tk = c.lastUsage ? c.lastUsage.completion_tokens : 0;
        var drv = aggregateDriverTimings(job.log);
        if (err) {
          return cb({
            ok: false, firstDraftOk: false, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0,
            errors: ["no reply: " + err.message], ttftMs: drv.ttftMs, promptTps: drv.promptTps, decodeTps: drv.decodeTps
          });
        }
        var code = CL.extractCode(text, marker, true);
        if (!code && isWeb(job.task)) code = CL.extractCode(text, null, true);
        if (!code) {
          return cb({
            ok: false, firstDraftOk: false, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0,
            errors: ["the reply has no closed fenced code block"],
            ttftMs: drv.ttftMs, promptTps: drv.promptTps, decodeTps: drv.decodeTps
          });
        }
        if (wantIR) {
          try {
            var IR = require("../evelyn_ir_compiler.js");
            var irA = IR.detectAndCompile(code, { expectedKind: expectedKind, taskId: job.task });
            if (irA && irA.ok && irA.code) code = irA.code;
          } catch (eIrA) { /* keep raw */ }
        }
        if (Hygiene && Hygiene.scrub) {
          var hyAlone = Hygiene.scrub(code, isThree(job.task) ? "three" : "html");
          if (hyAlone && hyAlone.code) code = hyAlone.code;
        }
        var v = verifier(job, false)(code);
        finishCode(job, code, {
          ok: v.ok, firstDraftOk: v.ok, calls: 1, rounds: 0, tokens: tk, ms: Date.now() - t0, errors: v.errors,
          prequentialFaults: v.ok ? 0 : Math.min(8, (v.errors || []).length),
          programBytes: 0, verifierMs: v.verifierMs || null,
          ttftMs: drv.ttftMs, promptTps: drv.promptTps, decodeTps: drv.decodeTps
        }, cb);
      });
      return;
    }

    if (job.cond === "notes") loopOpts.store = STORES[job.suite];
    if (job.cond === "skill") {
      var pkt = skillRegistry(job.suite).prepare(job.text, { topK: 4, maxSkills: 2 });
      tools.activeSkills = pkt.activeSkills;
      if (pkt.activeSkills.length) {
        loopOpts.store = pkt.store;
        loopOpts.system = (isThree(job.task) ? VC.VISUAL_SYSTEM : systemOf(job)) + "\n\n" + pkt.systemAddition;
        /* Keep backend Qwen schedules (thinking off) unless skill effort is already < 0.2. */
        if (!(bp && bp.effortScheduleWithNotes)) {
          loopOpts.scheduleWith = [pkt.suggestedEffort, pkt.suggestedEffort / 2, 0.05];
        }
        /* Structural verify stays identical across alone/loop/notes/skill.
           Visual craft runs as polishVerify so skill is not a harder pass bar. */
        if (isThree(job.task)) {
          loopOpts.polishVerify = verifier(job, true);
        }
      }
    }
    /* Pre-planner: checklist (+ IR contract when ir-mode). Never inject TODO shells for <=2B. */
    if (Copilot && Copilot.plan && backendModelSizeB() <= 2) {
      var coPlan = Copilot.plan(job.text, { preferIR: wantIR, injectShell: false });
      loopOpts.system = (loopOpts.system || systemOf(job)) + "\n\n" + coPlan.systemAddition;
    }
    if (isThree(job.task) && CL.graphicsLoopOpts) {
      /* Apply graphics defaults first so maxRepairs=8 / schedules win, then restore caller schedules. */
      var gSchedW = loopOpts.scheduleWith, gSchedWo = loopOpts.scheduleWithout;
      loopOpts = CL.graphicsLoopOpts(loopOpts);
      if (gSchedW) loopOpts.scheduleWith = gSchedW;
      if (gSchedWo) loopOpts.scheduleWithout = gSchedWo;
      if (!loopOpts.polishVerify) loopOpts.polishVerify = verifier(job, true);
    }
    if (EVO) {
      loopOpts.evolutionary = true;
      loopOpts.evoOpts = {
        population: EVO_POP,
        generations: EVO_GEN,
        elites: Math.min(2, EVO_POP),
        temperature: EVO_TEMP,
        generalize: EVO_GEN_REWRITE,
        seed: job.seed || 1
      };
    }
    var retr = retrievalOf(loopOpts.store, job.text);
    new CL.EvelynCodeLoop(loopOpts).run(job.text, function (err, r) {
      var drv = aggregateDriverTimings(job.log);
      if (err) {
        return cb({
          ok: false, firstDraftOk: false, calls: 0, rounds: 0, tokens: tokens, ms: Date.now() - t0,
          errors: [String(err.message || err)], activeSkills: tools.activeSkills,
          ttftMs: drv.ttftMs, promptTps: drv.promptTps, decodeTps: drv.decodeTps
        });
      }
      /* write each history round's code if present */
      if (r.history) {
        r.history.forEach(function (h, hi) {
          if (h && h.code) writeCodeDrafts(job, h.code, hi);
        });
      }
      var last = r.history[r.history.length - 1];
      var ok = r.ok;
      /* Visual craft is logged separately; do not flip a structural pass to fail only on skill. */
      var vms = null;
      if (last && last.verifierMs) vms = last.verifierMs;
      finishCode(job, r.code, {
        ok: ok, firstDraftOk: r.firstDraftOk, calls: r.calls, rounds: r.rounds, tokens: tokens, ms: Date.now() - t0,
        errors: ok ? [] : (last && last.errors) || [], retrieval: retr, history: r.history, hits: r.hits, efforts: r.efforts,
        exhausted: r.exhausted, stalled: r.stalled, activeSkills: tools.activeSkills,
        prequentialFaults: r.prequentialFaults !== undefined ? r.prequentialFaults : (MDL.prequentialFaults ? MDL.prequentialFaults(r.history) : 0),
        programBytes: r.programBytes !== undefined ? r.programBytes : 0,
        verifierMs: vms,
        ttftMs: drv.ttftMs, promptTps: drv.promptTps, decodeTps: drv.decodeTps
      }, cb);
    });
  }

  /* ---------- effort probe (GGUF arms only) ---------- */
  function runProbe(cb) {
    if (ARM === "evelyn_solo" || probe) return cb();
    var out = { question: "What is 17 + 25? Reply with the number only.", runs: [] }, efforts = [0.0, 0.9], i = 0;
    function nextP() {
      if (i >= efforts.length) { probe = out; return cb(); }
      var c = new A.InklingClient({
        host: HOST, port: PORT, model: MODEL, maxTokens: 3000, temperature: 0.6,
        timeoutMs: 300000, extra: { seed: 7 }, formatEffort: formatEffortFn()
      });
      var e = efforts[i++];
      c.chat([{ role: "user", content: out.question }], e, function (err, text) {
        out.runs.push({
          effort: e,
          tokens: c.lastUsage ? c.lastUsage.completion_tokens : null,
          answer: err ? String(err.message).slice(0, 80) : String(text).slice(0, 40)
        });
        nextP();
      });
    }
    nextP();
  }

  function slotsBusy(cb) {
    if (ARM === "evelyn_solo") return cb(false);
    http.get({ host: HOST, port: PORT, path: "/slots" }, function (res) {
      var b = []; res.on("data", function (d) { b.push(d); });
      res.on("end", function () {
        try { cb(JSON.parse(Buffer.concat(b).toString("utf8")).some(function (s) { return s.is_processing; })); }
        catch (e) { cb(false); }
      });
    }).on("error", function () { cb(false); });
  }
  function waitIdle(cb) {
    if (!WAIT_IDLE || ARM === "evelyn_solo") return cb();
    var idleFor = 0;
    (function tick() {
      slotsBusy(function (busy) {
        idleFor = busy ? 0 : idleFor + 1;
        if (idleFor >= 4) return cb();
        setTimeout(tick, 5000);
      });
    })();
  }

  function readMetrics(cb) {
    if (!CAPTURE_METRICS || !Drv || ARM === "evelyn_solo") { cb(null); return; }
    var d = new Drv.EvelynInklingDriver({ host: HOST, port: PORT });
    d.readEngineMetrics(function (err, m) { cb(err ? null : m); });
  }

  function save() {
    var top = {
      schema: RESULT_SCHEMA, arm: ARM, backend: BACKEND, model: MODEL, port: PORT,
      serverCtx: serverCtx, trials: TRIALS, tasks: TASK_IDS, conds: CONDS, soloMode: SOLO_MODE,
      streamDriver: USE_DRIVER, captureMetrics: CAPTURE_METRICS,
      roy3: ROY3_PATH, vocab: VOCAB_PATH,
      irMode: !!IR_MODE, temperature: TEMPERATURE,
      meta: META, probe: probe,
      results: results.map(function (r) {
        var c = {}, k;
        for (k in r) if (k !== "code") c[k] = r[k];
        return c;
      })
    };
    fs.writeFileSync(resultsPath, JSON.stringify(top, null, 1));
  }

  function summary() {
    var lines = ["\ntask / cond      runs  first-draft  final  calls  tokens  seconds  fail-tags"];
    TASK_IDS.forEach(function (task) {
      CONDS.forEach(function (cond) {
        var rs = results.filter(function (r) { return r.task === task && r.cond === cond; });
        if (!rs.length) return;
        var n = rs.length, f = rs.filter(function (r) { return r.firstDraftOk; }).length, p = rs.filter(function (r) { return r.ok; }).length;
        var sum = function (k) { return rs.reduce(function (a, r) { return a + (r[k] || 0); }, 0); };
        var tags = {};
        rs.forEach(function (r) { if (r.failure && r.failure.tag) tags[r.failure.tag] = (tags[r.failure.tag] || 0) + 1; });
        var tagStr = Object.keys(tags).map(function (t) { return t + ":" + tags[t]; }).join(",") || "-";
        lines.push("  " + (task + "/" + cond).padEnd(28) + String(n).padStart(4) + "  " + (f + "/" + n).padStart(10) + "  " + (p + "/" + n).padStart(5) +
          "  " + (sum("calls") / n).toFixed(1).padStart(5) + "  " + String(Math.round(sum("tokens") / n)).padStart(6) +
          "  " + (sum("ms") / n / 1000).toFixed(0).padStart(7) + "  " + tagStr);
      });
    });
    return lines.join("\n");
  }

  function sh(cmd, args) {
    try { return cp.execFileSync(cmd, args, { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch (e) { return null; }
  }
  function gpuNow() {
    var o = sh("nvidia-smi", ["--query-gpu=index,name,memory.used,memory.total", "--format=csv,noheader,nounits"]);
    return o ? o.split(String.fromCharCode(10)).map(function (l) { return l.trim(); }) : null;
  }

  function makeMeta() {
    var now = new Date().toISOString(), m = META || {};
    if (META) { m.resumedAt = (m.resumedAt || []).concat(now); return m; }
    var three = null;
    try { three = JSON.parse(fs.readFileSync(path.join(path.dirname(TT.THREE_CJS), "..", "package.json"), "utf8")).version; } catch (e) { three = null; }
    var startLine = null;
    if (SERVER_INFO) {
      try {
        var lines = fs.readFileSync(SERVER_INFO, "utf8").split(String.fromCharCode(10)).filter(function (l) {
          return l.charAt(0) === "{" && l.indexOf("ready") > 0;
        });
        if (lines.length) startLine = JSON.parse(lines[lines.length - 1]);
      } catch (e2) { startLine = null; }
    }
    var modelMeta = {
      path: (startLine && (startLine.file || startLine.model)) || ROY3_PATH || (serverProps && serverProps.model_path) || null,
      quant: (startLine && startLine.quant) || null,
      card: (startLine && (startLine.device_line || startLine.device || startLine.cards)) || null,
      kv: (startLine && startLine.kv_type) || null,
      ctx: serverCtx || (startLine && startLine.ctx) || null,
      vram: null
    };
    return {
      startedAt: now, arm: ARM, nodeVersion: process.version, platform: process.platform + " " + os.release(),
      repoCommit: sh("git", ["-C", path.join(__dirname, "..", ".."), "rev-parse", "HEAD"]),
      threeVersion: three, serverProps: serverProps, serverStart: startLine, gpuStart: gpuNow(),
      modelMeta: modelMeta, modelLoadMs: modelLoadMs,
      settings: {
        maxTokens: MAXTOK, temperature: 0.6, tasks: TASK_IDS, conds: CONDS, soloMode: SOLO_MODE,
        streamDriver: USE_DRIVER, metrics: CAPTURE_METRICS, roy3: ROY3_PATH, vocab: VOCAB_PATH
      }
    };
  }

  var shelfMsTotal = 0;
  function warmShelves() {
    var t0 = Date.now();
    skillRegistry("web");
    skillRegistry("three");
    STORES.web; STORES.three;
    shelfMsTotal = Date.now() - t0;
  }

  var idx = 0;
  function next() {
    if (idx >= jobs.length) {
      if (META) { META.finishedAt = new Date().toISOString(); META.gpuEnd = gpuNow(); META.modelLoadMs = modelLoadMs; }
      save();
      console.log(summary());
      console.log("\nresults: " + resultsPath);
      process.exit(0);
    }
    var job = jobs[idx++];
    if (done[key(job)]) return next();
    waitIdle(function () {
      job.log = [];
      var startMs = Date.now();
      var wall0 = Date.now();
      readMetrics(function (metricsBefore) {
        runCode(job, function (r) {
          readMetrics(function (metricsAfter) {
            r.schema = RESULT_SCHEMA;
            r.arm = ARM;
            r.startedAt = new Date(startMs).toISOString();
            r.finishedAt = new Date().toISOString();
            var pt = 0, ct = 0;
            job.log.forEach(function (e) { pt += e.meta.promptTokens || 0; ct += e.meta.completionTokens || 0; });
            r.promptTokens = pt; r.completionTokens = ct;
            r.tokensPerSecond = r.ms > 0 && ct ? Math.round(ct / (r.ms / 1000) * 10) / 10 : null;
            r.calls_detail = job.log.map(function (e) { return e.meta; });
            var drv = aggregateDriverTimings(job.log);
            if (r.ttftMs == null) r.ttftMs = drv.ttftMs;
            if (r.promptTps == null) r.promptTps = drv.promptTps;
            if (r.decodeTps == null) r.decodeTps = drv.decodeTps;
            if (Drv && metricsBefore && metricsAfter) {
              var diff = Drv.diffEngineMetrics(metricsBefore, metricsAfter);
              r.metrics = {
                peakManagedBytes: diff.peakManagedBytes,
                expertLogicalReadBytes: diff.expertLogicalReadBytes,
                expertCacheMisses: diff.expertCacheMisses,
                budgetUsedBytes: diff.budgetUsedBytes,
                budgetAppliedBytes: diff.budgetAppliedBytes,
                budget_ok: (diff.peakManagedBytes === null || diff.budgetAppliedBytes === null)
                  ? null : (diff.peakManagedBytes <= diff.budgetAppliedBytes)
              };
            } else r.metrics = null;
            if (r.prequentialFaults === undefined) {
              r.prequentialFaults = r.history ? MDL.prequentialFaults(r.history) : (r.ok ? 0 : Math.min(8, (r.errors || []).length));
            }
            if (r.programBytes === undefined) r.programBytes = 0;
            r.heldOut = !!MDL.isHeldOutTaskId(job.task);
            r.timings = {
              modelLoadMs: modelLoadMs,
              shelfMs: shelfMsTotal,
              ttftMs: r.ttftMs != null ? r.ttftMs : null,
              promptTps: r.promptTps != null ? r.promptTps : null,
              decodeTps: r.decodeTps != null ? r.decodeTps : null,
              verifierMs: r.verifierMs || null,
              wallMs: Date.now() - wall0,
              gpuLeaseMs: (META && META.gpuLeaseMs != null) ? META.gpuLeaseMs : null
            };
            r.prompts = job.log.map(function (e) { return e.messages; });
            r.replies = job.log.map(function (e) { return e.reply; });
            r.reasoning = job.log.map(function (e) { return e.reasoning; });
            r.failure = Tax.classifyFailure({
              ok: r.ok, errors: r.errors, visualErrors: r.visualErrors, code: r.code,
              finishReason: (job.log[0] && job.log[0].meta && job.log[0].meta.finishReason) || null,
              exhausted: r.exhausted, stalled: r.stalled, history: r.history, calls: job.log,
              suite: job.suite, task: job.task, arm: ARM,
              reply: r.replies && r.replies[r.replies.length - 1],
              reasoning: r.reasoning && r.reasoning[r.reasoning.length - 1]
            });
            var tdir = path.join(OUT, "transcripts", job.task);
            fs.mkdirSync(tdir, { recursive: true });
            r.transcript = ["transcripts", job.task, job.cond + "_run" + (job.trial + 1) + ".json"].join("/");
            fs.writeFileSync(path.join(OUT, r.transcript), JSON.stringify({
              suite: job.suite, task: job.task, cond: job.cond, trial: job.trial, seed: job.seed,
              ok: r.ok, failure: r.failure, calls: job.log
            }, null, 1));
            r.suite = job.suite; r.kind = job.kind; r.task = job.task; r.trial = job.trial; r.cond = job.cond; r.seed = job.seed;
            r.soloMode = job.soloMode || SOLO_MODE;
            var keep = {}, k; for (k in r) if (k !== "code") keep[k] = r[k];
            results.push(keep); save();
            console.log("[" + idx + "/" + jobs.length + "] " + job.task + " " + job.cond + " t" + job.trial +
              ": " + (r.ok ? "PASS" : "FAIL") +
              (r.firstDraftOk ? " (first)" : (r.ok ? " (repaired)" : "")) +
              "  " + r.calls + " call(s), " + r.tokens + " tok, " + Math.round(r.ms / 1000) + " s" +
              (r.ttftMs != null ? "  ttft=" + r.ttftMs + "ms" : "") +
              (r.activeSkills && r.activeSkills.length ? "  skills=" + r.activeSkills.join("+") : "") +
              (r.failure && r.failure.tag ? "  tag=" + r.failure.tag : "") +
              (r.ok ? "" : "  | " + String((r.errors || ["?"])[0]).slice(0, 110)));
            next();
          });
        });
      });
    });
  }

  function start() {
    warmShelves();
    META = makeMeta();
    console.log("=== 4-task bench arm=" + ARM + " backend=" + BACKEND + " model=" + MODEL +
      (ARM === "evelyn_solo" ? "" : (" port " + PORT + " ctx " + serverCtx)) +
      ": " + jobs.length + " runs (" + results.length + " already done) ===");
    waitIdle(function () {
      runProbe(function () {
        if (probe) console.log("effort probe: " + JSON.stringify(probe.runs));
        next();
      });
    });
  }

  if (ARM === "evelyn_solo") {
    try { ensureSoloClient(SOLO_MODE === "full" ? "full" : "raw"); } catch (eLoad) {
      console.error("Roy3 load failed: " + eLoad.message);
      process.exit(2);
    }
    start();
  } else {
    http.get({ host: HOST, port: PORT, path: "/props" }, function (res) {
      var b = []; res.on("data", function (d) { b.push(d); });
      res.on("end", function () {
        try {
          var pj = JSON.parse(Buffer.concat(b).toString("utf8"));
          serverCtx = pj.default_generation_settings && pj.default_generation_settings.n_ctx;
          serverProps = {
            model_path: pj.model_path || null, build_info: pj.build_info || null,
            total_slots: pj.total_slots || null, modalities: pj.modalities || null, n_ctx: serverCtx
          };
        } catch (e) { serverCtx = null; }
        start();
      });
    }).on("error", function () {
      console.error("server not reachable at " + HOST + ":" + PORT + " (start it with tools/run_4test_arm.mjs)");
      process.exit(2);
    });
  }
})();
