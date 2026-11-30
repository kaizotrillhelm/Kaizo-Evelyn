/* evelyn_roy3_client.js - Roy3ChatClient: drop-in .chat(messages, effort, cb) for EvelynCodeLoop.
   Wraps a loaded Roy3Model with optional CodeSubwordTokenizer, TinySyntaxReasoner, and ManualForge.
   Modes: "raw" (thinkWithMargin only) | "full" (forge notes into the prompt + card-scoped
   buildStepMask greedy decode, and reasoner beam when available).
   Plain ES5. UMD export as EvelynRoy3Client. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var SW = null, SR = null, MF = null, Turbo = null, TG = null, IR = null, fs = null;
  try { SW = isNode ? require("./evelyn_subword.js") : root.EvelynSubword; } catch (e0) { SW = null; }
  try { SR = isNode ? require("./evelyn_syntax_reasoner.js") : root.EvelynSyntaxReasoner; } catch (e1) { SR = null; }
  try { MF = isNode ? require("./evelyn_manual_forge.js") : root.EvelynManualForge; } catch (e2) { MF = null; }
  try { Turbo = isNode ? require("./evelyn_turbo.js") : root.EvelynTurbo; } catch (eT) { Turbo = null; }
  try { TG = isNode ? require("./evelyn_token_governor.js") : root.EvelynTokenGovernor; } catch (eG) { TG = null; }
  try { IR = isNode ? require("./evelyn_ir_compiler.js") : root.EvelynIRCompiler; } catch (eIr) { IR = null; }
  try { if (isNode) fs = require("fs"); } catch (e3) { fs = null; }

  function resolveTokenizer(opts) {
    if (opts.tokenizer) return opts.tokenizer;
    var raw = opts.vocabJSON || opts.tokenizerJSON;
    if (!raw || !SW || !SW.CodeSubwordTokenizer) return null;
    if (typeof raw === "string") {
      if (!fs) throw new Error("Roy3ChatClient vocabJSON path needs Node fs");
      raw = JSON.parse(fs.readFileSync(raw, "utf8"));
    }
    return SW.CodeSubwordTokenizer.fromJSON(raw);
  }

  function loadModel(opts, tokenizer) {
    if (opts.model) {
      if (tokenizer) opts.model.setTokenizer(tokenizer);
      return opts.model;
    }
    var buf = opts.roy3Buffer || opts.arrayBuffer;
    if (!buf && opts.roy3Path) {
      if (!fs) throw new Error("Roy3ChatClient roy3Path needs Node fs");
      var u8 = fs.readFileSync(opts.roy3Path);
      buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    }
    if (!buf) throw new Error("Roy3ChatClient needs opts.model or opts.roy3Path / roy3Buffer");
    var m = new T3.Roy3Model({ tokenizer: tokenizer || null });
    m.loadFromArrayBuffer(buf, { tokenizer: tokenizer || null, streamEmb: !!opts.streamEmb });
    /* Auto-install EvelynTurbo (WASM SIMD128 + prefill LM-head skip) unless opted out. */
    if (opts.turbo !== false && Turbo && typeof Turbo.install === "function" && !m._turbo) {
      try { Turbo.install(m, opts.turboOpts || {}); } catch (eInst) { /* keep plain Roy3Model */ }
    }
    return m;
  }

  /* Valid prompt/generation split. Prefer EvelynTokenGovernor when available, sizing up to max hardware CTX. */
  function tokenBudget(model, maxTokens, turnHints) {
    if (TG && TG.planTurn) {
      var hwCap = TG.maxHardwareCtxForModel ? TG.maxHardwareCtxForModel(model) : 4096;
      var modelMax = (model && model.useRoPE === false)
        ? ((model.nominalCtx || model.CTX || 128) | 0)
        : Math.max(hwCap, (model && model.CTX) || 0, (model && model.nominalCtx) || 0);
      var plan = TG.planTurn({
        model: model,
        prompt: (turnHints && turnHints.prompt) || "",
        kind: turnHints && turnHints.kind,
        preferIR: turnHints && turnHints.preferIR,
        allowIR: turnHints && turnHints.allowIR,
        tokenizer: turnHints && turnHints.tokenizer,
        effort: turnHints && turnHints.effort,
        isRepair: turnHints && turnHints.isRepair,
        faultCount: turnHints && turnHints.faultCount
      }, { maxCtx: modelMax,
           nominalCtx: (model && model.nominalCtx) || (model && model.CTX) || 384 });
      var wantGen = maxTokens === undefined ? plan.genBudget : Math.min(maxTokens, plan.genBudget);
      return {
        CTX: plan.targetCtx,
        genTokens: Math.max(16, wantGen),
        promptTokens: plan.promptBudget,
        charBudget: plan.charBudget,
        preferIR: plan.preferIR,
        demandKind: plan.demandKind,
        plan: plan
      };
    }
    var CTX = (model && model.CTX) ? model.CTX : 256;
    var want = maxTokens === undefined ? 256 : maxTokens;
    var genTokens = Math.min(want, Math.max(16, Math.floor(CTX * 0.45)));
    var promptTokens = Math.max(32, CTX - genTokens - 4);
    var charsPerTok = 3; /* conservative for subword; raw bytes are ~1 */
    return {
      CTX: CTX,
      genTokens: genTokens,
      promptTokens: promptTokens,
      charBudget: Math.max(64, promptTokens * charsPerTok)
    };
  }

  /* Keep the task contract (head) and the latest verifier errors (tail). */
  function headTailSlice(text, budget) {
    var s = String(text || "");
    if (s.length <= budget) return s;
    var head = Math.floor(budget * 0.45);
    var tail = budget - head - 5;
    if (tail < 16) return s.slice(s.length - budget);
    return s.slice(0, head) + "\n...\n" + s.slice(s.length - tail);
  }

  function resolveForge(opts) {
    if (opts.forge && opts.forge !== true) return opts.forge;
    if (opts.forge === true && MF && MF.ManualForge) return new MF.ManualForge(opts.forgeOpts || {});
    return null;
  }

  function resolveReasoner(opts, model, tokenizer, forge) {
    if (opts.reasoner && opts.reasoner !== true) {
      if (model && !opts.reasoner.model) opts.reasoner.model = model;
      if (tokenizer && !opts.reasoner.tokenizer) opts.reasoner.tokenizer = tokenizer;
      if (forge && !opts.reasoner.forge) opts.reasoner.forge = forge;
      return opts.reasoner;
    }
    if (opts.reasoner === true && SR && SR.TinySyntaxReasoner) {
      return new SR.TinySyntaxReasoner({
        model: model,
        tokenizer: tokenizer || null,
        forge: forge || null,
        beamWidth: opts.beamWidth || 3
      });
    }
    return null;
  }

  /* Preserve the latest user request & repair errors inside tiny CTX budgets */
  function promptFromMessages(messages, maxChars) {
    var lastUser = "", firstUser = "", sys = "", i, m;
    messages = messages || [];
    for (i = 0; i < messages.length; i++) {
      m = messages[i];
      if (!m) continue;
      if (m.role === "system" && m.content) sys = String(m.content);
      if (m.role === "user") {
        if (!firstUser) firstUser = String(m.content == null ? "" : m.content);
        lastUser = String(m.content == null ? "" : m.content);
      }
    }
    var budget = maxChars || 512;
    var core = (lastUser && lastUser !== firstUser)
      ? (firstUser.slice(0, Math.floor(budget * 0.45)) + "\n" + lastUser.slice(-Math.floor(budget * 0.55)))
      : lastUser;
    if (core.length >= budget) return core.slice(core.length - budget);
    var rem = budget - core.length - 2;
    return (rem > 24 && sys) ? (sys.slice(0, rem) + "\n\n" + core) : core;
  }

  /* Ensure raw code from Roy3Model satisfies EvelynCodeLoop's fenced-block contract.
     FENCE is built from char codes so this file stays ES5-clean for Gate1 scanners. */
  var FENCE = String.fromCharCode(96, 96, 96);
  function ensureFencedIfCode(text) {
    var s = String(text || "").trim();
    if (!s || s.indexOf(FENCE) >= 0) return s;
    if (/^\s*(<!DOCTYPE\s+html|<html)\b/i.test(s)) return FENCE + "html\n" + s + "\n" + FENCE;
    if (/^\s*\{[\s\S]*\}\s*$/.test(s) && /"(objects|sections|layout|theme|kind|nodes)"/.test(s)) {
      return FENCE + "json\n" + s + "\n" + FENCE;
    }
    if (/\b(function\s+\w+\s*\(|var\s+\w+\s*=|const\s+\w+\s*=|return\s+)/.test(s)) {
      return FENCE + "js\n" + s + "\n" + FENCE;
    }
    return s;
  }

  function forgeNotes(forge, prompt, topK) {
    if (!forge || !forge.searchFull) return "";
    var hits = forge.searchFull(prompt, topK || 3) || [];
    var parts = [], i, t;
    if (forge.systemRules) {
      t = forge.systemRules(4);
      if (t) parts.push(t);
    }
    for (i = 0; i < hits.length; i++) {
      t = hits[i] && hits[i].fullText;
      if (t) parts.push(String(t).slice(0, 400));
    }
    return parts.length ? ("Notes:\n" + parts.join("\n---\n") + "\n\n") : "";
  }

  function Roy3ChatClient(opts) {
    opts = opts || {};
    this.maxTokens = opts.maxTokens !== undefined ? opts.maxTokens : 256;
    this.mode = opts.mode === "full" ? "full" : "raw";
    this.tokenizer = resolveTokenizer(opts);
    this.model = loadModel(opts, this.tokenizer);
    this.forge = resolveForge(opts);
    this.reasoner = resolveReasoner(opts, this.model, this.tokenizer, this.forge);
    this.governor = opts.governor || (TG && TG.EvelynTokenGovernor ? new TG.EvelynTokenGovernor(opts.governorOpts || {}) : null);
    this.allowIR = opts.allowIR !== false;
    this.seed = opts.seed != null ? (opts.seed | 0) : null;
    this.lastResult = null;
    this.lastUsage = null;
    this.lastPlan = null;
  }

  /* Tiny LCG so seed changes sampling across trials when the model exposes score sampling. */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  Roy3ChatClient.prototype._plan = function (prompt, extra) {
    var hints = {
      prompt: prompt,
      tokenizer: this.tokenizer,
      model: this.model,
      allowIR: this.allowIR && this.mode === "full",
      preferIR: extra && extra.preferIR,
      kind: extra && extra.kind,
      effort: extra && extra.effort,
      isRepair: extra && extra.isRepair,
      faultCount: extra && extra.faultCount
    };
    var bud = tokenBudget(this.model, this.maxTokens, hints);
    this.lastPlan = bud.plan || bud;
    /* Elastic CTX resize when governor asks for a different window (RoPE-native by default!). */
    if (this.model && typeof this.model.resizeContext === "function" && bud.CTX && bud.CTX !== this.model.CTX) {
      try {
        if (this.model.useRoPE || bud.CTX <= (this.model.nominalCtx || this.model.CTX)) {
          this.model.resizeContext(bud.CTX, { ropeNative: true });
        }
      } catch (eResize) { /* keep current CTX */ }
    }
    return bud;
  };

  Roy3ChatClient.prototype._buildPrompt = function (prompt) {
    var p = String(prompt == null ? "" : prompt);
    if (this.mode === "full") p = forgeNotes(this.forge, p) + p;
    var bud = this._plan(p);
    if (p.length > bud.charBudget) p = headTailSlice(p, bud.charBudget);
    return p;
  };

  Roy3ChatClient.prototype._genCap = function () {
    if (this.lastPlan && this.lastPlan.genBudget) return this.lastPlan.genBudget;
    return tokenBudget(this.model, this.maxTokens).genTokens;
  };

  Roy3ChatClient.prototype._forgeUseful = function () {
    var f = this.forge;
    if (!f) return false;
    if (typeof f.size === "function" && f.size() > 0) return true;
    if (typeof f.count === "function" && f.count() > 0) return true;
    if (f.notes && f.notes.length) return true;
    if (f.entries && f.entries.length) return true;
    if (f.cards && f.cards.length) return true;
    if (f.symbols) {
      for (var k in f.symbols) if (Object.prototype.hasOwnProperty.call(f.symbols, k)) return true;
    }
    return false;
  };

  /* Cards the forge returns for this prompt (for card-scoped step masks). */
  Roy3ChatClient.prototype._cardsForPrompt = function (prompt, topK) {
    if (!this.forge) return [];
    var hits = null, i, cards = [], c;
    try {
      if (typeof this.forge.searchFull === "function") hits = this.forge.searchFull(prompt, topK || 4);
      else if (typeof this.forge.searchScored === "function") {
        var sc = this.forge.searchScored(prompt, topK || 4);
        hits = sc && sc.hits;
      }
    } catch (eSearch) { hits = null; }
    if (!hits || !hits.length) return [];
    for (i = 0; i < hits.length; i++) {
      c = hits[i];
      if (!c) continue;
      if (c.symbols || (this.forge.cards && this.forge.cards[c.id])) {
        cards.push(this.forge.cards && this.forge.cards[c.id] ? this.forge.cards[c.id] : c);
      } else {
        cards.push({ fullText: c.fullText || "", symbols: c.symbols || [], topic: c.topic || "" });
      }
    }
    return cards;
  };

  /* Greedy decode with buildStepMask on every token (card-scoped when cards are set). */
  Roy3ChatClient.prototype._maskedThink = function (prompt, maxTokens, cards) {
    var m = this.model, vocab = m.VOCAB, encode, decode, pToks, p = 0, i, outToks = [];
    var reasoner = this.reasoner;
    if (reasoner) {
      if (typeof reasoner.setActiveCards === "function") reasoner.setActiveCards(cards || null);
      else if (cards && cards.length && SR && SR.scopeProfileToCards) {
        reasoner.activeProfile = SR.scopeProfileToCards(reasoner.profile || SR.induceSyntaxProfile(this.forge), this.forge, cards);
      }
    }
    encode = this.tokenizer && this.tokenizer.encode
      ? function (s) { return this.tokenizer.encode(s); }.bind(this)
      : function (s) { return T3.encodeTokens(s, vocab); };
    decode = this.tokenizer && this.tokenizer.decode
      ? function (toks) { return this.tokenizer.decode(toks); }.bind(this)
      : function (toks) { return T3.decodeTokens(toks, vocab); };

    m.reset();
    pToks = encode(prompt);
    for (i = 0; i < pToks.length && p < m.CTX - 2; i++, p++) m.step(pToks[i], p, false);
    m.step(1, p++, true);

    var limit = Math.min(m.CTX, p + (maxTokens === undefined ? 32 : maxTokens));
    var minMargin = 1e9, sumMargin = 0, steps = 0, maskedSteps = 0;
    for (; p < limit; p++) {
      var raw = new Float32Array(m.score);
      var sc = m.score;
      if (reasoner && typeof reasoner.maskScores === "function") {
        reasoner.maskScores(sc, vocab, decode(outToks));
        maskedSteps++;
      } else if (SR && SR.buildStepMask) {
        var prof = reasoner && (reasoner.activeProfile || reasoner.profile);
        SR.buildStepMask(sc, vocab, decode(outToks), prof, this.forge, this.tokenizer, null, cards);
        maskedSteps++;
      }
      var best = -1, second = -1;
      for (i = 0; i < vocab; i++) {
        if (sc[i] <= -1e8) continue;
        if (best < 0 || sc[i] > sc[best]) { second = best; best = i; }
        else if (second < 0 || sc[i] > sc[second]) { second = i; }
      }
      /* If the mask wiped every token, fall back to the unmasked argmax once. */
      if (best < 0) {
        best = 0; second = 1;
        if (raw[1] > raw[0]) { best = 1; second = 0; }
        for (i = 2; i < vocab; i++) {
          if (raw[i] > raw[best]) { second = best; best = i; }
          else if (raw[i] > raw[second]) { second = i; }
        }
        sc = raw;
      }
      if (second < 0) second = best;
      var margin = sc[best] - sc[second];
      if (margin < minMargin) minMargin = margin;
      sumMargin += margin; steps++;
      if (best <= 1) break;
      outToks.push(best);
      m.step(best, p, true);
    }
    return {
      text: decode(outToks),
      minMargin: steps ? minMargin : 0,
      avgMargin: steps ? sumMargin / steps : 0,
      steps: steps,
      maskedSteps: maskedSteps,
      mode: "masked"
    };
  };

  /* Sync completion for tests and callers that do not need the chat contract. */
  Roy3ChatClient.prototype.complete = function (prompt) {
    if (!this.model || !this.model.loaded) throw new Error("Roy3ChatClient model not loaded");
    var p = this._buildPrompt(prompt);
    var text = "", usedBeam = false, usedMasked = false;
    var forgeUseful = this._forgeUseful();
    var cards = forgeUseful ? this._cardsForPrompt(prompt, 4) : [];

    /* Beam only when forge has notes; empty ManualForge + alone mode should stay greedy. */
    if (this.mode === "full" && forgeUseful && this.reasoner && typeof this.reasoner.beamGenerate === "function") {
      try {
        this.reasoner.model = this.model;
        if (this.tokenizer) this.reasoner.tokenizer = this.tokenizer;
        if (typeof this.reasoner.setActiveCards === "function") this.reasoner.setActiveCards(cards);
        var genForBeam = this._genCap();
        if (this.reasoner.pda && typeof this.reasoner.pda.budget === "number") {
          this.reasoner.pda.budget = genForBeam;
        }
        var beam = this.reasoner.beamGenerate(p, genForBeam);
        if (beam && beam.best && beam.best.text != null) {
          text = String(beam.best.text);
          usedBeam = true;
          this.lastResult = { text: text, beam: beam, mode: "beam", cards: cards.length };
        }
      } catch (eBeam) {
        usedBeam = false;
      }
    }

    /* Card-scoped step mask on the greedy path when a forge/reasoner is attached. */
    if (!usedBeam && this.mode === "full" && forgeUseful && (this.reasoner || (SR && SR.buildStepMask))) {
      try {
        if (this.seed != null && this.model) {
          this.model._rng = mulberry32(this.seed);
          this.model.seed = this.seed;
        }
        var masked = this._maskedThink(p, this._genCap(), cards);
        text = antiRepeat(masked.text || "");
        usedMasked = true;
        this.lastResult = { text: text, margin: masked, mode: "masked", cards: cards.length, plan: this.lastPlan };
      } catch (eMask) {
        usedMasked = false;
      }
    }

    if (!usedBeam && !usedMasked) {
      this.model.reset();
      var genCap = this._genCap();
      if (this.seed != null && this.model) {
        this.model._rng = mulberry32(this.seed);
        this.model.seed = this.seed;
      }
      var r = this.model.thinkWithMargin(p, genCap);
      text = r.text || "";
      /* Light anti-repetition: drop a trailing cycle if the model stuck. */
      text = antiRepeat(text);
      this.lastResult = { text: text, margin: r, mode: "think", plan: this.lastPlan };
    }

    /* Prefer compact IR when governor says so and the reply looks like JSON IR. */
    if (this.allowIR && IR && IR.detectAndCompile && this.lastPlan && this.lastPlan.preferIR) {
      var irHit = IR.detectAndCompile(text);
      if (irHit && irHit.ok && irHit.code) {
        text = ensureFencedIfCode(irHit.code);
        this.lastResult = this.lastResult || {};
        this.lastResult.ir = irHit;
        this.lastResult.mode = (this.lastResult.mode || "think") + "+ir";
      } else {
        text = ensureFencedIfCode(text);
      }
    } else {
      text = ensureFencedIfCode(text);
    }
    var promptToks = 0, completionToks = 0;
    try {
      if (this.tokenizer && typeof this.tokenizer.encode === "function") {
        promptToks = (this.tokenizer.encode(p) || []).length;
        completionToks = (this.tokenizer.encode(text) || []).length;
      } else {
        promptToks = Math.max(1, Math.ceil(p.length / 3.2));
        completionToks = Math.max(1, Math.ceil(text.length / 3.2));
      }
    } catch (eTok) {
      promptToks = Math.max(1, Math.ceil(p.length / 3.2));
      completionToks = Math.max(1, Math.ceil(text.length / 3.2));
    }
    this.lastUsage = {
      completion_tokens: completionToks,
      prompt_tokens: promptToks,
      prompt_chars: p.length,
      plan: this.lastPlan || null
    };
    return text;
  };

  function antiRepeat(text) {
    var s = String(text || "");
    if (s.length < 48) return s;
    var p, i, maxP = Math.min(80, Math.floor(s.length / 3));
    for (p = 16; p <= maxP; p++) {
      var unit = s.slice(s.length - p);
      var reps = 0, pos = s.length;
      while (pos >= p && s.slice(pos - p, pos) === unit) { reps++; pos -= p; }
      if (reps >= 3) return s.slice(0, pos + p);
    }
    return s;
  }

  /* Contract used by EvelynCodeLoop / EvelynInklingAgent: cb(err, text). effort is accepted and ignored. */
  Roy3ChatClient.prototype.chat = function (messages, effort, cb) {
    if (typeof effort === "function") { cb = effort; effort = undefined; }
    if (typeof cb !== "function") throw new Error("Roy3ChatClient.chat needs a callback");
    var self = this;
    /* Provisional full prompt FIRST so the governor sees real task text (not empty → probe/112). */
    var provisional = promptFromMessages(messages, 1e9);
    var isRepair = /error|fail|verifier|fix|DEAD END/i.test(provisional);
    var bud = tokenBudget(self.model, self.maxTokens, {
      prompt: provisional,
      tokenizer: self.tokenizer,
      allowIR: self.allowIR,
      preferIR: self.allowIR,
      effort: effort,
      isRepair: isRepair,
      kind: null
    });
    /* Floor charBudget by model CTX so coding tasks never collapse to probe-sized 112 chars. */
    var ctxChars = Math.max(512, ((self.model && (self.model.CTX || self.model.nominalCtx)) || 384) * 3);
    var charBudget = Math.max(bud.charBudget || 0, Math.min(ctxChars, 12000));
    var prompt = promptFromMessages(messages, charBudget);
    if (effort != null && typeof effort === "object" && effort.seed != null) {
      self.seed = effort.seed | 0;
    }
    try {
      var text = self.complete(prompt);
      /* Defer so callers that expect async HTTP clients keep the same turn shape. */
      setTimeout(function () { cb(null, text); }, 0);
    } catch (err) {
      setTimeout(function () { cb(err); }, 0);
    }
  };

  var API = {
    Roy3ChatClient: Roy3ChatClient,
    promptFromMessages: promptFromMessages,
    ensureFencedIfCode: ensureFencedIfCode,
    tokenBudget: tokenBudget,
    headTailSlice: headTailSlice,
    antiRepeat: antiRepeat
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynRoy3Client = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
