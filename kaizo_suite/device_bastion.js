/*
 * device_bastion.js — Pure-Software Physical Peripheral, Bus & USB Defense Engine
 * Bit-exact architectural mirror of device_bastion.c:
 *   1. RFC 8439 ChaCha20 Stream Cipher + Keyed 128-Bit Rolling-Counter Wire MAC
 *   2. Constant-Time MAC Verification + Exponential Anti-Fuzzer Tar-Pit
 *   3. Instantaneous Tamper Switch Volatile Key Zeroizer
 *   4. Composite BadUSB Interface-Class Blocker (catches hidden 0x03 HID / 0x02 NICs)
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');

  function rotl32(x, n) { return ((x << n) | (x >>> (32 - n))) >>> 0; }

  function secureZeroBytes(u8) {
    if (!u8) return;
    for (var i = 0; i < u8.length; i++) u8[i] = 0;
  }

  function constantTimeEq(a, b, len) {
    var diff = 0;
    for (var i = 0; i < len; i++) diff |= (a[i] ^ b[i]);
    return diff === 0;
  }

  function qr(w, a, b, c, d) {
    w[a] = (w[a] + w[b]) >>> 0; w[d] = rotl32(w[d] ^ w[a], 16);
    w[c] = (w[c] + w[d]) >>> 0; w[b] = rotl32(w[b] ^ w[c], 12);
    w[a] = (w[a] + w[b]) >>> 0; w[d] = rotl32(w[d] ^ w[a], 8);
    w[c] = (w[c] + w[d]) >>> 0; w[b] = rotl32(w[b] ^ w[c], 7);
  }

  /* RFC 8439 ChaCha20 64-byte keystream block */
  function chacha20Block(key32, counter, nonce12) {
    var st = new Uint32Array(16), wk = new Uint32Array(16);
    st[0] = 0x61707865; st[1] = 0x3320646e; st[2] = 0x79622d32; st[3] = 0x6b206574;
    var dvK = new DataView(key32.buffer, key32.byteOffset, 32);
    var dvN = new DataView(nonce12.buffer, nonce12.byteOffset, 12);
    for (var i = 0; i < 8; i++) st[4 + i] = dvK.getUint32(i * 4, true);
    st[12] = counter >>> 0;
    for (var j = 0; j < 3; j++) st[13 + j] = dvN.getUint32(j * 4, true);

    wk.set(st);
    for (var r = 0; r < 10; r++) {
      qr(wk,0,4,8,12); qr(wk,1,5,9,13); qr(wk,2,6,10,14); qr(wk,3,7,11,15);
      qr(wk,0,5,10,15); qr(wk,1,6,11,12); qr(wk,2,7,8,13); qr(wk,3,4,9,14);
    }
    var out = new Uint8Array(64), dvO = new DataView(out.buffer);
    for (var k = 0; k < 16; k++) dvO.setUint32(k * 4, (wk[k] + st[k]) >>> 0, true);
    return out;
  }

  /* Fix Landmine #2: Zero-GC 32-bit ChaCha-ARX Bus MAC128 (100% bit-identical to device_bastion.c!) */
  var _macScratch4 = new Uint32Array(4);
  function computeBusMac128(key32, nonce12, ciphertext) {
    var b0 = chacha20Block(key32, 0, nonce12);
    var dv = new DataView(b0.buffer);
    _macScratch4[0] = (dv.getUint32(0, true) ^ 0x736f6d65) >>> 0;
    _macScratch4[1] = (dv.getUint32(4, true) ^ 0x70736575) >>> 0;
    _macScratch4[2] = (dv.getUint32(8, true) ^ 0x646f7261) >>> 0;
    _macScratch4[3] = (dv.getUint32(12, true) ^ 0x6e646f6d) >>> 0;
    for (var i = 0; i < ciphertext.length; i++) {
      _macScratch4[0] = (_macScratch4[0] + ciphertext[i] + Math.imul(i + 1, 0x9E3779B1)) >>> 0;
      qr(_macScratch4, 0, 1, 2, 3);
    }
    _macScratch4[2] = (_macScratch4[2] ^ ciphertext.length) >>> 0;
    qr(_macScratch4, 0, 1, 2, 3);
    qr(_macScratch4, 0, 1, 2, 3);
    var tag = new Uint8Array(16), dvT = new DataView(tag.buffer);
    dvT.setUint32(0, _macScratch4[0], true); dvT.setUint32(4, _macScratch4[1], true);
    dvT.setUint32(8, _macScratch4[2], true); dvT.setUint32(12, _macScratch4[3], true);
    _macScratch4.fill(0);
    return tag;
  }

  function createBastionPair(secretBytes32, sessionBytes4) {
    function makeEndpoint() {
      return {
        key: new Uint8Array(secretBytes32),
        sess: new Uint8Array(sessionBytes4),
        txSeq: 0,
        rxHighestSeq: 0,
        badStrikes: 0,
        lockoutTicks: 0,
        tamperedZeroed: false
      };
    }
    var host = makeEndpoint(), periph = makeEndpoint();

    return {
      host: host,
      peripheral: periph,
      sealCommand: function (cmdStr) {
        if (host.tamperedZeroed) return null;
        host.txSeq++;
        var nonce = new Uint8Array(12);
        nonce.set(host.sess, 0);
        new DataView(nonce.buffer).setUint32(4, host.txSeq, true);
        var ks = chacha20Block(host.key, 1, nonce);
        var ct = new Uint8Array(cmdStr.length);
        for (var i = 0; i < cmdStr.length; i++) ct[i] = (cmdStr.charCodeAt(i) & 0xFF) ^ ks[i];
        var mac = computeBusMac128(host.key, nonce, ct);
        secureZeroBytes(ks);
        return { session: new Uint8Array(host.sess), seq: host.txSeq, ciphertext: ct, mac: mac };
      },
      verifyAndOpen: function (frame) {
        if (periph.tamperedZeroed) return { ok: false, code: 'BUS_DENY_TAMPER_ZEROED' };
        if (periph.lockoutTicks > 0) {
          periph.lockoutTicks--;
          return { ok: false, code: 'BUS_DENY_TAR_PIT_LOCKOUT', cooldownRemaining: periph.lockoutTicks };
        }
        var nonce = new Uint8Array(12);
        nonce.set(periph.sess, 0);
        new DataView(nonce.buffer).setUint32(4, frame.seq >>> 0, true);
        var expMac = computeBusMac128(periph.key, nonce, frame.ciphertext);

        var sOk = constantTimeEq(frame.session, periph.sess, 4);
        var mOk = constantTimeEq(frame.mac, expMac, 16);
        var qOk = frame.seq > periph.rxHighestSeq;
        secureZeroBytes(expMac);

        if (!sOk || !mOk || !qOk) {
          periph.badStrikes++;
          if (periph.badStrikes >= 3) {
            var sh = Math.min(12, periph.badStrikes - 2);
            periph.lockoutTicks = (1 << (sh * 2));
          }
          return { ok: false, code: 'BUS_DENY_REPLAY_OR_BAD_MAC', lockoutTicks: periph.lockoutTicks };
        }
        periph.badStrikes = 0;
        periph.rxHighestSeq = frame.seq;
        var ks = chacha20Block(periph.key, 1, nonce), txt = '';
        for (var i = 0; i < frame.ciphertext.length; i++) txt += String.fromCharCode(frame.ciphertext[i] ^ ks[i]);
        secureZeroBytes(ks);
        return { ok: true, code: 'BUS_OK_AUTHENTICATED', seq: frame.seq, command: txt };
      },
      tripTamperSwitch: function () {
        secureZeroBytes(periph.key);
        secureZeroBytes(periph.sess);
        periph.tamperedZeroed = true;
        periph.lockoutTicks = 0x7FFFFFFF;
        return { wiped: periph.key.every(function (b) { return b === 0; }) };
      }
    };
  }

  /* USB Port-Topology & Composite Interface Blocker (0x03=HID Keyboard, 0x02=CDC Net, 0xE0=Wireless) */
  function verifyUsbPlug(rule, pluggedPort, vid, pid, interfaceClasses) {
    if (rule.port !== pluggedPort || rule.vid !== vid || rule.pid !== pid) {
      return { authorized: false, reason: 'PORT_OR_VID_PID_MISMATCH' };
    }
    for (var i = 0; i < interfaceClasses.length; i++) {
      var cls = interfaceClasses[i];
      if (rule.blockHiddenHidAndNet && (cls === 0x03 || cls === 0x02 || cls === 0xE0)) {
        return { authorized: false, reason: 'BLOCKED_COMPOSITE_BADUSB_HID_OR_NIC_INJECTION' };
      }
      if (cls !== rule.expectedClass) {
        return { authorized: false, reason: 'UNEXPECTED_INTERFACE_CLASS_0x' + cls.toString(16) };
      }
    }
    return { authorized: true, reason: 'VERIFIED_SINGLE_FUNCTION_PERIPHERAL' };
  }

  var API = {
    createBastionPair: createBastionPair,
    verifyUsbPlug: verifyUsbPlug,
    chacha20Block: chacha20Block,
    constantTimeEq: constantTimeEq,
    secureZeroBytes: secureZeroBytes
  };

  if (IS_NODE) {
    module.exports = API;
    if (require.main === module) {
      var key = new Uint8Array(32); for (var i = 0; i < 32; i++) key[i] = (i * 7 + 0x3C) & 0xFF;
      var pair = createBastionPair(key, new Uint8Array([0xA1, 0xB2, 0xC3, 0xD4]));
      var f1 = pair.sealCommand('VEND_SLOT:A4');
      console.log('=== DEVICE BASTION JS SELF-TEST ===');
      console.log('[1. Legit Bus]:', pair.verifyAndOpen(f1));
      console.log('[2. Replay Blocked]:', pair.verifyAndOpen(f1));
      var forged = { session: f1.session, seq: 99, ciphertext: new Uint8Array([1,2,3]), mac: f1.mac };
      pair.verifyAndOpen(forged); pair.verifyAndOpen(forged);
      console.log('[3. Fuzzer Tar-Pit]:', pair.verifyAndOpen(forged));
      console.log('[4. BadUSB Blocked]:', verifyUsbPlug({ port:'1-1.3', vid:0x04B8, pid:0x0202, expectedClass:0x07, blockHiddenHidAndNet:true }, '1-1.3', 0x04B8, 0x0202, [0x07, 0x03]));
      console.log('[5. Tamper Wipe]:', pair.tripTamperSwitch());
    }
  } else {
    root.KaizoDeviceBastion = API;
  }
})(typeof window !== 'undefined' ? window : global);
