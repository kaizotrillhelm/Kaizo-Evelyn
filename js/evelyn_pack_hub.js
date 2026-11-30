/* evelyn_pack_hub.js - One door for booster packs (.epack.json).
   A pack is plain JSON: records (shelf text), pairs (prompt/target training rows), fixes (a candidate
   function with known-good and known-bad calls) and edge cases (input/output examples).
   The hub:
     1. ingest(): exact-ID dedup, 128-bit SimHash near-duplicate dedup (hamming <= 10), and replaces[]
        (a pack or an item names the ids it supersedes; they are removed before the new item is checked).
     2. Fixes are verified with EvelynSandboxShield observe-then-enforce: the candidate must pass every
        good call and fail every bad call before it is kept. A fix given as source text in JSON is only
        compiled when opts.allowSourceFixes is true, and only after a safety scan (no eval, require,
        process, fetch, document, globalThis, cross-token splits such as "ev"+"al").
     3. MDL seal (EvelynMdl.filterTrainingRows): held-out bench tasks never enter the hub; a note that
        carries taskIds / faultsSaved must earn its bytes (EvelynMdl.shouldKeepNote).
     4. compileArtifacts(): fan-out to the code subword tokenizer, an EvelynLockRing .eshf shelf file,
        a ContinualEchoTrainer (ReplayBuffer + EWC) and an EvelynSynthCoder edge-case bank. A module
        that is not loaded gives a stub section ({ status: "stub" }) with the data it would have used.
   An ingest is atomic: the pack is staged, and the hub changes only when staging succeeded.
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

  var Shield = optional("./evelyn_sandbox_shield.js", "EvelynSandboxShield");
  var MDL = optional("./evelyn_mdl.js", "EvelynMdl");
  var LockRing = optional("./evelyn_lock_ring.js", "EvelynLockRing");
  var Subword = optional("./evelyn_subword.js", "EvelynSubword");
  var SynthMod = optional("./evelyn_synth_coder.js", "EvelynSynthCoder");

  var HAMMING_MAX = 10;
  var MAX_ITEMS = 5000;
  var MAX_TEXT = 20000;
  var KINDS = ["records", "pairs", "fixes", "edgeCases"];

  /* ---------- small helpers ---------- */
  function isArr(a) { return Object.prototype.toString.call(a) === "[object Array]"; }
  function str(x) { return x === undefined || x === null ? "" : String(x); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function mul32(a, b) {
    var aLo = a & 0xFFFF, aHi = (a >>> 16) & 0xFFFF, bLo = b & 0xFFFF, bHi = (b >>> 16) & 0xFFFF;
    return ((aLo * bLo) + (((aLo * bHi + aHi * bLo) & 0xFFFF) << 16)) >>> 0;
  }

  function hashTok(s, seed) {
    var h = seed >>> 0, i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xFF; h = mul32(h, 0x01000193); }
    return h >>> 0;
  }

  function popcnt32(v) {
    if (LockRing && LockRing.popcnt32) return LockRing.popcnt32(v);
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    v = (v + (v >>> 4)) & 0x0F0F0F0F;
    v = v + (v >>> 8); v = v + (v >>> 16);
    return v & 0x3F;
  }

  function words(text) { return String(text || "").toLowerCase().match(/[a-z0-9]+/g) || []; }

  /* 128-bit SimHash of a text as a Uint32Array(4); null when the text is too short to compare. */
  function simhash(text) {
    var toks = words(text), out = new Uint32Array(4);
    if (toks.length < 4) return null;
    if (LockRing && typeof LockRing.simhash128 === "function") { LockRing.simhash128(toks, out, 0); return out; }
    var seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35], acc = new Int32Array(128), i, b, w, h;
    for (i = 0; i < toks.length; i++) {
      for (w = 0; w < 4; w++) {
        h = hashTok(toks[i], seeds[w]);
        for (b = 0; b < 32; b++) acc[w * 32 + b] += ((h >>> b) & 1) ? 1 : -1;
      }
    }
    for (w = 0; w < 4; w++) {
      var word = 0;
      for (b = 0; b < 32; b++) if (acc[w * 32 + b] >= 0) word |= (1 << b);
      out[w] = word >>> 0;
    }
    return out;
  }

  function hamming(a, b) {
    var d = 0, i;
    for (i = 0; i < 4; i++) d += popcnt32((a[i] ^ b[i]) >>> 0);
    return d;
  }

  function crc32Text(s) {
    if (Shield && Shield.crcOfString) return Shield.crcOfString(s);
    var h = 2166136261 >>> 0, i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = mul32(h, 16777619); }
    return h >>> 0;
  }

  /* The text a record / pair / edge case is compared by. */
  function itemText(kind, it) {
    if (kind === "records") return str(it.topic) + " " + str(it.fullText !== undefined ? it.fullText : it.text);
    if (kind === "pairs") return str(it.prompt) + " " + str(it.target);
    if (kind === "edgeCases") return JSON.stringify([it.input, it.output]);
    return "";
  }

  /* ---------- safety scan for fixes given as source text ---------- */
  var DENY = ["eval", "function(", "require", "process", "child_process", "import(", "importscripts", "fetch", "xmlhttprequest",
    "websocket", "document", "window", "globalthis", "self.", "settimeout", "setinterval", "__proto__", "constructor", "prototype.constructor",
    "fs.", "module.", "exports"];

  function scanSource(src) {
    var s = String(src || "");
    if (s.length > 4000) return "source longer than 4000 characters";
    /* join "ev" + "al" style splits: drop quotes, plus signs and spaces, then look again */
    var flat = s.toLowerCase().replace(/["'`+\s]/g, "");
    var plain = s.toLowerCase().replace(/\s+/g, "");
    var i;
    for (i = 0; i < DENY.length; i++) {
      var d = DENY[i];
      if (flat.indexOf(d) >= 0 || plain.indexOf(d) >= 0) {
        /* the keyword "function" itself is allowed once, in lower case, as the first token of the candidate */
        if (d === "function(" && /^\(?function\(/.test(s.replace(/\s+/g, "")) && plain.split("function(").length === 2 && flat.split("function(").length === 2) continue;
        return "denied token: " + d;
      }
    }
    return null;
  }

  function compileSource(src) {
    var f = new Function("\"use strict\"; return (" + String(src) + ");");
    var fn = f();
    if (typeof fn !== "function") throw new Error("source is not a function");
    return fn;
  }

  /* ---------- the hub ---------- */
  function EvelynPackHub(opts) {
    opts = opts || {};
    this.hammingMax = opts.hammingMax !== undefined ? opts.hammingMax : HAMMING_MAX;
    this.allowSourceFixes = !!opts.allowSourceFixes;
    this.maxItems = opts.maxItems || MAX_ITEMS;
    this.heldOutIds = opts.heldOutIds || null;
    this.items = Object.create(null);     /* id -> { id, kind, item, packId, sig } */
    this.order = [];                      /* ids in ingest order */
    this.packs = Object.create(null);     /* packId -> { version, name, seal, counts } */
    this.fixFns = Object.create(null);    /* id -> enforced function */
    this.log = [];
  }

  EvelynPackHub.prototype.modules = function () {
    return {
      sandboxShield: !!Shield, mdl: !!MDL, lockRing: !!(LockRing && LockRing.buildEshfBuffer),
      subword: !!(Subword && Subword.CodeSubwordTokenizer), synthCoder: !!(SynthMod && SynthMod.EvelynSynthCoder)
    };
  };

  function stableId(packId, kind, it, idx) {
    if (it && it.id !== undefined && it.id !== null && String(it.id) !== "") return String(it.id);
    var base = kind === "fixes" ? str(it && it.name) + str(it && (it.candidateSource || it.source)) : itemText(kind, it || {});
    return packId + ":" + kind.charAt(0) + ":" + crc32Text(base + "|" + idx).toString(16);
  }

  /* observe-then-enforce one fix. Returns { ok, reason, fn, observe, shield }. */
  EvelynPackHub.prototype._verifyFix = function (packId, fix, id) {
    var cand = fix.candidate, orig = fix.original, srcErr, good = fix.good || fix.goodCases, bad = fix.bad || fix.badCases;
    if (typeof cand !== "function") {
      var src = fix.candidateSource || fix.source || (typeof cand === "string" ? cand : null);
      if (!src) return { ok: false, reason: "fix has no candidate" };
      if (!this.allowSourceFixes) return { ok: false, reason: "source fixes are off (allowSourceFixes)" };
      srcErr = scanSource(src);
      if (srcErr) return { ok: false, reason: srcErr };
      try { cand = compileSource(src); } catch (e1) { return { ok: false, reason: "compile: " + e1.message }; }
    }
    if (typeof orig !== "function" && (fix.originalSource || typeof orig === "string")) {
      var osrc = fix.originalSource || orig;
      if (this.allowSourceFixes && !scanSource(osrc)) { try { orig = compileSource(osrc); } catch (e2) { orig = null; } } else orig = null;
    }
    if (!isArr(good) || !good.length) return { ok: false, reason: "fix needs at least one known-good call" };
    if (!isArr(bad) || !bad.length) return { ok: false, reason: "fix needs at least one known-bad call" };

    var obs, enf, shieldUsed = false;
    if (Shield && Shield.SandboxShield) {
      shieldUsed = true;
      var sh = new Shield.SandboxShield({ policy: { name: packId + ":" + id, rules: [] }, fn: typeof orig === "function" ? orig : null });
      obs = sh.observe(cand, good, bad);
      enf = sh.enforce();
      if (!enf.ok) return { ok: false, reason: enf.reason, observe: obs, shield: true };
      return { ok: true, fn: enf.fn, observe: obs, shield: true, policyCrc: obs.policyCrc };
    }
    /* stub: the same rule without the shield module */
    var i, c, got, gf = 0, bo = 0;
    for (i = 0; i < good.length; i++) {
      c = good[i];
      try { got = cand.apply(null, c.args || []); if (!(typeof c.expect === "function" ? c.expect(got) : got === c.expect)) gf++; } catch (e3) { gf++; }
    }
    for (i = 0; i < bad.length; i++) {
      c = bad[i];
      try {
        got = cand.apply(null, c.args || []);
        if (c.expectFail) { if (!(typeof c.expectFail === "function" ? c.expectFail(got) : got === c.expectFail)) bo++; }
        else bo++;
      } catch (e4) { /* failed as it should */ }
    }
    obs = { goodFail: gf, badOk: bo, canEnforce: gf === 0 && bo === 0 };
    if (!obs.canEnforce) return { ok: false, reason: "observe did not clear; fix stays off", observe: obs, shield: shieldUsed };
    return { ok: true, fn: cand, observe: obs, shield: shieldUsed };
  };

  /* Ingest a pack object (already parsed). Atomic: the hub changes only if the whole pack was processed. */
  EvelynPackHub.prototype.ingest = function (pack, opts) {
    opts = opts || {};
    var report = {
      ok: false, packId: null, accepted: { records: 0, pairs: 0, fixes: 0, edgeCases: 0 },
      duplicates: [], replaced: [], rejected: [], sealed: { heldOut: 0, notes: 0 }, seal: null, error: null
    };
    if (!pack || typeof pack !== "object") { report.error = "pack is not an object"; return report; }
    if (pack.format !== undefined && pack.format !== "epack" && pack.format !== "epack1") { report.error = "unknown format " + pack.format; return report; }
    var packId = str(pack.id);
    if (!packId) { report.error = "pack needs an id"; return report; }
    report.packId = packId;
    var total = 0, ki;
    for (ki = 0; ki < KINDS.length; ki++) if (isArr(pack[KINDS[ki]])) total += pack[KINDS[ki]].length;
    if (total > this.maxItems) { report.error = "pack has " + total + " items; the limit is " + this.maxItems; return report; }

    /* staging copies */
    var stItems = Object.create(null), stOrder = [], removed = Object.create(null), stFix = Object.create(null), self = this;
    function live(id) {
      if (stItems[id]) return stItems[id];
      if (self.items[id] && !removed[id]) return self.items[id];
      return null;
    }
    function allIds() {
      var out = [], i;
      for (i = 0; i < self.order.length; i++) if (!removed[self.order[i]] && self.items[self.order[i]]) out.push(self.order[i]);
      for (i = 0; i < stOrder.length; i++) out.push(stOrder[i]);
      return out;
    }
    function doReplace(ids, byId) {
      var i, id;
      for (i = 0; i < (ids || []).length; i++) {
        id = String(ids[i]);
        if (stItems[id]) { delete stItems[id]; stOrder = stOrder.filter(function (x) { return x !== id; }); report.replaced.push(id); }
        else if (self.items[id] && !removed[id]) { removed[id] = true; report.replaced.push(id); }
      }
    }
    doReplace(pack.replaces, packId);

    var seenRows = [];   /* rows that survive the MDL seal, for the pack seal */
    var kind, list, idx, it, id, txt, sig, k, other, ho, prior;
    for (ki = 0; ki < KINDS.length; ki++) {
      kind = KINDS[ki];
      list = isArr(pack[kind]) ? pack[kind] : [];
      for (idx = 0; idx < list.length; idx++) {
        it = list[idx];
        if (!it || typeof it !== "object") { report.rejected.push({ id: null, kind: kind, reason: "not an object" }); continue; }
        id = stableId(packId, kind, it, idx);
        if (it.replaces) doReplace(isArr(it.replaces) ? it.replaces : [it.replaces], id);
        txt = itemText(kind, it);
        if (txt.length > MAX_TEXT) { report.rejected.push({ id: id, kind: kind, reason: "text too long" }); continue; }

        /* MDL seal: held-out bench tasks never enter */
        if (MDL && typeof MDL.filterTrainingRows === "function") {
          var rowProbe = { id: id, taskId: it.taskId, task: it.task, heldOut: it.heldOut };
          var kept = MDL.filterTrainingRows([rowProbe], this.heldOutIds ? { heldOutIds: this.heldOutIds } : undefined);
          if (!kept.length) { report.sealed.heldOut++; report.rejected.push({ id: id, kind: kind, reason: "held-out task (MDL seal)" }); continue; }
          /* a harvested note must earn its bytes */
          if (kind === "records" && (it.taskIds || it.faultsSaved !== undefined) && typeof MDL.shouldKeepNote === "function") {
            var nd = MDL.shouldKeepNote({ text: txt, taskIds: it.taskIds, faultsSaved: it.faultsSaved, sourceTaskId: it.sourceTaskId });
            if (!nd.keep) { report.sealed.notes++; report.rejected.push({ id: id, kind: kind, reason: "MDL: " + nd.reason }); continue; }
          }
        }

        /* exact-id dedup */
        prior = live(id);
        if (prior) { report.duplicates.push({ id: id, kind: kind, reason: "id", of: id }); continue; }

        /* near-duplicate dedup */
        sig = null;
        if (kind !== "fixes") {
          sig = simhash(txt);
          if (sig) {
            var all = allIds(), dupOf = null, dist = 0, j;
            for (j = 0; j < all.length; j++) {
              other = live(all[j]);
              if (!other || !other.sig || other.kind !== kind) continue;
              dist = hamming(sig, other.sig);
              if (dist <= this.hammingMax) { dupOf = other.id; break; }
            }
            if (dupOf !== null) { report.duplicates.push({ id: id, kind: kind, reason: "simhash", of: dupOf, hamming: dist }); continue; }
          }
        }

        /* fixes: observe-then-enforce */
        if (kind === "fixes") {
          var v = this._verifyFix(packId, it, id);
          if (!v.ok) { report.rejected.push({ id: id, kind: kind, reason: v.reason, observe: v.observe || null }); continue; }
          stFix[id] = v.fn;
          it = { id: id, name: it.name || id, replaces: it.replaces || null, observe: v.observe, policyCrc: v.policyCrc || null,
                 source: str(it.candidateSource || it.source || (typeof it.candidate === "string" ? it.candidate : "")) };
        }

        stItems[id] = { id: id, kind: kind, item: it, packId: packId, sig: sig };
        stOrder.push(id);
        report.accepted[kind]++;
        seenRows.push(id + "|" + crc32Text(txt || str(it.name)));
      }
    }

    /* commit */
    var i2;
    for (i2 = 0; i2 < this.order.length; i2++) {
      if (removed[this.order[i2]]) { delete this.items[this.order[i2]]; delete this.fixFns[this.order[i2]]; }
    }
    this.order = this.order.filter(function (x) { return !removed[x]; });
    for (i2 = 0; i2 < stOrder.length; i2++) {
      this.items[stOrder[i2]] = stItems[stOrder[i2]];
      this.order.push(stOrder[i2]);
      if (stFix[stOrder[i2]]) this.fixFns[stOrder[i2]] = stFix[stOrder[i2]];
    }
    report.seal = {
      crc: crc32Text(seenRows.join("\n")), kept: stOrder.length, heldOutDropped: report.sealed.heldOut,
      mdlBytes: MDL && MDL.descriptionCost ? MDL.descriptionCost(seenRows.join("\n")) : seenRows.join("\n").length,
      mdl: !!MDL, shield: !!Shield
    };
    this.packs[packId] = { version: pack.version !== undefined ? pack.version : 1, name: str(pack.name), seal: report.seal, counts: report.accepted };
    this.log.push({ packId: packId, accepted: report.accepted, duplicates: report.duplicates.length, replaced: report.replaced.length, rejected: report.rejected.length });
    report.ok = true;
    return report;
  };

  EvelynPackHub.prototype.ingestJSON = function (text, opts) {
    var pack;
    try { pack = JSON.parse(String(text)); } catch (e) { return { ok: false, packId: null, error: "bad JSON: " + e.message, accepted: {}, duplicates: [], replaced: [], rejected: [], sealed: {}, seal: null }; }
    return this.ingest(pack, opts);
  };

  EvelynPackHub.prototype.list = function (kind) {
    var out = [], i, e;
    for (i = 0; i < this.order.length; i++) {
      e = this.items[this.order[i]];
      if (e && (!kind || e.kind === kind)) out.push(e.item);
    }
    return out;
  };

  EvelynPackHub.prototype.has = function (id) { return !!this.items[String(id)]; };

  EvelynPackHub.prototype.getFix = function (id) { return this.fixFns[String(id)] || null; };

  EvelynPackHub.prototype.stats = function () {
    var c = { records: 0, pairs: 0, fixes: 0, edgeCases: 0 }, i, e, n = 0;
    for (i = 0; i < this.order.length; i++) { e = this.items[this.order[i]]; if (e) { c[e.kind]++; n++; } }
    return { items: n, byKind: c, packs: this.packs, modules: this.modules() };
  };

  /* Plain-data snapshot (functions are not saved; fixes keep their source text so they can be re-verified). */
  EvelynPackHub.prototype.exportState = function () {
    var out = { format: "epack-hub1", packs: this.packs, items: [] }, i, e;
    for (i = 0; i < this.order.length; i++) {
      e = this.items[this.order[i]];
      if (e) out.items.push({ id: e.id, kind: e.kind, packId: e.packId, item: e.item });
    }
    return out;
  };

  /* ---------- fan-out ---------- */
  function recordsOf(hub, shelfName) {
    var out = [], recs = hub.list("records"), i, r;
    for (i = 0; i < recs.length; i++) {
      r = recs[i];
      var body = r.fullText !== undefined ? r.fullText : r.text;
      if (!body) continue;
      out.push({ shelf: r.shelf || shelfName || "packs", topic: str(r.topic) || str(body).split(/\s+/).slice(0, 4).join(" "), fullText: str(body) });
    }
    return out;
  }

  function pairsOf(hub, recs) {
    var out = [], ps = hub.list("pairs"), i;
    for (i = 0; i < ps.length; i++) {
      if (ps[i].prompt === undefined || ps[i].target === undefined) continue;
      var row = { prompt: str(ps[i].prompt), target: str(ps[i].target) };
      if (ps[i].heads) row.heads = ps[i].heads;
      if (ps[i].hard) row.hard = true;
      out.push(row);
    }
    if (LockRing && typeof LockRing.pairsFromRecords === "function") {
      var rp = LockRing.pairsFromRecords(recs, 200);
      for (i = 0; i < rp.length; i++) out.push(rp[i]);
    }
    if (MDL && typeof MDL.filterTrainingRows === "function") out = MDL.filterTrainingRows(out);
    return out;
  }

  /* opts: { shelf, targetVocab, trainer (ContinualEchoTrainer), trainOpts, synth (EvelynSynthCoder), synthesize, bookId } */
  EvelynPackHub.prototype.compileArtifacts = function (opts) {
    opts = opts || {};
    var out = { tokenizer: null, eshf: null, trainer: null, synth: null, modules: this.modules() };
    var recs = recordsOf(this, opts.shelf), pairs = pairsOf(this, recs), edges = this.list("edgeCases"), i;

    /* tokenizer */
    if (Subword && Subword.CodeSubwordTokenizer) {
      try {
        var tk = opts.tokenizer || new Subword.CodeSubwordTokenizer();
        var texts = [];
        for (i = 0; i < recs.length; i++) texts.push(recs[i].topic + " " + recs[i].fullText);
        for (i = 0; i < pairs.length; i++) texts.push(pairs[i].prompt + " " + pairs[i].target);
        var tr = texts.length ? tk.trainFromCorpus(texts, opts.targetVocab || 512) : { vocabSize: tk.vocab.length, charsPerToken: 0 };
        out.tokenizer = { status: "ok", vocabSize: tr.vocabSize, charsPerToken: tr.charsPerToken, tokenizer: tk, json: tk.toJSON() };
      } catch (e1) { out.tokenizer = { status: "error", reason: e1.message }; }
    } else out.tokenizer = { status: "stub", reason: "evelyn_subword.js not loaded", texts: recs.length + pairs.length };

    /* .eshf shelf */
    if (LockRing && typeof LockRing.buildEshfBuffer === "function") {
      if (!recs.length) out.eshf = { status: "empty", entries: 0, bytes: null };
      else {
        try {
          var bytes = LockRing.buildEshfBuffer(recs);
          out.eshf = { status: "ok", entries: recs.length, bytes: bytes, byteLength: bytes.length };
        } catch (e2) { out.eshf = { status: "error", reason: e2.message }; }
      }
    } else out.eshf = { status: "stub", reason: "evelyn_lock_ring.js not loaded", records: recs };

    /* continual trainer */
    if (opts.trainer && typeof opts.trainer.learnBook === "function") {
      try {
        var res = opts.trainer.learnBook(opts.bookId || "pack-hub", pairs, opts.trainOpts || { epochs: 2 });
        out.trainer = { status: "ok", pairs: pairs.length, epochs: res.history.length, last: res.history[res.history.length - 1] || null, binary: res.binary };
      } catch (e3) { out.trainer = { status: "error", reason: e3.message, pairs: pairs.length }; }
    } else out.trainer = { status: "stub", reason: opts.trainer ? "trainer has no learnBook" : "no ContinualEchoTrainer passed", pairs: pairs };

    /* synth coder edge-case bank */
    var bank = [];
    for (i = 0; i < edges.length; i++) if (edges[i].input !== undefined && edges[i].output !== undefined) bank.push({ input: edges[i].input, output: edges[i].output });
    var synth = opts.synth || null;
    if (!synth && SynthMod && SynthMod.EvelynSynthCoder && opts.synthesize) synth = new SynthMod.EvelynSynthCoder({ seed: 2026 });
    if (synth && typeof synth.synthesizeProgram === "function") {
      if (opts.synthesize && bank.length) {
        try {
          var sp = synth.synthesizeProgram(bank, { maxDepth: 4, maxExpansions: 4000 });
          out.synth = { status: "ok", bank: bank, found: !!sp.found, code: sp.code || null, explored: sp.explored };
        } catch (e4) { out.synth = { status: "error", reason: e4.message, bank: bank }; }
      } else out.synth = { status: "ok", bank: bank, found: false, code: null, note: "bank kept; pass synthesize:true to search" };
    } else out.synth = { status: "stub", reason: SynthMod && SynthMod.EvelynSynthCoder ? "no synth coder passed" : "evelyn_synth_coder.js not loaded", bank: bank };

    return out;
  };

  var API = {
    EvelynPackHub: EvelynPackHub,
    simhash: simhash,
    hamming: hamming,
    scanSource: scanSource,
    HAMMING_MAX: HAMMING_MAX
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPackHub = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
