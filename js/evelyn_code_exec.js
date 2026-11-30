/* evelyn_code_exec.js - Local multi-runtime code execution runner & agent tool protocol for Evelyn.
   Supports JavaScript (Node), Python, PowerShell, cmd/batch, and bash/sh when available on the host.
   Features:
     - Async (spawn) and sync (spawnSync) execution with stdout/stderr/exitCode/signal/duration capture
     - Configurable timeout with process-tree termination on Windows (taskkill /T /F) and POSIX
     - Isolated temp-directory creation & guaranteed cleanup, plus cwd & optional workspaceRoot confinement
     - Action/tool request parser (<run_code>, <code_exec>, TOOL run_code {...}, fenced run:lang blocks)
     - Context result formatter (<code_exec_result>), MCP ISA / CodeMode registration, and CodeLoop verifier
   Plain ES5, zero external npm dependencies, works in Node and degrades gracefully in file:// browsers. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function" && typeof process !== "undefined" && !!process.versions && !!process.versions.node);
  var fs = isNode ? require("fs") : null;
  var os = isNode ? require("os") : null;
  var path = isNode ? require("path") : null;
  var cp = isNode ? require("child_process") : null;
  var isWin = isNode && process.platform === "win32";

  var DEFAULT_TIMEOUT_MS = 10000;
  var MIN_TIMEOUT_MS = 50;
  var MAX_TIMEOUT_MS = 300000;
  var DEFAULT_MAX_OUTPUT_BYTES = 65536;
  var FENCE = String.fromCharCode(96, 96, 96);

  var LANG_ALIASES = {
    js: "javascript",
    javascript: "javascript",
    node: "javascript",
    nodejs: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    py: "python",
    python: "python",
    python3: "python",
    py3: "python",
    ps: "powershell",
    ps1: "powershell",
    pwsh: "powershell",
    powershell: "powershell",
    cmd: "cmd",
    bat: "cmd",
    batch: "cmd",
    sh: "bash",
    bash: "bash",
    shell: isWin ? "powershell" : "bash"
  };

  var EXT_TO_LANG = {
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".py": "python",
    ".ps1": "powershell",
    ".cmd": "cmd",
    ".bat": "cmd",
    ".sh": "bash"
  };

  var LANG_EXT = {
    javascript: ".js",
    python: ".py",
    powershell: ".ps1",
    cmd: ".cmd",
    bash: ".sh"
  };

  var ALL_LANGUAGES = ["javascript", "python", "powershell", "cmd", "bash"];

  function normalizeLanguage(lang) {
    var key = String(lang || "").trim().toLowerCase();
    if (!key) return null;
    return LANG_ALIASES[key] || null;
  }

  function languageFromPath(filePath) {
    if (!filePath) return null;
    var s = String(filePath).trim().toLowerCase();
    var dot = s.lastIndexOf(".");
    if (dot < 0) return null;
    return EXT_TO_LANG[s.slice(dot)] || null;
  }

  function clampTimeout(ms, fallback) {
    var v = Number(ms);
    if (!isFinite(v) || v <= 0) v = fallback || DEFAULT_TIMEOUT_MS;
    if (v < MIN_TIMEOUT_MS) v = MIN_TIMEOUT_MS;
    if (v > MAX_TIMEOUT_MS) v = MAX_TIMEOUT_MS;
    return Math.floor(v);
  }

  function stripControlChars(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  }

  /* ======================================================================
     1. RUNTIME DETECTION (CACHED PER PROCESS)
     ====================================================================== */
  var _cachedRuntimes = null;

  function probeCommand(cmd, args) {
    if (!isNode || !cp) return null;
    try {
      var r = cp.spawnSync(cmd, args, {
        encoding: "utf8",
        timeout: 2500,
        windowsHide: true,
        shell: false
      });
      if (r.error) return null;
      if (r.status !== 0) return null;
      var out = (String(r.stdout || "") + " " + String(r.stderr || "")).trim();
      var firstLine = out.split(/\r?\n/)[0] || "";
      return { cmd: cmd, version: firstLine.slice(0, 80) };
    } catch (e) {
      return null;
    }
  }

  function detectRuntimes(forceRefresh) {
    if (_cachedRuntimes && !forceRefresh) return _cachedRuntimes;
    var rt = {};
    if (!isNode) {
      rt.javascript = { available: true, language: "javascript", mode: "browser_sandbox", cmd: "Function", version: "browser", ext: ".js" };
      rt.python = { available: false, language: "python", reason: "requires Node runtime" };
      rt.powershell = { available: false, language: "powershell", reason: "requires Node runtime" };
      rt.cmd = { available: false, language: "cmd", reason: "requires Node runtime" };
      rt.bash = { available: false, language: "bash", reason: "requires Node runtime" };
      _cachedRuntimes = rt;
      return rt;
    }

    /* JavaScript (Node) */
    rt.javascript = {
      available: true,
      language: "javascript",
      cmd: process.execPath,
      baseArgs: [],
      version: "node " + process.version,
      ext: ".js"
    };

    /* Python */
    var pyCandidates = isWin
      ? [["python", ["--version"]], ["py", ["-3", "--version"]], ["python3", ["--version"]]]
      : [["python3", ["--version"]], ["python", ["--version"]]];
    var pyFound = null, i;
    for (i = 0; i < pyCandidates.length; i++) {
      var p = probeCommand(pyCandidates[i][0], pyCandidates[i][1]);
      if (p) {
        pyFound = {
          available: true,
          language: "python",
          cmd: pyCandidates[i][0],
          baseArgs: pyCandidates[i][0] === "py" ? ["-3", "-u"] : ["-u"],
          version: p.version || "python",
          ext: ".py"
        };
        break;
      }
    }
    rt.python = pyFound || { available: false, language: "python", reason: "python not found on PATH" };

    /* PowerShell */
    var psCandidates = isWin
      ? [["pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]],
         ["powershell.exe", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]]]
      : [["pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]]];
    var psFound = null;
    for (i = 0; i < psCandidates.length; i++) {
      var ps = probeCommand(psCandidates[i][0], psCandidates[i][1]);
      if (ps) {
        psFound = {
          available: true,
          language: "powershell",
          cmd: psCandidates[i][0],
          baseArgs: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"],
          version: "PowerShell " + (ps.version || ""),
          ext: ".ps1"
        };
        break;
      }
    }
    rt.powershell = psFound || { available: false, language: "powershell", reason: "powershell/pwsh not found" };

    /* Windows cmd.exe */
    if (isWin) {
      var comspec = process.env.ComSpec || "cmd.exe";
      var cm = probeCommand(comspec, ["/d", "/c", "ver"]);
      rt.cmd = cm
        ? { available: true, language: "cmd", cmd: comspec, baseArgs: ["/d", "/c"], version: cm.version || "cmd.exe", ext: ".cmd" }
        : { available: false, language: "cmd", reason: "cmd.exe not found" };
    } else {
      rt.cmd = { available: false, language: "cmd", reason: "Windows only" };
    }

    /* bash / sh */
    var shCandidates = isWin
      ? [["bash", ["--version"]]]
      : [["bash", ["--version"]], ["/bin/sh", ["-c", "echo sh"]]];
    var shFound = null;
    for (i = 0; i < shCandidates.length; i++) {
      var sh = probeCommand(shCandidates[i][0], shCandidates[i][1]);
      if (sh) {
        shFound = {
          available: true,
          language: "bash",
          cmd: shCandidates[i][0],
          baseArgs: [],
          version: sh.version || shCandidates[i][0],
          ext: ".sh"
        };
        break;
      }
    }
    rt.bash = shFound || { available: false, language: "bash", reason: "bash/sh not found" };

    _cachedRuntimes = rt;
    return rt;
  }

  /* ======================================================================
     2. PATH & PROCESS HELPERS
     ====================================================================== */
  function isInsideRoot(targetPath, rootPath) {
    if (!rootPath) return true;
    var rel = path.relative(path.resolve(rootPath), path.resolve(targetPath));
    if (!rel) return true;
    if (rel.indexOf("..") === 0 || path.isAbsolute(rel)) return false;
    return true;
  }

  function safeRmDir(dirPath) {
    if (!isNode || !fs || !dirPath) return;
    try {
      if (fs.rmSync) fs.rmSync(dirPath, { recursive: true, force: true });
      else fs.rmdirSync(dirPath, { recursive: true });
    } catch (e) { /* best-effort cleanup */ }
  }

  function killProcessTree(child) {
    if (!child || !child.pid) return;
    if (isWin && cp) {
      try {
        var tk = cp.spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore"
        });
        if (tk && tk.unref) tk.unref();
      } catch (e) { /* fall through */ }
    }
    try { child.kill("SIGKILL"); } catch (e2) {
      try { child.kill(); } catch (e3) { /* already exited */ }
    }
  }

  function truncateStringBytes(str, maxBytes) {
    var s = String(str || "");
    if (!maxBytes || maxBytes <= 0) return { text: s, truncated: false };
    if (isNode && typeof Buffer !== "undefined") {
      var buf = Buffer.from(s, "utf8");
      if (buf.length <= maxBytes) return { text: s, truncated: false };
      return { text: buf.slice(0, maxBytes).toString("utf8"), truncated: true };
    }
    if (s.length <= maxBytes) return { text: s, truncated: false };
    return { text: s.slice(0, maxBytes), truncated: true };
  }

  function buildErrorSummary(res) {
    if (res.ok) return null;
    if (res.timedOut) return "Execution timed out after " + res.timeoutMs + " ms";
    if (res.spawnError) return res.spawnError;
    var lines = String(res.stderr || "").trim().split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length) {
      var i, errRe = /^(?:[A-Za-z_]*Error|Exception):|\b(?:SyntaxError|ReferenceError|TypeError|RangeError|URIError|EvalError|IndentationError|NameError|ZeroDivisionError|ValueError|ImportError|ModuleNotFoundError|RuntimeError):/i;
      for (i = lines.length - 1; i >= 0; i--) {
        if (errRe.test(lines[i])) return lines[i].slice(0, 260);
      }
      for (i = lines.length - 1; i >= 0; i--) {
        if (!/^Node\.js\s+v\d/i.test(lines[i])) return lines[i].slice(0, 260);
      }
      return lines[0].slice(0, 260);
    }
    return "Exited with code " + String(res.exitCode) + (res.signal ? " (signal " + res.signal + ")" : "");
  }

  /* ======================================================================
     3. BROWSER FALLBACK SANDBOX (ZERO-DEP FILE:// COMPATIBILITY)
     ====================================================================== */
  function runBrowserJs(code, opts) {
    var t0 = Date.now(), logs = [], errs = [];
    var safeConsole = {
      log: function () { logs.push([].slice.call(arguments).join(" ")); },
      info: function () { logs.push([].slice.call(arguments).join(" ")); },
      warn: function () { errs.push([].slice.call(arguments).join(" ")); },
      error: function () { errs.push([].slice.call(arguments).join(" ")); }
    };
    try {
      var fn = new Function("console", "window", "document", "fetch", "XMLHttpRequest", "localStorage",
        "\"use strict\";\n" + String(code || ""));
      var val = fn(safeConsole, undefined, undefined, undefined, undefined, undefined);
      if (val !== undefined && logs.length === 0) logs.push(typeof val === "string" ? val : JSON.stringify(val));
      return {
        ok: true,
        language: "javascript",
        stdout: logs.join("\n"),
        stderr: errs.join("\n"),
        stdoutTruncated: false,
        stderrTruncated: false,
        exitCode: 0,
        signal: null,
        timedOut: false,
        timeoutMs: opts.timeoutMs,
        durationMs: Date.now() - t0,
        cwd: "(browser)",
        error: null
      };
    } catch (e) {
      var msg = String(e && (e.stack || e.message) || e);
      return {
        ok: false,
        language: "javascript",
        stdout: logs.join("\n"),
        stderr: (errs.length ? errs.join("\n") + "\n" : "") + msg,
        stdoutTruncated: false,
        stderrTruncated: false,
        exitCode: 1,
        signal: null,
        timedOut: false,
        timeoutMs: opts.timeoutMs,
        durationMs: Date.now() - t0,
        cwd: "(browser)",
        error: String(e && e.message || e).slice(0, 260)
      };
    }
  }

  /* ======================================================================
     4. CODE EXECUTION RUNNER
     ====================================================================== */
  function CodeExecRunner(opts) {
    opts = opts || {};
    this.timeoutMs = clampTimeout(opts.timeoutMs, DEFAULT_TIMEOUT_MS);
    this.maxOutputBytes = opts.maxOutputBytes > 0 ? (opts.maxOutputBytes | 0) : DEFAULT_MAX_OUTPUT_BYTES;
    this.cwd = opts.cwd || null;
    this.workspaceRoot = opts.workspaceRoot ? (isNode ? path.resolve(opts.workspaceRoot) : String(opts.workspaceRoot)) : null;
    this.tempRoot = opts.tempRoot || null;
    this.keepFiles = !!opts.keepFiles;
    this.env = opts.env || null;
    this.approvalHook = typeof opts.approvalHook === "function" ? opts.approvalHook : null;
    this.maxHistory = opts.maxHistory > 0 ? (opts.maxHistory | 0) : 100;
    this.history = [];
    if (opts.allowedLanguages && opts.allowedLanguages.length) {
      var al = [], i, norm;
      for (i = 0; i < opts.allowedLanguages.length; i++) {
        norm = normalizeLanguage(opts.allowedLanguages[i]);
        if (norm && al.indexOf(norm) < 0) al.push(norm);
      }
      this.allowedLanguages = al;
    } else {
      this.allowedLanguages = ALL_LANGUAGES.slice(0);
    }
  }

  CodeExecRunner.prototype.detectRuntimes = function (forceRefresh) {
    return detectRuntimes(forceRefresh);
  };

  CodeExecRunner.prototype._record = function (req, res) {
    if (this.history.length >= this.maxHistory) this.history.shift();
    this.history.push({
      at: Date.now(),
      language: res.language,
      ok: res.ok,
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      durationMs: res.durationMs,
      file: req.file || null,
      codeBytes: req.code ? String(req.code).length : 0,
      error: res.error || null
    });
  };

  CodeExecRunner.prototype._prepare = function (req) {
    req = req || {};
    var timeoutMs = clampTimeout(req.timeoutMs !== undefined ? req.timeoutMs : this.timeoutMs, this.timeoutMs);
    var maxOutputBytes = req.maxOutputBytes > 0 ? (req.maxOutputBytes | 0) : this.maxOutputBytes;
    var lang = normalizeLanguage(req.language || req.lang) || languageFromPath(req.file) || "javascript";

    if (this.allowedLanguages.indexOf(lang) < 0) {
      return {
        errResult: {
          ok: false, language: lang, stdout: "", stderr: "",
          stdoutTruncated: false, stderrTruncated: false,
          exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
          durationMs: 0, cwd: null,
          error: "Language '" + lang + "' is not allowed (allowed: " + this.allowedLanguages.join(", ") + ")"
        }
      };
    }

    if (this.approvalHook) {
      var decision = this.approvalHook({
        language: lang,
        code: req.code || null,
        file: req.file || null,
        args: req.args || [],
        cwd: req.cwd || this.cwd || null,
        timeoutMs: timeoutMs
      });
      if (decision === false || typeof decision === "string") {
        return {
          errResult: {
            ok: false, language: lang, stdout: "", stderr: "",
            stdoutTruncated: false, stderrTruncated: false,
            exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
            durationMs: 0, cwd: null,
            error: typeof decision === "string" ? decision : "Execution blocked by approvalHook"
          }
        };
      }
    }

    var runtimes = detectRuntimes(false);
    var rt = runtimes[lang];
    if (!rt || !rt.available) {
      return {
        errResult: {
          ok: false, language: lang, stdout: "", stderr: "",
          stdoutTruncated: false, stderrTruncated: false,
          exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
          durationMs: 0, cwd: null,
          error: "Runtime for '" + lang + "' is unavailable: " + ((rt && rt.reason) || "not found")
        }
      };
    }

    if (!isNode) {
      return { browser: true, language: lang, code: String(req.code || ""), timeoutMs: timeoutMs };
    }

    var tmpDir = null;
    var scriptPath = null;
    var keepFiles = req.keepFiles !== undefined ? !!req.keepFiles : this.keepFiles;
    var cwd = req.cwd || this.cwd || null;

    if (cwd) {
      cwd = path.resolve(cwd);
      if (this.workspaceRoot && !isInsideRoot(cwd, this.workspaceRoot)) {
        return {
          errResult: {
            ok: false, language: lang, stdout: "", stderr: "",
            stdoutTruncated: false, stderrTruncated: false,
            exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
            durationMs: 0, cwd: cwd,
            error: "Working directory '" + cwd + "' is outside workspaceRoot '" + this.workspaceRoot + "'"
          }
        };
      }
      if (!fs.existsSync(cwd)) {
        return {
          errResult: {
            ok: false, language: lang, stdout: "", stderr: "",
            stdoutTruncated: false, stderrTruncated: false,
            exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
            durationMs: 0, cwd: cwd,
            error: "Working directory does not exist: " + cwd
          }
        };
      }
    }

    if (req.file) {
      scriptPath = path.resolve(cwd || process.cwd(), String(req.file));
      if (this.workspaceRoot && !isInsideRoot(scriptPath, this.workspaceRoot)) {
        return {
          errResult: {
            ok: false, language: lang, stdout: "", stderr: "",
            stdoutTruncated: false, stderrTruncated: false,
            exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
            durationMs: 0, cwd: cwd,
            error: "File '" + scriptPath + "' is outside workspaceRoot '" + this.workspaceRoot + "'"
          }
        };
      }
      if (!fs.existsSync(scriptPath)) {
        return {
          errResult: {
            ok: false, language: lang, stdout: "", stderr: "",
            stdoutTruncated: false, stderrTruncated: false,
            exitCode: null, signal: null, timedOut: false, timeoutMs: timeoutMs,
            durationMs: 0, cwd: cwd,
            error: "Script file not found: " + scriptPath
          }
        };
      }
      if (!cwd) cwd = path.dirname(scriptPath);
    } else {
      var codeStr = String(req.code === undefined || req.code === null ? "" : req.code);
      var baseTmp = this.tempRoot ? path.resolve(this.tempRoot) : os.tmpdir();
      if (!fs.existsSync(baseTmp)) fs.mkdirSync(baseTmp, { recursive: true });
      tmpDir = fs.mkdtempSync(path.join(baseTmp, "evelyn-exec-"));
      var ext = LANG_EXT[lang] || ".txt";
      scriptPath = path.join(tmpDir, "run" + ext);
      var body = codeStr;
      if (lang === "cmd" && !/^\s*@echo\b/i.test(body)) {
        body = "@echo off\r\n" + body.replace(/\r?\n/g, "\r\n");
      } else if (lang === "bash") {
        body = body.replace(/\r\n/g, "\n");
      }
      fs.writeFileSync(scriptPath, body, "utf8");
      if (!cwd) cwd = tmpDir;
    }

    var extraArgs = Array.isArray(req.args) ? req.args.map(String) : [];
    var spawnArgs = (rt.baseArgs || []).concat([scriptPath]).concat(extraArgs);

    var env = {}, k;
    for (k in process.env) {
      if (Object.prototype.hasOwnProperty.call(process.env, k)) env[k] = process.env[k];
    }
    if (lang === "python") {
      env.PYTHONIOENCODING = "utf-8";
      env.PYTHONUNBUFFERED = "1";
    }
    if (this.env) {
      for (k in this.env) if (Object.prototype.hasOwnProperty.call(this.env, k)) env[k] = String(this.env[k]);
    }
    if (req.env) {
      for (k in req.env) if (Object.prototype.hasOwnProperty.call(req.env, k)) env[k] = String(req.env[k]);
    }

    return {
      browser: false,
      language: lang,
      cmd: rt.cmd,
      spawnArgs: spawnArgs,
      cwd: cwd,
      env: env,
      stdin: req.stdin !== undefined && req.stdin !== null ? String(req.stdin) : null,
      timeoutMs: timeoutMs,
      maxOutputBytes: maxOutputBytes,
      tmpDir: tmpDir,
      scriptPath: scriptPath,
      keepFiles: keepFiles
    };
  };

  /* Synchronous execution (for EvelynCodeLoop verifiers & Omega ProbeLadder) */
  CodeExecRunner.prototype.runSync = function (req) {
    var prep = this._prepare(req);
    if (prep.errResult) {
      this._record(req || {}, prep.errResult);
      return prep.errResult;
    }
    if (prep.browser) {
      var br = runBrowserJs(prep.code, prep);
      this._record(req || {}, br);
      return br;
    }

    var t0 = Date.now(), res;
    try {
      var r = cp.spawnSync(prep.cmd, prep.spawnArgs, {
        cwd: prep.cwd,
        env: prep.env,
        input: prep.stdin !== null ? prep.stdin : undefined,
        encoding: "utf8",
        timeout: prep.timeoutMs,
        maxBuffer: Math.max(prep.maxOutputBytes * 4, 1024 * 1024),
        windowsHide: true,
        shell: false
      });
      var timedOut = !!(r.error && (r.error.code === "ETIMEDOUT" || /ETIMEDOUT/i.test(String(r.error.message || ""))));
      var spawnErr = (!timedOut && r.error) ? String(r.error.message || r.error) : null;
      var outT = truncateStringBytes(r.stdout || "", prep.maxOutputBytes);
      var errT = truncateStringBytes(r.stderr || "", prep.maxOutputBytes);
      var exitCode = r.status;
      var ok = !timedOut && !spawnErr && exitCode === 0;
      res = {
        ok: ok,
        language: prep.language,
        stdout: outT.text,
        stderr: errT.text,
        stdoutTruncated: outT.truncated,
        stderrTruncated: errT.truncated,
        exitCode: exitCode,
        signal: r.signal || null,
        timedOut: timedOut,
        timeoutMs: prep.timeoutMs,
        durationMs: Date.now() - t0,
        cwd: prep.cwd,
        scriptPath: prep.keepFiles ? prep.scriptPath : null,
        spawnError: spawnErr,
        error: null
      };
      res.error = buildErrorSummary(res);
    } finally {
      if (prep.tmpDir && !prep.keepFiles) safeRmDir(prep.tmpDir);
    }
    this._record(req || {}, res);
    return res;
  };

  /* Asynchronous execution (for CLI, Inkling agent loop, HTTP/server loops) */
  CodeExecRunner.prototype.run = function (req, cb) {
    var self = this;
    var prep = this._prepare(req);
    if (prep.errResult) {
      this._record(req || {}, prep.errResult);
      setTimeout(function () { cb(null, prep.errResult); }, 0);
      return;
    }
    if (prep.browser) {
      var br = runBrowserJs(prep.code, prep);
      this._record(req || {}, br);
      setTimeout(function () { cb(null, br); }, 0);
      return;
    }

    var t0 = Date.now();
    var child;
    try {
      child = cp.spawn(prep.cmd, prep.spawnArgs, {
        cwd: prep.cwd,
        env: prep.env,
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"]
      });
    } catch (eSpawn) {
      if (prep.tmpDir && !prep.keepFiles) safeRmDir(prep.tmpDir);
      var failRes = {
        ok: false, language: prep.language, stdout: "", stderr: "",
        stdoutTruncated: false, stderrTruncated: false,
        exitCode: null, signal: null, timedOut: false, timeoutMs: prep.timeoutMs,
        durationMs: Date.now() - t0, cwd: prep.cwd,
        scriptPath: prep.keepFiles ? prep.scriptPath : null,
        spawnError: String(eSpawn && eSpawn.message || eSpawn),
        error: String(eSpawn && eSpawn.message || eSpawn)
      };
      self._record(req || {}, failRes);
      setTimeout(function () { cb(null, failRes); }, 0);
      return;
    }

    var stdoutChunks = [], stderrChunks = [];
    var stdoutBytes = 0, stderrBytes = 0;
    var stdoutTruncated = false, stderrTruncated = false;
    var timedOut = false, spawnErr = null, finished = false;

    function finish(exitCode, signal) {
      if (finished) return;
      finished = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (prep.tmpDir && !prep.keepFiles) safeRmDir(prep.tmpDir);
      var stdoutStr = Buffer.concat(stdoutChunks).toString("utf8");
      var stderrStr = Buffer.concat(stderrChunks).toString("utf8");
      var ok = !timedOut && !spawnErr && exitCode === 0;
      var res = {
        ok: ok,
        language: prep.language,
        stdout: stdoutStr,
        stderr: stderrStr,
        stdoutTruncated: stdoutTruncated,
        stderrTruncated: stderrTruncated,
        exitCode: exitCode,
        signal: signal || null,
        timedOut: timedOut,
        timeoutMs: prep.timeoutMs,
        durationMs: Date.now() - t0,
        cwd: prep.cwd,
        scriptPath: prep.keepFiles ? prep.scriptPath : null,
        spawnError: spawnErr,
        error: null
      };
      res.error = buildErrorSummary(res);
      self._record(req || {}, res);
      cb(null, res);
    }

    var timer = setTimeout(function () {
      timedOut = true;
      killProcessTree(child);
      /* Guarantee callback fires even if stdio handles linger after kill */
      setTimeout(function () { finish(null, "SIGKILL"); }, 250);
    }, prep.timeoutMs);
    if (timer.unref) timer.unref();

    child.stdout.on("data", function (chunk) {
      var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (stdoutBytes >= prep.maxOutputBytes) { stdoutTruncated = true; return; }
      if (stdoutBytes + buf.length > prep.maxOutputBytes) {
        stdoutChunks.push(buf.slice(0, prep.maxOutputBytes - stdoutBytes));
        stdoutBytes = prep.maxOutputBytes;
        stdoutTruncated = true;
      } else {
        stdoutChunks.push(buf);
        stdoutBytes += buf.length;
      }
    });

    child.stderr.on("data", function (chunk) {
      var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (stderrBytes >= prep.maxOutputBytes) { stderrTruncated = true; return; }
      if (stderrBytes + buf.length > prep.maxOutputBytes) {
        stderrChunks.push(buf.slice(0, prep.maxOutputBytes - stderrBytes));
        stderrBytes = prep.maxOutputBytes;
        stderrTruncated = true;
      } else {
        stderrChunks.push(buf);
        stderrBytes += buf.length;
      }
    });

    child.on("error", function (err) {
      spawnErr = String(err && err.message || err);
      finish(null, null);
    });

    child.on("close", function (code, signal) {
      finish(code, signal);
    });

    try {
      if (prep.stdin !== null) child.stdin.write(prep.stdin, "utf8");
      child.stdin.end();
    } catch (eIn) { /* ignore broken pipe if process exited early */ }
  };

  CodeExecRunner.prototype.runFile = function (filePath, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var req = {
      file: filePath,
      language: opts.language || opts.lang || languageFromPath(filePath),
      args: opts.args,
      stdin: opts.stdin,
      timeoutMs: opts.timeoutMs,
      cwd: opts.cwd,
      env: opts.env
    };
    this.run(req, cb);
  };

  CodeExecRunner.prototype.runFileSync = function (filePath, opts) {
    opts = opts || {};
    return this.runSync({
      file: filePath,
      language: opts.language || opts.lang || languageFromPath(filePath),
      args: opts.args,
      stdin: opts.stdin,
      timeoutMs: opts.timeoutMs,
      cwd: opts.cwd,
      env: opts.env
    });
  };

  /* ======================================================================
     5. TOOL / ACTION PROTOCOL PARSER & CONTEXT FORMATTER
     ====================================================================== */
  function parseTagAttrs(attrStr) {
    var out = {}, re = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g, m;
    while ((m = re.exec(String(attrStr || ""))) !== null) {
      out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
    }
    return out;
  }

  /* Extract balanced JSON object starting at index startIdx ('{') */
  function extractJsonObject(str, startIdx) {
    var depth = 0, inStr = false, esc = false, i, ch;
    for (i = startIdx; i < str.length; i++) {
      ch = str.charAt(i);
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === "\"") inStr = false;
        continue;
      }
      if (ch === "\"") { inStr = true; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return { raw: str.slice(startIdx, i + 1), end: i + 1 };
      }
    }
    return null;
  }

  /* Parse execution requests from an LLM response in document order.
     Recognizes:
       1) <run_code lang="js" timeout="5000">...</run_code>  (or <code_exec ...>)
       2) TOOL run_code {"language":"python","code":"print(2+2)"}
       3) fenced run:js / exec:python / tool {"tool":"run_code",...} blocks
     Plain display fenced code blocks (js, python, etc.) are NOT executed. */
  function parseCodeExecRequests(text) {
    var s = String(text || "");
    var found = [];

    /* 1. XML-style <run_code ...>...</run_code> and <code_exec ...>...</code_exec> */
    var tagRe = /<(run_code|code_exec)\b([^>]*)>([\s\S]*?)<\/\1>/gi, m;
    while ((m = tagRe.exec(s)) !== null) {
      var attrs = parseTagAttrs(m[2]);
      var body = m[3].replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      found.push({
        pos: m.index,
        end: m.index + m[0].length,
        format: "tag",
        language: normalizeLanguage(attrs.lang || attrs.language || "javascript") || "javascript",
        code: body,
        file: attrs.file || null,
        stdin: attrs.stdin !== undefined ? attrs.stdin : null,
        timeoutMs: attrs.timeout || attrs.timeout_ms ? Number(attrs.timeout || attrs.timeout_ms) : undefined,
        cwd: attrs.cwd || null,
        raw: m[0]
      });
    }

    /* 2. Explicit runnable fences: fenced run:lang, exec:lang, or tool JSON */
    var fenceRe = new RegExp(FENCE + "[ \\t]*(run|exec|tool)(?::([A-Za-z0-9_+-]+))?[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE, "gi");
    while ((m = fenceRe.exec(s)) !== null) {
      var kind = String(m[1] || "").toLowerCase();
      var fenceLang = m[2] || "";
      var content = m[3].replace(/\r?\n$/, "");
      if (kind === "tool") {
        var obj = null;
        try { obj = JSON.parse(content.trim()); } catch (eJ) { obj = null; }
        if (obj && (obj.tool === "run_code" || obj.name === "run_code" || obj.action === "run_code")) {
          var argsObj = obj.arguments || obj.args || obj;
          found.push({
            pos: m.index,
            end: m.index + m[0].length,
            format: "tool_fence",
            language: normalizeLanguage(argsObj.language || argsObj.lang || "javascript") || "javascript",
            code: argsObj.code !== undefined ? String(argsObj.code) : "",
            file: argsObj.file || null,
            args: Array.isArray(argsObj.args) ? argsObj.args : undefined,
            stdin: argsObj.stdin !== undefined ? String(argsObj.stdin) : null,
            timeoutMs: argsObj.timeoutMs || argsObj.timeout_ms ? Number(argsObj.timeoutMs || argsObj.timeout_ms) : undefined,
            cwd: argsObj.cwd || null,
            raw: m[0]
          });
        }
      } else {
        found.push({
          pos: m.index,
          end: m.index + m[0].length,
          format: "run_fence",
          language: normalizeLanguage(fenceLang || "javascript") || "javascript",
          code: content,
          file: null,
          stdin: null,
          timeoutMs: undefined,
          cwd: null,
          raw: m[0]
        });
      }
    }

    /* 3. LFVM / Evelyn opcode form: TOOL run_code { ...json... } */
    var toolRe = /\bTOOL\s+(?:run_code|code_exec)\s*\{/g;
    while ((m = toolRe.exec(s)) !== null) {
      var braceAt = m.index + m[0].length - 1;
      var ex = extractJsonObject(s, braceAt);
      if (!ex) continue;
      var parsed = null;
      try { parsed = JSON.parse(ex.raw); } catch (eP) { parsed = null; }
      if (!parsed) continue;
      found.push({
        pos: m.index,
        end: ex.end,
        format: "tool_opcode",
        language: normalizeLanguage(parsed.language || parsed.lang || "javascript") || "javascript",
        code: parsed.code !== undefined ? String(parsed.code) : "",
        file: parsed.file || null,
        args: Array.isArray(parsed.args) ? parsed.args : undefined,
        stdin: parsed.stdin !== undefined ? String(parsed.stdin) : null,
        timeoutMs: parsed.timeoutMs || parsed.timeout_ms ? Number(parsed.timeoutMs || parsed.timeout_ms) : undefined,
        cwd: parsed.cwd || null,
        raw: s.slice(m.index, ex.end)
      });
    }

    found.sort(function (a, b) { return a.pos - b.pos; });
    /* Deduplicate overlapping matches */
    var out = [], lastEnd = -1, i;
    for (i = 0; i < found.length; i++) {
      if (found[i].pos >= lastEnd) {
        out.push(found[i]);
        lastEnd = found[i].end;
      }
    }
    return out;
  }

  function formatExecResult(res, opts) {
    opts = opts || {};
    var maxChars = opts.maxChars || 4000;
    res = res || {};
    var lines = [
      "<code_exec_result lang=\"" + String(res.language || "unknown") +
      "\" ok=\"" + (res.ok ? "true" : "false") +
      "\" exit_code=\"" + (res.exitCode === null || res.exitCode === undefined ? "null" : String(res.exitCode)) +
      "\" timed_out=\"" + (res.timedOut ? "true" : "false") +
      "\" duration_ms=\"" + String(res.durationMs || 0) + "\">"
    ];
    var outTxt = stripControlChars(res.stdout || "").trim();
    var errTxt = stripControlChars(res.stderr || "").trim();
    if (outTxt.length > maxChars) outTxt = outTxt.slice(0, maxChars) + "\n... [stdout truncated]";
    if (errTxt.length > maxChars) errTxt = errTxt.slice(0, maxChars) + "\n... [stderr truncated]";
    if (outTxt) lines.push("stdout:\n" + outTxt + (res.stdoutTruncated ? "\n[output byte cap reached]" : ""));
    if (errTxt) lines.push("stderr:\n" + errTxt + (res.stderrTruncated ? "\n[stderr byte cap reached]" : ""));
    if (!res.ok && res.error) lines.push("error: " + res.error);
    if (!outTxt && !errTxt && res.ok) lines.push("(no output)");
    lines.push("</code_exec_result>");
    return lines.join("\n");
  }

  function systemPromptFragment(opts) {
    opts = opts || {};
    var runner = opts.runner || null;
    var rts = detectRuntimes(false);
    var allowed = runner ? runner.allowedLanguages : ALL_LANGUAGES;
    var avail = [], i, k;
    for (i = 0; i < allowed.length; i++) {
      k = allowed[i];
      if (rts[k] && rts[k].available) avail.push(k);
    }
    if (!avail.length) avail = ["javascript"];
    return [
      "Local code execution tool available (runtimes: " + avail.join(", ") + ").",
      "To execute code and inspect its real output, emit:",
      "<run_code lang=\"" + avail[0] + "\">...your code...</run_code>",
      "(or TOOL run_code {\"language\":\"" + avail[0] + "\",\"code\":\"...\"}).",
      "Wait for <code_exec_result> with stdout, stderr, and exit_code. If it fails or times out, fix the code and re-run; once verified, give the concise final answer without extra <run_code> tags."
    ].join("\n");
  }

  /* ======================================================================
     6. MCP ISA / CODEMODE & CODELOOP VERIFIER INTEGRATIONS
     ====================================================================== */
  var MCP_TOOL_DEF = {
    name: "run_code",
    description: "Execute code locally in JavaScript (Node), Python, PowerShell, cmd, or bash and return stdout, stderr, exitCode, and timing.",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string", enum: ALL_LANGUAGES.slice(0) },
        code: { type: "string" },
        file: { type: "string", format: "path" },
        stdin: { type: "string" },
        timeout_ms: { type: "integer" },
        cwd: { type: "string", format: "path" }
      },
      required: ["language"]
    }
  };

  function registerWithMcp(opts) {
    opts = opts || {};
    var runner = opts.runner || new CodeExecRunner(opts.runnerOpts || {});
    if (opts.isa && typeof opts.isa.compileTools === "function") {
      opts.isa.compileTools([MCP_TOOL_DEF]);
    }
    if (opts.codeMode && typeof opts.codeMode.registerEndpoint === "function") {
      opts.codeMode.registerEndpoint({
        name: "run_code",
        method: "EXEC",
        path: "local/run_code",
        desc: MCP_TOOL_DEF.description,
        params: MCP_TOOL_DEF.inputSchema,
        readOnly: opts.readOnly === true,
        requiresApproval: opts.requiresApproval !== false,
        handler: function (args) {
          args = args || {};
          return runner.runSync({
            language: args.language || args.lang || "javascript",
            code: args.code,
            file: args.file,
            stdin: args.stdin,
            timeoutMs: args.timeout_ms || args.timeoutMs,
            cwd: args.cwd
          });
        }
      });
    }
    return runner;
  }

  /* Synchronous verifier factory for EvelynCodeLoop & Omega.ProbeLadder */
  function makeExecVerifier(opts) {
    opts = opts || {};
    var runner = opts.runner instanceof CodeExecRunner ? opts.runner : new CodeExecRunner(opts);
    var lang = normalizeLanguage(opts.language || opts.lang || "javascript") || "javascript";
    var harness = opts.harness ? String(opts.harness) : "";
    var expectStdout = opts.expectStdout !== undefined ? opts.expectStdout : null;
    var checkResult = typeof opts.checkResult === "function" ? opts.checkResult : null;

    return function verifyExec(code) {
      var src = String(code || "");
      if (!src.trim()) return { ok: false, errors: ["empty code"], execResult: null };
      var combined = harness ? (src + "\n" + harness) : src;
      var res = runner.runSync({
        language: lang,
        code: combined,
        stdin: opts.stdin,
        timeoutMs: opts.timeoutMs,
        cwd: opts.cwd
      });
      var errors = [];
      if (res.timedOut) errors.push("code execution timed out after " + res.timeoutMs + " ms");
      else if (!res.ok) errors.push("code execution failed (exit " + res.exitCode + "): " + (res.error || res.stderr || "unknown error").slice(0, 240));

      if (errors.length === 0 && expectStdout !== null) {
        if (expectStdout instanceof RegExp) {
          if (!expectStdout.test(res.stdout)) errors.push("stdout did not match " + String(expectStdout) + " (got: " + res.stdout.trim().slice(0, 120) + ")");
        } else if (res.stdout.trim() !== String(expectStdout).trim()) {
          errors.push("expected stdout " + JSON.stringify(String(expectStdout).trim()) + ", got " + JSON.stringify(res.stdout.trim().slice(0, 120)));
        }
      }

      if (errors.length === 0 && checkResult) {
        try {
          var cr = checkResult(res, src);
          if (cr === false) errors.push("custom result check failed");
          else if (typeof cr === "string" && cr) errors.push(cr);
          else if (cr && cr.ok === false) errors = errors.concat(cr.errors || ["custom result check failed"]);
        } catch (eCr) {
          errors.push("custom result check threw: " + String(eCr && eCr.message || eCr));
        }
      }

      return {
        ok: errors.length === 0,
        errors: errors,
        execResult: res,
        evidenceLines: [
          "exec[" + res.language + "] exit=" + res.exitCode + " ms=" + res.durationMs +
          (res.stdout.trim() ? " stdout=" + JSON.stringify(res.stdout.trim().slice(0, 120)) : "")
        ]
      };
    };
  }

  /* Convenience module-level defaults */
  var _defaultRunner = null;
  function defaultRunner() {
    if (!_defaultRunner) _defaultRunner = new CodeExecRunner();
    return _defaultRunner;
  }

  function runCode(req, cb) { return defaultRunner().run(req, cb); }
  function runCodeSync(req) { return defaultRunner().runSync(req); }

  var API = {
    CodeExecRunner: CodeExecRunner,
    detectRuntimes: detectRuntimes,
    normalizeLanguage: normalizeLanguage,
    languageFromPath: languageFromPath,
    parseCodeExecRequests: parseCodeExecRequests,
    formatExecResult: formatExecResult,
    systemPromptFragment: systemPromptFragment,
    makeExecVerifier: makeExecVerifier,
    registerWithMcp: registerWithMcp,
    runCode: runCode,
    runCodeSync: runCodeSync,
    MCP_TOOL_DEF: MCP_TOOL_DEF,
    ALL_LANGUAGES: ALL_LANGUAGES,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCodeExec = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
