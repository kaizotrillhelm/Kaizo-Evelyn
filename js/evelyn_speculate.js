/* evelyn_speculate.js - Speedup #8: Speculative drafting & shelf-copy acceleration for 0.5B/Inkling LLMs,
   plus 4-way interleaved single-core MLP BitShelfIndex scanner.
   Plain ES5, zero dependencies, works in browser (file://) AND Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;

  /* 1. Format ManualForge hits cleanly for llama-server --lookup-cache-dynamic (prompt-lookup speculation).
        Putting exact signatures & code blocks verbatim near the end of the user prompt maximizes n-gram copy hits! */
  function buildLookupFriendlyPrompt(systemRules, hits, task) {
    var verbatim = [], i;
    for (i = 0; i < (hits || []).length; i++) {
      verbatim.push("[" + hits[i].shelf + "#" + hits[i].id + "]\n" + hits[i].fullText);
    }
    return [
      { role: "system", content: systemRules || "Use the exact verified API signatures below. Reply with code in one fenced block." },
      { role: "user", content: (verbatim.length ? ("VERIFIED REFERENCE (copy exact API names & signatures):\n" + verbatim.join("\n\n") + "\n\n") : "") + "TASK:\n" + task }
    ];
  }

  /* 1b. PromptLookupProposer: zero-model n-gram match of the trailing N tokens/chars against
        earlier prompt or shelf text; proposes the verbatim continuation (Atomic Engine
        LLAMA_EXPERIMENTAL_INKLING_PROMPT_LOOKUP=1). Falls back to null when no match. */
  function PromptLookupProposer(opts) {
    opts = opts || {};
    this.nGram = opts.nGram || 32;
    this.minMatch = opts.minMatch || 8;
    this.maxPropose = opts.maxPropose || 32;
    this.corpus = String(opts.corpus || "");
    this.stats = { hits: 0, misses: 0, proposed: 0 };
  }
  PromptLookupProposer.prototype.setCorpus = function (text) {
    this.corpus = String(text || "");
  };
  PromptLookupProposer.prototype.append = function (text) {
    this.corpus += String(text || "");
  };
  /* Match the trailing needle of prefix against earlier occurrences in corpus+prefix and
     return the verbatim continuation (up to maxPropose chars), or "". */
  function SuffixIndex(text) {
    this.text = String(text || "");
    this.step = 16;
    this.map = Object.create(null);
    var i, key;
    for (i = 0; i + 8 < this.text.length; i += this.step) {
      key = this.text.slice(i, i + 8);
      if (this.map[key] === undefined) this.map[key] = i;
    }
  }
  SuffixIndex.prototype.find = function (needle) {
    var key = String(needle || "").slice(0, 8);
    if (key.length < 4 || this.map[key] === undefined) return -1;
    return this.map[key];
  };

  PromptLookupProposer.prototype.propose = function (prefix) {
    prefix = String(prefix || "");
    var hay = this.corpus + prefix;
    var n = Math.min(this.nGram, prefix.length);
    if (n < this.minMatch) { this.stats.misses++; return ""; }
    var needle = prefix.slice(prefix.length - n);
    /* Search earlier than the trailing needle itself. */
    var searchEnd = hay.length - n;
    if (!this._suffix || this._suffix.text !== this.corpus) this._suffix = new SuffixIndex(this.corpus);
    var seeded = this._suffix.find(needle);
    var idx = seeded >= 0 ? seeded : hay.lastIndexOf(needle, searchEnd - 1);
    if (idx < 0) {
      /* Try shorter needles down to minMatch. */
      var tryN;
      for (tryN = n - 1; tryN >= this.minMatch; tryN--) {
        needle = prefix.slice(prefix.length - tryN);
        idx = hay.lastIndexOf(needle, hay.length - tryN - 1);
        if (idx >= 0) { n = tryN; break; }
      }
    }
    if (idx < 0) { this.stats.misses++; return ""; }
    var cont = hay.slice(idx + n, idx + n + this.maxPropose);
    if (!cont) { this.stats.misses++; return ""; }
    this.stats.hits++;
    this.stats.proposed += cont.length;
    return cont;
  };

  /* 1b2. SelfSpeculativeMTP / BLT-S zero-FLOP drafting: an n-gram table (default 4-gram: three characters of
        context, one predicted) learned online from the corpus, the prompt and every verified output.
        A draft is a chain of table lookups: no matrix product, no model call. The chain stops at the first
        context that is unseen, seen fewer than minCount times, or whose best next character holds less
        than minConf of the counts, so a draft is short and sure rather than long and wrong. */
  function SelfSpeculativeMTP(opts) {
    opts = opts || {};
    this.n = Math.max(2, opts.n || 4);
    this.minCount = opts.minCount || 2;
    this.minConf = opts.minConf !== undefined ? opts.minConf : 0.6;
    this.maxPropose = opts.maxPropose || 16;
    this.maxContexts = opts.maxContexts || 200000;
    this.table = Object.create(null);
    this.contexts = 0;
    this.stats = { learned: 0, proposed: 0, drafts: 0, misses: 0, matched: 0 };
    if (opts.corpus) this.learn(opts.corpus);
  }
  SelfSpeculativeMTP.prototype.size = function () { return this.contexts; };
  SelfSpeculativeMTP.prototype.learn = function (text) {
    text = String(text || "");
    var w = this.n - 1, i, ctx, ch, e, c;
    for (i = w; i < text.length; i++) {
      ctx = text.substr(i - w, w);
      ch = text.charAt(i);
      e = this.table[ctx];
      if (!e) {
        if (this.contexts >= this.maxContexts) continue;
        e = this.table[ctx] = { c: Object.create(null), total: 0, top: "", topCount: 0 };
        this.contexts++;
      }
      c = (e.c[ch] || 0) + 1;
      e.c[ch] = c;
      e.total++;
      if (c > e.topCount) { e.topCount = c; e.top = ch; }
      this.stats.learned++;
    }
    return this;
  };
  /* The next up to k characters after prefix, or "" when the table is not sure. */
  SelfSpeculativeMTP.prototype.propose = function (prefix, k) {
    prefix = String(prefix || "");
    var w = this.n - 1, lim = Math.min(k || this.maxPropose, this.maxPropose), out = "", ctx, e;
    if (prefix.length < w) { this.stats.misses++; return ""; }
    ctx = prefix.slice(prefix.length - w);
    while (out.length < lim) {
      e = this.table[ctx];
      if (!e || e.total < this.minCount || (e.topCount / e.total) < this.minConf) break;
      out += e.top;
      ctx = (ctx + e.top).slice(-w);
    }
    if (!out) { this.stats.misses++; return ""; }
    this.stats.drafts++;
    this.stats.proposed += out.length;
    return out;
  };

  /* 1c. AdaptiveDraftDepth: DFLASH2_ADAPTIVE + DFLASH2_TIMED_COST math.
        Tracks per-position acceptance probability with draft margin confidence, maintains a
        rolling 32-round online fit of extra-row verification cost (prior 0.5, clamp stalled spikes),
        picks expected-best contiguous prefix length 0..maxK, probes full depth every 8th round. */
  function AdaptiveDraftDepth(opts) {
    opts = opts || {};
    this.maxK = opts.maxK || 8;
    this.priorCost = opts.priorCost !== undefined ? opts.priorCost : 0.5;
    this.window = opts.window || 32;
    this.probeEvery = opts.probeEvery || 8;
    this.acceptHist = [];   /* per-round: array of 0/1 per position */
    this.costHist = [];     /* extra-row verification cost samples */
    this.rounds = 0;
    this.posAccept = [];    /* smoothed P(accept at position i) */
    var i;
    for (i = 0; i <= this.maxK; i++) this.posAccept[i] = 0.5;
  }
  AdaptiveDraftDepth.prototype._meanCost = function () {
    if (!this.costHist.length) return this.priorCost;
    var s = 0, i;
    for (i = 0; i < this.costHist.length; i++) s += this.costHist[i];
    return s / this.costHist.length;
  };
  AdaptiveDraftDepth.prototype.recordRound = function (acceptMask, timedCost) {
    /* acceptMask: array of bool/0/1 length <= maxK for each drafted position in order. */
    this.rounds++;
    var mask = acceptMask || [], i, bit;
    this.acceptHist.push(mask.slice(0, this.maxK));
    if (this.acceptHist.length > this.window) this.acceptHist.shift();
    if (timedCost !== undefined && timedCost !== null && isFinite(timedCost)) {
      var c = timedCost;
      /* Clamp stalled spikes: more than 4x rolling mean is capped. */
      var mean = this._meanCost();
      if (c > mean * 4 && this.costHist.length >= 4) c = mean * 4;
      this.costHist.push(c);
      if (this.costHist.length > this.window) this.costHist.shift();
    }
    /* Refresh smoothed acceptance per position. */
    var counts = [], hits = [];
    for (i = 0; i <= this.maxK; i++) { counts[i] = 0; hits[i] = 0; }
    var r, m;
    for (r = 0; r < this.acceptHist.length; r++) {
      m = this.acceptHist[r];
      for (i = 0; i < m.length && i < this.maxK; i++) {
        counts[i]++;
        if (m[i]) hits[i]++;
      }
    }
    for (i = 0; i < this.maxK; i++) {
      this.posAccept[i] = counts[i] ? (hits[i] / counts[i]) : 0.5;
    }
  };
  AdaptiveDraftDepth.prototype.chooseK = function (marginConfidence) {
    /* Probe full depth every 8th round for fresh calibration. */
    if (this.rounds > 0 && (this.rounds % this.probeEvery) === 0) return this.maxK;
    var cost = this._meanCost();
    var conf = marginConfidence !== undefined && marginConfidence !== null ? marginConfidence : 1;
    /* Expected value of drafting k tokens: product of accept probs * savings - k * cost.
       Pick contiguous prefix length 0..maxK maximizing expected benefit. */
    var bestK = 0, bestEv = 0, cum = 1, k, ev;
    for (k = 1; k <= this.maxK; k++) {
      cum *= Math.max(0.01, Math.min(0.99, this.posAccept[k - 1] * conf));
      ev = cum * k - k * cost;
      if (ev > bestEv) { bestEv = ev; bestK = k; }
    }
    return bestK;
  };

  /* 2. Adaptive SpeculativeBridge: uses L2-resident Roy3Model to draft K tokens ahead and measures
        real token acceptance against a streaming verifier (big model) to adapt K automatically.
        Prompt lookup runs first; Roy3 drafter is the fallback. AdaptiveDraftDepth picks K. */
  function SpeculativeBridge(opts) {
    opts = opts || {};
    this.draftModel = opts.draftModel || null; /* Roy3Model with EvelynTurbo installed */
    this.lookup = opts.lookup || new PromptLookupProposer(opts.lookupOpts || {});
    this.adaptive = opts.adaptive !== false ? new AdaptiveDraftDepth({
      maxK: opts.maxK || 8,
      priorCost: opts.priorCost,
      window: opts.costWindow,
      probeEvery: opts.probeEvery
    }) : null;
    /* Optional zero-FLOP self drafter (opts.selfDraft: true, options, or a SelfSpeculativeMTP). Off by default,
       so the lookup / Roy3Model behaviour is unchanged unless it is asked for. */
    this.selfDraft = !opts.selfDraft ? null : ((opts.selfDraft.propose && opts.selfDraft.learn) ? opts.selfDraft : new SelfSpeculativeMTP(opts.selfDraft === true ? {} : opts.selfDraft));
    this._lastPrefix = "";
    this.k = opts.initialK || 5;
    this.minK = 0; this.maxK = opts.maxK || 8;
    this.marginGate = opts.marginGate !== undefined ? opts.marginGate : 1.0;
    this.lastSource = null;
    this.lastMargins = [];
    this.stats = { rounds: 0, drafted: 0, accepted: 0, skippedLowMargin: 0, lookupHits: 0, modelDrafts: 0 };
  }

  /* Draft up to K confident tokens: prompt-lookup first, then Roy3Model. */
  SpeculativeBridge.prototype.draftSpan = function (prefixText) {
    var k = this.k;
    if (this.adaptive) {
      var ak = this.adaptive.chooseK(1);
      /* Before any round is recorded, chooseK may return 0 (prior EV); keep initialK then. */
      if (this.adaptive.rounds > 0 || ak > 0) k = ak;
    }
    this.k = Math.max(this.minK, Math.min(this.maxK, k));
    if (this.k <= 0) return "";

    var looked = this.lookup ? this.lookup.propose(prefixText) : "";
    if (looked) {
      if (looked.length > this.k) looked = looked.slice(0, this.k);
      this.stats.rounds++;
      this.stats.drafted += looked.length;
      this.stats.lookupHits++;
      this.lastSource = "lookup";
      this.lastMargins = [];
      return looked;
    }

    if (this.selfDraft) {
      this._lastPrefix = String(prefixText || "");
      var selfSpan = this.selfDraft.propose(prefixText, this.k);
      if (selfSpan) {
        this.stats.rounds++;
        this.stats.drafted += selfSpan.length;
        this.stats.selfDrafts = (this.stats.selfDrafts || 0) + 1;
        this.lastSource = "self";
        this.lastMargins = [];
        return selfSpan;
      }
    }

    if (!this.draftModel || !this.draftModel.loaded) return "";
    this.draftModel.reset();
    var r = this.draftModel.thinkWithMargin(prefixText, this.k);
    if (r.minMargin < this.marginGate || !r.text) {
      this.stats.skippedLowMargin++;
      this.lastSource = null;
      return "";
    }
    this.stats.rounds++;
    this.stats.drafted += r.text.length;
    this.stats.modelDrafts++;
    this.lastSource = "model";
    this.lastMargins = r.minMargin !== undefined ? [r.minMargin] : [];
    return r.text;
  };

  /* Score drafted span against what the big model actually emitted and auto-tune K */
  SpeculativeBridge.prototype.recordVerification = function (draftedText, actualText, timedCost) {
    /* The self drafter learns from what the big model really wrote. */
    if (this.selfDraft && actualText) {
      this.selfDraft.learn(this._lastPrefix.slice(-(this.selfDraft.n - 1)) + String(actualText));
    }
    if (!draftedText) return { matched: 0, rate: 0, nextK: this.k };
    var n = Math.min(draftedText.length, String(actualText || "").length), matched = 0;
    var mask = [], i;
    while (matched < n && draftedText.charAt(matched) === actualText.charAt(matched)) {
      mask.push(1);
      matched++;
    }
    for (i = matched; i < draftedText.length && i < this.maxK; i++) mask.push(0);
    this.stats.accepted += matched;
    var rate = this.stats.drafted > 0 ? (this.stats.accepted / this.stats.drafted) : 0;
    if (this.adaptive) {
      this.adaptive.recordRound(mask, timedCost);
      this.k = this.adaptive.chooseK(matched === draftedText.length ? 1.1 : 0.9);
    } else {
      if (matched >= draftedText.length && this.k < this.maxK) this.k++;
      else if (rate < 0.35 && this.k > this.minK) this.k--;
    }
    return { matched: matched, rate: Number(rate.toFixed(2)), nextK: this.k, source: this.lastSource };
  };

  /* 3. 4-Way Interleaved Single-Core MLP Scanner for BitShelfIndex (exploits L2/L3/DRAM parallelism) */
  function queryBits4Way(bitIndex, query, domainMask, topK) {
    topK = topK || 4;
    if (!bitIndex || !bitIndex.count || !LR) return [];
    var pop = LR.popcnt32;
    var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
    var toks = S && S.tokenizeForShelf ? S.tokenizeForShelf(query) : (String(query).toLowerCase().match(/[a-z0-9]+/g) || []);
    if (!toks.length) return [];
    LR.simhash128(toks, bitIndex._qSig, 0);
    var q0 = bitIndex._qSig[0], q1 = bitIndex._qSig[1], q2 = bitIndex._qSig[2], q3 = bitIndex._qSig[3];
    var sigs = bitIndex.sigs, masks = bitIndex.masks, mask = (domainMask || 0) >>> 0, n = bitIndex.count;
    var bestIds = new Int32Array(topK), bestDist = new Int32Array(topK), filled = 0;

    function consider(id, d) {
      var pos;
      if (filled < topK) {
        pos = filled++;
        while (pos > 0 && d < bestDist[pos - 1]) { bestDist[pos] = bestDist[pos - 1]; bestIds[pos] = bestIds[pos - 1]; pos--; }
        bestDist[pos] = d; bestIds[pos] = id;
      } else if (d < bestDist[topK - 1]) {
        pos = topK - 1;
        while (pos > 0 && d < bestDist[pos - 1]) { bestDist[pos] = bestDist[pos - 1]; bestIds[pos] = bestIds[pos - 1]; pos--; }
        bestDist[pos] = d; bestIds[pos] = id;
      }
    }

    var i = 0, lim = n - 3, b0, b1, b2, b3, d0, d1, d2, d3;
    for (; i < lim; i += 4) {
      b0 = i << 2; b1 = b0 + 4; b2 = b0 + 8; b3 = b0 + 12;
      if (mask === 0 || (masks[i] & mask)) {
        d0 = pop(sigs[b0] ^ q0) + pop(sigs[b0 + 1] ^ q1) + pop(sigs[b0 + 2] ^ q2) + pop(sigs[b0 + 3] ^ q3);
        consider(i, d0);
      }
      if (mask === 0 || (masks[i + 1] & mask)) {
        d1 = pop(sigs[b1] ^ q0) + pop(sigs[b1 + 1] ^ q1) + pop(sigs[b1 + 2] ^ q2) + pop(sigs[b1 + 3] ^ q3);
        consider(i + 1, d1);
      }
      if (mask === 0 || (masks[i + 2] & mask)) {
        d2 = pop(sigs[b2] ^ q0) + pop(sigs[b2 + 1] ^ q1) + pop(sigs[b2 + 2] ^ q2) + pop(sigs[b2 + 3] ^ q3);
        consider(i + 2, d2);
      }
      if (mask === 0 || (masks[i + 3] & mask)) {
        d3 = pop(sigs[b3] ^ q0) + pop(sigs[b3 + 1] ^ q1) + pop(sigs[b3 + 2] ^ q2) + pop(sigs[b3 + 3] ^ q3);
        consider(i + 3, d3);
      }
    }
    for (; i < n; i++) {
      if (mask !== 0 && (masks[i] & mask) === 0) continue;
      b0 = i << 2;
      consider(i, pop(sigs[b0] ^ q0) + pop(sigs[b0 + 1] ^ q1) + pop(sigs[b0 + 2] ^ q2) + pop(sigs[b0 + 3] ^ q3));
    }
    var out = [];
    for (i = 0; i < filled; i++) out.push({ id: bestIds[i], hamming: bestDist[i], similarity: (128 - bestDist[i]) / 128 });
    return out;
  }

  /* 4. ParallelVerification: verify up to 4 draft candidates against a target
        (or a verifier fn) in one pass. Used by batched speculative decode. */
  function ParallelVerification(opts) {
    opts = opts || {};
    this.maxBatch = opts.maxBatch || 4;
    this.stats = { rounds: 0, candidates: 0, accepted: 0 };
  }
  ParallelVerification.prototype.verify = function (candidates, targetOrFn) {
    var out = [], i, c, ok, n = Math.min(this.maxBatch, (candidates || []).length);
    this.stats.rounds++;
    for (i = 0; i < n; i++) {
      c = String(candidates[i] == null ? "" : candidates[i]);
      this.stats.candidates++;
      if (typeof targetOrFn === "function") ok = !!targetOrFn(c, i);
      else ok = c.length > 0 && String(targetOrFn || "").indexOf(c) === 0;
      if (ok) this.stats.accepted++;
      out.push({ index: i, text: c, ok: ok });
    }
    /* Prefer the longest accepted prefix. */
    out.sort(function (a, b) {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      return b.text.length - a.text.length;
    });
    return { best: out[0] || null, results: out };
  };

  /* 5. MeasuredDrafterPolicy (Magnitude / Overmind rule):
        - Prefill stays undrafted (phase === "prefill" maps to empty draft).
        - N-gram lookup is the zero-model path and always allowed.
        - A paired model drafter runs only when a measured acceptance rate beats
          (draftCost + verifyRowCost); otherwise speculation stays off.
        - Draft width follows the measurement; never a fixed constant alone.
        - Unmeasured = off (no draft from the model path). */
  function MeasuredDrafterPolicy(opts) {
    opts = opts || {};
    this.bridge = opts.bridge || new SpeculativeBridge(opts);
    this.minRounds = opts.minRounds !== undefined ? opts.minRounds : 8;
    this.minAcceptance = opts.minAcceptance !== undefined ? opts.minAcceptance : 0.35;
    this.draftCost = opts.draftCost !== undefined ? opts.draftCost : 0.5; /* relative cost units per draft token */
    this.verifyRowCost = opts.verifyRowCost !== undefined ? opts.verifyRowCost : 1.0; /* one verify step */
    this.allowLookupWhenUnmeasured = opts.allowLookupWhenUnmeasured !== false;
    this.stats = {
      prefillSkipped: 0,
      unmeasuredOff: 0,
      lookupDrafts: 0,
      modelDrafts: 0,
      refused: 0
    };
  }

  MeasuredDrafterPolicy.prototype._rate = function () {
    var s = this.bridge.stats || {};
    if (!s.drafted) return null;
    return s.accepted / s.drafted;
  };

  MeasuredDrafterPolicy.prototype._measured = function () {
    var s = this.bridge.stats || {};
    return (s.rounds || 0) >= this.minRounds && s.drafted > 0;
  };

  /* Expected value of drafting k tokens: acceptance * k savings - k * draftCost - verifyRowCost.
     Returns best k, or 0 when EV is not positive. */
  MeasuredDrafterPolicy.prototype.chooseWidth = function () {
    if (!this._measured()) return 0;
    var rate = this._rate();
    if (rate === null || rate < this.minAcceptance) return 0;
    var maxK = this.bridge.maxK || 8;
    var bestK = 0, bestEv = 0, k, cum = 1, ev;
    for (k = 1; k <= maxK; k++) {
      cum *= rate;
      ev = cum * k - k * this.draftCost - this.verifyRowCost;
      if (ev > bestEv) { bestEv = ev; bestK = k; }
    }
    return bestK;
  };

  MeasuredDrafterPolicy.prototype.enabled = function () {
    if (!this._measured()) return false;
    return this.chooseWidth() > 0;
  };

  /* phase: "prefill" | "decode" (default decode). Prefill never drafts. */
  MeasuredDrafterPolicy.prototype.draft = function (prefixText, phase) {
    if (phase === "prefill") {
      this.stats.prefillSkipped++;
      return { text: "", source: null, reason: "prefill_undrafted", width: 0 };
    }
    var measured = this._measured();
    var width = measured ? this.chooseWidth() : 0;

    /* Zero-model n-gram lookup is always allowed (even when unmeasured). */
    if (this.bridge.lookup) {
      var looked = this.bridge.lookup.propose(prefixText);
      if (looked) {
        var lim = width > 0 ? width : (this.bridge.k || looked.length);
        if (looked.length > lim && lim > 0) looked = looked.slice(0, lim);
        this.stats.lookupDrafts++;
        this.bridge.stats.rounds++;
        this.bridge.stats.drafted += looked.length;
        this.bridge.stats.lookupHits++;
        this.bridge.lastSource = "lookup";
        return { text: looked, source: "lookup", reason: "lookup", width: looked.length };
      }
    }

    if (!measured) {
      this.stats.unmeasuredOff++;
      return { text: "", source: null, reason: "unmeasured_off", width: 0 };
    }
    if (width <= 0) {
      this.stats.refused++;
      return { text: "", source: null, reason: "acceptance_below_cost", width: 0, rate: this._rate() };
    }

    var prevK = this.bridge.k;
    this.bridge.k = width;
    /* Temporarily disable lookup so draftSpan uses model/self path. */
    var savedLookup = this.bridge.lookup;
    this.bridge.lookup = null;
    var span = this.bridge.draftSpan(prefixText);
    this.bridge.lookup = savedLookup;
    this.bridge.k = prevK;
    if (!span) {
      this.stats.refused++;
      return { text: "", source: null, reason: "drafter_empty", width: width };
    }
    this.stats.modelDrafts++;
    return { text: span, source: this.bridge.lastSource || "model", reason: "measured", width: span.length, rate: this._rate() };
  };

  MeasuredDrafterPolicy.prototype.recordVerification = function (draftedText, actualText, timedCost) {
    return this.bridge.recordVerification(draftedText, actualText, timedCost);
  };

  var API = {
    buildLookupFriendlyPrompt: buildLookupFriendlyPrompt,
    PromptLookupProposer: PromptLookupProposer,
    SuffixIndex: SuffixIndex,
    SelfSpeculativeMTP: SelfSpeculativeMTP,
    AdaptiveDraftDepth: AdaptiveDraftDepth,
    SpeculativeBridge: SpeculativeBridge,
    ParallelVerification: ParallelVerification,
    MeasuredDrafterPolicy: MeasuredDrafterPolicy,
    queryBits4Way: queryBits4Way
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSpeculate = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
