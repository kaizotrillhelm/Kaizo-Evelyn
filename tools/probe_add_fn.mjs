import fs from "fs";
import { createRequire } from "module";
var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");
var files = process.argv.slice(2);
var prompt = "function add(a, b) { ";
function enc(text) {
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
for (var f = 0; f < files.length; f++) {
  var m = new T3.Roy3Model();
  m.load(fs.readFileSync(files[f]));
  var ids = enc(prompt), i;
  for (i = 0; i < ids.length; i++) m.step(ids[i], i, i === ids.length - 1);
  var out = "";
  for (var n = 0; n < 140; n++) {
    var best = 0, bv = -1e30, k;
    for (k = 0; k < m.score.length; k++) if (m.score[k] > bv) { bv = m.score[k]; best = k; }
    if (best === 1) break;
    out += show(best);
    m.step(best, ids.length + n, true);
  }
  console.log("--- " + files[f]);
  console.log(prompt + out);
  console.log("");
}
