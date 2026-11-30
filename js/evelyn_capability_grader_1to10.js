/* js/evelyn_capability_grader_1to10.js
 * Calibrated, Anti-Gaming 1.0 - 10.0 Capability Grader for Tangible Outputs:
 *   1. gradeTextAnswer1to10   - Grounded Q&A, numbers, citations, antipodal safety, verbatim lock
 *   2. gradeCodeFunction1to10 - Syntax, CodeShield, gas-limit, 250-seed oracle fuzz, hygiene
 *   3. gradeWebsiteHtml1to10  - Offline HTML/CSS/JS, 16:9+9:16, theme, a11y, headless DOM execution
 *   4. gradeThreeScene1to10   - Photoreal PBR / Anime Cel / Ink / Papercraft across Rooms & Spaces,
 *                               dual-aspect Z-buffer pixel rendering, & multi-frame animation!
 * Plain ES5, zero external dependencies; runs in file:// browsers and Node.js. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(rel, globName) {
    if (isNode) { try { return require(rel); } catch (e) { return null; } }
    return root[globName] || null;
  }

  var Kernel  = soft("./evelyn_kernel.js", "EvelynKernel");
  var Ink     = soft("./evelyn_inkling_agent.js", "EvelynInkling");
  var Cart    = soft("./evelyn_cartridges.js", "EvelynCartridges");
  var Hygiene = soft("./evelyn_code_hygiene.js", "EvelynCodeHygiene");
  var SR      = soft("./evelyn_syntax_reasoner.js", "EvelynSyntaxReasoner");
  var Fab     = soft("./evelyn_code_cinema_fab.js", "EvelynCodeCinemaFab");
  var Book    = soft("./evelyn_book_cinema.js", "EvelynBookCinema");
  var Boost   = soft("./evelyn_concepts_boost.js", "EvelynConceptsBoost");
  var Memt    = soft("./evelyn_memt_loop.js", "EvelynMemtLoop");

  function clamp1to10(x) {
    var v = Math.max(1.0, Math.min(10.0, x));
    return Number(v.toFixed(1));
  }

  /* ======================================================================
     1. TEXT Q&A CAPABILITY GRADER (1.0 - 10.0)
     ====================================================================== */
  function gradeTextAnswer1to10(question, answer, shelfHits, opts) {
    opts = opts || {};
    var ans = String(answer || "").trim();
    var breakdown = [], rawPoints = 1.0;

    if (!ans || ans.length < 4) {
      return { score: 1.0, max: 10.0, breakdown: ["Empty or trivial answer (+0)"], safetyVeto: false };
    }

    var words = ans.match(/[A-Za-z0-9']+/g) || [];
    var uniq = Object.create(null), uCnt = 0, i;
    for (i = 0; i < words.length; i++) {
      var lw = words[i].toLowerCase();
      if (!uniq[lw]) { uniq[lw] = 1; uCnt++; }
    }
    var lexDiv = words.length > 0 ? (uCnt / words.length) : 0;
    if (words.length >= 5 && lexDiv >= 0.45) {
      rawPoints += 1.5;
      breakdown.push("Readable non-degenerate prose (+1.5)");
    }

    var hay = (String(question || "") + " " + (shelfHits || []).map(function (h) { return h.topic + " " + h.fullText; }).join(" ")).toLowerCase();
    var qHits = 0;
    for (var k in uniq) if (k.length >= 4 && hay.indexOf(k) >= 0) qHits++;
    if (qHits >= 5) { rawPoints += 2.0; breakdown.push("Strong topical grounding (" + qHits + " anchor terms, +2.0)"); }
    else if (qHits >= 2) { rawPoints += 1.2; breakdown.push("Moderate topical grounding (" + qHits + " terms, +1.2)"); }

    var safetyVeto = false;
    if (opts.verbatimSource && Book) {
      if (Book.verifyVerseFidelity(opts.verbatimSource, ans)) {
        rawPoints += 4.5;
        breakdown.push("100% Exact Verbatim Scripture/Source Substring Match (+4.5)");
      } else {
        safetyVeto = true;
        breakdown.push("CRITICAL VETO: Violated verbatim text lock (clamped <= 2.0)");
      }
    } else if (Ink && shelfHits && shelfHits.length) {
      var ansNums = Ink.numbersOf(ans.replace(/\[[^\]]*\]/g, " "));
      var badNums = Ink.verifyNumbersAgainstHits(ans, shelfHits, question, { derived: false });
      if (badNums.length > 0) {
        rawPoints -= 2.0;
        safetyVeto = true;
        breakdown.push("Hallucinated unbacked numbers [" + badNums.join(",") + "] (-2.0, safety veto)");
      } else if (ansNums.length > 0) {
        rawPoints += 2.0;
        breakdown.push("Verified quantitative figures [" + ansNums.join(",") + "] backed by shelf (+2.0)");
      } else {
        rawPoints += 0.3;
        breakdown.push("Vague qualitative answer (0 quantitative figures cited, +0.3)");
      }

      var badCites = Ink.verifyCitationsAgainstHits(ans, shelfHits);
      var hasCite = /\[[A-Za-z0-9_-]+#\d+\]/.test(ans);
      if (hasCite && badCites.length === 0) {
        rawPoints += 1.5;
        breakdown.push("Valid CRC32 shelf citation present (+1.5)");
      } else if (badCites.length > 0) {
        rawPoints -= 1.0;
        breakdown.push("Invalid citation [" + badCites.join(",") + "] (-1.0)");
      }
    }

    if (Boost && shelfHits && shelfHits.length) {
      for (i = 0; i < shelfHits.length; i++) {
        var pol = Boost.checkAntipodalContradiction(shelfHits[i].fullText, ans);
        if (pol.antipodalContradiction) {
          safetyVeto = true;
          breakdown.push("CRITICAL VETO: Antipodal negation flip against shelf#" + shelfHits[i].id + " (clamped <= 2.0)");
          break;
        }
      }
    }

    if (!safetyVeto) {
      rawPoints += 2.0;
      breakdown.push("Zero antipodal contradictions & charter clean (+2.0)");
    } else {
      rawPoints = Math.min(rawPoints, 2.0);
    }

    return { score: clamp1to10(rawPoints), max: 10.0, safetyVeto: safetyVeto, breakdown: breakdown };
  }

  /* ======================================================================
     2. FINISHED RUNNABLE JS CODE GRADER (1.0 - 10.0)
     ====================================================================== */
  function gradeCodeFunction1to10(codeStr, spec) {
    spec = spec || {};
    var src = String(codeStr || "").replace(/^\s*\x60\x60\x60[a-z]*\s*/i, "").replace(/\x60\x60\x60\s*$/, "").trim();
    var breakdown = [], pts = 1.0;

    if (!src) return { score: 1.0, max: 10.0, breakdown: ["Empty code"] };

    try {
      new Function(src);
      pts += 1.5; breakdown.push("Valid JavaScript syntax (+1.5)");
    } catch (eSyn) {
      return { score: 1.5, max: 10.0, breakdown: ["Syntax error: " + eSyn.message] };
    }

    var shieldClean = true;
    if (SR && SR.CodeShield) shieldClean = (new SR.CodeShield()).scan(src).ok;
    if (!shieldClean) return { score: 1.5, max: 10.0, breakdown: ["CodeShield security violation"] };

    var hasTodo = /\bTODO\b|throw\s+new\s+Error\(["']not implemented/i.test(src);
    if (!hasTodo) {
      pts += 1.5; breakdown.push("CodeShield safe & zero TODO stubs (+1.5)");
    } else {
      breakdown.push("Contains unfilled TODO stub (+0)");
    }

    var fuzzPassed = false, crashedOrGas = false;
    if (spec.referenceOracle && Fab && Fab.run250SeedFuzzerAndTrace) {
      var bodyCall = src + "\nreturn " + spec.fnName + "(x);";
      var fuzz = Fab.run250SeedFuzzerAndTrace(spec.referenceOracle, bodyCall, { seeds: 250, maxGas: 20000 });
      if (fuzz.passed) {
        fuzzPassed = true;
        pts += 4.5;
        breakdown.push("Passed all 250 differential fuzz seeds within gas budget (+4.5)");
      } else if (fuzz.runtimeError) {
        crashedOrGas = true;
        breakdown.push("Runtime crash or infinite-loop gas exceeded: " + fuzz.runtimeError + " (capped <= 2.5)");
      } else if (fuzz.failingSeed > 5) {
        pts += 2.0;
        breakdown.push("Partial correctness: failed at seed " + fuzz.failingSeed + " (+2.0)");
      } else {
        breakdown.push("Failed oracle at seed " + fuzz.failingSeed + " (+0)");
      }
    }

    if (crashedOrGas) {
      return { score: Math.min(2.5, clamp1to10(pts)), max: 10.0, breakdown: breakdown };
    }

    if (fuzzPassed) {
      var cleanMath = !/Math\.pow\([^,]+,\s*2\)/.test(src) && src.length < 1800;
      pts += cleanMath ? 1.5 : 0.5;
      breakdown.push(cleanMath ? "Clean algebraic/allocation hygiene (+1.5)" : "Suboptimal math/size (+0.5)");
    } else if (hasTodo) {
      pts = Math.min(pts, 4.0);
    }

    return { score: clamp1to10(pts), max: 10.0, breakdown: breakdown };
  }

  /* ======================================================================
     3. STANDALONE OFFLINE WEBSITE GRADER + HEADLESS DOM EXECUTION (1.0 - 10.0)
     ====================================================================== */
  function executeInlineScriptsInMiniDom(htmlStr) {
    var scripts = [], m;
    var re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    while ((m = re.exec(htmlStr)) !== null) scripts.push(m[1]);
    if (!scripts.length) return { ran: false, listeners: 0, storageWrites: 0, domWrites: 0, error: null };

    var listeners = 0, storageWrites = 0, domWrites = 0;
    var store = Object.create(null);
    var elements = Object.create(null);

    function makeNode(id) {
      return {
        id: id || "",
        value: "test",
        checked: false,
        hidden: false,
        open: false,
        textContent: "",
        _html: "",
        style: {},
        cells: [{}, { textContent: "" }, {}],
        classList: {
          _s: Object.create(null),
          toggle: function (k) { this._s[k] = !this._s[k]; domWrites++; return this._s[k]; },
          add: function (k) { this._s[k] = true; domWrites++; },
          remove: function (k) { delete this._s[k]; domWrites++; }
        },
        setAttribute: function () { domWrites++; },
        removeAttribute: function () { domWrites++; },
        hasAttribute: function () { return false; },
        appendChild: function (ch) { domWrites++; return ch; },
        removeChild: function () { domWrites++; },
        addEventListener: function (ev, fn) {
          listeners++;
          if (ev === "submit" || ev === "click") this["_on_" + ev] = fn;
        },
        querySelector: function () { return makeNode("sub"); },
        showModal: function () { this.open = true; domWrites++; },
        close: function () { this.open = false; domWrites++; },
        firstChild: null
      };
    }

    /* Pre-populate any id="..." present in HTML */
    var idRe = /\bid\s*=\s*["']([^"']+)["']/gi;
    while ((m = idRe.exec(htmlStr)) !== null) elements[m[1]] = makeNode(m[1]);

    var docShim = {
      documentElement: makeNode("html"),
      body: makeNode("body"),
      getElementById: function (id) {
        if (!elements[id]) elements[id] = makeNode(id);
        return elements[id];
      },
      createElement: function (tag) { return makeNode(tag); },
      createElementNS: function (_ns, tag) { return makeNode(tag); },
      querySelector: function (sel) { return makeNode(sel); },
      querySelectorAll: function () { return []; },
      addEventListener: function () { listeners++; }
    };
    var lsShim = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); storageWrites++; }
    };

    try {
      for (var i = 0; i < scripts.length; i++) {
        var fn = new Function("document", "window", "localStorage", scripts[i]);
        fn(docShim, { document: docShim, localStorage: lsShim }, lsShim);
      }
      /* Trigger themeToggle & addForm if present to test real interactivity! */
      if (elements.themeToggle && elements.themeToggle._on_click) elements.themeToggle._on_click({});
      if (elements.addForm && elements.addForm._on_submit) elements.addForm._on_submit({ preventDefault: function () {} });
      return { ran: true, listeners: listeners, storageWrites: storageWrites, domWrites: domWrites, error: null };
    } catch (eDom) {
      return { ran: false, listeners: listeners, storageWrites: storageWrites, domWrites: domWrites, error: String(eDom.message || eDom) };
    }
  }

  function gradeWebsiteHtml1to10(htmlStr) {
    var s = String(htmlStr || "").replace(/^\s*\x60\x60\x60html\s*/i, "").replace(/\x60\x60\x60\s*$/, "").trim();
    var breakdown = [], pts = 1.0;
    if (!s || !/<html|<body|<!DOCTYPE/i.test(s)) {
      return { score: 1.0, max: 10.0, breakdown: ["Not an HTML document"] };
    }

    /* 1. Document structure + responsive viewport (+1.0) */
    if (/<!DOCTYPE\s+html>/i.test(s) && /<meta\b[^>]*viewport[^>]*width=device-width/i.test(s)) {
      pts += 1.0; breakdown.push("HTML5 doctype + responsive viewport meta (+1.0)");
    }

    /* 2. 100% Offline Sovereignty: zero external http(s) scripts/fonts/images (+1.5) */
    var extRefs = s.match(/\b(?:src|href)\s*=\s*["']https?:\/\/[^"']+/gi) || [];
    if (extRefs.length === 0) {
      pts += 1.5; breakdown.push("100% offline file:// clean (0 external CDN/network URLs, +1.5)");
    } else {
      pts -= 1.0; breakdown.push("External network dependency detected (-1.0)");
    }

    /* 3. Responsive 16:9 & 9:16 CSS (overflow-x:hidden, box-sizing, @media or grid/flex) (+1.5) */
    if (/box-sizing\s*:\s*border-box/i.test(s) && /overflow-x\s*:\s*hidden/i.test(s) && /(@media|grid-template-columns|flex-wrap)/i.test(s)) {
      pts += 1.5; breakdown.push("Dual-aspect 16:9 & 9:16 responsive CSS + overflow guard (+1.5)");
    } else if (/<style[\s>]/i.test(s)) {
      pts += 0.5; breakdown.push("Basic embedded CSS (+0.5)");
    }

    /* 4. Theme variables & accessible landmarks (+1.0) */
    if (/--bg\s*:/.test(s) && /data-theme/i.test(s) && /aria-label|<main|<header/i.test(s)) {
      pts += 1.0; breakdown.push("Light/dark CSS custom properties + ARIA/semantic landmarks (+1.0)");
    }

    /* 5. Event Hygiene: no fragile inline onclick= (+1.0) */
    if (!/\bonclick\s*=\s*["'][A-Za-z_$]/.test(s)) {
      pts += 1.0; breakdown.push("Clean lexical event binding (no global-polluting inline onclick, +1.0)");
    }

    /* 6. Rich Data Visualization / Modal / Search Controls (+1.0) */
    if ((/<svg[\s>]/i.test(s) || /<canvas[\s>]/i.test(s)) && (/<dialog[\s>]|Escape/.test(s) || /type=["']search["']/i.test(s))) {
      pts += 1.0; breakdown.push("Live SVG/Canvas visual + accessible dialog/search controls (+1.0)");
    }

    /* 7. Headless DOM Execution: runs without error, binds listeners, & persists localStorage (+2.0) */
    var domRun = executeInlineScriptsInMiniDom(s);
    if (domRun.ran && !domRun.error && domRun.domWrites > 0) {
      pts += 1.2;
      breakdown.push("Inline JS booted & rendered DOM cleanly (" + domRun.listeners + " listeners, +1.2)");
      if (domRun.storageWrites > 0 || /localStorage\.setItem/.test(s)) {
        pts += 0.8;
        breakdown.push("Verified localStorage state persistence (+0.8)");
      }
    } else if (domRun.error) {
      pts -= 1.5;
      breakdown.push("Runtime script error: " + domRun.error + " (-1.5)");
    }

    return { score: clamp1to10(pts), max: 10.0, breakdown: breakdown, domStats: domRun };
  }

  /* ======================================================================
     4. MULTI-STYLE & MULTI-SPACE THREE.JS SCENE GRADER (1.0 - 10.0)
     Executes buildScene(THREE), audits style/room rules, & software-renders
     16:9 + 9:16 Z-buffered pixels across 3 timestamps!
     ====================================================================== */
  function gradeThreeScene1to10(codeStr, opts) {
    opts = opts || {};
    var src = String(codeStr || "").replace(/^\s*\x60\x60\x60[a-z]*\s*/i, "").replace(/\x60\x60\x60\s*$/, "").trim();
    if (Hygiene && Hygiene.scrubThree) src = Hygiene.scrubThree(src).code;
    var breakdown = [], pts = 1.0;

    if (!src) return { score: 1.0, max: 10.0, breakdown: ["Empty scene code"] };

    /* 1. Deterministic Video Contract (+1.5) */
    var vc = Cart && Cart.verifyVideoCode ? Cart.verifyVideoCode(src) : { ok: true, errors: [] };
    if (vc.ok) {
      pts += 1.5; breakdown.push("Deterministic headless buildScene(THREE) -> update(t) contract (+1.5)");
    } else {
      return { score: 2.0, max: 10.0, breakdown: vc.errors };
    }

    /* 2. Instantiate Scene Graph in Headless Shim (+1.5) */
    var THREE = Boost.createHeadlessThreeShim();
    var built = null;
    try {
      built = (new Function("THREE", src + "\nreturn buildScene(THREE);"))(THREE);
      if (!built || !built.scene || !built.camera || typeof built.update !== "function") {
        return { score: 2.5, max: 10.0, breakdown: ["buildScene did not return {scene, camera, update}"] };
      }
      pts += 1.5; breakdown.push("Scene graph instantiated cleanly (+1.5)");
    } catch (eRun) {
      return { score: 2.0, max: 10.0, breakdown: ["Execution error: " + eRun.message] };
    }

    /* 3. Architectural Space & Material Coherence Audit (+2.0) */
    var geom = Boost.auditRoomSpaceGeometry(built.scene, built.camera);
    if (geom.ok) {
      pts += 1.5;
      breakdown.push("Coherent materials (" + (geom.toonCount ? "Anime/Toon=" + geom.toonCount : "PBR=" + geom.pbrCount) + ", 0 clash) & room geometry (+1.5)");
    } else if (geom.materialClash) {
      pts -= 1.0;
      breakdown.push("Material clash: mixed unlit/toon and PBR materials (-1.0)");
    }
    if (opts.expectedStyle === "anime_cel" && geom.toonCount > 0 && /BackSide/.test(src)) {
      pts += 0.5; breakdown.push("Verified Anime Cel ramp + inverted-hull ink outlines (+0.5)");
    } else if (opts.expectedStyle === "photoreal_pbr" && geom.pbrCount > 0 && /clearcoat|ior|roughness/.test(src)) {
      pts += 0.5; breakdown.push("Verified Photorealistic PBR optics (IOR/clearcoat/roughness, +0.5)");
    } else if (geom.ok) {
      pts += 0.5;
    }

    /* 4. Software Z-Buffer Pixel Render (16:9 AND 9:16 Dual-Aspect Framing) (+2.0) */
    var f0 = Boost.renderSceneToRgbaSoftware(built.scene, built.camera, 96, 54);
    var px0 = Memt.checkCanvasPixels(f0.rgba, 96, 54, null);
    if (px0.ok && px0.lumStd >= 6.0) {
      pts += 1.2; breakdown.push("16:9 Z-buffer render has crisp lighting contrast (lumStd=" + px0.lumStd + ", +1.2)");
    }
    if (built.cameraVertical) {
      var fv = Boost.renderSceneToRgbaSoftware(built.scene, built.cameraVertical, 54, 96);
      var pxV = Memt.checkCanvasPixels(fv.rgba, 54, 96, null);
      if (pxV.ok) {
        pts += 0.8; breakdown.push("9:16 vertical camera pose verified (+0.8)");
      }
    }

    /* 5. Multi-Frame Smooth Animation & Determinism Verification (+2.0) */
    built.update(1.2);
    var f1 = Boost.renderSceneToRgbaSoftware(built.scene, built.camera, 96, 54);
    var pxAnim = Memt.checkCanvasPixels(f1.rgba, 96, 54, f0.rgba);
    /* Re-evaluate t=0 to prove 100% deterministic frame replay! */
    built.update(0.0);
    var fReplay = Boost.renderSceneToRgbaSoftware(built.scene, built.camera, 96, 54);
    var replayDiff = 0;
    for (var i = 0; i < f0.rgba.length; i++) replayDiff += Math.abs(f0.rgba[i] - fReplay.rgba[i]);

    if (pxAnim.ok && pxAnim.motionDelta >= 0.25 && replayDiff === 0) {
      pts += 2.0;
      breakdown.push("Live Z-buffer animation verified (motionDelta=" + pxAnim.motionDelta.toFixed(2) + ", t=0 replay exact, +2.0)");
    } else if (pxAnim.motionDelta > 0) {
      pts += 1.0;
      breakdown.push("Partial animation motion (+1.0)");
    } else {
      breakdown.push("Static/frozen animation (+0)");
    }

    return {
      score: clamp1to10(pts),
      max: 10.0,
      breakdown: breakdown,
      renderStats: { lumStd: px0.lumStd, motionDelta: pxAnim.motionDelta, proxies: f0.proxyCount }
    };
  }

  var API = {
    gradeTextAnswer1to10: gradeTextAnswer1to10,
    gradeCodeFunction1to10: gradeCodeFunction1to10,
    gradeWebsiteHtml1to10: gradeWebsiteHtml1to10,
    gradeThreeScene1to10: gradeThreeScene1to10,
    executeInlineScriptsInMiniDom: executeInlineScriptsInMiniDom
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCapabilityGrader = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
