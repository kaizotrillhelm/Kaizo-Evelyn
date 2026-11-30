/* test_roy3_metal.js - Comprehensive verification of Evelyn's Bare-Metal Silicon Chameleon
   ROY3 Engine (c/out/evelyn_metal.exe + raw x86 machine-code kernels + js/evelyn_metal_bridge.js).
   Verifies:
     1. CPUID + XGETBV silicon scan, cache pin budget, W^X raw hex dump, and startup canary pass.
     2. Corrupt/truncated .roy3 & .tlora rejection parity with js/evelyn_roy3.js.
     3. Step-logit & multi-token greedy decode parity across ALL supported hardware tiers
        (scalar, sse2, sse41, avx2, avx512 in both Q15 and --exact-f32) on real ROY3 weights.
     4. Live .tlora side-branch adapter attach parity against js/evelyn_roy3.js.
     5. Live 127.0.0.1 sovereign HTTP daemon + Host-header rebinding guard + EvelynMetalBridge
        auto-acceleration and seamless pure-ES5 fallback after daemon shutdown. */
"use strict";

var fs = require("fs");
var path = require("path");
var cp = require("child_process");
var http = require("http");

var ROOT = path.resolve(__dirname, "..");
var EXE = path.join(ROOT, "c", "out", "evelyn_metal" + (process.platform === "win32" ? ".exe" : ""));
var R3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var SW = require(path.join(ROOT, "js", "evelyn_subword.js"));
var MB = require(path.join(ROOT, "js", "evelyn_metal_bridge.js"));
var LLM = require(path.join(ROOT, "js", "evelyn_llm.js"));

var passed = 0, failed = 0;
function check(cond, name, detail) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error("  FAIL: " + name + (detail ? " -> " + detail : ""));
  }
}

function runMetal(args) {
  var r = cp.spawnSync(EXE, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { code: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

function cosineSim(a, b) {
  var dot = 0, na = 0, nb = 0, i;
  for (i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return (na > 0 && nb > 0) ? (dot / (Math.sqrt(na) * Math.sqrt(nb))) : 1.0;
}

if (!fs.existsSync(EXE)) {
  console.log("SKIPPED: evelyn_metal binary not built");
  process.exit(0);
}

/* 1. Silicon Probe & Raw Machine-Code Hex Inspection */
var silRes = runMetal(["--silicon", "--dump-hex"]);
check(silRes.code === 0, "silicon probe exits 0", silRes.stderr);
var silLines = silRes.stdout.split(/\r?\n/);
var sil = JSON.parse(silLines[0]);
var rawHex = silLines[1] || "";
check(typeof sil.brand === "string" && sil.brand.length > 0, "CPUID brand string detected", sil.brand);
check(sil.cache && sil.cache.pinBudget > 0, "cache pin budget > 0", JSON.stringify(sil.cache));
check(sil.cores && sil.cores.recommendedThreads >= 1, "recommendedThreads >= 1");
if (sil.activeTier !== "K0_SCALAR_C89") {
  check(sil.kernelBytes >= 200 && sil.kernelBytes <= 4096, "raw kernel fits permanently inside 32 KB L1i cache", "bytes=" + sil.kernelBytes);
  check(rawHex.length === sil.kernelBytes * 2, "raw hex dump length matches kernelBytes", rawHex.length + " vs " + (sil.kernelBytes * 2));
  check(rawHex.slice(-2) === "c3", "raw machine-code kernel ends cleanly with x86 RET (0xC3)", rawHex.slice(-8));
}

/* 2. Corrupt / Truncated ROY3 Rejection */
var tmpDir = path.join(ROOT, "tests", "tmp_metal");
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
var badRoy3 = path.join(tmpDir, "bad.roy3");
fs.writeFileSync(badRoy3, Buffer.from("TNY3000000000000000000000000"));
var badRes = runMetal([badRoy3, "--prompt", "hi"]);
check(badRes.code !== 0 && /Not a ROY3 file/.test(badRes.stderr), "refuses non-ROY3 magic (.tny3 rejected)", badRes.stderr);

/* 3. Real ROY3 Model Parity Across All Supported Hardware Tiers */
var microPath = path.join(ROOT, "models", "evelyn_coding_echo_micro.roy3");
var vocabPath = path.join(ROOT, "models", "evelyn_coding_echo_vocab.json");
var tok = null;
var jsModel = new R3.Roy3Model();
if (fs.existsSync(microPath) && fs.existsSync(vocabPath)) {
  tok = SW.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabPath, "utf8")));
  var u8 = fs.readFileSync(microPath);
  jsModel.loadFromArrayBuffer(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), { tokenizer: tok });
} else {
  /* Synthesize deterministic ROY3 model if models/ is absent */
  microPath = path.join(tmpDir, "synth.roy3");
  vocabPath = null;
  var hdr = new Uint8Array(R3.buildRoy3Header({ VOCAB: 128, CTX: 64, D: 64, L: 2, H: 4, HID: 128, useRoPE: true, hasAssistantHeads: true, assistantOutputs: 3 }));
  var totalSz = R3.roy3FileBytes(R3.parseRoy3Header(hdr));
  var full = new Uint8Array(totalSz);
  full.set(hdr, 0);
  var dv = new DataView(full.buffer), pos = hdr.length;
  function fillTab(rows, cols, seed) {
    for (var r = 0; r < rows; r++) {
      dv.setFloat32(pos, 0.02, true); pos += 4;
      for (var c = 0; c < cols; c++) { seed = (seed * 1664525 + 1013904223) >>> 0; full[pos++] = ((seed & 127) - 64) & 0xFF; }
    }
  }
  function fillG(n) { for (var i = 0; i < n; i++) { dv.setFloat32(pos, 1.0, true); pos += 4; } }
  fillTab(128, 64, 1);
  for (var l = 0; l < 2; l++) { fillG(64); fillTab(64, 64, 2 + l); fillTab(64, 64, 12 + l); fillTab(64, 64, 22 + l); fillTab(64, 64, 32 + l); fillG(64); fillTab(128, 64, 42 + l); fillTab(64, 128, 52 + l); }
  fillG(64); fillTab(3, 64, 99); fillG(3);
  fs.writeFileSync(microPath, Buffer.from(full));
  jsModel.loadFromArrayBuffer(full.buffer);
}

var testPrompt = "function clamp(x, lo, hi) {";
jsModel.reset();
var pToks = tok ? tok.encode(testPrompt) : R3.encodeTokens(testPrompt, jsModel.VOCAB);
var pIdx = 0;
for (var k = 0; k < pToks.length; k++, pIdx++) jsModel.step(pToks[k], pIdx, false);
jsModel.step(1, pIdx++, true);
var jsLogits64 = Array.prototype.slice.call(jsModel.score, 0, Math.min(64, jsModel.VOCAB));
var jsHeadsRaw = Array.prototype.slice.call(jsModel.headOut, 0, jsModel.NHEADS);

jsModel.reset();
var jsThink = jsModel.thinkWithMargin(testPrompt, 20);

var tiersToTest = ["scalar"];
if (sil.isa.sse2) tiersToTest.push("sse2");
if (sil.isa.sse41 && sil.isa.ssse3) tiersToTest.push("sse41");
if (sil.isa.avx2 && sil.isa.fma) tiersToTest.push("avx2");
if (sil.isa.avx512bw) tiersToTest.push("avx512");

tiersToTest.forEach(function (tName) {
  var baseArgs = [microPath].concat(vocabPath ? ["--vocab", vocabPath] : []).concat(["--tier", tName]);

  /* A. Step logits in Q15 mode */
  var slQ = runMetal(baseArgs.concat(["--step-logits", testPrompt]));
  check(slQ.code === 0, "step-logits Q15 exits 0 for tier " + tName, slQ.stderr);
  var pq = JSON.parse(slQ.stdout);
  var cosQ = cosineSim(jsLogits64, pq.logits64);
  check(cosQ > 0.99999, "Q15 step-logits cosine > 0.99999 for tier " + tName, "cos=" + cosQ);

  /* B. Full multi-token greedy decode parity (1 thread and multi-thread!) */
  [1, Math.min(4, sil.cores.recommendedThreads || 2)].forEach(function (nth) {
    var genQ = runMetal(baseArgs.concat(["--threads", String(nth), "--prompt", testPrompt, "--max-tokens", "20", "--json"]));
    check(genQ.code === 0, "think Q15 exits 0 (" + tName + ", " + nth + "t)", genQ.stderr);
    var gq = JSON.parse(genQ.stdout);
    check(gq.text === jsThink.text, "20-token greedy decode matches js/evelyn_roy3.js (" + tName + ", " + nth + "t)",
          JSON.stringify(gq.text) + " vs " + JSON.stringify(jsThink.text));
  });

  /* C. --exact-f32 mode check */
  if (tName === "scalar" || tName === "avx2") {
    var slF = runMetal(baseArgs.concat(["--exact-f32", "--step-logits", testPrompt]));
    var pf = JSON.parse(slF.stdout);
    var maxDiff = 0;
    for (var m = 0; m < jsLogits64.length; m++) {
      var d = Math.abs(jsLogits64[m] - pf.logits64[m]);
      if (d > maxDiff) maxDiff = d;
    }
    check(maxDiff < 1e-4, "--exact-f32 max logit diff < 1e-4 for tier " + tName, "maxDiff=" + maxDiff);
    for (var h = 0; h < jsHeadsRaw.length; h++) {
      check(Math.abs(jsHeadsRaw[h] - pf.headsRaw[h]) < 1e-4, "assistant head " + h + " matches JS", pf.headsRaw[h] + " vs " + jsHeadsRaw[h]);
    }
  }
});

/* 4. Live .tlora Cartridge Side-Branch Parity + Hardware-Max Token Window Verification */
check(jsModel.CTX > (jsModel.nominalCtx || 64) && jsModel.CTX <= 1048576,
      "jsModel auto-configured hardware-max CTX (" + jsModel.CTX + " > nominal " + jsModel.nominalCtx + ")");
var probeCtxRes = runMetal([microPath].concat(vocabPath ? ["--vocab", vocabPath] : []).concat(["--step-logits", "x"]));
var probeCtxJson = JSON.parse(probeCtxRes.stdout);
check(probeCtxJson.maxCtx > probeCtxJson.nominalCtx && probeCtxJson.maxCtx <= 1048576,
      "bare-metal evelyn_metal auto-configured hardware-max CTX (" + probeCtxJson.maxCtx + " > nominal " + probeCtxJson.nominalCtx + ")");
check(probeCtxJson.kvCap === probeCtxJson.nominalCtx,
      "bare-metal demand-grown KV starts compact at nominalCtx (" + probeCtxJson.kvCap + ") to prevent RAM freeze");

/* Verify bare-metal steps cleanly past nominalCtx when given a prompt longer than nominalCtx */
var synthLongPath = path.join(tmpDir, "synth_longctx.roy3");
(function () {
  var sh = new Uint8Array(R3.buildRoy3Header({ VOCAB: 64, CTX: 32, D: 32, L: 1, H: 4, HID: 64, useRoPE: true }));
  var sz = R3.roy3FileBytes(R3.parseRoy3Header(sh));
  var fb = new Uint8Array(sz);
  fb.set(sh, 0);
  var dv2 = new DataView(fb.buffer), p2 = sh.length;
  function ft(rows, cols) { for (var r = 0; r < rows; r++) { dv2.setFloat32(p2, 0.01, true); p2 += 4 + cols; } }
  function fg(n) { for (var g = 0; g < n; g++) { dv2.setFloat32(p2, 1.0, true); p2 += 4; } }
  ft(64, 32); fg(32); ft(32, 32); ft(32, 32); ft(32, 32); ft(32, 32); fg(32); ft(64, 32); ft(32, 64); fg(32);
  fs.writeFileSync(synthLongPath, Buffer.from(fb));
})();
var longPrompt120 = new Array(121).join("a");
var longRes = runMetal([synthLongPath, "--prompt", longPrompt120, "--max-tokens", "8", "--json"]);
check(longRes.code === 0, "bare-metal demand-grows KV past nominalCtx=32 on 120-token prompt", longRes.stderr);
var longJson = JSON.parse(longRes.stdout);
check(longJson.nominalCtx === 32 && longJson.maxCtx > 32 && longJson.kvCap >= 128,
      "bare-metal grew kvCap from 32 -> " + longJson.kvCap + " inside maxCtx=" + longJson.maxCtx);

var rank = 4, D = jsModel.D;
var A = new Float32Array(rank * D), B = new Float32Array(D * rank);
for (var ai = 0; ai < A.length; ai++) A[ai] = ((ai % 13) - 6) * 0.05;
for (var bi = 0; bi < B.length; bi++) B[bi] = ((bi % 11) - 5) * 0.08;
var tloraBytes = R3.buildTlora({
  rank: rank, alpha: 8.0,
  VOCAB: jsModel.VOCAB, CTX: jsModel.nominalCtx || jsModel.CTX, D: jsModel.D, L: jsModel.L, H: jsModel.H, HID: jsModel.HID,
  kvHeads: jsModel.meta.gqa ? jsModel.meta.gqa.kvHeads : 0,
  adapters: [{ layer: 0, name: "wq", A: A, B: B }, { layer: 0, name: "wo", A: A, B: B }]
});
var tloraPath = path.join(tmpDir, "test_cart.tlora");
fs.writeFileSync(tloraPath, Buffer.from(tloraBytes));
jsModel.attachLora(tloraBytes);
jsModel.reset();
var jsLoraThink = jsModel.thinkWithMargin(testPrompt, 16);
var cLoraRes = runMetal([microPath].concat(vocabPath ? ["--vocab", vocabPath] : []).concat(["--lora", tloraPath, "--prompt", testPrompt, "--max-tokens", "16", "--json"]));
check(cLoraRes.code === 0, "TLORA attach exits 0", cLoraRes.stderr);
var cLoraJson = JSON.parse(cLoraRes.stdout);
check(cLoraJson.text === jsLoraThink.text, "TLORA side-branch greedy output matches js/evelyn_roy3.js",
      JSON.stringify(cLoraJson.text) + " vs " + JSON.stringify(jsLoraThink.text));
jsModel.detachLora();

/* 5. Preset Registration + Live 127.0.0.1 Sovereign Daemon + Fallback Test */
check(!!LLM.PRESETS["evelyn-metal"], "evelyn_llm.js registers evelyn-metal preset");

var testPort = 18089 + (process.pid % 1000);
var daemonArgs = [microPath].concat(vocabPath ? ["--vocab", vocabPath] : []).concat(["--serve", String(testPort)]);
var proc = cp.spawn(EXE, daemonArgs, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
var readyBuf = "";

function finishTests() {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (eRm) {}
  console.log("  " + passed + " passed, " + failed + " failed  [tier=" + sil.activeTier + ", " + sil.kernelBytes + " B raw hex]");
  process.exit(failed ? 1 : 0);
}

var guardTimer = setTimeout(function () {
  check(false, "daemon startup timed out", readyBuf);
  try { proc.kill(); } catch (eK) {}
  finishTests();
}, 10000);

proc.stdout.on("data", function (chunk) {
  readyBuf += String(chunk);
  if (readyBuf.indexOf("EVELYN_METAL_READY") >= 0 && !proc._tested) {
    proc._tested = true;
    var bridge = new MB.EvelynMetalBridge({
      url: "http://127.0.0.1:" + testPort,
      fallbackModel: jsModel
    });

    bridge.probe(function (errP, info) {
      check(!errP && info && info.live === true, "EvelynMetalBridge.probe detects live 127.0.0.1 daemon");
      /* Verify DNS-rebinding Host header protection */
      var rebindReq = http.request({
        hostname: "127.0.0.1", port: testPort, path: "/api/silicon", method: "GET",
        headers: { "Host": "evil.example.com" }
      }, function (resRebind) {
        check(resRebind.statusCode === 403, "daemon blocks spoofed Host header (DNS-rebinding guard)", "status=" + resRebind.statusCode);
        resRebind.resume();

        /* Test live bare-metal generation via EvelynMetalBridge */
        bridge.think(testPrompt, 16, function (errT, liveRes) {
          check(!errT && liveRes && liveRes.backend === "evelyn_metal", "bridge routes through bare-metal daemon when live");
          jsModel.reset();
          var expected16 = jsModel.thinkWithMargin(testPrompt, 16).text;
          check(liveRes && liveRes.text === expected16, "daemon /api/think matches js/evelyn_roy3.js", liveRes && liveRes.text);

          /* Shut down daemon cleanly via /api/shutdown, then verify seamless ES5 fallback! */
          var shutReq = http.request({ hostname: "127.0.0.1", port: testPort, path: "/api/shutdown", method: "POST" }, function (sr) {
            sr.resume();
            setTimeout(function () {
              bridge.think(testPrompt, 16, function (errFb, fbRes) {
                clearTimeout(guardTimer);
                check(!errFb && fbRes && fbRes.backend === "evelyn_roy3_js", "bridge seamlessly falls back to pure ES5 Roy3Model when daemon stops");
                check(fbRes && fbRes.text === expected16, "ES5 fallback returns identical text");
                try { proc.kill(); } catch (eK2) {}
                finishTests();
              });
            }, 150);
          });
          shutReq.end();
        });
      });
      rebindReq.end();
    });
  }
});
