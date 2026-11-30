"""tools/test_trainers_smoke.py - Fast CPU regression suite for Python trainer fixes.

Checks:
  1. bitdistill_convert.py: per-token KL loss is O(1)-O(10) on [4, 128, 8192] (not O(10^4)),
     and _map_ids with a frequency keep-list maps common tokens to non-zero IDs.
  2. train_roy3.py: build_fim_pair places <PRE>/<SUF>/<MID> in prompt and middle span in target,
     and train_roy3.py never runs post-hoc fit_engram after training.
  3. train_roy3_continual.py: loads a GQA + ReLU2 + LOOPX .roy3 and completes 1 forward/backward step.
  4. train_many_loras.py: shuffled + cosine LR beats recency bias on a 2-class router where
     class B is grouped at the end of train.jsonl (>= 90% accuracy on BOTH class A and class B).
"""
import os, sys, tempfile
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bitdistill_convert as bd
import train_roy3 as t3
import train_roy3_continual as tc
import train_many_loras as tml


def test_bitdistill_math():
    torch.manual_seed(0)
    s = torch.randn(4, 128, 8192)
    t = torch.randn(4, 128, 8192)
    kl = float(bd.compute_kl_loss(s, t, temp=5.0).item())
    assert 0.01 < kl < 50.0, "KL loss out of per-token range (got %.2f)" % kl

    # Frequency keep-list preserves ASCII/common tokens (non-zero mapped IDs)
    keep_ids = [0, 1] + list(range(100, 100 + 254))
    sample_raw = [105, 120, 145, 200, 310, 350]
    mapped = bd._map_ids(sample_raw, len(keep_ids), keep_ids)
    oov = sum(1 for x in mapped if x == 0)
    assert oov == 0, "Expected 0 OOV tokens with keep_ids, got %d (%s)" % (oov, mapped)
    print("PASS test_bitdistill_math (kl=%.4f, oov=0)" % kl)


def test_roy3_fim_and_engram():
    enc = lambda s: t3.encode_tokens(s, 256)
    p0 = enc("Write JS:")
    t0 = enc("function add(a, b) { const sum = a + b; return sum; }")
    p_fim, t_fim = t3.build_fim_pair(p0, t0, enc, max_p=256, max_tgt=256)
    p_str = bytes([x for x in p_fim if x < 128]).decode("ascii", errors="ignore")
    t_str = bytes([x for x in t_fim if x < 128]).decode("ascii", errors="ignore")
    assert "<PRE>" in p_str and "<SUF>" in p_str and "<MID>" in p_str, "FIM tags must be in prompt: " + p_str
    assert "<MID>" not in t_str and len(t_str) > 0, "Target must be the middle span: " + t_str

    src = open(os.path.join(HERE, "train_roy3.py"), encoding="utf-8").read()
    assert "fit_src = samples[0][0]" not in src, "Post-hoc engram fitting must be removed"
    print("PASS test_roy3_fim_and_engram")


def test_continual_modern_roy3():
    torch.manual_seed(1)
    m = t3.Roy3Torch(
        128, 32, 32, 2, 4, 64, True, 0, 2,
        deeploop=True, smelt=(0, 2), kv_heads=2, relu2=True, rope_base=100000.0,
    )
    with tempfile.TemporaryDirectory() as td:
        p = os.path.join(td, "modern.roy3")
        t3.export_roy3(m, p)
        loaded = tc.load_roy3_weights(p, "cpu")
        x = torch.tensor([[2, 10, 20, 30, 40]], dtype=torch.long)
        y = torch.tensor([[10, 20, 30, 40, 1]], dtype=torch.long)
        logits, heads, _ = loaded(x)
        loss = F.cross_entropy(logits.view(-1, loaded.VOCAB), y.view(-1))
        loss.backward()
        assert torch.isfinite(loss).item(), "Continual step loss must be finite"
    print("PASS test_continual_modern_roy3 (loss=%.4f)" % float(loss.item()))


def test_many_loras_no_recency_bias():
    torch.manual_seed(42)
    vocab = 128
    m = t3.Roy3Torch(vocab, 64, 32, 2, 4, 64, True, 0, 1, kv_heads=2, relu2=True)
    t3.attach_lora(m, 4, 8.0)
    for p in m.parameters():
        p.requires_grad_(False)
    for blk in m.blocks:
        for nm, mod in blk.named_modules():
            if nm.startswith("lora_"):
                for p in mod.parameters():
                    p.requires_grad_(True)

    # Class A all first, Class B all grouped at the end (worst-case for unshuffled training)
    samples = []
    class_a_prompts = []
    class_b_prompts = []
    for i in range(20):
        pa = t3.encode_tokens("[r] cafe park rain %d\n" % i, vocab)
        ta = t3.encode_tokens("A", vocab)
        samples.append((pa + [1] + ta + [1], len(pa) + 1))
        class_a_prompts.append((pa, ta[0]))
    for i in range(20):
        pb = t3.encode_tokens("[r] bake recipe cake %d\n" % i, vocab)
        tb = t3.encode_tokens("B", vocab)
        samples.append((pb + [1] + tb + [1], len(pb) + 1))
        class_b_prompts.append((pb, tb[0]))

    tml.train_one(m, samples, "cpu", epochs=24, lr=1e-2, weight_decay=0.01, seed=42, val_frac=0.0, bs=4, dropout=0.0)
    m.eval()
    with torch.no_grad():
        ok_a = 0
        for pa, want in class_a_prompts:
            x = torch.tensor([pa + [1]], dtype=torch.long)
            logits, _, _ = m(x)
            if int(torch.argmax(logits[0, -1]).item()) == want:
                ok_a += 1
        ok_b = 0
        for pb, want in class_b_prompts:
            x = torch.tensor([pb + [1]], dtype=torch.long)
            logits, _, _ = m(x)
            if int(torch.argmax(logits[0, -1]).item()) == want:
                ok_b += 1
    acc_a = ok_a / float(len(class_a_prompts))
    acc_b = ok_b / float(len(class_b_prompts))
    assert acc_a >= 0.90 and acc_b >= 0.90, "Recency bias detected: acc_a=%.2f acc_b=%.2f" % (acc_a, acc_b)
    print("PASS test_many_loras_no_recency_bias (acc_a=%.2f acc_b=%.2f)" % (acc_a, acc_b))


if __name__ == "__main__":
    test_bitdistill_math()
    test_roy3_fim_and_engram()
    test_continual_modern_roy3()
    test_many_loras_no_recency_bias()
    print("ALL test_trainers_smoke PASSED")
