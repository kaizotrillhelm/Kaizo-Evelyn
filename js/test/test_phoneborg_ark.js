/* js/test/test_phoneborg_ark.js
 * Comprehensive automated test suite for Evelyn's clean-room ES5 & C adaptations
 * from dzaczek/phoneborg (https://github.com/dzaczek/phoneborg, Apache-2.0):
 *   1. Zero-APK ADB E-Waste Assimilator, 32-bit-userland/64-bit-kernel TV-box rescue,
 *      placeholder/duplicate serial guards, CIDR/range scan, & 15s adb link healer
 *   2. Idempotent reversible Android/TV RAM slimmer + neverDisableSubstrings brick-guard
 *   3. RssAnon + sparse-embedding memory sizing & effective-bandwidth tok/s predictor
 *   4. Zero-decode 1-token logprobs Sovereign Quartet router + 0.5 mass safety gate
 *   5. Constant-context stateless job runner + two-strike finish gate + language lock + noTool breaker
 *   6. Epoch-synchronized prima.cpp-style pipeline ring + single-tunnel port-offset trick
 *   7. Two-phase prefill vs idle-stream timeouts (live mock HTTP server), 1s reaper & 75 C thermal spill
 *   8. ARM64 /proc/cpuinfo ISA variant dispatch & big.LITTLE core_ctl thread rules + strict ES5 audit
 */
"use strict";

var fs = require("fs");
var path = require("path");
var http = require("http");

var PB = require("../evelyn_phoneborg_ark.js");
var Mem = require("../evelyn_memory_budget.js");
var Omni = require("../evelyn_omnilink_bridge.js");
var Gw = require("../evelyn_ai_gateway.js");
var Drv = require("../evelyn_gguf_driver.js");
var CpuProbe = require("../evelyn_cpu_probe.js");

var passed = 0, failed = 0;

function ok(label, cond, extra) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error("  FAIL: " + label + (extra ? (" -> " + extra) : ""));
  }
}

/* =========================================================================
   0. ATTRIBUTION & LICENCE METADATA CHECK
   ========================================================================= */
ok("SOURCE_CREDIT cites dzaczek/phoneborg Apache-2.0 and ADRs",
  PB.SOURCE_CREDIT &&
  PB.SOURCE_CREDIT.project === "dzaczek/phoneborg" &&
  PB.SOURCE_CREDIT.url === "https://github.com/dzaczek/phoneborg" &&
  PB.SOURCE_CREDIT.license === "Apache-2.0" &&
  PB.SOURCE_CREDIT.adrsUsed.length >= 15);

/* =========================================================================
   1. ADB E-WASTE ASSIMILATOR, TV-BOX RESCUE, SCANNER & LINK HEALER
   ========================================================================= */
(function testAssimilatorAndHealer() {
  /* Placeholder & duplicate serial guards (ADR-019, ADR-035) */
  ok("Placeholder serials rejected and fallback picks android_id then hostname",
    PB.isPlaceholderSerial("0123456789ABCDEF") === true &&
    PB.isPlaceholderSerial("unknown") === true &&
    PB.pickNodeId("0123456789ABCDEF", "9f8e7d6c5b4a", "tvbox") === "aid-9f8e7d6c5b4a" &&
    PB.pickNodeId("0123456789ABCDEF", "", "shield-livingroom") === "host-shield-livingroom" &&
    PB.pickNodeId("FA891A02345", "9f8e", "pixel") === "FA891A02345");

  var dups = PB.duplicateSerials([
    { serial: "CLONE123" }, { serial: "CLONE123" }, { serial: "REAL999" }
  ]);
  ok("Duplicate USB hub serials flagged while unique serial passes",
    dups["CLONE123"] === true && !dups["REAL999"]);

  /* Cheap Android TV box: 32-bit userland (`armeabi-v7a`) over 64-bit `aarch64` kernel */
  var tvArch = PB.resolveDeviceArch("armeabi-v7a,armeabi", "aarch64");
  var old32Arch = PB.resolveDeviceArch("armeabi-v7a", "armv7l");
  ok("32-bit userland over aarch64 kernel rescued; true 32-bit armv7l rejected",
    tvArch.supported === true && tvArch.arch === "arm64" && tvArch.userland32Bit === true &&
    old32Arch.supported === false);

  /* Exponential backoff 30s -> 60s -> ... -> 10m cap */
  ok("Provisioning backoff starts at 30s and caps at 10m",
    PB.nextBackoffMs(0) === 30000 &&
    PB.nextBackoffMs(30000) === 60000 &&
    PB.nextBackoffMs(300000) === 600000 &&
    PB.nextBackoffMs(600000) === 600000);

  /* Device planner respects duplicate/placeholder veto, backoff window, and forced retry */
  var dpDup = PB.planDevice({ status: "new" }, { duplicate: true, autoProvision: true, nowMs: 1000 });
  var dpWait = PB.planDevice({ status: "failed", nextAttemptMs: 50000 }, { autoProvision: true, nowMs: 10000 });
  var dpForce = PB.planDevice({ status: "failed", nextAttemptMs: 50000 }, { forced: true, autoProvision: false, nowMs: 10000 });
  ok("planDevice enforces duplicate veto, backoff wait, and forced retry",
    dpDup.attempt === false && dpDup.status === "failed" &&
    dpWait.attempt === false && dpWait.reason === "backoff_waiting" &&
    dpForce.attempt === true && dpForce.status === "provisioning");

  /* Network ADB target scanner (ADR-035) */
  var cidr24 = PB.expandScanTargets("192.168.50.0/24", 5555);
  var shortRange = PB.expandScanTargets("192.168.50.10-14", 5555);
  var hugeCidr = PB.expandScanTargets("10.0.0.0/16", 5555);
  ok("expandScanTargets expands /24 (254 hosts), octet range (5 hosts), and rejects >4096 hosts",
    cidr24.ok && cidr24.targets.length === 254 && cidr24.targets[0] === "192.168.50.1:5555" &&
    shortRange.ok && shortRange.targets.length === 5 && shortRange.targets[4] === "192.168.50.14:5555" &&
    hugeCidr.ok === false && /max 4096/.test(hugeCidr.error) &&
    /ChaCha20/.test(cidr24.securityNotice));

  /* ADB link healer (ADR-006 / ADR-019): restores missing reverse & forward on exact advertised port */
  var healRes = PB.planAdbLinkHeal({
    serial: "MI8SERIAL",
    controllerPort: 18080,
    servePort: 18090,
    reverseListOut: "", /* dropped during USB re-enumeration! */
    procCmdline: "/data/local/tmp/evelyn_ark/bin/evelyn_metal\0--daemon\0--advertise-port=54321",
    forwardListOut: "OTHER_PHONE tcp:51111 tcp:18090\n"
  });
  ok("planAdbLinkHeal restores missing reverse and recreates forward on advertised port 54321",
    healRes.ok && healRes.advertisePort === 54321 &&
    healRes.restored.length === 2 &&
    healRes.restored[0] === "reverse tcp:18080" &&
    healRes.restored[1] === "forward tcp:54321->18090");

  var healRebooted = PB.planAdbLinkHeal({
    serial: "MI8SERIAL",
    reverseListOut: "UsbFfs tcp:18080 tcp:18080\n",
    procCmdline: "/system/bin/logd" /* stale PID reused after phone reboot! */
  });
  ok("planAdbLinkHeal detects stale PID after phone reboot and requests re-provisioning",
    healRebooted.ok === false && healRebooted.error === "agent_not_running_needs_reprovision");

  /* OmniLink integration bridge */
  var omniHost = new Omni.OmniLinkHost();
  var provPlan = omniHost.assimilateAndroidEwaste({
    serial: "0123456789ABCDEF",
    androidId: "shield2017_darcy",
    abiList: "armeabi-v7a",
    unameM: "aarch64",
    cpuinfo: "Features : fp asimd aes crc32\n"
  });
  ok("OmniLinkHost.assimilateAndroidEwaste builds zero-APK ROY3 provisioning plan for TV box",
    provPlan.ok && provPlan.nodeId === "aid-shield2017_darcy" &&
    provPlan.userland32Bit === true && provPlan.armVariant === "armv8-a" &&
    provPlan.steps.length === 7);
})();

/* =========================================================================
   2. IDEMPOTENT REVERSIBLE RAM SLIMMER & SYSTEM PACKAGE BRICK-GUARD
   ========================================================================= */
(function testRamSlimmer() {
  ok("Brick-guard protects systemui, launcher, settings, shell (mediashell), inputmethod & com.android.phone",
    PB.isProtectedPackage("com.android.systemui") &&
    PB.isProtectedPackage("com.google.android.apps.mediashell") && /* Chromecast stays safe via 'shell' substring! */
    PB.isProtectedPackage("com.android.phone") &&
    PB.isProtectedPackage("com.android.inputmethod.latin") &&
    !PB.isProtectedPackage("com.netflix.ninja"));

  var pkgList = [
    "package:com.android.systemui",
    "package:com.android.phone",
    "package:com.google.android.apps.mediashell",
    "package:com.netflix.ninja",
    "package:com.google.android.youtube.tv",
    "package:com.android.contacts",
    "package:com.google.android.setupwizard"
  ].join("\n");

  var slimNoTel = PB.buildSlimPlan(pkgList, "org.lineageos.jelly\n", { telephony: false });
  var slimWithTel = PB.buildSlimPlan(pkgList, slimNoTel.slimStateText, { telephony: true });
  ok("buildSlimPlan disables Netflix/YouTube TV, skips contacts unless telephony=true, & merges slim.state idempotently",
    slimNoTel.disabledNow.indexOf("com.netflix.ninja") >= 0 &&
    slimNoTel.disabledNow.indexOf("com.android.contacts") < 0 &&
    slimWithTel.disabledNow.indexOf("com.android.contacts") >= 0 &&
    slimWithTel.mergedState.indexOf("org.lineageos.jelly") >= 0 &&
    slimWithTel.shellCommands.some(function (c) { return /max_cached_processes 4/.test(c); }));

  var unslim = PB.buildUnslimPlan(slimWithTel.slimStateText);
  ok("buildUnslimPlan restores every disabled package and deletes slim.state",
    unslim.restoredPackages.length === 4 &&
    unslim.shellCommands.indexOf("pm enable com.netflix.ninja") >= 0 &&
    unslim.shellCommands[unslim.shellCommands.length - 1].indexOf("rm -f ") === 0);

  var memAvail = PB.parseMemAvailableBytes("MemTotal:        3014656 kB\nMemFree:          212000 kB\nMemAvailable:    1677721 kB\n");
  ok("parseMemAvailableBytes converts /proc/meminfo kB to exact bytes",
    memAvail === 1677721 * 1024);
})();

/* =========================================================================
   3. RSSANON + SPARSE EMBEDDING MEMORY PLANNER & BANDWIDTH PREDICTOR
   ========================================================================= */
(function testMemoryAndBandwidth() {
  var MIB = 1024 * 1024;
  /* Mi 8 real measurement (ADR-012): MemAvailable=2984 MiB, RssAnon=220 MiB (NOT full RSS 632 MiB!), reserve=600 MiB */
  var budget = Mem.computeSwitchBudgetRssAnon(2984 * MIB, 220 * MIB, 600 * MIB);
  ok("computeSwitchBudgetRssAnon avoids double-counting mmap weights (2984 + 220 - 600 = 2604 MiB)",
    budget === 2604 * MIB);

  /* Gemma 3n E2B / ROY3 sparse embedding test (ADR-012 addendum):
     2886 MiB file, 1446 MiB resident (1440 MiB sparse per-layer embeddings -> only 10% = 144 MiB counted!) */
  var g3nFit = Mem.planModelSwitchMemory({
    fileSizeBytes: 2886 * MIB,
    residentBytes: 1446 * MIB,
    shape: { layers: 30, kvHeads: 2, headDim: 128 },
    ctxSize: 16384,
    slots: 2,
    kvType: "auto",
    budgetBytes: 2200 * MIB
  });
  var naiveFit = Mem.planModelSwitchMemory({
    fileSizeBytes: 2886 * MIB,
    residentBytes: 0, /* naive full-file sizing */
    shape: { layers: 30, kvHeads: 2, headDim: 128 },
    ctxSize: 16384,
    slots: 2,
    kvType: "auto",
    budgetBytes: 2200 * MIB
  });
  ok("Sparse row-streamed embedding accounting fits 2886 MiB file inside 2200 MiB budget via q8_0/ctx cascade while naive full-file fails",
    g3nFit.fits === true && naiveFit.fits === false);

  /* Mi 8 bandwidth benchmark (docs/BENCHMARKS.md): Qwen2.5-1.5B (1065 MiB) @ 6.8 tok/s => ~7.59 GB/s (t2) */
  var pred = Mem.predictBandwidthTokPerSec(6.8, 1065 * MIB, 2374 * MIB);
  ok("predictBandwidthTokPerSec reproduces Mi 8 t2 (~7.59 GB/s) and predicts ~3.0 tok/s for 2374 MiB model",
    pred.tier === "t2" && Math.abs(pred.genGBps - 7.594) < 0.05 &&
    pred.predictedTokS >= 2.9 && pred.predictedTokS <= 3.2);
})();

/* =========================================================================
   4. ZERO-DECODE 1-TOKEN LOGPROBS QUARTET ROUTER + 0.5 MASS SAFETY GATE
   ========================================================================= */
(function testQuartetLogprobsRouter() {
  var router = new PB.OneTokenLogprobsRouter();
  var reqPayload = router.buildRequestPayload("qwen3-4b", "Quote Genesis 1:1 verbatim without changing punctuation.");
  ok("OneTokenLogprobsRouter builds cached 1-token request with thinking disabled and top_logprobs=20",
    reqPayload.max_tokens === 1 && reqPayload.temperature === 0 &&
    reqPayload.logprobs === true && reqPayload.top_logprobs === 20 &&
    reqPayload.cache_prompt === true &&
    reqPayload.chat_template_kwargs.enable_thinking === false);

  /* Class B = candor_verbatim_knowledge -> persona/CandOR (exact canonical spelling!) */
  var decCandor = router.decide([
    { token: "B", logprob: Math.log(0.82) },
    { token: "A", logprob: Math.log(0.06) },
    { token: "C", logprob: Math.log(0.05) }
  ]);
  ok("Logprobs router maps letter B to persona/CandOR with exact spelling and high confidence",
    decCandor.ok && decCandor.route === "candor_verbatim_knowledge" &&
    decCandor.target === "persona/CandOR" && decCandor.confidence > 0.85);

  /* Class D = phillips_systems_code -> persona/Phillips++ */
  var decPhillips = router.decide([
    { token: "D", logprob: Math.log(0.74) },
    { token: "F", logprob: Math.log(0.12) }
  ]);
  ok("Logprobs router maps letter D to persona/Phillips++",
    decPhillips.ok && decPhillips.target === "persona/Phillips++");

  /* Small-model drift guard (ADR-033): model tries to answer "Sure" (0.91) instead of A..F (sum = 0.08 < 0.5)! */
  var decDrift = router.decide([
    { token: "Sure", logprob: Math.log(0.91) },
    { token: "A", logprob: Math.log(0.05) },
    { token: "B", logprob: Math.log(0.03) }
  ]);
  ok("routerMinMass=0.5 catches small model answering instead of classifying and falls back safely",
    decDrift.ok === false && decDrift.fallback === true && decDrift.route === "fallback");
})();

/* =========================================================================
   5. CONSTANT-CONTEXT STATELESS JOB RUNNER + SMALL-MODEL GUARDS
   ========================================================================= */
(function testStatelessJobs() {
  var runner = new PB.StatelessJobRunner();
  var job = runner.createJob("Write a 2-part austere water guide in Spanish", { title: "Solar Water Guide" });

  /* 3 consecutive missing tool calls trigger noTool circuit breaker -> waiting */
  runner.applyStep(job, {});
  runner.applyStep(job, {});
  var rNoTool = runner.applyStep(job, {});
  ok("noTool circuit breaker pauses job after 3 consecutive tool-less responses",
    rNoTool.status === "waiting" && /no tool call in 3/.test(rNoTool.question));

  runner.say(job, "Switched orchestrator to tool-capable model; continue.");
  runner.applyStep(job, {
    toolCall: {
      name: "plan_tasks",
      arguments: {
        language: "Spanish",
        tasks: [
          { title: "SODIS UV bottle protocol", doc: "part1_sodis" },
          { title: "Ceramic filter maintenance", doc: "part2_filter" }
        ]
      }
    }
  });

  var capturedPrompts = [];
  runner.applyStep(job, {
    toolCall: {
      name: "delegate",
      arguments: {
        tasks: [
          { worker: "mi8", task: "Explain 6-hour PET sun disinfection.", save_as: "part1_sodis" },
          { worker: "poco", task: "Explain cleaning ceramic candle pores.", context: ["part1_sodis"], save_as: "part2_filter" }
        ]
      }
    }
  }, function (wReq) {
    capturedPrompts.push(wReq.prompt);
    return "Texto verificado para " + wReq.saveAs + ": " + new Array(80).join("agua limpia ");
  });

  ok("Language lock injects 'Write strictly in Spanish.' into every worker delegation prompt",
    capturedPrompts.length === 2 &&
    capturedPrompts[0].indexOf("Write strictly in Spanish.") >= 0 &&
    capturedPrompts[1].indexOf("CONTEXT:\n## part1_sodis") === 0);

  /* Constant-context check: buildStepPrompt clips long docs to 160-char preview unless read_doc is called */
  var pPreview = runner.buildStepPrompt(job, 2);
  runner.applyStep(job, { toolCall: { name: "read_doc", arguments: { name: "part1_sodis" } } });
  var pFull = runner.buildStepPrompt(job, 2);
  ok("Stateless prompt keeps 160-char doc previews by default and expands only after read_doc",
    pPreview.length < pFull.length && pFull.indexOf("FULL VIEW") >= 0);

  /* Two-strike finish gate (ADR-021): first finish defers; writing a new doc resets finishAsked; second consecutive finish completes! */
  var fin1 = runner.applyStep(job, { toolCall: { name: "finish", arguments: { documents: ["part1_sodis", "part2_filter"] } } });
  ok("First finish call is refused once so small orchestrator verifies against goal",
    fin1.finishDeferred === true && job.status === "running");

  /* Writing a doc clears finishAsked! */
  runner.applyStep(job, { toolCall: { name: "write_doc", arguments: { name: "part2_filter", text: "Updated filter section." } } });
  var finAfterWrite = runner.applyStep(job, { toolCall: { name: "finish", arguments: { documents: ["part1_sodis", "part2_filter"] } } });
  var finFinal = runner.applyStep(job, { toolCall: { name: "finish", arguments: { documents: ["part1_sodis", "part2_filter"], summary: "Complete" } } });
  ok("write_doc resets finishAsked, and second consecutive finish completes and assembles Markdown",
    finAfterWrite.finishDeferred === true && finFinal.status === "done" &&
    finFinal.result.indexOf("# Solar Water Guide") === 0 &&
    finFinal.result.indexOf("Updated filter section.") >= 0);
})();

/* =========================================================================
   6. EPOCH-SYNCHRONIZED PIPELINE RING & PROPORTIONAL LAYER WINDOWS (ADR-037)
   ========================================================================= */
(function testPrimaPipelineRing() {
  var GIB = 1024 * 1024 * 1024;
  var p2 = PB.computePrimaPorts(18090, 2);
  var tMapMid = PB.computePrimaTunnelMap(18090, 1, 3);
  var tMapLast = PB.computePrimaTunnelMap(18090, 2, 3);
  ok("Port-offset trick maps bindPort=servePort and collapses last-rank next+master onto one tunnel",
    p2.dataPort === 18088 && p2.bindPort === 18090 && p2.signalPort === 18090 &&
    tMapMid[18089] === "master" && tMapMid[18091] === "next" &&
    tMapLast[18088] === "master" && tMapLast[18091] === undefined);

  var lw = PB.planPipelineLayerWindows(32, Math.floor(8.5 * GIB), [
    { id: "pixel8pro", freeRamBytes: 8 * GIB },
    { id: "poco_f3", freeRamBytes: 4 * GIB }
  ]);
  ok("planPipelineLayerWindows assigns 1 block to host rank 0 and splits 31 blocks proportionally summing to 32",
    lw.ok && lw.windows[0] === 1 &&
    (lw.windows[0] + lw.windows[1] + lw.windows[2]) === 32 &&
    lw.windows[1] > lw.windows[2]);

  var ring = new PB.EpochPipelineRing({ initialEpoch: 100, memberIds: ["pixel", "oneplus"] });
  ring.reportHeartbeat("pixel", { state: "prima", primaEpoch: 100, restarts: 0 });
  var ev1 = ring.evaluate();
  ring.reportHeartbeat("oneplus", { state: "prima", primaEpoch: 100, restarts: 0 });
  var ev2 = ring.evaluate();
  /* Simulate oneplus crashing and self-restarting (restarts: 1) -> must bump epoch to 101 & stop head! */
  var evCrash = ring.reportHeartbeat("oneplus", { state: "prima", primaEpoch: 100, restarts: 1 });
  ok("EpochPipelineRing starts head only when all ranks match epoch and bumps epoch on worker self-restart",
    ev1.allReady === false && ev2.allReady === true && ev2.headRunning === true &&
    evCrash.allReady === false && ring.epoch > 100);
})();

/* =========================================================================
   7. THERMAL SPILL, 1s SUSPECT REAPER & LIVE TWO-PHASE STREAMING TIMEOUT
   ========================================================================= */
(function testThermalReaperAndGateway() {
  var pool = new PB.ThermalReaperPool({ heartbeatIntervalMs: 5000, thermalLimitC: 75, spillDelta: 2 });
  pool.registerNode({ id: "hot_oneplus", benchmarked: true, tempC: 79, genTokS: 14, nowMs: 1000 });
  pool.registerNode({ id: "cool_pixel", benchmarked: true, tempC: 44, genTokS: 12, nowMs: 1000 });

  /* Pin prefix to hot_oneplus manually, then pick -> should spill to cool_pixel because 79 C >= 75 C! */
  pool.pins["sess_1"] = "hot_oneplus";
  var picked = pool.pickNode({ prefixKey: "sess_1", nowMs: 1500 });
  ok("ThermalReaperPool spills pinned session off 79 C phone onto 44 C phone",
    picked && picked.node.id === "cool_pixel");

  /* Start pre-first-byte request on cool_pixel, then freeze cool_pixel past 3 missed heartbeats (16s) */
  var retriedIds = [];
  pool.startRequest("req_freeze_1", "cool_pixel", {
    onReapRetry: function (r) { retriedIds.push(r.nodeId); }
  });
  pool.startRequest("req_already_streaming", "cool_pixel", {
    onReapRetry: function () { retriedIds.push("SHOULD_NOT_RETRY"); }
  });
  pool.markFirstByte("req_already_streaming");

  var reaped = pool.reap(17000); /* 16s > 15s suspect threshold! */
  ok("1s reaper cancels suspect-node requests: retries pre-first-byte request and never retries post-first-byte stream",
    reaped.length === 2 && retriedIds.length === 1 && retriedIds[0] === "cool_pixel");

  /* PrefixAwareGateway thermal spill + Quartet logprobs integration */
  var gw = new Gw.PrefixAwareGateway({
    replicas: [
      { id: "rep_hot", healthy: true, tempC: 78, queueDepth: 0, prefixes: { pfxA: true }, handler: function (rq, cb) { cb(null, "hot"); } },
      { id: "rep_cool", healthy: true, tempC: 42, queueDepth: 0, prefixes: {}, genTokS: 20, handler: function (rq, cb) { cb(null, "cool"); } }
    ]
  });
  ok("PrefixAwareGateway spills warm prefix off 78 C replica and exposes classifyLogprobs",
    gw.pickReplica("pfxA").id === "rep_cool" &&
    gw.classifyLogprobs([{ token: "C", logprob: -0.05 }]).target === "persona/evelyn");
})();

/* =========================================================================
   8. ARM64 FEATURE DISPATCH, big.LITTLE core_ctl & STRICT ES5 AUDIT
   ========================================================================= */
(function testArmAndEs5Audit() {
  var armProbe = CpuProbe.probeArmBigLittle({
    cpuinfo: "Features : fp asimd evtstrm aes crc32 asimdhp\n",
    procStatus: "Name:\tevelyn\nCpus_allowed_list:\t0-3,6,7\n",
    maxFreqKHz: { 0: 1766400, 1: 1766400, 2: 1766400, 3: 1766400, 6: 2803200, 7: 2803200 },
    policy: "big"
  });
  ok("EvelynCpuProbe.probeArmBigLittle selects armv8.2-a+fp16, 2 big cores, and pinWithTaskset=false",
    armProbe.available && armProbe.variant === "armv8.2-a+fp16" &&
    armProbe.threads === 2 && armProbe.pinWithTaskset === false);

  /* Strict ES5 syntax check on js/evelyn_phoneborg_ark.js */
  var src = fs.readFileSync(path.join(__dirname, "..", "evelyn_phoneborg_ark.js"), "utf8");
  var arrowRe = new RegExp("\\)\\s*" + "=>");
  var constLetRe = /\b(?:const|let)\s+[A-Za-z_$]/;
  ok("evelyn_phoneborg_ark.js is 100% plain ES5 (zero const/let/arrow functions)",
    !arrowRe.test(src) && !constLetRe.test(src));
})();

/* =========================================================================
   9. LIVE MOCK HTTP SERVER: ADR-024 TWO-PHASE STREAMING TIMEOUTS
      (1) Slow prefill exceeding firstTokenTimeoutMs -> err.retryable === true
      (2) Steady stream longer than idleTimeoutMs -> succeeds cleanly!
      (3) Stream stalling mid-generation -> err.phase === 'stream_idle', retryable === false
   ========================================================================= */
(function testLiveTwoPhaseDriver() {
  var mode = "slow_prefill";
  var srv = http.createServer(function (req, res) {
    if (mode === "slow_prefill") {
      /* Never send first byte before firstTokenTimeoutMs (60 ms) */
      var t1 = setTimeout(function () { res.end(); }, 300);
      req.on("close", function () { clearTimeout(t1); });
      return;
    }
    if (mode === "steady_stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      /* Send 4 chunks spaced 35 ms apart (total 140 ms > idleTimeoutMs 80 ms, but silence never >= 80 ms!) */
      var step = 0;
      var iv = setInterval(function () {
        step++;
        if (step <= 3) {
          res.write("data: " + JSON.stringify({ choices: [{ delta: { content: "ok" + step + " " } }] }) + "\n\n");
        } else {
          clearInterval(iv);
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }, 35);
      req.on("close", function () { clearInterval(iv); });
      return;
    }
    if (mode === "stall_mid_stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("data: " + JSON.stringify({ choices: [{ delta: { content: "partial " } }] }) + "\n\n");
      /* Now go silent so idleTimeoutMs (60 ms) fires! */
      var t2 = setTimeout(function () { res.end(); }, 400);
      req.on("close", function () { clearTimeout(t2); });
    }
  });

  srv.listen(0, "127.0.0.1", function () {
    var port = srv.address().port;
    var drv = new Drv.EvelynInklingDriver({
      host: "127.0.0.1",
      port: port,
      firstTokenTimeoutMs: 70,
      idleTimeoutMs: 85
    });

    /* Case 1: Slow prefill -> retryable first_token timeout */
    mode = "slow_prefill";
    drv.streamWithDriver({ messages: [{ role: "user", content: "hi" }], reservedOutputTokens: 16 }, function (err1) {
      ok("Two-phase driver marks pre-first-byte timeout as retryable first_token failure",
        !!err1 && err1.phase === "first_token" && err1.retryable === true);

      /* Case 2: Steady stream outlasting idleTimeoutMs in total wall time without stalling */
      mode = "steady_stream";
      drv.streamWithDriver({ messages: [{ role: "user", content: "hi" }], firstTokenTimeoutMs: 200, idleTimeoutMs: 85, reservedOutputTokens: 16 }, function (err2, res2) {
        ok("Two-phase driver keeps long steady stream alive across chunk resets",
          !err2 && res2 && res2.contentText === "ok1 ok2 ok3 ");

        /* Case 3: Mid-stream silence -> non-retryable stream_idle timeout */
        mode = "stall_mid_stream";
        drv.streamWithDriver({ messages: [{ role: "user", content: "hi" }], firstTokenTimeoutMs: 200, idleTimeoutMs: 60, reservedOutputTokens: 16 }, function (err3) {
          ok("Two-phase driver aborts mid-stream hang as non-retryable stream_idle",
            !!err3 && err3.phase === "stream_idle" && err3.retryable === false);

          srv.close(function () {
            console.log("PhoneBorg Ark suite: " + passed + " passed, " + failed + " failed");
            process.exit(failed > 0 ? 1 : 0);
          });
        });
      });
    });
  });
})();
