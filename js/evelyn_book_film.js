/* evelyn_book_film.js - the book film planner (2026-11-30).
   A chapter of any Bible -> scenes a film can be built from: who speaks which exact words, who is where, what they do,
   where each scene cuts and why. Every decision is made here, in code, from the tables of evelyn_book_film_data.js;
   nothing is decided by hand and nothing is invented. A word the planner cannot place is reported, never guessed.

   Plain ES5 with no dependencies. Runs by <script> (after evelyn_book_cinema.js and evelyn_book_film_data.js),
   by require, or from the command line:
     node js/evelyn_book_film.js plan <bible file> [--chapter 1] [--lang en] [--out <folder>]
   which writes plan.json and plan.md into the folder.

   What it decides, in order, for each verse:
     1 segments   narration and speech, each an exact slice of the verse (the slices put back together are the verse)
     2 speakers   who says each speech and to whom, from the clause that opens it, with pronouns resolved by recency
     3 places     where each person, group, vehicle and creature is, from motion, carrying and location words
     4 actions    the book verbs the narration names, each with the route that will play it
   then for the chapter:
     5 cuts       a scene cut after a verse when the place changes, or a time word and a turn to a new party add up
     6 scenes     verses, site, cast with roles, lines, actions, seconds at the narration rate, gaps
   API: planChapter(sourceText, opts) -> plan; splitSpeech, buildLexicon, findMentions, renderMarkdown */
(function (root) {
  "use strict";

  var isNode = typeof module !== "undefined" && module.exports;
  var Book = isNode ? require("./evelyn_book_cinema.js") : root.EvelynBookCinema;
  var DEFAULT_DATA = isNode ? require("./evelyn_book_film_data.js") : root.EvelynBookFilmData;

  /* ---------- small helpers ---------- */
  function fnv1a(str) {
    var h = 0x811c9dc5, s = String(str || ""), i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xff; h = (h * 0x01000193) >>> 0; }
    return ("00000000" + h.toString(16)).slice(-8);
  }
  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function isLetter(c) { return !!c && /[A-Za-zÀ-ɏ']/.test(c); }
  function has(arr, x) { return arr.indexOf(x) >= 0; }
  function round1(x) { return Math.round(x * 10) / 10; }
  function lastWordBefore(text, idx) {
    var m = /([A-Za-zÀ-ɏ']+)\s*$/.exec(text.slice(0, idx));
    return m ? m[1] : "";
  }

  /* ---------- lexicon ---------- */
  function buildLexicon(data, lang) {
    var byId = {}, names = [], i, e, list, j;
    for (i = 0; i < data.entities.length; i++) {
      e = data.entities[i];
      byId[e.id] = e;
      list = (e.names && (e.names[lang] || e.names.en)) || [];
      for (j = 0; j < list.length; j++) names.push({ text: list[j], id: e.id });
    }
    names.sort(function (a, b) { return b.text.length - a.text.length; });
    return { byId: byId, names: names, lang: data.language[lang] || data.language.en, langCode: lang };
  }

  /* Every name and pronoun in text[from, to), longest name first, whole words only, case kept (the LORD is not "lord"). */
  function findMentions(text, lex, from, to) {
    var out = [], taken = [], i, n, idx, end, k, clash, pr, re, m, w;
    from = from || 0; to = to === undefined ? text.length : to;
    var slice = text.slice(0, to);
    for (i = 0; i < lex.names.length; i++) {
      n = lex.names[i];
      idx = slice.indexOf(n.text, from);
      while (idx >= 0) {
        end = idx + n.text.length;
        if (!isLetter(slice.charAt(idx - 1)) && !isLetter(slice.charAt(end))) {
          clash = false;
          for (k = 0; k < taken.length; k++) if (idx < taken[k][1] && end > taken[k][0]) { clash = true; break; }
          if (!clash) { out.push({ id: n.id, start: idx, end: end, text: n.text }); taken.push([idx, end]); }
        }
        idx = slice.indexOf(n.text, idx + 1);
      }
    }
    pr = lex.lang.pronouns;
    re = /[A-Za-z']+/g;
    re.lastIndex = from;
    while ((m = re.exec(slice)) !== null) {
      w = m[0].toLowerCase();
      if (!pr.hasOwnProperty(w)) continue;
      clash = false;
      for (k = 0; k < taken.length; k++) if (m.index < taken[k][1] && m.index + m[0].length > taken[k][0]) { clash = true; break; }
      if (!clash) out.push({ pronoun: w, start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    out.sort(function (a, b) { return a.start - b.start; });
    return out;
  }

  /* ---------- 1 segments: narration and speech ---------- */
  function introRegex(L) {
    return new RegExp("\\b(?:" + L.speechVerbs.map(escapeRe).join("|") + ")\\b[^,.;:?!]{0,40},\\s*(?:(?:" +
      L.speechOpen.map(escapeRe).join("|") + "),\\s*)?|\\b(?:" + L.speechOpen.map(escapeRe).join("|") + "),\\s*", "g");
  }
  function hasFirstSecondPerson(s, L) {
    var t = String(s).match(/[A-Za-z']+/g) || [], i, set = {};
    for (i = 0; i < L.firstSecondPerson.length; i++) set[L.firstSecondPerson[i].toLowerCase()] = 1;
    for (i = 0; i < t.length; i++) if (set[t[i].toLowerCase()]) return true;
    return false;
  }
  function startsWithAny(s, list) {
    var t = String(s).replace(/^\s+/, ""), i;
    for (i = 0; i < list.length; i++) if (t.indexOf(list[i] + " ") === 0 || t.indexOf(list[i] + ",") === 0) return list[i];
    return "";
  }
  /* index just past a sentence end inside [from, to) whose next sentence goes back to the narrator, or -1 */
  function narratorResumes(text, from, L) {
    var re = /[.?!]\s+(?=[A-Z])/g, m, nextStart, nextEnd, sentence;
    re.lastIndex = from;
    while ((m = re.exec(text)) !== null) {
      nextStart = m.index + m[0].length;
      var rest = text.slice(nextStart), mm = /[.?!](\s|$)/.exec(rest);
      nextEnd = mm ? nextStart + mm.index + 1 : text.length;
      sentence = text.slice(nextStart, nextEnd);
      if (startsWithAny(sentence, L.connectives) && !hasFirstSecondPerson(sentence, L)) return m.index + 1;
    }
    return -1;
  }

  /* text: one verse. carry: true when a speech from the verse before goes on in this one.
     -> { segments: [{ kind: 'narration'|'speech', start, end, intro: [s, e] }], open: 'explicit'|'implicit'|'' } */
  function splitSpeech(text, L, carry) {
    var segs = [], pos = 0, re = introRegex(L), m, s, e, open = "", quoted = /[“"]/.test(text);
    function narr(a, b) { if (b > a && text.slice(a, b).trim()) segs.push({ kind: "narration", start: a, end: b }); }
    if (quoted) {
      var q = /[“"]([^”"]*)[”"]/g;
      while ((m = q.exec(text)) !== null) {
        narr(pos, m.index);
        segs.push({ kind: "speech", start: m.index + 1, end: m.index + 1 + m[1].length, intro: [pos, m.index] });
        pos = m.index + m[0].length;
      }
      narr(pos, text.length);
      return { segments: segs, open: "" };
    }
    if (carry) {
      e = narratorResumes(text, 0, L);
      if (e < 0) { segs.push({ kind: "speech", start: 0, end: text.length, intro: null }); return { segments: segs, open: "implicit" }; }
      segs.push({ kind: "speech", start: 0, end: e, intro: null });
      pos = e;
    }
    re.lastIndex = pos;
    while ((m = re.exec(text)) !== null) {
      s = m.index + m[0].length;
      if (s >= text.replace(/\s+$/, "").length) { narr(pos, text.length); return { segments: segs, open: "explicit", openIntro: [m.index, s] }; }
      if (!/[A-Z]/.test(text.charAt(s))) { re.lastIndex = m.index + 1; continue; }
      narr(pos, s);
      e = narratorResumes(text, s, L);
      if (e < 0) { segs.push({ kind: "speech", start: s, end: text.length, intro: [m.index, s] }); return { segments: segs, open: "implicit" }; }
      segs.push({ kind: "speech", start: s, end: e, intro: [m.index, s] });
      pos = e;
      re.lastIndex = pos;
    }
    narr(pos, text.length);
    return { segments: segs, open: open };
  }

  /* ---------- 2 + 3 the reading state: recency, positions ---------- */
  function State(lex) {
    this.lex = lex;
    this.recent = [];   /* ids, newest first */
    this.pos = {};      /* id -> { at, part } */
  }
  State.prototype.touch = function (id) {
    var i = this.recent.indexOf(id);
    if (i >= 0) this.recent.splice(i, 1);
    this.recent.unshift(id);
  };
  State.prototype.resolve = function (pronoun, exclude, prefer) {
    var want = this.lex.lang.pronouns[pronoun], i, e;
    if (!want) return null;
    if (prefer && want.thing) for (i = 0; i < this.recent.length; i++) { e = this.lex.byId[this.recent[i]]; if (e && e.id !== exclude && has(prefer, e.kind)) return e.id; }
    for (i = 0; i < this.recent.length; i++) {
      e = this.lex.byId[this.recent[i]];
      if (!e || e.id === exclude) continue;
      if (want.thing) { if (has(["vehicle", "place", "environment", "creature"], e.kind)) return e.id; continue; }
      if (want.number === "many") { if (e.kind === "group") return e.id; continue; }
      if (e.kind === "person" && e.number === "one" && (!want.sex || e.sex === want.sex)) return e.id;
    }
    return null;
  };
  State.prototype.mentionId = function (mn, exclude, prefer) { return mn.id || this.resolve(mn.pronoun, exclude, prefer); };
  State.prototype.top = function (id) {
    var guard = 0, cur = id, e;
    while (cur && guard++ < 8) {
      e = this.lex.byId[cur];
      if (e && (e.kind === "place" || e.kind === "environment")) return cur;
      if (!this.pos[cur]) return cur;
      cur = this.pos[cur].at;
    }
    return cur;
  };
  State.prototype.siteOf = function (id) {
    var e = this.lex.byId[id], p;
    if (!e) return null;
    if (has(["vehicle", "place", "environment"], e.kind)) return { at: id, part: "", top: this.top(id) };
    p = this.pos[id];
    if (!p) return null;
    return { at: p.at, part: p.part || "", top: this.top(p.at) };
  };
  function siteKey(s) { return s ? s.at + "@" + s.top : ""; }

  /* the first mention in [a, b) that is not after a preposition: the subject of a clause */
  function subjectIn(text, a, b, mentions, L) {
    var i, mn, prev;
    for (i = 0; i < mentions.length; i++) {
      mn = mentions[i];
      if (mn.start < a || mn.start >= b) continue;
      if ((text.slice(a, mn.start).match(/[A-Za-z']+/g) || []).length > (L.subjectWithinWords || 4)) break;
      prev = lastWordBefore(text, mn.start);
      if (has(L.prepositions, prev.toLowerCase())) continue;
      if (mn.pronoun && (mn.pronoun === "him" || mn.pronoun === "them" || mn.pronoun === "her")) continue;
      return mn;
    }
    return null;
  }
  /* the mention right at index i (a target after "into", "unto" ...), allowing "the <part> of " before it */
  function targetAt(text, i, mentions) {
    var part = "", m = /^\s*the\s+([a-z]+)\s+of\s+/.exec(text.slice(i)), k;
    if (m) { part = m[1]; i += m[0].length; }
    while (text.charAt(i) === " ") i++;
    for (k = 0; k < mentions.length; k++) if (mentions[k].start === i) return { mention: mentions[k], part: part };
    return null;
  }
  function clauses(text, a, b) {
    var out = [], re = /[;:.?!]|,\s+(?=(?:and|but|so|then|for|because|to)\b)/g, m, start = a, seg = text.slice(0, b);
    re.lastIndex = a;
    while ((m = re.exec(seg)) !== null) { if (m.index > start) out.push([start, m.index]); start = m.index + m[0].length; }
    if (b > start) out.push([start, b]);
    return out;
  }

  /* ---------- the planner ---------- */
  function planChapter(sourceText, opts) {
    opts = opts || {};
    var data = opts.data || DEFAULT_DATA, langCode = opts.lang || "en";
    var lex = buildLexicon(data, langCode), L = lex.lang, C = data.cuts;
    var all = Book.parseBook(sourceText), chapter = opts.chapter || (all[0] && all[0].chapter) || 1;
    var verses = [], i;
    for (i = 0; i < all.length; i++) if (all[i].chapter === chapter) verses.push(all[i]);
    var bookCode = (verses[0] && verses[0].book) || opts.book || "";
    var st = new State(lex), carry = false, lastSite = null, lastSpeaker = null, lastAddressee = null;
    var unknownNames = {}, unmapped = {}, out = [], v, text, sp, segs, j, seg, mentions, nm, verbRes, hits, k;

    for (i = 0; i < verses.length; i++) {
      v = verses[i]; text = v.text;
      sp = splitSpeech(text, L, carry);
      segs = sp.segments;
      mentions = findMentions(text, lex, 0, text.length);
      var rec = { ref: v.ref, chapter: v.chapter, verse: v.verse, text: text, segments: [], subjects: [], moves: [],
                  mentions: [], speeches: [], actions: [], seconds: round1(Book.buildKaraokeWordTimings(text, C.wordsPerMinute).totalDurationMs / 1000),
                  timeWord: startsWithAny(text, L.timeWords), site: null };

      /* narration first, in reading order, so pronouns resolve the way a reader resolves them */
      for (j = 0; j < segs.length; j++) {
        seg = segs[j];
        if (seg.kind === "narration") readNarration(text, seg.start, seg.end, mentions, st, lex, rec);
        else readSpeech(text, seg, segs, j, mentions, st, lex, rec, data, i > 0 ? out[i - 1] : null);
      }

      /* vehicle in a verse with an environment and no arrival: it is out on that environment */
      var envs = [], vehs = [];
      for (k = 0; k < rec.mentions.length; k++) {
        var ent = lex.byId[rec.mentions[k].id];
        if (!ent || rec.mentions[k].inSpeech) continue;
        if (ent.kind === "environment" && !has(envs, ent.id)) envs.push(ent.id);
        if (ent.kind === "vehicle" && has(rec.subjects, ent.id) && !has(vehs, ent.id)) vehs.push(ent.id);
      }
      for (k = 0; k < vehs.length; k++) if (envs.length) {
        var arrived = false, q;
        for (q = 0; q < rec.moves.length; q++) if (rec.moves[q].who === vehs[k]) arrived = true;
        if (!arrived) { st.pos[vehs[k]] = { at: envs[0], part: "" }; rec.moves.push({ who: vehs[k], to: envs[0], part: "", how: "on" }); }
      }

      /* the verse's site: where its last placed subject is */
      var site = null;
      for (k = rec.subjects.length - 1; k >= 0 && !site; k--) if (placeable(lex.byId[rec.subjects[k]])) site = st.siteOf(rec.subjects[k]);
      rec.site = site || lastSite;
      if (site) lastSite = site;

      /* names nobody listed */
      var cap = /[A-Z][a-zÀ-ɏ']+/g, cm;
      while ((cm = cap.exec(text)) !== null) {
        var before = text.slice(0, cm.index).replace(/\s+$/, ""), covered = false;
        if (cm[0].length < 2 || before === "" || /[.?!:;,]$/.test(before)) continue;
        for (k = 0; k < mentions.length; k++) if (cm.index >= mentions[k].start && cm.index < mentions[k].end) covered = true;
        if (covered) continue;
        if (!unknownNames[cm[0]]) unknownNames[cm[0]] = [];
        unknownNames[cm[0]].push(v.ref);
      }

      /* book verbs, on narration only */
      for (j = 0; j < segs.length; j++) {
        if (segs[j].kind !== "narration") continue;
        var nt = text.slice(0, segs[j].end), covers = [], reported = [], rq, rr;
        rq = new RegExp("\\b(?:" + (L.reportMarks || []).map(escapeRe).join("|") + ")\\b[^.;:]*", "g");
        if ((L.reportMarks || []).length) { rq.lastIndex = segs[j].start; while ((rr = rq.exec(nt)) !== null) { reported.push([rr.index, rr.index + rr[0].length]); if (rq.lastIndex === rr.index) rq.lastIndex++; } }
        for (k = 0; k < data.verbs.length; k++) {
          verbRes = new RegExp(data.verbs[k].re, "g"); verbRes.lastIndex = segs[j].start;
          while ((hits = verbRes.exec(nt)) !== null) {
            if (hits.index < segs[j].start) continue;
            var agent = agentAt(rec, hits.index), inRep = false;
            for (var rx = 0; rx < reported.length; rx++) if (hits.index >= reported[rx][0] && hits.index < reported[rx][1]) inRep = true;
            if (verbRes.lastIndex === hits.index) verbRes.lastIndex++;
            if (inRep) continue;
            if (data.verbs[k].body && !(agent && placeable(lex.byId[agent]))) { rec.skipped = rec.skipped || []; rec.skipped.push({ verb: data.verbs[k].id, words: hits[0], why: "no one with a body does it" }); covers.push([hits.index, hits.index + hits[0].length]); continue; }
            rec.actions.push({ verb: data.verbs[k].id, at: hits.index, words: hits[0], agent: agent, stage: data.verbs[k].stage,
                               route: data.verbs[k].route, needs: data.verbs[k].needs || "", solemn: !!data.verbs[k].solemn });
            covers.push([hits.index, hits.index + hits[0].length]);
          }
        }
        var pw = /[A-Za-z]+/g, pm, low;
        pw.lastIndex = segs[j].start;
        while ((pm = pw.exec(nt)) !== null) {
          low = pm[0].toLowerCase();
          if (!(/ed$/.test(low) && low.length > 3) && !has(L.irregularPast, low)) continue;
          if (has(L.notActions, low)) continue;
          var inside = false;
          for (k = 0; k < covers.length; k++) if (pm.index >= covers[k][0] && pm.index < covers[k][1]) inside = true;
          for (k = 0; k < reported.length; k++) if (pm.index >= reported[k][0] && pm.index < reported[k][1]) inside = true;
          if (inside) continue;
          if (!unmapped[low]) unmapped[low] = [];
          if (!has(unmapped[low], v.ref)) unmapped[low].push(v.ref);
        }
      }
      rec.actions = pruneActions(rec.actions);

      /* the segments as they will be spoken: exact slices */
      for (j = 0; j < segs.length; j++) {
        seg = segs[j];
        var sp2 = seg.kind === "speech" ? seg.speech : null;
        rec.segments.push({ kind: seg.kind, start: seg.start, end: seg.end, text: text.slice(seg.start, seg.end),
                            who: sp2 ? sp2.speaker : "narrator", to: sp2 ? sp2.addressee : null,
                            voice: sp2 ? voiceOf(sp2.speaker, lex) : "narrator" });
      }
      if (sp.open === "explicit" && sp.openIntro) {
        var who = resolveIntro(text, sp.openIntro, segs, segs.length, mentions, st, lex);
        rec.openSpeaker = who.speaker; rec.openAddressee = who.addressee;
        if (who.speaker) st.touch(who.speaker);
        if (who.addressee) st.touch(who.addressee);
      }
      carry = decideCarry(sp.open, verses[i + 1], L);
      out.push(rec);
    }

    var scenes = cutScenes(out, lex, C, st);
    var plan = {
      format: "bookfilm.plan/1",
      source: { fingerprint: fnv1a(sourceText), book: bookCode, bookName: bookName(data, bookCode, langCode), chapter: chapter,
                header: (/^\\id\s+[A-Za-z0-9]+\s*(.*)$/m.exec(sourceText) || [])[1] || "" },
      lang: langCode,
      settings: C,
      verses: out,
      scenes: scenes,
      unknownNames: unknownNames,
      unmapped: unmapped,
      checks: checkPlan(sourceText, out, scenes, lex)
    };
    return plan;

    /* -- inner readers (share the chapter's state) -- */
    function readNarration(t, a, b, ms, S, lx, r) {
      var cl = clauses(t, a, b), c, subj = null, lastSubj = null, mn, id, mm, tgt, mover, ow;
      for (c = 0; c < cl.length; c++) {
        var ca = cl[c][0], cb = cl[c][1], ct = t.slice(ca, cb), lead = ct.replace(/^[\s,]+/, "");
        var isIntent = lead.indexOf(L.intentMark + " ") === 0;
        /* every mention in the clause counts as read */
        for (var x = 0; x < ms.length; x++) {
          mn = ms[x];
          if (mn.start < ca || mn.start >= cb) continue;
          id = S.mentionId(mn, null);
          if (id) { r.mentions.push({ id: id, start: mn.start, text: mn.text, inSpeech: false }); S.touch(id); }
        }
        subj = isIntent ? null : subjectIn(t, ca, cb, ms, L);
        var subjId = subj ? S.mentionId(subj, null) : (isIntent ? null : lastSubj);
        if (subj && subjId) S.touch(subjId);
        if (subjId) {
          if (!has(r.subjects, subjId)) r.subjects.push(subjId);
          r.subjectAt = r.subjectAt || [];
          r.subjectAt.push([ca, cb, subjId]);
          /* someone new to the story is where the story already is */
          if (!S.pos[subjId] && placeable(lx.byId[subjId]) && lastSite) S.pos[subjId] = { at: lastSite.at, part: "" };
          lastSubj = subjId;
        }
        if (isIntent) continue;
        /* a vehicle first met here stands where the subject is */
        for (x = 0; x < ms.length; x++) {
          mn = ms[x];
          if (mn.start < ca || mn.start >= cb || !mn.id) continue;
          if (lx.byId[mn.id].kind === "vehicle" && !S.pos[mn.id] && subjId && S.pos[subjId]) S.pos[mn.id] = { at: S.pos[subjId].at, part: "" };
        }
        /* the subject goes somewhere */
        mm = new RegExp("\\b(?:" + L.motion.map(escapeRe).join("|") + ")\\b(?:\\s+(?:" + L.motionWays.join("|") + "))?\\s+(?:" + L.motionTo.join("|") + ")\\s+", "g");
        mm.lastIndex = ca;
        while ((ow = mm.exec(t.slice(0, cb))) !== null) {
          if (lastWordBefore(t, ow.index).toLowerCase() === L.intentMark) continue;
          tgt = targetAt(t, ow.index + ow[0].length, ms);
          if (!tgt || !subjId) continue;
          moveTo(S, r, subjId, tgt, "went");
        }
        /* the subject carries someone */
        mm = new RegExp("\\b(?:" + L.carry.map(escapeRe).join("|") + ")\\s+", "g");
        mm.lastIndex = ca;
        while ((ow = mm.exec(t.slice(0, cb))) !== null) {
          var after = ow.index + ow[0].length, objM = null;
          for (x = 0; x < ms.length; x++) if (ms[x].start === after) objM = ms[x];
          if (!objM) continue;
          mover = S.mentionId(objM, subjId);
          if (!mover || !placeable(lx.byId[mover])) continue;
          var tail = /^\s*(?:forth\s+|out\s+|up\s+|down\s+)?(?:into|to|unto)\s+/.exec(t.slice(objM.end, cb));
          if (!tail) continue;
          tgt = targetAt(t, objM.end + tail[0].length, ms);
          if (tgt) moveTo(S, r, mover, tgt, "carried");
        }
        /* the subject is somewhere */
        mm = new RegExp("\\b(?:" + L.location.map(escapeRe).join("|") + ")\\s+in\\s+", "g");
        mm.lastIndex = ca;
        while ((ow = mm.exec(t.slice(0, cb))) !== null) {
          tgt = targetAt(t, ow.index + ow[0].length, ms);
          if (tgt && subjId) moveTo(S, r, subjId, tgt, "in");
        }
      }
    }

    function readSpeech(t, seg, ss, j2, ms, S, lx, r, dt, prevRec) {
      var speaker = null, addressee = null, a, b, x, mn, id, intro = seg.intro;
      if (intro) {
        var got = resolveIntro(t, intro, ss, j2, ms, S, lx);
        speaker = got.speaker; addressee = got.addressee;
      } else if (prevRec) {
        /* a speech that goes on from the verse before */
        for (x = prevRec.segments.length - 1; x >= 0; x--) if (prevRec.segments[x].kind === "speech" || prevRec.openSpeaker) {
          speaker = prevRec.segments[x].kind === "speech" ? prevRec.segments[x].who : prevRec.openSpeaker;
          addressee = prevRec.segments[x].kind === "speech" ? prevRec.segments[x].to : prevRec.openAddressee;
          break;
        }
        if (!speaker && prevRec.openSpeaker) { speaker = prevRec.openSpeaker; addressee = prevRec.openAddressee; }
      }
      if (speaker) S.touch(speaker);
      if (addressee) S.touch(addressee);
      seg.speech = { speaker: speaker || "unknown", addressee: addressee };
      r.speeches.push({ speaker: speaker || "unknown", addressee: addressee, start: seg.start, end: seg.end });
      for (x = 0; x < ms.length; x++) {
        mn = ms[x];
        if (mn.start < seg.start || mn.start >= seg.end || !mn.id) continue;
        r.mentions.push({ id: mn.id, start: mn.start, text: mn.text, inSpeech: true });
      }
      lastSpeaker = speaker; lastAddressee = addressee;
    }
  }

  /* who says a speech, and to whom, from the clause that opens it (intro = [start of the speech verb, start of the words]) */
  function resolveIntro(t, intro, ss, j2, ms, S, lx) {
    var L = lx.lang, speaker = null, addressee = null, a = 0, b = intro[1], x, mn, id, w;
    for (x = j2 - 1; x >= 0; x--) if (ss[x].kind === "speech") { a = ss[x].end; break; }
    var head = t.slice(a, intro[0]), lastStop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "), head.lastIndexOf("? "), head.lastIndexOf(": "));
    if (lastStop >= 0) a = a + lastStop + 2;
    /* "the word of the LORD came unto Jonah, saying," */
    for (x = 0; x < ms.length && !speaker; x++) {
      mn = ms[x];
      if (mn.start < a || mn.start >= b || !mn.id) continue;
      for (w = 0; w < L.speechSourceWords.length; w++) {
        var sw = L.speechSourceWords[w] + " ", pre = t.slice(Math.max(0, mn.start - sw.length - 4), mn.start);
        if (pre.indexOf(sw) >= 0) speaker = mn.id;
      }
    }
    if (!speaker) {
      mn = subjectIn(t, a, intro[0] + 1, ms, L) || subjectIn(t, intro[0], b, ms, L);
      if (mn) speaker = S.mentionId(mn, null);
    }
    for (x = 0; x < ms.length && !addressee; x++) {
      mn = ms[x];
      if (mn.start < a || mn.start >= b) continue;
      w = lastWordBefore(t, mn.start).toLowerCase();
      if (w !== "unto" && w !== "to") continue;
      id = S.mentionId(mn, speaker);
      if (id && id !== speaker && lx.byId[id] && has(["person", "group", "deity"], lx.byId[id].kind)) addressee = id;
    }
    return { speaker: speaker, addressee: addressee };
  }

  /* an open "saying," at the end of a verse: remember who will speak in the next one */
  function decideCarry(open, next, L) {
    if (open === "explicit") return true;
    if (open !== "implicit" || !next) return false;
    var t = next.text, first = (/^[^.?!]*[.?!]?/.exec(t) || [t])[0];
    if (introRegex(L).test(first)) return false;
    if (startsWithAny(first, L.connectives) && !hasFirstSecondPerson(first, L)) return false;
    return true;
  }

  /* a hit inside a longer hit is the same act; one verb once a verse */
  function pruneActions(list) {
    var keep = [], i, j, a, b, inside, seen = {};
    for (i = 0; i < list.length; i++) {
      a = list[i]; inside = false;
      for (j = 0; j < list.length; j++) {
        b = list[j];
        if (i === j) continue;
        if (b.at <= a.at && b.at + b.words.length >= a.at + a.words.length && b.words.length > a.words.length) inside = true;
      }
      if (!inside) keep.push(a);
    }
    keep.sort(function (x, y) { return x.at - y.at; });
    return keep.filter(function (x) { if (seen[x.verb]) return false; seen[x.verb] = 1; return true; });
  }

  function placeable(e) { return !!e && has(["person", "group", "creature", "vehicle"], e.kind); }

  function moveTo(S, r, who, tgt, how) {
    var to = S.mentionId(tgt.mention, who, ["vehicle", "creature", "environment"]), te;
    if (!to) return;
    te = S.lex.byId[to];
    if (te && (te.kind === "person" || te.kind === "group")) {
      if (!S.pos[to]) return;
      S.pos[who] = { at: S.pos[to].at, part: S.pos[to].part || "" };
    } else S.pos[who] = { at: to, part: tgt.part || "" };
    r.moves.push({ who: who, to: S.pos[who].at, part: S.pos[who].part, how: how });
  }

  function agentAt(rec, idx) {
    var a = rec.subjectAt || [], i;
    for (i = 0; i < a.length; i++) if (idx >= a[i][0] && idx < a[i][1]) return a[i][2];
    return null;
  }

  function voiceOf(id, lex) {
    var e = lex.byId[id];
    if (e && e.figure === false && e.voice) return e.voice;
    return id || "unknown";
  }

  function bookName(data, code, lang) {
    var b = data.books[code];
    return b ? (b.names[lang] || b.names.en) : code;
  }

  /* ---------- 5 + 6 cuts and scenes ---------- */
  function firstSpeech(rec) {
    var i;
    for (i = 0; i < rec.segments.length; i++) if (rec.segments[i].kind === "speech") return rec.segments[i];
    return null;
  }
  function cutScenes(verses, lex, C, st) {
    var scenes = [], cur = [], i, v, nxt, score, why, secs, lastSp, fs;
    function sceneSecs(list) { var s = 0, k; for (k = 0; k < list.length; k++) s += list[k].seconds; return s + Math.max(0, list.length - 1) * C.verseBreathSec; }
    function lastSpeech(list) { var k, j; for (k = list.length - 1; k >= 0; k--) for (j = list[k].segments.length - 1; j >= 0; j--) if (list[k].segments[j].kind === "speech") return list[k].segments[j]; return null; }
    for (i = 0; i < verses.length; i++) {
      v = verses[i]; cur.push(v);
      nxt = verses[i + 1];
      if (!nxt) { scenes.push(makeScene(cur, scenes.length, lex, C, [])); break; }
      score = 0; why = [];
      if (siteKey(v.site) !== siteKey(nxt.site)) { score += C.placeChange; why.push("place: " + (siteKey(v.site) || "none") + " -> " + (siteKey(nxt.site) || "none")); }
      if (nxt.timeWord) { score += C.timeWord; why.push("time word: " + nxt.timeWord); }
      lastSp = lastSpeech(cur); fs = firstSpeech(nxt);
      var introNext = fs && nxt.speeches.length && nxt.segments[0].kind !== "speech";
      if (lastSp && fs && introNext && fs.who !== lastSp.who) {
        if (fs.who === lastSp.to) { score += 1; why.push("answer: " + fs.who); }
        else { score += C.newSpeakerGroup; why.push("new party speaks: " + fs.who); }
      }
      secs = sceneSecs(cur);
      var cut = false;
      if (secs + nxt.seconds + C.verseBreathSec > C.maxSceneSec) { cut = true; why.push("length cap"); }
      else if (score >= C.threshold) cut = true;
      else if (score >= C.softThreshold && secs >= C.longEnoughSec) { cut = true; why.push("scene long enough for a soft cut"); }
      if (cut && secs < C.minSceneSec && score < C.placeChange) cut = false;
      if (cut) { scenes.push(makeScene(cur, scenes.length, lex, C, why)); cur = []; }
    }
    return scenes;
  }

  function makeScene(list, n, lex, C, cutWhy) {
    var sc = { id: "S" + (n < 9 ? "0" : "") + (n + 1), ref: "", verses: [], site: null, sites: [], cast: [], lines: [], actions: [],
               seconds: 0, speechShare: 0, kind: "", solemn: false, gaps: [], cutAfterBecause: cutWhy }, roles = {}, words = 0, spWords = 0, i, j, v, s, a;
    function role(id, r) { if (!id || id === "unknown") return; roles[id] = roles[id] || {}; roles[id][r] = (roles[id][r] || 0) + 1; }
    for (i = 0; i < list.length; i++) {
      v = list[i];
      sc.verses.push(v.verse);
      if (v.site && !sc.site) sc.site = v.site;
      if (v.site && sc.sites.indexOf(siteKey(v.site) + (v.site.part ? "/" + v.site.part : "")) < 0) sc.sites.push(siteKey(v.site) + (v.site.part ? "/" + v.site.part : ""));
      for (j = 0; j < v.segments.length; j++) {
        s = v.segments[j];
        var wc = (s.text.match(/\S+/g) || []).length;
        words += wc;
        if (s.kind === "speech") { spWords += wc; role(s.who, "speaks"); role(s.to, "spoken to");
          sc.lines.push({ verse: v.verse, who: s.who, to: s.to, voice: s.voice, text: s.text }); }
      }
      for (j = 0; j < v.subjects.length; j++) role(v.subjects[j], "acts");
      for (j = 0; j < v.mentions.length; j++) if (v.mentions[j].inSpeech) role(v.mentions[j].id, "named in speech");
      for (j = 0; j < v.actions.length; j++) {
        a = v.actions[j];
        sc.actions.push({ verse: v.verse, verb: a.verb, words: a.words, agent: a.agent, stage: a.stage, route: a.route, needs: a.needs });
        if (a.solemn) sc.solemn = true;
        if (a.route === "keyed" || a.route === "model") sc.gaps.push(a.verb + ": " + a.needs);
      }
    }
    var first = list[0], last = list[list.length - 1];
    sc.ref = first.chapter + ":" + first.verse + (last.verse !== first.verse ? "-" + last.verse : "");
    for (i = 0; i < list.length; i++) sc.seconds += list[i].seconds;
    sc.seconds = round1(sc.seconds + Math.max(0, list.length - 1) * C.verseBreathSec);
    sc.speechShare = words ? round1(spWords / words) : 0;
    var bodyActs = 0;
    for (i = 0; i < sc.actions.length; i++) if (sc.actions[i].agent && placeable(lex.byId[sc.actions[i].agent])) bodyActs++;
    sc.kind = sc.speechShare >= 0.5 ? "speech-led" : String(Book.classifyPassageGenre(list.map(function (x) { return x.text; }).join(" "))).toLowerCase();
    /* a passage where people do two or more things is narrative, whatever words of prayer it holds */
    if (sc.kind !== "speech-led" && sc.kind !== "narrative" && bodyActs >= 2) sc.kind = "narrative";
    if (!sc.site) sc.gaps.push("site: the verses name no place; the owner chooses one, the planner does not invent it");
    for (var id in roles) if (roles.hasOwnProperty(id)) {
      var e = lex.byId[id] || {}, r = roles[id], present = !!(r.acts || r.speaks || r["spoken to"]);
      sc.cast.push({ id: id, kind: e.kind || "?", present: present && e.kind !== "place" && e.kind !== "environment",
                     figure: e.figure !== false, roles: Object.keys(r) });
    }
    return sc;
  }

  /* ---------- checks ---------- */
  function checkPlan(source, verses, scenes, lex) {
    var bad = [], n = 0, i, j, joined, s, unknownSpeakers = [], gaps = 0;
    for (i = 0; i < verses.length; i++) {
      joined = "";
      var cursor = 0;
      for (j = 0; j < verses[i].segments.length; j++) {
        s = verses[i].segments[j];
        n++;
        if (!Book.verifyVerseFidelity(source, s.text)) bad.push(verses[i].ref + " segment not in source");
        if (s.start < cursor) bad.push(verses[i].ref + " segments overlap");
        joined += verses[i].text.slice(cursor, s.start) + s.text;
        cursor = s.end;
        if (s.kind === "speech" && s.who === "unknown") unknownSpeakers.push(verses[i].ref);
      }
      joined += verses[i].text.slice(cursor);
      if (joined !== verses[i].text) bad.push(verses[i].ref + " slices do not rebuild the verse");
    }
    for (i = 0; i < scenes.length; i++) gaps += scenes[i].gaps.length;
    return { fidelity: { ok: bad.length === 0, segments: n, problems: bad }, unknownSpeakers: unknownSpeakers, gaps: gaps };
  }

  /* ---------- the review sheet ---------- */
  function nameOf(id, lex) {
    if (!id) return "";
    var e = lex.byId[id];
    if (!e) return id;
    var n = (e.names && (e.names[lex.langCode] || e.names.en) || [id])[0];
    return n;
  }
  function renderMarkdown(plan, data) {
    var lex = buildLexicon(data || DEFAULT_DATA, plan.lang), out = [], i, j, sc, total = 0;
    for (i = 0; i < plan.scenes.length; i++) total += plan.scenes[i].seconds;
    out.push("# " + plan.source.bookName + " " + plan.source.chapter + ": book film plan");
    out.push("");
    out.push("Written by `evelyn_book_film.js` from the supplied text (fingerprint `" + plan.source.fingerprint + "`). Nothing here was decided by hand.");
    if (plan.source.header) out.push("Source header: " + plan.source.header);
    out.push("");
    out.push("- Scenes: " + plan.scenes.length + ", narration at " + plan.settings.wordsPerMinute + " words a minute: " + round1(total) + " s");
    out.push("- Fidelity: " + (plan.checks.fidelity.ok ? "every segment is an exact slice of its verse (" + plan.checks.fidelity.segments + " segments)" : "FAILED: " + plan.checks.fidelity.problems.join("; ")));
    out.push("- Speeches with no speaker found: " + (plan.checks.unknownSpeakers.length ? plan.checks.unknownSpeakers.join(", ") : "none"));
    out.push("");
    for (i = 0; i < plan.scenes.length; i++) {
      sc = plan.scenes[i];
      out.push("## " + sc.id + " · " + plan.source.bookName + " " + sc.ref + " · " + sc.seconds + " s · " + sc.kind + (sc.solemn ? " · solemn" : ""));
      out.push("");
      out.push("- Site: " + (sc.site ? nameOf(sc.site.at, lex) + (sc.site.part ? " (" + sc.site.part + ")" : "") + ", on " + nameOf(sc.site.top, lex) : "none named") + (sc.sites.length > 1 ? "; also " + sc.sites.slice(1).join(", ") : ""));
      var present = [], named = [];
      for (j = 0; j < sc.cast.length; j++) {
        var c = sc.cast[j], label = nameOf(c.id, lex) + (c.figure ? "" : " (no figure)");
        if (c.present) present.push(label + " [" + c.roles.join(", ") + "]"); else named.push(label);
      }
      out.push("- Present: " + (present.join("; ") || "nobody"));
      if (named.length) out.push("- Named only: " + named.join("; "));
      if (sc.lines.length) {
        out.push("- Spoken lines:");
        for (j = 0; j < sc.lines.length; j++) {
          var ln = sc.lines[j];
          out.push("  - " + sc.ref.split(":")[0] + ":" + ln.verse + " " + nameOf(ln.who, lex) + (ln.to ? " to " + nameOf(ln.to, lex) : "") + (ln.voice === "narrator" ? " (voiced by the narrator)" : "") + ": " + ln.text);
        }
      }
      if (sc.actions.length) {
        out.push("- Actions:");
        for (j = 0; j < sc.actions.length; j++) {
          var a = sc.actions[j];
          out.push("  - " + a.verse + " `" + a.verb + "` \"" + a.words + "\"" + (a.agent ? " by " + nameOf(a.agent, lex) : "") + " -> " + a.stage + " via " + a.route + (a.needs ? " (needs " + a.needs + ")" : ""));
        }
      }
      if (sc.gaps.length) out.push("- Still to make: " + sc.gaps.length);
      if (sc.cutAfterBecause.length) out.push("- Cut after this scene because: " + sc.cutAfterBecause.join("; "));
      out.push("");
    }
    var un = Object.keys(plan.unknownNames), um = Object.keys(plan.unmapped);
    out.push("## Words the tables do not know yet");
    out.push("");
    out.push("- Names: " + (un.length ? un.map(function (k) { return k + " (" + plan.unknownNames[k].join(", ") + ")"; }).join("; ") : "none"));
    out.push("- Action words with no verb pattern: " + (um.length ? um.map(function (k) { return k + " (" + plan.unmapped[k].join(", ") + ")"; }).join("; ") : "none"));
    out.push("");
    return out.join("\n");
  }

  var API = {
    version: 1,
    buildLexicon: buildLexicon,
    findMentions: findMentions,
    splitSpeech: splitSpeech,
    planChapter: planChapter,
    renderMarkdown: renderMarkdown,
    fingerprint: fnv1a
  };

  if (isNode) {
    module.exports = API;
    if (require.main === module) cli(process.argv.slice(2));
  } else root.EvelynBookFilm = API;

  function cli(args) {
    var fs = require("fs"), path = require("path");
    if (args[0] !== "plan" || !args[1]) {
      console.log("usage: node js/evelyn_book_film.js plan <bible file> [--chapter N] [--lang en] [--out <folder>]");
      process.exitCode = 2;
      return;
    }
    function opt(name, dflt) { var k = args.indexOf("--" + name); return k >= 0 ? args[k + 1] : dflt; }
    var src = fs.readFileSync(args[1], "utf8");
    var plan = planChapter(src, { chapter: parseInt(opt("chapter", "1"), 10), lang: opt("lang", "en") });
    var outDir = opt("out", "");
    var md = renderMarkdown(plan);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "plan.json"), JSON.stringify(plan, null, 1));
      fs.writeFileSync(path.join(outDir, "plan.md"), md);
      console.log("wrote " + path.join(outDir, "plan.json") + " and plan.md");
    } else console.log(md);
    if (!plan.checks.fidelity.ok) process.exitCode = 1;
  }
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
