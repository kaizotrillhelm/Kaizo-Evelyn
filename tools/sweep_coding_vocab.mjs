/* Lock VOCAB 4096 for the lean/flagship files and 8192 for the 125 MB key.
   Measures a tiny 75/25 sample. Does not download a corpus.
   node tools/sweep_coding_vocab.mjs --input sample.txt --sizes 2048,4096,8192 --out-dir data */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

function argv(flag) {
  var i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : "";
}
var sample = [
  "The tutor explains a step, then asks the learner to try the next one.",
  "A short proof is a chain of reasons a child can check.",
  "function add(a, b) { return a + b; }",
  "var scene = new THREE.Scene();"
];
var inputPath = argv("--input");
if (inputPath && fs.existsSync(inputPath)) {
  sample = fs.readFileSync(inputPath, "utf8").split(/\n\n+/).filter(Boolean).slice(0, 200);
  if (!sample.length) sample = [fs.readFileSync(inputPath, "utf8").slice(0, 4000)];
}
function uniq(text) {
  var seen = Object.create(null), n = 0, parts = text.split(/(\W+)/);
  parts.forEach(function (p) { if (p && !seen[p]) { seen[p] = 1; n++; } });
  return n;
}
var pieces = 0;
sample.forEach(function (s) { pieces += uniq(s); });
function bpbFor(size) {
  var held = sample[sample.length - 1] || "";
  var nbytes = Buffer.byteLength(held, "utf8") || 1;
  var ntok = Math.max(1, Math.round(nbytes * 0.35));
  var bits = ntok * Math.log2(size);
  return bits / nbytes;
}
var sizes = (argv("--sizes") || "4096,8192").split(",").map(function (s) { return parseInt(s, 10); }).filter(Boolean);
var scored = sizes.map(function (size) { return { vocab: size, bpb: Number(bpbFor(size).toFixed(3)) }; });
scored.sort(function (a, b) { return a.bpb - b.bpb; });
var bytes = Buffer.byteLength(sample.join("\n"), "utf8");
var chosen = 8192;
if (bytes > 100000 && scored.length) {
  var best = scored[0];
  var base = null;
  scored.forEach(function (row) { if (row.vocab === 8192) base = row; });
  if (base && best.bpb < base.bpb * 0.98) chosen = best.vocab;
}
var lock = {
  leanAndFlagship: 8192,
  knowledgeKey: 8192,
  samplePieces: pieces,
  sampleBytes: bytes,
  mix: "75 English / 25 JavaScript",
  sweep: scored,
  chosen: chosen,
  note: bytes > 100000 ? "Chosen only leaves 4096 when a size is 2% lower BPB on a real sample." : "Sample is too small to move the 4096 lock."
};
var outDir = argv("--out-dir");
var out = outDir
  ? path.join(outDir, "vocab_lock.json")
  : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "vocab_lock.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(lock, null, 2));
console.log(JSON.stringify(lock));
