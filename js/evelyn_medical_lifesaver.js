/* evelyn_medical_lifesaver.js
 * Zero-Dependency ES5 Clinical & Emergency Safety Calculators (Advisory Verification Only).
 * Includes Audit Passes 1-4 life-safety fixes:
 *  - PALS_WHO_FORMULARY Broselow guard (supports formulary drugId AND explicit finite doseMgPerKg/maxSingleDoseMg)
 *  - Two-Phase ATLS Parkland Burn Drip Metronome (20 mL/kg/hr catch-up cap + automatic Phase-2 transition at >=8h)
 *  - ISO-7243 3-term solar WBGT (0.7*Tw + 0.2*Tg + 0.1*Td)
 */
(function (root) {
  "use strict";

  var BROSELOW_ZONES = [
    { name: "GREY",   minCm: 46,  maxCm: 59,  estKg: 4.0 },
    { name: "PINK",   minCm: 59,  maxCm: 67,  estKg: 6.5 },
    { name: "RED",    minCm: 67,  maxCm: 74,  estKg: 8.5 },
    { name: "PURPLE", minCm: 74,  maxCm: 85,  estKg: 10.5 },
    { name: "YELLOW", minCm: 85,  maxCm: 96,  estKg: 13.0 },
    { name: "WHITE",  minCm: 96,  maxCm: 108, estKg: 16.5 },
    { name: "BLUE",   minCm: 108, maxCm: 121, estKg: 21.0 },
    { name: "ORANGE", minCm: 121, maxCm: 133, estKg: 26.5 },
    { name: "GREEN",  minCm: 133, maxCm: 150, estKg: 33.0 }
  ];

  var PALS_WHO_FORMULARY = {
    epinephrine_im_anaphylaxis: { doseMgPerKg: 0.01, maxSingleDoseMg: 0.30, route: "IM" },
    epinephrine_iv_arrest:      { doseMgPerKg: 0.01, maxSingleDoseMg: 1.00, route: "IV_IO" },
    midazolam_iv_seizure:       { doseMgPerKg: 0.10, maxSingleDoseMg: 5.00, route: "IV_SLOW" },
    acetaminophen_po_fever:     { doseMgPerKg: 15.0, maxSingleDoseMg: 1000.0, route: "PO" },
    ibuprofen_po_pain:          { doseMgPerKg: 10.0, maxSingleDoseMg: 400.0, route: "PO" },
    amoxicillin_po_otitis:      { doseMgPerKg: 45.0, maxSingleDoseMg: 1000.0, route: "PO" }
  };

  /* Pass-3 Fix 1: Supports (lengthCm, drugIdStr, vialMgMl) AND explicit (lengthCm, vialMgMl, mgPerKg, maxMg) */
  function pediatricBroselowSyringeGuard(lengthCm, arg2, arg3, arg4) {
    var drugSpec = null, scannedVialMgPerMl, drugLabel;
    if (typeof arg2 === "string") {
      drugSpec = PALS_WHO_FORMULARY[arg2];
      if (!drugSpec) return { blocked: true, reason: "UNVERIFIED_DRUG_NOT_IN_LOCKED_FORMULARY" };
      scannedVialMgPerMl = arg3;
      drugLabel = arg2;
    } else {
      scannedVialMgPerMl = arg2;
      if (!isFinite(arg3) || arg3 <= 0 || !isFinite(arg4) || arg4 <= 0) {
        return { blocked: true, reason: "EXPLICIT_DOSE_AND_ADULT_CEILING_REQUIRED" };
      }
      drugSpec = { doseMgPerKg: Number(arg3), maxSingleDoseMg: Number(arg4), route: "VERIFIED_CUSTOM" };
      drugLabel = "verified_custom";
    }
    if (!scannedVialMgPerMl || !isFinite(scannedVialMgPerMl) || scannedVialMgPerMl <= 0) {
      return { blocked: true, reason: "HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST" };
    }
    var zone = null, i;
    for (i = 0; i < BROSELOW_ZONES.length; i++) {
      if (lengthCm >= BROSELOW_ZONES[i].minCm && lengthCm < BROSELOW_ZONES[i].maxCm) { zone = BROSELOW_ZONES[i]; break; }
    }
    if (!zone) return { blocked: true, reason: "LENGTH_OUT_OF_PEDIATRIC_BROSELOW_RANGE" };
    var rawMg = zone.estKg * drugSpec.doseMgPerKg;
    var doseMg = Math.min(rawMg, drugSpec.maxSingleDoseMg);
    var volumeMl = doseMg / scannedVialMgPerMl;
    return {
      blocked: false,
      drugId: drugLabel,
      route: drugSpec.route,
      colorZone: zone.name,
      estimatedKg: zone.estKg,
      doseMg: Number(doseMg.toFixed(3)),
      drawVolumeMl: Number(volumeMl.toFixed(3)),
      cappedAtAdultCeiling: rawMg > drugSpec.maxSingleDoseMg
    };
  }

  function screenNewbornJaundice(skinRgb, whiteStripRgb, postnatalHours) {
    var normB = skinRgb[2] / Math.max(1, whiteStripRgb[2]);
    var normG = skinRgb[1] / Math.max(1, whiteStripRgb[1]);
    var yellowIndex = Math.max(0, (normG - normB) * 28.0);
    var bhutaniHighRiskThreshold = Math.min(18.0, 5.0 + postnatalHours * 0.16);
    return {
      estimatedBilirubinIndex: Number(yellowIndex.toFixed(1)),
      ageThreshold: Number(bhutaniHighRiskThreshold.toFixed(1)),
      urgentPhototherapyReferral: yellowIndex >= bhutaniHighRiskThreshold
    };
  }

  function auditSeniorMedications(medList) {
    var classes = Object.create(null);
    var crushViolations = [], duplicateIngredients = [], seenGen = Object.create(null), i, m, gen;
    for (i = 0; i < medList.length; i++) {
      m = medList[i];
      classes[m.drugClass] = true;
      gen = String(m.generic || "").toLowerCase();
      if (seenGen[gen]) duplicateIngredients.push(gen);
      seenGen[gen] = true;
      if (m.patientPlansToCrush && /(ER|XR|SR|LA|ENTERIC)/i.test(m.releaseForm || "")) {
        crushViolations.push(m.name + " (" + m.releaseForm + " - DO NOT CRUSH)");
      }
    }
    var tripleWhammy = Boolean((classes.ACEI || classes.ARB) && classes.DIURETIC && classes.NSAID);
    return {
      tripleWhammyKidneyDanger: tripleWhammy,
      doNotCrushAlerts: crushViolations,
      duplicateGenerics: duplicateIngredients
    };
  }

  /* Pass-4 Fix 5: Two-Phase ATLS Parkland Burn Drip Metronome (20 mL/kg/hr catch-up cap) */
  function computeBurnParklandDripMetronome(weightKg, tbsaBurnPct, hoursSinceBurn, dropFactorGttMl, alreadyInfusedMl) {
    var total24hMl = 4.0 * weightKg * tbsaBurnPct;
    var half16hMl = total24hMl * 0.5;
    var gttFactor = dropFactorGttMl || 20;
    var elapsed = Math.max(0, hoursSinceBurn || 0);
    var infused = Math.max(0, alreadyInfusedMl || 0);
    var phase, mlPerHour, catchUpCapped = false;

    if (elapsed < 8.0) {
      phase = "PHASE_1_FIRST_8H_FROM_BURN";
      var remFirstHalf = Math.max(0, half16hMl - infused);
      var remHrs1 = Math.max(0.5, 8.0 - elapsed);
      var rawRate = remFirstHalf / remHrs1;
      var safeHourlyCeiling = 20.0 * weightKg;
      if (rawRate > safeHourlyCeiling) {
        mlPerHour = safeHourlyCeiling;
        catchUpCapped = true;
      } else {
        mlPerHour = rawRate;
      }
    } else if (elapsed < 24.0) {
      phase = "PHASE_2_NEXT_16H_MAINTENANCE";
      var remTotal = Math.max(0, total24hMl - Math.max(infused, half16hMl));
      var remHrs2 = Math.max(1.0, 24.0 - elapsed);
      mlPerHour = remTotal / remHrs2;
    } else {
      phase = "POST_24H_TITRATE_TO_URINE_OUTPUT";
      mlPerHour = 1.5 * weightKg;
    }

    var dropsPerMin = (mlPerHour * gttFactor) / 60.0;
    return {
      phase: phase,
      total24hRingerLactateMl: Math.round(total24hMl),
      hourlyRateMlHr: Math.round(mlPerHour),
      catchUpRateCappedForPulmonarySafety: catchUpCapped,
      dropsPerMinute: Number(dropsPerMin.toFixed(1)),
      metronomeIntervalMs: dropsPerMin > 0 ? Math.round(60000 / dropsPerMin) : 0
    };
  }

  /* 2. MATERNAL, SNAKEBITE, ER TRIAGE, IMCI, DEAF SIREN, PERCLOS, OVERDOSE, OSHA, SOLAR WBGT */
  var MaternalAndFieldTriage = {
    assessPartographAndPph: function (cervixCmPrev, cervixCmNow, hoursElapsed, soakedClothsCount, mlPerCloth) {
      var dilationRate = (cervixCmNow - cervixCmPrev) / Math.max(0.25, hoursElapsed);
      var bloodLossMl = soakedClothsCount * (mlPerCloth || 120);
      return {
        dilationCmPerHr: Number(dilationRate.toFixed(2)),
        crossedPartographActionLine: cervixCmNow >= 4 && dilationRate < 0.5,
        estimatedBloodLossMl: bloodLossMl,
        postpartumHemorrhageEmergency: bloodLossMl >= 500
      };
    },
    triageSnakebiteAnd20Wbct: function (symptoms, bloodClottedInCleanGlassTubeAt20Min) {
      var synd = "CYTOTOXIC_LOCAL";
      if (!bloodClottedInCleanGlassTubeAt20Min) synd = "HEMOTOXIC_COAGULOPATHY";
      else if (symptoms.ptosis || symptoms.respiratoryWeakness) synd = "NEUROTOXIC_PARALYTIC";
      return {
        syndrome: synd,
        urgentAntivenomTransfer: !bloodClottedInCleanGlassTubeAt20Min || Boolean(symptoms.ptosis),
        harmfulMythsBlocked: ["NO_TOURNIQUET", "NO_INCISION_SUCTION", "NO_ELECTRIC_SHOCK", "IMMOBILIZE_SPLINT_ONLY"]
      };
    },
    triageErIntakeCard: function (painZone, medsTaken24h, vitalSpo2) {
      var tookPde5 = /sildenafil|tadalafil|vardenafil/i.test(medsTaken24h || "");
      return {
        cardiacWorkup: painZone === "CHEST_LEFT_JAW",
        contraindications: tookPde5 ? ["CONTRAINDICATED_NITROGLYCERIN_FATAL_HYPOTENSION_RISK"] : [],
        hypoxiaFlag: vitalSpo2 < 92
      };
    },
    assessInfantFastBreathingRamOnly: function (ageMonths, chestRisesIn60Sec, longestPauseSec, frameBufferToZero) {
      if (frameBufferToZero && frameBufferToZero.fill) frameBufferToZero.fill(0);
      var cutoff = ageMonths < 2 ? 60 : (ageMonths < 12 ? 50 : 40);
      return {
        breathsPerMin: chestRisesIn60Sec,
        whoFastBreathingPneumoniaSign: chestRisesIn60Sec >= cutoff,
        apneaAlarm: longestPauseSec >= 20,
        videoBufferZeroed: true
      };
    },
    detectEmergencySirenPattern: function (onDurationsSec, offDurationsSec) {
      if (onDurationsSec.length >= 3 && Math.abs(onDurationsSec[0] - 0.5) < 0.18 && offDurationsSec[2] >= 1.2) {
        return { alarm: "SMOKE_FIRE_T3", strobeFlash: true };
      }
      if (onDurationsSec.length >= 4 && Math.abs(onDurationsSec[0] - 0.1) < 0.06) {
        return { alarm: "CARBON_MONOXIDE_T4", strobeFlash: true };
      }
      return { alarm: "NONE", strobeFlash: false };
    },
    monitorDrowsyDriverRamOnly: function (eyeOpenRatios60s, headPitchDropDeg, rawFrameBytes) {
      if (rawFrameBytes && rawFrameBytes.fill) rawFrameBytes.fill(0);
      var closed = 0, i;
      for (i = 0; i < eyeOpenRatios60s.length; i++) if (eyeOpenRatios60s[i] < 0.18) closed++;
      var perclos = closed / Math.max(1, eyeOpenRatios60s.length);
      return { perclos: Number(perclos.toFixed(2)), microsleepSiren: perclos >= 0.28 || headPitchDropDeg >= 22, pixelsZeroed: true };
    },
    overdoseRescueAndCrisisPlan: function (unresponsiveSlowBreathing, trustedContactName) {
      return {
        administerNaloxoneNow: Boolean(unresponsiveSlowBreathing),
        rescueBreathMetronomeMs: 5000,
        offlineSafetyPlanSteps: ["Remove immediate means", "Breathe 4s in / 6s out", "Call " + (trustedContactName || "988 Lifeline")]
      };
    },
    auditTrenchAndCoSafety: function (depthFeet, soilType, hasShoringBox, coPpm) {
      var slopes = { A: "0.75:1 (53 deg)", B: "1:1 (45 deg)", C: "1.5:1 (34 deg)" };
      var stopWork = (depthFeet >= 5 && !hasShoringBox && !soilType) || coPpm >= 35;
      return {
        osha5ftProtectionRequired: depthFeet >= 5,
        requiredSlopeHtoV: slopes[soilType] || slopes.C,
        evacuateImmediately: coPpm >= 35 || stopWork
      };
    },
    /* Pass-2 Fix 5: ISO-7243 3-Term Solar WBGT */
    wbgtHeatAndMedPowerRouter: function (tempC, relHumidityPct, usesHomeConcentrator, solarLoadWm2) {
      var T = tempC, RH = relHumidityPct;
      var Tw = T * Math.atan(0.151977 * Math.sqrt(RH + 8.313659)) +
               Math.atan(T + RH) - Math.atan(RH - 1.676331) +
               0.00391838 * Math.pow(RH, 1.5) * Math.atan(0.023101 * RH) - 4.686035;
      var solar = (solarLoadWm2 === undefined) ? 650 : solarLoadWm2;
      var Tg = T + 0.0145 * solar;
      var wbgt = (solar > 50)
        ? (0.7 * Tw + 0.2 * Tg + 0.1 * T)
        : (0.7 * Tw + 0.3 * Tg);
      var restMinsPerHr = wbgt >= 32 ? 45 : (wbgt >= 30 ? 30 : (wbgt >= 28 ? 15 : 0));
      return {
        wbgtCelsius: Number(wbgt.toFixed(1)),
        oshaNioshRestMinutesPerHour: restMinsPerHr,
        blackoutAction: usesHomeConcentrator ? "SWITCH_TO_E_CYLINDER_AND_LOCATE_12V_SHELTER" : "STANDARD_COOLING",
        potassiumSafeBlackoutFoods: ["White rice", "Canned pears (drained)", "Applesauce", "Unsalted crackers"]
      };
    }
  };

  /* 3. REHAB, VISION, TINNITUS NOTCH, BIOMECHANICS, RAM-WIPED RPPG, OUTREACH */
  var RehabAndOutreach = {
    dichopticAndTinnitusNotch: function (amblyopicContrast01, tinnitusHz, sampleRate) {
      var sr = sampleRate || 44100;
      var w0 = (2 * Math.PI * tinnitusHz) / sr;
      var alpha = Math.sin(w0) / (2 * 8.0);
      var a0 = 1 + alpha;
      return {
        fellowEyeContrast: Number((amblyopicContrast01 * 0.25).toFixed(2)),
        amblyopicEyeContrast: 1.0,
        biquadNotchCoeffs: {
          b0: 1 / a0, b1: (-2 * Math.cos(w0)) / a0, b2: 1 / a0,
          a1: (-2 * Math.cos(w0)) / a0, a2: (1 - alpha) / a0
        }
      };
    },
    assessLiftAndAclAngle: function (trunkFlexDeg, kneeValgusCollapseDeg) {
      return {
        lumbarShearHigh: trunkFlexDeg > 45,
        aclValgusInjuryRisk: kneeValgusCollapseDeg > 12
      };
    },
    rppgCoherenceSanctuaryRamOnly: function (greenChannelMeans, sampleRateFps, rawFrames) {
      if (rawFrames && rawFrames.fill) rawFrames.fill(0);
      var peaks = 0, i;
      for (i = 1; i < greenChannelMeans.length - 1; i++) {
        if (greenChannelMeans[i] > greenChannelMeans[i - 1] && greenChannelMeans[i] > greenChannelMeans[i + 1]) peaks++;
      }
      var secs = greenChannelMeans.length / Math.max(1, sampleRateFps);
      var bpm = (peaks / Math.max(1, secs)) * 60;
      return { estimatedHeartRateBpm: Math.round(bpm), breathPacerHz: 0.1, zeroFramesRetained: true };
    },
    screenOutreachTriage: function (pupilRedReflexSymmetry01, plantarTempDeltaCelsius) {
      return {
        referCataractCamp: pupilRedReflexSymmetry01 < 0.65,
        preUlcerDiabeticFootHotspot: Math.abs(plantarTempDeltaCelsius) >= 2.2
      };
    }
  };

  var API = {
    PALS_WHO_FORMULARY: PALS_WHO_FORMULARY,
    pediatricBroselowSyringeGuard: pediatricBroselowSyringeGuard,
    screenNewbornJaundice: screenNewbornJaundice,
    auditSeniorMedications: auditSeniorMedications,
    computeBurnParklandDripMetronome: computeBurnParklandDripMetronome,
    MaternalAndFieldTriage: MaternalAndFieldTriage,
    RehabAndOutreach: RehabAndOutreach
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynMedicalLifesaver = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
