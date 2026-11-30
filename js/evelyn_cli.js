/* evelyn_cli.js - Evelyn in a terminal.
   node evelyn_cli.js [--bin TINY.BIN] [--lib book.txt] [--data folder]
   Local LLM flags (optional):
     --llm <url>                 e.g. http://127.0.0.1:1234 or http://127.0.0.1:8080
     --llm-preset <name>         llama.cpp | lmstudio | ollama | atomic-engine | atomic-cuda
     --metrics                   print GET /metrics gauges from the local llama-server / Atomic Engine
     --llm-model <id>            model id listed by server
     --backend <name>            inkling | qwen | nemotron | muse
     --effort <value>            low | medium | high | 0.0..0.99
     --stream                    use SSE streaming driver with live loop-cut & thinking-budget guard
     --max-reason <chars>        abort thinking if no answer after N chars (default 10000 with --stream)
     --effort-data <results.json> fit EffortModel from past benchmark/run rows on startup
     --no-notes                  disable library notes for the LLM
     --no-skills                 disable modular skills for code tasks
     --skill <SKILL.md>          add a skill file (repeatable)
     --pack <manifest.json> --tier potato|standard|workstation
     --ctx-mode auto|manual          --max-ctx 300000|1000000|1m
     --exec / --code-exec        enable local code execution tool in /agent loop
     --exec-timeout <ms>         timeout per code execution (default 10000)
     --exec-cwd <dir>            working directory for local code execution
     --exec-allow <langs>        comma-separated allowed languages (e.g. js,python)
     --quartet <name>            evelyn | kaizo | candor | phillips (KaizOS Sovereign Quartet persona)
     --ask / -c <query>          run a single command/question immediately and exit (one-shot CLI mode)
     --pipe / -p                 append piped stdin text to --ask / trailing CLI query
   Commands: /mode R|A|D|M  /adv  /code <lines;...>  /run <lang> <code>  /runtimes  /exec [on|off|q]  /omnilink [scan|vape|presets]  /synth [file|library]  /fleet [status|massive|others|full]  /gui [port]  /app [list|<id> [test|demo|native]]  /kaizos [status|keyboard|gpu|install]  /profile  /llm  /agent <q>  /write <task>  /holes <file>  /ctx <auto|300k|1m>  /learn [kids|teens|adults]  /effort  /ring <q>  /bins  /metrics  /quit */
"use strict";
var fs = require("fs");
var path = require("path");
var cp = require("child_process");
var readline = require("readline");
var E = require("./evelyn_core.js");
var S = require("./evelyn_stream.js");
var LockRing = require("./evelyn_lock_ring.js");
var KaizosShell = null;
try { KaizosShell = require("./evelyn_kaizos_shell.js"); } catch (eKzCli) { KaizosShell = null; }
var CodeExec = null;
try { CodeExec = require("./evelyn_code_exec.js"); } catch (eCeCli) { CodeExec = null; }
var OmniLink = null;
try { OmniLink = require("./evelyn_omnilink_bridge.js"); } catch (eOmCli) { OmniLink = null; }
var omniHost = OmniLink ? new OmniLink.OmniLinkHost() : null;
var SynthData = null;
try { SynthData = require("./evelyn_synth_data.js"); } catch (eSdCli) { SynthData = null; }
var MultiDevice = null;
try { MultiDevice = require("./evelyn_multi_device_agent.js"); } catch (eMdCli) { MultiDevice = null; }
var AppCat = null;
try { AppCat = require("./evelyn_app_catalog.js"); } catch (eAppCli) { AppCat = null; }
var fleetAgent = null;
function getFleetAgent() {
  if (fleetAgent || !MultiDevice) return fleetAgent;
  var httpPeers = [];
  if (llm && llm.url) httpPeers.push({ id: llm.model || "gpu_http_llm", role: llm.backend || "gpu_external_llm", url: llm.url, model: llm.model });
  fleetAgent = MultiDevice.createFromLocalModelsDir(path.resolve(__dirname, "..", "models"), { gpuHttpModels: httpPeers });
  return fleetAgent;
}

var args = process.argv.slice(2), dataDir = "evelyn_data", binFile = null, libFiles = [];
var llmOpts = { notes: true, skills: true, skillMarkdown: [] }, wantLlm = false;
var packFile = null, tier = "standard", backendName = null, effortDataFile = null;
var wantMetrics = false, ctxMode = "auto", maxCtx = 0;
var execOpts = {}, execEnabled = false;
var quartetName = null, oneShotQuery = null, readPipeStdin = false, trailingWords = [];

for (var i = 0; i < args.length; i++) {
  if (args[i] === "--bin" && args[i + 1]) binFile = args[++i];
  else if (args[i] === "--lib" && args[i + 1]) libFiles.push(args[++i]);
  else if (args[i] === "--data" && args[i + 1]) dataDir = args[++i];
  else if (args[i] === "--llm" && args[i + 1]) { llmOpts.url = args[++i]; wantLlm = true; }
  else if (args[i] === "--llm-preset" && args[i + 1]) { llmOpts.preset = args[++i]; wantLlm = true; }
  else if (args[i] === "--metal" || args[i] === "--bare-metal") { llmOpts.preset = "evelyn-metal"; wantLlm = true; }
  else if (args[i] === "--roy3" && args[i + 1]) { llmOpts.roy3Path = args[++i]; llmOpts.preset = llmOpts.preset || "evelyn-metal"; wantLlm = true; }
  else if (args[i] === "--llm-model" && args[i + 1]) { llmOpts.model = args[++i]; wantLlm = true; }
  else if (args[i] === "--backend" && args[i + 1]) { llmOpts.backend = backendName = args[++i]; wantLlm = true; }
  else if (args[i] === "--effort" && args[i + 1]) { var ev = args[++i]; llmOpts.effort = isNaN(Number(ev)) ? ev : Number(ev); wantLlm = true; }
  else if (args[i] === "--stream") { llmOpts.useDriver = true; wantLlm = true; }
  else if (args[i] === "--max-reason" && args[i + 1]) { llmOpts.maxReasoningChars = Number(args[++i]) || 10000; llmOpts.useDriver = true; wantLlm = true; }
  else if (args[i] === "--effort-data" && args[i + 1]) { effortDataFile = args[++i]; wantLlm = true; }
  else if (args[i] === "--metrics") { wantMetrics = true; wantLlm = true; }
  else if (args[i] === "--no-notes") llmOpts.notes = false;
  else if (args[i] === "--no-skills") llmOpts.skills = false;
  else if (args[i] === "--skill" && args[i + 1]) llmOpts.skillMarkdown.push(fs.readFileSync(args[++i], "utf8"));
  else if (args[i] === "--pack" && args[i + 1]) packFile = args[++i];
  else if (args[i] === "--tier" && args[i + 1]) tier = args[++i];
  else if (args[i] === "--ctx-mode" && args[i + 1]) ctxMode = args[++i];
  else if (args[i] === "--max-ctx" && args[i + 1]) maxCtx = args[++i];
  else if (args[i] === "--exec" || args[i] === "--code-exec") execEnabled = true;
  else if (args[i] === "--exec-timeout" && args[i + 1]) execOpts.timeoutMs = Number(args[++i]) || 10000;
  else if (args[i] === "--exec-cwd" && args[i + 1]) execOpts.cwd = args[++i];
  else if (args[i] === "--exec-allow" && args[i + 1]) execOpts.allowedLanguages = args[++i].split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  else if (args[i] === "--quartet" && args[i + 1]) quartetName = args[++i];
  else if ((args[i] === "--ask" || args[i] === "-c") && args[i + 1] !== undefined) oneShotQuery = args[++i];
  else if (args[i] === "--pipe" || args[i] === "-p") readPipeStdin = true;
  else if (args[i] === "--") { trailingWords = trailingWords.concat(args.slice(i + 1)); break; }
  else if (args[i].charAt(0) !== "-" || args[i].charAt(0) === "/") trailingWords.push(args[i]);
}
if (oneShotQuery === null && trailingWords.length) {
  if (trailingWords.length === 1 && /\.(bin|roy3)$/i.test(trailingWords[0]) && fs.existsSync(trailingWords[0]) && !binFile) {
    binFile = trailingWords[0];
  } else if (trailingWords.length === 1 && /\.txt$/i.test(trailingWords[0]) && fs.existsSync(trailingWords[0])) {
    libFiles.push(trailingWords[0]);
  } else {
    oneShotQuery = trailingWords.join(" ");
  }
}
if (readPipeStdin) {
  try {
    var piped = fs.readFileSync(0, "utf8").trim();
    if (piped) oneShotQuery = (oneShotQuery ? (oneShotQuery + "\n" + piped) : piped);
  } catch (_ePipe) {}
}
var isOneShot = (oneShotQuery !== null);
var activeQuartet = (KaizosShell && quartetName) ? KaizosShell.getQuartetProfile(quartetName) : null;
var execRunner = CodeExec ? new CodeExec.CodeExecRunner(execOpts) : null;
if (execEnabled && execRunner) llmOpts.codeExec = execRunner;
E.Storage.useDirectory(dataDir);

var lib = new E.LibraryStore();
if (!lib.load()) { lib.loadStarterPack(); lib.save(); }
var pm = new E.ProfileManager();
pm.load();
var model = new E.Tiny2Model();
if (binFile) {
  var b = fs.readFileSync(binFile);
  if (b.length >= 24 && b.slice(0, 4).toString("ascii") === "ROY3") {
    var Roy3Cli = require("./evelyn_roy3.js");
    model = new Roy3Cli.Roy3Model();
    var roy3Info = model.loadFromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    if (!isOneShot) console.log("Loaded ROY3:", JSON.stringify(roy3Info));
    if (!wantLlm && !isOneShot) { llmOpts.roy3Path = binFile; llmOpts.preset = "evelyn-metal"; wantLlm = true; }
  } else {
    var tny2Info = model.loadFromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    if (!isOneShot) console.log("Loaded TNY2:", JSON.stringify(tny2Info));
  }
}

var registry = null;
if (packFile) {
  var Reg = require("./evelyn_registry.js");
  var packDir = require("path").dirname(require("path").resolve(packFile));
  registry = new Reg.BinRegistry({ tier: tier, baseDir: packDir });
  registry.loadManifest(JSON.parse(fs.readFileSync(packFile, "utf8")));
  if (!binFile) {
    var tut = registry.getModel("tutor", backendName || "*");
    if (tut) { model = tut.model; console.log("Pack: tutor '" + tut.meta.id + "' loaded for tier " + tier); }
    else console.log("Pack: no tutor .bin for tier " + tier + " (the built-in library answers)");
  }
}
libFiles.forEach(function (f) { console.log("Imported chunks from " + f + ":", lib.ingestPlainText(fs.readFileSync(f, "utf8"), f)); });

var tutor = new E.SwarmTutor(lib, pm, model);
var llm = null;
if (wantLlm) {
  var LLM = require("./evelyn_llm.js");
  llmOpts.lib = lib; llmOpts.pm = pm;
  llm = LLM.create(llmOpts);
  if (effortDataFile) {
    var rawJson = JSON.parse(fs.readFileSync(effortDataFile, "utf8"));
    var srcRows = Array.isArray(rawJson) ? rawJson : (rawJson.results || []);
    var rows = [];
    for (var ri = 0; ri < srcRows.length; ri++) {
      var r0 = srcRows[ri];
      if (!r0.efforts || !r0.efforts.length) continue;
      rows.push({
        hits: r0.hits || 0, topScore: r0.hits ? 6 : 0, relGap: r0.hits ? 0.3 : 0,
        promptChars: 600, hasCodeWords: r0.kind === "code" ? 1 : 0,
        effort: r0.efforts[0], ok: !!r0.firstDraftOk, tokens: r0.tokens || 0
      });
    }
    var fitRes = llm.trainEffort(rows);
    console.log("EffortModel:", fitRes ? (fitRes.fitted ? fitRes.reason : "default (" + fitRes.reason + ")") : "unavailable");
  }
  console.log("Language model: " + llm.url + " | model " + llm.model + " | backend " + llm.backend +
    " | stream " + (llm.useDriver ? "on" : "off") + " | notes " + (llm.notes ? "on" : "off") + " | skills " + (llm.skills ? "on" : "off"));
  if (wantMetrics) {
    var DrvCli = require("./evelyn_gguf_driver.js");
    var u = require("url").parse(llm.url);
    var drvM = new DrvCli.EvelynInklingDriver({ host: u.hostname || "127.0.0.1", port: Number(u.port) || 8080 });
    drvM.readEngineMetrics(function (err, m) {
      if (err) console.log("/metrics: " + err.message);
      else console.log("/metrics: " + JSON.stringify({
        budget_applied_bytes: m.budget_applied_bytes, budget_used_bytes: m.budget_used_bytes,
        budget_high_water_bytes: m.budget_high_water_bytes, expert_logical_read_bytes: m.expert_logical_read_bytes,
        expert_cache_misses: m.expert_cache_misses, policy_mode: m.policy_mode, pressure_level: m.pressure_level
      }));
    });
  }
}

/* Lazy Rotating Lock pipeline over the current library */
var ring = null;
function getRing() {
  if (ring) return ring;
  var recs = [], k, rec;
  for (k = 0; k < lib.records.length; k++) {
    rec = lib.readRecord(lib.records[k]);
    recs.push({ shelf: rec.cat || "library", topic: rec.topic, fullText: rec.fact + (rec.ex ? " " + rec.ex : "") });
  }
  var st = new S.OffsetShelfStore();
  st.buildFromRecords(recs);
  ring = new LockRing.LockRingPipeline(st);
  return ring;
}

var adv = new E.AdventureEngine(pm, lib);
var inAdv = false;
var Elastic = null;
try { Elastic = require("./evelyn_elastic_ctx.js"); } catch (eCtx) { Elastic = null; }
var ctxCtl = Elastic ? new Elastic.ElasticContextController({ mode: ctxMode, maxCtx: maxCtx || undefined }) : null;
if (ctxCtl && maxCtx) ctxCtl.set(String(maxCtx));
if (ctxCtl && model && model.loaded) ctxCtl.applyToModel(model);

var rl = null;
var queue = [], busy = false, closing = false;
function closeAllAndExit(code) {
  if (llm && llm.close) llm.close();
  if (fleetAgent) fleetAgent.close();
  if (ring) ring.close();
  pm.save();
  process.exit(code || 0);
}
function prompt() { if (rl && !closing && !isOneShot) rl.prompt(); }
function pump() {
  if (busy) return;
  if (!queue.length) {
    if (closing) closeAllAndExit(0);
    return;
  }
  busy = true;
  handle(queue.shift(), function () { busy = false; pump(); });
}

if (!isOneShot) {
  var bannerTitle = activeQuartet && activeQuartet.canonicalName !== "Evelyn"
    ? ("EVELYN / " + activeQuartet.canonicalName + " (JavaScript)")
    : "EVELYN (JavaScript)";
  console.log(bannerTitle + " | learner: " + pm.profile.name + " | mode " + pm.profile.mode + " | xp " + pm.profile.xp + " | library entries: " + lib.stats().entries);
  console.log("Commands: /mode R|A|D|M  /adv  /code <lines;...>  /run <lang> <code>  /runtimes  /exec [on|off|q]  /omnilink [scan|vape|presets]  /synth [file|library]  /fleet [status|massive|others|full]  /gui [port]  /app [list|<id> [test|demo|native]]  /kaizos [status|keyboard|gpu|install]  /profile  /ring <q>  /llm  /agent <q>  /write <task>  /holes <file>  /ctx  /learn  /effort  /metrics  /quit");
  if (ctxCtl) console.log("Context:", ctxCtl.plan.mode, ctxCtl.plan.ctx, ctxCtl.plan.spill ? "(spill)" : "");
  rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  rl.on("line", function (line) { queue.push(line); pump(); });
  rl.on("close", function () { closing = true; if (!busy) pump(); });
}

function handle(line, finish) {
  var s = line.trim();
  if (s === "/quit") { queue.length = 0; rl.close(); finish(); return; }
  if (s.indexOf("/mode ") === 0) console.log("Mode ->", pm.setMode(s.slice(6)));
  else if (s === "/adv") { inAdv = !inAdv; console.log(inAdv ? adv.look() : "Back to the tutor."); }
  else if (s === "/profile") console.log(pm.toCfg());
  else if (s.indexOf("/ring ") === 0) {
    var t0 = Date.now();
    getRing().tick(s.slice(6), { topK: 2, contextText: pm.profile.mode }, function (err, r) {
      if (err) console.log("Ring error:", err.message);
      else {
        console.log("LockWord:", r.lockWord.hex, "| multicore:", r.stats.multicore, "| ms:", Date.now() - t0);
        for (var j = 0; j < r.hits.length; j++) {
          console.log("  [" + r.hits[j].shelf + "#" + r.hits[j].id + " | core=" + r.hits[j].verifiedOnCore + "] " + r.hits[j].topic + ": " + r.hits[j].fullText);
        }
      }
      prompt(); finish();
    });
    return;
  }
  else if (s === "/effort") {
    if (!llm || !llm.effortModel) console.log("No EffortModel active (pass --effort-data results.json).");
    else console.log(JSON.stringify(llm.effortModel.toJSON()));
  }
  else if (s === "/metrics") {
    if (!llm) console.log("No language model set. Start with --llm or --llm-preset.");
    else {
      var DrvM = require("./evelyn_gguf_driver.js");
      var uM = require("url").parse(llm.url);
      var dM = new DrvM.EvelynInklingDriver({ host: uM.hostname || "127.0.0.1", port: Number(uM.port) || 8080 });
      dM.readEngineMetrics(function (err, m) {
        if (err) console.log("/metrics: " + err.message);
        else console.log(JSON.stringify(m, null, 2));
        prompt(); finish();
      });
      return;
    }
  }
  else if (s === "/llm" || s.indexOf("/agent ") === 0 || s.indexOf("/write ") === 0 || s.indexOf("/holes ") === 0 || s === "/bins") {
    if (s === "/bins") {
      if (!registry) console.log("No pack loaded (start with --pack manifest.json --tier standard).");
      else ["tutor", "expander", "router", "critic"].forEach(function (role) { var e = registry.resolve(role, backendName || "*"); console.log(role + ": " + (e ? e.id + " (" + e.file + ", from tier " + (e.minTier || "potato") + ")" : "none; the fallback is used")); });
    } else if (!llm) console.log("No language model set. Start with --llm http://127.0.0.1:1234 (or --llm-preset lmstudio|llama.cpp|ollama|atomic-engine|atomic-cuda).");
    else {
      var back = function () { prompt(); finish(); };
      if (s === "/llm") llm.test(function (err, r) {
        console.log(err ? "Not reachable: " + err.message : "Reachable: " + r.url + " lists " + r.models.length + " model(s)" + (r.hasModel ? "; '" + llm.model + "' is one of them" : "; '" + llm.model + "' is NOT in the list (use --llm-model <id>). First: " + r.models.slice(0, 5).join(", ")));
        back();
      });
      else if (s.indexOf("/agent ") === 0) llm.ask(s.slice(7), function (err, r) {
        if (err) console.log("Error: " + err.message);
        else {
          var execTag = (r.executions && r.executions.length) ? (" | exec: " + r.executions.length + " run(s)") : "";
          console.log(r.answer + "\n[" + r.path + (r.verified ? ", checked" : ", not checked") + execTag + "]");
        }
        back();
      });
      else if (s.indexOf("/holes ") === 0) {
        var holePath = s.slice(7).trim();
        var fsH = require("fs");
        if (!fsH.existsSync(holePath)) { console.log("No file: " + holePath); back(); return; }
        llm.fillHoles(fsH.readFileSync(holePath, "utf8"), { bestOfN: 4 }, function (err, r) {
          if (err) console.log("Error: " + err.message);
          else console.log((r.code || "") + "\n[holes " + (r.report || []).map(function (h) { return h.name + ":" + (h.ok ? "ok" : "fail"); }).join(", ") + "]");
          back();
        });
        return;
      }
      else llm.write(s.slice(7), function (err, r) {
        if (err) console.log("Error: " + err.message);
        else console.log((r.code || "(no code came back)") + "\n[" + (r.ok ? "the checker passed it" : "the checker did NOT pass it: " + ((r.history[r.history.length - 1] || {}).errors || []).join("; ")) + " | " + r.calls + " call(s)" + (r.activeSkills.length ? " | skills: " + r.activeSkills.join(", ") : "") + " | run it in a sandbox before you trust it]");
        back();
      });
      return;
    }
  }
  else if (s === "/ctx" || s.indexOf("/ctx ") === 0) {
    if (!ctxCtl) console.log("Elastic context is not loaded.");
    else {
      var spec = s === "/ctx" ? "auto" : s.slice(5).trim();
      var plan = ctxCtl.set(spec || "auto");
      if (model && model.loaded) plan = ctxCtl.applyToModel(model);
      console.log("Context " + plan.mode + " -> " + plan.ctx + " tokens" + (plan.spill ? " (cold pages spill)" : ""));
    }
  }
  else if (s === "/learn" || s.indexOf("/learn ") === 0) {
    var Lessons = null;
    try { Lessons = require("./evelyn_lessons_data.js"); } catch (eLes) { Lessons = null; }
    var who = s === "/learn" ? "kids" : s.slice(7).trim();
    if (!Lessons) console.log("Lessons are not loaded.");
    else console.log(Lessons.explain(who, "how to run Evelyn"));
  }
  else if (s === "/runtimes") {
    if (!execRunner) console.log("Code execution module is not loaded.");
    else {
      var rts = execRunner.detectRuntimes(false), rk;
      for (rk in rts) {
        if (!Object.prototype.hasOwnProperty.call(rts, rk)) continue;
        console.log("  " + rk + ": " + (rts[rk].available ? ("OK (" + rts[rk].version + ")") : ("unavailable (" + (rts[rk].reason || "not found") + ")")));
      }
    }
  }
  else if (s === "/omnilink" || s.indexOf("/omnilink ") === 0) {
    if (!omniHost) console.log("OmniLink bridge module is not loaded.");
    else {
      var omArg = s === "/omnilink" ? "scan" : s.slice(10).trim();
      if (omArg === "scan") {
        var caps = omniHost.scanHostTransports();
        console.log("OmniLink Host Transports (" + caps.runtime + "): " + caps.summaryList.join(", "));
      } else if (omArg === "vape") {
        var conn = omniHost.connectAndProbe({ id: "cli_vape_py32", name: "Salvaged Screen Vape (PY32 + W25Q64)", transport: "serial", connector: "usb_c", swdDpidr: "0x0bc11477", jedecFlashId: "ef4017", cellVolts: 3.85 });
        var fl = omniHost.reprogramDevice(conn.profile.id, "vape_solar_agri_sensor");
        console.log("Probed " + conn.profile.comprehensionCode + " | Flash ok=" + fl.ok + " | HeaterKill=" + fl.heaterMosfetKilledAtBoot + " | CRC32=0x" + fl.verifiedReadbackCrc32.toString(16));
      } else if (omArg === "sanitize") {
        var pop = omniHost.createBackupWarningPopupState(true);
        omniHost.confirmBackupWarningPopup(pop);
        var infConn = omniHost.connectAndProbe({ id: "cli_inf_vape", name: "Infected Vape", transport: "usb", connector: "usb_c", swdDpidr: "0x0bc11477", uartBanner: "BOOTKIT_HOOK GUI+R powershell -enc AAA", cellVolts: 3.85 });
        var san = omniHost.scanAndSanitizeIfCompromised(infConn.profile.id, pop, "vape_solar_agri_sensor");
        console.log("Sanitized threats=" + san.scan.threatCount + " | Wiped=" + san.wipedAndReflashed + " | CleanROM=" + san.sanitization.installedCleanRom);
      } else {
        console.log("Personalities: " + Object.keys(OmniLink.SALVAGE_PERSONALITIES).join(", "));
      }
    }
  }
  else if (s === "/exec" || s.indexOf("/exec ") === 0) {
    var exArg = s === "/exec" ? "" : s.slice(6).trim();
    if (!exArg) {
      console.log("Agent code execution: " + (execEnabled ? "on" : "off") + (execRunner ? " | timeout " + execRunner.timeoutMs + " ms | allowed: " + execRunner.allowedLanguages.join(", ") : ""));
    } else if (exArg === "on" || exArg === "off") {
      execEnabled = (exArg === "on");
      if (llm) {
        llm.codeExecEnabled = execEnabled;
        if (execEnabled && execRunner) llm.codeExec = execRunner;
      }
      console.log("Agent code execution -> " + (execEnabled ? "on" : "off"));
    } else if (!llm) {
      console.log("No language model set. Start with --llm http://127.0.0.1:1234 (or use /run <lang> <code> directly).");
    } else if (!execRunner) {
      console.log("Code execution module is not loaded.");
    } else {
      llm.ask(exArg, { codeExec: execRunner }, function (errEx, rEx) {
        if (errEx) console.log("Error: " + errEx.message);
        else {
          var nRuns = (rEx.executions && rEx.executions.length) || 0;
          console.log(rEx.answer + "\n[" + rEx.path + (rEx.verified ? ", checked" : ", not checked") + (nRuns ? " | exec: " + nRuns + " run(s)" : "") + "]");
        }
        prompt(); finish();
      });
      return;
    }
  }
  else if (s.indexOf("/run ") === 0) {
    if (!execRunner) { console.log("Code execution module is not loaded."); }
    else {
      var rawRun = s.slice(5).trim();
      var sp = rawRun.indexOf(" ");
      var firstTok = sp > 0 ? rawRun.slice(0, sp) : rawRun;
      var restCode = sp > 0 ? rawRun.slice(sp + 1) : "";
      var normLang = CodeExec.normalizeLanguage(firstTok);
      var reqObj;
      if (normLang && restCode) {
        reqObj = { language: normLang, code: restCode };
      } else if (fs.existsSync(firstTok) && CodeExec.languageFromPath(firstTok)) {
        reqObj = { file: firstTok, args: restCode ? restCode.split(/\s+/).filter(Boolean) : [] };
      } else if (normLang && !restCode) {
        console.log("Usage: /run <js|python|powershell|cmd|bash> <code>  OR  /run <script-file>");
        prompt(); finish(); return;
      } else {
        reqObj = { language: "javascript", code: rawRun };
      }
      execRunner.run(reqObj, function (errR, resR) {
        if (errR) console.log("Error: " + errR.message);
        else {
          if (resR.stdout) console.log(resR.stdout.replace(/\r?\n$/, ""));
          if (resR.stderr) console.log("[stderr]\n" + resR.stderr.replace(/\r?\n$/, ""));
          console.log("[run:" + resR.language + " | ok=" + resR.ok + " | exit=" + resR.exitCode + (resR.timedOut ? " | TIMED OUT" : "") + " | " + resR.durationMs + " ms]" + (!resR.ok && resR.error ? " " + resR.error : ""));
        }
        prompt(); finish();
      });
      return;
    }
  }
  else if (s === "/synth" || s.indexOf("/synth ") === 0) {
    if (!SynthData) console.log("Synthetic data module is not loaded.");
    else {
      var synRaw = s === "/synth" ? "library" : s.slice(7).trim();
      var synParts = synRaw.split(/\s+/).filter(Boolean);
      var synSeedSpec = "library", synCount = 24, synFeat = "auto", synGpu = "cpu", synOut = null, synTrain = null;
      for (var si = 0; si < synParts.length; si++) {
        if (synParts[si] === "--count" && synParts[si + 1]) synCount = Number(synParts[++si]) || 24;
        else if (synParts[si] === "--features" && synParts[si + 1]) synFeat = synParts[++si];
        else if (synParts[si] === "--gpu" && synParts[si + 1]) synGpu = synParts[++si];
        else if (synParts[si] === "--out" && synParts[si + 1]) synOut = synParts[++si];
        else if (synParts[si] === "--train" && synParts[si + 1]) synTrain = synParts[++si];
        else if (synParts[si].indexOf("--") !== 0 && synSeedSpec === "library") synSeedSpec = synParts[si];
      }
      var seedPayload = "";
      if (synSeedSpec === "library") {
        var libPairs = [], li;
        for (li = 0; li < Math.min(lib.records.length, 32); li++) {
          var lrec = lib.readRecord(lib.records[li]);
          libPairs.push({ prompt: "Explain " + lrec.topic + ":", target: lrec.fact + (lrec.ex ? " " + lrec.ex : "") });
        }
        seedPayload = libPairs.map(function (r0) { return JSON.stringify(r0); }).join("\n");
      } else if (fs.existsSync(synSeedSpec)) {
        seedPayload = fs.readFileSync(synSeedSpec, "utf8");
      } else {
        seedPayload = synSeedSpec;
      }

      if (synGpu === "own" || synGpu === "stronger" || synGpu === "dual" || synGpu === "cloud-bundle") {
        var tmpOut = synOut || path.join(dataDir, "synth_forge");
        fs.mkdirSync(tmpOut, { recursive: true });
        var tmpSeedFile = path.join(tmpOut, "_cli_seed.jsonl");
        fs.writeFileSync(tmpSeedFile, seedPayload, "utf8");
        var pyScript = path.resolve(__dirname, "..", "tools", "synth_data_gpu.py");
        var pyArgs = [pyScript, "--seed-file", tmpSeedFile, "--out-dir", tmpOut, "--count", String(synCount), "--features", synFeat, "--gpu", synGpu];
        if (!synTrain && synGpu !== "cloud-bundle") pyArgs.push("--mode", "scratch");
        else if (synTrain) pyArgs.push("--out-model", synTrain);
        var pyRun = cp.spawnSync("python", pyArgs, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        if (pyRun.status !== 0) console.log("GPU synth error:\n" + (pyRun.stderr || pyRun.stdout || "").slice(-1200));
        else console.log("GPU synth finished (" + synGpu + ") -> " + tmpOut + (synTrain ? " | model: " + synTrain : ""));
      } else {
        var synRes = SynthData.generateSyntheticDataset(seedPayload, { count: synCount, features: synFeat });
        var gpuPlan = SynthData.planGpuTraining(synRes, { gpuTier: "own_gpu" });
        if (synOut) {
          SynthData.buildStrongerGpuBundle(synRes, { outDir: synOut, gpuTier: "stronger_local_gpu" });
        }
        console.log("Synthesized " + synRes.syntheticRows.length + " verified pairs from " +
          (synRes.profile.seedPairCount + synRes.profile.seedTabularCount) + " seed item(s) | features: " +
          Object.keys(synRes.stats.byFeature).join(", ") + " | Own-GPU est: " + gpuPlan.estimatedSeconds + "s" +
          (synOut ? " | saved bundle: " + synOut : ""));
        if (synTrain) {
          var isLora = /\.tlora$/i.test(synTrain);
          var trOut = SynthData.trainOnOwnDevice(synRes, { mode: isLora ? "tlora" : "roy3", epochs: 10 });
          fs.mkdirSync(path.dirname(path.resolve(synTrain)), { recursive: true });
          fs.writeFileSync(synTrain, Buffer.from(trOut.binary));
          console.log("Trained " + trOut.format.toUpperCase() + " on CPU (" + trOut.binary.length + " bytes, loss " +
            trOut.initialLoss.toFixed(3) + " -> " + trOut.finalLoss.toFixed(3) + ") -> " + synTrain);
        }
      }
    }
  }
  else if (s === "/app" || s.indexOf("/app ") === 0) {
    if (!AppCat) {
      console.log("App catalog is not loaded.");
    } else {
      var aRaw = s === "/app" ? "list" : s.slice(5).replace(/^\s+|\s+$/g, "");
      if (!aRaw || aRaw === "list") {
        console.log(AppCat.formatList());
      } else {
        var aParts = aRaw.split(/\s+/);
        var aId = aParts[0];
        var aMode = aParts.length > 1 ? aParts[1] : "";
        var aPlan = AppCat.resolveLaunch(aId, aMode);
        if (!aPlan.ok) {
          console.log(aPlan.error || "rejected");
        } else if (aPlan.absPath && !AppCat.acceptSpawn(aPlan.absPath, aPlan.id)) {
          console.log("rejected: path outside atlantis_58 canonical folder or named kernel script");
        } else {
          AppCat.spawnLaunch(aPlan, { timeout: 45000, openDemo: true }, function (aRes) {
            if (aRes.text) console.log(aRes.text);
            if (aRes.note) console.log(aRes.note);
            if (aRes.output) console.log(aRes.output);
            if (aRes.error) console.log(aRes.error);
            finish();
          });
          return;
        }
      }
    }
  }
  else if (s === "/gui" || s.indexOf("/gui ") === 0) {
    var gPort = s === "/gui" ? "8787" : (s.slice(5).trim() || "8787");
    var guiSrv = path.resolve(__dirname, "..", "tools", "evelyn_gui_server.js");
    var childGui = cp.spawn(process.execPath, [guiSrv, "--port", gPort, "--open"], { detached: true, stdio: "ignore" });
    childGui.unref();
    console.log("Launched Evelyn Matrix Chat & System Resources GUI -> http://127.0.0.1:" + gPort + "/js/evelyn_matrix_gui.html");
  }
  else if (s === "/kaizos" || s.indexOf("/kaizos ") === 0) {
    if (!KaizosShell) {
      console.log("KaizOS shell module is not loaded.");
    } else {
      var kzRaw = s === "/kaizos" ? "status" : s.slice(8).trim();
      if (kzRaw === "status") {
        console.log(JSON.stringify(KaizosShell.statusSummary(), null, 2));
      } else if (kzRaw === "keyboard") {
        var tEnv = KaizosShell.detectTermuxEnv();
        var propsText = KaizosShell.buildTermuxProperties();
        if (tEnv.isTermux) {
          var tDir = path.join(tEnv.home, ".termux");
          fs.mkdirSync(tDir, { recursive: true });
          var tPropPath = path.join(tDir, "termux.properties");
          fs.writeFileSync(tPropPath, propsText, "utf8");
          try { cp.spawnSync("termux-reload-settings", [], { stdio: "ignore", timeout: 2000 }); } catch (_eTrs) {}
          console.log("Installed KaizOS touch Extra Keys bar -> " + tPropPath + " (reloaded Termux keyboard)");
        } else {
          console.log(propsText.trim());
        }
      } else if (kzRaw === "gpu") {
        var gInfo = KaizosShell.detectAndroidGpuStack();
        console.log(JSON.stringify(gInfo, null, 2));
      } else if (kzRaw.indexOf("install") === 0) {
        var kzDir = kzRaw.slice(7).trim() || path.join(dataDir, "kaizos_kit");
        var inst = KaizosShell.installKaizosKit(kzDir, { evelynRoot: path.resolve(__dirname, "..") });
        console.log("Installed KaizOS shell + touch-keyboard kit (" + inst.files.length + " files, " + inst.totalBytes + " bytes) -> " + inst.targetDir);
      } else {
        console.log("Usage: /kaizos [status|keyboard|gpu|install <dir>]");
      }
    }
  }
  else if (s === "/fleet" || s.indexOf("/fleet ") === 0) {
    if (!MultiDevice) {
      console.log("Multi-device fleet module is not loaded.");
    } else {
      var fa = getFleetAgent();
      var fRaw = s === "/fleet" ? "status" : s.slice(7).trim();
      if (fRaw === "status") {
        console.log(JSON.stringify(fa.status(), null, 2));
      } else if (fRaw.indexOf("massive ") === 0) {
        var mRest = fRaw.slice(8).trim();
        var mSp = mRest.indexOf(" ");
        var mCnt = mSp > 0 ? (parseInt(mRest.slice(0, mSp), 10) || 8) : 8;
        var mPrompt = mSp > 0 ? mRest.slice(mSp + 1).trim() : mRest;
        var batchArr = [], bi;
        for (bi = 0; bi < mCnt; bi++) batchArr.push(mPrompt + " [#" + (bi + 1) + "]");
        fa.runMassiveInference(batchArr, { maxTokens: 48 }, function (errF, resF) {
          if (errF) console.log("Fleet error: " + errF.message);
          else console.log("Massive CPU+GPU Fleet done: " + JSON.stringify(resF.telemetry));
          prompt(); finish();
        });
        return;
      } else if (fRaw.indexOf("tri ") === 0) {
        fa.runTriEvelyn1Cpu2Gpu(fRaw.slice(4).trim(), { maxTokens: 64 }, function (errTr, resTr) {
          if (errTr) console.log("Fleet error: " + errTr.message);
          else console.log(resTr.answer + "\n[mode=" + resTr.mode + " | topology=" + JSON.stringify(resTr.topology) + " | verified=" + resTr.verified + " | ms=" + resTr.wallMs + "]");
          prompt(); finish();
        });
        return;
      } else if (fRaw.indexOf("islands ") === 0) {
        fa.interactDualGpuPairedIslands(fRaw.slice(8).trim(), { maxTokens: 64 }, function (errIs, resIs) {
          if (errIs) console.log("Fleet error: " + errIs.message);
          else console.log(resIs.answer + "\n[mode=" + resIs.mode + " | source=" + resIs.selectedSource + " | crossIsland=" + resIs.crossIslandConsensus + " | verified=" + resIs.verified + " | ms=" + resIs.wallMs + "]");
          prompt(); finish();
        });
        return;
      } else if (fRaw.indexOf("others ") === 0) {
        fa.interactCpuEvelynWithGpuModels(fRaw.slice(7).trim(), { maxTokens: 64 }, function (errO, resO) {
          if (errO) console.log("Fleet error: " + errO.message);
          else console.log(resO.answer + "\n[mode=" + resO.mode + " | source=" + resO.selectedSource + " | verified=" + resO.verified + " | ms=" + resO.wallMs + "]");
          prompt(); finish();
        });
        return;
      } else {
        var qFull = fRaw.indexOf("full ") === 0 ? fRaw.slice(5).trim() : fRaw;
        fa.interactFullSpectrum(qFull, { maxTokens: 64 }, function (errFs, resFs) {
          if (errFs) console.log("Fleet error: " + errFs.message);
          else console.log(resFs.answer + "\n[mode=" + resFs.mode + " | source=" + resFs.selectedSource + " | gpuEvelyn=" + resFs.gpuEvelynUsed + " | verified=" + resFs.verified + " | ms=" + resFs.wallMs + "]");
          prompt(); finish();
        });
        return;
      }
    }
  }
  else if (s.indexOf("/code ") === 0) {
    var r = E.CodeSandbox.run(s.slice(6).replace(/;/g, "\n"));
    console.log(r.ok ? r.output.join("\n") + "\n" + r.grid : "Error: " + r.error);
  }
  else if (inAdv) console.log(adv.command(s));
  else if (s) {
    var prevMode = null;
    if (isOneShot && activeQuartet && activeQuartet.mode && activeQuartet.mode !== pm.profile.mode) {
      prevMode = pm.profile.mode;
      pm.profile.mode = activeQuartet.mode;
    }
    var res = tutor.ask(s);
    if (prevMode !== null) pm.profile.mode = prevMode;
    var qPrefix = (activeQuartet && activeQuartet.canonicalName !== "Evelyn") ? ("[" + activeQuartet.canonicalName + "] ") : "";
    console.log(qPrefix + res.text + "\n[" + res.source + "]");
  }
  prompt();
  finish();
}

if (isOneShot) {
  handle(oneShotQuery, function () { closeAllAndExit(0); });
}
