// tools/test_parity_multitoken.mjs
// Verifies JS Roy3Model vs Python parity across 16 positions (tests RoPE, GQA, DeepLoop, SMELT, ReLU2, Engram, .tlora).
// Usage: node tools/test_parity_multitoken.mjs <model.roy3> [lora.tlora] [--out <json>] [--no-py] [--no-engram]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const T3 = require("../js/evelyn_roy3.js");
const HERE = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const posArgs = [];
let outJson = "";
let runPy = true;
let noEngram = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out" && args[i + 1]) { outJson = args[++i]; }
  else if (args[i] === "--no-py") { runPy = false; }
  else if (args[i] === "--no-engram") { noEngram = true; }
  else posArgs.push(args[i]);
}

const modelPath = posArgs[0];
const loraPath = posArgs[1] && posArgs[1].endsWith(".tlora") ? posArgs[1] : "";
if (!modelPath) {
  console.error("Usage: node tools/test_parity_multitoken.mjs <model.roy3> [lora.tlora] [--out <json>] [--no-py] [--no-engram]");
  process.exit(2);
}
if (!outJson) outJson = modelPath + ".parity16.json";

const tokens = [72, 101, 108, 108, 111, 44, 32, 102, 117, 110, 99, 116, 105, 111, 110, 32]; // 16 tokens

const m = new T3.Roy3Model();
m.load(fs.readFileSync(modelPath));
if (noEngram) m.engram = null;
if (loraPath) m.attachLora(fs.readFileSync(loraPath));

for (let p = 0; p < tokens.length; p++) {
  m.step(tokens[p] % m.VOCAB, p, p === tokens.length - 1);
}
const score = Array.from(m.score);
const finite = score.every(Number.isFinite);
fs.writeFileSync(outJson, JSON.stringify({ tokens, score }));
if (!finite) {
  console.error("FAIL: non-finite logits at p=" + (tokens.length - 1));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, pos: tokens.length - 1, vocab: m.VOCAB, finite, engram: !!m.engram, lora: !!loraPath, outJson }));

if (runPy && !noEngram) {
  const pyArgs = [path.join(HERE, "parity_roy3.py"), modelPath, outJson];
  if (loraPath) pyArgs.push(loraPath);
  const py = spawnSync(process.env.PYTHON || "python", pyArgs, { encoding: "utf8" });
  if (py.stdout) process.stdout.write(py.stdout);
  if (py.stderr) process.stderr.write(py.stderr);
  if (py.status !== 0) process.exit(py.status || 1);
}
