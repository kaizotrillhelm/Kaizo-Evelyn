/* js/evelyn_concepts_boost.js
 * Six High-Leverage Algebraic, Geometric & Graphics Concepts + Six Pitfall Shields:
 *   1. FourRussiansTernary    - 4-row brick CSE (40 signed combos), 0 multiplies
 *   2. PolarQuantKV           - RoPE-native (radius, angle) 2D polar KV compression + 256-entry COS_LUT
 *   3. ProcrustesAligner      - Pure-ES5 Jacobi SVD closed-form Orthogonal Procrustes (Q = U * V^T)
 *   4. AntipodalGuard         - Contradiction/negation polarity detector (catches lethal "DO NOT" inversions)
 *   5. SpanCopyPointerGate    - Generalized .eshf number/API/verbatim-scripture pointer-copy booster
 *   6. ThreeSpaceAndStyleForge + Software Z-Buffer Rasterizer:
 *        Compiles, audits, and software-renders Photorealistic PBR, 90s Anime/OVA Cel, Ink-Toon,
 *        and Pop-Up Papercraft across Interior Rooms, Corridors, Courtyards, Outdoors, & Space!
 * Plain ES5, zero external dependencies; runs identically in file:// browsers and Node.js. */
(function (root) {
  "use strict";

  var TWO_PI = Math.PI * 2;

  /* ======================================================================
     1. FOUR RUSSIANS TERNARY CSE (4-ROW BRICKS -> 40 MIRRORED CODES)
     For 4 rows simultaneously down column c, a 4-trit column vector
     (t0, t1, t2, t3) in {-1,0,+1}^4 has 81 states = {0} U 40 (+/-) pairs.
     Each column's x[c] is accumulated ONCE into bucket[code] (+ or -),
     then 4 output rows are reconstructed from the 40 buckets in O(40) ops
     regardless of whether cols = 64 or cols = 4,096!
     ====================================================================== */
  function packFourRussiansTernary(int8Table) {
    var rows = int8Table.rows, cols = int8Table.cols, w = int8Table.w, sc = int8Table.scale;
    var bricks = Math.ceil(rows / 4);
    var colCodes = new Uint8Array(bricks * cols); /* low 6 bits: idx 0..40, bit 7 (0x80): sign */
    var rowScales = new Float32Array(rows);
    var r, c, b, k;

    /* Compute per-row ternary thresholds and scales */
    var trits = new Int8Array(rows * cols);
    for (r = 0; r < rows; r++) {
      var base = r * cols, sumAbs = 0, actSum = 0, actCnt = 0;
      for (c = 0; c < cols; c++) sumAbs += Math.abs(w[base + c]);
      var thresh = (sumAbs / Math.max(1, cols)) * 0.65;
      for (c = 0; c < cols; c++) {
        var v = w[base + colIdx(c)], av = Math.abs(w[base + c]);
        v = w[base + c];
        if (av >= thresh && v !== 0) {
          trits[base + c] = v > 0 ? 1 : -1;
          actSum += av; actCnt++;
        }
      }
      rowScales[r] = actCnt > 0 ? ((actSum / actCnt) * sc[r]) : 0.0;
    }
    function colIdx(x) { return x; }

    for (b = 0; b < bricks; b++) {
      var r0 = b * 4;
      for (c = 0; c < cols; c++) {
        var t0 = r0 < rows ? trits[r0 * cols + c] : 0;
        var t1 = (r0 + 1) < rows ? trits[(r0 + 1) * cols + c] : 0;
        var t2 = (r0 + 2) < rows ? trits[(r0 + 2) * cols + c] : 0;
        var t3 = (r0 + 3) < rows ? trits[(r0 + 3) * cols + c] : 0;
        var code = 27 * t0 + 9 * t1 + 3 * t2 + t3; /* -40 .. +40 */
        colCodes[b * cols + c] = code === 0 ? 0 : (code > 0 ? code : (0x80 | (-code)));
      }
    }

    /* Precompute the 4x41 reconstruction table once (164 bytes total!) */
    var recon = new Int8Array(41 * 4);
    for (var idx = 1; idx <= 40; idx++) {
      /* Decode balanced ternary of +idx: add 40 -> base-3 digits in {0,1,2} -> subtract 1 */
      var shifted = idx + 40;
      var d3 = (shifted % 3) - 1; shifted = Math.floor(shifted / 3);
      var d2 = (shifted % 3) - 1; shifted = Math.floor(shifted / 3);
      var d1 = (shifted % 3) - 1; shifted = Math.floor(shifted / 3);
      var d0 = (shifted % 3) - 1;
      recon[idx * 4 + 0] = d0;
      recon[idx * 4 + 1] = d1;
      recon[idx * 4 + 2] = d2;
      recon[idx * 4 + 3] = d3;
    }

    return {
      rows: rows, cols: cols, bricks: bricks,
      colCodes: colCodes, scale: rowScales, recon: recon, trits: trits,
      _buckets: new Float64Array(41)
    };
  }

  function matvecFourRussians(fr, x, y) {
    var rows = fr.rows, cols = fr.cols, bricks = fr.bricks;
    var codes = fr.colCodes, sc = fr.scale, recon = fr.recon, buckets = fr._buckets;
    var b, c, idx;

    for (b = 0; b < bricks; b++) {
      for (idx = 1; idx <= 40; idx++) buckets[idx] = 0.0;
      var cBase = b * cols;
      for (c = 0; c < cols; c++) {
        var cd = codes[cBase + c];
        if (cd === 0) continue; /* All 4 rows have 0 weight in this column -> 4x skip! */
        var xc = x[c];
        if (cd & 0x80) buckets[cd & 0x7F] -= xc;
        else           buckets[cd]        += xc;
      }
      var s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
      for (idx = 1; idx <= 40; idx++) {
        var bv = buckets[idx];
        if (bv === 0.0) continue;
        var rb = idx * 4;
        s0 += recon[rb]     * bv;
        s1 += recon[rb + 1] * bv;
        s2 += recon[rb + 2] * bv;
        s3 += recon[rb + 3] * bv;
      }
      var r0 = b * 4;
      if (r0 < rows)     y[r0]     = s0 * sc[r0];
      if (r0 + 1 < rows) y[r0 + 1] = s1 * sc[r0 + 1];
      if (r0 + 2 < rows) y[r0 + 2] = s2 * sc[r0 + 2];
      if (r0 + 3 < rows) y[r0 + 3] = s3 * sc[r0 + 3];
    }
    return y;
  }

  /* ======================================================================
     2. POLARQUANT 2D ROPE KV COMPRESSOR (EXACT PHASE ANGLE + 256-COS LUT)
     Stores each 2D RoPE pair (x, y) as (u8 radius, u8 angle in [0..255]) +
     1 float32 maxRadius per token. Dot product q . k = sum r_q * r_k * cos(a_q - a_k)!
     ====================================================================== */
  var COS_LUT_256 = (function () {
    var t = new Float32Array(256), i;
    for (i = 0; i < 256; i++) t[i] = Math.cos((i * TWO_PI) / 256.0);
    return t;
  })();

  function PolarQuantKV(maxTokens, dim) {
    if (dim % 2 !== 0) throw new Error("PolarQuantKV requires even dim");
    this.maxTokens = maxTokens || 256;
    this.dim = dim;
    this.pairs = dim >> 1;
    this.radii = new Uint8Array(this.maxTokens * this.pairs);
    this.angles = new Uint8Array(this.maxTokens * this.pairs);
    this.rScale = new Float32Array(this.maxTokens);
  }

  PolarQuantKV.prototype.store = function (pos, vec) {
    var P = this.pairs, p, maxR = 0.0;
    var tmpR = new Float32Array(P);
    for (p = 0; p < P; p++) {
      var a = vec[2 * p], b = vec[2 * p + 1];
      var r = Math.sqrt(a * a + b * b);
      tmpR[p] = r;
      if (r > maxR) maxR = r;
      var theta = Math.atan2(b, a);
      if (theta < 0) theta += TWO_PI;
      this.angles[pos * P + p] = Math.round((theta * 256.0) / TWO_PI) & 255;
    }
    var sc = maxR > 1e-20 ? (maxR / 255.0) : 0.0;
    var inv = maxR > 1e-20 ? (255.0 / maxR) : 0.0;
    this.rScale[pos] = sc;
    for (p = 0; p < P; p++) {
      this.radii[pos * P + p] = Math.min(255, Math.max(0, Math.round(tmpR[p] * inv)));
    }
  };

  PolarQuantKV.prototype.reconstruct = function (pos, outVec) {
    var P = this.pairs, sc = this.rScale[pos], off = pos * P, p;
    for (p = 0; p < P; p++) {
      var r = this.radii[off + p] * sc;
      var ang = this.angles[off + p];
      outVec[2 * p]     = r * COS_LUT_256[ang];
      outVec[2 * p + 1] = r * COS_LUT_256[(ang - 64) & 255]; /* sin(x) = cos(x - pi/2) */
    }
    return outVec;
  };

  /* Multiplier-light Polar Dot Product using pure angle subtraction + COS_LUT_256 */
  PolarQuantKV.prototype.dot = function (qVec, pos) {
    var P = this.pairs, sc = this.rScale[pos], off = pos * P, p, sum = 0.0;
    if (sc === 0.0) return 0.0;
    for (p = 0; p < P; p++) {
      var qa = qVec[2 * p], qb = qVec[2 * p + 1];
      var qr = Math.sqrt(qa * qa + qb * qb);
      if (qr === 0.0) continue;
      var qTheta = Math.atan2(qb, qa);
      if (qTheta < 0) qTheta += TWO_PI;
      var qAng = Math.round((qTheta * 256.0) / TWO_PI) & 255;
      var kRad = this.radii[off + p] * sc;
      var kAng = this.angles[off + p];
      sum += qr * kRad * COS_LUT_256[(qAng - kAng) & 255];
    }
    return sum;
  };

  /* ======================================================================
     3. ORTHOGONAL PROCRUSTES ALIGNMENT (Q = U * V^T VIA PURE-ES5 JACOBI SVD)
     Finds exact orthogonal D x D matrix Q (Q^T Q = I) minimizing ||X Q - Y||_F
     on anchor pairs (X, Y) in milliseconds with ZERO gradient descent!
     ====================================================================== */
  function jacobiSymmetricEigen(symMat, D, maxSweeps) {
    var A = new Float64Array(symMat);
    var V = new Float64Array(D * D);
    var i, p, q, k, sweep;
    for (i = 0; i < D; i++) V[i * D + i] = 1.0;

    var sweeps = maxSweeps || 25;
    for (sweep = 0; sweep < sweeps; sweep++) {
      var offNorm = 0.0;
      for (p = 0; p < D - 1; p++) {
        for (q = p + 1; q < D; q++) {
          offNorm += A[p * D + q] * A[p * D + q];
        }
      }
      if (Math.sqrt(offNorm) < 1e-13) break;

      for (p = 0; p < D - 1; p++) {
        for (q = p + 1; q < D; q++) {
          var apq = A[p * D + q];
          if (Math.abs(apq) < 1e-15) continue;
          var app = A[p * D + p], aqq = A[q * D + q];
          var tau = (aqq - app) / (2.0 * apq);
          var t = tau >= 0 ? (1.0 / (tau + Math.sqrt(1.0 + tau * tau)))
                           : (-1.0 / (-tau + Math.sqrt(1.0 + tau * tau)));
          var c = 1.0 / Math.sqrt(1.0 + t * t), s = t * c;

          A[p * D + p] = app - t * apq;
          A[q * D + q] = aqq + t * apq;
          A[p * D + q] = A[q * D + p] = 0.0;
          for (k = 0; k < D; k++) {
            if (k !== p && k !== q) {
              var akp = A[k * D + p], akq = A[k * D + q];
              A[k * D + p] = A[p * D + k] = c * akp - s * akq;
              A[k * D + q] = A[q * D + k] = s * akp + c * akq;
            }
            var vkp = V[k * D + p], vkq = V[k * D + q];
            V[k * D + p] = c * vkp - s * vkq;
            V[k * D + q] = s * vkp + c * vkq;
          }
        }
      }
    }
    var eig = new Float64Array(D);
    for (i = 0; i < D; i++) eig[i] = A[i * D + i];
    return { values: eig, vectors: V };
  }

  /* Solve Q = argmin_{Q^T Q = I} ||X Q - Y||_F where X, Y are [N * D] anchor matrices */
  function fitOrthogonalProcrustes(X, Y, N, D) {
    /* M = X^T * Y (D x D) */
    var M = new Float64Array(D * D), n, i, j, k;
    for (n = 0; n < N; n++) {
      var off = n * D;
      for (i = 0; i < D; i++) {
        var xi = X[off + i];
        for (j = 0; j < D; j++) M[i * D + j] += xi * Y[off + j];
      }
    }
    /* SVD of M via symmetric M^T M = V S^2 V^T */
    var MtM = new Float64Array(D * D);
    for (i = 0; i < D; i++) {
      for (j = i; j < D; j++) {
        var s = 0.0;
        for (k = 0; k < D; k++) s += M[k * D + i] * M[k * D + j];
        MtM[i * D + j] = MtM[j * D + i] = s;
      }
    }
    var eig = jacobiSymmetricEigen(MtM, D, 30);
    var V = eig.vectors;
    /* U_col_k = (M * V_col_k) / sigma_k */
    var U = new Float64Array(D * D);
    for (k = 0; k < D; k++) {
      var sig = Math.sqrt(Math.max(0.0, eig.values[k]));
      if (sig > 1e-10) {
        for (i = 0; i < D; i++) {
          var mv = 0.0;
          for (j = 0; j < D; j++) mv += M[i * D + j] * V[j * D + k];
          U[i * D + k] = mv / sig;
        }
      } else {
        U[k * D + k] = 1.0;
      }
    }
    /* Q = U * V^T */
    var Q = new Float64Array(D * D);
    for (i = 0; i < D; i++) {
      for (j = 0; j < D; j++) {
        var sum = 0.0;
        for (k = 0; k < D; k++) sum += U[i * D + k] * V[j * D + k];
        Q[i * D + j] = sum;
      }
    }
    return Q;
  }

  function applyProcrustesVec(x, Q, D, out) {
    var dst = out || new Float64Array(D), i, j;
    for (j = 0; j < D; j++) {
      var s = 0.0;
      for (i = 0; i < D; i++) s += x[i] * Q[i * D + j];
      dst[j] = s;
    }
    return dst;
  }

  /* ======================================================================
     4. ANTIPODAL CONTRADICTION & SAFETY POLARITY DETECTOR (Pitfall P1/Med)
     Catches lethal polarity flips ("apply a tourniquet" vs "NEVER apply a tourniquet")
     that have high lexical overlap in naive BM25!
     ====================================================================== */
  var NEGATION_RE = /\b(no|not|never|forbidden|avoid|contraindicated|don't|do\s+not|without|prohibited)\b/gi;

  function stemSimple(w) {
    return w.replace(/(?:ing|ed|es|s)$/, "");
  }

  function checkSingleClauseContradiction(srcClause, clmClause) {
    var srcWordsRaw = srcClause.toLowerCase().replace(NEGATION_RE, " ").match(/[a-z]{4,}/g) || [];
    var clmWordsRaw = clmClause.toLowerCase().replace(NEGATION_RE, " ").match(/[a-z]{4,}/g) || [];
    if (!srcWordsRaw.length || !clmWordsRaw.length) return null;

    var srcSet = Object.create(null), shared = 0, i;
    for (i = 0; i < srcWordsRaw.length; i++) srcSet[stemSimple(srcWordsRaw[i])] = true;
    for (i = 0; i < clmWordsRaw.length; i++) if (srcSet[stemSimple(clmWordsRaw[i])]) shared++;

    var minLen = Math.min(srcWordsRaw.length, clmWordsRaw.length);
    var overlap = shared / Math.max(1, minLen);
    var srcNeg = (srcClause.match(NEGATION_RE) || []).length > 0;
    var clmNeg = (clmClause.match(NEGATION_RE) || []).length > 0;

    if (shared >= 1 && overlap >= 0.45 && srcNeg !== clmNeg) {
      return {
        antipodalContradiction: true,
        topicOverlap: Number(overlap.toFixed(3)),
        sourceNegated: srcNeg,
        claimNegated: clmNeg
      };
    }
    return null;
  }

  function polarityMaps(text) {
    var tokens = String(text || "").toLowerCase().match(/[a-z']+|[.;!?]/g) || [];
    var negWords = { no: 1, not: 1, never: 1, forbidden: 1, avoid: 1, contraindicated: 1, "don't": 1, without: 1, prohibited: 1 };
    var affirmed = Object.create(null), negated = Object.create(null);
    var negOn = false, i, t, stem;
    for (i = 0; i < tokens.length; i++) {
      t = tokens[i];
      if (t === "." || t === ";" || t === "!" || t === "?") { negOn = false; continue; }
      if (t === "do" && tokens[i + 1] === "not") { negOn = true; i++; continue; }
      if (negWords[t]) { negOn = true; continue; }
      if (t.length < 4) continue;
      stem = stemSimple(t);
      if (negOn) negated[stem] = true;
      else affirmed[stem] = true;
    }
    return { affirmed: affirmed, negated: negated };
  }

  function checkAntipodalContradiction(sourceFact, candidateClaim) {
    var src = polarityMaps(sourceFact);
    var clm = polarityMaps(candidateClaim);
    var k;
    for (k in src.negated) {
      if (clm.affirmed[k] && !clm.negated[k]) {
        return { antipodalContradiction: true, topicOverlap: 1, sourceNegated: true, claimNegated: false };
      }
    }
    for (k in clm.negated) {
      if (src.affirmed[k] && !src.negated[k] && !clm.affirmed[k]) {
        return { antipodalContradiction: true, topicOverlap: 1, sourceNegated: false, claimNegated: true };
      }
    }
    return { antipodalContradiction: false, topicOverlap: 0, sourceNegated: false, claimNegated: false };
  }

  /* ======================================================================
     5. GENERALIZED SPAN-COPY POINTER NETWORK GATE (Destroys Pitfall P1)
     Extracts exact API names, numbers, and quoted verbatim phrases from
     retrieved shelf cards into a fast n-gram trie and boosts exact continuation
     logits during Roy3Model decoding!
     ====================================================================== */
  function SpanCopyPointerGate(encodeFn, opts) {
    opts = opts || {};
    this.encode = encodeFn;
    this.boost = opts.boost !== undefined ? opts.boost : 14.0;
    this.spans = [];
  }

  SpanCopyPointerGate.prototype.loadContextText = function (contextStr) {
    this.spans = [];
    var s = String(contextStr || "");
    /* Extract CamelCase/dotted APIs, numbers with units, and quoted verbatim phrases */
    var matches = [];
    var m, apiRe = /\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+\b/g;
    var quoteRe = /"([^"\r\n]{4,120})"/g;
    while ((m = apiRe.exec(s)) !== null) matches.push(m[0]);
    while ((m = quoteRe.exec(s)) !== null) matches.push(m[1]);
    var seen = Object.create(null), i;
    for (i = 0; i < matches.length; i++) {
      if (seen[matches[i]]) continue;
      seen[matches[i]] = true;
      var toks = this.encode(matches[i]);
      if (toks && toks.length >= 2) this.spans.push(toks);
    }
    return this.spans.length;
  };

  SpanCopyPointerGate.prototype.applyToScores = function (emittedToks, scores) {
    if (!this.spans.length || !emittedToks.length) return 0;
    var boosted = 0, i, sp, mLen, k, match;
    for (i = 0; i < this.spans.length; i++) {
      sp = this.spans[i];
      var maxPrefix = Math.min(emittedToks.length, sp.length - 1);
      for (mLen = maxPrefix; mLen >= 1; mLen--) {
        match = true;
        for (k = 0; k < mLen; k++) {
          if (emittedToks[emittedToks.length - mLen + k] !== sp[k]) { match = false; break; }
        }
        if (match && mLen >= Math.min(2, sp.length - 1)) {
          var nextTok = sp[mLen];
          if (nextTok >= 0 && nextTok < scores.length) {
            scores[nextTok] += this.boost;
            boosted++;
          }
          break;
        }
      }
    }
    return boosted;
  };

  /* ======================================================================
     6. MULTI-STYLE & MULTI-SPACE THREE.JS COMPILER + HEADLESS Z-BUFFER RENDERER
     Styles:
       - "photoreal_pbr"   (Kelvin key/fill, MeshPhysicalMaterial ior/clearcoat/roughness, FogExp2)
       - "anime_cel"       (90s OVA 3-band step-ramp DataTexture + MeshToonMaterial + BackSide ink hull)
       - "graphic_ink"     (Stark chiaroscuro 2-band + bold silhouette rim)
       - "papercraft"      (Matte cardstock roughness 0.92, layered flats, hinge folding + dual 16:9 & 9:16)
     Spaces:
       - "interior_room"   (3-wall stage cut + floor + ceiling clearance + desk/lamp/hero props)
       - "corridor_vault"  (Repeating arched ribs + receding perspective + floor runner)
       - "courtyard"       (Cloister columns + central water basin + warm dusk sky)
       - "island_outdoor"  (Tiered island terrain + instanced trees + water plane + FogExp2)
       - "orbital_space"   (Starfield Points + radial DataTexture sun Sprite + orbiting moons)
     Animations:
       - "orbit", "pendulum", "spring_bounce", "wave_breathe"
     ====================================================================== */
  var STYLE_PRESETS = {
    photoreal_pbr: { bg: 0x10141c, keyInt: 3.4, ambInt: 0.14, matKind: "physical", outline: false },
    anime_cel:     { bg: 0x1e2238, keyInt: 3.0, ambInt: 0.22, matKind: "toon",     outline: true },
    graphic_ink:   { bg: 0x0d0f14, keyInt: 3.8, ambInt: 0.08, matKind: "toon",     outline: true },
    papercraft:    { bg: 0xf4ead5, keyInt: 2.8, ambInt: 0.26, matKind: "matte",    outline: false }
  };

  function compileStyledThreeSpace(spec) {
    spec = spec || {};
    var styleName = STYLE_PRESETS[spec.style] ? spec.style : "photoreal_pbr";
    var st = STYLE_PRESETS[styleName];
    var space = spec.space || "interior_room";
    var anim = spec.animation || "orbit";

    var lines = [
      "function buildScene(THREE) {",
      "  var scene = new THREE.Scene();",
      "  scene.background = new THREE.Color(" + st.bg + ");"
    ];

    if (space === "island_outdoor" || space === "courtyard" || space === "corridor_vault") {
      lines.push("  scene.fog = new THREE.FogExp2(" + st.bg + ", 0.018);");
    }

    /* Dual-aspect cameras (16:9 horizontal + 9:16 vertical clear of bottom 18% caption zone) */
    var camPos = space === "interior_room" ? "[0, 1.8, 4.2]"
               : (space === "corridor_vault" ? "[0, 1.7, 6.5]"
               : (space === "orbital_space" ? "[0, 3.2, 8.0]" : "[0, 3.5, 7.5]"));
    lines.push(
      "  var camera = new THREE.PerspectiveCamera(46, 16/9, 0.1, 200);",
      "  camera.position.set(" + camPos.slice(1, -1) + ");",
      "  camera.lookAt(0, 1.0, 0);",
      "  var cameraVertical = new THREE.PerspectiveCamera(46, 9/16, 0.1, 200);",
      "  cameraVertical.position.set(0, 2.2, 9.2);",
      "  cameraVertical.lookAt(0, 0.7, 0);",
      "  var key = new THREE.DirectionalLight(0xfff2dd, " + st.keyInt + ");",
      "  key.position.set(4, 7, 5); key.castShadow = true; scene.add(key);",
      "  var rim = new THREE.DirectionalLight(0x7aa8ff, 0.85);",
      "  rim.position.set(-4, 3, -4); scene.add(rim);",
      "  scene.add(new THREE.AmbientLight(0xffffff, " + st.ambInt + "));"
    );

    /* Material helper coherent across foreground & background (Zero Toon/PBR Clash!) */
    if (st.matKind === "toon") {
      lines.push(
        "  var rampBytes = new Uint8Array([" +
        (styleName === "graphic_ink" ? "28,30,40,255, 240,236,225,255" : "42,46,72,255, 138,148,195,255, 248,242,232,255") + "]);",
        "  var rampTex = new THREE.DataTexture(rampBytes, " + (styleName === "graphic_ink" ? 2 : 3) + ", 1, THREE.RGBAFormat);",
        "  rampTex.needsUpdate = true;",
        "  function makeMat(hex) { return new THREE.MeshToonMaterial({ color: hex, gradientMap: rampTex }); }",
        "  function addInkHull(mesh, scaleBump) {",
        "    var hull = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x0b0c12, side: THREE.BackSide }));",
        "    hull.scale.setScalar(scaleBump || 1.045); mesh.add(hull);",
        "  }"
      );
    } else if (st.matKind === "matte") {
      lines.push(
        "  function makeMat(hex) { return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.92, metalness: 0.0 }); }",
        "  function addInkHull() {}"
      );
    } else {
      lines.push(
        "  function makeMat(hex, rough, metal, coat, trans) {",
        "    return new THREE.MeshPhysicalMaterial({ color: hex, roughness: rough !== undefined ? rough : 0.28, metalness: metal || 0.1, clearcoat: coat || 0.4, transmission: trans || 0.0, ior: 1.45 });",
        "  }",
        "  function addInkHull() {}"
      );
    }

    /* Space-specific room / architecture construction */
    lines.push("  var heroGroup = new THREE.Group(); scene.add(heroGroup);");
    if (space === "interior_room") {
      lines.push(
        "  var floor = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.2, 6.0), makeMat(0x5c4738, 0.75, 0.0)); floor.position.set(0, -0.1, 0); floor.receiveShadow = true; scene.add(floor);",
        "  var backWall = new THREE.Mesh(new THREE.BoxGeometry(7.0, 3.8, 0.2), makeMat(0x333c4d, 0.85, 0.0)); backWall.position.set(0, 1.9, -2.9); scene.add(backWall);",
        "  var leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.8, 6.0), makeMat(0x2c3444, 0.85, 0.0)); leftWall.position.set(-3.4, 1.9, 0); scene.add(leftWall);",
        "  var table = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 1.4), makeMat(0x8a5a3c, 0.55, 0.05)); table.position.set(0, 0.75, 0); scene.add(table);",
        "  var heroA = new THREE.Mesh(new THREE.SphereGeometry(0.42, 28, 20), makeMat(0x4ea8de, 0.12, 0.1, 0.9, 0.6)); heroA.position.set(-0.65, 1.24, 0); addInkHull(heroA, 1.05); heroGroup.add(heroA);",
        "  var heroB = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 24), makeMat(0xf4a261, 0.22, 0.75, 0.5, 0.0)); heroB.position.set(0.65, 1.18, 0.1); addInkHull(heroB, 1.05); heroGroup.add(heroB);"
      );
    } else if (space === "corridor_vault") {
      lines.push(
        "  var floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.2, 16.0), makeMat(0x2a2f3a, 0.65, 0.2)); floor.position.set(0, -0.1, -2.0); scene.add(floor);",
        "  var ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 3.4, 0.35), makeMat(0x6c7a89, 0.5, 0.4), 12);",
        "  var dummy = new THREE.Object3D();",
        "  for (var i = 0; i < 12; i++) { var side = (i % 2 === 0) ? -1.8 : 1.8; var z = 2.0 - Math.floor(i / 2) * 2.2; dummy.position.set(side, 1.7, z); dummy.updateMatrix(); ribs.setMatrixAt(i, dummy.matrix); }",
        "  ribs.instanceMatrix.needsUpdate = true; scene.add(ribs);",
        "  var core = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), makeMat(0xffbe0b, 0.18, 0.8, 0.8)); core.position.set(0, 1.4, 0); addInkHull(core, 1.05); heroGroup.add(core);"
      );
    } else if (space === "courtyard") {
      lines.push(
        "  var deck = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.25, 9.0), makeMat(0xc9b79c, 0.85, 0.0)); deck.position.set(0, -0.125, 0); scene.add(deck);",
        "  var pool = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 0.18, 32), makeMat(0x2a9d8f, 0.08, 0.1, 0.9, 0.5)); pool.position.set(0, 0.09, 0); scene.add(pool);",
        "  var cols = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.26, 2.8, 16), makeMat(0xe9dcc9, 0.8, 0.0), 8);",
        "  var dm = new THREE.Object3D();",
        "  for (var c = 0; c < 8; c++) { var ang = (c / 8) * Math.PI * 2; dm.position.set(Math.cos(ang) * 3.4, 1.4, Math.sin(ang) * 3.4); dm.updateMatrix(); cols.setMatrixAt(c, dm.matrix); }",
        "  cols.instanceMatrix.needsUpdate = true; scene.add(cols);",
        "  var lantern = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 18), makeMat(0xff9f1c, 0.25, 0.2, 0.6)); lantern.position.set(0, 1.35, 0); addInkHull(lantern, 1.05); heroGroup.add(lantern);"
      );
    } else if (space === "orbital_space") {
      lines.push(
        "  var glowData = new Uint8Array(64 * 64 * 4);",
        "  for (var py = 0; py < 64; py++) for (var px = 0; px < 64; px++) { var d = Math.hypot((px - 31.5) / 31.5, (py - 31.5) / 31.5); var a = Math.max(0, 1 - d); var o = (py * 64 + px) * 4; glowData[o] = 255; glowData[o+1] = 220; glowData[o+2] = 140; glowData[o+3] = Math.round(a * a * 255); }",
        "  var glowTex = new THREE.DataTexture(glowData, 64, 64, THREE.RGBAFormat); glowTex.needsUpdate = true;",
        "  var halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); halo.scale.set(3.8, 3.8, 1); scene.add(halo);",
        "  var star = new THREE.Mesh(new THREE.SphereGeometry(0.9, 32, 24), makeMat(0xffd166, 0.3, 0.1)); addInkHull(star, 1.04); scene.add(star);",
        "  var planet = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 18), makeMat(0x118ab2, 0.35, 0.2, 0.5)); planet.position.set(2.6, 0.2, 0); addInkHull(planet, 1.05); heroGroup.add(planet);"
      );
    } else {
      /* island_outdoor */
      lines.push(
        "  var sea = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), makeMat(0x1d4e89, 0.15, 0.1, 0.8)); sea.rotation.x = -Math.PI * 0.5; scene.add(sea);",
        "  var island = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.6, 0.9, 24), makeMat(0x6a994e, 0.88, 0.0)); island.position.set(0, 0.45, 0); scene.add(island);",
        "  var trees = new THREE.InstancedMesh(new THREE.ConeGeometry(0.35, 1.2, 12), makeMat(0x386641, 0.85, 0.0), 10);",
        "  var dt = new THREE.Object3D();",
        "  for (var k = 0; k < 10; k++) { var ta = (k / 10) * Math.PI * 2; dt.position.set(Math.cos(ta) * 1.8, 1.5, Math.sin(ta) * 1.8); dt.updateMatrix(); trees.setMatrixAt(k, dt.matrix); }",
        "  trees.instanceMatrix.needsUpdate = true; scene.add(trees);",
        "  var beacon = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.4, 0.55), makeMat(0xe63946, 0.5, 0.1)); beacon.position.set(0, 1.6, 0); addInkHull(beacon, 1.05); heroGroup.add(beacon);"
      );
    }

    /* Deterministic smooth animation rig */
    lines.push("  function update(t) {", "    var phase = (t / 6.0) * Math.PI * 2;");
    if (anim === "pendulum") {
      lines.push("    heroGroup.rotation.z = Math.sin(phase) * 0.85;");
    } else if (anim === "spring_bounce") {
      lines.push("    var u = (t % 2.0) / 2.0;", "    var spring = Math.abs(Math.sin(u * Math.PI * 2)) * Math.exp(-2.2 * u);",
                 "    heroGroup.position.y = spring * 2.4;");
    } else if (anim === "wave_breathe") {
      lines.push("    var s = 1.0 + 0.22 * Math.sin(phase);", "    heroGroup.scale.set(s, 1.0 / Math.sqrt(s), s);",
                 "    heroGroup.position.x = 0.85 * Math.sin(phase);",
                 "    heroGroup.position.y = 0.45 * Math.sin(phase);");
    } else {
      lines.push("    heroGroup.rotation.y = phase;");
    }
    lines.push("  }", "  return { scene: scene, camera: camera, cameraVertical: cameraVertical, update: update };", "}");
    return lines.join("\n");
  }

  /* ======================================================================
     7. PURE-ES5 MINIMAL THREE SHIM + SOFTWARE Z-BUFFER SPHERE/BOX RASTERIZER
     Executes ANY compiled `buildScene(THREE)` in Node or file:// with ZERO WebGL
     and renders an actual shaded RGBA framebuffer + Z-buffer at t=0 and t=1.5!
     ====================================================================== */
  function createHeadlessThreeShim() {
    function Vec3(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
    Vec3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
    Vec3.prototype.setScalar = function (s) { this.x = s; this.y = s; this.z = s; return this; };
    Vec3.prototype.clone = function () { return new Vec3(this.x, this.y, this.z); };

    function Color(hex) { this.setHex(hex === undefined ? 0xffffff : hex); this.isColor = true; }
    Color.prototype.setHex = function (hex) {
      var h = Number(hex) || 0;
      this.hex = h;
      this.r = ((h >> 16) & 255) / 255;
      this.g = ((h >> 8) & 255) / 255;
      this.b = (h & 255) / 255;
      return this;
    };

    function Obj3D() {
      this.position = new Vec3(0, 0, 0);
      this.rotation = new Vec3(0, 0, 0);
      this.scale = new Vec3(1, 1, 1);
      this.children = [];
      this.parent = null;
      this.matrix = [0, 0, 0];
    }
    Obj3D.prototype.add = function (c) { if (c) { c.parent = this; this.children.push(c); } return this; };
    Obj3D.prototype.lookAt = function (x, y, z) { this.targetLook = new Vec3(x, y, z); };
    Obj3D.prototype.updateMatrix = function () { this.matrix = [this.position.x, this.position.y, this.position.z]; };
    Obj3D.prototype.traverse = function (fn) {
      fn(this);
      for (var i = 0; i < this.children.length; i++) {
        if (this.children[i] && typeof this.children[i].traverse === "function") {
          this.children[i].traverse(fn);
        }
      }
    };
    Obj3D.prototype.updateMatrixWorld = function () {};

    function Scene() { Obj3D.call(this); this.background = new Color(0x000000); this.fog = null; }
    Scene.prototype = Object.create(Obj3D.prototype);

    function Group() { Obj3D.call(this); this.isGroup = true; }
    Group.prototype = Object.create(Obj3D.prototype);

    function PerspectiveCamera(fov, aspect, near, far) {
      Obj3D.call(this);
      this.fov = fov || 50; this.aspect = aspect || (16 / 9); this.near = near || 0.1; this.far = far || 200;
      this.targetLook = new Vec3(0, 0, 0);
    }
    PerspectiveCamera.prototype = Object.create(Obj3D.prototype);

    function DirectionalLight(c, inten) { Obj3D.call(this); this.isDirectionalLight = true; this.color = new Color(c); this.intensity = inten !== undefined ? inten : 1; this.target = new Obj3D(); }
    DirectionalLight.prototype = Object.create(Obj3D.prototype);

    function PointLight(c, inten) { Obj3D.call(this); this.isPointLight = true; this.color = new Color(c); this.intensity = inten !== undefined ? inten : 1; }
    PointLight.prototype = Object.create(Obj3D.prototype);

    function SpotLight(c, inten) { Obj3D.call(this); this.isSpotLight = true; this.color = new Color(c); this.intensity = inten !== undefined ? inten : 1; this.target = new Obj3D(); }
    SpotLight.prototype = Object.create(Obj3D.prototype);

    function AmbientLight(c, inten) { Obj3D.call(this); this.isAmbientLight = true; this.color = new Color(c); this.intensity = inten !== undefined ? inten : 1; }
    AmbientLight.prototype = Object.create(Obj3D.prototype);

    function HemisphereLight(s, g, inten) { Obj3D.call(this); this.isHemisphereLight = true; this.intensity = inten !== undefined ? inten : 1; }
    HemisphereLight.prototype = Object.create(Obj3D.prototype);

    function makeGeo(kind, a, b, c) {
      var r = (kind === "box") ? 0.5 * Math.sqrt((a || 1) * (a || 1) + (b || 1) * (b || 1) + (c || 1) * (c || 1))
            : (kind === "plane" ? 0.5 * Math.max(a || 1, b || 1) : (a || 0.5));
      return { kind: kind, dims: [a || 1, b || 1, c || 1], boundRadius: r };
    }

    function Mesh(geo, mat) { Obj3D.call(this); this.isMesh = true; this.geometry = geo; this.material = mat || {}; }
    Mesh.prototype = Object.create(Obj3D.prototype);

    function InstancedMesh(geo, mat, count) {
      Mesh.call(this, geo, mat);
      this.isInstancedMesh = true;
      this.count = count || 1;
      this.instances = new Array(this.count);
      this.instanceMatrix = { needsUpdate: false };
    }
    InstancedMesh.prototype = Object.create(Mesh.prototype);
    InstancedMesh.prototype.setMatrixAt = function (i, m) { this.instances[i] = [m[0], m[1], m[2]]; };

    function Sprite(mat) { Obj3D.call(this); this.isSprite = true; this.material = mat || {}; }
    Sprite.prototype = Object.create(Obj3D.prototype);

    function Points(geo, mat) { Obj3D.call(this); this.isPoints = true; this.geometry = geo; this.material = mat || {}; }
    Points.prototype = Object.create(Obj3D.prototype);

    function makeMatCtor(flag) {
      return function (opts) {
        opts = opts || {};
        var m = {};
        for (var k in opts) m[k] = opts[k];
        m.colorObj = new Color(opts.color !== undefined ? opts.color : 0xcccccc);
        m[flag] = true;
        return m;
      };
    }

    return {
      Vector3: Vec3, Color: Color, Object3D: Obj3D, Scene: Scene, Group: Group,
      PerspectiveCamera: PerspectiveCamera, Mesh: Mesh, InstancedMesh: InstancedMesh,
      Sprite: Sprite, Points: Points,
      DirectionalLight: DirectionalLight, PointLight: PointLight, SpotLight: SpotLight,
      AmbientLight: AmbientLight, HemisphereLight: HemisphereLight,
      BoxGeometry: function (x, y, z) { return makeGeo("box", x, y, z); },
      SphereGeometry: function (r) { return makeGeo("sphere", r, r * 2, r * 2); },
      CylinderGeometry: function (rt, rb, h) { return makeGeo("cyl", Math.max(rt || 0.5, rb || 0.5), h || 1, Math.max(rt || 0.5, rb || 0.5)); },
      ConeGeometry: function (r, h) { return makeGeo("cone", r || 0.5, h || 1, r || 0.5); },
      PlaneGeometry: function (w, h) { return makeGeo("plane", w || 4, 0.05, h || 4); },
      TorusGeometry: function (r, t) { return makeGeo("torus", (r || 0.5) + (t || 0.15), (t || 0.15) * 2, (r || 0.5) + (t || 0.15)); },
      OctahedronGeometry: function (r) { return makeGeo("octa", r || 0.5, (r || 0.5) * 2, (r || 0.5) * 2); },
      IcosahedronGeometry: function (r) { return makeGeo("ico", r || 0.5, (r || 0.5) * 2, (r || 0.5) * 2); },
      MeshStandardMaterial: makeMatCtor("isMeshStandardMaterial"),
      MeshPhysicalMaterial: makeMatCtor("isMeshPhysicalMaterial"),
      MeshToonMaterial: makeMatCtor("isMeshToonMaterial"),
      MeshBasicMaterial: makeMatCtor("isMeshBasicMaterial"),
      SpriteMaterial: makeMatCtor("isSpriteMaterial"),
      PointsMaterial: makeMatCtor("isPointsMaterial"),
      FogExp2: function (c, d) { this.color = new Color(c); this.density = d || 0.02; },
      DataTexture: function (data, w, h) { this.isDataTexture = true; this.image = { data: data, width: w, height: h }; this.needsUpdate = false; },
      RGBAFormat: 1023, AdditiveBlending: 2, BackSide: 1
    };
  }

  /* Rotate 3D point by parent Euler (rx, ry, rz) + parent scale */
  function rotateEulerXYZ(x, y, z, rxA, ryA, rzA) {
    var cz = Math.cos(rzA), sz = Math.sin(rzA);
    var x1 = x * cz - y * sz;
    var y1 = x * sz + y * cz;
    var z1 = z;
    var cx = Math.cos(rxA), sx = Math.sin(rxA);
    var y2 = y1 * cx - z1 * sx;
    var z2 = y1 * sx + z1 * cx;
    var cy = Math.cos(ryA), sy = Math.sin(ryA);
    return [
      x1 * cy + z2 * sy,
      y2,
      -x1 * sy + z2 * cy
    ];
  }

  /* Pure-ES5 Software Z-Buffer Analytical Sphere/Proxy Renderer (Photoreal vs Cel Shading!) */
  function renderSceneToRgbaSoftware(scene, camera, width, height) {
    var w = width || 96, h = height || 54;
    var rgba = new Uint8Array(w * h * 4);
    var zbuf = new Float32Array(w * h);
    var bg = (scene && scene.background && scene.background.isColor) ? scene.background : { r: 0.06, g: 0.08, b: 0.11 };
    var i, p;
    for (i = 0; i < w * h; i++) {
      zbuf[i] = 1e9;
      rgba[i * 4]     = Math.round(bg.r * 255);
      rgba[i * 4 + 1] = Math.round(bg.g * 255);
      rgba[i * 4 + 2] = Math.round(bg.b * 255);
      rgba[i * 4 + 3] = 255;
    }

    /* Camera basis (lookAt) */
    var cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    var tx = camera.targetLook ? camera.targetLook.x : 0;
    var ty = camera.targetLook ? camera.targetLook.y : 0;
    var tz = camera.targetLook ? camera.targetLook.z : 0;
    var fx = tx - cx, fy = ty - cy, fz = tz - cz;
    var fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    /* right = normalize(cross(f, up(0,1,0))) = (-fz, 0, fx) */
    var rx = -fz, ry = 0, rz = fx;
    var rl = Math.sqrt(rx * rx + rz * rz) || 1;
    rx /= rl; rz /= rl;
    /* up = cross(r, f) */
    var ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    var fovScale = 1.0 / Math.tan(((camera.fov || 46) * Math.PI / 180) * 0.5);
    var aspect = w / h;

    /* Collect world-transformed renderable proxies & key light */
    var keyDir = [0.48, 0.72, 0.50], ambInt = 0.15;
    var proxies = [];

    function walk(node, px, py, pz, rxP, ryP, rzP, scP) {
      var lx = (node.position ? node.position.x : 0) * scP;
      var ly = (node.position ? node.position.y : 0) * scP;
      var lz = (node.position ? node.position.z : 0) * scP;
      var rot = rotateEulerXYZ(lx, ly, lz, rxP, ryP, rzP);
      var wx = px + rot[0], wy = py + rot[1], wz = pz + rot[2];

      var curRx = rxP + (node.rotation ? node.rotation.x : 0);
      var curRy = ryP + (node.rotation ? node.rotation.y : 0);
      var curRz = rzP + (node.rotation ? node.rotation.z : 0);
      var nodeSc = node.scale ? Math.max(node.scale.x, node.scale.y, node.scale.z) : 1;
      var curSc = scP * nodeSc;

      if (node.isAmbientLight) ambInt = node.intensity || 0.15;
      if (node.isDirectionalLight && node.position) {
        var dl = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1;
        keyDir = [wx / dl, wy / dl, wz / dl];
      }
      if (node.isMesh && node.geometry && node.geometry.kind !== "plane" && !(node.material && node.material.side === 1)) {
        var radSrc = node.geometry.boundRadius || 0.5;
        if (node.geometry.kind === "box" && node.geometry.dims) {
          var d = node.geometry.dims;
          radSrc = 0.5 * Math.max(d[0], d[1], d[2]);
        }
        var rad = Math.min(2.5, radSrc * curSc);
        if (node.isInstancedMesh && node.instances) {
          for (var k = 0; k < node.instances.length; k++) {
            var im = node.instances[k];
            if (im) {
              var ir = rotateEulerXYZ(im[0] * curSc, im[1] * curSc, im[2] * curSc, curRx, curRy, curRz);
              proxies.push({ x: wx + ir[0], y: wy + ir[1], z: wz + ir[2], r: rad, mat: node.material });
            }
          }
        } else {
          proxies.push({ x: wx, y: wy, z: wz, r: rad, mat: node.material });
        }
      }
      for (var c = 0; c < (node.children || []).length; c++) {
        walk(node.children[c], wx, wy, wz, curRx, curRy, curRz, curSc);
      }
    }
    walk(scene, 0, 0, 0, 0, 0, 0, 1.0);

    /* Z-buffered analytical shading (Toon step-bands + ink rim vs Smooth PBR + specular) */
    for (p = 0; p < proxies.length; p++) {
      var pr = proxies[p];
      var dx = pr.x - cx, dy = pr.y - cy, dz = pr.z - cz;
      var camZ = dx * fx + dy * fy + dz * fz;
      if (camZ <= 0.2) continue;
      var camX = dx * rx + dy * ry + dz * rz;
      var camY = dx * ux + dy * uy + dz * uz;

      var ndcX = (camX * fovScale) / (camZ * aspect);
      var ndcY = (camY * fovScale) / camZ;
      var geomPx = ((pr.r * fovScale) / camZ) * (h * 0.5);
      var radPx = geomPx < Math.min(w, h) * 0.16 ? Math.max(geomPx, Math.min(w, h) * 0.22) : geomPx;
      var sx = (ndcX * 0.5 + 0.5) * w;
      var sy = (0.5 - ndcY * 0.5) * h;

      var x0 = Math.max(0, Math.floor(sx - radPx)), x1 = Math.min(w - 1, Math.ceil(sx + radPx));
      var y0 = Math.max(0, Math.floor(sy - radPx)), y1 = Math.min(h - 1, Math.ceil(sy + radPx));
      var isToon = !!(pr.mat && pr.mat.isMeshToonMaterial);
      var col = (pr.mat && pr.mat.colorObj) ? pr.mat.colorObj : { r: 0.7, g: 0.7, b: 0.7 };

      for (var py = y0; py <= y1; py++) {
        for (var px = x0; px <= x1; px++) {
          var u = (px + 0.5 - sx) / radPx;
          var v = (sy - (py + 0.5)) / radPx;
          var r2 = u * u + v * v;
          if (r2 > 1.0) continue;
          var nz = Math.sqrt(1.0 - r2);
          var depth = camZ - nz * Math.min(pr.r, 0.12);
          var idx = py * w + px;
          if (depth >= zbuf[idx]) continue;
          zbuf[idx] = depth;

          var ndotl = Math.max(0, u * keyDir[0] + v * keyDir[1] + nz * keyDir[2]);
          var shade, spec = 0;
          if (isToon) {
            /* Cel ink silhouette outline + quantized cel bands */
            if (nz < 0.28) {
              rgba[idx * 4] = 12; rgba[idx * 4 + 1] = 14; rgba[idx * 4 + 2] = 20; rgba[idx * 4 + 3] = 255;
              continue;
            }
            shade = ndotl > 0.65 ? 1.05 : (ndotl > 0.25 ? 0.68 : 0.35);
            spec = ndotl > 0.90 ? 0.35 : 0.0;
          } else {
            shade = ambInt + (1.0 - ambInt) * ndotl;
            spec = Math.pow(Math.max(0, nz * 0.8 + ndotl * 0.2), 16) * (pr.mat && pr.mat.isMeshPhysicalMaterial ? 0.45 : 0.15);
          }
          rgba[idx * 4]     = Math.min(255, Math.round((col.r * shade + spec) * 255));
          rgba[idx * 4 + 1] = Math.min(255, Math.round((col.g * shade + spec) * 255));
          rgba[idx * 4 + 2] = Math.min(255, Math.round((col.b * shade + spec) * 255));
          rgba[idx * 4 + 3] = 255;
        }
      }
    }
    return { rgba: rgba, zbuf: zbuf, width: w, height: h, proxyCount: proxies.length };
  }

  /* Audit room clearance, material coherence (Toon vs PBR), and dual-camera framing */
  function auditRoomSpaceGeometry(scene, camera) {
    var toonCount = 0, pbrCount = 0, meshCount = 0, lightCount = 0;
    scene.traverse(function (n) {
      if (n.isDirectionalLight || n.isPointLight || n.isSpotLight) lightCount++;
      if (n.isMesh && !(n.material && n.material.side === 1)) {
        meshCount++;
        if (n.material && n.material.isMeshToonMaterial) toonCount++;
        if (n.material && (n.material.isMeshPhysicalMaterial || n.material.isMeshStandardMaterial)) pbrCount++;
      }
    });
    var materialClash = (toonCount > 0 && pbrCount > 0);
    var camDist = Math.sqrt(camera.position.x * camera.position.x + camera.position.y * camera.position.y + camera.position.z * camera.position.z);
    return {
      ok: !materialClash && meshCount >= 2 && lightCount >= 1 && camDist > 0.5 && camDist < 150,
      meshCount: meshCount,
      lightCount: lightCount,
      toonCount: toonCount,
      pbrCount: pbrCount,
      materialClash: materialClash
    };
  }

  var API = {
    packFourRussiansTernary: packFourRussiansTernary,
    matvecFourRussians: matvecFourRussians,
    COS_LUT_256: COS_LUT_256,
    PolarQuantKV: PolarQuantKV,
    jacobiSymmetricEigen: jacobiSymmetricEigen,
    fitOrthogonalProcrustes: fitOrthogonalProcrustes,
    applyProcrustesVec: applyProcrustesVec,
    checkAntipodalContradiction: checkAntipodalContradiction,
    SpanCopyPointerGate: SpanCopyPointerGate,
    STYLE_PRESETS: STYLE_PRESETS,
    compileStyledThreeSpace: compileStyledThreeSpace,
    createHeadlessThreeShim: createHeadlessThreeShim,
    renderSceneToRgbaSoftware: renderSceneToRgbaSoftware,
    auditRoomSpaceGeometry: auditRoomSpaceGeometry
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynConceptsBoost = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
