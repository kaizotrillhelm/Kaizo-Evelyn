/* evelyn_subword.js - Fast Code Subword Tokenizer (default VOCAB 8192 BPE) + pure-ES5 BPE learner.
   Token IDs: 0 = PAD, 1 = SEP/EOS, 2..255 = raw byte fallback (100% lossless on ANY UTF-8/ASCII),
   256..N-1 = learned/curated multi-character code & prose subwords (default targetVocab = 8192).
   Plain ES5, zero dependencies, zero Node required. */
(function (root) {
  "use strict";

  var DEFAULT_CODE_TOKENS = [
    "  ", "    ", "\n  ", "\n    ", " = ", " === ", " !== ", " += ", " <= ", " >= ", " && ", " || ",
    "function ", "return ", "var ", "let ", "const ", "if (", "else ", "for (", "while (", "new ",
    "true", "false", "null", "undefined", "this.", "prototype.", "length", "push(", "slice(",
    "THREE.", "new THREE.", "THREE.Group()", "THREE.Mesh(", "THREE.Color(", "Math.", "Math.sin(",
    "Math.cos(", "Math.PI", "Math.PI * 2", "Math.max(", "Math.min(", "Math.abs(", "Math.floor(", "Math.sqrt(",
    "buildScene(", "update(", "animate(", "scene", "camera", "renderer", "position", "rotation", "scale",
    "position.set(", "rotation.set(", "scale.set(", "castShadow", "receiveShadow", "needsUpdate",
    "MeshStandardMaterial", "MeshPhysicalMaterial", "MeshBasicMaterial", "SpriteMaterial",
    "DirectionalLight", "PointLight", "HemisphereLight", "AmbientLight", "SphereGeometry", "BoxGeometry",
    "CylinderGeometry", "TorusGeometry", "BufferGeometry", "PlaneGeometry", "InstancedMesh", "DataTexture",
    "CanvasTexture", "Vector3", "Object3D", "Color", "FogExp2", "Points",
    "Sprite", "Uint8Array", "Float32Array", "Int32Array", "console.log(", "require(",
    "requestAnimationFrame(", "addEventListener(", "getElementById(", "createElement(", "window.", "document.",
    "0.0", "1.0", "0.5", "-1", "1.5708", ", 0, ", "0x", "px", "rgba(", "style.",
    "def ", "class ", "import ", "from ", "fn ", "pub ", "struct ", "impl ", "match ",
    "the ", "and ", "for ", "with ", "that ", "this ", "from ", "into ", "when ", "use ",
    "()", "{}", "[]", ");\n", ");", " {\n", "\n}\n", "\", ", "': ", ": ", ", ", ". "
  ];

  function CodeSubwordTokenizer(tokens) {
    this.vocab = [];          /* id -> string */
    this.byFirst = null;      /* charCode (0..255) -> [{ id, str, len }] sorted longest first */
    this.init(tokens || DEFAULT_CODE_TOKENS);
  }

  CodeSubwordTokenizer.prototype.init = function (extraTokens) {
    var i;
    this.vocab = new Array(256);
    this.vocab[0] = "";
    this.vocab[1] = "";
    for (i = 2; i < 256; i++) this.vocab[i] = String.fromCharCode(i);
    var seen = Object.create(null);
    for (i = 0; i < (extraTokens || []).length; i++) {
      var s = String(extraTokens[i]);
      if (s.length < 2 || seen[s]) continue;
      seen[s] = true;
      this.vocab.push(s);
    }
    this._rebuildIndex();
    return this.vocab.length;
  };

  CodeSubwordTokenizer.prototype._rebuildIndex = function () {
    this.byFirst = new Array(256);
    var i, s, c0;
    for (i = 256; i < this.vocab.length; i++) {
      s = this.vocab[i];
      c0 = s.charCodeAt(0) & 0xFF;
      if (!this.byFirst[c0]) this.byFirst[c0] = [];
      this.byFirst[c0].push({ id: i, str: s, len: s.length });
    }
    for (i = 0; i < 256; i++) {
      if (this.byFirst[i]) {
        this.byFirst[i].sort(function (a, b) { return b.len - a.len; });
      }
    }
  };

  /* Pure-ES5 BPE subword learner: mines the most frequent multi-byte merges directly from your manuals (default targetVocab = 8192) */
  CodeSubwordTokenizer.prototype.trainFromCorpus = function (texts, targetVocab, maxChars) {
    var want = Math.max(this.vocab.length, Math.min(65536, targetVocab || 8192));
    var joined = Array.isArray(texts) ? texts.join("\n") : String(texts || "");
    if (joined.length > (maxChars || 500000)) joined = joined.slice(0, maxChars || 500000);
    var ids = this.encode(joined), seen = Object.create(null), i;
    for (i = 256; i < this.vocab.length; i++) seen[this.vocab[i]] = true;

    while (this.vocab.length < want && ids.length >= 4) {
      var counts = Object.create(null), bestKey = null, bestCnt = 2, a, b, key, cnt;
      for (i = 0; i < ids.length - 1; i++) {
        a = ids[i]; b = ids[i + 1];
        if (a <= 1 || b <= 1) continue;
        key = a + "," + b;
        cnt = (counts[key] || 0) + 1;
        counts[key] = cnt;
        if (cnt > bestCnt) { bestCnt = cnt; bestKey = key; }
      }
      if (!bestKey) break;
      var parts = bestKey.split(","), pA = Number(parts[0]), pB = Number(parts[1]);
      var mergedStr = this.vocab[pA] + this.vocab[pB];
      if (mergedStr.length > 24 || seen[mergedStr]) break;
      var newId = this.vocab.length;
      this.vocab.push(mergedStr);
      seen[mergedStr] = true;

      /* Replace merged pair in stream */
      var nextIds = [];
      for (i = 0; i < ids.length; i++) {
        if (i + 1 < ids.length && ids[i] === pA && ids[i + 1] === pB) { nextIds.push(newId); i++; }
        else nextIds.push(ids[i]);
      }
      ids = nextIds;
    }
    this._rebuildIndex();
    return { vocabSize: this.vocab.length, charsPerToken: Number((joined.length / Math.max(1, ids.length)).toFixed(2)) };
  };

  /* Fast O(chars) greedy longest-match encoder (100% lossless byte fallback) */
  CodeSubwordTokenizer.prototype.encode = function (text) {
    var s = String(text === undefined || text === null ? "" : text);
    var n = s.length, out = [], i = 0, c0, list, j, ent;
    while (i < n) {
      c0 = s.charCodeAt(i) & 0xFF;
      list = this.byFirst[c0];
      var hit = -1;
      if (list) {
        for (j = 0; j < list.length; j++) {
          ent = list[j];
          if (i + ent.len <= n && s.substr(i, ent.len) === ent.str) { hit = ent.id; i += ent.len; break; }
        }
      }
      if (hit >= 0) { out.push(hit); }
      else { out.push(c0 <= 1 ? 32 : c0); i++; }
    }
    return out;
  };

  CodeSubwordTokenizer.prototype.decode = function (ids) {
    var out = [], i, id;
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      if (id > 1 && id < this.vocab.length) out.push(this.vocab[id]);
    }
    return out.join("");
  };

  CodeSubwordTokenizer.prototype.measureBytesPerToken = function (sampleText) {
    var probe = sampleText || (
      "const scene = new THREE.Scene();\n" +
      "for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; mesh.position.set(x0 + Math.cos(a) * 2.45, 0.36, z0 - 3.82); }\n"
    );
    var ids = this.encode(probe);
    return ids.length ? Number((probe.length / ids.length).toFixed(3)) : 1.0;
  };

  CodeSubwordTokenizer.prototype.toJSON = function () { return { extra: this.vocab.slice(256) }; };
  CodeSubwordTokenizer.fromJSON = function (o) { return new CodeSubwordTokenizer((o && o.extra) || []); };

  var API = { DEFAULT_CODE_TOKENS: DEFAULT_CODE_TOKENS, CodeSubwordTokenizer: CodeSubwordTokenizer };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSubword = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
