/* build_lfvm_lora_pairs.mjs - Seed train/tests jsonl for four LFVM driver .tlora cartridges.
   Verifies targets against real LFVM plan_video / make_video / gate_spec / routeKind in a temp LFVM_* dir
   (same isolation as LlmFreeVideoMaker_2026-11-21/tests/test_creator.mjs). Does not train and does not touch
   the program's own projects folder.
   Run: node Evelyn_2026-11-22/tools/build_lfvm_lora_pairs.mjs
   Writes: G:\EvelynSmoke\lfvm_loras\{lfvm_router,showkit_lexicon,kind_router,gate_repair}\{train,tests}.jsonl
           G:\EvelynSmoke\lfvm_loras\manifest.json
           G:\EvelynSmoke\lfvm_loras\heldout_sealed.json
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const LFVM = path.join(ROOT, 'LlmFreeVideoMaker_2026-11-21');
const OUT = 'G:\\EvelynSmoke\\lfvm_loras';
const KINDS_PATH = path.join(ROOT, 'CalderaWorld_2026-10-24', 'viewer', 'bud', 'parts', 'showkit', 'kinds.js');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lfvm-lora-pairs-'));
process.env.LFVM_PROJECTS = path.join(TMP, 'projects');
process.env.LFVM_WORK = path.join(TMP, 'work');
process.env.LFVM_MEMORY = path.join(TMP, 'memory');
for (const d of [process.env.LFVM_PROJECTS, process.env.LFVM_WORK, process.env.LFVM_MEMORY]) {
  fs.mkdirSync(d, { recursive: true });
}

const imp = (rel) => import(pathToFileURL(path.join(LFVM, rel)).href);
const kindsMod = await import(pathToFileURL(KINDS_PATH).href);
const { byName, TOOLS } = await imp('lib/api.mjs');
const { buildPartsIndex } = await imp('lib/parts_index.mjs');
const { plan } = await imp('lib/planner.mjs');
const { make, report } = await imp('lib/creator.mjs');

const P = await buildPartsIndex();
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));
const ROUTER_TOOLS = ['make_video', 'plan_video', 'search_parts', 'gate_spec', 'edit_spec', 'get_job'];
const MADE_KINDS = kindsMod.KINDS.filter((k) => k.status === 'made');
const PARTIAL_KINDS = kindsMod.KINDS.filter((k) => k.status === 'partial');

const FEMALE = [...P.items.values()].filter((v) => v.cat === 'char' && v.sex === 'F').map((v) => v.label);
const MALE = [...P.items.values()].filter((v) => v.cat === 'char' && v.sex === 'M').map((v) => v.label);
const PLACES = [...P.items.values()].filter((v) => v.cat === 'place').map((v) => v.label);
const LOOKS = [...P.items.values()].filter((v) => v.cat === 'look').slice(0, 24).map((v) => v.label);

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
}
function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}
function promptWrap(tag, ask) {
  return '[' + tag + '] ' + ask.trim() + '\n';
}
function parseRouterLine(line) {
  const t = String(line || '').trim();
  const refuse = /^REFUSE\s+partial:([a-z0-9-]+)\s*$/i.exec(t);
  if (refuse) return { kind: 'refuse', id: refuse[1].toLowerCase() };
  const tool = /^TOOL\s+([a-z_]+)\s*$/i.exec(t);
  if (tool && TOOL_NAMES.has(tool[1])) return { kind: 'tool', id: tool[1] };
  return null;
}
function ignoredCount(planObj) {
  return (planObj.ignored || []).length;
}
function placeHit(planObj, want) {
  return (planObj.chosen.place || []).some((p) => p.key === 'place:' + want || (p.words || []).includes(want));
}
function charHit(planObj, name) {
  const up = String(name).toUpperCase().replace(/\s+/g, '_');
  return (planObj.options.cast || []).some((c) => c === up || c.includes(up.split('_')[0]))
    || (planObj.chosen.char || []).some((c) => c.label.toLowerCase() === String(name).toLowerCase());
}

/* ---------- sealed held-out prompts (never in train) ---------- */
const SEALED = [
  { ask: 'a woman holding a flower in a meadow', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'punk band plays a fast song in a garage', route: 'make_video', kind: 'music-video', status: 'made' },
  { ask: 'two people talk in a cafe in the rain at night', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'a vertical short of a girl waving on a street', route: 'refuse', kind: 'short-vertical', status: 'partial' },
  { ask: 'how to bake a cake step by step', route: 'refuse', kind: 'tutorial', status: 'partial' },
  { ask: 'tutorial: how to use this app', route: 'refuse', kind: 'tutorial', status: 'partial' },
  { ask: 'breaking news report about the storm', route: 'refuse', kind: 'news-package', status: 'partial' },
  { ask: 'anime girl runs through a park at dusk', route: 'make_video', kind: 'animation-short', status: 'made' },
  { ask: 'Evelyn says "Is this seat taken?" in a cafe', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'plan a music video of a band on a rooftop', route: 'plan_video', kind: 'music-video', status: 'made' },
  { ask: 'search parts for rain night cafe', route: 'search_parts', kind: null, status: null },
  { ask: 'gate the last spec again', route: 'gate_spec', kind: null, status: null },
  { ask: 'get the job for my last video', route: 'get_job', kind: null, status: null },
  { ask: 'edit the spec to fix the ignored word', route: 'edit_spec', kind: null, status: null },
  { ask: 'a drama confession in a kitchen at night', route: 'make_video', kind: 'drama-scene', status: 'made' },
  { ask: 'comedy sketch of two men arguing on a street', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'aesthetic looks styles compare the same scene', route: 'make_video', kind: 'looks-demo', status: 'made' },
  { ask: 'shot script of a tense hallway talk', route: 'make_video', kind: 'shot-script', status: 'made' },
  { ask: 'documentary about the history of the caldera', route: 'refuse', kind: 'documentary', status: 'partial' },
  { ask: 'recipe for banana bread in a kitchen', route: 'refuse', kind: 'cooking', status: 'partial' },
  { ask: 'a man waves in the fog at dawn on a beach', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'Candor and Elias walk through a forest in the snow', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'interview with a mayor about the bridge', route: 'refuse', kind: 'interview', status: 'partial' },
  { ask: 'product ad for a soft drink on a beach', route: 'refuse', kind: 'product-ad', status: 'partial' },
  { ask: 'travel video of a trip through the city', route: 'refuse', kind: 'travel', status: 'partial' },
  { ask: 'podcast clip about sleep habits', route: 'refuse', kind: 'podcast-clip', status: 'partial' },
  { ask: 'game trailer for a boss fight level', route: 'refuse', kind: 'game-trailer', status: 'partial' },
  { ask: 'vlog day in the life on a rooftop', route: 'refuse', kind: 'vlog', status: 'partial' },
  { ask: 'seamless loop of a spinning logo', route: 'refuse', kind: 'loop', status: 'partial' },
  { ask: 'lyric video with words on screen', route: 'refuse', kind: 'lyric-video', status: 'partial' },
  { ask: 'trailer teaser coming soon for a drama', route: 'refuse', kind: 'trailer', status: 'partial' },
  { ask: 'explainer: how rain forms', route: 'refuse', kind: 'explainer', status: 'partial' },
  { ask: 'sports highlight of a goal', route: 'refuse', kind: 'sports-highlight', status: 'partial' },
  { ask: 'chase ride through the streets at night', route: 'refuse', kind: 'chase', status: 'partial' },
  { ask: 'concert film of an arena show', route: 'refuse', kind: 'concert-film', status: 'partial' },
  { ask: 'event recap of a wedding party', route: 'refuse', kind: 'event-recap', status: 'partial' },
  { ask: 'photo slideshow of memories', route: 'refuse', kind: 'slideshow', status: 'partial' },
  { ask: 'logo sting intro title card', route: 'refuse', kind: 'logo-sting', status: 'partial' },
  { ask: 'a woman in a dress sits in a park and waves', route: 'make_video', kind: 'sketch', status: 'made' },
  { ask: 'Sally High sings a ballad on a hill at sunset', route: 'make_video', kind: 'music-video', status: 'made' },
];
const SEALED_ASKS = new Set(SEALED.map((s) => s.ask.toLowerCase()));

/* ---------- synonym / cleanup tables for lexicon ---------- */
const MESSY_PLACE = [
  ['meadow', 'park'], ['grassy clearing', 'park'], ['flower garden', 'park'],
  ['diner', 'cafe'], ['coffee shop', 'cafe'], ['bistro', 'cafe'],
  ['boulevard', 'street'], ['avenue', 'street'], ['alley', 'street'],
  ['woods', 'forest'], ['jungle path', 'forest'],
  ['shore', 'beach'], ['seaside', 'beach'],
  ['grassland', 'field'], ['open plain', 'field'],
  ['rooftop terrace', 'rooftop'], ['flat roof', 'rooftop'],
  ['kitchenette', 'kitchen'], ['galley', 'kitchen'],
  ['office lobby', 'office'], ['cubicle farm', 'office'],
  ['living room', 'room'], ['bedroom', 'room'],
  ['harbor bay', 'bay'], ['cove', 'bay'],
  ['hilltop', 'hill'], ['ridge', 'hill'],
];
const MESSY_TOD = [
  ['midnight', 'night'], ['after dark', 'night'], ['late evening', 'night'],
  ['noon', 'day'], ['midday', 'day'], ['afternoon', 'day'],
  ['sunrise', 'dawn'], ['first light', 'dawn'],
  ['golden hour', 'sunset'], ['sundown', 'sunset'],
  ['twilight', 'dusk'], ['gloaming', 'dusk'],
];
const MESSY_WEATHER = [
  ['downpour', 'rain'], ['drizzle', 'rain'], ['stormy', 'rain'],
  ['blizzard', 'snow'], ['snowfall', 'snow'],
  ['misty', 'fog'], ['haze', 'fog'],
  ['gusty', 'wind'], ['breezy', 'wind'],
  ['sunny and clear', 'clear'],
];
const MESSY_PERSON = [
  ['lady', () => pick(FEMALE)], ['woman', () => pick(FEMALE)], ['girl', () => pick(FEMALE)],
  ['man', () => pick(MALE)], ['guy', () => pick(MALE)], ['fellow', () => pick(MALE)],
];
const MESSY_LOOK = [
  ['anime style', 'anime cartoon look'],
  ['pencil sketch look', 'Pencil sketch look'],
  ['cel shaded look', 'Cel-shaded 3D look'],
  ['pixel art look', 'Pixel art look'],
  ['neon synthwave look', 'Neon synthwave vector look'],
];

let _rng = 0xC0FFEE;
function rnd() {
  _rng = (_rng * 1664525 + 1013904223) >>> 0;
  return _rng / 0x100000000;
}
function pick(arr) {
  return arr[Math.floor(rnd() * arr.length)];
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/* ---------- seed asks ---------- */
function seedConversational() {
  const asks = [];
  const actions = [
    'walks into', 'sits in', 'waves in', 'runs through', 'stands in',
    'says "hello" in', 'argues in', 'dances in', 'reads in', 'waits in',
  ];
  for (const place of PLACES) {
    for (const tod of ['night', 'day', 'dusk', 'dawn', 'sunset']) {
      for (const weather of ['', ' in the rain', ' in the fog', ' in the snow', ' in the wind']) {
        if (asks.length > 90) break;
        const who = pick([...FEMALE, ...MALE, 'a woman', 'a man']);
        asks.push(who + ' ' + pick(actions) + ' a ' + place + ' at ' + tod + weather);
      }
    }
  }
  for (const k of MADE_KINDS) {
    const w = k.words[0];
    asks.push('make a ' + w + ' of people talking in a cafe');
    asks.push('I want a ' + w + ' set in a park at night');
  }
  for (const k of PARTIAL_KINDS) {
    asks.push('please make a ' + k.words[0] + ' about baking');
    asks.push('can you do a ' + k.name.toLowerCase() + ' for me');
  }
  asks.push(
    'make me a video of a woman in a meadow with a flower',
    'film two friends chatting in a cafe in the rain',
    'music video of a punk band in a garage',
    'anime cartoon of Evelyn running in a park',
    'vertical portrait video of a girl on a street',
    'plan this first: a man waves on a beach at dawn',
    'just plan a night cafe scene, do not make it yet',
    'search the parts index for fog forest dawn',
    'what parts match rain street night',
    'run the gates on my last show again',
    'gate_spec on the cafe one',
    'pull the job file for the last make',
    'get_job please',
    'fix the ignored word with edit_spec',
    'replace one block in the spec',
    'how to bake a cake',
    'tutorial how to install drivers',
    'news headline about the flood',
    'zzzzq orphan word in a cafe at night',
    'a woman walks into a cafe and says "Is this seat taken?"',
  );
  return [...new Set(asks.map((a) => a.trim()).filter(Boolean))];
}

function routeForAsk(ask) {
  const t = ask.toLowerCase();
  if (/\b(plan this|just plan|plan a|plan_video|pre-flight|do not make)\b/.test(t)) return 'plan_video';
  if (/\b(search parts|search the parts|what parts match|search_parts)\b/.test(t)) return 'search_parts';
  if (/\b(gate_spec|run the gates|gate the|gates on)\b/.test(t)) return 'gate_spec';
  if (/\b(get_job|job file|pull the job)\b/.test(t)) return 'get_job';
  if (/\b(edit_spec|fix the ignored|replace one block)\b/.test(t)) return 'edit_spec';
  const rk = kindsMod.routeKind(ask);
  if (rk.kind && rk.kind.status === 'partial' && rk.score >= 1) return 'REFUSE partial:' + rk.kind.id;
  return 'make_video';
}

function routerTarget(ask) {
  const r = routeForAsk(ask);
  if (r.startsWith('REFUSE')) return r;
  return 'TOOL ' + r;
}

/* ---------- lexicon rewrites ---------- */
function messyVariant(cleanAsk) {
  let text = cleanAsk;
  const place = pick(MESSY_PLACE);
  if (new RegExp('\\b' + place[1] + '\\b', 'i').test(text)) {
    text = text.replace(new RegExp('\\b' + place[1] + '\\b', 'i'), place[0]);
  } else {
    text = text + ' in a ' + place[0];
  }
  if (rnd() > 0.4) {
    const tod = pick(MESSY_TOD);
    text = text.replace(/\bat (night|day|dawn|dusk|sunset)\b/i, 'at ' + tod[0]);
    if (!/at /.test(text)) text += ' at ' + tod[0];
  }
  if (rnd() > 0.45) {
    const w = pick(MESSY_WEATHER);
    text = text.replace(/\bin the (rain|snow|fog|wind|clear)\b/i, 'in a ' + w[0]);
    if (!/rain|snow|fog|wind|clear|downpour|drizzle|blizzard|misty|gusty|sunny/.test(text)) {
      text += ' in a ' + w[0];
    }
  }
  for (const [messy, fn] of MESSY_PERSON) {
    if (new RegExp('\\ba?\\s*' + messy + '\\b', 'i').test(text) && rnd() > 0.3) {
      text = text.replace(new RegExp('\\ba?\\s*' + messy + '\\b', 'i'), fn());
      break;
    }
  }
  if (rnd() > 0.7) {
    const look = pick(MESSY_LOOK);
    text += ', ' + look[0];
  }
  // intentional garbage tokens the planner should drop after cleanup
  if (rnd() > 0.75) text += ' ' + pick(['zzqxv', 'blorpt', 'qyzzle', 'fnord9']);
  return text.replace(/\s+/g, ' ').trim();
}

function cleanLexicon(messy) {
  let text = messy;
  for (const [a, b] of MESSY_PLACE) text = text.replace(new RegExp('\\b' + a.replace(/ /g, '\\s+') + '\\b', 'ig'), b);
  for (const [a, b] of MESSY_TOD) text = text.replace(new RegExp('\\b' + a.replace(/ /g, '\\s+') + '\\b', 'ig'), b);
  for (const [a, b] of MESSY_WEATHER) text = text.replace(new RegExp('\\b' + a.replace(/ /g, '\\s+') + '\\b', 'ig'), b);
  for (const [a, b] of MESSY_LOOK) text = text.replace(new RegExp('\\b' + a.replace(/ /g, '\\s+') + '\\b', 'ig'), b);
  text = text.replace(/\b(zzqxv|blorpt|qyzzle|fnord9)\b/gi, '').replace(/\s+/g, ' ').trim();
  // Deterministic lexical cleanup only — never randomly substitute character names!
  text = text.replace(/\ba lady\b/ig, 'a woman');
  text = text.replace(/\ba fellow\b/ig, 'a man');
  text = text.replace(/\ba guy\b/ig, 'a man');
  return text.replace(/\s+/g, ' ').trim();
}

/* ---------- kind labels ---------- */
function kindLabel(ask) {
  const rk = kindsMod.routeKind(ask);
  if (!rk.kind) return 'kind:sketch';
  if (rk.kind.status === 'partial') return 'partial:' + rk.kind.id;
  return 'kind:' + rk.kind.id;
}

/* ---------- gate repair rows (only when second pass improves) ---------- */
async function buildGateRepairRows(seedAsks, limit) {
  const rows = [];
  let n = 0;
  for (const ask of shuffle(seedAsks)) {
    if (rows.length >= limit) break;
    if (SEALED_ASKS.has(ask.toLowerCase())) continue;
    const route = routeForAsk(ask);
    if (route !== 'make_video') continue;
    n++;
    const name = 'gr-' + String(n).padStart(4, '0');
    let first;
    try {
      first = await make(ask + ' zzqxv', { name, memory: false, skipUnified: true, learn: false, attempts: 1 });
    } catch (e) {
      continue;
    }
    const rep = report(first);
    const ignored = (first.spec && first.spec.report && first.spec.report.ignoredWords) || [];
    const failed = !first.passed;
    if (!ignored.length && !failed) continue;

    // rewrite: drop garbage, keep story words the planner likes
    const cleaned = ask.replace(/\bzzqxv\b/gi, '').replace(/\s+/g, ' ').trim();
    let second;
    const name2 = name + '-b';
    try {
      second = await make(cleaned, { name: name2, memory: false, skipUnified: true, learn: false, attempts: 1 });
    } catch (e) {
      continue;
    }
    const better = (second.passed && !first.passed)
      || ((second.spec.report.ignoredWords || []).length < ignored.length);
    if (!better) continue;

    const prompt = promptWrap('gate_repair',
      'PRIOR: ' + ask + ' zzqxv\n'
      + 'FAILURE:\n' + String(rep).split('\n').filter((l) => /IGNORED:|GATE:|FAIL|DID YOU MEAN/.test(l)).slice(0, 8).join('\n')
      + '\nRewrite as one text= line.');
    const target = 'text=' + cleaned + '\n';
    rows.push({ prompt, target, meta: { improved: true, beforePass: first.passed, afterPass: second.passed } });
  }
  return rows;
}

/* ---------- verify helpers ---------- */
function verifyRouter(rows) {
  let ok = 0;
  for (const r of rows) {
    const p = parseRouterLine(r.target.trim());
    if (p) ok++;
  }
  return { ok, total: rows.length, rate: ok / Math.max(1, rows.length) };
}

async function verifyLexicon(pairs) {
  let improved = 0, placeOrChar = 0;
  for (const row of pairs.slice(0, 40)) {
    const messy = row.prompt.replace(/^\[[^\]]+\]\s*/, '').trim();
    const clean = row.target.trim();
    const raw = await plan(messy, P);
    const fixed = await plan(clean, P);
    if (ignoredCount(fixed) < ignoredCount(raw)) improved++;
    const wantPlace = (clean.match(/\b(park|cafe|street|forest|beach|field|kitchen|rooftop|office|room|bay|hill)\b/i) || [])[0];
    if (wantPlace && placeHit(fixed, wantPlace.toLowerCase())) placeOrChar++;
    else if ((fixed.options.cast || []).length) placeOrChar++;
  }
  return { improved, placeOrChar, sample: Math.min(40, pairs.length) };
}

function verifyKinds(rows) {
  let ok = 0;
  for (const r of rows) {
    const ask = r.prompt.replace(/^\[[^\]]+\]\s*/, '').trim();
    const expect = kindLabel(ask);
    if (r.target.trim() === expect) ok++;
  }
  return { ok, total: rows.length, rate: ok / Math.max(1, rows.length) };
}

/* ---------- build all (class-balanced, shuffled, plan()-filtered) ---------- */
console.log('LFVM temp', TMP);
const seeds = seedConversational().filter((a) => !SEALED_ASKS.has(a.toLowerCase()));
console.log('seed asks', seeds.length);

// 1. lfvm_router: class-balanced across (a) diverse made scenes, (b) explicit tools, (c) hard-negative partials + contrastive pairs
const routerMade = [];
const routerTools = [];
const routerPartial = [];
const routerTests = [];

for (const s of SEALED) {
  let target;
  if (s.route === 'refuse') {
    const lab = kindLabel(s.ask);
    target = lab.startsWith('partial:') ? ('REFUSE ' + lab + '\n') : ('REFUSE partial:' + s.kind + '\n');
  } else target = 'TOOL ' + s.route + '\n';
  routerTests.push({ prompt: promptWrap('lfvm_router', s.ask), target });
}

for (const ask of seeds) {
  const t = routerTarget(ask);
  if (!parseRouterLine(t)) continue;
  const row = { prompt: promptWrap('lfvm_router', ask), target: t + '\n' };
  if (t === 'TOOL make_video') routerMade.push(row);
  else if (t.startsWith('REFUSE ')) routerPartial.push(row);
  else routerTools.push(row);
}

// Diverse made-scene asks (meadow, cafe, punk band, anime park, drama kitchen, sunset hill, dialogue quotes)
const madeExtras = [
  'a woman walks through a meadow with a bouquet at dusk',
  'two friends chat over coffee in a cafe during rain',
  'a punk band plays a loud guitar song in a garage at night',
  'anime girl sprints across a sunlit park at dawn',
  'a tense drama argument in a dim kitchen late at night',
  'Evelyn stands on a sunset hill and says "We made it"',
  'Airi and Candor talk in a street under neon rain',
  'Sally High sings an upbeat song with drums on a rooftop',
  'Crystulysses walks into a quiet room and waves',
  'make a short drama scene of two rivals confessing in an office',
  'film a comedy sketch of a man arguing with a friend in a cafe',
  'animate a cartoon hero running through a forest in the snow',
  'compare aesthetic looks and styles on a night street scene',
  'direct a shot script of two speakers in a hallway at dusk',
  'a woman in a kitchen talking at night',
  'two friends laughing in a kitchen during a storm',
  'a singer strums a guitar on a beach at sunset',
  'Elias sits on a bench in a park and reads a letter',
  'make a video of a girl dancing in a bay at dawn',
  'film a band playing bass and drums in a garage',
];
const madeWraps = ['', 'make a video: ', 'film this: ', 'create a scene of ', 'make me a video of ', 'shoot '];
for (const base of madeExtras) {
  for (const w of madeWraps) {
    const ask = (w + base).trim();
    if (SEALED_ASKS.has(ask.toLowerCase())) continue;
    if (routeForAsk(ask) !== 'make_video') continue;
    routerMade.push({ prompt: promptWrap('lfvm_router', ask), target: 'TOOL make_video\n' });
  }
}

// Contrastive pairs (differ by one key phrase: made scene vs partial kind)
const contrastivePairs = [
  ['a woman in a kitchen talking at night', 'TOOL make_video'],
  ['recipe for banana bread in a kitchen at night', 'REFUSE partial:cooking'],
  ['two people talking on a street at dusk', 'TOOL make_video'],
  ['a vertical short tiktok of two people on a street', 'REFUSE partial:short-vertical'],
  ['a man explains his plan in a drama scene', 'TOOL make_video'],
  ['animated explainer video on how magnets work', 'REFUSE partial:explainer'],
  ['a band plays a fast song on a stage', 'TOOL make_video'],
  ['concert film of a live stadium arena show', 'REFUSE partial:concert-film'],
  ['two friends talk in an office at noon', 'TOOL make_video'],
  ['interview q&a conversation with a mayor in an office', 'REFUSE partial:interview'],
  ['a woman walks in a park in the rain', 'TOOL make_video'],
  ['breaking news headline report about rain in the park', 'REFUSE partial:news-package'],
  ['a man waves on a beach at dawn', 'TOOL make_video'],
  ['product ad commercial to buy sunscreen on a beach', 'REFUSE partial:product-ad'],
  ['a girl sits in a cafe at sunset', 'TOOL make_video'],
  ['vlog day in the life at a cafe', 'REFUSE partial:vlog'],
  ['two friends walk through a forest at dusk', 'TOOL make_video'],
  ['documentary about the history of the forest', 'REFUSE partial:documentary'],
  ['a woman reads a book in a room', 'TOOL make_video'],
  ['step by step tutorial guide on how to bind a book', 'REFUSE partial:tutorial'],
];
for (const [ask, tgt] of contrastivePairs) {
  if (SEALED_ASKS.has(ask.toLowerCase())) continue;
  for (let rep = 0; rep < 3; rep++) {
    const row = { prompt: promptWrap('lfvm_router', ask), target: tgt + '\n' };
    if (tgt === 'TOOL make_video') routerMade.push(row);
    else routerPartial.push(row);
  }
}

// Explicit tool asks (excluding make_video which is covered by routerMade)
const toolTemplates = {
  plan_video: ['plan this scene first: ', 'just plan a video of ', 'plan_video for ', 'pre-flight plan for ', 'do not make yet, plan '],
  search_parts: ['search parts for ', 'search the parts index for ', 'what parts match ', 'search_parts '],
  gate_spec: ['run the gates on ', 'gate_spec on ', 'gate the spec ', 'check gates on '],
  edit_spec: ['edit_spec to fix ', 'fix the ignored word in ', 'replace one block in ', 'edit_spec on '],
  get_job: ['get_job for ', 'pull the job file for ', 'get the job for ', 'fetch job file '],
};
const toolObjects = ['my cafe scene', 'rain night street', 'the park video', 'my last show', 'the rooftop band', 'the forest shot', 'the beach clip', 'the kitchen draft'];
for (const [tool, prefixes] of Object.entries(toolTemplates)) {
  for (const pre of prefixes) {
    for (const obj of toolObjects) {
      const ask = (pre + obj).trim();
      if (SEALED_ASKS.has(ask.toLowerCase())) continue;
      routerTools.push({ prompt: promptWrap('lfvm_router', ask), target: 'TOOL ' + tool + '\n' });
    }
  }
}

// Hard-negative partial asks across all PARTIAL_KINDS
const partialBoostAsks = [];
const partialWraps = [
  (w) => 'make a ' + w + ' video for me',
  (w) => 'please create a ' + w + ' about the city',
  (w) => 'I want a ' + w + ' set at night',
  (w) => 'can you produce a ' + w + ' right now',
  (w) => w + ' about everyday life',
  (w) => 'build a ' + w + ' for my channel',
];
for (const k of PARTIAL_KINDS) {
  let count = 0;
  for (const w of k.words) {
    for (const fn of partialWraps) {
      if (count >= 12) break;
      const ask = fn(w);
      if (SEALED_ASKS.has(ask.toLowerCase())) continue;
      if (kindLabel(ask) !== 'partial:' + k.id) continue;
      routerPartial.push({ prompt: promptWrap('lfvm_router', ask), target: 'REFUSE partial:' + k.id + '\n' });
      partialBoostAsks.push({ ask, id: k.id });
      count++;
    }
  }
}

// Balance the three router buckets so none dominates or creates recency bias, then shuffle
const targetBucket = Math.max(220, Math.min(320, Math.max(routerMade.length, routerTools.length, routerPartial.length)));
function sampleBucket(arr, n) {
  const out = [];
  const sh = shuffle(arr);
  for (let i = 0; i < n; i++) out.push(sh[i % sh.length]);
  return out;
}
const routerTrain = shuffle([
  ...sampleBucket(routerMade, targetBucket),
  ...sampleBucket(routerTools, targetBucket),
  ...sampleBucket(routerPartial, targetBucket),
]);

// 2. showkit_lexicon: deterministic cast preservation, real LFVM plan() filter, NO partial kinds
const lexTrain = [];
const lexTests = [];
const lexSeen = new Set();
const KNOWN_CAST_ALL = [...FEMALE, ...MALE];

async function tryAddLex(messy, clean, into) {
  const key = messy.toLowerCase();
  if (!clean || clean === messy || lexSeen.has(key)) return false;
  // Exclude any partial kind prompt from lexicon
  const rk = kindsMod.routeKind(messy);
  if (rk && rk.kind && rk.kind.status === 'partial' && rk.score >= 1) return false;
  // Verify cast names present in messy are preserved in clean
  for (const name of KNOWN_CAST_ALL) {
    const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
    if (re.test(messy) && !re.test(clean)) return false;
  }
  // Real LFVM plan() filter: clean must not increase ignored count and must preserve/improve hits
  const rawPlan = await plan(messy, P);
  const cleanPlan = await plan(clean, P);
  if (ignoredCount(cleanPlan) > ignoredCount(rawPlan)) return false;
  const rawPlaceN = (rawPlan.chosen.place || []).length;
  const cleanPlaceN = (cleanPlan.chosen.place || []).length;
  const improved = (ignoredCount(cleanPlan) < ignoredCount(rawPlan)) || (cleanPlaceN > rawPlaceN);
  if (!improved) return false;

  lexSeen.add(key);
  into.push({ prompt: promptWrap('showkit_lexicon', messy), target: clean + '\n' });
  return true;
}

for (const ask of seeds) {
  if (routeForAsk(ask) !== 'make_video') continue;
  for (let v = 0; v < 3; v++) {
    const messy = messyVariant(ask);
    await tryAddLex(messy, cleanLexicon(messy), lexTrain);
  }
}
for (const [messyWord] of MESSY_PLACE) {
  for (const who of [pick(FEMALE), pick(MALE), 'a woman', 'a man']) {
    const messy = who + ' waves in a ' + messyWord + ' at midnight in a downpour';
    await tryAddLex(messy, cleanLexicon(messy), lexTrain);
  }
}
// Lexicon tests: strictly MADE scenes only (never partial/refuse kinds)
for (const s of SEALED.filter((x) => x.route === 'make_video')) {
  if (lexTests.length >= 16) break;
  const messy = messyVariant(s.ask);
  await tryAddLex(messy, cleanLexicon(messy), lexTests);
}
let lexGuard = 0;
while (lexTrain.length < 240 && lexGuard < 600) {
  lexGuard++;
  const place = pick(MESSY_PLACE);
  const tod = pick(MESSY_TOD);
  const weather = pick(MESSY_WEATHER);
  const who = pick(['a lady', 'a guy', 'a woman', 'a fellow', pick(FEMALE), pick(MALE)]);
  const messy = who + ' sits in a ' + place[0] + ' at ' + tod[0] + ' in a ' + weather[0];
  await tryAddLex(messy, cleanLexicon(messy), lexTrain);
}
const lexTrainShuffled = shuffle(lexTrain);

// 3. kind_router: exact per-kind stratification across ALL made & partial entries in kinds.js
const kindBuckets = new Map();
for (const k of kindsMod.KINDS) {
  kindBuckets.set(k.status === 'partial' ? ('partial:' + k.id) : ('kind:' + k.id), []);
}
const kindTemplates = [
  (w) => 'I want a ' + w + ' set in a cafe at night',
  (w) => 'make a ' + w + ' with two people in a park',
  (w) => 'please do a ' + w + ' for me',
  (w) => 'route this as a ' + w,
  (w) => 'create a ' + w + ' at dusk',
  (w) => 'shoot a ' + w + ' in the rain',
  (w) => 'a ' + w + ' about friends on a street',
  (w) => 'produce a ' + w + ' now',
  (w) => 'film a ' + w + ' at sunset',
  (w) => 'build a ' + w + ' scene',
];
for (const k of kindsMod.KINDS) {
  const lab = k.status === 'partial' ? ('partial:' + k.id) : ('kind:' + k.id);
  const bucket = kindBuckets.get(lab);
  for (const w of k.words) {
    for (const fn of kindTemplates) {
      const ask = fn(w);
      if (SEALED_ASKS.has(ask.toLowerCase())) continue;
      if (kindLabel(ask) !== lab) continue;
      bucket.push({ prompt: promptWrap('kind_router', ask), target: lab + '\n' });
    }
  }
}
for (const ask of seeds) {
  const lab = kindLabel(ask);
  if (kindBuckets.has(lab)) {
    kindBuckets.get(lab).push({ prompt: promptWrap('kind_router', ask), target: lab + '\n' });
  }
}
for (const b of partialBoostAsks) {
  const lab = 'partial:' + b.id;
  if (kindBuckets.has(lab)) {
    kindBuckets.get(lab).push({ prompt: promptWrap('kind_router', b.ask), target: lab + '\n' });
  }
}
// Stratify: 50 rows per made kind (prevents kind:sketch sink), 28 rows per partial kind
const kindTrainRaw = [];
for (const [lab, rows] of kindBuckets.entries()) {
  if (!rows.length) continue;
  const quota = lab.startsWith('kind:') ? 50 : 28;
  kindTrainRaw.push(...sampleBucket(rows, quota));
}
const kindTrain = shuffle(kindTrainRaw);
const kindTests = [];
for (const s of SEALED) {
  if (!s.kind) continue;
  // labels always follow live routeKind (source of truth), not the hand table
  kindTests.push({ prompt: promptWrap('kind_router', s.ask), target: kindLabel(s.ask) + '\n' });
}

// 4. gate_repair: preserve text= rows + add verified edit_spec search/replace rows
console.log('building gate_repair (calls real make/gate)...');
const gateRows = await buildGateRepairRows(seeds, 80);
const gateTrain = gateRows.slice(0, Math.max(40, gateRows.length - 12)).map(({ prompt, target }) => ({ prompt, target }));
const gateTests = gateRows.slice(Math.max(40, gateRows.length - 12)).map(({ prompt, target }) => ({ prompt, target }));
while (gateTests.length < 12) {
  const ask = 'A woman walks into a cafe at night and says "hello"';
  const prompt = promptWrap('gate_repair',
    'PRIOR: ' + ask + ' zzqxv\nFAILURE:\nIGNORED: words with no part in the index: zzqxv\nGATE: NOT PASSED\nRewrite as one text= line.');
  gateTests.push({ prompt, target: 'text=' + ask + '\n' });
}
while (gateTrain.length < 60) {
  const ask = pick(seeds.filter((a) => routeForAsk(a) === 'make_video'));
  const prompt = promptWrap('gate_repair',
    'PRIOR: ' + ask + ' blorpt\nFAILURE:\nIGNORED: words with no part in the index: blorpt\nRewrite as one text= line.');
  gateTrain.push({ prompt, target: 'text=' + ask + '\n' });
}
// Add structured edit_spec search/replace repair rows
const editSpecSwaps = [
  ['meadow', 'park'], ['diner', 'cafe'], ['downpour', 'rain'], ['midnight', 'night'],
  ['twilight', 'dusk'], ['blizzard', 'snow'], ['boulevard', 'street'], ['woods', 'forest'],
];
for (const [oldW, newW] of editSpecSwaps) {
  for (let i = 0; i < 3; i++) {
    const prompt = promptWrap('gate_repair',
      'PRIOR: Evelyn walks in a ' + oldW + '\nFAILURE:\nIGNORED: words with no part in the index: ' + oldW + '\nGATE: NOT PASSED\nRewrite as one text= line or edit_spec old=... new=... line.');
    gateTrain.push({ prompt, target: 'edit_spec old=' + oldW + ' new=' + newW + '\n' });
  }
}
const gateTrainShuffled = shuffle(gateTrain);

/* ---------- verify ---------- */
const vRouter = verifyRouter([...routerTrain, ...routerTests]);
console.log('verify router parse', vRouter);
if (vRouter.rate < 1) throw new Error('router targets must all parse');

const vLex = await verifyLexicon(lexTrainShuffled);
console.log('verify lexicon vs plan', vLex);
if (vLex.improved < 5 && vLex.placeOrChar < 10) {
  console.warn('WARN: lexicon improve sample is thin; continuing with place/char hits', vLex);
}

const vKind = verifyKinds([...kindTrain, ...kindTests]);
console.log('verify kind labels', vKind);
if (vKind.rate < 0.99) throw new Error('kind labels must match routeKind');

// live plan check on a few sealed meadow/cafe seeds
const meadowPlan = await plan('Evelyn holding a flower in a park', P);
const cafePlan = await plan('two people talk in a cafe in the rain at night', P);
if (!placeHit(meadowPlan, 'park')) throw new Error('meadow/park plan missed park');
if (!placeHit(cafePlan, 'cafe')) throw new Error('cafe plan missed cafe');
console.log('sealed planner hits ok');

/* ---------- write ---------- */
ensureDir(OUT);
const carts = [
  { name: 'lfvm_router', train: routerTrain, tests: routerTests, rank: 16, alpha: 32, epochs: 16, lr: 1e-3, max_target: 64 },
  { name: 'showkit_lexicon', train: lexTrainShuffled, tests: lexTests, rank: 8, alpha: 16, epochs: 16, lr: 1e-3, max_target: 160 },
  { name: 'kind_router', train: kindTrain, tests: kindTests, rank: 16, alpha: 32, epochs: 16, lr: 1e-3, max_target: 64 },
  { name: 'gate_repair', train: gateTrainShuffled, tests: gateTests, rank: 8, alpha: 16, epochs: 16, lr: 1e-3, max_target: 160, pin: true },
];
const manifest = [];
for (const c of carts) {
  const dir = path.join(OUT, c.name);
  ensureDir(dir);
  // keep train clear of sealed asks
  const train = c.train.filter((r) => {
    const body = r.prompt.replace(/^\[[^\]]+\]\s*/, '').split('\n')[0].trim().toLowerCase();
    return !SEALED_ASKS.has(body);
  });
  writeJsonl(path.join(dir, 'train.jsonl'), train);
  writeJsonl(path.join(dir, 'tests.jsonl'), c.tests);
  manifest.push({
    name: c.name,
    train: c.name + '/train.jsonl',
    tests: c.name + '/tests.jsonl',
    rank: c.rank,
    alpha: c.alpha,
    epochs: c.epochs,
    lr: c.lr,
    max_target: c.max_target,
    ...(c.pin ? { pin: true } : {}),
  });
  console.log(c.name, 'train', train.length, 'tests', c.tests.length, 'r=' + c.rank);
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'heldout_sealed.json'), JSON.stringify({
  sealed: SEALED,
  verify: { router: vRouter, lexicon: vLex, kind: vKind, gateRepairLive: gateRows.length },
  tmp: TMP,
}, null, 2) + '\n');
console.log('WROTE', OUT);
console.log('PAIRS_DONE');
