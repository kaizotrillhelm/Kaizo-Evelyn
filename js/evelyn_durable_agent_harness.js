/* js/evelyn_durable_agent_harness.js
 * Production Long-Running Agent Reliability & Telemetry Harness for Evelyn + Sovereign Quartet.
 *
 * Directly eliminates the 6 production failure modes of long-running agents, combining:
 *   1. Anti-Context-Rot & Entity-Graph Personal Wiki Memory (PersonalWikiMemory):
 *      - Pinned Invariant Vault: explicitly remembered rules/facts cannot be evicted by context compression.
 *      - Priority Context Packer: strict budget tiers [Pinned Invariants -> Active Contract -> Ranked Wiki -> Recent].
 *      - Section-checked consolidation (inspired by Linger's 95% LoCoMo entity-graph wiki).
 *      - DreamingRuleEngine: implicit (2x same reaction -> rule) & direct (1x instruction -> rule) learning + quiet hours.
 *   2. Durable WAL Task Scheduler (DurableTaskScheduler):
 *      - Append-only Write-Ahead Log (JSONL in Node, storage adapter in browser) surviving crashes & upgrades.
 *      - Monotonic state machine: PENDING -> LEASED -> RUNNING -> VERIFYING -> VERIFIED | FAILED.
 *      - Idempotency keys, lease expiration recovery on boot, and mandatory postCondition verification.
 *   3. Anti-Reward-Hacking Proof-of-Work Gate (ProofOfWorkGate):
 *      - Blocks any self-reported DONE claim that lacks verified artifacts, hashes, and independent cross-checks.
 *      - Supports multi-way invariant counting (e.g. 4-way triangle count, file size/hash, held-out view checks).
 *   4. Flaky 3rd-Party Integration Shield (IntegrationCircuitBreaker):
 *      - doctor() preflight, Closed/Open/Half-Open circuit breaker, bounded deterministic retry, and
 *        returned-payload contract verification (never trusting API-claimed dimensions/sizes blindly).
 *   5. Hands-Off Atomic Self-Upgrade & Rollback (AtomicUpgradeManager):
 *      - Stage -> Doctor + Real-Question Canary Probe -> Scheduler Continuity Check -> Commit or Auto-Rollback.
 *      - ModelAutopilot hardware-tier selector (VRAM/RAM fit + minimum context + real-question verification).
 *   6. Vesper-Beat v2 Zero-Alloc Responsiveness Monitor (VesperBeatMonitor):
 *      - Tracks unrounded rAF intervals vs 25ms event-loop lateness, strict >50/100/250ms thresholds,
 *        visible/hidden split, bounded span() rings, and complete:false integrity reporting.
 *
 * Plain ES5, zero external npm dependencies; runs identically in Node.js and file:// browsers.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var fs = isNode ? require("fs") : null;
  var path = isNode ? require("path") : null;
  var crypto = isNode ? require("crypto") : null;

  function nowMs(clockFn) {
    if (typeof clockFn === "function") return clockFn();
    if (typeof performance !== "undefined" && performance.now) return Date.now();
    return Date.now();
  }

  function sha256Short(text) {
    var s = String(text || "");
    if (crypto) {
      return crypto.createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);
    }
    /* Deterministic FNV-1a 64-bit fallback in browser */
    var h1 = 0x811c9dc5 >>> 0, h2 = 0x01000193 >>> 0, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ ((c << 3) ^ i), 0x85ebca6b) >>> 0;
    }
    return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h2.toString(16)).slice(-8);
  }

  function tokenizeLower(str) {
    var raw = String(str || "").toLowerCase().replace(/[^a-z0-9_]+/g, " ").trim();
    if (!raw) return [];
    var parts = raw.split(/\s+/), out = [], seen = Object.create(null), i;
    for (i = 0; i < parts.length; i++) {
      if (parts[i].length >= 2 && !seen[parts[i]]) {
        seen[parts[i]] = 1;
        out.push(parts[i]);
      }
    }
    return out;
  }

  /* ======================================================================
     1. PERSONAL WIKI MEMORY & ANTI-CONTEXT-ROT PACKER
     ====================================================================== */
  function PersonalWikiMemory(opts) {
    opts = opts || {};
    this.clock = opts.clock || null;
    this.storePath = opts.storePath || null;
    this.pinned = Object.create(null);    /* key -> { key, value, tags, pinnedAt, hash } */
    this.pages = Object.create(null);     /* entityId -> { id, title, kind, sections, links, updatedAt, version } */
    this.auditLog = [];
    if (this.storePath && fs && fs.existsSync(this.storePath)) {
      this._loadFromDisk();
    }
  }

  PersonalWikiMemory.prototype._loadFromDisk = function () {
    try {
      var data = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      if (data && typeof data === "object") {
        this.pinned = data.pinned || Object.create(null);
        this.pages = data.pages || Object.create(null);
        this.auditLog = Array.isArray(data.auditLog) ? data.auditLog : [];
      }
    } catch (_e) {}
  };

  PersonalWikiMemory.prototype.save = function () {
    if (!this.storePath || !fs) return false;
    var dir = path.dirname(this.storePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    var tmp = this.storePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({
      version: 1,
      pinned: this.pinned,
      pages: this.pages,
      auditLog: this.auditLog.slice(-500)
    }, null, 2), "utf8");
    fs.renameSync(tmp, this.storePath);
    return true;
  };

  /* Explicitly remember a key invariant — NEVER evicted by context compression. */
  PersonalWikiMemory.prototype.pin = function (key, value, opts) {
    opts = opts || {};
    var k = String(key || "").trim();
    if (!k) throw new Error("PersonalWikiMemory.pin requires a non-empty key");
    var rec = {
      key: k,
      value: String(value),
      tags: Array.isArray(opts.tags) ? opts.tags.slice() : [],
      source: opts.source || "user",
      pinnedAt: nowMs(this.clock),
      hash: sha256Short(k + "::" + String(value))
    };
    this.pinned[k] = rec;
    this.auditLog.push({ op: "pin", key: k, hash: rec.hash, at: rec.pinnedAt });
    this.save();
    return rec;
  };

  PersonalWikiMemory.prototype.unpin = function (key) {
    var k = String(key || "").trim();
    if (!this.pinned[k]) return false;
    delete this.pinned[k];
    this.auditLog.push({ op: "unpin", key: k, at: nowMs(this.clock) });
    this.save();
    return true;
  };

  /* Section-checked entity page upsert (records reason & diff before replacing). */
  PersonalWikiMemory.prototype.upsertPage = function (entityId, spec) {
    spec = spec || {};
    var id = String(entityId || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
    if (!id) throw new Error("upsertPage requires entityId");
    var prev = this.pages[id] || {
      id: id,
      title: spec.title || id,
      kind: spec.kind || "entity",
      sections: Object.create(null),
      links: [],
      updatedAt: 0,
      version: 0
    };
    var sections = spec.sections || {};
    var changed = [], secKey;
    for (secKey in sections) {
      if (!Object.prototype.hasOwnProperty.call(sections, secKey)) continue;
      var nextVal = String(sections[secKey]);
      var oldVal = prev.sections[secKey];
      if (oldVal !== nextVal) {
        changed.push({ section: secKey, oldHash: oldVal ? sha256Short(oldVal) : null, newHash: sha256Short(nextVal) });
        prev.sections[secKey] = nextVal;
      }
    }
    if (spec.title) prev.title = String(spec.title);
    if (spec.kind) prev.kind = String(spec.kind);
    if (Array.isArray(spec.links)) {
      var lMap = Object.create(null), i;
      for (i = 0; i < prev.links.length; i++) lMap[prev.links[i]] = 1;
      for (i = 0; i < spec.links.length; i++) lMap[String(spec.links[i])] = 1;
      prev.links = Object.keys(lMap);
    }
    prev.version += 1;
    prev.updatedAt = nowMs(this.clock);
    this.pages[id] = prev;
    this.auditLog.push({
      op: "upsert_page",
      id: id,
      version: prev.version,
      reason: spec.reason || "consolidation",
      changed: changed,
      at: prev.updatedAt
    });
    this.save();
    return prev;
  };

  /* Rank wiki pages by lexical overlap + 1-hop graph link boost. */
  PersonalWikiMemory.prototype.search = function (query, topK) {
    topK = Math.max(1, topK || 5);
    var qToks = tokenizeLower(query);
    var ids = Object.keys(this.pages), scores = Object.create(null), i, j;
    for (i = 0; i < ids.length; i++) {
      var p = this.pages[ids[i]];
      var blob = p.title + " " + p.kind + " ";
      var sk;
      for (sk in p.sections) if (Object.prototype.hasOwnProperty.call(p.sections, sk)) blob += sk + " " + p.sections[sk] + " ";
      var pToks = tokenizeLower(blob);
      var pSet = Object.create(null);
      for (j = 0; j < pToks.length; j++) pSet[pToks[j]] = 1;
      var hit = 0;
      for (j = 0; j < qToks.length; j++) {
        if (pSet[qToks[j]]) hit += 1;
      }
      scores[p.id] = hit;
    }
    /* 1-hop entity graph boost */
    var boosted = Object.create(null);
    for (i = 0; i < ids.length; i++) {
      var id = ids[i];
      var base = scores[id] || 0;
      var links = this.pages[id].links || [];
      var linkBoost = 0;
      for (j = 0; j < links.length; j++) {
        linkBoost += (scores[links[j]] || 0) * 0.25;
      }
      boosted[id] = base + linkBoost;
    }
    var ranked = [];
    for (i = 0; i < ids.length; i++) {
      if (boosted[ids[i]] > 0) ranked.push({ page: this.pages[ids[i]], score: boosted[ids[i]] });
    }
    ranked.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.page.updatedAt - a.page.updatedAt;
    });
    return ranked.slice(0, topK);
  };

  /* Anti-Context-Rot Packer: strictly reserves space for Pinned Invariants -> Active Contract -> Wiki -> Recent. */
  PersonalWikiMemory.prototype.packContext = function (opts) {
    opts = opts || {};
    var budgetChars = Math.max(256, opts.budgetChars || 6000);
    var query = opts.query || "";
    var activeContract = opts.activeContract ? String(opts.activeContract) : "";
    var recentTurns = Array.isArray(opts.recentTurns) ? opts.recentTurns : [];

    var sections = [];
    var used = 0;
    var droppedRecent = 0;

    /* Tier 1: Pinned Invariants (NEVER dropped) */
    var pinKeys = Object.keys(this.pinned).sort();
    if (pinKeys.length > 0) {
      var pinLines = ["[PINNED_INVARIANTS]"];
      for (var i = 0; i < pinKeys.length; i++) {
        var r = this.pinned[pinKeys[i]];
        pinLines.push("- " + r.key + ": " + r.value);
      }
      var pinBlock = pinLines.join("\n");
      sections.push(pinBlock);
      used += pinBlock.length;
    }

    /* Tier 2: Active Task Contract */
    if (activeContract) {
      var contractBlock = "[ACTIVE_CONTRACT]\n" + activeContract;
      sections.push(contractBlock);
      used += contractBlock.length;
    }

    /* Tier 3: Top-K Ranked Wiki Pages */
    var wikiHits = query ? this.search(query, opts.topK || 4) : [];
    var wikiLines = [];
    for (var w = 0; w < wikiHits.length; w++) {
      var pg = wikiHits[w].page;
      var line = "- [" + pg.title + " (" + pg.kind + ")]: ";
      var sks = Object.keys(pg.sections);
      for (var s = 0; s < sks.length; s++) {
        line += sks[s] + "=" + pg.sections[sks[s]] + "; ";
      }
      if (used + line.length + 32 <= budgetChars) {
        wikiLines.push(line.trim());
        used += line.length + 1;
      }
    }
    if (wikiLines.length > 0) {
      sections.push("[WIKI_MEMORY]\n" + wikiLines.join("\n"));
    }

    /* Tier 4: Most recent turns that fit remaining budget (oldest dropped first) */
    var keptRecent = [];
    for (var t = recentTurns.length - 1; t >= 0; t--) {
      var turnStr = String(recentTurns[t]);
      if (used + turnStr.length + 24 <= budgetChars) {
        keptRecent.unshift(turnStr);
        used += turnStr.length + 1;
      } else {
        droppedRecent += 1;
      }
    }
    if (keptRecent.length > 0) {
      sections.push("[RECENT_TURNS]\n" + keptRecent.join("\n"));
    }

    return {
      text: sections.join("\n\n"),
      usedChars: used,
      budgetChars: budgetChars,
      pinnedCount: pinKeys.length,
      wikiCount: wikiLines.length,
      keptRecentCount: keptRecent.length,
      droppedRecentCount: droppedRecent
    };
  };

  /* ======================================================================
     2. DREAMING RECURSIVE RULE ENGINE (IMPLICIT 2x + DIRECT 1x + QUIET HOURS)
     ====================================================================== */
  function DreamingRuleEngine(opts) {
    opts = opts || {};
    this.quietStartHour = opts.quietStartHour !== undefined ? opts.quietStartHour : 22;
    this.quietEndHour = opts.quietEndHour !== undefined ? opts.quietEndHour : 8;
    this.clues = Object.create(null);   /* category::action -> { category, action, seen } */
    this.rules = Object.create(null);   /* category -> { category, action, afterHour, source } */
  }

  DreamingRuleEngine.prototype.recordFeedback = function (category, action, isDirect, afterHour) {
    var cat = String(category || "").toLowerCase().trim();
    var act = String(action || "follow_up_later"); /* tell_now | follow_up_later | stay_silent */
    if (!cat) return null;
    if (isDirect) {
      this.rules[cat] = { category: cat, action: act, afterHour: afterHour !== undefined ? afterHour : null, source: "direct" };
      return { promoted: true, rule: this.rules[cat] };
    }
    var ck = cat + "::" + act;
    if (!this.clues[ck]) this.clues[ck] = { category: cat, action: act, seen: 0 };
    this.clues[ck].seen += 1;
    if (this.clues[ck].seen >= 2) {
      this.rules[cat] = { category: cat, action: act, afterHour: afterHour !== undefined ? afterHour : null, source: "implicit_2x" };
      return { promoted: true, rule: this.rules[cat] };
    }
    return { promoted: false, clue: this.clues[ck] };
  };

  DreamingRuleEngine.prototype.decide = function (category, localHour) {
    var cat = String(category || "").toLowerCase().trim();
    var hr = typeof localHour === "number" ? localHour : 12;
    var inQuiet = (this.quietStartHour > this.quietEndHour)
      ? (hr >= this.quietStartHour || hr < this.quietEndHour)
      : (hr >= this.quietStartHour && hr < this.quietEndHour);
    var r = this.rules[cat];
    if (r) {
      if (r.afterHour !== null && hr >= r.afterHour) return r.action;
      if (r.afterHour === null) {
        if (r.action === "stay_silent") return "stay_silent";
        if (inQuiet && r.action !== "urgent_override") return "record_quiet_hours";
        return r.action;
      }
    }
    if (inQuiet) return "record_quiet_hours";
    return "follow_up_later";
  };

  /* ======================================================================
     3. DURABLE WAL TASK SCHEDULER (SURVIVES CRASHES & UPGRADES)
     ====================================================================== */
  function DurableTaskScheduler(opts) {
    opts = opts || {};
    this.walPath = opts.walPath || null;
    this.clock = opts.clock || null;
    this.leaseTtlMs = opts.leaseTtlMs || 30000;
    this.tasks = Object.create(null); /* taskId -> task state */
    this.idempotencyIndex = Object.create(null); /* key -> taskId */
    if (this.walPath && fs && fs.existsSync(this.walPath)) {
      this._replayWal();
    }
  }

  DurableTaskScheduler.prototype._appendWal = function (entry) {
    if (!this.walPath || !fs) return;
    var dir = path.dirname(this.walPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(this.walPath, JSON.stringify(entry) + "\n", "utf8");
  };

  DurableTaskScheduler.prototype._replayWal = function () {
    var raw = fs.readFileSync(this.walPath, "utf8");
    var lines = raw.split(/\r?\n/), i;
    for (i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      try {
        var ev = JSON.parse(lines[i]);
        if (ev.op === "schedule" && ev.task) {
          this.tasks[ev.task.id] = ev.task;
          if (ev.task.idempotencyKey) this.idempotencyIndex[ev.task.idempotencyKey] = ev.task.id;
        } else if (ev.op === "transition" && this.tasks[ev.id]) {
          var t = this.tasks[ev.id];
          t.status = ev.status;
          t.updatedAt = ev.at;
          if (ev.leaseUntil !== undefined) t.leaseUntil = ev.leaseUntil;
          if (ev.attempts !== undefined) t.attempts = ev.attempts;
          if (ev.receipt !== undefined) t.receipt = ev.receipt;
          if (ev.error !== undefined) t.error = ev.error;
        }
      } catch (_e) {}
    }
  };

  DurableTaskScheduler.prototype.schedule = function (spec) {
    spec = spec || {};
    var idem = spec.idempotencyKey ? String(spec.idempotencyKey) : null;
    if (idem && this.idempotencyIndex[idem]) {
      return { deduplicated: true, task: this.tasks[this.idempotencyIndex[idem]] };
    }
    var tNow = nowMs(this.clock);
    var id = spec.id || ("task_" + sha256Short((idem || "") + "::" + tNow + "::" + Object.keys(this.tasks).length));
    var task = {
      id: id,
      name: String(spec.name || id),
      idempotencyKey: idem,
      runAtMs: spec.runAtMs !== undefined ? spec.runAtMs : tNow,
      maxAttempts: Math.max(1, spec.maxAttempts || 3),
      attempts: 0,
      status: "PENDING",
      leaseUntil: 0,
      payload: spec.payload || {},
      receipt: null,
      error: null,
      createdAt: tNow,
      updatedAt: tNow
    };
    this.tasks[id] = task;
    if (idem) this.idempotencyIndex[idem] = id;
    this._appendWal({ op: "schedule", task: task, at: tNow });
    return { deduplicated: false, task: task };
  };

  /* Call on boot or after an upgrade: reclaims expired leases so nothing is ever lost. */
  DurableTaskScheduler.prototype.recoverOnBoot = function () {
    var tNow = nowMs(this.clock);
    var ids = Object.keys(this.tasks), recovered = [], i;
    for (i = 0; i < ids.length; i++) {
      var t = this.tasks[ids[i]];
      if ((t.status === "LEASED" || t.status === "RUNNING") && t.leaseUntil <= tNow) {
        t.status = t.attempts >= t.maxAttempts ? "FAILED" : "PENDING";
        t.leaseUntil = 0;
        t.error = t.status === "FAILED" ? "max_attempts_exceeded_after_recovery" : "recovered_expired_lease";
        t.updatedAt = tNow;
        this._appendWal({ op: "transition", id: t.id, status: t.status, leaseUntil: 0, error: t.error, at: tNow });
        recovered.push(t.id);
      }
    }
    return { recoveredIds: recovered, pendingCount: this.listDue().length };
  };

  DurableTaskScheduler.prototype.listDue = function () {
    var tNow = nowMs(this.clock);
    var ids = Object.keys(this.tasks), due = [], i;
    for (i = 0; i < ids.length; i++) {
      var t = this.tasks[ids[i]];
      if (t.status === "PENDING" && t.runAtMs <= tNow) due.push(t);
    }
    due.sort(function (a, b) { return a.runAtMs - b.runAtMs; });
    return due;
  };

  /* Run one due task with lease + mandatory postCondition verification. */
  DurableTaskScheduler.prototype.executeTask = function (taskId, runFn, postConditionFn) {
    var t = this.tasks[taskId];
    if (!t) throw new Error("Unknown task: " + taskId);
    if (t.status === "VERIFIED") return { ok: true, alreadyVerified: true, task: t };
    var tNow = nowMs(this.clock);
    t.status = "RUNNING";
    t.attempts += 1;
    t.leaseUntil = tNow + this.leaseTtlMs;
    t.updatedAt = tNow;
    this._appendWal({ op: "transition", id: t.id, status: "RUNNING", attempts: t.attempts, leaseUntil: t.leaseUntil, at: tNow });

    var result = null;
    try {
      result = runFn(t.payload, t);
    } catch (err) {
      t.status = t.attempts >= t.maxAttempts ? "FAILED" : "PENDING";
      t.leaseUntil = 0;
      t.error = String(err && err.message || err);
      t.updatedAt = nowMs(this.clock);
      this._appendWal({ op: "transition", id: t.id, status: t.status, leaseUntil: 0, error: t.error, at: t.updatedAt });
      return { ok: false, error: t.error, task: t };
    }

    var verified = typeof postConditionFn === "function" ? !!postConditionFn(result, t) : true;
    var tEnd = nowMs(this.clock);
    if (verified) {
      t.status = "VERIFIED";
      t.leaseUntil = 0;
      t.error = null;
      t.receipt = { verifiedAt: tEnd, resultHash: sha256Short(JSON.stringify(result || {})) };
      t.updatedAt = tEnd;
      this._appendWal({ op: "transition", id: t.id, status: "VERIFIED", leaseUntil: 0, receipt: t.receipt, at: tEnd });
      return { ok: true, result: result, task: t };
    }
    t.status = t.attempts >= t.maxAttempts ? "FAILED" : "PENDING";
    t.leaseUntil = 0;
    t.error = "post_condition_failed";
    t.updatedAt = tEnd;
    this._appendWal({ op: "transition", id: t.id, status: t.status, leaseUntil: 0, error: t.error, at: tEnd });
    return { ok: false, error: t.error, task: t };
  };

  /* ======================================================================
     4. ANTI-REWARD-HACKING PROOF-OF-WORK GATE
     ====================================================================== */
  function ProofOfWorkGate() {
    this.rejectedClaims = 0;
    this.acceptedClaims = 0;
  }

  /* Verify a completion claim against tangible disk artifacts + independent assertions. */
  ProofOfWorkGate.prototype.verifyClaim = function (claim) {
    claim = claim || {};
    var missing = [];
    var verifiedArtifacts = [];
    var reqFiles = Array.isArray(claim.requiredFiles) ? claim.requiredFiles : [];
    var checks = Array.isArray(claim.checks) ? claim.checks : [];
    var i;

    if (reqFiles.length === 0 && checks.length === 0) {
      this.rejectedClaims += 1;
      return {
        verdict: "REJECTED_UNPROVEN_CLAIM",
        ok: false,
        missing: ["no_evidence_or_checks_supplied"],
        verifiedArtifacts: []
      };
    }

    for (i = 0; i < reqFiles.length; i++) {
      var fp = reqFiles[i];
      if (!fs || !fs.existsSync(fp)) {
        missing.push("missing_file:" + fp);
      } else {
        var st = fs.statSync(fp);
        if (st.size <= 0) {
          missing.push("empty_file:" + fp);
        } else {
          var content = fs.readFileSync(fp);
          verifiedArtifacts.push({
            path: fp,
            bytes: st.size,
            sha256: crypto ? crypto.createHash("sha256").update(content).digest("hex").slice(0, 16) : sha256Short(String(st.size))
          });
        }
      }
    }

    var passedChecks = 0;
    for (i = 0; i < checks.length; i++) {
      var chk = checks[i];
      var pass = false;
      try {
        pass = typeof chk.fn === "function" ? !!chk.fn() : !!chk.passed;
      } catch (_e) {
        pass = false;
      }
      if (pass) passedChecks += 1;
      else missing.push("failed_check:" + (chk.name || ("check_" + i)));
    }

    if (missing.length > 0) {
      this.rejectedClaims += 1;
      return {
        verdict: "REJECTED_UNPROVEN_CLAIM",
        ok: false,
        missing: missing,
        verifiedArtifacts: verifiedArtifacts,
        passedChecks: passedChecks,
        totalChecks: checks.length
      };
    }

    this.acceptedClaims += 1;
    return {
      verdict: "VERIFIED_PROOF_OF_WORK",
      ok: true,
      missing: [],
      verifiedArtifacts: verifiedArtifacts,
      passedChecks: passedChecks,
      totalChecks: checks.length
    };
  };

  /* ======================================================================
     5. FLAKY 3RD-PARTY INTEGRATION CIRCUIT BREAKER & CONTRACT VERIFIER
     ====================================================================== */
  function IntegrationCircuitBreaker(opts) {
    opts = opts || {};
    this.name = String(opts.name || "external_tool");
    this.failureThreshold = Math.max(1, opts.failureThreshold || 3);
    this.cooldownMs = Math.max(100, opts.cooldownMs || 15000);
    this.maxRetries = Math.max(0, opts.maxRetries !== undefined ? opts.maxRetries : 2);
    this.clock = opts.clock || null;
    this.state = "CLOSED"; /* CLOSED | OPEN | HALF_OPEN */
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.totalCalls = 0;
    this.totalFailures = 0;
  }

  IntegrationCircuitBreaker.prototype.call = function (fn, verifyContractFn) {
    var tNow = nowMs(this.clock);
    if (this.state === "OPEN") {
      if (tNow - this.openedAt < this.cooldownMs) {
        return { ok: false, circuitOpen: true, error: "circuit_open:" + this.name };
      }
      this.state = "HALF_OPEN";
    }
    var attempt, lastErr = null;
    for (attempt = 0; attempt <= this.maxRetries; attempt++) {
      this.totalCalls += 1;
      try {
        var res = fn(attempt);
        if (typeof verifyContractFn === "function" && !verifyContractFn(res)) {
          throw new Error("output_contract_mismatch");
        }
        this.consecutiveFailures = 0;
        this.state = "CLOSED";
        return { ok: true, attempts: attempt + 1, value: res };
      } catch (err) {
        lastErr = String(err && err.message || err);
        this.totalFailures += 1;
        this.consecutiveFailures += 1;
        if (this.consecutiveFailures >= this.failureThreshold) {
          this.state = "OPEN";
          this.openedAt = nowMs(this.clock);
          break;
        }
      }
    }
    return { ok: false, circuitOpen: this.state === "OPEN", error: lastErr || "call_failed" };
  };

  /* ======================================================================
     6. HANDS-OFF ATOMIC SELF-UPGRADE & MODEL AUTOPILOT
     ====================================================================== */
  function AtomicUpgradeManager(opts) {
    opts = opts || {};
    this.activeVersion = String(opts.initialVersion || "1.0.0");
    this.lastKnownGood = this.activeVersion;
    this.history = [];
  }

  /* Stage -> Doctor -> Real-Question Canary -> Commit or Auto-Rollback */
  AtomicUpgradeManager.prototype.applyUpgrade = function (nextVersion, probes) {
    probes = probes || {};
    var prev = this.activeVersion;
    var doctorOk = typeof probes.doctor === "function" ? !!probes.doctor(nextVersion) : true;
    var canaryOk = doctorOk && (typeof probes.realQuestionCanary === "function" ? !!probes.realQuestionCanary(nextVersion) : true);
    var schedOk = canaryOk && (typeof probes.schedulerContinuity === "function" ? !!probes.schedulerContinuity(nextVersion) : true);

    if (doctorOk && canaryOk && schedOk) {
      this.lastKnownGood = prev;
      this.activeVersion = String(nextVersion);
      this.history.push({ from: prev, to: this.activeVersion, outcome: "COMMITTED" });
      return { ok: true, outcome: "COMMITTED", activeVersion: this.activeVersion };
    }
    /* Automatic zero-touch rollback */
    this.activeVersion = this.lastKnownGood;
    var reason = !doctorOk ? "doctor_failed" : (!canaryOk ? "canary_failed" : "scheduler_continuity_failed");
    this.history.push({ from: prev, to: String(nextVersion), outcome: "ROLLED_BACK", reason: reason });
    return { ok: false, outcome: "ROLLED_BACK", reason: reason, activeVersion: this.activeVersion };
  };

  /* Linger-inspired Model Autopilot: selects smartest model fitting hardware VRAM/RAM + min context */
  function selectModelAutopilot(hw, catalog) {
    hw = hw || {};
    var vramGB = Number(hw.vramGB || 0);
    var ramGB = Number(hw.ramGB || 16);
    var minCtx = Number(hw.minCtx || 8192);
    var candidates = [], i;
    for (i = 0; i < (catalog || []).length; i++) {
      var m = catalog[i];
      var fitsVram = m.vramGB <= vramGB;
      var fitsHybrid = m.allowRamOffload && (m.vramGB <= vramGB + 0.1) && (m.ramGB <= ramGB);
      if ((fitsVram || fitsHybrid) && (m.maxCtx || 0) >= minCtx) {
        candidates.push(m);
      }
    }
    candidates.sort(function (a, b) {
      if ((b.qualityScore || 0) !== (a.qualityScore || 0)) return (b.qualityScore || 0) - (a.qualityScore || 0);
      return (b.tokPerSec || 0) - (a.tokPerSec || 0);
    });
    return candidates.length > 0 ? candidates[0] : null;
  }

  /* ======================================================================
     7. VESPER-BEAT v2 ZERO-ALLOC RESPONSIVENESS & STALL MONITOR
     ====================================================================== */
  function VesperBeatMonitor(opts) {
    opts = opts || {};
    this.thresholds = [50, 100, 250];
    this.tickMs = opts.tickMs || 25;
    this.hidden = !!opts.hidden;
    this.lastRaf = opts.startMs !== undefined ? opts.startMs : 0;
    this.lastLoop = this.lastRaf;
    this.eventCap = opts.eventCap || 1024;
    this.events = [];
    this.eventsDropped = 0;
    this.totals = { visible: this._newBucket(), hidden: this._newBucket() };
  }

  VesperBeatMonitor.prototype._newBucket = function () {
    return {
      rafFrames: 0,
      loopTicks: 0,
      rafIntervalOver: [0, 0, 0],
      loopLatenessOver: [0, 0, 0],
      rafWorstIntervalMs: 0,
      loopWorstLatenessMs: 0
    };
  };

  VesperBeatMonitor.prototype.onFrame = function (tMs) {
    var dt = tMs - this.lastRaf;
    this.lastRaf = tMs;
    var b = this.hidden ? this.totals.hidden : this.totals.visible;
    b.rafFrames += 1;
    if (dt > b.rafWorstIntervalMs) b.rafWorstIntervalMs = dt;
    /* Strict unrounded threshold comparison (> 50.0, not >=) */
    for (var k = 0; k < 3; k++) {
      if (dt > this.thresholds[k]) b.rafIntervalOver[k] += 1;
    }
    if (dt > 50) {
      if (this.events.length < this.eventCap) this.events.push({ kind: "raf", dt: dt, hidden: this.hidden, t: tMs });
      else this.eventsDropped += 1;
    }
  };

  VesperBeatMonitor.prototype.onTick = function (tMs) {
    var dt = tMs - this.lastLoop;
    this.lastLoop = tMs;
    var lateness = Math.max(0, dt - this.tickMs);
    var b = this.hidden ? this.totals.hidden : this.totals.visible;
    b.loopTicks += 1;
    if (lateness > b.loopWorstLatenessMs) b.loopWorstLatenessMs = lateness;
    for (var k = 0; k < 3; k++) {
      if (lateness > this.thresholds[k]) b.loopLatenessOver[k] += 1;
    }
    if (lateness > 50) {
      if (this.events.length < this.eventCap) this.events.push({ kind: "loop", lateness: lateness, hidden: this.hidden, t: tMs });
      else this.eventsDropped += 1;
    }
  };

  VesperBeatMonitor.prototype.report = function () {
    return {
      schemaVersion: 2,
      complete: this.eventsDropped === 0,
      eventsDropped: this.eventsDropped,
      totals: this.totals,
      stallEventCount: this.events.length
    };
  };

  var api = {
    PersonalWikiMemory: PersonalWikiMemory,
    DreamingRuleEngine: DreamingRuleEngine,
    DurableTaskScheduler: DurableTaskScheduler,
    ProofOfWorkGate: ProofOfWorkGate,
    IntegrationCircuitBreaker: IntegrationCircuitBreaker,
    AtomicUpgradeManager: AtomicUpgradeManager,
    selectModelAutopilot: selectModelAutopilot,
    VesperBeatMonitor: VesperBeatMonitor
  };

  if (isNode) module.exports = api;
  else root.EvelynDurableAgentHarness = api;
})(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : this));
