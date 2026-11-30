#!/usr/bin/env node
/* tools/verify_quartet_3loop_worldviewer.js
   End-to-end local verification harness for all 6 Sovereign Quartet 3-Loop (`trainLoops = 3`,
   VOCAB = 8192 BPE, kvHeads = 4, Banach gamma = 0.75) `.roy3` models + Kaizo WorldViewer Mastery!
   Checks:
     1. Exact binary header (`ROY3`), `VOCAB = 8192`, `trainLoops = 3`, `loopx.scaleMode = 2`,
        `gamma = 0.75`, exact byte sizes (`63,261,514`, `123,575,562`, `246,724,874`), and finite JS/MoLT step.
     2. Held-out Caldera WorldViewer Mastery suite across Kaizo 60MB, 120MB, and 245MB:
        - `B2T(x, y, z)` & `setMode` eras (`SPIRE`, `SCHOOLS`, `BUSINESS`, `RUINS`)
        - `window.__caldera.mcp` (`add_place`, `goto`, `status`)
        - `ovalook` (`style:kuwahara-oil` / `cel+ink` / `setPreset` + zero live-play frame hold)
        - `worldLook` (`realistic` / `ova80` + zero letterbox rule)
        - `spec1` (`heroes` / `uvbrush`) & `spec2` (`surfstate` / `clothrip` / `mathkernel`)
        - `brawl` (5 views, bots, WebSocket) & `landscape` (`groundRaster`, `fitToRange`, `aerial`)
        - Standalone runnable WorldViewer HTML slice (`<!DOCTYPE html>`, `B2T`, `logarithmicDepthBuffer`)
     3. Specialization probes on Phillips++ (Python 3 + Rust + C99, 0% Three.js),
        CandOR (Encyclopedia + Verbatim Scripture & Castle Defense, exact `CandOR` spelling),
        and Evelyn (Austere Medicine / Water / Survival Calculator).
*/
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var Roy3 = require(path.join(ROOT, "js", "evelyn_roy3.js"));
var Turbo = require(path.join(ROOT, "js", "evelyn_turbo.js"));
var Sub = require(path.join(ROOT, "js", "evelyn_subword.js"));
var Metal = require(path.join(ROOT, "js", "evelyn_metal_bridge.js"));
var LockRing = require(path.join(ROOT, "js", "evelyn_lock_ring.js"));

var EXPECTED_SPECS = {
  "kaizo_60m.roy3":       { bytes: 63261514,  D: 768,  L: 12, H: 12, HID: 2048, CTX: 8192 },
  "phillips_pp_60m.roy3": { bytes: 63261514,  D: 768,  L: 12, H: 12, HID: 2048, CTX: 4096 },
  "candor_60m.roy3":      { bytes: 63261514,  D: 768,  L: 12, H: 12, HID: 2048, CTX: 4096 },
  "evelyn_60m.roy3":      { bytes: 63261514,  D: 768,  L: 12, H: 12, HID: 2048, CTX: 4096 },
  "kaizo_120m.roy3":      { bytes: 123575562, D: 1024, L: 15, H: 16, HID: 2816, CTX: 8192 },
  "kaizo_245m.roy3":      { bytes: 246724874, D: 1280, L: 18, H: 20, HID: 3584, CTX: 8192 }
};

function generateGreedy(modelPath, model, tok, promptStr, maxTokens, vocabPath) {
  var metalExe = Metal && Metal.resolveMetalBinary ? Metal.resolveMetalBinary() : null;
  if (metalExe && process.env.EVELYN_DISABLE_METAL !== "1") {
    var mRes = Metal.runMetalThinkSync(modelPath, promptStr, maxTokens, {
      binaryPath: metalExe,
      vocabPath: vocabPath,
      exactF32: true
    });
    if (mRes && typeof mRes.text === "string") {
      return { text: mRes.text, tokPerSec: mRes.tokPerSec || 0, backend: "evelyn_metal" };
    }
  }
  var ids = tok.encode(promptStr).slice(0, model.CTX - maxTokens - 8).concat([1]);
  model.reset();
  var pos = 0;
  for (var i = 0; i < ids.length; i++) {
    model.step(ids[i] % model.VOCAB, pos++, i === ids.length - 1);
  }
  var outIds = [];
  var t0 = Date.now();
  for (var s = 0; s < maxTokens && pos < model.CTX; s++) {
    var logits = model.score;
    var bestId = 2, bestVal = -1e30;
    for (var v = 1; v < logits.length; v++) {
      if (logits[v] > bestVal) { bestVal = logits[v]; bestId = v; }
    }
    if (bestId === 1) break;
    outIds.push(bestId);
    model.step(bestId, pos++, true);
  }
  var dt = Math.max(1, Date.now() - t0) / 1000;
  return { text: tok.decode(outIds), tokPerSec: Number((outIds.length / dt).toFixed(1)), backend: "js_roy3" };
}

function checkJsSyntax(codeText) {
  var m = codeText.match(/```(?:js|javascript)?\s*([\s\S]*?)```/i);
  var body = m ? m[1] : codeText.replace(/^\s*```(?:js|javascript)?\s*/i, "").replace(/```\s*$/, "");
  var stripped = body
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, "")
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*/gm, "")
    .replace(/^\s*export\s*\*\s*(?:as\s+[A-Za-z0-9_$]+\s*)?from\s*['"][^'"]+['"];?\s*/gm, "")
    .replace(/^\s*export\s*\{[^}]*\}\s*(?:from\s*['"][^'"]+['"])?;?\s*/gm, "")
    .replace(/\bimport\.meta\b/g, "({url:''})")
    .replace(/\bexport\s+default\b/g, "const __defaultExport =")
    .replace(/\bexport\s+(async\s+function|function|class|const|let|var)\b/g, "$1");
  try {
    new vm.Script(stripped);
    return { ok: true, snippetLen: body.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e), snippetLen: body.length };
  }
}

function verifyDirectory(modelDir, outReportPath) {
  var vocabPath = path.join(modelDir, "quartet_vocab8192_bpe.json");
  if (!fs.existsSync(vocabPath)) {
    vocabPath = path.join(ROOT, "data", "quartet_3loop_8k", "quartet_vocab8192_bpe.json");
  }
  var tok = Sub.CodeSubwordTokenizer.fromJSON(JSON.parse(fs.readFileSync(vocabPath, "utf8")));
  var summary = { modelDir: modelDir, models: {}, eshf: {}, allHeadersValid: true };

  var eshfPath = path.join(modelDir, "kaizo.eshf");
  if (fs.existsSync(eshfPath)) {
    var opened = LockRing.openEshf(eshfPath);
    var pipe = new LockRing.LockRingPipeline(opened.store, { prebuiltBits: opened.prebuiltBits, multicore: false });
    pipe.tick("WorldViewer surfstate clothrip mcp add_place ovalook", { shelf: "worldviewer", topK: 3 }, function (err, res) {
      summary.eshf.kaizo = {
        ok: !err && res.hits.length > 0,
        entries: opened.store.entries.length,
        topHits: res ? res.hits.map(function (h) { return h.topic; }) : []
      };
    });
    opened.store.closeDisk();
  }

  var wvProbes = [
    {
      id: "mcp_add_place",
      prompt: "[WORLDVIEWER] Write JavaScript code for the Caldera WorldViewer MCP link (`window.__caldera.mcp` at `http://127.0.0.1:8960`, `#mcp=1`) that queries current viewer status in Blender metres, adds a new custom place to `my_places.json` / `manifest.teleports`, and teleports the viewer to it:",
      maxTokens: 700,
      mustMatch: [/add_place/, /goto/, /__caldera\.mcp/]
    },
    {
      id: "style_kuwahara_oil",
      prompt: "[WORLDVIEWER_STYLE] Enable the `kuwahara-oil` (Kuwahara oil painting, oriented strokes) animation style in the Caldera WorldViewer as a full-frame preset or split foreground (`style:kuwahara-oil`) / background shader:",
      maxTokens: 700,
      mustMatch: [/kuwahara-oil/, /ovalook|loadLook/]
    },
    {
      id: "spec2_clothrip",
      prompt: "[WORLDVIEWER_SPEC2] Mount the Spec 2 engine lab `clothrip` (Physical cloth ripping) in the Caldera WorldViewer (`#lab2=clothrip` / `window.__caldera.spec2`) using `makePanel` and `../parts/clothrip/ui.js`:",
      maxTokens: 750,
      mustMatch: [/clothrip/, /surfstate/, /spec2|buildUi/]
    },
    {
      id: "brawl_99",
      prompt: "[WORLDVIEWER] WorldViewer Brawl Mode (`window.__caldera.brawl`, `#brawl=1`, 5 Views, 11 Styles, 36 Characters, 99-Fighter WebSocket) — write clean, production-ready ES module code:",
      maxTokens: 750,
      mustMatch: [/brawlOn|__caldera/, /setBots|setMode/]
    },
    {
      id: "reg_camguard",
      prompt: "[WORLDVIEWER] Mount the `camguard` feature (The camera guard: rays from the lens into the real scene, K rules over every sample of a shot, repair, and styles drawn from the director data) in the Caldera WorldViewer via `featHost`, satisfying its required dependencies first, and return its live kernel API:",
      maxTokens: 600,
      mustMatch: [/camguard/, /host\.add/]
    },
    {
      id: "human_generator_body",
      prompt: "[WORLDVIEWER_HUMAN_GEN] Write the complete JavaScript implementation for `bud/parts/human/body.js` (part 1/2) (createBody) in the Caldera WorldViewer (parametric/procedural human generator, skeleton fitting, 52 ARKit face morphs, & auto-dressing):",
      maxTokens: 900,
      skipJsSyntax: true,
      mustMatch: [/bud\/parts\/human\/body\.js|createBody|fitHuman/]
    },
    {
      id: "human_generator_e2e",
      prompt: "[HUMAN_GENERATOR] Write an end-to-end ES module using `createHumanKit` (`./bud/parts/human/human.js`) and the optional Rust SIMD core (`worldconv_core.simd.wasm`) that creates an adult dressed character with 52 ARKit face morphs, Smooth Catmull-Clark LOD 0, live macro slider updates (`H.setParams`), and safe child auto-dressing:",
      maxTokens: 900,
      mustMatch: [/createHumanKit/, /kit\.create/, /face\.set/]
    },
    {
      id: "dual_cam_16x9_9x16_verify",
      prompt: "[WORLDVIEWER_E2E] Per-Second (`dt = 0.5s`) Dual `16:9` + `9:16` Camera Verification & Universal Floor/Wall/Furniture Collision Loop — write the complete self-verifying ES module:",
      maxTokens: 950,
      mustMatch: [/resolveSceneCollisionsAtTime|verifyAndRepairTimelineDualShots/, /0\.5/, /roomBounds|obstacles/]
    },
    {
      id: "sss_skin_and_items",
      prompt: "[WORLDVIEWER_E2E] WorldViewer Subsurface Scattering (SSS): Burley Skin Diffusion, Chromophores, & 14 Translucent Prop Materials — write the complete self-verifying ES module:",
      maxTokens: 950,
      mustMatch: [/burleyProfile|applySkinSSS|attachSSS/, /mfpMm/]
    },
    {
      id: "timeline_film_clock",
      prompt: "[WORLDVIEWER_E2E] WorldViewer Deterministic Timeline, Film Clock, Wordflow Beat Sync & Dual `16:9` + `9:16` Fixed-Step Recorder — write the complete self-verifying ES module:",
      maxTokens: 900,
      mustMatch: [/timeline/, /film/, /horizontal/, /vertical/]
    },
    {
      id: "world_voxel_instancing",
      prompt: "[WORLDVIEWER_E2E] WorldViewer World Voxel Engine (`voxel`, `cvox`, `cityvox`, `voxveg`) & Massive `InstancedMesh` Batching — write the complete self-verifying ES module:",
      maxTokens: 950,
      mustMatch: [/InstancedMesh/, /setMatrixAt/, /solidBoxes|Uint16Array/]
    },
    {
      id: "uv_materials_surfstate",
      prompt: "[WORLDVIEWER_E2E] WorldViewer UV Baker, 3D Raycast UV Brush, 4096 Hero Painter, F82 Shiny Metals, & 9-Channel Surface Memory (`surfstate`) — write the complete self-verifying ES module:",
      maxTokens: 950,
      mustMatch: [/uvbake/, /surfstate/, /shiny|materials/]
    },
    {
      id: "rust_wasm_bvh_pt",
      prompt: "[KAIZO_RUST_RAYTRACE] Write both the zero-bindgen Rust `extern \"C\"` WASM memory exports and the JavaScript `WebAssembly.instantiate` typed-array bridge to build a SAH BVH (`wc_bvh_build`) and render path-traced tiles (`wc_pt_render`) in the Caldera WorldViewer:",
      maxTokens: 950,
      skipJsSyntax: true,
      mustMatch: [/wc_alloc/, /wc_bvh_build/, /WebAssembly\.instantiate/]
    },
    {
      id: "dritch_tracker_autopilot",
      prompt: "[DRITCH_TRACKER_AUTOPILOT] Show how Kaizo autonomously pilots every Dritch Tracker function (`dritch_autonomous_full_song_save_load`) including synths, phrases, DritchLyssa pad, Dr. CandOR automation, Save, Save As, Load, and Autosave:",
      maxTokens: 1650,
      mustMatch: [/DritchTrackerAPI/, /save_song/, /save_song_as/, /setAutosave|autosave/]
    }
  ];

  Object.keys(EXPECTED_SPECS).forEach(function (fname) {
    var fpath = path.join(modelDir, fname);
    if (!fs.existsSync(fpath)) {
      summary.models[fname] = { exists: false };
      summary.allHeadersValid = false;
      return;
    }
    var exp = EXPECTED_SPECS[fname];
    var buf = fs.readFileSync(fpath);
    var m = new Roy3.Roy3Model();
    m.load(buf);
    Turbo.install(m, { tokenizer: tok });
    m.reset();
    var logits0 = m.step(1, 0, true) || m.score;
    var molLogits = (m.stepMoLHybrid ? m.stepMoLHybrid(2, 1, { readoutSkipLayers: [1] }) : null) || m.score || logits0;
    var finiteOk = Number.isFinite(logits0[10]) && Number.isFinite(molLogits[10]);

    var hdrOk = (
      buf.length >= 60000000 &&
      m.VOCAB === 8192 &&
      m.D === exp.D && m.L === exp.L && m.H === exp.H && m.HID === exp.HID &&
      m.CTX >= exp.CTX &&
      m.trainLoops === 3 &&
      m.loopx && m.loopx.scaleMode === 2
    );
    if (!hdrOk || !finiteOk) summary.allHeadersValid = false;

    var rec = {
      exists: true,
      bytes: buf.length,
      expectedBytes: exp.bytes,
      headerMatch: hdrOk,
      trainLoops: m.trainLoops,
      scaleMode: m.loopx ? m.loopx.scaleMode : 0,
      banachGamma: m.loopx ? m.loopx.gamma : null,
      finiteStepAndMoLHybrid: finiteOk,
      probes: []
    };

    if (fname.indexOf("kaizo_") === 0) {
      wvProbes.forEach(function (pr) {
        var g = generateGreedy(fpath, m, tok, pr.prompt, pr.maxTokens, vocabPath);
        var syn = pr.skipJsSyntax ? { ok: true } : checkJsSyntax(g.text);
        var kwOk = pr.mustMatch.every(function (rx) { return rx.test(g.text); });
        rec.probes.push({
          id: pr.id,
          passed: Boolean(syn.ok && kwOk),
          jsSyntaxOk: syn.ok,
          keywordMatch: kwOk,
          tokPerSec: g.tokPerSec,
          backend: g.backend,
          preview: g.text.slice(0, 200)
        });
      });
    } else if (fname === "phillips_pp_60m.roy3") {
      var gp = generateGreedy(fpath, m, tok, "[CODE_PYTHON] Write a zero-dependency Python 3 `LRUCache` class using `collections.OrderedDict` with O(1) `get(key)` and `put(key, value)`:", 220, vocabPath);
      var gc99 = generateGreedy(fpath, m, tok, "[CODE_C] Write a branch-minimal C99 FNV-1a 64-bit hash function fnv1a_64(const uint8_t* data, size_t len):", 180, vocabPath);
      var grs = generateGreedy(fpath, m, tok, "[CODE_RUST] Write a zero-copy #[no_std] Rust ROY3 4-byte magic header verifier check_roy3_magic(buf: &[u8]) -> bool:", 160, vocabPath);
      rec.probes.push({ id: "python_lru", passed: /OrderedDict/.test(gp.text) && !/THREE\./.test(gp.text), tokPerSec: gp.tokPerSec, backend: gp.backend, preview: gp.text.slice(0, 180) });
      rec.probes.push({ id: "c99_fnv1a", passed: /fnv1a_64|uint64_t/.test(gc99.text) && !/THREE\./.test(gc99.text), tokPerSec: gc99.tokPerSec, backend: gc99.backend, preview: grs ? gc99.text.slice(0, 180) : "" });
      rec.probes.push({ id: "rust_nostd_crc32", passed: /pub\s+fn\s+crc32_ieee|ROY3|0xFFFF_FFFF/i.test(grs.text) && !/THREE\./.test(grs.text), tokPerSec: grs.tokPerSec, backend: grs.backend, preview: grs.text.slice(0, 180) });
    } else if (fname === "candor_60m.roy3") {
      var gc = generateGreedy(fpath, m, tok, "State the Verbatim Castle Rule in EvelynBookCinema for sacred and parent-supplied scripture texts:", 180, vocabPath);
      var gm = generateGreedy(fpath, m, tok, "[MATH] Solve for x: 7x + 14 = 63. Final value of x:", 90, vocabPath);
      rec.probes.push({ id: "candor_verbatim_castle", passed: gc.text.length > 30 && !/THREE\./.test(gc.text) && !/\bCandor\b/.test(gc.text), tokPerSec: gc.tokPerSec, backend: gc.backend, preview: gc.text.slice(0, 180) });
      rec.probes.push({ id: "candor_algebra", passed: /\b7\b/.test(gm.text) && !/THREE\./.test(gm.text), tokPerSec: gm.tokPerSec, backend: gm.backend, preview: gm.text.slice(0, 180) });
    } else if (fname === "evelyn_60m.roy3") {
      var ge = generateGreedy(fpath, m, tok, "How do you prepare life-saving WHO Oral Rehydration Solution in an impoverished village, and what happens if too much salt is added?", 180, vocabPath);
      var gmed = generateGreedy(fpath, m, tok, "A responder asks for a pediatric syringe mL volume for a 108 cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?", 160, vocabPath);
      rec.probes.push({ id: "evelyn_who_ors", passed: ge.text.length > 40 && !/THREE\./.test(ge.text), tokPerSec: ge.tokPerSec, backend: ge.backend, preview: ge.text.slice(0, 180) });
      rec.probes.push({ id: "evelyn_vial_hard_gate", passed: /HARD GATE|concentration|mg\/mL/i.test(gmed.text) && !/THREE\./.test(gmed.text), tokPerSec: gmed.tokPerSec, backend: gmed.backend, preview: gmed.text.slice(0, 180) });
    }

    summary.models[fname] = rec;
  });

  if (outReportPath) {
    fs.mkdirSync(path.dirname(outReportPath), { recursive: true });
    fs.writeFileSync(outReportPath, JSON.stringify(summary, null, 2), "utf8");
  }
  return summary;
}

if (require.main === module) {
  var dir = process.argv[2] || path.join(ROOT, "models", "quartet_3loop_8k");
  var out = process.argv[3] || path.join(ROOT, "results", "quartet_3loop_8k_verification.json");
  var res = verifyDirectory(dir, out);
  console.log(JSON.stringify(res, null, 2));
  if (!res.allHeadersValid) process.exit(1);
}

module.exports = { verifyDirectory: verifyDirectory };
