#!/usr/bin/env node
/**
 * run_4test_all.mjs — run all four coding-test arms with full logs.
 *
 * Arms (in order):
 *   1. evelyn_solo   — Roy3 alone (needs --roy3)
 *   2. qwen_lms      — Evelyn harness + LM Studio Qwen3.5-0.8B
 *   3. qwen_unsloth  — Evelyn harness + Unsloth/Jackrong Qwen3.5-0.8B
 *   4. inkling       — Evelyn harness + Inkling-2-Mini
 *
 * Usage:
 *   node tools/run_4test_all.mjs [--roy3 path] [--vocab path] [--out dir] [--trials N]
 *                                [--skip-solo] [--only arm1,arm2]
 *
 * Logs: <out>/_master_log.txt plus each arm's own folder (stdio tee'd).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVELYN = path.resolve(__dirname, "..");
const ARM_RUNNER = path.join(__dirname, "run_4test_arm.mjs");

function arg(n, d) {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d;
}
function has(n) { return process.argv.indexOf("--" + n) >= 0; }

const stamp = new Date().toISOString().slice(0, 10);
const OUT = path.resolve(arg("out", path.join(EVELYN, "results", "bench_4task_coding_" + stamp.replace(/-/g, "") )));
const TRIALS = arg("trials", "2");
const ROY3 = arg("roy3", null);
const VOCAB = arg("vocab", null);
const IR_MODE = arg("ir-mode", null); /* null = arm default; "0"|"1" forces */
const ONLY = (arg("only", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const SKIP_SOLO = has("skip-solo");

const ALL_ARMS = ["evelyn_solo", "qwen_lms", "qwen_unsloth", "inkling"];
let arms = ONLY.length ? ONLY : ALL_ARMS.slice();
if (SKIP_SOLO) arms = arms.filter((a) => a !== "evelyn_solo");

fs.mkdirSync(OUT, { recursive: true });
/* Use _runner_log.txt (not _master_log.txt) so a parent .cmd redirect cannot EBUSY-lock us on Windows. */
const masterLog = path.join(OUT, "_runner_log.txt");
const progressPath = path.join(OUT, "_progress.json");

function log(line) {
  const s = "[" + new Date().toISOString() + "] " + line;
  console.log(s);
  try { fs.appendFileSync(masterLog, s + "\n"); }
  catch (eLog) { console.error("log write failed: " + (eLog && eLog.message || eLog)); }
}

function writeProgress(obj) {
  fs.writeFileSync(progressPath, JSON.stringify(obj, null, 2));
}

function runArm(arm) {
  return new Promise((resolve) => {
    const armOut = path.join(OUT, arm);
    fs.mkdirSync(armOut, { recursive: true });
    const armLog = path.join(OUT, "_" + arm + "_log.txt");
    const args = [
      ARM_RUNNER,
      "--arm", arm,
      "--out", armOut,
      "--trials", String(TRIALS),
      "--stream-driver", "1",
      "--metrics", "1"
    ];
    if (arm === "evelyn_solo") {
      if (!ROY3) {
        const msg = "evelyn_solo skipped: pass --roy3 path/to/model.roy3";
        log(msg);
        fs.writeFileSync(path.join(armOut, "LEFT.md"), "# LEFT\n\n" + msg + "\n");
        resolve({ arm, status: 2, skipped: true, reason: msg });
        return;
      }
      args.push("--roy3", ROY3);
      if (VOCAB) args.push("--vocab", VOCAB);
      /* Remediation default: full IR solo (not solo_raw-only). */
      args.push("--conds", "alone,loop,notes,skill", "--solo-mode", "full");
      args.push("--ir-mode", IR_MODE != null ? IR_MODE : "1");
    } else if (IR_MODE != null) {
      args.push("--ir-mode", IR_MODE);
    }

    log("START arm=" + arm + " out=" + armOut);
    fs.writeFileSync(armLog, "=== " + arm + " start " + new Date().toISOString() + " ===\n");
    fs.appendFileSync(armLog, "node " + args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ") + "\n\n");

    const child = spawn(process.execPath, args, {
      cwd: EVELYN,
      env: Object.assign({}, process.env),
      stdio: ["ignore", "pipe", "pipe"]
    });
    const tee = (buf, stream) => {
      const text = buf.toString();
      process[stream].write(text);
      fs.appendFileSync(armLog, text);
      fs.appendFileSync(masterLog, text);
    };
    child.stdout.on("data", (b) => tee(b, "stdout"));
    child.stderr.on("data", (b) => tee(b, "stderr"));
    child.on("close", (code) => {
      const status = code == null ? 1 : code;
      log("END arm=" + arm + " status=" + status);
      fs.appendFileSync(armLog, "\n=== end status=" + status + " " + new Date().toISOString() + " ===\n");
      resolve({ arm, status, skipped: false, log: armLog, out: armOut });
    });
  });
}

async function main() {
  log("=== run_4test_all ===");
  log("out=" + OUT);
  log("arms=" + arms.join(","));
  if (ROY3) log("roy3=" + ROY3);
  writeProgress({ phase: "start", arms, at: new Date().toISOString() });

  const results = [];
  for (const arm of arms) {
    writeProgress({ phase: "running", arm, done: results.map((r) => r.arm), at: new Date().toISOString() });
    const r = await runArm(arm);
    results.push(r);
    writeProgress({ phase: "after", results, at: new Date().toISOString() });
  }

  /* Light rollup counts from each results.json if present. */
  const counts = {};
  for (const r of results) {
    const rp = path.join(r.out || path.join(OUT, r.arm), "results.json");
    let pass = null, total = null;
    if (fs.existsSync(rp)) {
      try {
        const j = JSON.parse(fs.readFileSync(rp, "utf8"));
        const rows = j.rows || j.results || j.trials || [];
        if (Array.isArray(rows) && rows.length) {
          total = rows.length;
          pass = rows.filter((x) => x && (x.pass === true || x.ok === true || x.passed === true)).length;
        } else if (j.summary) {
          pass = j.summary.pass;
          total = j.summary.total;
        }
      } catch (e) { /* leave null */ }
    }
    counts[r.arm] = { status: r.status, skipped: !!r.skipped, pass, total, log: r.log || null };
  }
  fs.writeFileSync(path.join(OUT, "_final_counts.json"), JSON.stringify({
    at: new Date().toISOString(),
    out: OUT,
    counts
  }, null, 2));

  log("ROLLUP " + JSON.stringify(counts));
  const failed = results.filter((r) => !r.skipped && r.status !== 0);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
