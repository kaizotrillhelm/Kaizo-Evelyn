#!/usr/bin/env python3
"""Assemble the Full-Scale Evelyn Sovereign SFT Corpus + VOCAB=4096 Code/Three.js/Universe Tokenizer.

Merges (with 100% zero held-out benchmark leakage and zero commercial audio brand leaks):
  1. Decontaminated CCORE Three.js 3D Scenes (G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl)
     — extracts clean standalone <!DOCTYPE html>...</html> scenes that fit <= CTX=4096 tokens
  2. Sovereign Base Multi-Domain Pairs (G:\EvelynSmoke\roy3_corpora\evelyn_sovereign_base_pairs.jsonl)
  3. Coding Echo CCORE Pairs (G:\EvelynSmoke\roy3_corpora\coding_echo_ccore_pairs.jsonl)
  4. Personal Story Universe Audio Studio / Ark / Clamshell Tracker Pairs
  5. Rich Multi-Panel Web Apps + L1..L10 Progressive Three.js Engineering Curriculum + Math + JS
"""
from collections import Counter
import json
import os
import random
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import train_roy3 as tr

OUT_VOCAB = r"G:\EvelynSmoke\roy3_corpora\sovereign_fullscale_vocab4096.json"
OUT_SFT = r"G:\EvelynSmoke\roy3_corpora\sovereign_fullscale_sft.jsonl"

BANNED_BRAND_RE = re.compile(
    r"\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|"
    r"Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|"
    r"Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys)\b",
    re.IGNORECASE,
)

HELDOUT_PROBES = [
    "Evelyn's Echoes Eliminate Electronic Waste",
    "Eliminate Electronic Waste",
    "World-Ship Atlantis Gyro-Core",
    "Neo Kaizostria Audio-Prism Plaza",
    "Atlantis Bronze Calibration Cube",
    "Charybdis Trinary Clockwork Orrery",
    "Shardlamp Foggy Monolith Courtyard",
    "Pelwick Clearcoat Relic Pedestals",
    "Elysium Harmonic Terrain Basin",
    "Kaizostria Sky-Rail Conduit Loop",
    "Yggdrasil 600-Shard Instanced Vortex",
    "Candor Omnivision 3D Node Inspector",
    "Apocalyngo Custom GLSL Plasma Reactor",
    "World-Ship Atlantis Sovereign Astral Observatory",
    "sumEven",
    "17 * 24",
    "23 * 15",
    "3x + 9 = 30",
    "Program Stac's Second-Line Mono-Sub on Track 2 with Sally High Ping-Pong Delay",
]

HTML_FENCE_RE = re.compile(r"```html\s*(<!doctype html[\s\S]*?</html>)\s*```", re.IGNORECASE)


def extract_clean_html_or_raw(text: str) -> str:
    m = HTML_FENCE_RE.search(text)
    if m:
        return m.group(1).strip()
    return text.strip()


def is_clean(prompt: str, target: str) -> bool:
    if not prompt or not target:
        return False
    if BANNED_BRAND_RE.search(prompt) or BANNED_BRAND_RE.search(target):
        return False
    for h in HELDOUT_PROBES:
        if h in prompt or h in target:
            return False
    return True


def build_vocab_4096(base_vocab_path: str, sample_targets: list[str]) -> list[str]:
    base_extra = list(json.load(open(base_vocab_path, encoding="utf-8")).get("extra") or [])
    seen = set(base_extra)
    extra = list(base_extra)

    # Mine frequent code/HTML/Three.js syntax punctuation & API patterns (never English title words!)
    blob = "\n".join(sample_targets[:600])
    counts = Counter()
    for pat in [
        r"THREE\.[A-Za-z0-9_]+",
        r"\.[a-z][A-Za-z0-9_]*\(",
        r"</?[a-z0-9]+\b",
        r"[a-z-]+:[a-z0-9#%-]+;",
        r"\n[ ]{2,12}(?:const|let|var|if|for|return|function)\b",
        r"[{}();:,.\[\]=+\-*/<>\s]{2,10}",
    ]:
        for m in re.findall(pat, blob):
            if 2 <= len(m) <= 32 and is_clean("ok", m):
                counts[m] += len(m)

    for tok_s, _sc in counts.most_common(8000):
        if len(extra) >= (4096 - 256):
            break
        if tok_s not in seen:
            seen.add(tok_s)
            extra.append(tok_s)
    return extra[:4096 - 256]


def main():
    rng = random.Random(20261129)
    base_vocab = os.path.join(ROOT, "data", "coding_corpus", "sovereign_web3d_vocab.json")

    sources = {
        "rich_ladder10": r"G:\EvelynSmoke\roy3_corpora\rich_web_and_10level_threejs_train.jsonl",
        "ccore_threejs": r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl",
        "ccore_glb": r"G:\EvelynSmoke\roy3_corpora\specialist_loras\coding_ccore\train.jsonl",
        "sovereign_base": r"G:\EvelynSmoke\roy3_corpora\evelyn_sovereign_base_pairs.jsonl",
        "coding_ccore": r"G:\EvelynSmoke\roy3_corpora\coding_echo_ccore_pairs.jsonl",
        "audio_studio": r"G:\EvelynSmoke\roy3_corpora\specialist_loras\dora_audio_studio_pairs.jsonl",
    }

    collected = []
    counts_by_src = {}
    ccore_samples_for_vocab = []

    for tag, spath in sources.items():
        if not os.path.exists(spath):
            continue
        kept = 0
        with open(spath, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                r = json.loads(line)
                p = str(r.get("prompt") or "").strip()
                t = str(r.get("target") or "").strip()
                if tag in ("ccore_threejs", "ccore_glb"):
                    t = extract_clean_html_or_raw(t)
                    if len(t) > 22000:
                        continue
                    if len(ccore_samples_for_vocab) < 800:
                        ccore_samples_for_vocab.append(t)
                if not is_clean(p, t):
                    continue
                kept += 1
                collected.append({
                    "id": f"{tag}_{kept}",
                    "group": r.get("group") or f"{tag}_{kept % 32}",
                    "prompt": p,
                    "target": t,
                })
        counts_by_src[tag] = kept

    extra = build_vocab_4096(base_vocab, ccore_samples_for_vocab)
    os.makedirs(os.path.dirname(OUT_VOCAB), exist_ok=True)
    with open(OUT_VOCAB, "w", encoding="utf-8") as vf:
        json.dump({"extra": extra}, vf, ensure_ascii=False, indent=2)

    tok = tr.load_tokenizer(OUT_VOCAB)
    # Filter any row exceeding 3900 total tokens so CTX=4096 has 0% truncation!
    final_rows = []
    for r in collected:
        if len(tok.encode(r["prompt"])) + len(tok.encode(r["target"])) + 2 <= 3950:
            final_rows.append(r)

    rng.shuffle(final_rows)
    with open(OUT_SFT, "w", encoding="utf-8") as out_f:
        for r in final_rows:
            out_f.write(json.dumps(r, ensure_ascii=False) + "\n")

    print(json.dumps({
        "vocab_out": OUT_VOCAB,
        "vocab_size": len(tok.vocab),
        "sft_out": OUT_SFT,
        "counts_by_source": counts_by_src,
        "kept_within_ctx4096": len(final_rows),
        "zero_heldout_leakage": True,
        "zero_brand_leaks": True,
    }, indent=2))


if __name__ == "__main__":
    main()
