/* evelyn_cpu_probe.js - Measures real CPU stall pockets, cache cliffs, single-core MLP,
   branch misprediction penalty, superscalar port overlap, sparse bitmask speedup, Int8 vs Float32
   ratio, thermal drift, and LLM inter-token dead windows.
   Plain ES5, zero dependencies. Works in browser (file://, zero Node) AND Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") return performance.now();
    return Date.now();
  }

  function XorShift(seed) { this.s = (seed || 2463534242) >>> 0; }
  XorShift.prototype.nextU32 = function () {
    var x = this.s;
    x ^= (x << 13) >>> 0; x >>>= 0; x ^= x >>> 17; x ^= (x << 5) >>> 0; x >>>= 0;
    this.s = x; return x;
  };

  /* Pure-ES5 exact ctz32 via 256-byte L1-hot lookup table (zero float overflow) */
  var CTZ8 = new Uint8Array(256);
  (function () {
    for (var i = 1; i < 256; i++) { var b = 0, x = i; while ((x & 1) === 0) { x >>>= 1; b++; } CTZ8[i] = b; }
  })();
  function ctz32(v) {
    if (v & 0xFF) return CTZ8[v & 0xFF];
    if (v & 0xFF00) return 8 + CTZ8[(v >>> 8) & 0xFF];
    if (v & 0xFF0000) return 16 + CTZ8[(v >>> 16) & 0xFF];
    return 24 + CTZ8[(v >>> 24) & 0xFF];
  }

  /* Build a random single-cycle Hamiltonian pointer chain spaced 64 bytes (16 Int32s) apart
     so every hop touches a distinct cache line and defeats hardware sequential prefetchers. */
  function buildPointerRing(bytes, seed) {
    var lines = Math.max(16, (bytes / 64) | 0);
    var arr = new Int32Array(lines * 16);
    var order = new Int32Array(lines), i, j, tmp;
    for (i = 0; i < lines; i++) order[i] = i;
    var rng = new XorShift(seed || 777);
    for (i = lines - 1; i > 0; i--) {
      j = rng.nextU32() % (i + 1);
      tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    for (i = 0; i < lines; i++) {
      arr[order[i] * 16] = order[(i + 1) % lines] * 16;
    }
    return { arr: arr, lines: lines, order: order };
  }

  /* ======================================================================
     1. CACHE-HIERARCHY CLIFF PROBE (L1 -> L2 -> L3 -> DRAM ns/hop)
     ====================================================================== */
  function probeCacheCliffs(opts) {
    opts = opts || {};
    var sizesKB = opts.sizesKB || [8, 32, 128, 512, 2048, 8192, 16384];
    var hops = opts.hops || 1200000;
    var results = [], sink = 0, k, i;

    for (k = 0; k < sizesKB.length; k++) {
      var kb = sizesKB[k];
      var ring = buildPointerRing(kb * 1024, 100 + k);
      var arr = ring.arr, p = 0;
      /* warmup */
      for (i = 0; i < 40000; i++) p = arr[p];
      var t0 = nowMs();
      for (i = 0; i < hops; i++) p = arr[p];
      var dt = Math.max(0.001, nowMs() - t0);
      sink ^= p;
      results.push({ kb: kb, ms: Number(dt.toFixed(2)), nsPerHop: Number(((dt * 1e6) / hops).toFixed(2)) });
    }
    return { levels: results, sink: sink };
  }

  /* ======================================================================
     2. SINGLE-CORE MEMORY-LEVEL PARALLELISM (1-WAY vs 4-WAY COROUTINE CHASE)
     ====================================================================== */
  function probeMemoryParallelism(opts) {
    opts = opts || {};
    var kb = opts.kb || 16384; /* 16 MB: forces L3/DRAM misses */
    var totalHops = opts.hops || 1200000;
    var ring = buildPointerRing(kb * 1024, 4242);
    var arr = ring.arr, ord = ring.order, n = ring.lines, i;
    var p0 = ord[0] * 16, p1 = ord[(n >> 2)] * 16, p2 = ord[(n >> 1)] * 16, p3 = ord[((n * 3) >> 2)] * 16;

    /* 1-way serial chase */
    var t0 = nowMs();
    for (i = 0; i < totalHops; i++) p0 = arr[p0];
    var t1 = Math.max(0.001, nowMs() - t0);

    /* 4-way interleaved chase (same total number of loads, 4 independent misses in flight) */
    var qHops = (totalHops / 4) | 0;
    var t2 = nowMs();
    for (i = 0; i < qHops; i++) {
      p0 = arr[p0]; p1 = arr[p1]; p2 = arr[p2]; p3 = arr[p3];
    }
    var t4 = Math.max(0.001, nowMs() - t2);

    return {
      kb: kb,
      ns1Way: Number(((t1 * 1e6) / totalHops).toFixed(2)),
      ns4Way: Number(((t4 * 1e6) / totalHops).toFixed(2)),
      mlpSpeedup: Number((t1 / t4).toFixed(2)),
      sink: p0 ^ p1 ^ p2 ^ p3
    };
  }

  /* ======================================================================
     3. BRANCH MISPREDICTION PENALTY vs BRANCHLESS BITMASK
     ====================================================================== */
  function probeBranchPenalty(opts) {
    opts = opts || {};
    var n = 32768, reps = opts.reps || 800, i, r;
    var unsorted = new Uint8Array(n), sorted = new Uint8Array(n);
    var rng = new XorShift(9001);
    for (i = 0; i < n; i++) unsorted[i] = sorted[i] = rng.nextU32() & 255;
    sorted.sort();

    var s1 = 0, s2 = 0, s3 = 0;
    /* Sorted branched (~99.9% predicted) */
    var t0 = nowMs();
    for (r = 0; r < reps; r++) {
      for (i = 0; i < n; i++) if (sorted[i] >= 128) s1 += sorted[i];
    }
    var msSorted = Math.max(0.001, nowMs() - t0);

    /* Unsorted branched (~50% mispredicted) */
    t0 = nowMs();
    for (r = 0; r < reps; r++) {
      for (i = 0; i < n; i++) if (unsorted[i] >= 128) s2 += unsorted[i];
    }
    var msUnsorted = Math.max(0.001, nowMs() - t0);

    /* Unsorted branchless bitmask (0 mispredicts: -(val >> 7) is 0xFFFFFFFF or 0) */
    t0 = nowMs();
    for (r = 0; r < reps; r++) {
      for (i = 0; i < n; i++) { var v = unsorted[i]; s3 += v & (-(v >> 7)); }
    }
    var msBranchless = Math.max(0.001, nowMs() - t0);

    var totalItems = n * reps;
    return {
      msSorted: Number(msSorted.toFixed(2)),
      msUnsorted: Number(msUnsorted.toFixed(2)),
      msBranchless: Number(msBranchless.toFixed(2)),
      mispredictPenaltyNs: Number((((msUnsorted - msSorted) * 1e6) / (totalItems * 0.5)).toFixed(2)),
      branchlessGain: Number((msUnsorted / msBranchless).toFixed(2)),
      exactMatch: (s1 === s2 && s2 === s3),
      sink: s1
    };
  }

  /* ======================================================================
     4. SUPERSCALAR PORT COMPLEMENTARITY (INT BITWISE + FLOAT32 OVERLAP)
     ====================================================================== */
  function probePortOverlap(opts) {
    opts = opts || {};
    var iters = opts.iters || 25000000, i;
    var xi = 0x12345678, xf = 1.12345;

    var t0 = nowMs();
    for (i = 0; i < iters; i++) {
      xi = (xi ^ (xi >>> 13)) | 0;
      xi = (xi + (xi << 5) + 0x9e3779b1) | 0;
    }
    var msInt = Math.max(0.001, nowMs() - t0);

    t0 = nowMs();
    for (i = 0; i < iters; i++) {
      xf = xf * 0.9999993 + 0.0000007;
      xf = xf * 1.0000004 - 0.0000002;
    }
    var msFp = Math.max(0.001, nowMs() - t0);

    var yi = 0x12345678, yf = 1.12345;
    t0 = nowMs();
    for (i = 0; i < iters; i++) {
      yi = (yi ^ (yi >>> 13)) | 0;
      yi = (yi + (yi << 5) + 0x9e3779b1) | 0;
      yf = yf * 0.9999993 + 0.0000007;
      yf = yf * 1.0000004 - 0.0000002;
    }
    var msBoth = Math.max(0.001, nowMs() - t0);

    return {
      msInt: Number(msInt.toFixed(2)),
      msFp: Number(msFp.toFixed(2)),
      msInterleaved: Number(msBoth.toFixed(2)),
      overlapRatio: Number(((msInt + msFp) / msBoth).toFixed(2)), /* > 1.0 = real port overlap! */
      sink: xi ^ yi ^ (xf | 0) ^ (yf | 0)
    };
  }

  /* ======================================================================
     5. DUAL-MEANING ZERO SKIPPING (BITMASK CTZ vs DENSE) & POTATO INT8 vs F32
     ====================================================================== */
  function probeSparsityAndMath(opts) {
    opts = opts || {};
    var rows = 96, cols = 256, reps = opts.reps || 800, r, c, rep;
    var w = new Int8Array(rows * cols), xF = new Float32Array(cols), xQ = new Int8Array(cols);
    var maskWords = new Uint32Array(cols >> 5);
    var rng = new XorShift(555);
    for (c = 0; c < rows * cols; c++) w[c] = (rng.nextU32() % 255) - 127;
    /* 80% zeros (typical post-ReLU activation) */
    for (c = 0; c < cols; c++) {
      if ((rng.nextU32() % 10) < 2) {
        xF[c] = ((rng.nextU32() % 100) + 1) * 0.01;
        xQ[c] = (rng.nextU32() % 120) + 1;
        maskWords[c >> 5] |= (1 << (c & 31));
      }
    }

    var y1 = new Float32Array(rows), y2 = new Float32Array(rows), y3 = new Float32Array(rows);
    /* A. Dense Float32 */
    var t0 = nowMs();
    for (rep = 0; rep < reps; rep++) {
      for (r = 0; r < rows; r++) {
        var s = 0, base = r * cols;
        for (c = 0; c < cols; c++) s += w[base + c] * xF[c];
        y1[r] = s;
      }
    }
    var msDenseF32 = Math.max(0.001, nowMs() - t0);

    /* B. Dense Int8xInt8 (EvelynPotato style) */
    t0 = nowMs();
    for (rep = 0; rep < reps; rep++) {
      for (r = 0; r < rows; r++) {
        var acc = 0, base2 = r * cols;
        for (c = 0; c < cols; c++) acc = (acc + w[base2 + c] * xQ[c]) | 0;
        y2[r] = acc;
      }
    }
    var msDenseInt8 = Math.max(0.001, nowMs() - t0);

    /* C. Bitmask ctz32 jumping (zeros actively skip columns!) */
    var nWords = maskWords.length;
    t0 = nowMs();
    for (rep = 0; rep < reps; rep++) {
      for (r = 0; r < rows; r++) {
        var sp = 0, base3 = r * cols;
        for (var wi = 0; wi < nWords; wi++) {
          var m = maskWords[wi] >>> 0, wOff = wi << 5;
          while (m !== 0) {
            var bit = ctz32(m);
            var col = wOff + bit;
            sp += w[base3 + col] * xF[col];
            m = (m & (m - 1)) >>> 0;
          }
        }
        y3[r] = sp;
      }
    }
    var msBitmask = Math.max(0.001, nowMs() - t0);

    return {
      msDenseF32: Number(msDenseF32.toFixed(2)),
      msDenseInt8: Number(msDenseInt8.toFixed(2)),
      msBitmaskCtz: Number(msBitmask.toFixed(2)),
      bitmaskSpeedup: Number((msDenseF32 / msBitmask).toFixed(2)),
      int8VsF32Ratio: Number((msDenseF32 / msDenseInt8).toFixed(2)), /* > 1.0 => Potato Int8 is faster! */
      sink: y1[0] + y2[0] + y3[0]
    };
  }

  /* ======================================================================
     6. THERMAL / BOOST-CLOCK DRIFT PROBE (DVFS UNDER SUSTAINED WORK)
     ====================================================================== */
  function probeThermalDrift(opts) {
    opts = opts || {};
    var buckets = opts.buckets || 8, work = opts.work || 8000000, b, i, x = 1.0001;
    var rates = [];
    for (b = 0; b < buckets; b++) {
      var t0 = nowMs();
      for (i = 0; i < work; i++) x = x * 0.9999997 + 0.0000004;
      var dt = Math.max(0.001, nowMs() - t0);
      rates.push(Number((work / (dt * 1e3)).toFixed(1))); /* Mops/sec */
    }
    return {
      mopsPerSecBuckets: rates,
      driftRatio: Number((rates[rates.length - 1] / Math.max(0.1, rates[0])).toFixed(2)),
      sink: x
    };
  }

  /* ======================================================================
     7. LIVE LLM INTER-TOKEN DEAD-WINDOW PROFILER (HOOKS EvelynGgufDriver!)
     ====================================================================== */
  function TokenGapProfiler() {
    this.gaps = [];
    this.lastAt = 0;
    this.tokens = 0;
  }
  TokenGapProfiler.prototype.reset = function () { this.gaps = []; this.lastAt = 0; this.tokens = 0; };
  TokenGapProfiler.prototype.onToken = function () {
    var t = nowMs();
    this.tokens++;
    if (this.lastAt > 0) this.gaps.push(t - this.lastAt);
    this.lastAt = t;
  };
  TokenGapProfiler.prototype.summary = function () {
    if (!this.gaps.length) return { tokens: this.tokens, p50Ms: 0, p90Ms: 0, totalFreeMs: 0 };
    var sorted = this.gaps.slice(0).sort(function (a, b) { return a - b; });
    var sum = 0, i;
    for (i = 0; i < sorted.length; i++) sum += sorted[i];
    return {
      tokens: this.tokens,
      p50Ms: Number(sorted[(sorted.length * 0.5) | 0].toFixed(2)),
      p90Ms: Number(sorted[Math.min(sorted.length - 1, (sorted.length * 0.9) | 0)].toFixed(2)),
      totalFreeMs: Number(sum.toFixed(1))
    };
  };

  /* ======================================================================
     8. AUTO-TUNER: TURNS MEASUREMENTS INTO EVELYN HARDWARE SETTINGS
     ====================================================================== */
  function recommendEvelynProfile(rep) {
    var lv = rep.cache.levels, l1Ns = lv[0].nsPerHop, l2KB = 256, l3KB = 4096, i;
    for (i = 1; i < lv.length; i++) {
      if (lv[i].nsPerHop > l1Ns * 2.2) { l2KB = lv[i - 1].kb; break; }
    }
    for (i = 1; i < lv.length; i++) {
      if (lv[i].nsPerHop > l1Ns * 5.0) { l3KB = lv[i - 1].kb; break; }
    }
    var usePotato = rep.sparsity.int8VsF32Ratio > 1.15;
    var rec = {
      estimatedHotCacheKB: l2KB,
      estimatedL3CliffKB: l3KB,
      recommendedRoy3Size: l2KB >= 512 ? "D=64 L=4 HID=128 (~360 KB, fits L2/L3)" : "D=32 L=2 HID=64 (~65 KB, fits L1/L2)",
      usePotatoInt8: usePotato,
      useBranchlessBitmasks: rep.branch.branchlessGain > 1.15,
      useBitmaskCtzSparsity: rep.sparsity.bitmaskSpeedup > 1.25,
      use4WayBatchInterleaving: rep.mlp.mlpSpeedup > 1.35,
      canOverlapIntAndFloat: rep.ports.overlapRatio > 1.15
    };
    return rec;
  }

  /* ======================================================================
     9. OLD-CARD / CUDA MAJOR REPORT (volta-forever ideas; no shim vendored)
     This PC has RTX 3090 (sm_86) and RTX 4060 Ti (sm_89). A requested CUDA
     major newer than the installed card is reported. The optional `vf` path
     for a Tesla V100 is named only — this machine does not have one.
     ====================================================================== */
  var KNOWN_CARDS = [
    { name: "RTX 3090", sm: "8.6", major: 8, minor: 6, role: "display_or_compute" },
    { name: "RTX 4060 Ti", sm: "8.9", major: 8, minor: 9, role: "display" }
  ];

  function reportCudaRequest(opts) {
    opts = opts || {};
    var wantMajor = opts.wantMajor !== undefined ? opts.wantMajor : null;
    var wantMinor = opts.wantMinor !== undefined ? opts.wantMinor : 0;
    var cards = opts.cards || KNOWN_CARDS;
    var i, bestMajor = 0, best = null, newerThanInstalled = false;
    for (i = 0; i < cards.length; i++) {
      if (cards[i].major > bestMajor) { bestMajor = cards[i].major; best = cards[i]; }
      else if (cards[i].major === bestMajor && (!best || cards[i].minor > best.minor)) best = cards[i];
    }
    if (wantMajor !== null && wantMajor > bestMajor) newerThanInstalled = true;
    if (wantMajor !== null && wantMajor === bestMajor && wantMinor > (best ? best.minor : 0)) newerThanInstalled = true;
    return {
      installed: cards.slice(0),
      best: best,
      requested: wantMajor === null ? null : { major: wantMajor, minor: wantMinor },
      newerThanInstalled: newerThanInstalled,
      note: newerThanInstalled
        ? "Requested CUDA compute capability is newer than every installed card on this PC."
        : "Installed cards cover the request, or no request was named.",
      vfPath: {
        name: "volta-forever (optional)",
        target: "Tesla V100 (sm_70)",
        availableOnThisPc: false,
        reason: "This PC has RTX 3090 and RTX 4060 Ti only; the vf / V100 instruction tables are not vendored."
      }
    };
  }

  function runAll(opts) {
    var rep = {
      cache: probeCacheCliffs(opts),
      mlp: probeMemoryParallelism(opts),
      branch: probeBranchPenalty(opts),
      ports: probePortOverlap(opts),
      sparsity: probeSparsityAndMath(opts),
      thermal: probeThermalDrift(opts),
      cuda: reportCudaRequest(opts)
    };
    rep.recommendation = recommendEvelynProfile(rep);
    return rep;
  }

  /* ======================================================================
     10. ARM64 /proc/cpuinfo & ANDROID big.LITTLE core_ctl PROBE
         (PhoneBorg ADR-007, ADR-009, ADR-034 ideas; dzaczek/phoneborg, Apache-2.0)
     ====================================================================== */
  function probeArmBigLittle(opts) {
    opts = opts || {};
    var PB = null;
    if (isNode) { try { PB = require("./evelyn_phoneborg_ark.js"); } catch (e) { PB = null; } }
    else PB = root.EvelynPhoneBorgArk || null;
    if (!PB) return { available: false };
    var feats = PB.parseCpuFeatures(opts.cpuinfo || "");
    var variant = PB.selectArmVariant(feats, opts.availableVariants);
    var allowed = opts.allowedCpus || PB.parseAllowedCpus(opts.procStatus || "");
    var threadPlan = PB.chooseBigLittleThreads(allowed, opts.maxFreqKHz || {}, opts.policy || "all");
    return {
      available: true,
      features: feats,
      variant: variant.variant,
      threads: threadPlan.threads,
      bigCores: threadPlan.bigCores,
      pinWithTaskset: threadPlan.pinWithTaskset
    };
  }

  if (isNode && require.main === module) {
    console.log("Running Evelyn CPU Probe...");
    console.log(JSON.stringify(runAll(), null, 2));
  }

  var API = {
    ctz32: ctz32,
    probeCacheCliffs: probeCacheCliffs,
    probeMemoryParallelism: probeMemoryParallelism,
    probeBranchPenalty: probeBranchPenalty,
    probePortOverlap: probePortOverlap,
    probeSparsityAndMath: probeSparsityAndMath,
    probeThermalDrift: probeThermalDrift,
    TokenGapProfiler: TokenGapProfiler,
    recommendEvelynProfile: recommendEvelynProfile,
    reportCudaRequest: reportCudaRequest,
    probeArmBigLittle: probeArmBigLittle,
    KNOWN_CARDS: KNOWN_CARDS,
    runAll: runAll
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCpuProbe = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
