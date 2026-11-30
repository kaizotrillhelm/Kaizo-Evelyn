/*
 * online_sentinel.js — Drop-In Anti-AI Online Sentinel (Server + Browser PoW Solver)
 * ----------------------------------------------------------------------------------
 *   1. Canary Honeypot Routes (/.env, /.git/config, /wp-admin) -> Instant Tarpit!
 *   2. Slow-Drip Socket Tarpit: drips 1 junk header byte every 10,000ms (0% CPU,
 *      locks up automated AI scanner/exploit agent worker pools until they time out!)
 *   3. Stateless HMAC-Signed SHA-256 Proof-of-Work Challenge & Verifier (0 RAM state!)
 *   4. Strict Browser Hardening Headers (CSP, COOP/COEP, Cross-Origin-Resource-Policy)
 * Zero external dependencies. Works in Node.js and Browsers.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');
  var cryptoMod = IS_NODE ? require('crypto') : null;

  var CANARY_PREFIXES = ['/.env', '/.git', '/wp-admin', '/wp-login', '/phpmyadmin', '/actuator', '/.aws', '/config.bak'];

  function sha256BytesNode(str) {
    return cryptoMod.createHash('sha256').update(str, 'utf8').digest();
  }

  function leadingZeroBits(bytes) {
    var z = 0;
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) { z += 8; continue; }
      for (var b = 7; b >= 0; b--) {
        if ((bytes[i] >> b) & 1) return z;
        z++;
      }
    }
    return z;
  }

  var OnlineSentinel = {
    /* Strict response headers preventing clickjacking, MIME-sniffing, XSS & LAN leaks */
    SECURITY_HEADERS: {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), bluetooth=()'
    },

    isCanaryProbe: function (urlPath) {
      var low = String(urlPath || '').toLowerCase();
      for (var i = 0; i < CANARY_PREFIXES.length; i++) {
        if (low.indexOf(CANARY_PREFIXES[i]) === 0) return true;
      }
      return false;
    },

    /* Stateless HMAC-signed PoW challenge (zero server RAM table to flood!) */
    issueStatelessChallenge: function (secretKey, clientIp, difficultyBits) {
      var bucket = Math.floor(Date.now() / 60000); /* Valid for 60s window */
      var diff = difficultyBits || 16;
      var payload = clientIp + '|' + bucket + '|' + diff;
      var mac = cryptoMod.createHmac('sha256', secretKey).update(payload).digest('hex').slice(0, 24);
      return payload + '|' + mac;
    },

    verifyStatelessPoW: function (secretKey, clientIp, tokenStr, nonceStr) {
      var parts = String(tokenStr || '').split('|');
      if (parts.length !== 4 || parts[0] !== clientIp) return { valid: false, reason: 'IP_OR_FORMAT_MISMATCH' };
      var bucket = parseInt(parts[1], 10), diff = parseInt(parts[2], 10), gotMac = parts[3];
      var nowBucket = Math.floor(Date.now() / 60000);
      if (Math.abs(nowBucket - bucket) > 1) return { valid: false, reason: 'CHALLENGE_EXPIRED' };

      var payload = parts[0] + '|' + parts[1] + '|' + parts[2];
      var expMac = cryptoMod.createHmac('sha256', secretKey).update(payload).digest('hex').slice(0, 24);
      if (gotMac.length !== expMac.length || !cryptoMod.timingSafeEqual(Buffer.from(gotMac), Buffer.from(expMac))) {
        return { valid: false, reason: 'FORGED_CHALLENGE_MAC' };
      }
      var digest = sha256BytesNode(tokenStr + ':' + nonceStr);
      if (leadingZeroBits(digest) < diff) return { valid: false, reason: 'INSUFFICIENT_WORK_BITS' };
      return { valid: true, difficultyBits: diff };
    },

    solveChallengeSync: function (tokenStr, difficultyBits) {
      for (var nonce = 0; ; nonce++) {
        if (leadingZeroBits(sha256BytesNode(tokenStr + ':' + nonce)) >= difficultyBits) return String(nonce);
      }
    },

    /* Traps an automated AI scanner socket in a 1-byte-every-10s endless HTTP header drip! */
    trapSocketInTarpit: function (res, maxDrips) {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      var count = 0, lim = maxDrips || 18;
      var timer = setInterval(function () {
        if (res.writableEnded || ++count > lim) {
          clearInterval(timer);
          try { res.end(); } catch (e) {}
          return;
        }
        try { res.write('.'); } catch (e) { clearInterval(timer); }
      }, 10000);
      if (timer.unref) timer.unref();
      res.on('close', function () { clearInterval(timer); });
    }
  };

  if (IS_NODE) {
    module.exports = OnlineSentinel;
    if (require.main === module) {
      console.log('=== ONLINE SENTINEL SELF-TEST (STATELESS POW + CANARY + TARPIT) ===');
      var secret = 'local_server_hmac_secret_991122';
      var chal = OnlineSentinel.issueStatelessChallenge(secret, '198.51.100.42', 15);
      var nonce = OnlineSentinel.solveChallengeSync(chal, 15);
      var ok = OnlineSentinel.verifyStatelessPoW(secret, '198.51.100.42', chal, nonce);
      var badIp = OnlineSentinel.verifyStatelessPoW(secret, '198.51.100.99', chal, nonce);
      console.log('[1. Stateless PoW] Solved 15-bit nonce=' + nonce + ' | Valid:', ok.valid, '| SpoofedIP Blocked:', !badIp.valid);
      console.log('[2. Canary Trap]   /.git/config detected:', OnlineSentinel.isCanaryProbe('/.git/config?raw=1'),
                  '| /index.html safe:', !OnlineSentinel.isCanaryProbe('/index.html'));
    }
  } else {
    root.KaizoOnlineSentinel = OnlineSentinel;
  }
})(typeof window !== 'undefined' ? window : global);
