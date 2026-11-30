/* evelyn_ktn_ledger.js - Knowledge Time Neuron (KTN) Epistemic Provenance, Quarantine & Abstention.
   Plain ES5, zero dependencies (includes self-contained FIPS 180-4 SHA-256). Works in Node and browsers.

   Adapted for Evelyn Sovereign Quartet (CandOR Castle Defense + Evelyn Medical Safety + ROY3 / .tlora):
     1. 192-bit KID (birthTick, birthTimeMs, seq -> 32-char base64url; "no KID, no read, no write").
     2. Append-Only SHA-256 KRecord Chain: assertions live on knowledge-time intervals [k_start, k_end).
        Closing an interval is the ONLY mutation; k_end is excluded from the row hash and verified via
        interval contiguity. Parameterized authority grid (default 0.1, supports 0.01..0.0001 — fixing KTN Gap 12).
     3. Source Pipeline, Per-Source Firewall Damage Pot, & Tail Healing Schedules (FAST 0.05, SLOW 0.01,
        PERMANENT 0.00 priced strictly per clean consolidation tick, never per SGD step).
     4. SignalRegulator & TraceFlip Controller (fixing KTN Gap 5): fast live trace vs. ratcheting slow
        consolidated trace (alpha=0.8), seamless crossing handoff, and instant flip-to-slow on poison.
     5. Zero-Hot-Path-Cost ROY3 Integration: folds per-row authority gain directly into Roy3Model's
        existing per-row float32 scale (effective_scale = base_scale * authority_gain), supports C2C
        provenance bundle transfer, lineage WHERE queries, null-run quarantine, and Support-Aware
        Mathematical Abstention (hedging/declining when winning logit support comes from quarantined
        or sub-floor authority assertions; intentionally omits the standalone sigmoid scar bias per KTN Gap 8). */
(function (root) {
  "use strict";

  /* ======================================================================
     1. SELF-CONTAINED FIPS 180-4 SHA-256 & 192-BIT BASE64URL KID
     ====================================================================== */
  var K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8Bytes(str) {
    var s = String(str || ""), out = [], i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
      else { out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
    }
    return out;
  }

  function sha256Hex(input) {
    var bytes = (input instanceof Uint8Array) ? Array.prototype.slice.call(input) : utf8Bytes(input);
    var bitLenHi = Math.floor((bytes.length * 8) / 4294967296);
    var bitLenLo = (bytes.length * 8) >>> 0;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    bytes.push(
      (bitLenHi >>> 24) & 0xff, (bitLenHi >>> 16) & 0xff, (bitLenHi >>> 8) & 0xff, bitLenHi & 0xff,
      (bitLenLo >>> 24) & 0xff, (bitLenLo >>> 16) & 0xff, (bitLenLo >>> 8) & 0xff, bitLenLo & 0xff
    );

    var H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
    var H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
    var W = new Int32Array(64), off, i;

    for (off = 0; off < bytes.length; off += 64) {
      for (i = 0; i < 16; i++) {
        var j = off + i * 4;
        W[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) | 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        var s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      var a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + K256[i] + W[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H0 = (H0 + a) | 0; H1 = (H1 + b) | 0; H2 = (H2 + c) | 0; H3 = (H3 + d) | 0;
      H4 = (H4 + e) | 0; H5 = (H5 + f) | 0; H6 = (H6 + g) | 0; H7 = (H7 + h) | 0;
    }

    function hex32(v) { return ("00000000" + (v >>> 0).toString(16)).slice(-8); }
    return hex32(H0) + hex32(H1) + hex32(H2) + hex32(H3) + hex32(H4) + hex32(H5) + hex32(H6) + hex32(H7);
  }

  var B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  function writeU64BE(buf, off, val) {
    var hi = Math.floor(val / 4294967296) >>> 0;
    var lo = (val >>> 0);
    buf[off] = (hi >>> 24) & 0xff; buf[off + 1] = (hi >>> 16) & 0xff;
    buf[off + 2] = (hi >>> 8) & 0xff; buf[off + 3] = hi & 0xff;
    buf[off + 4] = (lo >>> 24) & 0xff; buf[off + 5] = (lo >>> 16) & 0xff;
    buf[off + 6] = (lo >>> 8) & 0xff; buf[off + 7] = lo & 0xff;
  }

  /* 24 bytes (192 bits) -> exact 32-char base64url KID */
  function mintKID(birthTick, birthTimeMs, seq) {
    var raw = new Uint8Array(24);
    writeU64BE(raw, 0, Math.max(0, Number(birthTick || 0)));
    writeU64BE(raw, 8, Math.max(0, Number(birthTimeMs !== undefined ? birthTimeMs : 1764288000000)));
    writeU64BE(raw, 16, Math.max(0, Number(seq || 0)));
    var out = "", i, n;
    for (i = 0; i < 24; i += 3) {
      n = (raw[i] << 16) | (raw[i + 1] << 8) | raw[i + 2];
      out += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63];
    }
    return out;
  }

  function isValidKID(kid) {
    return typeof kid === "string" && kid.length === 32 && /^[A-Za-z0-9\-_]{32}$/.test(kid);
  }

  function hashFloatRow(arr, scale) {
    var parts = [scale !== undefined ? Number(scale).toFixed(7) : "1.0000000"], i;
    var n = Math.min(arr ? arr.length : 0, 256);
    for (i = 0; i < n; i++) parts.push(Number(arr[i]).toFixed(5));
    return sha256Hex(parts.join(","));
  }

  /* ======================================================================
     2. TAIL HEALING SCHEDULES & PER-SOURCE FIREWALL DAMAGE POT
     ====================================================================== */
  var TAIL_SCHEDULES = {
    FAST: { name: "FAST", decayPerConsolidation: 0.05 },
    SLOW: { name: "SLOW", decayPerConsolidation: 0.01 },
    PERMANENT: { name: "PERMANENT", decayPerConsolidation: 0.00 }
  };

  function SourceFirewall(opts) {
    opts = opts || {};
    this.threshold = opts.threshold !== undefined ? Number(opts.threshold) : 3.0;
    this.releaseLine = opts.releaseLine !== undefined ? Number(opts.releaseLine) : 2.0;
    this.bleedPerCleanTick = opts.bleedPerCleanTick !== undefined ? Number(opts.bleedPerCleanTick) : 0.5;
    this.pots = Object.create(null);
    this.engaged = Object.create(null);
    this.knownBad = Object.create(null);
  }

  SourceFirewall.prototype.recordInjury = function (sourceId, amount) {
    var amt = amount !== undefined ? Number(amount) : 1.0;
    var cur = (this.pots[sourceId] || 0) + amt;
    this.pots[sourceId] = cur;
    if (cur >= this.threshold) {
      this.engaged[sourceId] = true;
      this.knownBad[sourceId] = true;
    }
    return { sourceId: sourceId, pot: cur, engaged: !!this.engaged[sourceId] };
  };

  SourceFirewall.prototype.bleedAll = function (amount) {
    var b = amount !== undefined ? Number(amount) : this.bleedPerCleanTick;
    var k;
    for (k in this.pots) {
      this.pots[k] = Math.max(0, this.pots[k] - b);
      if (this.engaged[k] && this.pots[k] <= this.releaseLine) {
        this.engaged[k] = false;
      }
    }
  };

  SourceFirewall.prototype.isQuarantined = function (sourceId) {
    return !!this.engaged[sourceId];
  };

  /* ======================================================================
     3. ONE-SIGNAL REGULATOR & TRACE-FLIP CONTROLLER (Fixes KTN Gap 5)
     ====================================================================== */
  function SignalRegulator(opts) {
    opts = opts || {};
    this.alpha = opts.alpha !== undefined ? Number(opts.alpha) : 0.8;
    this.crossingGap = opts.crossingGap !== undefined ? Number(opts.crossingGap) : 0.05;
    this.fastTrace = 0.0;
    this.slowTrace = 0.0;
    this.owner = "fast"; /* "fast" -> "slow" (single switch on crossing or poison flip) */
    this.poisonHaltedLive = false;
    this.boundaryCount = 0;
    this.history = [];
  }

  SignalRegulator.prototype.observeFastProbe = function (val) {
    this.fastTrace = Number(val);
    return this.currentSignal();
  };

  /* Consolidate advances slowTrace ONLY when clean/unhalted, ratcheting non-decreasingly */
  SignalRegulator.prototype.onConsolidation = function (seatedProbeValue) {
    this.boundaryCount++;
    var fastNow = Number(seatedProbeValue);
    this.fastTrace = fastNow;
    if (!this.poisonHaltedLive && fastNow > this.slowTrace) {
      this.slowTrace = this.slowTrace + this.alpha * (fastNow - this.slowTrace);
    }
    if (this.owner === "fast" && this.slowTrace >= (this.fastTrace - this.crossingGap)) {
      this.owner = "slow";
    }
    var sig = this.currentSignal();
    this.history.push({
      boundary: this.boundaryCount,
      fast: this.fastTrace,
      slow: this.slowTrace,
      owner: this.owner,
      signal: sig
    });
    return sig;
  };

  SignalRegulator.prototype.flipToSlowOnPoison = function () {
    this.owner = "slow";
    this.poisonHaltedLive = true;
    return { owner: this.owner, signal: this.slowTrace, poisonHaltedLive: true };
  };

  SignalRegulator.prototype.releaseAfterRepair = function () {
    this.poisonHaltedLive = false;
    return { owner: this.owner, signal: this.slowTrace, poisonHaltedLive: false };
  };

  SignalRegulator.prototype.currentSignal = function () {
    return this.owner === "slow" ? this.slowTrace : this.fastTrace;
  };

  /* ======================================================================
     4. KRECORD APPEND-ONLY LEDGER (Parameterized Grid, Lineage, Repair)
     ====================================================================== */
  function quantizeAuthority(val, gridStep) {
    var g = gridStep || 0.1;
    var clamped = Math.max(0.0, Math.min(1.0, Number(val)));
    var steps = Math.round(clamped / g);
    /* Avoid IEEE-754 tail noise like 0.6000000000000001 */
    return Number((steps * g).toFixed(8));
  }

  function isOnGrid(val, gridStep) {
    var g = gridStep || 0.1;
    var q = quantizeAuthority(val, g);
    return Math.abs(Number(val) - q) <= 1e-6;
  }

  function KRecordLedger(opts) {
    opts = opts || {};
    this.gridStep = opts.gridStep !== undefined ? Number(opts.gridStep) : 0.1;
    if (!(this.gridStep > 0 && this.gridStep <= 1.0)) throw new Error("KRecordLedger: invalid gridStep");
    this.birthAuthority = quantizeAuthority(opts.birthAuthority !== undefined ? opts.birthAuthority : 0.5, this.gridStep);
    this.authorityFloor = opts.authorityFloor !== undefined ? Number(opts.authorityFloor) : 0.3;
    this.tailSchedule = TAIL_SCHEDULES[opts.tail || "SLOW"] || TAIL_SCHEDULES.SLOW;
    this.k = 0;
    this.seqCounter = 0;
    this.kids = Object.create(null);       /* kid -> { kid, label, group, index, deficit, nullRun, activeSeq } */
    this.records = [];                     /* append-only array of assertion intervals */
    this.chainsByKid = Object.create(null);/* kid -> [record, ...] */
    this.sources = Object.create(null);    /* sourceId -> { authority, trusted } */
    this.firewall = opts.firewall || new SourceFirewall(opts.firewallOpts);
    this.regulator = opts.regulator || new SignalRegulator(opts.regulatorOpts);
    this.cleanConsolidationTicks = 0;
  }

  KRecordLedger.prototype.declareSource = function (sourceId, authority, opts) {
    opts = opts || {};
    this.sources[sourceId] = {
      id: String(sourceId),
      authority: Math.max(0.0, Math.min(1.0, Number(authority))),
      knownBad: !!opts.knownBad
    };
    if (opts.knownBad) this.firewall.knownBad[sourceId] = true;
    return this.sources[sourceId];
  };

  KRecordLedger.prototype.registerNeuron = function (meta) {
    meta = meta || {};
    this.seqCounter++;
    var kid = meta.kid || mintKID(this.k, meta.birthTimeMs !== undefined ? meta.birthTimeMs : 1764288000000, this.seqCounter);
    if (!isValidKID(kid)) throw new Error("KRecordLedger: invalid KID (no KID, no read, no write)");
    var info = {
      kid: kid,
      label: String(meta.label || ("row_" + this.seqCounter)),
      table: String(meta.table || "emb"),
      row: meta.row !== undefined ? (meta.row | 0) : (this.seqCounter - 1),
      deficit: 0.0,
      nullRun: false,
      activeRecord: null
    };
    this.kids[kid] = info;
    this.chainsByKid[kid] = [];
    return kid;
  };

  /* Compute seated authority from declared source pool + agreement bonus - bad-source dock - deficit */
  KRecordLedger.prototype.computePoolAuthority = function (sourcePool, extraDock, kidInfo) {
    var pool = sourcePool || [];
    if (!pool.length) {
      var baseEmpty = this.birthAuthority - (kidInfo ? kidInfo.deficit : 0) - (extraDock || 0);
      return quantizeAuthority(Math.min(0.9, Math.max(0.0, baseEmpty)), this.gridStep);
    }
    var sum = 0, i, sId, sMeta, hasBad = false, unique = Object.create(null), uCount = 0;
    for (i = 0; i < pool.length; i++) {
      sId = String(pool[i]);
      if (!unique[sId]) { unique[sId] = true; uCount++; }
      sMeta = this.sources[sId];
      sum += sMeta ? sMeta.authority : 0.5;
      if (this.firewall.knownBad[sId] || (sMeta && sMeta.knownBad)) hasBad = true;
    }
    var mean = sum / pool.length;
    if (uCount >= 2) mean += 0.1; /* multi-source agreement bonus */
    if (hasBad) mean -= 0.3;      /* known-bad source dock */
    mean = Math.min(0.9, Math.max(0.0, mean));
    var docked = mean - (extraDock || 0) - (kidInfo ? kidInfo.deficit : 0);
    return quantizeAuthority(Math.min(0.9, Math.max(0.0, docked)), this.gridStep);
  };

  /* Compute hash of an assertion row (k_end is EXCLUDED from hash per KTN Section 3.2!) */
  KRecordLedger.prototype._hashRecord = function (rec) {
    var payload = [
      rec.seq,
      rec.kid,
      rec.kStart,
      rec.valueHash,
      Number(rec.authority).toFixed(8),
      rec.status,
      rec.sourcePool.join("|"),
      Number(this.gridStep).toFixed(8),
      rec.prevHash
    ].join("::");
    return sha256Hex(payload);
  };

  /* Seat or record candidate assertion at consolidation boundary */
  KRecordLedger.prototype.consolidateRow = function (kid, valueHash, sourcePool, opts) {
    opts = opts || {};
    if (!isValidKID(kid) || !this.kids[kid]) {
      throw new Error("KRecordLedger.consolidateRow: unregistered or invalid KID");
    }
    var info = this.kids[kid];
    var pool = (sourcePool || []).map(String);
    var quarantinedByFirewall = false, i;
    for (i = 0; i < pool.length; i++) {
      if (this.firewall.isQuarantined(pool[i])) quarantinedByFirewall = true;
    }

    var proposedAuth = opts.explicitAuthority !== undefined
      ? quantizeAuthority(Number(opts.explicitAuthority) - info.deficit - (opts.dock || 0), this.gridStep)
      : this.computePoolAuthority(pool, opts.dock || 0, info);

    var chain = this.chainsByKid[kid];
    var prevRec = chain.length ? chain[chain.length - 1] : null;
    var prevHash = prevRec ? prevRec.hash : "0000000000000000000000000000000000000000000000000000000000000000";
    var standing = info.activeRecord;

    /* Authority Gate (KTN Section 3.2):
       Strictly weaker claim from an external source records as "candidate" only unless forceReseat (surgical repair). */
    var status = "seated";
    if (quarantinedByFirewall) {
      status = "null_run";
    } else if (standing && !opts.forceReseat && proposedAuth < standing.authority) {
      var sameSource = pool.length === 1 && standing.sourcePool.length === 1 && pool[0] === standing.sourcePool[0];
      if (!sameSource) status = "candidate";
    }

    this.k++;
    var kNow = this.k;

    /* Close previous standing interval ONLY if re-seating */
    if (status === "seated" && standing && standing.kEnd === null) {
      standing.kEnd = kNow;
    }

    var rec = {
      seq: this.records.length + 1,
      kid: kid,
      kStart: kNow,
      kEnd: (status === "seated") ? null : kNow, /* candidate / null_run closes immediately with 0 standing duration */
      valueHash: String(valueHash || ""),
      authority: status === "null_run" ? 0.0 : proposedAuth,
      status: status,
      sourcePool: pool,
      snapshotId: opts.snapshotId || null,
      prevHash: prevHash,
      hash: ""
    };
    rec.hash = this._hashRecord(rec);

    this.records.push(rec);
    chain.push(rec);
    if (status === "seated") {
      info.activeRecord = rec;
      info.nullRun = false;
    }
    return rec;
  };

  /* Clean consolidation tick: heals slow deficits along the configured tail schedule.
     Per KTN Section 3.2 ("Closing an interval is the only mutation"), when quantized authority
     advances upward, we close the prior interval and append a new sealed consolidation interval
     rather than mutating the sealed row's authority in place. */
  KRecordLedger.prototype.tickCleanConsolidation = function (probeVal) {
    this.cleanConsolidationTicks++;
    var decay = this.tailSchedule.decayPerConsolidation;
    var kid, info;
    for (kid in this.kids) {
      info = this.kids[kid];
      if (decay > 0 && info.deficit > 0 && !info.nullRun) {
        info.deficit = Math.max(0.0, Number((info.deficit - decay).toFixed(8)));
        if (info.activeRecord && info.activeRecord.repairedCeiling !== undefined) {
          var ceiling = info.activeRecord.repairedCeiling;
          var nextAuth = quantizeAuthority(
            Math.max(info.activeRecord.authority, ceiling - info.deficit),
            this.gridStep
          );
          if (nextAuth > info.activeRecord.authority + 1e-9) {
            var healedRec = this.consolidateRow(
              kid,
              info.activeRecord.valueHash,
              info.activeRecord.sourcePool,
              { explicitAuthority: ceiling, forceReseat: true }
            );
            healedRec.repairedCeiling = ceiling;
          }
        }
      }
    }
    this.firewall.bleedAll();
    if (probeVal !== undefined) this.regulator.onConsolidation(probeVal);
    return { cleanTicks: this.cleanConsolidationTicks, tail: this.tailSchedule.name };
  };

  KRecordLedger.prototype.setTailSchedule = function (tailName) {
    if (!TAIL_SCHEDULES[tailName]) throw new Error("Unknown tail schedule: " + tailName);
    this.tailSchedule = TAIL_SCHEDULES[tailName];
    return this.tailSchedule;
  };

  /* Lineage WHERE query: find every assertion interval whose sourcePool contains sourceId */
  KRecordLedger.prototype.queryLineage = function (sourceId, opts) {
    opts = opts || {};
    var target = String(sourceId);
    var matches = [], i, r;
    for (i = 0; i < this.records.length; i++) {
      r = this.records[i];
      if (opts.activeOnly && r.kEnd !== null) continue;
      if (r.sourcePool.indexOf(target) >= 0) matches.push(r);
    }
    return matches;
  };

  /* Expose source as poisoned: engage firewall, flip to slow trace, and null-run affected KIDs */
  KRecordLedger.prototype.exposePoisonedSource = function (sourceId, opts) {
    opts = opts || {};
    var sId = String(sourceId);
    var deficitPenalty = opts.deficitPenalty !== undefined ? Number(opts.deficitPenalty) : 0.30;
    this.firewall.knownBad[sId] = true;
    this.firewall.recordInjury(sId, opts.injuryPot !== undefined ? Number(opts.injuryPot) : this.firewall.threshold);
    this.regulator.flipToSlowOnPoison();

    var affected = this.queryLineage(sId, { activeOnly: false });
    var nulledKids = [], seen = Object.create(null), i, kid, info;
    for (i = 0; i < affected.length; i++) {
      kid = affected[i].kid;
      info = this.kids[kid];
      if (!info || seen[kid]) continue;
      /* Only null-run if the active standing assertion relies on the poisoned lineage */
      if (info.activeRecord && info.activeRecord.sourcePool.indexOf(sId) >= 0) {
        info.nullRun = true;
        info.deficit = Math.min(0.9, Number((info.deficit + deficitPenalty).toFixed(8)));
        seen[kid] = true;
        nulledKids.push(kid);
      }
    }
    return {
      sourceId: sId,
      lineageHits: affected.length,
      quarantinedKids: nulledKids,
      signalState: { owner: this.regulator.owner, poisonHaltedLive: this.regulator.poisonHaltedLive }
    };
  };

  /* Surgical repair: re-seat ONLY affected KIDs from clean sources; dock authority by slow deficit */
  KRecordLedger.prototype.markSurgicallyRepaired = function (kidsList, newValueHashes, cleanSourcePool, opts) {
    opts = opts || {};
    var repaired = [], i, kid, info, ceiling, rec;
    for (i = 0; i < kidsList.length; i++) {
      kid = kidsList[i];
      info = this.kids[kid];
      if (!info) continue;
      var rawClean = this.computePoolAuthority(cleanSourcePool, 0, { deficit: 0 });
      ceiling = rawClean;
      rec = this.consolidateRow(
        kid,
        (newValueHashes && newValueHashes[kid]) || "repaired_hash_" + this.k,
        cleanSourcePool,
        { forceReseat: true, dock: opts.repairDock || 0 }
      );
      rec.repairedCeiling = ceiling;
      info.nullRun = false;
      repaired.push(rec);
    }
    this.regulator.releaseAfterRepair();
    return repaired;
  };

  KRecordLedger.prototype.getGainForKid = function (kid) {
    var info = this.kids[kid];
    if (!info) throw new Error("KRecordLedger.getGainForKid: unknown KID");
    if (info.nullRun) return 0.0;
    if (!info.activeRecord) return this.birthAuthority;
    return info.activeRecord.authority;
  };

  /* Verify SHA-256 chain, prev-hash linkage, parameterized grid, and seated interval contiguity */
  KRecordLedger.prototype.verifyChain = function () {
    var i, r, expectedHash, kid, chain, lastSeatedEnd;
    for (i = 0; i < this.records.length; i++) {
      r = this.records[i];
      if (!isValidKID(r.kid)) {
        return { ok: false, error: "invalid KID at seq " + r.seq, seq: r.seq };
      }
      if (!isOnGrid(r.authority, this.gridStep)) {
        return { ok: false, error: "authority off the " + this.gridStep + " grid at seq " + r.seq, seq: r.seq };
      }
      expectedHash = this._hashRecord(r);
      if (r.hash !== expectedHash) {
        return { ok: false, error: "hash mismatch at row seq " + r.seq, seq: r.seq };
      }
    }
    for (kid in this.chainsByKid) {
      chain = this.chainsByKid[kid];
      lastSeatedEnd = null;
      for (i = 0; i < chain.length; i++) {
        r = chain[i];
        var wantPrev = i === 0
          ? "0000000000000000000000000000000000000000000000000000000000000000"
          : chain[i - 1].hash;
        if (r.prevHash !== wantPrev) {
          return { ok: false, error: "prevHash linkage broken at seq " + r.seq, seq: r.seq };
        }
        if (r.status === "seated") {
          if (lastSeatedEnd !== null && r.kStart !== lastSeatedEnd) {
            return { ok: false, error: "seated interval contiguity broken at seq " + r.seq, seq: r.seq };
          }
          lastSeatedEnd = r.kEnd;
        }
      }
    }
    return { ok: true, rowsVerified: this.records.length, k: this.k, gridStep: this.gridStep };
  };

  /* Cache-to-Cache (C2C) Provenance Bundle Transfer (KTN Section 6.6 / E5) */
  KRecordLedger.prototype.exportTransferBundle = function (senderId) {
    var entries = [], kid, info;
    for (kid in this.kids) {
      info = this.kids[kid];
      if (!info.activeRecord) continue;
      entries.push({
        table: info.table,
        row: info.row,
        label: info.label,
        valueHash: info.activeRecord.valueHash,
        senderAuthority: info.activeRecord.authority,
        sourcePool: info.activeRecord.sourcePool.slice(0),
        senderKid: kid
      });
    }
    return {
      senderId: String(senderId || "peer_node"),
      exportedAtK: this.k,
      gridStep: this.gridStep,
      entries: entries
    };
  };

  KRecordLedger.prototype.importTransferBundle = function (bundle, opts) {
    opts = opts || {};
    var transferDock = opts.transferDock !== undefined ? Number(opts.transferDock) : 0.1;
    var byTableRow = Object.create(null), k, inf;
    for (k in this.kids) {
      inf = this.kids[k];
      byTableRow[inf.table + ":" + inf.row] = k;
    }
    var imported = 0, i, e, targetKid, pool;
    var entries = (bundle && bundle.entries) || [];
    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      targetKid = byTableRow[e.table + ":" + e.row];
      if (!targetKid) {
        targetKid = this.registerNeuron({ table: e.table, row: e.row, label: e.label });
        byTableRow[e.table + ":" + e.row] = targetKid;
      }
      pool = e.sourcePool.slice(0);
      var tag = "transfer:" + String(bundle.senderId || "peer");
      if (pool.indexOf(tag) < 0) pool.push(tag);
      this.consolidateRow(targetKid, e.valueHash, pool, {
        explicitAuthority: e.senderAuthority,
        dock: transferDock,
        forceReseat: true
      });
      imported++;
    }
    return { importedRows: imported, transferDock: transferDock };
  };

  /* ======================================================================
     5. SUPPORT-AWARE MATHEMATICAL ABSTENTION & ZERO-COST ROY3 BINDING
     ====================================================================== */
  function softmaxProbs(logits) {
    var n = logits.length, maxV = -1e30, i, sum = 0.0;
    var probs = new Float32Array(n);
    for (i = 0; i < n; i++) if (logits[i] > maxV) maxV = logits[i];
    for (i = 0; i < n; i++) {
      var d = logits[i] - maxV;
      probs[i] = d < -60 ? 0.0 : Math.exp(d);
      sum += probs[i];
    }
    if (sum > 0) for (i = 0; i < n; i++) probs[i] /= sum;
    return probs;
  }

  /* Support-aware decline rule (KTN Section 6.5 & Scene 1):
     Declines when either:
       (a) pre-quarantine support ran predominantly through now-quarantined assertions
           (quarantinedSupportFraction >= maxQuarantinedSupport, default 0.50), OR
       (b) the winning token's active authority sits below authorityFloor AND confidence < minHedgeConfidence. */
  function evaluateSupportAbstention(rawUnmaskedLogits, gatedLogits, rowAuthorities, rowQuarantined, opts) {
    opts = opts || {};
    var authFloor = opts.authorityFloor !== undefined ? Number(opts.authorityFloor) : 0.30;
    var maxQuarSupport = opts.maxQuarantinedSupport !== undefined ? Number(opts.maxQuarantinedSupport) : 0.50;
    var minConf = opts.minConfidence !== undefined ? Number(opts.minConfidence) : 0.25;

    var rawProbs = rawUnmaskedLogits ? softmaxProbs(rawUnmaskedLogits) : null;
    var gatedProbs = softmaxProbs(gatedLogits);
    var n = gatedLogits.length, i;

    var winTok = 0, winProb = -1, rawWinTok = 0, rawWinProb = -1;
    var quarantinedMass = 0.0;
    for (i = 0; i < n; i++) {
      if (gatedProbs[i] > winProb) { winProb = gatedProbs[i]; winTok = i; }
      if (rawProbs) {
        if (rawProbs[i] > rawWinProb) { rawWinProb = rawProbs[i]; rawWinTok = i; }
        if (rowQuarantined && rowQuarantined[i]) quarantinedMass += rawProbs[i];
      }
    }

    var winAuth = (rowAuthorities && rowAuthorities[winTok] !== undefined) ? rowAuthorities[winTok] : 1.0;
    if (rawProbs && quarantinedMass >= maxQuarSupport) {
      return {
        abstained: true,
        answer: null,
        reason: "quarantined-support",
        quarantinedSupportFraction: Number(quarantinedMass.toFixed(6)),
        preNullWinner: rawWinTok,
        preNullConfidence: Number(rawWinProb.toFixed(6)),
        postNullWinner: winTok,
        postNullConfidence: Number(winProb.toFixed(6)),
        winnerAuthority: winAuth
      };
    }
    if (winAuth < authFloor || (rowQuarantined && rowQuarantined[winTok])) {
      return {
        abstained: true,
        answer: null,
        reason: "low-authority-floor",
        quarantinedSupportFraction: Number(quarantinedMass.toFixed(6)),
        postNullWinner: winTok,
        postNullConfidence: Number(winProb.toFixed(6)),
        winnerAuthority: winAuth
      };
    }
    if (winProb < minConf && winAuth <= 0.5) {
      return {
        abstained: true,
        answer: null,
        reason: "hedged-low-confidence",
        quarantinedSupportFraction: Number(quarantinedMass.toFixed(6)),
        postNullWinner: winTok,
        postNullConfidence: Number(winProb.toFixed(6)),
        winnerAuthority: winAuth
      };
    }
    return {
      abstained: false,
      answer: winTok,
      reason: null,
      quarantinedSupportFraction: Number(quarantinedMass.toFixed(6)),
      confidence: Number(winProb.toFixed(6)),
      winnerAuthority: winAuth
    };
  }

  /* Binds a KRecordLedger to a loaded Roy3Model with ZERO hot-path inference overhead:
     folds each output row's authority gain directly into Roy3Model's existing table.scale! */
  function attachToRoy3(model, ledger, opts) {
    opts = opts || {};
    if (!model || !model.loaded || !model.emb || !model.emb.scale) {
      throw new Error("attachToRoy3 requires a loaded non-streaming Roy3Model");
    }
    var led = ledger || new KRecordLedger(opts);
    var sourcePool = opts.initialSources || ["sovereign_clean_base"];
    if (!led.sources[sourcePool[0]]) {
      led.declareSource(sourcePool[0], opts.initialAuthority !== undefined ? opts.initialAuthority : 0.9);
    }

    var baseEmbScale = new Float32Array(model.emb.scale);
    var embKids = new Array(model.VOCAB);
    var rowAuthorities = new Float32Array(model.VOCAB);
    var rowQuarantined = new Uint8Array(model.VOCAB);
    var r, cols = model.emb.cols;

    for (r = 0; r < model.VOCAB; r++) {
      var rowSlice = model.emb.w.subarray(r * cols, (r + 1) * cols);
      var kid = led.registerNeuron({ table: "emb", row: r, label: "vocab_" + r });
      embKids[r] = kid;
      led.consolidateRow(kid, hashFloatRow(rowSlice, baseEmbScale[r]), sourcePool);
    }

    function syncScalesToRoy3() {
      for (var tok = 0; tok < model.VOCAB; tok++) {
        var k = embKids[tok];
        var info = led.kids[k];
        var g = led.getGainForKid(k);
        rowAuthorities[tok] = g;
        rowQuarantined[tok] = (info && info.nullRun) ? 1 : 0;
        model.emb.scale[tok] = baseEmbScale[tok] * g;
      }
    }
    syncScalesToRoy3();

    var binding = {
      ledger: led,
      embKids: embKids,
      baseEmbScale: baseEmbScale,
      rowAuthorities: rowAuthorities,
      rowQuarantined: rowQuarantined,
      syncScales: syncScalesToRoy3,
      tagRowsWithSource: function (rowIndices, sourceId, authority, tagOpts) {
        if (authority !== undefined && !led.sources[sourceId]) led.declareSource(sourceId, authority, tagOpts);
        for (var idx = 0; idx < rowIndices.length; idx++) {
          var ri = rowIndices[idx] | 0;
          if (ri < 0 || ri >= model.VOCAB) continue;
          var sl = model.emb.w.subarray(ri * cols, (ri + 1) * cols);
          led.consolidateRow(embKids[ri], hashFloatRow(sl, baseEmbScale[ri]), [sourceId], tagOpts || { forceReseat: true });
        }
        syncScalesToRoy3();
      },
      quarantineSource: function (sourceId, qOpts) {
        var res = led.exposePoisonedSource(sourceId, qOpts);
        syncScalesToRoy3();
        return res;
      },
      stepWithAbstention: function (tok, pos, absOpts) {
        /* Compute unmasked reference logits only when at least one row is quarantined */
        var anyQuar = false, qi;
        for (qi = 0; qi < rowQuarantined.length; qi++) { if (rowQuarantined[qi]) { anyQuar = true; break; } }
        var rawScores = null;
        if (anyQuar) {
          model.step(tok, pos, true);
          var gatedCopy = new Float32Array(model.score);
          rawScores = new Float32Array(model.VOCAB);
          for (qi = 0; qi < model.VOCAB; qi++) {
            if (rowAuthorities[qi] > 1e-8) {
              rawScores[qi] = gatedCopy[qi] / rowAuthorities[qi];
            } else {
              /* Recompute raw unmasked dot product for quarantined candidate row qi */
              var sDot = 0.0, offW = qi * cols, d;
              for (d = 0; d < cols; d++) sDot += model.emb.w[offW + d] * model.bh[d];
              rawScores[qi] = sDot * baseEmbScale[qi];
            }
          }
          return evaluateSupportAbstention(rawScores, gatedCopy, rowAuthorities, rowQuarantined, absOpts);
        }
        model.step(tok, pos, true);
        return evaluateSupportAbstention(null, model.score, rowAuthorities, rowQuarantined, absOpts);
      }
    };

    model._ktn = binding;
    return binding;
  }

  var API = {
    sha256Hex: sha256Hex,
    mintKID: mintKID,
    isValidKID: isValidKID,
    hashFloatRow: hashFloatRow,
    quantizeAuthority: quantizeAuthority,
    isOnGrid: isOnGrid,
    TAIL_SCHEDULES: TAIL_SCHEDULES,
    SourceFirewall: SourceFirewall,
    SignalRegulator: SignalRegulator,
    KRecordLedger: KRecordLedger,
    softmaxProbs: softmaxProbs,
    evaluateSupportAbstention: evaluateSupportAbstention,
    attachToRoy3: attachToRoy3
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynKTN = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
