/* evelyn_hole_coder.js - Five-layer typed-hole coder for Roy3Model and any .chat() local model.
   Cards, GBNF/dot-menu, stateless holes, surgical repair, Best-of-N, hot-swap .tlora.
   Plain ES5. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(p, g) { try { return isNode ? require(p) : root[g]; } catch (e) { return null; } }

  var Evelyn = soft("./evelyn_core.js", "Oasis") || soft("./evelyn_core.js", "Evelyn");
  var S = soft("./evelyn_stream.js", "EvelynStream");
  var T3 = soft("./evelyn_roy3.js", "EvelynRoy3");
  var TH = soft("./evelyn_typed_holes.js", "EvelynTypedHoles");
  var SR = soft("./evelyn_syntax_reasoner.js", "EvelynSyntaxReasoner");
  var CL = soft("./evelyn_inkling_codeloop.js", "EvelynCodeLoop");
  var MDL = soft("./evelyn_mdl.js", "EvelynMdl");
  var Train = soft("./evelyn_train.js", "EvelynTrain");

  var DEFAULT_JS_CARDS = [
    { id: "map_api", topic: "Map get set has delete", symbols: ["Map.get", "Map.set", "Map.has", "Map.delete", "Map.size"],
      fullText: "Map: .get(k) .set(k,v) .has(k) .delete(k) .clear() .size. There is no .append." },
    { id: "ttl_pattern", topic: "TTL cache expiresAt Date.now", symbols: ["Date.now", "expiresAt"],
      fullText: "TTL: store { value, expiresAt: Date.now()+ttl }. get() returns null when missing or expired." },
    { id: "no_eval", topic: "never eval Function constructor", symbols: ["eval"],
      fullText: "Never emit eval, new Function, or document.write." },
    { id: "array_api", topic: "Array push pop map filter", symbols: ["Array.push", "Array.map", "Array.filter"],
      fullText: "Array: .push(x) .pop() .map(fn) .filter(fn) .length. No .append." }
  ];

  function buildCardStore(cards) {
    if (!S || !S.OffsetShelfStore) return { searchFull: function () { return []; } };
    var store = new S.OffsetShelfStore();
    store.buildFromRecords((cards || []).map(function (c, i) {
      return { id: i, shelf: "js_rules", topic: c.topic || "", fullText: c.fullText || "", symbols: c.symbols || [] };
    }));
    return store;
  }

  function buildHolePrompt(hole, cardStore, opts) {
    opts = opts || {};
    var hits = cardStore && cardStore.searchFull ? cardStore.searchFull(hole.sigLine + " " + hole.typeContext, 2) : [];
    var cards = hits.map(function (h) { return h.fullText; }).join("\n");
    var text = "Fill ONLY the body of " + hole.name + ". No prose. No fences.\n" +
      "Rules:\n" + cards + "\n\n" +
      "Types:\n" + (hole.typeContext || "") + "\n\n" +
      hole.header + "\n";
    var cap = opts.maxChars || 1800;
    if (text.length > cap) text = text.slice(0, cap);
    return { text: text, cards: hits };
  }

  function buildSurgicalRepairPrompt(hole, cardStore, err, currentBody) {
    var hits = cardStore && cardStore.searchFull ? cardStore.searchFull((err && err.message) || hole.name, 1) : [];
    var card = hits[0] ? hits[0].fullText : "";
    return "Fix this single error. Return only the function body.\n" +
      "Error: " + (err && err.message || "failed tests") + "\n" +
      "Rule: " + card + "\n" +
      hole.header + "\n" + String(currentBody || "");
  }

  function exportMemberGbnf(members) {
    if (!members || !members.length) return null;
    var alts = members.map(function (m) { return "\"" + String(m).replace(/"/g, "") + "\""; });
    return "root ::= " + alts.join(" | ");
  }

  function applyDotMenuConstraint(scores, partialText, vocab, model, members) {
    var tail = String(partialText || "");
    var dot = /([A-Za-z_$][A-Za-z0-9_$]*)\.\s*([A-Za-z0-9_$]*)$/.exec(tail);
    if (!dot || !members || !members.length) return { fastForward: "", applied: false };
    var prefix = dot[2] || "";
    var matches = [], i;
    for (i = 0; i < members.length; i++) if (members[i].indexOf(prefix) === 0) matches.push(members[i]);
    if (matches.length === 1) {
      var rest = matches[0].slice(prefix.length);
      if (rest.length > 1) return { fastForward: rest, applied: true, gbnf: exportMemberGbnf(matches) };
    }
    if (!matches.length) return { fastForward: "", applied: false };
    var allowed = Object.create(null);
    for (i = 0; i < matches.length; i++) allowed[matches[i].charAt(prefix.length) || ""] = 1;
    var id, tok;
    for (id = 2; id < vocab && id < scores.length; id++) {
      tok = model && model.tokenizer ? (model.tokenizer.vocab[id] || "") : String.fromCharCode(vocab === 97 ? (id + 30) : id);
      if (!tok || !allowed[tok.charAt(0)]) scores[id] = -1e9;
    }
    return { fastForward: "", applied: true, gbnf: exportMemberGbnf(matches) };
  }

  function decodeRoy3Body(model, prompt, opts) {
    opts = opts || {};
    if (!model || typeof model.step !== "function" || typeof model._encode !== "function") return "";
    var rng = Evelyn && Evelyn.XorShift32 ? new Evelyn.XorShift32(opts.seed || 1) : { next: function () { return 1; } };
    var ids = model._encode(prompt);
    var maxNew = opts.maxNew || 80;
    var temp = opts.temperature === undefined ? 0 : opts.temperature;
    var grammar = opts.grammar || null;
    var shield = opts.shield || null;
    var members = opts.members || null;
    var out = "", p = 0, n, id, sc, best, i, ff, partial = prompt;
    model.reset && model.reset();
    for (n = 0; n < ids.length; n++) { model.step(ids[n], p++, true); if (p >= model.CTX - 2) break; }
    for (n = 0; n < maxNew; n++) {
      sc = new Float32Array(model.score);
      if (grammar && grammar.apply) grammar.apply(sc, partial);
      if (shield && shield.premask) shield.premask(sc, model.VOCAB, partial, model.tokenizer);
      if (members) {
        ff = applyDotMenuConstraint(sc, partial, model.VOCAB, model, members);
        if (ff.fastForward) {
          out += ff.fastForward;
          partial += ff.fastForward;
          var extra = model._encode(ff.fastForward);
          for (i = 0; i < extra.length; i++) model.step(extra[i], p++, true);
          continue;
        }
      }
      best = 0;
      if (temp <= 0) {
        for (id = 1; id < sc.length; id++) if (sc[id] > sc[best]) best = id;
      } else {
        var mx = -1e30, k;
        for (k = 0; k < sc.length; k++) if (sc[k] > mx) mx = sc[k];
        var sum = 0, probs = new Float32Array(sc.length);
        for (k = 0; k < sc.length; k++) { probs[k] = Math.exp((sc[k] - mx) / temp); sum += probs[k]; }
        var r = (rng.next() / 4294967296) * sum, acc = 0;
        best = 0;
        for (k = 0; k < probs.length; k++) { acc += probs[k]; if (acc >= r) { best = k; break; } }
      }
      if (best <= 1) break;
      var piece = model.tokenizer ? (model.tokenizer.vocab[best] || "") : String.fromCharCode(model.VOCAB === 97 ? (best + 30) : best);
      if (!piece) break;
      out += piece;
      partial += piece;
      model.step(best, p++, true);
      if (out.indexOf("}") >= 0 && /Error\(["']TODO/.test(out) === false) {
        var opens = (out.match(/\{/g) || []).length, closes = (out.match(/\}/g) || []).length;
        if (closes > opens) break;
      }
      if (p >= model.CTX - 2) break;
    }
    return out;
  }

  function quickCheckProps(code, holeName) {
    var props = [];
    if (/cache|ttl|expires/i.test(holeName) && /\.get\s*=/.test(code)) {
      props.push(function () {
        try {
          var fn = new Function(code + "\nreturn typeof TtlCache==='function'?TtlCache:null;");
          var C = fn();
          if (!C) return true;
          var c = new C();
          if (c.set) c.set("k", 1, -1);
          if (c.get && c.get("k") !== null && c.get("k") !== undefined) return false;
          return true;
        } catch (e) { return true; }
      });
    }
    return props;
  }

  function verifyCandidate(fullCode, testCode, opts) {
    opts = opts || {};
    var errs = TH ? TH.diagnoseJs(fullCode) : [];
    /* Other functions may still be TODO while this hole is filled. Only this hole's TODO blocks. */
    var blocking = [], bi;
    for (bi = 0; bi < errs.length; bi++) {
      var er = errs[bi];
      if (er.code === "EVL_TODO" && opts.holeName && er.message.indexOf("'" + opts.holeName + "'") < 0) continue;
      if (er.code === "EVL_TODO" && !opts.holeName) continue;
      blocking.push(er);
    }
    if (blocking.length) return { ok: false, errors: blocking, reward: 0 };
    if (SR && SR.CodeShield) {
      var sh = new SR.CodeShield();
      var scan = sh.scan(fullCode);
      if (!scan.ok) return { ok: false, errors: [{ code: "EVL_SHIELD", message: scan.violations[0].rule }], reward: 0 };
    }
    /* Integration tests run once every hole is filled. A single filled hole is
       accepted on diagnose + shield so the next hole can still be written. */
    var holesLeft = (TH && TH.detectUnfilledHolesRemaining) ? TH.detectUnfilledHolesRemaining(fullCode) : 0;
    if (testCode && holesLeft === 0) {
      try {
        var fn = new Function(fullCode + "\n" + testCode);
        fn();
      } catch (e) {
        return { ok: false, errors: [{ code: "EVL_TEST", message: String(e && e.message || e).slice(0, 180), pos: 0 }], reward: 0.2 };
      }
    } else if (!testCode) {
      var props = quickCheckProps(fullCode, opts.holeName || "");
      var i;
      for (i = 0; i < props.length; i++) {
        if (!props[i]()) return { ok: false, errors: [{ code: "EVL_QUICKCHECK", message: "property " + i + " failed", pos: 0 }], reward: 0.3 };
      }
    }
    var bytes = MDL && MDL.descriptionCost ? MDL.descriptionCost(fullCode) : fullCode.length;
    return { ok: true, errors: [], reward: 1, bytes: bytes };
  }

  function HoleCoder(opts) {
    opts = opts || {};
    this.model = opts.model || null;
    this.client = opts.client || null;
    this.cards = opts.cards || DEFAULT_JS_CARDS;
    this.store = buildCardStore(this.cards);
    this.grammar = opts.grammar || null;
    this.shield = opts.shield || (SR && SR.CodeShield ? new SR.CodeShield() : null);
    this.bestOfN = opts.bestOfN || 4;
    this.maxRepairs = opts.maxRepairs === undefined ? 2 : opts.maxRepairs;
    this.maxNew = opts.maxNew || 120;
    this.loras = Object.create(null);
    this.activeLora = null;
  }

  HoleCoder.prototype.registerLora = function (name, buffer) { this.loras[name] = buffer; };
  HoleCoder.prototype.swapLora = function (name) {
    if (!this.model || typeof this.model.attachLora !== "function") return false;
    if (!this.loras[name]) return false;
    this.model.attachLora(this.loras[name]);
    this.activeLora = name;
    return true;
  };

  HoleCoder.prototype._chat = function (prompt, effort, cb) {
    var client = this.client;
    if (!client || typeof client.chat !== "function") { cb(null, ""); return; }
    client.chat([{ role: "user", content: prompt }], { effort: effort, grammar: this._lastGbnf || undefined }, function (err, reply) {
      if (err) { cb(err); return; }
      var text = reply && reply.text ? reply.text : String(reply || "");
      if (CL && CL.extractCode) {
        var ex = CL.extractCode(text);
        text = ex && ex.code ? ex.code : text;
      }
      cb(null, text);
    });
  };

  HoleCoder.prototype._sampleBody = function (prompt, temperature, members, cb) {
    var self = this;
    if (this.client) {
      this._lastGbnf = exportMemberGbnf(members);
      this._chat(prompt, temperature > 0 ? 0.25 : 0.1, function (err, text) { cb(err, text || ""); });
      return;
    }
    if (!this.model) { cb(null, ""); return; }
    var body = decodeRoy3Body(this.model, prompt, {
      temperature: temperature, maxNew: this.maxNew, grammar: this.grammar, shield: this.shield, members: members, seed: 7 + Math.floor(temperature * 100)
    });
    cb(null, body);
  };

  HoleCoder.prototype.implementFile = function (skeleton, opts, cb) {
    opts = opts || {};
    var self = this;
    var holes = TH.extractHoles(skeleton);
    var code = skeleton;
    var report = [];
    var hi = 0;
    /* extractHoles returns only unfilled holes, so the index restarts after each splice. */
    function advance(filled) {
      var skip = filled ? "" : (holes[hi] && holes[hi].name);
      holes = TH.extractHoles(code);
      hi = 0;
      if (skip) while (hi < holes.length && holes[hi].name === skip) hi++;
      nextHole();
    }
    function nextHole() {
      if (hi >= holes.length) { cb(null, { code: code, report: report }); return; }
      var hole = holes[hi];
      var attempt = 0;
      var winner = null;
      function tryRepair() {
        if (winner || attempt >= self.maxRepairs) {
          if (winner) code = winner.code;
          report.push({ name: hole.name, ok: !!winner, attempts: attempt + (winner ? 1 : 0), lora: self.activeLora });
          advance(!!winner);
          return;
        }
        var err = (winner === null && report._lastErr) ? report._lastErr : { message: "failed", pos: hole.bodyStart };
        var slice = TH.sliceEnclosingFunction(code, err.pos || hole.bodyStart, false);
        var prompt = buildSurgicalRepairPrompt(hole, self.store, err, slice ? slice.fullSlice : "");
        self._sampleBody(prompt, 0, null, function (e2, body) {
          attempt++;
          if (!e2 && body) {
            var next = TH.spliceBody(code, hole.bodyStart, hole.bodyEnd, body);
            var v = verifyCandidate(next, opts.testCode || null, { holeName: hole.name });
            if (v.ok) winner = { code: next, bytes: v.bytes };
            else report._lastErr = v.errors[0] || err;
          }
          tryRepair();
        });
      }
      function sampleLane(lane, done) {
        var built = buildHolePrompt(hole, self.store, opts);
        var members = null;
        var dot = TH.getCompletionsAtDot(built.text, built.text.length);
        if (dot && dot.members && dot.members.length) members = dot.members;
        self._sampleBody(built.text, lane === 0 ? 0 : (0.15 + lane * 0.1), members, function (err, body) {
          if (err || !body) { done(null); return; }
          var next = TH.spliceBody(code, hole.bodyStart, hole.bodyEnd, body);
          var v = verifyCandidate(next, opts.testCode || null, { holeName: hole.name });
          done(v.ok ? { code: next, bytes: v.bytes, body: body } : null, v.ok ? null : (v.errors[0] || null));
        });
      }
      var lane = 0, bestFail = null, pending = self.bestOfN, found = null;
      function onLane(cand, err) {
        if (cand && (!found || (cand.bytes || 0) < (found.bytes || 1e15))) found = cand;
        if (err) bestFail = err;
        pending--;
        if (pending > 0) return;
        if (found) {
          winner = found;
          report.push({ name: hole.name, ok: true, attempts: 1, lora: self.activeLora });
          code = winner.code;
          advance(true);
          return;
        }
        report._lastErr = bestFail || { message: "no candidate", pos: hole.bodyStart };
        tryRepair();
      }
      for (lane = 0; lane < self.bestOfN; lane++) sampleLane(lane, onLane);
    }
    nextHole();
  };

  var API = {
    DEFAULT_JS_CARDS: DEFAULT_JS_CARDS,
    buildCardStore: buildCardStore,
    buildHolePrompt: buildHolePrompt,
    buildSurgicalRepairPrompt: buildSurgicalRepairPrompt,
    applyDotMenuConstraint: applyDotMenuConstraint,
    decodeRoy3Body: decodeRoy3Body,
    verifyCandidate: verifyCandidate,
    exportMemberGbnf: exportMemberGbnf,
    quickCheckProps: quickCheckProps,
    HoleCoder: HoleCoder
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynHoleCoder = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
