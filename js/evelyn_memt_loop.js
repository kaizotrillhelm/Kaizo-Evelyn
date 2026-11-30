/* evelyn_memt_loop.js - Native memory (MemT-1.0 ideas, arXiv:2610.26825) + Loop
   Transformers + canvas pixel probe for Roy3Model.
   Clean-room ES5: constant-size local + hyper memory, read while generating,
   commit at end of turn, save/resume with empty transcript. No MemTensor source
   or weights. Zero dependencies; file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }

  function sigmoid(z) { return 1.0 / (1.0 + Math.exp(-Math.max(-20, Math.min(20, z)))); }

  function l2Norm(src, dst, D) {
    var s = 0, i;
    for (i = 0; i < D; i++) s += src[i] * src[i];
    var inv = 1.0 / Math.sqrt(s + 1e-6);
    for (i = 0; i < D; i++) dst[i] = src[i] * inv;
  }

  function hashSeed(str) {
    var h = 2166136261 >>> 0, i;
    for (i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  function xorshift32(state) {
    var x = state[0] | 0;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    state[0] = x | 0;
    return (x >>> 0) / 4294967296;
  }

  function fillProj(rows, cols, seedStr, scale) {
    var out = new Float32Array(rows * cols), st = [hashSeed(seedStr)], i, n = rows * cols;
    var sc = scale !== undefined ? scale : (1.0 / Math.sqrt(cols));
    for (i = 0; i < n; i++) out[i] = (xorshift32(st) * 2 - 1) * sc;
    return out;
  }

  function matvec(W, rows, cols, x, y) {
    var r, c, s, base;
    for (r = 0; r < rows; r++) {
      s = 0; base = r * cols;
      for (c = 0; c < cols; c++) s += W[base + c] * x[c];
      y[r] = s;
    }
  }

  function matvecT(W, rows, cols, x, y) {
    var r, c, s;
    for (c = 0; c < cols; c++) {
      s = 0;
      for (r = 0; r < rows; r++) s += W[r * cols + c] * x[r];
      y[c] = s;
    }
  }

  /* ======================================================================
     0. SURPRISE GATE (logit-margin uncertainty; constant RAM)
     ======================================================================
     A write happens only when the model was unsure about the token (best score minus second best
     is BELOW the threshold). Confident tokens are already predictable, so writing them only costs
     time. The gate stores no history: three counters. Off by default (every write happens, as before).
     Margin source order: an explicit margin passed by the caller, model._uncertainty.lastMargin,
     the margin computed from the logits of the step. An unknown margin writes (unknownWrites). */
  function SurpriseGate(opts) {
    opts = opts || {};
    this.enabled = false;
    this.threshold = 2.0;
    this.unknownWrites = opts.unknownWrites !== false;
    this.seen = 0; this.written = 0; this.skipped = 0;
    this.momentum = 0;
    this.momentumDecay = opts.momentumDecay !== undefined ? opts.momentumDecay : 0.9;
    this.set(opts.surpriseMargin);
  }

  SurpriseGate.prototype.set = function (v) {
    if (v === false || v === null || v === undefined) { this.enabled = false; return this; }
    if (v === true) { this.enabled = true; return this; }
    v = Number(v);
    if (!isFinite(v)) { this.enabled = false; return this; }
    this.enabled = true;
    this.threshold = v;
    return this;
  };

  SurpriseGate.prototype.allow = function (margin) {
    var ok;
    this.seen++;
    if (!this.enabled) ok = true;
    else if (typeof margin !== "number" || !isFinite(margin)) ok = this.unknownWrites;
    else {
      var surprise = Math.max(0, this.threshold - margin);
      this.momentum = this.momentumDecay * this.momentum + (1 - this.momentumDecay) * surprise;
      /* A single spike below the running momentum is a typo, not a new fact. */
      var typo = surprise > 0 && this.seen > 3 && surprise < this.momentum * 0.25;
      ok = margin < this.threshold && !typo;
    }
    if (ok) this.written++; else this.skipped++;
    return ok;
  };

  SurpriseGate.prototype.resetStats = function () { this.seen = 0; this.written = 0; this.skipped = 0; };

  SurpriseGate.prototype.stats = function () {
    return { enabled: this.enabled, threshold: this.threshold, seen: this.seen, written: this.written, skipped: this.skipped };
  };

  /* Write into a ContinuumMemory (evelyn_omega_core.js) only when the margin says the token was a surprise. */
  SurpriseGate.prototype.writeContinuum = function (cm, k, v, margin) {
    if (!cm || typeof cm.write !== "function") return { wrote: false, surprise: null, gated: false };
    if (!this.allow(margin)) return { wrote: false, surprise: null, gated: true };
    var r = cm.write(k, v);
    r.gated = false;
    return r;
  };

  /* ======================================================================
     1. NATIVE MEMORY BLOCK (constant-size local + hyper memory)
     ======================================================================
     Local: channels x MoS banks of memDim x memDim matrices.
     Hyper: deterministic Wq/Wk/Wv/Wout and forget/erase/write/output gates.
     Read does not mutate matrices. Commit applies forget, erase, write. */
  function NativeMemoryBlock(opts) {
    opts = opts || {};
    this.memDim = opts.memDim || 32;
    this.inDim = opts.inDim || opts.D || this.memDim;
    this.channels = opts.channels || 2;
    this.banks = opts.banks || 4;
    this.seed = opts.seed || "EvelynMemT-1.0";
    this.decay = opts.decay !== undefined ? opts.decay : 0.96;
    this.writeRate = opts.writeRate !== undefined ? opts.writeRate : 0.35;
    /* Surprise gate: null/off = every commit writes (the old behavior). */
    this.gate = opts.surpriseGate instanceof SurpriseGate ? opts.surpriseGate
      : (opts.surpriseMargin !== undefined ? new SurpriseGate({ surpriseMargin: opts.surpriseMargin }) : null);
    this._initHyper();
    this.M = [];
    this.bankKeys = [];
    this.writes = 0;
    this.reset();
  }

  NativeMemoryBlock.prototype._initHyper = function () {
    var md = this.memDim, id = this.inDim, seed = this.seed;
    this.Wq = fillProj(md, id, seed + ":Wq");
    this.Wk = fillProj(md, id, seed + ":Wk");
    this.Wv = fillProj(md, id, seed + ":Wv");
    this.Wout = fillProj(md, id, seed + ":Wout");
    var st = [hashSeed(seed + ":gates")];
    /* Math.fround so export/import float32 round-trips match assertEq on gates. */
    this.forgetGate = Math.fround(0.85 + 0.1 * xorshift32(st));
    this.eraseGate = Math.fround(0.2 + 0.3 * xorshift32(st));
    this.writeGate = Math.fround(0.25 + 0.3 * xorshift32(st));
    this.outGate = Math.fround(0.15 + 0.2 * xorshift32(st));
    this._q = new Float32Array(md);
    this._k = new Float32Array(md);
    this._v = new Float32Array(md);
    this._ku = new Float32Array(md);
    this._pred = new Float32Array(md);
    this._acc = new Float32Array(md);
    this._tmp = new Float32Array(md);
    this._outM = new Float32Array(md);
  };

  NativeMemoryBlock.prototype.reset = function () {
    var c, b, md = this.memDim, C = this.channels, B = this.banks;
    this.M = [];
    this.bankKeys = [];
    for (c = 0; c < C; c++) {
      this.M[c] = [];
      this.bankKeys[c] = [];
      for (b = 0; b < B; b++) {
        this.M[c][b] = new Float32Array(md * md);
        this.bankKeys[c][b] = new Float32Array(md);
      }
    }
    this.writes = 0;
  };

  NativeMemoryBlock.prototype.byteSize = function () {
    var md = this.memDim, id = this.inDim, C = this.channels, B = this.banks;
    var mats = C * B * (md * md + md) * 4;
    var hyper = 4 * (md * id) * 4 + 4 * 4;
    return 16 + mats + hyper + 4;
  };

  /* forWrite: round-robin empty banks while filling. On read, never use that
     shortcut — it would route past the bank just written (writes already bumped). */
  NativeMemoryBlock.prototype.routeBank = function (channel, kUnit, forWrite) {
    if (this.banks === 1) return 0;
    if (forWrite && this.writes < this.banks) return this.writes % this.banks;
    var bestB = 0, bestDot = -1e9, b, i, bk, s, keyNorm, keyed = [], ki;
    for (b = 0; b < this.banks; b++) {
      bk = this.bankKeys[channel][b];
      keyNorm = 0;
      for (i = 0; i < this.memDim; i++) keyNorm += bk[i] * bk[i];
      if (keyNorm > 1e-12) keyed.push(b);
    }
    /* Read with no keys yet: bank 0 (where the first write lands). */
    if (!forWrite && keyed.length === 0) return 0;
    var pool = (!forWrite && keyed.length) ? keyed : null;
    if (pool) {
      for (ki = 0; ki < pool.length; ki++) {
        b = pool[ki]; bk = this.bankKeys[channel][b]; s = 0;
        for (i = 0; i < this.memDim; i++) s += bk[i] * kUnit[i];
        if (s > bestDot) { bestDot = s; bestB = b; }
      }
      return bestB;
    }
    for (b = 0; b < this.banks; b++) {
      bk = this.bankKeys[channel][b]; s = 0;
      for (i = 0; i < this.memDim; i++) s += bk[i] * kUnit[i];
      if (s > bestDot) { bestDot = s; bestB = b; }
    }
    return bestB;
  };

  /* Read-only: project query in the SAME space as write keys (Wk), read each
     channel's routed bank, gate, project back to inDim. Wq stays as an optional
     content-side probe; retrieval must use Wk or random Wq≠Wk never hits. */
  NativeMemoryBlock.prototype.read = function (hVec, outBuf) {
    var md = this.memDim, id = this.inDim, C = this.channels, c, i, j, b, M, s, base;
    var q = this._q, ku = this._ku, acc = this._acc, outM = this._outM;
    matvec(this.Wk, md, id, hVec, q);
    l2Norm(q, ku, md);
    for (i = 0; i < md; i++) acc[i] = 0;
    for (c = 0; c < C; c++) {
      b = this.routeBank(c, ku, false);
      M = this.M[c][b];
      for (i = 0; i < md; i++) {
        s = 0; base = i * md;
        for (j = 0; j < md; j++) s += M[base + j] * ku[j];
        acc[i] += s;
      }
    }
    if (C > 1) {
      var invC = 1.0 / C;
      for (i = 0; i < md; i++) acc[i] *= invC;
    }
    l2Norm(acc, outM, md);
    for (i = 0; i < md; i++) outM[i] *= this.outGate;
    if (outBuf) {
      if (outBuf.length === id) matvecT(this.Wout, md, id, outM, outBuf);
      else {
        for (i = 0; i < Math.min(outBuf.length, md); i++) outBuf[i] = outM[i];
      }
    }
    return outM;
  };

  NativeMemoryBlock.prototype.setSurpriseGate = function (v) {
    if (v instanceof SurpriseGate) { this.gate = v; return v; }
    if (!this.gate) this.gate = new SurpriseGate({});
    this.gate.set(v);
    return this.gate;
  };

  /* One token commit: forget, erase, write on the routed bank of each channel.
     margin (optional): logit margin of the token; with a gate on, a confident token (margin >= threshold) is not written.
     Returns true when written, false when the gate skipped it. */
  NativeMemoryBlock.prototype.commit = function (hVec, margin) {
    if (this.gate && !this.gate.allow(margin)) return false;
    var md = this.memDim, id = this.inDim, C = this.channels, c, i, j, b, M, bk;
    var k = this._k, v = this._v, ku = this._ku, pred = this._pred;
    matvec(this.Wk, md, id, hVec, k);
    matvec(this.Wv, md, id, hVec, v);
    l2Norm(k, ku, md);
    var novelty = 0, beta, alpha, delta, base, erase, writeG;
    for (c = 0; c < C; c++) {
      b = this.routeBank(c, ku, true);
      M = this.M[c][b];
      for (i = 0; i < md; i++) {
        var s = 0; base = i * md;
        for (j = 0; j < md; j++) s += M[base + j] * ku[j];
        pred[i] = s;
      }
      novelty = 0;
      for (i = 0; i < md; i++) {
        var e = v[i] - pred[i];
        novelty += e * e;
      }
      novelty = sigmoid(Math.sqrt(novelty / md) * 2.0 - 0.5);
      alpha = this.forgetGate * (1.0 - (1.0 - this.decay) * novelty);
      erase = this.eraseGate * novelty;
      writeG = this.writeGate * this.writeRate * novelty;
      for (i = 0; i < md; i++) {
        base = i * md;
        delta = writeG * (v[i] - erase * pred[i]);
        for (j = 0; j < md; j++) M[base + j] = alpha * M[base + j] + delta * ku[j];
      }
      bk = this.bankKeys[c][b];
      for (i = 0; i < md; i++) bk[i] = bk[i] * 0.9 + ku[i] * 0.1;
    }
    this.writes++;
    return true;
  };

  /* margins (optional): parallel array of logit margins, one per hidden vector. Returns how many were written. */
  NativeMemoryBlock.prototype.commitMany = function (hList, margins) {
    var i, n = 0;
    for (i = 0; i < hList.length; i++) {
      if (this.commit(hList[i], margins ? margins[i] : undefined) !== false) n++;
    }
    return n;
  };

  /* Snapshot: "MEM2" + dims + gates + hyper W + matrices + bank keys + writes */
  NativeMemoryBlock.prototype.exportState = function () {
    var md = this.memDim, id = this.inDim, C = this.channels, B = this.banks;
    var hyperFloats = 4 * md * id;
    var matFloats = C * B * (md * md + md);
    var ab = new ArrayBuffer(32 + (hyperFloats + matFloats + 1) * 4);
    var dv = new DataView(ab);
    var f32 = new Float32Array(ab, 32);
    var off = 0, c, b;
    dv.setUint8(0, 77); dv.setUint8(1, 69); dv.setUint8(2, 77); dv.setUint8(3, 50); /* MEM2 */
    dv.setUint16(4, md, true);
    dv.setUint16(6, id, true);
    dv.setUint16(8, C, true);
    dv.setUint16(10, B, true);
    dv.setFloat32(12, this.forgetGate, true);
    dv.setFloat32(16, this.eraseGate, true);
    dv.setFloat32(20, this.writeGate, true);
    dv.setFloat32(24, this.outGate, true);
    dv.setUint32(28, this.writes >>> 0, true);
    f32.set(this.Wq, off); off += md * id;
    f32.set(this.Wk, off); off += md * id;
    f32.set(this.Wv, off); off += md * id;
    f32.set(this.Wout, off); off += md * id;
    for (c = 0; c < C; c++) {
      for (b = 0; b < B; b++) {
        f32.set(this.M[c][b], off); off += md * md;
        f32.set(this.bankKeys[c][b], off); off += md;
      }
    }
    return new Uint8Array(ab);
  };

  NativeMemoryBlock.prototype.importState = function (u8) {
    var ab = u8.buffer ? u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) : u8;
    var dv = new DataView(ab);
    var mag = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (mag !== "MEM2") throw new Error("Not a MEM2 state");
    var md = dv.getUint16(4, true), id = dv.getUint16(6, true);
    var C = dv.getUint16(8, true), B = dv.getUint16(10, true);
    if (md !== this.memDim || id !== this.inDim || C !== this.channels || B !== this.banks) {
      throw new Error("MEM2 dimension mismatch");
    }
    this.forgetGate = dv.getFloat32(12, true);
    this.eraseGate = dv.getFloat32(16, true);
    this.writeGate = dv.getFloat32(20, true);
    this.outGate = dv.getFloat32(24, true);
    this.writes = dv.getUint32(28, true);
    var f32 = new Float32Array(ab, 32), off = 0, c, b;
    this.Wq.set(f32.subarray(off, off + md * id)); off += md * id;
    this.Wk.set(f32.subarray(off, off + md * id)); off += md * id;
    this.Wv.set(f32.subarray(off, off + md * id)); off += md * id;
    this.Wout.set(f32.subarray(off, off + md * id)); off += md * id;
    for (c = 0; c < C; c++) {
      for (b = 0; b < B; b++) {
        this.M[c][b].set(f32.subarray(off, off + md * md)); off += md * md;
        this.bankKeys[c][b].set(f32.subarray(off, off + md)); off += md;
      }
    }
  };

  /* Cosine between read(query) in mem space and a committed value projection (for tests). */
  NativeMemoryBlock.prototype.readCosine = function (hQuery, hValue) {
    var md = this.memDim, id = this.inDim;
    var qOut = new Float32Array(md), vProj = this._tmp, vu = this._pred, i, dot = 0, nq = 0, nv = 0;
    this.read(hQuery, null);
    var outM = this._outM;
    for (i = 0; i < md; i++) { qOut[i] = outM[i]; nq += qOut[i] * qOut[i]; }
    matvec(this.Wv, md, id, hValue, vProj);
    l2Norm(vProj, vu, md);
    for (i = 0; i < md; i++) { dot += qOut[i] * vu[i]; nv += vu[i] * vu[i]; }
    return dot / (Math.sqrt(nq + 1e-12) * Math.sqrt(nv + 1e-12));
  };

  /* ======================================================================
     2. ADAPTIVE LOOP + MEMT WRAPPER FOR TINY3MODEL
     ======================================================================
     step() only reads memory into the residual and may loop layers.
     commitTurn() / internalizeExperience() write. */
  function installAdaptiveLoopAndMemT(model, opts) {
    opts = opts || {};
    if (!model || !model.loaded) throw new Error("Load Roy3Model before installing Adaptive Loop + MemT");
    var maxLoops = Math.max(1, opts.maxLoops || 3);
    var haltMargin = opts.haltMargin !== undefined ? opts.haltMargin : 2.0;
    var memBlock = null;
    if (opts.enableMemT !== false) {
      memBlock = opts.memBlock || new NativeMemoryBlock({
        inDim: model.D,
        memDim: opts.memDim || 32,
        channels: opts.memChannels || 2,
        banks: opts.memBanks || 4,
        seed: opts.memSeed || "EvelynMemT-1.0"
      });
    }
    /* Surprise gate (opts.surpriseMargin, setSurpriseGate): off unless asked, so default behavior is unchanged. */
    var gate;
    if (opts.surpriseGate instanceof SurpriseGate) gate = opts.surpriseGate;
    else if (memBlock && memBlock.gate && opts.surpriseMargin === undefined) gate = memBlock.gate;
    else gate = new SurpriseGate({ surpriseMargin: opts.surpriseMargin, unknownWrites: opts.surpriseUnknownWrites });
    if (memBlock) memBlock.gate = gate;
    /* Band 1: ContinuumMemory (surprise-gated Delta-Rule) alongside NativeMemoryBlock.
       Band 0 = KV/working; Band 2 = ManualForge/skills (host); Band 3 = .roy3 weights (host). */
    var continuum = null;
    var continuumOut = null;
    if (opts.continuum !== false && Omega && Omega.ContinuumMemory) {
      continuum = opts.continuumMemory || new Omega.ContinuumMemory({
        D: model.D,
        decay: opts.continuumDecay,
        eta: opts.continuumEta,
        surpriseGate: opts.continuumSurpriseGate
      });
      continuumOut = new Float32Array(model.D);
    }
    var turnMargins = [];
    var D = model.D, L = model.L, H = model.H, HD = model.HD, HID = model.HID;
    var origStep = model.step.bind(model);
    var memOut = new Float32Array(D);
    var loopStats = { tokens: 0, totalLoops: 0, earlyExits: 0 };
    var turnHidden = [];
    var captureTurn = false;
    var memoryRead = true;

    function runLayerPass(p, gateAlpha) {
      var l, h, i, j;
      var kvDim = (model._turbo && model._turbo.kvDim) ? model._turbo.kvDim : D;
      var nLoops = model.trainLoops || 1;
      /* Extra residual pass writes into the last loop's virtual KV banks. */
      var passBase = (nLoops - 1) * L;
      for (l = 0; l < L; l++) {
        var vl = passBase + l;
        model._norm(model.bx, model.g1[l], model.bh);
        model._matvec(model.wk[l], model.bh, model.bt);
        if (model.useRoPE && typeof model._applyRoPE === "function") model._applyRoPE(model.bt, p);
        if (typeof model._store === "function" && kvDim === D) {
          model.ks[vl][p] = model._store(model.kc[vl], p * kvDim, model.bt);
        } else {
          var bigK = 0.0, ii, vv;
          for (ii = 0; ii < kvDim; ii++) { vv = model.bt[ii] < 0 ? -model.bt[ii] : model.bt[ii]; if (vv > bigK) bigK = vv; }
          if (bigK < 1e-20) bigK = 1e-20;
          var kScale = 127.0 / bigK;
          for (ii = 0; ii < kvDim; ii++) { vv = model.bt[ii] * kScale; model.kc[vl][p * kvDim + ii] = (vv < 0 ? vv - 0.5 : vv + 0.5) | 0; }
          model.ks[vl][p] = bigK / 127.0;
        }
        model._matvec(model.wv[l], model.bh, model.bt);
        if (typeof model._store === "function" && kvDim === D) {
          model.vs[vl][p] = model._store(model.vc[vl], p * kvDim, model.bt);
        } else {
          var bigV = 0.0;
          for (ii = 0; ii < kvDim; ii++) { vv = model.bt[ii] < 0 ? -model.bt[ii] : model.bt[ii]; if (vv > bigV) bigV = vv; }
          if (bigV < 1e-20) bigV = 1e-20;
          var vScale = 127.0 / bigV;
          for (ii = 0; ii < kvDim; ii++) { vv = model.bt[ii] * vScale; model.vc[vl][p * kvDim + ii] = (vv < 0 ? vv - 0.5 : vv + 0.5) | 0; }
          model.vs[vl][p] = bigV / 127.0;
        }
        model._matvec(model.wq[l], model.bh, model.bq);
        if (model.useRoPE && typeof model._applyRoPE === "function") model._applyRoPE(model.bq, p);

        var kcl = model.kc[vl], vcl = model.vc[vl], ksl = model.ks[vl], vsl = model.vs[vl];
        var kvGroup = (model._turbo && model._turbo.kvHeads) ? ((H / model._turbo.kvHeads) | 0) : 1;
        for (h = 0; h < H; h++) {
          var ho = h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
          for (j = 0; j <= p; j++) {
            var kp = j * kvDim + kvOff, s = 0.0;
            for (i = 0; i < HD; i++) s += model.bq[ho + i] * kcl[kp + i];
            s = (s * ksl[j]) / model.attDiv;
            model.bs[j] = s; if (s > big) big = s;
          }
          var sum = 0.0;
          for (j = 0; j <= p; j++) {
            var df = model.bs[j] - big;
            model.bs[j] = df < -60 ? 0.0 : Math.exp(df);
            sum += model.bs[j];
          }
          for (i = 0; i < HD; i++) model.ba[ho + i] = 0.0;
          for (j = 0; j <= p; j++) {
            if (model.bs[j] === 0.0) continue;
            var vp = j * kvDim + kvOff, wgt = (model.bs[j] * vsl[j]) / sum;
            for (i = 0; i < HD; i++) model.ba[ho + i] += wgt * vcl[vp + i];
          }
        }
        model._matvec(model.wo[l], model.ba, model.bt);
        for (i = 0; i < D; i++) model.bx[i] += gateAlpha * model.bt[i];
        model._norm(model.bx, model.g2[l], model.bh);
        model._matvec(model.f1[l], model.bh, model.bm);
        for (i = 0; i < HID; i++) if (model.bm[i] < 0) model.bm[i] = 0;
        if (typeof model._matvecSparse === "function") model._matvecSparse(model.f2[l], model.bm, model.bt);
        else model._matvec(model.f2[l], model.bm, model.bt);
        for (i = 0; i < D; i++) model.bx[i] += gateAlpha * model.bt[i];
      }
    }

    function currentMargin() {
      var sc = model.score, best = 0, second = 1, i;
      if (sc[1] > sc[0]) { best = 1; second = 0; }
      for (i = 2; i < model.VOCAB; i++) {
        if (sc[i] > sc[best]) { second = best; best = i; }
        else if (sc[i] > sc[second]) { second = i; }
      }
      return sc[best] - sc[second];
    }

    /* Unified uncertainty signal: model._uncertainty.lastMargin when the model keeps one. */
    function sharedMargin() {
      var u = model._uncertainty;
      if (u && typeof u.lastMargin === "number" && isFinite(u.lastMargin)) return u.lastMargin;
      return NaN;
    }

    model.step = function (tok, p, needLogits) {
      var willTouchBx = !!(memBlock && memoryRead) ||
        ((model.trainLoops || 1) <= 1 && maxLoops > 1 && needLogits !== false);
      /* Skip LM-head inside origStep when we will recompute after memory write. */
      origStep(tok, p, willTouchBx ? false : needLogits);
      loopStats.tokens++;
      loopStats.totalLoops++;

      var i, memWrote = false;
      if (memBlock && memoryRead) {
        memBlock.read(this.bx, memOut);
        for (i = 0; i < D; i++) this.bx[i] += memOut[i];
        memWrote = true;
      }
      if (continuum && memoryRead) {
        continuum.read(this.bx, continuumOut);
        for (i = 0; i < D; i++) this.bx[i] += continuumOut[i];
        memWrote = true;
      }
      var capIdx = -1;
      if (captureTurn && memBlock) {
        var snap = new Float32Array(D);
        snap.set(this.bx);
        turnHidden.push(snap);
        capIdx = turnHidden.length - 1;
        turnMargins[capIdx] = NaN;
      }

      /* Loop-pretrained Echoes (trainLoops > 1) already ran N full passes inside Roy3Model.step; do not add the damp residual hack. */
      if ((model.trainLoops || 1) <= 1 && maxLoops > 1 && needLogits !== false) {
        for (var lp = 1; lp < maxLoops; lp++) {
          if (needLogits !== "headsOnly" && currentMargin() >= haltMargin) {
            loopStats.earlyExits++;
            break;
          }
          runLayerPass(p, 0.5 / lp);
          if (memBlock && memoryRead) {
            memBlock.read(this.bx, memOut);
            for (i = 0; i < D; i++) this.bx[i] += memOut[i];
            memWrote = true;
          }
          loopStats.totalLoops++;
        }
      }

      /* Always recompute logits/heads after any bx write so MemT is never a silent no-op. */
      if (needLogits !== false && (memWrote || willTouchBx)) {
        this._norm(this.bx, this.gf, this.bh);
        if (needLogits !== "headsOnly") this._matvec(this.emb, this.bh, this.score);
        if (this.headW) {
          this._matvec(this.headW, this.bh, this.headOut);
          for (i = 0; i < this.NHEADS; i++) this.headOut[i] += this.headB[i];
        }
      }

      /* Record the margin of this token for the surprise gate (only while capturing a turn). */
      if (capIdx >= 0 && gate.enabled) {
        var mg = sharedMargin();
        if (!isFinite(mg) && needLogits !== false && needLogits !== "headsOnly") mg = currentMargin();
        turnMargins[capIdx] = mg;
      }
    };

    model.beginMemCapture = function () {
      turnHidden = [];
      turnMargins = [];
      captureTurn = true;
    };
    model.endMemCapture = function () {
      captureTurn = false;
      return turnHidden;
    };
    /* hList / margins optional. Gate off: every vector is written and list.length is returned (old behavior).
       Gate on: only vectors whose margin is below the threshold are written; returns how many were written. */
    model.commitTurn = function (hList, margins) {
      var list = hList || turnHidden;
      var n = 0, ci;
      if (memBlock) {
        var ms = margins || (hList ? null : turnMargins);
        n = memBlock.commitMany(list, gate.enabled ? ms : null);
        if (!gate.enabled) n = list.length;
      }
      /* Band 1 ContinuumMemory: write each captured hidden as (k=v=hidden). */
      if (continuum && list && list.length) {
        for (ci = 0; ci < list.length; ci++) continuum.write(list[ci], list[ci]);
      }
      turnHidden = [];
      turnMargins = [];
      return n;
    };
    model.getContinuumMemory = function () { return continuum; };
    model.setSurpriseGate = function (v) { gate.set(v); return gate.stats(); };
    model.getSurpriseGate = function () { return gate.stats(); };
    model.surpriseGate = gate;
    model.setMemoryRead = function (on) { memoryRead = !!on; };
    model.getMemoryRead = function () { return memoryRead; };

    model.internalizeExperience = function (experienceText) {
      if (!memBlock) return 0;
      var toks = (typeof this._encode === "function")
        ? this._encode(experienceText)
        : T3.encodeTokens(experienceText, this.VOCAB);
      var i;
      this.reset();
      turnHidden = [];
      turnMargins = [];
      captureTurn = true;
      for (i = 0; i < toks.length && i < this.CTX - 2; i++) {
        origStep(toks[i], i, false);
        var snap = new Float32Array(D);
        snap.set(this.bx);
        turnHidden.push(snap);
        if (gate.enabled) {
          /* origStep skipped the LM head: read the margin from the hidden state, or from the shared signal. */
          var mg = sharedMargin();
          if (!isFinite(mg)) {
            this._norm(this.bx, this.gf, this.bh);
            this._matvec(this.emb, this.bh, this.score);
            mg = currentMargin();
          }
          turnMargins.push(mg);
        }
      }
      captureTurn = false;
      var nWritten = memBlock.commitMany(turnHidden, gate.enabled ? turnMargins : null);
      var n = gate.enabled ? nWritten : turnHidden.length;
      turnHidden = [];
      turnMargins = [];
      this.reset();
      return n;
    };

    model.commitText = function (text) {
      return model.internalizeExperience(text);
    };

    model.memT = memBlock;
    model.loopStats = loopStats;
    return {
      maxLoops: maxLoops,
      haltMargin: haltMargin,
      memBanks: memBlock ? memBlock.banks : 0,
      memChannels: memBlock ? memBlock.channels : 0,
      memDim: memBlock ? memBlock.memDim : 0,
      byteSize: memBlock ? memBlock.byteSize() : 0,
      surpriseGate: gate.stats()
    };
  }

  /* ======================================================================
     3. MemTSession — chat with enableMemory, save/resume, empty transcript
     ====================================================================== */
  function MemTSession(model, opts) {
    opts = opts || {};
    if (!model || !model.loaded) throw new Error("MemTSession needs a loaded Roy3Model");
    this.model = model;
    this.messages = [];
    this.closed = false;
    this.maxReply = opts.maxReply || 48;
    this._memoryRead = true;
    if (!model.memT) {
      installAdaptiveLoopAndMemT(model, opts);
    }
    if (opts.state) {
      model.memT.importState(opts.state);
      this.messages = [];
    }
    if (typeof model.setMemoryRead === "function") model.setMemoryRead(true);
  }

  MemTSession.prototype.setMemoryRead = function (on) {
    this._memoryRead = !!on;
    if (typeof this.model.setMemoryRead === "function") this.model.setMemoryRead(this._memoryRead);
  };

  MemTSession.prototype._generate = function (prompt) {
    var m = this.model;
    if (typeof m.beginMemCapture === "function") m.beginMemCapture();
    m.reset();
    var r = m.thinkWithMargin(prompt, this.maxReply);
    if (typeof m.endMemCapture === "function") m.endMemCapture();
    return r && r.text !== undefined ? r.text : String(r || "");
  };

  MemTSession.prototype.chat = function (text, opts) {
    if (this.closed) throw new Error("MemTSession is closed");
    opts = opts || {};
    var enableMemory = !!opts.enableMemory;
    var user = String(text || "");
    this.messages.push({ role: "user", content: user });

    var prompt;
    if (this._memoryRead) {
      prompt = user;
    } else {
      prompt = this.messages.map(function (msg) {
        return (msg.role === "user" ? "User: " : "Assistant: ") + msg.content;
      }).join("\n") + "\nAssistant:";
    }

    if (typeof this.model.setMemoryRead === "function") this.model.setMemoryRead(this._memoryRead);
    var answer = this._generate(prompt);
    this.messages.push({ role: "assistant", content: answer });

    if (enableMemory) {
      if (typeof this.model.commitTurn === "function") this.model.commitTurn();
      this.messages = [];
    }
    return answer;
  };

  MemTSession.prototype.commitText = function (text) {
    if (this.closed) throw new Error("MemTSession is closed");
    if (typeof this.model.commitText === "function") return this.model.commitText(text);
    return 0;
  };

  MemTSession.prototype.saveState = function () {
    if (this.closed) throw new Error("MemTSession is closed");
    if (!this.model.memT) throw new Error("No memory block");
    if (typeof this.model.commitTurn === "function") this.model.commitTurn();
    return this.model.memT.exportState();
  };

  MemTSession.prototype.close = function () {
    this.closed = true;
    this.messages = [];
  };

  /* ======================================================================
     4. Canvas pixel sanity probe
     ====================================================================== */
  function checkCanvasPixels(rgba, width, height, prevRgba) {
    var nPix = width * height, step = Math.max(1, (nPix / 4096) | 0);
    var sumL = 0, sumL2 = 0, clipped = 0, dark = 0, sampled = 0, diffSum = 0, i, idx;
    for (i = 0; i < nPix; i += step) {
      idx = i << 2;
      var r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
      var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumL += lum; sumL2 += lum * lum;
      if (lum > 248) clipped++;
      if (lum < 6) dark++;
      if (prevRgba) diffSum += Math.abs(r - prevRgba[idx]) + Math.abs(g - prevRgba[idx + 1]) + Math.abs(b - prevRgba[idx + 2]);
      sampled++;
    }
    var mean = sumL / Math.max(1, sampled);
    var std = Math.sqrt(Math.max(0, sumL2 / Math.max(1, sampled) - mean * mean));
    var errors = [];
    if (std < 5.0) errors.push("Pixel check: frame appears blank or flat monochrome (lumStd=" + std.toFixed(1) + ").");
    if (clipped / sampled > 0.75) errors.push("Pixel check: overexposed/blown-out white frame (" + Math.round(100 * clipped / sampled) + "% clipped).");
    if (dark / sampled > 0.96) errors.push("Pixel check: nearly pitch-black frame (" + Math.round(100 * dark / sampled) + "% dark).");
    var motionMean = prevRgba ? (diffSum / Math.max(1, sampled * 3)) : null;
    if (prevRgba && motionMean < 0.25) errors.push("Pixel check: animation appears frozen (mean pixel delta=" + motionMean.toFixed(3) + " between frames).");
    return { ok: errors.length === 0, meanLum: Number(mean.toFixed(1)), lumStd: Number(std.toFixed(1)), motionDelta: motionMean, errors: errors };
  }

  var API = {
    SurpriseGate: SurpriseGate,
    NativeMemoryBlock: NativeMemoryBlock,
    installAdaptiveLoopAndMemT: installAdaptiveLoopAndMemT,
    MemTSession: MemTSession,
    checkCanvasPixels: checkCanvasPixels
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMemtLoop = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
