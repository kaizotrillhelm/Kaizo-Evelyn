/* Compile a parent-supplied text into a small cinema pack. No network.
   node tools/compile_book_cinema.mjs book.txt --out book.ecinema.json
   Large outputs belong on EVELYN_DATA_DISK, not a full E: drive. */
import fs from "fs";
import path from "path";
import { createRequire } from "module";

var require = createRequire(import.meta.url);
var Book = require("../js/evelyn_book_cinema.js");

function arg(name, fallback) {
  var i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

var input = process.argv[2];
if (!input || input.charAt(0) === "-") {
  console.log("usage: node tools/compile_book_cinema.mjs <book.txt> [--out pack.json] [--intensity young-child]");
  process.exit(0);
}
var text = fs.readFileSync(input, "utf8");
var verses = Book.parseBook(text);
var ledger = new Book.EntityLedger();
var beats = Book.beatsFromVerses(verses, ledger);
var charter = Book.defaultCharter();
charter.intensity = arg("--intensity", "young-child");
var kept = [];
var review = [];
beats.forEach(function (b) {
  var gate = Book.verifyScene({ line: b.line, comedy: false, gore: false, taste: 1 }, text, charter);
  var row = { verses: b.verses, genre: b.genre, line: b.line, icon: Book.iconFor(b.line), place: b.place, ok: gate.ok };
  if (b.solemn) review.push(b.verses);
  if (gate.ok) kept.push(row);
});
var pack = {
  kind: "ecinema",
  intensity: charter.intensity,
  look: "painterly",
  scenes: kept,
  parentReview: review,
  bytesNote: "Playback does not call a model."
};
var disk = process.env.EVELYN_DATA_DISK || path.dirname(input);
var out = arg("--out", path.join(disk, "book.ecinema.json"));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(pack));
console.log(JSON.stringify({ scenes: kept.length, review: review.length, out: out }));
