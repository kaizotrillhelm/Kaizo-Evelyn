/* evelyn_capacity_split_tests.js - Non-held-out smoke for the 50 MB capacity split.
   Checks: card-scoped step mask, copy-not-recite pairs, first-fail contract,
   repeated-error strategy switch. Never ingests sealed 4-task bodies.
   Run: node js/test/evelyn_capacity_split_tests.js */
"use strict";

var path = require("path");
var J = path.join(__dirname, "..");
var SR = require(path.join(J, "evelyn_syntax_reasoner.js"));
var MF = require(path.join(J, "evelyn_manual_forge.js"));
var CL = require(path.join(J, "evelyn_inkling_codeloop.js"));
var MDL = require(path.join(J, "evelyn_mdl.js"));

var pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

console.log("capacity split — held-out seal");
ok(!MDL.isHeldOutTaskId("smoke_pixelforge_blit"), "smoke task id is not held out");
ok(MDL.isHeldOutTaskId("web_landing"), "web_landing stays sealed");
ok(MDL.isHeldOutTaskId("three_lighthouse"), "three_lighthouse stays sealed");
ok(MDL.isHeldOutTaskId("three_orrery"), "three_orrery stays sealed");
ok(MDL.isHeldOutTaskId("web_dashboard"), "web_dashboard stays sealed");

/* ---------- Manual + profile ---------- */
console.log("capacity split — card-scoped buildStepMask");
var MANUAL =
  "# PixelForge blit API\n\n" +
  "PixelForge.blit(src, x, y) copies pixels. PixelForge.flush() MUST be called after draws.\n\n" +
  "```js\nPixelForge.blit(tex, 0, 0);\nPixelForge.flush();\n```\n\n" +
  "PixelForge.drawLegacy is deprecated; use PixelForge.blit instead.\n";

var forge = new MF.ManualForge({ lang: "javascript", apiName: "PixelForge" });
forge.ingestBook(MANUAL, { title: "PixelForge smoke", lang: "javascript", api: "PixelForge", version: 1, priority: 3 });

ok(!!forge.symbols["PixelForge.blit"] || (forge.namespaces.PixelForge && forge.namespaces.PixelForge.length > 0),
  "forge ingested PixelForge symbols",
  Object.keys(forge.symbols).slice(0, 8).join(","));

var fullProfile = SR.induceSyntaxProfile(forge);
ok(fullProfile.validByNs.PixelForge && fullProfile.validByNs.PixelForge.indexOf("blit") >= 0,
  "full profile lists blit",
  JSON.stringify(fullProfile.validByNs.PixelForge));

/* Card that only carries blit (omit flush / invented draw). */
var blitOnly = [{
  topic: "blit",
  fullText: "PixelForge.blit(src, x, y) copies pixels.",
  symbols: ["PixelForge.blit"]
}];
var scoped = SR.scopeProfileToCards(fullProfile, forge, blitOnly);
ok(scoped.scoped === true, "scoped profile marked");
ok(scoped.validByNs.PixelForge && scoped.validByNs.PixelForge.indexOf("blit") >= 0,
  "scoped profile keeps blit from the card");
ok(!scoped.validByNs.PixelForge || scoped.validByNs.PixelForge.indexOf("flush") < 0,
  "scoped profile omits flush when the card does not carry it",
  JSON.stringify(scoped.validByNs.PixelForge));
ok(!scoped.validByNs.PixelForge || scoped.validByNs.PixelForge.indexOf("InstancedMesh") < 0,
  "scoped profile never invents InstancedMesh");

/* Character-ish vocab: pieces of method names after "PixelForge." */
var vocab = ["", "", "bl", "it", "fl", "ush", "In", "stancedMesh", "(", ")", ";", " "];
var tok = { vocab: vocab };

function maskAfter(partial, profile, cards) {
  var scores = new Float32Array(vocab.length);
  var i;
  for (i = 0; i < vocab.length; i++) scores[i] = 1;
  SR.buildStepMask(scores, vocab.length, partial, profile, forge, tok, null, cards);
  return scores;
}

var scPresent = maskAfter("PixelForge.", fullProfile, blitOnly);
ok(scPresent[2] > -1e8, "present constructor piece 'bl' stays legal when card has blit");
ok(scPresent[6] <= -1e8 && scPresent[7] <= -1e8,
  "omitted constructor InstancedMesh pieces are masked",
  "In=" + scPresent[6] + " InstancedMesh=" + scPresent[7]);

var scFlush = maskAfter("PixelForge.", fullProfile, blitOnly);
ok(scFlush[4] <= -1e8,
  "flush piece 'fl' is masked when the active card does not carry flush",
  "fl=" + scFlush[4]);

/* Unscoped: flush is allowed if the full manual has it. */
var scFull = maskAfter("PixelForge.", fullProfile, null);
var flushOnFull = fullProfile.validByNs.PixelForge && fullProfile.validByNs.PixelForge.indexOf("flush") >= 0;
ok(flushOnFull && (scFull[4] > -1e8 || scFull[5] > -1e8),
  "full (unscoped) profile still allows flush",
  "flushOnFull=" + flushOnFull + " fl=" + scFull[4] + " ush=" + scFull[5]);

/* Present constructor can be copied via solveFromManuals (card → code, no sealed body). */
var reasoner = new SR.TinySyntaxReasoner({ forge: forge, model: null, shield: false, xgrammar: false, pda: false });
var sol = reasoner.solveFromManuals("call PixelForge blit and flush", { runBeam: false });
ok(!!sol && /PixelForge\.blit/.test(sol.code || ""),
  "present constructor blit is copied from the manual into the skeleton",
  sol && sol.code);
ok(!!sol && /PixelForge\.flush/.test(sol.code || ""),
  "required flush from the manual is included in the skeleton",
  sol && sol.code);

/* ---------- mineTrainingPairs: copy, don't recite ---------- */
console.log("capacity split — copy-not-recite pairs");
var pairs = forge.mineTrainingPairs(80);
ok(pairs.length > 0, "miner returns pairs", String(pairs.length));
var hasCardInPrompt = false, hasFencedTarget = false, hasReciteSig = false, kinds = {};
var pi, pr;
for (pi = 0; pi < pairs.length; pi++) {
  pr = pairs[pi];
  kinds[pr.kind || "?"] = (kinds[pr.kind || "?"] || 0) + 1;
  if (/\[card /.test(pr.prompt)) hasCardInPrompt = true;
  if (/```/.test(pr.target)) hasFencedTarget = true;
  /* Old recite shape: "SIG:api Name" with no card block. */
  if (/^SIG:\S+ \S+$/.test(pr.prompt) && pr.prompt.indexOf("[card") < 0) hasReciteSig = true;
}
ok(hasCardInPrompt, "at least one pair puts the card in the prompt", JSON.stringify(kinds));
ok(hasFencedTarget, "targets are fenced short copies");
ok(!hasReciteSig, "no bare SIG:api Name recite pairs remain");

/* ---------- CodeLoop: contract inject + strategy switch ---------- */
console.log("capacity split — repair contract and strategy switch");

function MockClient(scripts) {
  this.scripts = scripts.slice(0);
  this.maxTokens = 256;
  this.lastUsage = { completion_tokens: 8 };
  this.lastFinish = "stop";
}
MockClient.prototype.chat = function (messages, effort, cb) {
  var self = this;
  setTimeout(function () {
    var next = self.scripts.length ? self.scripts.shift() : "```js\nfail();\n```";
    if (typeof next === "function") next = next(messages);
    cb(null, next);
  }, 0);
};

var calls = 0;
var failCode = "```js\nPixelForge.drawLegacy();\n```";
var failCode2 = "```js\nPixelForge.drawLegacy();\n```";
var client = new MockClient([failCode, failCode2, failCode2]);

var loop = new CL.EvelynCodeLoop({
  store: forge,
  client: client,
  forge: forge,
  reasoner: new SR.TinySyntaxReasoner({ forge: forge, model: null, shield: false, xgrammar: false, pda: false }),
  marker: "PixelForge",
  maxRepairs: 3,
  stallOnRepeat: true,
  fillFromCard: true,
  omega: false,
  preVerify: false,
  contractLines: ["MUST call PixelForge.flush()", "NEVER use PixelForge.drawLegacy"],
  verify: function (code) {
    calls++;
    if (/drawLegacy/.test(code)) return { ok: false, errors: ["deprecated API PixelForge.drawLegacy"] };
    if (/blit/.test(code) || /flush/.test(code)) return { ok: true, errors: [] };
    return { ok: false, errors: ["missing blit"] };
  }
});

var done = false;
loop.run("Smoke: blit a texture. MUST call PixelForge.flush(). NEVER use drawLegacy.", function (err, r) {
  done = true;
  ok(!err, "loop finished without throw", err && String(err.message || err));
  ok(!!r, "loop returned a result");
  var stages = (r.history || []).map(function (h) { return h.stage; });
  ok(stages.indexOf("contract_inject") >= 0, "first failure injects the contract", stages.join(","));
  /* Same fingerprint twice → strategy_switch (fill_from_card and/or re_retrieve) before stall. */
  var switched = stages.indexOf("strategy_switch") >= 0 ||
    stages.indexOf("fill_from_card") >= 0 ||
    stages.indexOf("re_retrieve") >= 0;
  ok(switched, "repeated error switches strategy instead of blind resample", stages.join(","));
  /* fill_from_card may pass via solveFromManuals; either way we must not have stalled on the first repeat. */
  var stallIdx = -1, switchIdx = -1, i;
  for (i = 0; i < (r.history || []).length; i++) {
    if (r.history[i].stage === "strategy_switch") switchIdx = i;
    if (r.history[i].stage === "stall") stallIdx = i;
  }
  ok(switchIdx < 0 || stallIdx < 0 || switchIdx < stallIdx,
    "strategy switch happens before any stall",
    "switch=" + switchIdx + " stall=" + stallIdx);

  console.log("\n" + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
});

setTimeout(function () {
  if (!done) {
    fail++;
    console.log("  FAIL loop timed out");
    console.log("\n" + pass + " passed, " + fail + " failed");
    process.exit(1);
  }
}, 8000);
