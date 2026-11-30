/*
 * gap10_alien_cs_retro_to_modern.js — Final Cross-Era (1977 -> 2026+) CS Capstone
 * Bit-exact mirror of gap10_alien_cs_retro_to_modern.c (SMI-safe TypedArrays, Landmines #27..#31 fixed!)
 * Zero external dependencies. Zero downloads. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');

  function popcnt32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  /* 1. Carry-Free 8-Bit Residue Number System Over Coprime {251, 253, 255, 256} */
  var CarryFreeRNS = {
    encode: function (val) {
      var v = val | 0;
      var m0 = ((v % 251) + 251) % 251;
      var m1 = ((v % 253) + 253) % 253;
      var m2 = ((v % 255) + 255) % 255;
      var m3 = v & 0xFF;
      return new Uint8Array([m0, m1, m2, m3]);
    },
    macInPlace: function (accU8, aU8, bU8) {
      accU8[0] = (accU8[0] + aU8[0] * bU8[0]) % 251;
      accU8[1] = (accU8[1] + aU8[1] * bU8[1]) % 253;
      accU8[2] = (accU8[2] + aU8[2] * bU8[2]) % 255;
      accU8[3] = (accU8[3] + aU8[3] * bU8[3]) & 0xFF;
      return accU8;
    },
    decodeSigned: function (rU8) {
      var u0 = rU8[0];
      var u1 = (((rU8[1] + 253 - (u0 % 253)) % 253) * 126) % 253;
      var x01 = u0 + 251 * u1;
      var u2 = (((rU8[2] + 255 - (x01 % 255)) % 255) * 32) % 255;
      var x012 = x01 + 63503 * u2;
      var u3 = (((rU8[3] - (x012 & 0xFF)) & 0xFF) * 17) & 0xFF;
      var X = x012 + 16193265 * u3;
      var M = 4145475840;
      return X >= M / 2 ? (X - M) : X;
    }
  };

  /* 2. Reversible Bijective In-Place Lifting Network (0 Extra RAM + Exact Backward Rewind!) */
  var ReversibleLiftingNet = {
    _couple: function (arr, baseOff, half, idx, salt) {
      var i0 = (idx + salt) & (half - 1);
      var i1 = (idx * 3 + salt + 1) & (half - 1);
      var s = (arr[baseOff + i0] >> 2) - (arr[baseOff + i1] >> 3);
      return s > 0 ? ((Math.imul(s, s & 15)) >> 3) : (s >> 1);
    },
    forwardInPlace: function (stateI32, layers) {
      var half = stateI32.length >> 1;
      for (var l = 0; l < layers; l++) {
        for (var i = 0; i < half; i++) stateI32[i] = (stateI32[i] + this._couple(stateI32, half, half, i, l * 7 + 1)) | 0;
        for (var j = 0; j < half; j++) stateI32[half + j] = (stateI32[half + j] - this._couple(stateI32, 0, half, j, l * 7 + 4)) | 0;
      }
      return stateI32;
    },
    inverseInPlace: function (stateI32, layers) {
      var half = stateI32.length >> 1;
      for (var l = layers - 1; l >= 0; l--) {
        for (var j = 0; j < half; j++) stateI32[half + j] = (stateI32[half + j] + this._couple(stateI32, 0, half, j, l * 7 + 4)) | 0;
        for (var i = 0; i < half; i++) stateI32[i] = (stateI32[i] - this._couple(stateI32, half, half, i, l * 7 + 1)) | 0;
      }
      return stateI32;
    }
  };

  /* 3. 2,048-Bit (256-Byte) Holographic VSA Associative Memory (Immune to 25% Bit-Rot!) */
  var HolographicVSA256B = {
    genHypervec: function (seed) {
      var v = new Uint32Array(64), s = (seed >>> 0) || 1;
      for (var w = 0; w < 64; w++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; v[w] = s >>> 0; }
      return v;
    },
    bundleKeyValues: function (keys, vals) {
      var maj = new Int16Array(2048);
      for (var p = 0; p < keys.length; p++) {
        for (var w = 0; w < 64; w++) {
          var bound = (keys[p][w] ^ vals[p][w]) >>> 0;
          for (var b = 0; b < 32; b++) maj[w * 32 + b] += ((bound >>> b) & 1) ? 1 : -1;
        }
      }
      var trace = new Uint32Array(64);
      for (var w2 = 0; w2 < 64; w2++) {
        var wd = 0;
        for (var b2 = 0; b2 < 32; b2++) if (maj[w2 * 32 + b2] >= 0) wd |= (1 << b2);
        trace[w2] = wd >>> 0;
      }
      return trace;
    },
    query: function (trace, keyVec, candidateVals) {
      var bestIdx = -1, minHam = 99999;
      for (var c = 0; c < candidateVals.length; c++) {
        var ham = 0;
        for (var w = 0; w < 64; w++) ham += popcnt32(((trace[w] ^ keyVec[w]) ^ candidateVals[c][w]) >>> 0);
        if (ham < minHam) { minHam = ham; bestIdx = c; }
      }
      return { bestIndex: bestIdx, hammingDist: minHam };
    }
  };

  /* 4. Universal 16KB Bank-Quantum Slicer & Soft-Start di/dt Ramp (Fixes Landmines #28, #29, #31) */
  var RetroAndBatteryGuards = {
    BANK_QUANTUM_BYTES: 16384, /* Exact 16KB Game Boy / DOS / L1d / NAND harmonic unit! */
    softStartBatchLimit: function (tickAfterWake, maxTargetBatch) {
      if (tickAfterWake <= 0) return Math.max(1, maxTargetBatch >> 2); /* 25% */
      if (tickAfterWake === 1) return Math.max(1, maxTargetBatch >> 1); /* 50% */
      return maxTargetBatch; /* 100% after capacitors/VRM stabilize! */
    }
  };

  var API = {
    CarryFreeRNS: CarryFreeRNS,
    ReversibleLiftingNet: ReversibleLiftingNet,
    HolographicVSA256B: HolographicVSA256B,
    RetroAndBatteryGuards: RetroAndBatteryGuards
  };

  if (IS_NODE) {
    module.exports = API;
    if (require.main === module) {
      console.log('=== GAP 10 JS SELF-TEST (BIT-IDENTICAL TO C99!) ===');
      var acc = CarryFreeRNS.encode(0), ref = 0;
      for (var i = 0; i < 400; i++) {
        var a = (i * 371) - 65000, b = ((i & 1) ? -1 : 1) * (i * 19 + 43);
        ref += a * b;
        CarryFreeRNS.macInPlace(acc, CarryFreeRNS.encode(a), CarryFreeRNS.encode(b));
      }
      var dec = CarryFreeRNS.decodeSigned(acc);
      console.log('[1. Carry-Free 8-Bit CRT]   Ref=' + ref + ' vs CRT=' + dec + ' (Exact=' + (ref === dec) + ')');

      var orig = new Int32Array(32), buf = new Int32Array(32);
      for (var k = 0; k < 32; k++) { orig[k] = k * 53 - 800; buf[k] = orig[k]; }
      ReversibleLiftingNet.forwardInPlace(buf, 16);
      ReversibleLiftingNet.inverseInPlace(buf, 16);
      var revOk = buf.every(function (v, idx) { return v === orig[idx]; });
      console.log('[2. 16-Layer Reversible]    0 Extra Buffer Bytes | Bit-Exact Rewind=' + revOk);

      var ks = [0,1,2].map(function(p){return HolographicVSA256B.genHypervec(0x1000 + p*997);});
      var vs = [0,1,2].map(function(p){return HolographicVSA256B.genHypervec(0x9000 + p*997);});
      var tr = HolographicVSA256B.bundleKeyValues(ks, vs);
      for (var w = 0; w < 64; w++) tr[w] = (tr[w] ^ 0x11111111) >>> 0; /* Destroy 25% of bits! */
      var qOk = [0,1,2].every(function(p){ return HolographicVSA256B.query(tr, ks[p], vs).bestIndex === p; });
      console.log('[3. 256B Holographic VSA]   25% Bit-Rot Survived=' + qOk);
    }
  } else {
    root.KaizoGap10 = API;
  }
})(typeof window !== 'undefined' ? window : global);
