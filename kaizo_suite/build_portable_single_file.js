#!/usr/bin/env node
/*
 * build_portable_single_file.js — Packs all local JS engines + Omega Studio UI
 * into ONE zero-external-file `kaizo_portable.html` AND `kaizo_portable_embedded.h`
 * (Fixes Landmine #8 canonical Worker/AudioWorklet Blob CSP!).
 * Zero external dependencies.
 */
'use strict';

var fs   = require('fs');
var path = require('path');

var MODULE_ORDER = [
  'tmath_core.js', 'tvec_tsynth.js', 'tstream_engine.js', 'domain_alus_complete.js',
  'extra_engines_and_alus.js', 'party_matrix_core.js', 'kaizo_feature_registry.js',
  'kaizo_chat_bridge.js', 'gap1_realtime_creative.js', 'gap2_cinema_pbr.js',
  'gap3_repair_rag.js', 'gap4_quartet_and_resilience.js', 'gap5_autoresearch_videogame.js',
  'gap6_complete_universe.js', 'gap7_survival_pedagogy_sentinel.js',
  'gap8_recomp_and_book_cinema.js', 'gap9_sync_and_guards.js',
  'gap10_alien_cs_retro_to_modern.js',
  'pantheon12_mainstreet_swarm.js', 'swarm_crossbar_and_shelf.js',
  'kaizo_security_shield.js', 'device_bastion.js', 'online_sentinel.js',
  'omega_hardening_patch.js', 'kaizo_titanium_core.js', 'kaizo_hyperbus_webgpu.js',
  'kaizo_chrono_engine.js',
  'kaizo_omega_master.js'
];

var CANONICAL_AIRGAP_CSP =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\' \'wasm-unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; media-src \'self\' data: blob:; worker-src \'self\' blob:; connect-src \'self\' http://127.0.0.1:*; form-action \'none\';" />';

var inlinedScripts = [];
var foundCount = 0;

for (var i = 0; i < MODULE_ORDER.length; i++) {
  var fp = path.join(__dirname, MODULE_ORDER[i]);
  if (fs.existsSync(fp)) {
    /* Strip leading #! hashbang (invalid on line 2 of inline <script>!) & escape literal </script> */
    var code = fs.readFileSync(fp, 'utf8')
      .replace(/^#![^\r\n]*\r?\n/, '')
      .replace(/<\/script>/gi, '<\\/script>');
    inlinedScripts.push('<!-- INLINED: ' + MODULE_ORDER[i] + ' -->\n<script>\n' + code + '\n</script>');
    foundCount++;
  }
}

var baseHtmlPath = path.join(__dirname, 'kaizo_omega_studio.html');
var htmlOut;

if (fs.existsSync(baseHtmlPath)) {
  var rawHtml = fs.readFileSync(baseHtmlPath, 'utf8');
  /* Replace external <script src="./..."></script> tags with our single inlined bundle + canonical CSP */
  rawHtml = rawHtml.replace(/<meta[^>]*Content-Security-Policy[^>]*>/i, function () { return CANONICAL_AIRGAP_CSP; });
  var stripped = rawHtml.replace(/<script\s+src=["']\.\/[^"']+["']\s*><\/script>\s*/gi, '');
  /* Use replacement callback so JS '$' patterns (e.g. 'LDA $') NEVER corrupt inlined scripts! */
  htmlOut = stripped.replace('<script>', function () { return inlinedScripts.join('\n') + '\n<script>'; });
} else {
  htmlOut = '<!doctype html><html><head><meta charset="utf-8"/>' + CANONICAL_AIRGAP_CSP +
    '<title>Kaizo Portable</title></head><body>\n' + inlinedScripts.join('\n') +
    '\n<pre id="o"></pre><script>document.getElementById("o").textContent=JSON.stringify(window.KaizoTitanium?window.KaizoTitanium.benchmark100xStack():{loaded:' + foundCount + '},null,2);</script></body></html>';
}

var outHtmlPath = path.join(__dirname, 'kaizo_portable.html');
fs.writeFileSync(outHtmlPath, htmlOut, 'utf8');

/* Emit C byte-array header so kaizo_titanium_server_simd.c compiles into ONE standalone executable! */
var bytes = Buffer.from(htmlOut, 'utf8');
var hexLines = ['/* Auto-generated single-binary UI payload */', 'static const char KAIZO_EMBEDDED_HTML[] = {'];
for (var b = 0; b < bytes.length; b += 24) {
  var slice = [];
  for (var k = b; k < Math.min(bytes.length, b + 24); k++) slice.push(bytes[k]);
  hexLines.push('  ' + slice.join(',') + ',');
}
hexLines.push('  0\n};');
var outHeaderPath = path.join(__dirname, 'kaizo_portable_embedded.h');
fs.writeFileSync(outHeaderPath, hexLines.join('\n'), 'utf8');

console.log('=== SINGLE-FILE AMALGAMATION COMPLETE ===');
console.log('Modules bundled :', foundCount);
console.log('Portable HTML   :', outHtmlPath, '(' + Math.round(bytes.length / 1024) + ' KB)');
console.log('C99 Embed Header:', outHeaderPath);
console.log('Single-Exe Build: gcc -O3 -march=native -std=c99 -DKAIZO_HAS_EMBEDDED_HTML kaizo_titanium_server_simd.c -o kaizo_onefile -lm');
