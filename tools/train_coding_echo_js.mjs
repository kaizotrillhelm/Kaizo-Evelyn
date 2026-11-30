#!/usr/bin/env node
/**
 * train_coding_echo_js.mjs
 * CPU/JS fallback mini Echo using EvelynTrainer (js/evelyn_train.js).
 * Small dims so the solo arm can still load a real .roy3 when CUDA is unavailable.
 *
 * Compares trainLoops 1 vs 2; keeps the better final train loss as
 * models/evelyn_coding_echo.roy3 (+ vocab + meta).
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import { spawnSync } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const CORPUS = path.join(ROOT, "data", "coding_corpus");
const PAIRS = path.join(CORPUS, "pairs.jsonl");
const VOCAB = path.join(CORPUS, "vocab.json");
const MODELS = path.join(ROOT, "models");
const LOG_DIR = path.join(ROOT, "results", "bench_4task_2026-11-23", "training");

function ensureCorpus() {
  if (!fs.existsSync(PAIRS)) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "build_coding_corpus.mjs")], {
      cwd: ROOT, encoding: "utf8"
    });
    if (r.status) throw new Error("build_coding_corpus failed: " + (r.stderr || r.stdout));
  }
  if (!fs.existsSync(VOCAB)) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "train_coding_vocab.mjs")], {
      cwd: ROOT, encoding: "utf8"
    });
    if (r.status) throw new Error("train_coding_vocab failed: " + (r.stderr || r.stdout));
  }
}

function loadRows() {
  const lines = fs.readFileSync(PAIRS, "utf8").split(/\r?\n/);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const o = JSON.parse(lines[i]);
    rows.push({ prompt: o.prompt, target: o.target, heads: o.heads });
  }
  let MDL = null;
  try { MDL = require(path.join(ROOT, "js", "evelyn_mdl.js")); } catch (e) { /* optional */ }
  if (MDL && MDL.filterTrainingRows) return MDL.filterTrainingRows(rows);
  return rows;
}

function trainOnce(rows, trainLoops, dims) {
  const Train = require(path.join(ROOT, "js", "evelyn_train.js"));
  const tr = new Train.EvelynTrainer({
    format: "roy3",
    D: dims.D,
    L: dims.L,
    H: dims.H,
    HID: dims.HID,
    CTX: dims.CTX,
    NHEADS: dims.NHEADS,
    trainLoops: trainLoops,
    seed: 7 + trainLoops,
    tokenizerJSON: VOCAB,
    maxTargetTokens: dims.maxTargetTokens
  });
  const hist = tr.train(rows, {
    epochs: dims.epochs,
    lr: dims.lr,
    batchSize: dims.batch,
    trackPrequential: false,
    onEpoch: function (info) {
      if (info.epoch === 1 || info.epoch % 2 === 0 || info.epoch === info.epochs) {
        console.log("loops=" + trainLoops + " epoch " + info.epoch + "/" + info.epochs +
          " lmLoss=" + info.lmLoss.toFixed(4));
      }
    }
  });
  const last = hist.length ? hist[hist.length - 1].lmLoss : null;
  const bin = tr.exportBinary();
  return { loss: last, binary: bin, VOCAB: tr.VOCAB, D: tr.D, L: tr.L, H: tr.H, HID: tr.HID, CTX: tr.CTX, trainLoops: tr.trainLoops };
}

function main() {
  ensureCorpus();
  fs.mkdirSync(MODELS, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });

  const rows = loadRows();
  console.log("JS trainer rows=" + rows.length);

  const dims = {
    D: 64,
    L: 2,
    H: 4,
    HID: 128,
    CTX: 384,
    epochs: 6,
    lr: 0.012,
    batch: 8,
    maxTargetTokens: 128,
    NHEADS: 0
  };
  /* Enable heads if any row has them */
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].heads && rows[i].heads.length) {
      dims.NHEADS = Math.max(dims.NHEADS, rows[i].heads.length);
    }
  }

  const c1 = trainOnce(rows, 1, dims);
  const p1 = path.join(MODELS, "evelyn_coding_echo_js_loops1.roy3");
  fs.writeFileSync(p1, Buffer.from(c1.binary));

  const c2 = trainOnce(rows, 2, dims);
  const p2 = path.join(MODELS, "evelyn_coding_echo_js_loops2.roy3");
  fs.writeFileSync(p2, Buffer.from(c2.binary));

  const best = (c2.loss != null && c1.loss != null && c2.loss < c1.loss - 0.02) ? c2 :
    (c1.loss != null && c2.loss != null && c1.loss <= c2.loss) ? c1 :
    (c1.loss == null ? c2 : c1);
  const bestLoops = best === c2 ? 2 : 1;
  const bestPath = bestLoops === 2 ? p2 : p1;

  const finalPath = path.join(MODELS, "evelyn_coding_echo.roy3");
  fs.copyFileSync(bestPath, finalPath);
  fs.copyFileSync(VOCAB, path.join(MODELS, "evelyn_coding_echo_vocab.json"));
  fs.copyFileSync(VOCAB, path.join(MODELS, "vocab.json"));

  const meta = {
    trainLoops: bestLoops,
    loss: best.loss,
    dims: {
      D: dims.D, L: dims.L, H: dims.H, HID: dims.HID, CTX: dims.CTX,
      epochs: dims.epochs, maxTargetTokens: dims.maxTargetTokens
    },
    vocabSize: best.VOCAB,
    modelPath: finalPath,
    bytes: fs.statSync(finalPath).size,
    candidates: [
      { trainLoops: 1, loss: c1.loss, path: p1, bytes: fs.statSync(p1).size },
      { trainLoops: 2, loss: c2.loss, path: p2, bytes: fs.statSync(p2).size }
    ],
    trainedAt: new Date().toISOString(),
    trainer: "evelyn_train.js / train_coding_echo_js.mjs"
  };
  fs.writeFileSync(path.join(MODELS, "evelyn_coding_echo_meta.json"), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(LOG_DIR, "js_fallback_meta.json"), JSON.stringify(meta, null, 2));

  console.log(JSON.stringify({
    ok: true,
    trainLoops: bestLoops,
    loss: best.loss,
    bytes: meta.bytes,
    path: finalPath
  }, null, 2));
}

main();
