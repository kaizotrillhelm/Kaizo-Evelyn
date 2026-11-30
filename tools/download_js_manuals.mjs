#!/usr/bin/env node
/**
 * download_js_manuals.mjs
 * Downloads freeware JavaScript learning texts into manuals/js/ as .txt/.md.
 * - Eloquent JavaScript chapters (HTML stripped) from eloquentjavascript.net
 * - You Don't Know JS (Up & Going) from getify/You-Dont-Know-JS on GitHub raw
 * Writes manuals/js/SOURCES.txt with URLs and licences.
 */
import fs from "fs";
import path from "path";
import https from "https";
import http from "http";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "manuals", "js");

const ELOQUENT = [
  { file: "eloquent_00_intro.txt", url: "https://eloquentjavascript.net/00_intro.html" },
  { file: "eloquent_01_values.txt", url: "https://eloquentjavascript.net/01_values.html" },
  { file: "eloquent_02_program_structure.txt", url: "https://eloquentjavascript.net/02_program_structure.html" },
  { file: "eloquent_03_functions.txt", url: "https://eloquentjavascript.net/03_functions.html" },
  { file: "eloquent_04_data.txt", url: "https://eloquentjavascript.net/04_data.html" },
  { file: "eloquent_05_higher_order.txt", url: "https://eloquentjavascript.net/05_higher_order.html" }
];

const YDKJS = [
  {
    file: "ydkjs_up_going_foreword.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/2nd-ed/get-started/foreword.md"
  },
  {
    file: "ydkjs_up_going_ch1.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/2nd-ed/get-started/ch1.md"
  },
  {
    file: "ydkjs_up_going_ch2.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/2nd-ed/get-started/ch2.md"
  },
  {
    file: "ydkjs_up_going_ch3.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/2nd-ed/get-started/ch3.md"
  },
  {
    file: "ydkjs_up_going_ch4.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/2nd-ed/get-started/ch4.md"
  },
  /* 1st-ed Up & Going fallback chapter names if 2nd-ed get-started paths fail */
  {
    file: "ydkjs_1st_up_going_ch1.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/1st-ed/up%20%26%20going/ch1.md",
    optional: true
  },
  {
    file: "ydkjs_1st_up_going_ch2.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/1st-ed/up%20%26%20going/ch2.md",
    optional: true
  },
  {
    file: "ydkjs_1st_up_going_ch3.md",
    url: "https://raw.githubusercontent.com/getify/You-Dont-Know-JS/1st-ed/up%20%26%20going/ch3.md",
    optional: true
  }
];

function fetchUrl(url, redirects) {
  redirects = redirects === undefined ? 5 : redirects;
  return new Promise(function (resolve, reject) {
    var mod = url.indexOf("https:") === 0 ? https : http;
    var req = mod.get(url, {
      headers: { "User-Agent": "EvelynManualFetcher/1.0 (local training; educational fair-use mirrors)" }
    }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        fetchUrl(res.headers.location, redirects - 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error("HTTP " + res.statusCode + " for " + url));
        return;
      }
      var chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
    });
    req.on("error", reject);
    req.setTimeout(60000, function () {
      req.destroy(new Error("timeout " + url));
    });
  });
}

function stripHtml(html) {
  var s = String(html || "");
  s = s.replace(/<script[\s\S]*?<\/script>/gi, " ");
  s = s.replace(/<style[\s\S]*?<\/style>/gi, " ");
  s = s.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
  s = s.replace(/<header[\s\S]*?<\/header>/gi, " ");
  s = s.replace(/<footer[\s\S]*?<\/footer>/gi, " ");
  /* Prefer article / main body when present */
  var art = s.match(/<article[\s\S]*?<\/article>/i);
  if (art) s = art[0];
  else {
    var main = s.match(/<main[\s\S]*?<\/main>/i);
    if (main) s = main[0];
  }
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = s.replace(/<\/h[1-6]>/gi, "\n\n");
  s = s.replace(/<\/li>/gi, "\n");
  s = s.replace(/<\/pre>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/&nbsp;/g, " ");
  s = s.replace(/&lt;/g, "<");
  s = s.replace(/&gt;/g, ">");
  s = s.replace(/&amp;/g, "&");
  s = s.replace(/&quot;/g, "\"");
  s = s.replace(/&#39;/g, "'");
  s = s.replace(/&\w+;/g, " ");
  s = s.replace(/[ \t]+\n/g, "\n");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.replace(/^\s+|\s+$/g, "") + "\n";
}

async function saveOne(item, transform) {
  var dest = path.join(OUT, item.file);
  try {
    var body = await fetchUrl(item.url);
    var text = transform ? transform(body) : body;
    if (!text || text.length < 80) throw new Error("too short (" + (text && text.length) + ")");
    fs.writeFileSync(dest, text, "utf8");
    console.log("OK  " + item.file + " (" + text.length + " chars) <- " + item.url);
    return { ok: true, file: item.file, url: item.url, bytes: Buffer.byteLength(text, "utf8") };
  } catch (e) {
    if (item.optional) {
      console.log("SKIP " + item.file + " (" + e.message + ")");
      return { ok: false, optional: true, file: item.file, url: item.url, error: String(e.message || e) };
    }
    console.log("FAIL " + item.file + " (" + e.message + ")");
    return { ok: false, file: item.file, url: item.url, error: String(e.message || e) };
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  var results = [];
  var i;
  for (i = 0; i < ELOQUENT.length; i++) {
    results.push(await saveOne(ELOQUENT[i], stripHtml));
  }
  for (i = 0; i < YDKJS.length; i++) {
    results.push(await saveOne(YDKJS[i], null));
  }

  var sources = [];
  sources.push("Evelyn JS training manuals — sources and licences");
  sources.push("Generated by tools/download_js_manuals.mjs");
  sources.push("");
  sources.push("Eloquent JavaScript (Marijn Haverbeke)");
  sources.push("  Site: https://eloquentjavascript.net/");
  sources.push("  Licence: Creative Commons Attribution-NonCommercial 3.0 (CC BY-NC 3.0)");
  sources.push("  https://creativecommons.org/licenses/by-nc/3.0/");
  sources.push("  Chapters fetched as HTML and stripped to plain text for local offline training.");
  sources.push("");
  sources.push("You Don't Know JS (Kyle Simpson / getify)");
  sources.push("  Repo: https://github.com/getify/You-Dont-Know-JS");
  sources.push("  Licence: Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 (CC BY-NC-ND 4.0)");
  sources.push("  https://creativecommons.org/licenses/by-nc-nd/4.0/");
  sources.push("  Markdown chapters from GitHub raw (2nd-ed get-started / 1st-ed up & going).");
  sources.push("");
  sources.push("Files:");
  results.forEach(function (r) {
    sources.push("  " + (r.ok ? "OK" : "MISS") + "  " + r.file + "  " + r.url + (r.error ? "  [" + r.error + "]" : ""));
  });
  sources.push("");
  sources.push("These texts are for local Evelyn coding-echo training only. Redistribution of the");
  sources.push("original works must follow their licences. Prefer linking to the upstream URLs.");
  fs.writeFileSync(path.join(OUT, "SOURCES.txt"), sources.join("\n") + "\n", "utf8");

  var ok = results.filter(function (r) { return r.ok; }).length;
  var need = ELOQUENT.length; /* at least Eloquent chapters */
  console.log("Wrote " + path.join(OUT, "SOURCES.txt"));
  console.log("Downloaded " + ok + "/" + results.length + " files");
  if (ok < need) process.exit(1);
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
