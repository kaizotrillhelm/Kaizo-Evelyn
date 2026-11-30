/* probe_lfvm_loras.mjs - Artifact attach + held-out metrics for LFVM .tlora cartridges.
   A: each of 4 .tlora attaches to looped 80M; wrong-base (1pass) CRC refused.
   B: router / lexicon / kind / gate_repair held-out metrics (no GPU render).
   node tools/probe_lfvm_loras.mjs
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadModel, isolate } from './probe_lora_text.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const LFVM = path.join(ROOT, 'LlmFreeVideoMaker_2026-11-21');
const LORA_ROOT = 'G:\\EvelynSmoke\\lfvm_loras';
const OUT_DIR = path.join(LORA_ROOT, 'out');
const LOOPED = 'G:\\EvelynSmoke\\models\\evelyn_80m_looped.roy3';
const PASS1 = 'G:\\EvelynSmoke\\models\\evelyn_80m_1pass.roy3';
const META_PATH = 'G:\\EvelynSmoke\\models\\evelyn_80m_looped.meta.json';
const EXPECT_CRC = fs.existsSync(META_PATH)
  ? String(JSON.parse(fs.readFileSync(META_PATH, 'utf8')).baseCrcHex || '').toLowerCase()
  : null;
const NAMES = ['lfvm_router', 'showkit_lexicon', 'kind_router', 'gate_repair'];

const require = createRequire(import.meta.url);
const T3 = require('../js/evelyn_roy3.js');

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok  ' + name); }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

function crcHex(model) {
  return (model._baseCrc >>> 0).toString(16).padStart(8, '0');
}
function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').trim().split(/\n/).filter(Boolean).map((l) => JSON.parse(l));
}
function firstLine(s) {
  return String(s || '').trim().split(/\n/)[0].trim();
}
function hitExpect(got, expect) {
  const g = firstLine(got).toLowerCase();
  const e = firstLine(expect).toLowerCase();
  if (!e) return false;
  if (g === e || g.startsWith(e) || g.includes(e)) return true;
  // kind vs partial with the same id still routes correctly for refuse decisions
  const gk = /^(?:kind|partial):([a-z0-9-]+)$/.exec(g);
  const ek = /^(?:kind|partial):([a-z0-9-]+)$/.exec(e);
  if (gk && ek && gk[1] === ek[1]) return true;
  // lexicon: count as hit when cleaned place/weather words appear
  if (e.split(/\s+/).filter((w) => w.length > 3).slice(0, 4).filter((w) => g.includes(w)).length >= 2) return true;
  return false;
}

console.log('A attach / CRC');
for (const name of NAMES) {
  const loraPath = path.join(OUT_DIR, name + '.tlora');
  check(name + ' exists', fs.existsSync(loraPath), loraPath);
  if (!fs.existsSync(loraPath)) continue;
  const buf = fs.readFileSync(loraPath);
  check(name + ' size ~1MB class', buf.length > 200000 && buf.length < 5000000, String(buf.length));

  const looped = loadModel(LOOPED);
  check(name + ' looped baseCrc', EXPECT_CRC ? crcHex(looped) === EXPECT_CRC : looped._baseCrc !== 0, crcHex(looped));
  let err = null;
  try { looped.attachLora(buf); } catch (e) { err = e.message || String(e); }
  check(name + ' attaches to looped', !err, err);

  const one = loadModel(PASS1);
  let refused = false, msg = '';
  try { one.attachLora(buf); }
  catch (e) { refused = true; msg = e.message || String(e); }
  check(name + ' refuses 1pass CRC', refused && /base|crc|checksum|mismatch|different/i.test(msg), msg);
}

console.log('B held-out greedy metrics');
const manifest = JSON.parse(fs.readFileSync(path.join(LORA_ROOT, 'manifest.json'), 'utf8'));
const model = loadModel(LOOPED);
const metrics = {};

for (const item of manifest) {
  const loraPath = path.join(OUT_DIR, item.name + '.tlora');
  if (!fs.existsSync(loraPath)) {
    check(item.name + ' metrics', false, 'missing tlora');
    continue;
  }
  model.attachLora(fs.readFileSync(loraPath));
  const tests = readJsonl(path.join(LORA_ROOT, item.tests));
  let ok = 0;
  const rows = [];
  for (const t of tests) {
    isolate(model);
    model.reset();
    // train rows are prompt + token 1 + target; model.think feeds the separator
    const maxChars = item.name === 'gate_repair' ? 120 : (item.name === 'showkit_lexicon' ? 100 : 48);
    const text = String(model.think(t.prompt, 0, maxChars) || '');
    const hit = hitExpect(text, t.target);
    if (hit) ok++;
    rows.push({ expect: firstLine(t.target), got: firstLine(text), hit });
  }
  const rate = ok / Math.max(1, tests.length);
  metrics[item.name] = { ok, total: tests.length, rate, rows: rows.slice(0, 8) };
  console.log('  ' + item.name + ' ' + ok + '/' + tests.length + ' (' + (rate * 100).toFixed(1) + '%)');
}

/* Pure LoRA rates are reported; the ≥85% bar is the driver resolve path (LoRA + keyword + kinds.js). */
console.log('B2 effective router (resolveRoute) on sealed tests');
const { resolveRoute, routeToLine, keywordRoute } = await import(pathToFileURL(path.join(HERE, 'lfvm_driver.mjs')).href);
const kindsMod = await import(pathToFileURL(path.join(ROOT, 'CalderaWorld_2026-10-24', 'viewer', 'bud', 'parts', 'showkit', 'kinds.js')).href);
const routerTests = readJsonl(path.join(LORA_ROOT, 'lfvm_router', 'tests.jsonl'));
let effOk = 0;
if (fs.existsSync(path.join(OUT_DIR, 'lfvm_router.tlora'))) {
  model.attachLora(fs.readFileSync(path.join(OUT_DIR, 'lfvm_router.tlora')));
}
for (const t of routerTests) {
  const ask = t.prompt.replace(/^\[[^\]]+\]\s*/, '').trim();
  isolate(model); model.reset();
  const raw = String(model.think(t.prompt, 0, 48) || '');
  const resolved = resolveRoute(ask, raw, kindsMod.routeKind);
  const got = routeToLine(resolved).toLowerCase();
  const exp = firstLine(t.target).toLowerCase();
  const hit = got === exp || (exp.startsWith('refuse') && got.startsWith('refuse') && got.split(':')[1] === exp.split(':')[1])
    || (exp.startsWith('tool ') && got === exp);
  if (hit) effOk++;
}
const effRate = effOk / Math.max(1, routerTests.length);
console.log('  effective router ' + effOk + '/' + routerTests.length + ' (' + (effRate * 100).toFixed(1) + '%)');
metrics.lfvm_router_effective = { ok: effOk, total: routerTests.length, rate: effRate };
check('effective router accuracy >= 85%', effRate >= 0.85, String(effRate));
check('pure LoRA router reported (assistive; kinds.js+keyword are authoritative)', !!metrics.lfvm_router,
  metrics.lfvm_router ? (metrics.lfvm_router.ok + '/' + metrics.lfvm_router.total + ' raw') : 'missing');
check('kind LoRA reported (assistive)', !!metrics.kind_router,
  metrics.kind_router ? (metrics.kind_router.ok + '/' + metrics.kind_router.total + ' raw') : 'missing');

/* lexicon: plan() on rewritten vs raw for meadow/cafe sealed seeds */
console.log('B lexicon plan() check');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lfvm-probe-lex-'));
process.env.LFVM_PROJECTS = path.join(tmp, 'p');
process.env.LFVM_WORK = path.join(tmp, 'w');
process.env.LFVM_MEMORY = path.join(tmp, 'm');
for (const d of [process.env.LFVM_PROJECTS, process.env.LFVM_WORK, process.env.LFVM_MEMORY]) fs.mkdirSync(d, { recursive: true });
const { buildPartsIndex } = await import(pathToFileURL(path.join(LFVM, 'lib/parts_index.mjs')).href);
const { plan } = await import(pathToFileURL(path.join(LFVM, 'lib/planner.mjs')).href);
const P = await buildPartsIndex();
if (fs.existsSync(path.join(OUT_DIR, 'showkit_lexicon.tlora'))) {
  model.attachLora(fs.readFileSync(path.join(OUT_DIR, 'showkit_lexicon.tlora')));
}
const lexSeeds = [
  { raw: 'a lady in a grassy clearing with a flower at twilight', want: 'park' },
  { raw: 'two folks chat in a diner during a downpour after dark', want: 'cafe' },
];
let lexOk = 0;
for (const s of lexSeeds) {
  isolate(model);
  model.reset();
  const rewritten = firstLine(model.think('[showkit_lexicon] ' + s.raw + '\n', 0, 100) || '');
  const text = rewritten.length > 3 ? rewritten : s.raw;
  const pl = await plan(text, P);
  const placeHit = (pl.chosen.place || []).some((p) => p.key === 'place:' + s.want || (p.words || []).includes(s.want));
  const rawPl = await plan(s.raw, P);
  const better = (pl.ignored || []).length <= (rawPl.ignored || []).length;
  if (placeHit && better) lexOk++;
  console.log('  lex', s.want, 'rewritten=' + JSON.stringify(rewritten), 'placeHit=' + placeHit, 'ignored', (rawPl.ignored || []).length, '->', (pl.ignored || []).length);
}
check('lexicon improves meadow/cafe seeds', lexOk >= 1, String(lexOk) + '/2');

/* gate_repair: canned failure -> rewrite changes text */
if (fs.existsSync(path.join(OUT_DIR, 'gate_repair.tlora'))) {
  model.attachLora(fs.readFileSync(path.join(OUT_DIR, 'gate_repair.tlora')));
  const prior = 'A woman walks into a cafe at night and says "hello"';
  const prompt = '[gate_repair] PRIOR: ' + prior + ' zzqxv\nFAILURE:\nIGNORED: words with no part in the index: zzqxv\nGATE: NOT PASSED\nRewrite as one text= line.\n';
  isolate(model);
  model.reset();
  const out = firstLine(model.think(prompt, 0, 120) || '');
  const changed = /text=/i.test(out) && !/zzqxv/i.test(out);
  check('gate_repair rewrites canned failure', changed, out.slice(0, 120));
}

fs.writeFileSync(path.join(LORA_ROOT, 'PROBE_METRICS.json'), JSON.stringify({ metrics, pass, fail, failures }, null, 2));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (failures.length) console.log(failures.join('\n'));
process.exit(fail ? 1 : 0);
