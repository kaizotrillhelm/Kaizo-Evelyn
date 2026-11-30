/* evelyn_token_governor.js - Adaptive token/context governor for Evelyn.
   Sizes promptBudget / genBudget / reasoningBudget / targetCtx from BOTH
   momentary task demand AND live system headroom (RAM, heap, CPU, GGUF slot).
   Plain ES5. UMD export as EvelynTokenGovernor. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var os = null, v8 = null;
  if (isNode) {
    try { os = require("os"); } catch (e0) { os = null; }
    try { v8 = require("v8"); } catch (e1) { v8 = null; }
  }

  var DEMAND = {
    probe: { min: 32, max: 128 },
    ir: { min: 192, max: 384 },
    repair: { min: 256, max: 768 },
    three: { min: 900, max: 1600 },
    html: { min: 2200, max: 4800 },
    code: { min: 400, max: 1200 }
  };

  /* Target output byte bands so small/variable subword vocabularies (e.g. vocab1024 at ~1.35 B/tok)
     never starve 2.4x relative to 3.2 B/tok BPE assumptions. */
  var DEMAND_BYTES = {
    probe: { min: 48, max: 192 },
    ir: { min: 620, max: 1240 },
    repair: { min: 820, max: 2460 },
    three: { min: 2880, max: 5200 },
    html: { min: 7040, max: 15360 },
    code: { min: 1280, max: 3840 }
  };

  var PROBE_SAMPLES = {
    three: "const scene = new THREE.Scene();\nfor (let r = 0; r < 8; r++) { const a = (r / 8) * Math.PI * 2; B('brass', 0.12, 0.038, 1.55, x0 + Math.cos(a) * 0.72, y0 + 0.038, z0 - 3.82); }\n",
    html: "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><style>body{margin:0;background:#070b14;color:#f8fafc}</style></head><body><div id=\"app\"></div></body></html>",
    code: "function solve(arr) {\n  var out = [], i;\n  for (i = 0; i < arr.length; i++) out.push(arr[i] * 2.5 - 0.125);\n  return out;\n}\n",
    prose: "What is the exact answer to this question? Reply concisely with verified steps."
  };

  function clamp(x, a, b) {
    if (x < a) return a;
    if (x > b) return b;
    return x;
  }

  /* Live empirical bytes/token calibration per tokenizer & task domain (cached O(1) after first call). */
  function estimateCharsPerToken(tokenizer, kind, model) {
    if (!tokenizer && model && model.tokenizer) tokenizer = model.tokenizer;
    if (!tokenizer && model && model.VOCAB && model.VOCAB <= 256) return 1.0;
    if (tokenizer && typeof tokenizer.encode === "function") {
      var bucket = (kind === "three" || kind === "html" || kind === "code" || kind === "repair" || kind === "ir") ? (kind === "html" ? "html" : (kind === "three" ? "three" : "code")) : "prose";
      if (!tokenizer._govBptCache) tokenizer._govBptCache = {};
      if (tokenizer._govBptCache[bucket]) return tokenizer._govBptCache[bucket];
      try {
        var sample = PROBE_SAMPLES[bucket] || PROBE_SAMPLES.code;
        var ids = tokenizer.encode(sample);
        if (ids && ids.length > 0) {
          var ratio = clamp(Number((sample.length / ids.length).toFixed(3)), 0.85, 6.0);
          tokenizer._govBptCache[bucket] = ratio;
          return ratio;
        }
      } catch (eCal) { /* fall through */ }
      return 2.2;
    }
    return 3.2;
  }

  /* Lightweight AST/delimiter balance inspector for smart syntax-gated EOS control (replaces blind ignore_eos). */
  function measureSyntaxState(text) {
    var s = String(text || "");
    var hasHtmlOpen = /<!doctype\s+html|<html\b/i.test(s);
    var hasHtmlClose = /<\/html>\s*$/i.test(s.trim());
    var scriptOpens = (s.match(/<script\b/gi) || []).length;
    var scriptCloses = (s.match(/<\/script>/gi) || []).length;
    var scanSrc = s;
    if (scriptOpens > 0) {
      var parts = [];
      var reScr = /<script\b[^>]*>([\s\S]*?)(?:<\/script>|$)/gi, mScr;
      while ((mScr = reScr.exec(s)) !== null) parts.push(mScr[1]);
      scanSrc = parts.join("\n");
    } else if (hasHtmlOpen) {
      scanSrc = "";
    }
    var braces = 0, parens = 0, brackets = 0, inSgl = false, inDbl = false, inTpl = false, inLineC = false, inBlkC = false;
    var i, n = scanSrc.length, c, nx;
    for (i = 0; i < n; i++) {
      c = scanSrc.charCodeAt(i);
      nx = i + 1 < n ? scanSrc.charCodeAt(i + 1) : 0;
      if (inLineC) { if (c === 10) inLineC = false; continue; }
      if (inBlkC) { if (c === 42 && nx === 47) { inBlkC = false; i++; } continue; }
      if (inSgl) { if (c === 92) { i++; continue; } if (c === 39) inSgl = false; continue; }
      if (inDbl) { if (c === 92) { i++; continue; } if (c === 34) inDbl = false; continue; }
      if (inTpl) { if (c === 92) { i++; continue; } if (c === 96) inTpl = false; continue; }
      if (c === 47 && nx === 47) { inLineC = true; i++; continue; }
      if (c === 47 && nx === 42) { inBlkC = true; i++; continue; }
      if (c === 39) { inSgl = true; continue; }
      if (c === 34) { inDbl = true; continue; }
      if (c === 96) { inTpl = true; continue; }
      if (c === 123) braces++;
      else if (c === 125 && braces > 0) braces--;
      else if (c === 40) parens++;
      else if (c === 41 && parens > 0) parens--;
      else if (c === 91) brackets++;
      else if (c === 93 && brackets > 0) brackets--;
    }
    var depth = Math.max(0, braces) + Math.max(0, parens) + Math.max(0, brackets) +
      (inSgl || inDbl || inTpl ? 1 : 0) +
      (hasHtmlOpen && !hasHtmlClose ? 1 : 0) +
      Math.max(0, scriptOpens - scriptCloses);
    return {
      braceDepth: Math.max(0, braces),
      parenDepth: Math.max(0, parens),
      bracketDepth: Math.max(0, brackets),
      htmlUnclosed: !!(hasHtmlOpen && !hasHtmlClose),
      scriptUnclosed: scriptOpens > scriptCloses,
      inString: !!(inSgl || inDbl || inTpl),
      totalOpenDepth: depth
    };
  }

  function shouldSuppressEos(text, opts) {
    opts = opts || {};
    var s = String(text || "");
    if (opts.minBytes && s.length < opts.minBytes) return true;
    var st = measureSyntaxState(s);
    return st.totalOpenDepth > 0;
  }

  function countTokens(text, tokenizer, kind, model) {
    var s = String(text || "");
    if (tokenizer && typeof tokenizer.encode === "function") {
      try {
        var ids = tokenizer.encode(s);
        if (ids && ids.length) return ids.length;
      } catch (eEnc) { /* fall through */ }
    }
    return Math.max(1, Math.ceil(s.length / estimateCharsPerToken(tokenizer, kind, model)));
  }

  function classifyDemand(turn) {
    turn = turn || {};
    var prompt = String(turn.prompt || turn.task || "");
    var kind = turn.kind || null;
    if (kind && DEMAND[kind]) return kind;
    if (turn.preferIR) return "ir";
    if (turn.isRepair || turn.faultCount > 0) return "repair";
    if (/\bbuildScene\b|three\.?js|InstancedMesh|MeshPhysical|\bupdate\s*\(\s*t\s*\)|\banimat(?:e|ed|ion)\b.*\b(3d|scene|diagram|show|how\b)|visual(?:ly)?\s+explain|music\s+video/i.test(prompt)) return "three";
    if (/<!DOCTYPE|single-file|HTML page|localStorage|detail modal|filterable/i.test(prompt)) return "html";
    if (/^\s*(what is|reply with|yes\/no|classify)\b/i.test(prompt) || prompt.length < 80) return "probe";
    if (/\b(function|const|class|write|implement|fix)\b/i.test(prompt)) return "code";
    return "code";
  }

  function estimateDemand(turn) {
    turn = turn || {};
    var kind = classifyDemand(turn);
    var band = DEMAND[kind] || DEMAND.code;
    var byteBand = DEMAND_BYTES[kind] || DEMAND_BYTES.code;
    var bpt = estimateCharsPerToken(turn.tokenizer, kind, turn.model);
    var promptTokens = countTokens(turn.prompt || turn.task || "", turn.tokenizer, kind, turn.model);
    /* Scale token band dynamically when variable subword density is < 3.2 chars/token (e.g. 1.35 B/tok on vocab1024). */
    var minTok = kind === "probe" ? band.min : Math.max(band.min, Math.ceil(byteBand.min / Math.max(0.85, bpt)));
    var maxTok = kind === "probe" ? band.max : Math.max(band.max, Math.ceil(byteBand.max / Math.max(0.85, bpt)));
    if (turn.targetBytes && turn.targetBytes > 0) {
      var reqTok = Math.ceil(Number(turn.targetBytes) / Math.max(0.85, bpt));
      minTok = Math.max(minTok, reqTok);
      maxTok = Math.max(maxTok, reqTok);
    }
    var out = minTok;
    if (kind === "repair" && turn.faultCount) {
      out = clamp(minTok + Math.ceil(((turn.faultCount | 0) * 192) / Math.max(0.85, bpt)), minTok, maxTok);
    } else if (kind === "html" || kind === "three") {
      out = clamp(Math.floor((minTok + maxTok) / 2), minTok, maxTok);
    } else {
      out = maxTok;
    }
    if (turn.effort >= 0.2) {
      /* Thinking tokens are isolated; do not steal from genBudget. */
      turn._wantReasoning = true;
    }
    return {
      kind: kind,
      charsPerToken: bpt,
      targetBytes: Math.round(out * bpt),
      promptTokens: promptTokens,
      genTokens: out,
      reasoningTokens: turn._wantReasoning ? clamp(Math.floor(out * 0.35), 128, 600) : 0,
      preferIR: kind === "ir" || !!turn.preferIR || (kind === "html" || kind === "three") && !!turn.allowIR
    };
  }

  function sampleResources(opts) {
    opts = opts || {};
    var freeMemMB = null, totalMemMB = null, heapFreeMB = null, cpuLoad = null, cores = 1;
    var slotCtx = opts.slotCtx || null, vramFreeMB = opts.vramFreeMB != null ? opts.vramFreeMB : null;

    if (os) {
      try {
        freeMemMB = os.freemem() / (1024 * 1024);
        totalMemMB = os.totalmem() / (1024 * 1024);
        cores = (os.cpus() || []).length || 1;
        if (typeof os.loadavg === "function") {
          var la = os.loadavg();
          /* Windows always returns [0,0,0]; treat that as unknown and fall back. */
          if (la && la.length && !(la[0] === 0 && la[1] === 0 && la[2] === 0)) {
            cpuLoad = la[0] / cores;
          }
        }
      } catch (eOs) { /* ignore */ }
    }
    if (v8 && typeof v8.getHeapStatistics === "function") {
      try {
        var hs = v8.getHeapStatistics();
        heapFreeMB = (hs.heap_size_limit - hs.used_heap_size) / (1024 * 1024);
      } catch (eV8) { /* ignore */ }
    }
    if (freeMemMB == null && typeof performance !== "undefined" && performance.memory) {
      try {
        heapFreeMB = (performance.memory.jsHeapSizeLimit - performance.memory.usedJSHeapSize) / (1024 * 1024);
      } catch (ePerf) { /* ignore */ }
    }
    if (totalMemMB == null && typeof navigator !== "undefined" && navigator.deviceMemory) {
      totalMemMB = navigator.deviceMemory * 1024;
      freeMemMB = totalMemMB * 0.4;
    }

    /* Pressure 0 = abundant, 1 = critical */
    var memPressure = 0;
    if (freeMemMB != null && totalMemMB != null && totalMemMB > 0) {
      var freeFrac = freeMemMB / totalMemMB;
      if (freeFrac < 0.08) memPressure = 1;
      else if (freeFrac < 0.15) memPressure = 0.7;
      else if (freeFrac < 0.25) memPressure = 0.4;
      else memPressure = 0.1;
    }
    if (heapFreeMB != null && heapFreeMB < 64) memPressure = Math.max(memPressure, 0.85);
    else if (heapFreeMB != null && heapFreeMB < 128) memPressure = Math.max(memPressure, 0.5);

    var cpuPressure = 0;
    if (cpuLoad != null) {
      if (cpuLoad > 0.9) cpuPressure = 0.9;
      else if (cpuLoad > 0.7) cpuPressure = 0.5;
      else cpuPressure = 0.1;
    }
    if (opts.decodeTps != null && opts.decodeTps < 8) cpuPressure = Math.max(cpuPressure, 0.6);

    return {
      freeMemMB: freeMemMB,
      totalMemMB: totalMemMB,
      heapFreeMB: heapFreeMB,
      cpuLoad: cpuLoad,
      cores: cores,
      slotCtx: slotCtx,
      vramFreeMB: vramFreeMB,
      memPressure: memPressure,
      cpuPressure: cpuPressure,
      pressure: Math.max(memPressure, cpuPressure * 0.7)
    };
  }

  /* Bytes roughly needed for KV banks: L * loops * CTX * kvDim * 2 (k+v int8) + scales */
  function kvBytesEstimate(model, ctx) {
    if (!model) return ctx * 1024;
    var L = model.L || 2, D = model.D || 64, loops = model.inferenceLoops || model.trainLoops || 1;
    var kvDim = model._kvDim || ((model.meta && model.meta.gqa && model.meta.gqa.kvHeads && model.H)
      ? (((D / model.H) * model.meta.gqa.kvHeads) | 0)
      : D);
    var ropePerTok = model.useRoPE ? ((model.HD || 32) * 4) : 0;
    return L * loops * ctx * (kvDim * 2 + 8) + ctx * ropePerTok;
  }

  /* Maximum context window supported by current live RAM minus the anti-freeze OS reserve buffer. */
  function maxHardwareCtxForModel(model, res) {
    var HARD_CAP = 1048576;
    if (model && model.useRoPE === false) {
      return (model.nominalCtx || model.CTX || 128) | 0;
    }
    res = res || sampleResources({});
    if (res.freeMemMB == null) {
      return (model && model.CTX) ? Math.max(model.CTX, 4096) : 32768;
    }
    var freeBytes = res.freeMemMB * 1024 * 1024;
    var totalBytes = (res.totalMemMB || 0) * 1024 * 1024;
    var MB = 1024 * 1024;
    var reserveBytes = totalBytes > 0
      ? Math.min(2048 * MB, Math.max(512 * MB, Math.round(totalBytes * 0.08)))
      : Math.min(2048 * MB, Math.max(64 * MB, Math.floor(freeBytes * 0.15)));
    if (freeBytes <= reserveBytes + 64 * MB) {
      reserveBytes = Math.max(16 * MB, Math.floor(freeBytes * 0.20));
    }
    var usableBytes = Math.max(16 * MB, freeBytes - reserveBytes);
    var perTok = Math.max(64, kvBytesEstimate(model, 1));
    var fit = Math.floor(usableBytes / perTok);
    if (fit >= HARD_CAP) return HARD_CAP;
    return Math.max(256, Math.min(HARD_CAP, (fit >> 6) << 6));
  }

  function planTurn(turn, opts) {
    opts = opts || {};
    turn = turn || {};
    var demand = estimateDemand(turn);
    var res = sampleResources(opts);
    var model = turn.model || opts.model || null;
    var nominalCtx = (model && model.nominalCtx) || (model && model.CTX) || opts.nominalCtx || 384;
    var minCtx = opts.minCtx || 256;
    var hwMax = maxHardwareCtxForModel(model, res);
    var maxCtx = opts.maxCtx ? opts.maxCtx : Math.max(hwMax, (model && model.CTX) || nominalCtx);
    if (res.slotCtx) maxCtx = Math.min(maxCtx, res.slotCtx);
    maxCtx = Math.min(maxCtx, hwMax);
    if (maxCtx < minCtx) maxCtx = minCtx;

    var want = opts.maximizeWindow === false
      ? (demand.promptTokens + demand.genTokens + demand.reasoningTokens + 8)
      : maxCtx;
    var targetCtx = clamp(want, minCtx, maxCtx);

    /* Under critical/high system pressure: protect desktop/OS from freezing while keeping safe headroom. */
    if (res.pressure >= 0.85) {
      targetCtx = Math.min(targetCtx, Math.max(minCtx, nominalCtx, 1024));
      demand.preferIR = true;
      demand.genTokens = Math.min(demand.genTokens, DEMAND.ir.max);
    } else if (res.pressure >= 0.65) {
      targetCtx = Math.min(targetCtx, Math.max(minCtx, hwMax >> 1));
    }

    /* Anti-freeze RAM ceiling check: never let KV exceed usableBytes (free RAM minus OS reserve). */
    if (res.freeMemMB != null && model) {
      var MB2 = 1024 * 1024;
      var freeB = res.freeMemMB * MB2;
      var totB = (res.totalMemMB || 0) * MB2;
      var resB = totB > 0
        ? Math.min(2048 * MB2, Math.max(512 * MB2, Math.round(totB * 0.08)))
        : Math.floor(freeB * 0.15);
      if (freeB <= resB + 64 * MB2) resB = Math.max(16 * MB2, Math.floor(freeB * 0.20));
      var budgetBytes = Math.max(16 * MB2, freeB - resB);
      while (targetCtx > minCtx && kvBytesEstimate(model, targetCtx) > budgetBytes) {
        targetCtx = Math.max(minCtx, Math.floor(targetCtx * 0.75));
      }
    }

    /* Split: keep enough for prompt; rest for generation.
       Coding/html/three/ir/repair need a large prompt charBudget so Roy3ChatClient
       never collapses the task contract the way probe (112 chars) did. */
    var promptFloor = 32;
    if (demand.kind === "html" || demand.kind === "three") promptFloor = 256;
    else if (demand.kind === "code" || demand.kind === "repair" || demand.kind === "ir") promptFloor = 160;
    var promptBudget = clamp(Math.max(demand.promptTokens + 16, promptFloor), promptFloor, Math.floor(targetCtx * 0.55));
    var reasoningBudget = demand.reasoningTokens;
    var genBudget = clamp(targetCtx - promptBudget - reasoningBudget - 4, 16, demand.genTokens);
    if (demand.preferIR && genBudget < DEMAND.ir.min) {
      genBudget = Math.min(DEMAND.ir.max, Math.max(genBudget, DEMAND.ir.min));
    }

    var charsPerTok = demand.charsPerToken || estimateCharsPerToken(turn.tokenizer, demand.kind, model);
    var charBudget = Math.max(64, Math.round((promptBudget | 0) * charsPerTok));
    if (demand.kind !== "probe") charBudget = Math.max(charBudget, 512);

    /* RoPE-native compositional windowing (ON BY DEFAULT):
       Keep active RoPE positions inside nominalCtx (e.g. 0..2047) with pinned KV sinks
       and decompose multi-thousand / 1M-token artifacts into RoPE-native zones automatically. */
    var ropeNative = opts.ropeNative !== false && turn.ropeNative !== false;
    var ropeManifold = Math.max(256, (model && model.nominalCtx) || opts.nominalCtx || 2048);
    var sinkTokens = opts.sinkTokens !== undefined ? (opts.sinkTokens | 0) : 64;
    var zoneTokenCap = Math.max(128, ropeManifold - sinkTokens - Math.min(256, promptFloor));
    var totalWantGen = demand.genTokens | 0;
    var compositionalZones = (ropeNative && totalWantGen > zoneTokenCap)
      ? Math.ceil(totalWantGen / zoneTokenCap)
      : 1;
    var activeZoneGenBudget = (ropeNative && compositionalZones > 1)
      ? Math.min(genBudget, zoneTokenCap)
      : genBudget;

    return {
      targetCtx: targetCtx | 0,
      promptBudget: promptBudget | 0,
      genBudget: genBudget | 0,
      totalGenTokensWanted: totalWantGen,
      activeZoneGenBudget: activeZoneGenBudget | 0,
      compositionalZones: compositionalZones | 0,
      zoneMode: compositionalZones > 1,
      ropeNative: ropeNative,
      ropeManifoldCtx: ropeManifold | 0,
      sinkTokens: sinkTokens | 0,
      syntaxGateEos: opts.syntaxGateEos !== false && demand.kind !== "probe",
      charsPerToken: charsPerTok,
      reasoningBudget: reasoningBudget | 0,
      charBudget: charBudget,
      preferIR: !!demand.preferIR,
      demandKind: demand.kind,
      promptTokens: demand.promptTokens,
      freeMemMB: res.freeMemMB,
      heapFreeMB: res.heapFreeMB,
      pressure: res.pressure,
      maxLoops: res.pressure >= 0.7 ? 1 : (res.pressure >= 0.4 ? 2 : 4),
      resources: res
    };
  }

  /* Mid-decode: grow genBudget if syntax still open and headroom remains. */
  function stepUpBudget(plan, syntaxDepth, opts) {
    if (!plan || !(syntaxDepth > 0)) return plan;
    var res = sampleResources(opts || {});
    if (res.pressure >= 0.75) return plan;
    var bump = clamp(128 + syntaxDepth * 32, 128, 512);
    var next = {};
    var k;
    for (k in plan) if (Object.prototype.hasOwnProperty.call(plan, k)) next[k] = plan[k];
    next.genBudget = (plan.genBudget | 0) + bump;
    next.targetCtx = Math.max(plan.targetCtx | 0, (plan.promptBudget | 0) + next.genBudget + (plan.reasoningBudget | 0) + 8);
    next.steppedUp = true;
    return next;
  }

  function EvelynTokenGovernor(opts) {
    this.opts = opts || {};
    this.lastPlan = null;
  }

  EvelynTokenGovernor.prototype.sampleResources = function () {
    return sampleResources(this.opts);
  };

  EvelynTokenGovernor.prototype.estimateDemand = function (turn) {
    return estimateDemand(turn);
  };

  EvelynTokenGovernor.prototype.planTurn = function (turn) {
    this.lastPlan = planTurn(turn, this.opts);
    return this.lastPlan;
  };

  EvelynTokenGovernor.prototype.stepUp = function (syntaxDepth) {
    this.lastPlan = stepUpBudget(this.lastPlan, syntaxDepth, this.opts);
    return this.lastPlan;
  };

  var API = {
    EvelynTokenGovernor: EvelynTokenGovernor,
    estimateDemand: estimateDemand,
    estimateCharsPerToken: estimateCharsPerToken,
    measureSyntaxState: measureSyntaxState,
    shouldSuppressEos: shouldSuppressEos,
    sampleResources: sampleResources,
    planTurn: planTurn,
    stepUpBudget: stepUpBudget,
    classifyDemand: classifyDemand,
    countTokens: countTokens,
    kvBytesEstimate: kvBytesEstimate,
    maxHardwareCtxForModel: maxHardwareCtxForModel,
    DEMAND: DEMAND,
    DEMAND_BYTES: DEMAND_BYTES
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTokenGovernor = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
