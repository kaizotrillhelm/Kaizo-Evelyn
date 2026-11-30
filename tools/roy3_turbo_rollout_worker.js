"use strict";
/* tools/roy3_turbo_rollout_worker.js
   Fast WASM SIMD128 + Int8 KV-cache batch rollout runner for tools/rsi_looper_roy3.py.
   Executes rollouts directly inside the sovereign JS runtime (evelyn_roy3.js + evelyn_turbo.js)
   so RSI self-play and blind evaluation match target deployment bit-for-bit. */

var fs = require("fs");
var path = require("path");

var ROOT = path.resolve(__dirname, "..");
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));

function makeRng(seed) {
  var s = (seed >>> 0) || 123456789;
  return function () {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function sampleNextId(logits, temperature, rng) {
  var V = logits.length;
  var bestId = 2, bestVal = -1e30, v;
  if (!(temperature > 1e-4)) {
    for (v = 1; v < V; v++) {
      if (logits[v] > bestVal) { bestVal = logits[v]; bestId = v; }
    }
    return bestId;
  }
  var K = Math.min(6, V - 1);
  var topI = new Int32Array(K);
  var topV = new Float64Array(K);
  for (var k = 0; k < K; k++) { topI[k] = 2; topV[k] = -1e30; }
  for (v = 1; v < V; v++) {
    var val = logits[v];
    if (val > topV[K - 1]) {
      var ins = K - 1;
      while (ins > 0 && val > topV[ins - 1]) {
        topV[ins] = topV[ins - 1];
        topI[ins] = topI[ins - 1];
        ins--;
      }
      topV[ins] = val;
      topI[ins] = v;
    }
  }
  var maxV = topV[0], sum = 0.0;
  var probs = new Float64Array(K);
  for (k = 0; k < K; k++) {
    probs[k] = Math.exp((topV[k] - maxV) / temperature);
    sum += probs[k];
  }
  var r = rng() * sum, acc = 0.0;
  for (k = 0; k < K; k++) {
    acc += probs[k];
    if (r <= acc) return topI[k];
  }
  return topI[0];
}

function main() {
  var reqPath = process.argv[2];
  var outPath = process.argv[3];
  var req = JSON.parse(fs.readFileSync(reqPath, "utf8"));
  var model = new Roy3.Roy3Model();
  model.load(fs.readFileSync(req.basePath));
  if (req.tloraPath && fs.existsSync(req.tloraPath)) {
    model.attachLora(fs.readFileSync(req.tloraPath));
  }
  var tok = null;
  if (req.vocabPath && fs.existsSync(req.vocabPath)) {
    tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(req.vocabPath, "utf8")));
  }
  Turbo.install(model, { tokenizer: tok });

  var defaultLoops = model.inferenceLoops || model.trainLoops || 1;
  var defaultGamma = (model.loopx && model.loopx.gamma !== undefined) ? model.loopx.gamma : 0.75;
  var results = [];
  var jobs = req.jobs || [];

  for (var j = 0; j < jobs.length; j++) {
    var job = jobs[j];
    var loops = job.inferenceLoops || defaultLoops;
    if ((model.inferenceLoops || model.trainLoops || 1) !== loops) {
      model.setInferenceLoops(loops, { banachGamma: job.banachGamma || defaultGamma, scaleMode: 2 });
    }
    var maxNew = job.maxTokens || 80;
    var temp = job.temperature || 0.0;
    var rng = makeRng((job.seed || 2026) + j * 7919);

    var rawIds = tok
      ? tok.encode(job.prompt)
      : Array.from(Buffer.from(job.prompt, "utf8")).map(function (b) { return b < 2 ? 32 : b; });
    var maxPrompt = Math.max(16, model.CTX - maxNew - 4);
    var ids = rawIds.slice(-maxPrompt).concat([1]);

    model.reset();
    var pos = 0;
    for (var i = 0; i < ids.length; i++) {
      model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
    }
    var outIds = [];
    for (var s = 0; s < maxNew && pos < model.CTX; s++) {
      var nextId = sampleNextId(model.score, temp, rng);
      if (nextId <= 1) break;
      outIds.push(nextId);
      model.step(nextId, pos++, true);
    }
    var text = tok ? tok.decode(outIds) : Buffer.from(outIds).toString("utf8");
    results.push(text);
  }
  fs.writeFileSync(outPath, JSON.stringify({ results: results }), "utf8");
}

main();
