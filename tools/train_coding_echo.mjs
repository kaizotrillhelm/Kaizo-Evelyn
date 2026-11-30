#!/usr/bin/env node
/**
 * train_coding_echo.mjs
 * Orchestrates PyTorch train_roy3.py for Evelyn's coding Echo:
 *   1) optional smoke (small dims)
 *   2) trainLoops=1 and trainLoops=2 at full (or reduced) size
 *   3) keep the better loss as models/evelyn_coding_echo.roy3 + vocab + meta
 *
 * Prefer gpu_arbiter when present:
 *   node CalderaWorld_2026-10-24/tools/gpu_arbiter.mjs run llama_server -- <cmd>
 *
 * Flags:
 *   --smoke-only     only small smoke model
 *   --skip-smoke     skip smoke
 *   --no-arbiter     run python directly
 *   --full           try full dims (D256 L6 H8 HID768 CTX1024 epochs20)
 *   --js-fallback    if pytorch fails, run train_coding_echo_js.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ATLANTIS = path.resolve(ROOT, "..");
const CORPUS = path.join(ROOT, "data", "coding_corpus");
const PAIRS = path.join(CORPUS, "pairs.jsonl");
const VOCAB = path.join(CORPUS, "vocab.json");
const MODELS = path.join(ROOT, "models");
const LOG_DIR = path.join(ROOT, "results", "bench_4task_2026-11-23", "training");
const TRAIN_PY = path.join(ROOT, "tools", "train_roy3.py");
const ARBITER = path.join(ATLANTIS, "CalderaWorld_2026-10-24", "tools", "gpu_arbiter.mjs");

const args = process.argv.slice(2);
const has = (f) => args.indexOf(f) >= 0;
const smokeOnly = has("--smoke-only");
const skipSmoke = has("--skip-smoke");
const noArbiter = has("--no-arbiter");
const wantFull = has("--full");
const jsFallback = has("--js-fallback") || !has("--no-js-fallback");

function log(msg) {
  const line = "[" + new Date().toISOString() + "] " + msg;
  console.log(line);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(path.join(LOG_DIR, "train_coding_echo.log"), line + "\n");
}

function run(cmd, cmdArgs, label) {
  log("RUN " + label + ": " + cmd + " " + cmdArgs.join(" "));
  const r = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    env: process.env,
    maxBuffer: 32 * 1024 * 1024
  });
  const out = (r.stdout || "") + (r.stderr || "");
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOG_DIR, label.replace(/\W+/g, "_") + ".txt"), out);
  if (out) process.stdout.write(out.slice(-4000));
  return { code: r.status == null ? 1 : r.status, out: out, error: r.error };
}

function parseLastLoss(text) {
  const re = /epoch\s+\d+\/\d+\s+loss\s+([0-9.]+)/gi;
  let m, last = null;
  while ((m = re.exec(text))) last = Number(m[1]);
  return last;
}

function pythonTrain(outPath, dims, trainLoops, label) {
  const pyArgs = [
    TRAIN_PY, PAIRS, outPath,
    "--tokenizer", VOCAB,
    "--max-target-tokens", String(dims.maxTargetTokens || 256),
    "--D", String(dims.D),
    "--L", String(dims.L),
    "--H", String(dims.H),
    "--HID", String(dims.HID),
    "--CTX", String(dims.CTX),
    "--epochs", String(dims.epochs),
    "--train-loops", String(trainLoops),
    "--batch", String(dims.batch || 8),
    "--seed", "7"
  ];
  /* VOCAB from tokenizer length unless overridden */
  if (dims.VOCAB) {
    pyArgs.push("--VOCAB", String(dims.VOCAB));
  }

  if (!noArbiter && fs.existsSync(ARBITER)) {
    /* llama_server workload: GPU-capable slot; arbiter leases a card then runs the command */
    return run(process.execPath, [
      ARBITER, "run", "llama_server", "--",
      "python", ...pyArgs
    ], label);
  }
  return run("python", pyArgs, label);
}

function copyVocabBeside(modelPath) {
  const dest = path.join(path.dirname(modelPath), "evelyn_coding_echo_vocab.json");
  fs.copyFileSync(VOCAB, dest);
  /* also copy as vocab.json beside the model for loaders that look for that name */
  fs.copyFileSync(VOCAB, path.join(path.dirname(modelPath), "vocab.json"));
  return dest;
}

function writeMeta(meta) {
  const p = path.join(MODELS, "evelyn_coding_echo_meta.json");
  fs.writeFileSync(p, JSON.stringify(meta, null, 2));
  log("Wrote " + p);
  return p;
}

function ensureInputs() {
  if (!fs.existsSync(PAIRS) || !fs.existsSync(VOCAB)) {
    log("Building corpus + vocab first…");
    let r = run(process.execPath, [path.join(ROOT, "tools", "build_coding_corpus.mjs")], "build_corpus");
    if (r.code !== 0) throw new Error("build_coding_corpus failed");
    r = run(process.execPath, [path.join(ROOT, "tools", "train_coding_vocab.mjs")], "train_vocab");
    if (r.code !== 0) throw new Error("train_coding_vocab failed");
  }
  fs.mkdirSync(MODELS, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

function main() {
  ensureInputs();
  const vocabJson = JSON.parse(fs.readFileSync(VOCAB, "utf8"));
  const vocabSize = 256 + ((vocabJson.extra && vocabJson.extra.length) || 0);

  const smokeDims = {
    D: 64, L: 2, H: 4, HID: 128, CTX: 256, epochs: 3,
    maxTargetTokens: 128, batch: 8, VOCAB: vocabSize
  };
  const midDims = {
    D: 128, L: 4, H: 4, HID: 256, CTX: 512, epochs: 12,
    maxTargetTokens: 256, batch: 6, VOCAB: vocabSize
  };
  const fullDims = {
    D: 256, L: 6, H: 8, HID: 768, CTX: 1024, epochs: 20,
    maxTargetTokens: 256, batch: 4, VOCAB: vocabSize
  };

  const results = [];

  if (!skipSmoke) {
    const smokeOut = path.join(MODELS, "evelyn_coding_echo_smoke.roy3");
    const r = pythonTrain(smokeOut, smokeDims, 1, "smoke_loops1");
    results.push({
      kind: "smoke", trainLoops: 1, code: r.code,
      loss: parseLastLoss(r.out), path: smokeOut,
      bytes: fs.existsSync(smokeOut) ? fs.statSync(smokeOut).size : 0,
      error: r.error && String(r.error)
    });
    if (r.code !== 0 && smokeOnly) {
      log("Smoke failed; trying JS fallback");
      return fallbackJs();
    }
  }

  if (smokeOnly) {
    promoteBest(results, smokeDims, vocabSize);
    return;
  }

  const dims = wantFull ? fullDims : midDims;
  const out1 = path.join(MODELS, "evelyn_coding_echo_loops1.roy3");
  const out2 = path.join(MODELS, "evelyn_coding_echo_loops2.roy3");

  let r1 = pythonTrain(out1, dims, 1, "full_loops1");
  results.push({
    kind: wantFull ? "full" : "mid", trainLoops: 1, code: r1.code,
    loss: parseLastLoss(r1.out), path: out1,
    bytes: fs.existsSync(out1) ? fs.statSync(out1).size : 0
  });

  if (r1.code !== 0) {
    log("PyTorch trainLoops=1 failed; JS fallback=" + jsFallback);
    if (jsFallback) return fallbackJs();
    process.exit(1);
  }

  let r2 = pythonTrain(out2, dims, 2, "full_loops2");
  results.push({
    kind: wantFull ? "full" : "mid", trainLoops: 2, code: r2.code,
    loss: parseLastLoss(r2.out), path: out2,
    bytes: fs.existsSync(out2) ? fs.statSync(out2).size : 0
  });

  promoteBest(results.filter((x) => x.kind !== "smoke" || x.code === 0), dims, vocabSize);
}

function promoteBest(candidates, dims, vocabSize) {
  const ok = candidates.filter((c) => c.code === 0 && c.bytes > 0 && fs.existsSync(c.path));
  if (!ok.length) {
    log("No successful model to promote");
    if (jsFallback) return fallbackJs();
    process.exit(1);
  }
  ok.sort((a, b) => {
    const la = a.loss == null ? 1e9 : a.loss;
    const lb = b.loss == null ? 1e9 : b.loss;
    if (la !== lb) return la - lb;
    return a.trainLoops - b.trainLoops;
  });
  const best = ok[0];
  const finalPath = path.join(MODELS, "evelyn_coding_echo.roy3");
  fs.copyFileSync(best.path, finalPath);
  const vocabBeside = copyVocabBeside(finalPath);
  const meta = {
    trainLoops: best.trainLoops,
    loss: best.loss,
    dims: {
      D: dims.D, L: dims.L, H: dims.H, HID: dims.HID, CTX: dims.CTX,
      epochs: dims.epochs, maxTargetTokens: dims.maxTargetTokens
    },
    vocabSize: vocabSize,
    modelPath: finalPath,
    vocabPath: vocabBeside,
    bytes: fs.statSync(finalPath).size,
    candidates: candidates,
    trainedAt: new Date().toISOString(),
    trainer: "train_roy3.py"
  };
  writeMeta(meta);
  log("KEPT trainLoops=" + best.trainLoops + " loss=" + best.loss + " bytes=" + meta.bytes);
  console.log(JSON.stringify({ ok: true, trainLoops: best.trainLoops, loss: best.loss, bytes: meta.bytes, path: finalPath }, null, 2));
}

function fallbackJs() {
  log("Invoking train_coding_echo_js.mjs");
  const r = run(process.execPath, [path.join(ROOT, "tools", "train_coding_echo_js.mjs")], "js_fallback");
  process.exit(r.code || 0);
}

try {
  main();
} catch (e) {
  log("FATAL " + (e && e.stack || e));
  if (jsFallback) fallbackJs();
  else process.exit(1);
}
