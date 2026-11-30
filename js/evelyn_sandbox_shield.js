/* evelyn_sandbox_shield.js - Observe-then-enforce wrapper around a proposed sandbox change.
   A change is watched on known-good and known-bad calls, then enforced only when the good
   calls still pass and the bad calls still fail. Policy integrity is a CRC the tests check.
   No eBPF, no process attach, no exploit reproduction. Written fresh from Shirudo ideas.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  /* CRC32 (same polynomial family as stream pins). */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256), i, c, k;
    for (i = 0; i < 256; i++) {
      c = i;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff, i;
    bytes = bytes || [];
    for (i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ (bytes[i] & 0xff)) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function crcOfString(s) {
    var b = [], i;
    s = String(s || "");
    for (i = 0; i < s.length; i++) b.push(s.charCodeAt(i) & 0xff);
    return crc32(b);
  }

  function SandboxShield(opts) {
    opts = opts || {};
    this.policy = opts.policy || { name: "default", rules: [] };
    this.policyCrc = crcOfString(JSON.stringify(this.policy));
    this.enforced = false;
    this.lastObserve = null;
    this.original = opts.fn || null;
    this.candidate = null;
  }

  SandboxShield.prototype.setPolicy = function (policy) {
    this.policy = policy || { name: "default", rules: [] };
    this.policyCrc = crcOfString(JSON.stringify(this.policy));
    this.enforced = false;
    return this.policyCrc;
  };

  SandboxShield.prototype.verifyPolicy = function (expectedCrc) {
    return this.policyCrc === (expectedCrc >>> 0);
  };

  /* Observe: run goodCases (expect pass) and badCases (expect fail) through candidate. */
  SandboxShield.prototype.observe = function (candidate, goodCases, badCases) {
    goodCases = goodCases || [];
    badCases = badCases || [];
    this.candidate = candidate;
    var goodOk = 0, goodFail = 0, badOk = 0, badFail = 0, i, c, got, expect;
    for (i = 0; i < goodCases.length; i++) {
      c = goodCases[i];
      try {
        got = candidate.apply(null, c.args || []);
        expect = c.expect;
        if (typeof expect === "function" ? expect(got) : got === expect) goodOk++;
        else goodFail++;
      } catch (eG) { goodFail++; }
    }
    for (i = 0; i < badCases.length; i++) {
      c = badCases[i];
      try {
        got = candidate.apply(null, c.args || []);
        /* Bad case: either throws, or returns a value that fails the reject check. */
        if (c.expectFail) {
          if (typeof c.expectFail === "function" ? c.expectFail(got) : got === c.expectFail) badFail++;
          else badOk++; /* unexpectedly accepted */
        } else {
          badOk++; /* returned without failing */
        }
      } catch (eB) { badFail++; }
    }
    var allGood = goodFail === 0 && goodCases.length > 0;
    var allBad = badOk === 0 && badCases.length > 0;
    /* Stay off when a good call fails, or when a bad call is accepted. */
    var canEnforce = allGood && allBad;
    this.lastObserve = {
      goodOk: goodOk, goodFail: goodFail, badOk: badOk, badFail: badFail,
      canEnforce: canEnforce,
      policyCrc: this.policyCrc
    };
    this.enforced = false;
    return this.lastObserve;
  };

  SandboxShield.prototype.enforce = function () {
    if (!this.lastObserve || !this.lastObserve.canEnforce) {
      this.enforced = false;
      return { ok: false, reason: "observe did not clear; shield stays off" };
    }
    if (!this.verifyPolicy(this.policyCrc)) {
      this.enforced = false;
      return { ok: false, reason: "policy CRC mismatch" };
    }
    this.enforced = true;
    return { ok: true, fn: this.candidate };
  };

  SandboxShield.prototype.activeFn = function () {
    if (this.enforced && this.candidate) return this.candidate;
    return this.original;
  };

  SandboxShield.prototype.disable = function () {
    this.enforced = false;
    return this.original;
  };

  var API = {
    crc32: crc32,
    crcOfString: crcOfString,
    SandboxShield: SandboxShield
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSandboxShield = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
