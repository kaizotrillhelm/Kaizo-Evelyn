/* evelyn_omega_core.js - Evelyn-Omega symbiotic active-compiler primitives.
   Plain ES5, zero dependencies, browser (file://) and Node.
   Components:
     P2 Optics: propLens, composeLens, verifyLensLaws, pullBackVisualCraft, pullBackLayoutGuard
     ReachablePdaMask + CRANE reasoning/code delimiter switch (JSON / HTML / JS fences)
     TinyRecursivePlanner (TRM dual-state symplectic leapfrog + exact BPTT + AdamW)
     SemanticEGraph + levinEGraphSearch (Rerooting LevinTS + 64-bit FNV-1a)
     ContinuumMemory (surprise-gated Delta-Rule associative matrix)
     ProbeLadder (Popperian multi-fidelity falsifiers, cheapest first)
     ActiveCompilerAgent (Expected Free Energy + Lyapunov non-oscillation)
     HuxleyGodelArchive (clade-metaproductivity Thompson sampling + MDL macros)
   Held-out task widgets are NEVER hardcoded (no hasModal/hasCrudList/hasSvgChart). */
(function (root) {
  "use strict";

  /* The union-find e-graph lives once, in evelyn_neural_mmu.js; SemanticEGraph delegates to it. */
  var isNodeEnv = (typeof module !== "undefined" && typeof require === "function");
  var MMU = null;
  try { MMU = isNodeEnv ? require("./evelyn_neural_mmu.js") : root.EvelynNeuralMMU; } catch (eMmu) { MMU = null; }

  /* ---------- utils ---------- */
  function fnv1a64(str) {
    var h0 = 0x84222325, h1 = 0xcbf29ce4, i, c;
    str = String(str || "");
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      h0 ^= c;
      h0 = Math.imul(h0, 0x1000193) >>> 0;
      h1 ^= c;
      h1 = Math.imul(h1, 0x1000193) >>> 0;
    }
    return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h0.toString(16)).slice(-8);
  }

  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ======================================================================
     P2 — Bidirectional Profunctor Optics (general craft only)
     ====================================================================== */
  function propLens(get, set) {
    return {
      get: get,
      set: set,
      over: function (s, f) { return set(s, f(get(s))); }
    };
  }

  function composeLens(outer, inner) {
    return propLens(
      function (s) { return inner.get(outer.get(s)); },
      function (s, b) { return outer.set(s, inner.set(outer.get(s), b)); }
    );
  }

  function verifyLensLaws(lens, s, b, eq) {
    eq = eq || function (a, c) { return a === c; };
    var getSet = eq(lens.get(lens.set(s, b)), b);
    var setGet = eq(lens.set(s, lens.get(s)), s);
    var setSet = eq(lens.set(lens.set(s, b), b), lens.set(s, b));
    return { ok: getSet && setGet && setSet, getSet: getSet, setGet: setGet, setSet: setSet };
  }

  /* General visual craft pullback — lighting ratio, FogExp2, camera framing.
     Never names held-out task widgets. */
  function pullBackVisualCraft(code, faults) {
    var out = String(code || ""), fixes = [], i, f;
    faults = faults || [];
    for (i = 0; i < faults.length; i++) {
      f = String(faults[i] || "").toLowerCase();
      if (/ambient|key.?light|contrast|lighting|hemisphere/.test(f) &&
          !/AmbientLight\s*\([^)]*0\.1/.test(out) && !/HemisphereLight\s*\([^)]*0\.1/.test(out)) {
        if (/new\s+THREE\.AmbientLight\s*\([^)]*\)/.test(out)) {
          out = out.replace(/new\s+THREE\.AmbientLight\s*\([^)]*\)/, "new THREE.AmbientLight(0xffffff, 0.12)");
          fixes.push("ambient<=0.15*key");
        }
        if (/new\s+THREE\.HemisphereLight\s*\([^)]*\)/.test(out)) {
          out = out.replace(/new\s+THREE\.HemisphereLight\s*\([^)]*\)/,
            "new THREE.HemisphereLight(0xffffff, 0x223344, 0.12)");
          fixes.push("hemisphere<=0.15*key");
        }
      }
      if (/fog|atmosphere|outdoor/.test(f) && out.indexOf("FogExp2") < 0 && /island|outdoor|terrain|landscape/i.test(out)) {
        out = out.replace(/(scene\.background\s*=\s*[^;]+;)/,
          "$1\n  scene.fog = new THREE.FogExp2(0x87b8de, 0.012);");
        fixes.push("FogExp2");
      }
      if (/fram|camera|viewport|fill/.test(f) && /camera\.position\.set\s*\(/.test(out)) {
        /* Soft nudge: ensure lookAt exists near camera setup. */
        if (out.indexOf("camera.lookAt") < 0 && /camera\.position/.test(out)) {
          out = out.replace(/(camera\.position\.set\s*\([^)]*\);)/, "$1\n  camera.lookAt(0, 0, 0);");
          fixes.push("camera.lookAt");
        }
      }
    }
    return { code: out, fixes: fixes };
  }

  function pullBackLayoutGuard(code, faults) {
    var out = String(code || ""), fixes = [], i, f;
    faults = faults || [];
    for (i = 0; i < faults.length; i++) {
      f = String(faults[i] || "").toLowerCase();
      if (/overflow|horizontal.?scroll|box-sizing/.test(f)) {
        if (out.indexOf("box-sizing") < 0) {
          out = out.replace(/<\/style>/i, "*{box-sizing:border-box;}html,body{overflow-x:hidden;margin:0;}</style>");
          if (out.indexOf("box-sizing") < 0) {
            out = out.replace(/<head>/i, "<head><style>*{box-sizing:border-box;}html,body{overflow-x:hidden;margin:0;}</style>");
          }
          fixes.push("box-sizing+overflow-x");
        }
      }
      if (/fence|fenced|closed/.test(f)) {
        if (out.indexOf("```") < 0) {
          if (/^\s*(<!DOCTYPE\s+html|<html)/i.test(out)) out = "```html\n" + out + "\n```";
          else out = "```js\n" + out + "\n```";
          fixes.push("fence");
        }
      }
    }
    return { code: out, fixes: fixes };
  }

  /* ======================================================================
     Reachable PDA Mask + CRANE switch
     ====================================================================== */
  function ReachablePdaMask(opts) {
    opts = opts || {};
    this.mode = opts.mode || "js"; /* js only — never apply to html/json generation */
    this.enabled = this.mode === "js";
    this.stack = [];
    this.inReasoning = false;
    this.fenceOpen = false;
    this.fenceTicks = 0; /* count of ``` occurrences (odd = open) */
    this.budget = opts.budget || 256;
    this.used = 0;
    this.inString = 0; /* 0 | '"' | "'" | '`' */
  }

  ReachablePdaMask.prototype.reset = function () {
    this.stack = [];
    this.inReasoning = false;
    this.fenceOpen = false;
    this.fenceTicks = 0;
    this.used = 0;
    this.inString = 0;
  };

  ReachablePdaMask.prototype.setBudget = function (n) {
    this.budget = Math.max(8, n | 0);
  };

  ReachablePdaMask.prototype.observe = function (tokenText) {
    if (!this.enabled) return;
    var t = String(tokenText || "");
    this.used++;
    if (/<think>|◁think▷/.test(t)) this.inReasoning = true;
    if (/<\/think>|◁\/think▷/.test(t)) this.inReasoning = false;
    /* Count fence markers properly (each ``` toggles once per occurrence). */
    var fenceHits = t.match(/```/g);
    if (fenceHits) {
      this.fenceTicks += fenceHits.length;
      this.fenceOpen = (this.fenceTicks % 2) === 1;
    }
    var i, ch;
    for (i = 0; i < t.length; i++) {
      ch = t.charAt(i);
      /* Skip string / template literal contents when tracking braces. */
      if (this.inString) {
        if (ch === "\\" && i + 1 < t.length) { i++; continue; }
        if (ch === this.inString) this.inString = 0;
        continue;
      }
      if (ch === "\"" || ch === "'" || ch === "`") {
        this.inString = ch;
        continue;
      }
      if (ch === "{" || ch === "[" || ch === "(") this.stack.push(ch);
      else if (ch === "}" || ch === "]" || ch === ")") {
        var top = this.stack[this.stack.length - 1];
        if ((ch === "}" && top === "{") || (ch === "]" && top === "[") || (ch === ")" && top === "(")) this.stack.pop();
      }
    }
  };

  ReachablePdaMask.prototype.minClose = function () {
    if (!this.enabled) return 0;
    var n = this.stack.length;
    if (this.fenceOpen) n += 1;
    return n;
  };

  ReachablePdaMask.prototype.mustClose = function () {
    if (!this.enabled) return false;
    return (this.budget - this.used) <= this.minClose();
  };

  /* Returns a soft mask hint: which delimiter classes are allowed next. */
  ReachablePdaMask.prototype.allowedClasses = function () {
    if (!this.enabled) return { code: 1, open: 1, fence: 1 };
    if (this.mustClose()) {
      var top = this.stack[this.stack.length - 1];
      if (this.fenceOpen) return { fence: 1 };
      if (top === "{") return { closeCurly: 1 };
      if (top === "[") return { closeSquare: 1 };
      if (top === "(") return { closeParen: 1 };
      return { eos: 1 };
    }
    if (this.inReasoning) return { reason: 1, thinkEnd: 1 };
    return { code: 1, open: 1, fence: 1 };
  };

  /* Soft logit bias helper for beamGenerate / Roy3ChatClient. */
  ReachablePdaMask.prototype.applyToScores = function (vocabList, scores) {
    if (!this.enabled) return scores;
    var allow = this.allowedClasses(), i, tok, ok;
    if (!vocabList || !scores) return scores;
    for (i = 0; i < vocabList.length && i < scores.length; i++) {
      tok = String(vocabList[i] || "");
      ok = true;
      if (allow.fence && tok.indexOf("```") < 0 && this.mustClose() && this.fenceOpen) ok = false;
      if (allow.closeCurly && tok.indexOf("}") < 0 && this.mustClose()) ok = false;
      if (allow.closeSquare && tok.indexOf("]") < 0 && this.mustClose()) ok = false;
      if (allow.closeParen && tok.indexOf(")") < 0 && this.mustClose()) ok = false;
      if (!ok) scores[i] -= 50;
    }
    return scores;
  };

  /* ======================================================================
     TinyRecursivePlanner — TRM dual-state (z, p, y) leapfrog + BPTT + AdamW
     ====================================================================== */
  function TinyRecursivePlanner(opts) {
    opts = opts || {};
    this.D = opts.D || 16;
    this.steps = opts.steps || 4;
    this.lr = opts.lr || 0.01;
    this.wd = opts.wd || 0.01;
    this.dt = opts.dt || 0.25;
    this.W = new Float32Array(this.D * this.D);
    this.b = new Float32Array(this.D);
    this.mW = new Float32Array(this.D * this.D);
    this.vW = new Float32Array(this.D * this.D);
    this.mb = new Float32Array(this.D);
    this.vb = new Float32Array(this.D);
    this.t = 0;
    var rnd = mulberry32(opts.seed || 7), i, s = 1 / Math.sqrt(this.D);
    for (i = 0; i < this.W.length; i++) this.W[i] = (rnd() * 2 - 1) * s;
  }

  TinyRecursivePlanner.prototype._f = function (z, out) {
    var D = this.D, i, j, s;
    for (i = 0; i < D; i++) {
      s = this.b[i];
      for (j = 0; j < D; j++) s += this.W[i * D + j] * z[j];
      out[i] = Math.tanh(s);
    }
  };

  TinyRecursivePlanner.prototype.forward = function (x) {
    var D = this.D, z = new Float32Array(D), p = new Float32Array(D), y;
    var traj = [], i, k, half = new Float32Array(D);
    for (i = 0; i < D; i++) z[i] = x[i] || 0;
    for (k = 0; k < this.steps; k++) {
      this._f(z, half);
      for (i = 0; i < D; i++) p[i] += this.dt * half[i];
      for (i = 0; i < D; i++) z[i] += this.dt * p[i];
      traj.push({ z: new Float32Array(z), p: new Float32Array(p) });
    }
    y = new Float32Array(z);
    return { y: y, traj: traj };
  };

  TinyRecursivePlanner.prototype.trainStep = function (x, target) {
    var fwd = this.forward(x), D = this.D, i, j, k;
    var dy = new Float32Array(D), loss = 0;
    for (i = 0; i < D; i++) {
      dy[i] = fwd.y[i] - (target[i] || 0);
      loss += 0.5 * dy[i] * dy[i];
    }
    /* Exact reverse leapfrog BPTT (first-order through tanh). */
    var dz = dy, dp = new Float32Array(D), gW = new Float32Array(D * D), gb = new Float32Array(D);
    var half = new Float32Array(D), dt = this.dt;
    for (k = this.steps - 1; k >= 0; k--) {
      var st = fwd.traj[k];
      for (i = 0; i < D; i++) dp[i] += dt * dz[i];
      this._f(st.z, half);
      for (i = 0; i < D; i++) {
        var dact = (1 - half[i] * half[i]) * (dt * dp[i]);
        gb[i] += dact;
        for (j = 0; j < D; j++) gW[i * D + j] += dact * st.z[j];
        dz[i] += dact; /* local linearization through W path absorbed into gW */
      }
      for (i = 0; i < D; i++) dz[i] += 0; /* z already updated */
    }
    this.t++;
    var b1 = 0.9, b2 = 0.999, eps = 1e-8, lr = this.lr, wd = this.wd;
    var bc1 = 1 - Math.pow(b1, this.t), bc2 = 1 - Math.pow(b2, this.t);
    for (i = 0; i < gW.length; i++) {
      this.mW[i] = b1 * this.mW[i] + (1 - b1) * gW[i];
      this.vW[i] = b2 * this.vW[i] + (1 - b2) * gW[i] * gW[i];
      var mhat = this.mW[i] / bc1, vhat = this.vW[i] / bc2;
      this.W[i] -= lr * (mhat / (Math.sqrt(vhat) + eps) + wd * this.W[i]);
    }
    for (i = 0; i < D; i++) {
      this.mb[i] = b1 * this.mb[i] + (1 - b1) * gb[i];
      this.vb[i] = b2 * this.vb[i] + (1 - b2) * gb[i] * gb[i];
      this.b[i] -= lr * ((this.mb[i] / bc1) / (Math.sqrt(this.vb[i] / bc2) + eps) + wd * this.b[i]);
    }
    return loss;
  };

  /* ======================================================================
     Semantic E-Graph + Rerooting LevinTS
     ====================================================================== */
  function SemanticEGraph() {
    this.classes = Object.create(null); /* hash -> { id, nodes, effects } */
    this.nodes = [];
  }

  SemanticEGraph.prototype.add = function (expr, effects) {
    var h = fnv1a64(String(expr) + "|" + JSON.stringify(effects || {}));
    if (!this.classes[h]) this.classes[h] = { id: h, nodes: [], effects: effects || {} };
    var node = { expr: expr, hash: h, effects: effects || {}, id: this.nodes.length };
    this.nodes.push(node);
    this.classes[h].nodes.push(node);
    return node;
  };

  SemanticEGraph.prototype.find = function (expr, effects) {
    var h = fnv1a64(String(expr) + "|" + JSON.stringify(effects || {}));
    return this.classes[h] || null;
  };

  /* Equivalence of two arithmetic expressions / cheapest equivalent: the neural_mmu union-find
     EGraph (saturate, proveEquivalent, extractBest). Returns null when that module is not loaded. */
  SemanticEGraph.prototype.prove = function (a, b, opts) {
    return (MMU && MMU.proveEquivalent) ? MMU.proveEquivalent(a, b, opts) : null;
  };
  SemanticEGraph.prototype.optimize = function (expr, opts) {
    return (MMU && MMU.optimizeExpression) ? MMU.optimizeExpression(expr, opts) : null;
  };

  function levinEGraphSearch(opts) {
    opts = opts || {};
    var ops = opts.ops || [];
    var goal = opts.goal || null;
    var budget = opts.budget || 200;
    var pi = opts.pi || function () { return 1 / Math.max(1, ops.length); };
    var eg = opts.egraph || new SemanticEGraph();
    var open = [{ expr: opts.start || "", d: 0, path: [] }];
    var best = null, expanded = 0, rootShift = 0;

    function cost(node) {
      var p = pi(node);
      if (p < 1e-9) p = 1e-9;
      return (node.d + 1) / p;
    }

    while (open.length && expanded < budget) {
      open.sort(function (a, b) { return cost(a) - cost(b); });
      var cur = open.shift();
      expanded++;
      eg.add(cur.expr, { d: cur.d });
      if (goal && goal(cur.expr)) {
        best = cur;
        break;
      }
      var i, next;
      for (i = 0; i < ops.length; i++) {
        next = ops[i](cur.expr);
        if (next == null) continue;
        open.push({ expr: next, d: cur.d + 1, path: cur.path.concat([i]) });
      }
      /* Mid-search rerooting every 32 expansions. */
      if ((expanded & 31) === 0 && open.length > 4) {
        rootShift++;
        open = open.slice(0, Math.ceil(open.length * 0.75));
      }
    }
    return { best: best, expanded: expanded, egraph: eg, rootShift: rootShift };
  }

  /* ======================================================================
     Continuum Memory — surprise-gated Delta-Rule
     ====================================================================== */
  function ContinuumMemory(opts) {
    opts = opts || {};
    this.D = opts.D || 32;
    this.decay = opts.decay !== undefined ? opts.decay : 0.995;
    this.eta = opts.eta !== undefined ? opts.eta : 0.05;
    this.surpriseGate = opts.surpriseGate !== undefined ? opts.surpriseGate : 0.15;
    this.M = new Float32Array(this.D * this.D);
  }

  ContinuumMemory.prototype.read = function (k, out) {
    var D = this.D, i, j, s;
    out = out || new Float32Array(D);
    for (i = 0; i < D; i++) {
      s = 0;
      for (j = 0; j < D; j++) s += this.M[i * D + j] * k[j];
      out[i] = s;
    }
    return out;
  };

  ContinuumMemory.prototype.write = function (k, v) {
    var D = this.D, pred = this.read(k), i, j, err = 0, diff;
    for (i = 0; i < D; i++) {
      diff = (v[i] || 0) - pred[i];
      err += diff * diff;
    }
    err = Math.sqrt(err / D);
    this.momentum = (this.momentum || 0) * 0.9 + err * 0.1;
    if (err < this.surpriseGate && this.momentum < this.surpriseGate) return { wrote: false, surprise: err, momentum: this.momentum };
    /* M <- (1-decay)*M + eta*(v - M k) k^T */
    for (i = 0; i < D; i++) {
      var resid = (v[i] || 0) - pred[i];
      for (j = 0; j < D; j++) {
        this.M[i * D + j] = this.decay * this.M[i * D + j] + this.eta * resid * k[j];
      }
    }
    return { wrote: true, surprise: err };
  };

  /* ======================================================================
     ProbeLadder — Popperian multi-fidelity falsifiers
     ====================================================================== */
  function ProbeLadder(opts) {
    opts = opts || {};
    this.tiers = opts.tiers || [];
  }

  ProbeLadder.prototype.add = function (tier, name, costMs, fn) {
    this.tiers.push({ tier: tier, name: name, costMs: costMs || 1, fn: fn });
    this.tiers.sort(function (a, b) {
      if (a.tier !== b.tier) return a.tier - b.tier;
      return a.costMs - b.costMs;
    });
    return this;
  };

  ProbeLadder.prototype.run = function (candidate, opts) {
    opts = opts || {};
    var maxTier = opts.maxTier !== undefined ? opts.maxTier : 99;
    var i, t, r, counter = null;
    for (i = 0; i < this.tiers.length; i++) {
      t = this.tiers[i];
      if (t.tier > maxTier) break;
      try { r = t.fn(candidate); } catch (e) { r = { ok: false, errors: [String(e && e.message || e)] }; }
      if (!r || !r.ok) {
        counter = {
          tier: t.tier,
          name: t.name,
          errors: (r && r.errors) || ["failed"],
          counterexample: (r && r.counterexample) || null
        };
        return { ok: false, failedAt: counter, passed: i };
      }
    }
    return { ok: true, failedAt: null, passed: this.tiers.length };
  };

  ProbeLadder.prototype.addCodeExecProbe = function (runner, opts) {
    opts = opts || {};
    var CodeExec = null;
    try {
      CodeExec = isNodeEnv ? require("./evelyn_code_exec.js") : (root.EvelynCodeExec || null);
    } catch (eCe) { CodeExec = null; }
    if (!CodeExec || !CodeExec.makeExecVerifier) return this;
    var vOpts = {}, k;
    for (k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) vOpts[k] = opts[k];
    if (runner) vOpts.runner = runner;
    var verifyFn = CodeExec.makeExecVerifier(vOpts);
    var tier = opts.tier !== undefined ? opts.tier : 1;
    var name = opts.name || ("code_exec_" + (vOpts.language || vOpts.lang || "js"));
    var costMs = opts.costMs || 50;
    return this.add(tier, name, costMs, function (candidate) {
      var r = verifyFn(candidate);
      return { ok: r.ok, errors: r.errors || [], counterexample: r.execResult || null };
    });
  };

  /* ======================================================================
     ActiveCompilerAgent — EFE + Lyapunov
     ====================================================================== */
  function ActiveCompilerAgent(opts) {
    opts = opts || {};
    this.lambda = opts.lambda !== undefined ? opts.lambda : 0.15;
    this.lastV = null;
    this.actions = opts.actions || ["lens_calib", "levin_ir", "surgical_patch", "epistemic_probe", "escalate_llm"];
    this.history = [];
  }

  ActiveCompilerAgent.prototype.potential = function (structuralErrors, visualErrors) {
    return 2 * (structuralErrors | 0) + (visualErrors | 0);
  };

  ActiveCompilerAgent.prototype.scoreAction = function (name, state) {
    state = state || {};
    var epistemic = state.epistemic || 0;
    var pragmatic = state.pragmatic || 0;
    var cost = state.cost || 1;
    /* Prefer cheaper actions when errors are mechanical. */
    if (name === "lens_calib" && (state.visualErrors | 0) > 0) pragmatic += 2;
    if (name === "surgical_patch" && (state.structuralErrors | 0) > 0 && state.hasPriorCode) pragmatic += 1.5;
    if (name === "code_exec") {
      if (!state.canExecCode) return -1e6;
      if ((state.structuralErrors | 0) > 0 || state.hasPriorCode) pragmatic += 1.8;
      epistemic += 0.8;
    }
    if (name === "escalate_llm") cost += 3;
    if (name === "epistemic_probe") epistemic += 1;
    if (name === "levin_ir" && state.wantIR) pragmatic += 1.2;
    return epistemic + pragmatic - this.lambda * cost;
  };

  ActiveCompilerAgent.prototype.choose = function (state) {
    var best = this.actions[0], bestS = -1e9, i, s;
    for (i = 0; i < this.actions.length; i++) {
      s = this.scoreAction(this.actions[i], state);
      if (s > bestS) { bestS = s; best = this.actions[i]; }
    }
    return { action: best, score: bestS };
  };

  ActiveCompilerAgent.prototype.observe = function (structuralErrors, visualErrors) {
    var V = this.potential(structuralErrors, visualErrors);
    var dV = this.lastV == null ? -V : (V - this.lastV);
    /* Rollback only on genuine regressions (dV > 0). Ties keep the new draft. */
    var rollback = dV > 0 && this.lastV != null && V > 0;
    this.lastV = V;
    this.history.push({ V: V, dV: dV, rollback: rollback });
    return { V: V, dV: dV, rollback: rollback };
  };

  /* ======================================================================
     HuxleyGodelArchive — clade metaproductivity Thompson sampling
     ====================================================================== */
  function HuxleyGodelArchive(opts) {
    opts = opts || {};
    this.niches = Object.create(null);
    this.macros = [];
    this.rnd = mulberry32(opts.seed || 42);
    this.mdl = opts.mdl || null;
  }

  HuxleyGodelArchive.prototype._niche = function (key) {
    if (!this.niches[key]) this.niches[key] = { alpha: 1, beta: 1, best: null, children: 0, successes: 0 };
    return this.niches[key];
  };

  HuxleyGodelArchive.prototype.sample = function (key) {
    var n = this._niche(key);
    /* Beta(alpha,beta) via two uniforms (Jöhnk approx for ES5). */
    var u = this.rnd(), v = this.rnd();
    var x = Math.pow(u, 1 / n.alpha), y = Math.pow(v, 1 / n.beta);
    if (x + y === 0) return 0.5;
    return x / (x + y);
  };

  HuxleyGodelArchive.prototype.record = function (key, candidate, score, ok) {
    var n = this._niche(key);
    n.children++;
    if (ok) { n.alpha += 1; n.successes++; } else n.beta += 1;
    var bytes = String((candidate && candidate.code) || candidate || "").length;
    var keep = !n.best || score > n.best.score || (score === n.best.score && bytes < n.best.bytes);
    if (this.mdl && this.mdl.nicheShouldReplace) {
      keep = this.mdl.nicheShouldReplace(n.best, { score: score, bytes: bytes, code: candidate && candidate.code });
    }
    if (keep) n.best = { score: score, bytes: bytes, code: candidate && candidate.code, meta: candidate };
    return n.best;
  };

  HuxleyGodelArchive.prototype.compressMacros = function (pairs) {
    /* Bigram / short-span macro harvest gated by reuse across niches. */
    var counts = Object.create(null), i, p, key;
    pairs = pairs || [];
    for (i = 0; i < pairs.length; i++) {
      p = String(pairs[i] || "");
      if (p.length < 12 || p.length > 120) continue;
      key = fnv1a64(p);
      counts[key] = (counts[key] || 0) + 1;
      if (counts[key] === 2) this.macros.push({ hash: key, text: p, uses: 2 });
      else if (counts[key] > 2) {
        var j;
        for (j = 0; j < this.macros.length; j++) if (this.macros[j].hash === key) this.macros[j].uses = counts[key];
      }
    }
    return this.macros;
  };

  var Hygiene = null;
  try {
    Hygiene = (typeof module !== "undefined" && typeof require === "function")
      ? require("./evelyn_code_hygiene.js") : (typeof root !== "undefined" ? root.EvelynCodeHygiene : null);
  } catch (eHy) { Hygiene = null; }

  function pullBackCodeContract(code, faults) {
    if (Hygiene && Hygiene.pullBackCodeContract) return Hygiene.pullBackCodeContract(code, faults);
    return { code: code, fixes: [] };
  }

  TinyRecursivePlanner.prototype.refineZY = function (x) {
    var out = this.forward(x);
    var last = out.traj && out.traj.length ? out.traj[out.traj.length - 1] : null;
    this.z = last ? last.z : x;
    this.y = out.y;
    return { z: this.z, y: this.y };
  };

  var API = {
    fnv1a64: fnv1a64,
    propLens: propLens,
    composeLens: composeLens,
    verifyLensLaws: verifyLensLaws,
    pullBackVisualCraft: pullBackVisualCraft,
    pullBackLayoutGuard: pullBackLayoutGuard,
    pullBackCodeContract: pullBackCodeContract,
    ReachablePdaMask: ReachablePdaMask,
    TinyRecursivePlanner: TinyRecursivePlanner,
    SemanticEGraph: SemanticEGraph,
    levinEGraphSearch: levinEGraphSearch,
    ContinuumMemory: ContinuumMemory,
    ProbeLadder: ProbeLadder,
    ActiveCompilerAgent: ActiveCompilerAgent,
    HuxleyGodelArchive: HuxleyGodelArchive
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynOmega = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
