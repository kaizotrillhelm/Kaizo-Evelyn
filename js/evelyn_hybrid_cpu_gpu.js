/* js/evelyn_hybrid_cpu_gpu.js
 * Heterogeneous CPU + GPU Runner for ROY3 + .tlora models:
 *   1. Browser with WebGPU -> WebGpuRoy3 (GPU matvecs + CPU norms/RoPE/KV/Banach/.tlora)
 *   2. Node.js with CUDA Python -> tools/roy3_hybrid_cpu_gpu.py (CPU tokenizer + early layers + pointer-copy
 *      paired with CUDA GPU upper layers + tied LM head + batched KV cache)
 *   3. Pure Zero-Dependency Fallback -> evelyn_roy3.js + evelyn_turbo.js (WASM SIMD128 CPU)
 * Plain ES5, zero npm dependencies.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var fs = isNode ? require("fs") : null;
  var path = isNode ? require("path") : null;
  var os = isNode ? require("os") : null;
  var cp = isNode ? require("child_process") : null;

  var Roy3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Turbo = isNode ? require("./evelyn_turbo.js") : root.EvelynTurbo;
  var Sub = isNode ? require("./evelyn_subword.js") : root.EvelynSubword;
  var WebGPU = isNode ? require("./evelyn_webgpu.js") : root.EvelynWebGPU;
  var Metal = null;
  if (isNode) { try { Metal = require("./evelyn_metal_bridge.js"); } catch (_eMb) { Metal = null; } }

  var DEFAULT_CUDA_PY_CANDIDATES = [
    "G:\\conda_envs\\3dwithtrellis\\python.exe",
    "python3",
    "python"
  ];

  function detectCudaPython() {
    if (!isNode) return null;
    var cands = (process.env.EVELYN_CUDA_PYTHON ? [process.env.EVELYN_CUDA_PYTHON] : []).concat(DEFAULT_CUDA_PY_CANDIDATES);
    for (var i = 0; i < cands.length; i++) {
      var bin = cands[i];
      if (bin.indexOf("\\") >= 0 && !fs.existsSync(bin)) continue;
      try {
        var r = cp.spawnSync(bin, ["-c", "import json, torch; assert torch.cuda.is_available(); n=torch.cuda.device_count(); print(json.dumps({'n':n,'names':[torch.cuda.get_device_name(i) for i in range(n)]}))"], {
          encoding: "utf8",
          timeout: 8000
        });
        if (r.status === 0 && r.stdout) {
          var info = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
          return {
            pythonBin: bin,
            gpu0Name: info.names[0] || "",
            gpuCount: info.n || 1,
            gpuNames: info.names || []
          };
        }
      } catch (_e) {}
    }
    return null;
  }

  function HybridCpuGpuRunner(opts) {
    opts = opts || {};
    this.modelPath = opts.modelPath || "";
    this.vocabPath = opts.vocabPath || "";
    this.tloraPath = opts.tloraPath || "";
    this.cpuLayers = opts.cpuLayers !== undefined ? (opts.cpuLayers | 0) : 2;
    this.cpuThreads = opts.cpuThreads !== undefined ? (opts.cpuThreads | 0) : 8;
    this.cudaDevice = opts.cudaDevice !== undefined ? (opts.cudaDevice | 0) : 0;
    this.cudaInfo = opts.disableCuda ? null : detectCudaPython();
  }

  HybridCpuGpuRunner.prototype.generateBatchSync = function (prompts, maxTokens) {
    maxTokens = maxTokens || 1650;
    if (isNode && this.cudaInfo && this.modelPath && this.vocabPath) {
      var scriptPath = path.resolve(__dirname, "..", "tools", "roy3_hybrid_cpu_gpu.py");
      var tmpId = "roy3_hyb_" + process.pid + "_" + Date.now();
      var jobsPath = path.join(os.tmpdir(), tmpId + "_jobs.json");
      var outPath = path.join(os.tmpdir(), tmpId + "_out.json");
      var jobs = [];
      for (var i = 0; i < prompts.length; i++) {
        jobs.push({ prompt: String(prompts[i]), maxTokens: maxTokens });
      }
      fs.writeFileSync(jobsPath, JSON.stringify(jobs), "utf8");
      var args = [
        scriptPath,
        "--model", this.modelPath,
        "--vocab", this.vocabPath,
        "--cpu-layers", String(this.cpuLayers),
        "--cpu-threads", String(this.cpuThreads),
        "--cuda-device", String(this.cudaDevice),
        "--max-tokens", String(maxTokens),
        "--jobs-json", jobsPath,
        "--out-json", outPath
      ];
      if (this.tloraPath) args.push("--tlora", this.tloraPath);
      var r = cp.spawnSync(this.cudaInfo.pythonBin, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600000 });
      try { fs.unlinkSync(jobsPath); } catch (_e1) {}
      if (r.status === 0 && fs.existsSync(outPath)) {
        var parsed = JSON.parse(fs.readFileSync(outPath, "utf8"));
        try { fs.unlinkSync(outPath); } catch (_e2) {}
        parsed.mode = "HYBRID_CPU_AND_CUDA_GPU";
        return parsed;
      }
    }

    /* Primary CPU path: Sovereign Bare-Metal C + Raw x86 Machine-Code Engine (c/out/evelyn_metal.exe) */
    if (isNode && Metal && Metal.resolveMetalBinary && this.modelPath && fs.existsSync(this.modelPath)) {
      var metalExe = Metal.resolveMetalBinary();
      if (metalExe) {
        var metalOut = [];
        var metalOk = true;
        var activeTier = "BARE_METAL";
        var maxCtxSeen = 0;
        for (var mi = 0; mi < prompts.length; mi++) {
          var mr = Metal.runMetalThinkSync(this.modelPath, String(prompts[mi]), maxTokens, {
            binaryPath: metalExe,
            vocabPath: (this.vocabPath && fs.existsSync(this.vocabPath)) ? this.vocabPath : "",
            loraPath: (this.tloraPath && fs.existsSync(this.tloraPath)) ? this.tloraPath : "",
            threads: this.cpuThreads
          });
          if (!mr || typeof mr.text !== "string") { metalOk = false; break; }
          activeTier = mr.tier || activeTier;
          maxCtxSeen = mr.maxCtx || maxCtxSeen;
          metalOut.push({
            index: mi,
            promptTokens: mr.promptTokens || 0,
            generatedTokens: mr.steps || 0,
            generatedChars: mr.text.length,
            tokPerSec: mr.tokPerSec || 0,
            tier: activeTier,
            text: mr.text
          });
        }
        if (metalOk) {
          return {
            mode: "CPU_BARE_METAL_" + activeTier,
            backend: "evelyn_metal",
            tier: activeTier,
            maxCtx: maxCtxSeen,
            cpuLayers: -1,
            gpuLayers: 0,
            results: metalOut
          };
        }
      }
    }

    /* Zero-dependency CPU WASM SIMD128 fallback */
    var m = new Roy3.Roy3Model();
    m.load(fs.readFileSync(this.modelPath));
    if (this.tloraPath && fs.existsSync(this.tloraPath)) {
      m.attachLora(fs.readFileSync(this.tloraPath));
    }
    var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(this.vocabPath, "utf8")));
    Turbo.install(m, { tokenizer: tok });
    var out = [];
    for (var pi = 0; pi < prompts.length; pi++) {
      var pIds = tok.encode(String(prompts[pi])).slice(0, Math.max(16, m.CTX - (maxTokens + 8))).concat([1]);
      m.reset();
      var pos = 0, k;
      for (k = 0; k < pIds.length; k++) m.step(pIds[k], pos++, k === pIds.length - 1);
      var genIds = [];
      for (var s = 0; s < maxTokens && pos < m.CTX; s++) {
        var best = 2, bv = -1e30;
        for (var v = 1; v < m.score.length; v++) {
          if (m.score[v] > bv) { bv = m.score[v]; best = v; }
        }
        if (best === 1) break;
        genIds.push(best);
        m.step(best, pos++, true);
      }
      var txt = tok.decode(genIds);
      out.push({ index: pi, promptTokens: pIds.length, generatedTokens: genIds.length, generatedChars: txt.length, text: txt });
    }
    return { mode: "CPU_WASM_SIMD128_FALLBACK", cpuLayers: m.L, gpuLayers: 0, results: out };
  };

  /* Simultaneous Multi-Core CPU Evelyn + Multi-GPU (cuda:0..N-1) Evelyn Massive Fleet */
  HybridCpuGpuRunner.prototype.generateMassiveFleet = function (prompts, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var MDA = isNode ? require("./evelyn_multi_device_agent.js") : root.EvelynMultiDeviceAgent;
    var agent = new MDA.EvelynMultiDeviceAgent({
      evelynModelPath: this.modelPath,
      evelynVocabPath: this.vocabPath,
      evelynTloraPath: this.tloraPath,
      cpuWorkers: opts.cpuWorkers,
      disableCuda: !this.cudaInfo
    });
    agent.runMassiveInference(prompts, {
      maxTokens: opts.maxTokens || 128,
      gpuBatchSize: opts.gpuBatchSize || 16,
      gpuCpuLayers: opts.cpuLayers !== undefined ? opts.cpuLayers : 0
    }, function (err, res) {
      agent.close();
      cb(err, res);
    });
  };

  var API = {
    detectCudaPython: detectCudaPython,
    HybridCpuGpuRunner: HybridCpuGpuRunner,
    WebGPU: WebGPU
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynHybridCpuGpu = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
