/* Sovereign Clamshell Tracker desktop player + Evelyn ROY3 Synth/FX/Playback Bridge.
   Song shape follows schemas/song_ir.schema.json & schemas/patch_ir.schema.json.
   Mounts all 8 Tracker Engines, all 44 Pelwick Clockwork Macro Models (including
   CrystUlysses Shatter-Prism Drum, Stac Second-Line Mono-Sub, & Naigai Wallbreaker Sub-Bass),
   all 26 Atlantis & Neo Kaizostria Vault Synths, per-step FX, 16-row Tables, stereo Send Buses,
   and window.EvelynTrackerAPI so Evelyn ROY3 can touch, program, sequence, and render every synth. */
(function () {
  "use strict";

  var Bridge = window.EvelynTrackerSynthBridge || null;
  var Studio = window.EvelynAnalogDspStudio || null;

  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  var VIEWS = ["phrase", "song", "synth", "dritchlyssa", "scope", "highway", "keys", "mix"];

  function midiToFreq(n) {
    return 440 * Math.pow(2, (n - 69) / 12);
  }
  if (Math.abs(midiToFreq(69) - 440) > 0.001) throw new Error("A4");

  function noteName(n) {
    if (n == null) return "·";
    return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
  }

  function emptyStep() {
    return { note: null, off: false, tie: false, volume: null, instrument: null, fx: [] };
  }

  var controller = Bridge ? new Bridge.EvelynTrackerController(Bridge.createDefaultUniverseSong()) : null;
  var song = controller ? controller.song : null;

  var ui = {
    track: 0,
    step: 0,
    armed: 48,
    top: "phrase",
    bottom: "synth",
    playing: false,
    rec: false,
    status: "Ready.",
    pad: { x: 0.55, y: 0.75, down: false },
    scope: new Uint8Array(256)
  };
  var playStep = 0;
  var undo = [];
  var DRITCH_SONGS_LS_KEY = "evelyn_dritch_tracker_songs_v1";
  var DRITCH_AUTOSAVE_LS_KEY = "evelyn_dritch_tracker_autosave_v1";
  var currentSongId = "atlantis_overture";
  var autosaveEnabled = true;
  var autosaveTimer = 0;

  function dritchBridgeBase() {
    return (typeof window !== "undefined" && window.location && /^https?:/i.test(window.location.protocol))
      ? window.location.origin
      : "http://127.0.0.1:8787";
  }

  function slugifySongId(s) {
    return String(s || "dritch_song").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "dritch_song";
  }

  function readLocalSongsMap() {
    try { return JSON.parse(localStorage.getItem(DRITCH_SONGS_LS_KEY) || "{}") || {}; } catch (_e) { return {}; }
  }

  function writeLocalSongsMap(mapObj) {
    try { localStorage.setItem(DRITCH_SONGS_LS_KEY, JSON.stringify(mapObj)); } catch (_e) {}
  }

  function setAutosaveBadge(txt) {
    var el = document.getElementById("autosaveBadge");
    if (el) el.textContent = txt;
  }

  function performAutosaveNow() {
    if (!autosaveEnabled || !song) return { ok: false, enabled: false };
    var snapObj = { id: "_autosave", title: (song.title || "Untitled") + " (Autosave)", updatedAt: Date.now(), song: JSON.parse(JSON.stringify(song)) };
    try { localStorage.setItem(DRITCH_AUTOSAVE_LS_KEY, JSON.stringify(snapObj)); } catch (_eAs) {}
    var xhr = new XMLHttpRequest();
    xhr.open("POST", dritchBridgeBase() + "/api/dritch-tracker/save", true);
    xhr.setRequestHeader("Content-Type", "application/json");
    try { xhr.send(JSON.stringify({ id: "_autosave", title: song.title || "Autosave", isAutosave: true, song: song })); } catch (_eN) {}
    var d = new Date();
    var hh = ("0" + d.getHours()).slice(-2), mm = ("0" + d.getMinutes()).slice(-2), ss = ("0" + d.getSeconds()).slice(-2);
    setAutosaveBadge("Autosaved " + hh + ":" + mm + ":" + ss);
    return { ok: true, id: "_autosave", updatedAt: snapObj.updatedAt };
  }

  function scheduleAutosave() {
    if (!autosaveEnabled) return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(performAutosaveNow, 1200);
  }

  function refreshSongLibraryDropdown() {
    var sel = document.getElementById("dritchSongSelect");
    if (!sel) return;
    var localMap = readLocalSongsMap();
    var autoRaw = null;
    try { autoRaw = JSON.parse(localStorage.getItem(DRITCH_AUTOSAVE_LS_KEY) || "null"); } catch (_eA) {}

    function renderOptions(serverList) {
      var merged = {};
      merged[currentSongId] = { id: currentSongId, title: (song && song.title) || "Current Song" };
      for (var k in localMap) merged[k] = { id: k, title: localMap[k].title || k };
      if (Array.isArray(serverList)) {
        for (var i = 0; i < serverList.length; i++) {
          var s = serverList[i];
          if (s && s.id && s.id !== "_autosave") merged[s.id] = { id: s.id, title: s.title || s.id };
        }
      }
      sel.innerHTML = "";
      if (autoRaw && autoRaw.song) {
        var oa = document.createElement("option");
        oa.value = "_autosave";
        oa.textContent = "[Autosave] " + (autoRaw.song.title || "Last Session");
        if (currentSongId === "_autosave") oa.selected = true;
        sel.appendChild(oa);
      }
      for (var id in merged) {
        if (id === "_autosave") continue;
        var o = document.createElement("option");
        o.value = id;
        o.textContent = merged[id].title;
        if (id === currentSongId) o.selected = true;
        sel.appendChild(o);
      }
    }

    renderOptions([]);
    var xhr = new XMLHttpRequest();
    xhr.open("GET", dritchBridgeBase() + "/api/dritch-tracker/list", true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
        try {
          var res = JSON.parse(xhr.responseText);
          if (res && Array.isArray(res.songs)) renderOptions(res.songs);
        } catch (_eP) {}
      }
    };
    try { xhr.send(); } catch (_eX) {}
  }

  function saveSongToLibrary(opts) {
    opts = opts || {};
    var asNew = !!opts.saveAs;
    var title = opts.title || (song && song.title) || "Atlantis Overture";
    var id = opts.id ? slugifySongId(opts.id) : currentSongId;
    if (asNew && !opts.title && typeof window !== "undefined" && typeof window.prompt === "function") {
      var asked = window.prompt("Save As song title:", title + " Remix");
      if (!asked) return { ok: false, cancelled: true };
      title = asked.replace(/^\s+|\s+$/g, "") || title;
      id = slugifySongId(title);
    } else if (opts.title) {
      id = opts.id ? slugifySongId(opts.id) : slugifySongId(title);
    }
    song.title = title;
    currentSongId = id;
    var map = readLocalSongsMap();
    map[id] = { id: id, title: title, updatedAt: Date.now(), song: JSON.parse(JSON.stringify(song)) };
    writeLocalSongsMap(map);
    refreshSongLibraryDropdown();

    var xhr = new XMLHttpRequest();
    xhr.open("POST", dritchBridgeBase() + "/api/dritch-tracker/save", true);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
        say("Saved '" + title + "' (" + id + ") to Dritch library & disk.");
      }
    };
    try { xhr.send(JSON.stringify({ id: id, title: title, isAutosave: false, song: song })); } catch (_eS) {}
    say("Saved '" + title + "' (" + id + ").");
    return { ok: true, id: id, title: title };
  }

  function loadSongFromLibrary(targetId, cb) {
    var id = slugifySongId(targetId || (document.getElementById("dritchSongSelect") && document.getElementById("dritchSongSelect").value) || "_autosave");
    if (id === "_autosave") {
      try {
        var autoObj = JSON.parse(localStorage.getItem(DRITCH_AUTOSAVE_LS_KEY) || "null");
        if (autoObj && autoObj.song) {
          song = JSON.parse(JSON.stringify(autoObj.song));
          controller.song = song;
          syncSynthSelectToTrack();
          say("Restored Autosave: " + (song.title || "Untitled"));
          if (cb) cb(null, { ok: true, id: "_autosave", song: song });
          return { ok: true, id: "_autosave", title: song.title };
        }
      } catch (_eRa) {}
    }
    var map = readLocalSongsMap();
    if (map[id] && map[id].song) {
      song = JSON.parse(JSON.stringify(map[id].song));
      controller.song = song;
      currentSongId = id;
      syncSynthSelectToTrack();
      refreshSongLibraryDropdown();
      say("Loaded '" + (song.title || id) + "'.");
      if (cb) cb(null, { ok: true, id: id, song: song });
      return { ok: true, id: id, title: song.title };
    }
    var xhr = new XMLHttpRequest();
    xhr.open("GET", dritchBridgeBase() + "/api/dritch-tracker/load?id=" + encodeURIComponent(id), true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var d = JSON.parse(xhr.responseText);
          if (d && d.ok && d.song) {
            song = d.song;
            controller.song = song;
            currentSongId = d.id || id;
            syncSynthSelectToTrack();
            refreshSongLibraryDropdown();
            say("Loaded '" + (song.title || id) + "' from disk.");
            if (cb) cb(null, d);
            return;
          }
        } catch (_eLd) {}
      }
      say("Song '" + id + "' not found.");
      if (cb) cb(new Error("Song not found: " + id));
    };
    try { xhr.send(); } catch (_eLx) {}
    return { ok: true, pendingDiskLoad: true, id: id };
  }

  function snapshot() {
    undo.push(JSON.stringify(song));
    if (undo.length > 12) undo.shift();
    scheduleAutosave();
  }

  function phraseById(id) {
    var i;
    for (i = 0; i < song.phrases.length; i++) {
      if (song.phrases[i].id === id || (song.phrases[i].id == null && i === id)) return song.phrases[i];
    }
    return song.phrases[id] || null;
  }

  function chainById(id) {
    if (!id) return null;
    for (var i = 0; i < song.chains.length; i++) {
      if (song.chains[i] && song.chains[i].id === id) return song.chains[i];
    }
    return song.chains[id] || null;
  }

  function currentPhrase(trackIndex) {
    var tr = song.tracks[trackIndex];
    if (!tr) return null;
    if (!tr.rows || !tr.rows.length) {
      /* Auto-allocate phrase + chain when user or Evelyn edits an empty track */
      var newPid = song.phrases.length;
      var blankSteps = [];
      for (var s = 0; s < 16; s++) blankSteps.push(emptyStep());
      song.phrases.push({ id: newPid, steps: blankSteps });
      var newCid = song.chains.length;
      song.chains.push({ id: newCid, phrases: [newPid], transpose: 0, loop: true });
      tr.rows = [newCid];
    }
    var chain = chainById(tr.rows[0] || 0);
    if (!chain || !chain.phrases.length) return null;
    return phraseById(chain.phrases[0]);
  }

  function trackInstrument(trackIndex, step) {
    var ph = currentPhrase(trackIndex);
    var tr = song.tracks[trackIndex];
    var instId = tr.instrument != null ? tr.instrument : 0;
    if (ph && step != null && ph.steps[step] && ph.steps[step].instrument != null) instId = ph.steps[step].instrument;
    for (var i = 0; i < song.instruments.length; i++) {
      if (song.instruments[i].id === instId) return song.instruments[i];
    }
    return song.instruments[0];
  }

  function describeInstrument(inst) {
    if (!inst) return "NONE";
    if (inst.engine === "universe_vault" && inst.universeVault && Studio && Studio.SYNTH_VAULT_26_SPECS[inst.universeVault.synthId]) {
      return Studio.SYNTH_VAULT_26_SPECS[inst.universeVault.synthId].universeName;
    }
    if (inst.engine === "macrosynth" && inst.macrosynth && Bridge) {
      var m = Bridge.PELWICK_44_MACRO_MODELS[inst.macrosynth.model || 0];
      return m ? m.name : "Pelwick Macro";
    }
    if (Bridge && Bridge.TRACKER_ENGINE_CATALOG[inst.engine]) {
      return Bridge.TRACKER_ENGINE_CATALOG[inst.engine].universeName;
    }
    return inst.engine;
  }

  /* ---------- WebAudio Real-Time Sample-Accurate Synth + Send FX Graph ---------- */
  var actx = null;
  var master = null;
  var djFilter = null;
  var analyser = null;
  var delayNode = null;
  var delayFb = null;
  var chorusDelay = null;
  var reverbConv = null;
  var voices = [null, null, null, null, null, null, null, null];
  var nextTime = 0;
  var timer = 0;

  function ensureAudio() {
    if (actx) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    actx = new AC();
    master = actx.createGain();
    master.gain.value = 0.34;

    djFilter = actx.createBiquadFilter();
    djFilter.type = "lowpass";
    djFilter.frequency.value = 18500;
    djFilter.Q.value = 0.6;

    analyser = actx.createAnalyser();
    analyser.fftSize = 512;

    /* Sally High Ping-Pong Delay Bus */
    delayNode = actx.createDelay(2.0);
    delayNode.delayTime.value = (60 / (song.tempo || 118)) * 0.75;
    delayFb = actx.createGain();
    delayFb.gain.value = 0.36;
    delayNode.connect(delayFb);
    delayFb.connect(delayNode);
    delayNode.connect(djFilter);

    /* Yggdrasil Silk Modulated Chorus Bus */
    chorusDelay = actx.createDelay(0.1);
    chorusDelay.delayTime.value = 0.016;
    var lfo = actx.createOscillator();
    var lfoGain = actx.createGain();
    lfo.frequency.value = 0.85;
    lfoGain.gain.value = 0.004;
    lfo.connect(lfoGain);
    lfoGain.connect(chorusDelay.delayTime);
    lfo.start();
    chorusDelay.connect(djFilter);

    /* Elysium Promenade Stereo Reverb Impulse */
    reverbConv = actx.createConvolver();
    var revLen = Math.floor(actx.sampleRate * 1.35);
    var revBuf = actx.createBuffer(2, revLen, actx.sampleRate);
    for (var ch = 0; ch < 2; ch++) {
      var rd = revBuf.getChannelData(ch);
      for (var i = 0; i < revLen; i++) {
        rd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / revLen, 2.6) * 0.38;
      }
    }
    reverbConv.buffer = revBuf;
    reverbConv.connect(djFilter);

    djFilter.connect(analyser);
    analyser.connect(master);
    master.connect(actx.destination);
  }

  function stopVoice(track) {
    var v = voices[track];
    if (!v || !actx) return;
    var t = actx.currentTime;
    try {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setTargetAtTime(0.0001, t, 0.012);
      v.nodes.forEach(function (node) { if (node.stop) node.stop(t + 0.05); });
    } catch (e) { /* already stopped */ }
    voices[track] = null;
  }

  function parseLiveStepFx(stepObj, tblRow) {
    var st = {};
    var all = [];
    if (tblRow && tblRow.fx) all = all.concat(tblRow.fx);
    if (stepObj && stepObj.fx) all = all.concat(stepObj.fx);
    if (tblRow && tblRow.transpose) st.pitSemi = (st.pitSemi || 0) + tblRow.transpose;
    var vowels = ["A", "E", "I", "O", "U"];
    for (var i = 0; i < all.length; i++) {
      var fx = all[i];
      if (!fx || !fx.op) continue;
      var op = String(fx.op).toUpperCase();
      var val = fx.value & 255;
      var sVal = val >= 128 ? (val - 256) : val;
      if (op === "ARP") st.arpSemis = [0, (val >> 4) & 15, val & 15];
      else if (op === "RET" || op === "REP") st.retrigCount = Math.max(2, (val & 15) || 3);
      else if (op === "CUT" || op === "EA1") st.cutoffHz = 60 * Math.pow(240, val / 255);
      else if (op === "RES" || op === "EA2") st.res01 = (val / 255) * 0.92;
      else if (op === "DRV") st.driveDb = (val / 255) * 18.0;
      else if (op === "VOW") st.vowel = vowels[val % 5];
      else if (op === "TAI") st.taiyoStomp01 = Math.max(0.1, val / 255);
      else if (op === "OSU") st.omegaSueStomp01 = Math.max(0.1, val / 255);
      else if (op === "SAL") st.sallyVocoderMix = Math.max(0.1, val / 255);
      else if (op === "STV") st.stacVocalMix = Math.max(0.1, val / 255);
      else if (op === "VMX") st.sendMx = val / 255;
      else if (op === "VDE") st.sendDe = val / 255;
      else if (op === "VRE") st.sendRe = val / 255;
      else if (op === "PIT" || op === "TSP") st.pitSemi = (st.pitSemi || 0) + sVal;
      else if (op === "VOL") st.volDelta = sVal;
      else if (op === "DJC" && djFilter && actx) {
        if (val === 128) { djFilter.type = "lowpass"; djFilter.frequency.setTargetAtTime(18500, actx.currentTime, 0.02); }
        else if (val < 128) { djFilter.type = "lowpass"; djFilter.frequency.setTargetAtTime(80 + Math.pow(val / 127, 2) * 12000, actx.currentTime, 0.02); }
        else { djFilter.type = "highpass"; djFilter.frequency.setTargetAtTime(60 + Math.pow((val - 128) / 127, 2) * 6000, actx.currentTime, 0.02); }
      }
    }
    return st;
  }

  function trigger(track, midi, time, dur, vel, inst, stepFxState) {
    ensureAudio();
    stopVoice(track);
    stepFxState = stepFxState || {};
    var g = actx.createGain();
    var peak = Math.max(0.002, (Math.min(127, Math.max(0, vel + (stepFxState.volDelta || 0))) / 127) * 0.95);
    g.gain.setValueAtTime(peak, time);
    g.gain.setValueAtTime(peak, time + Math.max(0.02, dur * 0.88));
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur + 0.04);

    var nodes = [];
    if (Bridge) {
      /* Render authentic sample-accurate ZDF/Serial-Drift/Macro/FM/Hyper/Sampler stereo buffer! */
      var sr = 32728;
      var rendered = Bridge.renderTrackerEventStereo(inst, midi, Math.min(2.5, dur + 0.04), sr, stepFxState, controller.sampleBank);
      var abuf = actx.createBuffer(2, rendered.left.length, sr);
      abuf.getChannelData(0).set(rendered.left);
      abuf.getChannelData(1).set(rendered.right);
      var bsrc = actx.createBufferSource();
      bsrc.buffer = abuf;
      bsrc.connect(g);
      bsrc.start(time);
      bsrc.stop(time + dur + 0.05);
      nodes.push(bsrc);
    }

    var pan = actx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, ((song.tracks[track] && song.tracks[track].pan) || 0) / 127));
    g.connect(pan);
    pan.connect(djFilter);

    /* Route per-instrument & per-step Chorus / Delay / Reverb sends */
    var sMx = stepFxState.sendMx !== undefined ? stepFxState.sendMx : (((inst && inst.sends && inst.sends.mx) || 0) / 255);
    var sDe = stepFxState.sendDe !== undefined ? stepFxState.sendDe : (((inst && inst.sends && inst.sends.de) || 0) / 255);
    var sRe = stepFxState.sendRe !== undefined ? stepFxState.sendRe : (((inst && inst.sends && inst.sends.re) || 0) / 255);
    if (sMx > 0.02 && chorusDelay) { var gm = actx.createGain(); gm.gain.value = sMx * 0.55; pan.connect(gm); gm.connect(chorusDelay); }
    if (sDe > 0.02 && delayNode)   { var gd = actx.createGain(); gd.gain.value = sDe * 0.50; pan.connect(gd); gd.connect(delayNode); }
    if (sRe > 0.02 && reverbConv)  { var gr = actx.createGain(); gr.gain.value = sRe * 0.45; pan.connect(gr); gr.connect(reverbConv); }

    voices[track] = { gain: g, nodes: nodes };
  }

  function anySolo() {
    return song.tracks.some(function (t) { return t.solo; });
  }

  function stepDuration(stepIndex) {
    var base = (60 / song.tempo) / 4;
    if (stepIndex % 2 === 1) {
      var skew = (song.swing - 50) / 50;
      return base * (1 + skew * 0.35);
    }
    if (song.swing > 50 && stepIndex % 2 === 0) {
      var skew2 = (song.swing - 50) / 50;
      return base * (1 - skew2 * 0.2);
    }
    return base;
  }

  function fire(stepIndex, time) {
    var solo = anySolo();
    for (var t = 0; t < 8; t++) {
      var tr = song.tracks[t];
      if (!tr || tr.mute) continue;
      if (solo && !tr.solo) continue;
      if (!tr.rows || !tr.rows.length) continue;
      var chain = chainById(tr.rows[0]);
      if (!chain || !chain.phrases || !chain.phrases.length) continue;
      var ph = phraseById(chain.phrases[0]);
      if (!ph) continue;
      var st = ph.steps[stepIndex];
      if (!st || st.off) { stopVoice(t); continue; }
      if (st.tie && st.note == null) continue;
      if (st.note == null) continue;

      var inst = trackInstrument(t, stepIndex);
      var tblRow = null;
      if (inst && inst.table != null && song.tables) {
        for (var tb = 0; tb < song.tables.length; tb++) {
          if (song.tables[tb].id === inst.table && song.tables[tb].rows) {
            tblRow = song.tables[tb].rows[stepIndex % song.tables[tb].rows.length];
            break;
          }
        }
      }
      var fxSt = parseLiveStepFx(st, tblRow);
      var vel = st.volume == null ? tr.volume : st.volume;
      var hold = 1;
      while (stepIndex + hold < 16 && ph.steps[stepIndex + hold] && ph.steps[stepIndex + hold].tie && ph.steps[stepIndex + hold].note == null) hold++;
      var dur = stepDuration(stepIndex) * (st.tie || hold > 1 ? hold * 1.05 : 0.92);
      trigger(t, st.note + (chain.transpose || 0), time, dur, vel, inst, fxSt);
    }
  }

  function scheduler() {
    if (!ui.playing) return;
    var horizon = actx.currentTime + 0.12;
    if (nextTime < actx.currentTime - 0.05) nextTime = actx.currentTime + 0.02;
    while (nextTime < horizon) {
      fire(playStep, nextTime);
      ui.step = playStep;
      var dur = stepDuration(playStep);
      nextTime += dur;
      playStep = (playStep + 1) % 16;
    }
  }

  function setPlaying(wantPlay) {
    ensureAudio();
    if (actx.state === "suspended") actx.resume();
    if (ui.playing === wantPlay) return;
    ui.playing = wantPlay;
    document.getElementById("play").textContent = ui.playing ? "Stop" : "Play";
    document.getElementById("play").setAttribute("aria-pressed", ui.playing ? "true" : "false");
    if (ui.playing) {
      if (delayNode) delayNode.delayTime.value = (60 / (song.tempo || 118)) * 0.75;
      playStep = ui.step;
      nextTime = actx.currentTime + 0.04;
      timer = window.setInterval(scheduler, 25);
      say("Playing '" + (song.title || "Session") + "' at " + song.tempo + " BPM.");
    } else {
      window.clearInterval(timer);
      for (var i = 0; i < 8; i++) stopVoice(i);
      say("Stopped.");
    }
  }

  function playToggle() {
    setPlaying(!ui.playing);
  }

  if (controller) {
    controller.onTransportHook = function (shouldPlay) {
      setPlaying(!!shouldPlay);
    };
  }

  function setFilterFromPad() {
    if (!djFilter || !actx) return;
    var hz = 140 + Math.pow(ui.pad.x, 2) * 16000;
    djFilter.type = "lowpass";
    djFilter.frequency.setTargetAtTime(hz, actx.currentTime, 0.02);
  }

  /* ---------- Dual-Screen Clamshell LCD Views ---------- */
  var topC = document.getElementById("top");
  var botC = document.getElementById("bottom");
  var tg = topC.getContext("2d");
  var bg = botC.getContext("2d");

  function lcd(g, w, h) {
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#141a14";
    g.fillRect(0, 0, w, h);
  }

  function drawPhrase(g, w, h) {
    lcd(g, w, h);
    var tr = song.tracks[ui.track];
    var ph = tr.rows && tr.rows.length ? currentPhrase(ui.track) : null;
    var inst = trackInstrument(ui.track, ui.step);
    g.font = "10px 'IBM Plex Mono', monospace";
    g.fillStyle = "#6d8a62";
    g.fillText("T" + (ui.track + 1) + " " + (inst ? inst.name : "SYN") + " · " + describeInstrument(inst).slice(0, 26), 8, 15);
    var cols = 16;
    var left = 6;
    var top = 24;
    var cw = (w - 12) / cols;
    var ch = h - 76;
    for (var c = 0; c < cols; c++) {
      var x = left + c * cw;
      var on = c === ui.step;
      g.fillStyle = on ? "rgba(255,177,90,0.28)" : (c % 4 === 0 ? "#1c261c" : "#182018");
      g.fillRect(x, top, cw - 2, ch);
      if (c === ui.step && ui.playing) {
        g.fillStyle = "#ffb15a";
        g.fillRect(x, top, cw - 2, 3);
      }
      var s = ph && ph.steps[c];
      g.fillStyle = s && s.note != null ? "#d7f2a4" : "#3e5340";
      g.font = "10px 'IBM Plex Mono', monospace";
      var label = s && s.off ? "OFF" : (s && s.tie && s.note == null ? "TIE" : (s ? noteName(s.note) : "·"));
      g.fillText(label, x + 2, top + ch * 0.42);
      if (s && s.fx && s.fx.length) {
        g.fillStyle = "#ffb15a";
        g.font = "8px 'IBM Plex Mono', monospace";
        g.fillText(s.fx[0].op, x + 2, top + ch * 0.72);
      }
      if (s && s.volume != null) {
        g.fillStyle = "#f3d7c0";
        g.fillRect(x + 2, top + ch - 7, Math.max(2, (cw - 6) * (s.volume / 127)), 3);
      }
    }
    drawScopeStrip(g, w, h);
  }

  function drawSynth(g, w, h) {
    lcd(g, w, h);
    var inst = trackInstrument(ui.track, ui.step);
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillStyle = "#ffb15a";
    g.fillText("SYNTH · T" + (ui.track + 1) + " [" + inst.name + "]", 10, 18);
    g.fillStyle = "#d7f2a4";
    g.fillText(describeInstrument(inst), 10, 36);
    g.fillStyle = "#6d8a62";
    g.font = "10px 'IBM Plex Mono', monospace";
    g.fillText("ENGINE: " + inst.engine.toUpperCase(), 10, 54);

    var params = [];
    if (inst.engine === "universe_vault" && inst.universeVault) {
      params.push(["CUTOFF", Math.round(inst.universeVault.cutoffHz || 1800) + " Hz", Math.min(1, (inst.universeVault.cutoffHz || 1800) / 8000)]);
      params.push(["RESON",  Math.round((inst.universeVault.resonance || 0.4) * 100) + "%", inst.universeVault.resonance || 0.4]);
      params.push(["DRIVE",  (inst.universeVault.driveDb || 4.0).toFixed(1) + " dB", Math.min(1, (inst.universeVault.driveDb || 4.0) / 14)]);
      params.push(["SERIAL", "#" + (inst.universeVault.serialSeed || 197805), 0.65]);
    } else if (inst.engine === "macrosynth" && inst.macrosynth) {
      params.push(["MODEL",  "#" + (inst.macrosynth.model || 0), (inst.macrosynth.model || 0) / 43]);
      params.push(["TIMBRE", String(inst.macrosynth.timbre || 140), (inst.macrosynth.timbre || 140) / 255]);
      params.push(["COLOR",  String(inst.macrosynth.color || 120), (inst.macrosynth.color || 120) / 255]);
      params.push(["REDUX",  String(inst.macrosynth.redux || 0), (inst.macrosynth.redux || 0) / 255]);
    } else {
      var snd = inst.sends || { mx: 20, de: 30, re: 40 };
      params.push(["CHORUS", String(snd.mx || 0), (snd.mx || 0) / 255]);
      params.push(["DELAY",  String(snd.de || 0), (snd.de || 0) / 255]);
      params.push(["REVERB", String(snd.re || 0), (snd.re || 0) / 255]);
      params.push(["TRANSP", String(inst.transpose || 0) + " st", ((inst.transpose || 0) + 24) / 48]);
    }

    for (var i = 0; i < params.length; i++) {
      var py = 74 + i * 36;
      g.fillStyle = "#6d8a62";
      g.fillText(params[i][0] + "  " + params[i][1], 10, py);
      g.fillStyle = "#1c261c";
      g.fillRect(10, py + 6, w - 20, 10);
      g.fillStyle = i === 0 ? "#ffb15a" : "#d7f2a4";
      g.fillRect(10, py + 6, Math.max(4, (w - 20) * Math.max(0, Math.min(1, params[i][2]))), 10);
    }
    g.fillStyle = "#6d8a62";
    g.fillText("Drag bars to tweak live · Evelyn ROY3 touches all params", 10, h - 10);
  }

  function drawScopeStrip(g, w, h) {
    g.strokeStyle = "#9ed46a";
    g.beginPath();
    var y0 = h - 34;
    if (analyser) {
      analyser.getByteTimeDomainData(ui.scope);
      for (var i = 0; i < 128; i++) {
        var x = (i / 128) * (w - 12) + 6;
        var y = y0 + ((ui.scope[i * 2] - 128) / 128) * 26;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
    } else {
      g.moveTo(6, y0); g.lineTo(w - 6, y0);
    }
    g.stroke();
  }

  function drawSong(g, w, h) {
    lcd(g, w, h);
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillStyle = "#6d8a62";
    g.fillText("SONG · " + (song.title || "Session") + " (" + song.tempo + " BPM)", 8, 16);
    for (var t = 0; t < 8; t++) {
      var y = 30 + t * ((h - 38) / 8);
      g.fillStyle = t === ui.track ? "rgba(255,177,90,0.25)" : "transparent";
      g.fillRect(4, y - 12, w - 8, 18);
      var tr = song.tracks[t];
      var inst = trackInstrument(t, 0);
      g.fillStyle = tr.mute ? "#e25b45" : "#d7f2a4";
      var chain = tr.rows.length ? tr.rows.join(" ") : "—";
      g.fillText((t + 1) + (tr.mute ? " M " : "   ") + inst.name.slice(0, 10) + "  CHN " + chain, 8, y);
    }
  }

  function drawScope(g, w, h) {
    lcd(g, w, h);
    g.strokeStyle = "#d7f2a4";
    g.lineWidth = 1.5;
    g.beginPath();
    if (analyser) analyser.getByteTimeDomainData(ui.scope);
    for (var i = 0; i < 256; i++) {
      var x = (i / 255) * (w - 16) + 8;
      var sample = analyser ? ui.scope[i] : 128;
      var y = h / 2 + ((sample - 128) / 128) * (h * 0.4);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    g.fillStyle = "#6d8a62";
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillText("WAVE · ATLANTIS CORE BUS", 8, 16);
  }

  function drawHighway(g, w, h) {
    lcd(g, w, h);
    g.fillStyle = "#6d8a62";
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillText("HIGHWAY · 8 TRACKS", 8, 16);
    var laneH = (h - 28) / 8;
    for (var t = 0; t < 8; t++) {
      var y = 22 + t * laneH;
      g.fillStyle = "#1a241a";
      g.fillRect(8, y, w - 16, laneH - 3);
      var tr = song.tracks[t];
      var ph = tr.rows && tr.rows.length ? currentPhrase(t) : null;
      for (var s = 0; s < 16; s++) {
        var st = ph && ph.steps[s];
        if (!st || st.note == null) continue;
        var near = ui.playing ? (s - ui.step + 16) % 16 : s;
        g.fillStyle = s === ui.step ? "#ffb15a" : "#d7f2a4";
        g.fillRect(10 + near * ((w - 24) / 16), y + 3, 8, laneH - 9);
      }
    }
  }

  function drawPad(g, w, h) {
    lcd(g, w, h);
    var pad = { x: 16, y: 28, w: w - 32, h: h - 52 };
    g.fillStyle = "#101610";
    g.fillRect(pad.x, pad.y, pad.w, pad.h);
    g.strokeStyle = "#3e5340";
    g.strokeRect(pad.x, pad.y, pad.w, pad.h);
    var cx = pad.x + ui.pad.x * pad.w;
    var cy = pad.y + (1 - ui.pad.y) * pad.h;
    g.strokeStyle = "rgba(243,215,192,0.45)";
    g.beginPath(); g.moveTo(cx, pad.y); g.lineTo(cx, pad.y + pad.h); g.stroke();
    g.beginPath(); g.moveTo(pad.x, cy); g.lineTo(pad.x + pad.w, cy); g.stroke();
    g.fillStyle = "#ffb15a";
    g.beginPath(); g.arc(cx, cy, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ffb15a";
    g.font = "10px 'IBM Plex Mono', monospace";
    var modeEl = document.getElementById("dritchPadMode");
    var modeStr = modeEl ? modeEl.value : "filter_drive";
    g.fillText("DRITCHLYSSA PAD · " + modeStr.toUpperCase() + (ui.rec ? " [CANDOR REC]" : ""), 8, 16);
    g.fillStyle = "#d7f2a4";
    g.fillText("X:" + Math.round(ui.pad.x * 255).toString(16).toUpperCase() + " Y:" + Math.round(ui.pad.y * 255).toString(16).toUpperCase() + " -> Dr. CandOR Automation", 8, h - 10);
  }

  function drawKeys(g, w, h) {
    lcd(g, w, h);
    g.fillStyle = "#6d8a62";
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillText("KEYS  " + noteName(ui.armed), 8, 16);
    var whites = [0, 2, 4, 5, 7, 9, 11];
    var blacks = [1, 3, 6, 8, 10];
    var base = Math.floor(ui.armed / 12) * 12;
    var kw = (w - 16) / 7;
    for (var i = 0; i < 7; i++) {
      var n = base + whites[i];
      g.fillStyle = n === ui.armed ? "#ffb15a" : "#e7efe0";
      g.fillRect(8 + i * kw, 36, kw - 3, h - 52);
      g.fillStyle = "#1a140f";
      g.fillText(noteName(n), 12 + i * kw, h - 24);
    }
    var blackPos = [0.65, 1.65, 3.65, 4.65, 5.65];
    for (var b = 0; b < blacks.length; b++) {
      var bn = base + blacks[b];
      g.fillStyle = bn === ui.armed ? "#e25b45" : "#1a140f";
      g.fillRect(8 + blackPos[b] * kw - 8, 36, 16, (h - 52) * 0.55);
    }
  }

  function drawMix(g, w, h) {
    lcd(g, w, h);
    g.fillStyle = "#6d8a62";
    g.font = "11px 'IBM Plex Mono', monospace";
    g.fillText("MIX · SENDS & LEVELS", 8, 16);
    var fw = (w - 16) / 8;
    for (var t = 0; t < 8; t++) {
      var x = 8 + t * fw;
      var tr = song.tracks[t];
      g.fillStyle = "#1c261c";
      g.fillRect(x + 6, 28, fw - 16, h - 58);
      var hh = (tr.volume / 127) * (h - 62);
      g.fillStyle = t === ui.track ? "#ffb15a" : "#d7f2a4";
      g.fillRect(x + 6, 28 + (h - 62) - hh, fw - 16, hh);
      g.fillStyle = tr.mute ? "#e25b45" : "#6d8a62";
      g.fillText(String(t + 1), x + 8, h - 12);
    }
  }

  var DRAW = {
    phrase: drawPhrase,
    song: drawSong,
    synth: drawSynth,
    dritchlyssa: drawPad,
    pad: drawPad,
    scope: drawScope,
    highway: drawHighway,
    keys: drawKeys,
    mix: drawMix
  };

  function paint() {
    (DRAW[ui.top] || drawPhrase)(tg, 400, 240);
    (DRAW[ui.bottom] || drawSynth)(bg, 320, 240);
    var leds = document.querySelectorAll(".led");
    for (var i = 0; i < leds.length; i++) leds[i].className = "led" + (i === ui.step ? " on" : "");
    document.getElementById("topLabel").textContent = "Top · " + ui.top;
    document.getElementById("botLabel").textContent = "Bottom · touch · " + ui.bottom;
    requestAnimationFrame(paint);
  }

  function say(text) {
    ui.status = text;
    document.getElementById("status").textContent = text;
  }

  /* ---------- Interactive Touch & Keyboard Input ---------- */
  function localPos(ev, canvas, w, h) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - r.left) / r.width * w,
      y: (ev.clientY - r.top) / r.height * h
    };
  }

  function writeArmed(track, step) {
    var ph = currentPhrase(track);
    if (!ph) return;
    snapshot();
    ph.steps[step].note = ui.armed;
    ph.steps[step].off = false;
    ph.steps[step].tie = false;
    if (!ui.playing) {
      ensureAudio();
      if (actx.state === "suspended") actx.resume();
      var inst = trackInstrument(track, step);
      trigger(track, ui.armed, actx.currentTime + 0.015, 0.24, song.tracks[track].volume, inst, parseLiveStepFx(ph.steps[step], null));
    }
  }

  function hitPhrase(p, w) {
    var cw = (w - 12) / 16;
    var col = Math.floor((p.x - 6) / cw);
    if (col < 0 || col > 15 || p.y < 24) return;
    ui.step = col;
    writeArmed(ui.track, col);
    say("Track " + (ui.track + 1) + " step " + (col + 1) + " -> " + noteName(ui.armed) + " (" + describeInstrument(trackInstrument(ui.track, col)) + ").");
  }

  function hitSynth(p, w) {
    var inst = trackInstrument(ui.track, ui.step);
    var norm = Math.max(0.02, Math.min(1, (p.x - 10) / (w - 20)));
    var row = Math.floor((p.y - 68) / 36);
    if (row < 0 || row > 3) return;
    if (inst.engine === "universe_vault" && inst.universeVault) {
      if (row === 0) inst.universeVault.cutoffHz = Math.round(80 + norm * 7920);
      else if (row === 1) inst.universeVault.resonance = Math.min(0.94, norm);
      else if (row === 2) inst.universeVault.driveDb = +(norm * 14).toFixed(1);
      else if (row === 3) inst.universeVault.serialSeed = Math.round(197000 + norm * 9999);
    } else if (inst.engine === "macrosynth" && inst.macrosynth) {
      if (row === 0) inst.macrosynth.model = Math.min(43, Math.floor(norm * 44));
      else if (row === 1) inst.macrosynth.timbre = Math.round(norm * 255);
      else if (row === 2) inst.macrosynth.color = Math.round(norm * 255);
      else if (row === 3) inst.macrosynth.redux = Math.round(norm * 255);
    } else {
      if (!inst.sends) inst.sends = { mx: 20, de: 30, re: 40 };
      if (row === 0) inst.sends.mx = Math.round(norm * 255);
      else if (row === 1) inst.sends.de = Math.round(norm * 255);
      else if (row === 2) inst.sends.re = Math.round(norm * 255);
    }
    if (!ui.playing) {
      ensureAudio();
      if (actx.state === "suspended") actx.resume();
      trigger(ui.track, ui.armed, actx.currentTime + 0.015, 0.22, song.tracks[ui.track].volume, inst, {});
    }
  }

  function hitSong(p, h) {
    var row = Math.floor((p.y - 18) / ((h - 38) / 8));
    if (row >= 0 && row < 8) {
      ui.track = row;
      syncSynthSelectToTrack();
      say("Track " + (row + 1) + " · " + describeInstrument(trackInstrument(row, 0)));
    }
  }

  function hitPad(p, w, h) {
    var pad = { x: 16, y: 28, w: w - 32, h: h - 52 };
    ui.pad.x = Math.max(0, Math.min(1, (p.x - pad.x) / pad.w));
    ui.pad.y = Math.max(0, Math.min(1, 1 - (p.y - pad.y) / pad.h));
    ui.pad.down = true;
    if (actx) setFilterFromPad();
    var modeEl = document.getElementById("dritchPadMode");
    var mode = modeEl ? modeEl.value : "filter_drive";
    if (ui.rec && controller) {
      var ph = currentPhrase(ui.track);
      var pid = ph && ph.id != null ? ph.id : (ui.track + 1);
      controller.executeLlmCommand({
        action: "touch_dritchlyssa_pad",
        x: ui.pad.x,
        y: ui.pad.y,
        mode: mode,
        phraseId: pid,
        step: ui.step,
        recordToCandor: true,
        gesturePoints: [{ beat: ui.step * 0.25, x: ui.pad.x, y: ui.pad.y }]
      });
    }
  }

  function hitKeys(p, w, h) {
    var whites = [0, 2, 4, 5, 7, 9, 11];
    var kw = (w - 16) / 7;
    var base = Math.floor(ui.armed / 12) * 12;
    var blacks = [1, 3, 6, 8, 10];
    var blackPos = [0.65, 1.65, 3.65, 4.65, 5.65];
    if (p.y < 36 + (h - 52) * 0.55) {
      for (var b = 0; b < blacks.length; b++) {
        var bx = 8 + blackPos[b] * kw - 8;
        if (p.x >= bx && p.x <= bx + 16) {
          ui.armed = base + blacks[b];
          writeArmed(ui.track, ui.step);
          return;
        }
      }
    }
    var i = Math.floor((p.x - 8) / kw);
    if (i >= 0 && i < 7) {
      ui.armed = base + whites[i];
      writeArmed(ui.track, ui.step);
    }
  }

  function hitMix(p, w, h) {
    var fw = (w - 16) / 8;
    var t = Math.floor((p.x - 8) / fw);
    if (t < 0 || t > 7) return;
    ui.track = t;
    syncSynthSelectToTrack();
    var vol = Math.max(0, Math.min(127, Math.round((1 - (p.y - 28) / (h - 62)) * 127)));
    snapshot();
    song.tracks[t].volume = vol;
    say("Track " + (t + 1) + " volume " + vol + ".");
  }

  function pointer(canvas, w, h, viewName, ev) {
    var p = localPos(ev, canvas, w, h);
    var view = ui[viewName];
    if (view === "phrase" || view === "highway") hitPhrase(p, w);
    else if (view === "synth") hitSynth(p, w);
    else if (view === "song") hitSong(p, h);
    else if (view === "pad" || view === "dritchlyssa") hitPad(p, w, h);
    else if (view === "keys") hitKeys(p, w, h);
    else if (view === "mix") hitMix(p, w, h);
  }

  function bindCanvas(canvas, w, h, which) {
    canvas.addEventListener("pointerdown", function (ev) {
      canvas.setPointerCapture(ev.pointerId);
      pointer(canvas, w, h, which, ev);
    });
    canvas.addEventListener("pointermove", function (ev) {
      if (!ui.pad.down && ui[which] !== "mix" && ui[which] !== "synth") return;
      if (ev.buttons === 0 && ev.pointerType === "mouse") return;
      pointer(canvas, w, h, which, ev);
    });
    canvas.addEventListener("pointerup", function () { ui.pad.down = false; });
    canvas.addEventListener("contextmenu", function (ev) {
      ev.preventDefault();
      var ph = currentPhrase(ui.track);
      if (!ph) return;
      snapshot();
      ph.steps[ui.step] = emptyStep();
      say("Step cleared.");
    });
  }

  function flip() {
    var t = ui.top;
    ui.top = ui.bottom;
    ui.bottom = t;
    buildChips();
    say("Screens flipped. " + ui.top + " is on top.");
  }

  function scaleNotes(root) {
    var minorPent = [0, 3, 5, 7, 10, 12, 15];
    var degrees = [0, 0, 3, 2, 4, 3, 1, 5, 0, 2, 4, 3, 5, 4, 2, 1];
    var out = [];
    for (var i = 0; i < 16; i++) {
      if (i % 8 === 5) out.push(null);
      else out.push(root + minorPent[degrees[i] % minorPent.length]);
    }
    return out;
  }

  function fillPhrase() {
    var ph = currentPhrase(ui.track);
    if (!ph) return;
    snapshot();
    var notes = scaleNotes(ui.armed);
    for (var i = 0; i < 16; i++) {
      ph.steps[i].note = notes[i];
      ph.steps[i].off = false;
      ph.steps[i].tie = false;
    }
    say("Filled track " + (ui.track + 1) + " phrase from " + noteName(ui.armed) + ".");
  }

  function downloadBlob(name, blob) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function saveSong() {
    downloadBlob((song.title || "song").replace(/\s+/g, "_") + ".t3s", new Blob([JSON.stringify(song, null, 2)], { type: "application/json" }));
    say("Saved song JSON.");
  }

  function exportWav() {
    if (!controller) return;
    var res = controller.executeLlmCommand({ action: "render_wav", bars: 2, sampleRate: 44100 });
    downloadBlob((song.title || "session").replace(/\s+/g, "_") + ".wav", new Blob([res.wavBytes], { type: "audio/wav" }));
    say("Rendered 2-bar mastered WAV via Atlantis Core Bridge (-1.0 dBTP).");
  }

  function loadSong(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var next = JSON.parse(reader.result);
        if (!next.tracks || next.tracks.length !== 8 || !next.phrases) throw new Error("invalid");
        snapshot();
        song = next;
        if (controller) controller.song = song;
        ui.track = 0;
        ui.step = 0;
        syncSynthSelectToTrack();
        say("Loaded " + (song.title || "song") + ".");
      } catch (e) {
        say("Invalid song JSON.");
      }
    };
    reader.readAsText(file);
  }

  /* ---------- Populate Synth Dropdown (All 8 Engines + 26 Vault Synths + 44 Macros) ---------- */
  function populateSynthDropdown() {
    var sel = document.getElementById("synthPresetSelect");
    if (!sel || !Bridge || !Studio) return;
    sel.innerHTML = "";

    var grpFeatured = document.createElement("optgroup");
    grpFeatured.label = "WuTaeB & Apocalyngo Signature Relics";
    [
      ["vault:Stac_SecondLineMono",          "Stac's Second-Line Mono-Sub (Mono Lead/Sub)"],
      ["macro:22",                           "Stac's Resonance-Driver Vocal Synth (Macro #22)"],
      ["vault:SallyHigh_NightDeskVocoder",   "Sally High Night-Desk 16-Band Vocoder"],
      ["engine:sampler",                     "InvisibUlysses Shadow-Glitch Sampler"],
      ["engine:sampler_seika",               "Seika Reality-Warp Knuckle Sampler"],
      ["vault:Taiyo_BusterGuitarSynth",      "Taiyo's Buster-String Guitar Synth (+ Ash-Crown Stomp)"],
      ["vault:OmegaSue_HolyGhostGuitarSynth","Omega Sue's Holy-Ghost Guitar Synth (+ Halo Stomp)"],
      ["macro:33",                           "CrystUlysses Shatter-Prism Drum (Macro #33)"],
      ["vault:Naigai_WallbreakerSub",        "Naigai's Wallbreaker Sub-Bass"]
    ].forEach(function (pair) {
      var o = document.createElement("option");
      o.value = pair[0]; o.textContent = pair[1];
      grpFeatured.appendChild(o);
    });
    sel.appendChild(grpFeatured);

    var grpVault = document.createElement("optgroup");
    grpVault.label = "Atlantis 26-Relic Analog & Digital Synth Vault";
    Object.keys(Studio.SYNTH_VAULT_26_SPECS).forEach(function (k) {
      var sp = Studio.SYNTH_VAULT_26_SPECS[k];
      var o = document.createElement("option");
      o.value = "vault:" + k;
      o.textContent = sp.universeName + " (" + sp.era + ")";
      grpVault.appendChild(o);
    });
    sel.appendChild(grpVault);

    var grpMacro = document.createElement("optgroup");
    grpMacro.label = "Pelwick 44-Voice Clockwork Macro Models";
    Bridge.PELWICK_44_MACRO_MODELS.forEach(function (m) {
      var o = document.createElement("option");
      o.value = "macro:" + m.id;
      o.textContent = ("0" + m.id).slice(-2) + " " + m.code + " · " + m.name;
      grpMacro.appendChild(o);
    });
    sel.appendChild(grpMacro);

    var grpEngines = document.createElement("optgroup");
    grpEngines.label = "Core Clamshell Tracker Engines";
    [
      ["engine:wavsynth",      "Shardlamp Wave-Loom (Wavetable)"],
      ["engine:sampler",       "InvisibUlysses Shadow-Glitch Sampler"],
      ["engine:sampler_seika", "Seika Reality-Warp Knuckle Sampler"],
      ["engine:fm",            "Aegis Four-Op Glass Matrix (4-Op FM)"],
      ["engine:hypersynth",    "WuTaeB Six-Chord Limousine (Chord Swarm)"],
      ["engine:external",      "Crown-Mic & Clinic Live Return (4 Capsules)"],
      ["engine:midiout",       "Charybdis Courier Bus (16-Ch Note/CC)"]
    ].forEach(function (pair) {
      var o = document.createElement("option");
      o.value = pair[0]; o.textContent = pair[1];
      grpEngines.appendChild(o);
    });
    sel.appendChild(grpEngines);

    sel.addEventListener("change", function () {
      var v = sel.value;
      var slot = song.tracks[ui.track].instrument != null ? song.tracks[ui.track].instrument : ui.track;
      song.tracks[ui.track].instrument = slot;
      if (v.indexOf("vault:") === 0) {
        var sid = v.slice(6);
        var vsp = Studio.SYNTH_VAULT_26_SPECS[sid];
        controller.programInstrument({
          id: slot,
          name: sid.slice(0, 12).toUpperCase(),
          engine: "universe_vault",
          universeVault: { synthId: sid, serialSeed: 197805 + slot * 31, cutoffHz: vsp.cutoffHz, resonance: vsp.res, driveDb: vsp.driveDb }
        });
      } else if (v.indexOf("macro:") === 0) {
        var mid = parseInt(v.slice(6), 10);
        var mm = Bridge.PELWICK_44_MACRO_MODELS[mid];
        controller.programInstrument({
          id: slot,
          name: mm.code + "_MAC",
          engine: "macrosynth",
          macrosynth: { model: mid, timbre: 155, color: 135, degrade: 0, redux: 0 }
        });
      } else if (v.indexOf("engine:") === 0) {
        var eng = v.slice(7);
        controller.programInstrument({ id: slot, name: eng.slice(0, 8).toUpperCase() + "_" + slot, engine: eng });
      }
      var instNow = trackInstrument(ui.track, ui.step);
      ensureAudio();
      if (actx.state === "suspended") actx.resume();
      trigger(ui.track, ui.armed, actx.currentTime + 0.015, 0.28, song.tracks[ui.track].volume, instNow, {});
      say("Track " + (ui.track + 1) + " assigned -> " + describeInstrument(instNow));
    });
  }

  function syncSynthSelectToTrack() {
    var sel = document.getElementById("synthPresetSelect");
    if (!sel) return;
    var inst = trackInstrument(ui.track, ui.step);
    if (!inst) return;
    if (inst.engine === "universe_vault" && inst.universeVault) sel.value = "vault:" + inst.universeVault.synthId;
    else if (inst.engine === "macrosynth" && inst.macrosynth) sel.value = "macro:" + (inst.macrosynth.model || 0);
    else sel.value = "engine:" + inst.engine;
  }

  /* ---------- Evelyn ROY3 Natural-Language + JSON Command Runner ---------- */
  function runEvelynCommandInput(rawText) {
    if (!controller || !rawText) return null;
    var trimmed = String(rawText).trim();
    if (!trimmed) return null;
    snapshot();

    if (trimmed.charAt(0) === "{") {
      var outJson = controller.executeLlmCommand(JSON.parse(trimmed));
      syncSynthSelectToTrack();
      say("Evelyn JSON executed: " + (outJson.transport || (outJson.instrument && outJson.instrument.name) || "OK"));
      return outJson;
    }

    /* Natural-language intent parser for direct interactive control alongside ROY3 JSON */
    var low = trimmed.toLowerCase();
    var trMatch = low.match(/track\s*([1-8])/);
    var targetTrack = trMatch ? (parseInt(trMatch[1], 10) - 1) : ui.track;
    ui.track = targetTrack;

    if (low.indexOf("stop") >= 0) return controller.executeLlmCommand({ action: "stop" });
    if (low === "play" || low.indexOf("start play") >= 0) return controller.executeLlmCommand({ action: "play" });

    var presetHit = Bridge.resolveNamedCharacterPreset(low);
    if (presetHit) {
      presetHit.id = targetTrack;
      var pRes = controller.executeLlmCommand({ action: "program_instrument", instrument: presetHit });
      song.tracks[targetTrack].instrument = targetTrack;
      syncSynthSelectToTrack();
      ensureAudio();
      if (actx.state === "suspended") actx.resume();
      trigger(targetTrack, ui.armed, actx.currentTime + 0.015, 0.30, song.tracks[targetTrack].volume, pRes.instrument, {});
      say("Evelyn programmed " + describeInstrument(pRes.instrument) + " on Track " + (targetTrack + 1) + ".");
      return pRes;
    }

    say("Evelyn ready — pass JSON action or name any Universe synth (Stac, CrystUlysses, Naigai, etc.).");
    return { ok: true };
  }

  /* Wire real-time WebAudio transport + UI sync hooks so Kaizo autonomous scripts drive live audio & LCD views */
  if (controller) {
    controller.onTransportHook = function (wantPlay) {
      if (wantPlay && !ui.playing) playToggle();
      else if (!wantPlay && ui.playing) playToggle();
    };
    controller.onAutonomousSyncHook = function () {
      song = controller.song;
      syncSynthSelectToTrack();
      scheduleAutosave();
    };
    controller.onStorageHook = function (act, payload) {
      if (act === "save_song") return saveSongToLibrary({ id: payload.id, title: payload.title, saveAs: false });
      if (act === "save_song_as") return saveSongToLibrary({ id: payload.id, title: payload.title, saveAs: true });
      if (act === "load_saved_song") {
        var r = loadSongFromLibrary(payload.id);
        return r && r.ok ? { song: song } : null;
      }
      if (act === "list_saved_songs") {
        var mp = readLocalSongsMap(), arr = [];
        for (var k in mp) arr.push({ id: k, title: mp[k].title, updatedAt: mp[k].updatedAt });
        return arr;
      }
      if (act === "set_autosave") {
        autosaveEnabled = payload.enabled !== false;
        var chk = document.getElementById("chkAutosave");
        if (chk) chk.checked = autosaveEnabled;
        setAutosaveBadge(autosaveEnabled ? "Autosave: ON" : "Autosave: OFF");
        return { ok: true, enabled: autosaveEnabled };
      }
      if (act === "autosave_now") return performAutosaveNow();
      if (act === "restore_autosave") return loadSongFromLibrary("_autosave");
      return null;
    };
  }

  /* Expose complete autonomous window.DritchTrackerAPI (aliased to window.EvelynTrackerAPI)
   * so Kaizo ROY3 & Kaizo .js Studio games can autonomously pilot EVERY single function of Dritch Tracker! */
  var fullDritchApi = {
    name: "Dritch Tracker",
    controller: controller,
    getSong: function () { return song; },
    getUiState: function () {
      return {
        track: ui.track,
        step: ui.step,
        armedNote: ui.armed,
        topView: ui.top,
        bottomView: ui.bottom,
        playing: ui.playing,
        candorAutoWrite: ui.rec,
        pad: { x: ui.pad.x, y: ui.pad.y, mode: document.getElementById("dritchPadMode") ? document.getElementById("dritchPadMode").value : "filter_drive" }
      };
    },
    executeCommand: function (cmd) {
      var res = controller.executeLlmCommand(cmd);
      song = controller.song;
      syncSynthSelectToTrack();
      return res;
    },
    runAutonomousScript: function (stepsArray) {
      return fullDritchApi.executeCommand({ action: "autonomous_script", steps: stepsArray });
    },
    runPromptOrJson: runEvelynCommandInput,
    getJsonSchema: function () { return controller.getJsonCommandSchema(); },
    listAllSynths: function () { return controller.getFullCatalog(); },
    play: function () { if (!ui.playing) playToggle(); return { ok: true, playing: ui.playing }; },
    stop: function () { if (ui.playing) playToggle(); return { ok: true, playing: ui.playing }; },
    setTempoAndSwing: function (bpm, swing) { return fullDritchApi.executeCommand({ action: "set_mixer_fx", tempo: bpm, swing: swing }); },
    setMasterMixer: function (opts) {
      var cmd = { action: "set_mixer_fx" };
      if (opts) {
        if (opts.tempo != null) cmd.tempo = opts.tempo;
        if (opts.swing != null) cmd.swing = opts.swing;
        if (opts.djCutoff != null) cmd.djCutoff = opts.djCutoff;
        if (opts.djResonance != null) cmd.djResonance = opts.djResonance;
        if (opts.ott != null) cmd.ott = opts.ott;
      }
      return fullDritchApi.executeCommand(cmd);
    },
    selectTrack: function (trackIdx) {
      ui.track = Math.max(0, Math.min(7, trackIdx | 0));
      syncSynthSelectToTrack();
      return ui.track;
    },
    selectStep: function (stepIdx) {
      ui.step = (stepIdx | 0) & 15;
      return ui.step;
    },
    setArmedNote: function (midiNote) {
      ui.armed = Math.max(24, Math.min(108, midiNote | 0));
      return ui.armed;
    },
    writeStepNote: function (trackIdx, stepIdx, midiNote, volume, fxList) {
      var t = Math.max(0, Math.min(7, trackIdx | 0));
      var ph = currentPhrase(t);
      snapshot();
      var st = ph.steps[stepIdx & 15];
      st.note = midiNote;
      if (volume != null) st.volume = Math.max(1, Math.min(127, volume | 0));
      if (Array.isArray(fxList)) st.fx = fxList.slice(0, 3);
      return st;
    },
    clearStep: function (trackIdx, stepIdx) {
      var ph = currentPhrase(Math.max(0, Math.min(7, trackIdx | 0)));
      snapshot();
      ph.steps[stepIdx & 15] = emptyStep();
      return true;
    },
    fillPhrase: function (trackIdx) {
      if (trackIdx != null) ui.track = Math.max(0, Math.min(7, trackIdx | 0));
      fillPhrase();
      return currentPhrase(ui.track);
    },
    setMute: function (trackIdx, muted) {
      var t = Math.max(0, Math.min(7, trackIdx | 0));
      song.tracks[t].mute = !!muted;
      if (t === ui.track && document.getElementById("mute")) {
        document.getElementById("mute").setAttribute("aria-pressed", song.tracks[t].mute ? "true" : "false");
      }
      return song.tracks[t].mute;
    },
    setViews: function (topView, bottomView) {
      if (topView && VIEWS.indexOf(topView) >= 0) ui.top = topView;
      if (bottomView && VIEWS.indexOf(bottomView) >= 0) ui.bottom = bottomView;
      buildChips();
      return { top: ui.top, bottom: ui.bottom };
    },
    flipViews: function () { flip(); return { top: ui.top, bottom: ui.bottom }; },
    setCandorAutoWrite: function (enabled) {
      ui.rec = !!enabled;
      if (document.getElementById("rec")) document.getElementById("rec").setAttribute("aria-pressed", ui.rec ? "true" : "false");
      return ui.rec;
    },
    setDritchLyssaPad: function (x, y, mode, phraseId, stepIdx) {
      ui.pad.x = Math.max(0, Math.min(1, Number(x) || 0));
      ui.pad.y = Math.max(0, Math.min(1, Number(y) || 0));
      if (mode && document.getElementById("dritchPadMode")) document.getElementById("dritchPadMode").value = mode;
      return fullDritchApi.executeCommand({
        action: "touch_dritchlyssa_pad",
        x: ui.pad.x,
        y: ui.pad.y,
        mode: mode || (document.getElementById("dritchPadMode") ? document.getElementById("dritchPadMode").value : "filter_drive"),
        phraseId: phraseId,
        step: stepIdx
      });
    },
    stampStepFx: function (trackIdx, stepIdx, op, value) {
      var t = Math.max(0, Math.min(7, trackIdx | 0));
      var ph = currentPhrase(t);
      snapshot();
      ph.steps[stepIdx & 15].fx = op ? [{ op: String(op), value: value != null ? value : 180 }] : [];
      return ph.steps[stepIdx & 15];
    },
    undo: function () {
      if (!undo.length) return false;
      song = JSON.parse(undo.pop());
      controller.song = song;
      syncSynthSelectToTrack();
      return true;
    },
    loadSongObject: function (songObj) {
      snapshot();
      var r = fullDritchApi.executeCommand({ action: "load_song", song: songObj });
      song = controller.song;
      syncSynthSelectToTrack();
      return r;
    },
    exportSongObject: function () {
      return JSON.parse(JSON.stringify(song));
    },
    renderWavBytes: function (bars, sampleRate) {
      return fullDritchApi.executeCommand({ action: "render_wav", bars: bars || 2, sampleRate: sampleRate || 32728 });
    },
    exportWavDownload: function () { exportWav(); return true; },
    saveSong: function (titleOrOpts) {
      var o = typeof titleOrOpts === "string" ? { title: titleOrOpts } : (titleOrOpts || {});
      return saveSongToLibrary(o);
    },
    saveSongAs: function (newTitle, newId) {
      return saveSongToLibrary({ title: newTitle, id: newId, saveAs: true });
    },
    loadSavedSong: function (id, cb) {
      return loadSongFromLibrary(id, cb);
    },
    listSavedSongs: function () {
      return fullDritchApi.executeCommand({ action: "list_saved_songs" });
    },
    setAutosave: function (enabled) {
      return fullDritchApi.executeCommand({ action: "set_autosave", enabled: enabled !== false });
    },
    autosaveNow: function () {
      return performAutosaveNow();
    },
    restoreAutosave: function () {
      return loadSongFromLibrary("_autosave");
    },
    saveSongDownload: function () { saveSong(); return true; },
    importMidiArrayBuffer: function (arrayBuf) { importScoreFile(arrayBuf); return true; },
    previewNote: function (trackIdx, midiNote, durSec) {
      ensureAudio();
      if (actx.state === "suspended") actx.resume();
      var t = trackIdx || 0;
      trigger(t, midiNote || 60, actx.currentTime + 0.015, durSec || 0.25, 110, trackInstrument(t, 0), {});
      return true;
    }
  };
  window.DritchTrackerAPI = fullDritchApi;
  window.EvelynTrackerAPI = fullDritchApi;

  function readU32(u, o) { return (u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]; }
  function readU16(u, o) { return (u[o] << 8) | u[o + 1]; }

  function importScoreFile(buffer) {
    var u = new Uint8Array(buffer);
    if (u.length < 14 || String.fromCharCode(u[0], u[1], u[2], u[3]) !== "MThd") {
      say("Unrecognized score file header.");
      return;
    }
    var ntrks = readU16(u, 10);
    var division = readU16(u, 12);
    if (division & 0x8000) division = 480;
    var pos = 14;
    var events = [];
    for (var trk = 0; trk < ntrks && pos + 8 < u.length; trk++) {
      if (String.fromCharCode(u[pos], u[pos + 1], u[pos + 2], u[pos + 3]) !== "MTrk") break;
      var len = readU32(u, pos + 4);
      var end = pos + 8 + len;
      var tick = 0, running = 0, p = pos + 8;
      while (p < end) {
        var dt = 0, b = 0;
        do { b = u[p++]; dt = (dt << 7) | (b & 0x7f); } while (b & 0x80);
        tick += dt;
        var status = u[p];
        if (status < 0x80) status = running;
        else { running = status; p++; }
        var cmd = status & 0xf0, ch = status & 0x0f;
        if (cmd === 0x90 || cmd === 0x80) {
          var note = u[p++], vel = u[p++];
          if (cmd === 0x90 && vel > 0) events.push({ tick: tick, note: note, vel: vel, ch: ch });
        } else if (cmd === 0xc0 || cmd === 0xd0) p += 1;
        else if (cmd === 0xf0) {
          if (status === 0xff) { p++; var ln = u[p++]; p += ln; }
          else { while (u[p] !== 0xf7 && p < end) p++; p++; }
        } else p += 2;
      }
      pos = end;
    }
    if (!events.length) { say("No note events found."); return; }
    snapshot();
    var stepTicks = (division || 480) / 4;
    for (var t = 0; t < 8; t++) {
      var ph = currentPhrase(t);
      if (ph) for (var s = 0; s < 16; s++) ph.steps[s] = emptyStep();
    }
    events.forEach(function (ev) {
      var step = Math.round(ev.tick / stepTicks);
      if (step < 0 || step > 15) return;
      var ph2 = currentPhrase(ev.ch % 8);
      if (ph2 && ph2.steps[step].note == null) {
        ph2.steps[step].note = ev.note;
        ph2.steps[step].volume = Math.max(1, Math.min(127, ev.vel));
      }
    });
    say("Imported score events across the 8 tracks.");
  }

  function onKey(ev) {
    var tag = (ev.target && ev.target.tagName) || "";
    if (tag === "INPUT" || tag === "SELECT") return;
    if (ev.key === " " || ev.key === "x" || ev.key === "X") { ev.preventDefault(); playToggle(); }
    else if (ev.key === "z" || ev.key === "Z") { ev.preventDefault(); flip(); }
    else if (ev.key === "m" || ev.key === "M") { ev.preventDefault(); toggleMute(); }
    else if (ev.key === "ArrowRight") { ui.step = (ui.step + 1) % 16; ev.preventDefault(); }
    else if (ev.key === "ArrowLeft") { ui.step = (ui.step + 15) % 16; ev.preventDefault(); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); ui.armed = Math.min(108, ui.armed + (ev.shiftKey ? 12 : 1)); if (ev.shiftKey) writeArmed(ui.track, ui.step); }
    else if (ev.key === "ArrowDown") { ev.preventDefault(); ui.armed = Math.max(24, ui.armed - (ev.shiftKey ? 12 : 1)); if (ev.shiftKey) writeArmed(ui.track, ui.step); }
    else if (ev.key === "Enter") { ev.preventDefault(); writeArmed(ui.track, ui.step); }
    else if (ev.key === "Delete" || ev.key === "Backspace") {
      ev.preventDefault();
      var ph = currentPhrase(ui.track);
      if (!ph) return;
      snapshot();
      ph.steps[ui.step] = emptyStep();
    } else if (ev.key >= "1" && ev.key <= "8" && !ev.ctrlKey && !ev.metaKey) {
      ui.track = ev.key.charCodeAt(0) - 49;
      syncSynthSelectToTrack();
    }
  }

  function toggleMute() {
    snapshot();
    song.tracks[ui.track].mute = !song.tracks[ui.track].mute;
    document.getElementById("mute").setAttribute("aria-pressed", song.tracks[ui.track].mute ? "true" : "false");
    say(song.tracks[ui.track].mute ? "Track muted." : "Track open.");
  }

  function buildChips() {
    function row(el, which) {
      el.innerHTML = "";
      VIEWS.forEach(function (name) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = name;
        b.setAttribute("aria-pressed", ui[which] === name ? "true" : "false");
        b.addEventListener("click", function () {
          ui[which] = name;
          buildChips();
        });
        el.appendChild(b);
      });
    }
    row(document.getElementById("topChips"), "top");
    row(document.getElementById("botChips"), "bottom");
  }

  function init() {
    var hinge = document.getElementById("hinge");
    for (var i = 0; i < 16; i++) {
      var led = document.createElement("i");
      led.className = "led";
      hinge.appendChild(led);
    }
    bindCanvas(topC, 400, 240, "top");
    bindCanvas(botC, 320, 240, "bottom");
    populateSynthDropdown();
    syncSynthSelectToTrack();

    document.getElementById("play").addEventListener("click", playToggle);
    document.getElementById("flip").addEventListener("click", flip);
    document.getElementById("trackPrev").addEventListener("click", function () { ui.track = (ui.track + 7) % 8; syncSynthSelectToTrack(); say("Track " + (ui.track + 1) + " · " + describeInstrument(trackInstrument(ui.track, 0))); });
    document.getElementById("trackNext").addEventListener("click", function () { ui.track = (ui.track + 1) % 8; syncSynthSelectToTrack(); say("Track " + (ui.track + 1) + " · " + describeInstrument(trackInstrument(ui.track, 0))); });
    document.getElementById("mute").addEventListener("click", toggleMute);
    document.getElementById("pitchDn").addEventListener("click", function () { ui.armed = Math.max(24, ui.armed - 1); });
    document.getElementById("pitchUp").addEventListener("click", function () { ui.armed = Math.min(108, ui.armed + 1); });
    document.getElementById("rec").addEventListener("click", function () {
      ui.rec = !ui.rec;
      document.getElementById("rec").setAttribute("aria-pressed", ui.rec ? "true" : "false");
      say(ui.rec ? "Dr. CandOR's Omnivision Automation armed: DritchLyssa Pad X/Y writes live FX curves." : "DritchLyssa Pad is live performance only.");
    });
    document.getElementById("fill").addEventListener("click", fillPhrase);
    document.getElementById("exportWav").addEventListener("click", exportWav);
    document.getElementById("save").addEventListener("click", function () { saveSongToLibrary({ saveAs: false }); });
    if (document.getElementById("saveAs")) {
      document.getElementById("saveAs").addEventListener("click", function () { saveSongToLibrary({ saveAs: true }); });
    }
    if (document.getElementById("btnLoadSaved")) {
      document.getElementById("btnLoadSaved").addEventListener("click", function () {
        var sel = document.getElementById("dritchSongSelect");
        loadSongFromLibrary(sel ? sel.value : "_autosave");
      });
    }
    if (document.getElementById("downloadSongBtn")) {
      document.getElementById("downloadSongBtn").addEventListener("click", saveSong);
    }
    if (document.getElementById("chkAutosave")) {
      document.getElementById("chkAutosave").addEventListener("change", function (ev) {
        autosaveEnabled = !!ev.target.checked;
        setAutosaveBadge(autosaveEnabled ? "Autosave: ON" : "Autosave: OFF");
        if (autosaveEnabled) performAutosaveNow();
      });
    }
    document.getElementById("load").addEventListener("change", function (ev) {
      if (ev.target.files[0]) loadSong(ev.target.files[0]);
    });
    document.getElementById("midi").addEventListener("change", function (ev) {
      var f = ev.target.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function () { importScoreFile(r.result); };
      r.readAsArrayBuffer(f);
    });
    document.getElementById("applyStepFx").addEventListener("click", function () {
      var op = document.getElementById("stepFxOp").value;
      var ph = currentPhrase(ui.track);
      if (!ph) return;
      snapshot();
      if (!op) {
        ph.steps[ui.step].fx = [];
        say("Cleared FX on step " + (ui.step + 1) + ".");
      } else {
        var defaultVal = op === "ARP" ? 0x37 : (op === "RET" ? 3 : (op === "VOW" ? 1 : (op === "DJC" ? 80 : 190)));
        ph.steps[ui.step].fx = [{ op: op, value: defaultVal }];
        say("Stamped " + op + " (" + defaultVal + ") on Track " + (ui.track + 1) + " step " + (ui.step + 1) + ".");
      }
    });
    document.getElementById("runLlmCmd").addEventListener("click", function () {
      runEvelynCommandInput(document.getElementById("llmCmdInput").value);
    });
    document.getElementById("llmCmdInput").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); runEvelynCommandInput(ev.target.value); }
    });
    document.getElementById("device").addEventListener("keydown", onKey);
    window.addEventListener("keydown", function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === "s" || ev.key === "S" || ev.keyCode === 83)) {
        ev.preventDefault();
        saveSongToLibrary({ saveAs: !!ev.shiftKey });
        return;
      }
      onKey(ev);
    });
    /* Auto-restore last autosave if available and start 15s autosave heartbeat */
    try {
      var prevAuto = JSON.parse(localStorage.getItem(DRITCH_AUTOSAVE_LS_KEY) || "null");
      if (prevAuto && prevAuto.song && Array.isArray(prevAuto.song.tracks)) {
        song = prevAuto.song;
        controller.song = song;
        syncSynthSelectToTrack();
        setAutosaveBadge("Restored Autosave");
      }
    } catch (_eInitAuto) {}
    refreshSongLibraryDropdown();
    setInterval(function () { if (autosaveEnabled) performAutosaveNow(); }, 15000);
    buildChips();
    requestAnimationFrame(paint);
  }

  init();
})();


/* Dritch Tracker Controller & Kaizo Autonomous Autopilot Listener */
(function () {
  var prevBtn = {};
  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d) return;

    /* 1. Autonomous Kaizo / Studio Command RPC */
    if (d.type === "dritch_tracker_command" && window.DritchTrackerAPI) {
      var api = window.DritchTrackerAPI;
      var out = null;
      try {
        if (d.action === "play") out = api.play();
        else if (d.action === "stop") out = api.stop();
        else if (d.action === "pad") out = api.setDritchLyssaPad(d.x, d.y, d.mode, d.phraseId, d.step);
        else if (d.action === "autonomous_script" && Array.isArray(d.steps)) out = api.runAutonomousScript(d.steps);
        else if (Array.isArray(d.command)) out = api.runAutonomousScript(d.command);
        else if (d.command && typeof d.command === "object") out = api.executeCommand(d.command);
        else if (typeof d.command === "string") out = api.runPromptOrJson(d.command);
      } catch (err) {
        out = { ok: false, error: String(err.message || err) };
      }
      if (ev.source && ev.source.postMessage) {
        try { ev.source.postMessage({ type: "dritch_tracker_ack", result: out }, "*"); } catch (_eAck) {}
      }
      return;
    }

    /* 2. Live 60 Hz USB / Serial / Bluetooth / Gamepad Controller State */
    if (d.type !== "kaizo_controller_state" || !d.state) return;
    var b = d.state.buttons || {};
    var ax = d.state.axes || {};
    function edge(k) {
      var on = !!b[k];
      var hit = on && !prevBtn[k];
      prevBtn[k] = on;
      return hit;
    }
    function clickId(id) {
      var el = document.getElementById(id);
      if (el) el.click();
    }
    if (edge("start")) clickId("play");
    if (edge("left")) clickId("trackPrev");
    if (edge("right")) clickId("trackNext");
    if (edge("up")) clickId("pitchUp");
    if (edge("down")) clickId("pitchDn");
    if (edge("jump") && window.DritchTrackerAPI) {
      var stUi = window.DritchTrackerAPI.getUiState();
      window.DritchTrackerAPI.previewNote(stUi.track, stUi.armedNote, 0.22);
    }
    if ((Math.abs(ax.lookX || 0) > 0.15 || Math.abs(ax.lookY || 0) > 0.15) && window.DritchTrackerAPI) {
      window.DritchTrackerAPI.setDritchLyssaPad((Number(ax.lookX || 0) + 1) * 0.5, (1 - Number(ax.lookY || 0)) * 0.5);
    }
  });
})();
