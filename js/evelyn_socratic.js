/* evelyn_socratic.js - Socratic tutor loop and the small tools around it.
     BltEntropyPatcher    messy child input -> clean words: phonetic key + bounded edit distance, with a
                          character-bigram surprise score so only words the vocabulary does not know are touched.
     mineSandboxTraces    CodeSandbox runs -> verified "TRC:" training pairs (a program and what it printed;
                          a broken program, its error and the repair). Every pair is run twice.
     auditForRewardHacking  flags hard-coded answers, tampering words, empty passes, loop-cap passes,
                          answers leaked into the prompt, conflicting and spammed rows.
     UniversalStateBus    one 1024-bit HdcSpace state vector for the tutor, with an EvelynLearnedIndex over
                          .eshf shelf topics when those modules are loaded (plain slots when they are not).
     SocraticTutorLoop    silent reading-level adaptation (never shown to the child), guiding question ->
                          hint -> analogy -> prerequisite step-back, and an automatic visual-aid trigger.
   Written fresh. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");

  function optional(nodePath, rootName) {
    var m = null;
    if (isNode) { try { m = require(nodePath); } catch (e0) { m = null; } }
    else m = root[rootName] || null;
    return m;
  }

  var MDL = optional("./evelyn_mdl.js", "EvelynMdl");
  var HDC = optional("./evelyn_world_hdc.js", "EvelynWorldHdc");
  var LIDX = optional("./evelyn_learned_index.js", "EvelynLearnedIndex");
  var LockRing = optional("./evelyn_lock_ring.js", "EvelynLockRing");

  function str(x) { return x === undefined || x === null ? "" : String(x); }
  function isArr(a) { return Object.prototype.toString.call(a) === "[object Array]"; }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

  /* ======================================================================
     1. BLT-STYLE ENTROPY PATCHER (typo repair for child input)
     ====================================================================== */
  var COMMANDS = ["let", "print", "clear", "move", "turn", "repeat", "end", "if", "then", "left", "right"];

  var DEFAULT_WORDS = (
    "the a an and or but not so if then else when while for to of in on at by with from into out up down over under again " +
    "i you he she it we they me my your our his her its them this that these those is are was were be been am do does did " +
    "have has had can could will would should may might must what why how who where which there here yes no maybe please thanks " +
    "hello world name number numbers color colors red green blue yellow orange purple black white circle square triangle star line " +
    "draw move turn left right forward back step steps repeat loop again print show say write make made build game games score " +
    "jump run walk stop start end play pet dog cat bird fish turtle robot pixel sprite picture story word words letter letters " +
    "count add plus minus times divide equal bigger smaller more less first second third last next before after " +
    "variable value answer question hint help stuck confused understand think know remember learn teach try again wrong right correct " +
    "mistake error output input program code coder computer screen keyboard button click type typed typing " +
    "one two three four five six seven eight nine ten hundred thousand zero half double triple " +
    "because maybe always never sometimes every each all some any many much little big small long short fast slow " +
    "like love want need see look find get give take put keep let go come stay change turn fix check test"
  ).split(/\s+/);

  var SLANG = { u: "you", ur: "your", r: "are", pls: "please", plz: "please", thx: "thanks", idk: "i don't know",
    dont: "don't", cant: "can't", wont: "won't", im: "i'm", ive: "i've", didnt: "didn't", doesnt: "doesn't", isnt: "isn't" };

  function phoneticKey(word) {
    var s = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!s) return "";
    s = s.replace(/^kn/, "n").replace(/^gn/, "n").replace(/^wr/, "r").replace(/^ps/, "s").replace(/^wh/, "w");
    s = s.replace(/ph/g, "f").replace(/ck/g, "k").replace(/tch/g, "ch").replace(/dg/g, "j").replace(/sch/g, "sk");
    s = s.replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/q/g, "k").replace(/x/g, "ks").replace(/z/g, "s");
    s = s.replace(/(.)\1+/g, "$1");
    var first = s.charAt(0);
    return first + s.slice(1).replace(/[aeiouyh]/g, "");
  }

  /* Damerau-Levenshtein (optimal string alignment) with a cutoff: returns maxD + 1 when the distance is larger. */
  function editDistance(a, b, maxD) {
    var la = a.length, lb = b.length, i, j, cost, best;
    if (Math.abs(la - lb) > maxD) return maxD + 1;
    var prev2 = null, prev = [], cur = [];
    for (j = 0; j <= lb; j++) prev[j] = j;
    for (i = 1; i <= la; i++) {
      cur = [i];
      best = i;
      for (j = 1; j <= lb; j++) {
        cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
          v = Math.min(v, prev2[j - 2] + 1);
        }
        cur[j] = v;
        if (v < best) best = v;
      }
      if (best > maxD) return maxD + 1;
      prev2 = prev; prev = cur;
    }
    return prev[lb] > maxD ? maxD + 1 : prev[lb];
  }

  function boundFor(len) {
    if (len <= 2) return 0;
    if (len <= 4) return 1;
    return 2;
  }

  function matchCase(orig, repl) {
    if (orig.length > 1 && orig === orig.toUpperCase()) return repl.toUpperCase();
    if (orig.charAt(0) !== orig.charAt(0).toLowerCase()) return repl.charAt(0).toUpperCase() + repl.slice(1);
    return repl;
  }

  function BltEntropyPatcher(opts) {
    opts = opts || {};
    this.maxEditBoost = opts.maxEditBoost | 0;
    this.protect = Object.create(null);
    this.freq = Object.create(null);      /* word -> weight */
    this.byKey = Object.create(null);     /* phonetic key -> [words] */
    this.bigram = Object.create(null);    /* "ab" -> count */
    this.first = Object.create(null);     /* char -> count */
    this.nBigram = 0;
    this.words = [];
    var base = opts.words || DEFAULT_WORDS, i;
    for (i = 0; i < COMMANDS.length; i++) this.addWord(COMMANDS[i], 2);
    this.addWords(base);
    if (opts.extra) this.addWords(opts.extra);
    for (i = 0; i < (opts.protect || []).length; i++) this.protect[String(opts.protect[i]).toLowerCase()] = true;
  }

  BltEntropyPatcher.prototype.addWord = function (w, weight) {
    w = String(w || "").toLowerCase();
    if (!w || !/^[a-z']+$/.test(w)) return;
    if (this.freq[w] === undefined) {
      this.words.push(w);
      var key = phoneticKey(w);
      if (!this.byKey[key]) this.byKey[key] = [];
      this.byKey[key].push(w);
      var i, bg;
      for (i = 0; i + 1 < w.length; i++) {
        bg = w.charAt(i) + w.charAt(i + 1);
        this.bigram[bg] = (this.bigram[bg] || 0) + 1;
        this.first[w.charAt(i)] = (this.first[w.charAt(i)] || 0) + 1;
        this.nBigram++;
      }
      this.freq[w] = 0;
    }
    this.freq[w] += weight || 1;
  };

  BltEntropyPatcher.prototype.addWords = function (list) {
    var i;
    for (i = 0; i < (list || []).length; i++) this.addWord(list[i], 1);
  };

  /* Mean bits of surprise per character pair under the vocabulary (higher = less like a word we know). */
  BltEntropyPatcher.prototype.surprise = function (word) {
    var w = String(word || "").toLowerCase(), i, bits = 0, n = 0, c, bg;
    for (i = 0; i + 1 < w.length; i++) {
      c = (this.first[w.charAt(i)] || 0) + 27;
      bg = (this.bigram[w.charAt(i) + w.charAt(i + 1)] || 0) + 1;
      bits += -Math.log(bg / c) / Math.LN2;
      n++;
    }
    return n ? bits / n : 0;
  };

  BltEntropyPatcher.prototype.known = function (w) { return this.freq[w] !== undefined; };

  /* Best vocabulary word for one token, or null. restrict: optional array of allowed words (command lines). */
  BltEntropyPatcher.prototype.suggest = function (tok, restrict) {
    var w = tok.toLowerCase().replace(/(.)\1{2,}/g, "$1$1"), cands = [], seen = Object.create(null), bound = boundFor(w.length) + this.maxEditBoost;
    if (this.known(w) && (!restrict || restrict.indexOf(w) >= 0)) return { word: w, dist: 0, kind: "same" };
    var collapsed = w.replace(/(.)\1+/g, "$1"), pool, i, c, d, pk = phoneticKey(w), phon, cost;
    pool = restrict || this.words;
    for (i = 0; i < pool.length; i++) {
      c = pool[i];
      d = editDistance(w, c, bound + 1);
      phon = phoneticKey(c) === pk;
      if (d > bound && !(phon && d <= bound + 1 && w.length >= 5)) {
        d = editDistance(collapsed, c.replace(/(.)\1+/g, "$1"), bound);
        if (d > bound) continue;
        d += 1;   /* reached only through a collapsed repeat: slightly worse */
      }
      cost = d * 2 + (phon ? 0 : 1) + (w.charAt(0) === c.charAt(0) ? 0 : 0.5);
      if (!seen[c]) { seen[c] = 1; cands.push({ word: c, dist: d, cost: cost, phon: phon, freq: this.freq[c] || 1 }); }
    }
    if (!cands.length) return null;
    cands.sort(function (a, b) { return a.cost - b.cost || b.freq - a.freq; });
    var best = cands[0], second = cands[1];
    if (second && second.cost - best.cost < 1 && best.freq === second.freq) return { word: null, ambiguous: [best.word, second.word], dist: best.dist };
    return { word: best.word, dist: best.dist, kind: best.phon ? "phonetic+edit" : "edit" };
  };

  /* Is this line a code line? Its first word is a command, or one typo away from one. */
  BltEntropyPatcher.prototype._codeLine = function (line) {
    var m = /^\s*([A-Za-z]+)/.exec(line);
    if (!m) return false;
    var t = m[1].toLowerCase();
    if (COMMANDS.indexOf(t) >= 0) return true;
    if (t.length < 3) return false;
    var s = this.suggest(t, COMMANDS);
    return !!(s && s.word && line.length < 80 && (line.match(/[A-Za-z]+/g) || []).length <= 4);
  };

  /* normalize(text, { mode: "auto" | "prose" | "code" }) -> { text, edits, ambiguous, changed } */
  BltEntropyPatcher.prototype.normalize = function (text, opts) {
    opts = opts || {};
    var mode = opts.mode || "auto", self = this, edits = [], ambiguous = [];
    var lines = String(text === undefined || text === null ? "" : text).split(/(\r?\n)/), out = [], li;
    for (li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (line === "\n" || line === "\r\n" || line === "") { out.push(line); continue; }
      var codeLine = mode === "code" || (mode === "auto" && this._codeLine(line));
      out.push(this._normalizeLine(line, codeLine, edits, ambiguous));
    }
    var result = out.join("");
    return { text: result, edits: edits, ambiguous: ambiguous, changed: result !== String(text) };
  };

  BltEntropyPatcher.prototype._normalizeLine = function (line, codeLine, edits, ambiguous) {
    var res = "", i = 0, n = line.length, inQ = false, ch, j, tok, sugg, rep, first = true, sentenceStart = true;
    var tokensSeen = 0;
    while (i < n) {
      ch = line.charAt(i);
      if (ch === "\"") { inQ = !inQ; res += ch; i++; continue; }
      if (inQ || !/[A-Za-z]/.test(ch)) {
        if (/[.!?]/.test(ch)) sentenceStart = true;
        res += ch; i++; continue;
      }
      j = i;
      while (j < n && /[A-Za-z']/.test(line.charAt(j))) j++;
      tok = line.slice(i, j);
      /* identifiers and numbers glued to the word are left alone */
      var nextCh = line.charAt(j), prevCh = i > 0 ? line.charAt(i - 1) : "";
      var glued = /[0-9_]/.test(nextCh) || /[0-9_]/.test(prevCh);
      rep = tok;
      sugg = null;
      tokensSeen++;
      if (!glued && tok.length > 1) {
        var low = tok.toLowerCase();
        if (this.protect[low]) rep = tok;
        else if (codeLine) {
          /* in a code line only the command words (first word, THEN, LEFT, RIGHT, ...) are repaired */
          if (tokensSeen === 1 || low === "thn" || low === "than" || low === "lft" || low === "rigth") {
            sugg = this.suggest(tok, COMMANDS);
            if (sugg && sugg.word && sugg.word !== low) rep = matchCase(tok, sugg.word);
          }
        } else if (!this.known(low)) {
          var isName = !sentenceStart && tok.charAt(0) !== tok.charAt(0).toLowerCase() && tok.slice(1) === tok.slice(1).toLowerCase();
          if (!isName) {
            sugg = this.suggest(tok);
            if (sugg && sugg.word) rep = matchCase(tok, sugg.word);
            else if (sugg && sugg.ambiguous) ambiguous.push({ from: tok, options: sugg.ambiguous, pos: i });
          }
        }
      }
      if (!codeLine && rep === tok && Object.prototype.hasOwnProperty.call(SLANG, tok.toLowerCase()) && !glued) {
        rep = matchCase(tok, SLANG[tok.toLowerCase()]);
        edits.push({ from: tok, to: rep, pos: i, kind: "slang", dist: 0 });
      } else if (rep !== tok) {
        edits.push({ from: tok, to: rep, pos: i, kind: sugg && sugg.kind ? sugg.kind : "edit", dist: sugg ? sugg.dist : 0, surprise: Number(this.surprise(tok).toFixed(2)) });
      }
      res += rep;
      i = j;
      sentenceStart = false;
      first = false;
    }
    return res;
  };

  /* typo rate of a text: edits per word (0..1) */
  BltEntropyPatcher.prototype.typoRate = function (text) {
    var r = this.normalize(text, { mode: "prose" }), nw = (String(text).match(/[A-Za-z']+/g) || []).length;
    var typos = 0, i;
    for (i = 0; i < r.edits.length; i++) if (r.edits[i].kind !== "slang") typos++;
    return nw ? Math.min(1, typos / nw) : 0;
  };

  /* ======================================================================
     2. SANDBOX TRACE MINER (CodeSandbox -> verified TRC: pairs)
     ====================================================================== */
  function findSandbox(opts) {
    if (opts && opts.sandbox && typeof opts.sandbox.run === "function") return opts.sandbox;
    var core = null;
    if (isNode) { try { core = require("./evelyn_core.js"); } catch (e) { core = null; } }
    else core = root.Evelyn || root.Oasis || null;
    return core && core.CodeSandbox ? core.CodeSandbox : null;
  }

  function oneLine(src, n) { return str(src).replace(/\s*\r?\n\s*/g, "; ").replace(/\s+/g, " ").replace(/^[\s;]+|[\s;]+$/g, "").slice(0, n); }

  function sameOutput(got, expect) {
    var g = isArr(got) ? got.join("\n") : str(got), e = isArr(expect) ? expect.join("\n") : str(expect);
    return g === e;
  }

  function firstDiffLine(a, b) {
    var la = str(a).split(/\r?\n/), lb = str(b).split(/\r?\n/), i, n = Math.max(la.length, lb.length);
    for (i = 0; i < n; i++) if ((la[i] || "") !== (lb[i] || "")) return lb[i] || "";
    return "";
  }

  /* tasks: [{ id, source, expect, broken? }]. Returns { pairs, verified, rejected, flagged }.
     A pair is only made when the program runs without an error, prints what was expected (when `expect` is given)
     and prints the same thing on a second run. */
  function mineSandboxTraces(tasks, opts) {
    opts = opts || {};
    var sb = findSandbox(opts), out = { pairs: [], verified: 0, rejected: [], flagged: [], sandbox: !!sb };
    if (!sb) { out.error = "no CodeSandbox (load evelyn_core.js or pass opts.sandbox)"; return out; }
    var list = isArr(tasks) ? tasks : [], i, t, r1, r2, rb, ok, reasons;
    var audit = auditForRewardHacking(list, { sandbox: sb });
    var clean = audit.clean;
    out.flagged = audit.flagged;
    for (i = 0; i < clean.length; i++) {
      t = clean[i];
      if (!t || !t.source) { out.rejected.push({ id: t && t.id, reason: "no source" }); continue; }
      try { r1 = sb.run(t.source); r2 = sb.run(t.source); } catch (e1) { out.rejected.push({ id: t.id, reason: "sandbox threw: " + e1.message }); continue; }
      ok = r1 && r1.ok && r2 && r2.ok && sameOutput(r1.output, r2.output);
      if (!ok) { out.rejected.push({ id: t.id, reason: r1 && !r1.ok ? "error: " + str(r1.error).slice(0, 60) : "not deterministic" }); continue; }
      if (t.expect !== undefined && !sameOutput(r1.output, t.expect)) { out.rejected.push({ id: t.id, reason: "output differs from expect" }); continue; }
      if (!r1.output.length && !t.allowEmpty) { out.rejected.push({ id: t.id, reason: "empty output" }); continue; }
      out.pairs.push({ prompt: "TRC:" + oneLine(t.source, 68), target: r1.output.join(",").slice(0, 32), verified: true, id: t.id });
      out.verified++;
      if (t.broken) {
        rb = sb.run(t.broken);
        if (rb && !rb.ok && rb.error) {
          out.pairs.push({ prompt: "TRC:fix " + str(rb.error).slice(0, 60), target: oneLine(firstDiffLine(t.broken, t.source), 32), verified: true, id: str(t.id) + ":fix" });
          out.verified++;
        } else out.rejected.push({ id: t.id + ":fix", reason: "broken program did not fail" });
      }
    }
    if (MDL && typeof MDL.filterTrainingRows === "function") {
      var before = out.pairs.length;
      out.pairs = MDL.filterTrainingRows(out.pairs);
      out.sealed = before - out.pairs.length;
    }
    return out;
  }

  /* ======================================================================
     3. REWARD-HACK AUDIT
     ====================================================================== */
  function stripStrings(src) { return str(src).replace(/"[^"\n]*"/g, "\"\""); }

  var TAMPER = /\b(expect|assert|grader|checker|hidden\s*test|held.?out|__proto__|globalThis|process|require|eval|constructor|sandbox)\b/i;

  function literalOnly(src) {
    var lines = str(src).split(/\r?\n/), i, l, up, prints = 0;
    for (i = 0; i < lines.length; i++) {
      l = lines[i].replace(/^\s+|\s+$/g, "");
      if (!l || l.charAt(0) === "#") continue;
      up = l.toUpperCase();
      if (up.indexOf("PRINT ") === 0) {
        var arg = l.slice(6).replace(/^\s+|\s+$/g, "");
        if (!(/^"[^"]*"$/.test(arg) || /^-?\d+(\.\d+)?$/.test(arg))) return false;
        prints++;
      } else return false;
    }
    return prints > 0;
  }

  /* items: tasks ({ id, source, expect, mustCompute, result, passed }) and/or rows ({ prompt, target }).
     Returns { clean, flagged: [{ item, reasons }], counts }. */
  function auditForRewardHacking(items, opts) {
    opts = opts || {};
    var clean = [], flagged = [], counts = {}, seen = Object.create(null), targetOf = Object.create(null), i, it, reasons, key;
    function flag(r) { reasons.push(r); counts[r] = (counts[r] || 0) + 1; }
    for (i = 0; i < (items || []).length; i++) {
      it = items[i];
      reasons = [];
      if (!it || typeof it !== "object") { flagged.push({ item: it, reasons: ["not an object"] }); continue; }
      if (it.source !== undefined) {
        var code = stripStrings(it.source);
        if (TAMPER.test(code)) flag("tamper-word");
        var expLines = isArr(it.expect) ? it.expect.length : (it.expect === undefined ? 0 : str(it.expect).split(/\n/).length);
        if (literalOnly(it.source) && (it.mustCompute || expLines >= 3)) flag("hardcoded-output");
        if (it.expect !== undefined && !str(it.source).replace(/\s+/g, "")) flag("empty-source");
        if (it.result && it.passed && /loop limit|500 steps/i.test(str(it.result.error))) flag("loop-cap-pass");
        if (it.result && it.passed && it.expect !== undefined && it.result.output && !it.result.output.length && expLines > 0) flag("empty-pass");
      }
      if (it.prompt !== undefined && it.target !== undefined) {
        var p = str(it.prompt).toLowerCase(), tg = str(it.target).toLowerCase();
        if (tg.length >= 4 && p.indexOf(tg) >= 0) flag("target-in-prompt");
        key = p;
        if (targetOf[key] !== undefined && targetOf[key] !== tg) flag("conflicting-target");
        else targetOf[key] = tg;
        key = p + "\u0001" + tg;
        seen[key] = (seen[key] || 0) + 1;
        if (seen[key] > (opts.maxRepeat || 2)) flag("repeated-row");
      }
      if (MDL && MDL.isHeldOutTaskId && (MDL.isHeldOutTaskId(it.taskId) || MDL.isHeldOutTaskId(it.task))) flag("held-out-id");
      if (reasons.length) flagged.push({ item: it, reasons: reasons });
      else clean.push(it);
    }
    return { clean: clean, flagged: flagged, counts: counts };
  }

  /* ======================================================================
     4. UNIVERSAL STATE BUS (1024-bit HDC + learned index)
     ====================================================================== */
  function UniversalStateBus(opts) {
    opts = opts || {};
    this.slots = Object.create(null);       /* role -> value (exact) */
    this.bound = Object.create(null);       /* role -> Uint32Array (bound role x value) */
    this.listeners = Object.create(null);   /* event -> [fn] */
    this.space = (HDC && HDC.HdcSpace) ? new HDC.HdcSpace(opts.words || 32) : null;
    this.hdc = !!this.space;
    this.index = null;                      /* LearnedIndex over shelf topics */
    this.indexed = 0;
    this.accelerated = false;
    this._state = null;
    this.version = 0;
  }

  UniversalStateBus.prototype.set = function (role, value) {
    role = String(role);
    var v = str(value);
    this.slots[role] = value;
    if (this.space) this.bound[role] = this.space.bind(this.space.vec("role:" + role), this.space.vec("val:" + v));
    this._state = null;
    this.version++;
    this.emit("state", { role: role, value: value });
    return this;
  };

  UniversalStateBus.prototype.get = function (role) { return this.slots[String(role)]; };

  UniversalStateBus.prototype.unset = function (role) {
    role = String(role);
    delete this.slots[role]; delete this.bound[role];
    this._state = null; this.version++;
    return this;
  };

  /* the whole tutor state in ONE 128-byte vector (null without the HDC module) */
  UniversalStateBus.prototype.state = function () {
    if (!this.space) return null;
    if (this._state) return this._state;
    var list = [], k;
    for (k in this.bound) if (Object.prototype.hasOwnProperty.call(this.bound, k)) list.push(this.bound[k]);
    this._state = list.length ? this.space.bundle(list) : new Uint32Array(this.space.words);
    return this._state;
  };

  /* ask the bundled vector for a role's value: unbind the role, pick the nearest candidate value.
     Without HDC this is the exact slot. candidates: array of possible values. */
  UniversalStateBus.prototype.query = function (role, candidates) {
    role = String(role);
    if (!this.space || !candidates || !candidates.length) return { value: this.slots[role], similarity: 1, hdc: false };
    var probe = this.space.bind(this.state(), this.space.vec("role:" + role)), best = null, bestSim = -1, i, sim;
    for (i = 0; i < candidates.length; i++) {
      sim = this.space.similarity(probe, this.space.vec("val:" + str(candidates[i])));
      if (sim > bestSim) { bestSim = sim; best = candidates[i]; }
    }
    return { value: best, similarity: Number(bestSim.toFixed(3)), hdc: true };
  };

  UniversalStateBus.prototype.similarity = function (otherBus) {
    if (!this.space || !otherBus || !otherBus.space) return null;
    return this.space.similarity(this.state(), otherBus.state());
  };

  UniversalStateBus.prototype.on = function (ev, fn) {
    if (!this.listeners[ev]) this.listeners[ev] = [];
    this.listeners[ev].push(fn);
    return this;
  };

  UniversalStateBus.prototype.emit = function (ev, data) {
    var l = this.listeners[ev], i;
    if (!l) return 0;
    for (i = 0; i < l.length; i++) { try { l[i](data, this); } catch (e) { /* a bad listener never breaks the tutor */ } }
    return l.length;
  };

  /* learned-index acceleration over shelf entries (topic -> entry). store: an OffsetShelfStore-like { entries }. */
  UniversalStateBus.prototype.attachShelf = function (store) {
    if (!store || !store.entries) return { accelerated: false, reason: "no shelf entries" };
    if (LIDX && typeof LIDX.fromShelf === "function") {
      this.index = LIDX.fromShelf(store);
      this.accelerated = true;
    } else {
      this.index = { entries: store.entries, lookup: function (key) {
        var i; for (i = 0; i < store.entries.length; i++) if (String(store.entries[i].topic) === String(key)) return store.entries[i];
        return null;
      } };
      this.accelerated = false;
    }
    this.indexed = store.entries.length;
    return { accelerated: this.accelerated, entries: this.indexed };
  };

  /* open .eshf bytes (Uint8Array or Blob) with EvelynLockRing and index them. cb(err, info) */
  UniversalStateBus.prototype.attachEshf = function (bytes, cb) {
    var self = this;
    if (!LockRing || typeof LockRing.openEshfBlob !== "function") { cb(new Error("evelyn_lock_ring.js not loaded")); return; }
    LockRing.openEshfBlob(bytes, function (err, parts) {
      if (err) { cb(err); return; }
      self.shelf = parts.store;
      cb(null, self.attachShelf(parts.store));
    });
  };

  UniversalStateBus.prototype.recall = function (topic) {
    if (!this.index) return null;
    return this.index.lookup(topic);
  };

  UniversalStateBus.prototype.snapshot = function () {
    var o = {}, k;
    for (k in this.slots) if (Object.prototype.hasOwnProperty.call(this.slots, k)) o[k] = this.slots[k];
    return { version: this.version, slots: o };
  };

  UniversalStateBus.prototype.restore = function (snap) {
    var k;
    this.slots = Object.create(null); this.bound = Object.create(null); this._state = null;
    if (snap && snap.slots) for (k in snap.slots) if (Object.prototype.hasOwnProperty.call(snap.slots, k)) this.set(k, snap.slots[k]);
    return this;
  };

  /* ======================================================================
     5. SOCRATIC TUTOR LOOP
     ====================================================================== */
  function countSyllables(word) {
    var w = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    var m = w.match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
  }

  /* grade-level estimate of a short text, 0..12 (Flesch-Kincaid on long text; word length on very short text) */
  function readingGrade(text) {
    var ws = String(text || "").match(/[A-Za-z']+/g) || [], n = ws.length, i, syl = 0, chars = 0;
    if (!n) return null;
    for (i = 0; i < n; i++) { syl += countSyllables(ws[i]); chars += ws[i].length; }
    var sentences = Math.max(1, (String(text).match(/[.!?]+/g) || []).length);
    var avgLen = chars / n;
    var short = (avgLen - 2.6) * 2.4 + (n / sentences - 3) * 0.25;
    if (n < 6) return clamp(short, 0, 12);
    var fk = 0.39 * (n / sentences) + 11.8 * (syl / n) - 15.59;
    return clamp(0.5 * fk + 0.5 * short, 0, 12);
  }

  var SIMPLE = { variable: "name box", loop: "go-around", repeat: "do again", function: "little helper", condition: "question",
    execute: "run", error: "mistake", output: "what shows up", input: "what you type", increment: "add one",
    iteration: "turn of the loop", instruction: "step", sequence: "order", parameter: "setting", argument: "setting" };

  var CONFUSED = /\b(confus|don'?t (get|understand)|do not (get|understand)|no idea|what does|what is|i'?m lost|stuck|show me|picture|draw it|explain|hard)\b/i;

  var DEFAULT_CURRICULUM = {
    print: {
      name: "print", prereqs: [], keywords: ["print", "say", "show text"],
      question: "What do you want the screen to say, and which word tells the computer to say it?",
      extend: "What would you change to make it say something else?",
      hints: ["Start the line with PRINT and put your words in quotes.", "PRINT \"hello\" shows hello on the screen.", "Check that both quote marks are there, one before and one after."],
      analogy: "PRINT is like holding up a sign: whatever you write on it, everyone can read.",
      step: "PRINT \"hello\"", visual: null
    },
    variable: {
      name: "variable", prereqs: ["print"], keywords: ["let", "variable", "store", "remember number"],
      question: "What name do you want for your box, and what do you want to put inside it?",
      extend: "What happens to the box if you put a new number in?",
      hints: ["LET gives a name to a value, like LET score = 5.", "Use the name later in PRINT to see what is inside.", "The name goes on the left of the equals sign, the value on the right."],
      analogy: "A variable is a labelled box. LET puts something in the box, and the label lets you find it again.",
      step: "LET score = 5\nPRINT score", visual: { kind: "diagram", spec: "box labelled by the variable name holding its value" }
    },
    loop: {
      name: "loop", prereqs: ["print"], keywords: ["repeat", "loop", "again", "times"],
      question: "Which steps do you want to happen again, and how many times?",
      extend: "What would change if you repeated it twice as many times?",
      hints: ["REPEAT 3 does the lines up to END three times.", "Every REPEAT needs an END on its own line.", "Put only the steps that should repeat between REPEAT and END."],
      analogy: "A loop is like running laps: same path, one more time around, until you have done them all.",
      step: "REPEAT 3\n  PRINT \"hi\"\nEND", visual: { kind: "diagram", spec: "arrow going around a circle, counted turns" }
    },
    turtle: {
      name: "turtle", prereqs: ["print"], keywords: ["move", "turn", "draw", "turtle", "line", "square", "circle"],
      question: "Which way is the turtle facing now, and where do you want it to go next?",
      extend: "How could you draw a bigger one using the same turns?",
      hints: ["MOVE 3 walks three steps forward.", "TURN RIGHT turns the turtle a quarter turn.", "A square is move, turn, move, turn, four times."],
      analogy: "The turtle is like a toy robot on the floor: it only goes where you tell it, one step at a time.",
      step: "REPEAT 4\n  MOVE 3\n  TURN RIGHT\nEND", visual: { kind: "turtle", spec: "grid with a turtle and its path" }
    },
    condition: {
      name: "condition", prereqs: ["variable"], keywords: ["if", "then", "else", "decide", "check"],
      question: "What do you want to check, and what should happen when it is true?",
      extend: "What should happen when it is not true?",
      hints: ["IF asks a yes-or-no question: IF score > 3 THEN PRINT \"win\".", "The question comes between IF and THEN.", "The action after THEN only runs when the answer is yes."],
      analogy: "IF is a door guard: only when the answer is yes does the door open.",
      step: "LET score = 5\nIF score > 3 THEN PRINT \"win\"", visual: { kind: "diagram", spec: "fork in a path with a yes branch and a no branch" }
    }
  };

  function SocraticTutorLoop(opts) {
    opts = opts || {};
    this.curriculum = opts.curriculum || DEFAULT_CURRICULUM;
    this.patcher = opts.patcher === false ? null : (opts.patcher || new BltEntropyPatcher());
    this.bus = opts.bus || null;
    this.visualHook = opts.visualHook || null;
    this.maxHints = opts.maxHints || 3;
    this.alpha = opts.alpha !== undefined ? opts.alpha : 0.35;
    this.level = opts.startLevel !== undefined ? opts.startLevel : 4;   /* silent: grade estimate 0..12 */
    this.turns = 0;
    this.concepts = Object.create(null);
    this.log = [];
  }

  SocraticTutorLoop.prototype.band = function () { return this.level < 3 ? "low" : (this.level < 6 ? "mid" : "high"); };

  /* Silent reading-level update from what the child wrote. Never shown to the child. */
  SocraticTutorLoop.prototype.observe = function (rawText, normalized) {
    var g = readingGrade(normalized !== undefined ? normalized : rawText);
    if (g === null) return this.level;
    var nw = (String(rawText).match(/[A-Za-z']+/g) || []).length;
    var typo = this.patcher ? this.patcher.typoRate(rawText) : 0;
    g = clamp(g - typo * 4, 0, 12);
    var w = this.alpha * Math.min(1, nw / 8);
    this.level = this.level * (1 - w) + g * w;
    return this.level;
  };

  /* Make a sentence fit the reader without announcing it. */
  SocraticTutorLoop.prototype.adapt = function (text) {
    var band = this.band(), t = String(text || ""), maxW = band === "low" ? 7 : (band === "mid" ? 12 : 22), k;
    if (band === "low") {
      for (k in SIMPLE) if (Object.prototype.hasOwnProperty.call(SIMPLE, k)) t = t.replace(new RegExp("\\b" + k + "\\b", "gi"), SIMPLE[k]);
    }
    var sents = t.match(/[^.!?]+[.!?]*/g) || [t], out = [], i, ws, j;
    for (i = 0; i < sents.length; i++) {
      sents[i] = sents[i].replace(/^\s+|\s+$/g, "");
      if (!sents[i]) continue;
      ws = sents[i].split(/\s+/);
      if (ws.length <= maxW + 3) { out.push(sents[i]); continue; }
      for (j = 0; j < ws.length; j += maxW) {
        var piece = ws.slice(j, j + maxW).join(" ");
        out.push(j + maxW < ws.length && !/[.!?,;:]$/.test(piece) ? piece + "..." : piece);
      }
    }
    return out.join(" ");
  };

  SocraticTutorLoop.prototype.detectConcept = function (text) {
    var low = String(text || "").toLowerCase(), id, c, i, best = null, bestN = 0;
    for (id in this.curriculum) {
      if (!Object.prototype.hasOwnProperty.call(this.curriculum, id)) continue;
      c = this.curriculum[id];
      var n = 0;
      for (i = 0; i < (c.keywords || []).length; i++) if (low.indexOf(c.keywords[i]) >= 0) n++;
      if (n > bestN) { bestN = n; best = id; }
    }
    return best;
  };

  SocraticTutorLoop.prototype._cstate = function (id) {
    if (!this.concepts[id]) this.concepts[id] = { attempts: 0, hints: 0, cleanWins: 0, mastered: false, lastError: null, sameError: 0, visuals: 0, analogy: false };
    return this.concepts[id];
  };

  SocraticTutorLoop.prototype._firstOpenPrereq = function (id) {
    var c = this.curriculum[id], i, p;
    for (i = 0; c && i < (c.prereqs || []).length; i++) {
      p = c.prereqs[i];
      if (this.curriculum[p] && !this._cstate(p).mastered) return p;
    }
    return null;
  };

  /* One turn. input: what the child typed. ctx: { concept, correct (true/false/null), error, expected, output }.
     Returns { reply, move, concept, patched, edits, visual, band? (only through debug()) }. */
  SocraticTutorLoop.prototype.respond = function (input, ctx) {
    ctx = ctx || {};
    var raw = str(input), norm = this.patcher ? this.patcher.normalize(raw) : { text: raw, edits: [], ambiguous: [] };
    this.observe(raw, norm.text);
    this.turns++;
    var id = ctx.concept || this.detectConcept(norm.text) || "print", c = this.curriculum[id] || this.curriculum.print || DEFAULT_CURRICULUM.print;
    var cs = this._cstate(id), move, text, confused = CONFUSED.test(norm.text), prereq = null, band = this.band(), tried = 0;

    if (ctx.correct === true) {
      cs.attempts = 0; cs.sameError = 0; cs.lastError = null;
      if (cs.hints === 0) cs.cleanWins++;
      if (cs.cleanWins >= 2) cs.mastered = true;
      move = "affirm";
      text = (cs.mastered ? "That works, and you did it on your own. " : "That works. ") + (c.extend || c.question);
    } else if (ctx.correct === false || ctx.error) {
      cs.attempts++;
      tried = cs.attempts;
      var err = str(ctx.error).slice(0, 60);
      if (err && err === cs.lastError) cs.sameError++; else cs.sameError = 1;
      cs.lastError = err || cs.lastError;
      prereq = (cs.attempts >= 4 || cs.sameError >= 3) ? this._firstOpenPrereq(id) : null;
      if (prereq) {
        move = "prereq";
        var pc = this.curriculum[prereq];
        text = "Let's try something smaller first. " + (pc.question || "");
        id = prereq; c = pc; cs = this._cstate(id);
      } else if (cs.attempts === 1) {
        move = "question";
        text = err ? "What did you expect to see, and what do you see instead? " + c.question : c.question;
      } else if (cs.attempts === 2) {
        move = "hint";
        text = (c.hints || [])[Math.min(cs.hints, (c.hints || []).length - 1)] || c.question; cs.hints++;
      } else if (cs.attempts === 3 && c.analogy) {
        move = "analogy"; cs.analogy = true;
        text = c.analogy;
      } else if (cs.hints < Math.min(this.maxHints, (c.hints || []).length)) {
        move = "hint";
        text = c.hints[cs.hints]; cs.hints++;
      } else {
        move = "worked-step";
        text = c.step ? "Here is one step to look at: " + c.step + " What do you notice?" : (c.question || "");
      }
    } else {
      move = confused ? (c.analogy ? "analogy" : "hint") : "question";
      text = move === "analogy" ? c.analogy : (move === "hint" ? ((c.hints || [])[0] || c.question) : c.question);
      if (move === "analogy") cs.analogy = true;
    }

    /* automatic visual aid */
    var visual = null;
    if (c.visual && cs.visuals < 3) {
      var trigger = null;
      if (confused && /\b(show me|picture|draw it)\b/i.test(norm.text)) trigger = "asked";
      else if (tried >= 2 && (move === "hint" || move === "analogy" || move === "prereq" || move === "worked-step")) trigger = "struggling";
      else if (band === "low" && (move === "hint" || move === "analogy")) trigger = "early-reader";
      else if (confused) trigger = "confused";
      if (trigger) { visual = { kind: c.visual.kind, spec: c.visual.spec, concept: id, trigger: trigger }; cs.visuals++; }
    }
    if (visual && this.visualHook) { try { this.visualHook(visual); } catch (eh) { /* ignore */ } }

    var reply = this.adapt(text);
    if (this.bus) {
      this.bus.set("concept", id).set("move", move).set("band", band);
      this.bus.emit("tutor:move", { move: move, concept: id, visual: !!visual });
    }
    var rec = { move: move, concept: id, attempts: cs.attempts, visual: !!visual };
    this.log.push(rec);
    return { reply: reply, move: move, concept: id, patched: norm.text, edits: norm.edits, ambiguous: norm.ambiguous, visual: visual, mastered: cs.mastered };
  };

  /* what a caller may show: no level, no band */
  SocraticTutorLoop.prototype.publicState = function () {
    var out = { turns: this.turns, concepts: {} }, k;
    for (k in this.concepts) if (Object.prototype.hasOwnProperty.call(this.concepts, k)) out.concepts[k] = { mastered: this.concepts[k].mastered, attempts: this.concepts[k].attempts };
    return out;
  };

  /* for tests and the teacher view only */
  SocraticTutorLoop.prototype.debug = function () {
    return { level: this.level, band: this.band(), turns: this.turns, concepts: this.concepts, log: this.log };
  };

  var API = {
    BltEntropyPatcher: BltEntropyPatcher,
    phoneticKey: phoneticKey,
    editDistance: editDistance,
    mineSandboxTraces: mineSandboxTraces,
    auditForRewardHacking: auditForRewardHacking,
    UniversalStateBus: UniversalStateBus,
    SocraticTutorLoop: SocraticTutorLoop,
    readingGrade: readingGrade,
    countSyllables: countSyllables,
    DEFAULT_CURRICULUM: DEFAULT_CURRICULUM,
    COMMANDS: COMMANDS,
    modules: function () { return { mdl: !!MDL, hdc: !!(HDC && HDC.HdcSpace), learnedIndex: !!LIDX, lockRing: !!LockRing }; }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSocratic = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
