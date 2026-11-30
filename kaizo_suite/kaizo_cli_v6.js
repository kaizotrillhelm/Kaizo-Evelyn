#!/usr/bin/env node
/*
 * kaizo_cli_v6.js — Master 18-Point Functional & Red-Team Security Verifier CLI
 * Zero external dependencies. Zero third-party brand names.
 */
'use strict';

var path     = require('path');
var TMath    = require(path.join(__dirname, 'tmath_core.js'));
var Gap1     = require(path.join(__dirname, 'gap1_realtime_creative.js'));
var Gap2     = require(path.join(__dirname, 'gap2_cinema_pbr.js'));
var Gap3     = require(path.join(__dirname, 'gap3_repair_rag.js'));
var Gap4     = require(path.join(__dirname, 'gap4_quartet_and_resilience.js'));
var Gap5     = require(path.join(__dirname, 'gap5_autoresearch_videogame.js'));
var Chat     = require(path.join(__dirname, 'kaizo_chat_bridge.js'));
var Shield   = require(path.join(__dirname, 'kaizo_security_shield.js'));
var Bastion  = require(path.join(__dirname, 'device_bastion.js'));
var Sentinel = require(path.join(__dirname, 'online_sentinel.js'));

var bridge = new Chat.KaizoChatBridge();

/* 1-6: Core Functional & 6-Concept Checks */
var sopt = TMath.runAutoSuperoptimizer(64, 64, 20);
var guardOk = !Gap1.RealtimeBudgetGuard.check('audio_2.67ms', 63*1024*1024).allowed && Gap1.RealtimeBudgetGuard.check('audio_2.67ms', 16*1024).allowed;
var dualOk = Gap2.DualCamVerifier.verifyShot({
  durationSec:2.0, dt:0.5, floorY:0, obstacles:[{center:[-2,1,1],radius:0.3}],
  sampleAt:function(){return {horizontal:{pos:[0.2,1.6,3],lookAt:[0,1.5,0],fovYDeg:38,aspect:16/9,scopeBars:0,radius:0.3},vertical:{pos:[0.1,1.58,2],lookAt:[0,1.52,0],fovYDeg:46,aspect:9/16,scopeBars:0,radius:0.3},actorEye:[0,1.52,0],secondaryActor:[1.2,1.52,0]};}
}).passed;
var qDagOk = Gap4.QuartetDagOrchestrator.executeQuartetDAG('Animate repair clip with shock warning + 16:9 9:16 export', { ktn: bridge.pm.ktn, Gap2: Gap2 }).canDeclareComplete;
var cowExp = new Gap5.CowExperimentTree({ maxWallMs:400, maxJoules:20, initialFiles:{'a.wgsl':'v0'}, baselineScore:0.5 });
var prunedOk = cowExp.runExperiment({ hypothesis:'bad', fileDeltas:{'a.wgsl':'v1'}, evalEarlyFn:function(){return 0.2;}, evalFullFn:function(){return 0.2;}, estFullMs:100, wattsDraw:40 }).status === 'PRUNED_EARLY_SAVED_90PCT';
var playOk = Gap5.HeadlessGamePlaytester.verifyGameFactory(Gap5.HeadlessGamePlaytester.createSamplePlatformer, 240).passed;

/* 7-12: Local Host & Weight-Backdoor Red-Team Shields */
var cap = Shield.LoopbackHttpShield.generateBootCapToken();
var dnsRebindBlocked = !Shield.LoopbackHttpShield.verifyNodeRequest({ method:'POST', headers:{ host:'evil-rebind.com:8787', 'x-kaizo-cap':cap } }, 8787, cap).allowed;
var csrfBlocked      = !Shield.LoopbackHttpShield.verifyNodeRequest({ method:'POST', headers:{ host:'127.0.0.1:8787', origin:'https://evil.example', 'sec-fetch-site':'cross-site', 'x-kaizo-cap':cap } }, 8787, cap).allowed;
var legitLoopbackOk  =  Shield.LoopbackHttpShield.verifyNodeRequest({ method:'POST', headers:{ host:'127.0.0.1:8787', origin:'http://127.0.0.1:8787', 'sec-fetch-site':'same-origin', 'x-kaizo-cap':cap } }, 8787, cap).allowed;
var taint = new Shield.TaintSession(); taint.markUntrustedInput('downloaded_repo_chunk');
var taintBlockedExec = !taint.authorizeTool(2, false).allowed && taint.authorizeTool(0, false).allowed;
var spikedScales = new Float32Array(256).fill(1.0); spikedScales[42] = 950.0;
var weightShieldOk = !Shield.WeightBackdoorScanner.auditCheckpoint(new Uint8Array([0x80,0x04,0,0]), new Float32Array(8).fill(1)).safe &&
                     !Shield.WeightBackdoorScanner.auditCheckpoint(new Uint8Array([84,66,73,78]), spikedScales).safe;
var zeroEvalOk = Shield.ZeroEvalIrRunner.execLiftedAst(
  [{op:'LDA_ZP',arg:0},{op:'ASL_A'},{op:'CLC'},{op:'ADC_ZP',arg:1},{op:'STA_ZP',arg:2},{op:'RTS'}],
  { a:0, status:0, zp:new Uint8Array([10, 5, 0]) }, 64
).state.zp[2] === 25;

/* 13-18: Physical Peripheral Bastion & Online Anti-AI Sentinel */
var bKey = new Uint8Array(32); for (var i = 0; i < 32; i++) bKey[i] = (i * 9 + 17) & 0xFF;
var pair = Bastion.createBastionPair(bKey, new Uint8Array([1,2,3,4]));
var wireFrame = pair.sealCommand('DISPENSE:01');
var busAuthOk     =  pair.verifyAndOpen(wireFrame).ok;
var busReplayBlk  = !pair.verifyAndOpen(wireFrame).ok;
var badUsbBlk     = !Bastion.verifyUsbPlug({ port:'1-1.2', vid:0x1234, pid:0x5678, expectedClass:0x07, blockHiddenHidAndNet:true }, '1-1.2', 0x1234, 0x5678, [0x07, 0x03]).authorized;
var tamperWipeOk  =  pair.tripTamperSwitch().wiped && !pair.verifyAndOpen(pair.sealCommand('X') || wireFrame).ok;

var powChal = Sentinel.issueStatelessChallenge('srv_secret_key_01', '203.0.113.7', 14);
var powNonce = Sentinel.solveChallengeSync(powChal, 14);
var powOk = Sentinel.verifyStatelessPoW('srv_secret_key_01', '203.0.113.7', powChal, powNonce).valid &&
           !Sentinel.verifyStatelessPoW('srv_secret_key_01', '198.51.100.9', powChal, powNonce).valid;
var canaryOk = Sentinel.isCanaryProbe('/.env') && !Sentinel.isCanaryProbe('/studio');

var report = {
  '01_TMath_AllKernelsBitExact': sopt.allKernels.every(function(k){return k.bitExact;}),
  '02_Realtime_MicroBrain_BudgetGuard': guardOk,
  '03_DualCam_16x9_And_9x16_Verified': dualOk,
  '04_Quartet_4Token_PLK1_DAG': qDagOk,
  '05_Autoresearch_COW_EarlyPruner': prunedOk,
  '06_Headless_Playtester_100k_s': playOk,
  '07_Firewall_DNS_Rebinding_Blocked': dnsRebindBlocked,
  '08_Firewall_CrossTab_CSRF_Blocked': csrfBlocked,
  '09_Firewall_BootCapToken_Verified': legitLoopbackOk,
  '10_RuleOfTwo_TaintGuard_PromptInj_Blocked': taintBlockedExec,
  '11_WeightScanner_Pickle_And_CircuitSpike_Blocked': weightShieldOk,
  '12_ZeroEval_AST_Runner_NoNewFunction': zeroEvalOk,
  '13_DeviceBastion_ChaCha20_WireAuth': busAuthOk,
  '14_DeviceBastion_Replay_Blocked': busReplayBlk,
  '15_DeviceBastion_Composite_BadUSB_Blocked': badUsbBlk,
  '16_DeviceBastion_Tamper_Zeroizer': tamperWipeOk,
  '17_OnlineSentinel_Stateless_SHA256_PoW': powOk,
  '18_OnlineSentinel_Canary_Honeypot': canaryOk
};

var allPassed = Object.keys(report).every(function (k) { return report[k] === true; });
console.log(JSON.stringify({ ALL_18_FORTRESS_CHECKS_PASSED: allPassed, checks: report }, null, 2));
process.exit(allPassed ? 0 : 1);
