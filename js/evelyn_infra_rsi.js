/* evelyn_infra_rsi.js - InfraRSI verification for Evelyn: a candidate (a faster twin, a tuned
   block size, an invented mutation) is accepted only when it is measured to be better on THIS
   machine by more than the machine's own timing noise, and gives the same answers.
     initContract(scope)       CRC32-lock of the scope and the parity probe (tamper detection)
     doctor()                  hardware noise-floor calibration (timer resolution, run-to-run spread)
     verifyInterleaved(A, B)   A/B/A/B timing (start side alternates every round, so thermal drift
                               and turbo changes cancel), gate >= 2.5 sigma, plus a parity check
     ExperienceBank            hardware-tagged store of earlier verdicts
   Written fresh from the InfraRSI 5-stage verification idea (contract, doctor, interleave, sigma,
   bank). Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var DEFAULT_SIGMA = 2.5;
  var sink = 0;               /* keeps timed calls observable so an engine cannot drop them */

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") return performance.now();
    return Date.now();
  }

  /* ---------- CRC32 ---------- */
  var CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    var t = new Uint32Array(256), n, k, c;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    CRC_TABLE = t;
    return t;
  }

  function crc32Text(text) {
    var t = crcTable(), c = 0xFFFFFFFF, s = String(text), i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charCodeAt(i);
      c = t[(c ^ (ch & 0xFF)) & 0xFF] ^ (c >>> 8);
      c = t[(c ^ (ch >>> 8)) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* Key-sorted, typed-array aware, NaN/Infinity safe text of a value. */
  function stable(v, depth) {
    depth = depth || 0;
    if (depth > 12) return "~deep";
    var t = typeof v, out, i, keys;
    if (v === null) return "null";
    if (t === "undefined") return "undef";
    if (t === "number") return isFinite(v) ? String(v) : ("n:" + String(v));
    if (t === "string") return JSON.stringify(v);
    if (t === "boolean") return v ? "true" : "false";
    if (t === "function") return "fn:" + (v.name || "anon");
    if (typeof v.length === "number" && t === "object") {
      out = [];
      for (i = 0; i < v.length; i++) out.push(stable(v[i], depth + 1));
      return "[" + out.join(",") + "]";
    }
    keys = Object.keys(v).sort();
    out = [];
    for (i = 0; i < keys.length; i++) out.push(JSON.stringify(keys[i]) + ":" + stable(v[keys[i]], depth + 1));
    return "{" + out.join(",") + "}";
  }

  function deepFreeze(o, depth) {
    depth = depth || 0;
    if (!o || typeof o !== "object" || depth > 8 || Object.isFrozen(o)) return o;
    var keys = Object.keys(o), i;
    for (i = 0; i < keys.length; i++) deepFreeze(o[keys[i]], depth + 1);
    return Object.freeze(o);
  }

  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b) return false;
    if (typeof a === "number") return (!isFinite(a) && !isFinite(b)) ? String(a) === String(b) : a === b;
    if (a && b && typeof a === "object") {
      if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) return false;
      var i, ka, kb;
      if (typeof a.length === "number" && typeof b.length === "number") {
        if (a.length !== b.length) return false;
        for (i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
        return true;
      }
      ka = Object.keys(a); kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (i = 0; i < ka.length; i++) if (!deepEq(a[ka[i]], b[ka[i]])) return false;
      return true;
    }
    return false;
  }

  /* ======================================================================
     1. CONTRACT: freeze the scope and the parity probe under a CRC32
     ====================================================================== */
  /* scope: any plain object, for example { name: "hotpath:sum", inputs: [...], parity: <expected> }.
     The returned contract holds a deep-frozen copy; check(x) re-hashes x (or the frozen copy). */
  function initContract(scope) {
    var copy = JSON.parse(JSON.stringify(scope === undefined ? {} : scope, function (k, v) {
      return (typeof v === "number" && !isFinite(v)) ? ("n:" + String(v)) : v;
    }));
    var text = stable(copy), crc = crc32Text(text);
    var hasParity = copy && Object.prototype.hasOwnProperty.call(copy, "parity");
    var contract = {
      crc: crc,
      id: ("00000000" + crc.toString(16)).slice(-8),
      scope: deepFreeze(copy),
      parityCrc: hasParity ? crc32Text(stable(copy.parity)) : null,
      check: function (candidate) {
        var subject = candidate === undefined ? contract.scope : candidate;
        var got = crc32Text(stable(JSON.parse(JSON.stringify(subject === undefined ? null : subject, function (k, v) {
          return (typeof v === "number" && !isFinite(v)) ? ("n:" + String(v)) : v;
        }))));
        return { ok: got === crc, expected: crc, got: got };
      },
      parityOf: function (value) { return crc32Text(stable(value)); },
      parityMatches: function (value) {
        return contract.parityCrc === null ? true : crc32Text(stable(value)) === contract.parityCrc;
      }
    };
    return contract;
  }

  /* ======================================================================
     2. DOCTOR: how noisy is this machine's clock?
     ====================================================================== */
  function hwTag() {
    var parts = [], os = null, cpus;
    if (isNode) {
      try { os = require("os"); } catch (e0) { os = null; }
      if (os) {
        cpus = os.cpus() || [];
        parts.push("node", os.platform(), os.arch(), cpus.length ? String(cpus[0].model).replace(/\s+/g, " ") : "cpu", String(cpus.length));
        return parts.join("|");
      }
      parts.push("node");
    } else if (typeof navigator !== "undefined") {
      parts.push("browser", String(navigator.hardwareConcurrency || 0), String(navigator.platform || ""));
      return parts.join("|");
    }
    return parts.join("|") || "unknown";
  }

  var lastDoctor = null;

  function spin(n) {
    var s = 0, i;
    for (i = 0; i < n; i++) s = (s + (i ^ (s >>> 3))) | 0;
    sink = (sink + s) | 0;
  }

  function median(a) {
    var b = a.slice(0).sort(function (x, y) { return x - y; }), n = b.length;
    return n ? ((n & 1) ? b[(n - 1) >> 1] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0;
  }

  /* Time the same fixed loop many times. Returns the spread an A/A comparison would show:
     cv = (median absolute deviation * 1.4826) / median, plus the timer's resolution. */
  function doctor(opts) {
    opts = opts || {};
    if (lastDoctor && !opts.force) return lastDoctor;
    var samples = opts.samples || 24, target = opts.targetMs || 0.4, work = 2000, i, t0, dt, times = [];
    var res = Infinity, prev = nowMs(), cur, tries = 0;
    /* timer resolution = smallest non-zero step of the clock */
    while (tries < 4000 && res > 1e-7) {
      cur = nowMs();
      if (cur > prev) { if (cur - prev < res) res = cur - prev; prev = cur; }
      tries++;
    }
    if (!isFinite(res)) res = 1;
    /* size the loop so one sample lasts about targetMs */
    for (i = 0; i < 12; i++) {
      t0 = nowMs(); spin(work); dt = nowMs() - t0;
      if (dt >= target || work > 50000000) break;
      work = dt > 0 ? Math.min(50000000, Math.ceil(work * (target / dt) * 1.1)) : work * 4;
    }
    spin(work);
    for (i = 0; i < samples; i++) {
      t0 = nowMs(); spin(work); dt = nowMs() - t0;
      times.push(dt);
    }
    var med = median(times), devs = [];
    for (i = 0; i < times.length; i++) devs.push(Math.abs(times[i] - med));
    var mad = median(devs) * 1.4826;
    var cv = med > 0 ? Math.min(1, mad / med) : 0;
    lastDoctor = {
      ok: med > 0,
      hw: hwTag(),
      samples: samples,
      workIters: work,
      medianMs: med,
      sdMs: mad,
      cv: cv,
      timerResMs: res,
      noiseFloorMs: Math.max(mad, res / 3.4641016),   /* res / sqrt(12) is the quantisation noise */
      at: Date.now()
    };
    return lastDoctor;
  }

  /* ======================================================================
     3. INTERLEAVED A/B VERIFY
     ====================================================================== */
  function sample(fn, iters) {
    var t0 = nowMs(), i, v;
    for (i = 0; i < iters; i++) { v = fn(); }
    var dt = nowMs() - t0;
    if (typeof v === "number") sink = (sink + v) | 0;
    return dt / iters;
  }

  function meanOf(a) { var s = 0, i; for (i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0; }
  function sdOf(a) {
    if (a.length < 2) return 0;
    var m = meanOf(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }

  /* fnA = the baseline, fnB = the candidate; both are no-argument thunks.
     opts: rounds (even, default 10), minSampleMs, maxIters, sigmaGate (2.5), minGain (0, share of A's
     time B must save), equal(a, b) for the outputs, parity() extra boolean, contract + scope,
     doctor (a doctor() result, or false to skip the machine noise term), mode "faster" (default) or
     "notslower" (B must not be slower by more than the gate). */
  function verifyInterleaved(fnA, fnB, opts) {
    opts = opts || {};
    var sigmaGate = opts.sigmaGate !== undefined ? opts.sigmaGate : DEFAULT_SIGMA;
    var rounds = Math.max(2, (opts.rounds || 10) | 0);
    if (rounds & 1) rounds++;
    var report = {
      ok: false, reason: "", sigma: 0, gate: sigmaGate, rounds: rounds, iters: 1,
      meanAms: 0, meanBms: 0, speedup: 0, gain: 0, parityOk: false, contractOk: true,
      noiseSdMs: 0, hw: hwTag(), diffs: []
    };
    var i, r, va, vb;

    if (typeof fnA !== "function" || typeof fnB !== "function") {
      report.reason = "needs two functions";
      return report;
    }
    if (opts.contract) {
      var chk = opts.contract.check(opts.scope);
      report.contractOk = chk.ok;
      if (!chk.ok) { report.reason = "contract tampered (crc " + chk.got + " != " + chk.expected + ")"; return report; }
    }

    /* parity first: a faster wrong answer is never accepted */
    try { va = fnA(); vb = fnB(); }
    catch (e1) { report.reason = "threw: " + String(e1 && e1.message || e1).slice(0, 120); return report; }
    var eq = opts.equal || deepEq;
    report.parityOk = !!eq(va, vb);
    if (report.parityOk && opts.contract && !opts.contract.parityMatches(vb)) {
      report.parityOk = false;
      report.reason = "parity differs from the contract";
    }
    if (report.parityOk && typeof opts.parity === "function") {
      try { report.parityOk = !!opts.parity(va, vb); } catch (e2) { report.parityOk = false; }
    }
    if (!report.parityOk) {
      if (!report.reason) report.reason = "parity mismatch";
      return report;
    }

    var dr = opts.doctor === false ? null : (opts.doctor || doctor());
    var minMs = Math.max(opts.minSampleMs || 0.25, dr ? dr.timerResMs * 20 : 0);
    var t = Math.max(sample(fnA, 1), 1e-5);
    var iters = Math.max(1, Math.min(opts.maxIters || 2000, Math.ceil(minMs / t)));
    report.iters = iters;
    sample(fnA, iters); sample(fnB, iters);          /* warm both before any timed pair */

    var diffs = [], as = [], bs = [], a1, b1, a2, b2;
    for (r = 0; r < rounds; r++) {
      if (r & 1) { b1 = sample(fnB, iters); a1 = sample(fnA, iters); b2 = sample(fnB, iters); a2 = sample(fnA, iters); }
      else       { a1 = sample(fnA, iters); b1 = sample(fnB, iters); a2 = sample(fnA, iters); b2 = sample(fnB, iters); }
      as.push((a1 + a2) / 2); bs.push((b1 + b2) / 2);
      diffs.push(((a1 + a2) - (b1 + b2)) / 2);        /* positive = candidate faster */
    }
    var meanA = meanOf(as), meanB = meanOf(bs), meanD = meanOf(diffs), sd = sdOf(diffs);
    var noiseSd = dr ? dr.cv * meanA : 0;
    var quant = dr ? (dr.timerResMs / 3.4641016) / iters : 0;
    var sdEff = Math.max(sd, noiseSd, quant, 1e-9);
    var sigma = meanD / (sdEff / Math.sqrt(rounds));
    report.meanAms = meanA; report.meanBms = meanB;
    report.speedup = meanB > 0 ? meanA / meanB : 0;
    report.gain = meanA > 0 ? meanD / meanA : 0;
    report.sigma = sigma;
    report.noiseSdMs = sdEff;
    report.diffs = diffs;
    var minGain = opts.minGain || 0;
    if (opts.mode === "notslower") {
      report.ok = sigma > -sigmaGate;
      report.reason = report.ok ? "not slower" : "candidate slower (" + sigma.toFixed(2) + " sigma)";
    } else if (meanD <= 0) {
      report.reason = "candidate not faster";
    } else if (sigma < sigmaGate) {
      report.reason = "faster by only " + sigma.toFixed(2) + " sigma (gate " + sigmaGate + ")";
    } else if (report.gain < minGain) {
      report.reason = "gain " + report.gain.toFixed(3) + " below " + minGain;
    } else {
      report.ok = true;
      report.reason = "verified " + sigma.toFixed(2) + " sigma";
    }
    return report;
  }

  /* ======================================================================
     4. EXPERIENCE BANK (hardware-tagged)
     ====================================================================== */
  function ExperienceBank(opts) {
    opts = opts || {};
    this.hw = opts.hw || hwTag();
    this.maxEntries = opts.maxEntries || 512;
    this.entries = [];
  }

  /* entry: { ok, sigma, gain, payload }. Returns the stored record. */
  ExperienceBank.prototype.record = function (key, entry) {
    entry = entry || {};
    var rec = {
      key: String(key), hw: entry.hw || this.hw, ts: Date.now(),
      ok: !!entry.ok, sigma: typeof entry.sigma === "number" ? entry.sigma : 0,
      gain: typeof entry.gain === "number" ? entry.gain : 0, payload: entry.payload === undefined ? null : entry.payload
    };
    this.entries.push(rec);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    return rec;
  };

  ExperienceBank.prototype.lookup = function (key, opts) {
    opts = opts || {};
    var out = [], i, e;
    for (i = 0; i < this.entries.length; i++) {
      e = this.entries[i];
      if (e.key !== key) continue;
      if (!opts.anyHardware && e.hw !== this.hw) continue;
      out.push(e);
    }
    return out;
  };

  /* The best verified result of this key on this hardware, or null. */
  ExperienceBank.prototype.bestFor = function (key, opts) {
    var l = this.lookup(key, opts), best = null, i;
    for (i = 0; i < l.length; i++) if (l[i].ok && (!best || l[i].sigma > best.sigma)) best = l[i];
    return best;
  };

  /* True when this key was verified and rejected on this hardware at least `times` times and never accepted. */
  ExperienceBank.prototype.knownBad = function (key, times) {
    var l = this.lookup(key), bad = 0, i;
    for (i = 0; i < l.length; i++) { if (l[i].ok) return false; bad++; }
    return bad >= (times || 2);
  };

  ExperienceBank.prototype.size = function () { return this.entries.length; };

  ExperienceBank.prototype.toJSON = function () {
    return { version: 1, hw: this.hw, entries: this.entries.slice(0) };
  };

  ExperienceBank.fromJSON = function (o, opts) {
    var b = new ExperienceBank(opts), i;
    if (o && o.entries) for (i = 0; i < o.entries.length; i++) b.entries.push(o.entries[i]);
    return b;
  };

  var API = {
    crc32Text: crc32Text,
    stable: stable,
    deepEq: deepEq,
    initContract: initContract,
    doctor: doctor,
    hwTag: hwTag,
    verifyInterleaved: verifyInterleaved,
    ExperienceBank: ExperienceBank,
    SIGMA_GATE: DEFAULT_SIGMA
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynInfraRSI = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
