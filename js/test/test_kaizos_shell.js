/* js/test/test_kaizos_shell.js
 * Verification suite for KaizOS Shell-First CLI, Termux On-Screen Touch Keyboard Extra Keys Bar,
 * Conflict-Safe Package Resolver, Hardware-Property GPU Probe, and Android 10+ Sandbox Guards.
 */
"use strict";

var fs = require("fs");
var os = require("os");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var CLI_JS = path.join(ROOT, "js", "evelyn_cli.js");
var SETUP_SH = path.join(ROOT, "kaizos", "kaizos-setup.sh");
var K = require(path.join(ROOT, "js", "evelyn_kaizos_shell.js"));

var passed = 0, failed = 0, failures = [];
function assert(name, cond, detail) {
  if (cond) {
    passed++;
  } else {
    failed++;
    failures.push(name + (detail ? " -> " + detail : ""));
  }
}

/* 1. Canonical Sovereign Quartet Profiles & Exact Spelling (AGENTS.md) */
assert("Quartet Evelyn exact spelling", K.getQuartetProfile("evelyn").canonicalName === "Evelyn");
assert("Quartet Kaizo exact spelling", K.getQuartetProfile("kaizo").canonicalName === "Kaizo");
assert("Quartet CandOR exact spelling", K.getQuartetProfile("candor").canonicalName === "CandOR");
assert("Quartet Phillips++ exact spelling", K.getQuartetProfile("phillips").canonicalName === "Phillips++");
assert("Quartet Phillips++ alias", K.getQuartetProfile("Phillips++").cli === "phillips");

/* 2. Termux On-Screen Touch Keyboard Bar (~/.termux/termux.properties) */
var kbProps = K.buildTermuxProperties();
assert("termux.properties enables soft keyboard toggle", kbProps.indexOf("soft-keyboard-toggle-behavior = enable/disable") >= 0);
var extraLine = (kbProps.match(/^extra-keys\s*=\s*(.+)$/m) || [])[1];
var parsedKeys = extraLine ? JSON.parse(extraLine) : null;
assert("extra-keys parses as valid 2-row JSON matrix", Array.isArray(parsedKeys) && parsedKeys.length === 2);
assert("Row 1 includes ? Ask, Evelyn, and /gui touch buttons",
  JSON.stringify(parsedKeys[0]).indexOf("\"? \"") >= 0 &&
  JSON.stringify(parsedKeys[0]).indexOf("\"Evelyn\"") >= 0 &&
  JSON.stringify(parsedKeys[0]).indexOf("\"/gui\"") >= 0);
assert("Row 2 includes Kaizo, CandOR, and Phillips++ touch buttons",
  JSON.stringify(parsedKeys[1]).indexOf("\"Kaizo\"") >= 0 &&
  JSON.stringify(parsedKeys[1]).indexOf("\"CandOR\"") >= 0 &&
  JSON.stringify(parsedKeys[1]).indexOf("\"Phillips++\"") >= 0);

/* 3. Android 10+ getifaddrs() EACCES Guard + wlan0 Fallback */
var lanBlocked = K.safeDetectLanIp({
  networkInterfacesFn: function () {
    var err = new Error("uv_interface_addresses returned Unknown system error 13 (EACCES)");
    err.code = "EACCES";
    throw err;
  },
  execFn: function (cmd, args) {
    if (cmd === "ip" && args[2] === "wlan0") {
      return "    inet 192.168.43.77/24 brd 192.168.43.255 scope global wlan0\n";
    }
    return "";
  }
});
assert("Android 10+ EACCES caught without crash", lanBlocked.androidSandboxBlocked === true);
assert("Android 10+ falls back to wlan0 IP", lanBlocked.ip === "192.168.43.77" && lanBlocked.source === "ip_addr_wlan0");

var lanLoopback = K.safeDetectLanIp({
  networkInterfacesFn: function () { throw new Error("EACCES"); },
  execFn: function () { return ""; }
});
assert("Offline phone falls back cleanly to 127.0.0.1", lanLoopback.ip === "127.0.0.1" && lanLoopback.source === "loopback_fallback");

/* 4. Hardware-Property GPU Stack Probe (Adreno Turnip vs Mali Zink, never trusting brand) */
var samsungExynos = K.detectAndroidGpuStack({
  "ro.product.brand": "samsung",
  "ro.hardware.egl": "mali",
  "ro.hardware": "exynos990"
}, { hasStockZinkDri: true });
assert("Samsung Exynos/Mali NOT misdetected as Adreno", samsungExynos.isAdreno === false && samsungExynos.gpuDriver === "zink_native");
assert("Stock Mesa stack chooses mesa + vulkan-loader-generic + swrast",
  samsungExynos.gpuStack === "stock" &&
  samsungExynos.packages.indexOf("mesa-vulkan-icd-swrast") >= 0 &&
  samsungExynos.packages.indexOf("vulkan-loader-generic") >= 0);

var snapdragonPhone = K.detectAndroidGpuStack({
  "ro.product.brand": "samsung",
  "ro.hardware.egl": "adreno",
  "ro.hardware": "qcom"
}, { hasStockZinkDri: true });
assert("Snapdragon Adreno selects Turnip freedreno ICD",
  snapdragonPhone.isAdreno === true &&
  snapdragonPhone.gpuDriver === "freedreno" &&
  snapdragonPhone.packages.indexOf("mesa-vulkan-icd-freedreno") >= 0);

var legacyTurPhone = K.detectAndroidGpuStack({ "ro.hardware.egl": "adreno" }, { mesaZinkInstalled: true });
assert("Existing mesa-zink install stays on TUR stack to prevent dpkg overwrite",
  legacyTurPhone.gpuStack === "tur" && legacyTurPhone.packages.indexOf("mesa-zink-vulkan-icd-freedreno") >= 0);

/* 5. Conflict-Safe Debian/Termux Package Resolver */
var dbModern = {
  "ndk-sysroot": { status: "installed", version: "26b-1", provides: [] },
  "vulkan-loader-generic": { status: "installed", version: "1.3.283", provides: ["vulkan-loader-android"] },
  "mesa": { status: "installed", version: "24.1.0", provides: ["libgl"] }
};
var rProvided = K.evaluatePackageInstall({ name: "vulkan-loader-android", conflicts: "vulkan-loader-generic" }, dbModern);
assert("Virtual Provides skips redundant conflicting vulkan-loader-android",
  rProvided.action === "skip_provided" && rProvided.provider === "vulkan-loader-generic");

var rVersionedOk = K.evaluatePackageInstall({
  name: "mesa-zink",
  conflicts: "ndk-sysroot (<< 23b-6), mesa",
  replaces: "mesa",
  provides: "mesa"
}, dbModern);
assert("Version constraint ndk-sysroot (<< 23b-6) not triggered by 26b-1 and Replaces allows mesa swap",
  rVersionedOk.action === "install" && rVersionedOk.swaps.indexOf("mesa") >= 0);

var dbOldNdk = { "ndk-sysroot": { status: "installed", version: "21e-2", provides: [] } };
var rVersionedBlock = K.evaluatePackageInstall({ name: "mesa-zink", conflicts: "ndk-sysroot (<< 23b-6)" }, dbOldNdk);
assert("Old ndk-sysroot 21e-2 triggers versioned conflict skip",
  rVersionedBlock.action === "skip_conflict" && rVersionedBlock.conflictWith === "ndk-sysroot");

/* 6. Native Android Browser Opener (`termux-open-url` without X11) */
var spawnedCmd = null;
var openRes = K.openUrlCrossPlatform("http://127.0.0.1:8787/js/evelyn_matrix_gui.html", {
  env: { TERMUX_VERSION: "0.118.1", PREFIX: "/data/data/com.termux/files/usr" },
  hasCmdFn: function (bin) { return bin === "termux-open-url"; },
  spawnFn: function (cmd, args) { spawnedCmd = { cmd: cmd, args: args }; return true; }
});
assert("Termux browser launch uses termux-open-url (0 MB X11)",
  openRes.launched === true && openRes.method === "termux-open-url" && spawnedCmd.cmd === "termux-open-url");

/* 7. Materialize KaizOS Kit & Verify Standalone Setup Script */
var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kaizos-kit-"));
var kit = K.installKaizosKit(path.join(tmpDir, "kit"), { evelynRoot: ROOT });
assert("installKaizosKit writes 9 files under <30 KB",
  kit.ok && kit.files.length === 9 && kit.totalBytes > 1000 && kit.totalBytes < 30000);
assert("kaizos/kaizos-setup.sh exists and includes termux.properties + safe_install_pkg",
  fs.existsSync(SETUP_SH) &&
  fs.readFileSync(SETUP_SH, "utf8").indexOf("safe_install_pkg") >= 0 &&
  fs.readFileSync(SETUP_SH, "utf8").indexOf("extra-keys =") >= 0);

/* 8. End-to-End One-Shot CLI, Quartet Persona, Pipe, and /kaizos Commands */
var dataDir = path.join(tmpDir, "data");
function runCli(cliArgs, stdinText) {
  var opts = { cwd: ROOT, encoding: "utf8", timeout: 30000 };
  if (stdinText !== undefined) opts.input = stdinText;
  var r = cp.spawnSync(process.execPath, [CLI_JS, "--data", dataDir].concat(cliArgs), opts);
  return { code: r.status, out: (r.stdout || "").replace(/\r/g, "").trim(), err: r.stderr || "" };
}

var sumOut = runCli(["--ask", "12 + 30"]);
assert("One-shot --ask computes arithmetic cleanly without REPL banner",
  sumOut.code === 0 && sumOut.out.indexOf("42") >= 0 && sumOut.out.indexOf("Commands:") < 0, sumOut.out);

var trailingOut = runCli(["what", "is", "gravity"]);
assert("Bare trailing words trigger immediate Evelyn CLI lookup",
  trailingOut.code === 0 && /gravity/i.test(trailingOut.out) && trailingOut.out.indexOf("[Compressed Library]") >= 0, trailingOut.out);

var candorOut = runCli(["--quartet", "candor", "--ask", "what is gravity"]);
assert("--quartet candor tags exact CandOR spelling in Reading mode",
  candorOut.code === 0 && candorOut.out.indexOf("[CandOR]") === 0, candorOut.out);

var phillipsOut = runCli(["--quartet", "phillips", "--pipe", "--ask", "what is"], "gravity\n");
assert("--quartet phillips + --pipe tags exact Phillips++ spelling and reads stdin",
  phillipsOut.code === 0 && phillipsOut.out.indexOf("[Phillips++]") === 0 && /gravity/i.test(phillipsOut.out), phillipsOut.out);

var kzStatusOut = runCli(["--ask", "/kaizos status"]);
var parsedStatus = JSON.parse(kzStatusOut.out);
assert("/kaizos status returns valid JSON with 0 X11 bloat bytes",
  kzStatusOut.code === 0 && parsedStatus.x11BloatRequiredBytes === 0 && parsedStatus.onScreenKeyboardExtraKeys === true);

var kzKbOut = runCli(["--ask", "/kaizos keyboard"]);
assert("/kaizos keyboard outputs extra-keys configuration",
  kzKbOut.code === 0 && kzKbOut.out.indexOf("extra-keys =") >= 0);

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log("kaizos_shell: " + passed + " passed, " + failed + " failed");
failures.forEach(function (f) { console.log("  FAIL " + f); });
process.exit(failed ? 1 : 0);
