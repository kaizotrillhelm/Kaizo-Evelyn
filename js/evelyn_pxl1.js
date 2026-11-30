/* evelyn_pxl1.js - TinyPxl1Model: a one-step, no-VAE, no-guidance pixel sprite generator for Play Mode.
   Plain ES5, zero dependencies (file:// and Node). Optional: evelyn_hier_paint.js for the procedural fallback.

   What it is (a tiny take on the HiT idea, "group, think coarse, ungroup with a skip"):
     1 NFE   one forward pass from noise to the picture (no sampling loop)
     CFG = 1 one conditional pass (no classifier-free guidance, so no second pass)
     0 VAE   it draws RGBA pixels directly, 32x32 or 64x64 (alpha = the cut-out of the sprite)
     HiT     noise -> patch tokens (D) -> GROUP g x g neighbouring tokens into compact group tokens (Dg)
             -> one attention + MLP block on the few group tokens -> UNGROUP back to the patch tokens
             and ADD the group result to the original fine tokens (skip connection) -> pixels.
   Weights: a PXL1 blob (see HEADER below; written by tools/train_pxl1.py or toArrayBuffer()), about 40 K
   floats for the default shape. With no blob loaded, generate() uses a procedural fallback so smoke
   tests and the Play Studio always show something (the fallback is NOT the model).

   HEADER (16 bytes, little endian): "PXL1", u8 version=1, u8 size, u8 patch, u8 group, u8 D, u8 Dg,
   u8 heads, u8 ncls, u16 hidden, u16 0, then float32 tensors in the order of tensorSpec():
     patchW[pin,D] patchB[D] pos[T,D] groupW[g*g*D,Dg] groupB[Dg] cls[ncls,Dg]
     Wq Wk Wv Wo [Dg,Dg] (Wq Wk Wv without bias) bo[Dg] W1[Dg,hidden] b1[hidden] W2[hidden,Dg] b2[Dg]
     ungW[Dg,g*g*D] ungB[g*g*D] outW[D,pin] outB[pin]       (matrices are [in,out], row-major)
   pin = patch*patch*4. Token order is raster; a group is a g x g block of tokens, tokens inside it in
   (row, column) order. Normalisation is parameter-free RMS; GELU is the tanh form. */
(function (root) {
  "use strict";

  var VERSION = 1, HEADER_BYTES = 16;

  /* ---------- tiny deterministic PRNG (no Math.random) ---------- */
  function makeRng(seed) {
    var s = (seed | 0) ^ 0x9e3779b9; if (s === 0) s = 0x1234567;
    function u() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 16777216) / 16777216; }
    function g() {
      var a = u(), b = u();
      if (a < 1e-7) a = 1e-7;
      return Math.sqrt(-2 * Math.log(a)) * Math.cos(6.283185307179586 * b);
    }
    return { u: u, g: g };
  }

  function fixedNoise(seed, size) {
    var r = makeRng(seed), out = new Float32Array(size * size * 4), i;
    for (i = 0; i < out.length; i++) out[i] = r.g();
    return out;
  }

  /* ---------- shape and tensor table ---------- */
  function shapeOf(cfg) {
    cfg = cfg || {};
    var s = {
      size: cfg.size || 32, patch: cfg.patch || 4, group: cfg.group || 2,
      D: cfg.D || 24, Dg: cfg.Dg || 32, heads: cfg.heads || 2, ncls: cfg.ncls || 8, hidden: cfg.hidden || 64
    };
    if (s.size !== 32 && s.size !== 64) throw new Error("PXL1: size must be 32 or 64");
    if (s.size % s.patch) throw new Error("PXL1: size must be a multiple of patch");
    s.grid = s.size / s.patch;
    if (s.grid % s.group) throw new Error("PXL1: the token grid (" + s.grid + ") must be a multiple of group");
    if (s.Dg % s.heads) throw new Error("PXL1: Dg must be a multiple of heads");
    if (s.D > 255 || s.Dg > 255 || s.ncls > 255 || s.hidden > 65535) throw new Error("PXL1: a dimension does not fit the header");
    s.T = s.grid * s.grid; s.groupGrid = s.grid / s.group; s.G = s.groupGrid * s.groupGrid;
    s.pin = s.patch * s.patch * 4; s.gin = s.group * s.group * s.D;
    return s;
  }

  function tensorSpec(s) {
    return [
      ["patchW", s.pin * s.D], ["patchB", s.D], ["pos", s.T * s.D],
      ["groupW", s.gin * s.Dg], ["groupB", s.Dg], ["cls", s.ncls * s.Dg],
      ["Wq", s.Dg * s.Dg], ["Wk", s.Dg * s.Dg], ["Wv", s.Dg * s.Dg], ["Wo", s.Dg * s.Dg], ["bo", s.Dg],
      ["W1", s.Dg * s.hidden], ["b1", s.hidden], ["W2", s.hidden * s.Dg], ["b2", s.Dg],
      ["ungW", s.Dg * s.gin], ["ungB", s.gin], ["outW", s.D * s.pin], ["outB", s.pin]
    ];
  }
  function paramCount(s) {
    var spec = tensorSpec(s), n = 0, i;
    for (i = 0; i < spec.length; i++) n += spec[i][1];
    return n;
  }
  function fileBytes(s) { return HEADER_BYTES + 4 * paramCount(s); }

  /* ---------- math helpers ---------- */
  /* y[yo..yo+nout) = x[xo..xo+nin) . W[nin,nout] (+ b) */
  function linear(x, xo, W, nin, nout, b, y, yo) {
    var j, i, acc, xv;
    for (j = 0; j < nout; j++) y[yo + j] = b ? b[j] : 0;
    for (i = 0; i < nin; i++) {
      xv = x[xo + i];
      if (xv === 0) continue;
      var wo = i * nout;
      for (j = 0; j < nout; j++) y[yo + j] += xv * W[wo + j];
    }
    return y;
  }
  function rmsRows(src, rows, dim, dst) {
    var r, d, ss, sc, o;
    for (r = 0; r < rows; r++) {
      o = r * dim; ss = 0;
      for (d = 0; d < dim; d++) ss += src[o + d] * src[o + d];
      sc = 1 / Math.sqrt(ss / dim + 1e-5);
      for (d = 0; d < dim; d++) dst[o + d] = src[o + d] * sc;
    }
  }
  function gelu(x) { return 0.5 * x * (1 + Math.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x))); }
  function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }

  /* ---------- procedural fallback (smoke tests; not the model) ---------- */
  function getHier() {
    if (root && root.EvelynHierPaint) return root.EvelynHierPaint;
    try {
      if (typeof require === "function" && typeof module !== "undefined") return require("./evelyn_hier_paint.js");
    } catch (e) { /* the fallback below needs nothing */ }
    return null;
  }
  function hsv(h, s, v) {
    h = h - Math.floor(h);
    var i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    var m = i % 6;
    return m === 0 ? [v, t, p] : m === 1 ? [q, v, p] : m === 2 ? [p, v, t] : m === 3 ? [p, q, v] : m === 4 ? [t, p, v] : [v, p, q];
  }
  function proceduralSprite(size, cls, seed) {
    var rng = makeRng((seed | 0) * 7919 + (cls | 0) * 104729 + 17), hue = ((cls | 0) * 0.137 + rng.u() * 0.08) % 1;
    var H = getHier(), i;
    if (H && H.SCENES && H.SCENES.sprite) {
      try {
        var regs = H.SCENES.sprite(), cb = hsv(hue, 0.65, 0.95), ch = hsv(hue, 0.6, 0.97), cl = hsv(hue, 0.22, 1.0);
        for (i = 0; i < regs.length; i++) {
          if (regs[i].name === "body" || regs[i].name === "earL" || regs[i].name === "earR") regs[i].color = cb;
          else if (regs[i].name === "head") regs[i].color = ch;
          else if (regs[i].name === "belly") regs[i].color = cl;
        }
        return H.paint(size, size, { regions: regs, seed: (seed | 0) + (cls | 0) * 31, coarse: 2, smooth: 0.4 });
      } catch (e) { /* fall through to the blob */ }
    }
    /* blob: a left-right symmetric round creature, alpha 0 outside */
    var out = new Uint8Array(size * size * 4), c = hsv(hue, 0.65, 0.95), x, y, u, v, dx, dy, d, w = 0.9 + rng.u() * 0.3, hh = 0.8 + rng.u() * 0.3, o, shade;
    for (y = 0; y < size; y++) {
      for (x = 0; x < size; x++) {
        u = (x + 0.5) / size - 0.5; v = (y + 0.5) / size - 0.55;
        dx = u / (0.34 * w); dy = v / (0.34 * hh); d = dx * dx + dy * dy;
        o = (y * size + x) * 4;
        if (d <= 1) {
          shade = 0.65 + 0.35 * Math.sqrt(1 - d) * (1 - 0.4 * (v + 0.3));
          out[o] = Math.round(Math.min(1, c[0] * shade) * 255);
          out[o + 1] = Math.round(Math.min(1, c[1] * shade) * 255);
          out[o + 2] = Math.round(Math.min(1, c[2] * shade) * 255);
          out[o + 3] = 255;
          if (Math.abs(Math.abs(u) - 0.1) < 0.025 && Math.abs(v + 0.05) < 0.035) { out[o] = 20; out[o + 1] = 20; out[o + 2] = 30; }
        }
      }
    }
    return out;
  }

  /* ---------- the model ---------- */
  function TinyPxl1Model(cfg) {
    this.shape = shapeOf(cfg);
    this.t = null;
    this.loaded = false;
    this.source = "none";
  }

  function sliceTensors(s, readFloat) {
    var spec = tensorSpec(s), t = {}, i, j, arr, k = 0;
    for (i = 0; i < spec.length; i++) {
      arr = new Float32Array(spec[i][1]);
      for (j = 0; j < arr.length; j++) arr[j] = readFloat(k++);
      t[spec[i][0]] = arr;
    }
    return t;
  }

  TinyPxl1Model.prototype.loadFromArrayBuffer = function (buf) {
    var dv = new DataView(buf);
    if (buf.byteLength < HEADER_BYTES) throw new Error("PXL1: file too short");
    if (dv.getUint8(0) !== 0x50 || dv.getUint8(1) !== 0x58 || dv.getUint8(2) !== 0x4c || dv.getUint8(3) !== 0x31) throw new Error("PXL1: bad magic");
    if (dv.getUint8(4) !== VERSION) throw new Error("PXL1: unsupported version " + dv.getUint8(4));
    var s = shapeOf({
      size: dv.getUint8(5), patch: dv.getUint8(6), group: dv.getUint8(7), D: dv.getUint8(8), Dg: dv.getUint8(9),
      heads: dv.getUint8(10), ncls: dv.getUint8(11), hidden: dv.getUint16(12, true)
    });
    if (buf.byteLength !== fileBytes(s)) throw new Error("PXL1: size " + buf.byteLength + " does not match the header (expected " + fileBytes(s) + ")");
    this.shape = s;
    this.t = sliceTensors(s, function (k) { return dv.getFloat32(HEADER_BYTES + 4 * k, true); });
    this.loaded = true; this.source = "blob";
    return { size: s.size, patch: s.patch, group: s.group, D: s.D, Dg: s.Dg, ncls: s.ncls, params: paramCount(s) };
  };

  TinyPxl1Model.prototype.toArrayBuffer = function () {
    if (!this.t) throw new Error("PXL1: no weights to write");
    var s = this.shape, buf = new ArrayBuffer(fileBytes(s)), dv = new DataView(buf), spec = tensorSpec(s), i, j, k = 0, a;
    dv.setUint8(0, 0x50); dv.setUint8(1, 0x58); dv.setUint8(2, 0x4c); dv.setUint8(3, 0x31);
    dv.setUint8(4, VERSION); dv.setUint8(5, s.size); dv.setUint8(6, s.patch); dv.setUint8(7, s.group);
    dv.setUint8(8, s.D); dv.setUint8(9, s.Dg); dv.setUint8(10, s.heads); dv.setUint8(11, s.ncls);
    dv.setUint16(12, s.hidden, true); dv.setUint16(14, 0, true);
    for (i = 0; i < spec.length; i++) {
      a = this.t[spec[i][0]];
      for (j = 0; j < a.length; j++) { dv.setFloat32(HEADER_BYTES + 4 * k, a[j], true); k++; }
    }
    return buf;
  };

  /* Random weights of the right shape (structure and smoke tests only; the picture is meaningless). */
  TinyPxl1Model.prototype.randomInit = function (seed) {
    var s = this.shape, r = makeRng(seed === undefined ? 1 : seed), spec = tensorSpec(s), i, j, a, std, nm, t = {};
    for (i = 0; i < spec.length; i++) {
      nm = spec[i][0]; a = new Float32Array(spec[i][1]);
      if (nm === "patchW") std = 1 / Math.sqrt(s.pin);
      else if (nm === "groupW") std = 1 / Math.sqrt(s.gin);
      else if (nm === "Wq" || nm === "Wk" || nm === "Wv") std = 1 / Math.sqrt(s.Dg);
      else if (nm === "Wo" || nm === "W2" || nm === "ungW") std = 0.5 / Math.sqrt(nm === "W2" ? s.hidden : s.Dg);
      else if (nm === "W1") std = 1 / Math.sqrt(s.Dg);
      else if (nm === "outW") std = 1 / Math.sqrt(s.D);
      else if (nm === "pos" || nm === "cls") std = 0.02;
      else std = 0;
      if (std > 0) for (j = 0; j < a.length; j++) a[j] = r.g() * std;
      t[nm] = a;
    }
    this.t = t; this.loaded = true; this.source = "random";
    return this;
  };

  /* One forward pass. noise: Float32Array(size*size*4); returns Float32Array(size*size*4) in [0,1]. */
  TinyPxl1Model.prototype.forward = function (noise, cls) {
    if (!this.loaded) throw new Error("PXL1: no weights loaded");
    var s = this.shape, t = this.t, size = s.size, p = s.patch, g = s.group, grid = s.grid, gg = s.groupGrid;
    var T = s.T, D = s.D, Dg = s.Dg, G = s.G, heads = s.heads, dh = Dg / heads, pin = s.pin, gin = s.gin, hidden = s.hidden;
    var ty, tx, py, px, c, a, b, d, i, j, h, o;
    if (!noise || noise.length < size * size * 4) throw new Error("PXL1: noise must hold size*size*4 values");
    cls = ((cls | 0) % s.ncls + s.ncls) % s.ncls;

    /* patch tokens (fine tokens) */
    var tok = new Float32Array(T * D), pv = new Float32Array(pin), idx;
    for (ty = 0; ty < grid; ty++) {
      for (tx = 0; tx < grid; tx++) {
        for (py = 0; py < p; py++) {
          for (px = 0; px < p; px++) {
            o = ((ty * p + py) * size + (tx * p + px)) * 4;
            for (c = 0; c < 4; c++) pv[(py * p + px) * 4 + c] = noise[o + c];
          }
        }
        idx = ty * grid + tx;
        linear(pv, 0, t.patchW, pin, D, t.patchB, tok, idx * D);
        for (d = 0; d < D; d++) tok[idx * D + d] += t.pos[idx * D + d];
      }
    }

    /* GROUP: g x g tokens -> one compact token, plus the class embedding */
    var xg = new Float32Array(G * Dg), gv = new Float32Array(gin), gy, gx, gi, ti;
    for (gy = 0; gy < gg; gy++) {
      for (gx = 0; gx < gg; gx++) {
        for (a = 0; a < g; a++) {
          for (b = 0; b < g; b++) {
            ti = (gy * g + a) * grid + (gx * g + b);
            for (d = 0; d < D; d++) gv[(a * g + b) * D + d] = tok[ti * D + d];
          }
        }
        gi = gy * gg + gx;
        linear(gv, 0, t.groupW, gin, Dg, t.groupB, xg, gi * Dg);
        for (d = 0; d < Dg; d++) xg[gi * Dg + d] += t.cls[cls * Dg + d];
      }
    }

    /* one transformer block on the G group tokens */
    var hn = new Float32Array(G * Dg), q = new Float32Array(G * Dg), k = new Float32Array(G * Dg), v = new Float32Array(G * Dg);
    var att = new Float32Array(G * Dg), sc = new Float32Array(G), ao = new Float32Array(Dg), m, mx, sum, scale = 1 / Math.sqrt(dh);
    rmsRows(xg, G, Dg, hn);
    for (i = 0; i < G; i++) {
      linear(hn, i * Dg, t.Wq, Dg, Dg, null, q, i * Dg);
      linear(hn, i * Dg, t.Wk, Dg, Dg, null, k, i * Dg);
      linear(hn, i * Dg, t.Wv, Dg, Dg, null, v, i * Dg);
    }
    for (h = 0; h < heads; h++) {
      for (i = 0; i < G; i++) {
        mx = -1e30;
        for (j = 0; j < G; j++) {
          sum = 0;
          for (d = 0; d < dh; d++) sum += q[i * Dg + h * dh + d] * k[j * Dg + h * dh + d];
          sc[j] = sum * scale; if (sc[j] > mx) mx = sc[j];
        }
        sum = 0;
        for (j = 0; j < G; j++) { sc[j] = Math.exp(sc[j] - mx); sum += sc[j]; }
        for (d = 0; d < dh; d++) att[i * Dg + h * dh + d] = 0;
        for (j = 0; j < G; j++) {
          m = sc[j] / sum;
          for (d = 0; d < dh; d++) att[i * Dg + h * dh + d] += m * v[j * Dg + h * dh + d];
        }
      }
    }
    for (i = 0; i < G; i++) {
      linear(att, i * Dg, t.Wo, Dg, Dg, t.bo, ao, 0);
      for (d = 0; d < Dg; d++) xg[i * Dg + d] += ao[d];
    }
    rmsRows(xg, G, Dg, hn);
    var hid = new Float32Array(hidden), mo = new Float32Array(Dg);
    for (i = 0; i < G; i++) {
      linear(hn, i * Dg, t.W1, Dg, hidden, t.b1, hid, 0);
      for (j = 0; j < hidden; j++) hid[j] = gelu(hid[j]);
      linear(hid, 0, t.W2, hidden, Dg, t.b2, mo, 0);
      for (d = 0; d < Dg; d++) xg[i * Dg + d] += mo[d];
    }

    /* UNGROUP + skip: the group result is added back onto the fine tokens */
    var up = new Float32Array(gin);
    for (gy = 0; gy < gg; gy++) {
      for (gx = 0; gx < gg; gx++) {
        gi = gy * gg + gx;
        linear(xg, gi * Dg, t.ungW, Dg, gin, t.ungB, up, 0);
        for (a = 0; a < g; a++) {
          for (b = 0; b < g; b++) {
            ti = (gy * g + a) * grid + (gx * g + b);
            for (d = 0; d < D; d++) tok[ti * D + d] += up[(a * g + b) * D + d];
          }
        }
      }
    }

    /* tokens -> pixels */
    var out = new Float32Array(size * size * 4), pr = new Float32Array(pin);
    for (ty = 0; ty < grid; ty++) {
      for (tx = 0; tx < grid; tx++) {
        linear(tok, (ty * grid + tx) * D, t.outW, D, pin, t.outB, pr, 0);
        for (py = 0; py < p; py++) {
          for (px = 0; px < p; px++) {
            o = ((ty * p + py) * size + (tx * p + px)) * 4;
            for (c = 0; c < 4; c++) out[o + c] = sigmoid(pr[(py * p + px) * 4 + c]);
          }
        }
      }
    }
    return out;
  };

  /* A sprite as Uint8Array(size*size*4). Without weights: the procedural fallback. */
  TinyPxl1Model.prototype.generate = function (cls, seed) {
    var s = this.shape, i, f, out;
    if (!this.loaded) return proceduralSprite(s.size, cls, seed === undefined ? 1 : seed);
    f = this.forward(fixedNoise(seed === undefined ? 1 : seed, s.size), cls);
    out = new Uint8Array(f.length);
    for (i = 0; i < f.length; i++) out[i] = Math.round(Math.max(0, Math.min(1, f[i])) * 255);
    return out;
  };

  /* Held-out MSE on fixed noise, the same number tools/train_pxl1.py prints.
     examples: [{ cls, seed, target: Uint8Array|Uint8ClampedArray(size*size*4) }] */
  TinyPxl1Model.prototype.heldOutMse = function (examples) {
    var tot = 0, n = 0, e, f, i, d;
    for (e = 0; e < examples.length; e++) {
      f = this.forward(fixedNoise(examples[e].seed, this.shape.size), examples[e].cls);
      for (i = 0; i < f.length; i++) { d = f[i] - examples[e].target[i] / 255; tot += d * d; n++; }
    }
    return n ? tot / n : 0;
  };

  TinyPxl1Model.prototype.info = function () {
    var s = this.shape;
    return { loaded: this.loaded, source: this.source, size: s.size, patch: s.patch, group: s.group, tokens: s.T, groupTokens: s.G,
      D: s.D, Dg: s.Dg, heads: s.heads, ncls: s.ncls, params: paramCount(s), bytes: fileBytes(s), nfe: 1, cfg: 1, vae: 0 };
  };

  /* Draw RGBA bytes on a canvas, scaled up with hard pixels (browser only). */
  function drawToCanvas(canvas, rgba, size, scale) {
    scale = scale || 4;
    var tmp = document.createElement("canvas"), tctx, img, i;
    tmp.width = size; tmp.height = size; tctx = tmp.getContext("2d"); img = tctx.createImageData(size, size);
    for (i = 0; i < rgba.length; i++) img.data[i] = rgba[i];
    tctx.putImageData(img, 0, 0);
    canvas.width = size * scale; canvas.height = size * scale;
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  var API = {
    VERSION: VERSION, HEADER_BYTES: HEADER_BYTES,
    TinyPxl1Model: TinyPxl1Model, shapeOf: shapeOf, tensorSpec: tensorSpec, paramCount: paramCount, fileBytes: fileBytes,
    fixedNoise: fixedNoise, proceduralSprite: proceduralSprite, drawToCanvas: drawToCanvas, makeRng: makeRng
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPxl1 = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
