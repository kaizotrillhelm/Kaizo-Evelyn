/* evelyn_code_exec_tests.js - Unit and end-to-end tests for Evelyn local code execution.
   Covers:
     - Multi-runtime detection (Node/JS, Python, PowerShell/cmd on Windows)
     - Success paths (JS, Python, PowerShell, cmd), stdin, args, runFile, temp-dir cleanup
     - Syntax & runtime error capture (stdout, stderr, exitCode, error summary)
     - Timeout enforcement & process termination (async + sync, JS + Python)
     - Working directory & workspaceRoot confinement, allowedLanguages, approvalHook, output cap
     - Action/tool parser (<run_code>, <code_exec>, TOOL run_code {...}, fenced run:lang, ignoring plain fences)
     - MCP ISA & CodeModeHub registration
     - Full E2E EvelynInklingAgent loop (success, error->repair->success, timeout->recovery->success)
     - Full E2E EvelynCodeLoop (Python subprocess verify + repair) & Omega ProbeLadder/ActiveCompilerAgent
     - Full E2E evelyn_cli.js (/runtimes, /run, /exec, --exec with mock LLM server)
   Run: node js/test/evelyn_code_exec_tests.js
   Plain ES5, zero external dependencies. */
"use strict";

var fs = require("fs");
var os = require("os");
var path = require("path");
var http = require("http");
var cp = require("child_process");

var JS = path.join(__dirname, "..");
var CE = require(path.join(JS, "evelyn_code_exec.js"));
var E = require(path.join(JS, "evelyn_core.js"));
var S = require(path.join(JS, "evelyn_stream.js"));
var A = require(path.join(JS, "evelyn_inkling_agent.js"));
var CL = require(path.join(JS, "evelyn_inkling_codeloop.js"));
var LLM = require(path.join(JS, "evelyn_llm.js"));
var Omega = require(path.join(JS, "evelyn_omega_core.js"));
var McpIsa = require(path.join(JS, "evelyn_mcp_isa.js"));
var CodeMode = require(path.join(JS, "evelyn_codemode_mcp.js"));

var FENCE = String.fromCharCode(96, 96, 96);
var isWin = process.platform === "win32";
var tests = [];

function test(name, fn) { tests.push({ name: name, fn: fn }); }
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function assertEq(a, b, msg) {
  if (a !== b) throw new Error((msg ? msg + ": " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
}

function makeTempRoot(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), "evl-ce-test-" + tag + "-"));
}

function rmDir(d) {
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

function startMockServer(handler, cb) {
  var srv = http.createServer(function (req, res) {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "mock-evelyn" }] }));
      return;
    }
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      var chunks = [];
      req.on("data", function (d) { chunks.push(d); });
      req.on("end", function () {
        var body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        var reply = handler(body);
        res.end(JSON.stringify({
          choices: [{ message: { content: reply }, finish_reason: "stop" }],
          usage: { prompt_tokens: 40, completion_tokens: Math.max(1, reply.length >> 2) }
        }));
      });
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  srv.listen(0, "127.0.0.1", function () {
    cb(srv, srv.address().port);
  });
}

/* ======================================================================
   1. UNIT TESTS: RUNTIMES, EXECUTION, ERRORS, TIMEOUTS, CWD & CLEANUP
   ====================================================================== */
test("detectRuntimes: detects Node (javascript) and Python on this host", function (done) {
  var rts = CE.detectRuntimes(true);
  assert(rts.javascript && rts.javascript.available === true, "Node javascript runtime must be available");
  assert(rts.python && rts.python.available === true, "Python runtime must be available on this host: " + JSON.stringify(rts.python));
  if (isWin) {
    assert(rts.powershell && rts.powershell.available === true, "PowerShell should be available on Windows");
    assert(rts.cmd && rts.cmd.available === true, "cmd.exe should be available on Windows");
  }
  done();
});

test("JS/Node async & sync execution succeeds and cleans up temp files", function (done) {
  var tmp = makeTempRoot("js-ok");
  var runner = new CE.CodeExecRunner({ tempRoot: tmp, timeoutMs: 5000 });
  var syncRes = runner.runSync({ language: "js", code: "console.log(6 * 7);" });
  try {
    assert(syncRes.ok === true, "sync JS ok: " + JSON.stringify(syncRes));
    assertEq(syncRes.stdout.trim(), "42", "sync stdout");
    assertEq(syncRes.exitCode, 0, "sync exitCode");
    assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after sync run");
  } catch (e) { rmDir(tmp); return done(e); }

  runner.run({ language: "node", code: "console.log('hello ' + (10 + 23));" }, function (err, res) {
    try {
      assert(!err && res.ok === true, "async JS ok: " + JSON.stringify(res));
      assertEq(res.stdout.trim(), "hello 33", "async stdout");
      assertEq(res.exitCode, 0, "async exitCode");
      assert(res.durationMs >= 0, "durationMs present");
      assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after async run");
      rmDir(tmp);
      done();
    } catch (e2) { rmDir(tmp); done(e2); }
  });
});

test("Python async & sync execution succeeds with stdlib & UTF-8 and cleans up temp files", function (done) {
  var tmp = makeTempRoot("py-ok");
  var runner = new CE.CodeExecRunner({ tempRoot: tmp, timeoutMs: 5000 });
  var syncRes = runner.runSync({ language: "python", code: "import math\nprint(math.factorial(6))" });
  try {
    assert(syncRes.ok === true, "sync Python ok: " + JSON.stringify(syncRes));
    assertEq(syncRes.stdout.trim(), "720", "sync Python stdout");
    assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after sync Python");
  } catch (e) { rmDir(tmp); return done(e); }

  runner.run({ language: "py", code: "print(sum(i * i for i in range(1, 6)))" }, function (err, res) {
    try {
      assert(!err && res.ok === true, "async Python ok: " + JSON.stringify(res));
      assertEq(res.stdout.trim(), "55", "async Python stdout");
      assertEq(res.exitCode, 0, "async Python exitCode");
      assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after async Python");
      rmDir(tmp);
      done();
    } catch (e2) { rmDir(tmp); done(e2); }
  });
});

test("Shell runtimes (PowerShell and cmd on Windows) execute cleanly", function (done) {
  if (!isWin) { done(); return; }
  var tmp = makeTempRoot("win-sh");
  var runner = new CE.CodeExecRunner({ tempRoot: tmp, timeoutMs: 8000 });
  var cmdRes = runner.runSync({ language: "cmd", code: "echo CMD_OK_123" });
  try {
    assert(cmdRes.ok === true, "cmd ok: " + JSON.stringify(cmdRes));
    assertEq(cmdRes.stdout.trim(), "CMD_OK_123", "cmd clean stdout without prompt echo");
  } catch (e) { rmDir(tmp); return done(e); }

  runner.run({ language: "powershell", code: "Write-Output ('PS_' + (3 * 9))" }, function (err, psRes) {
    try {
      assert(!err && psRes.ok === true, "powershell ok: " + JSON.stringify(psRes));
      assertEq(psRes.stdout.trim(), "PS_27", "powershell stdout");
      assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after shell runs");
      rmDir(tmp);
      done();
    } catch (e2) { rmDir(tmp); done(e2); }
  });
});

test("Syntax error capture (JS and Python)", function (done) {
  var runner = new CE.CodeExecRunner({ timeoutMs: 5000 });
  var jsRes = runner.runSync({ language: "js", code: "function broken( { return 1;" });
  var pyRes = runner.runSync({ language: "python", code: "def broken(:\n    pass" });
  assert(jsRes.ok === false && jsRes.exitCode !== 0 && !jsRes.timedOut, "JS syntax fail: " + JSON.stringify(jsRes));
  assert(/SyntaxError/i.test(jsRes.stderr) && /SyntaxError/i.test(jsRes.error || ""), "JS SyntaxError captured");
  assert(pyRes.ok === false && pyRes.exitCode !== 0 && !pyRes.timedOut, "Python syntax fail: " + JSON.stringify(pyRes));
  assert(/SyntaxError/i.test(pyRes.stderr) && /SyntaxError/i.test(pyRes.error || ""), "Python SyntaxError captured");
  done();
});

test("Runtime error capture (JS ReferenceError and Python ZeroDivisionError)", function (done) {
  var runner = new CE.CodeExecRunner({ timeoutMs: 5000 });
  runner.run({ language: "js", code: "console.log('before'); console.log(nonExistentSymbol + 1);" }, function (err, jsRes) {
    try {
      assert(!err && jsRes.ok === false && jsRes.exitCode !== 0, "JS runtime fail");
      assert(/before/.test(jsRes.stdout), "partial stdout captured before crash");
      assert(/ReferenceError/i.test(jsRes.stderr), "ReferenceError in stderr");
    } catch (e) { return done(e); }

    runner.run({ language: "python", code: "print('step1')\nx = 1 / 0" }, function (err2, pyRes) {
      try {
        assert(!err2 && pyRes.ok === false && pyRes.exitCode !== 0, "Python runtime fail");
        assert(/step1/.test(pyRes.stdout), "Python partial stdout captured (unbuffered)");
        assert(/ZeroDivisionError/i.test(pyRes.stderr), "ZeroDivisionError in stderr");
        done();
      } catch (e2) { done(e2); }
    });
  });
});

test("Timeout handling kills runaway JS and Python processes cleanly and removes temp dirs", function (done) {
  var tmp = makeTempRoot("timeout");
  var runner = new CE.CodeExecRunner({ tempRoot: tmp, timeoutMs: 400 });

  var tSync0 = Date.now();
  var syncRes = runner.runSync({ language: "js", code: "while (true) {}" });
  var syncMs = Date.now() - tSync0;
  try {
    assert(syncRes.ok === false && syncRes.timedOut === true, "sync timeout: " + JSON.stringify(syncRes));
    assert(syncMs < 4000, "sync timeout returned promptly (" + syncMs + " ms)");
    assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after sync timeout");
  } catch (e) { rmDir(tmp); return done(e); }

  var tAsync0 = Date.now();
  runner.run({ language: "python", code: "import time\ntime.sleep(30)", timeoutMs: 350 }, function (err, pyRes) {
    var asyncMs = Date.now() - tAsync0;
    try {
      assert(!err && pyRes.ok === false && pyRes.timedOut === true, "async Python timeout: " + JSON.stringify(pyRes));
      assert(/timed out/i.test(pyRes.error || ""), "timeout error summary");
      assert(asyncMs < 4500, "async Python timeout returned promptly (" + asyncMs + " ms)");
      assertEq(fs.readdirSync(tmp).length, 0, "tempRoot clean after async timeout");
      rmDir(tmp);
      done();
    } catch (e2) { rmDir(tmp); done(e2); }
  });
});

test("Working directory, workspaceRoot confinement, stdin, runFile, args & output byte cap", function (done) {
  var ws = makeTempRoot("ws");
  var sub = path.join(ws, "project");
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, "marker.txt"), "ATLANTIS_OK", "utf8");
  var pyFile = path.join(sub, "echo_args.py");
  fs.writeFileSync(pyFile, "import sys\nprint(open('marker.txt').read().strip(), sys.argv[1], sys.stdin.read().strip())\n", "utf8");

  var runner = new CE.CodeExecRunner({ workspaceRoot: ws, cwd: sub, timeoutMs: 5000, maxOutputBytes: 512 });

  /* Valid runFile inside workspaceRoot */
  runner.runFile(pyFile, { args: ["ARG1"], stdin: "STDIN_VAL" }, function (err, rFile) {
    try {
      assert(!err && rFile.ok === true, "runFile ok: " + JSON.stringify(rFile));
      assertEq(rFile.stdout.trim(), "ATLANTIS_OK ARG1 STDIN_VAL", "cwd + args + stdin");

      /* Reject traversal outside workspaceRoot */
      var badCwd = runner.runSync({ language: "js", code: "console.log(1)", cwd: os.tmpdir() });
      assert(badCwd.ok === false && /outside workspaceRoot/i.test(badCwd.error || ""), "workspaceRoot blocks outside cwd: " + JSON.stringify(badCwd));

      /* Output truncation cap */
      var bigOut = runner.runSync({ language: "js", code: "console.log('A'.repeat(4000));" });
      assert(bigOut.ok === true && bigOut.stdoutTruncated === true && bigOut.stdout.length <= 512, "output capped cleanly: " + bigOut.stdout.length);

      rmDir(ws);
      done();
    } catch (e) { rmDir(ws); done(e); }
  });
});

test("Policy controls: allowedLanguages and approvalHook gate execution", function (done) {
  var runner = new CE.CodeExecRunner({
    allowedLanguages: ["javascript"],
    approvalHook: function (req) {
      if (req.code && req.code.indexOf("FORBIDDEN") >= 0) return "blocked by policy";
      return true;
    }
  });
  var blockedLang = runner.runSync({ language: "python", code: "print(1)" });
  assert(blockedLang.ok === false && /not allowed/i.test(blockedLang.error || ""), "disallowed language blocked");
  var blockedHook = runner.runSync({ language: "js", code: "console.log('FORBIDDEN')" });
  assert(blockedHook.ok === false && /blocked by policy/i.test(blockedHook.error || ""), "approvalHook blocked");
  var allowed = runner.runSync({ language: "js", code: "console.log('ALLOWED')" });
  assert(allowed.ok === true && allowed.stdout.trim() === "ALLOWED", "allowed execution passed");
  done();
});

test("Tool/Action parser recognizes tag, TOOL opcode, run fence, tool fence and ignores plain display fences", function (done) {
  var sample = [
    "Here is an example you do not run:",
    FENCE + "js",
    "console.log('display only');",
    FENCE,
    "Now run Python:",
    "<run_code lang=\"python\" timeout=\"2500\">\nprint(1 + 2)\n</run_code>",
    "And run JS via opcode:",
    "TOOL run_code {\"language\":\"js\",\"code\":\"console.log(3 + 4)\"}",
    "And run via explicit fence:",
    FENCE + "run:py",
    "print(5 + 6)",
    FENCE,
    "And via tool fence:",
    FENCE + "tool",
    "{\"tool\":\"run_code\",\"language\":\"js\",\"code\":\"console.log(7 + 8)\"}",
    FENCE
  ].join("\n");

  var reqs = CE.parseCodeExecRequests(sample);
  assertEq(reqs.length, 4, "should parse exactly 4 execution requests (ignoring plain js fence)");
  assertEq(reqs[0].language, "python", "req 0 lang");
  assertEq(reqs[0].timeoutMs, 2500, "req 0 timeout");
  assertEq(reqs[0].code, "print(1 + 2)", "req 0 code");
  assertEq(reqs[1].language, "javascript", "req 1 lang");
  assertEq(reqs[1].code, "console.log(3 + 4)", "req 1 code");
  assertEq(reqs[2].language, "python", "req 2 lang");
  assertEq(reqs[2].code, "print(5 + 6)", "req 2 code");
  assertEq(reqs[3].language, "javascript", "req 3 lang");
  assertEq(reqs[3].code, "console.log(7 + 8)", "req 3 code");

  var formatted = CE.formatExecResult({ language: "python", ok: true, exitCode: 0, timedOut: false, durationMs: 12, stdout: "3\n", stderr: "" });
  assert(/<code_exec_result/.test(formatted) && /exit_code="0"/.test(formatted) && /stdout:\n3/.test(formatted), "formatted block");
  done();
});

test("MCP ISA and CodeModeHub integration registers and invokes run_code", function (done) {
  var isa = new McpIsa.McpIsaTable();
  var hub = new CodeMode.CodeModeHub();
  CE.registerWithMcp({ isa: isa, codeMode: hub, readOnly: false, requiresApproval: true });
  assert(!!isa.byName.run_code, "run_code compiled into McpIsaTable");
  var hits = hub.search("execute code python", 3);
  assert(hits.length >= 1 && hits[0].name === "run_code", "CodeModeHub finds run_code");

  /* Blocked without allowWrites / approval */
  hub.execute("return api.call('run_code', { language: 'js', code: 'console.log(99)' });", function (err, rDenied) {
    try {
      assert(!err && rDenied.ok === false && /Blocked write/i.test(rDenied.error || ""), "requires approval by default");
    } catch (e) { return done(e); }
    /* Allowed when allowWrites: true */
    hub.execute("var r = api.call('run_code', { language: 'js', code: 'console.log(99)' }); return r.stdout.trim();", { allowWrites: true }, function (err2, rOk) {
      try {
        assert(!err2 && rOk.ok === true && rOk.result === "99", "CodeModeHub ran real code: " + JSON.stringify(rOk));
        done();
      } catch (e2) { done(e2); }
    });
  });
});

/* ======================================================================
   2. E2E AGENT LOOP TESTS (MOCK OPENAI SERVER + REAL SUBPROCESS EXECUTION)
   ====================================================================== */
test("E2E EvelynInklingAgent: success path + grounded shelf number verification accepts code output", function (done) {
  var seenMsgs = [];
  startMockServer(function (body) {
    seenMsgs.push(body.messages);
    var last = body.messages[body.messages.length - 1].content;
    if (last.indexOf("<code_exec_result") < 0) {
      return "Let me compute that with Python:\n<run_code lang=\"python\">print(17 * 19)</run_code>";
    }
    var m = /stdout:\s*(\d+)/.exec(last);
    return "Brindlewick has 17 bells [library#0], and 17 times 19 is " + (m ? m[1] : "?") + ".";
  }, function (srv, port) {
    var st = new S.OffsetShelfStore();
    st.buildFromRecords([{ shelf: "library", topic: "Brindlewick bells", fullText: "The harbour tower of Brindlewick has 17 bells." }]);
    var pm = new E.ProfileManager("ce_e2e_ok"); pm.reset();
    var client = new A.InklingClient({ port: port, model: "mock-evelyn" });
    var agent = new A.EvelynInklingAgent(st, pm, client, { codeExec: { timeoutMs: 5000 } });

    agent.ask("How many bells are in Brindlewick times 19?", function (err, r) {
      srv.close();
      try {
        assert(!err, String(err));
        assert(r.verified === true, "grounded answer with code-computed number must be verified: " + JSON.stringify(r));
        assert(r.answer.indexOf("323") >= 0, "final answer carries real Python output 323: " + r.answer);
        assertEq(r.executions.length, 1, "exactly 1 code execution");
        assertEq(r.executions[0].result.language, "python", "ran python");
        assertEq(r.executions[0].result.stdout.trim(), "323", "real stdout 323");
        assert(/Local code execution tool available/.test(seenMsgs[0][0].content), "system prompt includes tool instructions");
        assert(seenMsgs.length === 2, "2 LLM turns (request -> verified answer)");
        done();
      } catch (e) { done(e); }
    });
  });
});

test("E2E EvelynInklingAgent: captures runtime error, feeds stderr back, self-repairs and succeeds", function (done) {
  var turn = 0;
  startMockServer(function (body) {
    turn++;
    var last = body.messages[body.messages.length - 1].content;
    if (turn === 1) {
      return "<run_code lang=\"js\">console.log(undeclaredValue + 1);</run_code>";
    }
    if (turn === 2) {
      /* Must have received ReferenceError back in context! */
      if (last.indexOf("ReferenceError") < 0 || last.indexOf("ok=\"false\"") < 0) {
        return "ERROR: missing error feedback in context";
      }
      return "Fixing the undefined variable:\nTOOL run_code {\"language\":\"js\",\"code\":\"var undeclaredValue = 41; console.log(undeclaredValue + 1);\"}";
    }
    var m = /stdout:\s*(\d+)/.exec(last);
    return "Fixed and verified: result is " + (m ? m[1] : "MISSING") + ".";
  }, function (srv, port) {
    var st = new S.OffsetShelfStore(); st.buildFromRecords([]);
    var pm = new E.ProfileManager("ce_e2e_err"); pm.reset();
    var client = new A.InklingClient({ port: port, model: "mock-evelyn" });
    var agent = new A.EvelynInklingAgent(st, pm, client, { codeExec: { timeoutMs: 5000 } });

    agent.ask("Compute the repaired value in JavaScript", function (err, r) {
      srv.close();
      try {
        assert(!err, String(err));
        assert(r.verified === true, "verified after self-repair: " + JSON.stringify(r));
        assertEq(r.executions.length, 2, "2 executions (fail then pass)");
        assert(r.executions[0].result.ok === false, "first run failed");
        assert(/ReferenceError/.test(r.executions[0].result.stderr), "first run captured ReferenceError");
        assert(r.executions[1].result.ok === true && r.executions[1].result.stdout.trim() === "42", "second run succeeded with 42");
        assert(r.answer.indexOf("42") >= 0, "final answer reports 42: " + r.answer);
        done();
      } catch (e) { done(e); }
    });
  });
});

test("E2E EvelynInklingAgent: captures timeout, feeds timeout back, recovers with fast code", function (done) {
  var turn = 0;
  startMockServer(function (body) {
    turn++;
    var last = body.messages[body.messages.length - 1].content;
    if (turn === 1) {
      return "<run_code lang=\"js\" timeout=\"300\">while (true) {}</run_code>";
    }
    if (turn === 2) {
      if (last.indexOf("timed_out=\"true\"") < 0) return "ERROR: missing timeout flag";
      return "<run_code lang=\"js\">console.log('FAST_99');</run_code>";
    }
    var m = /stdout:\s*(FAST_\d+)/.exec(last);
    return "Recovered after timeout: " + (m ? m[1] : "MISSING");
  }, function (srv, port) {
    var st = new S.OffsetShelfStore(); st.buildFromRecords([]);
    var pm = new E.ProfileManager("ce_e2e_to"); pm.reset();
    var client = new A.InklingClient({ port: port, model: "mock-evelyn" });
    var agent = new A.EvelynInklingAgent(st, pm, client, { codeExec: { timeoutMs: 5000 } });

    agent.ask("Run a quick computation", function (err, r) {
      srv.close();
      try {
        assert(!err, String(err));
        assert(r.verified === true, "verified after timeout recovery: " + JSON.stringify(r));
        assertEq(r.executions.length, 2, "2 executions");
        assert(r.executions[0].result.timedOut === true, "first run timed out");
        assert(r.executions[1].result.ok === true && r.executions[1].result.stdout.trim() === "FAST_99", "second run succeeded");
        assert(r.answer.indexOf("FAST_99") >= 0, "final answer reports FAST_99");
        done();
      } catch (e) { done(e); }
    });
  });
});

/* ======================================================================
   3. E2E CODELOOP + OMEGA + CLI INTEGRATION
   ====================================================================== */
test("E2E EvelynCodeLoop + Omega ProbeLadder with real Python subprocess verification & repair", function (done) {
  var turn = 0;
  startMockServer(function (body) {
    turn++;
    var last = body.messages[body.messages.length - 1].content;
    if (turn === 1) {
      return FENCE + "python\nprint(1 / 0)\n" + FENCE;
    }
    assert(/ZeroDivisionError/i.test(last), "repair prompt carries Python ZeroDivisionError: " + last);
    return FENCE + "python\nimport math\nprint(math.factorial(5))\n" + FENCE;
  }, function (srv, port) {
    var client = new A.InklingClient({ port: port, model: "mock-evelyn" });
    var loop = new CL.EvelynCodeLoop({
      client: client,
      codeExec: { language: "python", expectStdout: "120", timeoutMs: 15000 },
      maxRepairs: 2
    });
    loop.run("Write Python code that prints 5 factorial", function (err, r) {
      srv.close();
      try {
        assert(!err, String(err));
        assert(r.ok === true, "CodeLoop passed after Python repair: " + JSON.stringify(r.history));
        assertEq(r.calls, 2, "2 calls (broken -> repaired)");
        assert(r.execResult && r.execResult.stdout.trim() === "120", "execResult stdout 120");

        /* Omega ProbeLadder + ActiveCompilerAgent check */
        var pl = new Omega.ProbeLadder();
        pl.addCodeExecProbe(new CE.CodeExecRunner({ timeoutMs: 15000 }), { language: "python", expectStdout: "7" });
        assert(pl.run("print(3 + 4)").ok === true, "ProbeLadder code_exec passes valid Python");
        assert(pl.run("print(1 / 0)").ok === false, "ProbeLadder code_exec fails broken Python");

        var omegaAct = new Omega.ActiveCompilerAgent({ actions: ["code_exec", "escalate_llm"] });
        assertEq(omegaAct.choose({ canExecCode: true, structuralErrors: 1 }).action, "code_exec", "ActiveCompilerAgent picks code_exec when enabled");
        assertEq(omegaAct.choose({ canExecCode: false, structuralErrors: 1 }).action, "escalate_llm", "ActiveCompilerAgent skips code_exec when disabled");
        done();
      } catch (e) { done(e); }
    });
  });
});

test("E2E evelyn_llm.js + evelyn_cli.js: /runtimes, /run js, /run python, /exec & --exec agent loop", function (done) {
  var turn = 0;
  startMockServer(function (body) {
    turn++;
    var last = body.messages[body.messages.length - 1].content;
    if (last.indexOf("<code_exec_result") < 0) {
      return "<run_code lang=\"python\">print(2 ** 12)</run_code>";
    }
    var m = /stdout:\s*(\d+)/.exec(last);
    return "2 to the 12th power is " + (m ? m[1] : "?") + ".";
  }, function (srv, port) {
    var data = makeTempRoot("cli-data");
    var input = [
      "/runtimes",
      "/run js console.log(6 * 7)",
      "/run python print(2 ** 10)",
      "/run js throw new Error('cli_err_test')",
      "/exec",
      "/agent Compute 2 to the 12th power",
      "/quit"
    ].join("\n") + "\n";
    var child = cp.spawn(process.execPath, [
      path.join(JS, "evelyn_cli.js"),
      "--data", data,
      "--llm", "http://127.0.0.1:" + port,
      "--llm-model", "mock-evelyn",
      "--exec"
    ], { stdio: ["pipe", "pipe", "pipe"] });
    var outChunks = [], errChunks = [], finishedCli = false;
    var killTimer = setTimeout(function () {
      if (!finishedCli) { try { child.kill(); } catch (eK) { /* ignore */ } }
    }, 30000);
    child.stdout.on("data", function (d) { outChunks.push(d); });
    child.stderr.on("data", function (d) { errChunks.push(d); });
    child.on("close", function (code) {
      if (finishedCli) return;
      finishedCli = true;
      clearTimeout(killTimer);
      srv.close();
      rmDir(data);
      var out = Buffer.concat(outChunks).toString("utf8");
      var errTxt = Buffer.concat(errChunks).toString("utf8");
      try {
        assertEq(code, 0, "CLI exit 0; stderr=" + errTxt);
        assert(/javascript: OK/.test(out) && /python: OK/.test(out), "/runtimes lists JS & Python: " + out.slice(0, 500));
        assert(/42/.test(out) && /\[run:javascript \| ok=true \| exit=0/.test(out), "/run js succeeded");
        assert(/1024/.test(out) && /\[run:python \| ok=true \| exit=0/.test(out), "/run python succeeded");
        assert(/cli_err_test/.test(out) && /\[run:javascript \| ok=false/.test(out), "/run error captured");
        assert(/Agent code execution: on/.test(out), "/exec status shows on");
        assert(/4096/.test(out) && /exec: 1 run\(s\)/.test(out), "--exec /agent loop executed Python and reported 4096");
        done();
      } catch (e) { done(new Error(e.message + "\n---CLI STDOUT---\n" + out.slice(-1200))); }
    });
    child.stdin.end(input, "utf8");
  });
});

/* Runner */
(function runAll() {
  var passed = 0, failed = 0, idx = 0;
  (function next() {
    if (idx >= tests.length) {
      console.log("\n=== EVELYN CODE EXEC SUITE: " + passed + " passed, " + failed + " failed ===");
      process.exit(failed ? 1 : 0);
    }
    var cur = tests[idx++], fin = false;
    function done(err) {
      if (fin) return; fin = true;
      if (err) {
        failed++;
        console.log("[FAIL] " + cur.name + "\n       " + (err.stack || err));
      } else {
        passed++;
        console.log("[PASS] " + cur.name);
      }
      setTimeout(next, 0);
    }
    try { cur.fn(done); } catch (e) { done(e); }
  })();
})();
