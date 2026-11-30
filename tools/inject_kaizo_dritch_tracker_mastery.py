#!/usr/bin/env python3
"""tools/inject_kaizo_dritch_tracker_mastery.py
Ingests 100% of the Dritch Tracker & Kaizo .js Studio source code + complete autonomous piloting
scripts (`window.DritchTrackerAPI`, `window.KaizoDritch`, `EvelynTrackerController`, `autonomous_script`,
Save, Load, Save As, Autosave, all 8 engines, 44 Pelwick Macros, 26 Vault Synths, Stomp Pedals,
Vocoders, DritchLyssa X/Y Pad, Dr. CandOR Automation, Tables, Modulators, Send Buses, Mixer, & WAV render)
into `kaizo_60m_train.jsonl`, `kaizo_120m_train.jsonl`, `kaizo_245m_train.jsonl`, and `kaizo.eshf`.
"""
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from build_kaizo_full_1475_viewer_mastery import sanitize_universe_terms, split_js_module_cleanly, strip_banner_and_summarize
from build_quartet_3loop_8k_suite import Fast8kTokWrap, OUT_DIR, VOCAB_8K_PATH, check_clean_row, write_kaizo_eshf


def build_autonomous_dritch_piloting_cards() -> list[tuple[str, str, str]]:
    return [
        (
            "dritch_autonomous_full_song_save_load",
            "[DRITCH_TRACKER_AUTOPILOT] Write an autonomous JavaScript script using `window.DritchTrackerAPI` (or `window.KaizoDritch.script(...)`) that enables Autosave, sets 128 BPM + 56% swing + Coliseum OTT, programs WuTaeB Six-Chord Limousine on Track 1, Taiyo Buster-String Guitar Synth + `TAI` Ash-Crown Stomp on Track 2, CrystUlysses Shatter-Prism Drum on Track 3, Sally High 16-Band Vocoder on Track 4, writes 16-step phrases, sweeps the DritchLyssa X/Y pad, writes a Dr. CandOR Omnivision Automation curve, runs `save_song` and `save_song_as`, starts live playback, and renders WAV bytes:",
            """```js
// Autonomous End-to-End Piloting of Every Dritch Tracker Function (Synths, Phrases, Pad, Dr. CandOR Auto, Save/Save As/Load/Autosave, Play & WAV)
export function autonomouslyPilotDritchTracker() {
  const api = window.DritchTrackerAPI;
  if (!api) throw new Error('DritchTrackerAPI is not mounted');

  // 1. Enable Autosave so every autonomous edit persists to localStorage + /api/dritch-tracker/save (_autosave.t3s.json)
  api.setAutosave(true);

  // 2. Execute a multi-step autonomous song-building & performance script in one deterministic pass
  const plan = [
    { action: 'set_mixer_fx', tempo: 128, swing: 56, djCutoff: 140, djResonance: 48, ott: 92 },
    { action: 'program_instrument', instrument: { id: 0, name: 'WUTAEB_CHORD', engine: 'hypersynth', hypersynth: { chordBank: 3, swarm: 185, width: 210, sub: 140 } } },
    { action: 'program_instrument', instrument: { id: 1, name: 'TAIYO_GTR', engine: 'universe_vault', universeVault: { synthId: 'Taiyo_BusterGuitarSynth', cutoffHz: 3400, resonance: 0.42, driveDb: 11.5 } } },
    { action: 'program_instrument', instrument: { id: 2, name: 'CRYS_DRUM', engine: 'macrosynth', macrosynth: { model: 33, timbre: 175, color: 148 } } },
    { action: 'program_instrument', instrument: { id: 3, name: 'SALLY_VOC', engine: 'universe_vault', universeVault: { synthId: 'SallyHigh_NightDeskVocoder', cutoffHz: 4200, resonance: 0.35, driveDb: 4.0 } } },
    { action: 'set_send_buses', instrumentId: 0, chorus: 96, delay: 110, reverb: 135 },
    { action: 'set_modulators', instrumentId: 1, modulators: [{ type: 'adsr', target: 'cutoff', a: 4, d: 48, s: 90, r: 60, depth: 120 }] },
    { action: 'write_phrase', phraseId: 1, steps: [48, null, null, null, 51, null, 55, null, 53, null, null, null, 58, null, 55, null] },
    { action: 'write_phrase', phraseId: 2, steps: [60, null, 63, 65, 67, null, 65, 63, 60, null, 58, null, 63, 65, 67, null] },
    { action: 'write_phrase', phraseId: 3, steps: [36, null, 42, null, 38, null, 42, 42, 36, 36, 42, null, 38, null, 46, null] },
    { action: 'write_phrase', phraseId: 4, steps: [72, { tie: true }, { tie: true }, null, 75, { tie: true }, 74, null, 72, { tie: true }, null, null, 70, { tie: true }, 67, null] },
    { action: 'set_step_fx', phraseId: 2, step: 0, fx: [{ op: 'TAI', value: 210 }] },
    { action: 'set_step_fx', phraseId: 4, step: 0, fx: [{ op: 'SAL', value: 195 }, { op: 'VRE', value: 140 }] },
    { action: 'write_chain', chainId: 1, phrases: [1], transpose: 0, loop: true },
    { action: 'assign_track', track: 0, instrument: 0, phraseId: 1, volume: 112, pan: -18 },
    { action: 'assign_track', track: 1, instrument: 1, phraseId: 2, volume: 118, pan: 22 },
    { action: 'assign_track', track: 2, instrument: 2, phraseId: 3, volume: 124, pan: 0 },
    { action: 'assign_track', track: 3, instrument: 3, phraseId: 4, volume: 108, pan: 8 },
    {
      action: 'candor_automate',
      paramId: 'track.1.cutoffHz',
      curveMode: 'smooth',
      phraseId: 2,
      fxOp: 'CUT',
      points: [{ beat: 0, value: 0.25 }, { beat: 2.0, value: 0.92 }, { beat: 4.0, value: 0.40 }],
    },
    { action: 'touch_dritchlyssa_pad', x: 0.74, y: 0.82, mode: 'taiyo_omegasue_stomp', phraseId: 2, step: 8 },
    { action: 'save_song', id: 'kaizostria_night_drive', title: 'Neo Kaizostria Night Drive' },
    { action: 'save_song_as', id: 'kaizostria_night_drive_vip', title: 'Neo Kaizostria Night Drive (VIP Dub)' },
  ];

  const batchResult = api.runAutonomousScript(plan);
  api.setViews('phrase', 'dritchlyssa');
  api.autosaveNow();
  api.play();
  const wav = api.renderWavBytes(2, 32728);
  return { batchResult, savedSongs: api.listSavedSongs(), wavByteLength: wav.wavBytes.byteLength };
}
```""",
        ),
        (
            "kaizo_studio_game_to_dritch_save_load_bridge",
            "[DRITCH_TRACKER_AUTOPILOT] How does a vibe-coded game inside `Kaizo .js Studio` talk to the `Dritch Tracker` (`window.KaizoDritch`) to autonomously program tracks, sweep the DritchLyssa X/Y pad with gameplay intensity, toggle Autosave, Save, Save As, and Load songs per game level?",
            """```js
// Driving Dritch Tracker Live from Inside Any Kaizo .js Studio Game or Animation via window.KaizoDritch
export function wireGameSoundtrackToDritchTracker() {
  const D = window.KaizoDritch;
  if (!D) return;

  // 1. Ensure Autosave is active and build & save Level 1 soundtrack autonomously
  D.autosave(true);
  D.script([
    { action: 'set_mixer_fx', tempo: 134, swing: 54, ott: 80 },
    { action: 'program_instrument', instrument: { id: 0, name: 'NAIGAI_SUB', engine: 'universe_vault', universeVault: { synthId: 'Naigai_WallbreakerSub', cutoffHz: 240, resonance: 0.35, driveDb: 8.5 } } },
    { action: 'program_instrument', instrument: { id: 1, name: 'OMEGA_LEAD', engine: 'universe_vault', universeVault: { synthId: 'OmegaSue_HolyGhostGuitarSynth', cutoffHz: 3900, resonance: 0.48, driveDb: 12.0 } } },
    { action: 'write_phrase', phraseId: 1, steps: [36, null, 36, null, 39, null, 41, null, 36, null, 36, 43, 41, null, 39, null] },
    { action: 'write_phrase', phraseId: 2, steps: [60, 63, 67, 72, 70, 67, 63, 60, 62, 65, 69, 74, 72, 67, 65, 62] },
    { action: 'assign_track', track: 0, instrument: 0, phraseId: 1, volume: 122 },
    { action: 'assign_track', track: 1, instrument: 1, phraseId: 2, volume: 114 },
    { action: 'save_song', id: 'stage_1_theme', title: 'Stage 1: Caldera Rim' },
  ]);
  D.play();

  // 2. Save a boss remix variation with Save As, and switch between saved songs on stage change!
  function enterBossPhase() {
    D.script([
      { action: 'set_mixer_fx', tempo: 152, ott: 150 },
      { action: 'set_step_fx', phraseId: 2, step: 0, fx: [{ op: 'OSU', value: 235 }, { op: 'RET', value: 3 }] },
    ]);
    D.saveAs('Boss Phase: Spire Core', 'boss_spire_core');
  }

  function returnToStage1() {
    D.load('stage_1_theme');
  }

  // 3. Modulate DritchLyssa X/Y pad continuously from player speed & combo meter
  function onGameFrame(speedNorm, comboNorm) {
    D.pad(speedNorm, comboNorm);
  }

  return { enterBossPhase, returnToStage1, onGameFrame };
}
```""",
        ),
    ]


def main():
    tok8 = Fast8kTokWrap(VOCAB_8K_PATH)
    src_files = [
        ("js/evelyn_tracker_synth_bridge.js", os.path.join(ROOT, "js", "evelyn_tracker_synth_bridge.js")),
        ("js/dritch_tracker_app.js", os.path.join(ROOT, "js", "dritch_tracker_app.js")),
        ("js/evelyn_kaizo_js_studio.js", os.path.join(ROOT, "js", "evelyn_kaizo_js_studio.js")),
    ]

    rows = []
    shelf = []
    for rel_p, abs_p in src_files:
        raw = sanitize_universe_terms(open(abs_p, "r", encoding="utf-8").read())
        summary, body = strip_banner_and_summarize(raw)
        chunks = split_js_module_cleanly(body, tok8, max_toks=3400)
        slug = re.sub(r"[^a-zA-Z0-9_]", "_", rel_p)
        shelf.append({
            "shelf": "worldviewer",
            "topic": f"Dritch Tracker & Kaizo .js Studio `{rel_p}`",
            "fullText": f"[DRITCH_TRACKER_API] `{rel_p}` — {summary[:300]}",
        })
        for ci, ch in enumerate(chunks):
            part = f" (part {ci + 1}/{len(chunks)})" if len(chunks) > 1 else ""
            t_md = f"```js\n// {rel_p}{part}\n{ch}\n```"
            prompts = [
                f"[DRITCH_TRACKER_API] Write `{rel_p}`{part} implementing the Dritch Tracker API (`window.DritchTrackerAPI`, `EvelynTrackerController`, Save, Load, Save As, Autosave, & Kaizo .js Studio controller/soundtrack bridge):",
                f"Code `{rel_p}`{part} so Kaizo can autonomously pilot every function of the Dritch Tracker (8 engines, 44 Pelwick Macros, 26 Vault Synths, DritchLyssa pad, Dr. CandOR automation, Save/Load/Save As/Autosave):",
                f"[KAIZO_DRITCH_STUDIO] Provide the complete ES5 implementation of `{rel_p}`{part}:",
                f"How does `{rel_p}`{part} expose the Dritch Tracker's autonomous API, Save/Load/Save As/Autosave storage, and USB/Serial/Bluetooth controller mapping?",
            ]
            for vi, pr in enumerate(prompts):
                cand = {
                    "group": f"kz_dritch_src_{slug}_c{ci}_s{vi}",
                    "bucket": "dritch_tracker_autonomy",
                    "prompt": sanitize_universe_terms(pr),
                    "target": t_md,
                    "heads": [0.58, 1.0, 1.0, 0.0, 0.95],
                }
                if check_clean_row(cand, tok8, 7950):
                    rows.append(cand)

    for cid, cprompt, ctarget in build_autonomous_dritch_piloting_cards():
        shelf.append({
            "shelf": "worldviewer",
            "topic": f"Dritch Tracker Autonomous Piloting `{cid}`",
            "fullText": cprompt + "\n" + ctarget,
        })
        for vi in range(28):
            p_alt = cprompt if vi % 2 == 0 else f"[DRITCH_TRACKER_AUTOPILOT] Show how Kaizo autonomously pilots every Dritch Tracker function (`{cid}`) including synths, phrases, DritchLyssa pad, Dr. CandOR automation, Save, Save As, Load, and Autosave:"
            cand = {
                "group": f"kz_dritch_card_{cid}_s{vi % 4}",
                "bucket": "dritch_tracker_autonomy",
                "prompt": sanitize_universe_terms(p_alt),
                "target": sanitize_universe_terms(ctarget),
                "heads": [0.60, 1.0, 1.0, 0.0, 1.0],
            }
            if check_clean_row(cand, tok8, 7950):
                rows.append(cand)

    stats = {}
    for fn, sd in [("kaizo_60m_train.jsonl", 6088), ("kaizo_120m_train.jsonl", 12088), ("kaizo_245m_train.jsonl", 24588)]:
        p = os.path.join(OUT_DIR, fn)
        cur = [json.loads(l) for l in open(p, "r", encoding="utf-8") if l.strip() and '"dritch_tracker_autonomy"' not in l]
        cur.extend(rows)
        random.Random(sd).shuffle(cur)
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            for r in cur:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        stats[fn] = {"addedDritchRows": len(rows), "totalRows": len(cur)}

    shelf_json = os.path.join(OUT_DIR, "kaizo_worldviewer_shelf_records.json")
    cur_shelf = json.load(open(shelf_json, "r", encoding="utf-8")) if os.path.isfile(shelf_json) else []
    seen = {r.get("topic") for r in cur_shelf}
    for sr in shelf:
        if sr["topic"] not in seen:
            cur_shelf.append(sr)
            seen.add(sr["topic"])
    eshf_info = write_kaizo_eshf(
        cur_shelf,
        [os.path.join(ROOT, "models", "quartet_8k_bpe"), os.path.join(ROOT, "models", "quartet_3loop_8k")],
    )
    print(json.dumps({"dritchRowsPerModel": len(rows), "corpora": stats, "kaizo_eshf": eshf_info}, indent=2))


if __name__ == "__main__":
    main()
