/* evelyn_kernel_tune.js - Try a few matmul / ternary block sizes on this machine; keep the
   fastest that matches the reference output bit for bit. Written fresh from Magnitude /
   Greenwald kernel-tune ideas. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var RSI = null;
  try { RSI = isNode ? require("./evelyn_infra_rsi.js") : root.EvelynInfraRSI; } catch (eR) { RSI = null; }

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") return performance.now();
    return Date.now();
  }

  /* A candidate that wins the quick single pass must also win an interleaved A/B/A/B run against the
     reference by >= 2.5 sigma (InfraRSI) before it is kept; otherwise the reference stays. Without
     evelyn_infra_rsi.js the reference is kept (nothing unverified is chosen). Tries the two fastest. */
  function confirmBest(results, refThunk, candThunk, opts) {
    opts = opts || {};
    var ranked = [], i, v, verify = [], tries = 0, rr;
    for (i = 0; i < results.length; i++) if (results[i].kind === "blocked" && results[i].match && results[i].ms !== null) ranked.push(results[i]);
    ranked.sort(function (a, b) { return a.ms - b.ms; });
    if (opts.verify === false) return { best: ranked.length ? { block: ranked[0].block, ms: ranked[0].ms, kind: "blocked", verified: false } : null, verify: verify };
    if (!RSI) return { best: null, verify: verify, note: "no infra_rsi: reference kept" };
    for (i = 0; i < ranked.length && tries < 2; i++, tries++) {
      rr = ranked[i];
      if (opts.bank && opts.bank.knownBad(opts.bankKey + ":" + rr.block, 2)) { verify.push({ block: rr.block, skipped: "bank: known bad on this hardware" }); continue; }
      v = RSI.verifyInterleaved(refThunk, candThunk(rr.block), {
        rounds: opts.rounds || 8, minSampleMs: opts.minSampleMs || 0.2,
        sigmaGate: opts.sigmaGate, equal: bitsEq
      });
      verify.push({ block: rr.block, ok: v.ok, sigma: v.sigma, reason: v.reason, speedup: v.speedup });
      if (opts.bank) opts.bank.record(opts.bankKey + ":" + rr.block, { ok: v.ok, sigma: v.sigma, gain: v.gain });
      if (v.ok) return { best: { block: rr.block, ms: rr.ms, kind: "blocked", verified: true, sigma: v.sigma }, verify: verify };
    }
    return { best: null, verify: verify };
  }

  function bitsEq(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    var ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    var i;
    for (i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
    return true;
  }

  /* Reference dense matvec: y[r] = sum_c W[r,c] * x[c] * scale[r] */
  function matvecRef(W, x, scale, rows, cols, y) {
    var r, c, s, base;
    for (r = 0; r < rows; r++) {
      s = 0; base = r * cols;
      for (c = 0; c < cols; c++) s += W[base + c] * x[c];
      y[r] = s * (scale ? scale[r] : 1);
    }
  }

  /* Blocked matvec: process columns in blocks of B for cache locality. */
  function matvecBlocked(W, x, scale, rows, cols, y, B) {
    var r, c, s, base, cEnd, cc;
    for (r = 0; r < rows; r++) y[r] = 0;
    for (c = 0; c < cols; c += B) {
      cEnd = Math.min(cols, c + B);
      for (r = 0; r < rows; r++) {
        s = y[r]; base = r * cols;
        for (cc = c; cc < cEnd; cc++) s += W[base + cc] * x[cc];
        y[r] = s;
      }
    }
    if (scale) for (r = 0; r < rows; r++) y[r] *= scale[r];
  }

  /* Ternary packed: weights in {-1,0,1} packed 4 per byte; reference expand then multiply. */
  function ternaryRef(packed, x, rows, cols, y) {
    var r, c, s, base, byte, shift, w, bi;
    for (r = 0; r < rows; r++) {
      s = 0; base = r * cols;
      for (c = 0; c < cols; c++) {
        bi = (base + c) >> 2;
        shift = ((base + c) & 3) * 2;
        byte = packed[bi] || 0;
        w = (byte >> shift) & 3;
        if (w === 1) s += x[c];
        else if (w === 2) s -= x[c];
        /* 0 and 3 = zero */
      }
      y[r] = s;
    }
  }

  function ternaryBlocked(packed, x, rows, cols, y, B) {
    var r, c, s, base, byte, shift, w, bi, cEnd, cc;
    for (r = 0; r < rows; r++) y[r] = 0;
    for (c = 0; c < cols; c += B) {
      cEnd = Math.min(cols, c + B);
      for (r = 0; r < rows; r++) {
        s = y[r]; base = r * cols;
        for (cc = c; cc < cEnd; cc++) {
          bi = (base + cc) >> 2;
          shift = ((base + cc) & 3) * 2;
          byte = packed[bi] || 0;
          w = (byte >> shift) & 3;
          if (w === 1) s += x[cc];
          else if (w === 2) s -= x[cc];
        }
        y[r] = s;
      }
    }
  }

  function fillRandom(arr, seed) {
    var s = seed >>> 0 || 1, i;
    for (i = 0; i < arr.length; i++) {
      s ^= (s << 13) >>> 0; s >>>= 0; s ^= s >>> 17; s ^= (s << 5) >>> 0; s >>>= 0;
      arr[i] = ((s >>> 0) / 4294967296) * 2 - 1;
    }
  }

  function tuneMatvec(opts) {
    opts = opts || {};
    var rows = opts.rows || 64, cols = opts.cols || 64;
    var blocks = opts.blocks || [8, 16, 32, 64];
    var reps = opts.reps || 40;
    var W = new Float32Array(rows * cols), x = new Float32Array(cols);
    var scale = new Float32Array(rows), yRef = new Float32Array(rows), y = new Float32Array(rows);
    var i, b, t0, ms, best = null, results = [];
    fillRandom(W, 11); fillRandom(x, 22); fillRandom(scale, 33);
    for (i = 0; i < scale.length; i++) scale[i] = 0.5 + Math.abs(scale[i]) * 0.5;
    matvecRef(W, x, scale, rows, cols, yRef);
    t0 = nowMs();
    for (i = 0; i < reps; i++) matvecRef(W, x, scale, rows, cols, y);
    var refMs = Math.max(0.001, nowMs() - t0);
    results.push({ block: 0, ms: refMs, match: true, kind: "ref" });

    for (b = 0; b < blocks.length; b++) {
      matvecBlocked(W, x, scale, rows, cols, y, blocks[b]);
      if (!bitsEq(y, yRef)) {
        results.push({ block: blocks[b], ms: null, match: false, kind: "blocked" });
        continue;
      }
      t0 = nowMs();
      for (i = 0; i < reps; i++) matvecBlocked(W, x, scale, rows, cols, y, blocks[b]);
      ms = Math.max(0.001, nowMs() - t0);
      results.push({ block: blocks[b], ms: ms, match: true, kind: "blocked" });
      if (!best || ms < best.ms) best = { block: blocks[b], ms: ms, kind: "blocked" };
    }
    var conf = confirmBest(results, function () { matvecRef(W, x, scale, rows, cols, yRef); return yRef; },
      function (blk) { return function () { matvecBlocked(W, x, scale, rows, cols, y, blk); return y; }; },
      { verify: opts.verify, rounds: opts.verifyRounds, sigmaGate: opts.sigmaGate, bank: opts.bank, bankKey: "matvec:" + rows + "x" + cols });
    best = (conf.best && conf.best.ms < refMs) ? conf.best : { block: 0, ms: refMs, kind: "ref" };
    return { best: best, results: results, refMs: refMs, verify: conf.verify };
  }

  function tuneTernary(opts) {
    opts = opts || {};
    var rows = opts.rows || 32, cols = opts.cols || 64;
    var blocks = opts.blocks || [8, 16, 32];
    var reps = opts.reps || 40;
    var packed = new Uint8Array(Math.ceil(rows * cols / 4));
    var x = new Float32Array(cols), yRef = new Float32Array(rows), y = new Float32Array(rows);
    var i, b, t0, ms, best = null, results = [];
    fillRandom(x, 44);
    for (i = 0; i < packed.length; i++) packed[i] = (i * 37 + 11) & 0xff;
    ternaryRef(packed, x, rows, cols, yRef);
    t0 = nowMs();
    for (i = 0; i < reps; i++) ternaryRef(packed, x, rows, cols, y);
    var refMs = Math.max(0.001, nowMs() - t0);
    results.push({ block: 0, ms: refMs, match: true, kind: "ref" });
    for (b = 0; b < blocks.length; b++) {
      ternaryBlocked(packed, x, rows, cols, y, blocks[b]);
      if (!bitsEq(y, yRef)) {
        results.push({ block: blocks[b], ms: null, match: false, kind: "blocked" });
        continue;
      }
      t0 = nowMs();
      for (i = 0; i < reps; i++) ternaryBlocked(packed, x, rows, cols, y, blocks[b]);
      ms = Math.max(0.001, nowMs() - t0);
      results.push({ block: blocks[b], ms: ms, match: true, kind: "blocked" });
      if (!best || ms < best.ms) best = { block: blocks[b], ms: ms, kind: "blocked" };
    }
    var conf = confirmBest(results, function () { ternaryRef(packed, x, rows, cols, yRef); return yRef; },
      function (blk) { return function () { ternaryBlocked(packed, x, rows, cols, y, blk); return y; }; },
      { verify: opts.verify, rounds: opts.verifyRounds, sigmaGate: opts.sigmaGate, bank: opts.bank, bankKey: "ternary:" + rows + "x" + cols });
    best = (conf.best && conf.best.ms < refMs) ? conf.best : { block: 0, ms: refMs, kind: "ref" };
    return { best: best, results: results, refMs: refMs, verify: conf.verify };
  }

  function tuneAll(opts) {
    return { matvec: tuneMatvec(opts), ternary: tuneTernary(opts) };
  }

  var API = {
    matvecRef: matvecRef,
    matvecBlocked: matvecBlocked,
    ternaryRef: ternaryRef,
    ternaryBlocked: ternaryBlocked,
    bitsEq: bitsEq,
    tuneMatvec: tuneMatvec,
    tuneTernary: tuneTernary,
    tuneAll: tuneAll
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynKernelTune = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
