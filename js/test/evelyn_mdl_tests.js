/* evelyn_mdl_tests.js - Minimum Description Length accounting for Evelyn.
   node js/test/evelyn_mdl_tests.js */
"use strict";
var M = require("../evelyn_mdl.js");
var Inv = require("../evelyn_invention_loop.js");

var passed = 0, failed = 0;
function ok(name, cond, msg) {
  if (cond) { passed++; console.log("  PASS:", name); }
  else { failed++; console.error("  FAIL:", name, msg || ""); }
}

console.log("\n=== Evelyn MDL accounting ===");

ok("descriptionCost counts ASCII bytes", M.descriptionCost("hello") === 5);
ok("descriptionCost counts UTF-8 multi-byte", M.descriptionCost("é") === 2, String(M.descriptionCost("é")));

var one = M.shouldKeepNote({
  text: "use Math.PI for a full turn",
  taskIds: ["solar"],
  faultsSaved: 3,
  sourceTaskId: "solar"
});
ok("one-task note is refused even with faults", !one.keep && one.reason === "one-task");

var short = M.shouldKeepNote({
  text: "seed RNG",
  taskIds: ["solar", "island"],
  faultsSaved: 2
});
ok("short reused note is kept (2 faults * 8 > bytes)", short.keep && short.reason === "reuse", JSON.stringify(short));

var long = M.shouldKeepNote({
  text: new Array(40).join("x"),
  taskIds: ["a", "b"],
  faultsSaved: 1
});
ok("long note with one saved fault is refused", !long.keep && long.reason === "not-profitable");

var profit = M.reuseProfit(10, 2, 2);
ok("reuseProfit: 2*8 - 10 = 6", profit.profit === 6 && profit.keep === true);

var arch = new Inv.DiscoveryArchive();
var sigA = new Uint32Array([1, 2, 3, 4]);
var sigB = new Uint32Array([1, 2, 3, 4]);
var longCode = "function build(){ var a=1; var b=2; return a+b; }" + new Array(20).join(" /* pad */");
var shortCode = "function build(){return 3;}";
var r1 = arch.offer({ code: longCode, score: 10, bytes: M.descriptionCost(longCode), sig: sigA, summary: "long", gen: 0 });
ok("first niche offer accepted", r1.improvedNiche);
var r2 = arch.offer({ code: shortCode, score: 10, bytes: M.descriptionCost(shortCode), sig: sigB, summary: "short", gen: 1 });
ok("same score, fewer bytes replaces niche", r2.improvedNiche, JSON.stringify(r2));
var key = r2.niche;
ok("niche holds the shorter code", arch.niches[key].code === shortCode);

var worseSameNiche = {
  code: shortCode + " /* longer same niche */",
  score: 9,
  bytes: M.descriptionCost(shortCode + " /* longer same niche */"),
  sig: sigB,
  summary: "worse",
  gen: 2
};
var r3 = arch.offer(worseSameNiche);
ok("lower score in same niche does not replace", arch.niches[r2.niche].code === shortCode && !r3.improvedNiche);

ok("nicheShouldReplace: empty current", M.nicheShouldReplace(null, { score: 1, bytes: 10 }));
ok("nicheShouldReplace: higher score", M.nicheShouldReplace({ score: 1, bytes: 5 }, { score: 2, bytes: 50 }));
ok("nicheShouldReplace: same score fewer bytes", M.nicheShouldReplace({ score: 5, bytes: 100 }, { score: 5, bytes: 40 }));
ok("nicheShouldReplace: same score more bytes refused", !M.nicheShouldReplace({ score: 5, bytes: 40 }, { score: 5, bytes: 100 }));

var ledger = new M.NoteSeenLedger();
var s1 = ledger.noteSeen("n1", "solar", { programBytes: 5, faultsSaved: 2 });
ok("first noteSeen stays in prompt", s1.first && !s1.omitFromPrompt);
var s2 = ledger.noteSeen("n1", "island", { programBytes: 5, faultsSaved: 2 });
ok("second task may omit when profitable", !s2.first && s2.omitFromPrompt && s2.tasksHelped === 2, JSON.stringify(s2));
var s3 = ledger.noteSeen("n2", "cube", { programBytes: 100, faultsSaved: 0 });
var s4 = ledger.noteSeen("n2", "solar", { programBytes: 100, faultsSaved: 0 });
ok("unprofitable note stays in prompt on reuse", !s4.omitFromPrompt, JSON.stringify(s4));

ok("cube is held out", M.isHeldOutTaskId("cube"));
ok("solar is held out", M.isHeldOutTaskId("solar"));
ok("island is held out", M.isHeldOutTaskId("island"));
ok("web_landing is held out", M.isHeldOutTaskId("web_landing"));
ok("web_dashboard is held out", M.isHeldOutTaskId("web_dashboard"));
ok("three_lighthouse is held out", M.isHeldOutTaskId("three_lighthouse"));
ok("three_orrery is held out", M.isHeldOutTaskId("three_orrery"));
ok("custom id is not held out", !M.isHeldOutTaskId("custom_room"));

var filtered = M.filterTrainingRows([
  { taskId: "cube", prompt: "a", target: "b" },
  { taskId: "ok", prompt: "c", target: "d" },
  { heldOut: true, prompt: "e", target: "f" },
  { prompt: "g", target: "h" }
]);
ok("filterTrainingRows drops held-out", filtered.length === 2 && filtered[0].taskId === "ok" && !filtered[1].taskId);

var hist = [
  { ok: false, errors: ["a", "b", "c"] },
  { ok: false, errors: ["a"] },
  { ok: true, errors: [] },
  { ok: false, stage: "stall", errors: ["same checker errors twice; stopping the loop"] }
];
ok("prequentialFaults sums capped faults, skips stall and green", M.prequentialFaults(hist) === 4, String(M.prequentialFaults(hist)));

var many = { ok: false, errors: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"] };
ok("prequentialFaults caps at 8 per round", M.prequentialFaults([many]) === 8);

ok("programBytesFromHits sums fullText", M.programBytesFromHits([{ fullText: "abcd" }, { fullText: "ef" }]) === 6);

var CT = require("../evelyn_continual_train.js");
var refused = CT.proposeNote({ text: "only for solar", taskIds: ["solar"], faultsSaved: 5, sourceTaskId: "solar" });
ok("continual proposeNote refuses one-task harvest", !refused.keep && refused.reason === "one-task");
var kept = CT.proposeNote({ text: "seed RNG", taskIds: ["solar", "island"], faultsSaved: 2 });
ok("continual proposeNote keeps a short reused lesson", kept.keep && kept.note && kept.note.fullText === "seed RNG");

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
