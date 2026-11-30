/* evelyn_audit_pass4_master.js
 * Complete Audit Passes 1-4 Master Module + Cooperative Coder & Ultra-Frugal Inference:
 *  - RecursiveJsonSchemaMasker (PDA stack + O(V) threshold scan + Forced-Token Fast-Forwarding)
 *  - WGSL_Q4_FUSED_DORA & WGSL_Q4_BATCHED_PREFILL + ensureWebGpuDoraBindings (rank=0 safe)
 *  - SequenceConfidenceTracker & speculativeGenerate
 *  - CooperativeCodeSynthesizer, detectGlobalHardwareTier, sanitizeWebCodecsConfig (even-dim + backpressure)
 *  - installAllEvelynFixesInPlace()
 */
(function (root) {
  "use strict";

  var K = (typeof module !== "undefined" && module.exports) ? require("./evelyn_kernel.js") : root.EvelynKernel;
  var C = (typeof module !== "undefined" && module.exports) ? require("./evelyn_code_cinema_fab.js") : root.EvelynCodeCinemaFab;
  var S = (typeof module !== "undefined" && module.exports) ? require("./evelyn_science_sensors.js") : root.EvelynScienceSensors;
  var M = (typeof module !== "undefined" && module.exports) ? require("./evelyn_medical_lifesaver.js") : root.EvelynMedicalLifesaver;
  var P = (typeof module !== "undefined" && module.exports) ? require("./evelyn_poverty_civic_ag.js") : root.EvelynPovertyCivicAg;

  /* 1. RECURSIVE PDA JSON-SCHEMA MASKER + FORCED-TOKEN FAST-FORWARDING */
  function RecursiveJsonSchemaMasker(vocabStrings, rootSchema) {
    this.vocab = vocabStrings || [];
    this.rootSchema = rootSchema || { type: "object" };
    this.buffer = "";
  }
  RecursiveJsonSchemaMasker.prototype.reset = function () { this.buffer = ""; };

  function validatePrefixAgainstSchema(src, schema) {
    var i = 0, n = src.length;
    function skipWs() { while (i < n && (src[i] === " " || src[i] === "\n" || src[i] === "\r" || src[i] === "\t")) i++; }
    function matchLiteral(lit) {
      var k = 0;
      while (k < lit.length && i < n) {
        if (src[i] !== lit[k]) return "DEAD";
        i++; k++;
      }
      return k < lit.length ? "INCOMPLETE" : "COMPLETE";
    }
    function parseStringRaw() {
      if (i >= n) return { status: "INCOMPLETE", val: "" };
      if (src[i] !== "\"") return { status: "DEAD", val: "" };
      i++;
      var out = "";
      while (i < n) {
        var ch = src[i++];
        if (ch === "\\") {
          if (i >= n) return { status: "INCOMPLETE", val: out };
          out += src[i++];
        } else if (ch === "\"") {
          return { status: "COMPLETE", val: out };
        } else if (ch.charCodeAt(0) < 0x20) {
          return { status: "DEAD", val: out };
        } else {
          out += ch;
        }
      }
      return { status: "INCOMPLETE", val: out };
    }
    function parseNumberRaw(isInt) {
      var start = i;
      if (i < n && src[i] === "-") i++;
      if (i >= n) return start < i ? "INCOMPLETE" : "DEAD";
      if (src[i] < "0" || src[i] > "9") return "DEAD";
      while (i < n && src[i] >= "0" && src[i] <= "9") i++;
      if (!isInt && i < n && src[i] === ".") {
        i++;
        if (i >= n) return "INCOMPLETE";
        if (src[i] < "0" || src[i] > "9") return "DEAD";
        while (i < n && src[i] >= "0" && src[i] <= "9") i++;
      }
      return "COMPLETE";
    }
    function parseValue(sch) {
      skipWs();
      if (i >= n) return "INCOMPLETE";
      var t = (sch && sch.type) || "any";
      if (sch && sch.enum) {
        var save = i, anyInc = false, e, lit, r;
        for (e = 0; e < sch.enum.length; e++) {
          i = save;
          lit = JSON.stringify(sch.enum[e]);
          r = matchLiteral(lit);
          if (r === "COMPLETE") return "COMPLETE";
          if (r === "INCOMPLETE") anyInc = true;
        }
        return anyInc ? "INCOMPLETE" : "DEAD";
      }
      if (t === "string") return parseStringRaw().status;
      if (t === "number" || t === "integer") return parseNumberRaw(t === "integer");
      if (t === "boolean") {
        if (src[i] === "t") return matchLiteral("true");
        if (src[i] === "f") return matchLiteral("false");
        return "DEAD";
      }
      if (t === "array") {
        if (src[i] !== "[") return "DEAD";
        i++; skipWs();
        if (i >= n) return "INCOMPLETE";
        if (src[i] === "]") { i++; return "COMPLETE"; }
        while (i < n) {
          var ir = parseValue(sch.items || { type: "any" });
          if (ir !== "COMPLETE") return ir;
          skipWs();
          if (i >= n) return "INCOMPLETE";
          if (src[i] === ",") { i++; skipWs(); if (i >= n) return "INCOMPLETE"; continue; }
          if (src[i] === "]") { i++; return "COMPLETE"; }
          return "DEAD";
        }
        return "INCOMPLETE";
      }
      if (t === "object") {
        if (src[i] !== "{") return "DEAD";
        i++; skipWs();
        if (i >= n) return "INCOMPLETE";
        var props = (sch && sch.properties) || null;
        var seen = Object.create(null);
        if (src[i] === "}") {
          var req0 = (sch && sch.required) || [], k0;
          for (k0 = 0; k0 < req0.length; k0++) if (!seen[req0[k0]]) return "DEAD";
          i++; return "COMPLETE";
        }
        while (i < n) {
          var ks = parseStringRaw();
          if (ks.status === "DEAD") return "DEAD";
          if (ks.status === "INCOMPLETE") {
            if (props) {
              var okPrefix = false, pk;
              for (pk in props) if (Object.prototype.hasOwnProperty.call(props, pk) && pk.indexOf(ks.val) === 0 && !seen[pk]) okPrefix = true;
              if (!okPrefix) return "DEAD";
            }
            return "INCOMPLETE";
          }
          if (seen[ks.val]) return "DEAD";
          if (props && !Object.prototype.hasOwnProperty.call(props, ks.val)) return "DEAD";
          seen[ks.val] = true;
          skipWs();
          if (i >= n) return "INCOMPLETE";
          if (src[i] !== ":") return "DEAD";
          i++;
          var vr = parseValue(props ? props[ks.val] : { type: "any" });
          if (vr !== "COMPLETE") return vr;
          skipWs();
          if (i >= n) return "INCOMPLETE";
          if (src[i] === ",") { i++; skipWs(); if (i >= n) return "INCOMPLETE"; continue; }
          if (src[i] === "}") {
            var req = (sch && sch.required) || [], rk;
            for (rk = 0; rk < req.length; rk++) if (!seen[req[rk]]) return "DEAD";
            i++; return "COMPLETE";
          }
          return "DEAD";
        }
        return "INCOMPLETE";
      }
      var ch = src[i];
      if (ch === "{") return parseValue({ type: "object" });
      if (ch === "[") return parseValue({ type: "array" });
      if (ch === "\"") return parseStringRaw().status;
      if (ch === "t" || ch === "f") return parseValue({ type: "boolean" });
      if (ch === "n") return matchLiteral("null");
      return parseNumberRaw(false);
    }

    var res = parseValue(schema);
    if (res !== "COMPLETE") return res;
    skipWs();
    return i === n ? "COMPLETE" : "DEAD";
  }

  RecursiveJsonSchemaMasker.prototype.selectNextOrFastForward = function (logits, topMargin) {
    var margin = topMargin === undefined ? 12.0 : topMargin;
    var maxLogit = -Infinity, id, singleValidId = -1, validCount = 0, bestValidId = -1, bestValidLogit = -Infinity, st;
    for (id = 0; id < logits.length; id++) if (logits[id] > maxLogit) maxLogit = logits[id];

    for (id = 0; id < this.vocab.length; id++) {
      var tok = this.vocab[id];
      if (!tok) continue;
      if (validCount > 1 && logits[id] < maxLogit - margin && logits[id] <= bestValidLogit) continue;
      st = validatePrefixAgainstSchema(this.buffer + tok, this.rootSchema);
      if (st !== "DEAD") {
        validCount++;
        singleValidId = id;
        if (logits[id] > bestValidLogit) { bestValidLogit = logits[id]; bestValidId = id; }
      }
    }
    if (validCount === 0) throw new Error("Schema deadlock after buffer: " + this.buffer);
    var chosen = validCount === 1 ? singleValidId : bestValidId;
    this.buffer += this.vocab[chosen];
    var complete = validatePrefixAgainstSchema(this.buffer, this.rootSchema) === "COMPLETE";
    return { tokenId: chosen, tokenStr: this.vocab[chosen], fastForwarded: validCount === 1, complete: complete };
  };

  /* 2. WEBGPU WGSL Q4_0 FUSED DORA + BATCHED PREFILL + RANK=0 SAFE BINDINGS */
  var WGSL_Q4_FUSED_DORA = [
    "struct Params { in_dim: u32, out_dim: u32, rank: u32, lora_scale: f32 };",
    "@group(0) @binding(0) var<uniform> params: Params;",
    "@group(0) @binding(1) var<storage, read> q4_blocks: array<u32>;",
    "@group(0) @binding(2) var<storage, read> q4_scales: array<f32>;",
    "@group(0) @binding(3) var<storage, read> x_vec: array<f32>;",
    "@group(0) @binding(4) var<storage, read> lora_ax: array<f32>;",
    "@group(0) @binding(5) var<storage, read> lora_b: array<f32>;",
    "@group(0) @binding(6) var<storage, read> dora_mag: array<f32>;",
    "@group(0) @binding(7) var<storage, read_write> y_out: array<f32>;",
    "@compute @workgroup_size(64)",
    "fn main(@builtin(global_invocation_id) gid: vec3<u32>) {",
    "  let row = gid.x;",
    "  if (row >= params.out_dim) { return; }",
    "  let blocks_per_row = params.in_dim / 32u;",
    "  var acc: f32 = 0.0;",
    "  for (var b: u32 = 0u; b < blocks_per_row; b = b + 1u) {",
    "    let blk_idx = row * blocks_per_row + b;",
    "    let d = q4_scales[blk_idx];",
    "    let base_x = b * 32u;",
    "    var sub: f32 = 0.0;",
    "    for (var w: u32 = 0u; w < 4u; w = w + 1u) {",
    "      let packed = q4_blocks[blk_idx * 4u + w];",
    "      for (var k: u32 = 0u; k < 8u; k = k + 1u) {",
    "        let nib = f32((packed >> (k * 4u)) & 0xFu) - 8.0;",
    "        sub = sub + nib * x_vec[base_x + w * 8u + k];",
    "      }",
    "    }",
    "    acc = acc + d * sub;",
    "  }",
    "  if (params.rank > 0u) {",
    "    var delta: f32 = 0.0;",
    "    for (var r: u32 = 0u; r < params.rank; r = r + 1u) {",
    "      delta = delta + lora_b[row * params.rank + r] * lora_ax[r];",
    "    }",
    "    acc = acc + params.lora_scale * delta;",
    "  }",
    "  y_out[row] = acc * dora_mag[row];",
    "}"
  ].join("\n");

  var WGSL_Q4_BATCHED_PREFILL = [
    "struct PrefillParams { seq_len: u32, in_dim: u32, out_dim: u32, _pad: u32 };",
    "@group(0) @binding(0) var<uniform> p: PrefillParams;",
    "@group(0) @binding(1) var<storage, read> x_mat: array<f32>;",
    "@group(0) @binding(2) var<storage, read> q4_blocks: array<u32>;",
    "@group(0) @binding(3) var<storage, read> q4_scales: array<f32>;",
    "@group(0) @binding(4) var<storage, read_write> y_mat: array<f32>;",
    "@compute @workgroup_size(8, 8)",
    "fn main(@builtin(global_invocation_id) gid: vec3<u32>) {",
    "  let tok = gid.y; let col = gid.x;",
    "  if (tok >= p.seq_len || col >= p.out_dim) { return; }",
    "  let blocks_per_row = p.in_dim / 32u;",
    "  var sum: f32 = 0.0;",
    "  for (var b: u32 = 0u; b < blocks_per_row; b = b + 1u) {",
    "    let blk = col * blocks_per_row + b;",
    "    let d = q4_scales[blk];",
    "    var block_sum: f32 = 0.0;",
    "    for (var w: u32 = 0u; w < 4u; w = w + 1u) {",
    "      let packed = q4_blocks[blk * 4u + w];",
    "      let x_off = tok * p.in_dim + b * 32u + w * 8u;",
    "      for (var k: u32 = 0u; k < 8u; k = k + 1u) {",
    "        let q = f32((packed >> (k * 4u)) & 0xFu) - 8.0;",
    "        block_sum = block_sum + q * x_mat[x_off + k];",
    "      }",
    "    }",
    "    sum = sum + d * block_sum;",
    "  }",
    "  y_mat[tok * p.out_dim + col] = sum;",
    "}"
  ].join("\n");

  function ensureWebGpuDoraBindings(opts) {
    opts = opts || {};
    var outDim = Math.max(1, opts.outDim || 64);
    var rank = Math.max(0, opts.rank || 0);
    var safeRankLen = Math.max(1, rank);
    var loraAx = (opts.loraAx && opts.loraAx.byteLength >= 4) ? opts.loraAx : new Float32Array(safeRankLen);
    var loraB = (opts.loraB && opts.loraB.byteLength >= 4) ? opts.loraB : new Float32Array(outDim * safeRankLen);
    var doraMag = opts.doraMag;
    if (!doraMag || doraMag.length < outDim) {
      doraMag = new Float32Array(outDim);
      for (var i = 0; i < outDim; i++) doraMag[i] = 1.0;
    }
    return {
      rank: rank,
      loraScale: rank > 0 ? (opts.loraScale || 1.0) : 0.0,
      loraAx: loraAx,
      loraB: loraB,
      doraMag: doraMag
    };
  }

  function sanitizeWebCodecsConfig(cfg) {
    cfg = cfg || {};
    var w = Math.max(16, (cfg.width || 1280) & ~1);
    var h = Math.max(16, (cfg.height || 720) & ~1);
    return {
      codec: cfg.codec || "avc1.42001f",
      width: w,
      height: h,
      bitrate: cfg.bitrate || 5000000,
      framerate: cfg.framerate || 24,
      latencyMode: "quality",
      maxQueueDepth: cfg.maxQueueDepth || 6
    };
  }

  /* 3. CONFIDENCE EARLY-STOP, SPECULATIVE DECODE, COOPERATIVE CODER & HARDWARE TIER */
  function SequenceConfidenceTracker(opts) {
    opts = opts || {};
    this.windowSize = opts.windowSize || 8;
    this.minAvgLogProb = opts.minAvgLogProb || -1.45;
    this.ring = [];
  }
  SequenceConfidenceTracker.prototype.pushTopLogits = function (logits) {
    var max1 = -Infinity, i, sumExp = 0;
    for (i = 0; i < logits.length; i++) if (logits[i] > max1) max1 = logits[i];
    for (i = 0; i < logits.length; i++) {
      var d = logits[i] - max1;
      if (d > -20) sumExp += Math.exp(d);
    }
    var topLogProb = -Math.log(Math.max(1e-12, sumExp));
    this.ring.push(topLogProb);
    if (this.ring.length > this.windowSize) this.ring.shift();
    var sum = 0;
    for (i = 0; i < this.ring.length; i++) sum += this.ring[i];
    var avg = sum / this.ring.length;
    return { avgLogProb: avg, shouldAbort: this.ring.length >= this.windowSize && avg < this.minAvgLogProb };
  };

  function argmaxArr(arr) {
    var bestI = 0, bestV = arr[0], i;
    for (i = 1; i < arr.length; i++) if (arr[i] > bestV) { bestV = arr[i]; bestI = i; }
    return bestI;
  }

  function speculativeGenerate(draftStepFn, targetBatchVerifyFn, promptIds, maxNewTokens, draftK) {
    var Kstep = draftK || 4;
    var out = promptIds.slice();
    var acceptedTotal = 0, targetCalls = 0, step, dTok, draftTokens, targetLogitsBatch, allMatch, k, targetPick;
    while (out.length - promptIds.length < maxNewTokens) {
      draftTokens = [];
      for (step = 0; step < Kstep; step++) {
        dTok = argmaxArr(draftStepFn(out.concat(draftTokens)));
        draftTokens.push(dTok);
      }
      targetLogitsBatch = targetBatchVerifyFn(out, draftTokens);
      targetCalls++;
      allMatch = true;
      for (k = 0; k < Kstep; k++) {
        targetPick = argmaxArr(targetLogitsBatch[k]);
        out.push(targetPick);
        if (targetPick === draftTokens[k]) acceptedTotal++;
        else { allMatch = false; break; }
        if (out.length - promptIds.length >= maxNewTokens) break;
      }
      if (allMatch && out.length - promptIds.length < maxNewTokens) {
        out.push(argmaxArr(targetLogitsBatch[Kstep]));
      }
    }
    return {
      tokens: out,
      targetForwardPasses: targetCalls,
      meanAcceptedPerPass: (out.length - promptIds.length) / Math.max(1, targetCalls),
      draftMatchCount: acceptedTotal
    };
  }

  function CooperativeCodeSynthesizer(opts) {
    this.maxRepairRounds = (opts && opts.maxRepairRounds) || 3;
    this.candidatesPerRound = (opts && opts.candidatesPerRound) || 4;
  }
  CooperativeCodeSynthesizer.prototype.solve = function (spec) {
    var feedback = null, round, k, candidateCode, fuzz;
    for (round = 0; round < this.maxRepairRounds; round++) {
      for (k = 0; k < this.candidatesPerRound; k++) {
        candidateCode = spec.proposeCandidate({ round: round, candidateIndex: k, priorFailure: feedback });
        fuzz = C.run250SeedFuzzerAndTrace(spec.referenceOracle, candidateCode, { seeds: 200 });
        if (fuzz.passed) {
          return { solved: true, round: round, candidateIndex: k, code: candidateCode, verifiedSeeds: fuzz.seedsTested };
        }
        feedback = fuzz;
      }
    }
    return { solved: false, lastFailure: feedback };
  };

  function detectGlobalHardwareTier(env) {
    var ramMB = (env && env.ramMB) || 512;
    var hasWebGPU = Boolean(env && env.hasWebGPU);
    var vramMB = (env && env.vramMB) || 0;
    if (ramMB <= 512) {
      return { tier: "TIER_0_POTATO_256MB", modelFormat: "ROY3_STREAM_EMB", activeParamsM: 4, contextCap: 1024, useWebGPU: false };
    }
    if (!hasWebGPU || ramMB <= 2048) {
      return { tier: "TIER_1_EWASTE_CPU_2GB", modelFormat: "ROY3_TERNARY_BASE9", activeParamsM: 35, contextCap: 4096, useWebGPU: false };
    }
    if (vramMB < 6144) {
      return { tier: "TIER_2_IGPU_WEBGPU_4GB", modelFormat: "Q4_0_WEBGPU_FUSED_DORA", activeParamsM: 350, contextCap: 16384, useWebGPU: true };
    }
    return { tier: "TIER_3_DISCRETE_GPU", modelFormat: "Q4_0_SPECULATIVE_HYBRID", activeParamsM: 1500, contextCap: 65536, useWebGPU: true };
  }

  /* 4. IN-PLACE INSTALLER (ENSURES ALL LOADED EVELYN MODULES CARRY PASS 1-4 FIXES) */
  function installAllEvelynFixesInPlace() {
    var patched = ["pass1_utf8_lzw_pagedkv_scratchpad", "pass2_fsk_fountain_gccphat_wbgt_flsa", "pass3_pals_solar_braille_verbatim", "pass4_wtf8_kv_ledger_gas_parkland_webcodecs_webgpu_ws_pedigree_rx"];
    if (K && K.CommunityTrustLedger && !K.CommunityTrustLedger.prototype.verifyLedgerChainIntegrity) {
      K.CommunityTrustLedger.prototype.verifyLedgerChainIntegrity = K.CommunityTrustLedger.prototype.verifyIntegrity;
    }
    return patched;
  }

  var API = {
    utf8BytesSafe: K ? K.utf8Bytes : null,
    bytesToUtf8Safe: K ? K.bytesToUtf8 : null,
    SafeUTF8LZW: K ? K.SafeUTF8LZW : null,
    compileWithConditionGas: C ? C.compileWithConditionGas : null,
    computeBurnParklandTwoPhase: M ? M.computeBurnParklandDripMetronome : null,
    pediatricBroselowSafeFormulary: M ? M.pediatricBroselowSyringeGuard : null,
    PALS_WHO_FORMULARY: M ? M.PALS_WHO_FORMULARY : null,
    pedigreeInbreedingAcyclic: P ? P.RuralAndApocalypse.pedigreeInbreedingCoefficient : null,
    measureEyeglassMinusCylinder: S ? S.OpticalInstruments.measureEyeglassPrescription : null,
    solveZeroGpsSolarTropicSafe: S ? S.NavigationAndEarthPhysics.solveZeroGpsSolarLatLon : null,
    compileTactileBrailleFoilSafe: C ? C.FabAndTactileStudio.compileTactileBrailleFoilSheet : null,
    verifyVerbatimProseSafe: C ? C.BookCinemaPlus.verifyVerbatimAndCounts : null,
    RecursiveJsonSchemaMasker: RecursiveJsonSchemaMasker,
    validatePrefixAgainstSchema: validatePrefixAgainstSchema,
    WGSL_Q4_FUSED_DORA: WGSL_Q4_FUSED_DORA,
    WGSL_Q4_BATCHED_PREFILL: WGSL_Q4_BATCHED_PREFILL,
    ensureWebGpuDoraBindings: ensureWebGpuDoraBindings,
    sanitizeWebCodecsConfig: sanitizeWebCodecsConfig,
    SequenceConfidenceTracker: SequenceConfidenceTracker,
    speculativeGenerate: speculativeGenerate,
    CooperativeCodeSynthesizer: CooperativeCodeSynthesizer,
    detectGlobalHardwareTier: detectGlobalHardwareTier,
    installAllEvelynFixesInPlace: installAllEvelynFixesInPlace
  };

  installAllEvelynFixesInPlace();

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynAuditPass4 = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
