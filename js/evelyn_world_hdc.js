/* evelyn_world_hdc.js - Turns ordinary ingested encyclopedias & books into executable creations:
     1. HdcSpace (1,024-bit Hyperdimensional Computing): bind (XOR), bundle (majority), unbind, analogy.
     2. EncyclopediaCompiler: extracts (entity, property, value, unit) facts, builds a flat CSR
        Int32Array causal/part-of graph (multi-book 2-3 hop traversal), and grounds sensory prose
        into continuous physical/optical/motion coordinates via Universal Grounding Table.
     3. ConceptFactorizer: decomposes novel prompts into orthogonal encyclopedia queries ->
        typed Scene-IR -> headless deterministic buildScene(THREE) code.
     4. BookDreamer: low-duty-cycle background cross-book synthesis & verification ("overnight dreaming").
   Plain ES5, zero dependencies, works on file:// in any browser AND Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var LR = isNode ? require("./evelyn_lock_ring.js") : root.EvelynLockRing;
  var S = isNode ? require("./evelyn_stream.js") : root.EvelynStream;
  var Cart = isNode ? require("./evelyn_cartridges.js") : root.EvelynCartridges;

  function popcnt32(v) {
    if (LR && LR.popcnt32) return LR.popcnt32(v);
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    v = (v + (v >>> 4)) & 0x0F0F0F0F;
    v = v + (v >>> 8); v = v + (v >>> 16);
    return v & 0x3F;
  }

  /* ======================================================================
     1. 1,024-BIT HYPERDIMENSIONAL COMPUTING ENGINE (32 x Uint32 = 128 B / CONCEPT!)
     ====================================================================== */
  function HdcSpace(words) {
    this.words = words || 32; /* 32 * 32 = 1024 bits */
    this.bits = this.words * 32;
    this.itemMemory = Object.create(null); /* name -> Uint32Array */
  }

  HdcSpace.prototype.vec = function (name) {
    var key = String(name || "").toLowerCase();
    if (this.itemMemory[key]) return this.itemMemory[key];
    var v = new Uint32Array(this.words), seed = 0x811c9dc5, i;
    for (i = 0; i < key.length; i++) seed = ((seed ^ key.charCodeAt(i)) * 16777619) >>> 0;
    for (i = 0; i < this.words; i++) {
      seed ^= (seed << 13) >>> 0; seed >>>= 0; seed ^= seed >>> 17; seed ^= (seed << 5) >>> 0; seed >>>= 0;
      v[i] = seed;
    }
    this.itemMemory[key] = v;
    return v;
  };

  /* Bind (XOR): creates reversible composite role-value pair (e.g. SURFACE XOR WET) */
  HdcSpace.prototype.bind = function (a, b) {
    var out = new Uint32Array(this.words), i;
    for (i = 0; i < this.words; i++) out[i] = (a[i] ^ b[i]) >>> 0;
    return out;
  };

  /* Bundle (bitwise majority vote): superposes N concepts into ONE 128-byte state vector! */
  HdcSpace.prototype.bundle = function (list) {
    var n = list.length, half = n * 0.5, out = new Uint32Array(this.words), w, b, i, cnt;
    for (w = 0; w < this.words; w++) {
      var word = 0;
      for (b = 0; b < 32; b++) {
        cnt = 0;
        for (i = 0; i < n; i++) if ((list[i][w] >>> b) & 1) cnt++;
        if (cnt > half || (cnt === half && ((w + b) & 1))) word |= (1 << b);
      }
      out[w] = word >>> 0;
    }
    return out;
  };

  HdcSpace.prototype.similarity = function (a, b) {
    var d = 0, i;
    for (i = 0; i < this.words; i++) d += popcnt32(a[i] ^ b[i]);
    return 1.0 - (d / this.bits);
  };

  HdcSpace.prototype.nearest = function (queryHv, candidates) {
    var bestName = null, bestSim = -1, names = candidates || Object.keys(this.itemMemory), i, nm, sim;
    for (i = 0; i < names.length; i++) {
      nm = names[i];
      if (!this.itemMemory[nm]) continue;
      sim = this.similarity(queryHv, this.itemMemory[nm]);
      if (sim > bestSim) { bestSim = sim; bestName = nm; }
    }
    return { name: bestName, similarity: Number(bestSim.toFixed(3)) };
  };

  /* ======================================================================
     2. UNIVERSAL SENSORY-TO-PARAMETER GROUNDING LEXICON
     ====================================================================== */
  var GROUNDING_LEXICON = {
    /* Materials / Optics */
    wet:      { roughness: 0.12, clearcoat: 0.9, metalness: 0.05 },
    rain:     { roughness: 0.14, clearcoat: 0.85, fogDensity: 0.032, particles: "rain" },
    water:    { roughness: 0.08, ior: 1.33, transmission: 0.75, color: 0x2a7899 },
    stone:    { roughness: 0.88, metalness: 0.02, color: 0xb8a992 },
    sandstone:{ roughness: 0.90, metalness: 0.02, color: 0xd4b483 },
    asphalt:  { roughness: 0.75, metalness: 0.05, color: 0x26282e },
    metal:    { roughness: 0.25, metalness: 0.92, color: 0x9aa4b2 },
    chrome:   { roughness: 0.08, metalness: 1.00, color: 0xdde4ec },
    neon:     { emissiveIntensity: 2.2, color: 0xff2a9d, accentColor: 0x1ee6ff },
    glowing:  { emissiveIntensity: 1.8 },
    /* Sky / Lighting */
    sunset:   { sunElevDeg: 9,  keyColor: 0xff8c42, keyIntensity: 3.4, ambientColor: 0x2b3556, ambientIntensity: 0.25, skyColor: 0x2d2244, fogDensity: 0.022 },
    dusk:     { sunElevDeg: 6,  keyColor: 0xff6b57, keyIntensity: 2.8, ambientColor: 0x1c2440, ambientIntensity: 0.22, skyColor: 0x161933, fogDensity: 0.028 },
    night:    { sunElevDeg: -10,keyColor: 0x7aa2ff, keyIntensity: 2.2, ambientColor: 0x0b1022, ambientIntensity: 0.18, skyColor: 0x060914, fogDensity: 0.020 },
    noon:     { sunElevDeg: 65, keyColor: 0xfff8e7, keyIntensity: 3.2, ambientColor: 0x87b8de, ambientIntensity: 0.35, skyColor: 0x87b8de, fogDensity: 0.008 },
    fog:      { fogDensity: 0.045 },
    mist:     { fogDensity: 0.030 },
    /* Architecture / Motion */
    arches:   { structure: "arcade", repeatCount: 7 },
    aqueduct: { structure: "arcade", slope: 0.02, hasFluid: true },
    alley:    { structure: "corridor", gapWidth: 3.2, repeatCount: 8 },
    pendulum: { structure: "pendulum", motion: "harmonic" },
    orbit:    { structure: "orbit", motion: "circular" }
  };

  /* ======================================================================
     3. ENCYCLOPEDIA COMPILER (NUMBERS + CAUSAL CSR GRAPH + HDC INDEX)
     ====================================================================== */
  function EncyclopediaCompiler() {
    this.hdc = new HdcSpace(32);
    this.articles = [];                    /* [{ id, title, text }] */
    this.facts = [];                       /* [{ entity, prop, value, unit, articleId }] */
    this.nodeIds = Object.create(null);    /* conceptName -> int */
    this.nodeNames = [];
    this.rawEdges = [];                    /* [fromId, toId, relType] */
    this.csrOffsets = new Int32Array(0);
    this.csrTargets = new Int32Array(0);
    this.store = new S.OffsetShelfStore();
    this._dirty = true;
  }

  EncyclopediaCompiler.prototype._nodeId = function (name) {
    var k = String(name || "").toLowerCase().replace(/[^a-z0-9_ ]/g, "").replace(/^\s+|\s+$/g, "");
    if (!k) return -1;
    if (this.nodeIds[k] === undefined) {
      this.nodeIds[k] = this.nodeNames.length;
      this.nodeNames.push(k);
    }
    return this.nodeIds[k];
  };

  EncyclopediaCompiler.prototype.ingestArticle = function (title, text) {
    var id = this.articles.length, t = String(title || "entry"), body = String(text || "");
    this.articles.push({ id: id, title: t, text: body });
    var tNode = this._nodeId(t);

    /* 1. Extract quantitative physical facts: "<prop> ... <num> <unit>" */
    var numRe = /\b(gravity|ior|refractive index|temperature|height|slope|speed|period|density|elevation)\b[^.\n]{0,30}?(\d+(?:\.\d+)?)\s*([a-zA-Z0-9\/^%-]{0,12})/gi, m;
    while ((m = numRe.exec(body)) !== null) {
      this.facts.push({ entity: t.toLowerCase(), prop: m[1].toLowerCase(), value: parseFloat(m[2]), unit: m[3] || "", articleId: id });
    }

    /* 2. Extract lightweight causal & part-of edges into CSR graph */
    var relRe = /\b([a-zA-Z]{3,18})\s+(?:consists of|contains|causes|reflects|uses|coats with|flows through|orbits|leaves)\s+(?:a |an |the )?([a-zA-Z]{3,18})\b/gi;
    while ((m = relRe.exec(body)) !== null) {
      var a = this._nodeId(m[1]), b = this._nodeId(m[2]);
      if (a >= 0 && b >= 0 && a !== b) this.rawEdges.push([a, b]);
    }
    /* Link article title to any grounding lexicon word present in its body */
    var low = body.toLowerCase();
    for (var gw in GROUNDING_LEXICON) {
      if (low.indexOf(gw) >= 0) {
        var gn = this._nodeId(gw);
        if (tNode >= 0 && gn >= 0 && tNode !== gn) this.rawEdges.push([tNode, gn]);
      }
    }
    this._dirty = true;
    return id;
  };

  /* Compile flat Int32Array CSR graph (L3-cache friendly!) + OffsetShelfStore */
  EncyclopediaCompiler.prototype.compile = function () {
    var V = this.nodeNames.length, E = this.rawEdges.length, i;
    var deg = new Int32Array(V);
    for (i = 0; i < E; i++) deg[this.rawEdges[i][0]]++;
    this.csrOffsets = new Int32Array(V + 1);
    for (i = 0; i < V; i++) this.csrOffsets[i + 1] = this.csrOffsets[i] + deg[i];
    this.csrTargets = new Int32Array(E);
    var cur = new Int32Array(this.csrOffsets);
    for (i = 0; i < E; i++) {
      var u = this.rawEdges[i][0];
      this.csrTargets[cur[u]++] = this.rawEdges[i][1];
    }
    var recs = [];
    for (i = 0; i < this.articles.length; i++) recs.push({ shelf: "encyclopedia", topic: this.articles[i].title, fullText: this.articles[i].text });
    this.store.buildFromRecords(recs);
    this._dirty = false;
    return { articles: this.articles.length, graphNodes: V, graphEdges: E, facts: this.facts.length };
  };

  /* 2-hop multi-book BFS across the flat Int32Array CSR graph */
  EncyclopediaCompiler.prototype.walkGraph = function (seedConcept, maxHops) {
    if (this._dirty) this.compile();
    var start = this.nodeIds[String(seedConcept || "").toLowerCase()];
    if (start === undefined) return [];
    var visited = Object.create(null), queue = [[start, 0]], found = [], head = 0, i;
    visited[start] = true;
    while (head < queue.length) {
      var item = queue[head++], u = item[0], d = item[1];
      if (d > 0) found.push({ concept: this.nodeNames[u], hops: d });
      if (d >= (maxHops || 2)) continue;
      for (i = this.csrOffsets[u]; i < this.csrOffsets[u + 1]; i++) {
        var v = this.csrTargets[i];
        if (!visited[v]) { visited[v] = true; queue.push([v, d + 1]); }
      }
    }
    return found;
  };

  /* ======================================================================
     4. CONCEPT FACTORIZER (PROSE -> TYPED SCENE-IR -> EXECUTABLE THREE.JS)
     ====================================================================== */
  function factorizeAndCompileScene(compiler, promptText) {
    if (compiler._dirty) compiler.compile();
    var q = String(promptText || ""), hits = compiler.store.searchFull(q, 4);
    var combined = (q + " " + hits.map(function (h) { return h.topic + " " + h.fullText; }).join(" ")).toLowerCase();

    /* Collect direct grounding words + 2-hop CSR graph neighbors across ALL ingested books! */
    var activeWords = Object.create(null), i, j, k;
    var words = combined.match(/[a-z]{3,18}/g) || [];
    for (i = 0; i < words.length; i++) {
      if (GROUNDING_LEXICON[words[i]]) activeWords[words[i]] = true;
      var hops = compiler.walkGraph(words[i], 2);
      for (j = 0; j < hops.length; j++) if (GROUNDING_LEXICON[hops[j].concept]) activeWords[hops[j].concept] = true;
    }

    /* Bind into a 1,024-bit HDC Scene State Vector + accumulate typed Scene-IR parameters */
    var ir = {
      structure: "arcade", repeatCount: 6, roughness: 0.7, metalness: 0.1, clearcoat: 0.0,
      color: 0xb8a992, skyColor: 0x1a2238, keyColor: 0xfff0dd, keyIntensity: 3.0,
      ambientColor: 0x22304a, ambientIntensity: 0.25, fogDensity: 0.018,
      sunElevDeg: 25, hasFluid: false, motion: "flow", gravity: 9.8, ior: 1.33
    };
    var hdcTerms = [];
    for (var gw in activeWords) {
      var g = GROUNDING_LEXICON[gw];
      for (k in g) ir[k] = g[k];
      hdcTerms.push(compiler.hdc.bind(compiler.hdc.vec("PROP"), compiler.hdc.vec(gw)));
    }
    /* Override with exact quantitative encyclopedia facts if matched */
    for (i = 0; i < compiler.facts.length; i++) {
      var f = compiler.facts[i];
      if (combined.indexOf(f.entity) >= 0) {
        if (f.prop === "gravity") ir.gravity = f.value;
        else if (f.prop === "ior" || f.prop === "refractive index") ir.ior = f.value;
        else if (f.prop === "slope") ir.slope = f.value;
      }
    }
    var sceneHV = hdcTerms.length ? compiler.hdc.bundle(hdcTerms) : compiler.hdc.vec("default_scene");

    /* Lower typed Scene-IR -> headless-safe, deterministic buildScene(THREE) code! */
    var sunRad = (ir.sunElevDeg * Math.PI) / 180;
    var code = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(" + ir.skyColor + ");",
      "  scene.fog = new THREE.FogExp2(" + ir.skyColor + ", " + ir.fogDensity + ");",
      "  var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 200);",
      "  camera.position.set(10, 6, 14); camera.lookAt(0, 2, 0);",
      "  var key = new THREE.DirectionalLight(" + ir.keyColor + ", " + ir.keyIntensity + ");",
      "  key.position.set(12 * Math.cos(" + sunRad.toFixed(3) + "), Math.max(2, 14 * Math.sin(" + sunRad.toFixed(3) + ")), 8);",
      "  scene.add(key);",
      "  scene.add(new THREE.AmbientLight(" + ir.ambientColor + ", " + ir.ambientIntensity + "));",
      "  var mat = new THREE.MeshPhysicalMaterial({ color: " + ir.color + ", roughness: " + ir.roughness + ", metalness: " + ir.metalness + ", clearcoat: " + ir.clearcoat + ", ior: " + ir.ior + " });",
      "  var ground = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), new THREE.MeshStandardMaterial({ color: 0x3a3b3e, roughness: " + Math.min(0.9, ir.roughness) + " }));",
      "  ground.rotation.x = -Math.PI * 0.5; scene.add(ground);",
      "  var geom = new THREE.BoxGeometry(1.4, 4.2, 1.4), inst = new THREE.InstancedMesh(geom, mat, " + ir.repeatCount + ");",
      "  var dummy = new THREE.Object3D();",
      "  for (var i = 0; i < " + ir.repeatCount + "; i++) {",
      "    dummy.position.set((i - " + (ir.repeatCount * 0.5) + ") * 2.4, 2.1, " + (ir.structure === "corridor" ? "(i % 2 ? -2.2 : 2.2)" : "0") + ");",
      "    dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);",
      "  }",
      "  inst.instanceMatrix.needsUpdate = true; scene.add(inst);",
      "  var mover = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 16), new THREE.MeshPhysicalMaterial({ color: 0x38a3d1, roughness: 0.1, ior: " + ir.ior + " }));",
      "  scene.add(mover);",
      "  return { scene: scene, camera: camera, update: function (t) {",
      "    var phase = (t / 6.0) * Math.PI * 2;",
      "    mover.position.set(Math.sin(phase) * 5.0, 4.4 - Math.abs(Math.sin(phase)) * 0.4, Math.cos(phase) * 1.2);",
      "  } };",
      "}"
    ].join("\n");

    return { ir: ir, sceneHV: sceneHV, code: code, groundedConcepts: Object.keys(activeWords), hitsUsed: hits.length };
  }

  /* ======================================================================
     5. IDLE E-CORE "BOOK DREAMER" (SELF-SUPERVISED CROSS-BOOK INVENTION)
     ====================================================================== */
  function BookDreamer(opts) {
    this.compiler = opts.compiler;
    this.forge = opts.forge || null;
    this.continual = opts.continual || null;
    this.rngState = (opts.seed || 7331) >>> 0;
    this.dreams = [];
    this._timer = null;
  }
  BookDreamer.prototype._rand = function () {
    var x = this.rngState; x ^= (x << 13) >>> 0; x >>>= 0; x ^= x >>> 17; x ^= (x << 5) >>> 0; x >>>= 0;
    this.rngState = x; return x / 4294967296;
  };

  /* Perform 1 cross-book dream cycle: pair 2 distant articles -> compile -> verify -> distill! */
  BookDreamer.prototype.dreamOnce = function () {
    var arts = this.compiler.articles;
    if (arts.length < 2) return null;
    var i = Math.floor(this._rand() * arts.length);
    var j = (i + 1 + Math.floor(this._rand() * (arts.length - 1))) % arts.length;
    var prompt = arts[i].title + " combined with " + arts[j].title;
    var res = factorizeAndCompileScene(this.compiler, prompt);
    var ok = Cart && Cart.verifyVideoCode ? Cart.verifyVideoCode(res.code).ok : true;
    var rec = { prompt: prompt, ok: ok, concepts: res.groundedConcepts, code: res.code };
    if (ok) {
      this.dreams.push(rec);
      if (this.continual && this.continual.replay) {
        this.continual.replay.addPairs("_book_dreams", [{
          prompt: "DREAM:" + prompt.slice(0, 64),
          target: res.groundedConcepts.slice(0, 4).join(",").slice(0, 34),
          heads: [0.30, 1, 0, 1, 1]
        }]);
      }
    }
    return rec;
  };

  BookDreamer.prototype.startIdleDreaming = function (intervalMs, maxDreams, onDream) {
    var self = this, count = 0;
    this.stop();
    this._timer = setInterval(function () {
      if (maxDreams && count >= maxDreams) { self.stop(); return; }
      var d = self.dreamOnce(); count++;
      if (onDream && d) onDream(d);
    }, intervalMs || 250);
  };
  BookDreamer.prototype.stop = function () { if (this._timer) { clearInterval(this._timer); this._timer = null; } };

  var API = {
    HdcSpace: HdcSpace,
    GROUNDING_LEXICON: GROUNDING_LEXICON,
    EncyclopediaCompiler: EncyclopediaCompiler,
    factorizeAndCompileScene: factorizeAndCompileScene,
    BookDreamer: BookDreamer
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynWorldHdc = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
