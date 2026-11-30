/*
 * domain_alus_complete.js — Zero-Hallucination Exact Domain ALU Suite
 * Covers Creative/Graphics/Audio, Business/Trades/3D-Print/Electronics,
 * Human/Clinical/Family/Pet Safety, Off-Grid/Desert/Regional/High-Trust Resilience.
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';
  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');
  function round(v, d) { var p = Math.pow(10, d || 2); return Math.round(v * p) / p; }

  var DomainAlus = {
    /* === 1. CREATIVE, GRAPHICS, CINEMA, MUSIC & ANIMATION === */
    wgslAlign: function (fields) {
      var spec = { f32:[4,4], i32:[4,4], u32:[4,4], vec2f:[8,8], vec3f:[12,16], vec4f:[16,16], mat4x4f:[64,16] };
      var off = 0, maxA = 4, layout = [];
      for (var i = 0; i < fields.length; i++) {
        var s = spec[fields[i].type] || [4,4], size = s[0], align = s[1];
        if (align > maxA) maxA = align;
        var pad = (align - (off % align)) % align;
        off += pad;
        layout.push({ name: fields[i].name, type: fields[i].type, offset: off, size: size, padBefore: pad });
        off += size;
      }
      var stride = off + ((maxA - (off % maxA)) % maxA);
      return { layout: layout, totalStrideBytes: stride, structAlignBytes: maxA };
    },

    vec3CrossAndWinding: function (a, b, c) {
      var e1 = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], e2 = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
      var nx = e1[1]*e2[2] - e1[2]*e2[1], ny = e1[2]*e2[0] - e1[0]*e2[2], nz = e1[0]*e2[1] - e1[1]*e2[0];
      var len = Math.hypot(nx, ny, nz) || 1;
      return {
        normal: [round(nx/len, 4), round(ny/len, 4), round(nz/len, 4)],
        area: round(len * 0.5, 4),
        facingCameraZPos: nz > 0 ? 'CCW_FRONT' : 'CW_BACKFACE'
      };
    },

    cinemaExposureSheet: function (frames, holdOnN, panPxPerSec, screenWidthPx) {
      var fps = 24, hold = holdOnN || 2, sec = Math.floor(frames / fps), rem = frames % fps;
      var effectiveDraws = Math.ceil(frames / hold);
      var pxPerDraw = (panPxPerSec || 0) / (fps / hold);
      var pctPerDraw = screenWidthPx ? (pxPerDraw / screenWidthPx) * 100 : 0;
      return {
        notation: sec + '+' + (rem < 10 ? '0' + rem : rem),
        durationSec: round(frames / fps, 3),
        holdOn: hold, uniqueDrawings: effectiveDraws,
        panJudderRisk: pctPerDraw > 1.8 ? 'HIGH_STROBE_SWITCH_TO_1S_OR_SLOW_PAN' : 'SMOOTH'
      };
    },

    bpmAudioMath: function (bpm, dbGain, semitones) {
      var qMs = 60000 / (bpm || 120);
      return {
        bpm: bpm, quarterMs: round(qMs, 2), dottedEighthMs: round(qMs * 0.75, 2),
        sixteenthMs: round(qMs * 0.25, 2), framesPerBeat24fps: round((60 / bpm) * 24, 2),
        linearGain: round(Math.pow(10, (dbGain || 0) / 20), 4),
        pitchRatio: round(Math.pow(2, (semitones || 0) / 12), 5),
        earSafetyLock: (dbGain || 0) > 6 ? 'BLOCKED_EXCEEDS_SAFE_HEADROOM' : 'SAFE'
      };
    },

    wcagContrast: function (rgb1, rgb2) {
      function lum(rgb) {
        var a = rgb.map(function (c) { var v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
      }
      var l1 = lum(rgb1), l2 = lum(rgb2);
      var ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      return { ratio: round(ratio, 2), passAA: ratio >= 4.5, passAAA: ratio >= 7.0 };
    },

    /* Kubelka-Munk subtractive pigment blend (blue + yellow -> true green!) */
    pigmentMixKM: function (rgbA, rgbB, t) {
      var w = Math.max(0, Math.min(1, t == null ? 0.5 : t));
      var out = [0, 0, 0];
      for (var c = 0; c < 3; c++) {
        var rA = Math.max(0.01, rgbA[c] / 255), rB = Math.max(0.01, rgbB[c] / 255);
        var ksA = Math.pow(1 - rA, 2) / (2 * rA), ksB = Math.pow(1 - rB, 2) / (2 * rB);
        var ks = ksA * (1 - w) + ksB * w;
        var r = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
        out[c] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      }
      return { mixedRgb: out, hex: '#' + out.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('') };
    },

    /* === 2. BUSINESS, TRADES, 3D PRINTING, ELECTRONICS & FABRICATION === */
    /* Exact integer-cent accounting (zero float penny drift!) */
    fixedPointAccounting: function (unitCents, qty, taxBps, marginPct) {
      var subtotalCents = Math.round(unitCents) * Math.round(qty);
      var taxCents = Math.round((subtotalCents * (taxBps || 0)) / 10000);
      var totalCents = subtotalCents + taxCents;
      var sellCents = marginPct ? Math.round(unitCents / (1 - marginPct / 100)) : unitCents;
      return {
        subtotal: (subtotalCents / 100).toFixed(2),
        tax: (taxCents / 100).toFixed(2),
        total: (totalCents / 100).toFixed(2),
        targetSellPrice: (sellCents / 100).toFixed(2)
      };
    },

    /* Hamilton Largest-Remainder exact penny/share cooperative split */
    hamiltonSplit: function (totalUnits, weights) {
      var sumW = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
      var exact = weights.map(function (w, i) {
        var q = (totalUnits * w) / sumW, fl = Math.floor(q);
        return { i: i, floor: fl, rem: q - fl };
      });
      var remUnits = totalUnits - exact.reduce(function (a, x) { return a + x.floor; }, 0);
      exact.slice().sort(function (a, b) { return b.rem - a.rem; }).slice(0, remUnits).forEach(function (x) { x.floor++; });
      var shares = exact.map(function (x) { return x.floor; });
      return { total: totalUnits, shares: shares, checksumExact: shares.reduce(function (a, b) { return a + b; }, 0) === totalUnits };
    },

    /* PET Soda-Bottle Filament Pultrusion Strip-Width ALU -> yields exact 1.75mm filament */
    petFilamentStrip: function (wallThicknessMm, targetDiaMm) {
      var dia = targetDiaMm || 1.75, area = Math.PI * Math.pow(dia * 0.5, 2);
      var stripWidthMm = area / Math.max(0.1, wallThicknessMm || 0.28);
      return {
        wallThicknessMm: wallThicknessMm, targetFilamentMm: dia,
        cutStripWidthMm: round(stripWidthMm, 2),
        recommendedNozzleC: 258, pullSpeedMmPerSec: 6.5
      };
    },

    /* Offline SMD 3-Digit Resistor / Marking Decoder */
    smdResistorDecode: function (code) {
      var s = String(code || '').trim().toUpperCase();
      if (/^\d{3}$/.test(s)) {
        var ohms = parseInt(s.slice(0, 2), 10) * Math.pow(10, parseInt(s[2], 10));
        return { code: s, ohms: ohms, label: ohms >= 1e6 ? (ohms/1e6)+'M ohm' : (ohms >= 1e3 ? (ohms/1e3)+'k ohm' : ohms+' ohm') };
      }
      if (/^\dR\d$/.test(s)) return { code: s, ohms: parseFloat(s.replace('R', '.')), label: s.replace('R', '.') + ' ohm' };
      return { code: s, ohms: null, label: 'UNRECOGNIZED_USE_MULTIMETER' };
    },

    /* === 3. HUMAN CARE, CLINICAL SAFETY, PETS & EDUCATION === */
    /* Hard-Wired Pet Toxicity Escalation Gate (Dog/Cat exact mg/kg thresholds) */
    petToxicityGate: function (species, weightKg, substance, gramsIngested) {
      var sp = String(species || '').toLowerCase(), sub = String(substance || '').toLowerCase();
      var kg = Math.max(0.5, weightKg || 10);
      if (sp === 'cat' && (sub === 'lily' || sub === 'permethrin' || sub === 'acetaminophen')) {
        return { severity: 'EMERGENCY_VET_NOW', reason: 'EXTREME_FELINE_TOXIN_ANY_DOSE_CRITICAL', species: sp };
      }
      if (sub === 'xylitol') {
        var mgKg = (gramsIngested * 1000) / kg;
        return { severity: mgKg >= 50 ? 'EMERGENCY_VET_NOW' : 'CALL_VET_IMMEDIATELY', doseMgKg: round(mgKg, 1) };
      }
      if (sub === 'dark_chocolate') {
        var theoMg = gramsIngested * 5.5, dose = theoMg / kg;
        var sev = dose >= 40 ? 'EMERGENCY_VET_NOW' : (dose >= 20 ? 'URGENT_VET_CALL' : 'MONITOR_AND_CALL_VET');
        return { severity: sev, theobromineMgKg: round(dose, 1), species: sp };
      }
      return { severity: 'ABSTAIN_VERIFY_WITH_VET', reason: 'SUBSTANCE_NOT_IN_VERIFIED_TABLE' };
    },

    /* Public Clinical Standard ORS + Isotonic 0.9% Sterile Saline + Safe Bleach Water Dosing */
    whoOrsAndSaline: function (liters, bleachPct) {
      var L = Math.max(0.25, liters || 1.0), bp = bleachPct || 5.0;
      var dropsPerLiter = Math.max(1, Math.round((5.0 / bp) * 2));
      return {
        liters: L,
        orsOralRehydration: { cleanWaterL: L, saltGrams: round(2.6 * L, 2), sugarGrams: round(13.5 * L, 2) },
        isotonicWoundSaline09Pct: { boiledWaterL: L, nonIodizedSaltGrams: round(9.0 * L, 2), boilMinutes: 5 },
        waterChlorination: { bleachPct: bp, totalDrops: dropsPerLiter * L, waitMinutes: 30 }
      };
    },

    /* SM-2 Spaced Repetition Scheduler (compiled straight into deterministic logic!) */
    spacedRepSM2: function (reps, intervalDays, ease, quality0to5) {
      var q = Math.max(0, Math.min(5, quality0to5 | 0));
      var ef = Math.max(1.3, (ease || 2.5) + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
      var nextReps = q < 3 ? 0 : (reps || 0) + 1;
      var nextInt = nextReps === 0 ? 1 : (nextReps === 1 ? 1 : (nextReps === 2 ? 6 : Math.round((intervalDays || 6) * ef)));
      return { nextReps: nextReps, nextIntervalDays: nextInt, nextEase: round(ef, 3) };
    },

    /* === 4. OFF-GRID, ARID DESERT, REGIONAL RESILIENCE & HIGH-TRUST COMMUNITY === */
    /* Solar Battery + Copper AWG Voltage Drop (2-way DC wire run!) */
    solarAndAwgDrop: function (amps, volts, oneWayFeet, awg) {
      var ohmPerKft = { 14:2.525, 12:1.588, 10:0.999, 8:0.628, 6:0.395, 4:0.249, 2:0.156 };
      var r = ((ohmPerKft[awg] || 1.588) / 1000) * (oneWayFeet * 2);
      var dropV = amps * r, dropPct = (dropV / (volts || 12)) * 100;
      return {
        awg: awg, dropVolts: round(dropV, 3), dropPct: round(dropPct, 2),
        wattsLostInWire: round(dropV * amps, 2),
        status: dropPct > 3.0 ? 'UNSAFE_LOSS_USE_THICKER_WIRE' : 'PASS_UNDER_3PCT'
      };
    },

    /* Arid Desert 120F Cooling Crossover (2-Stage Evap vs Direct-Solar Mini-Split Cool Core) */
    desertCoolingCrossover: function (tempF, rhPct, solarWatts) {
      var tC = (tempF - 32) * 5 / 9;
      var wbC = tC * Math.atan(0.151977 * Math.sqrt(rhPct + 8.313659)) + Math.atan(tC + rhPct) -
                Math.atan(rhPct - 1.676331) + 0.00391838 * Math.pow(rhPct, 1.5) * Math.atan(0.023101 * rhPct) - 4.686035;
      var evapOutF = (wbC * 9 / 5 + 32) + (tempF - (wbC * 9 / 5 + 32)) * 0.22;
      var mode = (rhPct <= 24 && evapOutF <= 82) ? 'EVAPORATIVE_2STAGE' :
                 (solarWatts >= 550 ? 'SOLAR_MINISPLIT_COOL_CORE' : 'SHADE_AND_THERMAL_MASS_SEAL');
      return { tempF: tempF, rhPct: rhPct, estEvapOutF: round(evapOutF, 1), recommendedMode: mode };
    },

    /* Regional Prepaid Electricity Inclining-Block-Tariff (IBT) Cost Optimizer */
    prepaidTierOptimizer: function (kwhNeeded, t1Limit, t1Rate, t2Rate) {
      var lim = t1Limit || 350, r1 = t1Rate || 2.4, r2 = t2Rate || 3.6;
      var inT1 = Math.min(kwhNeeded, lim), inT2 = Math.max(0, kwhNeeded - lim);
      return {
        tier1Kwh: inT1, tier2Kwh: inT2,
        totalCost: round(inT1 * r1 + inT2 * r2, 2),
        advice: inT2 > 0 ? 'SHIFT_' + inT2 + '_KWH_TO_NEXT_MONTH_OR_MIDDAY_SOLAR' : 'OPTIMAL_LOW_BRACKET'
      };
    },

    /* Overhead Poly Water Tank Structural Load & Gravity Head PSI */
    overheadTankLoad: function (liters, standHeightMeters) {
      var waterKg = liters * 1.0, grossKg = Math.round(waterKg * 1.15); /* +15% tank+safety factor */
      var psi = round((standHeightMeters || 3) * 1.422, 2);
      return { liters: liters, waterTons: round(waterKg / 1000, 2), designLoadKg: grossKg, gravityHeadPsi: psi };
    },

    /* Safe Cassava Cyanide-Removal Fermentation + Dried Meat Cure + Catfish Pond FCR */
    cassavaSafeFerment: function (rawKg) {
      return { rawKg: rawKg, estGarriYieldKg: round(rawKg * 0.28, 2), minFermentHours: 48, optimalFermentHours: 72, safetyRule: 'DEWATER_AND_ROAST_THOROUGHLY_ZERO_RAW_CONSUMPTION' };
    },
    driedMeatSafeCure: function (meatGrams) {
      return { meatGrams: meatGrams, saltGrams: round(meatGrams * 0.023, 1), spiceGrams: round(meatGrams * 0.015, 1), vinegarWashMl: Math.round(meatGrams * 0.06), targetDryWeightGrams: Math.round(meatGrams * 0.5) };
    },
    catfishPondChem: function (volumeM3, fishCount, avgWeightGrams) {
      var density = fishCount / Math.max(0.5, volumeM3);
      var biomassKg = (fishCount * avgWeightGrams) / 1000;
      var dailyFeedGrams = Math.round(biomassKg * 30); /* 3% body weight/day */
      return {
        densityPerM3: round(density, 1), biomassKg: round(biomassKg, 2),
        dailyFeedGrams: dailyFeedGrams,
        oxygenAlert: density > 80 ? 'HIGH_DENSITY_REQUIRE_AERATION_AND_FLUSH' : 'SAFE_RANGE'
      };
    },

    /* Multilateral 3-Way Barter Cycle Clearing Solver */
    findBarterCycles: function (offers) {
      var cycles = [];
      for (var i = 0; i < offers.length; i++) {
        for (var j = 0; j < offers.length; j++) {
          if (i === j || offers[i].wants !== offers[j].gives) continue;
          for (var k = 0; k < offers.length; k++) {
            if (k === i || k === j) continue;
            if (offers[j].wants === offers[k].gives && offers[k].wants === offers[i].gives && i < j && i < k) {
              cycles.push([offers[i].who, offers[j].who, offers[k].who]);
            }
          }
        }
      }
      return cycles;
    },

    /* Zero-Waste Reverse-BOM Salvage Autopsy */
    reverseBomAutopsy: function (deadDevice) {
      var map = {
        microwave: ['door_microswitches', 'cooling_fan', 'high_temp_thermal_fuse', 'magnetron_magnets', 'hv_transformer_copper', 'power_cord'],
        atx_psu:   ['schottky_diodes', 'toroidal_inductors', 'power_mosfets', 'optocouplers', '12v_fan', 'heavy_copper_wires'],
        printer:   ['stepper_motors', 'steel_linear_rods', 'optical_encoders', 'brass_bushings', 'timing_belts', 'dc_power_brick'],
        laptop:    ['18650_lithium_cells', 'cooling_heatpipe', 'wifi_antennas', 'micro_speakers', 'neodymium_hinge_magnets', 'lcd_diffuser_sheets']
      };
      var key = String(deadDevice || '').toLowerCase();
      return { device: key, harvestableParts: map[key] || ['fasteners', 'copper_wire', 'enclosure_sheet_metal', 'switches'], safetyLock: key === 'microwave' ? 'DISCHARGE_HV_CAPACITOR_BEFORE_TOUCHING' : 'UNPLUG_AND_VERIFY_ZERO_VOLTS' };
    }
  };

  if (IS_NODE) module.exports = DomainAlus;
  else root.KaizoDomainAlus = DomainAlus;
})(typeof window !== 'undefined' ? window : global);
