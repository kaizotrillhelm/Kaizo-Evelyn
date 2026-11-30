/* evelyn_synth_coder.js - Tier-1 Zero-LLM Neuro-Symbolic Program Synthesizer for Evelyn.
   Plain ES5, zero dependencies, file:// and Node.
   Combines:
     1. Typed AST Primitive Library (Array/Number transforms, reducers, scalar ops + invented macros)
     2. 26-Feature Live Runtime State-Goal Encoder + 64-bit zero-alloc FNV-1a state deduplication
     3. Hand-written Float64Array Dual-Head Policy + Value Neural Network with AdamW & dynamic output growth
     4. Self-Play Hindsight Dreaming + Experience Replay (learns from raw manual primitives, 0 human examples)
     5. Neural A* Search + Conditional `if / else` Branch Synthesis + MDL Wake-Sleep Macro Discovery
     6. Modular JS Code Compiler + EvelynNeuralMMU E-Graph Post-Optimization + Live Holdout Verifier */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var MMU = null;
  try { MMU = isNode ? require("./evelyn_neural_mmu.js") : root.EvelynNeuralMMU; } catch (e0) { MMU = null; }
  var MDL = null;
  try { MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl; } catch (e1) { MDL = null; }
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }

  /* ======================================================================
     1. DETERMINISTIC PRNG & FAST 64-BIT STRUCTURAL STATE HASHING (ZERO JSON!)
     ====================================================================== */
  function XorShift32(seed) {
    this.s = (seed === undefined ? 1337 : seed) >>> 0;
    if (this.s === 0) this.s = 1337;
  }
  XorShift32.prototype.next = function () {
    var x = this.s;
    x ^= (x << 13) >>> 0; x >>>= 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  };

  function mul32(a, b) {
    var aLo = a & 0xFFFF, aHi = (a >>> 16) & 0xFFFF;
    var bLo = b & 0xFFFF, bHi = (b >>> 16) & 0xFFFF;
    return ((aLo * bLo) + (((aLo * bHi + aHi * bLo) & 0xFFFF) << 16)) >>> 0;
  }

  function hashStates(states) {
    var h1 = 0x811c9dc5, h2 = 0x9e3779b1, i, j, s, q;
    for (i = 0; i < states.length; i++) {
      s = states[i];
      h1 = mul32(h1 ^ 0x55, 0x01000193);
      h2 = mul32(h2 ^ 0xaa, 0x01000193);
      if (typeof s === "number") {
        q = Math.round(s * 1e4) | 0;
        h1 = mul32(h1 ^ (q & 0xff), 0x01000193);
        h1 = mul32(h1 ^ ((q >>> 8) & 0xff), 0x01000193);
        h1 = mul32(h1 ^ ((q >>> 16) & 0xff), 0x01000193);
        h1 = mul32(h1 ^ ((q >>> 24) & 0xff), 0x01000193);
        h2 = mul32(h2 ^ q, 0x85ebca6b);
      } else {
        h1 = mul32(h1 ^ (s.length & 0xff), 0x01000193);
        h2 = mul32(h2 ^ (s.length + 17), 0x85ebca6b);
        for (j = 0; j < s.length; j++) {
          q = Math.round(s[j] * 1e4) | 0;
          h1 = mul32(h1 ^ (q & 0xff), 0x01000193);
          h1 = mul32(h1 ^ ((q >>> 8) & 0xff), 0x01000193);
          h2 = mul32(h2 ^ ((q + j * 31) | 0), 0x85ebca6b);
        }
      }
    }
    return (h1 >>> 0).toString(16) + ":" + (h2 >>> 0).toString(16);
  }

  /* ======================================================================
     2. DEFAULT RUNTIME LIBRARIES, TYPED PRIMITIVES & BRANCH PREDICATES
     ====================================================================== */
  var DEFAULT_RUNTIME = {
    PulseGrid: {
      movingAvg2: function (arr) {
        if (arr.length < 2) return [];
        var out = [], i;
        for (i = 0; i < arr.length - 1; i++) out.push((arr[i] + arr[i + 1]) * 0.5);
        return out;
      },
      deltas: function (arr) {
        if (arr.length < 2) return [];
        var out = [], i;
        for (i = 0; i < arr.length - 1; i++) out.push(arr[i + 1] - arr[i]);
        return out;
      },
      filterAboveMean: function (arr) {
        if (!arr.length) return [];
        var s = 0, i, out = [];
        for (i = 0; i < arr.length; i++) s += arr[i];
        var m = s / arr.length;
        for (i = 0; i < arr.length; i++) if (arr[i] > m) out.push(arr[i]);
        return out;
      }
    },
    Sentinel: {
      countOver10: function (arr) {
        var c = 0, i;
        for (i = 0; i < arr.length; i++) if (arr[i] > 10) c++;
        return c;
      }
    }
  };

  var DEFAULT_PRIMITIVES = [
    { name: "filterPos",       inType: "Array",  outType: "Array",  fn: function (a) { return a.filter(function (x) { return x > 0; }); },              toJS: function (v) { return v + ".filter(function(x){return x > 0;})"; } },
    { name: "absAll",          inType: "Array",  outType: "Array",  fn: function (a) { return a.map(Math.abs); },                                        toJS: function (v) { return v + ".map(Math.abs)"; } },
    { name: "double",          inType: "Array",  outType: "Array",  fn: function (a) { return a.map(function (x) { return x * 2; }); },                  toJS: function (v) { return v + ".map(function(x){return x * 2;})"; } },
    { name: "square",          inType: "Array",  outType: "Array",  fn: function (a) { return a.map(function (x) { return x * x; }); },                  toJS: function (v) { return v + ".map(function(x){return x * x;})"; } },
    { name: "sortAsc",         inType: "Array",  outType: "Array",  fn: function (a) { return a.slice(0).sort(function (x, y) { return x - y; }); },     toJS: function (v) { return v + ".slice(0).sort(function(a,b){return a - b;})"; } },
    { name: "reverse",         inType: "Array",  outType: "Array",  fn: function (a) { return a.slice(0).reverse(); },                                   toJS: function (v) { return v + ".slice(0).reverse()"; } },
    { name: "dropFirst",       inType: "Array",  outType: "Array",  fn: function (a) { return a.slice(1); },                                             toJS: function (v) { return v + ".slice(1)"; } },
    { name: "movingAvg2",      inType: "Array",  outType: "Array",  fn: function (a) { return DEFAULT_RUNTIME.PulseGrid.movingAvg2(a); },                toJS: function (v) { return "PulseGrid.movingAvg2(" + v + ")"; } },
    { name: "deltas",          inType: "Array",  outType: "Array",  fn: function (a) { return DEFAULT_RUNTIME.PulseGrid.deltas(a); },                    toJS: function (v) { return "PulseGrid.deltas(" + v + ")"; } },
    { name: "filterAboveMean", inType: "Array",  outType: "Array",  fn: function (a) { return DEFAULT_RUNTIME.PulseGrid.filterAboveMean(a); },           toJS: function (v) { return "PulseGrid.filterAboveMean(" + v + ")"; } },
    { name: "sum",             inType: "Array",  outType: "Number", fn: function (a) { var s = 0, i; for (i = 0; i < a.length; i++) s += a[i]; return s; }, toJS: function (v) { return v + ".reduce(function(a,b){return a + b;}, 0)"; } },
    { name: "max",             inType: "Array",  outType: "Number", fn: function (a) { return a.length ? Math.max.apply(null, a) : 0; },                 toJS: function (v) { return "Math.max.apply(null, " + v + ")"; } },
    { name: "countOver10",     inType: "Array",  outType: "Number", fn: function (a) { return DEFAULT_RUNTIME.Sentinel.countOver10(a); },                toJS: function (v) { return "Sentinel.countOver10(" + v + ")"; } },
    { name: "round",           inType: "Number", outType: "Number", fn: function (n) { return Math.round(n); },                                          toJS: function (v) { return "Math.round(" + v + ")"; } },
    { name: "doubleNum",       inType: "Number", outType: "Number", fn: function (n) { return n * 2; },                                                  toJS: function (v) { return "(" + v + " * 2)"; } },
    { name: "add10",           inType: "Number", outType: "Number", fn: function (n) { return n + 10; },                                                 toJS: function (v) { return "(" + v + " + 10)"; } }
  ];

  /* Opt-in primitive banks (pass `primitives: DEFAULT_PRIMITIVES.concat(STRING_PRIMITIVES, CANVAS_PRIMITIVES)`).
     They keep the Array / Number type system: a String is an Array of UTF-16 char codes and a Canvas row is
     an Array of 0..255 channel values, so the policy net, the featurizer and the A* search are unchanged. */
  var STRING_PRIMITIVES = [
    { name: "upperCodes", inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return (c >= 97 && c <= 122) ? c - 32 : c; }); }, toJS: function (v) { return v + ".map(function(c){return (c >= 97 && c <= 122) ? c - 32 : c;})"; } },
    { name: "lowerCodes", inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return (c >= 65 && c <= 90) ? c + 32 : c; }); }, toJS: function (v) { return v + ".map(function(c){return (c >= 65 && c <= 90) ? c + 32 : c;})"; } },
    { name: "dropSpaces", inType: "Array", outType: "Array", fn: function (a) { return a.filter(function (c) { return c !== 32; }); },                   toJS: function (v) { return v + ".filter(function(c){return c !== 32;})"; } },
    { name: "countSpaces", inType: "Array", outType: "Number", fn: function (a) { var n = 0, i; for (i = 0; i < a.length; i++) if (a[i] === 32) n++; return n; }, toJS: function (v) { return v + ".filter(function(c){return c === 32;}).length"; } }
  ];

  var CANVAS_PRIMITIVES = [
    { name: "invert255",   inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return 255 - c; }); },               toJS: function (v) { return v + ".map(function(c){return 255 - c;})"; } },
    { name: "clamp255",    inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return c < 0 ? 0 : (c > 255 ? 255 : c); }); }, toJS: function (v) { return v + ".map(function(c){return c < 0 ? 0 : (c > 255 ? 255 : c);})"; } },
    { name: "threshold128", inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return c >= 128 ? 255 : 0; }); },    toJS: function (v) { return v + ".map(function(c){return c >= 128 ? 255 : 0;})"; } },
    { name: "halfBright",  inType: "Array", outType: "Array", fn: function (a) { return a.map(function (c) { return c >> 1; }); },                toJS: function (v) { return v + ".map(function(c){return c >> 1;})"; } }
  ];

  var DEFAULT_PREDICATES = [
    { name: "hasNegatives", fn: function (a) { return Array.isArray(a) && a.some(function (x) { return x < 0; }); },   toJS: function (v) { return v + ".some(function(x){return x < 0;})"; } },
    { name: "hasOver10",    fn: function (a) { return Array.isArray(a) && a.some(function (x) { return x > 10; }); },  toJS: function (v) { return v + ".some(function(x){return x > 10;})"; } },
    { name: "isEvenLen",    fn: function (a) { return Array.isArray(a) && (a.length & 1) === 0; },                     toJS: function (v) { return "(" + v + ".length % 2 === 0)"; } },
    { name: "isSortedAsc",  fn: function (a) { return Array.isArray(a) && a.every(function (x, i) { return i === 0 || x >= a[i - 1]; }); }, toJS: function (v) { return v + ".every(function(x,i,a){return i === 0 || x >= a[i - 1];})"; } }
  ];

  /* ======================================================================
     3. 26-FEATURE STATE-GOAL ENCODER (BOUNDED [-1, 1], FINITE GUARANTEED)
     ====================================================================== */
  var FEATURE_DIM = 26;
  var MAX_NORM_DEPTH = 6;

  function getType(val) { return Array.isArray(val) ? "Array" : "Number"; }

  function valuesEqual(a, b) {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      for (var i = 0; i < a.length; i++) if (!valuesEqual(a[i], b[i])) return false;
      return true;
    }
    return false;
  }

  function isCleanValue(val) {
    if (typeof val === "number") return isFinite(val) && Math.abs(val) < 1e5;
    if (!Array.isArray(val) || val.length === 0 || val.length > 20) return false;
    for (var i = 0; i < val.length; i++) if (!isFinite(val[i]) || Math.abs(val[i]) >= 1e5) return false;
    return true;
  }

  function tanh(x) {
    if (x > 20) return 1;
    if (x < -20) return -1;
    var e2 = Math.exp(2 * x);
    return (e2 - 1) / (e2 + 1);
  }

  function summarize(val) {
    if (typeof val === "number") {
      return {
        isArr: 0, len: 1, min: val, max: val, mean: val, std: 0,
        hasNeg: val < 0 ? 1 : 0, negFrac: val < 0 ? 1 : 0,
        isSortedAsc: 1, isSortedDesc: 1, over10Frac: val > 10 ? 1 : 0,
        hasFloat: (Math.floor(val) === val) ? 0 : 1
      };
    }
    if (!val.length) {
      return { isArr: 1, len: 0, min: 0, max: 0, mean: 0, std: 0, hasNeg: 0, negFrac: 0, isSortedAsc: 1, isSortedDesc: 1, over10Frac: 0, hasFloat: 0 };
    }
    var min = Infinity, max = -Infinity, sum = 0, neg = 0, over10 = 0;
    var asc = 1, desc = 1, flt = 0, i, x;
    for (i = 0; i < val.length; i++) {
      x = val[i];
      if (x < min) min = x;
      if (x > max) max = x;
      sum += x;
      if (x < 0) neg++;
      if (x > 10) over10++;
      if (Math.floor(x) !== x) flt = 1;
      if (i > 0) {
        if (x < val[i - 1]) asc = 0;
        if (x > val[i - 1]) desc = 0;
      }
    }
    var mean = sum / val.length, vSum = 0;
    for (i = 0; i < val.length; i++) vSum += (val[i] - mean) * (val[i] - mean);
    return {
      isArr: 1, len: val.length, min: min, max: max, mean: mean, std: Math.sqrt(vSum / val.length),
      hasNeg: neg > 0 ? 1 : 0, negFrac: neg / val.length,
      isSortedAsc: asc, isSortedDesc: desc, over10Frac: over10 / val.length, hasFloat: flt
    };
  }

  function featurizeStateGoal(curr, target) {
    var c = summarize(curr), t = summarize(target);
    var f = new Float64Array(FEATURE_DIM);
    f[0]  = c.isArr;
    f[1]  = t.isArr;
    f[2]  = tanh(c.len / 6);
    f[3]  = tanh(t.len / 6);
    f[4]  = tanh((t.len - c.len) / 4);
    f[5]  = tanh((t.len / (c.len + 0.5)) - 1);
    f[6]  = c.hasNeg;
    f[7]  = t.hasNeg;
    f[8]  = c.negFrac;
    f[9]  = c.isSortedAsc;
    f[10] = t.isSortedAsc;
    f[11] = c.isSortedDesc;
    f[12] = t.isSortedDesc;
    f[13] = c.hasFloat;
    f[14] = t.hasFloat;
    f[15] = tanh(c.mean / 15);
    f[16] = tanh(t.mean / 15);
    f[17] = tanh((t.mean - c.mean) / 15);
    f[18] = tanh((t.mean / (Math.abs(c.mean) + 1)) / 3);
    f[19] = tanh(c.min / 20);
    f[20] = tanh(t.min / 20);
    f[21] = tanh(c.max / 25);
    f[22] = tanh(t.max / 25);
    f[23] = tanh(c.std / 12);
    f[24] = c.over10Frac;
    f[25] = valuesEqual(curr, target) ? 1 : 0;
    return f;
  }

  /* ======================================================================
     4. FLOAT64ARRAY ADAM LINEAR LAYER & DUAL-HEAD POLICY + VALUE NETWORK
     ====================================================================== */
  function AdamLinearLayer(inDim, outDim, rng) {
    this.inDim = inDim;
    this.outDim = outDim;
    this.t = 0;
    var scale = Math.sqrt(2 / (inDim + outDim)), i;
    this.W = new Float64Array(outDim * inDim);
    for (i = 0; i < this.W.length; i++) this.W[i] = ((rng ? rng.next() : Math.random()) * 2 - 1) * scale;
    this.b = new Float64Array(outDim);
    this.dW = new Float64Array(this.W.length);
    this.db = new Float64Array(outDim);
    this.mW = new Float64Array(this.W.length);
    this.vW = new Float64Array(this.W.length);
    this.mb = new Float64Array(outDim);
    this.vb = new Float64Array(outDim);
  }

  AdamLinearLayer.prototype.forward = function (x) {
    var out = new Float64Array(this.outDim), o, i, sum, row;
    for (o = 0; o < this.outDim; o++) {
      sum = this.b[o]; row = o * this.inDim;
      for (i = 0; i < this.inDim; i++) sum += this.W[row + i] * x[i];
      out[o] = sum;
    }
    return out;
  };

  AdamLinearLayer.prototype.backward = function (x, dOut) {
    var dIn = new Float64Array(this.inDim), o, i, g, row;
    for (o = 0; o < this.outDim; o++) {
      g = dOut[o];
      this.db[o] += g;
      row = o * this.inDim;
      for (i = 0; i < this.inDim; i++) {
        this.dW[row + i] += g * x[i];
        dIn[i] += this.W[row + i] * g;
      }
    }
    return dIn;
  };

  AdamLinearLayer.prototype.zeroGrad = function () {
    var i;
    for (i = 0; i < this.dW.length; i++) this.dW[i] = 0;
    for (i = 0; i < this.db.length; i++) this.db[i] = 0;
  };

  AdamLinearLayer.prototype.stepAdam = function (lr, batchSize, weightDecay) {
    var wd = weightDecay !== undefined ? weightDecay : 1e-4;
    this.t++;
    var b1 = 0.9, b2 = 0.999, eps = 1e-8;
    var bc1 = 1 - Math.pow(b1, this.t), bc2 = 1 - Math.pow(b2, this.t), k, g;
    for (k = 0; k < this.W.length; k++) {
      g = this.dW[k] / batchSize + wd * this.W[k];
      this.mW[k] = b1 * this.mW[k] + (1 - b1) * g;
      this.vW[k] = b2 * this.vW[k] + (1 - b2) * g * g;
      this.W[k] -= (lr * (this.mW[k] / bc1)) / (Math.sqrt(this.vW[k] / bc2) + eps);
      this.dW[k] = 0;
    }
    for (k = 0; k < this.outDim; k++) {
      g = this.db[k] / batchSize;
      this.mb[k] = b1 * this.mb[k] + (1 - b1) * g;
      this.vb[k] = b2 * this.vb[k] + (1 - b2) * g * g;
      this.b[k] -= (lr * (this.mb[k] / bc1)) / (Math.sqrt(this.vb[k] / bc2) + eps);
      this.db[k] = 0;
    }
  };

  AdamLinearLayer.prototype.expandOutputs = function (extra, rng) {
    var newOut = this.outDim + extra, scale = Math.sqrt(2 / (this.inDim + newOut));
    function grow(oldArr, newLen, initNew) {
      var next = new Float64Array(newLen), i;
      next.set(oldArr);
      if (initNew) for (i = oldArr.length; i < newLen; i++) next[i] = ((rng ? rng.next() : Math.random()) * 2 - 1) * scale;
      return next;
    }
    var newW = newOut * this.inDim;
    this.W  = grow(this.W,  newW, true);
    this.dW = grow(this.dW, newW, false);
    this.mW = grow(this.mW, newW, false);
    this.vW = grow(this.vW, newW, false);
    this.b  = grow(this.b,  newOut, false);
    this.db = grow(this.db, newOut, false);
    this.mb = grow(this.mb, newOut, false);
    this.vb = grow(this.vb, newOut, false);
    this.outDim = newOut;
  };

  AdamLinearLayer.prototype.toJSON = function () {
    return { inDim: this.inDim, outDim: this.outDim, W: Array.prototype.slice.call(this.W), b: Array.prototype.slice.call(this.b) };
  };
  AdamLinearLayer.fromJSON = function (o) {
    var l = new AdamLinearLayer(o.inDim, o.outDim);
    l.W.set(o.W); l.b.set(o.b);
    return l;
  };

  function DualHeadPolicyValueNet(inputDim, numOps, rng) {
    this.rng = rng || new XorShift32(42);
    this.fc1 = new AdamLinearLayer(inputDim, 64, this.rng);
    this.fc2 = new AdamLinearLayer(64, 48, this.rng);
    this.policyHead = new AdamLinearLayer(48, numOps, this.rng);
    this.valueHead  = new AdamLinearLayer(48, 1, this.rng);
  }

  DualHeadPolicyValueNet.prototype.forward = function (x) {
    var z1 = this.fc1.forward(x), h1 = new Float64Array(z1.length), i;
    for (i = 0; i < z1.length; i++) h1[i] = tanh(z1[i]);
    var z2 = this.fc2.forward(h1), h2 = new Float64Array(z2.length);
    for (i = 0; i < z2.length; i++) h2[i] = tanh(z2[i]);

    var logits = this.policyHead.forward(h2), maxL = -1e30, sumExp = 0;
    for (i = 0; i < logits.length; i++) if (logits[i] > maxL) maxL = logits[i];
    var probs = new Float64Array(logits.length);
    for (i = 0; i < logits.length; i++) { probs[i] = Math.exp(logits[i] - maxL); sumExp += probs[i]; }
    for (i = 0; i < logits.length; i++) probs[i] /= sumExp;

    var vRaw = this.valueHead.forward(h2)[0];
    var value = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, vRaw))));
    return { h1: h1, h2: h2, probs: probs, value: value };
  };

  DualHeadPolicyValueNet.prototype.zeroGrad = function () {
    this.fc1.zeroGrad(); this.fc2.zeroGrad(); this.policyHead.zeroGrad(); this.valueHead.zeroGrad();
  };

  /* Exact gradient of L = -log(p_y) + 1.5 * 0.5 * (v - targetDistNorm)^2 */
  DualHeadPolicyValueNet.prototype.accumulateSample = function (x, targetOpIdx, targetDistNorm) {
    var fwd = this.forward(x), h1 = fwd.h1, h2 = fwd.h2, probs = fwd.probs, value = fwd.value, i;
    var policyLoss = -Math.log(Math.max(probs[targetOpIdx], 1e-12));
    var valueDiff = value - targetDistNorm;
    var valueLoss = 0.5 * valueDiff * valueDiff;

    var dLogits = new Float64Array(probs.length);
    for (i = 0; i < probs.length; i++) dLogits[i] = probs[i] - (i === targetOpIdx ? 1 : 0);
    var dValRaw = new Float64Array([1.5 * valueDiff * value * (1 - value)]);

    var dH2Pol = this.policyHead.backward(h2, dLogits);
    var dH2Val = this.valueHead.backward(h2, dValRaw);
    var dZ2 = new Float64Array(h2.length);
    for (i = 0; i < h2.length; i++) dZ2[i] = (dH2Pol[i] + dH2Val[i]) * (1 - h2[i] * h2[i]);

    var dH1 = this.fc2.backward(h1, dZ2);
    var dZ1 = new Float64Array(h1.length);
    for (i = 0; i < h1.length; i++) dZ1[i] = dH1[i] * (1 - h1[i] * h1[i]);
    this.fc1.backward(x, dZ1);

    return { policyLoss: policyLoss, valueLoss: valueLoss, totalLoss: policyLoss + 1.5 * valueLoss };
  };

  DualHeadPolicyValueNet.prototype.stepAdam = function (lr, batchSize) {
    this.fc1.stepAdam(lr, batchSize);
    this.fc2.stepAdam(lr, batchSize);
    this.policyHead.stepAdam(lr, batchSize);
    this.valueHead.stepAdam(lr, batchSize);
  };

  DualHeadPolicyValueNet.prototype.expandPolicyOutputs = function (extra) {
    this.policyHead.expandOutputs(extra, this.rng);
  };

  DualHeadPolicyValueNet.prototype.predict = function (x) {
    var fwd = this.forward(x);
    return { probs: fwd.probs, estSteps: fwd.value * MAX_NORM_DEPTH };
  };

  /* ======================================================================
     5. BINARY MIN-HEAP FOR NEURAL A* SEARCH
     ====================================================================== */
  function MinHeap() { this.items = []; }
  MinHeap.prototype.push = function (node) {
    this.items.push(node);
    var i = this.items.length - 1, p, tmp;
    while (i > 0) {
      p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) break;
      tmp = this.items[p]; this.items[p] = this.items[i]; this.items[i] = tmp;
      i = p;
    }
  };
  MinHeap.prototype.pop = function () {
    var top = this.items[0], last = this.items.pop(), i = 0, s, l, r, tmp;
    if (this.items.length > 0) {
      this.items[0] = last;
      while (true) {
        s = i; l = (i << 1) + 1; r = l + 1;
        if (l < this.items.length && this.items[l].f < this.items[s].f) s = l;
        if (r < this.items.length && this.items[r].f < this.items[s].f) s = r;
        if (s === i) break;
        tmp = this.items[i]; this.items[i] = this.items[s]; this.items[s] = tmp;
        i = s;
      }
    }
    return top;
  };

  /* ======================================================================
     6. EVELYN SYNTH CODER (SELF-PLAY + WAKE-SLEEP + NEURAL A* + BRANCHING)
     ====================================================================== */
  function EvelynSynthCoder(opts) {
    opts = opts || {};
    this.rng = new XorShift32(opts.seed !== undefined ? opts.seed : 2026);
    var prims = opts.primitives || DEFAULT_PRIMITIVES;
    this.predicates = opts.predicates || DEFAULT_PREDICATES;
    this.runtime = opts.runtime || DEFAULT_RUNTIME;
    this.library = [];
    for (var i = 0; i < prims.length; i++) {
      this.library.push({
        id: i, name: prims[i].name, inType: prims[i].inType, outType: prims[i].outType,
        fn: prims[i].fn, toJS: prims[i].toJS, isMacro: false, components: [i]
      });
    }
    this.net = new DualHeadPolicyValueNet(FEATURE_DIM, this.library.length, this.rng);
    this.solvedMemory = [];
  }

  EvelynSynthCoder.prototype.generateDreams = function (numPrograms, maxDepth) {
    var samples = [], nProg = numPrograms || 3000, mDepth = maxDepth || 5, p, s, i;
    for (p = 0; p < nProg; p++) {
      var len = 3 + Math.floor(this.rng.next() * 4), state = [];
      for (i = 0; i < len; i++) state.push(Math.floor(this.rng.next() * 21) - 7);
      var depth = 1 + Math.floor(this.rng.next() * mDepth);
      var traj = [{ state: state }];

      for (s = 0; s < depth; s++) {
        var currType = getType(state), valid = [], macros = [];
        for (i = 0; i < this.library.length; i++) {
          if (this.library[i].inType === currType) {
            valid.push(i);
            if (this.library[i].isMacro) macros.push(i);
          }
        }
        if (!valid.length) break;
        var opIdx = (macros.length && this.rng.next() < 0.35)
          ? macros[Math.floor(this.rng.next() * macros.length)]
          : valid[Math.floor(this.rng.next() * valid.length)];
        var next = this.library[opIdx].fn(state);
        if (!isCleanValue(next)) break;
        if (valuesEqual(next, state)) continue;
        traj.push({ state: next, opIdx: opIdx });
        state = next;
      }

      var totalSteps = traj.length - 1;
      if (totalSteps < 1) continue;
      var finalTarget = traj[totalSteps].state;
      for (i = 0; i < totalSteps; i++) {
        samples.push({
          x: featurizeStateGoal(traj[i].state, finalTarget),
          opIdx: traj[i + 1].opIdx,
          distNorm: Math.min((totalSteps - i) / MAX_NORM_DEPTH, 1)
        });
      }
    }
    return samples;
  };

  EvelynSynthCoder.prototype.generateReplaySamples = function (repeatFactor) {
    var samples = [], rep = repeatFactor || 5, m, e, t, r;
    for (m = 0; m < this.solvedMemory.length; m++) {
      var mem = this.solvedMemory[m];
      for (e = 0; e < mem.examples.length; e++) {
        var ex = mem.examples[e], st = ex.input, states = [st];
        for (t = 0; t < mem.ops.length; t++) { st = this.library[mem.ops[t]].fn(st); states.push(st); }
        for (t = 0; t < mem.ops.length; t++) {
          var smp = {
            x: featurizeStateGoal(states[t], ex.output),
            opIdx: mem.ops[t],
            distNorm: Math.min((mem.ops.length - t) / MAX_NORM_DEPTH, 1)
          };
          for (r = 0; r < rep; r++) samples.push(smp);
        }
      }
    }
    return samples;
  };

  EvelynSynthCoder.prototype.train = function (opts) {
    opts = opts || {};
    var epochs = opts.epochs || 10, numDreams = opts.numDreams || 3000, batchSize = opts.batchSize || 32;
    var dreams = this.generateDreams(numDreams, opts.maxDepth || 5);
    var replay = this.generateReplaySamples(6);
    var dataset = dreams.concat(replay), history = [], ep, i, b, j, tmp;

    for (ep = 1; ep <= epochs; ep++) {
      for (i = dataset.length - 1; i > 0; i--) {
        j = Math.floor(this.rng.next() * (i + 1));
        tmp = dataset[i]; dataset[i] = dataset[j]; dataset[j] = tmp;
      }
      var pLoss = 0, vLoss = 0;
      var lr = (opts.lr || 0.004) * (1 - (ep - 1) / (epochs + 3));
      for (i = 0; i < dataset.length; i += batchSize) {
        var end = Math.min(i + batchSize, dataset.length);
        for (b = i; b < end; b++) {
          var s = dataset[b];
          var r = this.net.accumulateSample(s.x, s.opIdx, s.distNorm);
          pLoss += r.policyLoss; vLoss += r.valueLoss;
        }
        this.net.stepAdam(lr, end - i);
      }
      history.push({ epoch: ep, policyLoss: pLoss / Math.max(1, dataset.length), valueLoss: vLoss / Math.max(1, dataset.length) });
    }
    return { dreams: dreams.length, replay: replay.length, history: history };
  };

  /* MDL Sleep Abstraction: invent a reusable macro when a bigram appears >= minFrequency times */
  /* opts.mdlGate: keep the macro only when MDL.reuseProfit says it pays for its own description
     (needs >= 2 distinct solved programs and saved steps worth more than the bytes of the macro). */
  EvelynSynthCoder.prototype.discoverAndInstallMacro = function (minFrequency, mopts) {
    var minF = minFrequency || 2, counts = Object.create(null), m, i, key;
    this.lastMacroGate = null;
    for (m = 0; m < this.solvedMemory.length; m++) {
      var ops = this.solvedMemory[m].ops;
      for (i = 0; i < ops.length - 1; i++) {
        key = ops[i] + "," + ops[i + 1];
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    var bestKey = null, bestCount = 0;
    for (key in counts) {
      if (counts[key] > bestCount) { bestCount = counts[key]; bestKey = key; }
    }
    if (!bestKey || bestCount < minF) return null;

    var parts = bestKey.split(","), aIdx = Number(parts[0]), bIdx = Number(parts[1]);
    var opA = this.library[aIdx], opB = this.library[bIdx];
    /* Context-conditioned: only install when the bigram appears in >= 2 niches / solved programs. */
    if (mopts && mopts.conditioned !== false) {
      var nicheHits = 0, mm;
      for (mm = 0; mm < this.solvedMemory.length; mm++) {
        var oo = this.solvedMemory[mm].ops, qq, hit = false;
        for (qq = 0; qq < oo.length - 1; qq++) {
          if (oo[qq] === aIdx && oo[qq + 1] === bIdx) { hit = true; break; }
        }
        if (hit) nicheHits++;
      }
      if (nicheHits < 2) return null;
    }
    if (mopts && mopts.mdlGate && MDL) {
      var helped = 0, hasPair, q;
      for (m = 0; m < this.solvedMemory.length; m++) {
        hasPair = false;
        for (q = 0; q < this.solvedMemory[m].ops.length - 1; q++) {
          if (this.solvedMemory[m].ops[q] === aIdx && this.solvedMemory[m].ops[q + 1] === bIdx) { hasPair = true; break; }
        }
        if (hasPair) helped++;
      }
      var gate = MDL.reuseProfit(MDL.descriptionCost(opA.toJS("x") + ";" + opB.toJS("x")), helped, bestCount);
      this.lastMacroGate = gate;
      if (!gate.keep) return null;
    }
    var macroCount = 0;
    for (i = 0; i < this.library.length; i++) if (this.library[i].isMacro) macroCount++;
    var macroName = "macro_" + (macroCount + 1) + "_" + opA.name + "_" + opB.name;
    var newId = this.library.length;
    var macro = {
      id: newId, name: macroName, inType: opA.inType, outType: opB.outType,
      isMacro: true, components: [aIdx, bIdx],
      fn: function (x) { return opB.fn(opA.fn(x)); },
      toJS: function (v) { return macroName + "(" + v + ")"; }
    };
    this.library.push(macro);
    this.net.expandPolicyOutputs(1);

    /* Compress solvedMemory with the newly invented macro */
    for (m = 0; m < this.solvedMemory.length; m++) {
      var orig = this.solvedMemory[m].ops, comp = [];
      for (i = 0; i < orig.length; i++) {
        if (i < orig.length - 1 && orig[i] === aIdx && orig[i + 1] === bIdx) { comp.push(newId); i++; }
        else comp.push(orig[i]);
      }
      this.solvedMemory[m].ops = comp;
    }
    return { macro: macro, savedSteps: bestCount };
  };

  /* Neural A* Pipeline Synthesizer (zero JSON.stringify in hot loop!).
     Opt-in LevinTS mode (opts.levin: true) uses Omega rerooting Levin search over op indices. */
  EvelynSynthCoder.prototype.synthesizePipeline = function (examples, opts) {
    opts = opts || {};
    var useNeural = opts.useNeural !== false;
    var maxDepth = opts.maxDepth || 6;
    var maxExpansions = opts.maxExpansions || 25000;
    var remember = opts.remember !== false;
    var valueWeight = opts.valueWeight !== undefined ? opts.valueWeight : 1.1;
    var self = this;

    var startStates = [], targets = [], i, k;
    for (i = 0; i < examples.length; i++) { startStates.push(examples[i].input); targets.push(examples[i].output); }

    if (opts.levin && Omega && Omega.levinEGraphSearch) {
      var egraph = new Omega.SemanticEGraph();
      var ops = [];
      for (i = 0; i < this.library.length; i++) {
        (function (opIdx) {
          ops.push(function (expr) {
            var path = expr ? String(expr).split(",").filter(Boolean).map(Number) : [];
            path.push(opIdx);
            if (path.length > maxDepth) return null;
            return path.join(",");
          });
        })(i);
      }
      function goal(expr) {
        if (!expr) return false;
        var path = String(expr).split(",").filter(Boolean).map(Number), st = startStates.slice(0), t;
        for (t = 0; t < path.length; t++) {
          var op = self.library[path[t]];
          if (!op) return false;
          for (k = 0; k < st.length; k++) st[k] = op.fn(st[k]);
        }
        for (k = 0; k < st.length; k++) if (!valuesEqual(st[k], targets[k])) return false;
        return true;
      }
      var lev = Omega.levinEGraphSearch({
        start: "",
        ops: ops,
        goal: goal,
        budget: maxExpansions,
        egraph: egraph,
        pi: function (node) {
          if (!useNeural || !node.expr) return 1 / Math.max(1, self.library.length);
          var path = String(node.expr).split(",").filter(Boolean).map(Number);
          if (!path.length) return 1 / Math.max(1, self.library.length);
          var last = path[path.length - 1];
          var st = startStates.slice(0), t;
          for (t = 0; t < path.length - 1; t++) st = st.map(function (x) { return self.library[path[t]].fn(x); });
          var feat = featurizeStateGoal(st, last);
          var fwd = self.net.forward(feat);
          return Math.max(1e-6, fwd.probs[last] || (1 / self.library.length));
        }
      });
      if (lev.best) {
        var foundOps = String(lev.best.expr).split(",").filter(Boolean).map(Number);
        if (remember && useNeural) this.solvedMemory.push({ examples: examples, ops: foundOps.slice(0) });
        return { found: true, ops: foundOps, explored: lev.expanded, levin: true, rootShift: lev.rootShift };
      }
      return { found: false, ops: [], explored: lev.expanded, levin: true };
    }

    var pq = new MinHeap();
    var visited = Object.create(null);
    var semEg = (opts.egraph !== false && Omega && Omega.SemanticEGraph) ? new Omega.SemanticEGraph() : null;
    visited[hashStates(startStates)] = 1;
    if (semEg) semEg.add(hashStates(startStates), { d: 0, purity: "pure" });
    pq.push({ states: startStates, ops: [], g: 0, f: 0 });

    var explored = 0, libLen = this.library.length;
    var avgProbs = new Float64Array(libLen);

    while (pq.items.length > 0 && explored < maxExpansions) {
      var node = pq.pop();
      explored++;

      var allMatch = true;
      for (i = 0; i < examples.length; i++) if (!valuesEqual(node.states[i], targets[i])) { allMatch = false; break; }
      if (allMatch) {
        if (remember && useNeural) this.solvedMemory.push({ examples: examples, ops: node.ops.slice(0) });
        return { found: true, ops: node.ops, explored: explored };
      }
      if (node.ops.length >= maxDepth) continue;

      var currType = getType(node.states[0]);
      for (k = 0; k < libLen; k++) avgProbs[k] = 0;
      if (useNeural) {
        for (i = 0; i < examples.length; i++) {
          var pred = this.net.predict(featurizeStateGoal(node.states[i], targets[i]));
          for (k = 0; k < libLen; k++) avgProbs[k] += pred.probs[k] / examples.length;
        }
      } else {
        for (k = 0; k < libLen; k++) avgProbs[k] = 1 / libLen;
      }

      for (var opIdx = 0; opIdx < libLen; opIdx++) {
        var op = this.library[opIdx];
        if (op.inType !== currType) continue;

        var nextStates = new Array(examples.length), clean = true;
        for (i = 0; i < examples.length; i++) {
          nextStates[i] = op.fn(node.states[i]);
          if (!isCleanValue(nextStates[i])) { clean = false; break; }
        }
        if (!clean) continue;

        var hKey = hashStates(nextStates);
        if (visited[hKey]) continue;
        visited[hKey] = 1;

        var stepCost = -Math.log(Math.max(avgProbs[opIdx], 1e-6));
        var gNext = node.g + stepCost, hNext = 0;
        if (useNeural) {
          for (i = 0; i < examples.length; i++) {
            hNext += this.net.predict(featurizeStateGoal(nextStates[i], targets[i])).estSteps / examples.length;
          }
        }
        pq.push({ states: nextStates, ops: node.ops.concat([opIdx]), g: gNext, f: gNext + valueWeight * hNext });
      }
    }
    return { found: false, explored: explored };
  };

  /* Synthesize flat pipeline OR conditional `if / else` JS program */
  EvelynSynthCoder.prototype.synthesizeProgram = function (examples, opts) {
    opts = opts || {};
    var flat = this.synthesizePipeline(examples, {
      useNeural: opts.useNeural !== false,
      maxDepth: opts.maxDepth || 6,
      maxExpansions: opts.maxExpansions || 8000,
      remember: opts.remember !== false
    });
    if (flat.found) {
      return { found: true, kind: "pipeline", ops: flat.ops, explored: flat.explored, code: this.compileToJS({ kind: "pipeline", ops: flat.ops }) };
    }

    var totalExplored = flat.explored, i;
    for (i = 0; i < this.predicates.length; i++) {
      var pred = this.predicates[i], trueG = [], falseG = [], j;
      for (j = 0; j < examples.length; j++) {
        if (pred.fn(examples[j].input)) trueG.push(examples[j]); else falseG.push(examples[j]);
      }
      if (!trueG.length || !falseG.length) continue;

      var rT = this.synthesizePipeline(trueG, { useNeural: opts.useNeural !== false, maxDepth: 4, maxExpansions: 5000, remember: false });
      totalExplored += rT.explored;
      if (!rT.found) continue;

      var rF = this.synthesizePipeline(falseG, { useNeural: opts.useNeural !== false, maxDepth: 4, maxExpansions: 5000, remember: false });
      totalExplored += rF.explored;
      if (!rF.found) continue;

      var ast = { kind: "branch", pred: pred, thenOps: rT.ops, elseOps: rF.ops };
      return { found: true, kind: "branch", pred: pred, thenOps: rT.ops, elseOps: rF.ops, explored: totalExplored, code: this.compileToJS(ast) };
    }
    return { found: false, explored: totalExplored };
  };

  EvelynSynthCoder.prototype.compileToJS = function (ast) {
    var self = this, usedOrder = [], usedMap = Object.create(null);
    function collect(ops) {
      for (var i = 0; i < ops.length; i++) {
        var op = self.library[ops[i]];
        if (op.isMacro && !usedMap[op.id]) {
          collect(op.components);
          usedMap[op.id] = true;
          usedOrder.push(op.id);
        }
      }
    }
    if (ast.kind === "pipeline") collect(ast.ops);
    else { collect(ast.thenOps); collect(ast.elseOps); }

    var lines = [], i;
    for (i = 0; i < usedOrder.length; i++) {
      var m = this.library[usedOrder[i]], expr = "x";
      for (var c = 0; c < m.components.length; c++) expr = this.library[m.components[c]].toJS(expr);
      lines.push("function " + m.name + "(x) {\n  return " + expr + ";\n}\n");
    }

    lines.push("function synthesizedProgram(input) {");
    if (ast.kind === "pipeline") {
      lines.push("  var data = input;");
      for (i = 0; i < ast.ops.length; i++) lines.push("  data = " + this.library[ast.ops[i]].toJS("data") + ";");
      lines.push("  return data;");
    } else {
      lines.push("  if (" + ast.pred.toJS("input") + ") {");
      lines.push("    var data = input;");
      for (i = 0; i < ast.thenOps.length; i++) lines.push("    data = " + this.library[ast.thenOps[i]].toJS("data") + ";");
      lines.push("    return data;");
      lines.push("  } else {");
      lines.push("    var data = input;");
      for (i = 0; i < ast.elseOps.length; i++) lines.push("    data = " + this.library[ast.elseOps[i]].toJS("data") + ";");
      lines.push("    return data;");
      lines.push("  }");
    }
    lines.push("}");
    var code = lines.join("\n");
    if (MMU && MMU.optimizeWithEGraph) code = MMU.optimizeWithEGraph(code, 2).code;
    return code;
  };

  EvelynSynthCoder.prototype.verifyGeneratedJS = function (code, tests) {
    var keys = Object.keys(this.runtime), vals = [], i;
    for (i = 0; i < keys.length; i++) vals.push(this.runtime[keys[i]]);
    var factory = Function.apply(null, keys.concat([code + "\nreturn synthesizedProgram;"]));
    var fn = factory.apply(null, vals);
    for (i = 0; i < tests.length; i++) {
      var got = fn(tests[i].input);
      if (!valuesEqual(got, tests[i].output)) {
        throw new Error("Holdout FAILED on " + JSON.stringify(tests[i].input) + ": expected " + JSON.stringify(tests[i].output) + ", got " + JSON.stringify(got));
      }
    }
    return true;
  };

  /* Persist trained weights + invented macros to IndexedDB or JSON file */
  EvelynSynthCoder.prototype.toJSON = function () {
    var macros = [], i;
    for (i = 0; i < this.library.length; i++) {
      if (this.library[i].isMacro) macros.push({ id: this.library[i].id, name: this.library[i].name, components: this.library[i].components });
    }
    return {
      version: 2,
      macros: macros,
      net: {
        fc1: this.net.fc1.toJSON(),
        fc2: this.net.fc2.toJSON(),
        policyHead: this.net.policyHead.toJSON(),
        valueHead: this.net.valueHead.toJSON()
      }
    };
  };

  EvelynSynthCoder.fromJSON = function (o, opts) {
    var sc = new EvelynSynthCoder(opts);
    var i, m;
    for (i = 0; i < (o.macros || []).length; i++) {
      m = o.macros[i];
      var opA = sc.library[m.components[0]], opB = sc.library[m.components[1]];
      (function (name, a, b, id, comps) {
        sc.library.push({
          id: id, name: name, inType: a.inType, outType: b.outType, isMacro: true, components: comps,
          fn: function (x) { return b.fn(a.fn(x)); },
          toJS: function (v) { return name + "(" + v + ")"; }
        });
      })(m.name, opA, opB, m.id, m.components);
    }
    sc.net.fc1 = AdamLinearLayer.fromJSON(o.net.fc1);
    sc.net.fc2 = AdamLinearLayer.fromJSON(o.net.fc2);
    sc.net.policyHead = AdamLinearLayer.fromJSON(o.net.policyHead);
    sc.net.valueHead = AdamLinearLayer.fromJSON(o.net.valueHead);
    return sc;
  };

  var API = {
    DEFAULT_RUNTIME: DEFAULT_RUNTIME,
    DEFAULT_PRIMITIVES: DEFAULT_PRIMITIVES,
    STRING_PRIMITIVES: STRING_PRIMITIVES,
    CANVAS_PRIMITIVES: CANVAS_PRIMITIVES,
    DEFAULT_PREDICATES: DEFAULT_PREDICATES,
    FEATURE_DIM: FEATURE_DIM,
    featurizeStateGoal: featurizeStateGoal,
    hashStates: hashStates,
    valuesEqual: valuesEqual,
    DualHeadPolicyValueNet: DualHeadPolicyValueNet,
    EvelynSynthCoder: EvelynSynthCoder
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSynthCoder = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
