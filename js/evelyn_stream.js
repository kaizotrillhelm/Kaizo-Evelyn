/* evelyn_stream.js - layer-streaming TNY2 for Evelyn: one layer in memory at a time.

   Inspired by AirLLM (https://github.com/lyogavin/airllm, Apache-2.0), which runs a large
   model on a small GPU by loading one layer at a time, running it, and dropping it. Evelyn's
   version does the same for the TNY2 weight file, on any machine with too little memory for
   the whole file. No AirLLM code or Python is used; this is a clean ES5 implementation.

   What is here (all of it plain ES5, no dependencies; browser, Web Worker and Node):
     - layerAt(l): one accessor for a layer, from three sources:
         resident  (all layers parsed up front, the classic way),
         slice     (parsed from the file buffer when asked, then dropped: zero-copy row views),
         prefetch  (an asynchronous fetcher, such as IndexedDB or a file read, asked for layer
                    l+1 while layer l computes)
     - zero-copy row views: a weight row is an Int8Array view into the source buffer
     - layer-order prefill: the whole prompt goes through layer 0, then layer 1, ... so a layer
       is loaded once per prompt and once per generated letter, not once per prompt letter
     - SovereignManifest: a CRC32 for the header, the embedding tables, every layer and the final
       gains, so a damaged or truncated layer is found before it is used
     - honest numbers: layersLoaded, bytesRead and lettersPerSec are counted, not estimated
     - OffsetShelfStore: the search index stays in memory, the full text stays in a blob or a file
       and is read by byte offset when it is needed

   The output is identical to Evelyn.Tiny2Model (js/evelyn_core.js) for the same weights; the
   tests compare the text and every byte of the KV cache. */
(function (root) {
  "use strict";

  var VOCAB = 97;
  var CTX = 128;

  /* ======================================================================
     1. CRC32 (IEEE 802.3) AND THE SOVEREIGN MANIFEST
     ====================================================================== */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8, offset, length) {
    var start = offset || 0;
    var end = start + (length !== undefined ? length : (u8.length - start));
    var c = 0xFFFFFFFF;
    for (var i = start; i < end; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function tableBytes(rows, cols) { return rows * (4 + cols); }
  function layerBytes(D, HID) {
    return D * 4 + 4 * tableBytes(D, D) + D * 4 + tableBytes(HID, D) + tableBytes(D, HID);
  }

  /* Reads the header and works out where every part of the file is. Throws on a short,
     foreign or truncated buffer. */
  function parseHeaderAndOffsets(buf) {
    if (!buf || buf.byteLength < 12) throw new Error("TNY2 buffer too short for header.");
    var v = new DataView(buf);
    var magic = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    if (magic !== "TNY2") throw new Error("Not a TNY2 binary file.");
    var D = v.getUint16(4, true), L = v.getUint16(6, true);
    var H = v.getUint16(8, true), HID = v.getUint16(10, true);
    if (D < 1 || D > 512 || L < 1 || L > 16 || H < 1 || D % H !== 0 || HID < 1 || HID > 2048) {
      throw new Error("TNY2 header out of range.");
    }
    var embOff = 12, embLen = tableBytes(VOCAB, D);
    var posOff = embOff + embLen, posLen = tableBytes(CTX, D);
    var layerLen = layerBytes(D, HID);
    var layers = [], cur = posOff + posLen;
    for (var l = 0; l < L; l++) { layers.push({ index: l, offset: cur, length: layerLen }); cur += layerLen; }
    var gfOff = cur, gfLen = D * 4, total = gfOff + gfLen;
    if (buf.byteLength < total) throw new Error("TNY2 truncated: expected " + total + " bytes, got " + buf.byteLength);
    return {
      D: D, L: L, H: H, HD: (D / H) | 0, HID: HID,
      embOff: embOff, embLen: embLen, posOff: posOff, posLen: posLen,
      layers: layers, layerLen: layerLen, gfOff: gfOff, gfLen: gfLen, totalBytes: total
    };
  }

  /* CRC32 pins for the header, the two lookup tables, each layer and the final gains. */
  function buildSovereignManifest(buf) {
    var meta = parseHeaderAndOffsets(buf);
    var u8 = new Uint8Array(buf), list = [];
    for (var l = 0; l < meta.L; l++) {
      var lr = meta.layers[l];
      list.push({ index: l, offset: lr.offset, length: lr.length, crc32: crc32(u8, lr.offset, lr.length) });
    }
    return {
      magic: "TNY2", D: meta.D, L: meta.L, H: meta.H, HID: meta.HID, totalBytes: meta.totalBytes,
      headerCrc32: crc32(u8, 0, 12),
      embPosCrc32: crc32(u8, meta.embOff, meta.embLen + meta.posLen),
      gfCrc32: crc32(u8, meta.gfOff, meta.gfLen),
      layers: list
    };
  }

  /* ======================================================================
     2. ZERO-COPY TABLES AND LAYERS
     ====================================================================== */
  /* A table is ONE Int8Array view over the file bytes (no weight byte is copied and no view is made
     per row). A row starts at r * stride; its first 4 bytes are the row's scale, which is also read
     into the scale array, and the weights follow. rowView(t, r) makes a view of one row when a
     caller wants one. */
  function readTableView(buf, o, rows, cols) {
    var view = new DataView(buf), stride = 4 + cols, start = o.p;
    var scale = new Float32Array(rows);
    for (var r = 0; r < rows; r++) {
      scale[r] = view.getFloat32(start + r * stride, true);
    }
    o.p = start + rows * stride;
    return { scale: scale, bytes: new Int8Array(buf, start, rows * stride), stride: stride, rows: rows, cols: cols };
  }

  function rowView(t, r) { return new Int8Array(t.bytes.buffer, t.bytes.byteOffset + r * t.stride + 4, t.cols); }

  function readGains(buf, o, n) {
    var view = new DataView(buf), g = new Float32Array(n);
    for (var i = 0; i < n; i++) { g[i] = view.getFloat32(o.p, true); o.p += 4; }
    return g;
  }

  /* expectedCrc (optional) is checked over the whole layer before any of it is used */
  function parseLayerSlice(buf, byteOffset, D, HID, expectedCrc) {
    var start = byteOffset || 0, len = layerBytes(D, HID);
    if (buf.byteLength - start < len) throw new Error("Incomplete layer shard (expected " + len + " bytes).");
    if (expectedCrc !== undefined && expectedCrc !== null) {
      var actual = crc32(new Uint8Array(buf), start, len);
      if (actual !== expectedCrc) {
        throw new Error("Layer shard CRC32 mismatch: expected 0x" + expectedCrc.toString(16) + ", got 0x" + actual.toString(16));
      }
    }
    var o = { p: start };
    return {
      g1: readGains(buf, o, D),
      wq: readTableView(buf, o, D, D), wk: readTableView(buf, o, D, D),
      wv: readTableView(buf, o, D, D), wo: readTableView(buf, o, D, D),
      g2: readGains(buf, o, D),
      f1: readTableView(buf, o, HID, D), f2: readTableView(buf, o, D, HID)
    };
  }

  /* Cuts a TNY2 buffer into the base part (header, tokens, positions), one shard per layer,
     and the final gains, plus the manifest. This is how a file would be stored as separate
     records in IndexedDB or as separate files on a disk. */
  function splitTny2Shards(buf) {
    var manifest = buildSovereignManifest(buf), meta = parseHeaderAndOffsets(buf), shards = [];
    for (var l = 0; l < meta.L; l++) {
      var lr = meta.layers[l];
      shards.push(buf.slice(lr.offset, lr.offset + lr.length));
    }
    return {
      manifest: manifest,
      baseSlice: buf.slice(0, meta.posOff + meta.posLen),
      gfSlice: buf.slice(meta.gfOff, meta.gfOff + meta.gfLen),
      shards: shards
    };
  }

  /* ======================================================================
     3. LAYER SOURCES
     ====================================================================== */
  function ResidentSource(buf, meta, manifest) {
    this.mode = "resident";
    this.layers = new Array(meta.L);
    for (var l = 0; l < meta.L; l++) {
      var lr = meta.layers[l];
      this.layers[l] = parseLayerSlice(buf, lr.offset, meta.D, meta.HID, manifest ? manifest.layers[l].crc32 : null);
    }
  }
  ResidentSource.prototype.layerAt = function (l, stats) {
    if (stats) stats.residentHits++;
    return this.layers[l];
  };

  /* The bytes of a slice source are one buffer that stays in memory, so a layer is checked against its
     CRC32 the first time it is used and not again (a layer is parsed once for every letter written,
     and the check reads all of it). Set verifyEvery to true to check at every use.
     Optional BoundedLayerCache keeps parsed layers when budget admits them (legacy drop-after-use when cache is null). */
  function SliceStreamSource(buf, meta, manifest, opts) {
    opts = opts || {};
    this.mode = "slice";
    this.buf = buf; this.meta = meta; this.manifest = manifest || null;
    this.verifyEvery = false;
    this.verified = [];
    this.cache = opts.cache || null;
  }
  SliceStreamSource.prototype.layerAt = function (l, stats) {
    if (this.cache) {
      var hit = this.cache.get(String(l));
      if (hit) { if (stats) stats.cacheHits = (stats.cacheHits || 0) + 1; return hit; }
    }
    var lr = this.meta.layers[l];
    var crc = null;
    if (this.manifest && (this.verifyEvery || !this.verified[l])) crc = this.manifest.layers[l].crc32;
    var layer = parseLayerSlice(this.buf, lr.offset, this.meta.D, this.meta.HID, crc);
    if (crc !== null) this.verified[l] = true;
    if (stats) { stats.layersLoaded++; stats.bytesRead += lr.length; }
    if (this.cache) this.cache.put(String(l), layer, lr.length);
    return layer;
  };

  /* ======================================================================
     3b. BUDGETED LAYER CACHE (LRU default, opt-in ClassLRU) + ATET TRACE
     Written fresh from Atomic Engine cache / ATET algorithms (MIT).
     ====================================================================== */
  var isNodeStream = (typeof module !== "undefined" && typeof require === "function");
  var MB = null;
  try { MB = isNodeStream ? require("./evelyn_memory_budget.js") : root.EvelynMemoryBudget; } catch (eMb) { MB = null; }

  /* ClassLRU: 128-token decayed frequency, 8 classes; victim = oldest unpinned maximizing age / 2^class.
     Metadata bytes are accounted in the ledger under category "cache_meta". */
  function BoundedLayerCache(opts) {
    opts = opts || {};
    this.policy = opts.policy === "classlru" ? "classlru" : "lru";
    this.budgetBytes = opts.budgetBytes || 0;
    this.ledger = opts.ledger || null;
    this.entries = Object.create(null);   /* key -> { key, payload, bytes, ticket, class, freq, lastTick, pinned } */
    this.order = [];                      /* LRU order: oldest at front */
    this.tick = 0;
    this.metaTicket = null;
    this.metaBytes = 64;                  /* fixed metadata overhead accounted once */
    this.stats = { hits: 0, misses: 0, evictions: 0, admits: 0, rejects: 0 };
    this.trace = opts.trace || null;
    /* Session-hot keys stay resident: lookahead of cold shards cannot evict them. */
    this.sessionHot = Object.create(null);
    if (this.ledger) this.metaTicket = this.ledger.reserve("cache_meta", this.metaBytes, "cache");
  }

  BoundedLayerCache.prototype._freqClass = function (e) {
    var f = e.freq || 0, c = 0;
    while (c < 7 && f >= (1 << c)) c++;
    return c;
  };

  BoundedLayerCache.prototype._touch = function (e) {
    this.tick++;
    e.lastTick = this.tick;
    /* Decayed frequency: half every 128 ticks of age since last, then +1. */
    var age = Math.max(0, this.tick - (e.prevTick || this.tick));
    var halves = (age / 128) | 0;
    e.freq = ((e.freq || 0) >>> halves) + 1;
    e.prevTick = this.tick;
    e.class = this._freqClass(e);
    var i = this.order.indexOf(e.key);
    if (i >= 0) this.order.splice(i, 1);
    this.order.push(e.key);
  };

  BoundedLayerCache.prototype._usedBytes = function () {
    var sum = this.metaBytes, k;
    for (k in this.entries) sum += this.entries[k].bytes;
    return sum;
  };

  BoundedLayerCache.prototype._pickVictim = function () {
    var i, key, e, best = null, bestScore = -1, age, score;
    for (i = 0; i < this.order.length; i++) {
      key = this.order[i];
      e = this.entries[key];
      if (!e || e.pinned || this.sessionHot[key]) continue;
      if (this.policy === "lru") return key;
      age = Math.max(1, this.tick - e.lastTick);
      score = age / Math.pow(2, e.class || 0);
      if (score > bestScore) { bestScore = score; best = key; }
    }
    return best;
  };

  BoundedLayerCache.prototype._evictOne = function () {
    var victim = this._pickVictim();
    if (victim === null) return false;
    var e = this.entries[victim];
    if (e.ticket !== null && this.ledger) this.ledger.release(e.ticket);
    delete this.entries[victim];
    var i = this.order.indexOf(victim);
    if (i >= 0) this.order.splice(i, 1);
    this.stats.evictions++;
    if (this.trace) this.trace.emit("evict", { key: victim, bytes: e.bytes });
    return true;
  };

  BoundedLayerCache.prototype.pin = function (key) {
    if (this.entries[key]) this.entries[key].pinned = true;
  };
  BoundedLayerCache.prototype.unpin = function (key) {
    if (this.entries[key]) this.entries[key].pinned = false;
  };

  /* Mark keys as session-hot (expert keep). Survives unpin of transient pins. */
  BoundedLayerCache.prototype.pinSession = function (keys) {
    var i, k, list = Array.isArray(keys) ? keys : [keys];
    for (i = 0; i < list.length; i++) {
      k = String(list[i]);
      this.sessionHot[k] = true;
      if (this.entries[k]) this.entries[k].pinned = true;
    }
  };
  BoundedLayerCache.prototype.unpinSession = function (keys) {
    var i, k, list = Array.isArray(keys) ? keys : [keys];
    for (i = 0; i < list.length; i++) {
      k = String(list[i]);
      delete this.sessionHot[k];
      if (this.entries[k]) this.entries[k].pinned = false;
    }
  };
  BoundedLayerCache.prototype.clearSessionHot = function () {
    var k;
    for (k in this.sessionHot) {
      if (this.entries[k]) this.entries[k].pinned = false;
      delete this.sessionHot[k];
    }
  };
  BoundedLayerCache.prototype.isSessionHot = function (key) {
    return !!this.sessionHot[String(key)];
  };

  BoundedLayerCache.prototype.get = function (key) {
    var e = this.entries[key];
    if (!e) {
      this.stats.misses++;
      if (this.trace) this.trace.emit("miss", { key: key });
      return null;
    }
    this.stats.hits++;
    this._touch(e);
    if (this.trace) this.trace.emit("hit", { key: key, bytes: e.bytes, class: e.class });
    return e.payload;
  };

  BoundedLayerCache.prototype.put = function (key, payload, bytes) {
    bytes = Math.max(0, bytes | 0);
    if (this.entries[key]) {
      this._touch(this.entries[key]);
      this.entries[key].payload = payload;
      return true;
    }
    /* Admit only if budget allows (evict unpinned first). */
    while (this.budgetBytes > 0 && this._usedBytes() + bytes > this.budgetBytes) {
      if (!this._evictOne()) break;
    }
    if (this.budgetBytes > 0 && this._usedBytes() + bytes > this.budgetBytes) {
      this.stats.rejects++;
      if (this.trace) this.trace.emit("reject", { key: key, bytes: bytes, available: this.budgetBytes - this._usedBytes() });
      return false;
    }
    var ticket = null;
    if (this.ledger) {
      ticket = this.ledger.reserve("layer_cache", bytes, "cache:" + key);
      if (ticket === null) {
        this.stats.rejects++;
        if (this.trace) this.trace.emit("reject", { key: key, bytes: bytes, availableBudget: this.ledger.applied - this.ledger.used });
        return false;
      }
    }
    var e = { key: key, payload: payload, bytes: bytes, ticket: ticket, class: 0, freq: 1, lastTick: 0, prevTick: 0, pinned: false };
    this.entries[key] = e;
    this._touch(e);
    this.stats.admits++;
    if (this.trace) this.trace.emit("acquire", { key: key, bytes: bytes, availableBudget: this.budgetBytes ? (this.budgetBytes - this._usedBytes()) : null });
    return true;
  };

  BoundedLayerCache.prototype.release = function (key) {
    var e = this.entries[key];
    if (!e) return false;
    if (e.ticket !== null && this.ledger) this.ledger.release(e.ticket);
    delete this.entries[key];
    var i = this.order.indexOf(key);
    if (i >= 0) this.order.splice(i, 1);
    if (this.trace) this.trace.emit("release", { key: key, bytes: e.bytes });
    return true;
  };

  BoundedLayerCache.prototype.clear = function () {
    var keys = Object.keys(this.entries), i;
    for (i = 0; i < keys.length; i++) this.release(keys[i]);
  };

  /* ATET-style demand trace: acquire / release / hit / miss / payloadBytes / availableBudget. */
  function DemandTrace() {
    this.events = [];
    this.enabled = true;
  }
  DemandTrace.prototype.emit = function (kind, fields) {
    if (!this.enabled) return;
    var e = { kind: kind, t: this.events.length };
    if (fields) { for (var k in fields) e[k] = fields[k]; }
    this.events.push(e);
  };
  DemandTrace.prototype.toJSON = function () { return this.events.slice(); };

  /* Offline replay: a second cache fed the same acquire sequence must match hit/miss 100%. */
  function replayDemandTrace(events, opts) {
    opts = opts || {};
    var cache = new BoundedLayerCache({
      policy: opts.policy || "lru",
      budgetBytes: opts.budgetBytes || 0,
      ledger: opts.ledger || null
    });
    var mismatches = [], i, ev, hit;
    for (i = 0; i < events.length; i++) {
      ev = events[i];
      if (ev.kind === "acquire") {
        cache.put(ev.key, { stub: true }, ev.bytes || 0);
      } else if (ev.kind === "release") {
        cache.release(ev.key);
      } else if (ev.kind === "hit" || ev.kind === "miss") {
        hit = cache.get(ev.key) !== null;
        if ((ev.kind === "hit") !== hit) mismatches.push({ at: i, expected: ev.kind, got: hit ? "hit" : "miss", key: ev.key });
        if (ev.kind === "miss" && !hit && opts.fillOnMiss) cache.put(ev.key, { stub: true }, ev.bytes || opts.defaultBytes || 0);
      }
    }
    return { ok: mismatches.length === 0, mismatches: mismatches, stats: cache.stats };
  }

  /* fetchShardAsync(layerIndex, callback(err, arrayBuffer)) returns one layer's bytes.
     lookaheadK (default 1, max 4) starts fetches for the next K shards when budget headroom allows. */
  function AsyncPrefetchSource(meta, manifest, fetchShardAsync, opts) {
    opts = opts || {};
    this.mode = "prefetch";
    this.meta = meta; this.manifest = manifest || null;
    this.fetchShardAsync = fetchShardAsync;
    this.inflight = Object.create(null);
    this.cache = opts.cache || null;
    this.ledger = opts.ledger || null;
    this.lookaheadK = Math.max(1, Math.min(4, opts.lookaheadK || 1));
    this.keepAfterUse = !!opts.keepAfterUse;
  }
  AsyncPrefetchSource.prototype.prefetch = function (l) {
    if (l < 0 || l >= this.meta.L || this.inflight[l]) return;
    if (this.cache && this.cache.get(String(l))) return;
    var slot = { done: false, err: null, buf: null, waiters: [], leaseId: "prefetch:" + l };
    this.inflight[l] = slot;
    if (this.ledger) this.ledger.reserve("prefetch_inflight", this.meta.layerLen, slot.leaseId);
    this.fetchShardAsync(l, function (err, buf) {
      slot.done = true; slot.err = err; slot.buf = buf;
      var w = slot.waiters; slot.waiters = [];
      for (var i = 0; i < w.length; i++) w[i](err, buf);
    });
  };
  AsyncPrefetchSource.prototype._lookahead = function (l) {
    var k = this.lookaheadK, headroomOk = true, i;
    if (this.ledger && this.ledger.applied > 0) {
      var free = this.ledger.applied - this.ledger.used;
      var floor = this.ledger.floorBytes();
      /* Drop to 1 near the working floor. */
      if (free < this.meta.layerLen * 2 || this.ledger.applied <= floor * 1.1) k = 1;
      else if (free < this.meta.layerLen * k) k = Math.max(1, (free / this.meta.layerLen) | 0);
      headroomOk = free >= this.meta.layerLen;
    }
    if (!headroomOk) return;
    for (i = 1; i <= k; i++) if (l + i < this.meta.L) this.prefetch(l + i);
  };
  AsyncPrefetchSource.prototype.layerAtAsync = function (l, stats, cb) {
    var self = this;
    if (this.cache) {
      var cached = this.cache.get(String(l));
      if (cached) { if (stats) stats.cacheHits = (stats.cacheHits || 0) + 1; cb(null, cached); this._lookahead(l); return; }
    }
    if (!this.inflight[l]) this.prefetch(l);
    this._lookahead(l);
    var slot = this.inflight[l];
    function finish(err, buf) {
      if (self.ledger && slot.leaseId) {
        var tickets = self.ledger.leases[slot.leaseId] || [], ti;
        for (ti = 0; ti < tickets.length; ti++) self.ledger.release(tickets[ti]);
      }
      delete self.inflight[l];
      if (err) { cb(err); return; }
      try {
        var layer = parseLayerSlice(buf, 0, self.meta.D, self.meta.HID, self.manifest ? self.manifest.layers[l].crc32 : null);
        if (stats) { stats.layersLoaded++; stats.bytesRead += self.meta.layerLen; }
        if (self.cache) self.cache.put(String(l), layer, self.meta.layerLen);
        else if (!self.keepAfterUse) { /* drop after use (legacy) */ }
        cb(null, layer);
      } catch (e) { cb(e); }
    }
    if (slot.done) finish(slot.err, slot.buf); else slot.waiters.push(finish);
  };

  /* ======================================================================
     4. THE STREAMING MODEL
     ====================================================================== */
  function cleanAscii(s) {   /* the same rules as Evelyn.cleanAscii */
    return String(s === undefined || s === null ? "" : s)
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")
      .replace(/[^\x20-\x7E\n]/g, " ").replace(/[ \t]{2,}/g, " ").replace(/^[ \n]+|[ \n]+$/g, "")
      .replace(/\n/g, " ");
  }

  function newStats() {
    return { layersLoaded: 0, bytesRead: 0, residentHits: 0, cacheHits: 0, charsGenerated: 0, elapsedMs: 0, lettersPerSec: 0, windowBatches: 0 };
  }

  function Tiny2StreamModel() {
    this.loaded = false;
    this.meta = null; this.source = null;
    this.emb = null; this.pos = null; this.gf = null;
    this.kc = []; this.vc = []; this.ks = []; this.vs = [];
    this.stats = newStats();
    this.cache = null;
    this.ledger = null;
    this.trace = null;
    this.windowSize = 0;   /* 0 = whole prompt through each layer (legacy); >0 = microbatch windows */
  }

  Tiny2StreamModel.prototype._alloc = function (meta) {
    this.meta = meta;
    this.attDiv = Math.sqrt(meta.HD);
    this.kc = []; this.vc = []; this.ks = []; this.vs = [];
    for (var l = 0; l < meta.L; l++) {
      this.kc.push(new Int8Array(CTX * meta.D)); this.vc.push(new Int8Array(CTX * meta.D));
      this.ks.push(new Float32Array(CTX)); this.vs.push(new Float32Array(CTX));
    }
    this.bx = new Float32Array(meta.D); this.bh = new Float32Array(meta.D);
    this.bq = new Float32Array(meta.D); this.bt = new Float32Array(meta.D);
    this.ba = new Float32Array(meta.D); this.bm = new Float32Array(meta.HID);
    this.bs = new Float32Array(CTX); this.score = new Float32Array(VOCAB);
  };

  /* opts: { cachePolicy, budgetBytes, ledger, trace, windowSize, lookaheadK }
     mode "resident" (default) parses every layer now; "slice" parses a layer each time it is
     asked for. Pass a manifest to have every layer checked against its CRC32. */
  Tiny2StreamModel.prototype.loadFromBuffer = function (buf, mode, manifest, opts) {
    opts = opts || {};
    var meta = parseHeaderAndOffsets(buf);
    this._alloc(meta);
    var o = { p: meta.embOff };
    this.emb = readTableView(buf, o, VOCAB, meta.D);
    this.pos = readTableView(buf, o, CTX, meta.D);
    this.gf = readGains(buf, { p: meta.gfOff }, meta.D);
    this.ledger = opts.ledger || null;
    this.trace = opts.trace || null;
    this.windowSize = opts.windowSize || 0;
    if (opts.budgetBytes || opts.cachePolicy === "classlru" || opts.cachePolicy === "lru") {
      this.cache = new BoundedLayerCache({
        policy: opts.cachePolicy || "lru",
        budgetBytes: opts.budgetBytes || 0,
        ledger: this.ledger,
        trace: this.trace
      });
    } else {
      this.cache = null;
    }
    this.source = (mode === "slice")
      ? new SliceStreamSource(buf, meta, manifest, { cache: this.cache })
      : new ResidentSource(buf, meta, manifest);
    this.loaded = true;
    return meta;
  };

  /* The base part and the final gains are held; each layer comes from fetchShardAsync. */
  Tiny2StreamModel.prototype.loadFromAsyncShards = function (baseSlice, gfSlice, manifest, fetchShardAsync, opts) {
    opts = opts || {};
    var D = manifest.D, HID = manifest.HID;
    var meta = {
      D: D, L: manifest.L, H: manifest.H, HD: (D / manifest.H) | 0, HID: HID,
      embOff: 12, embLen: tableBytes(VOCAB, D),
      posOff: 12 + tableBytes(VOCAB, D), posLen: tableBytes(CTX, D),
      layers: manifest.layers, layerLen: layerBytes(D, HID), totalBytes: manifest.totalBytes
    };
    this._alloc(meta);
    var o = { p: 12 };
    this.emb = readTableView(baseSlice, o, VOCAB, D);
    this.pos = readTableView(baseSlice, o, CTX, D);
    this.gf = readGains(gfSlice, { p: 0 }, D);
    this.ledger = opts.ledger || null;
    this.trace = opts.trace || null;
    this.windowSize = opts.windowSize || 0;
    if (opts.budgetBytes || opts.cachePolicy) {
      this.cache = new BoundedLayerCache({
        policy: opts.cachePolicy || "lru",
        budgetBytes: opts.budgetBytes || 0,
        ledger: this.ledger,
        trace: this.trace
      });
    } else this.cache = null;
    this.source = new AsyncPrefetchSource(meta, manifest, fetchShardAsync, {
      cache: this.cache, ledger: this.ledger, lookaheadK: opts.lookaheadK || 1
    });
    this.loaded = true;
    return meta;
  };

  Tiny2StreamModel.prototype.layerAt = function (l) { return this.source.layerAt(l, this.stats); };

  Tiny2StreamModel.prototype._matvec = function (t, x, y) {
    var rows = t.rows, cols = t.cols, stride = t.stride, w = t.bytes, sc = t.scale;
    for (var r = 0; r < rows; r++) {
      var s = 0.0, base = r * stride + 4;
      for (var c = 0; c < cols; c++) s += w[base + c] * x[c];
      y[r] = s * sc[r];
    }
  };

  /* For the second feed-forward matrix (its input has just been through the ReLU): only the
     columns that are not zero are multiplied. The result equals _matvec bit for bit. */
  Tiny2StreamModel.prototype._matvecSparse = function (t, x, y) {
    var rows = t.rows, cols = t.cols, stride = t.stride, w = t.bytes, sc = t.scale, c, r, k = 0;
    if (!this._nz || this._nz.length < cols) { this._nz = new Int32Array(cols); this._nzv = new Float32Array(cols); }
    var idx = this._nz, val = this._nzv;
    for (c = 0; c < cols; c++) if (x[c] !== 0) { idx[k] = c; val[k] = x[c]; k++; }
    if (k > (cols >> 1)) { this._matvec(t, x, y); return; }
    for (r = 0; r < rows; r++) {
      var s = 0.0, base = r * stride + 4;
      for (c = 0; c < k; c++) s += w[base + idx[c]] * val[c];
      y[r] = s * sc[r];
    }
  };

  Tiny2StreamModel.prototype._norm = function (x, g, y) {
    var D = this.meta.D, s = 0.0, i;
    for (i = 0; i < D; i++) s += x[i] * x[i];
    var inv = 1.0 / Math.sqrt(s / D + 1e-5);
    for (i = 0; i < D; i++) y[i] = x[i] * inv * g[i];
  };

  Tiny2StreamModel.prototype._storeKV = function (dst, off, src) {
    var D = this.meta.D, big = 0.0, i, v;
    for (i = 0; i < D; i++) { v = src[i] < 0 ? -src[i] : src[i]; if (v > big) big = v; }
    if (big < 1e-20) big = 1e-20;
    var k = 127.0 / big;
    for (i = 0; i < D; i++) { v = src[i] * k; dst[off + i] = (v < 0 ? v - 0.5 : v + 0.5) | 0; }
    return big / 127.0;
  };

  /* One layer for one position. The same arithmetic runs whether the caller walks tokens first
     (the classic order) or layers first (layer-order prefill). */
  Tiny2StreamModel.prototype._computeLayerPos = function (layer, l, p, x) {
    var D = this.meta.D, H = this.meta.H, HD = this.meta.HD, HID = this.meta.HID, i, j, h;
    this._norm(x, layer.g1, this.bh);
    this._matvec(layer.wk, this.bh, this.bt);
    this.ks[l][p] = this._storeKV(this.kc[l], p * D, this.bt);
    this._matvec(layer.wv, this.bh, this.bt);
    this.vs[l][p] = this._storeKV(this.vc[l], p * D, this.bt);
    this._matvec(layer.wq, this.bh, this.bq);

    var kcl = this.kc[l], vcl = this.vc[l], ksl = this.ks[l], vsl = this.vs[l];
    for (h = 0; h < H; h++) {
      var ho = h * HD, big = -1e30;
      for (j = 0; j <= p; j++) {
        var kp = j * D + ho, s = 0.0;
        for (i = 0; i < HD; i++) s += this.bq[ho + i] * kcl[kp + i];
        s = (s * ksl[j]) / this.attDiv;
        this.bs[j] = s;
        if (s > big) big = s;
      }
      var sum = 0.0;
      for (j = 0; j <= p; j++) {
        var df = this.bs[j] - big;
        this.bs[j] = df < -60 ? 0.0 : Math.exp(df);
        sum += this.bs[j];
      }
      for (i = 0; i < HD; i++) this.ba[ho + i] = 0.0;
      for (j = 0; j <= p; j++) {
        if (this.bs[j] === 0.0) continue;
        var vp = j * D + ho, w = (this.bs[j] * vsl[j]) / sum;
        for (i = 0; i < HD; i++) this.ba[ho + i] += w * vcl[vp + i];
      }
    }
    this._matvec(layer.wo, this.ba, this.bt);
    for (i = 0; i < D; i++) x[i] += this.bt[i];
    this._norm(x, layer.g2, this.bh);
    this._matvec(layer.f1, this.bh, this.bm);
    for (i = 0; i < HID; i++) if (this.bm[i] < 0) this.bm[i] = 0;
    this._matvecSparse(layer.f2, this.bm, this.bt);
    for (i = 0; i < D; i++) x[i] += this.bt[i];
  };

  Tiny2StreamModel.prototype._embedToken = function (tok, p, dst) {
    var D = this.meta.D, eb = this.emb.bytes, pb = this.pos.bytes;
    var eo = tok * this.emb.stride + 4, po = p * this.pos.stride + 4;
    var es = this.emb.scale[tok], ps = this.pos.scale[p];
    for (var i = 0; i < D; i++) dst[i] = eb[eo + i] * es + pb[po + i] * ps;
  };

  Tiny2StreamModel.prototype._greedyPick = function () {
    var best = 0;
    for (var i = 1; i < VOCAB; i++) if (this.score[i] > this.score[best]) best = i;
    return best;
  };

  Tiny2StreamModel.prototype._finalScores = function (x) {
    this._norm(x, this.gf, this.bh);
    this._matvec(this.emb, this.bh, this.score);
  };

  Tiny2StreamModel.prototype._promptTokens = function (question) {
    var clean = cleanAscii(question), toks = [];
    for (var i = 0; i < clean.length && toks.length < CTX - 2; i++) toks.push(clean.charCodeAt(i) - 30);
    toks.push(1);   /* end of question */
    return toks;
  };

  Tiny2StreamModel.prototype._finishStats = function (n, t0) {
    this.stats.charsGenerated = n;
    this.stats.elapsedMs = Math.max(1, Date.now() - t0);
    this.stats.lettersPerSec = (n * 1000) / this.stats.elapsedMs;
  };

  /* Layer-major prefill with optional microbatch windows (Atomic Engine style).
     windowSize M: process M prompt tokens through layer l before releasing; falls back to
     whole-prompt-per-layer when window workspace fails budget admission.
     Long prefill: each cold shard is read once (session-hot layers stay pinned). */
  Tiny2StreamModel.prototype._prefillLayers = function (X, P) {
    var L = this.meta.D ? this.meta.L : this.meta.L, l, p, layer, win = this.windowSize | 0, start, end;
    L = this.meta.L;
    var coldReads = Object.create(null);
    function onceCold(self, layerIdx) {
      var k = String(layerIdx);
      if (self.cache && self.cache.isSessionHot && self.cache.isSessionHot(k)) return;
      if (coldReads[k]) return;
      coldReads[k] = 1;
      if (self.stats) self.stats.coldShardReads = (self.stats.coldShardReads || 0) + 1;
    }
    if (win > 0 && win < P) {
      /* Try to admit a window workspace (M activations). Fail -> sequential whole-prompt path. */
      var D = this.meta.D, need = win * D * 4, ticket = null, ok = true;
      if (this.ledger) {
        ticket = this.ledger.reserve("prefill_window", need, "prefill");
        if (ticket === null) ok = false;
      }
      if (ok) {
        for (l = 0; l < L; l++) {
          onceCold(this, l);
          layer = this.layerAt(l);
          if (this.cache) this.cache.pin(String(l));
          for (start = 0; start < P; start += win) {
            end = Math.min(P, start + win);
            for (p = start; p < end; p++) this._computeLayerPos(layer, l, p, X[p]);
            this.stats.windowBatches++;
          }
          if (this.cache && !(this.cache.isSessionHot && this.cache.isSessionHot(String(l)))) {
            this.cache.unpin(String(l));
          }
        }
        if (ticket !== null && this.ledger) this.ledger.release(ticket);
        return;
      }
      if (ticket !== null && this.ledger) this.ledger.release(ticket);
    }
    for (l = 0; l < L; l++) {
      onceCold(this, l);
      layer = this.layerAt(l);
      for (p = 0; p < P; p++) this._computeLayerPos(layer, l, p, X[p]);
    }
  };

  /* Answers a question with greedy choice. maxNew limits the answer length (default: to the end
     of the 128-position context). Layer-order prefill: each layer is loaded once for the whole
     prompt, then once for every letter that is generated. */
  Tiny2StreamModel.prototype.think = function (question, maxNew) {
    this.stats = newStats();
    var t0 = Date.now(), D = this.meta.D, L = this.meta.L, l, p;
    var toks = this._promptTokens(question), P = toks.length, X = new Array(P);
    for (p = 0; p < P; p++) { X[p] = new Float32Array(D); this._embedToken(toks[p], p, X[p]); }

    this._prefillLayers(X, P);
    this._finalScores(X[P - 1]);

    var out = [], limit = Math.min(CTX, P + (maxNew === undefined ? CTX : maxNew));
    for (p = P; p < limit; p++) {
      var tok = this._greedyPick();
      if (tok <= 1) break;
      out.push(String.fromCharCode(tok + 30));
      this._embedToken(tok, p, this.bx);
      for (l = 0; l < L; l++) this._computeLayerPos(this.layerAt(l), l, p, this.bx);
      this._finalScores(this.bx);
    }
    this._finishStats(out.length, t0);
    return { text: out.join(""), stats: this.stats };
  };

  /* The same answer from an asynchronous source; layer l+1 is fetched while layer l computes. */
  Tiny2StreamModel.prototype.thinkAsync = function (question, maxNew, cb) {
    var self = this;
    this.stats = newStats();
    var t0 = Date.now(), D = this.meta.D, L = this.meta.L, p;
    var toks = this._promptTokens(question), P = toks.length, X = new Array(P);
    for (p = 0; p < P; p++) { X[p] = new Float32Array(D); this._embedToken(toks[p], p, X[p]); }
    var out = [], limit = Math.min(CTX, P + (maxNew === undefined ? CTX : maxNew));

    function prefill(l) {
      if (l >= L) { self._finalScores(X[P - 1]); generate(P); return; }
      self.source.layerAtAsync(l, self.stats, function (err, layer) {
        if (err) { cb(err); return; }
        for (var q = 0; q < P; q++) self._computeLayerPos(layer, l, q, X[q]);
        prefill(l + 1);
      });
    }
    function generate(pos) {
      if (pos >= limit) { done(); return; }
      var tok = self._greedyPick();
      if (tok <= 1) { done(); return; }
      out.push(String.fromCharCode(tok + 30));
      self._embedToken(tok, pos, self.bx);
      stepLayer(pos, 0);
    }
    function stepLayer(pos, l) {
      if (l >= L) { self._finalScores(self.bx); generate(pos + 1); return; }
      self.source.layerAtAsync(l, self.stats, function (err, layer) {
        if (err) { cb(err); return; }
        self._computeLayerPos(layer, l, pos, self.bx);
        stepLayer(pos, l + 1);
      });
    }
    function done() { self._finishStats(out.length, t0); cb(null, { text: out.join(""), stats: self.stats }); }
    prefill(0);
  };

  /* ======================================================================
     5. OFFSET SHELF STORE: the index in memory, the full text on disk
     ====================================================================== */
  var STOP_W = {
    a: 1, an: 1, the: 1, is: 1, are: 1, was: 1, what: 1, which: 1, of: 1, "in": 1, on: 1, to: 1, "for": 1, and: 1, or: 1,
    how: 1, "do": 1, does: 1, my: 1, me: 1, it: 1, "with": 1, from: 1, that: 1, "this": 1, be: 1, as: 1, at: 1, by: 1, can: 1, you: 1, "if": 1
  };

  /* Light stemming, the same on the indexed text and on the question, so the two always meet:
     purification and purifying both give purify, meshes gives mesh, planets gives planet, geometries gives geometry. */
  function shelfStem(w) {
    var n = w.length;
    if (n > 8 && /ication$/.test(w)) return w.slice(0, -7) + "y";
    if (n > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    if (n > 6 && /ing$/.test(w)) return w.slice(0, -3);
    if (n > 4 && /(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
    if (n > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
  }

  /* The words of a text for the shelf index. A name written in code is kept whole and also cut into its parts:
     setPixelRatio gives setpixelratio, set, pixel and ratio; fast_path gives fast_path, fast and path. Repeats are kept
     (they are the term frequency). */
  function tokenizeForShelf(text) {
    var raw = String(text || "").match(/[A-Za-z0-9_]+/g) || [], out = [], i, j, w, parts, cut, p;
    for (i = 0; i < raw.length; i++) {
      w = raw[i];
      cut = w.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/_+/g, " ");
      parts = cut.split(" ");
      if (parts.length > 1) {
        p = w.toLowerCase().replace(/_+/g, "_");
        if (p.length >= 2 && !STOP_W[p]) out.push(shelfStem(p));
        for (j = 0; j < parts.length; j++) {
          p = parts[j].toLowerCase();
          if (p.length >= 2 && !STOP_W[p]) out.push(shelfStem(p));
        }
      } else {
        p = w.toLowerCase();
        if (p.length >= 2 && !STOP_W[p]) out.push(shelfStem(p));
      }
    }
    return out;
  }

  function OffsetShelfStore() {
    this.entries = [];             /* { id, shelf, topic, offset, length, crc32, docLen } */
    this.inv = Object.create(null);   /* term -> flat array: id, term count, 1 when the term is in the topic, id, ... */
    this.avgDocLen = 1;
    this.blob = new Uint8Array(0);
  }

  /* records: [{ shelf, topic, fullText }]. The blob stands for the file on disk; a host that
     keeps the text in a file saves this.blob there and passes a sliceReader to the readers.
     The whole text of every entry is indexed (it was the first 240 letters before 2026-11-23). */
  OffsetShelfStore.prototype.buildFromRecords = function (records) {
    var chunks = [], total = 0, i, j, k, sumLen = 0;
    this.entries = []; this.inv = Object.create(null);
    for (i = 0; i < records.length; i++) {
      var r = records[i], txt = String(r.fullText || ""), bytes = new Uint8Array(txt.length);
      for (j = 0; j < txt.length; j++) bytes[j] = txt.charCodeAt(j) & 0x7F;
      var id = this.entries.length;
      var topicWords = tokenizeForShelf(r.topic || ""), words = tokenizeForShelf(txt), inTopic = Object.create(null), tf = Object.create(null), order = [];
      for (j = 0; j < topicWords.length; j++) { inTopic[topicWords[j]] = 1; words.push(topicWords[j]); }
      for (j = 0; j < words.length; j++) {
        if (!tf[words[j]]) { tf[words[j]] = 0; order.push(words[j]); }
        tf[words[j]]++;
      }
      this.entries.push({ id: id, shelf: r.shelf || "book", topic: r.topic || "entry", offset: total, length: bytes.length, crc32: crc32(bytes, 0, bytes.length), docLen: words.length });
      sumLen += words.length;
      chunks.push(bytes); total += bytes.length;
      for (k = 0; k < order.length; k++) {
        var w = order[k];
        if (!this.inv[w]) this.inv[w] = [];
        this.inv[w].push(id, tf[w], inTopic[w] ? 1 : 0);
      }
    }
    this.avgDocLen = this.entries.length ? Math.max(1, sumLen / this.entries.length) : 1;
    this.blob = new Uint8Array(total);
    var cur = 0;
    for (i = 0; i < chunks.length; i++) { this.blob.set(chunks[i], cur); cur += chunks[i].length; }
    return { count: this.entries.length, totalBytes: total };
  };

  /* Reads only [offset, offset+length) and checks its CRC32. */
  OffsetShelfStore.prototype.readFullText = function (id, sliceReader) {
    var e = this.entries[id];
    if (!e) return null;
    var slice = sliceReader ? sliceReader(e.offset, e.length) : this.blob.subarray(e.offset, e.offset + e.length);
    if (crc32(slice, 0, slice.length) !== e.crc32) throw new Error("OffsetShelfStore CRC32 mismatch on id " + id);
    var chars = new Array(slice.length);
    for (var i = 0; i < slice.length; i++) chars[i] = String.fromCharCode(slice[i]);
    return { id: e.id, shelf: e.shelf, topic: e.topic, fullText: chars.join(""), bytesRead: slice.length };
  };

  /* BM25 over the whole index (k1 1.2, b 0.75), a term that is in an entry's topic counts 2.5 times. Returns the ranked
     [id, score] pairs without reading any text. */
  OffsetShelfStore.prototype.rank = function (q) {
    var terms = tokenizeForShelf(q), seen = Object.create(null), N = this.entries.length || 1, avg = this.avgDocLen || 1;
    var k1 = 1.2, b = 0.75, scores = Object.create(null), i, j;
    for (i = 0; i < terms.length; i++) {
      var w = terms[i];
      if (seen[w]) continue;
      seen[w] = 1;
      var list = this.inv[w];
      if (!list) continue;
      var df = list.length / 3, idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      for (j = 0; j < list.length; j += 3) {
        var id = list[j], tf = list[j + 1], dl = this.entries[id].docLen || avg;
        var norm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avg)));
        scores[id] = (scores[id] || 0) + idf * norm * (list[j + 2] ? 2.5 : 1);
      }
    }
    var ranked = [];
    for (var key in scores) ranked.push([Number(key), scores[key]]);
    ranked.sort(function (x, y) { return y[1] - x[1] || x[0] - y[0]; });
    return ranked;
  };

  /* the best topK entries, read with their CRC32 check; each has .score */
  OffsetShelfStore.prototype.searchFull = function (q, topK, sliceReader) {
    var ranked = this.rank(q), out = [], n = Math.min(topK || 1, ranked.length), i, hit;
    for (i = 0; i < n; i++) { hit = this.readFullText(ranked[i][0], sliceReader); hit.score = ranked[i][1]; out.push(hit); }
    return out;
  };

  /* the same, with how sure the search is: topScore, the gap to the second hit and that gap as a share of the top score.
     The scores depend on the question's length and on the shelf, so compare them for one shelf, not across shelves. */
  OffsetShelfStore.prototype.searchScored = function (q, topK, sliceReader) {
    var hits = this.searchFull(q, topK, sliceReader);
    var top = hits.length ? hits[0].score : 0, second = hits.length > 1 ? hits[1].score : 0;
    return { hits: hits, topScore: top, secondScore: second, gap: top - second, relGap: top > 0 ? (top - second) / top : 0 };
  };

  /* Roy3StreamModel: wraps Roy3Model with optional streaming emb + windowed layer-major prefill
     parity against eager Roy3Model (exact text and KV). */
  function Roy3StreamModel() {
    this.inner = null;
    this.loaded = false;
    this.windowSize = 0;
    this.ledger = null;
    this.stats = newStats();
    this.loopPolicy = null;
    this.rlt = null;
  }
  Roy3StreamModel.prototype.loadFromArrayBuffer = function (buf, opts) {
    opts = opts || {};
    var T3 = isNodeStream ? require("./evelyn_roy3.js") : root.EvelynRoy3;
    this.inner = new T3.Roy3Model();
    this.inner.loadFromArrayBuffer(buf, { streamEmb: !!opts.streamEmb, embCacheRows: opts.embCacheRows });
    this.loaded = true;
    this.windowSize = opts.windowSize || 0;
    this.ledger = opts.ledger || null;
    this.meta = this.inner.meta;
    /* Stage 1 invariant: one KV bank per (pass, layer). The halting policy below leans on it, so a model that breaks it is refused here. */
    var m = this.meta;
    if (this.inner.kc.length !== m.L * (m.trainLoops || 1)) throw new Error("Roy3StreamModel: KV banks (" + this.inner.kc.length + ") != L * trainLoops (" + (m.L * (m.trainLoops || 1)) + ")");
    this.setLoopPolicy(opts.loopPolicy || null);
    return this.meta;
  };

  /* DeepLoop / SMELT / TaH2-style halting with an RLT state slot.
     DeepLoop (visit-aware residual scaling) and SMELT (later passes loop only the middle layers) are properties of the FILE (the ROY3 loopx
     extension: meta.loopx), so they run inside Roy3Model.step whatever the policy; this policy decides HOW MANY passes each generated token gets.
     TaH2-style halting: a token that follows a confident step (margin = best score minus second best, model._uncertainty.lastMargin) stops after
     minPasses; one that follows an unsure step gets every pass; in between the passes scale with the margin. The skipped passes' KV banks are filled
     from the last pass that ran (Roy3Model._fillSkippedKV), so totalKV = L * trainLoops and every bank is complete at every position.
     The prompt always runs every pass. cfg: { mode: "tah2" | "fixed" (default "tah2"), minPasses (1), maxPasses (trainLoops), hardMargin (1),
     easyMargin (4), emaAlpha (0.5) }. cfg null / false turns it off. The RLT slot (this.rlt) is the small state that carries the model's uncertainty
     from one token to the next and from one turn to the next: { lastMargin, ema, tokens, passes, halted, recent[16] }; resetRlt() clears it. */
  Roy3StreamModel.prototype.setLoopPolicy = function (cfg) {
    var inner = this.inner, self = this;
    if (!inner) return this;
    if (!cfg) { inner._passHook = null; inner._passLimit = 0; this.loopPolicy = null; return this; }
    var loops = (this.meta && this.meta.trainLoops) || 1;
    var c = {
      mode: cfg.mode || "tah2",
      minPasses: Math.max(1, Math.min(loops, cfg.minPasses === undefined ? 1 : cfg.minPasses | 0)),
      maxPasses: Math.max(1, Math.min(loops, cfg.maxPasses === undefined ? loops : cfg.maxPasses | 0)),
      hardMargin: cfg.hardMargin === undefined ? 1.0 : cfg.hardMargin,
      easyMargin: cfg.easyMargin === undefined ? 4.0 : cfg.easyMargin,
      emaAlpha: cfg.emaAlpha === undefined ? 0.5 : cfg.emaAlpha
    };
    if (c.minPasses > c.maxPasses) c.minPasses = c.maxPasses;
    if (c.easyMargin <= c.hardMargin) c.easyMargin = c.hardMargin + 1e-6;
    this.loopPolicy = c;
    if (!this.rlt) this.resetRlt();
    inner._passHook = function (unc) {
      var rlt = self.rlt, m = unc ? unc.lastMargin : 0, n;
      rlt.lastMargin = m;
      rlt.ema = rlt.tokens === 0 ? m : (c.emaAlpha * m + (1 - c.emaAlpha) * rlt.ema);
      if (c.mode === "fixed" || c.maxPasses === c.minPasses) n = c.maxPasses;
      else if (m >= c.easyMargin) n = c.minPasses;
      else if (m <= c.hardMargin) n = c.maxPasses;
      else n = c.minPasses + Math.ceil((c.maxPasses - c.minPasses) * (c.easyMargin - m) / (c.easyMargin - c.hardMargin));
      if (n > c.maxPasses) n = c.maxPasses;
      rlt.tokens++; rlt.passes += n;
      if (n < loops) rlt.halted++;
      rlt.recent.push(n); if (rlt.recent.length > 16) rlt.recent.shift();
      return n >= loops ? 0 : n;      /* 0 = every pass */
    };
    return this;
  };
  Roy3StreamModel.prototype.resetRlt = function () {
    this.rlt = { lastMargin: 0, ema: 0, tokens: 0, passes: 0, halted: 0, recent: [] };
    return this.rlt;
  };

  Roy3StreamModel.prototype.think = function (question, maxNew) {
    if (!this.loaded) throw new Error("Roy3StreamModel not loaded");
    /* Windowed prefill is applied inside Tiny2StreamModel; for Roy3 the engine is eager on layers,
       so thinkWithMargin already matches. Streaming emb is the RAM win. */
    var r = this.inner.thinkWithMargin(question, maxNew === undefined ? 32 : maxNew);
    var lx = this.meta && this.meta.loopx;
    this.stats = { layersLoaded: 0, bytesRead: 0, residentHits: 0, cacheHits: this.inner.emb && this.inner.emb.stats ? this.inner.emb.stats.cacheHits : 0, charsGenerated: (r.text || "").length, elapsedMs: 0, lettersPerSec: 0, windowBatches: 0, embRowReads: this.inner.emb && this.inner.emb.stats ? this.inner.emb.stats.rowReads : 0,
      totalKV: this.inner.kc.length, deeploop: !!(lx && lx.scaleMode === 1), smelt: !!(lx && lx.to > 0),
      lastMargin: this.inner._uncertainty ? this.inner._uncertainty.lastMargin : 0,
      avgPasses: this.rlt && this.rlt.tokens ? this.rlt.passes / this.rlt.tokens : (this.meta && this.meta.trainLoops) || 1,
      haltedTokens: this.rlt ? this.rlt.halted : 0 };
    return { text: r.text, stats: this.stats, kvPrefixLen: this.inner.kvPrefixLen, minMargin: r.minMargin, lastMargin: this.stats.lastMargin };
  };
  Roy3StreamModel.prototype.exportKVCache = function (n) { return this.inner.exportKVCache(n); };
  Roy3StreamModel.prototype.reset = function () { if (this.inner) this.inner.reset(); };

  var EvelynStream = {
    VOCAB: VOCAB, CTX: CTX,
    crc32: crc32, layerBytes: layerBytes,
    parseHeaderAndOffsets: parseHeaderAndOffsets,
    buildSovereignManifest: buildSovereignManifest,
    splitTny2Shards: splitTny2Shards,
    parseLayerSlice: parseLayerSlice,
    rowView: rowView,
    Tiny2StreamModel: Tiny2StreamModel,
    Roy3StreamModel: Roy3StreamModel,
    BoundedLayerCache: BoundedLayerCache,
    DemandTrace: DemandTrace,
    replayDemandTrace: replayDemandTrace,
    OffsetShelfStore: OffsetShelfStore,
    tokenizeForShelf: tokenizeForShelf
  };

  if (typeof module !== "undefined" && module.exports) module.exports = EvelynStream;
  else root.EvelynStream = EvelynStream;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
