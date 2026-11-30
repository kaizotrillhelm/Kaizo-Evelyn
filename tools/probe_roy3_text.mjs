/* Greedy byte-level continuations for a finished .roy3.
   node tools/probe_roy3_text.mjs <model.roy3> [maxNew] */
import fs from "fs";
import { createRequire } from "module";
var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");

var modelPath = process.argv[2];
var maxNew = parseInt(process.argv[3] || "48", 10);
var buf = fs.readFileSync(modelPath);
var model = new T3.Roy3Model();
model.load(buf);

function encode(text) {
  var bytes = Buffer.from(text, "utf8");
  var ids = [];
  for (var i = 0; i < bytes.length; i++) ids.push(bytes[i] < 2 ? 2 : bytes[i]);
  return ids;
}

function show(id) {
  if (id === 1) return "<eos>";
  if (id === 10) return "\n";
  if (id === 9) return "\t";
  if (id >= 32 && id < 127) return String.fromCharCode(id);
  return "\\x" + id.toString(16);
}

function argmax(score) {
  var best = 0, bestV = -1e30, i;
  for (i = 0; i < score.length; i++) if (score[i] > bestV) { bestV = score[i]; best = i; }
  var max = bestV, sum = 0;
  for (i = 0; i < score.length; i++) {
    var z = score[i] - max;
    sum += z < -40 ? 0 : Math.exp(z);
  }
  return { id: best, p: Math.exp(bestV - max) / sum };
}

function continueFrom(prompt) {
  model.reset();
  var ids = encode(prompt);
  var t0 = Date.now();
  var i, pick;
  for (i = 0; i < ids.length; i++) model.step(ids[i], i, i === ids.length - 1);
  var out = "";
  var stops = 0;
  var first = null;
  for (var n = 0; n < maxNew; n++) {
    pick = argmax(model.score);
    if (first === null) first = pick;
    if (pick.id === 1) { stops++; break; }
    out += show(pick.id);
    var pos = ids.length + n;
    if (pos + 1 >= model.CTX) break;
    model.step(pick.id, pos, true);
  }
  return {
    prompt: prompt,
    text: out,
    firstId: first.id,
    firstChar: show(first.id),
    firstP: Math.round(first.p * 1000) / 1000,
    stoppedOnEos: stops === 1,
    ms: Date.now() - t0
  };
}

var prompts = [
  "Hello, ",
  "function add(a, b) { ",
  "The sun is ",
  "console.log(\"Hello, world\");\n"
];
var rows = [];
for (var p = 0; p < prompts.length; p++) rows.push(continueFrom(prompts[p]));
var again = continueFrom("Hello, ");
console.log(JSON.stringify({
  file: modelPath,
  bytes: buf.length,
  vocab: model.VOCAB,
  loops: model.trainLoops,
  greedyRepeat: again.text === rows[0].text,
  rows: rows
}, null, 2));
