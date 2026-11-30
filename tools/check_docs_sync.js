/* Fail when a module, a CLI command, or a local doc link drifts. */
"use strict";
var fs = require("fs");
var path = require("path");
var root = path.join(__dirname, "..");
var jsDir = path.join(root, "js");
var how = fs.readFileSync(path.join(root, "HOW_TO_MAKE_EVELYN.md"), "utf8");
var html = fs.readFileSync(path.join(root, "js", "how_to_make_evelyn.html"), "utf8");
var readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
var lessons = fs.readFileSync(path.join(root, "js", "evelyn_lessons_data.js"), "utf8");
var cli = fs.readFileSync(path.join(root, "js", "evelyn_cli.js"), "utf8");
var docs = how + "\n" + html + "\n" + readme;
var bad = [];
fs.readdirSync(jsDir).forEach(function (name) {
  if (!/^evelyn_.*\.js$/.test(name)) return;
  if (docs.indexOf(name) < 0) bad.push("missing module in docs: " + name);
});
var cmds = {};
var header = (cli.match(/Commands:[^\n]+/) || [""])[0];
var re = /\/[a-z]{2,}/g, m;
while ((m = re.exec(header))) cmds[m[0]] = 1;
Object.keys(cmds).forEach(function (c) {
  if (readme.indexOf(c) < 0) bad.push("README missing " + c);
  if (lessons.indexOf(c) < 0) bad.push("lessons missing " + c);
});
["README.md", "HOW_TO_MAKE_EVELYN.md", "js/how_to_make_evelyn.html", "js/index.html", "js/test_hole_coder.html"].forEach(function (rel) {
  if (!fs.existsSync(path.join(root, rel))) bad.push("missing file " + rel);
});
if (bad.length) {
  console.log(bad.join("\n"));
  process.exit(1);
}
console.log("docs sync ok");
