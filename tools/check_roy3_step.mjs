/* Step one token in the ES5 engine and write the score the parity check reads.
   node tools/check_roy3_step.mjs <model.roy3> <logits.json> [token] */
import fs from "fs";
import { createRequire } from "module";
var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");
var modelPath = process.argv[2];
var outPath = process.argv[3];
var token = parseInt(process.argv[4] || "2", 10);
var buf = fs.readFileSync(modelPath);
var m = new T3.Roy3Model();
m.load(buf);
m.step(token, 0, true);
var score = Array.prototype.slice.call(m.score);
var finite = score.length > 0 && score.every(function (v) { return isFinite(v); });
fs.writeFileSync(outPath, JSON.stringify({ token: token, score: score }));
console.log(JSON.stringify({
  bytes: buf.length,
  vocab: m.VOCAB, ctx: m.CTX, D: m.D, L: m.L, H: m.H,
  kvDim: m._kvDim, gqa: !!m._gqaNative,
  loops: m.trainLoops, ropeBase: m.meta && m.meta.ropeBase,
  relu2: !!(m.meta && m.meta.relu2),
  engram: !!(m.engram && m.engram.vecs),
  logits: score.length,
  finite: finite
}));
if (!finite) process.exit(1);
