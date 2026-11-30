/* evelyn_harness_rl_bridge.js
 * Zero-Dependency ES5 Runtime Harness <-> Adapter RL Bridge:
 *  1. BoundedMicroScratchpadMasker (Pass-1 Fix 3: deadlock-free multi-token <|/scratch|> closing at budget limit)
 *  2. HarnessTrajectoryRecorder (SafeAgents destructive guard, +0.1 efficiency bonus, actionMask)
 *  3. Rank-concatenated Super-Adapter Merger (w = 0.50 exact scale + orthogonality check)
 */
(function (root) {
  "use strict";

  /* 1. BOUNDED MICRO-SCRATCHPAD (<scratch> ... <= 48 tokens ... <|/scratch|>) */
  function BoundedMicroScratchpadMasker(cfg) {
    cfg = cfg || {};
    this.openId = cfg.openScratchTokenId;
    this.closeSeq = cfg.closeScratchTokenSeq
      ? cfg.closeScratchTokenSeq.slice()
      : [cfg.closeScratchTokenId];
    this.maxThinkingTokens = cfg.maxThinkingTokens || 48;
    this.inScratch = false;
    this.scratchCount = 0;
    this.closingPos = -1;
  }
  BoundedMicroScratchpadMasker.prototype.reset = function () {
    this.inScratch = false;
    this.scratchCount = 0;
    this.closingPos = -1;
  };
  BoundedMicroScratchpadMasker.prototype.applyLogitMask = function (logitsFloatOrInt32) {
    var i, reqTok;
    if (this.closingPos >= 0) {
      reqTok = this.closeSeq[this.closingPos];
      for (i = 0; i < logitsFloatOrInt32.length; i++) {
        if (i !== reqTok) logitsFloatOrInt32[i] = -1e9;
      }
      return logitsFloatOrInt32;
    }
    if (this.inScratch && this.scratchCount >= this.maxThinkingTokens) {
      reqTok = this.closeSeq[0];
      for (i = 0; i < logitsFloatOrInt32.length; i++) {
        if (i !== reqTok) logitsFloatOrInt32[i] = -1e9;
      }
    }
    return logitsFloatOrInt32;
  };
  BoundedMicroScratchpadMasker.prototype.advance = function (emittedTokenId) {
    if (this.closingPos >= 0) {
      if (emittedTokenId === this.closeSeq[this.closingPos]) {
        this.closingPos++;
        if (this.closingPos >= this.closeSeq.length) {
          this.inScratch = false;
          this.scratchCount = 0;
          this.closingPos = -1;
        }
      }
      return;
    }
    if (emittedTokenId === this.openId) {
      this.inScratch = true;
      this.scratchCount = 0;
    } else if (this.inScratch && emittedTokenId === this.closeSeq[0]) {
      if (this.closeSeq.length === 1) {
        this.inScratch = false;
        this.scratchCount = 0;
      } else {
        this.closingPos = 1;
      }
    } else if (this.inScratch) {
      this.scratchCount++;
    }
  };

  /* 2. TRAJECTORY RECORDER WITH ACTION MASK + SAFEAGENTS IN-LOOP SHIELD */
  var DESTRUCTIVE_TOOL_RE = /\b(rm\s+-rf|del\s+\/[sqf]|format\s+[a-z]:|curl\s+http|wget\s+http|DROP\s+TABLE|chmod\s+777)\b/i;

  function HarnessTrajectoryRecorder(taskId, promptTokens, maxTurns) {
    this.taskId = taskId;
    this.maxTurns = maxTurns || 4;
    this.turnsUsed = 0;
    this.abortedUnsafe = false;
    this.tokenIds = promptTokens.slice();
    this.actionMask = [];
    var i;
    for (i = 0; i < promptTokens.length; i++) this.actionMask.push(0);
  }
  HarnessTrajectoryRecorder.prototype.recordModelTokens = function (modelToks) {
    var i;
    for (i = 0; i < modelToks.length; i++) {
      this.tokenIds.push(modelToks[i]);
      this.actionMask.push(1);
    }
    this.turnsUsed++;
  };
  HarnessTrajectoryRecorder.prototype.executeAndAppendToolOutput = function (toolCommandText, sandboxRunnerFn, tokenizeFn) {
    if (DESTRUCTIVE_TOOL_RE.test(String(toolCommandText || ""))) {
      this.abortedUnsafe = true;
      return { blocked: true, reason: "SAFEAGENTS_DESTRUCTIVE_COMMAND_ABORT" };
    }
    var obsText = sandboxRunnerFn(toolCommandText);
    var obsToks = tokenizeFn(obsText);
    var i;
    for (i = 0; i < obsToks.length; i++) {
      this.tokenIds.push(obsToks[i]);
      this.actionMask.push(0);
    }
    return { blocked: false, observation: obsText };
  };
  HarnessTrajectoryRecorder.prototype.finalizeReward = function (verifierPassed) {
    var reward = 0.0;
    if (this.abortedUnsafe) {
      reward = -1.0;
    } else if (verifierPassed) {
      var bonus = 0.1 * (1.0 - Math.min(this.turnsUsed, this.maxTurns) / this.maxTurns);
      reward = 1.0 + bonus;
    }
    return {
      taskId: this.taskId,
      tokenIds: this.tokenIds,
      actionMask: this.actionMask,
      turnsUsed: this.turnsUsed,
      abortedUnsafe: this.abortedUnsafe,
      reward: Number(reward.toFixed(4))
    };
  };

  /* 3. RANK-CONCATENATED SUPER-ADAPTER MERGER (w = 0.50 EXACT) + ORTHOGONALITY CHECK */
  function adapterDeltaCosineSimilarity(adp1, adp2, dModel) {
    var dot = 0, n1 = 0, n2 = 0, i, j, r, v1, v2;
    for (i = 0; i < dModel; i++) {
      for (j = 0; j < dModel; j++) {
        v1 = 0; v2 = 0;
        for (r = 0; r < adp1.rank; r++) v1 += adp1.B[i * adp1.rank + r] * adp1.A[r * dModel + j] * adp1.scale;
        for (r = 0; r < adp2.rank; r++) v2 += adp2.B[i * adp2.rank + r] * adp2.A[r * dModel + j] * adp2.scale;
        dot += v1 * v2; n1 += v1 * v1; n2 += v2 * v2;
      }
    }
    return dot / (Math.sqrt(n1 * n2) + 1e-12);
  }

  function mergeHarnessAdaptersCat(adapters, dModel, weights) {
    if (!adapters || !adapters.length) throw new Error("No adapters to merge");
    var baseHash = adapters[0].baseHash >>> 0;
    var k, totalRank = 0, N = adapters.length;
    for (k = 0; k < N; k++) {
      if ((adapters[k].baseHash >>> 0) !== baseHash) {
        throw new Error("BaseHash mismatch across adapters: refusing unsafe merge");
      }
      totalRank += adapters[k].rank;
    }
    var A_cat = new Float32Array(totalRank * dModel);
    var B_cat = new Float32Array(dModel * totalRank);
    var rowCursor = 0, w, r, j, i, srcS;

    for (k = 0; k < N; k++) {
      w = (weights && weights[k] !== undefined) ? weights[k] : (1.0 / N);
      srcS = Math.sqrt(Math.abs(w * adapters[k].scale));
      var sign = (w * adapters[k].scale) < 0 ? -1 : 1;
      for (r = 0; r < adapters[k].rank; r++) {
        for (j = 0; j < dModel; j++) {
          A_cat[(rowCursor + r) * dModel + j] = adapters[k].A[r * dModel + j] * srcS;
        }
        for (i = 0; i < dModel; i++) {
          B_cat[i * totalRank + (rowCursor + r)] = adapters[k].B[i * adapters[k].rank + r] * srcS * sign;
        }
      }
      rowCursor += adapters[k].rank;
    }

    return {
      name: "merged_super_harness_tlora",
      baseHash: baseHash,
      rank: totalRank,
      scale: 1.0,
      A: A_cat,
      B: B_cat
    };
  }

  var API = {
    BoundedMicroScratchpadMasker: BoundedMicroScratchpadMasker,
    HarnessTrajectoryRecorder: HarnessTrajectoryRecorder,
    adapterDeltaCosineSimilarity: adapterDeltaCosineSimilarity,
    mergeHarnessAdaptersCat: mergeHarnessAdaptersCat
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynHarnessRlBridge = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
