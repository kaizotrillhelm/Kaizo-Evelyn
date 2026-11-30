/* js/test/evelyn_mirror_clamp_tests.js
 * Item 5: three activations at the [-42, +42] clamp sum to 126 and do not wrap.
 * The clamp stays. There is no 6-bit path and no hi/lo table.
 */
"use strict";

var Mirror = require("../evelyn_turbo_mirror.js");

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

var w = new Int8Array([1, 1, 1]);
var mt = Mirror.packMirrorTernaryTable({
  rows: 1,
  cols: 3,
  w: w,
  scale: new Float32Array([1])
});
var y = new Float32Array(1);
Mirror.matvecMirrorTernary(mt, new Float32Array([42, 42, 42]), y);

check(mt._qx[0] === 42 && mt._qx[1] === 42 && mt._qx[2] === 42, "three activations sit on the +42 clamp, got " + [mt._qx[0], mt._qx[1], mt._qx[2]].join(","));
/* LUT slot 13 is q0+q1+q2. Int8 126 stays 126. An unclamped 100+100+100 would wrap. */
check(mt._lutPool[13] === 126, "three clamped activations sum to 126 in the int8 LUT, got " + mt._lutPool[13]);
check(y[0] === 126, "matvec output is 126 and did not wrap, got " + y[0]);

var yBig = new Float32Array(1);
Mirror.matvecMirrorTernary(mt, new Float32Array([1000, 1000, 1000]), yBig);
check(mt._qx[0] === 42 && mt._qx[1] === 42 && mt._qx[2] === 42, "a huge activation is still clamped to 42");
check(mt._lutPool[13] === 126, "huge activations still sum to 126, not a wrapped int8");

var src = require("fs").readFileSync(require("path").join(__dirname, "..", "evelyn_turbo_mirror.js"), "utf8");
check(src.indexOf("if (qi > 42) qi = 42") >= 0, "the clamp is still in evelyn_turbo_mirror.js");
check(src.indexOf("hi/lo") < 0 && src.indexOf("6-bit") < 0, "no 6-bit or hi/lo table was added");

console.log("evelyn_mirror_clamp_tests: " + passed + " checks passed");
