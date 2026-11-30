/* ======================================================================
   evelyn_webgpu_train.js
   A small LoRA / linear trainer that runs with no Python. The step is
   plain ES5 (so Node can prove it). When a WebGPU device exists the same
   matvec shader from evelyn_webgpu.js is available for the forward dot.
   It writes a .tlora cartridge through EvelynROY3.buildTlora.
   ====================================================================== */
(function (root) {
  "use strict";

  var T3 = (typeof module !== "undefined" && module.exports)
    ? require("./evelyn_roy3.js")
    : root.EvelynROY3;
  var GPU = (typeof module !== "undefined" && module.exports)
    ? require("./evelyn_webgpu.js")
    : root.EvelynWebGPU;

  var TRAIN_WGSL = [
    "@group(0) @binding(0) var<storage, read> x: array<f32>;",
    "@group(0) @binding(1) var<storage, read> a: array<f32>;",
    "@group(0) @binding(2) var<storage, read_write> ax: array<f32>;",
    "@group(0) @binding(3) var<uniform> dims: vec4<u32>;",
    "@compute @workgroup_size(1)",
    "fn main() {",
    "  let rank = dims.x; let cols = dims.y; var k: u32 = 0u;",
    "  loop { if (k >= rank) { break; }",
    "    var s: f32 = 0.0; var c: u32 = 0u;",
    "    loop { if (c >= cols) { break; } s = s + a[k * cols + c] * x[c]; c = c + 1u; }",
    "    ax[k] = s; k = k + 1u;",
    "  }",
    "}"
  ].join("\n");

  function WebGpuTrainer(opts) {
    opts = opts || {};
    this.D = opts.D || 8;
    this.HID = opts.HID || 16;
    this.rank = opts.rank || 2;
    this.alpha = opts.alpha != null ? opts.alpha : this.rank;
    this.scale = this.alpha / this.rank;
    this.lr = opts.lr || 0.05;
    this.stepCount = 0;
    this.gpu = false;
    /* One adapter: y_hat = scale * B(Ax), A is rank x D, B is HID x rank. Target is a linear map. */
    this.A = new Float32Array(this.rank * this.D);
    this.B = new Float32Array(this.HID * this.rank);
    this.mA = new Float32Array(this.A.length);
    this.vA = new Float32Array(this.A.length);
    this.mB = new Float32Array(this.B.length);
    this.vB = new Float32Array(this.B.length);
    var i, s = 1 / Math.sqrt(this.D);
    for (i = 0; i < this.A.length; i++) this.A[i] = (Math.random() * 2 - 1) * s;
  }

  WebGpuTrainer.prototype.init = function () {
    var self = this;
    if (!GPU || !GPU.hasWebGPU()) return Promise.resolve(self);
    return navigator.gpu.requestAdapter().then(function (adapter) {
      if (!adapter) return self;
      return adapter.requestDevice().then(function (device) {
        self.device = device;
        self.gpu = true;
        self.shader = TRAIN_WGSL;
        return self;
      });
    }).catch(function () { return self; });
  };

  WebGpuTrainer.prototype.forward = function (x) {
    var ax = new Float32Array(this.rank), y = new Float32Array(this.HID);
    var k, c, r, s;
    for (k = 0; k < this.rank; k++) {
      s = 0;
      for (c = 0; c < this.D; c++) s += this.A[k * this.D + c] * x[c];
      ax[k] = s;
    }
    for (r = 0; r < this.HID; r++) {
      s = 0;
      for (k = 0; k < this.rank; k++) s += this.B[r * this.rank + k] * ax[k];
      y[r] = this.scale * s;
    }
    return { ax: ax, y: y };
  };

  /* AdamW on A and B. Loss is mean squared error against target y. */
  WebGpuTrainer.prototype.step = function (x, target) {
    var fwd = this.forward(x);
    var y = fwd.y, ax = fwd.ax, rank = this.rank, D = this.D, HID = this.HID;
    var gY = new Float32Array(HID), r, k, c, loss = 0, gAx, gA, gB, i;
    for (r = 0; r < HID; r++) {
      gY[r] = (2 / HID) * (y[r] - target[r]);
      loss += (y[r] - target[r]) * (y[r] - target[r]);
    }
    loss /= HID;
    gAx = new Float32Array(rank);
    for (k = 0; k < rank; k++) {
      var s = 0;
      for (r = 0; r < HID; r++) s += this.B[r * rank + k] * gY[r] * this.scale;
      gAx[k] = s;
    }
    gA = new Float32Array(this.A.length);
    gB = new Float32Array(this.B.length);
    for (k = 0; k < rank; k++) for (c = 0; c < D; c++) gA[k * D + c] = gAx[k] * x[c];
    for (r = 0; r < HID; r++) for (k = 0; k < rank; k++) gB[r * rank + k] = this.scale * gY[r] * ax[k];
    this.stepCount++;
    this._adam(this.A, gA, this.mA, this.vA);
    this._adam(this.B, gB, this.mB, this.vB);
    this.lastLoss = loss;
    return loss;
  };

  WebGpuTrainer.prototype._adam = function (w, g, m, v) {
    var b1 = 0.9, b2 = 0.999, eps = 1e-8, lr = this.lr, i;
    var bc1 = 1 - Math.pow(b1, this.stepCount), bc2 = 1 - Math.pow(b2, this.stepCount);
    for (i = 0; i < w.length; i++) {
      m[i] = b1 * m[i] + (1 - b1) * g[i];
      v[i] = b2 * v[i] + (1 - b2) * g[i] * g[i];
      w[i] -= lr * ((m[i] / bc1) / (Math.sqrt(v[i] / bc2) + eps));
    }
  };

  /* A one-adapter cartridge a Roy3Model of this shape can attach (layer 0, f1 = HID x D). */
  WebGpuTrainer.prototype.exportTlora = function (spec) {
    spec = spec || {};
    return T3.buildTlora({
      rank: this.rank,
      alpha: this.alpha,
      VOCAB: spec.VOCAB || 32,
      CTX: spec.CTX || 32,
      D: this.D,
      L: spec.L || 1,
      H: spec.H || 1,
      HID: this.HID,
      adapters: [{ layer: 0, name: "f1", A: this.A, B: this.B }]
    });
  };

  var API = { WebGpuTrainer: WebGpuTrainer, TRAIN_WGSL: TRAIN_WGSL };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynWebGpuTrain = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
