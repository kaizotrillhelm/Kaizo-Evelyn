/* evelyn_infer_engine.js - Missing Inference Infra Core for Evelyn:
     1. kvAndRooflineMath(modelCfg, hwCfg): exact KV bytes/tok, max concurrency, AI, ridge point, MFU
     2. PagedKVManager: PagedAttention fixed-size block allocator, CoW shared prefixes, 3-tier offload
     3. ContinuousChunkedScheduler: token-level continuous batching + chunked prefill interleaving
     4. modelDisaggregatedPD: Stage 9 Prefill/Decode pool ratio & RDMA/PCIe KV-transfer budget
   Hardened: logical block IDs are distinct from physical hot-slot capacity so Hot->Warm->Cold
   eviction, promotion, CoW prefix hits and OOM preemption never collide or leak slots.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Core = null;
  try { Core = isNode ? require("./evelyn_core.js") : root.Evelyn; } catch (e0) { Core = null; }

  /* ======================================================================
     1. STAGE 3 & 8: KV CACHE MATH & ROOFLINE ANALYZER
     ====================================================================== */
  function kvAndRooflineMath(model, hw) {
    /* model: { paramsB, layers, kvHeads, headDim, weightBytes (2=FP16,1=INT8,0.5=INT4), kvBytes, seqLen, batchSize }
       hw:    { vramGB, bandwidthGBs, peakTflops, overheadGB } */
    model = model || {};
    hw = hw || {};
    var L = model.layers || 32, Hkv = model.kvHeads || 8, hd = model.headDim || 128;
    var wB = model.weightBytes !== undefined ? model.weightBytes : 2;
    var kB = model.kvBytes !== undefined ? model.kvBytes : wB;
    var seq = model.seqLen || 8192, B = model.batchSize || 1;

    var kvBytesPerTok = 2 * L * Hkv * hd * kB;
    var weightGB = (model.paramsB || 8) * wB;
    var kvPerUserGB = (kvBytesPerTok * seq) / 1073741824;
    var availKvGB = Math.max(0, (hw.vramGB || 24) - weightGB - (hw.overheadGB !== undefined ? hw.overheadGB : 2.0));
    var maxConcurrentUsers = kvPerUserGB > 0 ? Math.floor(availKvGB / kvPerUserGB) : 0;

    /* Roofline: FLOPs/tok ~= 2 * params; Bytes/step ~= weightBytes + B * kvPerUserBytes.
       Optional hw.sustainedTflops or hw.sustainedDerate (e.g. 0.758 on power-capped H100 vs ~0.99 on RTX 4090)
       separates marketed Tensor Core clock specs from real sustained matmul TFLOPS. */
    var paperTflops = hw.peakTflops || 330;
    var effTflops = hw.sustainedTflops !== undefined
      ? hw.sustainedTflops
      : paperTflops * (hw.sustainedDerate !== undefined ? hw.sustainedDerate : 1.0);
    var peakFlops = effTflops * 1e12;
    var bwBytesS = (hw.bandwidthGBs || 1000) * 1e9;
    var ridgePoint = peakFlops / Math.max(1, bwBytesS);
    var decodeAI = (2 * B) / Math.max(0.125, wB);
    var decodeBound = decodeAI < ridgePoint ? "memory_bandwidth_bound" : "compute_bound";

    var bytesPerDecodeStep = weightGB * 1e9 + B * kvPerUserGB * 1e9;
    var memCeilingTokS = (bwBytesS / Math.max(1, bytesPerDecodeStep)) * B;
    var compCeilingTokS = peakFlops / Math.max(1, 2 * (model.paramsB || 8) * 1e9);
    var theoreticalTokS = Math.min(memCeilingTokS, compCeilingTokS);
    var achievedMfu = theoreticalTokS / Math.max(1, compCeilingTokS);

    return {
      kvBytesPerTok: kvBytesPerTok,
      kvKiBPerTok: Number((kvBytesPerTok / 1024).toFixed(3)),
      weightGB: Number(weightGB.toFixed(2)),
      kvPerUserGB: Number(kvPerUserGB.toFixed(3)),
      availKvGB: Number(availKvGB.toFixed(2)),
      maxConcurrentUsers: maxConcurrentUsers,
      effectiveTflops: Number(effTflops.toFixed(1)),
      ridgePointFlopsPerByte: Number(ridgePoint.toFixed(1)),
      decodeArithmeticIntensity: Number(decodeAI.toFixed(2)),
      bottleneck: decodeBound,
      theoreticalBatchTokS: Number(theoreticalTokS.toFixed(1)),
      theoreticalPerUserTokS: Number((theoreticalTokS / Math.max(1, B)).toFixed(1)),
      theoreticalMfu: Number((achievedMfu * 100).toFixed(2))
    };
  }

  /* ======================================================================
     1b. SUSTAINED FLOPS/$ PROFILES & PREFILL / EMBEDDING ECONOMICS
         Models single-forward-pass embeddings (Qwen3-Embedding [EOS], skipLmHead=true)
         and long-context agentic prefills:
         - Exact dense Transformer layer FLOPs (linear MLP/QKV/O vs O(S^2) attention share)
         - Sustained matmul TFLOPS power-throttling derate (H100 989 -> 750 vs RTX 4090 ~165)
         - Compute-bound saturation: why large batches hurt per-user latency for tiny tok/s gains
         - Real FLOPS/$ and $/1M tokens across cloud GPUs
     ====================================================================== */
  var GPU_FLOPS_PROFILES = {
    h100_sxm:           { id: "h100_sxm",           name: "NVIDIA H100 SXM5 80GB",                    vramGB: 80,  bandwidthGBs: 3350, peakTflops: 989,  sustainedTflops: 750,  costPerHourUSD: 2.00 },
    a100_sxm:           { id: "a100_sxm",           name: "NVIDIA A100 SXM 80GB",                     vramGB: 80,  bandwidthGBs: 2039, peakTflops: 312,  sustainedTflops: 260,  costPerHourUSD: 1.40 },
    rtx_4090:           { id: "rtx_4090",           name: "NVIDIA RTX 4090 24GB",                     vramGB: 24,  bandwidthGBs: 1008, peakTflops: 165.2,sustainedTflops: 165,  costPerHourUSD: 0.37 },
    rtx_3090:           { id: "rtx_3090",           name: "NVIDIA RTX 3090 24GB",                     vramGB: 24,  bandwidthGBs: 936,  peakTflops: 71,   sustainedTflops: 70,   costPerHourUSD: 0.22 },
    b300_sxm:           { id: "b300_sxm",           name: "NVIDIA B300 SXM 288GB",                    vramGB: 288, bandwidthGBs: 8000, peakTflops: 2250, sustainedTflops: 1750, costPerHourUSD: 3.50 },
    ascend_960_wow4096: { id: "ascend_960_wow4096", name: "Ascend 960DT (4096-DQ 64-Ch WoW HBM)",     vramGB: 288, bandwidthGBs: 9600, peakTflops: 1600, sustainedTflops: 1280, costPerHourUSD: 2.40 }
  };

  function prefillAndEmbeddingMath(model, hw) {
    /* model: { paramsB, layers, hiddenSize, intermediateSize, attnHeads, kvHeads, vocabSize,
                weightBytes, seqLen, batchSize, isEmbedding (or skipLmHead), utilization }
       hw:    GPU_FLOPS_PROFILES entry or { vramGB, bandwidthGBs, peakTflops, sustainedTflops,
                sustainedDerate, kernelEfficiency, costPerHourUSD, demandDutyCycle } */
    model = model || {};
    hw = (typeof hw === "string" && GPU_FLOPS_PROFILES[hw]) ? GPU_FLOPS_PROFILES[hw] : (hw || GPU_FLOPS_PROFILES.rtx_4090);

    var L = model.layers || 36;
    var d = model.hiddenSize || 4096;
    var Hq = model.attnHeads || 32;
    var S = model.seqLen || 1024;
    var B = Math.max(1, model.batchSize || 1);
    var wB = model.weightBytes !== undefined ? model.weightBytes : 2;
    var skipLm = model.skipLmHead !== undefined ? !!model.skipLmHead : (model.isEmbedding !== false);
    var vocab = model.vocabSize || 151669;

    /* Per-sequence FLOPs:
       When intermediateSize is explicitly passed, compute exact GQA + SwiGLU FLOPs;
       otherwise use Tensor Economics dense causal equation:
       L * (10*S*d + 25.5*S*d^2 + 4*S^2*d + 5*S^2*Hq) [+ 2*d*vocab if LM head runs]. */
    var linearFlopsPerSeq, attnCoreFlopsPerSeq;
    if (model.intermediateSize !== undefined) {
      var ffn = model.intermediateSize;
      var Hkv = model.kvHeads || Hq;
      var hd = Math.floor(d / Hq);
      var kvDim = Hkv * hd;
      var qkvoFlops = 2 * S * d * (d + 2 * kvDim + d); /* Q, K, V, O matmuls */
      var mlpFlops = 6 * S * d * ffn;                  /* gate + up + down projections */
      var normRopeFlops = 10 * S * d;
      linearFlopsPerSeq = L * (qkvoFlops + mlpFlops + normRopeFlops);
    } else {
      linearFlopsPerSeq = L * (10 * S * d + 25.5 * S * d * d);
    }
    attnCoreFlopsPerSeq = L * (4 * S * S * d + 5 * S * S * Hq);
    var lmHeadFlopsPerSeq = skipLm ? 0 : (2 * d * vocab);
    var flopsPerSeq = linearFlopsPerSeq + attnCoreFlopsPerSeq + lmHeadFlopsPerSeq;
    var totalFlops = B * flopsPerSeq;

    var paramsB = model.paramsB !== undefined
      ? model.paramsB
      : ((L * (4 * d * d + 3 * d * (model.intermediateSize || Math.round(3 * d)))) / 1e9);
    var weightGB = paramsB * wB;
    var fitsSingleGpu = weightGB <= Math.max(0, (hw.vramGB || 24) - 1.5);

    var paperTflops = hw.peakTflops || 165.2;
    var sustainedTflops = hw.sustainedTflops !== undefined
      ? hw.sustainedTflops
      : paperTflops * (hw.sustainedDerate !== undefined ? hw.sustainedDerate : 1.0);
    var bwGBs = hw.bandwidthGBs || 1008;

    /* Upper-bound forward pass times (perfect overlap -> max(memory, compute)) */
    var memLoadTimeS = weightGB / Math.max(1e-6, bwGBs);
    var idealComputeTimeS = totalFlops / (sustainedTflops * 1e12);
    var bottleneck = idealComputeTimeS >= memLoadTimeS ? "compute_bound" : "memory_bandwidth_bound";
    var theoreticalForwardMs = Math.max(memLoadTimeS, idealComputeTimeS) * 1000;

    /* Realistic SM-wave & kernel-launch efficiency:
       Smaller GPUs (RTX 4090, 128 SMs / 165 TFLOPS) fill their SMs at much smaller B*S (~71% at S=1040, B=1;
       ~86% at B=4), whereas giant GPUs (H100, 528 Tensor Cores / 750 TFLOPS) suffer wave quantization and
       launch gaps at small batches (~55% at S=1040, B=1; ~74% at B=4 -> 33.5k tok/s, $0.0166/1M). */
    var tokensInBatch = B * S;
    var waveSatTokens = Math.max(128, sustainedTflops * 2.2);
    var autoEff = Math.min(0.92, 0.35 + 0.57 * (tokensInBatch / (tokensInBatch + waveSatTokens)));
    var kernelEff = hw.kernelEfficiency !== undefined ? hw.kernelEfficiency : autoEff;
    var realisticForwardS = Math.max(memLoadTimeS, idealComputeTimeS / Math.max(0.05, kernelEff));
    var batchLatencyMs = realisticForwardS * 1000;
    var embeddingsPerSec = B / Math.max(1e-9, realisticForwardS);
    var tokensPerSec = tokensInBatch / Math.max(1e-9, realisticForwardS);

    var costHr = hw.costPerHourUSD !== undefined ? hw.costPerHourUSD : 0.37;
    var duty = Math.max(0.01, Math.min(1.0, hw.demandDutyCycle !== undefined ? hw.demandDutyCycle : 1.0));
    var effectiveTokS = tokensPerSec * duty;
    var costPer1MUSD = effectiveTokS > 0 ? (costHr / (effectiveTokS * 3600)) * 1e6 : 0;
    var tokensPerDayBillions = (effectiveTokS * 86400) / 1e9;

    var paperTflopsPerDollar = costHr > 0 ? paperTflops / costHr : 0;
    var realTflopsPerDollar = costHr > 0 ? sustainedTflops / costHr : 0;

    /* Recommended max batch: once idealComputeTimeS >= 3 * memLoadTimeS, SMs are saturated;
       bigger batches barely lift tok/s while multiplying per-user wait time linearly. */
    var recommendedMaxBatch = Math.max(1, Math.min(8, Math.ceil((3 * memLoadTimeS) / Math.max(1e-9, flopsPerSeq / (sustainedTflops * 1e12)))));

    return {
      gpuName: hw.name || hw.id || "custom_gpu",
      fitsSingleGpu: fitsSingleGpu,
      weightGB: Number(weightGB.toFixed(2)),
      flopsPerSeqTflops: Number((flopsPerSeq / 1e12).toFixed(3)),
      attentionSharePct: Number(((attnCoreFlopsPerSeq / Math.max(1, flopsPerSeq)) * 100).toFixed(2)),
      matmulSharePct: Number(((linearFlopsPerSeq / Math.max(1, flopsPerSeq)) * 100).toFixed(2)),
      memLoadMs: Number((memLoadTimeS * 1000).toFixed(2)),
      idealComputeMs: Number((idealComputeTimeS * 1000).toFixed(2)),
      theoreticalUpperEmbPerSec: Number((B / Math.max(1e-9, Math.max(memLoadTimeS, idealComputeTimeS))).toFixed(1)),
      realisticBatchLatencyMs: Number(batchLatencyMs.toFixed(2)),
      embeddingsPerSec: Number(embeddingsPerSec.toFixed(2)),
      tokensPerSec: Number(tokensPerSec.toFixed(1)),
      bottleneck: bottleneck,
      paperTflopsPerDollar: Number(paperTflopsPerDollar.toFixed(1)),
      realTflopsPerDollar: Number(realTflopsPerDollar.toFixed(1)),
      costPer1MTokensUSD: Number(costPer1MUSD.toFixed(5)),
      dailyCostUSD: Number((costHr * 24).toFixed(2)),
      tokensPerDayBillions: Number(tokensPerDayBillions.toFixed(3)),
      recommendedMaxBatch: recommendedMaxBatch
    };
  }

  /* Rank candidate GPUs by real $/1M tokens (and sustained FLOPS/$) for a prefill/embedding workload,
     filtering out cards whose VRAM cannot hold the model weights. */
  function compareEmbeddingGpus(model, gpuList) {
    var list = gpuList && gpuList.length
      ? gpuList
      : [GPU_FLOPS_PROFILES.h100_sxm, GPU_FLOPS_PROFILES.a100_sxm, GPU_FLOPS_PROFILES.rtx_4090, GPU_FLOPS_PROFILES.rtx_3090];
    var rows = [], i, r;
    for (i = 0; i < list.length; i++) {
      r = prefillAndEmbeddingMath(model, list[i]);
      if (r.fitsSingleGpu) rows.push(r);
    }
    rows.sort(function (a, b) { return a.costPer1MTokensUSD - b.costPer1MTokensUSD; });
    var winner = rows.length ? rows[0] : null;
    var h100Row = null;
    for (i = 0; i < rows.length; i++) {
      if (/h100/i.test(rows[i].gpuName)) { h100Row = rows[i]; break; }
    }
    var savingsVsH100Pct = (winner && h100Row && h100Row.costPer1MTokensUSD > 0)
      ? Number((((h100Row.costPer1MTokensUSD - winner.costPer1MTokensUSD) / h100Row.costPer1MTokensUSD) * 100).toFixed(1))
      : 0;
    return {
      winner: winner ? winner.gpuName : null,
      winnerCostPer1MUSD: winner ? winner.costPer1MTokensUSD : null,
      savingsVsH100Pct: savingsVsH100Pct,
      ranked: rows
    };
  }

  /* ======================================================================
     2. STAGE 4 & 5: PAGEDATTENTION BLOCK MANAGER + 3-TIER KV OFFLOADING
        + IN-STACK NEAR-MEMORY BOUNDING-BOX KEY SKETCHING (Quest / WoW-HBM style)
        Fixed-size KV blocks, non-contiguous block tables, CoW prefix sharing,
        Hot (RAM/GPU) -> Warm (LZW compressed) -> Cold (evicted) tiers, and
        resident Int8 per-channel [kMin, kMax] bounding-box sketches that score
        Q * K^T upper bounds inside the controller BEFORE moving Warm/Cold pages.
        Logical block IDs (nextBlockId) are distinct from the physical hot-slot
        count (freeHotSlots / maxHotBlocks) so eviction never overwrites a warm
        block's metadata when reallocating.
     ====================================================================== */
  function buildKeyBoundingSketch(keyVectors, dim, tokenScales) {
    /* keyVectors: either Array of vectors [vec0, vec1, ...] or flat TypedArray/Array of length nTokens * dim.
       Quantizes per-channel min (rounded toward -inf) and max (rounded toward +inf) into Int8Array(dim)
       so sign-aware upper bound sum_d max(q[d]*kMin[d], q[d]*kMax[d]) never cancels opposite-sign keys. */
    if (!keyVectors) return null;
    var isFlat = (typeof keyVectors.length === "number" && (keyVectors.length === 0 || typeof keyVectors[0] === "number"));
    var d = dim || (!isFlat && keyVectors[0] ? keyVectors[0].length : 0);
    if (d <= 0) return null;
    var nTok = isFlat ? Math.floor(keyVectors.length / d) : keyVectors.length;
    if (nTok <= 0) return null;

    var fMin = new Float32Array(d), fMax = new Float32Array(d);
    var t, i, v, sc, row;
    for (i = 0; i < d; i++) { fMin[i] = Infinity; fMax[i] = -Infinity; }

    for (t = 0; t < nTok; t++) {
      sc = (tokenScales && tokenScales[t] !== undefined) ? tokenScales[t] : 1.0;
      if (isFlat) {
        var base = t * d;
        for (i = 0; i < d; i++) {
          v = keyVectors[base + i] * sc;
          if (v < fMin[i]) fMin[i] = v;
          if (v > fMax[i]) fMax[i] = v;
        }
      } else {
        row = keyVectors[t];
        if (!row) continue;
        for (i = 0; i < d; i++) {
          v = (row[i] || 0) * sc;
          if (v < fMin[i]) fMin[i] = v;
          if (v > fMax[i]) fMax[i] = v;
        }
      }
    }

    var absMin = 0.0, absMax = 0.0, a0, a1;
    for (i = 0; i < d; i++) {
      a0 = Math.abs(fMin[i]); if (a0 > absMin) absMin = a0;
      a1 = Math.abs(fMax[i]); if (a1 > absMax) absMax = a1;
    }
    var minScale = absMin > 1e-20 ? (absMin / 127.0) : 1e-20;
    var maxScale = absMax > 1e-20 ? (absMax / 127.0) : 1e-20;
    var qMin = new Int8Array(d), qMax = new Int8Array(d), q0, q1;
    for (i = 0; i < d; i++) {
      /* Outward rounding preserves conservative upper bound on max_{t in block} (q . k_t) */
      q0 = Math.floor(fMin[i] / minScale);
      q1 = Math.ceil(fMax[i] / maxScale);
      qMin[i] = q0 < -127 ? -127 : (q0 > 127 ? 127 : q0);
      qMax[i] = q1 < -127 ? -127 : (q1 > 127 ? 127 : q1);
    }
    return {
      dim: d,
      tokens: nTok,
      minScale: minScale,
      maxScale: maxScale,
      qMin: qMin,
      qMax: qMax,
      sketchBytes: 2 * d + 8
    };
  }

  function scoreKeyBoundingSketch(sketch, queryVec, qOffset, qLen) {
    if (!sketch || !queryVec) return Infinity;
    var off = qOffset || 0;
    var n = Math.min(sketch.dim, qLen !== undefined ? qLen : (queryVec.length - off));
    var qMin = sketch.qMin, qMax = sketch.qMax;
    var minSc = sketch.minScale, maxSc = sketch.maxScale;
    var sumPos = 0.0, sumNeg = 0.0, i, qv;
    for (i = 0; i < n; i++) {
      qv = queryVec[off + i];
      if (qv >= 0) sumPos += qv * qMax[i];
      else sumNeg += qv * qMin[i];
    }
    return sumPos * maxSc + sumNeg * minSc;
  }

  function PagedKVManager(opts) {
    opts = opts || {};
    this.blockSize = opts.blockSize || 16;          /* tokens per physical KV block */
    this.maxHotBlocks = opts.maxHotBlocks || 64;    /* GPU / L2 RAM capacity */
    this.maxWarmBlocks = opts.maxWarmBlocks || 128; /* CPU compressed tier */
    this.kvBytesPerBlock = opts.kvBytesPerBlock || (this.blockSize * 2048); /* default 32 KiB/block bus accounting */
    this.freeHotSlots = this.maxHotBlocks;          /* physical hot capacity remaining */
    this.nextBlockId = 1;                           /* monotonic logical ids */
    this.blocks = Object.create(null);    /* blockId -> { id, tier, refCount, hash, payload, lastTick } */
    this.hashToBlock = Object.create(null);/* prefixHash -> blockId (Radix/CoW prefix sharing!) */
    this.seqTables = Object.create(null); /* seqId -> [blockId, ...] */
    this.warmTier = Object.create(null);  /* blockId -> compressed string/Uint8Array */
    this.coldTier = Object.create(null);  /* blockId -> stub metadata (SSD/IndexedDB) */
    this.sketches = Object.create(null);  /* blockId -> in-stack BlockKeySketch (resident across Hot/Warm/Cold) */
    this.tick = 0;
    this.stats = {
      allocs: 0, prefixHits: 0, offloadsWarm: 0, offloadsCold: 0, reloads: 0, preemptions: 0,
      sketchRegistrations: 0, sketchQueries: 0, blocksScoredInStack: 0,
      blocksSkippedBySketch: 0, sketchPromotions: 0, bytesSavedBySketch: 0
    };
  }

  PagedKVManager.prototype._hashChunk = function (prevHash, tokens) {
    var h = (prevHash || 2166136261) >>> 0, i;
    for (i = 0; i < tokens.length; i++) { h ^= (tokens[i] & 0xFFFF); h = ((h * 16777619) >>> 0); }
    return (h >>> 0).toString(16);
  };

  PagedKVManager.prototype._countWarm = function () {
    var n = 0, k;
    for (k in this.warmTier) { if (Object.prototype.hasOwnProperty.call(this.warmTier, k)) n++; }
    return n;
  };

  PagedKVManager.prototype._evictOneHot = function () {
    var victim = null, oldest = Infinity, k, b;
    for (k in this.blocks) {
      b = this.blocks[k];
      if (b.tier === "hot" && b.refCount === 0 && b.lastTick < oldest) {
        oldest = b.lastTick;
        victim = b;
      }
    }
    if (!victim) return false;
    /* Offload Hot -> Warm (LZW compressed via Evelyn.LZCodec if present) */
    var raw = String(victim.payload || "");
    this.warmTier[victim.id] = (Core && Core.LZCodec) ? Core.LZCodec.compress(raw) : raw;
    victim.payload = null;
    victim.tier = "warm";
    this.freeHotSlots++;
    this.stats.offloadsWarm++;
    /* Enforce Warm cap -> Cold tier (LRU among warm by lastTick) */
    while (this._countWarm() > this.maxWarmBlocks) {
      var dropId = null, dropOldest = Infinity, wk, wb;
      for (wk in this.warmTier) {
        if (!Object.prototype.hasOwnProperty.call(this.warmTier, wk)) continue;
        wb = this.blocks[wk];
        if (wb && wb.lastTick < dropOldest) { dropOldest = wb.lastTick; dropId = wk; }
      }
      if (dropId === null) break;
      this.coldTier[dropId] = { id: Number(dropId), hash: this.blocks[dropId] ? this.blocks[dropId].hash : "" };
      delete this.warmTier[dropId];
      if (this.blocks[dropId]) this.blocks[dropId].tier = "cold";
      this.stats.offloadsCold++;
    }
    return true;
  };

  PagedKVManager.prototype._reserveHotSlot = function () {
    if (this.freeHotSlots > 0) {
      this.freeHotSlots--;
      return true;
    }
    if (!this._evictOneHot()) return false;
    if (this.freeHotSlots <= 0) return false;
    this.freeHotSlots--;
    return true;
  };

  PagedKVManager.prototype._newBlockId = function () {
    var id = this.nextBlockId++;
    return id;
  };

  /* Promote a Warm/Cold block back into Hot. Returns false on OOM. */
  PagedKVManager.prototype._promoteToHot = function (blk) {
    if (blk.tier === "hot") return true;
    if (!this._reserveHotSlot()) return false;
    if (blk.tier === "warm" && this.warmTier[blk.id] !== undefined) {
      var packed = this.warmTier[blk.id];
      if (Core && Core.LZCodec && (packed instanceof Uint8Array || (typeof Uint8Array !== "undefined" && Object.prototype.toString.call(packed) === "[object Uint8Array]"))) {
        blk.payload = Core.LZCodec.decompress(packed);
      } else {
        blk.payload = packed;
      }
      delete this.warmTier[blk.id];
    } else if (blk.tier === "cold") {
      delete this.coldTier[blk.id];
      blk.payload = blk.payload || "";
    }
    blk.tier = "hot";
    this.stats.reloads++;
    return true;
  };

  /* Allocate or CoW-share prefix blocks for a sequence of token IDs */
  PagedKVManager.prototype.allocateSequence = function (seqId, tokens) {
    this.tick++;
    var table = [], prevHash = 0, i, chunk, h, existingId, blk, bid;
    tokens = tokens || [];
    for (i = 0; i < tokens.length; i += this.blockSize) {
      chunk = tokens.slice(i, i + this.blockSize);
      h = this._hashChunk(prevHash, chunk);
      prevHash = parseInt(h, 16) || 1;
      existingId = (chunk.length === this.blockSize) ? this.hashToBlock[h] : undefined;

      if (existingId !== undefined && this.blocks[existingId]) {
        blk = this.blocks[existingId];
        if (blk.tier !== "hot") {
          if (!this._promoteToHot(blk)) {
            this.freeSequence(seqId, table);
            return { ok: false, reason: "oom_need_preempt" };
          }
        }
        blk.refCount++;
        blk.lastTick = this.tick;
        table.push(existingId);
        this.stats.prefixHits++;
      } else {
        if (!this._reserveHotSlot()) {
          this.freeSequence(seqId, table);
          return { ok: false, reason: "oom_need_preempt" };
        }
        bid = this._newBlockId();
        this.blocks[bid] = {
          id: bid,
          tier: "hot",
          refCount: 1,
          hash: h,
          payload: chunk.join(","),
          lastTick: this.tick
        };
        if (chunk.length === this.blockSize) this.hashToBlock[h] = bid;
        table.push(bid);
        this.stats.allocs++;
      }
    }
    this.seqTables[seqId] = table;
    return { ok: true, blocksUsed: table.length, table: table };
  };

  PagedKVManager.prototype.appendToken = function (seqId, tok, currentLen) {
    var table = this.seqTables[seqId];
    if (!table) return { ok: false, reason: "unknown_seq" };
    /* Only allocate a fresh block when the current length sits on a block boundary */
    if (currentLen % this.blockSize !== 0) return { ok: true, newBlock: false };
    if (!this._reserveHotSlot()) return { ok: false, reason: "oom_need_preempt" };
    this.tick++;
    var bid = this._newBlockId();
    this.blocks[bid] = {
      id: bid,
      tier: "hot",
      refCount: 1,
      hash: null,
      payload: String(tok),
      lastTick: this.tick
    };
    table.push(bid);
    this.stats.allocs++;
    return { ok: true, newBlock: true, blockId: bid };
  };

  PagedKVManager.prototype.freeSequence = function (seqId, overrideTable) {
    var table = overrideTable || this.seqTables[seqId];
    if (!table) return;
    var i, b;
    for (i = 0; i < table.length; i++) {
      b = this.blocks[table[i]];
      if (!b) continue;
      b.refCount = Math.max(0, b.refCount - 1);
      /* Recycle unshared, unhashed decode blocks immediately so hot capacity recovers */
      if (b.refCount === 0 && !b.hash && b.tier === "hot") {
        delete this.blocks[b.id];
        delete this.sketches[b.id];
        this.freeHotSlots++;
      }
    }
    if (!overrideTable) delete this.seqTables[seqId];
  };

  /* Register an in-stack per-channel [kMin, kMax] sketch for a physical/logical blockId.
     Sketch metadata stays resident in the controller even when the block payload spills to Warm/Cold. */
  PagedKVManager.prototype.attachBlockSketch = function (blockId, keyVectors, dim, tokenScales) {
    if (!this.blocks[blockId]) return null;
    var sk = buildKeyBoundingSketch(keyVectors, dim, tokenScales);
    if (!sk) return null;
    this.sketches[blockId] = sk;
    this.stats.sketchRegistrations++;
    return sk;
  };

  /* Slice a full sequence's key vectors across its allocated blocks and register all block sketches. */
  PagedKVManager.prototype.attachSequenceSketches = function (seqId, keyVectors, dim, tokenScales) {
    var table = this.seqTables[seqId];
    if (!table || !keyVectors) return 0;
    var isFlat = (typeof keyVectors.length === "number" && (keyVectors.length === 0 || typeof keyVectors[0] === "number"));
    var d = dim || (!isFlat && keyVectors[0] ? keyVectors[0].length : 0);
    if (d <= 0) return 0;
    var nTok = isFlat ? Math.floor(keyVectors.length / d) : keyVectors.length;
    var count = 0, bi, startTok, endTok, sliceKeys, sliceScales;
    for (bi = 0; bi < table.length; bi++) {
      startTok = bi * this.blockSize;
      if (startTok >= nTok) break;
      endTok = Math.min(nTok, startTok + this.blockSize);
      sliceKeys = isFlat ? keyVectors.subarray(startTok * d, endTok * d) : keyVectors.slice(startTok, endTok);
      sliceScales = tokenScales ? (tokenScales.subarray ? tokenScales.subarray(startTok, endTok) : tokenScales.slice(startTok, endTok)) : null;
      if (this.attachBlockSketch(table[bi], sliceKeys, d, sliceScales)) count++;
    }
    return count;
  };

  /* Score a single block's key bounding-box sketch in-stack without decompressing Warm or reloading Cold. */
  PagedKVManager.prototype.scoreBlockInStack = function (blockId, queryVec, qOffset, qLen) {
    var sk = this.sketches[blockId];
    if (!sk) return Infinity;
    return scoreKeyBoundingSketch(sk, queryVec, qOffset, qLen);
  };

  /* Near-Memory In-Stack KV Block Selector:
     Pins attention-sink blocks [0 .. sinkBlocks-1] + trailing local window [N-recentBlocks .. N-1],
     scores all middle blocks in-place via their resident Int8 [kMin, kMax] sketches WITHOUT touching
     Warm LZW or Cold storage, selects only the top-K critical middle blocks, and optionally promotes
     ONLY those winners into Hot RAM. */
  PagedKVManager.prototype.queryNearMemoryTopK = function (seqId, queryVec, opts) {
    opts = opts || {};
    var table = this.seqTables[seqId];
    if (!table || !table.length) {
      return { ok: false, reason: "unknown_seq", selectedBlockIds: [], selectedIndices: [], skippedBlocks: 0, promoted: 0 };
    }
    this.tick++;
    this.stats.sketchQueries++;
    var n = table.length;
    var sinkBlocks = opts.sinkBlocks !== undefined ? Math.max(0, opts.sinkBlocks | 0) : 1;
    var recentBlocks = opts.recentBlocks !== undefined ? Math.max(0, opts.recentBlocks | 0) : 1;
    var topK = opts.topK !== undefined ? Math.max(0, opts.topK | 0) : 4;
    var promote = opts.promoteSelected !== false;
    var bytesPerBlk = opts.kvBytesPerBlock || this.kvBytesPerBlock;

    var chosenMask = new Uint8Array(n);
    var i, midCandidates = [];
    for (i = 0; i < Math.min(n, sinkBlocks); i++) chosenMask[i] = 1;
    for (i = Math.max(0, n - recentBlocks); i < n; i++) chosenMask[i] = 1;

    for (i = 0; i < n; i++) {
      if (chosenMask[i]) continue;
      var bid = table[i];
      var sc = this.scoreBlockInStack(bid, queryVec, opts.qOffset, opts.qLen);
      this.stats.blocksScoredInStack++;
      midCandidates.push({ idx: i, blockId: bid, score: sc });
    }

    midCandidates.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return a.idx - b.idx;
    });

    var take = Math.min(topK, midCandidates.length);
    for (i = 0; i < take; i++) chosenMask[midCandidates[i].idx] = 1;

    var skipped = midCandidates.length - take;
    if (skipped > 0) {
      this.stats.blocksSkippedBySketch += skipped;
      this.stats.bytesSavedBySketch += skipped * bytesPerBlk;
    }

    var selectedIndices = [], selectedBlockIds = [], scoresByBlock = Object.create(null), promoted = 0;
    for (i = 0; i < midCandidates.length; i++) scoresByBlock[midCandidates[i].blockId] = midCandidates[i].score;

    for (i = 0; i < n; i++) {
      if (!chosenMask[i]) continue;
      var selId = table[i];
      selectedIndices.push(i);
      selectedBlockIds.push(selId);
      var blk = this.blocks[selId];
      if (blk) {
        if (promote && blk.tier !== "hot") {
          if (this._promoteToHot(blk)) {
            promoted++;
            this.stats.sketchPromotions++;
          }
        }
        blk.lastTick = this.tick;
      }
    }

    return {
      ok: true,
      totalBlocks: n,
      selectedIndices: selectedIndices,
      selectedBlockIds: selectedBlockIds,
      skippedBlocks: skipped,
      promoted: promoted,
      bytesSaved: skipped * bytesPerBlk,
      scoresByBlock: scoresByBlock
    };
  };

  PagedKVManager.prototype.utilization = function () {
    var active = 0, cached = 0, warm = 0, cold = 0, k;
    for (k in this.blocks) {
      if (!Object.prototype.hasOwnProperty.call(this.blocks, k)) continue;
      if (this.blocks[k].tier === "hot") {
        if (this.blocks[k].refCount > 0) active++;
        else cached++;
      } else if (this.blocks[k].tier === "warm") warm++;
      else if (this.blocks[k].tier === "cold") cold++;
    }
    return {
      activeBlocks: active,
      cachedBlocks: cached,
      warmBlocks: warm,
      coldBlocks: cold,
      freeBlocks: this.freeHotSlots,
      utilizationPct: Number(((active / Math.max(1, this.maxHotBlocks)) * 100).toFixed(1))
    };
  };

  /* ======================================================================
     3. STAGE 4 & 5: CONTINUOUS BATCHING + CHUNKED PREFILL SCHEDULER
        Slices long prefills into chunkSize tokens interleaved with decode steps
        so a 10k prompt never freezes ITL for concurrent users.
     ====================================================================== */
  function ContinuousChunkedScheduler(opts) {
    opts = opts || {};
    this.kv = opts.kv || new PagedKVManager(opts);
    this.tokenBudgetPerStep = opts.tokenBudgetPerStep || 256; /* max total prefill+decode tokens/step */
    this.prefillChunkSize = opts.prefillChunkSize || 64;
    this.maxEmbedBatchSize = opts.maxEmbedBatchSize || 4;     /* cap compute-bound embed concurrency to protect TTFT */
    this.waiting = [];
    this.running = [];
    this.finished = [];
    this.stepCount = 0;
  }

  ContinuousChunkedScheduler.prototype.enqueue = function (req) {
    /* req: { id, promptTokens: [], maxNewTokens: 32, isEmbedding: false } */
    var isEmb = !!req.isEmbedding || req.maxNewTokens === 0;
    this.waiting.push({
      id: req.id,
      promptTokens: req.promptTokens || [],
      prefillDone: 0,
      generated: 0,
      maxNewTokens: isEmb ? 0 : (req.maxNewTokens || 16),
      isEmbedding: isEmb,
      firstTokenStep: null,
      doneStep: null
    });
  };

  ContinuousChunkedScheduler.prototype.enqueueEmbed = function (id, promptTokens) {
    return this.enqueue({ id: id, promptTokens: promptTokens, maxNewTokens: 0, isEmbedding: true });
  };

  ContinuousChunkedScheduler.prototype.step = function () {
    this.stepCount++;
    var budget = this.tokenBudgetPerStep, decoded = [], prefilled = [], i;

    /* 1. Prioritize active decode tokens first (protects ITL!) */
    for (i = this.running.length - 1; i >= 0; i--) {
      var r = this.running[i];
      if (r.prefillDone < r.promptTokens.length) continue;
      if (budget <= 0) break;
      var curLen = r.promptTokens.length + r.generated;
      var app = this.kv.appendToken(r.id, r.generated, curLen);
      if (!app.ok) {
        /* First preempt another, larger request so a short decode can make
           progress when prompt KV exactly fills the hot tier. Preempting the
           request that needs one decode block here can livelock every request. */
        var victimIndex = -1, victimTokens = -1, vi;
        for (vi = 0; vi < this.running.length; vi++) {
          if (this.running[vi] === r) continue;
          var candidateTokens = this.running[vi].promptTokens.length + this.running[vi].generated;
          if (candidateTokens > victimTokens) {
            victimTokens = candidateTokens;
            victimIndex = vi;
          }
        }
        if (victimIndex >= 0) {
          var victim = this.running[victimIndex];
          this.kv.freeSequence(victim.id);
          this.kv.stats.preemptions++;
          victim.prefillDone = 0;
          victim.generated = 0;
          victim.firstTokenStep = null;
          this.waiting.unshift(victim);
          this.running.splice(victimIndex, 1);
          i = this.running.indexOf(r);
          app = this.kv.appendToken(r.id, r.generated, curLen);
        }
        if (!app.ok) {
          /* No other request could release enough KV: preempt this request to the
             BACK of the waiting queue so a smaller waiter can be admitted next. */
          this.kv.freeSequence(r.id);
          this.kv.stats.preemptions++;
          r.prefillDone = 0;
          r.generated = 0;
          r.firstTokenStep = null;
          this.waiting.push(r);
          this.running.splice(i, 1);
          continue;
        }
      }
      r.generated++;
      budget--;
      if (r.firstTokenStep === null) r.firstTokenStep = this.stepCount;
      decoded.push(r.id);
      if (r.generated >= r.maxNewTokens) {
        r.doneStep = this.stepCount;
        this.kv.freeSequence(r.id);
        this.finished.push(r);
        this.running.splice(i, 1);
      }
    }

    /* 2. Admit waiting requests if KV blocks allow (skip a head that OOMs so a
       smaller request behind it can still start; cap concurrent embedding jobs at
       maxEmbedBatchSize because compute-bound prefills gain little throughput past B=4). */
    var activeEmbeds = 0, ei;
    for (ei = 0; ei < this.running.length; ei++) if (this.running[ei].isEmbedding) activeEmbeds++;
    var admitGuard = this.waiting.length;
    while (this.waiting.length && budget > 0 && admitGuard-- > 0) {
      var admitted = false, wi, nxt, alloc;
      for (wi = 0; wi < this.waiting.length; wi++) {
        nxt = this.waiting[wi];
        if (nxt.isEmbedding && activeEmbeds >= this.maxEmbedBatchSize) continue;
        alloc = this.kv.allocateSequence(nxt.id, nxt.promptTokens);
        if (alloc.ok) {
          this.waiting.splice(wi, 1);
          this.running.push(nxt);
          if (nxt.isEmbedding) activeEmbeds++;
          admitted = true;
          break;
        }
      }
      if (!admitted) break;
    }

    /* 3. Chunked Prefill: use remaining token budget without starving decode.
          Single-pass embedding jobs (maxNewTokens === 0) finish & free KV immediately upon prefill completion. */
    for (i = 0; i < this.running.length && budget > 0; i++) {
      var p = this.running[i];
      var rem = p.promptTokens.length - p.prefillDone;
      if (rem <= 0) continue;
      var take = Math.min(rem, this.prefillChunkSize, budget);
      p.prefillDone += take;
      budget -= take;
      var pDone = p.prefillDone >= p.promptTokens.length;
      prefilled.push({ id: p.id, chunk: take, done: pDone });
      if (pDone && p.maxNewTokens === 0) {
        p.firstTokenStep = this.stepCount;
        p.doneStep = this.stepCount;
        this.kv.freeSequence(p.id);
        this.finished.push(p);
        this.running.splice(i, 1);
        i--;
      }
    }

    return {
      step: this.stepCount,
      decoded: decoded,
      prefilled: prefilled,
      running: this.running.length,
      waiting: this.waiting.length,
      finished: this.finished.length
    };
  };

  /* ======================================================================
     4. STAGE 9: DISAGGREGATED PREFILL / DECODE POOL & KV TRANSFER MODELER
     ====================================================================== */
  function modelDisaggregatedPD(opts) {
    /* opts: { kvBytesPerTok, promptLen, outputLen, prefillTokS, decodeTokS, linkGBs, totalGpus,
               prefillGpuCostHr, decodeGpuCostHr, homogeneousGpuCostHr } */
    opts = opts || {};
    var kvBytes = (opts.kvBytesPerTok || 131072) * (opts.promptLen || 4096);
    var transferMs = (kvBytes / ((opts.linkGBs || 50) * 1e9)) * 1000; /* e.g. PCIe4/InfiniBand/NVLink */
    var prefillTimeS = (opts.promptLen || 4096) / Math.max(1, opts.prefillTokS || 15000);
    var decodeTimeS = (opts.outputLen || 256) / Math.max(1, opts.decodeTokS || 1500);
    var totalGpus = opts.totalGpus || 8;
    var pShare = prefillTimeS / Math.max(1e-6, prefillTimeS + decodeTimeS);
    var prefillGpus = Math.max(1, Math.min(totalGpus - 1, Math.round(totalGpus * pShare)));
    var decodeGpus = totalGpus - prefillGpus;

    /* Heterogeneous pool FinOps: compute-bound prefill on high FLOPS/$ GDDR GPUs (e.g. RTX 4090 / Rubin CPX)
       paired with memory-bandwidth-bound decode on HBM GPUs (e.g. H100). */
    var pCost = opts.prefillGpuCostHr !== undefined ? opts.prefillGpuCostHr : 0.37;
    var dCost = opts.decodeGpuCostHr !== undefined ? opts.decodeGpuCostHr : 2.00;
    var homoCost = opts.homogeneousGpuCostHr !== undefined ? opts.homogeneousGpuCostHr : dCost;
    var heteroPoolHr = prefillGpus * pCost + decodeGpus * dCost;
    var homoPoolHr = totalGpus * homoCost;
    var savingsPct = homoPoolHr > 0 ? ((homoPoolHr - heteroPoolHr) / homoPoolHr) * 100 : 0;

    return {
      kvTransferMB: Number((kvBytes / (1024 * 1024)).toFixed(2)),
      kvTransferMs: Number(transferMs.toFixed(2)),
      prefillGpus: prefillGpus,
      decodeGpus: decodeGpus,
      ratio: prefillGpus + "P:" + decodeGpus + "D",
      transferOverheadPct: Number(((transferMs / Math.max(1, prefillTimeS * 1000)) * 100).toFixed(2)),
      recommendedPrefillClass: "flops_per_dollar_gddr",
      recommendedDecodeClass: "bandwidth_per_dollar_hbm",
      heterogeneousHourlyUSD: Number(heteroPoolHr.toFixed(2)),
      homogeneousHourlyUSD: Number(homoPoolHr.toFixed(2)),
      heterogeneousSavingsPct: Number(savingsPct.toFixed(1))
    };
  }

  var API = {
    kvAndRooflineMath: kvAndRooflineMath,
    GPU_FLOPS_PROFILES: GPU_FLOPS_PROFILES,
    prefillAndEmbeddingMath: prefillAndEmbeddingMath,
    compareEmbeddingGpus: compareEmbeddingGpus,
    buildKeyBoundingSketch: buildKeyBoundingSketch,
    scoreKeyBoundingSketch: scoreKeyBoundingSketch,
    PagedKVManager: PagedKVManager,
    ContinuousChunkedScheduler: ContinuousChunkedScheduler,
    modelDisaggregatedPD: modelDisaggregatedPD
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynInferEngine = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
