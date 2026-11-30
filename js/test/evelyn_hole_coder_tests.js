/* Typed-hole coder tests. Run: node js/test/evelyn_hole_coder_tests.js */
var assert = require("assert");
var TH = require("../evelyn_typed_holes.js");
var HC = require("../evelyn_hole_coder.js");
var Train = require("../evelyn_train.js");
var T3 = require("../evelyn_roy3.js");

var SKELETON = [
  "/**",
  " * @typedef {{ value: string, expiresAt: number }} CacheEntry",
  " */",
  "function TtlCache() {",
  "  /** @type {Map<string, CacheEntry>} */",
  "  this.entries = new Map();",
  "}",
  "/**",
  " * @param {string} key",
  " * @param {string} value",
  " * @param {number} ttl",
  " */",
  "TtlCache.prototype.set = function (key, value, ttl) {",
  "  throw new Error(\"TODO\");",
  "};",
  "/**",
  " * @param {string} key",
  " * @returns {string|null}",
  " */",
  "TtlCache.prototype.get = function (key) {",
  "  /* TODO */",
  "  return null;",
  "};"
].join("\n");

var TESTS = [
  "var c = new TtlCache();",
  "c.set(\"a\", \"one\", 1000);",
  "if (c.get(\"a\") !== \"one\") throw new Error(\"miss\");",
  "c.set(\"b\", \"two\", -1);",
  "if (c.get(\"b\") !== null) throw new Error(\"expired\");",
  "if (c.get(\"missing\") !== null) throw new Error(\"absent\");"
].join("\n");

var passed = 0;
function ok(name) { passed++; console.log("ok " + name); }

var holes = TH.extractHoles(SKELETON);
assert.strictEqual(holes.length, 2);
assert.strictEqual(holes[0].name, "TtlCache.set");
assert.strictEqual(holes[1].name, "TtlCache.get");
assert.ok(holes[1].typeContext.indexOf("this.entries") >= 0);
ok("extract holes");

var partial = TH.spliceBody(SKELETON, holes[1].bodyStart, holes[1].bodyEnd,
  "  var entry = this.entries.get(key);\n  if (entry.exp");
var comp = TH.getCompletionsAtDot(partial, partial.length);
assert.strictEqual(comp.receiverType, "CacheEntry");
assert.ok(comp.members.indexOf("expiresAt") >= 0);
ok("dot completion");

var badMember = TH.spliceBody(SKELETON, holes[0].bodyStart, holes[0].bodyEnd, "  this.entries.append(key);\n}");
var diags = TH.diagnoseJs(badMember);
assert.ok(diags.some(function (d) { return d.code === "EVL_BAD_MEMBER"; }));
ok("bad member");

var badArity = TH.spliceBody(SKELETON, holes[0].bodyStart, holes[0].bodyEnd, "  this.entries.set(key);\n}");
var diags2 = TH.diagnoseJs(badArity);
assert.ok(diags2.some(function (d) { return d.code === "EVL_BAD_ARITY" && d.message.indexOf("expects 2") >= 0; }));
ok("bad arity");

var slice = TH.sliceEnclosingFunction(SKELETON, holes[0].bodyStart, false);
assert.strictEqual(slice.name, "TtlCache.set");
assert.ok(slice.fullSlice.indexOf("prototype.get") < 0);
ok("surgical slice");

var tr = new Train.EvelynTrainer({ format: "roy3", D: 16, L: 1, H: 2, HID: 32, CTX: 64, VOCAB: 256, NHEADS: 0, trainLoops: 1 });
tr.enableLora({ rank: 2, alpha: 4, layers: "all" });
var tlora = tr.exportTlora();
var base = tr.exportBinary();
var m3 = new T3.Roy3Model();
m3.load(base);
m3.attachLora(tlora);
assert.strictEqual(m3.lora.rank, 2);
var scores = new Float32Array(256);
var ff = HC.applyDotMenuConstraint(scores, "this.entries.del", 256, m3, ["get", "set", "delete", "has"]);
assert.strictEqual(ff.fastForward, "ete");
assert.ok(ff.gbnf.indexOf("delete") >= 0);
ok("lora swap and fast-forward");

var stub = {
  chat: function (messages, opts, cb) {
    var prompt = messages[0].content;
    var reply;
    if (prompt.indexOf("Fix this single error") >= 0) {
      reply = "  this.entries.set(key, { value: value, expiresAt: Date.now() + ttl });\n}";
    } else if (prompt.indexOf("TtlCache.prototype.set") >= 0) {
      reply = "  this.entries.append(key);\n}";
    } else if (prompt.indexOf("TtlCache.prototype.get") >= 0 && opts.effort <= 0.1) {
      reply = "  return this.entries.get(key).value;\n}";
    } else if (prompt.indexOf("TtlCache.prototype.get") >= 0) {
      reply = "  var e = this.entries.get(key);\n  if (!e || e.expiresAt < Date.now()) return null;\n  return e.value;\n}";
    } else reply = "  return null;\n}";
    cb(null, { text: reply });
  }
};

var coder = new HC.HoleCoder({ client: stub, bestOfN: 3, maxRepairs: 2 });
coder.implementFile(SKELETON, { testCode: TESTS }, function (err, result) {
  if (err) throw err;
  assert.strictEqual(result.report[0].ok, true);
  assert.strictEqual(result.report[0].attempts, 2);
  assert.strictEqual(result.report[1].ok, true);
  assert.strictEqual(result.report[1].attempts, 1);
  var v = HC.verifyCandidate(result.code, TESTS, {});
  assert.strictEqual(v.ok, true);
  ok("stub client repair");
  console.log(passed + " passed");
});
