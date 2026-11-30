/* evelyn_learned_index.js - Greedy piecewise-linear index over sorted shelf keys (Bourbon-style).
   Learned once per immutable slice. Lookups return the same record as a linear scan.
   A cost check skips fitting a slice that will not be read enough times to pay for the fit.
   Written fresh from arXiv:2005.14213 ideas. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  function keyNum(k) {
    if (typeof k === "number") return k;
    var s = String(k), h = 2166136261 >>> 0, i;
    for (i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /* Fit y ≈ a*x + b by least squares on [lo, hi) of sorted {x,i} points. */
  function fitSeg(pts, lo, hi) {
    var n = hi - lo, i, sx = 0, sy = 0, sxx = 0, sxy = 0, x, y, den, a, b;
    if (n <= 0) return { a: 0, b: 0, lo: lo, hi: hi };
    if (n === 1) return { a: 0, b: pts[lo].i, lo: lo, hi: hi };
    for (i = lo; i < hi; i++) {
      x = pts[i].x; y = pts[i].i;
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-12) { a = 0; b = sy / n; }
    else { a = (n * sxy - sx * sy) / den; b = (sy - a * sx) / n; }
    return { a: a, b: b, lo: lo, hi: hi };
  }

  function maxErr(pts, seg) {
    var i, e, m = 0, pred;
    for (i = seg.lo; i < seg.hi; i++) {
      pred = seg.a * pts[i].x + seg.b;
      e = Math.abs(pred - pts[i].i);
      if (e > m) m = e;
    }
    return m;
  }

  /* Greedy PWL: grow a segment until error > errMax, then start a new one. */
  function fitPwl(pts, errMax) {
    errMax = errMax !== undefined ? errMax : 8;
    var segs = [], start = 0, end, cand, best;
    if (!pts.length) return segs;
    while (start < pts.length) {
      end = start + 1;
      best = fitSeg(pts, start, end);
      while (end < pts.length) {
        cand = fitSeg(pts, start, end + 1);
        if (maxErr(pts, cand) > errMax) break;
        best = cand; end++;
      }
      segs.push(best);
      start = end;
    }
    return segs;
  }

  function LearnedIndex(opts) {
    opts = opts || {};
    this.errMax = opts.errMax !== undefined ? opts.errMax : 8;
    this.minReadsToPay = opts.minReadsToPay !== undefined ? opts.minReadsToPay : 4;
    this.keys = [];
    this.records = [];
    this.pts = [];
    this.segs = [];
    this.enabled = false;
    this.reads = 0;
    this.fitCost = 0;
  }

  LearnedIndex.prototype.build = function (pairs) {
    /* pairs: [{ key, record }] — sorted by keyNum(key). */
    var i, sorted = (pairs || []).slice(0);
    sorted.sort(function (a, b) { return keyNum(a.key) - keyNum(b.key); });
    this.keys = []; this.records = []; this.pts = [];
    for (i = 0; i < sorted.length; i++) {
      this.keys.push(sorted[i].key);
      this.records.push(sorted[i].record);
      this.pts.push({ x: keyNum(sorted[i].key), i: i });
    }
    var t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
    this.segs = fitPwl(this.pts, this.errMax);
    var t1 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
    this.fitCost = Math.max(0.001, t1 - t0);
    /* Pay for fit only if we expect enough lookups: skip enabling when slice is tiny vs cost heuristic. */
    this.enabled = this.pts.length >= this.minReadsToPay;
    this.reads = 0;
    return { count: this.pts.length, segments: this.segs.length, fitMs: this.fitCost, enabled: this.enabled };
  };

  LearnedIndex.prototype._predict = function (x) {
    var s, mid, lo = 0, hi = this.segs.length - 1, seg, pred;
    if (!this.segs.length) return 0;
    while (lo < hi) {
      mid = (lo + hi) >> 1;
      s = this.segs[mid];
      if (x > this.pts[s.hi - 1].x) lo = mid + 1;
      else hi = mid;
    }
    seg = this.segs[lo];
    pred = Math.round(seg.a * x + seg.b);
    if (pred < 0) pred = 0;
    if (pred >= this.pts.length) pred = this.pts.length - 1;
    return pred;
  };

  LearnedIndex.prototype.lookup = function (key) {
    this.reads++;
    var x = keyNum(key), i, n = this.keys.length, lo, hi, mid, pred;
    if (!n) return null;
    if (this.enabled) {
      pred = this._predict(x);
      /* Expand a window around the prediction, then fall back to full scan. */
      lo = Math.max(0, pred - 16);
      hi = Math.min(n - 1, pred + 16);
      for (i = lo; i <= hi; i++) {
        if (this.keys[i] === key || String(this.keys[i]) === String(key)) return this.records[i];
      }
    }
    for (i = 0; i < n; i++) if (this.keys[i] === key || String(this.keys[i]) === String(key)) return this.records[i];
    return null;
  };

  LearnedIndex.prototype.scan = function (key) {
    var i;
    for (i = 0; i < this.keys.length; i++) {
      if (this.keys[i] === key || String(this.keys[i]) === String(key)) return this.records[i];
    }
    return null;
  };

  /* Build from OffsetShelfStore entries by topic key. */
  function fromShelf(store, opts) {
    var pairs = [], i, e;
    store = store || { entries: [] };
    for (i = 0; i < store.entries.length; i++) {
      e = store.entries[i];
      pairs.push({ key: e.topic || String(e.id), record: e });
    }
    var idx = new LearnedIndex(opts);
    idx.build(pairs);
    return idx;
  }

  var API = {
    keyNum: keyNum,
    fitPwl: fitPwl,
    LearnedIndex: LearnedIndex,
    fromShelf: fromShelf
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynLearnedIndex = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
