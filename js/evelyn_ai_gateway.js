/* evelyn_ai_gateway.js - Stage 10 & 11 Production Gateway for Evelyn:
     1. SloAndFinOpsTracker: p50/p95/p99 TTFT & ITL SLOs, $/1M tokens FinOps, KEDA queue scaling
     2. SemanticSimHashCache: O(1) 128-bit SimHash semantic cache (reuses EvelynLockRing)
     3. PrefixAwareGateway: token-bucket rate limiter, prefix-sticky replica routing,
        automatic fallback chain (primary -> quantized -> Roy3Model), and chaos fault injection.
     4. Magnitude admission order: shared prefixes, decode-before-prefill, idle KV release,
        refuse-instead-of-truncate, unload on real memory shortage (not timer alone).
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var LR = null;
  try { LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing; } catch (e0) { LR = null; }
  var DrvBudget = null;
  try {
    var Drv = isNode ? require("./evelyn_gguf_driver.js") : root.EvelynGgufDriver;
    DrvBudget = Drv && Drv.checkContextBudget ? Drv : null;
  } catch (e1) { DrvBudget = null; }
  var PB = null;
  try { PB = isNode ? require("./evelyn_phoneborg_ark.js") : root.EvelynPhoneBorgArk; } catch (e2) { PB = null; }

  function pct(arr, p) {
    if (!arr.length) return 0;
    var s = arr.slice(0).sort(function (a, b) { return a - b; });
    var idx = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
    return Number(s[idx].toFixed(2));
  }

  /* ======================================================================
     1. STAGE 10: FINOPS, $/1M TOKENS, MFU & SLO OBSERVABILITY TRACKER
     ====================================================================== */
  function SloAndFinOpsTracker(opts) {
    opts = opts || {};
    this.gpuCostPerHour = opts.gpuCostPerHour !== undefined ? opts.gpuCostPerHour : 1.50;
    this.ttftSloMs = opts.ttftSloMs || 400;
    this.itlSloMs = opts.itlSloMs || 35;
    this.ttfts = [];
    this.itls = [];
    this.totalTokens = 0;
    this.totalMs = 0;
    this.sloBreaches = 0;
  }

  SloAndFinOpsTracker.prototype.record = function (ttftMs, itlMs, outputTokens, wallMs) {
    this.ttfts.push(ttftMs);
    this.itls.push(itlMs);
    this.totalTokens += (outputTokens || 0);
    this.totalMs += Math.max(1, wallMs || 1);
    if (ttftMs > this.ttftSloMs || itlMs > this.itlSloMs) this.sloBreaches++;
  };

  SloAndFinOpsTracker.prototype.report = function (queueDepth, activeReplicas) {
    var sustainedTokS = this.totalMs > 0 ? (this.totalTokens * 1000) / this.totalMs : 0;
    var reps = Math.max(1, activeReplicas || 1);
    var costPer1M = sustainedTokS > 0 ? ((this.gpuCostPerHour * reps) / (sustainedTokS * 3600)) * 1e6 : 0;
    /* KEDA-style queue-based autoscaling decision */
    var scaleAction = "hold";
    if ((queueDepth || 0) > reps * 8 || pct(this.ttfts, 95) > this.ttftSloMs) scaleAction = "scale_up";
    else if ((queueDepth || 0) === 0 && reps > 1) scaleAction = "scale_down";
    return {
      requests: this.ttfts.length,
      ttftMs: { p50: pct(this.ttfts, 50), p95: pct(this.ttfts, 95), p99: pct(this.ttfts, 99) },
      itlMs:  { p50: pct(this.itls, 50),  p95: pct(this.itls, 95),  p99: pct(this.itls, 99) },
      sustainedTokS: Number(sustainedTokS.toFixed(1)),
      costPer1MTokensUSD: Number(costPer1M.toFixed(4)),
      sloBreaches: this.sloBreaches,
      kedaRecommendation: scaleAction
    };
  };

  /* ======================================================================
     2. STAGE 11: 128-BIT SIMHASH SEMANTIC RESPONSE CACHE
     ====================================================================== */
  function SemanticSimHashCache(opts) {
    opts = opts || {};
    this.maxHamming = opts.maxHamming !== undefined ? opts.maxHamming : 12;
    this.maxEntries = opts.maxEntries || 256;
    this.embedder = opts.embedder || null; /* optional Roy3Model (.embed) for dense+binary semantic hits */
    this.minCosine = opts.minCosine !== undefined ? opts.minCosine : 0.92;
    this.items = [];
    this.hits = 0; this.misses = 0;
    /* Only gate with exact-prefix Bloom filter in lexical mode; neural embedder can match paraphrases */
    this.bloom = (!this.embedder && LR && LR.BloomFilter) ? new LR.BloomFilter(32768) : null;
  }

  SemanticSimHashCache.prototype._sig = function (text) {
    if (this.embedder && typeof this.embedder.embed === "function") {
      var er = this.embedder.embed(String(text || ""));
      return { sig: er.sig128, vec: er.vector };
    }
    var out = new Uint32Array(4);
    var toks = String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
    if (LR && LR.simhash128) LR.simhash128(toks, out, 0);
    return { sig: out, vec: null };
  };

  SemanticSimHashCache.prototype.get = function (prompt) {
    if (this.bloom && !this.bloom.mayContain(String(prompt || "").slice(0, 80))) { this.misses++; return null; }
    var qe = this._sig(prompt), q = qe.sig, i, d;
    for (i = 0; i < this.items.length; i++) {
      var it = this.items[i], s = it.sig;
      d = (LR && LR.popcnt32)
        ? (LR.popcnt32(q[0] ^ s[0]) + LR.popcnt32(q[1] ^ s[1]) + LR.popcnt32(q[2] ^ s[2]) + LR.popcnt32(q[3] ^ s[3]))
        : (it.prompt === prompt ? 0 : 128);
      if (d <= this.maxHamming) {
        if (qe.vec && it.vec) {
          var dot = 0.0, k, n = Math.min(qe.vec.length, it.vec.length);
          for (k = 0; k < n; k++) dot += qe.vec[k] * it.vec[k];
          if (dot < this.minCosine) continue;
        }
        this.hits++;
        return it.reply;
      }
    }
    this.misses++;
    return null;
  };

  SemanticSimHashCache.prototype.put = function (prompt, reply) {
    if (this.items.length >= this.maxEntries) this.items.shift();
    var pe = this._sig(prompt);
    this.items.push({ prompt: prompt, sig: pe.sig, vec: pe.vec, reply: reply });
    if (this.bloom) this.bloom.add(String(prompt || "").slice(0, 80));
  };

  /* ======================================================================
     3. STAGE 11: PREFIX-AWARE ROUTER, RATE LIMITER, FALLBACK & CHAOS TESTER
     ====================================================================== */
  /* ======================================================================
     4. MAGNITUDE ADMISSION: decode-before-prefill, shared prefix, idle KV,
        refuse-instead-of-truncate, unload on persistent shortage
     ====================================================================== */
  function AdmissionLedger(opts) {
    opts = opts || {};
    this.contextTokens = opts.contextTokens || 0;
    this.softCapRatio = opts.softCapRatio !== undefined ? opts.softCapRatio : 0.9;
    this.reservedOutputTokens = opts.reservedOutputTokens !== undefined ? opts.reservedOutputTokens : 8192;
    this.idleKvMs = opts.idleKvMs !== undefined ? opts.idleKvMs : 60000;
    this.unloadAfterMs = opts.unloadAfterMs !== undefined ? opts.unloadAfterMs : 3600000;
    this.sessions = Object.create(null); /* sessionId -> { prefixKey, phase, lastUsed, kvBytes, active } */
    this.modelLoaded = true;
    this.shortageReadings = 0; /* consecutive shortage samples */
    this.shortageNeeded = opts.shortageNeeded || 2;
    this.stats = {
      refusedBudget: 0,
      decodeFirst: 0,
      prefillDeferred: 0,
      idleKvReleased: 0,
      prefixesShared: 0,
      unloadShortage: 0,
      unloadIdle: 0,
      refuseWhileUnloaded: 0
    };
  }

  AdmissionLedger.prototype._budget = function (req) {
    var ctx = req.contextTokens !== undefined ? req.contextTokens : this.contextTokens;
    if (!ctx && this.elasticPlan) ctx = this.elasticPlan.ctx;
    if (DrvBudget && DrvBudget.checkContextBudget) {
      return DrvBudget.checkContextBudget({
        contextTokens: ctx,
        softCapRatio: req.softCapRatio !== undefined ? req.softCapRatio : this.softCapRatio,
        reservedOutputTokens: req.reservedOutputTokens !== undefined ? req.reservedOutputTokens : this.reservedOutputTokens,
        messages: req.messages,
        prompt: req.prompt,
        promptTokens: req.promptTokens
      });
    }
    /* Fallback estimate when driver helpers are unavailable. */
    var ctx = req.contextTokens || this.contextTokens;
    if (!ctx) return { ok: true };
    var promptTok = req.promptTokens;
    if (promptTok === undefined) {
      promptTok = Math.ceil(String(req.prompt || "").length / 4);
    }
    var reserve = req.reservedOutputTokens || this.reservedOutputTokens;
    var soft = Math.floor(ctx * (req.softCapRatio || this.softCapRatio));
    if (promptTok + reserve > soft) {
      return { ok: false, reason: "context_length_exceeded", promptTokens: promptTok, reservedOutputTokens: reserve, softCapTokens: soft };
    }
    return { ok: true, promptTokens: promptTok };
  };

  /* Release KV for sessions idle longer than idleKvMs. */
  AdmissionLedger.prototype.releaseIdleKv = function (now) {
    now = now || Date.now();
    var id, s, n = 0;
    for (id in this.sessions) {
      if (!Object.prototype.hasOwnProperty.call(this.sessions, id)) continue;
      s = this.sessions[id];
      if (s.active) continue;
      if (s.kvBytes > 0 && (now - s.lastUsed) >= this.idleKvMs) {
        s.kvBytes = 0;
        s.prefixKey = null;
        n++;
        this.stats.idleKvReleased++;
      }
    }
    return n;
  };

  /* Memory shortage: only unload after consecutive shortage readings (not a timer alone).
     Idle hour unload is separate and never preempts a new request mid-flight. */
  AdmissionLedger.prototype.noteMemoryPressure = function (short) {
    if (short) this.shortageReadings++;
    else this.shortageReadings = 0;
    if (this.shortageReadings >= this.shortageNeeded && this.modelLoaded) {
      this.modelLoaded = false;
      this.stats.unloadShortage++;
      return { unloaded: true, reason: "persistent_shortage" };
    }
    return { unloaded: false };
  };

  AdmissionLedger.prototype.noteIdleHour = function (now) {
    now = now || Date.now();
    if (!this.modelLoaded) return { unloaded: false };
    var id, s, anyRecent = false;
    for (id in this.sessions) {
      if (!Object.prototype.hasOwnProperty.call(this.sessions, id)) continue;
      s = this.sessions[id];
      if ((now - s.lastUsed) < this.unloadAfterMs) { anyRecent = true; break; }
    }
    if (!anyRecent && Object.keys(this.sessions).length) {
      this.modelLoaded = false;
      this.stats.unloadIdle++;
      return { unloaded: true, reason: "idle_hour" };
    }
    return { unloaded: false };
  };

  /* Admit a request. Decode work ranks above prefill under contention.
     Shared prefixKey reuses resident KV. Refuse when budget will not fit. */
  AdmissionLedger.prototype.admit = function (req) {
    req = req || {};
    var now = Date.now();
    this.releaseIdleKv(now);

    if (!this.modelLoaded) {
      /* Idle load is never unloaded out from under a new request: refuse instead. */
      this.stats.refuseWhileUnloaded++;
      /* Allow reload on explicit request */
      if (req.allowReload) this.modelLoaded = true;
      else return { ok: false, reason: "model_unloaded", action: "refuse" };
    }

    var budget = this._budget(req);
    if (!budget.ok) {
      this.stats.refusedBudget++;
      return { ok: false, reason: budget.reason || "context_length_exceeded", action: "refuse", budget: budget };
    }

    var sid = String(req.sessionId || req.tenantId || "default");
    var phase = req.phase === "prefill" ? "prefill" : "decode";
    var sess = this.sessions[sid] || { prefixKey: null, phase: null, lastUsed: 0, kvBytes: 0, active: false };
    var shared = !!(req.prefixKey && sess.prefixKey === req.prefixKey && sess.kvBytes > 0);
    if (shared) this.stats.prefixesShared++;

    /* Under contention (another active prefill), decode goes first. */
    var otherId, other, contend = false;
    for (otherId in this.sessions) {
      if (otherId === sid) continue;
      if (!Object.prototype.hasOwnProperty.call(this.sessions, otherId)) continue;
      other = this.sessions[otherId];
      if (other.active && other.phase === "prefill" && phase === "decode") {
        contend = true;
        this.stats.decodeFirst++;
      }
      if (other.active && other.phase === "decode" && phase === "prefill") {
        this.stats.prefillDeferred++;
        this.sessions[sid] = sess;
        return { ok: false, reason: "decode_priority", action: "defer", retry: true };
      }
    }

    sess.phase = phase;
    sess.lastUsed = now;
    sess.active = true;
    sess.prefixKey = req.prefixKey || sess.prefixKey;
    sess.kvBytes = shared ? sess.kvBytes : (req.kvBytes || sess.kvBytes || 1);
    this.sessions[sid] = sess;

    return {
      ok: true,
      action: "admit",
      phase: phase,
      sharedPrefix: shared,
      decodePriority: contend,
      budget: budget,
      sessionId: sid
    };
  };

  AdmissionLedger.prototype.complete = function (sessionId) {
    var s = this.sessions[sessionId];
    if (s) { s.active = false; s.lastUsed = Date.now(); }
  };

  function PrefixAwareGateway(opts) {
    opts = opts || {};
    this.replicas = opts.replicas || []; /* [{ id, tier, queueDepth, prefixes:{}, handler(req,cb) }] */
    this.fallback = opts.fallback || null; /* fast local fallback (e.g. Roy3Model / LibraryStore) */
    this.cache = new SemanticSimHashCache(opts.cacheOpts);
    this.slo = new SloAndFinOpsTracker(opts.finOps);
    this.rateLimitPerMin = opts.rateLimitPerMin || 60;
    this.buckets = Object.create(null); /* tenantId -> { tokens, lastMs } */
    this.chaosDropRate = opts.chaosDropRate || 0; /* >0 injects deterministic chaos faults */
    this._chaosSeq = 0;
    this.admission = opts.admission || new AdmissionLedger(opts.admissionOpts || opts);
    /* PhoneBorg ADR-006 / ADR-010 / ADR-033 extensions (dzaczek/phoneborg, Apache-2.0):
       75 C thermal spill, spillDelta = 2, drained flag, and 1-token logprobs Quartet router. */
    this.thermalLimitC = opts.thermalLimitC !== undefined ? opts.thermalLimitC : 75;
    this.spillDelta = opts.spillDelta !== undefined ? opts.spillDelta : 2;
    this.quartetRouter = opts.quartetRouter || (PB && PB.OneTokenLogprobsRouter ? new PB.OneTokenLogprobsRouter(opts.routerOpts) : null);
  }

  PrefixAwareGateway.prototype._isHotReplica = function (r) {
    return !!(this.thermalLimitC > 0 && r && r.tempC !== undefined && r.tempC !== null && r.tempC >= this.thermalLimitC);
  };

  PrefixAwareGateway.prototype.classifyLogprobs = function (logprobsInput) {
    if (!this.quartetRouter) return { ok: false, fallback: true, route: "fallback", target: "auto", reason: "no_quartet_router" };
    return this.quartetRouter.decide(logprobsInput);
  };

  /* ADR-006/008/010: Mark SUSPECT/OFFLINE replicas unhealthy while leaving drained replicas alone. */
  PrefixAwareGateway.prototype.reapSuspectReplicas = function () {
    var reaped = [], i, r;
    for (i = 0; i < this.replicas.length; i++) {
      r = this.replicas[i];
      if (r.drained) continue;
      if (r.state === "SUSPECT" || r.state === "OFFLINE") {
        r.healthy = false;
        reaped.push(r.id);
      }
    }
    return reaped;
  };

  PrefixAwareGateway.prototype._allowTenant = function (tenantId) {
    var k = String(tenantId || "default"), now = Date.now();
    var b = this.buckets[k] || { tokens: this.rateLimitPerMin, lastMs: now };
    var refill = ((now - b.lastMs) / 60000) * this.rateLimitPerMin;
    b.tokens = Math.min(this.rateLimitPerMin, b.tokens + refill);
    b.lastMs = now;
    if (b.tokens < 1) { this.buckets[k] = b; return false; }
    b.tokens -= 1; this.buckets[k] = b;
    return true;
  };

  /* Pick replica with warm KV prefix first (avoiding recompute), else lowest queueDepth.
     Upgraded with PhoneBorg ADR-006/008/010: skips drained/switching replicas, spills off
     pinned replicas that are >= spillDelta busier or >= thermalLimitC hot when a cooler
     replica exists, and tie-breaks by measured genTokS when reported. */
  PrefixAwareGateway.prototype.pickReplica = function (prefixKey) {
    var elig = [], minQueue = 1e9, anyCool = false, anyMeasured = false, i, r;
    for (i = 0; i < this.replicas.length; i++) {
      r = this.replicas[i];
      if (r.healthy === false || r.drained || r.switching) continue;
      elig.push(r);
      var q = r.queueDepth || 0;
      if (q < minQueue) minQueue = q;
      if (!this._isHotReplica(r)) anyCool = true;
      if ((r.genTokS || 0) > 0) anyMeasured = true;
    }
    if (!elig.length) return null;

    /* Check warm prefix pin first, applying spillDelta and thermal spill rules */
    if (prefixKey) {
      for (i = 0; i < elig.length; i++) {
        r = elig[i];
        if (r.prefixes && r.prefixes[prefixKey]) {
          var tooBusy = ((r.queueDepth || 0) - minQueue) >= this.spillDelta;
          var hotSpill = this._isHotReplica(r) && anyCool;
          if (!tooBusy && !hotSpill) return r;
        }
      }
    }

    var pool = anyCool ? elig.filter(function (c) { return !this._isHotReplica(c); }, this) : elig;
    var best = null, bestScore = -1e9;
    for (i = 0; i < pool.length; i++) {
      r = pool[i];
      var speedBonus = anyMeasured ? Math.min(9.9, (r.genTokS || 0) * 0.05) : 0;
      var sc = -(r.queueDepth || 0) * 10 + speedBonus;
      if (sc > bestScore) { bestScore = sc; best = r; }
    }
    return best;
  };

  PrefixAwareGateway.prototype.route = function (req, cb) {
    /* req: { tenantId, prefixKey, prompt, skipCache, phase, sessionId, messages, promptTokens, contextTokens } */
    var self = this, t0 = Date.now();
    if (!this._allowTenant(req.tenantId)) { cb(new Error("rate_limited_429")); return; }

    /* Magnitude admission: refuse when prompt + reserved answer will not fit; decode before prefill. */
    var adm = this.admission.admit(req);
    if (!adm.ok) {
      cb(new Error(adm.reason || "admission_refused"));
      return;
    }

    if (!req.skipCache) {
      var cached = this.cache.get(req.prompt);
      if (cached !== null) {
        this.slo.record(1, 0, cached.length >> 2, 1);
        this.admission.complete(adm.sessionId);
        cb(null, { reply: cached, source: "semantic_cache", replicaId: null, admission: adm });
        return;
      }
    }

    var rep = this.pickReplica(req.prefixKey);
    var chaosFail = this.chaosDropRate > 0 && ((++this._chaosSeq % Math.max(1, Math.round(1 / this.chaosDropRate))) === 0);

    function runFallback(reason) {
      if (!self.fallback) {
        self.admission.complete(adm.sessionId);
        cb(new Error("all_backends_failed: " + reason));
        return;
      }
      self.fallback(req, function (err2, fbReply) {
        self.admission.complete(adm.sessionId);
        if (err2) { cb(err2); return; }
        var dt = Math.max(1, Date.now() - t0);
        self.slo.record(dt, 2, String(fbReply).length >> 2, dt);
        cb(null, { reply: fbReply, source: "fallback", reason: reason, replicaId: "local_fallback", admission: adm });
      });
    }

    if (!rep || chaosFail) return runFallback(chaosFail ? "chaos_fault_injected" : "no_healthy_replica");

    rep.queueDepth = (rep.queueDepth || 0) + 1;
    rep.handler(req, function (err, res) {
      rep.queueDepth = Math.max(0, rep.queueDepth - 1);
      self.admission.complete(adm.sessionId);
      if (err) return runFallback(String(err.message || err));
      if (req.prefixKey) {
        if (!rep.prefixes) rep.prefixes = Object.create(null);
        rep.prefixes[req.prefixKey] = true;
      }
      var text = typeof res === "string" ? res : (res.text || "");
      var wall = Math.max(1, Date.now() - t0);
      self.slo.record(res.ttftMs || wall, res.itlMs || 15, res.tokens || (text.length >> 2), wall);
      self.cache.put(req.prompt, text);
      cb(null, {
        reply: text, source: "replica", replicaId: rep.id,
        prefixWarm: !!(rep.prefixes && rep.prefixes[req.prefixKey]),
        admission: adm
      });
    });
  };

  var API = {
    SloAndFinOpsTracker: SloAndFinOpsTracker,
    SemanticSimHashCache: SemanticSimHashCache,
    PrefixAwareGateway: PrefixAwareGateway,
    AdmissionLedger: AdmissionLedger
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynAiGateway = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
