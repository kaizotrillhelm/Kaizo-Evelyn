#!/usr/bin/env node
/* rollup_4test_learning.mjs - aggregate 4-task coding parity arms into
 * SUMMARY.json, TAXONOMY.json, TIMING.csv, LEARNING.md, prescriptions.json.
 *
 * Usage:
 *   node tools/rollup_4test_learning.mjs [--root results/bench_4task_coding_parity_2026-11-24]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVELYN = path.resolve(__dirname, "..");

function arg(n, d) {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : d;
}

const ROOT = path.resolve(EVELYN, arg("root", "results/bench_4task_coding_parity_2026-11-24"));
const ARM_DIRS = [
  "qwen_lms",
  "qwen_unsloth",
  "inkling",
  "evelyn_solo",
  "evelyn_solo_raw",
  "evelyn_solo_full"
];

function mean(xs) {
  if (!xs.length) return null;
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return s / xs.length;
}
function median(xs) {
  if (!xs.length) return null;
  const a = xs.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function safeNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function loadArm(name) {
  const dir = path.join(ROOT, name);
  const resultsPath = path.join(dir, "results.json");
  if (!fs.existsSync(resultsPath)) {
    return { name, missing: true, dir, results: [], meta: null, left: null };
  }
  const raw = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
  let left = null;
  const leftPath = path.join(dir, "LEFT.md");
  if (fs.existsSync(leftPath)) left = fs.readFileSync(leftPath, "utf8");
  return {
    name,
    missing: false,
    dir,
    results: Array.isArray(raw.results) ? raw.results : [],
    meta: raw.meta || null,
    top: raw,
    left
  };
}

function failureTag(r) {
  if (r.ok) return null;
  if (r.failure && r.failure.tag) return r.failure.tag;
  if (r.failureTag) return r.failureTag;
  return "unknown";
}

function armLabel(name) {
  if (name === "evelyn_solo_raw") return "evelyn_raw";
  if (name === "evelyn_solo_full") return "evelyn_full";
  return name;
}

function summarizeArm(arm) {
  const rows = arm.results || [];
  const byTask = {};
  const byCond = {};
  const tags = {};
  const walls = [];
  const tokens = [];
  const rounds = [];
  let pass = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const task = r.task || "?";
    const cond = r.cond || "?";
    if (!byTask[task]) byTask[task] = { pass: 0, total: 0 };
    if (!byCond[cond]) byCond[cond] = { pass: 0, total: 0 };
    byTask[task].total++;
    byCond[cond].total++;
    if (r.ok) {
      pass++;
      byTask[task].pass++;
      byCond[cond].pass++;
    } else {
      const t = failureTag(r) || "unknown";
      tags[t] = (tags[t] || 0) + 1;
    }
    const w = safeNum(r.timings && r.timings.wallMs != null ? r.timings.wallMs : r.ms);
    if (w != null) walls.push(w);
    const tok = safeNum(r.tokens);
    if (tok != null) tokens.push(tok);
    const rd = safeNum(r.rounds);
    if (rd != null) rounds.push(rd);
  }
  const total = rows.length;
  return {
    arm: armLabel(arm.name),
    dir: arm.name,
    missing: !!arm.missing,
    left: arm.left ? String(arm.left).slice(0, 400) : null,
    total,
    pass,
    fail: total - pass,
    passRate: total ? pass / total : null,
    byTask,
    byCond,
    tags,
    wallMs: { mean: mean(walls), median: median(walls), n: walls.length },
    tokens: { mean: mean(tokens), median: median(tokens), n: tokens.length },
    rounds: { mean: mean(rounds), median: median(rounds), n: rounds.length },
    startedAt: arm.meta && arm.meta.startedAt,
    finishedAt: arm.meta && arm.meta.finishedAt
  };
}

function timingRows(arms) {
  const out = [];
  out.push([
    "arm", "task", "cond", "trial", "ok", "failureTag", "wallMs", "ms", "tokens",
    "rounds", "calls", "ttftMs", "promptTps", "decodeTps", "verifierMs", "codeSha256"
  ].join(","));
  for (let a = 0; a < arms.length; a++) {
    const arm = arms[a];
    if (arm.missing) continue;
    const label = armLabel(arm.name);
    for (let i = 0; i < arm.results.length; i++) {
      const r = arm.results[i];
      const t = r.timings || {};
      const cells = [
        label,
        r.task,
        r.cond,
        r.trial,
        r.ok ? 1 : 0,
        failureTag(r) || "",
        t.wallMs != null ? t.wallMs : (r.ms != null ? r.ms : ""),
        r.ms != null ? r.ms : "",
        r.tokens != null ? r.tokens : "",
        r.rounds != null ? r.rounds : "",
        r.calls != null ? r.calls : "",
        t.ttftMs != null ? t.ttftMs : (r.ttftMs != null ? r.ttftMs : ""),
        t.promptTps != null ? t.promptTps : "",
        t.decodeTps != null ? t.decodeTps : "",
        t.verifierMs != null ? t.verifierMs : "",
        r.codeSha256 || ""
      ];
      out.push(cells.map((c) => {
        const s = String(c);
        return /[",\n]/.test(s) ? JSON.stringify(s) : s;
      }).join(","));
    }
  }
  return out.join("\n") + "\n";
}

function gapMatrix(arms) {
  /* tasks where a reference arm passed at least once and Evelyn failed all matching conds */
  const byKey = {};
  function key(task, cond) { return task + "|" + cond; }
  for (let a = 0; a < arms.length; a++) {
    const arm = arms[a];
    if (arm.missing) continue;
    const label = armLabel(arm.name);
    for (let i = 0; i < arm.results.length; i++) {
      const r = arm.results[i];
      const k = key(r.task, r.cond);
      if (!byKey[k]) byKey[k] = {};
      if (!byKey[k][label]) byKey[k][label] = { pass: 0, fail: 0, tags: {} };
      if (r.ok) byKey[k][label].pass++;
      else {
        byKey[k][label].fail++;
        const t = failureTag(r) || "unknown";
        byKey[k][label].tags[t] = (byKey[k][label].tags[t] || 0) + 1;
      }
    }
  }
  const gaps = [];
  Object.keys(byKey).forEach((k) => {
    const parts = k.split("|");
    const cell = byKey[k];
    const refs = ["inkling", "qwen_lms", "qwen_unsloth"];
    let refPass = false;
    const who = [];
    for (let i = 0; i < refs.length; i++) {
      if (cell[refs[i]] && cell[refs[i]].pass > 0) {
        refPass = true;
        who.push(refs[i]);
      }
    }
    ["evelyn_raw", "evelyn_full"].forEach((ev) => {
      if (!cell[ev]) return;
      if (refPass && cell[ev].pass === 0 && cell[ev].fail > 0) {
        gaps.push({
          task: parts[0],
          cond: parts[1],
          evelyn: ev,
          refPassArms: who,
          evelynTags: cell[ev].tags
        });
      }
    });
  });
  return { byKey, gaps };
}

function topTags(tags, n) {
  return Object.keys(tags || {})
    .map((k) => ({ tag: k, n: tags[k] }))
    .sort((a, b) => b.n - a.n)
    .slice(0, n || 8);
}

function buildPrescriptions(summaries, gaps, taxonomy) {
  const presc = [];
  function add(area, symptom, evidence, action, priority) {
    presc.push({ area, symptom, evidence, action, priority: priority || "P2" });
  }

  const evelyn = summaries.filter((s) => s.arm.indexOf("evelyn") === 0);
  const inkling = summaries.find((s) => s.arm === "inkling");
  const qwens = summaries.filter((s) => s.arm.indexOf("qwen") === 0);

  evelyn.forEach((s) => {
    const tops = topTags(s.tags, 5);
    tops.forEach((t) => {
      if (t.tag === "no_fenced_block") {
        add("harness", "Evelyn emits unfenced or empty code",
          s.arm + " tag no_fenced_block x" + t.n,
          "Keep ensureFencedIfCode + CodeLoop allowUnfenced; train fence-open/close pairs; raise maxtok if truncated mid-fence",
          "P0");
      } else if (t.tag === "truncation_max_tokens") {
        add("model", "Outputs hit max tokens before closing fence",
          s.arm + " truncation_max_tokens x" + t.n,
          "Raise Roy3 maxTokens and CTX; train shorter scaffold-then-fill patterns; streamEmb for long HTML",
          "P0");
      } else if (t.tag === "vocab_oov_or_repetition") {
        add("training", "OOV / repetition collapse under coding prompts",
          s.arm + " vocab_oov_or_repetition x" + t.n,
          "Grow coding vocab from manuals + synth; add anti-repetition decode; more fence-wrapped short targets",
          "P0");
      } else if (t.tag === "repair_stall_repeat") {
        add("harness", "Repair loop repeats the same verifier errors",
          s.arm + " repair_stall_repeat x" + t.n,
          "Dead-end memory + alternate repair strategies; inject contract invariants (no require/DOM/renderer) on first fail",
          "P1");
      } else if (t.tag === "api_hallucination" || t.tag === "three_scene_graph_fail") {
        add("training", "Three.js API / scene-graph contract misses",
          s.arm + " " + t.tag + " x" + t.n,
          "Synth + ManualForge pairs for buildScene(THREE) return shape, InstancedMesh, FogExp2, MeshPhysicalMaterial; never harvest held-out solutions",
          "P1");
      } else if (t.tag === "dom_interaction_fail" || t.tag === "responsive_overflow_9x16") {
        add("training", "Web interaction / responsive failures",
          s.arm + " " + t.tag + " x" + t.n,
          "Add held-out-clean web-craft pairs: localStorage CRUD, modal Escape, 390px nav, SVG bars; keep WEB_CRAFT_NOTES general",
          "P1");
      } else if (t.tag === "context_overflow") {
        add("model", "Prompt/context overflow on Roy3",
          s.arm + " context_overflow x" + t.n,
          "Keep tail-preserve clamp; shrink system prompts for solo; raise CTX in next Roy3 train",
          "P0");
      }
    });
    if (s.passRate === 0 && s.total > 0) {
      add("training", "Zero passes on sealed 4-task bench",
        s.arm + " passRate=0 / " + s.total,
        "Prioritize contract-shape pairs (fence + buildScene + single-file HTML) over longer prose manuals; verify with non-held-out smoke tasks",
        "P0");
    }
  });

  qwens.forEach((s) => {
    const tops = topTags(s.tags, 3);
    tops.forEach((t) => {
      if (t.tag === "repair_stall_repeat" || t.tag === "api_hallucination") {
        add("harness", "Tiny Qwen stalls on contract violations (require/DOM/renderer)",
          s.arm + " " + t.tag + " x" + t.n,
          "First-round system hard-ban require/window/document/WebGLRenderer; repair prompt lists DEAD ENDS; Evelyn must learn these bans in training so solo does not need the loop",
          "P1");
      }
    });
  });

  if (inkling && !inkling.missing) {
    if (inkling.passRate != null && inkling.passRate > 0) {
      add("model", "Inkling is the coding ceiling for this wave",
        "inkling passRate=" + inkling.passRate.toFixed(3) + " (" + inkling.pass + "/" + inkling.total + ")",
        "Match Inkling reply length and fence discipline in Roy3 decode; distill successful Inkling transcript shapes into training pairs WITHOUT copying held-out solution bodies",
        "P1");
    } else {
      add("harness", "Inkling also failed sealed tasks",
        "inkling passRate=" + String(inkling.passRate),
        "Raise difficulty is not only model size — tighten verifier feedback and contract text; compare Inkling failure tags to Qwen",
        "P2");
    }
  } else {
    add("harness", "Inkling arm missing from rollup",
      "no results.json under inkling/",
      "Re-run _run_parity_inkling.cmd under GPU arbiter before claiming parity",
      "P0");
  }

  gaps.gaps.slice(0, 20).forEach((g) => {
    const tag = Object.keys(g.evelynTags || {})[0] || "unknown";
    add("training", "Reference arm passed where Evelyn failed",
      g.task + "/" + g.cond + " " + g.evelyn + " tags=" + JSON.stringify(g.evelynTags) + " refs=" + g.refPassArms.join(","),
      "Add non-held-out twin drills for " + g.task + " failure mode (" + tag + "); improve notes/skill retrieval for that cond",
      "P1");
  });

  /* always keep seal */
  add("training", "Held-out seal must stay closed",
    "web_landing,web_dashboard,three_lighthouse,three_orrery sealed via MDL.isHeldOutTaskId",
    "Never ingest passing bench codeSha into ManualForge/corpus; only general patterns and synthetic twins",
    "P0");

  return presc;
}

function renderLearning(summaries, taxonomy, prescriptions, gaps) {
  const lines = [];
  lines.push("# LEARNING — 4-task coding parity");
  lines.push("");
  lines.push("Generated: " + new Date().toISOString());
  lines.push("Root: `" + ROOT + "`");
  lines.push("");
  lines.push("## Pass rates");
  lines.push("");
  lines.push("| Arm | Pass | Total | Rate | Mean wallMs | Top tags |");
  lines.push("|-----|------|-------|------|-------------|----------|");
  summaries.forEach((s) => {
    if (s.missing) {
      lines.push("| " + s.arm + " | MISSING | — | — | — | — |");
      return;
    }
    const tops = topTags(s.tags, 3).map((t) => t.tag + "(" + t.n + ")").join(", ") || "—";
    const rate = s.passRate == null ? "—" : (100 * s.passRate).toFixed(1) + "%";
    const wall = s.wallMs.mean == null ? "—" : Math.round(s.wallMs.mean);
    lines.push("| " + s.arm + " | " + s.pass + " | " + s.total + " | " + rate + " | " + wall + " | " + tops + " |");
  });
  lines.push("");
  lines.push("## Gaps (ref passed, Evelyn failed)");
  lines.push("");
  if (!gaps.gaps.length) lines.push("_No cross-arm pass gaps (or no reference passes)._");
  else {
    gaps.gaps.slice(0, 30).forEach((g) => {
      lines.push("- `" + g.task + "` / `" + g.cond + "` — " + g.evelyn + " tags " + JSON.stringify(g.evelynTags) + "; refs: " + g.refPassArms.join(", "));
    });
  }
  lines.push("");
  lines.push("## Prescriptions");
  lines.push("");
  ["P0", "P1", "P2"].forEach((p) => {
    const rows = prescriptions.filter((x) => x.priority === p);
    if (!rows.length) return;
    lines.push("### " + p);
    lines.push("");
    rows.forEach((r, i) => {
      lines.push((i + 1) + ". **" + r.area + "**: " + r.symptom);
      lines.push("   - Evidence: " + r.evidence);
      lines.push("   - Action: " + r.action);
      lines.push("");
    });
  });
  lines.push("## Buckets");
  lines.push("");
  lines.push("### Model");
  prescriptions.filter((p) => p.area === "model").forEach((p) => lines.push("- [" + p.priority + "] " + p.action));
  lines.push("");
  lines.push("### Training");
  prescriptions.filter((p) => p.area === "training").forEach((p) => lines.push("- [" + p.priority + "] " + p.action));
  lines.push("");
  lines.push("### Harness / agent");
  prescriptions.filter((p) => p.area === "harness").forEach((p) => lines.push("- [" + p.priority + "] " + p.action));
  lines.push("");
  return lines.join("\n");
}

function main() {
  fs.mkdirSync(ROOT, { recursive: true });
  const arms = ARM_DIRS.map(loadArm);
  const summaries = arms.map(summarizeArm);
  const taxonomy = {
    generatedAt: new Date().toISOString(),
    perArm: {},
    gaps: null
  };
  summaries.forEach((s) => {
    taxonomy.perArm[s.arm] = { tags: s.tags, pass: s.pass, total: s.total, byTask: s.byTask, byCond: s.byCond };
  });
  const gaps = gapMatrix(arms);
  taxonomy.gaps = gaps.gaps;

  const prescriptions = buildPrescriptions(summaries, gaps, taxonomy);
  const summary = {
    generatedAt: new Date().toISOString(),
    root: ROOT,
    arms: summaries
  };

  fs.writeFileSync(path.join(ROOT, "SUMMARY.json"), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(ROOT, "TAXONOMY.json"), JSON.stringify(taxonomy, null, 2));
  fs.writeFileSync(path.join(ROOT, "TIMING.csv"), timingRows(arms));
  fs.writeFileSync(path.join(ROOT, "prescriptions.json"), JSON.stringify({ generatedAt: new Date().toISOString(), items: prescriptions }, null, 2));
  fs.writeFileSync(path.join(ROOT, "LEARNING.md"), renderLearning(summaries, taxonomy, prescriptions, gaps));

  /* update STATUS table lines if STATUS.md exists */
  const statusPath = path.join(ROOT, "STATUS.md");
  if (fs.existsSync(statusPath)) {
    let st = fs.readFileSync(statusPath, "utf8");
    summaries.forEach((s) => {
      const rate = s.missing ? "MISSING" : (s.pass + "/" + s.total);
      const tops = topTags(s.tags, 3).map((t) => t.tag).join(",") || "—";
      const wall = s.missing ? "—" : (s.finishedAt && s.startedAt
        ? String(Math.round((Date.parse(s.finishedAt) - Date.parse(s.startedAt)) / 60000)) + "m"
        : "—");
      const status = s.missing ? "MISSING" : "DONE";
      const re = new RegExp("\\| " + s.dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\|[^\\n]*\\|");
      st = st.replace(re, "| " + s.dir + " | " + status + " | " + rate + " | " + wall + " | " + tops + " | |");
    });
    st = st.replace(/\| rollup \|[^|\n]*\|[^|\n]*\|[^|\n]*\|[^|\n]*\|[^|\n]*\|/,
      "| rollup | DONE | — | — | — | SUMMARY/TAXONOMY/TIMING/LEARNING/prescriptions |");
    fs.writeFileSync(statusPath, st);
  }

  console.log("Wrote rollup under " + ROOT);
  summaries.forEach((s) => {
    console.log("  " + s.arm + ": " + (s.missing ? "MISSING" : (s.pass + "/" + s.total + " pass")));
  });
  console.log("prescriptions: " + prescriptions.length);
}

main();
