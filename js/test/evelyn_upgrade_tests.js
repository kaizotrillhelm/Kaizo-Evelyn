/* test_evelyn_upgrades.js - Zero-dependency verification suite for all upgraded Evelyn modules.
   Run: node test_evelyn_upgrades.js */
"use strict";

var assert = require("assert");
var http = require("http");
var E = require("../evelyn_core.js");
var S = require("../evelyn_stream.js");
var Reg = require("../evelyn_registry.js");
var VC = require("../evelyn_visual_craft.js");
var Skills = require("../evelyn_skills.js");
var Caldera = require("../skill_caldera_graphics.js");
var Agent = require("../evelyn_inkling_agent.js");
var Drv = require("../evelyn_gguf_driver.js");
var CL = require("../evelyn_inkling_codeloop.js");
var EM = require("../evelyn_effort_model.js");
var LLM = require("../evelyn_llm.js");
var LockRing = require("../evelyn_lock_ring.js");
var Cascade = require("../evelyn_cascade.js");

var passed = 0, failed = 0;
function ok(name, cond, msg) {
  if (cond) { passed++; console.log("  PASS:", name); }
  else { failed++; console.error("  FAIL:", name, msg || ""); }
}

/* ======================================================================
   MINIMAL HEADLESS THREE.JS MOCK FOR VERIFYING SCENE-GRAPH CHECKS
   ====================================================================== */
function Vec3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
Vec3.prototype.clone = function () { return new Vec3(this.x, this.y, this.z); };
Vec3.prototype.applyQuaternion = function () { return this; };
Vec3.prototype.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
Vec3.prototype.add = function (v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; };
/* Simple perspective projection looking from (0, 0, camZ) toward origin */
Vec3.prototype.project = function (cam) {
  var dz = Math.max(0.5, (cam.z || 10) - this.z);
  var scale = 1.6 / dz;
  this.x = this.x * scale;
  this.y = this.y * scale;
  this.z = 0;
  return this;
};

function Box3(min, max) {
  this.min = min || new Vec3(1e9, 1e9, 1e9);
  this.max = max || new Vec3(-1e9, -1e9, -1e9);
}
Box3.prototype.isEmpty = function () { return this.max.x < this.min.x; };
Box3.prototype.setFromObject = function (obj) {
  var b = obj._box;
  if (b) { this.min = b.min.clone(); this.max = b.max.clone(); }
  return this;
};
Box3.prototype.union = function (b) {
  if (b.min.x < this.min.x) this.min.x = b.min.x;
  if (b.min.y < this.min.y) this.min.y = b.min.y;
  if (b.min.z < this.min.z) this.min.z = b.min.z;
  if (b.max.x > this.max.x) this.max.x = b.max.x;
  if (b.max.y > this.max.y) this.max.y = b.max.y;
  if (b.max.z > this.max.z) this.max.z = b.max.z;
  return this;
};

var mockTHREE = { Vector3: Vec3, Box3: Box3, BackSide: 1, AdditiveBlending: 2 };
function makeScene(children, extra) {
  extra = extra || {};
  return {
    fog: extra.fog || null,
    background: extra.background || null,
    updateMatrixWorld: function () {},
    traverse: function (fn) { for (var i = 0; i < children.length; i++) fn(children[i]); }
  };
}
function makeCam(z) { return { z: z || 8, quaternion: {}, updateMatrixWorld: function () {}, updateProjectionMatrix: function () {} }; }
function makeMesh(min, max, mat) {
  return { isMesh: true, geometry: {}, material: mat || { isMeshStandardMaterial: true }, _box: new Box3(new Vec3(min[0], min[1], min[2]), new Vec3(max[0], max[1], max[2])) };
}

console.log("\n=== 1. VISUAL CRAFT VERIFIER (SCREENSHOT REGRESSION TESTS) ===");
(function () {
  /* 1a. Studio still life with stacked spheres along Z (occlusion bug) + stray starfield */
  var badPhoto = makeScene([
    { isDirectionalLight: true, intensity: 3.0 },
    { isAmbientLight: true, intensity: 0.2 },
    { isPoints: true, material: { size: 0.1 } },
    makeMesh([-4, -1, -4], [4, -0.5, 4]),                 /* table */
    makeMesh([-0.8, -0.5, 1.0], [0.8, 1.1, 2.6]),         /* front sphere */
    makeMesh([-0.8, -0.5, -0.8], [0.8, 1.1, 0.8])         /* back sphere directly behind front */
  ]);
  var errsPhoto = VC.verifySceneVisuals(mockTHREE, badPhoto, makeCam(8), { taskHint: "photorealistic still life spheres on table" });
  ok("catches starfield in studio still life", errsPhoto.some(function (e) { return e.indexOf("starfield") >= 0; }), errsPhoto.join(" | "));
  ok("catches stacked overlapping spheres", errsPhoto.some(function (e) { return e.indexOf("overlap") >= 0; }), errsPhoto.join(" | "));

  /* 1b. Clean studio still life (laterally spread, no fog/stars required) */
  var goodPhoto = makeScene([
    { isDirectionalLight: true, intensity: 3.0 },
    { isAmbientLight: true, intensity: 0.2 },
    makeMesh([-4, -1, -4], [4, -0.5, 4]),
    makeMesh([-2.5, -0.5, -0.5], [-1.1, 0.9, 0.9]),
    makeMesh([1.1, -0.5, -0.5], [2.5, 0.9, 0.9])
  ]);
  var errsGoodPhoto = VC.verifySceneVisuals(mockTHREE, goodPhoto, makeCam(8), { taskHint: "photorealistic still life spheres on table" });
  ok("clean studio still life passes with 0 visual errors", errsGoodPhoto.length === 0, errsGoodPhoto.join(" | "));

  /* 1c. Outdoor island with floating trees + big square sky Points */
  var badIsland = makeScene([
    { isDirectionalLight: true, intensity: 3.0 },
    { isAmbientLight: true, intensity: 0.2 },
    { isPoints: true, material: { size: 0.8 } },          /* giant white sky blocks */
    makeMesh([-4, -0.5, -4], [4, 0, 4]),                  /* terrain */
    makeMesh([5.2, 0, 5.2], [5.8, 2.0, 5.8])              /* floating tree outside terrain! */
  ], { fog: {} });
  var errsIsland = VC.verifySceneVisuals(mockTHREE, badIsland, makeCam(10), { taskHint: "island landscape with trees" });
  ok("catches floating tree outside island bounds", errsIsland.some(function (e) { return e.indexOf("outside the ground/table") >= 0; }), errsIsland.join(" | "));
  ok("catches big untextured square Points in outdoor sky", errsIsland.some(function (e) { return e.indexOf("floating square blocks") >= 0; }), errsIsland.join(" | "));

  /* 1d. Opaque square Sprite card artifact (like cube Caldera run 1) */
  var badSpriteScene = makeScene([
    { isDirectionalLight: true, intensity: 3.0 },
    { isAmbientLight: true, intensity: 0.2 },
    { isSprite: true, material: { transparent: true, map: { isDataTexture: true, image: { data: new Uint8Array([200, 200, 255, 255]) } } } },
    makeMesh([-1.5, -1.5, -1.5], [1.5, 1.5, 1.5])
  ]);
  var errsSprite = VC.verifySceneVisuals(mockTHREE, badSpriteScene, makeCam(5), { taskHint: "solar planet space" });
  ok("catches Sprite DataTexture with opaque corners", errsSprite.some(function (e) { return e.indexOf("non-transparent corners") >= 0; }), errsSprite.join(" | "));

  /* 1e. Craft notes forbid document.createElement */
  var allNotes = VC.THREE_VISUAL_CRAFT_NOTES.map(function (n) { return n.fullText; }).join(" ");
  ok("craft notes use DataTexture and forbid document.createElement", allNotes.indexOf("THREE.DataTexture") >= 0 && allNotes.indexOf("Never call document.createElement") >= 0);
})();

console.log("\n=== 2. SKILL ANCHORS & COMPOSITE SHELF STORE ===");
(function () {
  var reg = new Skills.SkillRegistry();
  reg.register(LLM.THREEJS_CRAFT_SKILL);
  Caldera.registerCalderaGraphicsSkill(reg);

  var generic = reg.prepare("Build a three.js solar system with 3 planets");
  ok("Caldera skill does NOT fire on generic three.js prompt", generic.activeSkills.indexOf("caldera-graphics") < 0 && generic.activeSkills.indexOf("threejs-visual-craft") >= 0, JSON.stringify(generic.activeSkills));

  var calderaTask = reg.prepare("Wire cam_guard.py into render_episode.py in three.js for 9:16 orientation.js");
  ok("Caldera skill DOES fire on genuine Caldera prompt", calderaTask.activeSkills.indexOf("caldera-graphics") >= 0, JSON.stringify(calderaTask.activeSkills));
  ok("CompositeShelfStore merges multi-skill searches", calderaTask.store && calderaTask.store.searchScored("cam_guard lighting", 4).hits.length >= 2);
})();

console.log("\n=== 3. BACKEND PROFILES, EXPLICIT EFFORT & EFFORT MODEL ===");
(function () {
  var lib = new E.LibraryStore(); lib.loadStarterPack();
  var pm = new E.ProfileManager();
  var qwenLlm = LLM.create({ lib: lib, pm: pm, preset: "ollama", effort: 0.4 });
  var cli = qwenLlm.client();
  var formatted = cli.formatEffort(0.4, {});
  ok("ollama/qwen preset formats enable_thinking=true via EvelynRegistry", formatted.chat_template_kwargs && formatted.chat_template_kwargs.enable_thinking === true);

  /* Train EffortModel on synthetic multi-effort rows */
  var rows = [];
  for (var i = 0; i < 30; i++) {
    var hasNotes = i % 2 === 0;
    var ef = hasNotes ? 0.2 : 0.6;
    rows.push({ hits: hasNotes ? 4 : 0, topScore: hasNotes ? 7 : 0, relGap: 0.3, promptChars: 500, hasCodeWords: 1, effort: ef, ok: (i % 5 !== 0), tokens: hasNotes ? 1200 : 3500 });
  }
  var fit = qwenLlm.trainEffort(rows);
  ok("EffortModel fits cleanly on 30 rows", fit && fit.fitted === true);
})();

console.log("\n=== 4. STREAMING THINKING-BUDGET GUARD + TWO-STAGE POLISH LOOP ===");
function testStreamingAndLoop(done) {
  var callNum = 0;
  var srv = http.createServer(function (req, res) {
    var chunks = [];
    req.on("data", function (d) { chunks.push(d); });
    req.on("end", function () {
      callNum++;
      var body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (callNum === 1) {
        /* Call 1: simulate runaway thinking spiral (> maxReasoningChars, no content) */
        for (var i = 0; i < 20; i++) {
          res.write("data: " + JSON.stringify({ choices: [{ delta: { reasoning_content: "Still thinking very deeply step " + i + " about details... " } }] }) + "\n\n");
        }
        res.write("data: [DONE]\n\n");
        res.end();
      } else if (callNum === 2) {
        /* Call 2 (stepped-down effort): passes structure, fails polishVerify */
        var code1 = "```js\nfunction demo() { return 'raw'; }\n```";
        res.write("data: " + JSON.stringify({ choices: [{ delta: { content: code1 } }] }) + "\n\n");
        res.write("data: " + JSON.stringify({ usage: { completion_tokens: 40 } }) + "\n\n");
        res.write("data: [DONE]\n\n");
        res.end();
      } else {
        /* Call 3: passes both structure and polishVerify */
        var code2 = "```js\nfunction demo() { return 'polished'; }\n```";
        res.write("data: " + JSON.stringify({ choices: [{ delta: { content: code2 } }] }) + "\n\n");
        res.write("data: " + JSON.stringify({ usage: { completion_tokens: 45 } }) + "\n\n");
        res.write("data: [DONE]\n\n");
        res.end();
      }
    });
  });

  srv.listen(0, "127.0.0.1", function () {
    var port = srv.address().port;
    var drv = new Drv.EvelynInklingDriver({ host: "127.0.0.1", port: port, maxReasoningChars: 120 });
    var loop = new CL.EvelynCodeLoop({
      client: drv.asChatClient({ maxTokens: 500 }),
      marker: "function demo",
      maxRepairs: 2,
      scheduleWithout: [0.6, 0.3, 0.15],
      verify: function (code) { return { ok: code.indexOf("function demo") >= 0, errors: ["missing demo"] }; },
      polishVerify: function (code) { return { ok: code.indexOf("polished") >= 0, errors: ["Visual check: needs polish"] }; }
    });
    loop.run("Write function demo()", function (err, r) {
      srv.close();
      ok("streaming reasoning_budget abort recovers and steps effort down", !err && r.exhausted === 1 && r.efforts[0] === 0.6 && r.efforts[1] === 0.3, JSON.stringify(r));
      ok("two-stage polishVerify triggers targeted polish repair and succeeds", r && r.ok === true && r.calls === 3 && r.code.indexOf("polished") >= 0, JSON.stringify(r));
      done();
    });
  });
}

console.log("\n=== 5. ROTATING LOCK (BIT-SLICED INDEX + MULTI-CORE WORKER + CASCADE) ===");
function testLockRingAndCascade(done) {
  var store = new S.OffsetShelfStore();
  store.buildFromRecords([
    { shelf: "space", topic: "solar glow datatexture", fullText: "Use DataTexture alpha radial falloff for sun halos." },
    { shelf: "studio", topic: "tabletop ceramic sphere", fullText: "Arrange 3 spheres laterally so none occlude each other." },
    { shelf: "survival", topic: "water boiling time", fullText: "Boiling water for 1 minute kills bacteria." }
  ]);
  var ring = new LockRing.LockRingPipeline(store);
  ring.lock.bindPin(ring.bitIndex.bitForShelf("space"), 0, { effort: 0.25 });

  var pm = new E.ProfileManager();
  var orch = new Cascade.TieredEvelynOrchestrator({ pm: pm, lockRing: ring });

  orch.handle("sun halo radial DataTexture", function (err, res) {
    ok("Cascade + LockRing unlocks verified shelf slice", !err && res.hitsUsed >= 1 && res.lockWord && res.answer.indexOf("DataTexture") >= 0, JSON.stringify(res));

    /* Corrupt 1 byte of the shared blob to prove Core-1 worker CRC32 catches tampering! */
    if (ring.multicore) {
      var u8 = new Uint8Array(ring.blobSab);
      u8[0] ^= 0xFF;
      delete ring.cache[0];
      ring.fetchSlice(0, function (crcErr) {
        ok("Core-1 multi-core worker catches CRC32 corruption", !!crcErr && crcErr.message.indexOf("CRC32") >= 0, crcErr && crcErr.message);
        ring.close();
        done();
      });
    } else {
      ring.close();
      done();
    }
  });
}

testStreamingAndLoop(function () {
  testLockRingAndCascade(function () {
    console.log("\n==========================================");
    console.log("UPGRADE SUITE COMPLETE: " + passed + " passed, " + failed + " failed.");
    console.log("==========================================");
    process.exit(failed > 0 ? 1 : 0);
  });
});
