"""generate_gpu1_echo_and_music_roy3.py
GPU 1 (RTX 4060 Ti 16GB) Pipeline:
 1. Shipped Evelyn Coding Echo ROY3 (models/evelyn_coding_echo.roy3 + evelyn_coding_echo_micro.roy3)
    with BPE-2048 vocab + CCORE Three.js mix + 5 assistant heads + JS parity check.
 2. Tracker3DS Music ROY3 Base (G:\\EvelynSmoke\\models\\tracker3ds_music.roy3, exact 2,534,560 bytes
    & exact 32-byte ROY3 header matching n3ds_roy3_config.json) + ChipHop Genre .tlora.
 3. CalderaOne Nested-Loop 3-in-1 Elastic BitNet Model (Prelude->CoreLoop->Coda) checkpoint.
"""
import json, os, shutil, subprocess, sys, time, zlib
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
EVELYN_ROOT = os.path.abspath(os.path.join(HERE, ".."))
if EVELYN_ROOT not in sys.path:
    sys.path.insert(0, EVELYN_ROOT)

PY = sys.executable
CORPORA = r"G:\EvelynSmoke\roy3_corpora"
G_MODELS = r"G:\EvelynSmoke\models"
E_MODELS = os.path.join(EVELYN_ROOT, "models")
N3DS_CFG = os.path.abspath(os.path.join(EVELYN_ROOT, "..", "Tracker3DS_2026-11-25", "schemas", "n3ds_roy3_config.json"))


def run_step(label, cmd):
    t0 = time.time()
    print(f"\n=== [GPU1 RTX 4060 Ti] START: {label} ===", flush=True)
    print("CMD:", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=EVELYN_ROOT, check=True)
    print(f"=== [GPU1 RTX 4060 Ti] DONE: {label} ({time.time() - t0:.1f}s) ===", flush=True)


def verify_parity(roy3_path):
    tmp_json = roy3_path + ".js_logits.json"
    js_code = (
        "var fs=require('fs'), R=require('./js/evelyn_roy3.js');"
        "var m=new R.Roy3Model(); m.load(fs.readFileSync(process.argv[1]));"
        "var toks=[102,117,110,99,116,105,111,110,1];"
        "for(var i=0;i<toks.length;i++) m.step(toks[i], i, true);"
        "fs.writeFileSync(process.argv[2], JSON.stringify({tokens:toks, score:Array.from(m.score)}));"
    )
    subprocess.run(["node", "-e", js_code, roy3_path, tmp_json], cwd=EVELYN_ROOT, check=True)
    pr = subprocess.run([PY, os.path.join(HERE, "parity_roy3.py"), roy3_path, tmp_json], cwd=EVELYN_ROOT, capture_output=True, text=True, check=True)
    res = json.loads(pr.stdout.strip().splitlines()[-1])
    if os.path.isfile(tmp_json):
        os.remove(tmp_json)
    print("PARITY CHECK:", os.path.basename(roy3_path), "->", res, flush=True)
    assert res["pass"] and res["cosine"] >= 0.999, f"Parity failed: {res}"
    return res


def main():
    t_start = time.time()
    os.makedirs(E_MODELS, exist_ok=True)
    os.makedirs(G_MODELS, exist_ok=True)

    # 1. Shipped Evelyn Coding Echo ROY3 (Full + 0.5x Matryoshka Micro)
    coding_pairs = os.path.join(CORPORA, "coding_echo_ccore_pairs.jsonl")
    vocab_src = os.path.join(EVELYN_ROOT, "data", "coding_corpus", "vocab.json")
    echo_out = os.path.join(E_MODELS, "evelyn_coding_echo.roy3")
    echo_micro = os.path.join(E_MODELS, "evelyn_coding_echo_micro.roy3")

    run_step("Train Shipped Evelyn Coding Echo ROY3 + 0.5x Matryoshka Micro", [
        PY, os.path.join(HERE, "train_roy3.py"),
        coding_pairs, echo_out,
        "--tokenizer", vocab_src,
        "--CTX", "1536", "--D", "256", "--L", "6", "--H", "8", "--HID", "768",
        "--kv-heads", "2", "--train-loops", "2", "--deeploop", "--relu2",
        "--bitnet-158", "--optimizer", "muon", "--bf16",
        "--z-loss", "1e-4", "--matryoshka", "--export-micro", echo_micro,
        "--pack-intra-doc", "--awq-smooth", "--unlikelihood-rep", "0.05",
        "--max-target-tokens", "384", "--batch", "8", "--epochs", "16",
        "--val-frac", "0.08", "--cuda-device", "1", "--seed", "7",
    ])

    shutil.copyfile(vocab_src, os.path.join(E_MODELS, "evelyn_coding_echo_vocab.json"))
    shutil.copyfile(vocab_src, os.path.join(E_MODELS, "vocab.json"))
    vocab_json = json.load(open(vocab_src, encoding="utf-8"))
    vocab_sz = 256 + len(vocab_json.get("extra") or [])
    crc_echo = zlib.crc32(open(echo_out, "rb").read()) & 0xFFFFFFFF
    echo_meta = {
        "format": "ROY3",
        "trainLoops": 2,
        "dims": {"D": 256, "L": 6, "H": 8, "HID": 768, "kvHeads": 2, "CTX": 1536, "epochs": 16, "maxTargetTokens": 384},
        "microDims": {"D": 128, "L": 6, "H": 4, "HID": 384, "kvHeads": 1, "CTX": 1536},
        "vocabSize": vocab_sz,
        "modelPath": echo_out,
        "microModelPath": echo_micro,
        "vocabPath": os.path.join(E_MODELS, "evelyn_coding_echo_vocab.json"),
        "bytes": os.path.getsize(echo_out),
        "microBytes": os.path.getsize(echo_micro),
        "baseCrcHex": f"{crc_echo:08x}",
        "ccoreIncluded": True,
        "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "trainer": "train_roy3.py",
    }
    with open(os.path.join(E_MODELS, "evelyn_coding_echo_meta.json"), "w", encoding="utf-8") as f:
        json.dump(echo_meta, f, indent=2)

    verify_parity(echo_out)
    verify_parity(echo_micro)

    # 2. Tracker3DS Music ROY3 Base (exact 2,534,560 bytes & 32-byte ROY3 header) + Genre .tlora
    music_pairs = os.path.join(CORPORA, "tracker3ds_music_pairs.jsonl")
    chiphop_pairs = os.path.join(CORPORA, "tracker3ds_chiphop_pairs.jsonl")
    music_tok = os.path.join(CORPORA, "music_roy3_tok.json")
    music_out = os.path.join(G_MODELS, "tracker3ds_music.roy3")
    music_lora = os.path.join(G_MODELS, "tracker3ds_chiphop.tlora")
    music_lora_tmp = os.path.join(G_MODELS, "_tmp_music_lora_base.roy3")

    run_step("Train Tracker3DS Music ROY3 Base (2,534,560 bytes exact spec)", [
        PY, os.path.join(HERE, "train_roy3.py"),
        music_pairs, music_out,
        "--tokenizer", music_tok,
        "--VOCAB", "1024", "--CTX", "1024", "--D", "256", "--L", "4", "--H", "8", "--HID", "768",
        "--kv-heads", "2", "--train-loops", "2", "--deeploop",
        "--bitnet-158", "--optimizer", "muon", "--bf16",
        "--z-loss", "1e-4", "--pack-intra-doc", "--awq-smooth",
        "--max-target-tokens", "256", "--batch", "12", "--epochs", "16",
        "--val-frac", "0.05", "--cuda-device", "1", "--seed", "303",
    ])

    cfg = json.load(open(N3DS_CFG, encoding="utf-8"))
    actual_bytes = os.path.getsize(music_out)
    actual_hex = open(music_out, "rb").read(32).hex()
    print(f"Tracker3DS header hex: {actual_hex} (expected {cfg['header']['hex']})")
    print(f"Tracker3DS file bytes: {actual_bytes} (expected {cfg['bytes']['fileInt8']})")
    assert actual_bytes == cfg["bytes"]["fileInt8"], f"Expected {cfg['bytes']['fileInt8']} bytes, got {actual_bytes}"
    assert actual_hex == cfg["header"]["hex"], f"Header hex mismatch: {actual_hex} != {cfg['header']['hex']}"
    verify_parity(music_out)

    run_step("Train Tracker3DS ChipHop Genre .tlora Cartridge", [
        PY, os.path.join(HERE, "train_roy3.py"),
        chiphop_pairs, music_lora_tmp,
        "--tokenizer", music_tok,
        "--VOCAB", "1024", "--CTX", "1024", "--D", "256", "--L", "4", "--H", "8", "--HID", "768",
        "--kv-heads", "2", "--train-loops", "2", "--deeploop",
        "--resume", music_out, "--lora-base", music_out,
        "--lora-rank", "4", "--lora-alpha", "8", "--lora-out", music_lora,
        "--optimizer", "adamw", "--lr", "1e-3", "--z-loss", "1e-4",
        "--epochs", "10", "--batch", "8", "--val-frac", "0", "--cuda-device", "1",
    ])
    if os.path.isfile(music_lora_tmp):
        os.remove(music_lora_tmp)

    # 3. CalderaOne 3-in-1 NestedLoopEvelynModel (Prelude->Shared Core->Coda) Preemption-Safe Train
    from train_lab.nested_loop_model import NestedLoopEvelynModel
    from train_lab.muon import CheckpointableMuonAdamW
    from train_lab.packed_dataset import PackedSequenceDataset, build_intra_doc_causal_mask
    from train_lab.stability_and_awq import cross_entropy_with_z_loss
    from train_lab.spot_safe_runner import atomic_save_checkpoint
    import train_roy3 as t3

    print("\n=== [GPU1 RTX 4060 Ti] START: Train CalderaOne 3-in-1 NestedLoopEvelynModel ===", flush=True)
    dev = torch.device("cuda:1" if torch.cuda.device_count() > 1 else "cuda:0")
    caldera_dir = os.path.join(G_MODELS, "caldera_one_nested")
    raw_rows = [json.loads(l) for l in open(os.path.join(CORPORA, "evelyn_sovereign_base_pairs.jsonl"), encoding="utf-8") if l.strip()]
    tok_pairs = [(t3.encode_tokens(r["prompt"], 4096)[:512], t3.encode_tokens(r["target"], 4096)[:384]) for r in raw_rows[:2400]]
    ds = PackedSequenceDataset(tok_pairs, seq_len=1024)
    c_model = NestedLoopEvelynModel(
        vocab_size=4096, d_model=512, ffn_dim=1536, n_heads=8, n_kv_heads=2,
        n_prelude=2, n_core=4, n_coda=2
    ).to(dev)
    c_opt = CheckpointableMuonAdamW(c_model.named_parameters(), muon_lr=0.02, adam_lr=3e-4)
    c_model.train()
    bs = 4
    g_step = 0
    for ep in range(4):
        tot_l = 0.0
        n_b = 0
        for i in range(0, len(ds), bs):
            batch_items = [ds[k] for k in range(i, min(len(ds), i + bs))]
            bx = torch.stack([b[0] for b in batch_items]).to(dev)
            by = torch.stack([b[1] for b in batch_items]).to(dev)
            bd = torch.stack([b[2] for b in batch_items]).to(dev)
            amask = build_intra_doc_causal_mask(bd)
            w_mult = 0.5 if (g_step % 3 == 1) else 1.0
            loops = 4 if (g_step % 4 == 0) else 2
            with torch.autocast("cuda", dtype=torch.bfloat16):
                logits = c_model(bx, width_mult=w_mult, core_loops=loops, attn_mask=amask)
            loss, _ce, _zl = cross_entropy_with_z_loss(logits, by, z_weight=1e-4)
            c_opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(c_model.parameters(), 1.0)
            c_opt.step()
            tot_l += float(loss.item())
            n_b += 1
            g_step += 1
        print(f"  CalderaOne NestedLoop ep {ep+1}/4 steps={g_step} loss={tot_l/max(1,n_b):.4f}", flush=True)
    ckpt_p = atomic_save_checkpoint(caldera_dir, g_step, c_model, c_opt, extra={"ccoreIncluded": True, "format": "NestedLoopBitNet158"})
    print(f"Saved CalderaOne NestedLoop checkpoint -> {ckpt_p} ({os.path.getsize(ckpt_p)} bytes)", flush=True)
    print(f"\nALL GPU1 (RTX 4060 Ti) ROY3 MODELS COMPLETED IN {time.time() - t_start:.1f}s!", flush=True)


if __name__ == "__main__":
    main()
