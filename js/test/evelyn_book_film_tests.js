/* Book film planner. Run: node js/test/evelyn_book_film_tests.js
   No dependencies: the planner, its tables and the book compiler are plain ES5. */
var assert = require("assert");
var fs = require("fs");
var path = require("path");
var Film = require("../evelyn_book_film.js");
var DATA = require("../evelyn_book_film_data.js");

var lex = Film.buildLexicon(DATA, "en");
var L = lex.lang;
var n = 0;
function ok(cond, msg) { assert.ok(cond, msg); n++; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); n++; }
function kinds(r, t) { return r.segments.map(function (s) { return s.kind + ":" + t.slice(s.start, s.end); }); }

/* 1 a speech opens after "said unto him," at a capital */
var v6 = "So the shipmaster came to him, and said unto him, What meanest thou, O sleeper? arise, call upon thy God, if so be that God will think upon us, that we perish not.";
var r6 = Film.splitSpeech(v6, L, false);
eq(r6.segments.length, 2, "1:6 has narration then speech");
ok(v6.slice(r6.segments[1].start).indexOf("What meanest thou") === 0, "the speech starts at its first word");

/* 2 the narrator takes back the verse after a speech */
var v10 = "Then were the men exceedingly afraid, and said unto him, Why hast thou done this? For the men knew that he fled from the presence of the LORD, because he had told them.";
eq(kinds(Film.splitSpeech(v10, L, false), v10).map(function (x) { return x.split(":")[0]; }), ["narration", "speech", "narration"], "1:10 narration, speech, narration");
eq(v10.slice(Film.splitSpeech(v10, L, false).segments[1].start, Film.splitSpeech(v10, L, false).segments[1].end), "Why hast thou done this?", "the speech ends where the narrator resumes");

/* 3 "cried unto the LORD, and said, We beseech" skips the first verb */
var v14 = "Wherefore they cried unto the LORD, and said, We beseech thee, O LORD, we beseech thee, let us not perish for this man's life, and lay not upon us innocent blood: for thou, O LORD, hast done as it pleased thee.";
ok(v14.slice(Film.splitSpeech(v14, L, false).segments[1].start).indexOf("We beseech") === 0, "the speech starts at We");

/* 4 a verse ending in "saying," leaves the speech open */
eq(Film.splitSpeech("Now the word of the LORD came unto Jonah the son of Amittai, saying,", L, false).open, "explicit", "saying, opens the next verse");

/* 5 quotation marks, as in modern translations */
var q = "He said to them, “Come, let us cast lots.” So they cast lots.";
var rq = Film.splitSpeech(q, L, false);
eq(q.slice(rq.segments[1].start, rq.segments[1].end), "Come, let us cast lots.", "quoted words are the speech");

/* 6 whole chapter */
var src = fs.readFileSync(path.join(__dirname, "..", "..", "..", "BookFilm_2026-11-30", "texts", "JON_kjv_typed.usfm"), "utf8");
var plan = Film.planChapter(src, { chapter: 1 });
ok(plan.checks.fidelity.ok, "every segment is an exact slice and the slices rebuild every verse");
eq(plan.checks.unknownSpeakers, [], "every speech has a speaker");
eq(plan.scenes.map(function (s) { return s.ref; }), ["1:1-2", "1:3", "1:4-6", "1:7-9", "1:10-13", "1:14-16", "1:17"], "scene cuts");
var v2 = plan.verses[1].segments[0];
eq([v2.who, v2.to, v2.voice], ["deity:lord", "person:jonah", "narrator"], "1:2 the LORD to Jonah, voiced by the narrator");
var s9 = plan.verses[8].segments.filter(function (s) { return s.kind === "speech"; })[0];
eq([s9.who, s9.to], ["person:jonah", "group:mariners"], "1:9 he = Jonah, them = the mariners");
eq([plan.scenes[1].site.at, plan.scenes[1].site.top], ["vehicle:ship", "place:joppa"], "1:3 the ship moored at Joppa");
eq([plan.scenes[2].site.at, plan.scenes[2].site.top], ["vehicle:ship", "env:sea"], "1:4 the ship out on the sea");
eq([plan.scenes[6].site.at, plan.scenes[6].site.part], ["creature:great_fish", "belly"], "1:17 in the belly of the fish");
ok(plan.scenes[0].gaps.some(function (g) { return g.indexOf("site:") === 0; }), "no place named in 1:1-2 is a gap, never a guess");
eq(plan.scenes[5].kind, "narrative", "a scene where people act is narrative");
ok(plan.scenes[5].solemn, "the throw overboard is solemn");
ok(plan.unknownNames.Hebrew, "a name in no table is reported");
var acts3 = plan.scenes[1].actions.map(function (a) { return a.verb; });
ok(acts3.indexOf("board_vehicle") >= 0 && acts3.filter(function (v) { return v === "walk_normal"; }).length === 1, "an act inside a longer act is counted once");
ok(plan.verses[0].actions.length === 0, "the word of the LORD 'came': nobody with a body walks");
ok(plan.verses[9].actions.every(function (a) { return a.verb !== "flee"; }) && !plan.unmapped.fled, "\"knew that he fled\" is reported, not staged");

/* 7 an unknown name in a new text is listed, the plan still runs */
var other = Film.planChapter("1:1 Then Zebedee went to the city.\n", { chapter: 1 });
ok(other.unknownNames.Zebedee, "Zebedee is reported");
ok(other.checks.fidelity.ok, "fidelity holds on an unknown text");

/* 8 the review sheet */
var md = Film.renderMarkdown(plan, DATA);
ok(md.indexOf("## S07") > 0 && md.indexOf("Hebrew") > 0, "the sheet lists scenes and unknown words");

console.log("book film planner: " + n + " checks passed");
