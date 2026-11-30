/* evelyn_improve_loop.js - Overmind-style improve loop for Evelyn:
     1. PromptOptimiser: try prompt / tool / control-flow variants; winner is a git-diff-like patch.
     2. EscalationTrainer: fine-tune tiny Evelyn only on rows the cascade escalated and got wrong,
        with loss on answer tokens only (assistant-only / generation markers).
   Cheap path (prompts) goes first. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Cap = null;
  try { Cap = isNode ? require("./evelyn_capability_traces.js") : root.EvelynCapabilityTraces; } catch (e0) { Cap = null; }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /* Diff two text blobs into a simple unified-ish patch (git-diff shaped, not a real VCS). */
  function textDiff(before, after, path) {
    before = String(before || "");
    after = String(after || "");
    path = path || "prompt.txt";
    if (before === after) return { path: path, changed: false, patch: "" };
    var bLines = before.split("\n"), aLines = after.split("\n");
    var lines = ["--- a/" + path, "+++ b/" + path, "@@"];
    var i, max = Math.max(bLines.length, aLines.length);
    for (i = 0; i < max; i++) {
      var b = i < bLines.length ? bLines[i] : null;
      var a = i < aLines.length ? aLines[i] : null;
      if (b === a) lines.push(" " + (b === null ? "" : b));
      else {
        if (b !== null) lines.push("-" + b);
        if (a !== null) lines.push("+" + a);
      }
    }
    return { path: path, changed: true, patch: lines.join("\n") };
  }

  /* ======================================================================
     1. Prompt / tool / control-flow optimiser
     ====================================================================== */
  function PromptOptimiser(opts) {
    opts = opts || {};
    this.scorer = opts.scorer || null; /* fn(variant, evalRows) -> { score, detail } */
    this.history = [];
  }

  /* variants: [{ id, prompt, tools, controlFlow }]. evalRows: development-only.
     Winner is the variant with the highest score; returns a patch against baseline. */
  PromptOptimiser.prototype.run = function (baseline, variants, evalRows) {
    baseline = baseline || { id: "baseline", prompt: "", tools: [], controlFlow: null };
    variants = variants || [];
    evalRows = evalRows || [];
    var results = [], i, v, scored;
    var baseScore = this._score(baseline, evalRows);
    results.push({ variant: baseline, score: baseScore.score, detail: baseScore.detail, isBaseline: true });

    for (i = 0; i < variants.length; i++) {
      v = variants[i];
      scored = this._score(v, evalRows);
      results.push({ variant: v, score: scored.score, detail: scored.detail, isBaseline: false });
    }

    results.sort(function (a, b) {
      var as = a.score === null || a.score === undefined ? -1e9 : a.score;
      var bs = b.score === null || b.score === undefined ? -1e9 : b.score;
      return bs - as;
    });

    var winner = results[0];
    var patch = textDiff(baseline.prompt || "", (winner.variant && winner.variant.prompt) || "", "capability.prompt");
    var toolPatch = textDiff(
      JSON.stringify(baseline.tools || [], null, 2),
      JSON.stringify((winner.variant && winner.variant.tools) || [], null, 2),
      "capability.tools.json"
    );
    var out = {
      winnerId: winner.variant.id,
      winnerScore: winner.score,
      baselineScore: baseScore.score,
      improved: winner.variant.id !== baseline.id && winner.score !== null &&
        (baseScore.score === null || winner.score > baseScore.score),
      promptPatch: patch,
      toolPatch: toolPatch,
      results: results,
      /* Final / calibration must not choose the recipe — caller must pass development rows. */
      evalRole: "development"
    };
    this.history.push({ at: Date.now(), winnerId: out.winnerId, improved: out.improved });
    return out;
  };

  PromptOptimiser.prototype._score = function (variant, evalRows) {
    if (typeof this.scorer === "function") {
      var r = this.scorer(variant, evalRows);
      if (r === null || r === undefined) return { score: null, detail: "unknown" };
      if (typeof r === "number") return { score: r, detail: null };
      return { score: r.score === undefined ? null : r.score, detail: r.detail || null };
    }
    /* Default: fraction of eval rows whose reference is contained in variant.prompt (smoke). */
    if (!evalRows.length) return { score: null, detail: "unknown_no_eval" };
    var hits = 0, i, row, ref;
    for (i = 0; i < evalRows.length; i++) {
      row = evalRows[i];
      ref = row.meta && row.meta.reference !== undefined ? row.meta.reference : row.answer;
      if (ref && String(variant.prompt || "").indexOf(String(ref).slice(0, 24)) >= 0) hits++;
      else if (row.intent && String(variant.prompt || "").indexOf(String(row.intent).slice(0, 16)) >= 0) hits += 0.25;
    }
    return { score: hits / evalRows.length, detail: { hits: hits, n: evalRows.length } };
  };

  /* ======================================================================
     2. Escalation fine-tune prep — assistant-only loss rows
     ====================================================================== */
  function EscalationTrainer(opts) {
    opts = opts || {};
    this.maxContextTokens = opts.maxContextTokens || 0;
    this.requireEscalated = opts.requireEscalated !== false;
  }

  /* Build training rows from cascade escalated failures only.
     Loss target is the assistant answer (generation markers), never the prompt. */
  EscalationTrainer.prototype.buildFromTraces = function (traceStore, opts) {
    opts = opts || {};
    var spans;
    if (traceStore && typeof traceStore.escalatedFailures === "function") {
      spans = traceStore.escalatedFailures();
    } else {
      spans = (opts.spans || []).filter(function (s) {
        return s && s.status === "delivered" && s.score !== null && s.score < 1 &&
          (s.tier >= 2 || (s.meta && s.meta.escalated));
      });
    }
    if (!this.requireEscalated) {
      spans = (opts.spans || spans).filter(function (s) {
        return s && s.status === "delivered" && s.score !== null && s.score < 1;
      });
    }
    var prepared = Cap && Cap.prepareTrainingRows
      ? Cap.prepareTrainingRows(spans, { maxContextTokens: this.maxContextTokens || opts.maxContextTokens })
      : { accepted: [], refused: [{ reason: "capability_traces_missing" }] };

    /* Annotate every accepted row with generation markers for assistant-only loss. */
    var i, row;
    for (i = 0; i < prepared.accepted.length; i++) {
      row = prepared.accepted[i];
      row.loss = "assistant_only";
      row.chatTemplateNote = "{% generation %} … {% endgeneration %} around assistant content (pretok Path A)";
      row.trainingMessages = [
        { role: "user", content: row.messages[0].content },
        { role: "assistant", content: row.messages[1].content, generation: true }
      ];
    }
    return {
      rows: prepared.accepted,
      refused: prepared.refused,
      count: prepared.accepted.length,
      source: "escalated_failures",
      /* Prompt optimiser should run first; this flag documents the policy. */
      policy: "prompt_then_finetune"
    };
  };

  /* Suggest order of work for a capability. */
  function improvePlan(capabilityId) {
    return [
      { step: 1, action: "optimise_prompts_tools", capabilityId: capabilityId, note: "Winner is a git diff; no new weights." },
      { step: 2, action: "backtest_on_own_traces", capabilityId: capabilityId, note: "Development split only." },
      { step: 3, action: "finetune_escalated_failures", capabilityId: capabilityId, note: "Assistant-only loss; refuse over-context and zero-supervision." },
      { step: 4, action: "atomic_activate", capabilityId: capabilityId, note: "Keep previous model serving until smoke + backtest pass." }
    ];
  }

  var API = {
    PromptOptimiser: PromptOptimiser,
    EscalationTrainer: EscalationTrainer,
    textDiff: textDiff,
    improvePlan: improvePlan
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynImproveLoop = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
