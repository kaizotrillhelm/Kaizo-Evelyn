"""Optional JS typed-hole rows. Verifies with node when asked. --self-test stays local."""
import json, os, subprocess, sys

SAMPLE = {
    "prompt": "Fill TtlCache.prototype.set",
    "chosen": "this.entries.set(key, { value: value, expiresAt: Date.now() + ttl });",
    "rejected": "this.entries.append(key);",
    "kind": "repair"
}

def main():
    if "--self-test" not in sys.argv:
        print("Full MDN/Node harvest waits for EVELYN_DATA_DISK. --self-test writes one repair pair.")
        return 0
    out = os.path.join(os.path.dirname(__file__), "_sample_js.jsonl")
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps(SAMPLE) + "\n")
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    js = os.path.join(root, "js", "test", "evelyn_hole_coder_tests.js")
    if os.path.isfile(js):
        r = subprocess.run(["node", js], cwd=os.path.join(root), capture_output=True, text=True)
        print(r.stdout.strip() or r.stderr.strip())
        return r.returncode
    print("wrote", out)
    return 0

if __name__ == "__main__":
    sys.exit(main())
