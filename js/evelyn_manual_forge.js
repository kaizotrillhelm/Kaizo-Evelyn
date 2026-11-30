/* evelyn_manual_forge.js - Multi-book coding manual engine for Evelyn (any language, API, or DSL).
   Plain ES5, zero dependencies. Works in browsers (file://, zero Node) AND Node.

   How adding Book 2, Book 3, ... makes Evelyn BETTER instead of noisier:
     1. 4-lane structured parser: separates API signatures, hard invariants/deprecations,
        fenced code examples, and prose.
     2. 128-bit SimHash deduplication + corroboration boost: overlapping rules across books
        merge into one authoritative card with higher BM25 weight.
     3. Version & priority conflict resolver: newer/higher-priority manuals supersede older
        signatures and auto-populate a deprecated-symbol denylist.
     4. 2-hop symbol-graph retrieval: Hop 1 retrieves top corroborated cards (e.g. a tutorial);
        Hop 2 automatically injects verified API signatures & deprecations from ALL ingested books.
     5. Language-agnostic API & syntax verifier: catches unbalanced delimiters, deprecated calls,
        and hallucinated symbols inside documented namespaces (with Levenshtein "did you mean?").
     6. Self-supervised pair miner: USE/SIG/FIX pairs put the card IN the prompt and the target
        only COPIES its symbols inside a short fence (never recite a signature from a cue alone). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;
  var FENCE = String.fromCharCode(96, 96, 96);

  /* ======================================================================
     1. STRING, SIMHASH & LEVENSHTEIN HELPERS
     ====================================================================== */
  function trim(s) { return String(s || "").replace(/^\s+|\s+$/g, ""); }

  function editDistance(a, b) {
    a = String(a || "").toLowerCase(); b = String(b || "").toLowerCase();
    var m = a.length, n = b.length, i, j;
    if (Math.abs(m - n) > 6) return 99;
    var prev = new Int32Array(n + 1), curr = new Int32Array(n + 1);
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      curr[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var del = prev[j] + 1, ins = curr[j - 1] + 1, sub = prev[j - 1] + cost;
        curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
      }
      var tmp = prev; prev = curr; curr = tmp;
    }
    return prev[n];
  }

  function sigOfText(text) {
    var out = new Uint32Array(4);
    var toks = S && S.tokenizeForShelf ? S.tokenizeForShelf(text) : (String(text).toLowerCase().match(/[a-z0-9_]+/g) || []);
    if (LR && LR.simhash128) LR.simhash128(toks, out, 0);
    return out;
  }

  function hamming128(a, b) {
    if (!LR || !LR.popcnt32) return 128;
    return LR.popcnt32(a[0] ^ b[0]) + LR.popcnt32(a[1] ^ b[1]) +
           LR.popcnt32(a[2] ^ b[2]) + LR.popcnt32(a[3] ^ b[3]);
  }

  /* ======================================================================
     2. STRUCTURED 4-LANE MANUAL PARSER (STRICT ES5, MULTI-LANGUAGE)
     ====================================================================== */
  var SIG_PATTERNS = [
    /\b(?:function|def|fn|sub|func|proc)\s+([A-Za-z_][A-Za-z0-9_.:$]*)\s*\(([^)\n]{0,120})\)/g,
    /\b(?:class|struct|enum|interface|trait|type)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    /\b([A-Z][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|::[A-Za-z_][A-Za-z0-9_]*)+)\s*\(([^)\n]{0,120})\)/g,
    /\b([a-z][A-Za-z0-9_]*\.[a-zA-Z_][A-Za-z0-9_]*)\s*\(([^)\n]{0,120})\)/g
  ];

  var INVARIANT_RE = /\b(MUST|NEVER|DO NOT|DON'T|FORBIDDEN|WARNING|CRITICAL|BREAKING|REQUIRED|ALWAYS|DEPRECATED|REMOVED|REPLACED BY)\b/;
  var DEPREC_RE = /\b(?:deprecated|removed|obsolete|do not use|never use)\b[^.\n]{0,40}\b([A-Za-z_][A-Za-z0-9_.:]*)\b(?:[^.\n]{0,60}\b(?:use|replaced by|instead use|prefer)\s+[\x60"']?([A-Za-z_][A-Za-z0-9_.:]*)[\x60"']?)?/i;
  var REPLACED_RE = /[\x60"']?([A-Za-z_][A-Za-z0-9_.:]+)[\x60"']?\s+(?:is\s+)?(?:deprecated|removed|obsolete|forbidden)[^.\n]{0,60}(?:use|replaced by|prefer)\s+[\x60"']?([A-Za-z_][A-Za-z0-9_.:]+)[\x60"']?/i;

  function extractSymbolsFromText(text) {
    var syms = [], seen = Object.create(null), i, m, name, args;
    for (i = 0; i < SIG_PATTERNS.length; i++) {
      var re = new RegExp(SIG_PATTERNS[i].source, "g");
      while ((m = re.exec(text)) !== null) {
        name = m[1];
        args = m[2] !== undefined ? trim(m[2]) : "";
        if (!name || name.length < 2 || seen[name]) continue;
        if (/^(if|for|while|switch|return|new|var|let|const|console\.log|Math\.|Object\.|Array\.)$/i.test(name)) continue;
        seen[name] = true;
        var dot = Math.max(name.lastIndexOf("."), name.lastIndexOf("::"));
        var ns = dot > 0 ? name.slice(0, dot) : "";
        syms.push({ name: name, namespace: ns, signature: args ? (name + "(" + args + ")") : name });
      }
    }
    return syms;
  }

  function parseManualText(rawText, bookMeta) {
    var text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    var lines = text.split("\n"), heading = (bookMeta && bookMeta.title) || "Overview";
    var cards = [], invariants = [], examples = [], signatures = [], deprecations = [];
    var para = [], inCode = false, codeLang = "", codeLines = [], i, line;

    function flushPara() {
      if (!para.length) return;
      var body = trim(para.join(" ").replace(/\s+/g, " "));
      para = [];
      if (body.length < 20) return;

      /* Pure-ES5 sentence splitting (no lookbehind regex) */
      var sents = body.replace(/([.!?])\s+/g, "$1\n").split("\n");
      var k, s, dm, rm;
      for (k = 0; k < sents.length; k++) {
        s = trim(sents[k]);
        if (s.length < 12) continue;
        if (INVARIANT_RE.test(s)) invariants.push({ text: s, heading: heading });
        rm = REPLACED_RE.exec(s);
        if (rm) deprecations.push({ oldSym: rm[1], replacement: rm[2] || "", reason: s });
        else {
          dm = DEPREC_RE.exec(s);
          if (dm && dm[1] && dm[1].length > 2) deprecations.push({ oldSym: dm[1], replacement: dm[2] || "", reason: s });
        }
      }

      var syms = extractSymbolsFromText(body);
      for (k = 0; k < syms.length; k++) {
        signatures.push({ name: syms[k].name, namespace: syms[k].namespace, signature: syms[k].signature, heading: heading, doc: body.slice(0, 220) });
      }
      cards.push({ kind: "prose", topic: heading, fullText: body, symbols: syms.map(function (x) { return x.name; }) });
    }

    for (i = 0; i < lines.length; i++) {
      line = lines[i];
      if (line.indexOf(FENCE) === 0 || /^\s*~~~/.test(line)) {
        if (!inCode) {
          flushPara();
          inCode = true;
          codeLang = trim(line.replace(/^[\x60~]+/, ""));
          codeLines = [];
        } else {
          inCode = false;
          var codeBody = trim(codeLines.join("\n"));
          if (codeBody.length >= 12) {
            var cSyms = extractSymbolsFromText(codeBody);
            for (var cs = 0; cs < cSyms.length; cs++) {
              signatures.push({
                name: cSyms[cs].name, namespace: cSyms[cs].namespace, signature: cSyms[cs].signature,
                heading: heading, doc: "Example (" + heading + "): " + codeBody.slice(0, 180).replace(/\n/g, " ")
              });
            }
            examples.push({ topic: heading, lang: codeLang || (bookMeta && bookMeta.lang) || "code", code: codeBody, symbols: cSyms.map(function (x) { return x.name; }) });
            cards.push({
              kind: "example", topic: heading + " example",
              fullText: "Example (" + (codeLang || (bookMeta && bookMeta.lang) || "code") + "): " + codeBody.replace(/\n/g, " "),
              symbols: cSyms.map(function (x) { return x.name; })
            });
          }
          codeLines = [];
        }
        continue;
      }
      if (inCode) { codeLines.push(line); continue; }
      var hm = /^(#{1,4})\s+(.+)$/.exec(line);
      if (hm) { flushPara(); heading = trim(hm[2]); continue; }
      if (/^\s*$/.test(line)) { flushPara(); continue; }
      para.push(line.replace(/^\s*[-*+]\s+/, ""));
    }
    flushPara();

    return { cards: cards, invariants: invariants, examples: examples, signatures: signatures, deprecations: deprecations };
  }

  /* ======================================================================
     3. MULTI-BOOK MANUAL FORGE (DEDUP, CORROBORATION, VERSION RESOLUTION, 2-HOP GRAPH)
     ====================================================================== */
  function ManualForge(opts) {
    opts = opts || {};
    this.lang = opts.lang || "javascript";
    this.apiName = opts.apiName || "custom";
    this.books = [];
    this.cards = [];
    this.symbols = Object.create(null);
    this.namespaces = Object.create(null);
    this.deprecated = Object.create(null);
    this.invariants = [];
    this.invariantSigs = [];
    this.examples = [];
    this._store = null;
    this._dirty = true;
  }

  /* Ingest a coding manual, tutorial, cookbook, or API reference.
     bookMeta: { title, lang, api, version (numeric e.g. 1, 2, 187), priority (API ref=3, cookbook=2, tutorial=1) } */
  ManualForge.prototype.ingestBook = function (rawText, bookMeta) {
    bookMeta = bookMeta || {};
    var bookId = this.books.length;
    var ver = Number(bookMeta.version) || 1;
    var prio = Number(bookMeta.priority) || 1;
    var rank = ver * 100 + prio;
    var title = bookMeta.title || ("Book_" + (bookId + 1));
    var shelf = (bookMeta.api || this.apiName) + "_" + (bookMeta.lang || this.lang);

    var parsed = parseManualText(rawText, { title: title, lang: bookMeta.lang || this.lang });
    var addedCards = 0, mergedCards = 0, i, j;

    /* 1. Merge cards using 128-bit SimHash deduplication + corroboration boost */
    for (i = 0; i < parsed.cards.length; i++) {
      var pc = parsed.cards[i];
      var sig = sigOfText(pc.topic + " " + pc.fullText);
      var dupIdx = -1;
      for (j = 0; j < this.cards.length; j++) {
        if (hamming128(sig, this.cards[j].sig) <= 10) { dupIdx = j; break; }
      }
      var cardId;
      if (dupIdx >= 0) {
        var existing = this.cards[dupIdx];
        existing.corroborations++;
        if (existing.bookIds.indexOf(bookId) < 0) existing.bookIds.push(bookId);
        if (rank > existing.rank) {
          existing.fullText = pc.fullText;
          existing.topic = pc.topic;
          existing.rank = rank;
          existing.version = ver;
        }
        for (j = 0; j < pc.symbols.length; j++) {
          if (existing.symbols.indexOf(pc.symbols[j]) < 0) existing.symbols.push(pc.symbols[j]);
        }
        cardId = existing.id;
        mergedCards++;
      } else {
        cardId = this.cards.length;
        this.cards.push({
          id: cardId, shelf: shelf, kind: pc.kind, topic: pc.topic, fullText: pc.fullText,
          symbols: pc.symbols.slice(0), sig: sig, rank: rank, version: ver,
          corroborations: 1, bookIds: [bookId]
        });
        addedCards++;
      }
      for (j = 0; j < pc.symbols.length; j++) {
        var sn = pc.symbols[j];
        if (!this.symbols[sn]) {
          var dot = Math.max(sn.lastIndexOf("."), sn.lastIndexOf("::"));
          var ns = dot > 0 ? sn.slice(0, dot) : "";
          this.symbols[sn] = { name: sn, namespace: ns, signature: sn, doc: "", rank: -1, version: ver, count: 0, bookIds: [], cardIds: [] };
          if (ns) { if (!this.namespaces[ns]) this.namespaces[ns] = []; this.namespaces[ns].push(sn); }
        }
        if (this.symbols[sn].cardIds.indexOf(cardId) < 0) this.symbols[sn].cardIds.push(cardId);
      }
    }

    /* 2. Merge API signatures: higher version/priority supersedes older signatures */
    for (i = 0; i < parsed.signatures.length; i++) {
      var ps = parsed.signatures[i], rec = this.symbols[ps.name];
      if (!rec) {
        rec = this.symbols[ps.name] = {
          name: ps.name, namespace: ps.namespace, signature: ps.signature, doc: ps.doc,
          rank: rank, version: ver, count: 0, bookIds: [], cardIds: []
        };
        if (ps.namespace) {
          if (!this.namespaces[ps.namespace]) this.namespaces[ps.namespace] = [];
          if (this.namespaces[ps.namespace].indexOf(ps.name) < 0) this.namespaces[ps.namespace].push(ps.name);
        }
      }
      rec.count++;
      if (rec.bookIds.indexOf(bookId) < 0) rec.bookIds.push(bookId);
      if (rank > rec.rank || (rank === rec.rank && ps.signature.length > rec.signature.length)) {
        rec.signature = ps.signature;
        if (ps.doc) rec.doc = ps.doc;
        rec.rank = rank; rec.version = ver;
      }
    }

    /* 3. Record deprecations & version migrations */
    for (i = 0; i < parsed.deprecations.length; i++) {
      var dp = parsed.deprecations[i];
      var curD = this.deprecated[dp.oldSym];
      if (!curD || rank >= curD.rank) {
        this.deprecated[dp.oldSym] = { replacement: dp.replacement, reason: dp.reason, rank: rank, version: ver };
      }
    }

    /* 4. Deduplicate hard invariants across books */
    for (i = 0; i < parsed.invariants.length; i++) {
      var inv = parsed.invariants[i], isig = sigOfText(inv.text), dupInv = false;
      for (j = 0; j < this.invariantSigs.length; j++) {
        if (hamming128(isig, this.invariantSigs[j]) <= 12) { dupInv = true; break; }
      }
      if (!dupInv) {
        this.invariantSigs.push(isig);
        this.invariants.push({ text: inv.text, heading: inv.heading, rank: rank, version: ver });
      }
    }

    for (i = 0; i < parsed.examples.length; i++) this.examples.push(parsed.examples[i]);

    var meta = {
      id: bookId, title: title, lang: bookMeta.lang || this.lang, api: bookMeta.api || this.apiName,
      version: ver, priority: prio, addedCards: addedCards, mergedCards: mergedCards
    };
    this.books.push(meta);
    this._dirty = true;
    return meta;
  };

  ManualForge.prototype._ensureStore = function () {
    if (!this._dirty && this._store) return this._store;
    var recs = [], i, c;
    for (i = 0; i < this.cards.length; i++) {
      c = this.cards[i];
      recs.push({ shelf: c.shelf, topic: c.topic, fullText: c.fullText });
    }
    var st = new S.OffsetShelfStore();
    st.buildFromRecords(recs);
    this._store = st;
    this._dirty = false;
    return st;
  };

  /* 2-HOP SYMBOL-GRAPH RETRIEVAL (drop-in compatible with EvelynCodeLoop!):
     Hop 1: BM25 over all deduplicated cards, boosted by corroboration across books + version rank.
     Hop 2: Inspects symbols referenced in Hop-1 hits (and query) and auto-attaches verified
            signatures & deprecation warnings from ANY ingested book! */
  ManualForge.prototype.searchFull = function (query, topK) {
    var k = topK || 4, st = this._ensureStore();
    var ranked = st.rank(query), scored = [], i, j, id, card, boost;
    for (i = 0; i < Math.min(ranked.length, k * 4); i++) {
      id = ranked[i][0]; card = this.cards[id];
      boost = Math.min(2.0, 1.0 + 0.18 * (card.corroborations - 1));
      scored.push({ id: id, score: ranked[i][1] * boost });
    }
    scored.sort(function (a, b) { return b.score - a.score || a.id - b.id; });

    var hits = [], symSeen = Object.create(null), sigLines = [], depLines = [];
    var hop1Count = Math.min(k, scored.length);
    for (i = 0; i < hop1Count; i++) {
      var hit = st.readFullText(scored[i].id);
      hit.score = scored[i].score;
      hit.corroborations = this.cards[scored[i].id].corroborations;
      hits.push(hit);
      var syms = this.cards[scored[i].id].symbols;
      for (j = 0; j < syms.length; j++) symSeen[syms[j]] = true;
    }

    var qSyms = extractSymbolsFromText(query);
    for (i = 0; i < qSyms.length; i++) symSeen[qSyms[i].name] = true;

    /* Expand Hop 2: if a referenced symbol is deprecated, ALSO pull its replacement's signature! */
    var extraSyms = [];
    for (var sName in symSeen) {
      if (this.deprecated[sName] && this.deprecated[sName].replacement) {
        extraSyms.push(this.deprecated[sName].replacement);
      }
    }
    for (i = 0; i < extraSyms.length; i++) symSeen[extraSyms[i]] = true;

    for (var symKey in symSeen) {
      if (this.deprecated[symKey]) {
        var dp = this.deprecated[symKey];
        depLines.push("AVOID " + symKey + (dp.replacement ? (" -> USE " + dp.replacement) : "") + " (" + dp.reason.slice(0, 90) + ")");
      }
      if (this.symbols[symKey] && this.symbols[symKey].signature && !this.deprecated[symKey]) {
        sigLines.push(this.symbols[symKey].signature);
      }
    }
    if (sigLines.length || depLines.length) {
      var hop2Text = (sigLines.length ? "Verified API Signatures: " + sigLines.slice(0, 10).join("; ") + ". " : "") +
                     (depLines.length ? "Deprecations: " + depLines.slice(0, 4).join(" | ") : "");
      hits.push({
        id: 900000, shelf: this.apiName + "_symbols", topic: "verified api signatures (2-hop)",
        fullText: hop2Text, bytesRead: hop2Text.length, score: hits.length ? hits[0].score * 0.9 : 1.0
      });
    }
    return hits;
  };

  ManualForge.prototype.searchScored = function (query, topK) {
    var hits = this.searchFull(query, topK);
    var top = hits.length ? (hits[0].score || 0) : 0;
    var second = hits.length > 1 ? (hits[1].score || 0) : 0;
    return { hits: hits, topScore: top, secondScore: second, gap: top - second, relGap: top > 0 ? (top - second) / top : 0 };
  };

  /* ======================================================================
     4. LANGUAGE-AGNOSTIC API & SYNTAX VERIFIER (PLUGS INTO EVELYN CODE LOOP)
     ====================================================================== */
  function bareMap(o) {
    var m = Object.create(null), k;
    if (o) for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) m[k] = o[k];
    return m;
  }

  function checkBalancedDelimiters(code) {
    var stack = [], pairs = { ")": "(", "]": "[", "}": "{" };
    var inStr = 0, esc = false, inLineCmt = false, inBlkCmt = false, i, ch, nxt;
    for (i = 0; i < code.length; i++) {
      ch = code.charAt(i);
      nxt = i + 1 < code.length ? code.charAt(i + 1) : "";
      if (inLineCmt) { if (ch === "\n") inLineCmt = false; continue; }
      if (inBlkCmt) { if (ch === "*" && nxt === "/") { inBlkCmt = false; i++; } continue; }
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === inStr) inStr = 0;
        continue;
      }
      if (ch === "/" && nxt === "/") { inLineCmt = true; i++; continue; }
      if (ch === "/" && nxt === "*") { inBlkCmt = true; i++; continue; }
      if (ch === "\"" || ch === "'" || ch === "`") { inStr = ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") stack.push(ch);
      else if (ch === ")" || ch === "]" || ch === "}") {
        if (!stack.length || stack[stack.length - 1] !== pairs[ch]) return "Unbalanced delimiter '" + ch + "'";
        stack.pop();
      }
    }
    if (stack.length) return "Unclosed delimiter '" + stack[stack.length - 1] + "'";
    return null;
  }

  ManualForge.prototype.verifyApiCode = function (code, opts) {
    opts = opts || {};
    var src = String(code || ""), errors = [], i, m;

    var delimErr = checkBalancedDelimiters(src);
    if (delimErr) errors.push("Syntax check: " + delimErr);

    var langLow = (opts.lang || this.lang).toLowerCase();
    if (langLow.indexOf("js") >= 0 || langLow === "javascript") {
      try { new Function(src); } catch (e) { errors.push("JS syntax error: " + String(e && e.message || e).slice(0, 140)); }
    }

    for (var oldSym in this.deprecated) {
      var escOld = oldSym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp("(^|[^A-Za-z0-9_])" + escOld + "([^A-Za-z0-9_]|$)").test(src)) {
        var dp = this.deprecated[oldSym];
        errors.push("Deprecated API '" + oldSym + "' used" + (dp.replacement ? "; replace with '" + dp.replacement + "'" : "") + ".");
      }
    }

    var callRe = /\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|::[A-Za-z_][A-Za-z0-9_]*)+)\b/g;
    var checked = Object.create(null);
    while ((m = callRe.exec(src)) !== null) {
      var full = m[1];
      if (checked[full]) continue;
      checked[full] = true;
      var dot = Math.max(full.lastIndexOf("."), full.lastIndexOf("::"));
      var ns = full.slice(0, dot);
      var knownList = this.namespaces[ns];
      if (!knownList || knownList.length < 2) continue;
      if (this.symbols[full]) continue;

      var best = null, bestD = 99;
      for (i = 0; i < knownList.length; i++) {
        if (this.deprecated[knownList[i]]) continue;
        var d = editDistance(full, knownList[i]);
        if (d < bestD) { bestD = d; best = knownList[i]; }
      }
      errors.push("Unknown API symbol '" + full + "' not found in ingested " + ns + " manuals" +
        (best && bestD <= 6 ? ("; did you mean '" + best + "'?") : "."));
    }

    return { ok: errors.length === 0, errors: errors };
  };

  /* ======================================================================
     5. SELF-SUPERVISED PAIR MINER, SYSTEM RULES, .ESHF & JSON PERSISTENCE
     Capacity split: the card is IN the prompt; the target only COPIES its
     symbols inside a fence. Reciting a signature from a short cue fights the
     weight budget and trains hallucination.
     ====================================================================== */
  ManualForge.prototype.mineTrainingPairs = function (maxPairs) {
    var pairs = [], lim = maxPairs || 400, i, j;
    var multi = this.books.length > 1 ? 1 : 0;
    var fence = FENCE;

    function cardBlock(c) {
      return "[card " + (c.topic || c.id) + "]\n" + String(c.fullText || "").slice(0, 280);
    }

    function fencedUse(symName, signature) {
      var call = signature && /\(/.test(signature) ? signature.slice(0, 48) : (symName + "()");
      return fence + "js\n" + call + ";\n" + fence;
    }

    /* USE: card in prompt → fenced copy of one of its symbols (short target). */
    for (i = 0; i < this.cards.length && pairs.length < lim; i++) {
      var c = this.cards[i];
      if (!c.fullText || c.fullText.length < 20) continue;
      var syms = c.symbols || [];
      var pick = null;
      for (j = 0; j < syms.length; j++) {
        if (this.deprecated[syms[j]]) continue;
        if (this.symbols[syms[j]] && this.symbols[syms[j]].signature) { pick = this.symbols[syms[j]]; break; }
        pick = { name: syms[j], signature: syms[j] + "()" };
        break;
      }
      if (!pick) continue;
      pairs.push({
        prompt: "USE:" + this.apiName + "\n" + cardBlock(c) + "\nWrite a fenced call that uses ONLY a symbol from the card.",
        target: fencedUse(pick.name, pick.signature).slice(0, 72),
        heads: [c.kind === "example" ? 0.55 : 0.35, 1, 1, multi, 0],
        kind: "use_card"
      });
    }

    /* FIX: wrong name + card → copy the card's spelling (not recite from memory). */
    for (var oldS in this.deprecated) {
      if (pairs.length >= lim) break;
      var dp = this.deprecated[oldS];
      if (!dp.replacement) continue;
      var repl = dp.replacement;
      var fixCard = null;
      if (this.symbols[repl] && this.symbols[repl].cardIds && this.symbols[repl].cardIds.length) {
        fixCard = this.cards[this.symbols[repl].cardIds[0]] || null;
      }
      pairs.push({
        prompt: "FIX:" + oldS + "\n" +
          (fixCard ? cardBlock(fixCard) + "\n" : "") +
          "Checker: Unknown API symbol '" + oldS + "'. Replace with the card spelling.",
        target: (fence + "js\n" + repl + ";\n" + fence).slice(0, 72),
        heads: [0.20, 1, 1, multi, 1],
        kind: "fix_copy"
      });
    }

    /* SIG: card-conditioned copy (signature sits on the card text). */
    for (var sName in this.symbols) {
      if (pairs.length >= lim) break;
      var sym = this.symbols[sName];
      if (!sym.signature || sym.signature.length < 4 || this.deprecated[sName]) continue;
      var sigCard = null;
      if (sym.cardIds && sym.cardIds.length) sigCard = this.cards[sym.cardIds[0]] || null;
      if (!sigCard) {
        sigCard = {
          topic: sym.name,
          fullText: sym.signature + (sym.doc ? (" — " + sym.doc) : ""),
          symbols: [sym.name]
        };
      }
      pairs.push({
        prompt: "SIG:" + this.apiName + "\n" + cardBlock(sigCard) + "\nCopy the signature of " + sym.name + " into a fenced block.",
        target: fencedUse(sym.name, sym.signature).slice(0, 72),
        heads: [0.25, 1, 1, multi, 0],
        kind: "sig_copy"
      });
    }
    return pairs;
  };

  ManualForge.prototype.systemRules = function (maxRules) {
    var sorted = this.invariants.slice(0).sort(function (a, b) { return b.rank - a.rank; });
    var lines = [], i;
    for (i = 0; i < Math.min(maxRules || 8, sorted.length); i++) lines.push("- " + sorted[i].text);
    return "Language: " + this.lang + " | API/System: " + this.apiName + " (" + this.books.length + " manual(s) fused).\n" +
      (lines.length ? ("Verified manual invariants:\n" + lines.join("\n")) : "");
  };

  ManualForge.prototype.toEshfBuffer = function () {
    if (!LR || !LR.buildEshfBuffer) throw new Error("ManualForge.toEshfBuffer requires EvelynLockRing.buildEshfBuffer");
    var recs = [], i;
    for (i = 0; i < this.cards.length; i++) {
      recs.push({ shelf: this.cards[i].shelf, topic: this.cards[i].topic, fullText: this.cards[i].fullText });
    }
    return LR.buildEshfBuffer(recs);
  };

  /* Persist fused multi-book knowledge cleanly to EvelynBrowserStore (IndexedDB) or JSON file */
  ManualForge.prototype.toJSON = function () {
    var cardsOut = [], i;
    for (i = 0; i < this.cards.length; i++) {
      var c = this.cards[i];
      cardsOut.push({
        id: c.id, shelf: c.shelf, kind: c.kind, topic: c.topic, fullText: c.fullText,
        symbols: c.symbols, sig: [c.sig[0], c.sig[1], c.sig[2], c.sig[3]],
        rank: c.rank, version: c.version, corroborations: c.corroborations, bookIds: c.bookIds
      });
    }
    return {
      lang: this.lang, apiName: this.apiName, books: this.books, cards: cardsOut,
      symbols: this.symbols, namespaces: this.namespaces, deprecated: this.deprecated,
      invariants: this.invariants, examples: this.examples
    };
  };

  ManualForge.fromJSON = function (o) {
    var f = new ManualForge({ lang: o.lang, apiName: o.apiName });
    f.books = o.books || [];
    f.symbols = bareMap(o.symbols);
    f.namespaces = bareMap(o.namespaces);
    f.deprecated = bareMap(o.deprecated);
    f.invariants = o.invariants || []; f.examples = o.examples || [];
    f.cards = [];
    var i, c;
    for (i = 0; i < (o.cards || []).length; i++) {
      c = o.cards[i];
      var s = new Uint32Array(4);
      if (c.sig) { s[0] = c.sig[0]; s[1] = c.sig[1]; s[2] = c.sig[2]; s[3] = c.sig[3]; }
      f.cards.push({
        id: c.id, shelf: c.shelf, kind: c.kind, topic: c.topic, fullText: c.fullText,
        symbols: c.symbols || [], sig: s, rank: c.rank, version: c.version,
        corroborations: c.corroborations || 1, bookIds: c.bookIds || []
      });
    }
    for (i = 0; i < f.invariants.length; i++) f.invariantSigs.push(sigOfText(f.invariants[i].text));
    f._dirty = true;
    return f;
  };

  var API = {
    parseManualText: parseManualText,
    extractSymbolsFromText: extractSymbolsFromText,
    editDistance: editDistance,
    ManualForge: ManualForge
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynManualForge = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
