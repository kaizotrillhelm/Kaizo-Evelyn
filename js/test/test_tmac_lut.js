/* T-MAC LUT: one nibble code, and install gathers the 256-entry table.
   Run: node js/test/test_tmac_lut.js */
"use strict";
var assert = require("assert");
var path = require("path");
var TB = require(path.join(__dirname, "..", "evelyn_turbo.js"));
var T3 = require(path.join(__dirname, "..", "evelyn_roy3.js"));

function nib(packed, i) {
  return (packed[i >> 2] >> ((i & 3) * 2)) & 3;
}

function es5Lut(tt, x, y) {
  var rows = tt.rows, cols = tt.cols, pc = tt.packedCols, pk = tt.packed, sc = tt.scale;
  var lo = new Float32Array(16), hi = new Float32Array(16), lut = new Float32Array(256);
  var r, g, n, b, acc, q;
  for (r = 0; r < rows; r++) y[r] = 0;
  for (g = 0; g < pc; g++) {
    b = g * 4;
    for (n = 0; n < 16; n++) {
      acc = 0;
      if (b < cols) { q = n & 3; if (q === 1) acc += x[b]; else if (q === 2) acc -= x[b]; }
      if (b + 1 < cols) { q = (n >> 2) & 3; if (q === 1) acc += x[b + 1]; else if (q === 2) acc -= x[b + 1]; }
      lo[n] = acc;
    }
    for (n = 0; n < 16; n++) {
      acc = 0;
      if (b + 2 < cols) { q = n & 3; if (q === 1) acc += x[b + 2]; else if (q === 2) acc -= x[b + 2]; }
      if (b + 3 < cols) { q = (n >> 2) & 3; if (q === 1) acc += x[b + 3]; else if (q === 2) acc -= x[b + 3]; }
      hi[n] = acc;
    }
    for (n = 0; n < 256; n++) lut[n] = lo[n & 15] + hi[n >> 4];
    for (r = 0; r < rows; r++) y[r] += lut[pk[r * pc + g]];
  }
  for (r = 0; r < rows; r++) y[r] *= sc[r];
}

var neg = { rows: 1, cols: 4, w: new Int8Array([1, -2, 0, -3]), scale: new Float32Array([1]) };
var fromTmac = TB.packTmacTable(neg);
var fromTern = TB.packTernaryTable(neg);
assert.strictEqual(nib(fromTmac.packed, 1), 2, "packTmacTable stores -1 as 2");
assert.strictEqual(nib(fromTmac.packed, 3), 2, "packTmacTable stores the other -1 as 2");
assert.strictEqual(nib(fromTern.packed, 1), 2, "packTernaryTable stores -1 as 2");
assert.strictEqual(nib(fromTern.packed, 3), 2, "packTernaryTable stores the other -1 as 2");
assert.strictEqual(fromTern.packedCols, fromTern.rowBytes, "packedCols matches the row stride");

var onlyNeg = { rows: 1, cols: 1, w: new Int8Array([-5]), scale: new Float32Array([1]) };
var x1 = new Float32Array([4]);
var yTern = new Float32Array(1), yLut = new Float32Array(1);
TB.matvecTernary(TB.packTmacTable(onlyNeg), x1, yTern);
TB.matvecTmacLut(TB.packTernaryTable(onlyNeg), x1, yLut);
assert.ok(yTern[0] < 0, "a packTmacTable buffer keeps the negative in matvecTernary, got " + yTern[0]);
assert.ok(yLut[0] < 0, "a packTernaryTable buffer keeps the negative in the LUT, got " + yLut[0]);

var spec = { VOCAB: 32, CTX: 16, D: 8, L: 1, H: 2, HID: 16, useRoPE: false, hasAssistantHeads: false };
var hdr = new Uint8Array(T3.buildRoy3Header(spec));
var file = new Uint8Array(T3.roy3FileBytes(spec));
file.set(hdr, 0);
var dv = new DataView(file.buffer), pos = hdr.length;
function fill(rows, cols, seed) {
  var r, c;
  for (r = 0; r < rows; r++) {
    dv.setFloat32(pos, 0.02, true); pos += 4;
    for (c = 0; c < cols; c++) file[pos++] = (((r * 3 + c * 5 + seed) % 7) - 3) & 255;
  }
}
function gains(n) {
  var i;
  for (i = 0; i < n; i++) { dv.setFloat32(pos, 1, true); pos += 4; }
}
fill(32, 8, 1);
fill(16, 8, 2);
gains(8);
fill(8, 8, 3); fill(8, 8, 4); fill(8, 8, 5); fill(8, 8, 6);
gains(8);
fill(16, 8, 7); fill(8, 16, 8);
gains(8);
assert.strictEqual(pos, file.length, "tiny ROY3 fill used every byte");

var model = new T3.Roy3Model();
model.loadFromArrayBuffer(file.buffer);
var info = TB.install(model, { ternary: true, wasmSimd: false });
assert.ok(model.wq[0]._tmac && model.wq[0]._tmac.packed, "install sets _tmac");
assert.strictEqual(model.wq[0]._tt, model.wq[0]._tmac, "the scalar table and the LUT share one buffer");
assert.ok(info.tmac === "swizzle" || info.tmac === "es5", "tmac engine is swizzle or es5, got " + info.tmac);

var x = new Float32Array(model.D), yLive = new Float32Array(model.D), yEs = new Float32Array(model.D), c;
for (c = 0; c < model.D; c++) x[c] = ((c * 5) % 9) / 4 - 1;
model._matvec(model.wq[0], x, yLive);
es5Lut(model.wq[0]._tmac, x, yEs);
for (c = 0; c < model.D; c++) {
  assert.strictEqual(yLive[c], yEs[c], "installed matvec matches the ES5 LUT at " + c);
}
var sawNeg = false;
for (c = 0; c < model.wq[0]._tmac.packed.length; c++) {
  var b = model.wq[0]._tmac.packed[c], k;
  for (k = 0; k < 4; k++) if (((b >> (k * 2)) & 3) === 2) sawNeg = true;
}
assert.strictEqual(sawNeg, true, "the installed table contains a negative weight");

console.log("test_tmac_lut: ok (" + info.tmac + ")");
