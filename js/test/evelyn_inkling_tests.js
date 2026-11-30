/* evelyn_inkling_tests.js - the Inkling agent, the KV21 cascade and the llama-server driver, against a mock server.
   node js/test/evelyn_inkling_tests.js
   No model and no GPU: the "server" is a small http server in this file that plays the part of llama-server
   (/v1/chat/completions, /completion with server-sent events, /slots). The live run against the real Inkling GGUF is
   js/test/evelyn_inkling_live.js. Plain ES5 in the tests too. */
(function () {
  "use strict";

  var http = require("http");
  var fs = require("fs");
  var path = require("path");
  var E = require("../evelyn_core.js");
  var S = require("../evelyn_stream.js");
  var A = require("../evelyn_inkling_agent.js");
  var C = require("../evelyn_cascade.js");
  var G = require("../evelyn_gguf_driver.js");

  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function assert(cond, msg) { if (!cond) throw new Error(msg || "Assertion failed"); }
  function assertEq(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + " - " : "") + "expected " + JSON.stringify(b) + ", got " + JSON.stringify(a));
  }
  function has(s, part, msg) { assert(String(s).indexOf(part) >= 0, (msg || "text") + " should contain " + JSON.stringify(part) + ", got " + JSON.stringify(String(s).slice(0, 200))); }

  /* ----------------------------------------------------------------------
     A deterministic TNY2 file (random weights: the letters mean nothing, the mechanics are real)
     ---------------------------------------------------------------------- */
  function rngOf(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeTny2(D, L, H, HID, seed) {
    var VOCAB = 97, CTX = 128;
    function tb(r, c) { return r * (4 + c); }
    var total = 12 + tb(VOCAB, D) + tb(CTX, D) + L * (D * 4 + 4 * tb(D, D) + D * 4 + tb(HID, D) + tb(D, HID)) + D * 4;
    var buf = new ArrayBuffer(total), v = new DataView(buf), rng = rngOf(seed || 42), off = 12;
    v.setUint8(0, 84); v.setUint8(1, 78); v.setUint8(2, 89); v.setUint8(3, 50);
    v.setUint16(4, D, true); v.setUint16(6, L, true); v.setUint16(8, H, true); v.setUint16(10, HID, true);
    function wt(rows, cols, sc) {
      for (var r = 0; r < rows; r++) {
        v.setFloat32(off, sc, true); off += 4;
        for (var c = 0; c < cols; c++) v.setInt8(off++, Math.floor((rng() * 2 - 1) * 45));
      }
    }
    function wg(n) { for (var i = 0; i < n; i++) { v.setFloat32(off, 1.0, true); off += 4; } }
    wt(VOCAB, D, 0.025); wt(CTX, D, 0.025);
    for (var l = 0; l < L; l++) { wg(D); wt(D, D, 0.025); wt(D, D, 0.025); wt(D, D, 0.025); wt(D, D, 0.025); wg(D); wt(HID, D, 0.025); wt(D, HID, 0.025); }
    wg(D);
    assertEq(off, total, "makeTny2 size mismatch");
    return buf;
  }
  function loadedModel(seed) {
    var m = new E.Tiny2Model();
    m.loadFromArrayBuffer(makeTny2(24, 2, 2, 48, seed || 101));
    return m;
  }

  /* ----------------------------------------------------------------------
     The mock server
     ---------------------------------------------------------------------- */
  function startMock(setup, cb) {
    var m = {
      bodies: [], paths: [], closed: 0, sent: 0, chatReplies: [], status: 200,
      sse: null, endless: null, delayMs: 0
    };
    if (setup) setup(m);
    var server = http.createServer(function (req, res) {
      var chunks = [];
      req.on("data", function (d) { chunks.push(d); });
      req.on("end", function () {
        var raw = Buffer.concat(chunks).toString("utf8"), body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch (e) { body = null; }
        m.paths.push(req.url);
        m.bodies.push(body);
        if (m.status >= 400) {
          res.writeHead(m.status, { "Content-Type": "application/json" });
          res.end(m.errorBody || JSON.stringify({ error: { message: "mock failure " + m.status } }));
          return;
        }
        if (req.url === "/metrics" || (req.url && req.url.indexOf("/metrics") === 0)) {
          res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4" });
          res.end(m.metricsText || [
            "# HELP llamacpp:engine_memory_budget_applied_bytes Applied budget",
            "# TYPE llamacpp:engine_memory_budget_applied_bytes gauge",
            "llamacpp:engine_memory_budget_applied_bytes 10485760",
            "llamacpp:engine_memory_budget_used_bytes 2048000",
            "llamacpp:engine_memory_budget_high_water_bytes 4096000",
            "llamacpp:engine_memory_expert_logical_read_bytes 1000",
            "llamacpp:engine_memory_expert_cache_misses 3",
            "llamacpp:engine_memory_policy_mode 2",
            "llamacpp:engine_memory_pressure_level 1"
          ].join("\n") + "\n");
          return;
        }
        if (req.url.indexOf("/slots/") === 0) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id_slot: 0, filename: body && body.filename, ok: true }));
          return;
        }
        if (req.url === "/v1/chat/completions" && !(body && body.stream)) {
          var reply = m.chatReplies.length > 1 ? m.chatReplies.shift() : m.chatReplies[0];
          if (typeof reply === "function") reply = reply(body);
          if (reply && reply.raw !== undefined) { res.writeHead(200, { "Content-Type": "text/plain" }); res.end(reply.raw); return; }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply && reply.content !== undefined ? reply.content : reply, reasoning_content: "thinking" }, finish_reason: "stop" }], usage: { completion_tokens: 123, prompt_tokens: 50 } }));
          return;
        }
        /* streams: /completion and /v1/chat/completions with stream:true */
        var chat = req.url === "/v1/chat/completions";
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.on("close", function () { m.closed++; });
        function frame(text, kind) {
          var ev = chat ? { choices: [{ delta: kind === "think" ? { reasoning_content: text } : { content: text } }] } : { content: text, stop: false };
          return "data: " + JSON.stringify(ev) + "\n\n";
        }
        if (m.endless) {
          var timer = setInterval(function () {
            if (res.destroyed || res.writableEnded) { clearInterval(timer); return; }
            res.write(frame(m.endless)); m.sent++;
          }, 1);
          res.on("close", function () { clearInterval(timer); });
          return;
        }
        if (m.rawFrames) { m.rawFrames.forEach(function (f) { res.write("data: " + JSON.stringify(f) + "\n\n"); }); res.end(); return; }
        var list = m.sse || [], i = 0;
        (function pump() {
          if (i >= list.length) { res.write("data: [DONE]\n\n"); res.end(); return; }
          var item = list[i++];
          res.write(frame(typeof item === "string" ? item : item.text, typeof item === "string" ? "text" : item.kind)); m.sent++;
          setTimeout(pump, m.delayMs);
        })();
      });
    });
    server.listen(0, "127.0.0.1", function () {
      m.port = server.address().port;
      m.close = function (fin) { server.close(function () { fin && fin(); }); if (server.closeAllConnections) server.closeAllConnections(); };
      cb(m);
    });
  }
  function withMock(setup, fn, done) {
    startMock(setup, function (m) {
      var fin = false;
      function end(err) { if (fin) return; fin = true; m.close(function () { done(err); }); }
      try { fn(m, end); } catch (e) { end(e); }
    });
  }
  function guard(end, f) { return function () { try { f.apply(null, arguments); } catch (e) { end(e); } }; }

  /* shelves for the agent tests */
  function makeStore() {
    var store = new S.OffsetShelfStore();
    store.buildFromRecords([
      { shelf: "caldera", topic: "Frostgate", fullText: "Frostgate sits at mile 53 along the Grand Road on the Snowline band (17,000 ft). The heating stack burns 12 tonnes a week." },
      { shelf: "health", topic: "Oral rehydration", fullText: "Mix 6 level teaspoons of sugar and half a teaspoon of salt into 1 litre of clean water." },
      { shelf: "bonetown", topic: "Gondola", fullText: "The last gondola car up leaves at 5:07 PM and arrives at 5:21 PM." }
    ]);
    return store;
  }
  function makePm() { var pm = new E.ProfileManager("evelyn_test_inkling"); pm.reset(); return pm; }

  /* ======================================================================
     THE AGENT
     ====================================================================== */
  test("number check: whole numbers only, with the question's numbers allowed", function (done) {
    var hits = [{ fullText: "Cost is 1000 coins and 2.5 kg" }];
    assertEq(A.verifyNumbersAgainstHits("It costs 100 coins.", hits).join(","), "100", "100 is not 1000");
    assertEq(A.verifyNumbersAgainstHits("It costs 1000 coins and 2.5 kg.", hits).length, 0, "the sources' numbers pass");
    assertEq(A.verifyNumbersAgainstHits("It costs 1,000 coins.", hits).length, 0, "1,000 is 1000");
    assertEq(A.verifyNumbersAgainstHits("2.5 kg and 25 kg", hits).join(","), "25", "25 is not 2.5");
    assertEq(A.verifyNumbersAgainstHits("Per [caldera#17] it is 1000.", hits).length, 0, "a citation id is not a number of the text");
    assertEq(A.verifyNumbersAgainstHits("1. Boil water\n2. Add salt\n3) Stir", hits).length, 0, "list markers are not numbers of the text");
    assertEq(A.verifyNumbersAgainstHits("You asked about 15 coins; the answer is 1000.", hits, "is 15 a lot?").length, 0, "the question's numbers pass");
    assertEq(A.verifyNumbersAgainstHits("12 and 12 and 99", hits).join(","), "12,99", "each bad number is listed once");
    done();
  });

  test("agent fast path: a sum is answered by CodeSandbox with no server call", function (done) {
    withMock(function (m) { m.chatReplies = ["never used"]; }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("what is 18*4?", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(r.answer, "18 * 4 = 72"); assertEq(r.inklingCalled, false); assertEq(r.verified, true);
        has(r.path, "0 LLM tokens");
        agent.ask("7 % 3", guard(end, function (err2, r2) {
          assertEq(r2.answer, "7 % 3 = 1");
          assertEq(m.bodies.length, 0, "the server must not have been called");
          end();
        }));
      }));
    }, done);
  });

  test("agent fast path: a division by 0 is not answered locally (CodeSandbox would say 0)", function (done) {
    withMock(function (m) { m.chatReplies = ["Division by zero is undefined."]; }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("what is 7 / 0", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(r.inklingCalled, true, "sent on to the model");
        assertEq(m.bodies.length, 1);
        end();
      }));
    }, done);
  });

  test("agent: grounded answer, low effort, constant system prefix, CRC-checked excerpts in the prompt", function (done) {
    withMock(function (m) {
      m.chatReplies = ["Frostgate is at mile 53 on the Grand Road, 17,000 ft up [caldera#0]."];
    }, function (m, end) {
      var client = new A.InklingClient({ port: m.port });
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), client);
      agent.ask("Where is Frostgate?", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(r.verified, true); assertEq(r.hits >= 1, true); has(r.path, "Evelyn RAG + Inkling (low)");
        var b = m.bodies[0];
        assertEq(b.reasoning_effort, "low");
        assertEq(b.messages[0].role, "system");
        has(b.messages[1].content, "[caldera#0 | Frostgate]", "excerpt header");
        has(b.messages[1].content, "mile 53", "excerpt text");
        has(b.messages[1].content, "Learner mode: M", "learner mode");
        agent.ask("What does the gondola do?", guard(end, function (err2) {
          assert(!err2, String(err2));
          assertEq(m.bodies[1].messages[0].content, b.messages[0].content, "the system prefix is the same every turn (prefix cache)");
          end();
        }));
      }));
    }, done);
  });

  test("agent: a number that is in no excerpt sends one repair request with the list", function (done) {
    withMock(function (m) {
      m.chatReplies = ["Frostgate is at mile 530 on the Grand Road.", "Frostgate is at mile 53 on the Grand Road [caldera#0]."];
    }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("Where is Frostgate?", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(m.bodies.length, 2, "one draft, one repair");
        var msgs = m.bodies[1].messages;
        assertEq(msgs.length, 4); assertEq(msgs[2].role, "assistant"); assertEq(msgs[2].content, "Frostgate is at mile 530 on the Grand Road.");
        has(msgs[3].content, "number(s) [530]");
        assertEq(m.bodies[1].reasoning_effort, "low");
        has(r.path, "self-corrected"); has(r.answer, "mile 53 "); assertEq(r.badNumbers.join(","), "530");
        end();
      }));
    }, done);
  });

  test("agent: a repair that is still wrong returns the shelf text, never the made-up number", function (done) {
    withMock(function (m) {
      m.chatReplies = ["The stack burns 120 tonnes.", "Well, it burns 121 tonnes."];
    }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("How much does the Frostgate heating stack burn?", guard(end, function (err, r) {
        assert(!err, String(err));
        has(r.path, "Clamped"); has(r.answer, "12 tonnes a week"); assert(r.answer.indexOf("121") < 0 && r.answer.indexOf("120") < 0);
        assertEq(r.stillBad.join(","), "121");
        end();
      }));
    }, done);
  });

  test("agent: a failed repair call also returns the shelf text", function (done) {
    var n = 0;
    withMock(function (m) {
      m.chatReplies = [function () { n++; return n === 1 ? "It burns 77 tonnes." : { raw: "<html>gateway</html>" }; }];
    }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("How much does the Frostgate heating stack burn?", guard(end, function (err, r) {
        assert(!err, String(err)); has(r.path, "Clamped"); has(r.answer, "12 tonnes");
        end();
      }));
    }, done);
  });

  test("agent: no excerpt means medium effort and an answer marked ungrounded", function (done) {
    withMock(function (m) { m.chatReplies = ["A tapir is a mammal."]; }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("tell me about tapirs", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(m.bodies[0].reasoning_effort, "medium"); assertEq(r.verified, false); has(r.path, "ungrounded");
        has(m.bodies[0].messages[1].content, "No local excerpts found.");
        end();
      }));
    }, done);
  });

  test("agent: a damaged shelf blob is reported as an error, not read", function (done) {
    withMock(function (m) { m.chatReplies = ["unused"]; }, function (m, end) {
      var store = makeStore();
      store.blob[store.entries[0].offset + 2] ^= 1;
      var agent = new A.EvelynInklingAgent(store, makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("Where is Frostgate?", guard(end, function (err) {
        assert(err && String(err).indexOf("CRC32") >= 0, "expected a CRC32 error");
        assertEq(m.bodies.length, 0, "the model must not be asked with damaged text");
        end();
      }));
    }, done);
  });

  test("client: HTTP errors, non-JSON, empty answers and a closed port are errors, each reported once", function (done) {
    var results = [];
    function one(setup, label, next) {
      withMock(setup, function (m, end) {
        var calls = 0, client = new A.InklingClient({ port: m.port });
        client.chat([{ role: "user", content: "hi" }], "low", guard(end, function (err, text) {
          calls++; results.push({ label: label, err: err, text: text });
          setTimeout(function () { assertEq(calls, 1, label + ": callback count"); end(); }, 30);
        }));
      }, function (e) { if (e) return done(e); next(); });
    }
    one(function (m) { m.status = 500; }, "http 500", function () {
      one(function (m) { m.chatReplies = [{ raw: "not json" }]; }, "not json", function () {
        one(function (m) { m.chatReplies = [""]; }, "empty", function () {
          one(function (m) { m.chatReplies = [{ content: "  \n" }]; }, "blank", function () {
            var c = new A.InklingClient({ port: 1 });   /* nothing listens on port 1 */
            var calls = 0;
            c.chat([{ role: "user", content: "hi" }], "low", function (err) {
              calls++; results.push({ label: "refused", err: err });
              setTimeout(function () {
                try {
                  assertEq(calls, 1, "refused: callback count");
                  var want = { "http 500": "mock failure", "not json": "not JSON", "empty": "no answer text", "blank": "no answer text" }, i;
                  for (i = 0; i < results.length - 1; i++) { assert(results[i].err, results[i].label + " should be an error"); has(results[i].err.message, want[results[i].label], results[i].label); }
                  assert(results[results.length - 1].err, "a closed port is an error");
                  done();
                } catch (e) { done(e); }
              }, 30);
            });
          });
        });
      });
    });
  });

  test("client: effort goes out as sent (a word or a number), extra fields are added, the host is this machine", function (done) {
    withMock(function (m) { m.chatReplies = ["ok", "ok"]; }, function (m, end) {
      var c = new A.InklingClient({ port: m.port, extra: { chat_template_kwargs: { enable_thinking: false } }, maxTokens: 99, temperature: 0.7 });
      assertEq(c.host, "127.0.0.1");
      c.chat([{ role: "user", content: "x" }], 0.35, guard(end, function (err) {
        assert(!err, String(err));
        var b = m.bodies[0];
        assertEq(b.reasoning_effort, undefined, "a number is not sent in the top-level field (the server would ignore it)");
        assertEq(b.chat_template_kwargs.reasoning_effort, 0.35, "a number goes in chat_template_kwargs"); assertEq(b.max_tokens, 99); assertEq(b.temperature, 0.7);
        assertEq(b.chat_template_kwargs.enable_thinking, false, "the caller's own kwargs are kept");
        c.chat([{ role: "user", content: "x" }], undefined, guard(end, function (err2) {
          assert(!err2); assertEq(m.bodies[1].reasoning_effort, "low", "no effort given means low");
          end();
        }));
      }));
    }, done);
  });

  /* ======================================================================
     THE CASCADE
     ====================================================================== */
  test("thinkWithMargin: the text is the greedy text of the core, the margin is the best score minus the second", function (done) {
    var a = loadedModel(7), b = loadedModel(7), q = "what is a frostgate", i;
    var r = C.thinkWithMargin(a, q, 12);
    /* the same thing written out by hand on a second model with the same weights */
    var clean = E.cleanAscii(q).replace(/\n/g, " "), p = 0;
    for (i = 0; i < clean.length; i++, p++) b.step(clean.charCodeAt(i) - 30, p);
    b.step(1, p++);
    var text = "", minM = 1e9, steps = 0, limit = p + 12;
    for (; p < limit; p++) {
      var idx = [], k;
      for (k = 0; k < E.VOCAB; k++) idx.push(k);
      idx.sort(function (x, y) { return b.score[y] - b.score[x] || x - y; });
      var m = b.score[idx[0]] - b.score[idx[1]];
      if (m < minM) minM = m;
      steps++;
      if (idx[0] <= 1) break;
      text += String.fromCharCode(idx[0] + 30);
      b.step(idx[0], p);
    }
    assertEq(r.text, text, "text");
    assertEq(r.minMargin, minM, "minimum margin");
    assertEq(r.steps, steps, "steps");
    assert(r.avgMargin >= r.minMargin, "the average is not under the minimum");
    assert(r.minMargin >= 0, "a margin is never negative");
    done();
  });

  test("thinkWithMargin: an unloaded model is refused", function (done) {
    var threw = false;
    try { C.thinkWithMargin(new E.Tiny2Model(), "hi", 4); } catch (e) { threw = true; }
    assert(threw, "no weights, no thinking");
    done();
  });

  test("KV21 pool: a role is primed once, switching back gives the same letters and margins every time", function (done) {
    var model = loadedModel(11), pool = new C.KV21SubagentPool(model);
    var ri = pool.registerRole("router", "ROUTE:"), ei = pool.registerRole("expander", "KEYWORDS:");
    var perToken = 4 + 24;
    assertEq(ri.bytes, 10 + 2 * ri.prefixTokens * 2 * perToken, "KV21 size of the router role");
    assertEq(ei.prefixTokens, 9, "KEYWORDS: is 9 letters");
    var r1 = pool.runRole("router", "my stomach hurts from muddy water", 10);
    var e1 = pool.runRole("expander", "my stomach hurts from muddy water", 20);
    var r2 = pool.runRole("router", "my stomach hurts from muddy water", 10);
    var e2 = pool.runRole("expander", "my stomach hurts from muddy water", 20);
    assertEq(r2.text, r1.text, "router text after a switch"); assertEq(r2.minMargin, r1.minMargin, "router margin");
    assertEq(e2.text, e1.text, "expander text after a switch"); assertEq(e2.minMargin, e1.minMargin, "expander margin");
    assertEq(model.kvPrefixLen, ei.prefixTokens, "the prefix length stays the snapshot's, so the next switch starts clean");
    /* a fresh model that primes the same prefix by hand gives the same answer */
    var fresh = loadedModel(11); fresh.prime("ROUTE:");
    var rf = C.thinkWithMargin(fresh, "my stomach hurts from muddy water", 10);
    assertEq(rf.text, r1.text, "primed by hand equals the snapshot"); assertEq(rf.minMargin, r1.minMargin);
    assertEq(pool.hasRole("router"), true); assertEq(pool.hasRole("nope"), false);
    done();
  });

  test("KV21 pool: refuses an unknown role, an unloaded model and a snapshot from another model shape", function (done) {
    var model = loadedModel(3), pool = new C.KV21SubagentPool(model), threw1 = false, threw2 = false, threw3 = false;
    try { pool.runRole("ghost", "x", 3); } catch (e) { threw1 = String(e).indexOf("Unknown") >= 0; }
    try { new C.KV21SubagentPool(new E.Tiny2Model()).registerRole("a", "x"); } catch (e2) { threw2 = true; }
    var other = new E.Tiny2Model(); other.loadFromArrayBuffer(makeTny2(32, 2, 2, 64, 5));
    var po = new C.KV21SubagentPool(other); po.registerRole("r", "ROUTE:");
    pool.snapshots.r = po.snapshots.r;
    try { pool.runRole("r", "x", 3); } catch (e3) { threw3 = String(e3).indexOf("mismatch") >= 0; }
    assert(threw1, "unknown role"); assert(threw2, "unloaded model"); assert(threw3, "shape mismatch");
    done();
  });

  /* a fake pool whose answers are set by the test, so the routing rules are tested on their own */
  function fakePool(roles) {
    return {
      model: { loaded: true },
      hasRole: function (r) { return !!roles[r]; },
      runRole: function (r) { return roles[r]; }
    };
  }
  function fakeLib(record) {
    var lib = { queries: [], search: function (q) { lib.queries.push(q); return record.hits(q); } };
    return lib;
  }
  var HIT = { id: 4, topic: "Water purification", fact: "Boil water for 1 minute.", ex: "" };

  function orchestrate(cfg, question, cb) {
    withMock(function (m) { m.chatReplies = ["model answer"]; }, function (m, end) {
      var lib = fakeLib({ hits: cfg.hits || function () { return [HIT]; } });
      var o = new C.TieredEvelynOrchestrator({
        lib: lib, pm: makePm(), pool: cfg.pool || null,
        inkling: cfg.noInkling ? null : new A.InklingClient({ port: m.port }),
        marginThreshold: 1.25
      });
      o.handle(question, guard(end, function (err, r) {
        try { cb(err, r, m, lib); end(); } catch (e) { end(e); }
      }));
    }, function (e) { if (e) throw e; });
  }

  test("orchestrator tier 0: a sum is answered with no model and no search", function (done) {
    orchestrate({}, "what is 12+30", function (err, r, m, lib) {
      assertEq(r.tier, 0); assertEq(r.answer, "12 + 30 = 42"); assertEq(m.bodies.length, 0); assertEq(lib.queries.length, 0);
      done();
    });
  });

  test("orchestrator: a confident expander adds its keywords to the search, an unsure one does not", function (done) {
    orchestrate({ pool: fakePool({ expander: { text: "water purification boil", minMargin: 2.0 } }) }, "muddy river water hurts", function (err, r, m, lib) {
      assertEq(lib.queries[0], "muddy river water hurts water purification boil", "confident");
      assertEq(r.trace.length, 1);
      orchestrate({ pool: fakePool({ expander: { text: "garbage", minMargin: 0.4 } }) }, "muddy river water hurts", function (err2, r2, m2, lib2) {
        assertEq(lib2.queries[0], "muddy river water hurts", "unsure");
        done();
      });
    });
  });

  test("orchestrator: router HIGH with margin means tier 3 at high effort; unsure means medium; LOW means low", function (done) {
    orchestrate({ pool: fakePool({ router: { text: "HIGH", minMargin: 3 } }) }, "write a parser", function (err, r, m) {
      assertEq(r.tier, 3); assertEq(r.effort, "high"); assertEq(m.bodies[0].reasoning_effort, "high");
      orchestrate({ pool: fakePool({ router: { text: "HIGH", minMargin: 0.2 } }) }, "write a parser", function (err2, r2, m2) {
        assertEq(r2.effort, "medium", "an unsure router goes to the middle"); assertEq(r2.tier, 2);
        orchestrate({ pool: fakePool({ router: { text: "LOW", minMargin: 4 } }) }, "what is a tapir", function (err3, r3, m3) {
          assertEq(r3.effort, "low"); assertEq(r3.hitsUsed, 1);
          done();
        });
      });
    });
  });

  test("orchestrator: no hits lifts low effort to medium; the brief names the excerpt and the mode", function (done) {
    orchestrate({ hits: function () { return []; } }, "what is a tapir", function (err, r, m) {
      assertEq(r.effort, "medium"); has(m.bodies[0].messages[1].content, "(none)");
      orchestrate({}, "boil water how long", function (err2, r2, m2) {
        has(m2.bodies[0].messages[1].content, "[Water purification#4] Boil water for 1 minute.");
        has(m2.bodies[0].messages[1].content, "Mode: M");
        done();
      });
    });
  });

  test("orchestrator: with no Inkling the answer is the shelf text; with no hit it says so", function (done) {
    orchestrate({ noInkling: true }, "boil water", function (err, r, m) {
      assertEq(r.tier, 1); assertEq(r.inklingCalled, false); has(r.answer, "Boil water for 1 minute.");
      orchestrate({ noInkling: true, hits: function () { return []; } }, "boil water", function (err2, r2) {
        assertEq(r2.answer, "No local match found.");
        done();
      });
    });
  });

  test("orchestrator: division by 0 is not answered at tier 0", function (done) {
    orchestrate({}, "what is 5/0", function (err, r, m) {
      assert(r.tier !== 0, "not tier 0"); assertEq(m.bodies.length, 1);
      done();
    });
  });

  test("orchestrator with real pieces: the starter library, a real KV21 pool on a real TNY2 file, a mock server", function (done) {
    withMock(function (m) { m.chatReplies = ["answer from the mock"]; }, function (m, end) {
      var lib = new E.LibraryStore("evelyn_test_inkling_lib"); lib.clear(); lib.loadStarterPack();
      var model = loadedModel(21), pool = new C.KV21SubagentPool(model);
      pool.registerRole("expander", "KEYWORDS:"); pool.registerRole("router", "ROUTE:");
      var o = new C.TieredEvelynOrchestrator({ lib: lib, pm: makePm(), pool: pool, inkling: new A.InklingClient({ port: m.port }), marginThreshold: 0 });
      var stats = lib.stats();
      assert(stats.entries >= 16, "the starter pack is loaded");
      o.handle("how do I purify dirty water", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(r.trace.length, 2, "both subagents ran"); has(r.trace[0], "expander(margin="); has(r.trace[1], "router(margin=");
        assertEq(r.inklingCalled, true); assertEq(r.answer, "answer from the mock");
        end();
      }));
    }, done);
  });

  test("searchLib: a LibraryStore and a MultiShelfLibrary both work", function (done) {
    var lib = new E.LibraryStore("evelyn_test_inkling_lib2"); lib.clear(); lib.loadStarterPack();
    var multi = new E.MultiShelfLibrary();
    multi.addShelf("starter_test_shelf", [{ topic: "Tapir", fact: "A tapir is a large browsing mammal." }]);
    assertEq(C.searchLib(multi, "tapir", 2).length >= 1, true, "multi shelf");
    assertEq(C.searchLib(lib, "water", 2).length >= 1, true, "single library");
    assertEq(C.searchLib(null, "x", 2).length, 0, "no library");
    done();
  });

  /* ======================================================================
     THE DRIVER
     ====================================================================== */
  test("grammar: the citations are exactly the shelf ids that were found, nothing else", function (done) {
    var g = G.buildGroundedGrammar([{ shelf: "health", id: 0 }, { shelf: "caldera", id: 7 }]);
    has(g, 'cite   ::= "\\"health#0\\"" | "\\"caldera#7\\""');
    has(g, 'root   ::= "{" ws');
    assert(g.indexOf("health#99") < 0, "no invented id");
    var none = G.buildGroundedGrammar([]);
    has(none, 'cite   ::= "\\"none\\""');
    /* every rule that is used is defined */
    var defined = {}, used = {};
    g.split("\n").forEach(function (l) { var mm = /^(\w+)\s*::=/.exec(l); if (mm) defined[mm[1]] = true; });
    g.split("\n").forEach(function (l) {
      var rhs = l.replace(/^\w+\s*::=/, "").replace(/"(?:[^"\\]|\\.)*"/g, " ").replace(/\[(?:[^\]\\]|\\.)*\]/g, " ");
      (rhs.match(/[a-z]+/g) || []).forEach(function (w) { used[w] = true; });
    });
    Object.keys(used).forEach(function (u) { assert(defined[u], "rule used but not defined: " + u); });
    done();
  });

  test("loopDetected: a stretch that repeats is found, a normal text and an overlap are not", function (done) {
    var phrase = "I should check the fractions shelf and run test_billing next. ";
    assertEq(G.loopDetected(phrase + phrase + phrase, 48, 2), true, "three copies");
    assertEq(G.loopDetected(phrase + phrase, 48, 2), false, "two copies need loopRepeats 1");
    assertEq(G.loopDetected(phrase + phrase, 48, 1), true, "two copies with loopRepeats 1 (the original rule)");
    assertEq(G.loopDetected("The Grand Road runs from the quay to the wall, past Frostgate at mile 53, then on to the Snowline band where the cold begins in earnest.", 48, 1), false, "ordinary text");
    assertEq(new Array(300).join("a"), new Array(300).join("a"));
    assertEq(G.loopDetected(new Array(300).join("a"), 48, 2), true, "one letter forever is a loop");
    assertEq(G.loopDetected("short", 48, 1), false, "too short");
    done();
  });

  test("stream: tokens arrive in order, the callback runs once, onToken sees every piece", function (done) {
    withMock(function (m) { m.sse = ["Hello", ", ", "world", "."]; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port }), seen = [], calls = 0;
      cp.streamWithDriver({ prompt: "say hi", effort: 0.1, slotId: 2, grammar: "root ::= x", maxTokens: 20, onToken: function (t) { seen.push(t); } }, guard(end, function (err, r) {
        calls++;
        assert(!err, String(err));
        assertEq(r.text, "Hello, world."); assertEq(r.aborted, null); assertEq(r.events, 4); assertEq(seen.join(""), "Hello, world.");
        var b = m.bodies[0];
        assertEq(m.paths[0], "/completion"); assertEq(b.prompt, "say hi"); assertEq(b.n_predict, 20); assertEq(b.id_slot, 2);
        assertEq(b.cache_prompt, true); assertEq(b.stream, true); assertEq(b.chat_template_kwargs.reasoning_effort, 0.1); assertEq(b.reasoning_effort, undefined); assertEq(b.grammar, "root ::= x");
        setTimeout(function () { assertEq(calls, 1, "callback count"); end(); }, 40);
      }));
    }, done);
  });

  test("stream, chat endpoint: messages go out, reasoning and answer pieces are both read, [DONE] is ignored", function (done) {
    withMock(function (m) { m.sse = [{ text: "let me think. ", kind: "think" }, { text: "The answer", kind: "text" }, " is 4."]; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.streamWithDriver({ messages: [{ role: "user", content: "2+2?" }], effort: "low" }, guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(m.paths[0], "/v1/chat/completions"); assertEq(m.bodies[0].messages[0].content, "2+2?"); assertEq(m.bodies[0].prompt, undefined);
        assertEq(m.bodies[0].max_tokens, 512); assertEq(m.bodies[0].reasoning_effort, "low");
        assertEq(r.text, "let me think. The answer is 4.");
        end();
      }));
    }, done);
  });

  test("stream: a repeating thought is cut, the server sees the client go, the callback runs once", function (done) {
    var phrase = "Perhaps the cause is the billing rounding, so I should check it again. ";
    withMock(function (m) { m.endless = phrase; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port }), calls = 0;
      cp.streamWithDriver({ prompt: "debug" }, guard(end, function (err, r) {
        calls++;
        assert(!err, String(err));
        assertEq(r.aborted, "loop_detected");
        assert(r.text.length >= phrase.length * 3 && r.text.length < phrase.length * 6, "cut after about three copies, got " + r.text.length + " letters");
        var sentAtCut = m.sent;
        setTimeout(guard(end, function () {
          assertEq(calls, 1, "callback count after an abort");
          assertEq(m.closed >= 1, true, "the server saw the connection close");
          assert(m.sent - sentAtCut < 40, "the server stopped generating (" + (m.sent - sentAtCut) + " more events after the cut)");
          end();
        }), 150);
      }));
    }, done);
  });

  test("stream: loopRepeats 1 reproduces the original rule and cuts one copy sooner", function (done) {
    var phrase = "Perhaps the cause is the billing rounding, so I should check it again. ";
    withMock(function (m) { m.endless = phrase; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port, loopRepeats: 1 });
      cp.streamWithDriver({ prompt: "debug" }, guard(end, function (err, r) {
        assert(!err, String(err)); assertEq(r.aborted, "loop_detected");
        assert(r.text.length < phrase.length * 3.5, "cut after about two copies, got " + r.text.length);
        end();
      }));
    }, done);
  });

  test("stream: ordinary structured output (a JSON list) is not cut as a loop", function (done) {
    var items = [], i;
    for (i = 0; i < 12; i++) items.push('{"id":' + i + ',"name":"item number ' + i + '","tags":["a","b","c"]}, ');
    withMock(function (m) { m.sse = items; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.streamWithDriver({ prompt: "list" }, guard(end, function (err, r) {
        assert(!err, String(err)); assertEq(r.aborted, null); assertEq(r.text, items.join(""));
        end();
      }));
    }, done);
  });

  test("stream: a shelf named while the model is still thinking is read ahead of the answer", function (done) {
    var store = makeStore();
    withMock(function (m) {
      m.sse = ["I should look at the ", "Frostgate ", "notes ", "and the ", "heating stack ", "figures. ", "Then the ", "gondola ", "times ", "next. "];
    }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port, offsetStore: store });
      cp.streamWithDriver({ prompt: "plan" }, guard(end, function (err, r) {
        assert(!err, String(err));
        assert(r.prefetched.indexOf("caldera#0") >= 0, "Frostgate shelf was read ahead: " + JSON.stringify(r.prefetched));
        assertEq(cp.prefetchCache["caldera#0"].fullText.indexOf("mile 53") >= 0, true, "the cached entry holds the text, CRC checked");
        end();
      }));
    }, done);
  });

  test("stream: an HTTP error or a closed port is one error, once", function (done) {
    withMock(function (m) { m.status = 503; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port }), calls = 0;
      cp.streamWithDriver({ prompt: "x" }, guard(end, function (err) {
        calls++;
        assert(err && String(err).indexOf("503") >= 0, "expected a 503 error, got " + err);
        setTimeout(function () {
          try { assertEq(calls, 1); } catch (e) { return end(e); }
          var c2 = new G.EvelynInklingDriver({ port: 1 }), calls2 = 0;
          c2.streamWithDriver({ prompt: "x" }, function (err2) {
            calls2++;
            setTimeout(function () { try { assert(err2, "closed port"); assertEq(calls2, 1); end(); } catch (e2) { end(e2); } }, 30);
          });
        }, 30);
      }));
    }, done);
  });

  test("slots: save, restore and erase go to /slots/<id>?action=...; a bad action or a server error is an error", function (done) {
    withMock(function (m) { }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.checkpoint(0, "after_prefill.bin", guard(end, function (err, r) {
        assert(!err, String(err)); assertEq(m.paths[0], "/slots/0?action=save"); assertEq(m.bodies[0].filename, "after_prefill.bin"); assertEq(r.ok, true);
        cp.rewind(0, "after_prefill.bin", guard(end, function (err2) {
          assert(!err2); assertEq(m.paths[1], "/slots/0?action=restore");
          cp.slotAction(3, "erase", null, guard(end, function (err3) {
            assert(!err3); assertEq(m.paths[2], "/slots/3?action=erase");
            cp.slotAction(0, "explode", "x", guard(end, function (err4) {
              assert(err4 && String(err4).indexOf("save, restore or erase") >= 0);
              m.status = 501;
              cp.checkpoint(0, "x.bin", guard(end, function (err5) { assert(err5 && String(err5).indexOf("501") >= 0); end(); }));
            }));
          }));
        }));
      }));
    }, done);
  });

  /* ======================================================================
     THE CODE LOOP AND THE THREE.JS VERIFIER
     ====================================================================== */
  var CL = require("../evelyn_inkling_codeloop.js");
  var TT = require("./threejs_tasks.js");
  var F = "```";   /* a code fence, kept apart so this file can quote one */

  var GOOD_CUBE = [
    "function buildScene(THREE) {",
    "  var scene = new THREE.Scene();",
    "  var cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x44aa88 }));",
    "  scene.add(cube); scene.add(new THREE.AmbientLight(0xffffff, 0.5));",
    "  var d = new THREE.DirectionalLight(0xffffff, 2); d.position.set(3, 4, 5); scene.add(d);",
    "  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100); camera.position.set(0, 1, 4); camera.lookAt(0, 0, 0);",
    "  function update(t) { cube.rotation.x = t * 0.7; cube.rotation.y = t; }",
    "  return { scene: scene, camera: camera, update: update };",
    "}"
  ].join("\n");
  var GOOD_SOLAR = [
    "function buildScene(THREE) {",
    "  var scene = new THREE.Scene();",
    "  var sun = new THREE.Mesh(new THREE.SphereGeometry(2, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffcc00, emissive: 0xffaa00, emissiveIntensity: 1 }));",
    "  scene.add(sun); scene.add(new THREE.PointLight(0xffffff, 3000, 0, 2));",
    "  var groups = [], radii = [5, 8, 12], speeds = [1.2, 0.8, 0.5], i;",
    "  for (i = 0; i < 3; i++) {",
    "    var g = new THREE.Group(), p = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial({ color: 0x4488ff }));",
    "    p.position.x = radii[i]; g.add(p); scene.add(g); groups.push(g);",
    "  }",
    "  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200); camera.position.set(0, 20, 25); camera.lookAt(0, 0, 0);",
    "  function update(t) { for (var k = 0; k < 3; k++) groups[k].rotation.y = t * speeds[k]; }",
    "  return { scene: scene, camera: camera, update: update };",
    "}"
  ].join("\n");
  var GOOD_ISLAND = [
    "function buildScene(THREE) {",
    "  var scene = new THREE.Scene();",
    "  var ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x55aa55 }));",
    "  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);",
    "  var trees = new THREE.InstancedMesh(new THREE.ConeGeometry(0.8, 2.5, 6), new THREE.MeshStandardMaterial({ color: 0x226622 }), 60);",
    "  trees.castShadow = true; var dummy = new THREE.Object3D();",
    "  for (var i = 0; i < 60; i++) { var a = i * 2.399, r = 3 + (i % 9) * 2; dummy.position.set(Math.cos(a) * r, 1.25, Math.sin(a) * r); dummy.updateMatrix(); trees.setMatrixAt(i, dummy.matrix); }",
    "  trees.instanceMatrix.needsUpdate = true; scene.add(trees);",
    "  var sun = new THREE.DirectionalLight(0xffffff, 3); sun.position.set(10, 20, 10); sun.castShadow = true; scene.add(sun);",
    "  var camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200); camera.position.set(25, 20, 25); camera.lookAt(0, 0, 0);",
    "  return { scene: scene, camera: camera, update: function (t) {} };",
    "}"
  ].join("\n");

  function errsOf(task, code) { return TT.verifyCode(task, code); }
  function expectFail(task, code, part, label) {
    var v = errsOf(task, code);
    assert(!v.ok && v.errors.join(" | ").indexOf(part) >= 0, label + ": expected an error with " + JSON.stringify(part) + ", got " + JSON.stringify(v));
  }

  test("code loop: extractCode takes the block that has the marker, else the longest, and none for an unclosed block", function (done) {
    var t1 = "intro\n" + F + "js\nvar a = 1;\n" + F + "\ntext\n" + F + "js\nfunction buildScene(T) {}\n" + F + "\n";
    assertEq(CL.extractCode(t1, "buildScene").trim(), "function buildScene(T) {}", "marker");
    assertEq(CL.extractCode("x\n" + F + "\nshort\n" + F + "\n" + F + "js\nlonger block here\n" + F + "\n", null).trim(), "longer block here", "longest");
    assertEq(CL.extractCode("start\n" + F + "js\nfunction buildScene() {", "buildScene"), null, "unclosed fence");
    assertEq(CL.extractCode("no code at all", "x"), null);
    done();
  });

  test("three verifier: known good code passes for all three tasks", function (done) {
    var v1 = errsOf("cube", GOOD_CUBE), v2 = errsOf("solar", GOOD_SOLAR), v3 = errsOf("island", GOOD_ISLAND);
    assert(v1.ok, "cube: " + JSON.stringify(v1)); assert(v2.ok, "solar: " + JSON.stringify(v2)); assert(v3.ok, "island: " + JSON.stringify(v3));
    done();
  });

  test("three verifier: it catches the faults that models make, each with a message that names the cause", function (done) {
    expectFail("cube", GOOD_CUBE.replace("scene.add(new THREE.AmbientLight(0xffffff, 0.5));", "").replace("scene.add(d);", ""), "no light", "cube without a light");
    expectFail("cube", GOOD_CUBE.replace("new THREE.BoxGeometry(1, 1, 1)", "new THREE.Geometry()"), "buildScene(THREE) threw", "removed API");
    expectFail("cube", GOOD_CUBE.replace("cube.rotation.x = t * 0.7; cube.rotation.y = t;", "cube.rotation.x = 0.5;"), "rotation is the same", "a cube that does not spin");
    expectFail("cube", "function buildScene(THREE) { return 5; }", "must return", "wrong return");
    expectFail("cube", "var x = ;", "did not load", "a syntax error");
    expectFail("island", GOOD_ISLAND.replace("ground.rotation.x = -Math.PI / 2; ", ""), "not horizontal", "an upright ground");
    expectFail("island", GOOD_ISLAND.replace("trees.setMatrixAt(i, dummy.matrix);", ""), "different tree positions", "setMatrixAt never called");
    expectFail("island", GOOD_ISLAND.replace("sun.castShadow = true;", ""), "does not cast shadows", "light without shadows");
    expectFail("solar", GOOD_SOLAR.replace("groups[k].rotation.y = t * speeds[k];", "groups[k].rotation.y = 0;"), "does not move", "planets that stand still");
    expectFail("solar", GOOD_SOLAR.replace("p.position.x = radii[i];", "p.position.x = radii[0];"), "at least 1 unit apart", "three equal radii");
    expectFail("solar", GOOD_SOLAR.replace("groups[k].rotation.y = t * speeds[k];", "groups[k].position.y = t;"), "leaves the XZ plane", "an orbit that rises");
    done();
  });

  test("three verifier: the child cannot write a file, even when the code reaches for the process object", function (done) {
    var target = path.join(__dirname, "..", "..", "tests", "tmp", "verifier_escape.txt");
    try { fs.unlinkSync(target); } catch (e0) { /* not there */ }
    var evil = "function buildScene(THREE) { var p = this.constructor.constructor('return process')(); " +
      "try { p.mainModule.require('fs').writeFileSync(" + JSON.stringify(target) + ", 'x'); } catch (e) { } return 5; }";
    var v = errsOf("cube", evil);
    assertEq(fs.existsSync(target), false, "the file must not have been written");
    assert(!v.ok, "the code returns 5, so it fails the contract");
    done();
  });

  function loopWith(replies, cfg, cb) {
    withMock(function (m) { m.chatReplies = replies; }, function (m, end) {
      var loop = new CL.EvelynCodeLoop({
        store: cfg.store === undefined ? makeThreeStore() : cfg.store, client: new A.InklingClient({ port: m.port }), marker: "buildScene",
        maxRepairs: cfg.maxRepairs === undefined ? 2 : cfg.maxRepairs, effortModel: cfg.effortModel || null,
        verify: function (code) { return code.indexOf("GOOD") >= 0 ? { ok: true, errors: [] } : { ok: false, errors: ["no light in the scene"] }; }
      });
      loop.run("Build a spinning cube with a light and ground plane", guard(end, function (err, r) { try { cb(err, r, m); end(); } catch (e) { end(e); } }));
    }, function (e) { if (e) throw e; });
  }
  function makeThreeStore() { var s = new S.OffsetShelfStore(); s.buildFromRecords(TT.NOTES); return s; }
  var BAD_REPLY = "Here:\n" + F + "js\nfunction buildScene(THREE) { /* BAD */ }\n" + F + "\n";
  var GOOD_REPLY = "Fixed:\n" + F + "js\nfunction buildScene(THREE) { /* GOOD */ }\n" + F + "\n";

  test("code loop: a failing draft is run, the errors go back as they were, the repair passes", function (done) {
    loopWith([BAD_REPLY, GOOD_REPLY], {}, function (err, r, m) {
      assert(!err, String(err));
      assertEq(r.ok, true); assertEq(r.firstDraftOk, false); assertEq(r.rounds, 1); assertEq(r.calls, 2); assertEq(r.history.length, 2);
      assertEq(m.bodies[0].chat_template_kwargs.reasoning_effort, 0.2, "notes were found, so the first effort is 0.2");
      assertEq(m.bodies[0].reasoning_effort, undefined, "a number is sent in the template kwargs");
      assertEq(m.bodies[1].chat_template_kwargs.reasoning_effort, 0.1, "the repair goes one step down the schedule");
      assertEq(r.efforts.join(","), "0.2,0.1");
      has(m.bodies[0].messages[1].content, "Verified notes:"); has(m.bodies[0].messages[1].content, "[three#");
      has(m.bodies[1].messages[3].content, "no light in the scene"); has(m.bodies[1].messages[3].content, "Fix ONLY those errors");
      assertEq(r.features.hits >= 1, true); assertEq(r.features.topScore > 0, true); assertEq(r.features.hasCodeWords, 1);
      done();
    });
  });

  test("code loop: with no notes the first effort is 0.55; maxRepairs 0 stops after one failed draft", function (done) {
    loopWith([BAD_REPLY], { store: null, maxRepairs: 0 }, function (err, r, m) {
      assert(!err, String(err));
      assertEq(m.bodies[0].chat_template_kwargs.reasoning_effort, 0.55); assertEq(r.ok, false); assertEq(r.calls, 1); assertEq(r.hits, 0);
      assert(m.bodies[0].messages[1].content.indexOf("Verified notes:") < 0, "no notes block");
      assertEq(r.features.hits, 0); assertEq(r.features.topScore, 0);
      done();
    });
  });

  test("code loop: a repair starts again from the same first two messages and adds only the latest attempt (no pile-up)", function (done) {
    var BAD2 = "Second try:\n" + F + "js\nfunction buildScene(THREE) { /* BAD2 */ }\n" + F + "\n";
    loopWith([BAD_REPLY, BAD2, GOOD_REPLY], {}, function (err, r, m) {
      assert(!err, String(err));
      assertEq(r.ok, true); assertEq(r.calls, 3); assertEq(r.rounds, 2); assertEq(r.efforts.join(","), "0.2,0.1,0.05");
      var a = JSON.stringify(m.bodies[0].messages), c = m.bodies[2].messages;
      assertEq(c.length, 4, "system, task, one failed attempt, its errors: not six");
      assertEq(JSON.stringify(c.slice(0, 2)), JSON.stringify(m.bodies[0].messages.slice(0, 2)), "the first two messages are the same bytes on every call");
      assertEq(JSON.stringify(m.bodies[1].messages.slice(0, 2)), JSON.stringify(m.bodies[0].messages.slice(0, 2)));
      has(c[2].content, "BAD2"); assert(c[2].content.indexOf("/* BAD */") < 0, "the first failed draft is gone from the third call");
      done();
    });
  });

  test("code loop: a reply that used all its tokens thinking is asked again, same messages, a lower effort", function (done) {
    loopWith(["", "", GOOD_REPLY], {}, function (err, r, m) {
      assert(!err, String(err));
      assertEq(r.ok, true); assertEq(r.calls, 3); assertEq(r.exhausted, 2); assertEq(r.firstDraftOk, false);
      assertEq(r.efforts.join(","), "0.2,0.1,0.05");
      has(r.history[0].errors[0], "no reply"); has(r.history[0].errors[0], "no answer text");
      assertEq(JSON.stringify(m.bodies[1].messages), JSON.stringify(m.bodies[0].messages), "the same messages again");
      assertEq(JSON.stringify(m.bodies[2].messages), JSON.stringify(m.bodies[0].messages));
      done();
    });
  });

  test("code loop: when every retry is spent in thinking it stops with no code, after the allowed rounds", function (done) {
    loopWith(["", "", ""], {}, function (err, r, m) {
      assert(!err, String(err));
      assertEq(r.ok, false); assertEq(r.noCode, true); assertEq(r.calls, 3, "one first call and two retries"); assertEq(r.exhausted, 2);
      done();
    });
  });

  test("code loop: an effort model's choice starts the schedule and each retry halves it", function (done) {
    var seen = null, model = { choose: function (f) { seen = f; return { effort: 0.6, maxTokens: 3000 }; } };
    loopWith([BAD_REPLY, GOOD_REPLY], { effortModel: model }, function (err, r, m) {
      assert(!err, String(err));
      assertEq(m.bodies[0].chat_template_kwargs.reasoning_effort, 0.6); assertEq(m.bodies[1].chat_template_kwargs.reasoning_effort, 0.3);
      assert(seen && seen.hits >= 1 && seen.promptChars > 100 && seen.hasCodeWords === 1, "the model was given the features: " + JSON.stringify(seen));
      done();
    });
  });

  test("code loop: a reply with no closed code block is a failed round that is asked again; a dead server is a failed run, not a crash", function (done) {
    loopWith(["Sure! Here is the plan, no code yet.", GOOD_REPLY], {}, function (err, r, m) {
      assert(!err, String(err)); assertEq(r.ok, true); assertEq(r.firstDraftOk, false); assertEq(r.calls, 2);
      has(m.bodies[1].messages[3].content, "no closed fenced code block");
      var loop = new CL.EvelynCodeLoop({ store: null, client: new A.InklingClient({ port: 1 }), verify: function () { return { ok: true, errors: [] }; } });
      loop.run("anything", function (err2, r2) {
        try { assert(!err2, "no throw"); assertEq(r2.ok, false); assertEq(r2.noCode, true); has(r2.history[0].errors[0], "no reply"); done(); } catch (e) { done(e); }
      });
    });
  });

  /* ======================================================================
     2026-11-23 ADDITIONS: arithmetic, derived numbers, slot probe, effort model
     ====================================================================== */
  test("arithmetic: parentheses, several operators and decimals are answered locally; zero divisors, dates, phone numbers and prose are not", function (done) {
    var T = A.tryArithmetic;
    function show(q) { var r = T(q); return r ? r.expr + " = " + r.value : null; }
    assertEq(show("what is 18*4"), "18 * 4 = 72"); assertEq(show("7 % 3"), "7 % 3 = 1");
    assertEq(show("what is (3 + 4) * 5 - 2 / 4"), "(3 + 4) * 5 - 2 / 4 = 34.5");
    assertEq(show("2*(3+(4*5))"), "2 * (3 + (4 * 5)) = 46"); assertEq(show("1.5*4?"), "1.5 * 4 = 6");
    assertEq(show("what is -3 * 2"), "-3 * 2 = -6"); assertEq(show("calculate 100 / 8"), "100 / 8 = 12.5");
    assertEq(show("10 / 0"), null, "zero divisor"); assertEq(show("7 % 0"), null, "zero remainder");
    assertEq(show("5/(3-3)"), null, "a divisor that comes out zero"); assertEq(show("1 + 2 / (4 - 4)"), null);
    assertEq(show("2024-11-23"), null, "a date"); assertEq(show("555-1234"), null, "a phone number");
    assertEq(show("what is 555-1234"), "555 - 1234 = -679", "asked to calculate it");
    assertEq(show("hello 3+4"), null, "prose"); assertEq(show("3+"), null, "unfinished"); assertEq(show("5"), null, "no operator");
    assertEq(show("(3 + 4"), null, "unbalanced"); assertEq(show("1..2 + 3"), null, "a malformed number");
    assertEq(show(new Array(30).join("(") + "1" + new Array(30).join(")") + " + 1"), null, "nesting deeper than 20");
    assertEq(show("1+" + new Array(60).join("1+") + "1"), null, "longer than 80 characters");
    done();
  });

  test("arithmetic: on 400 generated expressions it matches JavaScript's own result whenever that is finite, and every such expression without a remainder is answered", function (done) {
    var s = 99; function r() { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    function gen(d) {
      if (d === 0 || r() < 0.25) return String(1 + Math.floor(r() * 20));
      var op = ["+", "-", "*", "/", "%"][Math.floor(r() * 5)], a = gen(d - 1), b = gen(d - 1);
      var e = a + " " + op + " " + b;
      return r() < 0.4 ? "(" + e + ")" : e;
    }
    var n = 0, answered = 0, bad = [];
    for (var i = 0; i < 400; i++) {
      var q = gen(3);
      if (/^\d+$/.test(q)) continue;   /* a bare number has no operator and is left to the model */
      var js = Function("return (" + q + ")")(), got = A.tryArithmetic(q);
      if (!isFinite(js)) { assertEq(got, null, "a zero divisor must not be answered: " + q); continue; }
      n++;
      if (got) {
        answered++;
        if (Math.abs(Number(got.value) - js) > 1e-6 * Math.max(1, Math.abs(js)) && String(got.value) !== E.fmtNum(js)) bad.push(q + " -> " + got.value + " against " + js);
      } else if (q.indexOf("%") < 0) bad.push("not answered: " + q);
    }
    assert(bad.length === 0, bad.slice(0, 3).join(" | "));
    assert(n > 250 && answered === n, "most expressions are answered (" + answered + " of " + n + ")");
    done();
  });

  test("agent: a parenthesised sum is answered with no server call; the cascade answers it at tier 0 too", function (done) {
    withMock(function (m) { m.chatReplies = ["unused"]; }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("what is (12 + 8) * 3 - 5", guard(end, function (err, r) {
        assert(!err, String(err)); assertEq(r.answer, "(12 + 8) * 3 - 5 = 55"); assertEq(r.inklingCalled, false);
        var o = new C.TieredEvelynOrchestrator({ lib: fakeLib({ hits: function () { return []; } }), pm: makePm(), inkling: new A.InklingClient({ port: m.port }) });
        o.handle("(1+2)*(3+4)", guard(end, function (err2, r2) {
          assertEq(r2.tier, 0); assertEq(r2.answer, "(1 + 2) * (3 + 4) = 21"); assertEq(m.bodies.length, 0, "no call to the server");
          end();
        }));
      }));
    }, done);
  });

  test("number check: derived numbers pass (percent, ratio, sum, unit), an invented one still fails, and the switch turns it off", function (done) {
    var V = A.verifyNumbersAgainstHits;
    var pumps = [{ fullText: "3 of the 4 pumps work." }], water = [{ fullText: "Use 1 litre of water and 12 grams of salt, 4 times a day." }];
    assertEq(V("75% of the pumps work.", pumps).length, 0, "3 / 4 x 100"); assertEq(V("0.75 of the pumps work.", pumps).length, 0, "3 / 4");
    assertEq(V("7 pumps in all.", pumps).length, 0, "3 + 4"); assertEq(V("12 pumps in all.", pumps).length, 0, "3 x 4"); assertEq(V("1 pump is down.", pumps).length, 0, "4 - 3");
    assertEq(V("That is 1000 ml of water.", water).length, 0, "1 litre is 1 x 1000"); assertEq(V("48 grams a day.", water).length, 0, "12 x 4");
    assertEq(V("A third, about 33%.", [{ fullText: "1 of the 3 gates is shut." }]).length, 0, "a ratio rounded to the digits shown");
    assertEq(V("75% of the pumps work.", pumps, "", { derived: false }).join(","), "75", "off: the old behaviour");
    assertEq(V("It is at mile 530.", [{ fullText: "Frostgate sits at mile 53, 17,000 ft up." }]).join(","), "530", "an invented number is still found");
    assertEq(V("100 coins.", [{ fullText: "It costs 1000 coins." }]).join(","), "100");
    done();
  });

  test("number check: how often an invented number slips through when derived numbers are allowed (measured, printed)", function (done) {
    var src = [{ fullText: "Frostgate sits at mile 53 along the Grand Road, 17,000 ft up. Its heating stack burns 12 tonnes of fuel a week and the rescue post holds 4 snowcats." }];
    var on = 0, off = 0, total = 0, n;
    for (n = 100; n <= 999; n++) {
      total++;
      if (A.verifyNumbersAgainstHits(String(n) + " tonnes", src).length === 0) on++;
      if (A.verifyNumbersAgainstHits(String(n) + " tonnes", src, "", { derived: false }).length === 0) off++;
    }
    console.log("       invented 3-digit numbers accepted against a 4-number source: " + (100 * on / total).toFixed(1) + "% with derived numbers, " + (100 * off / total).toFixed(1) + "% without (" + on + " and " + off + " of " + total + ")");
    assert(on >= off, "derived numbers can only let more through");
    assert(on / total < 0.25, "the allowance must stay small, got " + (on / total));
    done();
  });

  test("slot probe: 501 means the server cannot do slots, any other answer means it can, a closed port is an error", function (done) {
    withMock(function (m) { m.status = 501; m.errorBody = JSON.stringify({ error: { message: "This server does not support slots action. Start it with --slot-save-path" } }); }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.probeSlots(guard(end, function (err, r) {
        assert(!err, String(err)); assertEq(r.supported, false); assertEq(r.status, 501); assertEq(m.paths[0], "/slots/0?action=restore");
        m.status = 400; m.errorBody = JSON.stringify({ error: { message: "file not found" } });
        cp.probeSlots(guard(end, function (err2, r2) {
          assert(!err2); assertEq(r2.supported, true); assertEq(r2.status, 400);
          m.status = 200;
          cp.probeSlots(guard(end, function (err3, r3) {
            assert(!err3); assertEq(r3.supported, true);
            new G.EvelynInklingDriver({ port: 1 }).probeSlots(function (err4) { try { assert(err4, "a network fault is an error"); end(); } catch (e) { end(e); } });
          }));
        }));
      }));
    }, done);
  });

  test("code loop: it records the tokens of every call and the features of the search", function (done) {
    loopWith([BAD_REPLY, GOOD_REPLY], {}, function (err, r) {
      assert(!err, String(err));
      assertEq(r.tokens.join(","), "123,123"); assertEq(r.features.hits >= 1, true); assertEq(r.features.promptChars > 300, true);
      assert(r.features.relGap >= 0 && r.features.relGap <= 1, "relGap is a share");
      done();
    });
  });

  test("agent: the result carries how sure the search was", function (done) {
    withMock(function (m) { m.chatReplies = ["Frostgate is at mile 53 [caldera#0]."]; }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("Where is Frostgate?", guard(end, function (err, r) {
        assert(!err, String(err)); assert(r.retrieval.topScore > 0 && r.retrieval.relGap > 0, JSON.stringify(r.retrieval));
        end();
      }));
    }, done);
  });

  var EM = require("../evelyn_effort_model.js");
  /* rows from a known truth: passing gets likelier with effort, notes help, a long prompt hurts a little; tokens grow with effort */
  function truthRows(n, seed) {
    var s = seed; function r() { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    var rows = [], efforts = [0.05, 0.1, 0.2, 0.3, 0.55, 0.7, 0.9], i;
    for (i = 0; i < n; i++) {
      var hits = r() < 0.5 ? 0 : 1 + Math.floor(r() * 4), eff = efforts[Math.floor(r() * efforts.length)], pc = 300 + Math.floor(r() * 3000);
      var f = { hits: hits, topScore: hits ? 4 + r() * 10 : 0, relGap: hits ? r() * 0.5 : 0, promptChars: pc, hasCodeWords: 1 };
      var p = 1 / (1 + Math.exp(-(-1.2 + 5 * eff + 1.6 * (hits > 0 ? 1 : 0) - 0.0004 * pc)));
      rows.push({ hits: f.hits, topScore: f.topScore, relGap: f.relGap, promptChars: pc, hasCodeWords: 1, effort: eff, ok: r() < p, tokens: Math.round(Math.exp(5.5 + 2.2 * eff + 0.1 * r())), _p: p });
    }
    return rows;
  }

  test("effort model: too few rows, one outcome or one effort give the loop's defaults and say why", function (done) {
    var small = new EM.EffortModel().fit(truthRows(8, 1));
    assertEq(small.fitted, false); has(small.reason, "only 8 rows");
    assertEq(small.choose({ hits: 3 }).effort, 0.2); assertEq(small.choose({ hits: 3 }).source, "default"); assertEq(small.choose({ hits: 0 }).effort, 0.55);
    var same = truthRows(60, 2).map(function (x) { x.ok = true; return x; });
    has(new EM.EffortModel().fit(same).reason, "same outcome");
    var one = truthRows(60, 3).map(function (x) { x.effort = 0.2; return x; });
    one[0].ok = true; one[1].ok = false;
    has(new EM.EffortModel().fit(one).reason, "one effort");
    done();
  });

  test("effort model: fitted on 400 rows of a known truth it follows the truth, picks a lower effort with notes, and sets a token budget", function (done) {
    var rows = truthRows(400, 7), m = new EM.EffortModel().fit(rows);
    assertEq(m.fitted, true);
    var err = 0, k = 0, held = truthRows(200, 11), i;
    for (i = 0; i < held.length; i++) { err += Math.abs(m.predict(held[i], held[i].effort) - held[i]._p); k++; }
    var mae = err / k;
    console.log("       effort model: mean error of the pass chance on 200 unseen rows: " + mae.toFixed(3));
    assert(mae < 0.1, "mean error " + mae);
    var f0 = { hits: 0, topScore: 0, relGap: 0, promptChars: 900, hasCodeWords: 1 }, f1 = { hits: 3, topScore: 9, relGap: 0.3, promptChars: 900, hasCodeWords: 1 };
    assert(m.predict(f0, 0.8) > m.predict(f0, 0.1), "a higher effort passes more often (in the truth)");
    assert(m.predict(f1, 0.2) > m.predict(f0, 0.2), "notes help");
    var c0 = m.choose(f0), c1 = m.choose(f1);
    assertEq(c0.source, "model"); assert(c1.effort <= c0.effort, "with notes the chosen effort is no higher: " + c1.effort + " against " + c0.effort);
    assert(c0.maxTokens >= 1000 && c0.maxTokens <= 8000, "budget in range " + c0.maxTokens);
    assert(m.tokensFor(f0, 0.9) > m.tokensFor(f0, 0.1), "a higher effort writes more tokens");
    done();
  });

  test("effort model: the same rows give the same model, and it survives a save and load", function (done) {
    var rows = truthRows(120, 5), a = new EM.EffortModel().fit(rows), b = new EM.EffortModel().fit(rows);
    assertEq(JSON.stringify(a.toJSON()), JSON.stringify(b.toJSON()), "deterministic");
    var c = EM.EffortModel.fromJSON(JSON.parse(JSON.stringify(a.toJSON()))), f = { hits: 2, topScore: 6, relGap: 0.2, promptChars: 1500, hasCodeWords: 1 };
    assertEq(c.predict(f, 0.3), a.predict(f, 0.3)); assertEq(c.choose(f).effort, a.choose(f).effort);
    assert(JSON.stringify(a.toJSON()).length < 2500, "the saved model is small");
    var x = EM.solve([[2, 1, 0], [1, 3, 1], [0, 1, 4]], [3, 9, 9]);
    assert(Math.abs(x[0] - 1 / 3) < 1e-9 && Math.abs(x[1] - 7 / 3) < 1e-9 && Math.abs(x[2] - 5 / 3) < 1e-9, "linear solve " + x);
    var row = EM.rowFromRun({ features: { hits: 2, topScore: 5, relGap: 0.1, promptChars: 800, hasCodeWords: 1 }, efforts: [0.2, 0.1], firstDraftOk: false, tokens: [321, 100] });
    assertEq(row.effort, 0.2); assertEq(row.ok, false); assertEq(row.tokens, 321);
    done();
  });

  test("effortFields: a word goes in the field, a number in the template kwargs, nothing means low", function (done) {
    var f = A.effortFields;
    assertEq(f("high").reasoning_effort, "high"); assertEq(f(0.0).chat_template_kwargs.reasoning_effort, 0, "zero is a number");
    assertEq(f(undefined).reasoning_effort, "low"); assertEq(f(null).reasoning_effort, "low");
    var merged = f(0.5, { chat_template_kwargs: { enable_thinking: true } }).chat_template_kwargs;
    assertEq(merged.enable_thinking, true); assertEq(merged.reasoning_effort, 0.5);
    done();
  });

  test("citation check: an id that is not among the hits is found; real ids, lists of ids and a header with a topic pass", function (done) {
    var hits = [{ shelf: "caldera", id: 0 }, { shelf: "health", id: 1 }], V = A.verifyCitationsAgainstHits;
    assertEq(V("Mile 53 [caldera#0].", hits).length, 0, "a real id");
    assertEq(V("See [caldera#0, health#1] and [health#1 | Oral rehydration].", hits).length, 0, "a list and a header form");
    assertEq(V("Mile 53 [caldera#9].", hits).join(","), "caldera#9", "an id with no entry");
    assertEq(V("Mile 53 [bonetown#0] and [health#7, caldera#0].", hits).join(","), "bonetown#0,health#7", "each bad id once, in order");
    assertEq(V("An array a[2] and a note [see below] are not citations.", hits).length, 0, "brackets that are not ids");
    assertEq(V("", hits).length, 0);
    done();
  });

  test("agent: an invented source goes back for one repair with the list, like an invented number", function (done) {
    withMock(function (m) {
      m.chatReplies = ["Frostgate is at mile 53 [caldera#9].", "Frostgate is at mile 53 [caldera#0]."];
    }, function (m, end) {
      var agent = new A.EvelynInklingAgent(makeStore(), makePm(), new A.InklingClient({ port: m.port }));
      agent.ask("Where is Frostgate?", guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(m.bodies.length, 2); has(m.bodies[1].messages[3].content, "source(s) [caldera#9]");
        assert(m.bodies[1].messages[3].content.indexOf("number(s)") < 0, "no number complaint");
        has(r.path, "self-corrected"); assertEq(r.badCitations.join(","), "caldera#9");
        end();
      }));
    }, done);
  });

  test("grammar: every rule it uses is defined", function (done) {
    var g = G.buildGroundedGrammar([{ shelf: "health", id: 1 }]);
    var defined = {}, used = {};
    g.split("\n").forEach(function (l) { var mm = /^(\w+)\s*::=/.exec(l); if (mm) defined[mm[1]] = true; });
    g.split("\n").forEach(function (l) {
      var rhs = l.replace(/^\w+\s*::=/, "").replace(/"(?:[^"\\]|\\.)*"/g, " ").replace(/\[(?:[^\]\\]|\\.)*\]/g, " ");
      (rhs.match(/[a-z]+/g) || []).forEach(function (w) { used[w] = true; });
    });
    Object.keys(used).forEach(function (u) { assert(defined[u], "rule used but not defined: " + u); });
    done();
  });

  test("stream: when the server sends no text deltas (a grammar on LM Studio's build), the text of the last event is used", function (done) {
    withMock(function (m) { m.rawFrames = [
      { choices: [{ delta: { role: "assistant", content: null } }] },
      { choices: [{ finish_reason: "stop", delta: {} }], __lmstudio: { model_output: '{"answer":"Hi","sources":[]}' } }
    ]; }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.streamWithDriver({ messages: [{ role: "user", content: "x" }] }, guard(end, function (err, r) {
        assert(!err, String(err));
        assertEq(r.text, '{"answer":"Hi","sources":[]}'); assertEq(r.fromFinalEvent, true); assertEq(r.events, 2);
        end();
      }));
    }, done);
  });

  /* ======================================================================
     THE ROY3 HEADER
     ====================================================================== */
  var T3 = require("../evelyn_roy3.js");
  function throwsWith(fn, part) { try { fn(); } catch (e) { return String(e.message).indexOf(part) >= 0; } return false; }
  var SWEET = { VOCAB: 4096, CTX: 1024, D: 384, L: 6, H: 6, HID: 1024, useRoPE: true, hasAssistantHeads: true, assistantOutputs: 8 };

  test("ROY3 header: written and read back, also from a view that does not start at byte 0", function (done) {
    var buf = T3.buildRoy3Header(SWEET), h = T3.parseRoy3Header(buf);
    assertEq(buf.byteLength, 24);
    ["VOCAB", "CTX", "D", "L", "H", "HID", "useRoPE", "hasAssistantHeads", "assistantOutputs"].forEach(function (k) { assertEq(h[k], SWEET[k], k); });
    assertEq(h.HD, 64, "head width");
    var padded = new Uint8Array(40); padded.set(new Uint8Array(buf), 9);
    assertEq(T3.parseRoy3Header(new Uint8Array(padded.buffer, 9, 24)).VOCAB, 4096, "a view with an offset");
    var plain = T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 97, CTX: 128, D: 96, L: 4, H: 4, HID: 256 }));
    assertEq(plain.useRoPE, false); assertEq(plain.hasAssistantHeads, false); assertEq(plain.assistantOutputs, 0);
    done();
  });

  test("ROY3 header: refused when short, foreign, inconsistent, out of limits or carrying undefined flags", function (done) {
    var good = SWEET;
    function with_(patch) { var s = {}, k; for (k in good) s[k] = good[k]; for (k in patch) s[k] = patch[k]; return T3.buildRoy3Header(s); }
    assert(throwsWith(function () { T3.parseRoy3Header(new ArrayBuffer(10)); }, "too short"), "short");
    assert(throwsWith(function () { T3.parseRoy3Header(makeTny2(24, 2, 2, 48, 1)); }, "Not a ROY3"), "a TNY2 file is not ROY3");
    assert(throwsWith(function () { T3.parseRoy3Header(with_({ D: 385 })); }, "Invalid"), "D must divide by H");
    assert(throwsWith(function () { T3.parseRoy3Header(with_({ CTX: 8 })); }, "Invalid"), "CTX under 16");
    assert(throwsWith(function () { T3.parseRoy3Header(with_({ VOCAB: 4000000 })); }, "limits"), "a damaged vocab field");
    assert(throwsWith(function () { T3.parseRoy3Header(with_({ hasAssistantHeads: false })); }, "not the heads flag"), "outputs without the flag");
    assert(throwsWith(function () { T3.parseRoy3Header(with_({ assistantOutputs: 0 })); }, "no outputs"), "flag without outputs");
    var raw = new Uint8Array(T3.buildRoy3Header(good)); raw[21] |= 0x02; /* bit 9 is a loop-count bit; without FLAG_LOOP it is not defined */
    assert(throwsWith(function () { T3.parseRoy3Header(raw.buffer); }, "not defined"), "an undefined flag bit");
    var gqaShort = new Uint8Array(T3.buildRoy3Header(good)); gqaShort[20] |= 0x20; /* FLAG_GQA with no extension bytes */
    assert(throwsWith(function () { T3.parseRoy3Header(gqaShort.buffer); }, "GQA"), "GQA without its extension");
    done();
  });

  test("ROY3 header: trainLoops round-trip in FLAGS high byte", function (done) {
    var h1 = T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 256, CTX: 128, D: 32, L: 2, H: 4, HID: 64, useRoPE: true }));
    assertEq(h1.trainLoops, 1, "default trainLoops is 1");
    var h2 = T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 256, CTX: 128, D: 32, L: 2, H: 4, HID: 64, useRoPE: true, trainLoops: 2 }));
    assertEq(h2.trainLoops, 2, "looped header stores N=2");
    assert(!!(T3.FLAG_LOOP), "FLAG_LOOP is exported");
    done();
  });

  test("ROY3 header: the engine of TNY2 files refuses a ROY3 file; the parameter estimate matches the sizes in the design", function (done) {
    var m = new E.Tiny2Model(), refused = false;
    try { m.loadFromArrayBuffer(T3.buildRoy3Header(SWEET)); } catch (e) { refused = true; }
    assert(refused && !m.loaded, "Tiny2Model must not load a ROY3 header");
    var e = T3.roy3ParamEstimate(T3.parseRoy3Header(T3.buildRoy3Header(SWEET)));
    assertEq(e.positions, 0, "rotary: no position table");
    assert(e.total > 8e6 && e.total < 20e6, "the sweet-spot shape is 8M to 20M weights, got " + e.total);
    var big = T3.roy3ParamEstimate(T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 128000, CTX: 1024, D: 256, L: 4, H: 4, HID: 768 })));
    assertEq(big.embedding, 32768000, "a 128,000 vocabulary at width 256 is 32.7M in the table alone");
    var fixed = T3.roy3ParamEstimate(T3.parseRoy3Header(T3.buildRoy3Header({ VOCAB: 97, CTX: 128, D: 96, L: 4, H: 4, HID: 256 })));
    assertEq(fixed.positions, 128 * 96, "a fixed position table is CTX x D");
    done();
  });

  /* ======================================================================
     ATOMIC ENGINE: /metrics, SSE timings/TTFT, presets
     ====================================================================== */
  test("parseEngineMetrics: gauges and short aliases", function (done) {
    var text = [
      "# HELP x",
      "llamacpp:engine_memory_budget_applied_bytes 1048576",
      "llamacpp:engine_memory_budget_used_bytes{slot=\"0\"} 512",
      "llamacpp:engine_memory_expert_logical_read_bytes 99",
      "llamacpp:engine_memory_expert_cache_misses 2",
      "not_a_gauge hello"
    ].join("\n");
    var m = G.parseEngineMetrics(text);
    assertEq(m.budget_applied_bytes, 1048576);
    assertEq(m.budget_used_bytes, 512);
    assertEq(m.expert_logical_read_bytes, 99);
    assertEq(m.expert_cache_misses, 2);
    done();
  });

  test("diffEngineMetrics: before/after read, miss and peak", function (done) {
    var before = G.parseEngineMetrics("llamacpp:engine_memory_expert_logical_read_bytes 100\nllamacpp:engine_memory_expert_cache_misses 1\nllamacpp:engine_memory_budget_high_water_bytes 1000\n");
    var after = G.parseEngineMetrics("llamacpp:engine_memory_expert_logical_read_bytes 250\nllamacpp:engine_memory_expert_cache_misses 4\nllamacpp:engine_memory_budget_high_water_bytes 2000\nllamacpp:engine_memory_budget_applied_bytes 5000\n");
    var d = G.diffEngineMetrics(before, after);
    assertEq(d.expertLogicalReadBytes, 150);
    assertEq(d.expertCacheMisses, 3);
    assertEq(d.peakManagedBytes, 2000);
    assertEq(d.peakManagedDelta, 1000);
    assertEq(d.budgetAppliedBytes, 5000);
    done();
  });

  test("driver.readEngineMetrics: GET /metrics from mock", function (done) {
    withMock(function (m) {
      m.metricsText = "llamacpp:engine_memory_budget_applied_bytes 777\nllamacpp:engine_memory_budget_used_bytes 111\n";
    }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.readEngineMetrics(guard(end, function (err, gauges) {
        assert(!err, String(err));
        assertEq(gauges.budget_applied_bytes, 777);
        assertEq(gauges.budget_used_bytes, 111);
        assert(m.paths.indexOf("/metrics") >= 0, "hit /metrics");
        end();
      }));
    }, done);
  });

  test("streamWithDriver: captures ttftMs and SSE timings", function (done) {
    withMock(function (m) {
      m.rawFrames = [
        { choices: [{ delta: { reasoning_content: "hmm" } }] },
        { choices: [{ delta: { content: "Hi" } }], timings: { prompt_n: 10, prompt_ms: 100, predicted_n: 2, predicted_ms: 50, cache_n: 3 } },
        { choices: [{ finish_reason: "stop", delta: {} }], usage: { completion_tokens: 2, prompt_tokens: 10 } }
      ];
    }, function (m, end) {
      var cp = new G.EvelynInklingDriver({ port: m.port });
      cp.streamWithDriver({ messages: [{ role: "user", content: "x" }] }, guard(end, function (err, r) {
        assert(!err, String(err));
        assert(r.ttftMs !== null && r.ttftMs >= 0, "ttftMs set");
        assert(r.timings && r.timings.prompt_n === 10, "timings captured");
        assertEq(r.promptTps, 100, "10 tokens / 100 ms = 100 tok/s");
        assertEq(r.decodeTps, 40, "2 tokens / 50 ms = 40 tok/s");
        assertEq(r.cacheN, 3);
        assertEq(r.predictedN, 2);
        has(r.text, "Hi");
        end();
      }));
    }, done);
  });

  test("atomic-engine and atomic-cuda presets exist with strict budget flags", function (done) {
    var LLM = require("../evelyn_llm.js");
    var Reg = require("../evelyn_registry.js");
    assert(LLM.PRESETS["atomic-engine"], "atomic-engine preset");
    assert(LLM.PRESETS["atomic-cuda"], "atomic-cuda preset");
    assert(LLM.PRESETS["atomic-engine"].flags.indexOf("--metrics") >= 0);
    assert(LLM.PRESETS["atomic-engine"].flags.indexOf("--cache-ram") >= 0);
    assert(LLM.PRESETS["atomic-engine"].env.LLAMA_EXPERIMENTAL_INKLING_PROMPT_LOOKUP === "1");
    assert(LLM.PRESETS["atomic-cuda"].flags.indexOf("--engine-vram-mib") >= 0);
    var ink = Reg.getBackend("inkling");
    assert(ink && ink.dspark, "dspark metadata on inkling backend");
    assertEq(ink.dspark.file, "dspark-Inkling-2-Mini-Q8_0.gguf");
    done();
  });

  test("ES5 only and the files are clean: no arrow, let, const, template literal or control character", function (done) {
    ["evelyn_inkling_agent.js", "evelyn_cascade.js", "evelyn_gguf_driver.js", "evelyn_roy3.js", "evelyn_inkling_codeloop.js", "evelyn_memory_budget.js"].forEach(function (f) {
      var src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      var arrow = new RegExp("=" + ">"), lc = /(^|[\s;(])(let|const)\s+[A-Za-z_$]/m;
      assert(!arrow.test(src), f + ": arrow function");
      assert(!lc.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), f + ": let or const");
      assert(src.indexOf("`") < 0, f + ": template literal");
      for (var i = 0; i < src.length; i++) {
        var c = src.charCodeAt(i);
        assert(c >= 32 || c === 9 || c === 10 || c === 13, f + ": control character " + c + " at " + i);
      }
    });
    done();
  });

  var passed = 0, failed = 0, idx = 0;
  function next() {
    if (idx >= tests.length) {
      console.log("\n=== INKLING SUITE: " + passed + " passed, " + failed + " failed ===");
      process.exit(failed > 0 ? 1 : 0);
      return;
    }
    var cur = tests[idx++], fin = false;
    function done(err) {
      if (fin) return; fin = true;
      if (err) { failed++; console.log("[FAIL] " + cur.name + "\n       " + (err.stack || err)); }
      else { passed++; console.log("[PASS] " + cur.name); }
      setTimeout(next, 0);
    }
    try { cur.fn(done); } catch (e) { done(e); }
  }
  console.log("=== EVELYN INKLING AGENT, CASCADE AND DRIVER TESTS (" + tests.length + ") ===");
  next();
})();
