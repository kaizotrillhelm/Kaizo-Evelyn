#!/usr/bin/env python3
"""tools/prepare_inkblot_gguf.py - Control-Preserving Mixed-Precision GGUF Recipe for Ex0bit/Inkblot-2-mini.

   Why this script exists:
     Ex0bit/Inkblot-2-mini (built with eelbaz/Recursive-Self-Improving-Loopers rse_looper) achieves
     +20.3 pp blind math and 0% repeats by surgically editing ONLY 327 BF16/FP32 loop-control tensors
     (~0.84% mean delta across norms, memory gates, short convolutions, MoE routers, and attention
     output projections) while leaving all 24.4B quantized expert & vision weights untouched.
     Naive uniform Q4 quantization crushes those 0.84% FP32/BF16 loop-control edits.

   Safety & Disk Rules:
     - Never downloads anything unless --download is explicitly passed AND EVELYN_DATA_DISK points
       to a non-E: volume (e.g. G:\\EvelynSmoke\\inkblot).
     - --print-recipe outputs the exact llama-quantize --tensor-type mixed-precision rules keeping
       all 327 loop-control tensors in F16/F32 while keeping MoE expert FFN blocks in Q4_K_M.
"""
import argparse
import json
import os
import sys

HF_REPO = "Ex0bit/Inkblot-2-mini"

# Exact tensor-type overrides preserving rse_looper's 327 BF16/FP32 loop-control tensors:
LOOP_CONTROL_TENSOR_TYPES = [
    # 1. RMSNorms / Loop Memory Gates (keep F32)
    r"blk\.[0-9]+\.attn_norm\.weight=f32",
    r"blk\.[0-9]+\.ffn_norm\.weight=f32",
    r"blk\.[0-9]+\.post_attention_norm\.weight=f32",
    r"blk\.[0-9]+\.memory_gate.*=f32",
    r"output_norm\.weight=f32",
    # 2. MoE Routers & Load-Balance Biases across looped core layers 6..17 (keep F32)
    r"blk\.[0-9]+\.ffn_gate_inp\.weight=f32",
    r"blk\.[0-9]+\.ffn_gate_inp\.bias=f32",
    r"blk\.[0-9]+\.exp_probs_b\.bias=f32",
    # 3. Short Convolutions & Attention Output Projections Wo (keep F16)
    r"blk\.[0-9]+\.ssm_conv1d\.weight=f16",
    r"blk\.[0-9]+\.shortconv.*=f16",
    r"blk\.[0-9]+\.attn_output\.weight=f16",
]


def build_recipe(work_dir: str, quant: str = "Q4_K_M") -> dict:
    hf_dir = os.path.join(work_dir, "Inkblot-2-mini-hf")
    f16_gguf = os.path.join(work_dir, "Inkblot-2-mini-f16-control.gguf")
    out_gguf = os.path.join(work_dir, f"Inkblot-2-mini-{quant}-rse-control-f16.gguf")
    tt_flags = []
    for rule in LOOP_CONTROL_TENSOR_TYPES:
        tt_flags.extend(["--tensor-type", rule])
    return {
        "repo": HF_REPO,
        "backendProfile": "inkblot",
        "loopSegment": {"prelude": "0..5", "loopedCore": "6..17 (default 3 passes, RSI-aligned for 4 passes)", "coda": "18..23"},
        "preservedControlRules": LOOP_CONTROL_TENSOR_TYPES,
        "expertQuant": quant,
        "paths": {"hfDir": hf_dir, "f16Gguf": f16_gguf, "quantizedGguf": out_gguf},
        "quantizeArgs": ["llama-quantize"] + tt_flags + [f16_gguf, out_gguf, quant],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--print-recipe", action="store_true", help="Print JSON mixed-precision GGUF recipe and exit (0 disk/net use)")
    ap.add_argument("--download", action="store_true", help="Opt-in download of Ex0bit/Inkblot-2-mini into EVELYN_DATA_DISK")
    ap.add_argument("--quant", default="Q4_K_M")
    a = ap.parse_args()

    disk = os.environ.get("EVELYN_DATA_DISK", "").strip()
    work_dir = os.path.join(disk or "G:\\EvelynSmoke", "inkblot")
    recipe = build_recipe(work_dir, a.quant)

    if a.print_recipe or not a.download:
        print(json.dumps(recipe, indent=2))
        return 0

    if not disk:
        sys.exit("Refusing large weight download: set EVELYN_DATA_DISK (e.g. G:\\EvelynSmoke) first.")
    if os.path.splitdrive(os.path.abspath(work_dir))[0].upper().startswith("E:"):
        sys.exit("Refusing large weight download onto E: drive (95%+ full rule); point EVELYN_DATA_DISK to G:.")

    from huggingface_hub import snapshot_download
    os.makedirs(recipe["paths"]["hfDir"], exist_ok=True)
    snapshot_download(repo_id=HF_REPO, local_dir=recipe["paths"]["hfDir"])
    print("Downloaded %s -> %s" % (HF_REPO, recipe["paths"]["hfDir"]))
    print("Next run:", " ".join(recipe["quantizeArgs"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
