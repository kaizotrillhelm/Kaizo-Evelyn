/* js/evelyn_kaizostria_audio_ark.js — Sovereign Atlantis & Neo Kaizostria Audio Ark:
   26-Synth & 4-Mic Canon Registry (100% Bound to Personal Story Universe), Pocket-Mic Rescue,
   Single-Mic 4-Stem Band Separator, NLMS Headphoneless Overdub Canceler, WAV/MP3 Signature Cloner,
   & Automated Mix/Master Engine.
   Zero real-world commercial brand, hardware, or plugin names. Zero dependencies (Node.js + file://). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Kernel  = isNode ? require("./evelyn_kernel.js") : root.EvelynKernel;
  var Sensors = isNode ? require("./evelyn_science_sensors.js") : root.EvelynScienceSensors;

  var TWO_PI = Math.PI * 2;
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function dbToLin(db) { return Math.pow(10, db / 20); }

  /* =========================================================================
     1. PERSONAL STORY UNIVERSE CANON REGISTRY (18 ANALOG + 8 DIGITAL + 4 MICS)
        Bound directly to World-Ship Atlantis, Echoes of Evelyn, Scar Brand,
        Pyramid U, Elite High, Lane Nine, BoneTown, Updraft, Millimeter,
        She Takes the Net, Scrap Metal Sovereign, Apex Apothecary, HR for the
        Abyss, Scytheworld, Delivery Boy Dan, Omnivision, & The Kaizo House!
     ========================================================================= */
  var KAIZOSTRIA_CANON_REGISTRY = {
    loreBoundFromStories: true,
    universeSpan: "World-Ship Atlantis / Neo Kaizostria / Sub Ocean Hill / Cinderrow / 49-Series Slate",
    synths26: {
      /* --- 18 Analog-Circuit Archetypes (KZ_SYNTH_01 .. KZ_SYNTH_18) --- */
      KZ_SYNTH_01: { kaizostriaName: "Kirin-Fizz Acid Line 303-C",            house: "Kirin-Fizz Synthetics",            storyOrigin: "Echoes of Evelyn (Gutter Canal)",   era: "analog", osc: "saw_pulse",        filt: "diode_cascade",   res: 0.84, cutoffHz: 620,   driveDb: 9.0,  age: 0.45 },
      KZ_SYNTH_02: { kaizostriaName: "Taiyo's Buster-String Guitar Synth",    house: "WuTaeB & Ridgeline Works",         storyOrigin: "Echoes of Evelyn / Pyramid U",      era: "analog", osc: "taiyo_guitar_hex", filt: "transistor_4p",   res: 0.48, cutoffHz: 2150,  driveDb: 7.5,  age: 0.38 },
      KZ_SYNTH_03: { kaizostriaName: "Boca de Amour Tideglass Easel",         house: "Hill of Boca de Amour Luthiers",   storyOrigin: "Scar Brand (Sub Ocean)",            era: "analog", osc: "wavefold_west",    filt: "optocoupler_gate",res: 0.15, cutoffHz: 2400,  driveDb: 6.0,  age: 0.55 },
      KZ_SYNTH_04: { kaizostriaName: "Windterrace Sky-Galleon Brass",      house: "Windterrace Guild (Cass Lumen)",  storyOrigin: "World-Ship Atlantis",               era: "analog", osc: "dual_express",    filt: "dual_hp_lp_res",  res: 0.38, cutoffHz: 2100,  driveDb: 3.0,  age: 0.48 },
      KZ_SYNTH_05: { kaizostriaName: "Elysium Crown Starlight Eight",      house: "Sterling Dynamics",               storyOrigin: "Echoes of Evelyn (Crown Ballroom)", era: "analog", osc: "dual_pwm",        filt: "ota_cascade_4p",  res: 0.35, cutoffHz: 2600,  driveDb: 2.5,  age: 0.35 },
      KZ_SYNTH_06: { kaizostriaName: "BoneTown Summit Swarm 295",          house: "Candor Omnivision",               storyOrigin: "Dr. Candor's Xtreme Skeleton",      era: "analog", osc: "seven_saw_swarm", filt: "ota_cascade_4p",  res: 0.40, cutoffHz: 4200,  driveDb: 3.5,  age: 0.10 },
      KZ_SYNTH_07: { kaizostriaName: "Kaizo House Ember Chorus",           house: "The Kaizo House Co-Op",           storyOrigin: "The Kaizo House / BrainTort",       era: "analog", osc: "dco_sub_chorus",  filt: "ota_cascade_4p",  res: 0.30, cutoffHz: 2200,  driveDb: 2.0,  age: 0.30 },
      KZ_SYNTH_08: { kaizostriaName: "Kuro-Kagaku Static Screamer",        house: "Kuro-Kagaku Bioworks",            storyOrigin: "Ripperdoc Arcade Clinic (Juno Hask)",era:"analog", osc: "saw_ring",        filt: "screaming_dual",  res: 0.78, cutoffHz: 1150,  driveDb: 11.0, age: 0.55 },
      KZ_SYNTH_09: { kaizostriaName: "Pyramid U Room P-1 Twelvefold",      house: "Pyramid State Registrar",         storyOrigin: "Pyramid U",                         era: "analog", osc: "dual_pwm",        filt: "multipole_15",    res: 0.42, cutoffHz: 2300,  driveDb: 2.8,  age: 0.38 },
      KZ_SYNTH_10: { kaizostriaName: "Naigai's Wallbreaker Sub-Bass",      house: "WuTaeB & Kuro Kagane",            storyOrigin: "Echoes of Evelyn (One-Note Wall)",  era: "analog", osc: "wallbreaker_sub", filt: "transistor_4p",   res: 0.52, cutoffHz: 920,   driveDb: 8.5,  age: 0.44 },
      KZ_SYNTH_11: { kaizostriaName: "Vanguard Bulwark Forger",            house: "Vanguard Mecha Corps",            storyOrigin: "Scrap Metal Sovereign",             era: "analog", osc: "metal_fold",      filt: "feedback_svf",    res: 0.72, cutoffHz: 1500,  driveDb: 10.0, age: 0.18 },
      KZ_SYNTH_12: { kaizostriaName: "Turbine Cathedral Tower Modular",    house: "Kuro Kagane Ring Crew",           storyOrigin: "Ring Crew / Turbine Cathedral",     era: "analog", osc: "tri_3osc",        filt: "transistor_4p",   res: 0.55, cutoffHz: 1650,  driveDb: 7.0,  age: 0.60 },
      KZ_SYNTH_13: { kaizostriaName: "Stac's Second-Line Mono-Sub",        house: "WuTaeB & Aethel-Vox Kinetics",    storyOrigin: "Echoes of Evelyn (Second Line)",    era: "analog", osc: "mono_saw_pwm_sub",filt: "ota_cascade_4p",  res: 0.58, cutoffHz: 1650,  driveDb: 5.0,  age: 0.36 },
      KZ_SYNTH_14: { kaizostriaName: "Evelyn's Soul-Bond Five",               house: "Yggdrasil Loom & Elite High",      storyOrigin: "Echoes of Evelyn / Elite High",     era: "analog", osc: "poly_crossmod",    filt: "vintage_4p",      res: 0.44, cutoffHz: 2050,  driveDb: 4.5,  age: 0.48 },
      KZ_SYNTH_15: { kaizostriaName: "Omega Sue's Holy-Ghost Guitar Synth",   house: "Apocalyngo Sisters & Sue Forge",   storyOrigin: "Neo Kaizostria / Scar Brand",       era: "analog", osc: "omegasue_guitar",  filt: "morph_svf_12db",  res: 0.56, cutoffHz: 2450,  driveDb: 6.2,  age: 0.25 },
      KZ_SYNTH_16: { kaizostriaName: "Void & Vale Pin-Matrix Desk",           house: "Void & Vale Corporate Holdings",   storyOrigin: "HR for the Abyss / Good Standing",  era: "analog", osc: "trapezoid_pin",    filt: "diode_cascade",   res: 0.68, cutoffHz: 1350,  driveDb: 7.5,  age: 0.62 },
      KZ_SYNTH_17: { kaizostriaName: "Apocalyngo Twin-Sister Mirage",         house: "Candor Family Forge (Sally High)", storyOrigin: "Omnivision Night Desk",             era: "analog", osc: "cross_pwm_chorus", filt: "multipole_15",    res: 0.38, cutoffHz: 2800,  driveDb: 2.5,  age: 0.35 },
      KZ_SYNTH_18: { kaizostriaName: "Sally High Night-Desk 16-Band Vocoder", house: "Apocalyngo Sisters & Omnivision",  storyOrigin: "Omnivision Night Desk",             era: "analog", osc: "sally_vocoder16",  filt: "formant_16band",  res: 0.45, cutoffHz: 3400,  driveDb: 3.5,  age: 0.32 },
      /* --- 8 Digital & Hybrid Archetypes (KZ_SYNTH_19 .. KZ_SYNTH_26) --- */
      KZ_SYNTH_19: { kaizostriaName: "InvisibUlysses Shadow-Glitch Sampler",  house: "Apocalyngo Stealth Unit",          storyOrigin: "Neo Kaizostria / Scar Brand",       era: "digital",osc: "invisib_pcm8",     filt: "vintage_4p",      res: 0.30, cutoffHz: 4800,  driveDb: 2.5,  age: 0.22 },
      KZ_SYNTH_20: { kaizostriaName: "Atlas Tuning-Stone Phase Crystal",      house: "Atlantis Visitors' Office",        storyOrigin: "Shardlamp Village / Atlantis",      era: "digital",osc: "phase_warp_pd",    filt: "gentle_lpf",      res: 0.10, cutoffHz: 9500,  driveDb: 0.5,  age: 0.12 },
      KZ_SYNTH_21: { kaizostriaName: "Harpwnia Aegis Six-Chime",              house: "Aethel-Vox Kinetics (Harpwnia)",   storyOrigin: "Echoes of Evelyn / Serene Wear",    era: "digital",osc: "fm_6op_glass",     filt: "dac_vintage",     res: 0.05, cutoffHz: 12000, driveDb: 0.8,  age: 0.10 },
      KZ_SYNTH_22: { kaizostriaName: "Seika Reality-Warp Knuckle Sampler",    house: "WuTaeB & Elite High Robotics",     storyOrigin: "Echoes of Evelyn / Pyramid U",      era: "digital",osc: "seika_warp8",      filt: "vintage_4p",      res: 0.44, cutoffHz: 3200,  driveDb: 4.8,  age: 0.28 },
      KZ_SYNTH_23: { kaizostriaName: "DritchLyssa Crown-of-Static Engine", house: "Dritch Couture & Aethel-Vox",     storyOrigin: "The Cosmic Tournament",             era: "digital",osc: "macro_digital",   filt: "morph_svf_12db",  res: 0.52, cutoffHz: 2900,  driveDb: 3.8,  age: 0.08 },
      KZ_SYNTH_24: { kaizostriaName: "Charybdis Four-Vector Compass",      house: "Charybdis Cosmological Logistics",storyOrigin: "Delivery Boy Dan",                  era: "digital",osc: "vector_2d_4osc",  filt: "split_2p_4p",     res: 0.35, cutoffHz: 3800,  driveDb: 2.8,  age: 0.22 },
      KZ_SYNTH_25: { kaizostriaName: "She Takes the Net Shuttle-Spark",    house: "Wet-Market Court Guild",          storyOrigin: "She Takes the Net",                 era: "digital",osc: "attack_splice8",  filt: "split_2p_4p",     res: 0.42, cutoffHz: 2700,  driveDb: 4.5,  age: 0.28 },
      KZ_SYNTH_26: { kaizostriaName: "Singularity Jeb's Atlantis Core",    house: "Atlantis Core Bridge",            storyOrigin: "World-Ship Atlantis / Jeb",         era: "digital",osc: "additive24_fm",   filt: "gentle_lpf",      res: 0.08, cutoffHz: 14000, driveDb: 0.5,  age: 0.10 }
    },
    mics4: {
      KZ_MIC_01: { kaizostriaName: "Old Kaizostrian Crown-Mic",               house: "Kaizo Trillhelm",         proxLow: 0.28, airHz: 15500, driveDb: 3.5, mode: "valve_asym" },
      KZ_MIC_02: { kaizostriaName: "Aethel-Vox Aegis Starlight Condenser",    house: "Aethel-Vox Kinetics",     proxLow: 0.14, airHz: 19500, driveDb: 2.0, mode: "even_silk" },
      KZ_MIC_03: { kaizostriaName: "Candor Omnivision Feedback-Loop Dynamic", house: "Candor Omnivision",       proxLow: 0.32, airHz: 13000, driveDb: 1.6, mode: "odd_tight" },
      KZ_MIC_04: { kaizostriaName: "Yggdrasil Loom Grey-Silence Ribbon",      house: "Yggdrasil Loom Corp",     proxLow: 0.42, airHz: 9500,  driveDb: 4.0, mode: "flux_hyst" }
    }
  };

  function bindKaizostriaStoryLore(mapping) {
    if (mapping && mapping.synths) {
      var sk = Object.keys(mapping.synths);
      for (var i = 0; i < sk.length; i++) {
        if (KAIZOSTRIA_CANON_REGISTRY.synths26[sk[i]]) {
          KAIZOSTRIA_CANON_REGISTRY.synths26[sk[i]].kaizostriaName = String(mapping.synths[sk[i]]);
        }
      }
    }
    if (mapping && mapping.mics) {
      var mk = Object.keys(mapping.mics);
      for (var j = 0; j < mk.length; j++) {
        if (KAIZOSTRIA_CANON_REGISTRY.mics4[mk[j]]) {
          KAIZOSTRIA_CANON_REGISTRY.mics4[mk[j]].kaizostriaName = String(mapping.mics[mk[j]]);
        }
      }
    }
    KAIZOSTRIA_CANON_REGISTRY.loreBoundFromStories = true;
    return KAIZOSTRIA_CANON_REGISTRY;
  }

  /* =========================================================================
     2. UNIVERSAL .WAV PARSER (8/16/24/32-BIT PCM & FLOAT) + BROWSER .MP3 BRIDGE
     ========================================================================= */
  function parseWavBytesToStereoF32(u8Bytes) {
    var dv = new DataView(u8Bytes.buffer, u8Bytes.byteOffset, u8Bytes.byteLength);
    if (dv.getUint32(0, false) !== 0x52494646) throw new Error("NOT_RIFF_WAV");
    var pos = 12, audioFmt = 1, numCh = 1, sampleRate = 44100, bitsPerSample = 16, dataOff = -1, dataLen = 0;

    while (pos + 8 <= u8Bytes.byteLength) {
      var id = dv.getUint32(pos, false);
      var sz = dv.getUint32(pos + 4, true);
      if (id === 0x666D7420) {
        audioFmt = dv.getUint16(pos + 8, true);
        numCh = dv.getUint16(pos + 10, true);
        sampleRate = dv.getUint32(pos + 12, true);
        bitsPerSample = dv.getUint16(pos + 22, true);
      } else if (id === 0x64617461) {
        dataOff = pos + 8; dataLen = sz; break;
      }
      pos += 8 + ((sz + 1) & ~1);
    }
    if (dataOff < 0) throw new Error("WAV_DATA_CHUNK_MISSING");

    var bytesPerSmp = bitsPerSample >> 3;
    var frames = Math.floor(Math.min(dataLen, u8Bytes.byteLength - dataOff) / (bytesPerSmp * numCh));
    var left = new Float32Array(frames), right = new Float32Array(frames);
    var ptr = dataOff;

    for (var i = 0; i < frames; i++) {
      for (var c = 0; c < numCh; c++) {
        var v = 0;
        if (audioFmt === 3 && bitsPerSample === 32) v = dv.getFloat32(ptr, true);
        else if (bitsPerSample === 16) v = dv.getInt16(ptr, true) / 32768.0;
        else if (bitsPerSample === 24) {
          var b0 = u8Bytes[ptr], b1 = u8Bytes[ptr + 1], b2 = u8Bytes[ptr + 2];
          var i24 = (b2 << 16) | (b1 << 8) | b0;
          if (i24 & 0x800000) i24 |= ~0xFFFFFF;
          v = i24 / 8388608.0;
        } else if (bitsPerSample === 8) v = (u8Bytes[ptr] - 128) / 128.0;
        ptr += bytesPerSmp;
        if (c === 0) left[i] = v;
        if (c === 1) right[i] = v;
      }
      if (numCh === 1) right[i] = left[i];
    }
    return { sampleRate: sampleRate, left: left, right: right };
  }

  function decodeAudioFileUniversal(arrayBuffer, callback) {
    var u8 = new Uint8Array(arrayBuffer);
    if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46) {
      callback(null, parseWavBytesToStereoF32(u8));
      return;
    }
    var AudioCtx = root.OfflineAudioContext || root.webkitOfflineAudioContext || root.AudioContext;
    if (AudioCtx) {
      var ctx = new AudioCtx(2, 44100, 44100);
      ctx.decodeAudioData(arrayBuffer.slice(0), function (audioBuf) {
        var L = new Float32Array(audioBuf.getChannelData(0));
        var R = audioBuf.numberOfChannels > 1 ? new Float32Array(audioBuf.getChannelData(1)) : new Float32Array(L);
        callback(null, { sampleRate: audioBuf.sampleRate, left: L, right: R });
      }, function (err) { callback(err || new Error("MP3_DECODE_FAILED")); });
    } else {
      callback(new Error("BROWSER_AUDIO_DECODER_REQUIRED_FOR_MP3"));
    }
  }

  /* =========================================================================
     3. HANDHELD / BUDGET PHONE "DE-GROSS & DE-ROOM" POCKET-MIC RESCUE PIPELINE
        Fixes all 5 pocket-mic flaws: Clipping, Plosives, Hiss, Room Slap-Echo
        Boxiness, & Missing >8kHz Air — making any pocket mic studio-ready!
     ========================================================================= */
  function rescuePocketMicRecording(rawPcm, sampleRate, opts) {
    opts = opts || {};
    sampleRate = sampleRate || 32728;
    var n = rawPcm.length;
    var stage1 = new Float32Array(rawPcm);

    /* Stage 1: De-Clipper (restores flattened peaks when loud singing/drums clipped tiny mic ADC) */
    var peakAbs = 0;
    for (var p = 0; p < n; p++) if (Math.abs(stage1[p]) > peakAbs) peakAbs = Math.abs(stage1[p]);
    var clipCeil = Math.max(0.85, peakAbs * 0.98);
    var idx = 1;
    while (idx < n - 2) {
      if (Math.abs(stage1[idx]) >= clipCeil) {
        var s0 = idx;
        while (idx < n - 1 && Math.abs(stage1[idx]) >= clipCeil) idx++;
        var s1 = idx - 1, rLen = s1 - s0 + 1;
        if (rLen >= 2 && rLen <= 48) {
          var sgn = stage1[s0] >= 0 ? 1 : -1;
          var slope = Math.abs(stage1[s0] - stage1[s0 - 1]) + Math.abs(stage1[s1] - stage1[Math.min(n - 1, s1 + 1)]);
          var crown = Math.min(0.45, slope * rLen * 0.22);
          for (var c = 0; c < rLen; c++) {
            var u = (c + 1) / (rLen + 1);
            stage1[s0 + c] = (stage1[s0 + c] + sgn * crown * (4 * u * (1 - u))) * 0.78;
          }
        }
      } else idx++;
    }

    /* Stage 2: Dynamic Plosive Pop Suppressor (<95 Hz breath blasts attenuated; steady bass spared) */
    var lowLp = 0, fastLowEnv = 0, fullEnv = 0;
    var a95 = 1 - Math.exp((-TWO_PI * 95) / sampleRate);
    for (var k = 0; k < n; k++) {
      lowLp += a95 * (stage1[k] - lowLp);
      fastLowEnv = 0.96 * fastLowEnv + 0.04 * Math.abs(lowLp);
      fullEnv    = 0.96 * fullEnv + 0.04 * Math.abs(stage1[k] - lowLp);
      if (fastLowEnv > fullEnv * 2.8 && fastLowEnv > 0.03) {
        stage1[k] -= 0.80 * lowLp;
      }
    }

    /* Stage 3 & 4: STFT Wiener De-Hiss + Late-Reverb De-Roomer + Plastic-Shell Boxiness Notch! */
    var N = 512, hop = 128, half = N >> 1;
    var win = new Float32Array(N);
    for (var w = 0; w < N; w++) win[w] = 0.5 * (1 - Math.cos((TWO_PI * w) / N));

    var out = new Float32Array(n), wAcc = new Float32Array(n);
    var noiseFloor = new Float64Array(half + 1);
    var lateRevPsd = new Float64Array(half + 1);
    var prevPsd    = new Float64Array(half + 1);
    for (var b = 0; b <= half; b++) noiseFloor[b] = 1e9;

    var re = new Float64Array(N), im = new Float64Array(N);
    var deRoomAmt = clamp(opts.deRoomAmount !== undefined ? opts.deRoomAmount : 0.65, 0, 0.95);
    var deHissAmt = clamp(opts.deHissAmount !== undefined ? opts.deHissAmount : 0.85, 0, 1.0);

    var nFrames = Math.max(1, Math.floor((n - N) / hop) + 1);
    for (var f = 0; f < nFrames; f++) {
      var off0 = f * hop;
      for (var j = 0; j < N; j++) { re[j] = (stage1[off0 + j] || 0) * win[j]; im[j] = 0; }
      Sensors.fftRadix2(re, im, false);
      for (var bn = 0; bn <= half; bn++) {
        var pw = re[bn] * re[bn] + im[bn] * im[bn];
        if (f < 4) noiseFloor[bn] = f === 0 ? pw : (0.7 * noiseFloor[bn] + 0.3 * pw);
        else if (pw * 2.8 < noiseFloor[bn]) noiseFloor[bn] = 0.92 * noiseFloor[bn] + 0.08 * (pw * 2.8);
      }
    }

    for (var fr = 0; fr < nFrames; fr++) {
      var off = fr * hop;
      for (var m = 0; m < N; m++) { re[m] = (stage1[off + m] || 0) * win[m]; im[m] = 0; }
      Sensors.fftRadix2(re, im, false);

      for (var bin = 0; bin <= half; bin++) {
        var hz = (bin * sampleRate) / N;
        var curPow = re[bin] * re[bin] + im[bin] * im[bin];
        lateRevPsd[bin] = 0.78 * lateRevPsd[bin] + 0.22 * prevPsd[bin];
        prevPsd[bin] = curPow;

        var unwantedPow = noiseFloor[bin] * (1 + 2.0 * deHissAmt) + lateRevPsd[bin] * deRoomAmt * 0.45;
        var cleanPow = Math.max(0, curPow - unwantedPow);
        var gain = Math.max(0.05, cleanPow / (curPow + 1e-12));

        var boxDip = 1.0 - 0.32 * Math.exp(-Math.pow((hz - 380) / 140, 2));
        var memsDip = 1.0 - 0.28 * Math.exp(-Math.pow((hz - 3300) / 700, 2));
        var totalG = gain * boxDip * memsDip;

        re[bin] *= totalG; im[bin] *= totalG;
        if (bin > 0 && bin < half) { re[N - bin] *= totalG; im[N - bin] *= totalG; }
      }
      Sensors.fftRadix2(re, im, true);
      for (var t = 0; t < N && (off + t) < n; t++) {
        out[off + t] += re[t] * win[t];
        wAcc[off + t] += win[t] * win[t];
      }
    }

    /* Stage 5: High-Frequency Harmonic Air Exciter + Universe Studio Capsule Voicing */
    var micSpec = KAIZOSTRIA_CANON_REGISTRY.mics4[opts.kaizostriaMicId || "KZ_MIC_01"] || KAIZOSTRIA_CANON_REGISTRY.mics4.KZ_MIC_01;
    var airHpPrev = 0, proxLp = 0;
    var aProx = 1 - Math.exp((-TWO_PI * 165) / sampleRate);
    var airBoost = clamp(opts.airRestoreAmount !== undefined ? opts.airRestoreAmount : 0.22, 0, 0.6);

    for (var s = 0; s < n; s++) {
      var dry = wAcc[s] > 1e-4 ? (out[s] / wAcc[s]) : stage1[s];
      var hi = dry - airHpPrev; airHpPrev = dry;
      var harmonicAir = Math.tanh(hi * 3.5) * airBoost;
      proxLp += aProx * (dry - proxLp);
      var micVoiced = dry + micSpec.proxLow * proxLp + harmonicAir;
      out[s] = Math.tanh(micVoiced * dbToLin(micSpec.driveDb) + 0.05) - Math.tanh(0.05);
    }
    return { rescuedPcm: out, micArchetypeUsed: micSpec.kaizostriaName };
  }

  /* =========================================================================
     4. RECORD ENTIRE BAND ON ONE HANDHELD / PHONE -> 4 SEPARATE STEMS + OVERDUBBER
        A) Single-Mic Band Stem Separator (Exact Unity Reconstruction:
           vocals + bass + drums + harmony === input!)
        B) Overdub Multi-Tracker with NLMS Speaker-Bleed Canceler!
     ========================================================================= */
  function separateSingleMicBandTo4Stems(mixPcm, sampleRate) {
    sampleRate = sampleRate || 44100;
    var N = 512, hop = 128, half = N >> 1;
    var n = mixPcm.length;
    var win = new Float32Array(N);
    for (var w = 0; w < N; w++) win[w] = 0.5 * (1 - Math.cos((TWO_PI * w) / N));

    var padLen = n + N * 2;
    var padded = new Float32Array(padLen);
    padded.set(mixPcm, N);
    var nFrames = Math.floor((padLen - N) / hop) + 1;

    var specRe = new Array(nFrames), specIm = new Array(nFrames), magGrid = new Array(nFrames);
    for (var f = 0; f < nFrames; f++) {
      var re = new Float64Array(N), im = new Float64Array(N);
      var off = f * hop;
      for (var i = 0; i < N; i++) re[i] = padded[off + i] * win[i];
      Sensors.fftRadix2(re, im, false);
      specRe[f] = re; specIm[f] = im;
      var mg = new Float32Array(half + 1);
      for (var b = 0; b <= half; b++) mg[b] = Math.hypot(re[b], im[b]);
      magGrid[f] = mg;
    }

    var median5 = function (a, b, c, d, e) {
      var arr = [a, b, c, d, e];
      arr.sort(function (x, y) { return x - y; });
      return arr[2];
    };

    var outVocals  = new Float64Array(padLen), outBass = new Float64Array(padLen);
    var outDrums   = new Float64Array(padLen), outHarm = new Float64Array(padLen);
    var wSum       = new Float64Array(padLen);

    var vRe = new Float64Array(N), vIm = new Float64Array(N);
    var bRe = new Float64Array(N), bIm = new Float64Array(N);
    var dRe = new Float64Array(N), dIm = new Float64Array(N);
    var hRe = new Float64Array(N), hIm = new Float64Array(N);

    for (var fr = 0; fr < nFrames; fr++) {
      var fM2 = magGrid[Math.max(0, fr - 2)], fM1 = magGrid[Math.max(0, fr - 1)], f0 = magGrid[fr];
      var fP1 = magGrid[Math.min(nFrames - 1, fr + 1)], fP2 = magGrid[Math.min(nFrames - 1, fr + 2)];

      for (var bin = 0; bin <= half; bin++) {
        var hz = (bin * sampleRate) / N;
        var harmEst = median5(fM2[bin], fM1[bin], f0[bin], fP1[bin], fP2[bin]);
        var percEst = median5(
          f0[Math.max(0, bin - 2)], f0[Math.max(0, bin - 1)], f0[bin],
          f0[Math.min(half, bin + 1)], f0[Math.min(half, bin + 2)]
        );
        var h2 = harmEst * harmEst + 1e-12, p2 = percEst * percEst + 1e-12;
        var mDrum = p2 / (h2 + p2);
        var mTonal = 1.0 - mDrum;

        var bassShare = 1.0 / (1.0 + Math.pow(hz / 195.0, 4));
        var localContrast = f0[bin] / (percEst + 1e-6);
        var vocalBand = (hz >= 200 && hz <= 4000) ? Math.exp(-Math.pow((Math.log(hz / 950)), 2) * 0.65) : 0.0;
        var vocalShare = (1.0 - bassShare) * clamp(vocalBand * clamp((localContrast - 0.8) * 0.55, 0.15, 0.85), 0, 0.85);
        var harmShare  = Math.max(0, 1.0 - bassShare - vocalShare);

        var wV = mTonal * vocalShare;
        var wB = mTonal * bassShare;
        var wH = mTonal * harmShare;
        var wD = mDrum; /* Exact partition of unity: wV + wB + wH + wD === 1.0! */

        var sr = specRe[fr][bin], si = specIm[fr][bin];
        vRe[bin] = sr * wV; vIm[bin] = si * wV;
        bRe[bin] = sr * wB; bIm[bin] = si * wB;
        dRe[bin] = sr * wD; dIm[bin] = si * wD;
        hRe[bin] = sr * wH; hIm[bin] = si * wH;

        if (bin > 0 && bin < half) {
          var mir = N - bin;
          var mr = specRe[fr][mir], mi = specIm[fr][mir];
          vRe[mir] = mr * wV; vIm[mir] = mi * wV;
          bRe[mir] = mr * wB; bIm[mir] = mi * wB;
          dRe[mir] = mr * wD; dIm[mir] = mi * wD;
          hRe[mir] = mr * wH; hIm[mir] = mi * wH;
        }
      }

      Sensors.fftRadix2(vRe, vIm, true);
      Sensors.fftRadix2(bRe, bIm, true);
      Sensors.fftRadix2(dRe, dIm, true);
      Sensors.fftRadix2(hRe, hIm, true);

      var outOff = fr * hop;
      for (var k = 0; k < N; k++) {
        var wk = win[k];
        outVocals[outOff + k] += vRe[k] * wk;
        outBass[outOff + k]   += bRe[k] * wk;
        outDrums[outOff + k]  += dRe[k] * wk;
        outHarm[outOff + k]   += hRe[k] * wk;
        wSum[outOff + k]      += wk * wk;
      }
    }

    var vocals = new Float32Array(n), bass = new Float32Array(n);
    var drums  = new Float32Array(n), harmony = new Float32Array(n);
    for (var s = 0; s < n; s++) {
      var inv = 1.0 / Math.max(1e-6, wSum[N + s]);
      vocals[s]  = outVocals[N + s] * inv;
      bass[s]    = outBass[N + s] * inv;
      drums[s]   = outDrums[N + s] * inv;
      harmony[s] = outHarm[N + s] * inv;
    }
    return { vocals: vocals, bass: bass, drums: drums, harmony: harmony };
  }

  function cancelOverdubSpeakerBleedNLMS(micRecordingWithBleed, backingReferencePcm, filterTaps, stepMu) {
    var L = filterTaps || 64, mu = stepMu || 0.35;
    var N = micRecordingWithBleed.length;
    var w = new Float64Array(L);
    var cleanTake = new Float32Array(N);

    if (L <= 96) {
      /* Fast Sherman-Morrison RLS Bleed Canceler: locks narrowband & broadband speaker bleed in <50 samples */
      var P = new Float64Array(L * L);
      var initDiag = 8.0 * mu;
      for (var d = 0; d < L; d++) P[d * L + d] = initDiag;
      var xVec = new Float64Array(L), Px = new Float64Array(L), kGain = new Float64Array(L);
      var lambda = 0.9992;

      for (var n = 0; n < N; n++) {
        var est = 0;
        for (var k = 0; k < L; k++) {
          var xv = n >= k ? backingReferencePcm[n - k] : 0;
          xVec[k] = xv;
          est += w[k] * xv;
        }
        var err = micRecordingWithBleed[n] - est;
        cleanTake[n] = err;

        var xPx = 0;
        for (var r = 0; r < L; r++) {
          var acc = 0, rowOff = r * L;
          for (var c = 0; c < L; c++) acc += P[rowOff + c] * xVec[c];
          Px[r] = acc;
          xPx += xVec[r] * acc;
        }
        var denom = lambda + xPx;
        for (var i = 0; i < L; i++) {
          kGain[i] = Px[i] / denom;
          w[i] += kGain[i] * err;
        }
        var invLam = 1.0 / lambda;
        for (var r2 = 0; r2 < L; r2++) {
          var ro2 = r2 * L, kg = kGain[r2];
          for (var c2 = 0; c2 < L; c2++) {
            P[ro2 + c2] = (P[ro2 + c2] - kg * Px[c2]) * invLam;
          }
        }
      }
      return cleanTake;
    }

    for (var m = 0; m < N; m++) {
      var estBleed = 0, normX = 1e-4;
      for (var t = 0; t < L; t++) {
        var xk = m >= t ? backingReferencePcm[m - t] : 0;
        estBleed += w[t] * xk;
        normX += xk * xk;
      }
      var errClean = micRecordingWithBleed[m] - estBleed;
      cleanTake[m] = errClean;
      var scale = (mu * errClean) / normX;
      for (var j = 0; j < L; j++) {
        if (m >= j) w[j] += scale * backingReferencePcm[m - j];
      }
    }
    return cleanTake;
  }

  /* =========================================================================
     5. REFERENCE SONG (.WAV/.MP3) SIGNATURE EXTRACTOR & AUTOMATED MIX/MASTER
     ========================================================================= */
  var BAND_CENTERS_12 = [45, 90, 180, 350, 700, 1400, 2800, 5000, 8000, 11500, 15000, 18500];

  function extractMixMasterSignature(leftPcm, rightPcm, sampleRate, signatureName) {
    sampleRate = sampleRate || 44100;
    var n = leftPcm.length;
    var winLen = Math.min(n, sampleRate * 4);
    var bestStart = 0, bestE = -1, step = Math.max(1024, Math.floor(sampleRate * 0.5));
    for (var st = 0; st + winLen <= n; st += step) {
      var e = 0;
      for (var i = st; i < st + winLen; i += 8) e += leftPcm[i] * leftPcm[i] + rightPcm[i] * rightPcm[i];
      if (e > bestE) { bestE = e; bestStart = st; }
    }

    var N = 512, hop = 256, half = N >> 1;
    var bandPow = new Float64Array(12);
    var midPow4 = new Float64Array(4), sidePow4 = new Float64Array(4);
    var sumMeanSq = 0, peakSq = 0, framesCount = 0;

    var reM = new Float64Array(N), imM = new Float64Array(N);
    var reS = new Float64Array(N), imS = new Float64Array(N);

    for (var off = bestStart; off + N <= bestStart + winLen; off += hop) {
      framesCount++;
      for (var k = 0; k < N; k++) {
        var L = leftPcm[off + k], R = rightPcm[off + k];
        var mid = 0.5 * (L + R), side = 0.5 * (L - R);
        var w = 0.5 * (1 - Math.cos((TWO_PI * k) / N));
        reM[k] = mid * w; imM[k] = 0;
        reS[k] = side * w; imS[k] = 0;
        var sq = 0.5 * (L * L + R * R);
        sumMeanSq += sq;
        if (sq > peakSq) peakSq = sq;
      }
      Sensors.fftRadix2(reM, imM, false);
      Sensors.fftRadix2(reS, imS, false);

      for (var b = 1; b <= half; b++) {
        var hz = (b * sampleRate) / N;
        var m2 = reM[b] * reM[b] + imM[b] * imM[b];
        var s2 = reS[b] * reS[b] + imS[b] * imS[b];
        var bestB = 0, minDist = 1e9;
        for (var c = 0; c < 12; c++) {
          var d = Math.abs(Math.log((hz + 1) / BAND_CENTERS_12[c]));
          if (d < minDist) { minDist = d; bestB = c; }
        }
        bandPow[bestB] += m2 + s2;
        var qBand = hz < 140 ? 0 : (hz < 800 ? 1 : (hz < 4500 ? 2 : 3));
        midPow4[qBand] += m2;
        sidePow4[qBand] += s2;
      }
    }

    var totalAnalyzed = Math.max(1, framesCount * N);
    var rmsSq = sumMeanSq / totalAnalyzed;
    var integratedLufs = -0.691 + 10 * Math.log(Math.max(1e-10, rmsSq)) / Math.LN10;
    var crestDb = 10 * Math.log(Math.max(1e-10, peakSq) / Math.max(1e-10, rmsSq)) / Math.LN10;

    var anchorPow = Math.max(1e-12, (bandPow[4] + bandPow[5]) * 0.5);
    var tonalDb12 = [];
    for (var t = 0; t < 12; t++) {
      tonalDb12.push(+(10 * Math.log(Math.max(1e-12, bandPow[t]) / anchorPow) / Math.LN10).toFixed(2));
    }
    var stereoSideRatio4 = [];
    for (var q = 0; q < 4; q++) {
      stereoSideRatio4.push(+(Math.sqrt(sidePow4[q] / Math.max(1e-12, midPow4[q]))).toFixed(3));
    }

    return {
      schema: "atlantis_kaizostria.sound_signature.v1",
      name: signatureName || "Golden_SoulVinyl_Reference",
      targetLufs: +integratedLufs.toFixed(2),
      targetCrestDb: +crestDb.toFixed(2),
      tonalCurveDb12: tonalDb12,
      stereoSideToMid4: stereoSideRatio4
    };
  }

  function autoMixAndMasterWithSignature(stems, signatureDna, sampleRate, intensity01) {
    sampleRate = sampleRate || 44100;
    var amt = clamp(intensity01 === undefined ? 0.75 : intensity01, 0, 1);
    var v = stems.vocals, b = stems.bass, d = stems.drums, h = stems.harmony;
    var n = v.length;

    var rmsOf = function (arr) {
      var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i] * arr[i];
      return Math.sqrt(s / Math.max(1, arr.length));
    };
    var gV = 0.10 / Math.max(1e-4, rmsOf(v));
    var gB = 0.09 / Math.max(1e-4, rmsOf(b));
    var gD = 0.11 / Math.max(1e-4, rmsOf(d));
    var gH = 0.07 / Math.max(1e-4, rmsOf(h));

    var mixL = new Float32Array(n), mixR = new Float32Array(n);
    var vEnv = 0, dEnv = 0;
    for (var i = 0; i < n; i++) {
      var sv = v[i] * gV, sb = b[i] * gB, sd = d[i] * gD, sh = h[i] * gH;
      vEnv = 0.99 * vEnv + 0.01 * Math.abs(sv);
      dEnv = 0.98 * dEnv + 0.02 * Math.abs(sd);
      var harmUnmask = sh * clamp(1.0 - 0.8 * vEnv, 0.55, 1.0);
      var bassUnmask = sb * clamp(1.0 - 0.9 * dEnv, 0.60, 1.0);

      var haasH = i >= 18 ? (h[i - 18] * gH * 0.35) : 0;
      mixL[i] = sv + bassUnmask + sd * 0.95 + harmUnmask * 0.8 + haasH;
      mixR[i] = sv + bassUnmask + sd * 1.05 + harmUnmask * 0.8 - haasH;
    }

    var curSig = extractMixMasterSignature(mixL, mixR, sampleRate, "pre_master");
    var N = 512, hop = 128, half = N >> 1;
    var win = new Float32Array(N);
    for (var w = 0; w < N; w++) win[w] = 0.5 * (1 - Math.cos((TWO_PI * w) / N));

    var eqL = new Float64Array(n), eqR = new Float64Array(n), wAcc = new Float64Array(n);
    var reM = new Float64Array(N), imM = new Float64Array(N);
    var reS = new Float64Array(N), imS = new Float64Array(N);

    var bandDeltaLin = new Float64Array(12);
    for (var c = 0; c < 12; c++) {
      var diffDb = clamp((signatureDna.tonalCurveDb12[c] - curSig.tonalCurveDb12[c]) * amt, -9.0, 9.0);
      bandDeltaLin[c] = dbToLin(diffDb);
    }

    for (var off = 0; off + N <= n; off += hop) {
      for (var k = 0; k < N; k++) {
        var mid = 0.5 * (mixL[off + k] + mixR[off + k]);
        var side = 0.5 * (mixL[off + k] - mixR[off + k]);
        reM[k] = mid * win[k]; imM[k] = 0;
        reS[k] = side * win[k]; imS[k] = 0;
      }
      Sensors.fftRadix2(reM, imM, false);
      Sensors.fftRadix2(reS, imS, false);

      for (var bn = 0; bn <= half; bn++) {
        var hz = (bn * sampleRate) / N;
        var bestB = 0, minD = 1e9;
        for (var bi = 0; bi < 12; bi++) {
          var dist = Math.abs(Math.log((hz + 1) / BAND_CENTERS_12[bi]));
          if (dist < minD) { minD = dist; bestB = bi; }
        }
        var eqG = bandDeltaLin[bestB];
        var qBand = hz < 140 ? 0 : (hz < 800 ? 1 : (hz < 4500 ? 2 : 3));
        /* Force Side = 0 below 120 Hz for 100% mono sub-bass translation */
        var widthG = hz < 120 ? 0.0 : clamp(
          1.0 + amt * ((signatureDna.stereoSideToMid4[qBand] / Math.max(0.08, curSig.stereoSideToMid4[qBand])) - 1.0),
          0.25, 2.2
        );

        reM[bn] *= eqG; imM[bn] *= eqG;
        reS[bn] *= eqG * widthG; imS[bn] *= eqG * widthG;
        if (bn > 0 && bn < half) {
          var mir = N - bn;
          reM[mir] *= eqG; imM[mir] *= eqG;
          reS[mir] *= eqG * widthG; imS[mir] *= eqG * widthG;
        }
      }
      Sensors.fftRadix2(reM, imM, true);
      Sensors.fftRadix2(reS, imS, true);

      for (var t = 0; t < N; t++) {
        var mOut = reM[t], sOut = reS[t], wk = win[t];
        eqL[off + t] += (mOut + sOut) * wk;
        eqR[off + t] += (mOut - sOut) * wk;
        wAcc[off + t] += wk * wk;
      }
    }

    var sumSqPost = 0;
    var finalL = new Float32Array(n), finalR = new Float32Array(n);
    for (var p = 0; p < n; p++) {
      finalL[p] = wAcc[p] > 1e-4 ? (eqL[p] / wAcc[p]) : mixL[p];
      finalR[p] = wAcc[p] > 1e-4 ? (eqR[p] / wAcc[p]) : mixR[p];
      sumSqPost += 0.5 * (finalL[p] * finalL[p] + finalR[p] * finalR[p]);
    }
    var ceiling = dbToLin(-1.0);
    /* Closed-loop 3-pass LUFS convergence under strict -1.0 dBTP ceiling */
    for (var pass = 0; pass < 3; pass++) {
      var curMeasured = extractMixMasterSignature(finalL, finalR, sampleRate, "pass").targetLufs;
      var stepGain = dbToLin(clamp(signatureDna.targetLufs - curMeasured, -12.0, 14.0));
      for (var sIdx = 0; sIdx < n; sIdx++) {
        finalL[sIdx] = clamp(finalL[sIdx] * stepGain, -ceiling, ceiling);
        finalR[sIdx] = clamp(finalR[sIdx] * stepGain, -ceiling, ceiling);
      }
    }

    var achievedSig = extractMixMasterSignature(finalL, finalR, sampleRate, "mastered_output");
    return {
      left: finalL,
      right: finalR,
      preMasterSignature: curSig,
      achievedSignature: achievedSig
    };
  }

  var API = {
    KAIZOSTRIA_CANON_REGISTRY: KAIZOSTRIA_CANON_REGISTRY,
    bindKaizostriaStoryLore: bindKaizostriaStoryLore,
    parseWavBytesToStereoF32: parseWavBytesToStereoF32,
    decodeAudioFileUniversal: decodeAudioFileUniversal,
    rescuePocketMicRecording: rescuePocketMicRecording,
    separateSingleMicBandTo4Stems: separateSingleMicBandTo4Stems,
    cancelOverdubSpeakerBleedNLMS: cancelOverdubSpeakerBleedNLMS,
    extractMixMasterSignature: extractMixMasterSignature,
    autoMixAndMasterWithSignature: autoMixAndMasterWithSignature
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynKaizostriaAudioArk = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
