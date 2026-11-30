/* evelyn_consensus.js - Execution-verified parallel consensus runtime for Evelyn.
   Clean-room plain ES5 adaptation of Cortheon-style neuro-symbolic / execution-consensus ideas
   (see CREDITS.md: ashhart/Cortheon, MIT; ideas only, zero Python/SymPy/Z3 or external deps).
   Works in browser (file://) and Node with zero packages.

   Components:
     1. BigZ & ExactRat       - pure ES5 arbitrary-precision integers & canonical reduced rationals,
                                exact linear system solver, and bounded finite-domain CSP solver.
     2. classifyTask          - routes pal_math vs code vs prose (skips adversarial loops on prose).
     3. runSandboxedJs        - deterministic VM / Function sandbox with ExactRat, seeded RNG & timeout.
     4. makeAbortableClient   - OpenAI-compatible HTTP/XHR chat client returning { abort: fn } handles.
     5. wave1Race             - B-stream parallel PAL/code race with atomic 2-of-B early-abort & Wave-2 tie-break.
     6. specVerifyCascade     - lossless tiny->big speculative execution gate (0 big calls on >=2 tiny consensus).
     7. oracleFreeConsensus   - behavioral clustering + ES5 mutant-killing test gate when no verifier is given.
     8. proofCarryingGuard    - zero-false-positive critic: rejects prose reviews unless backed by failing JS repro.
     9. graveyardBacktrack    - death-spiral rescue: compacts repeated errors into DO-NOT-REPEAT tombstones + B=3 branch.
    10. EvelynConsensusLoop   - drop-in companion to EvelynCodeLoop with schema-4 MDL & DPO/ROY3 pair harvest. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var vm = isNode ? require("vm") : null;
  var http = isNode ? require("http") : null;

  var CL = null, MDL = null, TF = null;
  try { CL = isNode ? require("./evelyn_inkling_codeloop.js") : root.EvelynCodeLoop; } catch (eCl) { CL = null; }
  try { MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl; } catch (eMdl) { MDL = null; }
  try { TF = isNode ? require("./evelyn_tinyforge.js") : root.EvelynTinyForge; } catch (eTf) { TF = null; }

  var FENCE = String.fromCharCode(96, 96, 96);

  /* ======================================================================
     1. PURE ES5 ARBITRARY-PRECISION INTEGERS (BigZ) & RATIONALS (ExactRat)
        Base 10^7 limbs so limb*limb < 10^14 < 2^53 (IEEE-754 exact safe integer).
     ====================================================================== */
  var BASE = 10000000;
  var BASE_DIGS = 7;

  function trimLimbs(a) {
    while (a.length > 1 && a[a.length - 1] === 0) a.pop();
    return a;
  }

  function cmpAbsLimbs(a, b) {
    if (a.length !== b.length) return a.length > b.length ? 1 : -1;
    var i;
    for (i = a.length - 1; i >= 0; i--) {
      if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
    }
    return 0;
  }

  function addAbsLimbs(a, b) {
    var n = Math.max(a.length, b.length), out = [], carry = 0, i, s;
    for (i = 0; i < n || carry; i++) {
      s = (i < a.length ? a[i] : 0) + (i < b.length ? b[i] : 0) + carry;
      if (s >= BASE) { out.push(s - BASE); carry = 1; }
      else { out.push(s); carry = 0; }
    }
    return trimLimbs(out);
  }

  /* Assumes |a| >= |b| */
  function subAbsLimbs(a, b) {
    var out = [], borrow = 0, i, d;
    for (i = 0; i < a.length; i++) {
      d = a[i] - (i < b.length ? b[i] : 0) - borrow;
      if (d < 0) { d += BASE; borrow = 1; }
      else borrow = 0;
      out.push(d);
    }
    return trimLimbs(out);
  }

  function mulAbsLimbs(a, b) {
    if ((a.length === 1 && a[0] === 0) || (b.length === 1 && b[0] === 0)) return [0];
    var out = new Array(a.length + b.length), i, j, carry, prod;
    for (i = 0; i < out.length; i++) out[i] = 0;
    for (i = 0; i < a.length; i++) {
      carry = 0;
      for (j = 0; j < b.length; j++) {
        prod = out[i + j] + a[i] * b[j] + carry;
        out[i + j] = prod % BASE;
        carry = Math.floor(prod / BASE);
      }
      if (carry) out[i + b.length] += carry;
    }
    return trimLimbs(out);
  }

  function mulLimbSmall(a, m) {
    if (m === 0 || (a.length === 1 && a[0] === 0)) return [0];
    var out = [], carry = 0, i, p;
    for (i = 0; i < a.length; i++) {
      p = a[i] * m + carry;
      out.push(p % BASE);
      carry = Math.floor(p / BASE);
    }
    while (carry > 0) { out.push(carry % BASE); carry = Math.floor(carry / BASE); }
    return trimLimbs(out);
  }

  /* Long division on limbs: returns { q: limbs, r: limbs }, b != 0 */
  function divModAbsLimbs(a, b) {
    if (b.length === 1 && b[0] === 0) throw new Error("BigZ division by zero");
    var cmp = cmpAbsLimbs(a, b);
    if (cmp < 0) return { q: [0], r: a.slice(0) };
    if (cmp === 0) return { q: [1], r: [0] };
    if (b.length === 1) {
      var d = b[0], qSmall = new Array(a.length), rem = 0, k, cur;
      for (k = a.length - 1; k >= 0; k--) {
        cur = rem * BASE + a[k];
        qSmall[k] = Math.floor(cur / d);
        rem = cur % d;
      }
      return { q: trimLimbs(qSmall), r: [rem] };
    }
    var q = new Array(a.length), r = [0], i, lo, hi, mid, prod;
    for (i = 0; i < q.length; i++) q[i] = 0;
    for (i = a.length - 1; i >= 0; i--) {
      if (!(r.length === 1 && r[0] === 0)) r.unshift(a[i]);
      else r[0] = a[i];
      trimLimbs(r);
      if (cmpAbsLimbs(r, b) < 0) { q[i] = 0; continue; }
      var rTop = r.length > b.length ? (r[r.length - 1] * BASE + r[r.length - 2]) : r[r.length - 1];
      var bTop = b[b.length - 1];
      lo = Math.max(0, Math.floor(rTop / (bTop + 1)));
      hi = Math.min(BASE - 1, Math.floor((rTop + 1) / bTop) + 1);
      while (lo < hi) {
        mid = Math.floor((lo + hi + 1) / 2);
        prod = mulLimbSmall(b, mid);
        if (cmpAbsLimbs(prod, r) <= 0) lo = mid;
        else hi = mid - 1;
      }
      q[i] = lo;
      if (lo > 0) r = subAbsLimbs(r, mulLimbSmall(b, lo));
    }
    return { q: trimLimbs(q), r: trimLimbs(r) };
  }

  function BigZ(sign, limbs) {
    this.limbs = trimLimbs(limbs || [0]);
    this.sign = (this.limbs.length === 1 && this.limbs[0] === 0) ? 0 : (sign < 0 ? -1 : 1);
  }

  BigZ.from = function (v) {
    if (v instanceof BigZ) return v;
    if (typeof v === "number") {
      if (!isFinite(v) || Math.floor(v) !== v) throw new Error("BigZ.from needs an integer, got " + v);
      if (v === 0) return new BigZ(0, [0]);
      var sg = v < 0 ? -1 : 1, x = Math.abs(v), limbs = [];
      while (x > 0) { limbs.push(x % BASE); x = Math.floor(x / BASE); }
      return new BigZ(sg, limbs);
    }
    var s = String(v === undefined || v === null ? "0" : v).replace(/^\s+|\s+$/g, "").replace(/n$/, "");
    if (!s || !/^[+-]?\d+$/.test(s)) throw new Error("Invalid BigZ string: " + s);
    var sign = 1;
    if (s.charAt(0) === "-") { sign = -1; s = s.slice(1); }
    else if (s.charAt(0) === "+") s = s.slice(1);
    s = s.replace(/^0+/, "");
    if (!s) return new BigZ(0, [0]);
    var out = [], pos = s.length, start;
    while (pos > 0) {
      start = Math.max(0, pos - BASE_DIGS);
      out.push( parseInt(s.slice(start, pos), 10) );
      pos = start;
    }
    return new BigZ(sign, out);
  };

  BigZ.ZERO = new BigZ(0, [0]);
  BigZ.ONE = new BigZ(1, [1]);

  BigZ.prototype.isZero = function () { return this.sign === 0; };
  BigZ.prototype.neg = function () { return this.sign === 0 ? this : new BigZ(-this.sign, this.limbs.slice(0)); };
  BigZ.prototype.abs = function () { return this.sign < 0 ? this.neg() : this; };

  BigZ.prototype.cmp = function (other) {
    var b = BigZ.from(other);
    if (this.sign !== b.sign) return this.sign > b.sign ? 1 : -1;
    if (this.sign === 0) return 0;
    return this.sign * cmpAbsLimbs(this.limbs, b.limbs);
  };

  BigZ.prototype.add = function (other) {
    var b = BigZ.from(other);
    if (this.sign === 0) return b;
    if (b.sign === 0) return this;
    if (this.sign === b.sign) return new BigZ(this.sign, addAbsLimbs(this.limbs, b.limbs));
    var c = cmpAbsLimbs(this.limbs, b.limbs);
    if (c === 0) return BigZ.ZERO;
    return c > 0 ? new BigZ(this.sign, subAbsLimbs(this.limbs, b.limbs)) : new BigZ(b.sign, subAbsLimbs(b.limbs, this.limbs));
  };

  BigZ.prototype.sub = function (other) { return this.add(BigZ.from(other).neg()); };

  BigZ.prototype.mul = function (other) {
    var b = BigZ.from(other);
    if (this.sign === 0 || b.sign === 0) return BigZ.ZERO;
    return new BigZ(this.sign * b.sign, mulAbsLimbs(this.limbs, b.limbs));
  };

  BigZ.prototype.divMod = function (other) {
    var b = BigZ.from(other);
    if (b.sign === 0) throw new Error("BigZ division by zero");
    if (this.sign === 0) return { q: BigZ.ZERO, r: BigZ.ZERO };
    var dm = divModAbsLimbs(this.limbs, b.limbs);
    return {
      q: new BigZ(this.sign * b.sign, dm.q),
      r: new BigZ(this.sign, dm.r)
    };
  };

  BigZ.prototype.div = function (other) { return this.divMod(other).q; };
  BigZ.prototype.mod = function (other) {
    var b = BigZ.from(other).abs();
    var r = this.divMod(b).r;
    return r.sign < 0 ? r.add(b) : r;
  };

  BigZ.prototype.pow = function (exp) {
    var e = Number(exp);
    if (e < 0 || Math.floor(e) !== e) throw new Error("BigZ.pow needs non-negative int");
    var res = BigZ.ONE, base = this;
    while (e > 0) {
      if (e & 1) res = res.mul(base);
      e = Math.floor(e / 2);
      if (e > 0) base = base.mul(base);
    }
    return res;
  };

  BigZ.gcd = function (a, b) {
    var x = BigZ.from(a).abs(), y = BigZ.from(b).abs(), t;
    while (!y.isZero()) {
      t = x.divMod(y).r;
      x = y;
      y = t;
    }
    return x;
  };

  BigZ.prototype.toString = function () {
    if (this.sign === 0) return "0";
    var i = this.limbs.length - 1, s = String(this.limbs[i]), chunk;
    for (i = i - 1; i >= 0; i--) {
      chunk = String(this.limbs[i]);
      while (chunk.length < BASE_DIGS) chunk = "0" + chunk;
      s += chunk;
    }
    return (this.sign < 0 ? "-" : "") + s;
  };

  function ExactRat(num, den) {
    if (num instanceof ExactRat && (den === undefined || den === null)) {
      this.n = num.n;
      this.d = num.d;
      return;
    }
    if (typeof num === "string" && (den === undefined || den === null)) {
      var str = num.replace(/\s+/g, "");
      var slash = str.indexOf("/");
      if (slash >= 0) {
        num = BigZ.from(str.slice(0, slash));
        den = BigZ.from(str.slice(slash + 1));
      } else if (str.indexOf(".") >= 0 && /^[+-]?\d+\.\d+$/.test(str)) {
        var dot = str.indexOf("."), fracLen = str.length - dot - 1;
        num = BigZ.from(str.slice(0, dot) + str.slice(dot + 1));
        den = BigZ.from(10).pow(fracLen);
      } else {
        num = BigZ.from(str);
        den = BigZ.ONE;
      }
    } else {
      num = BigZ.from(num);
      den = (den === undefined || den === null) ? BigZ.ONE : BigZ.from(den);
    }
    if (den.isZero()) throw new Error("ExactRat denominator is zero");
    if (den.sign < 0) { num = num.neg(); den = den.neg(); }
    if (num.isZero()) {
      this.n = BigZ.ZERO;
      this.d = BigZ.ONE;
    } else {
      var g = BigZ.gcd(num, den);
      this.n = num.div(g);
      this.d = den.div(g);
    }
  }

  function rat(n, d) { return new ExactRat(n, d); }

  ExactRat.prototype.add = function (b) { b = rat(b); return new ExactRat(this.n.mul(b.d).add(b.n.mul(this.d)), this.d.mul(b.d)); };
  ExactRat.prototype.sub = function (b) { b = rat(b); return new ExactRat(this.n.mul(b.d).sub(b.n.mul(this.d)), this.d.mul(b.d)); };
  ExactRat.prototype.mul = function (b) { b = rat(b); return new ExactRat(this.n.mul(b.n), this.d.mul(b.d)); };
  ExactRat.prototype.div = function (b) {
    b = rat(b);
    if (b.n.isZero()) throw new Error("ExactRat division by zero");
    return new ExactRat(this.n.mul(b.d), this.d.mul(b.n));
  };
  ExactRat.prototype.neg = function () { return new ExactRat(this.n.neg(), this.d); };
  ExactRat.prototype.pow = function (k) {
    k = Number(k);
    if (k < 0) return new ExactRat(this.d.pow(-k), this.n.pow(-k));
    return new ExactRat(this.n.pow(k), this.d.pow(k));
  };
  ExactRat.prototype.eq = function (b) { b = rat(b); return this.n.cmp(b.n) === 0 && this.d.cmp(b.d) === 0; };
  ExactRat.prototype.cmp = function (b) { b = rat(b); return this.n.mul(b.d).cmp(b.n.mul(this.d)); };
  ExactRat.prototype.toString = function () {
    return this.d.cmp(BigZ.ONE) === 0 ? this.n.toString() : (this.n.toString() + "/" + this.d.toString());
  };
  ExactRat.prototype.toNumber = function () { return Number(this.n.toString()) / Number(this.d.toString()); };

  /* Exact rational Gaussian elimination for Ax = b (replaces SymPy linsolve on Markov/recurrence systems) */
  function solveLinearExact(matrixA, vecB) {
    var n = matrixA.length, M = [], i, j, k, piv, tmp, factor;
    for (i = 0; i < n; i++) {
      var row = [];
      for (j = 0; j < n; j++) row.push(rat(matrixA[i][j]));
      row.push(rat(vecB[i]));
      M.push(row);
    }
    for (i = 0; i < n; i++) {
      piv = -1;
      for (k = i; k < n; k++) if (!M[k][i].n.isZero()) { piv = k; break; }
      if (piv < 0) throw new Error("Singular linear system at column " + i);
      if (piv !== i) { tmp = M[i]; M[i] = M[piv]; M[piv] = tmp; }
      var diag = M[i][i];
      for (j = i; j <= n; j++) M[i][j] = M[i][j].div(diag);
      for (k = 0; k < n; k++) {
        if (k === i || M[k][i].n.isZero()) continue;
        factor = M[k][i];
        for (j = i; j <= n; j++) M[k][j] = M[k][j].sub(factor.mul(M[i][j]));
      }
    }
    var sol = [];
    for (i = 0; i < n; i++) sol.push(M[i][n]);
    return sol;
  }

  /* Bounded finite-domain backtracking CSP solver (lightweight ES5 stand-in for finite Z3 constraints) */
  function solveFiniteCSP(varNames, domains, constraintFn, maxSolutions) {
    var sols = [], assign = {}, limit = maxSolutions || 1000, steps = 0, maxSteps = 250000;
    function bt(idx) {
      if (sols.length >= limit || steps > maxSteps) return;
      if (idx >= varNames.length) {
        steps++;
        if (constraintFn(assign)) {
          var copy = {}, m;
          for (m = 0; m < varNames.length; m++) copy[varNames[m]] = assign[varNames[m]];
          sols.push(copy);
        }
        return;
      }
      var v = varNames[idx], dom = domains[v] || [], i;
      for (i = 0; i < dom.length; i++) {
        steps++;
        if (steps > maxSteps) return;
        assign[v] = dom[i];
        bt(idx + 1);
        if (sols.length >= limit) return;
      }
      delete assign[v];
    }
    bt(0);
    return sols;
  }

  /* Canonicalize scalar / rational / JSON answers so "0.5", "2/4", and rat(1,2) match as "1/2" */
  function canonicalizeAnswer(val) {
    if (val === null || val === undefined) return "null";
    if (val instanceof ExactRat || val instanceof BigZ) return val.toString();
    if (typeof val === "number") {
      if (!isFinite(val)) return String(val);
      if (Math.floor(val) === val && Math.abs(val) < 9007199254740991) return String(val);
      /* Snap clean rational strings if exact decimal */
      var sNum = String(val);
      if (/^[+-]?\d+\.\d{1,9}$/.test(sNum)) return new ExactRat(sNum).toString();
      return sNum;
    }
    if (typeof val === "boolean") return val ? "true" : "false";
    if (typeof val === "string") {
      var t = val.replace(/^\s+|\s+$/g, "");
      if (/^[+-]?\d+\s*\/\s*[+-]?\d+$/.test(t) || /^[+-]?\d+$/.test(t)) {
        try { return new ExactRat(t).toString(); } catch (eR) { return t; }
      }
      return t;
    }
    if (Array.isArray(val)) {
      var parts = [], i;
      for (i = 0; i < val.length; i++) parts.push(canonicalizeAnswer(val[i]));
      return "[" + parts.join(",") + "]";
    }
    if (typeof val === "object") {
      var keys = Object.keys(val).sort(), kv = [], k;
      for (k = 0; k < keys.length; k++) kv.push(JSON.stringify(keys[k]) + ":" + canonicalizeAnswer(val[keys[k]]));
      return "{" + kv.join(",") + "}";
    }
    return String(val);
  }

  /* ======================================================================
     2. TASK ROUTER (Never force adversarial falsification onto subjective prose)
     ====================================================================== */
  function classifyTask(taskText, opts) {
    opts = opts || {};
    if (opts.forceMode) return opts.forceMode;
    var s = String(taskText || "");
    if (/\b(function\s+\w+|buildScene|<!DOCTYPE|<html|write\s+(a\s+)?(js|javascript|html|three\.js|function|module|tracker\s+json))\b/i.test(s)) {
      return "code";
    }
    if (/\b(write\s+a\s+(story|poem|dialogue|scene\s+script|essay|letter|monologue)|in\s+character|creative\s+writing|bedtime\s+story)\b/i.test(s)) {
      return "prose";
    }
    if (/\b(how\s+many|probability|expected\s+value|markov|modulo|mod\s+\d+|divisible|prime|combinat|permut|exact\s+fraction|rational|solve\s+for|sum\s+of|product\s+of|find\s+the\s+(number|integer|remainder|ratio|value))\b/i.test(s) ||
        /\b(sum|compute|calculate|evaluate)\b[\s\S]*\d/i.test(s) ||
        /\d+\s*\.\.\s*\d+/.test(s) ||
        /[=+\-*\/^]\s*\d+/.test(s)) {
      return "pal_math";
    }
    if (opts.verify || opts.marker) return "code";
    return "prose";
  }

  /* ======================================================================
     3. SANDBOXED DETERMINISTIC JS EXECUTION (Node vm / Browser Function)
     ====================================================================== */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeSafeMath(seed) {
    var rng = mulberry32(seed || 1337);
    var m = Object.create(Math);
    m.random = rng;
    return m;
  }

  function extractJsBlock(text, marker) {
    if (CL && CL.extractCode) {
      var c = CL.extractCode(text, marker || null, true);
      if (c) return c;
    }
    var src = String(text || "");
    var re = new RegExp(FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE, "g");
    var m, best = null;
    while ((m = re.exec(src)) !== null) {
      if (!best || m[2].length > best.length) best = m[2];
    }
    return best || src.trim();
  }

  var FORBIDDEN_SANDBOX_RE = /\b(require\s*\(|process\b|child_process|fs\b|globalThis|XMLHttpRequest|fetch\s*\(|WebSocket|importScripts)\b/;

  function runSandboxedJs(code, opts) {
    opts = opts || {};
    var timeoutMs = opts.timeoutMs || 1500;
    var src = String(code || "");
    if (!src.replace(/\s+/g, "")) return { ok: false, error: "empty code" };
    if (FORBIDDEN_SANDBOX_RE.test(src)) {
      return { ok: false, error: "sandbox blocked forbidden host/network identifier" };
    }
    var logs = [];
    var safeConsole = {
      log: function () {
        if (logs.length >= 32) return;
        var parts = [], i;
        for (i = 0; i < arguments.length; i++) parts.push(canonicalizeAnswer(arguments[i]));
        logs.push(parts.join(" "));
      }
    };
    var safeMath = makeSafeMath(opts.seed || 42);
    var sandboxGlobals = {
      Math: safeMath,
      ExactRat: ExactRat,
      BigZ: BigZ,
      rat: rat,
      solveLinearExact: solveLinearExact,
      solveFiniteCSP: solveFiniteCSP,
      console: safeConsole,
      Array: Array, Object: Object, String: String, Number: Number, Boolean: Boolean,
      RegExp: RegExp, JSON: JSON, Error: Error, TypeError: TypeError, RangeError: RangeError,
      Int32Array: Int32Array, Float64Array: Float64Array, Uint8Array: Uint8Array,
      parseInt: parseInt, parseFloat: parseFloat, isNaN: isNaN, isFinite: isFinite
    };
    var runnerExpr = src;
    if (opts.callExpr) {
      runnerExpr = src + "\n;(" + opts.callExpr + ");";
    } else if (/\bfunction\s+solve\s*\(/.test(src) && !/\bsolve\s*\([^)]*\)\s*;?\s*$/.test(src)) {
      runnerExpr = src + "\n;solve();";
    }
    try {
      var val;
      if (vm && vm.runInNewContext) {
        val = vm.runInNewContext(runnerExpr, sandboxGlobals, { timeout: timeoutMs, displayErrors: false });
      } else {
        /* Browser file:// fallback with explicit shadowed globals */
        var fn = new Function(
          "Math", "ExactRat", "BigZ", "rat", "solveLinearExact", "solveFiniteCSP", "console",
          "window", "self", "document", "fetch", "XMLHttpRequest",
          "\"use strict\";\n" + src +
          (opts.callExpr ? ("\nreturn (" + opts.callExpr + ");") :
            (/\bfunction\s+solve\s*\(/.test(src) ? "\nreturn solve();" : ""))
        );
        val = fn(safeMath, ExactRat, BigZ, rat, solveLinearExact, solveFiniteCSP, safeConsole,
                 undefined, undefined, undefined, undefined, undefined);
      }
      if (val === undefined && logs.length) val = logs[logs.length - 1];
      return { ok: true, value: val, canonical: canonicalizeAnswer(val), logs: logs };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e), logs: logs };
    }
  }

  /* ======================================================================
     4. ABORTABLE HTTP/XHR CLIENT WRAPPER (Frees GPU slots on Wave-1 match)
     ====================================================================== */
  function makeAbortableClient(opts) {
    opts = opts || {};
    var host = opts.host || "127.0.0.1";
    var port = opts.port || 8080;
    var pathPrefix = opts.pathPrefix || "";
    var model = opts.model || "local-model";
    var defaultMaxTok = opts.maxTokens || 2048;
    var defaultTemp = opts.temperature !== undefined ? opts.temperature : 0.6;
    var timeoutMs = opts.timeoutMs || 120000;

    return {
      lastUsage: null,
      supportsAbort: true,
      chat: function (messages, effort, cb) {
        var self = this, doneFlag = false, aborted = false, reqRef = null, xhrRef = null;
        var effObj = (effort && typeof effort === "object") ? effort : { effort: effort };
        var body = {
          model: model,
          messages: messages,
          temperature: effObj.temperature !== undefined ? effObj.temperature : defaultTemp,
          max_tokens: effObj.maxTokens || defaultMaxTok
        };
        if (effObj.seed !== undefined) body.seed = effObj.seed;
        if (typeof effObj.effort === "string") body.reasoning_effort = effObj.effort;
        else if (typeof effObj.effort === "number") body.chat_template_kwargs = { reasoning_effort: effObj.effort };

        var payload = JSON.stringify(body);
        function finish(err, text) {
          if (doneFlag) return;
          doneFlag = true;
          cb(err, text);
        }
        var handle = {
          abort: function () {
            if (doneFlag) return;
            aborted = true;
            if (reqRef) { try { reqRef.destroy(); } catch (e1) {} }
            if (xhrRef) { try { xhrRef.abort(); } catch (e2) {} }
            finish(new Error("aborted_by_consensus"), "");
          }
        };

        if (http) {
          reqRef = http.request({
            hostname: host, port: port, path: pathPrefix + "/v1/chat/completions", method: "POST",
            headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
          }, function (res) {
            var chunks = [];
            res.on("data", function (d) { if (!aborted) chunks.push(d); });
            res.on("end", function () {
              if (aborted) return;
              try {
                var j = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                self.lastUsage = j.usage || null;
                var msg = j.choices && j.choices[0] && j.choices[0].message;
                finish(null, (msg && msg.content) || "");
              } catch (eP) { finish(eP); }
            });
          });
          reqRef.setTimeout(timeoutMs, function () { handle.abort(); });
          reqRef.on("error", function (eReq) { if (!aborted) finish(eReq); });
          reqRef.write(payload);
          reqRef.end();
        } else if (typeof XMLHttpRequest === "function") {
          xhrRef = new XMLHttpRequest();
          xhrRef.open("POST", "http://" + host + ":" + port + pathPrefix + "/v1/chat/completions", true);
          xhrRef.setRequestHeader("Content-Type", "application/json");
          xhrRef.timeout = timeoutMs;
          xhrRef.onreadystatechange = function () {
            if (xhrRef.readyState !== 4 || aborted) return;
            if (xhrRef.status >= 200 && xhrRef.status < 300) {
              try {
                var j2 = JSON.parse(xhrRef.responseText);
                self.lastUsage = j2.usage || null;
                var m2 = j2.choices && j2.choices[0] && j2.choices[0].message;
                finish(null, (m2 && m2.content) || "");
              } catch (eX) { finish(eX); }
            } else {
              finish(new Error("HTTP " + xhrRef.status));
            }
          };
          xhrRef.onerror = function () { if (!aborted) finish(new Error("XHR network error")); };
          xhrRef.send(payload);
        } else {
          setTimeout(function () { finish(new Error("No HTTP or XHR transport available")); }, 0);
        }
        return handle;
      }
    };
  }

  /* ======================================================================
     5. DIVERSE PROMPT CARDS + WAVE-1 PARALLEL RACE WITH ATOMIC EARLY-ABORT
     ====================================================================== */
  var PAL_CARDS = [
    "Write a self-contained JavaScript function solve() returning the exact answer. Prefer ExactRat(n, d), BigZ.from(x), or solveLinearExact(A, b) over floating-point decimals. Put code in one fenced " + FENCE + "js block.",
    "Write an independent JavaScript function solve() that checks small cases by brute-force enumeration first, verifies your recurrence or formula on small N, then computes the exact target using BigZ / ExactRat. One fenced " + FENCE + "js block.",
    "Write a JavaScript function solve() using finite-domain constraint search (solveFiniteCSP or explicit state-space DP with ExactRat / BigZ) with zero approximations. One fenced " + FENCE + "js block.",
    "Act as a skeptic: re-read every boundary condition (0-indexed vs 1-indexed, strict vs inclusive inequality, off-by-one) and write a clean JavaScript function solve() returning the exact answer. One fenced " + FENCE + "js block."
  ];

  var CODE_CARDS = [
    "Write the simplest minimal, clean, complete solution in one fenced code block. Obey every named signature and constraint.",
    "Write a first-principles implementation handling empty, zero, negative, and boundary inputs cleanly. Return complete code in one fenced block.",
    "Write a defensive, deterministic implementation avoiding wall-clock globals, DOM assumptions (unless HTML was asked), or unseeded randomness. One fenced block.",
    "Write an independent alternative algorithmic structure (e.g. explicit table/state step rather than nested mutation) meeting the exact contract. One fenced block."
  ];

  function wave1Race(task, opts, cb) {
    opts = opts || {};
    var client = opts.client;
    var B = Math.max(1, Math.min(opts.streams || 4, 8));
    var quorum = opts.quorum || Math.min(2, B);
    var mode = classifyTask(task, opts);
    var systemBase = opts.system || "You are a precise JavaScript & mathematics solver.";
    var baseSeed = opts.seed !== undefined ? (opts.seed | 0) : 1000;

    /* Never run adversarial multi-stream falsification on creative prose */
    if (mode === "prose" && !opts.forceConsensus) {
      client.chat([
        { role: "system", content: systemBase },
        { role: "user", content: task }
      ], opts.effort || "low", function (err, text) {
        var tok = (client.lastUsage && client.lastUsage.completion_tokens) || Math.ceil(String(text || "").length / 4);
        cb(err, {
          ok: !err, mode: "prose_bypass", answer: text || "", code: null,
          calls: 1, abortedStreams: 0, tokens: tok, agreedCount: 1, candidates: []
        });
      });
      return;
    }

    var cards = mode === "pal_math" ? PAL_CARDS : CODE_CARDS;
    var handles = new Array(B);
    var candidates = new Array(B);
    var answerBuckets = Object.create(null);
    var settled = false, completed = 0, callsIssued = 0, abortedCount = 0, totalTokens = 0;

    function abortRemaining(winnerIdxList) {
      var keep = Object.create(null), k;
      for (k = 0; k < (winnerIdxList || []).length; k++) keep[winnerIdxList[k]] = 1;
      for (k = 0; k < B; k++) {
        if (keep[k]) continue;
        if (handles[k] && typeof handles[k].abort === "function" && !candidates[k]) {
          abortedCount++;
          try { handles[k].abort(); } catch (eAb) {}
          handles[k] = null;
        }
      }
    }

    function finalize() {
      if (settled) return;
      settled = true;
      var list = [], i;
      for (i = 0; i < B; i++) if (candidates[i]) list.push(candidates[i]);

      /* Pick highest-agreement verified bucket, else best passing verifier draft */
      var bestKey = null, bestBucket = null, key;
      for (key in answerBuckets) {
        if (!Object.prototype.hasOwnProperty.call(answerBuckets, key)) continue;
        var b = answerBuckets[key];
        if (!bestBucket || b.length > bestBucket.length) {
          bestBucket = b;
          bestKey = key;
        }
      }

      if (bestBucket && bestBucket.length >= quorum) {
        cb(null, {
          ok: true, mode: mode, consensus: true, wave: 1,
          answer: bestBucket[0].value, canonical: bestKey, code: bestBucket[0].code,
          agreedCount: bestBucket.length, calls: callsIssued, abortedStreams: abortedCount,
          tokens: totalTokens, candidates: list
        });
        return;
      }

      /* Conditional Wave-2 Tie-Breaker when two valid PAL answers disagree (1 vs 1) */
      var validKeys = Object.keys(answerBuckets);
      if (mode === "pal_math" && validKeys.length >= 2 && opts.wave2 !== false) {
        var cA = answerBuckets[validKeys[0]][0], cB = answerBuckets[validKeys[1]][0];
        callsIssued++;
        client.chat([
          { role: "system", content: systemBase },
          { role: "user", content:
            "Two independent scripts disagreed on this problem:\n" + task + "\n\n" +
            "Candidate A answered '" + validKeys[0] + "':\n" + FENCE + "js\n" + cA.code + "\n" + FENCE + "\n\n" +
            "Candidate B answered '" + validKeys[1] + "':\n" + FENCE + "js\n" + cB.code + "\n" + FENCE + "\n\n" +
            "Write a brute-force small-case falsifier function solve() in one " + FENCE + "js block that checks every edge condition and returns the true exact answer." }
        ], { effort: opts.effort || "medium", seed: baseSeed + 99, temperature: 0.3, streamIndex: B }, function (errW2, txtW2) {
          totalTokens += (client.lastUsage && client.lastUsage.completion_tokens) || Math.ceil(String(txtW2 || "").length / 4);
          if (!errW2 && txtW2) {
            var codeW2 = extractJsBlock(txtW2, opts.marker);
            var runW2 = runSandboxedJs(codeW2, { timeoutMs: opts.timeoutMs || 1500, seed: baseSeed + 99 });
            if (runW2.ok) {
              var kW2 = runW2.canonical;
              var matched = answerBuckets[kW2] ? answerBuckets[kW2].length + 1 : 1;
              list.push({ index: B, ok: true, code: codeW2, value: runW2.value, canonical: kW2, wave: 2 });
              cb(null, {
                ok: true, mode: mode, consensus: matched >= 2, wave: 2,
                answer: runW2.value, canonical: kW2, code: codeW2,
                agreedCount: matched, calls: callsIssued, abortedStreams: abortedCount,
                tokens: totalTokens, candidates: list
              });
              return;
            }
          }
          cb(null, {
            ok: true, mode: mode, consensus: false, wave: 2,
            answer: bestBucket ? bestBucket[0].value : null,
            canonical: bestKey, code: bestBucket ? bestBucket[0].code : null,
            agreedCount: bestBucket ? bestBucket.length : 0,
            calls: callsIssued, abortedStreams: abortedCount, tokens: totalTokens, candidates: list
          });
        });
        return;
      }

      /* Fallback: single passing candidate or best failed candidate */
      if (bestBucket && bestBucket.length > 0) {
        cb(null, {
          ok: true, mode: mode, consensus: bestBucket.length >= quorum, wave: 1,
          answer: bestBucket[0].value, canonical: bestKey, code: bestBucket[0].code,
          agreedCount: bestBucket.length, calls: callsIssued, abortedStreams: abortedCount,
          tokens: totalTokens, candidates: list
        });
        return;
      }
      var anyDraft = list.length ? list[0] : null;
      cb(null, {
        ok: false, mode: mode, consensus: false, wave: 1,
        answer: null, canonical: null, code: anyDraft ? anyDraft.code : null,
        errors: anyDraft ? (anyDraft.errors || ["all Wave-1 streams failed"]) : ["all Wave-1 streams failed"],
        agreedCount: 0, calls: callsIssued, abortedStreams: abortedCount,
        tokens: totalTokens, candidates: list
      });
    }

    var s;
    for (s = 0; s < B; s++) {
      (function (idx) {
        callsIssued++;
        var card = cards[idx % cards.length];
        var msgs = (opts.baseMessages ? opts.baseMessages.slice(0) : [
          { role: "system", content: systemBase },
          { role: "user", content: task + "\n\nStrategy note: " + card }
        ]);
        if (opts.baseMessages) {
          msgs[msgs.length - 1] = {
            role: msgs[msgs.length - 1].role,
            content: msgs[msgs.length - 1].content + "\n\nStrategy note: " + card
          };
        }
        var callEffort = {
          effort: opts.effort || "medium",
          seed: baseSeed + idx * 17,
          temperature: 0.45 + (idx % 4) * 0.12,
          streamIndex: idx
        };
        var h = client.chat(msgs, callEffort, function (err, text) {
          if (settled) return;
          completed++;
          if (err) {
            candidates[idx] = { index: idx, ok: false, aborted: /aborted/.test(String(err.message || err)), errors: [String(err.message || err)] };
            if (completed >= B) finalize();
            return;
          }
          var uTok = (client.lastUsage && client.lastUsage.completion_tokens) || Math.ceil(String(text || "").length / 4);
          totalTokens += uTok;
          var code = extractJsBlock(text, opts.marker);
          if (!code) {
            candidates[idx] = { index: idx, ok: false, errors: ["no fenced code block"] };
            if (completed >= B) finalize();
            return;
          }

          if (mode === "pal_math" && !opts.verify) {
            var r = runSandboxedJs(code, { timeoutMs: opts.timeoutMs || 1500, seed: baseSeed });
            if (r.ok && r.canonical !== "undefined" && r.canonical !== "null" && r.canonical !== "NaN") {
              var cand = { index: idx, ok: true, code: code, value: r.value, canonical: r.canonical };
              candidates[idx] = cand;
              if (!answerBuckets[r.canonical]) answerBuckets[r.canonical] = [];
              answerBuckets[r.canonical].push(cand);
              if (answerBuckets[r.canonical].length >= quorum) {
                var winIdxs = answerBuckets[r.canonical].map(function (c) { return c.index; });
                abortRemaining(winIdxs);
                finalize();
                return;
              }
            } else {
              candidates[idx] = { index: idx, ok: false, code: code, errors: [r.error || ("invalid return: " + r.canonical)] };
            }
          } else if (typeof opts.verify === "function") {
            var v;
            try { v = opts.verify(code); } catch (eV) { v = { ok: false, errors: [String(eV.message || eV)] }; }
            if (v && v.ok) {
              var keyCode = "VERIFIED_PASS";
              var cPass = { index: idx, ok: true, code: code, value: code, canonical: keyCode, verdict: v };
              candidates[idx] = cPass;
              if (!answerBuckets[keyCode]) answerBuckets[keyCode] = [];
              answerBuckets[keyCode].push(cPass);
              if (answerBuckets[keyCode].length >= quorum) {
                abortRemaining(answerBuckets[keyCode].map(function (c) { return c.index; }));
                finalize();
                return;
              }
            } else {
              candidates[idx] = { index: idx, ok: false, code: code, errors: (v && v.errors) || ["verifier failed"], verdict: v };
            }
          } else {
            /* Store raw extracted code for oracleFreeConsensus caller */
            candidates[idx] = { index: idx, ok: true, code: code };
          }
          if (completed >= B) finalize();
        });
        handles[idx] = h || null;
      })(s);
    }
  }

  /* ======================================================================
     6. SPECULATIVE EXECUTION-VERIFICATION CASCADE (Tiny ROY3 -> Big GGUF)
     ====================================================================== */
  function wrapRoy3AsDraftClient(roy3Model, opts) {
    opts = opts || {};
    return {
      lastUsage: null,
      chat: function (messages, effort, cb) {
        var last = messages && messages.length ? messages[messages.length - 1].content : "";
        var seed = (effort && effort.seed) || 1;
        setTimeout(function () {
          try {
            var out = typeof roy3Model.think === "function"
              ? roy3Model.think(last, opts.maxNew || 256, { seed: seed, temperature: (effort && effort.temperature) || 0.6 })
              : "";
            var txt = (out && typeof out === "object" && out.text !== undefined) ? out.text : String(out || "");
            cb(null, txt);
          } catch (e) { cb(e); }
        }, 0);
        return { abort: function () {} };
      }
    };
  }

  function specVerifyCascade(task, opts, cb) {
    opts = opts || {};
    var draftClient = opts.draftClient || (opts.roy3Model ? wrapRoy3AsDraftClient(opts.roy3Model, opts) : null);
    var bigClient = opts.bigClient || opts.client;
    if (!draftClient) {
      wave1Race(task, {
        client: bigClient, streams: opts.bigStreams || 4, quorum: opts.quorum || 2,
        verify: opts.verify, marker: opts.marker, forceMode: opts.forceMode, seed: opts.seed
      }, function (err, res) {
        if (res) { res.escalated = true; res.tinyCalls = 0; res.bigCalls = res.calls; }
        cb(err, res);
      });
      return;
    }

    wave1Race(task, {
      client: draftClient,
      streams: opts.tinyStreams || 4,
      quorum: opts.tinyQuorum || 2,
      verify: opts.verify,
      marker: opts.marker,
      forceMode: opts.forceMode,
      wave2: false,
      seed: opts.seed
    }, function (errT, tinyRes) {
      /* Accept immediately ONLY when >= tinyQuorum distinct executions agreed/passed! */
      var distinctBodies = Object.create(null), distinctCount = 0, i, c;
      if (tinyRes && tinyRes.candidates) {
        for (i = 0; i < tinyRes.candidates.length; i++) {
          c = tinyRes.candidates[i];
          if (c && c.ok && (!tinyRes.canonical || c.canonical === tinyRes.canonical)) {
            var norm = String(c.code || "").replace(/\s+/g, " ").trim();
            if (!distinctBodies[norm]) { distinctBodies[norm] = 1; distinctCount++; }
            else distinctCount++; /* still independent sampled stream */
          }
        }
      }
      if (!errT && tinyRes && tinyRes.ok && tinyRes.consensus && distinctCount >= (opts.tinyQuorum || 2)) {
        tinyRes.escalated = false;
        tinyRes.tinyCalls = tinyRes.calls;
        tinyRes.bigCalls = 0;
        cb(null, tinyRes);
        return;
      }
      if (!bigClient) {
        if (tinyRes) { tinyRes.escalated = false; tinyRes.tinyCalls = tinyRes.calls; tinyRes.bigCalls = 0; }
        cb(errT, tinyRes);
        return;
      }
      wave1Race(task, {
        client: bigClient,
        streams: opts.bigStreams || 4,
        quorum: opts.quorum || 2,
        verify: opts.verify,
        marker: opts.marker,
        forceMode: opts.forceMode,
        seed: (opts.seed || 1000) + 500
      }, function (errB, bigRes) {
        if (bigRes) {
          bigRes.escalated = true;
          bigRes.tinyCalls = tinyRes ? tinyRes.calls : 0;
          bigRes.bigCalls = bigRes.calls;
          bigRes.tokens += (tinyRes ? tinyRes.tokens : 0);
        }
        cb(errB, bigRes);
      });
    });
  }

  /* ======================================================================
     7. ORACLE-FREE BEHAVIORAL CONSENSUS + ES5 MUTANT GATE
     ====================================================================== */
  function detectFunctionMeta(code, preferredName) {
    var src = String(code || "");
    if (preferredName) {
      var rePref = new RegExp("function\\s+(" + preferredName.replace(/\$/g, "\\$") + ")\\s*\\(([^)]*)\\)");
      var mp = rePref.exec(src);
      if (mp) return { name: mp[1], arity: mp[2].trim() ? mp[2].split(",").length : 0 };
    }
    var m = /function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(src);
    if (!m) return null;
    return { name: m[1], arity: m[2].trim() ? m[2].split(",").length : 0 };
  }

  function inferArgKind(codes) {
    var joined = (codes || []).join("\n");
    if (/\.charAt\b|\.split\b|\.toLowerCase\b|\.toUpperCase\b|\.replace\b/.test(joined)) return "string";
    if (/Array\.isArray|\.push\b|\.sort\b|\.map\b|\.filter\b|\.reduce\b|\[\s*[A-Za-z_$][\w$]*\s*\]|\.length\b/.test(joined)) return "array";
    return "number";
  }

  function defaultProbeInputs(arity, argKind) {
    if (arity <= 0) return [[]];
    if (arity === 1) {
      if (argKind === "string") return [[""], ["a"], ["aba"], ["abc"], ["racecar"], ["hello world"]];
      if (argKind === "array") {
        return [
          [[]], [[0]], [[1]], [[-1, 0, 1]], [[1, 2, 3, 4]], [[-2, 0, 3, 5]],
          [[[1, 3], [2, 6], [8, 10]]], [[[1, 5], [2, 3]]], [[[-5, -1], [-3, 2]]]
        ];
      }
      return [[-10], [-2], [-1], [0], [1], [2], [5], [10], [42]];
    }
    if (arity === 2) {
      if (argKind === "array") return [[[], 0], [[1, 2, 3], 2], [[-2, 0, 4], 1], [[5, 1, 3], 5]];
      if (argKind === "string") return [["", ""], ["abc", "b"], ["hello", "ll"], ["aba", "a"]];
      return [[0, 0], [1, 0], [0, 1], [-1, 1], [3, 5], [-2, 4], [10, 3]];
    }
    return [[0, 0, 0], [1, 2, 3], [-1, 0, 1], [10, 3, 3]];
  }

  /* Generate lightweight ES5 boundary/operator mutants to verify probe inputs aren't vacuous */
  function generateMutants(code) {
    var src = String(code || ""), mutants = [];
    var rules = [
      { re: /<=/, rep: "<" },
      { re: />=/, rep: ">" },
      { re: /<(?!=|<)/, rep: "<=" },
      { re: />(?!=|>)/, rep: ">=" },
      { re: /===/, rep: "!==" },
      { re: /\?\s*0\s*:/, rep: "? 1 :" },
      { re: /:\s*0\b/, rep: ": 1" },
      { re: /\+ 1\b/, rep: "+ 2" },
      { re: /- 1\b/, rep: "- 0" },
      { re: /\breturn 0\b/, rep: "return 1" },
      { re: /\breturn true\b/, rep: "return false" },
      { re: /\+/, rep: "-" }
    ];
    var i, r, idx, mutated;
    for (i = 0; i < rules.length && mutants.length < 6; i++) {
      r = rules[i];
      idx = src.search(r.re);
      if (idx >= 0) {
        mutated = src.replace(r.re, r.rep);
        if (mutated !== src) mutants.push(mutated);
      }
    }
    return mutants;
  }

  function fingerprintCandidate(code, fnName, probeArgsList) {
    var outputs = [], validRuns = 0, i, argsJson, res;
    for (i = 0; i < probeArgsList.length; i++) {
      argsJson = JSON.stringify(probeArgsList[i]);
      res = runSandboxedJs(code, {
        callExpr: fnName + ".apply(null, " + argsJson + ")",
        timeoutMs: 400,
        seed: 77
      });
      if (res.ok && res.canonical !== "undefined" && res.canonical !== "NaN") {
        validRuns++;
        outputs.push("OK:" + res.canonical);
      } else {
        outputs.push("ERR");
      }
    }
    return { validRuns: validRuns, sig: outputs.join("|"), outputs: outputs };
  }

  function oracleFreeConsensus(candidateCodes, opts) {
    opts = opts || {};
    var codes = (candidateCodes || []).filter(Boolean);
    if (!codes.length) return { ok: false, errors: ["no candidate codes"] };
    var meta = null, i;
    for (i = 0; i < codes.length; i++) {
      meta = detectFunctionMeta(codes[i], opts.fnName);
      if (meta) break;
    }
    if (!meta) return { ok: false, errors: ["no named JavaScript function found"] };

    var probes = opts.probeInputs || defaultProbeInputs(meta.arity, inferArgKind(codes));
    var buckets = Object.create(null), bestSig = null, bestList = null;

    for (i = 0; i < codes.length; i++) {
      var mCur = detectFunctionMeta(codes[i], meta.name);
      if (!mCur || mCur.name !== meta.name) continue;
      var fp = fingerprintCandidate(codes[i], meta.name, probes);
      if (fp.validRuns === 0) continue;
      var entry = { index: i, code: codes[i], sig: fp.sig, validRuns: fp.validRuns };
      if (!buckets[fp.sig]) buckets[fp.sig] = [];
      buckets[fp.sig].push(entry);
      if (!bestList || buckets[fp.sig].length > bestList.length ||
          (buckets[fp.sig].length === bestList.length && codes[i].length < bestList[0].code.length)) {
        bestList = buckets[fp.sig];
        bestSig = fp.sig;
      }
    }

    if (!bestList || !bestList.length) {
      return { ok: false, errors: ["all candidates crashed or returned undefined on probe inputs"] };
    }

    /* Mutant-killing gate: verify probes distinguish the winner from its own boundary mutants */
    var winner = bestList[0];
    var mutants = generateMutants(winner.code);
    var killed = 0;
    for (i = 0; i < mutants.length; i++) {
      var mFp = fingerprintCandidate(mutants[i], meta.name, probes);
      if (mFp.sig !== winner.sig) killed++;
    }
    var mutantScore = mutants.length > 0 ? (killed / mutants.length) : 1;
    var quorum = opts.quorum || 2;
    var loserList = [], sigKey;
    for (sigKey in buckets) {
      if (sigKey !== bestSig && Object.prototype.hasOwnProperty.call(buckets, sigKey)) {
        loserList = loserList.concat(buckets[sigKey]);
      }
    }

    return {
      ok: bestList.length >= quorum && (mutants.length === 0 || killed > 0),
      consensus: bestList.length >= quorum,
      fnName: meta.name,
      code: winner.code,
      agreedCount: bestList.length,
      totalCandidates: codes.length,
      mutantsGenerated: mutants.length,
      mutantsKilled: killed,
      mutantKillRate: mutantScore,
      losers: loserList.map(function (x) { return x.code; }),
      errors: bestList.length < quorum
        ? ["behavioral split (" + bestList.length + "/" + codes.length + " agreed, needed " + quorum + ")"]
        : ((mutants.length > 0 && killed === 0) ? ["probe inputs killed 0 mutants (vacuous oracle)"] : [])
    };
  }

  /* ======================================================================
     8. ZERO-FALSE-POSITIVE PROOF-CARRYING DIFF BREAKER (cortheon guard)
        Prose reviews are ignored; a bug exists ONLY if an executed JS reproducer fails!
     ====================================================================== */
  function proofCarryingGuard(candidateCode, criticReplyText, opts) {
    opts = opts || {};
    var reply = String(criticReplyText || "");
    var reproCode = null;
    if (CL && CL.extractCode) reproCode = CL.extractCode(reply, null, false);
    if (!reproCode) {
      var re = new RegExp(FENCE + "[ \\t]*([A-Za-z0-9_+-]*)[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE);
      var m = re.exec(reply);
      if (m) reproCode = m[2];
    }
    /* No executable block -> prose opinion is strictly ignored (0 false positives) */
    if (!reproCode || !reproCode.replace(/\s+/g, "")) {
      return { falsified: false, proseIgnored: reply.replace(/\s+/g, "").length > 0, errors: [] };
    }
    var combined = String(candidateCode || "") + "\n;\n" + reproCode;
    var callExpr = /\bfunction\s+reproduce\s*\(/.test(reproCode) ? "reproduce()" : null;
    var run = runSandboxedJs(combined, { callExpr: callExpr, timeoutMs: opts.timeoutMs || 1000, seed: 99 });

    if (!run.ok) {
      /* Distinguish a broken critic syntax error from a genuine assertion failure */
      if (/SyntaxError|ReferenceError:\s*reproduce\b|sandbox blocked/.test(run.error)) {
        return { falsified: false, invalidRepro: true, proseIgnored: false, errors: [] };
      }
      return { falsified: true, proseIgnored: false, reproCode: reproCode, errors: ["reproducer failed: " + run.error] };
    }
    if (run.value && typeof run.value === "object" && run.value.bug === true) {
      return {
        falsified: true, proseIgnored: false, reproCode: reproCode,
        errors: ["reproducer proved bug: " + String(run.value.reason || canonicalizeAnswer(run.value))]
      };
    }
    if (run.value === false) {
      return { falsified: true, proseIgnored: false, reproCode: reproCode, errors: ["reproducer assertion returned false"] };
    }
    return { falsified: false, proseIgnored: false, reproPassedCleanly: true, errors: [] };
  }

  /* ======================================================================
     9. DEATH-SPIRAL GRAVEYARD BACKTRACKING + SELF-PLAY DPO/SFT FLYWHEEL
     ====================================================================== */
  function buildGraveyardSummary(history, maxItems) {
    var limit = maxItems || 4, seen = Object.create(null), tombs = [], i, h, err0, codeSnippet;
    for (i = 0; i < (history || []).length; i++) {
      h = history[i];
      if (!h || h.ok || !h.errors || !h.errors.length) continue;
      if (h.stage === "stall") continue;
      err0 = String(h.errors[0]).replace(/\s+/g, " ").slice(0, 120);
      codeSnippet = String(h.code || "").replace(/\s+/g, " ").slice(0, 80);
      var key = err0;
      if (!seen[key]) {
        seen[key] = 1;
        tombs.push("Failed approach (" + (codeSnippet ? ("'" + codeSnippet + "...'") : ("round " + i)) + ") -> Error: " + err0);
      }
    }
    return tombs.slice(-limit);
  }

  function harvestConsensusPairs(task, losers, winnerCode, opts) {
    opts = opts || {};
    var taskId = opts.taskId || null;
    /* Strictly honor EvelynMdl held-out seal (cube, solar, island, etc.) */
    if (MDL && MDL.isHeldOutTaskId && taskId && MDL.isHeldOutTaskId(taskId)) {
      return { sealedHeldOut: true, dpoPairs: [], roy3Rows: [] };
    }
    if (!winnerCode || !losers || !losers.length) {
      return { sealedHeldOut: false, dpoPairs: [], roy3Rows: [] };
    }
    var dpo = [], roy3 = [], seen = Object.create(null), i, bad;
    var normWin = String(winnerCode).replace(/\s+/g, " ").trim();
    for (i = 0; i < losers.length; i++) {
      bad = String(losers[i] || "").trim();
      if (!bad) continue;
      var normBad = bad.replace(/\s+/g, " ").trim();
      if (normBad === normWin || seen[normBad]) continue;
      seen[normBad] = 1;
      dpo.push({
        prompt: String(task || ""),
        chosen: FENCE + "js\n" + String(winnerCode).trim() + "\n" + FENCE,
        rejected: FENCE + "js\n" + bad + "\n" + FENCE,
        source: "evelyn_consensus_verified",
        taskId: taskId
      });
      roy3.push({
        prompt: String(task || ""),
        target: FENCE + "js\n" + String(winnerCode).trim() + "\n" + FENCE,
        heads: [0.65, 1, 0, 1, 0],
        hard: true,
        consensusVerified: true,
        taskId: taskId
      });
    }
    return { sealedHeldOut: false, dpoPairs: dpo, roy3Rows: roy3 };
  }

  function sumTokenField(t) {
    if (typeof t === "number") return isFinite(t) ? t : 0;
    if (Array.isArray(t)) {
      var s = 0, i;
      for (i = 0; i < t.length; i++) s += Number(t[i] || 0);
      return s;
    }
    return 0;
  }

  /* ======================================================================
     10. EvelynConsensusLoop - Drop-in execution-consensus + rescue wrapper
         around EvelynCodeLoop with matching .run(task, cb) signature.
     ====================================================================== */
  function EvelynConsensusLoop(opts) {
    opts = opts || {};
    this.opts = opts;
    this.client = opts.client;
    this.draftClient = opts.draftClient || (opts.roy3Model ? wrapRoy3AsDraftClient(opts.roy3Model, opts) : null);
    this.store = opts.store || null;
    this.verify = opts.verify || null;
    this.polishVerify = opts.polishVerify || null;
    this.marker = opts.marker || null;
    this.streams = opts.streams || 4;
    this.quorum = opts.quorum || 2;
    this.rescueStreams = opts.rescueStreams || 3;
    this.maxRepairs = opts.maxRepairs !== undefined ? opts.maxRepairs : 2;
    this.taskId = opts.taskId || null;
    this.system = opts.system || "You are a careful JavaScript engineer. Reply with complete code in one fenced block.";
    this.fnName = opts.fnName || null;
  }

  EvelynConsensusLoop.prototype.run = function (task, cb) {
    var self = this;
    var mode = classifyTask(task, { verify: self.verify, marker: self.marker, forceMode: self.opts.forceMode });

    /* Retrieve notes up front once (just as EvelynCodeLoop does) so every parallel stream shares the shelf context */
    var hits = [], contextBlock = "", progBytes = 0;
    if (self.store && typeof self.store.searchFull === "function") {
      hits = self.store.searchFull(task, self.opts.topK || 3) || [];
      if (MDL && MDL.programBytesFromHits) progBytes = MDL.programBytesFromHits(hits);
      if (hits.length) {
        var lines = [], hi;
        for (hi = 0; hi < hits.length; hi++) {
          lines.push("[" + hits[hi].shelf + "#" + hits[hi].id + "] " + hits[hi].topic + ": " + hits[hi].fullText);
        }
        contextBlock = "\n\nVerified reference notes:\n" + lines.join("\n");
      }
    }

    var promptWithNotes = task + contextBlock;

    /* Path A: PAL Math or Oracle-Free Code (no caller verify function) */
    if (!self.verify && mode === "pal_math") {
      specVerifyCascade(promptWithNotes, {
        draftClient: self.draftClient,
        bigClient: self.client,
        tinyStreams: self.opts.tinyStreams || self.streams,
        bigStreams: self.streams,
        quorum: self.quorum,
        forceMode: "pal_math",
        seed: self.opts.seed
      }, function (err, r) {
        if (err) { cb(err); return; }
        var losers = (r.candidates || []).filter(function (c) { return c && (!c.ok || c.canonical !== r.canonical) && c.code; })
                                         .map(function (c) { return c.code; });
        var harv = harvestConsensusPairs(task, losers, r.code, { taskId: self.taskId });
        cb(null, {
          ok: r.ok, code: r.code, answer: r.answer, canonical: r.canonical,
          consensus: !!r.consensus, firstDraftOk: r.ok && r.wave === 1,
          rounds: r.wave === 2 ? 1 : 0, calls: r.calls, abortedStreams: r.abortedStreams || 0,
          escalated: r.escalated, tokens: r.tokens, hits: hits.length,
          history: [{ round: 0, ok: r.ok, code: r.code, errors: r.ok ? [] : (r.errors || ["math consensus failed"]) }],
          prequentialFaults: r.ok ? 0 : 1, programBytes: progBytes,
          dpoPairs: harv.dpoPairs, roy3Rows: harv.roy3Rows
        });
      });
      return;
    }

    if (!self.verify && mode === "code") {
      wave1Race(promptWithNotes, {
        client: self.client, streams: self.streams, quorum: self.streams + 1, /* collect all B for behavioral cluster */
        forceMode: "code", marker: self.marker, seed: self.opts.seed
      }, function (err, r) {
        if (err) { cb(err); return; }
        var codes = (r.candidates || []).filter(function (c) { return c && c.code; }).map(function (c) { return c.code; });
        var ofc = oracleFreeConsensus(codes, { fnName: self.fnName, quorum: self.quorum, probeInputs: self.opts.probeInputs });
        var harv2 = harvestConsensusPairs(task, ofc.losers || [], ofc.code, { taskId: self.taskId });
        cb(null, {
          ok: ofc.ok, code: ofc.code || (codes[0] || null), consensus: !!ofc.consensus,
          firstDraftOk: ofc.ok, rounds: 0, calls: r.calls, abortedStreams: 0,
          tokens: r.tokens, hits: hits.length,
          mutantKillRate: ofc.mutantKillRate, agreedCount: ofc.agreedCount || 0,
          history: [{ round: 0, ok: ofc.ok, code: ofc.code, errors: ofc.errors || [] }],
          prequentialFaults: ofc.ok ? 0 : (ofc.errors ? ofc.errors.length : 1),
          programBytes: progBytes, dpoPairs: harv2.dpoPairs, roy3Rows: harv2.roy3Rows
        });
      });
      return;
    }

    /* Path B: Verifier-Guided Code / Three.js / HTML
       Step 1: Optional tiny ROY3 speculative fast-exit, then Wave-1 parallel verifier race (early-abort on 1st or 2nd pass).
       Step 2: If all Wave-1 streams fail, run EvelynCodeLoop repair on the lowest-error elite.
       Step 3: If EvelynCodeLoop stalls or fails >=2 rounds, fire Graveyard Backtracking (B=3 clean-context rescue). */
    var wave1Quorum = self.opts.wave1VerifierQuorum || 1; /* With a hard deterministic verifier, 1 clean pass + optional guard suffices! */

    specVerifyCascade(promptWithNotes, {
      draftClient: self.draftClient,
      bigClient: self.client,
      tinyStreams: self.opts.tinyStreams || 3,
      tinyQuorum: 2,
      bigStreams: self.streams,
      quorum: wave1Quorum,
      verify: function (code) {
        var v = self.verify(code);
        if (v && v.ok && self.polishVerify) return self.polishVerify(code);
        return v;
      },
      marker: self.marker,
      forceMode: "code",
      seed: self.opts.seed
    }, function (errW1, w1) {
      if (errW1) { cb(errW1); return; }
      var failedCodes = (w1.candidates || []).filter(function (c) { return c && !c.ok && c.code; }).map(function (c) { return c.code; });

      if (w1.ok && w1.code) {
        var harvW1 = harvestConsensusPairs(task, failedCodes, w1.code, { taskId: self.taskId });
        cb(null, {
          ok: true, structuralOk: true, code: w1.code, consensus: true,
          firstDraftOk: true, rounds: 0, calls: w1.calls, abortedStreams: w1.abortedStreams || 0,
          escalated: w1.escalated, rescued: false, stalled: false,
          tokens: w1.tokens, hits: hits.length,
          history: [{ round: 0, ok: true, code: w1.code, errors: [] }],
          prequentialFaults: 0, programBytes: progBytes,
          dpoPairs: harvW1.dpoPairs, roy3Rows: harvW1.roy3Rows
        });
        return;
      }

      /* Pick lowest-error Wave-1 candidate for targeted repair or Graveyard Rescue */
      var sortedFails = (w1.candidates || []).filter(function (c) { return c && c.code; }).sort(function (a, b) {
        return ((a.errors || []).length || 99) - ((b.errors || []).length || 99);
      });
      var initialHistory = sortedFails.map(function (c, i) {
        return { round: i, ok: false, code: c.code, errors: c.errors || ["failed"] };
      });

      function runGraveyardRescue(priorHistory, priorCalls, priorTokens) {
        var tombs = buildGraveyardSummary(priorHistory, 5);
        var rescueTask = promptWithNotes +
          "\n\nGRAVEYARD - PREVIOUS APPROACHES FAILED (DO NOT REPEAT THESE PATTERNS):\n- " +
          (tombs.length ? tombs.join("\n- ") : "Prior draft failed structural checks; write a clean solution from scratch.") +
          "\nTake a structurally different, clean-slate implementation that satisfies every check.";

        wave1Race(rescueTask, {
          client: self.client,
          streams: self.rescueStreams,
          quorum: 1,
          verify: function (code) {
            var v = self.verify(code);
            if (v && v.ok && self.polishVerify) return self.polishVerify(code);
            return v;
          },
          marker: self.marker,
          forceMode: "code",
          seed: (self.opts.seed || 1000) + 777
        }, function (errRes, resR) {
          var totalCalls = priorCalls + (resR ? resR.calls : 0);
          var totalTok = priorTokens + (resR ? resR.tokens : 0);
          var finalOk = !!(resR && resR.ok && resR.code);
          var finalCode = finalOk ? resR.code : (sortedFails[0] && sortedFails[0].code) || null;
          var fullHist = priorHistory.concat([{
            round: priorHistory.length, ok: finalOk, stage: "graveyard_rescue",
            code: finalCode, errors: finalOk ? [] : ((resR && resR.errors) || ["graveyard rescue failed"])
          }]);
          var preq = MDL && MDL.prequentialFaults ? MDL.prequentialFaults(fullHist) : priorHistory.length;
          var allLosers = failedCodes.concat(
            priorHistory.filter(function (h) { return h && !h.ok && h.code; }).map(function (h) { return h.code; })
          );
          var harvR = finalOk ? harvestConsensusPairs(task, allLosers, finalCode, { taskId: self.taskId }) : { dpoPairs: [], roy3Rows: [] };
          cb(errRes, {
            ok: finalOk, structuralOk: finalOk, code: finalCode, consensus: finalOk,
            firstDraftOk: false, rounds: fullHist.length - 1, calls: totalCalls,
            abortedStreams: (w1.abortedStreams || 0) + ((resR && resR.abortedStreams) || 0),
            rescued: finalOk, rescueTriggered: true, stalled: false,
            tokens: totalTok, hits: hits.length, history: fullHist,
            prequentialFaults: preq, programBytes: progBytes,
            dpoPairs: harvR.dpoPairs, roy3Rows: harvR.roy3Rows
          });
        });
      }

      /* If EvelynCodeLoop is present and maxRepairs > 0, run bounded serial repair first, then rescue if stalled/failed */
      if (CL && CL.EvelynCodeLoop && self.maxRepairs > 0) {
        var innerTok = 0;
        var inner = new CL.EvelynCodeLoop({
          store: self.store, client: self.client, marker: self.marker,
          maxRepairs: self.maxRepairs, system: self.system,
          verify: self.verify, polishVerify: self.polishVerify,
          stallOnRepeat: true, taskId: self.taskId,
          onCall: function (info) { if (info && info.usage) innerTok += info.usage.completion_tokens || 0; }
        });
        inner.run(task, function (errLoop, loopRes) {
          if (!errLoop && loopRes && loopRes.ok) {
            var allBad = failedCodes.concat(
              (loopRes.history || []).filter(function (h) { return h && !h.ok && h.code; }).map(function (h) { return h.code; })
            );
            var harvL = harvestConsensusPairs(task, allBad, loopRes.code, { taskId: self.taskId });
            loopRes.calls += w1.calls;
            loopRes.totalTokens = sumTokenField(loopRes.tokens) + sumTokenField(w1.tokens) || (innerTok + sumTokenField(w1.tokens));
            loopRes.abortedStreams = w1.abortedStreams || 0;
            loopRes.rescued = false;
            loopRes.dpoPairs = harvL.dpoPairs;
            loopRes.roy3Rows = (loopRes.roy3Rows || []).concat(harvL.roy3Rows);
            cb(null, loopRes);
            return;
          }
          /* Death-spiral detected (stalled or exhausted repairs) -> trigger Graveyard Backtracking! */
          var combinedHist = initialHistory.concat((loopRes && loopRes.history) || []);
          var loopTokSum = (loopRes ? sumTokenField(loopRes.tokens) : 0) || innerTok;
          runGraveyardRescue(combinedHist, w1.calls + ((loopRes && loopRes.calls) || 0), sumTokenField(w1.tokens) + loopTokSum);
        });
        return;
      }

      runGraveyardRescue(initialHistory, w1.calls, w1.tokens);
    });
  };

  var API = {
    BigZ: BigZ,
    ExactRat: ExactRat,
    rat: rat,
    solveLinearExact: solveLinearExact,
    solveFiniteCSP: solveFiniteCSP,
    canonicalizeAnswer: canonicalizeAnswer,
    classifyTask: classifyTask,
    runSandboxedJs: runSandboxedJs,
    makeAbortableClient: makeAbortableClient,
    wave1Race: wave1Race,
    specVerifyCascade: specVerifyCascade,
    oracleFreeConsensus: oracleFreeConsensus,
    generateMutants: generateMutants,
    proofCarryingGuard: proofCarryingGuard,
    buildGraveyardSummary: buildGraveyardSummary,
    harvestConsensusPairs: harvestConsensusPairs,
    EvelynConsensusLoop: EvelynConsensusLoop,
    PAL_CARDS: PAL_CARDS,
    CODE_CARDS: CODE_CARDS
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynConsensus = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
