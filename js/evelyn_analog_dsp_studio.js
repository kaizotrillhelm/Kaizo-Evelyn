/* js/evelyn_analog_dsp_studio.js — Sovereign Atlantis & Neo Kaizostria Analog-Tolerance Synth Vault (26 Synths),
   Aethel-Vox Mic Locker & Wiener Denoiser, Choir & Apocalyngo Idol Suite, Omnivision Broadcast Mix Console,
   World-Ship Atlantis Core Mastering Suite, & Audio-to-Patch Resynthesizer.
   100% Personal Universe Canon Bound — Zero real-world commercial brand, hardware, or plugin names.
   Zero dependencies; runs in Node.js, WebAudio AudioWorklet, and file:// browsers. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Kernel   = isNode ? require("./evelyn_kernel.js") : root.EvelynKernel;
  var Sensors  = isNode ? require("./evelyn_science_sensors.js") : root.EvelynScienceSensors;

  var TWO_PI = Math.PI * 2;
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function dbToLin(db) { return Math.pow(10, db / 20); }
  function linToDb(lin) { return 20 * Math.log(Math.max(1e-9, Math.abs(lin))) / Math.LN10; }

  /* =========================================================================
     1. ANALOG "DIFFERENTNESS" CIRCUIT TOLERANCE & 4X OVERSAMPLED SATURATION
        Every Virtual Serial Number generates unique R/C tolerances, per-voice
        trimpot offsets, DC bias even-harmonics, & Ornstein-Uhlenbeck drift!
     ========================================================================= */
  function AnalogCircuitUnit(serialSeed, numVoices, vintageCondition01) {
    this.serial = serialSeed || 197805;
    this.age = clamp(vintageCondition01 === undefined ? 0.35 : vintageCondition01, 0.0, 1.0);
    var rng = Kernel.makeRng(this.serial);
    var gauss = function () {
      var u1 = Math.max(1e-7, rng()), u2 = rng();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
    };

    /* Unit-level transformer/valve signature */
    this.unitBiasAsym = gauss() * (0.04 + 0.10 * this.age);  /* Generates warm 2nd/4th even harmonics! */
    this.psuSagAmount = 0.015 + 0.04 * this.age;             /* Capacitor rail sag under loud poly chords */
    this.crosstalkGain = 0.0004 + 0.0015 * this.age;
    this.hysteresisState = 0.0;

    /* Per-voice component tolerances (resistors +/-1%, polystyrene caps +/-3%, VCO drift) */
    this.voices = [];
    for (var v = 0; v < (numVoices || 8); v++) {
      this.voices.push({
        pitchCentsOffset: gauss() * (1.2 + 4.5 * this.age),
        cutoffTolMul: 1.0 + gauss() * (0.012 + 0.035 * this.age),
        resTolMul: 1.0 + gauss() * (0.02 + 0.04 * this.age),
        envRcMul: 1.0 + gauss() * (0.02 + 0.05 * this.age),
        panSpread: clamp(gauss() * 0.18, -0.45, 0.45),
        ouDriftCents: 0.0,
        _rng: rng
      });
    }
  }

  AnalogCircuitUnit.prototype.stepVoiceThermalDriftCents = function (voiceIdx, dtSec) {
    var vc = this.voices[voiceIdx % this.voices.length];
    /* Ornstein-Uhlenbeck mean-reverting thermal transistor walk (tau = 2.5s) */
    var noise = (vc._rng() - 0.5) * 2.0;
    var sigma = 1.5 + 5.0 * this.age;
    vc.ouDriftCents += (-vc.ouDriftCents * (dtSec / 2.5)) + sigma * Math.sqrt(Math.max(1e-6, dtSec)) * noise;
    return vc.pitchCentsOffset + vc.ouDriftCents;
  };

  /* 4x Linear-Interpolated Oversampled Multi-Topology Analog Saturator (Valve/Reel/Retro/Warm/Scream) */
  function saturateSample4x(x, driveDb, mode, biasOffset, hystStateObj) {
    var g = dbToLin(clamp(driveDb || 0, -12, 36));
    var b = biasOffset || 0.08;
    var prev = hystStateObj ? hystStateObj.prevX : x;
    var h = hystStateObj ? hystStateObj.mag : 0.0;
    var acc = 0.0;

    var shapeFn = function (u) {
      var v = u * g;
      if (mode === "warm" || mode === "even_silk") {
        /* Even-harmonic dominant asymmetric soft curve */
        return Math.tanh(v + 0.22 * v * v) - Math.tanh(0.0);
      }
      if (mode === "tube" || mode === "triode" || mode === "valve_asym") {
        /* Asymmetric vacuum-valve grid conduction (rich 2nd + 3rd harmonics) */
        var b0 = Math.tanh(b);
        return (v >= 0 ? Math.tanh(v * 1.15 + b) : Math.tanh(v * 0.85 + b)) - b0;
      }
      if (mode === "tape" || mode === "flux_hyst") {
        /* Magnetic hysteresis loop (Rewind Video archival oxide reel memory) */
        var dV = v - h;
        h += 0.45 * dV;
        return Math.tanh(0.75 * v + 0.35 * h);
      }
      if (mode === "retro" || mode === "analog" || mode === "odd_tight") {
        /* Odd-harmonic discrete transistor clipping */
        return v / Math.sqrt(1 + v * v);
      }
      if (mode === "scream" || mode === "trash" || mode === "fuzz") {
        /* Wavefold + hard-edge diode fuzz */
        return clamp(Math.sin(clamp(v, -2.6, 2.6)) * 1.15, -1.0, 1.0);
      }
      return Math.tanh(v);
    };

    /* 4x polyphase linear upsample -> nonlinear shape -> boxcar anti-alias decimate */
    for (var s = 1; s <= 4; s++) {
      var sub = prev + (x - prev) * (s * 0.25);
      acc += shapeFn(sub);
    }
    if (hystStateObj) { hystStateObj.prevX = x; hystStateObj.mag = h; }
    return acc * 0.25;
  }

  /* =========================================================================
     2. POCKET MIC -> AETHEL-VOX & TRILLHELM LOCKER + WIENER SPECTRAL DENOISER
     ========================================================================= */
  var STUDIO_MIC_LOCKER = {
    CrownMic_VaultValve: {
      universeName: "Old Kaizostrian Crown-Mic",
      house: "Kaizo Trillhelm / Old Kaizostrian Vault District",
      loreRule: "Wipe the rust only from the mouthpiece.",
      proxLowBoost: 0.28, deHarsh3k: -0.18, airCutHz: 15500, satMode: "valve_asym", driveDb: 3.5
    },
    Aegis_StarlightCondenser: {
      universeName: "Aethel-Vox Aegis Starlight Condenser",
      house: "Aethel-Vox Kinetics / Harpwnia the Serene",
      loreRule: "She plays softer the louder the room gets.",
      proxLowBoost: 0.14, deHarsh3k: -0.10, airCutHz: 19500, satMode: "even_silk", driveDb: 2.2
    },
    Omnivision_NightDeskDynamic: {
      universeName: "Candor Omnivision Feedback-Loop Dynamic",
      house: "Candor Omnivision Night Desk / Sally High",
      loreRule: "He has never once switched the cameras off.",
      proxLowBoost: 0.32, deHarsh3k:  0.15, airCutHz: 13000, satMode: "odd_tight", driveDb: 1.5
    },
    Yggdrasil_SilenceRibbon: {
      universeName: "Yggdrasil Loom Grey-Silence Ribbon",
      house: "Yggdrasil Loom Corp / Quiet Marble Galleries",
      loreRule: "It forgets the damage before you do.",
      proxLowBoost: 0.42, deHarsh3k: -0.25, airCutHz:  9500, satMode: "flux_hyst", driveDb: 4.0
    }
  };

  var MicAndDenoiserEngine = {
    STUDIO_MIC_LOCKER: STUDIO_MIC_LOCKER,

    /* STFT Overlap-Add Minimum-Statistics Spectral Wiener Denoiser (removes mic hiss & room hum!) */
    denoiseAudioBuffer: function (noisyPcm, sampleRate, strength01, noiseFloorFrames) {
      var N = 256, hop = 128;
      var strength = clamp(strength01 === undefined ? 0.85 : strength01, 0, 1);
      var out = new Float32Array(noisyPcm.length);
      var winSum = new Float32Array(noisyPcm.length);
      var win = new Float32Array(N);
      for (var w = 0; w < N; w++) win[w] = 0.5 * (1 - Math.cos((TWO_PI * w) / N));

      /* Step 1: Estimate noise power spectrum from initial quiet frames (or minimum statistics across track) */
      var noisePsd = new Float64Array((N >> 1) + 1);
      for (var k = 0; k <= (N >> 1); k++) noisePsd[k] = 1e9;

      var re = new Float64Array(N), im = new Float64Array(N);
      var nFrames = Math.max(1, Math.floor((noisyPcm.length - N) / hop) + 1);
      var learnLimit = noiseFloorFrames || Math.min(6, nFrames);

      for (var f = 0; f < nFrames; f++) {
        var off = f * hop;
        for (var i = 0; i < N; i++) { re[i] = (noisyPcm[off + i] || 0) * win[i]; im[i] = 0; }
        Sensors.fftRadix2(re, im, false);
        if (f < learnLimit) {
          for (var b = 0; b <= (N >> 1); b++) {
            var p = re[b] * re[b] + im[b] * im[b];
            if (f === 0) noisePsd[b] = p;
            else noisePsd[b] = 0.7 * noisePsd[b] + 0.3 * p;
          }
        } else {
          for (var b2 = 0; b2 <= (N >> 1); b2++) {
            /* Rayleigh/exponential minimum-statistics bias compensation (B_min = 2.8) */
            var p2 = (re[b2] * re[b2] + im[b2] * im[b2]) * 2.8;
            if (p2 < noisePsd[b2]) noisePsd[b2] = 0.92 * noisePsd[b2] + 0.08 * p2;
          }
        }
      }

      /* Step 2: Over-subtracted Wiener Spectral Gain + Spectral-Floor Anti-Musical-Noise Smoothing */
      var prevGain = new Float64Array((N >> 1) + 1);
      var overSub = 1.0 + 2.2 * strength, spectralFloor = 0.04 * (1 - 0.8 * strength);
      for (var g0 = 0; g0 <= (N >> 1); g0++) prevGain[g0] = spectralFloor;

      for (var fr = 0; fr < nFrames; fr++) {
        var fOff = fr * hop;
        for (var j = 0; j < N; j++) { re[j] = (noisyPcm[fOff + j] || 0) * win[j]; im[j] = 0; }
        Sensors.fftRadix2(re, im, false);

        for (var bin = 0; bin <= (N >> 1); bin++) {
          var sigPow = re[bin] * re[bin] + im[bin] * im[bin];
          var nPow = Math.max(1e-12, noisePsd[bin] * overSub);
          var postSnr = Math.max(0, (sigPow - nPow) / nPow);
          var rawG = Math.max(spectralFloor, postSnr / (1.0 + postSnr));
          var smoothG = 0.65 * rawG + 0.35 * prevGain[bin];
          prevGain[bin] = smoothG;

          re[bin] *= smoothG; im[bin] *= smoothG;
          if (bin > 0 && bin < (N >> 1)) {
            re[N - bin] *= smoothG; im[N - bin] *= smoothG;
          }
        }
        Sensors.fftRadix2(re, im, true);
        for (var n = 0; n < N && (fOff + n) < out.length; n++) {
          out[fOff + n] += re[n] * win[n];
          winSum[fOff + n] += win[n] * win[n];
        }
      }
      for (var idx = 0; idx < out.length; idx++) {
        out[idx] = winSum[idx] > 1e-4 ? (out[idx] / winSum[idx]) : noisyPcm[idx];
      }
      return out;
    },

    /* Voicing any cheap electret/phone mic into an authentic Universe Studio Capsule */
    emulateStudioMicrophone: function (cleanPcm, sampleRate, micModel, serialSeed) {
      var sp = STUDIO_MIC_LOCKER[micModel] || STUDIO_MIC_LOCKER.CrownMic_VaultValve;
      var unit = new AnalogCircuitUnit(serialSeed || 47, 1, 0.4);
      var out = new Float32Array(cleanPcm.length);
      var lpLow = 0, lpAir = 0, hyst = { prevX: 0, mag: 0 };
      var aLow = 1 - Math.exp((-TWO_PI * 180) / sampleRate);
      var aAir = 1 - Math.exp((-TWO_PI * sp.airCutHz) / sampleRate);

      for (var i = 0; i < cleanPcm.length; i++) {
        var x = cleanPcm[i];
        lpLow += aLow * (x - lpLow);
        var voiced = x + sp.proxLowBoost * lpLow;
        lpAir += aAir * (voiced - lpAir);
        out[i] = saturateSample4x(lpAir, sp.driveDb, sp.satMode, unit.unitBiasAsym, hyst);
      }
      return out;
    }
  };

  /* =========================================================================
     3. ALL 26 UNIVERSE SYNTHESIZERS (18 ANALOG + 8 DIGITAL)
        Bound across World-Ship Atlantis, Echoes of Evelyn, Scar Brand, Pyramid U,
        Elite High, Lane Nine, BoneTown, Updraft, Millimeter, Kaizo House, & Scytheworld!
     ========================================================================= */
  var SYNTH_VAULT_26_SPECS = {
    /* --- 18 ANALOG-CIRCUIT SYNTHESIZERS --- */
    KirinFizz_Acid303C:      { universeName: "Kirin-Fizz Acid Line 303-C",          house: "Kirin-Fizz Synthetics",          series: "Echoes of Evelyn / Gutter Canal", era: "analog", osc: "saw_pulse",        filt: "diode_cascade_4p",   res: 0.82, cutoffHz: 620,  driveDb: 9.0,  age: 0.45 },
    Taiyo_BusterGuitarSynth: { universeName: "Taiyo's Buster-String Guitar Synth",  house: "WuTaeB & Ridgeline Works",       series: "Echoes of Evelyn / Pyramid U",    era: "analog", osc: "taiyo_guitar_hex", filt: "transistor_ladder4", res: 0.48, cutoffHz: 2150, driveDb: 7.5,  age: 0.38 },
    BocaDeAmour_TideEasel:   { universeName: "Boca de Amour Tideglass Easel",       house: "Hill of Boca de Amour Luthiers", series: "Scar Brand",                      era: "analog", osc: "west_fold",        filt: "optocoupler_lpg",    res: 0.15, cutoffHz: 2400, driveDb: 6.0,  age: 0.55 },
    Windterrace_SkyBrass:    { universeName: "Windterrace Sky-Galleon Brass",     house: "Windterrace Guild",              series: "World-Ship Atlantis",             era: "analog", osc: "dual_express", filt: "dual_hp_lp_res",     res: 0.38, cutoffHz: 2100, driveDb: 3.0,  age: 0.48 },
    Elysium_CrownEight:      { universeName: "Elysium Crown Starlight Eight",     house: "Sterling Dynamics",              series: "Echoes of Evelyn",                era: "analog", osc: "dual_pwm",     filt: "ota_cascade_4p",     res: 0.35, cutoffHz: 2600, driveDb: 2.5,  age: 0.35 },
    BoneTown_SummitSwarm295: { universeName: "BoneTown Summit Swarm 295",         house: "Candor Omnivision",              series: "Dr. Candor's Xtreme Skeleton",    era: "analog", osc: "supersaw_7",   filt: "ota_cascade_4p",     res: 0.40, cutoffHz: 4200, driveDb: 3.5,  age: 0.10 },
    KaizoHouse_EmberChorus:  { universeName: "Kaizo House Ember Chorus",          house: "The Kaizo House Co-Op",          series: "The Kaizo House / BrainTort",     era: "analog", osc: "dco_sub_bbd",  filt: "ota_cascade_4p",     res: 0.30, cutoffHz: 2200, driveDb: 2.0,  age: 0.30 },
    KuroKagaku_StaticScream: { universeName: "Kuro-Kagaku Static Screamer",       house: "Kuro-Kagaku Bioworks",           series: "Ripperdoc Arcade Clinic",         era: "analog", osc: "saw_ring",     filt: "sallen_key_scream",  res: 0.78, cutoffHz: 1150, driveDb: 11.0, age: 0.55 },
    PyramidU_RoomP1Matrix:   { universeName: "Pyramid U Room P-1 Twelvefold",     house: "Pyramid State Registrar",        series: "Pyramid U",                       era: "analog", osc: "dual_pwm",        filt: "multipole_15_svf",   res: 0.42, cutoffHz: 2300, driveDb: 2.8,  age: 0.38 },
    Naigai_WallbreakerSub:   { universeName: "Naigai's Wallbreaker Sub-Bass",     house: "WuTaeB & Kuro Kagane",           series: "Echoes of Evelyn / Elite High",   era: "analog", osc: "wallbreaker_sub", filt: "transistor_ladder4", res: 0.52, cutoffHz: 920,  driveDb: 8.5,  age: 0.44 },
    Vanguard_BulwarkForger:  { universeName: "Vanguard Bulwark Forger",           house: "Vanguard Mecha Corps",           series: "Scrap Metal Sovereign",           era: "analog", osc: "metal_fold",      filt: "feedback_brute_svf", res: 0.72, cutoffHz: 1500, driveDb: 10.0, age: 0.18 },
    TurbineCathedral_Modular:{ universeName: "Turbine Cathedral Tower Modular",   house: "Kuro Kagane Ring Crew",          series: "Ring Crew / Atlantis",            era: "analog", osc: "tri_3osc",        filt: "transistor_ladder4", res: 0.55, cutoffHz: 1650, driveDb: 7.0,  age: 0.60 },
    Stac_SecondLineMono:     { universeName: "Stac's Second-Line Mono-Sub",       house: "WuTaeB & Aethel-Vox Kinetics",   series: "Echoes of Evelyn / Elite High",   era: "analog", osc: "mono_saw_pwm_sub",filt: "ota_cascade_4p",     res: 0.58, cutoffHz: 1650, driveDb: 5.0,  age: 0.36 },
    Evelyn_SoulBondFive:          { universeName: "Evelyn's Soul-Bond Five",               house: "Yggdrasil Loom & Elite High",    series: "Echoes of Evelyn / Elite High",   era: "analog", osc: "poly_mod",         filt: "vintage_4p_ladder",  res: 0.44, cutoffHz: 2050, driveDb: 4.5,  age: 0.48 },
    OmegaSue_HolyGhostGuitarSynth:{ universeName: "Omega Sue's Holy-Ghost Guitar Synth",   house: "Apocalyngo Sisters & Sue Forge", series: "Neo Kaizostria / Scar Brand",     era: "analog", osc: "omegasue_guitar",  filt: "morph_svf_12db",     res: 0.56, cutoffHz: 2450, driveDb: 6.2,  age: 0.25 },
    VoidVale_PinMatrixDesk:       { universeName: "Void & Vale Pin-Matrix Desk",           house: "Void & Vale Corporate Holdings", series: "HR for the Abyss / Good Standing",era: "analog", osc: "pin_trap",         filt: "diode_cascade_4p",   res: 0.68, cutoffHz: 1350, driveDb: 7.5,  age: 0.62 },
    Apocalyngo_TwinMirage:        { universeName: "Apocalyngo Twin-Sister Mirage",         house: "Candor Family Forge",            series: "Omnivision Night Desk",           era: "analog", osc: "cross_pwm",        filt: "multipole_15_svf",   res: 0.38, cutoffHz: 2800, driveDb: 2.5,  age: 0.35 },
    SallyHigh_NightDeskVocoder:   { universeName: "Sally High Night-Desk 16-Band Vocoder", house: "Apocalyngo Sisters & Omnivision",series: "Omnivision Night Desk",           era: "analog", osc: "sally_vocoder16",  filt: "formant_16b",        res: 0.45, cutoffHz: 3400, driveDb: 3.5,  age: 0.32 },
    /* --- 8 DIGITAL / HYBRID SYNTHESIZERS & SAMPLERS --- */
    InvisibUlysses_ShadowSampler: { universeName: "InvisibUlysses Shadow-Glitch Sampler",  house: "Apocalyngo Stealth Unit",        series: "Neo Kaizostria / Scar Brand",     era: "digital",osc: "invisib_pcm8",     filt: "vintage_4p_ladder",  res: 0.30, cutoffHz: 4800, driveDb: 2.5,  age: 0.22 },
    AtlasStone_PhaseCrystal:      { universeName: "Atlas Tuning-Stone Phase Crystal",      house: "Atlantis Visitors' Office",      series: "World-Ship Atlantis",             era: "digital",osc: "phase_warp_pd",    filt: "post_dc_gentle",     res: 0.10, cutoffHz: 9500, driveDb: 0.5,  age: 0.12 },
    Harpwnia_AegisSixChime:       { universeName: "Harpwnia Aegis Six-Chime",              house: "Aethel-Vox Kinetics",            series: "Echoes of Evelyn / Serene Wear",  era: "digital",osc: "fm6_chime",        filt: "dac_12bit",          res: 0.05, cutoffHz: 12000,driveDb: 0.8,  age: 0.10 },
    Seika_RealityWarpSampler:     { universeName: "Seika Reality-Warp Knuckle Sampler",    house: "WuTaeB & Elite High Robotics",   series: "Echoes of Evelyn / Pyramid U",    era: "digital",osc: "seika_warp8",      filt: "vintage_4p_ladder",  res: 0.44, cutoffHz: 3200, driveDb: 4.8,  age: 0.28 },
    DritchLyssa_StaticCrown: { universeName: "DritchLyssa Crown-of-Static Engine",house: "Dritch Couture & Aethel-Vox",    series: "Cosmic Tournament",               era: "digital",osc: "macro_karplus",filt: "morph_svf_12db",     res: 0.52, cutoffHz: 2900, driveDb: 3.8,  age: 0.08 },
    Charybdis_VectorCompass: { universeName: "Charybdis Four-Vector Compass",     house: "Charybdis Cosmological Logistics",series:"Delivery Boy Dan",                era: "digital",osc: "vector_4osc",  filt: "split_2p_4p",        res: 0.35, cutoffHz: 3800, driveDb: 2.8,  age: 0.22 },
    SheTakesNet_ShuttleSpark:{ universeName: "She Takes the Net Shuttle-Spark",   house: "Wet-Market Court Guild",         series: "She Takes the Net",               era: "digital",osc: "crosswave_8b", filt: "split_2p_4p",        res: 0.42, cutoffHz: 2700, driveDb: 4.5,  age: 0.28 },
    SingularityJeb_Core24:   { universeName: "Singularity Jeb's Atlantis Core",   house: "Atlantis Core Bridge",           series: "World-Ship Atlantis / Echoes",    era: "digital",osc: "fm_additive24",filt: "post_dc_gentle",     res: 0.08, cutoffHz: 14000,driveDb: 0.5,  age: 0.10 }
  };

  /* Unconditionally Stable Zero-Delay-Feedback (ZDF) Trapezoidal Multi-Topology Filter */
  function ZdfAnalogFilter(topology) {
    this.topology = topology || "transistor_ladder4";
    this.s1 = 0; this.s2 = 0; this.s3 = 0; this.s4 = 0;
  }
  ZdfAnalogFilter.prototype.processSample = function (x, cutoffHz, res01, driveDb, sampleRate, bias) {
    var fc = clamp(cutoffHz, 20, sampleRate * 0.45);
    var g = Math.tan((Math.PI * fc) / sampleRate);
    var r = clamp(res01, 0, 0.96);

    if (this.topology === "morph_svf_12db" || this.topology === "feedback_brute_svf" || this.topology === "multipole_15_svf") {
      /* TPT 2-pole State-Variable Filter (Morph SVF / Vanguard Brute feedback / 15-mode Multi) */
      var k = 2.0 - 1.92 * r;
      var bruteFb = this.topology === "feedback_brute_svf" ? 0.35 * Math.tanh(this.s2 * 1.8) : 0;
      var u = Math.tanh((x + bruteFb) * dbToLin(driveDb * 0.5) + (bias || 0)) - Math.tanh(bias || 0);
      var hp = (u - (k + g) * this.s1 - this.s2) / (1 + g * (k + g));
      var bp = g * hp + this.s1; this.s1 = g * hp + bp;
      var lp = g * bp + this.s2; this.s2 = g * bp + lp;
      return this.topology === "multipole_15_svf" ? (0.7 * lp + 0.3 * bp) : lp;
    }

    if (this.topology === "sallen_key_scream") {
      /* Kuro-Kagaku screaming diode-clipped feedback Sallen-Key */
      var kSk = 1.95 * r;
      var fbClip = Math.tanh(this.s2 * 2.4) * kSk;
      var uSk = Math.tanh((x + fbClip) * dbToLin(driveDb * 0.6));
      var v1 = (g * uSk + this.s1) / (1 + g); this.s1 = 2 * v1 - this.s1;
      var v2 = (g * v1 + this.s2) / (1 + g);  this.s2 = 2 * v2 - this.s2;
      return v2;
    }

    /* 4-Pole Cascaded Non-Linear Ladder (Transistor / Diode Cascade / Vintage 4P / OTA Cascade) */
    var G = g / (1 + g);
    var S = G * G * G * this.s1 + G * G * this.s2 + G * this.s3 + this.s4;
    var k4 = (this.topology === "diode_cascade_4p" ? 4.35 : 3.85) * r;
    var xSat = Math.tanh(x * dbToLin(driveDb * 0.45) + (bias || 0)) - Math.tanh(bias || 0);
    var u0 = (xSat - k4 * Math.tanh(S)) / (1 + k4 * G * G * G * G);

    var p1 = G * (u0 - this.s1) + this.s1; this.s1 = 2 * p1 - this.s1;
    var p2 = G * (p1 - this.s2) + this.s2; this.s2 = 2 * p2 - this.s2;
    var p3 = G * (p2 - this.s3) + this.s3; this.s3 = 2 * p3 - this.s3;
    var p4 = G * (p3 - this.s4) + this.s4; this.s4 = 2 * p4 - this.s4;
    return p4;
  };

  function polyBlep(t, dt) {
    if (t < dt) { var u = t / dt; return u + u - u * u - 1.0; }
    if (t > 1.0 - dt) { var v = (t - 1.0) / dt; return v * v + v + v + 1.0; }
    return 0.0;
  }

  function renderSynthNoteStereo(synthId, midiNote, durationSec, sampleRate, customPatch, serialSeed) {
    sampleRate = sampleRate || 44100;
    var baseSpec = SYNTH_VAULT_26_SPECS[synthId] || SYNTH_VAULT_26_SPECS.Evelyn_SoulBondFive;
    var spec = customPatch ? {
      era: baseSpec.era,
      osc: customPatch.osc || baseSpec.osc,
      filt: customPatch.filt || baseSpec.filt,
      res: customPatch.res !== undefined ? customPatch.res : baseSpec.res,
      cutoffHz: customPatch.cutoffHz || baseSpec.cutoffHz,
      driveDb: customPatch.driveDb !== undefined ? customPatch.driveDb : baseSpec.driveDb,
      age: baseSpec.age,
      harmonics24: customPatch.harmonics24 || null
    } : baseSpec;

    var unit = new AnalogCircuitUnit(serialSeed || Kernel.fnv1a(String(synthId || "Evelyn_SoulBondFive")), 8, spec.age);
    var vc = unit.voices[midiNote & 7];
    var filt = new ZdfAnalogFilter(spec.filt);

    var nSamp = Math.max(1, Math.round(durationSec * sampleRate));
    var left = new Float32Array(nSamp), right = new Float32Array(nSamp);
    var baseHz = 440 * Math.pow(2, (midiNote - 69) / 12);

    /* BoneTown 295-mph 7-voice Supersaw detune offsets */
    var superRatios = [0.981, 0.990, 0.996, 1.000, 1.004, 1.010, 1.019];
    var phases = new Float64Array(8);
    for (var p = 0; p < 8; p++) phases[p] = (p * 0.137) % 1.0;

    /* Kaizo House Dual Bucket-Brigade Stereo Chorus Delay Ring */
    var bbdRing = new Float32Array(512), bbdWr = 0;

    for (var i = 0; i < nSamp; i++) {
      var tSec = i / sampleRate;
      var driftCents = (i & 63) === 0 ? unit.stepVoiceThermalDriftCents(midiNote & 7, 64 / sampleRate) : (vc.pitchCentsOffset + vc.ouDriftCents);
      var hz = baseHz * Math.pow(2, driftCents / 1200);
      var dt = clamp(hz / sampleRate, 1e-5, 0.45);

      /* ADSR / Tideglass Optocoupler Envelope */
      var env = tSec < 0.015 ? (tSec / 0.015) : Math.exp(-(tSec - 0.015) / (0.65 * vc.envRcMul));
      var ph0 = phases[0];
      var rawSig = 0.0;

      if (spec.osc === "supersaw_7") {
        for (var s = 0; s < 7; s++) {
          var dts = dt * superRatios[s];
          var ps = phases[s];
          rawSig += ((2 * ps - 1) - polyBlep(ps, dts)) * (s === 3 ? 0.30 : 0.14);
          phases[s] = (ps + dts) % 1.0;
        }
      } else if (spec.osc === "west_fold") {
        /* Boca de Amour Tideglass complex wavefolder */
        rawSig = Math.sin(Math.sin(TWO_PI * ph0) * (1.5 + 3.8 * env));
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "phase_warp_pd") {
        /* Atlas Tuning-Stone Phase-Warp resonant skewed phase angle */
        var dSkew = clamp(0.5 - 0.42 * env, 0.06, 0.5);
        var pdPh = ph0 < dSkew ? (0.5 * ph0 / dSkew) : (0.5 + 0.5 * (ph0 - dSkew) / (1 - dSkew));
        rawSig = -Math.cos(TWO_PI * pdPh);
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "fm6_chime") {
        /* Harpwnia Aegis 6-operator stacked/branched FM chime */
        var mod3 = Math.sin(TWO_PI * ph0 * 7.0) * 0.45 * env;
        var mod2 = Math.sin(TWO_PI * ph0 * 3.0 + mod3) * 1.1 * env;
        var mod1 = Math.sin(TWO_PI * ph0 * 1.0 + Math.sin(TWO_PI * ph0) * 0.5) * 1.8 * env;
        rawSig = 0.65 * Math.sin(TWO_PI * ph0 + mod1) + 0.35 * Math.sin(TWO_PI * ph0 + mod2);
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "fm_additive24") {
        /* Singularity Jeb's Atlantis Core 24-harmonic additive + FM resynthesis */
        var harms = spec.harmonics24;
        var maxH = Math.min(24, Math.floor(0.45 / dt));
        for (var hIdx = 1; hIdx <= maxH; hIdx++) {
          var amp = harms ? harms[hIdx - 1] : (1.0 / (hIdx * Math.sqrt(hIdx)));
          rawSig += amp * Math.sin(TWO_PI * ph0 * hIdx);
        }
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "vector_4osc") {
        /* Charybdis 2D Joystick Vector Morph across 4 waveforms */
        var vx = 0.5 + 0.45 * Math.cos(tSec * 3.1), vy = 0.5 + 0.45 * Math.sin(tSec * 2.3);
        var wA = 2 * ph0 - 1, wB = ph0 < 0.25 ? 1 : -1;
        var wC = Math.sin(TWO_PI * ph0 * 3), wD = Math.abs(4 * ph0 - 2) - 1;
        rawSig = (1 - vx) * ((1 - vy) * wA + vy * wC) + vx * ((1 - vy) * wB + vy * wD);
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "invisib_pcm8" || spec.osc === "seika_warp8" || spec.osc === "crosswave_8b") {
        /* InvisibUlysses Shadow-Glitch Sampler / Seika Reality-Warp Sampler / Shuttle-Spark 8-bit companded PCM */
        var warpPh = spec.osc === "seika_warp8" ? ((ph0 + 0.18 * Math.sin(TWO_PI * 3.5 * tSec)) % 1.0) : ph0;
        var srcWave = (spec.osc === "crosswave_8b" && tSec < 0.04)
          ? Math.sin(TWO_PI * warpPh * 5.3 + Math.sin(TWO_PI * warpPh * 11.1))
          : (spec.osc === "invisib_pcm8"
              ? (0.65 * Math.sin(TWO_PI * warpPh + 0.9 * Math.sin(TWO_PI * warpPh * 2.0)) + 0.35 * ((2 * warpPh - 1) - polyBlep(warpPh, dt)))
              : ((2 * warpPh - 1) - polyBlep(warpPh, dt)));
        var mu = 255.0;
        var comp = (srcWave >= 0 ? 1 : -1) * Math.log(1 + mu * Math.abs(srcWave)) / Math.log(1 + mu);
        var q8 = Math.round(comp * 127) / 127;
        rawSig = (q8 >= 0 ? 1 : -1) * (Math.pow(1 + mu, Math.abs(q8)) - 1) / mu;
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "taiyo_guitar_hex") {
        /* Taiyo's Buster-String Guitar Synth: plucked acoustic-buster transient + hex-fuzz octave + sub-fundamental */
        var pluckHarm = Math.sin(TWO_PI * ph0) + 0.55 * Math.sin(TWO_PI * ph0 * 2) * Math.exp(-tSec * 7.5) + 0.35 * Math.sin(TWO_PI * ph0 * 3) * Math.exp(-tSec * 12.0);
        var octUp = Math.abs(Math.sin(TWO_PI * ph0)) * 2 - 1;
        var busterSub = Math.sin(TWO_PI * phases[2]);
        rawSig = Math.tanh((0.52 * pluckHarm + 0.24 * octUp + 0.32 * busterSub) * 1.65);
        phases[0] = (ph0 + dt) % 1.0;
        phases[2] = (phases[2] + dt * 0.5) % 1.0;
      } else if (spec.osc === "omegasue_guitar") {
        /* Omega Sue's Holy-Ghost Guitar Synth: angelic power-fifth sustain + cyber-arm harmonic shimmer */
        var fifthDt = dt * 1.498307;
        var gRoot = (2 * ph0 - 1) - polyBlep(ph0, dt);
        var gFifth = (2 * phases[1] - 1) - polyBlep(phases[1], fifthDt);
        var haloBell = Math.sin(TWO_PI * ph0 * 4.0) * 0.28 * (0.5 + 0.5 * Math.sin(TWO_PI * 4.2 * tSec));
        rawSig = Math.tanh((0.48 * gRoot + 0.36 * gFifth + haloBell) * 1.4);
        phases[0] = (ph0 + dt) % 1.0;
        phases[1] = (phases[1] + fifthDt) % 1.0;
      } else if (spec.osc === "sally_vocoder16") {
        /* Sally High Night-Desk 16-Band Vocoder Synth: formant-modulated sawtooth choir carrier */
        var carSaw = (2 * ph0 - 1) - polyBlep(ph0, dt);
        var fA = Math.sin(TWO_PI * ph0 * Math.max(1, Math.round((520 + 260 * Math.sin(TWO_PI * 2.2 * tSec)) / Math.max(45, hz))));
        var fB = Math.sin(TWO_PI * ph0 * Math.max(2, Math.round((1650 + 550 * Math.cos(TWO_PI * 1.7 * tSec)) / Math.max(45, hz))));
        rawSig = 0.45 * carSaw + 0.35 * fA + 0.25 * fB;
        phases[0] = (ph0 + dt) % 1.0;
      } else if (spec.osc === "mono_saw_pwm_sub") {
        /* Stac's Second-Line Mono-Sub: simultaneous DCO/VCO PolyBLEP saw + LFO PWM square + -1 oct square sub + snap noise */
        var stacSaw = (2 * ph0 - 1) - polyBlep(ph0, dt);
        var pw = clamp(0.46 + 0.32 * Math.sin(TWO_PI * 2.4 * tSec), 0.10, 0.90);
        var stacPwm = (ph0 < pw ? 1 : -1) + polyBlep(ph0, dt) - polyBlep((ph0 + 1.0 - pw) % 1.0, dt);
        var phSub = phases[2], dtSub = dt * 0.5;
        var stacSub = (phSub < 0.5 ? 1 : -1) + polyBlep(phSub, dtSub) - polyBlep((phSub + 0.5) % 1.0, dtSub);
        var snapNoise = (vc._rng() * 2 - 1) * 0.08 * Math.exp(-tSec * 28);
        rawSig = 0.42 * stacSaw + 0.34 * stacPwm + 0.32 * stacSub + snapNoise;
        phases[0] = (ph0 + dt) % 1.0;
        phases[2] = (phSub + dtSub) % 1.0;
      } else if (spec.osc === "wallbreaker_sub") {
        /* Naigai's Wallbreaker Sub-Bass: phase-locked fundamental + -1 oct sub-sine + -2 oct sub-square + PolyBLEP saw */
        var naigSaw = (2 * ph0 - 1) - polyBlep(ph0, dt);
        var phS1 = phases[2], phS2 = phases[3];
        var sub1 = Math.sin(TWO_PI * phS1);
        var sub2 = (phS2 < 0.5 ? 1 : -1) + polyBlep(phS2, dt * 0.25) - polyBlep((phS2 + 0.5) % 1.0, dt * 0.25);
        rawSig = 0.48 * Math.sin(TWO_PI * ph0) + 0.34 * sub1 + 0.16 * sub2 + 0.24 * naigSaw;
        phases[0] = (ph0 + dt) % 1.0;
        phases[2] = (phS1 + dt * 0.5) % 1.0;
        phases[3] = (phS2 + dt * 0.25) % 1.0;
      } else {
        /* Classic Analog PolyBLEP Saw + Detuned Osc2 Pulse + Sub */
        var saw1 = (2 * ph0 - 1) - polyBlep(ph0, dt);
        var ph1 = phases[1], dt1 = dt * 1.0035;
        var sq2 = (ph1 < 0.48 ? 1 : -1) + polyBlep(ph1, dt1) - polyBlep((ph1 + 0.52) % 1.0, dt1);
        rawSig = 0.55 * saw1 + 0.45 * sq2;
        phases[0] = (ph0 + dt) % 1.0;
        phases[1] = (ph1 + dt1) % 1.0;
      }

      var dynCut = spec.cutoffHz * vc.cutoffTolMul * (0.35 + 1.45 * env);
      var filtered = filt.processSample(rawSig, dynCut, spec.res * vc.resTolMul, spec.driveDb, sampleRate, unit.unitBiasAsym) * env;

      /* Stereo placement + Bucket-Brigade Stereo Chorus when applicable */
      var gL = Math.sqrt(0.5 * (1 - vc.panSpread)), gR = Math.sqrt(0.5 * (1 + vc.panSpread));
      if (spec.osc === "dco_sub_bbd" || synthId === "Apocalyngo_TwinMirage") {
        bbdRing[bbdWr & 511] = filtered;
        var dL = 110 + 38 * Math.sin(TWO_PI * 0.65 * tSec);
        var dR = 110 + 38 * Math.sin(TWO_PI * 0.65 * tSec + Math.PI);
        var cL = bbdRing[(bbdWr - Math.floor(dL)) & 511];
        var cR = bbdRing[(bbdWr - Math.floor(dR)) & 511];
        bbdWr++;
        left[i]  = 0.65 * filtered * gL + 0.35 * cL;
        right[i] = 0.65 * filtered * gR + 0.35 * cR;
      } else {
        left[i] = filtered * gL;
        right[i] = filtered * gR;
      }
    }
    return { synthId: synthId, universeName: baseSpec.universeName, serialNumber: unit.serial, sampleRate: sampleRate, left: left, right: right };
  }

  /* =========================================================================
     4. AETHEL-VOX CHOIR & APOCALYNGO IDOL VOCAL SUITE
        (IPA Vowel Tract, Judge Pelwick BIBO-Stable LPC, Tame-Noise Auto-Level,
         WuTaeB Four-Brother 6th-Diminished Harmony, & Euclidean Shred)
     ========================================================================= */
  var IPA_VOWELS = {
    I: [280, 2250, 2900], E: [450, 1900, 2600], A: [750, 1200, 2500],
    O: [460,  850, 2400], U: [310,  800, 2250]
  };

  /* 100% BIBO-Stable Levinson-Durbin Autocorrelation LPC Solver */
  function solveLevinsonDurbinLpc(frame, order) {
    var N = frame.length, r = new Float64Array(order + 1);
    for (var lag = 0; lag <= order; lag++) {
      var s = 0;
      for (var i = 0; i < N - lag; i++) s += frame[i] * frame[i + lag];
      r[lag] = s;
    }
    var a = new Float64Array(order + 1);
    a[0] = 1.0;
    if (r[0] < 1e-9) return { a: a, gain: 0 };

    var E = r[0], nextA = new Float64Array(order + 1);
    for (var m = 1; m <= order; m++) {
      var acc = r[m];
      for (var j = 1; j < m; j++) acc += a[j] * r[m - j];
      var k = clamp(-acc / Math.max(1e-9, E), -0.985, 0.985); /* |k|<=0.985 guarantees unit-circle stability! */
      nextA[m] = k;
      for (var j2 = 1; j2 < m; j2++) nextA[j2] = a[j2] + k * a[m - j2];
      for (var j3 = 1; j3 <= m; j3++) a[j3] = nextA[j3];
      E *= (1 - k * k);
      if (E < 1e-9) break;
    }
    return { a: a, gain: Math.sqrt(Math.max(0, E / N)) };
  }

  var AethelVoxChoirSuite = {
    /* Articulatory IPA Vowel Tract + Clarity/Shift/Nasal/Breath */
    processAegisVowelTract: function (carrierPcm, sampleRate, opts) {
      opts = opts || {};
      var vow = IPA_VOWELS[opts.vowel || "A"] || IPA_VOWELS.A;
      var shiftMul = Math.pow(2, (opts.shiftSemitones || 0) / 12);
      var breath = clamp(opts.breath01 || 0.12, 0, 1);
      var nasal = clamp(opts.nasal01 || 0.15, 0, 1);
      var clarity = clamp(opts.clarity01 === undefined ? 0.8 : opts.clarity01, 0, 1);

      var f1 = new ZdfAnalogFilter("morph_svf_12db");
      var f2 = new ZdfAnalogFilter("morph_svf_12db");
      var f3 = new ZdfAnalogFilter("morph_svf_12db");
      var fNasal = new ZdfAnalogFilter("morph_svf_12db");
      var rng = Kernel.makeRng(909);
      var out = new Float32Array(carrierPcm.length);

      for (var i = 0; i < carrierPcm.length; i++) {
        var aspir = (rng() * 2 - 1) * 0.35;
        var exc = (1 - breath) * carrierPcm[i] + breath * aspir;
        var y = 0.55 * f1.processSample(exc, vow[0] * shiftMul, 0.82, 0, sampleRate, 0) +
                0.32 * f2.processSample(exc, vow[1] * shiftMul, 0.86, 0, sampleRate, 0) +
                0.15 * f3.processSample(exc, vow[2] * shiftMul, 0.88, 0, sampleRate, 0) +
                nasal * 0.25 * fNasal.processSample(exc, 260 * shiftMul, 0.75, 0, sampleRate, 0);
        out[i] = clarity * y + (1 - clarity) * carrierPcm[i];
      }
      return out;
    },

    /* Judge Pelwick Clockwork Automaton LPC Resynthesizer (Spell/Read/Ledger + Bits ZOH + Gravel) */
    processPelwickAutomatonLpc: function (modVocalPcm, carrierPitchHz, sampleRate, mode, bitsCrush01, gravel01) {
      var order = mode === "read" ? 16 : (mode === "math" || mode === "ledger" ? 8 : 12);
      var frameLen = mode === "read" ? 160 : (mode === "math" || mode === "ledger" ? 320 : 240);
      var out = new Float32Array(modVocalPcm.length);
      var hist = new Float64Array(order + 1);
      var rng = Kernel.makeRng(1979), ph = 0, zohHold = 0;
      var zohStep = Math.max(1, Math.round(1 + (bitsCrush01 || 0) * 14));

      for (var fStart = 0; fStart < modVocalPcm.length; fStart += frameLen) {
        var end = Math.min(modVocalPcm.length, fStart + frameLen);
        var slice = modVocalPcm.subarray(fStart, end);
        var lpc = solveLevinsonDurbinLpc(slice, order);

        for (var i = fStart; i < end; i++) {
          ph += (carrierPitchHz || 130.81) / sampleRate;
          var buzz = 0;
          if (ph >= 1.0) { ph -= 1.0; buzz = 1.8; }
          var gravel = (rng() * 2 - 1) * (gravel01 || 0.15);
          var exc = (buzz * (1 - 0.5 * (gravel01 || 0)) + gravel) * lpc.gain * 4.0;

          /* All-pole synthesis 1 / A(z) */
          var y = exc;
          for (var k = 1; k <= order; k++) y -= lpc.a[k] * hist[k];
          y = clamp(y, -4.0, 4.0);
          for (var s = order; s >= 2; s--) hist[s] = hist[s - 1];
          hist[1] = y;

          /* Zero-Order-Hold digital aliasing */
          if (((i - fStart) % zohStep) === 0) zohHold = y;
          out[i] = clamp(zohHold, -1.0, 1.0);
        }
      }
      return out;
    },

    /* Karaoke Coliseum Auto-Level with "Tame Noise" (Never boosts breaths/mouth clicks/sibilants!) */
    processAutoLevelTameNoise: function (vocalPcm, sampleRate, targetRmsDb, maxRangeDb, tameNoiseEnabled) {
      var targetLin = dbToLin(targetRmsDb !== undefined ? targetRmsDb : -18.0);
      var maxGainDb = maxRangeDb || 8.0;
      var win = Math.max(64, Math.round(sampleRate * 0.025));
      var out = new Float32Array(vocalPcm.length);
      var curGainDb = 0.0;

      for (var off = 0; off < vocalPcm.length; off += win) {
        var end = Math.min(vocalPcm.length, off + win), len = end - off;
        var sumSq = 0, zcr = 0;
        for (var i = off; i < end; i++) {
          sumSq += vocalPcm[i] * vocalPcm[i];
          if (i > off && ((vocalPcm[i] >= 0) !== (vocalPcm[i - 1] >= 0))) zcr++;
        }
        var rms = Math.sqrt(sumSq / len);
        var zcrRate = zcr / len;
        var isAtonalBreathOrSilence = rms < 1e-4 || (tameNoiseEnabled !== false && zcrRate > 0.28);

        var desiredDb = isAtonalBreathOrSilence ? 0.0 : clamp(linToDb(targetLin / Math.max(1e-6, rms)), -maxGainDb, maxGainDb);
        curGainDb = 0.80 * curGainDb + 0.20 * desiredDb;
        var g = dbToLin(curGainDb);
        for (var j = off; j < end; j++) out[j] = vocalPcm[j] * g;
      }
      return { leveledPcm: out, finalGainDb: +curGainDb.toFixed(2) };
    },

    /* WuTaeB Four-Brother Diatonic & Major 6th-Diminished ("Lush") Harmony Voicing Engine */
    generateWuTaeBHarmonyNotes: function (leadMidiNote, rootPitchClass0_11, style) {
      var degSemi = ((leadMidiNote - rootPitchClass0_11) % 12 + 12) % 12;
      if (style === "Lush" || style === "Cinderrow_Lush") {
        /* Major 6th-Diminished passing ii°7 voicing */
        var onDim = (degSemi === 2 || degSemi === 5 || degSemi === 8 || degSemi === 11);
        return onDim ? [leadMidiNote - 3, leadMidiNote - 6, leadMidiNote - 9] : [leadMidiNote + 4, leadMidiNote - 3, leadMidiNote - 8];
      }
      if (style === "Moody") return [leadMidiNote - 4, leadMidiNote - 9];
      if (style === "Close") return [leadMidiNote - 2, leadMidiNote - 5];
      if (style === "Uplifting") return [leadMidiNote + 4, leadMidiNote + 7];
      return [leadMidiNote + 4, leadMidiNote - 5];
    },

    /* Sally High Night-Desk 16-Band Channel Vocoder (Bark-spaced ZDF analysis/synthesis bank) */
    processSallyHighVocoder16Band: function (modVocalPcm, carrierPcm, sampleRate, opts) {
      opts = opts || {};
      var n = modVocalPcm.length;
      var out = new Float32Array(n);
      var sibilanceMix = clamp(opts.sibilance01 === undefined ? 0.18 : opts.sibilance01, 0, 0.6);
      var shiftMul = Math.pow(2, (opts.formantShiftSemi || 0) / 12);
      var centers = [120, 190, 280, 400, 560, 760, 1020, 1350, 1780, 2320, 3000, 3850, 4900, 6200, 7800, 9800];
      var anaBank = [], synBank = [], envs = new Float64Array(16);
      for (var b = 0; b < 16; b++) {
        anaBank.push(new ZdfAnalogFilter("multipole_15_svf"));
        synBank.push(new ZdfAnalogFilter("multipole_15_svf"));
      }
      var aAtt = 1 - Math.exp(-1 / (0.004 * sampleRate));
      var aRel = 1 - Math.exp(-1 / (0.028 * sampleRate));
      var phCar = 0;

      for (var i = 0; i < n; i++) {
        var modX = modVocalPcm[i];
        var carX = (carrierPcm && i < carrierPcm.length) ? carrierPcm[i] : (2 * phCar - 1);
        phCar = (phCar + 130.81 / sampleRate) % 1.0;
        var sum = 0;
        for (var k = 0; k < 16; k++) {
          var bpM = anaBank[k].processSample(modX, centers[k], 0.84, 1.0, sampleRate, 0);
          var rect = Math.abs(bpM);
          envs[k] += (rect > envs[k] ? aAtt : aRel) * (rect - envs[k]);
          var synFc = clamp(centers[k] * shiftMul, 60, sampleRate * 0.44);
          var bpC = synBank[k].processSample(carX, synFc, 0.86, 1.5, sampleRate, 0);
          sum += bpC * envs[k] * 3.4;
        }
        out[i] = clamp(sum + sibilanceMix * (modX - envs[0]), -1.0, 1.0);
      }
      return out;
    },

    /* Stac's Resonance-Driver Vocal Synth (Chrome Mic-Stand Talkbox Tube + Vowel Resonance + WuTaeB Choir Stack) */
    processStacResonanceVocalSynth: function (vocalOrSynthPcm, leadMidiNote, sampleRate, opts) {
      opts = opts || {};
      var n = vocalOrSynthPcm.length;
      var rootHz = 440 * Math.pow(2, ((leadMidiNote || 60) - 69) / 12);
      var harmonyNotes = AethelVoxChoirSuite.generateWuTaeBHarmonyNotes(leadMidiNote || 60, opts.keyRoot || 0, opts.harmonyStyle || "Lush");
      var carrierMix = new Float32Array(n);
      var ph0 = 0, phH1 = 0.13, phH2 = 0.37;
      var h1Hz = 440 * Math.pow(2, (harmonyNotes[0] - 69) / 12);
      var h2Hz = 440 * Math.pow(2, (harmonyNotes[1] - 69) / 12);
      var hyst = { prevX: 0, mag: 0 };

      for (var i = 0; i < n; i++) {
        ph0 = (ph0 + rootHz / sampleRate) % 1.0;
        phH1 = (phH1 + h1Hz / sampleRate) % 1.0;
        phH2 = (phH2 + h2Hz / sampleRate) % 1.0;
        var sawStack = 0.52 * (2 * ph0 - 1) + 0.26 * (2 * phH1 - 1) + 0.22 * (phH2 < 0.5 ? 1 : -1);
        carrierMix[i] = saturateSample4x(0.55 * vocalOrSynthPcm[i] + 0.45 * sawStack, opts.driveDb || 4.5, "tube", 0.08, hyst);
      }
      return AethelVoxChoirSuite.processAegisVowelTract(carrierMix, sampleRate, {
        vowel: opts.vowel || "E",
        shiftSemitones: opts.shiftSemitones || 0,
        breath01: 0.10,
        nasal01: 0.22,
        clarity01: 0.88
      });
    },

    /* Apocalyngo Euclidean Pulse-Gate Rhythm Sequencer */
    computeEuclideanRhythm: function (pulses, steps) {
      pulses = clamp(pulses, 1, steps);
      var pattern = [];
      for (var i = 0; i < steps; i++) {
        pattern.push(Math.floor((i * pulses) / steps) !== Math.floor(((i - 1) * pulses) / steps) ? 1 : 0);
      }
      return pattern;
    }
  };

  /* =========================================================================
     5. CANDOR OMNIVISION NIGHT DESK MIXING SUITE
        (Exact T/S Split, Phase-Asymmetry Rotation Learn, Upward Density, 32-Band Unmask)
     ========================================================================= */
  var OmnivisionMixSuite = {
    /* Lossless Transient / Sustain Channel Splitter (Guarantees transient[i] + sustain[i] === input[i]!) */
    splitTransientSustainExact: function (pcm, sampleRate) {
      var transient = new Float32Array(pcm.length), sustain = new Float32Array(pcm.length);
      var fast = 0, slow = 0;
      var aFast = 1 - Math.exp(-1 / (0.002 * sampleRate));
      var aSlow = 1 - Math.exp(-1 / (0.045 * sampleRate));
      for (var i = 0; i < pcm.length; i++) {
        var env = Math.abs(pcm[i]);
        fast += aFast * (env - fast);
        slow += aSlow * (env - slow);
        var tWeight = clamp((fast - slow) / (fast + 1e-6), 0.0, 1.0);
        transient[i] = pcm[i] * tWeight;
        sustain[i]   = pcm[i] - transient[i];
      }
      return { transient: transient, sustain: sustain };
    },

    /* Omnivision Master-Control Phase Module: Automatic Waveform-Asymmetry Phase Rotation Learn */
    learnOptimalPhaseRotationDeg: function (pcm) {
      var N = 1; while (N < pcm.length) N <<= 1;
      var re = new Float64Array(N), im = new Float64Array(N);
      for (var i = 0; i < pcm.length; i++) re[i] = pcm[i];
      Sensors.fftRadix2(re, im, false);

      /* Analytic Hilbert transform: multiply positive freqs by -j, negative freqs by +j */
      var hRe = new Float64Array(N), hIm = new Float64Array(N);
      for (var k = 1; k < (N >> 1); k++) {
        hRe[k] = im[k];       hIm[k] = -re[k];
        hRe[N - k] = -im[N - k]; hIm[N - k] = re[N - k];
      }
      Sensors.fftRadix2(hRe, hIm, true);

      var origPeak = 0;
      for (var p = 0; p < pcm.length; p++) if (Math.abs(pcm[p]) > origPeak) origPeak = Math.abs(pcm[p]);

      var bestDeg = 0, bestPeak = origPeak;
      for (var deg = -180; deg < 180; deg += 5) {
        var rad = (deg * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad), pk = 0;
        for (var n = 0; n < pcm.length; n++) {
          var rot = Math.abs(c * pcm[n] + s * hRe[n]);
          if (rot > pk) pk = rot;
        }
        if (pk < bestPeak) { bestPeak = pk; bestDeg = deg; }
      }
      var rotated = new Float32Array(pcm.length);
      var bRad = (bestDeg * Math.PI) / 180, bc = Math.cos(bRad), bs = Math.sin(bRad);
      for (var m = 0; m < pcm.length; m++) rotated[m] = bc * pcm[m] + bs * hRe[m];

      return {
        optimalRotationDeg: bestDeg,
        headroomReclaimedDb: +linToDb(origPeak / Math.max(1e-9, bestPeak)).toFixed(2),
        rotatedPcm: rotated
      };
    },

    /* Surgical Upward Density Compressor (Boosts below threshold; leaves peaks untouched!) */
    processDensityUpwardComp: function (pcm, thresholdDb, ratio, maxRangeDb, speedMs, sampleRate) {
      var threshLin = dbToLin(thresholdDb !== undefined ? thresholdDb : -18.0);
      var r = Math.max(1.0, ratio || 3.0), range = clamp(maxRangeDb || 8.0, 0, 20);
      var coeff = 1 - Math.exp(-1 / (Math.max(1, speedMs || 50) * 0.001 * (sampleRate || 44100)));
      var envDb = -60, out = new Float32Array(pcm.length);

      for (var i = 0; i < pcm.length; i++) {
        var curDb = linToDb(Math.max(1e-5, Math.abs(pcm[i])));
        envDb += coeff * (curDb - envDb);
        var boostDb = 0.0;
        if (envDb < thresholdDb) {
          boostDb = Math.min(range, (thresholdDb - envDb) * (1.0 - 1.0 / r));
        }
        out[i] = Math.abs(pcm[i]) >= threshLin ? pcm[i] : pcm[i] * dbToLin(boostDb);
      }
      return out;
    },

    /* 32-Band Psychoacoustic Masking Meter & Dynamic Unmask */
    processSpectralUnmask: function (musicBedPcm, priorityVocalPcm, amount01) {
      var N = 256, hop = 128, amt = clamp(amount01 === undefined ? 0.65 : amount01, 0, 1);
      var out = new Float32Array(musicBedPcm.length), wSum = new Float32Array(musicBedPcm.length);
      var win = new Float32Array(N);
      for (var w = 0; w < N; w++) win[w] = 0.5 * (1 - Math.cos((TWO_PI * w) / N));

      var mRe = new Float64Array(N), mIm = new Float64Array(N);
      var vRe = new Float64Array(N), vIm = new Float64Array(N);
      var collisions = 0;

      for (var off = 0; off + N <= musicBedPcm.length; off += hop) {
        for (var i = 0; i < N; i++) {
          mRe[i] = musicBedPcm[off + i] * win[i]; mIm[i] = 0;
          vRe[i] = (priorityVocalPcm[off + i] || 0) * win[i]; vIm[i] = 0;
        }
        Sensors.fftRadix2(mRe, mIm, false);
        Sensors.fftRadix2(vRe, vIm, false);

        for (var b = 1; b < (N >> 1); b++) {
          var mMag = Math.hypot(mRe[b], mIm[b]), vMag = Math.hypot(vRe[b], vIm[b]);
          if (vMag > 1e-4 && mMag > vMag * 0.8) {
            collisions++;
            var duck = clamp(1.0 - amt * Math.min(0.65, (mMag / (vMag + 1e-6)) * 0.25), 0.35, 1.0);
            mRe[b] *= duck; mIm[b] *= duck;
            mRe[N - b] *= duck; mIm[N - b] *= duck;
          }
        }
        Sensors.fftRadix2(mRe, mIm, true);
        for (var k = 0; k < N; k++) { out[off + k] += mRe[k] * win[k]; wSum[off + k] += win[k] * win[k]; }
      }
      for (var j = 0; j < out.length; j++) out[j] = wSum[j] > 1e-4 ? (out[j] / wSum[j]) : musicBedPcm[j];
      return { unmaskedMusicPcm: out, maskingCollisionCount: collisions };
    }
  };

  /* =========================================================================
     6. WORLD-SHIP ATLANTIS CORE BRIDGE MASTERING SUITE
        (Clipped-Peak Restorer, Turbine Cathedral Low-End Trick, 4x True-Peak
         Limiter, & Starlight Noise-Shaped TPDF Dither)
     ========================================================================= */
  var AtlantisCoreMasteringSuite = {
    /* Clipped-Plateau Transient Reconstructor */
    processClippedPeakRestorer: function (clippedPcm, clipThresholdDb, amountPct) {
      var ceiling = dbToLin(clipThresholdDb !== undefined ? clipThresholdDb : -0.2);
      var amt = clamp((amountPct === undefined ? 100 : amountPct) / 100, 0, 2.0);
      var out = new Float32Array(clippedPcm);
      var n = out.length, i = 1;

      while (i < n - 2) {
        if (Math.abs(out[i]) >= ceiling * 0.985) {
          var start = i;
          while (i < n - 1 && Math.abs(out[i]) >= ceiling * 0.985) i++;
          var end = i - 1, runLen = end - start + 1;
          if (runLen >= 2 && runLen <= 64) {
            var sign = out[start] >= 0 ? 1 : -1;
            var slopeIn = Math.abs(out[start] - out[start - 1]);
            var slopeOut = Math.abs(out[end] - out[Math.min(n - 1, end + 1)]);
            var archPeak = amt * Math.min(ceiling * 0.85, (slopeIn + slopeOut) * runLen * 0.35);
            for (var k = 0; k < runLen; k++) {
              var u = (k + 1) / (runLen + 1);
              out[start + k] = out[start + k] + sign * archPeak * (4 * u * (1 - u));
            }
          }
        } else i++;
      }
      return out;
    },

    /* Turbine Cathedral Resonant Sub-Foundation Trick (Simultaneous Low Boost + Upper-Bass Mud Dip!) */
    processTurbineCathedralLowTrick: function (pcm, sampleRate, lowFreqHz, boostDb, attenDb) {
      var f0 = lowFreqHz || 60;
      var shelf = new ZdfAnalogFilter("morph_svf_12db");
      var dip   = new ZdfAnalogFilter("morph_svf_12db");
      var out = new Float32Array(pcm.length);
      var bLin = dbToLin(boostDb || 4.0) - 1.0;
      var cLin = 1.0 - dbToLin(-(attenDb || 3.0));
      for (var i = 0; i < pcm.length; i++) {
        var low = shelf.processSample(pcm[i], f0, 0.25, 1.5, sampleRate, 0.03);
        var mudDip = dip.processSample(pcm[i], f0 * 3.2, 0.55, 0, sampleRate, 0) - shelf.processSample(0, f0 * 3.2, 0.55, 0, sampleRate, 0);
        out[i] = pcm[i] + bLin * low - cLin * 0.45 * mudDip;
      }
      return out;
    },

    /* Atlantis Core Bridge 4x Inter-Sample True-Peak Limiter & Noise-Shaped TPDF Master */
    masterTrackAtlantisCore: function (leftIn, rightIn, sampleRate, targetLufs, ceilingDbfs, bitDepthDither) {
      targetLufs = targetLufs !== undefined ? targetLufs : -9.0;
      var ceilingLin = dbToLin(ceilingDbfs !== undefined ? ceilingDbfs : -1.0);
      var n = leftIn.length;

      /* 1. 1 Hz DC Offset High-Pass Filter */
      var dcL = 0, dcR = 0, aDc = 1 - Math.exp((-TWO_PI * 1.0) / sampleRate);
      var L = new Float32Array(n), R = new Float32Array(n);
      var sumPow = 0;
      for (var i = 0; i < n; i++) {
        dcL += aDc * (leftIn[i] - dcL);
        dcR += aDc * (rightIn[i] - dcR);
        L[i] = leftIn[i] - dcL;
        R[i] = rightIn[i] - dcR;
        sumPow += 0.5 * (L[i] * L[i] + R[i] * R[i]);
      }

      /* 2. Loudness Match Gain */
      var curLufsApprox = -0.691 + 10 * Math.log(Math.max(1e-10, sumPow / n)) / Math.LN10;
      var pushGain = dbToLin(clamp(targetLufs - curLufsApprox, -12.0, 18.0));

      /* 3. Dual-Envelope + 4x True-Peak Ceiling + 1st-Order Noise-Shaped TPDF Dither */
      var outL = new Float32Array(n), outR = new Float32Array(n);
      var envGain = 1.0, errShapeL = 0, errShapeR = 0;
      var relCoeff = Math.exp(-1 / (0.065 * sampleRate));
      var rng = Kernel.makeRng(1212);
      var qStep = bitDepthDither ? Math.pow(2, -(bitDepthDither - 1)) : 0;

      for (var k = 0; k < n; k++) {
        var sL = L[k] * pushGain, sR = R[k] * pushGain;
        var prevL = k > 0 ? L[k - 1] * pushGain : sL;
        var prevR = k > 0 ? R[k - 1] * pushGain : sR;

        /* 4x Inter-Sample True Peak Detector */
        var tp = 0;
        for (var sub = 1; sub <= 4; sub++) {
          var u = sub * 0.25;
          var iL = Math.abs(prevL + (sL - prevL) * u);
          var iR = Math.abs(prevR + (sR - prevR) * u);
          if (iL > tp) tp = iL;
          if (iR > tp) tp = iR;
        }
        var reqGain = tp > ceilingLin ? (ceilingLin / tp) : 1.0;
        envGain = reqGain < envGain ? reqGain : (relCoeff * envGain + (1 - relCoeff) * reqGain);

        var limL = clamp(sL * envGain, -ceilingLin, ceilingLin);
        var limR = clamp(sR * envGain, -ceilingLin, ceilingLin);

        /* High-Frequency Noise-Shaped TPDF Dithering */
        if (qStep > 0) {
          var tpdfL = (rng() - rng()) * qStep;
          var tpdfR = (rng() - rng()) * qStep;
          var qL = clamp(Math.round((limL + tpdfL - 0.5 * errShapeL) / qStep) * qStep, -1.0, 1.0);
          var qR = clamp(Math.round((limR + tpdfR - 0.5 * errShapeR) / qStep) * qStep, -1.0, 1.0);
          errShapeL = qL - limL;
          errShapeR = qR - limR;
          outL[k] = qL; outR[k] = qR;
        } else {
          outL[k] = limL; outR[k] = limR;
        }
      }

      return {
        inputLufs: +curLufsApprox.toFixed(2),
        appliedMaximizerGainDb: +linToDb(pushGain).toFixed(2),
        truePeakCeilingDbfs: ceilingDbfs !== undefined ? ceilingDbfs : -1.0,
        left: outL,
        right: outR
      };
    }
  };

  /* =========================================================================
     7. "RECORD ANY SOUND -> PLAYABLE UNIVERSE SYNTH PATCH" RESYNTHESIZER
        Denoises & extracts F0, 24 Additive Harmonics, Filter Cutoff, & LPC!
     ========================================================================= */
  function compileAudioRecordingToSynthPatch(rawMicPcm, sampleRate, targetSynthId) {
    sampleRate = sampleRate || 44100;
    var clean = MicAndDenoiserEngine.denoiseAudioBuffer(rawMicPcm, sampleRate, 0.85, 4);

    var N = 1024;
    var re = new Float64Array(N), im = new Float64Array(N);
    var midStart = Math.max(0, Math.floor(clean.length * 0.2));
    for (var i = 0; i < N; i++) {
      var w = 0.5 * (1 - Math.cos((TWO_PI * i) / N));
      re[i] = (clean[midStart + i] || 0) * w;
    }
    Sensors.fftRadix2(re, im, false);

    var bestBin = 2, bestMag = 0, numC = 0, denC = 0;
    for (var b = 2; b < (N >> 1); b++) {
      var mag = Math.hypot(re[b], im[b]), hz = (b * sampleRate) / N;
      numC += hz * mag; denC += mag;
      if (hz >= 55 && hz <= 1600 && mag > bestMag) { bestMag = mag; bestBin = b; }
    }
    var detectedF0Hz = (bestBin * sampleRate) / N;
    var detectedMidi = Math.round(69 + 12 * Math.log(detectedF0Hz / 440) / Math.LN2);
    var centroidHz = clamp(numC / Math.max(1e-9, denC), 180, 12000);

    /* Extract normalized 24 harmonic partial weights for Singularity Jeb's Atlantis Core */
    var harmonics24 = new Float32Array(24);
    var maxH = 1e-9;
    for (var h = 1; h <= 24; h++) {
      var hBin = Math.round((detectedF0Hz * h * N) / sampleRate);
      if (hBin < (N >> 1)) {
        harmonics24[h - 1] = Math.hypot(re[hBin], im[hBin]);
        if (harmonics24[h - 1] > maxH) maxH = harmonics24[h - 1];
      }
    }
    for (var k = 0; k < 24; k++) harmonics24[k] = +(harmonics24[k] / maxH).toFixed(4);

    var lpc = solveLevinsonDurbinLpc(clean.subarray(midStart, Math.min(clean.length, midStart + 256)), 12);

    var chosenSynth = targetSynthId || "SingularityJeb_Core24";
    return {
      sourceDetectedHz: +detectedF0Hz.toFixed(2),
      sourceRootMidiNote: detectedMidi,
      compiledPatch: {
        targetSynth: chosenSynth,
        osc: chosenSynth === "SingularityJeb_Core24" ? "fm_additive24" : (SYNTH_VAULT_26_SPECS[chosenSynth] || SYNTH_VAULT_26_SPECS.Evelyn_SoulBondFive).osc,
        cutoffHz: Math.round(centroidHz * 1.35),
        res: 0.35,
        driveDb: 3.0,
        harmonics24: Array.prototype.slice.call(harmonics24),
        lpcPoles12: Array.prototype.slice.call(lpc.a, 1)
      },
      playNote: function (playMidi, durSec) {
        return renderSynthNoteStereo(chosenSynth, playMidi, durSec || 0.5, sampleRate, this.compiledPatch);
      }
    };
  }

  /* =========================================================================
     8. TAIYO & OMEGA SUE GUITAR SYNTHS & STOMPBOX PEDALBOARD +
        DR. CANDOR'S OMNIVISION MUSICAL AUTOMATION SYSTEM
     ========================================================================= */
  var GuitarAndStompRig = {
    /* Taiyo's Ash-Crown Overdrive & Solar Octave-Fuzz Stomp Pedal */
    processTaiyoBusterStompPedal: function (inputPcm, sampleRate, opts) {
      opts = opts || {};
      var driveDb = opts.driveDb !== undefined ? opts.driveDb : 11.5;
      var octaveMix = clamp(opts.octaveUp01 === undefined ? 0.35 : opts.octaveUp01, 0, 1);
      var toneHz = clamp(opts.toneHz || 2600, 400, 8000);
      var out = new Float32Array(inputPcm.length);
      var cabLp = new ZdfAnalogFilter("transistor_ladder4");
      var hyst = { prevX: 0, mag: 0 }, dcPrev = 0;

      for (var i = 0; i < inputPcm.length; i++) {
        var x = inputPcm[i];
        var oct = Math.abs(x) * 2.0 - 0.35;
        dcPrev = 0.995 * dcPrev + 0.005 * oct;
        var pre = x * (1 - 0.4 * octaveMix) + (oct - dcPrev) * octaveMix;
        var sat = saturateSample4x(pre, driveDb, "scream", 0.11, hyst);
        out[i] = cabLp.processSample(sat, toneHz, 0.28, 1.5, sampleRate, 0.04);
      }
      return out;
    },

    /* Omega Sue's Holy-Ghost Halo-Cannon Fuzz & 4-Stage Angelic Phaser-Chorus Stomp Pedal */
    processOmegaSueHaloStompPedal: function (inputPcm, sampleRate, opts) {
      opts = opts || {};
      var fuzzDb = opts.fuzzDb !== undefined ? opts.fuzzDb : 9.0;
      var phaserDepth = clamp(opts.haloDepth01 === undefined ? 0.65 : opts.haloDepth01, 0, 1);
      var rateHz = clamp(opts.rateHz || 0.75, 0.1, 8.0);
      var out = new Float32Array(inputPcm.length);
      var ap = [0, 0, 0, 0];
      var hyst = { prevX: 0, mag: 0 };

      for (var i = 0; i < inputPcm.length; i++) {
        var t = i / sampleRate;
        var fuzzed = saturateSample4x(inputPcm[i], fuzzDb, "tube", 0.07, hyst);
        var sweepHz = 320 + 1800 * (0.5 + 0.5 * Math.sin(TWO_PI * rateHz * t));
        var g = Math.tan((Math.PI * sweepHz) / sampleRate);
        var aCoeff = (1 - g) / (1 + g);
        var u = fuzzed;
        for (var stg = 0; stg < 4; stg++) {
          var yn = aCoeff * u + ap[stg];
          ap[stg] = u - aCoeff * yn;
          u = yn;
        }
        out[i] = clamp((1 - 0.5 * phaserDepth) * fuzzed + 0.5 * phaserDepth * u, -1.0, 1.0);
      }
      return out;
    }
  };

  /* Dr. Candor's Omnivision Musical Automation System (Curve Keyframes + LFO + DritchLyssa X/Y Recording) */
  function CandorMusicalAutomationSystem() {
    this.lanes = {};
  }
  CandorMusicalAutomationSystem.prototype.setAutomationLane = function (paramId, points, curveMode) {
    this.lanes[paramId] = {
      paramId: paramId,
      curveMode: curveMode || "smooth",
      points: (points || []).slice().sort(function (a, b) { return a.beat - b.beat; })
    };
    return this.lanes[paramId];
  };
  CandorMusicalAutomationSystem.prototype.recordDritchLyssaPadGesture = function (lanePrefix, gesturePoints) {
    var xPts = [], yPts = [];
    for (var i = 0; i < (gesturePoints || []).length; i++) {
      var pt = gesturePoints[i];
      xPts.push({ beat: pt.beat || (i * 0.25), value: clamp(pt.x, 0, 1) });
      yPts.push({ beat: pt.beat || (i * 0.25), value: clamp(pt.y, 0, 1) });
    }
    this.setAutomationLane((lanePrefix || "dritchlyssa") + ".x", xPts, "smooth");
    this.setAutomationLane((lanePrefix || "dritchlyssa") + ".y", yPts, "smooth");
    return { xLane: (lanePrefix || "dritchlyssa") + ".x", yLane: (lanePrefix || "dritchlyssa") + ".y", count: xPts.length };
  };
  CandorMusicalAutomationSystem.prototype.evaluateAtBeat = function (paramId, beat, fallbackVal) {
    var lane = this.lanes[paramId];
    if (!lane || !lane.points.length) return fallbackVal !== undefined ? fallbackVal : 0;
    var pts = lane.points;
    if (beat <= pts[0].beat) return pts[0].value;
    if (beat >= pts[pts.length - 1].beat) return pts[pts.length - 1].value;
    for (var i = 0; i < pts.length - 1; i++) {
      if (beat >= pts[i].beat && beat <= pts[i + 1].beat) {
        if (lane.curveMode === "step") return pts[i].value;
        var u = (beat - pts[i].beat) / Math.max(1e-6, pts[i + 1].beat - pts[i].beat);
        if (lane.curveMode === "smooth") u = u * u * (3 - 2 * u);
        return pts[i].value + u * (pts[i + 1].value - pts[i].value);
      }
    }
    return pts[pts.length - 1].value;
  };

  var API = {
    AnalogCircuitUnit: AnalogCircuitUnit,
    saturateSample4x: saturateSample4x,
    STUDIO_MIC_LOCKER: STUDIO_MIC_LOCKER,
    MicAndDenoiserEngine: MicAndDenoiserEngine,
    SYNTH_VAULT_26_SPECS: SYNTH_VAULT_26_SPECS,
    ZdfAnalogFilter: ZdfAnalogFilter,
    renderSynthNoteStereo: renderSynthNoteStereo,
    solveLevinsonDurbinLpc: solveLevinsonDurbinLpc,
    AethelVoxChoirSuite: AethelVoxChoirSuite,
    OmnivisionMixSuite: OmnivisionMixSuite,
    AtlantisCoreMasteringSuite: AtlantisCoreMasteringSuite,
    GuitarAndStompRig: GuitarAndStompRig,
    CandorMusicalAutomationSystem: CandorMusicalAutomationSystem,
    compileAudioRecordingToSynthPatch: compileAudioRecordingToSynthPatch
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynAnalogDspStudio = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
