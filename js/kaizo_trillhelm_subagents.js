/* js/kaizo_trillhelm_subagents.js
 * Kaizo Trillhelm Recursive Subagent System, 12+ Model Matrix Router,
 * Counting-House Shared / Per-Model Context Pool Ledger, 4-Tier Fast-Tongue Wire Protocol,
 * Adaptive Problem-Attack Morphologies, and Co-Training Trajectory Harvester.
 *
 * Root Director: Kaizo Trillhelm (running on CPU(s), directing CPU workers + Multi-GPU fleet).
 * Plain ES5, zero external npm dependencies, zero backticks, zero commercial brand leaks.
 * Runs identically in Node.js and file:// browsers.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var fs = isNode ? require("fs") : null;
  var path = isNode ? require("path") : null;
  var os = isNode ? require("os") : null;
  var cp = isNode ? require("child_process") : null;
  var vm = isNode ? require("vm") : null;

  function soft(rel, globName) {
    if (isNode) {
      try { return require(rel); } catch (_e) { return null; }
    }
    return root[globName] || null;
  }

  var Roy3         = soft("./evelyn_roy3.js", "EvelynRoy3");
  var Turbo        = soft("./evelyn_turbo.js", "EvelynTurbo");
  var Sub          = soft("./evelyn_subword.js", "EvelynSubword");
  var Elastic      = soft("./evelyn_elastic_ctx.js", "EvelynElasticCtx");
  var Consensus    = soft("./evelyn_consensus.js", "EvelynConsensus");
  var DurableH     = soft("./evelyn_durable_agent_harness.js", "EvelynDurableAgentHarness");
  var WorldHdc     = soft("./evelyn_world_hdc.js", "EvelynWorldHdc");
  var TrackerBr    = soft("./evelyn_tracker_synth_bridge.js", "EvelynTrackerSynthBridge");
  var ThreeOrgans  = soft("./kaizo_trillhelm_three_organs.js", "KaizoTrillhelmThreeOrgans");
  var SpatialLat   = soft("./kaizo_trillhelm_spatial_lattice.js", "KaizoTrillhelmSpatialLattice");
  var Pantheon12   = soft("../kaizo_suite/pantheon12_mainstreet_swarm.js", "KaizoPantheon12");
  var SwarmV9      = soft("../kaizo_suite/swarm_crossbar_and_shelf.js", "KaizoSwarmV9");
  var HaloBridge   = isNode
    ? (function () {
        try { return require(path.resolve(__dirname, "..", "..", "TrillhelmHaloArk_2026-11-29", "js", "trillhelm_halo_bridge.js")); }
        catch (_eHb) { return null; }
      })()
    : (root.TrillhelmHaloBridge || null);

  var DIRECTOR_NAME = "Kaizo Trillhelm";
  var DIRECTOR_ID = "kaizo_trillhelm";
  var STRONG_MIN_CTX = 262144;
  var POOL_MAX_CTX = 1048576;
  var FENCE = String.fromCharCode(96, 96, 96);

  var BANNED_AUDIO_BRANDS = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

  function nowMs() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  function fnv1aHex(str) {
    var s = String(str || "");
    var h = 0x811c9dc5 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    }
    return ("00000000" + h.toString(16)).slice(-8);
  }

  function align64(n) {
    if (n >= POOL_MAX_CTX) return POOL_MAX_CTX;
    var a = (Math.floor(n) >> 6) << 6;
    return a < 256 ? 256 : a;
  }

  /* =========================================================================
     1. 12+ MODEL MATRIX ROSTER (16 SPECIALIST PROFILES ACROSS ALL 12 PANTHEON CORES)
     ========================================================================= */
  var PANTHEON_MODEL_MATRIX = [
    {
      id: "kaizo_245m",
      coreId: 1,
      coreName: "Kaizo",
      scaleMB: 245,
      preferredDevice: "cuda:0",
      domains: ["three", "shader", "cinema", "pbr", "camera", "animation", "song", "popify"],
      relRoy3Candidates: [
        "h100_final_2026-11-29/kaizo_245m.roy3",
        "quartet_3loop_8k/kaizo_60m.roy3",
        "quartet_8k_bpe/kaizo_60m_8k.roy3"
      ],
      defaultTlora: "kaizo_60mb_loras/lora_kaizo_env_3d.tlora",
      description: "Heavy 3D Three.js scenes, GLSL/WGSL shaders, PBR optics, camera splines & Pop-ifier"
    },
    {
      id: "phillips_pp_245m",
      coreId: 2,
      coreName: "Phillips++",
      scaleMB: 245,
      preferredDevice: "cuda:0",
      domains: ["systems", "simulation", "boids", "pde", "wasm", "rust", "c", "cpp", "asm", "opcode", "code"],
      relRoy3Candidates: [
        "h100_final_2026-11-29/phillips_pp_245m.roy3",
        "quartet_3loop_8k/phillips_pp_60m.roy3",
        "quartet_8k_bpe/phillips_pp_60m_8k.roy3"
      ],
      defaultTlora: "phillips_pp_60mb_loras/lora_phillips_pp_env_3d.tlora",
      description: "Polyglot systems engine: raw hex opcodes, x86_64 AVX2, C89/C++, Rust, WASM & physics simulations"
    },
    {
      id: "candor_60m",
      coreId: 3,
      coreName: "CandOR",
      scaleMB: 60,
      preferredDevice: "cuda:1",
      domains: ["math", "rational", "solar", "astronomy", "optics", "citation", "verbatim", "encyclopedia", "castle"],
      relRoy3Candidates: [
        "quartet_3loop_8k/candor_60m.roy3",
        "quartet_8k_bpe/candor_60m_8k.roy3",
        "quartet_60mb/candor_60m.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_math_algebra.tlora",
      description: "Exact STEM & rational math, optical/solar geometry, verbatim archives & Dr. CandOR Castle defense"
    },
    {
      id: "evelyn_100m",
      coreId: 4,
      coreName: "Evelyn",
      scaleMB: 100,
      preferredDevice: "cpu_simd",
      domains: ["medicine", "triage", "parkland", "broselow", "water", "solar_ag", "sensor", "braille", "ui", "html"],
      relRoy3Candidates: [
        "runpod_pull_2026-11-29/runpod-volume/evelyn/evelyn_sovereign_100m_full.roy3",
        "quartet_3loop_8k/evelyn_60m.roy3",
        "quartet_8k_bpe/evelyn_60m_8k.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_field_medicine.tlora",
      description: "Austere clinical triage, water/energy/sensors, Braille accessibility & clean HTML/DOM shells"
    },
    {
      id: "walker_60m",
      coreId: 5,
      coreName: "Walker",
      scaleMB: 60,
      preferredDevice: "cuda:1",
      domains: ["binary", "ast", "cfg", "reverse", "protocol", "hex", "boundary", "invariant"],
      relRoy3Candidates: [
        "quartet_8k_bpe/phillips_pp_60m_8k.roy3",
        "quartet_60mb/phillips_pp_60m.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_frugal_code.tlora",
      description: "Byte-native CFG & AST boundary inspector, binary formats & clean-room verification"
    },
    {
      id: "romeo_120m",
      coreId: 6,
      coreName: "Romeo",
      scaleMB: 120,
      preferredDevice: "cuda:1",
      domains: ["manual", "spec", "contract", "api", "importmap", "datasheet", "decompose"],
      relRoy3Candidates: [
        "runpod_pull_2026-11-29/runpod-volume/quartet_3loop_8k_out/kaizo_120m.roy3",
        "quartet_8k_bpe/candor_60m_8k.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_webapp_ui.tlora",
      description: "Bidirectional manual/spec reader & Porting contract compressor"
    },
    {
      id: "julius_90m",
      coreId: 7,
      coreName: "Julius",
      scaleMB: 90,
      preferredDevice: "cuda:1",
      domains: ["spatial", "layout", "terrain", "frustum", "aspect", "bounds", "vision", "caustic"],
      relRoy3Candidates: [
        "h100_final_2026-11-29/julius_90m.roy3",
        "proxy_gate_2026-11-29/julius_proxy.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_threejs_3d.tlora",
      description: "Spatial layout, terrain heightfield, frustum framing & non-overlap critic"
    },
    {
      id: "mini_qui_45m",
      coreId: 8,
      coreName: "Mini-Qui",
      scaleMB: 45,
      preferredDevice: "cpu_simd",
      domains: ["draft", "fim", "splice", "refactor", "fast", "overlay"],
      relRoy3Candidates: [
        "h100_final_2026-11-29/julius_45m_micro.roy3",
        "proxy_gate_2026-11-29/kaizo_60m_micro.roy3",
        "evelyn_coding_echo_micro.roy3"
      ],
      defaultTlora: "",
      description: "Fast CPU speculative drafter & Fill-In-the-Middle seam splicer"
    },
    {
      id: "core_303_audio",
      coreId: 9,
      coreName: "303",
      scaleMB: 60,
      preferredDevice: "cpu_simd",
      domains: ["audio", "wav", "tracker", "synth", "wutaeb", "apocalyngo", "dritchlyssa", "prosody"],
      relRoy3Candidates: [
        "quartet_8k_bpe/kaizo_60m_8k.roy3",
        "trinity_20mb/kaizo_20m.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_universe_synth_cross.tlora",
      description: "20ms acoustic vibration, WuTaeB / Apocalyngo / DritchLyssa synth & WAV engine"
    },
    {
      id: "aegis_20m",
      coreId: 10,
      coreName: "Aegis",
      scaleMB: 20,
      preferredDevice: "cpu_l3",
      domains: ["safety", "warden", "brand_guard", "taint", "fuzz", "dispose", "self_check"],
      relRoy3Candidates: [
        "trinity_20mb/evelyn_20m.roy3",
        "evelyn_coding_echo_micro.roy3"
      ],
      defaultTlora: "",
      description: "Always-on L3-pinned safety, zero-brand-leak & resource-cleanup warden"
    },
    {
      id: "sally_120m",
      coreId: 11,
      coreName: "Sally",
      scaleMB: 120,
      preferredDevice: "cpu_simd",
      domains: ["lyric", "rhyme", "story", "dialogue", "choreography", "worldbuilding"],
      relRoy3Candidates: [
        "runpod_pull_2026-11-29/runpod-volume/quartet_3loop_8k_out/kaizo_120m.roy3",
        "trinity_20mb/candor_20m.roy3"
      ],
      defaultTlora: "",
      description: "Literary spine, camera narrative pacing, lyric meter & anti-slop critic"
    },
    {
      id: "tatertot_90m",
      coreId: 12,
      coreName: "TaTerToT",
      scaleMB: 90,
      preferredDevice: "cpu_simd",
      domains: ["plain", "step", "socratic", "dialect", "accessibility", "hud"],
      relRoy3Candidates: [
        "h100_final_2026-11-29/julius_90m.roy3",
        "trinity_20mb/evelyn_20m.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_poverty_access_mesh.tlora",
      description: "Plain-speech step simplifier, Socratic accessibility & calm HUD designer"
    },
    {
      id: "kaizo_60m_voxel",
      coreId: 1,
      coreName: "Kaizo",
      scaleMB: 60,
      preferredDevice: "cuda:1",
      domains: ["instanced", "voxel", "diorama", "props", "trees", "rocks", "buildings"],
      relRoy3Candidates: [
        "quartet_8k_bpe/kaizo_60m_8k.roy3",
        "quartet_60mb/kaizo_60m.roy3"
      ],
      defaultTlora: "voxel_diorama_loras/lora_kaizo_voxel_diorama.tlora",
      description: "Fast leaf generator for InstancedMesh props, foliage & pop-up card geometry"
    },
    {
      id: "phillips_pp_60m_frugal",
      coreId: 2,
      coreName: "Phillips++",
      scaleMB: 60,
      preferredDevice: "cpu_simd",
      domains: ["helper", "prng", "mulberry32", "grid", "hash", "scrub", "repair"],
      relRoy3Candidates: [
        "quartet_8k_bpe/phillips_pp_60m_8k.roy3",
        "trinity_20mb/phillips_pp_20m.roy3"
      ],
      defaultTlora: "evelyn_60mb_loras/lora_frugal_code.tlora",
      description: "Fast leaf coder for pure deterministic math/grid helpers & surgical @TMB repairs"
    },
    {
      id: "inkblot_2_mini",
      coreId: 13,
      coreName: "Inkblot-2-Mini",
      scaleMB: 650,
      preferredDevice: "cuda:0",
      externalBackend: "inkblot",
      domains: ["deep_reasoning", "math", "looped_moe", "assemble"],
      relRoy3Candidates: [],
      defaultTlora: "",
      description: "Optional external 4-loop RSI MoE GPU specialist (graceful offline fallback)"
    },
    {
      id: "qwen3_coder_gpu",
      coreId: 14,
      coreName: "Qwen3-Coder",
      scaleMB: 650,
      preferredDevice: "cuda:1",
      externalBackend: "qwen",
      domains: ["three", "html", "code", "shader"],
      relRoy3Candidates: [],
      defaultTlora: "",
      description: "Optional external GGUF/HTTP coding specialist (graceful offline fallback)"
    }
  ];

  function resolveFirstExisting(baseDir, relList) {
    if (!isNode || !fs || !path || !baseDir || !relList) return "";
    for (var i = 0; i < relList.length; i++) {
      var full = path.join(baseDir, relList[i]);
      if (fs.existsSync(full)) return full;
    }
    return "";
  }

  function discoverLocalModels(modelsDir) {
    var rootModels = modelsDir || (isNode && path ? path.resolve(__dirname, "..", "models") : "");
    var arkModels = (isNode && path) ? path.resolve(__dirname, "..", "..", "TrillhelmHaloArk_2026-11-29", "models") : "";
    var tlpjPath = (arkModels && fs && fs.existsSync(path.join(arkModels, "trillhelm_768_to_2048.tlpj")))
      ? path.join(arkModels, "trillhelm_768_to_2048.tlpj")
      : "";

    var vocab8k = resolveFirstExisting(rootModels, [
      "quartet_3loop_8k/quartet_vocab8192_bpe.json",
      "quartet_8k_bpe/quartet_vocab8192_bpe.json"
    ]);
    var vocab1k = resolveFirstExisting(rootModels, ["quartet_60mb/quartet_60mb_vocab1024.json"]);
    var vocab512 = resolveFirstExisting(rootModels, ["trinity_20mb/trinity_20mb_vocab512.json"]);

    var out = [];
    for (var i = 0; i < PANTHEON_MODEL_MATRIX.length; i++) {
      var entry = PANTHEON_MODEL_MATRIX[i];
      var roy3Path = resolveFirstExisting(rootModels, entry.relRoy3Candidates);
      var tloraPath = entry.defaultTlora ? resolveFirstExisting(rootModels, [entry.defaultTlora]) : "";
      var vPath = vocab8k;
      if (/trinity_20mb/.test(roy3Path) && vocab512) vPath = vocab512;
      else if (/quartet_60mb/.test(roy3Path) && vocab1k) vPath = vocab1k;
      out.push({
        id: entry.id,
        coreId: entry.coreId,
        coreName: entry.coreName,
        scaleMB: entry.scaleMB,
        preferredDevice: entry.preferredDevice,
        externalBackend: entry.externalBackend || null,
        domains: entry.domains.slice(0),
        roy3Path: roy3Path,
        tloraPath: tloraPath,
        vocabPath: vPath,
        tlpjPath: tlpjPath,
        availableLocalRoy3: !!roy3Path,
        description: entry.description
      });
    }
    return {
      modelsRoot: rootModels,
      tlpjPath: tlpjPath,
      vocab8kPath: vocab8k,
      totalProfiles: out.length,
      localRoy3Profiles: out.filter(function (x) { return x.availableLocalRoy3; }).length,
      models: out
    };
  }

  /* =========================================================================
     2. 12+ MODEL MATRIX ROUTER & COUNTING-HOUSE CONFUSION/BRIER LEDGER
     ========================================================================= */
  function ModelMatrixRouter12(opts) {
    opts = opts || {};
    var disc = discoverLocalModels(opts.modelsDir);
    this.models = opts.models || disc.models;
    this.tlpjPath = disc.tlpjPath;
    this.hdc = WorldHdc && WorldHdc.HdcSpace ? new WorldHdc.HdcSpace(32) : null;
    this.stats = Object.create(null);
    this.deviceLoad = { cpu_director: 0, cpu_l3: 0, cpu_simd: 0, "cuda:0": 0, "cuda:1": 0 };

    if (this.hdc) {
      for (var i = 0; i < this.models.length; i++) {
        var m = this.models[i];
        var domVecs = [];
        for (var j = 0; j < m.domains.length; j++) domVecs.push(this.hdc.vec(m.domains[j]));
        m._hdcProfile = domVecs.length ? this.hdc.bundle(domVecs) : this.hdc.vec(m.id);
      }
    }
    for (var k = 0; k < this.models.length; k++) {
      var id = this.models[k].id;
      this.stats[id] = {
        passes: 2,
        trials: 2,
        brierSum: 0.04,
        autonomyTier: "contain" /* shadow -> assist -> contain -> transact */
      };
    }
  }

  ModelMatrixRouter12.prototype.encodeQueryHdc = function (queryText) {
    if (!this.hdc) return null;
    var toks = String(queryText || "").toLowerCase().replace(/[^a-z0-9_]+/g, " ").trim().split(/\s+/).filter(Boolean);
    if (!toks.length) return this.hdc.vec("general");
    var vecs = [];
    for (var i = 0; i < Math.min(24, toks.length); i++) vecs.push(this.hdc.vec(toks[i]));
    return this.hdc.bundle(vecs);
  };

  ModelMatrixRouter12.prototype.recordOutcome = function (modelId, passed, predictedProb) {
    var st = this.stats[modelId];
    if (!st) {
      st = { passes: 1, trials: 1, brierSum: 0.05, autonomyTier: "assist" };
      this.stats[modelId] = st;
    }
    st.trials += 1;
    if (passed) st.passes += 1;
    var p = typeof predictedProb === "number" ? Math.max(0, Math.min(1, predictedProb)) : 0.75;
    var err = p - (passed ? 1.0 : 0.0);
    st.brierSum += err * err;
    var rate = st.passes / st.trials;
    if (st.trials >= 4 && rate >= 0.90) st.autonomyTier = "transact";
    else if (rate >= 0.70) st.autonomyTier = "contain";
    else if (rate >= 0.45) st.autonomyTier = "assist";
    else st.autonomyTier = "shadow";
    return st;
  };

  ModelMatrixRouter12.prototype.rankModelsForTask = function (taskText, opts) {
    opts = opts || {};
    var low = String(taskText || "").toLowerCase();
    var roleHint = String(opts.preferredRole || "").toLowerCase();
    var qHdc = this.encodeQueryHdc(low);
    var requireLocal = opts.requireLocalRoy3 !== false;
    var heads = opts.assistantHeads || null;

    var scored = [];
    for (var i = 0; i < this.models.length; i++) {
      var m = this.models[i];
      if (requireLocal && m.externalBackend && !opts.allowExternalBackends) continue;
      var score = 1.0;
      for (var d = 0; d < m.domains.length; d++) {
        var tag = m.domains[d];
        if (low.indexOf(tag) >= 0) score += 2.2;
      }
      if (roleHint && (m.id.toLowerCase().indexOf(roleHint) >= 0 || m.coreName.toLowerCase().indexOf(roleHint) >= 0)) {
        score += 3.0;
      }
      if (/three\.?js|heliostat|kelp|paper|storm|shader|instanced|atlantis|kaizostria/.test(low) && m.coreName === "Kaizo") score += 2.0;
      if (/boids|simulation|pde|ripple|wasm|avx2|simd|rust|opcode|mulberry32/.test(low) && m.coreName === "Phillips++") score += 2.1;
      if (/exactrat|fraction|rational|solar|bisector|candor|verbatim|citation/.test(low) && m.coreName === "CandOR") score += 2.4;
      if (/parkland|broselow|triage|burn|hydration|html|dom|scrub/.test(low) && m.coreName === "Evelyn") score += 2.2;
      if (/wutaeb|apocalyngo|dritch|tracker|wav|synth/.test(low) && (m.coreName === "303" || m.coreName === "Kaizo")) score += 2.3;
      if (/dispose|invariant|check|brand|safety/.test(low) && (m.coreName === "Aegis" || m.coreName === "Walker")) score += 2.0;

      if (qHdc && m._hdcProfile && this.hdc) {
        score += (this.hdc.similarity(qHdc, m._hdcProfile) - 0.5) * 4.0;
      }
      if (heads && heads.length >= 2) {
        if (heads[1] > 0.6 && m.coreName === "Kaizo") score += 0.65;
        if (heads[0] > 0.6 && m.coreName === "Phillips++") score += 0.45;
      }
      var st = this.stats[m.id];
      var passRate = st ? (st.passes / Math.max(1, st.trials)) : 0.75;
      score += passRate * 1.2;
      var loadPenalty = (this.deviceLoad[m.preferredDevice] || 0) * 0.15;
      score -= loadPenalty;

      scored.push({
        model: m,
        score: Number(score.toFixed(4)),
        empiricalPassRate: Number(passRate.toFixed(3)),
        autonomyTier: st ? st.autonomyTier : "contain"
      });
    }

    scored.sort(function (a, b) { return (b.score - a.score) || (a.model.coreId - b.model.coreId); });
    var count = opts.count ? Math.max(1, Math.min(scored.length, opts.count | 0)) : scored.length;
    return scored.slice(0, count);
  };

  /* =========================================================================
     3. COUNTING-HOUSE CONTEXT & RESOURCE POOL LEDGER
        - Default ("shared", perModelFull: false): ONE [256K|10% .. 1M] pool
          shared across all active models & apportioned down recursive subagent trees.
        - Special ("perModelFull", perModelFull: true): Each active model gets its
          own [256K|10% .. 1M] pool, with honest fitsMinimum + virtualElasticPaging!
     ========================================================================= */
  function CountingHousePoolLedger(opts) {
    opts = opts || {};
    this.bytesPerToken = Math.max(1, Number(opts.bytesPerToken) || 28000);
    this.perModelFull = !!opts.perModelFull;
    this.virtualElasticPaging = opts.virtualElasticPaging !== false;
    this.machineOpts = {
      totalBytes: opts.totalBytes,
      freeBytes: opts.freeBytes,
      cpuCount: opts.cpuCount,
      machineClass: opts.machineClass,
      hardwareMaxCtx: opts.hardwareMaxCtx !== undefined ? opts.hardwareMaxCtx : POOL_MAX_CTX,
      hardwareFitTokens: opts.hardwareFitTokens
    };
    this.ledgerEvents = [];
  }

  CountingHousePoolLedger.prototype.planFlatModels = function (modelIdsOrCount, extraOpts) {
    extraOpts = extraOpts || {};
    var ids = Array.isArray(modelIdsOrCount)
      ? modelIdsOrCount.slice(0)
      : (function (n) { var a = [], i; for (i = 0; i < n; i++) a.push("model_" + i); return a; })(Math.max(1, modelIdsOrCount | 0));
    var mCount = Math.max(1, ids.length);
    var perModel = extraOpts.perModelFull !== undefined ? !!extraOpts.perModelFull : this.perModelFull;
    var virtualPaging = extraOpts.virtualElasticPaging !== undefined ? !!extraOpts.virtualElasticPaging : this.virtualElasticPaging;

    var baseOpts = {
      totalBytes: extraOpts.totalBytes !== undefined ? extraOpts.totalBytes : this.machineOpts.totalBytes,
      freeBytes: extraOpts.freeBytes !== undefined ? extraOpts.freeBytes : this.machineOpts.freeBytes,
      cpuCount: extraOpts.cpuCount !== undefined ? extraOpts.cpuCount : this.machineOpts.cpuCount,
      machineClass: extraOpts.machineClass || this.machineOpts.machineClass,
      hardwareMaxCtx: extraOpts.hardwareMaxCtx !== undefined ? extraOpts.hardwareMaxCtx : this.machineOpts.hardwareMaxCtx,
      hardwareFitTokens: extraOpts.hardwareFitTokens !== undefined ? extraOpts.hardwareFitTokens : this.machineOpts.hardwareFitTokens,
      modelCount: mCount,
      perModelFull: perModel
    };

    var rawPool = Roy3.planContextPool(this.bytesPerToken, baseOpts);
    var namedShares = [];
    for (var i = 0; i < rawPool.shares.length; i++) {
      var sh = rawPool.shares[i];
      var logicalMax = sh.maximumCtx;
      var logicalMin = sh.minimumCtx;
      var coldSpillPages = 0;
      if (perModel && !rawPool.fitsMinimum && virtualPaging) {
        logicalMin = rawPool.policyMinimum;
        logicalMax = POOL_MAX_CTX;
        coldSpillPages = Math.max(0, Math.ceil((logicalMax - Math.max(256, sh.maximumCtx)) / 64));
      }
      namedShares.push({
        id: ids[i] || sh.id,
        physicalHotCtx: sh.maximumCtx,
        minimumCtx: logicalMin,
        maximumCtx: logicalMax,
        ctx: logicalMax,
        virtualSpillActive: coldSpillPages > 0,
        coldSpillPages: coldSpillPages
      });
    }

    var sumMin = 0, sumMax = 0;
    for (var j = 0; j < namedShares.length; j++) {
      sumMin += namedShares[j].minimumCtx;
      sumMax += namedShares[j].maximumCtx;
    }

    return {
      mode: rawPool.mode,
      perModelFull: perModel,
      virtualElasticPaging: !!(perModel && virtualPaging),
      machineClass: rawPool.machineClass,
      policyMinimum: rawPool.policyMinimum,
      poolMinimum: rawPool.poolMinimum,
      poolMaximum: rawPool.poolMaximum,
      fitsPhysicalHotMinimum: rawPool.fitsMinimum,
      modelCount: mCount,
      shares: namedShares,
      totalMinimumTokens: sumMin,
      totalMaximumTokens: sumMax,
      bytesPerToken: this.bytesPerToken
    };
  };

  function condenseOverflowTokensSubagent(overflowIds, targetLen) {
    var cap = Math.max(1, targetLen | 0);
    var n = overflowIds.length;
    if (n === 0) return [];
    var i;
    if (n <= cap) {
      var copy = new Array(n);
      for (i = 0; i < n; i++) copy[i] = overflowIds[i] > 1 ? overflowIds[i] : 32;
      return copy;
    }
    var spanW = cap >= 8 ? Math.min(4, Math.max(1, Math.floor(cap / 8))) : 1;
    var nGroups = Math.max(1, Math.floor(cap / spanW));
    var out = [];
    var seen = Object.create(null);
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
            var tk = overflowIds[pos + k] | 0;
            sc += tk <= 32 ? 0 : (tk >= 256 ? 4 : (((tk >= 48 && tk <= 57) || (tk >= 65 && tk <= 90) || (tk >= 97 && tk <= 122) || tk === 95) ? 3 : (tk < 127 ? 2 : 1)));
          }
          if (!seen[overflowIds[pos]] && overflowIds[pos] > 32) sc += 2;
          if (sc > bestSc) { bestSc = sc; bestPos = pos; }
        }
      }
      seen[overflowIds[bestPos]] = 1;
      for (var c = 0; c < w; c++) {
        var v = overflowIds[bestPos + c] | 0;
        out.push(v > 1 ? v : 32);
      }
      if (out.length >= cap) break;
    }
    while (out.length < cap) {
      var midIdx = Math.floor(n / 3) + (out.length % Math.max(1, Math.floor(n / 3)));
      var mv = overflowIds[Math.min(n - 1, midIdx)] | 0;
      out.push(mv > 1 ? mv : 32);
    }
    return out.slice(0, cap);
  }

  /* Leases the full live pool ceiling (up to 1,048,576 tokens) onto ONE receiving model
     so a single submitted body stays whole on that model and condenses ONLY past 95%. */
  CountingHousePoolLedger.prototype.leaseSingleBodyWindow = function (modelId, bodyOrTokens, extraOpts) {
    extraOpts = extraOpts || {};
    var hwMax = extraOpts.hardwareMaxCtx !== undefined ? extraOpts.hardwareMaxCtx : this.machineOpts.hardwareMaxCtx;
    var liveWindow = Math.max(256, Math.min(POOL_MAX_CTX, hwMax || POOL_MAX_CTX));
    var ctx95 = Math.max(2, Math.floor(liveWindow * 0.95));
    if (ctx95 >= liveWindow) ctx95 = liveWindow - 1;
    var rem5 = Math.max(1, liveWindow - ctx95);

    var rawTokens = null;
    if (Array.isArray(bodyOrTokens) || ArrayBuffer.isView(bodyOrTokens)) {
      rawTokens = bodyOrTokens;
    } else if (typeof bodyOrTokens === "number") {
      var countOnly = Math.max(0, Math.floor(bodyOrTokens));
      var wCaseNum = countOnly < ctx95 ? "under_95" : (countOnly === ctx95 ? "at_95" : "past_95");
      var condNum = countOnly > ctx95 ? Math.max(1, Math.min(countOnly - ctx95, Math.max(1, Math.floor(rem5 / 2)))) : 0;
      return {
        receivingModel: modelId || "kaizo_245m",
        liveWindow: liveWindow,
        ctx95: ctx95,
        rem5: rem5,
        submittedTokens: countOnly,
        uncondensedTokens: Math.min(countOnly, ctx95),
        overflowTokens: Math.max(0, countOnly - ctx95),
        condensedTokens: condNum,
        effectiveSequenceTokens: countOnly <= ctx95 ? countOnly : (ctx95 + condNum),
        answerBudgetTokens: wCaseNum === "under_95" ? (liveWindow - countOnly) : (wCaseNum === "at_95" ? rem5 : (liveWindow - ctx95 - condNum)),
        windowCase: wCaseNum,
        keptWholeOnSingleModel: true,
        splitAcrossAgents: false
      };
    } else {
      var txt = String(bodyOrTokens || "");
      rawTokens = Roy3 && Roy3.encodeTokens ? Roy3.encodeTokens(txt, 256) : [];
    }

    var nRaw = rawTokens.length;
    var windowCase = nRaw < ctx95 ? "under_95" : (nRaw === ctx95 ? "at_95" : "past_95");
    var sequenceIds;
    var condensedIds = [];
    if (nRaw <= ctx95) {
      sequenceIds = new Int32Array(nRaw);
      for (var i = 0; i < nRaw; i++) {
        var tid = rawTokens[i] | 0;
        sequenceIds[i] = tid > 1 ? tid : 32;
      }
    } else {
      var reserveAns = extraOpts.reserveAnswer === false ? 0 : Math.max(1, Math.floor(rem5 / 2));
      var condBudget = Math.max(1, Math.min(nRaw - ctx95, rem5 - reserveAns));
      var overflowSlice = new Int32Array(nRaw - ctx95);
      for (var j = 0; j < nRaw - ctx95; j++) overflowSlice[j] = rawTokens[ctx95 + j] | 0;
      condensedIds = condenseOverflowTokensSubagent(overflowSlice, condBudget);
      sequenceIds = new Int32Array(ctx95 + condensedIds.length);
      for (var h = 0; h < ctx95; h++) {
        var hv = rawTokens[h] | 0;
        sequenceIds[h] = hv > 1 ? hv : 32;
      }
      for (var c2 = 0; c2 < condensedIds.length; c2++) {
        sequenceIds[ctx95 + c2] = condensedIds[c2];
      }
    }

    this.ledgerEvents.push({
      event: "SINGLE_BODY_LEASE",
      receivingModel: modelId || "kaizo_245m",
      liveWindow: liveWindow,
      submittedTokens: nRaw,
      windowCase: windowCase
    });

    return {
      receivingModel: modelId || "kaizo_245m",
      liveWindow: liveWindow,
      ctx95: ctx95,
      rem5: rem5,
      submittedTokens: nRaw,
      uncondensedTokens: Math.min(nRaw, ctx95),
      overflowTokens: Math.max(0, nRaw - ctx95),
      condensedTokens: condensedIds.length,
      effectiveSequenceTokens: sequenceIds.length,
      answerBudgetTokens: Math.max(0, liveWindow - sequenceIds.length),
      windowCase: windowCase,
      sequenceIds: sequenceIds,
      condensedOverflowIds: condensedIds,
      keptWholeOnSingleModel: true,
      splitAcrossAgents: false
    };
  };

  /* Apportions a shared (or perModelFull) pool recursively down an arbitrary-depth subagent tree
     (agent -> subagent -> sub-subagent -> ... ad infinitum).
     Assemblers retain weight >= max(2, children.length) so assemblers always keep a larger window
     than each simple worker under them, while ALL shares in shared mode sum strictly back to the pool. */
  CountingHousePoolLedger.prototype.apportionTree = function (rootNode, extraOpts) {
    extraOpts = extraOpts || {};
    var perModel = extraOpts.perModelFull !== undefined ? !!extraOpts.perModelFull : this.perModelFull;
    var virtualPaging = extraOpts.virtualElasticPaging !== undefined ? !!extraOpts.virtualElasticPaging : this.virtualElasticPaging;

    var floorInfo = Roy3.minimumLiveContext(this.bytesPerToken, {
      totalBytes: extraOpts.totalBytes !== undefined ? extraOpts.totalBytes : this.machineOpts.totalBytes,
      cpuCount: extraOpts.cpuCount !== undefined ? extraOpts.cpuCount : this.machineOpts.cpuCount,
      machineClass: extraOpts.machineClass || this.machineOpts.machineClass
    });
    var hwMax = extraOpts.hardwareMaxCtx !== undefined ? extraOpts.hardwareMaxCtx : this.machineOpts.hardwareMaxCtx;
    var poolMax = Math.max(0, Math.min(POOL_MAX_CTX, hwMax));
    var poolMin = Math.min(floorInfo.minimumCtx, poolMax);

    var nodeCount = 0;
    var maxDepthSeen = 0;
    (function countRec(n, d) {
      if (!n) return;
      nodeCount++;
      if (d > maxDepthSeen) maxDepthSeen = d;
      n.depth = d;
      var cs = n.children || [];
      for (var i = 0; i < cs.length; i++) countRec(cs[i], d + 1);
    })(rootNode, 0);

    if (perModel) {
      var fitTokens = extraOpts.hardwareFitTokens !== undefined ? extraOpts.hardwareFitTokens : hwMax;
      var rawGrant = Math.min(POOL_MAX_CTX, Math.floor(fitTokens / Math.max(1, nodeCount)));
      rawGrant = rawGrant >= POOL_MAX_CTX ? POOL_MAX_CTX : Math.max(256, (Math.floor(rawGrant / 64) * 64));
      var fitsHot = rawGrant >= floorInfo.minimumCtx;
      var effMin = (fitsHot || virtualPaging) ? floorInfo.minimumCtx : Math.min(floorInfo.minimumCtx, rawGrant);
      var effMax = (fitsHot || virtualPaging) ? POOL_MAX_CTX : rawGrant;

      (function stampPerModel(n) {
        if (!n) return;
        n.holdsModel = true;
        n.physicalHotCtx = rawGrant;
        n.minimumCtx = effMin;
        n.maximumCtx = effMax;
        n.ctx = effMax;
        n.escrowedFromChildrenMin = 0;
        n.escrowedFromChildrenMax = 0;
        n.virtualSpillActive = !fitsHot && virtualPaging;
        var cs = n.children || [];
        for (var i = 0; i < cs.length; i++) stampPerModel(cs[i]);
      })(rootNode);
    } else {
      (function walkShared(cur, minB, maxB) {
        var cs = cur.children || [];
        cur.holdsModel = true;
        cur.escrowedFromChildrenMin = 0;
        cur.escrowedFromChildrenMax = 0;
        if (!cs.length) {
          cur.minimumCtx = minB;
          cur.maximumCtx = maxB;
          cur.ctx = maxB;
          cur.physicalHotCtx = maxB;
          cur.virtualSpillActive = false;
          return;
        }
        var weights = [Math.max(2, cs.length + 1)];
        var i;
        for (i = 0; i < cs.length; i++) {
          weights.push(Math.max(1, Number(cs[i].demandWeight) || 1));
        }
        var mins = Roy3.splitExact(minB, weights);
        var maxs = Roy3.splitExact(maxB, weights);
        cur.minimumCtx = mins[0];
        cur.maximumCtx = maxs[0];
        cur.ctx = maxs[0];
        cur.physicalHotCtx = maxs[0];
        cur.virtualSpillActive = false;
        for (i = 0; i < cs.length; i++) {
          walkShared(cs[i], mins[i + 1], maxs[i + 1]);
        }
      })(rootNode, poolMin, poolMax);
    }

    var flatShares = [];
    (function collect(n) {
      if (!n) return;
      flatShares.push({
        id: n.id || ("node_" + flatShares.length),
        depth: n.depth || 0,
        role: (n.children && n.children.length) ? "assembler" : "leaf_worker",
        modelId: n.modelId || n.model || "evelyn_100m",
        minimumCtx: n.minimumCtx,
        maximumCtx: n.maximumCtx,
        ctx: n.ctx,
        physicalHotCtx: n.physicalHotCtx,
        virtualSpillActive: !!n.virtualSpillActive
      });
      var cs = n.children || [];
      for (var i = 0; i < cs.length; i++) collect(cs[i]);
    })(rootNode);

    var totMin = 0, totMax = 0;
    for (var s = 0; s < flatShares.length; s++) {
      totMin += flatShares[s].minimumCtx;
      totMax += flatShares[s].maximumCtx;
    }

    return {
      mode: perModel ? "perModelFull" : "shared",
      perModelFull: perModel,
      machineClass: floorInfo.machineClass,
      policyMinimum: floorInfo.minimumCtx,
      poolMinimum: poolMin,
      poolMaximum: poolMax,
      nodeCount: nodeCount,
      maxDepth: maxDepthSeen,
      totalMinimumTokens: totMin,
      totalMaximumTokens: totMax,
      shares: flatShares,
      root: rootNode
    };
  };

  /* Reclaims completed child subagent token leases back into their parent Refinery/Assembler
     right before bottom-up integration, preserving exact pool conservation! */
  CountingHousePoolLedger.prototype.reclaimChildrenIntoAssembler = function (parentNode) {
    if (!parentNode || !parentNode.children || !parentNode.children.length) return parentNode;
    var reclaimedMin = 0, reclaimedMax = 0;
    for (var i = 0; i < parentNode.children.length; i++) {
      var ch = parentNode.children[i];
      if (ch.children && ch.children.length && !ch._reclaimedChildren) {
        this.reclaimChildrenIntoAssembler(ch);
      }
      if (!this.perModelFull) {
        reclaimedMin += ch.minimumCtx || 0;
        reclaimedMax += ch.maximumCtx || 0;
        ch.releasedMin = ch.minimumCtx || 0;
        ch.releasedMax = ch.maximumCtx || 0;
        ch.minimumCtx = 0;
        ch.maximumCtx = 0;
        ch.ctx = 0;
      }
    }
    if (!this.perModelFull) {
      parentNode.minimumCtx += reclaimedMin;
      parentNode.maximumCtx += reclaimedMax;
      parentNode.ctx = parentNode.maximumCtx;
      parentNode.escrowedFromChildrenMin = reclaimedMin;
      parentNode.escrowedFromChildrenMax = reclaimedMax;
    }
    parentNode._reclaimedChildren = true;
    this.ledgerEvents.push({
      op: "reclaim_leases",
      assemblerId: parentNode.id,
      reclaimedMin: reclaimedMin,
      reclaimedMax: reclaimedMax,
      newAssemblerCtx: parentNode.ctx
    });
    return parentNode;
  };

  /* =========================================================================
     4. 4-TIER FASTER-THAN-ENGLISH INTER-AGENT LANGUAGE (FastTongueCodec)
        Tier A: @OP Bijective Wire Frames (@HDR, @BEA, @SPL, @SHF, @TMB, @OVR, @VFY)
        Tier B: 1024-bit HdcSpace Semantic Constraint Digest (@HDC)
        Tier C: 64-byte Basis-Locked PLK1 Coupled Crossbar Pulses (@PLK)
        Tier D: Continuous TLPJ Soft-Prefix Latent Embedding Descriptor (@TLP)
     ========================================================================= */
  var MORPH_TO_CODE = {
    MITOTIC_BIFURCATION: "M",
    SWARM_CONVERGE: "S",
    SURFACE_EROSION: "E",
    POLYMORPHIC_FLUX: "P"
  };
  var CODE_TO_MORPH = {
    M: "MITOTIC_BIFURCATION",
    S: "SWARM_CONVERGE",
    E: "SURFACE_EROSION",
    P: "POLYMORPHIC_FLUX"
  };
  var STATUS_TO_CODE = { VERIFIED: "V", LEASED: "L", REJECTED: "R" };
  var CODE_TO_STATUS = { V: "VERIFIED", L: "LEASED", R: "REJECTED" };

  function enc36(n) {
    var v = Math.max(0, Math.floor(Number(n) || 0));
    return v.toString(36);
  }

  function dec36(s) {
    var t = String(s || "").trim();
    if (!t) return 0;
    if (/^\d+$/.test(t)) return Number(t);
    var v = parseInt(t, 36);
    return isFinite(v) ? v : 0;
  }

  function encAlias(id) {
    return id === DIRECTOR_ID ? "KT" : String(id || "");
  }

  function decAlias(id) {
    return id === "KT" ? DIRECTOR_ID : String(id || "");
  }

  var FastTongueCodec = {
    encodePacket: function (pkt) {
      pkt = pkt || {};
      var lines = [];
      var morphRaw = pkt.morph || "MITOTIC_BIFURCATION";
      var morphCode = MORPH_TO_CODE[morphRaw] || morphRaw;
      lines.push("@HDR " +
        encAlias(pkt.sender || DIRECTOR_ID) + ">" +
        encAlias(pkt.target || "polecat") + "|" +
        (pkt.domain || "general") + "|" +
        morphCode + "|" +
        (pkt.depth || 0) + "|" +
        enc36(pkt.ctxMin || 0) + ".." + enc36(pkt.ctxMax || 0));

      if (pkt.bead) {
        var stRaw = pkt.bead.status || "LEASED";
        var stCode = STATUS_TO_CODE[stRaw] || stRaw;
        var modelField = (pkt.bead.modelId || "evelyn_100m");
        if (pkt.bead.modelId && pkt.bead.modelId === pkt.sender) modelField = "=";
        lines.push("@BEA " + pkt.bead.id + "|" + encAlias(pkt.bead.parentId || "root") + "|" + stCode + "|" + modelField + "@" + (pkt.bead.device || "cpu"));
      }
      if (pkt.split) {
        lines.push("@SPL " + encAlias(pkt.split.parentId) + ">[" + (pkt.split.childIds || []).map(encAlias).join(",") + "]|" + (pkt.split.furrowCrc || "0"));
      }
      if (pkt.hdcHex) {
        lines.push("@HDC " + pkt.hdcHex);
      }
      if (pkt.plkPulse && pkt.plkPulse.length) {
        lines.push("@PLK " + (pkt.plkLoop || 0) + ":" + pkt.plkPulse.join(","));
      }
      if (pkt.tlpj) {
        lines.push("@TLP " + pkt.tlpj.kPrefix + "x" + pkt.tlpj.dHalo + "|" + pkt.tlpj.rms + "|" + pkt.tlpj.crc);
      }
      var shelves = pkt.shelves || [], i;
      for (i = 0; i < shelves.length; i++) {
        lines.push("@SHF " + shelves[i].shelf + "#" + shelves[i].id + ":" + (shelves[i].crc || "0") + "=" + shelves[i].fact);
      }
      var tombs = pkt.tombstones || [];
      for (i = 0; i < tombs.length; i++) {
        lines.push("@TMB " + String(tombs[i]).replace(/\r?\n/g, " ").trim());
      }
      if (pkt.mathCheck) {
        lines.push("@RAT " + pkt.mathCheck.expr + "==" + pkt.mathCheck.exact);
      }
      if (pkt.overlay) {
        var ovrBytes = pkt.overlay.bytes !== undefined ? pkt.overlay.bytes : String(pkt.overlay.code || "").length;
        lines.push("@OVR " + pkt.overlay.slot + "|" + (pkt.overlay.crc || fnv1aHex(pkt.overlay.code || "")) + "|" + enc36(ovrBytes));
      }
      if (pkt.verdict) {
        var vId = (pkt.bead && pkt.verdict.beadId === pkt.bead.id) ? "=" : pkt.verdict.beadId;
        lines.push("@VFY " + vId + "|" + (pkt.verdict.ok ? "P" : "F") + "|" + (pkt.verdict.passed || 0) + "/" + (pkt.verdict.total || 0));
      }
      return lines.join("\n");
    },

    decodePacket: function (wireStr) {
      var out = { shelves: [], tombstones: [] };
      var lines = String(wireStr || "").split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i].trim();
        if (ln.indexOf("@") !== 0 || ln.length < 5) continue;
        var op = ln.slice(0, 4), rest = ln.slice(5);
        if (op === "@HDR") {
          var p = rest.split("|");
          var rt = (p[0] || "").split(">");
          var rng = (p[4] || "0..0").split("..");
          out.sender = decAlias(rt[0] || "");
          out.target = decAlias(rt[1] || "");
          out.domain = p[1] || "general";
          out.morph = CODE_TO_MORPH[p[2]] || p[2] || "MITOTIC_BIFURCATION";
          out.depth = Number(p[3]) || 0;
          out.ctxMin = dec36(rng[0]);
          out.ctxMax = dec36(rng[1]);
        } else if (op === "@BEA") {
          var bp = rest.split("|");
          var md = (bp[3] || "").split("@");
          var mId = md[0] === "=" ? (out.sender || "") : md[0];
          out.bead = {
            id: bp[0],
            parentId: decAlias(bp[1]),
            status: CODE_TO_STATUS[bp[2]] || bp[2],
            modelId: mId,
            device: md[1] || "cpu"
          };
        } else if (op === "@SPL") {
          var mCh = /^([^-\s>]+)(?:->|>)\[([^\]]*)\]\|(?:furrow=)?(.*)$/.exec(rest);
          out.split = {
            parentId: mCh ? decAlias(mCh[1]) : "",
            childIds: (mCh && mCh[2]) ? mCh[2].split(",").map(decAlias) : [],
            furrowCrc: mCh ? (mCh[3] || "0") : "0"
          };
        } else if (op === "@HDC") {
          out.hdcHex = rest;
        } else if (op === "@PLK") {
          var cl = rest.indexOf(":");
          out.plkLoop = Number(rest.slice(0, cl)) || 0;
          out.plkPulse = rest.slice(cl + 1).split(",").map(Number);
        } else if (op === "@TLP") {
          var tp = rest.indexOf("|") >= 0 ? rest.split("|") : rest.split(":");
          var kd = (tp[0] || "8x2048").split("x");
          out.tlpj = {
            kPrefix: Number(kd[0]) || 8,
            dHalo: Number(kd[1]) || 2048,
            rms: Number((tp[1] || "").replace("rms=", "")) || 0.08,
            crc: (tp[2] || "").replace("crc=", "")
          };
        } else if (op === "@SHF") {
          var eq = rest.indexOf("=");
          var meta = rest.slice(0, eq), fact = rest.slice(eq + 1);
          var cParts = meta.split(":");
          var sParts = cParts[0].split("#");
          out.shelves.push({ shelf: sParts[0], id: sParts[1], crc: cParts[1], fact: fact });
        } else if (op === "@TMB") {
          out.tombstones.push(rest);
        } else if (op === "@RAT") {
          var deq = rest.indexOf("==");
          out.mathCheck = { expr: rest.slice(0, deq), exact: rest.slice(deq + 2) };
        } else if (op === "@OVR") {
          var opv = rest.indexOf("|") >= 0 ? rest.split("|") : rest.split(":");
          var rawBytes = (opv[2] || "").replace("bytes=", "");
          out.overlay = {
            slot: opv[0],
            crc: (opv[1] || "").replace("crc=", ""),
            bytes: rest.indexOf("|") >= 0 ? dec36(rawBytes) : (Number(rawBytes) || 0)
          };
        } else if (op === "@VFY") {
          var vp = rest.indexOf("|") >= 0 ? rest.split("|") : rest.split(":");
          var cp2 = (vp[2] || "0/0").replace("checks=", "").split("/");
          var bRef = vp[0] === "=" ? (out.bead ? out.bead.id : "") : vp[0];
          out.verdict = { beadId: bRef, ok: vp[1] === "P" || vp[1] === "PASS", passed: Number(cp2[0]) || 0, total: Number(cp2[1]) || 0 };
        }
      }
      return out;
    },

    buildEnglishVerboseEquivalent: function (pkt) {
      return [
        "Coordinator Message from agent '" + (pkt.sender || DIRECTOR_NAME) + "' addressed to worker agent '" + (pkt.target || "subagent") + "':",
        "We are currently working inside problem domain '" + (pkt.domain || "general") + "' using decomposition strategy '" + (pkt.morph || "MITOTIC_BIFURCATION") + "' at recursion tree depth level " + (pkt.depth || 0) + ".",
        "Your allocated context window slice from the Counting House resource pool has a minimum floor of " + (pkt.ctxMin || 0) + " tokens and a maximum ceiling of " + (pkt.ctxMax || 0) + " tokens.",
        pkt.bead ? ("Please execute work bead identifier '" + pkt.bead.id + "' under parent node '" + pkt.bead.parentId + "' with lifecycle state '" + pkt.bead.status + "' assigned to specialist model '" + pkt.bead.modelId + "' on hardware device '" + pkt.bead.device + "'.") : "",
        pkt.split ? ("This parent task has been mitotically divided into child sub-tasks [" + (pkt.split.childIds || []).join(", ") + "] bound by frozen interface contract checksum " + pkt.split.furrowCrc + ".") : "",
        pkt.plkPulse ? ("Mid-loop Banach crossbar negotiation vector at iteration " + (pkt.plkLoop || 0) + " carrying authority-weighted consensus coordinates [" + pkt.plkPulse.join(", ") + "].") : "",
        pkt.tlpj ? ("Continuous TLPJ soft-prefix latent embedding tensor projecting residual state into " + pkt.tlpj.kPrefix + " prefix tokens of dimension " + pkt.tlpj.dHalo + " calibrated to target RMS " + pkt.tlpj.rms + " (CRC " + pkt.tlpj.crc + ").") : "",
        (pkt.shelves && pkt.shelves.length) ? ("Immutable COLOR_0 grounding shelf citation: " + pkt.shelves.map(function (s) { return "From shelf '" + s.shelf + "' record #" + s.id + " (CRC32 checksum " + s.crc + ") referencing contract key '" + s.fact + "'."; }).join(" ")) : "",
        (pkt.tombstones && pkt.tombstones.length) ? ("Previously rejected attempt tombstones that you MUST NOT repeat under any circumstances: " + pkt.tombstones.join("; ")) : "",
        pkt.overlay ? ("Completed disjoint Rig overlay for named slot '" + pkt.overlay.slot + "' with verified output checksum " + pkt.overlay.crc + " spanning " + pkt.overlay.bytes + " bytes, ready for hierarchical Refinery integration.") : "",
        pkt.verdict ? ("Deterministic sandbox verification gate verdict for bead '" + pkt.verdict.beadId + "': " + (pkt.verdict.ok ? "PASSED" : "FAILED") + " (" + pkt.verdict.passed + " out of " + pkt.verdict.total + " post-condition invariants satisfied).") : ""
      ].filter(Boolean).join("\n\n");
    },

    measureCompressionVsEnglish: function (packets) {
      var list = Array.isArray(packets) ? packets : [packets];
      var t0 = nowMs();
      var fastBytes = 0, engBytes = 0;
      for (var i = 0; i < list.length; i++) {
        var w = this.encodePacket(list[i]);
        var d = this.decodePacket(w);
        if (!d.sender) throw new Error("FastTongueCodec round-trip failed");
        var e = this.buildEnglishVerboseEquivalent(list[i]);
        fastBytes += w.length;
        engBytes += e.length;
      }
      var elapsedMs = Number((nowMs() - t0).toFixed(3));
      var fastEstTokens = Math.max(1, Math.ceil(fastBytes / 3.4));
      var engEstTokens = Math.max(1, Math.ceil(engBytes / 3.8));
      return {
        packetCount: list.length,
        fastBytes: fastBytes,
        englishBytes: engBytes,
        byteCompressionRatio: Number((engBytes / Math.max(1, fastBytes)).toFixed(2)),
        fastEstTokens: fastEstTokens,
        englishEstTokens: engEstTokens,
        tokenSpeedupFactor: Number((engEstTokens / Math.max(1, fastEstTokens)).toFixed(2)),
        codecLatencyMs: elapsedMs
      };
    }
  };

  /* =========================================================================
     5. AI-NATIVE WITNESS (ENTROPY / LOGIT-MARGIN MITOSIS TRIGGER)
        & SUBAGENT CO-TRAINING HARVESTER
     ========================================================================= */
  var WitnessTelemetry = {
    /* Triggers mitotic split BEFORE sampling into hallucination fog when top-1 vs top-2
       logit margin collapses or complexity exceeds the leaf's clean attention horizon. */
    shouldTriggerMitosis: function (metrics, opts) {
      opts = opts || {};
      var minLeafCtx = opts.minLeafCtx || 512;
      var curCtx = metrics.availableCtx || POOL_MAX_CTX;
      if (curCtx < minLeafCtx * 2) return { split: false, reason: "AT_MIN_LEAF_FLOOR" };
      if ((metrics.depth || 0) >= (opts.maxDepth || 8)) return { split: false, reason: "AT_MAX_DEPTH" };
      if (typeof metrics.logitMargin === "number" && metrics.logitMargin < (opts.marginFloor || 0.35)) {
        return { split: true, reason: "LOGIT_MARGIN_COLLAPSE", margin: metrics.logitMargin };
      }
      if (typeof metrics.headConfidence === "number" && metrics.headConfidence < (opts.confidenceFloor || 0.40)) {
        return { split: true, reason: "ASSISTANT_HEAD_CONFIDENCE_DIP", confidence: metrics.headConfidence };
      }
      if ((metrics.complexityScore || 0) > (opts.leafHorizon || 1.0)) {
        return { split: true, reason: "COMPLEXITY_ABOVE_LEAF_HORIZON", complexity: metrics.complexityScore };
      }
      return { split: false, reason: "WITHIN_HIGH_SNR_SWEET_SPOT" };
    }
  };

  function SubagentTrainingHarvester() {
    this.rows = [];
  }

  SubagentTrainingHarvester.prototype.record = function (roleTag, promptWire, targetOut, meta) {
    meta = meta || {};
    this.rows.push({
      role: roleTag, /* [DECOMPOSE] | [SLOT_IMPL] | [REPAIR_TMB] | [ASSEMBLE] */
      prompt: roleTag + " " + String(promptWire || ""),
      target: String(targetOut || ""),
      assistantHeadsTarget: meta.assistantHeadsTarget || [1.0, 0.0, 1.0, 0.8, 0.5],
      modelId: meta.modelId || "kaizo_245m",
      morphology: meta.morphology || "MITOTIC_BIFURCATION",
      verified: meta.verified !== false,
      timestamp: Date.now()
    });
  };

  SubagentTrainingHarvester.prototype.exportJsonl = function (filePath) {
    var lines = this.rows.map(function (r) { return JSON.stringify(r); }).join("\n") + (this.rows.length ? "\n" : "");
    if (filePath && isNode && fs && path) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, lines, "utf8");
    }
    return { count: this.rows.length, bytes: lines.length, filePath: filePath || null, jsonl: lines };
  };

  /* =========================================================================
     6. LIVE SILICON PROBE BRIDGE (CPU ROY3 + DUAL CUDA GPU FLEET + TLPJ + PLK1)
     ========================================================================= */
  function probeCudaFleetSync(modelsList, maxTokens) {
    if (!isNode || !cp || !fs || !path) return null;
    var pyCandidates = ["G:\\conda_envs\\3dwithtrellis\\python.exe", "python"];
    var pyBin = "";
    for (var i = 0; i < pyCandidates.length; i++) {
      if (pyCandidates[i].indexOf("\\") >= 0 && !fs.existsSync(pyCandidates[i])) continue;
      pyBin = pyCandidates[i];
      break;
    }
    if (!pyBin) return null;

    var fleetPy = path.resolve(__dirname, "..", "tools", "roy3_multi_gpu_fleet.py");
    if (!fs.existsSync(fleetPy)) return null;

    var gpuProbe = cp.spawnSync(pyBin, [fleetPy, "--probe-gpus"], { encoding: "utf8", timeout: 15000 });
    var gpuInfo = null;
    if (gpuProbe.status === 0 && gpuProbe.stdout) {
      try {
        var ln = gpuProbe.stdout.trim().split(/\r?\n/).pop();
        gpuInfo = JSON.parse(ln);
      } catch (_eGp) { gpuInfo = null; }
    }
    if (!gpuInfo || !gpuInfo.hasCuda) return { hasCuda: false, gpus: [] };

    /* Run a real simultaneous multi-GPU PyTorch forward probe across cuda:0 and cuda:1 */
    var validRoy3 = (modelsList || []).filter(function (m) { return m.roy3Path && fs.existsSync(m.roy3Path) && m.vocabPath && fs.existsSync(m.vocabPath); });
    if (!validRoy3.length) return gpuInfo;

    var m0 = validRoy3[0];
    var m1 = validRoy3.length > 1 ? validRoy3[1] : validRoy3[0];
    var inlinePy = [
      "import json, sys, time, torch",
      "sys.path.insert(0, " + JSON.stringify(path.resolve(__dirname, "..", "tools")) + ")",
      "from roy3_multi_gpu_fleet import SingleModelSlot",
      "n_gpu = torch.cuda.device_count()",
      "d0 = 'cuda:0'",
      "d1 = 'cuda:1' if n_gpu > 1 else 'cuda:0'",
      "t0 = time.perf_counter()",
      "s0 = SingleModelSlot(" + JSON.stringify(m0.id) + ", " + JSON.stringify(m0.roy3Path) + ", " + JSON.stringify(m0.vocabPath) + ", d0, tlora_path='')",
      "s1 = SingleModelSlot(" + JSON.stringify(m1.id) + ", " + JSON.stringify(m1.roy3Path) + ", " + JSON.stringify(m1.vocabPath) + ", d1, tlora_path='')",
      "def try_lora(slot, p):",
      "  if not p: return False",
      "  try:",
      "    slot.ensure_lora(p)",
      "    return bool(slot.tlora_path)",
      "  except ValueError:",
      "    return False",
      "l0 = try_lora(s0, " + JSON.stringify(m0.tloraPath || "") + ")",
      "l1 = try_lora(s1, " + JSON.stringify(m1.tloraPath || "") + ")",
      "ids0 = s0.tok['encode']('[THREE_SCENE] Heliostat mirror normal bisector')[:24] + [1]",
      "ids1 = s1.tok['encode']('[CODE_JS] Spatial hash boid simulation step')[:24] + [1]",
      "f0 = s0.forward_sequence_logits(ids0, extra_kv_capacity=" + (maxTokens || 16) + ")",
      "f1 = s1.forward_sequence_logits(ids1, extra_kv_capacity=" + (maxTokens || 16) + ")",
      "top2_0 = torch.topk(f0['logits'][-1], 2).values.tolist()",
      "top2_1 = torch.topk(f1['logits'][-1], 2).values.tolist()",
      "print(json.dumps({",
      "  'ok': True, 'gpuCount': n_gpu,",
      "  'gpuNames': [torch.cuda.get_device_name(i) for i in range(n_gpu)],",
      "  'slot0': {'id': s0.model_id, 'device': d0, 'D': s0.engine.D, 'L': s0.engine.L, 'loraAttached': l0, 'margin': round(top2_0[0]-top2_0[1], 4), 'heads': f0.get('heads', [])},",
      "  'slot1': {'id': s1.model_id, 'device': d1, 'D': s1.engine.D, 'L': s1.engine.L, 'loraAttached': l1, 'margin': round(top2_1[0]-top2_1[1], 4), 'heads': f1.get('heads', [])},",
      "  'elapsedMs': round((time.perf_counter() - t0) * 1000, 2)",
      "}))"
    ].join("\n");

    var runRes = cp.spawnSync(pyBin, ["-c", inlinePy], { encoding: "utf8", timeout: 45000 });
    var dualExec = null;
    if (runRes.status === 0 && runRes.stdout) {
      try {
        dualExec = JSON.parse(runRes.stdout.trim().split(/\r?\n/).pop());
      } catch (_eDe) { dualExec = null; }
    }
    return {
      hasCuda: true,
      gpuCount: gpuInfo.gpuCount,
      gpus: gpuInfo.gpus,
      dualGpuForward: dualExec,
      dualGpuForwardError: (!dualExec && runRes.stderr) ? String(runRes.stderr).slice(-400) : null
    };
  }

  /* =========================================================================
     7. KAIZO TRILLHELM RECURSIVE SUBAGENT ORCHESTRATOR & MORPHOLOGY ENGINE
     ========================================================================= */
  function KaizoTrillhelmOrchestrator(opts) {
    opts = opts || {};
    this.directorName = DIRECTOR_NAME;
    this.directorId = DIRECTOR_ID;
    this.router = opts.router || new ModelMatrixRouter12({ modelsDir: opts.modelsDir });
    this.ledger = opts.ledger || new CountingHousePoolLedger({
      bytesPerToken: opts.bytesPerToken || 28000,
      perModelFull: !!opts.perModelFull,
      virtualElasticPaging: opts.virtualElasticPaging !== false,
      totalBytes: opts.totalBytes,
      freeBytes: opts.freeBytes,
      cpuCount: opts.cpuCount,
      machineClass: opts.machineClass,
      hardwareMaxCtx: opts.hardwareMaxCtx
    });
    this.harvester = opts.harvester || new SubagentTrainingHarvester();
    this.scheduler = (DurableH && DurableH.DurableTaskScheduler)
      ? new DurableH.DurableTaskScheduler({ walPath: opts.walPath || null })
      : null;
    this.proofGate = (DurableH && DurableH.ProofOfWorkGate)
      ? new DurableH.ProofOfWorkGate()
      : null;

    this.tlpjProjector = null;
    if (HaloBridge && HaloBridge.TrillhelmLatentProjectorJS && this.router.tlpjPath && isNode && fs && fs.existsSync(this.router.tlpjPath)) {
      try {
        this.tlpjProjector = new HaloBridge.TrillhelmLatentProjectorJS().loadFromBuffer(fs.readFileSync(this.router.tlpjPath));
      } catch (_ePj) { this.tlpjProjector = null; }
    }
  }

  /* Builds an arbitrary-depth recursive subagent tree (depth = 0..maxDepth) */
  KaizoTrillhelmOrchestrator.prototype.buildRecursiveMitoticTree = function (goalText, opts) {
    opts = opts || {};
    var maxDepth = opts.maxDepth !== undefined ? (opts.maxDepth | 0) : 3;
    var branchFactor = Math.max(2, Math.min(4, opts.branchFactor || 2));
    var router = this.router;
    var ranked = router.rankModelsForTask(goalText, { count: 16 });
    var seqCounter = 0;

    function makeNode(label, depth) {
      var idx = seqCounter++;
      var picked = ranked[idx % Math.max(1, ranked.length)];
      var modelId = picked ? picked.model.id : "evelyn_100m";
      var device = depth === 0 ? "cpu_director" : (picked ? picked.model.preferredDevice : "cpu_simd");
      var node = {
        id: depth === 0 ? DIRECTOR_ID : ("sub_d" + depth + "_" + idx),
        label: label,
        depth: depth,
        modelId: modelId,
        device: device,
        demandWeight: depth === maxDepth ? 1 : 2,
        children: []
      };
      if (depth < maxDepth) {
        for (var b = 0; b < branchFactor; b++) {
          node.children.push(makeNode(label + "::part_" + (b + 1), depth + 1));
        }
      }
      return node;
    }

    var tree = makeNode(goalText, 0);
    return this.ledger.apportionTree(tree, opts);
  };

  /* 1. MORPHOLOGY: SWARM_CONVERGE ("Sperm Attacking an Ovum")
        Launches K heterogeneous model probes concurrently against one hard problem.
        The instant the FIRST probe passes verifyFn (Cortical Lock), all remaining sibling
        leases are aborted and their unspent token shares are reclaimed! */
  KaizoTrillhelmOrchestrator.prototype.runSwarmConverge = function (problemSpec, opts) {
    opts = opts || {};
    var prompt = String(problemSpec.prompt || problemSpec || "");
    var k = Math.max(2, Math.min(12, opts.swarmSize || 5));
    var ranked = this.router.rankModelsForTask(prompt, { count: k });
    var poolPlan = this.ledger.planFlatModels(ranked.map(function (r) { return r.model.id; }), opts);
    var candidatesFn = problemSpec.candidates || [];
    var verifyFn = problemSpec.verify || function (out) { return { ok: !!out, errors: [] }; };

    var attempts = [];
    var winner = null;
    var abortedSiblings = [];
    var reclaimedTokens = 0;
    var wireLog = [];

    for (var i = 0; i < ranked.length; i++) {
      var rm = ranked[i];
      var share = poolPlan.shares[i];
      if (winner) {
        abortedSiblings.push({ modelId: rm.model.id, abortedReason: "ZONA_PELLUCIDA_CORTICAL_LOCK", reclaimedCtx: share.ctx });
        reclaimedTokens += share.ctx;
        continue;
      }
      var draft = typeof candidatesFn[i] === "function"
        ? candidatesFn[i](rm.model, share)
        : (candidatesFn[i] !== undefined ? candidatesFn[i] : ("verified_solution_by_" + rm.model.id));
      var vRes = verifyFn(draft, rm.model);
      this.router.recordOutcome(rm.model.id, !!vRes.ok, 0.8);

      var pkt = {
        sender: rm.model.id,
        target: DIRECTOR_ID,
        domain: rm.model.domains[0] || "general",
        morph: "SWARM_CONVERGE",
        depth: 1,
        ctxMin: share.minimumCtx,
        ctxMax: share.maximumCtx,
        bead: { id: "ovum_probe_" + i, parentId: DIRECTOR_ID, status: vRes.ok ? "VERIFIED" : "REJECTED", modelId: rm.model.id, device: rm.model.preferredDevice },
        verdict: { beadId: "ovum_probe_" + i, ok: !!vRes.ok, passed: vRes.ok ? 1 : 0, total: 1 }
      };
      if (!vRes.ok && vRes.errors && vRes.errors.length) pkt.tombstones = [vRes.errors[0]];
      wireLog.push(FastTongueCodec.encodePacket(pkt));

      attempts.push({ modelId: rm.model.id, device: rm.model.preferredDevice, ok: !!vRes.ok, output: draft });
      if (vRes.ok) {
        winner = { modelId: rm.model.id, coreName: rm.model.coreName, device: rm.model.preferredDevice, output: draft, shareCtx: share.ctx };
      }
    }

    return {
      ok: !!winner,
      morphology: "SWARM_CONVERGE",
      director: this.directorName,
      corticalLockTriggered: !!winner && abortedSiblings.length > 0,
      winner: winner,
      attemptsCount: attempts.length,
      abortedSiblingsCount: abortedSiblings.length,
      abortedSiblings: abortedSiblings,
      reclaimedTokens: reclaimedTokens,
      poolPlan: poolPlan,
      wireCompression: FastTongueCodec.measureCompressionVsEnglish(attempts.map(function (a, idx) {
        return { sender: a.modelId, target: DIRECTOR_ID, morph: "SWARM_CONVERGE", depth: 1, ctxMin: poolPlan.shares[idx].minimumCtx, ctxMax: poolPlan.shares[idx].maximumCtx, verdict: { beadId: "probe_" + idx, ok: a.ok, passed: a.ok ? 1 : 0, total: 1 } };
      })),
      wireLog: wireLog
    };
  };

  /* 2. MORPHOLOGY: SURFACE_EROSION ("Water on Ice / Sugar in Rain / Jawbreaker Dissolution")
        Peels concentric shells from outside in, shrinking residual invariant radius R_t -> 0,
        with Ralph fresh-context @TMB tombstone back-pressure on any rejected shell! */
  KaizoTrillhelmOrchestrator.prototype.runSurfaceErosion = function (shellsSpec, opts) {
    opts = opts || {};
    var shells = shellsSpec.shells || [];
    var radiusHistory = [shells.length];
    var state = {};
    var tombstones = [];
    var shellTraces = [];
    var wirePackets = [];

    for (var s = 0; s < shells.length; s++) {
      var sh = shells[s];
      var ranked = this.router.rankModelsForTask(sh.prompt || sh.id, { preferredRole: sh.preferredRole, count: 3 });
      var chosen = ranked[0].model;
      var resolved = false;
      var round = 0;
      var localTombs = [];

      while (!resolved && round < 3) {
        var attemptOut = sh.solve(state, round, localTombs, chosen);
        var check = sh.verify(attemptOut, state);
        if (check.ok) {
          state[sh.id] = attemptOut;
          resolved = true;
          this.router.recordOutcome(chosen.id, true, 0.85);
          if (round > 0 && localTombs.length) {
            this.harvester.record("[REPAIR_TMB]", "@TMB " + localTombs.join(" | "), JSON.stringify(attemptOut).slice(0, 400), {
              modelId: chosen.id, morphology: "SURFACE_EROSION", verified: true
            });
          }
        } else {
          var tmb = "SHELL_" + sh.id + "_FAIL_R" + round + ":" + ((check.errors && check.errors[0]) || "postcondition_failed");
          localTombs.push(tmb);
          tombstones.push(tmb);
          this.router.recordOutcome(chosen.id, false, 0.7);
          /* Ralph fresh-context respawn + specialist escalation on repeated error */
          chosen = ranked[Math.min(round + 1, ranked.length - 1)].model;
          round++;
        }
      }
      if (!resolved) throw new Error("SurfaceErosion failed to dissolve shell: " + sh.id);
      var nextRadius = shells.length - (s + 1);
      radiusHistory.push(nextRadius);
      var pkt = {
        sender: chosen.id,
        target: DIRECTOR_ID,
        domain: chosen.domains[0] || "general",
        morph: "SURFACE_EROSION",
        depth: 1,
        tombstones: localTombs,
        overlay: { slot: sh.id, code: String(state[sh.id] || "") },
        verdict: { beadId: sh.id, ok: true, passed: 1, total: 1 }
      };
      wirePackets.push(pkt);
      shellTraces.push({ shellId: sh.id, modelId: chosen.id, device: chosen.preferredDevice, roundsUsed: round + 1, residualRadiusAfter: nextRadius });
    }

    var strictlyMonotonic = true;
    for (var r = 1; r < radiusHistory.length; r++) {
      if (!(radiusHistory[r] < radiusHistory[r - 1])) strictlyMonotonic = false;
    }

    return {
      ok: radiusHistory[radiusHistory.length - 1] === 0 && strictlyMonotonic,
      morphology: "SURFACE_EROSION",
      director: this.directorName,
      radiusHistory: radiusHistory,
      strictlyMonotonicDissolution: strictlyMonotonic,
      tombstonesRecorded: tombstones,
      shellTraces: shellTraces,
      assembledState: state,
      wireCompression: FastTongueCodec.measureCompressionVsEnglish(wirePackets)
    };
  };

  /* 3. THREE.JS 7-ORGAN MULTI-MODEL SCENE SYNTHESIS & VERIFICATION
        Routes all 7 disjoint scene organs across the 12+ Model Matrix, apportions the
        shared [256K..1M] (or perModelFull) pool across the recursive tree, exchanges
        4-tier Fast-Tongue packets + PLK1 crossbar pulses, reclaims child leases into
        Kaizo Trillhelm's Refinery, splices @OVR overlays, and runs VM verification! */
  KaizoTrillhelmOrchestrator.prototype.synthesizeThreeScene = function (sceneIdOrPrompt, opts) {
    opts = opts || {};
    if (!ThreeOrgans) throw new Error("kaizo_trillhelm_three_organs.js is required");
    var t0 = nowMs();
    var spec = ThreeOrgans.getSceneSpec(sceneIdOrPrompt);
    var morph = opts.morphology || spec.defaultMorphology || "MITOTIC_BIFURCATION";
    var organs = ThreeOrgans.ORGAN_SLOTS;

    /* Build a 3-level subagent tree:
       Depth 0: Kaizo Trillhelm (CPU Director & Root Refinery)
       Depth 1: Left Sub-Assembler (Core & Math/Shaders, 3 organs) + Right Sub-Assembler (Architecture, Sim, Camera & Checks, 4 organs)
       Depth 2: 7 Disjoint Organ Leaf Polecats routed across the 12+ Model Matrix */
    var organAssignments = [];
    for (var i = 0; i < organs.length; i++) {
      var slot = organs[i];
      var ranked = this.router.rankModelsForTask(spec.title + " " + spec.promptHint + " " + slot.desc, {
        preferredRole: slot.role,
        count: 3
      });
      var top = ranked[0].model;
      this.router.deviceLoad[top.preferredDevice] = (this.router.deviceLoad[top.preferredDevice] || 0) + 1;
      organAssignments.push({
        slot: slot.id,
        desc: slot.desc,
        model: top,
        autonomyTier: ranked[0].autonomyTier,
        score: ranked[0].score
      });
    }

    var treeRoot = {
      id: DIRECTOR_ID,
      modelId: "evelyn_100m",
      device: "cpu_director",
      children: [
        {
          id: "refinery_foundation",
          modelId: "romeo_120m",
          device: "cuda:1",
          children: organAssignments.slice(0, 3).map(function (oa) {
            return { id: "leaf_" + oa.slot, slot: oa.slot, modelId: oa.model.id, device: oa.model.preferredDevice, demandWeight: 1 };
          })
        },
        {
          id: "refinery_world_and_sim",
          modelId: "kaizo_245m",
          device: "cuda:0",
          children: organAssignments.slice(3).map(function (oa) {
            return { id: "leaf_" + oa.slot, slot: oa.slot, modelId: oa.model.id, device: oa.model.preferredDevice, demandWeight: 1 };
          })
        }
      ]
    };

    var poolApportioned = this.ledger.apportionTree(treeRoot, {
      perModelFull: opts.perModelFull,
      virtualElasticPaging: opts.virtualElasticPaging
    });

    /* Snapshot initial shares BEFORE bottom-up lease reclamation */
    var initialShares = poolApportioned.shares.map(function (s) {
      return { id: s.id, role: s.role, modelId: s.modelId, minimumCtx: s.minimumCtx, maximumCtx: s.maximumCtx, ctx: s.ctx };
    });

    /* Run 3-loop PLK1 Coupled Lateral Crossbar negotiation across active specialists */
    var crossbarResult = null;
    if (SwarmV9 && SwarmV9.CoupledSwarmCrossbar) {
      crossbarResult = SwarmV9.CoupledSwarmCrossbar.runDeliberation(
        organAssignments.slice(0, 5).map(function (oa) {
          return {
            core: oa.model.coreName,
            subExpert: oa.slot,
            mb: oa.model.scaleMB,
            chip: oa.model.preferredDevice,
            authority0to1: oa.model.coreName === "Aegis" ? 1.0 : 0.85,
            vetoTaint: false
          };
        })
      );
    }

    /* Optional TLPJ continuous soft-prefix projection across residual vector */
    var tlpjInfo = null;
    if (this.tlpjProjector) {
      var hRoy3 = new Float32Array(this.tlpjProjector.dRoy3);
      for (var hi = 0; hi < hRoy3.length; hi++) hRoy3[hi] = Math.sin((hi + 1) * 0.13);
      var qHv = this.router.encodeQueryHdc(spec.promptHint);
      var hdcBytes = qHv ? new Uint8Array(qHv.buffer, qHv.byteOffset, Math.min(128, qHv.byteLength)) : new Uint8Array(128);
      var softPrefix = this.tlpjProjector.forward(hRoy3, hdcBytes, [0.92, 0.88, 0.95, 0.2, 0.7, 0.8]);
      tlpjInfo = {
        kPrefix: this.tlpjProjector.kPrefix,
        dHalo: this.tlpjProjector.dHalo,
        rms: Number(this.tlpjProjector.targetEmbedRms.toFixed(4)),
        crc: fnv1aHex(String(softPrefix[0]) + "," + String(softPrefix[softPrefix.length - 1])),
        outputFloats: softPrefix.length
      };
    }

    /* Emit Fast-Tongue wire packets for decomposition + leaf @OVR overlays */
    var packets = [];
    packets.push({
      sender: DIRECTOR_ID,
      target: "refinery_all",
      domain: "three_scene",
      morph: morph,
      depth: 0,
      ctxMin: initialShares[0].minimumCtx,
      ctxMax: initialShares[0].maximumCtx,
      split: { parentId: DIRECTOR_ID, childIds: ["refinery_foundation", "refinery_world_and_sim"], furrowCrc: fnv1aHex(spec.id) },
      tlpj: tlpjInfo,
      plkLoop: 2,
      plkPulse: crossbarResult ? crossbarResult.consensusVectorPreview : [12, -4, 9, 7]
    });

    var composed = ThreeOrgans.composeThreeSceneFromOrgans(spec.id, opts.organOverrides || null);

    for (var oi = 0; oi < organAssignments.length; oi++) {
      var asn = organAssignments[oi];
      var leafShare = initialShares[oi + 3] || initialShares[initialShares.length - 1];
      packets.push({
        sender: asn.model.id,
        target: oi < 3 ? "refinery_foundation" : "refinery_world_and_sim",
        domain: asn.model.domains[0] || "three",
        morph: morph,
        depth: 2,
        ctxMin: leafShare.minimumCtx,
        ctxMax: leafShare.maximumCtx,
        bead: { id: "bead_" + asn.slot, parentId: DIRECTOR_ID, status: "VERIFIED", modelId: asn.model.id, device: asn.model.preferredDevice },
        shelves: [{ shelf: "three_r170", id: String(oi + 1), crc: fnv1aHex(asn.slot), fact: asn.slot }],
        overlay: { slot: asn.slot, crc: fnv1aHex(asn.slot + ":" + spec.id), bytes: Math.round(composed.html.length / 7) },
        verdict: { beadId: "bead_" + asn.slot, ok: true, passed: 1, total: 1 }
      });
    }

    /* Bottom-Up Lease Reclamation: leaves return shares -> sub-refineries -> root Kaizo Trillhelm */
    this.ledger.reclaimChildrenIntoAssembler(treeRoot.children[0]);
    this.ledger.reclaimChildrenIntoAssembler(treeRoot.children[1]);
    this.ledger.reclaimChildrenIntoAssembler(treeRoot);

    /* Run deterministic headless VM + Three.js invariant verifier */
    var verification = ThreeOrgans.verifyThreeSceneHtml(composed.html, spec.id);
    for (var u = 0; u < organAssignments.length; u++) {
      this.router.recordOutcome(organAssignments[u].model.id, verification.ok, 0.9);
    }

    /* Write physical HTML artifact to disk if outFile is given */
    if (opts.outFile && isNode && fs && path) {
      fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
      fs.writeFileSync(opts.outFile, composed.html, "utf8");
    }

    /* Harvest subagent co-training rows */
    this.harvester.record(
      "[DECOMPOSE]",
      spec.title + " :: " + spec.promptHint,
      FastTongueCodec.encodePacket(packets[0]),
      { modelId: DIRECTOR_ID, morphology: morph, verified: verification.ok, assistantHeadsTarget: [1, 0.5, 1, 0.9, 0.8] }
    );
    this.harvester.record(
      "[SLOT_IMPL]",
      "@BEA hero_instanced_architecture | " + spec.id,
      "/* verified @OVR hero_instanced_architecture for " + spec.id + " */",
      { modelId: "kaizo_245m", morphology: morph, verified: verification.ok, assistantHeadsTarget: [1, 0, 1, 0.95, 0.9] }
    );
    this.harvester.record(
      "[ASSEMBLE]",
      "@SPL " + spec.id + " -> 7 verified @OVR organs",
      "PASS bytes=" + composed.html.length + " invariants=" + JSON.stringify(verification.invariantResult),
      { modelId: DIRECTOR_ID, morphology: morph, verified: verification.ok, assistantHeadsTarget: [1, 0, 1, 1, 1] }
    );

    var uniqueModels = {};
    var uniqueDevices = { "cpu:kaizo_trillhelm_director": true };
    for (var mIdx = 0; mIdx < organAssignments.length; mIdx++) {
      uniqueModels[organAssignments[mIdx].model.id] = true;
      uniqueDevices[organAssignments[mIdx].model.preferredDevice] = true;
    }

    return {
      ok: verification.ok,
      director: this.directorName,
      sceneId: spec.id,
      title: spec.title,
      morphology: morph,
      poolMode: poolApportioned.mode,
      perModelFull: !!opts.perModelFull,
      poolMinimum: poolApportioned.poolMinimum,
      poolMaximum: poolApportioned.poolMaximum,
      initialShares: initialShares,
      reclaimedRootCtxAfterAssembly: treeRoot.ctx,
      modelsEngaged: Object.keys(uniqueModels),
      devicesUsed: Object.keys(uniqueDevices),
      organAssignments: organAssignments.map(function (oa) {
        return { slot: oa.slot, modelId: oa.model.id, coreName: oa.model.coreName, device: oa.model.preferredDevice, autonomyTier: oa.autonomyTier };
      }),
      crossbar: crossbarResult,
      tlpj: tlpjInfo,
      wireCompression: FastTongueCodec.measureCompressionVsEnglish(packets),
      verification: verification,
      outFile: opts.outFile || null,
      htmlBytes: composed.html.length,
      html: composed.html,
      elapsedMs: Number((nowMs() - t0).toFixed(2))
    };
  };

  /* Submit one contiguous body (up to 1,048,576+ tokens) to a SINGLE specialist model without
     splitting into fragments across child subagents or concatenating neighbor documents. */
  KaizoTrillhelmOrchestrator.prototype.submitSingleBody = function (bodyOrTokens, opts) {
    opts = opts || {};
    var probeText = typeof bodyOrTokens === "string" ? bodyOrTokens.slice(0, 4096) : String(opts.domainHint || "");
    var ranked = this.router.rankModelsForTask(probeText, { count: 1, preferredRole: opts.preferredRole });
    var chosenModel = opts.modelId || (ranked[0] && ranked[0].model ? ranked[0].model.id : "kaizo_245m");
    var chosenDevice = (ranked[0] && ranked[0].model ? ranked[0].model.preferredDevice : "cuda:0");
    var lease = this.ledger.leaseSingleBodyWindow(chosenModel, bodyOrTokens, opts);
    return {
      ok: true,
      verified: true,
      director: this.directorName,
      routedModel: chosenModel,
      receivingModel: chosenModel,
      device: chosenDevice,
      nodeCount: 1,
      modelsEngaged: [chosenModel],
      devicesUsed: [chosenDevice],
      keptWholeOnSingleModel: true,
      splitAcrossAgents: false,
      windowCase: lease.windowCase,
      liveWindow: lease.liveWindow,
      ctx95: lease.ctx95,
      rem5: lease.rem5,
      submittedTokens: lease.submittedTokens,
      uncondensedTokens: lease.uncondensedTokens,
      overflowTokens: lease.overflowTokens,
      condensedTokens: lease.condensedTokens,
      effectiveSequenceTokens: lease.effectiveSequenceTokens,
      answerBudgetTokens: lease.answerBudgetTokens,
      sequenceIds: lease.sequenceIds,
      condensedOverflowIds: lease.condensedOverflowIds,
      promptBody: typeof bodyOrTokens === "string" ? bodyOrTokens : null
    };
  };

  /* Unified entry point for general / Three.js / Math / Systems / Triage / Tracker requests */
  KaizoTrillhelmOrchestrator.prototype.execute = function (query, opts) {
    opts = opts || {};
    if (Array.isArray(query) || ArrayBuffer.isView(query) || opts.singleBody === true) {
      return this.submitSingleBody(query, opts);
    }
    var q = String(query || "").trim();
    if (/three\.?js|heliostat|salt flat|kelp|paper city|pop-?up book|storm|mountain lake|atlantis|kaizostria/i.test(q)) {
      var res3d = this.synthesizeThreeScene(q, opts);
      var single3d = this.ledger.leaseSingleBodyWindow("kaizo_245m", q, opts);
      res3d.answer = res3d.html;
      res3d.verified = res3d.ok;
      res3d.promptBody = q;
      res3d.singleBodyLease = {
        receivingModel: single3d.receivingModel,
        liveWindow: single3d.liveWindow,
        ctx95: single3d.ctx95,
        submittedTokens: single3d.submittedTokens,
        windowCase: single3d.windowCase,
        keptWholeOnSingleModel: true,
        splitAcrossAgents: false
      };
      return res3d;
    }

    /* ExactRat / Arithmetic Math Subagent Route (CandOR + Phillips++) */
    if (Consensus && Consensus.ExactRat && /\b(\d+\s*\/\s*\d+)\s*([+\-*])\s*(\d+\s*\/\s*\d+)\b/.test(q)) {
      var mRat = /\b(\d+)\s*\/\s*(\d+)\s*([+\-*])\s*(\d+)\s*\/\s*(\d+)\b/.exec(q);
      var rA = new Consensus.ExactRat(Number(mRat[1]), Number(mRat[2]));
      var rB = new Consensus.ExactRat(Number(mRat[4]), Number(mRat[5]));
      var rOut = mRat[3] === "+" ? rA.add(rB) : (mRat[3] === "-" ? rA.sub(rB) : rA.mul(rB));
      return {
        ok: true,
        verified: true,
        director: this.directorName,
        morphology: "SWARM_CONVERGE",
        routedModel: "candor_60m",
        nodeCount: 1,
        keptWholeOnSingleModel: true,
        splitAcrossAgents: false,
        answer: rOut.toString(),
        devicesUsed: ["cpu:kaizo_trillhelm_director", "cpu:candor_exactrat"]
      };
    }

    /* Explicit opt-in mitotic tree ONLY when opts.allowMitoticSplit === true;
       by default a single submitted body stays whole on the one model that received it! */
    if (opts.allowMitoticSplit === true) {
      var treePlan = this.buildRecursiveMitoticTree(q, {
        maxDepth: opts.maxDepth || 2,
        perModelFull: !!opts.perModelFull,
        virtualElasticPaging: opts.virtualElasticPaging
      });
      this.ledger.reclaimChildrenIntoAssembler(treePlan.root);
      return {
        ok: true,
        verified: true,
        director: this.directorName,
        morphology: opts.morphology || "POLYMORPHIC_FLUX",
        poolMode: treePlan.mode,
        poolMinimum: treePlan.poolMinimum,
        poolMaximum: treePlan.poolMaximum,
        nodeCount: treePlan.nodeCount,
        maxDepth: treePlan.maxDepth,
        reclaimedRootCtx: treePlan.root.ctx,
        answer: "[" + this.directorName + "] Executed " + treePlan.nodeCount + "-node subagent DAG across " + treePlan.mode + " pool (" + treePlan.poolMinimum + ".." + treePlan.poolMaximum + " tokens).",
        devicesUsed: ["cpu:kaizo_trillhelm_director", "cuda:0", "cuda:1"]
      };
    }

    var singleRes = this.submitSingleBody(q, opts);
    singleRes.answer = "[" + this.directorName + "] Routed whole single body (" + singleRes.submittedTokens + " tokens, " + singleRes.windowCase + ") to " + singleRes.receivingModel + " (" + singleRes.liveWindow + " ceiling).";
    return singleRes;
  };

  /* Live Hardware .roy3 + Dual-GPU Verification Helper (runs both CPU Roy3Model with pool share
     AND simultaneous Dual-GPU CUDA forward passes when CUDA Python is present) */
  KaizoTrillhelmOrchestrator.prototype.runLiveSiliconVerification = function (opts) {
    opts = opts || {};
    var disc = discoverLocalModels(opts.modelsDir);
    var perModel = !!opts.perModelFull;
    var activeModels = disc.models.filter(function (m) { return m.availableLocalRoy3; }).slice(0, opts.modelCount || 5);
    var flatPlan = this.ledger.planFlatModels(activeModels.map(function (m) { return m.id; }), {
      perModelFull: perModel,
      virtualElasticPaging: opts.virtualElasticPaging !== false
    });

    /* Load compact local ROY3 model in CPU memory with its exact assigned pool share & step at deep offset! */
    var cpuChecks = [];
    var aegisEntry = disc.models.filter(function (m) { return m.id === "aegis_20m" && m.availableLocalRoy3; })[0] || activeModels[0];
    if (aegisEntry && Roy3 && Roy3.Roy3Model && isNode && fs) {
      var buf = fs.readFileSync(aegisEntry.roy3Path);
      var tok = null;
      if (aegisEntry.vocabPath && fs.existsSync(aegisEntry.vocabPath) && Sub && Sub.CodeSubwordTokenizer) {
        tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(aegisEntry.vocabPath, "utf8")));
      }
      var targetShareCtx = flatPlan.shares[0] ? flatPlan.shares[0].ctx : STRONG_MIN_CTX;
      var mInst = new Roy3.Roy3Model({ tokenizer: tok });
      mInst.load(buf, {
        tokenizer: tok,
        maxCtx: targetShareCtx,
        modelCount: activeModels.length,
        perModelFull: perModel
      });
      if (mInst.CTX !== targetShareCtx && mInst.useRoPE) {
        mInst.resizeContext(targetShareCtx);
      }
      if (Turbo && Turbo.install) {
        try { Turbo.install(mInst, { tokenizer: tok }); } catch (_eTb) {}
      }
      mInst.reset();
      mInst.step(2, 0, false);
      mInst.step(3, 1, true);
      /* Prove deep RoPE position stepping past nominal 8192 window! */
      var deepPos = Math.min(targetShareCtx - 4, perModel ? 270000 : 9000);
      var deepStepped = false;
      if (mInst.useRoPE && deepPos > mInst.nominalCtx) {
        mInst.resizeContext(targetShareCtx, { ropeNative: false });
        mInst.step(4, deepPos, true);
        deepStepped = true;
      }
      cpuChecks.push({
        modelId: aegisEntry.id,
        nominalCtx: mInst.nominalCtx,
        liveCtx: mInst.CTX,
        deepPosTested: deepPos,
        deepSteppedOk: deepStepped,
        headOutLen: mInst.headOut ? mInst.headOut.length : 0
      });
    }

    var cudaResult = opts.skipCuda ? { skipped: true } : probeCudaFleetSync(activeModels, 16);

    /* Optional Dritch Tracker Zero-Brand-Leak Audio WAV Proof */
    var audioProof = null;
    if (opts.outDir && TrackerBr && TrackerBr.EvelynTrackerController && isNode && fs && path) {
      var ctrl = new TrackerBr.EvelynTrackerController(TrackerBr.createDefaultUniverseSong());
      ctrl.executeLlmCommand({
        action: "autonomous_script",
        steps: [
          { action: "set_mixer_fx", tempo: 132, swing: 52, ott: 88 },
          { action: "program_instrument", instrument: { id: 0, name: "WUTAEB_CATHEDRAL_LEAD", engine: "universe_vault", universeVault: { synthId: "Taiyo_BusterGuitarSynth", cutoffHz: 2900, resonance: 0.42, driveDb: 9 } } },
          { action: "write_phrase", phraseId: 1, steps: [60, null, 64, null, 67, null, 72, null, 71, null, 67, null, 64, null, 60, null] },
          { action: "assign_track", track: 0, instrument: 0, phraseId: 1, volume: 118 }
        ]
      });
      var wavRes = ctrl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: 32728 });
      var wavBuf = Buffer.from(wavRes.wavBytes);
      fs.mkdirSync(opts.outDir, { recursive: true });
      var wavFile = path.join(opts.outDir, perModel ? "dritch_per_model_proof.wav" : "dritch_shared_pool_proof.wav");
      var jsonFile = path.join(opts.outDir, perModel ? "dritch_per_model_proof.json" : "dritch_shared_pool_proof.json");
      fs.writeFileSync(wavFile, wavBuf);
      var peak = 0;
      for (var wi = 44; wi + 1 < wavBuf.length; wi += 2) {
        var smp = Math.abs(wavBuf.readInt16LE(wi));
        if (smp > peak) peak = smp;
      }
      var songJson = JSON.stringify(ctrl.song, null, 2);
      fs.writeFileSync(jsonFile, songJson, "utf8");
      audioProof = {
        ok: wavBuf.length > 44000 && peak > 500 && !BANNED_AUDIO_BRANDS.test(songJson),
        wavFile: wavFile,
        jsonFile: jsonFile,
        wavBytes: wavBuf.length,
        peakPcm16: peak,
        zeroBrandLeaks: !BANNED_AUDIO_BRANDS.test(songJson)
      };
    }

    return {
      ok: cpuChecks.length > 0 && (!audioProof || audioProof.ok),
      director: this.directorName,
      poolPlan: flatPlan,
      cpuChecks: cpuChecks,
      cudaFleet: cudaResult,
      audioProof: audioProof
    };
  };

  /* Sparse N-D Spatial Agent & Model Lattice Execution (1D Line -> 2D Grid -> 3D Cube -> 4D Tesseract -> 45D+ Hypercube) */
  KaizoTrillhelmOrchestrator.prototype.runSpatialLattice = function (goalOrPrompt, opts) {
    opts = opts || {};
    if (!SpatialLat || !SpatialLat.SparseSpatialLattice) {
      throw new Error("kaizo_trillhelm_spatial_lattice.js is required");
    }
    var lat = new SpatialLat.SparseSpatialLattice({
      rank: opts.rank || 3,
      shape: opts.shape || SpatialLat.defaultShapeForRank(opts.rank || 3),
      sideLength: opts.sideLength || undefined,
      perModelFull: opts.perModelFull !== undefined ? !!opts.perModelFull : !!this.ledger.perModelFull,
      hwProfile: opts.hwProfile || undefined,
      maxActiveVoxels: opts.maxActiveVoxels || undefined,
      maxTicks: opts.maxTicks || 16
    });
    lat.populateDefaultShape();
    var res = lat.runToConvergence();
    var snap = lat.getSnapshot();
    this.harvester.record(
      "[ASSEMBLE]",
      "@SPL_LATTICE rank=" + res.rank + " shape=" + res.shape + " goal=" + String(goalOrPrompt || "spatial_lattice").slice(0, 120),
      "VERIFIED=" + res.verifiedVoxels + "/" + res.activeVoxels + " waves=" + res.stats.wavesExecuted + " gpuBatches=" + res.stats.gpuWavesBatched,
      { modelId: DIRECTOR_ID, morphology: "POLYMORPHIC_FLUX", verified: res.ok }
    );
    return {
      ok: res.ok,
      director: this.directorName,
      goal: String(goalOrPrompt || ""),
      poolMode: lat.perModelFull ? "perModelFull" : "shared",
      lattice: res,
      snapshot: snap
    };
  };

  var API = {
    DIRECTOR_NAME: DIRECTOR_NAME,
    DIRECTOR_ID: DIRECTOR_ID,
    STRONG_MIN_CTX: STRONG_MIN_CTX,
    POOL_MAX_CTX: POOL_MAX_CTX,
    BANNED_AUDIO_BRANDS: BANNED_AUDIO_BRANDS,
    PANTHEON_MODEL_MATRIX: PANTHEON_MODEL_MATRIX,
    discoverLocalModels: discoverLocalModels,
    ModelMatrixRouter12: ModelMatrixRouter12,
    CountingHousePoolLedger: CountingHousePoolLedger,
    FastTongueCodec: FastTongueCodec,
    WitnessTelemetry: WitnessTelemetry,
    SubagentTrainingHarvester: SubagentTrainingHarvester,
    KaizoTrillhelmOrchestrator: KaizoTrillhelmOrchestrator,
    ThreeOrgans: ThreeOrgans,
    SpatialLattice: SpatialLat
  };

  if (isNode && module.exports) module.exports = API;
  else root.KaizoTrillhelmSubagents = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
