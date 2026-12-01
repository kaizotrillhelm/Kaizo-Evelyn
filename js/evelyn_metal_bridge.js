/* evelyn_metal_bridge.js - Auto-detecting & auto-building localhost bridge to Evelyn's Bare-Metal ROY3 engine
   (c/out/evelyn_metal.exe), with zero-error fallback to pure ES5 js/evelyn_roy3.js.
   Plain ES5, zero dependencies. Works in browser (file:// or http://) and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var T3 = isNode ? require("./evelyn_roy3.js") : root.EvelynRoy3;
  var _cachedBinaryPath = null;
  var _buildAttempted = false;
  var _cachedSilicon = null;
  var _activeSessions = [];
  var _exitHookInstalled = false;

  function installExitCleanup() {
    if (!isNode || _exitHookInstalled || typeof process === "undefined" || !process.on) return;
    _exitHookInstalled = true;
    process.on("exit", function () {
      for (var i = 0; i < _activeSessions.length; i++) {
        try { _activeSessions[i].close(); } catch (_e) {}
      }
      _activeSessions.length = 0;
    });
  }

  function resolveMetalBinary(opts) {
    if (!isNode) return null;
    opts = opts || {};
    var fs = require("fs");
    var path = require("path");
    var cp = require("child_process");
    var rootDir = opts.rootDir || path.resolve(__dirname, "..");
    var cDir = path.join(rootDir, "c");
    var exeName = process.platform === "win32" ? "evelyn_metal.exe" : "evelyn_metal";
    var exePath = path.join(cDir, "out", exeName);

    if (_cachedBinaryPath && fs.existsSync(_cachedBinaryPath) && !opts.forceCheck) {
      return _cachedBinaryPath;
    }

    var needsBuild = !fs.existsSync(exePath);
    if (!needsBuild && opts.checkStale !== false) {
      try {
        var exeMtime = fs.statSync(exePath).mtimeMs;
        var cFiles = ["evelyn_metal.c", "evelyn_roy3.c", "evelyn_roy3_ext.c", "evelyn_x86_jit.c", "evelyn_cpuid.c", "evelyn_roy3.h", "evelyn_roy3_ext.h"];
        for (var i = 0; i < cFiles.length; i++) {
          var sf = path.join(cDir, cFiles[i]);
          if (fs.existsSync(sf) && fs.statSync(sf).mtimeMs > exeMtime + 500) {
            needsBuild = true;
            break;
          }
        }
      } catch (_eSt) {}
    }

    if (needsBuild && opts.autoBuild !== false && !_buildAttempted && fs.existsSync(cDir)) {
      _buildAttempted = true;
      try {
        if (process.platform === "win32") {
          cp.spawnSync("cmd.exe", ["/c", ".\\build.bat"], { cwd: cDir, stdio: "ignore", timeout: 120000 });
        } else {
          cp.spawnSync("make", [], { cwd: cDir, stdio: "ignore", timeout: 120000 });
        }
      } catch (_eB) {}
    }

    if (fs.existsSync(exePath)) {
      _cachedBinaryPath = exePath;
      return exePath;
    }
    return null;
  }

  function probeSiliconSync(opts) {
    if (_cachedSilicon && !(opts && opts.refresh)) return _cachedSilicon;
    var exe = resolveMetalBinary(opts);
    if (!exe) return null;
    try {
      var cp = require("child_process");
      var r = cp.spawnSync(exe, ["--silicon"], { encoding: "utf8", timeout: 8000 });
      if (r.status === 0 && r.stdout) {
        _cachedSilicon = JSON.parse(r.stdout.trim().split(/\r?\n/)[0]);
        return _cachedSilicon;
      }
    } catch (_eS) {}
    return null;
  }

  /* Synchronous one-shot bare-metal ROY3 execution via evelyn_metal CLI (--json) */
  function runMetalThinkSync(modelPath, prompt, maxTokens, opts) {
    opts = opts || {};
    var exe = opts.binaryPath || resolveMetalBinary(opts);
    if (!exe || !isNode || !modelPath) return null;
    var cp = require("child_process");
    var args = [String(modelPath)];
    if (opts.vocabPath) args.push("--vocab", String(opts.vocabPath));
    if (opts.loraPath) args.push("--lora", String(opts.loraPath));
    if (opts.threads && opts.threads > 0) args.push("--threads", String(opts.threads | 0));
    if (opts.maxCtx && opts.maxCtx > 0) args.push("--max-ctx", String(opts.maxCtx | 0));
    if (opts.tier) args.push("--tier", String(opts.tier));
    if (opts.exactF32) args.push("--exact-f32");
    if (opts.syntaxGuard) args.push("--syntax-guard");
    args.push("--prompt", String(prompt || ""), "--max-tokens", String(maxTokens === undefined ? 64 : maxTokens), "--json");
    var r = cp.spawnSync(exe, args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: opts.timeoutMs || 300000
    });
    if (r.status !== 0 || !r.stdout) return null;
    try {
      var lines = r.stdout.trim().split(/\r?\n/);
      var parsed = JSON.parse(lines[lines.length - 1]);
      parsed.backend = "evelyn_metal";
      return parsed;
    } catch (_eJ) {
      return null;
    }
  }

  function parseEndpoint(url) {
    var s = String(url || "http://127.0.0.1:8089");
    var m = /^http:\/\/([^\/:]+)(?::(\d+))?/i.exec(s);
    var host = m ? m[1] : "127.0.0.1";
    var port = m && m[2] ? Number(m[2]) : 8089;
    /* Sovereign safety rule: never talk to non-loopback hosts */
    if (host !== "127.0.0.1" && host !== "localhost") {
      throw new Error("EvelynMetalBridge refuses non-localhost endpoint: " + host);
    }
    return { host: host, port: port, base: "http://" + host + ":" + port };
  }

  function httpJson(method, ep, pathStr, bodyObj, timeoutMs, cb) {
    var payload = bodyObj ? JSON.stringify(bodyObj) : "";
    if (isNode) {
      var http = require("http");
      var done = false;
      var req = http.request({
        hostname: ep.host,
        port: ep.port,
        path: pathStr,
        method: method,
        headers: bodyObj ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload, "utf8")
        } : {}
      }, function (res) {
        var chunks = "";
        res.setEncoding("utf8");
        res.on("data", function (d) { chunks += d; });
        res.on("end", function () {
          if (done) return;
          done = true;
          if (res.statusCode < 200 || res.statusCode >= 300) {
            cb(new Error("HTTP " + res.statusCode));
            return;
          }
          try { cb(null, JSON.parse(chunks)); } catch (e) { cb(e); }
        });
      });
      req.setTimeout(timeoutMs || 2000, function () {
        if (done) return;
        done = true;
        req.destroy();
        cb(new Error("timeout"));
      });
      req.on("error", function (err) {
        if (done) return;
        done = true;
        cb(err);
      });
      if (bodyObj) req.write(payload);
      req.end();
      return;
    }

    if (typeof XMLHttpRequest !== "undefined") {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open(method, ep.base + pathStr, true);
        xhr.timeout = timeoutMs || 2000;
        if (bodyObj) xhr.setRequestHeader("Content-Type", "application/json");
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) return;
          if (xhr.status >= 200 && xhr.status < 300) {
            try { cb(null, JSON.parse(xhr.responseText)); } catch (eX) { cb(eX); }
          } else {
            cb(new Error("XHR status " + xhr.status));
          }
        };
        xhr.ontimeout = function () { cb(new Error("XHR timeout")); };
        xhr.onerror = function () { cb(new Error("XHR unreachable")); };
        xhr.send(bodyObj ? payload : null);
      } catch (eOpen) {
        cb(newErrorFrom(eOpen));
      }
      return;
    }
    cb(new Error("No HTTP transport available"));
  }

  function newErrorFrom(e) {
    return e instanceof Error ? e : new Error(String(e));
  }

  /* Managed persistent 127.0.0.1 bare-metal daemon session (binds ephemeral port 0 by default) */
  function EvelynMetalSession(opts) {
    opts = opts || {};
    this.modelPath = opts.modelPath || "";
    this.vocabPath = opts.vocabPath || "";
    this.loraPath = opts.loraPath || "";
    this.threads = opts.threads || 0;
    this.maxCtx = opts.maxCtx || 0;
    this.exactF32 = !!opts.exactF32;
    this.port = opts.port !== undefined ? (opts.port | 0) : 0;
    this.timeoutMs = opts.timeoutMs || 120000;
    this.proc = null;
    this.ep = null;
    this.ready = false;
    this.readyInfo = null;
    this._waiters = [];
  }

  EvelynMetalSession.prototype.start = function (cb) {
    var self = this;
    if (this.ready && this.ep) { cb(null, this.ep); return; }
    var exe = resolveMetalBinary(this);
    if (!exe || !isNode || !this.modelPath) {
      cb(new Error("Bare-metal binary or modelPath unavailable"));
      return;
    }
    this._waiters.push(cb);
    if (this.proc) return;

    installExitCleanup();
    var cp = require("child_process");
    var args = [this.modelPath];
    if (this.vocabPath) args.push("--vocab", this.vocabPath);
    if (this.loraPath) args.push("--lora", this.loraPath);
    if (this.threads > 0) args.push("--threads", String(this.threads));
    if (this.maxCtx > 0) args.push("--max-ctx", String(this.maxCtx));
    if (this.exactF32) args.push("--exact-f32");
    args.push("--serve", String(this.port));

    var proc = cp.spawn(exe, args, { stdio: ["ignore", "pipe", "pipe"] });
    if (proc.unref) proc.unref();
    this.proc = proc;
    _activeSessions.push(this);

    var buf = "";
    var startTimer = setTimeout(function () {
      if (!self.ready) self._failStart(new Error("evelyn_metal daemon startup timeout"));
    }, 15000);
    if (startTimer.unref) startTimer.unref();

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", function (chunk) {
      if (self.ready) return;
      buf += chunk;
      var m = /EVELYN_METAL_READY\s+(http:\/\/127\.0\.0\.1:\d+)([^\r\n]*)/.exec(buf);
      if (m) {
        clearTimeout(startTimer);
        self.ep = parseEndpoint(m[1]);
        self.ready = true;
        self.readyInfo = m[0];
        var ws = self._waiters.slice(0);
        self._waiters = [];
        for (var i = 0; i < ws.length; i++) ws[i](null, self.ep);
      }
    });
    proc.on("exit", function () {
      clearTimeout(startTimer);
      var wasStarting = !self.ready && self._waiters.length > 0;
      self.proc = null;
      self.ready = false;
      if (wasStarting) self._failStart(new Error("evelyn_metal daemon exited before ready"));
    });
  };

  EvelynMetalSession.prototype._failStart = function (err) {
    this.close();
    var ws = this._waiters.slice(0);
    this._waiters = [];
    for (var i = 0; i < ws.length; i++) ws[i](err);
  };

  EvelynMetalSession.prototype.think = function (prompt, maxTokens, cb) {
    var self = this;
    if (typeof maxTokens === "function") { cb = maxTokens; maxTokens = 64; }
    this.start(function (err, ep) {
      if (err) { cb(err); return; }
      httpJson("POST", ep, "/api/think", { prompt: String(prompt || ""), maxTokens: maxTokens || 64 }, self.timeoutMs, function (errT, res) {
        if (errT) { cb(errT); return; }
        res.backend = "evelyn_metal";
        cb(null, res);
      });
    });
  };

  EvelynMetalSession.prototype.setLora = function (loraPath, cb) {
    var self = this;
    this.start(function (err, ep) {
      if (err) { cb(err); return; }
      httpJson("POST", ep, "/api/lora", { loraPath: String(loraPath || "") }, self.timeoutMs, function (errL, res) {
        if (errL) { cb(errL); return; }
        self.loraPath = String(loraPath || "");
        cb(null, res);
      });
    });
  };

  EvelynMetalSession.prototype.close = function () {
    if (this.proc) {
      try { this.proc.kill(); } catch (_eK) {}
      this.proc = null;
    }
    this.ready = false;
    this.ep = null;
  };

  function EvelynMetalBridge(opts) {
    opts = opts || {};
    this.ep = parseEndpoint(opts.url || "http://127.0.0.1:8089");
    this.fallbackModel = opts.fallbackModel || null;
    this.timeoutMs = opts.timeoutMs || 60000;
    this.probeTimeoutMs = opts.probeTimeoutMs || 400;
    this.modelPath = opts.modelPath || "";
    this.vocabPath = opts.vocabPath || "";
    this.loraPath = opts.loraPath || "";
    this.autoStart = opts.autoStart !== undefined ? !!opts.autoStart : (!!this.modelPath && !opts.url);
    this.managedSession = null;
    this.lastSilicon = null;
    this.metalLive = false;
  }

  EvelynMetalBridge.prototype._ensureManaged = function (cb) {
    var self = this;
    if (!this.autoStart || !isNode || !this.modelPath) {
      cb(new Error("Managed bare-metal autostart disabled"));
      return;
    }
    if (!this.managedSession) {
      this.managedSession = new EvelynMetalSession({
        modelPath: this.modelPath,
        vocabPath: this.vocabPath,
        loraPath: this.loraPath,
        threads: 0,
        timeoutMs: this.timeoutMs
      });
    }
    this.managedSession.start(function (err, ep) {
      if (err) { cb(err); return; }
      self.ep = ep;
      cb(null, ep);
    });
  };

  EvelynMetalBridge.prototype.probe = function (cb) {
    var self = this;
    httpJson("GET", this.ep, "/api/silicon", null, this.probeTimeoutMs, function (err, info) {
      if (!err && info && info.activeTier) {
        self.metalLive = true;
        self.lastSilicon = info;
        cb(null, { live: true, silicon: info });
        return;
      }
      if (self.autoStart && self.modelPath) {
        self._ensureManaged(function (errM, epM) {
          if (errM || !epM) {
            self.metalLive = false;
            cb(null, { live: false, silicon: null });
            return;
          }
          httpJson("GET", epM, "/api/silicon", null, self.probeTimeoutMs, function (err2, info2) {
            if (err2 || !info2 || !info2.activeTier) {
              self.metalLive = false;
              cb(null, { live: false, silicon: null });
              return;
            }
            self.metalLive = true;
            self.lastSilicon = info2;
            cb(null, { live: true, silicon: info2 });
          });
        });
        return;
      }
      self.metalLive = false;
      cb(null, { live: false, silicon: null });
    });
  };

  /* Ask bare-metal daemon first; if offline/unreachable, auto-start if configured or fall back cleanly to pure ES5 Roy3Model! */
  EvelynMetalBridge.prototype.think = function (prompt, maxTokens, cb) {
    var self = this;
    if (typeof maxTokens === "function") { cb = maxTokens; maxTokens = 48; }
    var reqBody = { prompt: String(prompt || ""), maxTokens: maxTokens || 48 };

    function tryFallback(origErr) {
      self.metalLive = false;
      if (!self.fallbackModel || !self.fallbackModel.loaded) {
        cb(origErr || new Error("EvelynMetalBridge offline and no fallback Roy3Model loaded"));
        return;
      }
      try {
        self.fallbackModel.reset();
        var jsRes = self.fallbackModel.thinkWithMargin(String(prompt || ""), maxTokens === undefined ? 48 : maxTokens);
        cb(null, {
          text: jsRes.text,
          steps: jsRes.steps,
          minMargin: jsRes.minMargin,
          avgMargin: jsRes.avgMargin,
          headsProb: jsRes.headsProb || [],
          tier: "JS_ES5_FALLBACK",
          backend: "evelyn_roy3_js"
        });
      } catch (eFb) {
        cb(eFb);
      }
    }

    httpJson("POST", this.ep, "/api/think", reqBody, this.timeoutMs, function (err, res) {
      if (!err && res && typeof res.text === "string") {
        self.metalLive = true;
        res.backend = "evelyn_metal";
        cb(null, res);
        return;
      }
      if (self.autoStart && self.modelPath) {
        self._ensureManaged(function (errM, epM) {
          if (errM || !epM) { tryFallback(err || errM); return; }
          httpJson("POST", epM, "/api/think", reqBody, self.timeoutMs, function (err2, res2) {
            if (!err2 && res2 && typeof res2.text === "string") {
              self.metalLive = true;
              res2.backend = "evelyn_metal";
              cb(null, res2);
              return;
            }
            tryFallback(err2 || err);
          });
        });
        return;
      }
      tryFallback(err);
    });
  };

  EvelynMetalBridge.prototype.close = function () {
    if (this.managedSession) {
      this.managedSession.close();
      this.managedSession = null;
    }
    this.metalLive = false;
  };

  /* OpenAI / EvelynCodeLoop .chat(messages, effort, cb) contract with automatic JS fallback */
  EvelynMetalBridge.prototype.chat = function (messages, effort, cb) {
    if (typeof effort === "function") { cb = effort; effort = null; }
    var prompt = "", i, m;
    messages = messages || [];
    for (i = 0; i < messages.length; i++) {
      m = messages[i];
      if (m && m.role === "user" && m.content) prompt = String(m.content);
    }
    this.think(prompt, 96, function (err, r) {
      if (err) return cb(err);
      cb(null, r.text);
    });
  };

  var API = {
    EvelynMetalBridge: EvelynMetalBridge,
    EvelynMetalSession: EvelynMetalSession,
    resolveMetalBinary: resolveMetalBinary,
    probeSiliconSync: probeSiliconSync,
    runMetalThinkSync: runMetalThinkSync,
    parseEndpoint: parseEndpoint,
    T3: T3
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMetalBridge = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
