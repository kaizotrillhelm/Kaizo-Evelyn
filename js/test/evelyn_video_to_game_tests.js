/* js/test/evelyn_video_to_game_tests.js */
"use strict";

var assert = require("assert");
var V = require("../evelyn_video_to_game.js");

/* 1. Pure-JS Video Frame Study (palette, cut detection, motion curve) */
function makeFrame(w, h, skyRgb, midRgb, gndRgb, heroRgb) {
  var buf = new Uint8ClampedArray(w * h * 4);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var idx = (y * w + x) * 4;
      var c = y < h * 0.28 ? skyRgb : (y >= h * 0.72 ? gndRgb : midRgb);
      if (x >= w * 0.4 && x <= w * 0.6 && y >= h * 0.4 && y <= h * 0.6) c = heroRgb;
      buf[idx] = c[0]; buf[idx + 1] = c[1]; buf[idx + 2] = c[2]; buf[idx + 3] = 255;
    }
  }
  return buf;
}
var f0 = makeFrame(16, 16, [140, 175, 200], [180, 195, 205], [95, 112, 85], [215, 75, 50]);
var f1 = makeFrame(16, 16, [142, 176, 201], [182, 196, 206], [96, 113, 86], [216, 76, 51]);
var f2 = makeFrame(16, 16, [30, 35, 60], [40, 45, 70], [20, 22, 30], [230, 190, 60]); /* scene cut */
var study = V.studyFrames([{ tSec: 0, rgba: f0 }, { tSec: 0.25, rgba: f1 }, { tSec: 0.5, rgba: f2 }], 16, 16);
assert.strictEqual(study.ok, true);
assert.strictEqual(study.cuts.length, 1, "Detected exact scene cut");
assert.strictEqual(study.suggestedSpots.length, 3);

/* 2. Pure-JS Side-by-Side RGBA Composer + PSNR */
var sbs = V.composeSideBySideRgba(f0, f1, 16, 16);
assert.strictEqual(sbs.width, 32);
assert.strictEqual(sbs.height, 16);
assert(sbs.psnrDb > 40, "Nearly identical frames should have high PSNR");

/* 3. Harmonized Look Spec + Three.js + GLSL Raymarching + WASM Raytracing HTML generator */
var goodSpec = V.createVideoDesignSpec({
  title: "Atlantis Skyfarer",
  sourceVideo: "skyfarer.mp4",
  hero: "Courier in crimson scarf gliding between giant sky whales",
  coreMechanic: "Momentum gliding between thermal updrafts and whale backs",
  keyMoment: "Leaping off a breaching sky whale through golden cloud rings",
  palette: { sky: "#8fb0c9", fog: "#c7d4dd", ground: "#5e6f52", hero: "#d64531", accent: "#f2b830" }
});
assert.strictEqual(V.validateLookSpec(goodSpec).ok, true);
var html = V.generatePlayableThreeRaymarchGameHtml(goodSpec);
assert(html.indexOf("THREE.ACESFilmicToneMapping") !== -1, "Uses ACESFilmic tone mapping");
assert(html.indexOf("uint pcg(uint v)") !== -1, "Includes GLSL ES 3.00 PCG-hash raymarching shader");
assert(html.indexOf("wc_bvh_build") !== -1 && html.indexOf("wc_pt_render") !== -1, "Includes Rust/WASM raytracing hook");
assert(html.indexOf("window.__game") !== -1, "Exposes read-only playtest contract");

/* 4. Acid background & low bloom threshold caught */
var badSpec = V.createVideoDesignSpec({
  hero: "Box",
  coreMechanic: "Run",
  keyMoment: "Jump",
  palette: { sky: "#00ff00", fog: "#ff00ff", ground: "#00ff00", hero: "#00ff00", accent: "#ffff00" },
  post: { bloomThreshold: 0.2, grain: 0.35 }
});
assert.strictEqual(V.validateLookSpec(badSpec).ok, false);

/* 5. Read-only GameStateContract */
var contract = V.createGameStateContract({ autostart: true, seed: 42 });
contract.updateFromEngine({ position: [10, 5, -20], speed: 12.4, keyMomentTriggered: true });
var st = contract.getState();
st.position[0] = 9999;
assert.strictEqual(contract.getState().position[0], 10);

/* 6. Playtest best window & Ship Gate */
var frames = [
  { t: 0, motionScore: 0.9, fell: false, titleVisible: true, fps: 60 },
  { t: 1, motionScore: 0.9, fell: true, titleVisible: false, fps: 60 },
  { t: 2, motionScore: 0.4, fell: false, titleVisible: false, fps: 58, keyMoment: false },
  { t: 3, motionScore: 0.6, fell: false, titleVisible: false, fps: 59, keyMoment: true },
  { t: 4, motionScore: 0.7, fell: false, titleVisible: false, fps: 60, keyMoment: true },
  { t: 5, motionScore: 0.65, fell: false, titleVisible: false, fps: 60, keyMoment: false },
  { t: 6, motionScore: 0.55, fell: false, titleVisible: false, fps: 60, keyMoment: false }
];
var win = V.pickBestPlaytestWindow(frames, 4);
assert.strictEqual(win.ok, true);
assert(win.best.startSec >= 2 && win.best.startSec <= 3, "Rejects title/fall frames and picks lively clean stretch");
assert.strictEqual(win.best.keyMomentVisible, true);

var ship = V.evaluateShipGate({
  spec: goodSpec,
  sideBySidePairs: ["pair_start.png", "pair_key.png", "pair_far.png"],
  playtestFrames: frames,
  windowLenSec: 4,
  honestDiffList: ["Simplified cloud-ring particle density compared to video"]
});
assert.strictEqual(ship.verdict, "READY_TO_SHIP");

console.log("ALL EVELYN VIDEO-TO-GAME PURE-JS PIPELINE TESTS PASSED (6/6 subsystems verified)");
