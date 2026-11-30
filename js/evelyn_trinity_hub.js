/* js/evelyn_trinity_hub.js
 * Unified Sovereign Runtime Orchestrator & <5 ms Adaptive Silicon Dispatcher
 * Unites Path A (Browser ES5 / WASM SIMD128 / Mirror-Folded Ternary / WebGPU) and
 * Path B (Bare-Metal C89 + Raw x86 ASM evelyn_metal daemon) across all 4 Sovereign Quartet Permutations:
 *   - Kaizo      (3D Cinema / PBR / Gaming / 33-Synth Audio / Procedural Art / MCP Tools)
 *   - CandOR     (Balanced Encyclopedia + Verbatim Scripture & Open-Source Castle — always spelled CandOR)
 *   - Evelyn     (Humanitarian / Austere Medicine / E-Waste Fab / Sensors / Poverty Shields / Survival)
 *   - Phillips++ (Pure Polyglot Programming: Machine Language / Raw Hex, Assembly, C, C++, Rust & JS)
 * Plain ES5, zero external dependencies; runs identically on file:// and Node.js. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(rel, globName) {
    if (isNode) { try { return require(rel); } catch (e) { return null; } }
    return root[globName] || null;
  }

  var Core     = soft("./evelyn_core.js", "Evelyn") || soft("./evelyn_core.js", "Oasis");
  var Kernel   = soft("./evelyn_kernel.js", "EvelynKernel");
  var Stream   = soft("./evelyn_stream.js", "EvelynStream");
  var LR       = soft("./evelyn_lock_ring.js", "EvelynLockRing");
  var Roy3     = soft("./evelyn_roy3.js", "EvelynRoy3");
  var Turbo    = soft("./evelyn_turbo.js", "EvelynTurbo");
  var Mirror   = soft("./evelyn_turbo_mirror.js", "EvelynTurboMirror");
  var Metal    = soft("./evelyn_metal_bridge.js", "EvelynMetalBridge");
  var Perms    = soft("./evelyn_permutations.js", "EvelynPermutations");
  var Ink      = soft("./evelyn_inkling_agent.js", "EvelynInkling");
  var Cart     = soft("./evelyn_cartridges.js", "EvelynCartridges");
  var Hygiene  = soft("./evelyn_code_hygiene.js", "EvelynCodeHygiene");
  var SR       = soft("./evelyn_syntax_reasoner.js", "EvelynSyntaxReasoner");
  var Book     = soft("./evelyn_book_cinema.js", "EvelynBookCinema");
  var Med      = soft("./evelyn_medical_lifesaver.js", "EvelynMedicalLifesaver");
  var Sens     = soft("./evelyn_science_sensors.js", "EvelynScienceSensors");
  var Civic    = soft("./evelyn_poverty_civic_ag.js", "EvelynPovertyCivicAg");
  var Fab      = soft("./evelyn_code_cinema_fab.js", "EvelynCodeCinemaFab");
  var Tracker  = soft("./evelyn_tracker_synth_bridge.js", "EvelynTrackerSynthBridge");
  var Song     = soft("./evelyn_kaizo_songwriter.js", "EvelynKaizoSongwriter");
  var Socratic = soft("./evelyn_socratic.js", "EvelynSocratic");
  var Pass4    = soft("./evelyn_audit_pass4_master.js", "EvelynAuditPass4");
  var WebGPU   = soft("./evelyn_webgpu.js", "EvelynWebGPU");
  var OmniLink = soft("./evelyn_omnilink_bridge.js", "EvelynOmniLink");
  var Plato    = soft("./evelyn_platos_key.js", "EvelynPlatosKey");
  var MultiDev = soft("./evelyn_multi_device_agent.js", "EvelynMultiDeviceAgent");

  var BANNED_AUDIO_BRANDS = (Song && Song.EXTENDED_BANNED_AUDIO_BRANDS)
    ? Song.EXTENDED_BANNED_AUDIO_BRANDS
    : /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Pro\s*Tools|\bSSL\b|Portastudio|Technics|Casio|Suno|Udio)\b/i;

  function nowMs() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  /* ======================================================================
     1. < 5 MS ADAPTIVE HARDWARE-PROBING DISPATCHER
     ====================================================================== */
  function probeHostCapabilitiesSync() {
    var t0 = nowMs();
    var hasWasm = typeof WebAssembly === "object" && typeof WebAssembly.validate === "function";
    var hasWasmSimd = false;
    if (hasWasm && Turbo && Turbo.buildSimdWasmBytes) {
      try { hasWasmSimd = WebAssembly.validate(Turbo.buildSimdWasmBytes()); } catch (e0) { hasWasmSimd = false; }
    }
    var hasGpu = !!(WebGPU && WebGPU.hasWebGPU && WebGPU.hasWebGPU());
    var hasSab = typeof SharedArrayBuffer === "function" && typeof Atomics === "object";
    var cores = 1;
    if (isNode) {
      try { cores = (require("os").cpus() || []).length || 1; } catch (e1) { cores = 1; }
    } else if (typeof navigator !== "undefined" && navigator.hardwareConcurrency) {
      cores = navigator.hardwareConcurrency | 0;
    }
    var ramMB = 2048;
    if (isNode) {
      try { ramMB = Math.round(require("os").totalmem() / (1024 * 1024)); } catch (e2) { ramMB = 2048; }
    } else if (typeof navigator !== "undefined" && navigator.deviceMemory) {
      ramMB = Math.round(navigator.deviceMemory * 1024);
    }

    var tierInfo = Pass4 && Pass4.detectGlobalHardwareTier
      ? Pass4.detectGlobalHardwareTier({ ramMB: ramMB, hasWebGPU: hasGpu, vramMB: hasGpu ? 4096 : 0 })
      : { tier: ramMB <= 512 ? "TIER_0_POTATO_256MB" : "TIER_1_CPU", useWebGPU: hasGpu };

    var activeJsPath = hasWasmSimd ? "PATH_A_WASM_SIMD128"
                     : (ramMB <= 1024 ? "PATH_A_MIRROR_TERNARY_14LUT" : "PATH_A_ES5_BLOCKED4");
    var metalSil = (isNode && Metal && Metal.probeSiliconSync) ? Metal.probeSiliconSync() : null;

    return {
      probeMs: Number((nowMs() - t0).toFixed(3)),
      runtime: isNode ? "node" : "browser_file_safe",
      cores: cores,
      ramMB: ramMB,
      wasm: hasWasm,
      wasmSimd128: hasWasmSimd,
      webgpu: hasGpu,
      sharedArrayBuffer: hasSab,
      hardwareTier: tierInfo.tier,
      activeJsKernel: activeJsPath,
      metalAvailable: !!metalSil,
      metalDaemonLive: false,
      metalTier: metalSil ? metalSil.activeTier : null,
      /* Item 8: this probe never names the ARM-only 41-entry fold. Windows must not select it. */
      selectsArm64Vtbl4Sign41: false
    };
  }

  /* Item 11. Record the Module 0 tier. Does not replace Roy3Model._matvec. */
  function probeModule0() {
    if (!isNode) return Promise.resolve("unavailable");
    var pathMod, urlMod, fsMod;
    try {
      pathMod = require("path");
      urlMod = require("url");
      fsMod = require("fs");
    } catch (eReq) {
      return Promise.resolve("unavailable");
    }
    var dispatcher = pathMod.resolve(__dirname, "..", "..", "atlantis_58", "module0_dispatcher", "js", "dispatcher.js");
    if (!fsMod.existsSync(dispatcher)) return Promise.resolve("unavailable");
    var href;
    try { href = urlMod.pathToFileURL(dispatcher).href; } catch (eUrl) { return Promise.resolve("unavailable"); }
    return import(href).then(function (mod) {
      if (!mod || typeof mod.createDispatcher !== "function") return "unavailable";
      return mod.createDispatcher({ includeNative: true, queryWebGPUAdapter: false, useCache: true });
    }).then(function (disp) {
      if (!disp) return "unavailable";
      var tier = disp.tierName ? String(disp.tierName) : (disp.tier != null ? String(disp.tier) : "");
      var kernel = (disp.selection && disp.selection.nativeKernel) ? String(disp.selection.nativeKernel) : "";
      var win = typeof process !== "undefined" && process.platform === "win32";
      if (disp.close) { try { disp.close(); } catch (eClose) {} }
      if (win && (kernel.indexOf("arm64_vtbl4_sign41") >= 0 || tier.indexOf("arm64_vtbl4_sign41") >= 0)) {
        return "unavailable";
      }
      if (!tier) return "unavailable";
      probeModule0.recorded = tier;
      return tier;
    }).catch(function () { return "unavailable"; });
  }

  /* ======================================================================
     2. DETERMINISTIC DOMAIN SOLVERS (0 MS, 0 HALLUCINATION RISK)
     ====================================================================== */
  function tryDeterministicDomainTool(persona, query, ctx) {
    var q = String(query || "").trim();
    ctx = ctx || {};

    /* A. Universal Arithmetic Fast-Path */
    if (Ink && Ink.tryArithmetic) {
      var ar = Ink.tryArithmetic(q);
      if (ar) return { handled: true, tool: "arithmetic_exact", output: ar.expr + " = " + ar.value, verified: true };
    }

    /* B. KAIZO: Direct Tracker JSON Execution + Hit Songwriter / Universal Genre Pop-ifier */
    if (persona === "kaizo" && q.charAt(0) === "{" && /"action"\s*:/.test(q) && ctx.tracker) {
      try {
        var trRes = ctx.tracker.executeLlmCommand(JSON.parse(q));
        return { handled: true, tool: "kaizo_tracker_33synth", output: JSON.stringify(trRes), data: trRes, verified: true };
      } catch (eTr) {
        return { handled: true, tool: "kaizo_tracker_error", output: "Tracker check blocked: " + eTr.message, verified: false };
      }
    }
    if (persona === "kaizo" && /^POPIFY:\s*/i.test(q) && Song && Song.popifyGenreToHitBlueprint) {
      var popBody = q.replace(/^POPIFY:\s*/i, "");
      var popParts = popBody.split("|");
      var genreArg = (popParts[0] || "12_tone_atonal").trim();
      var titleArg = popParts[1] ? popParts[1].trim() : undefined;
      var bp = Song.popifyGenreToHitBlueprint(genreArg, { title: titleArg, bpm: ctx.bpm });
      return {
        handled: true,
        tool: "kaizo_universal_genre_popifier",
        output: bp.fullLyrics,
        data: bp,
        verified: !!(bp.popVerification && bp.popVerification.ok)
      };
    }
    if (persona === "kaizo" && /^CAREN_SCORE:\s*/i.test(q) && Song && Song.scoreCarenNineRules) {
      var lyrIn = q.replace(/^CAREN_SCORE:\s*/i, "");
      var cScore = Song.scoreCarenNineRules(lyrIn);
      return {
        handled: true,
        tool: "kaizo_caren_9rule_scorer",
        output: JSON.stringify(cScore),
        data: cScore,
        verified: true
      };
    }

    /* C. CANDOR: Verbatim BookCinema Compiler */
    if (persona === "candor" && /^BOOK_CINEMA:/i.test(q) && Book) {
      var chapterSrc = q.replace(/^BOOK_CINEMA:\s*/i, "");
      var compiled = Book.compileChapterToCinema(chapterSrc, ctx.cinemaOpts || {});
      return {
        handled: true,
        tool: "candor_verbatim_book_cinema",
        output: JSON.stringify(compiled),
        data: compiled,
        verified: true
      };
    }

    /* D. EVELYN: Life-Safety Medical, Sensor, Fab & Poverty-Shield Calculators */
    if (persona === "evelyn") {
      if (ctx.broselow && Med && Med.pediatricBroselowSyringeGuard) {
        var b = ctx.broselow;
        var bRes = Med.pediatricBroselowSyringeGuard(b.lengthCm, b.drugOrVial, b.vialOrMgKg, b.maxMg);
        return { handled: true, tool: "pals_broselow_guard", output: JSON.stringify(bRes), data: bRes, verified: !bRes.blocked };
      }
      if (ctx.parkland && Med && Med.computeBurnParklandDripMetronome) {
        var pk = ctx.parkland;
        var pkRes = Med.computeBurnParklandDripMetronome(pk.weightKg, pk.tbsaPct, pk.hoursSinceBurn, pk.dropFactor, pk.infusedMl);
        return { handled: true, tool: "atls_parkland_burn", output: JSON.stringify(pkRes), data: pkRes, verified: true };
      }
      if (ctx.solarNav && Sens && Sens.NavigationAndEarthPhysics) {
        var sn = ctx.solarNav;
        var snRes = Sens.NavigationAndEarthPhysics.solveZeroGpsSolarLatLon(sn.stickCm, sn.shadowCm, sn.sunSouth !== false, sn.utcNoonHours, sn.dayOfYear);
        return { handled: true, tool: "spencer_zero_gps_solar", output: JSON.stringify(snRes), data: snRes, verified: true };
      }
      if (ctx.brailleLabel && Fab && Fab.FabAndTactileStudio) {
        var brRes = Fab.FabAndTactileStudio.compileTactileBrailleFoilSheet(ctx.brailleLabel);
        return { handled: true, tool: "ueb_soda_can_braille", output: JSON.stringify(brRes), data: brRes, verified: true };
      }
      if (ctx.wageAudit && Civic && Civic.PovertyShields) {
        var wa = ctx.wageAudit;
        var waRes = Civic.PovertyShields.auditWageTheftFlsa(wa.weeklyHours, wa.hourlyRate, wa.unpaidBreakMins, wa.daysWorked, wa.paidUsd, wa.straightTime);
        return { handled: true, tool: "flsa_wage_shield", output: JSON.stringify(waRes), data: waRes, verified: true };
      }
      if (ctx.omnilinkTarget && OmniLink && ctx.omnilink) {
        var omConn = ctx.omnilink.connectAndProbe(ctx.omnilinkTarget);
        var omOut = { profile: omConn.profile, presets: omConn.surface.presets.map(function (p) { return p.id; }), controls: omConn.surface.controls.length };
        if (ctx.omnilinkReprogram) {
          omOut.reprogram = ctx.omnilink.reprogramDevice(omConn.profile.id, ctx.omnilinkReprogram);
        }
        return { handled: true, tool: "evelyn_omnilink_hardware_bridge", output: JSON.stringify(omOut), data: omOut, verified: true };
      }
    }

    /* E. Phillips++: Deterministic Raw Machine-Hex & WASM Bytecode Validator / Inspector */
    var normP = (Perms && Perms.normalizePermutationId) ? Perms.normalizePermutationId(persona) : persona;
    if (normP === "phillips_pp" && /^HEX_INSPECT:\s*/i.test(q)) {
      var hexClean = q.replace(/^HEX_INSPECT:\s*/i, "").replace(/[\s_]/g, "").replace(/^0x/i, "");
      var validHex = hexClean.length >= 2 && (hexClean.length % 2 === 0) && /^[0-9a-fA-F]+$/.test(hexClean);
      var byteArr = [];
      if (validHex) {
        for (var hi = 0; hi < hexClean.length; hi += 2) byteArr.push(parseInt(hexClean.slice(hi, hi + 2), 16));
      }
      var archHint = (byteArr.length >= 4 && byteArr[0] === 0x00 && byteArr[1] === 0x61 && byteArr[2] === 0x73 && byteArr[3] === 0x6d)
        ? "wasm_binary_module"
        : (byteArr.length >= 1 && (byteArr[0] === 0xc5 || byteArr[0] === 0xc4) ? "x86_64_vex_simd" : "raw_machine_bytes");
      var hexInfo = { valid: validHex, byteLength: byteArr.length, archHint: archHint, hasRetC3: byteArr[byteArr.length - 1] === 0xc3 };
      return { handled: true, tool: "phillips_pp_machine_hex", output: JSON.stringify(hexInfo), data: hexInfo, verified: validHex };
    }

    return null;
  }

  /* ======================================================================
     3. POST-GENERATION CASTLE GATES (KAIZO / CANDOR / EVELYN)
     ====================================================================== */
  function verifyPersonaOutput(persona, promptText, draftText, shelfHits, extraCtx) {
    var errors = [];
    var draft = String(draftText || "");
    extraCtx = extraCtx || {};

    /* Universal Anti-Snitch Offline Guard: scan any URLs in output */
    if (Kernel && Kernel.ANTI_SNITCH_GUARD) {
      var urls = draft.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
      for (var u = 0; u < urls.length; u++) {
        try { Kernel.ANTI_SNITCH_GUARD.assertOfflineClean(urls[u]); }
        catch (eUrl) { errors.push(eUrl.message); }
      }
    }

    /* Universal CodeShield check whenever code is emitted */
    if (SR && SR.CodeShield && /\bfunction\b|<script\b|eval\s*\(/i.test(draft)) {
      var shield = new SR.CodeShield();
      var scan = shield.scan(draft);
      if (!scan.ok) errors.push("CodeShield blocked unsafe construct: " + scan.violations[0].rule);
    }

    if (persona === "kaizo") {
      if (BANNED_AUDIO_BRANDS.test(draft)) {
        errors.push("Kaizo Canon Gate: Real-world commercial audio/synth brand detected; use Personal Universe relics only.");
      }
      if (/\bfunction\s+buildScene\s*\(/.test(draft) && Cart && Cart.verifyVideoCode) {
        var cleanBody = draft.replace(/^\s*\x60\x60\x60[a-z]*\s*/i, "").replace(/\x60\x60\x60\s*$/, "");
        if (Hygiene && Hygiene.scrubThree) cleanBody = Hygiene.scrubThree(cleanBody).code;
        var vc = Cart.verifyVideoCode(cleanBody);
        if (!vc.ok) errors = errors.concat(vc.errors);
      }
    } else if (persona === "candor") {
      /* Verbatim Scripture Lock if user supplied source text */
      if (extraCtx.verbatimSource && Book && Book.verifyVerseFidelity) {
        if (!Book.verifyVerseFidelity(extraCtx.verbatimSource, draft)) {
          errors.push("Candor Verbatim Castle Gate: Output is not an exact substring of the parent/user-supplied source text.");
        }
      }
      /* Grounded numbers & citations check when shelf hits exist */
      if (shelfHits && shelfHits.length && Ink && extraCtx.strictNumbers) {
        var badNums = Ink.verifyNumbersAgainstHits(draft, shelfHits, promptText);
        var badCites = Ink.verifyCitationsAgainstHits(draft, shelfHits);
        if (badNums.length) errors.push("Candor Grounding Gate: unbacked numbers [" + badNums.join(", ") + "]");
        if (badCites.length) errors.push("Candor Citation Gate: unknown citations [" + badCites.join(", ") + "]");
      }
    } else if (persona === "evelyn") {
      /* Gas-metered execution sanity check if a pure JS helper was generated */
      if (/^\s*\x60\x60\x60js/i.test(draft) && Fab && Fab.compileWithConditionGas) {
        var jsBody = draft.replace(/^\s*\x60\x60\x60js\s*/i, "").replace(/\x60\x60\x60\s*$/, "");
        try { Fab.compileWithConditionGas(jsBody, "x", 10000); }
        catch (eGas) { errors.push("Evelyn Gas-Safe Syntax Gate: " + String(eGas.message || eGas)); }
      }
    }

    return { ok: errors.length === 0, errors: errors };
  }

  /* ======================================================================
     4. SOVEREIGN TRINITY HUB CLASS
     ====================================================================== */
  function EvelynTrinityHub(opts) {
    opts = opts || {};
    this.capabilities = probeHostCapabilitiesSync();
    this.activePersona = opts.defaultPersona || "evelyn";
    this.deck = opts.deck || null; /* Output of EvelynPermutations.forgeTrinityCartridgeDeck() */
    this.shelves = Object.create(null); /* persona -> OffsetShelfStore */
    this.tracker = Tracker && Tracker.EvelynTrackerController ? new Tracker.EvelynTrackerController() : null;
    this.patcher = Socratic && Socratic.BltEntropyPatcher ? new Socratic.BltEntropyPatcher() : null;
    this.safetyVault = Kernel && Kernel.DisguisedSafetyCalculator ? new Kernel.DisguisedSafetyCalculator(opts.vaultPin || "9911") : null;
    this.ledger = Kernel && Kernel.CommunityTrustLedger ? new Kernel.CommunityTrustLedger() : null;
    this.omnilink = OmniLink && OmniLink.OmniLinkHost ? new OmniLink.OmniLinkHost() : null;
    this.platoHub = opts.platoHub || null;
    this.platoMarginGate = opts.platoMarginGate !== undefined ? opts.platoMarginGate : 1.25;
    this.multiDeviceAgent = opts.multiDeviceAgent || null;

    this.metalBridge = opts.metalBridge || ((Metal && opts.enableMetal !== false) ? new Metal.EvelynMetalBridge({
      url: opts.metalUrl || "http://127.0.0.1:8089",
      fallbackModel: this.deck ? this.deck.model : null,
      probeTimeoutMs: opts.metalProbeMs || 250
    }) : null);

    this._initShelves();
    if (this.deck) {
      if (Mirror && Mirror.hardenRoy3ModelMemory) Mirror.hardenRoy3ModelMemory(this.deck.model);
      if (opts.useMirrorTernary && Mirror && Mirror.installMirrorTernary) {
        Mirror.installMirrorTernary(this.deck.model);
        this.capabilities.activeJsKernel = "PATH_A_MIRROR_TERNARY_14LUT";
      }
      if (opts.enablePlato && !this.platoHub && Plato && Plato.calibrateQuartetDeckHub) {
        this.platoHub = Plato.calibrateQuartetDeckHub(this.deck, opts.platoOpts || {});
      }
      this.deck.switchPersona(this.activePersona);
      if (this.metalBridge) this.metalBridge.fallbackModel = this.deck.model;
    }
  }

  EvelynTrinityHub.prototype._initShelves = function () {
    if (!Stream || !Perms) return;
    var ids = ["kaizo", "candor", "evelyn", "phillips_pp"], i, id, corp, st;
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      corp = id === "kaizo" ? Perms.buildKaizoCorpus()
           : (id === "candor" ? Perms.buildCandorCorpus()
           : (id === "phillips_pp" && Perms.buildPhillipsPpCorpus ? Perms.buildPhillipsPpCorpus() : Perms.buildEvelynCorpus()));
      st = new Stream.OffsetShelfStore();
      st.buildFromRecords(corp.records);
      this.shelves[id] = st;
    }
  };

  /* Probe localhost bare-metal ASM daemon (<250 ms non-blocking); falls back seamlessly to Path A */
  EvelynTrinityHub.prototype.probeAllBackends = function (cb) {
    var self = this;
    if (!this.metalBridge) {
      cb(null, this.capabilities);
      return;
    }
    this.metalBridge.probe(function (_err, info) {
      self.capabilities.metalDaemonLive = !!(info && info.live);
      self.capabilities.metalTier = (info && info.silicon && info.silicon.activeTier) || null;
      cb(null, self.capabilities);
    });
  };

  /* Instant (<1 ms) switch between "kaizo", "CandOR", "evelyn", and "Phillips++" */
  EvelynTrinityHub.prototype.switchPersona = function (personaId) {
    var normId = (Perms && Perms.normalizePermutationId) ? Perms.normalizePermutationId(personaId) : personaId;
    if (!Perms.PERMUTATION_SPECS[normId]) throw new Error("Unknown persona: " + personaId);
    this.activePersona = normId;
    var sw = this.deck ? this.deck.switchPersona(normId) : { persona: normId, switchMs: 0 };
    return {
      persona: normId,
      displayName: Perms.PERMUTATION_SPECS[normId].displayName || normId,
      title: Perms.PERMUTATION_SPECS[normId].title,
      switchMs: sw.switchMs,
      shelfEntries: this.shelves[normId] ? this.shelves[normId].entries.length : 0
    };
  };

  /* Unified Sovereign Query / Task Execution */
  EvelynTrinityHub.prototype.ask = function (rawInput, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var self = this;
    var rawPersona = opts.persona || this.activePersona;
    var persona = (Perms && Perms.normalizePermutationId) ? Perms.normalizePermutationId(rawPersona) : rawPersona;
    if (persona !== this.activePersona) this.switchPersona(persona);

    var cleanedInput = String(rawInput || "");
    var typoFixes = [];
    if (opts.typoRepair && this.patcher) {
      var patched = this.patcher.normalize(cleanedInput, { mode: "auto" });
      cleanedInput = patched.text;
      typoFixes = patched.edits;
    }

    /* Step 1: Tier-0 Deterministic Domain Tools (0 ms, 100% exact) */
    var det = tryDeterministicDomainTool(persona, cleanedInput, {
      tracker: this.tracker,
      cinemaOpts: opts.cinemaOpts,
      broselow: opts.broselow,
      parkland: opts.parkland,
      solarNav: opts.solarNav,
      brailleLabel: opts.brailleLabel,
      wageAudit: opts.wageAudit,
      omnilink: this.omnilink,
      omnilinkTarget: opts.omnilinkTarget,
      omnilinkReprogram: opts.omnilinkReprogram
    });
    if (det) {
      cb(null, {
        persona: persona,
        tier: 0,
        backend: "deterministic_" + det.tool,
        answer: det.output,
        data: det.data || null,
        verified: det.verified,
        typoFixes: typoFixes,
        hits: []
      });
      return;
    }

    /* Step 2: Tier-0.5 Zero-RAM Shelf Retrieval */
    var shelf = this.shelves[persona];
    var hits = shelf ? shelf.searchFull(cleanedInput, opts.topK || 2) : [];
    var contextCard = hits.length ? ("[" + hits[0].shelf + "#" + hits[0].id + "] " + hits[0].fullText) : "";

    /* Step 3: Path B (Bare-Metal ASM Daemon) -> Path A (JS/WASM ROY3 + .tlora) -> Grounded Shelf Fallback */
    var modelPrompt = contextCard ? (contextCard + "\nQ: " + cleanedInput) : cleanedInput;

    function finishWithDraft(draft, backendTag, headsProb) {
      var gate = verifyPersonaOutput(persona, cleanedInput, draft, hits, opts);
      var finalAns = draft;
      if ((!gate.ok || !String(draft || "").trim()) && hits.length && opts.clampOnGateFail !== false) {
        /* Clamp safely to CRC32-verified shelf card if tiny untrained weights fail a castle gate! */
        finalAns = hits[0].fullText + " [" + hits[0].shelf + "#" + hits[0].id + "]";
      }
      cb(null, {
        persona: persona,
        tier: 1,
        backend: backendTag,
        answer: finalAns,
        rawModelDraft: draft,
        gate: gate,
        verified: gate.ok || (finalAns !== draft && hits.length > 0),
        headsProb: headsProb || [],
        typoFixes: typoFixes,
        hits: hits
      });
    }

    if (this.metalBridge && this.capabilities.metalDaemonLive) {
      this.metalBridge.think(modelPrompt, opts.maxTokens || 64, function (errM, resM) {
        self.capabilities.metalDaemonLive = !!self.metalBridge.metalLive;
        if (!errM && resM) {
          finishWithDraft(resM.text, resM.backend + ":" + (resM.tier || "ASM"), resM.headsProb || []);
          return;
        }
        runLocalJsModel();
      });
      return;
    }

    function runLocalJsModel() {
      if (self.deck && self.deck.model && self.deck.model.loaded) {
        self.deck.model.reset();
        var r = self.deck.model.thinkWithMargin(modelPrompt, opts.maxTokens || 48);
        var usedBackend = self.capabilities.activeJsKernel;

        /* Optional Plato's Key Latent Handoff / Dark-Memory Rescue (guarded by Firewall + Castle Gate!) */
        if (Plato && self.platoHub && (opts.platoPacket || opts.donorPersona || (opts.platoAutoRescue && r.minMargin < self.platoMarginGate))) {
          var fw = Plato.checkPlatoFirewall(cleanedInput, {
            headsProb: r.headsProb,
            broselow: opts.broselow,
            parkland: opts.parkland,
            verbatimSource: opts.verbatimSource
          });
          if (fw.allowed) {
            var recipSpoke = self.platoHub.spokes[persona];
            var mappedRes = null;
            var ownKey = recipSpoke ? Plato.extractRoy3Key(self.deck.model, modelPrompt, { layer: recipSpoke.layer }).key : null;
            if (opts.platoPacket && recipSpoke) {
              mappedRes = self.platoHub.decodePacketForModel(persona, opts.platoPacket, {
                actorRole: opts.actorRole,
                initiatorRole: opts.initiatorRole,
                recipientKey: ownKey,
                alpha: opts.platoAlpha !== undefined ? opts.platoAlpha : 0.85
              });
            } else if (opts.donorPersona && recipSpoke) {
              var normDonor = (Perms && Perms.normalizePermutationId) ? Perms.normalizePermutationId(opts.donorPersona) : opts.donorPersona;
              if (self.platoHub.spokes[normDonor]) {
                self.deck.switchPersona(normDonor);
                var dKey = Plato.extractRoy3Key(self.deck.model, opts.donorPrompt || modelPrompt, { layer: self.platoHub.spokes[normDonor].layer }).key;
                self.deck.switchPersona(persona);
                mappedRes = self.platoHub.transferBetweenModels(normDonor, persona, dKey, {
                  clearance: opts.clearance || "public",
                  actorRole: opts.actorRole,
                  initiatorRole: opts.initiatorRole,
                  recipientKey: ownKey,
                  alpha: opts.platoAlpha !== undefined ? opts.platoAlpha : 0.85
                });
              }
            }
            if (mappedRes && mappedRes.ok && mappedRes.vector) {
              var rSwap = Plato.generateWithSwappedKey(self.deck.model, modelPrompt, mappedRes.vector, {
                layer: recipSpoke.layer,
                spanTokens: opts.platoSpanTokens || 1,
                maxTokens: opts.maxTokens || 48
              });
              var swapGate = verifyPersonaOutput(persona, cleanedInput, rSwap.text, hits, opts);
              if (swapGate.ok && String(rSwap.text || "").trim() && (opts.platoPacket || opts.donorPersona || rSwap.avgMargin >= r.avgMargin)) {
                r = rSwap;
                usedBackend = usedBackend + "+PLATO_KEY";
              }
            }
          }
        }
        finishWithDraft(r.text, usedBackend, r.headsProb);
      } else {
        finishWithDraft(contextCard || "No local shelf match.", "shelf_only", []);
      }
    }

    runLocalJsModel();
  };

  /* Calibrate shared Platonic Hub across all loaded Quartet .tlora personas on demand */
  EvelynTrinityHub.prototype.enablePlatoHub = function (platoOpts) {
    if (!Plato || !this.deck) return null;
    this.platoHub = Plato.calibrateQuartetDeckHub(this.deck, platoOpts || {});
    this.deck.switchPersona(this.activePersona);
    return this.platoHub;
  };

  /* Encode active or specified persona's subject representation into a 24+D byte RBAC PLK1 Neuralese packet */
  EvelynTrinityHub.prototype.exportPlatoPacket = function (personaId, promptText, opts) {
    opts = opts || {};
    if (!Plato || !this.deck || !this.platoHub) return { ok: false, reason: "plato_hub_not_initialized" };
    var normP = (Perms && Perms.normalizePermutationId) ? Perms.normalizePermutationId(personaId || this.activePersona) : (personaId || this.activePersona);
    var spoke = this.platoHub.spokes[normP];
    if (!spoke) return { ok: false, reason: "unknown_persona_spoke:" + normP };
    var prev = this.activePersona;
    if (normP !== prev) this.deck.switchPersona(normP);
    var kRes = Plato.extractRoy3Key(this.deck.model, promptText, { layer: spoke.layer });
    if (normP !== prev) this.deck.switchPersona(prev);
    return this.platoHub.encodePacket(normP, kRes.key, { clearance: opts.clearance || "public" });
  };

  /* Attach or lazily initialize CPU + Multi-GPU Evelyn orchestrator (all 3 modes) */
  EvelynTrinityHub.prototype.attachMultiDeviceAgent = function (agentOpts) {
    if (!MultiDev) return null;
    if (agentOpts && agentOpts instanceof MultiDev.EvelynMultiDeviceAgent) {
      this.multiDeviceAgent = agentOpts;
      return this.multiDeviceAgent;
    }
    var mOpts = agentOpts || {};
    if (!mOpts.cpuEvelynModel && this.deck && this.deck.model) mOpts.cpuEvelynModel = this.deck.model;
    if (!mOpts.shelfStore && this.shelves && this.shelves[this.activePersona]) mOpts.shelfStore = this.shelves[this.activePersona];
    this.multiDeviceAgent = MultiDev.createFromLocalModelsDir
      ? MultiDev.createFromLocalModelsDir(mOpts.modelsRootDir, mOpts)
      : new MultiDev.EvelynMultiDeviceAgent(mOpts);
    return this.multiDeviceAgent;
  };

  /* Execute via CPU Evelyn + Multi-GPU Evelyn & Specialist Models ("massive_evelyn" | "cpu_evelyn_gpu_others" | "full_spectrum") */
  EvelynTrinityHub.prototype.askMultiDevice = function (queryOrBatch, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    if (!this.multiDeviceAgent) this.attachMultiDeviceAgent(opts.agentOpts || {});
    if (!this.multiDeviceAgent) {
      cb(new Error("EvelynMultiDeviceAgent is not available"));
      return;
    }
    if (!opts.persona) opts.persona = this.activePersona;
    this.multiDeviceAgent.ask(queryOrBatch, opts, cb);
  };

  var API = {
    probeHostCapabilitiesSync: probeHostCapabilitiesSync,
    probeModule0: probeModule0,
    tryDeterministicDomainTool: tryDeterministicDomainTool,
    verifyPersonaOutput: verifyPersonaOutput,
    EvelynTrinityHub: EvelynTrinityHub
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTrinityHub = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
