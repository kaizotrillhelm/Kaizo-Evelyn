/* ======================================================================
   evelyn_webgpu.js
   Native WebGPU inference for a loaded Roy3Model, plus a pure-ES5 Q4_0
   GGUF reader. No imports. If navigator.gpu is missing (Node, file://, an
   old browser) every call uses the same Roy3Model on the CPU.
   The shader is the int8 row dot the CPU already does:
     y[r] = scale[r] * sum_c int8(w[r,c]) * x[c]
   then the .tlora side branch y += scale * B(Ax), which stays on the CPU
   copy of the adapter (a few kilobytes) so a swap does not reupload W.
   ====================================================================== */
(function (root) {
  "use strict";

  var MATVEC_WGSL = [
    "struct Dims { rows: u32, cols: u32, lora_rank: u32, flags: u32 };",
    "@group(0) @binding(0) var<storage, read> x: array<f32>;",
    "@group(0) @binding(1) var<storage, read> w: array<i32>;",
    "@group(0) @binding(2) var<storage, read> scale: array<f32>;",
    "@group(0) @binding(3) var<storage, read_write> y: array<f32>;",
    "@group(0) @binding(4) var<uniform> dims: Dims;",
    "@compute @workgroup_size(64)",
    "fn main(@builtin(global_invocation_id) gid: vec3<u32>) {",
    "  let r = gid.x;",
    "  if (r >= dims.rows) { return; }",
    "  var s: f32 = 0.0;",
    "  let cols = dims.cols;",
    "  let base = r * cols;",
    "  var c: u32 = 0u;",
    "  loop {",
    "    if (c >= cols) { break; }",
    "    s = s + f32(w[base + c]) * x[c];",
    "    c = c + 1u;",
    "  }",
    "  y[r] = s * scale[r];",
    "}"
  ].join("\n");

  /* CPU twin of the shader, used for the parity test and the fallback. */
  function matvecInt8(table, x, y) {
    var rows = table.rows, cols = table.cols, w = table.w, sc = table.scale, r, c, s, base;
    for (r = 0; r < rows; r++) {
      s = 0.0; base = r * cols;
      for (c = 0; c < cols; c++) s += w[base + c] * x[c];
      y[r] = s * sc[r];
    }
    return y;
  }

  function fp16Bits(f) {
    var view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, f, true);
    var x = view.getUint32(0, true);
    var sign = (x >>> 16) & 0x8000;
    var mant = (x & 0x7fffff) >>> 13;
    var exp = ((x >>> 23) & 0xff) - 127 + 15;
    if (exp <= 0) return sign;
    if (exp >= 31) return sign | 0x7c00;
    return sign | (exp << 10) | (mant & 0x3ff);
  }

  function fp16ToFloat(h) {
    var sign = (h & 0x8000) ? -1 : 1;
    var exp = (h >>> 10) & 0x1f;
    var mant = h & 0x3ff;
    if (exp === 0) return sign * Math.pow(2, -14) * (mant / 1024);
    if (exp === 31) return mant ? NaN : sign * Infinity;
    return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
  }

  /* One Q4_0 block: fp16 scale, then 32 nibbles packed in 16 bytes. Value = scale * (nibble - 8). */
  function dequantQ4_0(block) {
    var scale = fp16ToFloat(block[0] | (block[1] << 8));
    var out = new Float32Array(32), i, byte, lo, hi;
    for (i = 0; i < 16; i++) {
      byte = block[2 + i];
      lo = byte & 0x0f;
      hi = (byte >>> 4) & 0x0f;
      out[i * 2] = scale * (lo - 8);
      out[i * 2 + 1] = scale * (hi - 8);
    }
    return out;
  }

  function quantQ4_0(values) {
    var n = values.length, blocks = Math.ceil(n / 32), out = [], b, i, base, big, scale, q, packed, lo, hi;
    for (b = 0; b < blocks; b++) {
      big = 0; base = b * 32;
      for (i = 0; i < 32; i++) {
        var a = Math.abs(base + i < n ? values[base + i] : 0);
        if (a > big) big = a;
      }
      scale = big > 1e-8 ? big / 7 : 1e-8;
      var bits = fp16Bits(scale);
      var blk = [bits & 0xff, (bits >>> 8) & 0xff];
      for (i = 0; i < 16; i++) {
        lo = base + i * 2 < n ? values[base + i * 2] : 0;
        hi = base + i * 2 + 1 < n ? values[base + i * 2 + 1] : 0;
        q = Math.round(lo / scale) + 8; if (q < 0) q = 0; if (q > 15) q = 15;
        packed = q;
        q = Math.round(hi / scale) + 8; if (q < 0) q = 0; if (q > 15) q = 15;
        packed |= (q << 4);
        blk.push(packed);
      }
      for (i = 0; i < blk.length; i++) out.push(blk[i]);
    }
    return new Uint8Array(out);
  }

  /* A tiny GGUF: magic, version 3, one tensor, no metadata keys, Q4_0 data. Enough to prove the reader. */
  function buildTinyQ4Gguf(name, values) {
    var nameBytes = []; 
    var i;
    for (i = 0; i < name.length; i++) nameBytes.push(name.charCodeAt(i) & 0xff);
    var data = quantQ4_0(values);
    var n = 4 + 4 + 8 + 8 + 8 + nameBytes.length + 4 + 8 + 4 + 8 + data.length;
    var ab = new ArrayBuffer(n), v = new DataView(ab), u = new Uint8Array(ab), o = 0;
    function put64(off, num) {
      if (v.setBigUint64) v.setBigUint64(off, BigInt(num), true);
      else writeU64(v, off, num);
    }
    u[0] = 71; u[1] = 71; u[2] = 85; u[3] = 70; o = 4; /* GGUF */
    v.setUint32(o, 3, true); o += 4;
    put64(o, 1); o += 8; /* one tensor */
    put64(o, 0); o += 8; /* no metadata keys */
    put64(o, nameBytes.length); o += 8;
    u.set(nameBytes, o); o += nameBytes.length;
    v.setUint32(o, 1, true); o += 4; /* n_dims */
    put64(o, values.length); o += 8;
    v.setUint32(o, 2, true); o += 4; /* GGML_TYPE_Q4_0 = 2 */
    put64(o, 0); o += 8; /* data follows the header */
    u.set(data, o);
    return u;
  }

  function writeU64(view, off, n) {
    var lo = (n >>> 0);
    var hi = Math.floor(n / 4294967296);
    view.setUint32(off, lo, true);
    view.setUint32(off + 4, hi >>> 0, true);
  }

  function readU64(view, off) {
    if (view.getBigUint64) return Number(view.getBigUint64(off, true));
    var lo = view.getUint32(off, true);
    var hi = view.getUint32(off + 4, true);
    return hi * 4294967296 + lo;
  }

  function readQ4Gguf(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 32 || u8[0] !== 71 || u8[1] !== 71 || u8[2] !== 85 || u8[3] !== 70) {
      throw new Error("Not a GGUF buffer");
    }
    var v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var ver = v.getUint32(4, true);
    if (ver < 2) throw new Error("GGUF version");
    var nTensor = readU64(v, 8);
    var nMeta = readU64(v, 16);
    if (nMeta !== 0) throw new Error("This reader takes a GGUF with no metadata keys");
    if (nTensor !== 1) throw new Error("This reader takes one Q4_0 tensor");
    var o = 24;
    var nameLen = readU64(v, o); o += 8;
    var name = "";
    var i;
    for (i = 0; i < nameLen; i++) name += String.fromCharCode(u8[o + i]);
    o += nameLen;
    var nDims = v.getUint32(o, true); o += 4;
    if (nDims !== 1) throw new Error("Q4_0 reader expects a vector");
    var length = readU64(v, o); o += 8;
    var type = v.getUint32(o, true); o += 4;
    if (type !== 2) throw new Error("Only Q4_0 (type 2) is read here");
    var dataOff = readU64(v, o); o += 8;
    var start = o + dataOff;
    var nBlocks = Math.ceil(length / 32);
    var out = new Float32Array(length);
    for (i = 0; i < nBlocks; i++) {
      var blk = u8.subarray(start + i * 18, start + (i + 1) * 18);
      var got = dequantQ4_0(blk);
      var c;
      for (c = 0; c < 32 && i * 32 + c < length; c++) out[i * 32 + c] = got[c];
    }
    return { name: name, values: out, version: ver };
  }

  function hasWebGPU() {
    return Boolean(typeof navigator !== "undefined" && navigator.gpu && typeof navigator.gpu.requestAdapter === "function");
  }

  function WebGpuRoy3(model) {
    this.model = model;
    this.gpu = false;
    this.device = null;
    this.pipeline = null;
    this.shader = MATVEC_WGSL;
    this._tableCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
    this.stats = { gpuMatvecs: 0, cpuSideOps: 0, loraCpuAdds: 0 };
  }

  WebGpuRoy3.prototype._ensureTableGpu = function (table) {
    if (!this.gpu || !this.device || !table || table.streaming) return null;
    if (this._tableCache && this._tableCache.has(table)) return this._tableCache.get(table);
    var device = this.device;
    var w = new Int32Array(table.w.length), i;
    for (i = 0; i < table.w.length; i++) w[i] = table.w[i];
    function sbuf(arr, usage) {
      var b = device.createBuffer({ size: Math.max(16, arr.byteLength), usage: usage });
      device.queue.writeBuffer(b, 0, arr);
      return b;
    }
    var dims = new Uint32Array([table.rows, table.cols, 0, 0]);
    var entry = {
      wb: sbuf(w, 0x80 | 0x08),
      sb: sbuf(table.scale, 0x80 | 0x08),
      db: sbuf(dims, 0x40 | 0x08),
      xb: device.createBuffer({ size: Math.max(16, table.cols * 4), usage: 0x80 | 0x08 }),
      yb: device.createBuffer({ size: Math.max(16, table.rows * 4), usage: 0x80 | 0x08 | 0x04 }),
      rb: device.createBuffer({ size: Math.max(16, table.rows * 4), usage: 0x01 | 0x08 }),
      rows: table.rows,
      cols: table.cols
    };
    entry.bind = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: entry.xb } },
        { binding: 1, resource: { buffer: entry.wb } },
        { binding: 2, resource: { buffer: entry.sb } },
        { binding: 3, resource: { buffer: entry.yb } },
        { binding: 4, resource: { buffer: entry.db } }
      ]
    });
    if (this._tableCache) this._tableCache.set(table, entry);
    return entry;
  };

  WebGpuRoy3.prototype.init = function () {
    var self = this;
    if (!hasWebGPU() || !self.model) {
      self.gpu = false;
      return Promise.resolve(self);
    }
    return navigator.gpu.requestAdapter().then(function (adapter) {
      if (!adapter) { self.gpu = false; return self; }
      return adapter.requestDevice().then(function (device) {
        self.device = device;
        self.pipeline = device.createComputePipeline({
          layout: "auto",
          compute: { module: device.createShaderModule({ code: MATVEC_WGSL }), entryPoint: "main" }
        });
        self.gpu = true;
        if (self.model && self.model.loaded) {
          var l;
          for (l = 0; l < self.model.L; l++) {
            self._ensureTableGpu(self.model.wq[l]);
            self._ensureTableGpu(self.model.wk[l]);
            self._ensureTableGpu(self.model.wv[l]);
            self._ensureTableGpu(self.model.wo[l]);
            if (self.model.f1 && self.model.f1[l]) self._ensureTableGpu(self.model.f1[l]);
            if (self.model.f2 && self.model.f2[l]) self._ensureTableGpu(self.model.f2[l]);
          }
          if (self.model.emb && !self.model.emb.streaming) self._ensureTableGpu(self.model.emb);
        }
        return self;
      });
    }).catch(function () { self.gpu = false; return self; });
  };

  /* One int8 table on persistent GPU buffers + optional CPU .tlora side-branch y += scale * B(Ax). */
  WebGpuRoy3.prototype.matvec = function (table, x, dstOpt) {
    var self = this;
    var y = dstOpt || new Float32Array(table.rows);
    if (!this.gpu || !this.device || table.streaming) {
      matvecInt8(table, x, y);
      if (table.lora && this.model && this.model._loraAdd) {
        this.model._loraAdd(table.lora, x, y, table.cols, table.rows);
        this.stats.loraCpuAdds++;
      }
      return Promise.resolve(y);
    }
    var entry = this._ensureTableGpu(table);
    var device = this.device;
    device.queue.writeBuffer(entry.xb, 0, x.subarray ? x.subarray(0, table.cols) : x);
    var enc = device.createCommandEncoder();
    var pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, entry.bind);
    pass.dispatchWorkgroups(Math.ceil(table.rows / 64));
    pass.end();
    enc.copyBufferToBuffer(entry.yb, 0, entry.rb, 0, entry.rb.size);
    device.queue.submit([enc.finish()]);
    this.stats.gpuMatvecs++;
    return entry.rb.mapAsync(1).then(function () {
      var mapped = new Float32Array(entry.rb.getMappedRange());
      for (var i = 0; i < table.rows; i++) y[i] = mapped[i];
      entry.rb.unmap();
      if (table.lora && self.model && self.model._loraAdd) {
        self.model._loraAdd(table.lora, x, y, table.cols, table.rows);
        self.stats.loraCpuAdds++;
      }
      return y;
    });
  };

  /* Hybrid CPU + WebGPU token step:
     GPU dispatches dense wq, wk, wv, wo, f1, f2, and tied-emb LM-head matvecs;
     CPU executes embedding lookup, RMSNorm, RoPE, Int8 GQA KV-cache attention,
     Banach contraction scaling, pointer-copy, and hot-swapped .tlora side-branches! */
  WebGpuRoy3.prototype.step = function (token, pos, needLogits) {
    var self = this, m = this.model;
    if (!m) throw new Error("WebGpuRoy3 needs a model");
    var p = pos === undefined ? (m.kvPrefixLen || 0) : (pos | 0);
    if (!this.gpu || !this.device || (m.moe && m.moeL && m.moeL.length)) {
      this.stats.cpuSideOps++;
      return Promise.resolve(m.step(token, p, needLogits));
    }
    var D = m.D, L = m.L, H = m.H, HD = m.HD, HID = m.HID;
    var kd = m._kvDim || D, kvH = m._gqaKvHeads || H, kvGroup = (H / kvH) | 0;
    var nLoops = m.inferenceLoops || m.trainLoops || 1;
    var nRun = (m._passLimit > 0 && m._passLimit < nLoops) ? m._passLimit : nLoops;
    var lx = m.loopx, smelt = !!(lx && lx.to > 0);
    m._prevTok = m._lastTok || 0;
    m._lastTok = token;
    if (m._pointerCopy) m._pointerCopyTrack(token, p);
    m._embedInto(token, p, m.bx);
    self.stats.cpuSideOps++;

    var chain = Promise.resolve();
    function runBlock(pass, l) {
      if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) return Promise.resolve();
      var vsc = lx ? lx.scales[pass] : 1;
      var vl = pass * L + l;
      if (m._layerHook) m._layerHook(pass, l, p, m.bx);
      m._norm(m.bx, m.g1[l], m.bh);
      return self.matvec(m.wk[l], m.bh, m.bt).then(function () {
        if (m.useRoPE) m._applyRoPE(m.bt, p, kvH);
        m.ks[vl][p] = m._store(m.kc[vl], p * kd, m.bt, kd);
        return self.matvec(m.wv[l], m.bh, m.bt);
      }).then(function () {
        m.vs[vl][p] = m._store(m.vc[vl], p * kd, m.bt, kd);
        return self.matvec(m.wq[l], m.bh, m.bq);
      }).then(function () {
        if (m.useRoPE) m._applyRoPE(m.bq, p, H);
        var kcl = m.kc[vl], vcl = m.vc[vl], ksl = m.ks[vl], vsl = m.vs[vl];
        var h, j, i, hOff, kvOff, big, kp, s, sum, diff, vp, wgt;
        for (h = 0; h < H; h++) {
          hOff = h * HD; kvOff = ((h / kvGroup) | 0) * HD; big = -1e30;
          for (j = 0; j <= p; j++) {
            if (m.localWindow && !m._keepPos(j, p)) { m.bs[j] = -1e30; continue; }
            kp = j * kd + kvOff; s = 0.0;
            for (i = 0; i < HD; i++) s += m.bq[hOff + i] * kcl[kp + i];
            s = (s * ksl[j]) / m.attDiv;
            if (m._yarnMscale && m._yarnMscale !== 1) s = s / m._yarnMscale;
            m.bs[j] = s;
            if (s > big) big = s;
          }
          sum = 0.0;
          for (j = 0; j <= p; j++) {
            diff = m.bs[j] - big;
            m.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
            sum += m.bs[j];
          }
          for (i = 0; i < HD; i++) m.ba[hOff + i] = 0.0;
          for (j = 0; j <= p; j++) {
            if (m.bs[j] === 0.0) continue;
            vp = j * kd + kvOff; wgt = (m.bs[j] * vsl[j]) / sum;
            for (i = 0; i < HD; i++) m.ba[hOff + i] += wgt * vcl[vp + i];
          }
        }
        return self.matvec(m.wo[l], m.ba, m.bt);
      }).then(function () {
        var i;
        if (vsc !== 1) for (i = 0; i < D; i++) m.bt[i] *= vsc;
        for (i = 0; i < D; i++) m.bx[i] += m.bt[i];
        m._norm(m.bx, m.g2[l], m.bh);
        return self.matvec(m.f1[l], m.bh, m.bm);
      }).then(function () {
        var i;
        for (i = 0; i < HID; i++) {
          if (m.bm[i] < 0) m.bm[i] = 0;
          else if (m.relu2) m.bm[i] = m.bm[i] * m.bm[i];
        }
        if (m.engram && l <= 1) m._engramAdd(l);
        return self.matvec(m.f2[l], m.bm, m.bt);
      }).then(function () {
        var i;
        if (vsc !== 1) for (i = 0; i < D; i++) m.bt[i] *= vsc;
        for (i = 0; i < D; i++) m.bx[i] += m.bt[i];
      });
    }

    var pass, l;
    for (pass = 0; pass < nRun; pass++) {
      for (l = 0; l < L; l++) {
        (function (pp, ll) {
          chain = chain.then(function () { return runBlock(pp, ll); });
        })(pass, l);
      }
    }
    return chain.then(function () {
      if (nRun < nLoops) m._fillSkippedKV(p, nRun);
      if (needLogits === false) return m.score;
      m._norm(m.bx, m.gf, m.bh);
      var tail = Promise.resolve();
      if (needLogits !== "headsOnly") {
        tail = tail.then(function () {
          return self.matvec(m.emb, m.bh, m.score);
        }).then(function () {
          if (m._pointerCopy) m._pointerCopyApply(p);
        });
      }
      if (m.headW) {
        tail = tail.then(function () {
          return self.matvec(m.headW, m.bh, m.headOut);
        }).then(function () {
          for (var hi = 0; hi < m.NHEADS; hi++) m.headOut[hi] += m.headB[hi];
        });
      }
      return tail.then(function () { return m.score; });
    });
  };

  var API = {
    MATVEC_WGSL: MATVEC_WGSL,
    matvecInt8: matvecInt8,
    dequantQ4_0: dequantQ4_0,
    quantQ4_0: quantQ4_0,
    buildTinyQ4Gguf: buildTinyQ4Gguf,
    readQ4Gguf: readQ4Gguf,
    hasWebGPU: hasWebGPU,
    WebGpuRoy3: WebGpuRoy3,
    fp16ToFloat: fp16ToFloat
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynWebGPU = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
