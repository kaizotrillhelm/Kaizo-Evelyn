/* web_tasks.js - held-out single-file HTML/CSS/JS tasks, web-craft notes, and the Playwright verifier call.
   Used by the Evelyn 4-task coding benchmark. Solutions of web_landing / web_dashboard are sealed
   (see evelyn_mdl.js HELDOUT_TASK_IDS) and must never enter skill notes. Plain ES5. */
"use strict";
var path = require("path");
var fs = require("fs");
var os = require("os");
var cp = require("child_process");

var WORKER = path.join(__dirname, "web_verify_worker.py");
var WebCraft = require("../evelyn_web_craft.js");

var CONTRACT =
  "Write a single-file offline HTML page (HTML with embedded CSS and JavaScript). " +
  "Reply with ONE fenced html code block that contains the complete document. " +
  "No external network: no CDN, no remote fonts, scripts, images or APIs; no fetch/XHR to the internet. " +
  "The page must work when opened as a file:// document.\nTask: ";

var TASKS = {
  web_landing: {
    title: "product showcase landing",
    text: CONTRACT + "a product showcase landing page with: a responsive header nav that collapses cleanly at 390 px width, " +
      "a hero section, a filterable catalog of exactly 6 product cards spanning 3 categories plus a live search filter, " +
      "and an interactive detail modal that opens from a card and closes with Escape and a close control. Zero external network requests."
  },
  web_dashboard: {
    title: "telemetry task workbench",
    text: CONTRACT + "an interactive telemetry and task workbench with: add, toggle and delete items persisted to localStorage across reload, " +
      "a live SVG bar chart recomputed on every state change, a light/dark theme switch with accessible contrast, " +
      "and a responsive layout that fits both 16:9 (1280x720) and 9:16 (390x844) with zero horizontal overflow. Zero external network requests."
  }
};

/* Complexity ladder (not sealed held-out). Climb these before re-running web_landing/web_dashboard. */
var LADDER_ORDER = [
  "web_rung0_hello",
  "web_rung1_styled",
  "web_rung2_interactive",
  "web_rung3_components",
  "web_rung4_canvas_anim",
  "web_rung5_full_animated_site"
];

var LADDER_TASKS = {
  web_rung0_hello: {
    title: "hello world html",
    rung: 0,
    text: CONTRACT + "a minimal Hello World page: a valid HTML5 document with a non-empty <title> and a visible <h1> whose text is exactly or contains 'Hello World'. No external network."
  },
  web_rung1_styled: {
    title: "styled responsive layout",
    rung: 1,
    text: CONTRACT + "a styled responsive page with a <header>, <main>, and <footer>; CSS variables on :root for background and text (--bg/--fg or equivalent); " +
      "body text contrast at least 4.5:1; and a row of exactly 3 cards (.card or [data-card]) that stack cleanly at 390 px width with zero horizontal overflow."
  },
  web_rung2_interactive: {
    title: "dom state and events",
    rung: 2,
    text: CONTRACT + "an interactive page with: (1) a button that increments a visible counter or toggles visible state, and (2) a text input whose value is mirrored into the page as the user types. " +
      "Wire events with addEventListener inside a script (do NOT use inline onclick= that calls functions closed over by an IIFE). Zero external network."
  },
  web_rung3_components: {
    title: "filterable cards theme modal",
    rung: 3,
    text: CONTRACT + "a component page with at least 4 cards spanning categories, category filter buttons, a live search filter, a light/dark theme toggle via data-theme, " +
      "and a detail modal that opens from a card and closes with Escape and a close control. Zero external network."
  },
  web_rung4_canvas_anim: {
    title: "javascript canvas animation",
    rung: 4,
    text: CONTRACT + "a page with a <canvas> (or SVG) animation driven by requestAnimationFrame, a Play/Pause button, and a speed range input. " +
      "While playing the drawing must visibly change over time; while paused it must stay still. Zero external network."
  },
  web_rung5_full_animated_site: {
    title: "full animated offline website",
    rung: 5,
    text: CONTRACT + "a complete offline multi-section website with: a header nav that collapses behind a Menu toggle at 390 px width, " +
      "an animated hero <canvas> with Play/Pause (and optional speed), at least 4 filterable gallery/feature cards, " +
      "a light/dark theme toggle persisted to localStorage, and a keyboard-accessible detail modal (Escape + close). Zero external network."
  }
};

/* general HTML/CSS/JS notes (web-craft skill); never task-specific answers */
var NOTES = WebCraft.WEB_CRAFT_NOTES;

function findPython() {
  var candidates = ["python", "py", "python3"], i, r;
  for (i = 0; i < candidates.length; i++) {
    r = cp.spawnSync(candidates[i], ["--version"], { encoding: "utf8", timeout: 5000 });
    if (!r.error && r.status === 0) return candidates[i];
  }
  return "python";
}

/* shell out to web_verify_worker.py; HTML on stdin (or a temp file when opts.tempFile).
   On Windows default to a UTF-8 temp file so emoji HTML never hits the cp1252 console pipe. */
function verifyCode(task, code, opts) {
  opts = opts || {};
  var py = opts.python || findPython();
  var args = [WORKER, String(task)];
  var env = Object.assign({}, process.env, {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1"
  });
  var spawnOpts = {
    encoding: "utf8",
    timeout: opts.timeoutMs || 120000,
    maxBuffer: 4 * 1024 * 1024,
    env: env
  };
  var tmp = null;
  var useTemp = opts.tempFile === true || (opts.tempFile !== false && process.platform === "win32");
  if (useTemp) {
    tmp = path.join(os.tmpdir(), "evelyn_web_" + String(task) + "_" + Date.now() + ".html");
    try { fs.writeFileSync(tmp, code, "utf8"); } catch (eW) {
      return { ok: false, errors: ["could not write temp HTML: " + String(eW && eW.message || eW)] };
    }
    args.push(tmp);
  } else {
    spawnOpts.input = code;
  }
  var r = cp.spawnSync(py, args, spawnOpts);
  /* On Windows timeout, spawnSync may leave Brave children holding pipes; sweep them. */
  if (r.error && /ETIMEDOUT|TIMEOUT/i.test(String(r.error.message || r.error)) && r.pid && process.platform === "win32") {
    try { cp.spawnSync("taskkill", ["/F", "/T", "/PID", String(r.pid)], { timeout: 5000 }); } catch (eKill) { /* best-effort */ }
  }
  if (tmp) {
    try { fs.unlinkSync(tmp); } catch (eU) { /* leave temp if locked */ }
  }
  if (r.error) return { ok: false, errors: ["verifier could not run: " + r.error.message] };
  if (r.status && !(r.stdout || "").trim()) {
    return { ok: false, errors: ["verifier exited " + r.status + ": " + String((r.stderr || "").slice(0, 240))] };
  }
  var line = (r.stdout || "").trim().split("\n").pop();
  try {
    var parsed = JSON.parse(line);
    /* Normalize partial-credit fields for TinyForge evolutionary selection. */
    var errors = Array.isArray(parsed.errors) ? parsed.errors : [];
    var total = parsed.total != null ? (parsed.total | 0) : null;
    var passed = parsed.passed != null ? (parsed.passed | 0) : null;
    if (total == null) {
      total = errors.length ? errors.length : 1;
      passed = parsed.ok ? total : Math.max(0, total - errors.length);
    }
    if (passed == null) passed = parsed.ok ? total : Math.max(0, total - errors.length);
    var evidence = Array.isArray(parsed.evidence) ? parsed.evidence.slice(0, 3)
      : errors.slice(0, 3).map(function (e) { return String(e).replace(/\s+/g, " ").slice(0, 220); });
    parsed.passed = passed;
    parsed.total = total;
    parsed.evidence = evidence;
    parsed.evidenceLines = evidence;
    return parsed;
  } catch (e) {
    return { ok: false, errors: ["verifier gave no result: " + String((r.stderr || r.stdout || "").slice(0, 200))], passed: 0, total: 1, evidence: [] };
  }
}

function taskOf(id) {
  if (TASKS[id]) return TASKS[id];
  if (LADDER_TASKS[id]) return LADDER_TASKS[id];
  return null;
}

function allTaskIds() {
  return Object.keys(TASKS).concat(LADDER_ORDER.slice());
}

module.exports = {
  TASKS: TASKS,
  LADDER_TASKS: LADDER_TASKS,
  LADDER_ORDER: LADDER_ORDER,
  NOTES: NOTES,
  CONTRACT: CONTRACT,
  verifyCode: verifyCode,
  taskOf: taskOf,
  allTaskIds: allTaskIds,
  WEB_CRAFT_SKILL: WebCraft.WEB_CRAFT_SKILL,
  WORKER: WORKER
};
