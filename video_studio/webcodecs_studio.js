/* webcodecs_studio.js
 * Zero-FFmpeg Procedural Motion & Hardware WebCodecs Studio Engine (Node + Browser).
 * Includes Audit Pass 4 Fix 6:
 *  - Even-dimension alignment (& ~1) preventing H.264/AVC YUV420p EncodingError
 *  - Bounded encoder.encodeQueueSize <= maxQueueDepth backpressure guard
 *  - Seeded fBm Simplex-like Value Noise, Worley Cellular Voronoi, Second-Order Spring Damper,
 *    and 180-degree Cinema Shutter Temporal Accumulation.
 */
(function (root) {
  "use strict";

  function hash2D(ix, iy, seed) {
    var h = (ix * 374761393 + iy * 668265263 + (seed | 0) * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296.0;
  }

  function smoothstep(t) { return t * t * (3.0 - 2.0 * t); }

  function valueNoise2D(x, y, seed) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = smoothstep(x - ix), fy = smoothstep(y - iy);
    var a = hash2D(ix, iy, seed),     b = hash2D(ix + 1, iy, seed);
    var c = hash2D(ix, iy + 1, seed), d = hash2D(ix + 1, iy + 1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  function fbm2D(x, y, octaves, seed) {
    var v = 0, amp = 0.5, freq = 1.0, norm = 0, i;
    var n = octaves || 5, sd = seed || 42;
    for (i = 0; i < n; i++) {
      v += amp * valueNoise2D(x * freq, y * freq, sd + i * 101);
      norm += amp; amp *= 0.5; freq *= 2.02;
    }
    return v / norm;
  }

  function worley2D(x, y, seed) {
    var ix = Math.floor(x), iy = Math.floor(y), minDist = 999.0, dy, dx, cx, cy, px, py, d;
    var sd = seed || 99;
    for (dy = -1; dy <= 1; dy++) {
      for (dx = -1; dx <= 1; dx++) {
        cx = ix + dx; cy = iy + dy;
        px = cx + hash2D(cx, cy, sd);
        py = cy + hash2D(cx, cy, sd + 777);
        d = Math.hypot(x - px, y - py);
        if (d < minDist) minDist = d;
      }
    }
    return Math.min(1.0, minDist);
  }

  function Spring2ndOrder(freqHz, zeta, initialVal) {
    this.w = 2 * Math.PI * (freqHz === undefined ? 2.2 : freqHz);
    this.z = zeta === undefined ? 0.65 : zeta;
    this.y = initialVal || 0;
    this.yd = 0;
  }
  Spring2ndOrder.prototype.step = function (target, dt) {
    var k2 = 1 / (this.w * this.w);
    var k1 = (2 * this.z) / this.w;
    var ydd = (target - this.y - k1 * this.yd) / Math.max(k2, dt * dt * 0.5);
    this.yd += dt * ydd;
    this.y += dt * this.yd;
    return this.y;
  };

  function renderMotionBlurFrameRGBA(width, height, frameIdx, fps, subframes, drawSubframeRGBA) {
    var w = Math.max(2, width & ~1), h = Math.max(2, height & ~1);
    var subs = subframes || 4;
    var shutterFraction = 0.5;
    var accum = new Float32Array(w * h * 4);
    var s, subTimeSec, rgba, i, out;
    for (s = 0; s < subs; s++) {
      subTimeSec = (frameIdx + (s / subs) * shutterFraction) / fps;
      rgba = drawSubframeRGBA(subTimeSec, w, h);
      for (i = 0; i < accum.length; i++) accum[i] += rgba[i];
    }
    out = new Uint8ClampedArray(w * h * 4);
    var inv = 1.0 / subs;
    for (i = 0; i < out.length; i++) out[i] = Math.round(accum[i] * inv);
    return out;
  }

  function sanitizeEncoderSettings(opts) {
    opts = opts || {};
    var width = Math.max(16, (opts.width || 1280) & ~1);
    var height = Math.max(16, (opts.height || 720) & ~1);
    return {
      width: width,
      height: height,
      fps: opts.fps || 24,
      bitrate: opts.bitrate || 6000000,
      codec: opts.codec || "avc1.42001f",
      maxQueueDepth: opts.maxQueueDepth || 6
    };
  }

  async function encodeProceduralClipWebCodecs(opts) {
    var s = sanitizeEncoderSettings(opts);
    var totalFrames = (opts && opts.totalFrames) || 48;
    var drawSubframeRGBA = opts.drawSubframeRGBA;
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
      throw new Error("WebCodecs API requires Browser runtime (Chrome/Edge/Brave/Safari)");
    }
    var chunks = [];
    var encoder = new VideoEncoder({
      output: function (chunk, meta) {
        var bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        chunks.push({ bytes: bytes, timestamp: chunk.timestamp, type: chunk.type, meta: meta });
      },
      error: function (err) { throw err; }
    });
    encoder.configure({
      codec: s.codec, width: s.width, height: s.height, bitrate: s.bitrate, framerate: s.fps, latencyMode: "quality"
    });
    for (var f = 0; f < totalFrames; f++) {
      while (encoder.encodeQueueSize > s.maxQueueDepth) {
        await new Promise(function (r) { setTimeout(r, 4); });
      }
      var rgba = renderMotionBlurFrameRGBA(s.width, s.height, f, s.fps, 4, drawSubframeRGBA);
      var vf = new VideoFrame(rgba, {
        format: "RGBA", codedWidth: s.width, codedHeight: s.height,
        timestamp: Math.round((f * 1000000) / s.fps)
      });
      encoder.encode(vf, { keyFrame: f % s.fps === 0 });
      vf.close();
    }
    await encoder.flush();
    encoder.close();
    return { width: s.width, height: s.height, fps: s.fps, encodedChunks: chunks };
  }

  var API = {
    fbm2D: fbm2D,
    worley2D: worley2D,
    Spring2ndOrder: Spring2ndOrder,
    renderMotionBlurFrameRGBA: renderMotionBlurFrameRGBA,
    sanitizeEncoderSettings: sanitizeEncoderSettings,
    encodeProceduralClipWebCodecs: encodeProceduralClipWebCodecs
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynWebCodecsStudio = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
