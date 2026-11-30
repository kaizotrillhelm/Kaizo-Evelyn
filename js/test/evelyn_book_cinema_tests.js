/* Book cinema gates. Run: node js/test/evelyn_book_cinema_tests.js */
var assert = require("assert");
var Book = require("../evelyn_book_cinema.js");

var plain = "Jonah 1:17 Now the LORD had prepared a great fish to swallow up Jonah.\n";
var verses = Book.parseBook(plain);
assert.strictEqual(verses.length, 1);
assert.strictEqual(verses[0].verse, 17);
assert.ok(Book.verifyVerseFidelity(plain, verses[0].text));
assert.strictEqual(Book.verifyVerseFidelity(plain, "Jonah sang a new song"), false);

var usfm = "\\id JON\n\\c 1\n\\v 17 Now the LORD had prepared a great fish to swallow up Jonah.\n";
var uv = Book.parseUSFM(usfm);
assert.strictEqual(uv[0].book, "JON");
assert.strictEqual(uv[0].chapter, 1);

var osis = "<verse osisID=\"Jonah.2.1\">Then Jonah prayed.</verse>";
var ov = Book.parseOSIS(osis);
assert.strictEqual(ov[0].chapter, 2);
assert.strictEqual(ov[0].text, "Then Jonah prayed.");

var locked = Book.unlockCharter(Book.defaultCharter(), 1);
assert.strictEqual(locked.ok, false);
var math = Book.parentMath();
var open = Book.unlockCharter({ intensity: "youth" }, math.a * math.b);
assert.strictEqual(open.ok, true);
assert.strictEqual(open.charter.unlocked, true);
assert.strictEqual(open.charter.intensity, "youth");

var scene = { line: "a scary invented line", gore: true, comedy: true };
var gate = Book.verifyScene(scene, plain, Book.defaultCharter());
assert.strictEqual(gate.ok, false);
assert.ok(gate.reasons.indexOf("verbatim") >= 0);
assert.ok(gate.reasons.indexOf("intensity") >= 0);

var ledger = new Book.EntityLedger();
ledger.remember("Jonah", { cloak: "blue" });
var again = new Book.EntityLedger().loadJSON(ledger.toJSON());
assert.strictEqual(again.get("jonah").cloak, "blue");

assert.ok(Book.VERBS.length >= 50);
assert.ok(Book.PROPS.length >= 80);
assert.strictEqual(Book.karaokeSpans("five loaves").length, 2);
assert.strictEqual(Book.iconFor("great fish"), "whale");

console.log("evelyn_book_cinema_tests: ok");
