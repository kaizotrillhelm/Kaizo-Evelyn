/* evelyn_memo.js - Memory-as-a-model reflections for Evelyn shelves.
   Five steps: facts, merge, rewrite until a pair stands alone, entity questions,
   cross-book links → a fixed-size memory cartridge. The tutor interviews it in
   three turns and never writes TNY2 weights. Written fresh from MeMo / arXiv:2605.15156 ideas.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  function norm(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function splitSentences(text) {
    return String(text || "").split(/[.!?]+/).map(norm).filter(function (s) { return s.length > 8; });
  }

  /* Step 1: extract simple fact QA pairs from prose. */
  function extractFacts(docs) {
    var out = [], i, j, sents, s, m;
    docs = docs || [];
    for (i = 0; i < docs.length; i++) {
      sents = splitSentences(docs[i].text || docs[i]);
      for (j = 0; j < sents.length; j++) {
        s = sents[j];
        m = s.match(/^(.+?)\s+(is|are|was|were|has|have|means)\s+(.+)$/i);
        if (m) {
          out.push({
            q: "What " + m[2].toLowerCase() + " " + m[1] + "?",
            a: m[3],
            kind: "fact",
            source: docs[i].id || i
          });
        } else {
          out.push({
            q: "What does this say: " + s.slice(0, 48) + (s.length > 48 ? "…" : "") + "?",
            a: s,
            kind: "direct",
            source: docs[i].id || i
          });
        }
      }
    }
    return out;
  }

  /* Step 2: merge pairs that share a subject word. */
  function consolidate(pairs) {
    var byKey = Object.create(null), i, p, key, words, out = [], k;
    for (i = 0; i < pairs.length; i++) {
      p = pairs[i];
      words = norm(p.q).toLowerCase().split(/\W+/).filter(Boolean);
      key = words.slice(0, 3).join(" ");
      if (!byKey[key]) byKey[key] = [];
      byKey[key].push(p);
    }
    for (k in byKey) {
      if (!Object.prototype.hasOwnProperty.call(byKey, k)) continue;
      if (byKey[k].length === 1) out.push(byKey[k][0]);
      else {
        out.push({
          q: "What is known about: " + k + "?",
          a: byKey[k].map(function (x) { return x.a; }).join("; "),
          kind: "merged",
          source: byKey[k].map(function (x) { return x.source; })
        });
      }
    }
    return out.concat(pairs);
  }

  /* Step 3: rewrite until self-contained (no leading pronouns / "above"). */
  function verifyRewrite(pairs) {
    var out = [], i, p, q, a, bad;
    for (i = 0; i < pairs.length; i++) {
      p = pairs[i];
      q = norm(p.q); a = norm(p.a);
      bad = /^(they|it|this|that|these|those|he|she)\b/i.test(q) ||
            /\b(above|below|the table|as noted)\b/i.test(q);
      if (bad) {
        q = "In the source text, " + q.replace(/^(they|it|this|that)\b/i, "the subject");
      }
      if (!a || a.length < 2) continue;
      out.push({ q: q, a: a, kind: p.kind || "verified", source: p.source });
    }
    return out;
  }

  /* Step 4: entity surfacing — reverse questions. */
  function entitySurface(pairs) {
    var out = pairs.slice(0), i, p, ent;
    for (i = 0; i < pairs.length; i++) {
      p = pairs[i];
      ent = norm(p.a).split(/\s+/).slice(0, 4).join(" ");
      if (ent.length < 2) continue;
      out.push({
        q: "Which entity matches: " + norm(p.q).replace(/\?$/, "") + "?",
        a: ent,
        kind: "entity",
        source: p.source
      });
    }
    return out;
  }

  /* Step 5: cross-document links when two answers share a token. */
  function crossLink(pairs) {
    var out = pairs.slice(0), i, j, ai, aj, shared, wa, wb, setA, t;
    for (i = 0; i < pairs.length; i++) {
      ai = norm(pairs[i].a).toLowerCase().split(/\W+/).filter(function (w) { return w.length > 3; });
      setA = Object.create(null);
      for (t = 0; t < ai.length; t++) setA[ai[t]] = true;
      for (j = i + 1; j < pairs.length; j++) {
        if (pairs[i].source === pairs[j].source) continue;
        aj = norm(pairs[j].a).toLowerCase().split(/\W+/).filter(function (w) { return w.length > 3; });
        shared = [];
        for (t = 0; t < aj.length; t++) if (setA[aj[t]]) shared.push(aj[t]);
        if (shared.length === 0) continue;
        out.push({
          q: "How do these relate via " + shared[0] + "?",
          a: pairs[i].a + " | " + pairs[j].a,
          kind: "cross",
          source: [pairs[i].source, pairs[j].source]
        });
      }
    }
    return out;
  }

  function buildCartridge(docs, opts) {
    opts = opts || {};
    var max = opts.maxPairs || 64;
    var pairs = extractFacts(docs);
    pairs = consolidate(pairs);
    pairs = verifyRewrite(pairs);
    pairs = entitySurface(pairs);
    pairs = crossLink(pairs);
    if (pairs.length > max) pairs = pairs.slice(0, max);
    return {
      version: 1,
      maxPairs: max,
      pairs: pairs,
      size: pairs.length
    };
  }

  /* Three-turn interview: sub-query → pull → reason over answers. Never touches model weights. */
  function interview(cartridge, question, opts) {
    opts = opts || {};
    var q = norm(question).toLowerCase();
    var words = q.split(/\W+/).filter(Boolean);
    var scored = [], i, p, score, w, text;
    cartridge = cartridge || { pairs: [] };
    for (i = 0; i < cartridge.pairs.length; i++) {
      p = cartridge.pairs[i];
      text = (p.q + " " + p.a).toLowerCase();
      score = 0;
      for (w = 0; w < words.length; w++) if (text.indexOf(words[w]) >= 0) score++;
      if (score > 0) scored.push({ score: score, pair: p });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    var top = scored.slice(0, opts.k || 3).map(function (x) { return x.pair; });
    var turn1 = { role: "decompose", queries: words.slice(0, 6) };
    var turn2 = { role: "pull", pairs: top };
    var turn3 = {
      role: "reason",
      answer: top.length ? top.map(function (p) { return p.a; }).join(" ") : "",
      grounded: top.length > 0
    };
    return { turns: [turn1, turn2, turn3], answer: turn3.answer, grounded: turn3.grounded };
  }

  /* Guard: callers pass a copy of TNY2 bytes; interview must not mutate them. */
  function interviewLeavesWeights(cartridge, question, weightBytes) {
    var before = weightBytes ? weightBytes.slice(0) : null;
    var r = interview(cartridge, question);
    var same = true, i;
    if (before && weightBytes) {
      if (before.length !== weightBytes.length) same = false;
      else for (i = 0; i < before.length; i++) if (before[i] !== weightBytes[i]) { same = false; break; }
    }
    return { result: r, weightsUnchanged: same };
  }

  var API = {
    extractFacts: extractFacts,
    consolidate: consolidate,
    verifyRewrite: verifyRewrite,
    entitySurface: entitySurface,
    crossLink: crossLink,
    buildCartridge: buildCartridge,
    interview: interview,
    interviewLeavesWeights: interviewLeavesWeights
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMemo = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
