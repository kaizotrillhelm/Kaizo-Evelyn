/* tools/compile_eshf.js - Compiles tools/build_shelves.js .txt shelves (or any .txt folder)
   into a zero-RAM disk-backed .eshf binary cartridge + optional offline EXP: training pairs.

   Usage:
     node tools/compile_eshf.js <shelves_dir_or_file> <out.eshf> [--shelf-name js-docs] [--emit-pairs pairs.jsonl] */
"use strict";
var fs = require("fs");
var path = require("path");
var LR = require("../js/evelyn_lock_ring.js");

var args = process.argv.slice(2);
var inputPath = args[0], outFile = args[1];
if (!inputPath || !outFile) {
  console.log("usage: node tools/compile_eshf.js <shelves_dir_or_file> <out.eshf> [--shelf-name name] [--emit-pairs out.jsonl]");
  process.exit(2);
}
function arg(n, d) { var i = args.indexOf("--" + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; }
var forcedShelf = arg("shelf-name", null);
var pairsOut = arg("emit-pairs", null);

var files = [];
if (fs.statSync(inputPath).isDirectory()) {
  fs.readdirSync(inputPath).filter(function (f) { return /\.txt$/i.test(f); }).sort()
    .forEach(function (f) { files.push(path.join(inputPath, f)); });
} else {
  files.push(inputPath);
}

var records = [], pairs = [], i, j;
for (i = 0; i < files.length; i++) {
  var f = files[i], shelf = forcedShelf || path.basename(f, ".txt").replace(/-\d+$/, "");
  var paras = fs.readFileSync(f, "utf8").replace(/\r/g, "").split(/\n\s*\n/);
  for (j = 0; j < paras.length; j++) {
    var p = paras[j].replace(/\n+/g, " ").trim();
    if (p.length < 24) continue;
    var colon = p.indexOf(":");
    var topic = (colon > 2 && colon < 48) ? p.slice(0, colon).trim() : p.split(/\s+/).slice(0, 4).join(" ");
    var body = (colon > 2 && colon < 48) ? p.slice(colon + 1).trim() : p;
    records.push({ shelf: shelf, topic: topic, fullText: body });
    if (pairsOut && pairs.length < 2000 && body.length >= 30) {
      var cue = body.split(/\s+/).slice(0, 10).join(" ").slice(0, 72);
      pairs.push({ prompt: "EXP:" + cue, target: topic.toLowerCase().slice(0, 32) });
    }
  }
}

var info = LR.writeEshf(outFile, records);
var treePath = outFile.replace(/\.eshf$/i, "") + ".tree.json";
var shelves = {};
records.forEach(function (r) { shelves[r.shelf] = (shelves[r.shelf] || 0) + 1; });
fs.writeFileSync(treePath, JSON.stringify({ shelves: shelves, eshf: path.basename(outFile) }));
console.log("Compiled " + files.length + " file(s) -> " + info.file + " (" + info.entries + " cards | index " +
  Math.round(info.indexBytes / 1024) + " KB | disk corpus " + Math.round(info.blobBytes / 1024) + " KB -> 0 B RAM)");
if (pairsOut) {
  fs.writeFileSync(pairsOut, pairs.map(function (p) { return JSON.stringify(p); }).join("\n") + "\n");
  console.log("Wrote " + pairs.length + " self-supervised EXP training pairs -> " + pairsOut);
}
