/* evelyn_4test_taxonomy.js - map verifier errors / transcripts to one failure tag for the 4-task bench.
   classifyFailure(ctx) -> { tag, evidence }.
   Classifies from errors + finishReason + abort telemetry ONLY — never from reply/reasoning prose.
   Plain ES5. */
(function (root) {
  "use strict";

  var TAGS = [
    "no_fenced_block",
    "truncation_max_tokens",
    "thinking_exhausted",
    "syntax_parse_error",
    "api_hallucination",
    "dom_interaction_fail",
    "responsive_overflow_9x16",
    "three_scene_graph_fail",
    "visual_craft_fail",
    "repair_stall_repeat",
    "context_overflow",
    "vocab_oov_or_repetition"
  ];

  function joinErrors(ctx) {
    var parts = [], i, e, c, h;
    if (!ctx) return "";
    if (ctx.errors) for (i = 0; i < ctx.errors.length; i++) parts.push(String(ctx.errors[i]));
    if (ctx.visualErrors) for (i = 0; i < ctx.visualErrors.length; i++) parts.push(String(ctx.visualErrors[i]));
    if (ctx.finishReason) parts.push("finish:" + ctx.finishReason);
    if (ctx.exhausted) parts.push("exhausted:" + ctx.exhausted);
    if (ctx.stalled) parts.push("stalled");
    if (ctx.history) {
      for (i = 0; i < ctx.history.length; i++) {
        h = ctx.history[i];
        if (h && h.stage === "stall") parts.push("stalled");
        if (h && h.errors) for (e = 0; e < h.errors.length; e++) parts.push(String(h.errors[e]));
        if (h && h.stage) parts.push("stage:" + h.stage);
      }
    }
    if (ctx.calls && ctx.calls.length) {
      for (i = 0; i < ctx.calls.length; i++) {
        c = ctx.calls[i];
        if (c && c.meta && c.meta.error) parts.push(String(c.meta.error));
        if (c && c.error) parts.push(String(c.error));
        if (c && c.finishReason) parts.push("finish:" + c.finishReason);
      }
    }
    return parts.join("\n");
  }

  function hit(text, re) { return re.test(text); }

  function classifyFailure(ctx) {
    ctx = ctx || {};
    if (ctx.ok) return { tag: null, evidence: "pass" };
    var text = joinErrors(ctx).toLowerCase();
    var evidence = "";

    function yes(tag, why) { return { tag: tag, evidence: why }; }

    if (!ctx.code && (hit(text, /no closed fenced|no fenced|fenced code block|no code block|extractcode/) ||
        (ctx.errors && ctx.errors.length && /fenced|code block/i.test(String(ctx.errors[0]))))) {
      return yes("no_fenced_block", (ctx.errors && ctx.errors[0]) || "no fenced code");
    }
    if (!ctx.code && !text.replace(/\s+/g, "")) {
      return yes("no_fenced_block", "empty reply and no code");
    }

    if (ctx.finishReason === "length" || hit(text, /finish:\s*length|max_tokens|token limit|truncated|cut off by the token/)) {
      return yes("truncation_max_tokens", "finish/length or truncation in transcript");
    }

    if (hit(text, /reasoning_budget|thinking.?exhaust|no answer text.*reasoning|stream aborted \(reasoning/) ||
        ctx.exhausted === "reasoning" || ctx.exhausted === "reasoning_budget") {
      return yes("thinking_exhausted", "reasoning budget used up");
    }

    if (hit(text, /context.?overflow|n_ctx|context size|prompt too long|exceeds.*context|kv cache/)) {
      return yes("context_overflow", "context / n_ctx overflow");
    }

    if (hit(text, /oov|unknown token|subword|repetition|repeats the same|vocab/) ||
        (ctx.arm === "evelyn_solo" && hit(text, /aaaaaaaa|(.{1,8})\1{12,}/))) {
      return yes("vocab_oov_or_repetition", "vocab / repetition signal");
    }

    if (ctx.stalled || hit(text, /stalled|same errors twice|repair stall|stallonrepeat|repeated checker errors/)) {
      return yes("repair_stall_repeat", "repair loop stalled on repeated errors");
    }

    if (hit(text, /did not load|syntaxerror|unexpected token|unexpected end|parse error|is not defined|cannot read prop|vm\.|the code did not load|identifier '.*' has already been declared/)) {
      return yes("syntax_parse_error", "syntax / parse / load");
    }

    if (hit(text, /hallucin|invented api|is not a constructor|not a function.*three|unknown.*three|spotgeometry|instancedmaterial|new three\.buffer\b|new three\.timer\b/)) {
      return yes("api_hallucination", "API / constructor hallucination");
    }

    if (hit(text, /horizontal overflow|scrollwidth|overflow_9x16|overflow at tall|9:16 overflow/)) {
      return yes("responsive_overflow_9x16", "9:16 overflow / scrollWidth");
    }

    if (hit(text, /visual craft|key.?fill|ambient.*ratio|meshs?basic|framing|atmosphere check|fogexp2 missing/)) {
      return yes("visual_craft_fail", "visual craft check");
    }

    if (hit(text, /modal|localstorage|theme toggle|filter|search|catalog|click failed|pageerror|console\.error|detail modal|add item|svg bar|no text input|product categor|catalog cards/)) {
      return yes("dom_interaction_fail", "DOM / interaction verifier fault");
    }

    if (hit(text, /buildscene|scene graph|instancedmesh|not a three|geometry|meshphysical|spotlight|fogexp2|orrery|lighthouse|nothing moves|update\(/)) {
      return yes("three_scene_graph_fail", "three.js scene graph / structural");
    }

    if (!ctx.code) return yes("no_fenced_block", "no code on failure");
    evidence = (ctx.errors && ctx.errors[0]) ? String(ctx.errors[0]).slice(0, 160) : text.slice(0, 160);
    if (ctx.suite === "web" || (ctx.task && String(ctx.task).indexOf("web_") === 0)) {
      return yes("dom_interaction_fail", evidence || "web fail");
    }
    if (ctx.suite === "three" || (ctx.task && String(ctx.task).indexOf("three_") === 0)) {
      return yes("three_scene_graph_fail", evidence || "three fail");
    }
    return yes("syntax_parse_error", evidence || "unclassified failure");
  }

  var API = { classifyFailure: classifyFailure, TAGS: TAGS, joinErrors: joinErrors };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.Evelyn4testTaxonomy = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
