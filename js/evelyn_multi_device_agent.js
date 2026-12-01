/* js/evelyn_multi_device_agent.js
 * Sovereign Multi-Core CPU + Multi-GPU Evelyn Fleet & Cross-Model Interaction Orchestrator.
 *
 * Implements all three heterogeneous execution modes with zero external npm packages:
 *   1. MODE "massive_evelyn" (runMassiveInference):
 *      Simultaneously runs the Evelyn model on multi-core CPU workers (Node worker_threads +
 *      EvelynTurbo WASM SIMD128, Bare-Metal C/ASM daemon, or Browser WebSwarmPool) AND runs the
 *      Evelyn model across ALL available GPU(s) (cuda:0, cuda:1, ... via persistent Python CUDA
 *      daemon, or Browser WebGPU) using a dynamic throughput-weighted work-stealing queue.
 *
 *   2. MODE "cpu_evelyn_gpu_others" (interactCpuEvelynWithGpuModels):
 *      Runs the Evelyn model on the CPU (fast routing, .eshf/OffsetShelfStore grounding,
 *      speculative token drafting, ExactRat/sandbox code execution, and Castle Gate safety checks)
 *      while OTHER models run in the GPU(s) (Sovereign Quartet specialists Kaizo, CandOR,
 *      Phillips++ in ROY3 format across cuda:0..N-1, and/or external OpenAI-compatible HTTP GPU
 *      models via InklingClient / makeAbortableClient), interacting via speculative drafts,
 *      confidence-weighted logit fusion, execution consensus, and targeted critique-repair rounds.
 *
 *   3. MODE "full_spectrum" (interactFullSpectrum):
 *      Runs the Evelyn model on the CPU + ALSO runs the Evelyn model in the GPU(s) (with domain
 *      .tlora cartridge hot-swapping) + ALSO runs OTHER models in the GPU(s) (Kaizo, CandOR,
 *      Phillips++, and/or external HTTP GPU LLMs), combining exact CPU-Evelyn -> GPU-Evelyn
 *      speculative verification, tri-source GPU logit fusion, parallel multi-model candidate
 *      deliberation, and CPU-Evelyn deterministic verification & surgical repair.
 *
 * Plain ES5, zero npm dependencies; runs identically in file:// browsers and Node.js.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(rel, globName) {
    if (isNode) { try { return require(rel); } catch (_e) { return null; } }
    return root[globName] || null;
  }

  var fs = isNode ? require("fs") : null;
  var path = isNode ? require("path") : null;
  var os = isNode ? require("os") : null;
  var cp = isNode ? require("child_process") : null;
  var wt = null;
  if (isNode) { try { wt = require("worker_threads"); } catch (_eWt) { wt = null; } }

  var Core      = soft("./evelyn_core.js", "Evelyn");
  var Roy3      = soft("./evelyn_roy3.js", "EvelynRoy3");
  var Turbo     = soft("./evelyn_turbo.js", "EvelynTurbo");
  var Sub       = soft("./evelyn_subword.js", "EvelynSubword");
  var Stream    = soft("./evelyn_stream.js", "EvelynStream");
  var Ink       = soft("./evelyn_inkling_agent.js", "EvelynInkling");
  var Consensus = soft("./evelyn_consensus.js", "EvelynConsensus");
  var Speculate = soft("./evelyn_speculate.js", "EvelynSpeculate");
  var Trinity   = soft("./evelyn_trinity_hub.js", "EvelynTrinityHub");
  var Hybrid    = soft("./evelyn_hybrid_cpu_gpu.js", "EvelynHybridCpuGpu");
  var Metal     = soft("./evelyn_metal_bridge.js", "EvelynMetalBridge");
  var WebGPU    = soft("./evelyn_webgpu.js", "EvelynWebGPU");
  var WebSwarm  = soft("./evelyn_web_swarm.js", "EvelynWebSwarm");
  var Plato     = soft("./evelyn_platos_key.js", "EvelynPlatosKey");
  var Perms     = soft("./evelyn_permutations.js", "EvelynPermutations");
  var DurableH  = soft("./evelyn_durable_agent_harness.js", "EvelynDurableAgentHarness");
  var VideoGame = soft("./evelyn_video_to_game.js", "EvelynVideoToGame");
  var KaizoSub  = soft("./kaizo_trillhelm_subagents.js", "KaizoTrillhelmSubagents");
  var KaizoNd   = soft("./kaizo_trillhelm_nd_matrix.js", "KaizoTrillhelmNdMatrix");

  var FENCE = String.fromCharCode(96, 96, 96);

  function nowMs() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  function toArrayBuffer(u8OrBuf) {
    if (!u8OrBuf) return null;
    if (u8OrBuf instanceof ArrayBuffer) return u8OrBuf;
    if (u8OrBuf.buffer) {
      return u8OrBuf.buffer.slice(u8OrBuf.byteOffset || 0, (u8OrBuf.byteOffset || 0) + u8OrBuf.byteLength);
    }
    return u8OrBuf;
  }

  function loadTokenizerAny(vocabOrTok) {
    if (!vocabOrTok) return null;
    if (typeof vocabOrTok.encode === "function" && typeof vocabOrTok.decode === "function") return vocabOrTok;
    if (!Sub || !Sub.CodeSubwordTokenizer) return null;
    if (typeof vocabOrTok === "string") {
      if (!fs || !fs.existsSync(vocabOrTok)) return null;
      return Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabOrTok, "utf8")));
    }
    return Sub.CodeSubwordTokenizer.fromJSON(vocabOrTok);
  }

  function loadRoy3Instance(spec) {
    spec = spec || {};
    if (spec.model && spec.model.loaded) return spec.model;
    if (!Roy3 || !Roy3.Roy3Model) return null;
    var tok = loadTokenizerAny(spec.tokenizer || spec.vocabJSON || spec.vocabPath);
    var buf = spec.roy3Buffer ? toArrayBuffer(spec.roy3Buffer) : null;
    if (!buf && spec.modelPath && fs && fs.existsSync(spec.modelPath)) {
      buf = toArrayBuffer(fs.readFileSync(spec.modelPath));
    }
    if (!buf) return null;
    var m = new Roy3.Roy3Model({ tokenizer: tok });
    m.loadFromArrayBuffer(buf, {
      tokenizer: tok,
      streamEmb: !!spec.streamEmb,
      maxCtx: spec.maxCtx || 0,
      modelCount: spec.modelCount || spec.models || 1,
      shareIndex: spec.shareIndex || 0,
      perModelFull: !!spec.perModelFull,
      agents: spec.agents
    });
    /* The live window is this model's share of the agent pool. One model may use the whole
       pool. Several models split it. perModelFull gives each model its own pool. */
    if (spec.tloraBuffer) {
      m.attachLora(toArrayBuffer(spec.tloraBuffer));
    } else if (spec.tloraPath && fs && fs.existsSync(spec.tloraPath)) {
      m.attachLora(toArrayBuffer(fs.readFileSync(spec.tloraPath)));
    }
    if (spec.turbo !== false && Turbo && typeof Turbo.install === "function" && !m._turbo) {
      try { Turbo.install(m, { tokenizer: tok }); } catch (_eT) {}
    }
    return m;
  }

  /* =========================================================================
     1. DOMAIN AFFINITY & SPECIALIST ROUTER (CPU EVELYN ORCHESTRATION BRAIN)
     ========================================================================= */
  function routeDomainAndWeights(query, headsProb, availableIds) {
    var s = String(query || "");
    var w = { evelyn: 1.0, kaizo: 0.75, candor: 0.75, phillips_pp: 0.75 };
    var domain = "general";
    var tloraHint = "";

    if (/\b(three\.js|threejs|buildScene|shader|pbr|mesh|camera|synth|song|lyric|popify|caren|audio|wav|tracker|wuTaeB|apocalyngo|dritchlyssa|kaizostria)\b/i.test(s)) {
      domain = "kaizo_creative_3d_audio";
      w.kaizo = 2.4;
      w.evelyn = 1.25;
      w.phillips_pp = 1.1;
      tloraHint = "lora_threejs_3d.tlora";
    } else if (/\b(opcode|hex|x86|avx2|sse2|nasm|assembly|wasm|rust|no_std|pointer|malloc|simd|c89|c\+\+|kernel|bytecode|register)\b/i.test(s)) {
      domain = "phillips_systems_code";
      w.phillips_pp = 2.5;
      w.evelyn = 1.3;
      tloraHint = "lora_frugal_code.tlora";
    } else if (/\b(scripture|verse|verbatim|bible|history|encyclopedia|treaty|philosophy|candor|citation|archive)\b/i.test(s)) {
      domain = "candor_knowledge_castle";
      w.candor = 2.5;
      w.evelyn = 1.2;
    } else if (/\b(broselow|parkland|triage|burn|hydration|water|solar|braille|wage|flsa|poverty|vape|sensor|disaster|mesh|medicine)\b/i.test(s)) {
      domain = "evelyn_humanitarian_ark";
      w.evelyn = 2.6;
      w.candor = 1.1;
      tloraHint = /broselow|parkland|burn|triage|medicine/i.test(s)
        ? "lora_field_medicine.tlora"
        : (/solar|water|sensor|vape/i.test(s) ? "lora_water_energy_sensors.tlora" : "lora_poverty_access_mesh.tlora");
    } else if (/\b(solve|equation|probability|fraction|rational|matrix|prime|modulo|algebra|sum|product)\b/i.test(s)) {
      domain = "verified_math_code";
      w.evelyn = 1.9;
      w.phillips_pp = 1.8;
      w.candor = 1.2;
      tloraHint = "lora_math_algebra.tlora";
    } else if (/\b(function|javascript|html|css|dom|ui|button|canvas)\b/i.test(s)) {
      domain = "web_and_code";
      w.evelyn = 1.8;
      w.phillips_pp = 1.9;
      w.kaizo = 1.4;
      tloraHint = /\b(html|css|ui|button)\b/i.test(s) ? "lora_webapp_ui.tlora" : "lora_frugal_code.tlora";
    }

    if (headsProb && headsProb.length >= 2) {
      if (headsProb[1] > 0.6) { w.kaizo += 0.6; }
      if (headsProb[0] > 0.65) { w.phillips_pp += 0.35; w.evelyn += 0.25; }
    }

    var ranked = (availableIds || ["evelyn", "kaizo", "candor", "phillips_pp"]).slice(0);
    ranked.sort(function (a, b) {
      var ka = String(a).toLowerCase(), kb = String(b).toLowerCase();
      var wa = w[ka] !== undefined ? w[ka] : 1.0;
      var wb = w[kb] !== undefined ? w[kb] : 1.0;
      return wb - wa;
    });

    return {
      domain: domain,
      weights: w,
      rankedModels: ranked,
      tloraHint: tloraHint
    };
  }

  /* =========================================================================
     1B. QUARTET TRAINING-DISTRIBUTION PROMPT ADAPTER & OUTPUT KIND CLASSIFIER
         Maps casual natural-language GUI prompts cleanly onto the exact
         structured tags ([WEB_APP], [THREE_SCENE], [CINEMA], [ASM_X86_64],
         [CODE_RUST], [CODE_C], [CODE_CPP], [MACHINE_HEX], etc.) that the
         20MB/60MB ROY3 specialists were trained on, while leaving explicit
         [TAG] prompts, custom unit-test verifiers, and toy VOCAB<512 models
         100% untouched.
     ========================================================================= */
  function toHeadlineCase(raw, fallback) {
    var cleaned = String(raw || "")
      .replace(/["'`<>]/g, " ")
      .replace(/\b(please|can|could|would|you|give|make|create|write|build|generate|show|me|a|an|the|some|simple|basic|standalone|interactive|html5?|webpage|website|file|page|with|using|in|for|of|code|example)\b/gi, " ")
      .replace(/[^A-Za-z0-9.+_-]+/g, " ")
      .replace(/^\s+|\s+$/g, "");
    if (!cleaned) return fallback || "Sovereign Studio";
    var words = cleaned.split(/\s+/).slice(0, 5);
    var out = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (/^three\.?js$/i.test(w)) out.push("Three.js");
      else if (/^(js|javascript)$/i.test(w)) out.push("JavaScript");
      else if (/^(webgl|hud|pbr|ui|kpi|cpu|gpu)$/i.test(w)) out.push(w.toUpperCase());
      else out.push(w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
    }
    var joined = out.join(" ");
    if (joined.length < 6) joined = joined + " Studio";
    return joined;
  }

  function classifyExpectedKindFromTag(p) {
    var s = String(p || "");
    if (/^\[THREE_SCENE\]/i.test(s)) return { expectedKind: "html_three", minTokens: 1650, preferredRole: "kaizo", tloraHint: "" };
    if (/^\[WEB_APP\]/i.test(s)) return { expectedKind: "html", minTokens: 1550, preferredRole: "kaizo", tloraHint: "" };
    if (/^\[(CINEMA|KAIZO_PBR)\]/i.test(s)) return { expectedKind: "build_scene", minTokens: 520, preferredRole: "kaizo", tloraHint: "" };
    if (/^\[(CODE_JS|WASM_HEX_JS|MCP_TOOL)\]/i.test(s)) return { expectedKind: "code_js", minTokens: 280, preferredRole: "phillips_pp", tloraHint: "lora_frugal_code.tlora" };
    if (/^\[CODE_C\]/i.test(s)) return { expectedKind: "c", minTokens: 260, preferredRole: "phillips_pp", tloraHint: "" };
    if (/^\[CODE_CPP\]/i.test(s)) return { expectedKind: "cpp", minTokens: 360, preferredRole: "phillips_pp", tloraHint: "" };
    if (/^\[CODE_RUST\]/i.test(s)) return { expectedKind: "rust", minTokens: 300, preferredRole: "phillips_pp", tloraHint: "" };
    if (/^\[ASM_X86_64\]/i.test(s)) return { expectedKind: "asm", minTokens: 520, preferredRole: "phillips_pp", tloraHint: "" };
    if (/^\[(MACHINE_HEX|TRACKER_LLM|BOOK_CINEMA)\]/i.test(s)) return { expectedKind: "json", minTokens: 220, preferredRole: /^\[BOOK_CINEMA\]/i.test(s) ? "candor" : (/^\[TRACKER_LLM\]/i.test(s) ? "kaizo" : "phillips_pp"), tloraHint: "" };
    return { expectedKind: "any", minTokens: 0, preferredRole: "", tloraHint: "" };
  }

  function condenseOverflowIdsAgent(overflowIds, targetLen) {
    var clean = [], idx;
    for (idx = 0; idx < overflowIds.length; idx++) {
      var v = overflowIds[idx] | 0;
      clean.push(v > 1 ? v : 32);
    }
    var cap = Math.max(1, targetLen | 0);
    var n = clean.length;
    if (n === 0) return [];
    if (n <= cap) return clean.slice(0, cap);
    var spanW = cap >= 8 ? Math.min(4, Math.max(1, Math.floor(cap / 8))) : 1;
    var nGroups = Math.max(1, Math.floor(cap / spanW));
    var out = [], seen = Object.create(null);
    for (var g = 0; g < nGroups; g++) {
      var regLo = Math.floor((g * n) / nGroups);
      var regHi = Math.floor(((g + 1) * n) / nGroups);
      if (regHi <= regLo) regHi = Math.min(n, regLo + 1);
      var w = Math.min(spanW, regHi - regLo, cap - out.length);
      if (w <= 0) break;
      var maxStart = Math.max(regLo, regHi - w);
      var bestPos = regLo;
      if (g === nGroups - 1 && maxStart > regLo) {
        bestPos = maxStart;
      } else {
        var stride = Math.max(1, Math.floor((maxStart - regLo) / 16));
        var bestSc = -1;
        for (var pos = regLo; pos <= maxStart; pos += stride) {
          var sc = 0;
          for (var k = 0; k < w; k++) {
            var tk = clean[pos + k];
            sc += tk <= 32 ? 0 : (tk >= 256 ? 4 : (((tk >= 48 && tk <= 57) || (tk >= 65 && tk <= 90) || (tk >= 97 && tk <= 122) || tk === 95) ? 3 : (tk < 127 ? 2 : 1)));
          }
          if (!seen[clean[pos]] && clean[pos] > 32) sc += 2;
          if (sc > bestSc) { bestSc = sc; bestPos = pos; }
        }
      }
      seen[clean[bestPos]] = 1;
      for (var c = 0; c < w; c++) out.push(clean[bestPos + c]);
      if (out.length >= cap) break;
    }
    while (out.length < cap) {
      var midIdx = Math.floor(n / 3) + (out.length % Math.max(1, Math.floor(n / 3)));
      out.push(clean[Math.min(n - 1, midIdx)]);
    }
    return out.slice(0, cap);
  }

  function preparePromptIds95Agent(rawIds, windowCtx) {
    var ctx = Math.max(8, windowCtx | 0);
    var ctx95 = Math.max(2, Math.floor(ctx * 0.95));
    if (ctx95 >= ctx) ctx95 = ctx - 1;
    var rem5 = Math.max(1, ctx - ctx95);
    var clean = [];
    for (var i = 0; i < (rawIds || []).length; i++) {
      var t = rawIds[i] | 0;
      if (t > 1) clean.push(t);
    }
    if (clean.length < ctx95) {
      return { ids: clean, windowCase: "under_95", ctx95: ctx95, rem5: rem5 };
    }
    if (clean.length === ctx95) {
      return { ids: clean, windowCase: "at_95", ctx95: ctx95, rem5: rem5 };
    }
    var head95 = clean.slice(0, ctx95);
    var overflow = clean.slice(ctx95);
    var condBudget = Math.max(1, Math.min(overflow.length, Math.max(1, Math.floor(rem5 / 2))));
    var condensed = condenseOverflowIdsAgent(overflow, condBudget);
    return { ids: head95.concat(condensed), windowCase: "past_95", ctx95: ctx95, rem5: rem5 };
  }

  function adaptQueryForQuartetRoy3(query, modelVocabSize, opts) {
    opts = opts || {};
    var q = String(query || "").replace(/^\s+|\s+$/g, "");
    if (!q || opts.rawPrompt === true || typeof opts.verify === "function" || (modelVocabSize > 0 && modelVocabSize < 512)) {
      return { prompt: q, adapted: false, expectedKind: "any", minTokens: 0, preferredRole: "", tloraHint: "" };
    }

    /* Already has an explicit [TAG] header on the body — keep the entire body untouched */
    if (/^\[[A-Z0-9_]+\]/.test(q)) {
      var tagged = classifyExpectedKindFromTag(q);
      return {
        prompt: q,
        adapted: false,
        expectedKind: tagged.expectedKind,
        minTokens: tagged.minTokens,
        preferredRole: tagged.preferredRole,
        tloraHint: tagged.tloraHint
      };
    }

    /* Leave PAL ExactRat / solve() math queries untouched */
    if (/\bsolve\s*\(|\brational\b|\bfraction\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "any", minTokens: 0, preferredRole: "", tloraHint: "" };
    }

    /* 2026-11-30 Large-Briefs-One-Body Rule (HARD):
       Keep the user's full text intact. Add [THREE_SCENE] or [WEB_APP] onto that SAME body only
       when the text has no tag. Never substitute Gyro-Core, Audio-Prism Plaza, or a canned headline. */
    if (/\b(three\.?js|webgl|3d\s+scene|3d\s+cube|rotating\s+cube|buildScene)\b/i.test(q) ||
        (/\b(cinema|chiaroscuro|kelvin|lighting\s+setup|pbr\s+coastal|clearcoat|instancedmesh|heliostat)\b/i.test(q) && !/\b(dashboard\s*ui|landing\s*page)\b/i.test(q))) {
      var isFnOnly = /\bbuildScene\b/i.test(q) && !/\b(html|webpage|website|page|file)\b/i.test(q);
      return {
        prompt: "[THREE_SCENE] " + q,
        adapted: true,
        expectedKind: isFnOnly ? "build_scene" : "html_three",
        minTokens: isFnOnly ? 380 : 1650,
        preferredRole: "kaizo",
        tloraHint: ""
      };
    }

    if (/\b(html5?|webpage|web\s*page|website|web\s*app|landing\s*page|dashboard\s*ui)\b/i.test(q)) {
      return {
        prompt: "[WEB_APP] " + q,
        adapted: true,
        expectedKind: "html",
        minTokens: 1550,
        preferredRole: "kaizo",
        tloraHint: ""
      };
    }

    /* Non-scene / non-webapp requests keep the user's exact text untouched (zero canned replacement)
       while still providing routing metadata for specialist selection and verification. */
    if (/\b(opcode|machine\s*code|raw\s*hex|bswap)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "json", minTokens: 220, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(avx2|sse2|nasm|x86_64|x86\s+asm|assembly|simd\s+dot)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "asm", minTokens: 520, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(rust|no_std)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "rust", minTokens: 220, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(c\+\+|cpp|constexpr|ringbuf)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "cpp", minTokens: 260, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(c99|c11|xorshift32)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "c", minTokens: 180, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(wasm|webassembly)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "code_js", minTokens: 220, preferredRole: "phillips_pp", tloraHint: "" };
    }
    if (/\b(popify|chart-?pop|klf|caren)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "prose", minTokens: 420, preferredRole: "kaizo", tloraHint: "" };
    }
    if (/\b(tracker|polysynth|vocoder|xy\s*pad|dritchlyssa)\b/i.test(q) && /\b(program|sweep|patch|track)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "json", minTokens: 120, preferredRole: "kaizo", tloraHint: "" };
    }
    if (/\bparkland\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "prose", minTokens: 160, preferredRole: "evelyn", tloraHint: "" };
    }
    if (/\bcandor\b/i.test(q) && /\b(encyclopedia|verbatim|grounding|hallucination|castle)\b/i.test(q)) {
      return { prompt: q, adapted: false, expectedKind: "prose", minTokens: 180, preferredRole: "candor", tloraHint: "" };
    }

    return { prompt: q, adapted: false, expectedKind: "any", minTokens: 0, preferredRole: "", tloraHint: "" };
  }

  /* =========================================================================
     2. MULTI-CORE CPU EVELYN WORKER POOL (NODE WORKER_THREADS + BROWSER FALLBACK)
     ========================================================================= */
  var NODE_CPU_WORKER_SOURCE = [
    '"use strict";',
    'var wt = require("worker_threads");',
    'var fs = require("fs");',
    'var cp = require("child_process");',
    'var d = wt.workerData;',
    'var metalExe = d.metalExe || "";',
    'var useMetal = !!(metalExe && d.modelPath && fs.existsSync(metalExe) && fs.existsSync(d.modelPath));',
    'var m = null;',
    'if (!useMetal) {',
    '  var Roy3 = require(d.roy3ModulePath);',
    '  var Turbo = require(d.turboModulePath);',
    '  var Sub = require(d.subwordModulePath);',
    '  var tok = d.vocabJSON ? Sub.CodeSubwordTokenizer.fromJSON(d.vocabJSON) : null;',
    '  m = new Roy3.Roy3Model({ tokenizer: tok });',
    '  var rawBuf = d.roy3Bytes ? d.roy3Bytes : fs.readFileSync(d.modelPath);',
    '  var ab = rawBuf.buffer ? rawBuf.buffer.slice(rawBuf.byteOffset || 0, (rawBuf.byteOffset || 0) + rawBuf.byteLength) : rawBuf;',
    '  m.loadFromArrayBuffer(ab, { tokenizer: tok });',
    '  if (d.tloraBytes) {',
    '    var tb = d.tloraBytes.buffer ? d.tloraBytes.buffer.slice(d.tloraBytes.byteOffset || 0, (d.tloraBytes.byteOffset || 0) + d.tloraBytes.byteLength) : d.tloraBytes;',
    '    m.attachLora(tb);',
    '  } else if (d.tloraPath && fs.existsSync(d.tloraPath)) {',
    '    var tf = fs.readFileSync(d.tloraPath);',
    '    m.attachLora(tf.buffer.slice(tf.byteOffset, tf.byteOffset + tf.byteLength));',
    '  }',
    '  try { Turbo.install(m, { tokenizer: tok }); } catch (_e) {}',
    '}',
    'wt.parentPort.on("message", function (msg) {',
    '  var t0 = Date.now();',
    '  try {',
    '    var out = [], i, pTxt, r;',
    '    var list = msg.prompts || [];',
    '    var maxT = msg.maxTokens || 64;',
    '    for (i = 0; i < list.length; i++) {',
    '      pTxt = String(list[i] || "");',
    '      if (useMetal) {',
    '        var args = [d.modelPath];',
    '        if (d.vocabPath && fs.existsSync(d.vocabPath)) args.push("--vocab", d.vocabPath);',
    '        if (d.tloraPath && fs.existsSync(d.tloraPath)) args.push("--lora", d.tloraPath);',
    '        args.push("--threads", String(d.threadsPerWorker || 1), "--prompt", pTxt, "--max-tokens", String(maxT), "--json");',
    '        var mr = cp.spawnSync(metalExe, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });',
    '        if (mr.status === 0 && mr.stdout) {',
    '          var lines = mr.stdout.trim().split(/\\r?\\n/);',
    '          var jp = JSON.parse(lines[lines.length - 1]);',
    '          out.push({',
    '            localIndex: i,',
    '            text: jp.text || "",',
    '            generatedTokens: jp.steps || 0,',
    '            minMargin: jp.minMargin || 0,',
    '            avgMargin: jp.avgMargin || 0,',
    '            headsProb: jp.headsProb || [],',
    '            tier: jp.tier || "BARE_METAL",',
    '            maxCtx: jp.maxCtx || 0',
    '          });',
    '          continue;',
    '        }',
    '      }',
    '      if (!m) {',
    '        var Roy3F = require(d.roy3ModulePath);',
    '        var SubF = require(d.subwordModulePath);',
    '        var tokF = d.vocabJSON ? SubF.CodeSubwordTokenizer.fromJSON(d.vocabJSON) : null;',
    '        m = new Roy3F.Roy3Model({ tokenizer: tokF });',
    '        var rbF = d.roy3Bytes ? d.roy3Bytes : fs.readFileSync(d.modelPath);',
    '        m.loadFromArrayBuffer(rbF.buffer ? rbF.buffer.slice(rbF.byteOffset || 0, (rbF.byteOffset || 0) + rbF.byteLength) : rbF, { tokenizer: tokF });',
    '      }',
    '      m.reset();',
    '      r = m.thinkWithMargin(pTxt, maxT);',
    '      out.push({',
    '        localIndex: i,',
    '        text: r.text || "",',
    '        generatedTokens: r.steps || 0,',
    '        minMargin: r.minMargin || 0,',
    '        avgMargin: r.avgMargin || 0,',
    '        headsProb: r.headsProb || []',
    '      });',
    '    }',
    '    wt.parentPort.postMessage({ id: msg.id, ok: true, results: out, wallMs: Date.now() - t0, workerIndex: d.workerIndex, bareMetal: useMetal });',
    '  } catch (err) {',
    '    wt.parentPort.postMessage({ id: msg.id, ok: false, error: String(err && err.message || err), workerIndex: d.workerIndex });',
    '  }',
    '});'
  ].join("\n");

  function CpuEvelynWorkerPool(opts) {
    opts = opts || {};
    var hostCores = (isNode && os) ? ((os.cpus() || []).length || 2)
      : ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) ? (navigator.hardwareConcurrency | 0) : 2);
    var defaultWorkers = Math.max(1, Math.min(8, Math.floor(hostCores / 2) || 1));
    this.workerCount = opts.cpuWorkers !== undefined ? Math.max(1, opts.cpuWorkers | 0) : defaultWorkers;
    this.hostCores = hostCores;
    this.modelPath = opts.modelPath || "";
    this.tloraPath = opts.tloraPath || "";
    this.vocabPath = opts.vocabPath || "";
    this.vocabJSON = opts.vocabJSON || ((this.vocabPath && fs && fs.existsSync(this.vocabPath)) ? JSON.parse(fs.readFileSync(this.vocabPath, "utf8")) : null);
    this.roy3Buffer = opts.roy3Buffer ? toArrayBuffer(opts.roy3Buffer) : null;
    this.tloraBuffer = opts.tloraBuffer ? toArrayBuffer(opts.tloraBuffer) : null;
    this._tempFiles = [];
    this.metalExe = (isNode && opts.useBareMetal !== false && Metal && Metal.resolveMetalBinary) ? Metal.resolveMetalBinary() : null;
    this.metalSilicon = (this.metalExe && Metal && Metal.probeSiliconSync) ? Metal.probeSiliconSync() : null;

    /* Materialize in-memory buffers to temp files when bare-metal evelyn_metal is active so ALL runs use bare-metal! */
    if (this.metalExe && isNode && fs && os && path) {
      var tmpStamp = "evl_metal_" + process.pid + "_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
      if (!this.modelPath && this.roy3Buffer) {
        var tmpM = path.join(os.tmpdir(), tmpStamp + ".roy3");
        fs.writeFileSync(tmpM, Buffer.from(this.roy3Buffer));
        this.modelPath = tmpM;
        this._tempFiles.push(tmpM);
      }
      if (!this.tloraPath && this.tloraBuffer) {
        var tmpL = path.join(os.tmpdir(), tmpStamp + ".tlora");
        fs.writeFileSync(tmpL, Buffer.from(this.tloraBuffer));
        this.tloraPath = tmpL;
        this._tempFiles.push(tmpL);
      }
      if (!this.vocabPath && this.vocabJSON) {
        var tmpV = path.join(os.tmpdir(), tmpStamp + "_vocab.json");
        fs.writeFileSync(tmpV, JSON.stringify(this.vocabJSON), "utf8");
        this.vocabPath = tmpV;
        this._tempFiles.push(tmpV);
      }
    }

    this.localModel = opts.model || loadRoy3Instance({
      modelPath: this.modelPath,
      roy3Buffer: this.roy3Buffer,
      tloraPath: this.tloraPath,
      tloraBuffer: this.tloraBuffer,
      vocabJSON: this.vocabJSON
    });

    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.pending = Object.create(null);
    this.nextMsgId = 1;
    this.multicore = false;
    this.webSwarm = null;
    this.bareMetalActive = !!(this.metalExe && this.modelPath && fs && fs.existsSync(this.modelPath));

    var selfRef = this;
    if (isNode && this._tempFiles.length > 0 && typeof process !== "undefined" && process.on) {
      process.on("exit", function () { selfRef._cleanupTempFiles(); });
    }

    if (opts.useWorkerThreads !== false && isNode && wt && wt.Worker && (this.modelPath || this.roy3Buffer)) {
      try {
        var roy3Mod = path.resolve(__dirname, "evelyn_roy3.js");
        var turboMod = path.resolve(__dirname, "evelyn_turbo.js");
        var subMod = path.resolve(__dirname, "evelyn_subword.js");
        var sharedRoy3 = this.roy3Buffer ? new Uint8Array(this.roy3Buffer) : null;
        var sharedTlora = this.tloraBuffer ? new Uint8Array(this.tloraBuffer) : null;
        var threadsPerWorker = Math.max(1, Math.floor(Math.max(1, hostCores >> 1) / Math.max(1, this.workerCount)));
        var self = this, wIdx;
        for (wIdx = 0; wIdx < this.workerCount; wIdx++) {
          var worker = new wt.Worker(NODE_CPU_WORKER_SOURCE, {
            eval: true,
            workerData: {
              workerIndex: wIdx,
              metalExe: this.bareMetalActive ? this.metalExe : "",
              threadsPerWorker: threadsPerWorker,
              roy3ModulePath: roy3Mod,
              turboModulePath: turboMod,
              subwordModulePath: subMod,
              modelPath: this.modelPath,
              vocabPath: this.vocabPath,
              tloraPath: this.tloraPath,
              vocabJSON: this.vocabJSON,
              roy3Bytes: sharedRoy3,
              tloraBytes: sharedTlora
            }
          });
          (function (wRef) {
            wRef.on("message", function (msg) { self._onWorkerReply(wRef, msg); });
            wRef.on("error", function (err) { self._onWorkerError(wRef, err); });
          })(worker);
          this.workers.push(worker);
          this.idle.push(worker);
        }
        this.multicore = this.workers.length > 0;
      } catch (_eSpawn) {
        this.close();
        this.multicore = false;
      }
    } else if (!isNode && WebSwarm && WebSwarm.WebSwarmPool && opts.useWorkerThreads !== false) {
      this.webSwarm = new WebSwarm.WebSwarmPool({ workers: this.workerCount });
    }
  }

  CpuEvelynWorkerPool.prototype._onWorkerReply = function (worker, msg) {
    var cb = this.pending[msg.id];
    delete this.pending[msg.id];
    this.idle.push(worker);
    this._pump();
    if (cb) {
      if (msg.ok) cb(null, msg);
      else cb(new Error(msg.error || "CPU Evelyn worker failed"));
    }
  };

  CpuEvelynWorkerPool.prototype._onWorkerError = function (_worker, err) {
    var keys = Object.keys(this.pending), i, k, cb;
    this.close();
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      cb = this.pending[k];
      delete this.pending[k];
      if (cb) cb(err);
    }
  };

  CpuEvelynWorkerPool.prototype._pump = function () {
    while (this.multicore && this.idle.length > 0 && this.queue.length > 0) {
      var w = this.idle.pop();
      var job = this.queue.shift();
      var id = this.nextMsgId++;
      this.pending[id] = job.cb;
      w.postMessage({ id: id, prompts: job.prompts, maxTokens: job.maxTokens });
    }
  };

  CpuEvelynWorkerPool.prototype.runChunk = function (prompts, maxTokens, cb) {
    var self = this;
    maxTokens = maxTokens || 64;
    if (this.multicore && this.workers.length > 0) {
      this.queue.push({ prompts: prompts, maxTokens: maxTokens, cb: cb });
      this._pump();
      return;
    }
    setTimeout(function () {
      var t0 = nowMs();
      var out = [], i, r;
      if (self.bareMetalActive && Metal && Metal.runMetalThinkSync) {
        var okMetal = true;
        for (i = 0; i < prompts.length; i++) {
          var mr = Metal.runMetalThinkSync(self.modelPath, String(prompts[i] || ""), maxTokens, {
            binaryPath: self.metalExe,
            vocabPath: self.vocabPath,
            loraPath: self.tloraPath
          });
          if (!mr || typeof mr.text !== "string") { okMetal = false; break; }
          out.push({
            localIndex: i,
            text: mr.text || "",
            generatedTokens: mr.steps || 0,
            minMargin: mr.minMargin || 0,
            avgMargin: mr.avgMargin || 0,
            headsProb: mr.headsProb || [],
            tier: mr.tier || "BARE_METAL",
            maxCtx: mr.maxCtx || 0
          });
        }
        if (okMetal) {
          cb(null, { ok: true, results: out, wallMs: Math.round(nowMs() - t0), workerIndex: 0, bareMetal: true });
          return;
        }
        out.length = 0;
      }
      if (!self.localModel || !self.localModel.loaded) {
        cb(new Error("CpuEvelynWorkerPool has no loaded Roy3Model"));
        return;
      }
      for (i = 0; i < prompts.length; i++) {
        self.localModel.reset();
        r = self.localModel.thinkWithMargin(String(prompts[i] || ""), maxTokens);
        out.push({
          localIndex: i,
          text: r.text || "",
          generatedTokens: r.steps || 0,
          minMargin: r.minMargin || 0,
          avgMargin: r.avgMargin || 0,
          headsProb: r.headsProb || []
        });
      }
      cb(null, { ok: true, results: out, wallMs: Math.round(nowMs() - t0), workerIndex: 0, bareMetal: false });
    }, 0);
  };

  CpuEvelynWorkerPool.prototype._cleanupTempFiles = function () {
    if (!fs || !this._tempFiles) return;
    for (var i = 0; i < this._tempFiles.length; i++) {
      try { if (fs.existsSync(this._tempFiles[i])) fs.unlinkSync(this._tempFiles[i]); } catch (_eU) {}
    }
    this._tempFiles = [];
  };

  CpuEvelynWorkerPool.prototype.close = function () {
    var i;
    for (i = 0; i < this.workers.length; i++) {
      try { this.workers[i].terminate(); } catch (_e) {}
    }
    this.workers = [];
    this.idle = [];
    this.multicore = false;
    if (this.webSwarm) {
      this.webSwarm.close();
      this.webSwarm = null;
    }
    this._cleanupTempFiles();
  };

  /* =========================================================================
     3. PERSISTENT MULTI-GPU DAEMON CLIENT (CUDA 0..N-1 + WEBGPU + ZERO-DEP FALLBACK)
     ========================================================================= */
  function detectAllCudaGpusSync(pythonBinOverride) {
    if (!isNode || !cp) return { available: false, pythonBin: null, gpuCount: 0, gpus: [] };
    var pyInfo = pythonBinOverride ? { pythonBin: pythonBinOverride } : (Hybrid && Hybrid.detectCudaPython ? Hybrid.detectCudaPython() : null);
    if (!pyInfo || !pyInfo.pythonBin) return { available: false, pythonBin: null, gpuCount: 0, gpus: [] };
    var scriptPath = path.resolve(__dirname, "..", "tools", "roy3_multi_gpu_fleet.py");
    if (!fs.existsSync(scriptPath)) return { available: false, pythonBin: pyInfo.pythonBin, gpuCount: 0, gpus: [] };
    try {
      var r = cp.spawnSync(pyInfo.pythonBin, [scriptPath, "--probe-gpus"], { encoding: "utf8", timeout: 12000 });
      if (r.status === 0 && r.stdout) {
        var parsed = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
        return {
          available: !!(parsed && parsed.hasCuda && parsed.gpuCount > 0),
          pythonBin: pyInfo.pythonBin,
          gpuCount: parsed.gpuCount || 0,
          gpus: parsed.gpus || []
        };
      }
    } catch (_eProbe) {}
    return { available: false, pythonBin: pyInfo.pythonBin, gpuCount: 0, gpus: [] };
  }

  function MultiGpuDaemonClient(opts) {
    opts = opts || {};
    this.disableCuda = !!opts.disableCuda;
    this.cudaProbe = this.disableCuda ? { available: false, pythonBin: null, gpuCount: 0, gpus: [] } : detectAllCudaGpusSync(opts.pythonBin);
    this.proc = null;
    this.ready = false;
    this.readyCallbacks = [];
    this.pending = Object.create(null);
    this.nextId = 1;
    this._stdoutBuf = "";

    /* In-memory ROY3 specialist fallback models when running in zero-GPU environments (file:// or CPU-only CI) */
    this.simulatedGpuModels = Object.create(null);
    if (opts.simulatedModels) {
      var k;
      for (k in opts.simulatedModels) {
        if (Object.prototype.hasOwnProperty.call(opts.simulatedModels, k)) {
          this.simulatedGpuModels[k] = loadRoy3Instance(opts.simulatedModels[k]);
        }
      }
    }
  }

  MultiGpuDaemonClient.prototype._ensureDaemon = function (cb) {
    var self = this;
    if (!this.cudaProbe.available || !isNode || !cp) {
      cb(new Error("CUDA daemon not available"));
      return;
    }
    if (this.proc && this.ready) {
      cb(null);
      return;
    }
    this.readyCallbacks.push(cb);
    if (this.proc) return;

    var scriptPath = path.resolve(__dirname, "..", "tools", "roy3_multi_gpu_fleet.py");
    this.proc = cp.spawn(this.cudaProbe.pythonBin, ["-W", "ignore", scriptPath, "--daemon"], {
      stdio: ["pipe", "pipe", "ignore"]
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", function (chunk) {
      self._stdoutBuf += chunk;
      var nl;
      while ((nl = self._stdoutBuf.indexOf("\n")) >= 0) {
        var line = self._stdoutBuf.slice(0, nl).trim();
        self._stdoutBuf = self._stdoutBuf.slice(nl + 1);
        if (!line) continue;
        var msg = null;
        try { msg = JSON.parse(line); } catch (_eJ) { msg = null; }
        if (!msg) continue;
        if (msg.ready && !self.ready) {
          self.ready = true;
          var rCbs = self.readyCallbacks.slice(0);
          self.readyCallbacks = [];
          for (var i = 0; i < rCbs.length; i++) rCbs[i](null);
        } else if (msg.id !== undefined && self.pending[msg.id]) {
          var pCb = self.pending[msg.id];
          delete self.pending[msg.id];
          if (msg.ok === false) pCb(new Error(msg.error || "Multi-GPU daemon error"));
          else pCb(null, msg);
        }
      }
    });
    this.proc.on("error", function (errSpawn) {
      self.proc = null;
      self.ready = false;
      var eCbs = self.readyCallbacks.slice(0);
      self.readyCallbacks = [];
      for (var k = 0; k < eCbs.length; k++) eCbs[k](errSpawn);
    });
    this.proc.on("exit", function () {
      self.proc = null;
      self.ready = false;
      var xCbs = self.readyCallbacks.slice(0);
      self.readyCallbacks = [];
      for (var m = 0; m < xCbs.length; m++) xCbs[m](new Error("Multi-GPU daemon exited before ready"));
      var pKeys = Object.keys(self.pending), j;
      for (j = 0; j < pKeys.length; j++) {
        var fn = self.pending[pKeys[j]];
        delete self.pending[pKeys[j]];
        if (fn) fn(new Error("Multi-GPU daemon exited unexpectedly"));
      }
    });
  };

  MultiGpuDaemonClient.prototype.request = function (payload, cb) {
    var self = this;
    this._ensureDaemon(function (err) {
      if (err) { cb(err); return; }
      var id = self.nextId++;
      payload.id = id;
      self.pending[id] = cb;
      self.proc.stdin.write(JSON.stringify(payload) + "\n");
    });
  };

  MultiGpuDaemonClient.prototype.close = function () {
    if (this.proc) {
      try { this.proc.stdin.write(JSON.stringify({ id: 999999, op: "shutdown" }) + "\n"); } catch (_e1) {}
      try { this.proc.kill(); } catch (_e2) {}
      this.proc = null;
      this.ready = false;
    }
  };

  /* Zero-dependency pure-ES5 simulation of multi-model logit fusion & speculative verify
     when running offline without CUDA GPUs (keeps every API & test 100% deterministic everywhere!). */
  MultiGpuDaemonClient.prototype._simulateMultiModelInteract = function (req) {
    var t0 = nowMs();
    var specs = req.models || [];
    var prompt = String(req.prompt || "");
    var maxTokens = req.maxTokens || 48;
    var cpuDraft = String(req.cpuDraftText || "");
    var models = [], weights = [], i, sp, inst;

    for (i = 0; i < specs.length; i++) {
      sp = specs[i];
      inst = this.simulatedGpuModels[sp.id] || sp.modelInstance || loadRoy3Instance({
        modelPath: sp.roy3Path,
        roy3Buffer: sp.roy3Buffer,
        tloraPath: sp.tloraPath,
        tloraBuffer: sp.tloraBuffer,
        vocabPath: sp.vocabPath,
        vocabJSON: sp.vocabJSON
      });
      if (inst && inst.loaded) {
        this.simulatedGpuModels[sp.id] = inst;
        models.push({ id: sp.id, role: sp.role || sp.id, device: "sim_gpu:" + (i % 2), model: inst });
        weights.push(sp.weight !== undefined ? Number(sp.weight) : 1.0);
      }
    }
    if (!models.length) return { ok: false, error: "No loaded ROY3 models available for multi-model interaction" };

    var candidates = [];
    for (i = 0; i < models.length; i++) {
      var mEntry = models[i];
      var m = mEntry.model;
      m.reset();
      var r = m.thinkWithMargin(prompt, maxTokens);
      var draftMatched = 0;
      while (draftMatched < cpuDraft.length && draftMatched < r.text.length && cpuDraft.charAt(draftMatched) === r.text.charAt(draftMatched)) {
        draftMatched++;
      }
      candidates.push({
        modelId: mEntry.id,
        role: mEntry.role,
        device: mEntry.device,
        text: r.text || "",
        generatedTokens: r.steps || 0,
        draftedTokens: cpuDraft.length,
        acceptedDraftTokens: draftMatched,
        acceptanceRate: cpuDraft.length ? Number((draftMatched / cpuDraft.length).toFixed(4)) : null,
        avgMargin: Number((r.avgMargin || 0).toFixed(4)),
        minMargin: Number((r.minMargin || 0).toFixed(4)),
        headsProb: r.headsProb || [],
        weight: weights[i]
      });
    }

    var sameVocab = true;
    for (i = 1; i < models.length; i++) {
      if (models[i].model.VOCAB !== models[0].model.VOCAB) sameVocab = false;
    }

    var fusion = null;
    if (sameVocab && models.length >= 2 && (req.strategy === "logit_fusion" || req.strategy === "both" || !req.strategy)) {
      var lead = models[0].model;
      var vocabN = lead.VOCAB;
      var minCtx = lead.CTX;
      for (i = 1; i < models.length; i++) if (models[i].model.CTX < minCtx) minCtx = models[i].model.CTX;
      var prep95 = preparePromptIds95Agent(lead._encode(prompt), minCtx);
      var pToks = prep95.ids;
      var dToks = cpuDraft ? lead._encode(cpuDraft) : [];
      var posVec = [];
      for (i = 0; i < models.length; i++) {
        var mi = models[i].model;
        mi.reset();
        var p = 0, ti;
        for (ti = 0; ti < pToks.length && p < mi.CTX - 2; ti++, p++) mi.step(pToks[ti], p, false);
        mi.step(1, p++, true);
        posVec.push(p);
      }
      var outToks = [], stepMargins = [], leaderCounts = {}, dMatches = 0;
      for (i = 0; i < models.length; i++) leaderCounts[models[i].id] = 0;

      var fused = new Float64Array(vocabN);
      for (var step = 0; step < maxTokens; step++) {
        if (posVec[0] >= minCtx - 1) break;
        var v;
        for (v = 0; v < vocabN; v++) fused[v] = 0.0;
        fused[0] = -1e30;

        var bestConf = -1, leaderId = models[0].id;
        for (i = 0; i < models.length; i++) {
          var sc = models[i].model.score;
          var b1 = -1e30, b2 = -1e30, mx = -1e30;
          for (v = 1; v < vocabN; v++) {
            var sv = sc[v];
            if (sv > mx) mx = sv;
            if (sv > b1) { b2 = b1; b1 = sv; }
            else if (sv > b2) b2 = sv;
          }
          var margin = b1 - b2;
          var cw = weights[i] * (0.5 + Math.min(4.0, Math.max(0.05, margin)));
          if (cw > bestConf) { bestConf = cw; leaderId = models[i].id; }
          var zSum = 0.0;
          for (v = 1; v < vocabN; v++) zSum += Math.exp(sc[v] - mx);
          var logZ = mx + Math.log(Math.max(1e-20, zSum));
          for (v = 1; v < vocabN; v++) fused[v] += cw * (sc[v] - logZ);
        }

        if (step < dToks.length && dToks[step] > 1 && dToks[step] < vocabN) {
          fused[dToks[step]] += (req.cpuDraftBoost !== undefined ? Number(req.cpuDraftBoost) : 0.35);
        }

        var chosen = 1, fBest = -1e30, fSec = -1e30;
        for (v = 1; v < vocabN; v++) {
          if (fused[v] > fBest) { fSec = fBest; fBest = fused[v]; chosen = v; }
          else if (fused[v] > fSec) fSec = fused[v];
        }
        stepMargins.push(Number((fBest - fSec).toFixed(4)));
        leaderCounts[leaderId] = (leaderCounts[leaderId] || 0) + 1;
        if (step < dToks.length && chosen === dToks[step]) dMatches++;
        if (chosen <= 1) break;
        outToks.push(chosen);
        for (i = 0; i < models.length; i++) {
          models[i].model.step(chosen, posVec[i]++, true);
        }
      }
      var sumM = 0;
      for (i = 0; i < stepMargins.length; i++) sumM += stepMargins[i];
      fusion = {
        strategy: "logit_fusion",
        text: lead._decode(outToks),
        generatedTokens: outToks.length,
        cpuDraftTokens: dToks.length,
        cpuDraftMatched: dMatches,
        avgFusedMargin: stepMargins.length ? Number((sumM / stepMargins.length).toFixed(4)) : 0,
        minFusedMargin: stepMargins.length ? Math.min.apply(null, stepMargins) : 0,
        modelLeaderSteps: leaderCounts,
        wallMs: Math.round((nowMs() - t0) * 100) / 100
      };
    }

    return {
      ok: true,
      simulatedZeroGpu: true,
      sameVocab: sameVocab,
      participatingModels: models.map(function (x) { return { id: x.id, role: x.role, device: x.device }; }),
      candidates: candidates,
      fusion: fusion,
      wallMs: Math.round((nowMs() - t0) * 100) / 100
    };
  };

  /* Pure-ES5 zero-GPU simulation of paired_gpu_islands (Island 0 on GPU 0 + Island 1 on GPU 1) */
  MultiGpuDaemonClient.prototype._simulatePairedIslands = function (req) {
    var t0 = nowMs();
    var islandsSpec = req.islands || [];
    var outIslands = [];
    for (var i = 0; i < islandsSpec.length; i++) {
      var isl = islandsSpec[i];
      var islId = isl.islandId || ("island_" + i);
      var subOut = this._simulateMultiModelInteract({
        prompt: isl.customPrompt || req.prompt || "",
        maxTokens: req.maxTokens || 64,
        cpuDraftText: req.cpuDraftText || "",
        cpuDraftBoost: req.cpuDraftBoost,
        strategy: "both",
        models: isl.models || []
      });
      var cands = subOut.candidates || [];
      for (var c = 0; c < cands.length; c++) {
        cands[c].islandId = islId;
        cands[c].device = "sim_cuda:" + i;
      }
      if (subOut.fusion) {
        subOut.fusion.islandId = islId;
        subOut.fusion.device = "sim_cuda:" + i;
        subOut.fusion.inVramFusion = false;
        subOut.fusion.strategy = "intra_gpu_logit_fusion";
      }
      outIslands.push({
        islandId: islId,
        device: "sim_cuda:" + i,
        models: (subOut.participatingModels || []).map(function (m) {
          return { id: m.id, role: m.role, device: "sim_cuda:" + i };
        }),
        fusion: subOut.fusion,
        candidates: cands,
        wallMs: subOut.wallMs
      });
    }
    return {
      ok: true,
      simulatedZeroGpu: true,
      mode: "PAIRED_DUAL_GPU_ISLANDS",
      islands: outIslands,
      wallMs: Math.round((nowMs() - t0) * 100) / 100
    };
  };

  /* =========================================================================
     4. MASTER ORCHESTRATOR: EvelynMultiDeviceAgent
     ========================================================================= */
  function EvelynMultiDeviceAgent(opts) {
    opts = opts || {};
    this.directorName = opts.directorName || "Kaizo Trillhelm";
    this.evelynModelPath = opts.evelynModelPath || "";
    this.evelynVocabPath = opts.evelynVocabPath || "";
    this.evelynVocabJSON = opts.evelynVocabJSON || null;
    this.evelynTloraPath = opts.evelynTloraPath || "";
    this.tloraDir = opts.tloraDir || "";

    this.tokenizer = loadTokenizerAny(opts.tokenizer || this.evelynVocabJSON || this.evelynVocabPath);

    /* Durable Production Agent Harness (Anti-Context-Rot Wiki, WAL Scheduler, ProofOfWorkGate, Circuit Breaker, Upgrade Rollback, Vesper-Beat v2) */
    if (DurableH) {
      this.wikiMemory = opts.wikiMemory || new DurableH.PersonalWikiMemory({ storePath: opts.wikiStorePath || null });
      this.dreaming = opts.dreaming || new DurableH.DreamingRuleEngine(opts.dreamingOpts || {});
      this.scheduler = opts.scheduler || new DurableH.DurableTaskScheduler({ walPath: opts.schedulerWalPath || null });
      this.proofGate = opts.proofGate || new DurableH.ProofOfWorkGate();
      this.upgradeManager = opts.upgradeManager || new DurableH.AtomicUpgradeManager({ initialVersion: opts.agentVersion || "3.0.0" });
      this.beatMonitor = opts.beatMonitor || new DurableH.VesperBeatMonitor();
    }

    /* Coordinator CPU Evelyn model (L2/L3 cache-warm for <1 ms routing, heads, drafting & Castle Gates) */
    this.cpuEvelyn = opts.cpuEvelynModel || loadRoy3Instance({
      modelPath: this.evelynModelPath,
      roy3Buffer: opts.evelynRoy3Buffer,
      tloraPath: this.evelynTloraPath,
      tloraBuffer: opts.evelynTloraBuffer,
      tokenizer: this.tokenizer,
      vocabPath: this.evelynVocabPath,
      vocabJSON: this.evelynVocabJSON
    });

    /* Multi-core CPU Evelyn Worker Pool for massive parallel CPU inference */
    this.cpuPool = new CpuEvelynWorkerPool({
      cpuWorkers: opts.cpuWorkers,
      useWorkerThreads: opts.useWorkerThreads,
      model: this.cpuEvelyn,
      modelPath: this.evelynModelPath,
      roy3Buffer: opts.evelynRoy3Buffer,
      tloraPath: this.evelynTloraPath,
      tloraBuffer: opts.evelynTloraBuffer,
      vocabPath: this.evelynVocabPath,
      vocabJSON: this.evelynVocabJSON || (this.tokenizer && this.tokenizer.toJSON ? this.tokenizer.toJSON() : null)
    });

    /* Persistent Multi-GPU Fleet Daemon (cuda:0, cuda:1, ...) + Zero-Dep Fallback */
    this.gpuFleet = new MultiGpuDaemonClient({
      disableCuda: !!opts.disableCuda,
      pythonBin: opts.pythonBin,
      simulatedModels: opts.simulatedGpuModels
    });

    /* Optional Browser WebGPU accelerator for Evelyn */
    this.webgpuEvelyn = (!isNode && WebGPU && WebGPU.hasWebGPU && WebGPU.hasWebGPU() && this.cpuEvelyn)
      ? new WebGPU.WebGpuRoy3(this.cpuEvelyn)
      : null;

    /* GPU Other Models Registry:
       - gpuRoy3Models: array of { id, role, roy3Path / roy3Buffer / modelInstance, vocabPath, tloraPath, device, weight }
       - gpuHttpModels: array of { id, role, url, model, client, weight } (OpenAI-compatible GPU servers: LM Studio, llama-server, Ollama, vLLM) */
    this.gpuRoy3Models = (opts.gpuRoy3Models || []).slice(0);
    this.gpuHttpModels = [];
    var rawHttp = opts.gpuHttpModels || [];
    for (var hi = 0; hi < rawHttp.length; hi++) {
      var hm = rawHttp[hi];
      var clientObj = hm.client || (Consensus && Consensus.makeAbortableClient ? Consensus.makeAbortableClient({
        host: hm.host || "127.0.0.1",
        port: hm.port || 8080,
        model: hm.model || hm.id || "local-gpu-model",
        maxTokens: hm.maxTokens || 1024,
        temperature: hm.temperature !== undefined ? hm.temperature : 0.35
      }) : (Ink && Ink.InklingClient ? new Ink.InklingClient({
        baseUrl: hm.url || ("http://" + (hm.host || "127.0.0.1") + ":" + (hm.port || 8080)),
        model: hm.model || hm.id || "local-gpu-model",
        maxTokens: hm.maxTokens || 1024
      }) : null));
      if (clientObj) {
        this.gpuHttpModels.push({
          id: hm.id || hm.model || ("gpu_http_" + hi),
          role: hm.role || "gpu_external_llm",
          weight: hm.weight !== undefined ? Number(hm.weight) : 1.5,
          client: clientObj
        });
      }
    }

    /* Grounded Shelves & Speculative Drafter on CPU */
    this.shelfStore = opts.shelfStore || null;
    if (!this.shelfStore && Stream && Stream.OffsetShelfStore && Perms && Perms.buildEvelynCorpus) {
      var allRecs = Perms.buildEvelynCorpus().records
        .concat(Perms.buildKaizoCorpus ? Perms.buildKaizoCorpus().records : [])
        .concat(Perms.buildCandorCorpus ? Perms.buildCandorCorpus().records : [])
        .concat(Perms.buildPhillipsPpCorpus ? Perms.buildPhillipsPpCorpus().records : []);
      this.shelfStore = new Stream.OffsetShelfStore();
      this.shelfStore.buildFromRecords(allRecs);
    }

    this.specBridge = Speculate && Speculate.SpeculativeBridge ? new Speculate.SpeculativeBridge({
      draftModel: this.cpuEvelyn,
      initialK: opts.draftTokens || 8,
      maxK: opts.maxDraftTokens || 16,
      marginGate: opts.draftMarginGate !== undefined ? opts.draftMarginGate : 0.35,
      selfDraft: true
    }) : null;

    this.stats = {
      massiveRuns: 0,
      cpuPromptsProcessed: 0,
      gpuPromptsProcessed: 0,
      tier0FastHits: 0,
      mode2Calls: 0,
      mode3Calls: 0,
      repairsTriggered: 0,
      repairsSucceeded: 0
    };
  }

  EvelynMultiDeviceAgent.prototype.status = function () {
    return {
      cpuLoaded: !!(this.cpuEvelyn && this.cpuEvelyn.loaded),
      cpuBackend: this.cpuPool.bareMetalActive ? "evelyn_metal" : "evelyn_roy3_js",
      cpuBareMetalActive: !!this.cpuPool.bareMetalActive,
      cpuBareMetalTier: (this.cpuPool.metalSilicon && this.cpuPool.metalSilicon.activeTier) || null,
      cpuMaxCtx: (this.cpuEvelyn && this.cpuEvelyn.CTX) || 0,
      cpuNominalCtx: (this.cpuEvelyn && this.cpuEvelyn.nominalCtx) || 0,
      cpuHostCores: this.cpuPool.hostCores,
      cpuWorkerThreads: this.cpuPool.multicore ? this.cpuPool.workers.length : 1,
      cpuMulticoreActive: this.cpuPool.multicore,
      cudaAvailable: this.gpuFleet.cudaProbe.available,
      cudaGpuCount: this.gpuFleet.cudaProbe.gpuCount,
      cudaGpus: this.gpuFleet.cudaProbe.gpus,
      webgpuAvailable: !!this.webgpuEvelyn,
      registeredGpuRoy3Models: this.gpuRoy3Models.map(function (m) { return { id: m.id, role: m.role || m.id, device: m.device !== undefined ? m.device : "auto" }; }),
      registeredGpuHttpModels: this.gpuHttpModels.map(function (m) { return { id: m.id, role: m.role }; }),
      stats: this.stats
    };
  };

  /* -------------------------------------------------------------------------
     MODE 1: MASSIVE SIMULTANEOUS CPU EVELYN + MULTI-GPU EVELYN INFERENCE
     Uses a double-ended work-stealing queue:
       - GPU(s) pull large vectorized batches from the front (head ->)
       - Multi-core CPU Evelyn workers pull micro-batches from the back (<- tail)
       - Tier-0 deterministic arithmetic/domain queries resolve instantly in 0 ms
     Both CPU Evelyn and GPU(s) Evelyn work concurrently until head > tail!
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype.runMassiveInference = function (prompts, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var self = this;
    var list = (prompts || []).slice(0);
    var N = list.length;
    if (N === 0) {
      cb(null, { ok: true, mode: "massive_evelyn", results: [], telemetry: { totalPrompts: 0 } });
      return;
    }

    this.stats.massiveRuns++;
    var tWall0 = nowMs();
    var maxTokens = opts.maxTokens || 64;
    var gpuBatchSize = opts.gpuBatchSize || 16;
    var cpuBatchSize = opts.cpuBatchSize || 1;
    var cpuLayersOnGpu = opts.gpuCpuLayers !== undefined ? (opts.gpuCpuLayers | 0) : 0;
    var forceBothSides = opts.ensureBothCpuAndGpu !== false;

    var results = new Array(N);
    var workIndices = [];
    var tier0Hits = 0;

    /* Pass 0: Instant Tier-0 deterministic arithmetic / tool checks on CPU coordinator (0 ms) */
    for (var i = 0; i < N; i++) {
      var qStr = String(list[i] || "");
      var det = (opts.allowTier0FastPath !== false && Trinity && Trinity.tryDeterministicDomainTool)
        ? Trinity.tryDeterministicDomainTool("evelyn", qStr, {})
        : ((opts.allowTier0FastPath !== false && Ink && Ink.tryArithmetic) ? (function () {
          var ar = Ink.tryArithmetic(qStr);
          return ar ? { handled: true, tool: "arithmetic_exact", output: ar.expr + " = " + ar.value } : null;
        })() : null);
      if (det && det.handled) {
        tier0Hits++;
        this.stats.tier0FastHits++;
        results[i] = {
          index: i,
          text: det.output,
          generatedTokens: 1,
          device: "cpu:tier0_deterministic",
          engine: det.tool,
          verified: true
        };
      } else {
        workIndices.push(i);
      }
    }

    if (workIndices.length === 0) {
      cb(null, {
        ok: true,
        mode: "massive_evelyn",
        results: results,
        telemetry: {
          totalPrompts: N,
          tier0FastPrompts: tier0Hits,
          cpuPromptsCompleted: 0,
          gpuPromptsCompleted: 0,
          totalGeneratedTokens: N,
          wallMs: Number((nowMs() - tWall0).toFixed(2))
        }
      });
      return;
    }

    var canUseCudaEvelyn = !!(this.gpuFleet.cudaProbe.available && this.evelynModelPath && this.evelynVocabPath && opts.disableGpu !== true);
    var canUseCpuEvelyn = !!(this.cpuEvelyn && this.cpuEvelyn.loaded && opts.disableCpu !== true);

    /* Reserve at least 1 micro-batch for CPU workers when both CPU & GPU are active and N >= 2
       so CPU Evelyn never sits idle while GPU pulls a single batch on moderate queue sizes! */
    var head = 0;
    var tail = workIndices.length - 1;
    var reservedCpuIndices = [];
    if (canUseCudaEvelyn && canUseCpuEvelyn && forceBothSides && workIndices.length >= 2) {
      var nRes = Math.min(Math.max(1, Math.min(this.cpuPool.workerCount, Math.floor(workIndices.length * 0.2))), workIndices.length - 1);
      for (var rc = 0; rc < nRes; rc++) {
        reservedCpuIndices.unshift(workIndices[tail--]);
      }
    }

    var activeDrainers = 0;
    var finished = false;
    var cpuCompleted = 0, gpuCompleted = 0;
    var cpuTokens = 0, gpuTokens = 0;
    var perDeviceMap = Object.create(null);

    function recordDeviceStat(devName, nPrompts, nToks, ms) {
      if (!perDeviceMap[devName]) {
        perDeviceMap[devName] = { device: devName, promptsCompleted: 0, generatedTokens: 0, computeMs: 0 };
      }
      perDeviceMap[devName].promptsCompleted += nPrompts;
      perDeviceMap[devName].generatedTokens += nToks;
      perDeviceMap[devName].computeMs = Number((perDeviceMap[devName].computeMs + ms).toFixed(2));
    }

    function maybeFinish(err) {
      if (finished) return;
      if (err) {
        finished = true;
        cb(err);
        return;
      }
      if (activeDrainers === 0 && head > tail && reservedCpuIndices.length === 0) {
        finished = true;
        var wallMs = Number((nowMs() - tWall0).toFixed(2));
        var totalToks = cpuTokens + gpuTokens + tier0Hits;
        cb(null, {
          ok: true,
          mode: "massive_evelyn",
          results: results,
          telemetry: {
            totalPrompts: N,
            tier0FastPrompts: tier0Hits,
            cpuPromptsCompleted: cpuCompleted,
            gpuPromptsCompleted: gpuCompleted,
            cpuGeneratedTokens: cpuTokens,
            gpuGeneratedTokens: gpuTokens,
            totalGeneratedTokens: totalToks,
            cpuWorkersUsed: self.cpuPool.multicore ? self.cpuPool.workers.length : (canUseCpuEvelyn ? 1 : 0),
            gpuDevicesUsed: canUseCudaEvelyn ? self.gpuFleet.cudaProbe.gpuCount : 0,
            wallMs: wallMs,
            effectiveTokPerSec: Number((totalToks / Math.max(1e-6, wallMs / 1000.0)).toFixed(1)),
            perDevice: perDeviceMap
          }
        });
      }
    }

    /* GPU Drainer: pulls large multi-GPU waves (gpuBatchSize * gpuCount) from head -> */
    function launchGpuWave() {
      if (!canUseCudaEvelyn || head > tail) return;
      var waveCap = gpuBatchSize * Math.max(1, self.gpuFleet.cudaProbe.gpuCount);
      var picked = [];
      while (head <= tail && picked.length < waveCap) {
        picked.push(workIndices[head++]);
      }
      if (!picked.length) return;
      activeDrainers++;
      var subPrompts = picked.map(function (idx) { return String(list[idx] || ""); });
      self.gpuFleet.request({
        op: "massive_batch",
        prompts: subPrompts,
        modelPath: self.evelynModelPath,
        vocabPath: self.evelynVocabPath,
        tloraPath: opts.tloraPath || self.evelynTloraPath || "",
        cpuLayers: cpuLayersOnGpu,
        maxTokens: maxTokens,
        gpuBatchSize: gpuBatchSize,
        devices: opts.gpuDevices || null
      }, function (errG, respG) {
        activeDrainers--;
        if (errG) {
          /* Resilient fallback: if GPU wave fails, push indices back so CPU workers finish them cleanly! */
          for (var pb = picked.length - 1; pb >= 0; pb--) reservedCpuIndices.push(picked[pb]);
          canUseCudaEvelyn = false;
          if (canUseCpuEvelyn) launchCpuWorkers();
          else maybeFinish(errG);
          return;
        }
        var gOut = respG.results || [];
        for (var j = 0; j < picked.length; j++) {
          var origIdx = picked[j];
          var item = gOut[j] || { text: "", generatedTokens: 0, device: "cuda:0" };
          var nTok = item.generatedTokens || 0;
          gpuCompleted++;
          gpuTokens += nTok;
          self.stats.gpuPromptsProcessed++;
          results[origIdx] = {
            index: origIdx,
            text: item.text || "",
            generatedTokens: nTok,
            headsProb: item.headsProb || null,
            device: item.device || "cuda:0",
            engine: "roy3_cuda_evelyn"
          };
        }
        var pd = (respG.telemetry && respG.telemetry.perDevice) || {};
        for (var dk in pd) {
          if (Object.prototype.hasOwnProperty.call(pd, dk)) {
            recordDeviceStat(dk, pd[dk].promptsCompleted || 0, pd[dk].generatedTokens || 0, pd[dk].computeWallMs || 0);
          }
        }
        if (head <= tail) launchGpuWave();
        maybeFinish(null);
      });
    }

    /* CPU Worker Drainers: each CPU worker thread pulls micro-batches from reservedCpuIndices or <- tail */
    function launchSingleCpuSlot(slotIdx) {
      if (!canUseCpuEvelyn) return;
      var picked = [];
      while (picked.length < cpuBatchSize && reservedCpuIndices.length > 0) {
        picked.push(reservedCpuIndices.shift());
      }
      while (picked.length < cpuBatchSize && head <= tail) {
        picked.push(workIndices[tail--]);
      }
      if (!picked.length) return;
      activeDrainers++;
      var subPrompts = picked.map(function (idx) { return String(list[idx] || ""); });
      self.cpuPool.runChunk(subPrompts, maxTokens, function (errC, respC) {
        activeDrainers--;
        if (errC) { maybeFinish(errC); return; }
        var cOut = respC.results || [];
        var wTag = "cpu:worker_" + (respC.workerIndex !== undefined ? respC.workerIndex : slotIdx);
        var chunkToks = 0;
        for (var k = 0; k < picked.length; k++) {
          var origIdx = picked[k];
          var cItem = cOut[k] || { text: "", generatedTokens: 0 };
          var nt = cItem.generatedTokens || 0;
          cpuCompleted++;
          cpuTokens += nt;
          chunkToks += nt;
          self.stats.cpuPromptsProcessed++;
          results[origIdx] = {
            index: origIdx,
            text: cItem.text || "",
            generatedTokens: nt,
            minMargin: cItem.minMargin,
            avgMargin: cItem.avgMargin,
            headsProb: cItem.headsProb || [],
            device: wTag,
            engine: self.cpuPool.bareMetalActive
              ? ("evelyn_metal" + (cItem.tier ? ":" + cItem.tier : ""))
              : (self.cpuPool.multicore ? "roy3_cpu_worker_simd" : "roy3_cpu_simd")
          };
        }
        recordDeviceStat(wTag, picked.length, chunkToks, respC.wallMs || 0);
        if (reservedCpuIndices.length > 0 || head <= tail) {
          launchSingleCpuSlot(slotIdx);
        }
        maybeFinish(null);
      });
    }

    function launchCpuWorkers() {
      var nSlots = self.cpuPool.multicore ? self.cpuPool.workers.length : 1;
      for (var w = 0; w < nSlots; w++) launchSingleCpuSlot(w);
    }

    if (!canUseCudaEvelyn && !canUseCpuEvelyn) {
      cb(new Error("Neither CPU Evelyn nor GPU Evelyn is loaded"));
      return;
    }

    if (canUseCudaEvelyn) launchGpuWave();
    if (canUseCpuEvelyn) launchCpuWorkers();
  };

  /* -------------------------------------------------------------------------
     INTERNAL: VERIFY & SCORE CANDIDATE ANSWERS ON CPU EVELYN
     Uses deterministic JS sandbox execution (ExactRat/BigZ + unit verifier),
     shelf number/citation grounding, and Persona Castle Gates!
     ------------------------------------------------------------------------- */
  function unwrapCodeFence(src) {
    var s = String(src || "");
    var re = new RegExp(FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE);
    var m = re.exec(s);
    return m ? m[2] : s;
  }

  EvelynMultiDeviceAgent.prototype._verifyAndScoreCandidate = function (query, cand, shelfHits, opts) {
    opts = opts || {};
    var text = String((cand && cand.text) || "");
    var unwrapped = unwrapCodeFence(text);
    var errors = [];
    var execValue = null, execCanonical = null, execRan = false;
    var taskMode = (Consensus && Consensus.classifyTask) ? Consensus.classifyTask(query, opts) : "prose";
    var expectedKind = opts.expectedKind || "any";

    /* 1. Custom caller verifier (e.g. unit test assertions or buildScene verifier) */
    if (typeof opts.verify === "function") {
      var vr = opts.verify(unwrapped, text);
      execRan = true;
      if (!vr || !vr.ok) {
        errors = errors.concat((vr && vr.errors) || ["custom verifier rejected candidate"]);
      }
    } else if (expectedKind === "html" || expectedKind === "html_three") {
      execRan = true;
      if (!/<!DOCTYPE\s+html|<html\b/i.test(unwrapped)) errors.push("missing <!DOCTYPE html> / <html> root");
      if (!/<\/html\s*>/i.test(unwrapped)) errors.push("truncated HTML document (missing </html>)");
      if (!/<body\b[\s\S]*<\/body\s*>/i.test(unwrapped)) errors.push("missing complete <body>...</body>");
      if (/<soyle\b/i.test(unwrapped)) errors.push("corrupted <style> tag");
      if (expectedKind === "html_three" && !/\bTHREE\.|WebGL|<canvas\b/i.test(unwrapped)) {
        errors.push("missing Three.js / WebGL canvas construct");
      }
      var scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
      var sm, scriptCount = 0;
      while ((sm = scriptRe.exec(unwrapped)) !== null) {
        var jsBody = String(sm[1] || "").trim();
        if (jsBody && !/\bsrc\s*=/.test(sm[0])) {
          scriptCount++;
          try {
            var syntaxBody = /\btype\s*=\s*["']module["']/i.test(sm[0])
              ? jsBody.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, "").replace(/^\s*export\s+/gm, "")
              : jsBody;
            new Function(syntaxBody);
          } catch (eHtmlJs) {
            errors.push("inline <script> syntax error: " + String(eHtmlJs && eHtmlJs.message || eHtmlJs));
            break;
          }
        }
      }
      if (expectedKind === "html_three" && scriptCount === 0) {
        errors.push("missing inline <script> logic for Three.js scene");
      }
    } else if (expectedKind === "build_scene") {
      execRan = true;
      if (!/\bfunction\s+buildScene\s*\(/.test(unwrapped)) {
        errors.push("missing function buildScene(THREE)");
      } else {
        try {
          new Function(unwrapped);
        } catch (eBs) {
          errors.push("buildScene JS syntax error: " + String(eBs && eBs.message || eBs));
        }
      }
    } else if (expectedKind === "json") {
      execRan = true;
      try {
        JSON.parse(unwrapped.trim());
      } catch (eJson) {
        errors.push("invalid JSON output: " + String(eJson && eJson.message || eJson));
      }
    } else if (expectedKind === "asm") {
      execRan = true;
      if (!/\b(global|section|ret|v?mov|xmm\d|ymm\d|rax|rdi|rcx)\b/i.test(unwrapped)) {
        errors.push("missing x86_64 assembly mnemonics");
      }
    } else if (expectedKind === "rust") {
      execRan = true;
      if (!/\bfn\s+\w+/.test(unwrapped) || unwrapped.indexOf("{") < 0 || unwrapped.indexOf("}") < 0) {
        errors.push("missing valid Rust fn block");
      }
    } else if (expectedKind === "c" || expectedKind === "cpp") {
      execRan = true;
      if (!/(#include|\b(uint\d+_t|size_t|template|class|struct|void|int|float)\b)/.test(unwrapped) || unwrapped.indexOf("{") < 0 || unwrapped.indexOf("}") < 0) {
        errors.push("missing valid C/C++ definition block");
      }
    } else if (taskMode === "pal_math" && Consensus && Consensus.runSandboxedJs && /\bfunction\s+solve\b|return\s+|console\.log/.test(unwrapped)) {
      /* 2. Deterministic PAL math execution check */
      var palRun = Consensus.runSandboxedJs(unwrapped, { timeoutMs: 1200, seed: 42 });
      execRan = true;
      if (palRun.ok) {
        execValue = palRun.value;
        execCanonical = palRun.canonical;
      } else {
        errors.push("sandbox execution error: " + palRun.error);
      }
    } else if ((taskMode === "code" || expectedKind === "code_js") && /\bfunction\s+\w+\s*\(/.test(unwrapped)) {
      execRan = true;
      try {
        new Function(unwrapped);
      } catch (eSyn) {
        errors.push("syntax error: " + String(eSyn && eSyn.message || eSyn));
      }
    } else if (expectedKind === "code_js") {
      execRan = true;
      try {
        new Function(unwrapped);
      } catch (eSyn2) {
        errors.push("JS syntax error: " + String(eSyn2 && eSyn2.message || eSyn2));
      }
    }

    /* 3. Grounded Shelf Number Check when strictNumbers or excerpts exist */
    if (opts.strictNumbers && shelfHits && shelfHits.length && Ink && Ink.verifyNumbersAgainstHits) {
      var badNums = Ink.verifyNumbersAgainstHits(text, shelfHits, query);
      if (badNums.length) errors.push("ungrounded numbers not in shelf/query: " + badNums.join(", "));
    }

    /* 4. Sovereign Persona Castle Gate (Anti-Snitch, CodeShield, Kaizo Brand Gate, CandOR Verbatim) */
    if (Trinity && Trinity.verifyPersonaOutput) {
      var gatePersona = opts.persona || (cand.role === "kaizo" || cand.role === "candor" || cand.role === "phillips_pp" ? cand.role : "evelyn");
      var gate = Trinity.verifyPersonaOutput(gatePersona, query, unwrapped, shelfHits || [], opts);
      if (!gate.ok) errors = errors.concat(gate.errors);
    }

    /* Compute composite quality score: passing verification >> confidence margin * specialist weight */
    var trimmed = text.replace(/\s+/g, "");
    if (!trimmed) errors.push("empty candidate output");

    var margin = cand.avgMargin !== undefined ? Number(cand.avgMargin) : (cand.avgFusedMargin !== undefined ? Number(cand.avgFusedMargin) : 1.0);
    var weight = cand.weight !== undefined ? Number(cand.weight) : 1.0;
    var score = (errors.length === 0 ? 100.0 : 0.0) + weight * (1.0 + Math.max(0, Math.min(8.0, margin)));
    if (opts.preferredRole && errors.length === 0 && String(cand.role || "").toLowerCase() === String(opts.preferredRole).toLowerCase()) {
      score += 18.0; /* domain-primary specialist priority when verified clean */
    }
    if ((cand.strategy === "logit_fusion" || cand.strategy === "intra_gpu_logit_fusion") && errors.length === 0 && !opts.preferredRole) {
      score += 2.5; /* slight bonus for multi-model consensus logits on general queries */
    }

    return {
      ok: errors.length === 0,
      errors: errors,
      score: Number(score.toFixed(4)),
      execRan: execRan,
      execValue: execValue,
      execCanonical: execCanonical
    };
  };

  /* -------------------------------------------------------------------------
     SHARED INTERACTION CORE FOR MODE 2 & MODE 3:
       includeGpuEvelyn === false -> Mode 2 (CPU Evelyn + GPU Other Models)
       includeGpuEvelyn === true  -> Mode 3 (CPU Evelyn + GPU Evelyn + GPU Other Models)
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype._runInteractivePipeline = function (query, opts, includeGpuEvelyn, cb) {
    var self = this;
    opts = opts || {};
    var t0 = nowMs();
    var modeName = includeGpuEvelyn ? "full_spectrum_cpu_evelyn_gpu_evelyn_gpu_others" : "cpu_evelyn_with_gpu_others";
    if (includeGpuEvelyn) this.stats.mode3Calls++;
    else this.stats.mode2Calls++;

    var qClean = String(query || "").trim();

    /* STEP 1: CPU Evelyn Tier-0 Deterministic Fast-Path (< 1 ms, 0 GPU calls!) */
    if (opts.disableFastPath !== true) {
      var det = (Trinity && Trinity.tryDeterministicDomainTool)
        ? Trinity.tryDeterministicDomainTool(opts.persona || "evelyn", qClean, opts)
        : ((Ink && Ink.tryArithmetic) ? (function () {
          var ar = Ink.tryArithmetic(qClean);
          return ar ? { handled: true, tool: "arithmetic_exact", output: ar.expr + " = " + ar.value, verified: true } : null;
        })() : null);
      if (det && det.handled) {
        this.stats.tier0FastHits++;
        cb(null, {
          ok: true,
          mode: modeName,
          fastPath: true,
          answer: det.output,
          verified: det.verified !== false,
          selectedSource: "cpu:evelyn_deterministic_" + det.tool,
          cpuEvelynUsed: true,
          gpuEvelynUsed: false,
          gpuOtherModelsUsed: [],
          wallMs: Number((nowMs() - t0).toFixed(2))
        });
        return;
      }
    }

    /* STEP 2: CPU Evelyn Shelf Retrieval + Quartet Prompt Adaptation + Speculative Draft */
    var modelVocabN = (this.cpuEvelyn && this.cpuEvelyn.VOCAB) || (this.tokenizer && this.tokenizer.vocabSize) || 0;
    var adapted = adaptQueryForQuartetRoy3(qClean, modelVocabN, opts);
    var verifyOpts = {};
    for (var vk in opts) if (Object.prototype.hasOwnProperty.call(opts, vk)) verifyOpts[vk] = opts[vk];
    if (!verifyOpts.expectedKind && adapted.expectedKind !== "any") verifyOpts.expectedKind = adapted.expectedKind;
    if (!verifyOpts.preferredRole && adapted.preferredRole) verifyOpts.preferredRole = adapted.preferredRole;

    var shelfHits = (opts.notes !== false && this.shelfStore && this.shelfStore.searchFull)
      ? this.shelfStore.searchFull(qClean, opts.topK || 2)
      : [];
    var contextPrefix = "";
    if (shelfHits.length && opts.injectShelfContext !== false) {
      var ctxLines = [];
      for (var si = 0; si < shelfHits.length; si++) {
        ctxLines.push("[" + (shelfHits[si].shelf || "note") + "#" + shelfHits[si].id + "] " + shelfHits[si].fullText);
      }
      contextPrefix = "Reference:\n" + ctxLines.join("\n") + "\n\n";
    }
    /* External HTTP LLMs benefit from Reference: RAG excerpts; compact ROY3 models expect clean in-distribution prompts! */
    var groundedHttpPrompt = contextPrefix ? (contextPrefix + qClean) : qClean;
    var roy3Prompt = (opts.injectShelfContext === true && contextPrefix) ? (contextPrefix + adapted.prompt) : adapted.prompt;

    var cpuDraftText = "";
    var cpuHeads = [];
    var cpuMinMargin = 0, cpuAvgMargin = 0;
    var cpuMs0 = nowMs();
    var otherRoy3Pre = (opts.gpuRoy3Models || this.gpuRoy3Models || []);
    var hasExactRolePeer = !!(adapted.preferredRole && otherRoy3Pre.some(function (m) {
      return String(m.role || m.id).toLowerCase() === adapted.preferredRole;
    }));
    var skipEvelynDraftForSpecialist = !!(hasExactRolePeer && adapted.preferredRole !== "evelyn") || !!opts.singleBody;
    if (this.cpuEvelyn && this.cpuEvelyn.loaded && !skipEvelynDraftForSpecialist) {
      /* Keep prompt body whole (<95% never sliced; >95% condensed without dropping middle) */
      var isLargeCpuModel = (this.cpuEvelyn.D || 0) >= 512;
      var fastPrompt = roy3Prompt;
      var draftLen = opts.draftTokens !== undefined ? opts.draftTokens : (isLargeCpuModel ? 4 : 12);
      this.cpuEvelyn.reset();
      var cpuRes = this.cpuEvelyn.thinkWithMargin(fastPrompt, Math.max(2, draftLen));
      cpuDraftText = cpuRes.text || "";
      cpuHeads = cpuRes.headsProb || [];
      cpuMinMargin = cpuRes.minMargin || 0;
      cpuAvgMargin = cpuRes.avgMargin || 0;
      if (this.specBridge && this.specBridge.lookup && shelfHits.length && !adapted.adapted) {
        this.specBridge.lookup.setCorpus(contextPrefix);
        var looked = this.specBridge.lookup.propose(qClean);
        if (looked && looked.length > cpuDraftText.length) cpuDraftText = looked;
      }
    }
    var cpuPrepMs = Number((nowMs() - cpuMs0).toFixed(2));

    /* Compute specialist routing weights across GPU models */
    var otherRoy3 = (opts.gpuRoy3Models || this.gpuRoy3Models || []).slice(0);
    var otherHttp = (opts.gpuHttpModels || this.gpuHttpModels || []).slice(0);
    var availIds = otherRoy3.map(function (m) { return m.id; }).concat(otherHttp.map(function (m) { return m.id; }));
    if (includeGpuEvelyn) availIds.unshift("evelyn_gpu");
    var route = routeDomainAndWeights(qClean, cpuHeads, availIds);
    if (adapted.preferredRole) {
      route.weights[adapted.preferredRole] = Math.max(route.weights[adapted.preferredRole] || 1.0, 3.5);
    }

    /* Resolve optional domain .tlora for GPU Evelyn in Mode 3 */
    var hintTlora = adapted.tloraHint !== undefined && adapted.adapted ? adapted.tloraHint : route.tloraHint;
    var gpuEvelynTlora = opts.evelynTloraPath || this.evelynTloraPath || "";
    if (includeGpuEvelyn && !gpuEvelynTlora && this.tloraDir && hintTlora && fs) {
      var candTlora = path.join(this.tloraDir, hintTlora);
      if (fs.existsSync(candTlora)) gpuEvelynTlora = candTlora;
    }

    /* Build active ROY3 GPU model specs for this query */
    var maxSpecialists = opts.maxGpuSpecialists || otherRoy3.length || 4;
    var sortedOtherRoy3 = otherRoy3.slice(0);
    sortedOtherRoy3.sort(function (a, b) {
      var wa = route.weights[String(a.role || a.id).toLowerCase()] || a.weight || 1.0;
      var wb = route.weights[String(b.role || b.id).toLowerCase()] || b.weight || 1.0;
      return wb - wa;
    });
    if ((adapted.preferredRole || opts.singleBody) && otherHttp.length === 0 && !includeGpuEvelyn && typeof opts.verify !== "function") {
      var exactRolePeers = sortedOtherRoy3.filter(function (m) {
        return !adapted.preferredRole || String(m.role || m.id).toLowerCase() === adapted.preferredRole;
      });
      if (exactRolePeers.length > 0) {
        /* A brief under 95% is one call on one model — keep whole on the single top specialist */
        sortedOtherRoy3 = [exactRolePeers[0]];
      }
    }
    var activeSpecs = [];
    if (includeGpuEvelyn && (this.evelynModelPath || opts.evelynRoy3Buffer || this.cpuEvelyn)) {
      activeSpecs.push({
        id: "evelyn_gpu",
        role: "evelyn_gpu",
        roy3Path: this.evelynModelPath,
        roy3Buffer: opts.evelynRoy3Buffer,
        modelInstance: !this.evelynModelPath ? this.cpuEvelyn : null,
        vocabPath: this.evelynVocabPath,
        vocabJSON: this.evelynVocabJSON,
        tloraPath: skipEvelynDraftForSpecialist ? "" : gpuEvelynTlora,
        device: opts.evelynGpuDevice !== undefined ? opts.evelynGpuDevice : 0,
        weight: skipEvelynDraftForSpecialist ? 0.45 : (route.weights.evelyn || 1.5),
        acceptCpuDraft: !skipEvelynDraftForSpecialist,
        marginSlack: 0.0
      });
    }
    for (var oi = 0; oi < Math.min(maxSpecialists, sortedOtherRoy3.length); oi++) {
      var sp = sortedOtherRoy3[oi];
      var rKey = String(sp.role || sp.id).toLowerCase();
      var isEvelynRole = rKey.indexOf("evelyn") >= 0;
      var devAssign = sp.device !== undefined ? sp.device
        : (this.gpuFleet.cudaProbe.gpuCount >= 2 ? ((oi + (includeGpuEvelyn ? 1 : 0)) % this.gpuFleet.cudaProbe.gpuCount) : 0);
      activeSpecs.push({
        id: sp.id,
        role: sp.role || sp.id,
        roy3Path: sp.roy3Path || sp.modelPath,
        roy3Buffer: sp.roy3Buffer,
        modelInstance: sp.modelInstance || null,
        vocabPath: sp.vocabPath || this.evelynVocabPath,
        vocabJSON: sp.vocabJSON || this.evelynVocabJSON,
        tloraPath: sp.tloraPath || "",
        device: devAssign,
        weight: sp.weight !== undefined ? Number(sp.weight) : (route.weights[rKey] || 1.0),
        acceptCpuDraft: isEvelynRole ? (sp.acceptCpuDraft !== false) : false,
        marginSlack: isEvelynRole ? (sp.marginSlack !== undefined ? sp.marginSlack : 0.0) : 0.0
      });
    }

    var rawMaxTokens = opts.maxTokens || 80;
    var maxTokens = (rawMaxTokens >= 32 && opts.strictMaxTokens !== true && adapted.minTokens > rawMaxTokens)
      ? adapted.minTokens
      : rawMaxTokens;
    var strategy = opts.strategy || "both";
    var draftBoostVal = skipEvelynDraftForSpecialist ? 0.0 : (opts.cpuDraftBoost !== undefined ? opts.cpuDraftBoost : 0.35);

    /* STEP 3: Dispatch GPU ROY3 Models (Mode 2: Other Models; Mode 3: GPU Evelyn + Other Models)
       IN PARALLEL with any External HTTP GPU Models! */
    function runGpuRoy3Wave(promptForWave, draftForWave, doneRoy3) {
      if (!activeSpecs.length) {
        doneRoy3(null, { candidates: [], fusion: null, participatingModels: [] });
        return;
      }
      var reqPayload = {
        op: "multi_model_interact",
        prompt: promptForWave,
        maxTokens: maxTokens,
        cpuDraftText: draftForWave,
        cpuDraftBoost: draftBoostVal,
        strategy: strategy,
        models: activeSpecs
      };
      if (self.gpuFleet.cudaProbe.available && activeSpecs[0].roy3Path) {
        self.gpuFleet.request(reqPayload, function (errD, resD) {
          if (errD) {
            doneRoy3(null, self.gpuFleet._simulateMultiModelInteract(reqPayload));
            return;
          }
          doneRoy3(null, resD);
        });
      } else {
        doneRoy3(null, self.gpuFleet._simulateMultiModelInteract(reqPayload));
      }
    }

    function runHttpGpuModels(promptForWave, draftHint, doneHttp) {
      if (!otherHttp.length) {
        doneHttp(null, []);
        return;
      }
      var httpCands = new Array(otherHttp.length);
      var rem = otherHttp.length;
      for (var j = 0; j < otherHttp.length; j++) {
        (function (idx) {
          var hm = otherHttp[idx];
          var sysPrompt = "You are collaborating with CPU Evelyn (" + route.domain + "). Ground facts in Reference excerpts when present and be concise.";
          var userContent = promptForWave + (draftHint ? ("\n\nCPU Evelyn initial draft hint (verify or improve): " + draftHint) : "");
          var msgs = [
            { role: "system", content: sysPrompt },
            { role: "user", content: userContent }
          ];
          var tCall0 = nowMs();
          hm.client.chat(msgs, opts.effort || "low", function (errH, replyH) {
            httpCands[idx] = {
              modelId: hm.id,
              role: hm.role,
              device: "gpu:http_endpoint",
              text: errH ? "" : String(replyH || ""),
              error: errH ? String(errH.message || errH) : null,
              generatedTokens: replyH ? Math.ceil(String(replyH).length / 4) : 0,
              avgMargin: 1.5,
              weight: hm.weight,
              wallMs: Number((nowMs() - tCall0).toFixed(2))
            };
            if (--rem === 0) doneHttp(null, httpCands);
          });
        })(j);
      }
    }

    var roy3WaveOut = null, httpWaveOut = null, cpuWaveOut = null, pendingBranches = 3;
    function onWave1Settled() {
      if (--pendingBranches > 0) return;

      /* Collect all candidates: parallel CPU Evelyn worker, GPU ROY3 candidates, GPU Logit-Fused candidate, HTTP GPU candidates */
      var allCandidates = [];
      if (cpuDraftText) {
        /* Update SpeculativeBridge acceptance telemetry against GPU Evelyn or top GPU specialist */
        var refGpuCands = (roy3WaveOut && roy3WaveOut.candidates) || [];
        if (self.specBridge && refGpuCands.length > 0) {
          self.specBridge.recordVerification(cpuDraftText, refGpuCands[0].text || "", 0.4);
        }
      }

      if (roy3WaveOut && roy3WaveOut.fusion && roy3WaveOut.fusion.text) {
        allCandidates.push({
          modelId: includeGpuEvelyn ? "gpu_fused(evelyn+others)" : "gpu_fused(others)",
          role: opts.persona || "evelyn",
          device: "cuda:multi_gpu_fusion",
          strategy: "logit_fusion",
          text: roy3WaveOut.fusion.text,
          generatedTokens: roy3WaveOut.fusion.generatedTokens,
          avgMargin: roy3WaveOut.fusion.avgFusedMargin,
          minMargin: roy3WaveOut.fusion.minFusedMargin,
          weight: 1.8,
          fusionMeta: roy3WaveOut.fusion
        });
      }
      var rCands = (roy3WaveOut && roy3WaveOut.candidates) || [];
      for (var ci = 0; ci < rCands.length; ci++) {
        allCandidates.push(rCands[ci]);
      }
      for (var hi2 = 0; hi2 < (httpWaveOut || []).length; hi2++) {
        if (!httpWaveOut[hi2].error) allCandidates.push(httpWaveOut[hi2]);
      }

      if (cpuWaveOut) {
        allCandidates.push(cpuWaveOut);
      }

      /* STEP 4: CPU Evelyn Execution Consensus & Castle Gate Evaluation */
      var scored = [];
      var execBuckets = Object.create(null);
      for (var k = 0; k < allCandidates.length; k++) {
        var cObj = allCandidates[k];
        var vRes = self._verifyAndScoreCandidate(qClean, cObj, shelfHits, verifyOpts);
        cObj.verification = vRes;
        if (vRes.ok && vRes.execCanonical !== null && vRes.execCanonical !== undefined) {
          if (!execBuckets[vRes.execCanonical]) execBuckets[vRes.execCanonical] = [];
          execBuckets[vRes.execCanonical].push(cObj);
        }
        scored.push(cObj);
      }

      /* Boost candidates whose exact execution result achieved multi-model consensus (>= 2 independent models agreed!) */
      for (var bk in execBuckets) {
        if (Object.prototype.hasOwnProperty.call(execBuckets, bk) && execBuckets[bk].length >= 2) {
          for (var bi = 0; bi < execBuckets[bk].length; bi++) {
            execBuckets[bk][bi].verification.score += 25.0 * execBuckets[bk].length;
            execBuckets[bk][bi].consensusCount = execBuckets[bk].length;
          }
        }
      }

      scored.sort(function (a, b) { return b.verification.score - a.verification.score; });
      var winner = scored[0] || null;

      /* STEP 5: Interactive Critique & Repair Round if EVERY Wave-1 candidate failed CPU Evelyn's verifier! */
      var maxRepairs = opts.maxRepairs !== undefined ? (opts.maxRepairs | 0) : 1;
      if (winner && !winner.verification.ok && maxRepairs > 0 && (otherHttp.length > 0 || (activeSpecs.length > 0 && maxTokens <= 256))) {
        self.stats.repairsTriggered++;
        var errSummary = winner.verification.errors.slice(0, 3).join("; ");
        var repairHttpPrompt = groundedHttpPrompt +
          "\n\nCPU Evelyn Verifier Critique on previous draft:\n" +
          "Previous draft:\n" + String(winner.text || "").slice(0, 600) +
          "\nExact errors to fix: " + errSummary +
          "\nProvide the corrected solution.";
        var repairRoy3Prompt = adapted.adapted ? roy3Prompt : repairHttpPrompt;

        var repairPending = 2, repRoy3 = null, repHttp = null;
        var finishRepair = function () {
          if (--repairPending > 0) return;
          var repList = [];
          if (repRoy3 && repRoy3.fusion && repRoy3.fusion.text) {
            repList.push({
              modelId: includeGpuEvelyn ? "gpu_fused_repair(evelyn+others)" : "gpu_fused_repair(others)",
              role: opts.persona || "evelyn",
              device: "cuda:multi_gpu_fusion",
              strategy: "logit_fusion",
              text: repRoy3.fusion.text,
              avgMargin: repRoy3.fusion.avgFusedMargin,
              weight: 2.0
            });
          }
          var rc2 = (repRoy3 && repRoy3.candidates) || [];
          for (var r1 = 0; r1 < rc2.length; r1++) repList.push(rc2[r1]);
          for (var r2 = 0; r2 < (repHttp || []).length; r2++) {
            if (!repHttp[r2].error) repList.push(repHttp[r2]);
          }
          for (var r3 = 0; r3 < repList.length; r3++) {
            repList[r3].verification = self._verifyAndScoreCandidate(qClean, repList[r3], shelfHits, verifyOpts);
            repList[r3].repaired = true;
            scored.push(repList[r3]);
          }
          scored.sort(function (a, b) { return b.verification.score - a.verification.score; });
          winner = scored[0] || winner;
          if (winner && winner.verification.ok) self.stats.repairsSucceeded++;
          deliverFinal(true);
        };

        runGpuRoy3Wave(repairRoy3Prompt, "", function (_e1, o1) { repRoy3 = o1; finishRepair(); });
        runHttpGpuModels(repairHttpPrompt, "", function (_e2, o2) { repHttp = o2; finishRepair(); });
        return;
      }

      deliverFinal(false);

      function deliverFinal(repairRan) {
        var finalText = winner ? winner.text : "";
        if (finalText && adapted.requestedTitle && /<!DOCTYPE\s+html|<html\b/i.test(finalText)) {
          var safeTitle = String(adapted.requestedTitle).replace(/[<>&]/g, "");
          finalText = finalText
            .replace(/<title>[^<]*<\/title>/i, "<title>" + safeTitle + "</title>")
            .replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, "<h1$1>" + safeTitle + "</h1>");
        }
        var finalVerified = !!(winner && winner.verification && winner.verification.ok);
        /* Safe grounded shelf clamp when tiny/untrained weights fail a Castle Gate and shelf has a match */
        if ((!finalVerified || !String(finalText || "").trim()) && shelfHits.length && opts.clampOnGateFail === true) {
          finalText = shelfHits[0].fullText + " [" + shelfHits[0].shelf + "#" + shelfHits[0].id + "]";
          finalVerified = true;
        }
        var partModels = (roy3WaveOut && roy3WaveOut.participatingModels) || [];
        var gpuOtherIds = [];
        var gpuEvelynParticipated = false;
        for (var pm = 0; pm < partModels.length; pm++) {
          if (partModels[pm].role === "evelyn_gpu" || partModels[pm].id === "evelyn_gpu") gpuEvelynParticipated = true;
          else gpuOtherIds.push(partModels[pm].id + "@" + partModels[pm].device);
        }
        for (var hm2 = 0; hm2 < otherHttp.length; hm2++) {
          gpuOtherIds.push(otherHttp[hm2].id + "@gpu_http");
        }

        cb(null, {
          ok: true,
          mode: modeName,
          domainRoute: route,
          answer: finalText,
          verified: finalVerified,
          repairRan: repairRan,
          selectedSource: winner ? (winner.modelId + " (" + winner.device + ")") : "none",
          cpuEvelynUsed: !!(self.cpuEvelyn && self.cpuEvelyn.loaded),
          cpuDraftText: cpuDraftText,
          cpuPrepMs: cpuPrepMs,
          gpuEvelynUsed: gpuEvelynParticipated,
          gpuEvelynTlora: gpuEvelynTlora ? (path ? path.basename(gpuEvelynTlora) : gpuEvelynTlora) : "",
          gpuOtherModelsUsed: gpuOtherIds,
          shelfHitsUsed: shelfHits.length,
          fusionSummary: (roy3WaveOut && roy3WaveOut.fusion) || null,
          candidates: scored.map(function (c) {
            return {
              modelId: c.modelId,
              device: c.device,
              strategy: c.strategy || "candidate",
              acceptedDraftTokens: c.acceptedDraftTokens !== undefined ? c.acceptedDraftTokens : null,
              avgMargin: c.avgMargin,
              ok: c.verification ? c.verification.ok : false,
              score: c.verification ? c.verification.score : 0,
              errors: c.verification ? c.verification.errors : [],
              repaired: !!c.repaired,
              preview: String(c.text || "").slice(0, 180)
            };
          }),
          wallMs: Number((nowMs() - t0).toFixed(2))
        });
      }
    }

    runGpuRoy3Wave(roy3Prompt, cpuDraftText, function (_eR, outR) {
      roy3WaveOut = outR;
      onWave1Settled();
    });
    runHttpGpuModels(groundedHttpPrompt, cpuDraftText, function (_eH, outH) {
      httpWaveOut = outH;
      onWave1Settled();
    });
    /* Run CPU Evelyn candidate IN PARALLEL on worker thread while GPUs run (prompt body kept whole, zero -260 slice) */
    if (this.cpuEvelyn && this.cpuEvelyn.loaded && !skipEvelynDraftForSpecialist) {
      var cpuPromptCompact = roy3Prompt;
      var cpuTokCap = (this.cpuEvelyn.D || 0) >= 512 ? Math.min(maxTokens, 36) : maxTokens;
      this.cpuPool.runChunk([cpuPromptCompact], cpuTokCap, function (_eC, respC) {
        var c0 = respC && respC.results && respC.results[0];
        cpuWaveOut = {
          modelId: "evelyn_cpu",
          role: "evelyn_cpu",
          device: self.cpuPool.multicore ? ("cpu:worker_" + (respC.workerIndex || 0)) : "cpu:coordinator",
          text: (c0 && c0.text) || cpuDraftText,
          generatedTokens: (c0 && c0.generatedTokens) || Math.max(1, cpuDraftText.length >> 2),
          avgMargin: (c0 && c0.avgMargin) || cpuAvgMargin,
          minMargin: (c0 && c0.minMargin) || cpuMinMargin,
          weight: route.weights.evelyn || 1.2
        };
        onWave1Settled();
      });
    } else {
      onWave1Settled();
    }
  };

  /* -------------------------------------------------------------------------
     PUBLIC MODE 2 API: CPU Evelyn + Other Models in GPU(s)
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype.interactCpuEvelynWithGpuModels = function (query, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    this._runInteractivePipeline(query, opts, false, cb);
  };

  /* -------------------------------------------------------------------------
     PUBLIC MODE 3 API: CPU Evelyn + GPU Evelyn + Other Models in GPU(s)
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype.interactFullSpectrum = function (query, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    this._runInteractivePipeline(query, opts, true, cb);
  };

  /* -------------------------------------------------------------------------
     PUBLIC MODE 4 API: EXPLICIT 1 EVELYN ON CPU + 1 EVELYN ON GPU 0 + 1 EVELYN ON GPU 1
       - Array input: runs load-balanced 3-Evelyn stream (1 CPU Evelyn + GPU 0 Evelyn + GPU 1 Evelyn)
       - String input: runs 3-Evelyn interactive speculative + logit-fused consensus (optionally
         mounting distinct .tlora cartridges on GPU 0 and GPU 1!)
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype.runTriEvelyn1Cpu2Gpu = function (queryOrBatch, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var self = this;
    this.stats.triEvelynCalls = (this.stats.triEvelynCalls || 0) + 1;

    if (Array.isArray(queryOrBatch)) {
      /* Batch stream across 1 CPU Evelyn + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1 */
      var savedWorkers = this.cpuPool.workers.slice(0);
      var savedIdle = this.cpuPool.idle.slice(0);
      if (this.cpuPool.multicore && this.cpuPool.workers.length > 1) {
        this.cpuPool.workers = [savedWorkers[0]];
        this.cpuPool.idle = savedIdle.indexOf(savedWorkers[0]) >= 0 ? [savedWorkers[0]] : [];
      }
      this.runMassiveInference(queryOrBatch, {
        maxTokens: opts.maxTokens || 64,
        gpuBatchSize: opts.gpuBatchSize || Math.max(1, Math.floor(queryOrBatch.length / 3)),
        gpuDevices: [0, 1],
        tloraPath: opts.tloraPath || this.evelynTloraPath || "",
        ensureBothCpuAndGpu: true
      }, function (errB, resB) {
        if (savedWorkers.length > 1) {
          self.cpuPool.workers = savedWorkers;
          self.cpuPool.idle = savedIdle;
        }
        if (resB) resB.mode = "tri_evelyn_1cpu_2gpu_batch";
        cb(errB, resB);
      });
      return;
    }

    /* Single-query interactive 3-Evelyn topology:
       1 Evelyn on CPU (drafter/verifier) + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1 */
    var qStr = String(queryOrBatch || "").trim();
    var route = routeDomainAndWeights(qStr, [], ["evelyn"]);
    var gpu0Tlora = opts.gpu0TloraPath || opts.evelynTloraPath || this.evelynTloraPath || "";
    var gpu1Tlora = opts.gpu1TloraPath || "";
    if (!gpu0Tlora && this.tloraDir && route.tloraHint && fs) {
      var cand0 = path.join(this.tloraDir, route.tloraHint);
      if (fs.existsSync(cand0)) gpu0Tlora = cand0;
    }
    var gpuEvelynPair = [
      {
        id: "evelyn_gpu0",
        role: "evelyn_gpu0",
        roy3Path: this.evelynModelPath,
        roy3Buffer: opts.evelynRoy3Buffer,
        modelInstance: !this.evelynModelPath ? this.cpuEvelyn : null,
        vocabPath: this.evelynVocabPath,
        vocabJSON: this.evelynVocabJSON,
        tloraPath: gpu0Tlora,
        device: 0,
        weight: 1.5,
        acceptCpuDraft: true,
        marginSlack: 0.0
      },
      {
        id: "evelyn_gpu1",
        role: "evelyn_gpu1",
        roy3Path: this.evelynModelPath,
        roy3Buffer: opts.evelynRoy3Buffer,
        modelInstance: !this.evelynModelPath ? this.cpuEvelyn : null,
        vocabPath: this.evelynVocabPath,
        vocabJSON: this.evelynVocabJSON,
        tloraPath: gpu1Tlora,
        device: 1,
        weight: 1.4,
        acceptCpuDraft: true,
        marginSlack: 0.0
      }
    ];
    var subOpts = {};
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) subOpts[k] = opts[k];
    subOpts.gpuRoy3Models = gpuEvelynPair;
    subOpts.gpuHttpModels = [];
    this._runInteractivePipeline(qStr, subOpts, false, function (errT, resT) {
      if (errT) { cb(errT); return; }
      resT.mode = "tri_evelyn_1cpu_2gpu";
      resT.gpuEvelynUsed = true;
      resT.topology = {
        cpu: "evelyn_cpu (1 instance)",
        gpu0: "evelyn_gpu0@cuda:0" + (gpu0Tlora ? (" [+" + (path ? path.basename(gpu0Tlora) : gpu0Tlora) + "]") : ""),
        gpu1: "evelyn_gpu1@cuda:1" + (gpu1Tlora ? (" [+" + (path ? path.basename(gpu1Tlora) : gpu1Tlora) + "]") : "")
      };
      cb(null, resT);
    });
  };

  /* -------------------------------------------------------------------------
     PUBLIC MODE 5 API: PAIRED DUAL-GPU ISLANDS + CPU EVELYN ARBITER
       - 1 Evelyn model on CPU (orchestrator, shelf search, speculative drafter, verifier & repair arbiter)
       - GPU 0 Island (cuda:0): 1 Evelyn model on GPU 0 + Other Model(s) on GPU 0 interacting in GPU 0 VRAM
       - GPU 1 Island (cuda:1): 1 Evelyn model on GPU 1 + Other Model(s) on GPU 1 interacting in GPU 1 VRAM
       - Plus optional HTTP GPU peers assigned to Island 0 or Island 1!
     ------------------------------------------------------------------------- */
  EvelynMultiDeviceAgent.prototype.interactDualGpuPairedIslands = function (query, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var self = this;
    var t0 = nowMs();
    this.stats.pairedIslandCalls = (this.stats.pairedIslandCalls || 0) + 1;
    var qClean = String(query || "").trim();

    /* Step 1: CPU Evelyn Tier-0 Fast-Path */
    if (opts.disableFastPath !== true) {
      var det = (Trinity && Trinity.tryDeterministicDomainTool)
        ? Trinity.tryDeterministicDomainTool(opts.persona || "evelyn", qClean, opts)
        : null;
      if (det && det.handled) {
        this.stats.tier0FastHits++;
        cb(null, {
          ok: true,
          mode: "paired_islands_1cpu_2gpu",
          fastPath: true,
          answer: det.output,
          verified: det.verified !== false,
          selectedSource: "cpu:evelyn_deterministic_" + det.tool,
          cpuEvelynUsed: true,
          islands: [],
          wallMs: Number((nowMs() - t0).toFixed(2))
        });
        return;
      }
    }

    /* Step 2: CPU Evelyn Shelf Retrieval + Quartet Prompt Adaptation + Speculative Draft */
    var islVocabN = (this.cpuEvelyn && this.cpuEvelyn.VOCAB) || (this.tokenizer && this.tokenizer.vocabSize) || 0;
    var adaptedIsl = adaptQueryForQuartetRoy3(qClean, islVocabN, opts);
    var verifyIslOpts = {};
    for (var vk2 in opts) if (Object.prototype.hasOwnProperty.call(opts, vk2)) verifyIslOpts[vk2] = opts[vk2];
    if (!verifyIslOpts.expectedKind && adaptedIsl.expectedKind !== "any") verifyIslOpts.expectedKind = adaptedIsl.expectedKind;
    if (!verifyIslOpts.preferredRole && adaptedIsl.preferredRole) verifyIslOpts.preferredRole = adaptedIsl.preferredRole;

    var shelfHits = (opts.notes !== false && this.shelfStore && this.shelfStore.searchFull)
      ? this.shelfStore.searchFull(qClean, opts.topK || 2)
      : [];
    var contextPrefix = "";
    if (shelfHits.length && opts.injectShelfContext !== false) {
      var ctxLines = [];
      for (var si = 0; si < shelfHits.length; si++) {
        ctxLines.push("[" + (shelfHits[si].shelf || "note") + "#" + shelfHits[si].id + "] " + shelfHits[si].fullText);
      }
      contextPrefix = "Reference:\n" + ctxLines.join("\n") + "\n\n";
    }
    var groundedHttpPrompt = contextPrefix ? (contextPrefix + qClean) : qClean;
    var roy3Prompt = (opts.injectShelfContext === true && contextPrefix) ? (contextPrefix + adaptedIsl.prompt) : adaptedIsl.prompt;

    var cpuDraftText = "", cpuHeads = [], cpuAvgMargin = 0, cpuMinMargin = 0;
    var tCpu0 = nowMs();
    var otherRoy3IslPre = (opts.gpuRoy3Models || this.gpuRoy3Models || []);
    var hasIslRolePeer = !!(adaptedIsl.preferredRole && otherRoy3IslPre.some(function (m) {
      return String(m.role || m.id).toLowerCase() === adaptedIsl.preferredRole;
    }));
    var skipIslEvelynDraft = !!(hasIslRolePeer && adaptedIsl.preferredRole !== "evelyn");
    if (this.cpuEvelyn && this.cpuEvelyn.loaded && !skipIslEvelynDraft) {
      var isLargeIslCpu = (this.cpuEvelyn.D || 0) >= 512;
      var fastIslPrompt = roy3Prompt;
      var dLenIsl = opts.draftTokens !== undefined ? opts.draftTokens : (isLargeIslCpu ? 4 : 12);
      this.cpuEvelyn.reset();
      var dRes = this.cpuEvelyn.thinkWithMargin(fastIslPrompt, Math.max(2, dLenIsl));
      cpuDraftText = dRes.text || "";
      cpuHeads = dRes.headsProb || [];
      cpuAvgMargin = dRes.avgMargin || 0;
      cpuMinMargin = dRes.minMargin || 0;
    }
    var cpuPrepMs = Number((nowMs() - tCpu0).toFixed(2));

    var otherRoy3 = (opts.gpuRoy3Models || this.gpuRoy3Models || []).slice(0);
    var otherHttp = (opts.gpuHttpModels || this.gpuHttpModels || []).slice(0);
    var route = routeDomainAndWeights(qClean, cpuHeads, otherRoy3.map(function (m) { return m.id; }));
    if (adaptedIsl.preferredRole) {
      route.weights[adaptedIsl.preferredRole] = Math.max(route.weights[adaptedIsl.preferredRole] || 1.0, 4.0);
    }
    otherRoy3.sort(function (a, b) {
      var wa = route.weights[String(a.role || a.id).toLowerCase()] || a.weight || 1.0;
      var wb = route.weights[String(b.role || b.id).toLowerCase()] || b.weight || 1.0;
      return wb - wa;
    });

    /* When a domain-specific structured task targets a specific specialist (e.g. Kaizo for HTML/Three.js/Cinema
       or Phillips++ for ASM/Rust/C/WASM), avoid running unrelated peer specialists on the same island! */
    if (adaptedIsl.preferredRole && otherHttp.length === 0) {
      var matchingPeers = otherRoy3.filter(function (m) {
        return String(m.role || m.id).toLowerCase() === adaptedIsl.preferredRole;
      });
      if (matchingPeers.length > 0) {
        otherRoy3 = matchingPeers;
      }
    }

    /* Resolve optional .tlora adapters for GPU 0 Evelyn and GPU 1 Evelyn (skip mismatched .tlora on non-Evelyn specialist tasks) */
    var islHintTlora = adaptedIsl.adapted ? adaptedIsl.tloraHint : route.tloraHint;
    var gpu0Tlora = skipIslEvelynDraft ? "" : (opts.gpu0TloraPath || opts.evelynTloraPath || this.evelynTloraPath || "");
    var gpu1Tlora = skipIslEvelynDraft ? "" : (opts.gpu1TloraPath || "");
    if (!skipIslEvelynDraft && !gpu0Tlora && this.tloraDir && islHintTlora && fs) {
      var tCand = path.join(this.tloraDir, islHintTlora);
      if (fs.existsSync(tCand)) gpu0Tlora = tCand;
    }

    var evelynIslWeight = skipIslEvelynDraft ? 0.35 : (route.weights.evelyn || 1.5);

    /* Partition Other GPU ROY3 Models cleanly across GPU 0 Island and GPU 1 Island:
       - Island 0 (cuda:0): evelyn_gpu0 + even-indexed ranked specialists (e.g. #1 top specialist)
       - Island 1 (cuda:1): evelyn_gpu1 + odd-indexed ranked specialists (e.g. #2 specialist, plus #3 if present) */
    var island0Models = [{
      id: "evelyn_gpu0",
      role: "evelyn_gpu",
      roy3Path: this.evelynModelPath,
      roy3Buffer: opts.evelynRoy3Buffer,
      modelInstance: !this.evelynModelPath ? this.cpuEvelyn : null,
      vocabPath: this.evelynVocabPath,
      vocabJSON: this.evelynVocabJSON,
      tloraPath: gpu0Tlora,
      device: 0,
      weight: evelynIslWeight,
      acceptCpuDraft: !skipIslEvelynDraft
    }];
    var island1Models = [{
      id: "evelyn_gpu1",
      role: "evelyn_gpu",
      roy3Path: this.evelynModelPath,
      roy3Buffer: opts.evelynRoy3Buffer,
      modelInstance: !this.evelynModelPath ? this.cpuEvelyn : null,
      vocabPath: this.evelynVocabPath,
      vocabJSON: this.evelynVocabJSON,
      tloraPath: gpu1Tlora,
      device: 1,
      weight: evelynIslWeight,
      acceptCpuDraft: !skipIslEvelynDraft
    }];

    for (var oi = 0; oi < otherRoy3.length; oi++) {
      var sp = otherRoy3[oi];
      var rKey = String(sp.role || sp.id).toLowerCase();
      var targetGpu = (sp.device === 0 || sp.device === 1) ? sp.device : (oi % 2);
      var entry = {
        id: sp.id + "@gpu" + targetGpu,
        role: sp.role || sp.id,
        roy3Path: sp.roy3Path || sp.modelPath,
        roy3Buffer: sp.roy3Buffer,
        modelInstance: sp.modelInstance || null,
        vocabPath: sp.vocabPath || this.evelynVocabPath,
        vocabJSON: sp.vocabJSON || this.evelynVocabJSON,
        tloraPath: sp.tloraPath || "",
        device: targetGpu,
        weight: sp.weight !== undefined ? Number(sp.weight) : (route.weights[rKey] || 1.1),
        acceptCpuDraft: false
      };
      if (targetGpu === 0) island0Models.push(entry);
      else island1Models.push(entry);
    }
    /* Ensure BOTH GPU islands have the active specialist peer when only 1 side was populated! */
    if (otherRoy3.length >= 1 && (island0Models.length === 1 || island1Models.length === 1)) {
      var spMirror = otherRoy3[0];
      var missingGpu = island0Models.length === 1 ? 0 : 1;
      var mirrorRoleKey = String(spMirror.role || spMirror.id).toLowerCase();
      var mirrorEntry = {
        id: spMirror.id.replace(/_g1$/, "") + "@gpu" + missingGpu,
        role: spMirror.role || spMirror.id,
        roy3Path: spMirror.roy3Path || spMirror.modelPath,
        roy3Buffer: spMirror.roy3Buffer,
        modelInstance: spMirror.modelInstance || null,
        vocabPath: spMirror.vocabPath || this.evelynVocabPath,
        vocabJSON: spMirror.vocabJSON || this.evelynVocabJSON,
        tloraPath: spMirror.tloraPath || "",
        device: missingGpu,
        weight: spMirror.weight !== undefined ? Number(spMirror.weight) : (route.weights[mirrorRoleKey] || 1.1),
        acceptCpuDraft: false
      };
      if (missingGpu === 0) island0Models.push(mirrorEntry);
      else island1Models.push(mirrorEntry);
    }

    var rawIslMaxTokens = opts.maxTokens || 80;
    var maxTokens = (rawIslMaxTokens >= 32 && opts.strictMaxTokens !== true && adaptedIsl.minTokens > rawIslMaxTokens)
      ? adaptedIsl.minTokens
      : rawIslMaxTokens;
    var islDraftBoost = skipIslEvelynDraft ? 0.0 : (opts.cpuDraftBoost !== undefined ? opts.cpuDraftBoost : 0.35);

    function executeIslandsWave(waveRoy3Prompt, waveHttpPrompt, waveDraft, doneWave) {
      var reqObj = {
        op: "paired_gpu_islands",
        prompt: waveRoy3Prompt,
        maxTokens: maxTokens,
        cpuDraftText: waveDraft,
        cpuDraftBoost: islDraftBoost,
        islands: [
          { islandId: "gpu0_island", models: island0Models },
          { islandId: "gpu1_island", models: island1Models }
        ]
      };
      var pending = 2, islResp = null, httpResp = [];
      function checkWave() {
        if (--pending > 0) return;
        doneWave(null, islResp, httpResp);
      }

      if (self.gpuFleet.cudaProbe.available && island0Models[0].roy3Path) {
        self.gpuFleet.request(reqObj, function (errI, resI) {
          islResp = errI ? self.gpuFleet._simulatePairedIslands(reqObj) : resI;
          checkWave();
        });
      } else {
        islResp = self.gpuFleet._simulatePairedIslands(reqObj);
        checkWave();
      }

      if (!otherHttp.length) {
        checkWave();
      } else {
        var remH = otherHttp.length;
        httpResp = new Array(remH);
        for (var h = 0; h < otherHttp.length; h++) {
          (function (hIdx) {
            var hm = otherHttp[hIdx];
            var islTag = (hm.device === 1 || hIdx % 2 === 1) ? "gpu1_island" : "gpu0_island";
            var msgs = [
              { role: "system", content: "You are paired with Evelyn inside " + islTag + " (" + route.domain + "). Be accurate and concise." },
              { role: "user", content: waveHttpPrompt + (waveDraft ? ("\n\nEvelyn draft hint: " + waveDraft) : "") }
            ];
            hm.client.chat(msgs, opts.effort || "low", function (eH, txtH) {
              httpResp[hIdx] = {
                modelId: hm.id,
                role: hm.role,
                islandId: islTag,
                device: islTag + ":http_peer",
                text: eH ? "" : String(txtH || ""),
                error: eH ? String(eH.message || eH) : null,
                avgMargin: 1.6,
                weight: hm.weight || 1.6
              };
              if (--remH === 0) checkWave();
            });
          })(h);
        }
      }
    }

    executeIslandsWave(roy3Prompt, groundedHttpPrompt, cpuDraftText, function (_errW, islOut, httpOut) {
      var islands = (islOut && islOut.islands) || [];
      var allCands = [];

      for (var ix = 0; ix < islands.length; ix++) {
        var isl = islands[ix];
        if (isl.fusion && isl.fusion.text) {
          allCands.push({
            modelId: isl.islandId + "_fused",
            role: opts.persona || "evelyn",
            islandId: isl.islandId,
            device: isl.device,
            strategy: "intra_gpu_logit_fusion",
            inVramFusion: !!isl.fusion.inVramFusion,
            text: isl.fusion.text,
            generatedTokens: isl.fusion.generatedTokens,
            avgMargin: isl.fusion.avgFusedMargin,
            weight: 2.0
          });
        }
        for (var mc = 0; mc < (isl.candidates || []).length; mc++) {
          allCands.push(isl.candidates[mc]);
        }
      }
      for (var hx = 0; hx < (httpOut || []).length; hx++) {
        if (!httpOut[hx].error) allCands.push(httpOut[hx]);
      }

      /* CPU Evelyn standalone candidate participates as cross-island tie-breaker when relevant */
      if (self.cpuEvelyn && self.cpuEvelyn.loaded && !skipIslEvelynDraft) {
        var fullCpuTxt = cpuDraftText;
        if (maxTokens > 16 && (self.cpuEvelyn.D || 0) < 512) {
          self.cpuEvelyn.reset();
          fullCpuTxt = self.cpuEvelyn.thinkWithMargin(roy3Prompt, maxTokens).text || cpuDraftText;
        }
        allCands.push({
          modelId: "evelyn_cpu",
          role: "evelyn_cpu",
          islandId: "cpu_coordinator",
          device: "cpu:coordinator",
          text: fullCpuTxt,
          avgMargin: cpuAvgMargin,
          minMargin: cpuMinMargin,
          weight: 1.25
        });
      }

      function scoreAndRank(list) {
        var buckets = Object.create(null);
        for (var i = 0; i < list.length; i++) {
          var v = self._verifyAndScoreCandidate(qClean, list[i], shelfHits, verifyIslOpts);
          list[i].verification = v;
          var key = v.execCanonical !== null && v.execCanonical !== undefined ? v.execCanonical : String(list[i].text || "").trim();
          if (v.ok && key) {
            if (!buckets[key]) buckets[key] = [];
            buckets[key].push(list[i]);
          }
        }
        /* Extra cross-island consensus boost when GPU 0 Island AND GPU 1 Island agree! */
        for (var bKey in buckets) {
          if (Object.prototype.hasOwnProperty.call(buckets, bKey) && buckets[bKey].length >= 2) {
            var seenIsl = Object.create(null), distinctIsl = 0;
            for (var bi = 0; bi < buckets[bKey].length; bi++) {
              var idTag = buckets[bKey][bi].islandId || buckets[bKey][bi].device;
              if (!seenIsl[idTag]) { seenIsl[idTag] = 1; distinctIsl++; }
            }
            var bonus = distinctIsl >= 2 ? 40.0 : 20.0;
            for (var bj = 0; bj < buckets[bKey].length; bj++) {
              buckets[bKey][bj].verification.score += bonus;
              buckets[bKey][bj].crossIslandConsensus = distinctIsl >= 2;
            }
          }
        }
        list.sort(function (a, b) { return b.verification.score - a.verification.score; });
        return list[0] || null;
      }

      var winner = scoreAndRank(allCands);
      var maxRepairs = opts.maxRepairs !== undefined ? (opts.maxRepairs | 0) : 1;

      if (winner && !winner.verification.ok && maxRepairs > 0 && (otherHttp.length > 0 || maxTokens <= 256)) {
        self.stats.repairsTriggered++;
        var errStr = winner.verification.errors.slice(0, 3).join("; ");
        var repHttpPrompt = groundedHttpPrompt +
          "\n\nCPU Evelyn Cross-Island Critique on previous draft:\n" +
          String(winner.text || "").slice(0, 500) +
          "\nFix these exact verification errors: " + errStr;
        var repRoy3Prompt = adaptedIsl.adapted ? roy3Prompt : repHttpPrompt;
        executeIslandsWave(repRoy3Prompt, repHttpPrompt, "", function (_eR, repIslOut, repHttpOut) {
          var rIsls = (repIslOut && repIslOut.islands) || [];
          for (var ri = 0; ri < rIsls.length; ri++) {
            if (rIsls[ri].fusion && rIsls[ri].fusion.text) {
              allCands.push({
                modelId: rIsls[ri].islandId + "_fused_repair",
                role: opts.persona || "evelyn",
                islandId: rIsls[ri].islandId,
                device: rIsls[ri].device,
                strategy: "intra_gpu_logit_fusion",
                repaired: true,
                text: rIsls[ri].fusion.text,
                avgMargin: rIsls[ri].fusion.avgFusedMargin,
                weight: 2.2
              });
            }
            for (var rmc = 0; rmc < (rIsls[ri].candidates || []).length; rmc++) {
              rIsls[ri].candidates[rmc].repaired = true;
              allCands.push(rIsls[ri].candidates[rmc]);
            }
          }
          for (var rh = 0; rh < (repHttpOut || []).length; rh++) {
            if (!repHttpOut[rh].error) {
              repHttpOut[rh].repaired = true;
              allCands.push(repHttpOut[rh]);
            }
          }
          winner = scoreAndRank(allCands);
          if (winner && winner.verification.ok) self.stats.repairsSucceeded++;
          emitIslandsResult(true);
        });
        return;
      }

      emitIslandsResult(false);

      function emitIslandsResult(repairedFlag) {
        var outAns = winner ? winner.text : "";
        if (outAns && adaptedIsl.requestedTitle && /<!DOCTYPE\s+html|<html\b/i.test(outAns)) {
          var safeIslTitle = String(adaptedIsl.requestedTitle).replace(/[<>&]/g, "");
          outAns = outAns
            .replace(/<title>[^<]*<\/title>/i, "<title>" + safeIslTitle + "</title>")
            .replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, "<h1$1>" + safeIslTitle + "</h1>");
        }
        cb(null, {
          ok: true,
          mode: "paired_islands_1cpu_2gpu",
          domainRoute: route,
          answer: outAns,
          verified: !!(winner && winner.verification && winner.verification.ok),
          repairRan: repairedFlag,
          selectedSource: winner ? (winner.modelId + " [" + (winner.islandId || winner.device) + "]") : "none",
          crossIslandConsensus: !!(winner && winner.crossIslandConsensus),
          cpuEvelynUsed: !!(self.cpuEvelyn && self.cpuEvelyn.loaded),
          cpuPrepMs: cpuPrepMs,
          islands: islands.map(function (isl) {
            return {
              islandId: isl.islandId,
              device: isl.device,
              models: isl.models,
              inVramFusion: !!(isl.fusion && isl.fusion.inVramFusion),
              avgFusedMargin: isl.fusion ? isl.fusion.avgFusedMargin : null,
              tokPerSec: isl.fusion ? isl.fusion.tokPerSec : null,
              wallMs: isl.wallMs
            };
          }),
          candidates: allCands.map(function (c) {
            return {
              modelId: c.modelId,
              islandId: c.islandId || null,
              device: c.device,
              strategy: c.strategy || "candidate",
              ok: c.verification ? c.verification.ok : false,
              score: c.verification ? c.verification.score : 0,
              repaired: !!c.repaired,
              preview: String(c.text || "").slice(0, 160)
            };
          }),
          wallMs: Number((nowMs() - t0).toFixed(2))
        });
      }
    });
  };

  /* Unified Kaizo Trillhelm Recursive Subagent & 12+ Model Matrix execution */
  EvelynMultiDeviceAgent.prototype.runSubagentMatrix = function (query, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    if (!KaizoSub || !KaizoSub.KaizoTrillhelmOrchestrator) {
      if (cb) cb(new Error("kaizo_trillhelm_subagents.js not loaded"));
      return null;
    }
    try {
      var orch = new KaizoSub.KaizoTrillhelmOrchestrator({
        perModelFull: !!opts.perModelFull,
        virtualElasticPaging: opts.virtualElasticPaging !== false
      });
      var out = orch.execute(query, opts);
      if (cb) cb(null, out);
      return out;
    } catch (eSub) {
      if (cb) cb(eSub);
      else throw eSub;
      return null;
    }
  };

  /* Unified .ask(query, opts, cb) router across all modes + Kaizo Trillhelm Subagents */
  EvelynMultiDeviceAgent.prototype.ask = function (queryOrArray, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var m = String(opts.mode || "full_spectrum").toLowerCase();
    if (m === "subagents" || m === "kaizo_trillhelm" || m === "kaizo_trillhelm_subagents") {
      this.runSubagentMatrix(Array.isArray(queryOrArray) ? queryOrArray[0] : queryOrArray, opts, cb);
      return;
    }
    if (m === "tri_evelyn" || m === "tri_evelyn_1cpu_2gpu" || m === "tri") {
      this.runTriEvelyn1Cpu2Gpu(queryOrArray, opts, cb);
      return;
    }
    if (m === "paired_islands" || m === "paired_islands_1cpu_2gpu" || m === "islands") {
      this.interactDualGpuPairedIslands(Array.isArray(queryOrArray) ? queryOrArray[0] : queryOrArray, opts, cb);
      return;
    }
    if (Array.isArray(queryOrArray) || m === "massive" || m === "massive_evelyn") {
      var arr = Array.isArray(queryOrArray) ? queryOrArray : [queryOrArray];
      this.runMassiveInference(arr, opts, cb);
      return;
    }
    if (m === "cpu_evelyn_gpu_others" || m === "others" || m === "mode2") {
      this.interactCpuEvelynWithGpuModels(queryOrArray, opts, cb);
      return;
    }
    this.interactFullSpectrum(queryOrArray, opts, cb);
  };

  /* Auto-discover local Sovereign Quartet 8k-BPE (default), 60MB (1k), or 20MB models on disk when running in Node */
  function createFromLocalModelsDir(modelsRootDir, opts) {
    opts = opts || {};
    if (!isNode || !fs || !path) return new EvelynMultiDeviceAgent(opts);
    var base = modelsRootDir || path.resolve(__dirname, "..", "models");
    var q8k = path.join(base, "quartet_8k_bpe");
    var q60 = path.join(base, "quartet_60mb");
    var t20 = path.join(base, "trinity_20mb");
    var loras8k = path.join(base, "evelyn_8k_loras");
    var loras60 = path.join(base, "evelyn_60mb_loras");

    var use8k = opts.tier !== "20mb" && opts.tier !== "1k" && fs.existsSync(path.join(q8k, "evelyn_60m_8k.roy3"));
    var use60 = !use8k && opts.tier !== "20mb" && fs.existsSync(path.join(q60, "evelyn_60m.roy3"));
    var dir = use8k ? q8k : (use60 ? q60 : t20);
    var suffix = use8k ? "_60m_8k.roy3" : (use60 ? "_60m.roy3" : "_20m.roy3");
    var vocabFile = use8k
      ? path.join(q8k, "quartet_vocab8192_bpe.json")
      : (use60
        ? path.join(q60, "quartet_60mb_vocab1024.json")
        : path.join(t20, "trinity_20mb_vocab512.json"));

    var evelynPath = path.join(dir, "evelyn" + suffix);
    var others = [];
    var peerDefs = [
      { id: "Kaizo", role: "kaizo", file: "kaizo" + suffix },
      { id: "CandOR", role: "candor", file: "candor" + suffix },
      { id: "Phillips++", role: "phillips_pp", file: "phillips_pp" + suffix }
    ];
    for (var i = 0; i < peerDefs.length; i++) {
      var fp = path.join(dir, peerDefs[i].file);
      if (fs.existsSync(fp)) {
        others.push({
          id: peerDefs[i].id,
          role: peerDefs[i].role,
          roy3Path: fp,
          vocabPath: vocabFile
        });
      }
    }

    var merged = {};
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) merged[k] = opts[k];
    if (!merged.evelynModelPath && fs.existsSync(evelynPath)) merged.evelynModelPath = evelynPath;
    if (!merged.evelynVocabPath && fs.existsSync(vocabFile)) merged.evelynVocabPath = vocabFile;
    if (!merged.tloraDir) {
      if (use8k && fs.existsSync(loras8k)) merged.tloraDir = loras8k;
      else if (use60 && fs.existsSync(loras60)) merged.tloraDir = loras60;
    }
    if (!merged.gpuRoy3Models) merged.gpuRoy3Models = others;
    return new EvelynMultiDeviceAgent(merged);
  }

  /* Fast local CPU+GPU Kaizo Video-to-Game builder (pure JS + Three.js + GLSL raymarching + WASM raytracing) */
  EvelynMultiDeviceAgent.prototype.buildGameFromVideoLocal = function (opts) {
    opts = opts || {};
    if (!VideoGame) throw new Error("EvelynVideoToGame module not loaded");
    var t0 = nowMs();
    var study = (Array.isArray(opts.frames) && opts.frames.length > 0)
      ? VideoGame.studyFrames(opts.frames, opts.width || 160, opts.height || 90)
      : null;
    var specInput = {};
    var k;
    for (k in (opts.spec || {})) if (Object.prototype.hasOwnProperty.call(opts.spec, k)) specInput[k] = opts.spec[k];
    if (study && study.ok) {
      if (!specInput.palette) specInput.palette = study.palette;
      if (!specInput.comparisonSpots) specInput.comparisonSpots = study.suggestedSpots;
    }
    var spec = VideoGame.createVideoDesignSpec(specInput);
    var lookCheck = VideoGame.validateLookSpec(spec);
    var html = VideoGame.generatePlayableThreeRaymarchGameHtml(spec);
    var outPath = opts.outHtmlPath || null;
    if (outPath && fs) {
      var dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(outPath, html, "utf8");
    }
    var proof = (this.proofGate && outPath)
      ? this.proofGate.verifyClaim({
          requiredFiles: [outPath],
          checks: [
            { name: "threejs_aces_filmic", fn: function () { return html.indexOf("ACESFilmicToneMapping") !== -1; } },
            { name: "glsl_raymarching", fn: function () { return html.indexOf("uint pcg(uint v)") !== -1; } },
            { name: "wasm_raytracing_hook", fn: function () { return html.indexOf("wc_bvh_build") !== -1; } },
            { name: "window_game_contract", fn: function () { return html.indexOf("window.__game") !== -1; } }
          ]
        })
      : null;
    return {
      ok: lookCheck.ok && (!proof || proof.ok),
      elapsedMs: Math.round((nowMs() - t0) * 100) / 100,
      study: study,
      spec: spec,
      lookCheck: lookCheck,
      outPath: outPath,
      htmlBytes: html.length,
      html: html,
      proof: proof
    };
  };

  EvelynMultiDeviceAgent.prototype.close = function () {
    this.cpuPool.close();
    this.gpuFleet.close();
  };

  var API = {
    routeDomainAndWeights: routeDomainAndWeights,
    adaptQueryForQuartetRoy3: adaptQueryForQuartetRoy3,
    detectAllCudaGpusSync: detectAllCudaGpusSync,
    CpuEvelynWorkerPool: CpuEvelynWorkerPool,
    MultiGpuDaemonClient: MultiGpuDaemonClient,
    EvelynMultiDeviceAgent: EvelynMultiDeviceAgent,
    KaizoTrillhelmAgent: EvelynMultiDeviceAgent,
    createFromLocalModelsDir: createFromLocalModelsDir,
    DurableHarness: DurableH,
    VideoToGame: VideoGame,
    Subagents: KaizoSub,
    NdMatrix: KaizoNd
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMultiDeviceAgent = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
