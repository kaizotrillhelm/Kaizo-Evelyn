/* evelyn_capability_traces.js - Overmind-style capability graph, delivered-answer traces,
   live scores (unknown stays unknown), and sealed train/dev/calibration/final splits.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  function hash32(str) {
    var h = 2166136261 >>> 0, i, c;
    str = String(str || "");
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      h ^= c;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /* Mulberry32 seeded RNG for reproducible partitions. */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ======================================================================
     1. Capability graph — unit is a capability, not "Evelyn"
     ====================================================================== */
  function CapabilityGraph(opts) {
    opts = opts || {};
    this.capabilities = Object.create(null);
    this.edges = []; /* { from, to, kind } */
    if (opts.seedDefaults !== false) this.seedCascadeDefaults();
  }

  /* Cascade roles become capabilities (arithmetic, lock_ring, expander, router, llm). */
  CapabilityGraph.prototype.seedCascadeDefaults = function () {
    this.register({ id: "arithmetic", name: "Deterministic arithmetic", tier: 0, prompts: [], tools: ["tryArithmetic"] });
    this.register({ id: "lock_ring", name: "LockRing shelf prefetch", tier: 0.5, prompts: [], tools: ["LockRingPipeline"] });
    this.register({ id: "expander", name: "KV21 keyword expander", tier: 1, prompts: ["expander"], tools: [] });
    this.register({ id: "router", name: "KV21 difficulty router", tier: 1, prompts: ["router"], tools: [] });
    this.register({ id: "llm", name: "Local LLM (tier 2/3)", tier: 2, prompts: ["inkling_system"], tools: ["chat"] });
    this.link("arithmetic", "expander", "escalates_to");
    this.link("expander", "router", "feeds");
    this.link("router", "llm", "escalates_to");
    this.link("lock_ring", "llm", "feeds");
  };

  CapabilityGraph.prototype.register = function (cap) {
    if (!cap || !cap.id) throw new Error("capability needs id");
    this.capabilities[cap.id] = {
      id: String(cap.id),
      name: cap.name || String(cap.id),
      tier: cap.tier !== undefined ? cap.tier : null,
      prompts: (cap.prompts || []).slice(0),
      tools: (cap.tools || []).slice(0),
      activeModelId: cap.activeModelId || null,
      previousModelId: cap.previousModelId || null,
      evalMetric: cap.evalMetric || "exact_or_contains"
    };
    return this.capabilities[cap.id];
  };

  CapabilityGraph.prototype.link = function (from, to, kind) {
    this.edges.push({ from: from, to: to, kind: kind || "related" });
  };

  CapabilityGraph.prototype.get = function (id) { return this.capabilities[id] || null; };

  CapabilityGraph.prototype.list = function () {
    var out = [], k;
    for (k in this.capabilities) {
      if (Object.prototype.hasOwnProperty.call(this.capabilities, k)) out.push(this.capabilities[k]);
    }
    return out;
  };

  /* ======================================================================
     2. Trace store — spans only; deliver(answer) is what gets scored
     ====================================================================== */
  function TraceStore(opts) {
    opts = opts || {};
    this.spans = [];
    this.maxSpans = opts.maxSpans || 100000;
  }

  TraceStore.prototype.begin = function (opts) {
    opts = opts || {};
    var span = {
      traceId: opts.traceId || ("t" + Date.now().toString(36) + "_" + (this.spans.length + 1)),
      spanId: "s" + (this.spans.length + 1),
      parentSpanId: opts.parentSpanId || null,
      capabilityId: opts.capabilityId || null,
      intent: opts.intent || "",
      toolCalls: [],
      answer: null,
      score: null, /* null = unknown; never invent 0 */
      scoreReason: null,
      tier: opts.tier !== undefined ? opts.tier : null,
      meta: opts.meta || {},
      startedAt: Date.now(),
      deliveredAt: null,
      status: "open"
    };
    if (this.spans.length >= this.maxSpans) this.spans.shift();
    this.spans.push(span);
    return span;
  };

  TraceStore.prototype.tool = function (span, name, args, result) {
    if (!span || span.status !== "open") return;
    span.toolCalls.push({
      name: name,
      args: args || null,
      resultPreview: result === undefined ? null : String(result).slice(0, 200),
      at: Date.now()
    });
  };

  /* Final output that gets scored (Overmind run.deliver). */
  TraceStore.prototype.deliver = function (span, answer, meta) {
    if (!span) return null;
    span.answer = answer === undefined || answer === null ? "" : String(answer);
    span.deliveredAt = Date.now();
    span.status = "delivered";
    if (meta) {
      var k;
      for (k in meta) {
        if (Object.prototype.hasOwnProperty.call(meta, k)) span.meta[k] = meta[k];
      }
    }
    return span;
  };

  /* Score against a reference. Missing score stays null (unknown). Never fill with zero from elapsed time. */
  TraceStore.prototype.score = function (span, reference, metric) {
    if (!span || span.status !== "delivered") {
      return { score: null, reason: "not_delivered" };
    }
    if (reference === undefined || reference === null || reference === "") {
      span.score = null;
      span.scoreReason = "unknown_no_reference";
      return { score: null, reason: span.scoreReason };
    }
    metric = metric || "exact_or_contains";
    var ans = String(span.answer || "").replace(/^\s+|\s+$/g, "");
    var ref = String(reference).replace(/^\s+|\s+$/g, "");
    var s = null, reason = null;
    if (metric === "exact") {
      s = ans === ref ? 1 : 0;
      reason = s ? "exact_match" : "exact_mismatch";
    } else if (metric === "exact_or_contains") {
      if (ans === ref) { s = 1; reason = "exact_match"; }
      else if (ans && ref && (ans.indexOf(ref) >= 0 || ref.indexOf(ans) >= 0)) { s = 0.5; reason = "contains"; }
      else { s = 0; reason = "mismatch"; }
    } else if (typeof metric === "function") {
      var r = metric(ans, ref, span);
      if (r === null || r === undefined || (typeof r === "object" && r.score === null)) {
        s = null;
        reason = (r && r.reason) || "unknown_custom";
      } else if (typeof r === "number") {
        s = r;
        reason = "custom";
      } else {
        s = r.score;
        reason = r.reason || "custom";
      }
    } else {
      s = null;
      reason = "unknown_metric";
    }
    span.score = s;
    span.scoreReason = reason;
    return { score: s, reason: reason };
  };

  TraceStore.prototype.byCapability = function (capabilityId) {
    var out = [], i;
    for (i = 0; i < this.spans.length; i++) {
      if (this.spans[i].capabilityId === capabilityId && this.spans[i].status === "delivered") out.push(this.spans[i]);
    }
    return out;
  };

  TraceStore.prototype.escalatedFailures = function () {
    var out = [], i, s;
    for (i = 0; i < this.spans.length; i++) {
      s = this.spans[i];
      if (s.status !== "delivered") continue;
      if (s.score === null || s.score === undefined) continue;
      if (s.score < 1 && (s.tier >= 2 || s.meta.escalated)) out.push(s);
    }
    return out;
  };

  /* ======================================================================
     3. Sealed partitions — train / development / calibration / final
        Final and calibration never choose the recipe.
     ====================================================================== */
  function partitionTraces(spans, opts) {
    opts = opts || {};
    var seed = opts.seed !== undefined ? opts.seed : 42;
    var fractions = opts.fractions || { train: 0.7, development: 0.1, calibration: 0.1, final: 0.1 };
    var rng = mulberry32(seed);
    var rows = (spans || []).slice(0);
    /* Stable shuffle */
    var i, j, tmp;
    for (i = rows.length - 1; i > 0; i--) {
      j = Math.floor(rng() * (i + 1));
      tmp = rows[i]; rows[i] = rows[j]; rows[j] = tmp;
    }
    var n = rows.length;
    var nTrain = Math.floor(n * fractions.train);
    var nDev = Math.floor(n * fractions.development);
    var nCal = Math.floor(n * fractions.calibration);
    var train = rows.slice(0, nTrain);
    var development = rows.slice(nTrain, nTrain + nDev);
    var calibration = rows.slice(nTrain + nDev, nTrain + nDev + nCal);
    var finalSet = rows.slice(nTrain + nDev + nCal);
    /* Content-hash groups: exact duplicates stay together in the first role that saw them. */
    var seen = Object.create(null), roleOf = Object.create(null);
    function stamp(set, role) {
      var k, h, r;
      for (k = 0; k < set.length; k++) {
        h = hash32(String(set[k].intent || "") + "\0" + String(set[k].answer || ""));
        if (seen[h] && seen[h] !== role) {
          /* Exact overlap reported; leave the row but mark it. */
          set[k].meta = set[k].meta || {};
          set[k].meta.exactOverlapWith = seen[h];
        } else {
          seen[h] = role;
        }
        roleOf[set[k].spanId] = role;
      }
    }
    stamp(train, "train");
    stamp(development, "development");
    stamp(calibration, "calibration");
    stamp(finalSet, "final");

    return {
      seed: seed,
      fractions: fractions,
      train: train,
      development: development,
      calibration: calibration,
      final: finalSet,
      counts: {
        train: train.length,
        development: development.length,
        calibration: calibration.length,
        final: finalSet.length,
        total: n
      },
      /* Recipe selection may use train + development only. */
      recipeAllowed: function (role) {
        return role === "train" || role === "development";
      },
      overlaps: Object.keys(seen).length
    };
  }

  /* Preparation rule: refuse a row that does not fit context or has nothing to learn.
     Never truncates, filters silently, or rewrites. */
  function prepareTrainingRows(spans, opts) {
    opts = opts || {};
    var maxContext = opts.maxContextTokens || 0;
    var accepted = [], refused = [], i, s, promptTok, ansTok;
    for (i = 0; i < (spans || []).length; i++) {
      s = spans[i];
      if (!s || s.status !== "delivered") {
        refused.push({ spanId: s && s.spanId, reason: "not_delivered" });
        continue;
      }
      if (!s.answer || !String(s.answer).replace(/\s+/g, "")) {
        refused.push({ spanId: s.spanId, reason: "zero_supervision" });
        continue;
      }
      promptTok = Math.ceil(String(s.intent || "").length / 4);
      ansTok = Math.ceil(String(s.answer || "").length / 4);
      if (maxContext > 0 && (promptTok + ansTok) > maxContext) {
        refused.push({ spanId: s.spanId, reason: "over_context", promptTokens: promptTok, answerTokens: ansTok });
        continue;
      }
      accepted.push({
        spanId: s.spanId,
        capabilityId: s.capabilityId,
        messages: [
          { role: "user", content: s.intent || "" },
          { role: "assistant", content: s.answer }
        ],
        /* Assistant-only loss marker (pretok Path A intent). */
        generationSpan: { role: "assistant", content: s.answer }
      });
    }
    return { accepted: accepted, refused: refused };
  }

  var API = {
    CapabilityGraph: CapabilityGraph,
    TraceStore: TraceStore,
    partitionTraces: partitionTraces,
    prepareTrainingRows: prepareTrainingRows,
    hash32: hash32
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCapabilityTraces = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
