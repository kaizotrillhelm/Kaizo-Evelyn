/* evelyn_cascade.js - tiny KV21 subagents, ContextLock bit-routing, and confidence gating in front of an LLM.
   Tier 0    deterministic Evelyn (tryArithmetic via CodeSandbox: 0 ms, 0 tokens)
   Tier 0.5  optional LockRingPipeline (64-bit ContextLock tumblers + 128-bit BitShelfIndex + Core-1 CRC32 prefetch)
   Tier 1    Tiny2Model KV21 subagents (expander, router) gated by logit margin (top1 - top2)
   Tier 2/3  Local LLM at the routed effort (or EffortModel choice) over verified excerpts.
   Plain ES5, zero dependencies. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var E = isNode ? require("./evelyn_core.js") : root.Evelyn;
  var tryArithmetic = isNode ? require("./evelyn_inkling_agent.js").tryArithmetic : root.EvelynInkling.tryArithmetic;
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOmC) { Omega = null; }
  var Cap = null;
  try { Cap = isNode ? require("./evelyn_capability_traces.js") : root.EvelynCapabilityTraces; } catch (eCap) { Cap = null; }

  function thinkWithMargin(model, input, maxChars) {
    if (!model || !model.loaded) throw new Error("thinkWithMargin needs a loaded TNY2 model");
    var clean = E.cleanAscii(input).replace(/\n/g, " ");
    var p = model.kvPrefixLen, i;
    for (i = 0; i < clean.length && p < E.CTX - 2; i++, p++) model.step(clean.charCodeAt(i) - 30, p);
    model.step(1, p++);

    var out = [], minMargin = 1e9, sumMargin = 0, steps = 0;
    var limit = Math.min(E.CTX, p + (maxChars === undefined ? 24 : maxChars));
    for (; p < limit; p++) {
      var best = 0, second = 1, sc = model.score;
      if (sc[1] > sc[0]) { best = 1; second = 0; }
      for (i = 2; i < E.VOCAB; i++) {
        var s = sc[i];
        if (s > sc[best]) { second = best; best = i; }
        else if (s > sc[second]) { second = i; }
      }
      var margin = sc[best] - sc[second];
      if (margin < minMargin) minMargin = margin;
      sumMargin += margin; steps++;
      if (best <= 1) break;
      out.push(String.fromCharCode(best + 30));
      model.step(best, p);
    }
    return {
      text: out.join(""),
      minMargin: steps ? minMargin : 0,
      avgMargin: steps ? sumMargin / steps : 0,
      steps: steps
    };
  }

  function KV21SubagentPool(model) {
    this.model = model;
    this.snapshots = Object.create(null);
  }

  KV21SubagentPool.prototype.registerRole = function (roleName, prefixPrompt) {
    if (!this.model || !this.model.loaded) throw new Error("registerRole needs a loaded TNY2 model");
    this.model.reset();
    var len = this.model.prime(prefixPrompt);
    this.snapshots[roleName] = this.model.exportKVCache(len);
    this.model.reset();
    return { role: roleName, prefixTokens: len, bytes: this.snapshots[roleName].length };
  };

  KV21SubagentPool.prototype.hasRole = function (roleName) { return !!this.snapshots[roleName]; };

  KV21SubagentPool.prototype.runRole = function (roleName, query, maxChars) {
    var snap = this.snapshots[roleName];
    if (!snap) throw new Error("Unknown KV21 subagent role: " + roleName);
    this.model.importKVCache(snap);
    return thinkWithMargin(this.model, query, maxChars);
  };

  function searchLib(lib, q, k) {
    if (!lib) return [];
    if (typeof lib.search === "function") return lib.search(q, k);
    if (typeof lib.searchFull === "function") return lib.searchFull(q, k);
    if (typeof lib.slideSearch === "function") return lib.slideSearch(q, null, k);
    return [];
  }

  /* opts: lib, pm, pool, inkling, lockRing, effortModel, marginThreshold, topK,
           capabilityGraph, traceStore, scoreReference (optional per-call via handle opts) */
  function TieredEvelynOrchestrator(opts) {
    this.lib = opts.lib || null;
    this.pm = opts.pm;
    this.pool = opts.pool || null;
    this.inkling = opts.inkling || null;
    this.lockRing = opts.lockRing || null;       /* optional EvelynLockRing.LockRingPipeline */
    this.effortModel = opts.effortModel || null; /* optional EvelynEffortModel.EffortModel */
    this.marginThreshold = opts.marginThreshold !== undefined ? opts.marginThreshold : 1.25;
    this.topK = opts.topK || 2;
    this.omegaAgent = opts.omegaAgent || (opts.omega !== false && Omega && Omega.ActiveCompilerAgent
      ? new Omega.ActiveCompilerAgent({ actions: ["lens_calib", "levin_ir", "surgical_patch", "epistemic_probe", "escalate_llm"] })
      : null);
    this.capabilityGraph = opts.capabilityGraph || (Cap ? new Cap.CapabilityGraph() : null);
    this.traceStore = opts.traceStore || (Cap ? new Cap.TraceStore() : null);
  }

  TieredEvelynOrchestrator.prototype._deliver = function (capabilityId, intent, answer, meta, tier) {
    if (!this.traceStore) return null;
    var span = this.traceStore.begin({
      capabilityId: capabilityId,
      intent: intent,
      tier: tier,
      meta: meta || {}
    });
    this.traceStore.deliver(span, answer, meta);
    if (meta && meta.reference !== undefined) {
      var metric = "exact_or_contains";
      if (this.capabilityGraph && this.capabilityGraph.get(capabilityId)) {
        metric = this.capabilityGraph.get(capabilityId).evalMetric || metric;
      }
      this.traceStore.score(span, meta.reference, metric);
    }
    return span;
  };

  TieredEvelynOrchestrator.prototype.handle = function (question, cb, handleOpts) {
    var self = this;
    handleOpts = handleOpts || {};
    var q = E.cleanAscii(question).replace(/\n/g, " ").replace(/^\s+|\s+$/g, "");
    var scoreRef = handleOpts.reference;

    /* TIER 0: deterministic arithmetic (0 ms, 0 tokens) */
    var ar = tryArithmetic(q);
    if (ar) {
      var ans0 = ar.expr + " = " + ar.value;
      var span0 = this._deliver("arithmetic", q, ans0, { reference: scoreRef }, 0);
      cb(null, {
        tier: 0, answer: ans0, inklingCalled: false, trace: [],
        capabilityId: "arithmetic", spanId: span0 && span0.spanId, score: span0 && span0.score
      });
      return;
    }

    /* TIER 1: tiny KV21 subagents for keyword expansion and difficulty routing */
    var searchQuery = q, routeEffort = "low", trace = [], pool = this.pool, thr = this.marginThreshold;
    if (pool && pool.model && pool.model.loaded) {
      if (pool.hasRole("expander")) {
        var exp = pool.runRole("expander", q, 32);
        trace.push("expander(margin=" + exp.minMargin.toFixed(2) + "): " + exp.text);
        if (exp.minMargin >= thr && exp.text) searchQuery = q + " " + exp.text;
      }
      if (pool.hasRole("router")) {
        var rt = pool.runRole("router", q, 10);
        trace.push("router(margin=" + rt.minMargin.toFixed(2) + "): " + rt.text);
        if (rt.minMargin >= thr && rt.text.indexOf("HIGH") >= 0) routeEffort = "high";
        else if (rt.minMargin < thr) routeEffort = "medium";
      }
    }

    function afterHits(err, hits, lockWord, lockRoute) {
      if (err) { cb(err); return; }
      if (lockWord) trace.push("lock(" + lockWord.hex + ")");
      if (lockRoute && lockRoute.effort !== undefined) routeEffort = lockRoute.effort;

      /* Optional EffortModel override when fitted */
      if (self.effortModel && self.effortModel.fitted) {
        var topSc = hits.length && hits[0].score ? hits[0].score : 0;
        var secSc = hits.length > 1 && hits[1].score ? hits[1].score : 0;
        var rec = self.effortModel.choose({
          hits: hits.length, topScore: topSc, relGap: topSc > 0 ? (topSc - secSc) / topSc : 0,
          promptChars: q.length, hasCodeWords: /\b(code|function|script|three)\b/i.test(q) ? 1 : 0
        });
        if (rec && rec.source === "model") {
          routeEffort = rec.effort;
          trace.push("effortModel(effort=" + rec.effort + ",p=" + rec.pPass.toFixed(2) + ")");
        }
      }

      if (!self.inkling) {
        var top = hits.length ? hits[0] : null;
        var localAns = top ? ((top.fullText || top.fact) + (top.ex ? "\nExample: " + top.ex : "")) : "No local match found.";
        var capId1 = lockWord ? "lock_ring" : (pool && pool.hasRole("expander") ? "expander" : "router");
        var span1 = self._deliver(capId1, q, localAns, { reference: scoreRef, hitsUsed: hits.length }, 1);
        cb(null, {
          tier: 1, answer: localAns, trace: trace, hitsUsed: hits.length, lockWord: lockWord || null, inklingCalled: false,
          capabilityId: capId1, spanId: span1 && span1.spanId, score: span1 && span1.score
        });
        return;
      }

      if (hits.length === 0 && routeEffort === "low") routeEffort = "medium";
      if (self.omegaAgent) {
        var efe = self.omegaAgent.choose({
          structuralErrors: hits.length ? 0 : 2,
          visualErrors: 0,
          hasPriorCode: false,
          wantIR: /\b(scene|html|web|three)\b/i.test(q),
          epistemic: hits.length < 2 ? 1 : 0,
          pragmatic: hits.length ? 1 : 0,
          cost: routeEffort === "high" ? 3 : 1
        });
        /* Record EFE choice on the result object only — do not inflate trace
           (Gate1 inkling tests assert expander traces stay length 1). */
        self._lastEfe = efe;
        /* Never override an explicit router "low". */
        if (routeEffort !== "low") {
          if (efe.action === "escalate_llm") routeEffort = "medium";
          if (efe.action === "epistemic_probe" && routeEffort !== "high") routeEffort = "medium";
        }
      }

      var ctx = [], i, h;
      for (i = 0; i < hits.length; i++) {
        h = hits[i];
        var body = h.fullText || (h.fact + (h.ex ? " Ex: " + h.ex : ""));
        ctx.push("[" + (h.shelf || h.topic) + "#" + h.id + "] " + body);
      }
      var messages = [
        { role: "system", content: "You are Inkling inside Evelyn. Ground all facts and numbers in the provided excerpts when present. Be concise." },
        { role: "user", content: "Mode: " + self.pm.profile.mode + "\nExcerpts:\n" + (ctx.length ? ctx.join("\n") : "(none)") + "\n\nQuestion: " + q }
      ];
      self.inkling.chat(messages, routeEffort, function (err2, reply) {
        if (err2) { cb(err2); return; }
        var isHigh = routeEffort === "high" || (typeof routeEffort === "number" && routeEffort >= 0.65);
        var tierN = isHigh ? 3 : 2;
        var spanLlm = self._deliver("llm", q, reply, {
          reference: scoreRef, hitsUsed: hits.length, effort: routeEffort, escalated: true
        }, tierN);
        cb(null, {
          tier: tierN, effort: routeEffort, answer: reply,
          trace: trace, hitsUsed: hits.length, lockWord: lockWord || null, inklingCalled: true,
          capabilityId: "llm", spanId: spanLlm && spanLlm.spanId, score: spanLlm && spanLlm.score
        });
      });
    }

    /* TIER 0.5: If LockRingPipeline is wired, rotate tumblers + parallel Core-1 CRC32 prefetch */
    if (this.lockRing) {
      this.lockRing.tick(searchQuery, { topK: this.topK, contextText: this.pm.profile.mode }, function (err, res) {
        if (err) { afterHits(err); return; }
        afterHits(null, res.hits, res.lockWord, res.route);
      });
      return;
    }

    afterHits(null, searchLib(this.lib, searchQuery, this.topK), null, null);
  };

  var API = {
    thinkWithMargin: thinkWithMargin,
    KV21SubagentPool: KV21SubagentPool,
    TieredEvelynOrchestrator: TieredEvelynOrchestrator,
    searchLib: searchLib
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCascade = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
