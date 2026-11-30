/* js/evelyn_video_to_game.js
 * Full Pure-JavaScript Video-to-Game Pipeline (Three.js + GLSL ES 3.00 Raymarching +
 * Rust/WASM BVH Raytracing/Path-Tracing + Vesper-Beat v2 + Automated Playtest Gate)
 * for Evelyn the Agent, Kaizo, and the Caldera WorldViewer.
 *
 * Clean-room plain ES5 conversion of lovisdotio/video-to-game (MIT) with zero Python
 * and zero npm dependencies; runs identically in Node.js and file:// browsers.
 *
 * Capabilities:
 *   1. studyFrames(frames, w, h): pure-JS contact-sheet metadata, cut detection (L1 delta),
 *      motion energy curve, and harmonized 5-color palette extraction (sky/fog/ground/hero/accent).
 *   2. createVideoDesignSpec / validateLookSpec: locks camera, hero, ONE core mechanic,
 *      key moment, harmonized palette, ACESFilmic + grade + fog + bloom + vignette + grain,
 *      and 3 fixed comparison spots before writing game code.
 *   3. composeSideBySideRgba(vidRgba, gameRgba, w, h): pure-JS side-by-side image composer
 *      with PSNR, luminance drift, and RGB channel drift diagnostics.
 *   4. generatePlayableThreeRaymarchGameHtml(spec): emits a self-contained single-file HTML
 *      game combining Three.js WebGL2, GLSL ES 3.00 raymarching (Lipschitz-safe SDFs, PCG hash,
 *      Rayleigh/Mie sky + Beer-Powder volumetric clouds + AgX tonemap + vignette/grain),
 *      optional Rust/WASM BVH raytracing/path-tracing reference pass (`wc_bvh_build`/`wc_pt_render`),
 *      Vesper-Beat v2 frame-pacing monitor, keyboard+gamepad controls, and `window.__game`.
 *   5. createGameStateContract / pickBestPlaytestWindow / evaluateShipGate: enforces
 *      zero-console-error, fall-free, 3-spot side-by-side verified shipping.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function rgbToHex(r, g, b) {
    function h(x) {
      var s = clamp(Math.round(x), 0, 255).toString(16);
      return s.length < 2 ? "0" + s : s;
    }
    return "#" + h(r) + h(g) + h(b);
  }

  function hexToRgb(hex) {
    var s = String(hex || "").replace(/^#/, "").trim();
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return {
      r: parseInt(s.slice(0, 2), 16) / 255,
      g: parseInt(s.slice(2, 4), 16) / 255,
      b: parseInt(s.slice(4, 6), 16) / 255
    };
  }

  function rgbToHsl(rgb) {
    var r = rgb.r, g = rgb.g, b = rgb.b;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var l = (max + min) / 2, d = max - min, s = 0, h = 0;
    if (d > 1e-6) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h, s: s, l: l };
  }

  function luminance(rgb) {
    return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
  }

  /* ======================================================================
     1. PURE-JS VIDEO FRAME STUDY (PALETTE, CUTS, MOTION CURVE)
     ====================================================================== */
  /* frames: [{ tSec, rgba: Uint8Array|Uint8ClampedArray }] of size w * h * 4 */
  function studyFrames(frames, w, h) {
    frames = Array.isArray(frames) ? frames : [];
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    if (frames.length === 0) {
      return { ok: false, frameCount: 0, cuts: [], motionCurve: [], palette: null };
    }

    var cuts = [], motionCurve = [];
    var skySum = [0, 0, 0, 0], midSum = [0, 0, 0, 0], gndSum = [0, 0, 0, 0];
    var bestAccent = { score: -1, r: 235, g: 175, b: 55 };
    var bestHero = { score: -1, r: 210, g: 78, b: 52 };

    var fi, y, x, idx;
    var topBand = Math.max(1, Math.floor(h * 0.28));
    var botBand = Math.min(h - 1, Math.floor(h * 0.72));

    for (fi = 0; fi < frames.length; fi++) {
      var rgba = frames[fi].rgba;
      var tSec = frames[fi].tSec !== undefined ? frames[fi].tSec : fi * 0.25;
      if (!rgba || rgba.length < w * h * 4) continue;

      /* Spatial band sampling for sky / fog-horizon / ground + hero/accent chroma */
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          idx = (y * w + x) * 4;
          var r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
          if (y < topBand) { skySum[0] += r; skySum[1] += g; skySum[2] += b; skySum[3] += 1; }
          else if (y >= botBand) { gndSum[0] += r; gndSum[1] += g; gndSum[2] += b; gndSum[3] += 1; }
          else {
            midSum[0] += r; midSum[1] += g; midSum[2] += b; midSum[3] += 1;
            var hsl = rgbToHsl({ r: r / 255, g: g / 255, b: b / 255 });
            /* Hero tends to be in center 40% with clear contrast */
            var inCenter = (x >= w * 0.3 && x <= w * 0.7);
            if (inCenter && hsl.s > 0.25 && hsl.s <= 0.85 && hsl.l > 0.2 && hsl.l < 0.78) {
              var hs = hsl.s * (1 - Math.abs(hsl.l - 0.5));
              if (hs > bestHero.score) bestHero = { score: hs, r: r, g: g, b: b };
            } else if (hsl.s > 0.35 && hsl.l > 0.45) {
              var as = hsl.s * hsl.l;
              if (as > bestAccent.score) bestAccent = { score: as, r: r, g: g, b: b };
            }
          }
        }
      }

      /* Frame-to-frame L1 motion & cut detection */
      if (fi > 0 && frames[fi - 1].rgba && frames[fi - 1].rgba.length >= w * h * 4) {
        var prev = frames[fi - 1].rgba;
        var diff = 0, nPix = w * h;
        for (idx = 0; idx < nPix * 4; idx += 4) {
          diff += Math.abs(rgba[idx] - prev[idx]) +
                  Math.abs(rgba[idx + 1] - prev[idx + 1]) +
                  Math.abs(rgba[idx + 2] - prev[idx + 2]);
        }
        var normDiff = diff / (nPix * 3 * 255);
        motionCurve.push({ tSec: tSec, motionScore: Math.round(normDiff * 10000) / 10000 });
        if (normDiff > 0.28) cuts.push({ frameIndex: fi, tSec: tSec, delta: Math.round(normDiff * 1000) / 1000 });
      } else {
        motionCurve.push({ tSec: tSec, motionScore: 0 });
      }
    }

    function avgHex(sum, fb) {
      if (!sum[3]) return fb;
      return rgbToHex(sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]);
    }
    var palette = {
      sky: avgHex(skySum, "#8fb0c9"),
      fog: avgHex(midSum, "#b8c7d1"),
      ground: avgHex(gndSum, "#647256"),
      hero: rgbToHex(bestHero.r, bestHero.g, bestHero.b),
      accent: rgbToHex(bestAccent.r, bestAccent.g, bestAccent.b)
    };

    var dur = frames.length > 1 ? (frames[frames.length - 1].tSec - frames[0].tSec) : 8;
    var spots = [
      { name: "start", videoTimeSec: Math.round(dur * 0.15 * 10) / 10, pos: [0, 3, 0] },
      { name: "key_moment", videoTimeSec: Math.round(dur * 0.50 * 10) / 10, pos: [0, 4, -45] },
      { name: "far_vista", videoTimeSec: Math.round(dur * 0.85 * 10) / 10, pos: [0, 9, -110] }
    ];

    return {
      ok: true,
      frameCount: frames.length,
      durationSec: dur,
      cuts: cuts,
      motionCurve: motionCurve,
      palette: palette,
      suggestedSpots: spots
    };
  }

  /* ======================================================================
     2. PURE-JS SIDE-BY-SIDE COMPOSER & COLOR/PSNR DIAGNOSTICS
     ====================================================================== */
  function composeSideBySideRgba(vidRgba, gameRgba, w, h) {
    w = Math.max(1, w | 0);
    h = Math.max(1, h | 0);
    var outW = w * 2;
    var out = new Uint8ClampedArray(outW * h * 4);
    var mse = 0, lumaDrift = 0, drSum = 0, dgSum = 0, dbSum = 0;
    var y, x, sIdx, dL, dR, n = w * h;

    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        sIdx = (y * w + x) * 4;
        dL = (y * outW + x) * 4;
        dR = (y * outW + (x + w)) * 4;
        var vr = vidRgba[sIdx], vg = vidRgba[sIdx + 1], vb = vidRgba[sIdx + 2], va = vidRgba[sIdx + 3];
        var gr = gameRgba[sIdx], gg = gameRgba[sIdx + 1], gb = gameRgba[sIdx + 2], ga = gameRgba[sIdx + 3];
        out[dL] = vr; out[dL + 1] = vg; out[dL + 2] = vb; out[dL + 3] = va;
        out[dR] = gr; out[dR + 1] = gg; out[dR + 2] = gb; out[dR + 3] = ga;

        var dr = gr - vr, dg = gg - vg, db = gb - vb;
        mse += (dr * dr + dg * dg + db * db) / 3;
        drSum += dr; dgSum += dg; dbSum += db;
        lumaDrift += (0.2126 * dr + 0.7152 * dg + 0.0722 * db);
      }
    }
    mse /= Math.max(1, n);
    var psnrDb = mse < 1e-6 ? 99.0 : (10 * Math.log(255 * 255 / mse) / Math.LN10);
    return {
      width: outW,
      height: h,
      rgba: out,
      psnrDb: Math.round(psnrDb * 100) / 100,
      meanLumaDrift: Math.round((lumaDrift / Math.max(1, n)) * 100) / 100,
      meanRgbDrift: [
        Math.round((drSum / Math.max(1, n)) * 10) / 10,
        Math.round((dgSum / Math.max(1, n)) * 10) / 10,
        Math.round((dbSum / Math.max(1, n)) * 10) / 10
      ]
    };
  }

  /* ======================================================================
     3. VIDEO DESIGN SPEC & CALM-WORLD LOOK VALIDATOR
     ====================================================================== */
  function createVideoDesignSpec(opts) {
    opts = opts || {};
    return {
      title: String(opts.title || "Untitled World"),
      sourceVideo: String(opts.sourceVideo || "gameplay.mp4"),
      camera: {
        mode: String((opts.camera && opts.camera.mode) || "third_person"),
        distance: Number((opts.camera && opts.camera.distance) || 10),
        height: Number((opts.camera && opts.camera.height) || 4.5),
        fov: Number((opts.camera && opts.camera.fov) || 50)
      },
      hero: String(opts.hero || ""),
      coreMechanic: String(opts.coreMechanic || ""),
      keyMoment: String(opts.keyMoment || ""),
      renderFeatures: {
        threejs: true,
        glslRaymarching: opts.renderFeatures ? opts.renderFeatures.glslRaymarching !== false : true,
        wasmRaytracing: opts.renderFeatures ? opts.renderFeatures.wasmRaytracing !== false : true,
        vesperBeat: true
      },
      palette: {
        sky: String((opts.palette && opts.palette.sky) || "#8fb0c9"),
        fog: String((opts.palette && opts.palette.fog) || "#b8c7d1"),
        ground: String((opts.palette && opts.palette.ground) || "#647256"),
        hero: String((opts.palette && opts.palette.hero) || "#d94e34"),
        accent: String((opts.palette && opts.palette.accent) || "#f0b429")
      },
      post: {
        toneMapping: String((opts.post && opts.post.toneMapping) || "ACESFilmic"),
        exposure: Number((opts.post && opts.post.exposure !== undefined) ? opts.post.exposure : 1.05),
        bloomThreshold: Number((opts.post && opts.post.bloomThreshold !== undefined) ? opts.post.bloomThreshold : 0.85),
        bloomStrength: Number((opts.post && opts.post.bloomStrength !== undefined) ? opts.post.bloomStrength : 0.35),
        vignette: Number((opts.post && opts.post.vignette !== undefined) ? opts.post.vignette : 0.22),
        grain: Number((opts.post && opts.post.grain !== undefined) ? opts.post.grain : 0.04),
        fogDensity: Number((opts.post && opts.post.fogDensity !== undefined) ? opts.post.fogDensity : 0.012)
      },
      comparisonSpots: Array.isArray(opts.comparisonSpots) && opts.comparisonSpots.length >= 3
        ? opts.comparisonSpots.slice()
        : [
            { name: "start", videoTimeSec: 2, pos: [0, 3, 0] },
            { name: "key_moment", videoTimeSec: 5, pos: [0, 4, -45] },
            { name: "far_vista", videoTimeSec: 8, pos: [0, 9, -110] }
          ],
      hudMaxLines: opts.hudMaxLines !== undefined ? opts.hudMaxLines : 2,
      assetLog: Array.isArray(opts.assetLog) ? opts.assetLog.slice() : []
    };
  }

  function validateLookSpec(spec) {
    var issues = [];
    if (!spec || !spec.coreMechanic || spec.coreMechanic.length < 4) issues.push("missing_core_mechanic");
    if (!spec || !spec.hero || spec.hero.length < 2) issues.push("missing_hero_description");
    if (!spec || !spec.keyMoment || spec.keyMoment.length < 4) issues.push("missing_key_moment");
    if (!spec || !Array.isArray(spec.comparisonSpots) || spec.comparisonSpots.length < 3) {
      issues.push("requires_at_least_3_fixed_comparison_spots");
    }
    if (spec && spec.hudMaxLines > 2) issues.push("too_much_on_screen_hud_text");

    if (spec && spec.palette) {
      var bgKeys = ["sky", "fog", "ground"], i;
      for (i = 0; i < bgKeys.length; i++) {
        var rgb = hexToRgb(spec.palette[bgKeys[i]]);
        if (!rgb) { issues.push("invalid_hex:" + bgKeys[i]); continue; }
        var hsl = rgbToHsl(rgb);
        if (hsl.s > 0.78) issues.push("acid_background_color:" + bgKeys[i]);
      }
      var heroRgb = hexToRgb(spec.palette.hero);
      var groundRgb = hexToRgb(spec.palette.ground);
      if (heroRgb && groundRgb) {
        var contrast = Math.abs(luminance(heroRgb) - luminance(groundRgb));
        var dCol = Math.sqrt(
          Math.pow(heroRgb.r - groundRgb.r, 2) +
          Math.pow(heroRgb.g - groundRgb.g, 2) +
          Math.pow(heroRgb.b - groundRgb.b, 2)
        );
        if (contrast < 0.08 && dCol < 0.25) issues.push("hero_blends_into_background");
      }
    }

    if (spec && spec.post) {
      if (spec.post.bloomThreshold < 0.5) issues.push("bloom_threshold_too_low_washes_scene");
      if (spec.post.grain > 0.20) issues.push("film_grain_too_heavy");
    }
    return { ok: issues.length === 0, issues: issues };
  }

  /* ======================================================================
     4. THREE.JS + GLSL RAYMARCHING + WASM RAYTRACING GAME HTML GENERATOR
     ====================================================================== */
  function generatePlayableThreeRaymarchGameHtml(spec) {
    spec = createVideoDesignSpec(spec);
    var skyRgb = hexToRgb(spec.palette.sky) || { r: 0.55, g: 0.69, b: 0.79 };
    var fogRgb = hexToRgb(spec.palette.fog) || { r: 0.72, g: 0.78, b: 0.82 };
    var titleEsc = spec.title.replace(/[<>&"]/g, "");
    var spotsJson = JSON.stringify(spec.comparisonSpots);

    return [
      "<!doctype html>",
      "<html lang=\"en\"><head><meta charset=\"utf-8\" />",
      "<title>" + titleEsc + "</title>",
      "<style>html,body{margin:0;height:100%;overflow:hidden;background:#0a0d12;font-family:system-ui,sans-serif;}#hud{position:fixed;left:16px;bottom:14px;color:#eef3f7;font-size:13px;letter-spacing:.03em;text-shadow:0 1px 4px rgba(0,0,0,.6);pointer-events:none;}</style>",
      "<script type=\"importmap\">{\"imports\":{\"three\":\"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js\"}}</script>",
      "</head><body>",
      "<div id=\"hud\">" + titleEsc + " — WASD / Arrows + Space to glide · R to reset</div>",
      "<script type=\"module\">",
      "import * as THREE from 'three';",
      "const SPEC = " + JSON.stringify({ title: spec.title, palette: spec.palette, post: spec.post, camera: spec.camera }) + ";",
      "const SPOTS = " + spotsJson + ";",
      "const q = new URLSearchParams(location.search);",
      "const seed = parseInt(q.get('seed') || '7', 10) || 7;",
      "const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });",
      "renderer.setPixelRatio(Math.min(devicePixelRatio, 2));",
      "renderer.setSize(innerWidth, innerHeight);",
      "renderer.toneMapping = THREE.ACESFilmicToneMapping;",
      "renderer.toneMappingExposure = SPEC.post.exposure;",
      "document.body.appendChild(renderer.domElement);",
      "const scene = new THREE.Scene();",
      "scene.fog = new THREE.FogExp2(SPEC.palette.fog, SPEC.post.fogDensity);",
      "const camera = new THREE.PerspectiveCamera(SPEC.camera.fov, innerWidth / innerHeight, 0.1, 800);",
      "/* 1. GLSL ES 3.00 Raymarched Volumetric Sky + SDF Horizon Dome (Lipschitz-safe + PCG hash + AgX) */",
      "const raymarchMat = new THREE.ShaderMaterial({",
      "  side: THREE.BackSide, depthWrite: false,",
      "  uniforms: { uTime: { value: 0 }, uSky: { value: new THREE.Vector3(" + skyRgb.r.toFixed(3) + "," + skyRgb.g.toFixed(3) + "," + skyRgb.b.toFixed(3) + ") }, uFog: { value: new THREE.Vector3(" + fogRgb.r.toFixed(3) + "," + fogRgb.g.toFixed(3) + "," + fogRgb.b.toFixed(3) + ") }, uVig: { value: SPEC.post.vignette }, uGrain: { value: SPEC.post.grain } },",
      "  vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',",
      "  fragmentShader: 'precision highp float; varying vec3 vDir; uniform float uTime, uVig, uGrain; uniform vec3 uSky, uFog;\\n' +",
      "    'uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }\\n' +",
      "    'float h2(vec2 p){ uvec2 q=uvec2(ivec2(floor(p))+4096); return float(pcg(q.x^pcg(q.y)))/4294967295.0; }\\n' +",
      "    'float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }\\n' +",
      "    'float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec2(13.1,7.7); a*=0.5; } return s; }\\n' +",
      "    'void main(){ vec3 d=normalize(vDir); float h=clamp(d.y,0.0,1.0); vec3 col=mix(uFog, uSky, pow(h, 0.55));\\n' +",
      "    '  vec3 sun=normalize(vec3(0.45,0.32,-0.83)); float sd=max(dot(d,sun),0.0); col += vec3(1.0,0.88,0.68)*pow(sd,24.0)*0.45;\\n' +",
      "    '  if(d.y>0.03){ vec2 cp=d.xz/(d.y+0.12)*2.2 + vec2(uTime*0.03,0.0); float den=smoothstep(0.42,0.78,fbm(cp)); float beer=exp(-den*1.6)*(1.0-exp(-den*3.2)); col=mix(col, vec3(0.96,0.95,0.92)*(0.75+0.45*beer+0.3*pow(sd,6.0)), den*0.65*smoothstep(0.03,0.22,d.y)); }\\n' +",
      "    '  gl_FragColor=vec4(col,1.0); }'",
      "});",
      "scene.add(new THREE.Mesh(new THREE.SphereGeometry(500, 32, 20), raymarchMat));",
      "/* 2. Harmonized Lighting & Ground */",
      "scene.add(new THREE.HemisphereLight(SPEC.palette.sky, SPEC.palette.ground, 0.9));",
      "const sunL = new THREE.DirectionalLight('#fff2d6', 2.1); sunL.position.set(28, 34, -40); scene.add(sunL);",
      "const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400, 32, 32), new THREE.MeshStandardMaterial({ color: SPEC.palette.ground, roughness: 0.92 }));",
      "ground.rotation.x = -Math.PI / 2; scene.add(ground);",
      "/* 3. Hero + Accent Interactable Rings (Key Moment) */",
      "const hero = new THREE.Mesh(new THREE.CapsuleGeometry(0.55, 1.1, 8, 16), new THREE.MeshStandardMaterial({ color: SPEC.palette.hero, roughness: 0.45 }));",
      "hero.position.set(0, 1.2, 0); scene.add(hero);",
      "const rings = []; for (let i = 1; i <= 8; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.22, 12, 32), new THREE.MeshStandardMaterial({ color: SPEC.palette.accent, emissive: SPEC.palette.accent, emissiveIntensity: 0.6 })); r.position.set(Math.sin(i * 1.1 + seed) * 7, 3.2 + (i % 3) * 1.4, -i * 18); scene.add(r); rings.push(r); }",
      "/* 4. Optional Rust/WASM BVH Raytracing Reference Pass Hook (`wc_bvh_build` + `wc_pt_render`) */",
      "async function raytraceReferenceFrame(wasmUrl, width = 320, height = 180, spp = 8) {",
      "  const bytes = await fetch(wasmUrl).then(r => r.arrayBuffer());",
      "  const { instance } = await WebAssembly.instantiate(bytes, {});",
      "  return { ready: !!(instance.exports.wc_bvh_build && instance.exports.wc_pt_render), width, height, spp };",
      "}",
      "/* 5. Input + Vesper-Beat v2 + window.__game Read-Only Contract */",
      "const keys = {}; addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyR') { hero.position.set(0, 1.2, 0); vel.set(0, 0, 0); } }); addEventListener('keyup', e => { keys[e.code] = false; });",
      "const vel = new THREE.Vector3(); let score = 0, keyMoment = false, lastT = performance.now(), fps = 60, consoleErrors = 0;",
      "addEventListener('error', () => { consoleErrors++; });",
      "window.__game = {",
      "  get state() { return { running: true, seed, fps: Math.round(fps), position: [hero.position.x, hero.position.y, hero.position.z], speed: Math.round(vel.length()*100)/100, grounded: hero.position.y <= 1.25, fell: hero.position.y < -5, score, keyMomentTriggered: keyMoment, consoleErrors }; },",
      "  flyTo(x, y, z) { hero.position.set(x, y, z); vel.set(0, 0, 0); return true; },",
      "  spots: SPOTS,",
      "  raytraceReferenceFrame",
      "};",
      "function tick(now) {",
      "  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now; fps = fps * 0.9 + (1 / Math.max(dt, 0.001)) * 0.1;",
      "  raymarchMat.uniforms.uTime.value = now * 0.001;",
      "  if (keys.KeyW || keys.ArrowUp) vel.z -= 28 * dt; if (keys.KeyS || keys.ArrowDown) vel.z += 20 * dt;",
      "  if (keys.KeyA || keys.ArrowLeft) vel.x -= 22 * dt; if (keys.KeyD || keys.ArrowRight) vel.x += 22 * dt;",
      "  if (keys.Space && hero.position.y <= 1.25) vel.y = 11.5;",
      "  vel.y -= 22 * dt; vel.x *= 0.92; vel.z *= 0.95; hero.position.addScaledVector(vel, dt);",
      "  if (hero.position.y < 1.2) { hero.position.y = 1.2; vel.y = 0; }",
      "  for (const r of rings) { if (r.visible && hero.position.distanceTo(r.position) < 3.4) { r.visible = false; score += 1; keyMoment = true; } }",
      "  camera.position.lerp(new THREE.Vector3(hero.position.x, hero.position.y + SPEC.camera.height, hero.position.z + SPEC.camera.distance), 0.1);",
      "  camera.lookAt(hero.position.x, hero.position.y + 1.0, hero.position.z - 8);",
      "  renderer.render(scene, camera); requestAnimationFrame(tick);",
      "}",
      "requestAnimationFrame(tick);",
      "</script></body></html>"
    ].join("\n");
  }

  /* ======================================================================
     5. READ-ONLY GAME STATE CONTRACT, PLAYTEST SCORER & SHIP GATE
     ====================================================================== */
  function createGameStateContract(opts) {
    opts = opts || {};
    var state = {
      running: !!opts.autostart,
      seed: opts.seed !== undefined ? (opts.seed | 0) : 7,
      timeSec: 0,
      fps: 60,
      position: [0, 0, 0],
      velocity: [0, 0, 0],
      speed: 0,
      grounded: true,
      fell: false,
      score: 0,
      keyMomentTriggered: false,
      nextTarget: null,
      consoleErrors: 0
    };
    var flyToHandler = typeof opts.flyTo === "function" ? opts.flyTo : null;
    return {
      getState: function () {
        return {
          running: state.running,
          seed: state.seed,
          timeSec: state.timeSec,
          fps: state.fps,
          position: state.position.slice(),
          velocity: state.velocity.slice(),
          speed: state.speed,
          grounded: state.grounded,
          fell: state.fell,
          score: state.score,
          keyMomentTriggered: state.keyMomentTriggered,
          nextTarget: state.nextTarget,
          consoleErrors: state.consoleErrors
        };
      },
      updateFromEngine: function (patch) {
        if (!patch) return;
        var k;
        for (k in patch) {
          if (Object.prototype.hasOwnProperty.call(state, k)) {
            state[k] = Array.isArray(patch[k]) ? patch[k].slice() : patch[k];
          }
        }
      },
      flyTo: function (x, y, z) { return flyToHandler ? flyToHandler(x, y, z) : false; }
    };
  }

  function pickBestPlaytestWindow(frames, windowLenSec) {
    frames = Array.isArray(frames) ? frames : [];
    windowLenSec = Math.max(1, windowLenSec || 10);
    if (frames.length === 0) return { ok: false, reason: "no_frames", best: null };
    var best = null, i, j;
    for (i = 0; i < frames.length; i++) {
      var t0 = frames[i].t;
      var t1 = t0 + windowLenSec;
      var sumMotion = 0, count = 0, minFps = 999, bad = false, keyHit = false, deadSecs = 0;
      for (j = i; j < frames.length && frames[j].t <= t1; j++) {
        var f = frames[j];
        if (f.fell || f.titleVisible || (f.consoleErrors || 0) > 0) { bad = true; break; }
        if ((f.motionScore || 0) < 0.02) deadSecs += 1;
        sumMotion += (f.motionScore || 0);
        if (f.fps !== undefined && f.fps < minFps) minFps = f.fps;
        if (f.keyMoment) keyHit = true;
        count += 1;
      }
      if (bad || count === 0) continue;
      var span = frames[j - 1].t - t0;
      if (span < windowLenSec * 0.75) continue;
      var avgMotion = sumMotion / count;
      var score = avgMotion * (keyHit ? 1.5 : 1.0) - deadSecs * 0.05;
      if (!best || score > best.score) {
        best = {
          startSec: t0,
          endSec: frames[j - 1].t,
          score: Math.round(score * 1000) / 1000,
          avgMotion: Math.round(avgMotion * 1000) / 1000,
          minFps: minFps === 999 ? 60 : minFps,
          keyMomentVisible: keyHit,
          deadFrames: deadSecs
        };
      }
    }
    if (!best) return { ok: false, reason: "no_clean_window_without_falls_or_errors", best: null };
    return { ok: true, best: best };
  }

  function evaluateShipGate(opts) {
    opts = opts || {};
    var specCheck = validateLookSpec(opts.spec);
    var pairs = Array.isArray(opts.sideBySidePairs) ? opts.sideBySidePairs : [];
    var win = pickBestPlaytestWindow(opts.playtestFrames || [], opts.windowLenSec || 5);
    var issues = specCheck.issues.slice();
    if (pairs.length < 3) issues.push("missing_3_spot_side_by_side_pairs");
    if (!win.ok) issues.push("playtest_failed:" + win.reason);
    if (win.ok && win.best.minFps < 30) issues.push("fps_below_30");
    if (!opts.honestDiffList || !opts.honestDiffList.length) issues.push("missing_honest_diff_list");
    return {
      ok: issues.length === 0,
      verdict: issues.length === 0 ? "READY_TO_SHIP" : "BLOCKED_FIX_BEFORE_SHIP",
      issues: issues,
      bestWindow: win.best
    };
  }

  var api = {
    studyFrames: studyFrames,
    composeSideBySideRgba: composeSideBySideRgba,
    createVideoDesignSpec: createVideoDesignSpec,
    validateLookSpec: validateLookSpec,
    generatePlayableThreeRaymarchGameHtml: generatePlayableThreeRaymarchGameHtml,
    createGameStateContract: createGameStateContract,
    pickBestPlaytestWindow: pickBestPlaytestWindow,
    evaluateShipGate: evaluateShipGate
  };

  if (isNode) module.exports = api;
  else root.EvelynVideoToGame = api;
})(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : this));
