/* evelyn_gguf_driver.js - Evelyn drives a local llama-server / OpenAI-compatible streaming server.
   Upgrades:
     - splitEvent(ev) separates reasoning_content from answer content.
     - maxReasoningChars circuit breaker: aborts thinking spirals before burning the whole budget.
     - Pluggable formatEffort (works with Inkling, Qwen, Nemotron, Muse).
     - asChatClient(opts): drop-in adapter with .chat(messages, effort, cb) for EvelynCodeLoop.
     - Browser fetch() + ReadableStream SSE path (no Node http required).
     - Magnitude engine: OpenAI chat path, reserved output budget, refuse-instead-of-truncate
       (cascade/grammar/loop breaker stay here; token rate comes from Magnitude). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var http = isNode ? require("http") : null;
  var effortFields = isNode ? require("./evelyn_inkling_agent.js").effortFields : null;

  /* Estimate tokens from chat messages / prompt (4 chars ≈ 1 token). */
  function estimateTokens(text) {
    return Math.ceil(String(text || "").length / 4);
  }

  function estimateMessagesTokens(messages) {
    var n = 0, i, m;
    for (i = 0; i < (messages || []).length; i++) {
      m = messages[i] || {};
      n += estimateTokens(m.content) + 4; /* role + framing */
    }
    return n;
  }

  /* Context budget: reserve output tokens up front; refuse when prompt + reserve will not fit.
     Never silently truncates the prompt (Overmind / Magnitude rule). */
  function checkContextBudget(opts) {
    opts = opts || {};
    var ctx = opts.contextTokens || 0;
    if (!ctx || ctx <= 0) return { ok: true, reason: null };
    var softRatio = opts.softCapRatio !== undefined ? opts.softCapRatio : 0.9;
    var reserveOut = opts.reservedOutputTokens !== undefined ? opts.reservedOutputTokens : 8192;
    if (reserveOut > ctx) reserveOut = Math.max(256, Math.floor(ctx * 0.25));
    var promptTok = opts.promptTokens;
    if (promptTok === undefined || promptTok === null) {
      promptTok = opts.messages ? estimateMessagesTokens(opts.messages) : estimateTokens(opts.prompt);
    }
    var hardLimit = Math.floor(ctx * softRatio);
    var room = hardLimit - reserveOut;
    if (promptTok > room) {
      return {
        ok: false,
        reason: "context_length_exceeded",
        promptTokens: promptTok,
        reservedOutputTokens: reserveOut,
        softCapTokens: hardLimit,
        contextTokens: ctx,
        availableForPrompt: Math.max(0, room)
      };
    }
    return {
      ok: true,
      reason: null,
      promptTokens: promptTok,
      reservedOutputTokens: reserveOut,
      softCapTokens: hardLimit,
      contextTokens: ctx,
      availableForPrompt: room
    };
  }

  function buildGroundedGrammar(hits) {
    var citeRule = hits && hits.length
      ? hits.map(function (h) { return '"\\"' + h.shelf + "#" + h.id + '\\""'; }).join(" | ")
      : '"\\"none\\""';
    return [
      'root   ::= "{" ws "\\"answer\\"" ws ":" ws string "," ws "\\"sources\\"" ws ":" ws "[" ws cites? ws "]" ws "}"',
      'cites  ::= cite ("," ws cite)*',
      'cite   ::= ' + citeRule,
      'string ::= "\\"" ([^"\\\\\\n] | "\\\\" ["\\\\nrt])* "\\""',
      'ws     ::= [ \\t\\n]*'
    ].join("\n");
  }

  /* Contiguous tail periodicity only. Legitimate repeated HTML cards / Three.js
     object blocks share 48-char substrings non-contiguously and must NOT abort.
     repeats = extra copies beyond the first (1 means 2 total, 2 means 3 total).
     len is a soft preference; periods up to floor(n/need) are still checked so a
     phrase longer than len (e.g. 62 chars with len=48) is still caught. */
  function isHarmlessRepeatUnit(unit) {
    var u = String(unit || "");
    if (!u) return true;
    /* Comment / HTML / CSS dividers and pure whitespace are legitimate scaffolding. */
    if (new RegExp("^[\\s=\\-*#_/~.|" + String.fromCharCode(96) + "~]+$").test(u)) return true;
    if (/^\/\*[=*\s\-]+(?:\*\/)?$/.test(u)) return true;
    if (/^<!--[=*\s\-]+(?:-->)?$/.test(u)) return true;
    if (/^(?:\/\/[=*\s\-]+)+$/.test(u)) return true;
    return false;
  }

  function loopDetected(text, len, repeats) {
    text = String(text || "");
    var n = text.length;
    if (n < 72) return false;
    var need = (repeats === undefined || repeats === null) ? 3 : Math.max(2, (repeats | 0) + 1);
    var minP = 24;
    var maxP = Math.floor(n / need);
    var p, k, unit, ok;
    for (p = minP; p <= maxP; p++) {
      if (n < p * need) continue;
      unit = text.slice(n - p);
      if (isHarmlessRepeatUnit(unit)) continue;
      ok = true;
      for (k = 1; k < need; k++) {
        if (text.slice(n - (k + 1) * p, n - k * p) !== unit) { ok = false; break; }
      }
      if (ok) return true;
    }
    /* Short cycle (8..23) — honour loopReps (need), not a hardcoded 6. */
    var shortNeed = Math.max(need + 2, 4);
    var shortMax = Math.min(minP - 1, len || 160);
    for (p = 8; p <= shortMax; p++) {
      if (n < p * shortNeed) continue;
      var u2 = text.slice(n - p), good = true, j;
      if (isHarmlessRepeatUnit(u2)) continue;
      for (j = 1; j < shortNeed; j++) {
        if (text.slice(n - (j + 1) * p, n - j * p) !== u2) { good = false; break; }
      }
      if (good) return true;
    }
    return false;
  }

  function splitEvent(ev) {
    if (typeof ev.content === "string") return { reasoning: "", content: ev.content };
    var c = ev.choices && ev.choices[0];
    if (c && c.delta) {
      var d = c.delta;
      return {
        reasoning: typeof d.reasoning_content === "string" ? d.reasoning_content : "",
        content: typeof d.content === "string" ? d.content : ""
      };
    }
    return null;
  }

  function tokenOfEvent(ev) {
    var sp = splitEvent(ev);
    if (!sp) return null;
    return sp.reasoning + sp.content;
  }

  function EvelynInklingDriver(opts) {
    opts = opts || {};
    this.host = opts.host || "127.0.0.1";
    this.port = opts.port || 8080;
    this.model = opts.model || "inkling-2-mini";
    this.store = opts.offsetStore || null;
    this.tinyModel = opts.tinyModel || null;
    this.formatEffort = typeof opts.formatEffort === "function" ? opts.formatEffort : effortFields;
    this.thinkEndTag = opts.thinkEndTag || "</think>";
    this.prefetchCache = Object.create(null);
    this.loopWindow = opts.loopWindow || 48;
    this.loopRepeats = opts.loopRepeats || 2;
    this.maxReasoningChars = opts.maxReasoningChars || 0; /* 0 = disabled */
    this.timeoutMs = opts.timeoutMs || 180000;
    /* PhoneBorg ADR-024 two-phase timeouts (dzaczek/phoneborg, Apache-2.0):
       firstTokenTimeoutMs bounds prefill before byte 1 (retryable on another node);
       idleTimeoutMs bounds silence between streamed chunks (reset on every chunk).
       0 keeps legacy single timeoutMs behaviour. */
    this.firstTokenTimeoutMs = opts.firstTokenTimeoutMs || 0;
    this.idleTimeoutMs = opts.idleTimeoutMs || 0;
    /* engine: "llama" | "magnitude" | "atomic" — Magnitude is OpenAI chat + context budget. */
    this.engine = opts.engine || "llama";
    this.contextTokens = opts.contextTokens || 0;
    if (!this.contextTokens && (opts.elastic || opts.ctxMode || opts.maxCtx)) {
      try {
        var El = isNode ? require("./evelyn_elastic_ctx.js") : root.EvelynElasticCtx;
        if (El) {
          var planned = El.planContextWindow({ mode: opts.ctxMode || "auto", maxCtx: opts.maxCtx, spec: opts.kvSpec || { L: 24, kvHeads: 8, headDim: 128, quant: "q4" } });
          this.contextTokens = planned.ctx;
          this.elasticPlan = planned;
        }
      } catch (eEl) { /* the driver still runs with an unset budget */ }
    }
    this.softCapRatio = opts.softCapRatio !== undefined ? opts.softCapRatio : 0.9;
    this.reservedOutputTokens = opts.reservedOutputTokens !== undefined ? opts.reservedOutputTokens : 8192;
    this.chatOnly = opts.chatOnly !== undefined ? !!opts.chatOnly : (this.engine === "magnitude");
    this.basePath = opts.basePath || ""; /* e.g. "" or "/v1" already in path */
    this.loras = opts.loras || null; /* optional; the standalone engine does not use these */
  }

  /* Build a driver pointed at a local Magnitude OpenAI-compatible server.
     Cascade, grammar, reasoning-loop breaker stay in this driver; kernels/drafter live in Magnitude. */
  function createMagnitudeDriver(opts) {
    opts = opts || {};
    return new EvelynInklingDriver({
      host: opts.host || "127.0.0.1",
      port: opts.port || 8080,
      model: opts.model || "magnitude",
      offsetStore: opts.offsetStore || null,
      formatEffort: opts.formatEffort,
      thinkEndTag: opts.thinkEndTag || "</think>",
      maxReasoningChars: opts.maxReasoningChars !== undefined ? opts.maxReasoningChars : 10000,
      timeoutMs: opts.timeoutMs || 180000,
      engine: "magnitude",
      chatOnly: true,
      contextTokens: opts.contextTokens || 0,
      softCapRatio: opts.softCapRatio !== undefined ? opts.softCapRatio : 0.9,
      reservedOutputTokens: opts.reservedOutputTokens !== undefined ? opts.reservedOutputTokens : 8192,
      loopWindow: opts.loopWindow,
      loopRepeats: opts.loopRepeats
    });
  }

  EvelynInklingDriver.prototype.checkBudget = function (opts) {
    return checkContextBudget({
      contextTokens: (opts && opts.contextTokens !== undefined) ? opts.contextTokens : this.contextTokens,
      softCapRatio: (opts && opts.softCapRatio !== undefined) ? opts.softCapRatio : this.softCapRatio,
      reservedOutputTokens: (opts && opts.reservedOutputTokens !== undefined) ? opts.reservedOutputTokens : this.reservedOutputTokens,
      messages: opts && opts.messages,
      prompt: opts && opts.prompt,
      promptTokens: opts && opts.promptTokens
    });
  };

  EvelynInklingDriver.prototype.slotAction = function (slotId, action, filename, cb) {
    var finished = false;
    function done(err, res) { if (finished) return; finished = true; cb(err, res); }
    if (action !== "save" && action !== "restore" && action !== "erase") { done(new Error("slot action is save, restore or erase")); return; }
    var body = JSON.stringify(action === "erase" ? {} : { filename: filename });
    if (!http) {
      if (typeof fetch !== "function") { done(new Error("needs Node http or browser fetch")); return; }
      var sUrl = "http://" + this.host + ":" + this.port + "/slots/" + slotId + "?action=" + action;
      fetch(sUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: body })
        .then(function (r) { return r.text().then(function (t) {
          var j = null; try { j = JSON.parse(t); } catch (e) {}
          if (r.status >= 400 || (j && j.error)) done(new Error("slot " + action + " failed " + r.status + ": " + t.slice(0, 160)));
          else done(null, j || t);
        }); })
        .catch(done);
      return;
    }
    var req = http.request({
      hostname: this.host, port: this.port, path: "/slots/" + slotId + "?action=" + action, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    }, function (res) {
      var chunks = [];
      res.on("data", function (d) { chunks.push(d); });
      res.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8"), json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        if (res.statusCode >= 400 || (json && json.error)) {
          done(new Error("slot " + action + " failed " + res.statusCode + ": " + String(json && json.error ? (json.error.message || json.error) : text).slice(0, 160)));
          return;
        }
        done(null, json || text);
      });
    });
    req.setTimeout(this.timeoutMs, function () { req.destroy(new Error("slot request timed out")); });
    req.on("error", done);
    req.write(body);
    req.end();
  };

  EvelynInklingDriver.prototype.probeSlots = function (cb) {
    this.slotAction(0, "restore", "__evelyn_probe_missing__.bin", function (err) {
      if (!err) { cb(null, { supported: true, status: 200, message: "restore answered" }); return; }
      var m = String(err.message || err), st = /slot restore failed (\d+)/.exec(m);
      if (!st) { cb(err); return; }
      cb(null, { supported: Number(st[1]) !== 501, status: Number(st[1]), message: m.slice(0, 160) });
    });
  };

  EvelynInklingDriver.prototype.checkpoint = function (slotId, name, cb) { this.slotAction(slotId, "save", name, cb); };
  EvelynInklingDriver.prototype.rewind = function (slotId, name, cb) { this.slotAction(slotId, "restore", name, cb); };
  EvelynInklingDriver.prototype.buildGroundedGrammar = function (hits) { return buildGroundedGrammar(hits); };

  EvelynInklingDriver.prototype.streamWithDriver = function (opts, cb) {
    var self = this, finished = false, aborted = null, req = null;
    function done(err, result) { if (finished) return; finished = true; cb(err, result); }
    var chat = !!opts.messages;
    /* Magnitude (and chatOnly engines) speak OpenAI chat; convert a bare prompt. */
    if (!chat && this.chatOnly && opts.prompt) {
      chat = true;
      opts = {
        messages: [
          { role: "system", content: opts.system || "You are a careful assistant." },
          { role: "user", content: opts.prompt }
        ],
        model: opts.model,
        maxTokens: opts.maxTokens,
        temperature: opts.temperature,
        effort: opts.effort,
        extra: opts.extra,
        grammar: opts.grammar,
        loopWindow: opts.loopWindow,
        loopRepeats: opts.loopRepeats,
        maxReasoningChars: opts.maxReasoningChars,
        onToken: opts.onToken,
        slotId: opts.slotId,
        contextTokens: opts.contextTokens,
        reservedOutputTokens: opts.reservedOutputTokens,
        softCapRatio: opts.softCapRatio,
        enableThinking: opts.enableThinking
      };
    }

    /* Refuse before the call when prompt + reserved answer will not fit. */
    var budget = this.checkBudget({
      messages: chat ? opts.messages : null,
      prompt: chat ? null : opts.prompt,
      contextTokens: opts.contextTokens,
      reservedOutputTokens: opts.reservedOutputTokens,
      softCapRatio: opts.softCapRatio
    });
    if (!budget.ok) {
      done(new Error("context_length_exceeded: prompt " + budget.promptTokens +
        " + reserve " + budget.reservedOutputTokens + " exceeds soft cap " + budget.softCapTokens));
      return;
    }

    var body = {
      stream: true,
      temperature: opts.temperature !== undefined ? opts.temperature : 0.4
    };
    /* llama.cpp / Atomic Engine slot + prompt-cache fields; Magnitude ignores unknown keys. */
    if (this.engine !== "magnitude") {
      body.id_slot = opts.slotId || 0;
      body.cache_prompt = true;
    }
    if (chat) {
      body.model = opts.model || this.model;
      body.messages = opts.messages;
      body.max_tokens = opts.maxTokens || 512;
      body.stream_options = { include_usage: true };
      /* Overmind rule: thinking off when the task is the answer (default for Magnitude). */
      if (this.engine === "magnitude" && opts.enableThinking !== true) {
        body.chat_template_kwargs = body.chat_template_kwargs || {};
        body.chat_template_kwargs.enable_thinking = false;
      }
    } else {
      body.prompt = opts.prompt;
      body.n_predict = opts.maxTokens || 512;
    }
    var fmt = this.formatEffort || effortFields;
    if (fmt && this.engine !== "magnitude") {
      var ef = fmt(opts.effort !== undefined ? opts.effort : 0.25, opts.extra || null), ek;
      for (ek in ef) body[ek] = ef[ek];
    } else if (fmt && this.engine === "magnitude" && opts.effort !== undefined) {
      /* Magnitude still accepts temperature; map numeric effort lightly. */
      if (typeof opts.effort === "number") body.temperature = Math.min(1, Math.max(0, opts.effort));
    }
    if (opts.grammar && this.engine !== "magnitude") body.grammar = opts.grammar;
    var loraRows = loraRequest(opts.loras || this.loras);
    if (loraRows) body.lora = loraRows;
    var payload = JSON.stringify(body);

    var winLen = opts.loopWindow || this.loopWindow, reps = opts.loopRepeats || this.loopRepeats;
    var maxReason = opts.maxReasoningChars !== undefined ? opts.maxReasoningChars : this.maxReasoningChars;
    var fullText = "", reasoningText = "", contentText = "", recent = [], events = 0;
    var lastPrefetchAt = 0, lastLoopCheck = 0, finalOutput = "", usage = null;
    var sseBuf = "";
    var tStart = Date.now(), ttftMs = null, timings = null, finishReason = null;

    function looksLikeRawThinking(s) {
      return /<\|content_thinking\|>|<\|message_model\|>|<think>/i.test(String(s || ""));
    }

    function result() {
      /* Never leak raw thinking tags into contentText (defeats autoRethinkOff). */
      var safeFinal = (finalOutput && !looksLikeRawThinking(finalOutput) && !contentText) ? finalOutput : "";
      return {
        text: fullText || safeFinal,
        contentText: contentText || safeFinal,
        reasoningText: reasoningText,
        aborted: aborted,
        finishReason: finishReason || aborted || null,
        prefetched: Object.keys(self.prefetchCache),
        events: events,
        usage: usage,
        fromFinalEvent: !fullText && !!safeFinal,
        ttftMs: ttftMs,
        timings: timings,
        promptTps: timings && timings.prompt_n && timings.prompt_ms ? (timings.prompt_n * 1000 / timings.prompt_ms) : null,
        decodeTps: timings && timings.predicted_n && timings.predicted_ms ? (timings.predicted_n * 1000 / timings.predicted_ms) : null,
        cacheN: timings && (timings.cache_n !== undefined) ? timings.cache_n : (usage && usage.prompt_tokens_cached),
        predictedN: timings && timings.predicted_n !== undefined ? timings.predicted_n : (usage && usage.completion_tokens)
      };
    }

    function abortStream() {
      if (req) req.destroy();
    }

    function onChunkText(str, abortFn) {
      if (finished) return;
      sseBuf += str;
      var lines = sseBuf.split("\n");
      sseBuf = lines.pop();
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].replace(/\r$/, "").trim();
        if (line.indexOf("data:") !== 0) continue;
        var data = line.slice(5).replace(/^\s+/, "");
        if (data === "[DONE]") continue;
        var ev;
        try { ev = JSON.parse(data); } catch (e) { continue; }
        events++;
        if (ev.usage) usage = ev.usage;
        if (ev.timings) timings = ev.timings;
        if (ev.__lmstudio && typeof ev.__lmstudio.model_output === "string") finalOutput = ev.__lmstudio.model_output;
        /* Capture OpenAI-compatible finish_reason from the SSE stream. */
        if (ev.choices && ev.choices[0] && ev.choices[0].finish_reason) {
          finishReason = ev.choices[0].finish_reason;
        } else if (ev.stop_type) {
          finishReason = String(ev.stop_type);
        }
        var sp = splitEvent(ev);
        if (!sp) continue;
        var tok = sp.reasoning + sp.content;
        if (!tok) continue;
        if (ttftMs === null) ttftMs = Date.now() - tStart;
        reasoningText += sp.reasoning;
        contentText += sp.content;
        fullText += tok;
        recent.push(tok);
        if (recent.length > 64) recent.shift();
        if (opts.onToken) opts.onToken(tok, sp);

        /* A. Speculative shelf prefetch while thinking */
        if (self.store && /\s$/.test(tok) && fullText.length - lastPrefetchAt >= 40) {
          lastPrefetchAt = fullText.length;
          var tail = recent.slice(-16).join("");
          var pre = self.store.searchFull(tail, 1);
          if (pre.length) self.prefetchCache[pre[0].shelf + "#" + pre[0].id] = pre[0];
        }

        /* B. Reasoning-budget circuit breaker */
        if (maxReason > 0 && contentText.length === 0 && reasoningText.length >= maxReason) {
          aborted = "reasoning_budget";
          if (abortFn) abortFn(); else abortStream();
          done(null, result());
          return;
        }

        /* C. Repetition loop cut */
        if (fullText.length - lastLoopCheck >= 8 && (lastLoopCheck = fullText.length, loopDetected(fullText, winLen, reps))) {
          aborted = "loop_detected";
          if (abortFn) abortFn(); else abortStream();
          done(null, result());
          return;
        }
      }
    }

    if (!http) {
      if (typeof fetch !== "function") { done(new Error("needs Node http or browser fetch")); return; }
      var url = "http://" + this.host + ":" + this.port + (chat ? "/v1/chat/completions" : "/completion");
      var ctl = (typeof AbortController === "function") ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, this.timeoutMs) : null;
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, signal: ctl ? ctl.signal : undefined })
        .then(function (res) {
          if (res.status >= 400) return res.text().then(function (t) { done(new Error("server answered " + res.status + ": " + t.slice(0, 200))); });
          if (!res.body || typeof res.body.getReader !== "function") {
            return res.text().then(function (t) { onChunkText(t, function () {}); done(null, result()); });
          }
          var reader = res.body.getReader(), dec = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
          function pump() {
            reader.read().then(function (step) {
              if (finished) return;
              if (step.done) { if (timer) clearTimeout(timer); done(null, result()); return; }
              var txt = dec ? dec.decode(step.value, { stream: true }) : String.fromCharCode.apply(null, step.value);
              onChunkText(txt, function () { if (ctl) ctl.abort(); });
              if (!finished) pump();
            }).catch(function (e) {
              if (timer) clearTimeout(timer);
              if (aborted) done(null, result()); else done(e);
            });
          }
          pump();
        })
        .catch(function (e) {
          if (timer) clearTimeout(timer);
          if (aborted) done(null, result()); else done(e);
        });
      return;
    }

    var firstLimit = (opts.firstTokenTimeoutMs !== undefined ? opts.firstTokenTimeoutMs : this.firstTokenTimeoutMs) || 0;
    var idleLimit = (opts.idleTimeoutMs !== undefined ? opts.idleTimeoutMs : this.idleTimeoutMs) || this.timeoutMs;
    var twoPhaseTimer = null, sawAnyByte = false;
    function clearTwoPhaseTimer() { if (twoPhaseTimer) { clearTimeout(twoPhaseTimer); twoPhaseTimer = null; } }
    function armIdleTimer() {
      if (firstLimit <= 0) return;
      clearTwoPhaseTimer();
      twoPhaseTimer = setTimeout(function () {
        var eIdle = new Error("stream idle timeout (" + idleLimit + " ms silence)");
        eIdle.phase = "stream_idle";
        eIdle.retryable = false;
        req.destroy(eIdle);
      }, idleLimit);
    }

    req = http.request({
      hostname: this.host, port: this.port, path: chat ? "/v1/chat/completions" : "/completion", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
    }, function (res) {
      if (res.statusCode >= 400) {
        clearTwoPhaseTimer();
        var eb = [];
        res.on("data", function (d) { eb.push(d); });
        res.on("end", function () {
          var e5 = new Error("server answered " + res.statusCode + ": " + Buffer.concat(eb).toString("utf8").slice(0, 200));
          e5.retryable = res.statusCode >= 500;
          done(e5);
        });
        return;
      }
      res.on("data", function (chunk) {
        if (finished) return;
        sawAnyByte = true;
        armIdleTimer();
        onChunkText(chunk.toString("utf8"), abortStream);
      });
      res.on("end", function () { clearTwoPhaseTimer(); done(null, result()); });
      res.on("error", function (err) { clearTwoPhaseTimer(); done(aborted ? null : err, aborted ? result() : undefined); });
    });
    if (firstLimit > 0) {
      twoPhaseTimer = setTimeout(function () {
        if (!sawAnyByte) {
          var eFirst = new Error("first-token timeout (" + firstLimit + " ms)");
          eFirst.phase = "first_token";
          eFirst.retryable = true;
          req.destroy(eFirst);
        }
      }, firstLimit);
    } else {
      req.setTimeout(this.timeoutMs, function () { req.destroy(new Error("stream timed out")); });
    }
    req.on("error", function (err) { clearTwoPhaseTimer(); if (aborted) done(null, result()); else done(err); });
    req.write(payload);
    req.end();
  };

  /* Parse llama-server Prometheus /metrics text into a flat gauge map.
     Recognises llamacpp:engine_memory_* and related Atomic Engine gauges. */
  function parseEngineMetrics(text) {
    var out = {}, lines = String(text || "").split("\n"), i, m, name, val;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === "#") continue;
      m = /^([A-Za-z0-9_:.]+)(?:\{[^}]*\})?\s+([-+0-9.eE]+)\s*$/.exec(line);
      if (!m) continue;
      name = m[1].replace(/^llamacpp:/, "");
      val = Number(m[2]);
      if (!isFinite(val)) continue;
      out[name] = val;
      /* Also keep short aliases for the engine_memory_* family. */
      if (name.indexOf("engine_memory_") === 0) out[name.slice("engine_memory_".length)] = val;
    }
    return out;
  }

  function diffEngineMetrics(before, after) {
    before = before || {}; after = after || {};
    function g(obj, keys) {
      var i, k;
      for (i = 0; i < keys.length; i++) { k = keys[i]; if (obj[k] !== undefined) return obj[k]; }
      return null;
    }
    var peakKeys = ["budget_high_water_bytes", "engine_memory_budget_high_water_bytes", "peak_managed_bytes"];
    var readKeys = ["expert_logical_read_bytes", "engine_memory_expert_logical_read_bytes"];
    var missKeys = ["expert_cache_misses", "engine_memory_expert_cache_misses"];
    var usedKeys = ["budget_used_bytes", "engine_memory_budget_used_bytes"];
    var appliedKeys = ["budget_applied_bytes", "engine_memory_budget_applied_bytes"];
    var peakA = g(after, peakKeys), peakB = g(before, peakKeys);
    var readA = g(after, readKeys), readB = g(before, readKeys);
    var missA = g(after, missKeys), missB = g(before, missKeys);
    return {
      peakManagedBytes: peakA,
      peakManagedDelta: (peakA !== null && peakB !== null) ? (peakA - peakB) : null,
      expertLogicalReadBytes: (readA !== null && readB !== null) ? (readA - readB) : readA,
      expertCacheMisses: (missA !== null && missB !== null) ? (missA - missB) : missA,
      budgetUsedBytes: g(after, usedKeys),
      budgetAppliedBytes: g(after, appliedKeys),
      policyMode: after.policy_mode !== undefined ? after.policy_mode : after.engine_memory_policy_mode,
      pressureLevel: after.pressure_level !== undefined ? after.pressure_level : after.engine_memory_pressure_level,
      before: before,
      after: after
    };
  }

  EvelynInklingDriver.prototype.readEngineMetrics = function (cb) {
    var self = this, finished = false;
    function done(err, res) { if (finished) return; finished = true; cb(err, res); }
    if (!http) {
      if (typeof fetch !== "function") { done(new Error("needs Node http or browser fetch")); return; }
      fetch("http://" + this.host + ":" + this.port + "/metrics")
        .then(function (r) { return r.text().then(function (t) {
          if (r.status >= 400) done(new Error("/metrics answered " + r.status));
          else done(null, parseEngineMetrics(t));
        }); })
        .catch(done);
      return;
    }
    var req = http.request({
      hostname: this.host, port: this.port, path: "/metrics", method: "GET"
    }, function (res) {
      var chunks = [];
      res.on("data", function (d) { chunks.push(d); });
      res.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 400) done(new Error("/metrics answered " + res.statusCode + ": " + text.slice(0, 120)));
        else done(null, parseEngineMetrics(text));
      });
    });
    req.setTimeout(this.timeoutMs, function () { req.destroy(new Error("/metrics timed out")); });
    req.on("error", done);
    req.end();
  };

  EvelynInklingDriver.prototype.diffEngineMetrics = function (before, after) {
    return diffEngineMetrics(before, after);
  };

  /* Drop-in .chat(messages, effort, cb) adapter for EvelynCodeLoop / EvelynInklingAgent.
     When thinking spirals (loop_detected / reasoning_budget) leave zero answer text,
     automatically re-issues the SAME turn once with effort=0 (enable_thinking=false)
     so a small model still gets a chance to emit code without burning a repair round. */
  EvelynInklingDriver.prototype.asChatClient = function (clientOpts) {
    clientOpts = clientOpts || {};
    var self = this;
    var adapter = {
      maxTokens: clientOpts.maxTokens || 3000,
      temperature: clientOpts.temperature !== undefined ? clientOpts.temperature : 0.4,
      maxReasoningChars: clientOpts.maxReasoningChars !== undefined ? clientOpts.maxReasoningChars : self.maxReasoningChars,
      enableThinking: clientOpts.enableThinking === true,
      /* Opt-in: silent effort=0 retry after thinking abort. Off by default so
         CodeLoop's own exhausted/effort schedule remains the recovery path
         (Gate1 upgrade suite asserts calls/exhausted from that path). */
      autoRethinkOff: clientOpts.autoRethinkOff === true,
      lastUsage: null,
      lastRaw: null,
      lastFinish: null,
      lastThinkingChars: 0,
      engine: self.engine,
      chat: function (messages, effort, cb) {
        adapter.lastUsage = null;
        adapter.lastFinish = null;
        adapter.lastThinkingChars = 0;
        var callGrammar = null, callLoras = null;
        if (effort && typeof effort === "object") {
          callGrammar = effort.grammar || null;
          callLoras = effort.loras || null;
          effort = effort.effort;
        }
        function once(eff, allowRetry) {
          self.streamWithDriver({
            messages: messages,
            model: clientOpts.model || self.model,
            effort: eff,
            maxTokens: adapter.maxTokens,
            temperature: adapter.temperature,
            maxReasoningChars: adapter.maxReasoningChars,
            enableThinking: adapter.enableThinking,
            extra: clientOpts.extra || null,
            grammar: callGrammar || clientOpts.grammar || null,
            loras: callLoras || clientOpts.loras || self.loras || null
          }, function (err, r) {
            if (err) { cb(err); return; }
            adapter.lastRaw = { content: r.contentText, reasoning_content: r.reasoningText, aborted: r.aborted, prefetched: r.prefetched };
            adapter.lastUsage = r.usage || { completion_tokens: Math.ceil((r.text || "").length / 4) };
            adapter.lastThinkingChars = r.reasoningText ? r.reasoningText.length : 0;
            var fr = r.finishReason || r.aborted ||
              (r.timings && r.timings.predicted_n >= adapter.maxTokens ? "length" : "stop");
            if (fr === "max_tokens") fr = "length";
            adapter.lastFinish = fr;
            var out = r.contentText || "";
            var empty = !String(out).replace(/\s+/g, "");
            if (empty && allowRetry && adapter.autoRethinkOff &&
                (r.aborted === "reasoning_budget" || r.aborted === "loop_detected" ||
                 (fr === "length" && (r.reasoningText || "").length > 0)) &&
                !(typeof eff === "number" && eff === 0)) {
              adapter._rethinkOff = true;
              return once(0, false);
            }
            if (r.aborted === "reasoning_budget" || r.aborted === "loop_detected") {
              if (empty) {
                cb(new Error("stream aborted (" + r.aborted + "): no answer text"));
                return;
              }
            }
            if (empty) {
              cb(new Error("Inkling sent no answer text (finish: length); reasoning may have filled the budget"));
              return;
            }
            cb(null, out);
          });
        }
        once(effort, true);
      }
    };
    return adapter;
  };

  /* Optional llama-server adapters. The in-page engine never reads this.
     loras: [{ path or id, scale }]. The request field is what a server applies per call.
     loraServerArgs is the process flags (--lora / --lora-scaled) for a server you start yourself. */
  function loraRequest(loras) {
    if (!loras || !loras.length) return null;
    var out = [], i, row, scale;
    for (i = 0; i < loras.length; i++) {
      row = loras[i] || {};
      scale = row.scale != null ? Number(row.scale) : 1;
      out.push({ id: row.id || row.path || "", scale: scale });
    }
    return out;
  }

  function loraServerArgs(loras) {
    var rows = loraRequest(loras), args = [], i;
    if (!rows) return args;
    for (i = 0; i < rows.length; i++) {
      if (!rows[i].id) continue;
      args.push("--lora", rows[i].id);
      if (rows[i].scale !== 1) args.push("--lora-scaled", String(rows[i].scale));
    }
    return args;
  }

  var API = {
    EvelynInklingDriver: EvelynInklingDriver,
    loraRequest: loraRequest,
    loraServerArgs: loraServerArgs,
    createMagnitudeDriver: createMagnitudeDriver,
    checkContextBudget: checkContextBudget,
    estimateTokens: estimateTokens,
    estimateMessagesTokens: estimateMessagesTokens,
    buildGroundedGrammar: buildGroundedGrammar,
    loopDetected: loopDetected,
    splitEvent: splitEvent,
    tokenOfEvent: tokenOfEvent,
    parseEngineMetrics: parseEngineMetrics,
    diffEngineMetrics: diffEngineMetrics
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynGgufDriver = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
