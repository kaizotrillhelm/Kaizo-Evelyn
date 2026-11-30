/* Run every .tlora already on disk under G:\EvelynSmoke through the CPU engine.
   Does not train, and does not start or touch a pod.
   node tools/probe_lora_suite.mjs */
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import {
  PLAIN_PROMPTS, loadModel, greedy, htmlPrompt, isolate
} from "./probe_lora_text.mjs";

var NODE = "G:\\Tools\\node-v24.22.2-win-x64\\node.exe";
var PROBE_HTML = "E:\\AtlantisHyperEngine\\Evelyn_2026-11-22\\tools\\probe_html.mjs";
var ROOT = "G:\\EvelynSmoke";
var OUT = "G:\\EvelynSmoke\\models\\LORA_TESTS.jsonl";
var MAX_NEW = 160;

var BASES = [
  { id: "looped", path: "G:\\EvelynSmoke\\models\\evelyn_80m_looped.roy3", crc: "5d87c38a" },
  { id: "1pass", path: "G:\\EvelynSmoke\\models\\evelyn_80m_1pass.roy3", crc: "0557fbdf" }
];

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function listTlora(root) {
  var out = [], seen = new Set();
  function walk(dir) {
    var real;
    try { real = fs.realpathSync(dir); } catch (e) { return; }
    if (seen.has(real)) return;
    seen.add(real);
    var ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e2) { return; }
    for (var i = 0; i < ents.length; i++) {
      var ent = ents[i];
      var p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "node_modules" || ent.name === ".git") continue;
        walk(p);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".tlora")) out.push(p);
    }
  }
  walk(root);
  out.sort();
  return out;
}

function fileSize(p) {
  try { return fs.statSync(p).size; } catch (e) { return -1; }
}

function stability(p) {
  var a = fileSize(p);
  sleepMs(450);
  var b = fileSize(p);
  if (a < 0 || b < 0) return { ok: false, reason: "unreadable", size: b };
  if (a === 0 || b === 0) return { ok: false, reason: "size 0", size: b };
  if (a !== b) return { ok: false, reason: "size changing", size: b };
  return { ok: true, reason: "", size: b };
}

function record(obj) {
  fs.appendFileSync(OUT, JSON.stringify(obj) + "\n");
}

function baseRow(cartridge, basePath, extra) {
  var row = {
    cartridge: cartridge,
    base: basePath,
    prompt: null,
    continuation: null,
    firstTokenId: null,
    ms: 0,
    attachThrew: false,
    attachError: null
  };
  if (extra) {
    var k;
    for (k in extra) row[k] = extra[k];
  }
  return row;
}

function crcHex(model) {
  return (model._baseCrc >>> 0).toString(16).padStart(8, "0");
}

function cartridgeStem(loraPath) {
  return path.basename(loraPath, path.extname(loraPath));
}

function isSpecial(loraPath) {
  var stem = cartridgeStem(loraPath).replace(/_(looped|1pass)$/i, "");
  return /^(js3d|story|math|science|health|business|games|art|music|work)(_L\d+)?$/i.test(stem)
    || /js3d|story/i.test(stem);
}

function readPrompts(file) {
  if (!fs.existsSync(file)) return [];
  var lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  var prompts = [], i;
  for (i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var obj = JSON.parse(line);
    if (typeof obj.prompt === "string" && obj.prompt.length) prompts.push(obj.prompt);
  }
  return prompts;
}

function specialPrompts(loraPath) {
  if (!isSpecial(loraPath)) return [];
  var stem = cartridgeStem(loraPath).replace(/_(looped|1pass)$/i, "");
  var dir = path.join(ROOT, "cartridges", stem);
  var tests = readPrompts(path.join(dir, "tests.jsonl"));
  var train = readPrompts(path.join(dir, "train.jsonl"));
  var banned = new Set(train);
  var chosen = [];
  var i;
  for (i = 0; i < tests.length && chosen.length < 30; i++) {
    if (!banned.has(tests[i])) chosen.push(tests[i]);
  }
  var n = 1;
  while (chosen.length < 10 && n < 200) {
    var made = "[" + stem + "] Held-out probe " + n + " written for this run, not a training row.\n";
    n++;
    if (!banned.has(made)) chosen.push(made);
  }
  return chosen;
}

function parseProbeHtml(stdout) {
  var titles = ["Hello", "Garden"];
  var found = {};
  for (var t = 0; t < titles.length; t++) {
    var marker = "GREEDY " + titles[t] + "\n";
    var at = stdout.indexOf(marker);
    if (at < 0) throw new Error("probe_html missing GREEDY " + titles[t]);
    var start = at + marker.length;
    var end = stdout.length;
    if (t + 1 < titles.length) {
      var nextAt = stdout.indexOf("\nGREEDY " + titles[t + 1] + "\n", start);
      if (nextAt < 0) throw new Error("probe_html missing GREEDY " + titles[t + 1]);
      end = nextAt;
    }
    var body = stdout.slice(start, end);
    var prompt = htmlPrompt(titles[t]);
    if (!body.startsWith(prompt)) {
      throw new Error("probe_html " + titles[t] + " did not start with the prompt: " + JSON.stringify(body.slice(0, 120)));
    }
    var cont = body.slice(prompt.length);
    if (t + 1 < titles.length) {
      if (!cont.endsWith("\n")) throw new Error("probe_html " + titles[t] + " log newline missing");
      cont = cont.slice(0, -1);
    } else {
      if (!cont.endsWith("\n\n")) throw new Error("probe_html " + titles[t] + " closing newlines missing");
      cont = cont.slice(0, -2);
    }
    found[titles[t]] = cont;
  }
  return found;
}

function runProbeHtml(modelPath, loraPath) {
  var t0 = Date.now();
  var child = spawnSync(NODE, [PROBE_HTML, modelPath, loraPath], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 300000
  });
  var ms = Date.now() - t0;
  if (child.error) throw child.error;
  if (child.status !== 0) {
    throw new Error("probe_html exit " + child.status + " " + (child.stderr || "").slice(0, 500));
  }
  return { ms: ms, parsed: parseProbeHtml(child.stdout || ""), stdout: child.stdout || "" };
}

function runPlain(model, cartridge, basePath, prompts, kind) {
  var i;
  for (i = 0; i < prompts.length; i++) {
    isolate(model);
    var g = greedy(model, prompts[i], MAX_NEW);
    record(baseRow(cartridge, basePath, {
      prompt: g.prompt,
      continuation: g.continuation,
      firstTokenId: g.firstTokenId,
      ms: g.ms,
      attachThrew: false,
      attachError: null,
      kind: kind,
      stoppedOnEos: g.stoppedOnEos,
      maxNew: MAX_NEW,
      shownDropped: g.shown !== g.continuation
    }));
    console.error("  " + kind + " " + (i + 1) + "/" + prompts.length + " " + g.ms + "ms eos=" + g.stoppedOnEos + " first=" + g.firstTokenId);
  }
}

function main() {
  var discovered = listTlora(ROOT);
  console.error("found " + discovered.length + " tlora");
  discovered.forEach(function (p) { console.error("  " + p + " size " + fileSize(p)); });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, "");

  var usable = [];
  var i;
  for (i = 0; i < discovered.length; i++) {
    var st = stability(discovered[i]);
    if (!st.ok) {
      console.error("SKIP " + discovered[i] + " " + st.reason);
      record(baseRow(discovered[i], null, {
        attachThrew: false,
        skipped: st.reason,
        ms: 0
      }));
    } else usable.push(discovered[i]);
  }

  var b;
  for (b = 0; b < BASES.length; b++) {
    console.error("BASELINE " + BASES[b].id);
    var model = loadModel(BASES[b].path);
    var got = crcHex(model);
    console.error("  baseCrc " + got + " expected " + BASES[b].crc);
    runPlain(model, null, BASES[b].path, PLAIN_PROMPTS, "plain-nolora");
    model = null;
  }

  for (i = 0; i < usable.length; i++) {
    var lora = usable[i];
    var extra = specialPrompts(lora);
    console.error("CARTRIDGE " + lora + (extra.length ? " extra " + extra.length : ""));
    for (b = 0; b < BASES.length; b++) {
      var base = BASES[b];
      console.error("  attach " + base.id);
      var m = loadModel(base.path);
      var t0 = Date.now();
      var attachError = null;
      try { m.attachLora(fs.readFileSync(lora)); }
      catch (e) { attachError = e && e.message ? e.message : String(e); }
      var attachMs = Date.now() - t0;
      if (attachError) {
        record(baseRow(lora, base.path, {
          ms: attachMs,
          attachThrew: true,
          attachError: attachError,
          kind: "attach",
          baseCrc: crcHex(m)
        }));
        console.error("  REJECT " + attachError);
        m = null;
        continue;
      }
      runPlain(m, lora, base.path, PLAIN_PROMPTS, "plain");
      isolate(m);
      var hello = greedy(m, htmlPrompt("Hello"), MAX_NEW);
      var garden = greedy(m, htmlPrompt("Garden"), MAX_NEW);
      console.error("  engine Hello " + hello.ms + "ms Garden " + garden.ms + "ms");
      var probe;
      try { probe = runProbeHtml(base.path, lora); }
      catch (e2) {
        probe = null;
        console.error("  probe_html FAILED " + (e2 && e2.message ? e2.message : e2));
      }
      var titles = [
        { title: "Hello", gen: hello },
        { title: "Garden", gen: garden }
      ];
      for (var t = 0; t < titles.length; t++) {
        var gen = titles[t].gen;
        var fromProbe = probe ? probe.parsed[titles[t].title] : null;
        var match = fromProbe !== null && fromProbe === gen.shown;
        record(baseRow(lora, base.path, {
          prompt: htmlPrompt(titles[t].title),
          continuation: gen.continuation,
          firstTokenId: gen.firstTokenId,
          ms: gen.ms,
          attachThrew: false,
          attachError: null,
          kind: "html",
          title: titles[t].title,
          stoppedOnEos: gen.stoppedOnEos,
          maxNew: MAX_NEW,
          probeHtmlText: fromProbe,
          probeHtmlMatch: match,
          probeHtmlError: probe ? null : "probe_html failed",
          probeProcessMs: probe ? probe.ms : null,
          baseCrc: crcHex(m)
        }));
        console.error("  HTML " + titles[t].title + " probeMatch=" + match + " first=" + gen.firstTokenId);
      }
      if (extra.length) runPlain(m, lora, base.path, extra, "heldout");
      m = null;
    }
  }

  var again = listTlora(ROOT);
  var known = new Set(discovered);
  for (i = 0; i < again.length; i++) {
    if (!known.has(again[i])) {
      record(baseRow(again[i], null, {
        attachThrew: false,
        skipped: "appeared after the run started",
        ms: 0
      }));
      console.error("LATE " + again[i]);
    }
  }
  console.error("WROTE " + OUT);
}

main();
