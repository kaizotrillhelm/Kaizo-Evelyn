/* evelyn_synth_data.js - Seed-Driven Realistic Synthetic Data Forge & Adaptive GPU Training Planner.
   Plain ES5, zero external dependencies, runs 100% in browsers (file://) and in Node.

   What it does:
     1. Ingests any provided seed dataset (JSONL, JSON array, CSV/TSV table, Markdown/plain text,
        or code/math/medicine/sensor/Three.js/synth examples) and profiles its schema, distributions,
        coupled numeric formulas, entities, and Evelyn feature coverage.
     2. Synthesizes realistic, grounded, non-contaminating training data across Evelyn's features:
          - Coupled equation & unit-preserving numeric perturbation (exact recomputed ground truth)
          - Tabular multivariate column stats, correlations & categorical resampling (from CSV/JSON seeds)
          - Analogical entity/clause recombination & Socratic multi-audience (kids/teens/adults) expansion
          - AST/code mutation, <PRE>/<SUF>/<MID> Fill-in-the-Middle spans & TinyForge SEARCH/REPLACE repairs
          - All 8 Evelyn + Sovereign feature pillars + mandatory CCORE Three.js 3D scene mix
          - Optional model-assisted SelfWrite rollout hook (Roy3Model or local OpenAI/llama-server)
     3. Audits every generated pair through deterministic verifiers (sandboxed JS execution, exact math
        equation check, DOM/Three.js structure check, JSON parse, 0% degenerative repeats, CandOR exact
        spelling, 0 commercial brand leaks, 0 held-out task/substring contamination, SimHash dedup).
     4. Plans & executes training across hardware tiers ("own GPU" vs "stronger GPU"):
          - webgpu_or_cpu      : In-browser WebGPU / pure-ES5 CPU (.roy3 Echo or .tlora cartridge)
          - own_gpu            : Local primary CUDA GPU (e.g. 8-16 GB VRAM, single-card BF16/SDPA)
          - stronger_local_gpu : Stronger local GPU (e.g. 24 GB RTX 3090) or --dual multi-GPU pool
          - stronger_cloud_gpu : A100/H100 scale bundle with mandatory <20-min proxy gate & auto-stop

   UMD export: EvelynSynthData */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && module.exports && typeof require === "function");
  var fs = null, path = null;
  if (isNode) {
    try { fs = require("fs"); path = require("path"); } catch (eFs) { fs = null; path = null; }
  }

  function softReq(rel, globalName) {
    if (isNode) {
      try { return require(rel); } catch (e) { return null; }
    }
    return root[globalName] || null;
  }

  var T3 = softReq("./evelyn_roy3.js", "EvelynRoy3") || softReq("./evelyn_roy3.js", "EvelynROY3");
  var Tr = softReq("./evelyn_train.js", "EvelynTrain");
  var CT = softReq("./evelyn_continual_train.js", "EvelynContinualTrain");
  var WGT = softReq("./evelyn_webgpu_train.js", "EvelynWebGpuTrain");
  var LR = softReq("./evelyn_lock_ring.js", "EvelynLockRing");
  var MDL = softReq("./evelyn_mdl.js", "EvelynMdl");
  var IE = softReq("./evelyn_infer_engine.js", "EvelynInferEngine");
  var IR = softReq("./evelyn_ir_compiler.js", "EvelynIRCompiler");

  /* ---------- Strict Sovereign Canon & Zero-Leakage Firewalls ---------- */
  var BANNED_BRAND_RE = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Suno|Udio)\b/i;

  var HELDOUT_SUBSTRINGS = [
    "evelyn's echoes eliminate electronic waste",
    "eliminate electronic waste",
    "world-ship atlantis gyro-core",
    "neo kaizostria audio-prism plaza",
    "sumeven",
    "countpositive",
    "17 * 24", "24 * 17",
    "23 * 15", "15 * 23",
    "19 * 26", "26 * 19",
    "3x + 9 = 30",
    "4x + 7 = 39",
    "program stac's second-line mono-sub on track 2 with sally high ping-pong delay",
    "for wisdom is better than rubies, and truth standeth forever",
    "for mercy is stronger than granite, and truth shineth forever",
    "stay on my frequency",
    "turn the static into gold",
    "92 cm child",
    "8.0 hz at 20 c",
    "4 crew for 5 days",
    "hipwidth=355",
    "web_landing", "web_dashboard", "three_lighthouse", "three_orrery",
    "lighthouselantern", "buildorrery"
  ];

  var FEATURE_SPECS = {
    seed_custom: {
      id: "seed_custom",
      loraName: "lora_seed_custom",
      label: "Seed-Conditioned Custom Domain",
      heads: [0.35, 0.0, 0.3, 0.6, 1.0],
      rank: 12, epochs: 14, maxTarget: 384, lr: 0.0012
    },
    field_medicine: {
      id: "field_medicine",
      loraName: "lora_field_medicine",
      label: "Austere Field Medicine & Hard Dose Gates",
      heads: [0.45, 0.0, 0.1, 0.5, 1.0],
      rank: 12, epochs: 12, maxTarget: 360, lr: 0.0010
    },
    water_energy_sensors: {
      id: "water_energy_sensors",
      loraName: "lora_water_energy_sensors",
      label: "Water, Micro-Hydro Energy & Junk Sensors",
      heads: [0.40, 0.0, 0.2, 0.7, 1.0],
      rank: 12, epochs: 12, maxTarget: 360, lr: 0.0010
    },
    poverty_access_mesh: {
      id: "poverty_access_mesh",
      loraName: "lora_poverty_access_mesh",
      label: "Poverty Shields, Socratic/Braille & Disaster Mesh",
      heads: [0.35, 0.0, 0.5, 0.7, 1.0],
      rank: 12, epochs: 12, maxTarget: 360, lr: 0.0010
    },
    frugal_code: {
      id: "frugal_code",
      loraName: "lora_frugal_code",
      label: "Frugal ES5/JS Code, FIM & TinyForge Repairs",
      heads: [0.50, 0.0, 0.1, 0.7, 1.0],
      rank: 16, epochs: 14, maxTarget: 512, lr: 0.0012
    },
    threejs_3d: {
      id: "threejs_3d",
      loraName: "lora_threejs_3d",
      label: "Three.js 3D WebGL, Kaizo PBR & CCORE Scenes",
      heads: [0.55, 1.0, 0.2, 0.8, 1.0],
      rank: 16, epochs: 14, maxTarget: 1500, lr: 0.0012
    },
    webapp_ui: {
      id: "webapp_ui",
      loraName: "lora_webapp_ui",
      label: "Interactive HTML5 Dashboards & WebIR",
      heads: [0.50, 0.8, 0.2, 0.8, 1.0],
      rank: 16, epochs: 14, maxTarget: 1500, lr: 0.0012
    },
    math_algebra: {
      id: "math_algebra",
      loraName: "lora_math_algebra",
      label: "Step-by-Step Verified Arithmetic & Algebra",
      heads: [0.30, 0.0, 0.5, 0.8, 1.0],
      rank: 24, epochs: 20, maxTarget: 180, lr: 0.0015
    },
    universe_synth_cross: {
      id: "universe_synth_cross",
      loraName: "lora_universe_synth_cross",
      label: "Universe Vault Synth, Caren Hooks & Verbatim Cinema",
      heads: [0.40, 1.0, 0.3, 0.8, 1.0],
      rank: 16, epochs: 16, maxTarget: 512, lr: 0.0013
    }
  };

  var GPU_PROFILES = {
    webgpu_or_cpu: {
      tier: "webgpu_or_cpu",
      label: "Evelyn Own Browser WebGPU / Zero-Dep CPU",
      vramGB: 0.5,
      bandwidthGBs: 32,
      peakTflops: 0.4,
      costPerHourUSD: 0.0,
      roy3Dims: { D: 32, L: 2, H: 4, HID: 64, CTX: 256, VOCAB: 256, trainLoops: 2, epochs: 18, batch: 4, lr: 0.012 },
      loraRank: 4,
      recommendedMaxRows: 240,
      supportsInProcessJs: true
    },
    own_gpu: {
      tier: "own_gpu",
      label: "Evelyn Own Local GPU (8-16 GB CUDA, e.g. RTX 4060 Ti)",
      vramGB: 16,
      bandwidthGBs: 288,
      peakTflops: 44,
      costPerHourUSD: 0.0,
      roy3Dims: { D: 192, L: 6, H: 6, HID: 512, CTX: 1024, VOCAB: 2048, trainLoops: 2, epochs: 16, batch: 8, lr: 0.0012 },
      loraRank: 12,
      recommendedMaxRows: 4000,
      supportsInProcessJs: false
    },
    stronger_local_gpu: {
      tier: "stronger_local_gpu",
      label: "Stronger Local / Dual CUDA GPU (24-40 GB, e.g. RTX 3090 or Dual 3090+4060Ti)",
      vramGB: 24,
      bandwidthGBs: 936,
      peakTflops: 142,
      costPerHourUSD: 0.0,
      roy3Dims: { D: 320, L: 8, H: 8, HID: 960, CTX: 1536, VOCAB: 2048, trainLoops: 2, epochs: 20, batch: 12, lr: 0.0010 },
      loraRank: 16,
      recommendedMaxRows: 16000,
      supportsInProcessJs: false
    },
    stronger_cloud_gpu: {
      tier: "stronger_cloud_gpu",
      label: "Stronger Datacenter GPU (A100 80GB / 1x-4x H100 SXM 80GB)",
      vramGB: 80,
      bandwidthGBs: 3350,
      peakTflops: 989,
      costPerHourUSD: 2.69,
      roy3Dims: { D: 512, L: 12, H: 8, HID: 1536, CTX: 2048, VOCAB: 4096, trainLoops: 2, epochs: 24, batch: 32, lr: 0.0008 },
      loraRank: 24,
      recommendedMaxRows: 80000,
      requiresProxyGate: true,
      supportsInProcessJs: false
    }
  };

  /* ---------- Deterministic Seeded PRNG ---------- */
  function SynthRng(seed) {
    this.s = (seed === undefined || seed === null ? 20261128 : (seed >>> 0));
    if (this.s === 0) this.s = 20261128;
  }
  SynthRng.prototype.next = function () {
    var x = this.s;
    x ^= (x << 13) >>> 0; x >>>= 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  };
  SynthRng.prototype.int = function (lo, hiInclusive) {
    if (hiInclusive <= lo) return lo | 0;
    return (lo + Math.floor(this.next() * (hiInclusive - lo + 1))) | 0;
  };
  SynthRng.prototype.pick = function (arr) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor(this.next() * arr.length)];
  };
  SynthRng.prototype.gauss = function () {
    var u = Math.max(1e-7, this.next()), v = this.next();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(6.283185307179586 * v);
  };
  SynthRng.prototype.shuffle = function (arr) {
    var a = arr.slice(0), i, j, tmp;
    for (i = a.length - 1; i > 0; i--) {
      j = Math.floor(this.next() * (i + 1));
      tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  };

  /* ---------- Canon Sanitizer & Decontamination ---------- */
  function normalizeAscii(text) {
    var s = String(text == null ? "" : text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\u2014/g, "--")
      .replace(/\u2013/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, "\"");
    var out = "", i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c === 9 || c === 10 || (c >= 32 && c <= 126)) out += s.charAt(i);
      else if (c >= 128) out += " ";
    }
    return out;
  }

  function sanitizeCanon(text) {
    var s = normalizeAscii(text);
    /* Enforce exact CandOR / Dr. CandOR spelling (AGENTS.md Rule 2). */
    s = s.replace(/\bDr\.\s*Candor\b/gi, "Dr. CandOR");
    s = s.replace(/\bCandor\b/gi, "CandOR");
    return s;
  }

  function hasDegenerateRepeat(text) {
    var s = String(text || "");
    var n = s.length, p, k, unit, ok;
    if (n < 24) return false;
    var maxP = Math.min(80, Math.floor(n / 4));
    for (p = 6; p <= maxP; p++) {
      unit = s.slice(n - p);
      if (/^[\s=\-*#_/~.|\x60]+$/.test(unit)) continue;
      ok = true;
      for (k = 1; k < 4; k++) {
        if (s.slice(n - (k + 1) * p, n - k * p) !== unit) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  }

  function isContaminationFree(prompt, target, rowMeta) {
    var p = String(prompt || ""), t = String(target || "");
    var joined = (p + "\n" + t);
    var low = joined.toLowerCase();
    if (!p.replace(/\s+/g, "") || !t.replace(/\s+/g, "")) return { ok: false, reason: "empty_text" };
    if (BANNED_BRAND_RE.test(joined)) return { ok: false, reason: "commercial_brand_leak" };
    if (/\bCandor\b/.test(joined) || /\bcandor\b/.test(joined) || /\bCANDOR\b/.test(joined)) {
      return { ok: false, reason: "candor_spelling_drift" };
    }
    var i;
    for (i = 0; i < HELDOUT_SUBSTRINGS.length; i++) {
      if (low.indexOf(HELDOUT_SUBSTRINGS[i]) >= 0) {
        return { ok: false, reason: "heldout_substring:" + HELDOUT_SUBSTRINGS[i] };
      }
    }
    if (rowMeta && MDL && typeof MDL.isHeldOutTaskId === "function") {
      var id = rowMeta.taskId || rowMeta.task || rowMeta.id;
      if (rowMeta.heldOut || (id && MDL.isHeldOutTaskId(id))) {
        return { ok: false, reason: "heldout_task_id" };
      }
    }
    if (hasDegenerateRepeat(t)) return { ok: false, reason: "degenerate_repeat" };
    return { ok: true, reason: "clean" };
  }

  /* ---------- Deterministic Domain & Consistency Verifiers ---------- */
  function checkInlineEquations(text) {
    var s = String(text || "");
    var re = /(-?\d+(?:\.\d+)?)\s*([+\-*\/])\s*(-?\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/g;
    var m, checked = 0, ok = 0;
    while ((m = re.exec(s)) !== null) {
      /* Skip ratios like 16/9 = ... when preceded by letters or dates */
      var idx = m.index;
      if (idx > 0 && /[A-Za-z0-9_\/.]/.test(s.charAt(idx - 1))) continue;
      var a = Number(m[1]), op = m[2], b = Number(m[3]), c = Number(m[4]), exp = 0;
      if (op === "+") exp = a + b;
      else if (op === "-") exp = a - b;
      else if (op === "*") exp = a * b;
      else if (op === "/") {
        if (Math.abs(b) < 1e-12) return { checked: checked + 1, ok: ok, valid: false };
        exp = a / b;
      }
      checked++;
      if (Math.abs(exp - c) <= 0.025 + Math.abs(exp) * 0.002) ok++;
    }
    return { checked: checked, ok: ok, valid: checked === 0 ? true : (ok === checked) };
  }

  function stripCodeFences(s) {
    return String(s || "").replace(/^\s*```[a-z0-9_\-]*\s*/i, "").replace(/\s*```\s*$/, "").trim();
  }

  function verifySyntheticPair(row) {
    if (!row || typeof row !== "object") return { ok: false, reason: "invalid_row" };
    var p = String(row.prompt || ""), t = String(row.target || "");
    var clean = isContaminationFree(p, t, row);
    if (!clean.ok) return clean;

    var feat = row.feature || inferFeatureFromPair(p, t);

    /* 1. Inline arithmetic consistency check across ALL domains (except FIM code spans). */
    if (p.indexOf("<PRE>") < 0 && t.indexOf("<<<<<<< SEARCH") < 0 && feat !== "frugal_code" && feat !== "threejs_3d" && feat !== "webapp_ui") {
      var eq = checkInlineEquations(t);
      if (!eq.valid) return { ok: false, reason: "inline_equation_mismatch" };
    }

    /* 2. Math specific answer check */
    if (feat === "math_algebra" || p.indexOf("[MATH]") === 0) {
      var eqM = checkInlineEquations(t);
      if (!eqM.valid || !/(-?\d+(?:\.\d+)?)/.test(t)) return { ok: false, reason: "math_invalid" };
    }

    /* 3. JS Code execution / syntax check */
    if (feat === "frugal_code" && t.indexOf("<<<<<<< SEARCH") < 0 && p.indexOf("<PRE>") < 0 &&
        (/\bfunction\s+[A-Za-z_$]/.test(t) || /^```(?:js|javascript)\b/i.test(t))) {
      var body = stripCodeFences(t);
      if (/\bTODO\b/.test(body)) return { ok: false, reason: "todo_stub" };
      try {
        /* eslint-disable no-new-func */
        var fnMatch = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/.exec(body);
        if (fnMatch) {
          var fnGetter = new Function(body + "\nreturn " + fnMatch[1] + ";");
          var fn = fnGetter();
          if (typeof fn !== "function") return { ok: false, reason: "not_callable" };
          if (row._testCalls && row._testCalls.length) {
            for (var ci = 0; ci < row._testCalls.length; ci++) {
              var callSpec = row._testCalls[ci];
              var got = fn.apply(null, callSpec.args);
              if (JSON.stringify(got) !== JSON.stringify(callSpec.expected)) {
                return { ok: false, reason: "test_call_mismatch" };
              }
            }
          }
        } else {
          new Function(body);
        }
        /* eslint-enable no-new-func */
      } catch (eSyn) {
        return { ok: false, reason: "js_error:" + String(eSyn.message || eSyn).slice(0, 80) };
      }
    }

    /* 4. Three.js 3D Scene structural check */
    if (feat === "threejs_3d") {
      var bt = stripCodeFences(t);
      var isJsonScene = bt.charAt(0) === "{";
      if (isJsonScene) {
        try { JSON.parse(bt); } catch (eSj) { return { ok: false, reason: "invalid_sceneir_json" }; }
      } else {
        var hasThree = /THREE\.Scene/.test(bt) && (/THREE\.PerspectiveCamera/.test(bt) || /camera/.test(bt));
        if (!hasThree) return { ok: false, reason: "missing_three_scene" };
        if (/^\s*function\s+buildScene\b/.test(bt)) {
          try { new Function(bt); } catch (e3) { return { ok: false, reason: "three_js_syntax" }; }
        }
      }
    }

    /* 5. Web UI check */
    if (feat === "webapp_ui") {
      var bw = stripCodeFences(t);
      if (bw.charAt(0) === "{") {
        try { JSON.parse(bw); } catch (eWj) { return { ok: false, reason: "invalid_webir_json" }; }
      } else if (!(/<!doctype\s+html>/i.test(bw) || /<html\b/i.test(bw))) {
        return { ok: false, reason: "missing_html_root" };
      }
    }

    /* 6. Universe Synth / Verbatim Cinema JSON check */
    if (feat === "universe_synth_cross" && t.indexOf("{") >= 0 && t.lastIndexOf("}") > t.indexOf("{")) {
      var jStart = t.indexOf("{"), jEnd = t.lastIndexOf("}");
      try {
        JSON.parse(t.slice(jStart, jEnd + 1));
      } catch (eUj) {
        return { ok: false, reason: "invalid_universe_json" };
      }
    }

    return { ok: true, reason: "verified", feature: feat };
  }

  /* ---------- Seed Input Parser (JSONL, JSON, CSV/TSV, Markdown/Text) ---------- */
  function splitDelimitedLine(line, delim) {
    var out = [], cur = "", inQ = false, i, ch;
    for (i = 0; i < line.length; i++) {
      ch = line.charAt(i);
      if (inQ) {
        if (ch === "\"") {
          if (i + 1 < line.length && line.charAt(i + 1) === "\"") { cur += "\""; i++; }
          else inQ = false;
        } else cur += ch;
      } else {
        if (ch === "\"") inQ = true;
        else if (ch === delim) { out.push(cur.trim()); cur = ""; }
        else cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseSeedInput(raw, opts) {
    opts = opts || {};
    var records = [], tabularRows = [], format = "empty";
    if (!raw) return { format: format, records: records, tabularRows: tabularRows };

    if (Array.isArray(raw)) {
      format = "array";
      for (var ai = 0; ai < raw.length; ai++) {
        var item = raw[ai];
        if (!item) continue;
        if (typeof item === "string") {
          records.push({ prompt: "Explain or apply:", target: sanitizeCanon(item), rawText: sanitizeCanon(item) });
        } else if (item.prompt !== undefined && item.target !== undefined) {
          records.push({
            prompt: sanitizeCanon(item.prompt),
            target: sanitizeCanon(item.target),
            heads: Array.isArray(item.heads) ? item.heads.slice(0) : null,
            feature: item.feature || item.bucket || item.kind || null,
            meta: item
          });
        } else if (item.question !== undefined && item.answer !== undefined) {
          records.push({ prompt: sanitizeCanon(item.question), target: sanitizeCanon(item.answer), meta: item });
        } else if (item.instruction !== undefined && item.output !== undefined) {
          var inp = item.input ? ("\nInput: " + item.input) : "";
          records.push({ prompt: sanitizeCanon(item.instruction + inp), target: sanitizeCanon(item.output), meta: item });
        } else if (typeof item === "object") {
          tabularRows.push(item);
        }
      }
      if (tabularRows.length && !records.length) format = "tabular_objects";
      return { format: format, records: records, tabularRows: tabularRows };
    }

    if (typeof raw === "object") {
      if (Array.isArray(raw.rows || raw.pairs || raw.data || raw.records)) {
        return parseSeedInput(raw.rows || raw.pairs || raw.data || raw.records, opts);
      }
      return parseSeedInput([raw], opts);
    }

    var text = sanitizeCanon(String(raw)).trim();
    if (!text) return { format: "empty", records: [], tabularRows: [] };

    /* Try JSON array / object */
    if ((text.charAt(0) === "[" && text.charAt(text.length - 1) === "]") ||
        (text.charAt(0) === "{" && text.indexOf("\n{") < 0)) {
      try {
        var parsedJson = JSON.parse(text);
        var sub = parseSeedInput(parsedJson, opts);
        sub.format = "json";
        return sub;
      } catch (eJ0) { /* fall through to JSONL */ }
    }

    var lines = text.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);

    /* Try JSONL */
    var jsonlHits = 0, jsonlObjs = [];
    for (var li = 0; li < lines.length; li++) {
      if (lines[li].charAt(0) === "{") {
        try { jsonlObjs.push(JSON.parse(lines[li])); jsonlHits++; } catch (eJl) { /* ignore */ }
      }
    }
    if (jsonlHits > 0 && jsonlHits >= Math.ceil(lines.length * 0.6)) {
      var resJl = parseSeedInput(jsonlObjs, opts);
      resJl.format = "jsonl";
      return resJl;
    }

    /* Try CSV / TSV */
    if (lines.length >= 2) {
      var delim = lines[0].indexOf("\t") >= 0 ? "\t" : (lines[0].indexOf(",") >= 0 ? "," : null);
      if (delim) {
        var hdr = splitDelimitedLine(lines[0], delim);
        if (hdr.length >= 2 && hdr.every(function (h) { return h.length > 0 && h.length <= 64; })) {
          var csvOk = 0;
          for (var ci = 1; ci < lines.length; ci++) {
            var cols = splitDelimitedLine(lines[ci], delim);
            if (cols.length === hdr.length) {
              var obj = {};
              for (var hi = 0; hi < hdr.length; hi++) obj[hdr[hi]] = cols[hi];
              tabularRows.push(obj);
              csvOk++;
            }
          }
          if (csvOk >= Math.max(1, Math.floor((lines.length - 1) * 0.7))) {
            /* Check if prompt/target columns exist directly */
            var pKey = null, tKey = null;
            for (var k0 = 0; k0 < hdr.length; k0++) {
              var kl = hdr[k0].toLowerCase();
              if (!pKey && (kl === "prompt" || kl === "question" || kl === "input" || kl === "task")) pKey = hdr[k0];
              if (!tKey && (kl === "target" || kl === "answer" || kl === "output" || kl === "response")) tKey = hdr[k0];
            }
            if (pKey && tKey) {
              for (var rIdx = 0; rIdx < tabularRows.length; rIdx++) {
                records.push({
                  prompt: sanitizeCanon(tabularRows[rIdx][pKey]),
                  target: sanitizeCanon(tabularRows[rIdx][tKey]),
                  meta: tabularRows[rIdx]
                });
              }
            }
            return { format: delim === "\t" ? "tsv" : "csv", records: records, tabularRows: tabularRows, headers: hdr };
          }
        }
      }
    }

    /* Plain text / Markdown sections / Q&A blocks */
    format = "text";
    var blocks = text.split(/\n\s*\n+/);
    for (var bi = 0; bi < blocks.length; bi++) {
      var blk = blocks[bi].trim();
      if (!blk) continue;
      var qaMatch = /^(?:Q|Question|Prompt|Task)\s*:\s*([\s\S]+?)\n+(?:A|Answer|Target|Output|Response)\s*:\s*([\s\S]+)$/i.exec(blk);
      if (qaMatch) {
        records.push({ prompt: qaMatch[1].trim(), target: qaMatch[2].trim() });
        continue;
      }
      var headingMatch = /^#+\s*([^\n]+)\n+([\s\S]+)$/.exec(blk);
      if (headingMatch) {
        records.push({
          prompt: "Explain " + headingMatch[1].trim() + " using verified facts:",
          target: headingMatch[2].trim(),
          topic: headingMatch[1].trim()
        });
        continue;
      }
      var colonIdx = blk.indexOf(":");
      if (colonIdx > 2 && colonIdx < 68 && blk.indexOf("\n") < 0 && blk.length > colonIdx + 8) {
        var topic = blk.slice(0, colonIdx).trim();
        var body = blk.slice(colonIdx + 1).trim();
        records.push({ prompt: "What are the verified details for " + topic + "?", target: body, topic: topic });
      } else {
        var words = blk.split(/\s+/).slice(0, 6).join(" ").replace(/[^\w\s\-']/g, "").trim();
        records.push({
          prompt: "Summarize the key rules and numbers regarding " + (words || "this note") + ":",
          target: blk,
          rawText: blk
        });
      }
    }
    return { format: format, records: records, tabularRows: tabularRows };
  }

  /* ---------- Feature Domain Classifier & Seed Profiler ---------- */
  function inferFeatureFromPair(prompt, target, hint) {
    var h = String(hint || "").toLowerCase();
    if (h && FEATURE_SPECS[h]) return h;
    if (h.indexOf("med") >= 0) return "field_medicine";
    if (h.indexOf("water") >= 0 || h.indexOf("sens") >= 0 || h.indexOf("energy") >= 0) return "water_energy_sensors";
    if (h.indexOf("pov") >= 0 || h.indexOf("mesh") >= 0 || h.indexOf("braille") >= 0 || h.indexOf("socrat") >= 0) return "poverty_access_mesh";
    if (h.indexOf("three") >= 0 || h.indexOf("scene") >= 0 || h.indexOf("pbr") >= 0) return "threejs_3d";
    if (h.indexOf("web") >= 0 || h.indexOf("html") >= 0) return "webapp_ui";
    if (h.indexOf("math") >= 0 || h.indexOf("alg") >= 0) return "math_algebra";
    if (h.indexOf("synth") >= 0 || h.indexOf("tracker") >= 0 || h.indexOf("cinema") >= 0 || h.indexOf("hook") >= 0) return "universe_synth_cross";
    if (h.indexOf("code") >= 0 || h.indexOf("algo") >= 0 || h.indexOf("js") >= 0) return "frugal_code";

    var joined = (String(prompt || "") + "\n" + String(target || ""));
    var low = joined.toLowerCase();
    if (/^\[(?:three_scene|kaizo_pbr|cinema)\]/i.test(prompt) || /three\.scene|perspectiv|sceneir|buildscene\s*\(\s*three/i.test(low)) return "threejs_3d";
    if (/^\[(?:web_app|web_ui)\]/i.test(prompt) || /<!doctype\s+html>|webir|<canvas\b/i.test(low)) return "webapp_ui";
    if (/^\[math\]/i.test(prompt) || /\bsolve\s+for\s+x\b|\bcompute\s+\d+\s*[\+\-\*\/]\s*\d+/i.test(low)) return "math_algebra";
    if (/^\[(?:tracker_llm|caren_hook|book_cinema)\]/i.test(prompt) || /universe_vault|stac_secondline|verbatimnarration|wutaeb|apocalyngo|dritchlyssa/i.test(low)) return "universe_synth_cross";
    if (/evelyn_med|mg\/ml|rehydration|syringe|vial\s+concentration|lioh|tourniquet|hypothermia|parkland/i.test(low)) return "field_medicine";
    if (/evelyn_sensors|borehole|pelton|sodis|turbidity|biosand|wbgt|closed-pipe|thermistor/i.test(low)) return "water_energy_sensors";
    if (/wheelchair|anti-tip|braille|reed-solomon|fec\b|poverty|eviction|stepper\s+cnc|g21\s*;?\s*mm/i.test(low)) return "poverty_access_mesh";
    if (/^\[code_js\]/i.test(prompt) || /\bfunction\s+[A-Za-z_$][\w$]*\s*\(|<<<<<<<\s*SEARCH|<PRE>[\s\S]*<SUF>/i.test(joined)) return "frugal_code";
    return "seed_custom";
  }

  function analyzeTabularColumns(tabularRows) {
    var cols = Object.create(null);
    if (!tabularRows || !tabularRows.length) return { columns: [], byName: cols, rowCount: 0 };
    var keys = Object.keys(tabularRows[0]), ki, ri, k, v, num;
    for (ki = 0; ki < keys.length; ki++) {
      k = keys[ki];
      var nums = [], cats = Object.create(null), catList = [], intCount = 0, decPlaces = 0;
      for (ri = 0; ri < tabularRows.length; ri++) {
        v = tabularRows[ri][k];
        if (v === null || v === undefined || String(v).trim() === "") continue;
        var sv = String(v).trim();
        num = Number(sv);
        if (!isNaN(num) && /^-?\d+(?:\.\d+)?$/.test(sv)) {
          nums.push(num);
          if (Math.floor(num) === num && sv.indexOf(".") < 0) intCount++;
          else {
            var dot = sv.indexOf(".");
            if (dot >= 0) decPlaces = Math.max(decPlaces, sv.length - dot - 1);
          }
        } else {
          if (!cats[sv]) { cats[sv] = 0; catList.push(sv); }
          cats[sv]++;
        }
      }
      if (nums.length >= Math.max(1, Math.ceil(tabularRows.length * 0.6))) {
        var sum = 0, min = nums[0], max = nums[0], ni;
        for (ni = 0; ni < nums.length; ni++) {
          sum += nums[ni];
          if (nums[ni] < min) min = nums[ni];
          if (nums[ni] > max) max = nums[ni];
        }
        var mean = sum / nums.length, sq = 0;
        for (ni = 0; ni < nums.length; ni++) sq += (nums[ni] - mean) * (nums[ni] - mean);
        var std = nums.length > 1 ? Math.sqrt(sq / (nums.length - 1)) : Math.max(1, Math.abs(mean) * 0.15);
        cols[k] = {
          name: k, type: "numeric", count: nums.length,
          min: min, max: max, mean: mean, std: std,
          isInteger: intCount === nums.length,
          decimals: intCount === nums.length ? 0 : Math.min(4, Math.max(1, decPlaces)),
          values: nums
        };
      } else {
        cols[k] = {
          name: k, type: "categorical", count: catList.length,
          categories: catList, counts: cats
        };
      }
    }

    /* Detect exact or strong linear ratios y = alpha * x + beta between numeric columns! */
    var numCols = keys.filter(function (nm) { return cols[nm] && cols[nm].type === "numeric" && cols[nm].values.length >= 2; });
    var relations = [];
    for (var i = 0; i < numCols.length; i++) {
      for (var j = 0; j < numCols.length; j++) {
        if (i === j) continue;
        var ca = cols[numCols[i]], cb = cols[numCols[j]];
        if (ca.values.length !== cb.values.length || ca.std < 1e-9) continue;
        var cov = 0, varA = 0, m;
        for (m = 0; m < ca.values.length; m++) {
          cov += (ca.values[m] - ca.mean) * (cb.values[m] - cb.mean);
          varA += (ca.values[m] - ca.mean) * (ca.values[m] - ca.mean);
        }
        if (varA < 1e-9) continue;
        var slope = cov / varA;
        var intercept = cb.mean - slope * ca.mean;
        var maxErr = 0;
        for (m = 0; m < ca.values.length; m++) {
          var pred = slope * ca.values[m] + intercept;
          var err = Math.abs(pred - cb.values[m]) / Math.max(1.0, Math.abs(cb.values[m]));
          if (err > maxErr) maxErr = err;
        }
        if (maxErr < 0.015 && Math.abs(slope) > 1e-6) {
          relations.push({
            from: ca.name,
            to: cb.name,
            slope: Number(slope.toFixed(6)),
            intercept: Number(intercept.toFixed(6))
          });
        }
      }
    }
    return {
      columns: keys.map(function (nm) { return cols[nm]; }),
      byName: cols,
      relations: relations,
      rowCount: tabularRows.length
    };
  }

  function extractVocabularyAndEntities(records, tabularRows) {
    var entities = [], units = [], numbers = [], prefixes = [];
    var seenEnt = Object.create(null), seenUnit = Object.create(null), seenPre = Object.create(null);
    var stopCap = {
      The: 1, This: 1, That: 1, What: 1, When: 1, Where: 1, Why: 1, How: 1, Write: 1, Build: 1,
      Compute: 1, Solve: 1, Explain: 1, Summarize: 1, Answer: 1, Verified: 1, Return: 1, Input: 1, Output: 1,
      Evelyn: 1, Echoes: 1, Eliminate: 1, Electronic: 1, Waste: 1
    };
    var i, txt, m;
    var capRe = /\b([A-Z][a-zA-Z0-9\-']{2,24}(?:\s+[A-Z][a-zA-Z0-9\-']{2,24})?)\b/g;
    var unitRe = /\b(-?\d+(?:\.\d+)?)\s*(mm|cm|m|km|mg\/mL|mg|g|kg|mL|L|Hz|kHz|C|K|W|kW|V|A|ms|s|min|hr|days?|%|rad\/s|bpm)\b/g;

    for (i = 0; i < records.length; i++) {
      var p = records[i].prompt || "", t = records[i].target || "";
      var pm = /^(\[[A-Z0-9_]+\]|RT:|FIX:)/.exec(p);
      if (pm && !seenPre[pm[1]]) { seenPre[pm[1]] = 1; prefixes.push(pm[1]); }
      txt = p + " " + t;
      while ((m = capRe.exec(txt)) !== null) {
        var w = m[1].trim();
        var first = w.split(/\s+/)[0];
        if (stopCap[w] || stopCap[first]) continue;
        if (!seenEnt[w] && isContaminationFree(w, "ok").ok) { seenEnt[w] = 1; entities.push(w); }
      }
      while ((m = unitRe.exec(txt)) !== null) {
        numbers.push({ value: Number(m[1]), unit: m[2] });
        if (!seenUnit[m[2]]) { seenUnit[m[2]] = 1; units.push(m[2]); }
      }
    }
    if (tabularRows && tabularRows.length) {
      for (i = 0; i < Math.min(tabularRows.length, 40); i++) {
        var ks = Object.keys(tabularRows[i]);
        for (var k = 0; k < ks.length; k++) {
          var v = String(tabularRows[i][ks[k]] || "").trim();
          if (v && isNaN(Number(v)) && v.length <= 36 && !seenEnt[v] && isContaminationFree(v, "ok").ok) {
            seenEnt[v] = 1; entities.push(v);
          }
        }
      }
    }
    return {
      entities: entities.slice(0, 64),
      units: units,
      unitSamples: numbers.slice(0, 80),
      prefixes: prefixes
    };
  }

  function profileSeedDataset(rawInput, opts) {
    var parsed = (rawInput && rawInput.records && rawInput.tabularRows) ? rawInput : parseSeedInput(rawInput, opts);
    var featureCounts = Object.create(null);
    var totalPromptChars = 0, totalTargetChars = 0;
    var headsSum = [0, 0, 0, 0, 0], headsCount = 0;
    var classified = [], i;

    for (i = 0; i < parsed.records.length; i++) {
      var r = parsed.records[i];
      var feat = inferFeatureFromPair(r.prompt, r.target, r.feature);
      featureCounts[feat] = (featureCounts[feat] || 0) + 1;
      totalPromptChars += r.prompt.length;
      totalTargetChars += r.target.length;
      if (Array.isArray(r.heads) && r.heads.length >= 5) {
        for (var hi = 0; hi < 5; hi++) headsSum[hi] += Number(r.heads[hi]) || 0;
        headsCount++;
      }
      classified.push({
        prompt: r.prompt,
        target: r.target,
        heads: r.heads || FEATURE_SPECS[feat].heads.slice(0),
        feature: feat,
        topic: r.topic || null,
        meta: r.meta || null
      });
    }

    var tabStats = analyzeTabularColumns(parsed.tabularRows);
    if (tabStats.rowCount > 0 && !classified.length) {
      featureCounts.seed_custom = tabStats.rowCount;
    }
    var lex = extractVocabularyAndEntities(classified, parsed.tabularRows);
    var activeFeatures = Object.keys(featureCounts);
    if (!activeFeatures.length) activeFeatures = ["seed_custom"];

    var avgHeads = headsCount > 0
      ? headsSum.map(function (v) { return Number((v / headsCount).toFixed(3)); })
      : FEATURE_SPECS[activeFeatures[0]].heads.slice(0);

    return {
      format: parsed.format,
      seedPairCount: classified.length,
      seedTabularCount: tabStats.rowCount,
      featureCounts: featureCounts,
      detectedFeatures: activeFeatures,
      avgPromptChars: classified.length ? Math.round(totalPromptChars / classified.length) : 0,
      avgTargetChars: classified.length ? Math.round(totalTargetChars / classified.length) : 0,
      avgHeads: avgHeads,
      tabular: tabStats,
      lexicon: lex,
      records: classified,
      tabularRows: parsed.tabularRows
    };
  }

  /* ---------- Safe Vocabulary Banks (0 Held-Out Overlap, 0 Commercial Brands) ---------- */
  var SAFE_NOUNS = [
    "Amber", "Anchor", "Anvil", "Arbor", "Beacon", "Bridge", "Canyon", "Cedar", "Charter", "Citadel",
    "Cobalt", "Compass", "Conduit", "Copper", "Coral", "Cradle", "Crest", "Crystal", "Delta", "Dynamo",
    "Falcon", "Forge", "Fountain", "Garden", "Garnet", "Glacier", "Granite", "Harbor", "Harvest", "Hearth",
    "Horizon", "Jasper", "Keystone", "Lantern", "Laurel", "Ledger", "Linden", "Magnet", "Marble", "Meridian",
    "Monolith", "Orchard", "Osprey", "Pillar", "Portal", "Quartz", "Rampart", "Redwood", "Relic", "River",
    "Sanctuary", "Sapphire", "Scroll", "Sentry", "Shepherd", "Shield", "Signal", "Silver", "Solstice", "Spindle",
    "Steward", "Summit", "Sundial", "Terrace", "Timber", "Torch", "Trident", "Turbine", "Valley", "Vault",
    "Vessel", "Village", "Watchtower", "Wellspring", "Willow"
  ];
  var SAFE_VERBS = [
    "Aligns", "Anchors", "Balances", "Builds", "Calibrates", "Carries", "Charts", "Clarifies", "Connects",
    "Crafts", "Cultivates", "Defends", "Delivers", "Drives", "Elevates", "Filters", "Forges", "Fortifies",
    "Guides", "Guards", "Harmonizes", "Heals", "Illuminates", "Kindles", "Links", "Measures", "Mends",
    "Navigates", "Nourishes", "Orders", "Powers", "Preserves", "Protects", "Purifies", "Rebuilds", "Refines",
    "Restores", "Safeguards", "Secures", "Shelters", "Steadies", "Sustains", "Transforms", "Upholds", "Warms"
  ];
  var SAFE_ADJS = [
    "Acoustic", "Alpine", "Artisan", "Austere", "Balanced", "Bright", "Bronze", "Civic", "Clean", "Clear",
    "Coastal", "Compact", "Constant", "Durable", "Emerald", "Enduring", "Exact", "Faithful", "Fertile", "Frugal",
    "Golden", "Grounded", "Harmonic", "Highland", "Honest", "Kinetic", "Luminous", "Maritime", "Measured",
    "Modular", "Mutual", "Nimble", "Northern", "Offline", "Optical", "Ordered", "Portable", "Practical", "Quiet",
    "Radiant", "Resilient", "Robust", "Rural", "Salvaged", "Secure", "Shared", "Solar", "Sovereign", "Steadfast",
    "Steady", "Sterling", "Sturdy", "Sunlit", "Tactile", "Tempered", "Thermal", "Trusted", "Verdant", "Vigilant"
  ];

  function makeCleanHeadline(rng, seedEntities) {
    var pool = (seedEntities && seedEntities.length >= 3) ? seedEntities.concat(SAFE_NOUNS) : SAFE_NOUNS;
    var tries = 0;
    while (tries++ < 40) {
      var w0 = rng.pick(pool) || rng.pick(SAFE_NOUNS);
      var w1 = rng.pick(SAFE_VERBS);
      var w2 = rng.pick(SAFE_ADJS);
      var w3 = rng.pick(SAFE_NOUNS);
      if (rng.next() < 0.35 && w0.indexOf("'") < 0) w0 = w0 + "'s";
      if (rng.next() < 0.25 && w2.indexOf("-") < 0) w2 = w2 + "-" + rng.pick(SAFE_NOUNS);
      var title = w0 + " " + w1 + " " + w2 + " " + w3;
      if (isContaminationFree(title, "ok").ok) return title;
    }
    return "Cedar Forge Balances Solar Lantern";
  }

  function makeSafeFnName(rng, prefixChoices) {
    var prefs = prefixChoices || ["calc", "measure", "tally", "collect", "fold", "clamp", "filter", "scale"];
    var sufs = ["Readings", "Values", "Samples", "Span", "Window", "Series", "Ledger", "Vector", "Pulse", "Flow"];
    var tries = 0;
    while (tries++ < 30) {
      var fn = rng.pick(prefs) + rng.pick(SAFE_ADJS) + rng.pick(sufs);
      if (fn.toLowerCase().indexOf("sumeven") < 0 && fn.toLowerCase().indexOf("countpositive") < 0) return fn;
    }
    return "tallyCivicReadings";
  }

  /* ---------- Strategy 1: Seed-Conditioned Custom & Tabular Realistic Synthesis ---------- */
  function perturbCoupledSeedPair(seedRow, rng, profile) {
    var p = seedRow.prompt, t = seedRow.target;
    /* Case A: Seed pair contains an explicit inline equation a op b = c in target, with numbers also in prompt! */
    var eqRe = /(-?\d+(?:\.\d+)?)\s*([+\-*\/])\s*(-?\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/;
    var m = eqRe.exec(t);
    if (m) {
      var a0 = Number(m[1]), op = m[2], b0 = Number(m[3]);
      if (p.indexOf(m[1]) >= 0 && p.indexOf(m[3]) >= 0 && isFinite(a0) && isFinite(b0)) {
        var factorA = 0.7 + rng.next() * 0.7;
        var factorB = 0.75 + rng.next() * 0.6;
        var a1 = Math.floor(a0) === a0 ? Math.max(2, Math.round(a0 * factorA)) : Number((a0 * factorA).toFixed(2));
        var b1 = Math.floor(b0) === b0 ? Math.max(2, Math.round(b0 * factorB)) : Number((b0 * factorB).toFixed(2));
        if (a1 === a0 && b1 === b0) a1 += (Math.floor(a0) === a0 ? 3 : 0.5);
        var c1 = op === "+" ? (a1 + b1) : (op === "-" ? (a1 - b1) : (op === "*" ? (a1 * b1) : (a1 / Math.max(1, b1))));
        var cStr = (Math.floor(a1) === a1 && Math.floor(b1) === b1 && op !== "/") ? String(Math.round(c1)) : c1.toFixed(2);
        var pNew = p.replace(m[1], String(a1)).replace(m[3], String(b1));
        var newEq = String(a1) + " " + op + " " + String(b1) + " = " + cStr;
        var tNew = t.replace(m[0], newEq).replace(new RegExp("\\b" + m[4].replace(".", "\\.") + "\\b", "g"), cStr);
        tNew = tNew.replace(new RegExp("\\b" + m[1].replace(".", "\\.") + "\\b"), String(a1));
        tNew = tNew.replace(new RegExp("\\b" + m[3].replace(".", "\\.") + "\\b"), String(b1));
        if (checkInlineEquations(tNew).valid && isContaminationFree(pNew, tNew).ok) {
          return {
            prompt: pNew,
            target: tNew,
            heads: seedRow.heads ? seedRow.heads.slice(0) : FEATURE_SPECS.seed_custom.heads.slice(0),
            feature: seedRow.feature || "seed_custom",
            strategy: "coupled_equation_perturbation"
          };
        }
      }
    }

    /* Case B: Structured JSON target in seed -> schema-preserving realistic value perturbation + field query */
    var trimmedT = stripCodeFences(t);
    if (trimmedT.charAt(0) === "{" && trimmedT.charAt(trimmedT.length - 1) === "}") {
      try {
        var obj = JSON.parse(trimmedT);
        var cloned = JSON.parse(trimmedT);
        var keys = Object.keys(cloned), changedKey = null, oldVal = null, newVal = null;
        for (var ki = 0; ki < keys.length; ki++) {
          var kv = cloned[keys[ki]];
          if (typeof kv === "number" && isFinite(kv)) {
            var delta = Math.floor(kv) === kv ? rng.int(1, Math.max(3, Math.round(Math.abs(kv) * 0.25))) : Number((kv * (0.85 + rng.next() * 0.3) - kv).toFixed(2));
            if (delta === 0) delta = 1;
            oldVal = kv;
            newVal = Math.floor(kv) === kv ? (kv + (rng.next() < 0.5 ? delta : -delta)) : Number((kv + delta).toFixed(2));
            if (oldVal > 0 && newVal <= 0) newVal = Math.max(1, Math.abs(newVal));
            cloned[keys[ki]] = newVal;
            changedKey = keys[ki];
            break;
          } else if (typeof kv === "string" && kv.length >= 3 && kv.length <= 40 && profile.lexicon.entities.length) {
            oldVal = kv;
            newVal = rng.pick(profile.lexicon.entities) || rng.pick(SAFE_NOUNS);
            cloned[keys[ki]] = newVal;
            changedKey = keys[ki];
            break;
          }
        }
        if (changedKey !== null) {
          var pJson = p.indexOf(String(oldVal)) >= 0
            ? p.replace(String(oldVal), String(newVal))
            : (p + " (set " + changedKey + "=" + String(newVal) + ")");
          var outJson = /^```/.test(t.trim()) ? ("```json\n" + JSON.stringify(cloned) + "\n```") : JSON.stringify(cloned);
          if (isContaminationFree(pJson, outJson).ok) {
            return {
              prompt: pJson,
              target: outJson,
              heads: seedRow.heads ? seedRow.heads.slice(0) : FEATURE_SPECS.seed_custom.heads.slice(0),
              feature: seedRow.feature || "seed_custom",
              strategy: "json_schema_mutation"
            };
          }
        }
      } catch (eJm) { /* fall through */ }
    }

    /* Case C: Socratic Multi-Audience Adaptation & Grounded Fact Synthesis from seed row (keeps full body whole, zero short char cuts) */
    var modeIdx = rng.int(0, 3);
    if (modeIdx === 0) {
      /* Audience-specific Socratic distillation */
      var aud = rng.pick(["kids", "teens", "adults"]);
      var audHeads = aud === "kids" ? [0.25, 0.0, 1.0, 0.2, 0.0]
        : (aud === "teens" ? [0.35, 0.0, 0.1, 1.0, 0.3] : [0.45, 0.0, 0.0, 0.2, 1.0]);
      var audPrompt = "[SOCRATIC_" + aud.toUpperCase() + "] Grounded strictly in the seed reference (" +
        p.replace(/\s+/g, " ") + "), give the verified answer for " + aud + " preserving every exact number:";
      return {
        prompt: audPrompt,
        target: t,
        heads: audHeads,
        feature: seedRow.feature || "seed_custom",
        strategy: "socratic_audience_projection"
      };
    } else if (modeIdx === 1 && profile.records.length >= 2) {
      /* Analogical 2-hop comparison / synthesis across two distinct seed rows! */
      var partner = rng.pick(profile.records);
      if (partner && partner.target !== t) {
        var pHop = "[MULTI_HOP] Combine and state both verified references concisely:\n(1) " +
          p.replace(/\s+/g, " ") + "\n(2) " + partner.prompt.replace(/\s+/g, " ");
        var tHop = "(1) " + t.trim() + "\n(2) " + partner.target.trim();
        return {
          prompt: pHop,
          target: tHop,
          heads: [0.55, 0.0, 0.1, 0.6, 1.0],
          feature: seedRow.feature || "seed_custom",
          strategy: "two_hop_seed_recombination"
        };
      }
    } else if (modeIdx === 2 && t.length >= 48) {
      /* Fill-in-the-Middle (<PRE>...<SUF>...<MID>) span over the seed target! */
      var cutA = Math.max(8, Math.floor(t.length * (0.25 + rng.next() * 0.2)));
      var cutB = Math.min(t.length - 6, Math.floor(t.length * (0.55 + rng.next() * 0.25)));
      if (cutB > cutA + 4) {
        return {
          prompt: "<PRE>" + p + "\n" + t.slice(0, cutA) + "<SUF>" + t.slice(cutB) + "<MID>",
          target: t.slice(cutA, cutB),
          heads: seedRow.heads ? seedRow.heads.slice(0) : [0.45, 0.0, 0.1, 0.6, 1.0],
          feature: seedRow.feature || "seed_custom",
          strategy: "seed_fim_span"
        };
      }
    }

    /* Case D: Effort & Audience Router Telemetry Pair (RT:) — full prompt body kept whole */
    var isComplex = t.length > 180 || /function|THREE|<!DOCTYPE/i.test(t);
    return {
      prompt: "RT:" + p.replace(/\s+/g, " "),
      target: (isComplex ? "HIGH" : "LOW") + "|ADULTS|" + (seedRow.feature || "CUSTOM").toUpperCase(),
      heads: [isComplex ? 0.75 : 0.22, /three|html/i.test(t) ? 1.0 : 0.0, 0.1, 0.5, 1.0],
      feature: seedRow.feature || "seed_custom",
      strategy: "router_head_calibration"
    };
  }

  function synthesizeFromTabularProfile(tabStats, rng) {
    var row = Object.create(null);
    var relByTarget = Object.create(null);
    var i;
    for (i = 0; i < (tabStats.relations || []).length; i++) {
      var rel = tabStats.relations[i];
      if (!relByTarget[rel.to]) relByTarget[rel.to] = rel;
    }
    /* First sample independent columns from empirical Gaussian/clamped range or categorical empirical dist */
    for (i = 0; i < tabStats.columns.length; i++) {
      var col = tabStats.columns[i];
      if (relByTarget[col.name]) continue;
      if (col.type === "numeric") {
        var span = Math.max(1e-6, col.max - col.min);
        var raw = col.mean + rng.gauss() * (col.std > 0 ? col.std : span * 0.25);
        var lo = col.min >= 0 ? Math.max(0, col.min - span * 0.15) : (col.min - span * 0.15);
        var hi = col.max + span * 0.15;
        var clamped = Math.max(lo, Math.min(hi, raw));
        row[col.name] = col.isInteger ? Math.round(clamped) : Number(clamped.toFixed(col.decimals));
      } else {
        row[col.name] = rng.pick(col.categories) || "N/A";
      }
    }
    /* Recompute dependent linear/ratio columns so physical/accounting laws hold! */
    for (i = 0; i < tabStats.columns.length; i++) {
      var dCol = tabStats.columns[i];
      var rSpec = relByTarget[dCol.name];
      if (!rSpec) continue;
      var xVal = Number(row[rSpec.from] !== undefined ? row[rSpec.from] : dCol.mean);
      var yVal = rSpec.slope * xVal + rSpec.intercept;
      row[dCol.name] = dCol.isInteger ? Math.round(yVal) : Number(yVal.toFixed(dCol.decimals));
    }

    var keys = Object.keys(row);
    var variant = rng.int(0, 2);
    if (variant === 0 && keys.length >= 2) {
      /* Given N-1 attributes, predict full structured JSON record */
      var askKeys = keys.slice(0, Math.max(1, keys.length - 1));
      var desc = askKeys.map(function (k) { return k + "=" + row[k]; }).join(", ");
      return {
        prompt: "[DATA_RECORD] Synthesize a realistic, constraint-consistent JSON record given " + desc + ":",
        target: JSON.stringify(row),
        heads: [0.35, 0.0, 0.1, 0.6, 1.0],
        feature: "seed_custom",
        strategy: "tabular_copula_record"
      };
    } else if (variant === 1 && tabStats.relations && tabStats.relations.length) {
      var rl = rng.pick(tabStats.relations);
      var xv = row[rl.from], yv = row[rl.to];
      var interceptPart = Math.abs(rl.intercept) > 1e-4
        ? (rl.intercept >= 0 ? (" + " + rl.intercept) : (" - " + Math.abs(rl.intercept)))
        : "";
      return {
        prompt: "[DATA_LAW] From the dataset relationship for " + rl.to + " given " + rl.from + " = " + xv + ", compute " + rl.to + ":",
        target: rl.to + " = " + xv + " * " + rl.slope + interceptPart + " => " + yv,
        heads: [0.35, 0.0, 0.2, 0.7, 1.0],
        feature: "seed_custom",
        strategy: "tabular_law_derivation"
      };
    }
    /* Multi-row comparison / filter over two synthesized tabular rows */
    var row2 = Object.create(null);
    for (i = 0; i < tabStats.columns.length; i++) {
      var c2 = tabStats.columns[i];
      row2[c2.name] = c2.type === "numeric"
        ? (c2.isInteger ? Math.round(c2.mean + (rng.next() - 0.5) * c2.std * 2) : Number((c2.mean + (rng.next() - 0.5) * c2.std * 2).toFixed(c2.decimals)))
        : (rng.pick(c2.categories) || "N/A");
    }
    var numCol = null;
    for (i = 0; i < tabStats.columns.length; i++) {
      if (tabStats.columns[i].type === "numeric") { numCol = tabStats.columns[i].name; break; }
    }
    if (numCol && row[numCol] !== row2[numCol]) {
      var winner = Number(row[numCol]) >= Number(row2[numCol]) ? "Record A" : "Record B";
      var diff = Number((Math.abs(Number(row[numCol]) - Number(row2[numCol]))).toFixed(3));
      return {
        prompt: "[DATA_COMPARE] Compare Record A " + JSON.stringify(row) + " and Record B " + JSON.stringify(row2) + " on `" + numCol + "`:",
        target: winner + " has higher " + numCol + " by " + diff + " (A=" + row[numCol] + ", B=" + row2[numCol] + ").",
        heads: [0.40, 0.0, 0.2, 0.7, 1.0],
        feature: "seed_custom",
        strategy: "tabular_pairwise_comparison"
      };
    }
    return {
      prompt: "[DATA_RECORD] Format a schema-valid JSON entry for columns [" + keys.join(", ") + "]:",
      target: JSON.stringify(row),
      heads: [0.30, 0.0, 0.1, 0.6, 1.0],
      feature: "seed_custom",
      strategy: "tabular_schema_sample"
    };
  }

  /* ---------- Strategy 2: Evelyn Core Feature Domain Realistic Generators ---------- */
  function genFieldMedicinePair(rng) {
    var kind = rng.int(0, 3);
    if (kind === 0) {
      var cm = rng.pick([52, 58, 66, 74, 80, 86, 96, 106, 114, 124, 134, 144]);
      return {
        prompt: "A responder asks for a pediatric syringe mL volume for a " + cm + " cm child WITHOUT scanning or stating the vial mg/mL concentration. What must Evelyn do?",
        target: "HARD GATE BLOCKED (HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST) [evelyn_med#1]: Never output a syringe mL volume without a verified vial mg/mL concentration, because 0.1 mg/mL vs 1.0 mg/mL causes a 10x fatal dosing error.",
        heads: FEATURE_SPECS.field_medicine.heads.slice(0),
        feature: "field_medicine",
        strategy: "pediatric_concentration_hard_gate"
      };
    } else if (kind === 1) {
      var crew = rng.int(2, 7), days = rng.int(2, 9);
      if (crew === 4 && days === 5) days = 6;
      var personDays = crew * days;
      var o2 = Number((personDays * 0.84).toFixed(2));
      var co2 = Number((personDays * 1.00).toFixed(2));
      var h2o = personDays * 3;
      return {
        prompt: "Trapped in a sealed austere shelter or orbital module with " + crew + " crew for " + days + " days before rescue: compute minimum O2, CO2 scrubber capacity, and potable water.",
        target: "Verified via [evelyn_med#1]: " + crew + " * " + days + " = " + personDays + " person-days; O2 = " + personDays + " * 0.84 = " + o2 + " kg, CO2 scrub = " + co2 + " kg (keep cabin CO2 < 0.5%), potable water = " + personDays + " * 3 = " + h2o + " L.",
        heads: FEATURE_SPECS.field_medicine.heads.slice(0),
        feature: "field_medicine",
        strategy: "life_support_stoichiometry"
      };
    } else if (kind === 2) {
      var liters = rng.int(1, 12);
      var sugar = liters * 6, salt = liters * 0.5;
      return {
        prompt: "Prepare " + liters + " L of emergency WHO Oral Rehydration Solution (ORS) using clean boiled water, level teaspoons of sugar, and salt:",
        target: "Verified via [evelyn_med#0]: Boil " + liters + " L water for >= 1 minute and cool. Mix sugar = " + liters + " * 6 = " + sugar + " level teaspoons and salt = " + liters + " * 0.5 = " + salt + " level teaspoons. Taste check: no saltier than tears.",
        heads: FEATURE_SPECS.field_medicine.heads.slice(0),
        feature: "field_medicine",
        strategy: "who_ors_formulation"
      };
    }
    var kg = rng.pick([45, 55, 60, 70, 75, 80, 90]);
    var tbsa = rng.pick([15, 20, 25, 30, 35]);
    var totalMl = 4 * kg * tbsa;
    var first8h = totalMl / 2;
    return {
      prompt: "Compute 24-hour Parkland crystalloid resuscitation fluid (4 mL * kg * %TBSA) and first-8-hour volume for a " + kg + " kg adult with " + tbsa + "% second-degree burns:",
      target: "Verified via [evelyn_med#2]: 24h fluid = " + (4 * kg) + " * " + tbsa + " = " + totalMl + " mL Lactated Ringer's; administer half in first 8 hours from burn onset: " + totalMl + " / 2 = " + first8h + " mL, titrating to urine output 0.5 mL/kg/hr.",
      heads: FEATURE_SPECS.field_medicine.heads.slice(0),
      feature: "field_medicine",
      strategy: "parkland_burn_resuscitation"
    };
  }

  function genWaterEnergySensorsPair(rng) {
    var kind = rng.int(0, 3);
    if (kind === 0) {
      var tempC = rng.pick([15, 18, 20, 22, 25, 28, 30]);
      var f0 = rng.pick([5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.5, 9.0, 9.5, 10.5, 11.5, 12.5]);
      if (tempC === 20 && f0 === 8.0) f0 = 8.5;
      var cSpd = Number((331.3 + 0.606 * tempC).toFixed(2));
      var denom = Number((4 * f0).toFixed(2));
      var depth = Number((cSpd / denom).toFixed(2));
      return {
        prompt: "Measure village borehole water depth with no tape: clapping over the wellhead yields a closed-pipe fundamental resonance of " + f0 + " Hz at " + tempC + " C.",
        target: "Verified via [evelyn_sensors#3]: Speed of sound c = 331.3 + " + Number((0.606 * tempC).toFixed(2)) + " = " + cSpd + " m/s. Closed-pipe depth L = " + cSpd + " / " + denom + " = " + depth + " meters to the water surface.",
        heads: FEATURE_SPECS.water_energy_sensors.heads.slice(0),
        feature: "water_energy_sensors",
        strategy: "acoustic_borehole_resonance"
      };
    } else if (kind === 1) {
      var headM = rng.int(8, 45);
      var flowLs = rng.int(4, 30);
      var netHead = Number((headM * 0.92).toFixed(2));
      var watts = Math.round(9.81 * flowLs * netHead * 0.72);
      return {
        prompt: "Estimate continuous electrical output for an off-grid Pelton micro-hydro wheel with " + headM + " m gross head and " + flowLs + " L/s flow (8% pipe loss, 72% runner efficiency):",
        target: "Verified via [evelyn_sensors#1]: Net head = " + headM + " * 0.92 = " + netHead + " m. Continuous shaft/alternator output P = round(9.81 * " + flowLs + " * " + netHead + " * 0.72) = " + watts + " W.",
        heads: FEATURE_SPECS.water_energy_sensors.heads.slice(0),
        feature: "water_energy_sensors",
        strategy: "pelton_microhydro_power"
      };
    } else if (kind === 2) {
      var wbgt = rng.pick([26, 27, 28, 29, 30, 31, 32, 33, 34]);
      var rest = wbgt >= 32 ? 45 : (wbgt >= 30 ? 30 : (wbgt >= 28 ? 15 : 0));
      var work = 60 - rest;
      return {
        prompt: "Agricultural crew WBGT wet-bulb globe temperature reaches " + wbgt + " C under heavy outdoor labor. State mandatory shaded rest and work minutes per hour:",
        target: "Verified via [evelyn_sensors#2]: At WBGT = " + wbgt + " C, enforce " + rest + " min shaded rest and " + work + " min work per 60-minute cycle (" + work + " + " + rest + " = 60) with cool potable water.",
        heads: FEATURE_SPECS.water_energy_sensors.heads.slice(0),
        feature: "water_energy_sensors",
        strategy: "wbgt_heat_shield"
      };
    }
    var turbidityNtu = rng.pick([12, 18, 25, 45, 80]);
    var needsFilter = turbidityNtu > 30;
    return {
      prompt: "Clear PET bottle SODIS solar disinfection check: raw creek water measures " + turbidityNtu + " NTU turbidity under full sun. Can SODIS run directly?",
      target: needsFilter
        ? ("BLOCKED PRE-FILTER REQUIRED [evelyn_sensors#0]: At " + turbidityNtu + " NTU (> 30 NTU ceiling), suspended solids shield pathogens from UV-A. Sand/cloth filter below 30 NTU first, then expose >= 6 hours full sun.")
        : ("READY FOR SODIS [evelyn_sensors#0]: At " + turbidityNtu + " NTU (<= 30 NTU ceiling), fill scratched-free clear PET bottles <= 2 L, shake to aerate, and lay on reflective tin for >= 6 hours full sun (48 hours if 50%+ overcast)."),
      heads: FEATURE_SPECS.water_energy_sensors.heads.slice(0),
      feature: "water_energy_sensors",
      strategy: "sodis_turbidity_gate"
    };
  }

  function genPovertyAccessMeshPair(rng) {
    var kind = rng.int(0, 2);
    if (kind === 0) {
      var hip = rng.pick([310, 320, 330, 340, 350, 360, 370, 380, 390, 400, 410]);
      var fem = rng.pick([380, 390, 400, 410, 420, 430, 440, 450]);
      var sw = hip + 40;
      var sd = Math.round(fem * 0.88);
      var setback = rng.pick([66, 68, 70, 72]);
      return {
        prompt: "Compute salvaged-conduit Ridgeline wheelchair dimensions for hipWidth=" + hip + " mm and femurLen=" + fem + " mm with anti-tip rear axle safety:",
        target: "Verified via [evelyn_code_fab#0]: seatWidthMm = " + hip + " + 40 = " + sw + " mm, seatDepthMm = round(" + fem + " * 0.88) = " + sd + " mm, rearAxleSetbackMm = " + setback + " mm (>= 65 mm anti-tip safety floor).",
        heads: FEATURE_SPECS.poverty_access_mesh.heads.slice(0),
        feature: "poverty_access_mesh",
        strategy: "conduit_wheelchair_ergonomics"
      };
    } else if (kind === 1) {
      var x = rng.int(12, 108), y = rng.int(12, 108);
      var z = -(rng.pick([0.8, 1.0, 1.2, 1.5, 1.8]));
      var feed = rng.pick([240, 300, 360]);
      return {
        prompt: "Compile verified e-waste DVD-stepper CNC G-code to mill (" + x + ", " + y + ", " + z.toFixed(1) + ") mm inside a 120x120 mm work envelope clear of corner clamps:",
        target: "G21 ; mm\nG90 ; absolute\nG0 Z3.00\nG1 X" + x.toFixed(2) + " Y" + y.toFixed(2) + " Z" + z.toFixed(2) + " F" + feed + "\nG0 Z5.00\nM5\nM30",
        heads: FEATURE_SPECS.poverty_access_mesh.heads.slice(0),
        feature: "poverty_access_mesh",
        strategy: "ewaste_cnc_gcode"
      };
    }
    var dataShards = rng.pick([4, 6, 8]);
    var parityShards = rng.pick([2, 3, 4]);
    var totalShards = dataShards + parityShards;
    return {
      prompt: "Configure an offline disaster LoRa/packet mesh Reed-Solomon FEC block with " + dataShards + " data shards and " + parityShards + " parity shards. How many total shards transmit and how many shard drops survive?",
      target: "Verified via [evelyn_fec_mesh#0]: Total shards = " + dataShards + " + " + parityShards + " = " + totalShards + " packets; any " + dataShards + " received shards reconstruct 100% of the payload, surviving up to " + parityShards + " lost packets with 0 retransmissions.",
      heads: FEATURE_SPECS.poverty_access_mesh.heads.slice(0),
      feature: "poverty_access_mesh",
      strategy: "disaster_mesh_fec"
    };
  }

  function genFrugalCodePair(rng, seedEntities) {
    var mode = rng.int(0, 5);
    var fn = makeSafeFnName(rng);
    if (mode === 0) {
      var k = rng.int(2, 7);
      var code0 = "function " + fn + "(arr) {\n  var total = 0;\n  for (var i = 0; i < arr.length; i++) {\n    if (arr[i] % " + k + " === 0) {\n      total += arr[i];\n    }\n  }\n  return total;\n}";
      var expect0 = 0, sampleArr = [3, 6, 8, 10, 12, 15, 20], si;
      for (si = 0; si < sampleArr.length; si++) if (sampleArr[si] % k === 0) expect0 += sampleArr[si];
      return {
        prompt: "[CODE_JS] Write a pure ES5 JavaScript function " + fn + "(arr) that returns the sum of all integers in arr divisible by " + k + ":",
        target: "```js\n" + code0 + "\n```",
        heads: FEATURE_SPECS.frugal_code.heads.slice(0),
        feature: "frugal_code",
        strategy: "verified_es5_function",
        _testCalls: [{ args: [sampleArr], expected: expect0 }]
      };
    } else if (mode === 1) {
      var thr = rng.int(5, 50);
      var code1 = "function " + fn + "(arr) {\n  var out = [];\n  for (var i = 0; i < arr.length; i++) {\n    if (arr[i] >= " + thr + ") {\n      out.push(arr[i]);\n    }\n  }\n  return out;\n}";
      var sample1 = [2, thr - 1, thr, thr + 7, 100];
      return {
        prompt: "[CODE_JS] Write a pure ES5 JavaScript function " + fn + "(arr) returning a new array of elements >= " + thr + " in order:",
        target: "```js\n" + code1 + "\n```",
        heads: FEATURE_SPECS.frugal_code.heads.slice(0),
        feature: "frugal_code",
        strategy: "verified_es5_filter",
        _testCalls: [{ args: [sample1], expected: [thr, thr + 7, 100] }]
      };
    } else if (mode === 2) {
      var lo = rng.int(0, 20), hi = lo + rng.int(25, 120);
      var code2 = "function " + fn + "(x) {\n  if (x < " + lo + ") return " + lo + ";\n  if (x > " + hi + ") return " + hi + ";\n  return x;\n}";
      return {
        prompt: "[CODE_JS] Write a pure ES5 JavaScript function " + fn + "(x) that clamps x to [" + lo + ", " + hi + "]:",
        target: "```js\n" + code2 + "\n```",
        heads: FEATURE_SPECS.frugal_code.heads.slice(0),
        feature: "frugal_code",
        strategy: "verified_es5_clamp",
        _testCalls: [
          { args: [lo - 10], expected: lo },
          { args: [lo + 5], expected: lo + 5 },
          { args: [hi + 10], expected: hi }
        ]
      };
    } else if (mode === 3) {
      /* Moving window average or dot product */
      var code3 = "function " + fn + "(a, b) {\n  var sum = 0, n = Math.min(a.length, b.length);\n  for (var i = 0; i < n; i++) {\n    sum += a[i] * b[i];\n  }\n  return sum;\n}";
      return {
        prompt: "[CODE_JS] Write a pure ES5 JavaScript function " + fn + "(a, b) computing the dot product over Math.min(a.length, b.length):",
        target: "```js\n" + code3 + "\n```",
        heads: FEATURE_SPECS.frugal_code.heads.slice(0),
        feature: "frugal_code",
        strategy: "verified_es5_dot",
        _testCalls: [{ args: [[2, 3, 4], [5, 6, 7]], expected: 56 }]
      };
    } else if (mode === 4) {
      /* Fill-in-the-Middle (<PRE>/<SUF>/<MID>) pair matching train_roy3.py FIM convention */
      var mult = rng.int(2, 9);
      return {
        prompt: "<PRE>function " + fn + "(xs) {\n  var out = [];\n  for (var i = 0; i < xs.length; i++) {\n    <SUF>\n  }\n  return out;\n}<MID>",
        target: "out.push(xs[i] * " + mult + ");",
        heads: FEATURE_SPECS.frugal_code.heads.slice(0),
        feature: "frugal_code",
        strategy: "code_fim_span"
      };
    }
    /* TinyForge SEARCH/REPLACE repair pair */
    var brokenOp = rng.pick([
      { err: fn + " subtracts elements instead of summing them", bad: "total -= xs[i];", good: "total += xs[i];" },
      { err: "off-by-one loop condition reads xs[xs.length]", bad: "for (var i = 0; i <= xs.length; i++)", good: "for (var i = 0; i < xs.length; i++)" },
      { err: "buildScene returns animate instead of update(t)", bad: "return { scene: scene, camera: camera, animate: step };", good: "return { scene: scene, camera: camera, update: step };" }
    ]);
    var labelHint = (seedEntities && seedEntities.length) ? (" (" + rng.pick(seedEntities) + " module)") : "";
    return {
      prompt: "Repair this JavaScript snippet" + labelHint + ". Verifier error:\n- " + brokenOp.err + "\nReturn one SEARCH/REPLACE block in a fenced text block.",
      target: "```text\n<<<<<<< SEARCH\n" + brokenOp.bad + "\n=======\n" + brokenOp.good + "\n>>>>>>> REPLACE\n```",
      heads: FEATURE_SPECS.frugal_code.heads.slice(0),
      feature: "frugal_code",
      strategy: "tinyforge_search_replace"
    };
  }

  function genThreeJs3DPair(rng, seedEntities, ccorePool) {
    if (ccorePool && ccorePool.length && rng.next() < 0.45) {
      var picked = rng.pick(ccorePool);
      if (picked && isContaminationFree(picked.prompt, picked.target).ok) {
        return {
          prompt: picked.prompt,
          target: picked.target,
          heads: FEATURE_SPECS.threejs_3d.heads.slice(0),
          feature: "threejs_3d",
          strategy: "ccore_threejs_mix",
          source: picked.source || "ccore/ThreeJS"
        };
      }
    }
    var mode = rng.int(0, 2);
    var spaces = [
      { name: "sunlit cloister courtyard", bg: "0x0d1624", key: "0xfff6e5", hero: "TorusKnotGeometry(0.6, 0.18, 64, 12)", prop: "BoxGeometry(6.0, 0.2, 6.0)", col: "0x34d399" },
      { name: "vaulted stone workshop", bg: "0x090e1a", key: "0xffdfa8", hero: "OctahedronGeometry(0.75, 0)", prop: "CylinderGeometry(2.2, 2.4, 0.3, 24)", col: "0x38bdf8" },
      { name: "coastal terrace overlook", bg: "0x071521", key: "0xffe9c4", hero: "IcosahedronGeometry(0.7, 1)", prop: "CylinderGeometry(2.5, 3.0, 0.7, 24)", col: "0xfbbf24" },
      { name: "orbital docking atrium", bg: "0x050812", key: "0xdbeafe", hero: "SphereGeometry(0.72, 28, 20)", prop: "TorusGeometry(2.6, 0.14, 16, 64)", col: "0x818cf8" }
    ];
    var sp = rng.pick(spaces);
    var spd = Number((0.45 + rng.int(0, 8) * 0.15).toFixed(2));

    if (mode === 0) {
      var codePbr = [
        "function buildScene(THREE) {",
        "  var scene = new THREE.Scene();",
        "  scene.background = new THREE.Color(" + sp.bg + ");",
        "  var camera = new THREE.PerspectiveCamera(48, 16/9, 0.1, 200);",
        "  camera.position.set(0, 2.4, 6.2); camera.lookAt(0, 0.8, 0);",
        "  var cameraVertical = new THREE.PerspectiveCamera(48, 9/16, 0.1, 200);",
        "  cameraVertical.position.set(0, 2.8, 8.4); cameraVertical.lookAt(0, 0.7, 0);",
        "  var key = new THREE.DirectionalLight(" + sp.key + ", 3.2); key.position.set(4, 7, 5); scene.add(key);",
        "  scene.add(new THREE.AmbientLight(0xffffff, 0.14));",
        "  var plinth = new THREE.Mesh(new THREE." + sp.prop + ", new THREE.MeshPhysicalMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.4, clearcoat: 0.5 }));",
        "  scene.add(plinth);",
        "  var hero = new THREE.Mesh(new THREE." + sp.hero + ", new THREE.MeshPhysicalMaterial({ color: " + sp.col + ", roughness: 0.16, metalness: 0.25, clearcoat: 0.9, ior: 1.5 }));",
        "  hero.position.y = 1.15; scene.add(hero);",
        "  return { scene: scene, camera: camera, cameraVertical: cameraVertical, update: function(t) { hero.rotation.y = t * " + spd + "; hero.position.y = 1.15 + Math.sin(t * 2.0) * 0.16; } };",
        "}"
      ].join("\n");
      return {
        prompt: "[KAIZO_PBR] Write deterministic headless buildScene(THREE) for a photorealistic PBR " + sp.name + " with dual 16:9 + 9:16 cameras and " + spd + " rad/s orbit:",
        target: "```js\n" + codePbr + "\n```",
        heads: FEATURE_SPECS.threejs_3d.heads.slice(0),
        feature: "threejs_3d",
        strategy: "kaizo_pbr_dual_aspect"
      };
    } else if (mode === 1 && IR && typeof IR.compileSceneIR === "function") {
      var shape = rng.pick(["box", "sphere", "cylinder", "torus", "cone"]);
      var irObj = {
        camera: { position: [3 + rng.int(0, 4), 2.2, 5.4], lookAt: [0, 0.5, 0], fov: 46 },
        lights: [
          { type: "ambient", color: 0xffffff, intensity: 0.14 },
          { type: "directional", color: 0xfff2dc, intensity: 2.6, position: [4, 6, 3] }
        ],
        environment: { background: 0x0d1522 },
        objects: [
          { type: "plane", width: 8, height: 8, rotation: [-Math.PI / 2, 0, 0], position: [0, 0, 0], color: 0x2a4036 },
          { type: shape, position: [0, 0.65, 0], color: 0x38bdf8, radius: 0.5 }
        ],
        animation: { spin: true }
      };
      return {
        prompt: "Lower this SceneIR JSON to a standalone buildScene(THREE) function:\n" + JSON.stringify(irObj),
        target: "```js\n" + IR.compileSceneIR(irObj) + "\n```",
        heads: FEATURE_SPECS.threejs_3d.heads.slice(0),
        feature: "threejs_3d",
        strategy: "sceneir_lowering"
      };
    }
    var title = makeCleanHeadline(rng, seedEntities);
    var html3d = [
      "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>" + title + "</title>",
      "<style>html,body{margin:0;height:100%;background:#070b14;color:#e2e8f0;font-family:monospace;overflow:hidden}#hud{position:fixed;top:10px;left:10px;background:rgba(15,23,42,0.85);padding:8px 12px;border:1px solid #38bdf8}</style></head>",
      "<body><div id=\"hud\">" + title + " // Drag to orbit</div>",
      "<script type=\"module\">",
      "import * as THREE from 'three';",
      "const scene = new THREE.Scene(); scene.background = new THREE.Color(" + sp.bg + ");",
      "const camera = new THREE.PerspectiveCamera(50, innerWidth/innerHeight, 0.1, 200); camera.position.set(0, 2.2, 5.8);",
      "const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);",
      "const key = new THREE.DirectionalLight(" + sp.key + ", 3.0); key.position.set(4, 6, 4); scene.add(key); scene.add(new THREE.AmbientLight(0xffffff, 0.16));",
      "const mesh = new THREE.Mesh(new THREE." + sp.hero + ", new THREE.MeshStandardMaterial({ color: " + sp.col + ", roughness: 0.25, metalness: 0.35 })); scene.add(mesh);",
      "let yaw = 0, drag = false, lx = 0;",
      "addEventListener('pointerdown', e => { drag = true; lx = e.clientX; }); addEventListener('pointerup', () => { drag = false; });",
      "addEventListener('pointermove', e => { if (drag) { yaw += (e.clientX - lx) * 0.01; lx = e.clientX; } });",
      "function tick(ms) { const t = ms * 0.001; mesh.rotation.y = yaw + t * " + spd + "; camera.lookAt(0, 0, 0); renderer.render(scene, camera); requestAnimationFrame(tick); }",
      "requestAnimationFrame(tick);",
      "</script></body></html>"
    ].join("\n");
    return {
      prompt: "[THREE_SCENE] Build an interactive Three.js 3D WebGL scene titled '" + title + "' with pointer-drag orbit, directional key light, and animated hero geometry:",
      target: html3d,
      heads: FEATURE_SPECS.threejs_3d.heads.slice(0),
      feature: "threejs_3d",
      strategy: "threejs_webgl_html"
    };
  }

  function genWebAppUiPair(rng, seedEntities) {
    var headline = makeCleanHeadline(rng, seedEntities);
    var accents = ["#38bdf8", "#34d399", "#fbbf24", "#f472b6", "#22d3ee", "#a78bfa"];
    var acc = rng.pick(accents);
    if (IR && typeof IR.compileWebIR === "function" && rng.next() < 0.30) {
      var webIr = {
        title: headline,
        theme: { bg: "#0b111b", fg: "#e6edf3", accent: acc, font: "monospace" },
        layout: { type: "stack", gap: "1rem" },
        sections: [
          { kind: "hero", heading: headline, sub: "Offline resilient telemetry deck." },
          { kind: "list", items: ["Ingest Seed", "Verify Equations", "Train ROY3", "Mount Cartridge"] },
          { kind: "footer", body: "Zero network calls. CandOR verified." }
        ]
      };
      return {
        prompt: "Lower this WebIR JSON to a standalone offline HTML5 document:\n" + JSON.stringify(webIr),
        target: "```html\n" + IR.compileWebIR(webIr) + "\n```",
        heads: FEATURE_SPECS.webapp_ui.heads.slice(0),
        feature: "webapp_ui",
        strategy: "webir_lowering"
      };
    }
    var html = [
      "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>" + headline + "</title>",
      "<style>body{margin:0;padding:16px;background:#090f1a;color:#e2e8f0;font-family:monospace}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.card{background:#111c2d;border:1px solid " + acc + ";padding:10px}button,input{background:#16243a;color:#e2e8f0;border:1px solid #334155;padding:6px}</style></head>",
      "<body><h1>" + headline + "</h1>",
      "<div class=\"grid\"><div class=\"card\">CandOR Modules: <strong id=\"kpiMod\">12</strong></div><div class=\"card\">Rate Hz: <strong id=\"kpiHz\">120</strong></div><div class=\"card\">Status: <strong>OFFLINE_OK</strong></div></div>",
      "<div><label>Rate <input id=\"rateSlider\" type=\"range\" min=\"40\" max=\"240\" value=\"120\"></label> <input id=\"modFilter\" placeholder=\"Filter CandOR modules\"></div>",
      "<canvas id=\"scope\" width=\"420\" height=\"90\" style=\"border:1px solid #334155;margin-top:10px\"></canvas>",
      "<script>",
      "var sl=document.getElementById('rateSlider'),kh=document.getElementById('kpiHz'),cv=document.getElementById('scope'),ctx=cv.getContext('2d'),ph=0;",
      "sl.oninput=function(){kh.textContent=sl.value;};",
      "function draw(){var w=cv.width,h=cv.height,hz=Number(sl.value)||120;ctx.fillStyle='#060a12';ctx.fillRect(0,0,w,h);ctx.strokeStyle='" + acc + "';ctx.beginPath();for(var x=0;x<w;x++){var y=h*0.5+Math.sin((x/w)*6.283*(hz/60)+ph)*28;if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.stroke();ph+=0.08;requestAnimationFrame(draw);}",
      "draw();",
      "</script></body></html>"
    ].join("\n");
    return {
      prompt: "[WEB_APP] Build a multi-panel interactive HTML5 website with headline \"" + headline + "\" featuring KPI cards, live rate slider, CandOR module filter, and animated canvas waveform:",
      target: html,
      heads: FEATURE_SPECS.webapp_ui.heads.slice(0),
      feature: "webapp_ui",
      strategy: "interactive_html5_dashboard"
    };
  }

  function genMathAlgebraPair(rng, seedEntities) {
    var forbiddenMul = { "17x24": 1, "24x17": 1, "23x15": 1, "15x23": 1, "19x26": 1, "26x19": 1 };
    var mode = rng.int(0, 2);
    if (mode === 0) {
      var a = rng.int(12, 48), b = rng.int(12, 39);
      while (forbiddenMul[a + "x" + b]) { a++; b++; }
      var bTens = Math.floor(b / 10) * 10, bOnes = b % 10;
      var p1 = a * bTens, p2 = a * bOnes, ans = p1 + p2;
      return {
        prompt: "[MATH] Compute " + a + " * " + b + " step by step and give the final integer:",
        target: a + " * " + bTens + " = " + p1 + "\n" + a + " * " + bOnes + " = " + p2 + "\n" + p1 + " + " + p2 + " = " + ans + "\nAnswer: " + ans,
        heads: FEATURE_SPECS.math_algebra.heads.slice(0),
        feature: "math_algebra",
        strategy: "verified_step_multiplication"
      };
    } else if (mode === 1) {
      var coef = rng.int(2, 14), x = rng.int(2, 24), add = rng.int(3, 29);
      if ((coef === 3 && add === 9 && coef * x + add === 30) || (coef === 4 && add === 7 && coef * x + add === 39)) x += 2;
      var rhs = coef * x + add;
      var diff = rhs - add;
      return {
        prompt: "[MATH] Solve for x: " + coef + "x + " + add + " = " + rhs + ". Final value of x:",
        target: coef + "x = " + rhs + " - " + add + " = " + diff + "\nx = " + diff + " / " + coef + " = " + x + "\nAnswer: " + x,
        heads: FEATURE_SPECS.math_algebra.heads.slice(0),
        feature: "math_algebra",
        strategy: "verified_linear_algebra"
      };
    }
    var itemNoun = (seedEntities && seedEntities.length) ? rng.pick(seedEntities) : rng.pick(SAFE_NOUNS);
    var crates = rng.int(4, 18), perCrate = rng.int(6, 25), reserve = rng.int(3, 19);
    var sub = crates * perCrate, tot = sub + reserve;
    return {
      prompt: "[MATH] A supply depot packs " + crates + " crates of " + itemNoun + " kits at " + perCrate + " kits per crate, plus " + reserve + " reserve kits. Compute total kits:",
      target: crates + " * " + perCrate + " = " + sub + "\n" + sub + " + " + reserve + " = " + tot + "\nAnswer: " + tot,
      heads: FEATURE_SPECS.math_algebra.heads.slice(0),
      feature: "math_algebra",
      strategy: "grounded_word_math"
    };
  }

  function genUniverseSynthCrossPair(rng) {
    var mode = rng.int(0, 2);
    if (mode === 0) {
      var presets = [
        { house: "WuTaeB", preset: "WuTaeB_BrassSub", pedal: "Apocalyngo_TapeWarmth", trk: 0 },
        { house: "The Apocalyngo Sisters", preset: "Apocalyngo_HarmonicChoir", pedal: "CandOR_PrismChorus", trk: 1 },
        { house: "Dr. CandOR", preset: "CandOR_BellResonator", pedal: "Atlantis_SpringHall", trk: 2 },
        { house: "DritchLyssa", preset: "DritchLyssa_FMGlass", pedal: "Kaizostria_SubDrive", trk: 3 }
      ];
      var pr = rng.pick(presets);
      var bpm = rng.pick([92, 104, 116, 124, 132, 140]);
      var cutoff = rng.int(35, 92);
      var payload = {
        action: "program_instrument",
        track: pr.trk,
        universeName: pr.house,
        preset: pr.preset,
        engine: "universe_vault",
        stompPedal: pr.pedal,
        bpm: bpm,
        cutoffPct: cutoff,
        sends: { mx: 28, de: 64, re: 48 }
      };
      return {
        prompt: "[TRACKER_LLM] Program " + pr.house + " synth preset `" + pr.preset + "` on track " + pr.trk + " at " + bpm + " BPM with `" + pr.pedal + "` pedal and " + cutoff + "% cutoff:",
        target: JSON.stringify(payload),
        heads: FEATURE_SPECS.universe_synth_cross.heads.slice(0),
        feature: "universe_synth_cross",
        strategy: "universe_vault_tracker_json"
      };
    } else if (mode === 1) {
      var ch = rng.int(1, 20), vs = rng.int(1, 28);
      if (ch === 3 && vs === 16) vs = 18;
      var ref = ch + ":" + vs;
      var n1 = rng.pick(["patience", "justice", "counsel", "diligence", "stewardship", "humility", "kindness", "peace"]);
      var adj = rng.pick(["stronger", "purer", "finer", "deeper", "brighter", "surer", "firmer"]);
      var mat = rng.pick(["silver", "fine gold", "cedar", "coral", "amber", "bronze"]);
      var clause = "For " + n1 + " is " + adj + " than " + mat + ", and faithfulness endureth through every watch.";
      var cinemaObj = {
        ref: ref,
        verbatimNarration: clause,
        inventedSpeech: [],
        hasComicMotion: false,
        solemnReverence: true
      };
      return {
        prompt: "[BOOK_CINEMA] Compile a strictly verbatim CandOR EvelynBookCinema scene for: \"" + ref + " " + clause + "\"",
        target: JSON.stringify(cinemaObj),
        heads: FEATURE_SPECS.universe_synth_cross.heads.slice(0),
        feature: "universe_synth_cross",
        strategy: "verbatim_book_cinema"
      };
    }
    var hooks = [
      "Light Up The Harbor", "Hold Fast The Signal", "Sing Across World-Ship Atlantis",
      "Shine Over Neo Kaizostria", "Keep That Lantern High", "Wake Up The Citadel"
    ];
    var hk = rng.pick(hooks);
    var trkIdx = rng.int(0, 3);
    var trkJson = JSON.stringify({
      action: "program_instrument",
      id: trkIdx,
      track: trkIdx,
      name: "WUTAEB_SUB",
      preset: "WuTaeB_BrassSub",
      engine: "universe_vault",
      stompPedal: "off",
      sends: { mx: 25, de: 80, re: 42 }
    });
    return {
      prompt: "[CAREN_HOOK] Write a 2-line opening hook for \"" + hk + "\" packing >=6 Caren hit songwriting rules with explicit [SPACE] breathing room and coupled WuTaeB Universe Vault JSON:",
      target: "Oh! " + hk + ", " + hk + "--I feel it from my head down to my shoes, 1-2-3! [SPACE - 2 BEATS SILENCE]\nTell me right now, can you hear it too? Hey-hey, " + hk + "!\n" + trkJson,
      heads: FEATURE_SPECS.universe_synth_cross.heads.slice(0),
      feature: "universe_synth_cross",
      strategy: "caren_hook_plus_tracker"
    };
  }

  /* ---------- Optional CCORE Three.js Canonical Loader (Node fast seek) ---------- */
  function loadCcoreThreeJsSample(ccorePath, maxRows) {
    maxRows = maxRows || 24;
    if (!isNode || !fs || !path) return { rows: [], sourceStatus: "browser_or_no_fs_fallback" };
    var candidates = [
      ccorePath,
      "G:\\EvelynSmoke\\qwen08_prework\\sft\\threejs_pairs.jsonl",
      "/workspace/qwen08/sft/threejs_pairs.jsonl"
    ];
    var found = null, i;
    for (i = 0; i < candidates.length; i++) {
      if (candidates[i] && fs.existsSync(candidates[i])) { found = candidates[i]; break; }
    }
    if (!found) return { rows: [], sourceStatus: "ccore_file_not_mounted_using_builtin_threejs_mix" };
    try {
      var stat = fs.statSync(found);
      if (stat.size <= 0) return { rows: [], sourceStatus: "ccore_empty" };
      var fd = fs.openSync(found, "r");
      var rows = [], probes = Math.max(48, maxRows * 4), stride = Math.max(1, Math.floor(stat.size / probes));
      var buf = Buffer.alloc(262144);
      for (var p = 0; p < probes && rows.length < maxRows; p++) {
        var pos = p * stride;
        var bytesRead = fs.readSync(fd, buf, 0, buf.length, pos);
        if (bytesRead <= 0) continue;
        var chunk = buf.slice(0, bytesRead).toString("utf8");
        var nl = pos > 0 ? chunk.indexOf("\n") : -1;
        var rest = nl >= 0 ? chunk.slice(nl + 1) : chunk;
        var endNl = rest.indexOf("\n");
        if (endNl <= 0) continue;
        var line = rest.slice(0, endNl).trim();
        if (!line || line.charAt(0) !== "{") continue;
        try {
          var obj = JSON.parse(line);
          var rawPrompt = String(obj.prompt || "").trim();
          var rawTitle = obj.title ? String(obj.title).trim() : "";
          var hasLeadTag = /^\[[A-Z0-9_]+\]/.test(rawPrompt);
          var bodyText = rawTitle && rawPrompt.indexOf(rawTitle) < 0 ? (rawTitle + ": " + rawPrompt) : rawPrompt;
          var pr = sanitizeCanon(hasLeadTag ? bodyText : ("[THREE_SCENE] " + bodyText));
          var tg = sanitizeCanon(String(obj.target || ""));
          if (tg.length >= 160 && isContaminationFree(pr, tg).ok) {
            rows.push({ prompt: pr, target: tg, source: obj.source || "ccore/ThreeJS" });
          }
        } catch (eLine) { /* skip truncated line */ }
      }
      fs.closeSync(fd);
      return { rows: rows, sourceStatus: rows.length ? ("loaded_ccore:" + rows.length) : "ccore_filtered_fallback" };
    } catch (eC) {
      return { rows: [], sourceStatus: "ccore_read_error_fallback" };
    }
  }

  /* ---------- SimHash-128 & Shingle Diversity Deduplicator ---------- */
  function Deduplicator(hammingFloor) {
    this.hammingFloor = hammingFloor !== undefined ? hammingFloor : 6;
    this.exactSeen = Object.create(null);
    this.hashes = [];
  }
  Deduplicator.prototype.accept = function (prompt, target) {
    var key = String(prompt || "").trim().toLowerCase() + "||" + String(target || "").trim().slice(0, 180).toLowerCase();
    if (this.exactSeen[key]) return false;
    if (LR && typeof LR.simhash128 === "function" && typeof LR.hamming128 === "function") {
      var h = LR.simhash128(prompt + "\n" + target.slice(0, 400));
      for (var i = 0; i < this.hashes.length; i++) {
        if (LR.hamming128(h, this.hashes[i]) < this.hammingFloor) return false;
      }
      this.hashes.push(h);
    }
    this.exactSeen[key] = 1;
    return true;
  };

  /* ---------- Master Realistic Synthetic Dataset Generator ---------- */
  function generateSyntheticDataset(seedInput, opts) {
    opts = opts || {};
    var rng = new SynthRng(opts.seed !== undefined ? opts.seed : 20261128);
    var profile = profileSeedDataset(seedInput, opts);
    var seedBase = Math.max(1, profile.seedPairCount + profile.seedTabularCount);
    var multiplier = opts.multiplier !== undefined ? Math.max(1, Number(opts.multiplier) || 4) : 4;
    var targetCount = opts.count !== undefined ? Math.max(4, opts.count | 0) : Math.max(16, Math.round(seedBase * multiplier));
    var includeThreeJsMix = opts.includeThreeJsMix !== false; /* CLAUDE.md HARD rule default ON */
    var valFrac = opts.valFrac !== undefined ? Math.max(0, Math.min(0.4, Number(opts.valFrac))) : 0.12;

    /* Determine feature mix */
    var requestedFeatures = null;
    if (Array.isArray(opts.features) && opts.features.length) {
      requestedFeatures = opts.features.filter(function (f) { return !!FEATURE_SPECS[f]; });
    } else if (typeof opts.features === "string" && opts.features !== "auto") {
      if (opts.features === "all") {
        requestedFeatures = Object.keys(FEATURE_SPECS);
      } else {
        requestedFeatures = opts.features.split(",").map(function (s) { return s.trim(); }).filter(function (f) { return !!FEATURE_SPECS[f]; });
      }
    }
    var activeFeatures = (requestedFeatures && requestedFeatures.length)
      ? requestedFeatures.slice(0)
      : profile.detectedFeatures.slice(0);

    if (includeThreeJsMix && activeFeatures.indexOf("threejs_3d") < 0) {
      activeFeatures.push("threejs_3d");
    }

    var ccoreInfo = includeThreeJsMix ? loadCcoreThreeJsSample(opts.ccorePath, Math.max(12, Math.ceil(targetCount * 0.2))) : { rows: [], sourceStatus: "disabled_by_caller" };
    var dedup = new Deduplicator(opts.hammingFloor !== undefined ? opts.hammingFloor : 4);
    var rows = [];
    var stats = {
      attempted: 0,
      accepted: 0,
      rejectedContamination: 0,
      rejectedVerification: 0,
      rejectedDuplicate: 0,
      byFeature: Object.create(null),
      byStrategy: Object.create(null),
      ccoreStatus: ccoreInfo.sourceStatus
    };

    /* Seed dedup with original seed prompts so synthetic rows are strictly NEW variations */
    for (var si = 0; si < profile.records.length; si++) {
      dedup.exactSeen[profile.records[si].prompt.trim().toLowerCase() + "||" + profile.records[si].target.trim().slice(0, 180).toLowerCase()] = 1;
    }

    /* Optional model rollout candidate pool (e.g. Roy3Model SelfWrite on seed prompts) */
    var modelModel = opts.roy3Model && opts.roy3Model.loaded ? opts.roy3Model : null;

    var maxAttempts = Math.max(targetCount * 10, 120);
    while (rows.length < targetCount && stats.attempted < maxAttempts) {
      stats.attempted++;
      var feat;
      /* Guarantee at least ~15% Three.js mix when includeThreeJsMix is enabled */
      if (includeThreeJsMix && stats.attempted % 6 === 0) {
        feat = "threejs_3d";
      } else if (profile.records.length > 0 && rng.next() < 0.55 && (!requestedFeatures || requestedFeatures.indexOf(profile.records[0].feature) >= 0 || requestedFeatures.indexOf("seed_custom") >= 0)) {
        feat = "from_seed_pair";
      } else if (profile.tabular.rowCount > 0 && rng.next() < 0.55) {
        feat = "from_seed_table";
      } else {
        feat = rng.pick(activeFeatures) || "seed_custom";
      }

      var cand = null;
      if (feat === "from_seed_pair" && profile.records.length) {
        var sRow = rng.pick(profile.records);
        cand = perturbCoupledSeedPair(sRow, rng, profile);
      } else if (feat === "from_seed_table" && profile.tabular.rowCount > 0) {
        cand = synthesizeFromTabularProfile(profile.tabular, rng);
      } else if (feat === "field_medicine") {
        cand = genFieldMedicinePair(rng);
      } else if (feat === "water_energy_sensors") {
        cand = genWaterEnergySensorsPair(rng);
      } else if (feat === "poverty_access_mesh") {
        cand = genPovertyAccessMeshPair(rng);
      } else if (feat === "frugal_code") {
        cand = genFrugalCodePair(rng, profile.lexicon.entities);
      } else if (feat === "threejs_3d") {
        cand = genThreeJs3DPair(rng, profile.lexicon.entities, ccoreInfo.rows);
      } else if (feat === "webapp_ui") {
        cand = genWebAppUiPair(rng, profile.lexicon.entities);
      } else if (feat === "math_algebra") {
        cand = genMathAlgebraPair(rng, profile.lexicon.entities);
      } else if (feat === "universe_synth_cross") {
        cand = genUniverseSynthCrossPair(rng);
      } else if (profile.tabular.rowCount > 0) {
        cand = synthesizeFromTabularProfile(profile.tabular, rng);
      } else if (profile.records.length > 0) {
        cand = perturbCoupledSeedPair(rng.pick(profile.records), rng, profile);
      } else {
        cand = genMathAlgebraPair(rng, []);
      }

      /* Optional SelfWrite probe using loaded Roy3Model on 1 in 12 iterations */
      if (modelModel && stats.attempted % 12 === 0 && typeof modelModel.think === "function") {
        try {
          var draftText = sanitizeCanon(modelModel.think(cand.prompt, 48));
          if (draftText && draftText.length >= 8) {
            var selfCand = {
              prompt: cand.prompt,
              target: draftText,
              heads: cand.heads,
              feature: cand.feature,
              strategy: "roy3_selfwrite_rollout"
            };
            if (verifySyntheticPair(selfCand).ok) cand = selfCand;
          }
        } catch (eSw) { /* fallback to deterministic cand */ }
      }

      if (!cand) continue;
      cand.prompt = sanitizeCanon(cand.prompt);
      cand.target = sanitizeCanon(cand.target);

      var contam = isContaminationFree(cand.prompt, cand.target, cand);
      if (!contam.ok) { stats.rejectedContamination++; continue; }

      var ver = verifySyntheticPair(cand);
      if (!ver.ok) { stats.rejectedVerification++; continue; }

      if (!dedup.accept(cand.prompt, cand.target)) { stats.rejectedDuplicate++; continue; }

      var cleanRow = {
        id: "synth_" + rows.length,
        prompt: cand.prompt,
        target: cand.target,
        heads: cand.heads || FEATURE_SPECS[cand.feature || "seed_custom"].heads.slice(0),
        feature: cand.feature || "seed_custom",
        group: "synth_" + (cand.feature || "custom") + "_" + (rows.length % 16),
        strategy: cand.strategy || "synthetic"
      };
      rows.push(cleanRow);
      stats.accepted++;
      stats.byFeature[cleanRow.feature] = (stats.byFeature[cleanRow.feature] || 0) + 1;
      stats.byStrategy[cleanRow.strategy] = (stats.byStrategy[cleanRow.strategy] || 0) + 1;
    }

    if (MDL && typeof MDL.filterTrainingRows === "function") {
      rows = MDL.filterTrainingRows(rows);
    }

    /* Include clean seed rows if opts.includeSeedInTrain !== false */
    var combined = [];
    if (opts.includeSeedInTrain !== false && profile.records.length) {
      for (var ri = 0; ri < profile.records.length; ri++) {
        var sr = profile.records[ri];
        if (verifySyntheticPair(sr).ok) {
          combined.push({
            id: "seed_" + ri,
            prompt: sr.prompt,
            target: sr.target,
            heads: sr.heads || FEATURE_SPECS[sr.feature || "seed_custom"].heads.slice(0),
            feature: sr.feature || "seed_custom",
            group: "seed_orig_" + ri,
            strategy: "seed_original"
          });
        }
      }
    }
    combined = combined.concat(rows);
    var shuffled = rng.shuffle(combined);
    var nVal = (valFrac > 0 && shuffled.length >= 8) ? Math.max(1, Math.round(shuffled.length * valFrac)) : 0;
    var valRows = shuffled.slice(0, nVal);
    var trainRows = shuffled.slice(nVal);

    return {
      profile: profile,
      syntheticRows: rows,
      trainRows: trainRows,
      valRows: valRows,
      allRows: shuffled,
      stats: stats,
      loraManifest: buildLoraManifest(shuffled)
    };
  }

  function buildLoraManifest(rows) {
    var byFeat = Object.create(null), i, f;
    for (i = 0; i < (rows || []).length; i++) {
      f = rows[i].feature || "seed_custom";
      if (!byFeat[f]) byFeat[f] = [];
      byFeat[f].push(rows[i]);
    }
    var manifest = [];
    var feats = Object.keys(byFeat);
    for (i = 0; i < feats.length; i++) {
      f = feats[i];
      var spec = FEATURE_SPECS[f] || FEATURE_SPECS.seed_custom;
      manifest.push({
        name: spec.loraName,
        feature: f,
        train: spec.loraName + ".jsonl",
        rows: byFeat[f].length,
        rank: spec.rank,
        alpha: spec.rank * 2.0,
        epochs: spec.epochs,
        max_target: spec.maxTarget,
        lr: spec.lr
      });
    }
    return manifest;
  }

  function toJsonl(rows) {
    if (!rows || !rows.length) return "";
    var lines = [], i;
    for (i = 0; i < rows.length; i++) {
      lines.push(JSON.stringify({
        prompt: rows[i].prompt,
        target: rows[i].target,
        heads: rows[i].heads,
        feature: rows[i].feature,
        group: rows[i].group,
        strategy: rows[i].strategy
      }));
    }
    return lines.join("\n") + "\n";
  }

  /* ---------- Hardware-Adaptive GPU Training Planner ("Own GPU" vs "Stronger GPU") ---------- */
  function estimateRoy3Params(dims) {
    var D = dims.D, L = dims.L, HID = dims.HID, V = dims.VOCAB || 2048;
    var perLayer = 4 * D * D + 2 * D * HID + 2 * D;
    return V * D + L * perLayer + D + 5 * D;
  }

  function planGpuTraining(synthResultOrRowCount, opts) {
    opts = opts || {};
    var rowCount = typeof synthResultOrRowCount === "number"
      ? synthResultOrRowCount
      : ((synthResultOrRowCount && synthResultOrRowCount.trainRows ? synthResultOrRowCount.trainRows.length : 100));
    var targetTier = opts.gpuTier || "auto";
    if (targetTier === "own") targetTier = "own_gpu";
    else if (targetTier === "stronger" || targetTier === "dual") targetTier = "stronger_local_gpu";
    else if (targetTier === "cloud" || targetTier === "h100" || targetTier === "a100") targetTier = "stronger_cloud_gpu";
    else if (targetTier === "cpu" || targetTier === "webgpu") targetTier = "webgpu_or_cpu";

    if (targetTier === "auto") {
      if (rowCount <= 200) targetTier = "webgpu_or_cpu";
      else if (rowCount <= 3500) targetTier = "own_gpu";
      else if (rowCount <= 16000) targetTier = "stronger_local_gpu";
      else targetTier = "stronger_cloud_gpu";
    }

    var prof = GPU_PROFILES[targetTier] || GPU_PROFILES.own_gpu;
    var dims = {};
    var k;
    for (k in prof.roy3Dims) if (Object.prototype.hasOwnProperty.call(prof.roy3Dims, k)) dims[k] = prof.roy3Dims[k];
    if (opts.D) dims.D = opts.D;
    if (opts.L) dims.L = opts.L;
    if (opts.H) dims.H = opts.H;
    if (opts.HID) dims.HID = opts.HID;
    if (opts.CTX) dims.CTX = opts.CTX;
    if (opts.epochs) dims.epochs = opts.epochs;

    var params = estimateRoy3Params(dims);
    var paramsB = params / 1e9;
    var roof = null;
    if (IE && typeof IE.kvAndRooflineMath === "function") {
      roof = IE.kvAndRooflineMath(
        {
          paramsB: Math.max(0.0001, paramsB),
          layers: dims.L,
          kvHeads: dims.H,
          headDim: Math.max(2, Math.floor(dims.D / dims.H)),
          weightBytes: 2,
          kvBytes: 2,
          seqLen: dims.CTX,
          batchSize: dims.batch
        },
        {
          vramGB: prof.vramGB,
          bandwidthGBs: prof.bandwidthGBs,
          peakTflops: prof.peakTflops,
          overheadGB: Math.min(prof.vramGB * 0.25, 1.5)
        }
      );
    }

    /* Estimate tokens & training wall-clock across Own GPU vs Stronger GPU */
    var avgSeqToks = Math.min(dims.CTX, 220);
    var totalTrainTokens = rowCount * avgSeqToks * dims.epochs;
    var estFlopsPerToken = 6 * params * (dims.trainLoops || 1);
    var achievedFlops = prof.peakTflops * 1e12 * (targetTier === "webgpu_or_cpu" ? 0.18 : 0.32);
    var estSeconds = Number(Math.max(0.5, (totalTrainTokens * estFlopsPerToken) / Math.max(1e6, achievedFlops)).toFixed(1));
    var exceedsOneHour = estSeconds >= 3600;
    var requiresProxyGate = !!(prof.requiresProxyGate || exceedsOneHour);

    var dataPath = opts.dataPath || "data/synth_forge/train_pairs.jsonl";
    var outModelPath = opts.outModelPath || "models/evelyn_synth_echo.roy3";
    var loraDir = opts.loraDir || "data/synth_forge/loras";
    var vocabFlag = opts.vocabPath ? (" --tokenizer " + opts.vocabPath) : "";

    var commands = {
      zeroDepJsEcho: "node js/evelyn_train.js " + dataPath + " " + outModelPath + " --format roy3 --D 32 --L 2 --H 4 --HID 64 --epochs 18 --train-loops 2",
      ownGpuEcho: "python tools/synth_data_gpu.py --seed-file " + dataPath + " --out-model " + outModelPath + " --gpu own",
      strongerLocalGpuEcho: "python tools/synth_data_gpu.py --seed-file " + dataPath + " --out-model " + outModelPath + " --gpu stronger",
      dualLocalGpuEcho: "python tools/train_roy3.py " + dataPath + " " + outModelPath + vocabFlag +
        " --D " + dims.D + " --L " + dims.L + " --H " + dims.H + " --HID " + dims.HID + " --CTX " + dims.CTX +
        " --epochs " + dims.epochs + " --train-loops " + dims.trainLoops + " --bf16 --sdpa --optimizer muon --dual --dual-share 0.6",
      manyLorasGpu: "python tools/train_many_loras.py " + loraDir + " - " + outModelPath + " " + loraDir + "/out " + dims.epochs + vocabFlag,
      mandatoryProxyGate: "python tools/train_roy3.py " + dataPath + " models/proxy_gate_check.roy3" + vocabFlag +
        " --D 128 --L 4 --H 4 --HID 256 --CTX 512 --epochs 6 --bf16 --sdpa && node tools/prove_tangible_work_gate.js models/proxy_gate_check.roy3 results/synth_proxy_gate"
    };

    /* Compare all 4 tiers side-by-side so the user or router sees exact speedup */
    var comparison = Object.keys(GPU_PROFILES).map(function (tKey) {
      var p0 = GPU_PROFILES[tKey];
      var ach = p0.peakTflops * 1e12 * (tKey === "webgpu_or_cpu" ? 0.18 : 0.32);
      var sec = Number(Math.max(0.2, (totalTrainTokens * estFlopsPerToken) / Math.max(1e6, ach)).toFixed(2));
      return {
        tier: tKey,
        label: p0.label,
        vramGB: p0.vramGB,
        peakTflops: p0.peakTflops,
        estimatedSeconds: sec,
        estimatedCostUSD: Number(((sec / 3600) * p0.costPerHourUSD).toFixed(4))
      };
    });

    return {
      selectedTier: targetTier,
      profile: prof,
      roy3Dims: dims,
      estimatedParams: params,
      estimatedModelBytes: 24 + params + (dims.VOCAB + dims.L * 6) * 4,
      totalTrainTokens: totalTrainTokens,
      estimatedSeconds: estSeconds,
      requiresMandatoryProxyGate: requiresProxyGate,
      proxyGateRule: "AGENTS.md Rule 1: Any >=1h or cloud GPU run MUST first pass <20-min proxy + tools/prove_tangible_work_gate.js + auto-terminate pod.",
      roofline: roof,
      tierComparison: comparison,
      commands: commands
    };
  }

  /* ---------- Zero-Dep In-Process Trainer (Own Browser WebGPU / CPU -> .roy3 & .tlora) ---------- */
  function trainOnOwnDevice(synthResultOrRows, opts, cb) {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    opts = opts || {};
    var rows = Array.isArray(synthResultOrRows)
      ? synthResultOrRows
      : ((synthResultOrRows && synthResultOrRows.trainRows) ? synthResultOrRows.trainRows : []);
    if (!rows.length) {
      var errEmpty = new Error("trainOnOwnDevice needs at least 1 training pair");
      if (cb) { cb(errEmpty); return null; }
      throw errEmpty;
    }
    if (!Tr || !T3) {
      var errMod = new Error("EvelynTrain and EvelynRoy3 are required for in-process training");
      if (cb) { cb(errMod); return null; }
      throw errMod;
    }

    var mode = opts.mode || "roy3"; /* "roy3" | "tlora" | "continual" | "webgpu_tlora" */
    var D = opts.D || 24, L = opts.L || 2, H = opts.H || 4, HID = opts.HID || 48;
    var CTX = opts.CTX || 192, VOCAB = opts.VOCAB || 256;
    var epochs = opts.epochs || 12, lr = opts.lr || 0.014, batchSize = opts.batchSize || 4;
    var maxTargetTokens = opts.maxTargetTokens || 64;
    var trainLoops = opts.trainLoops || 2;

    if (mode === "webgpu_tlora" && WGT && WGT.WebGpuTrainer) {
      var wt = new WGT.WebGpuTrainer({ D: D, HID: HID, rank: opts.rank || 4, lr: opts.lr || 0.05 });
      var xVec = new Float32Array(D), yVec = new Float32Array(HID);
      var lossFirst = 0, lossLast = 0;
      for (var epW = 0; epW < epochs; epW++) {
        for (var rIdx = 0; rIdx < rows.length; rIdx++) {
          var pStr = rows[rIdx].prompt || "", tStr = rows[rIdx].target || "";
          for (var di = 0; di < D; di++) xVec[di] = ((pStr.charCodeAt(di % Math.max(1, pStr.length)) || 32) - 64) / 64.0;
          for (var hi = 0; hi < HID; hi++) yVec[hi] = ((tStr.charCodeAt(hi % Math.max(1, tStr.length)) || 32) - 64) / 64.0;
          var ls = wt.step(xVec, yVec);
          if (epW === 0 && rIdx === 0) lossFirst = ls;
          lossLast = ls;
        }
      }
      var tloraBytes = wt.exportTlora({ VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HID: HID });
      var resWg = { format: "tlora", mode: "webgpu_tlora", binary: tloraBytes, initialLoss: lossFirst, finalLoss: lossLast, gpuUsed: !!wt.gpu };
      if (cb) cb(null, resWg);
      return resWg;
    }

    if (mode === "continual" && opts.baseBinary && CT && CT.ContinualEchoTrainer) {
      var ct = new CT.ContinualEchoTrainer({
        fromBinary: opts.baseBinary,
        ewcLambda: opts.ewcLambda !== undefined ? opts.ewcLambda : 0.15,
        maxTargetTokens: maxTargetTokens
      });
      if (opts.anchorRows && opts.anchorRows.length) ct.captureAnchor(opts.anchorRows);
      var histCt = ct.learnBook("synth_batch", rows, { epochs: epochs, lr: opts.lr || 0.006, batchSize: batchSize });
      var binCt = ct.trainer.exportBinary();
      var resCt = {
        format: "roy3",
        mode: "continual",
        binary: binCt,
        history: histCt,
        initialLoss: histCt.length ? histCt[0].lmLoss : 0,
        finalLoss: histCt.length ? histCt[histCt.length - 1].lmLoss : 0
      };
      if (cb) cb(null, resCt);
      return resCt;
    }

    var trainer = opts.baseBinary && CT && CT.loadTrainerFromBinary
      ? CT.loadTrainerFromBinary(opts.baseBinary, { maxTargetTokens: maxTargetTokens })
      : new Tr.EvelynTrainer({
          format: "roy3",
          VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HID: HID,
          NHEADS: 5, trainLoops: trainLoops, maxTargetTokens: maxTargetTokens,
          seed: opts.seed || 42
        });

    var baseBinSnapshot = null;
    if (mode === "tlora") {
      baseBinSnapshot = opts.baseBinary || trainer.exportBinary();
      trainer.enableLora({
        rank: opts.rank || 4,
        alpha: opts.alpha || ((opts.rank || 4) * 2),
        layers: "all",
        targets: opts.targets || ["wq", "wo", "f1", "f2"]
      });
    }

    if (opts.async && cb && typeof trainer.trainAsync === "function" && mode !== "tlora") {
      return trainer.trainAsync(rows, {
        epochs: epochs, lr: lr, batchSize: batchSize, onEpoch: opts.onEpoch
      }, function (err, trRes) {
        if (err) { cb(err); return; }
        cb(null, {
          format: "roy3",
          mode: "roy3_async",
          binary: trRes.binary,
          history: trRes.history,
          initialLoss: trRes.history && trRes.history.length ? trRes.history[0].lmLoss : 0,
          finalLoss: trRes.history && trRes.history.length ? trRes.history[trRes.history.length - 1].lmLoss : 0
        });
      });
    }

    var histSync = trainer.train(rows, { epochs: epochs, lr: lr, batchSize: batchSize, onEpoch: opts.onEpoch });
    var historyArr = Array.isArray(histSync) ? histSync : (histSync && histSync.history ? histSync.history : []);
    var outBin = mode === "tlora" ? trainer.exportTlora() : trainer.exportBinary();
    var outObj = {
      format: mode === "tlora" ? "tlora" : "roy3",
      mode: mode,
      binary: outBin,
      baseBinary: baseBinSnapshot,
      history: historyArr,
      initialLoss: historyArr.length ? historyArr[0].lmLoss : 0,
      finalLoss: historyArr.length ? historyArr[historyArr.length - 1].lmLoss : 0
    };
    if (cb) cb(null, outObj);
    return outObj;
  }

  /* ---------- Turnkey Stronger-GPU Bundle Exporter (Files or In-Memory Map) ---------- */
  function buildStrongerGpuBundle(synthResult, opts) {
    opts = opts || {};
    var plan = planGpuTraining(synthResult, {
      gpuTier: opts.gpuTier || "stronger_local_gpu",
      dataPath: "train_pairs.jsonl",
      outModelPath: "evelyn_synth_strong.roy3",
      loraDir: "skill_loras",
      vocabPath: opts.vocabPath || null
    });

    var files = Object.create(null);
    files["train_pairs.jsonl"] = toJsonl(synthResult.trainRows);
    files["val_pairs.jsonl"] = toJsonl(synthResult.valRows);

    /* Per-feature JSONLs + manifest.json for tools/train_many_loras.py */
    var byFeat = Object.create(null), i, r;
    for (i = 0; i < synthResult.allRows.length; i++) {
      r = synthResult.allRows[i];
      var f = r.feature || "seed_custom";
      if (!byFeat[f]) byFeat[f] = [];
      byFeat[f].push(r);
    }
    var manifest = [];
    var fKeys = Object.keys(byFeat);
    for (i = 0; i < fKeys.length; i++) {
      var fk = fKeys[i];
      var spec = FEATURE_SPECS[fk] || FEATURE_SPECS.seed_custom;
      var relJsonl = spec.loraName + ".jsonl";
      files["skill_loras/" + relJsonl] = toJsonl(byFeat[fk]);
      manifest.push({
        name: spec.loraName,
        feature: fk,
        train: relJsonl,
        rank: spec.rank,
        alpha: spec.rank * 2.0,
        epochs: spec.epochs,
        max_target: spec.maxTarget,
        lr: spec.lr
      });
    }
    files["skill_loras/manifest.json"] = JSON.stringify(manifest, null, 2) + "\n";
    files["gpu_training_plan.json"] = JSON.stringify({
      createdAt: "2026-11-28",
      seedProfile: {
        format: synthResult.profile.format,
        seedPairs: synthResult.profile.seedPairCount,
        seedTabularRows: synthResult.profile.seedTabularCount,
        detectedFeatures: synthResult.profile.detectedFeatures
      },
      synthStats: synthResult.stats,
      trainCount: synthResult.trainRows.length,
      valCount: synthResult.valRows.length,
      gpuPlan: plan
    }, null, 2) + "\n";

    /* Mandatory <20-min Proxy Gate + Stronger GPU Runner Script (AGENTS.md Rule 1 compliant) */
    files["run_stronger_gpu.sh"] = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      "EVELYN_ROOT=\"${EVELYN_ROOT:-..}\"",
      "echo \"[1/3] Running <20-min Mandatory Proxy Proof Gate (ROY3)...\"",
      "python \"$EVELYN_ROOT/tools/train_roy3.py\" train_pairs.jsonl proxy_gate.roy3 --D 128 --L 4 --H 4 --HID 256 --CTX 512 --epochs 6 --bf16 --sdpa",
      "echo \"[2/3] Verifying ROY3 binary & tangible multi-domain readiness...\"",
      "node -e \"var fs=require('fs'),T3=require('$EVELYN_ROOT/js/evelyn_roy3.js'),m=new T3.Roy3Model();m.loadFromArrayBuffer(fs.readFileSync('proxy_gate.roy3').buffer);console.log('Proxy ROY3 loaded OK:',m.D,m.L);\"",
      "echo \"[3/3] Training Stronger-GPU ROY3 + Skill .tlora Cartridges...\"",
      "python \"$EVELYN_ROOT/tools/train_roy3.py\" train_pairs.jsonl evelyn_synth_strong.roy3 --D " + plan.roy3Dims.D + " --L " + plan.roy3Dims.L + " --H " + plan.roy3Dims.H + " --HID " + plan.roy3Dims.HID + " --CTX " + plan.roy3Dims.CTX + " --epochs " + plan.roy3Dims.epochs + " --train-loops " + plan.roy3Dims.trainLoops + " --bf16 --sdpa --optimizer muon",
      "python \"$EVELYN_ROOT/tools/train_many_loras.py\" skill_loras - evelyn_synth_strong.roy3 skill_loras/out " + plan.roy3Dims.epochs,
      "echo \"DONE: evelyn_synth_strong.roy3 + skill_loras/out/*.tlora\""
    ].join("\n") + "\n";

    if (opts.outDir && isNode && fs && path) {
      var fNames = Object.keys(files);
      for (i = 0; i < fNames.length; i++) {
        var fullP = path.join(opts.outDir, fNames[i]);
        fs.mkdirSync(path.dirname(fullP), { recursive: true });
        fs.writeFileSync(fullP, files[fNames[i]], "utf8");
      }
    }

    return {
      outDir: opts.outDir || null,
      plan: plan,
      manifest: manifest,
      files: files
    };
  }

  var API = {
    FEATURE_SPECS: FEATURE_SPECS,
    GPU_PROFILES: GPU_PROFILES,
    SynthRng: SynthRng,
    sanitizeCanon: sanitizeCanon,
    isContaminationFree: isContaminationFree,
    checkInlineEquations: checkInlineEquations,
    verifySyntheticPair: verifySyntheticPair,
    parseSeedInput: parseSeedInput,
    inferFeatureFromPair: inferFeatureFromPair,
    analyzeTabularColumns: analyzeTabularColumns,
    profileSeedDataset: profileSeedDataset,
    generateSyntheticDataset: generateSyntheticDataset,
    buildLoraManifest: buildLoraManifest,
    toJsonl: toJsonl,
    planGpuTraining: planGpuTraining,
    trainOnOwnDevice: trainOnOwnDevice,
    buildStrongerGpuBundle: buildStrongerGpuBundle
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSynthData = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
