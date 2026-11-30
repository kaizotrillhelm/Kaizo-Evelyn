/* evelyn_pbr_math.js - Full PBR maps from one image with plain arithmetic (no AI weights).
   Written fresh from the ComfyUI PBR Material Generator feature list (Apache-2.0 ideas only).
   Outputs: de-lit base colour, depth/height, normal, roughness, metalness, multi-scale AO,
   and nine Kelvin lighting presets. Preview/export stay with Evelyn's three.js path.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var KELVIN = [
    { name: "Candle", k: 1900 },
    { name: "Gallery Warm", k: 3200 },
    { name: "Gallery Contrast Warm", k: 3000 },
    { name: "Studio", k: 4000 },
    { name: "Daylight", k: 5500 },
    { name: "Overcast", k: 7500 },
    { name: "Gallery Contrast Cool", k: 7000 },
    { name: "Shade Blue", k: 9000 },
    { name: "Clear Sky", k: 10000 }
  ];

  /* Approximate Planckian locus to RGB (0..1), Tanner Helland style, clamped. */
  function kelvinToRgb(k) {
    var t = Math.max(1000, Math.min(40000, k)) / 100, r, g, b;
    if (t <= 66) {
      r = 1;
      g = Math.max(0, Math.min(1, (99.4708025861 * Math.log(t) - 161.1195681661) / 255));
    } else {
      r = Math.max(0, Math.min(1, (329.698727446 * Math.pow(t - 60, -0.1332047592)) / 255));
      g = Math.max(0, Math.min(1, (288.1221695283 * Math.pow(t - 60, -0.0755148492)) / 255));
    }
    if (t >= 66) b = 1;
    else if (t <= 19) b = 0;
    else b = Math.max(0, Math.min(1, (138.5177312231 * Math.log(t - 10) - 305.0447927307) / 255));
    return { r: r, g: g, b: b, k: k };
  }

  function listKelvin() {
    var out = [], i;
    for (i = 0; i < KELVIN.length; i++) {
      out.push({
        name: KELVIN[i].name,
        k: KELVIN[i].k,
        rgb: kelvinToRgb(KELVIN[i].k)
      });
    }
    return out;
  }

  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

  /* rgba: Uint8ClampedArray or Uint8Array length w*h*4, 0..255 */
  function generateMaps(rgba, w, h, opts) {
    opts = opts || {};
    var n = w * h;
    if (!rgba || rgba.length < n * 4) throw new Error("rgba buffer too small");
    var delight = opts.delightStrength !== undefined ? opts.delightStrength : 0.55;
    var depthContrast = opts.depthContrast !== undefined ? opts.depthContrast : 1.2;
    var invertDepth = !!opts.invertDepth;
    var roughnessBase = opts.roughnessBase !== undefined ? opts.roughnessBase : 0.45;
    var invertRough = !!opts.invertRoughness;
    var invertNormalY = !!opts.invertNormalY;
    var detailMix = opts.detailMix !== undefined ? opts.detailMix : 0.35;

    var base = new Float32Array(n * 3);
    var depth = new Float32Array(n);
    var normal = new Float32Array(n * 3);
    var rough = new Float32Array(n);
    var metal = new Float32Array(n);
    var ao = new Float32Array(n);

    var i, o, r, g, b, a, L, maxC, chroma, meanL = 0;
    for (i = 0; i < n; i++) {
      o = i * 4;
      r = rgba[o] / 255; g = rgba[o + 1] / 255; b = rgba[o + 2] / 255;
      L = luma(r, g, b);
      meanL += L;
      /* De-light: lift toward mean chroma while preserving hue. */
      maxC = Math.max(r, g, b) || 1e-6;
      r = clamp01(r + (r / maxC - r) * delight * (1 - L));
      g = clamp01(g + (g / maxC - g) * delight * (1 - L));
      b = clamp01(b + (b / maxC - b) * delight * (1 - L));
      base[i * 3] = r; base[i * 3 + 1] = g; base[i * 3 + 2] = b;
      depth[i] = L;
      chroma = Math.max(r, g, b) - Math.min(r, g, b);
      metal[i] = clamp01((chroma - 0.08) * 2.5);
      rough[i] = clamp01(roughnessBase + (0.5 - L) * 0.4);
      if (invertRough) rough[i] = 1 - rough[i];
    }
    meanL /= n;

    for (i = 0; i < n; i++) {
      var d = (depth[i] - meanL) * depthContrast + 0.5;
      depth[i] = clamp01(invertDepth ? 1 - d : d);
    }

    /* Normals from depth gradient + micro detail from colour luma. */
    for (i = 0; i < n; i++) {
      var x = i % w, y = (i / w) | 0;
      var xl = x > 0 ? depth[i - 1] : depth[i];
      var xr = x < w - 1 ? depth[i + 1] : depth[i];
      var yu = y > 0 ? depth[i - w] : depth[i];
      var yd = y < h - 1 ? depth[i + w] : depth[i];
      var dx = (xl - xr) * 2;
      var dy = (yu - yd) * 2;
      if (invertNormalY) dy = -dy;
      /* micro detail */
      var lx = x > 0 ? luma(base[(i - 1) * 3], base[(i - 1) * 3 + 1], base[(i - 1) * 3 + 2]) : depth[i];
      var rx = x < w - 1 ? luma(base[(i + 1) * 3], base[(i + 1) * 3 + 1], base[(i + 1) * 3 + 2]) : depth[i];
      dx = dx * (1 - detailMix) + (lx - rx) * detailMix * 2;
      var len = Math.sqrt(dx * dx + dy * dy + 1) || 1;
      normal[i * 3] = dx / len;
      normal[i * 3 + 1] = dy / len;
      normal[i * 3 + 2] = 1 / len;
    }

    /* Multi-scale cavity AO: compare depth to local neighbourhoods of 1 and 3. */
    for (i = 0; i < n; i++) {
      var x2 = i % w, y2 = (i / w) | 0, s1 = 0, s3 = 0, c1 = 0, c3 = 0, dx2, dz2, j, jj;
      for (dx2 = -1; dx2 <= 1; dx2++) {
        for (dz2 = -1; dz2 <= 1; dz2++) {
          if (dx2 === 0 && dz2 === 0) continue;
          j = x2 + dx2; jj = y2 + dz2;
          if (j < 0 || j >= w || jj < 0 || jj >= h) continue;
          s1 += depth[jj * w + j]; c1++;
        }
      }
      for (dx2 = -3; dx2 <= 3; dx2 += 3) {
        for (dz2 = -3; dz2 <= 3; dz2 += 3) {
          if (dx2 === 0 && dz2 === 0) continue;
          j = x2 + dx2; jj = y2 + dz2;
          if (j < 0 || j >= w || jj < 0 || jj >= h) continue;
          s3 += depth[jj * w + j]; c3++;
        }
      }
      var m1 = c1 ? s1 / c1 : depth[i];
      var m3 = c3 ? s3 / c3 : depth[i];
      ao[i] = clamp01(1 - Math.max(0, m1 - depth[i]) * 2.2 - Math.max(0, m3 - depth[i]) * 1.1);
    }

    return {
      width: w,
      height: h,
      baseColor: base,
      depth: depth,
      normal: normal,
      roughness: rough,
      metalness: metal,
      ao: ao
    };
  }

  /* Sanity: every channel finite and in [0,1] for colour/rough/metal/ao/depth; normals unit-ish. */
  function validateMaps(maps) {
    var n = maps.width * maps.height, i, bad = 0;
    function check01(arr, name) {
      for (i = 0; i < arr.length; i++) {
        if (!isFinite(arr[i]) || arr[i] < -1e-4 || arr[i] > 1 + 1e-4) bad++;
      }
    }
    check01(maps.baseColor, "base");
    check01(maps.depth, "depth");
    check01(maps.roughness, "rough");
    check01(maps.metalness, "metal");
    check01(maps.ao, "ao");
    for (i = 0; i < maps.normal.length; i++) {
      if (!isFinite(maps.normal[i])) bad++;
    }
    return { ok: bad === 0, bad: bad, pixels: n };
  }

  var API = {
    KELVIN: KELVIN,
    kelvinToRgb: kelvinToRgb,
    listKelvin: listKelvin,
    generateMaps: generateMaps,
    validateMaps: validateMaps,
    luma: luma
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPbrMath = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
