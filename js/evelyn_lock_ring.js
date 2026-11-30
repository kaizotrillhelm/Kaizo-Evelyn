/* evelyn_lock_ring.js - the "rotating lock": context-addressed retrieval over a shelf that stays on disk, with a second core doing the reading.

   Three layers that work together, and each works alone:
     1. BitShelfIndex: every shelf entry is reduced to a 128-bit SimHash (four uint32, 16 bytes) and a 32-bit shelf mask. A query is hashed the
        same way and compared with every entry by XOR and a population count, in microseconds, with no strings and no allocation. It narrows
        a big shelf to a few candidates; BM25 (OffsetShelfStore.rank) then orders them. (hybridCandidates)
     2. ContextLock: four small numbers (mode, skill mask, error mask, context hash, cue hash) packed in 64 bits. Rotating one of them
        deterministically picks the route bound to that alignment (for example a KV snapshot and an effort), with no bulk state passed around.
     3. LockRingPipeline: reads the winning slices. In Node it starts a worker thread (the second core) that reads [offset, offset + length)
        from the shelf file or from a shared buffer, checks the CRC32 and hands the bytes back through a shared ring of 64-byte slots, while
        the first core goes on. With no worker (a browser, or worker_threads missing) the same reads happen on the calling thread.

   A shelf file (.eshf) keeps only its index in memory: the text is never loaded. writeEshf / buildEshfBuffer make one, openEshf (Node, reads
   by offset with fs.readSync) and openEshfBlob (a browser File or Blob, reads with slice) open one. A slice that fails its CRC32 is an error,
   never text. That is also what catches a tumbler that has slipped: the wrong slice does not verify.

   Ring protocol (control words in an Int32Array over a SharedArrayBuffer; 16 words per slot, so a slot is one cache line):
     slot status 0 FREE (the main thread may fill it), 1 QUEUED (the worker owns it), 2 READY (the main thread copies it out, then sets 0),
     -1 CRC32 mismatch, -2 read error. The main thread reuses a slot only at status 0, so a burst larger than the ring cannot overwrite
     a slice that has not been copied out yet; when the next slot is busy the read is done directly on the calling thread instead.

   Written from a design in an AI Studio chat (see CREDITS.md). Plain ES5. Tested in js/test/evelyn_upgrade_tests.js and js/test/evelyn_phase2_tests.js.
   Run "node js/evelyn_lock_ring.js" for a short self-test. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var fs = isNode ? require("fs") : null;
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var WT = null;
  if (isNode) { try { WT = require("worker_threads"); } catch (e0) { WT = null; } }

  /* ======================================================================
     1. BITWISE PRIMITIVES AND THE 128-BIT SIMHASH
     ====================================================================== */
  function popcnt32(v) {
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    v = (v + (v >>> 4)) & 0x0F0F0F0F;
    v = v + (v >>> 8);
    v = v + (v >>> 16);
    return v & 0x3F;
  }

  /* 32-bit multiply without Math.imul */
  function mul32(a, b) {
    var aLo = a & 0xFFFF, aHi = (a >>> 16) & 0xFFFF;
    var bLo = b & 0xFFFF, bHi = (b >>> 16) & 0xFFFF;
    return ((aLo * bLo) + (((aLo * bHi + aHi * bLo) & 0xFFFF) << 16)) >>> 0;
  }

  function hashToken(str, seed) {
    var h = (seed === undefined ? 0x811c9dc5 : seed) >>> 0, i;
    for (i = 0; i < str.length; i++) { h ^= str.charCodeAt(i) & 0xFF; h = mul32(h, 0x01000193); }
    return h >>> 0;
  }

  var SIM_SEEDS = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35];
  /* SimHash of a token list into out4[outOff .. outOff + 3]: each of 128 bits is the majority vote of the tokens' hash bits */
  function simhash128(tokens, out4, outOff) {
    var acc = new Int32Array(128), i, b, w, h0, h1, h2, h3;
    for (i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      h0 = hashToken(tok, SIM_SEEDS[0]); h1 = hashToken(tok, SIM_SEEDS[1]);
      h2 = hashToken(tok, SIM_SEEDS[2]); h3 = hashToken(tok, SIM_SEEDS[3]);
      for (b = 0; b < 32; b++) {
        acc[b]      += ((h0 >>> b) & 1) ? 1 : -1;
        acc[32 + b] += ((h1 >>> b) & 1) ? 1 : -1;
        acc[64 + b] += ((h2 >>> b) & 1) ? 1 : -1;
        acc[96 + b] += ((h3 >>> b) & 1) ? 1 : -1;
      }
    }
    for (w = 0; w < 4; w++) {
      var word = 0, base = w * 32;
      for (b = 0; b < 32; b++) if (acc[base + b] >= 0) word |= (1 << b);
      out4[outOff + w] = word >>> 0;
    }
  }

  function tokenize(t) {
    return S && S.tokenizeForShelf ? S.tokenizeForShelf(t) : (String(t || "").toLowerCase().match(/[a-z0-9]+/g) || []);
  }

  /* the text a SimHash is made from: the topic three times (it counts more) and the body */
  function shelfText(topic, body) { return topic + " " + topic + " " + topic + " " + body; }

  /* Write a 128-bit signature for rawText into out4[outOff..outOff+3].
     When sigFn (or opts.embedder with .embed(text)) is supplied, uses the neural [EOS] binary
     signature (or hybridizes 64 neural bits + 64 lexical SimHash bits when opts.hybridBits === true);
     otherwise uses zero-model lexical simhash128. */
  function computeSig128(rawText, out4, outOff, sigOpts) {
    if (sigOpts) {
      if (typeof sigOpts === "function") {
        sigOpts(rawText, out4, outOff);
        return;
      }
      var embModel = sigOpts.embedder || (typeof sigOpts.embed === "function" ? sigOpts : null);
      if (embModel && typeof embModel.embed === "function") {
        var er = embModel.embed(rawText, sigOpts.embedOpts);
        if (sigOpts.hybridBits) {
          var lex = new Uint32Array(4);
          simhash128(tokenize(rawText), lex, 0);
          out4[outOff]     = er.sig128[0];
          out4[outOff + 1] = er.sig128[1];
          out4[outOff + 2] = lex[2];
          out4[outOff + 3] = lex[3];
        } else {
          out4[outOff]     = er.sig128[0];
          out4[outOff + 1] = er.sig128[1];
          out4[outOff + 2] = er.sig128[2];
          out4[outOff + 3] = er.sig128[3];
        }
        return;
      }
      if (typeof sigOpts.sigFn === "function") {
        sigOpts.sigFn(rawText, out4, outOff);
        return;
      }
    }
    simhash128(tokenize(rawText), out4, outOff);
  }

  function bytesToStr(u8, start, len) {
    var ch = new Array(len), i;
    for (i = 0; i < len; i++) ch[i] = String.fromCharCode(u8[start + i]);
    return ch.join("");
  }

  /* plain-object copy of a parsed JSON map into one with no prototype, so a word such as "constructor" is an ordinary key */
  function bareMap(o) {
    var m = Object.create(null), k;
    for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) m[k] = o[k];
    return m;
  }

  /* ======================================================================
     2. THE .ESHF SHELF FILE (the text stays on disk or in a Blob)
     ======================================================================
       0..3    "ESHF"
       4..7    entry count n (uint32)
       8..11   length of the JSON meta (uint32)
       12..15  blobStart: where the text begins (uint32)
       16..    n x 16 bytes of SimHash, n x 4 bytes of shelf mask
       then    the JSON meta: shelf bits, average length, entries [shelf, topic, offset, length, crc32, docLen] and the BM25 index
       blobStart..end   the text of every entry, one after the other (ASCII) */
  function strToUtf8(s) {
    var esc = unescape(encodeURIComponent(String(s || ""))), u8 = new Uint8Array(esc.length), i;
    for (i = 0; i < esc.length; i++) u8[i] = esc.charCodeAt(i);
    return u8;
  }
  function utf8ToStr(u8) {
    var out = bytesToStr(u8, 0, u8.length);
    try { return decodeURIComponent(escape(out)); } catch (e) { return out; }
  }

  /* records: [{ shelf, topic, fullText }] -> the bytes of a .eshf file (a Uint8Array); works in Node and in a browser.
     Optional opts: { embedder: Roy3Model, hybridBits: bool, sigFn: fn(text, out4, off) } */
  function buildEshfBuffer(records, opts) {
    var tmp = new S.OffsetShelfStore();
    tmp.buildFromRecords(records);
    var n = tmp.entries.length, sigs = new Uint32Array(n * 4), masks = new Uint32Array(n);
    var shelfBits = Object.create(null), nextBit = 0, metaEntries = [], i, e;
    for (i = 0; i < n; i++) {
      e = tmp.entries[i];
      if (shelfBits[e.shelf] === undefined) shelfBits[e.shelf] = (nextBit++) & 31;
      masks[i] = (1 << shelfBits[e.shelf]) >>> 0;
      computeSig128(shelfText(e.topic, bytesToStr(tmp.blob, e.offset, e.length)), sigs, i * 4, opts);
      metaEntries.push([e.shelf, e.topic, e.offset, e.length, e.crc32, e.docLen]);
    }
    var metaU8 = strToUtf8(JSON.stringify({ shelfBits: shelfBits, avgDocLen: tmp.avgDocLen, entries: metaEntries, inv: tmp.inv }));
    var blobStart = 16 + n * 20 + metaU8.length;
    var out = new Uint8Array(blobStart + tmp.blob.length), dv = new DataView(out.buffer);
    out[0] = 69; out[1] = 83; out[2] = 72; out[3] = 70;   /* ESHF */
    dv.setUint32(4, n, true); dv.setUint32(8, metaU8.length, true); dv.setUint32(12, blobStart, true);
    var pos = 16;
    for (i = 0; i < sigs.length; i++, pos += 4) dv.setUint32(pos, sigs[i], true);
    for (i = 0; i < masks.length; i++, pos += 4) dv.setUint32(pos, masks[i], true);
    out.set(metaU8, pos);
    out.set(tmp.blob, blobStart);
    return out;
  }

  function BloomFilter(bits) {
    this.bits = bits || 32768;
    this.words = new Uint32Array((this.bits + 31) >> 5);
  }
  BloomFilter.prototype._h = function (s) {
    var a = 2166136261, b = 16777619, i, c;
    s = String(s || "");
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); a = ((a ^ c) * 16777619) >>> 0; b = ((b ^ c) * 2246822519) >>> 0; }
    return [a >>> 0, b >>> 0];
  };
  BloomFilter.prototype.add = function (s) {
    var h = this._h(s), i, bit;
    for (i = 0; i < 4; i++) {
      bit = (h[0] + i * h[1]) % this.bits;
      this.words[bit >>> 5] |= (1 << (bit & 31));
    }
  };
  BloomFilter.prototype.mayContain = function (s) {
    var h = this._h(s), i, bit;
    for (i = 0; i < 4; i++) {
      bit = (h[0] + i * h[1]) % this.bits;
      if ((this.words[bit >>> 5] & (1 << (bit & 31))) === 0) return false;
    }
    return true;
  };

  function writeEshf(filePath, records, opts) {
    if (!fs) throw new Error("writeEshf needs Node's fs; in a browser use buildEshfBuffer and save the bytes");
    var out = buildEshfBuffer(records, opts), blobStart = new DataView(out.buffer).getUint32(12, true);
    fs.writeFileSync(filePath, Buffer.from(out.buffer, out.byteOffset, out.byteLength));
    return { file: filePath, entries: new DataView(out.buffer).getUint32(4, true), indexBytes: blobStart, blobBytes: out.length - blobStart, totalBytes: out.length };
  }

  /* the parts of a parsed index that both openers share: an OffsetShelfStore with no text in it, and the bit index */
  function storeFromIndex(n, idxBytes, metaLen) {
    var idv = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
    var sigs = new Uint32Array(n * 4), masks = new Uint32Array(n), i;
    for (i = 0; i < n * 4; i++) sigs[i] = idv.getUint32(i * 4, true);
    for (i = 0; i < n; i++) masks[i] = idv.getUint32(n * 16 + i * 4, true);
    var meta = JSON.parse(utf8ToStr(idxBytes.subarray(n * 20, n * 20 + metaLen)));
    var store = new S.OffsetShelfStore();
    store.entries = [];
    for (i = 0; i < meta.entries.length; i++) {
      var me = meta.entries[i];
      store.entries.push({ id: i, shelf: me[0], topic: me[1], offset: me[2], length: me[3], crc32: me[4] >>> 0, docLen: me[5] });
    }
    store.inv = bareMap(meta.inv);
    store.avgDocLen = meta.avgDocLen;
    store.blob = new Uint8Array(0);   /* no text in memory */
    return { store: store, prebuiltBits: { sigs: sigs, masks: masks, shelfBits: bareMap(meta.shelfBits), count: n } };
  }

  /* Node: opens a .eshf file; only the index is read. The text is read slice by slice with fs.readSync, each slice checked by its CRC32.
     Returns { store, prebuiltBits, diskPath, blobStart }; store.closeDisk() closes the file. */
  function openEshf(filePath) {
    if (!fs) throw new Error("openEshf needs Node's fs; in a browser use openEshfBlob");
    var fd = fs.openSync(filePath, "r"), hdr = Buffer.alloc(16);
    fs.readSync(fd, hdr, 0, 16, 0);
    if (hdr.toString("ascii", 0, 4) !== "ESHF") { fs.closeSync(fd); throw new Error("Not an ESHF shelf file"); }
    var n = hdr.readUInt32LE(4), metaLen = hdr.readUInt32LE(8), blobStart = hdr.readUInt32LE(12);
    var idx = Buffer.alloc(blobStart - 16);
    fs.readSync(fd, idx, 0, idx.length, 16);
    var parts = storeFromIndex(n, new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength), metaLen), store = parts.store;
    store._disk = { filePath: filePath, fd: fd, blobStart: blobStart };
    store.readFullText = function (id, sliceReader) {
      var e = store.entries[id];
      if (!e) return null;
      var u8;
      if (sliceReader) u8 = sliceReader(e.offset, e.length);
      else {
        var buf = Buffer.alloc(e.length);
        fs.readSync(fd, buf, 0, e.length, blobStart + e.offset);
        u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      if (S.crc32(u8, 0, u8.length) !== e.crc32) throw new Error("Disk ESHF CRC32 mismatch on id " + id);
      return { id: e.id, shelf: e.shelf, topic: e.topic, fullText: bytesToStr(u8, 0, u8.length), bytesRead: e.length };
    };
    store.closeDisk = function () { if (store._disk && store._disk.fd !== null) { fs.closeSync(store._disk.fd); store._disk.fd = null; } };
    return { store: store, prebuiltBits: parts.prebuiltBits, diskPath: filePath, blobStart: blobStart };
  }

  /* a slice of a Blob, File or Uint8Array: cb(err, Uint8Array) */
  function readBlobSlice(blob, start, length, cb) {
    if (blob instanceof Uint8Array) { cb(null, blob.subarray(start, start + length)); return; }
    var fr = new FileReader();
    fr.onload = function () { cb(null, new Uint8Array(fr.result)); };
    fr.onerror = function () { cb(new Error("Blob slice read failed")); };
    fr.readAsArrayBuffer(blob.slice(start, start + length));
  }

  /* A browser (or Node) opens a .eshf held in a File or Blob (from an <input type="file"> or IndexedDB): only the index is read, the text is
     read on demand with slice() and checked by its CRC32. cb(err, { store, prebuiltBits, blobBacked }). The store has readFullTextAsync(id, cb). */
  function openEshfBlob(fileOrBlob, cb) {
    readBlobSlice(fileOrBlob, 0, 16, function (err, hdr) {
      if (err) { cb(err); return; }
      if (hdr.length < 16 || String.fromCharCode(hdr[0], hdr[1], hdr[2], hdr[3]) !== "ESHF") { cb(new Error("Not an ESHF shelf file")); return; }
      var dv = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
      var n = dv.getUint32(4, true), metaLen = dv.getUint32(8, true), blobStart = dv.getUint32(12, true);
      readBlobSlice(fileOrBlob, 16, blobStart - 16, function (err2, idxBytes) {
        if (err2) { cb(err2); return; }
        var parts;
        try { parts = storeFromIndex(n, idxBytes, metaLen); } catch (e) { cb(e); return; }
        var store = parts.store;
        store._blobSource = { blob: fileOrBlob, blobStart: blobStart };
        store.readFullTextAsync = function (id, rcb) {
          var e = store.entries[id];
          if (!e) { rcb(new Error("Unknown docId " + id)); return; }
          readBlobSlice(fileOrBlob, blobStart + e.offset, e.length, function (e3, slice) {
            if (e3) { rcb(e3); return; }
            if (S.crc32(slice, 0, slice.length) !== e.crc32) { rcb(new Error("Blob ESHF CRC32 mismatch on id " + id)); return; }
            rcb(null, { id: e.id, shelf: e.shelf, topic: e.topic, fullText: bytesToStr(slice, 0, slice.length), bytesRead: slice.length, diskBacked: true, verifiedOnCore: 0 });
          });
        };
        cb(null, { store: store, prebuiltBits: parts.prebuiltBits, blobBacked: true });
      });
    });
  }

  /* plain text (a book, a notes file) -> shelf records: a paragraph is an entry; "Topic: text" gives the topic, otherwise the first four words do */
  function compileTextToRecords(rawText, shelfName) {
    var paras = String(rawText || "").replace(/\r/g, "").split(/\n\s*\n/), records = [], i;
    for (i = 0; i < paras.length; i++) {
      var p = paras[i].replace(/\n+/g, " ").replace(/^\s+|\s+$/g, "");
      if (p.length < 24) continue;
      var colon = p.indexOf(":"), named = colon > 2 && colon < 48;
      records.push({
        shelf: shelfName || "book",
        topic: named ? p.slice(0, colon).replace(/^\s+|\s+$/g, "") : p.split(/\s+/).slice(0, 4).join(" "),
        fullText: named ? p.slice(colon + 1).replace(/^\s+|\s+$/g, "") : p
      });
    }
    return records;
  }

  /* training rows with no model and no labelling: the first words of an entry as the question, its topic as the answer (the shape of the "EXP:" role) */
  function pairsFromRecords(records, maxPairs) {
    var pairs = [], lim = maxPairs || 500, i;
    for (i = 0; i < records.length && pairs.length < lim; i++) {
      var r = records[i];
      if (!r.fullText || r.fullText.length < 28) continue;
      pairs.push({ prompt: "EXP:" + r.fullText.split(/\s+/).slice(0, 10).join(" ").slice(0, 72), target: String(r.topic || "").toLowerCase().slice(0, 32) });
    }
    return pairs;
  }

  /* ======================================================================
     3. THE BIT-SLICED INDEX AND THE 64-BIT CONTEXT LOCK
     ====================================================================== */
  /* prebuiltBits (from openEshf) skips the work of hashing every entry;
     sigOpts ({ embedder, hybridBits, sigFn }) upgrades signatures from lexical SimHash to ROY3 [EOS] embeddings. */
  function BitShelfIndex(offsetStore, prebuiltBits, sigOpts) {
    this.store = offsetStore;
    this.sigOpts = sigOpts || null;
    this._qSig = new Uint32Array(4);
    if (prebuiltBits) {
      this.count = prebuiltBits.count;
      this.sigs = prebuiltBits.sigs;
      this.masks = prebuiltBits.masks;
      this.shelfBits = prebuiltBits.shelfBits;
      this.nextShelfBit = 0;
      var k;
      for (k in this.shelfBits) this.nextShelfBit++;
    } else {
      this.count = 0; this.sigs = new Uint32Array(0); this.masks = new Uint32Array(0);
      this.shelfBits = Object.create(null); this.nextShelfBit = 0;
      if (offsetStore && offsetStore.entries && offsetStore.entries.length) this.rebuild();
    }
  }

  /* the bit (of 32) for a shelf name; the 33rd shelf shares a bit with the first, which only makes the filter a little wider */
  BitShelfIndex.prototype.bitForShelf = function (shelfName) {
    var k = String(shelfName || "default");
    if (this.shelfBits[k] === undefined) this.shelfBits[k] = (this.nextShelfBit++) & 31;
    return (1 << this.shelfBits[k]) >>> 0;
  };

  /* needs the text in memory (the blob); an index opened from a file arrives built */
  BitShelfIndex.prototype.rebuild = function () {
    var entries = this.store.entries, n = entries.length, i, e;
    this.count = n;
    this.sigs = new Uint32Array(n * 4);
    this.masks = new Uint32Array(n);
    for (i = 0; i < n; i++) {
      e = entries[i];
      computeSig128(shelfText(e.topic, bytesToStr(this.store.blob, e.offset, e.length)), this.sigs, i * 4, this.sigOpts);
      this.masks[i] = this.bitForShelf(e.shelf);
    }
    return { entries: n, indexBytes: this.sigs.byteLength + this.masks.byteLength };
  };

  /* The topK entries with the fewest differing bits from the query's hash, optionally only those of the shelves in domainMask. Pure bit work. */
  BitShelfIndex.prototype.queryBits = function (query, domainMask, topK) {
    topK = topK || 4;
    if (!this.count) return [];
    if (this.sigOpts) {
      if (!String(query || "").length) return [];
      computeSig128(String(query), this._qSig, 0, this.sigOpts);
    } else {
      var toks = tokenize(query);
      if (!toks.length) return [];
      simhash128(toks, this._qSig, 0);
    }
    var q0 = this._qSig[0], q1 = this._qSig[1], q2 = this._qSig[2], q3 = this._qSig[3];
    var sigs = this.sigs, masks = this.masks, mask = (domainMask || 0) >>> 0;
    var bestIds = new Int32Array(topK), bestDist = new Int32Array(topK), filled = 0, i, base, d, pos;
    for (i = 0; i < this.count; i++) {
      if (mask !== 0 && (masks[i] & mask) === 0) continue;
      base = i * 4;
      d = popcnt32(sigs[base] ^ q0) + popcnt32(sigs[base + 1] ^ q1) + popcnt32(sigs[base + 2] ^ q2) + popcnt32(sigs[base + 3] ^ q3);
      if (filled < topK) {
        pos = filled++;
        while (pos > 0 && d < bestDist[pos - 1]) { bestDist[pos] = bestDist[pos - 1]; bestIds[pos] = bestIds[pos - 1]; pos--; }
        bestDist[pos] = d; bestIds[pos] = i;
      } else if (d < bestDist[topK - 1]) {
        pos = topK - 1;
        while (pos > 0 && d < bestDist[pos - 1]) { bestDist[pos] = bestDist[pos - 1]; bestIds[pos] = bestIds[pos - 1]; pos--; }
        bestDist[pos] = d; bestIds[pos] = i;
      }
    }
    var out = [];
    for (i = 0; i < filled; i++) out.push({ id: bestIds[i], hamming: bestDist[i], similarity: (128 - bestDist[i]) / 128 });
    return out;
  };

  /* BM25 candidates, plus the bit candidates that are clearly closer than chance. Two unrelated texts differ in about 64 of 128 bits (similarity 0.5, a
     spread of 0.044), so a bit candidate adds (similarity - 0.5) x 4: nothing at chance, 1.0 at 0.75. Returns [[id, score], ...], best first. */
  BitShelfIndex.prototype.hybridCandidates = function (query, domainMask, topK) {
    var bm = this.store.rank(query), bitHits = this.queryBits(query, domainMask, (topK || 4) * 3);
    var scoreMap = Object.create(null), i, id, add, mask = (domainMask || 0) >>> 0;
    for (i = 0; i < bitHits.length; i++) {
      add = (bitHits[i].similarity - 0.5) * 4;
      if (add > 0) scoreMap[bitHits[i].id] = add;
    }
    for (i = 0; i < Math.min(bm.length, (topK || 4) * 4); i++) {
      id = bm[i][0];
      if (mask !== 0 && (this.masks[id] & mask) === 0) continue;
      scoreMap[id] = (scoreMap[id] || 0) + bm[i][1];
    }
    var merged = [];
    for (id in scoreMap) merged.push([Number(id), scoreMap[id]]);
    merged.sort(function (a, b) { return b[1] - a[1] || a[0] - b[0]; });
    return merged.slice(0, topK || 4);
  };

  /* 64 bits in two words:
       hi = tierMode (8) | skillMask (16) | errorMask (8)      lo = contextHash (16) | tokenCue (16)
     rotate(patch) changes any of them and returns the word; bindPin(skillMask, errorMask, payload) binds a route; unlock() finds the route for the
     present alignment (an exact error mask first, then error mask 0). */
  function ContextLock() {
    this.tierMode = 1; this.skillMask = 0; this.errorMask = 0; this.contextHash = 0; this.tokenCue = 0;
    this.routes = Object.create(null);
  }
  ContextLock.prototype.rotate = function (patch) {
    if (patch.tierMode !== undefined) this.tierMode = patch.tierMode & 0xFF;
    if (patch.skillMask !== undefined) this.skillMask = patch.skillMask & 0xFFFF;
    if (patch.errorMask !== undefined) this.errorMask = patch.errorMask & 0xFF;
    if (patch.contextText !== undefined) this.contextHash = hashToken(String(patch.contextText), 0x12345678) & 0xFFFF;
    if (patch.tokenText !== undefined) this.tokenCue = hashToken(String(patch.tokenText), 0x9e3779b1) & 0xFFFF;
    return this.word();
  };
  ContextLock.prototype.word = function () {
    var hi = (((this.tierMode & 0xFF) << 24) | ((this.skillMask & 0xFFFF) << 8) | (this.errorMask & 0xFF)) >>> 0;
    var lo = (((this.contextHash & 0xFFFF) << 16) | (this.tokenCue & 0xFFFF)) >>> 0;
    return { hi: hi, lo: lo, hex: ("00000000" + hi.toString(16)).slice(-8) + ":" + ("00000000" + lo.toString(16)).slice(-8) };
  };
  ContextLock.prototype.bindPin = function (skillMask, errorMask, payload) {
    this.routes[(skillMask & 0xFFFF) + ":" + (errorMask & 0xFF)] = payload;
    return this;
  };
  ContextLock.prototype.unlock = function () {
    return this.routes[(this.skillMask & 0xFFFF) + ":" + (this.errorMask & 0xFF)] || this.routes[(this.skillMask & 0xFFFF) + ":0"] || null;
  };

  /* ======================================================================
     4. THE SECOND CORE: A WORKER THAT READS AND VERIFIES SLICES
     ====================================================================== */
  var WORKER_SRC = [
    '"use strict";',
    'var wt = require("worker_threads"), fs = require("fs");',
    'var d = wt.workerData;',
    'var ctrl = new Int32Array(d.ctrlSab);',
    'var blob = d.blobSab ? new Uint8Array(d.blobSab) : null;',
    'var fd = d.diskPath ? fs.openSync(d.diskPath, "r") : null;',
    'var blobStart = d.blobStart || 0;',
    'var outBuf = new Uint8Array(d.outSab);',
    'var RING_SLOTS = d.ringSlots, SLOT_STRIDE = 16, OUT_STRIDE = d.maxSliceBytes;',
    'var HEAD_IDX = 0, TAIL_IDX = 16, STOP_IDX = 32, RING_BASE = 48;',
    'var CRC_TABLE = new Uint32Array(256);',
    'for (var i = 0; i < 256; i++) { var c = i; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); CRC_TABLE[i] = c >>> 0; }',
    'function crc32(u8, off, len) { var c = 0xFFFFFFFF, end = off + len; for (var i = off; i < end; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }',
    'while (Atomics.load(ctrl, STOP_IDX) === 0) {',
    '  var tail = Atomics.load(ctrl, TAIL_IDX);',
    '  var head = Atomics.load(ctrl, HEAD_IDX);',
    '  if (tail === head) { Atomics.wait(ctrl, HEAD_IDX, head, 40); continue; }',
    '  var slotIdx = tail % RING_SLOTS, base = RING_BASE + slotIdx * SLOT_STRIDE;',
    '  if (Atomics.load(ctrl, base + 5) !== 1) { continue; }',
    '  var reqId = ctrl[base], docId = ctrl[base + 1], off = ctrl[base + 2], len = ctrl[base + 3], expCrc = ctrl[base + 4] >>> 0;',
    '  var status = 2, outOff = slotIdx * OUT_STRIDE;',
    '  try {',
    '    if (len > OUT_STRIDE) { status = -2; }',
    '    else if (fd !== null) {',
    '      var nRead = fs.readSync(fd, outBuf, outOff, len, blobStart + off);',
    '      if (nRead !== len) status = -2;',
    '      else if (crc32(outBuf, outOff, len) !== expCrc) status = -1;',
    '    } else {',
    '      if (off + len > blob.length) status = -2;',
    '      else if (crc32(blob, off, len) !== expCrc) status = -1;',
    '      else outBuf.set(blob.subarray(off, off + len), outOff);',
    '    }',
    '  } catch (e) { status = -2; }',
    '  Atomics.store(ctrl, base + 5, status);',
    '  Atomics.store(ctrl, TAIL_IDX, tail + 1);',
    '  wt.parentPort.postMessage({ reqId: reqId, docId: docId, slotIdx: slotIdx, len: len, status: status });',
    '}',
    'if (fd !== null) fs.closeSync(fd);'
  ].join("\n");

  /* offsetStore: an OffsetShelfStore (text in memory) or one from openEshf (text on disk).
     opts: prebuiltBits (from openEshf), diskPath and blobStart (taken from the store when it came from openEshf), ringSlots (16), maxSliceBytes (16384),
     multicore (false turns the worker off), cacheMax (1024 slices kept) */
  function LockRingPipeline(offsetStore, opts) {
    opts = opts || {};
    this.store = offsetStore;
    var sigOpts = opts.sigOpts || (opts.embedder ? { embedder: opts.embedder, hybridBits: !!opts.hybridBits, embedOpts: opts.embedOpts } : null);
    this.bitIndex = new BitShelfIndex(offsetStore, opts.prebuiltBits || null, sigOpts);
    this.lock = new ContextLock();
    this.ringSlots = opts.ringSlots || 16;
    this.maxSliceBytes = opts.maxSliceBytes || 16384;
    this.cacheMax = opts.cacheMax || 1024;
    this.diskPath = opts.diskPath || (offsetStore._disk ? offsetStore._disk.filePath : null);
    this.blobStart = opts.blobStart || (offsetStore._disk ? offsetStore._disk.blobStart : 0);
    this.cache = Object.create(null); this.cacheCount = 0;
    this.pending = Object.create(null);
    this.nextReqId = 1;
    this.multicore = false;
    this.worker = null;
    this.stats = { bitQueries: 0, prefetched: 0, cacheHits: 0, crcErrors: 0, multicore: false, diskBacked: !!this.diskPath || typeof offsetStore.readFullTextAsync === "function", directReads: 0 };

    if (opts.multicore !== false && WT && typeof SharedArrayBuffer === "function" && typeof Atomics === "object" && typeof offsetStore.readFullTextAsync !== "function") {
      try {
        this.ctrlSab = new SharedArrayBuffer((48 + this.ringSlots * 16) * 4);
        this.ctrl = new Int32Array(this.ctrlSab);
        this.blobSab = null;
        if (!this.diskPath) {
          this.blobSab = new SharedArrayBuffer(offsetStore.blob.length);
          new Uint8Array(this.blobSab).set(offsetStore.blob);
        }
        this.outSab = new SharedArrayBuffer(this.ringSlots * this.maxSliceBytes);
        this.outView = new Uint8Array(this.outSab);
        this.worker = new WT.Worker(WORKER_SRC, {
          eval: true,
          workerData: {
            ctrlSab: this.ctrlSab, blobSab: this.blobSab, outSab: this.outSab,
            diskPath: this.diskPath, blobStart: this.blobStart, ringSlots: this.ringSlots, maxSliceBytes: this.maxSliceBytes
          }
        });
        var self = this;
        this.worker.on("message", function (msg) { self._onWorkerReply(msg); });
        this.worker.on("error", function (err) { self._workerFailed(err); });
        this.multicore = true;
        this.stats.multicore = true;
      } catch (e) { this.multicore = false; this.worker = null; }
    }
  }

  LockRingPipeline.prototype._remember = function (id, hit) {
    if (this.cacheCount >= this.cacheMax) { this.cache = Object.create(null); this.cacheCount = 0; }
    if (!this.cache[id]) this.cacheCount++;
    this.cache[id] = hit;
  };

  /* the worker died: every waiting read gets the error, and later reads go to the calling thread */
  LockRingPipeline.prototype._workerFailed = function (err) {
    var id, p = this.pending;
    this.pending = Object.create(null);
    this.multicore = false; this.stats.multicore = false;
    for (id in p) p[id](err);
  };

  LockRingPipeline.prototype._onWorkerReply = function (msg) {
    var cb = this.pending[msg.reqId];
    delete this.pending[msg.reqId];
    var base = 48 + msg.slotIdx * 16;
    if (msg.status !== 2) {
      Atomics.store(this.ctrl, base + 5, 0);   /* give the slot back */
      this.stats.crcErrors++;
      if (cb) cb(new Error(msg.status === -1 ? "Worker CRC32 mismatch on doc " + msg.docId : "Worker could not read doc " + msg.docId));
      return;
    }
    var e = this.store.entries[msg.docId], text = bytesToStr(this.outView, msg.slotIdx * this.maxSliceBytes, msg.len);
    Atomics.store(this.ctrl, base + 5, 0);     /* only now, with the bytes copied out, may the slot be filled again */
    var hit = { id: e.id, shelf: e.shelf, topic: e.topic, fullText: text, bytesRead: msg.len, verifiedOnCore: 1, diskBacked: !!this.diskPath };
    this._remember(e.id, hit);
    this.stats.prefetched++;
    if (cb) cb(null, hit);
  };

  /* One slice, verified. cb(err, hit). From the cache, from the worker, or directly on this thread when the ring is full, the slice is
     bigger than a ring slot, or there is no worker. */
  LockRingPipeline.prototype.fetchSlice = function (docId, cb) {
    if (this.cache[docId]) { this.stats.cacheHits++; cb(null, this.cache[docId]); return; }
    var e = this.store.entries[docId], self = this;
    if (!e) { cb(new Error("Unknown docId " + docId)); return; }

    function direct() {
      self.stats.directReads++;
      if (typeof self.store.readFullTextAsync === "function") {
        self.store.readFullTextAsync(docId, function (err, hit) {
          if (err) { self.stats.crcErrors++; cb(err); return; }
          self._remember(docId, hit); self.stats.prefetched++; cb(null, hit);
        });
        return;
      }
      try {
        var hit = self.store.readFullText(docId);
        hit.verifiedOnCore = 0; hit.diskBacked = !!self.diskPath;
        self._remember(docId, hit); self.stats.prefetched++;
        cb(null, hit);
      } catch (err2) { self.stats.crcErrors++; cb(err2); }
    }

    if (!this.multicore || e.length > this.maxSliceBytes) { direct(); return; }
    var head = Atomics.load(this.ctrl, 0), slotIdx = head % this.ringSlots, base = 48 + slotIdx * 16;
    if (Atomics.load(this.ctrl, base + 5) !== 0) { direct(); return; }   /* the next slot is still busy: do not touch it */
    var reqId = this.nextReqId++;
    this.ctrl[base]     = reqId;
    this.ctrl[base + 1] = e.id;
    this.ctrl[base + 2] = e.offset;
    this.ctrl[base + 3] = e.length;
    this.ctrl[base + 4] = e.crc32 | 0;
    Atomics.store(this.ctrl, base + 5, 1);   /* QUEUED: the worker owns the slot */
    this.pending[reqId] = cb;
    Atomics.store(this.ctrl, 0, head + 1);
    Atomics.notify(this.ctrl, 0, 1);
  };

  /* One turn of the lock. opts: topK (3), shelf (a shelf name to filter by), domainMask, tierMode, errorMask, contextText.
     cb(err, { lockWord, route, hits: [{ id, shelf, topic, fullText, score, verifiedOnCore }], stats }) */
  LockRingPipeline.prototype.tick = function (query, opts, cb) {
    opts = opts || {};
    var self = this, topK = opts.topK || 3;
    var domainMask = opts.shelf ? this.bitIndex.bitForShelf(opts.shelf) : (opts.domainMask || 0);
    var lockWord = this.lock.rotate({
      tierMode: opts.tierMode, skillMask: domainMask & 0xFFFF, errorMask: opts.errorMask,
      contextText: opts.contextText, tokenText: query
    });
    this.stats.bitQueries++;
    var ranked = this.bitIndex.hybridCandidates(query, domainMask, topK);
    if (!ranked.length) { cb(null, { lockWord: lockWord, route: this.lock.unlock(), hits: [], stats: this.stats }); return; }
    var results = new Array(ranked.length), remaining = ranked.length, failed = false, i;
    function one(idx, score) {
      self.fetchSlice(ranked[idx][0], function (err, hit) {
        if (failed) return;
        if (err) { failed = true; cb(err); return; }
        var copy = {}, k;
        for (k in hit) copy[k] = hit[k];
        copy.score = score;          /* a copy: the cached slice does not carry the score of one query */
        results[idx] = copy;
        if (--remaining === 0) cb(null, { lockWord: lockWord, route: self.lock.unlock(), hits: results, stats: self.stats });
      });
    }
    for (i = 0; i < ranked.length; i++) one(i, ranked[i][1]);
  };

  LockRingPipeline.prototype.close = function () {
    if (this.multicore && this.worker) {
      Atomics.store(this.ctrl, 32, 1);
      Atomics.notify(this.ctrl, 0, 1);
      this.worker.terminate();
      this.worker = null; this.multicore = false;
    }
    if (this.store && typeof this.store.closeDisk === "function") this.store.closeDisk();
  };

  /* a short self-test: node js/evelyn_lock_ring.js */
  if (isNode && require.main === module) {
    var store = new S.OffsetShelfStore(), recs = [
      { shelf: "space", topic: "solar glow datatexture", fullText: "Use THREE.DataTexture radial alpha gradient on a Sprite for sun halos without a DOM canvas." },
      { shelf: "outdoor", topic: "island terrain fog", fullText: "Use THREE.FogExp2 matching the sky color and clamp tree XZ coordinates inside the island bounds." },
      { shelf: "studio", topic: "still life spheres lighting", fullText: "Spread glass, metal and ceramic spheres sideways across the table so none hides another." },
      { shelf: "survival", topic: "water purification boiling", fullText: "Boiling water for 1 minute kills bacteria and parasites; SODIS needs 6 hours of direct sunlight." }
    ], n;
    for (n = 0; n < 500; n++) recs.push({ shelf: "filler", topic: "archive entry " + n, fullText: "General archival note number " + n + " with calibration index " + (n * 7) + "." });
    store.buildFromRecords(recs);
    var ring = new LockRingPipeline(store);
    ring.lock.bindPin(ring.bitIndex.bitForShelf("space"), 0, { kvRole: "expander", effort: 0.25 });
    var t0 = Date.now();
    ring.tick("glowing sun halo sprite without document canvas", { shelf: "space", topK: 2 }, function (err, res) {
      if (err) { console.error("ERR:", err); ring.close(); process.exit(1); }
      console.log("lock word:", res.lockWord.hex, "| route:", JSON.stringify(res.route), "| second core:", res.stats.multicore, "| ms:", Date.now() - t0);
      console.log("top hit:", res.hits[0].shelf + "#" + res.hits[0].id, "| verified on the second core:", res.hits[0].verifiedOnCore, "|", res.hits[0].topic);
      ring.close();
    });
  }

  var API = {
    popcnt32: popcnt32, hashToken: hashToken, simhash128: simhash128, computeSig128: computeSig128,
    buildEshfBuffer: buildEshfBuffer, writeEshf: writeEshf, openEshf: openEshf, openEshfBlob: openEshfBlob,
    BloomFilter: BloomFilter,
    compileTextToRecords: compileTextToRecords, pairsFromRecords: pairsFromRecords,
    BitShelfIndex: BitShelfIndex, ContextLock: ContextLock, LockRingPipeline: LockRingPipeline
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynLockRing = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
