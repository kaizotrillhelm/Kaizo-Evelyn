/* evelyn_invention_loop.js - Upgraded Dual-Phase Stacked-Cache Evolutionary Algorithm Inventor.
   Plain ES5, zero dependencies, file:// and Node.
   Fuses:
     - SmoothScoreShaper partial-rung climbing (evolves highest-scoring partial solutions instead of discarding them)
     - ConceptCrossPollinator (alternating relevant + oblique cross-domain cards + DreamCoder lifting)
     - SelfTasteEngine (Taste Anchors + Bradley-Terry pairwise critic + RLVR trace recording)
     - EvelynNeuralMMU.optimizeWithEGraph (zero-token Phase-B algebraic & CPU speed rewrites)
     - Optional Tier-1 zero-LLM EvelynSynthCoder fast-path for I/O-specified coding tasks */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var CL = isNode ? require("./evelyn_inkling_codeloop.js") : root.EvelynCodeLoop;
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var SR = isNode ? require("./evelyn_syntax_reasoner.js") : root.EvelynSyntaxReasoner;
  var MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl;
  var MMU = null;
  try { MMU = isNode ? require("./evelyn_neural_mmu.js") : root.EvelynNeuralMMU; } catch (e0) { MMU = null; }
  var Boost = null;
  try { Boost = isNode ? require("./evelyn_invention_boosters.js") : root.EvelynInventionBoosters; } catch (e1) { Boost = null; }
  var Infra = null;
  try { Infra = isNode ? require("./evelyn_infra_rsi.js") : root.EvelynInfraRSI; } catch (e2) { Infra = null; }
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }
  var Shield = null;
  try { Shield = isNode ? require("./evelyn_sandbox_shield.js") : root.EvelynSandboxShield; } catch (eSh) { Shield = null; }
  var FENCE = String.fromCharCode(96, 96, 96);

  function codeSignature(code) {
    var out = new Uint32Array(4);
    var toks = S && S.tokenizeForShelf ? S.tokenizeForShelf(code) : (String(code || "").toLowerCase().match(/[a-z0-9_]+/g) || []);
    if (LR && LR.simhash128) LR.simhash128(toks, out, 0);
    return out;
  }

  function hamming(a, b) {
    if (!LR || !LR.popcnt32) return 64;
    return LR.popcnt32(a[0] ^ b[0]) + LR.popcnt32(a[1] ^ b[1]) +
           LR.popcnt32(a[2] ^ b[2]) + LR.popcnt32(a[3] ^ b[3]);
  }

  function DiscoveryArchive(opts) {
    opts = opts || {};
    this.maxTombstones = opts.maxTombstones || 12;
    this.niches = Object.create(null);
    this.partialNiches = Object.create(null);
    this.allSigs = [];
    this.tombstones = [];
    this.bestEver = null;
    this.bestPartial = null;
  }

  DiscoveryArchive.prototype.noveltyOf = function (sig) {
    if (!this.allSigs.length) return 128;
    var minD = 128, i, d;
    for (i = 0; i < this.allSigs.length; i++) {
      d = hamming(sig, this.allSigs[i]);
      if (d < minD) minD = d;
    }
    return minD;
  };

  DiscoveryArchive.prototype.nicheKey = function (code, sig) {
    var len = String(code || "").length;
    var sizeBin = len < 350 ? "tiny" : (len < 900 ? "compact" : "rich");
    return sizeBin + "_c" + (sig[0] & 3);
  };

  DiscoveryArchive.prototype.recordTombstone = function (reason, codeSnippet) {
    var clean = String(reason || "failed").replace(/\s+/g, " ").slice(0, 110);
    var hint = String(codeSnippet || "").replace(/\s+/g, " ").slice(0, 48);
    var line = "DEAD END (" + clean + ") near `" + hint + "`";
    if (this.tombstones.indexOf(line) < 0) {
      this.tombstones.push(line);
      if (this.tombstones.length > this.maxTombstones) this.tombstones.shift();
    }
  };

  DiscoveryArchive.prototype.offer = function (entry) {
    if (entry.bytes === undefined && entry.code !== undefined && MDL) {
      entry.bytes = MDL.descriptionCost(entry.code);
    }
    this.allSigs.push(entry.sig);
    var key = this.nicheKey(entry.code, entry.sig);
    var targetMap = entry.ok !== false ? this.niches : this.partialNiches;
    var cur = targetMap[key], improvedNiche = false, improvedBest = false;

    if (!cur || (MDL ? MDL.nicheShouldReplace(cur, entry) : entry.score > cur.score)) {
      targetMap[key] = entry;
      improvedNiche = true;
    }
    if (entry.ok !== false) {
      if (!this.bestEver || entry.score > this.bestEver.score ||
          (entry.score === this.bestEver.score && entry.bytes < this.bestEver.bytes)) {
        this.bestEver = entry;
        improvedBest = true;
      }
    } else if (entry.score > 10) {
      if (!this.bestPartial || entry.score > this.bestPartial.score) {
        this.bestPartial = entry;
      }
    }
    return { niche: key, improvedNiche: improvedNiche, improvedBest: improvedBest };
  };

  DiscoveryArchive.prototype.pickContrastingParents = function () {
    var list = [], k;
    for (k in this.niches) list.push(this.niches[k]);
    if (!list.length) {
      for (k in this.partialNiches) list.push(this.partialNiches[k]);
    }
    if (!list.length) return [];
    list.sort(function (a, b) { return b.score - a.score; });
    if (list.length === 1) return [list[0]];
    var p1 = list[0], p2 = list[1], bestCombo = -1, i;
    for (i = 1; i < list.length; i++) {
      var dist = hamming(p1.sig, list[i].sig);
      var combo = list[i].score + dist * 0.5;
      if (combo > bestCombo) { bestCombo = combo; p2 = list[i]; }
    }
    return [p1, p2];
  };

  function DualPhaseInventor(opts) {
    this.client = opts.client;
    this.evaluate = opts.evaluate || (opts.shaper ? opts.shaper.evaluate.bind(opts.shaper) : null);
    this.marker = opts.marker || (opts.shaper ? opts.shaper.fnName : null);
    this.forge = opts.forge || null;
    this.continual = opts.continual || null;
    this.pollinator = opts.pollinator || (Boost ? new Boost.ConceptCrossPollinator() : null);
    this.taste = opts.taste || (Boost ? new Boost.SelfTasteEngine() : null);
    this.synth = opts.synth || null;
    this.useEGraph = opts.useEGraph !== false && !!(MMU && MMU.optimizeWithEGraph);
    this.generations = opts.generations || 4;
    this.refineSteps = opts.refineSteps === undefined ? 2 : opts.refineSteps;
    this.exploreTemp = opts.exploreTemp !== undefined ? opts.exploreTemp : 0.75;
    this.refineTemp = opts.refineTemp !== undefined ? opts.refineTemp : 0.20;
    this.exploreEffort = opts.exploreEffort !== undefined ? opts.exploreEffort : 0.35;
    this.refineEffort = opts.refineEffort !== undefined ? opts.refineEffort : 0.20;
    this.noveltyMinBits = opts.noveltyMinBits !== undefined ? opts.noveltyMinBits : 14;
    this.onProgress = opts.onProgress || null;
    /* InfraRSI: timeThunk(code) -> a no-argument function that runs the candidate on a fixed workload
       (or null). When given, a mutation that is not better on the evaluator's score must also be faster
       by >= 2.5 sigma in an interleaved A/B/A/B run (parity on the thunks' return values). The bank
       remembers verdicts per hardware and skips a rewrite already rejected twice on this machine. */
    this.timeThunk = typeof opts.timeThunk === "function" ? opts.timeThunk : null;
    this.verifyOpts = opts.verifyOpts || {};
    this.bank = opts.bank || (Infra ? new Infra.ExperienceBank() : null);
    this.verifyStats = { runs: 0, accepted: 0, rejected: 0, skippedByBank: 0 };
    this.archive = new DiscoveryArchive();
    /* Huxley-Gödel clade-metaproductivity archive (Thompson sampling) + optional SandboxShield. */
    this.huxley = opts.huxley || (opts.omega !== false && Omega && Omega.HuxleyGodelArchive
      ? new Omega.HuxleyGodelArchive({ seed: opts.huxleySeed || 42, mdl: MDL }) : null);
    this.shield = opts.shield || (opts.shield !== false && Shield && Shield.SandboxShield
      ? new Shield.SandboxShield(opts.shieldOpts || {}) : null);
    this.syntaxProfile = (this.forge && SR) ? SR.induceSyntaxProfile(this.forge) : null;
  }

  DualPhaseInventor.prototype._verifyAndScore = function (code) {
    if (this.forge && this.syntaxProfile && SR) {
      var pre = SR.verifyInducedSyntax(code, this.syntaxProfile, this.forge);
      if (!pre.ok) return { ok: false, score: -100, summary: "pre-check failed", errors: pre.errors };
    }
    try {
      var r = this.evaluate(code);
      var out = {
        ok: !!r.ok,
        score: typeof r.score === "number" ? r.score : (r.ok ? 1 : 0),
        summary: r.summary || (r.ok ? ("score=" + r.score) : "failed"),
        errors: r.errors || [],
        counterexample: r.counterexample || null
      };
      /* SandboxShield: observe-then-enforce before any Huxley archive write. */
      if (this.shield && typeof this.shield.observe === "function") {
        this.shield.observe(code, out.ok ? [code] : [], out.ok ? [] : [code]);
        if (typeof this.shield.enforce === "function") this.shield.enforce();
        if (this.shield.activeFn && this.shield.activeFn() && !out.ok) {
          /* Enforced shield keeps failing candidates out of the archive. */
          return out;
        }
      }
      if (this.huxley && out.ok) {
        var niche = this.archive.nicheKey(code, codeSignature(code));
        this.huxley.record(niche, { code: code }, out.score, out.ok);
      }
      return out;
    } catch (e) {
      return { ok: false, score: -100, summary: "threw", errors: [String(e && e.message || e).slice(0, 160)] };
    }
  };

  DualPhaseInventor.prototype._tryEGraphUpgrade = function (code, ev) {
    if (!this.useEGraph || !ev.ok) return { code: code, ev: ev, upgraded: false };
    var eg = MMU.optimizeWithEGraph(code, 4);
    if (!eg.rewritesApplied.length || eg.code === code) return { code: code, ev: ev, upgraded: false };
    var ev2 = this._verifyAndScore(eg.code);
    if (ev2.ok && (ev2.score >= ev.score || eg.code.length < code.length)) {
      /* A strictly higher evaluator score is accepted as is; an equal-score or shorter-only rewrite
         must prove itself faster on this machine when a timing workload was supplied. */
      if (ev2.score <= ev.score && this.timeThunk && Infra) {
        var key = "egraph:" + eg.rewritesApplied.join("+"), tA = null, tB = null, v;
        try { tA = this.timeThunk(code); tB = this.timeThunk(eg.code); } catch (e0) { tA = null; tB = null; }
        if (typeof tA === "function" && typeof tB === "function") {
          if (this.bank && this.bank.knownBad(key, 2)) {
            this.verifyStats.skippedByBank++;
            return { code: code, ev: ev, upgraded: false };
          }
          v = Infra.verifyInterleaved(tA, tB, this.verifyOpts);
          this.verifyStats.runs++;
          if (this.bank) this.bank.record(key, { ok: v.ok, sigma: v.sigma, gain: v.gain });
          if (!v.ok) { this.verifyStats.rejected++; return { code: code, ev: ev, upgraded: false, verify: v }; }
          this.verifyStats.accepted++;
          return { code: eg.code, ev: ev2, upgraded: true, rewrites: eg.rewritesApplied, verify: v };
        }
      }
      return { code: eg.code, ev: ev2, upgraded: true, rewrites: eg.rewritesApplied };
    }
    return { code: code, ev: ev, upgraded: false };
  };

  DualPhaseInventor.prototype._callModel = function (messages, effort, temp, cb) {
    var prevT = this.client.temperature;
    if (typeof prevT === "number") this.client.temperature = temp;
    var self = this;
    this.client.chat(messages, effort, function (err, text) {
      if (typeof prevT === "number") self.client.temperature = prevT;
      cb(err, text);
    });
  };

  DualPhaseInventor.prototype._recordTaste = function (spec, candCode, candScore, candNov, baseline) {
    if (!this.taste || !baseline) return;
    if (candScore > baseline.score) {
      this.taste.recordPair(spec, candCode, candScore, baseline.code, baseline.score, candNov, 64);
    } else if (baseline.score > candScore) {
      this.taste.recordPair(spec, baseline.code, baseline.score, candCode, candScore, 64, candNov);
    }
    if (this.taste.pairs.length >= 4) this.taste.fit(200);
  };

  DualPhaseInventor.prototype.invent = function (problemSpec, optsOrCb, maybeCb) {
    var opts = typeof optsOrCb === "function" ? {} : (optsOrCb || {});
    var cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
    var self = this, gen = 0, history = [], distilledCount = 0, egraphWins = 0;

    if (this.synth && opts.examples && opts.examples.length) {
      var syn = this.synth.synthesizeProgram(opts.examples, { useNeural: true });
      if (syn.found) {
        var synCode = this.marker ? syn.code.replace(/\bfunction\s+synthesizedProgram\b/, "function " + this.marker) : syn.code;
        var synEv = this._verifyAndScore(synCode);
        if (synEv.ok) {
          var egSyn = this._tryEGraphUpgrade(synCode, synEv);
          synCode = egSyn.code; synEv = egSyn.ev;
          var synSig = codeSignature(synCode);
          this.archive.offer({ ok: true, code: synCode, score: synEv.score, bytes: synCode.length, sig: synSig, summary: "Tier-1 NeuroSymbolic (" + synEv.summary + ")", gen: 0 });
          history.push({ gen: 0, phase: "neuro_symbolic", ok: true, score: synEv.score, explored: syn.explored });
          if (opts.stopOnSynth) {
            cb(null, { best: this.archive.bestEver, archive: this.archive, generationsRun: 0, distilledCount: 0, egraphWins: egSyn.upgraded ? 1 : 0, history: history });
            return;
          }
        }
      }
    }

    var systemMsg = {
      role: "system",
      content:
        "You are an algorithmic inventor inside Evelyn. Discover novel, faster, or cleaner algorithms " +
        "that beat the automated evaluator—do NOT repeat failed dead ends.\n" +
        (this.forge ? (this.forge.systemRules(6) + "\n") : "") +
        "Reply with ONE concise 1-line idea summary followed by the complete runnable code in ONE fenced block."
    };
    var baseSpecMsg = { role: "user", content: "PROBLEM SPECIFICATION & EVALUATOR RULES:\n" + problemSpec };

    function distillBreakthrough(spec, code, score, summary, cardUsed) {
      distilledCount++;
      if (self.bank) self.bank.record("breakthrough", { ok: true, sigma: 0, gain: 0, payload: { gen: gen, score: score, bytes: code.length } });
      if (self.pollinator) {
        self.pollinator.liftDiscovery("Breakthrough_Gen" + gen, "discovered", summary, code);
      }
      if (self.taste) {
        self.taste.recordBreakthrough(spec, summary, code, score);
      }
      if (self.forge) {
        self.forge.ingestBook(
          "# Discovered Algorithm (score=" + score + ")\n" + summary + "\n" + FENCE + "js\n" + code + "\n" + FENCE,
          { title: "Evelyn_Discovery_Gen" + gen, version: 10 + gen, priority: 3 }
        );
        if (SR) self.syntaxProfile = SR.induceSyntaxProfile(self.forge);
      }
      if (self.continual && self.continual.replay) {
        self.continual.replay.addPairs("_breakthroughs", [{
          prompt: "INVENT:" + String(spec).slice(0, 64),
          target: (cardUsed ? (cardUsed.id + ":") : "") + String(summary).slice(0, 30),
          heads: [0.35, 1, 1, 1, 1],
          hard: true
        }]);
      }
    }

    function nextGeneration() {
      if (gen >= self.generations) {
        cb(null, {
          best: self.archive.bestEver || self.archive.bestPartial,
          bestPassing: self.archive.bestEver,
          bestPartial: self.archive.bestPartial,
          archive: self.archive,
          generationsRun: gen,
          distilledCount: distilledCount,
          egraphWins: egraphWins,
          verifyStats: self.verifyStats,
          bankSize: self.bank ? self.bank.size() : 0,
          tastePairs: self.taste ? self.taste.pairs.length : 0,
          liftedConcepts: self.pollinator ? self.pollinator.lifted.length : 0,
          history: history
        });
        return;
      }
      gen++;

      var parents = self.archive.pickContrastingParents();
      var oblique = (gen % 2 === 0);
      var card = self.pollinator ? self.pollinator.pickConceptCard(problemSpec, gen, oblique) : null;
      var anchors = self.taste ? self.taste.retrieveTasteAnchors(problemSpec, 2) : [];
      var brief = [];

      if (parents.length === 0) {
        brief.push("Generation " + gen + " (PHASE A - EXPLORE): Propose a clean, strong baseline algorithm.");
      } else if (parents.length === 1) {
        var tag = parents[0].ok !== false ? "PASSING" : "PARTIAL STEPPING-STONE";
        brief.push("Generation " + gen + " (PHASE A - EVOLVE " + tag + "): Beat Parent A (score=" + parents[0].score + ", " + parents[0].summary + ") with a structurally stronger algorithm.");
        brief.push("Parent A:\n" + FENCE + "\n" + parents[0].code + "\n" + FENCE);
      } else {
        brief.push("Generation " + gen + " (PHASE A - CROSS-BREED): Combine the best mechanism of Parent A (score=" + parents[0].score + ") with Parent B (score=" + parents[1].score + ").");
        brief.push("Parent A (" + parents[0].summary + "):\n" + FENCE + "\n" + parents[0].code + "\n" + FENCE);
        brief.push("Parent B (" + parents[1].summary + "):\n" + FENCE + "\n" + parents[1].code + "\n" + FENCE);
      }
      if (card) {
        brief.push("CROSS-DOMAIN CONCEPT CARD (" + (oblique ? "OBLIQUE LEAP" : "TARGETED") + " — " + card.name + "):\n" + card.idea);
      }
      if (anchors.length) {
        brief.push("PAST BREAKTHROUGH TASTE ANCHOR:\n- " + anchors.map(function (a) { return a.summary + " (score=" + a.score + ")"; }).join("\n- "));
      }
      if (self.archive.tombstones.length) {
        brief.push("COMPRESSED DEAD-ENDS TO AVOID:\n- " + self.archive.tombstones.slice(-6).join("\n- "));
      }
      brief.push("Return complete code in one fenced block.");

      var exploreMsgs = [systemMsg, baseSpecMsg, { role: "user", content: brief.join("\n\n") }];

      self._callModel(exploreMsgs, self.exploreEffort, self.exploreTemp, function (err, reply) {
        if (err) {
          self.archive.recordTombstone("explore error: " + String(err.message || err), "");
          history.push({ gen: gen, phase: "explore", ok: false, error: String(err.message || err) });
          return nextGeneration();
        }
        var code = CL.extractCode(reply, self.marker, true);
        if (!code) {
          self.archive.recordTombstone("no closed code block", reply);
          history.push({ gen: gen, phase: "explore", ok: false, error: "no code block" });
          return nextGeneration();
        }
        var sig = codeSignature(code);
        var novelty = self.archive.noveltyOf(sig);
        var ev = self._verifyAndScore(code);

        var egRes = self._tryEGraphUpgrade(code, ev);
        if (egRes.upgraded) { code = egRes.code; ev = egRes.ev; sig = codeSignature(code); egraphWins++; }

        history.push({ gen: gen, phase: "explore", ok: ev.ok, score: ev.score, novelty: novelty, card: card ? card.id : null, summary: ev.summary });
        if (self.onProgress) self.onProgress({ gen: gen, phase: "explore", ok: ev.ok, score: ev.score, novelty: novelty, card: card ? card.name : null });

        self._recordTaste(problemSpec, code, ev.score, novelty, parents[0] || self.archive.bestEver || self.archive.bestPartial);

        if (novelty < self.noveltyMinBits && !ev.ok) {
          self.archive.recordTombstone("duplicate idea (novelty=" + novelty + " bits)", code);
        }
        if (ev.ok || ev.score > 10) {
          var resA = self.archive.offer({ ok: ev.ok, code: code, score: ev.score, bytes: code.length, sig: sig, summary: ev.summary, gen: gen });
          if (ev.ok && resA.improvedBest) distillBreakthrough(problemSpec, code, ev.score, ev.summary, card);
        }
        if (!ev.ok) self.archive.recordTombstone(ev.errors[0] || ev.summary, code);

        runRefine(code, ev, 0, card);
      });
    }

    function runRefine(curCode, curEv, step, card) {
      if (step >= self.refineSteps) return nextGeneration();
      var cegHint = curEv.counterexample
        ? ("\nMINIMAL COUNTEREXAMPLE (" + curEv.counterexample.rung + "): input=" + JSON.stringify(curEv.counterexample.input).slice(0, 120) + " -> " + curEv.counterexample.error)
        : "";
      var refinePrompt = curEv.ok
        ? ("PHASE B (OPTIMIZE, step " + (step + 1) + "): Your algorithm PASSED with score=" + curEv.score + " (" + curEv.summary + "). " +
           "Eliminate allocations, simplify loops, or use TypedArrays/bitwise ops to push the score higher without breaking correctness. Return complete code in one fenced block.")
        : ("PHASE B (REPAIR, step " + (step + 1) + "): Your idea scored " + curEv.score + " (" + curEv.summary + ") and failed:\n- " + curEv.errors.slice(0, 6).join("\n- ") +
           cegHint + "\nFix ONLY those errors while keeping your novel mechanism intact. Return complete code in one fenced block.");

      var refineMsgs = [
        systemMsg,
        baseSpecMsg,
        { role: "assistant", content: FENCE + "\n" + curCode + "\n" + FENCE },
        { role: "user", content: refinePrompt }
      ];

      self._callModel(refineMsgs, self.refineEffort, self.refineTemp, function (err, reply) {
        if (err) return nextGeneration();
        var nextCode = CL.extractCode(reply, self.marker, true);
        if (!nextCode) return nextGeneration();
        var nextSig = codeSignature(nextCode);
        var nextNov = self.archive.noveltyOf(nextSig);
        var nextEv = self._verifyAndScore(nextCode);

        var egRes = self._tryEGraphUpgrade(nextCode, nextEv);
        if (egRes.upgraded) { nextCode = egRes.code; nextEv = egRes.ev; nextSig = codeSignature(nextCode); egraphWins++; }

        history.push({ gen: gen, phase: "refine_" + (step + 1), ok: nextEv.ok, score: nextEv.score, summary: nextEv.summary });
        if (self.onProgress) self.onProgress({ gen: gen, phase: "refine_" + (step + 1), ok: nextEv.ok, score: nextEv.score });

        self._recordTaste(problemSpec, nextCode, nextEv.score, nextNov, { code: curCode, score: curEv.score });

        if (nextEv.ok || nextEv.score > curEv.score) {
          var resB = self.archive.offer({ ok: nextEv.ok, code: nextCode, score: nextEv.score, bytes: nextCode.length, sig: nextSig, summary: nextEv.summary, gen: gen });
          if (nextEv.ok && resB.improvedBest) distillBreakthrough(problemSpec, nextCode, nextEv.score, nextEv.summary, card);
          runRefine(nextCode, nextEv, step + 1, card);
        } else {
          self.archive.recordTombstone(nextEv.errors[0] || nextEv.summary, nextCode);
          runRefine(curCode, curEv, step + 1, card);
        }
      });
    }

    nextGeneration();
  };

  var API = {
    codeSignature: codeSignature,
    DiscoveryArchive: DiscoveryArchive,
    DualPhaseInventor: DualPhaseInventor
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynInvention = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
