/* evelyn_rsi_looper.js - Autonomous Multi-Generation Recursive Self-Improvement ("SelfWrite" & rse_looper)
   and Banach Fixed-Point Alignment for Sovereign ROY3 Looped Echoes.
   Plain ES5, zero dependencies, runs 100% in a browser (file://) and in Node.

   Key pillars (ported natively to Evelyn ROY3 + TLRA v2):
     1. Surgical Loop-Control Editing: freezes 100% of base embeddings, Q/K/V, and FFN/MoE expert tables
        (_baseCrc locked via EvelynInfraRSI.initContract); updates ONLY g1, g2, gf gains and wo / router
        TLRA v2 side-branches.
     2. Banach Fixed-Point Alignment: measures and enforces ||delta x^(k)||_2 <= gamma ||delta x^(k-1)||_2
        across loop passes so inference-time pass overrides (e.g. 2->4 or 3->4 passes) achieve 0% repeats.
     3. Teacher-Free Multi-Generation SelfWrite RSI: samples diverse multi-pass rollouts on unlabeled tasks,
        scores them via deterministic self-consistency + sandboxed JS/DOM/Three.js/Universe-Synth verifiers
        (0 commercial brand leaks), filters to Goldilocks / verified improvements, mixes 5:1 rehearsal,
        and monotonically commits only non-regressing .tlora cartridges. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var Tr = isNode ? require("./evelyn_train.js") : root.EvelynTrain;
  var CT = isNode ? require("./evelyn_continual_train.js") : root.EvelynContinualTrain;
  var E = null;
  try { E = isNode ? require("./evelyn_core.js") : root.Evelyn; } catch (e0) { E = null; }
  var Drv = null;
  try { Drv = isNode ? require("./evelyn_gguf_driver.js") : root.EvelynGGUF; } catch (e1) { Drv = null; }
  var Infra = null;
  try { Infra = isNode ? require("./evelyn_infra_rsi.js") : root.EvelynInfraRSI; } catch (e2) { Infra = null; }

  /* Hard Personal Story Universe Canon Rule: 0 real-world commercial audio/synth/plugin brand leaks. */
  var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys)\b/i;

  /* Detect contiguous tail or short-period degenerative token repetition loops (0% repeats target). */
  function hasDegenerateRepeat(text, opts) {
    opts = opts || {};
    var s = String(text || "");
    if (!s) return false;
    if (Drv && typeof Drv.loopDetected === "function") {
      if (Drv.loopDetected(s, opts.window || 48, opts.repeats !== undefined ? opts.repeats : 2)) return true;
    }
    /* Standalone pure-ES5 tail & token-ngram repeat detector (catches short 4..23 char loops too). */
    var n = s.length, p, k, unit, ok;
    var minP = opts.minPeriod || 6;
    var need = opts.needCopies || 4;
    if (n >= minP * need) {
      var maxP = Math.min(80, Math.floor(n / need));
      for (p = minP; p <= maxP; p++) {
        unit = s.slice(n - p);
        if (/^[\s=\-*#_/~.|\x60]+$/.test(unit)) continue;
        ok = true;
        for (k = 1; k < need; k++) {
          if (s.slice(n - (k + 1) * p, n - k * p) !== unit) { ok = false; break; }
        }
        if (ok) return true;
      }
    }
    return false;
  }

  /* Empirically measure hidden-state delta norms ||x^(k) - x^(k-1)||_2 across passes 1..maxPasses
     on a loaded Roy3Model. Verifies Banach contraction (ratio < 1) at inference time. */
  function measureBanachContraction(model, inputOrTokens, maxPasses) {
    if (!model || !model.loaded) throw new Error("measureBanachContraction needs a loaded Roy3Model");
    var origLoops = model.inferenceLoops || model.trainLoops || 1;
    var M = Math.max(2, Math.min(16, (maxPasses || Math.max(4, origLoops + 1)) | 0));
    var toks = Array.isArray(inputOrTokens) ? inputOrTokens.slice(0) : model._encode(String(inputOrTokens || "probe"));
    if (!toks.length) toks = [2];
    var states = [], k, i, p;
    for (k = 1; k <= M; k++) {
      model.setInferenceLoops(k);
      model.reset();
      for (p = 0; p < toks.length && p < model.CTX - 1; p++) {
        model.step(toks[p] % model.VOCAB, p, p === toks.length - 1);
      }
      states.push(new Float32Array(model.bx));
    }
    model.setInferenceLoops(origLoops);
    model.reset();

    var deltas = [], ratios = [], maxRatio = 0;
    for (k = 1; k < states.length; k++) {
      var sumSq = 0, d;
      for (i = 0; i < model.D; i++) {
        d = states[k][i] - states[k - 1][i];
        sumSq += d * d;
      }
      deltas.push(Math.sqrt(sumSq));
    }
    for (k = 1; k < deltas.length; k++) {
      var r = deltas[k] / Math.max(1e-9, deltas[k - 1]);
      ratios.push(r);
      if (r > maxRatio) maxRatio = r;
    }
    return {
      maxPasses: M,
      deltaNorms: deltas,
      contractionRatios: ratios,
      maxRatio: maxRatio,
      finalDeltaNorm: deltas.length ? deltas[deltas.length - 1] : 0,
      contracted: deltas.length >= 2 ? (deltas[deltas.length - 1] <= deltas[0] + 1e-6 && maxRatio < 1.0) : true
    };
  }

  /* 4-Gate Self-Verifier Audit (rejects empty, rejects stub, deterministic on gold, rejects known-wrong). */
  function auditVerifier(taskSpec, verifyFn) {
    var emptyOk = !!(verifyFn("", taskSpec) || {}).ok;
    var stubOk = !!(verifyFn("return null; // TODO", taskSpec) || {}).ok;
    var goldOk1 = taskSpec && taskSpec.goldSolution !== undefined ? !!(verifyFn(taskSpec.goldSolution, taskSpec) || {}).ok : true;
    var goldOk2 = taskSpec && taskSpec.goldSolution !== undefined ? !!(verifyFn(taskSpec.goldSolution, taskSpec) || {}).ok : true;
    var wrongOk = taskSpec && taskSpec.knownWrong !== undefined ? !!(verifyFn(taskSpec.knownWrong, taskSpec) || {}).ok : false;
    var passed = (!emptyOk) && (!stubOk) && goldOk1 && (goldOk1 === goldOk2) && (!wrongOk);
    return {
      rejectsEmptyAndStub: (!emptyOk) && (!stubOk),
      deterministicGold: goldOk1 && (goldOk1 === goldOk2),
      rejectsKnownWrong: !wrongOk,
      approved: passed
    };
  }

  function goldilocksGroup(rollouts) {
    var wins = 0, i;
    for (i = 0; i < rollouts.length; i++) if (rollouts[i].reward >= 1.0) wins++;
    return wins > 0 && wins < rollouts.length;
  }

  /* Extract trailing integer/decimal answer from a math completion (no ground-truth label needed). */
  function extractMathAnswer(text) {
    var s = String(text || "");
    var m = /(?:Answer\s*[:=]\s*|->\s*)(-?\d+(?:\.\d+)?)/i.exec(s);
    if (m) return m[1];
    var all = s.match(/-?\d+(?:\.\d+)?/g);
    return all && all.length ? all[all.length - 1] : null;
  }

  /* Check whether intermediate arithmetic equations written in a math scratchpad ("17 * 20 = 340") hold. */
  function checkInternalEquations(text) {
    var s = String(text || ""), re = /(-?\d+)\s*([+\-*\/])\s*(-?\d+)\s*=\s*(-?\d+)/g, m, checked = 0, ok = 0;
    while ((m = re.exec(s)) !== null) {
      var a = Number(m[1]), op = m[2], b = Number(m[3]), c = Number(m[4]), exp;
      if (op === "+") exp = a + b;
      else if (op === "-") exp = a - b;
      else if (op === "*") exp = a * b;
      else if (op === "/") { if (b === 0) return { checked: checked + 1, ok: ok, valid: false }; exp = a / b; }
      checked++;
      if (Math.abs(exp - c) < 1e-6) ok++;
    }
    return { checked: checked, ok: ok, valid: checked === 0 ? true : (ok === checked) };
  }

  /* Teacher-free self-verification across a group of multi-pass math rollouts:
     1) Rejects any rollout with degenerative repeats or banned commercial brands.
     2) Rejects rollouts whose own intermediate scratchpad equations contradict arithmetic.
     3) Scores self-consistent majority consensus weighted by deeper-pass rollouts (4-pass > 3-pass). */
  function selfVerifyMathRollouts(rollouts, taskSpec) {
    var votes = Object.create(null), validIdx = [], i, r, ans, eq;
    for (i = 0; i < rollouts.length; i++) {
      r = rollouts[i];
      if (!r.text || !r.text.replace(/\s+/g, "") || hasDegenerateRepeat(r.text) || BANNED_BRAND_RE.test(r.text)) {
        r.reward = -1.0;
        r.reason = "repeat_or_empty";
        continue;
      }
      eq = checkInternalEquations(r.text);
      if (!eq.valid) {
        r.reward = 0.0;
        r.reason = "invalid_scratchpad_eq";
        continue;
      }
      ans = extractMathAnswer(r.text);
      if (ans === null) {
        r.reward = 0.0;
        r.reason = "no_answer_number";
        continue;
      }
      r.extractedAnswer = ans;
      r.eqChecked = eq.checked;
      /* If taskSpec supplies a deterministic verifier (held-out eval only), do NOT leak expected answer during unlabeled RSI unless taskSpec.useVerifier is set. */
      var w = (r.passes || 1) >= 3 ? 1.25 : 1.0;
      if (eq.checked > 0) w += 0.25;
      votes[ans] = (votes[ans] || 0) + w;
      validIdx.push(i);
    }
    var bestAns = null, bestVote = 0, totalVote = 0, k;
    for (k in votes) {
      totalVote += votes[k];
      if (votes[k] > bestVote) { bestVote = votes[k]; bestAns = k; }
    }
    var confident = bestAns !== null && totalVote > 0 && (bestVote / totalVote) >= 0.5;
    for (i = 0; i < validIdx.length; i++) {
      r = rollouts[validIdx[i]];
      if (confident && r.extractedAnswer === bestAns) {
        r.reward = 1.0 + (r.eqChecked > 0 ? 0.1 : 0.0);
        r.reason = "self_consistent_consensus";
      } else {
        r.reward = 0.0;
        r.reason = "minority_answer";
      }
    }
    return { consensusAnswer: confident ? bestAns : null, confidence: totalVote > 0 ? bestVote / totalVote : 0, rollouts: rollouts };
  }

  /* Deterministic multi-domain verifier (no teacher model needed): JS functions, HTML UI, Three.js, Tracker JSON, Math. */
  function verifyDomainOutput(text, taskSpec) {
    taskSpec = taskSpec || {};
    var s = String(text || "");
    if (!s.replace(/\s+/g, "")) return { ok: false, reason: "empty" };
    if (hasDegenerateRepeat(s)) return { ok: false, reason: "degenerate_repeat" };
    if (BANNED_BRAND_RE.test(s)) return { ok: false, reason: "banned_brand_leak" };
    if (typeof taskSpec.verify === "function") return taskSpec.verify(s, taskSpec);

    var kind = taskSpec.kind || "";
    var prompt = String(taskSpec.prompt || "");
    if (!kind) {
      if (prompt.indexOf("[MATH]") === 0) kind = "math";
      else if (prompt.indexOf("[CODE_JS]") === 0) kind = "code_js";
      else if (prompt.indexOf("[THREE_SCENE]") === 0) kind = "three_scene";
      else if (prompt.indexOf("[WEB_APP]") === 0 || prompt.indexOf("[WEB_UI]") === 0) kind = "web_ui";
      else if (prompt.indexOf("[TRACKER_LLM]") === 0) kind = "tracker_json";
    }

    if (kind === "math") {
      var eq = checkInternalEquations(s);
      var ans = extractMathAnswer(s);
      if (!eq.valid || ans === null) return { ok: false, reason: "math_invalid" };
      if (taskSpec.expectedAnswer !== undefined) {
        return { ok: String(ans) === String(taskSpec.expectedAnswer), reason: "exact_math", answer: ans };
      }
      return { ok: true, reason: "self_checked_math", answer: ans };
    }
    if (kind === "code_js") {
      var clean = s.replace(/\x60\x60\x60(?:javascript|js)?/gi, "").replace(/\x60\x60\x60/g, "").trim();
      if (!/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/.test(clean) || /\bTODO\b/.test(clean)) return { ok: false, reason: "no_fn" };
      try {
        var fnName = (/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/.exec(clean) || [])[1];
        var runner = new Function(clean + "\nreturn typeof " + fnName + " === 'function' ? " + fnName + " : null;");
        var fn = runner();
        if (typeof fn !== "function") return { ok: false, reason: "not_callable" };
        if (taskSpec.assertions && taskSpec.assertions.length) {
          for (var a = 0; a < taskSpec.assertions.length; a++) {
            var tc = taskSpec.assertions[a];
            var got = fn.apply(null, tc.args);
            if (JSON.stringify(got) !== JSON.stringify(tc.expected)) return { ok: false, reason: "assertion_failed" };
          }
        } else {
          var probeOut = fn([1, 2, 3, 4]);
          if (probeOut === null || probeOut === undefined || (typeof probeOut === "number" && !isFinite(probeOut))) {
            return { ok: false, reason: "probe_bad_return" };
          }
        }
        return { ok: true, reason: "js_exec_ok" };
      } catch (eJs) {
        return { ok: false, reason: "js_syntax_or_runtime: " + String(eJs.message || eJs) };
      }
    }
    if (kind === "three_scene") {
      var ok3 = /<!doctype\s+html>/i.test(s) && /<\/html>/i.test(s) &&
        /new\s+THREE\.Scene\s*\(/i.test(s) && /new\s+THREE\.PerspectiveCamera\s*\(/i.test(s) &&
        /new\s+THREE\.WebGLRenderer\s*\(/i.test(s) && /new\s+THREE\.Mesh\s*\(/i.test(s) &&
        /requestAnimationFrame/i.test(s);
      return { ok: ok3, reason: ok3 ? "three_scene_ok" : "three_scene_incomplete" };
    }
    if (kind === "web_ui") {
      var okW = /<!doctype\s+html>/i.test(s) && /<html\b/i.test(s) && /<\/html>/i.test(s) && /<script\b/i.test(s);
      if (taskSpec.requiredTitle && s.indexOf(taskSpec.requiredTitle) < 0) okW = false;
      return { ok: okW, reason: okW ? "web_ui_ok" : "web_ui_incomplete" };
    }
    if (kind === "tracker_json") {
      var st = s.indexOf("{"), en = s.lastIndexOf("}");
      if (st < 0 || en <= st) return { ok: false, reason: "no_json_braces" };
      try {
        var obj = JSON.parse(s.slice(st, en + 1));
        var okT = !!(obj && typeof obj === "object" && (obj.action || obj.synthId || obj.preset || obj.universeName));
        return { ok: okT, reason: okT ? "tracker_json_ok" : "missing_tracker_fields" };
      } catch (eJ) {
        return { ok: false, reason: "invalid_json" };
      }
    }
    return { ok: s.length > 0, reason: "non_empty" };
  }

  /* Sample one rollout from a Roy3Model with specified inference loop passes and temperature/top-k jitter. */
  function generateRollout(model, prompt, opts) {
    opts = opts || {};
    var origLoops = model.inferenceLoops || model.trainLoops || 1;
    var passes = opts.passes ? (opts.passes | 0) : origLoops;
    var temp = opts.temperature !== undefined ? Number(opts.temperature) : 0.0;
    var maxTokens = opts.maxTokens || 64;
    var rng = opts.rng || null;

    if (passes !== origLoops) model.setInferenceLoops(passes);
    model.reset();
    var toks = model._encode(String(prompt || ""));
    var maxP = Math.max(8, model.CTX - maxTokens - 2);
    if (toks.length > maxP) toks = toks.slice(toks.length - maxP);
    var p = 0, i, s;
    for (i = 0; i < toks.length; i++, p++) model.step(toks[i] % model.VOCAB, p, false);
    model.step(1, p++, true);

    var outIds = [];
    for (s = 0; s < maxTokens && p < model.CTX; s++) {
      var sc = model.score, chosen = 2;
      if (temp <= 1e-4 || !rng) {
        var best = 1, bestV = sc[1];
        for (i = 2; i < model.VOCAB; i++) if (sc[i] > bestV) { bestV = sc[i]; best = i; }
        chosen = best;
      } else {
        /* Top-4 softmax sampling for exploration rollouts without blowing up memory. */
        var topI = [1, 2, 3, 4], topV = [-1e30, -1e30, -1e30, -1e30], k, ins;
        var capV = Math.min(model.VOCAB, 4);
        for (k = 0; k < capV; k++) { topI[k] = k + 1 < model.VOCAB ? k + 1 : 1; topV[k] = sc[topI[k]]; }
        topI.length = capV; topV.length = capV;
        for (i = 1; i < model.VOCAB; i++) {
          var v = sc[i];
          for (k = 0; k < capV; k++) {
            if (v > topV[k]) {
              for (ins = capV - 1; ins > k; ins--) { topV[ins] = topV[ins - 1]; topI[ins] = topI[ins - 1]; }
              topV[k] = v; topI[k] = i;
              break;
            }
          }
        }
        var mx = topV[0], sum = 0, probs = [];
        for (k = 0; k < capV; k++) { var ex = Math.exp((topV[k] - mx) / temp); probs.push(ex); sum += ex; }
        var u = rng.next() * sum, acc = 0;
        chosen = topI[0];
        for (k = 0; k < capV; k++) { acc += probs[k]; if (u <= acc) { chosen = topI[k]; break; } }
      }
      if (chosen <= 1) break;
      outIds.push(chosen);
      model.step(chosen, p++, true);
    }
    if (passes !== origLoops) model.setInferenceLoops(origLoops);
    return { text: model._decode(outIds), tokenIds: outIds, passes: passes };
  }

  /* ======================================================================
     AUTONOMOUS MULTI-GENERATION RSI LOOPER ("SelfWrite" + rse_looper)
     ====================================================================== */
  function RsiLooperEngine(opts) {
    opts = opts || {};
    if (!opts.baseBinary) throw new Error("RsiLooperEngine requires opts.baseBinary (Uint8Array or ArrayBuffer)");
    var ab = opts.baseBinary.buffer ? opts.baseBinary.buffer : opts.baseBinary;
    var bo = opts.baseBinary.byteOffset || 0;
    var bl = opts.baseBinary.byteLength;
    this.baseBytes = new Uint8Array(ab.slice(bo, bo + bl));
    this.baseCrc = T3.crc32Bytes(this.baseBytes);
    this.contract = Infra && Infra.initContract ? Infra.initContract({
      name: "roy3:rse_looper_base",
      baseCrc: this.baseCrc,
      byteLength: this.baseBytes.length
    }) : null;

    this.tokenizer = opts.tokenizer || null;
    this.banachGamma = opts.banachGamma !== undefined ? Number(opts.banachGamma) : 0.75;
    this.banachWeight = opts.banachWeight !== undefined ? Number(opts.banachWeight) : 0.05;
    this.rank = opts.rank || 4;
    this.alpha = opts.alpha || (this.rank * 2);

    this.evalModel = new T3.Roy3Model({ tokenizer: this.tokenizer });
    this.evalModel.loadFromArrayBuffer(this.baseBytes, { tokenizer: this.tokenizer });
    this.baseLoops = this.evalModel.trainLoops || 1;
    this.evalLoops = opts.evalLoops || Math.min(16, Math.max(2, this.baseLoops + 1));

    this.trainer = CT.loadTrainerFromBinary(this.baseBytes, {
      seed: opts.seed || 2026,
      tokenizer: this.tokenizer,
      banachGamma: this.banachGamma,
      banachWeight: this.banachWeight,
      maxTargetTokens: opts.maxTargetTokens || 96
    });
    this.trainer.enableLoopControlRsi({
      rank: this.rank,
      alpha: this.alpha,
      baseCrc: this.baseCrc,
      banachGamma: this.banachGamma,
      banachWeight: this.banachWeight
    });

    this.replay = new CT.ReplayBuffer(opts.maxReplay || 256);
    if (opts.rehearsalPairs && opts.rehearsalPairs.length) {
      this.replay.addPairs("ccore_rehearsal", opts.rehearsalPairs);
    }
    this.rng = new Tr.XorShift((opts.seed || 2026) + 17);
  }

  /* Count trainable vs frozen parameters to prove surgical (< ~5-15% in micro, ~1% in large MoE) control-only scope. */
  RsiLooperEngine.prototype.parameterAudit = function () {
    var trainable = 0, frozen = 0, i, p;
    for (i = 0; i < this.trainer.params.length; i++) {
      p = this.trainer.params[i];
      if (p.frozen) frozen += p.n;
      else trainable += p.n;
    }
    return {
      trainableParams: trainable,
      frozenParams: frozen,
      totalParams: trainable + frozen,
      trainableFraction: (trainable + frozen) > 0 ? trainable / (trainable + frozen) : 0,
      embFrozen: !!this.trainer.emb.frozen,
      ffnFrozen: this.trainer.layers.every(function (ly) { return ly.f1.frozen && ly.f2.frozen && ly.wq.frozen && ly.wk.frozen && ly.wv.frozen; })
    };
  };

  RsiLooperEngine.prototype.evaluateTasks = function (tasks, passes, maxTokens) {
    var list = tasks || [], i, hits = 0, repeats = 0, brandLeaks = 0, details = [];
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      var r = generateRollout(this.evalModel, t.prompt, {
        passes: passes || this.evalLoops,
        temperature: 0.0,
        maxTokens: t.maxTokens || maxTokens || 64
      });
      var rep = hasDegenerateRepeat(r.text);
      var leak = BANNED_BRAND_RE.test(r.text);
      if (rep) repeats++;
      if (leak) brandLeaks++;
      var v = verifyDomainOutput(r.text, t);
      var ok = !!(v && v.ok && !rep && !leak);
      if (ok) hits++;
      details.push({ prompt: t.prompt, text: r.text, ok: ok, repeat: rep, brandLeak: leak, reason: v && v.reason });
    }
    var n = Math.max(1, list.length);
    return {
      total: list.length,
      passed: hits,
      passRate: list.length ? hits / n : 0,
      repeats: repeats,
      repeatRate: list.length ? repeats / n : 0,
      brandLeaks: brandLeaks,
      details: details
    };
  };

  /* Run G autonomous self-improving generations (default 4, matching Recursive-Self-Improving-Loopers). */
  RsiLooperEngine.prototype.runGenerations = function (unlabeledTasks, valTasks, opts) {
    opts = opts || {};
    var generations = opts.generations !== undefined ? (opts.generations | 0) : 4;
    var groupSize = opts.groupSize || 4;
    var epochsPerGen = opts.epochsPerGen || 3;
    var lr = opts.lr !== undefined ? Number(opts.lr) : 0.008;
    var maxTokens = opts.maxTokens || 64;
    var rehearsalRatio = opts.rehearsalRatio !== undefined ? Number(opts.rehearsalRatio) : 5.0;

    this.evalModel.detachLora();
    this.evalModel.setInferenceLoops(this.baseLoops);
    var gen0Base = this.evaluateTasks(valTasks, this.baseLoops, maxTokens);
    var banach0 = measureBanachContraction(this.evalModel, (valTasks && valTasks[0] && valTasks[0].prompt) || "probe", this.evalLoops);

    var bestScore = gen0Base.passRate;
    var bestLoss = valTasks && valTasks.length && valTasks[0].target !== undefined
      ? this.trainer.measureHoldOutLmLoss(valTasks)
      : 1e9;
    var bestTlora = null;
    var bestGen = 0;
    var genLog = [];

    for (var g = 1; g <= generations; g++) {
      var snap = this.trainer.snapshotWeights();
      var harvested = [], u, k;

      /* 1. Multi-pass rollout sampling + teacher-free self-verification */
      for (u = 0; u < (unlabeledTasks || []).length; u++) {
        var task = unlabeledTasks[u];
        var rollouts = [];
        for (k = 0; k < groupSize; k++) {
          var pDepth = (k % 2 === 0) ? this.baseLoops : this.evalLoops;
          var temp = (k === 0) ? 0.0 : (0.35 + 0.15 * k);
          var ro = generateRollout(this.evalModel, task.prompt, {
            passes: pDepth,
            temperature: temp,
            maxTokens: task.maxTokens || maxTokens,
            rng: this.rng
          });
          rollouts.push(ro);
        }

        if (task.kind === "math" || String(task.prompt || "").indexOf("[MATH]") === 0) {
          selfVerifyMathRollouts(rollouts, task);
        } else {
          for (k = 0; k < rollouts.length; k++) {
            var vd = verifyDomainOutput(rollouts[k].text, task);
            rollouts[k].reward = vd.ok ? 1.0 : 0.0;
            rollouts[k].reason = vd.reason;
          }
        }

        /* Harvest verified winning completions (Goldilocks or verified non-repeating winners). */
        var winner = null;
        for (k = 0; k < rollouts.length; k++) {
          if (rollouts[k].reward >= 1.0) {
            if (!winner || rollouts[k].reward > winner.reward || (rollouts[k].passes > winner.passes)) {
              winner = rollouts[k];
            }
          }
        }
        if (winner && winner.text) {
          harvested.push({ prompt: task.prompt, target: winner.text, hard: goldilocksGroup(rollouts) });
        }
      }

      /* Mix harvested self-verified pairs with 5:1 rehearsal pairs (e.g. CCORE Three.js + domain anchors). */
      var trainBatch = this.replay.sampleBalanced("_rsi_gen_" + g, harvested, this.rng, { rehearsalRatio: rehearsalRatio });
      if (!trainBatch.length && opts.fallbackAnchorPairs && opts.fallbackAnchorPairs.length) {
        trainBatch = opts.fallbackAnchorPairs.slice(0);
      }

      var kept = false, candEval = gen0Base, candLoss = bestLoss, candBanach = banach0, candTlora = null;
      if (trainBatch.length) {
        this.trainer.train(trainBatch, {
          epochs: epochsPerGen,
          batchSize: opts.batchSize || Math.min(8, Math.max(1, trainBatch.length)),
          lr: lr,
          trackPrequential: false
        });

        candTlora = this.trainer.exportTlora({
          baseCrc: this.baseCrc,
          id: "rsi_looper_gen" + g,
          inferenceLoops: this.evalLoops,
          banachGamma: this.banachGamma,
          scaleMode: 2
        });

        /* Attach candidate .tlora to the UNTOUCHED base Roy3Model and verify CRC + monotonic gate. */
        this.evalModel.attachLora(candTlora);
        if ((this.evalModel._baseCrc >>> 0) !== (this.baseCrc >>> 0)) {
          throw new Error("Base ROY3 CRC mutated during RSI attachment!");
        }
        candEval = this.evaluateTasks(valTasks, this.evalLoops, maxTokens);
        candBanach = measureBanachContraction(this.evalModel, (valTasks && valTasks[0] && valTasks[0].prompt) || "probe", this.evalLoops);
        if (valTasks && valTasks.length && valTasks[0].target !== undefined) {
          candLoss = this.trainer.measureHoldOutLmLoss(valTasks);
        }

        var zeroRepeats = candEval.repeats === 0 && candEval.brandLeaks === 0;
        var betterPass = candEval.passRate > bestScore;
        var equalPassBetterLoss = (candEval.passRate >= bestScore) && (candLoss < bestLoss - 1e-5 || candBanach.maxRatio < banach0.maxRatio);
        if (zeroRepeats && (betterPass || equalPassBetterLoss)) {
          kept = true;
          bestScore = candEval.passRate;
          bestLoss = candLoss;
          bestTlora = candTlora;
          bestGen = g;
          if (harvested.length) this.replay.addPairs("_rsi_verified", harvested);
        } else {
          /* Rollback weights and re-attach previous best cartridge so RSI never regresses. */
          this.trainer.restoreWeights(snap);
          this.evalModel.detachLora();
          if (bestTlora) this.evalModel.attachLora(bestTlora);
        }
      }

      genLog.push({
        generation: g,
        harvestedCount: harvested.length,
        trainBatchCount: trainBatch.length,
        kept: kept,
        passRate: candEval.passRate,
        passed: candEval.passed,
        total: candEval.total,
        repeatRate: candEval.repeatRate,
        brandLeaks: candEval.brandLeaks,
        holdLoss: candLoss < 1e8 ? Number(candLoss.toFixed(5)) : null,
        banachMaxRatio: Number(candBanach.maxRatio.toFixed(5)),
        tloraBytes: candTlora ? candTlora.byteLength : 0
      });
    }

    var contractCheck = this.contract ? this.contract.check({
      name: "roy3:rse_looper_base",
      baseCrc: T3.crc32Bytes(this.baseBytes),
      byteLength: this.baseBytes.length
    }) : { ok: T3.crc32Bytes(this.baseBytes) === this.baseCrc };

    return {
      baseCrc: this.baseCrc,
      baseIntact: !!contractCheck.ok,
      parameterAudit: this.parameterAudit(),
      baseLoops: this.baseLoops,
      evalLoops: this.evalLoops,
      baseline: gen0Base,
      banachBefore: banach0,
      banachAfter: measureBanachContraction(this.evalModel, (valTasks && valTasks[0] && valTasks[0].prompt) || "probe", this.evalLoops),
      bestGeneration: bestGen,
      bestPassRate: bestScore,
      bestTlora: bestTlora,
      generations: genLog
    };
  };

  var API = {
    BANNED_BRAND_RE: BANNED_BRAND_RE,
    hasDegenerateRepeat: hasDegenerateRepeat,
    measureBanachContraction: measureBanachContraction,
    auditVerifier: auditVerifier,
    goldilocksGroup: goldilocksGroup,
    extractMathAnswer: extractMathAnswer,
    checkInternalEquations: checkInternalEquations,
    selfVerifyMathRollouts: selfVerifyMathRollouts,
    verifyDomainOutput: verifyDomainOutput,
    generateRollout: generateRollout,
    RsiLooperEngine: RsiLooperEngine
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynRsiLooper = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
