/* evelyn_fec_mesh_cluster.js
 * Sovereign Zero-Dependency ES5 Offline Radio FEC, Encrypted Mesh & Cooperative Compute Cluster:
 *  1. Rate-1/2 K=5 Soft-Decision Viterbi FEC + 16-Row Block Burst Interleaver + Noise-Immune Omnivision-AFSK
 *  2. RFC 8439 Pure-JS ChaCha20 Stream Cipher + HMAC-SHA256 + 4-Icon Visual SAS Key Verification
 *  3. Multi-Hop Epidemic Mesh Router + Content-Addressed SHA-256 Offline Library DHT
 *  4. Battery-Safe, Speed-Weighted, Zero-Trust Verified Cooperative Compute Cluster
 */
(function (root) {
  "use strict";
  var K = (typeof module !== "undefined" && module.exports)
    ? require("./evelyn_kernel.js")
    : root.EvelynKernel;

  function parity8(x) {
    x ^= x >>> 4; x ^= x >>> 2; x ^= x >>> 1;
    return x & 1;
  }

  /* 1. SOFT-DECISION VITERBI FEC (K=5, RATE 1/2, G1=023=19, G2=035=29) + BURST INTERLEAVER */
  function convEncodeRateHalfK5(dataBytes) {
    var totalInputBits = dataBytes.length * 8 + 4;
    var codedBits = new Uint8Array(totalInputBits * 2);
    var state = 0, i, bit, reg;
    for (i = 0; i < totalInputBits; i++) {
      bit = (i < dataBytes.length * 8)
        ? ((dataBytes[i >> 3] >>> (7 - (i & 7))) & 1)
        : 0;
      reg = ((state << 1) | bit) & 0x1F;
      codedBits[i * 2]     = parity8(reg & 0x13);
      codedBits[i * 2 + 1] = parity8(reg & 0x1D);
      state = reg & 0x0F;
    }
    return codedBits;
  }

  function viterbiDecodeSoftK5(softLLR) {
    var steps = softLLR.length >> 1;
    var INF = 1e12;
    var pm = new Float64Array(16), nextPm = new Float64Array(16);
    var s, t, inBit, reg, c0, c1, y0, y1, bm, ns, cand;
    for (s = 1; s < 16; s++) pm[s] = INF;
    var prevState = new Uint8Array(steps * 16);
    var prevBit = new Uint8Array(steps * 16);

    for (t = 0; t < steps; t++) {
      for (s = 0; s < 16; s++) nextPm[s] = INF;
      y0 = softLLR[t * 2];
      y1 = softLLR[t * 2 + 1];
      for (s = 0; s < 16; s++) {
        if (pm[s] >= INF * 0.5) continue;
        for (inBit = 0; inBit <= 1; inBit++) {
          reg = ((s << 1) | inBit) & 0x1F;
          c0 = parity8(reg & 0x13) ? 1.0 : -1.0;
          c1 = parity8(reg & 0x1D) ? 1.0 : -1.0;
          bm = (y0 - c0) * (y0 - c0) + (y1 - c1) * (y1 - c1);
          ns = reg & 0x0F;
          cand = pm[s] + bm;
          if (cand < nextPm[ns]) {
            nextPm[ns] = cand;
            prevState[t * 16 + ns] = s;
            prevBit[t * 16 + ns] = inBit;
          }
        }
      }
      pm.set(nextPm);
    }

    var curState = 0;
    var bitsOut = new Uint8Array(steps);
    for (t = steps - 1; t >= 0; t--) {
      bitsOut[t] = prevBit[t * 16 + curState];
      curState = prevState[t * 16 + curState];
    }
    var nBytes = (steps - 4) >> 3;
    var out = new Uint8Array(Math.max(0, nBytes)), i;
    for (i = 0; i < out.length * 8; i++) {
      if (bitsOut[i]) out[i >> 3] |= (1 << (7 - (i & 7)));
    }
    return out;
  }

  function interleaveBits(bits, rows) {
    var R = rows || 16;
    var C = Math.ceil(bits.length / R);
    var paddedLen = R * C;
    var out = new Uint8Array(paddedLen), r, c, srcIdx;
    for (r = 0; r < R; r++) {
      for (c = 0; c < C; c++) {
        srcIdx = r * C + c;
        out[c * R + r] = srcIdx < bits.length ? bits[srcIdx] : 0;
      }
    }
    return { interleaved: out, origBitLen: bits.length, rows: R, cols: C };
  }

  function deinterleaveSoft(softArr, origBitLen, rows) {
    var R = rows || 16;
    var C = Math.ceil(origBitLen / R);
    var out = new Float32Array(origBitLen), r, c, dstIdx;
    for (r = 0; r < R; r++) {
      for (c = 0; c < C; c++) {
        dstIdx = r * C + c;
        if (dstIdx < origBitLen) out[dstIdx] = softArr[c * R + r] || 0;
      }
    }
    return out;
  }

  var UltraNoiseImmuneFSK = {
    modulateProtected: function (payloadBytes, sampleRate, baud) {
      var sr = sampleRate || 24000, bd = baud || 300;
      var spb = Math.floor(sr / bd);
      var c = K.crc32(payloadBytes);
      var raw = new Uint8Array(6 + payloadBytes.length);
      raw[0] = (payloadBytes.length >>> 8) & 255;
      raw[1] = payloadBytes.length & 255;
      raw.set(payloadBytes, 2);
      raw[2 + payloadBytes.length] = (c >>> 24) & 255;
      raw[3 + payloadBytes.length] = (c >>> 16) & 255;
      raw[4 + payloadBytes.length] = (c >>> 8) & 255;
      raw[5 + payloadBytes.length] = c & 255;

      var coded = convEncodeRateHalfK5(raw);
      var ilv = interleaveBits(coded, 16);

      var syncBytes = [0xAA, 0xAA, 0xD3, 0x91, (coded.length >>> 8) & 255, coded.length & 255];
      var headerBits = new Uint8Array(syncBytes.length * 8), i, b, bit, freq, step;
      for (i = 0; i < headerBits.length; i++) {
        headerBits[i] = (syncBytes[i >> 3] >>> (7 - (i & 7))) & 1;
      }

      var totalBits = headerBits.length + ilv.interleaved.length;
      var pcm = new Float32Array(totalBits * spb);
      var phase = 0;
      for (b = 0; b < totalBits; b++) {
        bit = b < headerBits.length ? headerBits[b] : ilv.interleaved[b - headerBits.length];
        freq = bit ? 1200 : 2200;
        step = (2 * Math.PI * freq) / sr;
        for (i = 0; i < spb; i++) {
          pcm[b * spb + i] = Math.sin(phase);
          phase += step;
        }
      }
      return pcm;
    },
    demodulateProtected: function (pcm, sampleRate, baud) {
      var sr = sampleRate || 24000, bd = baud || 300;
      var spb = Math.floor(sr / bd);
      var totalBits = Math.floor(pcm.length / spb);
      function goertzelMag(offset, targetHz) {
        var k = Math.round((spb * targetHz) / sr);
        var w = (2 * Math.PI * k) / spb;
        var coeff = 2 * Math.cos(w), s0 = 0, s1 = 0, s2 = 0, i;
        for (i = 0; i < spb; i++) { s0 = pcm[offset + i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
        return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2));
      }
      var llr = new Float32Array(totalBits), b, m1, m0;
      for (b = 0; b < totalBits; b++) {
        m1 = goertzelMag(b * spb, 1200);
        m0 = goertzelMag(b * spb, 2200);
        llr[b] = (m1 - m0) / (m1 + m0 + 1e-9);
      }
      var shift = 0, pos = -1;
      for (b = 0; b < totalBits; b++) {
        shift = (((shift << 1) | (llr[b] > 0 ? 1 : 0)) >>> 0);
        if (shift === 0xAAAAD391) { pos = b + 1; break; }
      }
      if (pos < 0 || pos + 16 > totalBits) return null;
      var codedLen = 0, k2;
      for (k2 = 0; k2 < 16; k2++) codedLen = (codedLen << 1) | (llr[pos + k2] > 0 ? 1 : 0);
      var R = 16, C = Math.ceil(codedLen / R);
      var ilvLen = R * C;
      if (pos + 16 + ilvLen > totalBits) return null;

      var rxSoftIlv = llr.subarray(pos + 16, pos + 16 + ilvLen);
      var deintSoft = deinterleaveSoft(rxSoftIlv, codedLen, 16);
      var raw = viterbiDecodeSoftK5(deintSoft);
      if (raw.length < 6) return null;
      var len = (raw[0] << 8) | raw[1];
      if (2 + len + 4 > raw.length) return null;
      var payload = raw.subarray(2, 2 + len);
      var rxCrc = ((raw[2 + len] << 24) | (raw[3 + len] << 16) | (raw[4 + len] << 8) | raw[5 + len]) >>> 0;
      if (K.crc32(payload) !== rxCrc) return null;
      return payload;
    }
  };

  /* 2. RFC 8439 PURE-JS CHACHA20 + HMAC-SHA256 + 4-ICON VISUAL SAS */
  function rotl32(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }
  function qround(x, a, b, c, d) {
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 16);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 12);
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 8);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 7);
  }

  function chacha20Block(key32, counter, nonce12) {
    var st = new Uint32Array(16);
    st[0] = 0x61707865; st[1] = 0x3320646e; st[2] = 0x79622d32; st[3] = 0x6b206574;
    var kv = new DataView(key32.buffer, key32.byteOffset, 32);
    var nv = new DataView(nonce12.buffer, nonce12.byteOffset, 12);
    var i;
    for (i = 0; i < 8; i++) st[4 + i] = kv.getUint32(i * 4, true);
    st[12] = counter >>> 0;
    st[13] = nv.getUint32(0, true);
    st[14] = nv.getUint32(4, true);
    st[15] = nv.getUint32(8, true);

    var wk = new Uint32Array(st);
    for (i = 0; i < 10; i++) {
      qround(wk, 0, 4, 8, 12); qround(wk, 1, 5, 9, 13);
      qround(wk, 2, 6, 10, 14); qround(wk, 3, 7, 11, 15);
      qround(wk, 0, 5, 10, 15); qround(wk, 1, 6, 11, 12);
      qround(wk, 2, 7, 8, 13); qround(wk, 3, 4, 9, 14);
    }
    var out = new Uint8Array(64);
    var ov = new DataView(out.buffer);
    for (i = 0; i < 16; i++) ov.setUint32(i * 4, (wk[i] + st[i]) >>> 0, true);
    return out;
  }

  function chacha20Xor(key32, nonce12, initialCounter, inputBytes) {
    var out = new Uint8Array(inputBytes.length);
    var fullBlocks = Math.ceil(inputBytes.length / 64);
    var b, ks, base, rem, i;
    for (b = 0; b < fullBlocks; b++) {
      ks = chacha20Block(key32, (initialCounter + b) >>> 0, nonce12);
      base = b * 64;
      rem = Math.min(64, inputBytes.length - base);
      for (i = 0; i < rem; i++) out[base + i] = inputBytes[base + i] ^ ks[i];
    }
    return out;
  }

  function hmacSha256Hex(keyBytes, messageBytes) {
    var k = keyBytes.length > 64 ? K.sha256Bytes(keyBytes) : keyBytes;
    var kPad = new Uint8Array(64);
    kPad.set(k);
    var ipad = new Uint8Array(64 + messageBytes.length);
    var opad = new Uint8Array(64 + 32);
    var i;
    for (i = 0; i < 64; i++) { ipad[i] = kPad[i] ^ 0x36; opad[i] = kPad[i] ^ 0x5c; }
    ipad.set(messageBytes, 64);
    var inner = K.sha256Bytes(ipad);
    opad.set(inner, 64);
    return K.sha256Hex(opad);
  }

  var SAS_ICONS = [
    "\u2600\uFE0F Sun", "\uD83C\uDF33 Tree", "\u26F5 Boat", "\uD83D\uDD14 Bell",
    "\u2B50 Star", "\uD83D\uDC1F Fish", "\uD83D\uDD11 Key", "\uD83D\uDCD6 Book",
    "\uD83C\uDF3E Wheat", "\uD83D\uDD25 Flame", "\uD83C\uDFD4\uFE0F Peak", "\uD83D\uDCA7 Drop",
    "\uD83E\uDDED Compass", "\u2693 Anchor", "\uD83C\uDFE0 Home", "\uD83D\uDEE1\uFE0F Shield"
  ];
  function visualSasIcons4(sharedKeyBytes) {
    var d = K.sha256Bytes(sharedKeyBytes);
    return [SAS_ICONS[d[0] & 15], SAS_ICONS[(d[0] >> 4) & 15], SAS_ICONS[d[1] & 15], SAS_ICONS[(d[1] >> 4) & 15]];
  }

  /* 3. MULTI-HOP EPIDEMIC MESH ROUTER + CONTENT-ADDRESSED OFFLINE DHT */
  function EvelynMeshNode(nodeId, sharedMeshKey32) {
    this.nodeId = nodeId;
    this.key32 = sharedMeshKey32;
    this.seenPacketIds = Object.create(null);
    this.seenOrder = [];
    this.neighbors = [];
    this.inbox = [];
    this.dhtBlobs = Object.create(null);
  }
  EvelynMeshNode.prototype.connectPeer = function (peerNode) {
    if (this.neighbors.indexOf(peerNode) === -1) this.neighbors.push(peerNode);
    if (peerNode.neighbors.indexOf(this) === -1) peerNode.neighbors.push(this);
  };
  EvelynMeshNode.prototype.publishDhtArtifact = function (bytes) {
    var cid = K.sha256Hex(bytes);
    this.dhtBlobs[cid] = new Uint8Array(bytes);
    return cid;
  };
  EvelynMeshNode.prototype.sendEncrypted = function (destId, plaintextStr, maxHops, nonceSeed) {
    var nonce = new Uint8Array(12);
    var dv = new DataView(nonce.buffer);
    dv.setUint32(0, K.fnv1a(this.nodeId), true);
    dv.setUint32(4, (nonceSeed || 1) >>> 0, true);
    dv.setUint32(8, K.fnv1a(plaintextStr), true);

    var pt = K.utf8Bytes(plaintextStr);
    var ct = chacha20Xor(this.key32, nonce, 1, pt);
    var pktId = K.sha256Hex(ct).slice(0, 16);
    var mac = hmacSha256Hex(this.key32, ct);
    var pkt = { pktId: pktId, src: this.nodeId, dst: destId, ttl: maxHops || 5, nonce: nonce, ct: ct, mac: mac };
    this.receivePacket(pkt);
    return pktId;
  };
  EvelynMeshNode.prototype.receivePacket = function (pkt) {
    if (this.seenPacketIds[pkt.pktId] || pkt.ttl < 0) return false;
    if (hmacSha256Hex(this.key32, pkt.ct) !== pkt.mac) return false;

    this.seenPacketIds[pkt.pktId] = true;
    this.seenOrder.push(pkt.pktId);
    if (this.seenOrder.length > 512) delete this.seenPacketIds[this.seenOrder.shift()];

    if (pkt.dst === this.nodeId || pkt.dst === "*") {
      var pt = chacha20Xor(this.key32, pkt.nonce, 1, pkt.ct);
      this.inbox.push({ from: pkt.src, text: K.bytesToUtf8(pt), pktId: pkt.pktId });
    }
    if (pkt.ttl > 0 && pkt.dst !== this.nodeId) {
      var fwd = {
        pktId: pkt.pktId, src: pkt.src, dst: pkt.dst,
        ttl: pkt.ttl - 1, nonce: pkt.nonce, ct: pkt.ct, mac: pkt.mac
      };
      var i;
      for (i = 0; i < this.neighbors.length; i++) this.neighbors[i].receivePacket(fwd);
    }
    return true;
  };
  EvelynMeshNode.prototype.fetchDhtArtifact = function (cid, maxDepth) {
    var visited = Object.create(null);
    var queue = [{ node: this, depth: 0 }], cur, blob, i, nb;
    visited[this.nodeId] = true;
    while (queue.length > 0) {
      cur = queue.shift();
      if (cur.node.dhtBlobs[cid]) {
        blob = cur.node.dhtBlobs[cid];
        if (K.sha256Hex(blob) === cid) {
          this.dhtBlobs[cid] = new Uint8Array(blob);
          return this.dhtBlobs[cid];
        }
      }
      if (cur.depth < (maxDepth || 4)) {
        for (i = 0; i < cur.node.neighbors.length; i++) {
          nb = cur.node.neighbors[i];
          if (!visited[nb.nodeId]) {
            visited[nb.nodeId] = true;
            queue.push({ node: nb, depth: cur.depth + 1 });
          }
        }
      }
    }
    return null;
  };

  /* 4. COOPERATIVE MULTI-DEVICE COMPUTE CLUSTER (BATTERY-SAFE + ZERO-TRUST VERIFIED) */
  function CooperativeComputeCoordinator(opts) {
    opts = opts || {};
    this.minBatteryPct = opts.minBatteryPct === undefined ? 40 : opts.minBatteryPct;
    this.workers = [];
    this.bannedPeerIds = Object.create(null);
  }
  CooperativeComputeCoordinator.prototype.registerWorker = function (w) {
    this.workers.push({
      id: w.id,
      batteryPct: w.batteryPct,
      isCharging: Boolean(w.isCharging),
      opsPerSec: Math.max(1, w.opsPerSec || 100),
      execFn: w.execFn
    });
  };
  CooperativeComputeCoordinator.prototype.eligibleWorkers = function () {
    var out = [], i, w;
    for (i = 0; i < this.workers.length; i++) {
      w = this.workers[i];
      if (this.bannedPeerIds[w.id]) continue;
      if (!w.isCharging && w.batteryPct < this.minBatteryPct) continue;
      out.push(w);
    }
    return out;
  };
  CooperativeComputeCoordinator.prototype.runVerifiedMapReduce = function (workItems, deterministicTaskFn, spotCheckMod) {
    var pool = this.eligibleWorkers();
    if (!pool.length) throw new Error("No battery-safe workers available in cluster");
    var totalSpeed = 0, i, w, cursor = 0, share, count, j, idx, inputVal, peerOut, spotMod, truth;
    for (i = 0; i < pool.length; i++) totalSpeed += pool[i].opsPerSec;

    var results = new Array(workItems.length);
    var completed = new Uint8Array(workItems.length);
    spotMod = spotCheckMod || 4;

    for (i = 0; i < pool.length && cursor < workItems.length; i++) {
      w = pool[i];
      share = (i === pool.length - 1)
        ? (workItems.length - cursor)
        : Math.max(1, Math.round((w.opsPerSec / totalSpeed) * workItems.length));
      count = Math.min(share, workItems.length - cursor);
      for (j = 0; j < count; j++) {
        idx = cursor + j;
        inputVal = workItems[idx];
        peerOut = w.execFn(inputVal);
        if ((j % spotMod) === 0) {
          truth = deterministicTaskFn(inputVal);
          if (peerOut !== truth) {
            this.bannedPeerIds[w.id] = true;
            break;
          }
        }
        results[idx] = peerOut;
        completed[idx] = 1;
      }
      cursor += count;
    }

    var healthy = this.eligibleWorkers();
    for (idx = 0; idx < workItems.length; idx++) {
      if (!completed[idx]) {
        results[idx] = healthy.length > 0
          ? healthy[idx % healthy.length].execFn(workItems[idx])
          : deterministicTaskFn(workItems[idx]);
        completed[idx] = 1;
      }
    }
    return {
      results: results,
      bannedRoguePeers: Object.keys(this.bannedPeerIds),
      activeWorkerCount: healthy.length
    };
  };

  var API = {
    convEncodeRateHalfK5: convEncodeRateHalfK5,
    viterbiDecodeSoftK5: viterbiDecodeSoftK5,
    interleaveBits: interleaveBits,
    deinterleaveSoft: deinterleaveSoft,
    UltraNoiseImmuneFSK: UltraNoiseImmuneFSK,
    chacha20Block: chacha20Block,
    chacha20Xor: chacha20Xor,
    hmacSha256Hex: hmacSha256Hex,
    visualSasIcons4: visualSasIcons4,
    EvelynMeshNode: EvelynMeshNode,
    CooperativeComputeCoordinator: CooperativeComputeCoordinator
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynFecMeshCluster = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
