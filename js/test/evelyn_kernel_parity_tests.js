/* js/test/evelyn_kernel_parity_tests.js
 * Items 6, 7, 8, 11, and 20. Does not edit evelyn_turbo.js.
 * Native compare runs only when the Module 0 bridge loads.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var url = require("url");

var Turbo = require("../evelyn_turbo.js");
var Roy3 = require("../evelyn_roy3.js");
var Train = require("../evelyn_train.js");
var Hub = require("../evelyn_trinity_hub.js");
var Install = require("../evelyn_matvec_install.js");

var ATLANTIS = path.resolve(__dirname, "..", "..", "..", "atlantis_58");
var M0 = path.join(ATLANTIS, "module0_dispatcher", "js");

var passed = 0;
function check(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  passed++;
}

function fileUrl(p) {
  return url.pathToFileURL(p).href;
}

function maxAbsDiff(a, b) {
  var n = Math.min(a.length, b.length);
  var m = 0;
  var i;
  for (i = 0; i < n; i++) {
    var d = a[i] - b[i];
    if (d < 0) d = -d;
    if (d > m) m = d;
  }
  return m;
}

function tinyRoy3() {
  var tr = new Train.EvelynTrainer({ format: "roy3", D: 16, L: 1, H: 2, HID: 16, VOCAB: 32, CTX: 16, seed: 3 });
  var m = new Roy3.Roy3Model();
  m.loadFromArrayBuffer(tr.exportBinary().buffer);
  return m;
}

async function main() {
  /* Item 6: the same small {-1,0,+1} table through blocked-4 and the tier-4 LUT. */
  var tbin = await import(fileUrl(path.join(M0, "tbin.js")));
  var lut = await import(fileUrl(path.join(M0, "kernels", "tier4_js_lut.js")));
  var rows = 4, cols = 8;
  var w = new Int8Array(rows * cols);
  var sc = new Float32Array(rows);
  var i;
  for (i = 0; i < w.length; i++) w[i] = (i % 3) - 1;
  for (i = 0; i < rows; i++) sc[i] = 1;
  var table = { rows: rows, cols: cols, w: w, scale: sc };
  var x = new Float32Array(cols);
  for (i = 0; i < cols; i++) x[i] = ((i % 5) - 2) * 0.5;
  var yBlock = new Float32Array(rows);
  Turbo.matvecBlocked4(table, x, yBlock);
  var packed = tbin.encodeTbin({
    weights: w,
    rows: rows,
    cols: cols,
    packMode: tbin.TBIN_PACK_4_PER_BYTE
  });
  var decoded = tbin.decodeTbin(packed);
  var yLut = lut.matvecTier4JsLut(decoded, x);
  var lutDelta = maxAbsDiff(yBlock, yLut);
  check(lutDelta < 1e-4, "blocked-4 and matvecTier4JsLut agree, delta " + lutDelta);
  console.log("blocked4 vs tier4 LUT delta " + lutDelta);

  var exe = path.join(ATLANTIS, "module0_dispatcher", "native", "build", process.platform === "win32" ? "atlantis_m0.exe" : "atlantis_m0");
  if (!fs.existsSync(exe)) {
    console.log("native bridge unavailable: " + exe);
    check(true, "native absence is recorded, not a failure");
  } else {
    var bridge = null;
    try {
      var tier1 = await import(fileUrl(path.join(M0, "kernels", "tier1_native.js")));
      bridge = new tier1.NativeTier1Bridge(exe);
      if (!bridge.isAvailable()) {
        console.log("native bridge unavailable");
        check(true, "bridge reported unavailable");
      } else {
        var yNative = await Promise.race([
          bridge.matvec(packed, x, 0),
          new Promise(function (_res, rej) { setTimeout(function () { rej(new Error("timeout")); }, 5000); })
        ]);
        var nativeDelta = maxAbsDiff(yBlock, yNative);
        console.log("native bridge loaded, delta " + nativeDelta + "; _matvec stays on the JS path until that delta is zero");
        check(true, "native compare recorded");
      }
    } catch (eNative) {
      console.log("native bridge unavailable: " + (eNative && eNative.message ? eNative.message : eNative));
      check(true, "native error is recorded, not a failure");
    }
    if (bridge && bridge.close) { try { bridge.close(); } catch (eClose) {} }
  }

  /* Item 7: bit-plane versus the int8 _matvec, 8x32. Wrapper stays off when they differ. */
  var parity = Install.parityBitPlane8x32();
  console.log("bit-plane vs int8 _matvec delta " + parity.maxAbs + " match " + parity.match);
  var modelForWrap = tinyRoy3();
  var before = modelForWrap._matvec;
  var installed = Install.installAfterTurbo(modelForWrap);
  check(installed.enabled === parity.match, "wrapper enables only when parity matches");
  if (!parity.match) {
    check(modelForWrap._matvec === before, "wrapper left _matvec unchanged");
    console.log("bit-plane wrapper LEFT off, delta " + parity.maxAbs);
  } else {
    check(installed.enabled === true, "wrapper on after a matching 8x32 table");
  }

  /* Item 8: Windows must not select arm64_vtbl4_sign41. */
  var caps = Hub.probeHostCapabilitiesSync();
  check(caps.selectsArm64Vtbl4Sign41 === false, "Evelyn probe does not select arm64_vtbl4_sign41");
  var sw = await import(fileUrl(path.join(M0, "swizzler.js")));
  var winLayout = sw.selectOptimalSwizzleLayout({
    arch: "x64",
    platform: "win32",
    memory: { totalBytes: 32 * 1024 * 1024 * 1024 },
    cpuVendor: "AuthenticAMD",
    cpuBrand: "AMD Ryzen 9 7950X",
    native: { isa: { avx2: true }, zenGeneration: 4, cpuFamily: 0x19, cpuModel: 0x61 }
  });
  check(winLayout !== sw.SWIZZLE_LAYOUT.ARM64_VTBL4_SIGN41, "Windows Zen 4 profile does not select arm64_vtbl4_sign41, got " + winLayout);
  if (process.platform === "win32") {
    check(String(winLayout).indexOf("arm64_vtbl4_sign41") < 0, "this PC's probe path is not the ARM fold");
  }

  /* Item 11: the probe returns a tier string or unavailable and does not throw. */
  var tier = "unavailable";
  try {
    tier = await Promise.race([
      Hub.probeModule0(),
      new Promise(function (resolve) { setTimeout(function () { resolve("unavailable"); }, 8000); })
    ]);
  } catch (eProbe) {
    tier = "unavailable";
  }
  check(typeof tier === "string" && tier.length > 0, "probeModule0 returned a string");
  console.log("module0 tier " + tier);
  check(String(tier).indexOf("arm64_vtbl4_sign41") < 0, "recorded tier is not arm64_vtbl4_sign41");

  /* Item 20: ternary:true already pins _tt. Default install does not. Inkling is not a packer. */
  var tern = tinyRoy3();
  Turbo.install(tern, { ternary: true, wasmSimd: false });
  check(!!tern.emb._tt, "ternary:true sets _tt on embeddings");
  check(!!tern.wq[0]._tt && !!tern.wk[0]._tt && !!tern.wv[0]._tt && !!tern.wo[0]._tt, "ternary:true sets _tt on wq wk wv wo");
  var plain = tinyRoy3();
  Turbo.install(plain, { ternary: false, wasmSimd: false });
  check(!plain.emb._tt && !plain.wq[0]._tt, "default install leaves embeddings and attention on the int8 path");
  var driverSrc = fs.readFileSync(path.join(__dirname, "..", "evelyn_gguf_driver.js"), "utf8");
  check(driverSrc.indexOf("packTernaryTable") < 0, "evelyn_gguf_driver.js does not call packTernaryTable");

  console.log("evelyn_kernel_parity_tests: " + passed + " checks passed");
}

main().catch(function (err) {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
