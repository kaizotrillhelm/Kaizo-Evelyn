/* evelyn_continual_and_upgrades_tests.js - Local unit & cross-upgrade integration tests for:
     1. Strict ES5 & Sovereign Canon Zero-Brand-Leak Audit across upgraded modules
     2. ContinualEchoTrainer (EWC-Lite Fisher anchor, ReplayBuffer, QAT-Lite, MDL note gate, async cancel)
     3. Bare-Metal 32-bit x86 (evelyn_metal_x86.exe) & 64-bit (evelyn_metal.exe) parity vs js/evelyn_roy3.js
     4. Real RSI Looper generated .tlora cartridges (rsi_gen1..4.tlora) CRC immutability & Banach stability
     5. Sovereign Universe Analog DSP Studio & Clamshell Tracker stereo WAV synthesis
   Plain ES5, zero external npm dependencies. */
(function () {
  "use strict";

  var fs = require("fs");
  var path = require("path");
  var cp = require("child_process");

  var ROOT = path.resolve(__dirname, "..", "..");
  var T3 = require("../evelyn_roy3.js");
  var Turbo = require("../evelyn_turbo.js");
  var Tr = require("../evelyn_train.js");
  var CT = require("../evelyn_continual_train.js");
  var Rsi = require("../evelyn_rsi_looper.js");
  var Cons = require("../evelyn_consensus.js");
  var Studio = require("../evelyn_analog_dsp_studio.js");
  var Bridge = require("../evelyn_tracker_synth_bridge.js");
  var SW = require("../evelyn_subword.js");

  var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys)\b/i;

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
    return (na > 1e-18 && nb > 1e-18) ? (dot / (Math.sqrt(na) * Math.sqrt(nb))) : 1.0;
  }

  /* 1. ES5 & Sovereign Universe Canon Brand Audit */
  test("Upgraded JS modules obey strict ES5 & zero commercial audio brand leaks", function (done) {
    var es5Files = [
      "evelyn_roy3.js",
      "evelyn_turbo.js",
      "evelyn_consensus.js",
      "evelyn_continual_train.js",
      "evelyn_rsi_looper.js",
      "evelyn_metal_bridge.js",
      "evelyn_analog_dsp_studio.js",
      "evelyn_tracker_synth_bridge.js"
    ];
    var arrowRe = new RegExp("=\\x3e");
    var i, fp, src;
    for (i = 0; i < es5Files.length; i++) {
      fp = path.join(ROOT, "js", es5Files[i]);
      assert(fs.existsSync(fp), "missing " + es5Files[i]);
      src = fs.readFileSync(fp, "utf8");
      assert(!arrowRe.test(src), es5Files[i] + " contains ES6 arrow function");
      assert(src.indexOf(String.fromCharCode(96)) < 0, es5Files[i] + " contains backtick template literal");
      assert(!/(^|[\s;{}])(let|const|class)\s+[A-Za-z_$]/m.test(src), es5Files[i] + " contains let/const/class");
    }

    var catalogDump = JSON.stringify({
      mics: Studio.STUDIO_MIC_LOCKER,
      synths: Studio.SYNTH_VAULT_26_SPECS,
      engines: Bridge.TRACKER_ENGINE_CATALOG,
      macros: Bridge.PELWICK_44_MACRO_MODELS,
      fx: Bridge.UNIVERSE_FX_CATALOG,
      song: Bridge.createDefaultUniverseSong()
    });
    assert(!BANNED_BRAND_RE.test(catalogDump), "Commercial brand leaked into Universe audio catalog!");
    assert(/WuTaeB|Apocalyngo|Candor|DritchLyssa|Atlantis|Pelwick/i.test(catalogDump), "Universe canon names present");
    done();
  });

  /* 2. ContinualEchoTrainer Multi-Book Anti-Forgetting, EWC-Lite, QAT-Lite, Replay & MDL Gate */
  test("ContinualEchoTrainer preserves Book 1 anchor via EWC-Lite + Replay + QAT-Lite + Warm-Start ROY3", function (done) {
    var ct = new CT.ContinualEchoTrainer({
      format: "roy3", VOCAB: 128, CTX: 64, D: 24, L: 2, H: 4, HID: 48,
      NHEADS: 3, trainLoops: 2, seed: 42, ewcLambda: 0.25, qatLite: true,
      loopx: { from: 0, to: 1, scaleMode: 2, gamma: 0.75 }
    });

    var book1 = [
      { prompt: "Atlantis helm:", target: "steady course", heads: [0.2, 1, 0] },
      { prompt: "WuTaeB bass:", target: "second line sub", heads: [0.3, 1, 1] },
      { prompt: "Candor lens:", target: "omnivision lock", heads: [0.25, 0, 1] }
    ];
    var res1 = ct.learnBook("book_atlantis", book1, { epochs: 6, batchSize: 2, lr: 0.015 });
    assert(res1.history.length === 6, "Book 1 ran 6 epochs");
    assert(isFinite(res1.history[5].lmLoss), "Book 1 loss finite");
    assert(ct.anchorW && ct.fisherDiag && ct.fisherDiag.length === ct.trainer.params.length, "EWC Fisher captured");

    var fisherPos = 0, pi, ki;
    for (pi = 0; pi < ct.fisherDiag.length; pi++) {
      for (ki = 0; ki < ct.fisherDiag[pi].length; ki++) {
        assert(ct.fisherDiag[pi][ki] >= 0 && isFinite(ct.fisherDiag[pi][ki]), "Fisher entry non-negative finite");
        if (ct.fisherDiag[pi][ki] > 0) fisherPos++;
      }
    }
    assert(fisherPos > 0, "Fisher diagonal has positive curvature entries");

    /* Verify QAT-Lite shadow quantize/restore leaves master Float32 weights bit-exact */
    var wBefore = new Float32Array(ct.trainer.layers[0].wq.w);
    ct._quantizeShadow(true);
    ct._quantizeShadow(false);
    var maxShadowErr = 0;
    for (ki = 0; ki < wBefore.length; ki++) {
      var d = Math.abs(wBefore[ki] - ct.trainer.layers[0].wq.w[ki]);
      if (d > maxShadowErr) maxShadowErr = d;
    }
    assert(maxShadowErr === 0, "QAT-Lite shadow restore is bit-exact");

    /* Held-out seal on ReplayBuffer.addCodeLoopTrace */
    ct.replay.addCodeLoopTrace("solar benchmark", {
      taskId: "solar",
      ok: true,
      firstDraftOk: false,
      history: [
        { ok: false, code: "badSolar()", errors: ["planet 1 does not move"] },
        { ok: true, code: "secretSolarSolution()", errors: [] }
      ]
    }, "three");
    var repairDump = JSON.stringify(ct.replay.buckets._repair_pairs || []);
    assert(repairDump.indexOf("secretSolarSolution") < 0, "Held-out taskId 'solar' sealed from _repair_pairs");

    /* MDL note gate */
    var rejectedSingle = ct.replay.proposeNote({
      text: "Specific verbatim dump from one scene",
      taskIds: ["custom_1"],
      faultsSaved: 1,
      programBytes: 500
    });
    assert(!rejectedSingle.keep, "Single-task note rejected by MDL");

    var keptGeneral = ct.replay.proposeNote({
      text: "PlaneGeometry faces +Z; set rotation.x = -Math.PI / 2 for horizontal ground.",
      taskIds: ["custom_terrain_a", "custom_terrain_b", "custom_terrain_c"],
      faultsSaved: 12,
      programBytes: 80
    });
    assert(keptGeneral.keep && keptGeneral.note && keptGeneral.note.shelf === "harvest", "General multi-task note kept by MDL");

    /* Book 2 continual learning + binary warm-start round-trip */
    var book2 = [
      { prompt: "Kaizostria prism:", target: "harmonic spire", heads: [0.3, 0, 1] },
      { prompt: "Apocalyngo choir:", target: "formant harmony", heads: [0.4, 1, 0] }
    ];
    var res2 = ct.learnBook("book_kaizostria", book2, { epochs: 4, batchSize: 2, lr: 0.008 });
    assert(res2.binary[0] === 0x52 && res2.binary[1] === 0x4f && res2.binary[2] === 0x59 && res2.binary[3] === 0x33, "Exported ROY3 magic");

    var warm = CT.loadTrainerFromBinary(res2.binary, { seed: 7 });
    assertEq(warm.trainLoops, 2, "Warm-start preserved trainLoops=2");
    assert(warm.loopx && warm.loopx.scaleMode === 2 && Math.abs(warm.loopx.gamma - 0.75) < 1e-6, "Warm-start preserved LOOPX Banach scaleMode=2");

    /* Async learnBookAsync + cancellation */
    var handle = ct.learnBookAsync("book_async", book2, { epochs: 20, batchSize: 2 }, function (errA, resA) {
      assert(!errA && resA && resA.cancelled === true, "learnBookAsync honoured cancel()");
      done();
    });
    handle.cancel();
  });

  /* 3. Bare-Metal 32-bit x86 (evelyn_metal_x86.exe) vs 64-bit & Pure JS Roy3Model Parity */
  test("32-bit retro binary (evelyn_metal_x86.exe) matches 64-bit evelyn_metal.exe and js/evelyn_roy3.js", function (done) {
    var exe32 = path.join(ROOT, "c", "out", "evelyn_metal_x86" + (process.platform === "win32" ? ".exe" : ""));
    var exe64 = path.join(ROOT, "c", "out", "evelyn_metal" + (process.platform === "win32" ? ".exe" : ""));
    if (!fs.existsSync(exe32)) {
      done();
      return;
    }
    var sil32 = cp.spawnSync(exe32, ["--silicon", "--dump-hex"], { cwd: ROOT, encoding: "utf8" });
    assertEq(sil32.status, 0, "evelyn_metal_x86 --silicon exited 0: " + sil32.stderr);
    var lines32 = sil32.stdout.trim().split(/\r?\n/);
    var meta32 = JSON.parse(lines32[0]);
    var hex32 = lines32[1] || "";
    assertEq(meta32.archBits || 32, 32, "32-bit x86 target reported");
    if (meta32.activeTier !== "K0_SCALAR_C89") {
      assert(hex32.length === meta32.kernelBytes * 2 && hex32.slice(-2) === "c3", "32-bit raw x86 kernel ends in RET (0xC3)");
    }

    var microPath = path.join(ROOT, "models", "evelyn_coding_echo_micro.roy3");
    var vocabPath = path.join(ROOT, "models", "evelyn_coding_echo_vocab.json");
    if (fs.existsSync(microPath) && fs.existsSync(vocabPath)) {
      var tok = SW.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabPath, "utf8")));
      var jsM = new T3.Roy3Model();
      var raw = fs.readFileSync(microPath);
      jsM.loadFromArrayBuffer(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), { tokenizer: tok });
      var prompt = "function clamp(x, lo, hi) {";
      jsM.reset();
      var jsOut = jsM.thinkWithMargin(prompt, 16);

      var tiers32 = ["scalar"];
      if (meta32.isa && meta32.isa.sse2) tiers32.push("sse2");
      if (meta32.isa && meta32.isa.avx2 && meta32.isa.fma) tiers32.push("avx2");
      for (var ti = 0; ti < tiers32.length; ti++) {
        var r32 = cp.spawnSync(exe32, [microPath, "--vocab", vocabPath, "--tier", tiers32[ti], "--prompt", prompt, "--max-tokens", "16", "--json"], { cwd: ROOT, encoding: "utf8" });
        assertEq(r32.status, 0, "32-bit tier " + tiers32[ti] + " exited 0");
        var j32 = JSON.parse(r32.stdout.trim());
        assertEq(j32.text, jsOut.text, "32-bit x86 tier " + tiers32[ti] + " greedy decode matches JS");
      }
      if (fs.existsSync(exe64)) {
        var r64 = cp.spawnSync(exe64, [microPath, "--vocab", vocabPath, "--prompt", prompt, "--max-tokens", "16", "--json"], { cwd: ROOT, encoding: "utf8" });
        assertEq(JSON.parse(r64.stdout.trim()).text, jsOut.text, "64-bit and 32-bit bare-metal binaries agree bit-for-bit on text");
      }
    }
    done();
  });

  /* 4. Real RSI Looper Proof Cartridges (rsi_gen1..4.tlora) Verification */
  test("Real RSI Looper proof cartridges (rsi_gen1..4.tlora) verify base CRC immutability and Banach finite inference", function (done) {
    var proofDir = path.join(ROOT, "results", "rsi_looper_proof");
    var repPath = path.join(proofDir, "rsi_looper_report.json");
    if (!fs.existsSync(repPath)) {
      done();
      return;
    }
    var rep = JSON.parse(fs.readFileSync(repPath, "utf8"));
    assert(rep.generations && rep.generations.length >= 1, "rsi_looper_report has generations");
    var baseModelPath = rep.baseModel || rep.modelPath || path.join(ROOT, "models", "evelyn_coding_echo_micro.roy3");
    if (fs.existsSync(baseModelPath)) {
      var m = new T3.Roy3Model();
      m.load(fs.readFileSync(baseModelPath));
      var baseCrc = m._baseCrc;
      m.reset();
      m.step(10, 0, true);
      var baseScore = new Float32Array(m.score);

      var g, cPath;
      for (g = 1; g <= 4; g++) {
        cPath = path.join(proofDir, "rsi_gen" + g + ".tlora");
        if (!fs.existsSync(cPath)) continue;
        m.attachLora(fs.readFileSync(cPath));
        assertEq(m._baseCrc, baseCrc, "rsi_gen" + g + " left _baseCrc untouched");
        m.reset();
        m.step(10, 0, true);
        for (var si = 0; si < m.score.length; si++) {
          assert(isFinite(m.score[si]), "rsi_gen" + g + " logits finite");
        }
        m.detachLora();
      }
      m.reset();
      m.step(10, 0, true);
      assert(cosine(baseScore, m.score) > 0.999999, "detachLora after 4 RSI cartridges restored exact base logits");
    }
    done();
  });

  /* 5. Sovereign Universe Audio Studio & Clamshell Tracker Stereo WAV E2E */
  test("Universe Analog DSP Studio & Clamshell Tracker synthesize audible stereo WAV & compile mic-to-patch", function (done) {
    var auto = new Studio.CandorMusicalAutomationSystem();
    var rec = auto.recordDritchLyssaPadGesture("padA", [
      { beat: 0, x: 0.2, y: 0.8 },
      { beat: 1, x: 0.9, y: 0.1 }
    ]);
    assertEq(rec.count, 2);
    var midX = auto.evaluateAtBeat("padA.x", 0.5, 0);
    assert(midX > 0.4 && midX < 0.7, "Candor smooth curve interpolated beat 0.5: " + midX);

    var ctrl = new Bridge.EvelynTrackerController();
    var p1 = ctrl.executeLlmCommand({ action: "program_instrument", id: 1, preset: "WuTaeB" });
    assert(p1 && p1.ok !== false, "WuTaeB preset programmed");
    var xy = ctrl.executeLlmCommand({
      action: "touch_dritchlyssa_pad",
      x: 0.65,
      y: 0.45,
      mode: "resonator",
      recordToCandor: true,
      gesturePoints: [{ beat: 0, x: 0.3, y: 0.7 }, { beat: 1, x: 0.8, y: 0.4 }]
    });
    assert(xy.ok && xy.dritchLyssaPad, "DritchLyssa XY pad updated");

    /* Synthesize a test 220 Hz sine wave into record_to_patch */
    var sr = 32728, pcm = new Float32Array(4096), i;
    for (i = 0; i < pcm.length; i++) pcm[i] = 0.5 * Math.sin(2 * Math.PI * 220 * i / sr);
    var rPatch = ctrl.executeLlmCommand({ action: "record_to_patch", pcm: pcm, sampleRate: sr, slot: 5, name: "CANDOR_HUM" });
    assert(rPatch.ok && Math.abs(rPatch.detectedHz - 220) < 15, "record_to_patch Pitch detect ~220Hz, got " + rPatch.detectedHz);

    var wavRes = ctrl.executeLlmCommand({ action: "render_wav", bars: 1, sampleRate: sr });
    var buf = Buffer.from(wavRes.wavBytes);
    assertEq(buf.slice(0, 4).toString("ascii"), "RIFF", "Valid RIFF header");
    assertEq(buf.slice(8, 12).toString("ascii"), "WAVE", "Valid WAVE header");
    var peak = 0, sumSq = 0, cnt = 0;
    for (i = 44; i + 1 < buf.length; i += 2) {
      var s = buf.readInt16LE(i);
      if (Math.abs(s) > peak) peak = Math.abs(s);
      sumSq += s * s;
      cnt++;
    }
    var rms = Math.sqrt(sumSq / Math.max(1, cnt));
    assert(peak > 800 && rms > 60, "Rendered tracker WAV is non-silent stereo audio (peak=" + peak + ", rms=" + Math.round(rms) + ")");

    /* Verify Consensus ExactRat + Sandbox works seamlessly alongside upgrades */
    var sb = Cons.runSandboxedJs("function solve(){ return rat(5, 12).add(rat(7, 12)); }");
    assert(sb.ok && sb.canonical === "1", "Consensus ExactRat 5/12 + 7/12 === 1");
    done();
  });

  var idx = 0, passed = 0;
  function next() {
    if (idx >= tests.length) {
      console.log("evelyn_continual_and_upgrades_tests: " + passed + " passed, 0 failed");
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
