/* lfvm_driver.mjs - Conversational Evelyn (80M looped + LFVM .tlora) drives LlmFreeVideoMaker.
   Loads evelyn_80m_looped.roy3, attaches cartridges, maps chat -> TOOL/REFUSE lines, calls LFVM
   via direct lib/api.mjs import (no network). Bans JS/HTML emissions.
   Hot-swap order: lfvm_router always on; showkit_lexicon before make_video; kind_router when
   routing; gate_repair only on failure turns.

   Usage:
     node tools/lfvm_driver.mjs "a woman holding a flower in a meadow"
     node tools/lfvm_driver.mjs --test-one "how to bake a cake"
   Env:
     EVELYN_ROY3  base .roy3 (default G:\EvelynSmoke\models\evelyn_80m_looped.roy3)
     LFVM_LORA_DIR  cartridge dir (default G:\EvelynSmoke\lfvm_loras\out)
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const LFVM = path.join(ROOT, 'LlmFreeVideoMaker_2026-11-21');
const require = createRequire(import.meta.url);
const T3 = require('../js/evelyn_roy3.js');
const Turbo = require('../js/evelyn_turbo.js');
const Metal = require('../js/evelyn_metal_bridge.js');
const MCP = require('../js/evelyn_mcp_isa.js');

const DEFAULT_MODEL = 'G:\\EvelynSmoke\\models\\evelyn_80m_looped.roy3';
const DEFAULT_LORA_DIR = 'G:\\EvelynSmoke\\lfvm_loras\\out';
const CARTS = {
  router: 'lfvm_router.tlora',
  lexicon: 'showkit_lexicon.tlora',
  kind: 'kind_router.tlora',
  repair: 'gate_repair.tlora',
};

export const JS_BAN = /```\s*html|```\s*js|THREE\.|buildScene\s*\(|document\.createElement|<!DOCTYPE/i;

export const ROUTER_TOOLS = ['make_video', 'plan_video', 'search_parts', 'gate_spec', 'edit_spec', 'get_job'];

export function hasContiguous4GramLoop(text) {
  const words = String(text || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length < 8) return false;
  const seen = new Set();
  for (let i = 0; i <= words.length - 4; i++) {
    const g = words[i] + ' ' + words[i + 1] + ' ' + words[i + 2] + ' ' + words[i + 3];
    if (seen.has(g)) return true;
    seen.add(g);
  }
  const uniq = new Set(words);
  return words.length >= 8 && uniq.size <= Math.max(3, words.length / 3);
}

/* Closed-enum prefix-trie constrained decode so router/kind LoRAs can NEVER invent unknown tool/kind IDs. */
export function emitConstrainedEnum(model, tag, ask, allowedStrings) {
  if (!allowedStrings || !allowedStrings.length) return '';
  model.reset();
  const prompt = '[' + tag + '] ' + String(ask || '').trim() + '\n';
  const toks = model._encode(prompt);
  let p = 0;
  for (let i = 0; i < toks.length && p < model.CTX - 2; i++, p++) model.step(toks[i], p, false);
  model.step(1, p++, true); // exact separator token 1 used in training

  let typed = '';
  const maxLen = Math.max(...allowedStrings.map((s) => s.length)) + 1;
  for (let step = 0; step < maxLen && p < model.CTX - 1; step++) {
    const exact = allowedStrings.includes(typed);
    const nextChars = new Set();
    for (const cand of allowedStrings) {
      if (cand.startsWith(typed) && cand.length > typed.length) {
        nextChars.add(cand.charCodeAt(typed.length));
      }
    }
    if (!nextChars.size) break;
    let bestId = exact ? 1 : -1;
    let bestScore = exact ? (Number.isFinite(model.score[1]) ? model.score[1] : -1e29) : -1e30;
    for (const ch of nextChars) {
      const id = model.VOCAB === 97 ? (ch - 30) : ch;
      if (id >= 2 && id < model.VOCAB) {
        const sc = Number.isFinite(model.score[id]) ? model.score[id] : -1e29;
        if (bestId < 0 || sc > bestScore) {
          bestScore = sc;
          bestId = id;
        }
      }
    }
    if (bestId <= 1) break;
    typed += String.fromCharCode(model.VOCAB === 97 ? (bestId + 30) : bestId);
    model.step(bestId, p++, true);
  }
  return typed;
}

/* Train rows are prompt + token 1 + target + token 1. model.think feeds that separator.
   Uses bare-metal evelyn_metal when available; includes a lightweight 4-gram loop cutoff. */
function emitTagged(model, tag, ask, maxChars, metalCtx) {
  const prompt = '[' + tag + '] ' + String(ask).trim() + '\n';
  let raw = '';
  if (metalCtx && metalCtx.exe && metalCtx.modelPath && process.env.EVELYN_DISABLE_METAL !== '1') {
    const mr = Metal.runMetalThinkSync(metalCtx.modelPath, prompt, maxChars || 96, {
      binaryPath: metalCtx.exe,
      loraPath: model._activeLoraPath || '',
      exactF32: true,
    });
    if (mr && typeof mr.text === 'string') {
      raw = mr.text.trim();
    }
  }
  if (!raw) {
    model.reset();
    raw = String(model.think(prompt, 0, maxChars || 96) || '').trim();
  }
  const line = raw.split('\n')[0].trim();
  const words = line.split(/\s+/);
  const seen = new Set();
  const kept = [];
  for (let i = 0; i < words.length; i++) {
    kept.push(words[i]);
    if (kept.length >= 4) {
      const g = kept.slice(kept.length - 4).join(' ').toLowerCase();
      if (seen.has(g)) {
        return kept.slice(0, kept.length - 4).join(' ').trim();
      }
      seen.add(g);
    }
  }
  return raw;
}

/* Guard showkit_lexicon rewrite against raw ask using real LFVM plan() + cast preservation. */
export function guardLexiconRewrite(rawAsk, lexCand, planFn, partsIndex, knownCast) {
  const raw = String(rawAsk || '').trim();
  const cand = String(lexCand || '').split('\n')[0].trim();
  if (!cand || cand.length <= 3 || cand.length >= 240) {
    return { accepted: false, text: raw, reason: 'empty-or-too-long' };
  }
  if (JS_BAN.test(cand)) {
    return { accepted: false, text: raw, reason: 'js-ban', banned: true };
  }
  if (hasContiguous4GramLoop(cand)) {
    return { accepted: false, text: raw, reason: 'looping' };
  }
  const castList = knownCast || [];
  const rawLower = raw.toLowerCase();
  const candLower = cand.toLowerCase();
  const droppedCast = [];
  for (const name of castList) {
    const nl = String(name).toLowerCase();
    if (!nl) continue;
    const re = new RegExp('\\b' + nl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
    if (re.test(rawLower) && !re.test(candLower)) {
      droppedCast.push(name);
    }
  }
  if (droppedCast.length > 0) {
    return { accepted: false, text: raw, reason: 'dropped-cast:' + droppedCast.join(',') };
  }
  if (typeof planFn === 'function' && partsIndex) {
    const rawPlan = planFn(raw, partsIndex);
    const lexPlan = planFn(cand, partsIndex);
    const rawIgn = (rawPlan.ignored || []).length;
    const lexIgn = (lexPlan.ignored || []).length;
    const rawPlaces = ((rawPlan.chosen && rawPlan.chosen.place) || []).length;
    const lexPlaces = ((lexPlan.chosen && lexPlan.chosen.place) || []).length;
    const improved = (lexIgn < rawIgn) || (lexIgn === rawIgn && lexPlaces > rawPlaces);
    const understood = Object.entries(lexPlan.chosen || {})
      .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
      .map(([k, arr]) => k + ':' + arr.map((x) => x.label || x.key || x).join(','));
    if (!improved) {
      return {
        accepted: false,
        text: raw,
        reason: 'no-plan-improvement(rawIgn=' + rawIgn + ',lexIgn=' + lexIgn + ')',
        rawPlan,
        lexPlan,
        understood,
        ignored: rawPlan.ignored || [],
      };
    }
    return {
      accepted: true,
      text: cand,
      reason: 'plan-improved(rawIgn=' + rawIgn + '->' + lexIgn + ')',
      rawPlan,
      lexPlan,
      understood,
      ignored: lexPlan.ignored || [],
    };
  }
  return { accepted: true, text: cand, reason: 'no-planner-check' };
}

export function parseEditSpecLine(line) {
  const t = String(line || '').trim();
  const m = /^edit_spec\s+old=(.+?)\s+new=(.+)$/i.exec(t) || /^replace\s+old=(.+?)\s+new=(.+)$/i.exec(t);
  if (!m) return null;
  const oldStr = m[1].trim().replace(/^["']|["']$/g, '');
  const newStr = m[2].trim().replace(/^["']|["']$/g, '');
  if (!oldStr || !newStr || oldStr === newStr) return null;
  return { type: 'edit_spec', old: oldStr, new: newStr };
}

export function summarizeMetrics(results) {
  const rows = Array.isArray(results) ? results : [];
  let madeTotal = 0, madePass = 0, partialTotal = 0, partialRefuse = 0, banned = 0, repairs = 0, repairPass = 0;
  for (const r of rows) {
    if (r.banned) banned++;
    if (r.expectedRefuse) {
      partialTotal++;
      if (r.refuse) partialRefuse++;
    } else {
      madeTotal++;
      if (r.passed) madePass++;
    }
    if (r.repair) {
      repairs++;
      if (r.passed) repairPass++;
    }
  }
  return {
    total: rows.length,
    made_total: madeTotal,
    made_pass: madePass,
    made_pass_rate: madeTotal ? +(madePass / madeTotal).toFixed(4) : null,
    partial_total: partialTotal,
    partial_refuse: partialRefuse,
    partial_refuse_rate: partialTotal ? +(partialRefuse / partialTotal).toFixed(4) : null,
    repairs_attempted: repairs,
    repairs_passed: repairPass,
    banned_count: banned,
  };
}

const KNOWN_TOOLS = new Set([
  'make_video', 'plan_video', 'search_parts', 'gate_spec', 'edit_spec', 'get_job',
  'make_batch', 'repo_map', 'list_specs', 'search_specs', 'read_spec', 'create_spec',
  'render_video', 'retime_video', 'memory_status', 'memory_rules',
]);

function parseRouterLine(line) {
  const t = String(line || '').trim().split(/\n/)[0].trim();
  const refuse = /^REFUSE\s+partial:([a-z0-9-]+)\s*$/i.exec(t);
  if (refuse) return { type: 'refuse', kind: refuse[1].toLowerCase() };
  const tool = /^TOOL\s+([a-z_]+)\s*$/i.exec(t);
  if (tool && KNOWN_TOOLS.has(tool[1])) return { type: 'tool', name: tool[1] };
  // soft recover: "TOOL make video" / "make_video" alone / garbled with a known tool id inside
  const soft = /\b(make_video|plan_video|search_parts|gate_spec|edit_spec|get_job)\b/i.exec(t);
  if (soft && !/^REFUSE\b/i.test(t)) return { type: 'tool', name: soft[1].toLowerCase() };
  const kind = /^(kind|partial):([a-z0-9-]+)\s*$/i.exec(t);
  if (kind) return { type: kind[1].toLowerCase(), id: kind[2].toLowerCase() };
  const textEq = /^text=(.+)$/is.exec(t);
  if (textEq) return { type: 'text', text: textEq[1].trim() };
  return { type: 'raw', text: t };
}

/** Keyword fallback when the 80M LoRA emits prose or an unknown tool id. */
export function keywordRoute(ask) {
  const t = String(ask || '').toLowerCase();
  if (/\b(plan this|just plan|plan a|plan_video|pre-flight|do not make)\b/.test(t)) {
    return { type: 'tool', name: 'plan_video', via: 'keyword' };
  }
  if (/\b(search parts|search the parts|what parts match|search_parts)\b/.test(t)) {
    return { type: 'tool', name: 'search_parts', via: 'keyword' };
  }
  if (/\b(gate_spec|run the gates|gate the|gates on)\b/.test(t)) {
    return { type: 'tool', name: 'gate_spec', via: 'keyword' };
  }
  if (/\b(get_job|get the job|job file|pull the job)\b/.test(t)) {
    return { type: 'tool', name: 'get_job', via: 'keyword' };
  }
  if (/\b(edit_spec|fix the ignored|replace one block)\b/.test(t)) {
    return { type: 'tool', name: 'edit_spec', via: 'keyword' };
  }
  return { type: 'tool', name: 'make_video', via: 'keyword' };
}

/** Resolve LoRA line + kinds.js hard-gate + keyword fallback into one TOOL/REFUSE decision.
    kinds.js is the only authority that may REFUSE; a LoRA refuse for a made kind is ignored. */
export function resolveRoute(ask, loraLine, routeKindFn) {
  const rk = routeKindFn ? routeKindFn(ask) : null;
  if (rk && rk.kind && rk.kind.status === 'partial' && rk.score >= 1) {
    return { type: 'refuse', kind: rk.kind.id, via: 'kinds' };
  }

  let route = parseRouterLine(loraLine);
  if (route.type === 'refuse') {
    // only keep if the catalogue agrees this id is partial (never invent cooking/news refuses)
    if (rk && rk.kind && rk.kind.status === 'partial' && rk.kind.id === route.kind) {
      return { type: 'refuse', kind: route.kind, via: 'lora+kinds' };
    }
    route = keywordRoute(ask);
  }
  if (route.type === 'raw' || (route.type === 'tool' && !KNOWN_TOOLS.has(route.name))) {
    route = keywordRoute(ask);
  }
  if (route.type === 'tool') return route;
  return keywordRoute(ask);
}

export function routeToLine(route) {
  if (route.type === 'refuse') return 'REFUSE partial:' + route.kind;
  if (route.type === 'tool') return 'TOOL ' + route.name;
  return 'TOOL make_video';
}

function loadCartridges(dir) {
  const out = {};
  for (const [k, name] of Object.entries(CARTS)) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) throw new Error('missing cartridge ' + p);
    out[k] = { path: p, buf: fs.readFileSync(p) };
  }
  return out;
}

function attach(model, cart) {
  model.attachLora(cart.buf);
  model._activeLoraPath = cart.path || '';
}

export function createDriver(opts = {}) {
  const modelPath = opts.modelPath || process.env.EVELYN_ROY3 || DEFAULT_MODEL;
  const loraDir = opts.loraDir || process.env.LFVM_LORA_DIR || DEFAULT_LORA_DIR;
  const useLoras = opts.useLoras !== false;
  const maxNew = opts.maxNew || 96;

  const model = new T3.Roy3Model();
  model.load(fs.readFileSync(modelPath));
  model._activeLoraPath = '';
  try { Turbo.install(model); } catch (_eT) { /* pure JS fallback */ }
  const metalExe = (opts.useBareMetal !== false && Metal && Metal.resolveMetalBinary) ? Metal.resolveMetalBinary() : null;
  const metalCtx = metalExe ? { exe: metalExe, modelPath } : null;
  const carts = useLoras ? loadCartridges(loraDir) : null;

  const isa = new MCP.McpIsaTable();
  let tools = null;
  let byName = null;

  let routeKindFn = null;
  let routerAllowed = null;
  let kindAllowed = null;
  let planFn = null;
  let partsIndex = null;
  let knownCast = [];

  async function ensureLfvm() {
    if (byName) return;
    const api = await import(pathToFileURL(path.join(LFVM, 'lib/api.mjs')).href);
    tools = api.TOOLS;
    byName = api.byName;
    isa.compileTools(tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.input,
    })));
    const kindsPath = path.join(ROOT, 'CalderaWorld_2026-10-24', 'viewer', 'bud', 'parts', 'showkit', 'kinds.js');
    const kinds = await import(pathToFileURL(kindsPath).href);
    routeKindFn = kinds.routeKind;
    const madeIds = kinds.KINDS.filter((k) => k.status === 'made').map((k) => k.id);
    const partialIds = kinds.KINDS.filter((k) => k.status === 'partial').map((k) => k.id);
    routerAllowed = [
      ...ROUTER_TOOLS.map((t) => 'TOOL ' + t),
      ...partialIds.map((id) => 'REFUSE partial:' + id),
    ];
    kindAllowed = [
      ...madeIds.map((id) => 'kind:' + id),
      ...partialIds.map((id) => 'partial:' + id),
    ];
    const plannerMod = await import(pathToFileURL(path.join(LFVM, 'lib/planner.mjs')).href);
    const partsMod = await import(pathToFileURL(path.join(LFVM, 'lib/parts_index.mjs')).href);
    planFn = plannerMod.plan;
    partsIndex = await partsMod.buildPartsIndex();
    knownCast = [...partsIndex.items.values()]
      .filter((v) => v.cat === 'char' && v.label)
      .map((v) => v.label);
  }

  function emit(tag, ask) {
    return emitTagged(model, tag, ask, maxNew, metalCtx);
  }

  function banCheck(text, label) {
    if (JS_BAN.test(text)) {
      return { banned: true, reason: 'JS/HTML emission in ' + label, text };
    }
    return { banned: false, text };
  }

  async function handle(userAsk, turnOpts = {}) {
    await ensureLfvm();
    const ask = String(userAsk || '').trim();
    const log = [];
    const result = {
      ask,
      tool: null,
      refuse: null,
      lexicon: null,
      kind: null,
      repair: null,
      understood: [],
      ignored: [],
      lfvm: null,
      banned: false,
      baseline: !useLoras,
    };

    if (useLoras) attach(model, carts.router);
    let routeLine = useLoras
      ? emitConstrainedEnum(model, 'lfvm_router', ask, routerAllowed)
      : emit('lfvm_router', ask);
    let ban = banCheck(routeLine, 'router');
    if (ban.banned) {
      result.banned = true;
      result.banReason = ban.reason;
      routeLine = 'TOOL make_video';
      log.push('BAN router -> force make_video');
    }
    log.push('router raw: ' + routeLine);

    // kind LoRA assist (constrained to valid kinds.js IDs); kinds.js hard-gate stays authoritative
    if (useLoras && /make_video|plan_video|TOOL/i.test(routeLine)) {
      attach(model, carts.kind);
      const kindLine = emitConstrainedEnum(model, 'kind_router', ask, kindAllowed);
      ban = banCheck(kindLine, 'kind');
      if (!ban.banned) {
        result.kind = parseRouterLine(kindLine);
        log.push('kind: ' + kindLine);
      }
    }
    // kinds.js inside resolveRoute is the only refuse authority; kind LoRA is logged only
    let route = resolveRoute(ask, routeLine, routeKindFn);
    routeLine = routeToLine(route);
    log.push('router resolved: ' + routeLine + (route.via ? ' via ' + route.via : ''));

    if (route.type === 'refuse') {
      result.refuse = route.kind;
      result.tool = null;
      result.log = log;
      result.lfvm = 'REFUSED partial kind "' + route.kind + '": the engine only makes showkit `made` kinds; this is catalogued as partial.';
      return result;
    }

    if (route.type !== 'tool') {
      // weak / baseline models often emit prose — force make_video unless clearly a refuse
      if (/partial:|tutorial|how to bake|news report/i.test(ask) && /how to|tutorial|news|bake/i.test(ask)) {
        result.refuse = 'tutorial';
        result.lfvm = 'REFUSED (heuristic) partial tutorial/news/cooking ask';
        result.log = log;
        return result;
      }
      route = { type: 'tool', name: 'make_video' };
      log.push('fallback tool make_video from raw: ' + routeLine);
    }
    result.tool = route.name;

    let textArg = ask;
    if (useLoras && (route.name === 'make_video' || route.name === 'plan_video')) {
      attach(model, carts.lexicon);
      const lex = emit('showkit_lexicon', ask);
      const check = guardLexiconRewrite(ask, lex, planFn, partsIndex, knownCast);
      if (check.banned) {
        result.banned = true;
        result.banReason = 'JS/HTML emission in lexicon';
        log.push('BAN lexicon -> keep raw ask');
      } else if (check.accepted) {
        textArg = check.text;
        result.lexicon = textArg;
        result.understood = check.understood || [];
        result.ignored = check.ignored || [];
        log.push('lexicon accepted (' + check.reason + '): ' + textArg);
      } else {
        result.understood = check.understood || [];
        result.ignored = check.ignored || [];
        log.push('lexicon fallback (' + check.reason + '): keep raw ask');
      }
      if (result.understood.length) log.push('UNDERSTOOD: ' + result.understood.join('; '));
      if (result.ignored.length) log.push('IGNORED: ' + result.ignored.join(', '));
    }

    // ISA opcode plan (hints carry text) — still invoke via direct TOOLS
    const dispatcher = new MCP.McpIsaDispatcher({ isa, model: useLoras ? model : null });
    const rpc = dispatcher.planCall(ask, { text: textArg, query: textArg, name: turnOpts.name || '' });
    log.push('isa op: ' + (rpc.params && rpc.params.name));

    const toolName = route.name;
    if (!byName[toolName]) {
      result.lfvm = 'unknown tool ' + toolName;
      result.log = log;
      return result;
    }

    const args = Object.assign({}, (rpc.params && rpc.params.arguments) || {});
    if (toolName === 'make_video' || toolName === 'plan_video') {
      args.text = textArg;
      if (toolName === 'make_video') {
        args.name = turnOpts.name || ('drv-' + Date.now().toString(36));
        args.learn = false;
        if (turnOpts.skipUnified !== false) {
          /* make() accepts skipUnified via creator; api make_video does not expose it.
             Prefer creator.make directly for tests. */
        }
      }
    } else if (toolName === 'search_parts') {
      args.query = textArg;
    } else if (toolName === 'gate_spec' || toolName === 'get_job' || toolName === 'edit_spec') {
      if (!args.name && turnOpts.name) args.name = turnOpts.name;
    }

    let outText;
    if (toolName === 'make_video') {
      // direct creator for skipUnified in test/driver path
      const C = await import(pathToFileURL(path.join(LFVM, 'lib/creator.mjs')).href);
      let made = await C.make(args.text, {
        name: args.name,
        memory: false,
        skipUnified: true,
        learn: false,
        attempts: turnOpts.attempts || 2,
      });
      outText = C.report(made);
      // up to 2 repair turns on failure (never invoked on passing turns)
      let currentText = args.text;
      let repairAttempt = 0;
      while (!made.passed && useLoras && repairAttempt < 2) {
        repairAttempt++;
        attach(model, carts.repair);
        const failBits = String(outText).split('\n').filter((l) => /IGNORED:|GATE:|FAIL|DID YOU MEAN/.test(l)).slice(0, 8).join('\n');
        const repairPrompt = 'PRIOR: ' + currentText + '\nFAILURE:\n' + failBits + '\nRewrite as one text= line or edit_spec old=... new=... line.';
        const repaired = emit('gate_repair', repairPrompt);
        ban = banCheck(repaired, 'repair');
        if (ban.banned) {
          result.banned = true;
          result.banReason = ban.reason;
          break;
        }
        const editOp = parseEditSpecLine(repaired);
        const parsed = parseRouterLine(repaired);
        if (editOp && byName.edit_spec) {
          result.repair = 'edit_spec:' + editOp.old + '->' + editOp.new;
          log.push('repair edit_spec #' + repairAttempt + ': ' + editOp.old + ' -> ' + editOp.new);
          try {
            await byName.edit_spec.run({ name: made.name || args.name, old: editOp.old, new: editOp.new });
            const gated = await byName.gate_spec.run({ name: made.name || args.name });
            outText = String(gated) + '\n(after gate_repair edit_spec #' + repairAttempt + ')';
            if (/\bPASS\b/i.test(String(gated)) && !/\bFAIL\b/i.test(String(gated))) {
              made = Object.assign({}, made, { passed: true });
            }
          } catch (e) {
            log.push('repair edit_spec error: ' + e.message);
            break;
          }
        } else if (parsed.type === 'text' && parsed.text && !hasContiguous4GramLoop(parsed.text)) {
          currentText = parsed.text;
          result.repair = currentText;
          log.push('repair text #' + repairAttempt + ': ' + currentText);
          const name2 = args.name + '-r' + repairAttempt;
          made = await C.make(currentText, {
            name: name2,
            memory: false,
            skipUnified: true,
            learn: false,
            attempts: 2,
          });
          outText = C.report(made) + '\n(after gate_repair #' + repairAttempt + ')';
        } else {
          break;
        }
      }
      result.passed = !!made.passed;
      result.specName = made.name || args.name;
    } else {
      outText = await byName[toolName].run(args);
    }

    if (JS_BAN.test(String(args.text || '')) || JS_BAN.test(String(outText || ''))) {
      result.banned = true;
      result.banReason = 'JS/HTML in tool args or output';
      result.lfvm = 'TURN FAILED: model or args emitted JS/HTML; forced path would re-run make_video with lexicon only.';
      result.log = log;
      return result;
    }

    result.lfvm = outText;
    result.log = log;
    return result;
  }

  return {
    model,
    carts,
    handle,
    isa,
    modelPath,
    loraDir,
    baseCrc: (model._baseCrc >>> 0).toString(16).padStart(8, '0'),
  };
}

function isMain() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(process.argv[1]).href;
}

if (isMain()) {
  const args = process.argv.slice(2);
  const ask = args.filter((a) => !a.startsWith('--')).join(' ') || 'a woman holding a flower in a meadow';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lfvm-driver-'));
  process.env.LFVM_PROJECTS = path.join(tmp, 'projects');
  process.env.LFVM_WORK = path.join(tmp, 'work');
  process.env.LFVM_MEMORY = path.join(tmp, 'memory');
  for (const d of [process.env.LFVM_PROJECTS, process.env.LFVM_WORK, process.env.LFVM_MEMORY]) {
    fs.mkdirSync(d, { recursive: true });
  }
  const drv = createDriver({ useLoras: !args.includes('--no-lora') });
  console.log('baseCrc', drv.baseCrc, 'loras', !!drv.carts);
  const r = await drv.handle(ask, { name: 'cli-' + Date.now().toString(36) });
  console.log(JSON.stringify({
    tool: r.tool,
    refuse: r.refuse,
    lexicon: r.lexicon,
    kind: r.kind,
    repair: r.repair,
    banned: r.banned,
    passed: r.passed,
    log: r.log,
  }, null, 2));
  console.log('--- LFVM ---');
  console.log(r.lfvm);
}
