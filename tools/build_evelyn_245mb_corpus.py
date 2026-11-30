#!/usr/bin/env python3
"""tools/build_evelyn_245mb_corpus.py
Builds the Stage-3 ~245 MB ROY3 Evelyn Sovereign training dataset (48,000 clean rows),
Zero-RAM CRC32 .eshf shelf, and Runpod A100 bundle for:
  evelyn_245m.roy3 (VOCAB=1024, CTX=2048, D=1280, L=18, H=20, HID=3744, kvHeads=4,
                    trainLoops=3, Banach LOOPX gamma=0.75, ReLU^2, NHEADS=5 -> 245,396,042 bytes = 245.40 MB,
                    54 effective depth passes, ~874M effective 3-loop parameters).

Key Upgrades over Stage-2 60MB Corpus:
  1. Eliminates syllable-soup nonce titles ('Spoaite'/'Eouive') — 100% clean natural capitalized,
     apostrophe, and hyphenated English copy titles so raw base induction heads learn crisp copying!
  2. Full dense 2-digit carry multiplication + linear algebra coverage (0 held-out overlap).
  3. Balanced 7 Evelyn Humanitarian/Medicine/Water/Sensors/Poverty/Access/Mesh pillars +
     Mandatory CCORE Three.js mix + Universe 33-Synth + Cross-Quartet Verbatim & Caren foundations.
  4. 0% overlap with prove_tangible_work_gate.js or eval_evelyn_all_features_1to5.js held-out probes.
"""
import json
import os
import random
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import build_trinity_20mb_runpod_corpora as base
import build_ec_60mb_corpora as ec60
import build_evelyn_skill_lora_suite as lora_builder
from build_animated_show_generalist_corpus import gen_generalist_animated_show_rows

OUT_DIR = os.path.join(ROOT, "data", "evelyn_245mb")
MODEL_DIR = os.path.join(ROOT, "models", "evelyn_245mb")
VOCAB_PATH = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")


def build_clean_webapp_pool(rng: random.Random, count: int) -> list[dict]:
    seen = set()
    raw = base.gen_webapp_rows(rng, count, [0.40, 1.0, 1.0, 0.0, 1.0])
    out = []
    for idx, r in enumerate(raw):
        title = lora_builder.make_clean_copy_title(rng, seen, allow_possessive=True, allow_hyphen=True)
        m_old = re.search(r'headline "([^"]+)"', r["prompt"])
        old_t = m_old.group(1) if m_old else ""
        p = r["prompt"].replace(f'"{old_t}"', f'"{title}"')
        t = r["target"].replace(old_t, title).replace("Candor modules", "CandOR modules")
        if lora_builder.strict_clean(p, t):
            out.append({"prompt": p, "target": t, "heads": [0.40, 1.0, 1.0, 0.0, 1.0], "group": f"web245_{idx % 24}", "bucket": "frugal_code_fab"})
    return out


def build_clean_three_pool(rng: random.Random, count_each: int) -> list[dict]:
    seen = set()
    raw = base.gen_threejs_webgl_rows(rng, count_each, [0.45, 1.0, 1.0, 0.0, 1.0])
    out = []
    for idx, r in enumerate(raw):
        title = lora_builder.make_clean_copy_title(rng, seen, allow_possessive=False, allow_hyphen=True)
        m_old = re.search(r"titled '([^']+)'", r["prompt"])
        old_t = m_old.group(1) if m_old else ""
        p = r["prompt"].replace(f"'{old_t}'", f"'{title}'")
        t = r["target"].replace(old_t, title)
        if lora_builder.strict_clean(p, t):
            out.append({"prompt": p, "target": t, "heads": [0.45, 1.0, 1.0, 0.0, 1.0], "group": f"three245_{idx % 24}", "bucket": "frugal_code_fab"})
    return out


def main():
    rng = random.Random(20261128245)
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_DIR, exist_ok=True)

    if not os.path.isfile(VOCAB_PATH):
        ec60.build_vocab_1024()
    tok = base.load_tokenizer(VOCAB_PATH)
    assert len(tok.vocab) == 1024

    ccore_rows, ccore_counts = base.load_ccore_threejs_clean(tok, max_tokens=1850, limit_per_src=250)
    ccore_clean = [
        {"prompt": r["prompt"], "target": r["target"], "heads": r["heads"], "group": r["group"], "bucket": "frugal_code_fab"}
        for r in ccore_rows if lora_builder.strict_clean(r["prompt"], r["target"])
    ]
    assert len(ccore_clean) >= 60, f"CCORE mix required, got {len(ccore_clean)}"

    # Build rich Pillar 1 + Generalist Animated Show / Compositional 3D Execution (Default ON for No-LoRA Animated Shows!)
    p1_web = build_clean_webapp_pool(rng, 3200)
    p1_anim_shows = [
        dict(r, bucket="frugal_code_fab")
        for r in gen_generalist_animated_show_rows(rng, tok, count=1800)
        if lora_builder.strict_clean(r["prompt"], r["target"])
    ]
    p1_three_webgl = p1_anim_shows[:1500] + build_clean_three_pool(rng, 900)
    p1_three_extra = [
        dict(r, heads=[0.45, 1.0, 1.0, 0.0, 1.0], bucket="frugal_code_fab")
        for r in lora_builder.build_threejs_lora_rows(rng) if r["prompt"].startswith(("[KAIZO_PBR]", "[CINEMA]"))
    ] * 3
    p1_code = [
        dict(r, heads=[0.35, 1.0, 1.0, 0.0, 0.0], bucket="frugal_code_fab")
        for r in lora_builder.build_frugal_code_lora_rows(rng)
    ] * 4
    p1_math = [
        dict(r, heads=[0.30, 0.0, 0.0, 0.0, 0.0], bucket="frugal_code_fab")
        for r in lora_builder.build_math_algebra_lora_rows(rng)
    ] * 3
    p1_cross = [
        dict(r, heads=[0.30, 1.0, 1.0, 0.5, 1.0], bucket="frugal_code_fab")
        for r in lora_builder.build_universe_synth_cross_lora_rows(rng)
    ] * 2

    p1_guaranteed = ccore_clean + p1_math[:4200] + p1_code[:2400] + p1_web[:3000] + p1_three_webgl[:3000] + p1_three_extra[:700] + p1_cross[:1200]

    # Collect Pillars 2..7 across 5 RNG seeds for wide numerical coverage (0 held-out overlap)
    by_pillar = {
        "field_medicine": [],
        "water_ag_energy": [],
        "junk_sensors_nav": [],
        "poverty_shields": [],
        "socratic_access": [],
        "mesh_ark_charter": [],
    }
    shelf_records = None
    for s_i in range(5):
        sub_rows, s_recs, _ = base.build_evelyn_dataset(tok, ccore_rows, random.Random(245000 + s_i))
        if shelf_records is None:
            shelf_records = s_recs
        for r in sub_rows:
            bk = r.get("bucket")
            if bk in by_pillar and lora_builder.strict_clean(r["prompt"], r["target"]):
                rc = dict(r)
                rc["prompt"] = re.sub(r"\bCandor\b", "CandOR", rc["prompt"])
                rc["target"] = re.sub(r"\bCandor\b", "CandOR", rc["target"])
                by_pillar[bk].append(rc)

    # Also fold in the extra held-out-safe parameter sweeps from lora_builder
    dom_extra = lora_builder.build_domain_pillars_from_evelyn(tok, ccore_rows, rng)
    for r in dom_extra["lora_field_medicine"]:
        by_pillar["field_medicine"].append(dict(r, heads=[0.35, 1.0, 1.0, 1.0, 0.0], bucket="field_medicine"))
    for r in dom_extra["lora_water_energy_sensors"]:
        by_pillar["water_ag_energy"].append(dict(r, heads=[0.30, 1.0, 1.0, 0.0, 0.0], bucket="water_ag_energy"))

    total_rows = 48000
    quotas = base.hamilton_quotas({
        "frugal_code_fab": 0.36,
        "field_medicine": 0.18,
        "water_ag_energy": 0.14,
        "junk_sensors_nav": 0.12,
        "poverty_shields": 0.09,
        "socratic_access": 0.06,
        "mesh_ark_charter": 0.05,
    }, total_rows)

    selected = []
    actual = {}
    for k, need in sorted(quotas.items()):
        if k == "frugal_code_fab":
            if len(p1_guaranteed) >= need:
                part = p1_guaranteed[:need]
            else:
                part = p1_guaranteed + base.sample_bucket(p1_web + p1_three_webgl + p1_code, need - len(p1_guaranteed), rng)
        else:
            part = base.sample_bucket(by_pillar[k], need, rng)
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)

    rng.shuffle(selected)
    train_path = os.path.join(OUT_DIR, "evelyn_245m_train.jsonl")
    aud = base.audit_and_write_jsonl("evelyn_245m", selected, tok, train_path)
    assert aud["overlong_dropped"] == 0, aud
    assert aud["rows_written"] == total_rows, aud

    # Write evelyn_245m.eshf + copy vocab
    rec_json = os.path.join(OUT_DIR, "evelyn_245m_shelf_records.json")
    with open(rec_json, "w", encoding="utf-8") as f:
        json.dump(shelf_records, f, ensure_ascii=False, indent=2)
    eshf_out = os.path.join(MODEL_DIR, "evelyn_245m.eshf")
    subprocess.run([
        "node", "-e",
        "const fs=require('fs'), LR=require(process.argv[1]);"
        "const recs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
        "fs.writeFileSync(process.argv[3], Buffer.from(LR.buildEshfBuffer(recs)));",
        os.path.join(ROOT, "js", "evelyn_lock_ring.js"), rec_json, eshf_out
    ], check=True)
    with open(VOCAB_PATH, "rb") as vf, open(os.path.join(MODEL_DIR, "quartet_60mb_vocab1024.json"), "wb") as out_vf:
        out_vf.write(vf.read())

    spec = {
        "stage": "STAGE_3_EVELYN_245MB_SOVEREIGN",
        "target_roy3_spec": {
            "VOCAB": 1024, "CTX": 2048, "D": 1280, "L": 18, "H": 20, "HID": 3744,
            "kvHeads": 4, "trainLoops": 3, "banachAlign": True, "banachGamma": 0.75,
            "relu2": True, "NHEADS": 5, "exactBytes": 245396042, "exactMB": 245.40,
            "effectiveLayers": 54, "effective3LoopParamsApprox": 874000000
        },
        "ccore_sources": ccore_counts,
        "quotas": quotas,
        "actual": actual,
        "audit": aud,
        "eshf_bytes": os.path.getsize(eshf_out),
    }
    with open(os.path.join(OUT_DIR, "evelyn_245m_manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(spec, mf, indent=2)
    print(json.dumps(spec, indent=2))


if __name__ == "__main__":
    main()
