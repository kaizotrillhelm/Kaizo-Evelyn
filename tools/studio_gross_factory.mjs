/* Label a shot as gross or good from the zero-MB guards.
   Does not start ComfyUI and does not render. A GPU render stays behind gpu_arbiter
   and is not launched from this file. */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
var require = createRequire(import.meta.url);
var Bridge = require("../js/evelyn_studio_bridge.js").StudioBridge;

var here = path.dirname(fileURLToPath(import.meta.url));
var out = path.join(here, "..", "data", "studio_gross_sample.jsonl");
var bridge = new StudioBridge({ cards: [] });
var shots = [
  { id: "good", heroLuma: 0.85, rimLuma: 0.15, headX: 0.5, headY: 0.45, foreground: "pack", background: "world", motion: [0, 1, 3, 6, 8] },
  { id: "gross_tangent", heroLuma: 0.2, rimLuma: 0.18, headX: 0.01, headY: 0.01, foreground: "toon", background: "pbr", motion: [0, 1, 2, 3, 4] }
];
var lines = shots.map(function (s) {
  var view = bridge.inspect(s);
  return JSON.stringify({ id: s.id, gross: view.gross, guards: view.guards, patch: view.gross ? "move the head off the frame edge and separate the rim" : "" });
});
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join("\n") + "\n");
console.log("wrote", lines.length, "labelled shots ->", out);
console.log("GPU renders of 30k frames wait for EVELYN_DATA_DISK and an arbiter lease. This file does not start one.");
