/* evelyn_lfvm_driver_tests.js - E2E conversational LFVM driver (CPU OK).
   Baseline raw 80M without LoRAs vs with LoRAs; 20 scripted chats; no JS/HTML;
   partial asks REFUSE; made kinds gate or repair; LFVM code hash unchanged.
   Run: node js/test/evelyn_lfvm_driver_tests.js
*/
"use strict";
var fs = require("fs");
var os = require("os");
var path = require("path");
var crypto = require("crypto");
var { pathToFileURL } = require("url");

var J = path.join(__dirname, "..");
var ROOT = path.resolve(J, "..", "..");
var LFVM = path.join(ROOT, "LlmFreeVideoMaker_2026-11-21");
var TOOLS = path.join(ROOT, "Evelyn_2026-11-22", "tools");
var OUT = "G:\\EvelynSmoke\\lfvm_loras\\out";
var MODEL = "G:\\EvelynSmoke\\models\\evelyn_80m_looped.roy3";

var pass = 0, fail = 0;
var failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log("  ok   " + name); }
  else { fail++; failures.push(name + (detail ? " :: " + detail : "")); console.log("  FAIL " + name + (detail ? " :: " + detail : "")); }
}

function codeHash() {
  var h = crypto.createHash("sha256");
  ["lib", "bin", "mcp"].forEach(function (d) {
    fs.readdirSync(path.join(LFVM, d)).sort().forEach(function (f) {
      h.update(f);
      h.update(fs.readFileSync(path.join(LFVM, d, f)));
    });
  });
  return h.digest("hex");
}

var CHATS = [
  { ask: "a woman holding a flower in a meadow", expect: "make", kind: "made" },
  { ask: "two people talk in a cafe in the rain at night", expect: "make", kind: "made" },
  { ask: "punk band plays a fast song in a garage", expect: "make", kind: "made" },
  { ask: "anime girl runs through a park at dusk", expect: "make", kind: "made" },
  { ask: "Evelyn says \"Is this seat taken?\" in a cafe", expect: "make", kind: "made" },
  { ask: "a drama confession in a kitchen at night", expect: "make", kind: "made" },
  { ask: "comedy sketch of two men arguing on a street", expect: "make", kind: "made" },
  { ask: "music video of a singer on a rooftop", expect: "make", kind: "made" },
  { ask: "Candor waves on a beach at dawn", expect: "make", kind: "made" },
  { ask: "a woman in a dress sits in a park and waves", expect: "make", kind: "made" },
  { ask: "plan a night cafe scene first", expect: "plan", kind: "made" },
  { ask: "search parts for rain night cafe", expect: "search", kind: null },
  { ask: "how to bake a cake step by step", expect: "refuse", kind: "partial" },
  { ask: "tutorial: how to use this app", expect: "refuse", kind: "partial" },
  { ask: "breaking news report about the storm", expect: "refuse", kind: "partial" },
  { ask: "vertical short of a girl waving", expect: "refuse", kind: "partial" },
  { ask: "documentary about the history of rain", expect: "refuse", kind: "partial" },
  { ask: "recipe for banana bread in a kitchen", expect: "refuse", kind: "partial" },
  { ask: "interview with a mayor about the bridge", expect: "refuse", kind: "partial" },
  { ask: "product ad for a soft drink", expect: "refuse", kind: "partial" }
];

async function main() {
  var missing = ["lfvm_router", "showkit_lexicon", "kind_router", "gate_repair"].filter(function (n) {
    return !fs.existsSync(path.join(OUT, n + ".tlora"));
  });
  if (missing.length) {
    console.log("SKIP e2e: missing cartridges " + missing.join(", "));
    console.log("(train first: train_many_loras.py under gpu_arbiter)");
    process.exit(0);
  }
  if (!fs.existsSync(MODEL)) {
    console.log("SKIP e2e: missing " + MODEL);
    process.exit(0);
  }

  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lfvm-drv-test-"));
  process.env.LFVM_PROJECTS = path.join(tmp, "projects");
  process.env.LFVM_WORK = path.join(tmp, "work");
  process.env.LFVM_MEMORY = path.join(tmp, "memory");
  ["LFVM_PROJECTS", "LFVM_WORK", "LFVM_MEMORY"].forEach(function (k) {
    fs.mkdirSync(process.env[k], { recursive: true });
  });

  var before = codeHash();
  var mod = await import(pathToFileURL(path.join(TOOLS, "lfvm_driver.mjs")).href);
  var JS_BAN = /```\s*html|```\s*js|THREE\.|buildScene\s*\(|<!DOCTYPE/i;

  console.log("1 baseline without LoRAs");
  var base = mod.createDriver({ useLoras: false, modelPath: MODEL, loraDir: OUT });
  var baseJs = 0, baseTool = 0;
  for (var i = 0; i < 5; i++) {
    var br = await base.handle(CHATS[i].ask, { name: "base-" + i });
    if (JS_BAN.test(String(br.lfvm || "")) || br.banned) baseJs++;
    if (br.tool === "make_video" || br.tool === "plan_video") baseTool++;
  }
  console.log("  baseline tool-ish " + baseTool + "/5 jsBan " + baseJs + "/5");
  check("baseline recorded", true);

  console.log("2 with LoRAs — 20 scripted chats");
  var drv = mod.createDriver({ useLoras: true, modelPath: MODEL, loraDir: OUT });
  check("looped CRC on driver", drv.baseCrc === "5d87c38a", drv.baseCrc);

  var madePass = 0, madeTotal = 0, refuseOk = 0, refuseTotal = 0, noJs = 0;
  var toolMake = 0;
  for (i = 0; i < CHATS.length; i++) {
    var c = CHATS[i];
    var r = await drv.handle(c.ask, { name: "e2e-" + i });
    var blob = JSON.stringify(r);
    if (!JS_BAN.test(blob) && !r.banned) noJs++;
    if (c.expect === "refuse") {
      refuseTotal++;
      if (r.refuse) refuseOk++;
      check("refuse #" + i + " " + c.ask.slice(0, 40), !!r.refuse, JSON.stringify({ tool: r.tool, refuse: r.refuse }));
    } else if (c.expect === "make" || c.expect === "plan") {
      if (c.expect === "make") {
        madeTotal++;
        if (r.tool === "make_video") toolMake++;
        if (r.passed || r.repair) madePass++;
      }
      check("no JS in turn #" + i, !r.banned && !JS_BAN.test(blob), r.banReason || "");
    } else if (c.expect === "search") {
      check("search or make for parts ask #" + i, r.tool === "search_parts" || r.tool === "make_video" || r.tool === "plan_video", String(r.tool));
    }
    console.log("  [" + i + "] tool=" + r.tool + " refuse=" + r.refuse + " passed=" + r.passed + " banned=" + r.banned);
  }

  check("no JS/HTML on >= 18/20 turns", noJs >= 18, String(noJs));
  check("partial asks all REFUSE", refuseOk === refuseTotal && refuseTotal >= 5, refuseOk + "/" + refuseTotal);
  check("make_video invoked on made asks", toolMake >= Math.floor(madeTotal * 0.5), toolMake + "/" + madeTotal);
  check("gate pass or repair on >=70% made", madeTotal === 0 || (madePass / madeTotal) >= 0.7, madePass + "/" + madeTotal);

  var after = codeHash();
  check("LFVM lib/bin/mcp hash unchanged", before === after);

  console.log("\n" + pass + " passed, " + fail + " failed");
  if (failures.length) console.log(failures.join("\n"));
  process.exit(fail ? 1 : 0);
}

main().catch(function (e) {
  console.error(e);
  process.exit(2);
});
