/* js/test/evelyn_app_catalog_tests.js
 * One catalog for the Atlantis 58. Does not launch the 58 suites.
 * Plain node (CommonJS).
 */
"use strict";

var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var ROOT = path.resolve(__dirname, "..", "..");
var Cat = require(path.join(ROOT, "js", "evelyn_app_catalog.js"));
var CT = require(path.join(ROOT, "js", "evelyn_capability_tree.js"));

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

var apps = Cat.apps();
check(apps.length === 58, "58 app rows, got " + apps.length);

var seen = Object.create(null);
var i;
for (i = 0; i < apps.length; i++) {
  var id = apps[i].id;
  check(!seen[id], "duplicate app id " + id);
  seen[id] = true;
  check(/^\d{2}$/.test(id), "id is zero-padded " + id);
  var rootDir = path.join(Cat.atlantisRoot(), apps[i].folder);
  check(fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory(), "canonical folder exists " + apps[i].folder);
  check(apps[i].group && apps[i].title && apps[i].launch && apps[i].risk, "row fields " + id);
}
for (i = 1; i <= 58; i++) {
  var want = (i < 10 ? "0" : "") + i;
  check(!!seen[want], "missing app id " + want);
}

var aliasFolders = [
  "idea24_living_retro_emu",
  "idea25_messy_file_parser",
  "idea27_sketch_to_physics",
  "idea28_neural_fuzzing",
  "idea29_semantic_grep_diff"
];
var canonicalFolders = {
  idea24_living_retro_emu: "idea24_retro_emu",
  idea25_messy_file_parser: "idea25_messy_parsers",
  idea27_sketch_to_physics: "idea27_sketch_physics",
  idea28_neural_fuzzing: "idea28_neural_fuzz",
  idea29_semantic_grep_diff: "idea29_semantic_grep"
};
for (i = 0; i < aliasFolders.length; i++) {
  var alias = aliasFolders[i];
  var row = Cat.rowById(alias);
  check(!!row, "alias resolves " + alias);
  check(row.folder === canonicalFolders[alias], "alias " + alias + " -> " + row.folder);
  check(row.folder !== alias, "alias is not its own catalog row " + alias);
  var listed = 0;
  var j;
  for (j = 0; j < apps.length; j++) if (apps[j].folder === alias) listed++;
  check(listed === 0, "alias folder is not a second app row " + alias);
  check(fs.existsSync(path.join(Cat.atlantisRoot(), alias)), "alias folder exists on disk " + alias);
}

var listText = Cat.formatList();
var listLines = listText.split(/\r?\n/);
var appLines = [];
var deferLines = [];
for (i = 0; i < listLines.length; i++) {
  if (/^\d{2}\s/.test(listLines[i])) appLines.push(listLines[i]);
  if (listLines[i].indexOf("DEFER ") === 0) deferLines.push(listLines[i]);
}
check(appLines.length === 58, "/app list has 58 app lines, got " + appLines.length);
var lineIds = Object.create(null);
for (i = 0; i < appLines.length; i++) {
  var lid = appLines[i].slice(0, 2);
  check(!lineIds[lid], "list line repeats " + lid);
  lineIds[lid] = true;
}
for (i = 1; i <= 58; i++) {
  var lid2 = (i < 10 ? "0" : "") + i;
  check(!!lineIds[lid2], "list missing " + lid2);
}
var deferIds = ["k-base3", "k-mezo", "k-eco", "k-gear", "k-diffusion"];
check(deferLines.length === 5, "five DEFER lines, got " + deferLines.length);
for (i = 0; i < deferIds.length; i++) {
  var hit = false;
  for (j = 0; j < deferLines.length; j++) {
    if (deferLines[j].indexOf("DEFER " + deferIds[i] + " ") === 0) hit = true;
  }
  check(hit, "DEFER labeled " + deferIds[i]);
  var dPlan = Cat.resolveLaunch(deferIds[i], "test");
  check(dPlan.ok && dPlan.defer === true, deferIds[i] + " launch returns DEFER");
  check(dPlan.text.indexOf("DEFER") === 0, deferIds[i] + " text starts DEFER");
}

var row23 = Cat.rowById("23");
check(row23.launch === "node-test", "idea 23 launch mode is test");
check(/always-on clipboard daemon/i.test(row23.risk), "idea 23 risk names the daemon");
var p23 = Cat.resolveLaunch("23", "");
check(p23.ok && p23.kind === "test", "idea 23 default kind is test");
check(path.basename(p23.absPath) === "run_tests.mjs", "idea 23 spawns run_tests.mjs");
check(path.basename(p23.absPath).toLowerCase().indexOf("daemon") < 0, "idea 23 test file is not the daemon");
check(Cat.acceptSpawn(p23.absPath, "23") === true, "idea 23 test path is inside the canonical folder");
var p23native = Cat.resolveLaunch("23", "native");
check(!p23native.absPath, "idea 23 native does not resolve an exe");
check(p23native.kind === "message" && /not started/i.test(p23native.text), "idea 23 native says the daemon was not started");
var daemonJs = path.join(Cat.atlantisRoot(), "idea23_clip_daemon", "js", "daemon.js");
check(Cat.acceptSpawn(daemonJs, "23") === false, "idea 23 daemon.js is rejected");

var outside = path.join(Cat.evelynRoot(), "js", "evelyn_cli.js");
check(Cat.acceptSpawn(outside, "46") === false, "evelyn_cli.js is outside idea 46 and is not a named kernel script");
var escaped = path.join(Cat.atlantisRoot(), "idea46_dep_exorcist", "..", "idea23_clip_daemon", "js", "daemon.js");
check(Cat.acceptSpawn(escaped, "46") === false, "traversal out of idea 46 is rejected");
var arbitrary = Cat.resolveLaunch("46", "test", { path: "C:\\Windows\\system32\\cmd.exe" });
check(arbitrary.ok === false && /rejected/i.test(arbitrary.error), "resolver rejects an arbitrary path");
var modePath = Cat.resolveLaunch("46", "..\\..\\evelyn_cli.js");
check(modePath.ok === false && /rejected/i.test(modePath.error), "resolver rejects a path stuffed into mode");
var good46 = Cat.resolveLaunch("46", "test");
check(good46.ok && good46.kind === "test" && Cat.acceptSpawn(good46.absPath, "46"), "idea 46 test resolves inside its folder");
var mirror = path.join(Cat.evelynRoot(), "js", "evelyn_turbo_mirror.js");
check(Cat.acceptSpawn(mirror, "k-overflow") === true, "named kernel script is allowed for a kernel row");
check(Cat.acceptSpawn(mirror, "46") === false, "named kernel script is not a stand-in for an app spawn");

var tree = CT.CAPABILITY_TREE;
var cat10 = null;
var core = null;
for (i = 0; i < tree.length; i++) {
  if (tree[i].id === "cat_atlantis_58") cat10 = tree[i];
  if (tree[i].id === "cat_core_brain") core = tree[i];
}
check(!!cat10 && cat10.title.indexOf("10. Atlantis 58") === 0, "category 10 is in the capability tree");
check(cat10.children.length === 7, "category 10 has seven groups");
var leafCount = 0;
for (i = 0; i < cat10.children.length; i++) {
  check(/^10[A-G]\./.test(cat10.children[i].title), "group title " + cat10.children[i].title);
  leafCount += cat10.children[i].children.length;
}
check(leafCount === 58, "category 10 has 58 leaves, got " + leafCount);
var sub1c = null;
for (i = 0; i < core.children.length; i++) {
  if (core.children[i].id === "sub_kernel_1c") sub1c = core.children[i];
}
check(!!sub1c && sub1c.children.length === 15, "1C holds 10 kernel rows and 5 DEFER rows");
var spec23 = CT.getLeafSpec("atlantis_app_23");
check(spec23 && spec23.appCatalogId === "23" && spec23.appMode === "test", "drawer leaf 23 points at /app 23 test");
check(!spec23.testSuite, "app leaves do not point at a testSuite outside Evelyn");
var v23 = CT.verifyCapability("atlantis_app_23");
check(v23.ok === true, "leaf verify only checks the catalog row");

var cli = path.join(ROOT, "js", "evelyn_cli.js");
var listed = cp.spawnSync(process.execPath, [cli, "--ask", "/app list"], {
  encoding: "utf8",
  timeout: 180000,
  cwd: ROOT
});
check(listed.status === 0, "CLI /app list exits 0, status " + listed.status + " " + (listed.stderr || "").slice(0, 400));
var cliLines = String(listed.stdout || "").split(/\r?\n/);
var cliApps = 0;
var cliDefer = 0;
var cliSeen = Object.create(null);
for (i = 0; i < cliLines.length; i++) {
  if (/^\d{2}\s/.test(cliLines[i])) {
    cliApps++;
    cliSeen[cliLines[i].slice(0, 2)] = true;
  }
  if (cliLines[i].indexOf("DEFER ") === 0) cliDefer++;
}
check(cliApps === 58, "CLI /app list prints 58 app lines, got " + cliApps);
for (i = 1; i <= 58; i++) {
  var cid = (i < 10 ? "0" : "") + i;
  check(!!cliSeen[cid], "CLI list missing " + cid);
}
check(cliDefer === 5, "CLI /app list prints 5 DEFER rows, got " + cliDefer);

var deferred = cp.spawnSync(process.execPath, [cli, "--ask", "/app k-mezo"], {
  encoding: "utf8",
  timeout: 180000,
  cwd: ROOT
});
check(deferred.status === 0, "CLI /app k-mezo exits 0, status " + deferred.status);
check(String(deferred.stdout || "").indexOf("DEFER k-mezo") >= 0, "CLI /app k-mezo prints DEFER");

console.log("evelyn_app_catalog_tests: " + passed + " checks passed");
console.log("SKIP live /app 46 test: run_tests.mjs runs a 10,000-case differential plus a 100,000-case native selftest.");
