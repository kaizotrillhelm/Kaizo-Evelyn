"""Shared checks for the optional distilabel factory. No download in --self-test."""
import json, os, re, urllib.request


def numbers_ok(source, target):
    for n in re.findall(r"\d+", target or ""):
        if n not in (source or ""):
            return False
    return True


def write_jsonl(path, rows):
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        for row in rows:
            if row.get("source") and not numbers_ok(row["source"], row.get("target", "")):
                continue
            f.write(json.dumps(row) + "\n")
    return path


def teacher_complete(url, prompt, n=1):
    if not url:
        return []
    body = json.dumps({
        "model": "local",
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 256,
        "n": n,
    }).encode("utf-8")
    req = urllib.request.Request(url.rstrip("/") + "/chat/completions", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as res:
        data = json.loads(res.read().decode("utf-8"))
    return [c["message"]["content"] for c in data.get("choices", [])]
