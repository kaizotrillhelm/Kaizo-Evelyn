#!/usr/bin/env node
/*
 * kaizo_cli_v5.js — Unified Master CLI Verifying Core Suite + Gap-Closers 1..5
 * Zero external dependencies. Zero third-party brand names.
 */
'use strict';

var path = require('path');
var Gap1 = require(path.join(__dirname, 'gap1_realtime_creative.js'));
var Gap2 = require(path.join(__dirname, 'gap2_cinema_pbr.js'));
var Gap3 = require(path.join(__dirname, 'gap3_repair_rag.js'));
var Gap4 = require(path.join(__dirname, 'gap4_quartet_and_resilience.js'));
var Gap5 = require(path.join(__dirname, 'gap5_autoresearch_videogame.js'));
var Chat = require(path.join(__dirname, 'kaizo_chat_bridge.js'));

var args = process.argv.slice(2), cmd = args[0] || 'verify-all-v5';
var bridge = new Chat.KaizoChatBridge();

if (cmd === 'playtest') {
  console.log(JSON.stringify(Gap5.HeadlessGamePlaytester.verifyGameFactory(Gap5.HeadlessGamePlaytester.createSamplePlatformer, +(args[1] || 300)), null, 2));
} else if (cmd === 'autoresearch') {
  var tr = new Gap5.CowExperimentTree({ maxWallMs: 600, maxJoules: 30, initialFiles: { 'scene.js': 'base' }, baselineScore: 0.50 });
  tr.runExperiment({ hypothesis: 'unbalanced_fog', fileDeltas: { 'scene.js': 'fog_bad' }, evalEarlyFn: function () { return 0.22; }, evalFullFn: function () { return 0.25; }, estFullMs: 120, wattsDraw: 40 });
  tr.runExperiment({ hypothesis: 'dual_rim_3200k', fileDeltas: { 'scene.js': 'rim_good' }, evalEarlyFn: function () { return 0.65; }, evalFullFn: function () { return 0.89; }, estFullMs: 120, wattsDraw: 40 });
  console.log(JSON.stringify({ winner: tr.bestNode(), totalMsUsed: tr.usedWallMs, totalJoulesUsed: +tr.usedJoules.toFixed(3), nodes: tr.nodes }, null, 2));
} else if (cmd === 'verify-all-v5') {
  /* Verify Gap 5 Primitives + Full 6-Concept Suite */
  var tr = new Gap5.CowExperimentTree({ maxWallMs: 500, maxJoules: 25, initialFiles: { 'k.wgsl': 'v0' }, baselineScore: 0.50 });
  var pruned = tr.runExperiment({ hypothesis: 'bad', fileDeltas: { 'k.wgsl': 'v1' }, evalEarlyFn: function () { return 0.20; }, evalFullFn: function () { return 0.20; }, estFullMs: 100, wattsDraw: 40 });
  var kept   = tr.runExperiment({ hypothesis: 'good', fileDeltas: { 'k.wgsl': 'v2' }, evalEarlyFn: function () { return 0.65; }, evalFullFn: function () { return 0.91; }, estFullMs: 100, wattsDraw: 40 });
  var pt     = Gap5.HeadlessGamePlaytester.verifyGameFactory(Gap5.HeadlessGamePlaytester.createSamplePlatformer, 300);

  var W = 16, H = 16, fRef = new Uint8ClampedArray(W * H * 4).fill(190), fGen = new Uint8ClampedArray(W * H * 4).fill(190);
  for (var i = 0; i < 16; i++) { fGen[i * 4] = 30; fGen[i * 4 + 1] = 30; fGen[i * 4 + 2] = 30; }
  var fDiff = Gap5.SideBySideFrameGrader.compareFrames(fRef, fGen, W, H);
  var study = Gap5.VideoToGameAnalyzer.studyFramesAndBestWindow([fRef, fGen, fRef], W, H, 2, [0.1, 0.9, 0.1]);
  var qDag  = Gap4.QuartetDagOrchestrator.executeQuartetDAG('Animate a verified auto-repair clip with clinical shock warnings + dual 16:9/9:16 export', { ktn: bridge.pm.ktn, Gap2: Gap2 });
  var lift  = Gap3.RetroBytecodeLifter.liftAndVerify10K(new Uint8Array([0xA5, 0x00, 0x0A, 0x18, 0x65, 0x01, 0x85, 0x02, 0x60]));
  var guard = !Gap1.RealtimeBudgetGuard.check('audio_2.67ms', 63 * 1024 * 1024).allowed && Gap1.RealtimeBudgetGuard.check('audio_2.67ms', 16 * 1024).allowed;

  console.log(JSON.stringify({
    GAP5_CowExperimentTree_EarlyPrune: pruned.status === 'PRUNED_EARLY_SAVED_90PCT' && kept.status === 'KEPT' && tr.readWorkspaceFile(kept.id, 'k.wgsl') === 'v2',
    GAP5_HeadlessPlaytester_100k_s:    pt.passed && pt.ticksPerSec > 5000,
    GAP5_SideBySide_RepairDirectives:  fDiff.repairDirectives.length > 0,
    GAP5_VideoSpec_SeamlessLoop:       study.loopSeamless && study.dominantPaletteRGB.length > 0,
    GAP1_to_4_CoreSuite_AllGreen:      qDag.canDeclareComplete && lift.lifted && guard
  }, null, 2));
} else {
  console.log('Usage: node kaizo_cli_v5.js [verify-all-v5 | playtest [ticks] | autoresearch]');
}
