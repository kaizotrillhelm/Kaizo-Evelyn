/* evelyn_elastic_ctx.js - Auto/manual context from 256 tokens to 1,048,576.
   Plans a window that fits free RAM, pages KV in 64-token blocks, pins attention
   sinks, spills cold pages through LZW, and returns YaRN RoPE factors.
   Plain ES5. file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Evelyn = null, Gov = null;
  try { Evelyn = isNode ? require("./evelyn_core.js") : (root.Oasis || root.Evelyn); } catch (e0) { Evelyn = null; }
  try { Gov = isNode ? require("./evelyn_token_governor.js") : root.EvelynTokenGovernor; } catch (e1) { Gov = null; }

  var HARD_MAX_CTX = 1048576;
  var MIN_CTX = 256;
  var PAGE = 64;
  var AUTO_TIERS = [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576];

  function kvBytesPerToken(spec) {
    spec = spec || {};
    var layers = spec.layers || spec.L || 1;
    var loops = spec.inferenceLoops || spec.trainLoops || spec.loops || 1;
    var kvHeads = spec.kvHeads || (spec.gqa && spec.gqa.kvHeads) || spec.H || spec.heads || 1;
    var headDim = spec.headDim || spec.HD || (spec.D && spec.H ? (spec.D / spec.H) : 64);
    var bytes = spec.bytesPerElem || 1;
    if (spec.quant === "q4") bytes = 0.5;
    else if (spec.quant === "q8" || spec.quant === "int8") bytes = 1;
    else if (spec.quant === "f16") bytes = 2;
    else if (spec.quant === "f32") bytes = 4;
    var scaleBytes = spec.roy3Scales ? 8 : 0; /* ks + vs float32 per virtual bank */
    var ropeBytes = spec.includeRope ? (headDim * 4) : 0; /* cos + sin float32[HD/2] once */
    return Math.max(1, Math.round(layers * loops * (kvHeads * headDim * 2 * bytes + scaleBytes) + ropeBytes));
  }

  /* Compute a necessary-but-not-excessive anti-freeze safety reserve for OS/compositor/GC:
     - When total RAM is known (live hardware): 8% of total RAM clamped to [512 MiB, 2048 MiB]
       (e.g. 1.3 GiB on 16 GB, 2.0 GiB max on 32-128 GB; smoothly steps down to 20% of free RAM
       when free RAM is already below reserve + 64 MiB on small/e-waste machines).
     - When only a synthetic freeBytes is passed (unit tests): 15% of freeBytes clamped to [4 MiB, 2048 MiB]. */
  function computeRamReserveBytes(freeBytes, totalBytes, explicitReserveBytes) {
    if (typeof explicitReserveBytes === "number" && explicitReserveBytes >= 0) {
      return Math.floor(explicitReserveBytes);
    }
    var MB = 1024 * 1024;
    var free = Math.max(0, Number(freeBytes) || 0);
    var total = Math.max(0, Number(totalBytes) || 0);
    var reserve;
    if (total > 0) {
      reserve = Math.round(total * 0.08);
      if (reserve < 512 * MB) reserve = 512 * MB;
      if (reserve > 2048 * MB) reserve = 2048 * MB;
      if (free <= reserve + 64 * MB) {
        reserve = Math.max(16 * MB, Math.floor(free * 0.20));
      }
    } else {
      reserve = Math.floor(free * 0.15);
      if (reserve < 4 * MB) reserve = Math.min(free >> 2, 4 * MB);
      if (reserve > 2048 * MB) reserve = 2048 * MB;
    }
    return Math.min(free, Math.max(0, reserve));
  }

  /* Necessary-but-not-excessive GPU VRAM anti-freeze reserve (prevents WDDM/Xorg display TDR & shared-RAM spill):
     8% of total VRAM clamped to [512 MiB, 1536 MiB], or 15% of free VRAM [256 MiB, 1536 MiB] when total is omitted.
     If live free VRAM is <= reserve, vramUsableBytes is 0 so an occupied card is never pushed into freeze/spill. */
  function computeVramReserveBytes(vramFreeBytes, vramTotalBytes, explicitReserveBytes) {
    if (typeof explicitReserveBytes === "number" && explicitReserveBytes >= 0) {
      return Math.floor(explicitReserveBytes);
    }
    var MB = 1024 * 1024;
    var free = Math.max(0, Number(vramFreeBytes) || 0);
    var total = Math.max(0, Number(vramTotalBytes) || 0);
    if (free <= 0) return 0;
    var reserve;
    if (total > 0) {
      reserve = Math.round(total * 0.08);
      if (reserve < 512 * MB) reserve = 512 * MB;
      if (reserve > 1536 * MB) reserve = 1536 * MB;
    } else {
      reserve = Math.floor(free * 0.15);
      if (reserve < 256 * MB) reserve = 256 * MB;
      if (reserve > 1536 * MB) reserve = 1536 * MB;
    }
    return reserve;
  }

  function probeHeadroom(opts) {
    opts = opts || {};
    var MB = 1024 * 1024;
    var free = 256 * MB, total = 0, syntheticFree = (typeof opts.freeBytes === "number");
    if (syntheticFree) {
      free = Math.max(0, opts.freeBytes);
      if (typeof opts.totalBytes === "number") total = Math.max(free, opts.totalBytes);
    } else if (isNode) {
      try {
        var osMod = require("os");
        free = osMod.freemem();
        total = osMod.totalmem();
      } catch (e) { free = 256 * MB; total = 0; }
    } else if (root.navigator && root.navigator.deviceMemory) {
      total = root.navigator.deviceMemory * 1024 * MB;
      free = Math.floor(total * 0.5);
    }

    var reserveBytes = computeRamReserveBytes(free, total, opts.reserveBytes);
    var rawUsable = Math.max(0, free - reserveBytes);
    var pressure = 1;
    if (Gov && Gov.sampleResources && !syntheticFree) {
      try {
        var sr = Gov.sampleResources();
        if (sr && sr.pressure >= 0.85) pressure = 2.0;
        else if (sr && sr.pressure >= 0.65) pressure = 1.35;
      } catch (e2) { pressure = 1; }
    } else if (Gov && Gov.pressure && typeof Gov.pressure === "function") {
      try { pressure = Gov.pressure() || 1; } catch (e3) { pressure = 1; }
    }

    /* An agent may have 1, 2, or 5 models loaded. The live window is not divided by that count:
       each model keeps the same floor and the same 1,048,576 ceiling. */
    var usable = Math.floor(rawUsable / Math.max(1.0, pressure));
    var minFloor = syntheticFree ? Math.min(8 * MB, Math.max(1024 * 1024, Math.floor(free * 0.5))) : Math.min(16 * MB, Math.max(1024 * 1024, rawUsable));
    usable = Math.max(minFloor, usable);

    var vramFree = opts.vramFreeBytes != null ? Number(opts.vramFreeBytes) : (opts.vramFreeMB ? opts.vramFreeMB * MB : 0);
    var vramTotal = opts.vramTotalBytes != null ? Number(opts.vramTotalBytes) : (opts.vramTotalMB ? opts.vramTotalMB * MB : 0);
    var vramReserve = computeVramReserveBytes(vramFree, vramTotal, opts.vramReserveBytes);
    var vramUsable = vramFree > vramReserve ? Math.floor(vramFree - vramReserve) : 0;
    if (opts.preferVram && vramFree > 0) {
      usable = vramUsable;
    } else if (vramUsable > usable) {
      usable = vramUsable;
    }

    return {
      freeBytes: free,
      totalBytes: total,
      reserveBytes: reserveBytes,
      usableBytes: usable,
      vramFreeBytes: vramFree,
      vramTotalBytes: vramTotal,
      vramReserveBytes: vramReserve,
      vramUsableBytes: vramUsable,
      pressure: pressure
    };
  }

  function parseCtxToken(text) {
    var s = String(text || "").trim().toLowerCase().replace(/,/g, "");
    if (!s || s === "auto" || s === "max" || s === "hw") return { mode: "auto" };
    var m = /^(\d+(?:\.\d+)?)(k|m)?$/.exec(s);
    if (!m) return { mode: "manual", ctx: MIN_CTX };
    var n = Number(m[1]);
    if (m[2] === "k") n *= 1000;
    if (m[2] === "m") n *= 1000000;
    n = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, n | 0));
    return { mode: "manual", ctx: n };
  }

  function planContextWindow(opts) {
    opts = opts || {};
    var mode = opts.mode || "auto";
    var spec = opts.spec || { L: opts.L || 6, H: opts.H || 8, D: opts.D || 256, bytesPerElem: 1 };
    var bpt = kvBytesPerToken(spec);
    var room = probeHeadroom(opts);
    var hotBudget = opts.hotBudgetBytes !== undefined ? opts.hotBudgetBytes : room.usableBytes;
    var maxFitRaw = Math.floor(hotBudget / Math.max(1, bpt));
    var maxFitAligned = maxFitRaw >= HARD_MAX_CTX
      ? HARD_MAX_CTX
      : Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, (maxFitRaw >> 6) << 6));
    var want = mode === "manual" ? (opts.maxCtx || opts.ctx || MIN_CTX) : 0;
    var ctx, i, spill = false, tier = AUTO_TIERS[0];
    if (mode === "manual") {
      ctx = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, want | 0));
      if (ctx * bpt > hotBudget) spill = true;
      for (i = 0; i < AUTO_TIERS.length; i++) if (AUTO_TIERS[i] <= ctx) tier = AUTO_TIERS[i];
    } else if (opts.continuous) {
      ctx = maxFitAligned;
      for (i = 0; i < AUTO_TIERS.length; i++) if (AUTO_TIERS[i] <= ctx) tier = AUTO_TIERS[i];
      if (opts.prefer && opts.prefer < ctx) ctx = opts.prefer;
    } else {
      ctx = AUTO_TIERS[0];
      for (i = 0; i < AUTO_TIERS.length; i++) {
        if (AUTO_TIERS[i] * bpt <= hotBudget) { ctx = AUTO_TIERS[i]; tier = ctx; }
      }
      /* When free RAM after anti-freeze reserve fits past a power-of-two tier, step up to 64-aligned hardware max if maximize!==false */
      if (opts.maximize !== false && maxFitAligned > ctx) {
        ctx = maxFitAligned;
      }
      if (opts.prefer && opts.prefer < ctx) ctx = opts.prefer;
    }
    var syntheticPlan = typeof opts.freeBytes === "number" && typeof opts.totalBytes !== "number" && !opts.machineClass;
    if (!syntheticPlan && mode !== "manual") {
      var Roy3Plan = null;
      try { Roy3Plan = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3; } catch (eRoy) { Roy3Plan = null; }
      if (Roy3Plan && Roy3Plan.planContextPool) {
        var bounds = Roy3Plan.planContextPool(bpt, {
          totalBytes: room.totalBytes, cpuCount: opts.cpuCount,
          modelCount: opts.modelCount || opts.models || 1,
          hardwareMaxCtx: maxFitAligned,
          perModelFull: !!opts.perModelFull
        });
        var share0 = bounds.shares && bounds.shares[0];
        if (share0) {
          if (ctx > share0.maximumCtx) ctx = Math.max(MIN_CTX, share0.maximumCtx);
          if (bounds.fitsMinimum && ctx < share0.minimumCtx) ctx = share0.minimumCtx;
        }
      }
    }
    var pages = Math.ceil(ctx / PAGE);
    var hotPages = Math.max(1, Math.floor(hotBudget / Math.max(1, PAGE * bpt)));
    if (hotPages > pages) hotPages = pages;
    var nominalRoPE = (spec && spec.nominalCtx) || opts.nominalCtx || 2048;
    var sinkToks = opts.sinkTokens || 64;
    var localWin = opts.localWindow || Math.max(512, nominalRoPE - sinkToks);
    return {
      mode: mode, ctx: ctx, tier: tier, maxHardwareCtx: maxFitAligned,
      bytesPerToken: bpt, pageSize: PAGE,
      pages: pages, hotPages: hotPages, spill: spill || pages > hotPages,
      ropeNative: opts.ropeNative !== false,
      ropeManifoldCtx: nominalRoPE,
      sinkTokens: sinkToks, localWindow: localWin,
      hotBudgetBytes: hotBudget, usableBytes: room.usableBytes, reserveBytes: room.reserveBytes,
      freeBytes: room.freeBytes, vramUsableBytes: room.vramUsableBytes,
      vramReserveBytes: room.vramReserveBytes, hardMax: HARD_MAX_CTX
    };
  }

  function yarnRopeFactors(newCtx, nominalCtx, headDim, theta) {
    var nominal = Math.max(16, nominalCtx || newCtx);
    var scale = newCtx / nominal;
    var base = theta || 10000;
    if (scale > 1 && headDim > 2) base = base * Math.pow(scale, headDim / (headDim - 2));
    var mscale = scale <= 1 ? 1 : (0.1 * Math.log(scale) + 1);
    return { base: base, mscale: mscale, scale: scale };
  }

  function bytesToLatin1(u8) {
    var parts = [], i, n = u8.length, step = 4096;
    for (i = 0; i < n; i += step) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, Math.min(n, i + step))));
    }
    return parts.join("");
  }

  function PagedSparseKV(opts) {
    opts = opts || {};
    this.pageSize = opts.pageSize || PAGE;
    this.dim = opts.dim || 64;
    this.layers = opts.layers || 1;
    this.hotBudgetPages = opts.hotBudgetPages || 32;
    this.pages = [];
    this.spilled = 0;
  }

  PagedSparseKV.prototype._ensure = function (index) {
    while (this.pages.length <= index) {
      this.pages.push({ hot: null, warm: null, centroid: null, tokens: 0, sink: this.pages.length === 0 });
    }
    return this.pages[index];
  };

  PagedSparseKV.prototype.writeToken = function (pos, layer, vec) {
    var pi = (pos / this.pageSize) | 0;
    var page = this._ensure(pi);
    if (!page.hot) page.hot = new Float32Array(this.pageSize * this.dim);
    var off = (pos % this.pageSize) * this.dim, i;
    for (i = 0; i < this.dim && i < vec.length; i++) page.hot[off + i] = vec[i];
    page.tokens++;
    if (!page.centroid) page.centroid = new Float32Array(this.dim);
    var n = page.tokens;
    for (i = 0; i < this.dim && i < vec.length; i++) page.centroid[i] += (vec[i] - page.centroid[i]) / n;
    this._spillIfNeeded();
    return pi;
  };

  PagedSparseKV.prototype._spillIfNeeded = function () {
    var hot = 0, i, victim = -1;
    for (i = 0; i < this.pages.length; i++) if (this.pages[i].hot) hot++;
    if (hot <= this.hotBudgetPages) return;
    for (i = 1; i < this.pages.length; i++) {
      if (this.pages[i].hot && !this.pages[i].sink) { victim = i; break; }
    }
    if (victim < 0) return;
    var page = this.pages[victim];
    var u8 = new Uint8Array(page.hot.buffer);
    if (Evelyn && Evelyn.LZCodec) page.warm = Evelyn.LZCodec.compress(bytesToLatin1(u8));
    else page.warm = new Uint8Array(u8);
    page.hot = null;
    this.spilled++;
  };

  PagedSparseKV.prototype.topK = function (query, k, protect) {
    var scored = [], i, j, s, page;
    protect = protect || 0;
    for (i = 0; i < this.pages.length; i++) {
      page = this.pages[i];
      if (!page.centroid) continue;
      if (i < protect) { scored.push({ page: i, score: 1e9, sink: true }); continue; }
      s = 0;
      for (j = 0; j < this.dim && j < query.length; j++) s += page.centroid[j] * query[j];
      scored.push({ page: i, score: s, sink: !!page.sink });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored.slice(0, k || 4);
  };

  function ElasticContextController(opts) {
    opts = opts || {};
    this.spec = opts.spec || { L: 6, H: 8, D: 256 };
    this.mode = opts.mode || "auto";
    this.maxCtx = opts.maxCtx || HARD_MAX_CTX;
    this.plan = planContextWindow({ mode: this.mode, maxCtx: this.maxCtx, spec: this.spec, freeBytes: opts.freeBytes });
    this.kv = null;
  }

  ElasticContextController.prototype.set = function (text, extra) {
    extra = extra || {};
    var parsed = parseCtxToken(text);
    this.mode = parsed.mode;
    if (parsed.ctx) this.maxCtx = parsed.ctx;
    this.plan = planContextWindow({
      mode: this.mode, maxCtx: this.maxCtx, spec: this.spec,
      freeBytes: extra.freeBytes, sinkTokens: extra.sinkTokens, localWindow: extra.localWindow
    });
    return this.plan;
  };

  ElasticContextController.prototype.applyToModel = function (model, applyOpts) {
    applyOpts = applyOpts || {};
    if (!model) return this.plan;
    var nomCtx = model.nominalCtx || model.CTX || 2048;
    if (this.mode === "auto" && model.L && model.D) {
      this.spec = {
        L: model.L,
        H: model.H || 8,
        D: model.D,
        HD: model.HD || (model.H ? (model.D / model.H) : 32),
        nominalCtx: nomCtx,
        kvHeads: model._gqaKvHeads || (model.meta && model.meta.gqa && model.meta.gqa.kvHeads) || model.H || 8,
        inferenceLoops: model.inferenceLoops || model.trainLoops || 1,
        bytesPerElem: 1,
        roy3Scales: true,
        includeRope: !!model.useRoPE
      };
      this.plan = planContextWindow({ mode: this.mode, maxCtx: this.maxCtx, spec: this.spec });
    }
    var stretchRoPE = applyOpts.stretchRoPE === true;
    var yarn = stretchRoPE
      ? yarnRopeFactors(this.plan.ctx, nomCtx, model.HD || 32, model._ropeTheta)
      : { base: model._ropeTheta || 10000, mscale: 1, scale: 1 };
    if (this.plan.spill || (!stretchRoPE && this.plan.ctx > nomCtx)) {
      model.sinkTokens = this.plan.sinkTokens;
      model.localWindow = this.plan.localWindow;
    }
    model._yarnMscale = yarn.mscale;
    if (model.resizeContext && model.useRoPE && this.plan.ctx !== model.CTX) {
      try {
        model.resizeContext(this.plan.ctx, {
          ropeNative: !stretchRoPE,
          yarn: stretchRoPE,
          ropeBase: stretchRoPE ? yarn.base : undefined
        });
      } catch (e) { /* nominal may refuse a grow on a non-rope file */ }
    }
    return this.plan;
  };

  var API = {
    HARD_MAX_CTX: HARD_MAX_CTX, MIN_CTX: MIN_CTX, PAGE: PAGE, AUTO_TIERS: AUTO_TIERS,
    kvBytesPerToken: kvBytesPerToken, computeRamReserveBytes: computeRamReserveBytes,
    computeVramReserveBytes: computeVramReserveBytes, probeHeadroom: probeHeadroom,
    parseCtxToken: parseCtxToken, planContextWindow: planContextWindow, yarnRopeFactors: yarnRopeFactors,
    PagedSparseKV: PagedSparseKV, ElasticContextController: ElasticContextController
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynElasticCtx = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
