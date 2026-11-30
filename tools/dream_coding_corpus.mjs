#!/usr/bin/env node
/**
 * dream_coding_corpus.mjs — Stage 2D zero-leakage synthetic coding pairs.
 *
 * Generates 1,500+ fenced, non-held-out procedural pairs (pure JS, general
 * Three.js / SceneIR, general WebIR / HTML, SEARCH/REPLACE repairs) and
 * filters them through EvelynMdl.filterTrainingRows.
 *
 * Does NOT replace data/coding_corpus/pairs.jsonl — writes a sidecar:
 *   data/coding_corpus/dream_pairs.jsonl
 *
 * Usage:
 *   node tools/dream_coding_corpus.mjs [--count 1600] [--out path]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { contaminates, HELD as HELD_SEEDS } from "./decontam_13gram.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const HELD_OUT = new Set([
  "web_landing", "web_dashboard", "three_lighthouse", "three_orrery",
  "cube", "solar", "island", "photo"
]);

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

const COUNT = Math.max(100, parseInt(arg("count", "1600"), 10) || 1600);
const OUT = path.resolve(arg("out", path.join(ROOT, "data", "coding_corpus", "dream_pairs.jsonl")));

function pair(prompt, target, meta) {
  return {
    prompt: String(prompt),
    target: String(target),
    id: meta.id,
    kind: meta.kind,
    group: meta.group || meta.kind
  };
}

function fence(lang, body) {
  return "```" + lang + "\n" + body + "\n```";
}

function algoPairs(n) {
  const rows = [];
  const names = ["sum", "product", "maxOf", "minOf", "clamp", "lerp", "mid", "absDiff"];
  for (let i = 0; i < n; i++) {
    const name = names[i % names.length] + (1 + Math.floor(i / names.length));
    let body;
    if (i % 4 === 0) {
      body = "function " + name + "(a, b) {\n  return a + b;\n}";
    } else if (i % 4 === 1) {
      body = "function " + name + "(xs) {\n  var t = 0, i;\n  for (i = 0; i < xs.length; i++) t += xs[i];\n  return t;\n}";
    } else if (i % 4 === 2) {
      body = "function " + name + "(a, b, t) {\n  return a + (b - a) * t;\n}";
    } else {
      body = "function " + name + "(x, lo, hi) {\n  return x < lo ? lo : (x > hi ? hi : x);\n}";
    }
    rows.push(pair(
      "Write a plain ES5 function " + name + ". Answer in one fenced javascript block. No imports.",
      fence("js", body),
      { id: "dream_algo_" + i, kind: "algo", group: "dream_algo" }
    ));
  }
  return rows;
}

function scenePairs(n, IR) {
  const rows = [];
  const shapes = ["box", "sphere", "cylinder", "torus", "cone"];
  for (let i = 0; i < n; i++) {
    const shape = shapes[i % shapes.length];
    const ir = {
      camera: { position: [3 + (i % 5), 2, 5], lookAt: [0, 0.5, 0], fov: 45 + (i % 10) },
      lights: [
        { type: "ambient", color: 0xffffff, intensity: 0.12 },
        { type: "directional", color: 0xffffff, intensity: 2.4, position: [4, 6, 2] }
      ],
      environment: { background: i % 2 ? 0x101418 : 0x87b8de },
      objects: [
        { type: "plane", width: 8, height: 8, rotation: [-Math.PI / 2, 0, 0], position: [0, 0, 0], color: 0x3a5a3a },
        { type: shape, position: [0, 0.6, 0], color: 0x4a90d9 + (i % 7) * 0x010101, radius: 0.4 + (i % 4) * 0.05 }
      ],
      animation: { spin: i % 2 === 0 }
    };
    if (IR && i % 2 === 0) {
      rows.push(pair(
        "Lower this SceneIR to buildScene(THREE). No held-out landmarks.\n" + JSON.stringify(ir),
        fence("js", IR.compileSceneIR(ir)),
        { id: "dream_scene_lower_" + i, kind: "sceneir", group: "dream_scene" }
      ));
    } else {
      rows.push(pair(
        "Emit compact SceneIR JSON for a spinning " + shape + " on a ground plane with ambient 0.12. No task-specific widgets.",
        fence("json", JSON.stringify(ir)),
        { id: "dream_scene_emit_" + i, kind: "sceneir", group: "dream_scene" }
      ));
    }
  }
  return rows;
}

function webPairs(n, IR) {
  const rows = [];
  const topics = ["desk", "atelier", "workshop", "studio", "lab", "gallery", "archive", "shelf"];
  for (let i = 0; i < n; i++) {
    const title = topics[i % topics.length] + " " + (i + 1);
    const ir = {
      title: title,
      theme: { bg: "#101418", fg: "#e8eef4", accent: "#4f8fbf", font: "Georgia, serif" },
      layout: { type: "stack", gap: "1rem" },
      sections: [
        { kind: "hero", heading: title, sub: "A small responsive page." },
        { kind: "list", items: ["Plan", "Build", "Check", "Ship"] },
        { kind: "footer", body: "Local only." }
      ]
    };
    if (IR && i % 2 === 0) {
      rows.push(pair(
        "Lower this WebIR to a standalone HTML document:\n" + JSON.stringify(ir),
        fence("html", IR.compileWebIR(ir)),
        { id: "dream_web_lower_" + i, kind: "webir", group: "dream_web" }
      ));
    } else {
      rows.push(pair(
        "Emit WebIR JSON for a stacked hero + list page titled " + title + " with a dark theme.",
        fence("json", JSON.stringify(ir)),
        { id: "dream_web_emit_" + i, kind: "webir", group: "dream_web" }
      ));
    }
  }
  return rows;
}

function repairPairs(n) {
  const rows = [];
  const fixes = [
    {
      broken: "function add(a, b) { return a - b; }",
      fixed: "function add(a, b) { return a + b; }",
      err: "add returns difference instead of sum"
    },
    {
      broken: "var camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);",
      fixed: "var camera = new THREE.PerspectiveCamera(50, (16 / 9), 0.1, 1000);",
      err: "camera aspect uses window size; use 16/9"
    },
    {
      broken: "return { scene: scene, camera: camera, animate: animate };",
      fixed: "return { scene: scene, camera: camera, update: update };",
      err: "buildScene must return update, not animate"
    },
    {
      broken: "<button class=\"theme\">Theme</button>",
      fixed: "<button type=\"button\" id=\"themeToggle\" class=\"theme-toggle\">Theme</button>",
      err: "theme button missing id=themeToggle"
    }
  ];
  for (let i = 0; i < n; i++) {
    const f = fixes[i % fixes.length];
    const block =
      "<<<<<<< SEARCH\n" + f.broken + "\n=======\n" + f.fixed + "\n>>>>>>> REPLACE";
    rows.push(pair(
      "Repair this snippet. Errors:\n- " + f.err + "\nReturn one SEARCH/REPLACE block in a fenced text fence.",
      fence("text", block),
      { id: "dream_repair_" + i, kind: "repair", group: "dream_repair" }
    ));
  }
  return rows;
}

function assertClean(rows) {
  const bad = [];
  rows.forEach(function (r, i) {
    if (r.id && HELD_OUT.has(r.id)) bad.push("held id " + r.id);
    if (contaminates(r.target || "", HELD_SEEDS)) bad.push("13gram @" + i);
    if (/\b(lighthouseLantern|buildOrrery|web_landing|web_dashboard)\b/i.test(r.target || "")) {
      bad.push("held pattern @" + i);
    }
    if (!/```/.test(r.target || "")) bad.push("unfenced @" + i);
  });
  if (bad.length) throw new Error("dream corpus seal fail: " + bad.slice(0, 12).join("; "));
}

function main() {
  let IR = null;
  try { IR = require(path.join(ROOT, "js", "evelyn_ir_compiler.js")); } catch (e) { IR = null; }
  let MDL = null;
  try { MDL = require(path.join(ROOT, "js", "evelyn_mdl.js")); } catch (e) { MDL = null; }

  const per = Math.ceil(COUNT / 4);
  let rows = []
    .concat(algoPairs(per))
    .concat(scenePairs(per, IR))
    .concat(webPairs(per, IR))
    .concat(repairPairs(per));

  if (rows.length > COUNT) rows = rows.slice(0, COUNT);

  assertClean(rows);
  if (MDL && typeof MDL.filterTrainingRows === "function") {
    rows = MDL.filterTrainingRows(rows);
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, rows.map(function (r) { return JSON.stringify(r); }).join("\n") + "\n", "utf8");

  const meta = {
    at: new Date().toISOString(),
    count: rows.length,
    out: OUT,
    kinds: rows.reduce(function (acc, r) {
      acc[r.kind] = (acc[r.kind] || 0) + 1;
      return acc;
    }, {})
  };
  fs.writeFileSync(OUT.replace(/\.jsonl$/, "_meta.json"), JSON.stringify(meta, null, 2));
  console.log("Wrote " + OUT + " (" + rows.length + " pairs, held-out seal intact)");
  console.log(JSON.stringify(meta.kinds));
}

main();
