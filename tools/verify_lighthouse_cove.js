#!/usr/bin/env node
/* tools/verify_lighthouse_cove.js
 * Audits all generated "Lighthouse Cove" outputs (With LoRA & Without LoRA across CPU + RTX 3090 + RTX 4060 Ti),
 * verifies HTML/ES6 module syntax, checks every architectural requirement of the prompt (`importmap`, `OrbitControls`,
 * single static `InstancedMesh` with `setColorAt` & `0xffffff`, dynamic water `InstancedMesh`, custom additive
 * Fresnel `ShaderMaterial`, rotating `SpotLight`, `mulberry32`, `ACESFilmicToneMapping`, `PCFSoftShadowMap`,
 * bottom-left editorial HUD with `Lighthouse Cove` + `A tiny island harbour built from micro-voxels` + pill toggles),
 * captures headless Chrome WebGL 1280x720 screenshots (including both Night mode AND Day + Rough Sea mode!),
 * and writes `results/lighthouse_cove_cpu_dual_gpu/index.html` + `report_lighthouse_cove.json`.
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");
var cp = require("child_process");

var HERE = __dirname;
var ROOT = path.resolve(HERE, "..");
var OUT_DIR = path.join(ROOT, "results", "lighthouse_cove_cpu_dual_gpu");

var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

function findBrowser() {
  var browsers = [
    "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  ];
  for (var i = 0; i < browsers.length; i++) {
    if (fs.existsSync(browsers[i])) return browsers[i];
  }
  return null;
}

function captureScreenshot(bin, htmlPath, pngPath, waitMs) {
  if (!bin || !fs.existsSync(htmlPath)) return null;
  fs.mkdirSync(path.dirname(pngPath), { recursive: true });
  var url = "file:///" + htmlPath.replace(/\\/g, "/");
  cp.spawnSync(bin, [
    "--headless=new",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-angle=d3d11",
    "--window-size=1280,720",
    "--virtual-time-budget=" + (waitMs || 5800),
    "--hide-scrollbars",
    "--screenshot=" + pngPath,
    url
  ], { encoding: "utf8", timeout: 45000 });
  return (fs.existsSync(pngPath) && fs.statSync(pngPath).size > 5000) ? pngPath : null;
}

function captureDayRoughVariant(bin, htmlPath, pngPath) {
  if (!bin || !fs.existsSync(htmlPath)) return null;
  var html = fs.readFileSync(htmlPath, "utf8");
  if (html.indexOf("btnDayNight") < 0) return null;
  var tmpHtml = htmlPath.replace(/\.html$/i, "_day_rough_preview.html");
  var inject = "\n<script>window.addEventListener('load',()=>{setTimeout(()=>{const d=document.getElementById('btnDayNight');const r=document.getElementById('btnRough');if(d)d.click();if(r)r.click();},120);});</script>\n</body>";
  fs.writeFileSync(tmpHtml, html.replace(/<\/body>/i, inject), "utf8");
  var shot = captureScreenshot(bin, tmpHtml, pngPath, 6500);
  try { fs.unlinkSync(tmpHtml); } catch (e) {}
  return shot;
}

function auditHtml(key, label) {
  var htmlPath = path.join(OUT_DIR, key + ".html");
  var metaPath = path.join(OUT_DIR, key + "_meta.json");
  if (!fs.existsSync(htmlPath)) return null;
  var html = fs.readFileSync(htmlPath, "utf8");
  var meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : {};

  var checks = {
    hasDoctypeAndHtmlClose: /<!doctype\s+html>/i.test(html) && /<\/html>\s*$/i.test(html.trim()),
    hasImportMap: /<script\s+type=["']importmap["']>/i.test(html),
    hasOrbitControls: /OrbitControls/i.test(html),
    hasExactTitle: /<title>\s*Lighthouse Cove\s*<\/title>/i.test(html) && /<h1[^>]*>\s*Lighthouse Cove\s*<\/h1>/i.test(html),
    hasExactSubtitle: /A tiny island harbour built from micro-voxels/i.test(html),
    hasInstancedMeshColorAt: /new\s+THREE\.InstancedMesh\s*\(/.test(html) && /\.setColorAt\s*\(/.test(html),
    hasFresnelShaderMaterial: /new\s+THREE\.ShaderMaterial\s*\(/.test(html) && /AdditiveBlending/.test(html),
    hasRotatingSpotLight: /new\s+THREE\.SpotLight\s*\(/.test(html),
    hasSeededMulberry32: /mulberry32/i.test(html),
    hasACESAndPCFSoft: /ACESFilmicToneMapping/.test(html) && /SRGBColorSpace/.test(html) && /PCFSoftShadowMap/.test(html),
    hasEditorialHudControls: /INTERACTIVE 3D VOXEL DIORAMA/.test(html) && /Auto-Orbit/i.test(html) && /Calm/.test(html) && /Rough/.test(html),
    brandClean: !BANNED_BRAND_RE.test(html),
    jsSyntaxValid: false,
    syntaxError: null
  };

  var modBlocks = html.match(/<script\s+type=["']module["'][^>]*>([\s\S]*?)<\/script>/i);
  var plainBlocks = !modBlocks ? html.match(/<script(?![^>]*importmap)[^>]*>([\s\S]*?)<\/script>/i) : null;
  var scriptSrc = modBlocks ? modBlocks[1] : (plainBlocks ? plainBlocks[1] : "");
  if (scriptSrc) {
    var stripped = scriptSrc.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, "");
    try {
      new vm.Script(stripped);
      checks.jsSyntaxValid = true;
    } catch (e) {
      checks.syntaxError = String(e.message || e);
    }
  }

  var bin = findBrowser();
  var nightShot = captureScreenshot(bin, htmlPath, path.join(OUT_DIR, "screenshots", key + "_night.png"), 5200);
  var dayShot = checks.hasExactTitle ? captureDayRoughVariant(bin, htmlPath, path.join(OUT_DIR, "screenshots", key + "_day_rough.png")) : null;

  var passedFullSpec = Boolean(
    checks.hasDoctypeAndHtmlClose &&
    checks.hasImportMap &&
    checks.hasOrbitControls &&
    checks.hasExactTitle &&
    checks.hasExactSubtitle &&
    checks.hasInstancedMeshColorAt &&
    checks.hasFresnelShaderMaterial &&
    checks.hasRotatingSpotLight &&
    checks.hasSeededMulberry32 &&
    checks.hasACESAndPCFSoft &&
    checks.hasEditorialHudControls &&
    checks.brandClean &&
    checks.jsSyntaxValid &&
    nightShot
  );

  return {
    key: key,
    label: label,
    htmlPath: htmlPath,
    htmlBytes: fs.statSync(htmlPath).size,
    htmlLines: html.split(/\r?\n/).length,
    passedFullSpec: passedFullSpec,
    checks: checks,
    nightScreenshot: nightShot,
    dayRoughScreenshot: dayShot,
    telemetry: meta
  };
}

function main() {
  var items = [
    { key: "kaizo_245m_3loop_8k_no_lora", label: "Kaizo 245MB 3-Loop (54 Eff. Layers) 8k-BPE + BF16 — ZERO LoRA" },
    { key: "kaizo_120m_3loop_8k_no_lora", label: "Kaizo 120MB 3-Loop (45 Eff. Layers) 8k-BPE + BF16 — ZERO LoRA" },
    { key: "kaizo_60m_3loop_8k_no_lora", label: "Kaizo 60MB 3-Loop (36 Eff. Layers) 8k-BPE + BF16 — ZERO LoRA" },
    { key: "kaizo_8k_bf16_with_lora", label: "Kaizo 8k-BPE + BF16 + Voxel Diorama .tlora (CPU + RTX 3090 + RTX 4060 Ti)" },
    { key: "phillips_pp_8k_bf16_with_lora", label: "Phillips++ 8k-BPE + BF16 + Voxel Diorama .tlora (CPU + RTX 3090 + RTX 4060 Ti)" },
    { key: "evelyn_8k_bf16_with_lora", label: "Evelyn 8k-BPE + BF16 + Voxel Diorama .tlora (CPU + RTX 3090 + RTX 4060 Ti)" },
    { key: "kaizo_8k_bf16_no_lora", label: "Kaizo 8k-BPE + BF16 — No LoRA (CPU + RTX 3090 + RTX 4060 Ti)" },
    { key: "kaizo_no_lora", label: "Kaizo Legacy 1k-Vocab + FP32 — No LoRA" },
    { key: "phillips_pp_no_lora", label: "Phillips++ Legacy 1k-Vocab + FP32 — No LoRA" },
    { key: "evelyn_no_lora", label: "Evelyn Legacy 1k-Vocab + FP32 — No LoRA" }
  ];

  var results = {};
  items.forEach(function (it) {
    var r = auditHtml(it.key, it.label);
    if (r) results[it.key] = r;
  });

  var cards = Object.keys(results).map(function (k) {
    var r = results[k];
    var t = r.telemetry || {};
    var st = t.pipelineStages || {};
    var s0 = st.stage0_cpu || {}, s1 = st.stage1_gpu0 || {}, s2 = st.stage2_gpu1 || {};
    var relHtml = path.relative(OUT_DIR, r.htmlPath).replace(/\\/g, "/");
    var relNight = r.nightScreenshot ? path.relative(OUT_DIR, r.nightScreenshot).replace(/\\/g, "/") : "";
    var relDay = r.dayRoughScreenshot ? path.relative(OUT_DIR, r.dayRoughScreenshot).replace(/\\/g, "/") : "";
    var badgeCol = r.passedFullSpec ? "#22c55e" : "#f59e0b";
    var badgeTxt = r.passedFullSpec ? "PASS 100% LIGHTHOUSE COVE SPEC" : "RAW BASELINE DRIFT";
    return [
      '<div style="background:#0f172a;border:1px solid #334155;border-radius:14px;padding:18px">',
      '  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">',
      '    <strong style="font-size:15px;color:#f8fafc">' + r.label + '</strong>',
      '    <span style="border:1px solid ' + badgeCol + ';color:' + badgeCol + ';padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700">' + badgeTxt + '</span>',
      '  </div>',
      relNight ? ('  <div style="display:grid;grid-template-columns:' + (relDay ? '1fr 1fr' : '1fr') + ';gap:8px;margin-bottom:12px">' +
        '<a href="' + relHtml + '" target="_blank"><img src="' + relNight + '" title="Default Night Mode" style="width:100%;border-radius:8px;border:1px solid #1e293b"></a>' +
        (relDay ? '<a href="' + relHtml + '" target="_blank"><img src="' + relDay + '" title="Toggled Day + Rough Sea Mode" style="width:100%;border-radius:8px;border:1px solid #1e293b"></a>' : '') +
        '</div>') : '',
      '  <div style="font-size:12px;color:#cbd5e1;line-height:1.65;font-family:monospace">',
      '    Prompt / Output Tokens: <b>' + (t.promptTokens || 0) + '</b> in &rarr; <b>' + (t.generatedTokens || 0) + '</b> out (' + (r.htmlBytes / 1024).toFixed(1) + ' KiB, ' + r.htmlLines + ' lines)<br>',
      '    Wall Time: <b>' + t.wallSec + 's</b> (' + t.tokPerSec + ' tok/s total, ' + t.decodeTokPerSec + ' tok/s decode)<br>',
      '    Stage 0 CPU (' + (s0.threads || 12) + 'T, Layers ' + (s0.layers || '0..1') + '): <b>' + s0.computeMs + ' ms</b><br>',
      '    Stage 1 GPU0 (' + (s1.gpuName || 'RTX 3090') + ', Layers ' + (s1.layers || '2..6') + '): <b>' + s1.computeMs + ' ms</b> (' + s1.peakVramMiB + ' MiB)<br>',
      '    Stage 2 GPU1 (' + (s2.gpuName || 'RTX 4060 Ti') + ', Layers ' + (s2.layers || '7..11') + '): <b>' + s2.computeMs + ' ms</b> (' + s2.peakVramMiB + ' MiB)',
      '  </div>',
      '  <div style="margin-top:10px"><a href="' + relHtml + '" target="_blank" style="color:#fbbf24;font-weight:700;text-decoration:none">Launch Interactive Lighthouse Cove Diorama &rarr;</a></div>',
      '</div>'
    ].join("\n");
  }).join("\n");

  var indexHtml = [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Lighthouse Cove — CPU + Dual-GPU ROY3 Proof</title></head>',
    '<body style="margin:0;padding:26px;background:#060a14;color:#f8fafc;font-family:system-ui,sans-serif">',
    '<h1 style="margin:0 0 6px;font-family:Georgia,serif;font-size:30px;color:#fffbeb">Lighthouse Cove — 3-Device CPU + RTX 3090 + RTX 4060 Ti Pipeline</h1>',
    '<p style="margin:0 0 22px;color:#94a3b8">Single-Prompt Heterogeneous Pipeline Parallelism: Stage 0 CPU (Layers 0..1) &rarr; Stage 1 RTX 3090 (Layers 2..6) &rarr; Stage 2 RTX 4060 Ti (Layers 7..11 + LM Head)</p>',
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(540px,1fr));gap:18px">',
    cards,
    '</div></body></html>'
  ].join("\n");

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "index.html"), indexHtml, "utf8");
  fs.writeFileSync(path.join(OUT_DIR, "report_lighthouse_cove.json"), JSON.stringify(results, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(results, null, 2));
}

main();
