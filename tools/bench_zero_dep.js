/* Wall-clock of the zero-dependency path. No Python, no GPU queue.
   Writes results/zero_dep_bench.json. A graphics-card number is recorded only
   when this process actually has WebGPU or a CUDA timer, which Node does not.
   Run: node tools/bench_zero_dep.js
*/
"use strict";
var fs = require("fs");
var path = require("path");
var J = path.join(__dirname, "..", "js");
var T3 = require(path.join(J, "evelyn_roy3.js"));
var TR = require(path.join(J, "evelyn_train.js"));
var GPU = require(path.join(J, "evelyn_webgpu.js"));

function ms(fn) {
  var t0 = process.hrtime.bigint();
  var out = fn();
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, out: out };
}

var trainer = new TR.EvelynTrainer({ VOCAB: 64, CTX: 32, D: 32, L: 2, H: 4, HID: 64, seed: 3, NHEADS: 0 });
var made = ms(function () { return trainer.exportBinary(); });
var model = new T3.Roy3Model();
model.loadFromArrayBuffer(made.out);
var x = new Float32Array(32);
var i;
for (i = 0; i < 32; i++) x[i] = (i - 16) / 16;
var y = new Float32Array(32);
var dots = ms(function () {
  var n;
  for (n = 0; n < 200; n++) model._matvec(model.wq[0], x, y);
  return 200;
});
trainer.enableLora({ rank: 4, alpha: 8, layers: "all", targets: ["wq"] });
var ad = trainer.lora.adapters[0];
for (i = 0; i < ad.B.n; i++) ad.B.w[i] = 0.01;
var exported = ms(function () { return trainer.exportTlora(); });
var swap = ms(function () { model.attachLora(exported.out); });

var report = {
  when: new Date().toISOString(),
  path: "zero-dependency ES5 CPU",
  webgpu: GPU.hasWebGPU(),
  exportRoy3Ms: Math.round(made.ms * 1000) / 1000,
  matvec200Ms: Math.round(dots.ms * 1000) / 1000,
  matvecPerCallUs: Math.round((dots.ms / 200) * 1000 * 1000) / 1000,
  exportTloraMs: Math.round(exported.ms * 1000) / 1000,
  attachLoraMs: Math.round(swap.ms * 1000) / 1000,
  tloraBytes: exported.out.length,
  roy3Bytes: made.out.length,
  pytorchBf16: "not measured in this run (optional; needs torch and a GPU lease)",
  sealed4Task: "not re-run here; the last sealed coding bench is results/bench_4task_coding_20261124_codingfix (evelyn 0/32 before this corpus sidecar)"
};

var outDir = path.join(__dirname, "..", "results");
try { fs.mkdirSync(outDir); } catch (e) {}
var outPath = path.join(outDir, "zero_dep_bench.json");
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log("wrote " + outPath);
