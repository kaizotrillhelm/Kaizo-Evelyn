/* Web ladder runner. No LM Studio.
   Default: print the six rungs and the verifier command.
   --verify <html> <rung> shells out to the Python worker (needs Playwright).
   A live model climb uses CalderaWorld gpu_arbiter and a llama-server the owner starts. */
import { spawnSync } from "child_process";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
var require = createRequire(import.meta.url);
var here = path.dirname(fileURLToPath(import.meta.url));
var LADDER_ORDER = require("../js/test/web_tasks.js").LADDER_ORDER;

var args = process.argv.slice(2);
console.log("rungs", LADDER_ORDER.join(" "));
console.log("llama-server is reached through gpu_arbiter, never through LM Studio");
if (args[0] !== "--verify") {
  console.log("pass --verify <file.html> <rung> to run one checker");
  process.exit(0);
}
var html = args[1], rung = args[2];
var worker = path.join(here, "..", "js", "test", "web_verify_worker.py");
var r = spawnSync("python", [worker, rung, html], { encoding: "utf8" });
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
process.exit(r.status || 0);
