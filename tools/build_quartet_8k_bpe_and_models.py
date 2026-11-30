#!/usr/bin/env python3
"""tools/build_quartet_8k_bpe_and_models.py
Builds the Sovereign Default 8,192-Token BPE Code+Prose Vocabulary (`quartet_vocab8192_bpe.json`)
and warm-starts the 4 Sovereign Quartet ROY3 models (`kaizo`, `phillips_pp`, `evelyn`, `candor`)
from `VOCAB = 1024` (`models/quartet_60mb/*_60m.roy3`) to `VOCAB = 8192` (`models/quartet_8k_bpe/*_60m_8k.roy3`).

Key Properties:
  1. Preserves IDs `0..1023` (`0 = PAD`, `1 = EOS`, `2..255 = raw byte fallback`, `256..1023 = existing Quartet 1k phrases`)
     so all pretrained weights for IDs `0..1023` transfer 1:1 with zero shift.
  2. Mines `7,168` high-frequency GPT-style pre-tokenized BPE subwords (`1024..8191`, lengths 2..18 chars) across
     Three.js, WebGL/GLSL shaders, HTML5/CSS3, ES5/ES6 JS, C/C++/Rust/x86 ASM, Python, and technical English prose —
     strictly excluding any held-out benchmark prompt (`lighthouse_cove_prompt.txt`).
  3. Initializes new embedding rows `1024..8191` via norm-preserving compositional subword mean over `emb_1k`,
     preserving all 12 Transformer blocks (`wq, wk, wv, wo, f1, f2, g1, g2, gf`) and Banach/GQA/ReLU2 flags 1:1.
"""
import collections
import glob
import json
import os
import re
import shutil
import sys
import time

import torch

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import roy3_hybrid_cpu_gpu as hyb
import train_roy3 as t3
import train_roy3_continual as tc

TARGET_VOCAB = 8192
PRETOK_RE = re.compile(r" ?[A-Za-z_][A-Za-z0-9_]*| ?[0-9]+| ?[^\r\nA-Za-z0-9_\s]+|\n[ \t]*|[ \t]+")

CURATED_PRIORITY_SUBWORDS = [
    # Three.js / WebGL / GLSL / Shaders / Diorama idioms
    "THREE.", "new THREE.", "OrbitControls", "InstancedMesh", "ShaderMaterial",
    "MeshStandardMaterial", "MeshPhysicalMaterial", "MeshBasicMaterial", "PointsMaterial",
    "DirectionalLight", "HemisphereLight", "PointLight", "SpotLight", "AmbientLight",
    "PerspectiveCamera", "WebGLRenderer", "BufferGeometry", "BufferAttribute",
    "BoxGeometry", "CylinderGeometry", "ConeGeometry", "SphereGeometry", "CircleGeometry", "PlaneGeometry",
    "ACESFilmicToneMapping", "PCFSoftShadowMap", "SRGBColorSpace", "AdditiveBlending", "DoubleSide",
    "FogExp2", "Object3D", "Vector3", "Vector2", "Matrix4", "Quaternion", "Color", "Clock", "Group", "Mesh", "Points",
    "setMatrixAt", "setColorAt", "instanceMatrix", "instanceColor", "needsUpdate",
    "castShadow", "receiveShadow", "shadowMap", "mapSize", "toneMapping", "toneMappingExposure", "outputColorSpace",
    "enableDamping", "dampingFactor", "autoRotate", "autoRotateSpeed", "minDistance", "maxDistance",
    "minPolarAngle", "maxPolarAngle", "preserveDrawingBuffer", "devicePixelRatio", "updateProjectionMatrix",
    "requestAnimationFrame", "innerWidth", "innerHeight", "addEventListener", "getElementById", "querySelector",
    "classList", "toggle(", "textContent", "backdrop-filter", "pointer-events", "border-radius", "letter-spacing",
    "text-transform", "font-family", "font-weight", "font-size", "background", "rgba(", "hsla(", "transition",
    "importmap", "unpkg.com", "esm.sh", "three/addons/", "controls/", "mulberry32", "emissive", "emissiveIntensity",
    "roughness", "metalness", "transparent", "opacity", "transmission", "clearcoat", "uniforms",
    "vertexShader", "fragmentShader", "modelViewMatrix", "projectionMatrix", "normalMatrix", "gl_Position", "gl_FragColor",
    "smoothstep(", "normalize(", "varying ", "uniform ", "vec2 ", "vec3 ", "vec4 ", "float ", "void main()",
    "lerpColors(", "setHex(", "Math.sin(", "Math.cos(", "Math.hypot(", "Math.floor(", "Math.min(", "Math.max(",
    "Math.abs(", "Math.pow(", "Math.sqrt(", "Math.imul(", "Math.sign(", "Math.round(", "Math.PI",
    "Float32Array", "Int16Array", "Int32Array", "Uint8Array", "Uint16Array", "Uint32Array",
]


def collect_clean_corpus_texts() -> list[str]:
    texts = []
    # 1. JS runtime modules & HTML studios
    for fp in sorted(glob.glob(os.path.join(ROOT, "js", "*.js")) + glob.glob(os.path.join(ROOT, "js", "*.html"))):
        try:
            texts.append(open(fp, "r", encoding="utf-8", errors="ignore").read()[:60000])
        except Exception:
            pass
    # 2. C / ASM / Python tools (excluding held-out prompt)
    for fp in sorted(glob.glob(os.path.join(ROOT, "c", "*.c")) + glob.glob(os.path.join(ROOT, "c", "*.h")) + glob.glob(os.path.join(HERE, "*.py"))):
        if "lighthouse_cove" in os.path.basename(fp).lower():
            continue
        try:
            texts.append(open(fp, "r", encoding="utf-8", errors="ignore").read()[:50000])
        except Exception:
            pass
    # 3. Clean non-held-out JSONL pairs (voxel diorama non-held-out themes + complex 3D env + quartet corpora)
    jsonl_cands = (
        glob.glob(os.path.join(ROOT, "data", "voxel_diorama_lora", "kaizo", "*.jsonl"))
        + glob.glob(os.path.join(ROOT, "data", "kp_1m_scene_lora", "kaizo", "*.jsonl"))
        + glob.glob(os.path.join(ROOT, "data", "quartet_60mb", "*.jsonl"))
    )
    for jfp in sorted(jsonl_cands):
        try:
            with open(jfp, "r", encoding="utf-8", errors="ignore") as f:
                for idx, line in enumerate(f):
                    if idx >= 180:
                        break
                    if "lighthouse cove" in line.lower():
                        continue
                    row = json.loads(line)
                    texts.append(str(row.get("prompt", "")) + "\n" + str(row.get("target", "")))
        except Exception:
            pass
    return texts


def train_fast_bpe_extra(base_extra: list[str], texts: list[str], target_vocab: int = 8192) -> list[str]:
    seen = set()
    extra = []
    for s in base_extra:
        s = str(s)
        if len(s) >= 2 and s not in seen:
            seen.add(s)
            extra.append(s)

    for s in CURATED_PRIORITY_SUBWORDS:
        if 256 + len(extra) >= target_vocab:
            break
        if len(s) >= 2 and s not in seen:
            seen.add(s)
            extra.append(s)

    # Count pre-tokenized word/code chunks across the corpus for O(unique_chunks) ultra-fast BPE!
    word_counts = collections.Counter()
    for doc in texts:
        for tok_str in PRETOK_RE.findall(doc):
            if 2 <= len(tok_str) <= 32:
                # Keep ASCII/Latin-1 byte-representable strings cleanly
                if all(2 <= ord(ch) <= 255 for ch in tok_str):
                    word_counts[tok_str] += 1

    # Represent each unique chunk (top 25,000 most frequent chunks) as a list of byte/token strings
    vocab_id_to_str = [""] * 256
    for i in range(2, 256):
        vocab_id_to_str[i] = chr(i)
    str_to_id = {chr(i): i for i in range(2, 256)}
    for s in extra:
        str_to_id[s] = len(vocab_id_to_str)
        vocab_id_to_str.append(s)

    words = []
    freqs = []
    for w_str, cnt in word_counts.most_common(28000):
        if w_str in str_to_id:
            continue
        seq = [ord(ch) for ch in w_str]
        words.append(seq)
        freqs.append(cnt)

    # Iterative BPE pair merge over weighted unique chunks!
    pair_counts = collections.Counter()
    pair_to_words = collections.defaultdict(set)
    for wi, seq in enumerate(words):
        f = freqs[wi]
        for j in range(len(seq) - 1):
            p = (seq[j], seq[j + 1])
            pair_counts[p] += f
            pair_to_words[p].add(wi)

    word_cap = target_vocab - 2400
    while len(vocab_id_to_str) < word_cap and pair_counts:
        best_pair, best_cnt = pair_counts.most_common(1)[0]
        if best_cnt < 2:
            break
        del pair_counts[best_pair]
        a_id, b_id = best_pair
        merged_str = vocab_id_to_str[a_id] + vocab_id_to_str[b_id]
        affected = list(pair_to_words.pop(best_pair, ()))
        if len(merged_str) > 18 or merged_str in seen:
            continue

        new_id = len(vocab_id_to_str)
        vocab_id_to_str.append(merged_str)
        seen.add(merged_str)
        extra.append(merged_str)

        for wi in affected:
            seq = words[wi]
            if len(seq) < 2:
                continue
            f = freqs[wi]
            for j in range(len(seq) - 1):
                op = (seq[j], seq[j + 1])
                if op != best_pair and op in pair_counts:
                    pair_counts[op] -= f
                    if pair_counts[op] <= 0:
                        del pair_counts[op]
            new_seq = []
            j = 0
            n_s = len(seq)
            while j < n_s:
                if j + 1 < n_s and seq[j] == a_id and seq[j + 1] == b_id:
                    new_seq.append(new_id)
                    j += 2
                else:
                    new_seq.append(seq[j])
                    j += 1
            words[wi] = new_seq
            for j in range(len(new_seq) - 1):
                np_pair = (new_seq[j], new_seq[j + 1])
                pair_counts[np_pair] += f
                pair_to_words[np_pair].add(wi)

    # Phase 2: Cross-punctuation code-idiom BPE merges (2,400 slots up to target_vocab = 8192)
    # Mines high-frequency JS/HTML/CSS/Three.js/GLSL/C/Rust compound tokens (e.g. `=new THREE.`, `);`, `0.5,`, `style.`)!
    line_counts = collections.Counter()
    for doc in texts:
        for ln in doc.splitlines():
            ln_s = ln.strip()
            if 4 <= len(ln_s) <= 180 and all(2 <= ord(ch) <= 255 for ch in ln_s):
                line_counts[ln_s] += 1

    # Greedy encode the top 6,000 unique code lines with current vocab, then run fast BPE merges across punctuation!
    by_first = [[] for _ in range(256)]
    for idx_v in range(256, len(vocab_id_to_str)):
        sv = vocab_id_to_str[idx_v]
        by_first[ord(sv[0]) & 0xFF].append((len(sv), idx_v, sv))
    for c0 in range(256):
        by_first[c0].sort(key=lambda x: -x[0])

    def enc_cur(s: str) -> list[int]:
        out_l = []
        i_c, n_c = 0, len(s)
        while i_c < n_c:
            c0 = ord(s[i_c]) & 0xFF
            hit = -1
            for slen, tid, st in by_first[c0]:
                if i_c + slen <= n_c and s[i_c:i_c + slen] == st:
                    hit = tid
                    i_c += slen
                    break
            if hit >= 0:
                out_l.append(hit)
            else:
                out_l.append(c0)
                i_c += 1
        return out_l

    c_seqs, c_freqs = [], []
    cp_counts = collections.Counter()
    cp_to_lines = collections.defaultdict(set)
    for ln_s, cnt in line_counts.most_common(6500):
        sq = enc_cur(ln_s)
        li = len(c_seqs)
        c_seqs.append(sq)
        c_freqs.append(cnt)
        for j in range(len(sq) - 1):
            p = (sq[j], sq[j + 1])
            cp_counts[p] += cnt
            cp_to_lines[p].add(li)

    while len(vocab_id_to_str) < target_vocab and cp_counts:
        best_pair, best_cnt = cp_counts.most_common(1)[0]
        if best_cnt < 2:
            break
        del cp_counts[best_pair]
        a_id, b_id = best_pair
        merged_str = vocab_id_to_str[a_id] + vocab_id_to_str[b_id]
        affected = list(cp_to_lines.pop(best_pair, ()))
        if len(merged_str) > 22 or merged_str in seen or "\n" in merged_str or "\r" in merged_str:
            continue

        new_id = len(vocab_id_to_str)
        vocab_id_to_str.append(merged_str)
        seen.add(merged_str)
        extra.append(merged_str)

        for li in affected:
            sq = c_seqs[li]
            if len(sq) < 2:
                continue
            f = c_freqs[li]
            for j in range(len(sq) - 1):
                op = (sq[j], sq[j + 1])
                if op != best_pair and op in cp_counts:
                    cp_counts[op] -= f
                    if cp_counts[op] <= 0:
                        del cp_counts[op]
            nsq = []
            j = 0
            ns = len(sq)
            while j < ns:
                if j + 1 < ns and sq[j] == a_id and sq[j + 1] == b_id:
                    nsq.append(new_id)
                    j += 2
                else:
                    nsq.append(sq[j])
                    j += 1
            c_seqs[li] = nsq
            for j in range(len(nsq) - 1):
                np_p = (nsq[j], nsq[j + 1])
                cp_counts[np_p] += f
                cp_to_lines[np_p].add(li)

    # Pad cleanly if < target_vocab (deterministic 2-byte code pairs)
    for c1 in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.;:()[]{}":
        if 256 + len(extra) >= target_vocab:
            break
        for c2 in "abcdefghijklmnopqrstuvwxyz0123456789_ ":
            if 256 + len(extra) >= target_vocab:
                break
            cand = c1 + c2
            if cand not in seen:
                seen.add(cand)
                extra.append(cand)

    return extra[:target_vocab - 256]


def warmstart_roy3_to_8k(src_roy3: str, dst_roy3: str, tok_1k: dict, vocab_8k_tokens: list[str]):
    model_1k = tc.load_roy3_weights(src_roy3, "cpu")
    old_vocab = model_1k.VOCAB
    new_vocab = len(vocab_8k_tokens)
    assert new_vocab == TARGET_VOCAB, f"Expected {TARGET_VOCAB}, got {new_vocab}"

    moe_cfg = None
    m8 = t3.Roy3Torch(
        new_vocab, model_1k.CTX, model_1k.D, model_1k.L, model_1k.H, model_1k.HID,
        model_1k.use_rope, model_1k.nheads, model_1k.train_loops,
        moe=moe_cfg, deeploop=model_1k.deeploop, smelt=model_1k.smelt,
        kv_heads=model_1k.kv_heads, relu2=model_1k.relu2, rope_base=model_1k.rope_base,
        banach_align=model_1k.banach_align, banach_gamma=model_1k.banach_gamma,
    )

    with torch.no_grad():
        old_emb = model_1k.emb.weight.data  # [1024, D]
        target_rms = old_emb[2:].pow(2).mean(dim=-1).sqrt().median().item()
        m8.emb.weight.data[:old_vocab].copy_(old_emb)

        for tid in range(old_vocab, new_vocab):
            sub_s = vocab_8k_tokens[tid]
            constituent_ids = [cid for cid in tok_1k["encode"](sub_s) if 2 <= cid < old_vocab]
            if not constituent_ids:
                constituent_ids = [32]
            vec = old_emb[constituent_ids].mean(dim=0)
            v_rms = float(vec.pow(2).mean().sqrt().item())
            if v_rms > 1e-6:
                vec = vec * (target_rms / v_rms)
            m8.emb.weight.data[tid].copy_(vec)

        for sb, db in zip(model_1k.blocks, m8.blocks):
            db.load_state_dict(sb.state_dict())
        m8.gf.load_state_dict(model_1k.gf.state_dict())
        if model_1k.head is not None and m8.head is not None:
            m8.head.load_state_dict(model_1k.head.state_dict())

    prev_q = t3.QAT["on"]
    t3.QAT["on"] = False
    os.makedirs(os.path.dirname(dst_roy3), exist_ok=True)
    t3.export_roy3(m8, dst_roy3)
    t3.QAT["on"] = prev_q


def main():
    t0 = time.perf_counter()
    v1k_path = os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json")
    base_1k_json = json.load(open(v1k_path, "r", encoding="utf-8"))
    tok_1k = hyb.load_subword_vocab(v1k_path)

    texts = collect_clean_corpus_texts()
    extra_8k = train_fast_bpe_extra(base_1k_json.get("extra", []), texts, target_vocab=TARGET_VOCAB)
    vocab_obj = {"extra": extra_8k}

    out_model_dir = os.path.join(ROOT, "models", "quartet_8k_bpe")
    out_data_dir = os.path.join(ROOT, "data", "quartet_8k_bpe")
    os.makedirs(out_model_dir, exist_ok=True)
    os.makedirs(out_data_dir, exist_ok=True)

    v8k_model_path = os.path.join(out_model_dir, "quartet_vocab8192_bpe.json")
    v8k_data_path = os.path.join(out_data_dir, "quartet_vocab8192_bpe.json")
    for p in (v8k_model_path, v8k_data_path, os.path.join(ROOT, "data", "coding_corpus", "vocab.json")):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(vocab_obj, f, ensure_ascii=False, indent=2)

    tok_8k = hyb.load_subword_vocab(v8k_model_path)
    assert tok_8k["vocab_size"] == TARGET_VOCAB, f"Vocab size mismatch: {tok_8k['vocab_size']}"

    # Measure compression ratio on Lighthouse Cove prompt & voxel diorama HTML!
    lh_prompt = open(os.path.join(ROOT, "data", "lighthouse_cove_prompt.txt"), "r", encoding="utf-8").read().strip()
    sample_row = json.loads(open(os.path.join(ROOT, "data", "voxel_diorama_lora", "kaizo", "lora_kaizo_voxel_diorama.jsonl"), "r", encoding="utf-8").readline())
    sample_html = sample_row["target"]

    p_1k, p_8k = len(tok_1k["encode"](lh_prompt)), len(tok_8k["encode"](lh_prompt))
    h_1k, h_8k = len(tok_1k["encode"](sample_html)), len(tok_8k["encode"](sample_html))
    print(
        f"[8K-BPE VOCAB READY] vocab_size={tok_8k['vocab_size']} | "
        f"Prompt tokens: {p_1k} -> {p_8k} ({p_1k/max(1,p_8k):.2f}x smaller) | "
        f"Scene HTML tokens: {h_1k} -> {h_8k} ({h_1k/max(1,h_8k):.2f}x smaller, {len(sample_html)/max(1,h_8k):.2f} chars/tok)",
        flush=True,
    )

    for name in ("kaizo", "phillips_pp", "evelyn", "candor"):
        src = os.path.join(ROOT, "models", "quartet_60mb", f"{name}_60m.roy3")
        dst = os.path.join(out_model_dir, f"{name}_60m_8k.roy3")
        if os.path.isfile(src):
            warmstart_roy3_to_8k(src, dst, tok_1k, tok_8k["tokens"])
            eshf_src = os.path.join(ROOT, "models", "quartet_60mb", f"{name}.eshf")
            if os.path.isfile(eshf_src):
                shutil.copy2(eshf_src, os.path.join(out_model_dir, f"{name}.eshf"))
            print(f"[WARM-STARTED 8K ROY3] {dst} ({os.path.getsize(dst):,} bytes)", flush=True)

    print(f"[DONE] Total build + warm-start wall time: {time.perf_counter() - t0:.2f}s", flush=True)


if __name__ == "__main__":
    main()
