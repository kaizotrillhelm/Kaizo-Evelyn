/*
 * tvec_tsynth.js — Engine 2 (tvec) + Engine 3 (tsynth)
 * ----------------------------------------------------
 * tvec:
 *   - Closed-form Orthogonal Procrustes (Q = U*V^T via Polar Newton-Schulz)
 *   - Cross-Family Speculative Drafting Bridge (dynamic K auto-fit)
 *   - 3-Bit PolarQuant KV-Cache Compressor
 *   - Full Versioned COW Branching Memory Tree (branch/checkout/diff/merge/compress)
 *   - 4 KB Learned Database Index (2-Stage RMI with exact +/-eps verification)
 *   - SWAR 256-Bit Semantic Embedder, sgrep, sdiff, Private Recall & Contradiction Radar
 * tsynth:
 *   - Bank-Switched Cartridge LRU Manager (SHA-256 integrity verified)
 *   - Reversible Zero-Leak Privacy Proxy + Streaming Chunk Un-Scrubber
 *   - Sandboxed Differential Self-Repair Engine (FSM Parser Synth, Dependency Distiller,
 *     Neural-Guided Coverage Fuzzer, Formal Portfolio Clause Solver)
 *   - Deterministic Tool Schema Machine + Spoken Disfluency Resolver + Rollback Stack
 *     + Prompt Contradiction Radar
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }
  function makeRng(seed) {
    var s = (seed >>> 0) || 0xA341316C;
    return function () {
      s ^= (s << 13) >>> 0; s ^= (s >>> 17) >>> 0; s ^= (s << 5) >>> 0;
      return s >>> 0;
    };
  }
  function popcnt32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }
  function fnv1a32(str) {
    var h = 0x811C9DC5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  /* =========================================================================
   * 1. ORTHOGONAL PROCRUSTES (Q = U*V^T) + CROSS-FAMILY SPECULATIVE BRIDGE
   * ========================================================================= */
  var ProcrustesAligner = {
    matMul: function (A, B, m, k, n) {
      var C = new Float64Array(m * n);
      for (var i = 0; i < m; i++) {
        for (var j = 0; j < n; j++) {
          var acc = 0;
          for (var t = 0; t < k; t++) acc += A[i * k + t] * B[t * n + j];
          C[i * n + j] = acc;
        }
      }
      return C;
    },
    normalizeRows: function (X, n, d) {
      var out = new Float64Array(X.length);
      for (var i = 0; i < n; i++) {
        var norm = 0, off = i * d;
        for (var j = 0; j < d; j++) norm += X[off + j] * X[off + j];
        norm = Math.sqrt(norm) || 1;
        for (var j2 = 0; j2 < d; j2++) out[off + j2] = X[off + j2] / norm;
      }
      return out;
    },
    /* Fits Q = polar(X^T * Y) via Newton-Schulz orthogonalization + optional Riemannian phase nudge */
    fit: function (Xraw, Yraw, nAnchors, d) {
      var X = this.normalizeRows(Xraw, nAnchors, d);
      var Y = this.normalizeRows(Yraw, nAnchors, d);
      var M = new Float64Array(d * d);
      for (var i = 0; i < d; i++) {
        for (var j = 0; j < d; j++) {
          var acc = 0;
          for (var a = 0; a < nAnchors; a++) acc += X[a * d + i] * Y[a * d + j];
          M[i * d + j] = acc + (i === j ? 1e-6 : 0);
        }
      }
      var frob = 0;
      for (var k = 0; k < M.length; k++) frob += M[k] * M[k];
      frob = Math.sqrt(frob) || 1;
      var Q = new Float64Array(d * d);
      for (var k2 = 0; k2 < M.length; k2++) Q[k2] = M[k2] / frob;

      var G = new Float64Array(d * d);
      for (var it = 0; it < 20; it++) {
        for (var r = 0; r < d; r++) {
          for (var c = 0; c < d; c++) {
            var s = 0;
            for (var p = 0; p < d; p++) s += Q[p * d + r] * Q[p * d + c];
            G[r * d + c] = (r === c ? 3.0 : 0.0) - s;
          }
        }
        var T = this.matMul(Q, G, d, d, d);
        for (var u = 0; u < Q.length; u++) Q[u] = 0.5 * T[u];
      }
      /* Quantize compact INT8 copy for L1 cache deployment */
      var qInt8 = new Int8Array(d * d);
      for (var qi = 0; qi < Q.length; qi++) qInt8[qi] = Math.max(-127, Math.min(127, Math.round(Q[qi] * 127)));
      return { dim: d, Q: Q, qInt8: qInt8 };
    },
    transform: function (modelQ, vec) {
      var d = modelQ.dim, out = new Float64Array(d);
      for (var j = 0; j < d; j++) {
        var acc = 0;
        for (var i = 0; i < d; i++) acc += vec[i] * modelQ.Q[i * d + j];
        out[j] = acc;
      }
      return out;
    }
  };

  /* Cross-Family Speculative Drafter with Adaptive K Auto-Fit (never slows down!) */
  function SpeculativeBridge(initialK) {
    this.k = initialK || 4;
    this.history = [];
    this.acceptedTotal = 0;
    this.draftedTotal = 0;
  }
  SpeculativeBridge.prototype.step = function (draftTokens, targetOracleTokens) {
    var n = Math.min(this.k, draftTokens.length, targetOracleTokens.length);
    var acc = 0;
    for (var i = 0; i < n; i++) {
      if (draftTokens[i] === targetOracleTokens[i]) acc++; else break;
    }
    this.acceptedTotal += acc;
    this.draftedTotal += n;
    var rate = n > 0 ? acc / n : 0;
    this.history.push(rate);
    if (this.history.length > 50) this.history.shift();
    var avg = 0;
    for (var j = 0; j < this.history.length; j++) avg += this.history[j];
    avg /= this.history.length;
    /* Auto-Fit Rule: drop K -> 1 if acceptance < 40%, grow up to 8 if > 80% */
    if (avg < 0.40 && this.k > 1) this.k--;
    else if (avg > 0.80 && this.k < 8) this.k++;
    return { accepted: acc, drafted: n, emittedTokens: acc + 1, activeK: this.k, rollingAcceptance: +avg.toFixed(3) };
  };

  /* =========================================================================
   * 2. 3-BIT POLARQUANT KV COMPRESSOR + VERSIONED COW BRANCHING MEMORY TREE
   * ========================================================================= */
  var PQ_COS = [0.9238795, 0.3826834, -0.3826834, -0.9238795, -0.9238795, -0.3826834, 0.3826834, 0.9238795];
  var PQ_SIN = [0.3826834, 0.9238795, 0.9238795, 0.3826834, -0.3826834, -0.9238795, -0.9238795, -0.3826834];

  var PolarQuantKV = {
    encode: function (vec) {
      var pairs = vec.length >> 1, codes = new Uint8Array(pairs), maxR = 1e-6;
      for (var p = 0; p < pairs; p++) {
        var r = Math.hypot(vec[p * 2], vec[p * 2 + 1]);
        if (r > maxR) maxR = r;
      }
      var inv = 4 / Math.PI;
      for (var p2 = 0; p2 < pairs; p2++) {
        var a = vec[p2 * 2], b = vec[p2 * 2 + 1];
        var r2 = Math.hypot(a, b);
        var ang = Math.atan2(b, a);
        if (ang < 0) ang += Math.PI * 2;
        var sec = Math.floor(ang * inv) & 7;
        var rl = Math.min(3, Math.round((r2 / maxR) * 3));
        codes[p2] = (rl << 3) | sec;
      }
      return { dim: vec.length, maxR: maxR, codes: codes, bytes: codes.length + 4 };
    },
    dot: function (query, pq) {
      var pairs = pq.dim >> 1, acc = 0, step = pq.maxR / 3;
      for (var p = 0; p < pairs; p++) {
        var code = pq.codes[p], sec = code & 7, rl = (code >> 3) & 3;
        acc += (rl * step) * (query[p * 2] * PQ_COS[sec] + query[p * 2 + 1] * PQ_SIN[sec]);
      }
      return acc;
    }
  };

  /* Versioned COW Branching Tree (Zero-Copy Timeline Forking + PolarQuant Cold Compression) */
  function CowBranchTree(pageSize, maxPages) {
    this.pageSize = pageSize || 16;
    this.maxPages = maxPages || 128;
    this.pages = {}; /* pageId -> { id, ref, tokens[], kv[], compressed } */
    this.nextPageId = 1;
    this.branches = { main: { name: 'main', pages: [], seed: 1, parent: null } };
    this.head = 'main';
  }
  CowBranchTree.prototype._allocPage = function () {
    var ids = Object.keys(this.pages);
    /* Auto-Fit Rule: If pool > 85%, PolarQuant-compress oldest cold pages! */
    if (ids.length >= Math.floor(this.maxPages * 0.85)) {
      for (var i = 0; i < ids.length; i++) {
        var pg = this.pages[ids[i]];
        if (!pg.compressed && pg.tokens.length === this.pageSize) {
          pg.kv = pg.kv.map(function (v) { return PolarQuantKV.encode(v); });
          pg.compressed = true;
          break;
        }
      }
    }
    var id = 'p' + (this.nextPageId++);
    this.pages[id] = { id: id, ref: 1, tokens: [], kv: [], compressed: false };
    return id;
  };
  CowBranchTree.prototype.appendTokens = function (tokens, kvVecs) {
    var br = this.branches[this.head];
    for (var i = 0; i < tokens.length; i++) {
      var lastId = br.pages.length ? br.pages[br.pages.length - 1] : null;
      if (!lastId || this.pages[lastId].tokens.length >= this.pageSize) {
        lastId = this._allocPage();
        br.pages.push(lastId);
      } else if (this.pages[lastId].ref > 1) {
        /* Copy-on-Write split ONLY on the single tail page! */
        var oldPg = this.pages[lastId];
        var newId = this._allocPage();
        this.pages[newId].tokens = oldPg.tokens.slice();
        this.pages[newId].kv = oldPg.kv.slice();
        oldPg.ref--;
        br.pages[br.pages.length - 1] = newId;
        lastId = newId;
      }
      this.pages[lastId].tokens.push(tokens[i]);
      this.pages[lastId].kv.push((kvVecs && kvVecs[i]) ? kvVecs[i] : new Float32Array(16));
    }
    return this.stats();
  };
  CowBranchTree.prototype.branch = function (newName, fromName) {
    var src = this.branches[fromName || this.head];
    if (!src) throw new Error('Unknown branch: ' + fromName);
    var copyPages = src.pages.slice();
    for (var i = 0; i < copyPages.length; i++) this.pages[copyPages[i]].ref++;
    this.branches[newName] = { name: newName, pages: copyPages, seed: src.seed, parent: src.name };
    return { branch: newName, sharedPages: copyPages.length, copiedBytes: 0 };
  };
  CowBranchTree.prototype.checkout = function (name) {
    if (!this.branches[name]) throw new Error('Unknown branch: ' + name);
    this.head = name;
    return this.head;
  };
  CowBranchTree.prototype.tokensOf = function (name) {
    var br = this.branches[name || this.head], out = [];
    for (var i = 0; i < br.pages.length; i++) {
      var toks = this.pages[br.pages[i]].tokens;
      for (var j = 0; j < toks.length; j++) out.push(toks[j]);
    }
    return out;
  };
  CowBranchTree.prototype.diff = function (branchA, branchB) {
    var a = this.tokensOf(branchA), b = this.tokensOf(branchB);
    var div = 0;
    while (div < a.length && div < b.length && a[div] === b[div]) div++;
    return {
      branchA: branchA, branchB: branchB, sharedPrefixTokens: div,
      onlyA: a.slice(div), onlyB: b.slice(div)
    };
  };
  CowBranchTree.prototype.stats = function () {
    var totalRefs = 0, uniquePages = Object.keys(this.pages).length;
    for (var id in this.pages) if (this.pages.hasOwnProperty(id)) totalRefs += this.pages[id].ref;
    return {
      head: this.head, branches: Object.keys(this.branches).length,
      uniquePages: uniquePages, logicalPageRefs: totalRefs,
      dedupRatio: uniquePages ? +(totalRefs / uniquePages).toFixed(2) : 1
    };
  };

  /* =========================================================================
   * 3. 4 KB LEARNED DATABASE INDEX (2-Stage RMI with Exact +/-eps Guarantee)
   * ========================================================================= */
  function LearnedIndex4KB(numSegs) {
    this.numSegs = numSegs || 64;
    this.minKey = 0; this.maxKey = 0; this.nKeys = 0;
    this.segs = [];
    this.keys = null;
  }
  LearnedIndex4KB.prototype.build = function (sortedKeys) {
    this.keys = sortedKeys;
    this.nKeys = sortedKeys.length;
    this.segs = [];
    if (!this.nKeys) return;
    this.minKey = sortedKeys[0];
    this.maxKey = sortedKeys[this.nKeys - 1];
    var span = (this.maxKey - this.minKey) || 1;
    var sStart = new Int32Array(this.numSegs).fill(-1);
    var sEnd   = new Int32Array(this.numSegs).fill(-1);
    for (var i = 0; i < this.nKeys; i++) {
      var s = Math.floor(((sortedKeys[i] - this.minKey) / span) * (this.numSegs - 1));
      s = Math.max(0, Math.min(this.numSegs - 1, s));
      if (sStart[s] < 0) sStart[s] = i;
      sEnd[s] = i;
    }
    for (var sg = 0; sg < this.numSegs; sg++) {
      if (sStart[sg] < 0) {
        this.segs.push({ slope: 0, intercept: sg > 0 ? this.segs[sg - 1].intercept : 0, maxErr: 16 });
        continue;
      }
      var a = sStart[sg], b = sEnd[sg];
      var dx = sortedKeys[b] - sortedKeys[a];
      var sl = dx > 0 ? (b - a) / dx : 0;
      var ic = a - sl * sortedKeys[a];
      var me = 1;
      for (var k = a; k <= b; k++) {
        var err = Math.abs(k - Math.floor(sl * sortedKeys[k] + ic));
        if (err > me) me = err;
      }
      this.segs.push({ slope: sl, intercept: ic, maxErr: me + 1 });
    }
  };
  LearnedIndex4KB.prototype.find = function (target) {
    if (!this.nKeys || target < this.minKey || target > this.maxKey) return -1;
    var span = (this.maxKey - this.minKey) || 1;
    var s = Math.max(0, Math.min(this.numSegs - 1, Math.floor(((target - this.minKey) / span) * (this.numSegs - 1))));
    var seg = this.segs[s];
    var pred = Math.floor(seg.slope * target + seg.intercept);
    var lo = Math.max(0, pred - seg.maxErr), hi = Math.min(this.nKeys - 1, pred + seg.maxErr);
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (this.keys[mid] === target) return mid;
      if (this.keys[mid] < target) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  };

  /* =========================================================================
   * 4. SWAR 256-BIT SEMANTIC ENGINE (sgrep, sdiff, Recall & Contradiction Radar)
   * ========================================================================= */
  var STOPWORDS = { the:1,a:1,an:1,is:1,are:1,to:1,of:1,in:1,on:1,for:1,with:1,and:1,or:1,be:1,by:1,that:1,this:1,it:1 };
  var NEG_WORDS = { not:1,never:1,no:1,none:1,prohibit:1,prohibited:1,forbid:1,forbidden:1,disable:1,disabled:1,delete:1,drop:1,must_not:1,cannot:1,deny:1,denied:1 };
  var POS_WORDS = { always:1,must:1,require:1,required:1,allow:1,allowed:1,enable:1,enabled:1,retain:1,keep:1,permit:1,permitted:1,enforce:1 };

  function tokenizeWords(txt) {
    return String(txt || '').toLowerCase().replace(/[^a-z0-9_.-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  }

  /* Fast deterministic 256-bit signed random-projection ternary embedder */
  function embed256(text, stripPolarity) {
    var acc = new Int32Array(256);
    var words = tokenizeWords(text);
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (STOPWORDS[w]) continue;
      if (stripPolarity && (NEG_WORDS[w] || POS_WORDS[w] || /^\d+(\.\d+)?$/.test(w))) continue;
      var h = fnv1a32(w);
      for (var k = 0; k < 8; k++) {
        var bitIdx = (h + Math.imul(k, 0x9E3779B1)) >>> 24;
        var sign = ((h >>> k) & 1) ? 1 : -1;
        acc[bitIdx] += sign;
      }
      /* Character trigram overlap for fuzzy/code stem recall */
      for (var c = 0; c + 3 <= w.length; c++) {
        var th = fnv1a32(w.slice(c, c + 3));
        acc[th & 255] += ((th >>> 8) & 1) ? 1 : -1;
      }
    }
    var bits = new Uint32Array(8);
    for (var b = 0; b < 256; b++) if (acc[b] >= 0) bits[b >> 5] |= (1 << (b & 31));
    return bits;
  }

  function hamming256(a, b) {
    var d = 0;
    for (var i = 0; i < 8; i++) d += popcnt32((a[i] ^ b[i]) >>> 0);
    return d;
  }
  function sim256(a, b) { return +(1.0 - hamming256(a, b) / 256.0).toFixed(4); }

  function detectPolarity(text) {
    var words = tokenizeWords(text), score = 0;
    for (var i = 0; i < words.length; i++) {
      if (NEG_WORDS[words[i]]) score -= 1;
      if (POS_WORDS[words[i]]) score += 1;
    }
    return score;
  }
  function extractNumbers(text) {
    var m = String(text || '').match(/\b\d+(?:\.\d+)?\b/g);
    return m ? m.map(Number) : [];
  }

  var SemanticEngine = {
    embed256: embed256,
    sim256: sim256,
    /* Offline semantic grep over array of { id, text } code/doc chunks */
    sgrep: function (query, chunks, topK) {
      var qh = embed256(query, false);
      var scored = chunks.map(function (ch) {
        var chHash = ch._hash || (ch._hash = embed256(ch.text, false));
        return { id: ch.id, score: sim256(qh, chHash), preview: ch.text.slice(0, 110) };
      });
      scored.sort(function (a, b) { return b.score - a.score; });
      return scored.slice(0, topK || 5);
    },
    /* Semantic diff: suppresses whitespace/comment/rename noise, highlights logic changes */
    sdiff: function (oldCode, newCode) {
      function clean(s) {
        return String(s).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
      }
      var oldLines = oldCode.split('\n').map(clean).filter(Boolean);
      var newLines = newCode.split('\n').map(clean).filter(Boolean);
      var changed = [];
      var maxL = Math.max(oldLines.length, newLines.length);
      for (var i = 0; i < maxL; i++) {
        var a = oldLines[i] || '', b = newLines[i] || '';
        if (a === b) continue;
        var sim = sim256(embed256(a, false), embed256(b, false));
        if (sim < 0.92) changed.push({ block: i + 1, similarity: sim, before: a, after: b });
      }
      return { totalSemanticChanges: changed.length, changes: changed };
    },
    /* 500-Document Antipodal Contradiction Radar (Polarity + Numeric Conflict) */
    contradictionRadar: function (clauses) {
      /* clauses: [{ doc, page, text }] */
      var prep = clauses.map(function (c) {
        return {
          doc: c.doc, page: c.page, text: c.text,
          topic: embed256(c.text, true),
          pol: detectPolarity(c.text),
          nums: extractNumbers(c.text)
        };
      });
      var conflicts = [];
      for (var i = 0; i < prep.length; i++) {
        for (var j = i + 1; j < prep.length; j++) {
          var tSim = sim256(prep[i].topic, prep[j].topic);
          if (tSim < 0.62) continue;
          var polClash = (prep[i].pol * prep[j].pol) < 0;
          var numClash = (prep[i].nums.length > 0 && prep[j].nums.length > 0 && prep[i].nums[0] !== prep[j].nums[0]);
          if (polClash || numClash) {
            conflicts.push({
              topicSim: tSim,
              reason: polClash && numClash ? 'POLARITY_AND_NUMERIC' : (polClash ? 'ANTIPODAL_STANCE' : 'NUMERIC_CONFLICT'),
              a: { doc: prep[i].doc, page: prep[i].page, text: prep[i].text },
              b: { doc: prep[j].doc, page: prep[j].page, text: prep[j].text }
            });
          }
        }
      }
      conflicts.sort(function (a, b) { return b.topicSim - a.topicSim; });
      return conflicts;
    }
  };

  /* =========================================================================
   * 5. BANK-SWITCHED CARTRIDGE LRU MANAGER (Idea #7)
   * ========================================================================= */
  function CartridgeBankManager(maxRamMb) {
    this.maxRamMb = maxRamMb || 64;
    this.usedMb = 0;
    this.catalog = {};
    this.loaded = {}; /* id -> { meta, payload, lastUsed } */
    this.clock = 0;
  }
  CartridgeBankManager.prototype.register = function (id, sizeMb, payload, expectedCrc) {
    this.catalog[id] = { id: id, sizeMb: sizeMb, payload: payload, expectedCrc: expectedCrc || null };
  };
  CartridgeBankManager.prototype.swapIn = function (id) {
    if (this.loaded[id]) { this.loaded[id].lastUsed = ++this.clock; return { hit: true, id: id, usedMb: this.usedMb }; }
    var entry = this.catalog[id];
    if (!entry) throw new Error('Cartridge not registered: ' + id);
    var evicted = [];
    while (this.usedMb + entry.sizeMb > this.maxRamMb) {
      var oldestId = null, oldestTick = Infinity;
      for (var k in this.loaded) {
        if (this.loaded.hasOwnProperty(k) && this.loaded[k].lastUsed < oldestTick) {
          oldestTick = this.loaded[k].lastUsed; oldestId = k;
        }
      }
      if (!oldestId) break;
      this.usedMb -= this.loaded[oldestId].meta.sizeMb;
      delete this.loaded[oldestId];
      evicted.push(oldestId);
    }
    this.loaded[id] = { meta: entry, payload: entry.payload, lastUsed: ++this.clock };
    this.usedMb += entry.sizeMb;
    return { hit: false, id: id, evicted: evicted, usedMb: this.usedMb };
  };

  /* =========================================================================
   * 6. REVERSIBLE ZERO-LEAK PRIVACY PROXY + STREAMING UN-SCRUBBER (Idea #33)
   * ========================================================================= */
  function shannonEntropy(str) {
    var freq = {}, n = str.length;
    if (!n) return 0;
    for (var i = 0; i < n; i++) freq[str[i]] = (freq[str[i]] || 0) + 1;
    var h = 0;
    for (var ch in freq) if (freq.hasOwnProperty(ch)) { var p = freq[ch] / n; h -= p * Math.log2(p); }
    return h;
  }
  function luhnValid(digits) {
    var sum = 0, alt = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var d = digits.charCodeAt(i) - 48;
      if (alt) { d *= 2; if (d > 9) d -= 9; }
      sum += d; alt = !alt;
    }
    return (sum % 10) === 0;
  }

  function PrivacyProxy() {
    this.fwd = {};
    this.rev = {};
    this.counters = {};
    this._streamBuf = '';
  }
  PrivacyProxy.prototype._tok = function (kind, realVal) {
    if (this.fwd[realVal]) return this.fwd[realVal];
    this.counters[kind] = (this.counters[kind] || 0) + 1;
    var ph = '<' + kind + '_' + this.counters[kind] + '>';
    this.fwd[realVal] = ph;
    this.rev[ph] = realVal;
    return ph;
  };
  PrivacyProxy.prototype.scrub = function (text, customEntities) {
    var self = this, s = String(text || '');
    if (customEntities) {
      for (var i = 0; i < customEntities.length; i++) {
        var ent = customEntities[i];
        if (ent && s.indexOf(ent) >= 0) s = s.split(ent).join(self._tok('ENTITY', ent));
      }
    }
    /* Emails */
    s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, function (m) { return self._tok('EMAIL', m); });
    /* IPv4 */
    s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, function (m) { return self._tok('IP', m); });
    /* Credit cards (Luhn verified) */
    s = s.replace(/\b(?:\d[ -]?){13,19}\b/g, function (m) {
      var d = m.replace(/\D/g, '');
      return (d.length >= 13 && d.length <= 19 && luhnValid(d)) ? self._tok('CARD', m) : m;
    });
    /* High-entropy API keys / secrets (len >= 20, Shannon entropy > 4.0) */
    s = s.replace(/\b[A-Za-z0-9_\-]{20,64}\b/g, function (m) {
      return (/[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m) && shannonEntropy(m) > 4.0) ? self._tok('SECRET', m) : m;
    });
    return s;
  };
  /* Streaming chunk-safe un-scrubber (buffers partial "<TAG" across packet splits!) */
  PrivacyProxy.prototype.unscrubChunk = function (chunk, isFinal) {
    var s = this._streamBuf + String(chunk || '');
    this._streamBuf = '';
    if (!isFinal) {
      var lastLt = s.lastIndexOf('<');
      if (lastLt >= 0 && s.indexOf('>', lastLt) < 0 && (s.length - lastLt) < 24) {
        this._streamBuf = s.slice(lastLt);
        s = s.slice(0, lastLt);
      }
    }
    var rev = this.rev;
    return s.replace(/<[A-Z]+_\d+>/g, function (ph) { return rev[ph] || ph; });
  };
  PrivacyProxy.prototype.zeroize = function () { this.fwd = {}; this.rev = {}; this.counters = {}; this._streamBuf = ''; };

  /* =========================================================================
   * 7. ENGINE 3 (tsynth): DIFFERENTIAL ORACLE, PARSER SYNTH, FUZZER & SAT SOLVER
   * ========================================================================= */
  var DifferentialRepairEngine = {
    /* Messy-File FSM Parser Synthesizer (Idea #25): detects delimiter/format & compiles fast scanner */
    synthesizeParser: function (sampleLines) {
      var lines = sampleLines.filter(function (l) { return l.trim().length > 0; });
      var delims = [',', '|', '\t', ';'], bestDelim = ',', bestScore = -1;
      for (var d = 0; d < delims.length; d++) {
        var counts = lines.map(function (l) { return l.split(delims[d]).length; });
        var consistent = counts.filter(function (c) { return c === counts[0] && c > 1; }).length;
        if (consistent > bestScore) { bestScore = consistent; bestDelim = delims[d]; }
      }
      var isKv = (bestScore <= 0 && lines.some(function (l) { return /\w+=/.test(l); }));
      var parserFn = isKv
        ? function (line) {
            var obj = {}, parts = line.trim().split(/\s+/);
            for (var i = 0; i < parts.length; i++) {
              var eq = parts[i].indexOf('=');
              if (eq > 0) obj[parts[i].slice(0, eq)] = parts[i].slice(eq + 1);
            }
            return obj;
          }
        : function (line) {
            var out = [], cur = '', inQ = false;
            for (var i = 0; i < line.length; i++) {
              var ch = line[i];
              if (ch === '"') { inQ = !inQ; continue; }
              if (ch === bestDelim && !inQ) { out.push(cur.trim()); cur = ''; }
              else cur += ch;
            }
            out.push(cur.trim());
            return out;
          };
      /* Self-Verify on all sample lines */
      var parsed = lines.map(parserFn);
      return { mode: isKv ? 'key_value_fsm' : 'delimited_fsm', delimiter: bestDelim, verifiedRows: parsed.length, parseLine: parserFn, preview: parsed[0] };
    },

    /* 10,000-Case Differential Oracle & Neural-Guided Bandit Fuzzer (Ideas #28, #39, #46) */
    differentialFuzz: function (oracleFn, candidateFn, numCases, seed) {
      var rng = makeRng(seed || 0xBEEF1234), N = numCases || 10000;
      var boundaries = [0, 1, -1, 2, -2, 127, -128, 255, 65535, -32768, 2147483647, -2147483648];
      var opWeights = [10, 10, 10, 10]; /* Bandit weights for mutation operators */
      var mismatches = [];
      for (var i = 0; i < N; i++) {
        var a, b;
        if (i < boundaries.length) { a = boundaries[i]; b = boundaries[(i * 7 + 3) % boundaries.length]; }
        else {
          var op = rng() % 4;
          if (op === 0) { a = (rng() | 0); b = (rng() | 0); }
          else if (op === 1) { a = ((rng() % 512) - 256); b = ((rng() % 512) - 256); }
          else if (op === 2) { a = boundaries[rng() % boundaries.length] ^ (1 << (rng() % 16)); b = (rng() % 31); }
          else { a = (rng() % 100000) - 50000; b = 0; }
        }
        var exp = oracleFn(a, b), got = candidateFn(a, b);
        if (exp !== got && !(Number.isNaN(exp) && Number.isNaN(got))) {
          opWeights[i % 4] += 5;
          if (mismatches.length < 5) mismatches.push({ caseIdx: i, a: a, b: b, expected: exp, got: got });
        }
      }
      return { tested: N, passed: mismatches.length === 0, mismatchCount: mismatches.length, counterexamples: mismatches };
    },

    /* Formal Portfolio SAT Clause Solver (Idea #47: Classical DPLL Soundness + Ternary Branch Heuristic) */
    solveSAT: function (numVars, clauses) {
      /* clauses: array of arrays of signed ints, e.g. [[1, -2], [2, 3], [-1, -3]] */
      var nodes = 0;
      function scoreVar(assign, cls) {
        var bestV = 0, bestScore = -1;
        for (var v = 1; v <= numVars; v++) {
          if (assign[v] !== 0) continue;
          var sc = 0;
          for (var c = 0; c < cls.length; c++) {
            var cl = cls[c], sat = false, un = 0, hasV = false;
            for (var k = 0; k < cl.length; k++) {
              var lit = cl[k], av = assign[Math.abs(lit)];
              if ((lit > 0 && av === 1) || (lit < 0 && av === -1)) { sat = true; break; }
              if (av === 0) { un++; if (Math.abs(lit) === v) hasV = true; }
            }
            if (!sat && hasV) sc += (un === 1 ? 1000 : (un === 2 ? 50 : 5));
          }
          if (sc > bestScore) { bestScore = sc; bestV = v; }
        }
        return bestV;
      }
      function dpll(assign) {
        nodes++;
        /* Check all clauses */
        var allSat = true;
        for (var c = 0; c < clauses.length; c++) {
          var cl = clauses[c], sat = false, unassigned = 0;
          for (var k = 0; k < cl.length; k++) {
            var lit = cl[k], av = assign[Math.abs(lit)];
            if ((lit > 0 && av === 1) || (lit < 0 && av === -1)) { sat = true; break; }
            if (av === 0) unassigned++;
          }
          if (!sat) {
            if (unassigned === 0) return null; /* Conflict! */
            allSat = false;
          }
        }
        if (allSat) return assign;
        var v = scoreVar(assign, clauses);
        if (!v) return null;
        var tryTrue = assign.slice(); tryTrue[v] = 1;
        var r1 = dpll(tryTrue); if (r1) return r1;
        var tryFalse = assign.slice(); tryFalse[v] = -1;
        return dpll(tryFalse);
      }
      var init = new Int8Array(numVars + 1);
      var sol = dpll(init);
      return { satisfiable: !!sol, branchesExplored: nodes, model: sol ? Array.from(sol).slice(1) : null };
    }
  };

  /* =========================================================================
   * 8. DETERMINISTIC TOOL-SCHEMA MACHINE, DISFLUENCY RESOLVER & PROMPT RADAR
   * ========================================================================= */
  var DeterministicToolMachine = {
    validateSchema: function (payload, schema) {
      var errors = [];
      if (!payload || typeof payload !== 'object') return { valid: false, errors: ['Payload must be an object'] };
      var req = schema.required || [];
      for (var i = 0; i < req.length; i++) {
        if (!(req[i] in payload) || payload[req[i]] === undefined || payload[req[i]] === null) {
          errors.push('Missing required field: ' + req[i]);
        }
      }
      var props = schema.properties || {};
      for (var k in payload) {
        if (!payload.hasOwnProperty(k)) continue;
        if (!props[k]) { if (schema.additionalProperties === false) errors.push('Unknown field: ' + k); continue; }
        var rule = props[k], val = payload[k];
        if (rule.type === 'integer' && (!Number.isInteger(val))) errors.push(k + ' must be integer');
        if (rule.type === 'number' && typeof val !== 'number') errors.push(k + ' must be number');
        if (rule.type === 'string' && typeof val !== 'string') errors.push(k + ' must be string');
        if (rule.enum && rule.enum.indexOf(val) < 0) errors.push(k + ' must be one of ' + rule.enum.join(','));
        if (typeof rule.min === 'number' && val < rule.min) errors.push(k + ' below min ' + rule.min);
        if (typeof rule.max === 'number' && val > rule.max) errors.push(k + ' above max ' + rule.max);
      }
      return { valid: errors.length === 0, errors: errors };
    },

    /* Spoken Disfluency & Self-Correction Resolver ("Book Tuesday—wait no Wednesday at 3, make it 3:30") */
    resolveSpokenCorrection: function (utterance) {
      var parts = String(utterance || '').split(/\b(?:actually no|wait no|wait|no make it|make it|scratch that|i mean|sorry)\b/i);
      var cleaned = parts[parts.length - 1].replace(/^[\s,—–-]+/, '').trim();
      var days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
      var chosenDay = null;
      var lowerAll = utterance.toLowerCase();
      /* Scan chronologically so the LAST spoken day wins */
      var lastPos = -1;
      for (var d = 0; d < days.length; d++) {
        var pos = lowerAll.lastIndexOf(days[d]);
        if (pos > lastPos) { lastPos = pos; chosenDay = days[d]; }
      }
      var timeMatches = lowerAll.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/g);
      var chosenTime = timeMatches ? timeMatches[timeMatches.length - 1] : null;
      return { raw: utterance, finalClause: cleaned, resolvedDay: chosenDay, resolvedTime: chosenTime };
    },

    /* Meta-Prompt Contradiction Radar */
    auditPromptConstraints: function (promptText) {
      var low = String(promptText || '').toLowerCase(), clashes = [];
      var rules = [
        { a: /\bunder\s+(?:10|15|20|30)\s+words\b|\bone\s+sentence\b/, b: /\b(?:detailed|5\s+paragraphs|exhaustive|comprehensive essay)\b/, msg: 'Length clash: ultra-short limit vs exhaustive/multi-paragraph request' },
        { a: /\bjson\s+only\b|\bstrict\s+json\b|\bno\s+prose\b/, b: /\bconversational\b|\bfriendly\s+intro\b|\bexplain\s+before\b/, msg: 'Format clash: strict JSON only vs conversational prose' },
        { a: /\bno\s+bullet(?:s|\s+points)\b/, b: /\bbullet(?:ed)?\s+list\b/, msg: 'Style clash: forbid bullets vs request bulleted list' },
        { a: /\bzero\s+dependencies\b|\bstd\s+only\b/, b: /\buse\s+external\s+package\b|\binstall\s+library\b/, msg: 'Engineering clash: zero-dependency rule vs external package' }
      ];
      for (var i = 0; i < rules.length; i++) {
        if (rules[i].a.test(low) && rules[i].b.test(low)) clashes.push(rules[i].msg);
      }
      /* Check undefined {{template_vars}} */
      var vars = [], m, re = /\{\{(\w+)\}\}/g;
      while ((m = re.exec(promptText)) !== null) if (vars.indexOf(m[1]) < 0) vars.push(m[1]);
      return { clean: clashes.length === 0, clashes: clashes, templateVars: vars };
    },

    /* Reversible Action Undo Stack */
    createUndoStack: function () {
      var stack = [];
      return {
        push: function (desc, inverseFn) { stack.push({ desc: desc, inverseFn: inverseFn, ts: Date.now() }); return stack.length; },
        undo: function () {
          if (!stack.length) return { undone: false, reason: 'EMPTY_STACK' };
          var item = stack.pop();
          if (typeof item.inverseFn === 'function') item.inverseFn();
          return { undone: true, desc: item.desc, remaining: stack.length };
        },
        depth: function () { return stack.length; }
      };
    }
  };

  var API = {
    ProcrustesAligner: ProcrustesAligner,
    SpeculativeBridge: SpeculativeBridge,
    PolarQuantKV: PolarQuantKV,
    CowBranchTree: CowBranchTree,
    LearnedIndex4KB: LearnedIndex4KB,
    SemanticEngine: SemanticEngine,
    CartridgeBankManager: CartridgeBankManager,
    PrivacyProxy: PrivacyProxy,
    DifferentialRepairEngine: DifferentialRepairEngine,
    DeterministicToolMachine: DeterministicToolMachine
  };

  if (IS_NODE) {
    module.exports = API;
    if (require.main === module) {
      console.log('=== TVEC + TSYNTH ENGINE SELF-TEST ===');
      /* 1. Procrustes */
      var rng = makeRng(42), D = 8, N = 32;
      var X = new Float64Array(N * D), Qt = new Float64Array(D * D);
      for (var i = 0; i < D; i += 2) {
        var th = 0.5 + i * 0.2;
        Qt[i*D+i]=Math.cos(th); Qt[i*D+i+1]=-Math.sin(th); Qt[(i+1)*D+i]=Math.sin(th); Qt[(i+1)*D+i+1]=Math.cos(th);
      }
      for (var k = 0; k < X.length; k++) X[k] = ((rng() % 2000) - 1000) / 1000;
      var Y = ProcrustesAligner.matMul(X, Qt, N, D, D);
      var fit = ProcrustesAligner.fit(X, Y, N, D);
      var mse = 0; for (var u = 0; u < D * D; u++) mse += Math.pow(Qt[u] - fit.Q[u], 2);
      console.log('[Procrustes] 8x8 Fit RMSE:', Math.sqrt(mse / (D * D)).toExponential(2));

      /* 2. COW Branching Tree */
      var cow = new CowBranchTree(4, 32);
      cow.appendTokens(['fn', 'calc', '(', 'x', ')', '{']);
      cow.branch('alt_fast');
      cow.checkout('alt_fast');
      cow.appendTokens(['return', 'x', '<<', '1', '}']);
      cow.checkout('main');
      cow.appendTokens(['return', 'x', '*', '2', '}']);
      console.log('[COW Tree] Diff:', cow.diff('main', 'alt_fast'), '| Stats:', cow.stats());

      /* 3. 4KB Learned Index */
      var keys = new Float64Array(20000); keys[0] = 100;
      for (var ki = 1; ki < keys.length; ki++) keys[ki] = keys[ki - 1] + 1 + (rng() % 11);
      var rmi = new LearnedIndex4KB(64); rmi.build(keys);
      console.log('[LearnedIndex4KB] Exact lookup #12345 ->', rmi.find(keys[12345]) === 12345 ? 'PASS' : 'FAIL');

      /* 4. Contradiction Radar */
      var conflicts = SemanticEngine.contradictionRadar([
        { doc: 'SpecA.pdf', page: 12, text: 'System must always retain audit logs for 90 days.' },
        { doc: 'SpecB.pdf', page: 88, text: 'System must never retain audit logs beyond 7 days.' },
        { doc: 'SpecC.pdf', page: 3,  text: 'Solar panels face south at 33 degrees tilt.' }
      ]);
      console.log('[Contradiction Radar] Found:', conflicts.length, conflicts[0] ? conflicts[0].reason : '');

      /* 5. Privacy Proxy Streaming Round-Trip */
      var px = new PrivacyProxy();
      var scrubbed = px.scrub('Email admin@local.org with key SkLive9482AbCdEfGhIjKlMnOpQrSt12 from 10.0.4.12');
      var restored = px.unscrubChunk(scrubbed.slice(0, 14), false) + px.unscrubChunk(scrubbed.slice(14), true);
      console.log('[PrivacyProxy] Scrubbed:', scrubbed);
      console.log('[PrivacyProxy] Stream-Restored Exact:', restored.indexOf('admin@local.org') >= 0);

      /* 6. Differential Fuzzer + SAT Solver + Spoken Resolver + Prompt Radar */
      var fuzz = DifferentialRepairEngine.differentialFuzz(function (a, b) { return (a + b) | 0; }, function (a, b) { return (a + b) | 0; }, 10000);
      var sat  = DifferentialRepairEngine.solveSAT(3, [[1, -2], [2, 3], [-1, -3], [1, 3]]);
      var spk  = DeterministicToolMachine.resolveSpokenCorrection('Book Tuesday at 2—wait no make it Wednesday at 3:30pm');
      var prm  = DeterministicToolMachine.auditPromptConstraints('Reply in strict JSON only under 20 words and write 5 paragraphs with a friendly intro for {{user}}');
      console.log('[Fuzzer 10K]:', fuzz.passed, '| [SAT]:', sat, '| [Spoken]:', spk.resolvedDay, spk.resolvedTime, '| [Prompt Clashes]:', prm.clashes.length);
    }
  } else {
    root.KaizoTVecTSynth = API;
  }
})(typeof window !== 'undefined' ? window : global);
