/* js/test/evelyn_multi_device_agent_tests.js
 * Unit + Integration tests for EvelynMultiDeviceAgent across all 5 heterogeneous execution modes:
 *   1. Mode 1 ("massive_evelyn"): Simultaneous multi-core CPU Evelyn workers + GPU Evelyn fleet
 *   2. Mode 2 ("cpu_evelyn_gpu_others"): CPU Evelyn + Other Models in GPU(s) (ROY3 Quartet + HTTP GPU LLM)
 *      with speculative drafting, logit fusion, deterministic verification, and interactive repair
 *   3. Mode 3 ("full_spectrum"): CPU Evelyn + GPU Evelyn + Other Models in GPU(s) interacting together
 *      with CPU->GPU Evelyn speculative token verification, tri-source logit fusion, PAL math consensus
 *   4. Mode 4 ("tri_evelyn_1cpu_2gpu"): 1 Evelyn on CPU + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1
 *   5. Mode 5 ("paired_islands_1cpu_2gpu"): 1 Evelyn on CPU + [Evelyn + Peer A] on GPU 0 +
 *      [Evelyn + Peer B] on GPU 1 interacting inside each GPU's VRAM + cross-island consensus & TrinityHub.
 * Plain ES5, zero external npm dependencies.
 */
"use strict";

var path = require("path");

var ROOT = path.resolve(__dirname, "..", "..");
var Train = require(path.join(ROOT, "js", "evelyn_train.js"));
var MDA = require(path.join(ROOT, "js", "evelyn_multi_device_agent.js"));
var Trinity = require(path.join(ROOT, "js", "evelyn_trinity_hub.js"));

var FENCE = String.fromCharCode(96, 96, 96);
var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

function buildTrainedMiniRoy3(pairs, seed) {
  var tr = new Train.EvelynTrainer({
    format: "roy3",
    VOCAB: 128,
    CTX: 192,
    D: 24,
    L: 2,
    H: 4,
    HID: 48,
    useRoPE: true,
    hasAssistantHeads: true,
    assistantOutputs: 5,
    seed: seed || 42
  });
  tr.train(pairs, { epochs: 14, lr: 0.02 });
  return tr.exportBinary();
}

function runSuite(doneAll) {
  /* Build 4 compact trained ROY3 models (Evelyn, Kaizo, CandOR, Phillips++) in memory (< 300 ms) */
  var evelynBuf = buildTrainedMiniRoy3([
    { prompt: "triage burn hydration step", target: "parkland lactated ringers", heads: [0.3, 0, 0, 0, 1] },
    { prompt: "solve exact fraction sum", target: "function solve(){return 7;}", heads: [0.5, 0, 0, 0, 1] }
  ], 101);
  var kaizoBuf = buildTrainedMiniRoy3([
    { prompt: "three.js buildScene orbit light", target: "function buildScene(THREE){return {};}", heads: [0.4, 1, 0, 1, 0] }
  ], 202);
  var candorBuf = buildTrainedMiniRoy3([
    { prompt: "candor archive history citation", target: "verified historical record [candor#0]", heads: [0.2, 0, 0, 0, 1] }
  ], 303);
  var phillipsBuf = buildTrainedMiniRoy3([
    { prompt: "x86 avx2 simd wasm rust", target: "fn dot_simd(a: &[f32]) -> f32 { 0.0 }", heads: [0.7, 0, 0, 0, 1] }
  ], 404);

  check(evelynBuf && evelynBuf.byteLength > 24, "mini Evelyn ROY3 built");
  check(kaizoBuf && candorBuf && phillipsBuf, "mini Kaizo, CandOR, Phillips++ ROY3 built");

  /* 1. Domain Router Checks */
  var rKaizo = MDA.routeDomainAndWeights("Write a Three.js buildScene shader with WuTaeB synth", [0.4, 0.9, 0, 0, 1], ["evelyn", "kaizo", "candor", "phillips_pp"]);
  check(rKaizo.domain === "kaizo_creative_3d_audio" && rKaizo.rankedModels[0] === "kaizo", "routes Three.js + synth to Kaizo");
  var rPhil = MDA.routeDomainAndWeights("Write x86_64 AVX2 assembly and raw WASM opcodes", [0.7, 0, 0, 0, 1], ["evelyn", "kaizo", "candor", "phillips_pp"]);
  check(rPhil.domain === "phillips_systems_code" && rPhil.rankedModels[0] === "phillips_pp", "routes AVX2/WASM to Phillips++");
  var rCandor = MDA.routeDomainAndWeights("Check verbatim scripture citation in CandOR archive", [0.2, 0, 0, 0, 1], ["evelyn", "kaizo", "candor", "phillips_pp"]);
  check(rCandor.domain === "candor_knowledge_castle" && rCandor.rankedModels[0] === "candor", "routes verbatim archive to CandOR");

  /* Mock GPU HTTP peer model that repairs code on critique feedback AND solves PAL math */
  var mockGpuHttpClient = {
    chat: function (messages, _effort, cb) {
      var lastMsg = messages[messages.length - 1].content || "";
      setTimeout(function () {
        if (/Critique on previous draft/i.test(lastMsg)) {
          cb(null, FENCE + "js\nfunction computeSafeDose(kg) { return kg * 4; }\n" + FENCE);
        } else if (/computeSafeDose/.test(lastMsg)) {
          /* First Wave-1 draft intentionally omits factor 4 so verifier triggers interactive repair! */
          cb(null, FENCE + "js\nfunction computeSafeDose(kg) { return kg * 999; }\n" + FENCE);
        } else if (/exact rational sum of 1\/3 \+ 1\/6/i.test(lastMsg)) {
          cb(null, FENCE + "js\nfunction solve() { return ExactRat(1, 3).add(ExactRat(1, 6)); }\n" + FENCE);
        } else {
          cb(null, "Grounded GPU specialist response.");
        }
      }, 5);
    }
  };

  var mockGpuHttpPeer2 = {
    chat: function (messages, _effort, cb) {
      var lastMsg = messages[messages.length - 1].content || "";
      setTimeout(function () {
        if (/exact rational sum of 1\/3 \+ 1\/6/i.test(lastMsg)) {
          cb(null, FENCE + "js\nfunction solve() { return rat(2, 6).add(rat(1, 6)); }\n" + FENCE);
        } else {
          cb(null, "Secondary GPU specialist response.");
        }
      }, 5);
    }
  };

  var agent = new MDA.EvelynMultiDeviceAgent({
    evelynRoy3Buffer: evelynBuf,
    cpuWorkers: 2,
    disableCuda: true,
    gpuRoy3Models: [
      { id: "Kaizo", role: "kaizo", roy3Buffer: kaizoBuf },
      { id: "CandOR", role: "candor", roy3Buffer: candorBuf },
      { id: "Phillips++", role: "phillips_pp", roy3Buffer: phillipsBuf }
    ],
    gpuHttpModels: [
      { id: "qwen_gpu0", role: "gpu_coder", client: mockGpuHttpClient, weight: 2.0, device: 0 }
    ]
  });

  var st = agent.status();
  check(st.cpuLoaded === true, "CPU Evelyn loaded in agent");
  check(st.cpuWorkerThreads >= 1, "CPU worker pool initialized");
  check(st.registeredGpuRoy3Models.length === 3, "3 Quartet GPU ROY3 peers registered");

  /* 2. Test Mode 1: Massive Inference across multi-core CPU workers + Tier-0 fast-path */
  var massivePrompts = [
    "144 / 12 + 8",
    "triage burn hydration step #1",
    "triage burn hydration step #2",
    "solve exact fraction sum #3",
    "triage burn hydration step #4",
    "25 * 40",
    "solve exact fraction sum #5",
    "triage burn hydration step #6"
  ];

  agent.runMassiveInference(massivePrompts, { maxTokens: 16 }, function (errM, resM) {
    if (errM) throw errM;
    check(resM.ok && resM.results.length === 8, "Mode 1 returned all 8 massive results in exact order");
    check(resM.telemetry.tier0FastPrompts === 2, "Mode 1 resolved 2 arithmetic prompts in 0 ms Tier-0");
    check(resM.results[0].text === "144 / 12 + 8 = 20", "Tier-0 exact math answer #0");
    check(resM.results[5].text === "25 * 40 = 1000", "Tier-0 exact math answer #5");
    check(resM.telemetry.cpuPromptsCompleted === 6, "Multi-core CPU Evelyn workers processed remaining 6 prompts");

    /* 3. Test Mode 2: CPU Evelyn + Other GPU Models (without GPU Evelyn) + Interactive Critique Repair! */
    var customVerifier = function (code) {
      var norm = String(code || "").replace(/\s+/g, "");
      if (norm.indexOf("functioncomputeSafeDose(kg){returnkg*4;}") >= 0) {
        return { ok: true, errors: [] };
      }
      return { ok: false, errors: ["expected computeSafeDose(kg) returning kg * 4"] };
    };

    agent.interactCpuEvelynWithGpuModels("Write JS function computeSafeDose(kg) returning kg * 4", {
      maxTokens: 20,
      verify: customVerifier,
      maxRepairs: 1
    }, function (err2, res2) {
      if (err2) throw err2;
      check(res2.ok === true, "Mode 2 pipeline succeeded");
      check(res2.cpuEvelynUsed === true, "Mode 2 used CPU Evelyn");
      check(res2.gpuEvelynUsed === false, "Mode 2 kept GPU strictly for other models");
      check(res2.gpuOtherModelsUsed.length >= 3, "Mode 2 engaged GPU other models");
      check(res2.repairRan === true && res2.verified === true, "CPU Evelyn caught bad GPU draft and repaired it interactively!");
      check(/kg \* 4/.test(res2.answer), "Repaired GPU code matches exact verified contract");
      check(res2.fusionSummary && typeof res2.fusionSummary.text === "string", "Mode 2 computed multi-model logit fusion");

      /* 4. Test Mode 3: Full-Spectrum (CPU Evelyn + GPU Evelyn + Other GPU Models) + PAL ExactRat Consensus! */
      var agentFull = new MDA.EvelynMultiDeviceAgent({
        evelynRoy3Buffer: evelynBuf,
        cpuWorkers: 1,
        useWorkerThreads: false,
        disableCuda: true,
        gpuRoy3Models: [
          { id: "Kaizo", role: "kaizo", roy3Buffer: kaizoBuf },
          { id: "CandOR", role: "candor", roy3Buffer: candorBuf },
          { id: "Phillips++", role: "phillips_pp", roy3Buffer: phillipsBuf }
        ],
        gpuHttpModels: [
          { id: "qwen_gpu0", role: "gpu_math_a", client: mockGpuHttpClient, weight: 1.8, device: 0 },
          { id: "inkling_gpu1", role: "gpu_math_b", client: mockGpuHttpPeer2, weight: 1.8, device: 1 }
        ]
      });

      agentFull.interactFullSpectrum("Compute the exact rational sum of 1/3 + 1/6 using solve()", {
        maxTokens: 20
      }, function (err3, res3) {
        if (err3) throw err3;
        check(res3.ok === true, "Mode 3 full-spectrum succeeded");
        check(res3.cpuEvelynUsed === true && res3.gpuEvelynUsed === true, "Mode 3 ran Evelyn on BOTH CPU and GPU alongside other GPU models");
        check(res3.gpuOtherModelsUsed.length >= 4, "Mode 3 ran all Quartet ROY3 + HTTP GPU peers");
        check(res3.verified === true, "Mode 3 verified exact 1/2 PAL rational consensus");
        check(res3.fusionSummary && res3.fusionSummary.modelLeaderSteps && res3.fusionSummary.modelLeaderSteps.evelyn_gpu !== undefined,
          "Mode 3 logit fusion included evelyn_gpu + specialist models");

        /* 5. Test Mode 4: Explicit 1 Evelyn on CPU + 1 Evelyn on GPU 0 + 1 Evelyn on GPU 1 */
        agentFull.runTriEvelyn1Cpu2Gpu("triage burn hydration step", { maxTokens: 16 }, function (err4, res4) {
          if (err4) throw err4;
          check(res4.ok && res4.mode === "tri_evelyn_1cpu_2gpu", "Mode 4 1-CPU + 2-GPU Tri-Evelyn ran");
          check(res4.cpuEvelynUsed === true && res4.gpuEvelynUsed === true, "Mode 4 engaged CPU Evelyn + GPU0 Evelyn + GPU1 Evelyn");
          check(res4.topology && /cuda:0/.test(res4.topology.gpu0) && /cuda:1/.test(res4.topology.gpu1), "Mode 4 pinned gpu0 and gpu1 Evelyn instances");

          /* 6. Test Mode 5: Paired Dual-GPU Islands (1 CPU Evelyn + [Evelyn+PeerA]@GPU0 + [Evelyn+PeerB]@GPU1) */
          agentFull.interactDualGpuPairedIslands("Compute the exact rational sum of 1/3 + 1/6 using solve()", {
            maxTokens: 20
          }, function (err5, res5) {
            if (err5) throw err5;
            check(res5.ok && res5.mode === "paired_islands_1cpu_2gpu", "Mode 5 Paired Dual-GPU Islands succeeded");
            check(res5.islands && res5.islands.length === 2, "Mode 5 formed both gpu0_island and gpu1_island");
            check(res5.islands[0].models.length >= 2 && res5.islands[1].models.length >= 2, "Each GPU island pairs an Evelyn model with specialist model(s)");
            check(res5.crossIslandConsensus === true && res5.verified === true, "Mode 5 achieved verified cross-island consensus across GPU 0 and GPU 1");

            /* 7. Test EvelynTrinityHub.askMultiDevice integration across modes */
            var hub = new Trinity.EvelynTrinityHub({ multiDeviceAgent: agentFull, enableMetal: false });
            hub.askMultiDevice("Compute 32 * 16", { mode: "paired_islands" }, function (errH, resH) {
              if (errH) throw errH;
              check(resH.ok && resH.fastPath && resH.answer === "32 * 16 = 512", "TrinityHub.askMultiDevice paired_islands fast-path works");
              agent.close();
              agentFull.close();
              doneAll();
            });
          });
        });
      });
    });
  });
}

runSuite(function () {
  console.log("evelyn_multi_device_agent_tests: " + passed + " passed");
});
