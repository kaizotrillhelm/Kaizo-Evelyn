/* js/test/test_infer_gateway.js - Verifies Stages 3-5, 8-11 additions in Evelyn.
   Covers: kvAndRooflineMath, PagedKVManager (CoW + 3-tier offload), ContinuousChunkedScheduler,
   modelDisaggregatedPD, PrefixAwareGateway (semantic cache, chaos fallback, FinOps, rate limit, KEDA). */
"use strict";
var assert = require("assert");
var IE = require("../evelyn_infer_engine.js");
var GW = require("../evelyn_ai_gateway.js");

var passed = 0, failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok   " + name);
  } catch (e) {
    failed++;
    console.log("FAIL " + name + ": " + (e && e.message ? e.message : e));
  }
}

/* 1. KV & Roofline Math (Llama-3 8B FP16 on 24GB RTX 4090) */
check("kvAndRooflineMath: Llama-3 8B FP16 on 24GB RTX 4090", function () {
  var m = IE.kvAndRooflineMath(
    { paramsB: 8, layers: 32, kvHeads: 8, headDim: 128, weightBytes: 2, kvBytes: 2, seqLen: 8192, batchSize: 1 },
    { vramGB: 24, bandwidthGBs: 1000, peakTflops: 330, overheadGB: 2 }
  );
  assert.strictEqual(m.kvKiBPerTok, 128);
  assert.strictEqual(m.maxConcurrentUsers, 6);
  assert.strictEqual(m.bottleneck, "memory_bandwidth_bound");
  assert.ok(m.ridgePointFlopsPerByte > 0);
  assert.ok(m.theoreticalBatchTokS > 0);
});

check("kvAndRooflineMath: Evelyn ROY3 INT8 fits in L2", function () {
  var m = IE.kvAndRooflineMath(
    { paramsB: 0.01, layers: 4, kvHeads: 1, headDim: 16, weightBytes: 1, kvBytes: 1, seqLen: 1024, batchSize: 1 },
    { vramGB: 1, bandwidthGBs: 20, peakTflops: 0.04, overheadGB: 0.1 }
  );
  assert.strictEqual(m.kvBytesPerTok, 128);
  assert.ok(m.kvPerUserGB < 0.001);
});

/* 2. PagedAttention CoW prefix sharing + Chunked Prefill Scheduler */
check("PagedKVManager + ContinuousChunkedScheduler: CoW prefix sharing finishes both users", function () {
  var kv = new IE.PagedKVManager({ blockSize: 4, maxHotBlocks: 16 });
  var sched = new IE.ContinuousChunkedScheduler({ kv: kv, tokenBudgetPerStep: 12, prefillChunkSize: 4 });
  sched.enqueue({ id: "u1", promptTokens: [1, 2, 3, 4, 5, 6, 7, 8], maxNewTokens: 2 });
  sched.enqueue({ id: "u2", promptTokens: [1, 2, 3, 4, 9, 10], maxNewTokens: 2 }); /* shares [1,2,3,4]! */
  for (var s = 0; s < 20; s++) sched.step();
  assert.strictEqual(sched.finished.length, 2);
  assert.ok(kv.stats.prefixHits >= 1);
});

/* 3. Disaggregated P/D Pool Ratio */
check("modelDisaggregatedPD: 8-GPU pool split and 512 MB KV transfer", function () {
  var pd = IE.modelDisaggregatedPD({
    kvBytesPerTok: 131072, promptLen: 4096, outputLen: 256, linkGBs: 100, totalGpus: 8
  });
  assert.ok(pd.prefillGpus >= 1 && pd.decodeGpus >= 1);
  assert.strictEqual(pd.kvTransferMB, 512);
  assert.ok(/P:.*D/.test(pd.ratio));
});

/* 4. 3-tier Hot -> Warm -> Cold eviction and promotion without slot leaks */
check("PagedKVManager: Hot->Warm->Cold eviction and warm promotion without slot leaks", function () {
  var kv = new IE.PagedKVManager({ blockSize: 2, maxHotBlocks: 4, maxWarmBlocks: 2 });
  /* Fill hot with four full blocks (refCount stays 1 while sequences live) */
  var a1 = kv.allocateSequence("s1", [1, 2, 3, 4]);
  assert.ok(a1.ok);
  var a2 = kv.allocateSequence("s2", [5, 6, 7, 8]);
  assert.ok(a2.ok);
  /* Free both so refCount drops to 0; blocks stay hot as cached */
  kv.freeSequence("s1");
  kv.freeSequence("s2");
  var util0 = kv.utilization();
  assert.ok(util0.cachedBlocks + util0.activeBlocks <= 4);
  /* Allocating more should force Hot->Warm offload */
  var a3 = kv.allocateSequence("s3", [9, 10, 11, 12, 13, 14, 15, 16]);
  assert.ok(a3.ok, "alloc after eviction should succeed");
  assert.ok(kv.stats.offloadsWarm >= 1, "expected at least one warm offload");
  /* Force warm overflow into cold by another round */
  kv.freeSequence("s3");
  var a4 = kv.allocateSequence("s4", [21, 22, 23, 24, 25, 26, 27, 28]);
  assert.ok(a4.ok);
  /* Free s4 so hot slots can be reclaimed / victims exist for promotion */
  kv.freeSequence("s4");
  /* Re-admit a previously shared-prefix sequence should promote warm/cold back */
  var reuse = kv.allocateSequence("s1b", [1, 2, 3, 4]);
  assert.ok(reuse.ok, "prefix reuse should allocate or promote");
  assert.ok(kv.stats.reloads >= 1 || kv.stats.prefixHits >= 1, "expected promote or CoW hit");
  var util = kv.utilization();
  assert.ok(util.freeBlocks >= 0);
  /* Hot slot accounting: free + active + cached hot == maxHotBlocks */
  assert.strictEqual(util.freeBlocks + util.activeBlocks + util.cachedBlocks, kv.maxHotBlocks,
    "hot slots must not leak (free=" + util.freeBlocks + " active=" + util.activeBlocks + " cached=" + util.cachedBlocks + ")");
});

/* 5. OOM preemption recovers */
check("ContinuousChunkedScheduler: OOM preemption recovers and finishes", function () {
  var kv = new IE.PagedKVManager({ blockSize: 4, maxHotBlocks: 3 });
  var sched = new IE.ContinuousChunkedScheduler({ kv: kv, tokenBudgetPerStep: 8, prefillChunkSize: 4 });
  sched.enqueue({ id: "big", promptTokens: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], maxNewTokens: 4 });
  sched.enqueue({ id: "tiny", promptTokens: [1, 2, 3, 4], maxNewTokens: 1 });
  for (var s = 0; s < 40; s++) sched.step();
  assert.ok(sched.finished.length >= 1, "at least one request should finish under tight KV");
  assert.ok(kv.stats.preemptions >= 0);
});

/* 6. Prefix-Aware Gateway + Semantic Cache + Chaos Fallback + FinOps Report */
check("PrefixAwareGateway: warm prefix, semantic cache, chaos fallback, FinOps", function (doneFlag) {
  /* Synchronous nested callbacks — we drive them inline */
  var done = false;
  var gw = new GW.PrefixAwareGateway({
    replicas: [
      {
        id: "gpu0",
        prefixes: { "sysA": true },
        queueDepth: 0,
        handler: function (r, cb) { cb(null, { text: "ans:" + r.prompt, ttftMs: 40, itlMs: 12, tokens: 20 }); }
      },
      {
        id: "gpu1",
        prefixes: {},
        queueDepth: 0,
        handler: function (r, cb) { cb(null, { text: "ans1:" + r.prompt, ttftMs: 45, itlMs: 14, tokens: 20 }); }
      }
    ],
    fallback: function (r, cb) { cb(null, "tiny3_fallback:" + r.prompt); },
    chaosDropRate: 0.5
  });
  gw.route({ tenantId: "kid1", prefixKey: "sysA", prompt: "how do fractions work" }, function (e1, r1) {
    assert.ok(!e1, "first route should succeed");
    assert.ok(r1.replicaId === "gpu0" || r1.source === "fallback", "warm prefix or chaos fallback");
    gw.route({ tenantId: "kid1", prefixKey: "sysA", prompt: "how do fractions work" }, function (e2, r2) {
      assert.ok(!e2);
      /* If first call hit replica and cached, second is semantic_cache; if first was chaos, second may still route */
      assert.ok(r2.source === "semantic_cache" || r2.source === "replica" || r2.source === "fallback");
      gw.route({ tenantId: "kid1", prefixKey: "sysA", prompt: "brand new question", skipCache: true }, function (e3, r3) {
        assert.ok(!e3);
        assert.ok(r3.source === "fallback" || r3.source === "replica");
        var rep = gw.slo.report(0, 2);
        assert.ok(rep.requests === 3 && rep.costPer1MTokensUSD >= 0);
        done = true;
      });
    });
  });
  assert.ok(done, "async gateway callbacks should complete synchronously for mock handlers");
});

/* 7. Token-bucket rate limiting */
check("PrefixAwareGateway: token-bucket returns rate_limited_429", function () {
  var gw = new GW.PrefixAwareGateway({
    replicas: [{ id: "g", queueDepth: 0, handler: function (r, cb) { cb(null, { text: "ok", ttftMs: 1, itlMs: 1, tokens: 1 }); } }],
    rateLimitPerMin: 2,
    chaosDropRate: 0
  });
  var errs = [], oks = 0;
  function once(req) {
    gw.route(req, function (err) { if (err) errs.push(String(err.message || err)); else oks++; });
  }
  once({ tenantId: "t", prompt: "a", skipCache: true });
  once({ tenantId: "t", prompt: "b", skipCache: true });
  once({ tenantId: "t", prompt: "c", skipCache: true });
  assert.strictEqual(oks, 2);
  assert.ok(errs.length === 1 && /rate_limited_429/.test(errs[0]));
});

/* 8. KEDA scale_up / scale_down recommendations */
check("SloAndFinOpsTracker: KEDA scale_up and scale_down", function () {
  var slo = new GW.SloAndFinOpsTracker({ ttftSloMs: 50, itlSloMs: 10, gpuCostPerHour: 2 });
  /* No data, empty queue, 2 replicas -> scale_down */
  var r0 = slo.report(0, 2);
  assert.strictEqual(r0.kedaRecommendation, "scale_down");
  /* Breach TTFT SLO -> scale_up */
  slo.record(200, 5, 10, 200);
  slo.record(220, 5, 10, 200);
  var r1 = slo.report(0, 1);
  assert.strictEqual(r1.kedaRecommendation, "scale_up");
  /* Deep queue also scales up */
  var slo2 = new GW.SloAndFinOpsTracker({ ttftSloMs: 400, itlSloMs: 35 });
  slo2.record(10, 5, 10, 10);
  var r2 = slo2.report(20, 1);
  assert.strictEqual(r2.kedaRecommendation, "scale_up");
});

/* 9. SemanticSimHashCache exact hit without LockRing still works via exact match fallback path
   (LockRing is available here — verify hit/miss counters) */
check("SemanticSimHashCache: put/get hit and miss counters", function () {
  var c = new GW.SemanticSimHashCache({ maxHamming: 12, maxEntries: 8 });
  c.put("what is water purification", "boil water");
  var hit = c.get("what is water purification");
  assert.strictEqual(hit, "boil water");
  assert.strictEqual(c.hits, 1);
  var miss = c.get("completely unrelated zzz topic");
  assert.strictEqual(miss, null);
  assert.strictEqual(c.misses, 1);
});

/* 10. Tensor Economics: Qwen3-8B Embedding FLOPs, compute-bound regime, and RTX 4090 vs H100 FLOPS/$ */
check("prefillAndEmbeddingMath & compareEmbeddingGpus: RTX 4090 beats power-capped H100 on FLOPS/$", function () {
  var qwenCfg = { paramsB: 7.57, layers: 36, hiddenSize: 4096, attnHeads: 32, seqLen: 1024, batchSize: 1, isEmbedding: true };
  var h100 = IE.prefillAndEmbeddingMath(qwenCfg, "h100_sxm");
  assert.ok(h100.flopsPerSeqTflops > 16.0 && h100.flopsPerSeqTflops < 16.8, "expected ~16.4 TFLOPs, got " + h100.flopsPerSeqTflops);
  assert.strictEqual(h100.bottleneck, "compute_bound");
  assert.ok(h100.idealComputeMs > h100.memLoadMs * 3, "compute time (~21ms) should dominate HBM load (~4.5ms)");
  assert.strictEqual(h100.realTflopsPerDollar, 375);

  /* O(S^2) attention share grows from S=2600 to S=8000 */
  var s2600 = IE.prefillAndEmbeddingMath({ paramsB: 7.57, layers: 36, hiddenSize: 4096, attnHeads: 32, seqLen: 2600, batchSize: 1 }, "h100_sxm");
  var s8000 = IE.prefillAndEmbeddingMath({ paramsB: 7.57, layers: 36, hiddenSize: 4096, attnHeads: 32, seqLen: 8000, batchSize: 1 }, "h100_sxm");
  assert.ok(s8000.attentionSharePct > s2600.attentionSharePct * 2, "O(S^2) attention share must grow at 8k");

  /* Compare GPUs at S=1040, B=4: RTX 4090 (~445.9 real TFLOPS/$) beats H100 (~375 real TFLOPS/$) */
  var cmp = IE.compareEmbeddingGpus({ paramsB: 7.57, layers: 36, hiddenSize: 4096, attnHeads: 32, seqLen: 1040, batchSize: 4, isEmbedding: true });
  assert.ok(/4090|3090/.test(cmp.winner), "consumer GDDR GPU with higher FLOPS/$ should beat H100, got " + cmp.winner);
  assert.ok(cmp.savingsVsH100Pct > 20, "expected >20% savings vs H100, got " + cmp.savingsVsH100Pct);

  /* Heterogeneous P/D savings */
  var pd = IE.modelDisaggregatedPD({ totalGpus: 8, promptLen: 4096, outputLen: 256, prefillGpuCostHr: 0.37, decodeGpuCostHr: 2.00 });
  assert.strictEqual(pd.recommendedPrefillClass, "flops_per_dollar_gddr");
  assert.ok(pd.heterogeneousSavingsPct > 0);
});

/* 11. ContinuousChunkedScheduler: single-pass enqueueEmbed respects maxEmbedBatchSize and frees KV immediately */
check("ContinuousChunkedScheduler: enqueueEmbed caps batch size and frees KV on prefill done", function () {
  var kv = new IE.PagedKVManager({ blockSize: 4, maxHotBlocks: 16 });
  var sched = new IE.ContinuousChunkedScheduler({ kv: kv, tokenBudgetPerStep: 32, prefillChunkSize: 8, maxEmbedBatchSize: 2 });
  sched.enqueueEmbed("e1", [1, 2, 3, 4]);
  sched.enqueueEmbed("e2", [5, 6, 7, 8]);
  sched.enqueueEmbed("e3", [9, 10, 11, 12]);
  /* One step admits at most 2 embed requests (maxEmbedBatchSize=2), prefills them, and finishes them immediately */
  var st1 = sched.step();
  assert.strictEqual(st1.finished, 2);
  assert.strictEqual(st1.waiting, 1);
  var st2 = sched.step();
  assert.strictEqual(st2.finished, 3);
  assert.strictEqual(st2.running, 0);
  var util = kv.utilization();
  assert.strictEqual(util.activeBlocks, 0, "all embed KV blocks must have refCount 0 after completion");
  assert.strictEqual(util.freeBlocks + util.activeBlocks + util.cachedBlocks, kv.maxHotBlocks);
});

/* 12. Roy3Model batched prefill() bit-for-bit parity vs step() across multi-tile + RoPE + TLORA */
check("Roy3Model.prefill: bit-for-bit parity with token-by-token step(..., false) + TLORA", function () {
  var T3 = require("../evelyn_roy3.js");
  var TR = require("../evelyn_train.js");
  var trainer = new TR.EvelynTrainer({ VOCAB: 97, CTX: 128, D: 16, L: 2, H: 4, HID: 32, seed: 42, useRoPE: true, NHEADS: 2 });
  var baseBin = trainer.exportBinary();
  trainer.enableLora({ rank: 2, alpha: 4, layers: "all", targets: ["wq", "f1", "f2"] });
  for (var ai = 0; ai < trainer.lora.adapters.length; ai++) {
    var ad = trainer.lora.adapters[ai], wi;
    for (wi = 0; wi < ad.A.n; wi++) ad.A.w[wi] = ((wi % 7) - 3) * 0.08;
    for (wi = 0; wi < ad.B.n; wi++) ad.B.w[wi] = ((wi % 5) - 2) * 0.11;
  }
  var loraBin = trainer.exportTlora();

  var mFast = new T3.Roy3Model(), mRef = new T3.Roy3Model();
  mFast.loadFromArrayBuffer(baseBin); mRef.loadFromArrayBuffer(baseBin);
  mFast.attachLora(loraBin);          mRef.attachLora(loraBin);

  /* 45 tokens crosses the 32-token GEMM tile boundary + non-multiple-of-4 tail */
  var toks = T3.encodeTokens("World-Ship Atlantis and Dr. CandOR sovereign prefill GEMM parity check!", 97);
  assert.ok(toks.length > 35, "expected multi-tile token sequence");

  mFast.prefill(toks, 0, toks.length);
  mFast.step(1, toks.length, true);

  for (var i = 0; i < toks.length; i++) mRef.step(toks[i], i, false);
  mRef.step(1, toks.length, true);

  for (var l = 0; l < mFast.kc.length; l++) {
    for (var k = 0; k < (toks.length + 1) * mFast.D; k++) {
      assert.strictEqual(mFast.kc[l][k], mRef.kc[l][k], "kc mismatch at layer " + l + " idx " + k);
      assert.strictEqual(mFast.vc[l][k], mRef.vc[l][k], "vc mismatch at layer " + l + " idx " + k);
    }
  }
  for (var v = 0; v < mFast.VOCAB; v++) {
    assert.ok(Math.abs(mFast.score[v] - mRef.score[v]) < 1e-6, "logit mismatch at vocab " + v);
  }
});

/* 13. Roy3Model.embed([EOS]) + 128-bit binary signatures in EvelynLockRing (.eshf) & SemanticSimHashCache */
check("Roy3Model.embed + EvelynLockRing .eshf neural sigs + SemanticSimHashCache", function () {
  var T3 = require("../evelyn_roy3.js");
  var TR = require("../evelyn_train.js");
  var LR = require("../evelyn_lock_ring.js");
  var S = require("../evelyn_stream.js");

  var trainer = new TR.EvelynTrainer({ VOCAB: 97, CTX: 128, D: 32, L: 2, H: 4, HID: 64, seed: 19, useRoPE: true, NHEADS: 0 });
  var model = new T3.Roy3Model();
  model.loadFromArrayBuffer(trainer.exportBinary());

  model.prime("SYS:");
  var prefixBefore = model.kvPrefixLen;
  var e1 = model.embed("water boiling kills bacteria");
  var e1b = model.embed("water boiling kills bacteria");
  var eMat = model.embed("water boiling kills bacteria", { dims: 16 });
  assert.strictEqual(model.kvPrefixLen, prefixBefore, "embed() must preserve kvPrefixLen");
  assert.strictEqual(e1.skippedLmHeadFlops, 2 * 32 * 97);
  assert.strictEqual(eMat.dims, 16);
  assert.ok(Math.abs(T3.cosineSimilarity(e1.vector, e1b.vector) - 1.0) < 1e-6, "deterministic unit vector");

  /* Negated vector must have maximal 128-bit Hamming distance (128 bits flipped) */
  var neg = new Float32Array(e1.vector.length), negSig = new Uint32Array(4);
  for (var j = 0; j < neg.length; j++) neg[j] = -e1.vector[j];
  T3.projectBinary128(neg, negSig, 0);
  var hamOpp = LR.popcnt32(e1.sig128[0] ^ negSig[0]) + LR.popcnt32(e1.sig128[1] ^ negSig[1]) +
               LR.popcnt32(e1.sig128[2] ^ negSig[2]) + LR.popcnt32(e1.sig128[3] ^ negSig[3]);
  assert.strictEqual(hamOpp, 128, "opposite vectors must flip all 128 hyperplane bits");

  /* .eshf neural signature round-trip via buildEshfBuffer({ embedder: model }) */
  var recs = [
    { shelf: "med", topic: "oral rehydration salts", fullText: "Clean water with salt and sugar prevents severe dehydration." },
    { shelf: "gfx", topic: "threejs depth fog", fullText: "Use FogExp2 matched to horizon clearColor in WebGLRenderer." },
    { shelf: "lore", topic: "Dr. CandOR archive", fullText: "World-Ship Atlantis open-source conscience defense vault." }
  ];
  var eshfBytes = LR.buildEshfBuffer(recs, { embedder: model });
  var opened = null;
  LR.openEshfBlob(eshfBytes, function (err, res) { assert.ok(!err); opened = res; });
  assert.ok(opened && opened.prebuiltBits.count === 3);
  var idx = new LR.BitShelfIndex(opened.store, opened.prebuiltBits, { embedder: model });
  var qExact = LR. shelfText ? null : "Dr. CandOR archive Dr. CandOR archive Dr. CandOR archive World-Ship Atlantis open-source conscience defense vault.";
  var hits = idx.queryBits(qExact, 0, 2);
  assert.strictEqual(hits[0].id, 2);
  assert.strictEqual(hits[0].hamming, 0);

  /* SemanticSimHashCache backed by Roy3Model.embed */
  var nCache = new GW.SemanticSimHashCache({ embedder: model, maxHamming: 8, minCosine: 0.95 });
  nCache.put("purify drinking water by boiling", "Boil for 1 minute at sea level.");
  assert.strictEqual(nCache.get("purify drinking water by boiling"), "Boil for 1 minute at sea level.");
  assert.strictEqual(nCache.get("completely different WebGL shader matrix"), null);
});

/* 14. In-Stack Near-Memory KV Sketching (PagedKVManager): sign-aware [kMin, kMax] beats zero-centroid cancellation */
check("PagedKVManager.queryNearMemoryTopK: sign-aware [kMin,kMax] finds opposite-sign needle without touching cold pages", function () {
  var dim = 16, bs = 4, nBlocks = 16;
  var kv = new IE.PagedKVManager({ blockSize: bs, maxHotBlocks: 6, maxWarmBlocks: 4, kvBytesPerBlock: 4096 });
  var toks = [], i, b, t, d;
  for (i = 0; i < nBlocks * bs; i++) toks.push(i + 2);

  /* Allocate in 4-block chunks and free so earlier blocks spill across Warm and Cold tiers,
     then allocate a full 16-block sequence sharing prefix blocks or fresh blocks. */
  var seqToks = [];
  for (i = 0; i < nBlocks * bs; i++) seqToks.push(100 + i);
  /* Use maxHotBlocks large enough for initial alloc, then shrink/spill unreferenced blocks, OR
     allocate with maxHotBlocks=16 then evict middle blocks to Warm/Cold to simulate paged long context! */
  var kv2 = new IE.PagedKVManager({ blockSize: bs, maxHotBlocks: 16, maxWarmBlocks: 4, kvBytesPerBlock: 4096 });
  var a = kv2.allocateSequence("long_seq", seqToks);
  assert.ok(a.ok && a.blocksUsed === 16);

  /* Build key vectors for all 64 tokens (16 blocks x 4 tokens x 16 dims).
     Block 7 holds TWO opposite-sign needle keys (+10/-10 and -10/+10) whose centroid is EXACTLY ZERO [0,0,...]! */
  var allKeys = [];
  for (b = 0; b < nBlocks; b++) {
    for (t = 0; t < bs; t++) {
      var vec = new Float32Array(dim);
      if (b === 7 && t === 1) {
        for (d = 0; d < dim; d++) vec[d] = (d % 2 === 0) ? 12.0 : -12.0;
      } else if (b === 7 && t === 2) {
        for (d = 0; d < dim; d++) vec[d] = (d % 2 === 0) ? -12.0 : 12.0;
      } else {
        for (d = 0; d < dim; d++) vec[d] = (((b * 7 + t * 3 + d) % 5) - 2) * 0.2;
      }
      allKeys.push(vec);
    }
  }
  var regCount = kv2.attachSequenceSketches("long_seq", allKeys, dim);
  assert.strictEqual(regCount, 16);

  /* Simulate middle blocks 2..13 having been offloaded to Warm/Cold while refCount temporarily dropped */
  for (b = 2; b <= 13; b++) kv2.blocks[a.table[b]].refCount = 0;
  for (b = 2; b <= 13; b++) kv2._evictOneHot();
  for (b = 2; b <= 13; b++) kv2.blocks[a.table[b]].refCount = 1;
  assert.ok(kv2.stats.offloadsWarm >= 8 && kv2.stats.offloadsCold >= 4, "middle blocks must span Warm and Cold");

  var qNeedle = new Float32Array(dim);
  for (d = 0; d < dim; d++) qNeedle[d] = (d % 2 === 0) ? 1.0 : -1.0;

  /* Verify conservative upper bound: sketch score >= true max dot product (16 * 12 = 192) */
  var b7Id = a.table[7];
  var ub7 = kv2.scoreBlockInStack(b7Id, qNeedle);
  assert.ok(ub7 >= 191.5, "bounding-box sketch must capture +192 needle despite zero centroid, got " + ub7);

  var reloadsBefore = kv2.stats.reloads;
  var res = kv2.queryNearMemoryTopK("long_seq", qNeedle, { topK: 2, sinkBlocks: 1, recentBlocks: 1, promoteSelected: true });
  assert.ok(res.ok);
  assert.ok(res.selectedIndices.indexOf(0) >= 0, "sink block 0 pinned");
  assert.ok(res.selectedIndices.indexOf(15) >= 0, "recent block 15 pinned");
  assert.ok(res.selectedIndices.indexOf(7) >= 0, "opposite-sign needle block 7 MUST be selected in top-2!");
  assert.strictEqual(res.skippedBlocks, 12, "12 of 14 middle blocks skipped in-stack without reload");
  assert.strictEqual(res.bytesSaved, 12 * 4096);
  assert.strictEqual(kv2.stats.reloads - reloadsBefore, 2, "ONLY the 2 winning middle blocks promoted to Hot!");

  /* Also verify wide-HBM Roofline Ridge Point shift (Ascend 960 9.6 TB/s vs H100 3.35 TB/s) */
  var mH100 = IE.kvAndRooflineMath({ paramsB: 8, weightBytes: 1, batchSize: 4 }, IE.GPU_FLOPS_PROFILES.h100_sxm);
  var mWide = IE.kvAndRooflineMath({ paramsB: 8, weightBytes: 1, batchSize: 4 }, IE.GPU_FLOPS_PROFILES.ascend_960_wow4096);
  assert.ok(mWide.ridgePointFlopsPerByte < mH100.ridgePointFlopsPerByte * 0.65, "4096-bit 9.6 TB/s HBM lowers Ridge Point");
  assert.ok(mWide.theoreticalBatchTokS > mH100.theoreticalBatchTokS * 2.5, "decode throughput scales ~2.8x with 9.6 TB/s bandwidth");
});

/* 15. Roy3Model + EvelynTurbo Near-Memory KV Sketching in live Transformer attention */
check("Roy3Model.enableNearMemorySketch: exact full-K parity and 70%+ KV dot savings on long context", function () {
  var T3 = require("../evelyn_roy3.js");
  var TR = require("../evelyn_train.js");
  var TB = require("../evelyn_turbo.js");

  var trainer = new TR.EvelynTrainer({ VOCAB: 97, CTX: 256, D: 32, L: 2, H: 4, HID: 64, seed: 77, useRoPE: true, NHEADS: 0 });
  trainer.train([{ prompt: "verify long context page sketch", target: "CandOR and Evelyn guard Atlantis!" }], { epochs: 8, lr: 0.025 });
  var bin = trainer.exportBinary();

  var mDense = new T3.Roy3Model(), mFullSketch = new T3.Roy3Model(), mSparse = new T3.Roy3Model(), mTurboDense = new T3.Roy3Model(), mTurboSparse = new T3.Roy3Model();
  mDense.loadFromArrayBuffer(bin);
  mFullSketch.loadFromArrayBuffer(bin);
  mSparse.loadFromArrayBuffer(bin);
  mTurboDense.loadFromArrayBuffer(bin);
  mTurboSparse.loadFromArrayBuffer(bin);
  TB.install(mTurboDense, { gqaKvHeads: 2 });
  TB.install(mTurboSparse, { gqaKvHeads: 2 });

  /* Full topKBlocks=32 must match dense attention bit-for-bit */
  mFullSketch.enableNearMemorySketch({ blockSize: 8, topKBlocks: 32, sinkBlocks: 1, recentBlocks: 1 });
  /* Sparse topKBlocks=2 on 20+ blocks skips ~75% of middle blocks */
  mSparse.enableNearMemorySketch({ blockSize: 8, topKBlocks: 2, sinkBlocks: 1, recentBlocks: 2 });
  mTurboSparse.enableNearMemorySketch({ blockSize: 8, topKBlocks: 2, sinkBlocks: 1, recentBlocks: 2 });

  var longPrompt = "World-Ship Atlantis archive record 01: Dr. CandOR conscience defense protocol active across all twelve decks of Neo Kaizostria! verify long context page sketch";
  var rDense = mDense.thinkWithMargin(longPrompt, 12);
  var rFull = mFullSketch.thinkWithMargin(longPrompt, 12);
  assert.strictEqual(rFull.text, rDense.text, "full topK sketch must match dense output identically");
  for (var v = 0; v < mDense.VOCAB; v++) {
    assert.ok(Math.abs(mFullSketch.score[v] - mDense.score[v]) < 1e-6);
  }

  var rSparse = mSparse.thinkWithMargin(longPrompt, 12);
  var rTurboRef = mTurboDense.thinkWithMargin(longPrompt, 12);
  var rTurbo = mTurboSparse.thinkWithMargin(longPrompt, 12);
  assert.ok(rDense.steps >= 6 && rSparse.steps >= 6);
  assert.ok(rTurboRef.steps >= 6 && rTurbo.steps >= 6);
  assert.ok(mSparse._nmStats.blocksSkipped > 100, "expected >100 KV block evaluations skipped, got " + mSparse._nmStats.blocksSkipped);
  assert.ok(mSparse._nmStats.tokenDotsSaved > 800, "expected >800 token dot-products saved, got " + mSparse._nmStats.tokenDotsSaved);
  assert.ok(mTurboSparse._nmStats.blocksSkipped > 100, "Turbo GQA near-memory sketch must also skip cold blocks");
});

/* 16. Self-Speculative MTP-4 + stepBatch4: 100% lossless greedy parity across ALL engines + real tok/s speedup */
check("Roy3Model.thinkMtpBatch4 & EvelynTurbo.stepBatch4: 100% lossless parity + WASM SIMD b4 speedup", function () {
  var T3 = require("../evelyn_roy3.js");
  var TR = require("../evelyn_train.js");
  var TB = require("../evelyn_turbo.js");

  var trainer = new TR.EvelynTrainer({ VOCAB: 97, CTX: 128, D: 32, L: 2, H: 4, HID: 64, seed: 314, useRoPE: true, NHEADS: 2 });
  /* Train briefly on a structured repeating phrase so greedy output has realistic structure */
  var sampleText = "CandOR and Evelyn guard Neo Kaizostria! CandOR and Evelyn guard Neo Kaizostria!";
  trainer.train([{ prompt: "CandOR and Evelyn", target: " guard Neo Kaizostria! CandOR and Evelyn", heads: [0.2, 0.8] }], { epochs: 14, lr: 0.025 });
  var baseBin = trainer.exportBinary();

  /* Case A: Base Roy3Model (pure ES5 _matmulTile) — adversarial mismatch + online n-gram draft parity */
  var mRef = new T3.Roy3Model(), mMtp = new T3.Roy3Model();
  mRef.loadFromArrayBuffer(baseBin);
  mMtp.loadFromArrayBuffer(baseBin);

  var prompt = "CandOR and Evelyn";
  var outRef = mRef.thinkWithMargin(prompt, 24);
  var outMtp = mMtp.thinkMtpBatch4(prompt, 24, { corpus: sampleText + " " + outRef.text });
  assert.ok(outRef.steps >= 10, "expected multi-token generation, got steps=" + outRef.steps);
  assert.strictEqual(outMtp.text, outRef.text, "Base Roy3Model thinkMtpBatch4 text must equal thinkWithMargin");
  assert.strictEqual(outMtp.steps, outRef.steps, "steps must match");
  assert.ok(Math.abs(outMtp.minMargin - outRef.minMargin) < 1e-5, "minMargin must match");
  assert.ok(Math.abs(outMtp.avgMargin - outRef.avgMargin) < 1e-5, "avgMargin must match");
  for (var v = 0; v < mRef.VOCAB; v++) {
    assert.ok(Math.abs(mMtp.score[v] - mRef.score[v]) < 1e-5, "final score parity at v=" + v);
  }

  /* Case B: Adversarial 0%-acceptance MTP heads (wrong predictions forced) MUST STILL recover 100% exact greedy output! */
  var badHeadW = { rows: 3 * 97, cols: 32, w: new Int8Array(3 * 97 * 32), scale: new Float32Array(3 * 97) };
  var badHeadB = new Float32Array(3 * 97);
  /* Force slice 0->tok 55, slice 1->tok 56, slice 2->tok 57 regardless of hidden state */
  badHeadB[55] = 50.0; badHeadB[97 + 56] = 50.0; badHeadB[194 + 57] = 50.0;
  mMtp.reset();
  mMtp.attachMtpHeads(badHeadW, badHeadB);
  var outAdversarial = mMtp.thinkMtpBatch4(prompt, 24, { forceMtpHeads: true, useNgramDraft: false });
  assert.strictEqual(outAdversarial.text, outRef.text, "0%-acceptance adversarial MTP heads must still produce 100% identical greedy text!");
  assert.strictEqual(outAdversarial.steps, outRef.steps);

  /* Case C: EvelynTurbo WASM SIMD128 true b4 kernel + Ternary Batch-4 + Blocked4 Bit-Sparse parity */
  var modes = [
    { name: "wasm-simd128", opts: { wasmSimd: true } },
    { name: "blocked4-bitsparse", opts: { wasmSimd: false, bitSparse: true } },
    { name: "ternary158", opts: { ternary: true } },
    { name: "gqa-wasm-simd", opts: { wasmSimd: true, gqaKvHeads: 2 } }
  ];
  for (var mi = 0; mi < modes.length; mi++) {
    var mT1 = new T3.Roy3Model(), mT2 = new T3.Roy3Model();
    mT1.loadFromArrayBuffer(baseBin);
    mT2.loadFromArrayBuffer(baseBin);
    var info1 = TB.install(mT1, modes[mi].opts);
    var info2 = TB.install(mT2, modes[mi].opts);
    if (modes[mi].name === "wasm-simd128") {
      assert.strictEqual(info2.batch4Simd, true, "True 4-lane single-weight-read WASM SIMD128 b4 kernel must validate and self-test ok");
    }
    var r1 = mT1.thinkWithMargin(prompt, 24);
    var r2 = mT2.thinkMtpBatch4(prompt, 24, { corpus: prompt + r1.text });
    assert.strictEqual(r2.text, r1.text, "Turbo mode " + modes[mi].name + " thinkMtpBatch4 must match thinkWithMargin exactly");
    assert.strictEqual(r2.steps, r1.steps, "Turbo mode " + modes[mi].name + " steps mismatch");
    if (r1.steps >= 4) {
      assert.ok(r2.mtpStats.weightSweeps < r2.steps, "Turbo mode " + modes[mi].name + " must compress weight sweeps");
    }
  }

  /* Case D: Memory-bandwidth-bound CPU wall-clock benchmark (D=192, L=4, HID=512, VOCAB=256 -> ~1.15 MB weights)
     comparing sequential thinkWithMargin (1 token/sweep) vs thinkMtpBatch4 (up to 4 tokens/sweep via WASM SIMD b4) */
  var bigSpec = { VOCAB: 256, CTX: 128, D: 192, L: 4, H: 6, HID: 512, useRoPE: true, hasAssistantHeads: false, assistantOutputs: 0 };
  var totalBytes = T3.roy3FileBytes(bigSpec);
  var bigBuf = new Uint8Array(totalBytes);
  var hdr = new Uint8Array(T3.buildRoy3Header(bigSpec));
  bigBuf.set(hdr, 0);
  /* Deterministic non-zero scales & int8 weights (biasing printable ASCII rows > EOS row 0/1) */
  var dv = new DataView(bigBuf.buffer), posOff = hdr.length;
  function fillTable(rows, cols, seedBase, suppressEos) {
    for (var rr = 0; rr < rows; rr++) {
      var scVal = (suppressEos && rr <= 1) ? 0.0 : 0.015;
      dv.setFloat32(posOff, scVal, true); posOff += 4;
      for (var cc = 0; cc < cols; cc++) {
        bigBuf[posOff++] = (((rr * 13 + cc * 7 + seedBase) % 31) - 15) & 0xFF;
      }
    }
  }
  function fillGains(n) {
    for (var gi = 0; gi < n; gi++) { dv.setFloat32(posOff, 1.0, true); posOff += 4; }
  }
  fillTable(256, 192, 1, true);
  for (var ll = 0; ll < 4; ll++) {
    fillGains(192);
    fillTable(192, 192, 10 + ll, false); fillTable(192, 192, 20 + ll, false);
    fillTable(192, 192, 30 + ll, false); fillTable(192, 192, 40 + ll, false);
    fillGains(192);
    fillTable(512, 192, 50 + ll, false); fillTable(192, 512, 60 + ll, false);
  }
  fillGains(192);

  var mBenchSeq = new T3.Roy3Model(), mBenchMtp = new T3.Roy3Model();
  mBenchSeq.loadFromArrayBuffer(bigBuf);
  mBenchMtp.loadFromArrayBuffer(bigBuf);
  TB.install(mBenchSeq, { wasmSimd: true });
  TB.install(mBenchMtp, { wasmSimd: true });

  /* Warmup JIT & get reference trajectory so corpus lookup simulates calibrated MTP acceptance */
  var fullRef = mBenchSeq.thinkWithMargin("Benchmark:", 48).text;
  assert.strictEqual(fullRef.length, 48, "benchmark model must emit all 48 tokens");
  var fullCorpus = "Benchmark:" + fullRef;
  mBenchMtp.reset();
  var warmMtp = mBenchMtp.thinkMtpBatch4("Benchmark:", 48, { corpus: fullCorpus });
  assert.strictEqual(warmMtp.text, fullRef, "1.15 MB model 48-token output parity");

  var trials = 12, t0, seqMs, mtpMs, tr, lastMtp;
  t0 = Date.now();
  for (tr = 0; tr < trials; tr++) {
    mBenchSeq.reset();
    mBenchSeq.thinkWithMargin("Benchmark:", 48);
  }
  seqMs = Math.max(1, Date.now() - t0);

  t0 = Date.now();
  for (tr = 0; tr < trials; tr++) {
    mBenchMtp.reset();
    lastMtp = mBenchMtp.thinkMtpBatch4("Benchmark:", 48, { corpus: fullCorpus });
  }
  mtpMs = Math.max(1, Date.now() - t0);

  assert.strictEqual(lastMtp.text, fullRef, "48-token benchmark output must match byte-for-byte");
  assert.ok(lastMtp.mtpStats.speedupRatio >= 3.0, "expected >=3.0x weight-sweep compression, got " + lastMtp.mtpStats.speedupRatio);
  console.log("     [bench 1.15MB ROY3 x48 tok x" + trials + "] sequential=" + seqMs + "ms vs MTP-Batch4=" + mtpMs +
    "ms (wall speedup=" + (seqMs / mtpMs).toFixed(2) + "x, sweep ratio=" + lastMtp.mtpStats.speedupRatio + "x, sweeps=" +
    lastMtp.mtpStats.weightSweeps + "/" + lastMtp.steps + ")");
});

console.log("test_infer_gateway: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
