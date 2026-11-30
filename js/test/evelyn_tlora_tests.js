/* Zero-dependency gate for .tlora, the WebGPU fallback, the browser cache and the corpus sidecars.
   Run: node js/test/evelyn_tlora_tests.js
   No Python, no packages, no model server. */
"use strict";
var path = require("path");
var fs = require("fs");
var cp = require("child_process");
var J = path.join(__dirname, "..");
var T3 = require(path.join(J, "evelyn_roy3.js"));
var TR = require(path.join(J, "evelyn_train.js"));
var CART = require(path.join(J, "evelyn_cartridges.js"));
var GPU = require(path.join(J, "evelyn_webgpu.js"));
var WGT = require(path.join(J, "evelyn_webgpu_train.js"));
var STORE = require(path.join(J, "evelyn_browser_store.js"));
var DRV = require(path.join(J, "evelyn_gguf_driver.js"));

var pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

function maxAbs(a, b) {
  var i, m = 0, d;
  for (i = 0; i < a.length; i++) { d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

console.log("optional server adapters stay optional");
var args = DRV.loraServerArgs([{ path: "coder.gguf", scale: 0.5 }]);
ok(args.join(" ") === "--lora coder.gguf --lora-scaled 0.5", "lora flags for a server you start yourself", args.join(" "));
ok(DRV.loraRequest(null) === null, "no adapters means the request body is unchanged");

console.log("tlora side branch");
var trainer = new TR.EvelynTrainer({
  VOCAB: 32, CTX: 16, D: 8, L: 1, H: 2, HID: 16, seed: 7, useRoPE: true, NHEADS: 0
});
var baseFile = trainer.exportBinary();
trainer.enableLora({ rank: 2, alpha: 4, layers: "all", targets: ["wq", "f1"] });
var ad0 = trainer.lora.adapters[0];
var i;
for (i = 0; i < ad0.A.n; i++) ad0.A.w[i] = ((i % 5) - 2) * 0.1;
for (i = 0; i < ad0.B.n; i++) ad0.B.w[i] = ((i % 3) - 1) * 0.2;
var cart = trainer.exportTlora();
ok(cart[0] === 84 && cart[1] === 76 && cart[2] === 82 && cart[3] === 65, "magic TLRA");
var parsed = T3.parseTlora(cart);
ok(parsed.rank === 2 && parsed.adapters.length === 2, "two adapters parsed");
ok(Math.abs(parsed.adapters[0].A[0] - ad0.A.w[0]) < 0.02, "A survives int8", String(parsed.adapters[0].A[0]));

var model = new T3.Roy3Model();
model.loadFromArrayBuffer(baseFile);
var x = new Float32Array(8);
for (i = 0; i < 8; i++) x[i] = (i - 3) * 0.25;
var y0 = new Float32Array(8);
model._matvec(model.wq[0], x, y0);
var t0 = process.hrtime.bigint();
model.attachLora(cart);
var swapMs = Number(process.hrtime.bigint() - t0) / 1e6;
ok(swapMs < 1, "swap under 1 ms", swapMs.toFixed(3) + " ms");
var y1 = new Float32Array(8);
model._matvec(model.wq[0], x, y1);
var changed = maxAbs(y0, y1) > 1e-4;
ok(changed, "side branch changes the product");

/* Float identity: Wx + scale*B(Ax) equals (W + scale*BA)x on the trainer's own floats. */
var rows = 8, cols = 8, rank = 2, sc = trainer.lora.scale, r, c, k, s;
var ySide = new Float32Array(rows), yFold = new Float32Array(rows);
var ax = new Float32Array(rank);
for (k = 0; k < rank; k++) {
  s = 0; for (c = 0; c < cols; c++) s += ad0.A.w[k * cols + c] * x[c];
  ax[k] = s;
}
for (r = 0; r < rows; r++) {
  s = 0; for (c = 0; c < cols; c++) s += ad0.W.w[r * cols + c] * x[c];
  var extra = 0; for (k = 0; k < rank; k++) extra += ad0.B.w[r * rank + k] * ax[k];
  ySide[r] = s + sc * extra;
  s = 0;
  for (c = 0; c < cols; c++) {
    var delta = 0; for (k = 0; k < rank; k++) delta += ad0.B.w[r * rank + k] * ad0.A.w[k * cols + c];
    s += (ad0.W.w[r * cols + c] + sc * delta) * x[c];
  }
  yFold[r] = s;
}
ok(maxAbs(ySide, yFold) < 1e-5, "side branch matches the folded product", String(maxAbs(ySide, yFold)));

model.step(1, 0);
var keyBefore = model.ks && model.ks[0] ? model.ks[0][0] : 0;
model.attachLora(cart);
var wiped = model.kvPrefixLen === 0;
if (model.ks && model.ks[0]) {
  for (i = 0; i < model.ks[0].length; i++) if (model.ks[0][i] !== 0 || model.vs[0][i] !== 0) wiped = false;
}
ok(wiped, "mid-chat swap clears the KV cache", "prefix " + model.kvPrefixLen + " key0 was " + keyBefore);
var bad = false;
try { model.attachLora(T3.buildTlora({ rank: 2, alpha: 4, VOCAB: 99, CTX: 16, D: 8, L: 1, H: 2, HID: 16, adapters: [] })); bad = true; }
catch (e) { bad = /different ROY3/.test(e.message); }
ok(bad, "a cartridge for another shape is refused");

console.log("schedule, ema, muon");
ok(TR.lrSchedule(1, 0, 10) === 1, "first half keeps the learning rate");
ok(Math.abs(TR.lrSchedule(1, 9, 10) - 0.208) < 0.02, "cooldown is near the floor", String(TR.lrSchedule(1, 9, 10)));
trainer.enableEma(0.5);
ad0.A.g[0] = 1;
var before = ad0.A.w[0];
trainer.adamStep(0.01, 0, 1);
ok(trainer.ema[trainer.params.indexOf(ad0.A)][0] !== before, "EMA moves after a step");
trainer.optimizer = "muon";
ad0.A.g[0] = 0.5; ad0.B.g[0] = 0.5;
var wBefore = ad0.A.w[0];
trainer.adamStep(0.01, 0, 1);
ok(isFinite(ad0.A.w[0]) && ad0.A.w[0] !== wBefore, "muon step stays finite and moves A");

console.log("cartridge deck");
var deck = new CART.CartridgeDeck({ model: model });
deck.kvSnapshots["keep"] = new Uint8Array([1, 2, 3]);
deck.mountLora(cart);
ok(!deck.kvSnapshots["keep"] && deck.lora && deck.lora.rank === 2, "mount drops KV snapshots and keeps the adapter");

console.log("webgpu fallback and Q4_0");
ok(GPU.hasWebGPU() === false, "Node has no WebGPU, so the CPU path is the one that runs");
var yCpu = new Float32Array(8);
GPU.matvecInt8(model.wq[0], x, yCpu);
var yRef = new Float32Array(8);
model.detachLora();
model._matvec(model.wq[0], x, yRef);
ok(maxAbs(yCpu, yRef) === 0, "CPU matvec matches Roy3Model");
var gpu = new GPU.WebGpuRoy3(model);
gpu.init().then(function (g) {
  ok(g.gpu === false, "init falls back when there is no device");
  var ones = new Float32Array(32);
  for (i = 0; i < 32; i++) ones[i] = 1;
  var gg = GPU.buildTinyQ4Gguf("probe", ones);
  var back = GPU.readQ4Gguf(gg);
  ok(back.name === "probe" && maxAbs(back.values, ones) < 1e-3, "Q4_0 round trip", String(maxAbs(back.values, ones)));

  console.log("browser gpu trainer and cache");
  var wt = new WGT.WebGpuTrainer({ D: 4, HID: 4, rank: 4, lr: 0.2 });
  var loss0, loss1, step;
  var xx = new Float32Array([0.2, -0.4, 0.6, 0.1]);
  var yy = new Float32Array([0.2, -0.4, 0.6, 0.1]);
  loss0 = wt.step(xx, yy);
  for (step = 0; step < 40; step++) loss1 = wt.step(xx, yy);
  ok(loss1 < loss0, "adapter loss falls", loss0 + " -> " + loss1);
  var bytes = wt.exportTlora({ VOCAB: 32, CTX: 16, L: 1, H: 2 });
  var again = T3.parseTlora(bytes);
  ok(again.adapters[0].name === "f1" && again.adapters[0].A.length === 4 * 4, "browser trainer writes a readable .tlora");

  return STORE.cachePut("unit-echo", new Uint8Array([9, 8, 7]), { version: 1, contentLength: 3 }).then(function () {
    return STORE.cacheGet("unit-echo");
  }).then(function (row) {
    ok(row && row.bytes && row.bytes[0] === 9 && row.version === 1, "cache falls back to memory and round-trips");
    return STORE.cacheEvictStale("unit-echo", 2, null);
  }).then(function (evicted) {
    ok(evicted === true, "an older version is dropped");
    finish();
  });
}).catch(function (e) {
  ok(false, "async gate", e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log("corpus sidecar");
  var r = cp.spawnSync(process.execPath, [
    path.join(J, "..", "tools", "build_coding_corpus.mjs"),
    "--sidecar", "--stage2", "12", "--meta", "6"
  ], { encoding: "utf8" });
  ok(r.status === 0, "sidecar generator exits 0", r.stderr ? r.stderr.slice(0, 400) : "");
  var file = path.join(J, "..", "data", "coding_corpus", "stage2_pairs.jsonl");
  var text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  ok(/synth_web_0/.test(text) && /synth_meta_say_0/.test(text), "stage 2 and meta-language pairs are written");
  ok(!/web_landing|web_dashboard|three_lighthouse|three_orrery/.test(text), "held-out task ids stay out");
  var metaRow = null;
  text.split("\n").forEach(function (line) {
    if (!line) return;
    var row = JSON.parse(line);
    if (row.kind === "metalang" && row.verb === "add") metaRow = row;
  });
  ok(metaRow && metaRow.target === "add 2 5" && metaRow.expect === "7", "meta pair is a doc, a task and a checked line");

  console.log(pass + " passed, " + fail + " failed");
  if (fail) process.exit(1);
}
