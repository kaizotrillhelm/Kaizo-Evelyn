#!/usr/bin/env python3
"""tools/inject_video_to_game_mastery.py
Injects the pure-JavaScript Video-to-Game pipeline (lovisdotio/video-to-game converted to JS +
Three.js + GLSL ES 3.00 Raymarching + Rust/WASM BVH Raytracing/Path-Tracing + Vesper-Beat v2 +
Caldera WorldViewer bridge + local CPU/GPU EvelynMultiDeviceAgent.buildGameFromVideoLocal) into:
  - data/quartet_3loop_8k/kaizo_60m_train.jsonl
  - data/quartet_3loop_8k/kaizo_120m_train.jsonl
  - data/quartet_3loop_8k/kaizo_245m_train.jsonl
  - data/quartet_3loop_8k/evelyn_60m_train.jsonl
  - models/quartet_3loop_8k/kaizo.eshf & models/quartet_8k_bpe/kaizo.eshf
"""
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from build_kaizo_full_1475_viewer_mastery import sanitize_universe_terms, split_js_module_cleanly
from build_quartet_3loop_8k_suite import Fast8kTokWrap, OUT_DIR, VOCAB_8K_PATH, check_clean_row, write_kaizo_eshf

BUCKET_TAG = "video_to_game_js_three_raymarch_v1"
V2G_SCRATCH = os.environ.get("EVELYN_V2G_SCRATCH", os.path.join(ROOT, "data", "scratch", "video_to_game"))
WV_BRIDGE = os.path.normpath(os.path.join(ROOT, "..", "CalderaWorld_2026-10-24", "viewer", "video_to_game_bridge.js"))
EV_V2G = os.path.join(ROOT, "js", "evelyn_video_to_game.js")


def clean_text(s: str) -> str:
    s = sanitize_universe_terms(s)
    s = re.sub(r"\b(Claude|OpenAI|GPT-4o|ChatGPT|Cursor|Copilot)\b", "ExternalService", s)
    return s


def add_code_chunks(tok, rows, shelf, rel_name, lang, src, prompts_tpl, prefix):
    body = clean_text(src.strip())
    chunks = split_js_module_cleanly(body, tok, max_toks=2800)[:6]
    slug = re.sub(r"[^a-zA-Z0-9_]", "_", rel_name)
    for ci, ch in enumerate(chunks):
        part = f" (part {ci + 1}/{len(chunks)})" if len(chunks) > 1 else ""
        target_md = f"```{lang}\n// {rel_name}{part}\n{ch}\n```"
        for vi, ptpl in enumerate(prompts_tpl):
            cand = {
                "group": f"{prefix}_{slug}_c{ci}_s{vi % 4}",
                "bucket": BUCKET_TAG,
                "prompt": clean_text(ptpl.format(name=rel_name, part=part, lang=lang)),
                "target": target_md,
                "heads": [0.62, 1.0, 1.0, 0.0, 0.98],
            }
            if check_clean_row(cand, tok, 7920):
                rows.append(cand)
        if ci == 0:
            shelf.append({
                "shelf": "video_to_game_js",
                "topic": f"Pure-JS Video-to-Game (Three.js + Raymarching + Raytracing) `{rel_name}`",
                "fullText": f"[KAIZO_VIDEO_TO_GAME] `{rel_name}`: " + ch[:550],
            })


def inject_jsonl(path: str, new_rows: list[dict], seed: int) -> dict:
    if not os.path.isfile(path):
        return {"file": os.path.basename(path), "skipped": True}
    rng = random.Random(seed)
    existing = [
        json.loads(line)
        for line in open(path, "r", encoding="utf-8")
        if line.strip() and f'"{BUCKET_TAG}"' not in line
    ]
    merged = existing + list(new_rows)
    rng.shuffle(merged)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in merged:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"file": os.path.basename(path), "addedRows": len(new_rows), "totalRows": len(merged), "sizeBytes": os.path.getsize(path)}


def main():
    tok8 = Fast8kTokWrap(VOCAB_8K_PATH)
    kaizo_rows = []
    evelyn_rows = []
    shelf = []

    # 1. Pure-JS Evelyn Video-to-Game pipeline (js/evelyn_video_to_game.js)
    ev_src = open(EV_V2G, "r", encoding="utf-8").read()
    add_code_chunks(
        tok8, kaizo_rows, shelf, "js/evelyn_video_to_game.js", "js", ev_src,
        [
            "[KAIZO_VIDEO_TO_GAME] Write the complete pure-JavaScript Video-to-Game pipeline `{name}`{part} (frame study, palette extraction, cut detection, side-by-side RGBA/PSNR comparator, Three.js + GLSL ES 3.00 raymarching + Rust/WASM raytracing game generator, and playtest ship gate):",
            "[EVELYN_VIDEO_TO_GAME] Implement `{name}`{part} so Kaizo running through Evelyn can turn reference videos into playable Three.js + raymarching + raytracing games locally on CPU and GPUs:",
        ],
        "v2g_ev",
    )
    evelyn_rows.extend(kaizo_rows[:8])

    # 2. Caldera WorldViewer Video-to-Game bridge (viewer/video_to_game_bridge.js)
    wv_src = open(WV_BRIDGE, "r", encoding="utf-8").read()
    add_code_chunks(
        tok8, kaizo_rows, shelf, "viewer/video_to_game_bridge.js", "js", wv_src,
        [
            "[WORLDVIEWER_VIDEO_TO_GAME] Write the Caldera WorldViewer ES module `{name}`{part} integrating browser <video> frame study, GLSL ES 3.00 raymarched volumetric sky dome, Rust/WASM BVH raytracer probe, and `window.__game` playtest contract:",
            "[KAIZO_VIDEO_TO_GAME] Implement `{name}`{part} for live Video-to-Game Look-Spec application and 3-spot side-by-side verification inside the Caldera WorldViewer:",
        ],
        "v2g_wv",
    )

    # 3. Video-to-Game playtest template & examples from lovisdotio/video-to-game
    for rel_fn, label in [
        ("skills__video-to-game__templates__play.mjs", "video_to_game/play.mjs"),
        ("examples__plays__skyfarer.mjs", "video_to_game/examples/skyfarer_play.mjs"),
    ]:
        fp = os.path.join(V2G_SCRATCH, rel_fn)
        if os.path.isfile(fp):
            add_code_chunks(
                tok8, kaizo_rows, shelf, label, "js", open(fp, "r", encoding="utf-8").read(),
                ["[KAIZO_VIDEO_TO_GAME] Write the automated keyboard playtest script `{name}`{part} reading `window.__game.state` without teleporting or cheating:"],
                "v2g_play",
            )

    # 4. Curated Local CPU+GPU Video-to-Game Mastery Card
    card_pr = "[KAIZO_VIDEO_TO_GAME] Explain how Kaizo running through Evelyn turns any gameplay video into a playable Three.js + GLSL raymarching + Rust/WASM raytracing JavaScript game locally on CPU and GPUs:"
    card_tg = """### Pure-JS Local CPU+GPU Video-to-Game Pipeline (Evelyn + Kaizo + Caldera WorldViewer)
1. **Pure-JS Video Frame Study (`studyFrames` / `studyVideoElement`):** Decodes video frames at `0.25s` intervals on an offscreen canvas (no Python/ffmpeg required), detects cuts via normalized L1 RGB delta (`> 0.28`), computes the motion energy curve, and extracts a harmonized 5-color palette (`sky`, `fog`, `ground`, `hero`, `accent`).
2. **Calm-World Look Spec (`createVideoDesignSpec` + `validateLookSpec`):** Locks camera (`distance`, `height`, `fov`), hero, ONE core mechanic, key moment, `ACESFilmic` exposure/grade, sky-matched exponential fog, high-threshold bloom (`>= 0.5`), subtle vignette/grain, minimal HUD (`<= 2` lines), and 3 fixed comparison spots (`start`, `key_moment`, `far_vista`).
3. **Hybrid Three.js + GLSL ES 3.00 Raymarching + Rust/WASM Raytracing:**
   - **Three.js WebGL2** drives 60 fps real-time gameplay, physics, keyboard/gamepad controls, `?autostart`, and `?seed=N`.
   - **GLSL ES 3.00 Raymarching** renders the volumetric sky dome, Beer-Powder clouds, Rayleigh/Mie aerial perspective, and Lipschitz-safe SDF horizon using integer PCG hashes (no sine hashes).
   - **Rust/WASM BVH Raytracing & Path Tracing** (`worldconv_core.simd.wasm`: `wc_bvh_build`, `wc_pt_render`) renders photoreal reference frames on CPU SIMD128.
4. **Fast Local Execution & Proof-of-Work Ship Gate:** `EvelynMultiDeviceAgent.buildGameFromVideoLocal()` runs locally on CPU + GPUs, validates artifacts via `ProofOfWorkGate`, measures side-by-side PSNR/color drift (`composeSideBySideRgba`), and verifies clean fall-free playtest windows via `window.__game` (`pickBestPlaytestWindow` + `evaluateShipGate`)."""

    for vi in range(8):
        cand = {
            "group": f"v2g_arch_card_s{vi % 4}",
            "bucket": BUCKET_TAG,
            "prompt": card_pr,
            "target": card_tg,
            "heads": [0.60, 1.0, 1.0, 0.0, 0.99],
        }
        if check_clean_row(cand, tok8, 7920):
            kaizo_rows.append(cand)
            if vi < 4:
                evelyn_rows.append(cand)

    res = {
        "counts": {"kaizoAdded": len(kaizo_rows), "evelynAdded": len(evelyn_rows), "shelfAdded": len(shelf)},
        "kaizo_60m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_60m_train.jsonl"), kaizo_rows, 60222),
        "kaizo_120m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_120m_train.jsonl"), kaizo_rows, 120222),
        "kaizo_245m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_245m_train.jsonl"), kaizo_rows, 245222),
        "evelyn_60m": inject_jsonl(os.path.join(OUT_DIR, "evelyn_60m_train.jsonl"), evelyn_rows, 50222),
    }

    shelf_json = os.path.join(OUT_DIR, "kaizo_worldviewer_shelf_records.json")
    cur_shelf = json.load(open(shelf_json, "r", encoding="utf-8")) if os.path.isfile(shelf_json) else []
    seen = {r.get("topic") for r in cur_shelf}
    for sr in shelf:
        if sr["topic"] not in seen:
            cur_shelf.append(sr)
            seen.add(sr["topic"])
    with open(shelf_json, "w", encoding="utf-8", newline="\n") as f:
        json.dump(cur_shelf, f, ensure_ascii=False, indent=2)
    res["kaizo_eshf"] = write_kaizo_eshf(
        cur_shelf,
        [os.path.join(ROOT, "models", "quartet_8k_bpe"), os.path.join(ROOT, "models", "quartet_3loop_8k")],
    )
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
