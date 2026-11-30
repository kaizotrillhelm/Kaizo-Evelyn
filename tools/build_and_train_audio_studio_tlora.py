#!/usr/bin/env python3
"""Build Universe-Branded Analog Audio Studio + Clamshell Tracker + CCORE Three.js SFT Corpus."""
import json
import os
import sys

ROOT = r"E:\AtlantisHyperEngine\Evelyn_2026-11-22"
SMOKE = r"G:\EvelynSmoke"
CCORE_PATH = os.path.join(SMOKE, "qwen08_prework", "sft", "threejs_pairs.jsonl")
SPEC_DIR = os.path.join(SMOKE, "roy3_corpora", "specialist_loras")
AUDIO_DIR = os.path.join(SPEC_DIR, "dora_audio_studio")
OUT_JSONL = os.path.join(AUDIO_DIR, "train.jsonl")
OUT_TESTS = os.path.join(AUDIO_DIR, "tests.jsonl")

SYNTH_CARDS = [
    ("KZ_SYNTH_01", "KirinFizz_Acid303C", "Kirin-Fizz Acid Line 303-C", "Kirin-Fizz Synthetics", "Echoes of Evelyn (Gutter Canal)", "diode_cascade_4p", 620, 0.84, 9.0),
    ("KZ_SYNTH_02", "Taiyo_BusterGuitarSynth", "Taiyo's Buster-String Guitar Synth", "WuTaeB & Ridgeline Works", "Echoes of Evelyn / Pyramid U", "transistor_ladder4", 2150, 0.48, 7.5),
    ("KZ_SYNTH_03", "BocaDeAmour_TideEasel", "Boca de Amour Tideglass Easel", "Hill of Boca de Amour Luthiers", "Scar Brand", "optocoupler_lpg", 2400, 0.15, 6.0),
    ("KZ_SYNTH_04", "Windterrace_SkyBrass", "Windterrace Sky-Galleon Brass", "Windterrace Guild", "World-Ship Atlantis", "dual_hp_lp_res", 2100, 0.38, 3.0),
    ("KZ_SYNTH_05", "Elysium_CrownEight", "Elysium Crown Starlight Eight", "Sterling Dynamics", "Echoes of Evelyn", "ota_cascade_4p", 2600, 0.35, 2.5),
    ("KZ_SYNTH_06", "BoneTown_SummitSwarm295", "BoneTown Summit Swarm 295", "Candor Omnivision", "Dr. Candor's Xtreme Skeleton", "ota_cascade_4p", 4200, 0.40, 3.5),
    ("KZ_SYNTH_07", "KaizoHouse_EmberChorus", "Kaizo House Ember Chorus", "The Kaizo House Co-Op", "The Kaizo House / BrainTort", "ota_cascade_4p", 2200, 0.30, 2.0),
    ("KZ_SYNTH_08", "KuroKagaku_StaticScream", "Kuro-Kagaku Static Screamer", "Kuro-Kagaku Bioworks", "Ripperdoc Arcade Clinic", "sallen_key_scream", 1150, 0.78, 11.0),
    ("KZ_SYNTH_09", "PyramidU_RoomP1Matrix", "Pyramid U Room P-1 Twelvefold", "Pyramid State Registrar", "Pyramid U", "multipole_15_svf", 2300, 0.42, 2.8),
    ("KZ_SYNTH_10", "Naigai_WallbreakerSub", "Naigai's Wallbreaker Sub-Bass", "WuTaeB & Kuro Kagane", "Echoes of Evelyn / Elite High", "transistor_ladder4", 920, 0.52, 8.5),
    ("KZ_SYNTH_11", "Vanguard_BulwarkForger", "Vanguard Bulwark Forger", "Vanguard Mecha Corps", "Scrap Metal Sovereign", "feedback_brute_svf", 1500, 0.72, 10.0),
    ("KZ_SYNTH_12", "TurbineCathedral_Modular", "Turbine Cathedral Tower Modular", "Kuro Kagane Ring Crew", "Ring Crew / Atlantis", "transistor_ladder4", 1650, 0.55, 7.0),
    ("KZ_SYNTH_13", "Stac_SecondLineMono", "Stac's Second-Line Mono-Sub", "WuTaeB & Aethel-Vox Kinetics", "Echoes of Evelyn / Elite High", "ota_cascade_4p", 1650, 0.58, 5.0),
    ("KZ_SYNTH_14", "Evelyn_SoulBondFive", "Evelyn's Soul-Bond Five", "Yggdrasil Loom & Elite High", "Echoes of Evelyn / Elite High", "vintage_4p_ladder", 2050, 0.44, 4.5),
    ("KZ_SYNTH_15", "OmegaSue_HolyGhostGuitarSynth", "Omega Sue's Holy-Ghost Guitar Synth", "Apocalyngo Sisters & Sue Forge", "Neo Kaizostria / Scar Brand", "morph_svf_12db", 2450, 0.56, 6.2),
    ("KZ_SYNTH_16", "VoidVale_PinMatrixDesk", "Void & Vale Pin-Matrix Desk", "Void & Vale Corporate Holdings", "HR for the Abyss / Good Standing", "diode_cascade_4p", 1350, 0.68, 7.5),
    ("KZ_SYNTH_17", "Apocalyngo_TwinMirage", "Apocalyngo Twin-Sister Mirage", "Candor Family Forge", "Omnivision Night Desk", "multipole_15_svf", 2800, 0.38, 2.5),
    ("KZ_SYNTH_18", "SallyHigh_NightDeskVocoder", "Sally High Night-Desk 16-Band Vocoder", "Apocalyngo Sisters & Omnivision", "Omnivision Night Desk", "formant_16b", 3400, 0.45, 3.5),
    ("KZ_SYNTH_19", "InvisibUlysses_ShadowSampler", "InvisibUlysses Shadow-Glitch Sampler", "Apocalyngo Stealth Unit", "Neo Kaizostria / Scar Brand", "vintage_4p_ladder", 4800, 0.30, 2.5),
    ("KZ_SYNTH_20", "AtlasStone_PhaseCrystal", "Atlas Tuning-Stone Phase Crystal", "Atlantis Visitors' Office", "World-Ship Atlantis", "post_dc_gentle", 9500, 0.10, 0.5),
    ("KZ_SYNTH_21", "Harpwnia_AegisSixChime", "Harpwnia Aegis Six-Chime", "Aethel-Vox Kinetics", "Echoes of Evelyn / Serene Wear", "dac_12bit", 12000, 0.05, 0.8),
    ("KZ_SYNTH_22", "Seika_RealityWarpSampler", "Seika Reality-Warp Knuckle Sampler", "WuTaeB & Elite High Robotics", "Echoes of Evelyn / Pyramid U", "vintage_4p_ladder", 3200, 0.44, 4.8),
    ("KZ_SYNTH_23", "DritchLyssa_StaticCrown", "DritchLyssa Crown-of-Static Engine", "Dritch Couture & Aethel-Vox", "The Cosmic Tournament", "morph_svf_12db", 2900, 0.52, 3.8),
    ("KZ_SYNTH_24", "Charybdis_VectorCompass", "Charybdis Four-Vector Compass", "Charybdis Cosmological Logistics", "Delivery Boy Dan", "split_2p_4p", 3800, 0.35, 2.8),
    ("KZ_SYNTH_25", "SheTakesNet_ShuttleSpark", "She Takes the Net Shuttle-Spark", "Wet-Market Court Guild", "She Takes the Net", "split_2p_4p", 2700, 0.42, 4.5),
    ("KZ_SYNTH_26", "SingularityJeb_Core24", "Singularity Jeb's Atlantis Core", "Atlantis Core Bridge", "World-Ship Atlantis / Echoes", "post_dc_gentle", 14000, 0.08, 0.5),
]

MICS = [
    ("KZ_MIC_01", "Old Kaizostrian Crown-Mic", "Kaizo Trillhelm", "valve_asym", 3.5),
    ("KZ_MIC_02", "Aethel-Vox Aegis Starlight Condenser", "Aethel-Vox Kinetics", "even_silk", 2.0),
    ("KZ_MIC_03", "Candor Omnivision Feedback-Loop Dynamic", "Candor Omnivision", "odd_tight", 1.6),
    ("KZ_MIC_04", "Yggdrasil Loom Grey-Silence Ribbon", "Yggdrasil Loom Corp", "flux_hyst", 4.0),
]

TRACKER_SPECIAL_PAIRS = [
    (
        "[TRACKER_LLM] Program Stac's Second-Line Mono-Sub lead/bass monosynth on Track 2 with Sally High Ping-Pong Delay.",
        {"action": "program_instrument", "instrument": {"id": 1, "name": "STAC_MONO", "engine": "universe_vault", "sends": {"mx": 30, "de": 85, "re": 55}, "universeVault": {"synthId": "Stac_SecondLineMono", "serialSeed": 198213, "cutoffHz": 1650, "resonance": 0.58, "driveDb": 5.0}}}
    ),
    (
        "[TRACKER_LLM] Program CrystUlysses Shatter-Prism Drum on Track 4 using Pelwick Clockwork Macro model 33.",
        {"action": "program_instrument", "instrument": {"id": 3, "name": "CRYST_DRUM", "engine": "macrosynth", "sends": {"mx": 8, "de": 12, "re": 18}, "macrosynth": {"model": 33, "timbre": 168, "color": 145, "degrade": 0, "redux": 0}}}
    ),
    (
        "[TRACKER_LLM] Program Naigai's Wallbreaker Sub-Bass on Track 1 transposed -12 semitones for one-note sub-bass authority.",
        {"action": "program_instrument", "instrument": {"id": 0, "name": "NAIGAI_SUB", "engine": "universe_vault", "transpose": -12, "sends": {"mx": 10, "de": 15, "re": 10}, "universeVault": {"synthId": "Naigai_WallbreakerSub", "serialSeed": 197810, "cutoffHz": 920, "resonance": 0.52, "driveDb": 8.5}}}
    ),
    (
        "[TRACKER_LLM] Load InvisibUlysses Shadow-Glitch Sampler on Track 5 and Seika Reality-Warp Knuckle Sampler on Track 6.",
        {"action": "program_instrument", "instrument": {"id": 4, "name": "INVIS_SAMP", "engine": "sampler", "sampler": {"path": "invisib_shadow", "mode": "forward", "character": "invisibulysses"}}}
    ),
    (
        "[TRACKER_LLM] Program Sally High Night-Desk 16-Band Vocoder on Track 3 and Stac's Resonance-Driver Vocal Synth on Track 7.",
        {"action": "program_instrument", "instrument": {"id": 2, "name": "SALLY_VOC", "engine": "universe_vault", "universeVault": {"synthId": "SallyHigh_NightDeskVocoder", "serialSeed": 198418, "cutoffHz": 3400, "resonance": 0.45, "driveDb": 3.5}}}
    ),
    (
        "[TRACKER_LLM] Program Taiyo's Buster-String Guitar Synth with Ash-Crown Stomp Pedal on Track 8 and Omega Sue's Holy-Ghost Guitar Synth with Halo Stomp.",
        {"action": "program_instrument", "instrument": {"id": 7, "name": "TAIYO_GTR", "engine": "universe_vault", "stompPedal": "taiyo", "universeVault": {"synthId": "Taiyo_BusterGuitarSynth", "serialSeed": 197902, "cutoffHz": 2150, "resonance": 0.48, "driveDb": 7.5}}}
    ),
    (
        "[TRACKER_LLM] Sweep the DritchLyssa Pad in Taiyo + Omega Sue stomp mode and record the gesture into Dr. Candor's Omnivision Musical Automation System.",
        {"action": "touch_dritchlyssa_pad", "x": 0.82, "y": 0.74, "mode": "taiyo_omegasue_stomp", "phraseId": 2, "step": 0, "recordToCandor": True, "gesturePoints": [{"beat": 0.0, "x": 0.2, "y": 0.3}, {"beat": 1.0, "x": 0.82, "y": 0.74}]}
    ),
    (
        "[TRACKER_LLM] Write a smooth filter automation curve in Dr. Candor's Omnivision Musical Automation System across Phrase 1.",
        {"action": "candor_automate", "paramId": "track.0.cutoffHz", "curveMode": "smooth", "phraseId": 1, "fxOp": "CUT", "points": [{"beat": 0.0, "value": 0.2}, {"beat": 2.0, "value": 0.9}, {"beat": 4.0, "value": 0.4}]}
    ),
    (
        "[TRACKER_LLM] Stamp per-step ZDF filter cutoff, chip arpeggio, and IPA vowel formant FX on Phrase 2 step 8 and start playback.",
        {"action": "set_step_fx", "phraseId": 2, "step": 8, "fx": [{"op": "CUT", "value": 210}, {"op": "ARP", "value": 55}, {"op": "VOW", "value": 1}]}
    ),
    (
        "[TRACKER_LLM] Render 2 bars of the Sovereign Clamshell Tracker session to stereo mastered WAV.",
        {"action": "render_wav", "bars": 2, "sampleRate": 44100}
    ),
]


def build_corpus():
    os.makedirs(AUDIO_DIR, exist_ok=True)
    rows = []
    for idx, (kz_id, studio_id, name, house, story, filt, cut, res, drv) in enumerate(SYNTH_CARDS):
        serial = 197800 + idx * 37
        rows.append({
            "group": f"audio_synth_{kz_id}",
            "prompt": f"[AUDIO_STUDIO] Configure control-rate Virtual Serial Number & ZDF circuit patch for {name} ({house}, {story}).",
            "target": json.dumps({
                "action": "program_instrument",
                "instrument": {
                    "id": idx % 8,
                    "name": studio_id[:12].upper(),
                    "engine": "universe_vault",
                    "universeVault": {
                        "synthId": studio_id,
                        "kaizostriaId": kz_id,
                        "universeName": name,
                        "serialSeed": serial,
                        "filterTopology": filt,
                        "cutoffHz": cut,
                        "resonance": res,
                        "driveDb": drv
                    }
                }
            })
        })
        rows.append({
            "group": f"audio_master_{kz_id}",
            "prompt": f"[AUDIO_ARK] Rescue pocket mic take with {MICS[idx % 4][1]}, separate 4 unity stems, and master via Atlantis Core Bridge for {story}.",
            "target": json.dumps({
                "rescueMicId": MICS[idx % 4][0],
                "capsuleName": MICS[idx % 4][1],
                "unityStemSeparation": ["vocals", "bass", "drums", "harmony"],
                "nlmsBleedCancel": True,
                "mixingSuite": "OmnivisionMixSuite",
                "masteringSuite": "AtlantisCoreMasteringSuite",
                "monoSubCutoffHz": 120,
                "targetLufs": -9.0,
                "truePeakCeilingDbfs": -1.0
            })
        })

    for t_idx, (tp, tt) in enumerate(TRACKER_SPECIAL_PAIRS):
        rows.append({"group": f"tracker_llm_{t_idx}", "prompt": tp, "target": json.dumps(tt)})

    domain_rows = rows * 3

    ccore_rows = []
    if os.path.exists(CCORE_PATH):
        with open(CCORE_PATH, "r", encoding="utf-8") as f:
            for line in f:
                if len(ccore_rows) >= 120:
                    break
                obj = json.loads(line)
                p = obj.get("prompt") or obj.get("input") or ""
                t = obj.get("target") or obj.get("output") or obj.get("completion") or ""
                if p and t and not any(h in p for h in ("three_lighthouse", "three_orrery", "web_landing", "web_dashboard")):
                    ccore_rows.append({"group": f"ccore_mix_{len(ccore_rows)}", "prompt": p, "target": t[:4096]})

    all_rows = domain_rows + ccore_rows
    with open(OUT_JSONL, "w", encoding="utf-8") as out:
        for r in all_rows:
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(OUT_TESTS, "w", encoding="utf-8") as tout:
        for tp, tt in TRACKER_SPECIAL_PAIRS:
            tout.write(json.dumps({"prompt": tp, "target": json.dumps(tt)}, ensure_ascii=False) + "\n")
    print(f"Wrote {len(all_rows)} rows ({len(domain_rows)} Universe Audio/Tracker + {len(ccore_rows)} CCORE Three.js) -> {OUT_JSONL}")


if __name__ == "__main__":
    build_corpus()
