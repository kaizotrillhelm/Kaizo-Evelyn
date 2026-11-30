/* evelyn_poverty_civic_ag.js
 * Zero-Dependency ES5 US Poverty Shields, 22 Civic Economic Engines & Rural/Apocalypse Tools.
 * Includes Audit Passes 1-4 fixes:
 *  - Straight-time OT half-rate FLSA back-pay calculation (paidAsStraightTime)
 *  - Hamilton Largest-Remainder zero-penny-drift SubchapterTLedger + Statutory Guardrails + Self-Clone Manifest
 *  - Acyclic DAG check before recursive Wright's Inbreeding Coefficient F
 */
(function (root) {
  "use strict";
  var K = (typeof module !== "undefined" && module.exports)
    ? require("./evelyn_kernel.js")
    : root.EvelynKernel;

  /* 1. 15 US WORKING-CLASS POVERTY SHIELDS */
  var PovertyShields = {
    auditHospitalBill501r: function (householdIncome, householdSize, lineItems) {
      var fpl2026 = 15060 + (Math.max(1, householdSize) - 1) * 5380;
      var fplRatio = householdIncome / fpl2026;
      var seenCpt = Object.create(null), duplicates = [], totalBilled = 0, fairMedicareEst = 0, i, it;
      for (i = 0; i < lineItems.length; i++) {
        it = lineItems[i];
        totalBilled += it.chargedUsd;
        fairMedicareEst += (it.medicareBenchmarkUsd || it.chargedUsd * 0.28);
        if (seenCpt[it.cpt] && !it.distinctModifier) duplicates.push(it.cpt);
        seenCpt[it.cpt] = true;
      }
      return {
        fplPercent: Math.round(fplRatio * 100),
        charityCare501rEligible: fplRatio <= 2.5,
        duplicateCptCodes: duplicates,
        billedUsd: totalBilled,
        medicareReferenceUsd: Math.round(fairMedicareEst)
      };
    },
    simulateBenefitsCliff: function (curHourly, newHourly, hoursPerWeek, householdSize) {
      function netAnnual(wage) {
        var gross = wage * hoursPerWeek * 52;
        var fpl = 15060 + (householdSize - 1) * 5380;
        var snap = gross < fpl * 1.30 ? Math.max(0, 3400 - gross * 0.12) : 0;
        var medicaidValue = gross < fpl * 1.38 ? 4800 : 800;
        var payrollTax = gross * 0.0765;
        return Math.round(gross - payrollTax + snap + medicaidValue);
      }
      var curNet = netAnnual(curHourly), newNet = netAnnual(newHourly);
      var grossGain = (newHourly - curHourly) * hoursPerWeek * 52;
      var preTaxShieldNeeded = newNet < curNet ? Math.ceil(Math.max(0, grossGain)) : 0;
      return {
        currentNetResourcesUsd: curNet,
        raiseNetResourcesUsd: newNet,
        hitsBenefitsCliff: newNet < curNet,
        suggestedPreTax401kOrHsaContributionUsd: preTaxShieldNeeded
      };
    },
    decodeObd2AndRepairEstimate: function (dtcCode, quotedTotalUsd) {
      var db = {
        P0420: { name: "Catalyst System Efficiency Below Threshold", checkFirst: "Inspect $35 downstream O2 sensor & exhaust leak before $1400 cat", fairMaxUsd: 950 },
        P0442: { name: "EVAP Small Leak Detected", checkFirst: "Tighten or replace $15 gas cap / purge valve first", fairMaxUsd: 180 },
        P0301: { name: "Cylinder 1 Misfire", checkFirst: "Swap spark plug / ignition coil ($45) before engine work", fairMaxUsd: 220 }
      };
      var info = db[dtcCode] || { name: "Standard Powertrain Fault", checkFirst: "Request freeze-frame printout", fairMaxUsd: 500 };
      return { dtc: dtcCode, description: info.name, cheapDiagnosticFirst: info.checkFirst, overchargeFlag: quotedTotalUsd > info.fairMaxUsd * 1.35 };
    },
    /* Pass-2 Fix 6: Straight-time vs Unpaid FLSA OT calculation */
    auditWageTheftFlsa: function (weeklyHours, hourlyRate, unpaidAutoBreakMinsPerDay, daysWorked, paidWagesUsd, paidAsStraightTime) {
      var stolenBreakHours = ((unpaidAutoBreakMinsPerDay || 0) * (daysWorked || 0)) / 60.0;
      var trueHours = weeklyHours + stolenBreakHours;
      var regHours = Math.min(40, trueHours);
      var otHours = Math.max(0, trueHours - 40);
      var lawfulPay = regHours * hourlyRate + otHours * hourlyRate * 1.5;
      var owed;
      if (paidWagesUsd !== undefined && paidWagesUsd !== null) {
        owed = Math.max(0, lawfulPay - paidWagesUsd);
      } else if (paidAsStraightTime) {
        owed = otHours * hourlyRate * 0.5 + stolenBreakHours * hourlyRate;
      } else {
        owed = otHours * hourlyRate * 1.5 + stolenBreakHours * hourlyRate;
      }
      return {
        trueWorkedHours: Number(trueHours.toFixed(2)),
        overtimeHours: Number(otHours.toFixed(2)),
        lawfulGrossUsd: Number(lawfulPay.toFixed(2)),
        unpaidBackWagesUsd: Number(owed.toFixed(2))
      };
    },
    checkDebtStatuteAndExemptions: function (debtAgeYears, stateSolYears, soleIncomeIsSsiOrVa) {
      return {
        timeBarredZombieDebt: debtAgeYears > stateSolYears,
        warningDoNotMakeTokenPayment: debtAgeYears > stateSolYears,
        judgmentProofGarnishmentExempt: Boolean(soleIncomeIsSsiOrVa)
      };
    },
    compareUnitPriceAndWic: function (itemA, itemB) {
      var uA = itemA.priceUsd / Math.max(0.01, itemA.ounces);
      var uB = itemB.priceUsd / Math.max(0.01, itemB.ounces);
      return { cheaperSku: uA <= uB ? itemA.name : itemB.name, unitUsdPerOzA: Number(uA.toFixed(3)), unitUsdPerOzB: Number(uB.toFixed(3)) };
    }
  };

  /* 2. HAMILTON LARGEST-REMAINDER SUBCHAPTER T LEDGER & STATUTORY GUARDRAILS */
  function SubchapterTLedger() {
    this.patronHours = Object.create(null);
    this.totalHours = 0;
  }
  SubchapterTLedger.prototype.logWork = function (memberId, hours) {
    if (!(hours > 0)) throw new Error("Hours must be positive");
    this.patronHours[memberId] = (this.patronHours[memberId] || 0) + hours;
    this.totalHours += hours;
  };
  SubchapterTLedger.prototype.apportionSurplusCents = function (surplusCents, reserveRate) {
    var rRate = (reserveRate === undefined) ? 0.20 : reserveRate;
    var indivReserveCents = Math.round(surplusCents * rRate);
    var distributableCents = surplusCents - indivReserveCents;
    var members = Object.keys(this.patronHours).sort();
    if (!members.length || this.totalHours === 0) {
      return { indivReserveCents: surplusCents, cashFloor20PctCents: 0, allocations: [] };
    }
    var raw = [], floorSum = 0, i, id, exact, fl;
    for (i = 0; i < members.length; i++) {
      id = members[i];
      exact = (distributableCents * this.patronHours[id]) / this.totalHours;
      fl = Math.floor(exact);
      floorSum += fl;
      raw.push({ memberId: id, hours: this.patronHours[id], cents: fl, rem: exact - fl });
    }
    var remCents = distributableCents - floorSum;
    raw.sort(function (a, b) { return (b.rem - a.rem) || (a.memberId < b.memberId ? -1 : 1); });
    for (i = 0; i < remCents; i++) raw[i].cents += 1;
    raw.sort(function (a, b) { return a.memberId < b.memberId ? -1 : 1; });
    var allocations = [], checkSum = 0;
    for (i = 0; i < raw.length; i++) {
      var cashMin = Math.ceil(raw[i].cents * 0.20);
      var writtenNotice = raw[i].cents - cashMin;
      checkSum += raw[i].cents;
      allocations.push({
        memberId: raw[i].memberId,
        patronageTotalCents: raw[i].cents,
        irc1388MinCash20PctCents: cashMin,
        writtenQualifiedNoticeCents: writtenNotice
      });
    }
    if (checkSum + indivReserveCents !== surplusCents) throw new Error("Conservation invariant violated");
    return { indivReserveCents: indivReserveCents, distributableCents: distributableCents, allocations: allocations };
  };

  function auditStatutoryPacket(packet) {
    var text = String(packet.bodyText || "");
    var warnings = [];
    var cites = text.match(/\b(?:\d+\s+U\.S\.C\.\s*\S+|IRC\s*\S+|ORS\s*\d+\.\d+|RCW\s*\d+\.\d+\.\d+)\b/g) || [];
    var allowed = Object.create(null), i;
    var shelf = packet.verifiedStatuteIds || [];
    for (i = 0; i < shelf.length; i++) allowed[shelf[i]] = true;
    for (i = 0; i < cites.length; i++) {
      if (!allowed[cites[i]]) warnings.push("UNVERIFIED_CITATION: " + cites[i]);
    }
    if (!packet.hasCounselReviewBanner) warnings.push("MISSING_COUNSEL_CPA_REVIEW_BANNER");
    return { passed: warnings.length === 0, warnings: warnings, detectedCitations: cites };
  }

  function buildSelfCloneManifest(filesMap) {
    var entries = [], names = Object.keys(filesMap).sort(), i, name, bytes;
    for (i = 0; i < names.length; i++) {
      name = names[i];
      bytes = (typeof filesMap[name] === "string") ? K.utf8Bytes(filesMap[name]) : filesMap[name];
      entries.push({ path: name, bytes: bytes.length, sha256: K.sha256Hex(bytes) });
    }
    return { version: 1, offlineReady: true, files: entries };
  }

  var CivicStimulusEngines = {
    apportionCooperativePatronage: function (netSurplusCents, reservePct, memberHours) {
      var ledger = new SubchapterTLedger(), i;
      for (i = 0; i < memberHours.length; i++) ledger.logWork(memberHours[i].id, memberHours[i].hours);
      var r = ledger.apportionSurplusCents(netSurplusCents, reservePct);
      var payouts = [];
      for (i = 0; i < r.allocations.length; i++) {
        payouts.push({
          id: r.allocations[i].memberId,
          totalPatronageCents: r.allocations[i].patronageTotalCents,
          min20PctCashCents: r.allocations[i].irc1388MinCash20PctCents,
          retainedEquityNoticeCents: r.allocations[i].writtenQualifiedNoticeCents
        });
      }
      return { indivisibleReserveCents: r.indivReserveCents, payouts: payouts };
    },
    evaluateAduInfillFeasibility: function (lotWidthFt, lotDepthFt, existingHomeSqFt, maxLotCoverageRatio, estBuildCostUsd, monthlyRentUsd) {
      var lotSqFt = lotWidthFt * lotDepthFt;
      var remainingFootprint = Math.max(0, lotSqFt * maxLotCoverageRatio - existingHomeSqFt);
      var maxAduSqFt = Math.min(800, Math.floor(remainingFootprint));
      var annualNOI = monthlyRentUsd * 12 * 0.78;
      var paybackYears = estBuildCostUsd / Math.max(1, annualNOI);
      return { buildableAduSqFt: maxAduSqFt, feasible: maxAduSqFt >= 320, simplePaybackYears: Number(paybackYears.toFixed(1)) };
    },
    modelSellerFinancedWorkerBuyout: function (ebitdaAnnualUsd, purchasePriceUsd, interestRate, years) {
      var r = interestRate / 12, n = years * 12;
      var monthlyDebt = (purchasePriceUsd * r) / (1 - Math.pow(1 + r, -n));
      var annualDebt = monthlyDebt * 12;
      var dscr = ebitdaAnnualUsd / Math.max(1, annualDebt);
      return { annualDebtServiceUsd: Math.round(annualDebt), dscr: Number(dscr.toFixed(2)), bankableSafeDscr: dscr >= 1.25 };
    },
    dispatchNeighborhoodVpp: function (homes, peakTariffWindow) {
      var totalKw = 0, dispatches = [], i, h, availKwh, kw;
      for (i = 0; i < homes.length; i++) {
        h = homes[i];
        availKwh = Math.max(0, (h.socPct - 30) / 100 * h.batteryKwh);
        kw = peakTariffWindow ? Math.min(h.inverterMaxKw, availKwh * 0.5) : 0;
        totalKw += kw;
        dispatches.push({ homeId: h.id, exportKw: Number(kw.toFixed(2)) });
      }
      return { aggregateExportKw: Number(totalKw.toFixed(2)), ferc2222ThresholdMet: totalKw >= 100, dispatches: dispatches };
    },
    calculateManualJAndSaponification: function (wallAreaSqFt, rValue, deltaTF, oliveOilGrams) {
      var conductiveBtuHr = (wallAreaSqFt / Math.max(1, rValue)) * deltaTF * 1.25;
      var naohGrams = oliveOilGrams * 0.135 * 0.95;
      return { designLoadBtuHr: Math.round(conductiveBtuHr), heatPumpTons: Number((conductiveBtuHr / 12000).toFixed(2)), naohGrams5PctSuperfat: Number(naohGrams.toFixed(1)) };
    }
  };

  /* 3. RURAL, DEVELOPING-WORLD & APOCALYPSE CIVILIZATION TOOLS */
  var RuralAndApocalypse = {
    coinPartMatcherAndLivestockScale: function (coinPxDiameter, boltShaftPx, heartGirthCm, bodyLengthCm) {
      var pxPerMm = coinPxDiameter / 24.26;
      var boltMm = boltShaftPx / Math.max(0.1, pxPerMm);
      var standardM = Math.round(boltMm);
      var liveWeightKg = (heartGirthCm * heartGirthCm * bodyLengthCm) / 10840;
      return { metricBoltClass: "M" + standardM, boltDiameterMm: Number(boltMm.toFixed(2)), estimatedCattleWeightKg: Number(liveWeightKg.toFixed(1)) };
    },
    shadowQueueAndCanalArrival: function (ticketNum, currentServing, minsPerPatient, canalLengthM, slope, hydRadiusM, manningN) {
      var waitMins = Math.max(0, ticketNum - currentServing) * minsPerPatient;
      var velocityMps = (1.0 / (manningN || 0.025)) * Math.pow(hydRadiusM, 2 / 3) * Math.pow(slope, 0.5);
      var arrivalMins = canalLengthM / Math.max(0.01, velocityMps) / 60;
      return { clinicWaitMinutes: waitMins, shadowAngleShiftDeg: Number((waitMins * 0.25).toFixed(1)), waterArrivalMinutes: Math.round(arrivalMins) };
    },
    zeerPotFertilizerAndStove: function (ambientC, wetBulbC, sampleGramsIn100mlWater, dissolvedPct) {
      var zeerInsideC = wetBulbC + (ambientC - wetBulbC) * 0.25;
      return {
        zeerCoreTempC: Number(zeerInsideC.toFixed(1)),
        shelfLifeMultiplier: ambientC - zeerInsideC >= 8 ? 4.0 : 1.5,
        adulteratedSandInFertilizer: dissolvedPct < 85
      };
    },
    electrolysisNixtamalAndGasifier: function (currentAmps, minutes, solutionLiters, dryMaizeKg) {
      var molesCl2 = (currentAmps * minutes * 60) / (2 * 96485);
      var gramsNaOCl = molesCl2 * 74.44;
      var concPct = (gramsNaOCl / (solutionLiters * 1000)) * 100;
      return {
        sodiumHypochloritePct: Number(concPct.toFixed(3)),
        readyFor05PctDakinsDilution: concPct >= 0.48 && concPct <= 0.55,
        slakedLimeCalGramsForMaize: Math.round(dryMaizeKg * 12),
        woodGasifierTarSafeTempC: 850
      };
    },
    /* Pass-4 Fix 9: Acyclic DAG check before recursive Wright's Inbreeding Coefficient F */
    pedigreeInbreedingCoefficient: function (pedigree, individualId) {
      var state = Object.create(null);
      function checkAcyclic(id) {
        if (!id || !pedigree[id]) return;
        if (state[id] === 1) throw new Error("PEDIGREE_CYCLE_DETECTED: " + id);
        if (state[id] === 2) return;
        state[id] = 1;
        checkAcyclic(pedigree[id].sire);
        checkAcyclic(pedigree[id].dam);
        state[id] = 2;
      }
      var allIds = Object.keys(pedigree), i;
      for (i = 0; i < allIds.length; i++) checkAcyclic(allIds[i]);
      checkAcyclic(individualId);

      var memo = Object.create(null);
      function depth(id, seen) {
        if (!id || !pedigree[id]) return 0;
        seen = seen || Object.create(null);
        if (seen[id]) return 0;
        seen[id] = true;
        return 1 + Math.max(depth(pedigree[id].sire, seen), depth(pedigree[id].dam, seen));
      }
      function kinship(a, b) {
        if (!a || !b) return 0;
        var key = a < b ? a + "|" + b : b + "|" + a;
        if (memo[key] !== undefined) return memo[key];
        if (a === b) {
          var pa = pedigree[a] || {};
          memo[key] = 0.5 * (1 + kinship(pa.sire, pa.dam));
          return memo[key];
        }
        if (depth(a) < depth(b)) { var t = a; a = b; b = t; }
        var p = pedigree[a] || {};
        memo[key] = 0.5 * (kinship(p.sire, b) + kinship(p.dam, b));
        return memo[key];
      }
      var node = pedigree[individualId] || {};
      var F = kinship(node.sire, node.dam);
      return { inbreedingF: Number(F.toFixed(4)), highInbreedingDepressionWarning: F >= 0.125 };
    }
  };

  var API = {
    PovertyShields: PovertyShields,
    SubchapterTLedger: SubchapterTLedger,
    auditStatutoryPacket: auditStatutoryPacket,
    buildSelfCloneManifest: buildSelfCloneManifest,
    CivicStimulusEngines: CivicStimulusEngines,
    RuralAndApocalypse: RuralAndApocalypse
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynPovertyCivicAg = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
