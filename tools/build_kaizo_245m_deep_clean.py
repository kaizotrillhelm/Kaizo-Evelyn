#!/usr/bin/env python3
"""tools/build_kaizo_245m_deep_clean.py
Builds Option B's cleaned deep corpus (`data/quartet_compositional_8k/kaizo_245m_deep_clean.jsonl`):
  - Takes all high-value Three.js PBR, dual-cam cinema, songwriting, WebApp, JS, raytracing & tracker rows
    from `data/quartet_3loop_8k/kaizo_245m_train.jsonl`
  - Strips out raw internal WorldViewer module fragment dumps (`Provide ... bud/parts/...`, `Code bud/parts/...`,
    `[WORLDVIEWER_SOURCE]`, `[WORLDVIEWER_MODULE]`, `[WORLDVIEWER]`, `How do you load...`, mannequin leaks,
    and gibberish 3-word synthetic titles `'Gbuwt Gvuj...'` replaced by natural English scene titles!)
  - Merges the 4,661 plain-English compositional rows (`kaizo_comp_train.jsonl`)
  - Enforces 0% overlap with all held-out `prove_tangible_work_gate.js` and `fresh_undone_2026-11-29` prompts,
    0 commercial brand leaks, 0 mannequin stand-ins, and exact `CandOR` casing.
"""
from __future__ import annotations

import json
import random
import re
from pathlib import Path
import build_quartet_compositional_fix as bq

ROOT = Path(__file__).resolve().parent.parent
SRC_245 = ROOT / "data" / "quartet_3loop_8k" / "kaizo_245m_train.jsonl"
COMP_KZ = ROOT / "data" / "quartet_compositional_8k" / "kaizo_comp_train.jsonl"
OUT_CLEAN = ROOT / "data" / "quartet_compositional_8k" / "kaizo_245m_deep_clean.jsonl"

DROP_PREFIXES = (
    "Provide the production JavaScript module",
    "Code `bud/",
    "Code `atlantis/",
    "Code `viewer/",
    "[WORLDVIEWER_SOURCE]",
    "[WORLDVIEWER_MODULE]",
    "[WORLDVIEWER]",
    "How do you load and inspect",
)

CLEAN_TITLES = [
    "Frost Gantry Overlook", "Harbor Lantern Pier", "Obsidian Soundstage", "Subzero Track Turn",
    "Amber Tram Station", "Skyline Synth Atrium", "Glacier Start House", "Starlight Dome Plaza",
    "Copper Foundry Loft", "Emerald Greenhouse Walk", "Basalt Sea Arch", "Midnight Rail Bridge",
    "Alpine Observatory Deck", "Solar Beacon Courtyard", "Acoustic Prism Hall", "Canyon Suspension Span",
]


def main() -> None:
    rng = random.Random(20261129)
    kept: list[dict] = []
    dropped_repo = 0
    dropped_hygiene = 0

    with open(SRC_245, encoding="utf-8") as fh:
        for idx, ln in enumerate(fh):
            r = json.loads(ln)
            pr = bq.fix_candor_case(str(r.get("prompt", "")))
            tg = bq.fix_candor_case(str(r.get("target", "")))
            if not pr or not tg:
                continue
            if pr.startswith(DROP_PREFIXES) or "./bud/parts/" in tg or "../parts/" in tg:
                dropped_repo += 1
                continue
            # Replace synthetic gibberish titles in [THREE_SCENE] / [WEB_APP] with clean English titles
            if pr.startswith("[THREE_SCENE]"):
                m = re.search(r"titled '([^']+)'", pr)
                if m:
                    old_t = m.group(1)
                    new_t = f"{CLEAN_TITLES[idx % len(CLEAN_TITLES)]} {(idx % 29) + 1}"
                    pr = pr.replace(old_t, new_t)
                    tg = tg.replace(old_t, new_t)
            elif pr.startswith("[WEB_APP]"):
                m = re.search(r'headline "([^"]+)"', pr)
                if m:
                    old_h = m.group(1)
                    new_h = f"Atlantis Studio Console {(idx % 41) + 1} Preserves Clean Audio"
                    pr = pr.replace(old_h, new_h)
                    tg = tg.replace(old_h, new_h)

            comb_low = (pr + "\n" + tg).lower()
            if (
                any(bad in comb_low for bad in bq.BANNED_HELDOUT_SUBSTRINGS)
                or pr.strip().lower() in bq.FRESH_PROMPTS_LOWER
                or bq.suite.BANNED_BRAND.search(pr)
                or bq.suite.BANNED_BRAND.search(tg)
                or bq.suite.BANNED_HUMAN.search(pr)
                or bq.suite.BANNED_HUMAN.search(tg)
            ):
                dropped_hygiene += 1
                continue

            r2 = dict(r)
            r2["prompt"] = pr
            r2["target"] = tg
            kept.append(r2)

    comp_rows = [json.loads(ln) for ln in open(COMP_KZ, encoding="utf-8")]
    # Weight compositional rows 2x so plain-English prompts + exact headline/JS/math stay rock-solid alongside deep PBR/cinema/music
    merged = kept + (comp_rows * 2)
    rng.shuffle(merged)

    bq.verify_zero_leakage_and_hygiene("kaizo_245m_deep_clean", merged, is_phillips=False)
    nbytes = bq.write_jsonl(OUT_CLEAN, merged)
    print(
        f"BUILT Option B kaizo_245m_deep_clean.jsonl: {len(merged)} rows ({nbytes / 1e6:.2f} MB) | "
        f"kept_deep={len(kept)} + 2x_comp={len(comp_rows)*2} | dropped_repo={dropped_repo} dropped_hygiene={dropped_hygiene}"
    )


if __name__ == "__main__":
    main()
