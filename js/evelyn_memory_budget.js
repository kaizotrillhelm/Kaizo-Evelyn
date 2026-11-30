/* evelyn_memory_budget.js - Unified byte-budget ledger and deterministic memory-pressure
   controller for Evelyn's pure-ES5 engine.

   Written fresh from the algorithms of AtomicBot-ai/atomic-engine (MIT):
     - Shared UMA ledger with pre-allocation admission (used <= applied before every alloc)
     - Lease pinning: active entries cannot be victims of shrink or ClassLRU eviction
     - Live shrink/grow at safe boundaries (requestResize + applyAtBoundary)
     - Deterministic P05 pressure policy with an injected clock (unknown/normal/warning/critical)

   Plain ES5, zero dependencies, file:// and Node. See CREDITS.md. */
(function (root) {
  "use strict";

  var LEVELS = { unknown: 0, normal: 1, warning: 2, critical: 3 };
  var MODES = { fixed: 0, manual: 1, automatic: 2 };

  function nowMs() {
    if (typeof performance !== "undefined" && performance.now) return performance.now();
    return Date.now();
  }

  /* ======================================================================
     1. SHARED BYTE-BUDGET LEDGER
     ====================================================================== */
  function MemoryBudgetLedger(opts) {
    opts = opts || {};
    this.applied = opts.budgetBytes || 0;
    this.preferred = this.applied;
    this.minCap = opts.minCapBytes || 0;
    this.runtimeReserve = opts.runtimeReserveBytes || 0;
    this.fixedBytes = opts.fixedBytes || 0;
    this.largestUnit = opts.largestUnitBytes || 0;
    this.stagingHeadroom = opts.stagingHeadroomBytes || 0;
    this.used = 0;
    this.highWater = 0;
    this.releasedCumulative = 0;
    this.nextTicket = 1;
    this.nextReceipt = 1;
    this.entries = Object.create(null);   /* ticket -> { category, bytes, leaseId, pinned } */
    this.leases = Object.create(null);    /* leaseId -> [ticket, ...] */
    this.pendingTarget = null;
    this.pendingReceipt = 0;
    this.lastReceipt = 0;
    this.lastCompletion = 0;
    this.lastStatus = "idle";
    this.categoryTotals = Object.create(null);
  }

  MemoryBudgetLedger.prototype.floorBytes = function () {
    return this.fixedBytes + this.runtimeReserve + this.largestUnit + this.stagingHeadroom;
  };

  MemoryBudgetLedger.prototype.snapshot = function () {
    var cats = {}, k;
    for (k in this.categoryTotals) cats[k] = this.categoryTotals[k];
    return {
      requested: this.pendingTarget !== null ? this.pendingTarget : this.applied,
      applied: this.applied,
      minimum: this.floorBytes(),
      used: this.used,
      highWater: this.highWater,
      releasedCumulative: this.releasedCumulative,
      runtimeReserve: this.runtimeReserve,
      receipt: this.lastReceipt,
      completion: this.lastCompletion,
      status: this.lastStatus,
      categories: cats
    };
  };

  /* Reserve bytes before the payload is created. Returns a ticket or null if denied. */
  MemoryBudgetLedger.prototype.reserve = function (category, bytes, leaseId) {
    bytes = Math.max(0, bytes | 0);
    category = String(category || "scratch");
    if (this.applied > 0 && this.used + bytes > this.applied) {
      this.lastStatus = "rejected";
      return null;
    }
    var ticket = this.nextTicket++;
    this.entries[ticket] = { category: category, bytes: bytes, leaseId: leaseId || null, pinned: !!leaseId };
    this.used += bytes;
    if (this.used > this.highWater) this.highWater = this.used;
    this.categoryTotals[category] = (this.categoryTotals[category] || 0) + bytes;
    if (leaseId) {
      if (!this.leases[leaseId]) this.leases[leaseId] = [];
      this.leases[leaseId].push(ticket);
    }
    this.lastStatus = "applied";
    return ticket;
  };

  MemoryBudgetLedger.prototype.release = function (ticket) {
    var e = this.entries[ticket];
    if (!e) return false;
    this.used -= e.bytes;
    if (this.used < 0) this.used = 0;
    this.categoryTotals[e.category] = Math.max(0, (this.categoryTotals[e.category] || 0) - e.bytes);
    this.releasedCumulative += e.bytes;
    if (e.leaseId && this.leases[e.leaseId]) {
      var list = this.leases[e.leaseId], i, next = [];
      for (i = 0; i < list.length; i++) if (list[i] !== ticket) next.push(list[i]);
      if (next.length) this.leases[e.leaseId] = next;
      else delete this.leases[e.leaseId];
    }
    delete this.entries[ticket];
    return true;
  };

  MemoryBudgetLedger.prototype.pinLease = function (leaseId) {
    var list = this.leases[leaseId] || [], i;
    for (i = 0; i < list.length; i++) if (this.entries[list[i]]) this.entries[list[i]].pinned = true;
  };

  MemoryBudgetLedger.prototype.unpinLease = function (leaseId) {
    var list = this.leases[leaseId] || [], i;
    for (i = 0; i < list.length; i++) if (this.entries[list[i]]) this.entries[list[i]].pinned = false;
  };

  MemoryBudgetLedger.prototype.isPinned = function (ticket) {
    var e = this.entries[ticket];
    return !!(e && e.pinned);
  };

  /* Victims for shrink: unpinned tickets, oldest first (lowest ticket). */
  MemoryBudgetLedger.prototype.listUnpinVictims = function () {
    var keys = [], k;
    for (k in this.entries) {
      if (this.entries[k].pinned) continue;
      keys.push(Number(k));
    }
    keys.sort(function (a, b) { return a - b; });
    return keys;
  };

  MemoryBudgetLedger.prototype.requestResize = function (targetBytes) {
    targetBytes = Math.max(0, targetBytes | 0);
    var receipt = this.nextReceipt++;
    this.pendingTarget = targetBytes;
    this.pendingReceipt = receipt;
    this.lastReceipt = receipt;
    this.lastStatus = "pending";
    return receipt;
  };

  /* Apply a queued resize at a safe boundary. Never mutates pinned leases.
     Below-floor targets are rejected without changing the applied cap. */
  MemoryBudgetLedger.prototype.applyAtBoundary = function () {
    if (this.pendingTarget === null) {
      this.lastStatus = "idle";
      return { ok: true, status: "idle", applied: this.applied };
    }
    var target = this.pendingTarget;
    var floor = this.floorBytes();
    var receipt = this.pendingReceipt;
    this.pendingTarget = null;
    this.pendingReceipt = 0;

    if (target < floor || (this.minCap > 0 && target < this.minCap)) {
      this.lastStatus = "rejected";
      this.lastCompletion = receipt;
      return { ok: false, status: "rejected", reason: "below_floor", applied: this.applied, floor: floor, receipt: receipt };
    }

    if (target >= this.applied) {
      this.applied = target;
      this.lastStatus = "applied";
      this.lastCompletion = receipt;
      return { ok: true, status: "grown", applied: this.applied, receipt: receipt };
    }

    /* Shrink: free unpinned entries until used fits, or refuse if pinned memory alone exceeds target. */
    var pinnedUsed = 0, k, e;
    for (k in this.entries) {
      e = this.entries[k];
      if (e.pinned) pinnedUsed += e.bytes;
    }
    if (pinnedUsed + this.fixedBytes + this.runtimeReserve > target) {
      this.lastStatus = "rejected";
      this.lastCompletion = receipt;
      return { ok: false, status: "rejected", reason: "pinned_exceeds_target", applied: this.applied, receipt: receipt };
    }
    var victims = this.listUnpinVictims(), i;
    for (i = 0; i < victims.length && this.used > target; i++) this.release(victims[i]);
    this.applied = target;
    this.lastStatus = "applied";
    this.lastCompletion = receipt;
    return { ok: true, status: "shrunk", applied: this.applied, used: this.used, receipt: receipt };
  };

  MemoryBudgetLedger.prototype.setBudget = function (bytes) {
    this.applied = Math.max(0, bytes | 0);
    this.preferred = this.applied;
    if (this.used > this.highWater) this.highWater = this.used;
  };

  /* ======================================================================
     2. DETERMINISTIC P05 PRESSURE CONTROLLER
     ======================================================================
     Levels: unknown / normal / warning / critical.
     Initial state is unknown; silence is never treated as normal.
     Inject clockMs() for 100% deterministic tests. */
  function PressureController(opts) {
    opts = opts || {};
    this.ledger = opts.ledger || null;
    this.clockMs = typeof opts.clockMs === "function" ? opts.clockMs : nowMs;
    this.mode = MODES.fixed;
    this.level = "unknown";
    this.reason = "idle";
    this.minCap = opts.minCapBytes || 0;
    this.preferred = opts.preferredBytes || (this.ledger ? this.ledger.preferred : 0);
    this.reserve = opts.systemReserveBytes || (1024 * 1024 * 1024);
    this.warningStep = opts.warningStepBytes || (256 * 1024 * 1024);
    this.growthStep = opts.growthStepBytes || (64 * 1024 * 1024);
    this.warningIntervalMs = opts.warningIntervalMs || 1000;
    this.recoveryMs = opts.recoveryMs || 30000;
    this.maxRecoveryMs = opts.maxRecoveryMs || 300000;
    this.currentRecoveryMs = this.recoveryMs;
    this.lastWarningAt = -1e15;
    this.normalSince = null;
    this.lastSampleAt = -1e15;
    this.sampleMaxAgeMs = opts.sampleMaxAgeMs || 5000;
    this.advisoryHeadroom = null;
    this.headroomValid = false;
    this.decisions = 0;
    this.suspended = false;   /* manual request suspends automatic */
  }

  PressureController.prototype.configure = function (cfg) {
    cfg = cfg || {};
    if (cfg.mode === "automatic" || cfg.mode === MODES.automatic) this.mode = MODES.automatic;
    else if (cfg.mode === "manual" || cfg.mode === MODES.manual) this.mode = MODES.manual;
    else this.mode = MODES.fixed;
    if (cfg.preferredBytes !== undefined) this.preferred = cfg.preferredBytes | 0;
    if (cfg.minCapBytes !== undefined) this.minCap = cfg.minCapBytes | 0;
    if (cfg.systemReserveBytes !== undefined) this.reserve = cfg.systemReserveBytes | 0;
    if (cfg.recoveryMs !== undefined) { this.recoveryMs = cfg.recoveryMs | 0; this.currentRecoveryMs = this.recoveryMs; }
    this.suspended = false;
    return true;
  };

  PressureController.prototype.submit = function (sample) {
    sample = sample || {};
    var t = this.clockMs();
    var level = sample.level || "unknown";
    if (!LEVELS.hasOwnProperty(level)) level = "unknown";
    this.level = level;
    this.lastSampleAt = t;
    if (sample.headroomBytes !== undefined && sample.headroomBytes !== null) {
      this.advisoryHeadroom = sample.headroomBytes | 0;
      this.headroomValid = true;
    } else {
      this.headroomValid = false;
      this.advisoryHeadroom = null;
    }
    if (level === "normal") {
      if (this.normalSince === null) this.normalSince = t;
    } else {
      this.normalSince = null;
    }
    return this.poll();
  };

  PressureController.prototype._fresh = function (t) {
    return (t - this.lastSampleAt) <= this.sampleMaxAgeMs;
  };

  PressureController.prototype.poll = function () {
    if (this.mode !== MODES.automatic || this.suspended || !this.ledger) {
      return { action: "none", reason: this.suspended ? "manual_suspended" : "not_automatic" };
    }
    var t = this.clockMs();
    var applied = this.ledger.applied;
    var floor = Math.max(this.minCap, this.ledger.floorBytes());

    if (this.level === "critical" && this._fresh(t)) {
      var critTarget = floor;
      if (critTarget < applied) {
        this.decisions++;
        this.reason = "critical_shrink";
        this.normalSince = null;
        return { action: "resize", targetBytes: critTarget, reason: this.reason };
      }
    }

    if (this.level === "warning" && this._fresh(t)) {
      if (t - this.lastWarningAt >= this.warningIntervalMs) {
        var warnTarget = Math.max(floor, applied - this.warningStep);
        if (warnTarget < applied) {
          this.lastWarningAt = t;
          this.decisions++;
          this.reason = "warning_shrink";
          this.normalSince = null;
          return { action: "resize", targetBytes: warnTarget, reason: this.reason };
        }
      }
    }

    /* Growth: needs continuous fresh normal samples for recoveryMs, plus valid headroom. */
    if (this.level === "normal" && this._fresh(t) && this.normalSince !== null) {
      var held = t - this.normalSince;
      if (held >= this.currentRecoveryMs && this.headroomValid && this.advisoryHeadroom !== null) {
        var next = Math.min(this.preferred, applied + this.growthStep);
        if (next > applied) {
          var unusedAfter = next - this.ledger.used;
          if (this.advisoryHeadroom >= unusedAfter + this.reserve) {
            this.decisions++;
            this.reason = "normal_grow";
            return { action: "resize", targetBytes: next, reason: this.reason };
          }
          this.reason = "insufficient_headroom";
          return { action: "none", reason: this.reason };
        }
      }
    }

    if (this.level === "unknown" || !this._fresh(t)) {
      this.reason = "unknown_or_stale";
      return { action: "none", reason: this.reason };
    }
    this.reason = "idle";
    return { action: "none", reason: this.reason };
  };

  /* Manual resize suspends automatic recovery until resume(). */
  PressureController.prototype.manualResize = function (targetBytes) {
    this.suspended = true;
    this.mode = MODES.manual;
    this.reason = "manual";
    if (this.ledger) return this.ledger.requestResize(targetBytes);
    return 0;
  };

  PressureController.prototype.resumeAutomatic = function () {
    this.suspended = false;
    this.mode = MODES.automatic;
    this.normalSince = null;
    /* Pressure after growth doubles recovery delay, capped. */
    if (this.reason === "normal_grow") {
      this.currentRecoveryMs = Math.min(this.maxRecoveryMs, this.currentRecoveryMs * 2);
    } else {
      this.currentRecoveryMs = this.recoveryMs;
    }
    this.reason = "resumed";
  };

  PressureController.prototype.status = function () {
    return {
      mode: this.mode === MODES.automatic ? "automatic" : (this.mode === MODES.manual ? "manual" : "fixed"),
      level: this.level,
      reason: this.reason,
      preferred: this.preferred,
      minCap: this.minCap,
      reserve: this.reserve,
      advisoryHeadroom: this.advisoryHeadroom,
      headroomValid: this.headroomValid,
      recoveryMs: this.currentRecoveryMs,
      decisions: this.decisions,
      suspended: this.suspended
    };
  };

  /* Optional advisory headroom from the host (never required for file://). */
  PressureController.prototype.readHostHeadroom = function () {
    try {
      if (typeof performance !== "undefined" && performance.memory && performance.memory.jsHeapSizeLimit) {
        return Math.max(0, performance.memory.jsHeapSizeLimit - performance.memory.usedJSHeapSize);
      }
    } catch (e0) { /* ignore */ }
    try {
      if (typeof process !== "undefined" && process.memoryUsage) {
        var mu = process.memoryUsage();
        /* No hard OS free-RAM API in Node without native code; report heap left as advisory only. */
        if (mu.heapTotal && mu.heapUsed !== undefined) return Math.max(0, mu.heapTotal - mu.heapUsed);
      }
    } catch (e1) { /* ignore */ }
    return null;
  };

  /* ======================================================================
     3. PHONEBORG ADR-012 / ADR-015 RSSANON & BANDWIDTH EXTENSIONS
        (Ideas credited to dzaczek/phoneborg, Apache-2.0; see CREDITS.md)
        - Switch budget counts MemAvailable + RssAnon(current_runtime) - Reserve
          so file-backed mmap weight pages are never double-counted.
        - Sparse row-streamed embedding allowance (10%) + bandwidth tok/s predictor.
     ====================================================================== */
  var _pbMod = (typeof module !== "undefined" && typeof require === "function")
    ? (function () { try { return require("./evelyn_phoneborg_ark.js"); } catch (e) { return null; } })()
    : (root.EvelynPhoneBorgArk || null);

  function computeSwitchBudgetRssAnon(memAvailableBytes, currentRssAnonBytes, reserveBytes) {
    if (_pbMod && _pbMod.computeSwitchBudgetBytes) {
      return _pbMod.computeSwitchBudgetBytes(memAvailableBytes, currentRssAnonBytes, reserveBytes);
    }
    var r = reserveBytes !== undefined ? reserveBytes : (600 * 1024 * 1024);
    return Math.floor((Number(memAvailableBytes) || 0) + (Number(currentRssAnonBytes) || 0) - r);
  }

  function planModelSwitchMemory(req) {
    if (_pbMod && _pbMod.planModelMemory) return _pbMod.planModelMemory(req);
    return { fits: false, error: "evelyn_phoneborg_ark.js not loaded" };
  }

  function predictBandwidthTokPerSec(measuredTokS, servedResidentBytes, candidateResidentBytes) {
    if (_pbMod && _pbMod.bandwidthGBps) {
      var gbps = _pbMod.bandwidthGBps(measuredTokS, servedResidentBytes);
      return {
        genGBps: Number(gbps.toFixed(3)),
        tier: _pbMod.perfTierOf(gbps),
        predictedTokS: Number(_pbMod.predictedTokPerSec(gbps, candidateResidentBytes).toFixed(2))
      };
    }
    var g = (measuredTokS > 0 && servedResidentBytes > 0) ? ((measuredTokS * servedResidentBytes) / 1e9) : 0;
    return {
      genGBps: Number(g.toFixed(3)),
      tier: g <= 0 ? "?" : (g < 4 ? "t1" : (g < 10 ? "t2" : (g < 25 ? "t3" : "t4"))),
      predictedTokS: (g > 0 && candidateResidentBytes > 0) ? Number(((g * 1e9) / candidateResidentBytes).toFixed(2)) : 0
    };
  }

  var API = {
    MemoryBudgetLedger: MemoryBudgetLedger,
    PressureController: PressureController,
    computeSwitchBudgetRssAnon: computeSwitchBudgetRssAnon,
    planModelSwitchMemory: planModelSwitchMemory,
    predictBandwidthTokPerSec: predictBandwidthTokPerSec,
    LEVELS: LEVELS,
    MODES: MODES
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMemoryBudget = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
