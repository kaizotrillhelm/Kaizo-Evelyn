#!/usr/bin/env python3
"""build_ec_60mb_corpora.py
Builds the Stage-2 ~60 MB Dense Sweet-Spot ROY3 datasets (40,000 rows each),
shared 1024-token structural subword vocabulary (quartet_60mb_vocab1024.json),
and CRC32-verified Zero-RAM .eshf shelves for:
  1. CandOR (candor_60m.roy3) — General Knowledge Encyclopedia (exact 40/40/15/5)
                                + Verbatim Religious/Scripture & Conscience Open-Source Castle Defense
  2. Evelyn (evelyn_60m.roy3) — Universal Humanitarian, Austere Medicine, Water/Ag/Energy,
                                Junk Sensors, Poverty Shields, Socratic/Braille Accessibility & Disaster Mesh Ark

Target Architecture (stage2_quartet_60mb_spec.json):
  VOCAB=1024, CTX=2048, D=768, L=12, H=12, HID=2048, kvHeads=4,
  trainLoops=2, Banach LOOPX gamma=0.75, ReLU^2, NHEADS=5 (~57.73 MB ROY3, ~114.1M effective 2-loop params).

Hard Invariants:
  - Strict 'CandOR' / 'Dr. CandOR' canonical spelling (AGENTS.md Rule 2).
  - 0 commercial audio/synth/plugin brand leaks (100% Personal Story Universe relics).
  - 0% overlap with held-out benchmark prompts/titles/identifiers/equations in prove_tangible_work_gate.js.
  - Pure byte-level tokenization preserved on all unseen titles/identifiers/verses (0 subword boundary splits).
  - 0% sequence truncation at CTX=2048 (max_tokens <= 1880, overlong_dropped == 0).
"""
import json
import math
import os
import random
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import build_trinity_20mb_runpod_corpora as base
from build_animated_show_generalist_corpus import gen_generalist_animated_show_rows

OUT_DIR = os.path.join(ROOT, "data", "quartet_60mb")
MODEL_OUT_DIR = os.path.join(ROOT, "models", "quartet_60mb")

# Words whose 2+ char alphabetical substrings must NEVER become multi-char subword tokens,
# guaranteeing pure byte-exact character induction on unseen titles, identifiers, and sacred verses.
PROTECTED_INDUCTION_PROBES = [
    "Evelyn's Echoes Eliminate Electronic Waste",
    "World-Ship Atlantis Gyro-Core",
    "Neo Kaizostria Audio-Prism Plaza",
    "sumEven",
    "For wisdom is better than rubies, and truth standeth forever.",
    "add_imm_37",
    "Turn The Static Into Gold",
    "Stay On My Frequency",
]


def _violates_induction_probes(tok_str: str) -> bool:
    # Pure whitespace/punctuation/digits/brackets/HTML tags/CSS/JSON keys that don't match inside the probes are safe.
    for probe in PROTECTED_INDUCTION_PROBES:
        if tok_str in probe and any(ch.isalpha() for ch in tok_str):
            return True
    return False


def build_vocab_1024() -> str:
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)

    v512_path = os.path.join(ROOT, "data", "trinity_20mb", "trinity_20mb_vocab512.json")
    if os.path.isfile(v512_path):
        seed_extra = [
            s for s in (json.load(open(v512_path, encoding="utf-8")).get("extra") or [])
            if not (s.startswith("/*") and s.endswith("*/"))
        ]
    else:
        tmp512 = base.build_vocab_512()
        seed_extra = [
            s for s in (json.load(open(tmp512, encoding="utf-8")).get("extra") or [])
            if not (s.startswith("/*") and s.endswith("*/"))
        ]

    # Replace any legacy 'Candor ' in seed chunks with canonical 'CandOR ' + keep structural chunks
    cleaned_extra = []
    seen = set()
    for s in seed_extra:
        s_fixed = s.replace("Candor modules", "CandOR modules")
        if len(s_fixed) >= 2 and s_fixed not in seen and not _violates_induction_probes(s_fixed):
            seen.add(s_fixed)
            cleaned_extra.append(s_fixed)

    # Rich Stage-2 structural syntax tokens across Web/Three.js, CandOR shelves, Evelyn shelves, Kaizo & Phillips++
    stage2_structural = [
        # CandOR & Evelyn canonical citations and prefixes
        "    <input id=\"filterBox\" type=\"text\" placeholder=\"Filter WuTaeB / Apocalyngo / CandOR modules...\" oninput=\"filterMods()\">\n    <ul class=\"mods\" id=\"modList\">\n",
        "Grounded in [candor_charter#0] and [candor_civics#1]: ",
        "Grounded in [candor_stewardship#2] and [candor_charter#0]: ",
        "Per [candor_charter#0] and [candor_stewardship#2]: ",
        "Per the Second Law of Thermodynamics [candor_science#3], Carnot efficiency = 1 - T_cold / T_hot = 1 - ",
        "Per [candor_history#4]: ",
        "Grounded in [candor_science#3]: ",
        "Per [candor_rights#5]: ",
        "Grounded in [candor_rights#5]: ",
        "Per [candor_coop#6]: Under 26 U.S.C. 1381-1388, ",
        " cents enters the indivisible community reserve and ",
        " cents is apportioned by hours worked via Hamilton Largest-Remainder with >= 20% paid in cash.",
        "Verified via [evelyn_med#1]: ",
        "Verified via [evelyn_ag_water#2]: ",
        "Verified via [evelyn_sensors#3]: ",
        "Verified via [evelyn_poverty#4]: ",
        "Verified via [evelyn_access#5]: ",
        "Verified via [evelyn_mesh#6]: ",
        "Verified via [evelyn_code_fab#0]: ",
        "HARD GATE BLOCKED (HARD_GATE_SCAN_VIAL_CONCENTRATION_FIRST) [evelyn_med#1]: ",
        "HEMOTOXIC_COAGULOPATHY",
        "EVACUATE_STRUCTURAL_STIFFNESS_DROP",
        "UltraNoiseImmuneFSK",
        "OpticalFountainBeam",
        "DisguisedSafetyCalculator",
        "compileTactileBrailleFoilSheet('",
        "SocraticTutorLoop",
        "BltEntropyPatcher",
        "auditWageTheftFlsa",
        "auditHospitalBill501r",
        "pinpointPipeLeakMeters(",
        "inspectGrainAcousticAndMoisture",
        "verifyVerseFidelity === true",
        "Imago Dei",
        "26 U.S.C. 1381-1388",
        "RFC 8439 ChaCha20 + HMAC-SHA256",
        " (at 0.84 kg/person-day), scrubbing ",
        " kg CO2 via LiOH/amine canisters (keep cabin CO2 < 0.5%), and ",
        " L minimum potable water (3 L/person-day).",
        "Speed of sound c = 331.3 + 0.606*",
        "Closed-pipe depth L = c / (4 * ",
        ") = ",
        " meters to the water surface.",
        "Total 24h Ringer's Lactate = 4 * ",
        " mg/mL vial concentration, draw ",
        " mL IM.",
        "sugarLevelTsp: L * 6, saltLevelTsp: L * 0.5, boilMinutes: 1",
        "var netHead = headMeters * 0.92;\n  var qM3s = flowLitersPerSec / 1000;\n",
        "return Math.round(9.81 * 1000 * qM3s * netHead * 0.72);",
        # Universe Synth & Tracker JSON structural chunks
        "\"preset\":\"Stac_SecondLineMono\"",
        "\"preset\":\"Naigai_WallbreakerSub\"",
        "\"preset\":\"Taiyo_BusterGuitarSynth\"",
        "\"preset\":\"OmegaSue_HolyGhostGuitarSynth\"",
        "\"preset\":\"SallyHigh_NightDeskVocoder\"",
        "\"preset\":\"Evelyn_SoulBondFive\"",
        "\"preset\":\"CrystUlysses\"",
        "\"preset\":\"InvisibUlysses\"",
        "\"engine\":\"macrosynth\",",
        "\"engine\":\"sampler\",",
        "\"engine\":\"sampler_seika\",",
        "\"curveMode\":\"smooth\",\"points\":[{\"beat\":0,\"value\":0.2},{\"beat\":2,\"value\":0.85},{\"beat\":4,\"value\":0.35}]}",
        "{\"mx\":25,\"de\":88,\"re\":45}",
        "{\"mx\":85,\"de\":30,\"re\":40}",
        "{\"mx\":30,\"de\":35,\"re\":90}",
        "{\"mx\":12,\"de\":15,\"re\":20}",
        # JS / Three.js / Web / CSS structural tokens
        "      ",
        "        ",
        "\n      ",
        "\n        ",
        "\n}\n",
        " {\n  ",
        " {\n    ",
        "();\n",
        " = 0;\n",
        " = [];\n",
        "for (var i = 0; i < ",
        "for (let i = 0; i < ",
        "arr.length; i++) {\n",
        "arr[i]",
        " % 2 === 0",
        " % 2 !== 0",
        "out.push(",
        "total += ",
        "count += 1;",
        "return total;\n}",
        "return count;\n}",
        "return out;\n}",
        "Math.min(",
        "Math.abs(",
        "Math.floor(",
        "Math.sqrt(",
        "Math.hypot(",
        "Math.atan2(",
        "Float32Array(",
        "Uint8Array(",
        "Int16Array(",
        "Int32Array(",
        "requestAnimationFrame(",
        "window.innerWidth",
        "window.innerHeight",
        "window.devicePixelRatio",
        "camera.position.set(",
        "camera.lookAt(",
        "cameraVertical.position.set(",
        "cameraVertical.lookAt(",
        "new THREE.Scene()",
        "new THREE.Group()",
        "new THREE.Color(",
        "new THREE.Mesh(",
        "new THREE.SphereGeometry(",
        "new THREE.PlaneGeometry(",
        "new THREE.TorusKnotGeometry(",
        "new THREE.ConeGeometry(",
        "new THREE.MeshBasicMaterial({ ",
        "clearcoat: ",
        "wireframe: ",
        "emissive: ",
        "justify-content:space-between;",
        "align-items:center;",
        "grid-template-columns:repeat(",
        "font-family:system-ui,",
        "font-size:12px;",
        "font-size:13px;",
        "font-weight:600",
        "font-weight:700",
        "cursor:pointer",
        "rgba(10,16,30,0.84)",
        "rgba(9,14,26,0.86)",
        "#050811",
        "#090e17",
        "#1e293b",
        "#334155",
        "#475569",
        "#94a3b8",
        "#cbd5e1",
        "#e2e8f0",
        "#f8fafc",
        "#38bdf8",
        "#f472b6",
        "#34d399",
        "#fbbf24",
        "#818cf8",
        "#22d3ee",
        "0x38bdf8",
        "0xf472b6",
        "0x34d399",
        "0xfbbf24",
        "0x818cf8",
        "0x22d3ee",
        "0x1e293b",
        "0x0f172a",
        # Polyglot C / C++ / Rust / ASM / WASM structural tokens (shared Quartet 1024-vocab)
        "```c\n#include <stddef.h>\n#include <stdint.h>\n\n",
        "```cpp\n#include <cstddef>\n#include <cstdint>\n\n",
        "```rust\n#![no_std]\n",
        "```nasm\nglobal ",
        "\nsection .text\nalign 32\n",
        "uint8_t ",
        "uint16_t ",
        "uint32_t ",
        "uint64_t ",
        "int16_t ",
        "int32_t ",
        "int64_t ",
        "size_t ",
        "constexpr ",
        "noexcept ",
        "static_assert(",
        "chunks_exact(8)",
        "vpmaddwd ",
        "vfmadd231ps ",
        "vzeroupper\n  ret",
        "new WebAssembly.Module(",
        "new WebAssembly.Instance(",
        "\"arch\":\"x86_64_sysv\",",
        "\"disasm\":[",
        # Multi-digit structural fragments & operators (pure digits/operators never split alphabetical words!)
        " * 10 = ",
        " * 20 = ",
        " * 30 = ",
        " * 40 = ",
        "\nx = ",
        " / 2 = ",
        " / 3 = ",
        " / 4 = ",
        " / 5 = ",
        " / 6 = ",
        " / 7 = ",
        " / 8 = ",
        " / 9 = ",
        " / 10 = ",
        "00",
        "10",
        "12",
        "15",
        "16",
        "18",
        "20",
        "24",
        "25",
        "30",
        "32",
        "35",
        "36",
        "40",
        "45",
        "48",
        "50",
        "60",
        "64",
        "72",
        "75",
        "80",
        "85",
        "90",
        "96",
        "100",
        "120",
        "128",
        "150",
        "180",
        "200",
        "240",
        "250",
        "256",
        "300",
        "360",
        "400",
        "500",
        "512",
        "600",
        "750",
        "800",
        "850",
        "900",
        "1000",
        "1024",
        "1200",
        "1650",
        "2048",
        "3200",
        "6400",
        "();",
        "[]);",
        "{};",
        ");\n",
        "};\n",
        "],\n",
        "\",\n",
        "\": ",
        "\":\"",
        "\":",
        ",\"",
        "\":[",
        "\"]",
        "&& ",
        "|| ",
        "!= ",
        "== ",
        "+= ",
        "-= ",
        "*= ",
        "/= ",
        " => ",
        " => {\n",
        "0.0",
        "0.1",
        "0.2",
        "0.25",
        "0.5",
        "0.72",
        "0.75",
        "0.84",
        "0.85",
        "0.88",
        "0.92",
        "0.95",
        "1.0",
        "1.5",
        "2.0",
        "3.0",
        "4.0",
        "9.81",
        "331.3",
        "0.606",
    ]

    for s in stage2_structural:
        if len(cleaned_extra) >= (1024 - 256):
            break
        if len(s) >= 2 and s not in seen and not _violates_induction_probes(s):
            seen.add(s)
            cleaned_extra.append(s)

    # Fill remaining slots up to 768 extra tokens (total VOCAB = 1024) with non-alphabetic numeric/CSS/hex tokens
    # so 100% of vocab capacity is useful structural compression with ZERO alphabetical boundary interference.
    for n_val in range(101, 999):
        if len(cleaned_extra) >= (1024 - 256):
            break
        ns = str(n_val)
        if ns not in seen and not _violates_induction_probes(ns):
            seen.add(ns)
            cleaned_extra.append(ns)

    assert len(cleaned_extra) == 1024 - 256, f"Expected 768 extra tokens, got {len(cleaned_extra)}"

    vocab_obj = {"extra": cleaned_extra}
    vocab_path = os.path.join(OUT_DIR, "quartet_60mb_vocab1024.json")
    vocab_model_copy = os.path.join(MODEL_OUT_DIR, "quartet_60mb_vocab1024.json")
    for vp in (vocab_path, vocab_model_copy):
        with open(vp, "w", encoding="utf-8") as f:
            json.dump(vocab_obj, f, ensure_ascii=False, indent=2)

    # Verify zero alphabetical subword interference on protected probes
    tok = base.load_tokenizer(vocab_path)
    assert len(tok.vocab) == 1024
    for probe in PROTECTED_INDUCTION_PROBES:
        ids = tok.encode(probe)
        for tid in ids:
            if tid >= 256:
                sub_s = tok.vocab[tid]
                assert not any(c.isalpha() for c in sub_s), f"Subword {sub_s!r} split probe {probe!r}"
    return vocab_path


def gen_stage2_math_rows(heads_vec: list[float]) -> list[dict]:
    """Dense 2-digit multiplication (11..46 x 11..39) + linear algebra ax + b = c with 0 held-out overlap."""
    mul_rows = []
    idx = 0
    forbidden_mul = {(17, 24), (24, 17), (23, 15), (15, 23)}
    for a in range(11, 47):
        for b in range(11, 40):
            if (a, b) in forbidden_mul:
                continue
            b_tens = (b // 10) * 10
            b_ones = b % 10
            a_tens = (a // 10) * 10
            a_ones = a % 10
            p1 = a * b_tens
            p2_a = a_tens * b_ones
            p2_b = a_ones * b_ones
            p2 = p2_a + p2_b
            t1 = p1 // 10
            t2 = p2 // 10
            o2 = p2 % 10
            ts = t1 + t2
            ans = p1 + p2
            prompt = f"[MATH] Compute {a} * {b} step by step and give the final integer:"
            target = (
                f"{a} * {b_tens} = {p1}\n"
                f"{a} * {b_ones} = {p2_a} + {p2_b} = {p2}\n"
                f"tens: {t1} + {t2} = {ts}, ones: {o2} -> {ans}\n"
                f"Answer: {ans}"
            )
            idx += 1
            mul_rows.append({"group": f"math_mul_{idx % 24}", "prompt": prompt, "target": target, "heads": heads_vec})

    lin_rows = []
    for a in range(2, 13):
        for x in range(2, 22):
            for b in range(2, 25):
                c = a * x + b
                if (a, b, c) == (3, 9, 30):
                    continue
                diff = c - b
                prompt = f"[MATH] Solve for x: {a}x + {b} = {c}. Final value of x:"
                target = f"{a}x = {c} - {b} = {diff}\nx = {diff} / {a} = {x}\nAnswer: {x}"
                idx += 1
                lin_rows.append({"group": f"math_lin_{idx % 24}", "prompt": prompt, "target": target, "heads": heads_vec})

    return mul_rows, lin_rows


def fix_candor_spelling_in_rows(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        rc = dict(r)
        # Preserve lowercase shelf IDs like [candor_charter#0] and action:"candor_automate",
        # while fixing display spelling 'Candor' -> 'CandOR' everywhere else!
        rc["prompt"] = re.sub(r"\bCandor\b", "CandOR", rc["prompt"])
        rc["target"] = re.sub(r"\bCandor\b", "CandOR", rc["target"])
        out.append(rc)
    return out


def build_candor_60mb(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    # Build base 10k structures and scale to 40,000 rich, non-repetitive rows
    _, shelf_records, _ = base.build_candor_dataset(tok, ccore_rows, rng)

    # 1. Conservative Pool (8,000 needed = 40.0% of 20,000 ideological rows)
    cons_pool = []
    seen_verses: set[str] = set()
    sacred_templates = [
        ("1:1", "In the beginning God created the heaven and the earth."),
        ("1:3", "And God said, Let there be light: and there was light."),
        ("2:2", "Write the vision, and make it plain upon tables, that he may run that readeth it."),
        ("8:32", "And ye shall know the truth, and the truth shall make you free."),
        ("19:1", "The heavens declare the glory of God; and the firmament sheweth his handywork."),
        ("23:1", "The Lord is my shepherd; I shall not want."),
        ("23:4", "Yea, though I walk through the valley of the shadow of death, I will fear no evil."),
        ("119:105", "Thy word is a lamp unto my feet, and a light unto my path."),
        ("5:9", "Blessed are the peacemakers: for they shall be called the children of God."),
        ("16:11", "Honourest weights and balances are the Lord's: all the weights of the bag are his work."),
    ]
    qa_variants = [
        (
            "How do religious liberty, freedom of conscience, and household subsidiarity defend Open Source Software and open AI models?",
            "Grounded in [candor_charter#0] and [candor_civics#1]: Because every person bears inviolable dignity (Imago Dei) and conscience, families and local congregations hold an unalienable moral and constitutional right to inspect, run, and preserve open-source software and local offline models (.roy3, .eshf) free from centralized censorship, backdoors, or ideological coercion.",
        ),
        (
            "State the Verbatim Castle Rule in EvelynBookCinema for sacred and parent-supplied scripture texts.",
            "Per [candor_charter#0]: Every spoken narration line must be a 100% exact verbatim substring of the parent-supplied translation (verifyVerseFidelity === true), with zero invented dialogue (inventedSpeech: []), solemn lighting on sacred passages, and zero irreverent comic motion.",
        ),
        (
            "Why do constitutional republics separate enumerated powers across branches and preserve local federalism?",
            "Grounded in [candor_civics#1]: Dividing power across legislative, executive, and judicial checks alongside local federalism prevents tyranny and keeps authority accountable to families, parishes, and communities closest to real responsibility (subsidiarity).",
        ),
        (
            "How does the classical natural-law concept of honest weights and measures apply to open-source AI verification?",
            "Grounded in [candor_stewardship#2] and [candor_charter#0]: Honest weights and measures require transparent, auditable binary formats (.roy3, CRC32 .eshf shelves), deterministic math verification, and open source code that any citizen can inspect rather than opaque black-box monopolies.",
        ),
        (
            "Why is local offline ownership of knowledge essential to family stewardship and moral independence?",
            "Per [candor_charter#0] and [candor_stewardship#2]: When scriptures, classics, medical tables, and open-source tools live offline under household stewardship, no corrupt gatekeeper can rewrite primary texts, revoke access, or surveil a family's education.",
        ),
    ]
    for idx in range(8000):
        if idx % 2 == 0:
            sub_i = idx // 2
            ref_base, txt_base = sacred_templates[sub_i % len(sacred_templates)]
            ch = (sub_i % 28) + 1
            vs = ((sub_i // 28) % 36) + 1
            ref = f"{ch}:{vs}"
            clause = txt_base if (sub_i < 60) else base.make_unique_sacred_clause(rng, seen_verses)
            cons_pool.append({
                "group": f"candor_verbatim_{sub_i % 24}",
                "perspective": "conservative",
                "prompt": f'[BOOK_CINEMA] Compile a strictly verbatim EvelynBookCinema scene for: "{ref} {clause}"',
                "target": json.dumps({
                    "ref": ref,
                    "verbatimNarration": clause,
                    "inventedSpeech": [],
                    "hasComicMotion": False,
                    "solemnReverence": True,
                }, separators=(",", ":")),
                "heads": [0.30, 1.0, 1.0, 1.0, 1.0],
            })
        else:
            q_s, a_s = qa_variants[(idx // 2) % len(qa_variants)]
            cons_pool.append({
                "group": f"candor_cons_{idx % 24}",
                "perspective": "conservative",
                "prompt": q_s,
                "target": a_s,
                "heads": [0.30, 0.0, 1.0, 1.0, 0.0],
            })

    # 2. Centrist Pool (8,000 needed = 40.0% of 20,000 ideological rows)
    cent_pool = []
    t_cold_vals = [180, 200, 210, 225, 240, 250, 260, 270, 275, 280, 290, 300, 310, 320, 330, 350, 360]
    t_hot_vals = [400, 450, 480, 500, 540, 550, 600, 640, 650, 700, 750, 800, 900, 1000, 1200]
    other_cent = [
        (
            "How did Gutenberg's c. 1450 movable-type printing press parallel modern open binary standards?",
            "Per [candor_history#4]: Movable type lowered book reproduction costs by over 85%, unlocking widespread literacy, primary-source verification, and reproducible engineering tables—just as open, zero-dependency formats (.roy3, .eshf, UTF-8) preserve human knowledge without vendor lock-in.",
        ),
        (
            "What distinguishes an empirically scientific hypothesis from unfalsifiable speculation?",
            "Grounded in [candor_science#3]: An empirical hypothesis makes specific, falsifiable quantitative predictions that independent observers can test and replicate under controlled conditions.",
        ),
        (
            "How do verifyNumbersAgainstHits and CRC32 .eshf shelves prevent encyclopedia hallucinations?",
            "Empirical grounding checks every standalone numerical figure and bracketed citation in a draft against CRC32-verified .eshf shelf slices [candor_science#3], clamping unbacked claims to primary excerpts.",
        ),
        (
            "Explain how bicameralism and institutional pragmatism stabilize constitutional governance.",
            "Institutional checks require broad deliberation, empirical evidence, and supermajority consensus before altering foundational laws, balancing stability with measured reform [candor_history#4].",
        ),
    ]
    for idx in range(8000):
        c_kind = idx % 5
        sub_i = idx // 5
        if c_kind in (0, 1):
            t_cold = t_cold_vals[sub_i % len(t_cold_vals)]
            t_hot = t_hot_vals[(sub_i // len(t_cold_vals)) % len(t_hot_vals)]
            if t_cold >= t_hot:
                t_hot = t_cold + 200
            eff_pct = round((1.0 - (t_cold / t_hot)) * 100.0, 1)
            q_s = f"Compute the maximum Carnot efficiency for a heat engine operating between T_cold = {t_cold} K and T_hot = {t_hot} K."
            a_s = f"Per the Second Law of Thermodynamics [candor_science#3], Carnot efficiency = 1 - T_cold / T_hot = 1 - {t_cold} / {t_hot} = {eff_pct}%."
        else:
            q_s, a_s = other_cent[sub_i % len(other_cent)]
        cent_pool.append({
            "group": f"candor_cent_{idx % 24}",
            "perspective": "centrist",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    # 3. Liberal Pool (3,000 needed = 15.0% of 20,000 ideological rows)
    lib_pool = []
    lib_variants = [
        (
            "Why are habeas corpus, transparent due process, and zero-telemetry privacy vital for civil liberties?",
            "Per [candor_rights#5]: Habeas corpus and transparent due process protect every individual against arbitrary detention, while client-side zero-telemetry execution ensures citizens can research legal rights, health, and education without surveillance.",
        ),
        (
            "How do universal offline literacy and open educational tools expand equal opportunity?",
            "Grounded in [candor_rights#5]: Offline, zero-cost access to primary texts, Socratic tutoring, and tactile Braille/ASL tools empowers learners in every neighborhood to read, code, and exercise their legal rights without gatekeepers.",
        ),
        (
            "Why does ANTI_SNITCH_GUARD block outbound third-party telemetry URLs in sovereign applications?",
            "Per [candor_rights#5]: Protecting reader and patient privacy requires zero silent network calls so vulnerable families and students retain complete civil-liberties confidentiality on their own device.",
        ),
    ]
    for idx in range(3000):
        q_s, a_s = lib_variants[idx % len(lib_variants)]
        lib_pool.append({
            "group": f"candor_lib_{idx % 16}",
            "perspective": "liberal",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    # 4. Leftist Pool (1,000 needed = 5.0% of 20,000 ideological rows)
    left_pool = []
    for idx in range(1000):
        sub_i = idx // 2
        surplus = 8000 + (sub_i % 240) * 500
        res_c = round(surplus * 0.20)
        dist_c = surplus - res_c
        if idx % 2 == 0:
            q_s = f"How does an IRC Subchapter T worker cooperative apportion {surplus} cents of net surplus with a 20% indivisible reserve?"
            a_s = f"Per [candor_coop#6]: Under 26 U.S.C. 1381-1388, {res_c} cents enters the indivisible community reserve and {dist_c} cents is apportioned by hours worked via Hamilton Largest-Remainder with >= 20% paid in cash."
        else:
            q_s = "How do worker-owned cooperatives and community mutual-aid tool libraries protect local livelihoods?"
            a_s = "Per [candor_coop#6]: Allocating surplus by labor patronage (26 U.S.C. 1381-1388) with an indivisible reserve keeps productive equipment and jobs anchored in the local working community rather than stripped by distant buyouts."
        left_pool.append({
            "group": f"candor_left_{idx % 12}",
            "perspective": "leftist",
            "prompt": q_s,
            "target": a_s,
            "heads": [0.25, 0.0, 1.0, 0.0, 0.0],
        })

    ideo_quotas = base.hamilton_quotas({
        "conservative": 0.40,
        "centrist": 0.40,
        "liberal": 0.15,
        "leftist": 0.05,
    }, 20000)
    ideo_pools = {"conservative": cons_pool, "centrist": cent_pool, "liberal": lib_pool, "leftist": left_pool}
    ideo_rows = []
    ideo_actual = {}
    for k, need in sorted(ideo_quotas.items()):
        part = base.sample_bucket(ideo_pools[k], need, rng)
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            rc["perspective"] = k
            ideo_rows.append(rc)
        ideo_actual[k] = len(part)

    # Neutral Technical Execution Foundation (20,000 rows)
    c_mul, c_lin = gen_stage2_math_rows([0.25, 0.0, 0.0, 0.0, 0.0])
    tech_ccore = base.sample_bucket(ccore_rows, 1200, rng)
    tech_web = fix_candor_spelling_in_rows(base.gen_webapp_rows(rng, 4600, [0.40, 1.0, 1.0, 0.0, 1.0]))
    c_anim_shows = gen_generalist_animated_show_rows(rng, tok, count=2000)
    tech_three = c_anim_shows + base.gen_threejs_webgl_rows(rng, 1200, [0.45, 1.0, 1.0, 0.0, 1.0])  # 4,400 rows w/ pure-t visual explainers & shows!
    tech_code = base.gen_code_js_rows(rng, 3900, [0.35, 1.0, 0.0, 0.0, 0.0])
    tech_math = (c_mul * 2) + base.sample_bucket(c_lin, 1900, rng)  # ~2080 + 1900 = ~3980
    tech_trk = fix_candor_spelling_in_rows(base.sample_bucket(base.gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 2200, rng))

    tech_all = (tech_ccore + tech_web + tech_three + tech_code + tech_math + tech_trk)[:20000]
    if len(tech_all) < 20000:
        tech_all.extend(base.sample_bucket(tech_code, 20000 - len(tech_all), rng))
    for r in tech_all:
        r["bucket"] = "neutral_technical"

    all_candor = fix_candor_spelling_in_rows(ideo_rows + tech_all)
    rng.shuffle(all_candor)
    ideo_total = sum(ideo_actual.values())
    return all_candor, shelf_records, {
        "ideology_total": ideo_total,
        "ideology_quotas": ideo_quotas,
        "ideology_actual": ideo_actual,
        "ideology_ratios": {k: round(v / ideo_total, 4) for k, v in ideo_actual.items()},
        "neutral_technical_rows": len(tech_all),
        "total_rows": len(all_candor),
    }


def build_evelyn_60mb(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    # Reuse the verified 7-pillar Evelyn generators scaled 4x to 40,000 rows!
    base_rows_a, shelf_records, _ = base.build_evelyn_dataset(tok, ccore_rows, rng)

    # Build expanded Pillar 1 (11,200 rows = 28% of 40,000) so WebApp, Three.js, CodeJS, Math & Survival Fns have massive diversity
    ev_mul, ev_lin = gen_stage2_math_rows([0.30, 0.0, 0.0, 0.0, 0.0])
    surv_only = [r for r in base_rows_a if r.get("group", "").startswith(("ev_fn_", "ev_fab_"))]

    p1_ccore = base.sample_bucket(ccore_rows, 800, rng)
    p1_web = fix_candor_spelling_in_rows(base.gen_webapp_rows(rng, 2400, [0.40, 1.0, 1.0, 0.0, 1.0]))
    ev_anim_shows = gen_generalist_animated_show_rows(rng, tok, count=1200)
    p1_three = ev_anim_shows + base.gen_threejs_webgl_rows(rng, 500, [0.45, 1.0, 1.0, 0.0, 1.0])  # 2,200 rows w/ pure-t visual explainers & shows!
    p1_code = base.gen_code_js_rows(rng, 2100, [0.35, 1.0, 1.0, 0.0, 0.0])
    p1_math = (ev_mul * 2) + base.sample_bucket(ev_lin, 900, rng)  # ~2,980 rows
    p1_trk = fix_candor_spelling_in_rows(base.sample_bucket(base.gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 500, rng))
    p1_surv = base.sample_bucket(surv_only, 900, rng)

    frugal_pool = p1_ccore + p1_web + p1_three + p1_code + p1_math + p1_trk + p1_surv

    # Collect Pillars 2..7 from 4 independent RNG draws of build_evelyn_dataset for broad parameter coverage
    by_pillar = {
        "frugal_code_fab": frugal_pool,
        "field_medicine": [],
        "water_ag_energy": [],
        "junk_sensors_nav": [],
        "poverty_shields": [],
        "socratic_access": [],
        "mesh_ark_charter": [],
    }
    for draw_i in range(4):
        sub_rows, _, _ = base.build_evelyn_dataset(tok, ccore_rows, random.Random(202611280 + draw_i))
        for r in sub_rows:
            bk = r.get("bucket")
            if bk and bk != "frugal_code_fab" and bk in by_pillar:
                by_pillar[bk].append(r)

    quotas = base.hamilton_quotas({
        "frugal_code_fab": 0.28,
        "field_medicine": 0.20,
        "water_ag_energy": 0.16,
        "junk_sensors_nav": 0.14,
        "poverty_shields": 0.10,
        "socratic_access": 0.07,
        "mesh_ark_charter": 0.05,
    }, 40000)

    selected = []
    actual = {}
    for k, need in sorted(quotas.items()):
        if k == "frugal_code_fab":
            # Ensure every single unique 2-digit mul row + survival fn is included!
            guaranteed = (ev_mul * 2) + p1_surv + p1_ccore
            rest_pool = p1_web + p1_three + p1_code + base.sample_bucket(ev_lin, 900, rng) + p1_trk
            part = (guaranteed + base.sample_bucket(rest_pool, max(0, need - len(guaranteed)), rng))[:need]
        else:
            part = base.sample_bucket(by_pillar[k], need, rng)
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)

    selected = fix_candor_spelling_in_rows(selected)
    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


def write_eshf_60mb(records_by_name: dict[str, list[dict]]) -> dict:
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)
    rec_json = os.path.join(OUT_DIR, "shelves_records_60mb.json")
    with open(rec_json, "w", encoding="utf-8") as f:
        json.dump(records_by_name, f, ensure_ascii=False, indent=2)
    js_code = (
        "const fs=require('fs'), path=require('path');"
        "const LR=require(path.join(process.argv[1],'js','evelyn_lock_ring.js'));"
        "const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
        "const out={};"
        "for(const [k,recs] of Object.entries(data)){"
        "  const buf=LR.buildEshfBuffer(recs);"
        "  const p=path.join(process.argv[3], k+'.eshf');"
        "  fs.writeFileSync(p, Buffer.from(buf));"
        "  out[k]={path:p, bytes:buf.byteLength, records:recs.length};"
        "}"
        "console.log(JSON.stringify(out));"
    )
    res = subprocess.run(["node", "-e", js_code, ROOT, rec_json, MODEL_OUT_DIR], capture_output=True, text=True, check=True)
    return json.loads(res.stdout.strip())


def main():
    rng = random.Random(2026112860)
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)

    vocab_path = build_vocab_1024()
    tok = base.load_tokenizer(vocab_path)
    assert len(tok.vocab) == 1024, f"Expected VOCAB=1024, got {len(tok.vocab)}"

    ccore_rows, ccore_counts = base.load_ccore_threejs_clean(tok, max_tokens=1850, limit_per_src=250)
    assert len(ccore_rows) >= 60, f"Expected mandatory CCORE Three.js rows, got {len(ccore_rows)}"

    candor_rows, candor_recs, candor_meta = build_candor_60mb(tok, ccore_rows, rng)
    evelyn_rows, evelyn_recs, evelyn_meta = build_evelyn_60mb(tok, ccore_rows, rng)

    candor_path = os.path.join(OUT_DIR, "candor_train.jsonl")
    evelyn_path = os.path.join(OUT_DIR, "evelyn_train.jsonl")

    c_aud = base.audit_and_write_jsonl("candor_60m", candor_rows, tok, candor_path)
    e_aud = base.audit_and_write_jsonl("evelyn_60m", evelyn_rows, tok, evelyn_path)
    assert c_aud["overlong_dropped"] == 0 and e_aud["overlong_dropped"] == 0, (c_aud, e_aud)
    assert c_aud["rows_written"] == 40000 and e_aud["rows_written"] == 40000, (c_aud, e_aud)

    eshf_info = write_eshf_60mb({
        "candor": candor_recs,
        "evelyn": evelyn_recs,
    })

    manifest = {
        "stage": "STAGE_2_SWEET_SPOT_60MB_CANDOR_EVELYN",
        "vocab_path": vocab_path,
        "vocab_size": len(tok.vocab),
        "target_roy3_spec": {
            "VOCAB": 1024, "CTX": 2048, "D": 768, "L": 12, "H": 12, "HID": 2048,
            "kvHeads": 4, "trainLoops": 2, "banachAlign": True, "banachGamma": 0.75,
            "relu2": True, "NHEADS": 5, "exactBytes": 57727818, "exactMB": 57.73,
        },
        "ccore_threejs_sources": ccore_counts,
        "ccore_threejs_total_loaded": len(ccore_rows),
        "candor": {**candor_meta, "audit": c_aud, "eshf": eshf_info["candor"]},
        "evelyn": {**evelyn_meta, "audit": e_aud, "eshf": eshf_info["evelyn"]},
    }
    manifest_path = os.path.join(OUT_DIR, "ec_60mb_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
