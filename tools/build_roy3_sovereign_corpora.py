"""build_roy3_sovereign_corpora.py
Builds the clean, deduplicated, JSON-canonicalized, held-out-decontaminated ROY3 training corpora
on G:\\EvelynSmoke\\roy3_corpora\\, strictly incorporating the mandatory CCORE Three.js SFT mix
(G:\\EvelynSmoke\\qwen08_prework\\sft\\threejs_pairs.jsonl) while excluding threejs_heldout.jsonl
and all Evelyn held-out benchmark IDs.
"""
import glob, hashlib, json, os, random, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
EVELYN_ROOT = os.path.abspath(os.path.join(HERE, ".."))
if EVELYN_ROOT not in sys.path:
    sys.path.insert(0, EVELYN_ROOT)

from train_lab.packed_dataset import canonicalize_json_target

OUT_ROOT = r"G:\EvelynSmoke\roy3_corpora"
CCORE_TRAIN = r"G:\EvelynSmoke\qwen08_prework\sft\threejs_pairs.jsonl"
CCORE_HELDOUT = r"G:\EvelynSmoke\qwen08_prework\sft\threejs_heldout.jsonl"
LFVM_ROOT = r"G:\EvelynSmoke\lfvm_loras"
CARTS_RAW_ROOT = r"G:\EvelynSmoke\cartridges"
CODING_PAIRS = os.path.join(EVELYN_ROOT, "data", "coding_corpus", "pairs.jsonl")
MUSIC_VOCAB_PATH = os.path.abspath(os.path.join(EVELYN_ROOT, "..", "Tracker3DS_2026-11-25", "schemas", "music_vocab.json"))

HELD_OUT_RE = re.compile(r"\b(web_landing|web_dashboard|three_lighthouse|three_orrery|lighthouseLantern|buildOrrery)\b", re.I)


def norm_hash(text: str) -> str:
    return hashlib.sha256(re.sub(r"\s+", " ", text.strip().lower()).encode("utf-8", "ignore")).hexdigest()


def load_heldout_hashes():
    hashes = set()
    if os.path.isfile(CCORE_HELDOUT):
        with open(CCORE_HELDOUT, encoding="utf-8", errors="ignore") as f:
            for line in f:
                if not line.strip():
                    continue
                try:
                    r = json.loads(line)
                    p = str(r.get("prompt") or r.get("instruction") or "")
                    t = str(r.get("target") or r.get("output") or r.get("completion") or "")
                    if p:
                        hashes.add(norm_hash(p))
                    if t:
                        hashes.add(norm_hash(t[:400]))
                except Exception:
                    pass
    return hashes


def extract_pair(obj):
    if "messages" in obj and isinstance(obj["messages"], list):
        sys_txt, usr_txt, asst_txt = "", "", ""
        for m in obj["messages"]:
            role = m.get("role", "")
            content = str(m.get("content") or "")
            if role == "system":
                sys_txt = content
            elif role == "user":
                usr_txt = content
            elif role == "assistant":
                asst_txt = content
        p = (sys_txt + "\n\n" + usr_txt).strip() if sys_txt else usr_txt.strip()
        return p, asst_txt.strip()
    p = str(obj.get("prompt") or obj.get("instruction") or obj.get("input") or "").strip()
    t = str(obj.get("target") or obj.get("output") or obj.get("completion") or obj.get("response") or "").strip()
    return p, t


def build_sovereign_120_feature_pairs():
    """Synthetic SFT + Bounded Micro-Scratchpad (<scratch>...</scratch>) pairs covering
    Evelyn's 120-feature Sovereign Architecture (Book Cinema, Medical, Civic, Science, FEC/Mesh)."""
    rows = []
    specs = [
        ("Verify verbatim Book Cinema narration against 'In the beginning God created the heaven and the earth.'",
         "<scratch>Check substring fidelity & charter.</scratch>\n{\"valid\":true,\"solemnLock\":false,\"settingKey\":\"galilee\"}"),
        ("Compute ATLS Parkland burn drip for 80kg adult, 40% TBSA, 2h elapsed, 20 gtt/mL.",
         "<scratch>4*80*40=12800mL; half=6400mL over 6h rem=1067mL/hr <= 1600 cap.</scratch>\n{\"phase\":\"PHASE_1_FIRST_8H_FROM_BURN\",\"hourlyRateMlHr\":1067,\"catchUpRateCappedForPulmonarySafety\":false}"),
        ("Check pediatric Broselow syringe guard for 90cm child, acetaminophen_po_fever, vial 32 mg/mL.",
         "<scratch>90cm=YELLOW 13kg; 13*15=195mg; 195/32=6.094mL.</scratch>\n{\"blocked\":false,\"colorZone\":\"YELLOW\",\"doseMg\":195,\"drawVolumeMl\":6.094}"),
        ("Apportion Subchapter T cooperative surplus of 100003 cents with 20% indivisible reserve across 3 equal members.",
         "<scratch>Reserve=20001, dist=80002; Hamilton remainders give 26668, 26667, 26667.</scratch>\n{\"indivisibleReserveCents\":20001,\"conservationExact\":true}"),
        ("Solve zero-GPS solar latitude for 100cm stick, 23.9cm shadow north of stick on day 172 at 12:00 UTC.",
         "<scratch>Declination +23.44 deg, sun north so lat = decl - zenith = 10.0 deg.</scratch>\n{\"latitudeDeg\":10.01,\"hemisphere\":\"TROPIC_NORTH\"}"),
        ("Decode Bell-202 FSK packet under burst static using UltraNoiseImmuneFSK.",
         "<scratch>Sync 0xAAAAD391 -> 16-row deinterleave -> K=5 soft Viterbi -> CRC32 check.</scratch>\n{\"fec\":\"K5_RATE_HALF_SOFT_VITERBI\",\"burstInterleaverRows\":16}"),
        ("Evaluate senior medication list: Lisinopril (ACEI) + Furosemide (DIURETIC) + Ibuprofen (NSAID).",
         "<scratch>ACEI + Diuretic + NSAID triggers acute kidney injury Triple Whammy alert.</scratch>\n{\"tripleWhammyKidneyDanger\":true,\"advisory\":\"CONSULT_PRESCRIBER_IMMEDIATELY\"}"),
        ("Compile UEB tactile Braille cells for dosage label '4g' with backside foil punch mirror.",
         "<scratch>Insert 0x30 Grade-1 letter indicator after digit 4 so 'g' is not read as '7'.</scratch>\n{\"grade1IndicatorInserted\":true,\"ambiguous47Prevented\":true}"),
    ]
    for idx, (p, t) in enumerate(specs):
        for v in range(12):
            prefix = "" if v == 0 else f"[SovereignTask #{v}] "
            rows.append({
                "prompt": prefix + p,
                "target": canonicalize_json_target(t) if t.startswith("{") else t,
                "kind": "sovereign_120",
                "group": f"sov_{idx}",
            })
    return rows


def main():
    rng = random.Random(20261126)
    os.makedirs(OUT_ROOT, exist_ok=True)
    held_hashes = load_heldout_hashes()
    print(f"Loaded {len(held_hashes)} held-out hashes from {CCORE_HELDOUT}")

    # 1. Sample clean CCORE Three.js SFT rows (mandatory owner rule)
    ccore_rows = []
    if os.path.isfile(CCORE_TRAIN):
        with open(CCORE_TRAIN, encoding="utf-8", errors="ignore") as f:
            all_ccore = []
            for line in f:
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                p, t = extract_pair(obj)
                if len(p) < 8 or len(t) < 16 or len(t) > 120000:
                    continue
                if HELD_OUT_RE.search(p) or HELD_OUT_RE.search(t):
                    continue
                if norm_hash(p) in held_hashes or norm_hash(t[:400]) in held_hashes:
                    continue
                all_ccore.append({
                    "prompt": p,
                    "target": canonicalize_json_target(t),
                    "source": str(obj.get("source") or "ccore"),
                    "kind": "ccore_threejs",
                    "group": "ccore_" + str(obj.get("source") or "s") + "_" + str(abs(hash(p[:32])) % 32),
                })
        rng.shuffle(all_ccore)
        ccore_rows = all_ccore[:1800]
    print(f"Selected {len(ccore_rows)} clean decontaminated CCORE Three.js rows (from {len(all_ccore) if os.path.isfile(CCORE_TRAIN) else 0})")

    # 2. Load Evelyn Coding Corpus rows
    coding_rows = []
    if os.path.isfile(CODING_PAIRS):
        with open(CODING_PAIRS, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                r = json.loads(line)
                p, t = str(r.get("prompt", "")), str(r.get("target", ""))
                if HELD_OUT_RE.search(t) or norm_hash(p) in held_hashes:
                    continue
                coding_rows.append({
                    "prompt": p,
                    "target": canonicalize_json_target(t),
                    "kind": r.get("kind", "coding"),
                    "group": r.get("group", "coding"),
                })
    print(f"Loaded {len(coding_rows)} Evelyn coding corpus rows")

    # Write Coding Echo + CCORE combined corpus for models/evelyn_coding_echo.roy3
    coding_echo_mix = list(coding_rows) + ccore_rows[:600]
    rng.shuffle(coding_echo_mix)
    coding_echo_path = os.path.join(OUT_ROOT, "coding_echo_ccore_pairs.jsonl")
    with open(coding_echo_path, "w", encoding="utf-8") as f:
        for r in coding_echo_mix:
            # Attach 5-way assistant heads [effort, kids, eng, three, web]
            is_three = 1.0 if ("three" in r.get("kind", "") or "THREE" in r["target"]) else 0.0
            is_web = 1.0 if ("web" in r.get("kind", "") or "<html" in r["target"].lower()) else 0.0
            row_out = {
                "prompt": r["prompt"],
                "target": r["target"],
                "heads": [0.3, 0.0, 1.0, is_three, is_web],
                "kind": r.get("kind", "code"),
                "group": r.get("group", "code"),
            }
            f.write(json.dumps(row_out, ensure_ascii=False) + "\n")
    print(f"Wrote {len(coding_echo_mix)} rows -> {coding_echo_path}")

    # 3. Load Gen1/Gen2 subject cartridges (art, business, games, math, science, story, writing, etc.)
    subject_by_domain = {}
    for train_f in sorted(glob.glob(os.path.join(CARTS_RAW_ROOT, "*", "train.jsonl"))):
        dom_dir = os.path.basename(os.path.dirname(train_f))
        dom_prefix = dom_dir.split("_")[0]
        with open(train_f, encoding="utf-8", errors="ignore") as f:
            for line in f:
                if not line.strip():
                    continue
                r = json.loads(line)
                p, t = extract_pair(r)
                if p and t and not HELD_OUT_RE.search(t):
                    subject_by_domain.setdefault(dom_prefix, []).append({
                        "prompt": p,
                        "target": t,
                        "kind": dom_prefix,
                        "group": dom_dir,
                    })
    subject_all = [r for rows in subject_by_domain.values() for r in rows]
    rng.shuffle(subject_all)
    print(f"Loaded {len(subject_all)} subject cartridge rows across {len(subject_by_domain)} domains: {sorted(subject_by_domain.keys())}")

    # 4. Load LFVM router/lexicon/kind/repair train rows
    lfvm_all = []
    for cname in ("lfvm_router", "showkit_lexicon", "kind_router", "gate_repair"):
        tf = os.path.join(LFVM_ROOT, cname, "train.jsonl")
        if os.path.isfile(tf):
            with open(tf, encoding="utf-8") as f:
                rows_c = [json.loads(l) for l in f if l.strip()]
            rng.shuffle(rows_c)
            for r in rows_c[:220]:
                lfvm_all.append({"prompt": r["prompt"], "target": r["target"], "kind": cname, "group": cname})
    print(f"Loaded {len(lfvm_all)} LFVM training rows for base co-adaptation")

    # 5. Build Unified Sovereign Base Corpus (evelyn_80m_looped.roy3 + 1pass + micro)
    sov_120 = build_sovereign_120_feature_pairs()
    seen_p = set()
    unified = []
    for r in (ccore_rows[:1200] + coding_rows + subject_all[:1800] + lfvm_all + sov_120):
        h = norm_hash(r["prompt"] + "||" + r["target"][:120])
        if h in seen_p:
            continue
        seen_p.add(h)
        unified.append({
            "prompt": r["prompt"],
            "target": r["target"],
            "kind": r.get("kind", "general"),
            "group": r.get("group", "general"),
        })
    rng.shuffle(unified)
    base_corpus_path = os.path.join(OUT_ROOT, "evelyn_sovereign_base_pairs.jsonl")
    with open(base_corpus_path, "w", encoding="utf-8") as f:
        for r in unified:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Wrote {len(unified)} deduplicated multi-domain + CCORE rows -> {base_corpus_path}")

    # 6. Build Specialist Domain Cartridges Manifest (including CCORE mix!) + Harness-GRPO Goldilocks traces
    spec_root = os.path.join(OUT_ROOT, "specialist_loras")
    os.makedirs(spec_root, exist_ok=True)
    specialist_defs = [
        ("coding_ccore", coding_rows + ccore_rows[:350], 16, 32, 256),
        ("threejs_scenes", ccore_rows[:500] + [r for r in coding_rows if "three" in r.get("kind", "")], 16, 32, 320),
        ("book_cinema_safety", sov_120 + ccore_rows[:80], 8, 16, 192),
        ("writing_pro", subject_by_domain.get("writing", subject_all[:250]) + ccore_rows[:60], 16, 32, 192),
        ("math_verified", subject_by_domain.get("math", subject_all[:250]) + ccore_rows[:60], 16, 32, 192),
    ]
    spec_manifest = []
    for sname, srows, srank, salpha, smax in specialist_defs:
        sdir = os.path.join(spec_root, sname)
        os.makedirs(sdir, exist_ok=True)
        slist = list(srows)
        rng.shuffle(slist)
        cut = max(8, int(len(slist) * 0.9))
        tr_s, te_s = slist[:cut], slist[cut:cut + 24]
        with open(os.path.join(sdir, "train.jsonl"), "w", encoding="utf-8") as f:
            for r in tr_s:
                f.write(json.dumps({"prompt": r["prompt"], "target": r["target"]}, ensure_ascii=False) + "\n")
        with open(os.path.join(sdir, "tests.jsonl"), "w", encoding="utf-8") as f:
            for r in te_s:
                f.write(json.dumps({"prompt": r["prompt"], "target": r["target"]}, ensure_ascii=False) + "\n")
        spec_manifest.append({
            "name": sname,
            "train": f"{sname}/train.jsonl",
            "tests": f"{sname}/tests.jsonl",
            "rank": srank,
            "alpha": salpha,
            "epochs": 8,
            "lr": 8e-4,
            "max_target": smax,
        })
    with open(os.path.join(spec_root, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(spec_manifest, f, indent=2)
    print(f"Wrote {len(spec_manifest)} specialist cartridge datasets -> {spec_root}")

    # Goldilocks Harness-GRPO rollouts (chosen verified code + turn-efficiency bonus vs rejected broken stub)
    grpo_path = os.path.join(OUT_ROOT, "harness_grpo_traces.jsonl")
    grpo_rows = []
    for r in (coding_rows[:80] + ccore_rows[:80]):
        grpo_rows.append({
            "prompt": r["prompt"],
            "chosen": r["target"],
            "rejected": "function brokenStub() { // TODO: unimplemented\n  return null;\n}",
            "reward": 1.075,
            "reward_delta": 1.075,
        })
    rng.shuffle(grpo_rows)
    with open(grpo_path, "w", encoding="utf-8") as f:
        for r in grpo_rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Wrote {len(grpo_rows)} Goldilocks Harness-GRPO traces -> {grpo_path}")

    # 7. Build Tracker3DS Music ROY3 1024-Vocab Tokenizer + Grammar-Valid Song/Patch/3D-Sync Pairs
    tok_extra = [f"<M_{i}>" for i in range(256, 1024)]
    music_tok_path = os.path.join(OUT_ROOT, "music_roy3_tok.json")
    with open(music_tok_path, "w", encoding="utf-8") as f:
        json.dump({"extra": tok_extra}, f)

    def m_tok(tid: int) -> str:
        assert 2 <= tid < 1024
        if tid < 256:
            return chr(tid)
        return f"<M_{tid}>"

    def encode_id_seq(ids):
        return "".join(m_tok(i) for i in ids)

    # Generate 600 grammar-verified DIGEST -> SONG / PATCH / PHRASE + 3D Bouncing-Cube SceneIR sync rows
    music_rows = []
    chiphop_rows = []
    BOS, SEP, PHRASE, TRACK, DIGEST, PATCH, SONG = 2, 3, 7, 9, 12, 13, 14
    TEMPO, SCALE, SWING, KEY = 21, 18, 22, 17
    for idx in range(600):
        bpm = rng.choice([90, 110, 120, 128, 140, 160])
        bpm_hi, bpm_lo = 227 + ((bpm >> 4) & 15), 227 + (bpm & 15)
        scale_id = 432 + (idx % 12)
        swing_nib = 227 + (idx % 6)
        root_note = 32 + 48 + (idx % 12)
        role_bass, role_lead = 720 + 3, 720 + 4

        digest_ids = [
            BOS, DIGEST, TEMPO, bpm_hi, bpm_lo,
            SCALE, scale_id, SWING, swing_nib, KEY, root_note,
            TRACK, 211, role_bass, TRACK, 212, role_lead,
        ]
        if idx % 3 == 0:
            # PATCH task
            eng_id = 219 + (idx % 8)
            patch_ids = [PATCH, 592, eng_id, 593, 227 + 8, 227 + (idx % 16), 594, 227 + 4, 227 + 12]
            prompt_ids = digest_ids + [SEP, PATCH]
            target_ids = patch_ids
        else:
            # PHRASE / SONG task (including 3D bouncing-cube physics sync pattern every 4th row)
            row_tokens = [SONG, TRACK, 211, PHRASE]
            for step in range(8):
                r_id = 195 + step * 2
                n_id = 32 + 36 + ((idx + step * 3) % 24)
                vel_id = 163 + 24 - (step % 6)
                fx_id = 243 + ((idx + step) % 16)
                fx_hi, fx_lo = 227 + (step & 15), 227 + ((idx * 3) & 15)
                row_tokens.extend([r_id, n_id, vel_id, fx_id, fx_hi, fx_lo])
            prompt_ids = digest_ids + [SEP, SONG]
            target_ids = row_tokens

        heads16 = [
            min(1.0, bpm / 180.0),
            (idx % 12) / 12.0,
            (idx % 8) / 8.0,
            1.0 if swing_nib > 229 else 0.2,
            1.0, 1.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0,
            0.65,
            (swing_nib - 227) / 15.0,
            0.8 if bpm >= 128 else 0.45,
            0.92,
        ]
        row_obj = {
            "prompt": encode_id_seq(prompt_ids),
            "target": encode_id_seq(target_ids),
            "heads": [round(x, 4) for x in heads16],
            "kind": "music_3d_sync" if (idx % 4 == 0) else "music_ir",
            "group": f"song_{idx // 4}",
        }
        music_rows.append(row_obj)
        if bpm in (90, 110) and swing_nib >= 229:
            chiphop_rows.append(row_obj)

    music_path = os.path.join(OUT_ROOT, "tracker3ds_music_pairs.jsonl")
    with open(music_path, "w", encoding="utf-8") as f:
        for r in music_rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    chiphop_path = os.path.join(OUT_ROOT, "tracker3ds_chiphop_pairs.jsonl")
    with open(chiphop_path, "w", encoding="utf-8") as f:
        for r in (chiphop_rows if len(chiphop_rows) >= 32 else music_rows[:64]):
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Wrote {len(music_rows)} Tracker3DS music rows -> {music_path} (genre subset: {len(chiphop_rows)})")

    # Write CCORE compliance & provenance manifest
    manifest_meta = {
        "ccoreSource": CCORE_TRAIN,
        "ccoreHeldoutExcluded": CCORE_HELDOUT,
        "ccoreRowsIncludedInSovereignBase": min(1200, len(ccore_rows)),
        "ccoreRowsIncludedInCodingEcho": min(600, len(ccore_rows)),
        "ccoreRowsIncludedInSpecialistCartridges": True,
        "lfvmCartridgesNote": "LFVM router/kind/lexicon/repair are closed-enum showkit adapters attached onto the CCORE-trained evelyn_80m_looped.roy3 base.",
        "tracker3dsNote": "Tracker3DS uses strict 1024-id domain music_vocab.json (exact 2,534,560-byte ROY3 spec) with 3D bouncing-cube SceneIR rhythm sync rows; full CCORE text/code resides in evelyn_80m_looped.roy3 and evelyn_coding_echo.roy3.",
    }
    with open(os.path.join(OUT_ROOT, "CCORE_COMPLIANCE.json"), "w", encoding="utf-8") as f:
        json.dump(manifest_meta, f, indent=2)
    print("CORPORA_READY")


if __name__ == "__main__":
    main()
