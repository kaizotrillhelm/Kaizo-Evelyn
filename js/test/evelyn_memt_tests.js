/* evelyn_memt_tests.js - Native memory (MemT-style) session, constant-size
   state, read vs commit, save/resume, and code-loop memSession prompt strip.
   node js/test/evelyn_memt_tests.js
   Plain ES5, no GPU, no MemTensor weights. */
(function () {
  "use strict";

  var Mem = require("../evelyn_memt_loop.js");
  var T3 = require("../evelyn_roy3.js");
  var CL = require("../evelyn_inkling_codeloop.js");

  var tests = [], passed = 0, failed = 0;
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }

  function makeUnitVec(D, seed) {
    var v = new Float32Array(D), st = [(seed * 2654435761) >>> 0 || 1], i, s = 0;
    function rnd() {
      var x = st[0] | 0;
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
      st[0] = x | 0;
      return (x >>> 0) / 4294967296;
    }
    for (i = 0; i < D; i++) { v[i] = rnd() * 2 - 1; s += v[i] * v[i]; }
    s = 1 / Math.sqrt(s + 1e-9);
    for (i = 0; i < D; i++) v[i] *= s;
    return v;
  }

  function matrixBytes(block) {
    return block.exportState();
  }

  function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    var i;
    for (i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function buildRoy3Buf() {
    var VOCAB = 97, CTX = 64, D = 16, L = 1, H = 2, HID = 32;
    var hdr = T3.buildRoy3Header({
      VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HID: HID,
      useRoPE: true, hasAssistantHeads: false, assistantOutputs: 0
    });
    var h = T3.parseRoy3Header(hdr);
    var need = T3.roy3FileBytes(h);
    var buf = new ArrayBuffer(need);
    var view = new DataView(buf), off = T3.HEADER_BYTES, r, c;
    new Uint8Array(buf).set(new Uint8Array(hdr), 0);
    function writeTable(rows, cols, sc) {
      for (r = 0; r < rows; r++) {
        view.setFloat32(off, sc, true); off += 4;
        for (c = 0; c < cols; c++) view.setInt8(off++, ((r * 13 + c * 7) % 200) - 100);
      }
    }
    function writeGains(n) { for (r = 0; r < n; r++) { view.setFloat32(off, 1.0, true); off += 4; } }
    writeTable(VOCAB, D, 0.02);
    writeGains(D);
    writeTable(D, D, 0.02); writeTable(D, D, 0.02); writeTable(D, D, 0.02); writeTable(D, D, 0.02);
    writeGains(D);
    writeTable(HID, D, 0.02); writeTable(D, HID, 0.02);
    writeGains(D);
    return buf;
  }

  test("constant byte size after short and long commits", function () {
    var block = new Mem.NativeMemoryBlock({ inDim: 16, memDim: 16, channels: 2, banks: 4 });
    var shortN = block.byteSize();
    var i;
    for (i = 0; i < 8; i++) block.commit(makeUnitVec(16, 10 + i));
    var afterShort = block.byteSize();
    var snapShort = matrixBytes(block);
    for (i = 0; i < 200; i++) block.commit(makeUnitVec(16, 100 + i));
    var afterLong = block.byteSize();
    var snapLong = matrixBytes(block);
    assertEq(shortN, afterShort, "byteSize after short");
    assertEq(shortN, afterLong, "byteSize after long");
    assertEq(snapShort.length, snapLong.length, "snapshot length fixed");
  });

  test("read does not change matrix bytes; commit does", function () {
    var block = new Mem.NativeMemoryBlock({ inDim: 16, memDim: 16, channels: 2, banks: 2 });
    var key = makeUnitVec(16, 7);
    var before = matrixBytes(block);
    var out = new Float32Array(16);
    block.read(key, out);
    var afterRead = matrixBytes(block);
    assert(bytesEqual(before, afterRead), "read is non-mutating");
    block.commit(key);
    var afterCommit = matrixBytes(block);
    assert(!bytesEqual(before, afterCommit), "commit mutates state");
  });

  test("save/load round-trip byte match", function () {
    var a = new Mem.NativeMemoryBlock({ inDim: 12, memDim: 12, channels: 2, banks: 3, seed: "round" });
    var i;
    for (i = 0; i < 5; i++) a.commit(makeUnitVec(12, 40 + i));
    var snap = a.exportState();
    var b = new Mem.NativeMemoryBlock({ inDim: 12, memDim: 12, channels: 2, banks: 3, seed: "round" });
    b.importState(snap);
    var snap2 = b.exportState();
    assert(bytesEqual(snap, snap2), "export after import matches");
    assertEq(a.writes, b.writes, "writes restored");
    assertEq(a.forgetGate, b.forgetGate, "forget gate");
    assertEq(a.outGate, b.outGate, "out gate");
  });

  test("key/value recall cosine rises after commit", function () {
    var block = new Mem.NativeMemoryBlock({ inDim: 24, memDim: 24, channels: 2, banks: 4, seed: "recall" });
    var key = makeUnitVec(24, 99);
    var val = makeUnitVec(24, 100);
    /* Associate: commit a mix so query key retrieves toward val. */
    var mix = new Float32Array(24), i;
    for (i = 0; i < 24; i++) mix[i] = 0.55 * key[i] + 0.45 * val[i];
    var before = block.readCosine(key, val);
    for (i = 0; i < 12; i++) block.commit(mix);
    var after = block.readCosine(key, val);
    assert(after > before + 0.02, "cosine after commit (" + after.toFixed(3) + ") > before (" + before.toFixed(3) + ")");
    assert(after > 0.05, "recall above floor");
  });

  test("MemTSession: enableMemory clears messages; restore keeps empty transcript", function () {
    var buf = buildRoy3Buf();
    var model = new T3.Roy3Model();
    model.loadFromArrayBuffer(buf);
    Mem.installAdaptiveLoopAndMemT(model, { maxLoops: 1, memDim: 16, memBanks: 2, memChannels: 2 });
    var session = new Mem.MemTSession(model, { maxReply: 8 });
    session.chat("hello kitten", { enableMemory: true });
    assertEq(session.messages.length, 0, "messages cleared after enableMemory");
    var state = session.saveState();
    session.close();

    var model2 = new T3.Roy3Model();
    model2.loadFromArrayBuffer(buf);
    var restored = new Mem.MemTSession(model2, { maxReply: 8, state: state, memDim: 16, memBanks: 2, memChannels: 2 });
    assertEq(restored.messages.length, 0, "restored session has empty messages");
    assert(restored.model.memT.writes > 0, "restored memory has writes");
    restored.close();
  });

  test("MemTSession: enableMemory false keeps transcript", function () {
    var buf = buildRoy3Buf();
    var model = new T3.Roy3Model();
    model.loadFromArrayBuffer(buf);
    var session = new Mem.MemTSession(model, { maxReply: 4, maxLoops: 1, memDim: 16 });
    session.chat("keep me", { enableMemory: false });
    assert(session.messages.length >= 2, "user and assistant kept");
    session.close();
  });

  test("code loop: memSession omits notes from task message", function (done) {
    var seen = [];
    var fakeClient = {
      maxTokens: 256,
      lastUsage: { completion_tokens: 10 },
      chat: function (messages, effort, cb) {
        seen.push(messages[1].content);
        setTimeout(function () {
          cb(null, "```\nfunction ok(){ return 1; }\n```");
        }, 0);
      }
    };
    var noteText = "UNIQUE_SHELF_NOTE_TOKEN_XYZ";
    var store = {
      searchFull: function () {
        return [{ shelf: "demo", id: 1, topic: "t", fullText: noteText }];
      }
    };
    var commits = [];
    var memSession = {
      commitText: function (t) { commits.push(t); return t.length; }
    };
    var loop = new CL.EvelynCodeLoop({
      store: store,
      client: fakeClient,
      memSession: memSession,
      maxRepairs: 0,
      verify: function () { return { ok: true, errors: [] }; }
    });
    loop.run("write a function ok", function (err, res) {
      if (err) throw err;
      assert(commits.length >= 1, "notes committed to memSession");
      assert(commits[0].indexOf(noteText) >= 0, "commit carries note");
      assert(seen.length >= 1, "client was called");
      assert(seen[0].indexOf(noteText) < 0, "note absent from client prompt");
      assert(seen[0].indexOf("write a function ok") >= 0, "task present");
      assertEq(res.features.memSession, 1);
      done();
    });
  });

  test("code loop: without memSession notes stay in the prompt", function (done) {
    var seen = [];
    var fakeClient = {
      maxTokens: 256,
      lastUsage: { completion_tokens: 10 },
      chat: function (messages, effort, cb) {
        seen.push(messages[1].content);
        setTimeout(function () {
          cb(null, "```\nfunction ok(){ return 1; }\n```");
        }, 0);
      }
    };
    var noteText = "PLAIN_NOTE_IN_PROMPT";
    var store = {
      searchFull: function () {
        return [{ shelf: "demo", id: 2, topic: "t", fullText: noteText }];
      }
    };
    var loop = new CL.EvelynCodeLoop({
      store: store,
      client: fakeClient,
      maxRepairs: 0,
      verify: function () { return { ok: true, errors: [] }; }
    });
    loop.run("write a function ok", function (err, res) {
      if (err) throw err;
      assert(seen[0].indexOf(noteText) >= 0, "note present without memSession");
      assertEq(res.features.memSession, 0);
      done();
    });
  });

  test("installAdaptiveLoopAndMemT: step read-only then commitTurn writes", function () {
    var buf = buildRoy3Buf();
    var model = new T3.Roy3Model();
    model.loadFromArrayBuffer(buf);
    Mem.installAdaptiveLoopAndMemT(model, { maxLoops: 1, memDim: 16, memBanks: 2 });
    var before = model.memT.exportState();
    model.beginMemCapture();
    model.reset();
    model.step(32, 0);
    model.endMemCapture();
    var mid = model.memT.exportState();
    assert(bytesEqual(before, mid), "step did not write memory");
    model.commitTurn();
    var after = model.memT.exportState();
    assert(!bytesEqual(before, after), "commitTurn wrote memory");
  });

  /* Runner: supports sync and async (done) tests. */
  function runNext(i) {
    if (i >= tests.length) {
      console.log("evelyn_memt_tests: " + passed + " passed, " + failed + " failed, " + tests.length + " total");
      process.exit(failed ? 1 : 0);
      return;
    }
    var t = tests[i], finished = false;
    function done(err) {
      if (finished) return;
      finished = true;
      if (err) {
        failed++;
        console.log("FAIL " + t.name + ": " + (err && err.message ? err.message : err));
      } else {
        passed++;
        console.log("ok   " + t.name);
      }
      runNext(i + 1);
    }
    try {
      if (t.fn.length >= 1) t.fn(done);
      else { t.fn(); done(); }
    } catch (e) {
      done(e);
    }
  }
  runNext(0);
})();
