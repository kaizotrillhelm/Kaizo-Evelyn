#!/usr/bin/env node
/*
  export_play_bundle.mjs
  Makes a lean, self-contained dist_play/ folder (for a USB stick): play_studio.html, the scripts it
  loads, a small play_bundle.js flag file and a placeholder README.txt. Double-click
  dist_play/play_studio.html to open it. No server, no internet.

  Usage:
    node tools/export_play_bundle.mjs [--out <dir>] [--with-workshop] [--with-models] [--force] [--list]

    --out <dir>        output folder (default: <Evelyn>/dist_play)
    --with-workshop    also copy the Workshop lab pages (index.html, affect_lab.html, ...) and their scripts
    --with-models      also copy <Evelyn>/models/ (weights such as .pxl1). Without this flag no model files are
                       copied, and any single file bigger than 2 MB is refused.
    --force            with --with-models: allow a models folder bigger than 200 MB
    --list             show what would be copied and stop

  Plain Node (no packages).
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

var HERE = path.dirname(fileURLToPath(import.meta.url));
var ROOT = path.resolve(HERE, "..");
var JS = path.join(ROOT, "js");

var MAX_FILE = 2 * 1024 * 1024;          // refuse any single non-model file above this
var MAX_MODELS_TOTAL = 200 * 1024 * 1024; // refuse a models folder above this unless --force

function parseArgs(argv) {
  var a = { out: path.join(ROOT, "dist_play"), workshop: false, models: false, force: false, list: false };
  for (var i = 0; i < argv.length; i++) {
    var t = argv[i];
    if (t === "--out") a.out = path.resolve(argv[++i] || "");
    else if (t === "--with-workshop") a.workshop = true;
    else if (t === "--with-models") a.models = true;
    else if (t === "--force") a.force = true;
    else if (t === "--list") a.list = true;
    else if (t === "-h" || t === "--help") { console.log("See the comment at the top of tools/export_play_bundle.mjs"); process.exit(0); }
    else { console.error("Unknown option: " + t); process.exit(2); }
  }
  return a;
}

function human(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

// local relative script sources of an html file (skips http(s), data:, absolute and play_bundle.js)
function scriptsOf(htmlPath) {
  var txt = fs.readFileSync(htmlPath, "utf8"), re = /<script[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi, m, out = [];
  while ((m = re.exec(txt))) {
    var s = m[1].split("?")[0].split("#")[0];
    if (/^(?:[a-z]+:)?\/\//i.test(s) || /^data:/i.test(s) || s.charAt(0) === "/" || /^[A-Za-z]:/.test(s)) continue;
    if (s === "play_bundle.js") continue;
    out.push(s);
  }
  return out;
}
function linksOf(htmlPath) {
  var txt = fs.readFileSync(htmlPath, "utf8"), re = /href\s*=\s*["']([^"'#?]+\.html)["']/gi, m, out = [];
  while ((m = re.exec(txt))) if (!/^(?:[a-z]+:)?\/\//i.test(m[1]) && m[1].charAt(0) !== "/") out.push(m[1]);
  return out;
}

function main() {
  var args = parseArgs(process.argv.slice(2));
  var studio = path.join(JS, "play_studio.html");
  if (!fs.existsSync(studio)) { console.error("Missing " + studio); process.exit(1); }

  var files = {};   // dest relative name -> source absolute path
  var skipped = [];
  function want(rel, why) {
    var src = path.resolve(JS, rel);
    if (path.relative(JS, src).indexOf("..") === 0) { skipped.push(rel + " (outside js/)"); return false; }
    if (!fs.existsSync(src)) { skipped.push(rel + " (missing" + (why ? ", " + why : "") + ")"); return false; }
    var size = fs.statSync(src).size;
    if (size > MAX_FILE) { skipped.push(rel + " (" + human(size) + " is over " + human(MAX_FILE) + "; refused)"); return false; }
    files[path.relative(JS, src).split(path.sep).join("/")] = src;
    return true;
  }

  want("play_studio.html");
  scriptsOf(studio).forEach(function (s) { want(s, "needed by play_studio.html"); });

  if (args.workshop) {
    linksOf(studio).forEach(function (h) {
      if (want(h, "workshop page")) scriptsOf(path.resolve(JS, h)).forEach(function (s) { want(s, "needed by " + h); });
    });
  }

  // models (never by default)
  var models = [];
  if (args.models) {
    var mdir = path.join(ROOT, "models");
    if (!fs.existsSync(mdir)) skipped.push("models/ (no such folder)");
    else {
      var total = 0;
      (function walk(d) {
        fs.readdirSync(d).forEach(function (n) {
          var p = path.join(d, n), st = fs.statSync(p);
          if (st.isDirectory()) walk(p); else { models.push({ src: p, rel: path.relative(ROOT, p).split(path.sep).join("/"), size: st.size }); total += st.size; }
        });
      })(mdir);
      if (total > MAX_MODELS_TOTAL && !args.force) {
        console.error("models/ is " + human(total) + " (over " + human(MAX_MODELS_TOTAL) + "). Refusing; pass --force to copy it anyway.");
        process.exit(1);
      }
    }
  } else {
    var mdir0 = path.join(ROOT, "models");
    if (fs.existsSync(mdir0)) skipped.push("models/ (not copied; pass --with-models to include it)");
  }

  var flag = "window.EVELYN_PLAY_BUNDLE = " + JSON.stringify({
    lean: !args.workshop, workshop: !!args.workshop, models: !!args.models, built: new Date().toISOString().slice(0, 10)
  }) + ";\n";
  var readme = [
    "Evelyn's Play Studio (USB copy)",
    "",
    "HOW TO OPEN: double-click play_studio.html. It works with no internet and no server.",
    "",
    "(This file is a placeholder. A longer guide for grown-ups can replace it later.)",
    "",
    "What is in this folder:",
    "  play_studio.html   the front door (Play and Workshop)",
    "  evelyn_*.js        the small scripts it loads, kept side by side",
    "  play_bundle.js     says which parts were packed",
    args.workshop ? "  the lab pages      Workshop links open these" : "  (Workshop links are dimmed: this is the lean copy)",
    args.models ? "  models/            weight files" : "  (no model files: the pet uses its built-in recipe)",
    "",
    "Progress is saved in this browser on this computer. Story packs: drop .epack.json or .txt files on the Story Packs page.",
    ""
  ].join("\r\n");

  var names = Object.keys(files).sort();
  var rows = names.map(function (n) { return { rel: n, size: fs.statSync(files[n]).size }; });
  rows.push({ rel: "play_bundle.js", size: Buffer.byteLength(flag) });
  rows.push({ rel: "README.txt", size: Buffer.byteLength(readme) });
  models.forEach(function (m) { rows.push({ rel: m.rel, size: m.size }); });

  var sum = 0;
  console.log((args.list ? "Would copy" : "Copying") + " to " + args.out + ":");
  rows.forEach(function (r) { sum += r.size; console.log("  " + r.rel + "  (" + human(r.size) + ")"); });
  console.log("Total: " + rows.length + " files, " + human(sum));
  if (skipped.length) { console.log("Not copied:"); skipped.forEach(function (s) { console.log("  " + s); }); }
  if (args.list) return;

  fs.mkdirSync(args.out, { recursive: true });
  names.forEach(function (n) {
    var dst = path.join(args.out, n);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(files[n], dst);
  });
  models.forEach(function (m) {
    var dst = path.join(args.out, m.rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(m.src, dst);
  });
  fs.writeFileSync(path.join(args.out, "play_bundle.js"), flag);
  fs.writeFileSync(path.join(args.out, "README.txt"), readme);
  console.log("Done. Open " + path.join(args.out, "play_studio.html"));
}

main();
