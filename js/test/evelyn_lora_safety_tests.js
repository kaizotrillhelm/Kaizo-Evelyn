// js/test/evelyn_lora_safety_tests.js
"use strict";
var assert = require("assert");
var T3 = require("../evelyn_roy3.js");
var Tr = require("../evelyn_train.js");
var Turbo = require("../evelyn_turbo.js");

// 1. Atomic CRC failure must NOT detach a previously valid LoRA or leave a bad LoRA attached
var tr = new Tr.EvelynTrainer({ format: "roy3", VOCAB: 64, CTX: 32, D: 16, L: 2, H: 2, HID: 32, seed: 1 });
var baseBin = tr.exportBinary();
var m = new T3.Roy3Model();
m.load(baseBin);

var goodBuf = T3.buildTlora({
  rank: 2, alpha: 4, VOCAB: 64, CTX: 32, D: 16, L: 2, H: 2, HID: 32,
  baseCrc: m._baseCrc,
  adapters: [{ layer: 0, name: "wq", A: new Float32Array(32).fill(0.1), B: new Float32Array(32).fill(0.1) }]
});
var badCrcBuf = T3.buildTlora({
  rank: 2, alpha: 4, VOCAB: 64, CTX: 32, D: 16, L: 2, H: 2, HID: 32,
  baseCrc: (m._baseCrc ^ 0x12345678) >>> 0,
  adapters: [{ layer: 0, name: "wq", A: new Float32Array(32).fill(0.2), B: new Float32Array(32).fill(0.2) }]
});

m.attachLora(goodBuf);
var beforeLora = m.wq[0].lora;
var beforeParsed = m.lora;
var threw = false;
try { m.attachLora(badCrcBuf); } catch (e) { threw = /CRC/i.test(e.message); }
assert(threw, "Expected CRC mismatch error");
assert.strictEqual(m.wq[0].lora, beforeLora, "Failed attachLora must preserve previous valid LoRA atomically");
assert.strictEqual(m.lora, beforeParsed, "Failed attachLora must preserve model.lora reference");

// 2. Two Turbo models with different LoRAs must not share matvecBitSparse._host
var m2 = new T3.Roy3Model();
m2.load(baseBin);
var goodBuf2 = T3.buildTlora({
  rank: 2, alpha: 4, VOCAB: 64, CTX: 32, D: 16, L: 2, H: 2, HID: 32,
  baseCrc: m2._baseCrc,
  adapters: [{ layer: 0, name: "f2", A: new Float32Array(64).fill(0.15), B: new Float32Array(32).fill(0.15) }]
});
m2.attachLora(goodBuf2);

Turbo.install(m, { wasmSimd: false, bitSparse: true });
Turbo.install(m2, { wasmSimd: false, bitSparse: true });
assert.strictEqual(Turbo.matvecBitSparse._host, undefined, "matvecBitSparse must not use a mutable global _host");

m.step(2, 0, true);
m2.step(2, 0, true);
assert(m.score.every(isFinite) && m2.score.every(isFinite), "Two Turbo instances run cleanly with distinct LoRAs");

console.log("ALL evelyn_lora_safety_tests PASSED");
