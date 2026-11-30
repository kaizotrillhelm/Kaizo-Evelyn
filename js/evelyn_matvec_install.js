/* js/evelyn_matvec_install.js
 * Wraps Roy3Model._matvec after EvelynTurbo.install returns.
 * The bit-plane path stays off until it matches the int8 loop on a tiny
 * {-1,0,+1} table. This file exists so evelyn_turbo.js is not patched.
 * Plain ES5.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var MMU = isNode ? require("./evelyn_neural_mmu.js") : root.EvelynNeuralMMU;
  var Roy3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;

  function int8Matvec(table, x, y) {
    var proto = Roy3 && Roy3.Roy3Model && Roy3.Roy3Model.prototype;
    if (proto && proto._matvec) proto._matvec.call({ _loraAdd: function () {} }, table, x, y);
    else {
      var rows = table.rows, cols = table.cols, w = table.w, sc = table.scale, r, c, s, base;
      for (r = 0; r < rows; r++) {
        s = 0;
        base = r * cols;
        for (c = 0; c < cols; c++) s += w[base + c] * x[c];
        y[r] = s * sc[r];
      }
    }
  }

  function makeTernaryTable(rows, cols, seed) {
    var w = new Int8Array(rows * cols);
    var sc = new Float32Array(rows);
    var i, r;
    var s = seed || 1;
    for (i = 0; i < w.length; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      var pick = s % 3;
      w[i] = pick === 0 ? -1 : (pick === 1 ? 0 : 1);
    }
    for (r = 0; r < rows; r++) sc[r] = 1;
    return { rows: rows, cols: cols, w: w, scale: sc };
  }

  /* 8 x 32 {-1,0,+1} table. Returns match and the max absolute delta. */
  function parityBitPlane8x32() {
    var table = makeTernaryTable(8, 32, 7);
    var x = new Float32Array(32);
    var i, s = 3;
    for (i = 0; i < 32; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      var pick = s % 3;
      x[i] = pick === 0 ? -1 : (pick === 1 ? 0 : 1);
    }
    var yInt = new Float32Array(8);
    var yBit = new Float32Array(8);
    int8Matvec(table, x, yInt);
    var bp = MMU.packBitPlaneTernary(table);
    MMU.matvecBitPlane(bp, x, yBit);
    var maxAbs = 0;
    for (i = 0; i < 8; i++) {
      var d = yBit[i] - yInt[i];
      if (d < 0) d = -d;
      if (d > maxAbs) maxAbs = d;
    }
    return { match: maxAbs < 1e-5, maxAbs: maxAbs, rows: 8, cols: 32 };
  }

  /* Does not replace _matvec unless the 8x32 parity matches. Never force-enables. */
  function installAfterTurbo(model) {
    var report = parityBitPlane8x32();
    report.enabled = false;
    report.replaced = false;
    if (!report.match) {
      report.reason = "bit-plane delta " + report.maxAbs + "; wrapper left off";
      return report;
    }
    if (!model || typeof model._matvec !== "function") {
      report.reason = "parity matched; no model _matvec to wrap";
      return report;
    }
    var prev = model._matvec.bind(model);
    model._matvec = function (t, x, y) {
      if (t && t._useBitPlane && t._bitplane) {
        MMU.matvecBitPlane(t._bitplane, x, y);
        return;
      }
      prev(t, x, y);
    };
    report.enabled = true;
    report.replaced = true;
    report.reason = "parity matched; bit-plane is used only when a table sets _useBitPlane";
    return report;
  }

  var API = {
    parityBitPlane8x32: parityBitPlane8x32,
    installAfterTurbo: installAfterTurbo,
    makeTernaryTable: makeTernaryTable
  };

  if (isNode) module.exports = API;
  if (root) root.EvelynMatvecInstall = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
