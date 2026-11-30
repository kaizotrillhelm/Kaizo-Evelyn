/* evelyn_web_swarm.js - Browser-native multi-core worker swarm (zero Node, plain ES5).
   Spawns up to N inline Blob Web Workers across CPU cores to run parallel candidate scoring,
   parallel bit-sliced search shards, or background BookDreamer/training tasks without blocking UI.
   Automatically falls back to non-blocking single-core chunking on strict file:// origins or Node. */
(function (root) {
  "use strict";

  var WORKER_BOOT = [
    'self.onmessage = function (ev) {',
    '  var d = ev.data;',
    '  try {',
    '    var fn = new Function("item", "ctx", d.fnBody);',
    '    var out = fn(d.item, d.ctx);',
    '    self.postMessage({ id: d.id, ok: true, result: out });',
    '  } catch (e) {',
    '    self.postMessage({ id: d.id, ok: false, error: String(e && e.message || e) });',
    '  }',
    '};'
  ].join("\n");

  function WebSwarmPool(opts) {
    opts = opts || {};
    var hw = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 2;
    this.size = Math.max(1, Math.min(opts.workers || 4, hw));
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.pending = Object.create(null);
    this.nextId = 1;
    this.multicore = false;
    this._blobUrl = null;

    if (opts.multicore !== false && typeof Worker === "function" && typeof Blob === "function" && typeof URL !== "undefined" && URL.createObjectURL) {
      try {
        this._blobUrl = URL.createObjectURL(new Blob([WORKER_BOOT], { type: "application/javascript" }));
        var self = this, i;
        for (i = 0; i < this.size; i++) {
          var w = new Worker(this._blobUrl);
          (function (worker) {
            worker.onmessage = function (ev) { self._onReply(worker, ev.data); };
            worker.onerror = function (err) { self._onWorkerFault(worker, err); };
          })(w);
          this.workers.push(w);
          this.idle.push(w);
        }
        this.multicore = true;
      } catch (e) {
        this.close();
        this.multicore = false;
      }
    }
  }

  WebSwarmPool.prototype._onReply = function (worker, msg) {
    var cb = this.pending[msg.id];
    delete this.pending[msg.id];
    this.idle.push(worker);
    this._pump();
    if (cb) cb(msg.ok ? null : new Error(msg.error), msg.result);
  };

  WebSwarmPool.prototype._onWorkerFault = function (worker, err) {
    /* If strict file:// CSP kills Blob workers asynchronously, fall back cleanly to single-core */
    this.close();
    this.multicore = false;
    var q = this.queue.slice(0); this.queue = [];
    for (var i = 0; i < q.length; i++) this.runOne(q[i].fnBody, q[i].item, q[i].ctx, q[i].cb);
    for (var id in this.pending) {
      var cb = this.pending[id]; delete this.pending[id];
      if (cb) cb(new Error("Worker fault: " + String(err && err.message || err)));
    }
  };

  WebSwarmPool.prototype._pump = function () {
    while (this.multicore && this.idle.length && this.queue.length) {
      var worker = this.idle.pop(), job = this.queue.shift();
      var id = this.nextId++;
      this.pending[id] = job.cb;
      worker.postMessage({ id: id, fnBody: job.fnBody, item: job.item, ctx: job.ctx });
    }
  };

  WebSwarmPool.prototype.runOne = function (fnBody, item, ctx, cb) {
    if (!this.multicore) {
      setTimeout(function () {
        try {
          var fn = new Function("item", "ctx", fnBody);
          cb(null, fn(item, ctx));
        } catch (e) { cb(e); }
      }, 0);
      return;
    }
    this.queue.push({ fnBody: fnBody, item: item, ctx: ctx, cb: cb });
    this._pump();
  };

  /* Evaluate an array of items in parallel across all available browser cores! */
  WebSwarmPool.prototype.mapParallel = function (items, fnBody, ctx, cb) {
    if (!items || !items.length) { cb(null, []); return; }
    var out = new Array(items.length), rem = items.length, failed = false, i;
    for (i = 0; i < items.length; i++) {
      (function (idx) {
        this.runOne(fnBody, items[idx], ctx, function (err, res) {
          if (failed) return;
          if (err) { failed = true; cb(err); return; }
          out[idx] = res;
          if (--rem === 0) cb(null, out);
        });
      }).call(this, i);
    }
  };

  WebSwarmPool.prototype.close = function () {
    for (var i = 0; i < this.workers.length; i++) { try { this.workers[i].terminate(); } catch (e) {} }
    this.workers = []; this.idle = [];
    if (this._blobUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
      try { URL.revokeObjectURL(this._blobUrl); } catch (e2) {}
      this._blobUrl = null;
    }
    this.multicore = false;
  };

  var API = { WebSwarmPool: WebSwarmPool };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynWebSwarm = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
