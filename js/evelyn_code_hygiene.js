/* evelyn_code_hygiene.js - Deterministic contract sanitizer + fast static pre-verifier.
   Fixes common 0.8B-model boilerplate that fails headless Three.js / offline HTML checks
   without burning an LLM round. Plain ES5. UMD as EvelynCodeHygiene. */
(function (root) {
  "use strict";

  var PLACEHOLDER_HOSTS = /placehold\.co|picsum\.photos|via\.placeholder\.com|loremflickr\.com|unsplash\.com|images\.unsplash\.com/i;
  var INLINE_SVG =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200">' +
      '<rect fill="#2a3340" width="100%" height="100%"/>' +
      '<text x="50%" y="50%" fill="#9aa7b5" font-family="sans-serif" font-size="18" text-anchor="middle" dy=".3em">offline</text></svg>');

  function scrubThree(code) {
    var s = String(code || ""), fixes = [];
    var before = s;

    /* Strip ES module / CommonJS THREE imports unconditionally on Three.js tasks. */
    if (/\bimport\s+[\s\S]*?from\s*['"]three['"]/i.test(s) ||
        /\brequire\s*\(\s*['"]three['"]\s*\)/.test(s) ||
        /\bfunction\s+buildScene\b|\bexport\s+(?:default\s+)?(?:async\s+)?function\s+buildScene\b|\bbuildScene\s*=/.test(s)) {
      s = s.replace(/^\s*import\s+[\s\S]*?from\s*['"]three['"]\s*;?\s*/gim, function () {
        fixes.push("strip_import_three"); return "";
      });
      s = s.replace(/^\s*(?:const|let|var)\s+THREE\s*=\s*require\s*\(\s*['"]three['"]\s*\)\s*;?\s*/gim, function () {
        fixes.push("strip_require_three"); return "";
      });
      s = s.replace(/^\s*export\s+default\s+buildScene\s*;?\s*/gim, function () {
        fixes.push("strip_export_default"); return "";
      });
      s = s.replace(/^\s*export\s+(?=function\s+buildScene\b)/gm, function () {
        fixes.push("strip_export_keyword"); return "";
      });
      s = s.replace(/^\s*module\.exports\s*=\s*buildScene\s*;?\s*/gim, "");
    }

    /* Headless-safe aspect / DPR. */
    if (/window\.innerWidth\s*\/\s*window\.innerHeight/.test(s)) {
      s = s.replace(/window\.innerWidth\s*\/\s*window\.innerHeight/g, "(16 / 9)");
      fixes.push("aspect_16_9");
    }
    if (/window\.devicePixelRatio/.test(s)) {
      s = s.replace(/window\.devicePixelRatio/g, "1");
      fixes.push("dpr_1");
    }

    /* Parameter shadowing: function(t){ const t = ... } -> tAnim, and rewrite body refs. */
    s = s.replace(/function\s*\(\s*t\s*\)\s*\{([\s\S]*?)\}/g, function (full, body) {
      if (!/\b(?:const|let|var)\s+t\s*=/.test(body)) return full;
      fixes.push("shadow_t_param");
      var rewritten = body
        .replace(/\b(?:const|let|var)\s+t\s*=/g, function (decl) {
          return decl.replace(/\bt\b/, "tAnim");
        })
        /* Rename remaining local `t` uses that are not the parameter (heuristic: after decl). */
        .replace(/\bt\b/g, function (tok, offset, src) {
          /* Keep the function parameter occurrences that appear as bare identifiers in
             comparisons against the clock — prefer tAnim once declared. */
          return "tAnim";
        });
      /* Restore parameter name in the signature by rewriting only the body. */
      return "function(t){" + rewritten.replace(/\btAnim\b/g, function (m, off, src) {
        /* First declaration stays tAnim; body refs to the local also tAnim.
           References that meant the parameter before the local decl are rare; keep tAnim. */
        return "tAnim";
      }) + "}";
    });

    /* Strip surgical markers leaked into JS. */
    if (s.indexOf("<<<SEARCH") >= 0) {
      s = s.replace(/<<<SEARCH[\s\S]*?>>>REPLACE/g, "");
      fixes.push("strip_surgical");
    }

    return { code: s, fixes: unique(fixes), changed: s !== before };
  }

  function scrubHtml(code) {
    var s = String(code || ""), fixes = [];
    var before = s;

    s = s.replace(/<img\b([^>]*?)\bsrc\s*=\s*["'](https?:\/\/[^"']+)["']([^>]*)>/gi, function (m, pre, url, post) {
      if (PLACEHOLDER_HOSTS.test(url) || /^https?:\/\//i.test(url)) {
        fixes.push("img_to_data_uri");
        return "<img" + pre + ' src="' + INLINE_SVG + '"' + post + ">";
      }
      return m;
    });

    /* JS-string placeholder URLs inside scripts. */
    s = s.replace(/(["'])(https?:\/\/(?:placehold\.co|picsum\.photos|via\.placeholder\.com|loremflickr\.com|images\.unsplash\.com)[^"']*)\1/gi, function () {
      fixes.push("img_to_data_uri");
      return '"' + INLINE_SVG + '"';
    });
    /* Template-literal and concatenated placeholder hosts. */
    s = s.replace(/`https?:\/\/(?:placehold\.co|picsum\.photos|via\.placeholder\.com)[^`]*`/gi, function () {
      fixes.push("img_to_data_uri");
      return '"' + INLINE_SVG + '"';
    });
    if (!/<meta\b[^>]*viewport/i.test(s) && /<head[\s>]/i.test(s)) {
      s = s.replace(/<head([^>]*)>/i, '<head$1><meta name="viewport" content="width=device-width,initial-scale=1"/>');
      fixes.push("inject_viewport");
    }

    s = s.replace(/<link\b[^>]*\bhref\s*=\s*["']https?:\/\/fonts\.googleapis[^"']*["'][^>]*>/gi, function () {
      fixes.push("strip_google_fonts");
      return "<!-- offline: system fonts -->";
    });
    s = s.replace(/<link\b[^>]*\brel\s*=\s*["']preconnect["'][^>]*>/gi, function () {
      fixes.push("strip_preconnect");
      return "<!-- offline: no preconnect -->";
    });
    s = s.replace(/<script\b[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']+["'][^>]*>\s*<\/script>/gi, function () {
      fixes.push("strip_external_script");
      return "<!-- offline: no external script -->";
    });
    /* CSS url(http...) */
    s = s.replace(/url\(\s*['"]?https?:\/\/[^)'"]+['"]?\s*\)/gi, function () {
      fixes.push("strip_css_url");
      return "url(" + INLINE_SVG + ")";
    });

    if (s.indexOf("<<<SEARCH") >= 0) {
      s = s.replace(/<<<SEARCH[\s\S]*?>>>REPLACE/g, "");
      fixes.push("strip_surgical");
    }

    return { code: s, fixes: unique(fixes), changed: s !== before };
  }

  function unique(arr) {
    var out = [], i, seen = Object.create(null);
    for (i = 0; i < arr.length; i++) {
      if (!seen[arr[i]]) { seen[arr[i]] = 1; out.push(arr[i]); }
    }
    return out;
  }

  function staticCheckThree(code) {
    var errors = [], s = String(code || "");
    var looksReal = /new\s+THREE\.Scene|THREE\.Scene\s*\(/.test(s);
    if (!/\bfunction\s+buildScene\s*\(/.test(s) && !/\bbuildScene\s*=\s*(?:function|\()/.test(s)) {
      errors.push("missing function buildScene(THREE)");
    }
    /* Stub / fixture drafts (no Scene construction) — only flag hard hygiene faults.
       Full {scene,camera,update} contract is enforced once the draft builds a real scene. */
    var lines = s.split(/\r?\n/), i, line;
    for (i = 0; i < lines.length; i++) {
      line = lines[i];
      if (/new\s+THREE\.InstancedMesh\s*\(\s*(0x[0-9a-fA-F]+|\d+)/.test(line)) {
        errors.push("line " + (i + 1) + ": InstancedMesh(geom, mat, count) — first arg must be a BufferGeometry, not a number/color");
      }
      if (/new\s+THREE\.WebGLRenderer\b/.test(line)) {
        errors.push("line " + (i + 1) + ": WebGLRenderer is forbidden in headless buildScene(THREE)");
      }
      if (/\bimport\s+.*from\s*['"]three['"]/.test(line)) {
        errors.push("line " + (i + 1) + ": remove import from 'three' (THREE is passed in)");
      }
      if (/\brequire\s*\(\s*['"]three['"]\s*\)/.test(line)) {
        errors.push("line " + (i + 1) + ": remove require('three') (THREE is passed in)");
      }
      if (/window\.(innerWidth|innerHeight|devicePixelRatio|document)/.test(line)) {
        errors.push("line " + (i + 1) + ": headless — no window/document access");
      }
      if (/requestAnimationFrame|document\.|Date\.now\s*\(/.test(line)) {
        errors.push("line " + (i + 1) + ": headless — no requestAnimationFrame/document/Date");
      }
    }
    if (!looksReal) {
      return { ok: errors.length === 0, errors: errors };
    }
    try {
      // eslint-disable-next-line no-new-func
      var fn = new Function("THREE", s + "\n;return typeof buildScene==='function';");
      var ok = fn({
        Scene: function () {}, PerspectiveCamera: function () {},
        Mesh: function () {}, BoxGeometry: function () {}, MeshStandardMaterial: function () {},
        AmbientLight: function () {}, DirectionalLight: function () {}, Color: function () {},
        Group: function () {}, Object3D: function () {}, InstancedMesh: function () {},
        SpotLight: function () {}, PointLight: function () {}, FogExp2: function () {},
        CylinderGeometry: function () {}, SphereGeometry: function () {}, PlaneGeometry: function () {},
        TorusGeometry: function () {}, ConeGeometry: function () {}, IcosahedronGeometry: function () {},
        MeshPhysicalMaterial: function () {}, MeshBasicMaterial: function () {},
        WebGLRenderer: function () { throw new Error("WebGLRenderer forbidden in buildScene"); }
      });
      if (!ok) errors.push("buildScene is not a function after parse");
    } catch (e) {
      errors.push("JS parse/load: " + String(e && e.message || e).slice(0, 160));
    }

    if (!/return\s*\{[\s\S]*\bupdate\b/.test(s) && !/\bupdate\s*:/.test(s)) {
      errors.push("buildScene must return { scene, camera, update }");
    }

    return { ok: errors.length === 0, errors: errors };
  }

  function staticCheckHtml(code) {
    var errors = [], s = String(code || "");
    if (!/<html[\s>]/i.test(s) && !/<!DOCTYPE\s+html/i.test(s)) {
      errors.push("missing html document root");
    }
    if (!/<meta\b[^>]*viewport/i.test(s)) {
      errors.push("missing viewport meta (width=device-width)");
    }
    /* Inline onclick calling bare identifiers is unsafe inside an IIFE. */
    var onclickRe = /\bonclick\s*=\s*["']\s*([A-Za-z_$][\w$]*)\s*\(/gi, om;
    while ((om = onclickRe.exec(s)) !== null) {
      errors.push("inline onclick='" + om[1] + "(...)' — use addEventListener (IIFE-private ReferenceError risk)");
      if (errors.length > 8) break;
    }
    var scripts = s.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
    var i, body, m, declRe, decl, seen;
    for (i = 0; i < scripts.length; i++) {
      m = scripts[i].match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
      body = m ? m[1] : "";
      if (/\bsrc\s*=/.test(scripts[i]) && /https?:\/\//i.test(scripts[i])) {
        errors.push("external <script src> is not allowed offline");
        continue;
      }
      if (!body || !body.trim()) continue;
      /* Duplicate top-level const/let in the same script (common 0.8B redeclaration). */
      seen = Object.create(null);
      declRe = /\b(?:const|let)\s+([A-Za-z_$][\w$]*)/g;
      while ((decl = declRe.exec(body)) !== null) {
        if (seen[decl[1]]) {
          errors.push("duplicate const/let '" + decl[1] + "' in inline script");
          break;
        }
        seen[decl[1]] = 1;
      }
      try {
        // eslint-disable-next-line no-new-func
        new Function(body);
      } catch (e) {
        errors.push("inline script parse: " + String(e && e.message || e).slice(0, 160));
      }
    }
    if (/https?:\/\/(?!data:)/i.test(s) && PLACEHOLDER_HOSTS.test(s)) {
      errors.push("external placeholder image URL found — use inline data: or SVG");
    }
    /* Single-quoted placeholder URLs inside JS (scrubHtml already rewrites double-quoted). */
    if (/['"]https?:\/\/(?:via\.placeholder|placehold\.co|picsum\.photos)/i.test(s)) {
      errors.push("external placeholder image URL found — use inline data: or SVG");
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function scrub(code, kind) {
    kind = kind || (/\bbuildScene\b/.test(code) ? "three" : "html");
    if (kind === "three" || kind === "js") return scrubThree(code);
    return scrubHtml(code);
  }

  function preVerify(code, kind) {
    kind = kind || (/\bbuildScene\b/.test(code) ? "three" : (/<!DOCTYPE\s+html|<html[\s>]/i.test(code) ? "html" : "js"));
    var cleaned = scrub(code, kind);
    /* Plain JS (not buildScene, not HTML): hygiene only — do not force HTML root or buildScene contract. */
    if (kind === "js" && !/\bbuildScene\b/.test(cleaned.code) && !/<!DOCTYPE\s+html|<html[\s>]/i.test(cleaned.code)) {
      return { code: cleaned.code, fixes: cleaned.fixes, ok: true, errors: [] };
    }
    var check = (kind === "three" || /\bbuildScene\b/.test(cleaned.code))
      ? staticCheckThree(cleaned.code)
      : staticCheckHtml(cleaned.code);
    return {
      code: cleaned.code,
      fixes: cleaned.fixes,
      ok: check.ok,
      errors: check.errors
    };
  }

  /* Drop-in for omega pullBack*: (code, faults) -> { code, fixes } */
  function pullBackCodeContract(code, faults) {
    var kind = (faults || []).join(" ").match(/buildScene|three|InstancedMesh|WebGLRenderer/i) ? "three"
      : (/\bbuildScene\b/.test(code) ? "three" : "html");
    var r = scrub(code, kind);
    return { code: r.code, fixes: r.fixes };
  }

  var API = {
    scrubThree: scrubThree,
    scrubHtml: scrubHtml,
    scrub: scrub,
    staticCheckThree: staticCheckThree,
    staticCheckHtml: staticCheckHtml,
    preVerify: preVerify,
    pullBackCodeContract: pullBackCodeContract,
    INLINE_SVG: INLINE_SVG
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCodeHygiene = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
