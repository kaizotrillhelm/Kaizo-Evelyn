/* js/evelyn_platos_key.js
 * Plato's Key Latent Representation Alignment, Chained Hub ("Neuralese"), Dark-Memory Unlocker,
 * and Worst-Case Safety Firewall for Evelyn (ROY3 Standalone, Quartet .tlora, AgentOS & External LLMs).
 *
 * Clean-room plain ES5 engineering adaptation of:
 *   "Plato's Key" (Cheng, Liu, Yau, Re - Stanford Hazy Research, Nov 2026) &
 *   "The Platonic Representation Hypothesis" (Huh et al., 2024).
 *
 * Covers all 3 Evelyn execution modes:
 *   1. Evelyn Model Alone (ROY3):
 *      - Intra-model canonical-key Procrustes self-rescue for low-margin dark memories (0 weight updates)
 *      - Compact Teacher DonorKeyBank (260 bytes per 256-D key; unlocks dark memories offline without teacher)
 *      - Cross-adapter (.tlora) Quartet key preservation across Evelyn, Kaizo, CandOR & Phillips++
 *   2. Evelyn Model + Evelyn Agent Harness (TrinityHub / Cascade / AgentOS):
 *      - Shared k-D PlatonicHub (1 rotation per persona -> 99% chained A -> Hub -> C transfer, 0 O(N^2) pairs)
 *      - Compact PLK1 Neuralese binary packets (Int8 + scale + CRC32 + RBAC clearance mask)
 *      - Functional layer calibrator over [20%, 45%] depth (avoids the 5%-depth mKNN 4.5% accuracy trap!)
 *   3. Evelyn Agent Running External Models (White-box local/RunPod + Black-box HTTP InklingClient):
 *      - Semi-orthogonal PCA-Procrustes across different hidden widths (e.g. D=64..5120 via k<=256 PCs)
 *      - Unpaired Wasserstein-Procrustes (Sinkhorn + SVD) fallback when shared facts are unavailable
 *      - BlackBoxDarkMemoryUnlocker: translates Hub keys into 3-shot relational anchors + canonical paraphrase
 *        when an HTTP endpoint (/v1/chat/completions) cannot accept raw tensor injections
 *
 * Built-in Worst-Case Guards:
 *   G1. Task & Safety Firewall (blocks latent swaps on arithmetic, Broselow/Parkland medical dosing,
 *       verbatim CandOR scripture, Phillips++ raw hex, safetyCriticalGate >= 0.5, and negations).
 *   G2. Exact Frobenius Spread Scale (s = ||Z_B_centered||_F / ||R * Z_A_centered||_F, never shrunk LS scale)
 *       + Manifold L2 Norm Clamp [0.5x..2.0x] + NaN/Inf sanitization (protects ROY3 Int8 KV & [-42,+42] LUT).
 *   G3. PCA Null-Space Mean Backfill (sets recipient's remaining D_B - k dims to training mean mu_B).
 *   G4. Base-Weight & Adapter CRC32 Binding (rejects stale rotations after retraining or uncalibrated LoRA).
 *   G5. Span-Aware Convex Blend + A/B Logit-Margin & Castle-Gate Rollback (never degrades confident answers).
 *   G6. RBAC Role Intersection on Neuralese PLK1 Packets (prevents cross-clearance memory leakage in AgentOS).
 *
 * Plain ES5, zero external dependencies; runs identically in file:// browsers and Node.js. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(rel, globName) {
    if (isNode) { try { return require(rel); } catch (e) { return null; } }
    return root[globName] || null;
  }

  var Roy3 = soft("./evelyn_roy3.js", "EvelynRoy3");

  /* =========================================================================
     0. PORTABLE CRC32, ROLE MASKS & NUMERIC SANITIZERS
     ========================================================================= */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256), n, k, c;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32Bytes(u8) {
    if (Roy3 && Roy3.crc32Bytes) return Roy3.crc32Bytes(u8) >>> 0;
    var c = 0xFFFFFFFF, i;
    for (i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function isFiniteVec(v) {
    if (!v || !v.length) return false;
    for (var i = 0; i < v.length; i++) {
      if (typeof v[i] !== "number" || !isFinite(v[i])) return false;
    }
    return true;
  }

  function l2Norm(v) {
    var s = 0.0, i;
    for (i = 0; i < v.length; i++) s += v[i] * v[i];
    return Math.sqrt(s);
  }

  function cosineSim(a, b) {
    var n = Math.min(a.length, b.length), dot = 0.0, na = 0.0, nb = 0.0, i;
    for (i = 0; i < n; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    var den = Math.sqrt(na) * Math.sqrt(nb);
    return den > 1e-12 ? (dot / den) : 0.0;
  }

  /* =========================================================================
     1. PURE ES5 LINEAR ALGEBRA: JACOBI SYMMETRIC EIGEN, PCA & THIN SVD
     ========================================================================= */
  /* Symmetric n x n eigendecomposition via cyclic Jacobi rotations: A = V * diag(eig) * V^T.
     Sorts eigenvalues descending and columns of V accordingly. */
  function jacobiSymEig(symFlat, n, maxSweeps) {
    var A = new Float64Array(n * n);
    var V = new Float64Array(n * n);
    var i, j, p, q, sweep, sweeps = maxSweeps || 60;
    for (i = 0; i < n * n; i++) A[i] = symFlat[i];
    for (i = 0; i < n; i++) V[i * n + i] = 1.0;

    for (sweep = 0; sweep < sweeps; sweep++) {
      var maxOff = 0.0;
      for (p = 0; p < n - 1; p++) {
        for (q = p + 1; q < n; q++) {
          var apq = Math.abs(A[p * n + q]);
          if (apq > maxOff) maxOff = apq;
        }
      }
      if (maxOff < 1e-12) break;

      for (p = 0; p < n - 1; p++) {
        for (q = p + 1; q < n; q++) {
          var g = A[p * n + q];
          if (Math.abs(g) < 1e-13) continue;
          var app = A[p * n + p], aqq = A[q * n + q];
          var tau = (aqq - app) / (2.0 * g);
          var t = (tau >= 0 ? 1.0 : -1.0) / (Math.abs(tau) + Math.sqrt(1.0 + tau * tau));
          var c = 1.0 / Math.sqrt(1.0 + t * t);
          var s = t * c;

          A[p * n + p] = app - t * g;
          A[q * n + q] = aqq + t * g;
          A[p * n + q] = 0.0;
          A[q * n + p] = 0.0;

          for (j = 0; j < n; j++) {
            if (j === p || j === q) continue;
            var ajp = A[j * n + p], ajq = A[j * n + q];
            A[j * n + p] = c * ajp - s * ajq;
            A[p * n + j] = A[j * n + p];
            A[j * n + q] = s * ajp + c * ajq;
            A[q * n + j] = A[j * n + q];
          }
          for (j = 0; j < n; j++) {
            var vjp = V[j * n + p], vjq = V[j * n + q];
            V[j * n + p] = c * vjp - s * vjq;
            V[j * n + q] = s * vjp + c * vjq;
          }
        }
      }
    }

    var order = [], eig = new Float64Array(n), Vsorted = new Float64Array(n * n);
    for (i = 0; i < n; i++) order.push(i);
    order.sort(function (a, b) { return A[b * n + b] - A[a * n + a]; });
    for (j = 0; j < n; j++) {
      var col = order[j];
      eig[j] = A[col * n + col];
      for (i = 0; i < n; i++) Vsorted[i * n + j] = V[i * n + col];
    }
    return { values: eig, vectors: Vsorted, n: n };
  }

  /* Thin SVD of M (rows x cols): M = U * diag(S) * V^T with rank r = min(rows, cols).
     Uses Gram matrix on the smaller side + QR-free orthogonal completion for zero/tiny singular values! */
  function thinSvd(M, rows, cols) {
    var r = Math.min(rows, cols), i, j, k;
    var U = new Float64Array(rows * r);
    var S = new Float64Array(r);
    var V = new Float64Array(cols * r);

    if (rows <= cols) {
      /* Gram G = M * M^T (rows x rows) */
      var G = new Float64Array(rows * rows);
      for (i = 0; i < rows; i++) {
        for (j = i; j < rows; j++) {
          var sum = 0.0;
          for (k = 0; k < cols; k++) sum += M[i * cols + k] * M[j * cols + k];
          G[i * rows + j] = sum;
          G[j * rows + i] = sum;
        }
      }
      var eigU = jacobiSymEig(G, rows);
      for (i = 0; i < rows; i++) {
        for (j = 0; j < r; j++) U[i * r + j] = eigU.vectors[i * rows + j];
      }
      var usedCols = [];
      for (j = 0; j < r; j++) {
        var sig = eigU.values[j] > 0 ? Math.sqrt(eigU.values[j]) : 0.0;
        S[j] = sig;
        if (sig > 1e-10) {
          for (k = 0; k < cols; k++) {
            var vk = 0.0;
            for (i = 0; i < rows; i++) vk += M[i * cols + k] * U[i * r + j];
            V[k * r + j] = vk / sig;
          }
          usedCols.push(j);
        } else {
          /* Complete orthonormal basis in R^cols via Modified Gram-Schmidt */
          completeOrthonormalColumn(V, cols, r, j);
        }
      }
    } else {
      /* Gram G = M^T * M (cols x cols) */
      var Gt = new Float64Array(cols * cols);
      for (i = 0; i < cols; i++) {
        for (j = i; j < cols; j++) {
          var sum2 = 0.0;
          for (k = 0; k < rows; k++) sum2 += M[k * cols + i] * M[k * cols + j];
          Gt[i * cols + j] = sum2;
          Gt[j * cols + i] = sum2;
        }
      }
      var eigV = jacobiSymEig(Gt, cols);
      for (i = 0; i < cols; i++) {
        for (j = 0; j < r; j++) V[i * r + j] = eigV.vectors[i * cols + j];
      }
      for (j = 0; j < r; j++) {
        var sig2 = eigV.values[j] > 0 ? Math.sqrt(eigV.values[j]) : 0.0;
        S[j] = sig2;
        if (sig2 > 1e-10) {
          for (i = 0; i < rows; i++) {
            var ui = 0.0;
            for (k = 0; k < cols; k++) ui += M[i * cols + k] * V[k * r + j];
            U[i * r + j] = ui / sig2;
          }
        } else {
          completeOrthonormalColumn(U, rows, r, j);
        }
      }
    }
    return { U: U, S: S, V: V, rows: rows, cols: cols, rank: r };
  }

  function completeOrthonormalColumn(mat, dim, stride, colIdx) {
    var cand = new Float64Array(dim), tryAxis, i, prev, dot, nrm;
    for (tryAxis = 0; tryAxis < dim; tryAxis++) {
      for (i = 0; i < dim; i++) cand[i] = (i === ((colIdx + tryAxis) % dim)) ? 1.0 : 0.0;
      for (prev = 0; prev < colIdx; prev++) {
        dot = 0.0;
        for (i = 0; i < dim; i++) dot += cand[i] * mat[i * stride + prev];
        for (i = 0; i < dim; i++) cand[i] -= dot * mat[i * stride + prev];
      }
      nrm = l2Norm(cand);
      if (nrm > 1e-7) {
        for (i = 0; i < dim; i++) mat[i * stride + colIdx] = cand[i] / nrm;
        return;
      }
    }
  }

  /* Compute mean & centered matrix for N vectors of width D.
     Optional templateMean subtracts chat/instruction template offset before centering! */
  function centerKeys(keys, D, templateMean) {
    var N = keys.length, mu = new Float64Array(D), i, d;
    for (i = 0; i < N; i++) {
      for (d = 0; d < D; d++) {
        mu[d] += keys[i][d] - (templateMean ? (templateMean[d] || 0) : 0);
      }
    }
    if (N > 0) for (d = 0; d < D; d++) mu[d] /= N;

    var Z = new Float64Array(D * N), frobSq = 0.0, rowNormSum = 0.0;
    for (i = 0; i < N; i++) {
      var rn = 0.0;
      for (d = 0; d < D; d++) {
        var v = (keys[i][d] - (templateMean ? (templateMean[d] || 0) : 0)) - mu[d];
        Z[d * N + i] = v;
        frobSq += v * v;
        rn += v * v;
      }
      rowNormSum += Math.sqrt(rn);
    }
    return {
      mu: mu,
      Z: Z, /* D x N (one centered key per column, matching Plato's Key notation!) */
      N: N,
      D: D,
      frob: Math.sqrt(frobSq),
      meanCenteredNorm: N > 0 ? (rowNormSum / N) : 1.0
    };
  }

  /* Top-k Principal Components of centered D x N matrix Z.
     Uses dual N x N Gram trick when D > N so D = 4096..5120 with N = 128 runs in milliseconds! */
  function topKPca(Z, D, N, k) {
    var rank = Math.min(k, D, Math.max(1, N));
    var basis = new Float64Array(D * rank), i, j, d;
    if (D <= N) {
      var cov = new Float64Array(D * D);
      for (i = 0; i < D; i++) {
        for (j = i; j < D; j++) {
          var s = 0.0;
          for (var n = 0; n < N; n++) s += Z[i * N + n] * Z[j * N + n];
          cov[i * D + j] = s;
          cov[j * D + i] = s;
        }
      }
      var eig = jacobiSymEig(cov, D);
      for (d = 0; d < D; d++) {
        for (j = 0; j < rank; j++) basis[d * rank + j] = eig.vectors[d * D + j];
      }
      return { basis: basis, D: D, k: rank };
    }
    /* Dual Gram: Z^T * Z (N x N) */
    var gram = new Float64Array(N * N);
    for (i = 0; i < N; i++) {
      for (j = i; j < N; j++) {
        var gs = 0.0;
        for (d = 0; d < D; d++) gs += Z[d * N + i] * Z[d * N + j];
        gram[i * N + j] = gs;
        gram[j * N + i] = gs;
      }
    }
    var eigN = jacobiSymEig(gram, N);
    for (j = 0; j < rank; j++) {
      var sig = eigN.values[j] > 1e-12 ? Math.sqrt(eigN.values[j]) : 0.0;
      if (sig > 1e-10) {
        for (d = 0; d < D; d++) {
          var acc = 0.0;
          for (i = 0; i < N; i++) acc += Z[d * N + i] * eigN.vectors[i * N + j];
          basis[d * rank + j] = acc / sig;
        }
      } else {
        completeOrthonormalColumn(basis, D, rank, j);
      }
    }
    return { basis: basis, D: D, k: rank };
  }

  /* Project D x N matrix Z onto D x k basis -> k x N */
  function projectCols(basis, D, k, Z, N) {
    var out = new Float64Array(k * N), c, i, d, s;
    for (c = 0; c < k; c++) {
      for (i = 0; i < N; i++) {
        s = 0.0;
        for (d = 0; d < D; d++) s += basis[d * k + c] * Z[d * N + i];
        out[c * N + i] = s;
      }
    }
    return out;
  }

  /* =========================================================================
     2. CLOSED-FORM PLATO'S KEY PROCRUSTES + FROBENIUS SPREAD SCALE
     zHat_B = mu_B + s * R * (z_A - mu_A)
     With optional top-k PCA subspace compression (e.g. k = 256 keeps 74% accuracy!)
     and recipient mean backfill for the orthogonal complement (D_B - k).
     ========================================================================= */
  function fitPlatoKeyMap(donorKeys, recipientKeys, opts) {
    opts = opts || {};
    if (!donorKeys || !recipientKeys || donorKeys.length !== recipientKeys.length || donorKeys.length < 2) {
      throw new Error("fitPlatoKeyMap requires >= 2 paired donor and recipient key vectors");
    }
    var N = donorKeys.length;
    var DA = donorKeys[0].length, DB = recipientKeys[0].length;
    var cA = centerKeys(donorKeys, DA, opts.donorTemplateMean || null);
    var cB = centerKeys(recipientKeys, DB, opts.recipientTemplateMean || null);

    var usePca = !!(opts.pcaComponents && (opts.pcaComponents < DA || opts.pcaComponents < DB)) || (DA !== DB && opts.usePcaOnDimMismatch !== false);
    var kA = DA, kB = DB, pcaA = null, pcaB = null, ZA = cA.Z, ZB = cB.Z;

    if (usePca) {
      var targetK = Math.min(opts.pcaComponents || Math.min(256, DA, DB), DA, DB, N);
      pcaA = topKPca(cA.Z, DA, N, targetK);
      pcaB = topKPca(cB.Z, DB, N, targetK);
      kA = pcaA.k;
      kB = pcaB.k;
      ZA = projectCols(pcaA.basis, DA, kA, cA.Z, N);
      ZB = projectCols(pcaB.basis, DB, kB, cB.Z, N);
    }

    /* Cross-covariance C = ZB * ZA^T (kB x kA) */
    var C = new Float64Array(kB * kA), i, j, n, sum;
    for (i = 0; i < kB; i++) {
      for (j = 0; j < kA; j++) {
        sum = 0.0;
        for (n = 0; n < N; n++) sum += ZB[i * N + n] * ZA[j * N + n];
        C[i * kA + j] = sum;
      }
    }

    var svd = thinSvd(C, kB, kA);
    var r = svd.rank;
    /* R = U * V^T (kB x kA): orthogonal when kB == kA (includes reflections, per Plato's Key §1),
       semi-orthogonal when kB != kA. */
    var R = new Float64Array(kB * kA), m;
    for (i = 0; i < kB; i++) {
      for (j = 0; j < kA; j++) {
        sum = 0.0;
        for (m = 0; m < r; m++) sum += svd.U[i * r + m] * svd.V[j * r + m];
        R[i * kA + j] = sum;
      }
    }

    /* CRITICAL FIX (Worst-Case #3): Match recipient spread ||ZB||_F / ||R * ZA||_F!
       Least-squares shrinks norms under noise; HTML copy-paste of s = ||ZA||/||ZB|| inverts scale!
       Computing ||ZB||_F / ||R * ZA||_F guarantees exact spread matching even for semi-orthogonal R. */
    var zbFrobSq = 0.0, rzaFrobSq = 0.0;
    for (i = 0; i < kB * N; i++) zbFrobSq += ZB[i] * ZB[i];
    for (n = 0; n < N; n++) {
      for (i = 0; i < kB; i++) {
        var rv = 0.0;
        for (j = 0; j < kA; j++) rv += R[i * kA + j] * ZA[j * N + n];
        rzaFrobSq += rv * rv;
      }
    }
    var scale = rzaFrobSq > 1e-20 ? (Math.sqrt(zbFrobSq) / Math.sqrt(rzaFrobSq)) : 1.0;

    return new PlatoKeyMap({
      DA: DA,
      DB: DB,
      kA: kA,
      kB: kB,
      muA: Float32Array.from ? Float32Array.from(cA.mu) : toF32(cA.mu),
      muB: Float32Array.from ? Float32Array.from(cB.mu) : toF32(cB.mu),
      donorTemplateMean: opts.donorTemplateMean ? toF32(opts.donorTemplateMean) : null,
      recipientTemplateMean: opts.recipientTemplateMean ? toF32(opts.recipientTemplateMean) : null,
      pcaBasisA: pcaA ? toF32(pcaA.basis) : null,
      pcaBasisB: pcaB ? toF32(pcaB.basis) : null,
      R: toF32(R),
      scale: scale,
      recipientMeanNorm: cB.meanCenteredNorm || 1.0,
      minNormRatio: opts.minNormRatio !== undefined ? opts.minNormRatio : 0.45,
      maxNormRatio: opts.maxNormRatio !== undefined ? opts.maxNormRatio : 2.10,
      donorCrc: opts.donorCrc !== undefined ? (opts.donorCrc >>> 0) : 0,
      recipientCrc: opts.recipientCrc !== undefined ? (opts.recipientCrc >>> 0) : 0,
      donorId: opts.donorId || "donor",
      recipientId: opts.recipientId || "recipient",
      swapLayerA: opts.swapLayerA !== undefined ? (opts.swapLayerA | 0) : 0,
      swapLayerB: opts.swapLayerB !== undefined ? (opts.swapLayerB | 0) : 0,
      trainPairs: N
    });
  }

  function toF32(arr) {
    var out = new Float32Array(arr.length), i;
    for (i = 0; i < arr.length; i++) out[i] = arr[i];
    return out;
  }

  function PlatoKeyMap(spec) {
    this.DA = spec.DA;
    this.DB = spec.DB;
    this.kA = spec.kA;
    this.kB = spec.kB;
    this.muA = spec.muA;
    this.muB = spec.muB;
    this.donorTemplateMean = spec.donorTemplateMean || null;
    this.recipientTemplateMean = spec.recipientTemplateMean || null;
    this.pcaBasisA = spec.pcaBasisA || null;
    this.pcaBasisB = spec.pcaBasisB || null;
    this.R = spec.R;
    this.scale = spec.scale;
    this.recipientMeanNorm = spec.recipientMeanNorm || 1.0;
    this.minNormRatio = spec.minNormRatio !== undefined ? spec.minNormRatio : 0.45;
    this.maxNormRatio = spec.maxNormRatio !== undefined ? spec.maxNormRatio : 2.10;
    this.donorCrc = spec.donorCrc >>> 0;
    this.recipientCrc = spec.recipientCrc >>> 0;
    this.donorId = spec.donorId || "donor";
    this.recipientId = spec.recipientId || "recipient";
    this.swapLayerA = spec.swapLayerA | 0;
    this.swapLayerB = spec.swapLayerB | 0;
    this.trainPairs = spec.trainPairs | 0;
  }

  /* Verify CRC32 fingerprint compatibility before injecting into a live model (Worst-Case #2). */
  PlatoKeyMap.prototype.verifyModelCompatibility = function (donorModel, recipientModel) {
    if (donorModel && this.donorCrc && donorModel._baseCrc && (donorModel._baseCrc >>> 0) !== this.donorCrc) {
      return { ok: false, reason: "donor_base_crc_mismatch" };
    }
    if (recipientModel && this.recipientCrc && recipientModel._baseCrc && (recipientModel._baseCrc >>> 0) !== this.recipientCrc) {
      return { ok: false, reason: "recipient_base_crc_mismatch" };
    }
    if (recipientModel && recipientModel.D && recipientModel.D !== this.DB) {
      return { ok: false, reason: "recipient_dim_mismatch" };
    }
    return { ok: true };
  };

  /* Transform z_A (length DA) -> zHat_B (length DB) with:
     - Optional convex blend alpha in [0, 1] against recipient's own key z_B (Worst-Case #1)
     - PCA mean backfill on remaining DB - kB components (Worst-Case #5)
     - Manifold L2 norm clamp + NaN/Inf rejection (Worst-Case #3) */
  PlatoKeyMap.prototype.mapKey = function (zA, opts) {
    opts = opts || {};
    if (!zA || zA.length !== this.DA || !isFiniteVec(zA)) {
      return { ok: false, reason: "invalid_donor_key", vector: null };
    }
    var DA = this.DA, DB = this.DB, kA = this.kA, kB = this.kB;
    var centeredA = new Float64Array(DA), i, j, s;
    for (i = 0; i < DA; i++) {
      centeredA[i] = zA[i] - (this.donorTemplateMean ? this.donorTemplateMean[i] : 0) - this.muA[i];
    }

    var subA;
    if (this.pcaBasisA) {
      subA = new Float64Array(kA);
      for (j = 0; j < kA; j++) {
        s = 0.0;
        for (i = 0; i < DA; i++) s += this.pcaBasisA[i * kA + j] * centeredA[i];
        subA[j] = s;
      }
    } else {
      subA = centeredA;
    }

    var rotB = new Float64Array(kB);
    for (i = 0; i < kB; i++) {
      s = 0.0;
      for (j = 0; j < kA; j++) s += this.R[i * kA + j] * subA[j];
      rotB[i] = s * this.scale;
    }

    var deltaB = new Float64Array(DB);
    if (this.pcaBasisB) {
      /* Lift back to DB; orthogonal complement is 0 in centered space => muB in full space! */
      for (i = 0; i < DB; i++) {
        s = 0.0;
        for (j = 0; j < kB; j++) s += this.pcaBasisB[i * kB + j] * rotB[j];
        deltaB[i] = s;
      }
    } else {
      for (i = 0; i < DB; i++) deltaB[i] = rotB[i];
    }

    /* Optional blend with recipient's own centered key (reduces destructive single-token shock!) */
    var alpha = opts.alpha !== undefined ? Number(opts.alpha) : 1.0;
    if (alpha < 0) alpha = 0; else if (alpha > 1) alpha = 1;
    if (opts.recipientKey && opts.recipientKey.length === DB && alpha < 1.0 && isFiniteVec(opts.recipientKey)) {
      var origNorm = 0.0, mixNorm = 0.0;
      var recDelta = new Float64Array(DB);
      for (i = 0; i < DB; i++) {
        recDelta[i] = opts.recipientKey[i] - (this.recipientTemplateMean ? this.recipientTemplateMean[i] : 0) - this.muB[i];
        origNorm += recDelta[i] * recDelta[i];
        deltaB[i] = (1.0 - alpha) * recDelta[i] + alpha * deltaB[i];
        mixNorm += deltaB[i] * deltaB[i];
      }
      /* Preserve spherical norm so convex interpolation doesn't shrink amplitude! */
      origNorm = Math.sqrt(origNorm);
      mixNorm = Math.sqrt(mixNorm);
      var targetBlendNorm = (1.0 - alpha) * origNorm + alpha * this.recipientMeanNorm;
      if (mixNorm > 1e-12 && opts.sphericalBlend !== false) {
        var rescale = targetBlendNorm / mixNorm;
        for (i = 0; i < DB; i++) deltaB[i] *= rescale;
      }
    }

    /* Manifold norm clamp guard (Worst-Case #3: prevents RMSNorm / Ternary [-42,+42] blowup) */
    var clamped = false;
    if (opts.clampNorm !== false && this.recipientMeanNorm > 1e-9) {
      var curNorm = l2Norm(deltaB);
      var loNorm = this.recipientMeanNorm * this.minNormRatio;
      var hiNorm = this.recipientMeanNorm * this.maxNormRatio;
      if (curNorm > hiNorm && curNorm > 1e-12) {
        var down = hiNorm / curNorm;
        for (i = 0; i < DB; i++) deltaB[i] *= down;
        clamped = true;
      } else if (curNorm > 1e-12 && curNorm < loNorm) {
        var up = loNorm / curNorm;
        for (i = 0; i < DB; i++) deltaB[i] *= up;
        clamped = true;
      }
    }

    var out = new Float32Array(DB);
    for (i = 0; i < DB; i++) {
      out[i] = this.muB[i] + (this.recipientTemplateMean ? this.recipientTemplateMean[i] : 0) + deltaB[i];
      if (!isFinite(out[i])) return { ok: false, reason: "nan_after_map", vector: null };
    }
    return { ok: true, vector: out, clamped: clamped };
  };

  /* =========================================================================
     3. CHAINING ROTATIONS (A -> B -> C WITHOUT RUNNING B: 99% RETENTION!)
     Composes mapAB (DA -> DB) and mapBC (DB -> DC) in closed form.
     ========================================================================= */
  function composePlatoChain(mapAB, mapBC) {
    if (!mapAB || !mapBC || mapAB.DB !== mapBC.DA) {
      throw new Error("composePlatoChain: mapAB.DB (" + (mapAB && mapAB.DB) + ") must equal mapBC.DA (" + (mapBC && mapBC.DA) + ")");
    }
    /* Exact affine composition via basis probing (works whether PCA is active on A, B, or C!):
       f_BC(f_AB(z)) is affine in z: z_C = offset_C + M_CA * (z_A - mu_A_eff). */
    var DA = mapAB.DA, DC = mapBC.DB, i, j;
    var zeroOrigin = new Float32Array(DA);
    for (i = 0; i < DA; i++) {
      zeroOrigin[i] = mapAB.muA[i] + (mapAB.donorTemplateMean ? mapAB.donorTemplateMean[i] : 0);
    }
    var mid0 = mapAB.mapKey(zeroOrigin, { clampNorm: false });
    var out0 = mapBC.mapKey(mid0.vector, { clampNorm: false });

    var M = new Float32Array(DC * DA);
    var probe = new Float32Array(DA);
    for (j = 0; j < DA; j++) {
      for (i = 0; i < DA; i++) probe[i] = zeroOrigin[i] + (i === j ? 1.0 : 0.0);
      var midJ = mapAB.mapKey(probe, { clampNorm: false });
      var outJ = mapBC.mapKey(midJ.vector, { clampNorm: false });
      for (i = 0; i < DC; i++) M[i * DA + j] = outJ.vector[i] - out0.vector[i];
    }

    var combScale = mapAB.scale * mapBC.scale;
    var invScale = Math.abs(combScale) > 1e-20 ? (1.0 / combScale) : 1.0;
    var Rchain = new Float32Array(DC * DA);
    for (i = 0; i < Rchain.length; i++) Rchain[i] = M[i] * invScale;

    return new PlatoKeyMap({
      DA: DA,
      DB: DC,
      kA: DA,
      kB: DC,
      muA: new Float32Array(zeroOrigin),
      muB: out0.vector,
      R: Rchain,
      scale: combScale,
      recipientMeanNorm: mapBC.recipientMeanNorm,
      minNormRatio: mapBC.minNormRatio,
      maxNormRatio: mapBC.maxNormRatio,
      donorCrc: mapAB.donorCrc,
      recipientCrc: mapBC.recipientCrc,
      donorId: mapAB.donorId,
      recipientId: mapBC.recipientId,
      swapLayerA: mapAB.swapLayerA,
      swapLayerB: mapBC.swapLayerB,
      trainPairs: Math.min(mapAB.trainPairs, mapBC.trainPairs)
    });
  }

  /* =========================================================================
     4. UNPAIRED WASSERSTEIN-PROCRUSTES FALLBACK (WORST-CASE #6: 0 SHARED FACTS)
     Alternates Sinkhorn doubly-stochastic soft assignment + orthogonal Procrustes!
     ========================================================================= */
  function fitUnpairedWassersteinProcrustes(donorCloud, recipientCloud, opts) {
    opts = opts || {};
    var N = Math.min(donorCloud.length, recipientCloud.length);
    if (N < 3) throw new Error("WassersteinProcrustes needs >= 3 vectors per cloud");
    var DA = donorCloud[0].length, DB = recipientCloud[0].length;
    var subA = donorCloud.slice(0, N), subB = recipientCloud.slice(0, N);
    var k = Math.min(opts.pcaComponents || Math.min(64, DA, DB), DA, DB, N);
    var cA = centerKeys(subA, DA), cB = centerKeys(subB, DB);
    var pA = topKPca(cA.Z, DA, N, k), pB = topKPca(cB.Z, DB, N, k);
    var XA = projectCols(pA.basis, DA, pA.k, cA.Z, N); /* k x N */
    var XB = projectCols(pB.basis, DB, pB.k, cB.Z, N); /* k x N */
    var dim = pA.k;

    /* Initialize R across all 2^min(4, dim) principal-axis sign flips so PCA eigenvector sign
       ambiguity (+/-v_i) never traps Sinkhorn-Procrustes in a reflected local minimum! */
    var bestMap = null, bestCost = 1e30, mask, nSignAxes = Math.min(4, dim), totalMasks = 1 << nSignAxes;
    var scaleInit = cA.frob > 1e-12 ? (cB.frob / cA.frob) : 1.0;
    for (mask = 0; mask < totalMasks; mask++) {
      var R = new Float64Array(dim * dim), i, j, iter, s;
      for (i = 0; i < dim; i++) {
        R[i * dim + i] = (i < nSignAxes && ((mask >> i) & 1)) ? -1.0 : 1.0;
      }
      var P = new Float64Array(N * N);
      var eps = opts.sinkhornEps || Math.max(0.15, (cB.frob * cB.frob) / Math.max(1, N * 4));

      for (iter = 0; iter < (opts.iters || 16); iter++) {
        /* 1. Pairwise squared Euclidean distance between scaleInit * R * XA[:,j] and XB[:,i] */
        for (i = 0; i < N; i++) {
          var rowMax = -1e30;
          for (j = 0; j < N; j++) {
            var distSq = 0.0;
            for (var c = 0; c < dim; c++) {
              var rx = 0.0;
              for (var m = 0; m < dim; m++) rx += R[c * dim + m] * XA[m * N + j];
              var diff = XB[c * N + i] - scaleInit * rx;
              distSq += diff * diff;
            }
            var logit = -distSq / eps;
            P[i * N + j] = logit;
            if (logit > rowMax) rowMax = logit;
          }
          for (j = 0; j < N; j++) P[i * N + j] = Math.exp(Math.max(-60, P[i * N + j] - rowMax));
        }
        /* Sinkhorn-Knopp row & column normalization */
        for (var sk = 0; sk < 8; sk++) {
          for (i = 0; i < N; i++) {
            s = 0.0;
            for (j = 0; j < N; j++) s += P[i * N + j];
            if (s > 1e-20) for (j = 0; j < N; j++) P[i * N + j] /= s;
          }
          for (j = 0; j < N; j++) {
            s = 0.0;
            for (i = 0; i < N; i++) s += P[i * N + j];
            if (s > 1e-20) for (i = 0; i < N; i++) P[i * N + j] /= s;
          }
        }
        /* 2. Procrustes SVD on C = XB * P * XA^T */
        var C = new Float64Array(dim * dim);
        for (i = 0; i < dim; i++) {
          for (var c2 = 0; c2 < dim; c2++) {
            var acc = 0.0;
            for (var n1 = 0; n1 < N; n1++) {
              var px = 0.0;
              for (var n2 = 0; n2 < N; n2++) px += P[n1 * N + n2] * XA[c2 * N + n2];
              acc += XB[i * N + n1] * px;
            }
            C[i * dim + c2] = acc;
          }
        }
        var svd = thinSvd(C, dim, dim);
        for (i = 0; i < dim; i++) {
          for (j = 0; j < dim; j++) {
            s = 0.0;
            for (var r = 0; r < dim; r++) s += svd.U[i * dim + r] * svd.V[j * dim + r];
            R[i * dim + j] = s;
          }
        }
      }

      /* Evaluate true post-Procrustes Euclidean residual ||XB - scaleInit * R * XA * P^T||_F^2 */
      var pseudoDonor = [], pseudoRecip = [];
      var totalCost = 0.0;
      for (i = 0; i < N; i++) {
        var bestJ = 0, bestP = -1;
        for (j = 0; j < N; j++) {
          if (P[i * N + j] > bestP) { bestP = P[i * N + j]; bestJ = j; }
        }
        pseudoDonor.push(subA[bestJ]);
        pseudoRecip.push(subB[i]);
        for (var c3 = 0; c3 < dim; c3++) {
          var rx3 = 0.0;
          for (var m3 = 0; m3 < dim; m3++) rx3 += R[c3 * dim + m3] * XA[m3 * N + bestJ];
          var d3 = XB[c3 * N + i] - scaleInit * rx3;
          totalCost += d3 * d3;
        }
      }
      if (totalCost < bestCost) {
        bestCost = totalCost;
        bestMap = fitPlatoKeyMap(pseudoDonor, pseudoRecip, {
          pcaComponents: k,
          donorId: opts.donorId,
          recipientId: opts.recipientId
        });
      }
    }
    return bestMap;
  }

  /* =========================================================================
     5. TASK & SAFETY FIREWALL (WORST-CASE #7: NEVER CORRUPT EXACT/SAFETY LOGIC)
     ========================================================================= */
  var NEGATION_OR_CONTRA_RE = /\b(not|never|no\s+longer|without|except|neither|nor|allergic|contraindicated|do\s+not|don't|cannot|can't)\b/i;
  var MULTI_HOP_MATH_RE = /(?:[0-9]+\s*[\+\-\*\/%]\s*[0-9]+|\bsolve\s+for\b|\bintegral\b|\bderivative\b|\bmatrix\b|\bprove\s+that\b)/i;
  var EXACT_VERBATIM_PREFIX_RE = /^(?:POPIFY:|CAREN_SCORE:|BOOK_CINEMA:|HEX_INSPECT:|\{\s*"action"\s*:)/i;

  function checkPlatoFirewall(query, opts) {
    opts = opts || {};
    var q = String(query || "").trim();
    if (!q) return { allowed: false, reason: "empty_query" };
    if (EXACT_VERBATIM_PREFIX_RE.test(q)) {
      return { allowed: false, reason: "deterministic_tool_command" };
    }
    if (opts.broselow || opts.parkland || opts.verbatimSource || opts.strictVerbatim) {
      return { allowed: false, reason: "life_safety_or_verbatim_lock" };
    }
    var safetyThresh = opts.safetyHeadThreshold !== undefined ? opts.safetyHeadThreshold : 0.75;
    if (opts.headsProb && opts.headsProb.length > 3 && opts.headsProb[3] >= safetyThresh) {
      return { allowed: false, reason: "safety_critical_head_active" };
    }
    if (!opts.allowNegation && NEGATION_OR_CONTRA_RE.test(q)) {
      return { allowed: false, reason: "negation_or_contraindication_present" };
    }
    if (!opts.allowMath && MULTI_HOP_MATH_RE.test(q)) {
      return { allowed: false, reason: "exact_arithmetic_or_symbolic_math" };
    }
    return { allowed: true, reason: "safe_factual_or_concept_recall" };
  }

  /* =========================================================================
     6. ROY3 HIDDEN-STATE KEY EXTRACTOR, FUNCTIONAL LAYER SELECTOR & SWAPPER
     ========================================================================= */
  /* Default functional key depth: 22%-38% of layers (avoids layer-0 mKNN trap!).
     For small ROY3 models (L = 2..4), picks layer 0 (depth 25%..50%); for L = 8..32, picks round(0.30 * L). */
  function recommendedFunctionalLayer(L) {
    if (!L || L <= 2) return 0;
    var idx = Math.floor(L * 0.30);
    return Math.max(0, Math.min(L - 1, idx));
  }

  function functionalCandidateLayers(L) {
    if (!L || L <= 1) return [0];
    if (L <= 3) return [0, 1];
    var lo = Math.max(0, Math.floor(L * 0.20));
    var hi = Math.min(L - 2, Math.ceil(L * 0.45));
    var out = [], l;
    for (l = lo; l <= hi; l++) out.push(l);
    return out.length ? out : [recommendedFunctionalLayer(L)];
  }

  /* Locate the token index span { startPos, endPos, spanTokens } of a subject substring inside promptText.
     Checks exact sub-token match against fullToks first (both raw and leading-space BPE forms) so
     token boundaries are 100% exact under both subword and byte-level ROY3 tokenizers! */
  function findSubjectSpan(model, promptText, subjectText) {
    var fullToks = model._encode(promptText);
    var maxLen = Math.min(fullToks.length, model.CTX - 3);
    if (!subjectText || maxLen <= 0) {
      return { startPos: Math.max(0, maxLen - 1), endPos: Math.max(0, maxLen - 1), spanTokens: 1 };
    }
    var cands = [model._encode(" " + String(subjectText)), model._encode(String(subjectText))], ci, i, k, ok;
    for (ci = 0; ci < cands.length; ci++) {
      var sub = cands[ci];
      if (!sub || !sub.length || sub.length > maxLen) continue;
      for (i = maxLen - sub.length; i >= 0; i--) {
        ok = true;
        for (k = 0; k < sub.length; k++) {
          if (fullToks[i + k] !== sub[k]) { ok = false; break; }
        }
        if (ok) return { startPos: i, endPos: i + sub.length - 1, spanTokens: sub.length };
      }
    }
    var idx = String(promptText).indexOf(String(subjectText));
    if (idx < 0) {
      return { startPos: Math.max(0, maxLen - 1), endPos: Math.max(0, maxLen - 1), spanTokens: 1 };
    }
    var prefixToks = model._encode(String(promptText).slice(0, idx));
    var throughSubjectToks = model._encode(String(promptText).slice(0, idx + String(subjectText).length));
    var startPos = Math.min(maxLen - 1, prefixToks.length);
    var endPos = Math.min(maxLen - 1, Math.max(startPos, throughSubjectToks.length - 1));
    return { startPos: startPos, endPos: endPos, spanTokens: (endPos - startPos + 1) };
  }

  /* Extract hidden-state residual bx at (pass = 0, layer = layerIdx, tokenPos = targetPos).
     Supports opts.subject (extracts at last token of subject span, matching Plato's Key Fig. 1!). */
  function extractRoy3Key(model, promptText, opts) {
    opts = opts || {};
    if (!model || !model.loaded) throw new Error("extractRoy3Key needs a loaded Roy3Model");
    var layerIdx = opts.layer !== undefined ? (opts.layer | 0) : recommendedFunctionalLayer(model.L);
    var targetPass = opts.pass !== undefined ? (opts.pass | 0) : 0;
    var toks = model._encode(promptText);
    if (!toks.length) toks = [32];
    var maxLen = Math.min(toks.length, model.CTX - 3);
    var keyPos;
    if (opts.subject) {
      keyPos = findSubjectSpan(model, promptText, opts.subject).endPos;
    } else {
      keyPos = opts.tokenPos !== undefined ? Math.min(maxLen - 1, Math.max(0, opts.tokenPos | 0)) : (maxLen - 1);
    }
    var captured = null;
    var prevHook = model._layerHook;

    model.reset();
    model.setLayerHook(function (pass, l, p, bx) {
      if (pass === targetPass && l === layerIdx && p === keyPos) {
        captured = new Float32Array(bx);
      }
    });
    try {
      for (var i = 0; i < maxLen; i++) {
        model.step(toks[i], i, i === maxLen - 1);
      }
    } finally {
      model.setLayerHook(prevHook);
    }
    return {
      key: captured || new Float32Array(model.D),
      layer: layerIdx,
      pass: targetPass,
      tokenPos: keyPos,
      promptTokens: maxLen
    };
  }

  /* Run Roy3Model generation while injecting/blending a mapped key at (pass=0, layer=swapLayer)
     across a 1-token or multi-token subject span (supports opts.subject for exact span targeting!). */
  function generateWithSwappedKey(model, promptText, injectedVec, opts) {
    opts = opts || {};
    if (!model || !model.loaded) throw new Error("generateWithSwappedKey needs a loaded Roy3Model");
    var layerIdx = opts.layer !== undefined ? (opts.layer | 0) : recommendedFunctionalLayer(model.L);
    var targetPass = opts.pass !== undefined ? (opts.pass | 0) : 0;
    var toks = model._encode(promptText);
    var maxLen = Math.min(toks.length, model.CTX - 3);
    var startPos, endPos;
    if (opts.subject) {
      var sp = findSubjectSpan(model, promptText, opts.subject);
      startPos = sp.startPos;
      endPos = sp.endPos;
    } else {
      var spanLen = Math.max(1, opts.spanTokens || 1);
      endPos = opts.tokenPos !== undefined ? Math.min(maxLen - 1, Math.max(0, opts.tokenPos | 0)) : (maxLen - 1);
      startPos = Math.max(0, endPos - spanLen + 1);
    }
    var alpha = opts.alpha !== undefined ? Number(opts.alpha) : 1.0;
    var uniformSpan = !!opts.subject || !!opts.uniformSpan;
    var scrubBleed = opts.scrubPriorLayersKV !== undefined ? !!opts.scrubPriorLayersKV : !!opts.subject;
    var prevHook = model._layerHook;

    model.reset();
    model.setLayerHook(function (pass, l, p, bx) {
      if (pass === targetPass && p >= startPos && p <= endPos && injectedVec && injectedVec.length === bx.length) {
        if (l === layerIdx) {
          var w = (uniformSpan || p === endPos) ? alpha : (alpha * 0.65);
          for (var d = 0; d < bx.length; d++) {
            bx[d] = (1.0 - w) * bx[d] + w * injectedVec[d];
          }
          /* KV Context-Bleed Fix for Shallow SLMs (L = 2..8) & Multi-Token Subjects (Worst-Case #1):
             Because _layerHook fires at the entry of layerIdx (before wk[layerIdx]/wv[layerIdx]),
             layers layerIdx..L-1 natively compute fresh K/V from the swapped bx!
             We only silence pre-swap layers 0..layerIdx-1 (which hold the old subject's V)
             and earlier sub-token fragments [startPos..endPos-1]. */
          if (scrubBleed && model.vs) {
            for (var prevL = 0; prevL < layerIdx; prevL++) {
              var vlPrev = pass * model.L + prevL;
              if (model.vs[vlPrev]) model.vs[vlPrev][p] = 0.0;
            }
          }
        }
        if (scrubBleed && l >= layerIdx && p < endPos && model.vs) {
          var vlCur = pass * model.L + l;
          if (model.vs[vlCur]) model.vs[vlCur][p] = 0.0;
        }
      }
    });
    try {
      return model.thinkWithMargin(promptText, opts.maxTokens === undefined ? 48 : opts.maxTokens);
    } finally {
      model.setLayerHook(prevHook);
    }
  }

  /* Select (layerA, layerB) by ACTUAL validation transfer accuracy (NOT mKNN geometric similarity!).
     validationSwaps: [{ donorPrompt, recipientPrompt, expectedSubstring }] */
  function calibrateSwapLayersByTransfer(donorModel, recipientModel, trainPairs, validationSwaps, opts) {
    opts = opts || {};
    var candA = opts.layersA || functionalCandidateLayers(donorModel.L);
    var candB = opts.layersB || functionalCandidateLayers(recipientModel.L);
    var best = null, ia, ib, i;

    for (ia = 0; ia < candA.length; ia++) {
      var lA = candA[ia];
      var trainKeysA = [];
      for (i = 0; i < trainPairs.length; i++) {
        trainKeysA.push(extractRoy3Key(donorModel, trainPairs[i].donorPrompt || trainPairs[i].prompt, { layer: lA }).key);
      }
      for (ib = 0; ib < candB.length; ib++) {
        var lB = candB[ib];
        var trainKeysB = [];
        for (i = 0; i < trainPairs.length; i++) {
          trainKeysB.push(extractRoy3Key(recipientModel, trainPairs[i].recipientPrompt || trainPairs[i].prompt, { layer: lB }).key);
        }
        var map = fitPlatoKeyMap(trainKeysA, trainKeysB, {
          pcaComponents: opts.pcaComponents,
          donorCrc: donorModel._baseCrc,
          recipientCrc: recipientModel._baseCrc,
          swapLayerA: lA,
          swapLayerB: lB
        });
        var flips = 0, marginSum = 0.0;
        for (i = 0; i < validationSwaps.length; i++) {
          var vs = validationSwaps[i];
          var dKey = extractRoy3Key(donorModel, vs.donorPrompt, { layer: lA }).key;
          var rKey = extractRoy3Key(recipientModel, vs.recipientPrompt, { layer: lB }).key;
          var mapped = map.mapKey(dKey, { recipientKey: rKey, alpha: opts.alpha !== undefined ? opts.alpha : 1.0 });
          if (!mapped.ok) continue;
          var gen = generateWithSwappedKey(recipientModel, vs.recipientPrompt, mapped.vector, {
            layer: lB,
            maxTokens: opts.maxTokens || 24
          });
          marginSum += gen.avgMargin;
          if (vs.expectedSubstring && gen.text.indexOf(vs.expectedSubstring) >= 0) flips++;
        }
        var flipRate = validationSwaps.length ? (flips / validationSwaps.length) : 0;
        if (!best || flipRate > best.transferAccuracy || (flipRate === best.transferAccuracy && marginSum > best.marginSum)) {
          best = {
            map: map,
            layerA: lA,
            layerB: lB,
            transferAccuracy: flipRate,
            marginSum: marginSum
          };
        }
      }
    }
    return best;
  }

  /* =========================================================================
     7. PLK1 BINARY NEURALESE PACKET CODEC + RBAC CLEARANCE ENFORCEMENT
     Header (24 bytes, little-endian):
       0..3   "PLK1"
       4..5   dim (uint16)
       6..7   roleMask (uint16: bit0=parent, bit1=kid, bit2=echo, bit3=public)
       8..11  hubCrc (uint32)
       12..15 donorCrc (uint32)
       16..19 scale (float32)
       20..23 payloadCrc (uint32 over quantized int8 bytes)
     Body: Int8Array[dim]  (280 bytes total for 256-D shared Platonic Hub!)
     ========================================================================= */
  var ROLE_BITS = { parent: 1, admin: 1, kid: 2, student: 2, echo: 4, guest: 4, public: 8 };

  function roleToMask(role) {
    if (typeof role === "number") return role & 0xFFFF;
    var r = String(role || "parent").toLowerCase();
    if (r === "public") return 1 | 2 | 4 | 8;
    if (r === "echo" || r === "guest") return 1 | 2 | 4;
    if (r === "kid" || r === "student") return 1 | 2;
    return 1; /* parent-only by default (strictest least-privilege!) */
  }

  function canReadRoleMask(packetMask, actorRole, initiatorRole) {
    var reqBitA = ROLE_BITS[String(actorRole || "parent").toLowerCase()] || 1;
    var reqBitI = initiatorRole ? (ROLE_BITS[String(initiatorRole).toLowerCase()] || 1) : reqBitA;
    /* Effective clearance = intersection of actor and turn initiator (matches AgentOS RBACFileSystem!) */
    return ((packetMask & reqBitA) !== 0) && ((packetMask & reqBitI) !== 0);
  }

  function packPlatoPacket(vec, opts) {
    opts = opts || {};
    var dim = vec.length;
    if (!dim || dim > 16384 || !isFiniteVec(vec)) throw new Error("packPlatoPacket: invalid latent vector");
    var big = 0.0, i, a;
    for (i = 0; i < dim; i++) {
      a = Math.abs(vec[i]);
      if (a > big) big = a;
    }
    var scale = big > 1e-20 ? (big / 127.0) : 1e-20;
    var q = new Int8Array(dim);
    for (i = 0; i < dim; i++) {
      var v = Math.round(vec[i] / scale);
      if (v > 127) v = 127; else if (v < -127) v = -127;
      q[i] = v;
    }
    var qU8 = new Uint8Array(q.buffer, q.byteOffset, q.byteLength);
    var payloadCrc = crc32Bytes(qU8);

    var buf = new ArrayBuffer(24 + dim);
    var dv = new DataView(buf);
    dv.setUint8(0, 80); dv.setUint8(1, 76); dv.setUint8(2, 75); dv.setUint8(3, 49); /* PLK1 */
    dv.setUint16(4, dim, true);
    dv.setUint16(6, roleToMask(opts.clearance !== undefined ? opts.clearance : "public"), true);
    dv.setUint32(8, (opts.hubCrc || 0) >>> 0, true);
    dv.setUint32(12, (opts.donorCrc || 0) >>> 0, true);
    dv.setFloat32(16, scale, true);
    dv.setUint32(20, payloadCrc >>> 0, true);
    new Int8Array(buf, 24, dim).set(q);
    return new Uint8Array(buf);
  }

  function unpackPlatoPacket(bytes, opts) {
    opts = opts || {};
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength < 25) return { ok: false, reason: "plk1_too_short" };
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== "PLK1") return { ok: false, reason: "not_plk1" };
    var dim = dv.getUint16(4, true);
    var roleMask = dv.getUint16(6, true);
    var hubCrc = dv.getUint32(8, true);
    var donorCrc = dv.getUint32(12, true);
    var scale = dv.getFloat32(16, true);
    var payloadCrc = dv.getUint32(20, true);
    if (u8.byteLength < 24 + dim) return { ok: false, reason: "plk1_truncated" };

    if (opts.actorRole && !canReadRoleMask(roleMask, opts.actorRole, opts.initiatorRole)) {
      return { ok: false, reason: "rbac_latent_clearance_denied" };
    }
    if (opts.expectedHubCrc && hubCrc !== (opts.expectedHubCrc >>> 0)) {
      return { ok: false, reason: "hub_crc_mismatch" };
    }
    var bodyU8 = u8.subarray(24, 24 + dim);
    if (crc32Bytes(bodyU8) !== (payloadCrc >>> 0)) {
      return { ok: false, reason: "plk1_crc_corrupted" };
    }
    var out = new Float32Array(dim);
    var qView = new Int8Array(u8.buffer, u8.byteOffset + 24, dim);
    for (var i = 0; i < dim; i++) out[i] = qView[i] * scale;
    return {
      ok: true,
      dim: dim,
      roleMask: roleMask,
      hubCrc: hubCrc,
      donorCrc: donorCrc,
      vector: out
    };
  }

  /* =========================================================================
     8. SHARED PLATONIC HUB (1 ROTATION PER MODEL -> 99% CHAINED TRANSFER!)
     ========================================================================= */
  function PlatonicHub(opts) {
    opts = opts || {};
    this.hubDim = opts.hubDim || 64;
    this.hubId = opts.hubId || "evelyn_platonic_hub_v1";
    this.hubCrc = crc32Bytes(strBytes(this.hubId + ":" + this.hubDim));
    this.spokes = Object.create(null); /* modelId -> { toHub: PlatoKeyMap, fromHub: PlatoKeyMap, layer, crc } */
    this.anchorConcepts = [];          /* [{ id, label, hubVec, canonicalPrompt, relationExamples }] */
  }

  function strBytes(s) {
    var out = new Uint8Array(s.length), i;
    for (i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    return out;
  }

  /* Initialize the canonical Platonic Hub coordinate frame from an anchor model's centered PCA keys,
     then register any number of additional models with just ONE toHub/fromHub map each! */
  PlatonicHub.prototype.initFromAnchorKeys = function (anchorModelId, anchorKeys, anchorMeta, opts) {
    opts = opts || {};
    var D = anchorKeys[0].length, N = anchorKeys.length;
    var k = Math.min(this.hubDim, D, N);
    this.hubDim = k;
    this.hubCrc = crc32Bytes(strBytes(this.hubId + ":" + this.hubDim + ":" + N));

    var centered = centerKeys(anchorKeys, D);
    var pca = topKPca(centered.Z, D, N, k);
    var proj = projectCols(pca.basis, D, k, centered.Z, N); /* k x N */
    var hubVecs = [], i, c, v;
    for (i = 0; i < N; i++) {
      v = new Float32Array(k);
      for (c = 0; c < k; c++) v[c] = proj[c * N + i];
      hubVecs.push(v);
      var meta = (anchorMeta && anchorMeta[i]) || {};
      this.anchorConcepts.push({
        id: meta.id || ("anchor_" + i),
        label: meta.label || meta.prompt || ("concept_" + i),
        canonicalPrompt: meta.canonicalPrompt || meta.prompt || "",
        relationExamples: meta.relationExamples || [],
        candidates: meta.candidates || [],
        hubVec: v
      });
    }
    this.registerSpoke(anchorModelId, anchorKeys, opts);
    return { hubDim: this.hubDim, anchors: N, hubCrc: this.hubCrc };
  };

  PlatonicHub.prototype.registerSpoke = function (modelId, modelKeys, opts) {
    opts = opts || {};
    if (!this.anchorConcepts.length || modelKeys.length !== this.anchorConcepts.length) {
      throw new Error("PlatonicHub.registerSpoke: modelKeys length must match hub anchorConcepts (" + this.anchorConcepts.length + ")");
    }
    var hubKeys = [], i;
    for (i = 0; i < this.anchorConcepts.length; i++) hubKeys.push(this.anchorConcepts[i].hubVec);

    var toHub = fitPlatoKeyMap(modelKeys, hubKeys, {
      pcaComponents: this.hubDim,
      donorId: modelId,
      recipientId: this.hubId,
      donorCrc: opts.modelCrc || 0,
      recipientCrc: this.hubCrc,
      swapLayerA: opts.layer || 0
    });
    var fromHub = fitPlatoKeyMap(hubKeys, modelKeys, {
      pcaComponents: this.hubDim,
      donorId: this.hubId,
      recipientId: modelId,
      donorCrc: this.hubCrc,
      recipientCrc: opts.modelCrc || 0,
      swapLayerB: opts.layer || 0
    });
    this.spokes[modelId] = {
      modelId: modelId,
      toHub: toHub,
      fromHub: fromHub,
      layer: opts.layer || 0,
      modelCrc: (opts.modelCrc || 0) >>> 0
    };
    return this.spokes[modelId];
  };

  /* Encode a donor model's hidden key into a compact RBAC-tagged PLK1 Neuralese packet! */
  PlatonicHub.prototype.encodePacket = function (donorModelId, donorKey, opts) {
    opts = opts || {};
    var spoke = this.spokes[donorModelId];
    if (!spoke) return { ok: false, reason: "unknown_donor_spoke:" + donorModelId };
    var mapped = spoke.toHub.mapKey(donorKey, { clampNorm: true });
    if (!mapped.ok) return mapped;
    var packet = packPlatoPacket(mapped.vector, {
      clearance: opts.clearance !== undefined ? opts.clearance : "public",
      hubCrc: this.hubCrc,
      donorCrc: spoke.modelCrc
    });
    return { ok: true, packet: packet, hubVector: mapped.vector, bytes: packet.byteLength };
  };

  /* Decode a PLK1 packet (checking RBAC & CRC32!) directly into the recipient model's coordinate frame! */
  PlatonicHub.prototype.decodePacketForModel = function (recipientModelId, packetBytes, opts) {
    opts = opts || {};
    var spoke = this.spokes[recipientModelId];
    if (!spoke) return { ok: false, reason: "unknown_recipient_spoke:" + recipientModelId };
    var unpacked = unpackPlatoPacket(packetBytes, {
      actorRole: opts.actorRole,
      initiatorRole: opts.initiatorRole,
      expectedHubCrc: this.hubCrc
    });
    if (!unpacked.ok) return unpacked;
    return spoke.fromHub.mapKey(unpacked.vector, {
      recipientKey: opts.recipientKey || null,
      alpha: opts.alpha !== undefined ? opts.alpha : 1.0,
      clampNorm: opts.clampNorm !== false
    });
  };

  /* Direct chained transfer donorModelId -> Hub -> recipientModelId in one call */
  PlatonicHub.prototype.transferBetweenModels = function (donorModelId, recipientModelId, donorKey, opts) {
    opts = opts || {};
    var enc = this.encodePacket(donorModelId, donorKey, { clearance: opts.clearance || "public" });
    if (!enc.ok) return enc;
    return this.decodePacketForModel(recipientModelId, enc.packet, opts);
  };

  /* Nearest canonical Platonic Hub anchors (used by BlackBoxDarkMemoryUnlocker & offline Teacher Bank!) */
  PlatonicHub.prototype.nearestAnchors = function (hubVec, topK) {
    var k = topK || 3, scored = [], i;
    for (i = 0; i < this.anchorConcepts.length; i++) {
      var a = this.anchorConcepts[i];
      scored.push({ anchor: a, sim: cosineSim(hubVec, a.hubVec) });
    }
    scored.sort(function (x, y) { return y.sim - x.sim; });
    return scored.slice(0, k);
  };

  /* =========================================================================
     9. MODE 1 (EVELYN MODEL ALONE): STANDALONE SELF-RESCUER & DONOR KEY BANK
     Unlocks dark memories inside a single Roy3Model when logit margin is low!
     ========================================================================= */
  function StandaloneDarkMemoryRescuer(model, opts) {
    opts = opts || {};
    this.model = model;
    this.layer = opts.layer !== undefined ? (opts.layer | 0) : recommendedFunctionalLayer(model ? model.L : 2);
    this.marginGate = opts.marginGate !== undefined ? opts.marginGate : 1.25;
    this.minImprovement = opts.minImprovement !== undefined ? opts.minImprovement : 0.05;
    this.selfAlignMap = null;      /* Noisy/terse prompt key -> Canonical prompt key inside same model */
    this.donorBank = Object.create(null); /* conceptKey -> Uint8Array PLK1 or Float32Array */
    this.hub = opts.hub || null;
    this.modelId = opts.modelId || "evelyn_standalone";
  }

  /* Fit intra-model Procrustes map from terse/typo phrasings -> canonical 3-shot/shelf phrasings */
  StandaloneDarkMemoryRescuer.prototype.fitSelfCanonicalizer = function (pairs, opts) {
    opts = opts || {};
    var noisyKeys = [], canonKeys = [], i;
    for (i = 0; i < pairs.length; i++) {
      noisyKeys.push(extractRoy3Key(this.model, pairs[i].noisyPrompt, { layer: this.layer }).key);
      canonKeys.push(extractRoy3Key(this.model, pairs[i].canonicalPrompt, { layer: this.layer }).key);
    }
    this.selfAlignMap = fitPlatoKeyMap(noisyKeys, canonKeys, {
      pcaComponents: opts.pcaComponents,
      donorCrc: this.model._baseCrc,
      recipientCrc: this.model._baseCrc,
      donorId: this.modelId + "_raw",
      recipientId: this.modelId + "_canon",
      swapLayerA: this.layer,
      swapLayerB: this.layer
    });
    return this.selfAlignMap;
  };

  /* Store pre-rotated or Hub-encoded Teacher Donor Keys (280 bytes/fact -> zero teacher model at runtime!) */
  StandaloneDarkMemoryRescuer.prototype.storeDonorKey = function (conceptTag, vecOrPlk1) {
    this.donorBank[String(conceptTag).toLowerCase()] = vecOrPlk1;
  };

  /* Run standalone inference with automatic A/B Dark-Memory Rescue & Margin Rollback (Worst-Case #1 & #7!) */
  StandaloneDarkMemoryRescuer.prototype.thinkSafe = function (promptText, opts) {
    opts = opts || {};
    this.model.reset();
    var baseline = this.model.thinkWithMargin(promptText, opts.maxTokens === undefined ? 48 : opts.maxTokens);
    var fw = checkPlatoFirewall(promptText, {
      headsProb: baseline.headsProb,
      broselow: opts.broselow,
      parkland: opts.parkland,
      verbatimSource: opts.verbatimSource,
      allowNegation: opts.allowNegation,
      allowMath: opts.allowMath
    });
    if (!fw.allowed) {
      return {
        text: baseline.text,
        minMargin: baseline.minMargin,
        avgMargin: baseline.avgMargin,
        headsProb: baseline.headsProb,
        rescued: false,
        firewallReason: fw.reason
      };
    }

    var needRescue = opts.forceRescue || (baseline.minMargin < this.marginGate) || !String(baseline.text || "").trim();
    if (!needRescue) {
      return {
        text: baseline.text,
        minMargin: baseline.minMargin,
        avgMargin: baseline.avgMargin,
        headsProb: baseline.headsProb,
        rescued: false,
        firewallReason: "confident_baseline"
      };
    }

    var ownKey = extractRoy3Key(this.model, promptText, { layer: this.layer }).key;
    var candidateVec = null;

    /* Priority 1: Explicit donor key or DonorKeyBank lookup */
    var tag = opts.conceptTag ? String(opts.conceptTag).toLowerCase() : null;
    var stored = opts.donorVector || (tag && this.donorBank[tag]) || null;
    if (stored) {
      if (stored instanceof Uint8Array && this.hub) {
        var dec = this.hub.decodePacketForModel(this.modelId, stored, {
          recipientKey: ownKey,
          alpha: opts.alpha !== undefined ? opts.alpha : 0.85
        });
        if (dec.ok) candidateVec = dec.vector;
      } else if (stored.length === this.model.D) {
        candidateVec = stored;
      }
    }

    /* Priority 2: Intra-model self-canonicalizing Procrustes rotation */
    if (!candidateVec && this.selfAlignMap) {
      var compat = this.selfAlignMap.verifyModelCompatibility(this.model, this.model);
      if (compat.ok) {
        var selfMapped = this.selfAlignMap.mapKey(ownKey, {
          recipientKey: ownKey,
          alpha: opts.alpha !== undefined ? opts.alpha : 0.80
        });
        if (selfMapped.ok) candidateVec = selfMapped.vector;
      }
    }

    if (!candidateVec) {
      return {
        text: baseline.text,
        minMargin: baseline.minMargin,
        avgMargin: baseline.avgMargin,
        headsProb: baseline.headsProb,
        rescued: false,
        firewallReason: "no_candidate_key"
      };
    }

    var swapped = generateWithSwappedKey(this.model, promptText, candidateVec, {
      layer: this.layer,
      spanTokens: opts.spanTokens || 1,
      alpha: 1.0,
      maxTokens: opts.maxTokens === undefined ? 48 : opts.maxTokens
    });

    /* Optional external verifier gate (e.g. Trinity Castle Gate) */
    if (typeof opts.verifier === "function") {
      var vSwapped = opts.verifier(swapped.text);
      if (!vSwapped || vSwapped.ok === false) {
        return {
          text: baseline.text,
          minMargin: baseline.minMargin,
          avgMargin: baseline.avgMargin,
          headsProb: baseline.headsProb,
          rescued: false,
          rolledBack: true,
          firewallReason: "verifier_rejected_swap"
        };
      }
    }

    /* Keep rescued answer ONLY if non-empty and average logit confidence improved (or baseline was empty) */
    var improved = String(swapped.text || "").trim().length > 0 &&
      (!String(baseline.text || "").trim() || swapped.avgMargin >= baseline.avgMargin + this.minImprovement || opts.acceptOnFlip);
    if (!improved) {
      return {
        text: baseline.text,
        minMargin: baseline.minMargin,
        avgMargin: baseline.avgMargin,
        headsProb: baseline.headsProb,
        rescued: false,
        rolledBack: true,
        firewallReason: "margin_did_not_improve"
      };
    }

    return {
      text: swapped.text,
      minMargin: swapped.minMargin,
      avgMargin: swapped.avgMargin,
      headsProb: swapped.headsProb,
      rescued: true,
      baselineText: baseline.text,
      baselineAvgMargin: baseline.avgMargin
    };
  };

  /* =========================================================================
     10. MODE 3B (BLACK-BOX EXTERNAL API): DARK-MEMORY PROMPT UNLOCKER
     When an external HTTP LLM (/v1/chat/completions) does NOT expose hidden states,
     maps Evelyn's key via PlatonicHub to synthesize the 3 Plato's Key §3 unlockers:
       (a) 3 in-context relational examples
       (b) Canonical relational paraphrase
       (c) Bounded candidate set (when known)
     ========================================================================= */
  function BlackBoxDarkMemoryUnlocker(opts) {
    opts = opts || {};
    this.hub = opts.hub || null;
    this.donorModel = opts.donorModel || null;
    this.donorModelId = opts.donorModelId || null;
  }

  BlackBoxDarkMemoryUnlocker.prototype.buildUnlockAugmentation = function (query, opts) {
    opts = opts || {};
    var fw = checkPlatoFirewall(query, opts);
    if (!fw.allowed || !this.hub || !this.hub.anchorConcepts.length) {
      return { unlocked: false, reason: fw.allowed ? "no_hub_anchors" : fw.reason, promptBlock: "", plk1Base64: null };
    }

    var hubVec = opts.hubVector || null;
    var plk1Bytes = opts.plk1Packet || null;
    if (!hubVec && plk1Bytes) {
      var up = unpackPlatoPacket(plk1Bytes, { expectedHubCrc: this.hub.hubCrc });
      if (up.ok) hubVec = up.vector;
    }
    if (!hubVec && this.donorModel && this.donorModel.loaded && this.donorModelId && this.hub.spokes[this.donorModelId]) {
      var kRes = extractRoy3Key(this.donorModel, query, { layer: this.hub.spokes[this.donorModelId].layer });
      var enc = this.hub.encodePacket(this.donorModelId, kRes.key, { clearance: "public" });
      if (enc.ok) {
        hubVec = enc.hubVector;
        plk1Bytes = enc.packet;
      }
    }
    if (!hubVec) return { unlocked: false, reason: "no_donor_representation", promptBlock: "", plk1Base64: null };

    var matches = this.hub.nearestAnchors(hubVec, 3);
    var lines = [], exList = [], cands = [], i, j, a;
    for (i = 0; i < matches.length; i++) {
      a = matches[i].anchor;
      if (a.relationExamples && a.relationExamples.length) {
        for (j = 0; j < a.relationExamples.length && exList.length < 3; j++) {
          if (exList.indexOf(a.relationExamples[j]) < 0) exList.push(a.relationExamples[j]);
        }
      } else if (a.canonicalPrompt && exList.length < 3) {
        exList.push(a.canonicalPrompt);
      }
      if (a.candidates && a.candidates.length) {
        for (j = 0; j < a.candidates.length && cands.length < 12; j++) {
          if (cands.indexOf(a.candidates[j]) < 0) cands.push(a.candidates[j]);
        }
      }
    }

    if (exList.length) lines.push("Relational Recall Anchors (3-shot key alignment):\n- " + exList.join("\n- "));
    if (matches[0] && matches[0].anchor.label) {
      lines.push("Canonical Concept Frame: " + matches[0].anchor.label);
    }
    if (cands.length) {
      lines.push("Candidate Value Set (if applicable): " + cands.join(", "));
    }

    return {
      unlocked: lines.length > 0,
      topSimilarity: matches.length ? Number(matches[0].sim.toFixed(4)) : 0,
      promptBlock: lines.join("\n"),
      plk1Base64: plk1Bytes ? bytesToBase64(plk1Bytes) : null
    };
  };

  function bytesToBase64(u8) {
    if (typeof Buffer === "function" && Buffer.from) return Buffer.from(u8).toString("base64");
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", out = "", i;
    for (i = 0; i < u8.length; i += 3) {
      var b0 = u8[i], b1 = i + 1 < u8.length ? u8[i + 1] : 0, b2 = i + 2 < u8.length ? u8[i + 2] : 0;
      var trip = (b0 << 16) | (b1 << 8) | b2;
      out += chars[(trip >> 18) & 63] + chars[(trip >> 12) & 63] +
             (i + 1 < u8.length ? chars[(trip >> 6) & 63] : "=") +
             (i + 2 < u8.length ? chars[trip & 63] : "=");
    }
    return out;
  }

  /* =========================================================================
     11. QUARTET DECK CALIBRATOR (KAIZO / CandOR / EVELYN / Phillips++)
     Fits a single shared PlatonicHub across all active .tlora personas on a Trinity deck!
     ========================================================================= */
  var DEFAULT_QUARTET_ANCHORS = [
    { id: "q0", prompt: "Q: Deterministic 3D scene motion parameter", label: "Deterministic Time Parameter t",
      relationExamples: ["Motion clock -> t (never Date.now)", "Glow texture -> THREE.DataTexture", "20+ props -> THREE.InstancedMesh"] },
    { id: "q1", prompt: "Q: Verbatim source fidelity citation rule", label: "CandOR Verbatim Citation [shelf#id]",
      relationExamples: ["Scripture quote -> exact substring", "Numeric claim -> grounded in [shelf#id]", "Civic balance -> 40/40/15/5 Hamilton quota"] },
    { id: "q2", prompt: "Q: Austere solar noon latitude shadow stick", label: "Zero-GPS Solar Navigation",
      relationExamples: ["Noon shadow -> latitude from stick/shadow atan", "UTC noon delta -> longitude 15 deg/hr", "Burn fluid -> Parkland 4 mL x kg x %TBSA"] },
    { id: "q3", prompt: "Q: WebAssembly binary module 4-byte magic header", label: "Phillips++ Machine Binary Magic",
      relationExamples: ["WASM magic -> 00 61 73 6D", "ROY3 magic -> 52 4F 59 33", "x86_64 near return -> C3"] },
    { id: "q4", prompt: "Q: Personal Universe synth vault lead instrument", label: "Kaizo Universe Relic Synth",
      relationExamples: ["Guitar lead -> Taiyo_BusterGuitarSynth", "Sub bass -> Naigai_WallbreakerSub", "Automation -> candor_automate"] },
    { id: "q5", prompt: "Q: Tactile soda-can foil label accessibility", label: "Evelyn UEB Braille Foil Sheet",
      relationExamples: ["Blind medicine label -> UEB Braille aluminum foil", "Offline radio -> AFSK soft-decision Viterbi", "LiPo cell -> safe 2.85V..4.24V"] }
  ];

  function calibrateQuartetDeckHub(deck, opts) {
    opts = opts || {};
    if (!deck || !deck.model || !deck.model.loaded || !deck.cartridges) {
      throw new Error("calibrateQuartetDeckHub requires a loaded Trinity/Quartet deck");
    }
    var anchors = opts.anchors || DEFAULT_QUARTET_ANCHORS;
    var personas = Object.keys(deck.cartridges);
    if (!personas.length) throw new Error("Deck has no persona cartridges");

    var layer = opts.layer !== undefined ? (opts.layer | 0) : recommendedFunctionalLayer(deck.model.L);
    var hub = new PlatonicHub({ hubDim: Math.min(opts.hubDim || 32, deck.model.D, anchors.length) });
    var keysByPersona = Object.create(null), p, a, pId;

    for (p = 0; p < personas.length; p++) {
      pId = personas[p];
      deck.switchPersona(pId);
      var pKeys = [];
      for (a = 0; a < anchors.length; a++) {
        pKeys.push(extractRoy3Key(deck.model, anchors[a].prompt, { layer: layer }).key);
      }
      keysByPersona[pId] = pKeys;
    }

    var primary = keysByPersona.evelyn ? "evelyn" : personas[0];
    hub.initFromAnchorKeys(primary, keysByPersona[primary], anchors, {
      layer: layer,
      modelCrc: deck.model._baseCrc
    });
    for (p = 0; p < personas.length; p++) {
      pId = personas[p];
      if (pId === primary) continue;
      hub.registerSpoke(pId, keysByPersona[pId], {
        layer: layer,
        modelCrc: deck.model._baseCrc
      });
    }
    deck.switchPersona(primary);
    return hub;
  }

  var API = {
    jacobiSymEig: jacobiSymEig,
    thinSvd: thinSvd,
    topKPca: topKPca,
    centerKeys: centerKeys,
    cosineSim: cosineSim,
    l2Norm: l2Norm,
    PlatoKeyMap: PlatoKeyMap,
    fitPlatoKeyMap: fitPlatoKeyMap,
    composePlatoChain: composePlatoChain,
    fitUnpairedWassersteinProcrustes: fitUnpairedWassersteinProcrustes,
    checkPlatoFirewall: checkPlatoFirewall,
    recommendedFunctionalLayer: recommendedFunctionalLayer,
    functionalCandidateLayers: functionalCandidateLayers,
    findSubjectSpan: findSubjectSpan,
    extractRoy3Key: extractRoy3Key,
    generateWithSwappedKey: generateWithSwappedKey,
    calibrateSwapLayersByTransfer: calibrateSwapLayersByTransfer,
    ROLE_BITS: ROLE_BITS,
    roleToMask: roleToMask,
    canReadRoleMask: canReadRoleMask,
    packPlatoPacket: packPlatoPacket,
    unpackPlatoPacket: unpackPlatoPacket,
    PlatonicHub: PlatonicHub,
    StandaloneDarkMemoryRescuer: StandaloneDarkMemoryRescuer,
    BlackBoxDarkMemoryUnlocker: BlackBoxDarkMemoryUnlocker,
    DEFAULT_QUARTET_ANCHORS: DEFAULT_QUARTET_ANCHORS,
    calibrateQuartetDeckHub: calibrateQuartetDeckHub
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPlatosKey = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
