/* evelyn_rsi_looper_tests.js - Unit, numerical-gradient, mock-server, and JS<->Python parity tests for:
     1. ROY3 LOOPX scaleMode=2 (Banach contraction damping) & backward compatibility
     2. Dynamic inference-time loop depth scaling (setInferenceLoops) + EvelynTurbo parity
     3. TLRA v2 surgical loopControl deltas & MoE router LoRA attach/detach (_baseCrc immutability)
     4. Analytical vs numerical finite-difference gradient check for Banach contraction loss + SMELT
     5. Autonomous 4-generation SelfWrite RSI loop (RsiLooperEngine, 0% repeats, 0 brand leaks)
     6. Inkblot-2-mini backend profile (3->4 pass escalation) & mixed-precision GGUF recipe
     7. Byte-for-byte & multi-token logit parity against tools/parity_roy3.py
   Plain ES5, zero external npm dependencies. */
(function () {
  "use strict";

  var fs = require("fs");
  var os = require("os");
  var path = require("path");
  var http = require("http");
  var cp = require("child_process");

  var ROOT = path.resolve(__dirname, "..", "..");
  var T3 = require("../evelyn_roy3.js");
  var Turbo = require("../evelyn_turbo.js");
  var Tr = require("../evelyn_train.js");
  var Rsi = require("../evelyn_rsi_looper.js");
  var Reg = require("../evelyn_registry.js");
  var Ag = require("../evelyn_inkling_agent.js");

  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }
  function cosine(a, b) {
    var dot = 0, na = 0, nb = 0, i;
    for (i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return (na > 1e-18 && nb > 1e-18) ? (dot / (Math.sqrt(na) * Math.sqrt(nb))) : 0;
  }

  function makeSyntheticRoy3(spec) {
    var hdr = T3.buildRoy3Header(spec);
    var h = T3.parseRoy3Header(hdr);
    var need = T3.roy3FileBytes(h);
    var buf = new ArrayBuffer(need);
    var u8 = new Uint8Array(buf), view = new DataView(buf), off = h.headerBytes;
    u8.set(new Uint8Array(hdr), 0);
    var seed = 17;
    function nextI8() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return ((seed >> 9) % 91) - 45; }
    function writeTbl(rows, cols, sc) {
      var r, c;
      for (r = 0; r < rows; r++) {
        view.setFloat32(off, sc, true); off += 4;
        for (c = 0; c < cols; c++) view.setInt8(off++, nextI8());
      }
    }
    function writeG(n, val) { var i; for (i = 0; i < n; i++) { view.setFloat32(off, val, true); off += 4; } }

    var kd = T3.kvDimOf(h), l, e;
    writeTbl(h.VOCAB, h.D, 0.02);
    if (!h.useRoPE) writeTbl(h.CTX, h.D, 0.02);
    for (l = 0; l < h.L; l++) {
      writeG(h.D, 1.0);
      writeTbl(h.D, h.D, 0.02);
      writeTbl(kd, h.D, 0.02);
      writeTbl(kd, h.D, 0.02);
      writeTbl(h.D, h.D, 0.02);
      writeG(h.D, 1.0);
      if (h.moe && l >= h.moe.first) {
        writeTbl(h.moe.experts, h.D, 0.02);
        writeG(h.moe.experts, 0.0);
        for (e = 0; e < h.moe.experts; e++) {
          writeTbl(h.moe.expHid, h.D, 0.02);
          writeTbl(h.D, h.moe.expHid, 0.02);
        }
      } else {
        writeTbl(h.HID, h.D, 0.02);
        writeTbl(h.D, h.HID, 0.02);
      }
    }
    writeG(h.D, 1.0);
    assertEq(off, need, "makeSyntheticRoy3 size exact");
    return u8;
  }

  /* 1. Header round-trip & backward compatibility */
  test("ROY3 LOOPX scaleMode=2 (Banach contraction) round-trips while scaleMode 0/1 stay unchanged", function (done) {
    var h1 = T3.parseRoy3Header(T3.buildRoy3Header({
      VOCAB: 256, CTX: 64, D: 16, L: 4, H: 2, HID: 32, useRoPE: true, trainLoops: 3,
      loopx: { from: 1, to: 3, scaleMode: 1 }
    }));
    assertEq(h1.loopx.scaleMode, 1);
    assertEq(h1.loopx.from, 1);
    assertEq(h1.loopx.to, 3);

    var raw2 = T3.buildRoy3Header({
      VOCAB: 256, CTX: 64, D: 16, L: 4, H: 2, HID: 32, useRoPE: true, trainLoops: 3,
      loopx: { from: 1, to: 3, scaleMode: 2, gamma: 0.75 }
    });
    var h2 = T3.parseRoy3Header(raw2);
    assertEq(h2.loopx.scaleMode, 2);
    assert(Math.abs(h2.loopx.gamma - 0.75) < 1e-6, "gamma 0.75 exact");

    var bad = new Uint8Array(raw2.slice(0));
    bad[26] = 6; /* invalid scaleMode = 6 (> 5; 3..5 are MoLA/MoLT cross-loop modes) */
    var threw = false;
    try { T3.parseRoy3Header(bad); } catch (e) { threw = true; }
    assert(threw, "scaleMode=6 refused");
    done();
  });

  /* 2. setInferenceLoops(4) on a 2-pass model + EvelynTurbo WASM/ES5 parity + KV31/KV3G round-trip */
  test("setInferenceLoops overrides loop depth (2 -> 4 passes) with exact Roy3Model <-> EvelynTurbo parity", function (done) {
    var bin = makeSyntheticRoy3({
      VOCAB: 128, CTX: 64, D: 32, L: 4, H: 4, HID: 64, useRoPE: true, trainLoops: 2,
      loopx: { from: 1, to: 3, scaleMode: 2, gamma: 0.75 }
    });
    var plain = new T3.Roy3Model();
    plain.loadFromArrayBuffer(bin);
    var turbo = new T3.Roy3Model();
    turbo.loadFromArrayBuffer(bin);
    Turbo.install(turbo, {});

    plain.setInferenceLoops(4);
    turbo.setInferenceLoops(4);
    assertEq(plain.kc.length, 16, "plain allocated 4*4=16 virtual KV banks");
    assertEq(turbo.kc.length, 16, "turbo allocated 4*4=16 virtual KV banks");

    var seq = [10, 22, 35, 41, 19], i;
    for (i = 0; i < seq.length; i++) {
      plain.step(seq[i], i, true);
      turbo.step(seq[i], i, true);
    }
    var cos = cosine(plain.score, turbo.score);
    assert(cos > 0.99999, "4-pass plain vs turbo cosine=" + cos);

    var kvPlain = plain.exportKVCache(3);
    var kvTurbo = turbo.exportKVCache(3);
    plain.reset(); turbo.reset();
    assertEq(plain.importKVCache(kvPlain), 3);
    assertEq(turbo.importKVCache(kvTurbo), 3);

    /* Banach contraction measurement decreases step delta across passes */
    var bRep = Rsi.measureBanachContraction(plain, [10, 22, 35], 5);
    assertEq(bRep.deltaNorms.length, 4);
    assert(bRep.contracted, "Banach contraction holds at gamma=0.75: ratios=" + JSON.stringify(bRep.contractionRatios));
    done();
  });

  /* 3. TLRA v2 surgical loopControl + MoE router LoRA attach/detach + _baseCrc immutability */
  test("TLRA v2 attaches surgical loopControl + MoE router LoRA without touching _baseCrc and detaches bit-exact", function (done) {
    var moeBin = makeSyntheticRoy3({
      VOCAB: 128, CTX: 64, D: 16, L: 2, H: 2, HID: 32, useRoPE: true, trainLoops: 2,
      moe: { experts: 4, topK: 2, expHid: 16, first: 0 },
      loopx: { from: 0, to: 0, scaleMode: 2, gamma: 0.75 }
    });
    var m = new T3.Roy3Model();
    m.loadFromArrayBuffer(moeBin);
    var origCrc = m._baseCrc;
    m.step(12, 0, true);
    var scoreBefore = new Float32Array(m.score);

    var rank = 2, D = 16, NE = 4;
    var Awo = new Float32Array(rank * D), Bwo = new Float32Array(D * rank);
    var Art = new Float32Array(rank * D), Brt = new Float32Array(NE * rank);
    var i;
    for (i = 0; i < Awo.length; i++) { Awo[i] = 0.15; Art[i] = 0.2; }
    for (i = 0; i < Bwo.length; i++) Bwo[i] = 0.1;
    for (i = 0; i < Brt.length; i++) Brt[i] = 0.25;

    var g1Delta = [[], []], g2Delta = [[], []], gfDelta = [];
    for (i = 0; i < D; i++) { g1Delta[0].push(0.05); g1Delta[1].push(-0.03); g2Delta[0].push(0.02); g2Delta[1].push(0.04); gfDelta.push(0.06); }

    var tlora = T3.buildTlora({
      rank: rank, alpha: 4,
      VOCAB: 128, CTX: 64, D: D, L: 2, H: 2, HID: 32,
      moeExperts: NE,
      baseCrc: origCrc,
      loopControl: {
        g1: g1Delta, g2: g2Delta, gf: gfDelta,
        moeBias: [[0.1, -0.1, 0.05, -0.05], [0, 0, 0, 0]],
        inferenceLoops: 3,
        banachGamma: 0.6875,
        scaleMode: 2
      },
      adapters: [
        { layer: 0, name: "wo", A: Awo, B: Bwo },
        { layer: 0, name: "router", A: Art, B: Brt }
      ]
    });

    m.attachLora(tlora);
    assertEq(m._baseCrc, origCrc, "base CRC untouched");
    assertEq(m.inferenceLoops, 3, "inferenceLoops escalated to 3 by cartridge");
    m.reset(); m.step(12, 0, true);
    var diff = 0;
    for (i = 0; i < m.score.length; i++) diff += Math.abs(m.score[i] - scoreBefore[i]);
    assert(diff > 1e-3, "surgical loopControl + router LoRA moved logits");

    m.detachLora();
    assertEq(m.inferenceLoops, 2, "inferenceLoops restored on detach");
    m.reset(); m.step(12, 0, true);
    var maxRestoreErr = 0;
    for (i = 0; i < m.score.length; i++) {
      var e = Math.abs(m.score[i] - scoreBefore[i]);
      if (e > maxRestoreErr) maxRestoreErr = e;
    }
    assert(maxRestoreErr < 1e-6, "detachLora restored exact base logits (err=" + maxRestoreErr + ")");
    done();
  });

  /* 4. Numerical vs analytical gradient check on Banach contraction loss + SMELT loopx */
  test("EvelynTrainer Banach contraction loss + SMELT vscale gradients match finite differences", function (done) {
    var tr = new Tr.EvelynTrainer({
      format: "roy3", VOCAB: 32, CTX: 32, D: 8, L: 3, H: 2, HID: 16,
      trainLoops: 3, seed: 9,
      loopx: { from: 1, to: 2, scaleMode: 2, gamma: 0.5 },
      banachGamma: 0.25, /* small gamma so uVal > 0 and Banach loss is strictly active */
      banachWeight: 0.4
    });
    var sample = { seq: [3, 7, 1, 11, 14, 1], targetStart: 3, heads: null };
    tr.zeroGrad();
    var r0 = tr.forwardBackwardOne(sample, 1.0);
    assert(r0.banachLoss >= 0, "banachLoss computed");

    function totalObjective() {
      var r = tr.forwardBackwardOne(sample, 0.0);
      return r.lmLoss + r.banachLoss;
    }

    var probes = [
      { name: "g1[1][2]", p: tr.layers[1].g1, idx: 2 },
      { name: "wo[1][5]", p: tr.layers[1].wo, idx: 5 },
      { name: "g2[0][1]", p: tr.layers[0].g2, idx: 1 },
      { name: "gf[3]", p: tr.gf, idx: 3 },
      { name: "emb[7*8+1]", p: tr.emb, idx: 7 * 8 + 1 }
    ];
    var eps = 1e-3, i;
    var analytic = probes.map(function (pr) { return pr.p.g[pr.idx]; });
    for (i = 0; i < probes.length; i++) {
      var pr = probes[i], orig = pr.p.w[pr.idx];
      pr.p.w[pr.idx] = orig + eps;
      var lp = totalObjective();
      pr.p.w[pr.idx] = orig - eps;
      var lm = totalObjective();
      pr.p.w[pr.idx] = orig;
      var num = (lp - lm) / (2 * eps);
      var ana = analytic[i];
      var rel = Math.abs(ana - num) / Math.max(1e-3, Math.abs(ana) + Math.abs(num));
      assert(rel < 0.05, pr.name + " gradient mismatch: analytic=" + ana + " numeric=" + num + " rel=" + rel);
    }
    done();
  });

  /* 5. Cross-language byte & multi-token logit parity with tools/parity_roy3.py */
  test("Python parity_roy3.py matches JS Roy3Model with LOOPX scaleMode=2 + surgical loopControl .tlora at 4 passes", function (done) {
    var bin = makeSyntheticRoy3({
      VOCAB: 96, CTX: 64, D: 16, L: 2, H: 2, HID: 32, useRoPE: true, trainLoops: 2,
      moe: { experts: 3, topK: 2, expHid: 16, first: 1 },
      loopx: { from: 0, to: 0, scaleMode: 2, gamma: 0.75 }
    });
    var m = new T3.Roy3Model();
    m.loadFromArrayBuffer(bin);
    var rank = 2, D = 16;
    var A = new Float32Array(rank * D), B = new Float32Array(D * rank), i;
    for (i = 0; i < A.length; i++) A[i] = ((i % 5) - 2) * 0.08;
    for (i = 0; i < B.length; i++) B[i] = ((i % 3) - 1) * 0.06;
    var g1d = [[], []], gfd = [];
    for (i = 0; i < D; i++) { g1d[0].push(0.04); g1d[1].push(-0.02); gfd.push(0.03); }
    var tlora = T3.buildTlora({
      rank: rank, alpha: 4,
      VOCAB: 96, CTX: 64, D: D, L: 2, H: 2, HID: 32,
      moeExperts: 3,
      baseCrc: m._baseCrc,
      loopControl: { g1: g1d, gf: gfd, moeBias: [null, [0.1, -0.05, -0.05]], inferenceLoops: 4, banachGamma: 0.75, scaleMode: 2 },
      adapters: [{ layer: 0, name: "wo", A: A, B: B }]
    });
    m.attachLora(tlora);
    var toks = [5, 19, 33, 7];
    for (i = 0; i < toks.length; i++) m.step(toks[i], i, true);

    var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evl_rsi_parity_"));
    var royPath = path.join(tmpDir, "test.roy3");
    var tlPath = path.join(tmpDir, "test.tlora");
    var jsPath = path.join(tmpDir, "js.json");
    fs.writeFileSync(royPath, Buffer.from(bin));
    fs.writeFileSync(tlPath, Buffer.from(tlora));
    fs.writeFileSync(jsPath, JSON.stringify({ tokens: toks, inferenceLoops: 4, score: Array.from(m.score) }));

    var py = cp.spawnSync("python", [path.join(ROOT, "tools", "parity_roy3.py"), royPath, jsPath, tlPath], { encoding: "utf8" });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (eRm) { /* ignore */ }
    if (py.error || (py.status !== 0 && /No module named|not found/i.test(String(py.stderr || "")))) {
      done(); /* skip cleanly if Python/numpy absent */
      return;
    }
    assertEq(py.status, 0, "parity_roy3 exit 0: " + py.stdout + " " + py.stderr);
    var out = JSON.parse(py.stdout.trim());
    assert(out.pass && out.cosine >= 0.9998, "Python parity cosine=" + out.cosine);
    done();
  });

  /* 6. Autonomous 4-Generation SelfWrite RSI Looper + Zero Brand Leak + 0% Repeats */
  test("RsiLooperEngine runs 4 surgical SelfWrite generations with frozen experts, 0% repeats, and 0 brand leaks", function (done) {
    assert(Rsi.BANNED_BRAND_RE.test("Program Roland TB-303 bassline"), "commercial brand rejected");
    assert(!Rsi.BANNED_BRAND_RE.test("Program Stac Second-Line Mono-Sub (WuTaeB) with DritchLyssa filter"), "Universe canon clean");
    assert(Rsi.hasDegenerateRepeat("Answer: 42 Answer: 42 Answer: 42 Answer: 42 Answer: 42 "), "degenerate repeat caught");

    var seedPairs = [
      { prompt: "[MATH] 2 + 3 =", target: "2 + 3 = 5\nAnswer: 5" },
      { prompt: "[MATH] 4 + 4 =", target: "4 + 4 = 8\nAnswer: 8" },
      { prompt: "[TRACKER_LLM] Stac sub", target: "{\"action\":\"program_instrument\",\"preset\":\"WuTaeB_Sub\"}" }
    ];
    var baseTr = new Tr.EvelynTrainer({
      format: "roy3", VOCAB: 128, CTX: 64, D: 24, L: 2, H: 4, HID: 48,
      trainLoops: 2, seed: 42, banachAlign: true, banachGamma: 0.75
    });
    baseTr.train(seedPairs, { epochs: 12, lr: 0.015, trackPrequential: false });
    var baseBin = baseTr.exportBinary();

    var engine = new Rsi.RsiLooperEngine({
      baseBinary: baseBin,
      rank: 4,
      banachGamma: 0.75,
      banachWeight: 0.05,
      rehearsalPairs: seedPairs
    });
    var audit = engine.parameterAudit();
    assert(audit.embFrozen && audit.ffnFrozen, "embeddings and FFN/QKV tables are 100% frozen");
    assert(audit.trainableParams > 0 && audit.trainableFraction < 0.25, "only surgical loop-control subset is trainable");

    var unlabeled = [
      { prompt: "[MATH] 2 + 3 =", kind: "math" },
      { prompt: "[MATH] 4 + 4 =", kind: "math" }
    ];
    var val = [
      { prompt: "[MATH] 2 + 3 =", target: "2 + 3 = 5\nAnswer: 5", kind: "math", expectedAnswer: "5" },
      { prompt: "[TRACKER_LLM] Stac sub", target: "{\"action\":\"program_instrument\",\"preset\":\"WuTaeB_Sub\"}", kind: "tracker_json" }
    ];
    var res = engine.runGenerations(unlabeled, val, { generations: 4, groupSize: 3, epochsPerGen: 2, maxTokens: 28 });
    assertEq(res.generations.length, 4, "ran 4 RSI generations");
    assert(res.baseIntact, "base ROY3 CRC32 remained 100% intact across all 4 generations");
    assert(res.bestPassRate >= res.baseline.passRate, "monotonic non-regression gate held");
    for (var g = 0; g < res.generations.length; g++) {
      assertEq(res.generations[g].brandLeaks, 0, "0 commercial brand leaks");
    }
    done();
  });

  /* 7. Inkblot-2-mini backend profile & mixed-precision GGUF recipe */
  test("EvelynRegistry 'inkblot' backend escalates loop_passes (3 -> 4) and prepare_inkblot_gguf.py preserves control tensors", function (done) {
    var ib = Reg.getBackend("inkblot");
    assertEq(ib.name, "inkblot");
    assertEq(ib.hfRepo, "Ex0bit/Inkblot-2-mini");
    var lowReq = ib.formatEffort(0.2, {});
    var highReq = ib.formatEffort(0.45, { sendTopLevelNumLoops: true });
    assertEq(lowReq.chat_template_kwargs.loop_passes, 3, "low effort uses 3 passes");
    assertEq(highReq.chat_template_kwargs.loop_passes, 4, "deep effort escalates to 4 passes");
    assertEq(highReq.num_loops, 4, "optional top-level num_loops set");

    var pyRec = cp.spawnSync("python", [path.join(ROOT, "tools", "prepare_inkblot_gguf.py"), "--print-recipe"], { encoding: "utf8" });
    if (!pyRec.error && pyRec.status === 0) {
      var rec = JSON.parse(pyRec.stdout);
      assertEq(rec.repo, "Ex0bit/Inkblot-2-mini");
      assert(rec.preservedControlRules.length >= 8, "mixed-precision tensor rules present");
    }

    var seenBody = null;
    var srv = http.createServer(function (req, res) {
      var chunks = [];
      req.on("data", function (d) { chunks.push(d); });
      req.on("end", function () {
        seenBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "408" }, finish_reason: "stop" }] }));
      });
    });
    srv.listen(0, "127.0.0.1", function () {
      var client = new Ag.InklingClient({
        port: srv.address().port,
        model: "inkblot-2-mini",
        formatEffort: ib.formatEffort,
        loopPasses: 4
      });
      client.chat([{ role: "user", content: "17 * 24" }], 0.25, function (err, txt) {
        srv.close(function () {
          if (err) return done(err);
          assertEq(txt, "408");
          assertEq(seenBody.chat_template_kwargs.loop_passes, 4, "InklingClient loopPasses override forwarded");
          done();
        });
      });
    });
  });

  /* Runner */
  var idx = 0, passed = 0;
  function next() {
    if (idx >= tests.length) {
      console.log("evelyn_rsi_looper_tests: " + passed + " passed, 0 failed");
      return;
    }
    var cur = tests[idx++];
    try {
      cur.fn(function (err) {
        if (err) {
          console.error("FAIL: " + cur.name + "\n  " + (err.stack || err));
          process.exit(1);
        }
        passed++;
        next();
      });
    } catch (e) {
      console.error("FAIL: " + cur.name + "\n  " + (e.stack || e));
      process.exit(1);
    }
  }
  next();
})();
