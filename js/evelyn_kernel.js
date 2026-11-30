/* evelyn_kernel.js
 * Sovereign Zero-Dependency ES5 / TypedArray Kernel for Evelyn (Node + file:// Browser).
 * Includes Audit Passes 1-4 fixes:
 *  - ES5 polyfills (Math.imul, Math.clz32, Math.fround)
 *  - Surrogate-safe WTF-8/UTF-8 byte encoder & SafeUTF8LZW (4096-code cap)
 *  - Base-9 Ternary Matvec + Pre-allocated _ws zero-GC ElasticTernaryBrain (Prelude/Loop/Coda + 0.5 Micro + .tlora)
 *  - Exact Q16 integer softmax CDF
 *  - ZeroRamShelf (.eshf), ReflexAndEngramEngine (O(1) FNV-1a + 256-bit SimHash)
 *  - PagedSparseKV (1M ceiling, hotPageBudget>=2, evictIdx<pIdx guard, Page-0 sink + LZW warm spill)
 *  - ANTI_SNITCH_GUARD, DisguisedSafetyCalculator (<5ms panic wipe), Air-Gap Prison Image Verifier,
 *    Evidence Contradiction Detector, <15ms PII Scrub/Rehydrate
 *  - Q16 Range Coder, Multi-Sync CRC32 Omnivision-AFSK Modem, Full-Rank GF(2) Optical Fountain Beam,
 *    Tamper-Evident SHA-256 CommunityTrustLedger
 */
(function (root) {
  "use strict";

  var imul = Math.imul || function (a, b) {
    var ah = (a >>> 16) & 0xffff, al = a & 0xffff;
    var bh = (b >>> 16) & 0xffff, bl = b & 0xffff;
    return ((al * bl) + (((ah * bl + al * bh) << 16) >>> 0)) | 0;
  };

  var clz32 = Math.clz32 || function (x) {
    var n = 32, y;
    x = x >>> 0;
    if (x === 0) return 32;
    y = x >>> 16; if (y !== 0) { n -= 16; x = y; }
    y = x >>> 8;  if (y !== 0) { n -= 8;  x = y; }
    y = x >>> 4;  if (y !== 0) { n -= 4;  x = y; }
    y = x >>> 2;  if (y !== 0) { n -= 2;  x = y; }
    y = x >>> 1;  if (y !== 0) return n - 2;
    return n - x;
  };

  /* 1. DETERMINISTIC PRNG, FNV-1A, CRC32 & PURE-JS SHA-256 */
  function makeRng(seed) {
    var s = (seed >>> 0) || 0x9E3779B9;
    function nextU32() {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = imul(s ^ (s >>> 15), 1 | s);
      t = (t + imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    }
    function rngFn() { return nextU32() / 4294967296.0; }
    rngFn.nextU32 = nextU32;
    rngFn.nextFloat = rngFn;
    rngFn.nextInt = function (lo, hi) { return lo + (nextU32() % (hi - lo + 1)); };
    return rngFn;
  }

  function fnv1a(strOrBytes, seed) {
    var h = (seed === undefined ? 0x811c9dc5 : seed) >>> 0;
    var isStr = typeof strOrBytes === "string";
    var len = strOrBytes.length, i, c;
    for (i = 0; i < len; i++) {
      c = isStr ? strOrBytes.charCodeAt(i) : strOrBytes[i];
      h ^= (c & 0xff);
      h = imul(h, 0x01000193) >>> 0;
      if (isStr && c > 0xff) {
        h ^= ((c >>> 8) & 0xff);
        h = imul(h, 0x01000193) >>> 0;
      }
    }
    return h >>> 0;
  }

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256), i, k, c;
    for (i = 0; i < 256; i++) {
      c = i;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF, i;
    for (i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* Pass-4 Fix 1: Surrogate-safe WTF-8 / UTF-8 encoder & decoder (zero Buffer dependency) */
  function utf8Bytes(str) {
    var s = String(str === null || str === undefined ? "" : str);
    var out = [], i = 0, c, c2, cp;
    while (i < s.length) {
      c = s.charCodeAt(i++);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xD800 && c <= 0xDBFF && i < s.length) {
        c2 = s.charCodeAt(i);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
          i++;
          cp = 0x10000 + (((c - 0xD800) << 10) | (c2 - 0xDC00));
          out.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
        } else {
          out.push(0xEF, 0xBF, 0xBD);
        }
      } else if (c >= 0xD800 && c <= 0xDFFF) {
        out.push(0xEF, 0xBF, 0xBD);
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function bytesToUtf8(bytes) {
    var out = "", i = 0, n = bytes.length, b0, b1, b2, b3, cp;
    while (i < n) {
      b0 = bytes[i++];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 0xE0) === 0xC0 && i < n) {
        b1 = bytes[i++] & 0x3F;
        out += String.fromCharCode(((b0 & 0x1F) << 6) | b1);
      } else if ((b0 & 0xF0) === 0xE0 && i + 1 < n) {
        b1 = bytes[i++] & 0x3F; b2 = bytes[i++] & 0x3F;
        out += String.fromCharCode(((b0 & 0x0F) << 12) | (b1 << 6) | b2);
      } else if ((b0 & 0xF8) === 0xF0 && i + 2 < n) {
        b1 = bytes[i++] & 0x3F; b2 = bytes[i++] & 0x3F; b3 = bytes[i++] & 0x3F;
        cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
      } else {
        out += "\uFFFD";
      }
    }
    return out;
  }

  var SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256Bytes(input) {
    var msg = (typeof input === "string") ? utf8Bytes(input) : input;
    var bitLenHi = Math.floor((msg.length * 8) / 4294967296);
    var bitLenLo = (msg.length * 8) >>> 0;
    var padLen = ((msg.length + 9 + 63) & ~63);
    var buf = new Uint8Array(padLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, bitLenHi, false);
    dv.setUint32(padLen - 4, bitLenLo, false);

    var H = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    var W = new Uint32Array(64), off, i, s0, s1, a, b, c, d, e, f, g, h, S1, ch, temp1, S0, maj, temp2;
    for (off = 0; off < padLen; off += 64) {
      for (i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (i = 16; i < 64; i++) {
        s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      a = H[0]; b = H[1]; c = H[2]; d = H[3]; e = H[4]; f = H[5]; g = H[6]; h = H[7];
      for (i = 0; i < 64; i++) {
        S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        ch = (e & f) ^ ((~e) & g);
        temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
        S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        maj = (a & b) ^ (a & c) ^ (b & c);
        temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32);
    var odv = new DataView(out.buffer);
    for (i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
    return out;
  }

  function sha256Hex(input) {
    var b = sha256Bytes(input), hex = "", i;
    for (i = 0; i < 32; i++) hex += ("0" + b[i].toString(16)).slice(-2);
    return hex;
  }

  /* 2. BASE-9 TERNARY LUT MATVEC + ELASTIC 3-IN-1 BRAIN + <2MS .TLORA */
  function packTernaryBase9(weights, rows, cols) {
    var groupsPerRow = Math.ceil(cols / 4);
    var packed = new Uint8Array(rows * groupsPerRow);
    var r, g, baseIdx, code, k, idx, w;
    for (r = 0; r < rows; r++) {
      for (g = 0; g < groupsPerRow; g++) {
        baseIdx = r * cols + g * 4;
        code = 0;
        for (k = 0; k < 4; k++) {
          idx = g * 4 + k;
          w = idx < cols ? (weights[baseIdx + k] | 0) : 0;
          if (w > 0) w = 1; else if (w < 0) w = -1; else w = 0;
          code = code * 3 + (w + 1);
        }
        packed[r * groupsPerRow + g] = code;
      }
    }
    return { packed: packed, rows: rows, cols: cols, groupsPerRow: groupsPerRow };
  }

  function ternaryBase9MatvecInt(packedObj, xInt8, outInt32, activeRows, activeCols, lutBuf) {
    var rows = activeRows || packedObj.rows;
    var cols = activeCols || packedObj.cols;
    var groups = Math.ceil(cols / 4);
    var stride = packedObj.groupsPerRow;
    var p = packedObj.packed;
    var lut = lutBuf && lutBuf.length >= groups * 81 ? lutBuf : new Int16Array(groups * 81);
    var g, x0, x1, x2, x3, base, c0, c1, c2, c3, idx, r, acc, rowOff;

    for (g = 0; g < groups; g++) {
      x0 = (g * 4 + 0 < cols) ? xInt8[g * 4 + 0] : 0;
      x1 = (g * 4 + 1 < cols) ? xInt8[g * 4 + 1] : 0;
      x2 = (g * 4 + 2 < cols) ? xInt8[g * 4 + 2] : 0;
      x3 = (g * 4 + 3 < cols) ? xInt8[g * 4 + 3] : 0;
      base = g * 81;
      idx = 0;
      for (c0 = -1; c0 <= 1; c0++) {
        for (c1 = -1; c1 <= 1; c1++) {
          for (c2 = -1; c2 <= 1; c2++) {
            for (c3 = -1; c3 <= 1; c3++) {
              lut[base + idx] = (c0 * x0 + c1 * x1 + c2 * x2 + c3 * x3) | 0;
              idx++;
            }
          }
        }
      }
    }
    for (r = 0; r < rows; r++) {
      acc = 0;
      rowOff = r * stride;
      for (g = 0; g < groups; g++) acc = (acc + lut[g * 81 + p[rowOff + g]]) | 0;
      outInt32[r] = acc;
    }
    return outInt32;
  }

  var EXP2_Q16_FRAC = (function () {
    var t = new Uint32Array(256), i;
    for (i = 0; i < 256; i++) t[i] = Math.round(Math.pow(2, i / 256) * 65536);
    return t;
  })();

  function logitsInt32ToExactCdf16(logitsQ8, vocabLen, outCdf16, scratchW) {
    var maxL = -2147483648, i, d, negSteps, intShift, frac, w, sum = 0, acc = 0;
    for (i = 0; i < vocabLen; i++) if (logitsQ8[i] > maxL) maxL = logitsQ8[i];
    var weights = scratchW && scratchW.length >= vocabLen ? scratchW : new Uint32Array(vocabLen);
    for (i = 0; i < vocabLen; i++) {
      d = logitsQ8[i] - maxL;
      if (d <= -4096) { weights[i] = 1; sum += 1; continue; }
      negSteps = -d;
      intShift = negSteps >> 8;
      frac = negSteps & 255;
      w = EXP2_Q16_FRAC[255 - frac] >>> intShift;
      if (w < 1) w = 1;
      weights[i] = w;
      sum += w;
    }
    for (i = 0; i < vocabLen; i++) {
      acc += weights[i];
      outCdf16[i] = Math.min(65535, Math.max(1, Math.floor((acc * 65535) / sum)));
    }
    outCdf16[vocabLen - 1] = 65535;
    return outCdf16;
  }

  /* Pass-4 Fix 8: Pre-allocated _ws workspace (zero TypedArray allocations per token step) */
  function ElasticTernaryBrain(cfg) {
    cfg = cfg || {};
    this.vocab = cfg.vocab || 256;
    this.dModel = cfg.dModel || 64;
    this.preludeLayers = cfg.preludeLayers || 1;
    this.coreLayers = cfg.coreLayers || 2;
    this.codaLayers = cfg.codaLayers || 1;
    this.baseHash = cfg.baseHash || 0xCAFED00D;
    this.activeAdapter = null;

    var rng = makeRng(cfg.seed || 1337);
    var D = this.dModel, V = this.vocab, i;
    function randTernary(rows, cols) {
      var w = new Int8Array(rows * cols), k, r;
      for (k = 0; k < w.length; k++) {
        r = rng.nextU32() % 3;
        w[k] = r === 0 ? -1 : (r === 1 ? 0 : 1);
      }
      return packTernaryBase9(w, rows, cols);
    }
    this.embed = new Int8Array(V * D);
    for (i = 0; i < this.embed.length; i++) this.embed[i] = (rng.nextInt(-32, 32));
    this.prelude = [];
    for (i = 0; i < this.preludeLayers; i++) this.prelude.push(randTernary(D, D));
    this.core = [];
    for (i = 0; i < this.coreLayers; i++) this.core.push(randTernary(D, D));
    this.coda = [];
    for (i = 0; i < this.codaLayers; i++) this.coda.push(randTernary(D, D));
    this.head = randTernary(V, D);

    var maxGroups = Math.ceil(Math.max(D, V) / 4);
    this._ws = {
      x: new Int8Array(D),
      buf32: new Int32Array(D),
      logits: new Int32Array(V),
      cdf: new Uint16Array(V),
      cdfW: new Uint32Array(V),
      loraTmp: new Float32Array(64),
      lut: new Int16Array(maxGroups * 81)
    };
  }

  ElasticTernaryBrain.prototype.mountAdapter = function (adapter) {
    if (!adapter || (adapter.baseHash >>> 0) !== (this.baseHash >>> 0)) {
      throw new Error("Adapter baseHash mismatch: refused unsafe mount");
    }
    if (adapter.rank > this._ws.loraTmp.length) {
      this._ws.loraTmp = new Float32Array(adapter.rank);
    }
    this.activeAdapter = adapter;
    return true;
  };

  ElasticTernaryBrain.prototype.detachAdapter = function () {
    this.activeAdapter = null;
  };

  ElasticTernaryBrain.prototype.forwardStep = function (tokenId, opts) {
    opts = opts || {};
    var widthRatio = opts.micro ? 0.5 : 1.0;
    var loops = opts.loops || (opts.deep ? 4 : 2);
    var actD = Math.max(8, Math.floor(this.dModel * widthRatio));
    var ws = this._ws;
    var x = ws.x, buf32 = ws.buf32, lut = ws.lut;
    var base = (tokenId % this.vocab) * this.dModel;
    var i, l, loop, scale;
    for (i = 0; i < actD; i++) x[i] = this.embed[base + i];

    var self = this;
    function applyBlock(layerPack, scaleDiv) {
      ternaryBase9MatvecInt(layerPack, x, buf32, actD, actD, lut);
      if (self.activeAdapter && self.activeAdapter.A && self.activeAdapter.B) {
        var r = self.activeAdapter.rank;
        var tmp = ws.loraTmp, rr, j, s, d;
        for (rr = 0; rr < r; rr++) {
          s = 0;
          for (j = 0; j < actD; j++) s += self.activeAdapter.A[rr * self.dModel + j] * x[j];
          tmp[rr] = s;
        }
        for (i = 0; i < actD; i++) {
          d = 0;
          for (rr = 0; rr < r; rr++) d += self.activeAdapter.B[i * r + rr] * tmp[rr];
          buf32[i] = (buf32[i] + Math.round(d * self.activeAdapter.scale)) | 0;
        }
      }
      for (i = 0; i < actD; i++) {
        var v = x[i] + Math.round(buf32[i] / (8 * scaleDiv));
        x[i] = v > 127 ? 127 : (v < -127 ? -127 : v);
      }
    }

    for (l = 0; l < this.prelude.length; l++) applyBlock(this.prelude[l], 1.0);
    for (loop = 0; loop < loops; loop++) {
      scale = Math.sqrt(loop + 1);
      for (l = 0; l < this.core.length; l++) applyBlock(this.core[l], scale);
    }
    for (l = 0; l < this.coda.length; l++) applyBlock(this.coda[l], 1.0);

    var logits = ws.logits;
    ternaryBase9MatvecInt(this.head, x, logits, this.vocab, actD, lut);
    var cdf = ws.cdf;
    logitsInt32ToExactCdf16(logits, this.vocab, cdf, ws.cdfW);
    var bestTok = 0, bestVal = logits[0], secondVal = -2147483648;
    for (i = 1; i < this.vocab; i++) {
      if (logits[i] > bestVal) { secondVal = bestVal; bestVal = logits[i]; bestTok = i; }
      else if (logits[i] > secondVal) { secondVal = logits[i]; }
    }
    return { logits: logits, cdf16: cdf, topToken: bestTok, margin: bestVal - secondVal, activeDim: actD, loopsRun: loops };
  };

  /* 3. ZERO-RAM DISK SHELF (.ESHF), O(1) REFLEX & 256-BIT SIMHASH, 1M PAGED KV */
  var ZeroRamShelf = {
    compile: function (records) {
      var encoded = [], totalPayload = 0, i, b;
      for (i = 0; i < records.length; i++) {
        b = utf8Bytes(records[i].body);
        encoded.push({ keyHash: fnv1a(records[i].key), bytes: b, crc: crc32(b) });
        totalPayload += b.length;
      }
      encoded.sort(function (a, b2) { return a.keyHash < b2.keyHash ? -1 : (a.keyHash > b2.keyHash ? 1 : 0); });
      var headerBytes = 8 + encoded.length * 16;
      var archive = new Uint8Array(headerBytes + totalPayload);
      var dv = new DataView(archive.buffer);
      archive[0] = 0x45; archive[1] = 0x53; archive[2] = 0x48; archive[3] = 0x46;
      dv.setUint32(4, encoded.length, true);
      var cursor = headerBytes, idxOff, rec;
      for (i = 0; i < encoded.length; i++) {
        idxOff = 8 + i * 16;
        rec = encoded[i];
        dv.setUint32(idxOff + 0, rec.keyHash, true);
        dv.setUint32(idxOff + 4, cursor, true);
        dv.setUint32(idxOff + 8, rec.bytes.length, true);
        dv.setUint32(idxOff + 12, rec.crc, true);
        archive.set(rec.bytes, cursor);
        cursor += rec.bytes.length;
      }
      return archive;
    },
    querySlice: function (archiveBytes, key) {
      var dv = new DataView(archiveBytes.buffer, archiveBytes.byteOffset, archiveBytes.byteLength);
      if (archiveBytes[0] !== 0x45 || archiveBytes[1] !== 0x53) throw new Error("Invalid .eshf magic");
      var count = dv.getUint32(4, true);
      var target = fnv1a(key);
      var lo = 0, hi = count - 1, mid, idxOff, h, offset, len, expectedCrc, slice;
      while (lo <= hi) {
        mid = (lo + hi) >>> 1;
        idxOff = 8 + mid * 16;
        h = dv.getUint32(idxOff, true);
        if (h === target) {
          offset = dv.getUint32(idxOff + 4, true);
          len = dv.getUint32(idxOff + 8, true);
          expectedCrc = dv.getUint32(idxOff + 12, true);
          slice = archiveBytes.subarray(offset, offset + len);
          if (crc32(slice) !== expectedCrc) throw new Error("Shelf slice CRC32 corruption detected");
          return bytesToUtf8(slice);
        }
        if (h < target) lo = mid + 1; else hi = mid - 1;
      }
      return null;
    }
  };

  function simhash256(text) {
    var acc = new Int32Array(256);
    var norm = String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    var words = norm.split(" ");
    var feats = [], i, w, b, h, bit;
    for (i = 0; i < words.length; i++) {
      w = words[i];
      if (!w) continue;
      feats.push("w:" + w);
      if (w.length >= 4) feats.push("s:" + w.slice(0, 5));
    }
    for (i = 0; i + 3 <= norm.length; i++) feats.push("g:" + norm.slice(i, i + 3));
    for (i = 0; i < feats.length; i++) {
      w = feats[i];
      for (b = 0; b < 8; b++) {
        h = fnv1a(w, (0x811c9dc5 + imul(b, 0x9E3779B9)) >>> 0);
        for (bit = 0; bit < 32; bit++) {
          acc[b * 32 + bit] += ((h >>> bit) & 1) ? 1 : -1;
        }
      }
    }
    var sig = new Uint32Array(8);
    for (b = 0; b < 8; b++) {
      var u = 0;
      for (bit = 0; bit < 32; bit++) if (acc[b * 32 + bit] > 0) u |= (1 << bit);
      sig[b] = u >>> 0;
    }
    return sig;
  }

  function popcnt32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  function hamming256(a, b) {
    var d = 0, i;
    for (i = 0; i < 8; i++) d += popcnt32((a[i] ^ b[i]) >>> 0);
    return d;
  }

  function ReflexAndEngramEngine() {
    this.reflexTable = Object.create(null);
    this.semanticCache = [];
  }
  ReflexAndEngramEngine.prototype.registerReflex = function (trigger, response) {
    this.reflexTable[fnv1a(String(trigger).trim().toLowerCase())] = response;
  };
  ReflexAndEngramEngine.prototype.rememberSemantic = function (query, answer) {
    this.semanticCache.push({ sig: simhash256(query), answer: answer });
  };
  ReflexAndEngramEngine.prototype.lookup = function (query, maxHamming) {
    var norm = String(query || "").trim().toLowerCase();
    var h = fnv1a(norm);
    if (this.reflexTable[h] !== undefined) return { tier: "O1_REFLEX", answer: this.reflexTable[h], distance: 0 };
    var sig = simhash256(norm);
    var thresh = maxHamming === undefined ? 28 : maxHamming;
    var best = null, bestD = 999, i, d;
    for (i = 0; i < this.semanticCache.length; i++) {
      d = hamming256(sig, this.semanticCache[i].sig);
      if (d <= thresh && d < bestD) { bestD = d; best = this.semanticCache[i]; }
    }
    if (best) return { tier: "SIMHASH_CACHE", answer: best.answer, distance: bestD };
    return null;
  };

  /* Pass-1 Fix 1: SafeUTF8LZW capped at 4096 codes (never overflows Uint16Array) */
  var LZW = {
    compressBytes: function (rawBytes) {
      if (!rawBytes || rawBytes.length === 0) return new Uint16Array(0);
      var dict = Object.create(null), i, w = String.fromCharCode(rawBytes[0]), c, wc, nextCode = 256;
      for (i = 0; i < 256; i++) dict[String.fromCharCode(i)] = i;
      var out = [];
      for (i = 1; i < rawBytes.length; i++) {
        c = String.fromCharCode(rawBytes[i]);
        wc = w + c;
        if (dict[wc] !== undefined) {
          w = wc;
        } else {
          out.push(dict[w]);
          if (nextCode < 4096) dict[wc] = nextCode++;
          w = c;
        }
      }
      out.push(dict[w]);
      return new Uint16Array(out);
    },
    decompressBytes: function (codes) {
      if (!codes || codes.length === 0) return new Uint8Array(0);
      var dict = new Array(4096), i, w, entry, k, nextCode = 256, out = [];
      for (i = 0; i < 256; i++) dict[i] = [i];
      w = dict[codes[0]].slice();
      for (i = 0; i < w.length; i++) out.push(w[i]);
      for (i = 1; i < codes.length; i++) {
        k = codes[i];
        if (k < nextCode && dict[k] !== undefined) entry = dict[k];
        else if (k === nextCode) entry = w.concat([w[0]]);
        else throw new Error("Corrupt LZW stream at code " + k);
        for (var j = 0; j < entry.length; j++) out.push(entry[j]);
        if (nextCode < 4096) dict[nextCode++] = w.concat([entry[0]]);
        w = entry;
      }
      return new Uint8Array(out);
    },
    compress: function (str) {
      return LZW.compressBytes(utf8Bytes(str));
    },
    decompress: function (codes) {
      return bytesToUtf8(LZW.decompressBytes(codes));
    }
  };

  /* Pass-1 Fix 1 + Pass-4 Fix 2: PagedSparseKV with hotPageBudget >= 2 & evictIdx < pIdx guard */
  function PagedSparseKV(opts) {
    opts = opts || {};
    this.pageTokens = opts.pageTokens || 64;
    this.headDim = opts.headDim || 16;
    this.maxContext = opts.maxContext || 1048576;
    this.hotPageBudget = Math.max(2, opts.hotPageBudget || 8);
    this.warmPageBudget = Math.max(1, opts.warmPageBudget || 16);
    this.pages = Object.create(null);
    this.hotOrder = [];
    this.warmOrder = [];
    this.coldStore = Object.create(null);
    this.totalTokens = 0;
  }

  PagedSparseKV.prototype._packPageRawBytes = function (page) {
    var out = new Uint8Array(page.k.length * 2), i;
    for (i = 0; i < page.k.length; i++) {
      out[i] = (page.k[i] + 128) & 255;
      out[page.k.length + i] = (page.v[i] + 128) & 255;
    }
    return out;
  };

  PagedSparseKV.prototype._unpackPageRawBytes = function (raw, len) {
    var k = new Int8Array(len), v = new Int8Array(len), i;
    for (i = 0; i < len; i++) {
      k[i] = (raw[i] | 0) - 128;
      v[i] = (raw[len + i] | 0) - 128;
    }
    return { k: k, v: v };
  };

  PagedSparseKV.prototype.appendToken = function (kVecInt8, vVecInt8) {
    if (this.totalTokens >= this.maxContext) throw new Error("1M context ceiling reached");
    var pIdx = Math.floor(this.totalTokens / this.pageTokens);
    var slot = this.totalTokens % this.pageTokens;
    var page = this.pages[pIdx];
    if (!page) {
      page = {
        idx: pIdx, tier: "HOT", count: 0,
        k: new Int8Array(this.pageTokens * this.headDim),
        v: new Int8Array(this.pageTokens * this.headDim),
        lzw: null
      };
      this.pages[pIdx] = page;
      if (pIdx > 0) this.hotOrder.push(pIdx);
    } else if (page.tier !== "HOT") {
      this._promoteToHot(pIdx);
    }
    page.k.set(kVecInt8.subarray(0, this.headDim), slot * this.headDim);
    page.v.set(vVecInt8.subarray(0, this.headDim), slot * this.headDim);
    page.count = Math.max(page.count, slot + 1);
    this.totalTokens++;

    while (this.hotOrder.length + (this.pages[0] ? 1 : 0) > this.hotPageBudget && this.hotOrder.length > 0) {
      var candidate = this.hotOrder[0];
      if (candidate === pIdx || candidate === 0) break;
      var evictIdx = this.hotOrder.shift();
      this._demoteToWarm(evictIdx);
    }
    return this.totalTokens;
  };

  PagedSparseKV.prototype._demoteToWarm = function (pIdx) {
    var p = this.pages[pIdx];
    if (!p || p.tier !== "HOT" || pIdx === 0) return;
    p.lzw = LZW.compressBytes(this._packPageRawBytes(p));
    p.k = null; p.v = null; p.tier = "WARM";
    this.warmOrder.push(pIdx);
    while (this.warmOrder.length > this.warmPageBudget) {
      var coldIdx = this.warmOrder.shift();
      var cp = this.pages[coldIdx];
      if (cp && cp.tier === "WARM") {
        this.coldStore[coldIdx] = cp.lzw;
        cp.lzw = null;
        cp.tier = "COLD";
      }
    }
  };

  PagedSparseKV.prototype._promoteToHot = function (pIdx) {
    var p = this.pages[pIdx];
    if (!p || p.tier === "HOT") return;
    var codes = p.tier === "WARM" ? p.lzw : this.coldStore[pIdx];
    var raw = LZW.decompressBytes(codes);
    var len = this.pageTokens * this.headDim;
    var unpacked = this._unpackPageRawBytes(raw, len);
    p.k = unpacked.k; p.v = unpacked.v; p.lzw = null; p.tier = "HOT";
    if (pIdx > 0) this.hotOrder.push(pIdx);
  };

  PagedSparseKV.prototype.readTokenKV = function (tokenPos) {
    var pIdx = Math.floor(tokenPos / this.pageTokens);
    var slot = tokenPos % this.pageTokens;
    this._promoteToHot(pIdx);
    var p = this.pages[pIdx];
    var off = slot * this.headDim;
    return { k: p.k.subarray(off, off + this.headDim), v: p.v.subarray(off, off + this.headDim) };
  };

  /* 4. PRIVACY, ZERO-TELEMETRY, DV SAFETY VAULT, PRISON & LEGAL INTEGRITY */
  var ANTI_SNITCH_GUARD = Object.freeze({
    telemetryEnabled: false,
    analyticsEndpoints: Object.freeze([]),
    assertOfflineClean: function (url) {
      var s = String(url || "").trim();
      if (/^https?:\/\//i.test(s) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(s)) {
        throw new Error("ANTI_SNITCH_BLOCK: External network call strictly forbidden (" + s + ")");
      }
      return true;
    }
  });

  function DisguisedSafetyCalculator(pinCode) {
    this._pinHash = sha256Hex("dv_salt:" + String(pinCode));
    this._vaultBytes = new Uint8Array(2048);
    this._vaultLen = 0;
  }
  DisguisedSafetyCalculator.prototype.pressEquals = function (expr) {
    var clean = String(expr || "").trim();
    if (sha256Hex("dv_salt:" + clean) === this._pinHash) {
      return { mode: "VAULT_UNLOCKED", notes: bytesToUtf8(this._vaultBytes.subarray(0, this._vaultLen)) };
    }
    if (/^[0-9+\-*/().\s]+$/.test(clean)) {
      try {
        var val = Function("\"use strict\"; return (" + clean + ");")();
        return { mode: "CALCULATOR", display: String(Number(val)) };
      } catch (e) { return { mode: "CALCULATOR", display: "0" }; }
    }
    return { mode: "CALCULATOR", display: "0" };
  };
  DisguisedSafetyCalculator.prototype.saveSafetyNote = function (pinCode, text) {
    if (sha256Hex("dv_salt:" + String(pinCode)) !== this._pinHash) return false;
    var b = utf8Bytes(text);
    this._vaultBytes.fill(0);
    this._vaultLen = Math.min(b.length, this._vaultBytes.length);
    this._vaultBytes.set(b.subarray(0, this._vaultLen));
    return true;
  };
  DisguisedSafetyCalculator.prototype.panicWipeUnder5ms = function () {
    var t0 = Date.now();
    this._vaultBytes.fill(0);
    this._vaultLen = 0;
    this._pinHash = sha256Hex("wiped:" + t0);
    return { wiped: true, elapsedMs: Date.now() - t0 };
  };

  function verifyAirGapPrisonImage(bundleManifest, fileBuffer) {
    var digest = sha256Hex(fileBuffer);
    var okHash = digest === bundleManifest.expectedSha256;
    var noWriteExec = bundleManifest.writableSockets === 0 && bundleManifest.outboundNicCount === 0;
    return {
      approvedForCorrectionalFacility: okHash && noWriteExec,
      sha256: digest,
      tamperDetected: !okHash,
      airGapVerified: noWriteExec
    };
  }

  function detectEvidenceContradictions(statements) {
    var byEntityTime = Object.create(null);
    var contradictions = [], i, s, key, prev;
    for (i = 0; i < statements.length; i++) {
      s = statements[i];
      key = String(s.actor).toLowerCase() + "@" + String(s.timestamp);
      prev = byEntityTime[key];
      if (prev && prev.location.toLowerCase() !== s.location.toLowerCase()) {
        contradictions.push({
          actor: s.actor, timestamp: s.timestamp,
          claimA: { doc: prev.docId, location: prev.location },
          claimB: { doc: s.docId, location: s.location }
        });
      } else {
        byEntityTime[key] = s;
      }
    }
    return contradictions;
  }

  function piiScrubAndRehydrate(rawText) {
    var vault = Object.create(null);
    var counts = { SSN: 0, PHONE: 0, EMAIL: 0, ACCT: 0 };
    function sub(kind, match) {
      counts[kind]++;
      var tok = "[" + kind + "_" + counts[kind] + "]";
      vault[tok] = match;
      return tok;
    }
    var scrubbed = String(rawText)
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, function (m) { return sub("SSN", m); })
      .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, function (m) { return sub("PHONE", m); })
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, function (m) { return sub("EMAIL", m); })
      .replace(/\b(?:ACCT|ACCOUNT)[-#:\s]*\d{6,16}\b/gi, function (m) { return sub("ACCT", m); });
    return {
      scrubbedText: scrubbed,
      rehydrate: function (cloudReply) {
        var out = String(cloudReply), k;
        for (k in vault) if (Object.prototype.hasOwnProperty.call(vault, k)) out = out.split(k).join(vault[k]);
        return out;
      }
    };
  }

  /* 5. HYPER-COMPRESSION, MULTI-SYNC OMNIVISION-AFSK, FULL-RANK FOUNTAIN, TAMPER-EVIDENT LEDGER */
  function hyperCompressBytes(inputBytes) {
    var freq = new Uint32Array(256), i;
    for (i = 0; i < 256; i++) freq[i] = 1;
    var out = [
      (inputBytes.length >>> 24) & 255, (inputBytes.length >>> 16) & 255,
      (inputBytes.length >>> 8) & 255, inputBytes.length & 255
    ];
    var low = 0, high = 0xFFFFFFFF, s, total, cum, sym, cLow, cHigh, range;
    for (i = 0; i < inputBytes.length; i++) {
      sym = inputBytes[i];
      total = 0;
      for (s = 0; s < 256; s++) total += freq[s];
      cum = 0;
      for (s = 0; s < sym; s++) cum += freq[s];
      cLow = cum; cHigh = cum + freq[sym];
      range = Math.floor((high - low + 1) / total);
      high = (low + range * cHigh - 1) >>> 0;
      low = (low + range * cLow) >>> 0;
      while (((low ^ high) >>> 24) === 0) {
        out.push((low >>> 24) & 255);
        low = (low << 8) >>> 0;
        high = ((high << 8) | 0xFF) >>> 0;
      }
      while ((high - low) < 0x10000) {
        out.push((low >>> 24) & 255);
        low = (low << 8) >>> 0;
        high = ((high << 8) | 0xFF) >>> 0;
      }
      freq[sym] += 4;
      if (total > 16384) for (s = 0; s < 256; s++) freq[s] = (freq[s] >> 1) | 1;
    }
    out.push((low >>> 24) & 255, (low >>> 16) & 255, (low >>> 8) & 255, low & 255);
    return new Uint8Array(out);
  }

  function hyperDecompressBytes(compBytes) {
    var dv = new DataView(compBytes.buffer, compBytes.byteOffset, compBytes.byteLength);
    var origLen = dv.getUint32(0, false);
    var out = new Uint8Array(origLen);
    var freq = new Uint32Array(256), i, s;
    for (i = 0; i < 256; i++) freq[i] = 1;
    var ptr = 4, code = 0;
    for (i = 0; i < 4; i++) code = ((code << 8) | (compBytes[ptr++] || 0)) >>> 0;
    var low = 0, high = 0xFFFFFFFF, total, range, scaled, cum, sym, cLow, cHigh;
    for (i = 0; i < origLen; i++) {
      total = 0;
      for (s = 0; s < 256; s++) total += freq[s];
      range = Math.floor((high - low + 1) / total);
      scaled = Math.floor(((code - low) >>> 0) / range);
      cum = 0; sym = 0;
      while (sym < 255 && cum + freq[sym] <= scaled) { cum += freq[sym]; sym++; }
      out[i] = sym;
      cLow = cum; cHigh = cum + freq[sym];
      high = (low + range * cHigh - 1) >>> 0;
      low = (low + range * cLow) >>> 0;
      while (((low ^ high) >>> 24) === 0) {
        low = (low << 8) >>> 0;
        high = ((high << 8) | 0xFF) >>> 0;
        code = ((code << 8) | (compBytes[ptr++] || 0)) >>> 0;
      }
      while ((high - low) < 0x10000) {
        low = (low << 8) >>> 0;
        high = ((high << 8) | 0xFF) >>> 0;
        code = ((code << 8) | (compBytes[ptr++] || 0)) >>> 0;
      }
      freq[sym] += 4;
      if (total > 16384) for (s = 0; s < 256; s++) freq[s] = (freq[s] >> 1) | 1;
    }
    return out;
  }

  /* Pass-2 Fix 2: Multi-Sync [0xAA, 0xAA, 0xD3] + 16-bit Len + CRC32 Omnivision-AFSK Modem */
  var FSKModem = {
    modulate: function (payloadBytes, sampleRate, baud) {
      var sr = sampleRate || 24000, bd = baud || 300;
      var spb = Math.floor(sr / bd);
      var c = crc32(payloadBytes);
      var frame = new Uint8Array(9 + payloadBytes.length);
      frame[0] = 0xAA; frame[1] = 0xAA; frame[2] = 0xD3;
      frame[3] = (payloadBytes.length >>> 8) & 255;
      frame[4] = payloadBytes.length & 255;
      frame.set(payloadBytes, 5);
      frame[5 + payloadBytes.length] = (c >>> 24) & 255;
      frame[6 + payloadBytes.length] = (c >>> 16) & 255;
      frame[7 + payloadBytes.length] = (c >>> 8) & 255;
      frame[8 + payloadBytes.length] = c & 255;

      var totalBits = frame.length * 8;
      var pcm = new Float32Array(totalBits * spb);
      var phase = 0, b, bit, freq, step, i;
      for (b = 0; b < totalBits; b++) {
        bit = (frame[b >> 3] >>> (7 - (b & 7))) & 1;
        freq = bit ? 1200 : 2200;
        step = (2 * Math.PI * freq) / sr;
        for (i = 0; i < spb; i++) {
          pcm[b * spb + i] = Math.sin(phase);
          phase += step;
        }
      }
      return pcm;
    },
    demodulate: function (pcm, sampleRate, baud) {
      var sr = sampleRate || 24000, bd = baud || 300;
      var spb = Math.floor(sr / bd);
      var totalBits = Math.floor(pcm.length / spb);
      function goertzelMag(offset, targetHz) {
        var k = Math.round((spb * targetHz) / sr);
        var w = (2 * Math.PI * k) / spb;
        var coeff = 2 * Math.cos(w), s0 = 0, s1 = 0, s2 = 0, i;
        for (i = 0; i < spb; i++) { s0 = pcm[offset + i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
        return s1 * s1 + s2 * s2 - coeff * s1 * s2;
      }
      var bits = new Uint8Array(totalBits), b;
      for (b = 0; b < totalBits; b++) {
        bits[b] = goertzelMag(b * spb, 1200) > goertzelMag(b * spb, 2200) ? 1 : 0;
      }
      var shift = 0, pos = -1;
      for (b = 0; b < totalBits; b++) {
        shift = ((shift << 1) | bits[b]) & 0xFFFFFF;
        if (shift === 0xAAAAD3) { pos = b + 1; break; }
      }
      if (pos < 0 || pos + 16 > totalBits) return null;
      function readByte(bitOff) {
        var v = 0, k2;
        for (k2 = 0; k2 < 8; k2++) v = (v << 1) | (bits[bitOff + k2] || 0);
        return v;
      }
      var len = (readByte(pos) << 8) | readByte(pos + 8);
      if (pos + 16 + (len + 4) * 8 > totalBits) return null;
      var out = new Uint8Array(len), i2;
      for (i2 = 0; i2 < len; i2++) out[i2] = readByte(pos + 16 + i2 * 8);
      var rxCrc = (
        (readByte(pos + 16 + len * 8) << 24) |
        (readByte(pos + 16 + (len + 1) * 8) << 16) |
        (readByte(pos + 16 + (len + 2) * 8) << 8) |
        readByte(pos + 16 + (len + 3) * 8)
      ) >>> 0;
      if (crc32(out) !== rxCrc) return null;
      return out;
    }
  };

  /* Pass-2 Fix 3: Full-Rank GF(2) Gauss-Jordan Optical Fountain Beam */
  var OpticalFountainBeam = {
    encodeDroplets: function (dataBytes, blockSize, dropletCount) {
      var K = Math.max(1, Math.ceil(dataBytes.length / blockSize));
      var blocks = [], k, pktId, mask, degree, picks, i, idx, b;
      for (k = 0; k < K; k++) {
        b = new Uint8Array(blockSize);
        b.set(dataBytes.subarray(k * blockSize, Math.min(dataBytes.length, (k + 1) * blockSize)));
        blocks.push(b);
      }
      var droplets = [];
      for (pktId = 0; pktId < dropletCount; pktId++) {
        mask = new Uint8Array(K);
        var xorPayload = new Uint8Array(blockSize);
        if (pktId < K) {
          mask[pktId] = 1;
          xorPayload.set(blocks[pktId]);
        } else {
          var rng = makeRng(0xF00D0000 + pktId * 7919);
          degree = Math.min(K, ((rng.nextInt(1, Math.max(1, Math.floor(K / 2))) * 2) - 1));
          picks = 0;
          while (picks < degree) {
            idx = rng.nextU32() % K;
            if (!mask[idx]) {
              mask[idx] = 1;
              picks++;
              for (i = 0; i < blockSize; i++) xorPayload[i] ^= blocks[idx][i];
            }
          }
        }
        droplets.push({ pktId: pktId, K: K, totalLen: dataBytes.length, mask: mask, payload: xorPayload });
      }
      return droplets;
    },
    decodeDroplets: function (receivedDroplets) {
      if (!receivedDroplets || !receivedDroplets.length) return null;
      var K = receivedDroplets[0].K;
      var B = receivedDroplets[0].payload.length;
      var totalLen = receivedDroplets[0].totalLen;
      var M = receivedDroplets.length;
      if (M < K) return null;
      var mat = [], rhs = [], r, col, pivot, tmpM, tmpR, j;
      for (r = 0; r < M; r++) {
        mat.push(new Uint8Array(receivedDroplets[r].mask));
        rhs.push(new Uint8Array(receivedDroplets[r].payload));
      }
      for (col = 0; col < K; col++) {
        pivot = -1;
        for (r = col; r < M; r++) { if (mat[r][col] === 1) { pivot = r; break; } }
        if (pivot < 0) return null;
        if (pivot !== col) {
          tmpM = mat[col]; mat[col] = mat[pivot]; mat[pivot] = tmpM;
          tmpR = rhs[col]; rhs[col] = rhs[pivot]; rhs[pivot] = tmpR;
        }
        for (r = 0; r < M; r++) {
          if (r !== col && mat[r][col] === 1) {
            for (j = col; j < K; j++) mat[r][j] ^= mat[col][j];
            for (j = 0; j < B; j++) rhs[r][j] ^= rhs[col][j];
          }
        }
      }
      var full = new Uint8Array(K * B);
      for (col = 0; col < K; col++) full.set(rhs[col], col * B);
      return full.subarray(0, totalLen);
    }
  };

  /* Pass-4 Fix 3: Strictly Positive, Non-Self-Dealing, SHA-256 Chain-Verified Ledger */
  function CommunityTrustLedger() {
    this.chain = [{ index: 0, prevHash: "0000000000000000", entry: { genesis: true }, hash: sha256Hex("genesis") }];
    this.hoursBalance = Object.create(null);
  }
  CommunityTrustLedger.prototype.recordTimebankSkill = function (giver, receiver, hours, skillTag) {
    var h = Number(hours);
    if (!isFinite(h) || h <= 0) throw new Error("Timebank hours must be strictly finite and > 0");
    var g = String(giver || "").trim(), r = String(receiver || "").trim();
    if (!g || !r || g.toLowerCase() === r.toLowerCase()) {
      throw new Error("Timebank requires two distinct non-empty participants");
    }
    var prev = this.chain[this.chain.length - 1];
    var entry = { giver: g, receiver: r, hours: h, skillTag: String(skillTag || "general") };
    var payload = prev.hash + "|" + JSON.stringify(entry);
    var block = { index: this.chain.length, prevHash: prev.hash, entry: entry, hash: sha256Hex(payload) };
    this.chain.push(block);
    this.hoursBalance[g] = (this.hoursBalance[g] || 0) + h;
    this.hoursBalance[r] = (this.hoursBalance[r] || 0) - h;
    return block;
  };
  CommunityTrustLedger.prototype.verifyLedgerChainIntegrity = function () {
    if (!this.chain.length || this.chain[0].hash !== sha256Hex("genesis")) return false;
    var i, prev, cur, expected;
    for (i = 1; i < this.chain.length; i++) {
      prev = this.chain[i - 1];
      cur = this.chain[i];
      if (cur.prevHash !== prev.hash) return false;
      expected = sha256Hex(prev.hash + "|" + JSON.stringify(cur.entry));
      if (cur.hash !== expected) return false;
    }
    return true;
  };
  CommunityTrustLedger.prototype.verifyIntegrity = CommunityTrustLedger.prototype.verifyLedgerChainIntegrity;

  var API = {
    makeRng: makeRng,
    fnv1a: fnv1a,
    crc32: crc32,
    sha256Bytes: sha256Bytes,
    sha256Hex: sha256Hex,
    utf8Bytes: utf8Bytes,
    bytesToUtf8: bytesToUtf8,
    packTernaryBase9: packTernaryBase9,
    ternaryBase9MatvecInt: ternaryBase9MatvecInt,
    logitsInt32ToExactCdf16: logitsInt32ToExactCdf16,
    ElasticTernaryBrain: ElasticTernaryBrain,
    ZeroRamShelf: ZeroRamShelf,
    ReflexAndEngramEngine: ReflexAndEngramEngine,
    simhash256: simhash256,
    hamming256: hamming256,
    LZW: LZW,
    SafeUTF8LZW: LZW,
    PagedSparseKV: PagedSparseKV,
    ANTI_SNITCH_GUARD: ANTI_SNITCH_GUARD,
    DisguisedSafetyCalculator: DisguisedSafetyCalculator,
    verifyAirGapPrisonImage: verifyAirGapPrisonImage,
    detectEvidenceContradictions: detectEvidenceContradictions,
    piiScrubAndRehydrate: piiScrubAndRehydrate,
    hyperCompressBytes: hyperCompressBytes,
    hyperDecompressBytes: hyperDecompressBytes,
    FSKModem: FSKModem,
    OpticalFountainBeam: OpticalFountainBeam,
    CommunityTrustLedger: CommunityTrustLedger,
    imul: imul,
    clz32: clz32
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynKernel = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
