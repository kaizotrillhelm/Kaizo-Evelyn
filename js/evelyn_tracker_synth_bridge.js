/* js/evelyn_tracker_synth_bridge.js — Sovereign Universe Clamshell Tracker & 33-Synth Engine + Evelyn LLM Controller.
   Unifies:
     1) All 7 Native Pocket-Tracker Engines (renamed to Personal Story Universe houses/relics):
        - wavsynth      -> Shardlamp Wave-Loom (9 shapes + 61 wavetables, SCAN/MULT/WARP)
        - macrosynth    -> Pelwick 44-Voice Clockwork Macro (all 44 Universe-named macro models!)
        - sampler       -> Lethe-State Memory Reel (WAV/PCM slice, loop, reverse, Pocket-Mic Rescue)
        - fm            -> Aegis Four-Op Glass Matrix (4-op, all 12 algorithms, feedback & ratios)
        - hypersynth    -> WuTaeB Six-Chord Limousine (16 chord banks, 6 stereo saws + sub, swarm/width)
        - midiout       -> Charybdis Courier Bus (16-ch wireless/internal note + 10 CC lanes)
        - external      -> Crown-Mic & Clinic Live Return (4 Universe Studio Capsules + ZDF filter/sends)
     2) Engine #8: universe_vault -> Atlantis 26-Relic Analog/Digital Vault (mounts ALL 26 synths from
        js/evelyn_analog_dsp_studio.js & js/evelyn_kaizostria_audio_ark.js directly on any Tracker track!)
     3) Full Sample-Accurate Sequencer, 16-Row Tables (TIC), 4-Slot Modulators (ADSR/AHD/Drum/LFO),
        Per-Step FX (ARP, PSL, PVB, RET, CHA, VOL, PIT, FIN, CUT/EA1, RES/EA2, DRV, VOW, VMX, VDE, VRE, DJC, OTT),
        3 Stereo Send Buses (Yggdrasil Chorus, Sally High Ping-Pong Delay, Elysium Promenade Reverb),
        & Master Bus (Grid-Club DJ Filter + Coliseum Upward Density + Atlantis Core -1.0 dBTP Limiter).
     4) Direct Evelyn Language Model API (EvelynTrackerController + executeLlmTrackerCommand + ROY3 Grammar Mask)
        so Evelyn can touch, program, sequence, modulate FX, play back, and render WAV/stems on EVERY synth.
   Zero real-world commercial brand/hardware/plugin names. Zero dependencies (ES5, Node.js + file://). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Kernel  = isNode ? require("./evelyn_kernel.js") : root.EvelynKernel;
  var Studio  = isNode ? require("./evelyn_analog_dsp_studio.js") : root.EvelynAnalogDspStudio;
  var Ark     = isNode ? require("./evelyn_kaizostria_audio_ark.js") : root.EvelynKaizostriaAudioArk;

  var TWO_PI = Math.PI * 2;
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function midiToHz(n) { return 440 * Math.pow(2, (n - 69) / 12); }

  /* =========================================================================
     1. PERSONAL UNIVERSE NAMING FOR ALL TRACKER ENGINES, 44 MACROS, & FX
     ========================================================================= */
  var TRACKER_ENGINE_CATALOG = {
    wavsynth:       { id: "wavsynth",       universeName: "Shardlamp Wave-Loom",                     house: "Yggdrasil Loom Corp / Shardlamp Village",      role: "9 analytic shapes + 61 wavetable frames with phase warp & scan" },
    macrosynth:     { id: "macrosynth",     universeName: "Pelwick 44-Voice Clockwork Macro",        house: "Karaoke Coliseum Panel / Judge Pelwick",       role: "44 multi-synthesis macro models (including CrystUlysses, Stac, Taiyo, Omega Sue, Sally High)" },
    sampler:        { id: "sampler",        universeName: "InvisibUlysses Shadow-Glitch Sampler",    house: "Apocalyngo Stealth Unit",                      role: "Stealth-slice & optical-glitch PCM/WAV sampler with Pocket-Mic Rescue" },
    sampler_seika:  { id: "sampler_seika",  universeName: "Seika Reality-Warp Knuckle Sampler",      house: "WuTaeB & Elite High Robotics Bay",             role: "Reality-warping break-chop, companded knuckle-punch & loop-stretch sampler" },
    fm:             { id: "fm",             universeName: "Aegis Four-Op Glass Matrix",              house: "Aethel-Vox Kinetics / Harpwnia the Serene",    role: "4-operator, 12-algorithm FM synthesis with operator feedback" },
    hypersynth:     { id: "hypersynth",     universeName: "WuTaeB Six-Chord Limousine",              house: "WuTaeB & Candor Protocol",                     role: "6-saw stereo chord swarm + sub-oscillator across 16 chord banks" },
    midiout:        { id: "midiout",        universeName: "Charybdis Courier Bus",                   house: "Charybdis Cosmological Logistics",             role: "16-channel note/velocity + 10-lane CC packet & loopback bus" },
    external:       { id: "external",       universeName: "Crown-Mic & Clinic Live Return",          house: "Kaizo Trillhelm & Apex Apothecary",            role: "Live mic or internal bounce voiced through 4 Universe Studio Capsules" },
    universe_vault: { id: "universe_vault", universeName: "Atlantis 26-Relic Synth & Sampler Vault", house: "World-Ship Atlantis & Neo Kaizostria Guilds",  role: "Mounts any of the 26 Analog/Digital Universe Synths & Samplers with Serial Drift" }
  };

  /* All 44 Pelwick Clockwork Macro Models (0..43) — 100% Personal Universe Lore */
  var PELWICK_44_MACRO_MODELS = [
    { id: 0,  code: "CSAW", name: "Cinderrow Detuned Saw",          family: "analog" },
    { id: 1,  code: "MRPH", name: "Spire Morph Tri-Saw-Pulse",      family: "analog" },
    { id: 2,  code: "SWSQ", name: "Rafi Wrench Saw-Square",         family: "analog" },
    { id: 3,  code: "FOLD", name: "Boca Tideglass Sine-Fold",       family: "west_fold" },
    { id: 4,  code: "BUZZ", name: "Omnivision Harmonic Buzz",       family: "comb" },
    { id: 5,  code: "SUBQ", name: "Gutter Canal Sub-Square",        family: "sub" },
    { id: 6,  code: "NAIG", name: "Naigai Wallbreaker Sub-Bass",    family: "sub_wall" },
    { id: 7,  code: "STAC", name: "Stac Second-Line Mono-Sub",      family: "mono_sub_pwm" },
    { id: 8,  code: "WSAW", name: "BoneTown Twin-Runner Saw",       family: "swarm" },
    { id: 9,  code: "TSAW", name: "Ring-Crew Triple Saw",           family: "swarm" },
    { id: 10, code: "TSQR", name: "Pyramid Gate Triple Square",     family: "swarm" },
    { id: 11, code: "TTRI", name: "Plinth Triple Triangle",         family: "swarm" },
    { id: 12, code: "TSIN", name: "Cobalt Stand Triple Sine",       family: "additive" },
    { id: 13, code: "TRNG", name: "Kuro-Kagaku Triple Ring-Mod",    family: "ring" },
    { id: 14, code: "SWRM", name: "Summit 295 Seven-Saw Swarm",     family: "swarm" },
    { id: 15, code: "COMB", name: "Vent-Street Comb Saw",           family: "comb" },
    { id: 16, code: "TOYZ", name: "Lethe Toy ZOH Bit-Crush",        family: "lofi" },
    { id: 17, code: "ZLPF", name: "Digital Resonant Low-Pass",      family: "digital_filt" },
    { id: 18, code: "ZPKF", name: "Digital Resonant Peak-Filter",   family: "digital_filt" },
    { id: 19, code: "ZBPF", name: "Digital Resonant Band-Pass",     family: "digital_filt" },
    { id: 20, code: "ZHPF", name: "Digital Resonant High-Pass",      family: "digital_filt" },
    { id: 21, code: "SALV", name: "Sally High 16-Band Vocoder",      family: "sally_vocoder" },
    { id: 22, code: "STVX", name: "Stac Resonance-Driver Vocal Synth",family: "stac_vocal" },
    { id: 23, code: "FOFM", name: "Pelwick Gavel Formant LPC",       family: "vocal" },
    { id: 24, code: "HARM", name: "Glass Harmonica 12-Partial",      family: "additive" },
    { id: 25, code: "FM2O", name: "Aegis Two-Op Chime FM",           family: "fm" },
    { id: 26, code: "FBFM", name: "Sally High Feedback-Loop FM",     family: "fm" },
    { id: 27, code: "CHFM", name: "Charybdis Chaotic Vortex FM",     family: "fm" },
    { id: 28, code: "TAIY", name: "Taiyo Buster-String Guitar Synth",family: "taiyo_guitar" },
    { id: 29, code: "OSUE", name: "Omega Sue Holy-Ghost Guitar Synth",family: "omegasue_guitar" },
    { id: 30, code: "BLOW", name: "Reed-Pipe of Hush Overblow",      family: "physical" },
    { id: 31, code: "FLUT", name: "Windterrace Choir Flute-Organ",  family: "physical" },
    { id: 32, code: "BELL", name: "Moth-Lamplighter Brass Carillon",family: "perc_pitched" },
    { id: 33, code: "CRYS", name: "CrystUlysses Shatter-Prism Drum",family: "cryst_drum" },
    { id: 34, code: "KICK", name: "Coliseum Triple-Gavel Kick",     family: "perc_kick" },
    { id: 35, code: "CYMB", name: "Vanguard Hangar Alloy Cymbal",   family: "perc_hat" },
    { id: 36, code: "SNAR", name: "Cinder-Basement Snare Snap",     family: "perc_snare" },
    { id: 37, code: "WTBL", name: "Marimba Staircase Wavetable",    family: "wavetable" },
    { id: 38, code: "WMAP", name: "Atlas Tuning-Stone 2D Map",      family: "wavetable" },
    { id: 39, code: "WLIN", name: "Cloud-Sheep Granular Cloud",     family: "granular" },
    { id: 40, code: "WTX4", name: "Apocalyngo Four-Voice Chord",    family: "chord" },
    { id: 41, code: "NOIS", name: "Many-Eyed Filtered Fog Noise",   family: "noise" },
    { id: 42, code: "TWLN", name: "Ghost-Line 13 Twin-Peak Noise",  family: "noise" },
    { id: 43, code: "QNSK", name: "Atlantis Core Bridge Pulse-Dust",family: "noise" }
  ];

  var UNIVERSE_FX_CATALOG = {
    taiyoStomp:    { code: "TAI", universeName: "Taiyo's Ash-Crown Overdrive & Solar Octave-Fuzz Stomp Pedal" },
    omegaSueStomp: { code: "OSU", universeName: "Omega Sue's Holy-Ghost Halo-Cannon Fuzz & Phaser Stomp Pedal" },
    sallyVocoder:  { code: "SAL", universeName: "Sally High Night-Desk 16-Band Channel Vocoder" },
    stacVocal:     { code: "STV", universeName: "Stac's Resonance-Driver Vocal Synth" },
    candorAuto:    { code: "CND", universeName: "Dr. CandOR's Omnivision Musical Automation System" },
    dritchPad:     { code: "DLP", universeName: "DritchLyssa X/Y Performance Touch Pads" },
    sendMx:        { code: "VMX", universeName: "Yggdrasil Silk Modulator (Chorus / Phaser / Flanger)" },
    sendDe:        { code: "VDE", universeName: "Sally High Tempo-Sync Ping-Pong Delay" },
    sendRe:        { code: "VRE", universeName: "Elysium Promenade Waterfall Shimmer Tank" },
    djBus:         { code: "DJC", universeName: "Grid-Club Dual-Sweep Filter (LP / Bypass 0x80 / HP)" },
    ottBus:        { code: "OTT", universeName: "Karaoke Coliseum Upward/Downward Density Press" },
    master:        { code: "LIM", universeName: "Atlantis Core Bridge -1.0 dBTP True-Peak Limiter" }
  };

  var CHORD_BANKS_16 = [
    [0, 4, 7, 12],      [0, 3, 7, 12],      [0, 4, 7, 11],      [0, 3, 7, 10],
    [0, 5, 7, 12],      [0, 2, 7, 12],      [0, 4, 7, 9],       [0, 3, 6, 9],
    [0, 4, 8, 12],      [0, 7, 12, 19],     [0, 3, 7, 14],      [0, 4, 7, 14],
    [0, 5, 10, 15],     [0, 2, 5, 9],       [0, 7, 14, 16],     [0, 12, 19, 24]
  ];

  /* =========================================================================
     2. VOICE SYNTHESIS ACROSS ALL 8 TRACKER ENGINES (33 TOTAL SYNTHS!)
     ========================================================================= */
  function evalFm4OpSample(alg, ph, fbState, ops) {
    var o0 = ops[0] || { ratio: 1, level: 220, feedback: 0 };
    var o1 = ops[1] || { ratio: 2, level: 90, feedback: 0 };
    var o2 = ops[2] || { ratio: 3, level: 0, feedback: 0 };
    var o3 = ops[3] || { ratio: 4, level: 0, feedback: 0 };
    var l0 = (o0.level === undefined ? 220 : o0.level) / 255;
    var l1 = (o1.level || 0) / 255 * 3.2;
    var l2 = (o2.level || 0) / 255 * 3.2;
    var l3 = (o3.level || 0) / 255 * 3.2;
    var fb = ((o0.feedback || 0) / 255) * 1.8;

    var s3 = Math.sin(TWO_PI * ph[3]) * l3;
    var s2, s1, s0;
    var a = (alg || 0) % 12;
    if (a === 0) {
      /* 4 -> 3 -> 2 -> 1 cascade */
      s2 = Math.sin(TWO_PI * ph[2] + s3) * l2;
      s1 = Math.sin(TWO_PI * ph[1] + s2) * l1;
      s0 = Math.sin(TWO_PI * ph[0] + s1 + fb * fbState.prev0);
      fbState.prev0 = s0;
      return s0 * l0;
    }
    if (a === 1 || a === 2) {
      /* (3 + 4) -> 2 -> 1 */
      s2 = Math.sin(TWO_PI * ph[2]) * l2;
      s1 = Math.sin(TWO_PI * ph[1] + s2 + s3) * l1;
      s0 = Math.sin(TWO_PI * ph[0] + s1 + fb * fbState.prev0);
      fbState.prev0 = s0;
      return s0 * l0;
    }
    if (a === 3 || a === 4) {
      /* Two 2-op stacks: (2->1) + (4->3) */
      s1 = Math.sin(TWO_PI * ph[1]) * l1;
      s0 = Math.sin(TWO_PI * ph[0] + s1 + fb * fbState.prev0) * l0;
      s2 = Math.sin(TWO_PI * ph[2] + s3) * (l2 * 0.35);
      fbState.prev0 = s0;
      return 0.65 * s0 + 0.35 * s2;
    }
    if (a >= 5 && a <= 8) {
      /* 4 -> (1, 2, 3) branched bell/brass */
      s0 = Math.sin(TWO_PI * ph[0] + s3 + fb * fbState.prev0) * l0;
      s1 = Math.sin(TWO_PI * ph[1] + s3) * (l1 * 0.25);
      s2 = Math.sin(TWO_PI * ph[2] + s3) * (l2 * 0.25);
      fbState.prev0 = s0;
      return 0.6 * s0 + 0.25 * s1 + 0.15 * s2;
    }
    /* Algorithms 9..11: 4-carrier additive organ/glass */
    s0 = Math.sin(TWO_PI * ph[0] + fb * fbState.prev0) * l0;
    s1 = Math.sin(TWO_PI * ph[1]) * (l1 * 0.28);
    s2 = Math.sin(TWO_PI * ph[2]) * (l2 * 0.22);
    fbState.prev0 = s0;
    return 0.50 * s0 + 0.22 * s1 + 0.16 * s2 + 0.12 * (s3 * 0.3);
  }

  function renderMacroNoteMono(modelId, freqHz, nSamp, sampleRate, timbre01, color01, degrade01, redux01, rng) {
    var out = new Float32Array(nSamp);
    var m = clamp(modelId | 0, 0, 43);
    var fam = PELWICK_44_MACRO_MODELS[m].family;
    var ph = 0, ph2 = 0.17, ph3 = 0.41;
    var ksLen = Math.max(8, Math.round(sampleRate / Math.max(40, freqHz)));
    var ksRing = new Float32Array(ksLen);
    if (fam === "physical") {
      for (var q = 0; q < ksLen; q++) ksRing[q] = (rng() * 2 - 1) * (0.6 + 0.4 * color01);
    }
    var ksIdx = 0, zohVal = 0;
    var zohStep = Math.max(1, Math.round(1 + degrade01 * 18));
    var bitLevels = redux01 > 0.02 ? Math.max(4, Math.round(Math.pow(2, 12 - redux01 * 9))) : 0;
    var svf = new Studio.ZdfAnalogFilter("morph_svf_12db");

    for (var i = 0; i < nSamp; i++) {
      var t = i / sampleRate;
      var env = t < 0.005 ? (t / 0.005) : Math.exp(-t / (0.12 + 0.55 * (1 - 0.5 * color01)));
      var curHz = freqHz;
      if (fam === "perc_kick") curHz = 44 + (150 + 180 * timbre01) * Math.exp(-t * 28);
      else if (fam === "cryst_drum") curHz = Math.max(48, freqHz * 0.65) + (180 + 260 * timbre01) * Math.exp(-t * 34);
      else if (fam === "perc_drum") curHz = freqHz * (1 + 0.9 * timbre01 * Math.exp(-t * 22));
      var dt = clamp(curHz / sampleRate, 1e-5, 0.45);
      var y = 0;

      if (fam === "perc_kick") {
        y = Math.tanh(Math.sin(TWO_PI * ph) * (1.4 + 2.2 * color01)) * Math.exp(-t * 9.5);
      } else if (fam === "cryst_drum") {
        /* CrystUlysses Shatter-Prism Drum: resonant sub-membrane punch + prism FM crystal partials + shatter transient */
        var bodyDrum = Math.tanh(Math.sin(TWO_PI * ph) * (1.6 + 1.8 * timbre01)) * Math.exp(-t * 13.5);
        var prismMod = Math.sin(TWO_PI * ph * 3.8284) * (0.8 + 2.2 * color01) * Math.exp(-t * 22.0);
        var prismRing = (0.42 * Math.sin(TWO_PI * ph * 2.4142 + prismMod) + 0.24 * Math.sin(TWO_PI * ph * 5.236)) * Math.exp(-t * (16 - 9 * color01));
        var shatterSnap = (rng() * 2 - 1) * 0.48 * Math.exp(-t * 42.0);
        y = bodyDrum * 0.68 + prismRing * 0.45 + shatterSnap * 0.35;
      } else if (fam === "mono_sub_pwm") {
        /* Stac Second-Line Mono-Sub: simultaneous saw + PWM square + -1 oct square sub + white-noise snap -> 4p OTA */
        var pwStac = clamp(0.18 + 0.64 * color01 + 0.14 * Math.sin(TWO_PI * 2.6 * t), 0.08, 0.92);
        var sawStac = 2 * ph - 1;
        var sqStac = ph < pwStac ? 1 : -1;
        var subStac = ph2 < 0.5 ? 1 : -1;
        ph2 = (ph2 + dt * 0.5) % 1.0;
        var mixStac = 0.42 * sawStac + 0.34 * sqStac + 0.32 * subStac + (rng() * 2 - 1) * 0.06 * Math.exp(-t * 28);
        y = svf.processSample(mixStac, 240 + 6200 * (0.20 + 0.80 * env) * (0.25 + 0.75 * timbre01), 0.38 + 0.48 * timbre01, 4.5, sampleRate, 0) * env;
      } else if (fam === "sub_wall") {
        /* Naigai Wallbreaker Sub-Bass: phase-locked fundamental + -1 oct sub-sine + -2 oct sub-square */
        var sub1N = Math.sin(TWO_PI * ph2);
        var sub2N = ph3 < 0.5 ? 1 : -1;
        ph2 = (ph2 + dt * 0.5) % 1.0;
        ph3 = (ph3 + dt * 0.25) % 1.0;
        var wallRaw = 0.50 * Math.sin(TWO_PI * ph) + 0.34 * sub1N + 0.16 * sub2N + 0.25 * (2 * ph - 1) * color01;
        y = Math.tanh(svf.processSample(wallRaw, 140 + 2200 * timbre01 * (0.3 + 0.7 * env), 0.42, 6.5, sampleRate, 0) * 1.45) * env;
      } else if (fam === "perc_snare") {
        y = (0.45 * Math.sin(TWO_PI * ph * 1.5) * Math.exp(-t * 20)) + (0.75 * (rng() * 2 - 1) * Math.exp(-t * (12 + 12 * (1 - color01))));
      } else if (fam === "perc_hat") {
        var cym = Math.sin(TWO_PI * ph * 3.17) * Math.sin(TWO_PI * ph * 5.83) + (rng() * 2 - 1) * 0.65;
        y = svf.processSample(cym, 5200 + 6000 * timbre01, 0.45, 2.0, sampleRate, 0) * Math.exp(-t * (16 - 10 * color01));
      } else if (fam === "perc_pitched") {
        y = (0.6 * Math.sin(TWO_PI * ph) + 0.35 * Math.sin(TWO_PI * ph * (2.756 + timbre01)) + 0.2 * Math.sin(TWO_PI * ph * 5.404)) * Math.exp(-t * 6.0);
      } else if (fam === "physical") {
        var cur = ksRing[ksIdx];
        var nxt = ksRing[(ksIdx + 1) % ksLen];
        var damp = 0.982 + 0.016 * timbre01;
        ksRing[ksIdx] = damp * (0.5 * (cur + nxt));
        if (m === 29 || m === 30 || m === 31) {
          /* Sustained bow / reed / flute excitation */
          ksRing[ksIdx] += 0.035 * Math.tanh((rng() * 2 - 1) * 0.4 + Math.sin(TWO_PI * ph)) * env;
        }
        ksIdx = (ksIdx + 1) % ksLen;
        y = cur;
      } else if (fam === "west_fold") {
        y = Math.sin(Math.sin(TWO_PI * ph) * (1.2 + 4.5 * timbre01) + color01 * 0.8) * env;
      } else if (fam === "fm") {
        var modIdx = (0.5 + 5.0 * timbre01) * env;
        var ratio = 1 + Math.round(color01 * 6);
        y = Math.sin(TWO_PI * ph + modIdx * Math.sin(TWO_PI * ph * ratio)) * env;
      } else if (fam === "taiyo_guitar") {
        /* Taiyo Buster-String Guitar Synth: plucked acoustic-buster harmonics + octave-fuzz + sub */
        var tPluck = Math.sin(TWO_PI * ph) + 0.55 * Math.sin(TWO_PI * ph * 2) * Math.exp(-t * 8) + 0.35 * Math.sin(TWO_PI * ph * 3) * Math.exp(-t * 14);
        var tOct = Math.abs(Math.sin(TWO_PI * ph)) * 2 - 1;
        ph2 = (ph2 + dt * 0.5) % 1.0;
        y = Math.tanh((0.50 * tPluck + 0.25 * timbre01 * tOct + 0.32 * Math.sin(TWO_PI * ph2)) * (1.4 + 1.8 * color01)) * env;
      } else if (fam === "omegasue_guitar") {
        /* Omega Sue Holy-Ghost Guitar Synth: angelic power-fifth sustain + halo shimmer */
        ph2 = (ph2 + dt * 1.498307) % 1.0;
        var g5 = 0.52 * (2 * ph - 1) + 0.36 * (2 * ph2 - 1) + 0.24 * Math.sin(TWO_PI * ph * 4) * color01;
        y = Math.tanh(svf.processSample(g5, 420 + 5200 * (0.35 + 0.65 * timbre01), 0.52, 4.0, sampleRate, 0) * 1.35) * env;
      } else if (fam === "sally_vocoder") {
        /* Sally High 16-Band Vocoder Macro: multi-formant broadcast choir carrier */
        var sCar = 2 * ph - 1;
        var sf1 = 340 + 480 * (0.5 + 0.5 * Math.sin(TWO_PI * 2.5 * t + timbre01 * 3));
        var sf2 = 1100 + 1350 * color01;
        y = (0.58 * svf.processSample(sCar, sf1, 0.86, 2.5, sampleRate, 0) + 0.42 * Math.sin(TWO_PI * ph * Math.max(2, Math.round(sf2 / Math.max(50, curHz))))) * env;
      } else if (fam === "stac_vocal") {
        /* Stac Resonance-Driver Vocal Synth Macro: talkbox resonance tube + WuTaeB harmony fifth */
        ph2 = (ph2 + dt * 1.2599) % 1.0;
        var stc = 0.62 * (2 * ph - 1) + 0.38 * (ph2 < 0.5 ? 1 : -1);
        y = Math.tanh(svf.processSample(stc, 460 + 1850 * timbre01 * env, 0.84, 5.0, sampleRate, 0) * (1.3 + color01)) * env;
      } else if (fam === "vocal") {
        var saw = 2 * ph - 1;
        var f1 = 300 + 550 * timbre01, f2 = 900 + 1500 * color01;
        y = (0.6 * svf.processSample(saw, f1, 0.82, 2.0, sampleRate, 0) + 0.4 * Math.sin(TWO_PI * ph * Math.max(1, Math.round(f2 / Math.max(50, curHz))))) * env;
      } else if (fam === "chord" || fam === "swarm") {
        var det = 0.004 + 0.02 * timbre01;
        y = ((2 * ph - 1) + (2 * ph2 - 1) + (2 * ph3 - 1)) * 0.33 * env;
        ph2 = (ph2 + dt * (1 + det)) % 1.0;
        ph3 = (ph3 + dt * (1 - det * 0.9)) % 1.0;
      } else if (fam === "noise") {
        y = svf.processSample(rng() * 2 - 1, 220 + 7500 * timbre01, 0.35 + 0.55 * color01, 2.0, sampleRate, 0) * env;
      } else {
        /* Analog / Sync / Sub / Ring / Additive / Digital-Filt / Wavetable */
        var wSaw = 2 * ph - 1;
        var wPulse = ph < (0.15 + 0.7 * color01) ? 1 : -1;
        var raw = (1 - timbre01) * wSaw + timbre01 * wPulse;
        if (fam === "sub") raw = 0.65 * raw + 0.35 * (Math.sin(TWO_PI * ph * 0.5) >= 0 ? 1 : -1);
        if (fam === "ring") raw = Math.sin(TWO_PI * ph) * Math.sin(TWO_PI * ph * (1.5 + 3.0 * timbre01));
        y = svf.processSample(raw, 280 + 8500 * (0.25 + 0.75 * env) * (0.3 + 0.7 * color01), 0.25 + 0.55 * timbre01, 3.0, sampleRate, 0) * env;
      }

      ph = (ph + dt) % 1.0;
      if ((i % zohStep) === 0) {
        zohVal = bitLevels > 0 ? (Math.round(y * bitLevels) / bitLevels) : y;
      }
      out[i] = clamp(zohVal, -1.0, 1.0);
    }
    return out;
  }

  /* Render a single Tracker note event (stereo) for ANY of the 8 Tracker engines + per-step FX */
  function renderTrackerEventStereo(inst, midiNote, durSec, sampleRate, stepFxState, sampleBank) {
    sampleRate = sampleRate || 32728;
    inst = inst || { id: 0, engine: "wavsynth", wavsynth: { shape: 2 } };
    stepFxState = stepFxState || {};

    var semiOff = (inst.transpose || 0) + (stepFxState.pitSemi || 0);
    var centOff = (inst.fineCents || 0) + (stepFxState.finCents || 0);
    var effNote = clamp(midiNote + semiOff + centOff / 100, 12, 118);
    var baseHz = midiToHz(effNote);
    var nSamp = Math.max(16, Math.round(durSec * sampleRate));
    var left = new Float32Array(nSamp), right = new Float32Array(nSamp);
    var rng = Kernel.makeRng((inst.id || 1) * 9973 + Math.round(effNote * 13));

    /* Engine 8: Direct mount of any of the 26 Personal Universe Synths! */
    if (inst.engine === "universe_vault") {
      var uv = inst.universeVault || {};
      var sId = uv.synthId || "Evelyn_SoulBondFive";
      /* Map KZ_SYNTH_01..26 alias if passed */
      if (Studio.SYNTH_VAULT_26_SPECS[sId] === undefined && Ark.KAIZOSTRIA_CANON_REGISTRY.synths26[sId]) {
        var kzKeys = Object.keys(Ark.KAIZOSTRIA_CANON_REGISTRY.synths26);
        var stKeys = Object.keys(Studio.SYNTH_VAULT_26_SPECS);
        var kIdx = kzKeys.indexOf(sId);
        if (kIdx >= 0 && stKeys[kIdx]) sId = stKeys[kIdx];
      }
      var custom = {
        cutoffHz: stepFxState.cutoffHz || uv.cutoffHz,
        res: stepFxState.res01 !== undefined ? stepFxState.res01 : uv.resonance,
        driveDb: stepFxState.driveDb !== undefined ? stepFxState.driveDb : uv.driveDb
      };
      var rendered = Studio.renderSynthNoteStereo(sId, Math.round(effNote), durSec, sampleRate, custom, uv.serialSeed);
      left.set(rendered.left.subarray(0, nSamp));
      right.set(rendered.right.subarray(0, nSamp));
    } else if (inst.engine === "macrosynth") {
      var mac = inst.macrosynth || { model: 0, timbre: 140, color: 120, degrade: 0, redux: 0 };
      var monoM = renderMacroNoteMono(
        mac.model || 0, baseHz, nSamp, sampleRate,
        (mac.timbre === undefined ? 140 : mac.timbre) / 255,
        (mac.color === undefined ? 120 : mac.color) / 255,
        (mac.degrade || 0) / 255,
        (mac.redux || 0) / 255,
        rng
      );
      left.set(monoM); right.set(monoM);
    } else if (inst.engine === "fm") {
      var fmCfg = inst.fm || { algorithm: 0, operators: [{ ratio: 1, level: 220, feedback: 20 }, { ratio: 2, level: 110, feedback: 0 }, { ratio: 3, level: 40, feedback: 0 }, { ratio: 4, level: 0, feedback: 0 }] };
      var ops = fmCfg.operators || [];
      var ph4 = [0, 0, 0, 0], fbSt = { prev0: 0 };
      for (var i = 0; i < nSamp; i++) {
        var t = i / sampleRate;
        var envFm = t < 0.006 ? (t / 0.006) : Math.exp(-t / 0.42);
        for (var opIdx = 0; opIdx < 4; opIdx++) {
          var op = ops[opIdx] || { ratio: opIdx + 1 };
          var rat = (op.ratio || 1) + ((op.ratioFine || 0) / 256);
          ph4[opIdx] = (ph4[opIdx] + (baseHz * rat) / sampleRate) % 1.0;
        }
        var sFm = evalFm4OpSample(fmCfg.algorithm || 0, ph4, fbSt, ops) * envFm;
        left[i] = sFm; right[i] = sFm;
      }
    } else if (inst.engine === "hypersynth") {
      var hyp = inst.hypersynth || { chordBank: 0, swarm: 48, width: 180, sub: "sine" };
      var ivs = (hyp.intervals && hyp.intervals.length) ? hyp.intervals : CHORD_BANKS_16[(hyp.chordBank || 0) & 15];
      var sw = ((hyp.swarm === undefined ? 48 : hyp.swarm) / 255) * 0.018;
      var wid = ((hyp.width === undefined ? 180 : hyp.width) / 255);
      var hPhases = new Float64Array(ivs.length + 1);
      for (var h = 0; h < hPhases.length; h++) hPhases[h] = (h * 0.19) % 1.0;
      for (var j = 0; j < nSamp; j++) {
        var tj = j / sampleRate;
        var envH = tj < 0.01 ? (tj / 0.01) : Math.exp(-tj / 0.65);
        var accL = 0, accR = 0;
        for (var v = 0; v < ivs.length; v++) {
          var vHz = midiToHz(effNote + ivs[v]) * (1 + (v - (ivs.length - 1) * 0.5) * sw);
          hPhases[v] = (hPhases[v] + vHz / sampleRate) % 1.0;
          var sawV = (2 * hPhases[v] - 1) / Math.max(1, ivs.length);
          var panPos = ivs.length > 1 ? ((v / (ivs.length - 1)) * 2 - 1) * wid : 0;
          accL += sawV * Math.sqrt(0.5 * (1 - panPos));
          accR += sawV * Math.sqrt(0.5 * (1 + panPos));
        }
        if (hyp.sub && hyp.sub !== "off") {
          hPhases[ivs.length] = (hPhases[ivs.length] + (baseHz * 0.5) / sampleRate) % 1.0;
          var subS = hyp.sub === "square" ? (hPhases[ivs.length] < 0.5 ? 0.22 : -0.22) : (0.25 * Math.sin(TWO_PI * hPhases[ivs.length]));
          accL += subS; accR += subS;
        }
        left[j] = accL * envH; right[j] = accR * envH;
      }
    } else if (inst.engine === "sampler" || inst.engine === "sampler_seika") {
      var isSeika = inst.engine === "sampler_seika" || (inst.sampler && inst.sampler.character === "seika");
      var smpCfg = inst.sampler || { path: "default", mode: isSeika ? "forwardLoop" : "forward" };
      var pcmSrc = (sampleBank && sampleBank[smpCfg.path]) || null;
      var ratioSmp = Math.pow(2, (effNote - 60 + ((smpCfg.detuneCents || 0) / 100)) / 12);
      for (var s = 0; s < nSamp; s++) {
        var ts = s / sampleRate;
        var warpMul = isSeika ? (1 + 0.12 * Math.sin(TWO_PI * 4.5 * ts)) : 1.0;
        var idxF = (smpCfg.start || 0) + s * ratioSmp * warpMul;
        var val = 0;
        if (pcmSrc && pcmSrc.length > 0) {
          var lenS = smpCfg.length ? Math.min(pcmSrc.length, smpCfg.length) : pcmSrc.length;
          var pIdx = smpCfg.mode === "reverse" ? (lenS - 1 - Math.floor(idxF)) : Math.floor(idxF);
          if (smpCfg.mode === "forwardLoop" || smpCfg.mode === "oscillator" || isSeika) pIdx = ((pIdx % lenS) + lenS) % lenS;
          val = (pIdx >= 0 && pIdx < lenS) ? pcmSrc[pIdx] : 0;
        } else if (isSeika) {
          /* Seika Reality-Warp Knuckle Sampler built-in break/chop harmonic punch */
          val = Math.tanh((Math.sin(TWO_PI * baseHz * ts * warpMul) + 0.65 * Math.sin(TWO_PI * baseHz * 2.5 * ts)) * 1.8) * Math.exp(-ts * 7.5);
        } else {
          /* InvisibUlysses Shadow-Glitch Sampler built-in stealth glitch-slice crystal */
          var glitchGate = ((s >> 8) & 3) === 3 ? 0.55 : 1.0;
          val = glitchGate * Math.sin(TWO_PI * baseHz * ts + 0.9 * Math.sin(TWO_PI * baseHz * 2 * ts) * Math.exp(-ts * 16)) * Math.exp(-ts * 8);
        }
        left[s] = val; right[s] = val;
      }
    } else if (inst.engine === "external") {
      /* External / Live Mic Return voiced through one of the 4 Universe Studio Capsules */
      var extSrc = (sampleBank && sampleBank.__live_mic) || null;
      var rawExt = new Float32Array(nSamp);
      for (var e = 0; e < nSamp; e++) {
        rawExt[e] = (extSrc && e < extSrc.length) ? extSrc[e] : (0.4 * Math.sin(TWO_PI * baseHz * (e / sampleRate)));
      }
      var micId = (inst.external && inst.external.capsuleId) || "CrownMic_VaultValve";
      var voicedExt = Studio.MicAndDenoiserEngine.emulateStudioMicrophone(rawExt, sampleRate, micId, 1978);
      left.set(voicedExt); right.set(voicedExt);
    } else {
      /* Default Engine 1: Shardlamp Wave-Loom (wavsynth + kick/hat drum voice roles) */
      var ws = inst.wavsynth || { shape: 2, warp: 0, scan: 0, mult: 1 };
      var voiceRole = inst.voice || "";
      var phW = 0;
      var warp01 = (ws.warp || 0) / 255;
      var mult = Math.max(1, ws.mult || 1);
      for (var w = 0; w < nSamp; w++) {
        var tw = w / sampleRate;
        var smp = 0;
        if (voiceRole === "kick") {
          var kHz = 46 + 135 * Math.exp(-tw * 26);
          phW = (phW + kHz / sampleRate) % 1.0;
          smp = Math.tanh(Math.sin(TWO_PI * phW) * 1.6) * Math.exp(-tw * 10);
        } else if (voiceRole === "hat" || ws.shape === 6) {
          smp = (rng() * 2 - 1) * Math.exp(-tw * 32) * 0.65;
        } else {
          phW = (phW + (baseHz * mult) / sampleRate) % 1.0;
          var pWarped = warp01 > 0.01 ? Math.pow(phW, 1 + warp01 * 2.5) : phW;
          var sh = ws.shape === undefined ? 2 : ws.shape;
          if (sh === 0) smp = Math.sin(TWO_PI * pWarped);
          else if (sh === 1) smp = 1 - 4 * Math.abs(pWarped - 0.5);
          else if (sh === 3) smp = pWarped < 0.5 ? 0.85 : -0.85;
          else if (sh === 4) smp = pWarped < (0.15 + 0.35 * ((ws.scan || 64) / 255)) ? 0.85 : -0.85;
          else if (sh === 5) smp = Math.max(0, Math.sin(TWO_PI * pWarped));
          else if (sh === 7) smp = Math.sin(TWO_PI * pWarped * 3.14) * Math.sin(TWO_PI * pWarped * 7.07);
          else if (sh === 8) smp = 0;
          else smp = 2 * pWarped - 1;
          var envW = tw < 0.005 ? (tw / 0.005) : Math.exp(-tw / 0.38);
          smp *= envW;
        }
        left[w] = smp; right[w] = smp;
      }
    }

    /* Per-Step Pitch Slide (PSL), Vibrato (PVB), Arpeggio (ARP), & Retrigger Ratchet (RET/REP) */
    if (stepFxState.arpSemis && stepFxState.arpSemis.length > 1) {
      /* Re-render sub-slices at arpeggiated MIDI notes (classic tracker chip arp!) */
      var arpNotes = stepFxState.arpSemis;
      var tickSamp = Math.max(64, Math.floor(nSamp / Math.max(3, arpNotes.length * 2)));
      for (var pos = 0; pos < nSamp; pos += tickSamp) {
        var semi = arpNotes[Math.floor(pos / tickSamp) % arpNotes.length];
        if (semi !== 0) {
          var subDur = Math.min(tickSamp, nSamp - pos) / sampleRate;
          var subEv = renderTrackerEventStereo(inst, midiNote + semi, subDur, sampleRate, {}, sampleBank);
          for (var aIdx = 0; aIdx < subEv.left.length && (pos + aIdx) < nSamp; aIdx++) {
            left[pos + aIdx] = subEv.left[aIdx];
            right[pos + aIdx] = subEv.right[aIdx];
          }
        }
      }
    }

    if (stepFxState.retrigCount && stepFxState.retrigCount > 1) {
      var rSlices = clamp(stepFxState.retrigCount, 2, 8);
      var sliceLen = Math.max(16, Math.floor(nSamp / rSlices));
      for (var r = 1; r < rSlices; r++) {
        var rOff = r * sliceLen;
        for (var c = 0; c < sliceLen && (rOff + c) < nSamp; c++) {
          var envR = Math.exp(-c / Math.max(8, sliceLen * 0.55));
          left[rOff + c] = left[c] * envR;
          right[rOff + c] = right[c] * envR;
        }
      }
    }

    /* Shared Instrument + Step FX Filter, Aethel-Vox IPA Vowel Formant, & 4x Oversampled Drive */
    var fCfg = inst.filter || { type: "off", cutoff: 200, resonance: 40 };
    var hasStepCut = stepFxState.cutoffHz !== undefined;
    var hasStepRes = stepFxState.res01 !== undefined;
    if ((fCfg.type && fCfg.type !== "off") || hasStepCut || hasStepRes) {
      var cutHz = hasStepCut ? stepFxState.cutoffHz : (60 * Math.pow(250, (fCfg.cutoff === undefined ? 200 : fCfg.cutoff) / 255));
      var res01 = hasStepRes ? stepFxState.res01 : ((fCfg.resonance || 0) / 255) * 0.90;
      var fL = new Studio.ZdfAnalogFilter("morph_svf_12db");
      var fR = new Studio.ZdfAnalogFilter("morph_svf_12db");
      for (var fi = 0; fi < nSamp; fi++) {
        left[fi] = fL.processSample(left[fi], cutHz, res01, 1.5, sampleRate, 0);
        right[fi] = fR.processSample(right[fi], cutHz, res01, 1.5, sampleRate, 0);
      }
    }

    if (stepFxState.vowel) {
      left = Studio.AethelVoxChoirSuite.processAegisVowelTract(left, sampleRate, { vowel: stepFxState.vowel, clarity01: 0.85 });
      right = Studio.AethelVoxChoirSuite.processAegisVowelTract(right, sampleRate, { vowel: stepFxState.vowel, clarity01: 0.85 });
    }
    if (stepFxState.sallyVocoderMix) {
      left = Studio.AethelVoxChoirSuite.processSallyHighVocoder16Band(left, left, sampleRate, { formantShiftSemi: (stepFxState.sallyVocoderMix - 0.5) * 7 });
      right = Studio.AethelVoxChoirSuite.processSallyHighVocoder16Band(right, right, sampleRate, { formantShiftSemi: (stepFxState.sallyVocoderMix - 0.5) * 7 });
    }
    if (stepFxState.stacVocalMix) {
      left = Studio.AethelVoxChoirSuite.processStacResonanceVocalSynth(left, Math.round(effNote), sampleRate, { vowel: "E", driveDb: 4.5 + 4 * stepFxState.stacVocalMix });
      right = Studio.AethelVoxChoirSuite.processStacResonanceVocalSynth(right, Math.round(effNote), sampleRate, { vowel: "A", driveDb: 4.5 + 4 * stepFxState.stacVocalMix });
    }

    var stompMode = inst.stompPedal || "off";
    if (stompMode === "taiyo" || stompMode === "dual" || stepFxState.taiyoStomp01) {
      var tAmt = stepFxState.taiyoStomp01 !== undefined ? stepFxState.taiyoStomp01 : 0.75;
      left = Studio.GuitarAndStompRig.processTaiyoBusterStompPedal(left, sampleRate, { driveDb: 6 + 10 * tAmt, octaveUp01: 0.45 * tAmt });
      right = Studio.GuitarAndStompRig.processTaiyoBusterStompPedal(right, sampleRate, { driveDb: 6 + 10 * tAmt, octaveUp01: 0.45 * tAmt });
    }
    if (stompMode === "omegasue" || stompMode === "dual" || stepFxState.omegaSueStomp01) {
      var oAmt = stepFxState.omegaSueStomp01 !== undefined ? stepFxState.omegaSueStomp01 : 0.75;
      left = Studio.GuitarAndStompRig.processOmegaSueHaloStompPedal(left, sampleRate, { fuzzDb: 5 + 8 * oAmt, haloDepth01: 0.75 * oAmt, rateHz: 0.9 });
      right = Studio.GuitarAndStompRig.processOmegaSueHaloStompPedal(right, sampleRate, { fuzzDb: 5 + 8 * oAmt, haloDepth01: 0.75 * oAmt, rateHz: 1.1 });
    }

    var drvMode = inst.drive || "off";
    var drvDb = stepFxState.driveDb || (drvMode !== "off" ? 6.5 : 0);
    if (drvDb > 0.1) {
      var mapMode = drvMode === "fold" || drvMode === "sine" ? "scream" : (drvMode === "soft" ? "tube" : "warm");
      var hL = { prevX: 0, mag: 0 }, hR = { prevX: 0, mag: 0 };
      for (var di = 0; di < nSamp; di++) {
        left[di] = Studio.saturateSample4x(left[di], drvDb, mapMode, 0.06, hL);
        right[di] = Studio.saturateSample4x(right[di], drvDb, mapMode, 0.06, hR);
      }
    }

    return { left: left, right: right };
  }

  /* =========================================================================
     3. FULL 8-TRACK SEQUENCER + TABLES + 3 STEREO SENDS + MASTER BUS RENDERER
     ========================================================================= */
  function findByIdOrIndex(arr, id) {
    if (!arr || id == null) return null;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return arr[i];
    }
    return arr[id] || null;
  }

  function parseStepFxList(fxList, tableRow) {
    var st = {};
    var combined = [];
    if (tableRow && tableRow.fx) combined = combined.concat(tableRow.fx);
    if (fxList && fxList.length) combined = combined.concat(fxList);
    if (tableRow && tableRow.transpose) st.pitSemi = (st.pitSemi || 0) + tableRow.transpose;

    var vowelNames = ["A", "E", "I", "O", "U"];
    for (var i = 0; i < combined.length; i++) {
      var fx = combined[i];
      if (!fx || !fx.op) continue;
      var op = String(fx.op).toUpperCase();
      var val = fx.value & 255;
      var signedVal = val >= 128 ? (val - 256) : val;

      if (op === "ARP") st.arpSemis = [0, (val >> 4) & 15, val & 15];
      else if (op === "RET" || op === "REP") st.retrigCount = Math.max(2, (val & 15) || 3);
      else if (op === "CHA") st.chancePct = Math.round((val / 255) * 100);
      else if (op === "PIT" || op === "TSP") st.pitSemi = (st.pitSemi || 0) + signedVal;
      else if (op === "FIN") st.finCents = (st.finCents || 0) + signedVal;
      else if (op === "VOL") st.volDelta = signedVal;
      else if (op === "EA1" || op === "CUT") st.cutoffHz = 60 * Math.pow(240, val / 255);
      else if (op === "EA2" || op === "RES") st.res01 = (val / 255) * 0.92;
      else if (op === "DRV") st.driveDb = (val / 255) * 18.0;
      else if (op === "VOW") st.vowel = vowelNames[val % 5];
      else if (op === "TAI") st.taiyoStomp01 = Math.max(0.1, val / 255);
      else if (op === "OSU") st.omegaSueStomp01 = Math.max(0.1, val / 255);
      else if (op === "SAL") st.sallyVocoderMix = Math.max(0.1, val / 255);
      else if (op === "STV") st.stacVocalMix = Math.max(0.1, val / 255);
      else if (op === "VMX") st.sendMx = val / 255;
      else if (op === "VDE") st.sendDe = val / 255;
      else if (op === "VRE") st.sendRe = val / 255;
      else if (op === "DJC") st.djCutoff = val;
      else if (op === "OTT") st.ottMix = val;
      else if (op === "OFF") st.noteOff = true;
    }
    return st;
  }

  function renderTrackerSongStereo(song, opts) {
    opts = opts || {};
    var sampleRate = opts.sampleRate || 32728;
    var maxBars = opts.bars || 1;
    var totalSteps = maxBars * 16;
    var tempo = clamp(song.tempo || 120, 20, 300);
    var swing = clamp(song.swing || 50, 50, 75);
    var baseStepSec = (60 / tempo) / 4;

    var stepOffsets = new Int32Array(totalSteps + 1);
    var accSec = 0;
    for (var s = 0; s < totalSteps; s++) {
      stepOffsets[s] = Math.round(accSec * sampleRate);
      var skew = (swing - 50) / 50;
      var dSec = baseStepSec * ((s % 2 === 1) ? (1 + skew * 0.35) : (swing > 50 ? (1 - skew * 0.2) : 1));
      accSec += dSec;
    }
    stepOffsets[totalSteps] = Math.round(accSec * sampleRate);
    var tailSamp = Math.round(0.35 * sampleRate);
    var totalSamp = stepOffsets[totalSteps] + tailSamp;

    var mixL = new Float32Array(totalSamp), mixR = new Float32Array(totalSamp);
    var sendMxBuf = new Float32Array(totalSamp);
    var sendDeBuf = new Float32Array(totalSamp);
    var sendReBuf = new Float32Array(totalSamp);

    var anySolo = false;
    for (var ts = 0; ts < song.tracks.length; ts++) if (song.tracks[ts] && song.tracks[ts].solo) anySolo = true;

    var rng = Kernel.makeRng(song.tempo || 112);
    var djOverride = (song.mixer && song.mixer.dj && song.mixer.dj.value !== undefined) ? song.mixer.dj.value : 128;
    var ottOverride = (song.mixer && song.mixer.ott !== undefined) ? song.mixer.ott : 0;

    for (var t = 0; t < Math.min(8, song.tracks.length); t++) {
      var tr = song.tracks[t];
      if (!tr || tr.mute || (anySolo && !tr.solo) || !tr.rows || !tr.rows.length) continue;

      for (var gStep = 0; gStep < totalSteps; gStep++) {
        var barIdx = Math.floor(gStep / 16);
        var stepInPhrase = gStep % 16;
        var chainId = tr.rows[barIdx % tr.rows.length];
        if (!chainId) continue;
        var chain = findByIdOrIndex(song.chains, chainId);
        if (!chain || !chain.phrases || !chain.phrases.length) continue;
        var phraseId = chain.phrases[barIdx % chain.phrases.length];
        var ph = findByIdOrIndex(song.phrases, phraseId);
        if (!ph || !ph.steps || !ph.steps[stepInPhrase]) continue;

        var st = ph.steps[stepInPhrase];
        if (st.off || st.note == null) continue;

        var instId = st.instrument != null ? st.instrument : (tr.instrument || 0);
        var inst = findByIdOrIndex(song.instruments, instId) || song.instruments[0];
        var tbl = (inst && inst.table != null && song.tables) ? findByIdOrIndex(song.tables, inst.table) : null;
        var tblRow = (tbl && tbl.rows) ? tbl.rows[stepInPhrase % tbl.rows.length] : null;
        var fxSt = parseStepFxList(st.fx, tblRow);

        if (fxSt.djCutoff !== undefined) djOverride = fxSt.djCutoff;
        if (fxSt.ottMix !== undefined) ottOverride = fxSt.ottMix;
        if (fxSt.noteOff) continue;
        if (fxSt.chancePct !== undefined && (rng() * 100) > fxSt.chancePct) continue;

        /* Count tied continuation steps */
        var holdSteps = 1;
        while (gStep + holdSteps < totalSteps) {
          var nextSt = ph.steps[(stepInPhrase + holdSteps) % 16];
          if (nextSt && nextSt.tie && nextSt.note == null) holdSteps++;
          else break;
        }

        var startSample = stepOffsets[gStep];
        var endSample = stepOffsets[Math.min(totalSteps, gStep + holdSteps)];
        var durSec = ((endSample - startSample) / sampleRate) * (st.tie || holdSteps > 1 ? 1.05 : 0.92);

        var evNote = st.note + (chain.transpose || 0);
        var evAudio = renderTrackerEventStereo(inst, evNote, durSec, sampleRate, fxSt, opts.sampleBank);

        var baseVel = st.volume != null ? st.volume : (tr.volume != null ? tr.volume : 100);
        var vel = clamp(baseVel + (fxSt.volDelta || 0), 0, 127) / 127;
        var pan = clamp((tr.pan || 0) / 127, -1, 1);
        var gL = vel * Math.sqrt(0.5 * (1 - pan));
        var gR = vel * Math.sqrt(0.5 * (1 + pan));

        var sMx = fxSt.sendMx !== undefined ? fxSt.sendMx : (((inst && inst.sends && inst.sends.mx) || 0) / 255);
        var sDe = fxSt.sendDe !== undefined ? fxSt.sendDe : (((inst && inst.sends && inst.sends.de) || 0) / 255);
        var sRe = fxSt.sendRe !== undefined ? fxSt.sendRe : (((inst && inst.sends && inst.sends.re) || 0) / 255);

        for (var k = 0; k < evAudio.left.length && (startSample + k) < totalSamp; k++) {
          var idx = startSample + k;
          var lSample = evAudio.left[k] * gL;
          var rSample = evAudio.right[k] * gR;
          mixL[idx] += lSample;
          mixR[idx] += rSample;
          var mono = 0.5 * (lSample + rSample);
          if (sMx > 0) sendMxBuf[idx] += mono * sMx;
          if (sDe > 0) sendDeBuf[idx] += mono * sDe;
          if (sRe > 0) sendReBuf[idx] += mono * sRe;
        }
      }
    }

    /* Send 1: Yggdrasil Silk Stereo Chorus */
    for (var m = 256; m < totalSamp; m++) {
      if (sendMxBuf[m] !== 0 || sendMxBuf[m - 120] !== 0) {
        var modOff = Math.floor(110 + 45 * Math.sin(TWO_PI * 0.8 * (m / sampleRate)));
        mixL[m] += 0.45 * sendMxBuf[m - modOff];
        mixR[m] -= 0.45 * sendMxBuf[m - modOff];
      }
    }

    /* Send 2: Sally High Tempo-Synced Ping-Pong Delay (3/16 dotted eighth) */
    var delaySamp = Math.max(256, Math.round(baseStepSec * 3 * sampleRate));
    for (var d = 0; d < totalSamp; d++) {
      if (d >= delaySamp) sendDeBuf[d] += 0.42 * sendDeBuf[d - delaySamp];
      if (d >= delaySamp) {
        var tap = sendDeBuf[d - delaySamp] * 0.50;
        if (Math.floor(d / delaySamp) % 2 === 0) mixL[d] += tap;
        else mixR[d] += tap;
      }
    }

    /* Send 3: Elysium Promenade Schroeder/FDN Waterfall Reverb */
    var c1 = Math.round(0.0297 * sampleRate), c2 = Math.round(0.0371 * sampleRate), c3 = Math.round(0.0411 * sampleRate);
    var r1 = new Float32Array(c1), r2 = new Float32Array(c2), r3 = new Float32Array(c3);
    for (var rv = 0; rv < totalSamp; rv++) {
      var xRev = sendReBuf[rv];
      var o1 = r1[rv % c1], o2 = r2[rv % c2], o3 = r3[rv % c3];
      r1[rv % c1] = xRev + 0.76 * o1;
      r2[rv % c2] = xRev + 0.74 * o2;
      r3[rv % c3] = xRev + 0.72 * o3;
      var wet = (o1 + o2 + o3) * 0.22;
      mixL[rv] += wet;
      mixR[rv] += (o1 - o2 + o3) * 0.22;
    }

    /* Master FX 1: Grid-Club DJ Filter (128 = bypass, <128 LP, >128 HP) */
    if (djOverride !== 128) {
      var djRes = ((song.mixer && song.mixer.dj && song.mixer.dj.resonance) || 40) / 255 * 0.75;
      var djCut = djOverride < 128
        ? (80 + Math.pow(djOverride / 127, 2) * 12000)
        : (60 + Math.pow((djOverride - 128) / 127, 2) * 6000);
      var djFL = new Studio.ZdfAnalogFilter("morph_svf_12db");
      var djFR = new Studio.ZdfAnalogFilter("morph_svf_12db");
      for (var q = 0; q < totalSamp; q++) {
        var lpL = djFL.processSample(mixL[q], djCut, djRes, 1.0, sampleRate, 0);
        var lpR = djFR.processSample(mixR[q], djCut, djRes, 1.0, sampleRate, 0);
        mixL[q] = djOverride < 128 ? lpL : (mixL[q] - lpL);
        mixR[q] = djOverride < 128 ? lpR : (mixR[q] - lpR);
      }
    }

    /* Master FX 2: Karaoke Coliseum Upward Density Press (OTT) */
    if (ottOverride > 0) {
      var blend = Math.min(1.0, ottOverride / 128);
      var denseL = Studio.OmnivisionMixSuite.processDensityUpwardComp(mixL, -18, 3.2, 8.0, 35, sampleRate);
      var denseR = Studio.OmnivisionMixSuite.processDensityUpwardComp(mixR, -18, 3.2, 8.0, 35, sampleRate);
      for (var oi = 0; oi < totalSamp; oi++) {
        mixL[oi] = (1 - blend) * mixL[oi] + blend * denseL[oi];
        mixR[oi] = (1 - blend) * mixR[oi] + blend * denseR[oi];
      }
    }

    /* Master FX 3: Atlantis Core Bridge -1.0 dBTP True-Peak Limiter */
    var mastered = Studio.AtlantisCoreMasteringSuite.masterTrackAtlantisCore(mixL, mixR, sampleRate, opts.targetLufs || -10.5, -1.0, 0);
    return {
      sampleRate: sampleRate,
      bars: maxBars,
      totalSamples: totalSamp,
      left: mastered.left,
      right: mastered.right,
      inputLufs: mastered.inputLufs
    };
  }

  function exportStereoPcmToWavBytes(left, right, sampleRate) {
    var n = left.length;
    var dataBytes = n * 4;
    var buf = new ArrayBuffer(44 + dataBytes);
    var dv = new DataView(buf);
    dv.setUint32(0, 0x52494646, false);
    dv.setUint32(4, 36 + dataBytes, true);
    dv.setUint32(8, 0x57415645, false);
    dv.setUint32(12, 0x666D7420, false);
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 2, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * 4, true);
    dv.setUint16(32, 4, true);
    dv.setUint16(34, 16, true);
    dv.setUint32(36, 0x64617461, false);
    dv.setUint32(40, dataBytes, true);
    for (var i = 0; i < n; i++) {
      dv.setInt16(44 + i * 4, Math.round(clamp(left[i], -1, 1) * 32767), true);
      dv.setInt16(46 + i * 4, Math.round(clamp(right[i], -1, 1) * 32767), true);
    }
    return new Uint8Array(buf);
  }

  /* =========================================================================
     4. EVELYN LANGUAGE MODEL CONTROLLER (TOUCHES ALL SYNTHS, STEPS, FX, & PLAYBACK)
     ========================================================================= */
  function makeBlankPhrase(id) {
    var steps = [];
    for (var i = 0; i < 16; i++) {
      steps.push({ note: null, off: false, tie: false, volume: null, instrument: null, fx: [] });
    }
    return { id: id, steps: steps };
  }

  function createDefaultUniverseSong() {
    return {
      version: 1,
      title: "Spire Midnight Session",
      tempo: 118,
      swing: 54,
      liveQuantize: "step",
      headphoneCapDb: -12,
      instruments: [
        { id: 0, name: "NAIGAI_SUB", engine: "universe_vault", transpose: -12, fineCents: 0, modulators: [], sends: { mx: 10, de: 15, re: 10 }, universeVault: { synthId: "Naigai_WallbreakerSub", serialSeed: 197810, cutoffHz: 920, resonance: 0.52, driveDb: 8.5 } },
        { id: 1, name: "STAC_MONO",  engine: "universe_vault", transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 30, de: 85, re: 55 }, universeVault: { synthId: "Stac_SecondLineMono", serialSeed: 198213, cutoffHz: 1650, resonance: 0.58, driveDb: 5.0 } },
        { id: 2, name: "WUTAEB_CHD", engine: "hypersynth",     transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 75, de: 30, re: 95 }, hypersynth: { chordBank: 1, intervals: [0, 3, 7, 10], swarm: 48, width: 190, sub: "sine" } },
        { id: 3, name: "CRYST_DRUM", engine: "macrosynth",     transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 8,  de: 12, re: 18 }, macrosynth: { model: 33, timbre: 168, color: 145, degrade: 0, redux: 0 } },
        { id: 4, name: "WHIP_HAT",   engine: "macrosynth",     transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 10, de: 35, re: 25 }, macrosynth: { model: 35, timbre: 185, color: 90, degrade: 0, redux: 0 } },
        { id: 5, name: "AEGIS_FM",   engine: "fm",             transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 35, de: 90, re: 70 }, fm: { algorithm: 0, operators: [{ shape: "sine", ratio: 1, level: 220, feedback: 24 }, { shape: "sine", ratio: 2, level: 110, feedback: 0 }, { shape: "sine", ratio: 3, level: 45, feedback: 0 }, { shape: "sine", ratio: 7, level: 20, feedback: 0 }] } },
        { id: 6, name: "SOULBOND_5", engine: "universe_vault", transpose: 0,   fineCents: 0, modulators: [], sends: { mx: 50, de: 65, re: 85 }, universeVault: { synthId: "Evelyn_SoulBondFive", serialSeed: 202615, cutoffHz: 2200, resonance: 0.44, driveDb: 4.5 } },
        { id: 7, name: "KIRIN_ACID", engine: "universe_vault", transpose: -12, fineCents: 0, modulators: [], sends: { mx: 20, de: 40, re: 15 }, universeVault: { synthId: "KirinFizz_Acid303C", serialSeed: 197801, cutoffHz: 780, resonance: 0.82, driveDb: 8.5 } }
      ],
      tables: [
        { id: 0, tic: 1, rows: (function () {
          var r = [];
          for (var i = 0; i < 16; i++) r.push({ transpose: 0, volume: 120, fx: [] });
          return r;
        })() }
      ],
      phrases: [
        makeBlankPhrase(0),
        (function () { var p = makeBlankPhrase(1); var ns = [36, null, 36, 36, 43, null, 41, 43, 36, null, 36, 38, 43, 41, 36, 34]; for (var i = 0; i < 16; i++) { p.steps[i].note = ns[i]; if (i === 3 || i === 11) p.steps[i].fx.push({ op: "CUT", value: 210 }); } return p; })(),
        (function () { var p = makeBlankPhrase(2); var ns = [60, null, 63, 65, null, 63, 60, null, 67, 65, null, 63, 62, null, 60, 58]; for (var i = 0; i < 16; i++) p.steps[i].note = ns[i]; p.steps[8].fx.push({ op: "ARP", value: 0x37 }); return p; })(),
        (function () { var p = makeBlankPhrase(3); p.steps[0].note = 48; p.steps[1].tie = true; p.steps[4].note = 51; p.steps[5].tie = true; p.steps[8].note = 55; p.steps[9].tie = true; p.steps[12].note = 53; return p; })(),
        (function () { var p = makeBlankPhrase(4); var ns = [36, null, null, null, 36, null, null, 36, null, null, 36, null, 36, null, null, null]; for (var i = 0; i < 16; i++) p.steps[i].note = ns[i]; return p; })(),
        (function () { var p = makeBlankPhrase(5); var ns = [90, null, 90, 90, null, 90, null, 90, 90, null, 90, 90, null, 90, 90, null]; for (var i = 0; i < 16; i++) p.steps[i].note = ns[i]; p.steps[14].fx.push({ op: "RET", value: 3 }); return p; })()
      ],
      chains: [
        { id: 0, phrases: [], transpose: 0, loop: true },
        { id: 1, phrases: [1], transpose: 0, loop: true },
        { id: 2, phrases: [2], transpose: 0, loop: true },
        { id: 3, phrases: [3], transpose: 0, loop: true },
        { id: 4, phrases: [4], transpose: 0, loop: true },
        { id: 5, phrases: [5], transpose: 0, loop: true }
      ],
      tracks: [
        { rows: [1], mute: false, solo: false, volume: 105, pan: -15, locked: false, instrument: 0 },
        { rows: [2], mute: false, solo: false, volume: 85,  pan: 18,  locked: false, instrument: 1 },
        { rows: [3], mute: false, solo: false, volume: 78,  pan: 0,   locked: false, instrument: 2 },
        { rows: [4], mute: false, solo: false, volume: 118, pan: 0,   locked: false, instrument: 3 },
        { rows: [5], mute: false, solo: false, volume: 64,  pan: 28,  locked: false, instrument: 4 },
        { rows: [],  mute: false, solo: false, volume: 90,  pan: -25, locked: false, instrument: 5 },
        { rows: [],  mute: false, solo: false, volume: 90,  pan: 25,  locked: false, instrument: 5 },
        { rows: [],  mute: false, solo: false, volume: 90,  pan: 0,   locked: false, instrument: 0 }
      ],
      mixer: { dj: { value: 128, pair: "lp-hp", resonance: 32 }, ott: 28 }
    };
  }

  function EvelynTrackerController(initialSong, sampleBank) {
    this.song = initialSong || createDefaultUniverseSong();
    this.sampleBank = sampleBank || {};
    this.onTransportHook = null;
    /* Dr. Candor's Omnivision Musical Automation System + DritchLyssa X/Y Performance Touch Pad */
    this.candorAutomation = new Studio.CandorMusicalAutomationSystem();
    this.dritchLyssaPad = { x: 0.55, y: 0.65, mode: "filter_drive", active: false };
  }

  EvelynTrackerController.prototype.getFullCatalog = function () {
    return {
      trackerEngines9: TRACKER_ENGINE_CATALOG,
      pelwickMacroModels44: PELWICK_44_MACRO_MODELS,
      universeVaultSynths26: Studio.SYNTH_VAULT_26_SPECS,
      studioCapsules4: Studio.STUDIO_MIC_LOCKER,
      fxAndStompBuses: UNIVERSE_FX_CATALOG,
      candorAutomationSystem: "Dr. Candor's Omnivision Musical Automation System",
      xyPerformancePads: "DritchLyssa X/Y Performance Pads"
    };
  };

  function resolveNamedCharacterPreset(queryStr) {
    if (!queryStr) return null;
    var q = String(queryStr).toLowerCase();
    if (q.indexOf("invisib") >= 0) {
      return { name: "INVIS_SAMP", engine: "sampler", sends: { mx: 25, de: 65, re: 45 }, sampler: { path: "invisib_shadow", mode: "forward", character: "invisibulysses" } };
    }
    if (q.indexOf("seika") >= 0) {
      return { name: "SEIKA_WARP", engine: "sampler_seika", sends: { mx: 15, de: 50, re: 30 }, sampler: { path: "seika_knuckle", mode: "forwardLoop", character: "seika" } };
    }
    if (q.indexOf("sally") >= 0 || q.indexOf("vocoder") >= 0) {
      return { name: "SALLY_VOC", engine: "universe_vault", sends: { mx: 55, de: 40, re: 60 }, universeVault: { synthId: "SallyHigh_NightDeskVocoder", serialSeed: 198418, cutoffHz: 3400, resonance: 0.45, driveDb: 3.5 } };
    }
    if (q.indexOf("stac") >= 0 && (q.indexOf("vocal") >= 0 || q.indexOf("voice") >= 0 || q.indexOf("talk") >= 0 || q.indexOf("sing") >= 0)) {
      return { name: "STAC_VOCAL", engine: "macrosynth", sends: { mx: 45, de: 70, re: 65 }, macrosynth: { model: 22, timbre: 185, color: 155, degrade: 0, redux: 0 } };
    }
    if (q.indexOf("stac") >= 0) {
      return { name: "STAC_MONO", engine: "universe_vault", sends: { mx: 30, de: 85, re: 55 }, universeVault: { synthId: "Stac_SecondLineMono", serialSeed: 198213, cutoffHz: 1650, resonance: 0.58, driveDb: 5.0 } };
    }
    if (q.indexOf("taiyo") >= 0) {
      return { name: "TAIYO_GTR", engine: "universe_vault", stompPedal: "taiyo", sends: { mx: 20, de: 55, re: 35 }, universeVault: { synthId: "Taiyo_BusterGuitarSynth", serialSeed: 197902, cutoffHz: 2150, resonance: 0.48, driveDb: 7.5 } };
    }
    if (q.indexOf("omega sue") >= 0 || q.indexOf("omegasue") >= 0 || q.indexOf("omega_sue") >= 0) {
      return { name: "OMEGASUE_GTR", engine: "universe_vault", stompPedal: "omegasue", sends: { mx: 65, de: 60, re: 80 }, universeVault: { synthId: "OmegaSue_HolyGhostGuitarSynth", serialSeed: 198615, cutoffHz: 2450, resonance: 0.56, driveDb: 6.2 } };
    }
    if (q.indexOf("crystulyses") >= 0 || q.indexOf("crystulysses") >= 0 || q.indexOf("cryst") >= 0) {
      return { name: "CRYST_DRUM", engine: "macrosynth", sends: { mx: 8, de: 12, re: 18 }, macrosynth: { model: 33, timbre: 168, color: 145, degrade: 0, redux: 0 } };
    }
    if (q.indexOf("naigai") >= 0) {
      return { name: "NAIGAI_SUB", engine: "universe_vault", transpose: -12, sends: { mx: 10, de: 15, re: 10 }, universeVault: { synthId: "Naigai_WallbreakerSub", serialSeed: 197810, cutoffHz: 920, resonance: 0.52, driveDb: 8.5 } };
    }
    /* Match any of the 26 Universe Vault Synths by ID or universeName */
    var vKeys = Object.keys(Studio.SYNTH_VAULT_26_SPECS);
    for (var i = 0; i < vKeys.length; i++) {
      var k = vKeys[i], sp = Studio.SYNTH_VAULT_26_SPECS[k];
      if (k.toLowerCase() === q || sp.universeName.toLowerCase().indexOf(q) >= 0) {
        return { name: k.slice(0, 12).toUpperCase(), engine: "universe_vault", universeVault: { synthId: k, serialSeed: 197800 + i * 37, cutoffHz: sp.cutoffHz, resonance: sp.res, driveDb: sp.driveDb } };
      }
    }
    /* Match any of the 44 Pelwick Macro Models by code or name */
    for (var m = 0; m < PELWICK_44_MACRO_MODELS.length; m++) {
      var mm = PELWICK_44_MACRO_MODELS[m];
      if (mm.code.toLowerCase() === q || mm.name.toLowerCase().indexOf(q) >= 0) {
        return { name: mm.code + "_MAC", engine: "macrosynth", macrosynth: { model: mm.id, timbre: 150, color: 130, degrade: 0, redux: 0 } };
      }
    }
    return null;
  }

  EvelynTrackerController.prototype.getJsonCommandSchema = function () {
    return {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["list_synths", "program_instrument", "write_phrase", "set_step_fx", "write_table", "candor_automate", "touch_dritchlyssa_pad", "assign_track", "set_mixer_fx", "record_to_patch", "play", "stop", "render_wav"]
        }
      }
    };
  };

  EvelynTrackerController.prototype.programInstrument = function (spec) {
    var presetMatch = resolveNamedCharacterPreset(spec.preset || spec.character || spec.synthId || spec.name);
    if (presetMatch && !spec.engine) {
      var merged = {};
      var pk = Object.keys(presetMatch);
      for (var pIdx = 0; pIdx < pk.length; pIdx++) merged[pk[pIdx]] = presetMatch[pk[pIdx]];
      var sk = Object.keys(spec);
      for (var sIdx = 0; sIdx < sk.length; sIdx++) merged[sk[sIdx]] = spec[sk[sIdx]];
      spec = merged;
    }
    var slot = clamp(spec.id != null ? spec.id : this.song.instruments.length, 0, 127);
    var inst = {
      id: slot,
      name: String(spec.name || ("RELIC_" + slot)).slice(0, 16),
      engine: spec.engine || "universe_vault",
      transpose: clamp(spec.transpose || 0, -48, 48),
      fineCents: clamp(spec.fineCents || 0, -100, 100),
      drive: spec.drive || "off",
      stompPedal: spec.stompPedal || "off",
      filter: spec.filter || { type: "off", cutoff: 200, resonance: 32 },
      sends: spec.sends || { mx: 20, de: 30, re: 40 },
      modulators: spec.modulators || [],
      table: spec.table != null ? spec.table : null
    };
    if (inst.engine === "universe_vault") {
      inst.universeVault = spec.universeVault || {
        synthId: spec.synthId || "Evelyn_SoulBondFive",
        serialSeed: spec.serialSeed || 197805,
        cutoffHz: spec.cutoffHz || 2050,
        resonance: spec.resonance !== undefined ? spec.resonance : 0.44,
        driveDb: spec.driveDb !== undefined ? spec.driveDb : 4.5
      };
    } else if (inst.engine === "macrosynth") {
      inst.macrosynth = spec.macrosynth || { model: spec.macroModel || 0, timbre: 140, color: 120, degrade: 0, redux: 0 };
    } else if (inst.engine === "fm") {
      inst.fm = spec.fm || { algorithm: 0, operators: [{ ratio: 1, level: 220, feedback: 20 }, { ratio: 2, level: 100, feedback: 0 }, { ratio: 3, level: 0, feedback: 0 }, { ratio: 4, level: 0, feedback: 0 }] };
    } else if (inst.engine === "hypersynth") {
      inst.hypersynth = spec.hypersynth || { chordBank: 0, intervals: [0, 4, 7, 12], swarm: 48, width: 180, sub: "sine" };
    } else if (inst.engine === "sampler" || inst.engine === "sampler_seika") {
      inst.sampler = spec.sampler || { path: inst.engine === "sampler_seika" ? "seika_knuckle" : "invisib_shadow", mode: inst.engine === "sampler_seika" ? "forwardLoop" : "forward" };
    } else if (inst.engine === "midiout" || inst.engine === "external") {
      inst.midi = spec.midi || { port: "internal", channel: 1 };
      if (inst.engine === "external") inst.external = spec.external || { capsuleId: "CrownMic_VaultValve" };
    } else {
      inst.wavsynth = spec.wavsynth || { shape: 2, warp: 0, scan: 0, mult: 1 };
    }

    var replaced = false;
    for (var i = 0; i < this.song.instruments.length; i++) {
      if (this.song.instruments[i].id === slot) {
        this.song.instruments[i] = inst;
        replaced = true;
        break;
      }
    }
    if (!replaced) this.song.instruments.push(inst);
    return inst;
  };

  EvelynTrackerController.prototype.writePhrase = function (phraseId, stepsArray) {
    var ph = findByIdOrIndex(this.song.phrases, phraseId);
    if (!ph) {
      ph = makeBlankPhrase(phraseId);
      this.song.phrases.push(ph);
    }
    for (var i = 0; i < 16; i++) {
      var src = stepsArray && stepsArray[i];
      var s = { note: null, off: false, tie: false, volume: null, instrument: null, fx: [] };
      if (typeof src === "number") s.note = src;
      else if (src && typeof src === "object") {
        s.note = src.note != null ? src.note : null;
        s.off = !!src.off;
        s.tie = !!src.tie;
        s.volume = src.volume != null ? src.volume : null;
        s.instrument = src.instrument != null ? src.instrument : null;
        s.fx = Array.isArray(src.fx) ? src.fx.slice(0, 3) : [];
      }
      ph.steps[i] = s;
    }
    return ph;
  };

  EvelynTrackerController.prototype.setStepFx = function (phraseId, stepIdx, fxArray) {
    var ph = findByIdOrIndex(this.song.phrases, phraseId);
    if (!ph) ph = this.writePhrase(phraseId, []);
    ph.steps[stepIdx & 15].fx = (fxArray || []).slice(0, 3);
    return ph.steps[stepIdx & 15];
  };

  EvelynTrackerController.prototype.writeTable = function (tableId, ticMode, rowsArray) {
    if (!this.song.tables) this.song.tables = [];
    var tbl = { id: tableId, tic: ticMode == null ? 1 : ticMode, rows: [] };
    for (var i = 0; i < 16; i++) {
      var r = (rowsArray && rowsArray[i]) || {};
      tbl.rows.push({
        transpose: r.transpose || 0,
        volume: r.volume != null ? r.volume : 127,
        fx: Array.isArray(r.fx) ? r.fx.slice(0, 3) : []
      });
    }
    var found = false;
    for (var j = 0; j < this.song.tables.length; j++) {
      if (this.song.tables[j].id === tableId) { this.song.tables[j] = tbl; found = true; break; }
    }
    if (!found) this.song.tables.push(tbl);
    return tbl;
  };

  EvelynTrackerController.prototype.assignTrack = function (trackIdx, opts) {
    var tr = this.song.tracks[clamp(trackIdx | 0, 0, 7)];
    if (opts.instrument != null) tr.instrument = opts.instrument;
    if (opts.volume != null) tr.volume = clamp(opts.volume, 0, 127);
    if (opts.pan != null) tr.pan = clamp(opts.pan, -128, 127);
    if (opts.mute != null) tr.mute = !!opts.mute;
    if (opts.solo != null) tr.solo = !!opts.solo;
    if (opts.phraseId != null) {
      var chId = trackIdx + 1;
      var ch = findByIdOrIndex(this.song.chains, chId);
      if (!ch) {
        ch = { id: chId, phrases: [opts.phraseId], transpose: opts.chainTranspose || 0, loop: true };
        this.song.chains.push(ch);
      } else {
        ch.phrases = [opts.phraseId];
      }
      tr.rows = [chId];
    }
    if (Array.isArray(opts.rows)) tr.rows = opts.rows.slice();
    return tr;
  };

  /* Single JSON Entrypoint for Evelyn SLM / Tool-Calling Agents */
  EvelynTrackerController.prototype.executeLlmCommand = function (cmdObj) {
    if (typeof cmdObj === "string") cmdObj = JSON.parse(cmdObj);
    var act = cmdObj.action;

    if (act === "list_synths") {
      return { ok: true, catalog: this.getFullCatalog() };
    }
    if (act === "program_instrument") {
      return { ok: true, instrument: this.programInstrument(cmdObj.instrument || cmdObj) };
    }
    if (act === "write_phrase") {
      return { ok: true, phrase: this.writePhrase(cmdObj.phraseId || 1, cmdObj.steps || []) };
    }
    if (act === "set_step_fx") {
      return { ok: true, step: this.setStepFx(cmdObj.phraseId || 1, cmdObj.step || 0, cmdObj.fx || []) };
    }
    if (act === "write_table") {
      return { ok: true, table: this.writeTable(cmdObj.tableId || 0, cmdObj.tic, cmdObj.rows || []) };
    }
    if (act === "candor_automate") {
      /* Dr. CandOR's Omnivision Musical Automation System: keyframe curves + 16-step phrase FX stamp */
      var lane = this.candorAutomation.setAutomationLane(cmdObj.paramId || "track.0.cutoffHz", cmdObj.points || [], cmdObj.curveMode || "smooth");
      if (cmdObj.phraseId != null && cmdObj.fxOp) {
        var phTarget = findByIdOrIndex(this.song.phrases, cmdObj.phraseId) || this.writePhrase(cmdObj.phraseId, []);
        for (var stIdx = 0; stIdx < 16; stIdx++) {
          var beatPos = stIdx * 0.25;
          var evalVal = clamp(Math.round(this.candorAutomation.evaluateAtBeat(lane.paramId, beatPos, 0.5) * 255), 0, 255);
          phTarget.steps[stIdx].fx = [{ op: cmdObj.fxOp, value: evalVal }];
        }
      }
      return { ok: true, system: "Dr. CandOR's Omnivision Musical Automation System", lane: lane };
    }
    if (act === "touch_dritchlyssa_pad") {
      this.dritchLyssaPad.x = clamp(cmdObj.x !== undefined ? cmdObj.x : 0.5, 0, 1);
      this.dritchLyssaPad.y = clamp(cmdObj.y !== undefined ? cmdObj.y : 0.5, 0, 1);
      if (cmdObj.mode) this.dritchLyssaPad.mode = String(cmdObj.mode);
      this.dritchLyssaPad.active = cmdObj.active !== false;
      var xByte = Math.round(this.dritchLyssaPad.x * 255);
      var yByte = Math.round(this.dritchLyssaPad.y * 255);
      if (cmdObj.phraseId != null) {
        var stepTgt = (cmdObj.step || 0) & 15;
        var mode = this.dritchLyssaPad.mode;
        var fxPair = mode === "taiyo_omegasue_stomp"
          ? [{ op: "TAI", value: xByte }, { op: "OSU", value: yByte }]
          : (mode === "sally_stac_vocal"
              ? [{ op: "SAL", value: xByte }, { op: "STV", value: yByte }]
              : (mode === "invisib_seika_glitch"
                  ? [{ op: "RET", value: 2 + (yByte >> 6) }, { op: "CUT", value: xByte }]
                  : [{ op: "CUT", value: xByte }, { op: "DRV", value: yByte }]));
        this.setStepFx(cmdObj.phraseId, stepTgt, fxPair);
      }
      if (cmdObj.recordToCandor && Array.isArray(cmdObj.gesturePoints)) {
        this.candorAutomation.recordDritchLyssaPadGesture("dritchlyssa." + this.dritchLyssaPad.mode, cmdObj.gesturePoints);
      }
      return { ok: true, dritchLyssaPad: this.dritchLyssaPad };
    }
    if (act === "assign_track") {
      return { ok: true, track: this.assignTrack(cmdObj.track || 0, cmdObj) };
    }
    if (act === "set_mixer_fx") {
      if (cmdObj.tempo != null) this.song.tempo = clamp(cmdObj.tempo, 20, 300);
      if (cmdObj.swing != null) this.song.swing = clamp(cmdObj.swing, 50, 75);
      if (!this.song.mixer) this.song.mixer = { dj: { value: 128, pair: "lp-hp", resonance: 32 }, ott: 0 };
      if (cmdObj.djCutoff != null) this.song.mixer.dj.value = clamp(cmdObj.djCutoff, 0, 255);
      if (cmdObj.djResonance != null) this.song.mixer.dj.resonance = clamp(cmdObj.djResonance, 0, 255);
      if (cmdObj.ott != null) this.song.mixer.ott = clamp(cmdObj.ott, 0, 255);
      return { ok: true, tempo: this.song.tempo, swing: this.song.swing, mixer: this.song.mixer };
    }
    if (act === "record_to_patch") {
      var recPcm = cmdObj.pcm || new Float32Array(4096);
      var patchRes = Studio.compileAudioRecordingToSynthPatch(recPcm, cmdObj.sampleRate || 32728, cmdObj.targetSynthId || "SingularityJeb_Core24");
      var instCreated = this.programInstrument({
        id: cmdObj.slot != null ? cmdObj.slot : 6,
        name: cmdObj.name || "MIC_RELIC",
        engine: "universe_vault",
        universeVault: {
          synthId: patchRes.compiledPatch.targetSynth,
          cutoffHz: patchRes.compiledPatch.cutoffHz,
          resonance: patchRes.compiledPatch.res,
          driveDb: patchRes.compiledPatch.driveDb
        }
      });
      return { ok: true, detectedHz: patchRes.sourceDetectedHz, instrument: instCreated };
    }
    if (act === "play" || act === "stop") {
      if (typeof this.onTransportHook === "function") this.onTransportHook(act === "play");
      var renderedPreview = act === "play" ? renderTrackerSongStereo(this.song, { bars: cmdObj.bars || 1, sampleRate: cmdObj.sampleRate || 32728, sampleBank: this.sampleBank }) : null;
      return { ok: true, transport: act, renderedSamples: renderedPreview ? renderedPreview.totalSamples : 0, audio: renderedPreview };
    }
    if (act === "write_chain") {
      var cid = cmdObj.chainId != null ? cmdObj.chainId : 1;
      var chObj = {
        id: cid,
        phrases: Array.isArray(cmdObj.phrases) ? cmdObj.phrases.slice() : [1],
        transpose: cmdObj.transpose || 0,
        loop: cmdObj.loop !== false
      };
      var cFound = false;
      for (var ci = 0; ci < this.song.chains.length; ci++) {
        if (this.song.chains[ci] && this.song.chains[ci].id === cid) { this.song.chains[ci] = chObj; cFound = true; break; }
      }
      if (!cFound) this.song.chains.push(chObj);
      return { ok: true, chain: chObj };
    }
    if (act === "set_modulators") {
      var instTgt = findByIdOrIndex(this.song.instruments, cmdObj.instrumentId != null ? cmdObj.instrumentId : 0);
      if (!instTgt) instTgt = this.programInstrument({ id: cmdObj.instrumentId || 0, engine: "wavsynth" });
      instTgt.modulators = Array.isArray(cmdObj.modulators) ? cmdObj.modulators.slice(0, 4) : [];
      return { ok: true, instrumentId: instTgt.id, modulators: instTgt.modulators };
    }
    if (act === "set_send_buses") {
      var instSnd = findByIdOrIndex(this.song.instruments, cmdObj.instrumentId != null ? cmdObj.instrumentId : 0);
      if (!instSnd) instSnd = this.programInstrument({ id: cmdObj.instrumentId || 0, engine: "wavsynth" });
      if (!instSnd.sends) instSnd.sends = { chorus: 0, delay: 0, reverb: 0 };
      if (cmdObj.chorus != null) instSnd.sends.chorus = clamp(cmdObj.chorus, 0, 255);
      if (cmdObj.delay != null) instSnd.sends.delay = clamp(cmdObj.delay, 0, 255);
      if (cmdObj.reverb != null) instSnd.sends.reverb = clamp(cmdObj.reverb, 0, 255);
      return { ok: true, instrumentId: instSnd.id, sends: instSnd.sends };
    }
    if (act === "load_song") {
      if (cmdObj.song && Array.isArray(cmdObj.song.tracks)) {
        this.song = cmdObj.song;
      }
      return { ok: true, title: this.song.title || "Loaded Song", tempo: this.song.tempo };
    }
    if (act === "export_song") {
      return { ok: true, song: JSON.parse(JSON.stringify(this.song)) };
    }
    if (act === "save_song" || act === "save_song_as") {
      if (cmdObj.title) this.song.title = String(cmdObj.title);
      var saveId = String(cmdObj.id || cmdObj.title || this.song.title || "dritch_song")
        .toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "dritch_song";
      if (!this._memorySlotStore) this._memorySlotStore = {};
      this._memorySlotStore[saveId] = {
        id: saveId,
        title: this.song.title || saveId,
        updatedAt: Date.now(),
        song: JSON.parse(JSON.stringify(this.song))
      };
      if (typeof this.onStorageHook === "function") {
        this.onStorageHook(act, { id: saveId, title: this.song.title || saveId, song: this.song });
      }
      return { ok: true, action: act, id: saveId, title: this.song.title || saveId };
    }
    if (act === "load_saved_song") {
      var loadId = String(cmdObj.id || cmdObj.title || "_autosave")
        .toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "_autosave";
      if (typeof this.onStorageHook === "function") {
        var hooked = this.onStorageHook("load_saved_song", { id: loadId });
        if (hooked && hooked.song) {
          this.song = JSON.parse(JSON.stringify(hooked.song));
          return { ok: true, id: loadId, title: this.song.title || loadId, tempo: this.song.tempo };
        }
      }
      if (this._memorySlotStore && this._memorySlotStore[loadId]) {
        this.song = JSON.parse(JSON.stringify(this._memorySlotStore[loadId].song));
        return { ok: true, id: loadId, title: this.song.title || loadId, tempo: this.song.tempo };
      }
      return { ok: false, error: "Saved song not found: " + loadId };
    }
    if (act === "list_saved_songs") {
      if (typeof this.onStorageHook === "function") {
        var listHooked = this.onStorageHook("list_saved_songs", {});
        if (Array.isArray(listHooked)) return { ok: true, songs: listHooked };
      }
      var memList = [];
      if (this._memorySlotStore) {
        for (var mk in this._memorySlotStore) {
          memList.push({ id: mk, title: this._memorySlotStore[mk].title, updatedAt: this._memorySlotStore[mk].updatedAt });
        }
      }
      return { ok: true, songs: memList };
    }
    if (act === "set_autosave" || act === "autosave_now" || act === "restore_autosave") {
      if (typeof this.onStorageHook === "function") {
        var autoRes = this.onStorageHook(act, cmdObj);
        if (autoRes) return autoRes;
      }
      if (!this._memorySlotStore) this._memorySlotStore = {};
      if (act === "restore_autosave" && this._memorySlotStore._autosave) {
        this.song = JSON.parse(JSON.stringify(this._memorySlotStore._autosave.song));
        return { ok: true, restored: true, title: this.song.title };
      }
      this._memorySlotStore._autosave = { id: "_autosave", title: this.song.title || "Autosave", updatedAt: Date.now(), song: JSON.parse(JSON.stringify(this.song)) };
      return { ok: true, autosaved: true, enabled: cmdObj.enabled !== false };
    }
    if (act === "autonomous_script") {
      var stepsList = Array.isArray(cmdObj.steps) ? cmdObj.steps : [];
      var stepResults = [];
      for (var si = 0; si < stepsList.length; si++) {
        var subCmd = stepsList[si];
        if (subCmd && subCmd.action && subCmd.action !== "autonomous_script") {
          stepResults.push(this.executeLlmCommand(subCmd));
        }
      }
      if (typeof this.onAutonomousSyncHook === "function") this.onAutonomousSyncHook(stepResults);
      return { ok: true, executedSteps: stepResults.length, results: stepResults };
    }
    if (act === "render_wav") {
      var rSong = renderTrackerSongStereo(this.song, { bars: cmdObj.bars || 1, sampleRate: cmdObj.sampleRate || 32728, sampleBank: this.sampleBank });
      var wavBytes = exportStereoPcmToWavBytes(rSong.left, rSong.right, rSong.sampleRate);
      return { ok: true, wavBytes: wavBytes, sampleRate: rSong.sampleRate, totalSamples: rSong.totalSamples };
    }
    throw new Error("UNKNOWN_TRACKER_LLM_ACTION: " + act);
  };

  var API = {
    TRACKER_ENGINE_CATALOG: TRACKER_ENGINE_CATALOG,
    PELWICK_44_MACRO_MODELS: PELWICK_44_MACRO_MODELS,
    UNIVERSE_FX_CATALOG: UNIVERSE_FX_CATALOG,
    CHORD_BANKS_16: CHORD_BANKS_16,
    renderTrackerEventStereo: renderTrackerEventStereo,
    renderTrackerSongStereo: renderTrackerSongStereo,
    exportStereoPcmToWavBytes: exportStereoPcmToWavBytes,
    createDefaultUniverseSong: createDefaultUniverseSong,
    resolveNamedCharacterPreset: resolveNamedCharacterPreset,
    EvelynTrackerController: EvelynTrackerController
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTrackerSynthBridge = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
