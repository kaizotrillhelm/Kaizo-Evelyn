// tools/eval_gen_health.mjs
// Unified generation collapse, factual QA, JS parseability, and structural HTML evaluator.
// Usage: node tools/eval_gen_health.mjs <model.roy3> [lora.tlora] [--out <jsonl>] [--no-sep] [--no-engram] [--html]
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const T3 = require("../js/evelyn_roy3.js");

export const SUITE_12 = [
  { id: "qa_paris", cat: "qa", prompt: "The capital of France is ", expect: /paris/i },
  { id: "qa_math", cat: "math", prompt: "17 * 19 = ", expect: /323/ },
  { id: "qa_http", cat: "qa", prompt: "HTTP stands for ", expect: /hypertext/i },
  { id: "qa_sun", cat: "qa", prompt: "The sun rises in the ", expect: /east/i },
  { id: "code_fib", cat: "coding", prompt: "function fib(n) {\n", parseJs: true },
  { id: "code_sum", cat: "coding", prompt: "function sumArray(arr) {\n", parseJs: true },
  { id: "code_add", cat: "coding", prompt: "function add(a, b) {\n", parseJs: true },
  { id: "three_scene", cat: "threejs", prompt: "const scene = new THREE.Scene();\n", parseJs: true },
  { id: "three_box", cat: "threejs", prompt: "const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ", parseJs: false },
  { id: "write_story", cat: "writing", prompt: "Once upon a time in a quiet valley, ", expect: null },
  { id: "write_cafe", cat: "writing", prompt: "Two friends sat in a cafe while rain tapped the glass. ", expect: null },
  { id: "write_html", cat: "html", prompt: "<!DOCTYPE html>\n<html>\n<head><title>Page</title></head>\n<body>\n<h1>", expect: /<\/h1>/i },
];

export const HTML_10 = [
  "Hello", "Garden", "Notes", "Cafe", "Sunset",
  "Music", "Gallery", "Books", "Weather", "Studio",
].map((t, i) => ({
  id: "html_" + i,
  prompt: "<!DOCTYPE html>\n<html>\n<head><title>" + t + "</title></head>\n<body>\n<h1>",
}));

export function rep3Rate(text) {
  const words = String(text || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length < 4) return 0;
  const grams = [];
  for (let i = 0; i <= words.length - 4; i++) {
    grams.push(words[i] + " " + words[i + 1] + " " + words[i + 2] + " " + words[i + 3]);
  }
  return 1 - (new Set(grams).size / grams.length);
}

export function has4GramLoop(text) {
  const words = String(text || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length < 8) return false;
  const seen = new Set();
  for (let i = 0; i <= words.length - 4; i++) {
    const g = words[i] + " " + words[i + 1] + " " + words[i + 2] + " " + words[i + 3];
    if (seen.has(g)) return true;
    seen.add(g);
  }
  // Also catch char-level loops like "lololololo" or "'s's's's"
  if (/(.{2,8})\1{3,}/.test(String(text || ""))) return true;
  return false;
}

export function printableAsciiRatio(text) {
  const s = String(text || "");
  if (!s.length) return 0;
  let ok = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127)) ok++;
  }
  return ok / s.length;
}

export function validateHtmlStructure(fullDoc) {
  const s = String(fullDoc || "");
  const hasDoc = /<!DOCTYPE\s+html/i.test(s) || /<html\b/i.test(s);
  const hasCloseHtml = /<\/html>/i.test(s);
  const hasThree = /THREE\./.test(s);
  // Check tag balance for common container tags
  const tags = ["html", "head", "body", "h1", "p", "div"];
  let balanced = true;
  for (const tag of tags) {
    const opens = (s.match(new RegExp("<" + tag + "\\b", "gi")) || []).length;
    const closes = (s.match(new RegExp("</" + tag + ">", "gi")) || []).length;
    if (opens > 0 && closes < opens) { balanced = false; break; }
  }
  return { ok: hasDoc && hasCloseHtml && balanced && !hasThree, hasDoc, hasCloseHtml, balanced, hasThree };
}

export function canParseJs(code) {
  try {
    new Function(code);
    return true;
  } catch (_) {
    return false;
  }
}

function greedyGenerate(model, prompt, maxNew, useSep) {
  model.reset();
  const bytes = Buffer.from(prompt, "utf8");
  let pos = 0;
  for (let i = 0; i < bytes.length && pos < model.CTX - 2; i++, pos++) {
    const id = bytes[i] < 2 ? 2 : Math.min(model.VOCAB - 1, bytes[i]);
    model.step(id, pos, !useSep && i === bytes.length - 1);
  }
  if (useSep && pos < model.CTX - 1) model.step(1, pos++, true);
  let out = "";
  for (let n = 0; n < maxNew && pos < model.CTX - 1; n++) {
    let best = 0, bestV = -1e30;
    for (let j = 0; j < model.score.length; j++) {
      if (model.score[j] > bestV) { bestV = model.score[j]; best = j; }
    }
    if (best === 1) break;
    if (best === 10) out += "\n";
    else if (best === 9) out += "\t";
    else if (best >= 32 && best < 127) out += String.fromCharCode(best);
    model.step(best, pos++, true);
  }
  return out;
}

export function collapsePrecheck(model, useSep) {
  const probes = SUITE_12.slice(0, 3);
  let collapsed = 0;
  const rows = [];
  for (const p of probes) {
    const out = greedyGenerate(model, p.prompt, 48, useSep);
    const loop = has4GramLoop(out);
    const pr = printableAsciiRatio(out);
    const bad = loop || pr < 0.95 || out.trim().length < 2;
    if (bad) collapsed++;
    rows.push({ id: p.id, loop, printable: +pr.toFixed(3), preview: out.slice(0, 80) });
  }
  return { status: collapsed >= 2 ? "SKIP_COLLAPSED" : "OK", collapsed, rows };
}

function isMain() {
  if (!process.argv[1]) return false;
  return import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/")) || process.argv[1].endsWith("eval_gen_health.mjs");
}

if (isMain()) {
  const args = process.argv.slice(2);
  let outPath = "";
  let noSep = false;
  let noEngram = false;
  let runHtml = false;
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out" && args[i + 1]) outPath = args[++i];
    else if (args[i] === "--no-sep") noSep = true;
    else if (args[i] === "--no-engram") noEngram = true;
    else if (args[i] === "--html") runHtml = true;
    else pos.push(args[i]);
  }
  const modelPath = pos[0];
  const loraPath = pos[1] && pos[1].endsWith(".tlora") ? pos[1] : "";
  if (!modelPath) {
    console.error("Usage: node tools/eval_gen_health.mjs <model.roy3> [lora.tlora] [--out <jsonl>] [--no-sep] [--no-engram] [--html]");
    process.exit(2);
  }
  const model = new T3.Roy3Model();
  model.load(fs.readFileSync(modelPath));
  if (noEngram) model.engram = null;
  if (loraPath) model.attachLora(fs.readFileSync(loraPath));
  const useSep = Boolean(loraPath) && !noSep;

  const pre = collapsePrecheck(model, useSep);
  const rows = [];
  let cleanCount = 0;
  for (const item of SUITE_12) {
    const out = greedyGenerate(model, item.prompt, 64, useSep);
    const loop = has4GramLoop(out);
    const r3 = +rep3Rate(out).toFixed(4);
    const pr = +printableAsciiRatio(out).toFixed(4);
    const factOk = item.expect ? item.expect.test(out) : null;
    const jsOk = item.parseJs ? canParseJs(item.prompt + out) : null;
    const clean = !loop && pr >= 0.95;
    if (clean) cleanCount++;
    rows.push({
      id: item.id, cat: item.cat, protocol: useSep ? "sep1" : "raw",
      clean, loop, rep3: r3, printable: pr, factOk, jsOk,
      output: out.slice(0, 180),
    });
  }

  let htmlPass = 0;
  const htmlRows = [];
  if (runHtml) {
    for (const h of HTML_10) {
      const out = greedyGenerate(model, h.prompt, 160, useSep);
      const v = validateHtmlStructure(h.prompt + out);
      if (v.ok) htmlPass++;
      htmlRows.push({ id: h.id, protocol: useSep ? "sep1" : "raw", ...v, output: out.slice(0, 180) });
    }
  }

  const summary = {
    model: modelPath,
    lora: loraPath || null,
    protocol: useSep ? "sep1" : "raw",
    engram: !!model.engram,
    precheck: pre.status,
    clean_12: cleanCount,
    gate_pass: cleanCount >= 10,
    ...(runHtml ? { html_valid_10: htmlPass } : {}),
  };
  if (outPath) {
    const lines = [JSON.stringify(summary), ...rows.map((r) => JSON.stringify(r)), ...htmlRows.map((r) => JSON.stringify(r))];
    fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
  }
  console.log(JSON.stringify(summary, null, 2));
}
