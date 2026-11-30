/* evelyn_llm.js - Unified front for local LLMs (CLI & browser).
   Fixes:
     1. Actually wires EvelynRegistry.getBackend(backend) -> formatEffort & backend effort schedules.
     2. Respects explicit opts.effort in both llm.ask() and llm.write().
     3. Supports EffortModel training from past runs (llm.trainEffort(rows)) and optional streaming
        thinking-budget protection in Node (opts.useDriver / opts.maxReasoningChars). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var A = isNode ? require("./evelyn_inkling_agent.js") : root.EvelynInkling;
  var CL = isNode ? require("./evelyn_inkling_codeloop.js") : root.EvelynCodeLoop;
  var Skills = isNode ? require("./evelyn_skills.js") : root.EvelynSkills;
  var Caldera = isNode ? require("./skill_caldera_graphics.js") : root.CalderaGraphicsSkill;
  var VC = isNode ? require("./evelyn_visual_craft.js") : root.EvelynVisualCraft;
  var Paper = null;
  try { Paper = isNode ? require("./evelyn_papercraft.js") : root.EvelynPapercraft; } catch (eP) { Paper = null; }
  var WebCraft = null;
  try { WebCraft = isNode ? require("./evelyn_web_craft.js") : root.EvelynWebCraft; } catch (eW) { WebCraft = null; }
  var Reg = null, EM = null, Drv = null, CodeExec = null, Metal = null;
  try { Reg = isNode ? require("./evelyn_registry.js") : root.EvelynRegistry; } catch (e0) { Reg = null; }
  try { EM = isNode ? require("./evelyn_effort_model.js") : root.EvelynEffortModel; } catch (e1) { EM = null; }
  try { Drv = isNode ? require("./evelyn_gguf_driver.js") : root.EvelynGgufDriver; } catch (e2) { Drv = null; }
  try { CodeExec = isNode ? require("./evelyn_code_exec.js") : root.EvelynCodeExec; } catch (e3) { CodeExec = null; }
  try { Metal = isNode ? require("./evelyn_metal_bridge.js") : root.EvelynMetalBridge; } catch (e4) { Metal = null; }

  var PRESETS = {
    "llama.cpp": { url: "http://127.0.0.1:8080", model: "inkling", backend: "inkling" },
    "lmstudio": { url: "http://127.0.0.1:1234", model: "thinkingmachines/inkling-2-mini", backend: "inkling" },
    "ollama": { url: "http://127.0.0.1:11434", model: "qwen3", backend: "qwen" },
    /* Atomic Engine (MIT) optional HTTP backend. Apple Silicon Metal is the qualified Inkling
       DSpark path today; CUDA profiles are Linux-measured for non-speculative loads. Do not
       claim Windows RTX 3090 speedups until measured. Strict budgets reject --cache-ram > 0,
       --ctx-checkpoints > 0, and multi-slot mixing. */
    "atomic-engine": {
      url: "http://127.0.0.1:8080",
      model: "inkling",
      backend: "inkling",
      engine: "atomic",
      flags: [
        "--engine-budget-mib", "--engine-ram-mib", "-ctk", "q4_0", "-ctv", "q4_0",
        "--cache-ram", "0", "--ctx-checkpoints", "0", "--metrics",
        "--spec-type", "draft-dspark"
      ],
      env: { LLAMA_EXPERIMENTAL_INKLING_PROMPT_LOOKUP: "1" },
      notes: "Qualified on Apple Silicon Metal for Inkling DSpark; measure Windows CUDA separately."
    },
    "atomic-cuda": {
      url: "http://127.0.0.1:8080",
      model: "inkling",
      backend: "inkling",
      engine: "atomic-cuda",
      flags: [
        "--engine-budget-mib", "--engine-vram-mib", "-ctk", "q4_0", "-ctv", "q4_0",
        "--cache-ram", "0", "--ctx-checkpoints", "0", "--metrics"
      ],
      notes: "Linux CUDA profiles published for LFM2.5-24B / Qwen3.8 without speculative decoding; Windows RTX 3090 build is unmeasured."
    },
    /* Optional local servers — off until the owner starts the process. Evelyn does not download
       weight files and does not print a speed it has not measured on this machine. */
    "magnitude": {
      url: "http://127.0.0.1:8080",
      model: "magnitude",
      backend: "inkling",
      engine: "magnitude",
      chatOnly: true,
      useDriver: true,
      contextTokens: 0, /* set after magnitude models show; 0 = no budget gate */
      reservedOutputTokens: 8192,
      softCapRatio: 0.9,
      flags: ["serve"],
      notes: "OpenAI-compatible Magnitude server (magnitude serve). Kernel tune, expert streaming and drafter live in that server. Cascade grammar and loop breaker stay in Evelyn. Unmeasured on this PC until the owner starts it."
    },
    "kintsugi": {
      url: "http://127.0.0.1:8080",
      model: "kintsugi-27b",
      backend: "inkling",
      engine: "kintsugi",
      flags: ["--task-gated", "--kv-tiered", "--long-chat-save", "--vision-off"],
      notes: "Kintsugi-27B task-gated 2.47-bit file, tiered KV, saved long chat, vision projector off the card. EXL3 is not claimed for llama.cpp. Weights not bundled. Unmeasured here."
    },
    "l0xre": {
      url: "http://127.0.0.1:8080",
      model: "l0xre",
      backend: "inkling",
      engine: "l0xre",
      flags: ["--ctx", "262144", "--sparse-cache", "--vision-unload", "--vram-headroom-gb", "12"],
      notes: "L0xRE-style runtime flags (256k, sparse cache, vision unloaded at rest, 12 GB headroom). Weights and licence not shipped. Unmeasured here."
    },
    "evelyn-metal": {
      url: "http://127.0.0.1:8089",
      model: "evelyn-roy3-metal",
      backend: "inkling",
      engine: "evelyn-metal",
      flags: ["--serve", "8089"],
      notes: "Sovereign bare-metal ROY3 Silicon Chameleon daemon (c/out/evelyn_metal.exe): CPUID+XGETBV raw x86-64/x86-32 machine-code kernels (SSE2, SSE4.1, AVX2+FMA, AVX-512BW) with L2/L3 cache pinning and 127.0.0.1 binding."
    }
  };

  var THREEJS_CRAFT_SKILL = {
    name: "threejs-visual-craft",
    description: "three.js scenes: headless-safe lighting contrast, scene-appropriate atmosphere, layout, and framing",
    triggers: ["three.js", "threejs", "buildscene"],
    effortWithNotes: 0.25, effortNoNotes: 0.50,
    invariants: [
      "Obey every object count, geometry type and API name strictly. NEVER call document.createElement or access window/document (headless safe); use THREE.DataTexture for procedural textures.",
      "Use strong key-to-ambient lighting contrast (ambient <= 0.15 * key), MeshStandardMaterial/MeshPhysicalMaterial on lit objects, and frame the hero to fill ~55-70% of the view.",
      "Match atmosphere to the scene: space = fine Points + radial DataTexture Sprite glow; outdoor = FogExp2 (no square Points); studio = clean lighting/shadows (no starfields). Spread hero props laterally with zero overlap and keep all props inside ground/table bounds.",
      "Project pictures onto existing meshes for detail; route clothing to known garment types with a reference; never invent a shirt or shorts mesh from scratch."
    ],
    records: VC ? (VC.allCraftNotes ? VC.allCraftNotes() : VC.THREE_VISUAL_CRAFT_NOTES) : []
  };

  function nodeVerifier(marker) {
    var vm = require("vm");
    return function (code) {
      var errors = [];
      try {
        var out = vm.runInNewContext(code + (marker ? "\n;typeof " + marker + " === 'function'" : "\n;true"),
          { Math: Math, Uint8Array: Uint8Array, Float32Array: Float32Array, console: { log: function () {}, warn: function () {}, error: function () {} } },
          { timeout: 3000 });
        if (marker && out !== true) errors.push("the code does not define a function named " + marker);
      } catch (e) { errors.push("the code did not run: " + String(e && e.message || e).slice(0, 160)); }
      return { ok: errors.length === 0, errors: errors };
    };
  }

  function parseVerifier(marker) {
    return function (code) {
      var errors = [];
      try { new Function(code); } catch (e) { errors.push("the code does not parse: " + String(e && e.message || e).slice(0, 160)); }
      if (marker && !new RegExp("function\\s+" + marker + "\\b|(?:var|let|const)\\s+" + marker + "\\b").test(code)) errors.push("the code does not define " + marker);
      return { ok: errors.length === 0, errors: errors };
    };
  }

  function libraryShelf(lib) {
    var recs = [], i, r;
    for (i = 0; i < lib.records.length; i++) {
      r = lib.readRecord(lib.records[i]);
      recs.push({ shelf: "library", topic: r.topic, fullText: r.fact + (r.ex ? " " + r.ex : "") });
    }
    var st = new S.OffsetShelfStore();
    st.buildFromRecords(recs);
    return st;
  }

  function parseHostPort(url) {
    var m = /^http:\/\/([^\/:]+)(?::(\d+))?/i.exec(String(url || ""));
    return m ? { host: m[1], port: m[2] ? Number(m[2]) : 80 } : { host: "127.0.0.1", port: 8080 };
  }

  function create(opts) {
    opts = opts || {};
    var preset = PRESETS[opts.preset] || {};
    var url = opts.url || preset.url || PRESETS["llama.cpp"].url;
    var backendName = opts.backend || preset.backend || "inkling";
    var backendProfile = Reg ? Reg.getBackend(backendName) : null;

    var engineName = opts.engine || preset.engine || "llama";
    var self = {
      url: url,
      model: opts.model || preset.model || "inkling",
      backend: backendName,
      backendProfile: backendProfile,
      preset: opts.preset || null,
      engine: engineName,
      lib: opts.lib,
      pm: opts.pm,
      notes: opts.notes !== false,
      skills: opts.skills !== false,
      effort: opts.effort !== undefined ? opts.effort : null,
      /* Magnitude preset forces the streaming driver so cascade/code-loop keep grammar + loop breaker. */
      useDriver: (!!(opts.useDriver || preset.useDriver) || engineName === "magnitude") && !!Drv,
      maxReasoningChars: opts.maxReasoningChars || 10000, /* ~2,500 reasoning tokens before stepping down */
      contextTokens: opts.contextTokens !== undefined ? opts.contextTokens : (preset.contextTokens || 0),
      reservedOutputTokens: opts.reservedOutputTokens !== undefined ? opts.reservedOutputTokens : (preset.reservedOutputTokens || 8192),
      softCapRatio: opts.softCapRatio !== undefined ? opts.softCapRatio : (preset.softCapRatio !== undefined ? preset.softCapRatio : 0.9),
      loras: opts.loras || null,
      effortModel: opts.effortModel || (EM ? new EM.EffortModel() : null),
      codeExecEnabled: !!opts.codeExec,
      maxToolTurns: opts.maxToolTurns !== undefined ? opts.maxToolTurns : 4,
      codeExec: (function () {
        if (!CodeExec) return null;
        if (opts.codeExec instanceof CodeExec.CodeExecRunner) return opts.codeExec;
        if (opts.codeExec && typeof opts.codeExec === "object") return new CodeExec.CodeExecRunner(opts.codeExec);
        if (opts.codeExec) return new CodeExec.CodeExecRunner();
        return null;
      })()
    };

    self.getCodeExec = function (execOpts) {
      if (!CodeExec) return null;
      if (execOpts instanceof CodeExec.CodeExecRunner) return execOpts;
      if (execOpts && typeof execOpts === "object") return new CodeExec.CodeExecRunner(execOpts);
      if (!self.codeExec) self.codeExec = new CodeExec.CodeExecRunner();
      return self.codeExec;
    };

    self.runCode = function (req, cb) {
      var runner = self.getCodeExec();
      if (!runner) { cb(new Error("evelyn_code_exec.js is not loaded")); return; }
      runner.run(req, cb);
    };

    self.runCodeSync = function (req) {
      var runner = self.getCodeExec();
      if (!runner) throw new Error("evelyn_code_exec.js is not loaded");
      return runner.runSync(req);
    };

    var skillReg = new Skills.SkillRegistry();
    skillReg.register(THREEJS_CRAFT_SKILL);
    if (Paper && Paper.PAPERCRAFT_SKILL) skillReg.register(Paper.PAPERCRAFT_SKILL);
    if (WebCraft && WebCraft.WEB_CRAFT_SKILL) skillReg.register(WebCraft.WEB_CRAFT_SKILL);
    if (Caldera) Caldera.registerCalderaGraphicsSkill(skillReg);
    (opts.skillMarkdown || []).forEach(function (md) { skillReg.registerMarkdown(md); });
    self.skillRegistry = skillReg;

    self.trainEffort = function (rows) {
      if (!self.effortModel || !rows || !rows.length) return null;
      return self.effortModel.fit(rows);
    };

    self.client = function (maxTokens) {
      var fmt = backendProfile && backendProfile.formatEffort ? backendProfile.formatEffort : A.effortFields;
      return new A.InklingClient({
        baseUrl: self.url,
        model: self.model,
        maxTokens: maxTokens || opts.maxTokens || 3000,
        temperature: 0.4,
        timeoutMs: 600000,
        formatEffort: fmt
      });
    };

    self.driver = function (store) {
      if (!Drv) return null;
      var hp = parseHostPort(self.url);
      var fmt = backendProfile && backendProfile.formatEffort ? backendProfile.formatEffort : A.effortFields;
      var common = {
        host: hp.host,
        port: hp.port,
        model: self.model,
        offsetStore: store || null,
        formatEffort: fmt,
        thinkEndTag: backendProfile ? backendProfile.thinkEndTag : "</think>",
        maxReasoningChars: self.maxReasoningChars,
        timeoutMs: 600000,
        contextTokens: self.contextTokens,
        reservedOutputTokens: self.reservedOutputTokens,
        softCapRatio: self.softCapRatio,
        loras: self.loras || null
      };
      if (self.engine === "magnitude" && Drv.createMagnitudeDriver) {
        return Drv.createMagnitudeDriver(common);
      }
      common.engine = self.engine || "llama";
      return new Drv.EvelynInklingDriver(common);
    };

    /* Chat client for cascade tier 2/3 and CodeLoop: Magnitude keeps grammar/loop breaker in Evelyn. */
    self.codeClient = function (maxTokens, store) {
      if (!self.useDriver) return self.client(maxTokens);
      var driver = self.driver(store);
      return driver.asChatClient({
        maxTokens: maxTokens || 6000,
        temperature: 0.4,
        enableThinking: self.engine === "magnitude" ? false : undefined
      });
    };

    /* Cascade-ready inkling.chat(messages, effort, cb) for TieredEvelynOrchestrator. */
    self.cascadeClient = function (store) {
      return self.codeClient(opts.maxTokens || 3000, store);
    };

    var shelf = null, shelfCount = -1;
    function currentShelf() {
      if (!self.lib) return null;
      var n = self.lib.records.length;
      if (!shelf || n !== shelfCount) { shelf = libraryShelf(self.lib); shelfCount = n; }
      return shelf;
    }

    var managedMetalSession = null;
    function resolveDefaultMetalModel() {
      if (!isNode) return { modelPath: "", vocabPath: "" };
      var fsM = require("fs");
      var pathM = require("path");
      var rootM = pathM.resolve(__dirname, "..");
      if (opts.roy3Path && fsM.existsSync(opts.roy3Path)) {
        return { modelPath: opts.roy3Path, vocabPath: opts.vocabPath || "" };
      }
      var cands = [
        { m: pathM.join(rootM, "models", "quartet_60mb", "evelyn_60m.roy3"), v: pathM.join(rootM, "models", "quartet_60mb", "quartet_60mb_vocab1024.json") },
        { m: pathM.join(rootM, "models", "trinity_20mb", "evelyn_20m.roy3"), v: pathM.join(rootM, "models", "trinity_20mb", "trinity_20mb_vocab512.json") },
        { m: pathM.join(rootM, "models", "evelyn_coding_echo_micro.roy3"), v: pathM.join(rootM, "models", "evelyn_coding_echo_vocab.json") }
      ];
      for (var ci = 0; ci < cands.length; ci++) {
        if (fsM.existsSync(cands[ci].m)) {
          return { modelPath: cands[ci].m, vocabPath: fsM.existsSync(cands[ci].v) ? cands[ci].v : "" };
        }
      }
      return { modelPath: "", vocabPath: "" };
    }

    function ensureMetalReady(cb) {
      if (self.engine !== "evelyn-metal" || opts.url || opts.autoStartMetal === false || !isNode || !Metal || !Metal.EvelynMetalSession) {
        cb(null);
        return;
      }
      if (managedMetalSession && managedMetalSession.ready && managedMetalSession.ep) {
        self.url = managedMetalSession.ep.base;
        cb(null);
        return;
      }
      self.client().models(function (errProbe) {
        if (!errProbe) { cb(null); return; }
        var defM = resolveDefaultMetalModel();
        if (!defM.modelPath) { cb(null); return; }
        managedMetalSession = new Metal.EvelynMetalSession({
          modelPath: defM.modelPath,
          vocabPath: defM.vocabPath,
          loraPath: opts.tloraPath || "",
          port: 0
        });
        managedMetalSession.start(function (errS, ep) {
          if (!errS && ep) self.url = ep.base;
          cb(null);
        });
      });
    }

    self.close = function () {
      if (managedMetalSession) {
        managedMetalSession.close();
        managedMetalSession = null;
      }
    };

    self.test = function (cb) {
      ensureMetalReady(function () {
        self.client().models(function (err, ids) {
          if (err) return cb(err);
          cb(null, { url: self.url, models: ids, hasModel: ids.indexOf(self.model) >= 0 });
        });
      });
    };

    self.ask = function (question, askOpts, cb) {
      if (typeof askOpts === "function") { cb = askOpts; askOpts = {}; }
      askOpts = askOpts || {};
      ensureMetalReady(function () {
        var st = self.notes ? currentShelf() : new S.OffsetShelfStore();
        if (!self.notes) st.buildFromRecords([]);
        var execOpt = askOpts.codeExec !== undefined ? askOpts.codeExec : (self.codeExecEnabled ? self.getCodeExec() : null);
        if (execOpt === true) execOpt = self.getCodeExec();
        var agent = new A.EvelynInklingAgent(st, self.pm, self.client(), {
          effort: askOpts.effort !== undefined ? askOpts.effort : self.effort,
          codeExec: execOpt,
          maxToolTurns: askOpts.maxToolTurns !== undefined ? askOpts.maxToolTurns : self.maxToolTurns,
          disableFastPath: !!askOpts.disableFastPath
        });
        agent.ask(question, cb);
      });
    };

    self.write = function (task, writeOpts, cb) {
      if (typeof writeOpts === "function") { cb = writeOpts; writeOpts = {}; }
      writeOpts = writeOpts || {};
      var marker = writeOpts.marker !== undefined ? writeOpts.marker : (opts.marker || null);
      var m = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/.exec(task);
      if (!marker && m) marker = m[1];
      var execCfg = writeOpts.codeExec !== undefined ? writeOpts.codeExec : opts.codeExecVerify;
      var verify = writeOpts.verify || opts.verify ||
        (execCfg && CodeExec && CodeExec.makeExecVerifier ? CodeExec.makeExecVerifier(execCfg === true ? { runner: self.getCodeExec() } : execCfg) : (isNode ? nodeVerifier(marker) : parseVerifier(marker)));
      var system = "You are a careful engineer. Reply with the complete code in one fenced block.";
      var store = null, active = [];
      var schedWith = backendProfile && backendProfile.effortScheduleWithNotes
        ? backendProfile.effortScheduleWithNotes.slice(0) : [0.20, 0.10, 0.05];
      var schedWithout = backendProfile && backendProfile.effortScheduleNoNotes
        ? backendProfile.effortScheduleNoNotes.slice(0) : [0.55, 0.25, 0.10];

      var pktSuggested = null;
      if (self.skills) {
        var pkt = skillReg.prepare(task, { topK: 4, maxSkills: 2 });
        active = pkt.activeSkills;
        if (active.length) {
          store = pkt.store;
          system += "\n\n" + pkt.systemAddition;
          if (typeof pkt.suggestedEffort === "number") {
            pktSuggested = pkt.suggestedEffort;
            schedWith = [pkt.suggestedEffort, Math.max(0.05, pkt.suggestedEffort * 0.5), 0.05];
          }
        }
      }

      /* Respect explicit --effort / UI effort selection */
      if (self.effort !== null && self.effort !== undefined) {
        if (typeof self.effort === "number") {
          schedWith = [self.effort, Math.max(0.05, self.effort * 0.5), 0.05];
          schedWithout = [self.effort, Math.max(0.05, self.effort * 0.5), 0.05];
        } else {
          schedWith = [self.effort, "low", "low"];
          schedWithout = [self.effort, "low", "low"];
        }
      }

      var loopOpts = {
        store: store,
        client: self.codeClient(opts.codeTokens || 6000, store),
        verify: verify,
        polishVerify: opts.polishVerify || null,
        marker: marker,
        maxRepairs: writeOpts.maxRepairs !== undefined ? writeOpts.maxRepairs : 2,
        system: system,
        scheduleWith: schedWith,
        scheduleWithout: schedWithout,
        effortModel: self.effort === null ? self.effortModel : null,
        language: writeOpts.language || (execCfg && typeof execCfg === "object" ? (execCfg.language || execCfg.lang) : null) || null,
        codeExec: execCfg || null
      };
      /* 3D / papercraft / WebGL tasks: longer moderate-effort loop (up to 8 repairs). */
      if (opts.graphics || (CL.isGraphicsTask && CL.isGraphicsTask(task))) {
        loopOpts = CL.graphicsLoopOpts(loopOpts);
        if (self.effort !== null && self.effort !== undefined) {
          /* Keep the caller's chosen effort as the first step; still allow many repair rounds. */
          if (typeof self.effort === "number") {
            loopOpts.scheduleWith = [self.effort, Math.max(0.05, self.effort * 0.5), 0.10, 0.08, 0.05, 0.05, 0.05, 0.05, 0.05];
            loopOpts.scheduleWithout = loopOpts.scheduleWith.slice(0);
          }
        } else if (active.length && typeof pktSuggested === "number") {
          loopOpts.scheduleWith = [pktSuggested, Math.max(0.05, pktSuggested * 0.75), 0.10, 0.08, 0.05, 0.05, 0.05, 0.05, 0.05];
        }
      }
      var loop = new CL.EvelynCodeLoop(loopOpts);
      ensureMetalReady(function () {
        loopOpts.client = self.codeClient(opts.codeTokens || 6000, store);
        loop = new CL.EvelynCodeLoop(loopOpts);
        loop.run(task, function (err, r) {
          if (err) return cb(err);
          r.activeSkills = active;
          cb(null, r);
        });
      });
    };

    /* Typed-hole coder: same rails for a .chat() server and, when opts.model is a Roy3Model, the sovereign file. */
    self.fillHoles = function (skeleton, holeOpts, cb) {
      if (typeof holeOpts === "function") { cb = holeOpts; holeOpts = {}; }
      holeOpts = holeOpts || {};
      var HC = null;
      try { HC = require("./evelyn_hole_coder.js"); } catch (eHC) { HC = (typeof root !== "undefined" && root.EvelynHoleCoder) || null; }
      if (!HC || !HC.HoleCoder) { cb(new Error("hole coder missing")); return; }
      var coder = new HC.HoleCoder({
        client: holeOpts.client || self.codeClient(holeOpts.codeTokens || 2000),
        model: holeOpts.model || null,
        bestOfN: holeOpts.bestOfN || 4,
        maxRepairs: holeOpts.maxRepairs === undefined ? 2 : holeOpts.maxRepairs,
        cards: holeOpts.cards || undefined
      });
      coder.implementFile(skeleton, holeOpts, cb);
    };

    return self;
  }

  var API = {
    PRESETS: PRESETS, create: create, nodeVerifier: nodeVerifier, parseVerifier: parseVerifier,
    libraryShelf: libraryShelf, THREEJS_CRAFT_SKILL: THREEJS_CRAFT_SKILL,
    PAPERCRAFT_SKILL: Paper && Paper.PAPERCRAFT_SKILL ? Paper.PAPERCRAFT_SKILL : null,
    WEB_CRAFT_SKILL: WebCraft && WebCraft.WEB_CRAFT_SKILL ? WebCraft.WEB_CRAFT_SKILL : null
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynLLM = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
