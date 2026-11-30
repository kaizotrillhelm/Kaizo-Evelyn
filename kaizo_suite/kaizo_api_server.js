#!/usr/bin/env node
/*
 * kaizo_api_server.js (v2) — Optional Node.js 127.0.0.1 HTTP / JSON-RPC / SSE Server
 * (Remember: if Node.js is NOT installed, ./kaizo_native serve 8787 runs in pure C99 machine code!)
 * Fixes dotted nested /api/tool paths + adds /api/registry*, /api/state/* & /api/checkpoint/inspect.
 * Zero external packages. Zero third-party brand names.
 */
'use strict';

var http = require('http');
var fs   = require('fs');
var path = require('path');
var cp   = require('child_process');

var ChatMod = require(path.join(__dirname, 'kaizo_chat_bridge.js'));
var bridge  = new ChatMod.KaizoChatBridge();
var sseClients = [];

var STATIC_ALLOW = {
  '/':                          { file: 'kaizo_studio_unified.html', mime: 'text/html; charset=utf-8' },
  '/kaizo_studio_unified.html': { file: 'kaizo_studio_unified.html', mime: 'text/html; charset=utf-8' },
  '/tmath_core.js':             { file: 'tmath_core.js',             mime: 'application/javascript; charset=utf-8' },
  '/tvec_tsynth.js':            { file: 'tvec_tsynth.js',            mime: 'application/javascript; charset=utf-8' },
  '/tstream_engine.js':         { file: 'tstream_engine.js',         mime: 'application/javascript; charset=utf-8' },
  '/domain_alus_complete.js':   { file: 'domain_alus_complete.js',   mime: 'application/javascript; charset=utf-8' },
  '/extra_engines_and_alus.js': { file: 'extra_engines_and_alus.js', mime: 'application/javascript; charset=utf-8' },
  '/party_matrix_core.js':      { file: 'party_matrix_core.js',      mime: 'application/javascript; charset=utf-8' },
  '/kaizo_feature_registry.js': { file: 'kaizo_feature_registry.js', mime: 'application/javascript; charset=utf-8' },
  '/kaizo_chat_bridge.js':      { file: 'kaizo_chat_bridge.js',      mime: 'application/javascript; charset=utf-8' }
};

function detectNativeBin(baseName) {
  var cands = [path.join(__dirname, baseName), path.join(__dirname, baseName + '.exe')];
  for (var i = 0; i < cands.length; i++) if (fs.existsSync(cands[i])) return cands[i];
  return null;
}

/* Fix #2: Safe dotted-path resolver blocking prototype pollution */
function resolveSafeMethod(rootObj, dottedPath) {
  var parts = String(dottedPath || '').split('.');
  var cur = rootObj, parent = rootObj;
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i];
    if (!seg || seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return null;
    if (!cur || !Object.prototype.hasOwnProperty.call(cur, seg)) return null;
    parent = cur; cur = cur[seg];
  }
  return (typeof cur === 'function') ? { fn: cur, thisArg: parent } : null;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, cb) {
  var chunks = [], size = 0;
  req.on('data', function (c) {
    size += c.length;
    if (size > 2 * 1024 * 1024) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', function () {
    try { cb(null, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
    catch (e) { cb(e); }
  });
}

function broadcastSSE(ev, payload) {
  var msg = 'event: ' + ev + '\ndata: ' + JSON.stringify(payload) + '\n\n';
  for (var i = sseClients.length - 1; i >= 0; i--) {
    try { sseClients[i].write(msg); } catch (e) { sseClients.splice(i, 1); }
  }
}

function startServer(port) {
  var p = port || parseInt(process.env.KAIZO_PORT || '8787', 10);
  var srv = http.createServer(function (req, res) {
    var urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && STATIC_ALLOW[urlPath]) {
      var entry = STATIC_ALLOW[urlPath], fpath = path.join(__dirname, entry.file);
      if (!fs.existsSync(fpath)) { res.writeHead(404); return res.end('Missing: ' + entry.file); }
      res.writeHead(200, { 'Content-Type': entry.mime, 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(fpath).pipe(res);
    }
    if (req.method === 'GET' && urlPath === '/api/health') {
      var integrity = bridge.store.verifyChainIntegrity();
      return sendJson(res, 200, {
        ok: true, server: 'node_local_api', host: bridge.pm.hw, activePreset: bridge.pm.config.name,
        estRamMb: bridge.pm.estimateRamMb(bridge.pm.config),
        ktnChainHead: bridge.pm.ktn.chainHead.slice(0, 16),
        ktnChainValid: integrity.valid, ktnVerifiedRecords: integrity.verifiedRecords,
        registeredFeatures: bridge.registry.list().length,
        nativeBinaries: {
          kaizo_native: !!detectNativeBin('kaizo_native'),
          tmath_core:   !!detectNativeBin('tmath_core'),
          tvec_native:  !!detectNativeBin('tvec_native'),
          roy3_matrix:  !!detectNativeBin('roy3_matrix')
        }
      });
    }
    if (req.method === 'GET' && urlPath === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
      res.write('event: hello\ndata: ' + JSON.stringify({ ktn: bridge.pm.ktn.chainHead.slice(0, 16) }) + '\n\n');
      sseClients.push(res);
      req.on('close', function () { var idx = sseClients.indexOf(res); if (idx >= 0) sseClients.splice(idx, 1); });
      return;
    }
    if (req.method === 'GET' && urlPath === '/api/registry') {
      return sendJson(res, 200, { ok: true, features: bridge.registry.list() });
    }
    if (req.method === 'POST' && urlPath === '/api/registry/run') {
      return readJsonBody(req, function (err, body) {
        if (err) return sendJson(res, 400, { error: 'INVALID_JSON' });
        return sendJson(res, 200, bridge.registry.run(body.id, body.params || {}));
      });
    }
    if (req.method === 'GET' && urlPath === '/api/state/export') {
      return sendJson(res, 200, { ok: true, integrity: bridge.store.verifyChainIntegrity(), state: bridge.store.state });
    }
    if (req.method === 'POST' && urlPath === '/api/state/import') {
      return readJsonBody(req, function (err, body) {
        if (err || !body || body.version !== 1) return sendJson(res, 400, { error: 'INVALID_STATE_SCHEMA' });
        bridge.store.state = body;
        bridge.store.hydrateBlackboard(bridge.pm.ktn);
        bridge.store.save();
        return sendJson(res, 200, { ok: true, integrity: bridge.store.verifyChainIntegrity() });
      });
    }
    if (req.method === 'POST' && urlPath === '/api/chat') {
      return readJsonBody(req, function (err, body) {
        if (err) return sendJson(res, 400, { error: 'INVALID_JSON' });
        var reply = bridge.converse(body.message || '', { confirmedHash: body.confirmedHash });
        broadcastSSE('ktn_update', { head: reply.ktnChainHead, voice: reply.voiceText });
        return sendJson(res, 200, reply);
      });
    }
    if (req.method === 'POST' && urlPath === '/api/tool') {
      return readJsonBody(req, function (err, body) {
        if (err) return sendJson(res, 400, { error: 'INVALID_JSON' });
        var map = {
          tmath: bridge.m.TMath, tvec: bridge.m.TVec, tstream: bridge.m.TStream,
          alu: bridge.m.Alus, alu_ext: bridge.m.Extra.ExtendedAlus, extra: bridge.m.Extra.ExtraEngines
        };
        var resolved = resolveSafeMethod(map[body.namespace], body.method);
        if (!resolved) return sendJson(res, 404, { error: 'UNKNOWN_TOOL_METHOD', namespace: body.namespace, method: body.method });
        try {
          return sendJson(res, 200, { ok: true, result: resolved.fn.apply(resolved.thisArg, Array.isArray(body.params) ? body.params : []) });
        } catch (ex) {
          return sendJson(res, 500, { ok: false, error: ex.message });
        }
      });
    }
    if (req.method === 'GET' && urlPath === '/api/matrix/presets') {
      return sendJson(res, 200, { active: bridge.pm.config.name, presets: bridge.pm.store.list() });
    }
    if (req.method === 'POST' && urlPath === '/api/matrix/autotune') {
      return readJsonBody(req, function (err, body) {
        if (err) return sendJson(res, 400, { error: 'INVALID_JSON' });
        var tuned = bridge.pm.autoTuneMatrix({ goal: body.goal || 'balanced' });
        if (body.saveAs) bridge.pm.store.save(body.saveAs, tuned);
        return sendJson(res, 200, { ok: true, config: tuned });
      });
    }
    if (req.method === 'POST' && urlPath === '/api/native/run') {
      return readJsonBody(req, function (err, body) {
        if (err) return sendJson(res, 400, { error: 'INVALID_JSON' });
        var allowed = { kaizo_native: ['superopt'], tmath_core: [], tvec_native: [], roy3_matrix: [] };
        var binName = body.binary || (detectNativeBin('kaizo_native') ? 'kaizo_native' : 'tmath_core');
        if (!allowed[binName]) return sendJson(res, 403, { error: 'BINARY_NOT_ALLOWLISTED' });
        var binPath = detectNativeBin(binName);
        if (!binPath) return sendJson(res, 200, { ok: true, backend: 'js_fallback', result: bridge.m.TMath.runAutoSuperoptimizer(128, 128, 60) });
        cp.execFile(binPath, allowed[binName], { timeout: 10000, maxBuffer: 512 * 1024 }, function (ex, stdout, stderr) {
          return sendJson(res, 200, { ok: !ex, backend: 'native_c99', binary: binName, stdout: stdout, stderr: stderr });
        });
      });
    }
    sendJson(res, 404, { error: 'NOT_FOUND', path: urlPath });
  });

  srv.listen(p, '127.0.0.1', function () {
    console.log('Kaizo Evelyn Local API + Studio v2 -> http://127.0.0.1:' + p + '/');
  });
  return srv;
}

module.exports = { startServer: startServer, bridge: bridge };
if (require.main === module) startServer();
