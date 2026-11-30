var assert = require("assert");
var EC = require("../evelyn_elastic_ctx.js");

var passed = 0;
function ok(n) { passed++; console.log("ok " + n); }

var b = EC.kvBytesPerToken({ L: 6, H: 8, D: 256, bytesPerElem: 1 });
assert.ok(b > 0);
ok("kv bytes");

var auto = EC.planContextWindow({ mode: "auto", spec: { L: 2, H: 2, D: 32 }, freeBytes: 64 * 1024 * 1024 });
assert.ok(auto.ctx >= 512 && auto.ctx <= EC.HARD_MAX_CTX);
assert.strictEqual(auto.mode, "auto");
ok("auto plan");

var manual = EC.planContextWindow({ mode: "manual", maxCtx: 1000000, spec: { L: 12, H: 8, D: 256 }, freeBytes: 32 * 1024 * 1024 });
assert.strictEqual(manual.ctx, 1000000);
assert.strictEqual(manual.spill, true);
ok("manual spill");

var yarn = EC.yarnRopeFactors(8192, 1024, 32, 100000);
assert.ok(yarn.mscale > 1);
assert.ok(yarn.base > 100000);
ok("yarn");

var kv = new EC.PagedSparseKV({ dim: 4, hotBudgetPages: 2, pageSize: 64 });
var i, v = new Float32Array([1, 0, 0, 0]);
for (i = 0; i < 200; i++) kv.writeToken(i, 0, v);
assert.ok(kv.pages[0].hot, "sink page stays hot");
assert.ok(kv.spilled >= 1);
var top = kv.topK(v, 2, 1);
assert.strictEqual(top[0].page, 0);
ok("paged kv");

var ctl = new EC.ElasticContextController({ spec: { L: 2, H: 2, D: 32 }, freeBytes: 128 * 1024 * 1024 });
var p = ctl.set("300k");
assert.strictEqual(p.mode, "manual");
assert.strictEqual(p.ctx, 300000);
ctl.set("auto");
assert.strictEqual(ctl.plan.mode, "auto");
ok("controller");

/* Anti-freeze RAM & VRAM safety reserve checks */
var MB = 1024 * 1024;
var ramRes32G = EC.computeRamReserveBytes(16384 * MB, 32768 * MB);
assert.ok(ramRes32G >= 512 * MB && ramRes32G <= 2048 * MB, "workstation RAM reserve clamped in [512 MiB, 2048 MiB]");
var vramRes24G = EC.computeVramReserveBytes(301 * MB, 24576 * MB);
assert.ok(vramRes24G >= 512 * MB && vramRes24G <= 1536 * MB, "GPU VRAM reserve clamped in [512 MiB, 1536 MiB]");
var occupiedPlan = EC.planContextWindow({
  mode: "auto",
  preferVram: true,
  spec: { L: 12, H: 8, kvHeads: 2, D: 512, bytesPerElem: 4 },
  vramFreeBytes: 301 * MB,
  vramTotalBytes: 24576 * MB
});
assert.strictEqual(occupiedPlan.vramUsableBytes, 0, "occupied GPU (< reserve free) yields 0 usable VRAM to prevent WDDM freeze");
assert.strictEqual(occupiedPlan.usableBytes, 0, "preferVram surfaces 0 usable bytes on occupied GPU");

var freeGpuPlan = EC.planContextWindow({
  mode: "auto",
  preferVram: true,
  spec: { L: 12, H: 8, kvHeads: 2, D: 512, bytesPerElem: 4 },
  vramFreeBytes: 13389 * MB,
  vramTotalBytes: 16380 * MB
});
assert.ok(freeGpuPlan.vramUsableBytes > 10000 * MB && freeGpuPlan.ctx > 32768, "free 16 GB GPU yields >10 GiB usable and large max CTX");
ok("anti-freeze ram/vram reserves");

/* Verify Roy3Model automatically configures hardware-max CTX with instant demand-grown KV */
var Roy3 = require("../evelyn_roy3.js");
var hdr = new Uint8Array(Roy3.buildRoy3Header({ VOCAB: 64, CTX: 128, D: 32, L: 2, H: 4, HID: 64, useRoPE: true }));
var totalSz = Roy3.roy3FileBytes(Roy3.parseRoy3Header(hdr));
var full = new Uint8Array(totalSz);
full.set(hdr, 0);
var dv = new DataView(full.buffer), off = hdr.length;
function fillTab(rows, cols) {
  for (var r = 0; r < rows; r++) { dv.setFloat32(off, 0.01, true); off += 4 + cols; }
}
function fillG(n) { for (var g = 0; g < n; g++) { dv.setFloat32(off, 1.0, true); off += 4; } }
fillTab(64, 32);
for (var l = 0; l < 2; l++) { fillG(32); fillTab(32, 32); fillTab(32, 32); fillTab(32, 32); fillTab(32, 32); fillG(32); fillTab(64, 32); fillTab(32, 64); }
fillG(32);

var m = new Roy3.Roy3Model();
var tLoad = Date.now();
var meta = m.loadFromArrayBuffer(full.buffer);
var loadElapsed = Date.now() - tLoad;
assert.strictEqual(m.nominalCtx, 128);
assert.strictEqual(meta.CTX, 128);
assert.ok(m.CTX > 128 && m.CTX <= EC.HARD_MAX_CTX, "RoPE model auto-expands CTX to hardware maximum");
assert.ok(m._kvCap === 256 && loadElapsed < 200, "demand-grown physical KV keeps startup instant without multi-GB eager alloc");
for (var pos = 0; pos < 300; pos++) {
  m.step((pos % 60) + 2, pos, pos === 299);
}
assert.ok(m._kvCap >= 300, "demand-grown KV seamlessly expands past nominalCtx=128 without error");
ok("roy3 demand-grown max hardware ctx");

/* Verify RoPE-native default in resizeContext(1048576), live bytes/token calibration, and visual-explainer governor routing */
var mNative = new Roy3.Roy3Model();
mNative.loadFromArrayBuffer(full.buffer);
mNative.resizeContext(1048576);
assert.strictEqual(mNative._ropeBase, 10000, "RoPE-native resizeContext(1048576) preserves exact trained theta=10000 inside nominalCtx");
assert.strictEqual(mNative._yarnMscale || 1, 1, "RoPE-native resizeContext(1048576) keeps mscale=1 inside nominalCtx");

var TG = require("../evelyn_token_governor.js");
var SW = require("../evelyn_subword.js");
var fs = require("fs");
var path = require("path");
var v1024Path = path.join(__dirname, "..", "..", "data", "quartet_60mb", "quartet_60mb_vocab1024.json");
if (fs.existsSync(v1024Path)) {
  var tok1024 = SW.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(v1024Path, "utf8")));
  var bptThree = TG.estimateCharsPerToken(tok1024, "three");
  assert.ok(bptThree > 1.0 && bptThree < 2.2, "vocab1024 empirical code density measured accurately (" + bptThree + " B/tok)");
  var animPlan = TG.planTurn({
    prompt: "Visually explain Biosand Water Filtration in an animated 3D diagram with update(t)",
    tokenizer: tok1024
  }, { nominalCtx: 2048, maxCtx: 1048576 });
  assert.strictEqual(animPlan.demandKind, "three");
  assert.strictEqual(animPlan.ropeNative, true);
  assert.strictEqual(animPlan.sinkTokens, 64);
  assert.strictEqual(animPlan.syntaxGateEos, true);
  assert.ok(animPlan.compositionalZones >= 1 && animPlan.activeZoneGenBudget <= 2048);
}
assert.strictEqual(TG.shouldSuppressEos("function update(t) { const x = 1;"), true);
assert.strictEqual(TG.shouldSuppressEos("function update(t) { const x = 1; }"), false);
ok("rope-native defaults + live bytes/token governor + syntax-gated EOS");

console.log(passed + " passed");
