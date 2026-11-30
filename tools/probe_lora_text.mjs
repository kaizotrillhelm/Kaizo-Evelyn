/* Greedy byte continuations for a .roy3, with an optional .tlora.
   The text probe (probe_roy3_text.mjs) does not take a LoRA path. This file does.
   node tools/probe_lora_text.mjs <model.roy3> [lora.tlora] [maxNew]
   Prints one JSON object per prompt. attachLora errors are printed, not bypassed.
   Does not train and does not use a GPU. */
import fs from "fs";
import { createRequire } from "module";
import { pathToFileURL } from "url";

var require = createRequire(import.meta.url);
var T3 = require("../js/evelyn_roy3.js");

export var PLAIN_PROMPTS = [
  "Hello, ",
  "function add(a, b) { ",
  "The sun is ",
  "console.log(\"Hello, world\");\n",
  "<!DOCTYPE html>\n<html>\n<head><title>Notes</title></head>\n<body>\n<h1>"
];

export function loadModel(modelPath) {
  var buf = fs.readFileSync(modelPath);
  var model = new T3.Roy3Model();
  model.load(buf);
  return model;
}

export function encodeBytes(text) {
  var bytes = Buffer.from(text, "utf8"), ids = [], i;
  for (i = 0; i < bytes.length; i++) ids.push(bytes[i] < 2 ? 2 : bytes[i]);
  return ids;
}

export function argmax(score) {
  var best = 0, bestV = -1e30, i;
  for (i = 0; i < score.length; i++) if (score[i] > bestV) { bestV = score[i]; best = i; }
  return best;
}

/* Same character map as probe_html.mjs show(). */
export function showProbe(id) {
  if (id === 10) return "\n";
  if (id === 9) return "\t";
  if (id >= 32 && id < 127) return String.fromCharCode(id);
  return "";
}

export function htmlPrompt(title) {
  return "<!DOCTYPE html>\n<html>\n<head><title>" + title + "</title></head>\n<body>\n<h1>";
}

/* Clear the engram pair so a prompt does not inherit the previous prompt's last byte.
   probe_html.mjs does not do this between Hello and Garden; the suite matches that order. */
export function isolate(model) {
  model._lastTok = 0;
  model._prevTok = 0;
  model.reset();
}

/* Same stop rule as probe_html.mjs run(): token 1 stops, context end stops, maxNew caps.
   When a .tlora is attached (and noSep is false), feeds separator token 1 after prompt. */
export function greedy(model, prompt, maxNew, opts) {
  var useSep = opts && typeof opts.useSep === "boolean" ? opts.useSep : Boolean(model.lora);
  model.reset();
  var ids = encodeBytes(prompt), i, pos = 0;
  var t0 = Date.now();
  for (i = 0; i < ids.length; i++, pos++) model.step(ids[i], pos, !useSep && i === ids.length - 1);
  if (useSep && pos < model.CTX - 1) {
    model.step(1, pos++, true);
  }
  var full = "", shown = "", first = null, eos = false;
  for (var n = 0; n < maxNew; n++) {
    var id = argmax(model.score);
    if (first === null) first = id;
    if (id === 1) { eos = true; break; }
    full += String.fromCharCode(id);
    shown += showProbe(id);
    if (pos + 1 >= model.CTX) break;
    model.step(id, pos++, true);
  }
  return {
    prompt: prompt,
    protocol: useSep ? "sep1" : "raw",
    continuation: full,
    shown: shown,
    firstTokenId: first,
    ms: Date.now() - t0,
    stoppedOnEos: eos
  };
}

function isMain() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(process.argv[1]).href;
}

if (isMain()) {
  var modelPath = process.argv[2];
  var arg3 = process.argv[3] || "";
  var loraPath = arg3.endsWith(".tlora") ? arg3 : "";
  var maxNew = parseInt(loraPath ? (process.argv[4] || "160") : (process.argv[3] || "160"), 10);
  if (!modelPath) {
    console.error("usage: node tools/probe_lora_text.mjs <model.roy3> [lora.tlora] [maxNew]");
    process.exit(2);
  }
  var model = loadModel(modelPath);
  var attachThrew = false, attachError = null;
  if (loraPath) {
    try { model.attachLora(fs.readFileSync(loraPath)); }
    catch (e) {
      attachThrew = true;
      attachError = e && e.message ? e.message : String(e);
      console.log(JSON.stringify({
        cartridge: loraPath,
        base: modelPath,
        prompt: null,
        continuation: null,
        firstTokenId: null,
        ms: 0,
        attachThrew: true,
        attachError: attachError
      }));
      process.exit(0);
    }
  }
  for (var p = 0; p < PLAIN_PROMPTS.length; p++) {
    isolate(model);
    var row = greedy(model, PLAIN_PROMPTS[p], maxNew);
    console.log(JSON.stringify({
      cartridge: loraPath || null,
      base: modelPath,
      prompt: row.prompt,
      continuation: row.continuation,
      firstTokenId: row.firstTokenId,
      ms: row.ms,
      attachThrew: attachThrew,
      attachError: attachError,
      stoppedOnEos: row.stoppedOnEos
    }));
  }
}
