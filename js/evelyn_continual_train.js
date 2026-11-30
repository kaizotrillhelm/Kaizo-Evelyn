/* evelyn_continual_train.js - Zero-dependency continual training for Evelyn TNY2 & ROY3 Echoes.
   Plain ES5, works 100% in browsers (file://, zero Node) AND Node.
   Level-2 optimizations for learning across multiple books without forgetting:
     1. Warm-start from an existing .roy3 or .bin (dequantizes Int8+scale back to Float32 master weights).
     2. Stratified ReplayBuffer (mixes older books + new book + 2x-oversampled EvelynCodeLoop repair traces).
     3. EWC-Lite diagonal Fisher anchor penalty (protects Book 1 circuits while learning Book 2..N).
     4. QAT-Lite straight-through per-row Int8 simulation across ALL layers (eliminates quantization drop). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Tr = isNode ? require("./evelyn_train.js") : root.EvelynTrain;
  var MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl;
  var TF = null;
  try { TF = isNode ? require("./evelyn_tinyforge.js") : root.EvelynTinyForge; } catch (eTf) { TF = null; }
  var KTN = null;
  try { KTN = isNode ? require("./evelyn_ktn_ledger.js") : root.EvelynKTN; } catch (eKtn) { KTN = null; }

  /* ======================================================================
     1. STRATIFIED REPLAY BUFFER (BOOKS + CODELOOP FAILURE->REPAIR HARVEST)
     ====================================================================== */
  function ReplayBuffer(maxPerBucket) {
    this.maxPerBucket = maxPerBucket || 250;
    this.buckets = Object.create(null);
  }

  ReplayBuffer.prototype.addPairs = function (bucketName, rows) {
    if (!this.buckets[bucketName]) this.buckets[bucketName] = [];
    var dst = this.buckets[bucketName], i;
    for (i = 0; i < rows.length; i++) {
      dst.push(rows[i]);
      if (dst.length > this.maxPerBucket) dst.shift();
    }
    return dst.length;
  };

  /* Harvest a real failure->repair trace directly from EvelynCodeLoop.run().
     Stores weak->strong code pairs (TinyForge) plus router telemetry. */
  ReplayBuffer.prototype.addCodeLoopTrace = function (task, loopResult, apiName) {
    if (!loopResult || !loopResult.history || !loopResult.history.length) return 0;
    if (loopResult.architectureEscalated) {
      /* Superpowers 3-strike stop: never pollute replay/repair buckets with thrashing guesses. */
      return 0;
    }
    var added = 0, i, h, errText;
    var taskId = (loopResult && loopResult.taskId) || null;
    if (MDL && MDL.isHeldOutTaskId && taskId && MDL.isHeldOutTaskId(taskId)) {
      /* Still record router telemetry; never harvest held-out solution code. */
    } else if (TF && TF.pairsFromLoopResult) {
      var extracted = TF.pairsFromLoopResult(task, loopResult, { taskId: taskId, minDelta: 1 });
      if (extracted && extracted.roy3Rows && extracted.roy3Rows.length) {
        for (i = 0; i < extracted.roy3Rows.length; i++) {
          extracted.roy3Rows[i].hard = true;
          extracted.roy3Rows[i].repair = true;
        }
        this.addPairs("_repair_pairs", extracted.roy3Rows);
        added += extracted.roy3Rows.length;
      }
    }
    for (i = 0; i < loopResult.history.length; i++) {
      h = loopResult.history[i];
      if (!h.ok && h.errors && h.errors.length) {
        errText = String(h.errors[0]).slice(0, 72);
        this.addPairs("_hard_fixes", [{
          prompt: "FIX:" + (apiName || "code") + " " + errText,
          target: loopResult.ok ? "REPAIRED" : "HARD_CHECK",
          heads: [loopResult.ok ? 0.65 : 0.85, 1, 1, 1, 1],
          hard: true
        }]);
        added++;
      }
    }
    this.addPairs("_router_telemetry", [{
      prompt: "RT:" + String(task || "").slice(0, 72),
      target: loopResult.firstDraftOk ? "LOW" : "HIGH",
      heads: [loopResult.firstDraftOk ? 0.20 : 0.75, 1, 0, 1, 0],
      hard: !loopResult.firstDraftOk
    }]);
    return added + 1;
  };

  /* Propose a shelf note from repair experience. A verbatim slice of one scene is refused:
     the note must help at least two tasks and earn back its bytes (MDL.shouldKeepNote). */
  ReplayBuffer.prototype.proposeNote = function (opts) {
    opts = opts || {};
    if (!MDL || typeof MDL.shouldKeepNote !== "function") {
      return { keep: false, reason: "no-mdl", note: null };
    }
    var text = String(opts.text || opts.fullText || "").replace(/\s+/g, " ").slice(0, 400);
    if (!text) return { keep: false, reason: "empty", note: null };
    var decision = MDL.shouldKeepNote({
      text: text,
      taskIds: opts.taskIds || opts.tasksHelped,
      faultsSaved: opts.faultsSaved,
      sourceTaskId: opts.sourceTaskId || opts.harvestedFrom,
      programBytes: opts.programBytes
    });
    if (!decision.keep) {
      return { keep: false, reason: decision.reason, note: null, decision: decision };
    }
    return {
      keep: true,
      reason: decision.reason,
      decision: decision,
      note: {
        shelf: opts.shelf || "harvest",
        topic: opts.topic || "repair lesson",
        fullText: text,
        taskIds: opts.taskIds || [],
        faultsSaved: opts.faultsSaved | 0
      }
    };
  };

  /* opts.rehearsalRatio: TinyForge default 5.0 for repair batches; books keep ~0.7. */
  ReplayBuffer.prototype.sampleBalanced = function (newBucketName, newPairs, rng, opts) {
    opts = opts || {};
    var out = [], i, k;
    for (i = 0; i < newPairs.length; i++) out.push(newPairs[i]);
    var ratio = opts.rehearsalRatio != null ? Number(opts.rehearsalRatio) : 0.7;
    if (!(ratio > 0)) ratio = 0.7;
    var oldBudget = Math.max(8, Math.round(newPairs.length * ratio));
    var oldPool = [];
    for (k in this.buckets) {
      if (k === newBucketName) continue;
      var arr = this.buckets[k];
      for (i = 0; i < arr.length; i++) {
        oldPool.push(arr[i]);
        if (arr[i].hard) oldPool.push(arr[i]); /* 2x oversample real verifier mistakes */
      }
    }
    if (oldPool.length) {
      for (i = 0; i < Math.min(oldBudget, oldPool.length); i++) {
        out.push(oldPool[Math.floor(rng.next() * oldPool.length)]);
      }
    }
    return out;
  };

  /* ======================================================================
     2. WARM-START DEQUANTIZER (RELOADS EXISTING .ROY3 / .BIN INTO TRAINER)
     ====================================================================== */
  function readTableF32(view, u8, off, dst, rows, cols) {
    var r, c, sc;
    for (r = 0; r < rows; r++) {
      sc = view.getFloat32(off.v, true); off.v += 4;
      for (c = 0; c < cols; c++) {
        var b = u8[off.v++];
        dst[r * cols + c] = (b > 127 ? b - 256 : b) * sc;
      }
    }
  }
  function readF32(view, off, dst) {
    for (var i = 0; i < dst.length; i++) { dst[i] = view.getFloat32(off.v, true); off.v += 4; }
  }

  function loadTrainerFromBinary(inputBuf, opts) {
    var ab = inputBuf.buffer ? inputBuf.buffer : inputBuf;
    var bo = inputBuf.byteOffset || 0, bl = inputBuf.byteLength;
    var u8 = new Uint8Array(ab, bo, bl), view = new DataView(ab, bo, bl);
    var magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    var tr, off = { v: 0 }, l;

    if (magic === "ROY3") {
      var h = T3.parseRoy3Header(u8);
      tr = new Tr.EvelynTrainer({
        format: "roy3", VOCAB: h.VOCAB, CTX: h.CTX, D: h.D, L: h.L, H: h.H, HID: h.HID,
        useRoPE: h.useRoPE, NHEADS: h.assistantOutputs, seed: (opts && opts.seed) || 99,
        trainLoops: h.trainLoops || 1,
        loopx: h.loopx || null,
        banachGamma: (opts && opts.banachGamma !== undefined) ? opts.banachGamma : (h.loopx && h.loopx.gamma !== undefined ? h.loopx.gamma : undefined),
        banachWeight: (opts && opts.banachWeight !== undefined) ? opts.banachWeight : undefined,
        tokenizer: (opts && opts.tokenizer) || null,
        tokenizerJSON: (opts && opts.tokenizerJSON) || null,
        maxTargetTokens: (opts && opts.maxTargetTokens) || undefined
      });
      tr._baseCrc = T3.crc32Bytes(u8);
      off.v = h.headerBytes || 24;
    } else if (magic === "TNY2") {
      var D = view.getUint16(4, true), L = view.getUint16(6, true), H = view.getUint16(8, true), HID = view.getUint16(10, true);
      tr = new Tr.EvelynTrainer({ format: "tny2", D: D, L: L, H: H, HID: HID, seed: (opts && opts.seed) || 99 });
      off.v = 12;
    } else {
      throw new Error("Warm-start needs a TNY2 or ROY3 binary");
    }

    readTableF32(view, u8, off, tr.emb.w, tr.VOCAB, tr.D);
    if (!tr.useRoPE && tr.pos) readTableF32(view, u8, off, tr.pos.w, tr.CTX, tr.D);
    for (l = 0; l < tr.L; l++) {
      var ly = tr.layers[l];
      readF32(view, off, ly.g1.w);
      readTableF32(view, u8, off, ly.wq.w, tr.D, tr.D);
      readTableF32(view, u8, off, ly.wk.w, tr.D, tr.D);
      readTableF32(view, u8, off, ly.wv.w, tr.D, tr.D);
      readTableF32(view, u8, off, ly.wo.w, tr.D, tr.D);
      readF32(view, off, ly.g2.w);
      readTableF32(view, u8, off, ly.f1.w, tr.HID, tr.D);
      readTableF32(view, u8, off, ly.f2.w, tr.D, tr.HID);
    }
    readF32(view, off, tr.gf.w);
    if (magic === "ROY3" && tr.NHEADS > 0 && tr.headW) {
      readTableF32(view, u8, off, tr.headW.w, tr.NHEADS, tr.D);
      readF32(view, off, tr.headB.w);
    }
    return tr;
  }

  /* ======================================================================
     3. EWC-LITE ANCHOR + QAT-LITE CONTINUAL TRAINER (ALL LAYERS EXACT)
     ====================================================================== */
  function isF2Param(tr, p) {
    for (var l = 0; l < tr.L; l++) if (tr.layers[l].f2 === p) return true;
    return false;
  }

  function ContinualEchoTrainer(opts) {
    opts = opts || {};
    this.trainer = opts.fromBinary ? loadTrainerFromBinary(opts.fromBinary, opts) : new Tr.EvelynTrainer(opts);
    this.replay = opts.replay || new ReplayBuffer(opts.maxReplayPerBucket || 250);
    this.ewcLambda = opts.ewcLambda !== undefined ? opts.ewcLambda : 0.15;
    this.qatLite = opts.qatLite !== false;
    this.anchorW = null;
    this.fisherDiag = null;
  }

  ContinualEchoTrainer.prototype.captureAnchor = function (anchorRows) {
    var tr = this.trainer, samples = tr.preparePairs(anchorRows || []), i, j, k;
    this.anchorW = []; this.fisherDiag = [];
    for (i = 0; i < tr.params.length; i++) {
      this.anchorW.push(new Float32Array(tr.params[i].w));
      this.fisherDiag.push(new Float32Array(tr.params[i].n));
    }
    if (!samples.length) return;
    var cap = Math.min(samples.length, 48);
    for (i = 0; i < cap; i++) {
      tr.zeroGrad();
      tr.forwardBackwardOne(samples[i], 1.0);
      for (j = 0; j < tr.params.length; j++) {
        var g = tr.params[j].g, f = this.fisherDiag[j];
        for (k = 0; k < g.length; k++) f[k] += (g[k] * g[k]) / cap;
      }
    }
    tr.zeroGrad();
  };

  ContinualEchoTrainer.prototype._applyEwcGrad = function () {
    if (!this.anchorW || !this.fisherDiag || this.ewcLambda <= 0) return;
    var tr = this.trainer, lam = this.ewcLambda, i, k;
    for (i = 0; i < tr.params.length; i++) {
      var w = tr.params[i].w, g = tr.params[i].g, aw = this.anchorW[i], fi = this.fisherDiag[i];
      for (k = 0; k < w.length; k++) g[k] += lam * fi[k] * (w[k] - aw[k]);
    }
  };

  /* QAT-lite straight-through per-row Int8 simulation across ALL 2D matrices */
  ContinualEchoTrainer.prototype._quantizeShadow = function (save) {
    var tr = this.trainer, i, r, c;
    for (i = 0; i < tr.params.length; i++) {
      var p = tr.params[i];
      if (p.n <= tr.D) continue; /* skip 1D gains & biases */
      if (save) {
        if (!p._master) p._master = new Float32Array(p.n);
        p._master.set(p.w);
        var rowCols = isF2Param(tr, p) ? tr.HID : tr.D;
        var rows = (p.n / rowCols) | 0;
        for (r = 0; r < rows; r++) {
          var big = 0, base = r * rowCols, v;
          for (c = 0; c < rowCols; c++) { v = Math.abs(p.w[base + c]); if (v > big) big = v; }
          if (big < 1e-20) continue;
          var sc = big / 127.0, inv = 127.0 / big;
          for (c = 0; c < rowCols; c++) p.w[base + c] = Math.round(p.w[base + c] * inv) * sc;
        }
      } else if (p._master) {
        p.w.set(p._master);
      }
    }
  };

  ContinualEchoTrainer.prototype._runOneEpoch = function (samples, idx, lr, batchSize, wd) {
    var tr = this.trainer, n = samples.length, i, b, sumLm = 0, sumHd = 0;
    for (i = n - 1; i > 0; i--) { var j = Math.floor(tr.rng.next() * (i + 1)), tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; }
    for (i = 0; i < n; i += batchSize) {
      var end = Math.min(n, i + batchSize), bLen = end - i;
      tr.zeroGrad();
      if (this.qatLite) this._quantizeShadow(true);
      for (b = i; b < end; b++) {
        var res = tr.forwardBackwardOne(samples[idx[b]], 1.0 / bLen);
        sumLm += res.lmLoss; sumHd += res.headLoss;
      }
      if (this.qatLite) this._quantizeShadow(false);
      this._applyEwcGrad();
      tr.adamStep(lr, wd, 1.0);
    }
    return { lmLoss: sumLm / Math.max(1, n), headLoss: sumHd / Math.max(1, n) };
  };

  ContinualEchoTrainer.prototype.learnBook = function (bookId, newPairs, opts) {
    opts = opts || {};
    var epochs = opts.epochs || 16, batchSize = opts.batchSize || 6;
    var baseLr = opts.lr || (this.anchorW ? 0.005 : 0.012);
    var wd = opts.weightDecay !== undefined ? opts.weightDecay : 0.01;
    var mixed = this.replay.sampleBalanced(bookId, newPairs, this.trainer.rng);
    var samples = this.trainer.preparePairs(mixed), idx = [], ep, i, history = [];
    for (i = 0; i < samples.length; i++) idx.push(i);

    for (ep = 0; ep < epochs; ep++) {
      var lr = baseLr * (0.2 + 0.8 * 0.5 * (1.0 + Math.cos(Math.PI * ep / Math.max(1, epochs))));
      var r = this._runOneEpoch(samples, idx, lr, batchSize, wd);
      var info = { epoch: ep + 1, epochs: epochs, lmLoss: r.lmLoss, headLoss: r.headLoss, mixedPairs: samples.length };
      history.push(info);
      if (opts.onEpoch) opts.onEpoch(info);
    }
    this.replay.addPairs(bookId, newPairs);
    this.captureAnchor(mixed.slice(0, 48));
    return { history: history, binary: this.trainer.exportBinary() };
  };

  /* TinyForge gated repair training: snapshot -> mix 1:5 -> surgical last2/LoRA -> quality gate -> commit or rollback.
     probeEval(cb) must call cb(null, { coldPassed, coldTotal, loopPassed, loopTotal, taskPass, taskTotal }). */
  ContinualEchoTrainer.prototype.learnRepairsGated = function (repairPairs, opts, cb) {
    opts = opts || {};
    var self = this;
    if (typeof cb !== "function") throw new Error("learnRepairsGated needs a callback");
    var pairs = repairPairs || [];
    if (MDL && MDL.filterTrainingRows) pairs = MDL.filterTrainingRows(pairs);
    if (!pairs.length) {
      cb(null, { kept: false, reason: "no repair pairs", gate: null });
      return { cancel: function () {} };
    }
    var rehearsal = opts.rehearsalPairs || [];
    if (!rehearsal.length) {
      var k, i;
      for (k in this.replay.buckets) {
        if (k === "_repair_pairs") continue;
        var arr = this.replay.buckets[k] || [];
        for (i = 0; i < arr.length; i++) rehearsal.push(arr[i]);
      }
    }
    var mixed = TF && TF.mixWithRehearsal
      ? TF.mixWithRehearsal(pairs, rehearsal, {
          rehearsalRatio: opts.rehearsalRatio != null ? opts.rehearsalRatio : 5,
          maxRepairPairs: opts.maxRepairPairs != null ? opts.maxRepairPairs : 30,
          rng: this.trainer.rng
        }).rows
      : this.replay.sampleBalanced("_repair_pairs", pairs, this.trainer.rng, { rehearsalRatio: 5 });

    var hadLora = !!this.trainer.lora;
    if (opts.lora !== false && !this.trainer.lora) {
      this.trainer.enableLora(opts.loraOpts || { rank: 4, alpha: 8, layers: "last2" });
    } else if (opts.trainableLayers && !this.trainer.lora) {
      this.trainer._applyTrainableMask(opts.trainableLayers || "last2");
    }
    /* Snapshot AFTER LoRA attach so rollback restores A/B too. */
    var snap = this.trainer.snapshotWeights();

    function evaluate(done) {
      if (typeof opts.probeEval === "function") {
        opts.probeEval(done);
        return;
      }
      done(null, {
        coldPassed: 0, coldTotal: 0, loopPassed: 0, loopTotal: 0, taskPass: 0, taskTotal: 0
      });
    }

    evaluate(function (errBefore, before) {
      if (errBefore) { cb(errBefore); return; }
      var trainOpts = {
        epochs: opts.epochs || 4,
        batchSize: opts.batchSize || 2,
        lr: opts.lr != null ? opts.lr : 3e-4,
        weightDecay: opts.weightDecay != null ? opts.weightDecay : 0.01,
        onEpoch: opts.onEpoch
      };
      var samples = self.trainer.preparePairs(mixed);
      var idx = [], ep, info, history = [];
      for (ep = 0; ep < samples.length; ep++) idx.push(ep);
      for (ep = 0; ep < trainOpts.epochs; ep++) {
        info = self.trainer._epoch(samples, idx, ep, trainOpts.epochs, trainOpts.batchSize, trainOpts.lr, trainOpts.weightDecay);
        history.push(info);
        if (trainOpts.onEpoch) trainOpts.onEpoch(info);
      }
      evaluate(function (errAfter, after) {
        if (errAfter) {
          self.trainer.restoreWeights(snap);
          cb(errAfter);
          return;
        }
        var gate = TF && TF.runQualityGate
          ? TF.runQualityGate({ before: before, after: after, minInLoopDelta: opts.minInLoopDelta || 0 })
          : { keep: true, reason: "no-tinyforge-gate", before: before, after: after };
        if (opts.forceKeep) gate = { keep: true, reason: "forceKeep", before: before, after: after };
        if (opts.forceReject) gate = { keep: false, reason: "forceReject", before: before, after: after };
        if (!gate.keep) {
          self.trainer.restoreWeights(snap);
          cb(null, { kept: false, reason: gate.reason, gate: gate, history: history, hadLora: hadLora });
          return;
        }
        self.replay.addPairs("_repair_pairs", pairs);
        self.captureAnchor(mixed.slice(0, 48));
        cb(null, {
          kept: true,
          reason: gate.reason,
          gate: gate,
          history: history,
          binary: self.trainer.exportBinary(),
          mixedPairs: mixed.length
        });
      });
    });
    return { cancel: function () {} };
  };

  ContinualEchoTrainer.prototype.learnBookAsync = function (bookId, newPairs, opts, cb) {
    opts = opts || {};
    var self = this, epochs = opts.epochs || 16, batchSize = opts.batchSize || 6;
    var baseLr = opts.lr || (this.anchorW ? 0.005 : 0.012);
    var wd = opts.weightDecay !== undefined ? opts.weightDecay : 0.01;
    /* Held-out bench tasks (cube/solar/island) never enter replay pairs. */
    if (MDL && MDL.filterTrainingRows) newPairs = MDL.filterTrainingRows(newPairs);
    var mixed = this.replay.sampleBalanced(bookId, newPairs, this.trainer.rng);
    var samples = this.trainer.preparePairs(mixed), idx = [], ep = 0, history = [], cancelled = false, i;
    for (i = 0; i < samples.length; i++) idx.push(i);

    function step() {
      if (cancelled || ep >= epochs) {
        self.replay.addPairs(bookId, newPairs);
        self.captureAnchor(mixed.slice(0, 48));
        cb(null, { history: history, binary: self.trainer.exportBinary(), cancelled: cancelled });
        return;
      }
      var lr = baseLr * (0.2 + 0.8 * 0.5 * (1.0 + Math.cos(Math.PI * ep / Math.max(1, epochs))));
      var r = self._runOneEpoch(samples, idx, lr, batchSize, wd);
      ep++;
      var info = { epoch: ep, epochs: epochs, lmLoss: r.lmLoss, headLoss: r.headLoss, mixedPairs: samples.length };
      history.push(info);
      if (opts.onEpoch) opts.onEpoch(info);
      setTimeout(step, 0);
    }
    setTimeout(step, 0);
    return { cancel: function () { cancelled = true; } };
  };

  ContinualEchoTrainer.prototype.expertIteration = function (rows, verify, opts) {
    opts = opts || {};
    var kept = [], i, row, verdict;
    for (i = 0; i < rows.length; i++) {
      row = rows[i];
      verdict = verify ? verify(row) : { ok: true };
      if (verdict && verdict.ok) kept.push(row);
    }
    var replay = this.replay.sampleBalanced(opts.bookId || "expert", kept, this.trainer.rng);
    var mixed = replay.concat(kept);
    if (this.trainer && mixed.length && this.trainer.train) {
      try { this.trainer.train(mixed, { epochs: opts.epochs || 1, lr: opts.lr || 0.01 }); } catch (eTr) { /* a shape mismatch stays a no-op for the caller */ }
    }
    return { kept: kept.length, mixed: mixed.length };
  };

  /* KTN Surgical Masked Row Repair (KTN Section 5.6 & R3-E2):
     Exposes poisonedSourceId, freezes ALL unaffected rows/layers (zero leak outside mask),
     fine-tunes ONLY the poisoned emb KID rows on cleanPairs, and re-seats them at docked authority. */
  ContinualEchoTrainer.prototype.surgicalRepairKTN = function (ledger, poisonedSourceId, cleanPairs, cleanSources, opts) {
    opts = opts || {};
    if (!KTN) throw new Error("surgicalRepairKTN requires evelyn_ktn_ledger.js");
    if (!ledger || typeof ledger.exposePoisonedSource !== "function") {
      throw new Error("surgicalRepairKTN requires a KRecordLedger instance");
    }
    var tr = this.trainer;
    var exposure = ledger.exposePoisonedSource(poisonedSourceId, opts);
    var qKids = exposure.quarantinedKids || [];
    var rowMask = new Uint8Array(tr.VOCAB);
    var kidByRow = Object.create(null);
    var i, k, info, touchedRows = 0;

    for (i = 0; i < qKids.length; i++) {
      k = qKids[i];
      info = ledger.kids[k];
      if (info && info.table === "emb" && info.row >= 0 && info.row < tr.VOCAB) {
        if (!rowMask[info.row]) touchedRows++;
        rowMask[info.row] = 1;
        kidByRow[info.row] = k;
      }
    }

    var frozenSnap = [];
    for (i = 0; i < tr.params.length; i++) frozenSnap.push(new Float32Array(tr.params[i].w));

    var steps = opts.steps || opts.epochs || 6;
    var lr = opts.lr !== undefined ? opts.lr : 0.01;
    var samples = tr.preparePairs(cleanPairs || []);
    var D = tr.D, stepIdx, s, r, c, off;

    if (touchedRows > 0 && samples.length > 0) {
      for (stepIdx = 0; stepIdx < steps; stepIdx++) {
        tr.zeroGrad();
        for (s = 0; s < samples.length; s++) {
          tr.forwardBackwardOne(samples[s], 1.0 / samples.length);
        }
        /* Zero every parameter gradient except masked emb rows */
        for (i = 0; i < tr.params.length; i++) {
          if (tr.params[i] !== tr.emb) {
            var gp = tr.params[i].g;
            for (c = 0; c < gp.length; c++) gp[c] = 0;
          } else {
            for (r = 0; r < tr.VOCAB; r++) {
              if (!rowMask[r]) {
                off = r * D;
                for (c = 0; c < D; c++) tr.emb.g[off + c] = 0;
              }
            }
          }
        }
        tr.adamStep(lr, 0.0, 1.0);
        /* Exact freeze guarantee against AdamW momentum/decay drift on unmasked params */
        for (i = 0; i < tr.params.length; i++) {
          if (tr.params[i] !== tr.emb) {
            tr.params[i].w.set(frozenSnap[i]);
          } else {
            var snapEmb = frozenSnap[i];
            for (r = 0; r < tr.VOCAB; r++) {
              if (!rowMask[r]) {
                off = r * D;
                for (c = 0; c < D; c++) tr.emb.w[off + c] = snapEmb[off + c];
              }
            }
          }
        }
      }
    }

    /* Verify zero leak outside mask and compute fresh SHA-256 value hashes for repaired KIDs */
    var maxOutsideLeak = 0.0, newHashes = Object.create(null);
    for (i = 0; i < tr.params.length; i++) {
      var curW = tr.params[i].w, baseW = frozenSnap[i];
      if (tr.params[i] !== tr.emb) {
        for (c = 0; c < curW.length; c++) {
          var df = Math.abs(curW[c] - baseW[c]);
          if (df > maxOutsideLeak) maxOutsideLeak = df;
        }
      } else {
        for (r = 0; r < tr.VOCAB; r++) {
          off = r * D;
          if (!rowMask[r]) {
            for (c = 0; c < D; c++) {
              var dfE = Math.abs(curW[off + c] - baseW[off + c]);
              if (dfE > maxOutsideLeak) maxOutsideLeak = dfE;
            }
          } else if (kidByRow[r]) {
            newHashes[kidByRow[r]] = KTN.hashFloatRow(curW.subarray(off, off + D), 1.0);
          }
        }
      }
    }

    var reseated = ledger.markSurgicallyRepaired(
      qKids,
      newHashes,
      cleanSources || ["sovereign_clean_repair"],
      opts
    );

    return {
      quarantinedKids: qKids,
      touchedRows: touchedRows,
      frozenRows: tr.VOCAB - touchedRows,
      paramsUpdatedPerStep: touchedRows * D,
      maxOutsideLeak: maxOutsideLeak,
      reseatedRecords: reseated,
      binary: tr.exportBinary()
    };
  };

  var API = {
    ReplayBuffer: ReplayBuffer,
    loadTrainerFromBinary: loadTrainerFromBinary,
    ContinualEchoTrainer: ContinualEchoTrainer,
    KTN: KTN,
    proposeNote: function (opts) { return new ReplayBuffer().proposeNote(opts); }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynContinualTrain = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
