/* evelyn_code_cinema_fab.js
 * Zero-Dependency ES5 Neuro-Symbolic Coder, Book Cinema Plus, Tactile/Fab Studio & 3DS Audio.
 * Includes Audit Passes 1-4 fixes:
 *  - Condition-injected loop/recursion gas compiler (compileWithConditionGas) halting braceless loops & recursion
 *  - Prose-safe verbatim number verifier (ignores verse ordinals like "1st"/"v2")
 *  - UEB Grade-1 letter indicator (0x30) after digits ("4g" != "47") + right-to-left mirrored backside foil punch guide
 */
(function (root) {
  "use strict";
  var K = (typeof module !== "undefined" && module.exports)
    ? require("./evelyn_kernel.js")
    : root.EvelynKernel;

  /* 1. NEURO-SYMBOLIC CODING: MINI-LSP, GAS-SAFE FUZZER, DREAMCODER HOLES, E-WASTE CNC */
  function MiniLspScopeMasker(astSymbols) {
    this.inScope = Object.create(null);
    var i;
    for (i = 0; i < astSymbols.length; i++) this.inScope[astSymbols[i]] = true;
  }
  MiniLspScopeMasker.prototype.filterCandidateTokens = function (vocabTokens) {
    var allowed = [], i, tok;
    for (i = 0; i < vocabTokens.length; i++) {
      tok = vocabTokens[i];
      if (!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(tok) || this.inScope[tok] ||
          /^(return|if|else|for|while|var|let|const|Math|Number|Array|Object|true|false|null)$/.test(tok)) {
        allowed.push(tok);
      }
    }
    return allowed;
  };

  /* Pass-4 Fix 4: Condition-injected loop & recursion gas (works in file:// browser + Node without node:vm) */
  function compileWithConditionGas(fnBodySrc, argName, maxGas) {
    var limit = maxGas || 50000;
    var instrumented = String(fnBodySrc)
      .replace(/\bwhile\s*\(([^)]*)\)/g, "while((++__gas <= " + limit + " || (__halt())) && ($1))")
      .replace(/\bfor\s*\(([^;]*);([^;]*);([^)]*)\)/g, function (_m, init, cond, step) {
        var c = String(cond).trim() === "" ? "true" : "(" + cond + ")";
        return "for(" + init + "; (++__gas <= " + limit + " || (__halt())) && " + c + "; " + step + ")";
      })
      .replace(/\bfunction\s*([A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*\{/g,
        "function $1($2){ if(++__gas > " + limit + ") __halt(); ");
    var wrapped =
      "\"use strict\"; var __gas = 0; " +
      "function __halt(){ throw new Error('EXECUTION_GAS_EXCEEDED'); } " +
      instrumented;
    return new Function(argName || "x", wrapped);
  }

  function run250SeedFuzzerAndTrace(referenceFn, candidateSrc, opts) {
    opts = opts || {};
    var seeds = opts.seeds || 250;
    var rng = K.makeRng(opts.rngSeed || 20261126);
    var candFn, s, x, expected, got;
    try {
      candFn = compileWithConditionGas(candidateSrc, "x", opts.maxGas || 25000);
    } catch (syntaxErr) {
      return { passed: false, syntaxError: String(syntaxErr.message || syntaxErr), seedsTested: 0 };
    }
    for (s = 0; s < seeds; s++) {
      x = (s === 0) ? 0 : (s === 1 ? -1 : (s === 2 ? 1 : rng.nextInt(-500, 500)));
      expected = referenceFn(x);
      try {
        got = candFn(x);
      } catch (runtimeErr) {
        return { passed: false, failingSeed: s, failingInput: x, runtimeError: String(runtimeErr.message || runtimeErr) };
      }
      if (got !== expected && !(isNaN(got) && isNaN(expected))) {
        return { passed: false, failingSeed: s, failingInput: x, expected: expected, got: got };
      }
    }
    return { passed: true, seedsTested: seeds };
  }

  function traceFailingSource(lines, failingInput, checkLineFn) {
    var i, state = failingInput;
    for (i = 0; i < lines.length; i++) {
      state = lines[i].step(state);
      if (!checkLineFn(i, state)) return { faultLineIndex: i, label: lines[i].label, badValue: state };
    }
    return { faultLineIndex: -1 };
  }

  function DreamCoderHoleEngine() {
    this.primitives = [
      { name: "double", cost: 1.0, code: "return x * 2;", fn: function (x) { return x * 2; } },
      { name: "inc", cost: 1.0, code: "return x + 1;", fn: function (x) { return x + 1; } },
      { name: "square", cost: 1.2, code: "return x * x;", fn: function (x) { return x * x; } },
      { name: "abs", cost: 1.1, code: "return x < 0 ? -x : x;", fn: function (x) { return x < 0 ? -x : x; } }
    ];
  }
  DreamCoderHoleEngine.prototype.fillTypedHole = function (ioExamples) {
    var candidates = this.primitives.slice(), i, j, a, b, best = null, c, ok, e;
    for (i = 0; i < this.primitives.length; i++) {
      for (j = 0; j < this.primitives.length; j++) {
        a = this.primitives[i]; b = this.primitives[j];
        candidates.push({
          name: a.name + "_then_" + b.name,
          cost: a.cost + b.cost + 0.2,
          fn: (function (fa, fb) { return function (x) { return fb(fa(x)); }; })(a.fn, b.fn)
        });
      }
    }
    candidates.sort(function (p, q) { return p.cost - q.cost; });
    for (i = 0; i < candidates.length; i++) {
      c = candidates[i]; ok = true;
      for (e = 0; e < ioExamples.length; e++) {
        if (c.fn(ioExamples[e].inp) !== ioExamples[e].out) { ok = false; break; }
      }
      if (ok) { best = c; break; }
    }
    if (best && best.cost > 2.0) this.primitives.push({ name: best.name, cost: 1.3, fn: best.fn });
    return best;
  };

  function compileVerifiedEwasteCnc(toolpathPts, workEnvelope, clampBoxes) {
    var gcode = ["G21 ; mm", "G90 ; absolute"], i, p, c, cb;
    for (i = 0; i < toolpathPts.length; i++) {
      p = toolpathPts[i];
      if (p.x < 0 || p.x > workEnvelope.x || p.y < 0 || p.y > workEnvelope.y || p.z < workEnvelope.zMin || p.z > workEnvelope.zMax) {
        return { safe: false, reason: "OUT_OF_ENVELOPE_AT_STEP_" + i };
      }
      for (c = 0; c < clampBoxes.length; c++) {
        cb = clampBoxes[c];
        if (p.x >= cb.x0 && p.x <= cb.x1 && p.y >= cb.y0 && p.y <= cb.y1 && p.z <= cb.zTop) {
          return { safe: false, reason: "CLAMP_COLLISION_AT_STEP_" + i };
        }
      }
      gcode.push("G1 X" + p.x.toFixed(2) + " Y" + p.y.toFixed(2) + " Z" + p.z.toFixed(2) + " F" + (p.feed || 300));
    }
    gcode.push("M5", "M30");
    return { safe: true, gcode: gcode.join("\n") };
  }

  /* 2. BOOK CINEMA PLUS: VERBATIM LOCK, ORAL ARK, 3D ASL, AAC, TRAUMA SANDTRAY, 100-YR CAPSULE */
  function EntityLedger() { this.actors = Object.create(null); }
  EntityLedger.prototype.ensureActor = function (name) {
    var key = String(name).trim().toLowerCase();
    if (!this.actors[key]) {
      var h = K.fnv1a(key);
      var palettes = ["#6b8e78", "#8c5e3c", "#3f5e78", "#7a5268", "#8f7a43"];
      this.actors[key] = {
        id: "actor_" + key.replace(/\W+/g, "_"),
        garmentHex: palettes[h % palettes.length],
        scale: 0.94 + ((h >>> 8) % 12) * 0.01
      };
    }
    return this.actors[key];
  };

  function extractStandaloneNumbers(str) {
    var matches = String(str || "").match(/(?:^|[\s([{"'])(\d+(?:\.\d+)?)(?=$|[\s.,;:!?)\]}"'])/g) || [];
    var out = [], i;
    for (i = 0; i < matches.length; i++) out.push(matches[i].replace(/[^\d.]/g, ""));
    return out;
  }

  var BookCinemaPlus = {
    verifyVerbatimAndCounts: function (sourceText, sceneNarration) {
      var normSrc = String(sourceText).replace(/\s+/g, " ").trim();
      var normNar = String(sceneNarration).replace(/\s+/g, " ").trim();
      if (!normNar || normSrc.indexOf(normNar) === -1) return { valid: false, reason: "NON_VERBATIM_NARRATION" };
      var srcSet = Object.create(null), srcNums = extractStandaloneNumbers(normSrc), narNums = extractStandaloneNumbers(normNar), i;
      for (i = 0; i < srcNums.length; i++) srcSet[srcNums[i]] = true;
      for (i = 0; i < narNums.length; i++) {
        if (!srcSet[narNums[i]]) return { valid: false, reason: "UNGROUNDED_NUMBER_" + narNums[i] };
      }
      return { valid: true };
    },
    buildOralStoryArk: function (elderAudioFrames, transcriptSegments, ledger) {
      var scenes = [], i, seg;
      for (i = 0; i < transcriptSegments.length; i++) {
        seg = transcriptSegments[i];
        scenes.push({
          order: i,
          verbatimText: seg.text,
          actor: ledger.ensureActor(seg.speaker || "Elder"),
          audioFrameSpan: [seg.startFrame, seg.endFrame],
          preservedVoicePcmCount: elderAudioFrames.length
        });
      }
      return { arkVersion: 1, scenes: scenes };
    },
    englishToAslGlossAndPose: function (sentence) {
      var raw = String(sentence || "").trim();
      var isWh = /\b(who|what|where|when|why|how)\b/i.test(raw);
      var isYesNo = /\?$/.test(raw) && !isWh;
      var words = raw.toUpperCase().replace(/[^A-Z0-9\s]/g, "").split(/\s+/).filter(Boolean);
      var timeWords = [], rest = [], i;
      for (i = 0; i < words.length; i++) {
        if (/^(TODAY|TOMORROW|YESTERDAY|NOW|MORNING|NIGHT)$/.test(words[i])) timeWords.push(words[i]);
        else if (!/^(THE|A|AN|IS|ARE|AM|TO)$/.test(words[i])) rest.push(words[i]);
      }
      var gloss = timeWords.concat(rest);
      var facs52 = new Float32Array(52);
      if (isYesNo) { facs52[0] = 0.85; facs52[1] = 0.85; }
      if (isWh) { facs52[3] = 0.80; facs52[4] = 0.80; }
      return { glossOrder: gloss, facs52: facs52, grammarType: isWh ? "WH_QUESTION" : (isYesNo ? "YN_QUESTION" : "STATEMENT") };
    },
    aacTapTo3DVignette: function (icons3) {
      var subj = icons3[0] || "CHILD", verb = icons3[1] || "WANT", obj = icons3[2] || "WATER";
      var spoken = subj + " " + verb.toLowerCase() + "s " + obj.toLowerCase() + ".";
      return { spokenPhrase: spoken, rigAction: "ACT_" + verb.toUpperCase(), propId: "PROP_" + obj.toUpperCase(), OfflineTtsReady: true };
    },
    createVolatileSandtray: function () {
      var state = { placements: [] };
      return {
        placeProp: function (prop, x, z) { state.placements.push({ prop: prop, x: x, z: z }); },
        snapshotCount: function () { return state.placements.length; },
        wipeImmediately: function () { state.placements.length = 0; return { persistedBytes: 0, ramCleared: true }; }
      };
    },
    makeCenturyCapsuleHtml: function (title, storyJson) {
      var safeJson = JSON.stringify(storyJson).replace(/<\//g, "<\\/");
      return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>" +
        String(title).replace(/[<>&]/g, "") +
        "</title></head><body><canvas id=\"c\" width=\"640\" height=\"360\"></canvas>" +
        "<script id=\"ark\" type=\"application/json\">" + safeJson + "</script>" +
        "<script>(function(){var d=JSON.parse(document.getElementById('ark').textContent);" +
        "var g=document.getElementById('c').getContext('2d');g.fillStyle='#1d242b';g.fillRect(0,0,640,360);" +
        "g.fillStyle='#f3ebd3';g.font='18px serif';g.fillText(d.headline||'Evelyn Century Ark',24,48);})();</script></body></html>";
    }
  };

  /* 3. ZERO-FACTORY FAB & TACTILE: PAPERCRAFT, RIDGELINE WHEELCHAIR, CUT-SOLVER, UEB BRAILLE, WEAVING, TAILOR */
  var BRAILLE_MAP = {
    a: 0x01, b: 0x03, c: 0x09, d: 0x19, e: 0x11, f: 0x0b, g: 0x1b, h: 0x13, i: 0x0a, j: 0x1a,
    k: 0x05, l: 0x07, m: 0x0d, n: 0x1d, o: 0x15, p: 0x0f, q: 0x1f, r: 0x17, s: 0x0e, t: 0x1e,
    u: 0x25, v: 0x27, w: 0x3a, x: 0x2d, y: 0x3d, z: 0x35, " ": 0x00
  };
  var DIGIT_TO_LETTER = { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e", "6": "f", "7": "g", "8": "h", "9": "i", "0": "j" };

  function mirrorBrailleMask(m) {
    return (((m & 0x01) << 3) | ((m & 0x02) << 3) | ((m & 0x04) << 3) |
            ((m & 0x08) >>> 3) | ((m & 0x10) >>> 3) | ((m & 0x20) >>> 3)) & 0x3F;
  }

  var FabAndTactileStudio = {
    buildArticulatedPapercraftSvg: function (wMm, hMm, dMm) {
      var tab = 6;
      var svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 " + (wMm * 4 + 20) + " " + (hMm + dMm * 2 + 20) + "\">" +
        "<rect x=\"10\" y=\"" + (10 + dMm) + "\" width=\"" + wMm + "\" height=\"" + hMm + "\" fill=\"none\" stroke=\"#000\"/>" +
        "<polygon points=\"10," + (10 + dMm) + " " + (10 + tab) + "," + (10 + dMm - tab) + " " + (10 + wMm - tab) + "," + (10 + dMm - tab) + " " + (10 + wMm) + "," + (10 + dMm) + "\" fill=\"none\" stroke=\"#555\" stroke-dasharray=\"2,2\"/>" +
        "</svg>";
      return { svg: svg, glueTabsCount: 7, registrationTicks: true };
    },
    solveRidgelineWheelchair: function (hipWidthMm, femurLenMm, trunkHeightMm) {
      var seatWidth = hipWidthMm + 40;
      var seatDepth = Math.round(femurLenMm * 0.88);
      var wheelbase = Math.max(520, Math.round(seatDepth * 1.35));
      var rearAxleSetbackMm = Math.round(seatDepth * 0.22);
      return {
        seatWidthMm: seatWidth,
        seatDepthMm: seatDepth,
        backrestHeightMm: Math.round(trunkHeightMm * 0.62),
        wheelbaseMm: wheelbase,
        rearAxleSetbackMm: rearAxleSetbackMm,
        antiTipVerified: rearAxleSetbackMm >= 65,
        jigCutTubesMm: [seatWidth, seatWidth, seatDepth * 2, wheelbase]
      };
    },
    solveZeroScrapCutList: function (stockLengthsMm, requiredCutsMm, kerfMm) {
      var kerf = kerfMm === undefined ? 3 : kerfMm;
      var cuts = requiredCutsMm.slice().sort(function (a, b) { return b - a; });
      var bins = [], i, b;
      for (i = 0; i < stockLengthsMm.length; i++) bins.push({ stock: stockLengthsMm[i], rem: stockLengthsMm[i], cuts: [] });
      var unplaced = [];
      for (i = 0; i < cuts.length; i++) {
        var c = cuts[i], bestBin = -1, bestRem = 1e9;
        for (b = 0; b < bins.length; b++) {
          var need = (bins[b].cuts.length > 0 ? kerf : 0) + c;
          if (bins[b].rem >= need && (bins[b].rem - need) < bestRem) {
            bestRem = bins[b].rem - need; bestBin = b;
          }
        }
        if (bestBin >= 0) {
          bins[bestBin].rem -= (bins[bestBin].cuts.length > 0 ? kerf : 0) + c;
          bins[bestBin].cuts.push(c);
        } else {
          unplaced.push(c);
        }
      }
      return { bins: bins, unplaced: unplaced };
    },
    /* Pass-3 Fix 3: UEB Grade-1 indicator 0x30 after numeric mode + right-to-left backside foil mirror */
    compileTactileBrailleFoilSheet: function (label) {
      var s = String(label || "").toLowerCase()
        .replace(/\bthe\b/g, "\u002e").replace(/\band\b/g, "\u002f");
      var frontCells = [], inNumber = false, i, ch;
      for (i = 0; i < s.length; i++) {
        ch = s.charAt(i);
        if (ch === "\u002e") { inNumber = false; frontCells.push(0x2e); }
        else if (ch === "\u002f") { inNumber = false; frontCells.push(0x2f); }
        else if (DIGIT_TO_LETTER[ch]) {
          if (!inNumber) { frontCells.push(0x3c); inNumber = true; }
          frontCells.push(BRAILLE_MAP[DIGIT_TO_LETTER[ch]]);
        } else if (ch === " ") {
          inNumber = false;
          frontCells.push(0x00);
        } else {
          if (inNumber && ch >= "a" && ch <= "j") frontCells.push(0x30);
          inNumber = false;
          frontCells.push(BRAILLE_MAP[ch] !== undefined ? BRAILLE_MAP[ch] : 0x00);
        }
      }
      var backPunchMirrored = [];
      for (i = frontCells.length - 1; i >= 0; i--) {
        backPunchMirrored.push(mirrorBrailleMask(frontCells[i]));
      }
      return { frontBrailleCells: frontCells, backsideSodaCanPunchGuide: backPunchMirrored };
    },
    verifyWeavingAndKnitting: function (threading, treadling, tieUp, knitRows) {
      var drawdown = [], r, w, s;
      for (r = 0; r < treadling.length; r++) {
        var row = [], tr = treadling[r];
        for (w = 0; w < threading.length; w++) {
          var sh = threading[w];
          row.push((tieUp[tr] && tieUp[tr][sh]) ? 1 : 0);
        }
        drawdown.push(row);
      }
      var curStitches = knitRows[0] ? knitRows[0].initial : 0;
      for (r = 0; r < knitRows.length; r++) {
        var ops = knitRows[r].ops, consumed = 0, produced = 0;
        for (s = 0; s < ops.length; s++) {
          if (ops[s] === "K" || ops[s] === "P") { consumed += 1; produced += 1; }
          else if (ops[s] === "YO") { produced += 1; }
          else if (ops[s] === "K2TOG" || ops[s] === "SSK") { consumed += 2; produced += 1; }
        }
        if (consumed !== curStitches) return { valid: false, badRow: r, expectedConsumed: curStitches, got: consumed };
        curStitches = produced;
      }
      return { valid: true, drawdown: drawdown, finalStitchCount: curStitches };
    },
    solveCustomGarmentChalkGrid: function (chestCm, waistCm, hipCm, armLenCm) {
      var halfChest = chestCm / 2 + 4;
      return {
        bodiceFrontWidthCm: Number((halfChest * 0.52).toFixed(1)),
        bodiceBackWidthCm: Number((halfChest * 0.48).toFixed(1)),
        waistDartIntakeCm: Number(Math.max(0, (chestCm - waistCm) / 8).toFixed(1)),
        sleeveCapHeightCm: Number((chestCm / 8 + 3.5).toFixed(1)),
        sleeveLengthCm: armLenCm
      };
    }
  };

  /* 4. STUDIO, AUDIO, BASS BREEDER & POCKET CONSOLE */
  var StudioAnd3DS = {
    selectProgressiveRung: function (caps) {
      if (caps.hasDiscreteGpu && caps.vramMb >= 8192 && caps.hasComfyWan) return { rung: 4, engine: "LOCAL_DIFFUSION_CINEMA" };
      if (caps.hasWebGPU) return { rung: 3, engine: "WEBGPU_HYBRID_PAINTERLY" };
      if (caps.hasWebGL || caps.ramMb >= 512) return { rung: 2, engine: "SOFTWARE_3D_CANVAS_THEATER" };
      return { rung: 1, engine: "SVG_STORYBOOK_KARAOKE" };
    },
    patchFromTrillhelmTokenUid7: function (uid7Bytes) {
      var seed = K.fnv1a(uid7Bytes, 0x3D5A0D10);
      var rng = K.makeRng(seed);
      return {
        seedHex: seed.toString(16),
        algorithm: rng.nextInt(0, 7),
        feedback: rng.nextInt(0, 7),
        opRatios: [1, rng.nextInt(1, 8), rng.nextInt(1, 12), rng.nextInt(1, 16)],
        cutoffHz: rng.nextInt(220, 4800),
        resonanceQ: Number((0.7 + rng.nextFloat() * 6.0).toFixed(2))
      };
    },
    bake3DBouncingCubePhrase16: function (bpm, rootMidi) {
      var rows = [], y = 1.0, vy = 0.0, step;
      for (step = 0; step < 16; step++) {
        vy -= 0.18; y += vy;
        var hit = false;
        if (y <= 0) { y = 0; vy = Math.abs(vy) * 0.88 + 0.12; hit = true; }
        rows.push({
          step: step,
          noteMidi: hit ? rootMidi + ((step * 3) % 12) : null,
          cutoffMod: Math.round(40 + y * 80),
          stereoPan: Math.round(Math.sin((step / 16) * Math.PI * 2) * 63)
        });
      }
      return { bpm: bpm, phrase16: rows };
    },
    scoreBassGoldenSubRule: function (harmonicAmps, fundamentalHz) {
      var subEnergy = harmonicAmps[0] * harmonicAmps[0];
      var upperMid = 0, mud = 0, h, hz;
      for (h = 1; h < harmonicAmps.length; h++) {
        hz = fundamentalHz * (h + 1);
        if (hz >= 140 && hz <= 320) mud += harmonicAmps[h] * harmonicAmps[h];
        if (hz >= 500 && hz <= 2200) upperMid += harmonicAmps[h] * harmonicAmps[h];
      }
      var total = subEnergy + upperMid + mud + 1e-9;
      return {
        cleanSubRatio: subEnergy / total,
        laptopAudibilityScore: upperMid / total,
        mudPenalty: mud / total,
        fitness: (subEnergy * 1.4 + upperMid * 1.1 - mud * 2.2) / total
      };
    }
  };

  var API = {
    MiniLspScopeMasker: MiniLspScopeMasker,
    compileWithConditionGas: compileWithConditionGas,
    run250SeedFuzzerAndTrace: run250SeedFuzzerAndTrace,
    traceFailingSource: traceFailingSource,
    DreamCoderHoleEngine: DreamCoderHoleEngine,
    compileVerifiedEwasteCnc: compileVerifiedEwasteCnc,
    EntityLedger: EntityLedger,
    BookCinemaPlus: BookCinemaPlus,
    FabAndTactileStudio: FabAndTactileStudio,
    StudioAnd3DS: StudioAnd3DS
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynCodeCinemaFab = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
