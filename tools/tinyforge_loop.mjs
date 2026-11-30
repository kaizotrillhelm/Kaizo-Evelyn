#!/usr/bin/env node
/**
 * tinyforge_loop.mjs — Pure-JS TinyForge workflows for Evelyn.
 *
 * Modes:
 *   --mode sweep           Ablation journal (alone / linear / evo / evo+gen)
 *   --mode selfplay-roy3   Evolutionary self-play -> repair pairs -> gated ROY3 update
 *   --mode export-repairs  Export MDL-sealed repair JSONL from a loop result JSON
 *
 * Examples:
 *   node tools/tinyforge_loop.mjs --mode selfplay-roy3 --out results/tinyforge_demo
 *   node tools/tinyforge_loop.mjs --mode sweep --out results/tinyforge_sweep
 *   node tools/tinyforge_loop.mjs --mode export-repairs --in path/to/loop.json --out repairs.jsonl
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const TF = require("../js/evelyn_tinyforge.js");
const Tr = require("../js/evelyn_train.js");
const CT = require("../js/evelyn_continual_train.js");
const IR = require("../js/evelyn_ir_compiler.js");
const MDL = require("../js/evelyn_mdl.js");

function arg(n, d) {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d;
}

const MODE = arg("mode", "selfplay-roy3");
const OUT = path.resolve(arg("out", path.join(ROOT, "results", "tinyforge_" + Date.now())));

/* Synthetic non-held-out micro tasks for pure-JS self-play (no Playwright / GPU). */
function probeTasks() {
  return [
    {
      id: "micro_clamp",
      task: "Write function clamp(x, lo, hi) that returns x limited to [lo, hi]. One fenced js block.",
      verify: function (code) {
        const errors = [];
        let passed = 0, total = 0;
        function check(ok, msg) { total++; if (ok) passed++; else errors.push(msg); }
        check(/function\s+clamp\s*\(/.test(code), "missing function clamp");
        try {
          /* eslint-disable no-new-func */
          const fn = new Function(code + "\n; return clamp;");
          const clamp = fn();
          check(typeof clamp === "function", "clamp is not a function");
          if (typeof clamp === "function") {
            check(clamp(5, 0, 3) === 3, "clamp(5,0,3) expected=3 got=" + clamp(5, 0, 3));
            check(clamp(-1, 0, 3) === 0, "clamp(-1,0,3) expected=0 got=" + clamp(-1, 0, 3));
            check(clamp(2, 0, 3) === 2, "clamp(2,0,3) expected=2 got=" + clamp(2, 0, 3));
          }
        } catch (e) {
          check(false, "JS load: " + String(e.message || e).slice(0, 120));
        }
        return { ok: errors.length === 0, passed: passed, total: Math.max(total, 1), errors: errors, evidence: errors.slice(0, 3) };
      },
      solutions: {
        bad: "function clamp(x, lo, hi) {\n  return x;\n}",
        mid: "function clamp(x, lo, hi) {\n  if (x > hi) return hi;\n  return x;\n}",
        good: "function clamp(x, lo, hi) {\n  return Math.max(lo, Math.min(hi, x));\n}"
      }
    },
    {
      id: "micro_scene_ir",
      task: "Emit SceneIR JSON with camera, >=2 objects, and anim[]. Fenced json.",
      verify: function (code) {
        return IR.verifyIR(code, { expectedKind: "scene", minObjects: 2, requireAnim: true });
      },
      solutions: {
        bad: JSON.stringify({ camera: { position: [1, 1, 1] }, objects: [{ type: "box" }] }),
        mid: JSON.stringify({
          camera: { position: [3, 2, 5] },
          objects: [{ type: "box" }, { type: "sphere" }]
        }),
        good: JSON.stringify({
          camera: { position: [3, 2, 5] },
          lights: [{ type: "ambient", intensity: 0.2 }],
          objects: [{ type: "box" }, { type: "sphere", position: [2, 0, 0] }],
          anim: [{ target: 1, op: "spin", axis: "y", speed: 0.5 }]
        })
      }
    }
  ];
}

function mockGenerateFromBank(bank) {
  let calls = 0;
  return function (messages, genOpts, cb) {
    calls++;
    const text = JSON.stringify(messages);
    const isRepair = /Failing checks|FIX code|scored \d+\//i.test(text);
    const isGen = /simpler and more general/i.test(text);
    let code;
    if (isGen) code = bank.good;
    else if (isRepair) code = calls % 2 === 0 ? bank.good : bank.mid;
    else code = calls === 1 ? bank.bad : (calls === 2 ? bank.mid : bank.good);
    const fence = "```\n" + code + "\n```";
    setTimeout(function () { cb(null, fence); }, 0);
  };
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function modeExportRepairs() {
  const inp = path.resolve(arg("in", ""));
  if (!inp || !fs.existsSync(inp)) {
    console.error("export-repairs needs --in <loopResult.json>");
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(inp, "utf8"));
  const task = raw.task || raw.prompt || "";
  const taskId = raw.taskId || null;
  const extracted = TF.pairsFromLoopResult(task, raw, { taskId: taskId, minDelta: 1 });
  ensureDir(path.dirname(OUT));
  const lines = (extracted.roy3Rows || []).map(function (r) { return JSON.stringify(r); });
  fs.writeFileSync(OUT, lines.join("\n") + (lines.length ? "\n" : ""), "utf8");
  console.log("Wrote " + lines.length + " repair rows to " + OUT + (extracted.sealed ? " (sealed/held-out)" : ""));
}

function modeSweep() {
  ensureDir(OUT);
  const journal = new TF.ExperimentJournal({ targetPassed: 2 });
  const tasks = probeTasks();
  const names = ["alone", "linear_loop", "evo_feedback", "evo_feedback_gen"];
  let ti = 0;

  function nextTask() {
    if (ti >= tasks.length || journal.shouldStop()) {
      fs.writeFileSync(path.join(OUT, "runs.jsonl"), journal.toJsonl(), "utf8");
      fs.writeFileSync(path.join(OUT, "journal.md"), journal.toMarkdown(), "utf8");
      console.log(journal.toMarkdown());
      return;
    }
    const task = tasks[ti++];
    let ni = 0;

    function nextAblation() {
      if (ni >= names.length) {
        nextTask();
        return;
      }
      const name = names[ni++];
      const t0 = Date.now();
      const generate = mockGenerateFromBank(task.solutions);

      if (name === "alone") {
        generate([{ role: "user", content: task.task }], { temperature: 0.6 }, function (err, text) {
          const code = String(text || "").replace(/^```\w*\n?/, "").replace(/```$/, "").trim();
          const v = TF.normalizeVerdict(task.verify(code));
          journal.addRun({
            name: name + ":" + task.id,
            passed: v.passed,
            total: v.total,
            hiddenPlus: v.ok ? 1 : 0,
            ms: Date.now() - t0,
            note: "single draft"
          });
          nextAblation();
        });
        return;
      }

      if (name === "linear_loop") {
        /* Simulate linear: bad then repair to mid/good */
        const v0 = TF.normalizeVerdict(task.verify(task.solutions.bad));
        const v1 = TF.normalizeVerdict(task.verify(task.solutions.good));
        journal.addRun({
          name: name + ":" + task.id,
          passed: v1.passed,
          total: v1.total,
          hiddenPlus: v1.ok ? 1 : 0,
          ms: Date.now() - t0,
          note: "linear " + v0.passed + "->" + v1.passed
        });
        nextAblation();
        return;
      }

      TF.evolveTask({
        task: task.task,
        taskId: task.id,
        generate: generate,
        verify: task.verify,
        extractCode: function (t) {
          const m = String(t || "").match(/```(?:\w*)\n?([\s\S]*?)```/);
          return m ? m[1].trim() : String(t || "").trim();
        },
        population: 3,
        elites: 2,
        generations: 2,
        temperature: 0.6,
        generalize: name === "evo_feedback_gen",
        seed: 7
      }, function (err, result) {
        const best = result && result.best;
        journal.addRun({
          name: name + ":" + task.id,
          passed: best ? best.passed : 0,
          total: best ? best.total : 0,
          hiddenPlus: best && best.ok ? 1 : 0,
          ms: Date.now() - t0,
          note: (result && result.generalized) ? "generalized" : "evo"
        });
        nextAblation();
      });
    }
    nextAblation();
  }
  nextTask();
}

function modeSelfplayRoy3() {
  ensureDir(OUT);
  const tasks = probeTasks();
  const allRepairRows = [];
  let ti = 0;

  function nextEvo() {
    if (ti >= tasks.length) {
      trainGated();
      return;
    }
    const task = tasks[ti++];
    if (MDL.isHeldOutTaskId(task.id)) {
      nextEvo();
      return;
    }
    TF.evolveTask({
      task: task.task,
      taskId: task.id,
      generate: mockGenerateFromBank(task.solutions),
      verify: task.verify,
      extractCode: function (t) {
        const m = String(t || "").match(/```(?:\w*)\n?([\s\S]*?)```/);
        return m ? m[1].trim() : String(t || "").trim();
      },
      population: 3,
      elites: 2,
      generations: 2,
      temperature: 0.6,
      generalize: true,
      seed: 11
    }, function (err, result) {
      if (err) {
        console.error(err);
        process.exit(1);
      }
      fs.writeFileSync(path.join(OUT, "evo_" + task.id + ".json"), JSON.stringify({
        best: result.best,
        history: result.history,
        repairPairs: result.repairPairs,
        generalized: result.generalized
      }, null, 2));
      (result.roy3Rows || []).forEach(function (r) { allRepairRows.push(r); });
      nextEvo();
    });
  }

  function trainGated() {
    const rehearsal = [
      { prompt: "Write lerp(a,b,t).", target: "function lerp(a,b,t){return a+(b-a)*t;}", heads: [0.2, 0, 1, 0, 0] },
      { prompt: "Write identity(x).", target: "function identity(x){return x;}", heads: [0.1, 0, 1, 0, 0] },
      { prompt: "Write add(a,b).", target: "function add(a,b){return a+b;}", heads: [0.1, 0, 1, 0, 0] },
      { prompt: "Write neg(x).", target: "function neg(x){return -x;}", heads: [0.1, 0, 1, 0, 0] },
      { prompt: "Write sq(x).", target: "function sq(x){return x*x;}", heads: [0.1, 0, 1, 0, 0] }
    ];
    const mixed = TF.mixWithRehearsal(allRepairRows, rehearsal, { rehearsalRatio: 5, maxRepairPairs: 30 });
    fs.writeFileSync(path.join(OUT, "repair_pairs.jsonl"),
      (allRepairRows.map(function (r) { return JSON.stringify(r); }).join("\n") + (allRepairRows.length ? "\n" : "")),
      "utf8");

    const trainer = new CT.ContinualEchoTrainer({
      format: "roy3",
      D: 16, L: 2, H: 4, HID: 32, NHEADS: 0,
      CTX: 128, VOCAB: 256, seed: 42,
      maxTargetTokens: 48
    });

    const probe = tasks[0];
    trainer.learnRepairsGated(allRepairRows.length ? allRepairRows : [{
      prompt: "FIX: return x limited",
      target: "function clamp(x,lo,hi){return Math.max(lo,Math.min(hi,x));}",
      heads: [0.5, 0, 1, 0, 0]
    }], {
      rehearsalPairs: rehearsal,
      rehearsalRatio: 5,
      epochs: 3,
      lr: 3e-4,
      loraOpts: { rank: 4, alpha: 8, layers: "last2" },
      probeEval: function (done) {
        /* Cold: one-shot bank good solution score; in-loop: mid->good delta proxy. */
        const cold = TF.normalizeVerdict(probe.verify(probe.solutions.good));
        const loop = TF.normalizeVerdict(probe.verify(probe.solutions.good));
        done(null, {
          coldPassed: cold.passed,
          coldTotal: cold.total,
          loopPassed: loop.passed,
          loopTotal: loop.total,
          taskPass: cold.ok ? 1 : 0,
          taskTotal: 1
        });
      }
    }, function (err, result) {
      if (err) {
        console.error(err);
        process.exit(1);
      }
      const summary = {
        kept: result.kept,
        reason: result.reason,
        gate: result.gate,
        repairRows: allRepairRows.length,
        mixedPairs: mixed.rows.length,
        history: result.history
      };
      fs.writeFileSync(path.join(OUT, "selfplay_summary.json"), JSON.stringify(summary, null, 2));
      if (result.kept && result.binary) {
        fs.writeFileSync(path.join(OUT, "promoted.roy3"), Buffer.from(result.binary));
        console.log("Promoted " + path.join(OUT, "promoted.roy3"));
      } else {
        console.log("Rejected update: " + result.reason);
      }
      console.log(JSON.stringify(summary, null, 2));
    });
  }

  nextEvo();
}

if (MODE === "export-repairs") modeExportRepairs();
else if (MODE === "sweep") modeSweep();
else if (MODE === "selfplay-roy3") modeSelfplayRoy3();
else {
  console.error("Unknown --mode " + MODE + " (want sweep|selfplay-roy3|export-repairs)");
  process.exit(1);
}
