/* evelyn_neural_mmu.js - Three CS + Silicon breakthroughs for tiny models:
     1. NeuralMMU: treats ROY3 CTX as CPU registers, keeps an LRU L2 pool of KV3G page snapshots,
        and handles deterministic symbol Page Faults from ManualForge / .eshf backing store.
     2. EGraphOptimizer + AstHoleSolver: deterministic algebraic/systems code rewriter turns naive
        tiny-model code into optimized JS; fills typed ?hole:Type slots safely.
     3. BitPlaneTernary: stores 1.58-bit ternary weights ({-1,0,+1}) as transposed (posBits, negBits)
        Uint32Array planes so ONE (AND + popcnt32) evaluates 32 neural weights with ZERO multiplies!
   Plain ES5, zero dependencies, works on file:// in any browser AND Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;

  function popcnt32(v) {
    if (LR && LR.popcnt32) return LR.popcnt32(v);
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    v = (v + (v >>> 4)) & 0x0F0F0F0F;
    v = v + (v >>> 8); v = v + (v >>> 16);
    return v & 0x3F;
  }

  /* ======================================================================
     1. NEURAL VIRTUAL MEMORY (MMU PAGER FOR KV3G PAGE POOL + PAGE FAULTS)
     ====================================================================== */
  var MB = null;
  try { MB = isNode ? require("./evelyn_memory_budget.js") : root.EvelynMemoryBudget; } catch (eM) { MB = null; }

  function NeuralMMU(opts) {
    opts = opts || {};
    this.model = opts.model || null;      /* Roy3Model */
    this.forge = opts.forge || null;      /* ManualForge backing store */
    this.maxPages = opts.maxPages || 16;  /* L2 KV3G working-set page pool (item-count fallback) */
    this.budgetBytes = opts.budgetBytes || 0;
    this.ledger = opts.ledger || null;
    if (!this.ledger && this.budgetBytes > 0 && MB) {
      this.ledger = new MB.MemoryBudgetLedger({
        budgetBytes: this.budgetBytes,
        largestUnitBytes: opts.pageBytesHint || (64 * 1024),
        stagingHeadroomBytes: opts.pageBytesHint || (64 * 1024)
      });
    }
    this.pages = Object.create(null);     /* pageId -> { id, kv, text, lastTick, bytes, ticket, pinned } */
    this.lruOrder = [];
    this.tick = 0;
    this.stats = { hits: 0, pageFaults: 0, evictions: 0, rejects: 0 };
  }

  NeuralMMU.prototype._pageBytes = function (kv) {
    return kv && kv.byteLength ? kv.byteLength : (kv && kv.length ? kv.length : 256);
  };

  NeuralMMU.prototype._evictUnpinned = function () {
    var i, id, pg;
    for (i = 0; i < this.lruOrder.length; i++) {
      id = this.lruOrder[i];
      pg = this.pages[id];
      if (pg && pg.pinned) continue;
      this.lruOrder.splice(i, 1);
      if (pg && pg.ticket !== null && this.ledger) this.ledger.release(pg.ticket);
      delete this.pages[id];
      this.stats.evictions++;
      return true;
    }
    return false;
  };

  NeuralMMU.prototype.pinPage = function (pageId, summaryText, pinLease) {
    this.tick++;
    var kv = null;
    if (this.model && this.model.loaded) {
      this.model.reset();
      var len = this.model.prime(String(summaryText || "").slice(0, this.model.CTX - 32));
      kv = this.model.exportKVCache(len);
      this.model.reset();
    }
    var bytes = this._pageBytes(kv);
    if (!this.pages[pageId]) {
      /* Byte-budget admission when a ledger is present; else maxPages count. */
      if (this.ledger) {
        while (true) {
          var ticket = this.ledger.reserve("kv_page", bytes, "mmu:" + pageId);
          if (ticket !== null) {
            this.lruOrder.push(pageId);
            this.pages[pageId] = { id: pageId, kv: kv, text: summaryText, lastTick: this.tick, bytes: bytes, ticket: ticket, pinned: !!pinLease };
            if (pinLease) this.ledger.pinLease("mmu:" + pageId);
            return this.pages[pageId];
          }
          if (!this._evictUnpinned()) { this.stats.rejects++; return null; }
        }
      }
      if (this.lruOrder.length >= this.maxPages) {
        if (!this._evictUnpinned()) {
          var victim = this.lruOrder.shift();
          delete this.pages[victim];
          this.stats.evictions++;
        }
      }
      this.lruOrder.push(pageId);
    }
    this.pages[pageId] = { id: pageId, kv: kv, text: summaryText, lastTick: this.tick, bytes: bytes, ticket: this.pages[pageId] && this.pages[pageId].ticket !== undefined ? this.pages[pageId].ticket : null, pinned: !!pinLease };
    return this.pages[pageId];
  };

  NeuralMMU.prototype.unpinPage = function (pageId) {
    var pg = this.pages[pageId];
    if (!pg) return false;
    pg.pinned = false;
    if (this.ledger) this.ledger.unpinLease("mmu:" + pageId);
    return true;
  };

  /* Context-switch ROY3 into a file/module page in ~10 us, OR handle a true Page Fault from disk/ManualForge! */
  NeuralMMU.prototype.swapTo = function (pageIdOrSymbol) {
    this.tick++;
    var pg = this.pages[pageIdOrSymbol];
    if (pg) {
      this.stats.hits++;
      pg.lastTick = this.tick;
      if (this.model && this.model.loaded && pg.kv) this.model.importKVCache(pg.kv);
      return { page: pg, faulted: false };
    }
    /* Deterministic Page Fault: pull ONLY the requested symbol/page summary from ManualForge! */
    this.stats.pageFaults++;
    var summary = "PAGE:" + pageIdOrSymbol;
    if (this.forge) {
      if (this.forge.symbols[pageIdOrSymbol]) {
        var sy = this.forge.symbols[pageIdOrSymbol];
        summary = "SYM:" + sy.signature + " | " + (sy.doc || "").slice(0, 120);
      } else {
        var hits = this.forge.searchFull(pageIdOrSymbol, 1);
        if (hits.length) summary = hits[0].topic + ": " + hits[0].fullText.slice(0, 140);
      }
    }
    pg = this.pinPage(pageIdOrSymbol, summary);
    if (this.model && this.model.loaded && pg.kv) this.model.importKVCache(pg.kv);
    return { page: pg, faulted: true };
  };

  /* ======================================================================
     2. E-GRAPH EQUIVALENCE OPTIMIZER & TYPED AST HOLE SOLVER
     ====================================================================== */
  var EGRAPH_RULES = [
    /* Algebraic & CPU-speed equivalence rewrites (applied iteratively until saturation) */
    { name: "pow2_to_mul",      re: /Math\.pow\(\s*([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\]|\.[A-Za-z_][A-Za-z0-9_]*)*)\s*,\s*2\s*\)/g,          rep: "($1 * $1)" },
    { name: "pow3_to_mul",      re: /Math\.pow\(\s*([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\]|\.[A-Za-z_][A-Za-z0-9_]*)*)\s*,\s*3\s*\)/g,          rep: "($1 * $1 * $1)" },
    { name: "sqrt_lt_sq",       re: /Math\.sqrt\(\s*([^()]+)\s*\)\s*<\s*([A-Za-z0-9_.]+)/g,          rep: "($1) < ($2 * $2)" },
    { name: "sqrt_le_sq",       re: /Math\.sqrt\(\s*([^()]+)\s*\)\s*<=\s*([A-Za-z0-9_.]+)/g,         rep: "($1) <= ($2 * $2)" },
    { name: "div2_to_mul05",    re: /([A-Za-z_][A-Za-z0-9_]*)\s*\/\s*2(?![0-9.])/g,                  rep: "($1 * 0.5)" },
    { name: "floor_pos_bit0",   re: /Math\.floor\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\/\s*2\s*\)/g,       rep: "($1 >> 1)" },
    { name: "add_zero_elim",    re: /\b([A-Za-z_][A-Za-z0-9_]*)\s*\+\s*0(?![0-9.])/g,                rep: "$1" },
    { name: "mul_one_elim",     re: /\b([A-Za-z_][A-Za-z0-9_]*)\s*\*\s*1(?![0-9.])/g,                rep: "$1" }
  ];

  /* opts.structural (default off): also hand every `return <arithmetic>;` to the union-find e-graph
     (optimizeExpression, exact IEEE rules) after the regex passes. */
  function optimizeWithEGraph(code, maxPasses, opts) {
    var cur = String(code || ""), applied = [], pass, i;
    for (pass = 0; pass < (maxPasses || 4); pass++) {
      var changed = false;
      for (i = 0; i < EGRAPH_RULES.length; i++) {
        var rule = EGRAPH_RULES[i];
        var next = cur.replace(rule.re, rule.rep);
        if (next !== cur) { cur = next; changed = true; applied.push(rule.name); }
      }
      if (!changed) break;
    }
    if (opts && opts.structural) {
      cur = cur.replace(/\breturn\s+([^;{}\n]+);/g, function (m, expr) {
        var o = optimizeExpression(expr);
        if (!o.changed) return m;
        applied.push("uf_extract");
        return "return " + o.code + ";";
      });
    }
    return { code: cur, rewritesApplied: applied };
  }

  /* Fill typed ?hole:Type placeholders in a template using a type-safe candidate bank */
  function fillAstHoles(template, bindings) {
    var out = String(template || "").replace(/\?([A-Za-z0-9_]+)(?::([A-Za-z0-9_]+))?/g, function (m, name, type) {
      if (bindings && Object.prototype.hasOwnProperty.call(bindings, name)) return String(bindings[name]);
      if (type === "Number" || type === "Int") return "0";
      if (type === "Bool") return "false";
      if (type === "Vec3") return "new THREE.Vector3(0, 0, 0)";
      if (type === "Array") return "[]";
      return "null";
    });
    return out;
  }

  /* ======================================================================
     3. BIT-PLANE TRANSPOSED 1.58-BIT TERNARY COMPUTE (32 WEIGHTS / POPCNT!)
     ======================================================================
     Packs row r of {-1, 0, +1} into two Uint32Arrays: posBits and negBits (32 weights per Uint32!).
     Dot product with binary/signed activations uses ONLY bitwise AND + popcnt32 (ZERO multiplies!). */
  function packBitPlaneTernary(int8Table) {
    var rows = int8Table.rows, cols = int8Table.cols, w = int8Table.w, sc = int8Table.scale;
    var words = (cols + 31) >> 5;
    var pos = new Uint32Array(rows * words), neg = new Uint32Array(rows * words);
    var scale = new Float32Array(rows), r, c, sumAbs, meanPos, cnt;

    for (r = 0; r < rows; r++) {
      var base = r * cols, wBase = r * words;
      sumAbs = 0;
      for (c = 0; c < cols; c++) sumAbs += Math.abs(w[base + c]);
      var thresh = (sumAbs / Math.max(1, cols)) * 0.65;
      meanPos = 0; cnt = 0;
      for (c = 0; c < cols; c++) {
        var v = w[base + c], a = Math.abs(v);
        if (a >= thresh && a > 0) {
          meanPos += a; cnt++;
          if (v > 0) pos[wBase + (c >> 5)] |= (1 << (c & 31));
          else       neg[wBase + (c >> 5)] |= (1 << (c & 31));
        }
      }
      scale[r] = cnt > 0 ? ((meanPos / cnt) * sc[r]) : 0.0;
    }
    return { pos: pos, neg: neg, scale: scale, rows: rows, cols: cols, words: words };
  }

  /* Pack activation vector x into 2 sign bit-planes (actPos, actNeg) + mean magnitude xScale */
  function packActBitPlanes(x, cols, actPos, actNeg) {
    var words = (cols + 31) >> 5, i, sumAbs = 0, cnt = 0;
    for (i = 0; i < words; i++) { actPos[i] = 0; actNeg[i] = 0; }
    for (i = 0; i < cols; i++) { var a = Math.abs(x[i]); if (a > 1e-6) { sumAbs += a; cnt++; } }
    if (cnt === 0) return 0.0;
    var thresh = (sumAbs / cnt) * 0.35;
    var activeSum = 0, activeCnt = 0;
    for (i = 0; i < cols; i++) {
      var v = x[i], av = Math.abs(v);
      if (av >= thresh) {
        activeSum += av; activeCnt++;
        if (v > 0) actPos[i >> 5] |= (1 << (i & 31));
        else       actNeg[i >> 5] |= (1 << (i & 31));
      }
    }
    return activeCnt > 0 ? (activeSum / activeCnt) : 0.0;
  }

  /* 32 neural weights per loop iteration using pure AND + POPCNT (0 multiplications inside inner loop!) */
  function matvecBitPlane(bp, x, y, scratchPos, scratchNeg) {
    var rows = bp.rows, words = bp.words, pos = bp.pos, neg = bp.neg, sc = bp.scale;
    var aPos = scratchPos || new Uint32Array(words), aNeg = scratchNeg || new Uint32Array(words);
    var xScale = packActBitPlanes(x, bp.cols, aPos, aNeg), r, wi, base, acc;
    if (xScale === 0.0) { for (r = 0; r < rows; r++) y[r] = 0.0; return; }
    for (r = 0; r < rows; r++) {
      base = r * words; acc = 0;
      for (wi = 0; wi < words; wi++) {
        var pw = pos[base + wi], nw = neg[base + wi], ap = aPos[wi], an = aNeg[wi];
        acc += popcnt32(pw & ap) + popcnt32(nw & an) - popcnt32(pw & an) - popcnt32(nw & ap);
      }
      y[r] = acc * (xScale * sc[r]);
    }
  }

  /* ======================================================================
     4. UNION-FIND E-GRAPH: saturate, cost-guided extractBest, proveEquivalent (egg / TENSAT / HEC)
     ======================================================================
     The one e-graph of Evelyn (the survivor): evelyn_omega_core.js SemanticEGraph delegates its
     prove / optimize to the functions below. Terms are arrays: ["+", a, b], ["*", a, 2], leaves are
     numbers and variable names (strings). Rules are exact in IEEE doubles ("ieee" mode: what
     optimizeExpression uses) or true over the reals ("real" mode: reassociation, distribution; the
     proof is then cross-checked by random evaluation, so a rule that does not hold for NaN or
     overflow cannot certify a false equality). */
  function EGraph() {
    this.parent = [];
    this.classes = Object.create(null);   /* root id -> { id, nodes: [{op, kids, key}], parents: [node ...] } */
    this.memo = Object.create(null);      /* canonical node key -> class id */
    this.worklist = [];
    this.stats = { nodes: 0, merges: 0 };
  }

  EGraph.prototype.find = function (id) {
    var root = id, next;
    while (this.parent[root] !== root) root = this.parent[root];
    while (this.parent[id] !== root) { next = this.parent[id]; this.parent[id] = root; id = next; }
    return root;
  };

  EGraph.prototype._key = function (node) {
    var k = [], i;
    for (i = 0; i < node.kids.length; i++) k.push(this.find(node.kids[i]));
    return node.op + "(" + k.join(",") + ")";
  };

  EGraph.prototype.add = function (op, kids) {
    kids = kids || [];
    var node = { op: op, kids: kids.slice(0), key: "" }, key, hit, id, i;
    for (i = 0; i < node.kids.length; i++) node.kids[i] = this.find(node.kids[i]);
    key = this._key(node);
    hit = this.memo[key];
    if (hit !== undefined) return this.find(hit);
    id = this.parent.length;
    this.parent.push(id);
    node.key = key;
    this.classes[id] = { id: id, nodes: [node], parents: [] };
    for (i = 0; i < node.kids.length; i++) this.classes[this.find(node.kids[i])].parents.push({ node: node, cls: id });
    this.memo[key] = id;
    this.stats.nodes++;
    return id;
  };

  EGraph.prototype.merge = function (a, b) {
    a = this.find(a); b = this.find(b);
    if (a === b) return a;
    var ca = this.classes[a], cb = this.classes[b], root, loser, cr, cl;
    if (ca.nodes.length + ca.parents.length >= cb.nodes.length + cb.parents.length) { root = a; loser = b; cr = ca; cl = cb; }
    else { root = b; loser = a; cr = cb; cl = ca; }
    this.parent[loser] = root;
    cr.nodes = cr.nodes.concat(cl.nodes);
    cr.parents = cr.parents.concat(cl.parents);
    delete this.classes[loser];
    this.worklist.push(root);
    this.stats.merges++;
    return root;
  };

  EGraph.prototype._repair = function (id) {
    id = this.find(id);
    var cls = this.classes[id], ps, keep = [], seen = Object.create(null), i, p, other, root;
    if (!cls) return;
    ps = cls.parents; cls.parents = [];
    for (i = 0; i < ps.length; i++) {
      p = ps[i];
      delete this.memo[p.node.key];
      p.node.key = this._key(p.node);
      other = this.memo[p.node.key];
      if (other !== undefined && this.find(other) !== this.find(p.cls)) this.merge(other, p.cls);
      this.memo[p.node.key] = this.find(p.cls);
      if (!seen[p.node.key]) { seen[p.node.key] = true; keep.push(p); }
    }
    root = this.find(id);
    this.classes[root].parents = this.classes[root].parents.concat(keep);
  };

  EGraph.prototype.rebuild = function () {
    var guard = 0, todo, i, seen;
    while (this.worklist.length && guard++ < 100000) {
      todo = this.worklist; this.worklist = []; seen = Object.create(null);
      for (i = 0; i < todo.length; i++) {
        var r = this.find(todo[i]);
        if (seen[r]) continue;
        seen[r] = true;
        this._repair(r);
      }
    }
  };

  EGraph.prototype.addTree = function (t) {
    var kids = [], i;
    if (typeof t === "number") return this.add("n:" + String(t), []);
    if (typeof t === "string") return this.add("v:" + t, []);
    for (i = 1; i < t.length; i++) kids.push(this.addTree(t[i]));
    return this.add(t[0], kids);
  };

  EGraph.prototype.equal = function (a, b) { return this.find(a) === this.find(b); };

  /* ---- e-matching ---- */
  EGraph.prototype._match = function (pat, cid, subst, out) {
    cid = this.find(cid);
    var cls = this.classes[cid], i, k, s2, results, next, j, nd, key, sub;
    if (typeof pat === "string" && pat.charAt(0) === "?") {
      if (subst[pat] !== undefined) { if (this.find(subst[pat]) === cid) out.push(subst); return; }
      s2 = {}; for (key in subst) s2[key] = subst[key];
      s2[pat] = cid; out.push(s2);
      return;
    }
    if (typeof pat === "number" || typeof pat === "string") {
      var want = (typeof pat === "number" ? "n:" : "v:") + String(pat);
      for (i = 0; i < cls.nodes.length; i++) if (cls.nodes[i].op === want) { out.push(subst); return; }
      return;
    }
    for (i = 0; i < cls.nodes.length; i++) {
      nd = cls.nodes[i];
      if (nd.op !== pat[0] || nd.kids.length !== pat.length - 1) continue;
      results = [subst];
      for (k = 1; k < pat.length && results.length; k++) {
        next = [];
        for (j = 0; j < results.length; j++) this._match(pat[k], nd.kids[k - 1], results[j], next);
        results = next;
      }
      for (j = 0; j < results.length; j++) out.push(results[j]);
    }
  };

  EGraph.prototype._build = function (rhs, subst) {
    var kids = [], i;
    if (typeof rhs === "string" && rhs.charAt(0) === "?") return subst[rhs];
    if (typeof rhs === "number") return this.add("n:" + String(rhs), []);
    if (typeof rhs === "string") return this.add("v:" + rhs, []);
    for (i = 1; i < rhs.length; i++) kids.push(this._build(rhs[i], subst));
    return this.add(rhs[0], kids);
  };

  function constOf(g, cid) {
    var cls = g.classes[g.find(cid)], i, op;
    for (i = 0; i < cls.nodes.length; i++) {
      op = cls.nodes[i].op;
      if (op.indexOf("n:") === 0) return parseFloat(op.slice(2));
    }
    return null;
  }

  var FOLD = {
    "+": function (a, b) { return a + b; }, "-": function (a, b) { return a - b; },
    "*": function (a, b) { return a * b; }, "/": function (a, b) { return a / b; },
    "%": function (a, b) { return a % b; }, "<<": function (a, b) { return a << b; },
    ">>": function (a, b) { return a >> b; }, "neg": function (a) { return -a; },
    "pow": function (a, b) { return Math.pow(a, b); }, "sqrt": function (a) { return Math.sqrt(a); },
    "abs": function (a) { return Math.abs(a); }, "floor": function (a) { return Math.floor(a); },
    "min": function (a, b) { return Math.min(a, b); }, "max": function (a, b) { return Math.max(a, b); }
  };

  EGraph.prototype._fold = function () {
    var ids = Object.keys(this.classes), i, j, cls, nd, vals, k, c, v, changed = 0, id2;
    for (i = 0; i < ids.length; i++) {
      cls = this.classes[ids[i]];
      if (!cls) continue;
      for (j = 0; j < cls.nodes.length; j++) {
        nd = cls.nodes[j];
        if (!FOLD[nd.op] || !nd.kids.length) continue;
        vals = [];
        for (k = 0; k < nd.kids.length; k++) { c = constOf(this, nd.kids[k]); if (c === null) break; vals.push(c); }
        if (k !== nd.kids.length) continue;
        v = FOLD[nd.op].apply(null, vals);
        if (typeof v !== "number" || !isFinite(v)) continue;
        id2 = this.add("n:" + String(v), []);
        if (this.find(id2) !== this.find(ids[i])) { this.merge(id2, ids[i]); changed++; }
      }
    }
    this.rebuild();
    return changed;
  };

  /* Rules: lhs, rhs patterns; exact = holds bit for bit in IEEE doubles (ignoring the sign of zero). */
  var UF_RULES = [
    { name: "add-comm",    exact: true,  lhs: ["+", "?a", "?b"], rhs: ["+", "?b", "?a"] },
    { name: "mul-comm",    exact: true,  lhs: ["*", "?a", "?b"], rhs: ["*", "?b", "?a"] },
    { name: "mul-one",     exact: true,  lhs: ["*", "?a", 1],    rhs: "?a" },
    { name: "add-zero",    exact: true,  lhs: ["+", "?a", 0],    rhs: "?a" },
    { name: "sub-zero",    exact: true,  lhs: ["-", "?a", 0],    rhs: "?a" },
    { name: "neg-neg",     exact: true,  lhs: ["neg", ["neg", "?a"]], rhs: "?a" },
    { name: "sub-as-add",  exact: true,  lhs: ["-", "?a", "?b"], rhs: ["+", "?a", ["neg", "?b"]] },
    { name: "add-neg-sub", exact: true,  lhs: ["+", "?a", ["neg", "?b"]], rhs: ["-", "?a", "?b"] },
    { name: "pow2-mul",    exact: true,  lhs: ["pow", "?a", 2],  rhs: ["*", "?a", "?a"] },
    { name: "div2-mul05",  exact: true,  lhs: ["/", "?a", 2],    rhs: ["*", "?a", 0.5] },
    { name: "mul05-div2",  exact: true,  lhs: ["*", "?a", 0.5],  rhs: ["/", "?a", 2] },
    { name: "double-add",  exact: true,  lhs: ["*", "?a", 2],    rhs: ["+", "?a", "?a"] },
    { name: "add-double",  exact: true,  lhs: ["+", "?a", "?a"], rhs: ["*", "?a", 2] },
    { name: "pow3-mul",    exact: false, lhs: ["pow", "?a", 3],  rhs: ["*", ["*", "?a", "?a"], "?a"] },
    { name: "add-assoc",   exact: false, lhs: ["+", ["+", "?a", "?b"], "?c"], rhs: ["+", "?a", ["+", "?b", "?c"]] },
    { name: "add-assoc-r", exact: false, lhs: ["+", "?a", ["+", "?b", "?c"]], rhs: ["+", ["+", "?a", "?b"], "?c"] },
    { name: "mul-assoc",   exact: false, lhs: ["*", ["*", "?a", "?b"], "?c"], rhs: ["*", "?a", ["*", "?b", "?c"]] },
    { name: "mul-assoc-r", exact: false, lhs: ["*", "?a", ["*", "?b", "?c"]], rhs: ["*", ["*", "?a", "?b"], "?c"] },
    { name: "distribute",  exact: false, lhs: ["*", "?a", ["+", "?b", "?c"]], rhs: ["+", ["*", "?a", "?b"], ["*", "?a", "?c"]] },
    { name: "factor",      exact: false, lhs: ["+", ["*", "?a", "?b"], ["*", "?a", "?c"]], rhs: ["*", "?a", ["+", "?b", "?c"]] },
    { name: "sub-self",    exact: false, lhs: ["-", "?a", "?a"], rhs: 0 },
    { name: "mul-zero",    exact: false, lhs: ["*", "?a", 0],    rhs: 0 }
  ];

  /* opts: mode "ieee" (exact rules only) | "real" (all), rules, maxIter (8), maxNodes (2500), until(g) -> bool */
  EGraph.prototype.saturate = function (opts) {
    opts = opts || {};
    var rules = opts.rules || UF_RULES, mode = opts.mode || "ieee", maxIter = opts.maxIter || 8, maxNodes = opts.maxNodes || 2500;
    var it, r, ids, i, matches, m, rule, before, applied, lhsId, rhsId, saturated = false, active = [];
    for (r = 0; r < rules.length; r++) if (mode === "real" || rules[r].exact) active.push(rules[r]);
    this._fold();
    for (it = 0; it < maxIter; it++) {
      before = this.stats.nodes + this.stats.merges;
      ids = Object.keys(this.classes);
      matches = [];
      for (r = 0; r < active.length; r++) {
        rule = active[r];
        for (i = 0; i < ids.length; i++) {
          if (!this.classes[ids[i]]) continue;
          m = [];
          this._match(rule.lhs, Number(ids[i]), {}, m);
          if (m.length) matches.push({ rule: rule, cls: Number(ids[i]), subs: m });
        }
      }
      applied = 0;
      for (i = 0; i < matches.length; i++) {
        for (r = 0; r < matches[i].subs.length; r++) {
          if (this.stats.nodes > maxNodes) break;
          rhsId = this._build(matches[i].rule.rhs, matches[i].subs[r]);
          lhsId = matches[i].cls;
          if (this.find(rhsId) !== this.find(lhsId)) { this.merge(rhsId, lhsId); applied++; }
        }
      }
      this.rebuild();
      this._fold();
      if (opts.until && opts.until(this)) { saturated = false; break; }
      if (this.stats.nodes > maxNodes) break;
      if (this.stats.nodes + this.stats.merges === before) { saturated = true; break; }
    }
    return { iterations: it + 1, saturated: saturated, nodes: this.stats.nodes, classes: Object.keys(this.classes).length, merges: this.stats.merges };
  };

  var OP_COST = {
    "+": 1, "-": 1, "neg": 1, "*": 2, "/": 8, "%": 8, "<<": 1, ">>": 1,
    "pow": 20, "sqrt": 15, "abs": 2, "floor": 2, "min": 2, "max": 2
  };
  function defaultCost(op) {
    if (op.indexOf("n:") === 0 || op.indexOf("v:") === 0) return 1;
    return OP_COST[op] !== undefined ? OP_COST[op] : 10;
  }

  /* Cheapest term of a class under costFn(op) (default: operator costs). Returns { tree, cost }. */
  EGraph.prototype.extractBest = function (rootId, costFn) {
    costFn = costFn || defaultCost;
    var best = Object.create(null), ids = Object.keys(this.classes), changed = true, pass = 0, i, j, k, nd, c, cur, cid;
    while (changed && pass++ < 64) {
      changed = false;
      for (i = 0; i < ids.length; i++) {
        cid = ids[i];
        if (!this.classes[cid]) continue;
        for (j = 0; j < this.classes[cid].nodes.length; j++) {
          nd = this.classes[cid].nodes[j];
          c = costFn(nd.op);
          for (k = 0; k < nd.kids.length; k++) {
            cur = best[this.find(nd.kids[k])];
            if (!cur) { c = Infinity; break; }
            c += cur.cost;
          }
          if (c < Infinity && (!best[cid] || c < best[cid].cost)) { best[cid] = { cost: c, node: nd }; changed = true; }
        }
      }
    }
    var self = this;
    function build(id, depth) {
      var b = best[self.find(id)], kids = [], q;
      if (!b || depth > 64) return null;
      if (b.node.op.indexOf("n:") === 0) return parseFloat(b.node.op.slice(2));
      if (b.node.op.indexOf("v:") === 0) return b.node.op.slice(2);
      kids.push(b.node.op);
      for (q = 0; q < b.node.kids.length; q++) kids.push(build(b.node.kids[q], depth + 1));
      return kids;
    }
    var root = best[this.find(rootId)];
    return root ? { tree: build(rootId, 0), cost: root.cost } : null;
  };

  /* ---- expression text <-> term ---- */
  var MATH_FN = { "Math.pow": ["pow", 2], "Math.sqrt": ["sqrt", 1], "Math.abs": ["abs", 1], "Math.floor": ["floor", 1], "Math.min": ["min", 2], "Math.max": ["max", 2] };

  function tokenizeExpr(s) {
    var toks = [], i = 0, n = s.length, ch, m, name, j, c, rest, m2, depth, e, k;
    while (i < n) {
      ch = s.charAt(i);
      if (/\s/.test(ch)) { i++; continue; }
      rest = s.slice(i);
      if (/[0-9.]/.test(ch)) {
        m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
        if (!m) return null;
        toks.push({ t: "num", v: parseFloat(m[0]) }); i += m[0].length; continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(rest);
        name = m[0]; j = i + name.length;
        while (j < n) {
          c = s.charAt(j);
          if (c === ".") {
            m2 = /^\.[A-Za-z_$][A-Za-z0-9_$]*/.exec(s.slice(j));
            if (!m2) break;
            name += m2[0]; j += m2[0].length;
          } else if (c === "[") {
            depth = 0; e = -1;
            for (k = j; k < n; k++) { if (s.charAt(k) === "[") depth++; else if (s.charAt(k) === "]") { depth--; if (depth === 0) { e = k; break; } } }
            if (e < 0) return null;
            name += s.slice(j, e + 1).replace(/\s+/g, ""); j = e + 1;
          } else break;
        }
        k = j; while (k < n && /\s/.test(s.charAt(k))) k++;
        if (s.charAt(k) === "(") {
          if (!MATH_FN[name]) return null;
          toks.push({ t: "fn", v: name });
        } else toks.push({ t: "id", v: name });
        i = j; continue;
      }
      if (rest.indexOf(">>>") === 0) return null;
      if (rest.indexOf("<<") === 0 || rest.indexOf(">>") === 0) { toks.push({ t: "op", v: rest.slice(0, 2) }); i += 2; continue; }
      if ("+-*/%(),".indexOf(ch) >= 0) { toks.push({ t: "op", v: ch }); i++; continue; }
      return null;
    }
    return toks;
  }

  /* Parse + - * / % << >> unary minus, Math.pow/sqrt/abs/floor/min/max and opaque atoms (a, a.b, a[i+1]).
     Returns a term or null when the text holds anything else. */
  function parseExpr(src) {
    var toks = tokenizeExpr(String(src || ""));
    if (!toks || !toks.length) return null;
    var pos = 0;
    function peek() { return toks[pos]; }
    function isOp(v) { return toks[pos] && toks[pos].t === "op" && toks[pos].v === v; }
    function fail() { throw new Error("parse"); }
    function shift() {
      var l = add(), op, r;
      while (isOp("<<") || isOp(">>")) { op = toks[pos++].v; r = add(); l = [op, l, r]; }
      return l;
    }
    function add() {
      var l = mul(), op, r;
      while (isOp("+") || isOp("-")) { op = toks[pos++].v; r = mul(); l = [op, l, r]; }
      return l;
    }
    function mul() {
      var l = unary(), op, r;
      while (isOp("*") || isOp("/") || isOp("%")) { op = toks[pos++].v; r = unary(); l = [op, l, r]; }
      return l;
    }
    function unary() {
      if (isOp("-")) { pos++; return ["neg", unary()]; }
      if (isOp("+")) { pos++; return unary(); }
      return primary();
    }
    function primary() {
      var t = peek(), e, spec, args, a;
      if (!t) fail();
      if (t.t === "num") { pos++; return t.v; }
      if (t.t === "id") { pos++; return t.v; }
      if (t.t === "fn") {
        pos++; spec = MATH_FN[t.v];
        if (!isOp("(")) fail();
        pos++; args = [spec[0]];
        a = shift(); args.push(a);
        while (isOp(",")) { pos++; args.push(shift()); }
        if (!isOp(")")) fail();
        pos++;
        if (args.length - 1 !== spec[1]) fail();
        return args;
      }
      if (isOp("(")) { pos++; e = shift(); if (!isOp(")")) fail(); pos++; return e; }
      return fail();
    }
    try {
      var tree = shift();
      if (pos !== toks.length) return null;
      return tree;
    } catch (e0) { return null; }
  }

  function unparseExpr(t) {
    if (typeof t === "number") return t < 0 ? "(" + String(t) + ")" : String(t);
    if (typeof t === "string") return t;
    var op = t[0];
    if (op === "neg") return "(-" + unparseExpr(t[1]) + ")";
    if (op === "pow") return "Math.pow(" + unparseExpr(t[1]) + ", " + unparseExpr(t[2]) + ")";
    if (op === "sqrt" || op === "abs" || op === "floor") return "Math." + op + "(" + unparseExpr(t[1]) + ")";
    if (op === "min" || op === "max") return "Math." + op + "(" + unparseExpr(t[1]) + ", " + unparseExpr(t[2]) + ")";
    return "(" + unparseExpr(t[1]) + " " + op + " " + unparseExpr(t[2]) + ")";
  }

  function stripOuter(s) {
    var d = 0, i;
    if (s.charAt(0) !== "(" || s.charAt(s.length - 1) !== ")") return s;
    for (i = 0; i < s.length - 1; i++) { if (s.charAt(i) === "(") d++; else if (s.charAt(i) === ")") d--; if (d === 0) return s; }
    return s.slice(1, -1);
  }

  function treeCost(t, costFn) {
    costFn = costFn || defaultCost;
    if (typeof t === "number" || typeof t === "string") return 1;
    var c = costFn(t[0]), i;
    for (i = 1; i < t.length; i++) c += treeCost(t[i], costFn);
    return c;
  }

  function collectVars(t, out) {
    var i;
    if (typeof t === "string") { out[t] = true; return out; }
    if (Array.isArray(t)) for (i = 1; i < t.length; i++) collectVars(t[i], out);
    return out;
  }

  function evalTree(t, env) {
    if (typeof t === "number") return t;
    if (typeof t === "string") return env[t];
    var a = evalTree(t[1], env), b = t.length > 2 ? evalTree(t[2], env) : 0;
    switch (t[0]) {
      case "+": return a + b; case "-": return a - b; case "*": return a * b; case "/": return a / b;
      case "%": return a % b; case "<<": return a << b; case ">>": return a >> b; case "neg": return -a;
      case "pow": return Math.pow(a, b); case "sqrt": return Math.sqrt(a); case "abs": return Math.abs(a);
      case "floor": return Math.floor(a); case "min": return Math.min(a, b); case "max": return Math.max(a, b);
    }
    return NaN;
  }

  /* Random evaluation. Returns null when the two terms agree on every sample, else a counterexample. */
  function fuzzCompare(ta, tb, mode, samples) {
    var vset = collectVars(ta, {}), vars, s = 12345, n = samples || 40, i, j, env, va, vb, ok, tol;
    collectVars(tb, vset);
    vars = Object.keys(vset);
    function rnd() { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }
    for (i = 0; i < n; i++) {
      env = {};
      for (j = 0; j < vars.length; j++) env[vars[j]] = (i & 1) ? (Math.floor(rnd() * 41) - 20) : ((rnd() * 2 - 1) * 8);
      va = evalTree(ta, env); vb = evalTree(tb, env);
      if (typeof va !== "number" || typeof vb !== "number") return { env: env, a: va, b: vb };
      if (va !== va && vb !== vb) continue;
      if (mode === "ieee") ok = (va === vb);
      else { tol = 1e-9 * Math.max(1, Math.abs(va), Math.abs(vb)); ok = Math.abs(va - vb) <= tol || va === vb; }
      if (!ok) return { env: env, a: va, b: vb };
    }
    return null;
  }

  /* Equivalence check by saturation: are the two expressions (text or terms) in one e-class?
     mode "real" (default) or "ieee". Result: { equal, proven, refuted, counterexample, ... }. */
  function proveEquivalent(a, b, opts) {
    opts = opts || {};
    var mode = opts.mode || "real";
    var ta = typeof a === "string" ? parseExpr(a) : a, tb = typeof b === "string" ? parseExpr(b) : b;
    var out = { equal: false, proven: false, refuted: false, mode: mode, method: "egraph-union-find", iterations: 0, nodes: 0, classes: 0, saturated: false, reason: "" };
    if (ta === null || tb === null || ta === undefined || tb === undefined) { out.reason = "could not parse (only arithmetic over atoms is supported)"; return out; }
    var g = new EGraph(), ia = g.addTree(ta), ib = g.addTree(tb), sat, cex;
    g.rebuild();
    sat = g.saturate({ mode: mode, maxIter: opts.maxIter, maxNodes: opts.maxNodes, until: function (gg) { return gg.equal(ia, ib); } });
    out.iterations = sat.iterations; out.nodes = sat.nodes; out.classes = sat.classes; out.saturated = sat.saturated;
    if (g.equal(ia, ib)) {
      out.proven = true;
      if (opts.fuzz !== false) {
        cex = fuzzCompare(ta, tb, mode, opts.fuzzSamples);
        if (cex) { out.reason = "a rewrite does not hold on sampled values (NaN / overflow / precision)"; out.counterexample = cex; return out; }
      }
      out.equal = true; out.reason = "same e-class";
      return out;
    }
    if (opts.fuzz !== false) {
      cex = fuzzCompare(ta, tb, mode, opts.fuzzSamples);
      if (cex) { out.refuted = true; out.counterexample = cex; out.reason = "values differ"; return out; }
    }
    out.reason = sat.saturated ? "saturated without merging" : "budget reached without a proof";
    return out;
  }

  /* Cheapest equivalent of one arithmetic expression (text). Exact IEEE rules by default, so the
     result gives the same doubles. Returns { code, changed, cost0, cost, tree }. */
  function optimizeExpression(src, opts) {
    opts = opts || {};
    var t = typeof src === "string" ? parseExpr(src) : src;
    if (t === null || t === undefined) return { code: String(src), changed: false, cost0: 0, cost: 0, tree: null, reason: "unparsed" };
    var g = new EGraph(), id = g.addTree(t), best, c0 = treeCost(t, opts.costFn), code0 = stripOuter(unparseExpr(t));
    g.rebuild();
    g.saturate({ mode: opts.mode || "ieee", maxIter: opts.maxIter, maxNodes: opts.maxNodes });
    best = g.extractBest(id, opts.costFn);
    if (!best || best.cost >= c0 || !best.tree) return { code: code0, changed: false, cost0: c0, cost: c0, tree: t };
    return { code: stripOuter(unparseExpr(best.tree)), changed: true, cost0: c0, cost: best.cost, tree: best.tree };
  }

  var API = {
    NeuralMMU: NeuralMMU,
    EGraph: EGraph,
    UF_RULES: UF_RULES,
    parseExpr: parseExpr,
    unparseExpr: unparseExpr,
    proveEquivalent: proveEquivalent,
    optimizeExpression: optimizeExpression,
    EGRAPH_RULES: EGRAPH_RULES,
    optimizeWithEGraph: optimizeWithEGraph,
    fillAstHoles: fillAstHoles,
    packBitPlaneTernary: packBitPlaneTernary,
    matvecBitPlane: matvecBitPlane
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynNeuralMMU = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
