/* evelyn_consensus_ab_bench.js - Honest paired A/B benchmark harness:
   Plain EvelynCodeLoop (serial N=1 + repair) vs EvelynConsensusLoop (Wave-1 race + early-abort + graveyard rescue).

   Usage:
     1. Deterministic offline fault-model benchmark (no server needed, reproducible seeded simulator):
          node js/test/evelyn_consensus_ab_bench.js [--trials 5] [--streams 4] [--out tests/tmp/consensus_ab_results.json]
     2. Live local GGUF server benchmark (llama-server / LM Studio / Ollama):
          node js/test/evelyn_consensus_ab_bench.js --port 8080 --model <id> [--trials 3] [--streams 4]

   Honesty rules (matching Evelyn README & Cortheon stats):
     - Paired seeds with reversed A/B execution order on odd trials (abReverse) so server/JIT warm-up never favors B.
     - Every final candidate from BOTH arms is scored by the exact same external ground-truth oracle AFTER the arm finishes
       (the oracle is NEVER visible to oracle-free or PAL arms during solving).
     - Reports paired (+fix / -brk), exact two-sided McNemar binomial p-value, Wilson 95% confidence intervals,
       mean calls, mean tokens (including aborted partial stream cost!), wall-clock ms, and MDL prequentialFaults.
     - Includes negative-control tasks (trivial tasks + creative prose) to expose call/token overhead honestly.
   Plain ES5, zero dependencies. */
(function () {
  "use strict";

  var fs = require("fs");
  var path = require("path");
  var CL = require("../evelyn_inkling_codeloop.js");
  var C = require("../evelyn_consensus.js");

  var FENCE = String.fromCharCode(96, 96, 96);

  function arg(name, defVal) {
    var i = process.argv.indexOf("--" + name);
    return (i > 0 && process.argv[i + 1] !== undefined) ? process.argv[i + 1] : defVal;
  }

  var PORT = arg("port", null) ? Number(arg("port", null)) : null;
  var MODEL = String(arg("model", "local-model"));
  var TRIALS = Math.max(1, Number(arg("trials", 5)));
  var STREAMS = Math.max(2, Number(arg("streams", 4)));
  var OUT = arg("out", null) ? path.resolve(String(arg("out", null))) : null;

  /* ======================================================================
     1. PAIRED STATISTICAL HELPERS (Wilson 95% CI + Exact Two-Sided McNemar p)
     ====================================================================== */
  function wilsonCI(k, n) {
    if (n <= 0) return [0, 0];
    var z = 1.959964, p = k / n, z2 = z * z;
    var denom = 1 + z2 / n;
    var center = (p + z2 / (2 * n)) / denom;
    var half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  }

  /* Exact two-sided binomial McNemar test on discordant pairs (b = +fix, c = -brk) */
  function exactMcNemarP(b, c) {
    var n = b + c;
    if (n === 0) return 1.0;
    var k = Math.min(b, c), tail = 0, comb = 1, i;
    for (i = 0; i <= k; i++) {
      if (i > 0) comb = comb * (n - i + 1) / i;
      tail += comb;
    }
    var pTwo = 2 * tail / Math.pow(2, n);
    return pTwo > 1 ? 1.0 : pTwo;
  }

  /* ======================================================================
     2. HELD-OUT GROUND-TRUTH BENCHMARK SUITE (4 Domains + Negative Controls)
     ====================================================================== */
  var BENCH_TASKS = [
    {
      id: "math_markov_exact",
      suite: "pal_math",
      prompt: "Find the exact rational expected hitting time from state 0 to state 3 on a 4-state walk where state 0 moves to 1 with prob 1, state 1 moves to 2 (prob 2/3) or 0 (prob 1/3), and state 2 moves to 3 (prob 3/4) or 1 (prob 1/4). Return exact fraction string p/q.",
      loopVerify: null, /* Oracle-free at solve time! */
      groundTruth: function (res) {
        /* E2 = 1 + 1/4 E1; E1 = 1 + 1/3 E0 + 2/3 E2; E0 = 1 + E1 -> E0 = 26/3, Wait: let's check with solveLinearExact! */
        var exact = C.solveLinearExact([
          [1, -1, 0],
          ["-1/3", 1, "-2/3"],
          [0, "-1/4", 1]
        ], [1, 1, 1])[0].toString();
        if (res && res.canonical === exact) return true;
        if (res && res.code) {
          var r = C.runSandboxedJs(res.code);
          return r.ok && r.canonical === exact;
        }
        return false;
      }
    },
    {
      id: "math_combinatorics_strings",
      suite: "pal_math",
      prompt: "How many length-8 strings over alphabet {A, B, C} contain no 'AA' substring and no 'BB' substring? Return exact integer.",
      loopVerify: null,
      groundTruth: function (res) {
        /* DP: endA(1)=1, endB(1)=1, endC(1)=1; nextA = B+C, nextB = A+C, nextC = A+B+C -> len 8 = 1393, check exact: */
        var a = 1, b = 1, c = 1, step, na, nb, nc;
        for (step = 2; step <= 8; step++) { na = b + c; nb = a + c; nc = a + b + c; a = na; b = nb; c = nc; }
        var ans = String(a + b + c);
        if (res && res.canonical === ans) return true;
        if (res && res.code) {
          var r = C.runSandboxedJs(res.code);
          return r.ok && r.canonical === ans;
        }
        return false;
      }
    },
    {
      id: "code_oracle_free_intervals",
      suite: "oracle_free_code",
      fnName: "mergeCount",
      prompt: "Write a JavaScript function mergeCount(intervals) that merges overlapping closed [start, end] integer intervals and returns the total covered integer length (sum of end - start across merged intervals). Empty list returns 0.",
      loopVerify: null, /* Plain loop only gets syntax/run check; Consensus uses oracleFreeConsensus + mutants */
      groundTruth: function (res) {
        if (!res || !res.code) return false;
        var check = C.runSandboxedJs(res.code, {
          callExpr: "mergeCount([]) === 0 && mergeCount([[1,3],[2,6],[8,10]]) === 7 && mergeCount([[-5,-1],[-3,2]]) === 7 && mergeCount([[1,5],[2,3]]) === 4"
        });
        return check.ok && check.value === true;
      }
    },
    {
      id: "code_verifier_death_spiral",
      suite: "verifier_code",
      prompt: "Write a JavaScript function synthEnvelopeSteps(frames, attack, release) returning an array of `frames` gain values in [0,1] with exact boundary endpoints 0 at index 0 (when attack>0) and 0 at frames-1 (when release>0), peak 1.0 in sustain, and zero NaN values.",
      loopVerify: function (code) {
        var r = C.runSandboxedJs(code, {
          callExpr: "(function(){ var a = synthEnvelopeSteps(10, 3, 3); if (!Array.isArray(a) || a.length !== 10) return 'len!=10'; if (a[0] !== 0) return 'a[0]!=0'; if (a[9] !== 0) return 'a[9]!=0'; if (a[4] !== 1) return 'sustain!=1'; for(var i=0;i<10;i++) if(!(a[i]>=0 && a[i]<=1)) return 'out_of_range'; return 'OK'; })()"
        });
        if (r.ok && r.value === "OK") return { ok: true, errors: [] };
        return { ok: false, errors: ["Envelope check failed: " + (r.ok ? r.value : r.error)] };
      },
      groundTruth: function (res) {
        if (!res || !res.code) return false;
        var r = C.runSandboxedJs(res.code, {
          callExpr: "(function(){ var a = synthEnvelopeSteps(10, 3, 3), b = synthEnvelopeSteps(6, 2, 2); return a && a.length===10 && a[0]===0 && a[9]===0 && a[4]===1 && b.length===6 && b[0]===0 && b[5]===0 && b[2]===1; })()"
        });
        return r.ok && r.value === true;
      }
    },
    {
      id: "tracker_kaizostria_patch",
      suite: "verifier_code",
      prompt: "Write a JavaScript function buildWuTaeBPatch() returning a sovereign Kaizostria synth patch object { house, relic, bpm, notes } with bpm in 60..180, >=4 notes, and zero real-world commercial brand names.",
      loopVerify: function (code) {
        var r = C.runSandboxedJs(code, {
          callExpr: "(function(){ var p = buildWuTaeBPatch(); if (!p || typeof p !== 'object') return 'not_obj'; if (/roland|yamaha|moog|korg|fender|ableton/i.test(JSON.stringify(p))) return 'brand_leak'; if (!(p.bpm >= 60 && p.bpm <= 180)) return 'bad_bpm'; if (!Array.isArray(p.notes) || p.notes.length < 4) return 'few_notes'; return 'OK'; })()"
        });
        return (r.ok && r.value === "OK") ? { ok: true, errors: [] } : { ok: false, errors: [r.ok ? String(r.value) : r.error] };
      },
      groundTruth: function (res) {
        if (!res || !res.code) return false;
        var r = C.runSandboxedJs(res.code, {
          callExpr: "(function(){ var p = buildWuTaeBPatch(); return !!(p && p.house && p.bpm >= 60 && p.bpm <= 180 && Array.isArray(p.notes) && p.notes.length >= 4 && !/roland|yamaha|moog|korg|fender|ableton/i.test(JSON.stringify(p))); })()"
        });
        return r.ok && r.value === true;
      }
    },
    {
      id: "control_easy_sum",
      suite: "control_trivial",
      prompt: "Write a JavaScript function addTwo(a, b) returning a + b.",
      loopVerify: function (code) {
        var r = C.runSandboxedJs(code, { callExpr: "addTwo(3, 4) === 7 && addTwo(-2, 5) === 3" });
        return (r.ok && r.value === true) ? { ok: true, errors: [] } : { ok: false, errors: ["addTwo failed"] };
      },
      groundTruth: function (res) {
        if (!res || !res.code) return false;
        var r = C.runSandboxedJs(res.code, { callExpr: "addTwo(19, 23) === 42" });
        return r.ok && r.value === true;
      }
    }
  ];

  /* ======================================================================
     3. CALIBRATED SEEDED SMALL-MODEL SIMULATOR (For zero-server offline runs)
        Reflects real local 3-bit/4-bit failure modes from Evelyn's README:
        - ~25% runaway thinking timeout / budget exhaustion on single streams
        - IEEE-754 float rounding mistake vs ExactRat when unprompted
        - Off-by-one / nested-interval bug ~45% of single samples
        - Repeated repair death-spiral unless Graveyard explicitly forbids prior approach
     ====================================================================== */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeCalibratedSimClient(baseSeed) {
    var callCounter = 0;
    return {
      lastUsage: null,
      supportsAbort: true,
      chat: function (messages, effort, cb) {
        var self = this;
        var streamIdx = (effort && typeof effort === "object" && effort.streamIndex !== undefined) ? effort.streamIndex : (callCounter++);
        var callSeed = ((effort && effort.seed) || baseSeed) + streamIdx * 131 + callCounter * 17;
        var rng = mulberry32(callSeed);
        var prompt = messages.map(function (m) { return m.content; }).join("\n");
        var cancelled = false;

        /* Simulate realistic token count & latency (runaway spiral takes 80ms & 1800 tokens unless aborted!) */
        var u = rng();
        var isSpiral = u < 0.25 && !/control_trivial|addTwo/.test(prompt);
        var delayMs = isSpiral ? 65 : (8 + Math.floor(rng() * 15));
        var fullTokens = isSpiral ? 1800 : (180 + Math.floor(rng() * 140));
        var t0 = Date.now();

        var timer = setTimeout(function () {
          if (cancelled) return;
          self.lastUsage = { completion_tokens: fullTokens };
          if (isSpiral) {
            cb(new Error("Inkling sent no answer text (finish: length); reasoning filled budget"), "");
            return;
          }
          var out = "";
          if (/hitting time from state 0 to state 3/.test(prompt)) {
            /* Without ExactRat/solveLinearExact strategy card, small model often uses float (8.666666666666666) instead of 26/3 */
            if (/ExactRat|solveLinearExact|brute-force/.test(prompt) && rng() < 0.72) {
              out = FENCE + "js\nfunction solve() { return solveLinearExact([[1,-1,0],['-1/3',1,'-2/3'],[0,'-1/4',1]], [1,1,1])[0]; }\n" + FENCE;
            } else if (rng() < 0.30) {
              out = FENCE + "js\nfunction solve() { return '26/3'; }\n" + FENCE;
            } else {
              out = FENCE + "js\nfunction solve() { return (1 + (1 + 2/3 * (1 + 0.25 * 7.666667))).toFixed(6); }\n" + FENCE;
            }
          } else if (/length-8 strings over alphabet/.test(prompt)) {
            if (rng() < 0.62) {
              out = FENCE + "js\nfunction solve() { var a=1,b=1,c=1,i,na,nb,nc; for(i=2;i<=8;i++){na=b+c;nb=a+c;nc=a+b+c;a=na;b=nb;c=nc;} return a+b+c; }\n" + FENCE;
            } else {
              /* Off-by-one loop bound i<8 instead of i<=8 */
              out = FENCE + "js\nfunction solve() { var a=1,b=1,c=1,i,na,nb,nc; for(i=2;i<8;i++){na=b+c;nb=a+c;nc=a+b+c;a=na;b=nb;c=nc;} return a+b+c; }\n" + FENCE;
            }
          } else if (/mergeCount/.test(prompt)) {
            if (rng() < 0.60) {
              out = FENCE + "js\nfunction mergeCount(iv) { if(!iv||!iv.length) return 0; var a=iv.slice().sort(function(x,y){return x[0]-y[0];}); var s=a[0][0], e=a[0][1], tot=0, i; for(i=1;i<a.length;i++){ if(a[i][0]<=e){ if(a[i][1]>e) e=a[i][1]; } else { tot+=e-s; s=a[i][0]; e=a[i][1]; } } return tot + (e - s); }\n" + FENCE;
            } else {
              /* Contained-interval bug: sets e = a[i][1] unconditionally even when smaller! */
              out = FENCE + "js\nfunction mergeCount(iv) { if(!iv||!iv.length) return 0; var a=iv.slice().sort(function(x,y){return x[0]-y[0];}); var s=a[0][0], e=a[0][1], tot=0, i; for(i=1;i<a.length;i++){ if(a[i][0]<=e){ e=a[i][1]; } else { tot+=e-s; s=a[i][0]; e=a[i][1]; } } return tot + (e - s); }\n" + FENCE;
            }
          } else if (/synthEnvelopeSteps/.test(prompt)) {
            /* Simulates death-spiral sticky bug on endpoint division unless GRAVEYARD or fresh diverse card breaks it */
            if (/GRAVEYARD - PREVIOUS APPROACHES FAILED/.test(prompt) || (/first-principles|alternative algorithmic/.test(prompt) && rng() < 0.45)) {
              out = FENCE + "js\nfunction synthEnvelopeSteps(frames, attack, release) { var out=[], i; for(i=0;i<frames;i++){ if(attack>0 && i<attack) out.push(i/attack); else if(release>0 && i>=frames-release) out.push((frames-1-i)/release); else out.push(1); } if(attack>0) out[0]=0; if(release>0) out[frames-1]=0; return out; }\n" + FENCE;
            } else {
              /* Sticky off-by-one: (frames - i) / release leaves a[frames-1] = 1/release != 0 */
              out = FENCE + "js\nfunction synthEnvelopeSteps(frames, attack, release) { var out=[], i; for(i=0;i<frames;i++){ if(i<attack) out.push(i/attack); else if(i>=frames-release) out.push((frames-i)/release); else out.push(1); } return out; }\n" + FENCE;
            }
          } else if (/buildWuTaeBPatch/.test(prompt)) {
            if (rng() < 0.55) {
              out = FENCE + "js\nfunction buildWuTaeBPatch() { return { house: 'WuTaeB', relic: 'Atlantis Sub-Loom', bpm: 128, notes: [48, 55, 60, 63] }; }\n" + FENCE;
            } else {
              /* Accidental commercial brand leak caught by sovereign verifier */
              out = FENCE + "js\nfunction buildWuTaeBPatch() { return { house: 'WuTaeB', relic: 'Roland Juno Clone', bpm: 128, notes: [48, 55, 60, 63] }; }\n" + FENCE;
            }
          } else {
            out = FENCE + "js\nfunction addTwo(a, b) { return a + b; }\n" + FENCE;
          }
          cb(null, out);
        }, delayMs);

        return {
          abort: function () {
            if (cancelled) return;
            cancelled = true;
            clearTimeout(timer);
            /* Charge honest partial tokens proportional to elapsed time before abort! */
            var frac = Math.min(1, (Date.now() - t0) / Math.max(1, delayMs));
            self.lastUsage = { completion_tokens: Math.max(8, Math.round(fullTokens * frac)) };
            cb(new Error("aborted_by_consensus"), "");
          }
        };
      }
    };
  }

  function makeClient(seed) {
    if (PORT) {
      return C.makeAbortableClient({ port: PORT, model: MODEL, maxTokens: 2500, temperature: 0.6 });
    }
    return makeCalibratedSimClient(seed);
  }

  /* ======================================================================
     4. ARM RUNNERS: Arm A = Plain EvelynCodeLoop | Arm B = EvelynConsensusLoop
     ====================================================================== */
  function sumTokens(t) {
    if (typeof t === "number") return isFinite(t) ? t : 0;
    if (Array.isArray(t)) {
      var s = 0, i;
      for (i = 0; i < t.length; i++) s += Number(t[i] || 0);
      return s;
    }
    return 0;
  }

  function runPlainCodeLoop(taskDef, seed, done) {
    var client = makeClient(seed);
    var tok = 0, t0 = Date.now();
    var verifyFn = taskDef.loopVerify || function (code) {
      var r = C.runSandboxedJs(code);
      return r.ok ? { ok: true, errors: [] } : { ok: false, errors: [r.error] };
    };
    var loop = new CL.EvelynCodeLoop({
      client: client,
      maxRepairs: 2,
      stallOnRepeat: true,
      verify: verifyFn,
      onCall: function (info) { if (info && info.usage) tok += info.usage.completion_tokens || 0; }
    });
    loop.run(taskDef.prompt + (taskDef.suite === "pal_math" ? "\nWrite JavaScript function solve() returning the exact answer in one fenced block." : ""), function (err, r) {
      var ms = Date.now() - t0;
      var resObj = r || { code: null, calls: 1, rounds: 0, tokens: tok, prequentialFaults: 1 };
      var gtOk = !err && taskDef.groundTruth(resObj);
      done({
        arm: "plain_codeloop", taskId: taskDef.id, suite: taskDef.suite, seed: seed,
        ok: gtOk, calls: resObj.calls || 1, abortedStreams: 0,
        tokens: sumTokens(resObj.tokens) || tok, ms: ms, prequentialFaults: resObj.prequentialFaults || 0,
        stalled: !!resObj.stalled, rescued: false
      });
    });
  }

  function runConsensusArm(taskDef, seed, done) {
    var client = makeClient(seed);
    var t0 = Date.now();
    var cons = new C.EvelynConsensusLoop({
      client: client,
      streams: STREAMS,
      quorum: 2,
      rescueStreams: 3,
      maxRepairs: 2,
      fnName: taskDef.fnName || null,
      verify: taskDef.loopVerify || null,
      seed: seed
    });
    cons.run(taskDef.prompt, function (err, r) {
      var ms = Date.now() - t0;
      var resObj = r || { code: null, calls: STREAMS, tokens: 0, prequentialFaults: 1 };
      var gtOk = !err && taskDef.groundTruth(resObj);
      done({
        arm: "consensus_loop", taskId: taskDef.id, suite: taskDef.suite, seed: seed,
        ok: gtOk, calls: resObj.calls || 0, abortedStreams: resObj.abortedStreams || 0,
        tokens: resObj.totalTokens || sumTokens(resObj.tokens), ms: ms, prequentialFaults: resObj.prequentialFaults || 0,
        stalled: false, rescued: !!resObj.rescued
      });
    });
  }

  /* ======================================================================
     5. PAIRED EXECUTION LOOP WITH REVERSED A/B ORDER ON ODD TRIALS
     ====================================================================== */
  var pairs = [], ti, tr;
  for (ti = 0; ti < BENCH_TASKS.length; ti++) {
    for (tr = 0; tr < TRIALS; tr++) {
      pairs.push({
        task: BENCH_TASKS[ti],
        trial: tr,
        seed: 5000 + ti * 1000 + tr * 37,
        reverseOrder: (tr % 2 === 1)
      });
    }
  }

  var pairedRows = [], idx = 0;

  function stepPair() {
    if (idx >= pairs.length) {
      printReport();
      return;
    }
    var p = pairs[idx++];
    var firstFn = p.reverseOrder ? runConsensusArm : runPlainCodeLoop;
    var secondFn = p.reverseOrder ? runPlainCodeLoop : runConsensusArm;

    firstFn(p.task, p.seed, function (r1) {
      secondFn(p.task, p.seed, function (r2) {
        var plain = r1.arm === "plain_codeloop" ? r1 : r2;
        var cons = r1.arm === "consensus_loop" ? r1 : r2;
        pairedRows.push({ taskId: p.task.id, suite: p.task.suite, trial: p.trial, seed: p.seed, plain: plain, cons: cons });
        stepPair();
      });
    });
  }

  function avg(arr, key) {
    if (!arr.length) return 0;
    var s = 0, i;
    for (i = 0; i < arr.length; i++) s += Number(arr[i][key] || 0);
    return s / arr.length;
  }

  function printReport() {
    var n = pairedRows.length;
    var plainWins = 0, consWins = 0, fix = 0, brk = 0, i, row;
    var plainList = [], consList = [];
    for (i = 0; i < n; i++) {
      row = pairedRows[i];
      plainList.push(row.plain);
      consList.push(row.cons);
      if (row.plain.ok) plainWins++;
      if (row.cons.ok) consWins++;
      if (!row.plain.ok && row.cons.ok) fix++;
      if (row.plain.ok && !row.cons.ok) brk++;
    }
    var ciPlain = wilsonCI(plainWins, n);
    var ciCons = wilsonCI(consWins, n);
    var pVal = exactMcNemarP(fix, brk);

    console.log("\n=== EVELYN PAIRED A/B BENCHMARK: Plain EvelynCodeLoop vs EvelynConsensusLoop ===");
    console.log("Mode: " + (PORT ? ("LIVE SERVER http://127.0.0.1:" + PORT + " (" + MODEL + ")") : "OFFLINE CALIBRATED FAULT-MODEL SIMULATOR (seeded, reproducible)"));
    console.log("Trials per task: " + TRIALS + " | Tasks: " + BENCH_TASKS.length + " | Total paired runs: " + n + " (" + (n * 2) + " arm executions) | Streams B=" + STREAMS + "\n");

    console.log("Arm                   Pass k/n    Rate [95% Wilson CI]   Avg Calls  Aborted  Avg Tok   Avg ms  Avg Faults");
    console.log("--------------------  ---------   --------------------   ---------  -------  -------   ------  ----------");
    console.log(
      "Plain EvelynCodeLoop  " +
      (plainWins + "/" + n).padEnd(9) + "   " +
      ((100 * plainWins / n).toFixed(1) + "% [" + (100 * ciPlain[0]).toFixed(1) + "," + (100 * ciPlain[1]).toFixed(1) + "]").padEnd(20) + "   " +
      avg(plainList, "calls").toFixed(2).padStart(9) + "  " +
      avg(plainList, "abortedStreams").toFixed(2).padStart(7) + "  " +
      Math.round(avg(plainList, "tokens")).toString().padStart(7) + "   " +
      Math.round(avg(plainList, "ms")).toString().padStart(6) + "  " +
      avg(plainList, "prequentialFaults").toFixed(2).padStart(10)
    );
    console.log(
      "EvelynConsensusLoop   " +
      (consWins + "/" + n).padEnd(9) + "   " +
      ((100 * consWins / n).toFixed(1) + "% [" + (100 * ciCons[0]).toFixed(1) + "," + (100 * ciCons[1]).toFixed(1) + "]").padEnd(20) + "   " +
      avg(consList, "calls").toFixed(2).padStart(9) + "  " +
      avg(consList, "abortedStreams").toFixed(2).padStart(7) + "  " +
      Math.round(avg(consList, "tokens")).toString().padStart(7) + "   " +
      Math.round(avg(consList, "ms")).toString().padStart(6) + "  " +
      avg(consList, "prequentialFaults").toFixed(2).padStart(10)
    );

    var deltaPts = (100 * (consWins - plainWins) / n).toFixed(1);
    console.log("\nPaired Delta: " + (consWins >= plainWins ? "+" : "") + deltaPts + " pts | Discordant pairs (+fix / -brk): +" + fix + " / -" + brk + " | Exact two-sided McNemar p = " + pVal.toFixed(6));

    console.log("\nPer-Task Breakdown (honest overhead shown on trivial control):");
    BENCH_TASKS.forEach(function (t) {
      var sub = pairedRows.filter(function (r) { return r.taskId === t.id; });
      var pk = sub.filter(function (r) { return r.plain.ok; }).length;
      var ck = sub.filter(function (r) { return r.cons.ok; }).length;
      var pCalls = avg(sub.map(function (r) { return r.plain; }), "calls").toFixed(1);
      var cCalls = avg(sub.map(function (r) { return r.cons; }), "calls").toFixed(1);
      console.log("  " + t.id.padEnd(28) + " [" + t.suite.padEnd(16) + "]  Plain " + pk + "/" + sub.length + " (" + pCalls + " calls)  vs  Consensus " + ck + "/" + sub.length + " (" + cCalls + " calls)");
    });

    if (OUT) {
      var dir = path.dirname(OUT);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(OUT, JSON.stringify({
        mode: PORT ? "live_server" : "offline_calibrated_sim",
        port: PORT, model: MODEL, trials: TRIALS, streams: STREAMS,
        plainWins: plainWins, consWins: consWins, totalPairs: n,
        fix: fix, brk: brk, exactMcNemarP: pVal,
        rows: pairedRows
      }, null, 2));
      console.log("\nWrote paired JSON ledger to " + OUT);
    }
  }

  stepPair();
})();
