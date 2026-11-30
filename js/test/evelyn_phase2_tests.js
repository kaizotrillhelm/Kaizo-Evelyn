/* evelyn_phase2_tests.js - InfraRSI, union-find e-graph, CodeShield / XGrammar and the 4-gram drafter.
   Plain ES5. Run: node js/test/evelyn_phase2_tests.js */
"use strict";
var path = require("path");
var J = path.join(__dirname, "..");
var RSI = require(path.join(J, "evelyn_infra_rsi.js"));
var MMU = require(path.join(J, "evelyn_neural_mmu.js"));
var SR = require(path.join(J, "evelyn_syntax_reasoner.js"));
var SP = require(path.join(J, "evelyn_speculate.js"));
var HP = require(path.join(J, "evelyn_hotpath.js"));
var OMEGA = require(path.join(J, "evelyn_omega_core.js"));
var SYN = require(path.join(J, "evelyn_synth_coder.js"));

var pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

/* ---------- InfraRSI ---------- */
console.log("InfraRSI");
var contract = RSI.initContract({ task: "sum", parity: [1, 2, 3] });
ok(contract.check().ok === true && contract.check({ task: "sum", parity: [1, 2, 3] }).ok === true, "contract holds its own scope");
ok(contract.check({ task: "sum", parity: [1, 2, 4] }).ok === false, "a changed scope fails the check");
var tampered = RSI.verifyInterleaved(function () { return 1; }, function () { return 1; },
  { contract: contract, scope: { task: "other", parity: [1, 2, 3] }, rounds: 4 });
ok(tampered.ok === false && /contract/.test(tampered.reason), "scope tamper is refused", tampered.reason);

function slow(n) { var s = 0, i; for (i = 0; i < n; i++) s += Math.sqrt(i) * 1.0000001; return s; }
var wrong = RSI.verifyInterleaved(function () { return slow(2000); }, function () { return 7; }, { rounds: 4, minSampleMs: 1 });
ok(wrong.ok === false && wrong.parityOk === false, "a faster wrong answer is refused", wrong.reason);

var fastV = RSI.verifyInterleaved(function () { return slow(40000); }, function () { return slow(40000) * 1; }, { rounds: 6, minSampleMs: 1, equal: function (a, b) { return a === b; } });
ok(fastV.ok === false, "an equal-speed candidate is not accepted", fastV.reason);

var win = RSI.verifyInterleaved(function () { return slow(200000) > 0 ? 1 : 0; }, function () { return slow(2000) > 0 ? 1 : 0; }, { rounds: 8, minSampleMs: 2 });
ok(win.ok === true && win.sigma >= RSI.SIGMA_GATE, "a clearly faster, equal candidate passes the 2.5 sigma gate", win.reason);

var bank = new RSI.ExperienceBank({ hw: "t" });
bank.record("k1", { ok: false, sigma: 0.2 });
bank.record("k1", { ok: false, sigma: 0.3 });
/* The bank is an append log of verdicts: two verdicts recorded = size 2, and the key is known bad after two rejections. */
ok(bank.knownBad("k1", 2) === true && bank.size() === 2, "ExperienceBank remembers a failing key");
var round = RSI.ExperienceBank.fromJSON(bank.toJSON());
ok(round.size() === 2 && round.lookup("k1", { anyHardware: true }).length === 2 && round.lookup("k1").length === 0, "ExperienceBank survives toJSON / fromJSON");

/* ---------- HotPath uses the interleaved verify ---------- */
console.log("HotPath");
function sumLoop(n) { var s = 0, i; for (i = 0; i < n; i++) s += i; return s; }
var hpBad = new HP.HotPath({});
var wBad = hpBad.wrap(sumLoop);
wBad(1000); wBad(2000);
hpBad.setTwin(function (n) { return n; });
var rBad = hpBad.tryEnable({});
ok(rBad.ok === false && /mismatch/.test(rBad.reason), "a twin with different output is refused", rBad.reason);
var hpOk = new HP.HotPath({});
var wOk = hpOk.wrap(sumLoop);
wOk(300000); wOk(400000); wOk(500000);
hpOk.setTwin(function (n) { return n * (n - 1) / 2; });
var rOk = hpOk.tryEnable({});
ok(rOk.ok === true && rOk.sigma >= RSI.SIGMA_GATE && rOk.verify !== null, "a clearly faster twin is enabled with a sigma", rOk.reason);

/* ---------- Union-find e-graph ---------- */
console.log("EGraph");
var p1 = MMU.proveEquivalent("x*2", "x+x");
ok(p1.equal === true, "x*2 equals x+x", JSON.stringify(p1));
var p2 = MMU.proveEquivalent("(a+b)*c", "a*c+b*c");
ok(p2.equal === true, "distribution proved", JSON.stringify(p2));
var p3 = MMU.proveEquivalent("x*2", "x+3");
ok(p3.equal === false, "x*2 and x+3 are not equal", JSON.stringify(p3));
var o1 = MMU.optimizeExpression("Math.pow(x, 2) + 0");
ok(/x\s*\*\s*x/.test(o1.code) && o1.changed, "Math.pow(x,2)+0 becomes x*x", o1.code);
var o2 = MMU.optimizeExpression("x * 1");
ok(o2.code === "x", "x*1 becomes x", o2.code);
ok(OMEGA.SemanticEGraph && typeof OMEGA.SemanticEGraph.prototype.prove === "function", "omega SemanticEGraph delegates to the one e-graph");
var og = new OMEGA.SemanticEGraph();
ok(og.prove("x*2", "x+x").equal === true, "omega prove goes through neural_mmu");
var ow = MMU.optimizeWithEGraph("function f(x){ return x*1 + 0; }", 4, { structural: true });
ok(/return x;/.test(ow.code), "optimizeWithEGraph structural pass", ow.code);

/* ---------- synth coder link ---------- */
console.log("SynthCoder");
ok(SYN.STRING_PRIMITIVES.length > 0 && SYN.CANVAS_PRIMITIVES.length > 0, "string and canvas primitive banks exported");
ok(SYN.CANVAS_PRIMITIVES[0].fn([0, 255, 10]).join(",") === "255,0,245", "invert255 works");

/* ---------- CodeShield ---------- */
console.log("CodeShield");
var sh = new SR.CodeShield();
ok(sh.blocksToken("var a = ev", "al(") !== null, "cross-token split ev + al( is blocked");
ok(sh.blocksToken("var a = \"ev\"+\"", "al(") !== null, "string-built \"ev\"+\"al( is blocked");
ok(sh.blocksToken("x = ", "new Function(") !== null, "new Function( is blocked");
ok(sh.blocksToken("var a = ", "total + 1") === null, "ordinary code is not blocked");
ok(sh.blocksToken("var a = eval", "uate(") === null, "evaluate( is not blocked");
ok(sh.blocksToken("window", "[") !== null, "computed global access is blocked");
ok(sh.scan("document.write('x')").ok === false, "scan finds document.write");
ok(new SR.CodeShield({ allow: ["network"] }).blocksToken("var r = ", "fetch(") === null, "network group can be allowed");
var scores = new Float32Array(8), toks = ["", "", "ev", "al(", "x", ")", "(", "al"];
var fakeTok = { vocab: toks };
SR.CodeShield.prototype.premask.call(sh, scores, 8, "var a = ev", fakeTok);
/* After "ev" both "al(" and the bare "al" complete the word eval (CodeShield over-blocks on purpose, see its header);
   every other token stays untouched. */
ok(scores[3] <= -1e8 && scores[7] <= -1e8 && scores[2] === 0 && scores[4] === 0 && scores[5] === 0 && scores[6] === 0, "premask removes only the tokens that complete eval", Array.prototype.join.call(scores, ","));

/* ---------- XGrammar ---------- */
console.log("XGrammar");
var xt = ["", "", "(", ")", "]", "))", "x", "\"", "a)", "[", "(]"];
var xg = new SR.XGrammar({ vocab: xt.length, tokenizer: { vocab: xt } });
var b0 = xg.bitmaskFor(xg.matcherOf(""));
ok(xg.allowed(b0, 2) && !xg.allowed(b0, 3) && !xg.allowed(b0, 4), "empty stack: open yes, close no");
ok(xg.allowed(b0, 1), "EOS allowed when balanced");
var b1 = xg.bitmaskFor(xg.matcherOf("f(a, "));
ok(xg.allowed(b1, 3) && !xg.allowed(b1, 4) && !xg.allowed(b1, 1), "inside ( : ) yes, ] no, EOS no");
ok(!xg.allowed(b1, 5), "a run of two closers needs two open parens");
var b2 = xg.bitmaskFor(xg.matcherOf("f((a, "));
ok(xg.allowed(b2, 5), "a run of two closers is legal with two open parens (resolved at run time)");
var b3 = xg.bitmaskFor(xg.matcherOf("s = \"abc("));
ok(xg.allowed(b3, 3) && xg.allowed(b3, 4), "inside a string closers are inert");
ok(!xg.allowed(xg.bitmaskFor(xg.matcherOf("")), 10), "(] is illegal in every state");

/* ---------- applySyntaxLogitMask with guards ---------- */
var profile = { validByNs: {} };
var sc2 = new Float32Array(xt.length);
SR.applySyntaxLogitMask(sc2, xt.length, "g(", profile, { vocab: xt }, { shield: sh, xgrammar: xg });
ok(sc2[4] <= -1e8 && sc2[3] > -1e8, "applySyntaxLogitMask with guards", Array.prototype.join.call(sc2, ","));
var sc3 = new Float32Array(xt.length);
SR.applySyntaxLogitMask(sc3, xt.length, "g(", profile, { vocab: xt });
ok(sc3[4] <= -1e8 && sc3[3] > -1e8, "applySyntaxLogitMask without guards is unchanged");

/* ---------- 4-gram drafter ---------- */
console.log("SelfSpeculativeMTP");
var d = new SP.SelfSpeculativeMTP({ n: 4, minCount: 2 });
d.learn("function add(a, b) { return a + b; } function add(a, b) { return a + b; }");
var prop = d.propose("function ad", 8);
ok(prop.indexOf("d(a, b)") === 0, "drafts the learned continuation", prop);
ok(d.propose("zzz", 8) === "", "no draft for an unseen context");
var bridge = new SP.SpeculativeBridge({ lookup: new SP.PromptLookupProposer({ corpus: "" }), adaptive: false, selfDraft: { n: 4, minCount: 1 } });
bridge.selfDraft.learn("hello world hello world");
var span = bridge.draftSpan("say hello wor");
ok(bridge.lastSource === "self" && span.indexOf("ld") === 0, "SpeculativeBridge uses the self drafter when asked", span + "/" + bridge.lastSource);
var plain = new SP.SpeculativeBridge({ adaptive: false });
ok(plain.selfDraft === null && plain.draftSpan("say hello wor") === "", "default bridge is unchanged");

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
