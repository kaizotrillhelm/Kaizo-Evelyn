/* evelyn_train.js - Evelyn trains her own Echoes: a self-contained trainer for TNY2 and ROY3 models, in plain JavaScript.
   No Python, no PyTorch, no packages, no build step. It runs on any CPU, in Node or in a browser page (train() blocks; trainAsync()
   yields between epochs so a page stays responsive), and it writes the same binary files that Tiny2Model (evelyn_core.js) and
   Roy3Model (evelyn_roy3.js) read. tools/train_roy3.py is the optional PyTorch route to the same ROY3 format for large data.

   What it trains: the transformer of the file formats, with exact back-propagation through the RMS norms, the multi-head causal
   attention (rotary positions for ROY3, a learned position table for TNY2), the ReLU feed-forward layers, the token table that is also
   the output layer, and, for ROY3, the assistant heads (a sigmoid output with a binary cross-entropy loss on targets from 0 to 1).
   Optimiser: AdamW with a cosine learning-rate schedule and a global gradient-norm clip. The weights are kept in float32 while
   training and quantised to int8 per row when exported, as the readers expect (a trained model is a little less exact after export).

   A training row is { prompt, target, heads }: the model reads prompt, then the end token, and learns to write target and the end token;
   heads (optional, one number from 0 to 1 per assistant output, or null to skip one) are learned at the end token of the prompt.

   Node:    node evelyn_train.js pairs.jsonl out.bin [--format roy3|tny2] [--D 32 --L 2 --H 4 --HID 64 --epochs 25 --lr 0.012 --train-loops 1]
            node evelyn_train.js --builtin-demo out.roy3 [--train-loops 2 | --loop-test --loop-max 4]
   Browser: new EvelynTrain.EvelynTrainer({ format: "roy3", D: 24, L: 2, H: 4, HID: 48, NHEADS: 5, trainLoops: 1 }).trainAsync(rows, opts, cb)
            EvelynTrain.LoopTesterAsync(rows, { maxLoops: 4, ... }, cb)

   Written from a design in an AI Studio chat (see CREDITS.md); the back-propagation is checked against numerical gradients in
   js/test/evelyn_phase2_tests.js. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var fs = isNode ? require("fs") : null;
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var SW = null;
  try { SW = isNode ? require("./evelyn_subword.js") : root.EvelynSubword; } catch (eSw) { SW = null; }

  /* a seeded random source: the same seed trains the same model */
  function XorShift(seed) {
    this.s = (seed === undefined ? 1337 : seed) >>> 0;
    if (this.s === 0) this.s = 1337;
  }
  XorShift.prototype.next = function () {
    var x = this.s;
    x ^= (x << 13) >>> 0; x >>>= 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  };
  XorShift.prototype.gauss = function (std) {
    var u = Math.max(1e-7, this.next()), v = this.next();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(6.283185307179586 * v) * std;
  };

  function makeParam(n, rng, initStd, fillVal) {
    var w = new Float32Array(n), i;
    if (fillVal !== undefined) { for (i = 0; i < n; i++) w[i] = fillVal; }
    else { for (i = 0; i < n; i++) w[i] = rng.gauss(initStd); }
    return { w: w, g: new Float32Array(n), m: new Float32Array(n), v: new Float32Array(n), n: n };
  }

  /* opts: format "roy3" (default) or "tny2"; VOCAB (roy3, default 256), CTX (roy3, default 256), D, L, H, HID, useRoPE (roy3, default true),
     NHEADS (roy3 assistant outputs), trainLoops (roy3, default 1: same L layers that many times with shared weights), seed,
     tokenizer (CodeSubwordTokenizer or null), tokenizerJSON (path string or { extra: [...] } from CodeSubwordTokenizer.toJSON()),
     maxTargetTokens (default 36). When a tokenizer is set and VOCAB is not given, VOCAB becomes tokenizer.vocab.length. */
  function EvelynTrainer(opts) {
    opts = opts || {};
    this.format = String(opts.format || "roy3").toLowerCase();
    this.maxTargetTokens = opts.maxTargetTokens !== undefined ? (opts.maxTargetTokens | 0) : 36;
    if (this.maxTargetTokens < 1) this.maxTargetTokens = 36;
    this.tokenizer = opts.tokenizer || null;
    if (!this.tokenizer && opts.tokenizerJSON && SW && SW.CodeSubwordTokenizer) {
      var tj = opts.tokenizerJSON;
      if (typeof tj === "string") {
        if (!isNode || !fs) throw new Error("EvelynTrainer tokenizerJSON path needs Node fs");
        tj = JSON.parse(fs.readFileSync(tj, "utf8"));
      }
      this.tokenizer = SW.CodeSubwordTokenizer.fromJSON(tj);
    }
    if (this.format === "tny2") {
      this.VOCAB = 97;
    } else if (opts.VOCAB !== undefined && opts.VOCAB !== null) {
      this.VOCAB = opts.VOCAB;
    } else if (this.tokenizer && this.tokenizer.vocab) {
      this.VOCAB = this.tokenizer.vocab.length;
    } else {
      this.VOCAB = 256;
    }
    if (this.tokenizer && this.tokenizer.vocab && this.tokenizer.vocab.length !== this.VOCAB &&
        typeof console !== "undefined" && console.warn) {
      console.warn("EvelynTrainer tokenizer vocab length (" + this.tokenizer.vocab.length +
        ") != VOCAB (" + this.VOCAB + ")");
    }
    this.CTX = this.format === "tny2" ? 128 : (opts.CTX || 256);
    this.D = opts.D || 32;
    this.L = opts.L || 2;
    this.H = opts.H || 4;
    if (this.D % this.H !== 0) throw new Error("D must divide by H");
    this.HD = (this.D / this.H) | 0;
    this.HID = opts.HID || (this.D * 2);
    this.useRoPE = this.format === "roy3" ? (opts.useRoPE !== false) : false;
    if (this.useRoPE && (this.HD % 2 !== 0)) throw new Error("rotary positions need an even D / H");
    this.NHEADS = this.format === "roy3" ? (opts.NHEADS || 0) : 0;
    var loops = this.format === "roy3" ? (opts.trainLoops || 1) : 1;
    if (loops < 1) loops = 1;
    if (loops > 16) loops = 16;
    this.trainLoops = loops | 0;
    this.loopx = null;
    if (this.format === "roy3" && this.trainLoops > 1 && (opts.loopx || opts.banachAlign || opts.deeploop || opts.smelt)) {
      var lxSpec = opts.loopx || {};
      var lxFrom = lxSpec.from !== undefined ? (lxSpec.from | 0) : (opts.smelt ? (opts.smelt.from | 0) : 0);
      var lxTo = lxSpec.to !== undefined ? (lxSpec.to | 0) : (opts.smelt ? (opts.smelt.to | 0) : 0);
      var lxMode = lxSpec.scaleMode !== undefined ? (lxSpec.scaleMode | 0) : (opts.banachAlign ? 2 : (opts.deeploop ? 1 : 0));
      var lxGamma = lxSpec.gamma !== undefined ? Number(lxSpec.gamma) : (opts.banachGamma !== undefined ? Number(opts.banachGamma) : 0.75);
      var lxScales = new Float32Array(this.trainLoops), pp;
      for (pp = 0; pp < this.trainLoops; pp++) {
        lxScales[pp] = lxMode === 2 ? Math.pow(lxGamma, pp) : (lxMode === 1 ? 1.0 / Math.sqrt(pp + 1) : 1.0);
      }
      this.loopx = { from: lxFrom, to: lxTo, scaleMode: lxMode, gamma: lxGamma, scales: lxScales };
    }
    this.banachGamma = opts.banachGamma !== undefined ? Number(opts.banachGamma) : (this.loopx && this.loopx.gamma !== undefined ? this.loopx.gamma : 0.75);
    this.banachWeight = opts.banachWeight !== undefined ? Number(opts.banachWeight) : (opts.banachAlign ? 0.05 : 0.0);
    this.lastBanachLoss = 0;
    this.attDiv = Math.sqrt(this.HD);
    this.rng = new XorShift(opts.seed || 42);
    this.stepCount = 0;

    var D = this.D, HID = this.HID, L = this.L, l;
    var sD = 1.0 / Math.sqrt(D), sH = 1.0 / Math.sqrt(HID);
    this.params = [];
    var self = this;
    function P(n, std, val) { var p = makeParam(n, self.rng, std, val); self.params.push(p); return p; }

    this.emb = P(this.VOCAB * D, 0.25);
    this.pos = this.useRoPE ? null : P(this.CTX * D, 0.08);
    this.layers = [];
    for (l = 0; l < L; l++) {
      this.layers.push({
        g1: P(D, 0, 1.0),
        wq: P(D * D, sD * 0.7), wk: P(D * D, sD * 0.7), wv: P(D * D, sD * 0.7), wo: P(D * D, sD * 0.5),
        g2: P(D, 0, 1.0),
        f1: P(HID * D, sD * 0.8), f2: P(D * HID, sH * 0.5)
      });
    }
    this.gf = P(D, 0, 1.0);
    this.headW = this.NHEADS > 0 ? P(this.NHEADS * D, sD * 0.5) : null;
    this.headB = this.NHEADS > 0 ? P(this.NHEADS, 0, 0.0) : null;

    if (this.useRoPE) {
      var half = this.HD >> 1, pos, i;
      this.ropeCos = new Float32Array(this.CTX * half);
      this.ropeSin = new Float32Array(this.CTX * half);
      for (pos = 0; pos < this.CTX; pos++) {
        for (i = 0; i < half; i++) {
          var th = pos * Math.pow(10000.0, (-2.0 * i) / this.HD);
          this.ropeCos[pos * half + i] = Math.cos(th);
          this.ropeSin[pos * half + i] = Math.sin(th);
        }
      }
    }

    /* Surgical TinyForge-style updates: freeze early layers and/or attach rank-r LoRA. */
    this.trainableLayers = opts.trainableLayers || null; /* "last2" | "all" | number | null */
    this.lora = null;
    this._loraFolded = false;
    this._applyTrainableMask(this.trainableLayers);
    if (opts.lora) this.enableLora(opts.lora);
  }

  /* Mark params.frozen from trainableLayers.
     "last2" = only final 2 transformer layers (+ gf/heads).
     "loop_control" = rse_looper surgical mode: freezes emb/pos/wq/wk/wv/f1/f2; trains only g1, g2, gf, wo, and heads. */
  EvelynTrainer.prototype._applyTrainableMask = function (spec) {
    var i, l, ly, start;
    for (i = 0; i < this.params.length; i++) this.params[i].frozen = false;
    if (!spec || spec === "all") return;
    if (spec === "loop_control") {
      this.emb.frozen = true;
      if (this.pos) this.pos.frozen = true;
      for (l = 0; l < this.L; l++) {
        ly = this.layers[l];
        ly.g1.frozen = false;
        ly.wq.frozen = true; ly.wk.frozen = true; ly.wv.frozen = true;
        ly.wo.frozen = false;
        ly.g2.frozen = false;
        ly.f1.frozen = true; ly.f2.frozen = true;
      }
      this.gf.frozen = false;
      if (this.headW) this.headW.frozen = false;
      if (this.headB) this.headB.frozen = false;
      return;
    }
    var nLast = 2;
    if (spec === "last2") nLast = 2;
    else if (spec === "last1") nLast = 1;
    else if (typeof spec === "number") nLast = Math.max(1, spec | 0);
    else return;
    start = Math.max(0, this.L - nLast);
    this.emb.frozen = true;
    if (this.pos) this.pos.frozen = true;
    for (l = 0; l < this.L; l++) {
      ly = this.layers[l];
      var freeze = l < start;
      ly.g1.frozen = freeze; ly.wq.frozen = freeze; ly.wk.frozen = freeze;
      ly.wv.frozen = freeze; ly.wo.frozen = freeze; ly.g2.frozen = freeze;
      ly.f1.frozen = freeze; ly.f2.frozen = freeze;
    }
    /* final norm + heads stay trainable when surgically updating last layers */
    this.gf.frozen = false;
    if (this.headW) this.headW.frozen = false;
    if (this.headB) this.headB.frozen = false;
  };

  /* Surgical rse_looper setup: freezes base experts/projections, keeps g1/g2/gf unfrozen,
     and attaches low-rank LoRA solely to attention output projection wo across looped layers. */
  EvelynTrainer.prototype.enableLoopControlRsi = function (opts) {
    opts = opts || {};
    var l;
    this._origControlGains = { g1: [], g2: [], gf: new Float32Array(this.gf.w) };
    for (l = 0; l < this.L; l++) {
      this._origControlGains.g1.push(new Float32Array(this.layers[l].g1.w));
      this._origControlGains.g2.push(new Float32Array(this.layers[l].g2.w));
    }
    if (opts.baseCrc !== undefined) this._baseCrc = opts.baseCrc >>> 0;
    this._applyTrainableMask("loop_control");
    if (opts.lora !== false) {
      var rank = opts.rank != null ? (opts.rank | 0) : 4;
      var alpha = opts.alpha != null ? Number(opts.alpha) : (rank * 2);
      var targets = opts.targets || ["wo"];
      var adapters = [], t, name, W, rows, cols, A, B, std;
      var fromL = opts.fromLayer != null ? (opts.fromLayer | 0) : 0;
      var toL = opts.toLayer != null ? (opts.toLayer | 0) : this.L;
      for (l = 0; l < this.L; l++) this.layers[l].wo.frozen = true;
      for (l = Math.max(0, fromL); l < Math.min(this.L, toL); l++) {
        for (t = 0; t < targets.length; t++) {
          name = targets[t];
          W = this.layers[l][name];
          if (!W) continue;
          rows = name === "f1" ? this.HID : this.D;
          cols = name === "f2" ? this.HID : this.D;
          std = 1.0 / Math.sqrt(cols);
          A = makeParam(rank * cols, this.rng, std);
          B = makeParam(rows * rank, this.rng, 0, 0.0);
          A.frozen = false; B.frozen = false;
          A._loraShape = { rows: rank, cols: cols };
          B._loraShape = { rows: rows, cols: rank };
          W.frozen = true;
          this.params.push(A); this.params.push(B);
          adapters.push({ layer: l, name: name, W: W, A: A, B: B, rows: rows, cols: cols, rank: rank });
        }
      }
      this.lora = { rank: rank, alpha: alpha, scale: alpha / rank, adapters: adapters, layers: "loop_control" };
    }
    if (opts.banachWeight !== undefined) this.banachWeight = Number(opts.banachWeight);
    if (opts.banachGamma !== undefined) this.banachGamma = Number(opts.banachGamma);
    return this;
  };

  /* opts: { rank: 4, alpha: 8, layers: "last2", targets: ["wq","wk","wv","wo","f1","f2"] } */
  EvelynTrainer.prototype.enableLora = function (opts) {
    opts = opts || {};
    var rank = opts.rank != null ? (opts.rank | 0) : 4;
    if (rank < 1) rank = 4;
    var alpha = opts.alpha != null ? Number(opts.alpha) : 8;
    var layerSpec = opts.layers || this.trainableLayers || "last2";
    var targets = opts.targets || ["wq", "wk", "wv", "wo", "f1", "f2"];
    var nLast = layerSpec === "last1" ? 1 : (layerSpec === "all" ? this.L : 2);
    if (typeof layerSpec === "number") nLast = Math.max(1, layerSpec | 0);
    var start = layerSpec === "all" ? 0 : Math.max(0, this.L - nLast);
    var adapters = [], l, t, name, W, rows, cols, A, B, std;
    this._applyTrainableMask(layerSpec === "all" ? null : layerSpec);
    for (l = start; l < this.L; l++) {
      for (t = 0; t < targets.length; t++) {
        name = targets[t];
        W = this.layers[l][name];
        if (!W) continue;
        if (name === "f1") { rows = this.HID; cols = this.D; }
        else if (name === "f2") { rows = this.D; cols = this.HID; }
        else { rows = this.D; cols = this.D; }
        std = 1.0 / Math.sqrt(cols);
        A = makeParam(rank * cols, this.rng, std); /* rank x cols */
        B = makeParam(rows * rank, this.rng, 0, 0.0); /* rows x rank, zero init */
        A.frozen = false; B.frozen = false;
        A._loraShape = { rows: rank, cols: cols };
        B._loraShape = { rows: rows, cols: rank };
        W.frozen = true; /* base weight frozen; LoRA carries the update */
        this.params.push(A); this.params.push(B);
        adapters.push({ layer: l, name: name, W: W, A: A, B: B, rows: rows, cols: cols, rank: rank });
      }
    }
    this.lora = { rank: rank, alpha: alpha, scale: alpha / rank, adapters: adapters, layers: layerSpec };
    return this.lora;
  };

  /* Optional EMA of every weight. decay 0.999 matches a slow teacher copy. Export still uses the live weights unless swapToEma. */
  EvelynTrainer.prototype.enableEma = function (decay) {
    var i, d = decay == null ? 0.999 : Number(decay);
    this.emaDecay = d;
    this.ema = [];
    for (i = 0; i < this.params.length; i++) this.ema.push(new Float32Array(this.params[i].w));
    return this;
  };

  EvelynTrainer.prototype._updateEma = function () {
    if (!this.ema) return;
    var d = this.emaDecay, i, j, p, e;
    for (i = 0; i < this.params.length; i++) {
      p = this.params[i]; e = this.ema[i];
      if (!e || e.length !== p.n) continue;
      for (j = 0; j < p.n; j++) e[j] = d * e[j] + (1 - d) * p.w[j];
    }
  };

  /* 5-step Newton-Schulz orthogonalisation, the same coefficients as tools/train_roy3.py. G is row-major rows x cols. */
  function muonNS5(G, rows, cols) {
    var tr = rows > cols, r = tr ? cols : rows, c = tr ? rows : cols, X = new Float32Array(r * c);
    var i, j, k, s, steps, a = 3.4445, b = -4.7750, cc = 2.0315, nrm = 0, A, Bm, Y;
    if (!tr) {
      for (i = 0; i < G.length; i++) X[i] = G[i];
    } else {
      for (i = 0; i < rows; i++) for (j = 0; j < cols; j++) X[j * rows + i] = G[i * cols + j];
    }
    for (i = 0; i < X.length; i++) nrm += X[i] * X[i];
    nrm = Math.sqrt(nrm) + 1e-7;
    for (i = 0; i < X.length; i++) X[i] /= nrm;
    for (steps = 0; steps < 5; steps++) {
      A = new Float32Array(r * r);
      for (i = 0; i < r; i++) for (j = 0; j < r; j++) {
        s = 0; for (k = 0; k < c; k++) s += X[i * c + k] * X[j * c + k];
        A[i * r + j] = s;
      }
      Bm = new Float32Array(r * r);
      var AA = new Float32Array(r * r);
      for (i = 0; i < r; i++) for (j = 0; j < r; j++) {
        s = 0; for (k = 0; k < r; k++) s += A[i * r + k] * A[k * r + j];
        AA[i * r + j] = s;
      }
      for (i = 0; i < r * r; i++) Bm[i] = b * A[i] + cc * AA[i];
      Y = new Float32Array(r * c);
      for (i = 0; i < r; i++) for (j = 0; j < c; j++) {
        s = 0; for (k = 0; k < r; k++) s += Bm[i * r + k] * X[k * c + j];
        Y[i * c + j] = a * X[i * c + j] + s;
      }
      X = Y;
    }
    if (!tr) return X;
    var out = new Float32Array(rows * cols);
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++) out[i * cols + j] = X[j * rows + i];
    return out;
  }

  /* W_eff = W + scale * B @ A  (row-major). Saves W into _master then folds. */
  EvelynTrainer.prototype.foldLora = function () {
    if (!this.lora || this._loraFolded) return;
    var ad, a, r, c, k, rows, cols, rank, sc, sum;
    for (a = 0; a < this.lora.adapters.length; a++) {
      ad = this.lora.adapters[a];
      rows = ad.rows; cols = ad.cols; rank = ad.rank; sc = this.lora.scale;
      if (!ad.W._master) ad.W._master = new Float32Array(ad.W.n);
      ad.W._master.set(ad.W.w);
      for (r = 0; r < rows; r++) {
        for (c = 0; c < cols; c++) {
          sum = 0;
          for (k = 0; k < rank; k++) sum += ad.B.w[r * rank + k] * ad.A.w[k * cols + c];
          ad.W.w[r * cols + c] = ad.W._master[r * cols + c] + sc * sum;
        }
      }
    }
    this._loraFolded = true;
  };

  /* Restore base W from _master after a folded forward/backward. */
  EvelynTrainer.prototype.unfoldLora = function () {
    if (!this.lora || !this._loraFolded) return;
    var a, ad;
    for (a = 0; a < this.lora.adapters.length; a++) {
      ad = this.lora.adapters[a];
      if (ad.W._master) ad.W.w.set(ad.W._master);
    }
    this._loraFolded = false;
  };

  /* Project W.g into A.g / B.g after a folded forwardBackwardOne, then clear W.g. */
  EvelynTrainer.prototype.projectLoraGrads = function () {
    if (!this.lora) return;
    var a, ad, r, c, k, rows, cols, rank, sc, gW;
    for (a = 0; a < this.lora.adapters.length; a++) {
      ad = this.lora.adapters[a];
      rows = ad.rows; cols = ad.cols; rank = ad.rank; sc = this.lora.scale;
      gW = ad.W.g;
      /* dB[r,k] += sc * sum_c gW[r,c] * A[k,c] */
      for (r = 0; r < rows; r++) {
        for (k = 0; k < rank; k++) {
          var sb = 0;
          for (c = 0; c < cols; c++) sb += gW[r * cols + c] * ad.A.w[k * cols + c];
          ad.B.g[r * rank + k] += sc * sb;
        }
      }
      /* dA[k,c] += sc * sum_r B[r,k] * gW[r,c] */
      for (k = 0; k < rank; k++) {
        for (c = 0; c < cols; c++) {
          var sa = 0;
          for (r = 0; r < rows; r++) sa += ad.B.w[r * rank + k] * gW[r * cols + c];
          ad.A.g[k * cols + c] += sc * sa;
        }
      }
      for (r = 0; r < gW.length; r++) gW[r] = 0;
    }
  };

  /* Permanently bake LoRA into base weights and drop adapters (export-ready). */
  EvelynTrainer.prototype.bakeLoraIntoWeights = function () {
    if (!this.lora) return;
    this.foldLora();
    var a, ad, i, keep = [];
    for (a = 0; a < this.lora.adapters.length; a++) {
      ad = this.lora.adapters[a];
      ad.W._master = null;
      ad.W.frozen = false;
    }
    for (i = 0; i < this.params.length; i++) {
      var p = this.params[i], isLora = false;
      for (a = 0; a < this.lora.adapters.length; a++) {
        if (p === this.lora.adapters[a].A || p === this.lora.adapters[a].B) { isLora = true; break; }
      }
      if (!isLora) keep.push(p);
    }
    this.params = keep;
    this.lora = null;
    this._loraFolded = false;
  };

  EvelynTrainer.prototype.snapshotWeights = function () {
    var snaps = [], i;
    for (i = 0; i < this.params.length; i++) snaps.push(new Float32Array(this.params[i].w));
    return snaps;
  };

  EvelynTrainer.prototype.restoreWeights = function (snaps) {
    if (!snaps) return;
    var i;
    for (i = 0; i < this.params.length && i < snaps.length; i++) this.params[i].w.set(snaps[i]);
  };

  EvelynTrainer.prototype.zeroGrad = function () {
    for (var i = 0; i < this.params.length; i++) {
      var g = this.params[i].g;
      for (var j = 0; j < g.length; j++) g[j] = 0;
    }
  };

  /* Forward and backward for one sample { seq: [tokens], targetStart, heads }. The gradients are added to every param.g, scaled by lossScale.
     Returns { lmLoss (mean over the target tokens), headLoss (sum over the heads), count }. */
  EvelynTrainer.prototype.forwardBackwardOne = function (sample, lossScale) {
    var seq = sample.seq, T = seq.length - 1;
    if (T < 1) return { lmLoss: 0, headLoss: 0, count: 0 };
    var D = this.D, L = this.L, H = this.H, HD = this.HD, HID = this.HID, V = this.VOCAB;
    var t, l, i, j, r, c, h, ho;

    /* forward */
    var x = new Float32Array(T * D);
    for (t = 0; t < T; t++) {
      var eb = seq[t] * D, pb = t * D, xb = t * D;
      for (i = 0; i < D; i++) x[xb + i] = this.emb.w[eb + i] + (this.pos ? this.pos.w[pb + i] : 0.0);
    }

    var nLoops = this.trainLoops || 1, pass;
    var lx = this.loopx, smelt = !!(lx && lx.to > 0), vsc;
    var useBanach = (this.banachWeight > 0 && nLoops >= 2);
    var passStates = useBanach ? new Array(nLoops + 1) : null;
    if (useBanach) passStates[0] = new Float32Array(x);
    var cache = new Array(nLoops);
    for (pass = 0; pass < nLoops; pass++) {
      vsc = lx ? lx.scales[pass] : 1.0;
      cache[pass] = new Array(L);
      for (l = 0; l < L; l++) {
        if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) {
          cache[pass][l] = null;
          continue;
        }
        var ly = this.layers[l];
        var xIn = new Float32Array(x);
        var inv1 = new Float32Array(T), u1 = new Float32Array(T * D), h1 = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var s = 0, base = t * D;
          for (i = 0; i < D; i++) s += xIn[base + i] * xIn[base + i];
          var iv = 1.0 / Math.sqrt(s / D + 1e-5); inv1[t] = iv;
          for (i = 0; i < D; i++) { var u = xIn[base + i] * iv; u1[base + i] = u; h1[base + i] = u * ly.g1.w[i]; }
        }
        var Q = new Float32Array(T * D), K = new Float32Array(T * D), Vv = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var tb = t * D;
          for (r = 0; r < D; r++) {
            var sq = 0, sk = 0, sv = 0, rb = r * D;
            for (c = 0; c < D; c++) { var hc = h1[tb + c]; sq += ly.wq.w[rb + c] * hc; sk += ly.wk.w[rb + c] * hc; sv += ly.wv.w[rb + c] * hc; }
            Q[tb + r] = sq; K[tb + r] = sk; Vv[tb + r] = sv;
          }
          if (this.useRoPE) {
            var half = HD >> 1, rbase = t * half;
            for (h = 0; h < H; h++) {
              ho = tb + h * HD;
              for (i = 0; i < half; i++) {
                var rc = this.ropeCos[rbase + i], rs = this.ropeSin[rbase + i];
                var qa = Q[ho + 2 * i], qb = Q[ho + 2 * i + 1];
                Q[ho + 2 * i] = qa * rc - qb * rs; Q[ho + 2 * i + 1] = qa * rs + qb * rc;
                var ka = K[ho + 2 * i], kb = K[ho + 2 * i + 1];
                K[ho + 2 * i] = ka * rc - kb * rs; K[ho + 2 * i + 1] = ka * rs + kb * rc;
              }
            }
          }
        }
        var att = new Float32Array(H * T * T), ao = new Float32Array(T * D);
        for (h = 0; h < H; h++) {
          for (t = 0; t < T; t++) {
            var big = -1e30, ab = (h * T + t) * T, qb0 = t * D + h * HD;
            for (j = 0; j <= t; j++) {
              var kb0 = j * D + h * HD, dot = 0;
              for (i = 0; i < HD; i++) dot += Q[qb0 + i] * K[kb0 + i];
              dot /= this.attDiv;
              att[ab + j] = dot;
              if (dot > big) big = dot;
            }
            var sum = 0;
            for (j = 0; j <= t; j++) { var ex = Math.exp(att[ab + j] - big); att[ab + j] = ex; sum += ex; }
            var invS = 1.0 / sum;
            for (j = 0; j <= t; j++) att[ab + j] *= invS;
            for (j = 0; j <= t; j++) {
              var wgt = att[ab + j], vb0 = j * D + h * HD;
              for (i = 0; i < HD; i++) ao[qb0 + i] += wgt * Vv[vb0 + i];
            }
          }
        }
        var xMid = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var tb2 = t * D;
          for (r = 0; r < D; r++) {
            var so = 0, rb2 = r * D;
            for (c = 0; c < D; c++) so += ly.wo.w[rb2 + c] * ao[tb2 + c];
            xMid[tb2 + r] = xIn[tb2 + r] + vsc * so;
          }
        }
        var inv2 = new Float32Array(T), u2 = new Float32Array(T * D), h2 = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var s2 = 0, b2 = t * D;
          for (i = 0; i < D; i++) s2 += xMid[b2 + i] * xMid[b2 + i];
          var iv2 = 1.0 / Math.sqrt(s2 / D + 1e-5); inv2[t] = iv2;
          for (i = 0; i < D; i++) { var uu = xMid[b2 + i] * iv2; u2[b2 + i] = uu; h2[b2 + i] = uu * ly.g2.w[i]; }
        }
        var mRelu = new Float32Array(T * HID);
        for (t = 0; t < T; t++) {
          var tb3 = t * D, mb = t * HID;
          for (r = 0; r < HID; r++) {
            var sm = 0, rbm = r * D;
            for (c = 0; c < D; c++) sm += ly.f1.w[rbm + c] * h2[tb3 + c];
            mRelu[mb + r] = sm > 0 ? sm : 0;
          }
          for (r = 0; r < D; r++) {
            var sf = 0, rbf = r * HID;
            for (c = 0; c < HID; c++) if (mRelu[mb + c] > 0) sf += ly.f2.w[rbf + c] * mRelu[mb + c];
            x[tb3 + r] = xMid[tb3 + r] + vsc * sf;
          }
        }
        cache[pass][l] = { xIn: xIn, inv1: inv1, u1: u1, h1: h1, Q: Q, K: K, Vv: Vv, att: att, ao: ao, inv2: inv2, u2: u2, h2: h2, mRelu: mRelu, vsc: vsc };
      }
      if (useBanach) passStates[pass + 1] = new Float32Array(x);
    }

    /* final norm, tied output layer, heads */
    var invF = new Float32Array(T), uF = new Float32Array(T * D), hF = new Float32Array(T * D);
    for (t = 0; t < T; t++) {
      var sf0 = 0, bf = t * D;
      for (i = 0; i < D; i++) sf0 += x[bf + i] * x[bf + i];
      var ivf = 1.0 / Math.sqrt(sf0 / D + 1e-5); invF[t] = ivf;
      for (i = 0; i < D; i++) { var uf = x[bf + i] * ivf; uF[bf + i] = uf; hF[bf + i] = uf * this.gf.w[i]; }
    }

    var dhF = new Float32Array(T * D), logits = new Float32Array(V), probs = new Float32Array(V);
    var lmLoss = 0, lmCnt = 0, start = Math.max(0, sample.targetStart - 1);
    for (t = start; t < T; t++) lmCnt++;
    var lmNorm = lmCnt > 0 ? (lossScale / lmCnt) : 0;

    for (t = start; t < T; t++) {
      var tgt = seq[t + 1], bf2 = t * D, maxL = -1e30;
      for (r = 0; r < V; r++) {
        var sl = 0, er = r * D;
        for (c = 0; c < D; c++) sl += this.emb.w[er + c] * hF[bf2 + c];
        logits[r] = sl;
        if (sl > maxL) maxL = sl;
      }
      var sumE = 0;
      for (r = 0; r < V; r++) { var ep = Math.exp(logits[r] - maxL); probs[r] = ep; sumE += ep; }
      for (r = 0; r < V; r++) probs[r] /= sumE;
      lmLoss += -Math.log(Math.max(1e-12, probs[tgt]));
      for (r = 0; r < V; r++) {
        var dz = (probs[r] - (r === tgt ? 1.0 : 0.0)) * lmNorm;
        var er2 = r * D;
        for (c = 0; c < D; c++) {
          this.emb.g[er2 + c] += dz * hF[bf2 + c];
          dhF[bf2 + c] += dz * this.emb.w[er2 + c];
        }
      }
    }

    /* the assistant heads are read at the end token of the prompt (position targetStart - 1), as Roy3Model reads them */
    var headLoss = 0;
    if (this.headW && sample.heads && sample.heads.length) {
      var ht = Math.max(0, Math.min(T - 1, sample.targetStart - 1)), hbase = ht * D;
      var activeH = 0;
      for (r = 0; r < this.NHEADS; r++) if (sample.heads[r] !== null && sample.heads[r] !== undefined) activeH++;
      var hNorm = activeH > 0 ? (lossScale / activeH) : 0;
      for (r = 0; r < this.NHEADS; r++) {
        var yVal = sample.heads[r];
        if (yVal === null || yVal === undefined) continue;
        var hz = this.headB.w[r], hwr = r * D;
        for (c = 0; c < D; c++) hz += this.headW.w[hwr + c] * hF[hbase + c];
        var sig = 1.0 / (1.0 + Math.exp(-Math.max(-30, Math.min(30, hz))));
        headLoss += -(yVal * Math.log(Math.max(1e-9, sig)) + (1 - yVal) * Math.log(Math.max(1e-9, 1 - sig)));
        var dh = (sig - yVal) * hNorm;
        this.headB.g[r] += dh;
        for (c = 0; c < D; c++) {
          this.headW.g[hwr + c] += dh * hF[hbase + c];
          dhF[hbase + c] += dh * this.headW.w[hwr + c];
        }
      }
    }

    /* Banach Fixed-Point Contraction Penalty: C^1 smooth hinge enforcing ||delta_p||_2^2 <= gamma^2 ||delta_{p-1}||_2^2 */
    var banachLoss = 0, dState = null;
    if (useBanach) {
      dState = new Array(nLoops + 1);
      for (pass = 0; pass <= nLoops; pass++) dState[pass] = new Float32Array(T * D);
      var gm2 = this.banachGamma * this.banachGamma;
      var bDenom = Math.max(1, (nLoops - 1) * T);
      var bScale = (this.banachWeight * lossScale) / bDenom;
      for (pass = 1; pass < nLoops; pass++) {
        var sPrev2 = passStates[pass - 1], sPrev1 = passStates[pass], sCur = passStates[pass + 1];
        for (t = 0; t < T; t++) {
          var bt0 = t * D, nCur = 0, nPrev = 0, d1, d0;
          for (i = 0; i < D; i++) {
            d1 = sCur[bt0 + i] - sPrev1[bt0 + i];
            d0 = sPrev1[bt0 + i] - sPrev2[bt0 + i];
            nCur += d1 * d1;
            nPrev += d0 * d0;
          }
          var uDen = nPrev + 1e-4;
          var rRatio = nCur / uDen;
          var uVal = rRatio - gm2;
          if (uVal > 0) {
            banachLoss += 0.5 * uVal * uVal;
            if (lossScale !== 0) {
              var kCur = bScale * (2.0 * uVal / uDen);
              var kPrev = -bScale * (2.0 * uVal * rRatio / uDen);
              for (i = 0; i < D; i++) {
                d1 = sCur[bt0 + i] - sPrev1[bt0 + i];
                d0 = sPrev1[bt0 + i] - sPrev2[bt0 + i];
                dState[pass + 1][bt0 + i] += kCur * d1;
                dState[pass][bt0 + i] += -kCur * d1 + kPrev * d0;
                dState[pass - 1][bt0 + i] += -kPrev * d0;
              }
            }
          }
        }
      }
      banachLoss = (banachLoss * this.banachWeight) / bDenom;
      this.lastBanachLoss = banachLoss;
    } else {
      this.lastBanachLoss = 0;
    }

    /* backward through the final norm */
    var dx = new Float32Array(T * D);
    for (t = 0; t < T; t++) {
      var b3 = t * D, cDot = 0;
      for (i = 0; i < D; i++) {
        this.gf.g[i] += dhF[b3 + i] * uF[b3 + i];
        cDot += dhF[b3 + i] * this.gf.w[i] * uF[b3 + i];
      }
      cDot /= D;
      for (i = 0; i < D; i++) dx[b3 + i] = invF[t] * (dhF[b3 + i] * this.gf.w[i] - uF[b3 + i] * cDot);
    }
    if (dState) {
      for (i = 0; i < T * D; i++) dx[i] += dState[nLoops][i];
    }

    /* backward through the looped layers, last pass first, then last layer first; grads accumulate into the shared weights */
    for (pass = nLoops - 1; pass >= 0; pass--) {
      for (l = L - 1; l >= 0; l--) {
        var lyb = this.layers[l], ca = cache[pass][l];
        if (!ca) continue;
        var vscB = ca.vsc !== undefined ? ca.vsc : 1.0;
        var dh2 = new Float32Array(T * D), dm = new Float32Array(HID);
        for (t = 0; t < T; t++) {
          var tb4 = t * D, mb4 = t * HID;
          for (c = 0; c < HID; c++) dm[c] = 0;
          for (r = 0; r < D; r++) {
            var dr = dx[tb4 + r] * vscB, rbf2 = r * HID;
            for (c = 0; c < HID; c++) {
              var mv = ca.mRelu[mb4 + c];
              if (mv > 0) { lyb.f2.g[rbf2 + c] += dr * mv; dm[c] += dr * lyb.f2.w[rbf2 + c]; }
            }
          }
          for (r = 0; r < HID; r++) {
            if (ca.mRelu[mb4 + r] <= 0) continue;
            var dmr = dm[r], rbm2 = r * D;
            for (c = 0; c < D; c++) {
              lyb.f1.g[rbm2 + c] += dmr * ca.h2[tb4 + c];
              dh2[tb4 + c] += dmr * lyb.f1.w[rbm2 + c];
            }
          }
        }
        /* the second norm; its gradient joins the one that passes straight through the residual */
        for (t = 0; t < T; t++) {
          var b5 = t * D, cDot2 = 0;
          for (i = 0; i < D; i++) {
            lyb.g2.g[i] += dh2[b5 + i] * ca.u2[b5 + i];
            cDot2 += dh2[b5 + i] * lyb.g2.w[i] * ca.u2[b5 + i];
          }
          cDot2 /= D;
          for (i = 0; i < D; i++) dx[b5 + i] += ca.inv2[t] * (dh2[b5 + i] * lyb.g2.w[i] - ca.u2[b5 + i] * cDot2);
        }

        /* the output projection of the attention */
        var dao = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var tb5 = t * D;
          for (r = 0; r < D; r++) {
            var dxr = dx[tb5 + r] * vscB, rbo = r * D;
            for (c = 0; c < D; c++) {
              lyb.wo.g[rbo + c] += dxr * ca.ao[tb5 + c];
              dao[tb5 + c] += dxr * lyb.wo.w[rbo + c];
            }
          }
        }

        /* the causal attention */
        var dQ = new Float32Array(T * D), dK = new Float32Array(T * D), dV = new Float32Array(T * D);
        var da = new Float32Array(T);
        for (h = 0; h < H; h++) {
          for (t = 0; t < T; t++) {
            var ab2 = (h * T + t) * T, qb2 = t * D + h * HD, dotA = 0;
            for (j = 0; j <= t; j++) {
              var vb2 = j * D + h * HD, wgt2 = ca.att[ab2 + j], sda = 0;
              for (i = 0; i < HD; i++) {
                sda += dao[qb2 + i] * ca.Vv[vb2 + i];
                dV[vb2 + i] += wgt2 * dao[qb2 + i];
              }
              da[j] = sda;
              dotA += wgt2 * sda;
            }
            for (j = 0; j <= t; j++) {
              var ds = (ca.att[ab2 + j] * (da[j] - dotA)) / this.attDiv;
              var kb2 = j * D + h * HD;
              for (i = 0; i < HD; i++) {
                dQ[qb2 + i] += ds * ca.K[kb2 + i];
                dK[kb2 + i] += ds * ca.Q[qb2 + i];
              }
            }
          }
        }

        /* undo the rotation: the transpose of the rotation matrix */
        if (this.useRoPE) {
          var half2 = HD >> 1;
          for (t = 0; t < T; t++) {
            var rb_ = t * half2;
            for (h = 0; h < H; h++) {
              ho = t * D + h * HD;
              for (i = 0; i < half2; i++) {
                var rc2 = this.ropeCos[rb_ + i], rs2 = this.ropeSin[rb_ + i];
                var dqa = dQ[ho + 2 * i], dqb = dQ[ho + 2 * i + 1];
                dQ[ho + 2 * i] = dqa * rc2 + dqb * rs2; dQ[ho + 2 * i + 1] = -dqa * rs2 + dqb * rc2;
                var dka = dK[ho + 2 * i], dkb = dK[ho + 2 * i + 1];
                dK[ho + 2 * i] = dka * rc2 + dkb * rs2; dK[ho + 2 * i + 1] = -dka * rs2 + dkb * rc2;
              }
            }
          }
        }

        /* the query, key and value projections */
        var dh1 = new Float32Array(T * D);
        for (t = 0; t < T; t++) {
          var tb6 = t * D;
          for (r = 0; r < D; r++) {
            var dqr = dQ[tb6 + r], dkr = dK[tb6 + r], dvr = dV[tb6 + r], rbq = r * D;
            for (c = 0; c < D; c++) {
              var hc2 = ca.h1[tb6 + c];
              lyb.wq.g[rbq + c] += dqr * hc2; lyb.wk.g[rbq + c] += dkr * hc2; lyb.wv.g[rbq + c] += dvr * hc2;
              dh1[tb6 + c] += dqr * lyb.wq.w[rbq + c] + dkr * lyb.wk.w[rbq + c] + dvr * lyb.wv.w[rbq + c];
            }
          }
        }

        /* the first norm, plus the residual: dx is now the gradient of this layer's input */
        for (t = 0; t < T; t++) {
          var b7 = t * D, cDot3 = 0;
          for (i = 0; i < D; i++) {
            lyb.g1.g[i] += dh1[b7 + i] * ca.u1[b7 + i];
            cDot3 += dh1[b7 + i] * lyb.g1.w[i] * ca.u1[b7 + i];
          }
          cDot3 /= D;
          for (i = 0; i < D; i++) dx[b7 + i] += ca.inv1[t] * (dh1[b7 + i] * lyb.g1.w[i] - ca.u1[b7 + i] * cDot3);
        }
      }
      if (dState) {
        for (i = 0; i < T * D; i++) dx[i] += dState[pass][i];
      }
    }

    /* into the token and position tables */
    for (t = 0; t < T; t++) {
      var eb3 = seq[t] * D, pb3 = t * D, xb3 = t * D;
      for (i = 0; i < D; i++) {
        this.emb.g[eb3 + i] += dx[xb3 + i];
        if (this.pos) this.pos.g[pb3 + i] += dx[xb3 + i];
      }
    }
    return { lmLoss: lmCnt > 0 ? lmLoss / lmCnt : 0, headLoss: headLoss, banachLoss: banachLoss, count: lmCnt };
  };

  EvelynTrainer.prototype.adamStep = function (lr, wd, clipNorm) {
    this.stepCount++;
    var b1 = 0.9, b2 = 0.999, eps = 1e-8;
    var bc1 = 1.0 - Math.pow(b1, this.stepCount), bc2 = 1.0 - Math.pow(b2, this.stepCount);
    var normSq = 0, i, j, p;
    for (i = 0; i < this.params.length; i++) {
      p = this.params[i];
      if (p.frozen) continue;
      for (j = 0; j < p.n; j++) normSq += p.g[j] * p.g[j];
    }
    var scale = (clipNorm && normSq > clipNorm * clipNorm) ? (clipNorm / Math.sqrt(normSq)) : 1.0;
    for (i = 0; i < this.params.length; i++) {
      p = this.params[i];
      if (p.frozen) continue;
      if (this.optimizer === "muon" && p._loraShape) continue;
      var decay = p.n > this.D ? wd : 0.0;   /* no weight decay on the gains and the head bias */
      for (j = 0; j < p.n; j++) {
        var g = p.g[j] * scale;
        p.m[j] = b1 * p.m[j] + (1.0 - b1) * g;
        p.v[j] = b2 * p.v[j] + (1.0 - b2) * g * g;
        var mh = p.m[j] / bc1, vh = p.v[j] / bc2;
        p.w[j] -= lr * (mh / (Math.sqrt(vh) + eps) + decay * p.w[j]);
      }
    }
    if (this.optimizer === "muon") this._muonOnLora(lr);
    this._updateEma();
  };

  /* Muon on LoRA factors only (the base stays on AdamW). Optional: trainer.optimizer = "muon". */
  EvelynTrainer.prototype._muonOnLora = function (lr) {
    if (!this.lora) return;
    var a, ad, parts, pi, p, G, U, rows, cols, j, scale;
    for (a = 0; a < this.lora.adapters.length; a++) {
      ad = this.lora.adapters[a];
      parts = [ad.A, ad.B];
      for (pi = 0; pi < parts.length; pi++) {
        p = parts[pi];
        if (!p._loraShape || p.frozen) continue;
        rows = p._loraShape.rows; cols = p._loraShape.cols;
        G = new Float32Array(p.g);
        U = muonNS5(G, rows, cols);
        scale = Math.sqrt(Math.max(1, rows / cols));
        for (j = 0; j < p.n; j++) p.w[j] -= lr * scale * U[j];
      }
    }
  };

  EvelynTrainer.prototype._encodeText = function (text) {
    if (this.tokenizer) return this.tokenizer.encode(text);
    return T3.encodeTokens(text, this.VOCAB);
  };

  /* [{ prompt, target, heads }] -> CTX-safe tokenised samples (zero RoPE/pos OOB NaNs).
     When a prompt exceeds budget, keep the TAIL so the coding task and repair errors survive. */
  EvelynTrainer.prototype.preparePairs = function (rows) {
    var out = [], i, r, pToks, tToks;
    var maxT = Math.max(1, Math.min(this.maxTargetTokens, this.CTX - 3));
    var maxP = Math.max(1, this.CTX - maxT - 2);
    for (i = 0; i < rows.length; i++) {
      r = rows[i];
      pToks = this._encodeText(r.prompt || "");
      if (pToks.length > maxP) pToks = pToks.slice(pToks.length - maxP);
      tToks = this._encodeText(r.target || "").slice(0, maxT);
      var seq = pToks.concat([1], tToks, [1]);
      /* Guarantee T = seq.length - 1 <= this.CTX so ropeCos[t*half] & pos.w[t*D] never read undefined */
      if (seq.length > this.CTX + 1) seq = seq.slice(0, this.CTX + 1);
      out.push({ seq: seq, targetStart: pToks.length + 1, heads: r.heads || null });
    }
    return out;
  };

  /* Learning-rate schedule (the same one tools/train_roy3.py uses): the first 50% of the epochs run at the base rate, the last 50% cool
     down linearly to 0.01 x the base rate (ep is the epoch about to run, 0-based). */
  function lrSchedule(baseLr, ep, epochs) {
    var t = ep / Math.max(1, epochs);
    if (t < 0.5) return baseLr;
    return baseLr * (1.0 - 0.99 * ((t - 0.5) / 0.5));
  }

  /* Bits per byte need the bytes behind the tokens: decode the target tokens (the tokenizer's own decode, else the engine's) */
  EvelynTrainer.prototype._tokenBytes = function (toks) {
    var s = this.tokenizer ? this.tokenizer.decode(toks) : T3.decodeTokens(toks, this.VOCAB), n = 0, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      n += c < 0x80 ? 1 : (c < 0x800 ? 2 : 3);
    }
    return n;
  };

  /* Held-out report: val_loss (mean nats per target token), val_bpb (bits per byte of target text), the token and byte counts.
     Frozen weights, fixed order, no gradient written. rows = [{ prompt, target }] never trained on. */
  EvelynTrainer.prototype.measureHeldOutReport = function (rows) {
    if (!rows || !rows.length) return null;
    var samples = this.preparePairs(rows), nats = 0, tokens = 0, bytes = 0, i, s, tgt;
    for (i = 0; i < samples.length; i++) {
      s = samples[i];
      nats += this.surprisalNats(s);
      tgt = s.seq.slice(s.targetStart);
      tokens += s.seq.length - 1 - (s.targetStart - 1);   /* target tokens + the closing end token, as forwardBackwardOne counts */
      bytes += this._tokenBytes(tgt);
    }
    return { nats: nats, tokens: tokens, bytes: bytes, valLoss: tokens ? nats / tokens : 0, valBpb: bytes ? nats / Math.LN2 / bytes : 0, rows: samples.length };
  };

  /* Budget report before training: passes per example (= epochs), training tokens seen, parameters and tokens per parameter (TPP).
     More than 50 passes over the same example is memorisation territory: it warns (opts.onWarn(msg), else console.warn). */
  EvelynTrainer.prototype._budget = function (samples, epochs, opts) {
    var tok = 0, i, s, params = 0, msg;
    for (i = 0; i < samples.length; i++) {
      s = samples[i];
      tok += Math.max(0, s.seq.length - s.targetStart);
    }
    for (i = 0; i < this.params.length; i++) params += this.params[i].n;
    var b = { passesPerExample: epochs, trainTargetTokens: tok * epochs, params: params, tpp: params ? (tok * epochs) / params : 0, examples: samples.length, warnings: [] };
    if (epochs > 50) {
      msg = "evelyn_train: " + epochs + " passes over each example (more than 50): the model will memorise them; add data or lower epochs";
      b.warnings.push(msg);
      if (opts && typeof opts.onWarn === "function") opts.onWarn(msg);
      else if (typeof console !== "undefined" && console.warn) console.warn(msg);
    }
    this.budget = b;
    return b;
  };

  /* One epoch over the samples: shuffled, in batches. Returns { lmLoss, headLoss } averaged over the samples. */
  EvelynTrainer.prototype._epoch = function (samples, idx, ep, epochs, batchSize, baseLr, wd) {
    var n = samples.length, i, b, j, tmp;
    for (i = n - 1; i > 0; i--) { j = Math.floor(this.rng.next() * (i + 1)); tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; }
    var lr = lrSchedule(baseLr, ep, epochs);
    var sumLm = 0, sumHd = 0;
    for (i = 0; i < n; i += batchSize) {
      var end = Math.min(n, i + batchSize), bLen = end - i;
      this.zeroGrad();
      if (this.lora) this.foldLora();
      for (b = i; b < end; b++) {
        var res = this.forwardBackwardOne(samples[idx[b]], 1.0 / bLen);
        sumLm += res.lmLoss; sumHd += res.headLoss;
      }
      if (this.lora) {
        this.projectLoraGrads();
        this.unfoldLora();
      }
      this.adamStep(lr, wd, 1.0);
    }
    return { epoch: ep + 1, epochs: epochs, lmLoss: sumLm / Math.max(1, n), headLoss: sumHd / Math.max(1, n), lr: lr };
  };

  /* Surprisal on one sample with lossScale 0 (no gradient write). Returns total nats over target tokens. */
  EvelynTrainer.prototype.surprisalNats = function (sample) {
    var res = this.forwardBackwardOne(sample, 0);
    return (res.lmLoss || 0) * (res.count || 0);
  };

  /* Mean lmLoss over rows with frozen weights (one forward-only pass per row). */
  EvelynTrainer.prototype.measureHoldOutLmLoss = function (rows) {
    if (!rows || !rows.length) return 0;
    var samples = this.preparePairs(rows), sum = 0, i;
    for (i = 0; i < samples.length; i++) {
      this.zeroGrad();
      sum += this.forwardBackwardOne(samples[i], 0).lmLoss;
    }
    return sum / samples.length;
  };

  /* Sum of -log p over every target token of every sample in fixed order with frozen weights
     (offline evaluation). Weights are NOT charged. */
  EvelynTrainer.prototype.measureHeldOutNats = function (rows) {
    if (!rows || !rows.length) return 0;
    var samples = this.preparePairs(rows), sum = 0, i;
    for (i = 0; i < samples.length; i++) sum += this.surprisalNats(samples[i]);
    return sum;
  };

  /* Alias kept for callers that want the frozen-weight sum on a list. */
  EvelynTrainer.prototype.measurePrequentialNats = function (rows) {
    return this.measureHeldOutNats(rows);
  };

  /* First epoch in fixed example order: for each sample, charge surprisal under current weights,
     then take a training step. That sum is the online (prequential) cost. Later epochs shuffle. */
  EvelynTrainer.prototype._epochPrequential = function (samples, ep, epochs, batchSize, baseLr, wd) {
    var n = samples.length, i, b, end, bLen, lr, sumLm = 0, sumHd = 0, sumPreq = 0, res;
    lr = lrSchedule(baseLr, ep, epochs);
    for (i = 0; i < n; i += batchSize) {
      end = Math.min(n, i + batchSize);
      bLen = end - i;
      this.zeroGrad();
      if (this.lora) this.foldLora();
      for (b = i; b < end; b++) {
        sumPreq += this.surprisalNats(samples[b]);
        res = this.forwardBackwardOne(samples[b], 1.0 / bLen);
        sumLm += res.lmLoss; sumHd += res.headLoss;
      }
      if (this.lora) {
        this.projectLoraGrads();
        this.unfoldLora();
      }
      this.adamStep(lr, wd, 1.0);
    }
    this.prequentialNats = (this.prequentialNats || 0) + sumPreq;
    return { epoch: ep + 1, epochs: epochs, lmLoss: sumLm / Math.max(1, n), headLoss: sumHd / Math.max(1, n), lr: lr, prequentialNats: this.prequentialNats };
  };

  /* Synchronous training. opts: epochs (20), batchSize (8), lr (0.01), weightDecay (0.01),
     onEpoch(info), heldOut (rows for heldOutNats after the last epoch), onWarn(msg),
     trackPrequential (default true). After train, this.prequentialNats and this.heldOutNats are set, and with heldOut rows
     this.heldOutReport = { nats, tokens, bytes, valLoss, valBpb, rows } (the last history entry carries valLoss, valBpb, tpp and
     passesPerExample); this.budget = { passesPerExample, trainTargetTokens, params, tpp, warnings } (more than 50 passes warns).
     Learning rate: 50% of the epochs constant, then a linear cooldown to 0.01 x lr (lrSchedule). */
  EvelynTrainer.prototype.train = function (rows, opts) {
    opts = opts || {};
    var epochs = opts.epochs || 20, batchSize = opts.batchSize || 8, baseLr = opts.lr || 0.01, wd = opts.weightDecay !== undefined ? opts.weightDecay : 0.01;
    var trackPreq = opts.trackPrequential !== false;
    var samples = this.preparePairs(rows), idx = [], ep, i, history = [], info;
    for (i = 0; i < samples.length; i++) idx.push(i);
    this.prequentialNats = 0;
    this.heldOutNats = null;
    this.heldOutReport = null;
    var budget = this._budget(samples, epochs, opts);
    for (ep = 0; ep < epochs; ep++) {
      if (trackPreq && ep === 0) {
        info = this._epochPrequential(samples, ep, epochs, batchSize, baseLr, wd);
      } else {
        info = this._epoch(samples, idx, ep, epochs, batchSize, baseLr, wd);
        info.prequentialNats = this.prequentialNats;
      }
      history.push(info);
      if (opts.onEpoch) opts.onEpoch(info);
    }
    if (opts.heldOut && opts.heldOut.length) {
      this.heldOutReport = this.measureHeldOutReport(opts.heldOut);
      this.heldOutNats = this.heldOutReport.nats;
    } else {
      this.heldOutNats = null;
    }
    if (history.length) {
      history[history.length - 1].heldOutNats = this.heldOutNats;
      history[history.length - 1].prequentialNats = this.prequentialNats;
      history[history.length - 1].tpp = budget.tpp;
      history[history.length - 1].passesPerExample = budget.passesPerExample;
      if (this.heldOutReport) { history[history.length - 1].valLoss = this.heldOutReport.valLoss; history[history.length - 1].valBpb = this.heldOutReport.valBpb; }
    }
    return history;
  };

  /* The same, one epoch at a time with a pause between epochs (setTimeout), so a browser page keeps drawing.
     Returns { cancel() }. cb(err, { history, binary, cancelled }) runs once, with the model exported as it stands. */
  EvelynTrainer.prototype.trainAsync = function (rows, opts, cb) {
    opts = opts || {};
    var self = this, epochs = opts.epochs || 20, batchSize = opts.batchSize || 8, baseLr = opts.lr || 0.01, wd = opts.weightDecay !== undefined ? opts.weightDecay : 0.01;
    var trackPreq = opts.trackPrequential !== false;
    var samples = this.preparePairs(rows), idx = [], ep = 0, history = [], cancelled = false, i;
    for (i = 0; i < samples.length; i++) idx.push(i);
    this.prequentialNats = 0;
    this.heldOutNats = null;
    this.heldOutReport = null;
    var budget = this._budget(samples, epochs, opts);
    function step() {
      if (cancelled || ep >= epochs) {
        if (!cancelled && opts.heldOut && opts.heldOut.length) {
          try {
            self.heldOutReport = self.measureHeldOutReport(opts.heldOut);
            self.heldOutNats = self.heldOutReport.nats;
          } catch (eh) { cb(eh); return; }
          if (history.length) {
            history[history.length - 1].heldOutNats = self.heldOutNats;
            history[history.length - 1].valLoss = self.heldOutReport.valLoss;
            history[history.length - 1].valBpb = self.heldOutReport.valBpb;
          }
        }
        if (history.length) {
          history[history.length - 1].prequentialNats = self.prequentialNats;
          history[history.length - 1].tpp = budget.tpp;
          history[history.length - 1].passesPerExample = budget.passesPerExample;
        }
        var out;
        try { out = { history: history, binary: self.exportBinary(), cancelled: cancelled, prequentialNats: self.prequentialNats, heldOutNats: self.heldOutNats, heldOutReport: self.heldOutReport, budget: budget }; } catch (e) { cb(e); return; }
        cb(null, out);
        return;
      }
      var info;
      try {
        if (trackPreq && ep === 0) info = self._epochPrequential(samples, ep, epochs, batchSize, baseLr, wd);
        else {
          info = self._epoch(samples, idx, ep, epochs, batchSize, baseLr, wd);
          info.prequentialNats = self.prequentialNats;
        }
      } catch (e2) { cb(e2); return; }
      ep++;
      history.push(info);
      if (opts.onEpoch) opts.onEpoch(info);
      setTimeout(step, 0);
    }
    setTimeout(step, 0);
    return { cancel: function () { cancelled = true; } };
  };

  /* rows of a table: per row a float32 scale and the int8 weights */
  function writeTable(view, u8, off, weight, rows, cols) {
    var r, c, big, scale, v, q;
    for (r = 0; r < rows; r++) {
      big = 0.0;
      for (c = 0; c < cols; c++) { v = Math.abs(weight[r * cols + c]); if (v > big) big = v; }
      scale = big > 1e-20 ? (big / 127.0) : 1e-20;
      view.setFloat32(off.v, scale, true); off.v += 4;
      for (c = 0; c < cols; c++) {
        q = Math.round(weight[r * cols + c] / scale);
        if (q > 127) q = 127; else if (q < -127) q = -127;
        u8[off.v++] = q & 0xFF;
      }
    }
  }
  function writeF32(view, off, arr) {
    for (var i = 0; i < arr.length; i++) { view.setFloat32(off.v, arr[i], true); off.v += 4; }
  }

  /* TNY2 file size: 12-byte header, token table (97), position table (128), L layers, final gain */
  function tny2Bytes(D, L, HID) {
    return 12 + (97 + 128) * (4 + D) + L * (4 * D + 4 * D * (4 + D) + 4 * D + HID * (4 + D) + D * (4 + HID)) + 4 * D;
  }

  /* Standalone cartridge. Does not bake, so the base .roy3 stays the frozen file.
     When enableLoopControlRsi was used (or opts.loopControl is given), emits a TLRA v2 cartridge
     carrying both the wo LoRA branch and exact float deltas for g1, g2, gf, plus optional loop overrides. */
  EvelynTrainer.prototype.exportTlora = function (opts) {
    opts = opts || {};
    if (!this.lora && !this._origControlGains && !opts.loopControl) throw new Error("exportTlora needs enableLora or enableLoopControlRsi");
    var t3 = (this.model && this.model.t3) || T3;
    if (!t3.buildTlora) throw new Error("ROY3 buildTlora missing");
    var ads = [], i, ad, A, B;
    if (this.lora) {
      for (i = 0; i < this.lora.adapters.length; i++) {
        ad = this.lora.adapters[i];
        A = this.ema && this._useEma ? this._emaOf(ad.A) : ad.A.w;
        B = this.ema && this._useEma ? this._emaOf(ad.B) : ad.B.w;
        ads.push({ layer: ad.layer, name: ad.name, A: A, B: B });
      }
    }
    var lc = opts.loopControl || null;
    if (!lc && this._origControlGains) {
      var l, d, g1d = [], g2d = [], gfd = [], anyDelta = false;
      for (l = 0; l < this.L; l++) {
        var d1 = [], d2 = [];
        for (d = 0; d < this.D; d++) {
          var v1 = this.layers[l].g1.w[d] - this._origControlGains.g1[l][d];
          var v2 = this.layers[l].g2.w[d] - this._origControlGains.g2[l][d];
          if (Math.abs(v1) > 1e-9 || Math.abs(v2) > 1e-9) anyDelta = true;
          d1.push(Number(v1.toFixed(7)));
          d2.push(Number(v2.toFixed(7)));
        }
        g1d.push(d1); g2d.push(d2);
      }
      for (d = 0; d < this.D; d++) {
        var vf = this.gf.w[d] - this._origControlGains.gf[d];
        if (Math.abs(vf) > 1e-9) anyDelta = true;
        gfd.push(Number(vf.toFixed(7)));
      }
      if (anyDelta || opts.inferenceLoops || opts.banachGamma !== undefined) {
        lc = { g1: g1d, g2: g2d, gf: gfd };
        if (opts.inferenceLoops) lc.inferenceLoops = opts.inferenceLoops | 0;
        if (opts.banachGamma !== undefined) lc.banachGamma = Number(opts.banachGamma);
        if (opts.scaleMode !== undefined) lc.scaleMode = opts.scaleMode | 0;
        if (opts.from !== undefined) lc.from = opts.from | 0;
        if (opts.to !== undefined) lc.to = opts.to | 0;
      }
    }
    var rank = this.lora ? this.lora.rank : (opts.rank || 1);
    var alpha = this.lora ? this.lora.alpha : (opts.alpha || 1);
    return t3.buildTlora({
      rank: rank, alpha: alpha,
      VOCAB: this.VOCAB, CTX: this.CTX, D: this.D, L: this.L, H: this.H, HID: this.HID,
      baseCrc: opts.baseCrc !== undefined ? opts.baseCrc : (this._baseCrc || 0),
      id: opts.id || "rsi_looper_tlora",
      loopControl: lc,
      meta: opts.meta || null,
      adapters: ads
    });
  };

  EvelynTrainer.prototype._emaOf = function (param) {
    var i;
    for (i = 0; i < this.params.length; i++) if (this.params[i] === param) return this.ema[i];
    return param.w;
  };

  /* The model as a file: a Uint8Array that Roy3Model (format roy3) or Tiny2Model (tny2) loads.
     LoRA adapters are folded into base weights first so the .roy3 stays unchanged at inference. */
  EvelynTrainer.prototype.exportBinary = function () {
    if (this.lora) this.bakeLoraIntoWeights();
    var D = this.D, L = this.L, H = this.H, HID = this.HID, l;
    var isT3 = this.format === "roy3";
    var hdrSpec = isT3 ? {
      VOCAB: this.VOCAB, CTX: this.CTX, D: D, L: L, H: H, HID: HID,
      useRoPE: this.useRoPE, hasAssistantHeads: this.NHEADS > 0, assistantOutputs: this.NHEADS,
      trainLoops: this.trainLoops,
      loopx: (this.trainLoops > 1 && this.loopx) ? {
        from: this.loopx.from, to: this.loopx.to, scaleMode: this.loopx.scaleMode, gamma: this.loopx.gamma
      } : null
    } : null;
    var total = isT3 ? T3.roy3FileBytes(hdrSpec) : tny2Bytes(D, L, HID);
    var ab = new ArrayBuffer(total), view = new DataView(ab), u8 = new Uint8Array(ab), off = { v: 0 };

    if (isT3) {
      var hbBytes = new Uint8Array(T3.buildRoy3Header(hdrSpec));
      u8.set(hbBytes, 0);
      off.v = hbBytes.length;
    } else {
      u8[0] = 84; u8[1] = 78; u8[2] = 89; u8[3] = 50; off.v = 4;
      view.setUint16(off.v, D, true); off.v += 2; view.setUint16(off.v, L, true); off.v += 2;
      view.setUint16(off.v, H, true); off.v += 2; view.setUint16(off.v, HID, true); off.v += 2;
    }

    writeTable(view, u8, off, this.emb.w, this.VOCAB, D);
    if (!this.useRoPE && this.pos) writeTable(view, u8, off, this.pos.w, this.CTX, D);
    for (l = 0; l < L; l++) {
      var ly = this.layers[l];
      writeF32(view, off, ly.g1.w);
      writeTable(view, u8, off, ly.wq.w, D, D);
      writeTable(view, u8, off, ly.wk.w, D, D);
      writeTable(view, u8, off, ly.wv.w, D, D);
      writeTable(view, u8, off, ly.wo.w, D, D);
      writeF32(view, off, ly.g2.w);
      writeTable(view, u8, off, ly.f1.w, HID, D);
      writeTable(view, u8, off, ly.f2.w, D, HID);
    }
    writeF32(view, off, this.gf.w);
    if (isT3 && this.NHEADS > 0 && this.headW) {
      writeTable(view, u8, off, this.headW.w, this.NHEADS, D);
      writeF32(view, off, this.headB.w);
    }
    if (off.v !== total) throw new Error("Export size mismatch " + off.v + " vs " + total);
    return u8;
  };

  /* Split rows into train (80%) and hold-out (20%) with a fixed seed so runs compare. */
  function splitHoldOut(rows, seed) {
    var rng = new XorShift(seed === undefined ? 7 : seed), idx = [], i, j, tmp;
    for (i = 0; i < rows.length; i++) idx.push(i);
    for (i = idx.length - 1; i > 0; i--) { j = Math.floor(rng.next() * (i + 1)); tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; }
    var nHold = Math.max(1, Math.floor(rows.length * 0.2));
    if (nHold >= rows.length) nHold = Math.max(1, rows.length - 1);
    var hold = [], train = [], cut = rows.length - nHold;
    for (i = 0; i < idx.length; i++) {
      if (i < cut) train.push(rows[idx[i]]);
      else hold.push(rows[idx[i]]);
    }
    return { train: train, hold: hold };
  }

  /* Rank: lowest holdLoss wins; if two are within 0.02, prefer the smaller N. */
  function pickBestLoop(results) {
    var best = null, i, r;
    for (i = 0; i < results.length; i++) {
      r = results[i];
      if (!best || r.holdLoss < best.holdLoss - 0.02) best = r;
      else if (Math.abs(r.holdLoss - best.holdLoss) <= 0.02 && r.N < best.N) best = r;
    }
    return best;
  }

  /* Train N=1..maxLoops, score hold-out lmLoss, return the best Echo binary.
     opts: maxLoops (4), epochs, lr, D, L, H, HID, NHEADS, seed, format, onProgress({ N, maxLoops, epoch, epochs, ... }), cancelled() */
  function LoopTester(rows, opts) {
    opts = opts || {};
    var maxLoops = Math.max(1, Math.min(8, opts.maxLoops || 4));
    var fmt = String(opts.format || "roy3").toLowerCase();
    if (fmt !== "roy3") throw new Error("LoopTester is a ROY3 feature");
    var split = splitHoldOut(rows, opts.splitSeed !== undefined ? opts.splitSeed : 7);
    var results = [], N, cancelled = false;
    for (N = 1; N <= maxLoops; N++) {
      if (opts.cancelled && opts.cancelled()) { cancelled = true; break; }
      var t0 = Date.now();
      var tr = new EvelynTrainer({
        format: "roy3",
        D: opts.D || 24, L: opts.L || 2, H: opts.H || 4, HID: opts.HID || 48,
        NHEADS: opts.NHEADS || 0, trainLoops: N, seed: (opts.seed || 42) + N
      });
      var hist = tr.train(split.train, {
        epochs: opts.epochs || 15, lr: opts.lr || 0.012, trackPrequential: false,
        onEpoch: function (info) {
          if (opts.onProgress) opts.onProgress({ N: N, maxLoops: maxLoops, epoch: info.epoch, epochs: info.epochs, lmLoss: info.lmLoss });
        }
      });
      if (opts.cancelled && opts.cancelled()) { cancelled = true; break; }
      var trainLoss = hist.length ? hist[hist.length - 1].lmLoss : 0;
      var holdLoss = tr.measureHoldOutLmLoss(split.hold);
      var bin = tr.exportBinary();
      results.push({ N: N, trainLoss: trainLoss, holdLoss: holdLoss, ms: Date.now() - t0, bytes: bin.length, binary: bin });
    }
    var best = pickBestLoop(results);
    return {
      results: results.map(function (r) { return { N: r.N, trainLoss: r.trainLoss, holdLoss: r.holdLoss, ms: r.ms, bytes: r.bytes }; }),
      bestN: best ? best.N : 1,
      bestBinary: best ? best.binary : null,
      cancelled: cancelled,
      trainRows: split.train.length,
      holdRows: split.hold.length
    };
  }

  /* Async LoopTester for the browser: one N per turn so the page stays responsive.
     Returns { cancel() }. cb(err, same shape as LoopTester). */
  function LoopTesterAsync(rows, opts, cb) {
    opts = opts || {};
    var maxLoops = Math.max(1, Math.min(8, opts.maxLoops || 4));
    var fmt = String(opts.format || "roy3").toLowerCase();
    if (fmt !== "roy3") { cb(new Error("LoopTester is a ROY3 feature")); return { cancel: function () {} }; }
    var split = splitHoldOut(rows, opts.splitSeed !== undefined ? opts.splitSeed : 7);
    var results = [], N = 1, cancelled = false, handle = null;
    function runN() {
      if (cancelled || N > maxLoops) {
        var best = pickBestLoop(results);
        cb(null, {
          results: results.map(function (r) { return { N: r.N, trainLoss: r.trainLoss, holdLoss: r.holdLoss, ms: r.ms, bytes: r.bytes }; }),
          bestN: best ? best.N : 1,
          bestBinary: best ? best.binary : null,
          cancelled: cancelled,
          trainRows: split.train.length,
          holdRows: split.hold.length
        });
        return;
      }
      var curN = N, t0 = Date.now();
      var tr = new EvelynTrainer({
        format: "roy3",
        D: opts.D || 24, L: opts.L || 2, H: opts.H || 4, HID: opts.HID || 48,
        NHEADS: opts.NHEADS || 0, trainLoops: curN, seed: (opts.seed || 42) + curN
      });
      handle = tr.trainAsync(split.train, {
        epochs: opts.epochs || 15, lr: opts.lr || 0.012, trackPrequential: false,
        onEpoch: function (info) {
          if (opts.onProgress) opts.onProgress({ N: curN, maxLoops: maxLoops, epoch: info.epoch, epochs: info.epochs, lmLoss: info.lmLoss });
        }
      }, function (err, res) {
        if (err) { cb(err); return; }
        if (cancelled) { N = maxLoops + 1; runN(); return; }
        var trainLoss = res.history.length ? res.history[res.history.length - 1].lmLoss : 0;
        var holdLoss = tr.measureHoldOutLmLoss(split.hold);
        results.push({ N: curN, trainLoss: trainLoss, holdLoss: holdLoss, ms: Date.now() - t0, bytes: res.binary.length, binary: res.binary });
        N++;
        setTimeout(runN, 0);
      });
    }
    setTimeout(runN, 0);
    return {
      cancel: function () {
        cancelled = true;
        if (handle && handle.cancel) handle.cancel();
      }
    };
  }

  /* command line */
  if (isNode && require.main === module) {
    var args = process.argv.slice(2);
    var arg = function (name, d) { var i = args.indexOf("--" + name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
    var has = function (name) { return args.indexOf("--" + name) >= 0; };
    var demoAt = args.indexOf("--builtin-demo");
    var demo = demoAt >= 0;
    var pairsFile = demo ? null : args[0];
    var outFile = demo ? (args[demoAt + 1] && args[demoAt + 1].indexOf("--") !== 0 ? args[demoAt + 1] : "echo_demo.roy3") : args[1];
    if (!outFile) {
      console.log("usage: node evelyn_train.js pairs.jsonl out.bin [--format roy3|tny2 --D 32 --L 2 --H 4 --HID 64 --epochs 25 --lr 0.012 --train-loops 1]\n       node evelyn_train.js --builtin-demo out.roy3 [--loop-test --loop-max 4]");
      process.exit(2);
    }
    var rows = [], k;
    var MdlCli = null;
    try { MdlCli = require("./evelyn_mdl.js"); } catch (eM) { MdlCli = null; }
    if (demo) {
      rows = require("./evelyn_cartridges.js").buildDefaultTrainingPairs();
    } else {
      var lines = fs.readFileSync(pairsFile, "utf8").split(/\r?\n/);
      for (k = 0; k < lines.length; k++) if (lines[k].replace(/\s+/g, "")) rows.push(JSON.parse(lines[k]));
    }
    if (MdlCli && MdlCli.filterTrainingRows) rows = MdlCli.filterTrainingRows(rows);
    var nHeads = 0;
    for (k = 0; k < rows.length; k++) if (rows[k].heads && rows[k].heads.length > nHeads) nHeads = rows[k].heads.length;
    var fmt = arg("format", "roy3");
    var t0 = Date.now(), bin;
    if (has("loop-test")) {
      var lt = LoopTester(rows, {
        maxLoops: Number(arg("loop-max", 4)),
        epochs: Number(arg("epochs", 15)), lr: Number(arg("lr", 0.012)),
        D: Number(arg("D", 24)), L: Number(arg("L", 2)), H: Number(arg("H", 4)), HID: Number(arg("HID", 48)),
        NHEADS: fmt === "roy3" ? nHeads : 0,
        onProgress: function (p) {
          if (p.epoch === 1 || p.epoch % 5 === 0 || p.epoch === p.epochs) {
            console.log("N=" + p.N + "/" + p.maxLoops + " epoch " + p.epoch + "/" + p.epochs + " | lmLoss=" + p.lmLoss.toFixed(4));
          }
        }
      });
      console.log("N\ttrainLoss\tholdLoss\tseconds\tbytes");
      for (k = 0; k < lt.results.length; k++) {
        var rr = lt.results[k];
        console.log(rr.N + "\t" + rr.trainLoss.toFixed(4) + "\t" + rr.holdLoss.toFixed(4) + "\t" + (rr.ms / 1000).toFixed(2) + "\t" + rr.bytes);
      }
      console.log("Best loops: " + lt.bestN);
      bin = lt.bestBinary;
    } else {
      var trainLoops = Number(arg("train-loops", 1));
      var tr = new EvelynTrainer({
        format: fmt, D: Number(arg("D", 32)), L: Number(arg("L", 2)), H: Number(arg("H", 4)), HID: Number(arg("HID", 64)),
        NHEADS: fmt === "roy3" ? nHeads : 0, trainLoops: trainLoops
      });
      tr.train(rows, {
        epochs: Number(arg("epochs", 25)), lr: Number(arg("lr", 0.012)),
        onEpoch: function (info) {
          if (info.epoch === 1 || info.epoch % 5 === 0 || info.epoch === info.epochs) {
            console.log("epoch " + info.epoch + "/" + info.epochs + " | loops=" + trainLoops + " | lmLoss=" + info.lmLoss.toFixed(4) + " | headLoss=" + info.headLoss.toFixed(4) +
              (info.prequentialNats !== undefined ? " | preqNats=" + info.prequentialNats.toFixed(2) : ""));
          }
        }
      });
      if (tr.prequentialNats !== undefined) console.log("prequentialNats=" + tr.prequentialNats.toFixed(4) + (tr.heldOutNats !== null && tr.heldOutNats !== undefined ? " heldOutNats=" + tr.heldOutNats.toFixed(4) : ""));
      bin = tr.exportBinary();
    }
    fs.writeFileSync(outFile, Buffer.from(bin));
    console.log("Wrote " + outFile + " (" + bin.length + " bytes, format=" + fmt + ") in " + ((Date.now() - t0) / 1000).toFixed(2) + "s");
  }

  var API = {
    EvelynTrainer: EvelynTrainer,
    XorShift: XorShift,
    LoopTester: LoopTester,
    LoopTesterAsync: LoopTesterAsync,
    splitHoldOut: splitHoldOut,
    lrSchedule: lrSchedule,
    pickBestLoop: pickBestLoop
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTrain = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
