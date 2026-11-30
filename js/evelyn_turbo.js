/* evelyn_turbo.js - Complete CPU turbocharger for Evelyn Roy3Model & Tiny2Model.
   Plain ES5, zero dependencies, works 100% on file:// in any browser AND Node.
   Implements:
     #1 Prefill & predictHeads() LM-head skip (needLogits = false / "headsOnly")
     #2 4-row register-blocked ES5 _matvec (cuts x[c] L1 reads by 4x)
     #4 Embedded zero-dependency WebAssembly SIMD128 kernel (v128.load8x8_s + f32x4.mul/add;
        weights pinned zero-copy in WebAssembly.Memory; auto-validates with ES5 fallback)
     #5 Bit-packed ctz32 sparse ReLU FFN (m &= m - 1, 256-byte L1 CTZ8 table)
     #6 1.58-bit Ternary ({-1, 0, +1}) BitNet weight packer (4x smaller weights, 0 multiplies)
     #7 Grouped-Query Attention (GQA) KV-head collapsing + 4x smaller KV3G cartridge snapshots */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;

  /* ======================================================================
     1. PURE-ES5 L1-HOT CTZ32 TABLE (FOR BIT-PACKED SPARSE RELU)
     ====================================================================== */
  /* the one ctz32 of the engine lives in evelyn_roy3.js (the BITCOS reader there needs it too); this is the same function */
  var ctz32 = T3.ctz32;

  /* ======================================================================
     2b. SPEEDUP P3: 4-TOKEN BATCHED MATMUL (GEMM over 4 activations)
     Reuses each weight row across four input vectors so L1 holds W once.
     API: matvecBatch4(t, x0,x1,x2,x3, y0,y1,y2,y3) — any yi may be null to skip.
     ====================================================================== */
  function matvecBatch4(t, x0, x1, x2, x3, y0, y1, y2, y3) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var r, c, b, xc0, xc1, xc2, xc3, s0, s1, s2, s3;
    var use0 = !!(x0 && y0), use1 = !!(x1 && y1), use2 = !!(x2 && y2), use3 = !!(x3 && y3);
    for (r = 0; r < rows; r++) {
      s0 = 0.0; s1 = 0.0; s2 = 0.0; s3 = 0.0;
      b = r * cols;
      for (c = 0; c < cols; c++) {
        var wv = w[b + c];
        if (use0) { xc0 = x0[c]; s0 += wv * xc0; }
        if (use1) { xc1 = x1[c]; s1 += wv * xc1; }
        if (use2) { xc2 = x2[c]; s2 += wv * xc2; }
        if (use3) { xc3 = x3[c]; s3 += wv * xc3; }
      }
      if (use0) y0[r] = s0 * sc[r];
      if (use1) y1[r] = s1 * sc[r];
      if (use2) y2[r] = s2 * sc[r];
      if (use3) y3[r] = s3 * sc[r];
    }
  }

  /* ======================================================================
     2. SPEEDUP #2: 4-ROW REGISTER-BLOCKED PURE-ES5 MATVEC
     ====================================================================== */
  function matvecBlocked4(t, x, y) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var r = 0, c, s0, s1, s2, s3, b0, b1, b2, b3, xc, lim = rows - 3;
    for (; r < lim; r += 4) {
      s0 = 0.0; s1 = 0.0; s2 = 0.0; s3 = 0.0;
      b0 = r * cols; b1 = b0 + cols; b2 = b1 + cols; b3 = b2 + cols;
      for (c = 0; c < cols; c++) {
        xc = x[c];
        s0 += w[b0 + c] * xc; s1 += w[b1 + c] * xc; s2 += w[b2 + c] * xc; s3 += w[b3 + c] * xc;
      }
      y[r] = s0 * sc[r]; y[r + 1] = s1 * sc[r + 1]; y[r + 2] = s2 * sc[r + 2]; y[r + 3] = s3 * sc[r + 3];
    }
    for (; r < rows; r++) {
      s0 = 0.0; b0 = r * cols;
      for (c = 0; c < cols; c++) s0 += w[b0 + c] * x[c];
      y[r] = s0 * sc[r];
    }
  }

  /* ======================================================================
     3. SPEEDUP #5: BIT-PACKED CTZ32 SPARSE RELU + MATVEC
     ====================================================================== */
  function reluToBitmask(x, n, maskWords, relu2) {
    var nWords = (n + 31) >> 5, wi, i, end, m, live = 0;
    for (wi = 0; wi < nWords; wi++) {
      m = 0; i = wi << 5; end = Math.min(n, i + 32);
      for (; i < end; i++) {
        if (x[i] > 0) {
          if (relu2) x[i] = x[i] * x[i];
          m |= (1 << (i & 31));
          live++;
        } else x[i] = 0;
      }
      maskWords[wi] = m >>> 0;
    }
    return live;
  }

  function matvecBitSparse(t, x, maskWords, y, hostModel) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var nWords = (cols + 31) >> 5, r, wi, m, wOff, col, s, base;
    for (r = 0; r < rows; r++) {
      s = 0.0; base = r * cols;
      for (wi = 0; wi < nWords; wi++) {
        m = maskWords[wi] >>> 0;
        if (m === 0) continue;
        wOff = wi << 5;
        while (m !== 0) {
          col = wOff + ctz32(m);
          s += w[base + col] * x[col];
          m = (m & (m - 1)) >>> 0;
        }
      }
      y[r] = s * sc[r];
    }
    if (t.lora && hostModel && hostModel._loraAdd) {
      hostModel._loraAdd(t.lora, x, y, cols, rows);
    }
  }

  /* 4-lane Bit-Sparse ReLU FFN: OR-combines the 4 tokens' live-neuron masks so columns where all
     B lanes are 0 are skipped in 1 ctz32 jump, and live weight bytes are read ONCE across all B lanes! */
  function matvecBitSparseBatch4(t, xs, maskUnion, ys, B, hostModel) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var nWords = (cols + 31) >> 5, r, wi, m, wOff, col, base, wv, sr;
    var x0 = xs[0], x1 = xs[1], x2 = xs[2], x3 = xs[3];
    var y0 = ys[0], y1 = ys[1], y2 = ys[2], y3 = ys[3];
    var u1 = B > 1, u2 = B > 2, u3 = B > 3;
    for (r = 0; r < rows; r++) {
      var s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
      base = r * cols;
      sr = sc[r];
      for (wi = 0; wi < nWords; wi++) {
        m = maskUnion[wi] >>> 0;
        if (m === 0) continue;
        wOff = wi << 5;
        while (m !== 0) {
          col = wOff + ctz32(m);
          wv = w[base + col];
          s0 += wv * x0[col];
          if (u1) s1 += wv * x1[col];
          if (u2) s2 += wv * x2[col];
          if (u3) s3 += wv * x3[col];
          m = (m & (m - 1)) >>> 0;
        }
      }
      y0[r] = s0 * sr;
      if (u1) y1[r] = s1 * sr;
      if (u2) y2[r] = s2 * sr;
      if (u3) y3[r] = s3 * sr;
    }
    if (t.lora && hostModel && hostModel._loraAdd) {
      for (var bi = 0; bi < B; bi++) hostModel._loraAdd(t.lora, xs[bi], ys[bi], cols, rows);
    }
  }

  /* T-MAC: four ternary weights per byte. 00 = 0, 01 = +1, 10 = -1 (nibble 2, the .tbin code).
     One byte indexes a 256-entry activation LUT: lut[byte] = lo[byte & 15] + hi[byte >> 4]. */
  function packTmacTable(t) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var packedCols = (cols + 3) >> 2;
    var packed = new Uint8Array(rows * packedCols);
    var r, c, b, nib, q;
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++) {
        q = w[r * cols + c];
        nib = q > 0 ? 1 : (q < 0 ? 2 : 0);
        b = (r * packedCols) + (c >> 2);
        packed[b] |= (nib & 3) << ((c & 3) * 2);
      }
    }
    return { rows: rows, cols: cols, packed: packed, scale: sc, packedCols: packedCols, rowBytes: packedCols };
  }

  /* Reused halves of the 256-entry LUT. Low nibble is weights 0 and 1; high nibble is weights 2 and 3. */
  var tmacLo = new Float32Array(16);
  var tmacHi = new Float32Array(16);
  var tmacLut = new Float32Array(256);
  var tmacSwizzle = null;

  function tmacFillGroup(x, cols, group) {
    var b = group * 4, n, nib, acc;
    for (n = 0; n < 16; n++) {
      acc = 0;
      if (b < cols) {
        nib = n & 3;
        if (nib === 1) acc += x[b];
        else if (nib === 2) acc -= x[b];
      }
      if (b + 1 < cols) {
        nib = (n >> 2) & 3;
        if (nib === 1) acc += x[b + 1];
        else if (nib === 2) acc -= x[b + 1];
      }
      tmacLo[n] = acc;
    }
    for (n = 0; n < 16; n++) {
      acc = 0;
      if (b + 2 < cols) {
        nib = n & 3;
        if (nib === 1) acc += x[b + 2];
        else if (nib === 2) acc -= x[b + 2];
      }
      if (b + 3 < cols) {
        nib = (n >> 2) & 3;
        if (nib === 1) acc += x[b + 3];
        else if (nib === 2) acc -= x[b + 3];
      }
      tmacHi[n] = acc;
    }
    for (n = 0; n < 256; n++) tmacLut[n] = tmacLo[n & 15] + tmacHi[n >> 4];
  }

  function matvecTmacLutEs5(tt, x, y) {
    var rows = tt.rows, cols = tt.cols, pc = tt.packedCols != null ? tt.packedCols : tt.rowBytes, packed = tt.packed, sc = tt.scale;
    var r, group;
    for (r = 0; r < rows; r++) y[r] = 0;
    for (group = 0; group < pc; group++) {
      tmacFillGroup(x, cols, group);
      for (r = 0; r < rows; r++) y[r] += tmacLut[packed[r * pc + group]];
    }
    for (r = 0; r < rows; r++) y[r] *= sc[r];
  }

  /* (loPtr, hiPtr, idxPtr, yPtr, n) adds lo[lowNibble] + hi[highNibble] into y.
     i8x16.swizzle against the 16-byte identity turns the masked nibbles into those indices.
     The float add is f64-then-demote so it matches a Float32Array store in the ES5 gather. */
  function buildTmacSwizzleBytes() {
    var ident = [], mask = [], lane, i;
    for (i = 0; i < 16; i++) { ident.push(i); mask.push(0x0F); }
    function vconst(raw) { return [0xFD, 0x0C].concat(raw); }
    function laneOps(L) {
      var o = [0x20, 3, 0x20, 5];
      if (L) o.push(0x41, L, 0x6A);
      o.push(0x41, 2, 0x74, 0x6A, 0x21, 6);
      o.push(0x20, 0, 0x20, 9, 0xFD, 0x16, L, 0x41, 2, 0x74, 0x6A, 0x2A, 2, 0, 0xBB);
      o.push(0x20, 1, 0x20, 10, 0xFD, 0x16, L, 0x41, 2, 0x74, 0x6A, 0x2A, 2, 0, 0xBB);
      o.push(0xA0, 0xB6, 0xBB);
      o.push(0x20, 6, 0x2A, 2, 0, 0xBB, 0xA0, 0xB6, 0x21, 7);
      o.push(0x20, 6, 0x20, 7, 0x38, 2, 0);
      return o;
    }
    var body = [
      3, 2, 0x7F, 1, 0x7D, 3, 0x7B,
      0x41, 0, 0x21, 5,
      0x02, 0x40, 0x03, 0x40,
        0x20, 5, 0x20, 4, 0x4E, 0x0D, 1,
        0x20, 2, 0x20, 5, 0x6A, 0xFD, 0x00, 0, 0, 0x21, 8
    ];
    body = body.concat(vconst(ident), [0x20, 8], vconst(mask), [0xFD, 0x4E, 0xFD, 0x0E, 0x21, 9]);
    body = body.concat(vconst(ident), [0x20, 8, 0x41, 4, 0xFD, 0x6D, 0xFD, 0x0E, 0x21, 10]);
    for (lane = 0; lane < 16; lane++) body = body.concat(laneOps(lane));
    body = body.concat([0x20, 5, 0x41, 16, 0x6A, 0x21, 5, 0x0C, 0, 0x0B, 0x0B, 0x0B]);
    function uleb(v) { var o = []; do { var b = v & 0x7F; v >>>= 7; if (v) b |= 0x80; o.push(b); } while (v); return o; }
    function sec(id, secBody) { return [id].concat(uleb(secBody.length), secBody); }
    var bytes = [0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00];
    bytes = bytes.concat(sec(1, [1, 0x60, 5, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0]))
      .concat(sec(2, [1, 3, 101, 110, 118, 3, 109, 101, 109, 0x02, 0x00, 1]))
      .concat(sec(3, [1, 0]))
      .concat(sec(7, [1, 1, 103, 0x00, 0]))
      .concat(sec(10, [1].concat(uleb(body.length), body)));
    return new Uint8Array(bytes);
  }

  function matvecTmacLutSwizzle(sw, tt, x, y) {
    var rows = tt.rows | 0, cols = tt.cols | 0, pc = (tt.packedCols != null ? tt.packedCols : tt.rowBytes) | 0, packed = tt.packed, sc = tt.scale;
    var pad = (rows + 15) & ~15, r, group, f32, u8, yBase;
    if (pad === 0) return;
    sw.ensure(pad);
    f32 = sw.f32; u8 = sw.u8; yBase = sw.yPtr >> 2;
    for (r = 0; r < pad; r++) f32[yBase + r] = 0;
    for (group = 0; group < pc; group++) {
      tmacFillGroup(x, cols, group);
      f32.set(tmacLo, sw.loPtr >> 2);
      f32.set(tmacHi, sw.hiPtr >> 2);
      for (r = 0; r < rows; r++) u8[sw.idxPtr + r] = packed[r * pc + group];
      for (; r < pad; r++) u8[sw.idxPtr + r] = 0;
      sw.fn(sw.loPtr, sw.hiPtr, sw.idxPtr, sw.yPtr, pad);
    }
    for (r = 0; r < rows; r++) y[r] = f32[yBase + r] * sc[r];
  }

  function buildTmacSwizzle() {
    if (tmacSwizzle !== null) return tmacSwizzle;
    tmacSwizzle = false;
    if (typeof WebAssembly === "undefined" || typeof WebAssembly.validate !== "function") return false;
    var wasmBytes = buildTmacSwizzleBytes();
    if (!WebAssembly.validate(wasmBytes)) return false;
    try {
      var mem = new WebAssembly.Memory({ initial: 1 });
      var inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), { env: { mem: mem } });
      var sw = { fn: inst.exports.g, mem: mem, loPtr: 0, hiPtr: 64, idxPtr: 128, yPtr: 0, u8: null, f32: null };
      sw.ensure = function (pad) {
        var need = 128 + pad + pad * 4, pages = Math.ceil(need / 65536), have = sw.mem.buffer.byteLength / 65536;
        if (pages > have) sw.mem.grow(pages - have);
        sw.u8 = new Uint8Array(sw.mem.buffer);
        sw.f32 = new Float32Array(sw.mem.buffer);
        sw.yPtr = 128 + pad;
      };
      var probe = packTmacTable({
        rows: 3, cols: 5,
        w: new Int8Array([1, -3, 0, 2, -1, -5, 0, 4, -2, 1, 0, 0, -8, 1, 0]),
        scale: new Float32Array([0.5, 1.25, -2])
      });
      var px = new Float32Array([0.5, -1.25, 2, 0.25, -4]);
      var yEs = new Float32Array(3), ySw = new Float32Array(3), ri;
      matvecTmacLutEs5(probe, px, yEs);
      matvecTmacLutSwizzle(sw, probe, px, ySw);
      for (ri = 0; ri < 3; ri++) if (yEs[ri] !== ySw[ri]) return false;
      tmacSwizzle = sw;
      return tmacSwizzle;
    } catch (eSw) {
      tmacSwizzle = false;
      return false;
    }
  }

  function matvecTmacLut(tt, x, y) {
    var sw = buildTmacSwizzle();
    if (sw) matvecTmacLutSwizzle(sw, tt, x, y);
    else matvecTmacLutEs5(tt, x, y);
  }

  function tmacEngine() { return buildTmacSwizzle() ? "swizzle" : "es5"; }

  /* ======================================================================
     4. SPEEDUP #4: EMBEDDED ZERO-DEPENDENCY WEBASSEMBLY SIMD128 KERNEL
     ======================================================================
     Builds a verified WASM SIMD128 module in ~40 lines of pure ES5:
       export matvec_i8_f32_simd(wPtr, scPtr, xPtr, yPtr, rows, cols)
     Loads 8 signed Int8 weights -> i16x8 -> 2x f32x4 -> f32x4.mul + f32x4.add (exact Float32!). */
  function uleb(v) {
    var o = [];
    do { var b = v & 0x7F; v >>>= 7; if (v) b |= 0x80; o.push(b); } while (v);
    return o;
  }
  function sec(id, body) { return [id].concat(uleb(body.length), body); }

  function buildSimdWasmBytes() {
    var body = [
      /* locals: 4 i32 (6:r, 7:c, 8:rowBase, 9:lim8), 1 f32 (10:sumF), 2 v128 (11:acc, 12:w16) */
      3, 4, 0x7F, 1, 0x7D, 2, 0x7B,
      /* lim8 = cols & -8 */
      0x20, 5, 0x41, 0x78, 0x71, 0x21, 9,
      /* r = 0; rowBase = wPtr */
      0x41, 0, 0x21, 6, 0x20, 0, 0x21, 8,
      /* outer block & loop over rows */
      0x02, 0x40, 0x03, 0x40,
        0x20, 6, 0x20, 4, 0x4E, 0x0D, 1,                             /* if r >= rows break */
        0x43, 0, 0, 0, 0, 0xFD, 0x13, 0x21, 11,                      /* acc = f32x4.splat(0.0) */
        0x41, 0, 0x21, 7,                                            /* c = 0 */
        /* inner SIMD loop: 8 weights/iter */
        0x02, 0x40, 0x03, 0x40,
          0x20, 7, 0x20, 9, 0x4E, 0x0D, 1,                           /* if c >= lim8 break */
          /* w16 = v128.load8x8_s(rowBase + c) */
          0x20, 8, 0x20, 7, 0x6A, 0xFD, 0x01, 0, 0, 0x22, 12,
          /* low 4: acc += f32x4(w16[0..3]) * x[c..c+3] */
          0xFD, 0xA7, 0x01, 0xFD, 0xFA, 0x01,
          0x20, 2, 0x20, 7, 0x41, 2, 0x74, 0x6A, 0xFD, 0x00, 2, 0,
          0xFD, 0xE6, 0x01, 0x20, 11, 0xFD, 0xE4, 0x01, 0x21, 11,
          /* high 4: acc += f32x4(w16[4..7]) * x[c+4..c+7] */
          0x20, 12, 0xFD, 0xA8, 0x01, 0xFD, 0xFA, 0x01,
          0x20, 2, 0x20, 7, 0x41, 2, 0x74, 0x6A, 0xFD, 0x00, 2, 16,
          0xFD, 0xE6, 0x01, 0x20, 11, 0xFD, 0xE4, 0x01, 0x21, 11,
          /* c += 8 */
          0x20, 7, 0x41, 8, 0x6A, 0x21, 7, 0x0C, 0,
        0x0B, 0x0B,
        /* horizontal sum of acc -> sumF (local 10) */
        0x20, 11, 0xFD, 0x1F, 0,
        0x20, 11, 0xFD, 0x1F, 1, 0x92,
        0x20, 11, 0xFD, 0x1F, 2, 0x92,
        0x20, 11, 0xFD, 0x1F, 3, 0x92,
        0x21, 10,
        /* scalar tail loop for cols % 8 */
        0x02, 0x40, 0x03, 0x40,
          0x20, 7, 0x20, 5, 0x4E, 0x0D, 1,
          0x20, 10,
          0x20, 8, 0x20, 7, 0x6A, 0x2C, 0, 0, 0xB2,                  /* f32(i8) */
          0x20, 2, 0x20, 7, 0x41, 2, 0x74, 0x6A, 0x2A, 2, 0,         /* x[c] */
          0x94, 0x92, 0x21, 10,
          0x20, 7, 0x41, 1, 0x6A, 0x21, 7, 0x0C, 0,
        0x0B, 0x0B,
        /* y[r] = sumF * sc[r] */
        0x20, 3, 0x20, 6, 0x41, 2, 0x74, 0x6A,
        0x20, 10,
        0x20, 1, 0x20, 6, 0x41, 2, 0x74, 0x6A, 0x2A, 2, 0,
        0x94, 0x38, 2, 0,
        /* rowBase += cols; r++ */
        0x20, 8, 0x20, 5, 0x6A, 0x21, 8,
        0x20, 6, 0x41, 1, 0x6A, 0x21, 6, 0x0C, 0,
      0x0B, 0x0B,
      0x0B
    ];

    var bytes = [0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00]
      .concat(sec(1, [1, 0x60, 6, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0]))
      .concat(sec(2, [1, 3, 101, 110, 118, 3, 109, 101, 109, 0x02, 0x00, 1]))
      .concat(sec(3, [1, 0]))
      .concat(sec(7, [1, 1, 109, 0x00, 0])) /* export "m" -> func 0 */
      .concat(sec(10, [1].concat(uleb(body.length), body)));
    return new Uint8Array(bytes);
  }

  /* Single-weight-read 4-lane WASM SIMD128 kernel:
     export b4(0:wPtr, 1:scPtr, 2:xBase, 3:yBase, 4:rows, 5:cols, 6:strideBytes)
     Loads each 8-byte Int8 weight chunk ONCE into v128 registers (wLo, wHi) and accumulates
     against 4 activation lanes (x0..x3) in registers -> 4x less weight memory traffic! */
  function buildBatch4SimdWasmBytes() {
    var body = [
      /* locals: 11 i32 (7..17), 6 f32 (18..23), 7 v128 (24..30)
         7:r, 8:c, 9:rowBase, 10:lim8, 11:xp0, 12:xp1, 13:xp2, 14:xp3, 15:s2, 16:s3, 17:rOff
         18:sum0, 19:sum1, 20:sum2, 21:sum3, 22:wf, 23:scf
         24:acc0, 25:acc1, 26:acc2, 27:acc3, 28:w16, 29:wLo, 30:wHi */
      3, 11, 0x7F, 6, 0x7D, 7, 0x7B,
      /* lim8 = cols & -8; s2 = stride * 2; s3 = stride * 3 */
      0x20, 5, 0x41, 0x78, 0x71, 0x21, 10,
      0x20, 6, 0x41, 1, 0x74, 0x21, 15,
      0x20, 15, 0x20, 6, 0x6A, 0x21, 16,
      /* r = 0; rowBase = wPtr */
      0x41, 0, 0x21, 7, 0x20, 0, 0x21, 9,
      /* outer block & loop over rows */
      0x02, 0x40, 0x03, 0x40,
        0x20, 7, 0x20, 4, 0x4E, 0x0D, 1,
        /* acc0..acc3 = f32x4.splat(0.0) */
        0x43, 0, 0, 0, 0, 0xFD, 0x13, 0x22, 24, 0x22, 25, 0x22, 26, 0x21, 27,
        0x41, 0, 0x21, 8,
        /* inner SIMD loop: 8 weights/iter loaded ONCE for all 4 lanes */
        0x02, 0x40, 0x03, 0x40,
          0x20, 8, 0x20, 10, 0x4E, 0x0D, 1,
          /* w16 = v128.load8x8_s(rowBase + c); wLo = f32x4(low); wHi = f32x4(high) */
          0x20, 9, 0x20, 8, 0x6A, 0xFD, 0x01, 0, 0, 0x22, 28,
          0xFD, 0xA7, 0x01, 0xFD, 0xFA, 0x01, 0x21, 29,
          0x20, 28, 0xFD, 0xA8, 0x01, 0xFD, 0xFA, 0x01, 0x21, 30,
          /* xp0 = xBase + (c << 2); xp1 = xp0 + stride; xp2 = xp0 + s2; xp3 = xp0 + s3 */
          0x20, 2, 0x20, 8, 0x41, 2, 0x74, 0x6A, 0x22, 11,
          0x20, 6, 0x6A, 0x21, 12,
          0x20, 11, 0x20, 15, 0x6A, 0x21, 13,
          0x20, 11, 0x20, 16, 0x6A, 0x21, 14,
          /* lane 0: acc0 = (acc0 + wLo * x0_lo) + wHi * x0_hi */
          0x20, 29, 0x20, 11, 0xFD, 0x00, 2, 0,  0xFD, 0xE6, 0x01, 0x20, 24, 0xFD, 0xE4, 0x01,
          0x20, 30, 0x20, 11, 0xFD, 0x00, 2, 16, 0xFD, 0xE6, 0x01, 0xFD, 0xE4, 0x01, 0x21, 24,
          /* lane 1 */
          0x20, 29, 0x20, 12, 0xFD, 0x00, 2, 0,  0xFD, 0xE6, 0x01, 0x20, 25, 0xFD, 0xE4, 0x01,
          0x20, 30, 0x20, 12, 0xFD, 0x00, 2, 16, 0xFD, 0xE6, 0x01, 0xFD, 0xE4, 0x01, 0x21, 25,
          /* lane 2 */
          0x20, 29, 0x20, 13, 0xFD, 0x00, 2, 0,  0xFD, 0xE6, 0x01, 0x20, 26, 0xFD, 0xE4, 0x01,
          0x20, 30, 0x20, 13, 0xFD, 0x00, 2, 16, 0xFD, 0xE6, 0x01, 0xFD, 0xE4, 0x01, 0x21, 26,
          /* lane 3 */
          0x20, 29, 0x20, 14, 0xFD, 0x00, 2, 0,  0xFD, 0xE6, 0x01, 0x20, 27, 0xFD, 0xE4, 0x01,
          0x20, 30, 0x20, 14, 0xFD, 0x00, 2, 16, 0xFD, 0xE6, 0x01, 0xFD, 0xE4, 0x01, 0x21, 27,
          /* c += 8 */
          0x20, 8, 0x41, 8, 0x6A, 0x21, 8, 0x0C, 0,
        0x0B, 0x0B,
        /* horizontal reductions -> sum0..sum3 (locals 18..21) */
        0x20, 24, 0xFD, 0x1F, 0, 0x20, 24, 0xFD, 0x1F, 1, 0x92, 0x20, 24, 0xFD, 0x1F, 2, 0x92, 0x20, 24, 0xFD, 0x1F, 3, 0x92, 0x21, 18,
        0x20, 25, 0xFD, 0x1F, 0, 0x20, 25, 0xFD, 0x1F, 1, 0x92, 0x20, 25, 0xFD, 0x1F, 2, 0x92, 0x20, 25, 0xFD, 0x1F, 3, 0x92, 0x21, 19,
        0x20, 26, 0xFD, 0x1F, 0, 0x20, 26, 0xFD, 0x1F, 1, 0x92, 0x20, 26, 0xFD, 0x1F, 2, 0x92, 0x20, 26, 0xFD, 0x1F, 3, 0x92, 0x21, 20,
        0x20, 27, 0xFD, 0x1F, 0, 0x20, 27, 0xFD, 0x1F, 1, 0x92, 0x20, 27, 0xFD, 0x1F, 2, 0x92, 0x20, 27, 0xFD, 0x1F, 3, 0x92, 0x21, 21,
        /* scalar tail for cols % 8 */
        0x02, 0x40, 0x03, 0x40,
          0x20, 8, 0x20, 5, 0x4E, 0x0D, 1,
          0x20, 9, 0x20, 8, 0x6A, 0x2C, 0, 0, 0xB2, 0x21, 22,
          0x20, 2, 0x20, 8, 0x41, 2, 0x74, 0x6A, 0x21, 11,
          0x20, 18, 0x20, 22, 0x20, 11, 0x2A, 2, 0, 0x94, 0x92, 0x21, 18,
          0x20, 19, 0x20, 22, 0x20, 11, 0x20, 6, 0x6A, 0x2A, 2, 0, 0x94, 0x92, 0x21, 19,
          0x20, 20, 0x20, 22, 0x20, 11, 0x20, 15, 0x6A, 0x2A, 2, 0, 0x94, 0x92, 0x21, 20,
          0x20, 21, 0x20, 22, 0x20, 11, 0x20, 16, 0x6A, 0x2A, 2, 0, 0x94, 0x92, 0x21, 21,
          0x20, 8, 0x41, 1, 0x6A, 0x21, 8, 0x0C, 0,
        0x0B, 0x0B,
        /* scf = sc[r]; store y0..y3[r] */
        0x20, 7, 0x41, 2, 0x74, 0x21, 17,
        0x20, 1, 0x20, 17, 0x6A, 0x2A, 2, 0, 0x21, 23,
        0x20, 3, 0x20, 17, 0x6A, 0x22, 11, 0x20, 18, 0x20, 23, 0x94, 0x38, 2, 0,
        0x20, 11, 0x20, 6, 0x6A,           0x20, 19, 0x20, 23, 0x94, 0x38, 2, 0,
        0x20, 11, 0x20, 15, 0x6A,          0x20, 20, 0x20, 23, 0x94, 0x38, 2, 0,
        0x20, 11, 0x20, 16, 0x6A,          0x20, 21, 0x20, 23, 0x94, 0x38, 2, 0,
        /* rowBase += cols; r++ */
        0x20, 9, 0x20, 5, 0x6A, 0x21, 9,
        0x20, 7, 0x41, 1, 0x6A, 0x21, 7, 0x0C, 0,
      0x0B, 0x0B,
      0x0B
    ];
    var bytes = [0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00]
      .concat(sec(1, [1, 0x60, 7, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0]))
      .concat(sec(2, [1, 3, 101, 110, 118, 3, 109, 101, 109, 0x02, 0x00, 1]))
      .concat(sec(3, [1, 0]))
      .concat(sec(7, [1, 2, 98, 52, 0x00, 0])) /* export "b4" -> func 0 */
      .concat(sec(10, [1].concat(uleb(body.length), body)));
    return new Uint8Array(bytes);
  }

  function createWasmSimdEngine(totalWeightBytes, maxDim) {
    if (typeof WebAssembly === "undefined" || typeof WebAssembly.validate !== "function") return null;
    var wasmBytes = buildSimdWasmBytes();
    if (!WebAssembly.validate(wasmBytes)) return null;
    try {
      var laneStride = ((maxDim * 4) + 15) & ~15;
      var scratchBytes = Math.max(8192, laneStride * 10);
      var needBytes = totalWeightBytes + scratchBytes + 65536;
      var pages = Math.max(2, Math.ceil(needBytes / 65536));
      var mem = new WebAssembly.Memory({ initial: pages });
      var mod = new WebAssembly.Module(wasmBytes);
      var inst = new WebAssembly.Instance(mod, { env: { mem: mem } });
      var u8 = new Uint8Array(mem.buffer), f32 = new Float32Array(mem.buffer);
      var cursor = 16; /* 16-byte aligned allocator inside WASM memory */
      function alloc(bytes) { var p = (cursor + 15) & ~15; cursor = p + bytes; return p; }
      /* Contiguous 4-lane scratch buffers (each lane spaced by laneStride bytes) */
      var xBasePtr = alloc(laneStride * 4);
      var yBasePtr = alloc(laneStride * 4);
      var xPtr = xBasePtr, yPtr = yBasePtr;
      var xPtrs = [xBasePtr, xBasePtr + laneStride, xBasePtr + 2 * laneStride, xBasePtr + 3 * laneStride];
      var yPtrs = [yBasePtr, yBasePtr + laneStride, yBasePtr + 2 * laneStride, yBasePtr + 3 * laneStride];
      var xF32Off = xPtr >> 2, yF32Off = yPtr >> 2;

      /* Compile & self-verify single-weight-sweep b4 SIMD128 kernel against single-lane m */
      var b4Fn = null;
      try {
        var b4Bytes = buildBatch4SimdWasmBytes();
        if (WebAssembly.validate(b4Bytes)) {
          var instB4 = new WebAssembly.Instance(new WebAssembly.Module(b4Bytes), { env: { mem: mem } });
          var testW = cursor, testSc = testW + 32, ti;
          if (testSc + 16 < mem.buffer.byteLength && laneStride >= 44) {
            for (ti = 0; ti < 22; ti++) u8[testW + ti] = ((ti * 7) % 19) - 9;
            f32[testSc >> 2] = 0.25; f32[(testSc >> 2) + 1] = 0.5;
            for (var lb = 0; lb < 4; lb++) {
              for (ti = 0; ti < 11; ti++) f32[(xPtrs[lb] >> 2) + ti] = (lb + 1) * (ti - 4) * 0.125;
            }
            instB4.exports.b4(testW, testSc, xBasePtr, yBasePtr, 2, 11, laneStride);
            var b4Out = new Float32Array(8);
            for (lb = 0; lb < 4; lb++) {
              b4Out[lb * 2] = f32[yPtrs[lb] >> 2];
              b4Out[lb * 2 + 1] = f32[(yPtrs[lb] >> 2) + 1];
              inst.exports.m(testW, testSc, xPtrs[lb], yPtrs[lb], 2, 11);
            }
            var exactOk = true;
            for (lb = 0; lb < 4; lb++) {
              if (Math.abs(b4Out[lb * 2] - f32[yPtrs[lb] >> 2]) > 1e-6 ||
                  Math.abs(b4Out[lb * 2 + 1] - f32[(yPtrs[lb] >> 2) + 1]) > 1e-6) exactOk = false;
            }
            if (exactOk) b4Fn = instB4.exports.b4;
          }
        }
      } catch (eB4) { b4Fn = null; }

      return {
        mem: mem,
        fn: inst.exports.m,
        b4Fn: b4Fn,
        hasTrueBatch4Simd: !!b4Fn,
        pinTable: function (t) {
          if (cursor + t.w.length + t.scale.length * 4 + 64 > mem.buffer.byteLength) return t;
          var wPtr = alloc(t.w.length);
          var scPtr = alloc(t.scale.length * 4);
          u8.set(new Uint8Array(t.w.buffer, t.w.byteOffset, t.w.byteLength), wPtr);
          f32.set(t.scale, scPtr >> 2);
          t._wasm = { wPtr: wPtr, scPtr: scPtr };
          return t;
        },
        matvec: function (t, x, y) {
          if (!t._wasm) { matvecBlocked4(t, x, y); return; }
          f32.set(x.subarray(0, t.cols), xF32Off);
          inst.exports.m(t._wasm.wPtr, t._wasm.scPtr, xPtr, yPtr, t.rows, t.cols);
          y.set(f32.subarray(yF32Off, yF32Off + t.rows), 0);
        },
        /* Four activations sharing ONE weight-table read via b4Fn (with exact per-lane fallback). */
        matvecBatch4: function (t, xs, ys) {
          if (!t._wasm) {
            matvecBatch4(t, xs[0], xs[1], xs[2], xs[3], ys[0], ys[1], ys[2], ys[3]);
            return;
          }
          var bi;
          if (b4Fn) {
            for (bi = 0; bi < 4; bi++) {
              if (xs[bi]) f32.set(xs[bi].subarray(0, t.cols), xPtrs[bi] >> 2);
            }
            b4Fn(t._wasm.wPtr, t._wasm.scPtr, xBasePtr, yBasePtr, t.rows, t.cols, laneStride);
            for (bi = 0; bi < 4; bi++) {
              if (ys[bi]) ys[bi].set(f32.subarray(yPtrs[bi] >> 2, (yPtrs[bi] >> 2) + t.rows), 0);
            }
            return;
          }
          for (bi = 0; bi < 4; bi++) {
            if (!xs[bi] || !ys[bi]) continue;
            f32.set(xs[bi].subarray(0, t.cols), xPtrs[bi] >> 2);
            inst.exports.m(t._wasm.wPtr, t._wasm.scPtr, xPtrs[bi], yPtrs[bi], t.rows, t.cols);
            ys[bi].set(f32.subarray(yPtrs[bi] >> 2, (yPtrs[bi] >> 2) + t.rows), 0);
          }
        }
      };
    } catch (e) { return null; }
  }

  /* ======================================================================
     5. SPEEDUP #6: 1.58-BIT TERNARY WEIGHTS ({-1, 0, +1}, 4 WEIGHTS/BYTE, 0 MULTIPLIES!)
     ======================================================================
     2-bit encoding per weight: 0 = 0 (skip), 1 = +1 (add), 2 = -1 (sub). Same code as packTmacTable and .tbin.
     Packs 4 weights into 1 byte -> 4x smaller weights, pure add/sub/skip! */
  function packTernaryTable(t) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale;
    var rowBytes = (cols + 3) >> 2;
    var packed = new Uint8Array(rows * rowBytes);
    var scale = new Float32Array(rows);
    var r, c, b, code, sumAbs, cnt;
    for (r = 0; r < rows; r++) {
      var base = r * cols;
      sumAbs = 0; cnt = 0;
      for (c = 0; c < cols; c++) { sumAbs += Math.abs(w[base + c]); }
      var thresh = (sumAbs / Math.max(1, cols)) * 0.65;
      var meanPos = 0;
      for (c = 0; c < cols; c++) {
        var a = Math.abs(w[base + c]);
        if (a >= thresh && a > 0) { meanPos += a; cnt++; }
      }
      scale[r] = cnt > 0 ? ((meanPos / cnt) * sc[r]) : 0.0;
      var pBase = r * rowBytes;
      for (c = 0; c < cols; c += 4) {
        b = 0;
        for (var k = 0; k < 4 && (c + k) < cols; k++) {
          var v = w[base + c + k];
          code = Math.abs(v) < thresh ? 0 : (v > 0 ? 1 : 2);
          b |= (code << (k * 2));
        }
        packed[pBase + (c >> 2)] = b;
      }
    }
    return { packed: packed, scale: scale, rows: rows, cols: cols, rowBytes: rowBytes, packedCols: rowBytes };
  }

  /* Zero-multiply inner loop: pure add/sub/skip over 2-bit ternary weights */
  function matvecTernary(tt, x, y) {
    var rows = tt.rows, cols = tt.cols, rb = tt.rowBytes != null ? tt.rowBytes : tt.packedCols, pk = tt.packed, sc = tt.scale;
    var r, c, byteIdx, b, s, q0, q1, q2, q3;
    for (r = 0; r < rows; r++) {
      s = 0.0; byteIdx = r * rb; c = 0;
      for (; c + 3 < cols; c += 4, byteIdx++) {
        b = pk[byteIdx];
        if (b === 0) continue; /* all 4 weights are 0 -> skip entire group in 1 check! */
        q0 = b & 3; if (q0 === 1) s += x[c]; else if (q0 === 2) s -= x[c];
        q1 = (b >> 2) & 3; if (q1 === 1) s += x[c + 1]; else if (q1 === 2) s -= x[c + 1];
        q2 = (b >> 4) & 3; if (q2 === 1) s += x[c + 2]; else if (q2 === 2) s -= x[c + 2];
        q3 = (b >> 6) & 3; if (q3 === 1) s += x[c + 3]; else if (q3 === 2) s -= x[c + 3];
      }
      if (c < cols) {
        b = pk[byteIdx];
        for (var k = 0; c + k < cols; k++) {
          q0 = (b >> (k * 2)) & 3;
          if (q0 === 1) s += x[c + k]; else if (q0 === 2) s -= x[c + k];
        }
      }
      y[r] = s * sc[r];
    }
  }

  /* 4-lane Zero-Multiply Ternary Batch-4 kernel: reads each packed 2-bit weight byte ONCE for 4 tokens! */
  function matvecTernaryBatch4(tt, xs, ys, B) {
    var rows = tt.rows, cols = tt.cols, rb = tt.rowBytes != null ? tt.rowBytes : tt.packedCols, pk = tt.packed, sc = tt.scale;
    var x0 = xs[0], x1 = xs[1], x2 = xs[2], x3 = xs[3];
    var y0 = ys[0], y1 = ys[1], y2 = ys[2], y3 = ys[3];
    var u1 = B > 1, u2 = B > 2, u3 = B > 3;
    var r, c, byteIdx, b, q, k, sr;
    for (r = 0; r < rows; r++) {
      var s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
      byteIdx = r * rb; c = 0; sr = sc[r];
      for (; c + 3 < cols; c += 4, byteIdx++) {
        b = pk[byteIdx];
        if (b === 0) continue;
        for (k = 0; k < 4; k++) {
          q = (b >> (k * 2)) & 3;
          if (q === 1) {
            s0 += x0[c + k];
            if (u1) s1 += x1[c + k];
            if (u2) s2 += x2[c + k];
            if (u3) s3 += x3[c + k];
          } else if (q === 2) {
            s0 -= x0[c + k];
            if (u1) s1 -= x1[c + k];
            if (u2) s2 -= x2[c + k];
            if (u3) s3 -= x3[c + k];
          }
        }
      }
      if (c < cols) {
        b = pk[byteIdx];
        for (k = 0; c + k < cols; k++) {
          q = (b >> (k * 2)) & 3;
          if (q === 1) {
            s0 += x0[c + k];
            if (u1) s1 += x1[c + k];
            if (u2) s2 += x2[c + k];
            if (u3) s3 += x3[c + k];
          } else if (q === 2) {
            s0 -= x0[c + k];
            if (u1) s1 -= x1[c + k];
            if (u2) s2 -= x2[c + k];
            if (u3) s3 -= x3[c + k];
          }
        }
      }
      y0[r] = s0 * sr;
      if (u1) y1[r] = s1 * sr;
      if (u2) y2[r] = s2 * sr;
      if (u3) y3[r] = s3 * sr;
    }
  }

  /* ======================================================================
     6. SPEEDUP #7: GROUPED-QUERY ATTENTION (GQA) & 4x SMALLER KV3G CACHE
     ======================================================================
     Collapses H KV heads -> kvHeads (e.g. H=4 -> kvHeads=1 = 4x smaller KV snapshots!) */
  function averageTableRowsByGroup(t, H, kvHeads, HD) {
    var group = (H / kvHeads) | 0, newRows = kvHeads * HD, cols = t.cols;
    var newW = new Int8Array(newRows * cols), newSc = new Float32Array(newRows), kh, d, g, c;
    for (kh = 0; kh < kvHeads; kh++) {
      for (d = 0; d < HD; d++) {
        var outR = kh * HD + d, big = 0.0, tmp = new Float32Array(cols);
        for (g = 0; g < group; g++) {
          var srcR = (kh * group + g) * HD + d, sc = t.scale[srcR], base = srcR * cols;
          for (c = 0; c < cols; c++) tmp[c] += (t.w[base + c] * sc) / group;
        }
        for (c = 0; c < cols; c++) { var a = Math.abs(tmp[c]); if (a > big) big = a; }
        var scale = big > 1e-20 ? big / 127.0 : 1e-20;
        newSc[outR] = scale;
        for (c = 0; c < cols; c++) {
          var q = Math.round(tmp[c] / scale);
          newW[outR * cols + c] = q > 127 ? 127 : (q < -127 ? -127 : q);
        }
      }
    }
    return { scale: newSc, w: newW, rows: newRows, cols: cols };
  }

  /* ======================================================================
     6b. ROW-COLUMN NEURON BUNDLING ("flash" FFN): neuron j keeps its F1 row and its F2 column side by side
     ======================================================================
     A feed-forward neuron is a row of F1 [HID, D] and a column of F2 [D, HID]. Stored together (2 x D int8 per neuron) the
     two reads are one contiguous run, and a neuron whose ReLU is dead (pre-activation <= 0) never reads its F2 column at all.
     The sums are taken in the same order as Roy3Model._matvec + _matvecSparse (the hidden value is rounded to float32 like the
     model's bm buffer), so the result equals the pure-JS dense path bit for bit; with the WASM kernel on, the dense path
     accumulates in float32 and the two differ at that rounding only. */
  function buildFlashNeuronBundle(f1, f2) {
    var HID = f1.rows, D = f1.cols, j, r, base, w;
    if (f2.rows !== D || f2.cols !== HID) throw new Error("buildFlashNeuronBundle: F1 [HID,D] and F2 [D,HID] do not match");
    w = new Int8Array(HID * 2 * D);
    for (j = 0; j < HID; j++) {
      base = j * 2 * D;
      w.set(f1.w.subarray(j * D, (j + 1) * D), base);
      for (r = 0; r < D; r++) w[base + D + r] = f2.w[r * HID + j];
    }
    return { w: w, s1: f1.scale, s2: f2.scale, hid: HID, d: D, bytesPerNeuron: 2 * D,
             _acc: new Float64Array(D), _f32: new Float32Array(1), live: 0, total: 0 };
  }

  /* out[D] = F2 relu(F1 h); returns the number of live neurons (the ones whose F2 column was read) */
  function runFlashBundledFFN(b, h, out) {
    var HID = b.hid, D = b.d, w = b.w, s1 = b.s1, s2 = b.s2, acc = b._acc, f32 = b._f32;
    var j, c, r, base, s, live = 0;
    for (r = 0; r < D; r++) acc[r] = 0.0;
    for (j = 0; j < HID; j++) {
      base = j * 2 * D; s = 0.0;
      for (c = 0; c < D; c++) s += w[base + c] * h[c];
      f32[0] = s * s1[j]; s = f32[0];
      if (!(s > 0)) continue;
      if (b.relu2) s = s * s;
      live++;
      base += D;
      for (r = 0; r < D; r++) acc[r] += w[base + r] * s;
    }
    for (r = 0; r < D; r++) out[r] = acc[r] * s2[r];
    b.live += live; b.total += HID;
    return live;
  }

  /* ======================================================================
     7. UNIFIED TURBO INSTALLER FOR TINY3MODEL (SPEEDUPS #1, #2, #4, #5, #6, #7)
     ====================================================================== */
  function install(model, opts) {
    opts = opts || {};
    if (!model || !model.loaded) throw new Error("EvelynTurbo.install: load a Roy3Model first");
    var D = model.D, L = model.L, H = model.H, HD = model.HD, HID = model.HID, VOCAB = model.VOCAB, CTX = model.CTX;
    var kvCap = model._kvCap || CTX;
    var kvHeads = model._gqaKvHeads || ((opts.gqaKvHeads && H % opts.gqaKvHeads === 0) ? opts.gqaKvHeads : H);
    if (H % kvHeads !== 0) kvHeads = H;
    var kvDim = kvHeads * HD, kvGroup = (H / kvHeads) | 0, l;
    var nativeGqa = !!model._gqaNative;

    var nLoops = model.inferenceLoops || model.trainLoops || 1;
    var totalKV = L * nLoops;
    /* GQA collapse if requested (shrinks K/V caches & snapshots by H/kvHeads!).
       Allocate physical _kvCap upfront and demand-grow up to hardware-max CTX! */
    for (l = 0; l < totalKV; l++) {
      if (kvHeads < H && l < L && !nativeGqa) {
        model.wk[l] = averageTableRowsByGroup(model.wk[l], H, kvHeads, HD);
        model.wv[l] = averageTableRowsByGroup(model.wv[l], H, kvHeads, HD);
      }
      model.kc[l] = new Int8Array(kvCap * kvDim);
      model.vc[l] = new Int8Array(kvCap * kvDim);
      if (!model.ks[l] || model.ks[l].length !== kvCap) model.ks[l] = new Float32Array(kvCap);
      if (!model.vs[l] || model.vs[l].length !== kvCap) model.vs[l] = new Float32Array(kvCap);
    }
    model.kc.length = totalKV; model.vc.length = totalKV;
    model.ks.length = totalKV; model.vs.length = totalKV;
    model._kvDim = kvDim;      /* the width of a KV bank row: the shared halting fill and PrefixKVTree read it */
    model._kvCap = kvCap;

    var moeCfg = model.moe || null, moeL = model.moeL || [];
    var mode = "blocked4", wasmEngine = null;
    function matvecSafe(t, x, y) {
      if (t && t.streaming) {
        var rows = t.rows, cols = t.cols, r, c, s, row;
        for (r = 0; r < rows; r++) {
          row = t.row(r); s = 0.0;
          for (c = 0; c < cols; c++) s += row.w[c] * x[c];
          y[r] = s * row.scale;
        }
        return;
      }
      if (t && t._tmac) { matvecTmacLut(t._tmac, x, y); }
      else if (t && t._tt) { matvecTernary(t._tt, x, y); }
      else if (wasmEngine && t && t._wasm !== undefined) { wasmEngine.matvec(t, x, y); }
      else matvecBlocked4(t, x, y);
      if (t && t.lora && model._loraAdd) model._loraAdd(t.lora, x, y, t.cols, t.rows);
    }
    if (opts.ternary) {
      mode = "ternary158";
      model._tern = { emb: (!model.emb.streaming ? packTernaryTable(model.emb) : null), wq: [], wk: [], wv: [], wo: [], f1: [], f2: [] };
      for (l = 0; l < L; l++) {
        model._tern.wq.push(packTernaryTable(model.wq[l]));
        model._tern.wk.push(packTernaryTable(model.wk[l]));
        model._tern.wv.push(packTernaryTable(model.wv[l]));
        model._tern.wo.push(packTernaryTable(model.wo[l]));
        /* a MoE layer has no dense F1 / F2: its expert tables are packed below (the router stays int8) */
        model._tern.f1.push(model.f1[l] ? packTernaryTable(model.f1[l]) : null);
        model._tern.f2.push(model.f2[l] ? packTernaryTable(model.f2[l]) : null);
      }
      model._matvec = matvecSafe;
      function pinTernary(host, packed) {
        if (!host || !packed) return;
        host._tt = packed;
        host._tmac = packed;
      }
      pinTernary(model.emb, model._tern.emb);
      for (l = 0; l < L; l++) {
        pinTernary(model.wq[l], model._tern.wq[l]); pinTernary(model.wk[l], model._tern.wk[l]);
        pinTernary(model.wv[l], model._tern.wv[l]); pinTernary(model.wo[l], model._tern.wo[l]);
        pinTernary(model.f1[l], model._tern.f1[l]); pinTernary(model.f2[l], model._tern.f2[l]);
        if (moeL[l]) {
          for (var ex = 0; ex < moeL[l].f1.length; ex++) {
            pinTernary(moeL[l].f1[ex], packTernaryTable(moeL[l].f1[ex]));
            pinTernary(moeL[l].f2[ex], packTernaryTable(moeL[l].f2[ex]));
          }
        }
      }
    } else if (opts.wasmSimd !== false) {
      /* +16-byte alignment padding headroom per table so pinTable never overruns WASM linear memory. */
      var nTables = 1 + L * 6 + (model.headW ? 1 : 0);
      var totalW = (VOCAB * (D + 4)) + L * ((2 * D + 2 * kvDim) * (D + 4) + HID * (D + 4) + D * (HID + 4)) + (model.NHEADS * (D + 4)) + nTables * 16;
      if (moeCfg) {
        /* expert tables: the dense FFN term above already over-counts the MoE layers, so only the router and the experts are added */
        var nMoeL = L - moeCfg.first;
        totalW += nMoeL * (moeCfg.experts * (D + 4) + moeCfg.experts * (moeCfg.expHid * (D + 4) + D * (moeCfg.expHid + 4)));
        nTables += nMoeL * (1 + 2 * moeCfg.experts);
        totalW += nTables * 16;
      }
      wasmEngine = createWasmSimdEngine(totalW, Math.max(VOCAB, D, HID, moeCfg ? moeCfg.expHid : 0));
      if (wasmEngine) {
        mode = "wasm-simd128";
        if (!model.emb.streaming) wasmEngine.pinTable(model.emb);
        for (l = 0; l < L; l++) {
          wasmEngine.pinTable(model.wq[l]); wasmEngine.pinTable(model.wk[l]);
          wasmEngine.pinTable(model.wv[l]); wasmEngine.pinTable(model.wo[l]);
          if (model.f1[l]) { wasmEngine.pinTable(model.f1[l]); wasmEngine.pinTable(model.f2[l]); }
          if (moeL[l]) {
            /* WASM SIMD128 stays on the router and on every expert table */
            wasmEngine.pinTable(moeL[l].router);
            for (var ex2 = 0; ex2 < moeL[l].f1.length; ex2++) { wasmEngine.pinTable(moeL[l].f1[ex2]); wasmEngine.pinTable(moeL[l].f2[ex2]); }
          }
        }
        if (model.headW) wasmEngine.pinTable(model.headW);
        model._matvec = matvecSafe;
      } else {
        model._matvec = matvecSafe;
      }
    } else {
      model._matvec = matvecSafe;
    }

    var maskWords = new Uint32Array((HID + 31) >> 5);
    var moeMask = moeCfg ? new Uint32Array((moeCfg.expHid + 31) >> 5) : null;
    var useBitSparse = opts.bitSparse !== false && !opts.ternary;
    /* flash neuron bundles: dense layers only, int8 path only (not ternary, not the WASM tables: it reads its own copy) */
    var flash = null;
    if (opts.flashFfn && !opts.ternary) {
      flash = [];
      for (l = 0; l < L; l++) {
        flash.push(model.f1[l] ? buildFlashNeuronBundle(model.f1[l], model.f2[l]) : null);
        if (flash[l]) { flash[l].host = model; flash[l].f1 = model.f1[l]; flash[l].f2 = model.f2[l]; flash[l].relu2 = !!model.relu2; }
      }
    }
    /* Prefer model.setTokenizer / opts.tokenizer; Roy3Model._encode/_decode handle both. */
    if (opts.tokenizer && model.setTokenizer) model.setTokenizer(opts.tokenizer);
    var subword = opts.tokenizer || model.tokenizer || null;

    function storeKVDim(dst, dstOff, src, dim) {
      var big = 0.0, i, v;
      for (i = 0; i < dim; i++) { v = src[i] < 0 ? -src[i] : src[i]; if (v > big) big = v; }
      if (big < 1e-20) big = 1e-20;
      var k = 127.0 / big;
      for (i = 0; i < dim; i++) { v = src[i] * k; dst[dstOff + i] = (v < 0 ? v - 0.5 : v + 0.5) | 0; }
      return big / 127.0;
    }

    function applyRoPEHeads(vec, nHeads, p) {
      var half = HD >> 1, base = p * half, h, i, ho, a, b, c, s;
      for (h = 0; h < nHeads; h++) {
        ho = h * HD;
        for (i = 0; i < half; i++) {
          c = model.ropeCos[base + i]; s = model.ropeSin[base + i];
          a = vec[ho + 2 * i]; b = vec[ho + 2 * i + 1];
          vec[ho + 2 * i] = a * c - b * s; vec[ho + 2 * i + 1] = a * s + b * c;
        }
      }
    }

    /* Upgraded step: trainLoops parity + streamEmb safety + Speedup #1/#2/#4/#5/#7 */
    var origEmbedInto = model._embedInto ? model._embedInto.bind(model) : null;

    model.step = function (tok, p, needLogits) {
      if (p >= this._kvCap && this._ensureKvCapacity) this._ensureKvCapacity(p + 1);
      else if (p + 1 > (this._kvHighWater || 0)) this._kvHighWater = p + 1;
      var i, j, l, h, pass;
      var nLoops = this.inferenceLoops || this.trainLoops || 1;
      var nRun = (this._passLimit > 0 && this._passLimit < nLoops) ? this._passLimit : nLoops;
      var lx = this.loopx, smelt = !!(lx && lx.to > 0), vsc;
      this._prevTok = this._lastTok || 0;
      this._lastTok = tok;
      if (this._pointerCopy) this._pointerCopyTrack(tok, p);
      if (origEmbedInto) {
        origEmbedInto(tok, p, this.bx);
      } else {
        var eBase = tok * D, es = this.emb.scale[tok];
        if (this.useRoPE) {
          for (i = 0; i < D; i++) this.bx[i] = this.emb.w[eBase + i] * es;
        } else {
          var pBase = p * D, ps = this.pos.scale[p];
          for (i = 0; i < D; i++) this.bx[i] = this.emb.w[eBase + i] * es + this.pos.w[pBase + i] * ps;
        }
      }

      for (pass = 0; pass < nRun; pass++) {
        vsc = lx ? lx.scales[pass] : 1;
        for (l = 0; l < L; l++) {
          if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
          if (this._layerHook) this._layerHook(pass, l, p, this.bx);
          var vl = pass * L + l;
          this._norm(this.bx, this.g1[l], this.bh);
          this._matvec(this.wk[l], this.bh, this.bt);
          if (this.useRoPE) applyRoPEHeads(this.bt, kvHeads, p);
          this.ks[vl][p] = storeKVDim(this.kc[vl], p * kvDim, this.bt, kvDim);

          this._matvec(this.wv[l], this.bh, this.bt);
          this.vs[vl][p] = storeKVDim(this.vc[vl], p * kvDim, this.bt, kvDim);

          this._matvec(this.wq[l], this.bh, this.bq);
          if (this.useRoPE) applyRoPEHeads(this.bq, H, p);

          var kcl = this.kc[vl], vcl = this.vc[vl], ksl = this.ks[vl], vsl = this.vs[vl];
          if (this._nmSealed) this._nmSealed[vl * this._nmMaxBlocks + ((p / this._nmCfg.blockSize) | 0)] = 0;
          var useNm = !!(this._nmCfg && p >= this._nmMinPosTrigger);
          if (useNm) this._nmEnsureSealed(vl, p);
          for (h = 0; h < H; h++) {
            var qOff = h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
            if (useNm) {
              var nmMask = this._nmSelectBlocks(vl, p, this.bq, qOff, kvOff);
              var bsSz = this._nmCfg.blockSize, nb = ((p / bsSz) | 0) + 1, bi, jStart, jEnd;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  var kpN = j * kvDim + kvOff, sN = 0.0;
                  for (i = 0; i < HD; i++) sN += this.bq[qOff + i] * kcl[kpN + i];
                  sN = (sN * ksl[j]) / this.attDiv;
                  this.bs[j] = sN;
                  if (sN > big) big = sN;
                }
              }
              var sumN = 0.0;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  var diffN = this.bs[j] - big;
                  this.bs[j] = diffN < -60 ? 0.0 : Math.exp(diffN);
                  sumN += this.bs[j];
                }
              }
              var invSumN = 1.0 / sumN;
              for (i = 0; i < HD; i++) this.ba[qOff + i] = 0.0;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  if (this.bs[j] === 0.0) continue;
                  var vpN = j * kvDim + kvOff, wgtN = this.bs[j] * vsl[j] * invSumN;
                  for (i = 0; i < HD; i++) this.ba[qOff + i] += wgtN * vcl[vpN + i];
                }
              }
              continue;
            }
            for (j = 0; j <= p; j++) {
              var kp = j * kvDim + kvOff, s = 0.0;
              for (i = 0; i < HD; i++) s += this.bq[qOff + i] * kcl[kp + i];
              s = (s * ksl[j]) / this.attDiv;
              this.bs[j] = s;
              if (s > big) big = s;
            }
            var sum = 0.0;
            for (j = 0; j <= p; j++) {
              var diff = this.bs[j] - big;
              this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
              sum += this.bs[j];
            }
            var invSum = 1.0 / sum;
            for (i = 0; i < HD; i++) this.ba[qOff + i] = 0.0;
            for (j = 0; j <= p; j++) {
              if (this.bs[j] === 0.0) continue;
              var vp = j * kvDim + kvOff, wgt = this.bs[j] * vsl[j] * invSum;
              for (i = 0; i < HD; i++) this.ba[qOff + i] += wgt * vcl[vp + i];
            }
          }
          this._matvec(this.wo[l], this.ba, this.bt);
          if (vsc !== 1) for (i = 0; i < D; i++) this.bt[i] *= vsc;
          for (i = 0; i < D; i++) this.bx[i] += this.bt[i];

          this._norm(this.bx, this.g2[l], this.bh);
          if (moeCfg && moeL[l]) {
            /* MoE layer: the dense f1 / f2 hooks below do not exist here. Route with the router table, then run only the picked
               experts through the same kernels (WASM SIMD128 or ternary via _matvec, bit-sparse ReLU on the expert hidden). */
            var ml = moeL[l], EHt = moeCfg.expHid, kk, ee, gg;
            this._moeRoute(l);
            for (i = 0; i < D; i++) this.bt[i] = 0.0;
            for (kk = 0; kk < moeCfg.topK; kk++) {
              ee = this._selIdx[kk]; gg = this._selG[kk];
              this._matvec(ml.f1[ee], this.bh, this.bmE);
              if (useBitSparse) {
                var liveE = reluToBitmask(this.bmE, EHt, moeMask);
                if (liveE < (EHt >> 1)) matvecBitSparse(ml.f2[ee], this.bmE, moeMask, this.btE, this);
                else this._matvec(ml.f2[ee], this.bmE, this.btE);
              } else {
                for (i = 0; i < EHt; i++) if (this.bmE[i] < 0) this.bmE[i] = 0;
                this._matvec(ml.f2[ee], this.bmE, this.btE);
              }
              for (i = 0; i < D; i++) this.bt[i] += gg * this.btE[i];
            }
          } else if (flash && flash[l] && !(this.f1[l] && this.f1[l].lora) && !(this.f2[l] && this.f2[l].lora)) {
            runFlashBundledFFN(flash[l], this.bh, this.bt);
          } else {
            this._matvec(this.f1[l], this.bh, this.bm);
            if (useBitSparse) {
              var live = reluToBitmask(this.bm, HID, maskWords, this.relu2);
              if (this.engram && l <= 1) this._engramAdd(l);
              if (live < (HID >> 1)) matvecBitSparse(this.f2[l], this.bm, maskWords, this.bt, this);
              else this._matvec(this.f2[l], this.bm, this.bt);
            } else {
              for (i = 0; i < HID; i++) {
                if (this.bm[i] < 0) this.bm[i] = 0;
                else if (this.relu2) this.bm[i] = this.bm[i] * this.bm[i];
              }
              if (this.engram && l <= 1) this._engramAdd(l);
              this._matvec(this.f2[l], this.bm, this.bt);
            }
          }
          if (vsc !== 1) for (i = 0; i < D; i++) this.bt[i] *= vsc;
          for (i = 0; i < D; i++) this.bx[i] += this.bt[i];
        }
      }
      if (nRun < nLoops) this._fillSkippedKV(p, nRun);

      if (needLogits === false) return;
      this._norm(this.bx, this.gf, this.bh);
      if (needLogits !== "headsOnly") {
        if (this.emb.streaming) {
          for (var r = 0; r < this.emb.rows; r++) {
            var row = this.emb.row(r), acc = 0.0;
            for (i = 0; i < D; i++) acc += row.w[i] * this.bh[i];
            this.score[r] = acc * row.scale;
          }
        } else {
          this._matvec(this.emb, this.bh, this.score);
        }
        if (this._pointerCopy) this._pointerCopyApply(p);
      }
      if (this.headW) {
        this._matvec(this.headW, this.bh, this.headOut);
        for (i = 0; i < this.NHEADS; i++) this.headOut[i] += this.headB[i];
      }
    };

    model.prime = function (text) {
      var ctxNow = this.CTX | 0;
      var toks = this._encode ? this._encode(text) : (subword ? subword.encode(text) : T3.encodeTokens(text, this.VOCAB));
      var p = this.kvPrefixLen, i;
      for (i = 0; i < toks.length && p < ctxNow - 2; i++, p++) this.step(toks[i], p, false);
      this.kvPrefixLen = p;
      return p;
    };

    model.thinkWithMargin = function (input, maxChars) {
      var ctxNow = this.CTX | 0;
      var toks = this._encode ? this._encode(input) : (subword ? subword.encode(input) : T3.encodeTokens(input, this.VOCAB));
      var p = this.kvPrefixLen, i;
      this._passLimit = 0;   /* the prompt always runs every pass (its banks are what later tokens read) */
      for (i = 0; i < toks.length && p < ctxNow - 2; i++, p++) this.step(toks[i], p, false);
      this.step(1, p++, maxChars === 0 ? "headsOnly" : true);

      var headsRaw = [], headsProb = [];
      for (i = 0; i < this.NHEADS; i++) {
        var hv = this.headOut[i];
        headsRaw.push(hv);
        headsProb.push(1.0 / (1.0 + Math.exp(-Math.max(-30, Math.min(30, hv)))));
      }
      var outToks = [], minMargin = 1e9, sumMargin = 0, steps = 0;
      var limit = Math.min(ctxNow, p + (maxChars === undefined ? 32 : maxChars));
      var useRng = typeof this._rng === "function";
      for (; p < limit; p++) {
        var best = 0, second = 1, sc = this.score;
        if (sc[1] > sc[0]) { best = 1; second = 0; }
        for (i = 2; i < VOCAB; i++) {
          var s = sc[i];
          if (s > sc[best]) { second = best; best = i; }
          else if (s > sc[second]) { second = i; }
        }
        /* Optional seed-jitter: occasionally pick second-best when margins are tiny. */
        if (useRng && (sc[best] - sc[second]) < 0.35 && this._rng() < 0.15) best = second;
        var margin = sc[best] - sc[second];
        if (this._uncertainty) this._uncertainty.lastMargin = margin;
        if (margin < minMargin) minMargin = margin;
        sumMargin += margin; steps++;
        if (best <= 1) break;
        outToks.push(best);
        if (this._passHook) this._passLimit = this._passHook(this._uncertainty, p) | 0;
        this.step(best, p, true);
      }
      this._passLimit = 0;
      return {
        text: this._decode ? this._decode(outToks) : (subword ? subword.decode(outToks) : T3.decodeTokens(outToks, VOCAB)),
        minMargin: steps ? minMargin : 0, avgMargin: steps ? sumMargin / steps : 0,
        steps: steps, headsRaw: headsRaw, headsProb: headsProb
      };
    };

    /* Turbo 4-lane batched weight dispatch (WASM SIMD128 b4 / Ternary Batch4 / Blocked4 + LoRA) */
    var maskWords4 = [
      new Uint32Array((HID + 31) >> 5),
      new Uint32Array((HID + 31) >> 5),
      new Uint32Array((HID + 31) >> 5),
      new Uint32Array((HID + 31) >> 5)
    ];
    var maskUnion = new Uint32Array((HID + 31) >> 5);

    function matvecBatch4Safe(t, xs, ys, B) {
      var bi;
      if (t && t.streaming) {
        for (bi = 0; bi < B; bi++) matvecSafe(t, xs[bi], ys[bi]);
        return;
      }
      if (t && t._tmac) {
        for (bi = 0; bi < B; bi++) matvecTmacLut(t._tmac, xs[bi], ys[bi]);
      } else if (t && t._tt) {
        matvecTernaryBatch4(t._tt, xs, ys, B);
      } else if (wasmEngine && t && t._wasm !== undefined) {
        var xArr = [xs[0], B > 1 ? xs[1] : null, B > 2 ? xs[2] : null, B > 3 ? xs[3] : null];
        var yArr = [ys[0], B > 1 ? ys[1] : null, B > 2 ? ys[2] : null, B > 3 ? ys[3] : null];
        wasmEngine.matvecBatch4(t, xArr, yArr);
      } else {
        matvecBatch4(
          t,
          xs[0], B > 1 ? xs[1] : null, B > 2 ? xs[2] : null, B > 3 ? xs[3] : null,
          ys[0], B > 1 ? ys[1] : null, B > 2 ? ys[2] : null, B > 3 ? ys[3] : null
        );
      }
      if (t && t.lora && model._loraAdd) {
        for (bi = 0; bi < B; bi++) model._loraAdd(t.lora, xs[bi], ys[bi], t.cols, t.rows);
      }
    }

    /* Turbo stepBatch4: evaluates 2..4 causal tokens in ONE WASM SIMD128 / Ternary / BitSparse weight sweep! */
    model.stepBatch4 = function (batchToks, startPos, needLogits) {
      var B = Math.min(4, batchToks ? batchToks.length : 0);
      if (B <= 0) return { count: 0, scores: [], heads: [] };
      var p0 = startPos | 0;
      if (p0 + B > this._kvCap && this._ensureKvCapacity) this._ensureKvCapacity(p0 + B);
      else if (p0 + B > (this._kvHighWater || 0)) this._kvHighWater = p0 + B;
      this._ensureBatch4Scratch();
      var t, i, j, l, h, pass, p, tok;

      if (B === 1 || this._layerHook || this._pointerCopy || this.engram || moeCfg || flash) {
        for (t = 0; t < B; t++) {
          this.step(batchToks[t], p0 + t, needLogits);
          if (needLogits !== false && needLogits !== "headsOnly") this._b4ScoreViews[t].set(this.score);
          if (needLogits !== false && this.NHEADS > 0) this._b4HeadViews[t].set(this.headOut);
        }
        return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };
      }

      var nLoops = this.inferenceLoops || this.trainLoops || 1;
      var nRun = (this._passLimit > 0 && this._passLimit < nLoops) ? this._passLimit : nLoops;
      var lx = this.loopx, smelt = !!(lx && lx.to > 0), vsc;

      var X = this._b4X, Hbuf = this._b4H, Q = this._b4Q, A = this._b4A, Tbuf = this._b4T, KV = this._b4KV, M = this._b4M;
      var xV = [X.subarray(0, D), X.subarray(D, 2 * D), X.subarray(2 * D, 3 * D), X.subarray(3 * D, 4 * D)];
      var hV = [Hbuf.subarray(0, D), Hbuf.subarray(D, 2 * D), Hbuf.subarray(2 * D, 3 * D), Hbuf.subarray(3 * D, 4 * D)];
      var qV = [Q.subarray(0, D), Q.subarray(D, 2 * D), Q.subarray(2 * D, 3 * D), Q.subarray(3 * D, 4 * D)];
      var aV = [A.subarray(0, D), A.subarray(D, 2 * D), A.subarray(2 * D, 3 * D), A.subarray(3 * D, 4 * D)];
      var tV = [Tbuf.subarray(0, D), Tbuf.subarray(D, 2 * D), Tbuf.subarray(2 * D, 3 * D), Tbuf.subarray(3 * D, 4 * D)];
      var kvV = [KV.subarray(0, kvDim), KV.subarray(kvDim, 2 * kvDim), KV.subarray(2 * kvDim, 3 * kvDim), KV.subarray(3 * kvDim, 4 * kvDim)];
      var mV = [M.subarray(0, HID), M.subarray(HID, 2 * HID), M.subarray(2 * HID, 3 * HID), M.subarray(3 * HID, 4 * HID)];

      for (t = 0; t < B; t++) {
        tok = batchToks[t];
        p = p0 + t;
        this._prevTok = this._lastTok || 0;
        this._lastTok = tok;
        if (origEmbedInto) origEmbedInto(tok, p, xV[t]);
        else this._embedInto(tok, p, xV[t]);
      }

      for (pass = 0; pass < nRun; pass++) {
        vsc = lx ? lx.scales[pass] : 1;
        for (l = 0; l < L; l++) {
          if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
          var vl = pass * L + l;
          for (t = 0; t < B; t++) this._norm(xV[t], this.g1[l], hV[t]);

          matvecBatch4Safe(this.wk[l], hV, kvV, B);
          for (t = 0; t < B; t++) {
            p = p0 + t;
            if (this.useRoPE) applyRoPEHeads(kvV[t], kvHeads, p);
            this.ks[vl][p] = storeKVDim(this.kc[vl], p * kvDim, kvV[t], kvDim);
            if (this._nmSealed) this._nmSealed[vl * this._nmMaxBlocks + ((p / this._nmCfg.blockSize) | 0)] = 0;
          }

          matvecBatch4Safe(this.wv[l], hV, kvV, B);
          for (t = 0; t < B; t++) {
            p = p0 + t;
            this.vs[vl][p] = storeKVDim(this.vc[vl], p * kvDim, kvV[t], kvDim);
          }

          matvecBatch4Safe(this.wq[l], hV, qV, B);
          if (this.useRoPE) {
            for (t = 0; t < B; t++) applyRoPEHeads(qV[t], H, p0 + t);
          }

          var kcl = this.kc[vl], vcl = this.vc[vl], ksl = this.ks[vl], vsl = this.vs[vl];
          for (t = 0; t < B; t++) {
            p = p0 + t;
            var qt = qV[t], at = aV[t];
            var useNm = !!(this._nmCfg && p >= this._nmMinPosTrigger);
            if (useNm) this._nmEnsureSealed(vl, p);
            for (h = 0; h < H; h++) {
              var qOff = h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
              if (useNm) {
                var nmMask = this._nmSelectBlocks(vl, p, qt, qOff, kvOff);
                var bsSz = this._nmCfg.blockSize, nb = ((p / bsSz) | 0) + 1, bi2, jStart, jEnd;
                for (bi2 = 0; bi2 < nb; bi2++) {
                  if (!nmMask[bi2]) continue;
                  jStart = bi2 * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                  for (j = jStart; j <= jEnd; j++) {
                    var kpN = j * kvDim + kvOff, sN = 0.0;
                    for (i = 0; i < HD; i++) sN += qt[qOff + i] * kcl[kpN + i];
                    sN = (sN * ksl[j]) / this.attDiv;
                    this.bs[j] = sN;
                    if (sN > big) big = sN;
                  }
                }
                var sumN = 0.0;
                for (bi2 = 0; bi2 < nb; bi2++) {
                  if (!nmMask[bi2]) continue;
                  jStart = bi2 * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                  for (j = jStart; j <= jEnd; j++) {
                    var diffN = this.bs[j] - big;
                    this.bs[j] = diffN < -60 ? 0.0 : Math.exp(diffN);
                    sumN += this.bs[j];
                  }
                }
                var invSumN = 1.0 / sumN;
                for (i = 0; i < HD; i++) at[qOff + i] = 0.0;
                for (bi2 = 0; bi2 < nb; bi2++) {
                  if (!nmMask[bi2]) continue;
                  jStart = bi2 * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                  for (j = jStart; j <= jEnd; j++) {
                    if (this.bs[j] === 0.0) continue;
                    var vpN = j * kvDim + kvOff, wgtN = this.bs[j] * vsl[j] * invSumN;
                    for (i = 0; i < HD; i++) at[qOff + i] += wgtN * vcl[vpN + i];
                  }
                }
                continue;
              }
              for (j = 0; j <= p; j++) {
                var kp = j * kvDim + kvOff, s = 0.0;
                for (i = 0; i < HD; i++) s += qt[qOff + i] * kcl[kp + i];
                s = (s * ksl[j]) / this.attDiv;
                this.bs[j] = s;
                if (s > big) big = s;
              }
              var sum = 0.0;
              for (j = 0; j <= p; j++) {
                var diff = this.bs[j] - big;
                this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
                sum += this.bs[j];
              }
              var invSum = 1.0 / sum;
              for (i = 0; i < HD; i++) at[qOff + i] = 0.0;
              for (j = 0; j <= p; j++) {
                if (this.bs[j] === 0.0) continue;
                var vp = j * kvDim + kvOff, wgt = this.bs[j] * vsl[j] * invSum;
                for (i = 0; i < HD; i++) at[qOff + i] += wgt * vcl[vp + i];
              }
            }
          }

          matvecBatch4Safe(this.wo[l], aV, tV, B);
          for (t = 0; t < B; t++) {
            for (i = 0; i < D; i++) xV[t][i] += (vsc !== 1 ? tV[t][i] * vsc : tV[t][i]);
            this._norm(xV[t], this.g2[l], hV[t]);
          }

          matvecBatch4Safe(this.f1[l], hV, mV, B);
          if (useBitSparse && !wasmEngine) {
            /* In pure-ES5 mode, bit-sparse union skips dead columns with exact Float64 parity;
               when WASM SIMD128 b4 is active, dense SIMD b4 is faster and preserves exact Float32 SIMD parity! */
            var nW = maskUnion.length, wi, unionLive = 0;
            for (wi = 0; wi < nW; wi++) maskUnion[wi] = 0;
            for (t = 0; t < B; t++) {
              reluToBitmask(mV[t], HID, maskWords4[t], this.relu2);
              for (wi = 0; wi < nW; wi++) maskUnion[wi] = (maskUnion[wi] | maskWords4[t][wi]) >>> 0;
            }
            for (wi = 0; wi < nW; wi++) {
              var mw = maskUnion[wi];
              while (mw !== 0) { unionLive++; mw = (mw & (mw - 1)) >>> 0; }
            }
            if (unionLive < (HID >> 1)) matvecBitSparseBatch4(this.f2[l], mV, maskUnion, tV, B, this);
            else matvecBatch4Safe(this.f2[l], mV, tV, B);
          } else {
            for (t = 0; t < B; t++) {
              for (i = 0; i < HID; i++) {
                if (mV[t][i] < 0) mV[t][i] = 0;
                else if (this.relu2) mV[t][i] = mV[t][i] * mV[t][i];
              }
            }
            matvecBatch4Safe(this.f2[l], mV, tV, B);
          }

          for (t = 0; t < B; t++) {
            for (i = 0; i < D; i++) xV[t][i] += (vsc !== 1 ? tV[t][i] * vsc : tV[t][i]);
          }
        }
      }

      if (nRun < nLoops) {
        for (t = 0; t < B; t++) this._fillSkippedKV(p0 + t, nRun);
      }

      this.bx.set(xV[B - 1]);
      if (needLogits === false) return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };

      for (t = 0; t < B; t++) this._norm(xV[t], this.gf, hV[t]);
      this.bh.set(hV[B - 1]);

      if (needLogits !== "headsOnly") {
        matvecBatch4Safe(this.emb, hV, this._b4ScoreViews, B);
        this.score.set(this._b4ScoreViews[B - 1]);
      }
      if (this.headW) {
        matvecBatch4Safe(this.headW, hV, this._b4HeadViews, B);
        for (t = 0; t < B; t++) {
          var hv = this._b4HeadViews[t];
          for (i = 0; i < this.NHEADS; i++) hv[i] += this.headB[i];
        }
        this.headOut.set(this._b4HeadViews[B - 1]);
      }
      return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };
    };

    /* Compact GQA KV3G export/import (up to 4x smaller cartridge snapshots!).
       Serializes totalKV = L * trainLoops virtual banks. When trainLoops === 1, ly === L. */
    model.exportKVCache = function (seqLen) {
      var ctxNow = this.CTX | 0;
      seqLen = Math.max(0, Math.min(seqLen | 0, ctxNow));
      var nKV = L * (this.inferenceLoops || this.trainLoops || 1);
      var perToken = 4 + kvDim, buf = new ArrayBuffer(14 + nKV * seqLen * 2 * perToken), view = new DataView(buf), off = 14, t;
      view.setUint8(0, 75); view.setUint8(1, 86); view.setUint8(2, 51); view.setUint8(3, 71); /* "KV3G" */
      view.setUint16(4, kvDim, true); view.setUint16(6, nKV, true); view.setUint16(8, kvHeads, true); view.setUint32(10, seqLen, true);
      for (l = 0; l < nKV; l++) {
        for (t = 0; t < seqLen; t++) {
          view.setFloat32(off, this.ks[l][t], true); off += 4;
          new Int8Array(buf, off, kvDim).set(this.kc[l].subarray(t * kvDim, (t + 1) * kvDim)); off += kvDim;
          view.setFloat32(off, this.vs[l][t], true); off += 4;
          new Int8Array(buf, off, kvDim).set(this.vc[l].subarray(t * kvDim, (t + 1) * kvDim)); off += kvDim;
        }
      }
      return new Uint8Array(buf);
    };

    model.importKVCache = function (u8) {
      var ab = u8.buffer ? u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) : u8;
      var view = new DataView(ab);
      if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== "KV3G") {
        throw new Error("Expected KV3G cache");
      }
      var kd = view.getUint16(4, true), ly = view.getUint16(6, true), kh = view.getUint16(8, true), len = view.getUint32(10, true);
      var nKV = L * (this.inferenceLoops || this.trainLoops || 1);
      if (kd !== kvDim || (ly !== nKV && ly !== L) || kh !== kvHeads) throw new Error("KV3G shape mismatch");
      if (len > this._kvCap && this._ensureKvCapacity) this._ensureKvCapacity(len);
      else if (len > (this._kvHighWater || 0)) this._kvHighWater = len;
      var off = 14, t;
      for (l = 0; l < ly; l++) {
        for (t = 0; t < len; t++) {
          this.ks[l][t] = view.getFloat32(off, true); off += 4;
          this.kc[l].set(new Int8Array(ab, off, kvDim), t * kvDim); off += kvDim;
          this.vs[l][t] = view.getFloat32(off, true); off += 4;
          this.vc[l].set(new Int8Array(ab, off, kvDim), t * kvDim); off += kvDim;
        }
      }
      this.kvPrefixLen = len;
      return len;
    };

    model._turbo = {
      mode: mode, tmac: tmacEngine(), kvHeads: kvHeads, kvDim: kvDim, bitSparse: useBitSparse, subword: !!subword, totalKV: totalKV,
      moe: !!moeCfg, flash: !!flash, flashBundles: flash,
      batch4Simd: !!(wasmEngine && wasmEngine.hasTrueBatch4Simd),
      pinHeadTable: function (ht) {
        if (wasmEngine && ht && !ht._wasm) wasmEngine.pinTable(ht);
      },
      /* Called from Roy3Model.resizeContext / _ensureKvCapacity after JS KV banks are reallocated. */
      onResizeContext: function (newCtx, physCap) {
        /* Keep closed-over CTX and kvCap in sync after Roy3Model.resizeContext. */
        CTX = newCtx | 0;
        kvCap = (physCap || model._kvCap || CTX) | 0;
        var vl;
        for (vl = 0; vl < totalKV; vl++) {
          if (!model.kc[vl] || model.kc[vl].length !== kvCap * kvDim) {
            model.kc[vl] = new Int8Array(kvCap * kvDim);
            model.vc[vl] = new Int8Array(kvCap * kvDim);
            model.ks[vl] = new Float32Array(kvCap);
            model.vs[vl] = new Float32Array(kvCap);
          }
        }
      },
      onResizeLoops: function (newLoops) {
        totalKV = L * (newLoops | 0);
        model._turbo.totalKV = totalKV;
        var capNow = (model._kvCap || kvCap || CTX) | 0;
        var vl;
        for (vl = 0; vl < totalKV; vl++) {
          if (!model.kc[vl] || model.kc[vl].length !== capNow * kvDim) {
            model.kc[vl] = new Int8Array(capNow * kvDim);
            model.vc[vl] = new Int8Array(capNow * kvDim);
          }
          if (!model.ks[vl] || model.ks[vl].length !== capNow) {
            model.ks[vl] = new Float32Array(capNow);
            model.vs[vl] = new Float32Array(capNow);
          }
        }
      }
    };
    return model._turbo;
  }

  var API = {
    ctz32: ctz32,
    matvecBlocked4: matvecBlocked4,
    matvecBatch4: matvecBatch4,
    reluToBitmask: reluToBitmask,
    matvecBitSparse: matvecBitSparse,
    matvecBitSparseBatch4: matvecBitSparseBatch4,
    packTmacTable: packTmacTable,
    matvecTmacLut: matvecTmacLut,
    buildSimdWasmBytes: buildSimdWasmBytes,
    buildBatch4SimdWasmBytes: buildBatch4SimdWasmBytes,
    createWasmSimdEngine: createWasmSimdEngine,
    packTernaryTable: packTernaryTable,
    matvecTernary: matvecTernary,
    matvecTernaryBatch4: matvecTernaryBatch4,
    buildFlashNeuronBundle: buildFlashNeuronBundle,
    runFlashBundledFFN: runFlashBundledFFN,
    install: install
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTurbo = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
