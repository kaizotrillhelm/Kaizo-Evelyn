/* js/evelyn_matrix_gui.js
 * Pure-ES5 State, Hardware-Assignment Matrix, System-Resource Formatter, and
 * Topology-Aware Max-Context Calculator for Evelyn's Matrix Chat GUI.
 *
 * Powers both js/evelyn_matrix_gui.html and Tab 6 of js/index.html (file:// and http://),
 * as well as server-side validation in tools/evelyn_gui_server.js.
 * Plain ES5, zero external dependencies.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(rel, globName) {
    if (isNode) { try { return require(rel); } catch (_e) { return null; } }
    return root[globName] || null;
  }

  var Elastic = soft("./evelyn_elastic_ctx.js", "EvelynElasticCtx");
  var Roy3 = soft("./evelyn_roy3.js", "EvelynRoy3");
  var KaizoSub = soft("./kaizo_trillhelm_subagents.js", "KaizoTrillhelmSubagents");
  var KaizoNd = soft("./kaizo_trillhelm_nd_matrix.js", "KaizoTrillhelmNdMatrix");

  var DIRECTOR_NAME = "Kaizo Trillhelm";

  var MIN_CTX = (Elastic && Elastic.MIN_CTX) ? Elastic.MIN_CTX : 256;
  var HARD_MAX_CTX = (Elastic && Elastic.HARD_MAX_CTX) ? Elastic.HARD_MAX_CTX : 1048576;
  var SLIDER_MAX = 1000;

  /* =========================================================================
     1. EXECUTION TOPOLOGY MATRIX DEFINITIONS (SELECTABLE AT WILL)
     ========================================================================= */
  var MATRIX_MODES = [
    {
      id: "cpu_only",
      shortLabel: "1. CPU Evelyn Only",
      title: "CPU Evelyn Standalone (Zero GPU VRAM)",
      cpuSlot: "Evelyn (Coordinator + SIMD Workers)",
      gpu0Slot: "Idle (0 MiB)",
      gpu1Slot: "Idle (0 MiB)",
      interaction: "Offline shelf retrieval + deterministic solvers + CPU ROY3",
      speedProfile: "Instant <1 ms startup, zero GPU power",
      pins: {
        evelyn: { cpu: true, gpu0: false, gpu1: false },
        kaizo: { cpu: false, gpu0: false, gpu1: false },
        candor: { cpu: false, gpu0: false, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: false },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    },
    {
      id: "massive_evelyn",
      shortLabel: "2. Massive CPU + GPU(s) Evelyn",
      title: "Massive Simultaneous CPU Workers + Multi-GPU Evelyn Fleet",
      cpuSlot: "Evelyn Multi-Worker Pool + Tier-0 Fast-Path",
      gpu0Slot: "Evelyn Batched Replica (cuda:0)",
      gpu1Slot: "Evelyn Batched Replica (cuda:1)",
      interaction: "Double-ended work-stealing batch queue across all CPU cores & GPUs",
      speedProfile: "Maximum aggregate tok/s throughput on large batches",
      pins: {
        evelyn: { cpu: true, gpu0: true, gpu1: true },
        kaizo: { cpu: false, gpu0: false, gpu1: false },
        candor: { cpu: false, gpu0: false, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: false },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    },
    {
      id: "cpu_evelyn_gpu_others",
      shortLabel: "3. CPU Evelyn + GPU Other Models",
      title: "CPU Evelyn Orchestrating Specialist / External Models in GPU(s)",
      cpuSlot: "Evelyn Router + .eshf Notes + Speculative Draft + Sandbox Verifier",
      gpu0Slot: "Kaizo + CandOR (+ Optional External LLM)",
      gpu1Slot: "Phillips++ (+ Optional External LLM)",
      interaction: "CPU Evelyn drafts & checks; GPU specialists fuse logits & repair on critique",
      speedProfile: "100% GPU VRAM reserved for non-Evelyn specialist models",
      pins: {
        evelyn: { cpu: true, gpu0: false, gpu1: false },
        kaizo: { cpu: false, gpu0: true, gpu1: false },
        candor: { cpu: false, gpu0: true, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: true },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    },
    {
      id: "full_spectrum",
      shortLabel: "4. Full-Spectrum (CPU+GPU Evelyn + GPU Others)",
      title: "Full-Spectrum: CPU Evelyn + GPU Evelyn (+ .tlora) + Other GPU Models",
      cpuSlot: "Evelyn Router + Drafter + Parallel Worker + Castle Gate Verifier",
      gpu0Slot: "Evelyn (+ Auto .tlora) + CandOR",
      gpu1Slot: "Kaizo + Phillips++",
      interaction: "CPU->GPU Evelyn speculative verify + 4-model confidence-weighted logit fusion",
      speedProfile: "Highest cross-domain accuracy & confidence margin",
      pins: {
        evelyn: { cpu: true, gpu0: true, gpu1: false },
        kaizo: { cpu: false, gpu0: false, gpu1: true },
        candor: { cpu: false, gpu0: true, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: true },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    },
    {
      id: "tri_evelyn_1cpu_2gpu",
      shortLabel: "5. Tri-Evelyn (1 CPU + 1 GPU0 + 1 GPU1)",
      title: "Tri-Evelyn: 1 Evelyn on CPU + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1",
      cpuSlot: "1x Evelyn Coordinator & Speculative Drafter",
      gpu0Slot: "1x Evelyn (+ GPU0 .tlora Cartridge)",
      gpu1Slot: "1x Evelyn (+ GPU1 .tlora Cartridge)",
      interaction: "Exact shared-vocab speculative verify + dual-cartridge Evelyn logit fusion",
      speedProfile: "Fastest 100%-Evelyn multi-cartridge consensus",
      pins: {
        evelyn: { cpu: true, gpu0: true, gpu1: true },
        kaizo: { cpu: false, gpu0: false, gpu1: false },
        candor: { cpu: false, gpu0: false, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: false },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    },
    {
      id: "paired_islands_1cpu_2gpu",
      shortLabel: "6. Paired Islands (CPU + [Ev+Peer]@GPU0 + [Ev+Peer]@GPU1)",
      title: "Paired Dual-GPU Islands: 1 CPU Evelyn + [Evelyn+Peer]@GPU0 + [Evelyn+Peer]@GPU1",
      cpuSlot: "1x Evelyn Cross-Island Arbiter, Drafter & Sandbox Verifier",
      gpu0Slot: "Island 0 (In-VRAM): Evelyn + Kaizo / CandOR",
      gpu1Slot: "Island 1 (In-VRAM): Evelyn + Phillips++",
      interaction: "Zero-PCIe intra-VRAM logit fusion inside each GPU + cross-island consensus boost",
      speedProfile: "Zero cross-GPU token sync + dual independent ensemble verification",
      pins: {
        evelyn: { cpu: true, gpu0: true, gpu1: true },
        kaizo: { cpu: false, gpu0: true, gpu1: false },
        candor: { cpu: false, gpu0: true, gpu1: false },
        phillips_pp: { cpu: false, gpu0: false, gpu1: true },
        external_llm: { cpu: false, gpu0: false, gpu1: false }
      }
    }
  ];

  var MODEL_TIERS = {
    "60mb": {
      id: "60mb",
      label: "60 MB Sovereign Quartet ROY3 (D=768, L=12, H=12, 2-Loop)",
      L: 12, H: 12, D: 768, HD: 64, inferenceLoops: 2,
      nominalCtx: 512, weightMiB: 58, gpuFp32WeightMiB: 232
    },
    "20mb": {
      id: "20mb",
      label: "20 MB Sovereign Trinity ROY3 (D=512, L=8, H=8, 2-Loop)",
      L: 8, H: 8, D: 512, HD: 64, inferenceLoops: 2,
      nominalCtx: 384, weightMiB: 19.5, gpuFp32WeightMiB: 78
    },
    "echo": {
      id: "echo",
      label: "3.5 MB Coding Echo ROY3 (D=256, L=6, H=8, 1-Loop)",
      L: 6, H: 8, D: 256, HD: 32, inferenceLoops: 1,
      nominalCtx: 512, weightMiB: 3.5, gpuFp32WeightMiB: 14
    },
    "external_08b": {
      id: "external_08b",
      label: "External 0.8B-2B GGUF GPU Model (L=24, GQA kvH=4, HD=64)",
      L: 24, H: 16, kvHeads: 4, D: 1024, HD: 64, inferenceLoops: 1,
      nominalCtx: 32768, weightMiB: 650, gpuFp32WeightMiB: 650
    }
  };

  function getMatrixMode(modeId) {
    var i;
    for (i = 0; i < MATRIX_MODES.length; i++) {
      if (MATRIX_MODES[i].id === modeId) return MATRIX_MODES[i];
    }
    return MATRIX_MODES[5]; /* default to paired_islands_1cpu_2gpu */
  }

  function clonePins(pins) {
    var out = {}, k;
    for (k in pins) {
      if (Object.prototype.hasOwnProperty.call(pins, k)) {
        out[k] = { cpu: !!pins[k].cpu, gpu0: !!pins[k].gpu0, gpu1: !!pins[k].gpu1 };
      }
    }
    return out;
  }

  /* =========================================================================
     2. LOGARITHMIC SLIDER <-> EXACT TOKEN CONTEXT CONVERTERS
        Maps slider [0..1000] smoothly across [256 .. 1,048,576] tokens
        and snaps cleanly near power-of-two / standard landmarks when dragged.
     ========================================================================= */
  function ctxToSliderValue(ctxTokens) {
    var c = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, Number(ctxTokens) || MIN_CTX));
    var ratio = Math.log(c / MIN_CTX) / Math.log(HARD_MAX_CTX / MIN_CTX);
    return Math.max(0, Math.min(SLIDER_MAX, Math.round(ratio * SLIDER_MAX)));
  }

  function sliderValueToCtx(sliderVal) {
    var v = Math.max(0, Math.min(SLIDER_MAX, Number(sliderVal) || 0));
    if (v === 0) return MIN_CTX;
    if (v === SLIDER_MAX) return HARD_MAX_CTX;
    var raw = MIN_CTX * Math.pow(HARD_MAX_CTX / MIN_CTX, v / SLIDER_MAX);
    /* Align to 64-token page boundary (matches PagedSparseKV PAGE = 64) */
    var aligned = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, Math.round(raw / 64) * 64));
    var landmarks = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 102400, 131072, 262144, 300000, 524288, 1048576];
    for (var i = 0; i < landmarks.length; i++) {
      if (Math.abs(aligned - landmarks[i]) / landmarks[i] < 0.035) return landmarks[i];
    }
    return aligned;
  }

  function formatTokensHuman(n) {
    var v = Math.max(0, Math.round(Number(n) || 0));
    if (v >= 1048576 && v % 1048576 === 0) return (v / 1048576) + "M (" + v.toLocaleString() + ")";
    if (v >= 1000000) return (v / 1000000).toFixed(2).replace(/\.00$/, "") + "M (" + v.toLocaleString() + ")";
    if (v >= 1024 && v % 1024 === 0) return (v / 1024) + "K (" + v.toLocaleString() + ")";
    if (v >= 10000) return (v / 1000).toFixed(1).replace(/\.0$/, "") + "K (" + v.toLocaleString() + ")";
    return String(v);
  }

  /* =========================================================================
     3. TOPOLOGY-AWARE MAX CONTEXT & MEMORY BUDGET ENGINE
        Calculates what the MAX context can be on CPU RAM, on GPU 0 VRAM,
        on GPU 1 VRAM, on the active Matrix selection, and with LZW Spill!
     ========================================================================= */
  function countModelsOnDevice(pins, devKey) {
    if (!pins) return 1;
    var n = 0, k;
    for (k in pins) {
      if (Object.prototype.hasOwnProperty.call(pins, k) && pins[k] && pins[k][devKey]) n++;
    }
    return n;
  }

  function alignCtx64(rawTokens) {
    if (rawTokens >= HARD_MAX_CTX) return HARD_MAX_CTX;
    if (rawTokens < MIN_CTX) return MIN_CTX;
    return (Math.floor(rawTokens) >> 6) << 6;
  }

  function computeTopologyMaxContext(opts) {
    opts = opts || {};
    var MB = 1024 * 1024;
    var tierSpec = MODEL_TIERS[opts.modelTier || "60mb"] || MODEL_TIERS["60mb"];
    var quant = opts.kvQuant || "int8";
    var modeObj = getMatrixMode(opts.modeId || "paired_islands_1cpu_2gpu");
    var pins = opts.pins || modeObj.pins;
    var cpuWorkers = Math.max(1, Number(opts.cpuWorkers) || 1);

    var kvSpec = {
      L: tierSpec.L,
      H: tierSpec.H,
      kvHeads: tierSpec.kvHeads || tierSpec.H,
      D: tierSpec.D,
      HD: tierSpec.HD,
      inferenceLoops: tierSpec.inferenceLoops || 1,
      quant: quant,
      roy3Scales: true,
      includeRope: true
    };
    var bptCpu = Elastic && Elastic.kvBytesPerToken
      ? Elastic.kvBytesPerToken(kvSpec)
      : Math.max(256, tierSpec.L * tierSpec.inferenceLoops * tierSpec.D * 2);

    /* On CUDA PyTorch ROY3 fleet, KV cache uses float32 (or user-selected quant when GGUF/quantized) */
    var gpuQuant = opts.gpuKvQuant || (quant === "q4" || quant === "int8" || quant === "f16" ? quant : "f16");
    var bptGpu = Elastic && Elastic.kvBytesPerToken
      ? Elastic.kvBytesPerToken({
          L: tierSpec.L,
          H: tierSpec.H,
          kvHeads: tierSpec.kvHeads || tierSpec.H,
          D: tierSpec.D,
          HD: tierSpec.HD,
          inferenceLoops: tierSpec.inferenceLoops || 1,
          quant: gpuQuant,
          roy3Scales: false,
          includeRope: true
        })
      : bptCpu * 2;

    /* System RAM headroom */
    var ramTotalMB = Number(opts.ramTotalMiB) || 32768;
    var ramFreeMB = opts.ramFreeMiB !== undefined ? Number(opts.ramFreeMiB) : Math.round(ramTotalMB * 0.55);
    var ramReserveBytes = Elastic && Elastic.computeRamReserveBytes
      ? Elastic.computeRamReserveBytes(ramFreeMB * MB, ramTotalMB * MB)
      : Math.round(Math.min(2048, Math.max(512, ramTotalMB * 0.08)) * MB);
    var cpuModelsActive = Math.max(1, countModelsOnDevice(pins, "cpu") * (modeObj.id === "massive_evelyn" ? cpuWorkers : 1));
    var cpuWeightBytes = Math.round(cpuModelsActive * tierSpec.weightMiB * MB);
    var ramUsableForKv = Math.max(16 * MB, (ramFreeMB * MB) - ramReserveBytes - cpuWeightBytes);
    /* Context is per model. One, two, or five models keep the same window: the count sizes weight
       memory, and it does not divide the token minimum or the 1,048,576 ceiling. */
    var cpuMaxHotCtx = alignCtx64(Math.floor(ramUsableForKv / Math.max(1, bptCpu)));

    /* Per-GPU VRAM headroom (GPU 0, GPU 1, ...) */
    var gpusIn = opts.gpus || [];
    var gpuCaps = [];
    var minActiveGpuHotCtx = null;

    for (var gi = 0; gi < gpusIn.length; gi++) {
      var g = gpusIn[gi];
      var devKey = gi === 0 ? "gpu0" : (gi === 1 ? "gpu1" : ("gpu" + gi));
      var nModelsOnThisGpu = countModelsOnDevice(pins, devKey);
      var vTotalBytes = Math.max(0, Number(g.totalMiB || 0) * MB);
      var vFreeBytes = Math.max(0, Number(g.freeMiB !== undefined ? g.freeMiB : g.totalMiB * 0.8) * MB);
      var vReserveBytes = Elastic && Elastic.computeVramReserveBytes
        ? Elastic.computeVramReserveBytes(vFreeBytes, vTotalBytes)
        : Math.round(Math.min(1536, Math.max(512, (g.totalMiB || 8192) * 0.08)) * MB);
      var weightPerModelBytes = Math.round(tierSpec.gpuFp32WeightMiB * MB);
      var modelsForCalc = Math.max(1, nModelsOnThisGpu);
      var vUsableBytes = Math.max(0, vFreeBytes - vReserveBytes - (modelsForCalc * weightPerModelBytes));
      var gMaxCtx = vUsableBytes > 0
        ? alignCtx64(Math.floor(vUsableBytes / Math.max(1, bptGpu)))
        : MIN_CTX;

      if (nModelsOnThisGpu > 0) {
        if (minActiveGpuHotCtx === null || gMaxCtx < minActiveGpuHotCtx) minActiveGpuHotCtx = gMaxCtx;
      }
      gpuCaps.push({
        index: gi,
        device: g.device || ("cuda:" + gi),
        name: g.name || ("GPU " + gi),
        activeModelsCount: nModelsOnThisGpu,
        freeMiB: Math.round(vFreeBytes / MB),
        totalMiB: Math.round(vTotalBytes / MB),
        reserveMiB: Math.round(vReserveBytes / MB),
        usableKvMiB: Math.round(vUsableBytes / MB),
        maxHotCtx: gMaxCtx
      });
    }

    /* Effective Hot Max Context for the currently chosen Matrix topology */
    var usesAnyGpu = (countModelsOnDevice(pins, "gpu0") + countModelsOnDevice(pins, "gpu1")) > 0 && gpuCaps.length > 0;
    var usesCpu = countModelsOnDevice(pins, "cpu") > 0;
    var effectiveMaxHotCtx = cpuMaxHotCtx;
    if (usesAnyGpu && minActiveGpuHotCtx !== null) {
      effectiveMaxHotCtx = usesCpu ? Math.min(cpuMaxHotCtx, minActiveGpuHotCtx) : minActiveGpuHotCtx;
    }

    /* Parse user-requested context ("auto" | "max" | "32k" | "300k" | "1m" | number) */
    var rawInput = opts.requestedCtx !== undefined && opts.requestedCtx !== null ? String(opts.requestedCtx) : "auto";
    var parsed = (Elastic && Elastic.parseCtxToken) ? Elastic.parseCtxToken(rawInput) : { mode: "auto" };
    var allowSpill = opts.allowSpill !== false;
    var selectedCtx;
    if (parsed.mode === "auto") {
      selectedCtx = effectiveMaxHotCtx;
    } else {
      selectedCtx = parsed.ctx || MIN_CTX;
      if (!allowSpill && selectedCtx > effectiveMaxHotCtx) {
        selectedCtx = effectiveMaxHotCtx;
      }
    }
    selectedCtx = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, selectedCtx));
    var modelsInUse = Math.max(1, countModelsOnDevice(pins, "cpu") + countModelsOnDevice(pins, "gpu0") + countModelsOnDevice(pins, "gpu1"));
    var contextPool = null;
    if (parsed.mode === "auto" && Roy3 && Roy3.planContextPool) {
      contextPool = Roy3.planContextPool(bptCpu, {
        totalBytes: ramTotalMB * MB,
        cpuCount: Number(opts.cpuCount) || 0,
        modelCount: modelsInUse,
        hardwareMaxCtx: effectiveMaxHotCtx,
        perModelFull: !!opts.perModelFull
      });
      var share0 = contextPool.shares && contextPool.shares[0];
      if (share0) selectedCtx = Math.max(MIN_CTX, Math.min(HARD_MAX_CTX, share0.ctx));
    }

    var spillActive = selectedCtx > effectiveMaxHotCtx;
    var activeBpt = usesAnyGpu ? Math.max(bptCpu, bptGpu) : bptCpu;
    var selectedKvMiB = Number(((selectedCtx * activeBpt) / MB).toFixed(2));
    var totalPages = Math.ceil(selectedCtx / 64);
    var hotPages = Math.min(totalPages, Math.max(1, Math.floor(effectiveMaxHotCtx / 64)));
    var yarn = Elastic && Elastic.yarnRopeFactors
      ? Elastic.yarnRopeFactors(selectedCtx, tierSpec.nominalCtx, tierSpec.HD, 10000)
      : { scale: selectedCtx / tierSpec.nominalCtx, mscale: 1.0, base: 10000 };

    return {
      modeId: modeObj.id,
      modeTitle: modeObj.title,
      modelTier: tierSpec.id,
      nominalCtx: tierSpec.nominalCtx,
      kvQuant: quant,
      bytesPerTokenCpu: bptCpu,
      bytesPerTokenGpu: bptGpu,
      cpuWorkers: cpuWorkers,
      ramFreeMiB: Math.round(ramFreeMB),
      ramTotalMiB: Math.round(ramTotalMB),
      ramReserveMiB: Math.round(ramReserveBytes / MB),
      cpuMaxHotCtx: cpuMaxHotCtx,
      gpuCaps: gpuCaps,
      effectiveMaxHotCtx: effectiveMaxHotCtx,
      maxPossibleSpillCtx: HARD_MAX_CTX,
      maxSelectableCtx: allowSpill ? HARD_MAX_CTX : effectiveMaxHotCtx,
      requestedMode: parsed.mode,
      selectedCtx: selectedCtx,
      contextMode: contextPool ? contextPool.mode : "shared",
      modelsInUse: modelsInUse,
      poolMinimum: contextPool ? contextPool.poolMinimum : selectedCtx,
      poolMaximum: contextPool ? contextPool.poolMaximum : selectedCtx,
      perModelMinimumCtx: contextPool && contextPool.shares[0] ? contextPool.shares[0].minimumCtx : selectedCtx,
      perModelMaximumCtx: contextPool && contextPool.shares[0] ? contextPool.shares[0].maximumCtx : selectedCtx,
      sliderValue: ctxToSliderValue(selectedCtx),
      fitsInHotMemory: !spillActive,
      spillActive: spillActive,
      selectedKvMiB: selectedKvMiB,
      totalPages: totalPages,
      hotPages: hotPages,
      coldSpillPages: Math.max(0, totalPages - hotPages),
      sinkTokens: Number(opts.sinkTokens) || 8,
      localWindow: Number(opts.localWindow) || 512,
      yarnScale: Number((yarn.scale || 1).toFixed(2)),
      yarnMscale: Number((yarn.mscale || 1).toFixed(3))
    };
  }

  /* =========================================================================
     4. LIVE VISIBLE & EDITABLE REQUEST QUEUE ENGINE (NODE + BROWSER ES5)
        Manages concurrent incoming chat requests with configurable concurrency
        (default 1 = strict FIFO so waiting GPU/CPU requests remain editable,
        reorderable, and cancellable right until execution begins), plus
        Pause/Resume, inline prompt/mode/token editing, Up/Down/Top reordering,
        and per-item cancellation.
     ========================================================================= */
  function RequestQueue(opts) {
    opts = opts || {};
    this.maxConcurrent = Math.max(1, Math.min(16, Number(opts.maxConcurrent) || 1));
    this.paused = !!opts.paused;
    this.maxRecent = Math.max(5, Number(opts.maxRecent) || 20);
    this.executor = typeof opts.executor === "function" ? opts.executor : null;
    this.nextSeq = 1;
    this.active = [];   /* items currently executing on CPU/GPU */
    this.waiting = [];  /* items waiting in queue (100% editable & reorderable!) */
    this.recent = [];   /* bounded history of recently completed/cancelled items */
    this._callbacks = Object.create(null);
  }

  function sanitizeSnapshotItem(it, idxInWaiting) {
    var now = Date.now();
    return {
      id: it.id,
      clientReqId: it.clientReqId || "",
      seq: it.seq,
      position: idxInWaiting !== undefined ? (idxInWaiting + 1) : 0,
      status: it.status,
      message: it.message,
      mode: it.mode,
      tier: it.tier,
      ctx: it.ctx,
      kvQuant: it.kvQuant,
      allowSpill: it.allowSpill,
      maxTokens: it.maxTokens,
      cpuWorkers: it.cpuWorkers,
      batchCount: it.batchCount,
      gpu0Tlora: it.gpu0Tlora || "",
      gpu1Tlora: it.gpu1Tlora || "",
      httpLlmUrl: it.httpLlmUrl || "",
      httpLlmModel: it.httpLlmModel || "",
      source: it.source || "gui",
      createdAt: it.createdAt,
      updatedAt: it.updatedAt || it.createdAt,
      startedAt: it.startedAt || null,
      finishedAt: it.finishedAt || null,
      elapsedMs: it.startedAt ? ((it.finishedAt || now) - it.startedAt) : 0,
      waitMs: it.startedAt ? (it.startedAt - it.createdAt) : (now - it.createdAt),
      error: it.error || null
    };
  }

  RequestQueue.prototype.snapshot = function () {
    var act = [], wait = [], rec = [], i;
    for (i = 0; i < this.active.length; i++) act.push(sanitizeSnapshotItem(this.active[i]));
    for (i = 0; i < this.waiting.length; i++) wait.push(sanitizeSnapshotItem(this.waiting[i], i));
    for (i = 0; i < this.recent.length; i++) rec.push(sanitizeSnapshotItem(this.recent[i]));
    return {
      ok: true,
      paused: this.paused,
      maxConcurrent: this.maxConcurrent,
      activeCount: act.length,
      queuedCount: wait.length,
      totalPending: act.length + wait.length,
      active: act,
      items: wait,
      recent: rec
    };
  };

  RequestQueue.prototype.enqueue = function (spec, onDone) {
    spec = spec || {};
    var seq = this.nextSeq++;
    var id = "req_" + seq + "_" + (Date.now() % 100000);
    var now = Date.now();
    var item = {
      id: id,
      clientReqId: String(spec.clientReqId || ""),
      seq: seq,
      status: "queued",
      message: String(spec.message || "").replace(/^\s+|\s+$/g, ""),
      mode: String(spec.mode || "paired_islands_1cpu_2gpu"),
      tier: spec.tier === "20mb" ? "20mb" : "60mb",
      kvQuant: String(spec.kvQuant || "int8"),
      ctx: spec.ctx !== undefined ? String(spec.ctx) : "auto",
      allowSpill: spec.allowSpill !== false,
      maxTokens: Math.max(8, Math.min(2048, Number(spec.maxTokens) || 512)),
      cpuWorkers: Math.max(1, Math.min(32, Number(spec.cpuWorkers) || 4)),
      batchCount: Math.max(1, Math.min(256, Number(spec.batchCount) || 12)),
      gpu0Tlora: String(spec.gpu0Tlora || ""),
      gpu1Tlora: String(spec.gpu1Tlora || ""),
      httpLlmUrl: String(spec.httpLlmUrl || ""),
      httpLlmModel: String(spec.httpLlmModel || ""),
      pins: spec.pins ? clonePins(spec.pins) : null,
      source: String(spec.source || "gui"),
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      error: null
    };
    if (typeof onDone === "function") {
      this._callbacks[id] = [onDone];
    }
    if (spec.priority === "front") this.waiting.unshift(item);
    else this.waiting.push(item);
    this._pump();
    return sanitizeSnapshotItem(item, this._indexOfWaiting(id));
  };

  RequestQueue.prototype.onItemComplete = function (id, cb) {
    if (typeof cb !== "function") return;
    if (!this._callbacks[id]) this._callbacks[id] = [];
    this._callbacks[id].push(cb);
  };

  RequestQueue.prototype._indexOfWaiting = function (id) {
    for (var i = 0; i < this.waiting.length; i++) {
      if (this.waiting[i].id === id) return i;
    }
    return -1;
  };

  RequestQueue.prototype.updateItem = function (id, patch) {
    patch = patch || {};
    var idx = this._indexOfWaiting(id);
    if (idx < 0) {
      /* Check if item is already running */
      for (var a = 0; a < this.active.length; a++) {
        if (this.active[a].id === id) {
          return { ok: false, error: "Item is already executing on hardware and can no longer be edited" };
        }
      }
      return { ok: false, error: "Queued item not found: " + id };
    }
    var it = this.waiting[idx];
    if (patch.message !== undefined) {
      var m = String(patch.message).replace(/^\s+|\s+$/g, "");
      if (!m) return { ok: false, error: "Prompt message cannot be empty" };
      it.message = m;
    }
    if (patch.mode !== undefined) it.mode = String(patch.mode);
    if (patch.tier !== undefined) it.tier = patch.tier === "20mb" ? "20mb" : "60mb";
    if (patch.ctx !== undefined) it.ctx = String(patch.ctx);
    if (patch.kvQuant !== undefined) it.kvQuant = String(patch.kvQuant);
    if (patch.allowSpill !== undefined) it.allowSpill = !!patch.allowSpill;
    if (patch.maxTokens !== undefined) it.maxTokens = Math.max(8, Math.min(2048, Number(patch.maxTokens) || it.maxTokens));
    if (patch.cpuWorkers !== undefined) it.cpuWorkers = Math.max(1, Math.min(32, Number(patch.cpuWorkers) || it.cpuWorkers));
    if (patch.gpu0Tlora !== undefined) it.gpu0Tlora = String(patch.gpu0Tlora);
    if (patch.gpu1Tlora !== undefined) it.gpu1Tlora = String(patch.gpu1Tlora);
    if (patch.pins && typeof patch.pins === "object") it.pins = clonePins(patch.pins);

    /* Optional position / reorder action */
    var newIdx = idx;
    if (patch.action === "move_up" && idx > 0) newIdx = idx - 1;
    else if (patch.action === "move_down" && idx < this.waiting.length - 1) newIdx = idx + 1;
    else if (patch.action === "move_top" && idx > 0) newIdx = 0;
    else if (patch.action === "move_bottom" && idx < this.waiting.length - 1) newIdx = this.waiting.length - 1;
    else if (patch.newIndex !== undefined) {
      newIdx = Math.max(0, Math.min(this.waiting.length - 1, Number(patch.newIndex) | 0));
    }
    if (newIdx !== idx) {
      this.waiting.splice(idx, 1);
      this.waiting.splice(newIdx, 0, it);
    }
    it.updatedAt = Date.now();
    return { ok: true, item: sanitizeSnapshotItem(it, newIdx), queue: this.snapshot() };
  };

  RequestQueue.prototype.removeItem = function (id) {
    var idx = this._indexOfWaiting(id);
    if (idx < 0) {
      return { ok: false, error: "Queued item not found or already running: " + id };
    }
    var removed = this.waiting.splice(idx, 1)[0];
    removed.status = "cancelled";
    removed.finishedAt = Date.now();
    removed.error = "Cancelled from queue";
    this._pushRecent(removed);
    this._fireCallbacks(removed.id, null, {
      ok: false,
      cancelled: true,
      queueId: removed.id,
      error: "Cancelled from queue"
    });
    return { ok: true, removed: sanitizeSnapshotItem(removed), queue: this.snapshot() };
  };

  RequestQueue.prototype.clearWaiting = function () {
    var count = this.waiting.length;
    while (this.waiting.length > 0) {
      var it = this.waiting.shift();
      it.status = "cancelled";
      it.finishedAt = Date.now();
      it.error = "Cleared from queue";
      this._pushRecent(it);
      this._fireCallbacks(it.id, null, {
        ok: false,
        cancelled: true,
        queueId: it.id,
        error: "Cleared from queue"
      });
    }
    return { ok: true, clearedCount: count, queue: this.snapshot() };
  };

  RequestQueue.prototype.setControl = function (ctrl) {
    ctrl = ctrl || {};
    if (ctrl.paused !== undefined) this.paused = !!ctrl.paused;
    if (ctrl.maxConcurrent !== undefined) {
      this.maxConcurrent = Math.max(1, Math.min(16, Number(ctrl.maxConcurrent) || 1));
    }
    this._pump();
    return this.snapshot();
  };

  RequestQueue.prototype._pushRecent = function (it) {
    this.recent.unshift(it);
    if (this.recent.length > this.maxRecent) this.recent.length = this.maxRecent;
  };

  RequestQueue.prototype._fireCallbacks = function (id, err, res) {
    var list = this._callbacks[id];
    delete this._callbacks[id];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](err, res); } catch (_eCb) {}
    }
  };

  RequestQueue.prototype._pump = function () {
    if (this.paused || !this.executor) return;
    var self = this;
    while (!this.paused && this.active.length < this.maxConcurrent && this.waiting.length > 0) {
      var nextItem = this.waiting.shift();
      nextItem.status = "running";
      nextItem.startedAt = Date.now();
      this.active.push(nextItem);
      (function (job) {
        self.executor(job, function (err, resultPayload) {
          for (var i = 0; i < self.active.length; i++) {
            if (self.active[i].id === job.id) {
              self.active.splice(i, 1);
              break;
            }
          }
          job.finishedAt = Date.now();
          if (err) {
            job.status = "failed";
            job.error = String(err.message || err);
          } else {
            job.status = "done";
            if (resultPayload && typeof resultPayload === "object") {
              resultPayload.queueId = job.id;
              resultPayload.queueWaitMs = job.startedAt - job.createdAt;
              resultPayload.effectivePrompt = job.message;
              resultPayload.effectiveMode = job.mode;
            }
          }
          self._pushRecent(job);
          self._fireCallbacks(job.id, err, resultPayload);
          self._pump();
        });
      })(nextItem);
    }
  };

  var API = {
    DIRECTOR_NAME: DIRECTOR_NAME,
    MIN_CTX: MIN_CTX,
    HARD_MAX_CTX: HARD_MAX_CTX,
    SLIDER_MAX: SLIDER_MAX,
    MATRIX_MODES: MATRIX_MODES,
    MODEL_TIERS: MODEL_TIERS,
    PANTHEON_MODEL_MATRIX: KaizoSub ? KaizoSub.PANTHEON_MODEL_MATRIX : [],
    ND_MATRIX_DIMENSIONS: KaizoNd ? KaizoNd.MATRIX_DIMENSIONS : [],
    UNIFIED_FACTORY_PRESETS: KaizoNd ? KaizoNd.FACTORY_PRESETS : [],
    getMatrixMode: getMatrixMode,
    clonePins: clonePins,
    ctxToSliderValue: ctxToSliderValue,
    sliderValueToCtx: sliderValueToCtx,
    formatTokensHuman: formatTokensHuman,
    countModelsOnDevice: countModelsOnDevice,
    computeTopologyMaxContext: computeTopologyMaxContext,
    RequestQueue: RequestQueue
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMatrixGui = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
