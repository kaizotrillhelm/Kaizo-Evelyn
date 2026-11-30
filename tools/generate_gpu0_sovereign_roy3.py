"""generate_gpu0_sovereign_roy3.py
GPU 0 (RTX 3090 24GB) Sovereign ROY3 Base + Matryoshka Micro + 1-Pass + LFVM & Domain .tlora +
Harness-GRPO (lr=2e-5, Goldilocks, STE Schulman KL) + w=0.5 Super-Adapter Pipeline.
"""
import json, os, subprocess, sys, time, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
EVELYN_ROOT = os.path.abspath(os.path.join(HERE, ".."))
PY = sys.executable

CORPORA = r"G:\EvelynSmoke\roy3_corpora"
MODELS_OUT = r"G:\EvelynSmoke\models"
LFVM_ROOT = r"G:\EvelynSmoke\lfvm_loras"
LFVM_OUT = os.path.join(LFVM_ROOT, "out")
CARTS_OUT = os.path.join(MODELS_OUT, "cartridges")


def run_step(label, cmd):
    t0 = time.time()
    print(f"\n=== [GPU0 RTX 3090] START: {label} ===", flush=True)
    print("CMD:", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=EVELYN_ROOT, check=True)
    print(f"=== [GPU0 RTX 3090] DONE: {label} ({time.time() - t0:.1f}s) ===", flush=True)


def verify_parity(roy3_path, lora_path=None):
    tmp_json = roy3_path + ".js_logits.json"
    js_code = (
        "var fs=require('fs'), R=require('./js/evelyn_roy3.js');"
        "var m=new R.Roy3Model(); m.load(fs.readFileSync(process.argv[1]));"
        "if(process.argv[3]) m.attachLora(fs.readFileSync(process.argv[3]));"
        "var toks=[91,108,102,118,109,93,32,97,1];"
        "for(var i=0;i<toks.length;i++) m.step(toks[i], i, true);"
        "fs.writeFileSync(process.argv[2], JSON.stringify({tokens:toks, score:Array.from(m.score)}));"
    )
    node_args = ["node", "-e", js_code, roy3_path, tmp_json]
    if lora_path:
        node_args.append(lora_path)
    subprocess.run(node_args, cwd=EVELYN_ROOT, check=True)
    py_args = [PY, os.path.join(HERE, "parity_roy3.py"), roy3_path, tmp_json]
    if lora_path:
        py_args.append(lora_path)
    pr = subprocess.run(py_args, cwd=EVELYN_ROOT, capture_output=True, text=True, check=True)
    res = json.loads(pr.stdout.strip().splitlines()[-1])
    print("PARITY CHECK:", os.path.basename(roy3_path), os.path.basename(lora_path) if lora_path else "", "->", res, flush=True)
    assert res["pass"] and res["cosine"] >= 0.999, f"Parity failed: {res}"
    return res


def main():
    t_start = time.time()
    os.makedirs(MODELS_OUT, exist_ok=True)
    os.makedirs(LFVM_OUT, exist_ok=True)
    os.makedirs(CARTS_OUT, exist_ok=True)

    base_pairs = os.path.join(CORPORA, "evelyn_sovereign_base_pairs.jsonl")
    looped_roy3 = os.path.join(MODELS_OUT, "evelyn_80m_looped.roy3")
    looped_pt = os.path.join(MODELS_OUT, "evelyn_80m_looped.pt")
    micro_roy3 = os.path.join(MODELS_OUT, "evelyn_80m_micro.roy3")
    pass1_roy3 = os.path.join(MODELS_OUT, "evelyn_80m_1pass.roy3")

    # 1. Sovereign 80M Elastic Looped ROY3 Base + Matryoshka 0.5x Micro Slice
    run_step("Train Sovereign 80M Looped ROY3 Base + 0.5x Matryoshka Micro", [
        PY, os.path.join(HERE, "train_roy3.py"),
        base_pairs, looped_roy3,
        "--VOCAB", "4096", "--CTX", "2048", "--D", "1024", "--L", "8", "--H", "16", "--HID", "2816",
        "--kv-heads", "4", "--train-loops", "2", "--deeploop", "--relu2", "--rope-base", "100000",
        "--bitnet-158", "--optimizer", "muon", "--bf16", "--sdpa", "--grad-ckpt",
        "--z-loss", "1e-4", "--matryoshka", "--export-micro", micro_roy3,
        "--pack-intra-doc", "--awq-smooth", "--unlikelihood-rep", "0.05",
        "--max-target-tokens", "256", "--batch", "4", "--grad-accum", "2", "--epochs", "6",
        "--val-frac", "0.05", "--checkpoint", looped_pt, "--cuda-device", "0", "--seed", "42",
    ])

    with open(looped_roy3, "rb") as f:
        head_magic = f.read(4)
        f.seek(0)
        crc_looped = zlib.crc32(f.read()) & 0xFFFFFFFF
    assert head_magic == b"ROY3", f"Expected ROY3 magic, got {head_magic}"
    crc_hex = f"{crc_looped:08x}"

    meta_looped = {
        "format": "ROY3",
        "path": looped_roy3,
        "microPath": micro_roy3,
        "checkpointPath": looped_pt,
        "bytes": os.path.getsize(looped_roy3),
        "microBytes": os.path.getsize(micro_roy3),
        "baseCrc": crc_looped,
        "baseCrcHex": crc_hex,
        "dims": {"VOCAB": 4096, "CTX": 2048, "D": 1024, "L": 8, "H": 16, "HID": 2816, "kvHeads": 4, "trainLoops": 2},
        "microDims": {"VOCAB": 4096, "CTX": 2048, "D": 512, "L": 8, "H": 8, "HID": 1408, "kvHeads": 2, "trainLoops": 2},
        "ccoreIncluded": True,
        "upgrades": ["BitNet-1.58", "Muon-NS5", "DeepLoop", "ReLU2", "GQA", "Matryoshka-0.5x", "Z-Loss-1e-4", "IntraDocCausalMask", "AWQ-Smooth", "Unlikelihood-Rep"],
    }
    with open(os.path.join(MODELS_OUT, "evelyn_80m_looped.meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta_looped, f, indent=2)

    verify_parity(looped_roy3)
    verify_parity(micro_roy3)

    # 2. Sovereign 80M 1-Pass ROY3 Base (fast single-pass + CRC mismatch control)
    run_step("Train Sovereign 80M 1-Pass ROY3 Base", [
        PY, os.path.join(HERE, "train_roy3.py"),
        base_pairs, pass1_roy3,
        "--VOCAB", "4096", "--CTX", "2048", "--D", "1024", "--L", "8", "--H", "16", "--HID", "2816",
        "--kv-heads", "4", "--train-loops", "1", "--relu2", "--rope-base", "100000",
        "--bitnet-158", "--optimizer", "muon", "--bf16", "--sdpa", "--grad-ckpt",
        "--z-loss", "1e-4", "--pack-intra-doc", "--awq-smooth", "--unlikelihood-rep", "0.05",
        "--max-target-tokens", "256", "--batch", "4", "--grad-accum", "2", "--epochs", "4",
        "--val-frac", "0.05", "--cuda-device", "0", "--seed", "43",
    ])
    verify_parity(pass1_roy3)

    # 3. Train All 4 LFVM .tlora Cartridges Directly on Quantized evelyn_80m_looped.roy3
    run_step("Train 4 LFVM .tlora Cartridges (lfvm_router, showkit_lexicon, kind_router, gate_repair)", [
        PY, os.path.join(HERE, "train_many_loras.py"),
        LFVM_ROOT, "-", looped_roy3, LFVM_OUT, "14",
        "--force-pinned", "--z-loss", "1e-4", "--batch", "12", "--cuda-device", "0", "--seed", "42",
    ])

    # 4. Train 5 Specialist Domain + CCORE .tlora Cartridges
    spec_root = os.path.join(CORPORA, "specialist_loras")
    run_step("Train 5 Specialist Domain + CCORE .tlora Cartridges", [
        PY, os.path.join(HERE, "train_many_loras.py"),
        spec_root, "-", looped_roy3, CARTS_OUT, "8",
        "--force-pinned", "--z-loss", "1e-4", "--batch", "8", "--cuda-device", "0", "--seed", "101",
    ])

    # 5. Harness-Adapter GRPO (lr=2e-5, Goldilocks 0 < wins < K, STE Schulman KL)
    grpo_traces = os.path.join(CORPORA, "harness_grpo_traces.jsonl")
    coding_tlora = os.path.join(CARTS_OUT, "coding_ccore.tlora")
    threejs_tlora = os.path.join(CARTS_OUT, "threejs_scenes.tlora")
    grpo_tlora = os.path.join(CARTS_OUT, "harness_grpo.tlora")
    super_tlora = os.path.join(CARTS_OUT, "merged_super_harness.tlora")

    run_step("Run Harness-Adapter GRPO (lr=2e-5, STE Schulman KL, Goldilocks Filter)", [
        PY, os.path.join(HERE, "train_lora_rlvr.py"),
        grpo_traces,
        "--base", looped_roy3,
        "--init-tlora", coding_tlora,
        "--tlora-out", grpo_tlora,
        "--rank", "16", "--lr", "2e-5", "--beta", "0.01", "--epochs", "2", "--grpo",
    ])

    # 6. Rank-Concatenated w=0.5 Super-Adapter Merge (harness_grpo + threejs_scenes -> rank 32)
    run_step("Merge w=0.5 Rank-Concatenated Super-Adapter", [
        PY, os.path.join(HERE, "train_lora_rlvr.py"),
        "--base", looped_roy3,
        "--merge-tloras", f"{grpo_tlora},{threejs_tlora}",
        "--tlora-out", super_tlora,
    ])
    verify_parity(looped_roy3, super_tlora)

    print(f"\nALL GPU0 (RTX 3090) ROY3 MODELS & CARTRIDGES COMPLETED IN {time.time() - t_start:.1f}s!", flush=True)


if __name__ == "__main__":
    main()
