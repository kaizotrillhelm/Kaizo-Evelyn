/* Score held-out tests for .tlora cartridges on the ES5 engine.
   node tools/probe_cartridges.mjs <model.roy3> <cartridgeRoot> <tloraDir> <out.jsonl> [shard] [shards]
   A level is scored only from real greedy generations. Missing cartridges are recorded as missing. */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");

var args = process.argv.slice(2);
var useSep = !args.includes("--no-sep");
var posArgs = args.filter(function (a) { return a !== "--no-sep"; });
var modelPath = posArgs[0];
var root = posArgs[1];
var tloraDir = posArgs[2];
var outPath = posArgs[3];
var shard = parseInt(posArgs[4] || "0", 10);
var shards = parseInt(posArgs[5] || "1", 10);

var model = new T3.Roy3Model();
model.load(fs.readFileSync(modelPath));
var manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
fs.writeFileSync(outPath, "");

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
function hit(text, expect) {
  var esc = String(expect).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^a-z0-9])" + esc + "([^a-z0-9]|$)").test(String(text).toLowerCase());
}
function generate(prompt, maxNew, expect) {
  model.reset();
  var ids = encode(prompt), i, pos = 0;
  for (i = 0; i < ids.length; i++, pos++) model.step(ids[i], pos, !useSep && i === ids.length - 1);
  if (useSep && pos < model.CTX - 1) model.step(1, pos++, true);
  var text = "";
  for (var n = 0; n < maxNew; n++) {
    var id = argmax(model.score);
    if (id === 1) break;
    text += show(id);
    if (hit(text, expect)) break;
    if (pos + 1 >= model.CTX) break;
    model.step(id, pos++, true);
  }
  return text;
}

var done = 0;
for (var c = 0; c < manifest.length; c++) {
  if ((c % shards) !== shard) continue;
  var item = manifest[c];
  var loraPath = path.join(tloraDir, item.name + ".tlora");
  var tests = fs.readFileSync(path.join(root, item.tests), "utf8").trim().split(/\n/).map(function (line) {
    return JSON.parse(line);
  });
  if (!fs.existsSync(loraPath)) {
    fs.appendFileSync(outPath, JSON.stringify({ name: item.name, missing: true, tests: tests.length, passed: 0 }) + "\n");
    console.log("MISSING " + item.name);
    continue;
  }
  var t0 = Date.now();
  model.attachLora(fs.readFileSync(loraPath));
  var passed = 0, rows = [];
  for (var t = 0; t < tests.length; t++) {
    var maxNew = 32;
    if (item.name.indexOf("html") === 0) maxNew = 140;
    else if (item.name.indexOf("js3d") === 0) maxNew = 80;
    else if (item.name === "math_L10") maxNew = 48;
    else if (item.name.indexOf("math") === 0) maxNew = 16;
    var text = generate(tests[t].prompt, maxNew, tests[t].expect);
    var ok = hit(text, tests[t].expect);
    if (ok) passed++;
    rows.push({ expect: tests[t].expect, pass: ok, output: text.slice(0, 240) });
  }
  var rec = { name: item.name, protocol: useSep ? "sep1" : "raw", tests: tests.length, passed: passed, ms: Date.now() - t0, rows: rows };
  fs.appendFileSync(outPath, JSON.stringify(rec) + "\n");
  console.log(item.name + " " + passed + "/" + tests.length + " " + rec.ms + "ms");
  done++;
}
console.log("shard " + shard + " scored " + done);
