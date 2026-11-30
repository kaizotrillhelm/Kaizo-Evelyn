#!/usr/bin/env node
/**
 * run_4test_arm.mjs — claim a GPU (when needed), start llama_pinned for one GGUF arm,
 * run js/test/evelyn_4test_bench.js, then stop the server and release the lease.
 *
 * Arms:
 *   evelyn_solo   — Roy3 only (no llama-server)
 *   qwen_lms      — E:\Models\lmstudio-community\Qwen3.5-0.8B-GGUF\...
 *   qwen_unsloth  — E:\Models\unsloth\Qwen3.5-0.8B-GGUF\...
 *   inkling       — E:\Models\lmstudio-community\Inkling-2-Mini-GGUF\...
 *
 * Never uses LM Studio app port 1234. Restored 2026-11-27 after a vNext stub overwrite.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVELYN = path.resolve(__dirname, "..");
const ATANTIS = path.resolve(EVELYN, "..");
const ARBITER_CLI = path.join(ATANTIS, "CalderaWorld_2026-10-24", "tools", "gpu_arbiter.mjs");
const PINNED = path.join(ATANTIS, "CalderaWorld_2026-10-24", "tools", "world_cli", "evals", "llama_pinned.mjs");
const BENCH = path.join(EVELYN, "js", "test", "evelyn_4test_bench.js");

function arg(n, d) {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d;
}
function has(n) { return process.argv.indexOf("--" + n) >= 0; }

const ARM = String(arg("arm", "evelyn_solo"));
const DEFAULT_PORT = ({
  evelyn_solo: 1251,
  qwen_lms: 1251,
  qwen_unsloth: 1252,
  inkling: 1249
})[ARM] || 1251;
const PORT = Number(arg("port", String(DEFAULT_PORT)));
const HOST = arg("host", "127.0.0.1");
const TRIALS = arg("trials", "2");
const TASKS = arg("tasks", "web_landing,web_dashboard,three_lighthouse,three_orrery");
const CONDS = arg("conds", "alone,loop,notes,skill");
const MAXTOK = arg("maxtokens", ARM === "evelyn_solo" ? "2048" : "6000");
const STREAM = arg("stream-driver", ARM === "evelyn_solo" ? "0" : "1");
const METRICS = arg("metrics", "1");
const OUT = path.resolve(arg("out", path.join(EVELYN, "results", "bench_4task", ARM)));
const SOLO_MODE = arg("solo-mode", ARM === "evelyn_solo" ? "full" : null);
const ROY3 = arg("roy3", null);
const VOCAB = arg("vocab", null);
const IR_MODE = arg("ir-mode", null);
const WAIT_S = Number(arg("wait", "21600"));

const ARM_CFG = {
  qwen_lms: {
    workload: "llama_server",
    vram: 3500,
    file: "E:\\Models\\lmstudio-community\\Qwen3.5-0.8B-GGUF\\Qwen3.5-0.8B-Q8_0.gguf",
    model: "qwen3.5-0.8b",
    backend: "qwen",
    key: "lmstudio-community/qwen3.5-0.8b",
    ctx: 32768,
    kv: null
  },
  qwen_unsloth: {
    workload: "llama_server",
    vram: 3500,
    file: "E:\\Models\\unsloth\\Qwen3.5-0.8B-GGUF\\Qwen3.5-0.8B-Q8_0.gguf",
    model: "qwen3.5-0.8b",
    backend: "qwen",
    key: "unsloth/qwen3.5-0.8b",
    ctx: 32768,
    kv: null
  },
  inkling: {
    workload: "inkling",
    vram: 19000,
    file: "E:\\Models\\lmstudio-community\\Inkling-2-Mini-GGUF\\Inkling-2-Mini-Q4_K_M.gguf",
    model: "inkling",
    backend: "inkling",
    key: "thinkingmachines/inkling-2-mini",
    /* Full 102400 OOMs on cold start sometimes; 65536 still covers the 4-task prompts. */
    ctx: 65536,
    kv: "q8_0"
  }
};

fs.mkdirSync(OUT, { recursive: true });
console.log("=== run_4test_arm " + ARM + " ===");

function claimGpu(workload, vram, note) {
  console.log("GPU claim (CLI twin of this launcher):");
  console.log("  node " + ARBITER_CLI + " claim " + workload + " --wait " + WAIT_S + " --vram " + vram + " --note " + JSON.stringify(note));
  const r = spawnSync(process.execPath, [
    ARBITER_CLI, "claim", workload,
    "--wait", String(WAIT_S),
    "--vram", String(vram),
    "--note", note,
    "--pid", String(process.pid)
  ], { cwd: ATANTIS, encoding: "utf8", timeout: (WAIT_S + 60) * 1000 });
  const out = (r.stdout || "") + (r.stderr || "");
  process.stdout.write(out);
  if (r.status !== 0) throw new Error("gpu claim failed status=" + r.status);
  try {
    return JSON.parse((r.stdout || "").trim().split(/\n/).filter(Boolean).pop());
  } catch (e) {
    throw new Error("gpu claim did not return JSON lease: " + (r.stdout || "").slice(0, 400));
  }
}

function releaseGpu(lease) {
  if (!lease || !lease.id) return;
  spawnSync(process.execPath, [ARBITER_CLI, "release", lease.id], {
    cwd: ATANTIS, encoding: "utf8", timeout: 30000
  });
  console.log("Lease released: " + lease.id);
}

async function main() {
  let lease = null;
  let handle = null;
  let code = 1;
  try {
    if (ARM === "evelyn_solo") {
      if (!ROY3 || !fs.existsSync(path.resolve(EVELYN, ROY3))) {
        throw new Error("evelyn_solo needs --roy3 path (missing " + ROY3 + ")");
      }
      console.log("Running bench (Roy3 solo, no llama-server):");
      code = await runBench({
        model: "tiny3",
        backend: "tiny3",
        port: PORT
      });
    } else {
      const cfg = ARM_CFG[ARM];
      if (!cfg) throw new Error("unknown arm " + ARM);
      if (!fs.existsSync(cfg.file)) throw new Error("missing GGUF " + cfg.file);

      lease = claimGpu(cfg.workload, cfg.vram, "4test " + ARM);
      const device = lease.device || "CUDA1";
      console.log("Starting llama_pinned: " + cfg.file);

      process.env.GPU_QUEUE = "off"; /* lease already held */
      const pinned = await import(pathToFileURL(PINNED).href);
      handle = await pinned.startLlama(cfg.key, {
        device,
        fallback: device === "CUDA0" ? ["CUDA1"] : ["CUDA0"],
        port: PORT,
        ctx: cfg.ctx,
        file: cfg.file,
        kvForce: cfg.kv,
        allowAny: true
      });
      console.log("Server ready: " + (handle.device_line || handle.device || device));

      const infoPath = path.join(OUT, "server_start.jsonl");
      fs.writeFileSync(infoPath, JSON.stringify({
        at: new Date().toISOString(),
        arm: ARM,
        file: cfg.file,
        port: PORT,
        device: handle.device,
        device_line: handle.device_line,
        ctx: handle.ctx,
        kv_type: handle.kv_type,
        lease
      }) + "\n");

      console.log("Running bench:");
      code = await runBench({
        model: cfg.model,
        backend: cfg.backend,
        port: PORT,
        serverInfo: infoPath
      });
    }
  } catch (e) {
    console.error("FATAL " + (e && e.stack || e));
    code = 1;
  } finally {
    if (handle) {
      try {
        const pinned = await import(pathToFileURL(PINNED).href);
        pinned.stopLlama(handle);
        console.log("Server stopped.");
      } catch (eStop) {
        console.error("stopLlama: " + (eStop && eStop.message || eStop));
      }
    }
    releaseGpu(lease);
  }
  process.exit(code);
}

function runBench(opts) {
  return new Promise((resolve) => {
    const args = [
      BENCH,
      "--arm", ARM,
      "--port", String(opts.port),
      "--host", HOST,
      "--model", opts.model,
      "--backend", opts.backend,
      "--conds", CONDS,
      "--tasks", TASKS,
      "--trials", String(TRIALS),
      "--maxtokens", String(MAXTOK),
      "--out", OUT,
      "--stream-driver", String(STREAM),
      "--metrics", String(METRICS)
    ];
    if (opts.serverInfo) args.push("--server-info", opts.serverInfo);
    if (SOLO_MODE) args.push("--solo-mode", SOLO_MODE);
    if (ROY3) args.push("--roy3", ROY3);
    if (VOCAB) args.push("--vocab", VOCAB);
    if (IR_MODE != null) args.push("--ir-mode", String(IR_MODE));

    console.log("  node " + args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" "));
    const child = spawn(process.execPath, args, {
      cwd: EVELYN,
      env: Object.assign({}, process.env),
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (b) => process.stdout.write(b));
    child.stderr.on("data", (b) => process.stderr.write(b));
    child.on("close", (c) => resolve(c == null ? 1 : c));
  });
}

main();
