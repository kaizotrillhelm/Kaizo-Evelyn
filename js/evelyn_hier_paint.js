/* evelyn_hier_paint.js - EvelynHierPaint: a zero-weight, 3-pass hierarchical procedural painter.
   Idea source: HiT (hierarchical token grouping: work coarse, refine only where it matters, skip-connect
   the fine detail back). Written fresh with plain arithmetic; there are NO weights, no model, no network.
   Plain ES5, zero dependencies except evelyn_pbr_math.js (Kelvin lighting + cavity AO). file:// and Node.

   Pass 1  coarse semantic regions: the picture is cut into coarse cells; each cell takes the label of the
           region (sky, sea, face, ...) under it. A cell whose samples or neighbours disagree is a
           boundary cell and is re-resolved per pixel (the "skip" fine path); every other cell is filled
           from the coarse label with no per-pixel shape test.
   Pass 2  EvelynPbrMath: a relief image goes through generateMaps (normal + multi-scale cavity AO +
           roughness); then Kelvin key light (kelvinToRgb), cool hemisphere fill, AO and a soft highlight.
   Pass 3  boundary cut-edge skip: pixels on a region boundary are skipped by the smoothing (they stay
           crisp and get a thin ink line); interior pixels are smoothed only against their own region.

   Output: Uint8Array(w*h*4) RGBA, row 0 = top, usable for ImageData / canvas or THREE.DataTexture.
   Same inputs, same seed, same bytes (deterministic). */
(function (root) {
  "use strict";

  var Pbr = null;
  try {
    if (typeof require === "function" && typeof module !== "undefined" && module.exports) Pbr = require("./evelyn_pbr_math.js");
  } catch (e) { Pbr = null; }
  function pbr() {
    var p = Pbr || root.EvelynPbrMath;
    if (!p || typeof p.generateMaps !== "function") throw new Error("EvelynHierPaint needs evelyn_pbr_math.js loaded first");
    return p;
  }

  /* ---------- small deterministic noise (integer hash, no Math.random) ---------- */
  function imul(a, b) {
    if (Math.imul) return Math.imul(a, b);
    var ah = (a >>> 16) & 0xffff, al = a & 0xffff, bh = (b >>> 16) & 0xffff, bl = b & 0xffff;
    return ((al * bl) + (((ah * bl + al * bh) << 16) >>> 0) | 0);
  }
  function hash2(ix, iy, seed) {
    var h = imul(ix | 0, 374761393) ^ imul(iy | 0, 668265263) ^ imul(seed | 0, 362437);
    h = imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function vnoise(x, y, seed) {
    var x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
    var a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed), c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
    var top = a + (b - a) * fx, bot = c + (d - c) * fx;
    return top + (bot - top) * fy;
  }
  function fbm(x, y, seed, oct) {
    var sum = 0, amp = 0.5, tot = 0, i;
    for (i = 0; i < oct; i++) {
      sum += vnoise(x, y, seed + i * 31) * amp;
      tot += amp; amp *= 0.5; x *= 2; y *= 2;
    }
    return sum / tot;
  }
  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  /* ---------- regions ----------
     kind: "full" | "ellipse" (cx,cy,rx,ry) | "rect" (cx,cy,rx,ry half sizes) | "horizon" (cy, amp, freq: everything below the wavy line)
     Coordinates are 0..1 across the picture, v = 0 at the top.
     color [r,g,b] 0..1; height base relief; dome extra relief across an ellipse or rect; bump noise relief;
     rough 0..1; noise colour grain; freq grain size; emit 0..1 (self-lit); alpha 0..1 (0 = transparent). */
  function R(name, kind, p) {
    var o = { name: name, kind: kind, cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, amp: 0, freq: 6, color: [0.5, 0.5, 0.5],
      height: 0.2, dome: 0, bump: 0.04, rough: 0.6, noise: 0.05, grain: 18, emit: 0, alpha: 1 };
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) o[k] = p[k];
    return o;
  }

  var SCENES = {
    island: function () {
      return [
        R("sky", "full", { color: [0.53, 0.72, 0.87], height: 0.0, bump: 0.0, rough: 1, noise: 0.03, grain: 5 }),
        R("sun", "ellipse", { cx: 0.8, cy: 0.18, rx: 0.07, ry: 0.07, color: [1.0, 0.93, 0.62], height: 0.05, emit: 0.85, bump: 0, noise: 0.02 }),
        R("sea", "horizon", { cy: 0.62, amp: 0.012, freq: 18, color: [0.1, 0.34, 0.55], height: 0.08, bump: 0.05, rough: 0.2, noise: 0.07, grain: 26 }),
        R("beach", "ellipse", { cx: 0.5, cy: 0.69, rx: 0.4, ry: 0.15, color: [0.86, 0.78, 0.55], height: 0.22, dome: 0.12, rough: 0.9 }),
        R("land", "ellipse", { cx: 0.5, cy: 0.67, rx: 0.33, ry: 0.12, color: [0.3, 0.55, 0.25], height: 0.3, dome: 0.2, bump: 0.08, rough: 0.85, noise: 0.1, grain: 24 }),
        R("trunk", "rect", { cx: 0.5, cy: 0.56, rx: 0.018, ry: 0.1, color: [0.45, 0.3, 0.17], height: 0.45, dome: 0.1, rough: 0.9 }),
        R("crown", "ellipse", { cx: 0.5, cy: 0.42, rx: 0.12, ry: 0.1, color: [0.17, 0.42, 0.2], height: 0.5, dome: 0.5, bump: 0.12, rough: 0.8, noise: 0.12, grain: 30 })
      ];
    },
    sprite: function () {
      return [
        R("background", "full", { color: [0.9, 0.93, 0.97], height: 0, bump: 0, alpha: 0, noise: 0 }),
        R("earL", "ellipse", { cx: 0.3, cy: 0.18, rx: 0.08, ry: 0.12, color: [0.93, 0.55, 0.22], height: 0.3, dome: 0.3 }),
        R("earR", "ellipse", { cx: 0.7, cy: 0.18, rx: 0.08, ry: 0.12, color: [0.93, 0.55, 0.22], height: 0.3, dome: 0.3 }),
        R("body", "ellipse", { cx: 0.5, cy: 0.66, rx: 0.28, ry: 0.27, color: [0.96, 0.6, 0.25], height: 0.3, dome: 0.5, rough: 0.8 }),
        R("belly", "ellipse", { cx: 0.5, cy: 0.72, rx: 0.16, ry: 0.15, color: [1.0, 0.9, 0.7], height: 0.4, dome: 0.3, rough: 0.9 }),
        R("head", "ellipse", { cx: 0.5, cy: 0.38, rx: 0.23, ry: 0.2, color: [0.97, 0.63, 0.28], height: 0.45, dome: 0.5, rough: 0.7 }),
        R("eyeL", "ellipse", { cx: 0.41, cy: 0.37, rx: 0.035, ry: 0.045, color: [0.08, 0.08, 0.12], height: 0.7, dome: 0.1, rough: 0.2, noise: 0 }),
        R("eyeR", "ellipse", { cx: 0.59, cy: 0.37, rx: 0.035, ry: 0.045, color: [0.08, 0.08, 0.12], height: 0.7, dome: 0.1, rough: 0.2, noise: 0 }),
        R("nose", "ellipse", { cx: 0.5, cy: 0.46, rx: 0.03, ry: 0.02, color: [0.35, 0.15, 0.15], height: 0.7, dome: 0.1, rough: 0.3, noise: 0 })
      ];
    },
    portrait: function () {
      return [
        R("backdrop", "full", { color: [0.32, 0.4, 0.55], height: 0, bump: 0.02, rough: 1, noise: 0.05, grain: 6 }),
        R("shoulders", "ellipse", { cx: 0.5, cy: 1.0, rx: 0.42, ry: 0.3, color: [0.55, 0.22, 0.25], height: 0.2, dome: 0.3, rough: 0.9, noise: 0.08 }),
        R("neck", "rect", { cx: 0.5, cy: 0.72, rx: 0.07, ry: 0.12, color: [0.86, 0.67, 0.55], height: 0.28, dome: 0.1, rough: 0.6 }),
        R("hair", "ellipse", { cx: 0.5, cy: 0.38, rx: 0.27, ry: 0.28, color: [0.2, 0.12, 0.08], height: 0.4, dome: 0.4, bump: 0.1, rough: 0.5, noise: 0.12, grain: 34 }),
        R("face", "ellipse", { cx: 0.5, cy: 0.45, rx: 0.19, ry: 0.24, color: [0.92, 0.74, 0.62], height: 0.5, dome: 0.5, rough: 0.55, noise: 0.03 }),
        R("eyeL", "ellipse", { cx: 0.42, cy: 0.42, rx: 0.03, ry: 0.018, color: [0.1, 0.07, 0.06], height: 0.65, dome: 0.1, noise: 0 }),
        R("eyeR", "ellipse", { cx: 0.58, cy: 0.42, rx: 0.03, ry: 0.018, color: [0.1, 0.07, 0.06], height: 0.65, dome: 0.1, noise: 0 }),
        R("mouth", "ellipse", { cx: 0.5, cy: 0.56, rx: 0.045, ry: 0.014, color: [0.62, 0.22, 0.25], height: 0.6, dome: 0.1, rough: 0.3, noise: 0 })
      ];
    }
  };

  function listScenes() { var o = [], k; for (k in SCENES) o.push(k); return o; }

  var LIGHTS = {
    topLeft: [-0.45, -0.55, 0.70],
    topRight: [0.45, -0.55, 0.70],
    front: [0, -0.2, 1.0],
    side: [-0.9, 0, 0.45]
  };
  function listLights() { var o = [], k; for (k in LIGHTS) o.push(k); return o; }

  /* ---------- shape tests ---------- */
  function inside(rg, u, v) {
    var dx, dy;
    if (rg.kind === "full") return true;
    if (rg.kind === "ellipse") { dx = (u - rg.cx) / rg.rx; dy = (v - rg.cy) / rg.ry; return dx * dx + dy * dy <= 1; }
    if (rg.kind === "rect") { return Math.abs(u - rg.cx) <= rg.rx && Math.abs(v - rg.cy) <= rg.ry; }
    if (rg.kind === "horizon") { return v >= rg.cy + rg.amp * Math.sin(u * rg.freq); }
    return false;
  }
  /* 0..1 dome profile across the region (1 at the centre). Only the region that owns the pixel is asked. */
  function profile(rg, u, v) {
    var dx, dy, d2, m;
    if (rg.kind === "ellipse") { dx = (u - rg.cx) / rg.rx; dy = (v - rg.cy) / rg.ry; d2 = dx * dx + dy * dy; return d2 >= 1 ? 0 : Math.sqrt(1 - d2); }
    if (rg.kind === "rect") {
      dx = Math.abs(u - rg.cx) / rg.rx; dy = Math.abs(v - rg.cy) / rg.ry; m = Math.max(dx, dy);
      return m >= 1 ? 0 : Math.sqrt(1 - m * m);
    }
    return 0;
  }
  function regionAt(regions, u, v) {
    for (var i = regions.length - 1; i >= 0; i--) if (inside(regions[i], u, v)) return i;
    return 0;
  }

  /* ---------- the painter ---------- */
  function resolveRegions(opts) {
    if (opts.regions && opts.regions.length) {
      var out = [], i;
      for (i = 0; i < opts.regions.length; i++) out.push(R(opts.regions[i].name || ("r" + i), opts.regions[i].kind || "full", opts.regions[i]));
      return out;
    }
    var name = opts.scene || "island";
    if (!SCENES[name]) throw new Error("EvelynHierPaint: unknown scene '" + name + "' (try: " + listScenes().join(", ") + ")");
    return SCENES[name]();
  }

  function kelvinOf(k) {
    var P = pbr(), kk = k, i, list;
    if (typeof k === "string") {
      list = P.KELVIN; kk = 5500;
      for (i = 0; i < list.length; i++) if (list[i].name.toLowerCase() === k.toLowerCase()) kk = list[i].k;
    }
    if (typeof kk !== "number" || !isFinite(kk)) kk = 5500;
    return P.kelvinToRgb(kk);
  }

  /* opts: scene | regions, seed, coarse (cell px), warp, kelvin (name or K), light (name or [x,y,z]),
           relief, ambient, shine, edge (ink 0..1), smooth (interior smoothing 0..1), exposure */
  function paintDetailed(w, h, opts) {
    opts = opts || {};
    w = Math.max(2, w | 0); h = Math.max(2, h | 0);
    var P = pbr();
    var n = w * h, seed = opts.seed === undefined ? 1 : (opts.seed | 0);
    var regions = resolveRegions(opts);
    var warp = opts.warp === undefined ? 0.015 : opts.warp;
    var cs = opts.coarse || Math.max(2, Math.round(Math.min(w, h) / 16));
    var cw = Math.ceil(w / cs), ch = Math.ceil(h / cs);
    var x, y, i, cx, cy, k;

    function labelAtUV(u, v) {
      var uu = u + (fbm(u * 7, v * 7, seed + 901, 2) - 0.5) * warp;
      var vv = v + (fbm(u * 7 + 19, v * 7 + 7, seed + 902, 2) - 0.5) * warp;
      return regionAt(regions, uu, vv);
    }

    /* PASS 1: coarse semantic regions */
    var cellLab = new Uint8Array(cw * ch), cellMixed = new Uint8Array(cw * ch);
    var off = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]], s, lab0, lab1, mixed;
    for (cy = 0; cy < ch; cy++) {
      for (cx = 0; cx < cw; cx++) {
        lab0 = -1; mixed = 0;
        for (s = 0; s < off.length; s++) {
          lab1 = labelAtUV(((cx + off[s][0]) * cs) / w, ((cy + off[s][1]) * cs) / h);
          if (s === 0) cellLab[cy * cw + cx] = lab1;
          if (lab0 < 0) lab0 = lab1; else if (lab1 !== lab0) mixed = 1;
        }
        cellMixed[cy * cw + cx] = mixed;
      }
    }
    var dx, dy, nx, ny, boundaryCells = 0, coarseCells = 0;
    for (cy = 0; cy < ch; cy++) {
      for (cx = 0; cx < cw; cx++) {
        if (!cellMixed[cy * cw + cx]) {
          for (dy = -1; dy <= 1 && !cellMixed[cy * cw + cx]; dy++) {
            for (dx = -1; dx <= 1; dx++) {
              nx = cx + dx; ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
              if (cellLab[ny * cw + nx] !== cellLab[cy * cw + cx]) { cellMixed[cy * cw + cx] = 1; break; }
            }
          }
        }
        if (cellMixed[cy * cw + cx]) boundaryCells++; else coarseCells++;
      }
    }

    /* fine labels: coarse fill inside uniform cells, per-pixel resolve only in boundary cells */
    var label = new Uint8Array(n), height = new Float32Array(n), albedo = new Float32Array(n * 3);
    var rgn, u, v, base, prof, bump, g, nz, resolved = 0;
    for (y = 0; y < h; y++) {
      cy = (y / cs) | 0;
      for (x = 0; x < w; x++) {
        cx = (x / cs) | 0;
        u = (x + 0.5) / w; v = (y + 0.5) / h;
        if (cellMixed[cy * cw + cx]) { k = labelAtUV(u, v); resolved++; }
        else k = cellLab[cy * cw + cx];
        i = y * w + x;
        label[i] = k;
        rgn = regions[k];
        prof = rgn.dome ? profile(rgn, u, v) * rgn.dome : 0;
        bump = rgn.bump ? (fbm(u * rgn.grain, v * rgn.grain, seed + k * 13, 3) - 0.5) * 2 * rgn.bump : 0;
        height[i] = rgn.height + prof + bump;
        nz = rgn.noise ? (fbm(u * rgn.grain * 1.7 + 5, v * rgn.grain * 1.7 + 11, seed + k * 17 + 3, 2) - 0.5) * 2 * rgn.noise : 0;
        g = 1 + nz;
        albedo[i * 3] = clamp01(rgn.color[0] * g);
        albedo[i * 3 + 1] = clamp01(rgn.color[1] * g);
        albedo[i * 3 + 2] = clamp01(rgn.color[2] * g);
      }
    }

    /* PASS 2: EvelynPbrMath normals + cavity AO from a relief image, then Kelvin lighting */
    var relief = opts.relief === undefined ? 1.8 : opts.relief, hmin = 1e9, hmax = -1e9;
    for (i = 0; i < n; i++) { if (height[i] < hmin) hmin = height[i]; if (height[i] > hmax) hmax = height[i]; }
    var span = (hmax - hmin) || 1, reliefImg = new Uint8Array(n * 4), hv;
    for (i = 0; i < n; i++) {
      hv = Math.round(((height[i] - hmin) / span) * 255);
      reliefImg[i * 4] = hv; reliefImg[i * 4 + 1] = hv; reliefImg[i * 4 + 2] = hv; reliefImg[i * 4 + 3] = 255;
    }
    var maps = P.generateMaps(reliefImg, w, h, { delightStrength: 0, depthContrast: relief, detailMix: 0, roughnessBase: 0.5 });

    var key = kelvinOf(opts.kelvin === undefined ? "Daylight" : opts.kelvin);
    var lv = typeof opts.light === "string" ? (LIGHTS[opts.light] || LIGHTS.topLeft) : (opts.light || LIGHTS.topLeft);
    var ll = Math.sqrt(lv[0] * lv[0] + lv[1] * lv[1] + lv[2] * lv[2]) || 1, lx = lv[0] / ll, ly = lv[1] / ll, lz = lv[2] / ll;
    var hx = lx, hy = ly, hz = lz + 1, hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    hx /= hl; hy /= hl; hz /= hl;
    var amb = opts.ambient === undefined ? 0.38 : opts.ambient, shine = opts.shine === undefined ? 0.35 : opts.shine;
    var expo = opts.exposure === undefined ? 1.0 : opts.exposure;
    var lit = new Float32Array(n * 3), nxv, nyv, nzv, diff, hemi, ndh, spec, ao, rr, gg, bb, e, sh;
    for (i = 0; i < n; i++) {
      rgn = regions[label[i]];
      nxv = maps.normal[i * 3]; nyv = maps.normal[i * 3 + 1]; nzv = maps.normal[i * 3 + 2];
      diff = nxv * lx + nyv * ly + nzv * lz; if (diff < 0) diff = 0;
      diff = diff * 0.85 + 0.15 * (diff > 0 ? 1 : 0);
      hemi = 0.5 + 0.5 * (-nyv);                 /* image-up faces the sky */
      ao = maps.ao[i];
      ndh = nxv * hx + nyv * hy + nzv * hz; if (ndh < 0) ndh = 0;
      sh = 4 + (1 - rgn.rough) * 60;
      spec = Math.pow(ndh, sh) * shine * (1 - rgn.rough) * ao;
      rr = albedo[i * 3] * (key.r * diff + (0.45 + 0.1 * hemi) * amb * 1.3 * ao) + spec * key.r;
      gg = albedo[i * 3 + 1] * (key.g * diff + (0.55 + 0.1 * hemi) * amb * 1.3 * ao) + spec * key.g;
      bb = albedo[i * 3 + 2] * (key.b * diff + (0.75 + 0.1 * hemi) * amb * 1.3 * ao) + spec * key.b;
      e = rgn.emit;
      if (e > 0) { rr = rr * (1 - e) + albedo[i * 3] * e * 1.1; gg = gg * (1 - e) + albedo[i * 3 + 1] * e * 1.1; bb = bb * (1 - e) + albedo[i * 3 + 2] * e * 1.1; }
      lit[i * 3] = rr * expo; lit[i * 3 + 1] = gg * expo; lit[i * 3 + 2] = bb * expo;
    }

    /* PASS 3: boundary cut-edge skip */
    var edgeMask = new Uint8Array(n), boundaryPx = 0, l0, xx, yy;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x; l0 = label[i];
        if ((x > 0 && label[i - 1] !== l0) || (x < w - 1 && label[i + 1] !== l0) ||
            (y > 0 && label[i - w] !== l0) || (y < h - 1 && label[i + w] !== l0)) { edgeMask[i] = 1; boundaryPx++; }
      }
    }
    var sm = opts.smooth === undefined ? 0.6 : opts.smooth, edge = opts.edge === undefined ? 0.22 : opts.edge;
    var out = new Uint8Array(n * 4), sr, sg, sb, cnt, j, a, mr, mg, mb, wgt, skipped = 0;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x; l0 = label[i];
        rr = lit[i * 3]; gg = lit[i * 3 + 1]; bb = lit[i * 3 + 2];
        if (edgeMask[i]) {
          /* cut edge: skipped by the smoothing, kept crisp, thin ink line toward a dark tone of its own colour */
          skipped++;
          rr = rr * (1 - edge) + albedo[i * 3] * 0.35 * edge;
          gg = gg * (1 - edge) + albedo[i * 3 + 1] * 0.35 * edge;
          bb = bb * (1 - edge) + albedo[i * 3 + 2] * 0.35 * edge;
        } else if (sm > 0) {
          sr = rr; sg = gg; sb = bb; cnt = 1;
          for (yy = -1; yy <= 1; yy++) {
            for (xx = -1; xx <= 1; xx++) {
              if (!xx && !yy) continue;
              if (x + xx < 0 || x + xx >= w || y + yy < 0 || y + yy >= h) continue;
              j = (y + yy) * w + (x + xx);
              if (label[j] !== l0 || edgeMask[j]) continue;
              sr += lit[j * 3]; sg += lit[j * 3 + 1]; sb += lit[j * 3 + 2]; cnt++;
            }
          }
          mr = sr / cnt; mg = sg / cnt; mb = sb / cnt; wgt = sm;
          rr = rr + (mr - rr) * wgt; gg = gg + (mg - gg) * wgt; bb = bb + (mb - bb) * wgt;
        }
        /* soft shoulder, then 8-bit */
        rr = rr * (1 + rr / 2.25) / (1 + rr); gg = gg * (1 + gg / 2.25) / (1 + gg); bb = bb * (1 + bb / 2.25) / (1 + bb);
        a = regions[l0].alpha;
        out[i * 4] = Math.round(clamp01(rr) * 255);
        out[i * 4 + 1] = Math.round(clamp01(gg) * 255);
        out[i * 4 + 2] = Math.round(clamp01(bb) * 255);
        out[i * 4 + 3] = Math.round(clamp01(a) * 255);
      }
    }

    return {
      data: out, width: w, height: h, labels: label,
      regions: regions.map(function (r) { return r.name; }),
      stats: {
        coarseCell: cs, cells: cw * ch, boundaryCells: boundaryCells, coarseCells: coarseCells,
        pixelsResolvedPerPixel: resolved, pixels: n, boundaryPixels: boundaryPx, skippedBySmoothing: skipped,
        kelvin: key.k, passes: 3
      }
    };
  }

  function paint(w, h, opts) { return paintDetailed(w, h, opts).data; }

  /* THREE.DataTexture (no DOM). Pass the THREE namespace from the page. */
  function toDataTexture(THREE, w, h, opts) {
    var data = paint(w, h, opts), tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    if (opts && opts.pixelArt && THREE.NearestFilter) { tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; }
    tex.needsUpdate = true;
    return tex;
  }

  /* Draw into a <canvas> (browser). Returns the canvas. */
  function toCanvas(canvas, data, w, h) {
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext("2d"), img = ctx.createImageData(w, h), i;
    for (i = 0; i < data.length; i++) img.data[i] = data[i];
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  var API = {
    paint: paint,
    paintDetailed: paintDetailed,
    toDataTexture: toDataTexture,
    toCanvas: toCanvas,
    listScenes: listScenes,
    listLights: listLights,
    SCENES: SCENES,
    LIGHTS: LIGHTS
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynHierPaint = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
