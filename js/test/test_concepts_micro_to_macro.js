/* js/test/test_concepts_micro_to_macro.js
 * Strict 2-Stage (MICRO -> MACRO) Progressive Verification Ladder across 16 Core Concepts:
 *   01. LZW + WTF-8 + Range Hyper-Compression
 *   02. Zero-RAM .eshf Shelf + 128-bit SimHash + Learned Index
 *   03. Four Russians 4-Row Brick Ternary CSE (0 Multiplies)
 *   04. Sign-Symmetry Mirror-Folded 14-Entry Ternary LUT
 *   05. PolarQuant 2D RoPE KV Cache (Angle-Radius + 256-COS LUT)
 *   06. Closed-Form Jacobi SVD Orthogonal Procrustes Alignment (Q = U V^T)
 *   07. Antipodal Contradiction & Negation Polarity Guard
 *   08. Generalized Span-Copy Pointer Gate
 *   09. ROY3 Transformer + Banach Contraction Loopers + .tlora Hot-Swap
 *   10. CodeShield + XGrammar Bitmasks + Recursive PDA JSON-Schema Fast-Forward
 *   11. Zero-LLM Neuro-Symbolic Program Synthesizer + Union-Find E-Graph
 *   12. 1,024-Bit Hyperdimensional Computing (HDC) + CSR Causal Graph
 *   13. PagedAttention CoW KV + Continuous Chunked Prefill + PrefixAwareGateway
 *   14. Socratic Entropy Patcher + Reading-Level Tutor + Offline Affect Coach (YIN + FACS)
 *   15. Life-Safety Medical, Zero-GPS Solar, Pipe-Leak GCC-PHAT, Poverty Shields & Viterbi Mesh
 *   16. Multi-Look (Photoreal PBR / Anime Cel / Ink / Papercraft) & Multi-Space Software Z-Buffer 3D
 * Run: node js/test/test_concepts_micro_to_macro.js */
"use strict";

var Core     = require("../evelyn_core.js");
var Kernel   = require("../evelyn_kernel.js");
var Stream   = require("../evelyn_stream.js");
var LR       = require("../evelyn_lock_ring.js");
var LIdx     = require("../evelyn_learned_index.js");
var Roy3     = require("../evelyn_roy3.js");
var Train    = require("../evelyn_train.js");
var Turbo    = require("../evelyn_turbo.js");
var Mirror   = require("../evelyn_turbo_mirror.js");
var Rsi      = require("../evelyn_rsi_looper.js");
var Boost    = require("../evelyn_concepts_boost.js");
var SR       = require("../evelyn_syntax_reasoner.js");
var Pass4    = require("../evelyn_audit_pass4_master.js");
var Synth    = require("../evelyn_synth_coder.js");
var MMU      = require("../evelyn_neural_mmu.js");
var HDC      = require("../evelyn_world_hdc.js");
var Infer    = require("../evelyn_infer_engine.js");
var Gateway  = require("../evelyn_ai_gateway.js");
var Socratic = require("../evelyn_socratic.js");
var Affect   = require("../evelyn_affect_coach.js");
var Med      = require("../evelyn_medical_lifesaver.js");
var Sens     = require("../evelyn_science_sensors.js");
var Civic    = require("../evelyn_poverty_civic_ag.js");
var Fab      = require("../evelyn_code_cinema_fab.js");
var Mesh     = require("../evelyn_fec_mesh_cluster.js");
var Memt     = require("../evelyn_memt_loop.js");

var microPass = 0, microFail = 0, macroPass = 0, macroFail = 0;

function runLadder(conceptName, microFn, macroFn) {
  var mOk = false;
  try {
    mOk = !!microFn();
  } catch (eMicro) {
    mOk = false;
    console.error("  [MICRO EXCEPTION] " + conceptName + ": " + (eMicro && eMicro.stack || eMicro));
  }
  if (!mOk) {
    microFail++;
    console.error("  FAIL [MICRO] " + conceptName + " -> Skipping MACRO until MICRO is green!");
    return;
  }
  microPass++;

  var MOk = false;
  try {
    MOk = !!macroFn();
  } catch (eMacro) {
    MOk = false;
    console.error("  [MACRO EXCEPTION] " + conceptName + ": " + (eMacro && eMacro.stack || eMacro));
  }
  if (!MOk) {
    macroFail++;
    console.error("  FAIL [MACRO] " + conceptName);
  } else {
    macroPass++;
    console.log("  PASS [MICRO -> MACRO] " + conceptName);
  }
}

console.log("=== EVELYN 16-CONCEPT MICRO -> MACRO PROGRESSIVE VERIFICATION LADDER ===\n");

/* 01. LZW + WTF-8 + Range Hyper-Compression */
runLadder("01. Compression (LZW + Surrogate-Safe UTF-8 + Q16 Range Coder)",
  function micro() {
    var s = "ABABABA";
    var z = Core.LZCodec.compress(s);
    var u = Kernel.utf8Bytes("Hi \uD83D\uDE80");
    var hc = Kernel.hyperCompressBytes(u);
    return Core.LZCodec.decompress(z) === s &&
           Kernel.bytesToUtf8(Kernel.hyperDecompressBytes(hc)) === "Hi \uD83D\uDE80";
  },
  function macro() {
    var big = "";
    for (var i = 0; i < 600; i++) big += "Evelyn sovereign offline ark entry #" + (i % 17) + " \u2600\uFE0F\n";
    var safeCodes = Kernel.SafeUTF8LZW.compress(big);
    var rawBytes = Kernel.utf8Bytes(big);
    var hc = Kernel.hyperCompressBytes(rawBytes);
    var decHc = Kernel.hyperDecompressBytes(hc);
    return Kernel.SafeUTF8LZW.decompress(safeCodes) === big &&
           hc.length < rawBytes.length * 0.65 &&
           Kernel.bytesToUtf8(decHc) === big;
  }
);

/* 02. Zero-RAM .eshf Shelf + 128-bit SimHash + Learned Index */
runLadder("02. Zero-RAM .eshf Shelf + SimHash128 + Piecewise-Linear Learned Index",
  function micro() {
    var recs = [
      { shelf: "s1", topic: "boil water", fullText: "Boiling water for 1 minute kills pathogens." },
      { shelf: "s1", topic: "pythagoras", fullText: "A 3-4-5 triangle forms a 90 degree right angle." }
    ];
    var buf = LR.buildEshfBuffer(recs);
    var st = new Stream.OffsetShelfStore();
    st.buildFromRecords(recs);
    var li = LIdx.fromShelf(st);
    return buf.length > 32 && st.searchFull("purify boil water", 1)[0].id === 0 &&
           li.lookup("pythagoras").id === 1;
  },
  function macro() {
    var recs = [], i;
    for (i = 0; i < 300; i++) {
      recs.push({
        shelf: i % 2 ? "med" : "eng",
        topic: "topic_" + i,
        fullText: "Calibration manual card number " + i + " with sensor constant " + (i * 13) + "."
      });
    }
    var st = new Stream.OffsetShelfStore();
    st.buildFromRecords(recs);
    var bitIdx = new LR.BitShelfIndex(st);
    var li = LIdx.fromShelf(st);
    var allMatch = true;
    for (i = 0; i < 300; i += 19) {
      if (li.lookup("topic_" + i) !== li.scan("topic_" + i)) { allMatch = false; break; }
    }
    var hyb = bitIdx.hybridCandidates("sensor constant 1300 topic_100", 0, 3);
    return allMatch && hyb.length === 3 && hyb[0][0] === 100;
  }
);

/* 03. Four Russians 4-Row Brick Ternary CSE */
runLadder("03. Four Russians 4-Row Brick Ternary CSE (40 Signed Buckets, 0 Multiplies)",
  function micro() {
    /* 4x3 hand-verifiable matrix */
    var w = new Int8Array([
      100, -100,    0,
        0,  100,  100,
     -100,    0,  100,
      100,  100, -100
    ]);
    var sc = new Float32Array([0.01, 0.01, 0.01, 0.01]); /* effective trit scale = 100 * 0.01 = 1.0 */
    var fr = Boost.packFourRussiansTernary({ rows: 4, cols: 3, w: w, scale: sc });
    var y = new Float32Array(4);
    Boost.matvecFourRussians(fr, new Float32Array([2, 5, 7]), y);
    /* Row 0: 2 - 5 = -3; Row 1: 5 + 7 = 12; Row 2: -2 + 7 = 5; Row 3: 2 + 5 - 7 = 0 */
    return Math.abs(y[0] - (-3)) < 1e-5 && Math.abs(y[1] - 12) < 1e-5 &&
           Math.abs(y[2] - 5) < 1e-5 && Math.abs(y[3] - 0) < 1e-5;
  },
  function macro() {
    var rng = Kernel.makeRng(901);
    var rows = 67, cols = 131; /* prime non-multiples of 4! */
    var w = new Int8Array(rows * cols), sc = new Float32Array(rows), x = new Float32Array(cols);
    var r, c;
    for (c = 0; c < cols; c++) x[c] = (rng.nextFloat() * 2 - 1) * 4.0;
    for (r = 0; r < rows; r++) {
      sc[r] = 0.02 + rng.nextFloat() * 0.1;
      for (c = 0; c < cols; c++) w[r * cols + c] = rng.nextInt(-127, 127);
    }
    var fr = Boost.packFourRussiansTernary({ rows: rows, cols: cols, w: w, scale: sc });
    var y = new Float32Array(rows);
    Boost.matvecFourRussians(fr, x, y);
    var maxErr = 0;
    for (r = 0; r < rows; r++) {
      var ref = 0;
      for (c = 0; c < cols; c++) ref += fr.trits[r * cols + c] * x[c];
      ref = Math.fround(ref * fr.scale[r]);
      maxErr = Math.max(maxErr, Math.abs(y[r] - ref));
    }
    return maxErr < 1e-6;
  }
);

/* 04. Mirror-Folded 14-Entry Ternary LUT */
runLadder("04. Sign-Symmetry Mirror-Folded 14-Entry Ternary LUT (LUT[-w] = -LUT[w])",
  function micro() {
    var w = new Int8Array([100, -100, 100, -100, 100, -100]); /* row 0 = (+,-,+), row 1 = (-,+,-) = exact negation! */
    var sc = new Float32Array([0.01, 0.01]);
    var mt = Mirror.packMirrorTernaryTable({ rows: 2, cols: 3, w: w, scale: sc });
    var y = new Float32Array(2);
    Mirror.matvecMirrorTernary(mt, new Float32Array([10, 4, 2]), y);
    /* Mirror symmetry invariant: y[1] MUST equal -y[0] bit-for-bit! */
    return y[0] > 0 && y[1] === -y[0];
  },
  function macro() {
    var tr = new Train.EvelynTrainer({ format: "roy3", D: 32, L: 2, H: 4, HID: 64, VOCAB: 128, CTX: 64, seed: 12 });
    var m = new Roy3.Roy3Model();
    m.loadFromArrayBuffer(tr.exportBinary().buffer);
    var info = Mirror.installMirrorTernary(m);
    var out = m.thinkWithMargin("test mirror ternary", 10);
    return info.tables >= 10 && out.steps >= 1 && isFinite(out.avgMargin);
  }
);

/* 05. PolarQuant 2D RoPE KV Cache */
runLadder("05. PolarQuant 2D RoPE KV Cache (Angle-Radius + 256-Entry COS_LUT)",
  function micro() {
    var pq = new Boost.PolarQuantKV(4, 4);
    var kVec = new Float32Array([3.0, 4.0, 0.0, -2.0]); /* radii: 5.0 and 2.0 */
    var qVec = new Float32Array([6.0, 8.0, 0.0, -1.0]); /* exact dot = 18 + 32 + 2 = 52 */
    pq.store(0, kVec);
    var approxDot = pq.dot(qVec, 0);
    return Math.abs(approxDot - 52.0) < 0.8;
  },
  function macro() {
    var rng = Kernel.makeRng(505);
    var D = 64, T = 128, pq = new Boost.PolarQuantKV(T, D);
    var q = new Float32Array(D), k = new Float32Array(D);
    var dotSum = 0, na = 0, nb = 0;
    for (var i = 0; i < D; i++) q[i] = rng.nextFloat() * 2 - 1;
    for (var t = 0; t < T; t++) {
      /* Outlier spike on 1 pair + normal RoPE pairs */
      for (i = 0; i < D; i++) k[i] = (i < 2 ? 25.0 : 1.0) * (rng.nextFloat() * 2 - 1);
      pq.store(t, k);
      var exact = 0;
      for (i = 0; i < D; i++) exact += q[i] * k[i];
      var est = pq.dot(q, t);
      dotSum += exact * est; na += exact * exact; nb += est * est;
    }
    var cosine = dotSum / (Math.sqrt(na * nb) + 1e-12);
    return cosine > 0.998;
  }
);

/* 06. Orthogonal Procrustes Alignment (Jacobi SVD) */
runLadder("06. Closed-Form Jacobi SVD Orthogonal Procrustes Alignment (Q = U * V^T)",
  function micro() {
    /* 90-degree 2D rotation: (x, y) -> (-y, x) */
    var X = new Float64Array([1, 0,  0, 1,  2, 3, -1, 4]);
    var Y = new Float64Array([0, 1, -1, 0, -3, 2, -4,-1]);
    var Q = Boost.fitOrthogonalProcrustes(X, Y, 4, 2);
    var mapped = Boost.applyProcrustesVec([5, -2], Q, 2); /* expect [2, 5] */
    return Math.abs(mapped[0] - 2) < 1e-6 && Math.abs(mapped[1] - 5) < 1e-6;
  },
  function macro() {
    var rng = Kernel.makeRng(606), D = 16, N = 40, i, j, k;
    /* Build random orthogonal matrix R via Gram-Schmidt */
    var R = new Float64Array(D * D);
    for (i = 0; i < D; i++) {
      for (j = 0; j < D; j++) R[i * D + j] = rng.nextFloat() * 2 - 1;
      for (k = 0; k < i; k++) {
        var dot = 0;
        for (j = 0; j < D; j++) dot += R[i * D + j] * R[k * D + j];
        for (j = 0; j < D; j++) R[i * D + j] -= dot * R[k * D + j];
      }
      var nrm = 0;
      for (j = 0; j < D; j++) nrm += R[i * D + j] * R[i * D + j];
      nrm = Math.sqrt(nrm);
      for (j = 0; j < D; j++) R[i * D + j] /= nrm;
    }
    var X = new Float64Array(N * D), Y = new Float64Array(N * D);
    for (var n = 0; n < N; n++) {
      for (i = 0; i < D; i++) X[n * D + i] = rng.nextFloat() * 2 - 1;
      var rowOut = Boost.applyProcrustesVec(X.subarray(n * D, (n + 1) * D), R, D);
      Y.set(rowOut, n * D);
    }
    var Q = Boost.fitOrthogonalProcrustes(X, Y, N, D);
    var probe = new Float64Array(D);
    for (i = 0; i < D; i++) probe[i] = rng.nextFloat();
    var exp = Boost.applyProcrustesVec(probe, R, D);
    var got = Boost.applyProcrustesVec(probe, Q, D);
    var err = 0;
    for (i = 0; i < D; i++) err += (exp[i] - got[i]) * (exp[i] - got[i]);
    return Math.sqrt(err) < 1e-5;
  }
);

/* 07. Antipodal Contradiction & Safety Polarity Guard */
runLadder("07. Antipodal Contradiction & Lethal Polarity Inversion Guard",
  function micro() {
    var c1 = Boost.checkAntipodalContradiction(
      "Snakebite first aid: NEVER apply a tourniquet to the limb.",
      "Snakebite first aid: apply a tourniquet to the limb."
    );
    var c2 = Boost.checkAntipodalContradiction(
      "Boiling water for 1 minute kills bacteria.",
      "Boiling muddy filtered water for 1 minute kills bacteria."
    );
    return c1.antipodalContradiction === true && c2.antipodalContradiction === false;
  },
  function macro() {
    var pairs = [
      ["Do NOT crush extended-release tablets.", "Crush extended-release tablets before swallowing.", true],
      ["Nitroglycerin is contraindicated after sildenafil.", "Give nitroglycerin after sildenafil.", true],
      ["Never make a token payment on time-barred debt.", "Avoid making a token payment on time-barred debt.", false],
      ["Solar disinfection uses clear PET bottles for 6 hours.", "Put clear PET bottles in direct sun for 6 hours.", false]
    ];
    for (var i = 0; i < pairs.length; i++) {
      var r = Boost.checkAntipodalContradiction(pairs[i][0], pairs[i][1]);
      if (r.antipodalContradiction !== pairs[i][2]) return false;
    }
    return true;
  }
);

/* 08. Generalized Span-Copy Pointer Gate */
runLadder("08. Generalized Span-Copy Pointer Network Gate (.eshf API & Verbatim Boost)",
  function micro() {
    var enc = function (s) { return Roy3.encodeTokens(s, 256); };
    var gate = new Boost.SpanCopyPointerGate(enc, { boost: 20.0 });
    gate.loadContextText('Use THREE.MeshPhysicalMaterial and "Write the vision"');
    var scores = new Float32Array(256);
    var prefix = enc("THREE.MeshPhys");
    var boosted = gate.applyToScores(prefix, scores);
    var nextChar = "i".charCodeAt(0);
    return boosted >= 1 && scores[nextChar] >= 20.0;
  },
  function macro() {
    var enc = function (s) { return Roy3.encodeTokens(s, 256); };
    var gate = new Boost.SpanCopyPointerGate(enc, { boost: 25.0 });
    gate.loadContextText('Call EvelynHierPaint.paintDetailed and quote "Now the LORD had prepared a great fish"');
    var target = "Now the LORD had prepared a great fish";
    var seq = enc("Now ");
    while (seq.length < target.length) {
      var sc = new Float32Array(256);
      gate.applyToScores(seq, sc);
      var best = 0;
      for (var i = 1; i < 256; i++) if (sc[i] > sc[best]) best = i;
      if (sc[best] <= 0) break;
      seq.push(best);
    }
    return Roy3.decodeTokens(seq, 256) === target;
  }
);

/* 09. ROY3 Transformer + Banach Contraction + .tlora Hot-Swap */
runLadder("09. ROY3 Transformer (Micro D=8 -> Macro D=48 Banach Looper + .tlora)",
  function micro() {
    var tr = new Train.EvelynTrainer({ format: "roy3", D: 8, L: 1, H: 2, HID: 16, VOCAB: 97, CTX: 32, NHEADS: 2, seed: 3 });
    var h = tr.train([{ prompt: "2+2", target: "4", heads: [0.1, 1] }], { epochs: 15, lr: 0.03 });
    var m = new Roy3.Roy3Model();
    m.loadFromArrayBuffer(tr.exportBinary().buffer);
    return h[h.length - 1].lmLoss < h[0].lmLoss && m.think("2+2", 0, 4).indexOf("4") === 0;
  },
  function macro() {
    var rows = [
      { prompt: "[MATH] 6 * 7 =", target: "42", heads: [0.2, 1, 0, 0, 0] },
      { prompt: "[CODE] id fn",  target: "function id(x){return x;}", heads: [0.4, 1, 1, 0, 0] }
    ];
    var tr = new Train.EvelynTrainer({
      format: "roy3", D: 48, L: 3, H: 4, HID: 96, VOCAB: 256, CTX: 128, NHEADS: 5,
      trainLoops: 3, banachAlign: true, banachGamma: 0.75, seed: 44
    });
    var h = tr.train(rows, { epochs: 14, lr: 0.012 });
    var bin = tr.exportBinary();
    var engine = new Rsi.RsiLooperEngine({ baseBinary: bin, rehearsalPairs: rows, seed: 55 });
    var audit = engine.parameterAudit();
    var rep = engine.runGenerations(
      [{ kind: "math", prompt: "[MATH] 6 * 7 =" }],
      [{ kind: "math", prompt: "[MATH] 6 * 7 =", expectedAnswer: "42", target: "42" }],
      { generations: 2, groupSize: 3, epochsPerGen: 2 }
    );
    return h[h.length - 1].lmLoss < h[0].lmLoss && audit.embFrozen && audit.ffnFrozen && rep.baseIntact;
  }
);

/* 10. CodeShield + XGrammar + RecursiveJsonSchemaMasker */
runLadder("10. Constrained Decoding (CodeShield + XGrammar + Recursive PDA JSON Fast-Forward)",
  function micro() {
    var sh = new SR.CodeShield();
    /* Split across two tokens: "ev" + "al(" must be blocked! */
    var blocked = sh.blocksToken("var x = ev", "al(");
    var xg = new SR.XGrammar({ vocab: 256 });
    var sc = new Float32Array(256);
    xg.apply(sc, "function f(a) { return (a + 1"); /* ']' must be -1e9, ')' allowed! */
    return blocked === "eval" && sc[93] <= -1e8 && sc[41] === 0;
  },
  function macro() {
    var vocab = [""];
    for (var i = 1; i < 128; i++) vocab.push(String.fromCharCode(i));
    vocab.push('{"action":', '"play"', '"stop"', ',"bars":', '4}');
    var idxOpen = vocab.indexOf('{"action":');
    var idxPlay = vocab.indexOf('"play"');
    var idxBars = vocab.indexOf(',"bars":');
    var idxEnd  = vocab.indexOf('4}');
    var schema = {
      type: "object",
      required: ["action", "bars"],
      properties: { action: { enum: ["play", "stop"] }, bars: { type: "integer" } }
    };
    var masker = new Pass4.RecursiveJsonSchemaMasker(vocab, schema);
    var steps = 0;
    while (steps < 40) {
      var logits = new Float32Array(vocab.length);
      for (var k = 0; k < logits.length; k++) logits[k] = -2.0; /* penalize stray whitespace */
      logits[idxOpen] = 6.0;
      logits[idxPlay] = 5.0;
      logits[idxBars] = 4.0;
      logits[idxEnd]  = 4.0;
      var r = masker.selectNextOrFastForward(logits);
      steps++;
      if (r.complete) break;
    }
    var parsed = JSON.parse(masker.buffer);
    return parsed.action === "play" && parsed.bars === 4 && steps <= 6;
  }
);

/* 11. Zero-LLM Neuro-Symbolic Program Synthesizer + E-Graph */
runLadder("11. Zero-LLM Neuro-Symbolic Synthesizer + Union-Find E-Graph Proof",
  function micro() {
    var eq = MMU.proveEquivalent("(a + b) * 2", "a * 2 + b * 2", { mode: "real" });
    var opt = MMU.optimizeExpression("Math.pow(x, 2) + 0");
    return eq.equal === true && opt.changed === true && opt.code === "x * x";
  },
  function macro() {
    var sc = new Synth.EvelynSynthCoder({ seed: 2026 });
    sc.train({ epochs: 4, numDreams: 400 });
    /* Conditional branch task: if negatives -> absAll + sum, else double + sum */
    var examples = [
      { input: [-2, 3], output: 5 },
      { input: [-4, 1], output: 5 },
      { input: [2, 3],  output: 10 },
      { input: [1, 4],  output: 10 }
    ];
    var syn = sc.synthesizeProgram(examples, { useNeural: true });
    return syn.found && sc.verifyGeneratedJS(syn.code, [{ input: [-5, 2], output: 7 }, { input: [3, 4], output: 14 }]);
  }
);

/* 12. 1,024-Bit HDC + Encyclopedia CSR Graph */
runLadder("12. 1,024-Bit Hyperdimensional Computing + Multi-Hop CSR Encyclopedia Compiler",
  function micro() {
    var h = new HDC.HdcSpace(32);
    var pair = h.bind(h.vec("ROLE"), h.vec("MEDICINE"));
    var rec = h.bind(pair, h.vec("ROLE"));
    return h.similarity(rec, h.vec("MEDICINE")) === 1.0 && h.similarity(rec, h.vec("RANDOM")) < 0.6;
  },
  function macro() {
    var comp = new HDC.EncyclopediaCompiler();
    comp.ingestArticle("Aqueduct", "Aqueducts use arches with slope 0.02 and carry water.");
    comp.ingestArticle("Rainstorm", "Rain coats stone with wet reflections at dusk.");
    comp.compile();
    var built = HDC.factorizeAndCompileScene(comp, "Aqueduct in a rainstorm");
    return built.groundedConcepts.length >= 3 && built.code.indexOf("function buildScene(THREE)") === 0;
  }
);

/* 13. PagedAttention CoW + Continuous Scheduler + PrefixAwareGateway */
runLadder("13. PagedKV Hot/Warm/Cold Offload + Continuous Chunked Scheduler + AI Gateway",
  function micro() {
    var kv = new Infer.PagedKVManager({ blockSize: 4, maxHotBlocks: 4, maxWarmBlocks: 4 });
    var a1 = kv.allocateSequence("s1", [1, 2, 3, 4]);
    var a2 = kv.allocateSequence("s2", [1, 2, 3, 4]); /* CoW prefix hit! */
    return a1.ok && a2.ok && kv.stats.prefixHits === 1 && kv.utilization().activeBlocks === 1;
  },
  function macro() {
    var kv = new Infer.PagedKVManager({ blockSize: 4, maxHotBlocks: 6, maxWarmBlocks: 8 });
    var sched = new Infer.ContinuousChunkedScheduler({ kv: kv, tokenBudgetPerStep: 8, prefillChunkSize: 4 });
    sched.enqueue({ id: "u1", promptTokens: [1,2,3,4,5,6,7,8], maxNewTokens: 3 });
    sched.enqueue({ id: "u2", promptTokens: [1,2,3,4,9,10,11,12], maxNewTokens: 3 });
    var guard = 0;
    while (sched.finished.length < 2 && guard++ < 30) sched.step();

    var gwOk = false;
    var gw = new Gateway.PrefixAwareGateway({
      replicas: [{ id: "r0", prefixes: { pA: true }, queueDepth: 0, handler: function (r, cb) { cb(null, "ans:" + r.prompt); } }],
      fallback: function (r, cb) { cb(null, "fb:" + r.prompt); }
    });
    gw.route({ tenantId: "t1", prefixKey: "pA", prompt: "solar water" }, function (_e, r1) {
      gw.route({ tenantId: "t1", prefixKey: "pA", prompt: "solar water" }, function (_e2, r2) {
        gwOk = (r1.replicaId === "r0" && r2.source === "semantic_cache");
      });
    });
    return sched.finished.length === 2 && gwOk;
  }
);

/* 14. Socratic Entropy Patcher + Tutor + Offline Affect Coach */
runLadder("14. Socratic Child-Typo Patcher + Silent Reading-Level Tutor + YIN/FACS Affect Coach",
  function micro() {
    var patcher = new Socratic.BltEntropyPatcher();
    var p = patcher.normalize("prnt \"hi\"", { mode: "code" });
    var coach = new Affect.AffectCoach();
    var af = coach.analyze({ personId: "p1", text: "Oh greeeat, it crashed.", contextText: "error" });
    return p.text === "print \"hi\"" && af.hud === "POSSIBLE_IRONY";
  },
  function macro() {
    var bus = new Socratic.UniversalStateBus();
    var tutor = new Socratic.SocraticTutorLoop({ bus: bus, startLevel: 2 });
    var r1 = tutor.respond("i dont get loop", { concept: "loop", correct: false, error: "Missing END" });
    var r2 = tutor.respond("repeat 3", { concept: "loop", correct: false, error: "Missing END" });
    var q = bus.query("concept", ["print", "variable", "loop", "turtle"]);
    var pcm = new Float32Array(1024);
    for (var i = 0; i < 1024; i++) pcm[i] = 0.6 * Math.sin(2 * Math.PI * 220 * i / 16000);
    var yin = Affect.estimatePitchYin(pcm, 16000);
    return r1.reply.length > 5 && r2.visual !== null && q.value === "loop" && Math.abs(yin.hz - 220) < 2.0;
  }
);

/* 15. Austere Medicine, Sensors, Poverty Shields & Viterbi Mesh */
runLadder("15. Humanitarian Lifesaver (Broselow, Parkland, Solar Nav, Pipe-Leak, FLSA, Viterbi Mesh)",
  function micro() {
    var med = Med.pediatricBroselowSyringeGuard(70, "epinephrine_im_anaphylaxis", 1.0);
    var wbgt = Med.MaternalAndFieldTriage.wbgtHeatAndMedPowerRouter(35, 70, true, 800);
    return !med.blocked && med.colorZone === "RED" && wbgt.oshaNioshRestMinutesPerHour >= 30;
  },
  function macro() {
    var bill = Civic.PovertyShields.auditHospitalBill501r(32000, 4, [
      { cpt: "99284", chargedUsd: 2400 },
      { cpt: "99284", chargedUsd: 2400 } /* duplicate CPT! */
    ]);
    var wheelchair = Fab.FabAndTactileStudio.solveRidgelineWheelchair(360, 420, 500);
    var payload = Kernel.utf8Bytes("Clinic Solar Cistern OK");
    var pcm = Mesh.UltraNoiseImmuneFSK.modulateProtected(payload, 24000, 300);
    var dec = Mesh.UltraNoiseImmuneFSK.demodulateProtected(pcm, 24000, 300);
    return bill.charityCare501rEligible && bill.duplicateCptCodes.length === 1 &&
           wheelchair.antiTipVerified && dec && Kernel.bytesToUtf8(dec) === "Clinic Solar Cistern OK";
  }
);

/* 16. Multi-Look & Multi-Space Software Z-Buffered Three.js */
runLadder("16. Multi-Look (Photoreal PBR / Anime Cel / Ink / Papercraft) & Multi-Space Z-Buffer 3D",
  function micro() {
    var THREE = Boost.createHeadlessThreeShim();
    var code = Boost.compileStyledThreeSpace({ style: "anime_cel", space: "interior_room", animation: "pendulum" });
    var built = (new Function("THREE", code + "\nreturn buildScene(THREE);"))(THREE);
    var f0 = Boost.renderSceneToRgbaSoftware(built.scene, built.camera, 32, 18);
    built.update(1.5);
    var f1 = Boost.renderSceneToRgbaSoftware(built.scene, built.camera, 32, 18);
    var pxCheck = Memt.checkCanvasPixels(f1.rgba, 32, 18, f0.rgba);
    return pxCheck.ok && f0.proxyCount >= 4;
  },
  function macro() {
    var THREE = Boost.createHeadlessThreeShim();
    var styles = ["photoreal_pbr", "anime_cel", "graphic_ink", "papercraft"];
    var spaces = ["interior_room", "corridor_vault", "courtyard", "island_outdoor", "orbital_space"];
    var anims  = ["orbit", "pendulum", "spring_bounce", "wave_breathe"];
    for (var s = 0; s < spaces.length; s++) {
      var style = styles[s % styles.length];
      var anim  = anims[s % anims.length];
      var src   = Boost.compileStyledThreeSpace({ style: style, space: spaces[s], animation: anim });
      var inst  = (new Function("THREE", src + "\nreturn buildScene(THREE);"))(THREE);
      var geomAudit = Boost.auditRoomSpaceGeometry(inst.scene, inst.camera);
      if (!geomAudit.ok) return false;
      /* Render BOTH 16:9 horizontal and 9:16 vertical cameras across 2 animation timestamps! */
      var h0 = Boost.renderSceneToRgbaSoftware(inst.scene, inst.camera, 96, 54);
      var v0 = Boost.renderSceneToRgbaSoftware(inst.scene, inst.cameraVertical, 54, 96);
      inst.update(1.25);
      var h1 = Boost.renderSceneToRgbaSoftware(inst.scene, inst.camera, 96, 54);
      var checkH = Memt.checkCanvasPixels(h1.rgba, 96, 54, h0.rgba);
      var checkV = Memt.checkCanvasPixels(v0.rgba, 54, 96, null);
      if (!checkH.ok || !checkV.ok) return false;
    }
    return true;
  }
);

console.log("\n=====================================================================");
console.log("LADDER SUMMARY: MICRO " + microPass + "/" + (microPass + microFail) +
            " | MACRO " + macroPass + "/" + (macroPass + macroFail));
console.log("=====================================================================");
if (microFail > 0 || macroFail > 0) process.exit(1);
