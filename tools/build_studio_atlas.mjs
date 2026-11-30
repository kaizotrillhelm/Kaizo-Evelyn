/* Compile CalderaWorld viewer/bud/registry.json into studio atlas cards.
   node tools/build_studio_atlas.mjs [--out data/studio_atlas.json]
   Does not download weights. The .eshf is written when evelyn_lock_ring can see Node fs. */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
var require = createRequire(import.meta.url);
var here = path.dirname(fileURLToPath(import.meta.url));

var root = path.resolve(here, "..", "..");
var regPath = path.join(root, "CalderaWorld_2026-10-24", "viewer", "bud", "registry.json");
var outDir = path.join(here, "..", "data");
var args = process.argv.slice(2);
var outJson = args.indexOf("--out") >= 0 ? args[args.indexOf("--out") + 1] : path.join(outDir, "studio_atlas.json");

var reg = JSON.parse(fs.readFileSync(regPath, "utf8"));
var features = reg.features || {};
var cards = [];
Object.keys(features).forEach(function (id) {
  var f = features[id];
  var blurb = String(f.blurb || f.title || id);
  cards.push({
    id: id,
    title: f.title || id,
    tags: [id, f.bud ? "bud" : "world"].concat(f.backends || []),
    call: "k.f." + id,
    ranges: {},
    grossIf: "the picture fights the module's own look",
    fullText: id + ": " + blurb.slice(0, 280)
  });
});
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify({ count: cards.length, cards: cards }, null, 2));
console.log("studio atlas cards", cards.length, "->", outJson);

try {
  var LR = require("../js/evelyn_lock_ring.js");
  var eshf = outJson.replace(/\.json$/i, ".eshf");
  var records = cards.map(function (c) { return { shelf: "studio", topic: c.id, fullText: c.fullText }; });
  var info = LR.writeEshf(eshf, records);
  console.log("eshf", info.file, info.entries);
} catch (e) {
  console.log("eshf skipped:", e.message);
}
