/* js/evelyn_turbo_mirror.js
 * Destroys Landmines #3 & #4:
 *   1. Sign-Symmetry Mirror-Folded 3-Trit LUT (14 entries: fits in ONE 16-byte WASM i8x16.swizzle register!)
 *      Zero heap allocations per step, branchless sign-bit flip, dead-byte zero-skipping.
 *   2. Atomic resizeContext & setInferenceLoops scratch-buffer synchronization on Roy3Model + EvelynTurbo.
 * Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Turbo = isNode ? require("./evelyn_turbo.js") : root.EvelynTurbo;

  /* ======================================================================
     1. MIRROR-FOLDED 3-TRIT PACKER (14 ENTRIES + SIGN BIT 0x80)
     ====================================================================== */
  function packMirrorTernaryTable(t) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var groups = Math.ceil(cols / 3);
    var groupStride = (groups + 15) & ~15; /* 16-byte aligned for WASM SIMD128 i8x16 */
    var packed = new Uint8Array(rows * groupStride);
    var rowScales = new Float32Array(rows);
    var r, c, g, k;

    for (r = 0; r < rows; r++) {
      var base = r * cols, sumAbs = 0, activeSum = 0, activeCnt = 0;
      for (c = 0; c < cols; c++) sumAbs += Math.abs(w[base + c]);
      var thresh = (sumAbs / Math.max(1, cols)) * 0.65;
      for (c = 0; c < cols; c++) {
        var av = Math.abs(w[base + c]);
        if (av >= thresh && av > 0) { activeSum += av; activeCnt++; }
      }
      rowScales[r] = activeCnt > 0 ? ((activeSum / activeCnt) * sc[r]) : 0.0;

      var pBase = r * groupStride;
      for (g = 0; g < groups; g++) {
        var t0 = 0, t1 = 0, t2 = 0;
        for (k = 0; k < 3; k++) {
          var col = g * 3 + k;
          if (col < cols) {
            var v = w[base + col];
            var tr = (Math.abs(v) >= thresh && v !== 0) ? (v > 0 ? 1 : -1) : 0;
            if (k === 0) t0 = tr; else if (k === 1) t1 = tr; else t2 = tr;
          }
        }
        var code = 9 * t0 + 3 * t1 + t2; /* -13 .. +13 */
        packed[pBase + g] = code === 0 ? 0 : (code > 0 ? code : (0x80 | (-code)));
      }
    }

    return {
      rows: rows,
      cols: cols,
      groups: groups,
      groupStride: groupStride,
      packed: packed,
      scale: rowScales,
      /* Pre-allocated reusable workspace (0 GC allocations in hot decode loop!) */
      _lutPool: new Int8Array(groupStride * 16),
      _qx: new Int8Array(cols + 3)
    };
  }

  /* Zero-GC, zero-multiply Mirror-Folded Matvec (Bit-Exact Integer Accumulator with C twin!) */
  function matvecMirrorTernary(mt, x, y) {
    var rows = mt.rows, cols = mt.cols, groups = mt.groups, stride = mt.groupStride;
    var packed = mt.packed, sc = mt.scale, lutPool = mt._lutPool, qx = mt._qx;
    var c, g, r, big = 0.0;

    for (c = 0; c < cols; c++) {
      var av = x[c] < 0 ? -x[c] : x[c];
      if (av > big) big = av;
    }
    if (big < 1e-20) {
      for (r = 0; r < rows; r++) y[r] = 0.0;
      return;
    }

    /* Quantize x into [-42, +42] -> 3-trit sum fits strictly inside signed Int8 [-126, +126]! */
    var xScale = big / 42.0, invX = 42.0 / big;
    for (c = 0; c < cols; c++) {
      var v = x[c] * invX;
      var qi = (v < 0 ? v - 0.5 : v + 0.5) | 0;
      if (qi > 42) qi = 42; else if (qi < -42) qi = -42;
      qx[c] = qi;
    }
    qx[cols] = 0; qx[cols + 1] = 0;

    /* Build 14-entry table per 3-activation group ONCE */
    for (g = 0; g < groups; g++) {
      var q0 = qx[g * 3], q1 = qx[g * 3 + 1], q2 = qx[g * 3 + 2];
      var lb = g << 4;
      lutPool[lb]      = 0;
      lutPool[lb + 1]  = q2;
      lutPool[lb + 2]  = q1 - q2;
      lutPool[lb + 3]  = q1;
      lutPool[lb + 4]  = q1 + q2;
      lutPool[lb + 5]  = q0 - q1 - q2;
      lutPool[lb + 6]  = q0 - q1;
      lutPool[lb + 7]  = q0 - q1 + q2;
      lutPool[lb + 8]  = q0 - q2;
      lutPool[lb + 9]  = q0;
      lutPool[lb + 10] = q0 + q2;
      lutPool[lb + 11] = q0 + q1 - q2;
      lutPool[lb + 12] = q0 + q1;
      lutPool[lb + 13] = q0 + q1 + q2;
    }

    for (r = 0; r < rows; r++) {
      var pOff = r * stride, acc = 0;
      for (g = 0; g < groups; g++) {
        var code = packed[pOff + g];
        if (code === 0) continue; /* Dead-group zero-skip */
        var mag = lutPool[(g << 4) + (code & 15)];
        var signMask = -(code >>> 7); /* 0 or -1 */
        acc = (acc + ((mag ^ signMask) - signMask)) | 0;
      }
      y[r] = acc * (xScale * sc[r]);
    }
  }

  /* ======================================================================
     2. ATOMIC CONTEXT / LOOP GUARD FOR ROY3MODEL + EVELYN TURBO (Landmine #4)
     ====================================================================== */
  function hardenRoy3ModelMemory(model) {
    if (!model || model._memoryHardened) return model;
    var origResize = model.resizeContext;
    var origSetLoops = model.setInferenceLoops;

    model.resizeContext = function (newCtx, opts) {
      var res = origResize.call(this, newCtx, opts);
      var capNow = (this._kvCap || this.CTX) | 0;
      var needBs = Math.max(capNow, this.VOCAB | 0);
      if (!this.bs || this.bs.length < needBs) this.bs = new Float32Array(needBs);
      return res;
    };

    if (typeof origSetLoops === "function") {
      model.setInferenceLoops = function (maxPasses, opts) {
        var res = origSetLoops.call(this, maxPasses, opts);
        var capNow = (this._kvCap || this.CTX) | 0;
        var needBs = Math.max(capNow, this.VOCAB | 0);
        if (!this.bs || this.bs.length < needBs) this.bs = new Float32Array(needBs);
        return res;
      };
    }

    model._memoryHardened = true;
    return model;
  }

  /* Install Mirror-Folded Ternary mode onto any loaded Roy3Model */
  function installMirrorTernary(model) {
    if (!model || !model.loaded) throw new Error("installMirrorTernary needs a loaded Roy3Model");
    hardenRoy3ModelMemory(model);
    if (Turbo && Turbo.install && !model._turbo) {
      Turbo.install(model, { wasmSimd: false, bitSparse: true });
    }
    var l;
    var tables = [];
    if (!model.emb.streaming) tables.push(model.emb);
    for (l = 0; l < model.L; l++) {
      tables.push(model.wq[l], model.wk[l], model.wv[l], model.wo[l]);
      if (model.f1[l]) tables.push(model.f1[l], model.f2[l]);
      if (model.moeL && model.moeL[l]) {
        for (var ex = 0; ex < model.moeL[l].f1.length; ex++) {
          tables.push(model.moeL[l].f1[ex], model.moeL[l].f2[ex]);
        }
      }
    }
    var totalPackedBytes = 0;
    for (var i = 0; i < tables.length; i++) {
      var mt = packMirrorTernaryTable(tables[i]);
      tables[i]._mirror = mt;
      totalPackedBytes += mt.packed.byteLength + mt.scale.byteLength;
    }

    var prevMatvec = model._matvec.bind(model);
    model._matvec = function (t, x, y) {
      if (t && t._mirror) {
        matvecMirrorTernary(t._mirror, x, y);
        if (t.lora && model._loraAdd) model._loraAdd(t.lora, x, y, t.cols, t.rows);
        return;
      }
      prevMatvec(t, x, y);
    };
    model._mirrorInstalled = { tables: tables.length, packedBytes: totalPackedBytes };
    return model._mirrorInstalled;
  }

  var API = {
    packMirrorTernaryTable: packMirrorTernaryTable,
    matvecMirrorTernary: matvecMirrorTernary,
    hardenRoy3ModelMemory: hardenRoy3ModelMemory,
    installMirrorTernary: installMirrorTernary,
    T3: T3
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTurboMirror = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
