/* 13-word overlap against the sealed held-out task names and any extra seed text. */
var HELD = ["web_landing", "web_dashboard", "three_lighthouse", "three_orrery", "cube", "solar", "island", "photo"];

function words(s) {
  return String(s || "").toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
}
function grams(list, n) {
  var out = Object.create(null), i, g;
  for (i = 0; i + n <= list.length; i++) {
    g = list.slice(i, i + n).join(" ");
    out[g] = 1;
  }
  return out;
}
function contaminates(text, seeds) {
  var bag = grams(words(text), 13);
  var i, w, g;
  for (i = 0; i < seeds.length; i++) {
    w = words(seeds[i]);
    if (w.length < 13) {
      var id = String(seeds[i]).toLowerCase();
      if (id.indexOf("_") < 0) continue;
      if (new RegExp("\\b" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(text)) return id;
      continue;
    }
    g = grams(w, 13);
    for (var k in g) if (bag[k]) return k;
  }
  return null;
}

export { contaminates, grams, words, HELD };

if (process.argv[1] && process.argv[1].indexOf("decontam_13gram") >= 0) {
  var hit = contaminates("a page about web_landing with a hero", HELD);
  if (!hit) { console.log("expected a held-out hit"); process.exit(1); }
  var clean = contaminates("function add(a, b) { return a + b; }", HELD);
  if (clean) { console.log("clean text flagged"); process.exit(1); }
  console.log("decontam ok");
}
