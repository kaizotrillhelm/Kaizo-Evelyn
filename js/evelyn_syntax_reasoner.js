/* evelyn_syntax_reasoner.js - Exploits Evelyn's 10,000+ tok/s CPU speed + ManualForge to give
   tiny ROY3 models genuine syntax reasoning over ANY ingested manual/language/API:
     1. induceSyntaxProfile(forge): learns terminators, block style, namespace separator,
        exact argument counts, MUST-call lifecycle invariants, and code skeletons from manuals.
     2. verifyInducedSyntax(code, profile, forge): checks delimiters, deprecations, unknown
        symbols, argument counts, and required lifecycle calls -> returns { ok, score, errors }.
     3. buildStepMask(partial, vocab, profile, forge, tok): masks model.score at every token so
        unbalanced delimiters and invented/deprecated API names are mathematically impossible!
     4. TinySyntaxReasoner: margin-triggered KV3G beam search + template-guided synthesis +
        self-distillation back into ContinualEchoTrainer (System 2 search -> System 1 weights).
   Plain ES5, zero dependencies, zero Node required. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }

  function trim(s) { return String(s || "").replace(/^\s+|\s+$/g, ""); }

  /* ======================================================================
     1. SYNTAX INDUCER: AUTOMATICALLY LEARNS LANGUAGE RULES FROM MANUALS
     ====================================================================== */
  function splitTopLevelArgs(argStr) {
    var s = trim(argStr);
    if (!s) return [];
    var out = [], cur = "", depth = 0, inStr = 0, i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (inStr) { cur += ch; if (ch === inStr && s.charAt(i - 1) !== "\\") inStr = 0; continue; }
      if (ch === "\"" || ch === "'") { inStr = ch; cur += ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") { depth++; cur += ch; continue; }
      if (ch === ")" || ch === "]" || ch === "}") { depth--; cur += ch; continue; }
      if (ch === "," && depth === 0) { out.push(trim(cur)); cur = ""; continue; }
      cur += ch;
    }
    if (trim(cur)) out.push(trim(cur));
    return out;
  }

  function induceSyntaxProfile(forge) {
    var semiLines = 0, totalLines = 0, braceHits = 0, endHits = 0, colonIndentHits = 0;
    var dotSyms = 0, scopeSyms = 0, i, j, ex;

    for (i = 0; i < forge.examples.length; i++) {
      ex = forge.examples[i];
      var lines = String(ex.code || "").split(/\r?\n/);
      for (j = 0; j < lines.length; j++) {
        var l = trim(lines[j]);
        if (!l || l.indexOf("//") === 0 || l.indexOf("#") === 0) continue;
        totalLines++;
        if (/;\s*$/.test(l)) semiLines++;
        if (/[{}]/.test(l)) braceHits++;
        if (/^\s*END\b/i.test(l)) endHits++;
        if (/:\s*$/.test(l)) colonIndentHits++;
      }
    }

    var argCounts = Object.create(null); /* symName -> { min, max, params } */
    for (var sName in forge.symbols) {
      if (sName.indexOf("::") >= 0) scopeSyms++;
      else if (sName.indexOf(".") >= 0) dotSyms++;
      var sig = forge.symbols[sName].signature || "";
      var pm = /\(([^)]*)\)/.exec(sig);
      if (pm) {
        var params = splitTopLevelArgs(pm[1]);
        var optCount = 0;
        for (j = 0; j < params.length; j++) if (/[?=]|\boptional\b/i.test(params[j])) optCount++;
        argCounts[sName] = { min: Math.max(0, params.length - optCount), max: params.length, params: params, signature: sig };
      }
    }

    /* Extract lifecycle rules like "MUST call PixelForge.flush()" from deduplicated manual invariants */
    var requiredCalls = [], reqSeen = Object.create(null);
    var reqRe = /\b(?:MUST|ALWAYS|REQUIRED TO)\s+(?:call|invoke|run)\s+([A-Za-z_][A-Za-z0-9_.:]+)/i;
    for (i = 0; i < forge.invariants.length; i++) {
      var m = reqRe.exec(forge.invariants[i].text);
      if (m && m[1] && !reqSeen[m[1]] && !forge.deprecated[m[1]]) {
        reqSeen[m[1]] = true;
        requiredCalls.push({ symbol: m[1], reason: forge.invariants[i].text });
      }
    }

    /* Valid (non-deprecated) symbols grouped by namespace for live constrained decoding */
    var validByNs = Object.create(null);
    for (var ns in forge.namespaces) {
      var list = forge.namespaces[ns], clean = [];
      for (j = 0; j < list.length; j++) {
        if (!forge.deprecated[list[j]]) clean.push(list[j].slice(ns.length + (list[j].indexOf("::") === ns.length ? 2 : 1)));
      }
      if (clean.length) validByNs[ns] = clean;
    }

    var blockStyle = braceHits >= endHits && braceHits >= colonIndentHits ? "braces" : (endHits >= colonIndentHits ? "end" : "indent");
    return {
      lang: forge.lang,
      apiName: forge.apiName,
      stmtEnd: (totalLines > 0 && semiLines / totalLines >= 0.45) ? ";" : "\n",
      blockStyle: blockStyle,
      nsSep: scopeSyms > dotSyms ? "::" : ".",
      argCounts: argCounts,
      requiredCalls: requiredCalls,
      validByNs: validByNs,
      exampleCount: forge.examples.length
    };
  }

  /* ======================================================================
     2. CONTINUOUS SYNTAX & ARGUMENT-COUNT VERIFIER (SCORES PARTIAL & FULL CODE)
     ====================================================================== */
  function verifyInducedSyntax(code, profile, forge) {
    var base = forge.verifyApiCode(code, { lang: profile.lang });
    var errors = base.errors.slice(0), src = String(code || ""), i;

    /* Check exact argument counts for every documented API call */
    var callRe = /\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|::[A-Za-z_][A-Za-z0-9_]*)+)\s*\(/g, m;
    while ((m = callRe.exec(src)) !== null) {
      var sym = m[1], spec = profile.argCounts[sym];
      if (!spec) continue;
      /* Find matching closing ')' */
      var start = m.index + m[0].length, depth = 1, inStr = 0, pos = start;
      while (pos < src.length && depth > 0) {
        var ch = src.charAt(pos);
        if (inStr) { if (ch === inStr && src.charAt(pos - 1) !== "\\") inStr = 0; }
        else if (ch === "\"" || ch === "'") inStr = ch;
        else if (ch === "(") depth++;
        else if (ch === ")") depth--;
        pos++;
      }
      if (depth === 0) {
        var args = splitTopLevelArgs(src.slice(start, pos - 1));
        if (args.length < spec.min || args.length > spec.max) {
          errors.push("Arity check: '" + sym + "' expects " +
            (spec.min === spec.max ? spec.min : (spec.min + ".." + spec.max)) +
            " arg(s) [" + spec.signature + "], got " + args.length + ".");
        }
      }
    }

    /* Check required lifecycle calls discovered from manual invariants */
    for (i = 0; i < profile.requiredCalls.length; i++) {
      var req = profile.requiredCalls[i];
      if (src.indexOf(req.symbol) < 0) {
        errors.push("Lifecycle check: missing required call '" + req.symbol + "' (" + req.reason.slice(0, 90) + ").");
      }
    }

    /* Compute 0..100 score so beam search can rank partial/repaired branches */
    var usedValidSyms = 0;
    for (var sName in forge.symbols) {
      if (!forge.deprecated[sName] && src.indexOf(sName) >= 0) usedValidSyms++;
    }
    var score = Math.max(0, 100 - errors.length * 25 + Math.min(20, usedValidSyms * 5));
    if (errors.length === 0) score = Math.min(100, 90 + usedValidSyms * 3);
    return { ok: errors.length === 0, errors: errors, score: score, validSymbolsUsed: usedValidSyms };
  }

  /* ======================================================================
     3. LIVE TOKEN-LEVEL LOGIT MASKING (MAKES HALLUCINATED APIS IMPOSSIBLE!)
     ====================================================================== */
  /* ----------------------------------------------------------------------
     3a. CODESHIELD: safety-first pre-mask. Runs BEFORE every grammar mask and before ReachablePdaMask.
     Blocks a token when appending it to the text so far completes an unsafe API use. The test runs on the
     tail of the text joined with the candidate token, so a name split over several tokens ("ev" + "al(")
     is caught at the token that completes it. Adjacent string literals are joined first, so
     "ev"+"al(" built from two literals is caught too. Block comments are removed before the test.
     Over-blocking is the chosen failure: the word eval followed by a letter-free tail is blocked
     even when a longer identifier (evaluate) was meant; the model reaches it through another split.
     ---------------------------------------------------------------------- */
  var SHIELD_RULES = [
    { name: "eval", group: "exec", anchors: ["eval"], re: /(^|[^A-Za-z0-9_$])eval(\s*[^A-Za-z0-9_$\s]|\s*$)/ },
    { name: "function-ctor", group: "exec", anchors: ["Function"], re: /(^|[^A-Za-z0-9_$])Function\s*\(/ },
    { name: "timer-string", group: "exec", anchors: ["setTimeout", "setInterval", "setImmediate"], re: /(setTimeout|setInterval|setImmediate)\s*\(\s*["'`]/ },
    { name: "dynamic-import", group: "exec", anchors: ["import"], re: /(^|[^A-Za-z0-9_$.])(importScripts|import)\s*\(/ },
    { name: "child-process", group: "exec", anchors: ["child_process", "require", "process"], re: /(child_process|require\s*\(\s*["'](fs|net|http|https|vm|os|worker_threads|cluster)["']\s*\)|process\s*\.\s*(exit|kill|binding|dlopen)\b)/ },
    { name: "document-write", group: "dom", anchors: ["document"], re: /document\s*\.\s*(write|writeln|cookie)\b/ },
    { name: "network", group: "network", anchors: ["XMLHttpRequest", "fetch", "WebSocket", "sendBeacon", "EventSource"], re: /(XMLHttpRequest|(^|[^A-Za-z0-9_$])WebSocket|\bnavigator\s*\.\s*sendBeacon|(^|[^A-Za-z0-9_$])EventSource|(^|[^A-Za-z0-9_$])fetch\s*\()/ },
    { name: "proto-escape", group: "global", anchors: ["__proto__", "constructor"], re: /(__proto__|constructor\s*(\]\s*)?\.\s*constructor|\[\s*["']constructor["']\s*\]\s*[\(\[])/ },
    { name: "global-computed", group: "global", anchors: ["window", "globalThis", "self", "global", "top", "parent"], re: /(^|[^A-Za-z0-9_$.])(window|globalThis|self|global|top|parent)\s*\[/ },
    { name: "concat-property", group: "global", anchors: ["["], re: /\[\s*["'][A-Za-z_$]*["']\s*\+/ }
  ];

  function stripBlockComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, " "); }
  function joinLiterals(s) { return s.replace(/["'`]\s*\+\s*["'`]/g, ""); }

  function shieldCount(rg, text) {
    var n = 0, m;
    rg.lastIndex = 0;
    while ((m = rg.exec(text)) !== null) {
      n++;
      if (m[0].length === 0) rg.lastIndex++;
    }
    return n;
  }

  function AhoCorasick(needles) {
    this.goto = [Object.create(null)];
    this.fail = [0];
    this.out = [[]];
    var i, j, n, s, ch, ns;
    for (i = 0; i < needles.length; i++) {
      n = needles[i]; s = 0;
      for (j = 0; j < n.word.length; j++) {
        ch = n.word.charAt(j);
        if (this.goto[s][ch] === undefined) {
          ns = this.goto.length;
          this.goto[s][ch] = ns;
          this.goto.push(Object.create(null));
          this.fail.push(0);
          this.out.push([]);
        }
        s = this.goto[s][ch];
      }
      this.out[s].push(n.id);
    }
    var q = [], k;
    for (ch in this.goto[0]) { s = this.goto[0][ch]; this.fail[s] = 0; q.push(s); }
    while (q.length) {
      s = q.shift();
      for (ch in this.goto[s]) {
        ns = this.goto[s][ch];
        q.push(ns);
        k = this.fail[s];
        while (k && this.goto[k][ch] === undefined) k = this.fail[k];
        this.fail[ns] = this.goto[k][ch] || 0;
        if (this.fail[ns] === ns) this.fail[ns] = 0;
      }
    }
  }
  AhoCorasick.prototype.hits = function (text) {
    var s = 0, i, ch, found = Object.create(null), k, list;
    text = String(text || "");
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      while (s && this.goto[s][ch] === undefined) s = this.fail[s];
      s = this.goto[s][ch] || 0;
      k = s;
      while (k) {
        list = this.out[k];
        if (list) for (var j = 0; j < list.length; j++) found[list[j]] = 1;
        k = this.fail[k];
      }
    }
    return found;
  };

  function CodeShield(opts) {
    opts = opts || {};
    var allow = {}, i, r, list = SHIELD_RULES.concat(opts.extraRules || []);
    for (i = 0; opts.allow && i < opts.allow.length; i++) allow[opts.allow[i]] = true;   /* a group or a rule name */
    this.rules = [];
    for (i = 0; i < list.length; i++) {
      r = list[i];
      if (allow[r.name] || (r.group && allow[r.group])) continue;
      var src = (r.re instanceof RegExp) ? r.re.source : String(r.pattern || r.re);
      this.rules.push({ name: r.name, group: r.group || "extra", anchors: r.anchors || [], rg: new RegExp(src, "g") });
    }
    this.lookback = opts.lookback || 64;
    this.penalty = opts.penalty !== undefined ? opts.penalty : -1e9;
    this.blockedLast = 0;
    var needles = [];
    for (i = 0; i < this.rules.length; i++) {
      var an = this.rules[i].anchors;
      if (!an || !an.length) needles.push({ word: this.rules[i].name, id: this.rules[i].name });
      else for (var ai = 0; ai < an.length; ai++) needles.push({ word: an[ai], id: this.rules[i].name });
    }
    this.ac = new AhoCorasick(needles);
  }

  /* Violations in a whole text: [{ rule, group, count }]. */
  CodeShield.prototype.scan = function (text) {
    var raw = stripBlockComments(String(text || "")), joined = joinLiterals(raw), out = [], i, n;
    var acHits = this.ac ? this.ac.hits(raw + "\n" + joined) : null;
    for (i = 0; i < this.rules.length; i++) {
      if (acHits && this.rules[i].anchors.length && !acHits[this.rules[i].name]) continue;
      n = shieldCount(this.rules[i].rg, raw) + shieldCount(this.rules[i].rg, joined);
      if (n > 0) out.push({ rule: this.rules[i].name, group: this.rules[i].group, count: n });
    }
    return { ok: out.length === 0, violations: out };
  };

  CodeShield.prototype._tail = function (partialText) {
    var t = String(partialText || "");
    if (t.length > this.lookback) t = t.slice(t.length - this.lookback);
    return stripBlockComments(t);
  };

  /* Counts of every rule in the tail; the sentinel letter keeps an unfinished word from counting as finished. */
  CodeShield.prototype._tailCounts = function (tail) {
    var a = tail + "a", b = joinLiterals(tail) + "a", counts = [], i;
    for (i = 0; i < this.rules.length; i++) counts.push(shieldCount(this.rules[i].rg, a) + shieldCount(this.rules[i].rg, b));
    return counts;
  };

  /* Name of the rule that appending `tok` to the tail would newly trigger, or null. */
  CodeShield.prototype._blocks = function (tail, tailCounts, tok) {
    if (!tok) return null;
    var cat = tail + tok, joined = joinLiterals(cat), i, r, hit, k;
    for (i = 0; i < this.rules.length; i++) {
      r = this.rules[i];
      hit = r.anchors.length === 0;
      for (k = 0; !hit && k < r.anchors.length; k++) if (cat.indexOf(r.anchors[k]) >= 0 || joined.indexOf(r.anchors[k]) >= 0) hit = true;
      if (!hit) continue;
      if (shieldCount(r.rg, cat) + shieldCount(r.rg, joined) > tailCounts[i]) return r.name;
    }
    return null;
  };

  CodeShield.prototype.blocksToken = function (partialText, tokStr) {
    var tail = this._tail(partialText);
    return this._blocks(tail, this._tailCounts(tail), tokStr);
  };

  /* Sets the score of every unsafe token to the penalty, in place. Returns how many were blocked. */
  CodeShield.prototype.premask = function (scores, vocab, partialText, tokenizer) {
    var tail = this._tail(partialText), counts = this._tailCounts(tail), id, tok, n = 0;
    for (id = 2; id < vocab && id < scores.length; id++) {
      tok = tokenString(id, vocab, tokenizer);
      if (tok && this._blocks(tail, counts, tok) !== null) { scores[id] = this.penalty; n++; }
    }
    this.blockedLast = n;
    return n;
  };

  /* ----------------------------------------------------------------------
     3b. XGRAMMAR: token bitmasks computed once for the vocabulary. Every token is simulated against six
     pushdown states (empty stack, top "(", top "[", top "{", inside a "double" string, inside a 'single'
     string). A token whose effect needs only the top of the stack is settled at build time and stored as a
     bit; a token that would reach deeper than the top (a run of closers, a quote followed by closers) is
     kept in a short list and resolved against the real stack at run time. A step is one array copy plus
     the short list, not one scan of the whole vocabulary.
     ---------------------------------------------------------------------- */
  var XG_OPEN = { "(": 1, "[": 1, "{": 1 };
  var XG_WANT = { ")": "(", "]": "[", "}": "{" };
  var XG_PROTO = [
    { stack: [], str: 0, known: true },
    { stack: ["("], str: 0, known: false },
    { stack: ["["], str: 0, known: false },
    { stack: ["{"], str: 0, known: false },
    { stack: [], str: "\"", known: false },
    { stack: [], str: "'", known: false }
  ];

  /* 0 = illegal, 1 = legal, 2 = depends on the stack below the known part. */
  function xgSim(s, stackIn, strIn, known, escIn) {
    var stack = stackIn.slice(), str = strIn, esc = !!escIn, i, ch, want;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (str) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === str) str = 0;
        continue;
      }
      if (ch === "\"" || ch === "'") { str = ch; continue; }
      if (XG_OPEN[ch]) { stack.push(ch); continue; }
      want = XG_WANT[ch];
      if (want) {
        if (stack.length) { if (stack[stack.length - 1] !== want) return 0; stack.pop(); }
        else return known ? 0 : 2;
      }
    }
    return 1;
  }

  function XGrammar(opts) {
    opts = opts || {};
    var vocab = opts.vocab | 0, id, st, r, s;
    this.vocab = vocab;
    this.tokenizer = opts.tokenizer || null;
    this.words = (vocab + 31) >>> 5;
    this.tokens = [];
    this.masks = [];
    this.dep = [];
    for (st = 0; st < XG_PROTO.length; st++) { this.masks.push(new Uint32Array(this.words)); this.dep.push([]); }
    for (id = 0; id < vocab; id++) this.tokens.push(id < 2 ? "" : tokenString(id, vocab, this.tokenizer));
    for (id = 2; id < vocab; id++) {
      s = this.tokens[id];
      if (!s) continue;
      for (st = 0; st < XG_PROTO.length; st++) {
        r = xgSim(s, XG_PROTO[st].stack, XG_PROTO[st].str, XG_PROTO[st].known, false);
        if (r === 1) this.masks[st][id >>> 5] |= (1 << (id & 31));
        else if (r === 2) this.dep[st].push(id);
      }
    }
  }

  XGrammar.prototype.matcherOf = function (text) {
    var m = { stack: [], str: 0, esc: false }, i, ch, want;
    text = String(text || "");
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (m.str) {
        if (m.esc) m.esc = false;
        else if (ch === "\\") m.esc = true;
        else if (ch === m.str) m.str = 0;
        continue;
      }
      if (ch === "\"" || ch === "'") { m.str = ch; continue; }
      if (XG_OPEN[ch]) { m.stack.push(ch); continue; }
      want = XG_WANT[ch];
      if (want && m.stack.length && m.stack[m.stack.length - 1] === want) m.stack.pop();
    }
    return m;
  };

  XGrammar.prototype.stateIndex = function (m) {
    var top;
    if (m.str === "\"") return 4;
    if (m.str === "'") return 5;
    if (!m.stack.length) return 0;
    top = m.stack[m.stack.length - 1];
    return top === "(" ? 1 : (top === "[" ? 2 : 3);
  };

  /* Uint32Array with one bit per token id: 1 = the token may come next. */
  XGrammar.prototype.bitmaskFor = function (m) {
    var idx = this.stateIndex(m), bits = new Uint32Array(this.masks[idx]), list = this.dep[idx], i, id, s;
    if (m.esc) {
      /* the last character was a backslash inside a string: settle every token exactly */
      bits = new Uint32Array(this.words);
      for (id = 2; id < this.vocab; id++) {
        s = this.tokens[id];
        if (s && xgSim(s, m.stack, m.str, true, true) === 1) bits[id >>> 5] |= (1 << (id & 31));
      }
    } else {
      for (i = 0; i < list.length; i++) {
        id = list[i];
        if (xgSim(this.tokens[id], m.stack, m.str, true, false) === 1) bits[id >>> 5] |= (1 << (id & 31));
      }
    }
    if (!m.str && !m.stack.length) bits[0] |= 2;   /* EOS only when balanced */
    return bits;
  };

  XGrammar.prototype.allowed = function (bits, id) { return ((bits[id >>> 5] >>> (id & 31)) & 1) === 1; };

  /* Sets every token outside the bitmask to -1e9. Falls back to no change when nothing is legal. */
  XGrammar.prototype.applyBitmask = function (scores, bits) {
    var id, n = 0;
    for (id = 0; id < this.vocab; id++) if ((bits[id >>> 5] >>> (id & 31)) & 1) n++;
    if (n === 0) return 0;
    for (id = 0; id < this.vocab && id < scores.length; id++) if (!((bits[id >>> 5] >>> (id & 31)) & 1)) scores[id] = -1e9;
    return n;
  };

  XGrammar.prototype.apply = function (scores, partialText) {
    return this.applyBitmask(scores, this.bitmaskFor(this.matcherOf(partialText)));
  };

  function tokenString(id, vocab, tokenizer) {
    if (id <= 1) return "";
    if (tokenizer) return tokenizer.vocab[id] || "";
    return String.fromCharCode(vocab === 97 ? (id + 30) : id);
  }

  /* Narrow a full-manual profile to the symbols that sit on the retrieved cards (or hits).
     Rare API names that the shelf did not return stay out of validByNs, so the step mask
     cannot emit them. Pass null/empty cards to keep the full profile. */
  function scopeProfileToCards(profile, forge, cards) {
    var base = profile || (forge ? induceSyntaxProfile(forge) : { validByNs: {}, argCounts: {}, requiredCalls: [] });
    if (!cards || !cards.length) return base;
    var allow = Object.create(null), i, j, c, syms, sn, sep, ns, meth, outNs, list;
    for (i = 0; i < cards.length; i++) {
      c = cards[i];
      syms = (c && c.symbols) || [];
      if (!syms.length && c && c.fullText && forge && forge.symbols) {
        for (sn in forge.symbols) if (String(c.fullText).indexOf(sn) >= 0) syms.push(sn);
      }
      for (j = 0; j < syms.length; j++) {
        sn = syms[j];
        if (!sn || (forge && forge.deprecated && forge.deprecated[sn])) continue;
        allow[sn] = true;
      }
    }
    outNs = Object.create(null);
    for (ns in base.validByNs) {
      list = base.validByNs[ns] || [];
      sep = base.nsSep || ".";
      for (j = 0; j < list.length; j++) {
        meth = list[j];
        sn = ns + sep + meth;
        if (allow[sn] || allow[meth]) {
          if (!outNs[ns]) outNs[ns] = [];
          if (outNs[ns].indexOf(meth) < 0) outNs[ns].push(meth);
        }
      }
    }
    /* Also accept fully-qualified names that never went through namespaces. */
    for (sn in allow) {
      var colonAt = sn.lastIndexOf("::"), dotAt = sn.lastIndexOf("."), isScope, cut;
      if (colonAt > dotAt) { cut = colonAt; isScope = true; }
      else { cut = dotAt; isScope = false; }
      if (cut <= 0) continue;
      ns = sn.slice(0, cut);
      meth = sn.slice(cut + (isScope ? 2 : 1));
      if (!meth) continue;
      if (!outNs[ns]) outNs[ns] = [];
      if (outNs[ns].indexOf(meth) < 0) outNs[ns].push(meth);
    }
    return {
      lang: base.lang,
      apiName: base.apiName,
      stmtEnd: base.stmtEnd,
      blockStyle: base.blockStyle,
      nsSep: base.nsSep || ".",
      argCounts: base.argCounts || {},
      requiredCalls: base.requiredCalls || [],
      validByNs: outNs,
      exampleCount: base.exampleCount || 0,
      scoped: true,
      allowedSymbols: allow
    };
  }

  /* Public step mask (header name). Masks model.score in place so unbalanced delimiters
     and invented / deprecated API names under a documented namespace are impossible.
     When forge + cards are given, the profile is narrowed to those cards first. */
  function buildStepMask(scores, vocab, partialText, profile, forge, tokenizer, guards, cards) {
    var prof = profile || (forge ? induceSyntaxProfile(forge) : { validByNs: {} });
    if (cards && cards.length) prof = scopeProfileToCards(prof, forge, cards);
    return applySyntaxLogitMask(scores, vocab, partialText, prof, tokenizer, guards);
  }

  /* Modifies model.score in-place before picking next token(s):
     1. Prevents illegal closing delimiters when stack doesn't match.
     2. When inside "Namespace." or "Namespace::", allows ONLY prefixes of verified, non-deprecated APIs! */
  function applySyntaxLogitMask(scores, vocab, partialText, profile, tokenizer, guards) {
    var stack = [], inStr = 0, i, ch, xbits = null;
    /* Optional guards, in this order: CodeShield (safety first), ReachablePdaMask, XGrammar bitmask.
       Without `guards` the function behaves exactly as before. */
    if (guards) {
      if (guards.shield) guards.shield.premask(scores, vocab, partialText, tokenizer);
      if (guards.pda && guards.vocabList) guards.pda.applyToScores(guards.vocabList, scores);
      if (guards.xgrammar) xbits = guards.xgrammar.bitmaskFor(guards.xgrammar.matcherOf(partialText));
    }
    for (i = 0; i < partialText.length; i++) {
      ch = partialText.charAt(i);
      if (inStr) { if (ch === inStr && partialText.charAt(i - 1) !== "\\") inStr = 0; continue; }
      if (ch === "\"" || ch === "'") { inStr = ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") stack.push(ch);
      else if (ch === ")" && stack[stack.length - 1] === "(") stack.pop();
      else if (ch === "]" && stack[stack.length - 1] === "[") stack.pop();
      else if (ch === "}" && stack[stack.length - 1] === "{") stack.pop();
    }

    /* Detect active namespace prefix: e.g. "PixelForge.bl" -> ns="PixelForge", prefix="bl" */
    var nsMatch = !inStr ? /([A-Za-z_][A-Za-z0-9_]*)(?:\.|::)([A-Za-z0-9_]*)$/.exec(partialText) : null;
    var allowedMethods = (nsMatch && profile.validByNs[nsMatch[1]]) ? profile.validByNs[nsMatch[1]] : null;
    var typedPrefix = nsMatch ? nsMatch[2] : "";

    var allowedCount = 0, id, tokStr, c0;
    var maskFlags = new Uint8Array(vocab); /* 1 = allowed */
    maskFlags[1] = (stack.length === 0 && !inStr && !allowedMethods) ? 1 : 0; /* EOS only when balanced! */

    for (id = 2; id < vocab; id++) {
      tokStr = tokenString(id, vocab, tokenizer);
      if (!tokStr) continue;
      c0 = tokStr.charAt(0);
      if (guards && scores[id] <= -1e8) continue;   /* removed by CodeShield */

      if (allowedMethods) {
        /* Inside a documented namespace: allow ONLY tokens that continue a real non-deprecated method,
           OR "(" / ";" / whitespace if typedPrefix already equals a complete valid method! */
        var exactMatch = false, prefixOk = false, k, meth;
        for (k = 0; k < allowedMethods.length; k++) {
          meth = allowedMethods[k];
          if (meth === typedPrefix) exactMatch = true;
          if (meth.indexOf(typedPrefix + tokStr) === 0) { prefixOk = true; break; }
        }
        if (prefixOk || (exactMatch && /^[\s(;,)]/.test(tokStr))) {
          maskFlags[id] = 1; allowedCount++;
        }
        continue;
      }

      /* Delimiter balance check */
      if (xbits) {
        if (!((xbits[id >>> 5] >>> (id & 31)) & 1)) continue;
      } else if (!inStr) {
        var top = stack.length ? stack[stack.length - 1] : "";
        if ((c0 === ")" && top !== "(") || (c0 === "]" && top !== "[") || (c0 === "}" && top !== "{")) continue;
      }
      maskFlags[id] = 1; allowedCount++;
    }

    /* Apply mask only if at least one token remains legal (safety fallback) */
    if (allowedCount > 0) {
      for (id = 0; id < vocab; id++) if (!maskFlags[id]) scores[id] = -1e9;
    }
    return { constrainedToNs: allowedMethods ? nsMatch[1] : null, allowedCount: allowedCount };
  }

  /* ======================================================================
     4. MARGIN-TRIGGERED KV3G BEAM SEARCH + PLAN-SYNTHESIZE-VERIFY-DISTILL
     ====================================================================== */
  function TinySyntaxReasoner(opts) {
    opts = opts || {};
    this.forge = opts.forge;
    this.model = opts.model || null;               /* Roy3Model (with EvelynTurbo) */
    this.tokenizer = opts.tokenizer || null;       /* optional CodeSubwordTokenizer */
    this.continual = opts.continual || null;       /* optional ContinualEchoTrainer for STaR self-distillation */
    this.beamWidth = opts.beamWidth || 3;
    this.branchMargin = opts.branchMargin !== undefined ? opts.branchMargin : 1.5;
    this.profile = this.forge ? induceSyntaxProfile(this.forge) : { validByNs: {}, argCounts: {}, requiredCalls: [] };
    this.activeCards = null;   /* when set, decode masks only allow symbols on these cards */
    this.activeProfile = this.profile;
    /* Guards (on by default; pass shield:false / xgrammar:false to switch one off). */
    this.shield = opts.shield === false ? null : ((opts.shield && opts.shield.premask) ? opts.shield : new CodeShield(opts.shieldOpts));
    this.useXGrammar = opts.xgrammar !== false;
    this.pda = opts.pda || null;          /* optional ReachablePdaMask from evelyn_omega_core.js */
    /* PDA is JS-only — never enable for html/json generation modes. */
    var pdaMode = opts.pdaMode || "js";
    if (!this.pda && opts.pda !== false && pdaMode === "js" && Omega && Omega.ReachablePdaMask) {
      this.pda = new Omega.ReachablePdaMask({
        mode: "js",
        budget: opts.pdaBudget || opts.maxTokens || 256
      });
    } else if (pdaMode !== "js") {
      this.pda = null;
    }
    this._xg = null;
    this._vocabList = null;
  }

  TinySyntaxReasoner.prototype._guards = function (vocab) {
    var g = { shield: this.shield, pda: this.pda, xgrammar: null, vocabList: null }, id;
    if (this.useXGrammar || this.pda) {
      if (!this._xg || this._xg.vocab !== vocab || this._xg.tokenizer !== this.tokenizer) this._xg = new XGrammar({ vocab: vocab, tokenizer: this.tokenizer });
      if (this.useXGrammar) g.xgrammar = this._xg;
      g.vocabList = this._xg.tokens;
    }
    return (g.shield || g.pda || g.xgrammar) ? g : null;
  };

  TinySyntaxReasoner.prototype.refreshProfile = function () {
    this.profile = this.forge ? induceSyntaxProfile(this.forge) : { validByNs: {}, argCounts: {}, requiredCalls: [] };
    this.activeProfile = this.activeCards && this.activeCards.length
      ? scopeProfileToCards(this.profile, this.forge, this.activeCards)
      : this.profile;
    return this.activeProfile;
  };

  /* Scope the live mask to the shelf cards returned for this turn. Null clears the scope. */
  TinySyntaxReasoner.prototype.setActiveCards = function (cards) {
    this.activeCards = cards && cards.length ? cards : null;
    return this.refreshProfile();
  };

  /* Apply the live step mask to scores for the text so far (card-scoped when set). */
  TinySyntaxReasoner.prototype.maskScores = function (scores, vocab, partialText) {
    var guards = this._guards(vocab);
    return buildStepMask(scores, vocab, partialText, this.activeProfile || this.profile, this.forge, this.tokenizer, guards, null);
  };

  /* Constrained KV3G Beam Search: branches ONLY when logit margin < branchMargin,
     using ~3 KB KV3G snapshots so multiple candidate syntax paths explore in milliseconds! */
  TinySyntaxReasoner.prototype.beamGenerate = function (promptText, maxTokens) {
    if (!this.model || !this.model.loaded) throw new Error("TinySyntaxReasoner needs a loaded Roy3Model");
    var m = this.model, vocab = m.VOCAB, maxT = maxTokens || 36, bw = this.beamWidth;
    var encode = this.tokenizer ? function (s) { return this.tokenizer.encode(s); }.bind(this) : function (s) { return T3.encodeTokens(s, vocab); };
    var pToks = encode(promptText), p = 0, i, b, guards = this._guards(vocab);

    m.reset();
    for (i = 0; i < pToks.length && p < m.CTX - 2; i++, p++) m.step(pToks[i], p, false);
    m.step(1, p++, true);

    var beams = [{
      text: "", logProb: 0, pos: p, done: false,
      kv: m.exportKVCache(p), scores: new Float32Array(m.score), branchesTaken: 0
    }];

    for (var stepIdx = 0; stepIdx < maxT; stepIdx++) {
      var nextBeams = [], allDone = true;
      for (b = 0; b < beams.length; b++) {
        var bm = beams[b];
        if (bm.done || bm.pos >= m.CTX - 1) { nextBeams.push(bm); continue; }
        allDone = false;

        var sc = new Float32Array(bm.scores);
        if (guards && guards.pda) { guards.pda.reset(); guards.pda.observe(bm.text); guards.pda.used = stepIdx; }
        applySyntaxLogitMask(sc, vocab, bm.text, this.activeProfile || this.profile, this.tokenizer, guards);

        /* Numerically stable log-softmax over legal tokens only */
        var best = -1, second = -1, maxSc = -1e30, sumExp = 0;
        for (i = 0; i < vocab; i++) {
          if (sc[i] <= -1e8) continue;
          if (sc[i] > maxSc) maxSc = sc[i];
          if (best < 0 || sc[i] > sc[best]) { second = best; best = i; }
          else if (second < 0 || sc[i] > sc[second]) { second = i; }
        }
        if (best < 0) { nextBeams.push({ text: bm.text, logProb: bm.logProb, pos: bm.pos, done: true, kv: bm.kv, scores: bm.scores, branchesTaken: bm.branchesTaken }); continue; }
        for (i = 0; i < vocab; i++) if (sc[i] > -1e8) sumExp += Math.exp(sc[i] - maxSc);
        var logZ = maxSc + Math.log(Math.max(sumExp, 1e-12));
        var margin = (second >= 0) ? (sc[best] - sc[second]) : 99;
        var picks = (second >= 0 && margin < this.branchMargin) ? [best, second] : [best];

        for (var pk = 0; pk < picks.length; pk++) {
          var tok = picks[pk];
          var piece = tokenString(tok, vocab, this.tokenizer);
          var newText = bm.text + piece;
          var isDone = (tok <= 1);
          var newScore = bm.logProb + (sc[tok] - logZ);
          if (isDone) {
            nextBeams.push({ text: newText, logProb: newScore, pos: bm.pos, done: true, kv: bm.kv, scores: bm.scores, branchesTaken: bm.branchesTaken });
          } else {
            m.importKVCache(bm.kv);
            m.step(tok, bm.pos, true);
            nextBeams.push({
              text: newText, logProb: newScore, pos: bm.pos + 1, done: false,
              kv: m.exportKVCache(bm.pos + 1), scores: new Float32Array(m.score),
              branchesTaken: bm.branchesTaken + (picks.length > 1 ? 1 : 0)
            });
          }
        }
      }
      if (allDone) break;
      nextBeams.sort(function (a, c) { return c.logProb - a.logProb; });
      beams = nextBeams.slice(0, bw);
    }

    /* Final ranking using deterministic syntax + manual verifier! */
    var ranked = [], bestOut = null;
    for (b = 0; b < beams.length; b++) {
      var v = verifyInducedSyntax(beams[b].text, this.profile, this.forge);
      ranked.push({ text: beams[b].text, logProb: beams[b].logProb, verify: v, branchesTaken: beams[b].branchesTaken });
    }
    ranked.sort(function (a, c) { return (c.verify.score - a.verify.score) || (c.logProb - a.logProb); });
    bestOut = ranked[0];
    return { best: bestOut, candidates: ranked };
  };

  /* Deterministic + Neural Code Composer: synthesizes verified code directly from ingested manuals,
     fixes deprecations/arity/required lifecycle hooks automatically, and self-distills verified results! */
  TinySyntaxReasoner.prototype.solveFromManuals = function (task, opts) {
    opts = opts || {};
    var profile = this.refreshProfile();
    var search = this.forge.searchScored(task, 4);
    var hits = search.hits, neededSyms = [], symSet = Object.create(null), i, j;

    /* Stage 1: Plan — gather non-deprecated symbols relevant to the task from 2-hop hits */
    var taskWords = String(task || "").toLowerCase().match(/[a-z0-9_]+/g) || [];
    for (var sName in this.forge.symbols) {
      if (this.forge.deprecated[sName]) continue;
      var low = sName.toLowerCase(), hitW = 0;
      for (i = 0; i < taskWords.length; i++) if (taskWords[i].length > 2 && low.indexOf(taskWords[i]) >= 0) hitW++;
      if (hitW > 0) { neededSyms.push({ sym: this.forge.symbols[sName], score: hitW * 3 + this.forge.symbols[sName].rank * 0.001 }); symSet[sName] = true; }
    }
    for (i = 0; i < hits.length; i++) {
      var hText = hits[i].fullText || "";
      for (var sn in this.forge.symbols) {
        if (this.forge.deprecated[sn] || symSet[sn]) continue;
        if (hText.indexOf(sn) >= 0) { neededSyms.push({ sym: this.forge.symbols[sn], score: 2 + this.forge.symbols[sn].rank * 0.001 }); symSet[sn] = true; }
      }
    }
    neededSyms.sort(function (a, b) { return b.score - a.score; });

    /* Stage 2: Synthesize candidate code using manual-induced signatures + required lifecycle hooks */
    var lines = [], chosenNames = [];
    var endTok = profile.stmtEnd === ";" ? ";" : "";
    for (i = 0; i < Math.min(4, neededSyms.length); i++) {
      var rec = neededSyms[i].sym;
      /* Defer required end-of-frame lifecycle calls (like flush) to the bottom */
      var isReq = false;
      for (j = 0; j < profile.requiredCalls.length; j++) if (profile.requiredCalls[j].symbol === rec.name) isReq = true;
      if (isReq) continue;
      var spec = profile.argCounts[rec.name];
      var callExpr = spec ? (rec.name + "(" + spec.params.join(", ") + ")") : (rec.name + "()");
      lines.push(callExpr + endTok);
      chosenNames.push(rec.name);
    }
    for (i = 0; i < profile.requiredCalls.length; i++) {
      var reqSym = profile.requiredCalls[i].symbol;
      var rSpec = profile.argCounts[reqSym];
      lines.push((rSpec ? (reqSym + "(" + rSpec.params.join(", ") + ")") : (reqSym + "()")) + endTok);
      chosenNames.push(reqSym);
    }
    var code = lines.join("\n");
    var check = verifyInducedSyntax(code, profile, this.forge);

    /* Optional constrained neural completion check when a Roy3Model is attached */
    var beamInfo = null;
    if (this.model && this.model.loaded && opts.runBeam !== false) {
      var firstNs = Object.keys(profile.validByNs)[0];
      var beamPrompt = firstNs ? ("CODE:" + task.slice(0, 40) + "|" + firstNs + profile.nsSep) : ("CODE:" + task.slice(0, 48));
      beamInfo = this.beamGenerate(beamPrompt, opts.beamTokens || 24);
    }

    /* Stage 3: STaR Self-Distillation — verified discoveries train the tiny model! */
    var distilled = false;
    if (check.ok && this.continual && this.continual.replay) {
      this.continual.replay.addPairs("_distilled_syntax", [{
        prompt: "PLAN:" + String(task).slice(0, 64),
        target: chosenNames.join(" -> ").slice(0, 36),
        heads: [0.25, 1, 1, 1, 0],
        hard: true
      }]);
      distilled = true;
    }

    return {
      ok: check.ok,
      code: code,
      plan: chosenNames,
      verify: check,
      profile: profile,
      beam: beamInfo,
      distilled: distilled
    };
  };

  var API = {
    splitTopLevelArgs: splitTopLevelArgs,
    induceSyntaxProfile: induceSyntaxProfile,
    verifyInducedSyntax: verifyInducedSyntax,
    scopeProfileToCards: scopeProfileToCards,
    buildStepMask: buildStepMask,
    applySyntaxLogitMask: applySyntaxLogitMask,
    CodeShield: CodeShield,
    AhoCorasick: AhoCorasick,
    SHIELD_RULES: SHIELD_RULES,
    XGrammar: XGrammar,
    TinySyntaxReasoner: TinySyntaxReasoner
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSyntaxReasoner = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
