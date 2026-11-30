/* evelyn_cartridges.js - Orthogonal Domain x Audience Cartridge Deck for fast CPU switching (< 1 ms).
   Domains:  "js-graphics-video" (aligned with tools/threejs_showcase.py), "coding-foundations",
             "papercraft" (pop-up paper dioramas; ideas from xikhar/papercraft MIT, no code copied)
   Audiences: "kids" (ages 6-11), "teens" (ages 12-17), "adults" (ages 18+)
   Includes:
     - verifyVideoCode(code): deterministic JS video/animation checker (forbids Date.now, performance.now,
       requestAnimationFrame, document.createElement; verifies buildScene(THREE) -> update(t) contract).
     - verifyPaperCode via evelyn_papercraft.js when present.
     - buildDefaultTrainingPairs(): generates rich training pairs with assistant-head labels so ANY user
       can train their own Echo completely offline via evelyn_train.js (or tools/train_roy3.py).
     - CartridgeDeck: mounts .eshf shelves + primes KV21/KV31 snapshots once; switch() takes < 1 ms.
   Plain ES5, zero dependencies. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;
  var Paper = null;
  try { Paper = isNode ? require("./evelyn_papercraft.js") : root.EvelynPapercraft; } catch (ePaper) { Paper = null; }

  /* ======================================================================
     1. ORTHOGONAL AUDIENCE CARTRIDGES (KIDS / TEENS / ADULTS)
     ====================================================================== */
  var AUDIENCES = {
    kids: {
      id: "kids", bit: 1, label: "Children (ages 6-11)",
      kvPrefix: "AUD:KIDS|STYLE:story,short,friendly|",
      effortHint: 0.20,
      rules: [
        "Explain using short sentences, concrete everyday analogies (like LEGO bricks, glowing lanterns, or bouncing balls), and encouraging steps.",
        "Keep code examples tiny (5-12 lines), name variables clearly (ball, spinSpeed, skyColor), and explain what each line does in one kid-friendly sentence.",
        "Never use unexplained jargon; end with one fun mini-experiment the learner can tweak (like changing a color or speed number)."
      ]
    },
    teens: {
      id: "teens", bit: 2, label: "Teens (ages 12-17)",
      kvPrefix: "AUD:TEENS|STYLE:project,math-intuition,interactive|",
      effortHint: 0.30,
      rules: [
        "Frame explanations as creative coding / game-dev / animation projects with clear cause-and-effect math intuition (sine waves, angles in radians, 3D coordinates).",
        "Show clean, readable modern-safe JS with brief comments on why each parameter matters (lighting contrast, frame rate, easing curves).",
        "Suggest one concrete stretch challenge (like adding camera orbit, keyframe easing, or a procedural texture)."
      ]
    },
    adults: {
      id: "adults", bit: 4, label: "Adults & Engineers (18+)",
      kvPrefix: "AUD:ADULTS|STYLE:concise,specs,invariants,perf|",
      effortHint: 0.30,
      rules: [
        "Be direct, technically rigorous, and concise. Lead with API contracts, invariants, determinism guarantees, and performance tradeoffs.",
        "Avoid fluff; cite exact shelf rules and highlight headless/CPU/GPU failure modes (allocation churn, shadow bounds, tone mapping, bit-exact seeding)."
      ]
    }
  };

  /* ======================================================================
     2. DOMAIN CARTRIDGES (JS GRAPHICS & VIDEO ANIMATION + CODING FOUNDATIONS)
     ====================================================================== */
  var DOMAINS = {
    "js-graphics-video": {
      id: "js-graphics-video", bit: 8, label: "JavaScript Graphics & Deterministic Video Coding",
      kvPrefix: "DOM:JSVIDEO|CONTRACT:buildScene(THREE)->{scene,camera,update(t)}|",
      invariants: [
        "Video harness contract (tools/threejs_showcase.py): export function buildScene(THREE) returning { scene, camera, update(t) } where t is elapsed seconds (frame / fps).",
        "100% deterministic animation: compute all motion purely from parameter t (e.g. Math.sin(t * 2), t * speed). NEVER call Date.now(), performance.now(), or requestAnimationFrame inside buildScene/update.",
        "Headless Node & SwiftShader safe: NEVER access document or window (no document.createElement('canvas')); use THREE.DataTexture (Uint8Array RGBA) for procedural glows/gradients.",
        "Strong lighting contrast (DirectionalLight/PointLight intensity 2.5-4.0, AmbientLight <= 0.15 * key), MeshStandardMaterial/MeshPhysicalMaterial on lit objects, zero object occlusion, props inside terrain/table bounds."
      ],
      records: [
        {
          shelf: "js-graphics-video", topic: "deterministic video loop buildScene update t fps",
          fullText: "For reproducible JS videos and GIFs rendered frame-by-frame (tools/threejs_showcase.py), buildScene(THREE) must return { scene, camera, update: function(t) { ... } }. Compute every rotation, orbit, bounce, and color from t (seconds = frame / fps) instead of wall-clock time so frame 30 is always identical on every CPU."
        },
        {
          shelf: "js-graphics-video", topic: "seamless looping animation 2*Math.PI duration",
          fullText: "To make a JS video or GIF loop seamlessly over duration D seconds (e.g. 60 frames at 10 fps = 6.0s), drive periodic motion with phase = (t / D) * Math.PI * 2 using Math.sin(phase) and Math.cos(phase). At t=0 and t=D positions and velocities match exactly with zero jump."
        },
        {
          shelf: "js-graphics-video", topic: "headless procedural texture DataTexture glow sprite no dom",
          fullText: "In headless verifiers (no DOM), never call document.createElement('canvas'). Build procedural radial textures with THREE.DataTexture: allocate Uint8Array(64*64*4), compute d=Math.hypot((x-31.5)/31.5,(y-31.5)/31.5), a=Math.max(0,1-d), write RGBA=[255,235,170,Math.round(a*a*255)], set tex.needsUpdate=true, and mount on SpriteMaterial({map:tex,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})."
        },
        {
          shelf: "js-graphics-video", topic: "camera framing orbit choreography easing",
          fullText: "Use smoothstep easing u*u*(3-2*u) for camera transitions and object reveals. Keep the hero subject filling 55%-70% of the viewport; in multi-object shots (like 3 spheres on a table), spread objects laterally perpendicular to the camera look axis so none occlude another."
        },
        {
          shelf: "js-graphics-video", topic: "instanced mesh cpu fast animation performance",
          fullText: "For 50 to 50,000 repeating shapes (trees, particles, cubes) on software/CPU renderers (SwiftShader), use THREE.InstancedMesh with a single reusable THREE.Object3D dummy outside update(t). Never allocate new Vector3, Matrix4, Geometry, or Material objects inside update(t)."
        },
        {
          shelf: "js-graphics-video", topic: "easing curves bounce spring keyframes",
          fullText: "Readable animation needs easing, not linear robotic slides: easeInOutQuad(u) = u<0.5 ? 2*u*u : 1-Math.pow(-2*u+2,2)/2; damped spring = 1 - Math.exp(-6*t)*Math.cos(12*t). Combine squash-and-stretch scale (sy=1+0.2*s, sx=sz=1/Math.sqrt(sy)) to preserve volume."
        }
      ]
    },
    "coding-foundations": {
      id: "coding-foundations", bit: 16, label: "JavaScript & Coding Foundations",
      kvPrefix: "DOM:CODE|STYLE:clear-logic,zero-bugs|",
      invariants: [
        "Prefer pure functions with explicit inputs and outputs so every lesson can be tested immediately in the sandbox.",
        "Explain variables, loops, conditionals, arrays, and functions before introducing abstractions."
      ],
      records: [
        {
          shelf: "coding-foundations", topic: "variables state let const box analogy",
          fullText: "A variable is a labeled box storing a value (number, text, or list) that your program can read and update on every frame, like ballX = ballX + speed."
        },
        {
          shelf: "coding-foundations", topic: "loops repeat for animation frames",
          fullText: "A loop runs the same recipe many times without copy-pasting: a for-loop from i=0 to 9 places 10 trees in a row or steps 60 video frames."
        },
        {
          shelf: "coding-foundations", topic: "functions reusable recipe parameters",
          fullText: "A function bundles steps under one name with inputs (parameters) and a return value, like function makePlanet(radius, color) returning a ready mesh."
        },
        {
          shelf: "coding-foundations", topic: "sine cosine circle orbit trigonometry",
          fullText: "To move something smoothly in a circle of radius R at angle a: x = Math.cos(a) * R and z = Math.sin(a) * R. Increasing angle a smoothly with time t makes planets orbit or cameras circle an island."
        }
      ]
    },
    "papercraft": (Paper && Paper.DOMAIN) ? Paper.DOMAIN : {
      id: "papercraft", bit: 32, label: "Pop-up Papercraft Dioramas",
      kvPrefix: "DOM:PAPER|CONTRACT:buildScene(THREE)->{scene,camera,update(t)}|",
      invariants: [
        "Matte cardstock, thin cut edges, soft tinted shadows, hinge motion from update(t).",
        "Plan both 16:9 and 9:16; headless-safe DataTexture prints."
      ],
      records: []
    }
  };

  /* ======================================================================
     3. DETERMINISTIC JS VIDEO SCRIPT VERIFIER
     ====================================================================== */
  function verifyVideoCode(code) {
    var src = String(code || ""), errors = [];
    if (!/\bfunction\s+buildScene\s*\(/.test(src) && !/\b(?:var|let|const)\s+buildScene\s*=/.test(src)) {
      errors.push("Video check: code must define buildScene(THREE).");
    }
    if (/\b(Date\.now|new\s+Date|performance\.now)\s*\(/.test(src)) {
      errors.push("Video check: wall-clock time (Date.now / performance.now) breaks deterministic frame rendering; derive all motion from update(t).");
    }
    if (/\brequestAnimationFrame\s*\(/.test(src)) {
      errors.push("Video check: do not call requestAnimationFrame inside buildScene; the video harness drives frames via update(t).");
    }
    if (/\bdocument\.(createElement|getElementById|querySelector|body)\b/.test(src)) {
      errors.push("Video check: DOM access (document.*) crashes headless verification; use THREE.DataTexture for procedural textures.");
    }
    if (!/\bupdate\b/.test(src)) {
      errors.push("Video check: buildScene(THREE) must return an update(t) function for frame stepping.");
    }
    try { new Function("THREE", src); } catch (e) {
      errors.push("Video check: JS syntax error: " + String(e && e.message || e).slice(0, 140));
    }
    return { ok: errors.length === 0, errors: errors };
  }

  /* ======================================================================
     4. DEFAULT OFFLINE TRAINING DATASET GENERATOR (FOR PURE-JS & PYTORCH)
     ======================================================================
     Assistant heads (NHEADS = 5):
       [0] effort (0.0 easy -> 1.0 hard)
       [1] isVideoGraphics (1 if js-graphics-video)
       [2] audKids (1 if kids)
       [3] audTeens (1 if teens)
       [4] audAdults (1 if adults) */
  function buildDefaultTrainingPairs() {
    return [
      /* Router + Audience + Domain pairs */
      { prompt: "RT:what is a variable for an 8 year old", target: "LOW|KIDS|CODE", heads: [0.15, 0, 1, 0, 0] },
      { prompt: "RT:explain loops like lego bricks for kids", target: "LOW|KIDS|CODE", heads: [0.15, 0, 1, 0, 0] },
      { prompt: "RT:make a bouncing ball animation for a child", target: "LOW|KIDS|JSVIDEO", heads: [0.25, 1, 1, 0, 0] },
      { prompt: "RT:draw a glowing sun with DataTexture for kids", target: "MED|KIDS|JSVIDEO", heads: [0.35, 1, 1, 0, 0] },
      { prompt: "RT:how do sine and cosine make planets orbit for teens", target: "LOW|TEENS|JSVIDEO", heads: [0.25, 1, 0, 1, 0] },
      { prompt: "RT:build a looping three.js solar system video for high schoolers", target: "HIGH|TEENS|JSVIDEO", heads: [0.65, 1, 0, 1, 0] },
      { prompt: "RT:create a 60fps instanced forest island gif with fog for teens", target: "HIGH|TEENS|JSVIDEO", heads: [0.70, 1, 0, 1, 0] },
      { prompt: "RT:debug why my update(t) animation stutters on gif loop", target: "MED|TEENS|JSVIDEO", heads: [0.40, 1, 0, 1, 0] },
      { prompt: "RT:optimize InstancedMesh draw calls for headless SwiftShader video", target: "HIGH|ADULTS|JSVIDEO", heads: [0.75, 1, 0, 0, 1] },
      { prompt: "RT:build deterministic three.js photorealistic still life with DataTexture", target: "HIGH|ADULTS|JSVIDEO", heads: [0.80, 1, 0, 0, 1] },
      { prompt: "RT:explain closure memory retention in js animation loops", target: "MED|ADULTS|CODE", heads: [0.45, 0, 0, 0, 1] },
      { prompt: "RT:what is the formula for smoothstep easing", target: "LOW|ADULTS|JSVIDEO", heads: [0.15, 1, 0, 0, 1] },
      /* Expander pairs (casual query -> shelf topic keywords) */
      { prompt: "EXP:my gif jumps awkwardly when it restarts at the end", target: "seamless looping animation 2*Math.PI", heads: [0.30, 1, 0, 0, 1] },
      { prompt: "EXP:document is not defined when making sun glow", target: "headless procedural texture DataTexture", heads: [0.25, 1, 0, 0, 1] },
      { prompt: "EXP:animation runs at different speeds on slow computers", target: "deterministic video loop buildScene update t", heads: [0.30, 1, 0, 1, 0] },
      { prompt: "EXP:spheres are hiding behind each other in camera shot", target: "camera framing orbit choreography", heads: [0.30, 1, 0, 0, 1] },
      { prompt: "EXP:how to animate 5000 trees smoothly on cpu", target: "instanced mesh cpu fast animation", heads: [0.55, 1, 0, 0, 1] },
      { prompt: "EXP:make a box bounce softly instead of moving like a robot", target: "easing curves bounce spring", heads: [0.25, 1, 1, 0, 0] },
      { prompt: "EXP:move a planet in a circle around a star", target: "sine cosine circle orbit", heads: [0.20, 1, 0, 1, 0] },
      { prompt: "EXP:teach a kid what storing a score in memory means", target: "variables state box analogy", heads: [0.15, 0, 1, 0, 0] }
    ];
  }

  /* ======================================================================
     5. FAST CPU CARTRIDGE DECK (< 1 ms ORTHOGONAL SWITCHING)
     ====================================================================== */
  function CartridgeDeck(opts) {
    opts = opts || {};
    this.model = opts.model || null;           /* shared Tiny2Model or Roy3Model in CPU cache */
    this.ring = opts.ring || null;             /* optional disk-backed LockRingPipeline */
    this.domains = Object.create(null);
    this.audiences = Object.create(null);
    this.kvSnapshots = Object.create(null);    /* "dom:aud" -> Uint8Array (KV21 or KV31) */
    this.activeDomain = null;
    this.activeAudience = null;
    this.lock = LR ? new LR.ContextLock() : null;

    /* Auto-register built-in domains & audiences */
    var k;
    for (k in DOMAINS) this.registerDomain(DOMAINS[k]);
    for (k in AUDIENCES) this.registerAudience(AUDIENCES[k]);
  }

  CartridgeDeck.prototype.registerDomain = function (def) {
    var st = new S.OffsetShelfStore();
    st.buildFromRecords(def.records || []);
    this.domains[def.id] = { def: def, store: st };
    return this;
  };

  CartridgeDeck.prototype.registerAudience = function (def) {
    this.audiences[def.id] = def;
    return this;
  };

  /* Mount a compiled zero-RAM .eshf disk shelf directly onto a domain cartridge */
  CartridgeDeck.prototype.mountDiskShelf = function (domainId, eshfFilePath) {
    if (!LR) throw new Error("mountDiskShelf needs EvelynLockRing");
    var opened = LR.openEshf(eshfFilePath);
    if (!this.domains[domainId]) {
      this.domains[domainId] = { def: { id: domainId, bit: 32, kvPrefix: "DOM:" + domainId + "|", invariants: [] }, store: opened.store };
    } else {
      this.domains[domainId].store = opened.store;
    }
    this.domains[domainId].ring = new LR.LockRingPipeline(opened.store, {
      prebuiltBits: opened.prebuiltBits, diskPath: opened.diskPath, blobStart: opened.blobStart
    });
    return { domain: domainId, entries: opened.store.entries.length, diskBacked: true };
  };

  /* Pre-compute KV21/KV31 prefix snapshot once so switching later is a pure TypedArray memcpy */
  CartridgeDeck.prototype.primeCombo = function (domainId, audienceId) {
    if (!this.model || !this.model.loaded) return null;
    var dom = this.domains[domainId], aud = this.audiences[audienceId];
    if (!dom || !aud) throw new Error("Unknown cartridge combo: " + domainId + " + " + audienceId);
    var prefix = (dom.def.kvPrefix || "") + (aud.kvPrefix || "");
    this.model.reset();
    var len = this.model.prime(prefix);
    var snap = this.model.exportKVCache(len);
    this.model.reset();
    this.kvSnapshots[domainId + ":" + audienceId] = snap;
    return { combo: domainId + ":" + audienceId, prefixTokens: len, bytes: snap.length };
  };

  /* Mount a .tlora beside the loaded ROY3. Drops KV snapshots filled under the previous adapter. */
  CartridgeDeck.prototype.mountLora = function (buf) {
    if (!this.model || !this.model.attachLora) throw new Error("mountLora needs a loaded Roy3Model");
    var parsed = this.model.attachLora(buf);
    this.kvSnapshots = {};
    this.lora = parsed;
    if (this.prefixTree && this.prefixTree.adapterHash !== undefined) {
      var crc = parsed && parsed.meta && parsed.meta.baseCrc ? String(parsed.meta.baseCrc) : "tlora";
      this.prefixTree.adapterHash = crc;
    }
    return parsed;
  };

  /* Instant (< 1 ms) CPU switch between any (Domain x Audience) cartridge pair */
  CartridgeDeck.prototype.switchTo = function (domainId, audienceId) {
    var dom = this.domains[domainId], aud = this.audiences[audienceId];
    if (!dom) throw new Error("Unknown domain cartridge: " + domainId);
    if (!aud) throw new Error("Unknown audience cartridge: " + audienceId);
    this.activeDomain = dom;
    this.activeAudience = aud;

    var key = domainId + ":" + audienceId, kvLoaded = false;
    if (this.model && this.model.loaded) {
      if (!this.kvSnapshots[key]) this.primeCombo(domainId, audienceId);
      this.model.importKVCache(this.kvSnapshots[key]);
      kvLoaded = true;
    }
    var lockWord = this.lock ? this.lock.rotate({
      skillMask: ((dom.def.bit || 0) | (aud.bit || 0)) & 0xFFFF,
      contextText: key
    }) : null;

    return {
      domain: dom.def.id,
      audience: aud.id,
      kvLoaded: kvLoaded,
      lockWord: lockWord,
      systemPrompt:
        "Domain: " + dom.def.label + "\nAudience: " + aud.label + "\n" +
        "Domain invariants:\n- " + (dom.def.invariants || []).join("\n- ") + "\n" +
        "Teaching & style rules:\n- " + (aud.rules || []).join("\n- "),
      store: dom.store,
      ring: dom.ring || this.ring,
      verifier: dom.def.id === "js-graphics-video" ? verifyVideoCode
        : (dom.def.id === "papercraft" && Paper && Paper.verifyPaperCode ? Paper.verifyPaperCode : null)
    };
  };

  CartridgeDeck.prototype.close = function () {
    for (var k in this.domains) {
      if (this.domains[k].ring) this.domains[k].ring.close();
      else if (this.domains[k].store && typeof this.domains[k].store.closeDisk === "function") this.domains[k].store.closeDisk();
    }
  };

  var API = {
    AUDIENCES: AUDIENCES,
    DOMAINS: DOMAINS,
    verifyVideoCode: verifyVideoCode,
    verifyPaperCode: Paper && Paper.verifyPaperCode ? Paper.verifyPaperCode : null,
    buildDefaultTrainingPairs: buildDefaultTrainingPairs,
    CartridgeDeck: CartridgeDeck
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynCartridges = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
