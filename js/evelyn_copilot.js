/* evelyn_copilot.js - Pre-planner / decomposition bridge for Evelyn + small coders.
   Extracts a contract checklist + minimal outer shell from a task prompt so a 0.8B
   model (or Roy3) fills sections instead of inventing 15 constraints in <think>.
   Held-out clean: never injects solutions for sealed task ids. Plain ES5. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var MDL = null;
  try { MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl; } catch (eM) { MDL = null; }

  function isHeldOut(taskId) {
    return !!(MDL && MDL.isHeldOutTaskId && taskId && MDL.isHeldOutTaskId(taskId));
  }

  function extractChecklist(prompt) {
    var p = String(prompt || "");
    var items = [];
    function add(re, label) {
      if (re.test(p)) items.push(label);
    }
    add(/buildScene\s*\(\s*THREE\s*\)/i, "Export function buildScene(THREE) returning { scene, camera, update }");
    add(/no\s+renderer|no\s+requestAnimationFrame|headless/i, "Headless: no renderer, no requestAnimationFrame, no document/window/Date");
    add(/InstancedMesh/i, "Use THREE.InstancedMesh(geom, mat, count) + dummy.updateMatrix(); setMatrixAt");
    add(/SpotLight|DirectionalLight|castShadow/i, "Key+fill lights; set castShadow/receiveShadow where required");
    add(/MeshPhysicalMaterial|MeshStandardMaterial/i, "Prefer MeshStandardMaterial / MeshPhysicalMaterial (not MeshBasic for lit mesh)");
    add(/FogExp2/i, "scene.fog = new THREE.FogExp2(color, density)");
    add(/single-file|offline HTML|embedded CSS/i, "One fenced html block: complete offline document, no CDN");
    /* Avoid matching bare "390" from "390x844" as a collapsing-nav requirement. */
    add(/\bnav\b.*\bcollaps|\bcollaps.*\bnav\b|hamburger|menu.?toggle/i,
      "Responsive nav that collapses near 390px with a toggle");
    add(/filter|search|categor/i, "Live search + category filter over a card/collection grid");
    add(/modal|dialog|Escape/i, "Detail modal/dialog closes with Escape and a close control");
    add(/localStorage/i, "Persist state with localStorage (try/catch on parse)");
    add(/SVG|bar chart/i, "Live SVG chart recomputed from state");
    add(/theme|light\/dark|dark mode/i, "Light/dark theme via data-theme or class + CSS variables");
    add(/overflow|1280|9:16|16:9/i, "No horizontal overflow at 1280x720 and 390x844");
    return items;
  }

  function skeletonThree() {
    /* No literal TODO stubs: 0.8B models echo them into repair_stall_repeat. */
    return [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  var camera = new THREE.PerspectiveCamera(50, 16/9, 0.1, 1000);",
      "  camera.position.set(6, 4, 8);",
      "  camera.lookAt(0, 1, 0);",
      "  scene.add(new THREE.AmbientLight(0xffffff, 0.12));",
      "  var key = new THREE.DirectionalLight(0xffffff, 2.8);",
      "  key.position.set(5, 8, 3);",
      "  key.castShadow = true;",
      "  scene.add(key);",
      "  var root = new THREE.Group();",
      "  scene.add(root);",
      "  function update(t) {",
      "    root.rotation.y = t * 0.2;",
      "  }",
      "  return { scene: scene, camera: camera, update: update };",
      "}"
    ].join("\n");
  }

  function skeletonHtml(title) {
    title = title || "App";
    return [
      "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"/>",
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/>",
      "<title>" + title + "</title>",
      "<style>",
      ":root{--bg:#0f1419;--fg:#e7ecf1;--accent:#5b9fd4;}",
      "html,body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,sans-serif;overflow-x:hidden;}",
      "[data-theme=\"light\"]{--bg:#f4f6f8;--fg:#12161c;}",
      "#app{padding:1rem;}",
      "</style></head><body>",
      "<div id=\"app\"><header><nav></nav></header><main id=\"main\"></main></div>",
      "<script>",
      "(function(){",
      "  var state = { items: [] };",
      "  function render(){",
      "    var main = document.getElementById('main');",
      "    if (!main) return;",
      "    main.textContent = state.items.length ? String(state.items.length) + ' items' : 'Ready';",
      "  }",
      "  render();",
      "})();",
      "</script></body></html>"
    ].join("\n");
  }

  function irContract(isThree) {
    if (isThree) {
      return [
        "Prefer compact SceneIR JSON (fenced ```json) with keys: camera, lights, environment, objects, anim.",
        "objects may nest groups; use type box|sphere|cylinder|cone|torus|plane|icosahedron|group|instanced.",
        "anim entries: { target, op: spin|bob|orbit|wave, axis?, speed? }. update(t) is derived by the compiler.",
        "Do NOT emit freehand buildScene JS unless asked; do NOT invent THREE.* constructors outside the schema."
      ].join("\n");
    }
    return [
      "Prefer compact WebIR JSON (fenced ```json) with keys: title, theme, layout, sections.",
      "sections kinds: navbar, hero, collection, crudTable, chart, kpiRow, contact.",
      "theme may set bg/fg/accent and themeToggle:true. collection items need title/category/body.",
      "Do NOT emit a full HTML document unless asked; the compiler lowers WebIR to offline HTML."
    ].join("\n");
  }

  function plan(prompt, opts) {
    opts = opts || {};
    if (isHeldOut(opts.taskId)) {
      /* Still allow general checklist extraction from the prompt text the user already has;
         never inject sealed solutions. */
    }
    var checklist = extractChecklist(prompt);
    var isThree = /\bbuildScene\b|three\.?js/i.test(prompt);
    var preferIR = !!opts.preferIR;
    var shell = isThree ? skeletonThree() : skeletonHtml(opts.title || "App");
    var parts = [
      "CONTRACT CHECKLIST (satisfy every line):",
      checklist.map(function (c, i) { return (i + 1) + ". " + c; }).join("\n") || "1. Follow the user task exactly."
    ];
    /* Never inject SHELL: with // TODO for <=2B models — they verbatim-echo it. */
    var injectShell = !!opts.injectShell && !preferIR;
    if (preferIR) {
      parts.push("", "IR CONTRACT:", irContract(isThree),
        "", "Reply with ONE fenced json block containing the complete IR.");
    } else if (injectShell) {
      parts.push("",
        "Start from this outer shell and fill the TODOs / structure. Reply with ONE fenced " +
          (isThree ? "js" : "html") + " block containing the complete result.",
        "", "SHELL:", shell);
    } else {
      parts.push("",
        "Reply with ONE fenced " + (isThree ? "js" : "html") +
          " block containing the complete result. Do not leave TODO placeholders.");
      if (isThree) {
        parts.push("Signature: function buildScene(THREE){ ... return { scene: scene, camera: camera, update: update }; }");
      }
    }
    return {
      checklist: checklist,
      shell: shell,
      kind: isThree ? "three" : "web",
      systemAddition: parts.join("\n"),
      preferIR: preferIR
    };
  }

  /* Map verifier errors into actionable, line-oriented repair hints. */
  function repairHints(errors, bestDraft) {
    var out = [], i, e, s = String(bestDraft || "");
    for (i = 0; i < (errors || []).length; i++) {
      e = String(errors[i] || "");
      if (/import|require\(['\"]three/i.test(e)) {
        out.push("Remove any import/require of three; THREE is the function argument.");
      } else if (/innerWidth|devicePixelRatio|window/i.test(e)) {
        out.push("Replace window.innerWidth/innerHeight with (16/9) and devicePixelRatio with 1.");
      } else if (/InstancedMesh/i.test(e)) {
        out.push("Fix InstancedMesh call: new THREE.InstancedMesh(geometry, material, count).");
      } else if (/WebGLRenderer|requestAnimationFrame|document/i.test(e)) {
        out.push("Delete renderer / rAF / document usage; animate only inside update(t).");
      } else if (/update/i.test(e) && /return/i.test(e)) {
        out.push("Return { scene, camera, update } where update is function(t){...}.");
      } else if (/horizontal overflow|scrollWidth/i.test(e)) {
        out.push("In CSS: html,body{overflow-x:hidden;max-width:100%;} avoid fixed min-width > viewport.");
      } else if (/Escape|modal|dialog/i.test(e)) {
        out.push("Wire keydown Escape + a close button that hides the dialog and restores focus.");
      } else if (/localStorage/i.test(e)) {
        out.push("After every mutation: localStorage.setItem(key, JSON.stringify(state)); try/catch on load.");
      } else if (/placehold|net::ERR|external/i.test(e)) {
        out.push("Replace external image URLs with inline SVG data: URIs; no network.");
      } else if (/onclick|IIFE-private|ReferenceError/i.test(e)) {
        out.push("Remove inline onclick; use el.addEventListener('click', fn) inside the same script scope.");
      } else if (/already been declared|duplicate const/i.test(e)) {
        out.push("Rename or remove the duplicate const/let; each binding name may appear once per script.");
      } else if (/animation did not|still moved while paused|Play\/Pause|speed slider/i.test(e)) {
        out.push("Drive canvas/SVG with requestAnimationFrame; gate updates on a playing flag; expose Play/Pause and a speed range.");
      } else if (/Unexpected token|SyntaxError|parse/i.test(e)) {
        out.push("Fix the JS syntax error; remove any <<<SEARCH markers from the code.");
      } else {
        out.push(e.slice(0, 160));
      }
      /* Attach a rough line hint when the draft contains a matching token. */
      if (s && /line\s+(\d+)/i.test(e)) {
        /* already has line */
      }
    }
    return out.slice(0, 10);
  }

  function enrichUserMessage(task, opts) {
    var p = plan(task, opts);
    return {
      plan: p,
      userContent: p.systemAddition + "\n\nTask:\n" + task
    };
  }

  var API = {
    extractChecklist: extractChecklist,
    skeletonThree: skeletonThree,
    skeletonHtml: skeletonHtml,
    plan: plan,
    repairHints: repairHints,
    enrichUserMessage: enrichUserMessage
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCopilot = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
