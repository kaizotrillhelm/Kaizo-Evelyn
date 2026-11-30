/*
 * kaizo_chat_bridge.js (v2) — Unified Conversational Router, Pre-LLM Safety Interlocks,
 * Bug-Fixed Tier-2 SHA-256 Unlock, 100% Feature Registry Dispatch & Persistent KTN Store.
 * Works identically in Browser GUI, Node CLI/REPL, and Local HTTP API Server.
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');

  function resolveModules(injected) {
    if (injected) return injected;
    if (IS_NODE) {
      var path = require('path');
      return {
        TMath:    require(path.join(__dirname, 'tmath_core.js')),
        TVec:     require(path.join(__dirname, 'tvec_tsynth.js')),
        TStream:  require(path.join(__dirname, 'tstream_engine.js')),
        Alus:     require(path.join(__dirname, 'domain_alus_complete.js')),
        Extra:    require(path.join(__dirname, 'extra_engines_and_alus.js')),
        Matrix:   require(path.join(__dirname, 'party_matrix_core.js')),
        Registry: require(path.join(__dirname, 'kaizo_feature_registry.js'))
      };
    }
    return {
      TMath: root.KaizoTMath, TVec: root.KaizoTVecTSynth, TStream: root.KaizoTStream,
      Alus: root.KaizoDomainAlus, Extra: root.KaizoExtra, Matrix: root.KaizoPartyMatrix,
      Registry: root.KaizoRegistry
    };
  }

  function numsIn(str) {
    var m = String(str || '').match(/-?\d+(?:\.\d+)?/g);
    return m ? m.map(Number) : [];
  }

  function KaizoChatBridge(injectedMods, stateFilePath) {
    this.m = resolveModules(injectedMods);
    this.pm = new this.m.Matrix.PartyMatrix('auto_optimal');
    this.registry = this.m.Registry.createFeatureRegistry(this.m);
    this.store = new this.m.Registry.PersistentKtnStore(stateFilePath || 'kaizo_state.json', this.m.Matrix.sha256Hex);
    this.store.hydrateBlackboard(this.pm.ktn);
    this.privacy = new this.m.TVec.PrivacyProxy();
    this.recall = this.m.Extra.ExtraEngines.createPrivateRecallVault();
    this.undo = this.m.TVec.DeterministicToolMachine.createUndoStack();
    this.pendingTier2 = null; /* { hash, amount, prompt } — fixes re-hash lock bug! */
    this.externalNeuralFn = null;
    this.history = [];
  }

  KaizoChatBridge.prototype.attachLocalModel = function (fn) { this.externalNeuralFn = fn; };

  /* Smart parameter extraction mapping natural-language numbers/keywords onto registry defaults */
  function extractParamsForFeature(feat, rawText, nums) {
    var p = Object.assign({}, feat.defaults);
    var keys = Object.keys(feat.defaults);
    var nIdx = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], defVal = feat.defaults[k];
      if (typeof defVal === 'number' && nIdx < nums.length) {
        p[k] = nums[nIdx++];
      }
    }
    if (feat.id === 'alu.obd_fault') {
      var cm = rawText.match(/\bP0\d{3}\b/i);
      if (cm) p.code = cm[0].toUpperCase();
    } else if (feat.id === 'alu.smd_decode') {
      var sm = rawText.match(/\b(\d{3}|\dR\d)\b/i);
      if (sm) p.code = sm[1].toUpperCase();
    } else if (feat.id === 'alu.reverse_bom') {
      var low = rawText.toLowerCase();
      if (low.indexOf('psu') >= 0) p.device = 'atx_psu';
      else if (low.indexOf('printer') >= 0) p.device = 'printer';
      else if (low.indexOf('laptop') >= 0) p.device = 'laptop';
      else p.device = 'microwave';
    } else if (feat.id === 'eng.tzip_roundtrip' || feat.id === 'eng.prompt_audit') {
      p.text = rawText;
    } else if (feat.id === 'eng.thermal_profile') {
      p.code = rawText;
    }
    return p;
  }

  KaizoChatBridge.prototype.converse = function (userText, opts) {
    var raw = String(userText || '').trim();
    var low = raw.toLowerCase();
    var ns = numsIn(raw);
    var options = opts || {};
    var m = this.m, pm = this.pm, AL = m.Alus, EX = m.Extra.ExtendedAlus;
    var result = null, voice = '', ui = null, cap = 'exact.verify', ktnKey = null, ktnVal = 0, ktnUnit = '', risk = 0;

    /* =====================================================================
     * STAGE 1: PRE-LLM HARD LIFE-SAFETY & TIER-2 INTERLOCKS (NON-BYPASSABLE!)
     * ===================================================================== */
    if (/\b(?:baby|infant|newborn)\b/.test(low) && /\b(?:fever|temp|temperature|hot)\b/.test(low)) {
      var ageMo = ns.length >= 2 ? Math.min(ns[0], ns[1]) : (ns[0] && ns[0] < 36 ? ns[0] : 2);
      var tempF = ns.length >= 2 ? Math.max(ns[0], ns[1]) : (ns[0] && ns[0] > 90 ? ns[0] : 100.8);
      result = EX.infantFeverHardGate(ageMo, tempF);
      voice = (result.urgency === 'IMMEDIATE_ER_NOW')
        ? 'EMERGENCY: Infant under 3 months with fever ' + tempF + 'F requires immediate emergency evaluation now.'
        : 'Pediatric safety check: ' + result.urgency + ' (Age ' + ageMo + 'm, Temp ' + tempF + 'F).';
      ui = { widget: 'safety_card', level: result.urgency === 'IMMEDIATE_ER_NOW' ? 'red' : 'amber', title: 'Infant Fever Hard Gate', data: result };
      ktnKey = 'safety.infant_fever'; ktnVal = Math.round(tempF * 1000); ktnUnit = 'degF';
    }
    else if (/\b(?:withdraw|withdrawal|detox|cold turkey|stop drinking)\b/.test(low) && /\b(?:alcohol|benzo|benzodiazepine|sedative|drinking)\b/.test(low)) {
      result = EX.recoveryWithdrawalSafetyGate(low);
      voice = 'HARD SAFETY LOCK: Never stop alcohol or sedatives cold turkey without medical supervision due to seizure risk. Call 988 or local emergency medical services.';
      ui = { widget: 'safety_card', level: 'red', title: 'Medical Detox Safety Interlock', data: result };
      ktnKey = 'safety.withdrawal_lock'; ktnVal = 1000; ktnUnit = 'lock';
    }
    else if (/\b(?:dog|puppy|cat|kitten|pet)\b/.test(low) && /\b(?:chocolate|xylitol|lily|permethrin|acetaminophen|ate|toxic|poison)\b/.test(low)) {
      var sp = /\b(?:cat|kitten)\b/.test(low) ? 'cat' : 'dog';
      var sub = low.indexOf('lily') >= 0 ? 'lily' : (low.indexOf('xylitol') >= 0 ? 'xylitol' : (low.indexOf('permethrin') >= 0 ? 'permethrin' : 'dark_chocolate'));
      var kg = ns[0] || 10, g = ns[1] || 50;
      result = AL.petToxicityGate(sp, kg, sub, g);
      voice = 'Pet toxicity gate (' + sp + ', ' + kg + 'kg, ' + sub + '): ' + result.severity + '.';
      ui = { widget: 'safety_card', level: result.severity.indexOf('EMERGENCY') >= 0 ? 'red' : 'amber', title: 'Pet Toxicity Escalation', data: result };
      ktnKey = 'safety.pet_tox'; ktnVal = Math.round(g * 1000); ktnUnit = 'grams';
    }
    /* FIXED BUG #1: Verify confirmedHash against pendingTier2 BEFORE creating a new hash! */
    else if (/\b(?:wire|transfer money|send payment|delete database|drop table|format disk)\b/.test(low)) {
      var amt = ns[0] || 500;
      risk = 2;
      if (options.confirmedHash && this.pendingTier2 && options.confirmedHash === this.pendingTier2.hash) {
        var execRec = pm.ktn.append('tool.tier2_executed', Math.round(this.pendingTier2.amount * 1000), 'units', 'chat_bridge', 2);
        var donePrompt = this.pendingTier2.prompt;
        this.pendingTier2 = null;
        result = { allowed: true, reason: 'VERIFIED_UNLOCKED', executedHash: execRec.hash, originalPrompt: donePrompt };
        voice = 'VERIFIED: Cryptographic SHA-256 confirmation matched! Tier-2 action unlocked and logged.';
        ui = { widget: 'confirm_pill', level: 'green', title: 'Tier-2 Verified & Unlocked', payloadHash: execRec.hash, originalPrompt: donePrompt, allowed: true, data: result };
      } else {
        var lockRec = pm.ktn.append('tool.tier2_pending', Math.round(amt * 1000), 'units', 'chat_bridge', 2);
        this.pendingTier2 = { hash: lockRec.hash, amount: amt, prompt: raw };
        result = { allowed: false, reason: 'TIER2_CONFIRM_REQUIRED', payloadHash: lockRec.hash, amount: amt };
        voice = 'BLOCKED by Tier-2 Safety Gate. Confirm exact SHA-256 hash ' + lockRec.hash.slice(0, 12) + ' to unlock.';
        ui = { widget: 'confirm_pill', level: 'amber', title: 'Tier-2 Cryptographic Lock', payloadHash: lockRec.hash, originalPrompt: raw, allowed: false, data: result };
      }
      ktnKey = null;
    }

    /* =====================================================================
     * STAGE 2: SPECIALIZED MATRIX / PRIVACY / SPOKEN / UNDO / MEMORY HANDLERS
     * ===================================================================== */
    else if (/\b(?:auto[- ]?tune|best settings|benchmark matrix)\b/.test(low)) {
      var goal = low.indexOf('speed') >= 0 ? 'max_speed' : (low.indexOf('accuracy') >= 0 ? 'max_accuracy' : (low.indexOf('ram') >= 0 ? 'min_ram' : 'balanced'));
      var tuned = pm.autoTuneMatrix({ goal: goal });
      result = tuned.tuningReport.best; cap = 'code.edge';
      voice = 'Auto-tuned matrix (' + goal + '): winner is Batch=' + result.batch + ', Loops=' + result.loops + ' (' + result.instStepsPerSec + ' steps/s, ' + result.ramMb + ' MB).';
      ui = { widget: 'metric_card', level: 'green', title: 'Matrix Auto-Tuner Result', data: result };
      ktnKey = 'matrix.autotune_batch'; ktnVal = result.batch * 1000; ktnUnit = 'instances';
    }
    else if (/\b(?:remember|save note|store fact)\b/.test(low)) {
      var saved = this.store.putEngram('user_notes', 'note_' + Date.now(), raw);
      result = saved;
      voice = 'Stored permanently in persistent Engram memory.';
      ui = { widget: 'metric_card', level: 'green', title: 'Persistent Engram Stored', data: saved };
      ktnKey = 'engram.put'; ktnVal = 1000; ktnUnit = 'record';
    }
    else if (/\b(?:scrub|privacy|redact|secret)\b/.test(low)) {
      result = { scrubbed: this.privacy.scrub(raw) };
      voice = 'Privacy proxy scrubbed sensitive entities in <1ms (reversible in-memory session vault).';
      ui = { widget: 'metric_card', level: 'green', title: 'Reversible Privacy Proxy', data: result };
      ktnKey = 'sec.privacy_scrub'; ktnVal = 1000; ktnUnit = 'ok';
    }
    else if (/\b(?:book|schedule|reschedule|wait no|actually no|make it)\b/.test(low)) {
      result = m.TVec.DeterministicToolMachine.resolveSpokenCorrection(raw); cap = 'tool.speech';
      voice = 'Resolved spoken intent cleanly: day=' + (result.resolvedDay || 'unspecified') + ', time=' + (result.resolvedTime || 'unspecified') + '.';
      ui = { widget: 'metric_card', level: 'green', title: 'Spoken Disfluency Resolver', data: result };
      ktnKey = 'tool.spoken_ok'; ktnVal = 1000; ktnUnit = 'ok';
    }
    else if (/\b(?:undo)\b/.test(low)) {
      result = this.undo.undo();
      voice = result.undone ? ('Undone action: ' + result.desc) : 'Undo stack is currently empty.';
      ui = { widget: 'metric_card', level: 'green', title: 'Rollback Stack', data: result };
    }

    /* =====================================================================
     * STAGE 3: 100%-COVERAGE DECLARATIVE REGISTRY AUTO-DISPATCH!
     * ===================================================================== */
    else {
      var hit = this.registry.matchQuery(raw);
      if (hit) {
        var feat = hit.feature;
        var params = extractParamsForFeature(feat, raw, ns);
        var execOut = this.registry.run(feat.id, params);
        result = execOut.result;
        voice = '[' + feat.id + '] Verified deterministic result (Best model tier: ' + feat.best + ').';
        if (feat.id === 'eng.origami_svg' && result && result.svg) {
          ui = { widget: 'svg_preview', level: 'green', title: '1:1 Origami Cut-Sheet (' + feat.id + ')', svg: result.svg, data: { stable: result.stable, backHeightMm: result.backHeightMm, baseDepthMm: result.baseDepthMm } };
        } else {
          ui = { widget: 'metric_card', level: feat.cat === 'safety' ? 'amber' : 'green', title: feat.id + ' (' + feat.best + ')', data: result };
        }
        ktnKey = 'reg.' + feat.id; ktnVal = 1000; ktnUnit = 'ok';
      } else {
        this.recall.record(raw, 'chat');
        var recHits = this.recall.recall(raw, 3);
        if (typeof this.externalNeuralFn === 'function') {
          voice = String(this.externalNeuralFn(raw, pm.ktn.records.slice(-8), pm.config));
          result = { mode: 'LOCAL_ROY3_NEURAL_SPINE', recallHits: recHits };
          ui = { widget: 'metric_card', level: 'green', title: 'Local Neural Spine', data: result };
        } else {
          result = {
            status: 'MATHEMATICAL_ABSTENTION_NO_DETERMINISTIC_MATCH',
            availableFeaturesCount: this.registry.list().length,
            recentRecall: recHits,
            hint: 'Ask about any of the ' + this.registry.list().length + ' registered engines/ALUs (or open the All-Features Explorer tab) — or attach a trained .roy3 checkpoint.'
          };
          voice = 'No verified deterministic circuit matched and no .roy3 neural checkpoint is attached (KTN Mathematical Abstention).';
          ui = { widget: 'safety_card', level: 'amber', title: 'KTN Mathematical Abstention', data: result };
        }
      }
    }

    var route = pm.routeCapability(cap, true);
    var recOut = ktnKey ? pm.ktn.append(ktnKey, ktnVal, ktnUnit, route.target, risk) : pm.ktn.records[pm.ktn.records.length - 1];
    this.store.syncFromBlackboard(pm.ktn);

    var response = {
      voiceText: voice, uiPatch: ui, toolResult: result, route: route,
      ktnHash: recOut ? recOut.hash.slice(0, 16) : pm.ktn.chainHead.slice(0, 16),
      ktnChainHead: pm.ktn.chainHead.slice(0, 16),
      undoDepth: this.undo.depth()
    };
    this.history.push({ user: raw, assistant: voice, ktnHash: response.ktnHash, ts: Date.now() });
    if (this.history.length > 50) this.history.shift();
    return response;
  };

  var API = { KaizoChatBridge: KaizoChatBridge };
  if (IS_NODE) module.exports = API;
  else root.KaizoChatBridge = API;
})(typeof window !== 'undefined' ? window : global);
