#!/usr/bin/env python3
"""Build a stratified, zero-leak 6,000-row Kaizo 60MB test dataset from data/quartet_60mb/kaizo_train.jsonl
covering all 6 Kaizo pillars, all 3 CCORE Three.js sources, and all 5 tangible physical work gate suites
for <20-minute seed-paired 60MB KAIZOANNA vs Baseline A/B evaluation on local RTX 3090."""
import collections
import json
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_PATH = os.path.join(ROOT, "data", "quartet_60mb", "kaizo_train.jsonl")
OUT_DIR = os.path.join(ROOT, "data", "kaizoanna_60mb_test")
OUT_PATH = os.path.join(OUT_DIR, "kaizoanna_test_6k.jsonl")

FORBIDDEN_PROBES = [
    "Evelyn's Echoes Eliminate Electronic Waste",
    "Eliminate Electronic Waste",
    "World-Ship Atlantis Gyro-Core",
    "Neo Kaizostria Audio-Prism Plaza",
    "sumEven",
    "17 * 24",
    "23 * 15",
    "3x + 9 = 30",
    "Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay.",
]

TAG_QUOTAS = {
    "[THREE_SCENE]": 950,
    "[CCORE_THREEJS_SNIPPET]": 250,
    "[KAIZO_PBR]": 120,
    "[WEB_APP]": 850,
    "[CODE_JS]": 800,
    "[MATH]": 1250,
    "[TRACKER_LLM]": 750,
    "[POP_HIT]": 260,
    "[CAREN_HOOK]": 180,
    "[CLASSICAL_COMP]": 160,
    "[SONG_MODES]": 140,
    "[STANDARD_SONGCRAFT]": 40,
    "[CINEMA]": 120,
    "[PROC_ART]": 60,
    "[MCP_TOOL]": 70,
}


def get_tag(prompt: str) -> str:
    if prompt.startswith("[") and "]" in prompt:
        return prompt.split("]", 1)[0] + "]"
    return "[OTHER]"


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    rng = random.Random(20261129)
    by_tag = collections.defaultdict(list)
    ccore_needed = {
        "ccore/ThreeJS-3D-Scenes": [],
        "ccore/ThreeJS-3D-Scenes-v2": [],
        "ccore/ThreeJS-3D-GLB-Assets": [],
    }

    with open(SRC_PATH, encoding="utf-8") as f:
        for raw_line in f:
            raw_line = raw_line.strip()
            if not raw_line:
                continue
            if any(p in raw_line for p in FORBIDDEN_PROBES):
                continue
            row = json.loads(raw_line)
            tag = get_tag(row.get("prompt", ""))
            by_tag[tag].append(row)
            if "ccore/ThreeJS-3D-Scenes-v2" in raw_line:
                ccore_needed["ccore/ThreeJS-3D-Scenes-v2"].append(row)
            elif "ccore/ThreeJS-3D-Scenes" in raw_line:
                ccore_needed["ccore/ThreeJS-3D-Scenes"].append(row)
            if "ccore/ThreeJS-3D-GLB-Assets" in raw_line:
                ccore_needed["ccore/ThreeJS-3D-GLB-Assets"].append(row)

    selected = []
    seen_keys = set()

    # Ensure all 3 CCORE Three.js sources are explicitly included first
    for src_name, pool in ccore_needed.items():
        rng.shuffle(pool)
        for r in pool[:12]:
            key = (r.get("prompt", ""), r.get("target", "")[:120])
            if key not in seen_keys:
                seen_keys.add(key)
                selected.append(r)

    for tag, quota in TAG_QUOTAS.items():
        pool = list(by_tag.get(tag, []))
        rng.shuffle(pool)
        added = 0
        for r in pool:
            if added >= quota:
                break
            key = (r.get("prompt", ""), r.get("target", "")[:120])
            if key in seen_keys:
                continue
            seen_keys.add(key)
            selected.append(r)
            added += 1

    rng.shuffle(selected)
    with open(OUT_PATH, "w", encoding="utf-8") as out:
        for r in selected:
            out.write(json.dumps(r, ensure_ascii=False) + "\n")

    raw_out = open(OUT_PATH, encoding="utf-8").read()
    leaks = [p for p in FORBIDDEN_PROBES if p in raw_out]
    assert not leaks, f"Leak detected: {leaks}"
    tag_counts = collections.Counter(get_tag(r["prompt"]) for r in selected)
    print(f"Wrote {len(selected)} rows -> {OUT_PATH} ({os.path.getsize(OUT_PATH)/1e6:.2f} MB)")
    print("Tag breakdown:", dict(tag_counts.most_common()))


if __name__ == "__main__":
    main()
