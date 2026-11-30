/* evelyn_browser_store.js - Persistent binary storage for browsers (IndexedDB with memory fallback).
   Stores trained .roy3/.bin Echoes, .eshf Blob shelves, KV31 snapshots, and EffortModel JSON
   without hitting localStorage's 5 MB text limit. Plain ES5, zero dependencies, works on file://. */
(function (root) {
  "use strict";

  var DB_NAME = "evelyn_vault_v1", STORE_NAME = "blobs";
  var mem = Object.create(null);

  function openDb(cb) {
    if (typeof indexedDB === "undefined") { cb(null, null); return; }
    try {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = function (e) { cb(null, e.target.result); };
      req.onerror = function () { cb(null, null); };
    } catch (e) { cb(null, null); }
  }

  var EvelynBrowserStore = {
    put: function (key, value, cb) {
      mem[key] = value;
      openDb(function (err, db) {
        if (!db) { if (cb) cb(null, "memory"); return; }
        try {
          var tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(value, key);
          tx.oncomplete = function () { db.close(); if (cb) cb(null, "idb"); };
          tx.onerror = function () { db.close(); if (cb) cb(null, "memory"); };
        } catch (e) { db.close(); if (cb) cb(null, "memory"); }
      });
    },

    get: function (key, cb) {
      openDb(function (err, db) {
        if (!db) { cb(null, Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null); return; }
        try {
          var tx = db.transaction(STORE_NAME, "readonly");
          var req = tx.objectStore(STORE_NAME).get(key);
          req.onsuccess = function () {
            db.close();
            var val = req.result !== undefined ? req.result : (Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null);
            cb(null, val);
          };
          req.onerror = function () { db.close(); cb(null, mem[key] || null); };
        } catch (e) { db.close(); cb(null, mem[key] || null); }
      });
    },

    list: function (cb) {
      openDb(function (err, db) {
        if (!db) { cb(null, Object.keys(mem)); return; }
        try {
          var tx = db.transaction(STORE_NAME, "readonly");
          var req = tx.objectStore(STORE_NAME).getAllKeys();
          req.onsuccess = function () { db.close(); cb(null, req.result || []); };
          req.onerror = function () { db.close(); cb(null, Object.keys(mem)); };
        } catch (e) { db.close(); cb(null, Object.keys(mem)); }
      });
    },

    del: function (key, cb) {
      delete mem[key];
      openDb(function (err, db) {
        if (!db) { if (cb) cb(null); return; }
        try {
          var tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).delete(key);
          tx.oncomplete = function () { db.close(); if (cb) cb(null); };
          tx.onerror = function () { db.close(); if (cb) cb(null); };
        } catch (e) { db.close(); if (cb) cb(null); }
      });
    }
  };

  /* Versioned Cache Storage. IndexedDB (above) is the fallback when caches or fetch
     are missing, which is the case for Node and for file://. */
  var CACHE_NAME = "evelyn-models-v1";

  function cacheAvailable() {
    return typeof caches !== "undefined" && typeof Request !== "undefined";
  }

  EvelynBrowserStore.headLength = function (url) {
    if (typeof fetch !== "function") return Promise.resolve(null);
    return fetch(url, { method: "HEAD" }).then(function (res) {
      var n = res.headers && res.headers.get && res.headers.get("content-length");
      return n ? parseInt(n, 10) : null;
    }).catch(function () { return null; });
  };

  EvelynBrowserStore.cachePut = function (key, bytes, meta) {
    meta = meta || {};
    var record = {
      key: key,
      bytes: bytes,
      version: meta.version || 1,
      contentLength: meta.contentLength || (bytes ? (bytes.byteLength || bytes.length) : 0),
      savedAt: Date.now()
    };
    if (!cacheAvailable()) {
      return new Promise(function (ok) { EvelynBrowserStore.put("cache:" + key, record, function () { ok(record); }); });
    }
    var blob = new Blob([bytes]);
    var res = new Response(blob, { headers: { "content-type": "application/octet-stream", "x-evelyn-version": String(record.version), "x-evelyn-length": String(record.contentLength) } });
    return caches.open(CACHE_NAME).then(function (cache) {
      return cache.put(new Request("https://evelyn.local/" + encodeURIComponent(key)), res).then(function () { return record; });
    }).catch(function () {
      return new Promise(function (ok) { EvelynBrowserStore.put("cache:" + key, record, function () { ok(record); }); });
    });
  };

  EvelynBrowserStore.cacheGet = function (key) {
    if (!cacheAvailable()) {
      return new Promise(function (ok) { EvelynBrowserStore.get("cache:" + key, function (err, row) { ok(row || null); }); });
    }
    return caches.open(CACHE_NAME).then(function (cache) {
      return cache.match(new Request("https://evelyn.local/" + encodeURIComponent(key)));
    }).then(function (res) {
      if (!res) {
        return new Promise(function (ok) { EvelynBrowserStore.get("cache:" + key, function (err, row) { ok(row || null); }); });
      }
      return res.arrayBuffer().then(function (ab) {
        return { key: key, bytes: new Uint8Array(ab), version: parseInt(res.headers.get("x-evelyn-version") || "1", 10), contentLength: parseInt(res.headers.get("x-evelyn-length") || "0", 10) };
      });
    });
  };

  EvelynBrowserStore.cacheEvictStale = function (key, version, url) {
    return EvelynBrowserStore.headLength(url).then(function (len) {
      return EvelynBrowserStore.cacheGet(key).then(function (row) {
        if (!row) return false;
        var stale = (version && row.version < version) || (len && row.contentLength && row.contentLength !== len);
        if (!stale) return false;
        if (!cacheAvailable()) {
          return new Promise(function (ok) { EvelynBrowserStore.del("cache:" + key, function () { ok(true); }); });
        }
        return caches.open(CACHE_NAME).then(function (cache) {
          return cache.delete(new Request("https://evelyn.local/" + encodeURIComponent(key)));
        }).then(function () { return true; });
      });
    });
  };

  EvelynBrowserStore.CACHE_NAME = CACHE_NAME;

  if (typeof module !== "undefined" && module.exports) module.exports = EvelynBrowserStore;
  else root.EvelynBrowserStore = EvelynBrowserStore;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
