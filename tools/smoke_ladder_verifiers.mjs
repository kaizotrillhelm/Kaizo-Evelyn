#!/usr/bin/env node
/* Smoke-test ladder checkers against known-good / known-bad fixtures. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVELYN = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const WT = require(path.join(EVELYN, "js", "test", "web_tasks.js"));
const FIX = path.join(EVELYN, "js", "test", "fixtures", "ladder");

const cases = [
  { task: "web_rung0_hello", file: "rung0_good.html", wantOk: true },
  { task: "web_rung0_hello", file: "rung0_bad.html", wantOk: false },
  { task: "web_rung2_interactive", file: "rung2_good.html", wantOk: true },
  { task: "web_rung4_canvas_anim", file: "rung4_good.html", wantOk: true }
];

let failed = 0;
for (const c of cases) {
  const html = fs.readFileSync(path.join(FIX, c.file), "utf8");
  const r = WT.verifyCode(c.task, html, { timeoutMs: 90000 });
  const ok = !!r.ok;
  const line = {
    task: c.task,
    file: c.file,
    wantOk: c.wantOk,
    gotOk: ok,
    passed: r.passed,
    total: r.total,
    errors: (r.errors || []).slice(0, 4)
  };
  console.log(JSON.stringify(line));
  if (ok !== c.wantOk) {
    failed++;
    console.error("FAIL mismatch", c.task, c.file);
  }
}

const out = path.join(EVELYN, "results", "_ladder_smoke.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), failed }, null, 2));
process.exit(failed ? 1 : 0);
