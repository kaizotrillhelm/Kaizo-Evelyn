#!/usr/bin/env node
/* tools/bench_multi_device_fleet.js
 * Live Multi-Core CPU + Multi-GPU (cuda:0, cuda:1, ...) Verification & Benchmark
 * across all 5 heterogeneous Evelyn execution modes using real trained ROY3 models:
 *   - Mode 1: Massive simultaneous CPU Evelyn workers + Dual-GPU Evelyn fleet
 *   - Mode 2: CPU Evelyn + Other GPU Models (Kaizo, CandOR, Phillips++)
 *   - Mode 3: Full-Spectrum CPU Evelyn + GPU Evelyn (+ .tlora) + Other GPU Models
 *   - Mode 4: Tri-Evelyn (1 Evelyn on CPU + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1)
 *   - Mode 5: Paired Dual-GPU Islands (1 Evelyn on CPU + [Evelyn+PeerA]@GPU0 + [Evelyn+PeerB]@GPU1)
 */
"use strict";

var path = require("path");
var MDA = require(path.join(__dirname, "..", "js", "evelyn_multi_device_agent.js"));

var modelsRoot = path.join(__dirname, "..", "models");
var tier = process.argv.indexOf("--20mb") >= 0 ? "20mb" : "60mb";
var agent = MDA.createFromLocalModelsDir(modelsRoot, {
  tier: tier,
  cpuWorkers: 4
});

console.log("=== EVELYN MULTI-DEVICE FLEET STATUS (" + tier.toUpperCase() + ") ===");
console.log(JSON.stringify(agent.status(), null, 2));

var prompts = [];
var seeds = [
  "1024 * 64 + 256",
  "Parkland burn fluid resuscitation formula and drip rate monitoring:",
  "Solar noon latitude and longitude estimation without GPS:",
  "Clean drinking water filtration and boiling safety protocol:",
  "Write a concise JavaScript clamp(x, lo, hi) helper:",
  "4096 / 32 - 28"
];
for (var i = 0; i < 36; i++) {
  prompts.push(seeds[i % seeds.length] + (i % 6 === 0 || i % 6 === 5 ? "" : (" [case " + (i + 1) + "]")));
}

agent.runMassiveInference(prompts, {
  maxTokens: 32,
  gpuBatchSize: 12
}, function (err1, res1) {
  if (err1) { console.error("Mode 1 error:", err1); agent.close(); process.exit(1); }
  console.log("\n=== MODE 1: MASSIVE SIMULTANEOUS CPU + MULTI-GPU EVELYN ===");
  console.log(JSON.stringify(res1.telemetry, null, 2));

  agent.interactCpuEvelynWithGpuModels(
    "Write a Three.js buildScene lighting setup with WuTaeB synth ambiance",
    { maxTokens: 32 },
    function (err2, res2) {
      if (err2) { console.error("Mode 2 error:", err2); agent.close(); process.exit(1); }
      console.log("\n=== MODE 2: CPU EVELYN + OTHER MODELS IN GPU(S) ===");
      console.log(JSON.stringify({
        mode: res2.mode,
        domainRoute: res2.domainRoute.domain,
        cpuEvelynUsed: res2.cpuEvelynUsed,
        gpuEvelynUsed: res2.gpuEvelynUsed,
        gpuOtherModelsUsed: res2.gpuOtherModelsUsed,
        selectedSource: res2.selectedSource,
        verified: res2.verified,
        fusionSummary: res2.fusionSummary,
        wallMs: res2.wallMs
      }, null, 2));

      agent.interactFullSpectrum(
        "Emergency burn hydration Parkland formula and triage steps",
        { maxTokens: 32 },
        function (err3, res3) {
          if (err3) { console.error("Mode 3 error:", err3); agent.close(); process.exit(1); }
          console.log("\n=== MODE 3: FULL-SPECTRUM (CPU EVELYN + GPU EVELYN + GPU OTHERS) ===");
          console.log(JSON.stringify({
            mode: res3.mode,
            domainRoute: res3.domainRoute.domain,
            cpuEvelynUsed: res3.cpuEvelynUsed,
            gpuEvelynUsed: res3.gpuEvelynUsed,
            gpuEvelynTlora: res3.gpuEvelynTlora,
            gpuOtherModelsUsed: res3.gpuOtherModelsUsed,
            selectedSource: res3.selectedSource,
            verified: res3.verified,
            fusionSummary: res3.fusionSummary,
            wallMs: res3.wallMs
          }, null, 2));

          agent.runTriEvelyn1Cpu2Gpu(
            "Solar water disinfection and safe sensor calibration steps",
            { maxTokens: 32 },
            function (err4, res4) {
              if (err4) { console.error("Mode 4 error:", err4); agent.close(); process.exit(1); }
              console.log("\n=== MODE 4: TRI-EVELYN (1 CPU EVELYN + 1 GPU0 EVELYN + 1 GPU1 EVELYN) ===");
              console.log(JSON.stringify({
                mode: res4.mode,
                topology: res4.topology,
                cpuEvelynUsed: res4.cpuEvelynUsed,
                gpuEvelynUsed: res4.gpuEvelynUsed,
                selectedSource: res4.selectedSource,
                verified: res4.verified,
                fusionSummary: res4.fusionSummary,
                wallMs: res4.wallMs
              }, null, 2));

              agent.interactDualGpuPairedIslands(
                "Write SIMD x86_64 AVX2 vector dot product with Three.js WebAssembly bridge",
                { maxTokens: 32 },
                function (err5, res5) {
                  if (err5) { console.error("Mode 5 error:", err5); agent.close(); process.exit(1); }
                  console.log("\n=== MODE 5: PAIRED DUAL-GPU ISLANDS (1 CPU EVELYN + [EVELYN+PEER]@GPU0 + [EVELYN+PEER]@GPU1) ===");
                  console.log(JSON.stringify({
                    mode: res5.mode,
                    domainRoute: res5.domainRoute.domain,
                    cpuEvelynUsed: res5.cpuEvelynUsed,
                    selectedSource: res5.selectedSource,
                    crossIslandConsensus: res5.crossIslandConsensus,
                    verified: res5.verified,
                    islands: res5.islands,
                    wallMs: res5.wallMs
                  }, null, 2));

                  agent.close();
                }
              );
            }
          );
        }
      );
    }
  );
});
