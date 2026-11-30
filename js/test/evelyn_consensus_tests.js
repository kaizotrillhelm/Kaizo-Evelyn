/* evelyn_consensus_tests.js - Unit tests for js/evelyn_consensus.js.
   node js/test/evelyn_consensus_tests.js
   Covers: ES5 hygiene audit, BigZ & ExactRat 30-digit exact math, solveLinearExact, solveFiniteCSP,
   task routing (prose bypass), sandbox isolation, Wave-1 2-of-4 atomic early-abort, Wave-2 tie-break,
   specVerifyCascade (0 big calls on tiny consensus + escalation on split), oracleFreeConsensus + mutant
   gate, proofCarryingGuard (0 false-positive prose ban), Graveyard death-spiral rescue vs EvelynCodeLoop
   stall, and DPO/ROY3 pair harvest with held-out benchmark seal. */
"use strict";

var fs = require("fs");
var path = require("path");
var C = require("../evelyn_consensus.js");
var CL = require("../evelyn_inkling_codeloop.js");

var FENCE = String.fromCharCode(96, 96, 96);
var passed = 0, failed = 0;

function ok(name, cond, msg) {
  if (cond) { passed++; console.log("  PASS:", name); }
  else { failed++; console.error("  FAIL:", name, msg || ""); }
}

console.log("\n=== Evelyn Consensus Runtime Tests ===");

/* 1. Strict ES5 source hygiene audit (no arrow, no let/const/class, no backtick byte 96) */
var srcPath = path.join(__dirname, "..", "evelyn_consensus.js");
var srcText = fs.readFileSync(srcPath, "utf8");
var arrowRe = new RegExp("=\\x3e");
ok("ES5 audit: zero arrow functions", !arrowRe.test(srcText));
ok("ES5 audit: zero backtick template bytes", srcText.indexOf(String.fromCharCode(96)) < 0);
ok("ES5 audit: zero let/const/class declarations", !/(^|[\s;{}])(let|const|class)\s+[A-Za-z_$]/m.test(srcText));

/* 2. BigZ & ExactRat 30-digit exact rational arithmetic */
var z25 = C.BigZ.from("123456789012345678901234567890");
var zMul = z25.mul("9");
ok("BigZ 30-digit exact multiply", zMul.toString() === "1111111101111111110111111111010", zMul.toString());
ok("BigZ exact divMod", zMul.div("9").toString() === "123456789012345678901234567890" && zMul.mod("9").toString() === "0");

var r1 = C.rat(1, 3).add(C.rat(1, 6)).add(C.rat(1, 2));
ok("ExactRat 1/3 + 1/6 + 1/2 === 1 (zero IEEE-754 drift)", r1.toString() === "1");

var rHuge = C.rat("10000000000000000000000001", "20000000000000000000000002");
ok("ExactRat reduces 26-digit gcd to 1/2", rHuge.toString() === "1/2", rHuge.toString());

/* Exact Markov hitting-time linear system: E0 = 1 + (1/2)E1, E1 = 1 + (1/3)E0 -> E0 - 1/2 E1 = 1, -1/3 E0 + E1 = 1 -> 5/6 E0 = 3/2 -> E0 = 9/5 */
var linSol = C.solveLinearExact([[1, "-1/2"], ["-1/3", 1]], [1, 1]);
ok("solveLinearExact solves exact rational Markov system (9/5, 8/5)",
   linSol[0].toString() === "9/5" && linSol[1].toString() === "8/5",
   linSol[0].toString() + ", " + linSol[1].toString());

var cspSols = C.solveFiniteCSP(["a", "b", "c"], { a: [1, 2, 3], b: [1, 2, 3], c: [1, 2, 3] }, function (s) {
  return s.a < s.b && s.b < s.c && (s.a + s.b + s.c === 6);
});
ok("solveFiniteCSP finds unique finite assignment", cspSols.length === 1 && cspSols[0].a === 1 && cspSols[0].c === 3);

/* 3. Task classification & prose bypass */
ok("classifyTask routes exact combinatorics to pal_math",
   C.classifyTask("How many length-12 strings over {A,B,C} avoid AA and have modulo 7 remainder 3?") === "pal_math");
ok("classifyTask routes JS signature to code",
   C.classifyTask("Write a JavaScript function sumSquares(arr) returning the sum.") === "code");
ok("classifyTask routes creative story to prose",
   C.classifyTask("Write a bedtime story in character about WuTaeB sailing World-Ship Atlantis.") === "prose");

/* 4. Sandbox isolation & safety */
var sbBlock = C.runSandboxedJs("var fs = require('fs'); fs.readFileSync('README.md');");
ok("Sandbox blocks require/fs host access", !sbBlock.ok && /blocked/.test(sbBlock.error));

var sbMath = C.runSandboxedJs("function solve() { return rat(2, 4).add(rat(1, 4)); }");
ok("Sandbox executes solve() with ExactRat and canonicalizes 3/4", sbMath.ok && sbMath.canonical === "3/4", JSON.stringify(sbMath));

var sbLoop = C.runSandboxedJs("while (true) {}", { timeoutMs: 60 });
ok("Sandbox terminates infinite loop within timeout", !sbLoop.ok);

/* 5. Async test chain: Wave-1 early-abort, Wave-2 tie-break, SpecVerify, Oracle-Free, Guard, Graveyard Rescue */
function runAsyncSuite(doneAll) {
  /* 5a. Prose bypass makes 1 call and 0 falsification rounds */
  var proseCalls = 0;
  var proseClient = {
    chat: function (msgs, eff, cb) {
      proseCalls++;
      setTimeout(function () { cb(null, "Once upon the quiet deck of World-Ship Atlantis..."); }, 5);
    }
  };
  C.wave1Race("Write a short story in character about World-Ship Atlantis.", { client: proseClient, streams: 4 }, function (errP, resP) {
    ok("Prose task bypasses multi-stream falsification (1 call)", !errP && resP.mode === "prose_bypass" && proseCalls === 1);

    /* 5b. Wave-1 2-of-4 early-abort cancels straggler streams 2 and 3 */
    var streamAborted = [false, false, false, false];
    var streamFinished = [false, false, false, false];
    var raceClient = {
      chat: function (msgs, eff, cb) {
        var idx = eff.streamIndex;
        var cancelled = false;
        var delay = (idx === 0 || idx === 1) ? 10 : 500;
        var t = setTimeout(function () {
          if (cancelled) return;
          streamFinished[idx] = true;
          /* Stream 0 writes closed-form, Stream 1 writes brute-force; both yield 144 */
          var body = idx === 0
            ? (FENCE + "js\nfunction solve(){ return BigZ.from(12).pow(2); }\n" + FENCE)
            : (FENCE + "js\nfunction solve(){ var s=0,i; for(i=0;i<12;i++) s+=12; return s; }\n" + FENCE);
          cb(null, body);
        }, delay);
        return {
          abort: function () {
            cancelled = true;
            streamAborted[idx] = true;
            clearTimeout(t);
          }
        };
      }
    };

    C.wave1Race("Find the exact integer value of 12 * 12.", { client: raceClient, streams: 4, quorum: 2 }, function (errR, resR) {
      ok("Wave-1 2-of-4 consensus agrees on 144", !errR && resR.ok && resR.consensus && resR.canonical === "144", JSON.stringify(resR));
      ok("Wave-1 atomic early-abort cancels slow straggler streams 2 & 3",
         streamAborted[2] && streamAborted[3] && !streamFinished[2] && !streamFinished[3] && resR.abortedStreams === 2);

      /* 5c. Wave-2 tie-break resolves a 1-vs-1 Wave-1 split */
      var w2Client = {
        chat: function (msgs, eff, cb) {
          var idx = eff.streamIndex;
          setTimeout(function () {
            if (idx === 0) cb(null, FENCE + "js\nfunction solve(){ return 41; }\n" + FENCE);
            else if (idx === 1) cb(null, FENCE + "js\nfunction solve(){ return 42; }\n" + FENCE);
            else cb(null, FENCE + "js\nfunction solve(){ return 6 * 7; }\n" + FENCE); /* Wave-2 falsifier */
          }, 5);
        }
      };
      C.wave1Race("What is the product of 6 and 7?", { client: w2Client, streams: 2, quorum: 2 }, function (errW2, resW2) {
        ok("Wave-2 falsifier resolves 1-vs-1 split to 42",
           !errW2 && resW2.ok && resW2.wave === 2 && resW2.canonical === "42" && resW2.consensus, JSON.stringify(resW2));

        /* 5d. Speculative Execution Cascade: 0 big calls when tiny drafts agree */
        var bigCalls = 0;
        var tinyGood = {
          chat: function (msgs, eff, cb) {
            var idx = eff.streamIndex;
            setTimeout(function () {
              if (idx < 2) cb(null, FENCE + "js\nfunction solve(){ return rat(3, 9).add(rat(1, 3)); }\n" + FENCE);
              else cb(null, FENCE + "js\nfunction solve(){ return 999; }\n" + FENCE);
            }, idx < 2 ? 5 : 100);
            return { abort: function () {} };
          }
        };
        var bigSpy = {
          chat: function (msgs, eff, cb) {
            bigCalls++;
            cb(null, FENCE + "js\nfunction solve(){ return rat(2, 3); }\n" + FENCE);
          }
        };
        C.specVerifyCascade("Find the sum of 3/9 and 1/3 as an exact fraction.", {
          draftClient: tinyGood, bigClient: bigSpy, tinyStreams: 3, tinyQuorum: 2
        }, function (errSp1, resSp1) {
          ok("specVerifyCascade exits on tiny consensus with 0 big-model calls",
             !errSp1 && resSp1.ok && !resSp1.escalated && bigCalls === 0 && resSp1.canonical === "2/3", JSON.stringify(resSp1));

          /* 5e. Speculative Execution Cascade escalates when tiny drafts disagree */
          var tinySplit = {
            chat: function (msgs, eff, cb) {
              var idx = eff.streamIndex;
              cb(null, FENCE + "js\nfunction solve(){ return " + (idx + 10) + "; }\n" + FENCE);
            }
          };
          var bigSolver = {
            chat: function (msgs, eff, cb) {
              cb(null, FENCE + "js\nfunction solve(){ return 55; }\n" + FENCE);
            }
          };
          C.specVerifyCascade("Sum 1..10", {
            draftClient: tinySplit, bigClient: bigSolver, tinyStreams: 2, tinyQuorum: 2, bigStreams: 2, quorum: 2
          }, function (errSp2, resSp2) {
            ok("specVerifyCascade escalates cleanly to bigClient when tiny drafts split",
               !errSp2 && resSp2.ok && resSp2.escalated && resSp2.bigCalls >= 2 && resSp2.canonical === "55");

            /* 5f. Oracle-Free Behavioral Consensus + Mutant Gate */
            var ofcRes = C.oracleFreeConsensus([
              "function clampZero(x) { return x < 0 ? 0 : x; }",          /* correct */
              "function clampZero(x) { if (x <= 0) return 0; return x; }", /* behaviorally identical! */
              "function clampZero(x) { return x <= 0 ? 1 : x; }"           /* buggy minority */
            ], { fnName: "clampZero", quorum: 2 });
            ok("oracleFreeConsensus clusters equivalent implementations & kills mutants",
               ofcRes.ok && ofcRes.agreedCount === 2 && ofcRes.mutantsKilled > 0 && ofcRes.losers.length === 1,
               JSON.stringify(ofcRes));

            var vacuousOfc = C.oracleFreeConsensus([
              "function f(x) { return x <= 5 ? 10 : 20; }",
              "function f(x) { return x <= 5 ? 10 : 20; }"
            ], { fnName: "f", quorum: 2, probeInputs: [] });
            ok("oracleFreeConsensus rejects vacuous empty probe set", !vacuousOfc.ok);

            /* 5g. Proof-Carrying Diff Breaker (cortheon guard) */
            var goodCandidate = "function absVal(n) { return n < 0 ? -n : n; }";
            varproseCritique = "CRITICAL BUG: absVal fails on negative numbers and causes stack overflow!";
            var gProse = C.proofCarryingGuard(goodCandidate, varproseCritique);
            ok("proofCarryingGuard ignores scary prose review without executable repro (0 false positives)",
               !gProse.falsified && gProse.proseIgnored === true);

            var buggyCandidate = "function absVal(n) { return n <= -2 ? -n : n; }"; /* fails on n = -1 */
            var realRepro = "Found bug on -1:\n" + FENCE + "js\nfunction reproduce() { if (absVal(-1) !== 1) throw new Error('absVal(-1) returned ' + absVal(-1)); return true; }\n" + FENCE;
            var gReal = C.proofCarryingGuard(buggyCandidate, realRepro);
            ok("proofCarryingGuard accepts genuine failing sandboxed reproducer",
               gReal.falsified === true && /absVal\(-1\) returned -1/.test(gReal.errors[0]), JSON.stringify(gReal));

            var falseAlarmRepro = "Trying repro:\n" + FENCE + "js\nfunction reproduce() { if (absVal(-1) !== 1) throw new Error('bad'); return true; }\n" + FENCE;
            var gClean = C.proofCarryingGuard(goodCandidate, falseAlarmRepro);
            ok("proofCarryingGuard rejects critic reproducer that passes cleanly against good code",
               !gClean.falsified && gClean.reproPassedCleanly === true);

            /* 5h. Death-Spiral Graveyard Rescue vs plain EvelynCodeLoop stall + DPO/ROY3 harvest */
            function makeStallingModelClient() {
              return {
                chat: function (messages, effort, cb) {
                  var promptText = messages.map(function (m) { return m.content; }).join("\n");
                  /* Model keeps emitting the same broken code until GRAVEYARD explicitly forbids the broken pattern */
                  if (/GRAVEYARD - PREVIOUS APPROACHES FAILED/.test(promptText)) {
                    cb(null, FENCE + "js\nfunction computeChecksum(a) { var s = 0, i; for (i = 0; i < a.length; i++) s = (s + a[i]) % 256; return s; }\n" + FENCE);
                  } else {
                    cb(null, FENCE + "js\nfunction computeChecksum(a) { return a[0]; }\n" + FENCE);
                  }
                }
              };
            }
            function checksumVerifier(code) {
              var r = C.runSandboxedJs(code, { callExpr: "computeChecksum([10, 20, 300]) === 74" });
              return (r.ok && r.value === true) ? { ok: true, errors: [] } : { ok: false, errors: ["computeChecksum([10,20,300]) must equal 74"] };
            }

            var plainLoop = new CL.EvelynCodeLoop({
              client: makeStallingModelClient(), maxRepairs: 3, stallOnRepeat: true, verify: checksumVerifier
            });
            plainLoop.run("Write function computeChecksum(a) returning sum mod 256.", function (errPlain, resPlain) {
              ok("Plain EvelynCodeLoop stalls on repeated identical model mistake", !errPlain && !resPlain.ok && resPlain.stalled === true);

              var consLoop = new C.EvelynConsensusLoop({
                client: makeStallingModelClient(), streams: 2, maxRepairs: 2, rescueStreams: 3,
                verify: checksumVerifier, taskId: "checksum_custom"
              });
              consLoop.run("Write function computeChecksum(a) returning sum mod 256.", function (errCons, resCons) {
                ok("EvelynConsensusLoop rescues stalled task via Graveyard Backtracking",
                   !errCons && resCons.ok && resCons.rescued === true, JSON.stringify(resCons));
                ok("EvelynConsensusLoop harvests verified DPO & ROY3 pairs on non-held-out task",
                   resCons.dpoPairs.length >= 1 && resCons.roy3Rows.length >= 1);

                /* Held-out benchmark seal check (cube/solar/island must never leak into training pairs) */
                var sealed = C.harvestConsensusPairs("Build solar scene", ["bad()"], "good()", { taskId: "solar" });
                ok("harvestConsensusPairs seals held-out taskId 'solar' (0 leaked rows)",
                   sealed.sealedHeldOut === true && sealed.dpoPairs.length === 0 && sealed.roy3Rows.length === 0);

                doneAll();
              });
            });
          });
        });
      });
    });
  });
}

var varproseCritique;
runAsyncSuite(function () {
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
});
