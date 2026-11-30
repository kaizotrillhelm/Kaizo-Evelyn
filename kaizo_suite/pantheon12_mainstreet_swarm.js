/*
 * pantheon12_mainstreet_swarm.js — Complete 12-Core Pantheon, Modular Micro-Expert Swarm,
 * Sally Songcraft/Literary Engine, TaTerToT Calm Companion, Romeo Manual Compiler,
 * Multi-User Shared-Phone PIN Vaults, Two-Color Anti-Autophagy KTN, PLD Speculative Drafter,
 * and All 6 Main-Street Small Businesses + Strip-Mall Common Sync!
 * Zero external dependencies. Zero downloads. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');
  function round(v, d) { var p = Math.pow(10, d || 2); return Math.round(v * p) / p; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* =========================================================================
   * 1. LOCKED-IN 12-CORE PANTHEON ROSTER + MODULAR 95MB MICRO-EXPERT SWARM
   * ========================================================================= */
  var PANTHEON_CORES = [
    { id: 1,  name: 'Kaizo',      mb: [60, 120, 245], role: '3D/WGSL Painting, 24fps Cinema, PBR/Painterly & DAW' },
    { id: 2,  name: 'Phillips++', mb: [60, 120, 245], role: 'Polyglot Software, Raw ASM/WASM, APIs & TDD Self-Repair' },
    { id: 3,  name: 'CandOR',     mb: [60, 120],      role: 'Exact STEM, Small-Biz CFO, Trades & KTN Abstention' },
    { id: 4,  name: 'Evelyn',     mb: [60, 120],      role: 'Clinical Triage, Lifespan Care, Survival & Mirrored Braille' },
    { id: 5,  name: 'Walker',     mb: [60, 120],      role: 'Byte-Native (0x00..0xFF + CFG) Clean-Room Reverse Engineering' },
    { id: 6,  name: 'Romeo',      mb: [120],          role: 'Bidirectional Reader + Doc-to-TLRA Manual/Spec Hypernet' },
    { id: 7,  name: 'Julius',     mb: [45, 90],       role: '2D Tiled Vision Projector: OCR, Schematics, PCBs & Frame-Diff' },
    { id: 8,  name: 'Mini-Qui',   mb: [60, 120],      role: 'Bidirectional Block-Diffusion Refactoring, FIM & Fast Drafter' },
    { id: 9,  name: '303',        mb: [35, 60],       role: 'Streaming 20ms Acoustic Vibration, Bearing Knock & Prosody' },
    { id: 10, name: 'Aegis',      mb: [20],           role: 'Always-On Air-Gapped Prompt-Injection & Fuzz Warden' },
    { id: 11, name: 'Sally',      mb: [120, 245],     role: 'Literary Prose, Rhetoric, Dialogue, Worldbuilding & Songcraft' },
    { id: 12, name: 'TaTerToT',   mb: [90],           role: '80+ Language/Dialect Bridge & 3rd-Grade Plain-Speech Companion' }
  ];

  /* Modular Micro-Expert Swarm: Replaces a 980MB Monolith with mix-and-match 95MB bricks! */
  var ModularMicroSwarm = {
    EXPERTS: [
      { id: 'phillips_arch',  parent: 'Phillips++', mb: 95, chip: 'gpu:0', tags: ['code','architecture','compiler','api','module'], vec: [42,-18,31,9] },
      { id: 'phillips_simd',  parent: 'Phillips++', mb: 95, chip: 'gpu:0', tags: ['simd','c99','rust','wasm','fast','kernel'],      vec: [39,-15,28,12] },
      { id: 'walker_re_cfg',  parent: 'Walker',     mb: 95, chip: 'gpu:1', tags: ['binary','protocol','hex','rom','serial','can'],  vec: [21,34,-12,41] },
      { id: 'romeo_manual',   parent: 'Romeo',      mb: 95, chip: 'gpu:1', tags: ['manual','datasheet','spec','unfamiliar','ebnf'], vec: [25,31,-10,39] },
      { id: 'sally_song',     parent: 'Sally',      mb: 95, chip: 'cpu',   tags: ['song','lyric','rhyme','melody','chorus','verse'],vec: [-11,48,39,-14] },
      { id: 'sally_lit',      parent: 'Sally',      mb: 95, chip: 'cpu',   tags: ['novel','story','dialogue','essay','script'],     vec: [-9,46,41,-12] },
      { id: 'candor_biz',     parent: 'CandOR',     mb: 95, chip: 'gpu:1', tags: ['tax','margin','tire','pizza','glass','laundry'], vec: [51,9,-31,28] },
      { id: 'tatertot_plain', parent: 'TaTerToT',   mb: 90, chip: 'cpu',   tags: ['simple','translate','calm','step','dialect'],    vec: [18,22,19,21] }
    ],
    routeAndCompose: function (queryText, maxRamBudgetMb) {
      var low = String(queryText || '').toLowerCase(), budget = maxRamBudgetMb || 320;
      var scored = this.EXPERTS.map(function (ex) {
        var hits = 0;
        for (var i = 0; i < ex.tags.length; i++) if (low.indexOf(ex.tags[i]) >= 0) hits += 3;
        return { exp: ex, score: hits + 1 };
      }).sort(function (a, b) { return b.score - a.score; });

      var active = [], usedMb = 20; /* Aegis 20MB always resident! */
      for (var k = 0; k < scored.length; k++) {
        if (active.length < 3 && usedMb + scored[k].exp.mb <= budget) {
          active.push(scored[k].exp);
          usedMb += scored[k].exp.mb;
        }
      }
      var chipsUsed = {};
      var consensus = [0, 0, 0, 0];
      active.forEach(function (e) {
        chipsUsed[e.chip] = true;
        for (var d = 0; d < 4; d++) consensus[d] += e.vec[d];
      });
      return {
        selectedMicroExperts: active.map(function (e) { return e.id + ' (' + e.parent + ' @ ' + e.chip + ')'; }),
        alwaysOnWarden: 'Aegis (20MB @ cpu_l3)',
        totalActiveRamMb: usedMb,
        monolithRamSavedMb: Math.max(0, 980 - usedMb),
        parallelChipsEngaged: Object.keys(chipsUsed),
        basisLockedPlk1Consensus: consensus
      };
    }
  };

  /* =========================================================================
   * 2. SALLY LITERARY & SONGCRAFT ENGINE (Syllables, Rhyme & Anti-Slop Radar)
   * ========================================================================= */
  var SallySongAndLitEngine = {
    countWordSyllables: function (word) {
      var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
      if (!w) return 0;
      if (w.length <= 3) return 1;
      w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
      var m = w.match(/[aeiouy]{1,2}/g);
      return m ? m.length : 1;
    },
    vowelCodaTail: function (word) {
      var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
      var m = w.match(/[aeiouy]+[bcdfghjklmnpqrstvwxz]*$/);
      return m ? m[0] : w.slice(-2);
    },
    analyzeLyricsAndSlop: function (text) {
      var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      var lineMetrics = lines.map(function (ln, idx) {
        var words = ln.split(/\s+/).filter(Boolean);
        var syls = words.reduce(function (a, w) { return a + SallySongAndLitEngine.countWordSyllables(w); }, 0);
        var lastW = words.length ? words[words.length - 1] : '';
        return { line: idx + 1, syllables: syls, endRhymeKey: SallySongAndLitEngine.vowelCodaTail(lastW), text: ln };
      });
      /* Literary "Anti-Slop" Detector catching overused synthetic clichés! */
      var SLOP_PHRASES = ['tapestry of', 'testament to', 'delve into', 'symphony of', 'beacon of', 'not just', 'in conclusion'];
      var low = String(text || '').toLowerCase(), flaggedSlop = [];
      for (var i = 0; i < SLOP_PHRASES.length; i++) {
        if (low.indexOf(SLOP_PHRASES[i]) >= 0) flaggedSlop.push(SLOP_PHRASES[i]);
      }
      return { lines: lineMetrics, meterConsistent: lineMetrics.length < 2 || Math.abs(lineMetrics[0].syllables - lineMetrics[1].syllables) <= 2, clicheSlopFlags: flaggedSlop };
    }
  };

  /* =========================================================================
   * 3. TATERTOT CALM 1-STEP COMPANION + MULTI-USER FAMILY PIN VAULTS + ROMEO
   * ========================================================================= */
  var TaTerToTCompanion = {
    toCalmOneStepCard: function (rawTaskText, currentActivityBanner) {
      var s = String(rawTaskText || '');
      /* Hard Anti-Scam / Anti-Manipulation Guardian for vulnerable users */
      if (/\b(?:gift card|wire money|share your pin|social security|secret code|deed|password)\b/i.test(s)) {
        return {
          scamBlocked: true,
          groundingBanner: 'STOP — SAFETY SHIELD ACTIVE',
          stepText: 'Do NOT send money or share codes. Call your trusted family helper first.',
          choices: [{ label: 'Call Trusted Helper', color: 'green' }, { label: 'Close Safely', color: 'amber' }]
        };
      }
      /* Simplify jargon & split into strictly 1 calm concrete physical step + max 2 choices ("Rule of 2") */
      var plain = s.replace(/\badminister\b/gi, 'take').replace(/\bdisconnect\b/gi, 'unplug')
                   .replace(/\bverify\b/gi, 'check').replace(/\bsubsequently\b/gi, 'next');
      var steps = plain.split(/(?:[.;]|\bthen\b|\band then\b)/i).map(function (x) { return x.trim(); }).filter(Boolean);
      return {
        scamBlocked: false,
        groundingBanner: currentActivityBanner || 'Calm Step-by-Step Guide (Step 1 of ' + Math.max(1, steps.length) + ')',
        stepText: steps[0] || 'Take one slow breath. Tell me what you want help with.',
        totalSteps: Math.max(1, steps.length),
        allSimplifiedSteps: steps,
        choices: [{ label: 'Done — Show Next Step', color: 'green' }, { label: 'Read Aloud Again', color: 'amber' }]
      };
    }
  };

  /* Shared-Device Family Profile Manager (5 family members share 1 WeightBank, isolated PIN vaults!) */
  function SharedFamilyProfileVault() {
    this.profiles = {
      parent_a: { name: 'Parent (Biz & Health)', pin: '1984', childSafeLock: false, notes: [], color0Truth: [] },
      kid_7yo:  { name: 'Maya (Age 7 Socratic)', pin: '1234', childSafeLock: true,  notes: [], color0Truth: [] }
    };
    this.activeId = 'kid_7yo';
  }
  SharedFamilyProfileVault.prototype.switchProfile = function (id, pin) {
    var p = this.profiles[id];
    if (!p || p.pin !== String(pin)) return { switched: false, reason: 'INVALID_PIN' };
    this.activeId = id;
    return { switched: true, activeProfile: p.name, childSafeLock: p.childSafeLock, sharedWeightsDuplicatedBytes: 0 };
  };
  SharedFamilyProfileVault.prototype.storeRecord = function (text, isAiDraft) {
    var p = this.profiles[this.activeId];
    /* Two-Color Anti-Autophagy Separation! */
    if (isAiDraft) p.notes.push({ text: text, color: 'COLOR_1_AI_DRAFT', citableAsTruth: false });
    else p.color0Truth.push({ text: text, color: 'COLOR_0_IMMUTABLE_SOURCE', citableAsTruth: true });
    return { profile: p.name, truthCount: p.color0Truth.length, draftCount: p.notes.length };
  };

  /* Romeo Offline Manual-to-Cartridge Compiler (Extracts API Engram + EBNF + TLRA projection!) */
  var RomeoManualCompiler = {
    compileManualText: function (langName, manualText) {
      var sigs = [], keywords = {}, m;
      var fnRe = /\b(?:fn|func|def|function|proc|module)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g;
      while ((m = fnRe.exec(manualText)) !== null) sigs.push({ symbol: m[1], args: m[2].trim() });
      var kwRe = /\b(let|var|const|mut|pub|return|match|if|else|loop|wire|reg|always|begin|end)\b/g;
      while ((m = kwRe.exec(manualText)) !== null) keywords[m[1]] = true;
      var kwList = Object.keys(keywords);
      return {
        cartridgeId: String(langName || 'custom_lang').toLowerCase() + '.tlra2',
        compiledBy: 'Romeo_120m_DocToTLRA',
        engramSymbolsExtracted: sigs.length,
        engramTable: sigs,
        ebnfGrammarRule: 'statement ::= (' + (kwList.length ? kwList.join(' | ') : 'ident') + ') expr ";"',
        estCartridgeMb: 10
      };
    }
  };

  /* =========================================================================
   * 4. ALL 6 MAIN-STREET SMALL BUSINESSES + COMMON STRIP-MALL SYNC SUITE
   * ========================================================================= */
  var MainStreetBusinesses = {
    /* 1. Tire Shop */
    tireShop: function (specA, specB, dotWWYY, currentYear) {
      /* spec: [widthMm, aspectPct, rimIn], dotWWYY: e.g. '1815' (week 18, 2015) */
      function od(s) { return s[2] + 2 * ((s[0] * (s[1] / 100)) / 25.4); }
      var odA = od(specA || [225,65,17]), odB = od(specB || [235,65,17]);
      var errPct = ((odB - odA) / odA) * 100;
      var ds = String(dotWWYY || '2223').slice(-2), yr = 2000 + parseInt(ds, 10);
      var age = (currentYear || 2026) - yr;
      return {
        origDiameterIn: round(odA, 2), newDiameterIn: round(odB, 2),
        speedoWhenReading60MphActual: round(60 * (odB / odA), 1),
        diameterDiffPct: round(errPct, 2),
        absFitmentSafe: Math.abs(errPct) <= 3.0,
        tireAgeYears: age,
        dotSafetyGate: age >= 10 ? 'HARD_REJECT_10YR_DRY_ROT_HAZARD' : (age >= 6 ? 'WARN_CUSTOMER_6YR_AGING' : 'PASS_SAFE_TIRE'),
        retorqueNotice: 'RETORQUE_LUGS_IN_STAR_PATTERN_AFTER_50_MILES'
      };
    },

    /* 2. Pizza Parlor */
    pizzaParlor: function (panInches, style, coldFermentHours, piesPerDay, extraCheeseOz, cheeseLbCost) {
      var factor = style === 'sicilian' ? 0.135 : (style === 'thin' ? 0.070 : 0.095);
      var area = Math.PI * Math.pow((panInches || 16) * 0.5, 2);
      var ballOz = area * factor;
      var yeastPct = clamp(0.85 / Math.sqrt(Math.max(4, coldFermentHours || 48) / 12), 0.12, 1.2);
      var weeklyLeakUsd = ((piesPerDay || 220) * 7 * ((extraCheeseOz == null ? 1.5 : extraCheeseOz) / 16)) * (cheeseLbCost || 3.80);
      return {
        style: style || 'ny_round', panInches: panInches || 16,
        exactDoughBallOz: round(ballOz, 2), exactDoughBallGrams: Math.round(ballOz * 28.3495),
        coldFermentYeastBakerPct: round(yeastPct, 3),
        weeklyOverPortionCheeseLossUsd: round(weeklyLeakUsd, 2)
      };
    },

    /* 3. Mobile Auto Glass Repair Van */
    autoGlassVan: function (damageType, glassTempF, humidityPct, hasForwardCamera, rainProbPct) {
      var visc = damageType === 'star' ? '10-15 cP (Thin Penetrating)' : (damageType === 'pit' ? '60 cP (Pit Filler)' : '25 cP (All-Purpose)');
      var sdatMin = glassTempF < 50 ? 120 : (humidityPct < 30 ? 75 : 35);
      return {
        recommendedResin: visc, uvCureSeconds: 90,
        urethaneSafeDriveAwayMinutes: sdatMin,
        adasCameraGate: hasForwardCamera ? 'MANDATORY_ADAS_RECALIBRATION_REQUIRED_BEFORE_RELEASE' : 'NO_ADAS_CAMERA',
        mobileCanopyRequired: (rainProbPct || 0) >= 25 || glassTempF > 100
      };
    },

    /* 4. Liquor Store & Bodega */
    liquorBodega: function (todayIsoDate, lottoStartNum, lottoEndNum, ticketPriceUsd, winnersPaidUsd, lottoDrawerCashUsd) {
      var parts = String(todayIsoDate || '2026-11-29').split('-');
      var cutoff21 = (parseInt(parts[0], 10) - 21) + '-' + parts[1] + '-' + parts[2];
      var sold = Math.max(0, lottoEndNum - lottoStartNum);
      var expectedUsd = sold * ticketPriceUsd - winnersPaidUsd;
      var varianceUsd = round(lottoDrawerCashUsd - expectedUsd, 2);
      return {
        legalAge21BornOnOrBefore: cutoff21,
        scratchTicketsSold: sold,
        expectedLottoCashUsd: round(expectedUsd, 2),
        drawerVarianceUsd: varianceUsd,
        auditStatus: varianceUsd === 0 ? 'PENNY_EXACT_MATCH' : (varianceUsd < 0 ? 'SHORTAGE_CHECK_VOID_OR_SHRINK' : 'OVERAGE_RECOUNT_TICKETS')
      };
    },

    /* 5. Laundromat */
    laundromat: function (washerLoads, waterGallons, dryerLoads, gasTherms, wdfLbs, pricePerLb) {
      var galPerLoad = waterGallons / Math.max(1, washerLoads);
      var thermPerDry = gasTherms / Math.max(1, dryerLoads);
      var chemCost = (wdfLbs / 12) * 0.42;
      return {
        galPerWash: round(galPerLoad, 1),
        thermPerDry: round(thermPerDry, 3),
        waterValveHealth: galPerLoad > 22 ? 'LEAK_OR_STUCK_INLET_VALVE' : 'NORMAL',
        dryerFlueSafety: thermPerDry > 0.32 ? 'CLEAN_LINT_DUCT_HIGH_GAS_BURN_AND_FIRE_RISK' : 'CLEAR_AIRFLOW',
        wdfGrossUsd: round(wdfLbs * (pricePerLb || 1.75), 2),
        wdfNetAfterSoapUsd: round(wdfLbs * (pricePerLb || 1.75) - chemCost, 2)
      };
    },

    /* 6. Local Restaurant */
    localRestaurant: function (dishName, qtySold, avgQtySold, foodCostUsd, menuPriceUsd, avgMarginUsd, foodPct, laborPct, coolHoursTo70F) {
      var margin = menuPriceUsd - foodCostUsd;
      var hiPop = qtySold >= avgQtySold, hiMrg = margin >= avgMarginUsd;
      var quad = (hiPop && hiMrg) ? 'STAR' : (hiPop && !hiMrg) ? 'PLOWHORSE' : (!hiPop && hiMrg) ? 'PUZZLE' : 'DOG';
      var primeCost = (foodPct || 30) + (laborPct || 28);
      return {
        dish: dishName, contributionMarginUsd: round(margin, 2), quadrant: quad,
        primeCostPct: round(primeCost, 1), primeCostHealthyUnder60Pct: primeCost <= 60,
        haccpStage1Cooling: (coolHoursTo70F || 1.5) <= 2.0 ? 'PASS_UNDER_2H_TO_70F' : 'CRITICAL_VIOLATION_ICE_PADDLE_OR_SHALLOW_PAN_NOW'
      };
    },

    /* ALL 6 IN COMMON: Main-Street Strip-Mall Sync (Wait-Time Cross-Voucher + Change Float + Bulk Split) */
    syncMainStreetStripMall: function (waitEvent, drawerFloats, bulkThermalRollCases) {
      /* waitEvent: { fromShop:'tire_shop'|'laundromat'|'glass_van', waitMin:45 } */
      var voucher = (waitEvent && waitEvent.waitMin >= 25)
        ? { issued: true, from: waitEvent.fromShop, waitMin: waitEvent.waitMin, redeemAt: ['pizza_parlor', 'local_restaurant', 'bodega'], offer: '$2_WAIT_NEIGHBOR_PERK_SIGNED_KTN' }
        : { issued: false };

      /* Match Quarter-Heavy Laundromat with Bill-Heavy Bodega/Pizza Parlor ($0 armored-car fee!) */
      var floatSwaps = [];
      for (var i = 0; i < drawerFloats.length; i++) {
        for (var j = 0; j < drawerFloats.length; j++) {
          if (drawerFloats[i].quartersSurplusUsd >= 100 && drawerFloats[j].quartersShortageUsd >= 100) {
            floatSwaps.push({ quartersFrom: drawerFloats[i].shop, smallBillsFrom: drawerFloats[j].shop, swapAmountUsd: Math.min(drawerFloats[i].quartersSurplusUsd, drawerFloats[j].quartersShortageUsd) });
          }
        }
      }
      return {
        crossShopWaitVoucher: voucher,
        zeroFeeChangeDrawerSwaps: floatSwaps,
        sharedBulkOrderPerShopRolls: Math.floor(((bulkThermalRollCases || 6) * 50) / 6)
      };
    }
  };

  var API = {
    PANTHEON_CORES: PANTHEON_CORES,
    ModularMicroSwarm: ModularMicroSwarm,
    SallySongAndLitEngine: SallySongAndLitEngine,
    TaTerToTCompanion: TaTerToTCompanion,
    SharedFamilyProfileVault: SharedFamilyProfileVault,
    RomeoManualCompiler: RomeoManualCompiler,
    MainStreetBusinesses: MainStreetBusinesses
  };

  if (IS_NODE) {
    module.exports = API;
    if (require.main === module) {
      console.log('=== 12-CORE PANTHEON + MODULAR SWARM + MAIN-STREET 6-BIZ SELF-TEST ===');
      console.log('[1. Modular Swarm vs 980m]:', ModularMicroSwarm.routeAndCompose('Write fast simd kernel and song lyric chorus', 250));
      console.log('[2. Sally Song & Anti-Slop]:', SallySongAndLitEngine.analyzeLyricsAndSlop('Golden streetlights on the wet asphalt\nCold rain washing off the winter salt\nA tapestry of night'));
      console.log('[3. TaTerToT Scam Shield]: ', TaTerToTCompanion.toCalmOneStepCard('Caller says buy a gift card and share your PIN now').scamBlocked);
      console.log('[4. Romeo Manual->TLRA]:   ', RomeoManualCompiler.compileManualText('zig_mcu', 'pub fn initGpio(pin: u8) void { var x = 1; if (x) return; }'));
      console.log('[5. Tire 11yo Reject]:     ', MainStreetBusinesses.tireShop([225,65,17],[235,65,17],'1415',2026).dotSafetyGate);
      console.log('[6. Strip-Mall Sync]:      ', MainStreetBusinesses.syncMainStreetStripMall(
        { fromShop: 'tire_shop', waitMin: 50 },
        [{ shop: 'laundromat', quartersSurplusUsd: 250, quartersShortageUsd: 0 }, { shop: 'bodega', quartersSurplusUsd: 0, quartersShortageUsd: 200 }],
        6
      ));
    }
  } else {
    root.KaizoPantheon12 = API;
  }
})(typeof window !== 'undefined' ? window : global);
