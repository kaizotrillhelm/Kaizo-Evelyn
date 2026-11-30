/* js/test/evelyn_matrix_gui_tests.js
 * Unit + Live HTTP Integration tests for Evelyn's Matrix Chat & System Resources GUI:
 *   1. Verifies all 6 Matrix execution modes and Models x Devices pinning state
 *   2. Verifies logarithmic slider <-> token conversions across [256 .. 1,048,576]
 *   3. Verifies dynamic topology-aware Max Context math across CPU RAM, GPU 0 VRAM, GPU 1 VRAM,
 *      co-resident model counts, hot fit vs. LZW cold-page spill, and shorthand text inputs (32k, 300k, 1m, auto)
 *   4. Spawns tools/evelyn_gui_server.js on an ephemeral localhost port and verifies:
 *      - GET /js/evelyn_matrix_gui.html (200 HTML)
 *      - GET /api/resources (live CPU, RAM, NVIDIA GPUs, .tlora list, and contextPlan)
 *      - POST /api/context-plan (dynamic recalculation across Matrix modes & sliders)
 *      - POST /api/chat (live chat round-trip returning verified answer, devicesUsed, and contextPlan)
 * Plain ES5, zero external dependencies.
 */
"use strict";

var http = require("http");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var MG = require(path.join(ROOT, "js", "evelyn_matrix_gui.js"));
var CT = require(path.join(ROOT, "js", "evelyn_capability_tree.js"));
var KZ = require(path.join(ROOT, "js", "evelyn_kaizo_js_studio.js"));
var TB = require(path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js"));
var fs = require("fs");

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

function httpReq(method, port, urlPath, bodyObj, cb) {
  var payload = bodyObj ? JSON.stringify(bodyObj) : "";
  var req = http.request({
    hostname: "127.0.0.1",
    port: port,
    path: urlPath,
    method: method,
    headers: bodyObj ? {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8")
    } : {}
  }, function (res) {
    var chunks = [];
    res.on("data", function (d) { chunks.push(d); });
    res.on("end", function () {
      cb(null, res.statusCode, Buffer.concat(chunks).toString("utf8"));
    });
  });
  req.on("error", cb);
  if (bodyObj) req.write(payload);
  req.end();
}

function runTests() {
  /* 1. Matrix Modes & Cloning */
  check(MG.MATRIX_MODES.length === 6, "6 Matrix modes registered");
  var ids = MG.MATRIX_MODES.map(function (m) { return m.id; });
  check(ids.indexOf("cpu_only") >= 0 && ids.indexOf("massive_evelyn") >= 0 &&
        ids.indexOf("cpu_evelyn_gpu_others") >= 0 && ids.indexOf("full_spectrum") >= 0 &&
        ids.indexOf("tri_evelyn_1cpu_2gpu") >= 0 && ids.indexOf("paired_islands_1cpu_2gpu") >= 0,
        "all 6 required topology modes present in Matrix");

  var cloned = MG.clonePins(MG.getMatrixMode("paired_islands_1cpu_2gpu").pins);
  check(cloned.evelyn.cpu && cloned.evelyn.gpu0 && cloned.evelyn.gpu1, "paired_islands pins Evelyn on CPU + GPU0 + GPU1");
  check(cloned.kaizo.gpu0 && cloned.phillips_pp.gpu1, "paired_islands pins specialist peers across GPU0 and GPU1");

  /* 2. Slider <-> Context Token Round-Trip */
  check(MG.sliderValueToCtx(0) === 256, "slider 0 -> 256 tokens");
  check(MG.sliderValueToCtx(1000) === 1048576, "slider 1000 -> 1,048,576 tokens");
  var s32k = MG.ctxToSliderValue(32768);
  var back32k = MG.sliderValueToCtx(s32k);
  check(back32k === 32768, "slider round-trip snaps cleanly at 32,768 tokens");
  var s1m = MG.ctxToSliderValue(1048576);
  check(s1m === 1000, "1M maps to slider 1000");

  /* 3. Topology-Aware Max Context Calculation */
  var fakeGpus = [
    { index: 0, device: "cuda:0", name: "RTX 3090", freeMiB: 23000, totalMiB: 24576 },
    { index: 1, device: "cuda:1", name: "RTX 4060 Ti", freeMiB: 14500, totalMiB: 16380 }
  ];

  var planAuto = MG.computeTopologyMaxContext({
    modeId: "paired_islands_1cpu_2gpu",
    modelTier: "60mb",
    kvQuant: "int8",
    ramTotalMiB: 65536,
    ramFreeMiB: 32000,
    gpus: fakeGpus,
    requestedCtx: "auto",
    allowSpill: true
  });
  check(planAuto.effectiveMaxHotCtx >= 4096 && planAuto.effectiveMaxHotCtx <= 1048576, "effectiveMaxHotCtx computed in valid range");
  check(planAuto.gpuCaps.length === 2, "both GPU 0 and GPU 1 max-hot capacities computed");
  check(planAuto.gpuCaps[0].maxHotCtx > 0 && planAuto.gpuCaps[1].maxHotCtx > 0, "GPU 0 and GPU 1 report positive maxHotCtx");
  check(planAuto.fitsInHotMemory === true && planAuto.spillActive === false, "auto mode fits in hot memory without spill");
  check(planAuto.maxPossibleSpillCtx === 1048576, "max elastic spill context is 1,048,576");

  /* Asking for 1m when hot max is smaller activates LZW spill cleanly */
  var planSpill = MG.computeTopologyMaxContext({
    modeId: "paired_islands_1cpu_2gpu",
    modelTier: "60mb",
    kvQuant: "f32",
    ramTotalMiB: 16384,
    ramFreeMiB: 4096,
    gpus: [{ index: 0, device: "cuda:0", name: "Small GPU", freeMiB: 2500, totalMiB: 4096 }],
    requestedCtx: "1m",
    allowSpill: true
  });
  check(planSpill.selectedCtx === 1000000 && planSpill.spillActive === true && planSpill.coldSpillPages > 0,
        "1m (1,000,000) request on constrained VRAM reports spillActive and coldSpillPages > 0");

  var planClamped = MG.computeTopologyMaxContext({
    modeId: "paired_islands_1cpu_2gpu",
    modelTier: "60mb",
    kvQuant: "f32",
    ramTotalMiB: 16384,
    ramFreeMiB: 4096,
    gpus: [{ index: 0, device: "cuda:0", name: "Small GPU", freeMiB: 2500, totalMiB: 4096 }],
    requestedCtx: "1m",
    allowSpill: false
  });
  check(planClamped.selectedCtx === planClamped.effectiveMaxHotCtx && planClamped.spillActive === false,
        "disabling allowSpill clamps selectedCtx to exact effectiveMaxHotCtx");

  /* 3B. RequestQueue Unit Tests (Pause, Multi-Enqueue, Edit Prompt/Mode, Reorder, Cancel, Resume) */
  var executedOrder = [];
  var rq = new MG.RequestQueue({
    maxConcurrent: 1,
    paused: true,
    executor: function (job, done) {
      executedOrder.push(job.message + "@" + job.mode + ":" + job.maxTokens);
      done(null, { ok: true, answer: "OUT:" + job.message });
    }
  });
  var q1 = rq.enqueue({ message: "first", mode: "cpu_only", maxTokens: 64 });
  var q2 = rq.enqueue({ message: "second", mode: "cpu_only", maxTokens: 64 });
  var q3 = rq.enqueue({ message: "third", mode: "cpu_only", maxTokens: 64 });
  check(rq.snapshot().queuedCount === 3 && executedOrder.length === 0, "paused queue holds all 3 concurrent requests visibly");
  var upd = rq.updateItem(q2.id, { message: "second_edited", mode: "tri_evelyn_1cpu_2gpu", maxTokens: 256, action: "move_top" });
  check(upd.ok && upd.queue.items[0].id === q2.id && upd.queue.items[0].message === "second_edited", "queued item edited and moved to top");
  var rem = rq.removeItem(q3.id);
  check(rem.ok && rem.queue.queuedCount === 2, "queued item #3 cancelled cleanly");
  rq.setControl({ paused: false });
  check(executedOrder.length === 2 && executedOrder[0] === "second_edited@tri_evelyn_1cpu_2gpu:256" && executedOrder[1] === "first@cpu_only:64",
        "resumed queue executed edited + reordered items in exact order");

  /* 3C. Capability Tree Live Verification & Multi-Point Calibration Suite
        26 Evelyn capabilities (78 probes) plus Atlantis 58 (58) and 1C kernel/DEFER (15). */
  var snap = CT.exportCatalogSnapshot();
  check(snap.totalCategories === 10 && snap.totalCapabilities === 99, "10 tree branches & 99 capabilities registered");
  var vAll = CT.verifyAll();
  check(vAll.ok === true && vAll.passed === 99 && vAll.failed === 0, "all 99 Evelyn capabilities verified working (" + vAll.passed + "/" + vAll.total + ")");
  var cAll = CT.calibrateAll({ toleranceScale: 1.0 });
  check(cAll.ok === true && cAll.passed === 99 && cAll.totalCalibrationPoints === 151, "all 99 capability calibration suites passed (" + cAll.totalCalibrationPoints + " probes)");

  /* 3D. Kaizo .js Studio, USB/Serial/BLE/Gamepad Controller Mapper, & Dritch Tracker Unit Checks */
  var kzSrc = fs.readFileSync(path.join(ROOT, "js", "evelyn_kaizo_js_studio.js"), "utf8");
  var dtAppSrc = fs.readFileSync(path.join(ROOT, "js", "dritch_tracker_app.js"), "utf8");
  check(kzSrc.indexOf("`") < 0 && dtAppSrc.indexOf("`") < 0, "ES5 purity (zero backticks) in Kaizo .js Studio and Dritch Tracker JS");
  check(!/\bCandor\b/.test(kzSrc) && !/\bCandor\b/.test(dtAppSrc), "exact CandOR canonical spelling in Studio & Dritch Tracker");
  check(KZ.STARTER_PROJECTS.length === 4, "4 starter games & animations registered in Kaizo .js Studio");

  var serialKv = KZ.parseSerialControllerLine("BTN:0=1 BTN:3=0 AX:0=-0.75 AX:1=0.50");
  check(serialKv.matched && serialKv.buttons[0] === 1 && serialKv.buttons[3] === 0 && Math.abs(serialKv.axes[0] + 0.75) < 1e-6,
        "USB/TTL Serial KV controller packet parsed cleanly");
  var serialCsv = KZ.parseSerialControllerLine("1023,0,1,0,1");
  check(serialCsv.matched && serialCsv.axes[0] > 0.99 && serialCsv.axes[1] < -0.99 && serialCsv.buttons[0] === 1 && serialCsv.buttons[2] === 1,
        "USB/TTL Serial 10-bit ADC CSV joystick packet parsed cleanly");
  var hidPkt = KZ.parseHidOrBlePacket(new Uint8Array([0x05, 0x01, 255, 0]));
  check(hidPkt.buttons[0] === 1 && hidPkt.buttons[2] === 1 && hidPkt.buttons[8] === 1 && hidPkt.axes[0] > 0.99 && hidPkt.axes[1] < -0.99,
        "WebHID / BLE GATT raw binary controller packet parsed cleanly");

  var mgr = new KZ.KaizoControllerManager();
  var learned = null;
  mgr.armLearn("button", "jump", function (r) { learned = r; });
  mgr._checkLearnFromRaw("serial", { buttons: { 5: 1 }, axes: {} });
  check(learned && learned.source === "serial" && learned.index === 5 && mgr.map.buttons.jump.serialBtn === 5,
        "interactive Controller Mapper one-click Learn bound Serial button #5 to jump");

  var vibeSnake = KZ.injectControllerBridgeIntoHtml(KZ.synthesizeVibeGameHtml("make a purple snake game", ""));
  check(vibeSnake.indexOf("window.KaizoInput") >= 0 && vibeSnake.indexOf("window.KaizoDritch") >= 0 &&
        vibeSnake.indexOf("KAIZO VIBE SNAKE") >= 0 && vibeSnake.indexOf("#d2a8ff") >= 0,
        "Vibe-code synthesizer produced playable snake HTML with injected KaizoInput + KaizoDritch bridges");

  /* 3E. Autonomous Dritch Tracker Piloting: Multi-Step Script + Save + Save As + Load + Autosave */
  var dtCtrl = new TB.EvelynTrackerController(TB.createDefaultUniverseSong());
  var autoRes = dtCtrl.executeLlmCommand({
    action: "autonomous_script",
    steps: [
      { action: "set_autosave", enabled: true },
      { action: "set_mixer_fx", tempo: 136, swing: 55, ott: 96 },
      { action: "program_instrument", instrument: { id: 0, name: "TAIYO_LEAD", engine: "universe_vault", universeVault: { synthId: "Taiyo_BusterGuitarSynth", cutoffHz: 3200, resonance: 0.4, driveDb: 10 } } },
      { action: "write_phrase", phraseId: 1, steps: [60, null, 63, null, 67, null, 72, null, 70, null, 67, null, 63, null, 60, null] },
      { action: "set_step_fx", phraseId: 1, step: 0, fx: [{ op: "TAI", value: 210 }] },
      { action: "assign_track", track: 0, instrument: 0, phraseId: 1, volume: 120 },
      { action: "candor_automate", paramId: "track.0.cutoffHz", phraseId: 1, fxOp: "CUT", points: [{ beat: 0, value: 0.3 }, { beat: 2, value: 0.9 }] },
      { action: "touch_dritchlyssa_pad", x: 0.7, y: 0.8, mode: "taiyo_omegasue_stomp", phraseId: 1, step: 4 },
      { action: "save_song", id: "orig_song", title: "Original Dritch Track" },
      { action: "set_mixer_fx", tempo: 160 },
      { action: "save_song_as", id: "vip_remix", title: "VIP Dritch Remix" },
      { action: "autosave_now" }
    ]
  });
  check(autoRes.ok && autoRes.executedSteps === 12 && dtCtrl.song.tempo === 160, "Kaizo autonomous_script piloted 12 Dritch Tracker steps");
  var ldOrig = dtCtrl.executeLlmCommand({ action: "load_saved_song", id: "orig_song" });
  check(ldOrig.ok && dtCtrl.song.tempo === 136 && dtCtrl.song.title === "Original Dritch Track", "Kaizo load_saved_song restored Original Dritch Track (136 BPM)");
  var ldAuto = dtCtrl.executeLlmCommand({ action: "restore_autosave" });
  check(ldAuto.ok && dtCtrl.song.tempo === 160, "Kaizo restore_autosave restored latest 160 BPM autosave");

  /* 4. Live Ephemeral Server Test (tools/evelyn_gui_server.js --port 0) */
  var srvPath = path.join(ROOT, "tools", "evelyn_gui_server.js");
  var child = cp.spawn(process.execPath, [srvPath, "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  var buf = "";
  var started = false;

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", function (chunk) {
    if (started) return;
    buf += chunk;
    var nl = buf.indexOf("\n");
    if (nl < 0) return;
    started = true;
    var info = JSON.parse(buf.slice(0, nl).trim());
    var port = info.port;
    check(port > 0, "GUI server bound ephemeral localhost port " + port);

    httpReq("GET", port, "/js/evelyn_matrix_gui.html", null, function (e1, sc1, html1) {
      if (e1) { child.kill(); throw e1; }
      check(sc1 === 200 && html1.indexOf("EVELYN MATRIX CHAT") >= 0, "GUI HTML served cleanly");

      httpReq("GET", port, "/api/resources?mode=tri_evelyn_1cpu_2gpu&ctx=32k", null, function (e2, sc2, body2) {
        if (e2) { child.kill(); throw e2; }
        var res2 = JSON.parse(body2);
        check(sc2 === 200 && res2.ok === true, "GET /api/resources returned 200 ok");
        check(res2.host && res2.host.cpuThreads >= 1 && res2.host.ramTotalMiB > 0, "live CPU and RAM telemetry returned");
        check(res2.contextPlan && res2.contextPlan.selectedCtx === 32000, "shorthand ctx=32k parsed to 32,000 tokens");

        httpReq("POST", port, "/api/context-plan", {
          mode: "cpu_only",
          tier: "60mb",
          kvQuant: "int8",
          ctx: "300k",
          allowSpill: true
        }, function (e3, sc3, body3) {
          if (e3) { child.kill(); throw e3; }
          var res3 = JSON.parse(body3);
          check(sc3 === 200 && res3.ok && res3.contextPlan.selectedCtx === 300000, "POST /api/context-plan calculated 300,000 tokens");

          httpReq("POST", port, "/api/chat", {
            message: "256 * 16 + 4",
            mode: "paired_islands_1cpu_2gpu",
            tier: "20mb",
            ctx: "16384",
            maxTokens: 32
          }, function (e4, sc4, body4) {
            if (e4) { child.kill(); throw e4; }
            var res4 = JSON.parse(body4);
            check(sc4 === 200 && res4.ok === true, "POST /api/chat returned 200 ok");
            check(res4.answer === "256 * 16 + 4 = 4100" && res4.verified === true, "POST /api/chat answered verified 4100");
            check(res4.contextPlan && res4.contextPlan.selectedCtx === 16384, "POST /api/chat attached live contextPlan");

            /* 5. Live HTTP Queue Pause -> Concurrent Multi-Chat Enqueue -> Edit -> Reorder -> Remove -> Resume */
            httpReq("POST", port, "/api/queue/control", { paused: true }, function (e5, sc5, b5) {
              if (e5) { child.kill(); throw e5; }
              check(sc5 === 200 && JSON.parse(b5).paused === true, "POST /api/queue/control paused queue");

              var chatOutcomes = {};
              var finishedCount = 0;
              function onBothSettled() {
                if (++finishedCount < 2) return;
                check(chatOutcomes.a && chatOutcomes.a.cancelled === true, "cancelled HTTP chat request resolved cleanly as cancelled");
                check(chatOutcomes.b && chatOutcomes.b.answer === "700 + 77 = 777", "edited HTTP chat request executed modified prompt (700 + 77 = 777)");

                /* 6. Live HTTP Capability Tree & Calibration Endpoints */
                httpReq("GET", port, "/api/capabilities", null, function (ec1, scC1, bC1) {
                  if (ec1) { child.kill(); throw ec1; }
                  var catObj = JSON.parse(bC1);
                  check(scC1 === 200 && catObj.ok && catObj.catalog.totalCapabilities === 99, "GET /api/capabilities returned full 99-leaf tree");

                  httpReq("POST", port, "/api/capabilities/verify", { id: "med_parkland_burn" }, function (ec2, scC2, bC2) {
                    if (ec2) { child.kill(); throw ec2; }
                    var verObj = JSON.parse(bC2);
                    check(scC2 === 200 && verObj.ok === true && verObj.outputPreview.indexOf("12800") >= 0, "POST /api/capabilities/verify executed live Parkland burn proof");

                    httpReq("POST", port, "/api/capabilities/calibrate", { id: "persona_candor_castle", toleranceScale: 1.0 }, function (ec3, scC3, bC3) {
                      if (ec3) { child.kill(); throw ec3; }
                      var calObj = JSON.parse(bC3);
                      check(scC3 === 200 && calObj.ok === true && calObj.points.length === 3, "POST /api/capabilities/calibrate ran 3-point CandOR calibration");

                      httpReq("POST", port, "/api/capabilities/run-suite", { testSuite: "../outside_evil.js" }, function (ec4, scC4) {
                        if (ec4) { child.kill(); throw ec4; }
                        check(scC4 === 400, "POST /api/capabilities/run-suite rejected non-whitelisted suite path");

                        /* 7. Live HTTP Kaizo .js Studio Save/List & Dritch Tracker Page */
                        httpReq("GET", port, "/js/dritch_tracker.html", null, function (ed1, scD1, htmlD1) {
                          if (ed1) { child.kill(); throw ed1; }
                          check(scD1 === 200 && htmlD1.indexOf("DRITCH TRACKER") >= 0 && htmlD1.indexOf("Dr. CandOR Auto Write") >= 0,
                                "GET /js/dritch_tracker.html served Dritch Tracker cleanly");

                          httpReq("POST", port, "/api/kaizo-studio/save", {
                            id: "_unit_test_vibe_game",
                            title: "Unit Test Vibe Game",
                            code: vibeSnake
                          }, function (ek1, scK1, bK1) {
                            if (ek1) { child.kill(); throw ek1; }
                            var rk1 = JSON.parse(bK1);
                            check(scK1 === 200 && rk1.ok === true && rk1.id === "unit_test_vibe_game",
                                  "POST /api/kaizo-studio/save persisted vibe game to disk");

                            httpReq("GET", port, "/api/kaizo-studio/list", null, function (ek2, scK2, bK2) {
                              try {
                                fs.unlinkSync(path.join(ROOT, "projects", "kaizo_studio", "unit_test_vibe_game.json"));
                                fs.unlinkSync(path.join(ROOT, "projects", "kaizo_studio", "unit_test_vibe_game.html"));
                              } catch (_eCln) {}
                              if (ek2) { child.kill(); throw ek2; }
                              var rk2 = JSON.parse(bK2);
                              check(scK2 === 200 && rk2.ok && rk2.projects.some(function (p) { return p.id === "unit_test_vibe_game"; }),
                                    "GET /api/kaizo-studio/list returned saved vibe game");

                              /* 8. Live HTTP Dritch Tracker Save / Autosave / List / Load Endpoints */
                              httpReq("POST", port, "/api/dritch-tracker/save", {
                                id: "unit_dritch_song",
                                title: "Unit Test Dritch Song",
                                isAutosave: false,
                                song: dtCtrl.song
                              }, function (et1, scT1, bT1) {
                                if (et1) { child.kill(); throw et1; }
                                check(scT1 === 200 && JSON.parse(bT1).ok === true, "POST /api/dritch-tracker/save persisted song to disk");

                                httpReq("GET", port, "/api/dritch-tracker/load?id=unit_dritch_song", null, function (et2, scT2, bT2) {
                                  child.kill();
                                  try { fs.unlinkSync(path.join(ROOT, "projects", "dritch_tracker", "unit_dritch_song.t3s.json")); } catch (_eCln2) {}
                                  if (et2) throw et2;
                                  var rt2 = JSON.parse(bT2);
                                  check(scT2 === 200 && rt2.ok && rt2.song && rt2.song.tempo === 160,
                                        "GET /api/dritch-tracker/load round-tripped saved Dritch Tracker song");
                                  console.log("evelyn_matrix_gui_tests: " + passed + " passed");
                                });
                              });
                            });
                          });
                        });
                      });
                    });
                  });
                });
              }

              httpReq("POST", port, "/api/chat", { clientReqId: "ca", message: "10 + 10", mode: "cpu_only" }, function (_ea, _sa, ba) {
                chatOutcomes.a = JSON.parse(ba);
                onBothSettled();
              });
              httpReq("POST", port, "/api/chat", { clientReqId: "cb", message: "20 + 20", mode: "cpu_only" }, function (_eb, _sb, bb) {
                chatOutcomes.b = JSON.parse(bb);
                onBothSettled();
              });

              setTimeout(function () {
                httpReq("GET", port, "/api/queue", null, function (eq, sq, bq) {
                  if (eq) { child.kill(); throw eq; }
                  var qSnap = JSON.parse(bq);
                  check(sq === 200 && qSnap.queuedCount === 2, "GET /api/queue shows both concurrent waiting requests");
                  var itemA = qSnap.items[0].clientReqId === "ca" ? qSnap.items[0] : qSnap.items[1];
                  var itemB = qSnap.items[0].clientReqId === "cb" ? qSnap.items[0] : qSnap.items[1];

                  httpReq("POST", port, "/api/queue/update", { id: itemB.id, message: "700 + 77", action: "move_top" }, function (eu, su, bu) {
                    if (eu) { child.kill(); throw eu; }
                    check(su === 200 && JSON.parse(bu).item.position === 1, "POST /api/queue/update edited prompt and moved itemB to #1");

                    httpReq("POST", port, "/api/queue/remove", { id: itemA.id }, function (er, sr) {
                      if (er) { child.kill(); throw er; }
                      check(sr === 200, "POST /api/queue/remove cancelled itemA");
                      httpReq("POST", port, "/api/queue/control", { paused: false }, function () {});
                    });
                  });
                });
              }, 80);
            });
          });
        });
      });
    });
  });
}

runTests();
