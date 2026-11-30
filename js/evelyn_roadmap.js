/* evelyn_roadmap.js - Sixteen AI-engineering curriculum levels mapped onto Evelyn modules.
   Lesson sentences are original. A gap line is where Evelyn has no matching teacher yet.
   Inspired by the structure of public AI-engineer roadmaps (not a copy of their text).
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var LEVELS = [
    { id: 0, name: "Software engineering fundamentals", evelyn: "caldarium/evelyn_code_forge.js, evelyn_ast_ide.js", gap: null },
    { id: 1, name: "How language models work", evelyn: "js/evelyn_core.js (TNY2), js/evelyn_roy3.js, js/how_to_make_evelyn.html (roofline & KV labs)", gap: null },
    { id: 2, name: "Talking to model servers", evelyn: "js/evelyn_llm.js (preset magnitude), js/evelyn_gguf_driver.js (createMagnitudeDriver), js/evelyn_ai_gateway.js (AdmissionLedger)", gap: null },
    { id: 3, name: "Writing clear instructions", evelyn: "js/evelyn_skills.js, caldarium/evelyn_voice_guard.js", gap: null },
    { id: 4, name: "Retrieval and shelves", evelyn: "js/evelyn_stream.js OffsetShelfStore, js/evelyn_lock_ring.js, js/evelyn_memo.js", gap: null },
    { id: 5, name: "Agents and tools", evelyn: "js/evelyn_inkling_agent.js, js/evelyn_codemode_mcp.js, js/evelyn_mcp_isa.js", gap: null },
    { id: 6, name: "Managing a long context", evelyn: "js/evelyn_session_pin.js, js/evelyn_cascade.js (capability deliver/score), js/evelyn_memory_budget.js, js/evelyn_speculate.js (MeasuredDrafterPolicy)", gap: null },
    { id: 7, name: "Checking answers", evelyn: "js/evelyn_inkling_codeloop.js verifiers, js/test/*", gap: null },
    { id: 8, name: "Keeping agents safe", evelyn: "caldarium/evelyn_sentinel.js, evelyn_charter.js, js/evelyn_sandbox_shield.js", gap: null },
    { id: 9, name: "Designing a whole system", evelyn: "README architecture sections, caldarium concourse, js/evelyn_infer_engine.js (PagedKV + CB + P/D), HOW_TO_MAKE_EVELYN.md", gap: null },
    { id: 10, name: "Shipping and watching a build", evelyn: "tests/run_all.js, js/test/evelyn_skills_bench.js, js/test/test_infer_gateway.js, js/test/test_magnitude_overmind.js, js/evelyn_ai_gateway.js (FinOps/p99/KEDA + AdmissionLedger)", gap: null },
    { id: 11, name: "Using hosted model platforms", evelyn: "js/evelyn_llm.js presets (optional local only)", gap: "Evelyn stays local-first; cloud platform labs are a listed gap." },
    { id: 12, name: "Images, sound and video", evelyn: "js/evelyn_visual_craft.js, js/evelyn_pbr_math.js, skill_caldera_graphics.js", gap: "Speech-to-speech is a listed gap (PersonaPlex weights not shipped)." },
    { id: 13, name: "Fine-tuning when prompting is not enough", evelyn: "js/evelyn_improve_loop.js (prompt then finetune), js/evelyn_capability_traces.js, js/evelyn_activation.js, js/evelyn_train.js, js/evelyn_continual_train.js, tools/train_roy3*.py", gap: null },
    { id: 14, name: "Portfolio projects", evelyn: "examples/threejs/*, caldarium book games, invention loop", gap: null },
    { id: 15, name: "Explaining trade-offs under pressure", evelyn: "js/evelyn_bigo_lesson.js, CREDITS and README measured-vs-unmeasured notes", gap: null }
  ];

  function level(id) {
    id = id | 0;
    if (id < 0 || id >= LEVELS.length) return null;
    return LEVELS[id];
  }

  function all() { return LEVELS.slice(0); }

  function gaps() {
    return LEVELS.filter(function (L) { return !!L.gap; });
  }

  function lessonLine(id) {
    var L = level(id);
    if (!L) return null;
    var line = "Level " + L.id + " — " + L.name + ". Start in " + L.evelyn + ".";
    if (L.gap) line += " Gap: " + L.gap;
    return line;
  }

  var API = {
    LEVELS: LEVELS,
    level: level,
    all: all,
    gaps: gaps,
    lessonLine: lessonLine
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynRoadmap = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
