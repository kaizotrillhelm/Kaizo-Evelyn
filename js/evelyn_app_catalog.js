/* js/evelyn_app_catalog.js
 * One catalog for the Atlantis 58 apps plus kernel-status and DEFER rows.
 * The CLI (/app) and the GUI server (POST /api/apps/list, POST /api/apps/run)
 * both call this file. It spawns each app's existing test, demo, or native
 * entry. It does not rewrite the apps and it does not start idea 23's daemon.
 *
 * Plain ES5. Node (CommonJS) and the browser (EvelynAppCatalog).
 */
(function (root) {
  "use strict";

  var fs = null, path = null, cp = null;
  var isNode = (typeof module !== "undefined" && typeof require === "function");
  if (isNode) {
    fs = require("fs");
    path = require("path");
    cp = require("child_process");
  }

  var EVELYN_ROOT = isNode ? path.resolve(__dirname, "..") : "";
  var ATLANTIS_ROOT = isNode ? path.resolve(__dirname, "..", "..", "atlantis_58") : "";

  /* Scripts a kernel row may name. evelyn_turbo.js is intentionally absent. */
  var NAMED_KERNEL_REL = [
    "js/evelyn_trinity_hub.js",
    "js/evelyn_turbo_mirror.js",
    "js/evelyn_neural_mmu.js",
    "js/evelyn_matvec_install.js"
  ];

  var GROUPS = [
    { id: "10A", title: "10A. Kernel and matvec" },
    { id: "10B", title: "10B. Code tools" },
    { id: "10C", title: "10C. Audio" },
    { id: "10D", title: "10D. Files and memory" },
    { id: "10E", title: "10E. 3D and worlds" },
    { id: "10F", title: "10F. Privacy" },
    { id: "10G", title: "10G. Field agents" },
    { id: "1C", title: "1C. Kernel behavior" }
  ];

  function A(id, group, folder, title, launch, risk, opt) {
    var row = {
      id: id,
      group: group,
      folder: folder,
      title: title,
      launch: launch,
      risk: risk
    };
    opt = opt || {};
    if (opt.aliases) row.aliases = opt.aliases;
    if (opt.guiLive) row.guiLive = true;
    if (opt.testOnly) row.testOnly = true;
    if (opt.demoFile) row.demoFile = opt.demoFile;
    if (opt.noDemo) row.noDemo = true;
    return row;
  }

  var APPS = [
    A("01", "10E", "idea01_demoscene_sdf", "64 KB SDF bytecode world", "native-exe", "Native exe and a WebGL demo. Default launch is the test suite."),
    A("02", "10A", "idea02_texture_lut", "GPU texture-unit LUT inference", "native-exe", "Native exe and a WebGPU demo. CLI runs tests; the live WebGPU demo needs the GUI.", { guiLive: true }),
    A("03", "10A", "idea03_procrustes_spec", "Cross-family speculative draft via Procrustes Q", "native-exe", "Native exe. Default launch is the test suite."),
    A("04", "10E", "idea04_neural_painter", "1-step ternary paint over 3D", "native-exe", "Native exe and WebGPU. CLI runs tests; the live WebGPU demo needs the GUI.", { guiLive: true }),
    A("05", "10A", "idea05_jit_four_russians", "Self-modifying four-Russians matvec", "native-exe", "Native exe. Default launch is the test suite."),
    A("06", "10E", "idea06_vga_palette", "256-entry latent style palette", "native-exe", "Native exe. Default launch is the test suite."),
    A("07", "10B", "idea07_cartridge_brains", "Bank-switched cartridge brains", "native-exe", "Native exe and cartridge files. Default launch is the test suite."),
    A("08", "10E", "idea08_midi_reality", "Semantic movie and world compression", "native-exe", "Native exe. Default launch is the test suite."),
    A("09", "10C", "idea09_neural_foley", "Real-time neural foley", "native-exe", "Native exe. The page is index.html, not demo/. CLI runs tests.", { demoFile: "index.html", guiLive: true }),
    A("10", "10G", "idea10_disposable_apps", "Single-use generated apps", "native-exe", "Native exe. Default launch is the test suite."),
    A("11", "10G", "idea11_darwinian_evo", "In-browser neuroevolution", "native-exe", "Native exe. Can be CPU-heavy. Default launch is the test suite."),
    A("12", "10D", "idea12_ternary_zip", "Ternary neural zip", "native-exe", "Native exe and files. Default launch is the test suite."),
    A("13", "10D", "idea13_semantic_fs", "Semantic filesystem / mind palace", "native-exe", "Native exe. Default launch is the test suite."),
    A("14", "10G", "idea14_mcu_microbrain", "SRAM micro-brain for a small board", "native-exe", "Native exe. Serial hardware is for a real board. CLI runs tests with no device; the live demo needs the GUI.", { guiLive: true }),
    A("15", "10E", "idea15_intent_multiplayer", "Intent-only multiplayer", "native-exe", "Native exe. A live room needs the network. Default launch is the test suite."),
    A("16", "10B", "idea16_crash_precog", "Crash precognition / time-travel debugger", "native-exe", "Native exe. Default launch is the test suite."),
    A("17", "10A", "idea17_bitsliced_swar", "Bit-sliced SWAR ternary matvec", "native-exe", "Native exe. Default launch is the test suite."),
    A("18", "10D", "idea18_git_for_thoughts", "Git for thoughts and worlds", "native-exe", "Native exe and a repo. Default launch is the test suite."),
    A("19", "10F", "idea19_p2p_swarm", "Link-share P2P ternary inference", "native-exe", "Native exe. A live swarm needs the network. Default launch is the test suite."),
    A("20", "10E", "idea20_webgpu_cruncher", "Drag-and-drop WebGPU data cruncher", "browser-demo", "WebGPU in the browser. CLI runs tests and the live demo needs the GUI.", { guiLive: true }),
    A("21", "10B", "idea21_asset_recompiler", "Procedural asset reverse-compiler", "native-exe", "Native exe and input files. Default launch is the test suite."),
    A("22", "10D", "idea22_neural_prefetch", "Software neural prefetch", "native-exe", "Native exe. Default launch is the test suite."),
    A("23", "10F", "idea23_clip_daemon", "Private clipboard and terminal daemon", "node-test", "TEST ONLY. Do not start the always-on clipboard daemon from a menu click or from /app 23.", { testOnly: true, guiLive: true }),
    A("24", "10E", "idea24_retro_emu", "Living retro emulators", "native-exe", "Native exe. Alias folder idea24_living_retro_emu is the same app, not a second row.", { aliases: ["idea24_living_retro_emu"] }),
    A("25", "10B", "idea25_messy_parsers", "Compile-once messy-file parsers", "native-exe", "Native exe and DLL. Alias folder idea25_messy_file_parser is the same app, not a second row.", { aliases: ["idea25_messy_file_parser"] }),
    A("26", "10E", "idea26_speculative_ui", "Speculative UI runtime", "native-exe", "Native exe. Default launch is the test suite."),
    A("27", "10E", "idea27_sketch_physics", "Sketch-to-physics hydration", "native-exe", "Native exe. Alias folder idea27_sketch_to_physics is the same app, not a second row.", { aliases: ["idea27_sketch_to_physics"] }),
    A("28", "10B", "idea28_neural_fuzz", "Neural-guided fuzzing", "native-exe", "Native exe. Can be CPU-heavy. Alias folder idea28_neural_fuzzing is the same app, not a second row.", { aliases: ["idea28_neural_fuzzing"] }),
    A("29", "10B", "idea29_semantic_grep", "Offline semantic grep and diff", "native-exe", "Native exe. Needs a tree of files. Alias folder idea29_semantic_grep_diff is the same app, not a second row.", { aliases: ["idea29_semantic_grep_diff"] }),
    A("30", "10C", "idea30_live_coded_synth", "Hot-swappable live-coded instruments", "browser-demo", "AudioWorklet, WASM, and audio output. CLI runs tests; the live demo needs the GUI.", { guiLive: true }),
    A("31", "10D", "idea31_learned_db_index", "4 KB learned database indexes", "native-exe", "Native exe. Default launch is the test suite."),
    A("32", "10D", "idea32_decode_free_video", "Decode-free video index", "native-exe", "Native exe and video files. Default launch is the test suite."),
    A("33", "10F", "idea33_privacy_proxy", "Reversible privacy proxy", "native-exe", "Native exe. Default launch is the test suite."),
    A("34", "10A", "idea34_auto_superoptimizer", "First-launch auto-superoptimizer", "native-exe", "Native exe. Writes a local plan. Default launch is the test suite."),
    A("35", "10C", "idea35_voice_to_macro", "Sub-30 ms voice-to-macro", "browser-demo", "Microphone in the browser. CLI runs tests and the live demo needs the GUI.", { guiLive: true }),
    A("36", "10D", "idea36_executable_textbooks", "Auto-hydrated executable textbooks", "native-exe", "Native exe. Default launch is the test suite."),
    A("37", "10G", "idea37_adaptive_reading", "Eye-cadence reading", "native-exe", "Native exe. Camera only if the demo asks. CLI runs tests; a live camera demo needs the GUI.", { guiLive: true }),
    A("38", "10E", "idea38_physics_preconditioner", "Ternary preconditioner inside WebGPU physics", "browser-demo", "WebGPU. CLI runs tests and the live demo needs the GUI.", { guiLive: true }),
    A("39", "10B", "idea39_binary_archaeology", "Self-healing binary archaeology", "native-exe", "Native exe and input binaries. Default launch is the test suite."),
    A("40", "10C", "idea40_neural_plc", "Packet-loss concealment for voice", "native-exe", "Native exe. Mic or a wav fixture. CLI runs tests; the live mic demo needs the GUI.", { guiLive: true }),
    A("41", "10C", "idea41_room_eraser", "Acoustic room eraser", "native-exe", "Native exe and a mic. CLI runs tests; the live demo needs the GUI.", { guiLive: true }),
    A("42", "10G", "idea42_thermal_profiler", "Keystroke-speed thermal profiler", "native-exe", "Native exe. Default launch is the test suite."),
    A("43", "10C", "idea43_chirp_modem", "Air-gap chirp modem", "native-exe", "Native exe. Speaker and mic for a live hop. CLI runs tests; the live demo needs the GUI.", { guiLive: true }),
    A("44", "10D", "idea44_memory_curve", "Personal memory curve", "native-exe", "Native exe and a local schedule file. Default launch is the test suite."),
    A("45", "10G", "idea45_intent_stabilizer", "1 kHz intent / tremor filter", "native-exe", "Native exe and HID. Tests run without a device. The live demo needs the GUI.", { guiLive: true }),
    A("46", "10B", "idea46_dep_exorcist", "Dependency distiller", "native-exe", "Native exe. No demo page. Default launch is the test suite.", { noDemo: true }),
    A("47", "10B", "idea47_formal_prover", "CDCL formal bug prover", "native-exe", "Native exe plus wasm/. Default launch is the test suite."),
    A("48", "10G", "idea48_battery_extender", "Software battery extender", "native-exe", "Native exe. The full native path needs atlantis_m0. Default launch is the test suite."),
    A("49", "10B", "idea49_web_recompiler", "HTML-to-structured recompiler", "native-exe", "Native exe. Default launch is the test suite."),
    A("50", "10E", "idea50_planet_earth", "Planet-scale terrain in a small file", "native-exe", "Native exe and a sample .earth50. Default launch is the test suite."),
    A("51", "10B", "idea51_polyglot_sir", ".sir IR projected to Python, TypeScript, and C", "native-exe", "Native exe linked to atlantis_m0. Default launch is the test suite."),
    A("52", "10E", "idea52_rt_denoiser", "Ray tracing without RTX", "native-exe", "Native exe and a GPU demo. CLI runs tests; the live GPU demo needs the GUI.", { guiLive: true }),
    A("53", "10B", "idea53_lifetime_gc", "Learned lifetime allocator", "native-exe", "Native exe. Default launch is the test suite."),
    A("54", "10F", "idea54_contradiction_radar", "Contradiction radar over a document set", "native-exe", "Native exe and a folder of texts. Default launch is the test suite."),
    A("55", "10E", "idea55_chaos_sim", "10,000-server chaos sim", "native-exe", "Native exe and a fleet file. Default launch is the test suite."),
    A("56", "10C", "idea56_jam_sheet", "Jam audio to sheet and tab", "native-exe", "Native exe. Mic or a fixture. CLI runs tests; the live demo needs the GUI.", { guiLive: true }),
    A("57", "10F", "idea57_forensic_xray", "Forensic image anomaly pass", "native-exe", "Native exe and an image file. Default launch is the test suite."),
    A("58", "10E", "idea58_origami_craft", "Fold graph to SVG, PDF, and DXF", "native-exe", "Native exe. Writes pattern files. Default launch is the test suite.")
  ];

  var KERNEL = [
    { id: "k-pack", title: "Packing and the 256-entry LUT", group: "1C", folder: "", launch: "kernel-status", risk: "Status only. Packing and the 256-entry LUT are in progress in evelyn_turbo.js. This catalog does not edit that file." },
    { id: "k-overflow", title: "Item 5 mirror activation clamp", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 5. The 3-weight mirror keeps the [-42, +42] activation clamp." },
    { id: "k-wasm", title: "Item 6 WASM int8 versus native shuffle", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 6. Evelyn stays on the JS/WASM int8 path until a parity check passes." },
    { id: "k-swar", title: "Item 7 bit-plane SWAR versus int8 matvec", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 7. The bit-plane wrapper stays off until it matches the int8 loop." },
    { id: "k-mirror", title: "Item 8 mirror 14 versus fold 41", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 8. The 14-entry mirror is the installed path. arm64_vtbl4_sign41 is not selected on Windows." },
    { id: "k-dispatch", title: "Item 11 Module 0 picker", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 11. Records the Module 0 tier and does not replace _matvec until parity passes." },
    { id: "k-format", title: "Item 12 ROY3 format", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 12. ROY3 is the format. .tbin modes stay unused by the ROY3 step. No .tny3 writer." },
    { id: "k-threejs", title: "Item 15 Three.js mix gate", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 15. train_roy3.py gates on the CCORE Three.js mix unless --no-threejs." },
    { id: "k-lora", title: "Item 17 LoRA float master", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 17. --lora-rank without --bitnet-158 refuses the export. The float master stays for the straight-through step." },
    { id: "k-attn", title: "Item 20 attention and embeddings", group: "1C", folder: "", launch: "kernel-status", risk: "Kernel-status item 20. ternary:true packs attention the same way as the FFN. The default live step stays int8. Inkling is not a ternary pack." }
  ];

  var DEFER_ROWS = [
    { id: "k-base3", title: "5 weights per byte as ROY3", group: "1C", folder: "", launch: "kernel-status", defer: true, reason: "5-weights-per-byte is a .tbin mode. Wiring it as the ROY3 file format is a new codec, not a catalog launch. TBIN_PACK_5_PER_BYTE is not what Roy3Model loads.", risk: "DEFER. 5-weights-per-byte is a .tbin mode, not a ROY3 launch." },
    { id: "k-mezo", title: "MeZO trainer", group: "1C", folder: "", launch: "kernel-status", defer: true, reason: "No MeZO trainer in this tree.", risk: "DEFER. No MeZO trainer in this tree." },
    { id: "k-eco", title: "ECO/TTF shadow-free pretrain", group: "1C", folder: "", launch: "kernel-status", defer: true, reason: "No ECO/TTF shadow-free pretrain entry point.", risk: "DEFER. No ECO/TTF shadow-free pretrain entry point." },
    { id: "k-gear", title: "Ternary versus Q4 gear switch", group: "1C", folder: "", launch: "kernel-status", defer: true, reason: "No automatic ternary-versus-Q4 switch on Roy3Model._matvec. js/evelyn_webgpu.js can read a tiny Q4_0 GGUF and does not switch the live ROY3 step.", risk: "DEFER. No automatic ternary-versus-Q4 switch on Roy3Model._matvec." },
    { id: "k-diffusion", title: "Diffusion LLM decode", group: "1C", folder: "", launch: "kernel-status", defer: true, reason: "No diffusion LLM decode loop.", risk: "DEFER. No diffusion LLM decode loop." }
  ];

  var ALIAS_TO_ID = Object.create(null);
  var APP_BY_ID = Object.create(null);
  var iAlias, jAlias, aliasName;
  for (iAlias = 0; iAlias < APPS.length; iAlias++) {
    APP_BY_ID[APPS[iAlias].id] = APPS[iAlias];
    var aliasList = APPS[iAlias].aliases || [];
    for (jAlias = 0; jAlias < aliasList.length; jAlias++) {
      aliasName = String(aliasList[jAlias]).toLowerCase();
      ALIAS_TO_ID[aliasName] = APPS[iAlias].id;
    }
  }

  function pad2(n) {
    n = parseInt(n, 10);
    if (n < 10) return "0" + n;
    return String(n);
  }

  function rowById(raw) {
    var key = String(raw == null ? "" : raw).replace(/^\s+|\s+$/g, "");
    if (!key) return null;
    var low = key.toLowerCase();
    if (ALIAS_TO_ID[low]) key = ALIAS_TO_ID[low];
    else if (/^\d{1,2}$/.test(key)) {
      var n = parseInt(key, 10);
      if (n >= 1 && n <= 58) key = pad2(n);
    }
    if (APP_BY_ID[key]) return APP_BY_ID[key];
    var folderHit = low;
    var i;
    for (i = 0; i < APPS.length; i++) {
      if (APPS[i].folder.toLowerCase() === folderHit) return APPS[i];
    }
    for (i = 0; i < KERNEL.length; i++) {
      if (KERNEL[i].id === low) return KERNEL[i];
    }
    for (i = 0; i < DEFER_ROWS.length; i++) {
      if (DEFER_ROWS[i].id === low) return DEFER_ROWS[i];
    }
    return null;
  }

  function formatList() {
    var lines = [];
    var i;
    for (i = 0; i < APPS.length; i++) {
      var r = APPS[i];
      var aliasNote = (r.aliases && r.aliases.length) ? (" | alias " + r.aliases.join(",")) : "";
      lines.push(r.id + " [" + r.group + "] " + r.folder + " | " + r.title + " | " + r.launch + aliasNote);
    }
    for (i = 0; i < KERNEL.length; i++) {
      lines.push("KERNEL " + KERNEL[i].id + " | " + KERNEL[i].title + " | " + KERNEL[i].risk);
    }
    for (i = 0; i < DEFER_ROWS.length; i++) {
      lines.push("DEFER " + DEFER_ROWS[i].id + " | " + DEFER_ROWS[i].reason);
    }
    return lines.join("\n");
  }

  function isInsideDir(dir, file) {
    if (!isNode) return false;
    var rootDir = path.resolve(dir);
    var target = path.resolve(file);
    var rel = path.relative(rootDir, target);
    if (!rel) return true;
    if (path.isAbsolute(rel)) return false;
    var parts = rel.split(/[\\/]/);
    if (parts[0] === "..") return false;
    return true;
  }

  function namedKernelScripts() {
    if (!isNode) return [];
    var out = [];
    var i;
    for (i = 0; i < NAMED_KERNEL_REL.length; i++) {
      out.push(path.resolve(EVELYN_ROOT, NAMED_KERNEL_REL[i]));
    }
    return out;
  }

  function isNamedKernelScript(absPath) {
    var scripts = namedKernelScripts();
    var target = path.resolve(absPath);
    var i;
    for (i = 0; i < scripts.length; i++) {
      if (scripts[i] === target) return true;
    }
    return false;
  }

  function demoRel(row) {
    if (row.demoFile) return String(row.demoFile).replace(/\\/g, "/");
    return "demo/index.html";
  }

  function listExes(row) {
    if (!isNode || !row || !row.folder) return [];
    var dir = path.join(ATLANTIS_ROOT, row.folder, "native", "build");
    if (!fs.existsSync(dir)) return [];
    var names = fs.readdirSync(dir);
    var out = [];
    var i;
    for (i = 0; i < names.length; i++) {
      if (/\.exe$/i.test(names[i])) out.push(path.join(dir, names[i]));
    }
    out.sort();
    return out;
  }

  function pickExe(row) {
    var exes = listExes(row);
    if (!exes.length) return "";
    var token = row.folder.toLowerCase();
    var i;
    for (i = 0; i < exes.length; i++) {
      if (path.basename(exes[i]).toLowerCase().indexOf(token) >= 0) return exes[i];
    }
    var num = row.id;
    for (i = 0; i < exes.length; i++) {
      if (path.basename(exes[i]).toLowerCase().indexOf(num) >= 0) return exes[i];
    }
    return exes[0];
  }

  function daemonBasename(absPath) {
    var base = path.basename(String(absPath || "")).toLowerCase();
    if (base === "run_tests.mjs") return false;
    return base === "daemon.js" || base.indexOf("daemon") >= 0;
  }

  function allowedAppRel(row, rel) {
    rel = String(rel || "").replace(/\\/g, "/");
    if (rel === "test/run_tests.mjs") return true;
    if (rel === "demo/index.html") return true;
    if (rel === "index.html" && row.demoFile === "index.html") return true;
    if (rel.indexOf("native/build/") === 0 && /\.exe$/i.test(rel)) return true;
    return false;
  }

  function acceptSpawn(absPath, catalogId) {
    if (!isNode) return false;
    if (!absPath) return false;
    var row = rowById(catalogId);
    if (!row) return false;
    var target;
    try { target = path.resolve(String(absPath)); } catch (_e) { return false; }
    if (row.folder) {
      var rootDir = path.join(ATLANTIS_ROOT, row.folder);
      if (!isInsideDir(rootDir, target)) return false;
      var rel = path.relative(rootDir, target).replace(/\\/g, "/");
      if (!allowedAppRel(row, rel)) return false;
      if (row.testOnly && daemonBasename(target)) return false;
      if (rel.indexOf("native/build/") === 0) {
        var exe = pickExe(row);
        if (!exe || path.resolve(exe) !== target) return false;
      }
      if (row.id === "23" && rel !== "test/run_tests.mjs") return false;
      return true;
    }
    return isNamedKernelScript(target);
  }

  function badExtra(extra) {
    if (!extra) return "";
    if (extra.path || extra.file || extra.cwd || extra.exe || extra.command) return "rejected: arbitrary path";
    return "";
  }

  function badMode(mode) {
    var m = String(mode || "");
    if (m.indexOf("/") >= 0 || m.indexOf("\\") >= 0 || m.indexOf("..") >= 0 || m.indexOf(":") >= 0) {
      return "rejected: path in mode";
    }
    return "";
  }

  function guiNote(row) {
    if (!row || !row.guiLive) return "";
    return "Live demo needs the GUI. This CLI run is test/run_tests.mjs with no device.";
  }

  function idea23Block(kind) {
    return {
      ok: true,
      kind: "message",
      id: "23",
      ran: false,
      defer: false,
      text: "TEST ONLY. Do not start the always-on clipboard daemon from a menu click or from /app 23. " +
        (kind === "native" ? "The native exe was not started." : "The demo was not opened.")
    };
  }

  function resolveLaunch(id, mode, extra) {
    var extraErr = badExtra(extra);
    if (extraErr) return { ok: false, error: extraErr };
    var modeErr = badMode(mode);
    if (modeErr) return { ok: false, error: modeErr };
    var modeStr = String(mode || "").replace(/^\s+|\s+$/g, "").toLowerCase();
    if (modeStr === "tests") modeStr = "test";
    var row = rowById(id);
    if (!row) return { ok: false, error: "Unknown app id: " + id };
    if (row.defer) {
      return {
        ok: true,
        defer: true,
        kind: "defer",
        id: row.id,
        ran: false,
        reason: row.reason,
        text: "DEFER " + row.id + " | " + row.reason
      };
    }
    if (!row.folder || row.launch === "kernel-status") {
      var statusText = "KERNEL " + row.id + " | " + row.risk;
      return { ok: true, kind: "status", id: row.id, ran: false, defer: false, text: statusText };
    }
    if (!isNode) return { ok: false, error: "Launch runs through the GUI server on this page." };
    if (row.testOnly && modeStr && modeStr !== "test") return idea23Block(modeStr === "native" ? "native" : "demo");
    if (!modeStr) modeStr = "test";
    if (modeStr !== "test" && modeStr !== "demo" && modeStr !== "native") {
      return { ok: false, error: "Usage: /app " + row.id + " [test|demo|native]" };
    }
    var rootDir = path.join(ATLANTIS_ROOT, row.folder);
    if (modeStr === "test") {
      var testAbs = path.join(rootDir, "test", "run_tests.mjs");
      if (!fs.existsSync(testAbs)) return { ok: false, error: "Missing test/run_tests.mjs in " + row.folder };
      if (!acceptSpawn(testAbs, row.id)) return { ok: false, error: "rejected: path outside atlantis_58/" + row.folder };
      var note = guiNote(row);
      if (row.testOnly) note = (note ? note + " " : "") + "TEST ONLY. The always-on clipboard daemon was not started.";
      return {
        ok: true,
        kind: "test",
        id: row.id,
        ran: true,
        defer: false,
        command: process.execPath,
        args: [testAbs],
        cwd: rootDir,
        absPath: testAbs,
        note: note,
        text: "APP " + row.id + " test -> node " + testAbs
      };
    }
    if (modeStr === "demo") {
      if (row.noDemo) return { ok: false, error: row.folder + " has no demo page." };
      var rel = demoRel(row);
      var demoAbs = path.join(rootDir, rel);
      if (!fs.existsSync(demoAbs)) return { ok: false, error: "Demo page is not in " + row.folder + " (looked for " + rel + ")." };
      if (!acceptSpawn(demoAbs, row.id)) return { ok: false, error: "rejected: path outside atlantis_58/" + row.folder };
      return {
        ok: true,
        kind: "demo",
        id: row.id,
        ran: false,
        defer: false,
        absPath: demoAbs,
        note: guiNote(row),
        text: "DEMO " + row.id + " " + demoAbs
      };
    }
    if (process.platform !== "win32") {
      return {
        ok: true,
        kind: "message",
        id: row.id,
        ran: false,
        defer: false,
        text: "Native launch only runs on Windows. This host is " + process.platform + ". The exe was not started."
      };
    }
    var exe = pickExe(row);
    if (!exe) return { ok: false, error: "No exe under " + row.folder + "/native/build." };
    if (!acceptSpawn(exe, row.id)) return { ok: false, error: "rejected: path outside atlantis_58/" + row.folder };
    return {
      ok: true,
      kind: "native",
      id: row.id,
      ran: true,
      defer: false,
      command: exe,
      args: [],
      cwd: rootDir,
      absPath: exe,
      note: "Native self-test is native-only. The default click stays on the test suite (45s cap).",
      text: "APP " + row.id + " native -> " + exe
    };
  }

  function resolveAsset(id, rel) {
    if (!isNode) return "";
    var row = rowById(id);
    if (!row || !row.folder || row.defer) return "";
    var relNorm = String(rel || "").replace(/\\/g, "/").replace(/^\.\/+/, "");
    if (!relNorm) relNorm = row.noDemo ? "" : demoRel(row);
    if (!relNorm) return "";
    if (relNorm.indexOf("..") >= 0 || relNorm.charAt(0) === "/" || relNorm.indexOf(":") >= 0) return "";
    if (relNorm.indexOf("native/") === 0) return "";
    var underDemo = relNorm === "demo/index.html" || relNorm.indexOf("demo/") === 0 || relNorm === "index.html";
    if (!underDemo) return "";
    if (relNorm === "index.html" && row.demoFile !== "index.html") return "";
    var abs = path.resolve(ATLANTIS_ROOT, row.folder, relNorm);
    if (!isInsideDir(path.join(ATLANTIS_ROOT, row.folder), abs)) return "";
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return "";
    return abs;
  }

  function tailText(s, n) {
    s = String(s || "");
    if (s.length <= n) return s;
    return s.slice(s.length - n);
  }

  function spawnLaunch(plan, opts, cb) {
    opts = opts || {};
    if (typeof cb !== "function") cb = function () {};
    function finish(res) {
      process.nextTick(function () { cb(res); });
    }
    if (!plan || !plan.ok) {
      finish({ ok: false, error: (plan && plan.error) || "rejected", exitCode: 1 });
      return;
    }
    if (plan.defer || plan.kind === "defer") {
      finish({ ok: true, defer: true, kind: "defer", id: plan.id, text: plan.text, reason: plan.reason, exitCode: 0, ran: false });
      return;
    }
    if (plan.kind === "status" || plan.kind === "message") {
      if (plan.id === "k-dispatch") {
        probeDispatch(function (tier) {
          finish({
            ok: true,
            kind: plan.kind,
            id: plan.id,
            text: plan.text + " | tier " + tier,
            note: plan.note || "",
            exitCode: 0,
            ran: false
          });
        });
        return;
      }
      finish({ ok: true, kind: plan.kind, id: plan.id, text: plan.text, note: plan.note || "", exitCode: 0, ran: false });
      return;
    }
    if (plan.kind === "demo") {
      if (plan.absPath && !acceptSpawn(plan.absPath, plan.id)) {
        finish({ ok: false, error: "rejected: path outside atlantis_58 canonical folder or named kernel script", exitCode: 1 });
        return;
      }
      var opened = false;
      if (opts.openDemo && isNode && process.platform === "win32" && plan.absPath) {
        try {
          var opener = cp.spawn("cmd", ["/c", "start", "", plan.absPath], { detached: true, stdio: "ignore", windowsHide: true });
          opener.unref();
          opened = true;
        } catch (_eOpen) { opened = false; }
      }
      finish({
        ok: true,
        kind: "demo",
        id: plan.id,
        text: plan.text + (opened ? " (opened)" : ""),
        note: plan.note || "",
        absPath: plan.absPath,
        exitCode: 0,
        ran: false
      });
      return;
    }
    if (!plan.absPath || !plan.command || !acceptSpawn(plan.absPath, plan.id)) {
      finish({ ok: false, error: "rejected: path outside atlantis_58 canonical folder or named kernel script", exitCode: 1 });
      return;
    }
    if (plan.kind === "native" && process.platform !== "win32") {
      finish({
        ok: true,
        kind: "message",
        id: plan.id,
        ran: false,
        exitCode: 0,
        text: "Native launch only runs on Windows. This host is " + process.platform + ". The exe was not started."
      });
      return;
    }
    var timeout = opts.timeout != null ? opts.timeout : 45000;
    var t0 = Date.now();
    cp.execFile(plan.command, plan.args || [], {
      cwd: plan.cwd || path.dirname(plan.absPath),
      timeout: timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    }, function (err, stdout, stderr) {
      var combined = String(stdout || "") + (stderr ? ("\n" + String(stderr)) : "");
      var lines = combined.trim().split(/\r?\n/);
      var passLine = "";
      var li;
      for (li = lines.length - 1; li >= 0; li--) {
        if (/passed|COMPLETE|TOTAL:|PASS|FAIL/i.test(lines[li])) { passLine = lines[li]; break; }
      }
      if (!passLine) passLine = lines[lines.length - 1] || "";
      cb({
        ok: !err,
        kind: plan.kind,
        id: plan.id,
        text: plan.text,
        note: plan.note || "",
        summary: String(passLine || "").replace(/^\s+|\s+$/g, ""),
        output: tailText(combined, opts.tail || 4000),
        absPath: plan.absPath,
        exitCode: err ? (typeof err.code === "number" ? err.code : 1) : 0,
        timedOut: !!(err && err.killed),
        wallMs: Date.now() - t0,
        ran: true
      });
    });
  }

  /* Item 11. Records a tier string or "unavailable". Does not throw. Does not replace _matvec. */
  function probeDispatch(cb) {
    if (typeof cb !== "function") cb = function () {};
    if (!isNode) { cb("unavailable"); return; }
    var Hub = null;
    try { Hub = require("./evelyn_trinity_hub.js"); } catch (eHub) { cb("unavailable"); return; }
    if (!Hub || typeof Hub.probeModule0 !== "function") { cb("unavailable"); return; }
    var finished = false;
    function done(tier) {
      if (finished) return;
      finished = true;
      if (tier == null || tier === "") tier = "unavailable";
      cb(String(tier));
    }
    var timer = setTimeout(function () { done("unavailable"); }, 8000);
    try {
      var ret = Hub.probeModule0();
      if (ret && typeof ret.then === "function") {
        ret.then(function (tier) { clearTimeout(timer); done(tier); }, function () { clearTimeout(timer); done("unavailable"); });
        return;
      }
      clearTimeout(timer);
      done(ret);
    } catch (eProbe) {
      clearTimeout(timer);
      done("unavailable");
    }
  }

  var API = {
    GROUPS: GROUPS,
    apps: function () { return APPS; },
    kernelRows: function () { return KERNEL; },
    deferRows: function () { return DEFER_ROWS; },
    aliases: function () { return ALIAS_TO_ID; },
    rowById: rowById,
    formatList: formatList,
    resolveLaunch: resolveLaunch,
    acceptSpawn: acceptSpawn,
    resolveAsset: resolveAsset,
    spawnLaunch: spawnLaunch,
    namedKernelScripts: namedKernelScripts,
    atlantisRoot: function () { return ATLANTIS_ROOT; },
    evelynRoot: function () { return EVELYN_ROOT; },
    probeDispatch: probeDispatch,
  };

  if (isNode) module.exports = API;
  if (root) root.EvelynAppCatalog = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
