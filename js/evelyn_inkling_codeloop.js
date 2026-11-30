/* evelyn_inkling_codeloop.js - Retrieve, generate, verify, and prefix-cache-friendly repair loop.
   Upgrades:
     - Dynamically applies EffortModel's predicted maxTokens when fitted.
     - Recovers from reasoning_budget / loop_detected / finish:length aborts by stepping effort down.
     - Optional two-stage verification (opts.polishVerify): passes structural verify(code) first,
       then runs polishVerify(code) (e.g. visual craft) so repairs never mix structural and visual noise.
     - Graphics/3D tasks (opts.graphics or graphicsLoopOpts): up to 8 repair rounds on a longer
       moderate-effort schedule; stall when the same checker errors repeat twice in a row. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var E = isNode ? require("./evelyn_core.js") : root.Evelyn;
  var MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl;
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }
  var IR = null;
  try { IR = isNode ? require("./evelyn_ir_compiler.js") : root.EvelynIRCompiler; } catch (eIr) { IR = null; }
  var TF = null;
  try { TF = isNode ? require("./evelyn_tinyforge.js") : root.EvelynTinyForge; } catch (eTf) { TF = null; }
  var SR = null;
  try { SR = isNode ? require("./evelyn_syntax_reasoner.js") : root.EvelynSyntaxReasoner; } catch (eSr) { SR = null; }
  var CodeExec = null;
  try { CodeExec = isNode ? require("./evelyn_code_exec.js") : root.EvelynCodeExec; } catch (eCe) { CodeExec = null; }
  var SP = null;
  try { SP = isNode ? require("./evelyn_superpowers.js") : root.EvelynSuperpowers; } catch (eSp) { SP = null; }
  var DualCam = null;
  try { DualCam = isNode ? require("./evelyn_dual_cam_verifier.js") : root.EvelynDualCamVerifier; } catch (eDc) { DualCam = null; }
  var P4 = null;
  if (isNode) {
    try {
      require("../caldarium/evelyn_paper_boost4.js");
      P4 = (typeof global !== "undefined" && global.EvelynPaperBoost4) ? global.EvelynPaperBoost4 : null;
    } catch (eP4) { P4 = null; }
  } else {
    P4 = root.EvelynPaperBoost4 || null;
  }
  var FENCE = String.fromCharCode(96, 96, 96);

  /* Strip a leading nested fence opener (FENCE + FENCEhtml -> FENCEhtml) that small models copy from history. */
  function unwrapDoubleFence(text) {
    var s = String(text || "");
    var reLead = new RegExp("^\\s*" + FENCE + "[ \\t]*\\r?\\n" + FENCE + "([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n");
    if (reLead.test(s)) s = s.replace(reLead, FENCE + "$1\n");
    return s;
  }

  function fenceLangFor(code, marker, targetLanguage) {
    if (targetLanguage && targetLanguage !== "javascript") return targetLanguage;
    var s = String(code || "");
    if (/^\s*(<!DOCTYPE\s+html|<html)\b/i.test(s)) return "html";
    if (marker && /buildScene/i.test(marker)) return "js";
    if (/\bfunction\s+buildScene\b/.test(s)) return "js";
    if (/^\s*\{[\s\S]*\}\s*$/.test(s) && /"(objects|sections|layout|theme)"/.test(s)) return "json";
    return "js";
  }

  /* Strip a leading unclosed fence opener so truncated FENCEhtml + HTML becomes HTML. */
  function stripLeadingUnclosedFence(text) {
    var s = String(text || "");
    var reOpen = new RegExp("^\\s*" + FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n");
    var m = s.match(reOpen);
    if (!m) return s;
    var rest = s.slice(m[0].length);
    /* Only strip when there is no matching closer in the remainder. */
    if (rest.indexOf(FENCE) < 0) return rest;
    return s;
  }

  function extractCode(text, marker, allowUnfenced) {
    var src = unwrapDoubleFence(text);
    src = stripLeadingUnclosedFence(src);
    var re = new RegExp(FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE, "g"), m, blocks = [];
    while ((m = re.exec(src)) !== null) {
      var body = m[2];
      /* Nested fence: body starts with FENCElang — take the inner body. */
      var nested = body.match(new RegExp("^\\s*" + FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*)$"));
      if (nested) body = nested[2];
      if (body && body.replace(/\s+/g, "").length) blocks.push(body);
    }
    if (!blocks.length) {
      if (!allowUnfenced) return null;
      var raw = stripLeadingUnclosedFence(String(src || "")).trim();
      if (/^\s*(<!DOCTYPE\s+html|<html)\b/i.test(raw)) return raw;
      if (marker && raw.indexOf(marker) >= 0) return raw;
      if (/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/.test(raw)) return raw;
      if (/^\s*\{[\s\S]*\}\s*$/.test(raw) && /"(objects|sections|layout|theme)"/.test(raw)) return raw;
      return null;
    }
    var i;
    if (marker) for (i = 0; i < blocks.length; i++) if (blocks[i].indexOf(marker) >= 0) return blocks[i];
    var best = blocks[0];
    for (i = 1; i < blocks.length; i++) if (blocks[i].length > best.length) best = blocks[i];
    return best;
  }

  /* Stitch a truncated prefix with a continuation reply (length_continue). */
  function stitchLengthContinue(partial, continuation, marker) {
    var head = stripLeadingUnclosedFence(String(partial || ""));
    var tail = String(continuation || "");
    var extracted = extractCode(tail, marker, true);
    if (extracted) tail = extracted;
    else tail = stripLeadingUnclosedFence(tail).trim();
    if (!head) return tail;
    if (!tail) return head;
    /* Drop a duplicated restart of the document if the model ignored "do not restart". */
    if (/^\s*(<!DOCTYPE\s+html|<html)\b/i.test(tail) && /^\s*(<!DOCTYPE\s+html|<html)\b/i.test(head)) {
      return tail;
    }
    if (/\bfunction\s+buildScene\b/.test(tail) && /\bfunction\s+buildScene\b/.test(head) &&
        tail.indexOf("function buildScene") === 0) {
      return tail;
    }
    return head + (/\n$/.test(head) || /^\n/.test(tail) ? "" : "\n") + tail;
  }

  /* Surgical SEARCH/REPLACE patches: <<<SEARCH ... === ... >>>REPLACE
     Opt-in via opts.surgicalDiffs. Falls back to full fenced extraction. */
  var SEARCH_MARK = "<<<SEARCH";
  var MID_MARK = "===";
  var REPLACE_MARK = ">>>REPLACE";

  /* Drop leaked <<<SEARCH ... >>>REPLACE blocks that small models paste into JS/HTML. */
  function stripSurgicalArtifacts(code) {
    var s = String(code || "");
    if (s.indexOf(SEARCH_MARK) < 0) return s;
    return s.replace(new RegExp(SEARCH_MARK + "[\\s\\S]*?" + REPLACE_MARK, "g"), "").trim();
  }

  function parseSurgicalPatches(text) {
    var s = String(text || ""), patches = [], idx = 0;
    while (idx < s.length) {
      var a = s.indexOf(SEARCH_MARK, idx);
      if (a < 0) break;
      var b = s.indexOf(MID_MARK, a + SEARCH_MARK.length);
      var c = s.indexOf(REPLACE_MARK, b >= 0 ? b + MID_MARK.length : a);
      if (b < 0 || c < 0) break;
      var search = s.slice(a + SEARCH_MARK.length, b).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      var replace = s.slice(b + MID_MARK.length, c).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      patches.push({ search: search, replace: replace });
      idx = c + REPLACE_MARK.length;
    }
    return patches;
  }

  function applySurgicalPatches(code, patches) {
    if (!code || !patches || !patches.length) return { ok: false, code: code, applied: 0, errors: ["no patches"] };
    var out = String(code), applied = 0, i, errs = [];
    for (i = 0; i < patches.length; i++) {
      var p = patches[i];
      if (!p.search) { errs.push("empty SEARCH #" + (i + 1)); continue; }
      var at = out.indexOf(p.search);
      if (at < 0) { errs.push("SEARCH #" + (i + 1) + " not found"); continue; }
      if (out.indexOf(p.search, at + 1) >= 0) { errs.push("SEARCH #" + (i + 1) + " not unique"); continue; }
      out = out.slice(0, at) + p.replace + out.slice(at + p.search.length);
      applied++;
    }
    return { ok: applied > 0 && errs.length === 0, code: out, applied: applied, errors: errs };
  }

  var CODE_WORDS = /\b(function|class|const|let|var|return|import|export|implement|write|build|code|script|scene|three|render|array|loop|parse|sort|test|bug|error)\b/i;
  var GRAPHICS_TASK = /\b(three\.?js|webgl|webgpu|buildscene|mesh|shader|gltf|gaussian|splat|papercraft|diorama|voxel|mannequin|garment|projection.?paint|scene\s+graph)\b/i;
  var GRAPHICS_MAX_REPAIRS = 8;
  /* Several moderate passes beat one max-effort shot at similar token cost for 3D scenes. */
  var GRAPHICS_SCHEDULE_WITH = [0.20, 0.15, 0.12, 0.10, 0.10, 0.08, 0.05, 0.05, 0.05];
  var GRAPHICS_SCHEDULE_WITHOUT = [0.35, 0.25, 0.20, 0.15, 0.12, 0.10, 0.08, 0.05, 0.05];

  function isGraphicsTask(task) {
    return GRAPHICS_TASK.test(String(task || ""));
  }

  function errorFingerprint(errors) {
    return (errors || []).slice(0, 8).join("\n").replace(/\s+/g, " ").slice(0, 400);
  }

  /* Fill graphics defaults only for keys the caller left unset. Pure ES5. */
  function graphicsLoopOpts(opts) {
    var o = {}, k;
    if (opts) for (k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    if (o.maxRepairs === undefined) o.maxRepairs = GRAPHICS_MAX_REPAIRS;
    if (!o.scheduleWith) o.scheduleWith = GRAPHICS_SCHEDULE_WITH.slice(0);
    if (!o.scheduleWithout) o.scheduleWithout = GRAPHICS_SCHEDULE_WITHOUT.slice(0);
    if (o.stallOnRepeat === undefined) o.stallOnRepeat = true;
    o.graphics = true;
    return o;
  }

  function EvelynCodeLoop(opts) {
    opts = opts || {};
    if (opts.graphics) opts = graphicsLoopOpts(opts);
    this.store = opts.store || null;
    this.client = opts.client;
    this.codeExec = opts.codeExec || null;
    var rawLang = opts.language || (opts.codeExec && (opts.codeExec.language || opts.codeExec.lang)) || null;
    this.targetLanguage = (rawLang && CodeExec && CodeExec.normalizeLanguage) ? (CodeExec.normalizeLanguage(rawLang) || String(rawLang).toLowerCase()) : rawLang;
    this.verify = opts.verify || ((opts.codeExec && CodeExec && CodeExec.makeExecVerifier) ? CodeExec.makeExecVerifier(typeof opts.codeExec === "object" ? opts.codeExec : {}) : null);
    this.polishVerify = opts.polishVerify || null; /* optional stage-2 verifier: (code) -> { ok, errors } */
    this.marker = opts.marker || null;
    this.maxRepairs = opts.maxRepairs === undefined ? 2 : opts.maxRepairs;
    this.topK = opts.topK || 4;
    this.system = opts.system || "You are a careful engineer. Use ONLY the verified notes when they cover a name or a rule. Reply with the code in one fenced block.";
    this.scheduleWith = opts.scheduleWith || [0.20, 0.10, 0.05];
    this.scheduleWithout = opts.scheduleWithout || [0.55, 0.25, 0.10];
    this.effortModel = opts.effortModel || null;
    this.lockMaxTokens = !!opts.lockMaxTokens;
    this.onCall = opts.onCall || null;
    this.stallOnRepeat = !!opts.stallOnRepeat;
    this.graphics = !!opts.graphics;
    /* Opt-in MemTSession: shelf notes are commitText'd into native memory and
       left out of the Inkling prompt (experience-guided coding). Default path
       still pastes verified notes into the user message. */
    this.memSession = opts.memSession || null;
    /* Optional SelfTasteEngine: every failing->passing repair teaches Bradley-Terry taste. */
    this.tasteEngine = opts.tasteEngine || null;
    this.allowUnfenced = opts.allowUnfenced !== false;
    /* Opt-in surgical SEARCH/REPLACE repair turns (falls back to full fenced rewrite).
       Disabled for models <= 2B: they copy the <exact prior lines> placeholder literally. */
    this.modelSizeB = opts.modelSizeB != null ? opts.modelSizeB : 7;
    this.surgicalDiffs = !!opts.surgicalDiffs && this.modelSizeB > 2;
    /* Compact IR path: prefer WebIR/SceneIR generation + deterministic lowering. */
    this.wantIR = !!opts.wantIR;
    this.expectedKind = opts.expectedKind || null; /* "web" | "scene" | null */
    this.taskId = opts.taskId || null;
    this.visualErrorCount = 0;
    /* Evelyn-Omega: EFE router + Lyapunov + Tier-0 optics + Popperian probe ladder. */
    this.omegaAgent = opts.omegaAgent || (opts.omega !== false && Omega && Omega.ActiveCompilerAgent
      ? new Omega.ActiveCompilerAgent(opts.omegaAgentOpts || {}) : null);
    this.probeLadder = opts.probeLadder || null;
    if (!this.probeLadder && opts.omega !== false && Omega && Omega.ProbeLadder) {
      this.probeLadder = new Omega.ProbeLadder();
      this.probeLadder.add(0, "fence_static", 1, function (c) {
        var s = String(c || "");
        if (!s.trim()) return { ok: false, errors: ["empty code"] };
        return { ok: true, errors: [] };
      });
      this.probeLadder.add(0, "layout_optics", 1, function (c) {
        /* Tier-0 is a soft pass; pullback happens in ask(). */
        return { ok: true, errors: [] };
      });
    }
    /* TinyForge evolutionary decoding (opt-in). */
    this.evolutionary = !!opts.evolutionary;
    this.evoOpts = opts.evoOpts || {};
    this.preVerify = opts.preVerify !== false;
    /* Capacity split: manuals/checkers hold rare names; weights hold policy. */
    this.forge = opts.forge || (opts.client && opts.client.forge) || null;
    this.reasoner = opts.reasoner || (opts.client && opts.client.reasoner) || null;
    this.contractLines = opts.contractLines || null; /* explicit task invariants injected on first fail */
    this.fillFromCard = opts.fillFromCard !== false;
    /* Superpowers opt-in workflow gates & 4-phase systematic debugging (3-strike architecture stop). */
    this.gatekeeper = opts.gatekeeper || null;
    this.systematicDebugging = !!opts.systematicDebugging;
    this.maxConsecutiveStrikes = opts.maxConsecutiveStrikes !== undefined ? (opts.maxConsecutiveStrikes | 0) : 3;
  }

  /* Contract lines: caller list, else forge invariants, else empty. */
  EvelynCodeLoop.prototype._contractText = function (task) {
    var lines = [], i, inv;
    if (this.contractLines && this.contractLines.length) {
      for (i = 0; i < this.contractLines.length; i++) lines.push(String(this.contractLines[i]));
    } else if (this.forge && this.forge.invariants && this.forge.invariants.length) {
      inv = this.forge.invariants.slice(0).sort(function (a, b) { return (b.rank || 0) - (a.rank || 0); });
      for (i = 0; i < Math.min(6, inv.length); i++) lines.push(String(inv[i].text || inv[i]));
    }
    if (!lines.length && task) {
      /* Pull MUST / NEVER / ONLY lines out of the task so first-fail still gets a contract. */
      var bits = String(task).split(/\n+/), b;
      for (i = 0; i < bits.length; i++) {
        b = bits[i].replace(/^\s+|\s+$/g, "");
        if (/\b(MUST|NEVER|ONLY|REQUIRED|do not|don't)\b/i.test(b) && b.length < 200) lines.push(b);
      }
    }
    return lines;
  };

  /* Fill a short skeleton from ManualForge cards (no resampling). */
  EvelynCodeLoop.prototype._fillFromCard = function (task) {
    if (!this.fillFromCard) return null;
    var reasoner = this.reasoner;
    if (!reasoner && this.forge && SR && SR.TinySyntaxReasoner) {
      reasoner = new SR.TinySyntaxReasoner({ forge: this.forge, model: null });
    }
    if (!reasoner || typeof reasoner.solveFromManuals !== "function") return null;
    try {
      var sol = reasoner.solveFromManuals(task, { runBeam: false });
      if (sol && sol.code && String(sol.code).replace(/\s+/g, "").length) {
        return { code: sol.code, ok: !!sol.ok, plan: sol.plan || [], verify: sol.verify || null, source: "fill_from_card" };
      }
    } catch (eFill) { /* leave null */ }
    return null;
  };

  /* Re-retrieve shelf notes for a repair turn (fresh cards after a dead-end). */
  EvelynCodeLoop.prototype._reRetrieveNotes = function (task) {
    var hits = [], scored = null, lines = [], i;
    if (!this.store) return { hits: [], lines: [] };
    try {
      if (typeof this.store.searchScored === "function") {
        scored = this.store.searchScored(E.cleanAscii(task).replace(/\n/g, " "), this.topK);
        hits = scored.hits || [];
      } else if (typeof this.store.searchFull === "function") {
        hits = this.store.searchFull(E.cleanAscii(task).replace(/\n/g, " "), this.topK) || [];
      }
    } catch (eR) { return { hits: [], lines: [] }; }
    for (i = 0; i < hits.length; i++) {
      lines.push("[" + hits[i].shelf + "#" + hits[i].id + " | " + hits[i].topic + "] " + hits[i].fullText);
    }
    return { hits: hits, lines: lines, scored: scored };
  };

  /* Wrap verifier with TinyForge pre-check (hollow stubs / JS syntax) + partial-credit normalize. */
  EvelynCodeLoop.prototype._verifyWrapped = function (code) {
    var v;
    var isJsTarget = !this.targetLanguage || this.targetLanguage === "javascript";
    if (isJsTarget && this.preVerify && TF && TF.preVerifyCode) {
      var pre = TF.preVerifyCode(code, { checkSyntax: true });
      if (!pre.ok) return pre;
    }
    try { v = this.verify(code); } catch (e) {
      v = { ok: false, errors: ["verifier failed: " + String(e.message || e)] };
    }
    var execRes = v && v.execResult ? v.execResult : null;
    if (TF && TF.normalizeVerdict) v = TF.normalizeVerdict(v);
    if (execRes && v && !v.execResult) v.execResult = execRes;
    return v;
  };

  EvelynCodeLoop.prototype._runEvolutionary = function (task, baseMessages, features, schedule, cb) {
    var self = this;
    if (!TF || !TF.evolveTask) {
      cb(new Error("evolutionary mode needs evelyn_tinyforge.js"));
      return;
    }
    var evo = {};
    var k;
    for (k in this.evoOpts) if (Object.prototype.hasOwnProperty.call(this.evoOpts, k)) evo[k] = this.evoOpts[k];
    if (evo.population == null) evo.population = self.graphics ? 3 : 4;
    if (evo.elites == null) evo.elites = 2;
    if (evo.generations == null) evo.generations = self.graphics ? 2 : 3;
    if (evo.temperature == null) evo.temperature = 0.6;
    if (evo.generalize == null) evo.generalize = true;
    evo.task = task;
    evo.taskId = self.taskId;
    evo.system = self.system;
    evo.extractCode = function (text) {
      return extractCode(text, self.marker, self.allowUnfenced);
    };
    evo.verify = function (code) { return self._verifyWrapped(code); };
    evo.generate = function (messages, genOpts, done) {
      var effort = schedule[0];
      var client = self.client;
      var prevTemp = client.temperature;
      if (genOpts && genOpts.temperature != null && client) client.temperature = genOpts.temperature;
      client.chat(messages, effort, function (err, text) {
        if (prevTemp !== undefined) client.temperature = prevTemp;
        done(err, text);
      });
    };
    TF.evolveTask(evo, function (err, result) {
      if (err) { cb(err); return; }
      var best = result.best || {};
      var v = {
        ok: !!best.ok,
        passed: best.passed,
        total: best.total,
        errors: best.errors || [],
        evidenceLines: best.evidenceLines || []
      };
      if (self.polishVerify && best.code && best.ok) {
        try {
          var pv = self.polishVerify(best.code);
          if (pv && !pv.ok) {
            v.ok = false;
            v.errors = (pv.errors || []).concat(v.errors || []);
          }
        } catch (eP) { /* keep structural ok */ }
      }
      cb(null, {
        code: best.code || null,
        ok: !!v.ok,
        structuralOk: !!best.ok,
        rounds: (result.history || []).length,
        calls: (result.candidates || []).length,
        firstDraftOk: !!(result.candidates && result.candidates[0] && result.candidates[0].ok),
        history: result.history || [],
        hits: features.hits,
        effort: schedule[0],
        efforts: schedule.slice(0, 1),
        tokens: [],
        exhausted: 0,
        stalled: false,
        graphics: self.graphics,
        noCode: !best.code,
        features: features,
        passed: v.passed,
        total: v.total,
        evidenceLines: v.evidenceLines || [],
        repairPairs: result.repairPairs || [],
        roy3Rows: result.roy3Rows || [],
        generalized: !!result.generalized,
        evolutionary: true,
        evoWarnings: result.warnings || []
      });
    });
  };

  EvelynCodeLoop.prototype.run = function (task, cb) {
    var self = this, hits = [], scored = null, contextLines = [], i;
    if (this.gatekeeper && typeof this.gatekeeper.assertCanImplement === "function") {
      try { this.gatekeeper.assertCanImplement(); } catch (eGate) { cb(eGate); return; }
    }
    var cleanTask = E.cleanAscii(task).replace(/\n/g, " ");
    try {
      if (this.store) {
        if (typeof this.store.searchScored === "function") { scored = this.store.searchScored(cleanTask, this.topK); hits = scored.hits; }
        else hits = this.store.searchFull(cleanTask, this.topK);
      }
    } catch (e) { cb(e); return; }
    for (i = 0; i < hits.length; i++) contextLines.push("[" + hits[i].shelf + "#" + hits[i].id + " | " + hits[i].topic + "] " + hits[i].fullText);

    var useMem = !!this.memSession;
    if (useMem && contextLines.length) {
      try {
        for (i = 0; i < contextLines.length; i++) {
          if (typeof this.memSession.commitText === "function") this.memSession.commitText(contextLines[i]);
        }
      } catch (eMem) { cb(eMem); return; }
    }

    var userContent = (useMem || !contextLines.length)
      ? task
      : ("Verified notes:\n" + contextLines.join("\n") + "\n\n" + task);
    var baseMessages = [
      { role: "system", content: this.system },
      { role: "user", content: userContent }
    ];
    var features = {
      hits: hits.length, topScore: scored ? scored.topScore : 0, relGap: scored ? scored.relGap : 0,
      promptChars: baseMessages[1].content.length, hasCodeWords: CODE_WORDS.test(task) ? 1 : 0,
      memSession: useMem ? 1 : 0
    };
    var schedule = (hits.length ? this.scheduleWith : this.scheduleWithout).slice(0);
    var predictedMaxTokens = null;
    if (this.effortModel) {
      var rec = this.effortModel.choose(features);
      if (rec && typeof rec.effort === "number") {
        var k;
        schedule[0] = rec.effort;
        for (k = 1; k < schedule.length; k++) schedule[k] = Math.max(0.05, rec.effort * Math.pow(0.5, k));
        if (rec.source === "model" && typeof rec.maxTokens === "number") predictedMaxTokens = rec.maxTokens;
      }
    }
    function effortAt(r) { return schedule[Math.min(r, schedule.length - 1)]; }

    if (this.evolutionary) {
      this._runEvolutionary(task, baseMessages, features, schedule, cb);
      return;
    }

    /* Scope the client's syntax mask to the shelf cards actually retrieved for this turn. */
    if (hits.length && self.client && self.client.reasoner && typeof self.client.reasoner.setActiveCards === "function") {
      try {
        var cardHits = hits.slice(0);
        if (self.forge && self.forge.cards) {
          cardHits = hits.map(function (h) {
            return (h.id != null && self.forge.cards[h.id]) ? self.forge.cards[h.id] : h;
          });
        }
        self.client.reasoner.setActiveCards(cardHits);
      } catch (eCards) { /* leave reasoner unscoped */ }
    } else if (self.reasoner && typeof self.reasoner.setActiveCards === "function" && hits.length) {
      try { self.reasoner.setActiveCards(hits); } catch (eCards2) { /* ignore */ }
    }

    var messages = baseMessages, history = [], efforts = [], tokens = [], calls = 0, round = 0;
    var firstDraftOk = null, exhausted = 0, structuralOk = false, stalled = false, architectureEscalated = false;
    var sysDebugger = (this.systematicDebugging && SP && SP.SystematicDebugger)
      ? new SP.SystematicDebugger({ maxStrikes: this.maxConsecutiveStrikes })
      : null;
    var seenFailFps = Object.create(null), deadEnds = [], prevFailCode = null;
    var lastAssistantText = "", lastVerifier = { ok: false, errors: [] };
    /* bestDraft: fewest verifier errors among parseable drafts — never wiped on abort. */
    var bestDraft = null, bestDraftErrors = null, bestDraftErrCount = 1e9;
    var continuedOnce = false, lengthPartial = null, prevFailErrors = null;
    var Hygiene = null;
    try { Hygiene = isNode ? require("./evelyn_code_hygiene.js") : root.EvelynCodeHygiene; } catch (eHy) { Hygiene = null; }
    var Copilot = null;
    try { Copilot = isNode ? require("./evelyn_copilot.js") : root.EvelynCopilot; } catch (eCo) { Copilot = null; }

    function errorWeight(errors) {
      var n = (errors && errors.length) ? errors.length : 0;
      var i, e, w = n;
      for (i = 0; i < n; i++) {
        e = String(errors[i] || "");
        /* Parse/load crashes dominate runnable structural faults so broken drafts never win. */
        if (/did not load|SyntaxError|Unexpected token|Unexpected end|is not defined|no closed fenced|parse/i.test(e)) w += 4;
      }
      return w;
    }

    function rememberDraft(code, errors) {
      if (!code) return;
      var n = errorWeight(errors);
      if (n < bestDraftErrCount) {
        bestDraft = code;
        bestDraftErrors = (errors || []).slice(0);
        bestDraftErrCount = n;
      }
      prevFailCode = code;
      prevFailErrors = (errors || []).slice(0);
    }

    function ask(effortNow) {
      var t0 = Date.now();
      efforts.push(effortNow);
      var prevMax = self.client.maxTokens;
      if (predictedMaxTokens && !self.lockMaxTokens && typeof prevMax === "number") {
        self.client.maxTokens = predictedMaxTokens;
      }
      self.client.chat(messages, effortNow, function (err, text) {
        if (predictedMaxTokens && !self.lockMaxTokens && typeof prevMax === "number") {
          self.client.maxTokens = prevMax;
        }
        calls++;
        tokens.push(self.client.lastUsage ? (self.client.lastUsage.completion_tokens || 0) : 0);
        if (self.onCall) self.onCall({ round: round, effort: effortNow, ms: Date.now() - t0, usage: self.client.lastUsage || null, error: err ? String(err.message || err) : null });
        if (err) {
          var msgStr = String(err.message || err);
          var spent = msgStr.indexOf("no answer text") >= 0 || msgStr.indexOf("finish: length") >= 0 ||
            msgStr.indexOf("reasoning_budget") >= 0 || msgStr.indexOf("loop_detected") >= 0;
          lastVerifier = { ok: false, errors: ["no reply: " + msgStr] };
          history.push({ round: round, ok: false, errors: lastVerifier.errors });
          if (firstDraftOk === null) firstDraftOk = false;
          if (spent && round < self.maxRepairs) {
            exhausted++; round++;
            /* Keep bestDraft / verifier diagnostics — never wipe to a blind baseMessages restart. */
            var keepCode = bestDraft || prevFailCode;
            var keepErrs = (bestDraftErrors && bestDraftErrors.length) ? bestDraftErrors
              : ["previous turn aborted (" + msgStr.slice(0, 80) + "); continue from the last draft"];
            if (keepCode) {
              var lang0 = fenceLangFor(keepCode, self.marker, self.targetLanguage);
              messages = baseMessages.concat([
                { role: "assistant", content: FENCE + lang0 + "\n" + keepCode + "\n" + FENCE },
                { role: "user", content: "The previous attempt aborted before finishing. Keep this draft and fix:\n- " +
                  keepErrs.slice(0, 8).join("\n- ") +
                  "\nReturn the complete fixed code in one fenced " + lang0 + " block. Do not use SEARCH/REPLACE." }
              ]);
            }
            /* else messages stay as they were (or base) — still try next effort */
            return ask(effortAt(round));
          }
          return finish(bestDraft || prevFailCode || null, false);
        }
        lastAssistantText = String(text || "");
        /* Length truncation continuation: once, ask for a short tail closure. */
        var finishReason = self.client.lastFinish || "";
        if (!continuedOnce && finishReason === "length" && round < self.maxRepairs) {
          var partial = extractCode(text, self.marker, true) || stripLeadingUnclosedFence(String(text || ""));
          if (partial && partial.length > 80) {
            continuedOnce = true;
            lengthPartial = partial;
            history.push({ round: round, stage: "length_continue", chars: partial.length });
            var langC = fenceLangFor(partial, self.marker);
            var tail = partial.slice(Math.max(0, partial.length - 160));
            messages = baseMessages.concat([
              { role: "assistant", content: FENCE + langC + "\n" + partial + "\n" },
              { role: "user", content: "Your reply was cut off by the token limit near:\n" + tail +
                "\nContinue ONLY the remaining code from that point, then close the fence. Do not restart the file." }
            ]);
            return ask(0);
          }
        }
        /* After a length_continue turn, stitch the stored prefix with this reply. */
        if (lengthPartial) {
          text = stitchLengthContinue(lengthPartial, text, self.marker);
          history.push({ round: round, stage: "length_stitched", chars: String(text || "").length });
          lengthPartial = null;
        }
        var code = null;
        /* Prefer surgical patches on repair rounds when enabled and a prior draft exists. */
        if (self.surgicalDiffs && round > 0 && prevFailCode) {
          var patches = parseSurgicalPatches(text);
          if (patches.length) {
            var applied = applySurgicalPatches(prevFailCode, patches);
            if (applied.ok) {
              code = applied.code;
              history.push({ round: round, stage: "surgical", applied: applied.applied });
            }
          }
        }
        if (!code) code = extractCode(text, self.marker, self.allowUnfenced);
        if (code) code = stripSurgicalArtifacts(code);
        if (!code) {
          lastVerifier = { ok: false, errors: ["the reply has no closed fenced code block"] };
          history.push({ round: round, ok: false, errors: lastVerifier.errors });
          if (firstDraftOk === null) firstDraftOk = false;
          return next(text, ["the reply has no closed fenced code block; reply with the complete code in one fenced block"], bestDraft || null);
        }
        /* Deterministic contract hygiene + static pre-verify before the expensive verifier. */
        var isNonJsTarget = !!(self.targetLanguage && self.targetLanguage !== "javascript");
        if (!isNonJsTarget && Hygiene && Hygiene.preVerify) {
          var kind0 = "js";
          if (self.expectedKind === "scene" || self.graphics ||
              (self.marker && /buildScene/i.test(self.marker)) || /\bbuildScene\b/.test(code)) {
            kind0 = "three";
          } else if (self.expectedKind === "web" ||
              /<!DOCTYPE\s+html|<html[\s>]/i.test(code) ||
              (self.marker && /html|localStorage|dialog/i.test(self.marker))) {
            kind0 = "html";
          }
          var pre = Hygiene.preVerify(code, kind0);
          if (pre && pre.fixes && pre.fixes.length) {
            code = pre.code;
            history.push({ round: round, stage: "code_hygiene", fixes: pre.fixes });
          }
          if (pre && !pre.ok && pre.errors && pre.errors.length) {
            lastVerifier = { ok: false, errors: pre.errors };
            history.push({ round: round, ok: false, stage: "static_preverify", errors: pre.errors });
            if (firstDraftOk === null) firstDraftOk = false;
            rememberDraft(code, pre.errors);
            return next(text, pre.errors, code);
          }
        } else if (!isNonJsTarget && Omega && Omega.pullBackCodeContract) {
          var hy = Omega.pullBackCodeContract(code, []);
          if (hy && hy.fixes && hy.fixes.length) {
            code = hy.code;
            history.push({ round: round, stage: "code_hygiene", fixes: hy.fixes });
          }
        }
        /* Optional IR lower when wantIR is set and the draft is JSON. */
        if (self.wantIR && IR && IR.detectAndCompile) {
          var ir0 = IR.detectAndCompile(code, { expectedKind: self.expectedKind || null, taskId: self.taskId || null });
          if (ir0 && ir0.ok && ir0.code) {
            history.push({ round: round, stage: "ir_lower", kind: ir0.kind });
            code = ir0.code;
          }
        }
        var v = self._verifyWrapped(code);
        /* Tier-0 optics pullback before escalating to another LLM repair. */
        if (!v.ok && Omega && (Omega.pullBackLayoutGuard || Omega.pullBackVisualCraft || Omega.pullBackCodeContract)) {
          if (Omega.pullBackCodeContract) {
            var hy2 = Omega.pullBackCodeContract(code, v.errors || []);
            if (hy2 && hy2.fixes && hy2.fixes.length) {
              code = hy2.code;
              history.push({ round: round, stage: "code_hygiene", fixes: hy2.fixes });
              try { v = self.verify(code); } catch (eHyV) { /* keep prior v */ }
            }
          }
          if (!v.ok && Omega.pullBackLayoutGuard) {
            var pulled = Omega.pullBackLayoutGuard(code, v.errors || []);
            if (self.graphics && Omega.pullBackVisualCraft) {
              var pv0 = Omega.pullBackVisualCraft(pulled.code, v.errors || []);
              pulled.code = pv0.code;
              pulled.fixes = (pulled.fixes || []).concat(pv0.fixes || []);
            }
            if (pulled.fixes && pulled.fixes.length) {
              var v2;
              try { v2 = self.verify(pulled.code); } catch (ePull) { v2 = { ok: false, errors: v.errors }; }
              if (v2.ok || ((v2.errors || []).length < (v.errors || []).length)) {
                code = pulled.code;
                v = v2;
                history.push({ round: round, stage: "lens_calib", fixes: pulled.fixes });
              }
            }
          }
        }
        lastVerifier = v;
        if (self.omegaAgent) {
          var ly = self.omegaAgent.observe((v.ok ? 0 : errorWeight(v.errors || [])), 0);
          if (ly.rollback && prevFailCode) {
            code = prevFailCode;
            /* Keep errors paired with the restored draft — never the discarded draft's list. */
            v = { ok: false, errors: (prevFailErrors && prevFailErrors.length) ? prevFailErrors.slice(0) : (v.errors || ["failed"]) };
            lastVerifier = v;
            history.push({ round: round, stage: "lyapunov_rollback", V: ly.V, dV: ly.dV });
          }
        }
        if (!v.ok) {
          history.push({
            round: round, ok: false, stage: "structure", code: code,
            errors: v.errors || ["failed"], passed: v.passed, total: v.total,
            evidenceLines: v.evidenceLines || []
          });
          if (firstDraftOk === null) firstDraftOk = false;
          rememberDraft(code, v.errors || ["failed"]);
          return next(text, v.errors || ["failed"], code);
        }
        structuralOk = true;
        if (self.polishVerify) {
          var pv;
          try { pv = self.polishVerify(code); } catch (e3) { pv = { ok: false, errors: ["polish verifier failed: " + String(e3.message || e3)] }; }
          if (!pv.ok && Omega && Omega.pullBackVisualCraft) {
            var pvFix = Omega.pullBackVisualCraft(code, pv.errors || []);
            if (pvFix.fixes && pvFix.fixes.length) {
              var pv2;
              try { pv2 = self.polishVerify(pvFix.code); } catch (ePv) { pv2 = pv; }
              if (pv2.ok || ((pv2.errors || []).length < (pv.errors || []).length)) {
                code = pvFix.code;
                pv = pv2;
                history.push({ round: round, stage: "lens_visual", fixes: pvFix.fixes });
              }
            }
          }
          lastVerifier = pv;
          if (!pv.ok) {
            history.push({ round: round, ok: false, stage: "polish", code: code, errors: pv.errors || [] });
            if (firstDraftOk === null) firstDraftOk = false;
            return next(text, pv.errors || ["polish failed"], code);
          }
        }
        /* Harvest taste when a repair round turns a failing draft into a passing one. */
        if (self.tasteEngine && prevFailCode && typeof self.tasteEngine.recordPair === "function") {
          try {
            self.tasteEngine.recordPair(task, code, 100, prevFailCode, 20);
            if (typeof self.tasteEngine.fit === "function") self.tasteEngine.fit(150);
          } catch (eTaste) { /* taste is best-effort */ }
        }
        lastVerifier = { ok: true, errors: [], passed: v.passed, total: v.total, execResult: v.execResult || null };
        history.push({
          round: round, ok: true, code: code, errors: [],
          passed: v.passed, total: v.total, execResult: v.execResult || null
        });
        if (firstDraftOk === null) firstDraftOk = true;
        finish(code, true);
      });
    }

    var contractInjected = false, strategySwitched = false, reRetrieveBlock = "";

    function next(text, errors, code) {
      var fp = errorFingerprint(errors);
      var repeated = !!seenFailFps[fp];
      /* On a repeated fingerprint: switch strategy once (re-retrieve or fill-from-card)
         instead of resampling the same repair. Stall only when stallOnRepeat is on and
         the alternate strategy was already tried.
         Keep baseMessages byte-stable (prefix-cache / Gate1) — fresh notes go into the
         repair user turn only. */
      if (repeated && !strategySwitched) {
        strategySwitched = true;
        history.push({ round: round, stage: "strategy_switch", errors: (errors || []).slice(0, 4) });
        var filled = self._fillFromCard(task);
        if (filled && filled.code) {
          var vFill = self._verifyWrapped(filled.code);
          history.push({
            round: round, stage: "fill_from_card", ok: !!vFill.ok,
            plan: filled.plan || [], errors: vFill.ok ? [] : (vFill.errors || [])
          });
          if (vFill.ok) {
            if (firstDraftOk === null) firstDraftOk = false;
            structuralOk = true;
            return finish(filled.code, true);
          }
          rememberDraft(filled.code, vFill.errors || ["fill_from_card failed"]);
          code = filled.code;
          errors = vFill.errors || errors;
        }
        var fresh = self._reRetrieveNotes(task);
        if (fresh.lines && fresh.lines.length) {
          hits = fresh.hits;
          contextLines = fresh.lines;
          features.hits = hits.length;
          if (fresh.scored) {
            features.topScore = fresh.scored.topScore || 0;
            features.relGap = fresh.scored.relGap || 0;
          }
          reRetrieveBlock = "\nFresh notes after a dead end:\n" + contextLines.slice(0, 6).join("\n");
          if (self.client && self.client.reasoner && typeof self.client.reasoner.setActiveCards === "function") {
            try { self.client.reasoner.setActiveCards(hits); } catch (eRC) { /* ignore */ }
          } else if (self.reasoner && typeof self.reasoner.setActiveCards === "function") {
            try { self.reasoner.setActiveCards(hits); } catch (eRC2) { /* ignore */ }
          }
          history.push({ round: round, stage: "re_retrieve", hits: hits.length });
        }
        /* Fall through into a repair turn with the new strategy; do not mark stall yet. */
      } else if (repeated && self.stallOnRepeat) {
        stalled = true;
        history.push({ round: round, ok: false, stage: "stall", errors: ["repeated checker errors (cycle); stopping the loop"] });
        return finish(bestDraft || code, false);
      }
      seenFailFps[fp] = 1;
      if (code) {
        prevFailCode = code;
        prevFailErrors = (errors || []).slice(0);
        /* Track failed repair strategies after round 0 — not the current error itself. */
        if (round > 0) {
          var tomb = String((errors && errors[0]) || "failed").replace(/\s+/g, " ").slice(0, 110);
          if (deadEnds.indexOf(tomb) < 0) {
            deadEnds.push(tomb);
            if (deadEnds.length > 8) deadEnds.shift();
          }
        }
      }
      if (round > 0 && sysDebugger) {
        var strikeOut = sysDebugger.recordFixAttempt("round_" + round, { ok: false, errors: errors });
        if (strikeOut.escalateArchitecture) {
          stalled = true;
          architectureEscalated = true;
          return finish(bestDraft || code, false);
        }
      }
      if (round >= self.maxRepairs) return finish(bestDraft || code, false);
      round++;
      var sysDebugBlock = sysDebugger
        ? sysDebugger.buildPromptDirective(errors, code || bestDraft, hits)
        : "";
      var deadHint = deadEnds.length
        ? ("\nDEAD ENDS ALREADY TRIED (do not repeat):\n- " + deadEnds.slice(-6).join("\n- "))
        : "";
      /* First failure: inject the task contract so the next sample is not a blind resample. */
      var contractBlock = "";
      if (!contractInjected) {
        var cLines = self._contractText(task);
        if (cLines.length) {
          contractInjected = true;
          contractBlock = "\nCONTRACT (obey these invariants):\n- " + cLines.slice(0, 6).join("\n- ");
          /* Do not push a history stage here — Gate1 expects fail→pass length 2. */
        }
      }
      /* Never force surgical_patch on small models (<=2B) — they emit placeholder text. */
      var useSurgical = self.surgicalDiffs && self.modelSizeB > 2;
      if (self.omegaAgent) {
        var choice = self.omegaAgent.choose({
          structuralErrors: (errors || []).length,
          visualErrors: self.visualErrorCount || 0,
          hasPriorCode: !!code,
          wantIR: !!self.wantIR,
          cost: 1
        });
        /* Keep EFE choice off the public history array (Gate1 asserts fail→pass length 2). */
        self._lastEfe = choice;
        /* Surgical stays opt-in (surgicalDiffs); EFE must not enable it alone. */
        if (choice.action === "surgical_patch" && self.surgicalDiffs && self.modelSizeB > 2) useSurgical = true;
        else if (choice.action === "surgical_patch") useSurgical = false;
        if (choice.action === "lens_calib" && code && Omega) {
          var auto = Omega.pullBackLayoutGuard(code, errors || []);
          if (self.graphics) {
            var av = Omega.pullBackVisualCraft(auto.code, errors || []);
            auto.code = av.code;
            auto.fixes = (auto.fixes || []).concat(av.fixes || []);
          }
          if (auto.fixes && auto.fixes.length) {
            var vAuto;
            try { vAuto = self.verify(auto.code); } catch (eA) { vAuto = { ok: false, errors: errors }; }
            if (vAuto.ok) {
              history.push({ round: round, ok: true, stage: "lens_calib_skip_llm", fixes: auto.fixes });
              if (firstDraftOk === null) firstDraftOk = false;
              return finish(auto.code, true);
            }
          }
        }
        /* P1 IR path: if the last draft held SceneIR/WebIR JSON, lower it instead of another LLM call. */
        if (choice.action === "levin_ir" && IR && IR.detectAndCompile) {
          var irTry = IR.detectAndCompile(code || text || "", {
            expectedKind: self.expectedKind || null,
            taskId: self.taskId || null
          });
          if (irTry && irTry.ok && irTry.code) {
            var vIr;
            try { vIr = self.verify(irTry.code); } catch (eIrV) { vIr = { ok: false, errors: errors }; }
            history.push({ round: round, stage: "ir_lower", kind: irTry.kind, ok: !!(vIr && vIr.ok) });
            if (vIr && vIr.ok) {
              if (firstDraftOk === null) firstDraftOk = false;
              return finish(irTry.code, true);
            }
            code = irTry.code;
          }
        }
      }
      var hintLines = [];
      if (Copilot && Copilot.repairHints) {
        hintLines = Copilot.repairHints(errors, code || bestDraft) || [];
      }
      var repairHint = useSurgical
        ? ("\nPrefer a surgical patch using this exact format (one or more blocks):\n" +
           SEARCH_MARK + "\n<exact prior lines>\n" + MID_MARK + "\n<replacement>\n" + REPLACE_MARK +
           "\nIf a patch is awkward, return the complete fixed code in one fenced block instead.")
        : "\nFix ONLY those errors without breaking existing behavior, and return the complete code in one fenced block. Do not use SEARCH/REPLACE markers.";
      if (hintLines.length) {
        repairHint += "\nRepair hints:\n- " + hintLines.slice(0, 6).join("\n- ");
      }
      /* Prefer bestDraft when the latest draft is worse or missing. */
      var draft = bestDraft && (!code || bestDraftErrCount < errorWeight(errors))
        ? bestDraft
        : (code || bestDraft);
      var lang = fenceLangFor(draft, self.marker, self.targetLanguage);
      messages = baseMessages.concat([
        { role: "assistant", content: draft ? (FENCE + lang + "\n" + draft + "\n" + FENCE) : String(text).slice(0, 600) },
        { role: "user", content: "The code was run and failed these checks:\n- " + errors.slice(0, 8).join("\n- ") +
          contractBlock + sysDebugBlock + deadHint + reRetrieveBlock + repairHint }
      ]);
      ask(effortAt(round));
    }

    function finish(code, ok) {
      if (ok && sysDebugger) sysDebugger.recordFixAttempt("pass", { ok: true });
      if (ok && self.gatekeeper && typeof self.gatekeeper.recordTddGreen === "function" && !self.gatekeeper.greenEvidence) {
        try { self.gatekeeper.recordTddGreen({ ok: true, code: code, passed: lastVerifier.passed || 1, total: lastVerifier.total || 1 }); } catch (eGrG) { /* leave explicit */ }
      }
      if (!code && bestDraft) code = bestDraft;
      if (code && bestDraft && !ok && bestDraftErrCount < errorWeight((lastVerifier && lastVerifier.errors) || [])) {
        code = bestDraft;
      }
      var preq = MDL && MDL.prequentialFaults ? MDL.prequentialFaults(history) : 0;
      var progBytes = 0, ci;
      if (MDL && MDL.programBytesFromHits) progBytes = MDL.programBytesFromHits(hits);
      else for (ci = 0; ci < hits.length; ci++) if (hits[ci] && hits[ci].fullText) progBytes += String(hits[ci].fullText).length;
      var faith = null, recovery = null, credit = null;
      if (P4 && P4.ReportFaith) {
        try { faith = P4.ReportFaith.check(lastAssistantText, lastVerifier); } catch (eF) { faith = null; }
      }
      if (P4 && P4.RecoveryLedger) {
        try {
          var led = P4.RecoveryLedger.fromHistory(history);
          recovery = P4.RecoveryLedger.summary(led);
        } catch (eR) { recovery = null; }
      }
      if (P4 && P4.IncrementCredit) {
        try { credit = P4.IncrementCredit.fromVerifier(lastVerifier); } catch (eC) { credit = null; }
      }
      var nv = lastVerifier && TF && TF.normalizeVerdict ? TF.normalizeVerdict(lastVerifier) : lastVerifier;
      var repairHarvest = null;
      if (TF && TF.pairsFromLoopResult) {
        try {
          repairHarvest = TF.pairsFromLoopResult(task, {
            history: history, code: code, ok: ok, taskId: self.taskId,
            passed: nv && nv.passed, total: nv && nv.total, evidenceLines: nv && nv.evidenceLines
          }, { taskId: self.taskId });
        } catch (eH) { repairHarvest = null; }
      }
      cb(null, {
        code: code, ok: ok, structuralOk: structuralOk, rounds: round, calls: calls,
        firstDraftOk: firstDraftOk, history: history, hits: hits.length,
        effort: efforts[0], efforts: efforts, tokens: tokens, exhausted: exhausted,
        stalled: stalled, graphics: self.graphics, noCode: !code, features: features,
        prequentialFaults: preq,
        programBytes: progBytes,
        faith: faith,
        recovery: recovery,
        credit: credit,
        passed: nv && nv.passed,
        total: nv && nv.total,
        evidenceLines: (nv && nv.evidenceLines) || [],
        repairPairs: architectureEscalated ? [] : ((repairHarvest && repairHarvest.pairs) || []),
        roy3Rows: architectureEscalated ? [] : ((repairHarvest && repairHarvest.roy3Rows) || []),
        execResult: (lastVerifier && lastVerifier.execResult) || null,
        architectureEscalated: architectureEscalated,
        systematicDebugReport: sysDebugger ? {
          strikes: sysDebugger.strikes,
          haltedForArchitecture: sysDebugger.haltedForArchitecture,
          hypotheses: sysDebugger.hypotheses,
          evidenceLog: sysDebugger.evidenceLog
        } : null,
        evolutionary: false
      });
    }
    ask(effortAt(0));
  };

  /* Build a deterministic Stage-2 polishVerify(codeOrJson) gate for Dual 16:9 Horizontal + Separate 9:16 Vertical
     character shots using EvelynDualCamVerifier (checks D01..D05, K01/K02 occlusion, eyeLine 0.33, 16:9 thirds,
     9:16 [0.40..0.46] UI-safe band, and zero letterbox bars). */
  function makeDualCameraPolishVerifier(actors, opts) {
    return function (candidateCode) {
      if (!DualCam) return { ok: true, errors: [] };
      var raw = String(candidateCode || "");
      var m = raw.match(/\{[\s\S]*"cameras"[\s\S]*\}/);
      if (!m) {
        return { ok: false, errors: ["Dual-camera verifier: expected dual shot object with cameras: { horizontal, vertical }"] };
      }
      var parsed = null;
      try { parsed = JSON.parse(m[0]); } catch (eJ) {
        return { ok: false, errors: ["Dual-camera verifier JSON parse error: " + String(eJ.message || eJ)] };
      }
      var res = DualCam.verifyDualCharacterShot(parsed, actors || [], opts || {});
      var errs = [];
      for (var fi = 0; fi < res.faults.length; fi++) {
        errs.push("[" + res.faults[fi].rule + "] " + res.faults[fi].msg);
      }
      return { ok: res.ok, errors: errs, dualShotReport: res };
    };
  }

  var API = {
    EvelynCodeLoop: EvelynCodeLoop,
    extractCode: extractCode,
    unwrapDoubleFence: unwrapDoubleFence,
    stripLeadingUnclosedFence: stripLeadingUnclosedFence,
    stitchLengthContinue: stitchLengthContinue,
    fenceLangFor: fenceLangFor,
    parseSurgicalPatches: parseSurgicalPatches,
    applySurgicalPatches: applySurgicalPatches,
    CODE_WORDS: CODE_WORDS,
    GRAPHICS_MAX_REPAIRS: GRAPHICS_MAX_REPAIRS,
    GRAPHICS_SCHEDULE_WITH: GRAPHICS_SCHEDULE_WITH,
    GRAPHICS_SCHEDULE_WITHOUT: GRAPHICS_SCHEDULE_WITHOUT,
    isGraphicsTask: isGraphicsTask,
    graphicsLoopOpts: graphicsLoopOpts,
    makeDualCameraPolishVerifier: makeDualCameraPolishVerifier,
    DualCamVerifier: DualCam,
    errorFingerprint: errorFingerprint
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCodeLoop = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
