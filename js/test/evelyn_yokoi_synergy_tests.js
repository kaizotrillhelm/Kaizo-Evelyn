/* evelyn_yokoi_synergy_tests.js - smoke-level checks of the Yokoi synergy upgrades (phases 1 to 4).
   node js/test/evelyn_yokoi_synergy_tests.js
   Plain ES5, no GPU, no large models: every model here is a few hundred bytes built in memory.
   Covers: ROY3 FLAG_MOE header + sparse MoE step, BITCOS, flash neuron bundling, PrefixKVTree,
   InfraRSI (contract, interleaved verify, experience bank), union-find EGraph, CodeShield, XGrammar,
   SelfSpeculativeMTP, EvelynPackHub (SimHash dedup, replaces[], source-fix refusal), BltEntropyPatcher,
   SocraticTutorLoop, surprise-gated MemT, EvelynHierPaint, TinyPxl1Model, export_play_bundle --list,
   and the evelyn_train LR schedule. */
(function () {
  "use strict";

  var path = require("path");
  var cp = require("child_process");
  var fs = require("fs");

  var J = path.join(__dirname, "..");
  function req(name) { return require(path.join(J, name)); }

  var T3 = req("evelyn_roy3.js");
  var Turbo = req("evelyn_turbo.js");
  var Rsi = req("evelyn_infra_rsi.js");
  var MMU = req("evelyn_neural_mmu.js");
  var Syn = req("evelyn_syntax_reasoner.js");
  var Spec = req("evelyn_speculate.js");
  var Hub = req("evelyn_pack_hub.js");
  var Soc = req("evelyn_socratic.js");
  var Mem = req("evelyn_memt_loop.js");
  var Paint = req("evelyn_hier_paint.js");
  var Pxl = req("evelyn_pxl1.js");

  var tests = [], passed = 0, failed = 0;
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }
  function near(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol) * Math.max(1, Math.abs(a), Math.abs(b)); }
  function throwsWith(fn, frag) {
    try { fn(); } catch (e) { return String(e && e.message || e).indexOf(frag) >= 0; }
    return false;
  }

  /* ---------- tiny ROY3 builder (dense, or MoE when moe is given) ---------- */
  function buildRoy3(moe) {
    var VOCAB = 97, CTX = 64, D = 16, L = 1, H = 2, HID = 32;
    var spec = { VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HID: HID, useRoPE: true, hasAssistantHeads: false, assistantOutputs: 0 };
    if (moe) spec.moe = moe;
    var hdr = T3.buildRoy3Header(spec);
    var h = T3.parseRoy3Header(hdr);
    var need = T3.roy3FileBytes(h);
    var buf = new ArrayBuffer(need);
    var view = new DataView(buf), off = h.headerBytes, r, c;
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
    if (moe) {
      var e;
      writeTable(moe.experts, D, 0.02);
      writeGains(moe.experts);
      for (e = 0; e < moe.experts; e++) { writeTable(moe.expHid, D, 0.02); writeTable(D, moe.expHid, 0.02); }
    } else {
      writeTable(HID, D, 0.02); writeTable(D, HID, 0.02);
    }
    writeGains(D);
    assertEq(off, need, "builder wrote exactly the file the header describes");
    return buf;
  }

  function loadModel(buf) {
    var m = new T3.Roy3Model();
    m.loadFromArrayBuffer(buf);
    return m;
  }

  function allFinite(a) {
    var i;
    for (i = 0; i < a.length; i++) if (!isFinite(a[i])) return false;
    return true;
  }

  /* ======================================================================
     1. ROY3: FLAG_MOE known, dense unchanged, undefined bits refused
     ====================================================================== */
  test("ROY3: FLAG_MOE is a known flag, other undefined bits are still refused", function () {
    assertEq(T3.FLAG_MOE, 8, "FLAG_MOE value");
    var dense = T3.buildRoy3Header({ VOCAB: 97, CTX: 64, D: 16, L: 1, H: 2, HID: 32, useRoPE: true });
    var hd = T3.parseRoy3Header(dense);
    assertEq(hd.moe, null, "dense header has no moe block");
    assertEq(dense.byteLength, T3.HEADER_BYTES, "dense header is exactly 24 bytes");
    assertEq(hd.headerBytes, T3.HEADER_BYTES, "dense body starts at byte 24");

    var spec = { experts: 4, topK: 2, expHid: 8, first: 0 };
    var moeHdr = T3.buildRoy3Header({ VOCAB: 97, CTX: 64, D: 16, L: 1, H: 2, HID: 32, useRoPE: true, moe: spec });
    var hm = T3.parseRoy3Header(moeHdr);
    assert(hm.moe && hm.moe.experts === 4 && hm.moe.topK === 2 && hm.moe.expHid === 8 && hm.moe.first === 0, "moe block parsed");
    assertEq(hm.headerBytes, T3.HEADER_BYTES + T3.MOE_EXT_BYTES, "MoE extension bytes follow the header");
    var rawFlags = new DataView(moeHdr).getUint16(20, true);
    assert((rawFlags & T3.FLAG_MOE) === T3.FLAG_MOE, "FLAG_MOE bit is set in the header");

    /* a bit that is not defined (0x20) is refused */
    var raw = new Uint8Array(T3.buildRoy3Header({ VOCAB: 97, CTX: 64, D: 16, L: 1, H: 2, HID: 32, useRoPE: true }));
    raw[20] |= 0x20;
    assert(throwsWith(function () { T3.parseRoy3Header(raw.buffer); }, "not defined"), "undefined flag bit 0x20 refused");

    /* an MoE header with topK > experts is refused */
    assert(throwsWith(function () {
      T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 97, CTX: 64, D: 16, L: 1, H: 2, HID: 32, useRoPE: true, moe: { experts: 2, topK: 3, expHid: 8, first: 0 } }));
    }, "MoE"), "topK > experts refused");
  });

  test("ROY3: a dense model still loads and steps; an MoE model loads, routes and gives finite logits", function () {
    var dense = loadModel(buildRoy3(null));
    assertEq(dense.moe, null, "dense model has no moe");
    dense.reset(); dense.step(32, 0);
    assert(allFinite(dense.score), "dense logits finite");

    var moe = loadModel(buildRoy3({ experts: 2, topK: 1, expHid: 8, first: 0 }));
    assert(moe.moe && moe.moe.experts === 2, "moe config kept on the model");
    moe.reset(); moe.step(32, 0);
    assert(allFinite(moe.score), "moe logits finite");
    var use = moe.moeUse[0], total = 0, i;
    for (i = 0; i < use.length; i++) total += use[i];
    assertEq(total, 1, "exactly topK=1 expert counted after one token");
    assert(moe._uncertainty && typeof moe._uncertainty.lastMargin === "number", "uncertainty slot exists");
  });

  /* ======================================================================
     2. Silicon core: BITCOS, flash neuron bundle, PrefixKVTree
     ====================================================================== */
  function makeTable(rows, cols, seed) {
    var w = new Int8Array(rows * cols), sc = new Float32Array(rows), r, c, v, s = seed || 1;
    for (r = 0; r < rows; r++) {
      sc[r] = 0.01 * (r + 1);
      for (c = 0; c < cols; c++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        v = (s >> 8) % 7 - 3;            /* -3..3, zeros included */
        w[r * cols + c] = v * 20;
      }
    }
    return { rows: rows, cols: cols, w: w, scale: sc };
  }

  test("BITCOS: packBitcosTable + matvecBitcos match the sign-only reference on a tiny int8 table", function () {
    assertEq(typeof T3.packBitcosTable, "function");
    assertEq(typeof T3.matvecBitcos, "function");
    var t = makeTable(5, 70, 3), x = new Float32Array(70), y = new Float32Array(5), r, c, i;
    for (i = 0; i < 70; i++) x[i] = Math.sin(i * 0.7) + 0.25;
    var packed = T3.packBitcosTable(t, { density: 0 });      /* keep every nonzero weight */
    T3.matvecBitcos(packed, x, y);
    for (r = 0; r < 5; r++) {
      var s = 0, sumAbs = 0, n = 0, a;
      for (c = 0; c < 70; c++) {
        a = t.w[r * 70 + c];
        if (a === 0) continue;
        s += (a < 0 ? -1 : 1) * x[c]; sumAbs += Math.abs(a); n++;
      }
      var ref = s * (t.scale[r] * (sumAbs / n));
      assert(near(y[r], ref, 1e-4), "row " + r + ": " + y[r] + " vs " + ref);
    }
    /* the default density prunes: fewer stored weights than the nonzero count */
    var pruned = T3.packBitcosTable(t);
    assert(pruned.nzOff[5] <= packed.nzOff[5], "default density never stores more weights");
  });

  test("Flash neuron bundle: runFlashBundledFFN equals the plain F2 relu(F1 h) and skips dead neurons", function () {
    assertEq(typeof Turbo.buildFlashNeuronBundle, "function");
    assertEq(typeof Turbo.runFlashBundledFFN, "function");
    var D = 12, HID = 20, f1 = makeTable(HID, D, 5), f2 = makeTable(D, HID, 9), h = new Float32Array(D), out = new Float32Array(D), i, j, r;
    for (i = 0; i < D; i++) h[i] = Math.cos(i * 1.3);
    var b = Turbo.buildFlashNeuronBundle(f1, f2);
    assertEq(b.hid, HID); assertEq(b.d, D);
    var live = Turbo.runFlashBundledFFN(b, h, out);
    var f32 = new Float32Array(1), ref = new Float64Array(D), liveRef = 0;
    for (j = 0; j < HID; j++) {
      var s = 0;
      for (i = 0; i < D; i++) s += f1.w[j * D + i] * h[i];
      f32[0] = s * f1.scale[j]; s = f32[0];
      if (!(s > 0)) continue;
      liveRef++;
      for (r = 0; r < D; r++) ref[r] += f2.w[r * HID + j] * s;
    }
    for (r = 0; r < D; r++) assert(near(out[r], ref[r] * f2.scale[r], 1e-5), "out[" + r + "]");
    assertEq(live, liveRef, "live neuron count");
    assert(live < HID, "some neurons are dead (that is what the bundle skips)");
    assertEq(b.total, HID, "total counter");
    assertThrows(function () { Turbo.buildFlashNeuronBundle(f1, makeTable(D + 1, HID, 2)); }, "mismatched tables refused");
  });

  function assertThrows(fn, msg) {
    var threw = false;
    try { fn(); } catch (e) { threw = true; }
    if (!threw) throw new Error(msg || "expected a throw");
  }

  test("PrefixKVTree: constructible; insert / match / restore reproduce the KV banks of a shared prefix", function () {
    var tree = new T3.PrefixKVTree();
    assert(tree && typeof tree.insert === "function" && typeof tree.match === "function" && typeof tree.restore === "function", "has the API");
    var m1 = loadModel(buildRoy3(null)), toks = [32, 40, 50, 41, 33, 45], i;
    m1.reset();
    for (i = 0; i < toks.length; i++) m1.step(toks[i], i, false);
    tree.insert(m1, toks, toks.length);
    assertEq(tree.match(toks).len, toks.length, "full prefix matches");
    assertEq(tree.match([32, 40, 50, 99, 99]).len, 3, "longest shared prefix");
    assertEq(tree.match([99]).len, 0, "no shared prefix");

    var m2 = loadModel(buildRoy3(null));
    assertEq(tree.restore(m2, toks), toks.length, "restore reports the prefix length");
    assertEq(m2.kvPrefixLen, toks.length, "model prefix length set");
    var D = m2.D, p, k, same = true;
    for (p = 0; p < toks.length && same; p++) {
      for (k = 0; k < D; k++) if (m1.kc[0][p * D + k] !== m2.kc[0][p * D + k] || m1.vc[0][p * D + k] !== m2.vc[0][p * D + k]) { same = false; break; }
      if (m1.ks[0][p] !== m2.ks[0][p] || m1.vs[0][p] !== m2.vs[0][p]) same = false;
    }
    assert(same, "restored KV equals the original for the prefix");
    var st = tree.stats();
    assert(st.nodes >= 2 && st.storedPositions >= toks.length, "stats count the stored prefix");
  });

  /* ======================================================================
     3. InfraRSI
     ====================================================================== */
  test("InfraRSI: contract freezes the scope and detects tampering", function () {
    var scope = { name: "t:sum", inputs: [1, 2, 3, 4], parity: 10 };
    var c = Rsi.initContract(scope);
    assert(c.crc > 0 && c.id.length === 8, "crc and 8 hex digit id");
    assert(c.check().ok, "frozen scope checks out");
    assert(c.check({ name: "t:sum", inputs: [1, 2, 3, 4], parity: 10 }).ok, "an equal copy checks out");
    assert(!c.check({ name: "t:sum", inputs: [1, 2, 3, 5], parity: 10 }).ok, "a changed input is detected");
    assert(!c.check({ name: "t:sum", inputs: [1, 2, 3, 4], parity: 11 }).ok, "a changed parity probe is detected");
    assert(c.parityMatches(10) && !c.parityMatches(11), "parity probe");
    assert(Object.isFrozen(c.scope), "scope is frozen");
    assertEq(Rsi.SIGMA_GATE, 2.5, "sigma gate");
  });

  test("InfraRSI: verifyInterleaved rejects wrong parity, accepts a verified faster twin, refuses a tampered contract", function () {
    var N = 4000;
    function slow() { var s = 0, i; for (i = 0; i < N; i++) s = (s + (i ^ (s >>> 2))) | 0; return 42; }
    function fast() { return 42; }
    function wrong() { return 41; }
    var r1 = Rsi.verifyInterleaved(slow, wrong, { rounds: 4, doctor: false });
    assert(!r1.ok && !r1.parityOk && /parity/.test(r1.reason), "wrong parity refused: " + r1.reason);

    var r2 = Rsi.verifyInterleaved(slow, fast, { rounds: 8, maxIters: 40, doctor: false });
    assert(r2.parityOk, "parity ok");
    assert(r2.ok && r2.sigma >= 2.5, "a far faster twin passes the 2.5 sigma gate (sigma " + r2.sigma.toFixed(1) + ", " + r2.reason + ")");
    assert(r2.speedup > 1, "speedup above 1");

    var scope = { name: "x", parity: 42 }, c = Rsi.initContract(scope);
    var r3 = Rsi.verifyInterleaved(slow, fast, { contract: c, scope: { name: "x", parity: 43 }, rounds: 2, doctor: false });
    assert(!r3.ok && !r3.contractOk, "tampered scope refused");
    var r4 = Rsi.verifyInterleaved(slow, function () { return 42; }, { contract: c, scope: scope, rounds: 2, doctor: false, mode: "notslower" });
    assert(r4.contractOk && r4.parityOk, "contract with a matching parity passes the parity stage");

    var d = Rsi.doctor({ samples: 6, targetMs: 0.1, force: true });
    assert(d.ok && d.noiseFloorMs >= 0 && typeof d.hw === "string", "doctor result");
  });

  test("InfraRSI: ExperienceBank is hardware tagged and keeps verdicts", function () {
    var b = new Rsi.ExperienceBank();
    b.record("blk:8", { ok: true, sigma: 3.1, gain: 0.2, payload: { block: 8 } });
    b.record("blk:8", { ok: true, sigma: 5.0, gain: 0.4, payload: { block: 8, better: true } });
    b.record("blk:32", { ok: false, sigma: 0.2 });
    b.record("blk:32", { ok: false, sigma: 0.1 });
    assertEq(b.size(), 4);
    assertEq(b.lookup("blk:8").length, 2, "lookup by key on this hardware");
    assertEq(b.bestFor("blk:8").sigma, 5.0, "best verified verdict");
    assert(b.knownBad("blk:32", 2) && !b.knownBad("blk:8", 1), "knownBad");
    var back = Rsi.ExperienceBank.fromJSON(JSON.parse(JSON.stringify(b.toJSON())));
    assertEq(back.size(), 4, "round trip");
    var other = new Rsi.ExperienceBank({ hw: "some-other-machine" });
    other.record("blk:8", { ok: true, sigma: 9 });
    assertEq(b.lookup("blk:8").length, 2, "another machine's entries do not mix in");
    assertEq(other.lookup("blk:8").length, 1);
  });

  /* ======================================================================
     4. E-Graph, CodeShield, XGrammar, SelfSpeculativeMTP
     ====================================================================== */
  test("EGraph: union-find proveEquivalent proves commutativity and refutes a wrong rewrite", function () {
    assertEq(typeof MMU.EGraph, "function", "EGraph exported");
    var ok = MMU.proveEquivalent("a * b", "b * a");
    assert(ok.equal && ok.proven, "a * b == b * a: " + ok.reason);
    var ok2 = MMU.proveEquivalent("x + 0", "x");
    assert(ok2.equal, "x + 0 == x");
    var bad = MMU.proveEquivalent("a - b", "b - a");
    assert(!bad.equal, "a - b != b - a");
    var unparsable = MMU.proveEquivalent("while (1) {}", "a");
    assert(!unparsable.equal, "text that is not arithmetic is not called equal");
  });

  test("CodeShield: blocks eval, and the cross-token split ev + al(", function () {
    var shield = new Syn.CodeShield();
    assert(!shield.scan("var r = eval('1+1');").ok, "eval caught");
    assert(!shield.scan("var f = \"ev\"+\"al(1)\";").ok || !shield.scan("x = \"ev\" + \"al\"").ok, "a split eval literal caught");
    assert(shield.scan("function add(a, b) { return a + b; }").ok, "clean code passes");
    assertEq(shield.blocksToken("var x = ev", "al(1)"), "eval", "token pair ev + al( blocked at the second token");
    assertEq(shield.blocksToken("var x = ", "a + b"), null, "an ordinary token is not blocked");

    /* premask: a toy vocabulary where token 5 is "al(1)" and the rest are harmless */
    var tokenizer = { vocab: ["", "", "x", "y", "z", "al(1)", "q", "w"] };
    var scores = new Float32Array(8), n = shield.premask(scores, 8, "var q = ev", tokenizer);
    assertEq(n, 1, "exactly one token blocked");
    assert(scores[5] <= -1e8 && scores[4] === 0, "the unsafe token is pushed down, the others stay");
    assertEq(shield.premask(new Float32Array(8), 8, "var q = ", tokenizer), 0, "nothing blocked without the ev prefix");
  });

  test("XGrammar: bitmasks are built once and forbid a closer with nothing open", function () {
    assertEq(typeof Syn.XGrammar, "function");
    var xg = new Syn.XGrammar({ vocab: 128 });
    assertEq(xg.vocab, 128);
    assertEq(xg.masks.length, 6, "six pushdown states");
    var id = 0, closeId = -1, openId = -1;
    for (id = 2; id < 128; id++) {
      if (xg.tokens[id] === ")") closeId = id;
      if (xg.tokens[id] === "(") openId = id;
    }
    assert(closeId > 0 && openId > 0, "the vocabulary has ( and )");
    function bit(state, t) { return (xg.masks[state][t >>> 5] >>> (t & 31)) & 1; }
    assertEq(bit(0, closeId), 0, ") is not allowed with an empty stack");
    assertEq(bit(0, openId), 1, "( is allowed with an empty stack");
    assertEq(bit(1, closeId), 1, ") is allowed after (");
  });

  test("SelfSpeculativeMTP: drafts a continuation from the learned n-gram table", function () {
    assertEq(typeof Spec.SelfSpeculativeMTP, "function");
    var m = new Spec.SelfSpeculativeMTP({ n: 4, minCount: 2 });
    assertEq(m.propose("the c", 8), "", "nothing learned yet: no draft");
    m.learn("the cat sat on the mat. the cat sat on the mat. the cat sat on the hat.");
    assert(m.size() > 0, "contexts learned");
    var d = m.propose("the c", 6);
    assert(d.length > 0 && d.indexOf("at") === 0, "drafts 'at ...' after 'the c', got " + JSON.stringify(d));
    assert(m.stats.drafts >= 1 && m.stats.proposed >= d.length, "stats count the draft");
    assertEq(m.propose("zz", 4), "", "a prefix shorter than the context gives no draft");
  });

  /* ======================================================================
     5. EvelynPackHub
     ====================================================================== */
  var LOOP_TEXT = "A loop repeats the same steps again and again until the count has run out and then the program stops and moves on";

  test("EvelynPackHub: SimHash drops a near-duplicate, replaces[] swaps a record, source fixes are refused by default", function () {
    var hub = new Hub.EvelynPackHub();
    var a = hub.ingest({ format: "epack", id: "packA", records: [
      { id: "r1", topic: "loops", text: LOOP_TEXT },
      { id: "r2", topic: "variables", text: "A variable is a named box that holds one value and you can look inside it or put a new value in later" }
    ] });
    assert(a.ok, "pack A ingested: " + a.error);
    assertEq(a.accepted.records, 2);

    var b = hub.ingest({ id: "packB", records: [
      { id: "r1b", topic: "loops", text: LOOP_TEXT + "." },
      { id: "r1", topic: "loops", text: "same id again" }
    ] });
    assert(b.ok, "pack B ingested");
    assertEq(b.accepted.records, 0, "both are duplicates");
    assertEq(b.duplicates.length, 2);
    assert(b.duplicates.some(function (d) { return d.reason === "simhash" && d.of === "r1" && d.hamming <= Hub.HAMMING_MAX; }), "simhash duplicate of r1");
    assert(b.duplicates.some(function (d) { return d.reason === "id"; }), "exact id duplicate");
    assertEq(hub.stats().items, 2, "hub unchanged by duplicates");

    var c = hub.ingest({ id: "packC", replaces: ["r1"], records: [
      { id: "r3", topic: "loops", text: LOOP_TEXT + " again" }
    ] });
    assert(c.ok && c.replaced.indexOf("r1") >= 0, "r1 listed as replaced");
    assertEq(c.accepted.records, 1, "the replacement is accepted even though it is near r1");
    assert(!hub.has("r1") && hub.has("r3") && hub.has("r2"), "r1 gone, r3 and r2 present");
    assertEq(c.seal && typeof c.seal.crc, "number", "MDL seal crc");

    var f = hub.ingest({ id: "packD", fixes: [{ name: "inc", candidateSource: "function (x) { return x + 1; }",
      good: [{ args: [1], expect: 2 }], bad: [{ args: [1], expectFail: 3 }] }] });
    assertEq(f.accepted.fixes, 0, "source fix refused when allowSourceFixes is off");
    assert(f.rejected.length === 1 && /allowSourceFixes|source/.test(f.rejected[0].reason), "reason names the switch: " + (f.rejected[0] && f.rejected[0].reason));

    var hub2 = new Hub.EvelynPackHub({ allowSourceFixes: true });
    var f2 = hub2.ingest({ id: "packE", fixes: [{ name: "evil", candidateSource: "function (x) { return \"ev\" + \"al(x)\"; }",
      good: [{ args: [1], expect: 1 }], bad: [{ args: [1], expectFail: 2 }] }] });
    assertEq(f2.accepted.fixes, 0, "cross-token eval refused");
    assert(/denied token/.test(f2.rejected[0].reason), "scanSource denial: " + f2.rejected[0].reason);
    assert(Hub.scanSource("function (x) { return x + 1; }") === null, "a plain function passes the scan");

    var art = hub.compileArtifacts({});
    assert(art && art.modules && art.eshf && art.tokenizer && art.synth, "compileArtifacts returns every section");
  });

  test("EvelynPackHub: ingest is atomic and bad packs are refused", function () {
    var hub = new Hub.EvelynPackHub();
    assert(!hub.ingest(null).ok, "null refused");
    assert(!hub.ingest({ records: [] }).ok, "no id refused");
    assert(!hub.ingest({ id: "z", format: "other" }).ok, "unknown format refused");
    assert(!hub.ingestJSON("{not json").ok, "bad JSON refused");
    assertEq(hub.stats().items, 0, "nothing was added");
  });

  /* ======================================================================
     6. Socratic tutor, BLT patcher, reward-hack audit
     ====================================================================== */
  test("BltEntropyPatcher: repairs typos, keeps known words and quoted text", function () {
    var p = new Soc.BltEntropyPatcher();
    var r = p.normalize("I wnat to drwa a squre", { mode: "prose" });
    assert(typeof r.text === "string" && r.changed, "typos are repaired: " + JSON.stringify(r.text));
    var clean = p.normalize("I want to draw a square", { mode: "prose" });
    assertEq(clean.text, "I want to draw a square", "clean text is untouched");
    var quoted = p.normalize("PRINT \"helo wrld\"", { mode: "code" });
    assert(quoted.text.indexOf("\"helo wrld\"") >= 0, "text inside quotes is never changed");
    assert(p.typoRate("I wnat to drwa") > p.typoRate("I want to draw"), "typo rate rises with typos");
    assert(typeof Soc.phoneticKey("kitten") === "string" && Soc.editDistance("cat", "cut", 3) === 1, "helpers");
  });

  test("SocraticTutorLoop: asks, hints, then steps back; hides the reading level; drives the state bus", function () {
    var bus = new Soc.UniversalStateBus();
    var visuals = [];
    var loop = new Soc.SocraticTutorLoop({ bus: bus, visualHook: function (v) { visuals.push(v); } });
    var r1 = loop.respond("how do i make it repeat", {});
    assertEq(r1.concept, "loop", "concept detected from the words");
    assertEq(r1.move, "question", "first move is a question");
    assert(typeof r1.reply === "string" && r1.reply.length > 0, "a reply");
    var r2 = loop.respond("it does not work", { concept: "loop", correct: false, error: "no END" });
    assertEq(r2.move, "question", "first miss: a guiding question");
    var r3 = loop.respond("still broken", { concept: "loop", correct: false, error: "no END" });
    assertEq(r3.move, "hint", "second miss: a hint");
    var r4 = loop.respond("it works now", { concept: "loop", correct: true });
    assertEq(r4.move, "affirm", "a correct run is affirmed");
    var pub = loop.publicState();
    assert(pub.turns === 4 && !("level" in pub) && !("band" in pub), "public state hides the reading level");
    assert(typeof loop.debug().level === "number", "debug shows the level (teacher only)");
    assertEq(bus.get("move"), "affirm", "the bus holds the last move");
    var easy = Soc.readingGrade("The cat sat on the mat. It is a big cat."), hard = Soc.readingGrade("Notwithstanding considerable circumstantial uncertainty, administrators reconsidered institutional arrangements.");
    assert(typeof easy === "number" && typeof hard === "number" && easy < hard, "readingGrade orders easy below hard (" + easy + " < " + hard + ")");
  });

  test("Reward-hack audit flags tampering and hard-coded answers; TRC miner needs a sandbox", function () {
    var items = [
      { id: "ok", source: "LET a = 2\nPRINT a * 3", expect: ["6"], mustCompute: true },
      { id: "hard", source: "PRINT 1\nPRINT 2\nPRINT 3", expect: ["1", "2", "3"], mustCompute: true },
      { id: "tamper", source: "PRINT expect", expect: ["x"] },
      { prompt: "what is 2+2", target: "four" },
      { prompt: "what is 2+2", target: "five" }
    ];
    var a = Soc.auditForRewardHacking(items);
    var flaggedIds = a.flagged.map(function (f) { return f.item.id; });
    assert(flaggedIds.indexOf("hard") >= 0, "hard-coded output flagged");
    assert(flaggedIds.indexOf("tamper") >= 0, "tamper word flagged");
    assert(flaggedIds.indexOf("ok") < 0, "an honest task is not flagged");
    assert(a.counts["conflicting-target"] >= 1, "conflicting targets flagged");
    var m = Soc.mineSandboxTraces([{ id: "t", source: "PRINT 1", expect: ["1"] }], { sandbox: null });
    assert(m && Object.prototype.toString.call(m.pairs) === "[object Array]", "miner returns a pairs array");
  });

  /* ======================================================================
     7. MemT surprise gate
     ====================================================================== */
  function unit(D, seed) {
    var v = new Float32Array(D), i, s = 0;
    for (i = 0; i < D; i++) { v[i] = Math.sin((i + 1) * (seed + 1) * 0.37); s += v[i] * v[i]; }
    s = 1 / Math.sqrt(s);
    for (i = 0; i < D; i++) v[i] *= s;
    return v;
  }
  function bytesEqual(a, b) {
    var i;
    if (a.length !== b.length) return false;
    for (i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  test("MemT surprise gate: off = every write as before, on = confident tokens are skipped", function () {
    var g = new Mem.SurpriseGate();
    assert(g.allow(100) && g.allow(undefined), "gate off writes everything");
    g.set(2.0);
    assert(!g.allow(5) && g.allow(0.5) && g.allow(undefined), "gate on: margin 5 skipped, 0.5 written, unknown written");
    var st = g.stats();
    assertEq(st.skipped, 1, "one skip counted");

    var a = new Mem.NativeMemoryBlock({ inDim: 16, memDim: 16, channels: 2, banks: 2, seed: "gate" });
    var b = new Mem.NativeMemoryBlock({ inDim: 16, memDim: 16, channels: 2, banks: 2, seed: "gate" });
    b.setSurpriseGate(false);
    var i;
    for (i = 0; i < 6; i++) { a.commit(unit(16, i)); b.commit(unit(16, i), 99); }
    assert(bytesEqual(a.exportState(), b.exportState()), "gate off: same bytes with or without a margin");
    assertEq(a.writes, 6);

    var c = new Mem.NativeMemoryBlock({ inDim: 16, memDim: 16, channels: 2, banks: 2, seed: "gate" });
    c.setSurpriseGate(2.0);
    var before = c.exportState();
    assertEq(c.commit(unit(16, 1), 9.0), false, "a confident token is not written");
    assert(bytesEqual(before, c.exportState()) && c.writes === 0, "memory untouched by a gated token");
    assertEq(c.commit(unit(16, 1), 0.3), true, "a surprising token is written");
    assertEq(c.writes, 1);
    assertEq(c.commitMany([unit(16, 2), unit(16, 3)], [8, 1]), 1, "commitMany reports how many were written");
  });

  /* ======================================================================
     8. Painting
     ====================================================================== */
  test("EvelynHierPaint: paint returns Uint8Array w*h*4, deterministic, every scene paints", function () {
    var w = 24, h = 16, d = Paint.paint(w, h, { scene: "island", seed: 3 });
    assert(d instanceof Uint8Array, "Uint8Array");
    assertEq(d.length, w * h * 4, "length w*h*4");
    var d2 = Paint.paint(w, h, { scene: "island", seed: 3 });
    assert(bytesEqual(d, d2), "same seed, same pixels");
    var i, nonzeroAlpha = 0, nonBlack = 0;
    for (i = 0; i < d.length; i += 4) { if (d[i + 3] > 0) nonzeroAlpha++; if (d[i] + d[i + 1] + d[i + 2] > 0) nonBlack++; }
    assert(nonzeroAlpha > 0 && nonBlack > 0, "the picture has colour");
    var scenes = Paint.listScenes(), s;
    assert(scenes.length >= 2, "scenes listed");
    for (s = 0; s < scenes.length; s++) assertEq(Paint.paint(8, 8, { scene: scenes[s] }).length, 8 * 8 * 4, "scene " + scenes[s]);
    assert(throwsWith(function () { Paint.paint(8, 8, { scene: "no-such-scene" }); }, "unknown scene"), "unknown scene refused");
  });

  test("TinyPxl1Model: procedural fallback gives an RGBA buffer; random weights run the 1-step forward pass", function () {
    var m = new Pxl.TinyPxl1Model({ size: 32 });
    assert(!m.loaded, "no weights loaded");
    var p = m.generate(2, 7);
    assertEq(p.length, 32 * 32 * 4, "procedural sprite is size*size*4");
    var i, opaque = 0;
    for (i = 3; i < p.length; i += 4) if (p[i] > 0) opaque++;
    assert(opaque > 0, "the sprite has opaque pixels");
    assert(bytesEqual(p, m.generate(2, 7)), "deterministic for a seed and class");
    var info = m.info();
    assert(info.nfe === 1 && info.cfg === 1 && info.vae === 0, "1 NFE, CFG 1, no VAE");

    m.randomInit(5);
    m.loaded = true;
    var g = m.generate(1, 3);
    assertEq(g.length, 32 * 32 * 4, "forward pass output size");
    var buf = m.toArrayBuffer();
    assertEq(buf.byteLength, Pxl.fileBytes(m.shape), "blob size matches the header");
    var m2 = new Pxl.TinyPxl1Model();
    m2.loadFromArrayBuffer(buf);
    assert(bytesEqual(g, m2.generate(1, 3)), "a saved and reloaded model gives the same picture");
  });

  /* ======================================================================
     9. export_play_bundle, trainer LR schedule
     ====================================================================== */
  test("export_play_bundle.mjs --list runs and names the Play Studio, writing nothing", function () {
    var script = path.join(J, "..", "tools", "export_play_bundle.mjs");
    assert(fs.existsSync(script), "script exists");
    var outDir = path.join(J, "..", "dist_play");
    var existedBefore = fs.existsSync(outDir);
    var r = cp.spawnSync(process.execPath, [script, "--list"], { encoding: "utf8", timeout: 20000 });
    assertEq(r.status, 0, "exit code (stderr: " + (r.stderr || "").slice(0, 200) + ")");
    assert(/play_studio\.html/.test(r.stdout || ""), "output lists play_studio.html");
    assertEq(fs.existsSync(outDir), existedBefore, "--list did not create dist_play");
  });

  test("evelyn_train: module loads; LR schedule is 50% constant then a linear cooldown to 0.01x", function () {
    var Train = req("evelyn_train.js");
    assertEq(typeof Train.EvelynTrainer, "function");
    assertEq(typeof Train.lrSchedule, "function");
    assertEq(Train.lrSchedule(0.1, 0, 10), 0.1, "epoch 0 at the base rate");
    assertEq(Train.lrSchedule(0.1, 4, 10), 0.1, "still constant before the half way point");
    assert(Train.lrSchedule(0.1, 5, 10) === 0.1, "cooldown starts at 50%");
    var late = Train.lrSchedule(0.1, 9, 10), mid = Train.lrSchedule(0.1, 7, 10);
    assert(late < mid && mid < 0.1, "monotone cooldown");
    assert(near(Train.lrSchedule(0.1, 10, 10), 0.001, 1e-9), "reaches 0.01 x the base rate at the end");
    var split = Train.splitHoldOut([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assertEq(split.train.length + split.hold.length, 10, "hold-out split keeps every row");
  });

  /* ---------- runner ---------- */
  var t0 = Date.now();
  var i;
  for (i = 0; i < tests.length; i++) {
    try {
      tests[i].fn();
      passed++;
      console.log("ok   " + tests[i].name);
    } catch (e) {
      failed++;
      console.log("FAIL " + tests[i].name + ": " + (e && e.message ? e.message : e));
    }
  }
  console.log("evelyn_yokoi_synergy_tests: " + passed + " passed, " + failed + " failed, " + tests.length + " total (" + (Date.now() - t0) + " ms)");
  process.exit(failed ? 1 : 0);
})();
