// js/test/evelyn_lfvm_guard_tests.js
// Deterministic unit tests for LFVM closed-enum FSM decoding, kinds.js hard-gate,
// lexicon plan() + cast preservation guard, and JS_BAN. Zero GPU required.
import assert from "node:assert";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  JS_BAN,
  ROUTER_TOOLS,
  emitConstrainedEnum,
  resolveRoute,
  guardLexiconRewrite,
  hasContiguous4GramLoop,
  parseEditSpecLine,
  summarizeMetrics,
} from "../../tools/lfvm_driver.mjs";

const require = createRequire(import.meta.url);
const T3 = require("../evelyn_roy3.js");
const Tr = require("../evelyn_train.js");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const kindsPath = path.join(ROOT, "CalderaWorld_2026-10-24", "viewer", "bud", "parts", "showkit", "kinds.js");
const kindsMod = await import(pathToFileURL(kindsPath).href);

const MADE_IDS = kindsMod.KINDS.filter((k) => k.status === "made").map((k) => k.id);
const PARTIAL_IDS = kindsMod.KINDS.filter((k) => k.status === "partial").map((k) => k.id);
const ROUTER_ALLOWED = [
  ...ROUTER_TOOLS.map((t) => "TOOL " + t),
  ...PARTIAL_IDS.map((id) => "REFUSE partial:" + id),
];
const KIND_ALLOWED = [
  ...MADE_IDS.map((id) => "kind:" + id),
  ...PARTIAL_IDS.map((id) => "partial:" + id),
];

// 1. Random-weight Roy3Model under emitConstrainedEnum produces 0 invented tools / kinds
const tr = new Tr.EvelynTrainer({ format: "roy3", VOCAB: 256, CTX: 128, D: 16, L: 2, H: 2, HID: 32, seed: 7 });
const model = new T3.Roy3Model();
model.load(tr.exportBinary());

const routerAllowedSet = new Set(ROUTER_ALLOWED);
const kindAllowedSet = new Set(KIND_ALLOWED);

for (let i = 0; i < 40; i++) {
  const out = emitConstrainedEnum(model, "lfvm_router", "test prompt number " + i, ROUTER_ALLOWED);
  assert(routerAllowedSet.has(out), "Invented router output: " + out);
}
for (let i = 0; i < 36; i++) {
  const out = emitConstrainedEnum(model, "kind_router", "scene prompt number " + i, KIND_ALLOWED);
  assert(kindAllowedSet.has(out), "Invented kind output: " + out);
}

// 2. resolveRoute returns REFUSE partial:<id> on 100% of partial prompts even if LoRA emits TOOL make_video or garbage
const partialPrompts = [
  "how to bake a cake step by step",
  "tutorial: how to use this app",
  "breaking news report about the storm",
  "a vertical short tiktok of a girl waving",
  "documentary about the history of the caldera",
  "recipe for banana bread in a kitchen",
  "game trailer for a boss fight level",
  "podcast clip about sleep habits",
  "product ad commercial for a soft drink",
  "interview with a mayor about the bridge",
];
for (const ask of partialPrompts) {
  const r1 = resolveRoute(ask, "TOOL make_video", kindsMod.routeKind);
  const r2 = resolveRoute(ask, "TOOL setryric-video", kindsMod.routeKind);
  assert.strictEqual(r1.type, "refuse", "Must refuse partial ask (even if LoRA says make_video): " + ask);
  assert.strictEqual(r2.type, "refuse", "Must refuse partial ask (even if LoRA emits garbage): " + ask);
}

// 3. resolveRoute returns TOOL make_video on made prompts even if LoRA erroneously emits REFUSE partial:cooking
const madePrompts = [
  "a woman holding a flower in a meadow",
  "punk band plays a fast song in a garage",
  "two people talk in a cafe in the rain at night",
  "anime girl runs through a park at dusk",
  "Evelyn says \"Is this seat taken?\" in a cafe",
];
for (const ask of madePrompts) {
  const r = resolveRoute(ask, "REFUSE partial:cooking", kindsMod.routeKind);
  assert.strictEqual(r.type, "tool", "Must route made ask to tool, not refuse: " + ask);
  assert.strictEqual(r.name, "make_video", "Expected make_video for made ask: " + ask);
}

// 4. Lexicon guard rejects rewrites that drop a cast name or worsen ignored count
const mockPlan = (text) => {
  const ign = [];
  if (/meadow|downpour|zzqxv/i.test(text)) ign.push("unknown");
  if (/garbled/i.test(text)) ign.push("garbled1", "garbled2");
  const places = /park|cafe/i.test(text) ? [{ key: "place:park", label: "park" }] : [];
  return { ignored: ign, chosen: { place: places } };
};
const knownCast = ["Airi", "Crystulysses", "Evelyn", "Candor", "Elias", "Sally High"];

const dropCast = guardLexiconRewrite(
  "Airi waves in a meadow in a downpour",
  "a woman waves in a park in the rain",
  mockPlan,
  {},
  knownCast
);
assert.strictEqual(dropCast.accepted, false, "Must reject rewrite that drops cast name Airi");
assert(/dropped-cast:Airi/.test(dropCast.reason), "Expected dropped-cast reason, got: " + dropCast.reason);

const worsePlan = guardLexiconRewrite(
  "Airi waves in a park",
  "Airi waves in a garbled place",
  mockPlan,
  {},
  knownCast
);
assert.strictEqual(worsePlan.accepted, false, "Must reject rewrite that increases ignored words");

const goodRewrite = guardLexiconRewrite(
  "Airi waves in a meadow in a downpour",
  "Airi waves in a park in the rain",
  mockPlan,
  {},
  knownCast
);
assert.strictEqual(goodRewrite.accepted, true, "Must accept cast-preserving rewrite that improves plan()");
assert.strictEqual(goodRewrite.text, "Airi waves in a park in the rain");

// 5. JS_BAN catches banned code/HTML emissions
for (const bad of ["```html\n<h1>hi</h1>", "const s = new THREE.Scene();", "function buildScene(THREE) {}", "document.createElement('div')", "<!DOCTYPE html>"]) {
  assert(JS_BAN.test(bad), "JS_BAN failed to catch: " + bad);
}

// 6. Loop detector, edit_spec parser, metrics summary
assert(hasContiguous4GramLoop("in a park at night in a park at night"), "Must detect 4-gram loop");
assert(!hasContiguous4GramLoop("Airi walks into a cafe in the rain at dusk"), "Must not flag clean sentence");
const ep = parseEditSpecLine("edit_spec old=meadow new=park");
assert.deepStrictEqual(ep, { type: "edit_spec", old: "meadow", new: "park" });
const m = summarizeMetrics([
  { expectedRefuse: false, passed: true, banned: false },
  { expectedRefuse: true, refuse: "cooking", banned: false },
]);
assert.strictEqual(m.made_pass_rate, 1);
assert.strictEqual(m.partial_refuse_rate, 1);

console.log("ALL evelyn_lfvm_guard_tests PASSED");
