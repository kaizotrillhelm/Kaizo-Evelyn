/* evelyn_inkling_agent.js - Evelyn as the fast path, retrieval, and checker around a local LLM.
   Upgrades:
     - InklingClient accepts opts.formatEffort(effort, extra) so EvelynRegistry backends (qwen,
       nemotron, muse, inkling) format effort/thinking flags cleanly.
     - EvelynInklingAgent accepts opts.effort to override the default low/medium rule when requested. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var E = isNode ? require("./evelyn_core.js") : root.Evelyn;
  var CodeExec = null;
  try { CodeExec = isNode ? require("./evelyn_code_exec.js") : root.EvelynCodeExec; } catch (eCe) { CodeExec = null; }
  var Plato = null;
  try { Plato = isNode ? require("./evelyn_platos_key.js") : root.EvelynPlatosKey; } catch (ePk) { Plato = null; }
  var http = isNode ? require("http") : null;

  /* ======================================================================
     1. CLIENT FOR AN OPENAI-COMPATIBLE SERVER
     ====================================================================== */
  function effortFields(effort, extra) {
    var body = {};
    if (typeof effort === "number") {
      var kw = {}, k;
      if (extra && extra.chat_template_kwargs) for (k in extra.chat_template_kwargs) kw[k] = extra.chat_template_kwargs[k];
      kw.reasoning_effort = effort;
      body.chat_template_kwargs = kw;
    } else {
      body.reasoning_effort = effort === undefined || effort === null ? "low" : effort;
    }
    return body;
  }

  function InklingClient(opts) {
    opts = opts || {};
    this.host = opts.host || "127.0.0.1";
    this.port = opts.port || 8080;
    this.baseUrl = opts.baseUrl ? String(opts.baseUrl).replace(/\/+$/, "") : null;
    if (this.baseUrl) {
      var m = /^http:\/\/([^\/:]+)(?::(\d+))?(\/.*)?$/i.exec(this.baseUrl);
      if (m) { this.host = m[1]; this.port = m[2] ? Number(m[2]) : 80; this.pathPrefix = m[3] || ""; }
      else if (/^https:/i.test(this.baseUrl)) this.pathPrefix = null;
    }
    if (this.pathPrefix === undefined) this.pathPrefix = "";
    this.model = opts.model || "inkling-2-mini";
    this.temperature = opts.temperature !== undefined ? opts.temperature : 0.2;
    this.maxTokens = opts.maxTokens || 350;
    this.timeoutMs = opts.timeoutMs || 120000;
    this.extra = opts.extra || {};
    if (opts.loopPasses !== undefined) {
      var exCopy = {}, ek;
      for (ek in this.extra) if (Object.prototype.hasOwnProperty.call(this.extra, ek)) exCopy[ek] = this.extra[ek];
      exCopy.loop_passes = opts.loopPasses | 0;
      this.extra = exCopy;
    }
    this.formatEffort = typeof opts.formatEffort === "function" ? opts.formatEffort : effortFields;
    this.supportsPlatoKey = !!opts.supportsPlatoKey; /* true ONLY for white-box servers accepting plato_key */
    this.pendingPlatoKey = null;
    this.lastRequest = null;
    this.lastRaw = null;
    this.lastUsage = null;
  }

  InklingClient.prototype.chat = function (messages, effort, cb) {
    var self = this, finished = false;
    this.lastUsage = null;
    function done(err, text) { if (finished) return; finished = true; cb(err, text); }
    var body = {
      model: this.model,
      messages: messages,
      temperature: this.temperature,
      max_tokens: this.maxTokens
    };
    var k, ef = this.formatEffort(effort, this.extra);
    for (k in this.extra) if (Object.prototype.hasOwnProperty.call(this.extra, k)) body[k] = this.extra[k];
    for (k in ef) body[k] = ef[k];
    /* Guard against HTTP 400 on strict OpenAI endpoints: only attach plato_key when supportsPlatoKey === true */
    if (this.pendingPlatoKey) {
      if (this.supportsPlatoKey) body.plato_key = this.pendingPlatoKey;
      this.pendingPlatoKey = null;
    } else if (!this.supportsPlatoKey && body.plato_key !== undefined) {
      delete body.plato_key;
    }
    this.lastRequest = body;
    var payload = JSON.stringify(body);

    function reply(statusCode, text) {
      var json;
      try { json = JSON.parse(text); } catch (e) {
        done(new Error("Inkling server answered " + statusCode + " with text that is not JSON: " + text.slice(0, 120)));
        return;
      }
      if (statusCode >= 400 || json.error) {
        var m = json.error && (json.error.message || json.error);
        done(new Error("Inkling server error " + statusCode + ": " + String(m || text).slice(0, 200)));
        return;
      }
      var msg = json.choices && json.choices[0] && json.choices[0].message;
      if (!msg) { done(new Error("Inkling server sent no choices")); return; }
      self.lastRaw = msg;
      self.lastUsage = json.usage || null;
      var content = typeof msg.content === "string" ? msg.content : "";
      if (!content.replace(/\s+/g, "")) {
        done(new Error("Inkling sent no answer text (finish: " + (json.choices[0].finish_reason || "?") +
          "); the token limit may have been used up by reasoning"));
        return;
      }
      done(null, content);
    }

    if (!http) {
      if (typeof fetch !== "function") { done(new Error("InklingClient needs Node's http module or fetch")); return; }
      var url = (this.baseUrl || ("http://" + this.host + ":" + this.port)) + "/v1/chat/completions";
      var ctl = (typeof AbortController === "function") ? new AbortController() : null, timer = null;
      if (ctl) timer = setTimeout(function () { ctl.abort(); }, this.timeoutMs);
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, signal: ctl ? ctl.signal : undefined })
        .then(function (res) { return res.text().then(function (t) { if (timer) clearTimeout(timer); reply(res.status, t); }); })
        .catch(function (e) {
          if (timer) clearTimeout(timer);
          done(new Error("Inkling server not reachable at " + url + " (" + String(e && e.message || e) + "). Is it running, and does it allow CORS?"));
        });
      return;
    }
    if (this.pathPrefix === null) { done(new Error("InklingClient in Node speaks http only; use an http address")); return; }

    var req = http.request({
      hostname: this.host, port: this.port, path: (this.pathPrefix || "") + "/v1/chat/completions", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
    }, function (res) {
      var chunks = [];
      res.on("data", function (d) { chunks.push(d); });
      res.on("end", function () { reply(res.statusCode, Buffer.concat(chunks).toString("utf8")); });
      res.on("error", done);
    });
    req.setTimeout(this.timeoutMs, function () { req.destroy(new Error("Inkling request timed out after " + self.timeoutMs + " ms")); });
    req.on("error", done);
    req.write(payload);
    req.end();
  };

  InklingClient.prototype.models = function (cb) {
    var self = this, finished = false;
    function done(err, ids) { if (finished) return; finished = true; cb(err, ids); }
    function parse(status, text) {
      var j;
      try { j = JSON.parse(text); } catch (e) { return done(new Error("the server answered " + status + " but not with JSON")); }
      var list = (j.data || j.models || []).map(function (m) { return m.id || m.name || m.model; }).filter(Boolean);
      if (status >= 400) return done(new Error("the server answered " + status));
      done(null, list);
    }
    if (!http) {
      if (typeof fetch !== "function") return done(new Error("needs Node's http module or fetch"));
      var url = (this.baseUrl || ("http://" + this.host + ":" + this.port)) + "/v1/models";
      fetch(url).then(function (res) { return res.text().then(function (t) { parse(res.status, t); }); })
        .catch(function (e) { done(new Error("not reachable at " + url + " (" + String(e && e.message || e) + ")")); });
      return;
    }
    var req = http.request({ hostname: this.host, port: this.port, path: (this.pathPrefix || "") + "/v1/models", method: "GET" }, function (res) {
      var chunks = [];
      res.on("data", function (d) { chunks.push(d); });
      res.on("end", function () { parse(res.statusCode, Buffer.concat(chunks).toString("utf8")); });
    });
    req.setTimeout(8000, function () { req.destroy(new Error("timed out")); });
    req.on("error", function (e) { done(new Error("not reachable at " + self.host + ":" + self.port + " (" + e.message + ")")); });
    req.end();
  };

  /* ======================================================================
     2. NUMBER & CITATION CHECKS + FAST ARITHMETIC
     ====================================================================== */
  function numbersOf(text) {
    var t = String(text || "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
    return t.match(/\d+(?:\.\d+)?/g) || [];
  }

  function stripMarkers(text) {
    return String(text || "")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/^[ \t]*\d{1,2}[.)][ \t]+/gm, " ");
  }

  function derivedNumbers(nums) {
    var list = [], i, j, a, b, base = [];
    for (i = 0; i < nums.length && base.length < 40; i++) { a = Number(nums[i]); if (isFinite(a) && base.indexOf(a) < 0) base.push(a); }
    for (i = 0; i < base.length; i++) {
      a = base[i];
      list.push({ v: a * 100, exact: true }, { v: a / 100, exact: true }, { v: a * 1000, exact: true }, { v: a / 1000, exact: true });
      for (j = 0; j < base.length; j++) {
        b = base[j];
        if (j > i) list.push({ v: a + b, exact: true }, { v: a * b, exact: true });
        if (a !== b) list.push({ v: Math.abs(a - b), exact: true });
        if (b !== 0 && a !== b) list.push({ v: a / b, exact: false }, { v: a / b * 100, exact: false });
      }
    }
    return list;
  }

  function decimalsOf(s) { var p = String(s).indexOf("."); return p < 0 ? 0 : String(s).length - p - 1; }

  function isDerived(numStr, derived) {
    var t = parseFloat(numStr), dec = decimalsOf(numStr), k, d, scale = Math.pow(10, dec);
    for (k = 0; k < derived.length; k++) {
      d = derived[k];
      if (Math.abs(d.v - t) < 1e-9) return true;
      if (!d.exact && Math.abs(Math.round(d.v * scale) / scale - t) < 1e-9) return true;
    }
    return false;
  }

  function verifyNumbersAgainstHits(answer, hits, extraText, opts) {
    var allowed = Object.create(null), i, m, src, srcNums = [];
    for (i = 0; i < hits.length; i++) {
      src = (hits[i].fullText || "") + " " + (hits[i].fact || "") + " " + (hits[i].ex || "");
      var nums = numbersOf(src);
      for (m = 0; m < nums.length; m++) { allowed[nums[m]] = true; srcNums.push(nums[m]); }
    }
    var extra = numbersOf(extraText);
    for (m = 0; m < extra.length; m++) { allowed[extra[m]] = true; srcNums.push(extra[m]); }
    var draft = numbersOf(stripMarkers(answer)), bad = [], derived = null;
    var useDerived = !(opts && opts.derived === false);
    for (i = 0; i < draft.length; i++) {
      if (allowed[draft[i]] || bad.indexOf(draft[i]) >= 0) continue;
      if (useDerived) {
        if (!derived) derived = derivedNumbers(srcNums);
        if (isDerived(draft[i], derived)) continue;
      }
      bad.push(draft[i]);
    }
    return bad;
  }

  var ARITH_RE = /^(?:what is +|what's +|calculate +|compute +)?([0-9+\-*\/%(). ]+?) *\??$/i;

  function arithTokens(s) {
    var toks = [], i = 0, c, j, n;
    while (i < s.length) {
      c = s.charAt(i);
      if (c === " ") { i++; continue; }
      if (c >= "0" && c <= "9") {
        j = i; while (j < s.length && ((s.charAt(j) >= "0" && s.charAt(j) <= "9") || s.charAt(j) === ".")) j++;
        n = s.slice(i, j);
        if (!/^\d+(\.\d+)?$/.test(n)) return null;
        toks.push({ t: "n", s: n, v: parseFloat(n) }); i = j;
      } else if ("+-*/%()".indexOf(c) >= 0) { toks.push({ t: c }); i++; }
      else return null;
    }
    return toks;
  }

  function arithEval(toks) {
    var p = 0, depth = 0, bad = false, ops = 0, text = [];
    function peek() { return p < toks.length ? toks[p].t : null; }
    function expr() {
      var v = term(), o, r;
      while (!bad && (peek() === "+" || peek() === "-")) { o = toks[p++].t; text.push(" " + o + " "); ops++; r = term(); v = o === "+" ? v + r : v - r; }
      return v;
    }
    function term() {
      var v = factor(), o, r;
      while (!bad && (peek() === "*" || peek() === "/" || peek() === "%")) {
        o = toks[p++].t; text.push(" " + o + " "); ops++;
        r = factor();
        if ((o === "/" || o === "%") && r === 0) { bad = true; return 0; }
        v = o === "*" ? v * r : (o === "/" ? v / r : v % r);
      }
      return v;
    }
    function factor() {
      var t = peek(), v;
      if (t === "-") { p++; text.push("-"); return -factor(); }
      if (t === "n") { text.push(toks[p].s); return toks[p++].v; }
      if (t === "(") {
        p++; text.push("("); if (++depth > 20) { bad = true; return 0; }
        v = expr();
        if (peek() !== ")") { bad = true; return 0; }
        p++; depth--; text.push(")"); return v;
      }
      bad = true; return 0;
    }
    var value = expr();
    if (bad || p !== toks.length || !isFinite(value)) return null;
    return { value: value, ops: ops, text: text.join("") };
  }

  function tryArithmetic(q) {
    var m = ARITH_RE.exec(String(q || "").replace(/^\s+|\s+$/g, ""));
    if (!m) return null;
    var raw = m[1];
    if (raw.length > 80 || /^\s*\d{1,4}(-\d{1,4}){2,}\s*$/.test(raw)) return null;
    if (/^\s*\d{3,}-\d{3,}\s*$/.test(raw) && !/^(what|calculate|compute)/i.test(String(q).replace(/^\s+/, ""))) return null;
    var toks = arithTokens(raw);
    if (!toks || !toks.length) return null;
    var r = arithEval(toks);
    if (!r || r.ops < 1) return null;
    var viaSandbox;
    try { viaSandbox = E.CodeSandbox.toNum(E.CodeSandbox.evalExpr(r.text, {})); } catch (e) { return null; }
    if (typeof viaSandbox !== "number" || !isFinite(viaSandbox) || Math.abs(viaSandbox - r.value) > 1e-9 * Math.max(1, Math.abs(r.value))) return null;
    return { expr: r.text, value: E.fmtNum(viaSandbox) };
  }

  function verifyCitationsAgainstHits(answer, hits) {
    var ok = Object.create(null), i, bad = [];
    for (i = 0; i < hits.length; i++) ok[hits[i].shelf + "#" + hits[i].id] = true;
    var re = /\[([^\]]*#\d[^\]]*)\]/g, m, parts, k, id;
    while ((m = re.exec(String(answer || ""))) !== null) {
      parts = m[1].split(/[,;|]/);
      for (k = 0; k < parts.length; k++) {
        id = parts[k].replace(/^\s+|\s+$/g, "");
        if (/^[A-Za-z0-9_-]+#\d+$/.test(id) && !ok[id] && bad.indexOf(id) < 0) bad.push(id);
      }
    }
    return bad;
  }

  /* ======================================================================
     3. THE AGENT
     ====================================================================== */
  function EvelynInklingAgent(offsetStore, profileMgr, inkling, opts) {
    opts = opts || {};
    this.store = offsetStore;
    this.pm = profileMgr;
    this.inkling = inkling;
    this.topK = opts.topK || 3;
    this.effort = opts.effort !== undefined ? opts.effort : null;
    this.disableFastPath = !!opts.disableFastPath;
    this.maxToolTurns = opts.maxToolTurns !== undefined ? Math.max(0, opts.maxToolTurns | 0) : 4;
    this.platoUnlocker = opts.platoUnlocker || null; /* optional BlackBoxDarkMemoryUnlocker */
    this.codeExec = null;
    if (opts.codeExec && CodeExec) {
      if (opts.codeExec instanceof CodeExec.CodeExecRunner) this.codeExec = opts.codeExec;
      else if (typeof opts.codeExec === "object") this.codeExec = new CodeExec.CodeExecRunner(opts.codeExec);
      else this.codeExec = new CodeExec.CodeExecRunner();
    }
    this.systemPrompt = opts.systemPrompt ||
      "You are Inkling, working inside the Evelyn offline agent. " +
      "Use ONLY the provided CRC32-verified shelf excerpts when citing numbers or facts. " +
      "Cite sources as [shelf#id]. Be concise and match the learner's mode (R=Read, A=Audio, D=Do, M=Mix).";
    if (this.codeExec && opts.injectToolPrompt !== false) {
      this.systemPrompt += "\n\n" + CodeExec.systemPromptFragment({ runner: this.codeExec });
    }
  }

  EvelynInklingAgent.prototype._execSequence = function (reqs, stepNum, cb) {
    var self = this, idx = 0, out = [];
    function next() {
      if (idx >= reqs.length) { cb(null, out); return; }
      var req = reqs[idx++];
      self.codeExec.run(req, function (err, res) {
        if (err) {
          res = {
            ok: false, language: req.language || "javascript", stdout: "", stderr: String(err.message || err),
            exitCode: null, timedOut: false, durationMs: 0, error: String(err.message || err)
          };
        }
        out.push({ step: stepNum, request: req, result: res });
        next();
      });
    }
    next();
  };

  EvelynInklingAgent.prototype.ask = function (question, cb) {
    var self = this;
    var q = E.cleanAscii(question).replace(/\n/g, " ").replace(/^\s+|\s+$/g, "");

    if (!this.disableFastPath) {
      var ar = tryArithmetic(q);
      if (ar) {
        cb(null, { answer: ar.expr + " = " + ar.value, path: "Evelyn Fast-Path (0 LLM tokens)", verified: true, inklingCalled: false });
        return;
      }
    }

    var hits, scored = null, retrieval = { topScore: 0, relGap: 0 };
    try {
      if (this.store && typeof this.store.searchScored === "function") { scored = this.store.searchScored(q, this.topK); hits = scored.hits; retrieval = { topScore: scored.topScore, relGap: scored.relGap }; }
      else hits = this.store ? this.store.searchFull(q, this.topK) : [];
    } catch (e) { cb(e); return; }
    var finish = function (err, r) { if (r) r.retrieval = retrieval; cb(err, r); };
    var contextLines = [], i;
    for (i = 0; i < hits.length; i++) {
      contextLines.push("[" + hits[i].shelf + "#" + hits[i].id + " | " + hits[i].topic + "] " + hits[i].fullText);
    }

    var effort = this.effort !== null ? this.effort : (hits.length > 0 ? "low" : "medium");
    var prof = this.pm.profile;
    var platoUnlockBlock = "";
    if (this.platoUnlocker && (hits.length === 0 || retrieval.relGap < 0.25)) {
      var unlock = this.platoUnlocker.buildUnlockAugmentation(q);
      if (unlock && unlock.unlocked) {
        platoUnlockBlock = unlock.promptBlock + "\n\n";
        if (unlock.plk1Base64 && this.inkling && this.inkling.supportsPlatoKey) {
          this.inkling.pendingPlatoKey = unlock.plk1Base64;
        }
      }
    }
    var userMsg =
      "Learner mode: " + prof.mode + " | Mastered: " + (prof.masteredTopics.length ? prof.masteredTopics.join(", ") : "none") + "\n" +
      (contextLines.length ? ("Verified Excerpts:\n" + contextLines.join("\n") + "\n\n") : "No local excerpts found.\n\n") +
      platoUnlockBlock +
      "Question: " + q;
    var baseMessages = [
      { role: "system", content: this.systemPrompt },
      { role: "user", content: userMsg }
    ];

    function attachExecMeta(obj, executions, toolTurns) {
      if (self.codeExec) {
        obj.executions = executions;
        obj.toolTurns = toolTurns;
      }
      return obj;
    }

    function verifiedExecText(executions) {
      var parts = [], k, ex;
      for (k = 0; k < executions.length; k++) {
        ex = executions[k];
        if (ex && ex.result && ex.result.ok && ex.result.stdout) parts.push(ex.result.stdout);
      }
      return parts.join(" ");
    }

    function finalizeDraft(messages, draft, executions, toolTurns) {
      var execUsed = executions.length > 0;
      if (hits.length === 0) {
        var lastOk = execUsed && !!(executions[executions.length - 1].result && executions[executions.length - 1].result.ok);
        var pathStr = execUsed
          ? ("Evelyn CodeExec + Inkling (" + executions.length + " run" + (executions.length === 1 ? "" : "s") + ")")
          : ("Inkling (" + effort + ", ungrounded)");
        finish(null, attachExecMeta({
          answer: draft, path: pathStr, verified: execUsed ? lastOk : false, inklingCalled: true, hits: 0
        }, executions, toolTurns));
        return;
      }
      var extraNums = execUsed ? (q + " " + verifiedExecText(executions)) : q;
      var bad = verifyNumbersAgainstHits(draft, hits, extraNums), badCites = verifyCitationsAgainstHits(draft, hits);
      if (bad.length === 0 && badCites.length === 0) {
        var okPath = execUsed
          ? ("Evelyn RAG + CodeExec + Inkling (" + effort + ", " + executions.length + " run" + (executions.length === 1 ? "" : "s") + ")")
          : ("Evelyn RAG + Inkling (" + effort + ")");
        finish(null, attachExecMeta({
          answer: draft, path: okPath, verified: true, inklingCalled: true, hits: hits.length
        }, executions, toolTurns));
        return;
      }
      var repair = messages.concat([
        { role: "assistant", content: draft },
        {
          role: "user",
          content: "Checker warning: " +
            (bad.length ? "number(s) [" + bad.join(", ") + "] do not appear in the verified excerpts. " : "") +
            (badCites.length ? "source(s) [" + badCites.join(", ") + "] are not among the excerpts. " : "") +
            "Rewrite concisely using only verified numbers and sources, or state what is missing."
        }
      ]);
      self.inkling.chat(repair, "low", function (err2, fixed) {
        if (err2) {
          finish(null, attachExecMeta({
            answer: contextLines.join("\n"), path: "Clamped to Evelyn Source", verified: true,
            inklingCalled: true, hits: hits.length, badNumbers: bad, badCitations: badCites
          }, executions, toolTurns));
          return;
        }
        var still = verifyNumbersAgainstHits(fixed, hits, extraNums).concat(verifyCitationsAgainstHits(fixed, hits));
        finish(null, attachExecMeta({
          answer: still.length === 0 ? fixed : contextLines.join("\n"),
          path: still.length === 0 ? "Evelyn RAG + Inkling (self-corrected)" : "Clamped to Evelyn Source",
          verified: true, inklingCalled: true, hits: hits.length, badNumbers: bad, badCitations: badCites, stillBad: still
        }, executions, toolTurns));
      });
    }

    function runTurn(messages, toolTurn, executions) {
      var turnEffort = toolTurn === 0 ? effort : "low";
      self.inkling.chat(messages, turnEffort, function (err, draft) {
        if (err) { finish(err); return; }
        if (self.codeExec && CodeExec && toolTurn < self.maxToolTurns) {
          var reqs = CodeExec.parseCodeExecRequests(draft);
          if (reqs.length > 0) {
            self._execSequence(reqs, toolTurn + 1, function (errEx, ran) {
              if (errEx) { finish(errEx); return; }
              var blocks = [], j;
              for (j = 0; j < ran.length; j++) {
                executions.push(ran[j]);
                blocks.push(CodeExec.formatExecResult(ran[j].result));
              }
              var nextMessages = messages.concat([
                { role: "assistant", content: draft },
                {
                  role: "user",
                  content: blocks.join("\n\n") +
                    "\n\nInspect the execution output above. If there was an error or timeout, fix the code and run it again; otherwise provide the concise verified final answer."
                }
              ]);
              runTurn(nextMessages, toolTurn + 1, executions);
            });
            return;
          }
        }
        finalizeDraft(messages, draft, executions, toolTurn);
      });
    }

    runTurn(baseMessages, 0, []);
  };

  var API = {
    InklingClient: InklingClient,
    EvelynInklingAgent: EvelynInklingAgent,
    verifyNumbersAgainstHits: verifyNumbersAgainstHits,
    verifyCitationsAgainstHits: verifyCitationsAgainstHits,
    numbersOf: numbersOf,
    tryArithmetic: tryArithmetic,
    derivedNumbers: derivedNumbers,
    effortFields: effortFields
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynInkling = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
