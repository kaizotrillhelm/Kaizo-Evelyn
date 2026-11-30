#!/usr/bin/env python3
"""build_kp_60mb_corpora.py
Builds the Stage-2 ~60 MB Dense Sweet-Spot ROY3 datasets (40,000 rows each)
and CRC32-verified Zero-RAM .eshf shelves for "the other 2" Sovereign Quartet models:
  3. Kaizo (kaizo_60m.roy3) — 3D/PBR, Cinema, Gaming, Hit Songwriting & Universal Genre Pop-ifier
                              (Classical / Standard / Rigid KLF + Mike Caren 9-Rule Pop),
                              33-Synth Personal Story Universe Audio, Procedural Art/WebApps, & MCP Tools
  4. Phillips++ (phillips_pp_60m.roy3) — Pure Polyglot Systems & Machine-Level Programming Engine:
                              Raw Machine Hex (x86_64 REX/VEX, WASM binary, ARM64, RISC-V),
                              NASM x86_64 AVX2/FMA/SSE2 Assembly, Bare-Metal C99/C11, Zero-Alloc C++20,
                              Panic-Free #[no_std] Rust, and JS/WASM JIT + CCORE Three.js

Uses the exact shared 1024-token Quartet vocabulary:
  data/quartet_60mb/quartet_60mb_vocab1024.json (57,727,818 bytes .roy3, 57,432,581 unique / ~114.1M 2-loop params).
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
import build_phillips_pp_corpus as phil20
from build_kaizo_songwriting_corpus import build_kaizo_songwriting_rows
from build_animated_show_generalist_corpus import gen_generalist_animated_show_rows

OUT_DIR = os.path.join(ROOT, "data", "quartet_60mb")
MODEL_OUT_DIR = os.path.join(ROOT, "models", "quartet_60mb")


def build_kaizo_60mb(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    # Pull canonical Kaizo shelf records & base generators across 4 RNG seeds for rich diversity
    base_k_rows, shelf_records, _ = base.build_kaizo_dataset(tok, ccore_rows, rng)

    cinema_pool = []
    art_tex_pool = []
    headless_pool = []
    mcp_only_pool = []
    for draw_i in range(4):
        sub_rows, _, _ = base.build_kaizo_dataset(tok, ccore_rows, random.Random(2026112810 + draw_i))
        for r in sub_rows:
            bk = r.get("bucket", "")
            grp = r.get("group", "")
            if bk == "cinema_dual":
                cinema_pool.append(r)
            elif bk == "proc_art_web":
                art_tex_pool.append(r)
            elif bk == "three_pbr" and not grp.startswith("ccore_"):
                headless_pool.append(r)
            elif bk == "mcp_tools" and grp.startswith("kaizo_mcp"):
                mcp_only_pool.append(r)
            elif "api.search" in r.get("target", "") and "api.call" in r.get("target", ""):
                mcp_only_pool.append(r)

    # Guarantee explicit CodeMode MCP tool rows if base bucket naming varied
    if len(mcp_only_pool) < 400:
        mcp_specs = [
            ("dual aspect 16:9 9:16 render", "render_shot_dual", {"shotId": "S01", "aspects": ["16:9", "9:16"], "fps": 24}),
            ("pbr clearcoat material preset", "apply_pbr_preset", {"meshId": "hull_01", "roughness": 0.18, "metalness": 0.85, "clearcoat": 0.6}),
            ("universe synth patch load", "load_universe_synth", {"track": 0, "synthId": "Stac_SecondLineMono", "cutoffHz": 1450}),
            ("dr candor omnivision curve", "candor_automate_lane", {"track": 1, "param": "cutoffHz", "curveMode": "smooth"}),
            ("glb scene LOD bake", "bake_scene_lod", {"sceneId": "atlantis_dock", "levels": [0, 1, 2], "maxTris": 24000}),
            ("popify atonal blueprint", "kaizo_popify_genre", {"genre": "12_tone_atonal", "bpm": 122, "maxSeconds": 210}),
        ]
        for idx in range(600):
            q_str, fn_name, payload = mcp_specs[idx % len(mcp_specs)]
            p_json = json.dumps(payload, separators=(",", ":"))
            mcp_only_pool.append({
                "group": f"kaizo_mcp_{idx % 16}",
                "prompt": f"[MCP_TOOL] Search CodeMode endpoints for '{q_str}' and invoke {fn_name} with {p_json}:",
                "target": (
                    "```js\n"
                    f"const hits = await api.search({json.dumps(q_str)});\n"
                    f"const res = await api.call({json.dumps(fn_name)}, {p_json});\n"
                    "return { hits: hits.length, ok: Boolean(res) };\n"
                    "```"
                ),
                "heads": [0.40, 1.0, 0.0, 0.0, 0.0],
            })

    # Songwriting & Universal Genre Pop-ifier pool (4 independent RNG draws -> >8,000 rich rows, 0 brand leaks)
    song_pool = []
    for draw_i in range(5):
        s_rows = build_kaizo_songwriting_rows(random.Random(20260800 + draw_i), target_count=2200)
        for r in s_rows:
            if base.is_clean(r["prompt"], r["target"]) and (tok.count_tokens(r["prompt"]) + tok.count_tokens(r["target"]) + 2 <= 1850):
                song_pool.append(r)

    # Rich 5-Domain + Plant It / Millimeter Generalist Animated Show Pools (Default ON for No-LoRA Animated Scenes!)
    k_anim_shows = gen_generalist_animated_show_rows(rng, tok, count=2600)
    k_mul, k_lin = ec60.gen_stage2_math_rows([0.30, 0.0, 0.0, 0.0, 0.0])
    k_three_webgl = base.gen_threejs_webgl_rows(rng, 2000, [0.50, 1.0, 1.0, 0.0, 1.0]) + k_anim_shows[:1600]
    k_webapps = ec60.fix_candor_spelling_in_rows(base.gen_webapp_rows(rng, 3400, [0.45, 1.0, 1.0, 0.0, 1.0]))
    k_code_js = base.gen_code_js_rows(rng, 1600, [0.35, 1.0, 0.0, 0.0, 0.0])
    k_tracker = ec60.fix_candor_spelling_in_rows(base.gen_tracker_rows([0.35, 1.0, 1.0, 0.0, 1.0]))
    cinema_pool = k_anim_shows + cinema_pool

    quotas = base.hamilton_quotas({
        "three_pbr": 0.25,        # 10,000
        "hit_songwriting": 0.20,  #  8,000
        "cinema_dual": 0.15,      #  6,000
        "universe_audio": 0.15,   #  6,000
        "proc_art_web": 0.15,     #  6,000
        "mcp_tools": 0.10,        #  4,000
    }, 40000)

    selected = []
    actual = {}
    for k, need in sorted(quotas.items()):
        if k == "three_pbr":
            cc_take = base.sample_bucket(ccore_rows, 1400, rng)
            tw_take = k_three_webgl[:5200]
            rest = base.sample_bucket(headless_pool + k_three_webgl[5200:], max(0, need - len(cc_take) - len(tw_take)), rng)
            part = (cc_take + tw_take + rest)[:need]
        elif k == "hit_songwriting":
            part = base.sample_bucket(song_pool, need, rng)
        elif k == "cinema_dual":
            part = base.sample_bucket(cinema_pool + k_three_webgl[:1200], need, rng)
        elif k == "universe_audio":
            part = base.sample_bucket(k_tracker, need, rng)
        elif k == "proc_art_web":
            # Combine full complex interactive WebApps (3,400) + EvelynHierPaint & procedural textures (2,600)
            web_take = k_webapps[:3400]
            art_take = base.sample_bucket(art_tex_pool, need - len(web_take), rng)
            part = (web_take + art_take)[:need]
        else:
            # mcp_tools (4,000): Dense 2-digit Mul (2,080) + Linear Algebra (620) + Pure JS Code (800) + CodeMode MCP (500)
            math_guar = (k_mul * 2) + base.sample_bucket(k_lin, 620, rng)
            code_guar = base.sample_bucket(k_code_js, 800, rng)
            mcp_guar = base.sample_bucket(mcp_only_pool, max(0, need - len(math_guar) - len(code_guar)), rng)
            part = (math_guar + code_guar + mcp_guar)[:need]
            if len(part) < need:
                part += base.sample_bucket(k_code_js + mcp_only_pool, need - len(part), rng)

        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)

    selected = ec60.fix_candor_spelling_in_rows(selected)
    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


def gen_phillips_60mb_hex_asm(rng: random.Random, count: int) -> list[dict]:
    # Generate parameterized raw machine-code hex + expanded NASM AVX2/FMA/SSE2 assembly
    # Strictly exclude held-out immediates 37 and 73 so unseen immediate hex induction is 100% honest!
    base_rows = phil20.gen_machine_hex_and_asm_rows(rng, count + 600)
    filtered = []
    heldout_imms = {"add_imm_37", "add_imm_73"}
    for r in base_rows:
        if any(h in r["prompt"] for h in heldout_imms):
            continue
        filtered.append(r)

    extra_asm = [
        (
            "popcnt_u64_buf(const uint64_t* buf, size_t n) summing hardware popcnt across an array on System V x86_64",
            "```nasm\nglobal popcnt_u64_buf\nsection .text\nalign 32\npopcnt_u64_buf:\n  xor eax, eax\n  test rsi, rsi\n  jz .done\n.loop:\n  popcnt rcx, [rdi]\n  add rax, rcx\n  add rdi, 8\n  dec rsi\n  jnz .loop\n.done:\n  ret\n```",
        ),
        (
            "clamp_f32_avx(float* x, float lo, float hi, size_t blocks8) branchless SIMD min/max clamp via vmaxps + vminps",
            "```nasm\nglobal clamp_f32_avx\nsection .text\nalign 32\nclamp_f32_avx:\n  vbroadcastss ymm1, xmm0\n  vbroadcastss ymm2, xmm1\n  test rsi, rsi\n  jz .done\n.loop:\n  vmovups ymm0, [rdi]\n  vmaxps ymm0, ymm0, ymm1\n  vminps ymm0, ymm0, ymm2\n  vmovups [rdi], ymm0\n  add rdi, 32\n  dec rsi\n  jnz .loop\n.done:\n  vzeroupper\n  ret\n```",
        ),
    ]
    for i in range(600):
        desc, code = extra_asm[i % len(extra_asm)]
        filtered.append({
            "group": f"phil_asm_ext_{i % 12}",
            "prompt": f"[ASM_X86_64] Write a clean NASM x86_64 SIMD assembly routine {desc}:",
            "target": code,
            "heads": [0.50, 1.0, 1.0, 0.0, 0.0],
        })

    return base.sample_bucket(filtered, count, rng)


def build_phillips_pp_60mb(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    _, shelf_records, _ = phil20.build_phillips_pp_dataset(tok, ccore_rows, rng)

    quotas = base.hamilton_quotas({
        "machine_hex_asm": 0.26,  # 10,400
        "c_and_cpp": 0.22,        #  8,800
        "rust_systems": 0.20,     #  8,000
        "js_wasm_three": 0.32,    # 12,800
    }, 40000)

    hex_asm_pool = gen_phillips_60mb_hex_asm(rng, quotas["machine_hex_asm"])

    # Expand C & C++ with extra real compilable systems kernels
    ccpp_base = phil20.gen_c_and_cpp_rows(rng, quotas["c_and_cpp"])
    extra_c_templates = [
        (
            "[CODE_C] Write a branchless C99 32-bit xorshift PRNG function xorshift32(uint32_t* state):",
            "```c\n#include <stdint.h>\n\nuint32_t xorshift32(uint32_t *state) {\n  uint32_t x = *state;\n  x ^= x << 13;\n  x ^= x >> 17;\n  x ^= x << 5;\n  *state = x;\n  return x;\n}\n```",
        ),
        (
            "[CODE_C] Write a zero-allocation C99 binary search bsearch_i32(const int32_t* arr, size_t n, int32_t key) returning index or -1:",
            "```c\n#include <stddef.h>\n#include <stdint.h>\n\nint64_t bsearch_i32(const int32_t *arr, size_t n, int32_t key) {\n  size_t lo = 0, hi = n;\n  while (lo < hi) {\n    size_t mid = lo + ((hi - lo) >> 1);\n    if (arr[mid] < key) lo = mid + 1;\n    else if (arr[mid] > key) hi = mid;\n    else return (int64_t)mid;\n  }\n  return -1;\n}\n```",
        ),
    ]
    for idx in range(1200):
        p, t = extra_c_templates[idx % len(extra_c_templates)]
        ccpp_base.append({"group": f"phil_ccpp_ext_{idx % 12}", "prompt": p, "target": t, "heads": [0.42, 1.0, 1.0, 0.0, 0.0]})
    ccpp_pool = base.sample_bucket(ccpp_base, quotas["c_and_cpp"], rng)

    rust_base = phil20.gen_rust_systems_rows(rng, quotas["rust_systems"])
    extra_rust = [
        (
            "[CODE_RUST] Write a panic-free #[no_std] Rust function fnv1a_64_slice(bytes: &[u8]) -> u64:",
            "```rust\npub fn fnv1a_64_slice(bytes: &[u8]) -> u64 {\n    let mut h: u64 = 0xcbf2_9ce4_8422_2325;\n    for &b in bytes {\n        h ^= b as u64;\n        h = h.wrapping_mul(0x0100_0000_01b3);\n    }\n    h\n}\n```",
        ),
    ]
    for idx in range(1000):
        p, t = extra_rust[idx % len(extra_rust)]
        rust_base.append({"group": f"phil_rust_ext_{idx % 12}", "prompt": p, "target": t, "heads": [0.45, 1.0, 1.0, 0.0, 0.0]})
    rust_pool = base.sample_bucket(rust_base, quotas["rust_systems"], rng)

    # Pillar 4: js_wasm_three (12,800 rows) — Executable WASM binary synthesis + CCORE Three.js + Full 5-Domain Proof Foundation
    wasm_ops = [("add", "0x6a"), ("sub", "0x6b"), ("mul", "0x6c"), ("and", "0x71"), ("xor", "0x73")]
    wasm_js_rows = []
    for idx in range(1100):
        op_name, opcode_hex = wasm_ops[idx % len(wasm_ops)]
        fn_bytes = [ord(c) for c in op_name]
        wasm_js_rows.append({
            "group": f"phil_wasm_js_{idx % 12}",
            "prompt": f"[WASM_HEX_JS] Write a pure JavaScript function makeWasm_{op_name}() returning a valid Uint8Array WebAssembly binary module exporting {op_name}(a, b) -> i32:",
            "target": (
                f"```js\nfunction makeWasm_{op_name}() {{\n"
                "  return new Uint8Array([\n"
                "    0x00,0x61,0x73,0x6d, 0x01,0x00,0x00,0x00,\n"
                "    0x01,0x07,0x01,0x60,0x02,0x7f,0x7f,0x01,0x7f,\n"
                "    0x03,0x02,0x01,0x00,\n"
                f"    0x07,0x07,0x01,0x03,{fn_bytes[0]},{fn_bytes[1]},{fn_bytes[2]},0x00,0x00,\n"
                f"    0x0a,0x09,0x01,0x07,0x00,0x20,0x00,0x20,0x01,{opcode_hex},0x0b\n"
                "  ]);\n}\n```"
            ),
            "heads": [0.45, 1.0, 1.0, 0.0, 0.0],
        })

    p_mul, p_lin = ec60.gen_stage2_math_rows([0.25, 0.0, 0.0, 0.0, 0.0])
    cc_take = base.sample_bucket(ccore_rows, 1000, rng)
    p_anim_shows = gen_generalist_animated_show_rows(rng, tok, count=1800)
    p_code_js = base.gen_code_js_rows(rng, 2400, [0.35, 1.0, 0.0, 0.0, 0.0])
    p_web = ec60.fix_candor_spelling_in_rows(base.gen_webapp_rows(rng, 2500, [0.40, 1.0, 1.0, 0.0, 1.0]))
    p_three = p_anim_shows[:1400] + base.gen_threejs_webgl_rows(rng, 600, [0.45, 1.0, 1.0, 0.0, 1.0])
    p_math = (p_mul * 2) + base.sample_bucket(p_lin, 820, rng)  # ~2,900 rows
    p_trk = ec60.fix_candor_spelling_in_rows(base.sample_bucket(base.gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 600, rng))

    guar_js = cc_take + wasm_js_rows + p_math
    rest_js = p_code_js + p_web + p_three + p_trk
    js_foundation = (guar_js + base.sample_bucket(rest_js, max(0, quotas["js_wasm_three"] - len(guar_js)), rng))[: quotas["js_wasm_three"]]

    buckets = {
        "machine_hex_asm": hex_asm_pool,
        "c_and_cpp": ccpp_pool,
        "rust_systems": rust_pool,
        "js_wasm_three": js_foundation,
    }
    selected = []
    actual = {}
    for k, need in sorted(quotas.items()):
        part = buckets[k][:need]
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)

    selected = ec60.fix_candor_spelling_in_rows(selected)
    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


def write_kp_eshf_60mb(records_by_name: dict[str, list[dict]]) -> dict:
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)
    rec_json = os.path.join(OUT_DIR, "kp_shelves_records_60mb.json")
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
    rng = random.Random(2026112899)
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_OUT_DIR, exist_ok=True)

    vocab_path = os.path.join(OUT_DIR, "quartet_60mb_vocab1024.json")
    if not os.path.isfile(vocab_path):
        vocab_path = ec60.build_vocab_1024()
    tok = base.load_tokenizer(vocab_path)
    assert len(tok.vocab) == 1024, f"Expected VOCAB=1024, got {len(tok.vocab)}"

    ccore_rows, ccore_counts = base.load_ccore_threejs_clean(tok, max_tokens=1850, limit_per_src=250)
    assert len(ccore_rows) >= 60, f"Expected mandatory CCORE Three.js rows, got {len(ccore_rows)}"

    kaizo_rows, kaizo_recs, kaizo_meta = build_kaizo_60mb(tok, ccore_rows, rng)
    phil_rows, phil_recs, phil_meta = build_phillips_pp_60mb(tok, ccore_rows, rng)

    kaizo_path = os.path.join(OUT_DIR, "kaizo_train.jsonl")
    phil_path = os.path.join(OUT_DIR, "phillips_pp_train.jsonl")

    k_aud = base.audit_and_write_jsonl("kaizo_60m", kaizo_rows, tok, kaizo_path)
    p_aud = base.audit_and_write_jsonl("phillips_pp_60m", phil_rows, tok, phil_path)
    assert k_aud["overlong_dropped"] == 0 and p_aud["overlong_dropped"] == 0, (k_aud, p_aud)
    assert k_aud["rows_written"] == 40000 and p_aud["rows_written"] == 40000, (k_aud, p_aud)

    eshf_info = write_kp_eshf_60mb({
        "kaizo": kaizo_recs,
        "phillips_pp": phil_recs,
    })

    manifest = {
        "stage": "STAGE_2_SWEET_SPOT_60MB_KAIZO_PHILLIPS_PP",
        "vocab_path": vocab_path,
        "vocab_size": len(tok.vocab),
        "target_roy3_spec": {
            "VOCAB": 1024, "CTX": 2048, "D": 768, "L": 12, "H": 12, "HID": 2048,
            "kvHeads": 4, "trainLoops": 2, "banachAlign": True, "banachGamma": 0.75,
            "relu2": True, "NHEADS": 5, "exactBytes": 57727818, "exactMB": 57.73,
        },
        "ccore_threejs_sources": ccore_counts,
        "ccore_threejs_total_loaded": len(ccore_rows),
        "kaizo": {**kaizo_meta, "audit": k_aud, "eshf": eshf_info["kaizo"]},
        "phillips_pp": {**phil_meta, "audit": p_aud, "eshf": eshf_info["phillips_pp"]},
    }
    manifest_path = os.path.join(OUT_DIR, "kp_60mb_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
