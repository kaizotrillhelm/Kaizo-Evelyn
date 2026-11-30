"""Download is optional. Filtering is not.
Stream or read local text, then license, quality, SimHash, 13-gram, and JS FIM.
Never writes a multi-GB mix onto E: unless EVELYN_DATA_DISK points there on purpose.
"""
import argparse, hashlib, json, os, re, struct, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EN_SOURCES = [
    ("HuggingFaceFW/fineweb-edu", 0.40, "ODC-By"),
    ("HuggingFaceTB/smollm-corpus/cosmopedia-v2", 0.20, "Apache-2.0"),
    ("HuggingFaceTB/finemath/finemath-4plus", 0.10, "ODC-By"),
    ("wikimedia/wikipedia", 0.05, "CC BY-SA"),
]
JS_SOURCES = [
    ("HuggingFaceTB/stack-edu", 0.15, "permissive"),
    ("bigcode/the-stack-v2-dedup", 0.05, "permissive"),
    ("local:mdn-node-sicp", 0.05, "CC BY-SA / MIT"),
]
ALLOW = {"mit", "apache-2.0", "bsd-2-clause", "bsd-3-clause", "isc", "unlicense", "cc-by-4.0", "cc-by-sa-4.0", "odc-by", "cc0-1.0", ""}


def disk_root():
    return os.environ.get("EVELYN_DATA_DISK") or os.path.join(ROOT, "data")


def refuse_full_e(path, tokens):
    drive = os.path.splitdrive(os.path.abspath(path))[0].upper()
    if tokens > 1000000 and drive == "E:" and not os.environ.get("EVELYN_DATA_DISK"):
        sys.exit("refusing to write %d tokens to %s on E: without EVELYN_DATA_DISK" % (tokens, path))


def simhash(text):
    acc = 0
    for tok in re.findall(r"[A-Za-z0-9_]+", text.lower())[:64]:
        h = int(hashlib.md5(tok.encode("utf-8")).hexdigest()[:16], 16)
        acc ^= h
    return acc & ((1 << 64) - 1)


def hamming(a, b):
    x = a ^ b
    n = 0
    while x:
        n += x & 1
        x >>= 1
    return n


def load_sealed_grams():
    grams = set()
    candidates = []
    bench = os.path.join(ROOT, "data")
    if os.path.isdir(bench):
        for name in os.listdir(bench):
            if name.endswith(".json") or name.endswith(".md"):
                candidates.append(os.path.join(bench, name))
    # Sealed coding tasks + LFVM sealed held-out prompts
    for p in (
        os.path.join(ROOT, "js", "test", "basic_tasks.js"),
        os.path.join(ROOT, "js", "test", "threejs_tasks.js"),
        os.path.join(ROOT, "js", "test", "web_tasks.js"),
        r"G:\EvelynSmoke\lfvm_loras\heldout_sealed.json",
    ):
        if os.path.isfile(p):
            candidates.append(p)
    for path in candidates:
        try:
            raw = open(path, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        words = re.findall(r"\w+", raw.lower())
        for i in range(0, max(0, len(words) - 13)):
            grams.add(" ".join(words[i:i + 13]))
            if len(grams) > 50000:
                return grams
    return grams


def contaminated(text, grams):
    words = re.findall(r"\w+", text.lower())
    for i in range(0, max(0, len(words) - 13)):
        if " ".join(words[i:i + 13]) in grams:
            return True
    return False


def quality_ok(text, kind):
    if not (80 <= len(text) <= 32000):
        return False
    if text.count("\n") == 0 and len(text) > 400 and kind == "js":
        return False
    if "base64," in text or len(re.findall(r"[A-Za-z0-9+/]{80,}", text)) > 2:
        return False
    letters = len(re.findall(r"[A-Za-z0-9]", text))
    return letters / max(1, len(text)) > 0.3


def license_ok(row):
    lic = str(row.get("license") or row.get("licence") or "").lower().strip()
    if not lic:
        return True
    return any(a in lic for a in ALLOW if a)


def fim_js(text):
    if len(text) < 40:
        return text
    a = len(text) // 3
    b = (2 * len(text)) // 3
    return "<PRE> " + text[:a] + " <SUF> " + text[b:] + " <MID> " + text[a:b]


def keep_row(row, seen, grams, fim_rate, report):
    text = row.get("text") or row.get("content") or ""
    kind = row.get("kind") or "en"
    if not license_ok(row):
        report["license"] += 1
        return None
    if not quality_ok(text, kind):
        report["quality"] += 1
        return None
    if kind == "js" and text.count("{") != text.count("}"):
        report["syntax"] += 1
        return None
    sig = simhash(text)
    for prev in seen[-4000:]:
        if hamming(sig, prev) <= 3:
            report["dedup"] += 1
            return None
    if grams and contaminated(text, grams):
        report["decontam"] += 1
        return None
    seen.append(sig)
    if kind == "js" and (len(seen) % 2 == 0) and fim_rate > 0:
        text = fim_js(text)
        report["fim"] += 1
    report["kept"] += 1
    return text


def encode_bytes(text, vocab):
    """Byte fallback: every byte is a token id, clipped to vocab-1. Enough for a smoke shard."""
    out = []
    for ch in text.encode("utf-8", errors="ignore"):
        out.append(min(vocab - 1, ch if ch >= 2 else 2))
    out.append(1)
    return out


def try_stream(max_docs):
    """Stream a capped mix when the datasets package is installed. Never writes the raw dump."""
    try:
        from datasets import load_dataset
    except ImportError:
        return None
    specs = [
        ("HuggingFaceFW/fineweb-edu", "sample-10BT", "text", "en", "odc-by", 0.40),
        ("HuggingFaceTB/smollm-corpus", "cosmopedia-v2", "text", "en", "apache-2.0", 0.20),
    ]
    rows = []
    per = max(1, int(max_docs / len(specs)))
    for name, config, field, kind, lic, _w in specs:
        try:
            ds = load_dataset(name, config, split="train", streaming=True)
        except Exception:
            continue
        n = 0
        for item in ds:
            text = item.get(field) or item.get("content") or ""
            rows.append({"kind": kind, "license": lic, "text": text, "source": name})
            n += 1
            if n >= per:
                break
    return rows or None


def builtin_rows():
    rows = []
    prose = (
        "A tutor explains one step, then asks the learner to try the next step alone. "
        "Gravity is the pull that brings a ball back to the ground. Numbers in a lesson must already be in the source."
    )
    code = "function add(a, b) {\n  if (a === null || b === null) return 0;\n  return a + b;\n}\n"
    rows.append({"kind": "en", "license": "odc-by", "text": prose * 2})
    rows.append({"kind": "js", "license": "mit", "text": code + "\n" + code})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample-mb", type=float, default=0)
    ap.add_argument("--tokens", type=int, default=0)
    ap.add_argument("--out", default="")
    ap.add_argument("--report", default="")
    ap.add_argument("--tokenizer", default="")
    ap.add_argument("--fim", type=float, default=0.5)
    ap.add_argument("--vocab", type=int, default=4096)
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--hf-stream", action="store_true", help="stream a capped sample when the datasets package is installed")
    a = ap.parse_args()
    out = a.out or os.path.join(disk_root(), "mix_u16.bin")
    refuse_full_e(out, a.tokens or 0)
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    report = {"license": 0, "quality": 0, "syntax": 0, "dedup": 0, "decontam": 0, "fim": 0, "kept": 0,
              "sources_en": EN_SOURCES, "sources_js": JS_SOURCES}
    grams = load_sealed_grams()
    seen = []
    ids = []
    rows = builtin_rows()
    if a.hf_stream and not a.self_test:
        streamed = try_stream(200)
        if streamed:
            rows = streamed
            report["stream"] = "huggingface"
        else:
            report["stream"] = "builtin"
    if a.self_test:
        rows.append({"kind": "js", "license": "proprietary", "text": "x" * 100})
        rows.append({"kind": "en", "license": "mit", "text": "short"})
    for row in rows:
        text = keep_row(row, seen, grams, a.fim, report)
        if text:
            ids.extend(encode_bytes(text, a.vocab))
    target = a.tokens or (int(a.sample_mb * 1e6 / 2) if a.sample_mb else len(ids))
    if target > len(ids) and ids:
        reps = (target // len(ids)) + 1
        ids = (ids * reps)[:target]
    else:
        ids = ids[:target or len(ids)]
    with open(out, "wb") as f:
        for i in ids:
            f.write(struct.pack("<H", int(i) & 0xFFFF))
    report["tokens"] = len(ids)
    report["out"] = out
    rep_path = a.report or (out + ".report.json")
    with open(rep_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps({"tokens": len(ids), "kept": report["kept"], "out": out}))
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
