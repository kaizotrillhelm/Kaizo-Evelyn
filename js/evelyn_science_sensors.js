/* evelyn_science_sensors.js
 * Zero-Dependency ES5 Acoustic, Optical, Structural, Astronomical & Earth Physics Suite.
 * Includes Audit Passes 1-4 fixes:
 *  - Sub-sample parabolic interpolation around GCC-PHAT peak (pinpointPipeLeakMeters)
 *  - Tropic-safe solar declination + Spencer Equation-of-Time (solveZeroGpsSolarLatLon)
 *  - Optometric minus-cylinder axis transposition (measureEyeglassPrescription)
 */
(function (root) {
  "use strict";

  function fftRadix2(re, im, inverse) {
    var n = re.length, i, j = 0, bit, len, ang, wlenRe, wlenIm, wRe, wIm, uRe, uIm, vRe, vIm, tmp;
    for (i = 1; i < n; i++) {
      bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        tmp = re[i]; re[i] = re[j]; re[j] = tmp;
        tmp = im[i]; im[i] = im[j]; im[j] = tmp;
      }
    }
    for (len = 2; len <= n; len <<= 1) {
      ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
      wlenRe = Math.cos(ang); wlenIm = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        wRe = 1; wIm = 0;
        for (j = 0; j < (len >> 1); j++) {
          uRe = re[i + j]; uIm = im[i + j];
          vRe = re[i + j + (len >> 1)] * wRe - im[i + j + (len >> 1)] * wIm;
          vIm = re[i + j + (len >> 1)] * wIm + im[i + j + (len >> 1)] * wRe;
          re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
          re[i + j + (len >> 1)] = uRe - vRe; im[i + j + (len >> 1)] = uIm - vIm;
          tmp = wRe * wlenRe - wIm * wlenIm;
          wIm = wRe * wlenIm + wIm * wlenRe;
          wRe = tmp;
        }
      }
    }
    if (inverse) {
      for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
  }

  /* 1. BAT-SONAR, WELL SOUNDER, SUB-SAMPLE PIPE LEAK GCC-PHAT, STRUCTURAL SEISMOGRAPH */
  var BatSonarAndWellSounder = {
    measureDistanceSonarCm: function (txChirp, rxEcho, sampleRate, tempC) {
      var sr = sampleRate || 48000;
      var speedOfSound = 331.3 + 0.606 * (tempC === undefined ? 20 : tempC);
      var N = 1;
      while (N < txChirp.length + rxEcho.length) N <<= 1;
      var aRe = new Float64Array(N), aIm = new Float64Array(N);
      var bRe = new Float64Array(N), bIm = new Float64Array(N);
      aRe.set(rxEcho); bRe.set(txChirp);
      fftRadix2(aRe, aIm, false); fftRadix2(bRe, bIm, false);
      var k, r, im;
      for (k = 0; k < N; k++) {
        r = aRe[k] * bRe[k] + aIm[k] * bIm[k];
        im = aIm[k] * bRe[k] - aRe[k] * bIm[k];
        aRe[k] = r; aIm[k] = im;
      }
      fftRadix2(aRe, aIm, true);
      var bestLag = 0, bestPeak = -1e18;
      var minLag = Math.floor((0.12 * 2 / speedOfSound) * sr);
      var maxLag = Math.min(N >> 1, Math.floor((12.0 * 2 / speedOfSound) * sr));
      for (k = minLag; k <= maxLag; k++) {
        if (aRe[k] > bestPeak) { bestPeak = aRe[k]; bestLag = k; }
      }
      var distMeters = (bestLag / sr) * speedOfSound * 0.5;
      return { distanceCm: Number((distMeters * 100).toFixed(1)), lagSamples: bestLag };
    },
    wellWaterDepthFromResonance: function (fundamentalClosedPipeHz, tempC) {
      var c = 331.3 + 0.606 * (tempC === undefined ? 20 : tempC);
      return { depthMeters: Number((c / (4 * fundamentalClosedPipeHz)).toFixed(2)) };
    }
  };

  /* Pass-2 Fix 4: Sub-sample parabolic GCC-PHAT pipe leak pinpointer */
  function pinpointPipeLeakMeters(micA, micB, pipeLengthM, waveSpeedMps, sampleRate) {
    var N = 1;
    while (N < micA.length * 2) N <<= 1;
    var aRe = new Float64Array(N), aIm = new Float64Array(N);
    var bRe = new Float64Array(N), bIm = new Float64Array(N);
    aRe.set(micA); bRe.set(micB);
    fftRadix2(aRe, aIm, false); fftRadix2(bRe, bIm, false);
    var k, r, im, mag;
    for (k = 0; k < N; k++) {
      r = aRe[k] * bRe[k] + aIm[k] * bIm[k];
      im = aIm[k] * bRe[k] - aRe[k] * bIm[k];
      mag = Math.sqrt(r * r + im * im) + 1e-12;
      aRe[k] = r / mag; aIm[k] = im / mag;
    }
    fftRadix2(aRe, aIm, true);
    var bestShift = 0, bestVal = -1e9, s, idx;
    for (s = -(N >> 2); s < (N >> 2); s++) {
      idx = (s + N) % N;
      if (aRe[idx] > bestVal) { bestVal = aRe[idx]; bestShift = s; }
    }
    var idxM1 = (bestShift - 1 + N) % N;
    var idx0  = (bestShift + N) % N;
    var idxP1 = (bestShift + 1 + N) % N;
    var y1 = aRe[idxM1], y2 = aRe[idx0], y3 = aRe[idxP1];
    var denom = (y1 - 2 * y2 + y3);
    var fracShift = Math.abs(denom) > 1e-12 ? 0.5 * (y1 - y3) / denom : 0;
    if (fracShift > 0.5) fracShift = 0.5;
    if (fracShift < -0.5) fracShift = -0.5;

    var deltaT = (bestShift + fracShift) / sampleRate;
    var distFromA = 0.5 * (pipeLengthM + waveSpeedMps * deltaT);
    return {
      leakDistanceFromAMeters: Number(Math.max(0, Math.min(pipeLengthM, distFromA)).toFixed(3)),
      timeDelayMs: Number((deltaT * 1000).toFixed(4))
    };
  }

  function evaluateStructuralSeismograph(preQuakeAccel, postQuakeAccel, sampleRate) {
    function dominantHz(sig) {
      var N = 1;
      while (N < sig.length) N <<= 1;
      var re = new Float64Array(N), im = new Float64Array(N);
      re.set(sig.subarray(0, Math.min(sig.length, N)));
      fftRadix2(re, im, false);
      var bestK = 1, bestP = -1, k, p;
      for (k = 1; k < (N >> 1); k++) {
        p = re[k] * re[k] + im[k] * im[k];
        if (p > bestP) { bestP = p; bestK = k; }
      }
      return (bestK * sampleRate) / N;
    }
    var f0 = dominantHz(preQuakeAccel);
    var f1 = dominantHz(postQuakeAccel);
    var stiffnessRatio = (f1 * f1) / (f0 * f0 + 1e-9);
    var stiffnessLossPct = Math.max(0, (1 - stiffnessRatio) * 100);
    return {
      preHz: Number(f0.toFixed(2)),
      postHz: Number(f1.toFixed(2)),
      stiffnessLossPct: Number(stiffnessLossPct.toFixed(1)),
      hazardAlert: stiffnessLossPct >= 18 ? "EVACUATE_STRUCTURAL_STIFFNESS_DROP" : "NOMINAL"
    };
  }

  /* 2. BIO-ACOUSTICS, MATERIAL TAP, GRAIN WEEVIL, UXO DECAY, SPEECH FORMANTS + DAF */
  var BioAndMaterialAcoustics = {
    analyzeTapMaterialAndPitch: function (pcm, sampleRate, targetConcertA) {
      var N = 1;
      while (N < pcm.length) N <<= 1;
      var re = new Float64Array(N), im = new Float64Array(N);
      re.set(pcm);
      fftRadix2(re, im, false);
      var bestK = 1, bestM = 0, k, m;
      for (k = 2; k < (N >> 1); k++) {
        m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        if (m > bestM) { bestM = m; bestK = k; }
      }
      var f = (bestK * sampleRate) / N;
      var a4 = targetConcertA || 440;
      var midi = Math.round(69 + 12 * (Math.log(f / a4) / Math.LN2));
      var idealHz = a4 * Math.pow(2, (midi - 69) / 12);
      var centsOff = 1200 * (Math.log(f / idealHz) / Math.LN2);
      var half = pcm.length >> 1, e1 = 0, e2 = 0, i;
      for (i = 0; i < half; i++) e1 += pcm[i] * pcm[i];
      for (i = half; i < pcm.length; i++) e2 += pcm[i] * pcm[i];
      var dampingRatio = e2 / (e1 + 1e-9);
      return {
        peakHz: Number(f.toFixed(2)),
        nearestMidi: midi,
        centsError: Number(centsOff.toFixed(1)),
        dampingRatio: Number(dampingRatio.toFixed(4)),
        honeycombDelaminated: dampingRatio < 0.015
      };
    },
    inspectGrainAcousticAndMoisture: function (grainMicPcm, emptyCupRingHz, filledCupRingHz) {
      var sum2 = 0, sum4 = 0, n = grainMicPcm.length, i, x;
      for (i = 0; i < n; i++) { x = grainMicPcm[i]; sum2 += x * x; sum4 += x * x * x * x; }
      var variance = sum2 / n + 1e-12;
      var kurtosis = (sum4 / n) / (variance * variance);
      var shiftRatio = (emptyCupRingHz - filledCupRingHz) / (emptyCupRingHz + 1e-9);
      var estMoisturePct = 8.0 + shiftRatio * 42.0;
      return {
        impulseKurtosis: Number(kurtosis.toFixed(2)),
        hiddenWeevilDetected: kurtosis > 5.5,
        estimatedMoisturePct: Number(estMoisturePct.toFixed(1)),
        moldRisk: estMoisturePct > 14.0
      };
    },
    classifyEcoSentinel: function (dominantHz, harmonicSpacingHz) {
      if (dominantHz >= 95 && dominantHz <= 165 && harmonicSpacingHz > 80) return "ILLEGAL_CHAINSAW_ALERT";
      if (dominantHz >= 210 && dominantHz <= 290) return "BEEHIVE_SWARM_PRECURSOR";
      if (dominantHz >= 380 && dominantHz <= 620) return "AEDES_ANOPHELES_WINGBEAT";
      return "AMBIENT_FOREST";
    },
    buildUxoDecayMap: function (gridReadings) {
      var map = [], i, g, tau;
      for (i = 0; i < gridReadings.length; i++) {
        g = gridReadings[i];
        tau = -g.dtUs / Math.log(Math.max(1e-6, g.vLate / (g.vEarly + 1e-9)));
        map.push({ xCm: g.xCm, yCm: g.yCm, decayTauUs: Number(tau.toFixed(1)), metallicAnomaly: tau > 45 });
      }
      return map;
    },
    analyzeSpeechFormantsAndDaf: function (vowelF1Hz, vowelF2Hz, incomingFrame, delayRing, ringState, sampleRate) {
      var tongueHeight = Math.max(0, Math.min(1, 1 - (vowelF1Hz - 250) / 650));
      var tongueFrontness = Math.max(0, Math.min(1, (vowelF2Hz - 800) / 1600));
      var delaySamples = Math.floor((sampleRate || 16000) * 0.050);
      var out = new Float32Array(incomingFrame.length), i, readPos;
      for (i = 0; i < incomingFrame.length; i++) {
        readPos = (ringState.writePos - delaySamples + delayRing.length) % delayRing.length;
        out[i] = delayRing[readPos];
        delayRing[ringState.writePos] = incomingFrame[i];
        ringState.writePos = (ringState.writePos + 1) % delayRing.length;
      }
      return { tongueHeight01: Number(tongueHeight.toFixed(2)), tongueFrontness01: Number(tongueFrontness.toFixed(2)), dafAudioOut: out };
    }
  };

  /* 3. OPTICAL INSTRUMENTS: GRAY-CODE 3D, RTI NORMALS, COLORIMETRIC, MINUS-CYL LENSOMETER, STROBE */
  var OpticalInstruments = {
    reconstructGrayCodeDepth: function (grayBitPlanes, projectorBaselineMm, focalPx) {
      var nPixels = grayBitPlanes[0].length, bits = grayBitPlanes.length;
      var depthMm = new Float32Array(nPixels), p, b, gray, bin, g;
      for (p = 0; p < nPixels; p++) {
        gray = 0;
        for (b = 0; b < bits; b++) gray = (gray << 1) | (grayBitPlanes[b][p] ? 1 : 0);
        bin = gray;
        for (g = gray >> 1; g > 0; g >>= 1) bin ^= g;
        var disparity = Math.max(0.5, bin - (p % (1 << bits)) * 0.15);
        depthMm[p] = (projectorBaselineMm * focalPx) / disparity;
      }
      return depthMm;
    },
    solveRtiSurfaceNormals: function (lightDirsXYZ, pixelIntensitiesPerLight) {
      var sxx = 0, sxy = 0, sxz = 0, syy = 0, syz = 0, szz = 0;
      var bx = 0, by = 0, bz = 0, i, L, I;
      for (i = 0; i < lightDirsXYZ.length; i++) {
        L = lightDirsXYZ[i]; I = pixelIntensitiesPerLight[i];
        sxx += L[0] * L[0]; sxy += L[0] * L[1]; sxz += L[0] * L[2];
        syy += L[1] * L[1]; syz += L[1] * L[2]; szz += L[2] * L[2];
        bx += L[0] * I; by += L[1] * I; bz += L[2] * I;
      }
      var nx = bx / (sxx + 1e-9), ny = by / (syy + 1e-9), nz = bz / (szz + 1e-9);
      var len = Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-9;
      return [Number((nx / len).toFixed(4)), Number((ny / len).toFixed(4)), Number((nz / len).toFixed(4))];
    },
    readColorimetricAndSmokePm25: function (sampleRgb, whiteCardRgb, darkBeamScatterRatio) {
      var r = sampleRgb[0] / Math.max(1, whiteCardRgb[0]);
      var g = sampleRgb[1] / Math.max(1, whiteCardRgb[1]);
      var b = sampleRgb[2] / Math.max(1, whiteCardRgb[2]);
      var pH = 4.5 + (b - r) * 4.2;
      var pm25 = Math.max(0, darkBeamScatterRatio * 380);
      return {
        calibratedReflectance: [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))],
        estimatedSoilPh: Number(Math.max(3.5, Math.min(9.0, pH)).toFixed(2)),
        estimatedPm25UgM3: Number(pm25.toFixed(1))
      };
    },
    /* Pass-4 Fix 10: Standard optometric minus-cylinder Rx transposition */
    measureEyeglassPrescription: function (gridPitchMm, magnifiedPitchXMm, magnifiedPitchYMm, lensToGridMeters, steepAxisDeg) {
      var mx = magnifiedPitchXMm / gridPitchMm;
      var my = magnifiedPitchYMm / gridPitchMm;
      var powerX = (1 - 1 / mx) / lensToGridMeters;
      var powerY = (1 - 1 / my) / lensToGridMeters;
      var sph = Math.round(powerX * 4) / 4;
      var cyl = Math.round((powerY - powerX) * 4) / 4;
      var axis = (steepAxisDeg === undefined ? 180 : steepAxisDeg) % 180;
      if (cyl > 0) {
        sph = Math.round((sph + cyl) * 4) / 4;
        cyl = -cyl;
        axis = (axis + 90) % 180;
      }
      if (axis === 0 && cyl !== 0) axis = 180;
      return {
        sphereDiopters: sph,
        cylinderDiopters: cyl,
        axisDeg: cyl === 0 ? 0 : axis
      };
    },
    stroboscopicRpmFreezeHz: function (estimatedRpm, subHarmonicDivisor) {
      var div = subHarmonicDivisor || 1;
      return { flashHz: Number(((estimatedRpm / 60) / div).toFixed(3)), harmonicCheckHz: Number(((estimatedRpm / 60) * 2).toFixed(3)) };
    }
  };

  /* 4. ZERO-GPS SOLAR, SQUALL, PASSIVE HOME, PELTON HYDRO, MOLECULAR TOUCH, FLOOD DIJKSTRA */
  var NavigationAndEarthPhysics = {
    /* Pass-3 Fix 2: Tropic-safe zenith sign + Spencer Equation of Time */
    solveZeroGpsSolarLatLon: function (stickHeightCm, noonShadowCm, sunSouthOfZenith, utcNoonHours, dayOfYear) {
      if (typeof dayOfYear === "undefined") {
        dayOfYear = utcNoonHours;
        utcNoonHours = sunSouthOfZenith;
        sunSouthOfZenith = true;
      }
      var B = (2 * Math.PI * (dayOfYear - 1)) / 365.0;
      var declDeg = (180 / Math.PI) * (
        0.006918 - 0.399912 * Math.cos(B) + 0.070257 * Math.sin(B) -
        0.006758 * Math.cos(2 * B) + 0.000907 * Math.sin(2 * B) -
        0.002697 * Math.cos(3 * B) + 0.00148 * Math.sin(3 * B)
      );
      var eotHours = (229.18 / 60.0) * (
        0.000075 + 0.001868 * Math.cos(B) - 0.032077 * Math.sin(B) -
        0.014615 * Math.cos(2 * B) - 0.040849 * Math.sin(2 * B)
      );
      var zenithDeg = Math.atan2(Math.abs(noonShadowCm), stickHeightCm) * (180 / Math.PI);
      var lat = sunSouthOfZenith ? (declDeg + zenithDeg) : (declDeg - zenithDeg);
      var lon = (12.0 - (utcNoonHours + eotHours)) * 15.0;
      while (lon > 180) lon -= 360;
      while (lon < -180) lon += 360;
      return { latitudeDeg: Number(lat.toFixed(3)), longitudeDeg: Number(lon.toFixed(3)), equationOfTimeMin: Number((eotHours * 60).toFixed(2)) };
    },
    checkSquallAndWaypoint: function (hPa3HoursAgo, hPaNow, lat1, lon1, lat2, lon2) {
      var drop = hPa3HoursAgo - hPaNow;
      var toRad = Math.PI / 180;
      var dLon = (lon2 - lon1) * toRad;
      var y = Math.sin(dLon) * Math.cos(lat2 * toRad);
      var x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) - Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos(dLon);
      var brng = ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
      return { pressureDrop3hHpa: Number(drop.toFixed(1)), squallWarning: drop >= 4.0, returnBearingDeg: Number(brng.toFixed(1)) };
    },
    solvePassiveHomeAndRainwater: function (latitudeDeg, windowHeightM, roofAreaM2, monthlyRainMm, dailyNeedLiters) {
      var summerSunAlt = 90 - Math.abs(latitudeDeg) + 23.45;
      var overhangM = windowHeightM / Math.tan(Math.min(85, summerSunAlt) * Math.PI / 180);
      var deficit = 0, maxDeficit = 0, m;
      for (m = 0; m < monthlyRainMm.length; m++) {
        var inflow = roofAreaM2 * monthlyRainMm[m] * 0.85;
        var outflow = dailyNeedLiters * 30;
        deficit = Math.max(0, deficit + outflow - inflow);
        if (deficit > maxDeficit) maxDeficit = deficit;
      }
      return { optimalEaveOverhangM: Number(overhangM.toFixed(2)), requiredCisternLiters: Math.ceil(maxDeficit) };
    },
    designMicroHydroPelton: function (grossHeadM, flowLitersPerSec, pipeLossFactor) {
      var netHead = grossHeadM * (1 - (pipeLossFactor || 0.08));
      var qM3s = flowLitersPerSec / 1000;
      var powerWatts = 9.81 * 1000 * qM3s * netHead * 0.72;
      var jetVel = 0.97 * Math.sqrt(2 * 9.81 * netHead);
      var jetArea = qM3s / (jetVel + 1e-9);
      var nozzleDiaMm = Math.sqrt((4 * jetArea) / Math.PI) * 1000;
      return { electricalWatts: Math.round(powerWatts), nozzleDiameterMm: Number(nozzleDiaMm.toFixed(1)), runnerPitchSpeedMps: Number((0.46 * jetVel).toFixed(2)) };
    },
    stepMolecularTouch: function (atoms, dt) {
      var n = atoms.length, forces = [], i, j, dx, dy, r2, invR2, invR6, fMag;
      for (i = 0; i < n; i++) forces.push([0, 0]);
      for (i = 0; i < n; i++) {
        for (j = i + 1; j < n; j++) {
          dx = atoms[j].x - atoms[i].x; dy = atoms[j].y - atoms[i].y;
          r2 = Math.max(0.25, dx * dx + dy * dy);
          invR2 = 1.0 / r2;
          invR6 = invR2 * invR2 * invR2;
          fMag = 24 * (2 * invR6 * invR6 - invR6) * invR2 + (atoms[i].q * atoms[j].q) * invR2;
          forces[i][0] -= fMag * dx; forces[i][1] -= fMag * dy;
          forces[j][0] += fMag * dx; forces[j][1] += fMag * dy;
        }
      }
      for (i = 0; i < n; i++) {
        atoms[i].vx = (atoms[i].vx + forces[i][0] * dt) * 0.96;
        atoms[i].vy = (atoms[i].vy + forces[i][1] * dt) * 0.96;
        atoms[i].x += atoms[i].vx * dt; atoms[i].y += atoms[i].vy * dt;
      }
      return atoms;
    },
    planFloodEvacuationStaging: function (nodes, roads, riverStageMeters) {
      var adj = Object.create(null), i, e;
      for (i = 0; i < nodes.length; i++) adj[nodes[i]] = [];
      var floodedRoads = [];
      for (i = 0; i < roads.length; i++) {
        e = roads[i];
        if (e.deckElevM <= riverStageMeters) { floodedRoads.push(e.id); continue; }
        adj[e.from].push({ to: e.to, mins: e.mins });
        adj[e.to].push({ to: e.from, mins: e.mins });
      }
      var dist = Object.create(null), visited = Object.create(null);
      for (i = 0; i < nodes.length; i++) dist[nodes[i]] = 1e9;
      dist[nodes[0]] = 0;
      for (i = 0; i < nodes.length; i++) {
        var u = null, best = 1e9, k;
        for (k = 0; k < nodes.length; k++) if (!visited[nodes[k]] && dist[nodes[k]] < best) { best = dist[nodes[k]]; u = nodes[k]; }
        if (!u) break;
        visited[u] = true;
        var list = adj[u];
        for (k = 0; k < list.length; k++) {
          if (dist[u] + list[k].mins < dist[list[k].to]) dist[list[k].to] = dist[u] + list[k].mins;
        }
      }
      var isolatedZones = [];
      for (i = 0; i < nodes.length; i++) if (dist[nodes[i]] >= 1e9) isolatedZones.push(nodes[i]);
      return { floodedRoads: floodedRoads, isolatedZonesNeedPreStageAmbulance: isolatedZones, travelMinutesFromHospital: dist };
    }
  };

  var API = {
    fftRadix2: fftRadix2,
    BatSonarAndWellSounder: BatSonarAndWellSounder,
    pinpointPipeLeakMeters: pinpointPipeLeakMeters,
    evaluateStructuralSeismograph: evaluateStructuralSeismograph,
    BioAndMaterialAcoustics: BioAndMaterialAcoustics,
    OpticalInstruments: OpticalInstruments,
    NavigationAndEarthPhysics: NavigationAndEarthPhysics
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynScienceSensors = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
