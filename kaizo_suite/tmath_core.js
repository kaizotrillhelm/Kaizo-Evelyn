/*
 * tmath_core.js — Engine 1 (Universal JS / Dynamic WASM Emitter / WebGPU WGSL)
 * Bit-exact mirror of tmath_core.c + In-Memory WASM Four-Russians JIT Compiler
 * + Hardware Texture-Sampler LUT WGSL Generator + Zero-Backprop Trainer + tzip.
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');
  var os = IS_NODE ? require('os') : null;

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function makeRng(seed) {
    var s = (seed >>> 0) || 0x9E3779B9;
    return function () {
      s ^= (s << 13) >>> 0; s ^= (s >>> 17) >>> 0; s ^= (s << 5) >>> 0;
      return s >>> 0;
    };
  }

  function popcnt32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  function crc32Bytes(buf) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (var b = 0; b < 8; b++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return (~crc) >>> 0;
  }

  /* =========================================================================
   * 0. MODULE 0: 5-TIER ADAPTIVE HARDWARE-PROBING DISPATCHER
   * ========================================================================= */
  function probeHost() {
    var info = {
      env: IS_NODE ? 'node_native' : 'browser',
      cores: 4, ramMb: 4096,
      hasWebGPU: false, hasWasm: (typeof WebAssembly === 'object'),
      hasWasmSimd: false, hasSharedMem: (typeof SharedArrayBuffer !== 'undefined'),
      selectedTier: 4, tierLabel: 'Tier 4: Pure JS TypedArray LUT'
    };
    if (IS_NODE && os) {
      info.cores = os.cpus().length || 4;
      info.ramMb = Math.floor(os.totalmem() / (1024 * 1024));
    } else if (typeof navigator !== 'undefined') {
      info.cores = navigator.hardwareConcurrency || 4;
      info.ramMb = (navigator.deviceMemory || 4) * 1024;
      info.hasWebGPU = !!navigator.gpu;
    }
    /* Probe WASM SIMD128 with minimal 41-byte v128 validation probe */
    if (info.hasWasm && typeof WebAssembly.validate === 'function') {
      var simdProbe = new Uint8Array([
        0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11
      ]);
      info.hasWasmSimd = WebAssembly.validate(simdProbe);
    }
    if (info.hasWebGPU) { info.selectedTier = 2; info.tierLabel = 'Tier 2: WebGPU Compute / Texture-LUT'; }
    else if (info.hasWasmSimd) { info.selectedTier = 3; info.tierLabel = 'Tier 3: Dynamic WASM SIMD128 + Workers'; }
    else if (info.ramMb <= 512) { info.selectedTier = 5; info.tierLabel = 'Tier 5: Ultra-Constrained 5-Trit Base-3 Banked'; }
    return info;
  }

  /* =========================================================================
   * 1. BASE-3 5-TRIT & 3-TRIT SIGN-SYMMETRY MIRROR FOLDING + .TBIN CODEC
   * ========================================================================= */
  function packMirrorK(weights, offset, k) {
    var idx = 0, pow3 = 1;
    for (var i = 0; i < k; i++) {
      var w = (offset + i < weights.length) ? weights[offset + i] : 0;
      idx += (w + 1) * pow3;
      pow3 *= 3;
    }
    var mid = (pow3 - 1) >> 1;
    return (idx >= mid) ? (idx - mid) : (0x80 | (mid - idx));
  }

  function buildMirrorLut(tile, k, lutOut, lutOffset) {
    var pow3 = (k === 5) ? 243 : (k === 4 ? 81 : 27);
    var mid = (pow3 - 1) >> 1;
    for (var f = 0; f <= mid; f++) {
      var idx = mid + f, sum = 0;
      for (var i = 0; i < k; i++) {
        var d = idx % 3;
        idx = (idx - d) / 3;
        if (d === 2) sum += tile[i];
        else if (d === 0) sum -= tile[i];
      }
      lutOut[lutOffset + f] = sum | 0;
    }
  }

  function TMatrix(rows, cols, seed, zeroPct) {
    this.rows = rows; this.cols = cols;
    this.g3 = Math.ceil(cols / 3);
    this.g5 = Math.ceil(cols / 5);
    this.words32 = Math.ceil(cols / 32);
    this.dense = new Int8Array(rows * cols);
    this.m3 = new Uint8Array(rows * this.g3);
    this.m5 = new Uint8Array(rows * this.g5);
    this.posMask = new Uint32Array(rows * this.words32);
    this.negMask = new Uint32Array(rows * this.words32);

    var rng = makeRng(seed || 0x12345678), zp = (zeroPct == null ? 45 : zeroPct);
    for (var r = 0; r < rows; r++) {
      var rOff = r * cols;
      for (var c = 0; c < cols; c++) {
        var w = 0;
        if ((rng() % 100) >= zp) w = (rng() & 1) ? 1 : -1;
        this.dense[rOff + c] = w;
        if (w === 1)  this.posMask[r * this.words32 + (c >> 5)] |= (1 << (c & 31));
        if (w === -1) this.negMask[r * this.words32 + (c >> 5)] |= (1 << (c & 31));
      }
      var rowSlice = this.dense.subarray(rOff, rOff + cols);
      for (var g3i = 0; g3i < this.g3; g3i++) this.m3[r * this.g3 + g3i] = packMirrorK(rowSlice, g3i * 3, 3);
      for (var g5i = 0; g5i < this.g5; g5i++) this.m5[r * this.g5 + g5i] = packMirrorK(rowSlice, g5i * 5, 5);
    }
  }

  /* Serialize to portable .tbin binary buffer */
  TMatrix.prototype.exportTbin = function () {
    var payload = this.m5;
    var buf = new Uint8Array(20 + payload.length);
    var dv = new DataView(buf.buffer);
    dv.setUint32(0, 0x4E494254, true); /* "TBIN" */
    dv.setUint16(4, 1, true);          /* version 1 */
    dv.setUint16(6, 3, true);          /* PACK_MIRROR_5W */
    dv.setUint32(8, this.rows, true);
    dv.setUint32(12, this.cols, true);
    dv.setUint32(16, crc32Bytes(payload), true);
    buf.set(payload, 20);
    return buf;
  };

  /* =========================================================================
   * 2. ALL TERNARY KERNELS (Reference, Mirrored-3/5 + Zero-Skip, SWAR POPCNT,
   *    Dynamic Activation-Stationary <-> Weight-Stationary Loop-Flip)
   * ========================================================================= */
  function gemvRef(mat, x, yOut) {
    var y = yOut || new Int32Array(mat.rows);
    for (var r = 0; r < mat.rows; r++) {
      var acc = 0, off = r * mat.cols;
      for (var c = 0; c < mat.cols; c++) {
        var w = mat.dense[off + c];
        if (w === 1) acc += x[c]; else if (w === -1) acc -= x[c];
      }
      y[r] = acc | 0;
    }
    return y;
  }

  function gemvMirrorLut(mat, k, x, yOut) {
    var y = yOut || new Int32Array(mat.rows);
    var groups = (k === 5) ? mat.g5 : mat.g3;
    var lutLen = (k === 5) ? 122 : 14;
    var packed = (k === 5) ? mat.m5 : mat.m3;
    var luts = new Int32Array(groups * lutLen);
    var alive = new Uint8Array(groups);
    var tile = new Int32Array(5);

    for (var g = 0; g < groups; g++) {
      var orM = 0;
      for (var i = 0; i < k; i++) {
        var v = (g * k + i < mat.cols) ? x[g * k + i] : 0;
        tile[i] = v; orM |= v;
      }
      if (orM !== 0) { alive[g] = 1; buildMirrorLut(tile, k, luts, g * lutLen); }
    }
    for (var r = 0; r < mat.rows; r++) {
      var acc = 0, pOff = r * groups;
      for (var g2 = 0; g2 < groups; g2++) {
        if (!alive[g2]) continue;
        var code = packed[pOff + g2];
        var val = luts[g2 * lutLen + (code & 0x7F)];
        var nm = -(code >>> 7);
        acc += (val ^ nm) - nm;
      }
      y[r] = acc | 0;
    }
    return y;
  }

  function gemvSwarPopcnt(mat, x, yOut) {
    var y = yOut || new Int32Array(mat.rows);
    var W = mat.words32;
    var mag = new Uint32Array(8 * W), sgn = new Uint32Array(W);
    for (var c = 0; c < mat.cols; c++) {
      var v = x[c] | 0;
      if (v === 0) continue;
      var w = c >> 5, bit = (1 << (c & 31)) >>> 0;
      if (v < 0) { sgn[w] |= bit; v = -v; }
      for (var p = 0; p < 8; p++) if ((v >>> p) & 1) mag[p * W + w] |= bit;
    }
    for (var r = 0; r < mat.rows; r++) {
      var acc = 0, rOff = r * W;
      for (var w2 = 0; w2 < W; w2++) {
        var pm = mat.posMask[rOff + w2], nm = mat.negMask[rOff + w2], sg = sgn[w2];
        var ep = ((pm & ~sg) | (nm & sg)) >>> 0;
        var en = ((nm & ~sg) | (pm & sg)) >>> 0;
        for (var p2 = 0; p2 < 8; p2++) {
          var mp = mag[p2 * W + w2];
          if (mp) acc += (popcnt32(mp & ep) - popcnt32(mp & en)) << p2;
        }
      }
      y[r] = acc | 0;
    }
    return y;
  }

  /* Dynamic Loop-Flip: B < 4 Activation-Stationary | B >= 4 Weight-Stationary */
  function gemmAdaptiveBatch(mat, batchN, Xflat, Yflat) {
    var Y = Yflat || new Int32Array(batchN * mat.rows);
    if (batchN < 4) {
      for (var b = 0; b < batchN; b++) {
        gemvMirrorLut(mat, 5, Xflat.subarray(b * mat.cols, (b + 1) * mat.cols),
                              Y.subarray(b * mat.rows, (b + 1) * mat.rows));
      }
      return Y;
    }
    var g5 = mat.g5, luts = new Int32Array(batchN * g5 * 122), tile = new Int32Array(5);
    for (var b1 = 0; b1 < batchN; b1++) {
      var xOff = b1 * mat.cols;
      for (var g = 0; g < g5; g++) {
        for (var i = 0; i < 5; i++) tile[i] = (g * 5 + i < mat.cols) ? Xflat[xOff + g * 5 + i] : 0;
        buildMirrorLut(tile, 5, luts, (b1 * g5 + g) * 122);
      }
    }
    for (var r = 0; r < mat.rows; r++) {
      var pOff = r * g5;
      for (var b2 = 0; b2 < batchN; b2++) {
        var acc = 0, bLutOff = b2 * g5 * 122;
        for (var g2 = 0; g2 < g5; g2++) {
          var code = mat.m5[pOff + g2];
          var val = luts[bLutOff + g2 * 122 + (code & 0x7F)];
          var nm = -(code >>> 7);
          acc += (val ^ nm) - nm;
        }
        Y[b2 * mat.rows + r] = acc | 0;
      }
    }
    return Y;
  }

  /* =========================================================================
   * 3. FOUR RUSSIANS CSE COMPILER + IN-MEMORY EXECUTABLE WASM BINARY EMITTER
   * ========================================================================= */
  function compileFourRussians(mat, maxTemps) {
    var rem = new Int8Array(mat.dense);
    var temps = [], ops = [], origNz = 0;
    for (var i = 0; i < rem.length; i++) if (rem[i] !== 0) origNz++;
    var lim = maxTemps || 256;

    for (var c = 0; c + 1 < mat.cols && temps.length + 2 <= lim; c += 2) {
      var same = 0, diff = 0;
      for (var r = 0; r < mat.rows; r++) {
        var wa = rem[r * mat.cols + c], wb = rem[r * mat.cols + c + 1];
        if (wa !== 0 && wb !== 0) { if (wa === wb) same++; else diff++; }
      }
      if (same >= 3) {
        var tid = temps.length; temps.push({ a: c, b: c + 1, op: 1 });
        for (var r1 = 0; r1 < mat.rows; r1++) {
          var wa1 = rem[r1 * mat.cols + c], wb1 = rem[r1 * mat.cols + c + 1];
          if (wa1 !== 0 && wa1 === wb1) {
            ops.push({ row: r1, idx: -(tid + 1), sign: wa1 });
            rem[r1 * mat.cols + c] = 0; rem[r1 * mat.cols + c + 1] = 0;
          }
        }
      }
      if (diff >= 3) {
        var tid2 = temps.length; temps.push({ a: c, b: c + 1, op: -1 });
        for (var r2 = 0; r2 < mat.rows; r2++) {
          var wa2 = rem[r2 * mat.cols + c], wb2 = rem[r2 * mat.cols + c + 1];
          if (wa2 !== 0 && wa2 === -wb2) {
            ops.push({ row: r2, idx: -(tid2 + 1), sign: wa2 });
            rem[r2 * mat.cols + c] = 0; rem[r2 * mat.cols + c + 1] = 0;
          }
        }
      }
    }
    for (var r3 = 0; r3 < mat.rows; r3++) {
      for (var c3 = 0; c3 < mat.cols; c3++) {
        var w3 = rem[r3 * mat.cols + c3];
        if (w3 !== 0) ops.push({ row: r3, idx: c3, sign: w3 });
      }
    }
    /* Group ops by row for straight-line WASM codegen */
    var byRow = [];
    for (var rr = 0; rr < mat.rows; rr++) byRow.push([]);
    for (var oi = 0; oi < ops.length; oi++) byRow[ops[oi].row].push(ops[oi]);
    return { rows: mat.rows, cols: mat.cols, temps: temps, ops: ops, byRow: byRow, origNz: origNz };
  }

  function execFourRussiansJS(prog, x, yOut) {
    var y = yOut || new Int32Array(prog.rows);
    y.fill(0);
    var tv = new Int32Array(prog.temps.length);
    for (var t = 0; t < prog.temps.length; t++) {
      var tp = prog.temps[t];
      tv[t] = (tp.op > 0) ? (x[tp.a] + x[tp.b]) : (x[tp.a] - x[tp.b]);
    }
    for (var i = 0; i < prog.ops.length; i++) {
      var o = prog.ops[i];
      var v = (o.idx < 0) ? tv[-(o.idx + 1)] : x[o.idx];
      y[o.row] = (y[o.row] + (o.sign > 0 ? v : -v)) | 0;
    }
    return y;
  }

  /* Emit REAL executable WebAssembly machine bytecode directly from Four Russians IR! */
  function uleb(out, n) {
    var v = n >>> 0;
    do { var b = v & 0x7F; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v);
  }
  function pushSec(mod, id, payload) { mod.push(id); uleb(mod, payload.length); for (var i = 0; i < payload.length; i++) mod.push(payload[i]); }

  function emitFourRussiansWasm(prog) {
    var body = [];
    /* Local declarations: temps.length i32 locals (locals 2 .. 2+temps-1) */
    if (prog.temps.length > 0) { body.push(1); uleb(body, prog.temps.length); body.push(0x7F); }
    else { body.push(0); }

    /* Compute hoisted common subexpressions once into WASM locals */
    for (var t = 0; t < prog.temps.length; t++) {
      var tp = prog.temps[t];
      body.push(0x20, 0x00, 0x28, 0x02); uleb(body, tp.a * 4); /* local.get 0; i32.load a*4 */
      body.push(0x20, 0x00, 0x28, 0x02); uleb(body, tp.b * 4); /* local.get 0; i32.load b*4 */
      body.push(tp.op > 0 ? 0x6A : 0x6B);                      /* i32.add / i32.sub */
      body.push(0x21); uleb(body, 2 + t);                      /* local.set temp */
    }
    /* Emit straight-line ADD/SUB per output neuron with zero loops or weight loads! */
    for (var r = 0; r < prog.rows; r++) {
      var rops = prog.byRow[r];
      body.push(0x20, 0x01); /* local.get 1 (outPtr) */
      body.push(0x41, 0x00); /* i32.const 0 */
      for (var k = 0; k < rops.length; k++) {
        var o = rops[k];
        if (o.idx < 0) { body.push(0x20); uleb(body, 2 + (-(o.idx + 1))); }
        else { body.push(0x20, 0x00, 0x28, 0x02); uleb(body, o.idx * 4); }
        body.push(o.sign > 0 ? 0x6A : 0x6B);
      }
      body.push(0x36, 0x02); uleb(body, r * 4); /* i32.store outPtr + r*4 */
    }
    body.push(0x0B); /* end */

    var mod = [0x00,0x61,0x73,0x6D,0x01,0x00,0x00,0x00];
    pushSec(mod, 1, [1, 0x60, 2, 0x7F, 0x7F, 0]);
    pushSec(mod, 2, [1, 3, 101,110,118, 3, 109,101,109, 0x02, 0x00, 1]); /* import env.mem */
    pushSec(mod, 3, [1, 0]);
    pushSec(mod, 7, [1, 3, 114,117,110, 0x00, 0]); /* export "run" */
    var codeSec = [1]; uleb(codeSec, body.length);
    for (var bi = 0; bi < body.length; bi++) codeSec.push(body[bi]);
    pushSec(mod, 10, codeSec);

    var bytes = new Uint8Array(mod);
    var mem = new WebAssembly.Memory({ initial: 2 });
    var inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { mem: mem } });
    return {
      wasmBytes: bytes.length,
      run: function (x, yOut) {
        var view = new Int32Array(mem.buffer);
        view.set(x, 0);
        inst.exports.run(0, prog.cols * 4);
        var out = yOut || new Int32Array(prog.rows);
        out.set(view.subarray(prog.cols, prog.cols + prog.rows));
        return out;
      }
    };
  }

  /* =========================================================================
   * 4. WEBGPU TEXTURE-SAMPLER LUT SHADER GENERATOR (Idea #2: TMU Hardware!)
   * ========================================================================= */
  function generateTextureLutWGSL(rows, g5) {
    return [
      '// Hardware Texture Mapping Unit (TMU) Sign-Mirrored 5-Trit LUT Inference Kernel',
      '@group(0) @binding(0) var wTex : texture_2d<u32>; // RGBA8Uint: 4 packed groups = 20 trits/texel!',
      '@group(0) @binding(1) var lutTex : texture_2d<i32>; // 122 x G5 half-size mirrored LUT texture',
      '@group(0) @binding(2) var<storage, read_write> outY : array<i32>;',
      '@compute @workgroup_size(64)',
      'fn main(@builtin(global_invocation_id) gid : vec3<u32>) {',
      '  let r = gid.x; if (r >= ' + rows + 'u) { return; }',
      '  var acc : i32 = 0;',
      '  let texCols = ' + Math.ceil(g5 / 4) + 'u;',
      '  for (var tx : u32 = 0u; tx < texCols; tx = tx + 1u) {',
      '    let packed4 = textureLoad(wTex, vec2<i32>(i32(tx), i32(r)), 0);',
      '    let baseG = tx * 4u;',
      '    for (var ch : u32 = 0u; ch < 4u; ch = ch + 1u) {',
      '      let g = baseG + ch; if (g >= ' + g5 + 'u) { break; }',
      '      let code = packed4[ch];',
      '      let v = textureLoad(lutTex, vec2<i32>(i32(code & 127u), i32(g)), 0).x;',
      '      let nm = -i32(code >> 7u);',
      '      acc = acc + ((v ^ nm) - nm);',
      '    }',
      '  }',
      '  outY[r] = acc;',
      '}'
    ].join('\n');
  }

  /* =========================================================================
   * 5. ZERO-BACKPROP EVOLUTIONARY + ZEROTH-ORDER (ZO-PERTURB) TRAINER
   * ========================================================================= */
  function evolveTernaryMicroBrain(dim, popSize, gens, seed) {
    var rng = makeRng(seed || 0x7777);
    var target = new Int8Array(dim);
    for (var i = 0; i < dim; i++) target[i] = (rng() % 3) - 1;
    var pop = [];
    for (var p = 0; p < popSize; p++) {
      var g = new Int8Array(dim);
      for (var d = 0; d < dim; d++) g[d] = (rng() % 3) - 1;
      pop.push(g);
    }
    var bestScore = 0, bestGen = 0;
    for (var gen = 0; gen < gens; gen++) {
      var bestIdx = 0; bestScore = -1;
      for (var p1 = 0; p1 < popSize; p1++) {
        var sc = 0, gp = pop[p1];
        for (var d1 = 0; d1 < dim; d1++) if (gp[d1] === target[d1]) sc++;
        if (sc > bestScore) { bestScore = sc; bestIdx = p1; }
      }
      bestGen = gen;
      if (bestScore === dim) break;
      var champ = new Int8Array(pop[bestIdx]);
      pop[0] = champ;
      for (var p2 = 1; p2 < popSize; p2++) {
        var child = new Int8Array(champ);
        var muts = 1 + (rng() % 4);
        for (var m = 0; m < muts; m++) child[rng() % dim] = (rng() % 3) - 1;
        pop[p2] = child;
      }
    }
    return { dim: dim, matched: bestScore, generations: bestGen + 1, shadowFloatBytes: 0 };
  }

  /* Zeroth-Order Forward-Only Fine-Tuner (adapts ternary weights using ONLY forward loss!) */
  function zoPerturbTrain(wTernary, evalLossFn, steps, seed) {
    var rng = makeRng(seed || 0x5150);
    var bestLoss = evalLossFn(wTernary);
    var flipsAccepted = 0;
    for (var s = 0; s < steps; s++) {
      var idx = rng() % wTernary.length;
      var oldW = wTernary[idx];
      var candW = ((oldW + 2 + (rng() & 1)) % 3) - 1; /* Different trit in {-1,0,+1} */
      wTernary[idx] = candW;
      var newLoss = evalLossFn(wTernary);
      if (newLoss < bestLoss) { bestLoss = newLoss; flipsAccepted++; }
      else { wTernary[idx] = oldW; }
    }
    return { finalLoss: bestLoss, flipsAccepted: flipsAccepted, steps: steps };
  }

  /* =========================================================================
   * 6. BIT-EXACT LOSSLESS TZIP (Online Context LUT + 32-Bit Arithmetic Coder)
   * ========================================================================= */
  var AC_HALF = 0x80000000, AC_Q1 = 0x40000000, AC_Q3 = 0xC0000000, AC_TOT = 16384;

  function makeTzipModel() {
    var ctx = new Uint16Array(256 * 256);
    ctx.fill(1);
    return ctx;
  }
  function tzipCdf(ctx, prev, cdf) {
    var base = prev << 8, sum = 0;
    for (var s = 0; s < 256; s++) sum += ctx[base + s];
    cdf[0] = 0;
    var acc = 0;
    for (var s2 = 0; s2 < 256; s2++) {
      acc += Math.floor((ctx[base + s2] * (AC_TOT - 256)) / sum) + 1;
      cdf[s2 + 1] = acc;
    }
    cdf[256] = AC_TOT;
  }
  function tzipUpdate(ctx, prev, sym) {
    var base = prev << 8;
    ctx[base + sym] += 16;
    if (ctx[base + sym] > 4000) {
      for (var s = 0; s < 256; s++) ctx[base + s] = (ctx[base + s] + 1) >> 1;
    }
  }

  function tzipCompress(bytes) {
    var ctx = makeTzipModel(), cdf = new Uint32Array(257);
    var out = [], curByte = 0, bitCnt = 0;
    function putBit(b) {
      curByte = (curByte << 1) | (b & 1);
      if (++bitCnt === 8) { out.push(curByte); curByte = 0; bitCnt = 0; }
    }
    var low = 0, high = 0xFFFFFFFF, pending = 0, prev = 0;
    for (var i = 0; i < bytes.length; i++) {
      var sym = bytes[i];
      tzipCdf(ctx, prev, cdf);
      var width = (high - low) + 1;
      high = low + Math.floor((width * cdf[sym + 1]) / AC_TOT) - 1;
      low  = low + Math.floor((width * cdf[sym]) / AC_TOT);
      for (;;) {
        if (high < AC_HALF) {
          putBit(0); while (pending > 0) { putBit(1); pending--; }
        } else if (low >= AC_HALF) {
          putBit(1); while (pending > 0) { putBit(0); pending--; }
          low -= AC_HALF; high -= AC_HALF;
        } else if (low >= AC_Q1 && high < AC_Q3) {
          pending++; low -= AC_Q1; high -= AC_Q1;
        } else break;
        low = ((low * 2) % 4294967296);
        high = (((high * 2) + 1) % 4294967296);
      }
      tzipUpdate(ctx, prev, sym);
      prev = sym;
    }
    pending++;
    if (low < AC_Q1) { putBit(0); while (pending-- > 0) putBit(1); }
    else             { putBit(1); while (pending-- > 0) putBit(0); }
    if (bitCnt > 0) out.push(curByte << (8 - bitCnt));
    return new Uint8Array(out);
  }

  function tzipDecompress(comp, origLen) {
    var ctx = makeTzipModel(), cdf = new Uint32Array(257);
    var bPos = 0, bitPos = 0;
    function getBit() {
      if (bPos >= comp.length) return 0;
      var b = (comp[bPos] >> (7 - bitPos)) & 1;
      if (++bitPos === 8) { bitPos = 0; bPos++; }
      return b;
    }
    var low = 0, high = 0xFFFFFFFF, code = 0;
    for (var k = 0; k < 32; k++) code = (code * 2) + getBit();
    var out = new Uint8Array(origLen), prev = 0;
    for (var i = 0; i < origLen; i++) {
      tzipCdf(ctx, prev, cdf);
      var width = (high - low) + 1;
      var val = Math.floor((((code - low + 1) * AC_TOT) - 1) / width);
      var lo = 0, hi = 255;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (cdf[mid + 1] <= val) lo = mid + 1; else hi = mid;
      }
      var sym = lo;
      out[i] = sym;
      high = low + Math.floor((width * cdf[sym + 1]) / AC_TOT) - 1;
      low  = low + Math.floor((width * cdf[sym]) / AC_TOT);
      for (;;) {
        if (high < AC_HALF) {
        } else if (low >= AC_HALF) {
          code -= AC_HALF; low -= AC_HALF; high -= AC_HALF;
        } else if (low >= AC_Q1 && high < AC_Q3) {
          code -= AC_Q1; low -= AC_Q1; high -= AC_Q1;
        } else break;
        low  = (low * 2) % 4294967296;
        high = ((high * 2) + 1) % 4294967296;
        code = ((code * 2) + getBit()) % 4294967296;
      }
      tzipUpdate(ctx, prev, sym);
      prev = sym;
    }
    return out;
  }

  /* =========================================================================
   * 7. FIRST-LAUNCH AUTO-SUPEROPTIMIZER + BIT-EXACT ORACLE SUITE
   * ========================================================================= */
  function runAutoSuperoptimizer(rows, cols, iters) {
    var R = rows || 128, C = cols || 128, N = iters || 100;
    var mat = new TMatrix(R, C, 0x12345678, 45);
    var rng = makeRng(0xABCDEF01), x = new Int32Array(C);
    for (var i = 0; i < C; i++) x[i] = ((Math.floor(i / 5) % 2) === 0) ? ((rng() % 127) - 63) : 0;

    var yRef = gemvRef(mat, x);
    var cseProg = compileFourRussians(mat, 128);
    var wasmCse = (typeof WebAssembly === 'object') ? emitFourRussiansWasm(cseProg) : null;

    function same(a, b) {
      for (var j = 0; j < a.length; j++) if (a[j] !== b[j]) return false;
      return true;
    }

    var candidates = [
      { id: 'mirror3_lut', fn: function () { return gemvMirrorLut(mat, 3, x); } },
      { id: 'mirror5_lut', fn: function () { return gemvMirrorLut(mat, 5, x); } },
      { id: 'swar_popcnt', fn: function () { return gemvSwarPopcnt(mat, x); } },
      { id: 'four_russians_js', fn: function () { return execFourRussiansJS(cseProg, x); } }
    ];
    if (wasmCse) candidates.push({ id: 'four_russians_wasm_jit', fn: function () { return wasmCse.run(x); } });

    var report = [];
    for (var k = 0; k < candidates.length; k++) {
      var cand = candidates[k];
      var check = cand.fn();
      var exact = same(yRef, check);
      var t0 = nowMs();
      for (var it = 0; it < N; it++) cand.fn();
      var ms = +(nowMs() - t0).toFixed(3);
      report.push({ kernel: cand.id, bitExact: exact, totalMs: ms, usPerCall: +((ms * 1000) / N).toFixed(1) });
    }
    report.sort(function (a, b) { return a.totalMs - b.totalMs; });
    return {
      host: probeHost(),
      winner: report[0],
      allKernels: report,
      cseStats: { origNz: cseProg.origNz, hoistedTemps: cseProg.temps.length, emittedOps: cseProg.ops.length, wasmBytes: wasmCse ? wasmCse.wasmBytes : 0 },
      tbinBytes: mat.exportTbin().length,
      wgslPreviewLines: generateTextureLutWGSL(R, mat.g5).split('\n').length
    };
  }

  var API = {
    probeHost: probeHost,
    TMatrix: TMatrix,
    packMirrorK: packMirrorK,
    buildMirrorLut: buildMirrorLut,
    gemvRef: gemvRef,
    gemvMirrorLut: gemvMirrorLut,
    gemvSwarPopcnt: gemvSwarPopcnt,
    gemmAdaptiveBatch: gemmAdaptiveBatch,
    compileFourRussians: compileFourRussians,
    execFourRussiansJS: execFourRussiansJS,
    emitFourRussiansWasm: emitFourRussiansWasm,
    generateTextureLutWGSL: generateTextureLutWGSL,
    evolveTernaryMicroBrain: evolveTernaryMicroBrain,
    zoPerturbTrain: zoPerturbTrain,
    tzipCompress: tzipCompress,
    tzipDecompress: tzipDecompress,
    runAutoSuperoptimizer: runAutoSuperoptimizer,
    crc32Bytes: crc32Bytes
  };

  if (IS_NODE) {
    module.exports = API;
    if (require.main === module) {
      var res = runAutoSuperoptimizer(128, 128, 150);
      console.log('=== TMATH CORE (JS/WASM/WGSL) AUTO-SUPEROPTIMIZER ===');
      console.log(JSON.stringify(res, null, 2));
      var evo = evolveTernaryMicroBrain(128, 64, 400, 0x7777);
      console.log('Zero-Backprop Evolution:', evo);
      var txt = 'KAIZO_EVELYN_TERNARY_LOSSLESS_STREAM_001|KAIZO_EVELYN_TERNARY_LOSSLESS_STREAM_002|PACK_BASE3_5TRITS|PACK_BASE3_5TRITS|';
      var raw = new Uint8Array(txt.length);
      for (var i = 0; i < txt.length; i++) raw[i] = txt.charCodeAt(i);
      var comp = tzipCompress(raw), dec = tzipDecompress(comp, raw.length);
      var ok = true; for (var j = 0; j < raw.length; j++) if (raw[j] !== dec[j]) ok = false;
      console.log('tzip Lossless:', raw.length, '->', comp.length, 'bytes | Bit-Exact:', ok);
    }
  } else {
    root.KaizoTMath = API;
  }
})(typeof window !== 'undefined' ? window : global);
