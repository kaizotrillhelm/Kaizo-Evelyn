/* evelyn_codemode_mcp.js - Cloudflare-style Code Mode MCP for Evelyn:
   Collapses ANY number of API endpoints / MCP tools (10 to 10,000+) into JUST 2 tools:
     1. search(query, topK) -> searches BitShelfIndex/OffsetShelfStore over endpoints (0 token bloat!)
     2. execute(jsCode, cb) -> runs one JS script chaining capability-scoped api.call(name, args)
                               inside an isolated sandbox; secrets never enter model context!
   Plain ES5, zero dependencies, works in browser (file://, zero Node) AND Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;

  function CodeModeHub(opts) {
    opts = opts || {};
    this.endpoints = Object.create(null); /* name -> { name, method, path, desc, params, readOnly, requiresApproval, handler } */
    this.list = [];
    this.store = new S.OffsetShelfStore();
    this._dirty = true;
    this.approvalHook = opts.approvalHook || null; /* function(epName, args) -> true | false */
    this.maxCallsPerScript = opts.maxCallsPerScript || 25;
    this.timeoutMs = opts.timeoutMs || 3000;
    this.auditLog = [];
  }

  /* Register one endpoint, or bulk-import an OpenAPI / MCP tools array */
  CodeModeHub.prototype.registerEndpoint = function (spec) {
    var ep = {
      name: spec.name,
      method: spec.method || "CALL",
      path: spec.path || "",
      desc: spec.desc || spec.description || "",
      params: spec.params || spec.inputSchema || {},
      readOnly: spec.readOnly !== false,
      requiresApproval: !!spec.requiresApproval,
      handler: spec.handler /* function(args) -> result */
    };
    if (!this.endpoints[ep.name]) this.list.push(ep);
    this.endpoints[ep.name] = ep;
    this._dirty = true;
    return this;
  };

  CodeModeHub.prototype.importOpenApi = function (openApiObj, transportFn) {
    var paths = (openApiObj && openApiObj.paths) || {}, p, m, count = 0;
    for (p in paths) {
      for (m in paths[p]) {
        var op = paths[p][m];
        if (!op || typeof op !== "object") continue;
        var name = op.operationId || (m.toLowerCase() + "_" + p.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, ""));
        var isRead = (m.toUpperCase() === "GET" || m.toUpperCase() === "HEAD");
        (function (pathStr, methodStr, opObj, epName, readFlag) {
          this.registerEndpoint({
            name: epName,
            method: methodStr.toUpperCase(),
            path: pathStr,
            desc: opObj.summary || opObj.description || (methodStr.toUpperCase() + " " + pathStr),
            params: opObj.parameters || opObj.requestBody || {},
            readOnly: readFlag,
            requiresApproval: !readFlag,
            handler: function (args) { return transportFn(methodStr.toUpperCase(), pathStr, args); }
          });
        }).call(this, p, m, op, name, isRead);
        count++;
      }
    }
    return count;
  };

  CodeModeHub.prototype._ensureIndex = function () {
    if (!this._dirty) return;
    var recs = [], i, ep;
    for (i = 0; i < this.list.length; i++) {
      ep = this.list[i];
      recs.push({
        shelf: "codemode",
        topic: ep.name + " " + ep.method + " " + ep.path,
        fullText: ep.name + " [" + ep.method + " " + ep.path + "] " + ep.desc + " | params: " + JSON.stringify(ep.params).slice(0, 180)
      });
    }
    this.store.buildFromRecords(recs);
    this._dirty = false;
  };

  /* THE ONLY TWO TOOLS EXPOSED TO THE MODEL (~250 tokens total even for 2,500+ endpoints!) */
  CodeModeHub.prototype.toolManifestPrompt = function () {
    return [
      "You have access to " + this.list.length + " API endpoint(s) via ONLY two tools:",
      "1. search(query, topK) -> returns matching endpoint names, paths, and parameter shapes.",
      "2. execute(jsCode) -> runs ONE self-contained JS script in a zero-network sandbox with `api.call(name, args)` and returns ONLY the final `return` value.",
      "Chain loops, filters, and multiple calls inside execute() so intermediate data never wastes tokens."
    ].join("\n");
  };

  /* TOOL 1: search(query, topK) */
  CodeModeHub.prototype.search = function (query, topK) {
    this._ensureIndex();
    var hits = this.store.searchFull(query, topK || 5), out = [], i;
    for (i = 0; i < hits.length; i++) {
      var epName = hits[i].topic.split(" ")[0];
      var ep = this.endpoints[epName];
      out.push({
        name: ep ? ep.name : epName,
        method: ep ? ep.method : "CALL",
        path: ep ? ep.path : "",
        readOnly: ep ? ep.readOnly : true,
        requiresApproval: ep ? ep.requiresApproval : false,
        spec: hits[i].fullText
      });
    }
    return out;
  };

  /* TOOL 2: execute(jsCode, opts, cb) - Capability-scoped sandbox (zero credentials, zero raw network!) */
  CodeModeHub.prototype.execute = function (jsCode, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var self = this, callsMade = 0, logs = [];
    var allowWrites = !!opts.allowWrites;

    /* Capability-gated proxy passed into the sandbox — credentials live ONLY inside handler closures! */
    var apiProxy = {
      search: function (q, k) { return self.search(q, k); },
      call: function (epName, args) {
        if (++callsMade > self.maxCallsPerScript) throw new Error("CodeMode limit: exceeded " + self.maxCallsPerScript + " calls");
        var ep = self.endpoints[epName];
        if (!ep) throw new Error("Unknown endpoint '" + epName + "' — call api.search() first");
        if (!ep.readOnly && !allowWrites) {
          if (!self.approvalHook || !self.approvalHook(epName, args)) {
            throw new Error("Blocked write endpoint '" + epName + "' (requires explicit approval)");
          }
        }
        var out = ep.handler ? ep.handler(args || {}) : { ok: true, simulated: epName, args: args || {} };
        self.auditLog.push({ ep: epName, readOnly: ep.readOnly, args: args || {} });
        return out;
      }
    };

    var safeConsole = { log: function () { logs.push([].slice.call(arguments).join(" ")); } };
    try {
      var result;
      if (isNode) {
        var vm = require("vm");
        var ctx = vm.createContext({ api: apiProxy, console: safeConsole, Math: Math, JSON: JSON, Date: Date });
        result = vm.runInContext("(function(){\n" + String(jsCode || "") + "\n})()", ctx, { timeout: self.timeoutMs });
      } else {
        /* Zero-Node browser sandboxed invocation (strict shadowed globals, no window/document/fetch!) */
        var fn = new Function("api", "console", "window", "document", "fetch", "XMLHttpRequest", "localStorage",
          "\"use strict\";\n" + String(jsCode || ""));
        result = fn(apiProxy, safeConsole, undefined, undefined, undefined, undefined, undefined);
      }
      cb(null, { ok: true, result: result, callsMade: callsMade, logs: logs });
    } catch (e) {
      cb(null, { ok: false, error: String(e && e.message || e), callsMade: callsMade, logs: logs });
    }
  };

  var API = { CodeModeHub: CodeModeHub };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCodeMode = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
