/* evelyn_circular_ep.js - Tiny circular predictive-coding loop for the tutor.
   Two tanh layers joined so x0 ≡ xL; relaxation time becomes effective depth.
   Free phase, weak nudge, local weight update (postsynaptic error × presynaptic activity).
   Written fresh from CircularEP / arXiv:2611.27610 ideas. Toy puzzle only; no JAX, no CIFAR.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  function tanh(x) { return Math.tanh(x); }
  function dtanh(y) { return 1 - y * y; } /* y = tanh(z) */

  function zeros(n) { var a = new Float64Array(n); return a; }

  function CircularNet(opts) {
    opts = opts || {};
    this.n = opts.n || 16;
    this.u = zeros(this.n);
    this.s = zeros(this.n);
    this.W1 = new Float64Array(this.n * this.n);
    this.W2 = new Float64Array(this.n * this.n);
    this.b1 = zeros(this.n);
    this.b2 = zeros(this.n);
    this.Win = new Float64Array(this.n * (opts.inDim || this.n));
    this.inDim = opts.inDim || this.n;
    this._init(opts.seed || 1);
  }

  CircularNet.prototype._init = function (seed) {
    var s = seed >>> 0 || 1, i, n = this.n, scale = 0.15 / Math.sqrt(n);
    function rnd() {
      s ^= (s << 13) >>> 0; s >>>= 0; s ^= s >>> 17; s ^= (s << 5) >>> 0; s >>>= 0;
      return ((s >>> 0) / 4294967296) * 2 - 1;
    }
    for (i = 0; i < n * n; i++) { this.W1[i] = rnd() * scale; this.W2[i] = rnd() * scale; }
    for (i = 0; i < n * this.inDim; i++) this.Win[i] = rnd() * scale;
  };

  CircularNet.prototype._inject = function (x) {
    var n = this.n, d = this.inDim, inj = zeros(n), i, j, sum;
    for (i = 0; i < n; i++) {
      sum = 0;
      for (j = 0; j < d; j++) sum += this.Win[i * d + j] * (x[j] || 0);
      inj[i] = sum;
    }
    return inj;
  };

  CircularNet.prototype._predictU = function (s) {
    var n = this.n, uHat = zeros(n), i, j, sum;
    for (i = 0; i < n; i++) {
      sum = this.b1[i];
      for (j = 0; j < n; j++) sum += this.W1[i * n + j] * s[j];
      uHat[i] = tanh(sum);
    }
    return uHat;
  };

  CircularNet.prototype._predictS = function (u, inj) {
    var n = this.n, sHat = zeros(n), i, j, sum;
    for (i = 0; i < n; i++) {
      sum = this.b2[i] + (inj[i] || 0);
      for (j = 0; j < n; j++) sum += this.W2[i * n + j] * u[j];
      sHat[i] = tanh(sum);
    }
    return sHat;
  };

  CircularNet.prototype.energy = function (inj) {
    var uHat = this._predictU(this.s);
    var sHat = this._predictS(this.u, inj);
    var e = 0, i, n = this.n, du, ds;
    for (i = 0; i < n; i++) {
      du = this.u[i] - uHat[i];
      ds = this.s[i] - sHat[i];
      e += 0.5 * (du * du + ds * ds);
    }
    return e;
  };

  /* Gradient descent on E (free phase). */
  CircularNet.prototype.relax = function (x, steps, lr) {
    steps = steps || 40;
    lr = lr !== undefined ? lr : 0.15;
    var inj = this._inject(x), t, i, n = this.n, uHat, sHat, e0, e1;
    e0 = this.energy(inj);
    for (t = 0; t < steps; t++) {
      uHat = this._predictU(this.s);
      sHat = this._predictS(this.u, inj);
      for (i = 0; i < n; i++) {
        this.u[i] -= lr * (this.u[i] - uHat[i]);
        this.s[i] -= lr * (this.s[i] - sHat[i]);
      }
    }
    e1 = this.energy(inj);
    return { energy0: e0, energy1: e1, inj: inj };
  };

  /* Nudged phase: pull readout toward target with strength beta. */
  CircularNet.prototype.nudge = function (x, target, beta, steps, lr) {
    beta = beta !== undefined ? beta : 0.05;
    steps = steps || 20;
    lr = lr !== undefined ? lr : 0.15;
    var inj = this._inject(x), t, i, n = this.n, uHat, sHat, pull;
    target = target || zeros(n);
    for (t = 0; t < steps; t++) {
      uHat = this._predictU(this.s);
      sHat = this._predictS(this.u, inj);
      for (i = 0; i < n; i++) {
        pull = beta * (target[i] - this.s[i]);
        this.u[i] -= lr * (this.u[i] - uHat[i]);
        this.s[i] -= lr * (this.s[i] - sHat[i] - pull);
      }
    }
    return { energy: this.energy(inj), inj: inj };
  };

  /* Local EP-style update from nudged state: ΔW ∝ error × activity. */
  CircularNet.prototype.localUpdate = function (inj, eta, beta) {
    eta = eta !== undefined ? eta : 0.01;
    beta = beta || 0.05;
    var uHat = this._predictU(this.s);
    var sHat = this._predictS(this.u, inj);
    var n = this.n, i, j, eu, es, scale = -eta / beta;
    for (i = 0; i < n; i++) {
      eu = this.u[i] - uHat[i];
      es = this.s[i] - sHat[i];
      for (j = 0; j < n; j++) {
        this.W1[i * n + j] += scale * eu * dtanh(uHat[i]) * this.s[j];
        this.W2[i * n + j] += scale * es * dtanh(sHat[i]) * this.u[j];
      }
      this.b1[i] += scale * eu * dtanh(uHat[i]);
      this.b2[i] += scale * es * dtanh(sHat[i]);
    }
  };

  /* Toy: encode 4 clues as first 4 inputs, relax, read first 4 of s as answers. */
  function solveToy(clues, opts) {
    opts = opts || {};
    var net = new CircularNet({ n: opts.n || 16, inDim: 8, seed: opts.seed || 7 });
    var x = zeros(8), i;
    for (i = 0; i < 4; i++) x[i] = clues[i] || 0;
    var free = net.relax(x, opts.steps || 50, opts.lr || 0.2);
    var target = zeros(net.n);
    for (i = 0; i < 4; i++) target[i] = clues[i] || 0;
    net.nudge(x, target, opts.beta || 0.05, 15, opts.lr || 0.2);
    net.localUpdate(free.inj, opts.eta || 0.02, opts.beta || 0.05);
    var after = net.relax(x, opts.steps || 50, opts.lr || 0.2);
    var read = [];
    for (i = 0; i < 4; i++) read.push(net.s[i]);
    return {
      energy0: free.energy0,
      energy1: free.energy1,
      energyAfter: after.energy1,
      fell: after.energy1 <= free.energy0,
      read: read,
      net: net
    };
  }

  var API = {
    CircularNet: CircularNet,
    solveToy: solveToy,
    tanh: tanh
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCircularEp = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
