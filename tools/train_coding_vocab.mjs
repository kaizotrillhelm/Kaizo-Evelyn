#!/usr/bin/env node
/**
 * train_coding_vocab.mjs
 * Trains a CodeSubwordTokenizer BPE vocab from clean IR JSON + HTML/CSS/Three.js
 * corpus text (data/coding_corpus/corpus_texts.txt) — no Eloquent JS prose.
 * Writes data/coding_corpus/vocab.json (CodeSubwordTokenizer.toJSON()).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const CORPUS_DIR = path.join(ROOT, "data", "coding_corpus");
const TEXTS = path.join(CORPUS_DIR, "corpus_texts.txt");
const PAIRS = path.join(CORPUS_DIR, "pairs.jsonl");
const OUT = path.join(CORPUS_DIR, "vocab.json");
const TARGET_VOCAB = Number(process.env.CODING_VOCAB || 8192);

function isCodeish(s) {
  return /function\s+|<\/?[a-zA-Z]|```|buildScene|WebIR|SceneIR|localStorage|THREE\.|"sections"|"objects"|<!DOCTYPE/i.test(s);
}

function main() {
  if (!fs.existsSync(TEXTS) && !fs.existsSync(PAIRS)) {
    console.error("Missing corpus — run tools/build_coding_corpus.mjs first");
    process.exit(1);
  }
  const SW = require(path.join(ROOT, "js", "evelyn_subword.js"));
  const tok = new SW.CodeSubwordTokenizer();
  const chunks = [];

  if (fs.existsSync(PAIRS)) {
    fs.readFileSync(PAIRS, "utf8").split(/\n+/).forEach(function (line) {
      if (!line.trim()) return;
      try {
        var row = JSON.parse(line);
        if (row.target && isCodeish(row.target)) chunks.push(row.target);
        if (row.prompt && isCodeish(row.prompt)) chunks.push(row.prompt);
      } catch (e) { /* skip */ }
    });
  }
  if (fs.existsSync(TEXTS)) {
    fs.readFileSync(TEXTS, "utf8").split(/\n\n+/).forEach(function (block) {
      if (block && isCodeish(block)) chunks.push(block);
    });
  }
  if (!chunks.length) {
    console.error("No code-ish chunks found for vocab training");
    process.exit(1);
  }

  const stats = tok.trainFromCorpus(chunks, TARGET_VOCAB, 200000);
  const json = tok.toJSON();
  fs.mkdirSync(CORPUS_DIR, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(json), "utf8");
  console.log("Wrote " + OUT);
  console.log("chunks=" + chunks.length + " vocabSize=" + stats.vocabSize +
    " charsPerToken=" + stats.charsPerToken +
    " extra=" + (json.extra ? json.extra.length : 0));
}

main();
