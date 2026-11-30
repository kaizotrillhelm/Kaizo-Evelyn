/* evelyn_hotpath.js - Record up to 500 calls of a pure Evelyn function; derive empty / huge /
   non-finite edge cases; enable a faster twin only when every replay matches and the twin is
   faster by >= 2.5 sigma in an interleaved A/B/A/B run (evelyn_infra_rsi.js, required). Disable returns the original. Twin is an existing C89/WASM path or a plain
   faster JS twin the caller supplies — not a new Rust crate. Written fresh from fast-anything
   ideas (MIT). Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var RSI = null;
  try { RSI = isNode ? require("./evelyn_infra_rsi.js") : root.EvelynInfraRSI; } catch (eR) { RSI = null; }

  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b) return false;
    if (a && b && typeof a === "object") {
      if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) return false;
      if (typeof a.length === "number" && typeof b.length === "number") {
        if (a.length !== b.length) return false;
        var i;
        for (i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
        return true;
      }
      var ka = Object.keys(a), kb = Object.keys(b), j;
      if (ka.length !== kb.length) return false;
      for (j = 0; j < ka.length; j++) if (!deepEq(a[ka[j]], b[ka[j]])) return false;
      return true;
    }
    if (typeof a === "number" && typeof b === "number") {
      if (!isFinite(a) && !isFinite(b)) return String(a) === String(b);
      return a === b;
    }
    return false;
  }

  function classifyArg(arg) {
    if (arg === null || arg === undefined) return "empty";
    if (typeof arg === "number" && !isFinite(arg)) return "nonfinite";
    if (typeof arg === "string" && arg.length === 0) return "empty";
    if (typeof arg === "string" && arg.length > 10000) return "huge";
    if (arg && typeof arg.length === "number" && arg.length === 0) return "empty";
    if (arg && typeof arg.length === "number" && arg.length > 10000) return "huge";
    return "normal";
  }

  function HotPath(opts) {
    opts = opts || {};
    this.maxCalls = opts.maxCalls || 500;
    this.original = null;
    this.twin = null;
    this.records = [];
    this.enabled = false;
    this.cases = { empty: 0, huge: 0, nonfinite: 0, normal: 0 };
    this.lastReport = null;
  }

  HotPath.prototype.wrap = function (fn) {
    var self = this;
    this.original = fn;
    return function () {
      var args = Array.prototype.slice.call(arguments), out, i, c;
      out = self.enabled && self.twin ? self.twin.apply(this, args) : self.original.apply(this, args);
      if (!self.enabled && self.records.length < self.maxCalls) {
        for (i = 0; i < args.length; i++) {
          c = classifyArg(args[i]);
          self.cases[c] = (self.cases[c] || 0) + 1;
        }
        self.records.push({ args: args, out: out });
      }
      return out;
    };
  };

  HotPath.prototype.setTwin = function (twinFn) {
    this.twin = twinFn;
    return this;
  };

  /* Replay every recorded call through original and twin; twin must match and be faster. */
  HotPath.prototype.tryEnable = function (opts) {
    opts = opts || {};
    var i, r, got, self = this, orig = this.original, twin = this.twin, recs = this.records, v;
    this.lastReport = { ok: false, reason: "", matched: 0, origMs: 0, twinMs: 0, sigma: 0, verify: null };
    if (!RSI) {
      this.lastReport.reason = "evelyn_infra_rsi.js not loaded (interleaved 2.5-sigma verify is required)";
      this.enabled = false;
      return this.lastReport;
    }
    if (!this.original || !this.twin) {
      this.lastReport.reason = "missing original or twin";
      this.enabled = false;
      return this.lastReport;
    }
    if (!this.records.length) {
      this.lastReport.reason = "no recorded calls";
      this.enabled = false;
      return this.lastReport;
    }
    for (i = 0; i < this.records.length; i++) {
      r = this.records[i];
      got = this.twin.apply(null, r.args);
      if (!deepEq(got, r.out)) {
        this.lastReport.reason = "twin mismatch at call " + i;
        this.enabled = false;
        return this.lastReport;
      }
      this.lastReport.matched++;
    }
    /* Speed: interleaved A/B/A/B replay of every recorded call, >= 2.5 sigma (InfraRSI), not one pass.
       The replays return the sum of numeric results so the engine cannot drop the calls; the
       per-call parity was already proven above, so the two thunks must also agree on that sum. */
    function replay(fn) {
      return function () {
        var k, s = 0, o;
        for (k = 0; k < recs.length; k++) { o = fn.apply(null, recs[k].args); if (typeof o === "number" && isFinite(o)) s += o; }
        return s;
      };
    }
    v = RSI.verifyInterleaved(replay(orig), replay(twin), {
      rounds: opts.rounds || 10,
      sigmaGate: opts.sigmaGate !== undefined ? opts.sigmaGate : RSI.SIGMA_GATE,
      minGain: opts.minGain || 0,
      minSampleMs: opts.minSampleMs,
      contract: opts.contract,
      scope: opts.scope
    });
    this.lastReport.verify = v;
    this.lastReport.sigma = v.sigma;
    this.lastReport.origMs = v.meanAms * v.iters;
    this.lastReport.twinMs = v.meanBms * v.iters;
    if (opts.bank) opts.bank.record("hotpath:" + (opts.key || (orig.name || "fn")), { ok: v.ok, sigma: v.sigma, gain: v.gain });
    if (!v.ok) {
      this.lastReport.reason = "twin not faster (" + v.reason + ")";
      self.enabled = false;
      return this.lastReport;
    }
    this.enabled = true;
    this.lastReport.ok = true;
    this.lastReport.reason = "enabled";
    return this.lastReport;
  };

  HotPath.prototype.disable = function () {
    this.enabled = false;
    return this.original;
  };

  HotPath.prototype.edgeCases = function () {
    return {
      empty: this.cases.empty || 0,
      huge: this.cases.huge || 0,
      nonfinite: this.cases.nonfinite || 0,
      normal: this.cases.normal || 0,
      recorded: this.records.length
    };
  };

  var API = {
    HotPath: HotPath,
    deepEq: deepEq,
    classifyArg: classifyArg
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynHotPath = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
