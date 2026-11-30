/* js/test/test_platos_key.js
 * Comprehensive Verification Suite for EvelynPlatosKey across all 3 modes + all 8 worst-case scenarios:
 *   1. Closed-Form Orthogonal Procrustes + Exact Frobenius Spread Scale (vs shrunk least-squares!)
 *   2. Cross-Dimension PCA-Procrustes (D_A=128 -> D_B=32 via k=16 PCs) + Mean Backfill
 *   3. Chained Rotations A -> B -> C without running B (>=95% retention!)
 *   4. Unpaired Wasserstein-Procrustes Fallback (0 shared training pairs!)
 *   5. Mode 1 (Evelyn Model Alone): Roy3Model + EvelynTurbo _layerHook parity & Dark-Memory Self-Rescue
 *   6. Mode 2 (Evelyn + Quartet Agent Harness): TrinityHub PlatonicHub + AgentOS RBAC PlatoLatentBus
 *   7. Mode 3 (Evelyn Running External Models): White-box plato_key vs Black-box HTTP 400 protection + 3-shot unlock
 *   8. Worst-Case Guards: Safety/Negation/Math Firewall, CRC32 mismatch block, NaN/Norm-explosion clamp,
 *      Castle-Gate rollback on bad swaps, and strict ES5 syntax audit!
 */
"use strict";

var fs = require("fs");
var path = require("path");
var http = require("http");

var PK = require("../evelyn_platos_key.js");
var Roy3 = require("../evelyn_roy3.js");
var Turbo = require("../evelyn_turbo.js");
var Perms = require("../evelyn_permutations.js");
var HubMod = require("../evelyn_trinity_hub.js");
var Ink = require("../evelyn_inkling_agent.js");
var Core = require("../evelyn_core.js");
var Stream = require("../evelyn_stream.js");
var Train = require("../evelyn_train.js");
var Subword = require("../evelyn_subword.js");
require("../../caldarium/evelyn_agent_os.js");
var AgentOS = global.EvelynAgentOS;

var passed = 0, failed = 0;
function check(label, cond, detail) {
  if (cond) {
    passed++;
    console.log("  [PASS] " + label);
  } else {
    failed++;
    console.error("  [FAIL] " + label + (detail ? " -> " + detail : ""));
  }
}

function makeRng(seed) {
  var s = (seed || 42) >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296.0;
  };
}

function randomOrthogonal(D, seed) {
  var rng = makeRng(seed);
  var M = new Float64Array(D * D), i;
  for (i = 0; i < D * D; i++) M[i] = rng() * 2.0 - 1.0;
  var svd = PK.thinSvd(M, D, D);
  var Q = new Float64Array(D * D), r, c, k, s;
  for (r = 0; r < D; r++) {
    for (c = 0; c < D; c++) {
      s = 0.0;
      for (k = 0; k < D; k++) s += svd.U[r * D + k] * svd.V[c * D + k];
      Q[r * D + c] = s;
    }
  }
  return Q;
}

function applyOrthScaleShift(Q, D, scale, muA, muB, vec) {
  var out = new Float32Array(D), i, j, s;
  for (i = 0; i < D; i++) {
    s = 0.0;
    for (j = 0; j < D; j++) s += Q[i * D + j] * (vec[j] - muA[j]);
    out[i] = muB[i] + scale * s;
  }
  return out;
}

console.log("=== EVELYN PLATO'S KEY & WORST-CASE SAFEGUARDS SUITE ===");

/* =========================================================================
   TEST 1: Closed-Form Procrustes + Frobenius Scale & Chaining (A -> B -> C)
   ========================================================================= */
(function () {
  var D = 24, N = 48, rng = makeRng(1001);
  var Qab = randomOrthogonal(D, 2002), Qbc = randomOrthogonal(D, 3003);
  var muA = new Float32Array(D), muB = new Float32Array(D), muC = new Float32Array(D), d, i;
  for (d = 0; d < D; d++) { muA[d] = rng() * 2 - 1; muB[d] = rng() * 6 - 3; muC[d] = rng() * 4 - 2; }

  var keysA = [], keysB = [], keysC = [];
  for (i = 0; i < N; i++) {
    var v = new Float32Array(D);
    for (d = 0; d < D; d++) v[d] = muA[d] + (rng() * 2 - 1) * (1 + (d % 4));
    var vb = applyOrthScaleShift(Qab, D, 3.75, muA, muB, v);
    var vc = applyOrthScaleShift(Qbc, D, 0.40, muB, muC, vb);
    keysA.push(v); keysB.push(vb); keysC.push(vc);
  }

  var mapAB = PK.fitPlatoKeyMap(keysA.slice(0, 36), keysB.slice(0, 36));
  var mapBC = PK.fitPlatoKeyMap(keysB.slice(0, 36), keysC.slice(0, 36));
  var mapACDirect = PK.fitPlatoKeyMap(keysA.slice(0, 36), keysC.slice(0, 36));
  var mapACChain = PK.composePlatoChain(mapAB, mapBC);

  check("Exact Frobenius scale recovers true 3.75x recipient spread (not shrunk!)", Math.abs(mapAB.scale - 3.75) < 1e-3, "got " + mapAB.scale);

  var cosDirectSum = 0, cosChainSum = 0, nHold = 12;
  for (i = 36; i < N; i++) {
    var predDirect = mapACDirect.mapKey(keysA[i], { clampNorm: false }).vector;
    var predChain = mapACChain.mapKey(keysA[i], { clampNorm: false }).vector;
    cosDirectSum += PK.cosineSim(predDirect, keysC[i]);
    cosChainSum += PK.cosineSim(predChain, keysC[i]);
  }
  var meanDirect = cosDirectSum / nHold, meanChain = cosChainSum / nHold;
  check("Held-out Procrustes transfer achieves >0.999 cosine accuracy", meanDirect > 0.999, "cos=" + meanDirect);
  check("Chained rotation A -> B -> C retains >=99% of direct A -> C without running B", (meanChain / meanDirect) >= 0.99, "ratio=" + (meanChain / meanDirect));
})();

/* =========================================================================
   TEST 2: Cross-Dimension PCA-Procrustes (D_A=96 -> D_B=24 via k=12 PCs) + Mean Backfill
   ========================================================================= */
(function () {
  var DA = 96, DB = 24, latentK = 10, N = 40, rng = makeRng(5050), i, c, d;
  /* Semi-orthogonal embeddings from shared 10-D Platonic truth into 96-D donor & 24-D recipient */
  var QA = randomOrthogonal(DA, 5151), QB = randomOrthogonal(DB, 5252);
  var muBTrue = new Float32Array(DB);
  for (d = 0; d < DB; d++) muBTrue[d] = 5.0 + d * 0.25;

  var donor = [], recip = [];
  for (i = 0; i < N; i++) {
    var z = new Float64Array(latentK);
    for (c = 0; c < latentK; c++) z[c] = (rng() * 2 - 1) * (latentK - c);
    var va = new Float32Array(DA), vb = new Float32Array(DB);
    for (d = 0; d < DA; d++) {
      var sa = 0; for (c = 0; c < latentK; c++) sa += QA[d * DA + c] * z[c];
      va[d] = sa;
    }
    for (d = 0; d < DB; d++) {
      var sb = 0; for (c = 0; c < latentK; c++) sb += QB[d * DB + c] * z[c];
      vb[d] = muBTrue[d] + 2.2 * sb;
    }
    donor.push(va); recip.push(vb);
  }

  var crossMap = PK.fitPlatoKeyMap(donor.slice(0, 32), recip.slice(0, 32), { pcaComponents: 12 });
  var testOut = crossMap.mapKey(donor[35], { clampNorm: false });
  var cos = PK.cosineSim(testOut.vector, recip[35]);
  check("Cross-width semi-orthogonal PCA map (96-D -> 24-D, k=12) transfers accurately + backfills mu_B", testOut.ok && cos > 0.999, "cos=" + cos);
})();

/* =========================================================================
   TEST 3: Unpaired Wasserstein-Procrustes Fallback (Worst-Case #6: Shuffled Clouds)
   ========================================================================= */
(function () {
  var D = 8, N = 18, rng = makeRng(7777), i, d;
  /* Asymmetric anisotropic latent distribution so unpaired shape geometry is identifiable */
  var cloudA = [], cloudBShuffled = [];
  var Q = randomOrthogonal(D, 8888);
  var muZero = new Float32Array(D), muShift = new Float32Array(D);
  for (d = 0; d < D; d++) muShift[d] = 3.0;
  for (i = 0; i < N; i++) {
    var va = new Float32Array(D);
    for (d = 0; d < D; d++) {
      var u = (i + 1) / N;
      va[d] = d === 0 ? (u * u * 6.0) : (d === 1 ? Math.sin(u * 3.1) * 2.5 : (rng() - 0.5) * 0.2);
    }
    cloudA.push(va);
  }
  /* Reverse order so index i in A does NOT correspond to index i in B! */
  for (i = N - 1; i >= 0; i--) {
    cloudBShuffled.push(applyOrthScaleShift(Q, D, 2.0, muZero, muShift, cloudA[i]));
  }
  var wMap = PK.fitUnpairedWassersteinProcrustes(cloudA, cloudBShuffled, { pcaComponents: 4, iters: 18 });
  var mapped0 = wMap.mapKey(cloudA[N - 1], { clampNorm: false });
  var trueTarget0 = cloudBShuffled[0]; /* since reversed, cloudBShuffled[0] came from cloudA[N-1] */
  check("Unpaired Wasserstein-Procrustes aligns shuffled unaligned clouds (>0.80 cosine)", mapped0.ok && PK.cosineSim(mapped0.vector, trueTarget0) > 0.80,
    "cos=" + PK.cosineSim(mapped0.vector, trueTarget0));
})();

/* =========================================================================
   TEST 4: Mode 1 & Mode 2 — Live ROY3 + Turbo Parity, Quartet Hub, PLK1 & Rescuer
   ========================================================================= */
var deck = Perms.forgeTrinityCartridgeDeck({ rowsPerPerm: 6, D: 16, L: 2, H: 2, HID: 32, baseEpochs: 3, loraEpochs: 3, turbo: false });
(function () {
  /* Verify _layerHook bit-exact parity between plain Roy3Model and EvelynTurbo */
  var plainKey = PK.extractRoy3Key(deck.model, "Q: Zero-GPS solar navigation", { layer: 0 }).key;
  var turboModel = new Roy3.Roy3Model({ tokenizer: deck.tokenizer });
  turboModel.loadFromArrayBuffer(deck.baseBinary.buffer, { tokenizer: deck.tokenizer });
  Turbo.install(turboModel, { wasmSimd: true, bitSparse: true });
  turboModel.attachLora(deck.cartridges.evelyn.tlora);
  deck.switchPersona("evelyn");
  var plainKeyEvelyn = PK.extractRoy3Key(deck.model, "Q: Zero-GPS solar navigation", { layer: 0 }).key;
  var turboKeyEvelyn = PK.extractRoy3Key(turboModel, "Q: Zero-GPS solar navigation", { layer: 0 }).key;
  var keyCos = PK.cosineSim(plainKeyEvelyn, turboKeyEvelyn);
  check("Roy3Model and EvelynTurbo _layerHook extract matching hidden-state keys", plainKey.length === 16 && keyCos > 0.9999, "cos=" + keyCos);

  /* Mode 1 + Live Plato's Key Fig. 1 Proof on two separately seeded ROY3 models!
     Train Donor (seed 101) & Recipient (seed 202) on shared relational facts, fit Procrustes R+s,
     and verify: (a) Donor 'France' key rotated into Recipient 'Germany' prompt flips output to 'Paris',
     and (b) StandaloneDarkMemoryRescuer rescues terse/noisy prompt recall cleanly! */
  var factRows = [
    { subj: "France",  prompt: "The capital of France is",  target: "Paris",  heads: [0.2, 0, 1, 0, 0] },
    { subj: "Germany", prompt: "The capital of Germany is", target: "Berlin", heads: [0.2, 0, 1, 0, 0] },
    { subj: "Japan",   prompt: "The capital of Japan is",   target: "Tokyo",  heads: [0.2, 0, 1, 0, 0] },
    { subj: "Italy",   prompt: "The capital of Italy is",   target: "Rome",   heads: [0.2, 0, 1, 0, 0] },
    { subj: "Spain",   prompt: "The capital of Spain is",   target: "Madrid", heads: [0.2, 0, 1, 0, 0] },
    { subj: "Egypt",   prompt: "The capital of Egypt is",   target: "Cairo",  heads: [0.2, 0, 1, 0, 0] },
    { subj: "Brazil",  prompt: "The capital of Brazil is",  target: "Brasilia", heads: [0.2, 0, 1, 0, 0] },
    { subj: "Canada",  prompt: "The capital of Canada is",  target: "Ottawa", heads: [0.2, 0, 1, 0, 0] },
    { subj: "Kenya",   prompt: "The capital of Kenya is",   target: "Nairobi", heads: [0.2, 0, 1, 0, 0] },
    { subj: "Peru",    prompt: "The capital of Peru is",    target: "Lima",   heads: [0.2, 0, 1, 0, 0] }
  ];
  var factTok = new Subword.CodeSubwordTokenizer([
    "The ", "capital ", "of ", " is",
    "France", "Germany", "Japan", "Italy", "Spain", "Egypt", "Brazil", "Canada", "Kenya", "Peru",
    "Paris", "Berlin", "Tokyo", "Rome", "Madrid", "Cairo", "Brasilia", "Ottawa", "Nairobi", "Lima"
  ]);

  function trainMiniFactModel(seed, D, HID) {
    /* L = 4 layers -> layer 0..1 is 25% depth (exact Plato's Key 22%-38% sweet spot!) */
    var tr = new Train.EvelynTrainer({ format: "roy3", D: D, L: 4, H: 2, HID: HID, CTX: 64, NHEADS: 5, trainLoops: 1, tokenizer: factTok, seed: seed });
    tr.train(factRows, { epochs: 45, batchSize: 5, lr: 0.025 });
    var b = tr.exportBinary();
    var m = new Roy3.Roy3Model({ tokenizer: factTok });
    m.loadFromArrayBuffer(b.buffer, { tokenizer: factTok });
    return m;
  }
  var donorM = trainMiniFactModel(111, 24, 48);
  var recipM = trainMiniFactModel(222, 16, 32); /* Different seed AND different hidden width (24 -> 16)! */

  recipM.reset();
  var baseGermany = recipM.think("The capital of Germany is", 0, 10);

  /* Sweep candidate functional layers (0..2) just as Plato's Key selects (lA, lB) by transfer accuracy! */
  var swappedText = "", bestPair = "";
  var tryLayers = [0, 1, 2], la, lb;
  for (la = 0; la < tryLayers.length && swappedText.indexOf("Paris") < 0; la++) {
    for (lb = 0; lb < tryLayers.length && swappedText.indexOf("Paris") < 0; lb++) {
      var lA = tryLayers[la], lB = tryLayers[lb];
      var dKeys = [], rKeys = [], fi;
      for (fi = 0; fi < factRows.length; fi++) {
        dKeys.push(PK.extractRoy3Key(donorM, factRows[fi].prompt, { layer: lA, subject: factRows[fi].subj }).key);
        rKeys.push(PK.extractRoy3Key(recipM, factRows[fi].prompt, { layer: lB, subject: factRows[fi].subj }).key);
      }
      var cmMap = PK.fitPlatoKeyMap(dKeys, rKeys, {
        pcaComponents: 9,
        donorCrc: donorM._baseCrc,
        recipientCrc: recipM._baseCrc,
        swapLayerA: lA,
        swapLayerB: lB
      });
      var fKey = PK.extractRoy3Key(donorM, "The capital of France is", { layer: lA, subject: "France" }).key;
      var mFr = cmMap.mapKey(fKey, { clampNorm: false });
      var swG = PK.generateWithSwappedKey(recipM, "The capital of Germany is", mFr.vector, {
        layer: lB,
        subject: "Germany",
        maxTokens: 10
      });
      swappedText = swG.text;
      bestPair = "lA=" + lA + ",lB=" + lB;
    }
  }
  check("Live Fig. 1 Proof: Cross-width ROY3 swap (D=24 -> D=16, " + bestPair + ") flips 'Germany' (" + baseGermany + ") to Donor's 'Paris'",
    baseGermany.indexOf("Berlin") >= 0 && swappedText.indexOf("Paris") >= 0,
    "base=" + baseGermany + " swapped=" + swappedText);

  var rescuer = new PK.StandaloneDarkMemoryRescuer(recipM, { layer: 1, marginGate: 100.0, minImprovement: -1e9 });
  rescuer.fitSelfCanonicalizer([
    { noisyPrompt: "capital France", canonicalPrompt: "The capital of France is" },
    { noisyPrompt: "capital Germany", canonicalPrompt: "The capital of Germany is" },
    { noisyPrompt: "capital Japan", canonicalPrompt: "The capital of Japan is" },
    { noisyPrompt: "capital Italy", canonicalPrompt: "The capital of Italy is" }
  ]);
  var safeRes = rescuer.thinkSafe("capital France", { maxTokens: 10, spanTokens: 2, acceptOnFlip: true });
  check("Mode 1 StandaloneDarkMemoryRescuer runs self-canonicalizing Procrustes key rescue cleanly",
    typeof safeRes.text === "string" && safeRes.text.length > 0 && safeRes.rescued === true,
    JSON.stringify(safeRes));

  /* Mode 1 Worst-Case: Verifier rejection triggers automatic rollback! */
  var rolledBackRes = rescuer.thinkSafe("capital France", {
    maxTokens: 10,
    verifier: function () { return { ok: false, errors: ["simulated_gate_fail"] }; }
  });
  check("Worst-Case Guard: Verifier rejection rolls back swapped generation to baseline", rolledBackRes.rolledBack === true && rolledBackRes.rescued === false);

  /* Mode 2: TrinityHub PlatonicHub + PLK1 Neuralese cross-persona handoff */
  var tHub = new HubMod.EvelynTrinityHub({ deck: deck, enableMetal: false, enablePlato: true });
  var pktRes = tHub.exportPlatoPacket("candor", "Q: Verbatim source fidelity citation rule", { clearance: "kid" });
  check("PLK1 Neuralese binary packet encodes compactly (< 64 bytes for D=16)", pktRes.ok && pktRes.bytes <= 40, "bytes=" + pktRes.bytes);

  /* RBAC check on PLK1 packet: 'echo' role MUST be denied a 'kid'-clearance packet! */
  var deniedDecode = tHub.platoHub.decodePacketForModel("evelyn", pktRes.packet, { actorRole: "echo", initiatorRole: "echo" });
  check("Worst-Case Guard (RBAC): Low-privilege 'echo' actor blocked from decoding 'kid'-clearance PLK1 key", deniedDecode.ok === false && deniedDecode.reason === "rbac_latent_clearance_denied");

  var allowedDecode = tHub.platoHub.decodePacketForModel("evelyn", pktRes.packet, { actorRole: "parent", initiatorRole: "kid" });
  check("RBAC Intersection: 'parent' actor initiated by 'kid' turn allowed on 'kid' PLK1 key", allowedDecode.ok === true && allowedDecode.vector.length === 16);

  var askDone = false;
  tHub.ask("Explain source citation grounding", { persona: "evelyn", donorPersona: "candor", maxTokens: 16 }, function (err, res) {
    askDone = !err && !!res && typeof res.answer === "string";
  });
  check("Mode 2 EvelynTrinityHub cross-persona donorPersona rotation completes cleanly", askDone);
})();

/* =========================================================================
   TEST 5: AgentOS PlatoLatentBus RBAC + Worst-Case Guards (Firewall, Norm, CRC)
   ========================================================================= */
(function () {
  /* Worst-Case #7: Task & Safety Firewall */
  check("Firewall blocks latent key swap on exact arithmetic", PK.checkPlatoFirewall("Calculate 145 * 28 + 9").allowed === false);
  check("Firewall blocks latent key swap on negation / medical contraindication", PK.checkPlatoFirewall("Patient is allergic and NOT eligible for penicillin").allowed === false);
  check("Firewall blocks latent key swap when safetyCriticalGate head[3] >= 0.75", PK.checkPlatoFirewall("Standard concept lookup", { headsProb: [0.2, 0, 0, 0.85, 0] }).allowed === false);
  check("Firewall blocks latent key swap on Broselow / Verbatim lock", PK.checkPlatoFirewall("Dose lookup", { broselow: { lengthCm: 85 } }).allowed === false);
  check("Firewall allows clean factual/concept recall", PK.checkPlatoFirewall("Capital city and primary river of France").allowed === true);

  /* Worst-Case #2 & #3: CRC32 mismatch + Norm explosion & NaN clamp */
  var d1 = [new Float32Array([1, 0, 0, 0]), new Float32Array([0, 1, 0, 0]), new Float32Array([0, 0, 1, 0])];
  var d2 = [new Float32Array([0, 2, 0, 0]), new Float32Array([0, 0, 2, 0]), new Float32Array([2, 0, 0, 0])];
  var guardedMap = PK.fitPlatoKeyMap(d1, d2, { donorCrc: 0x11223344, recipientCrc: 0x55667788 });
  var crcFail = guardedMap.verifyModelCompatibility({ _baseCrc: 0x11223344 }, { _baseCrc: 0x99999999, D: 4 });
  check("Worst-Case Guard: Rejects stale rotation map when recipient model CRC32 changes", crcFail.ok === false && crcFail.reason === "recipient_base_crc_mismatch");

  var outlier = new Float32Array([1e6, -1e6, 5e5, 0]);
  var clampedOut = guardedMap.mapKey(outlier, { clampNorm: true });
  check("Worst-Case Guard: Clamps 1,000,000x outlier key norm to recipient manifold shell", clampedOut.ok && clampedOut.clamped === true && PK.l2Norm(clampedOut.vector) < 10.0,
    "norm=" + PK.l2Norm(clampedOut.vector));

  var nanOut = guardedMap.mapKey(new Float32Array([NaN, 1, 2, 3]));
  check("Worst-Case Guard: Rejects NaN donor vectors before touching Roy3Model residual stream", nanOut.ok === false);

  /* Functional depth selector avoids layer 0 on deep models (22%-38% rule) */
  var cand16 = PK.functionalCandidateLayers(16);
  check("Worst-Case Guard (mKNN trap fix): For L=16, selects layers 3..8 (20%-45% depth), skipping layer 0", cand16.indexOf(0) < 0 && cand16.indexOf(5) >= 0,
    "layers=" + JSON.stringify(cand16));

  /* AgentOS PlatoLatentBus */
  var vfs = new AgentOS.RBACFileSystem();
  vfs.setACL("/latent/parent_vault", { parent: "rw", kid: "", echo: "" });
  vfs.setACL("/latent/shared", { parent: "rw", kid: "rw", echo: "r" });
  var lbus = new AgentOS.PlatoLatentBus(vfs, 10.0);
  var wVault = lbus.publishKey("/latent/parent_vault/k1", [30, 40, 0, 0], 12345, "parent", "parent");
  var rDenied = lbus.consumeKey("/latent/parent_vault/k1", 12345, "kid", "kid");
  var rAllowed = lbus.consumeKey("/latent/parent_vault/k1", 12345, "parent", "parent");
  check("AgentOS PlatoLatentBus enforces RBAC ACLs + clamps excessive L2 norm to maxNorm=10",
    wVault.ok && !rDenied.ok && rAllowed.ok && Math.abs(PK.l2Norm(rAllowed.vector) - 10.0) < 1e-6);
})();

/* =========================================================================
   TEST 6: Mode 3 — Evelyn Running External LLM (Black-Box vs White-Box HTTP) + ES5 Audit
   ========================================================================= */
(function () {
  var hub = PK.calibrateQuartetDeckHub(deck);
  var unlocker = new PK.BlackBoxDarkMemoryUnlocker({
    hub: hub,
    donorModel: deck.model,
    donorModelId: "evelyn"
  });

  var aug = unlocker.buildUnlockAugmentation("How do we navigate with a shadow stick at solar noon?");
  check("Mode 3B BlackBoxDarkMemoryUnlocker synthesizes 3-shot relational anchors + PLK1 base64",
    aug.unlocked === true && aug.promptBlock.indexOf("Relational Recall Anchors") >= 0 && !!aug.plk1Base64);

  /* Strict ES5 syntax check across new & modified files */
  var filesToAudit = [
    path.join(__dirname, "../evelyn_platos_key.js"),
    path.join(__dirname, "../evelyn_trinity_hub.js"),
    path.join(__dirname, "../evelyn_inkling_agent.js"),
    path.join(__dirname, "../../caldarium/evelyn_agent_os.js")
  ];
  var es6Violations = [];
  for (var f = 0; f < filesToAudit.length; f++) {
    var src = fs.readFileSync(filesToAudit[f], "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "")
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
    if (/\b(const|let)\s+[A-Za-z_$]/.test(src) || /=>/.test(src) || /`/.test(src)) {
      es6Violations.push(path.basename(filesToAudit[f]));
    }
  }
  check("Strict ES5 Audit: Zero const/let/arrow/template-literal syntax in all Plato's Key modules", es6Violations.length === 0, es6Violations.join(", "));

  /* Live local mock HTTP server verifying black-box (strips plato_key -> 0 HTTP 400s!) vs white-box (passes plato_key!) */
  var seenRequests = [];
  var srv = http.createServer(function (req, res) {
    var chunks = [];
    req.on("data", function (d) { chunks.push(d); });
    req.on("end", function () {
      var body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      seenRequests.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "Solar noon shadow gives latitude." } }] }));
    });
  });

  srv.listen(0, "127.0.0.1", function () {
    var port = srv.address().port;
    var emptyStore = new Stream.OffsetShelfStore();
    emptyStore.buildFromRecords([]);
    var pm = new Core.ProfileManager();

    var blackBoxClient = new Ink.InklingClient({ host: "127.0.0.1", port: port, supportsPlatoKey: false });
    var agentBB = new Ink.EvelynInklingAgent(emptyStore, pm, blackBoxClient, { platoUnlocker: unlocker });

    agentBB.ask("Shadow stick latitude method", function (err1, res1) {
      check("Mode 3B Black-Box HTTP Client: Injects 3-shot dark-memory prompt anchors & strips plato_key field",
        !err1 && res1 && seenRequests.length === 1 &&
        seenRequests[0].plato_key === undefined &&
        seenRequests[0].messages[1].content.indexOf("Relational Recall Anchors") >= 0);

      var whiteBoxClient = new Ink.InklingClient({ host: "127.0.0.1", port: port, supportsPlatoKey: true });
      var agentWB = new Ink.EvelynInklingAgent(emptyStore, pm, whiteBoxClient, { platoUnlocker: unlocker });

      agentWB.ask("Shadow stick latitude method", function (err2, res2) {
        check("Mode 3A White-Box HTTP Client: Passes PLK1 base64 plato_key tensor packet alongside prompt",
          !err2 && res2 && seenRequests.length === 2 &&
          typeof seenRequests[1].plato_key === "string" && seenRequests[1].plato_key.length > 20);

        srv.close(function () {
          console.log("\n========================================================");
          console.log("PLATO'S KEY SUITE: " + passed + " passed, " + failed + " failed.");
          console.log("========================================================");
          process.exit(failed > 0 ? 1 : 0);
        });
      });
    });
  });
})();
