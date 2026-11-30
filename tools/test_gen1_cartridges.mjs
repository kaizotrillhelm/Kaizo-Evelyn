/* Greedy tests for one generation of .tlora cartridges.
   The trainer's row is prompt tokens, then token 1, then the target, then token 1.
   model.think feeds that separator. A probe that does not feed it is not this test.
   node tools/test_gen1_cartridges.mjs <model.roy3> <tlora-dir> <pairs-root> <out.jsonl> [shardIndex/shardCount]
*/
import fs from "fs";
import path from "path";
import { createRequire } from "module";

var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");

var modelPath = process.argv[2];
var tloraDir = process.argv[3];
var pairsRoot = process.argv[4];
var outPath = process.argv[5];
var shard = process.argv[6] || "";
var shardIndex = 0;
var shardCount = 1;
if (shard) {
  var parts = shard.split("/");
  shardIndex = parseInt(parts[0], 10);
  shardCount = parseInt(parts[1], 10);
}

var model = new T3.Roy3Model();
model.load(fs.readFileSync(modelPath));

function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  var lines = fs.readFileSync(p, "utf8").split(/\n/);
  var rows = [];
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].trim()) rows.push(JSON.parse(lines[i]));
  }
  return rows;
}

function answer(prompt) {
  model.reset();
  return model.think(prompt, 0, 96);
}

var files = fs.readdirSync(tloraDir).filter(function (n) { return n.endsWith(".tlora"); }).sort();
var fd = fs.openSync(outPath, "a");
var summary = [];

for (var fi = 0; fi < files.length; fi++) {
  if ((fi % shardCount) !== shardIndex) continue;
  var name = files[fi].replace(/\.tlora$/, "");
  var loraPath = path.join(tloraDir, files[fi]);
  var pairDir = path.join(pairsRoot, name);
  if (name === "html_page_1pass") pairDir = path.join(pairsRoot, "html_page_looped");
  var tests = readJsonl(path.join(pairDir, "tests.jsonl"));
  var trains = readJsonl(path.join(pairDir, "train.jsonl"));
  var targets = [];
  for (var ti = 0; ti < trains.length; ti++) targets.push(String(trains[ti].target || "").replace(/\s+$/, ""));
  var attachError = null;
  try { model.attachLora(fs.readFileSync(loraPath)); }
  catch (e) { attachError = String(e && e.message || e); }
  var hit = 0, memorized = 0, n = 0;
  if (!attachError) {
    for (var i = 0; i < tests.length; i++) {
      var t0 = Date.now();
      var text = answer(tests[i].prompt);
      var ms = Date.now() - t0;
      var expect = String(tests[i].expect || "").replace(/\s+$/, "");
      var got = String(text || "").replace(/\s+$/, "");
      var pass = expect.length > 0 && got.toLowerCase().indexOf(expect.toLowerCase()) >= 0;
      var mem = false;
      for (var k = 0; k < targets.length; k++) {
        if (targets[k] && got.indexOf(targets[k]) >= 0) { mem = true; break; }
      }
      if (pass) hit++;
      if (mem) memorized++;
      n++;
      fs.writeSync(fd, JSON.stringify({
        cartridge: name,
        base: modelPath,
        prompt: tests[i].prompt,
        expect: expect,
        continuation: text,
        pass: pass,
        memorized: mem,
        ms: ms
      }) + "\n");
    }
  } else {
    fs.writeSync(fd, JSON.stringify({
      cartridge: name, base: modelPath, attachError: attachError, pass: false
    }) + "\n");
  }
  model.detachLora();
  var line = name + " " + hit + "/" + n + " expect " + memorized + "/" + n + " memorized" + (attachError ? " ATTACH " + attachError : "");
  summary.push(line);
  console.log(line);
}

fs.closeSync(fd);
console.log("WROTE " + outPath + " shard " + shardIndex + "/" + shardCount);
