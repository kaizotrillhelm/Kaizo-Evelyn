#!/usr/bin/env python3
"""Multi-core high-speed pretrain token streamer (English + Python/JS Code + Math + Three.js anchors)
encoding directly into a uint16 memmap using the EXACT ROY3 CodeSubwordTokenizer.
"""
import argparse
import json
import multiprocessing as mp
import os
import sys
import time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import train_roy3 as tr

_WORKER_TOK = None


def _init_worker(vocab_path: str):
    global _WORKER_TOK
    _WORKER_TOK = tr.load_tokenizer(vocab_path)


def _encode_batch(texts: list[str]) -> np.ndarray:
    tok = _WORKER_TOK
    chunks = []
    for t in texts:
        ids = tok.encode(t)
        ids.append(1)
        chunks.append(np.asarray(ids, dtype=np.uint16))
    if not chunks:
        return np.zeros((0,), dtype=np.uint16)
    return np.concatenate(chunks)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tokenizer", required=True, help="Path to ROY3 vocab.json")
    ap.add_argument("--tokens", type=int, default=400_000_000, help="Total uint16 pretrain tokens to stream")
    ap.add_argument("--local-jsonl", default="", help="Optional local SFT JSONL to interleave for code/Three.js anchoring")
    ap.add_argument("--out", required=True, help="Output uint16 .bin memmap path")
    ap.add_argument("--workers", type=int, default=0, help="Worker processes (0 = auto cpu_count)")
    args = ap.parse_args()

    tok = tr.load_tokenizer(args.tokenizer)
    vocab_n = len(tok.vocab)
    n_workers = args.workers if args.workers > 0 else max(2, min(16, (os.cpu_count() or 4)))
    print(f"[PRETRAIN STREAMER] VOCAB={vocab_n} | workers={n_workers} | target={args.tokens:,} tokens -> {args.out}", flush=True)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    mm = np.memmap(args.out, dtype=np.uint16, mode="w+", shape=(args.tokens,))
    cursor = 0
    t0 = time.time()

    # Load local Three.js / JS / Sovereign domain anchors
    anchor_texts = []
    if args.local_jsonl and os.path.exists(args.local_jsonl):
        with open(args.local_jsonl, encoding="utf-8") as f:
            for idx, line in enumerate(f):
                if idx >= 8000 or not line.strip():
                    break
                r = json.loads(line)
                anchor_texts.append(r["prompt"] + "\n" + r["target"])

    streams = []
    from datasets import load_dataset
    # 50% Coding + Math (`python-edu` + `finemath-4plus` + local JS/Three.js anchors), 50% Knowledge/Reasoning (`fineweb-edu` + `cosmopedia-v2`)
    for ds_name, ds_cfg, weight in [
        ("HuggingFaceTB/smollm-corpus", "python-edu", 2),
        ("HuggingFaceFW/fineweb-edu", "sample-10BT", 2),
        ("HuggingFaceTB/smollm-corpus", "cosmopedia-v2", 1),
        ("HuggingFaceTB/finemath", "finemath-4plus", 1),
    ]:
        try:
            ds = load_dataset(ds_name, ds_cfg, split="train", streaming=True)
            streams.append((f"{ds_name}:{ds_cfg}", iter(ds), weight))
            print(f"  + connected HF stream (weight={weight}): {ds_name} ({ds_cfg})", flush=True)
        except Exception as ex:
            print(f"  ! stream skipped ({ds_name}:{ds_cfg}): {ex}", flush=True)

    pool = mp.Pool(processes=n_workers, initializer=_init_worker, initargs=(args.tokenizer,))
    next_log = 10_000_000
    anchor_idx = 0

    try:
        while cursor < args.tokens:
            raw_batch = []
            while len(raw_batch) < n_workers * 24:
                pulled = 0
                for s_idx, (s_name, s_iter, weight) in enumerate(list(streams)):
                    for _w in range(weight):
                        try:
                            item = next(s_iter)
                            txt = item.get("text") or item.get("content") or ""
                            if 80 <= len(txt) <= 22000:
                                raw_batch.append(txt)
                                pulled += 1
                        except StopIteration:
                            streams = [st for st in streams if st[0] != s_name]
                            break
                        except Exception:
                            break
                if anchor_texts:
                    # Interleave 1 local JS/Three.js/WebApp doc per cycle (~20% of docs)
                    raw_batch.append(anchor_texts[anchor_idx % len(anchor_texts)])
                    anchor_idx += 1
                    pulled += 1
                if pulled == 0:
                    break

            if not raw_batch:
                raise RuntimeError("All pretrain streams exhausted before reaching target tokens!")

            sub_batches = [raw_batch[i::n_workers] for i in range(n_workers)]
            encoded_parts = pool.map(_encode_batch, sub_batches)
            flat = np.concatenate(encoded_parts)
            take = min(int(flat.shape[0]), args.tokens - cursor)
            if take > 0:
                mm[cursor:cursor + take] = flat[:take]
                cursor += take

            if cursor >= next_log or cursor >= args.tokens:
                dt = max(0.1, time.time() - t0)
                print(f"  streamed {cursor:,}/{args.tokens:,} tokens ({cursor / dt / 1e6:.2f}M tok/s, {dt:.1f}s)", flush=True)
                next_log += 10_000_000
    finally:
        pool.close()
        pool.join()

    mm.flush()
    del mm
    dt = time.time() - t0
    print(json.dumps({
        "out": args.out,
        "tokens": int(args.tokens),
        "vocab": vocab_n,
        "workers": n_workers,
        "seconds": round(dt, 2),
        "tok_per_sec": round(args.tokens / max(0.01, dt), 1),
    }, indent=2), flush=True)
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
