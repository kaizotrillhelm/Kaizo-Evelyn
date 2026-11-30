/* evelyn_activation.js - Atomic model/prompt activation with rollback (Overmind rule).
   Previous model keeps serving until the new one is warmed and a backtest on the
   capability's own traces passes. Probes and optimiser traffic do not count as real use.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Cap = null;
  try { Cap = isNode ? require("./evelyn_capability_traces.js") : root.EvelynCapabilityTraces; } catch (e0) { Cap = null; }

  function ModelRegistry(opts) {
    opts = opts || {};
    this.models = Object.create(null);
    this._seq = 0;
  }

  ModelRegistry.prototype.register = function (entry) {
    entry = entry || {};
    if (!entry.id) {
      this._seq++;
      entry.id = "model_" + this._seq;
    }
    this.models[entry.id] = {
      id: String(entry.id),
      kind: entry.kind || "prompt", /* prompt | tiny_weights | adapter | remote */
      prompt: entry.prompt || null,
      weightsRef: entry.weightsRef || null,
      meta: entry.meta || {},
      registeredAt: Date.now()
    };
    return this.models[entry.id];
  };

  ModelRegistry.prototype.get = function (id) { return this.models[id] || null; };

  /* Per-capability activation with previous kept live until verify succeeds. */
  function ActivationController(opts) {
    opts = opts || {};
    this.graph = opts.graph || (Cap ? new Cap.CapabilityGraph() : null);
    this.registry = opts.registry || new ModelRegistry();
    this.traceStore = opts.traceStore || (Cap ? new Cap.TraceStore() : null);
    this.minBacktestScore = opts.minBacktestScore !== undefined ? opts.minBacktestScore : 0.5;
    this.minBacktestRows = opts.minBacktestRows !== undefined ? opts.minBacktestRows : 1;
    this.activations = Object.create(null); /* capabilityId -> state */
    this.events = [];
  }

  ActivationController.prototype._state = function (capabilityId) {
    if (!this.activations[capabilityId]) {
      this.activations[capabilityId] = {
        capabilityId: capabilityId,
        activeModelId: null,
        previousModelId: null,
        pendingModelId: null,
        status: "empty", /* empty | active | pending_verify | rolled_back */
        lastBacktest: null,
        connectionUse: 0 /* only successful application traffic advances this */
      };
    }
    return this.activations[capabilityId];
  };

  ActivationController.prototype.getActive = function (capabilityId) {
    var st = this._state(capabilityId);
    return st.activeModelId ? this.registry.get(st.activeModelId) : null;
  };

  ActivationController.prototype.getPrevious = function (capabilityId) {
    var st = this._state(capabilityId);
    return st.previousModelId ? this.registry.get(st.previousModelId) : null;
  };

  /* Record real application use (not probes / optimiser). */
  ActivationController.prototype.recordUse = function (capabilityId, opts) {
    opts = opts || {};
    if (opts.probe || opts.optimiser) return false;
    var st = this._state(capabilityId);
    st.connectionUse++;
    return true;
  };

  /* Backtest: replay capability traces through a candidate.
     runner(fn): (trace, model) -> { answer } or string.
     scorer optional; default exact_or_contains against delivered answer as reference. */
  ActivationController.prototype.backtest = function (capabilityId, modelId, opts) {
    opts = opts || {};
    var model = this.registry.get(modelId);
    if (!model) return { ok: false, reason: "unknown_model", score: null };
    var spans = [];
    if (opts.spans) spans = opts.spans;
    else if (this.traceStore) spans = this.traceStore.byCapability(capabilityId);
    /* Prefer development role when a partition is supplied. */
    if (opts.partition && opts.partition.development) spans = opts.partition.development.filter(function (s) {
      return s.capabilityId === capabilityId || !s.capabilityId;
    });

    if (spans.length < this.minBacktestRows && !opts.allowEmpty) {
      return { ok: false, reason: "insufficient_traces", score: null, n: spans.length };
    }

    var runner = opts.runner;
    var scorer = opts.scorer;
    var scores = [], i, span, got, ref, s;
    for (i = 0; i < spans.length; i++) {
      span = spans[i];
      if (typeof runner === "function") {
        got = runner(span, model);
        if (got && typeof got === "object") got = got.answer;
      } else {
        /* Default smoke: candidate prompt that echoes intent is scored against the reference answer. */
        got = model.prompt ? String(model.prompt) : "";
      }
      ref = span.meta && span.meta.reference !== undefined ? span.meta.reference : span.answer;
      if (typeof scorer === "function") {
        s = scorer(got, ref, span, model);
        if (s === null || s === undefined) continue; /* unknown — do not invent 0 */
        if (typeof s === "object") s = s.score;
      } else {
        if (ref === undefined || ref === null || ref === "") continue;
        var ans = String(got || "");
        var r = String(ref);
        if (ans === r) s = 1;
        else if (ans && (ans.indexOf(r) >= 0 || r.indexOf(ans) >= 0)) s = 0.5;
        else if (model.prompt && String(span.intent || "") && String(model.prompt).indexOf(String(span.intent).slice(0, 12)) >= 0) s = 0.25;
        else s = 0;
      }
      if (s !== null && s !== undefined) scores.push(s);
    }

    if (!scores.length) {
      return { ok: false, reason: "unknown_scores", score: null, n: spans.length };
    }
    var sum = 0;
    for (i = 0; i < scores.length; i++) sum += scores[i];
    var mean = sum / scores.length;
    var ok = mean >= this.minBacktestScore;
    return {
      ok: ok,
      reason: ok ? "pass" : "below_threshold",
      score: Number(mean.toFixed(4)),
      n: scores.length,
      threshold: this.minBacktestScore
    };
  };

  /* Propose a new model: keep previous active; set pending until verify + backtest pass. */
  ActivationController.prototype.propose = function (capabilityId, modelEntry) {
    var registered = this.registry.register(modelEntry);
    var st = this._state(capabilityId);
    st.pendingModelId = registered.id;
    st.status = "pending_verify";
    this.events.push({ at: Date.now(), type: "propose", capabilityId: capabilityId, modelId: registered.id });
    if (this.graph && this.graph.get(capabilityId)) {
      /* Graph tracks active; pending is controller-local until commit. */
    }
    return { pendingModelId: registered.id, previousModelId: st.activeModelId, status: st.status };
  };

  /* Smoke check + backtest; on success swap atomically and keep previous for rollback. */
  ActivationController.prototype.activate = function (capabilityId, opts) {
    opts = opts || {};
    var st = this._state(capabilityId);
    var pendingId = opts.modelId || st.pendingModelId;
    if (!pendingId) return { ok: false, reason: "no_pending_model" };

    /* Smoke */
    if (typeof opts.smoke === "function") {
      var smoke = opts.smoke(this.registry.get(pendingId));
      if (!smoke || smoke.ok === false) {
        this.events.push({ at: Date.now(), type: "smoke_fail", capabilityId: capabilityId, modelId: pendingId });
        return { ok: false, reason: "smoke_failed", detail: smoke };
      }
    }

    var bt = this.backtest(capabilityId, pendingId, opts);
    st.lastBacktest = bt;
    if (!bt.ok && !opts.force) {
      this.events.push({ at: Date.now(), type: "backtest_fail", capabilityId: capabilityId, modelId: pendingId, backtest: bt });
      return { ok: false, reason: "backtest_failed", backtest: bt, activeModelId: st.activeModelId };
    }

    st.previousModelId = st.activeModelId;
    st.activeModelId = pendingId;
    st.pendingModelId = null;
    st.status = "active";
    if (this.graph && this.graph.get(capabilityId)) {
      var cap = this.graph.get(capabilityId);
      cap.previousModelId = st.previousModelId;
      cap.activeModelId = st.activeModelId;
    }
    this.events.push({
      at: Date.now(), type: "activate", capabilityId: capabilityId,
      modelId: pendingId, previousModelId: st.previousModelId, backtest: bt
    });
    return {
      ok: true,
      activeModelId: st.activeModelId,
      previousModelId: st.previousModelId,
      backtest: bt,
      swapPrompt: this.getModelSwapPrompt(capabilityId)
    };
  };

  ActivationController.prototype.rollback = function (capabilityId) {
    var st = this._state(capabilityId);
    if (!st.previousModelId) return { ok: false, reason: "no_previous" };
    var cur = st.activeModelId;
    st.activeModelId = st.previousModelId;
    st.previousModelId = cur;
    st.pendingModelId = null;
    st.status = "rolled_back";
    if (this.graph && this.graph.get(capabilityId)) {
      var cap = this.graph.get(capabilityId);
      cap.activeModelId = st.activeModelId;
      cap.previousModelId = st.previousModelId;
    }
    this.events.push({ at: Date.now(), type: "rollback", capabilityId: capabilityId, activeModelId: st.activeModelId });
    return { ok: true, activeModelId: st.activeModelId };
  };

  ActivationController.prototype.getModelSwapPrompt = function (capabilityId) {
    var st = this._state(capabilityId);
    var active = st.activeModelId ? this.registry.get(st.activeModelId) : null;
    var prev = st.previousModelId ? this.registry.get(st.previousModelId) : null;
    return {
      capabilityId: capabilityId,
      activeModelId: st.activeModelId,
      previousModelId: st.previousModelId,
      activePrompt: active && active.prompt,
      previousPrompt: prev && prev.prompt,
      status: st.status,
      lastBacktest: st.lastBacktest
    };
  };

  var API = {
    ModelRegistry: ModelRegistry,
    ActivationController: ActivationController
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynActivation = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
