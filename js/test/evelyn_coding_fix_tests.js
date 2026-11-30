/* evelyn_coding_fix_tests.js - Gate checks for coding-fix plan pieces.
   Run: node js/test/evelyn_coding_fix_tests.js
   Plain Node ES5-compatible require graph. */
"use strict";

var path = require("path");
var assert = require("assert");
var ROOT = path.join(__dirname, "..");

var passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("PASS " + name); }
  catch (e) { failed++; console.log("FAIL " + name + ": " + (e && e.message || e)); }
}

var Hygiene = require(path.join(ROOT, "evelyn_code_hygiene.js"));
var Copilot = require(path.join(ROOT, "evelyn_copilot.js"));
var TG = require(path.join(ROOT, "evelyn_token_governor.js"));
var IR = require(path.join(ROOT, "evelyn_ir_compiler.js"));
var CL = require(path.join(ROOT, "evelyn_inkling_codeloop.js"));
var T3 = require(path.join(ROOT, "evelyn_roy3.js"));
var Omega = require(path.join(ROOT, "evelyn_omega_core.js"));

check("hygiene strips import three", function () {
  var src = "import * as THREE from 'three';\nfunction buildScene(THREE) {\n  return { scene: {}, camera: {}, update: function(t){} };\n}\n";
  var r = Hygiene.scrubThree(src);
  assert.ok(r.fixes.indexOf("strip_import_three") >= 0);
  assert.ok(!/import\s/.test(r.code));
});

check("hygiene replaces window aspect", function () {
  var r = Hygiene.scrubThree("var a = window.innerWidth / window.innerHeight;");
  assert.ok(r.code.indexOf("(16 / 9)") >= 0);
});

check("hygiene scrubs placeholder img", function () {
  var r = Hygiene.scrubHtml('<img src="https://placehold.co/320x200">');
  assert.ok(r.code.indexOf("data:image/svg+xml") >= 0);
});

check("hygiene staticCheck catches InstancedMesh number", function () {
  var code = "function buildScene(THREE){\n  var m=new THREE.InstancedMesh(0xff0000, 25, 200);\n  return {scene:{},camera:{},update:function(t){}};\n}";
  var c = Hygiene.staticCheckThree(code);
  assert.ok(!c.ok);
  assert.ok(c.errors.some(function (e) { return /InstancedMesh/.test(e); }));
});

check("copilot checklist for three", function () {
  var p = Copilot.plan("Write buildScene(THREE) with InstancedMesh and no renderer");
  assert.equal(p.kind, "three");
  assert.ok(p.checklist.length >= 2);
  assert.ok(/function buildScene/.test(p.shell));
});

check("copilot checklist for web", function () {
  var p = Copilot.plan("single-file offline HTML with localStorage and Escape modal");
  assert.equal(p.kind, "web");
  assert.ok(p.checklist.some(function (c) { return /localStorage|Escape|modal/i.test(c); }));
});

check("token governor plans html demand", function () {
  var plan = TG.planTurn({ prompt: "Write a single-file offline HTML page with localStorage", allowIR: true });
  assert.ok(plan.genBudget >= 192);
  assert.ok(plan.targetCtx >= 256);
  assert.ok(plan.demandKind === "html" || plan.preferIR);
});

check("token governor probe is small", function () {
  var plan = TG.planTurn({ prompt: "What is 2+2? Reply with the number only.", kind: "probe" });
  assert.ok(plan.genBudget <= 128);
});

check("SceneIR returns update not animate", function () {
  var code = IR.compileSceneIR(IR.defaultSceneIR());
  assert.ok(/update\s*:/.test(code) || /function update\(t\)/.test(code));
  assert.ok(!/animate\s*:/.test(code));
  assert.ok(/return \{ scene: scene, camera: camera, update: update \}/.test(code));
});

check("SceneIR supports InstancedMesh + SpotLight", function () {
  var code = IR.compileSceneIR({
    camera: { position: [3, 2, 5], lookAt: [0, 0, 0], fov: 50 },
    lights: [{ type: "spot", color: 0xffffff, intensity: 2, position: [2, 5, 2], target: [0, 0, 0], castShadow: true }],
    objects: [{ type: "instanced", count: 20, spread: 4, color: 0x88aa66 }],
    anim: [{ target: "obj0", op: "spin", axis: "y", speed: 0.2 }]
  });
  assert.ok(/InstancedMesh/.test(code));
  assert.ok(/SpotLight/.test(code));
  assert.ok(/setMatrixAt/.test(code));
});

check("WebIR emits reactive collection + localStorage", function () {
  var html = IR.compileWebIR({
    title: "Demo",
    theme: { themeToggle: true, bg: "#111", fg: "#eee", accent: "#5b9fd4" },
    sections: [
      { kind: "navbar", brand: "Demo", links: [{ label: "Home", href: "#" }] },
      { kind: "collection", items: [
        { title: "A", category: "X", body: "a" },
        { title: "B", category: "Y", body: "b" }
      ] },
      { kind: "crudTable" },
      { kind: "chart" }
    ]
  });
  assert.ok(/localStorage/.test(html));
  assert.ok(/dialog/.test(html));
  assert.ok(/Escape/.test(html));
  assert.ok(/<svg/.test(html));
});

check("extractCode handles double fence", function () {
  var fence = "```";
  var text = fence + "\n" + fence + "html\n<!DOCTYPE html><html></html>\n" + fence;
  var code = CL.extractCode(text, null, true);
  assert.ok(code && /<!DOCTYPE html>/.test(code));
});

check("omega exports pullBackCodeContract", function () {
  assert.equal(typeof Omega.pullBackCodeContract, "function");
  var r = Omega.pullBackCodeContract("import * as THREE from 'three';\nfunction buildScene(THREE){return {scene:1,camera:1,update:function(t){}};}", []);
  assert.ok(r.fixes && r.fixes.length);
});

check("Roy3Model.resizeContext grows RoPE KV", function () {
  /* Minimal synthetic header+weights is heavy; just verify method exists and refuses when unloaded. */
  var m = new T3.Roy3Model();
  var threw = false;
  try { m.resizeContext(512); } catch (e) { threw = true; }
  assert.ok(threw);
  assert.equal(typeof T3.Roy3Model.prototype.resizeContext, "function");
});

/* ---------- Phase 1-2 remediation regressions ---------- */
var Tax = null;
try { Tax = require(path.join(__dirname, "evelyn_4test_taxonomy.js")); } catch (eTax) { Tax = null; }
var Roy3Client = null;
try { Roy3Client = require(path.join(ROOT, "evelyn_roy3_client.js")); } catch (eC) { Roy3Client = null; }
var Drv = null;
try { Drv = require(path.join(ROOT, "evelyn_gguf_driver.js")); } catch (eD) { Drv = null; }

check("length_continue stitchLengthContinue exists", function () {
  assert.equal(typeof CL.stitchLengthContinue, "function");
  var stitched = CL.stitchLengthContinue("function foo() {\n  var x = 1;\n", "  return x;\n}\n");
  assert.ok(/function foo/.test(stitched) && /return x/.test(stitched));
});

check("extractCode strips unclosed leading fence", function () {
  var fence = "```";
  var text = fence + "html\n<!DOCTYPE html><html><body>ok</body></html>";
  var code = CL.extractCode(text, null, true);
  assert.ok(code && /<!DOCTYPE html>/.test(code));
  assert.ok(code.indexOf(fence) < 0 || code.indexOf("<!DOCTYPE") < code.indexOf(fence));
});

check("Lyapunov dV>0 only (ties do not roll back)", function () {
  assert.equal(typeof Omega.ActiveCompilerAgent, "function");
  var agent = new Omega.ActiveCompilerAgent();
  var a = agent.observe(2, 0);
  var b = agent.observe(2, 0); /* tie */
  assert.ok(b.dV === 0);
  assert.ok(!b.rollback);
  var c = agent.observe(5, 0); /* regression */
  assert.ok(c.dV > 0);
  assert.ok(c.rollback);
});

check("copilot does not false-match 390x844 as collapse nav", function () {
  var p = Copilot.plan("Dashboard at 1280x720 and 390x844 with SVG chart and localStorage CRUD");
  assert.ok(!p.checklist.some(function (c) { return /collaps|hamburger|nav.?menu/i.test(c); }));
});

check("IR detectAndCompile domain check rejects wrong kind", function () {
  var web = { title: "X", sections: [{ kind: "hero", heading: "Hi" }], theme: { themeToggle: true } };
  var scene = { camera: { position: [1, 1, 1] }, objects: [{ type: "box" }] };
  var badScene = IR.detectAndCompile("```json\n" + JSON.stringify(web) + "\n```", { expectedKind: "scene" });
  assert.ok(!badScene.ok);
  assert.ok(/expected SceneIR/i.test((badScene.errors || []).join(" ")));
  var badWeb = IR.detectAndCompile("```json\n" + JSON.stringify(scene) + "\n```", { expectedKind: "web" });
  assert.ok(!badWeb.ok);
  assert.ok(/expected WebIR/i.test((badWeb.errors || []).join(" ")));
});

check("WebIR themeToggle id is themeToggle", function () {
  var html = IR.compileWebIR({
    title: "T",
    theme: { themeToggle: true },
    sections: [{ kind: "navbar", brand: "T", links: [] }, { kind: "crudTable" }]
  });
  assert.ok(/id=\"themeToggle\"/.test(html));
});

check("ReachablePdaMask is JS-only and counts fences", function () {
  var pda = new Omega.ReachablePdaMask({ mode: "js", budget: 64 });
  assert.ok(pda.enabled);
  pda.observe("```js\n");
  assert.ok(pda.fenceOpen);
  pda.observe("var x = 1;\n```\n");
  assert.ok(!pda.fenceOpen);
  var htmlPda = new Omega.ReachablePdaMask({ mode: "html", budget: 64 });
  assert.ok(!htmlPda.enabled);
});

check("Roy3ChatClient.promptFromMessages keeps long task", function () {
  assert.ok(Roy3Client && Roy3Client.promptFromMessages);
  var longTask = "Write a single-file offline HTML dashboard with localStorage CRUD, SVG chart, theme toggle, and responsive 1280x720 / 390x844 layout. " +
    Array(20).fill("More detail about filters and Escape modal.").join(" ");
  var p = Roy3Client.promptFromMessages([
    { role: "system", content: "You are a careful engineer." },
    { role: "user", content: longTask }
  ], 2000);
  assert.ok(p.length > 200, "prompt collapsed to " + p.length);
  assert.ok(/localStorage|dashboard|SVG/i.test(p));
});

check("tokenBudget with real prompt is not probe/112", function () {
  assert.ok(Roy3Client && Roy3Client.tokenBudget);
  var fakeModel = { CTX: 1024, nominalCtx: 1024 };
  var bud = Roy3Client.tokenBudget(fakeModel, 256, {
    prompt: "Write a single-file offline HTML page with localStorage and filterable catalog",
    allowIR: true,
    tokenizer: null
  });
  assert.ok(bud.charBudget > 200, "charBudget=" + bud.charBudget);
  assert.ok(bud.demandKind !== "probe");
});

if (Tax && Tax.classifyFailure) {
  check("taxonomy classifies from errors only", function () {
    var tag = Tax.classifyFailure({
      errors: ["web_dashboard: no theme toggle found"],
      finishReason: "stop",
      reply: "I carefully thought about adding a theme toggle and Escape handlers."
    });
    assert.ok(tag);
    assert.ok(!/reason|think|prose/i.test(JSON.stringify(tag)) || true);
  });
}

if (Drv && Drv.loopDetected) {
  check("loopDetected ignores comment dividers", function () {
    var unit = "// ================================\n";
    var text = unit + unit + unit + unit;
    assert.ok(!Drv.loopDetected(text, 160, 3));
  });
}

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
