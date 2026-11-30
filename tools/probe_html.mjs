/* Greedy and one sampled HTML continuation from a .roy3.
   node tools/probe_html.mjs <model.roy3> */
import fs from "fs";
import { createRequire } from "module";
var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");

var args = process.argv.slice(2);
var noSep = args.includes("--no-sep");
var posArgs = args.filter(function (a) { return a !== "--no-sep"; });
var modelPath = posArgs[0];
var loraPath = posArgs[1] && posArgs[1].endsWith(".tlora") ? posArgs[1] : "";
var useSep = Boolean(loraPath) && !noSep;
var maxNew = 160;
var buf = fs.readFileSync(modelPath);
var model = new T3.Roy3Model();
model.load(buf);
if (loraPath) model.attachLora(fs.readFileSync(loraPath));

function encode(text) {
  var bytes = Buffer.from(text, "utf8"), ids = [], i;
  for (i = 0; i < bytes.length; i++) ids.push(bytes[i] < 2 ? 2 : bytes[i]);
  return ids;
}
function show(id) {
  if (id === 10) return "\n";
  if (id === 9) return "\t";
  if (id >= 32 && id < 127) return String.fromCharCode(id);
  return "";
}
function argmax(score) {
  var best = 0, bestV = -1e30, i;
  for (i = 0; i < score.length; i++) if (score[i] > bestV) { bestV = score[i]; best = i; }
  return best;
}
function sample(score, temp, seed) {
  var max = -1e30, i, sum = 0, probs = new Array(score.length);
  for (i = 0; i < score.length; i++) if (score[i] > max) max = score[i];
  for (i = 0; i < score.length; i++) {
    var z = (score[i] - max) / temp;
    probs[i] = z < -40 ? 0 : Math.exp(z);
    sum += probs[i];
  }
  seed = (seed * 1664525 + 1013904223) >>> 0;
  var r = (seed / 4294967296) * sum, acc = 0, pick = score.length - 1;
  for (i = 0; i < score.length; i++) {
    acc += probs[i];
    if (acc >= r) { pick = i; break; }
  }
  return { id: pick, seed: seed };
}
function run(prompt, temp) {
  model.reset();
  var ids = encode(prompt), i, seed = 7, pos = 0;
  for (i = 0; i < ids.length; i++, pos++) model.step(ids[i], pos, !useSep && i === ids.length - 1);
  if (useSep && pos < model.CTX - 1) model.step(1, pos++, true);
  var out = "";
  for (var n = 0; n < maxNew; n++) {
    var id = temp ? sample(model.score, temp, seed) : { id: argmax(model.score), seed: seed };
    seed = id.seed;
    if (id.id === 1) break;
    out += show(id.id);
    if (pos + 1 >= model.CTX) break;
    model.step(id.id, pos++, true);
  }
  return out;
}

var titles = ["Hello", "Garden"];
console.log("--- " + modelPath + (loraPath ? " + " + loraPath : "") + " protocol=" + (useSep ? "sep1" : "raw"));
for (var t = 0; t < titles.length; t++) {
  var prompt = "<!DOCTYPE html>\n<html>\n<head><title>" + titles[t] + "</title></head>\n<body>\n<h1>";
  console.log("GREEDY " + titles[t]);
  console.log(prompt + run(prompt, 0));
  console.log("");
}
