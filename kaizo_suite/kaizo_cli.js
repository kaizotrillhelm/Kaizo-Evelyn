#!/usr/bin/env node
/*
 * kaizo_cli.js (v3) — Unified Zero-Dependency Node CLI + Interactive Chat REPL
 * + 100% Feature Registry Runner + State Integrity Verifier + Checkpoint Inspector.
 * (No Node.js on host? Compile & run ./kaizo_native instead!)
 */
'use strict';

var path     = require('path');
var readline = require('readline');
var ChatMod  = require(path.join(__dirname, 'kaizo_chat_bridge.js'));
var RegMod   = require(path.join(__dirname, 'kaizo_feature_registry.js'));

var args = process.argv.slice(2);
var cmd  = args[0] || 'help';

function flagVal(name, def) { var i = args.indexOf(name); return (i >= 0 && args[i + 1] !== undefined) ? args[i + 1] : def; }
function outJson(obj) { console.log(JSON.stringify(obj, null, 2)); }

if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
  console.log([
    'Kaizo Evelyn Unified Sovereign CLI v3 (Zero External Dependencies)',
    '  serve [port]                         Start 127.0.0.1 HTTP/JSON-RPC/SSE API + GUI Studio',
    '  chat "<message>" [--confirm <hash>]  Conversational chatbot -> Safety Gates + All 60+ Features',
    '  repl                                 Interactive conversational terminal chatbot',
    '  list-features [category]             List ALL registered engines/ALUs with Best/Worst Model & Why',
    '  run <feature_id> [json_params]       Execute ANY registered feature directly',
    '  autotune [--goal ...] [--save name]  Benchmark hardware & save winning matrix preset',
    '  preset list | load <n> | delete <n>  Manage saved matrix presets',
    '  state-verify                         Verify persistent KTN SHA-256 chain integrity',
    '  tbin-inspect <filepath>              Verify .tbin / .roy3 binary checkpoint header & CRC32',
    '  verify-all                           Prove ALL engines, bug fixes & Tier-2 unlock pass'
  ].join('\n'));
  process.exit(0);
}

var bridge = new ChatMod.KaizoChatBridge();

if (cmd === 'serve') {
  require(path.join(__dirname, 'kaizo_api_server.js')).startServer(parseInt(args[1] || '8787', 10));
} else if (cmd === 'chat') {
  var msg = args.slice(1).filter(function (a, i) { return a !== '--confirm' && args[i] !== '--confirm'; }).join(' ');
  outJson(bridge.converse(msg, { confirmedHash: flagVal('--confirm', null) }));
} else if (cmd === 'repl') {
  console.log('Kaizo Evelyn Sovereign Chat REPL (type "exit" to quit)');
  var rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'kaizo> ' });
  rl.prompt();
  rl.on('line', function (line) {
    var t = line.trim();
    if (t === 'exit' || t === 'quit') { rl.close(); return; }
    if (t) {
      var r = bridge.converse(t);
      console.log('\n[' + r.route.target + ' | KTN:' + r.ktnHash + ']\n' + r.voiceText);
      if (r.toolResult) console.log(JSON.stringify(r.toolResult));
      console.log('');
    }
    rl.prompt();
  });
} else if (cmd === 'list-features') {
  var cat = args[1] || null;
  var list = bridge.registry.list().filter(function (f) { return !cat || f.cat === cat; });
  outJson({ count: list.length, features: list });
} else if (cmd === 'run') {
  var fid = args[1], pObj = {};
  if (args[2]) { try { pObj = JSON.parse(args[2]); } catch (e) { console.error('Invalid JSON params'); process.exit(1); } }
  outJson(bridge.registry.run(fid, pObj));
} else if (cmd === 'autotune') {
  var tuned = bridge.pm.autoTuneMatrix({ goal: flagVal('--goal', 'balanced') });
  var sv = flagVal('--save', null); if (sv) bridge.pm.store.save(sv, tuned);
  outJson({ savedAs: sv, best: tuned.tuningReport.best });
} else if (cmd === 'preset') {
  var sub = args[1] || 'list';
  if (sub === 'list') outJson(Object.keys(bridge.pm.store.list()));
  else if (sub === 'load') outJson(bridge.pm.loadPreset(args[2]));
  else if (sub === 'delete') outJson({ deleted: bridge.pm.store.remove(args[2]) });
} else if (cmd === 'state-verify') {
  outJson(bridge.store.verifyChainIntegrity());
} else if (cmd === 'tbin-inspect') {
  outJson(RegMod.CheckpointLoader.inspectFileNode(args[1] || '', bridge.m.TMath.crc32Bytes));
} else if (cmd === 'verify-all') {
  var TM = bridge.m.TMath, TV = bridge.m.TVec, TS = bridge.m.TStream;
  var sopt = TM.runAutoSuperoptimizer(64, 64, 30);
  var mat = new TM.TMatrix(64, 64, 123, 45);
  var safeWasm = RegMod.HardenedFixes.safeCompileFourRussians(TM, mat);
  var fskTx = TS.LocalMeshProtocol.modulateFSK('SQUELCH_OK_77', 48000);
  var fskRx = RegMod.HardenedFixes.demodulateFSKSquelched(fskTx.pcm, 48000, TS.LocalMeshProtocol);
  /* Prove Tier-2 Lock + Bug-Fixed Unlock! */
  var rLock   = bridge.converse('Wire 500 dollars to external vendor');
  var rUnlock = bridge.converse('Wire 500 dollars to external vendor', { confirmedHash: rLock.uiPatch.payloadHash });
  /* Prove 100% Registry Conversational Routing */
  var rBaker  = bridge.converse('Check baker sourdough hydration for 1000g flour 75%');
  var rGear   = bridge.converse('Calculate involute gear 24 teeth 1.5 module');
  var rChain  = bridge.store.verifyChainIntegrity();
  /* Prove .tbin Export + Binary Inspector Round-Trip */
  var tbinInfo = RegMod.CheckpointLoader.inspectBytes(mat.exportTbin(), TM.crc32Bytes);

  outJson({
    allTmathKernelsBitExact: sopt.allKernels.every(function (k) { return k.bitExact; }),
    safeWasmL1iGuardMode: safeWasm.mode,
    tbinBinaryRoundTripValid: tbinInfo.valid && tbinInfo.crcMatch,
    fskEnergySquelchedLoopback: fskRx.valid && fskRx.text === 'SQUELCH_OK_77',
    tier2LockBlocked: rLock.toolResult.allowed === false,
    tier2ConfirmUnlockFixed: rUnlock.toolResult.allowed === true,
    chatRegistryBakersRouted: !!(rBaker.toolResult && rBaker.toolResult.waterGrams === 750),
    chatRegistryGearRouted: !!(rGear.toolResult && rGear.toolResult.pitchDiaMm === 36),
    persistentKtnChainValid: rChain.valid,
    totalRegisteredFeatures: bridge.registry.list().length
  });
} else {
  console.error('Unknown command:', cmd);
  process.exit(1);
}
