/* evelyn_audit_fixes_tests.js - Gate 1 regression suite for Bugs 8-11 + harness fixes.
   Run: node js/test/evelyn_audit_fixes_tests.js */
"use strict";

var path = require("path");
var T3 = require("../evelyn_roy3.js");
var Turbo = require("../evelyn_turbo.js");
var Train = require("../evelyn_train.js");
var Mem = require("../evelyn_memt_loop.js");
var Client = require("../evelyn_roy3_client.js");
var Driver = require("../evelyn_gguf_driver.js");
var Reg = require("../evelyn_registry.js");
var CL = require("../evelyn_inkling_codeloop.js");
var Cont = require("../evelyn_continual_train.js");

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log("  PASS: " + name + (detail ? " (" + detail + ")" : "")); }
  else { failed++; console.log("  FAIL: " + name + (detail ? " -> " + detail : "")); }
}

function trainTiny(loops) {
  var tr = new Train.EvelynTrainer({
    format: "roy3", D: 32, L: 2, H: 4, HID: 64, CTX: 96,
    NHEADS: 0, trainLoops: loops, seed: 11 + loops, maxTargetTokens: 24
  });
  tr.train([{ prompt: "RT:add", target: "function add(a,b){return a+b;}" }], { epochs: 2, batchSize: 1, lr: 0.02 });
  return tr;
}

console.log("=== AUDIT FIXES: KV cache / trainLoops ===");
(function () {
  var tr = trainTiny(2);
  var bin = tr.exportBinary();
  var m = new T3.Roy3Model();
  m.loadFromArrayBuffer(bin.buffer);
  check("Roy3Model trainLoops parsed as 2", m.trainLoops === 2, "trainLoops=" + m.trainLoops);
  check("Roy3Model allocates L*trainLoops KV banks", m.kc.length === 4 && m.ks.length === 4, "kc=" + m.kc.length);

  m.reset();
  m.step(65, 0);
  var k0p0 = m.ks[0][0], k2p0 = m.ks[2][0];
  /* Pass 1 (vl=2) must have written a distinct bank; values may coincide numerically but banks exist. */
  check("pass0 and pass1 KV banks are separate arrays", m.kc[0] !== m.kc[2] && m.kc[0] && m.kc[2], "ok");

  var exp = m.exportKVCache(1);
  var m2 = new T3.Roy3Model();
  m2.loadFromArrayBuffer(bin.buffer);
  var len = m2.importKVCache(exp);
  check("KV31 export/import round-trips totalKV=4", len === 1 && m2.ks[2][0] === k2p0 && m2.ks[0][0] === k0p0,
    "len=" + len);

  var mt = new T3.Roy3Model();
  mt.loadFromArrayBuffer(bin.buffer);
  Turbo.install(mt, { wasmSimd: true });
  check("EvelynTurbo allocates L*trainLoops KV banks", mt.kc.length === 4, "kc=" + mt.kc.length);
  var rB = m.thinkWithMargin("RT:add", 8);
  var rT = mt.thinkWithMargin("RT:add", 8);
  check("Turbo trainLoops=2 text parity vs Roy3Model", rB.text === rT.text, "base=" + JSON.stringify(rB.text) + " turbo=" + JSON.stringify(rT.text));
})();

console.log("\n=== AUDIT FIXES: WASM SIMD dispatch ===");
(function () {
  var tr = trainTiny(1);
  var bin = tr.exportBinary();
  var m = new T3.Roy3Model();
  m.loadFromArrayBuffer(bin.buffer);
  var info = Turbo.install(m, { wasmSimd: true, bitSparse: false });
  var hasWasmPin = !!(m.wq[0] && m.wq[0]._wasm);
  check("WASM pin sets t._wasm (not _wasmOff)", hasWasmPin || info.mode !== "wasm-simd128",
    "mode=" + info.mode + " pinned=" + hasWasmPin);
  if (info.mode === "wasm-simd128" && hasWasmPin) {
    var x = new Float32Array(m.D), yW = new Float32Array(m.D), yB = new Float32Array(m.D), i;
    for (i = 0; i < m.D; i++) x[i] = ((i * 17) % 50) / 50;
    m._matvec(m.wq[0], x, yW);
    Turbo.matvecBlocked4(m.wq[0], x, yB);
    var maxDiff = 0;
    for (i = 0; i < m.D; i++) {
      var d = Math.abs(yW[i] - yB[i]);
      if (d > maxDiff) maxDiff = d;
    }
    check("WASM matvec matches blocked4 within 1e-3", maxDiff < 1e-3, "maxDiff=" + maxDiff);
  } else {
    check("WASM unavailable on this host (skipped numeric parity)", true, "mode=" + info.mode);
  }
})();

console.log("\n=== AUDIT FIXES: MemT logit injection ===");
(function () {
  var tr = trainTiny(2);
  var bin = tr.exportBinary();
  var m = new T3.Roy3Model();
  m.loadFromArrayBuffer(bin.buffer);
  Mem.installAdaptiveLoopAndMemT(m, { maxLoops: 1, memDim: 32, memChannels: 2, memBanks: 4 });
  m.reset();
  m.setMemoryRead(false);
  m.step(70, 0);
  var scoreOff = new Float32Array(m.score);
  m.reset();
  m.beginMemCapture();
  m.step(70, 0);
  m.commitTurn();
  m.setMemoryRead(true);
  m.reset();
  m.step(70, 0);
  var scoreOn = m.score;
  var changed = 0, i;
  for (i = 0; i < m.VOCAB; i++) if (Math.abs(scoreOn[i] - scoreOff[i]) > 1e-6) changed++;
  check("MemT shifts logits when trainLoops=2", changed > 0, "changed=" + changed);
})();

console.log("\n=== AUDIT FIXES: Continual warm-start preserves trainLoops ===");
(function () {
  var tr = trainTiny(2);
  var bin = tr.exportBinary();
  var warm = Cont.loadTrainerFromBinary(new Uint8Array(bin.buffer), { seed: 3 });
  check("loadTrainerFromBinary keeps trainLoops=2", warm.trainLoops === 2, "trainLoops=" + warm.trainLoops);
})();

console.log("\n=== AUDIT FIXES: charBudget / loopDetected / Qwen / surgical ===");
(function () {
  var bud = Client.tokenBudget({ CTX: 384 }, 2048);
  check("tokenBudget never underflows when maxTokens > CTX", bud.promptTokens >= 32 && bud.genTokens >= 16 && bud.charBudget >= 64,
    "prompt=" + bud.promptTokens + " gen=" + bud.genTokens + " chars=" + bud.charBudget);

  var cards = "";
  for (var c = 0; c < 6; c++) cards += '<div class="card"><h2>Card ' + c + '</h2><p>Body text for card.</p></div>\n';
  check("loopDetected passes legitimate 6-card HTML", !Driver.loopDetected(cards), "ok");

  var cycle = "";
  for (var r = 0; r < 5; r++) cycle += "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
  check("loopDetected catches contiguous cyclic degeneration", Driver.loopDetected(cycle), "ok");

  var qwen = Reg.getBackend("qwen");
  /* 0.8B Qwen spirals in <think> on coding tasks: keep thinking OFF (effort < 0.2)
     for coding schedules, with maxReasoningChars as a hard cap if thinking is forced. */
  check("Qwen coding schedule keeps thinking off",
    qwen.effortScheduleWithNotes[0] < 0.2 && qwen.effortScheduleWithNotes[1] === 0 &&
      qwen.maxReasoningChars >= 2000,
    JSON.stringify(qwen.effortScheduleWithNotes) + " maxR=" + qwen.maxReasoningChars);
  var body = qwen.formatEffort(0.35, {});
  check("Qwen formatEffort(0.35) enables thinking",
    body.chat_template_kwargs && body.chat_template_kwargs.enable_thinking === true, "ok");
  var bodyOff = qwen.formatEffort(0.15, {});
  check("Qwen formatEffort(0.15) disables thinking",
    bodyOff.chat_template_kwargs && bodyOff.chat_template_kwargs.enable_thinking === false, "ok");

  var patches = CL.parseSurgicalPatches("<<<SEARCH\nfoo\n===\nbar\n>>>REPLACE");
  var ap = CL.applySurgicalPatches("hello foo world", patches);
  check("surgical SEARCH/REPLACE applies", ap.ok && ap.code === "hello bar world", ap.code);
  var miss = CL.applySurgicalPatches("no match", patches);
  check("surgical misses fall back cleanly", !miss.ok && miss.errors.length > 0, miss.errors.join(";"));
})();

console.log("\n=== RESULT: " + passed + " passed, " + failed + " failed ===");
process.exit(failed ? 1 : 0);
