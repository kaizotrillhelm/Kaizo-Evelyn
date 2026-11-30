"""Shot-script rows from the studio atlas. --self-test uses the local atlas json if present."""
import json, os, sys

def main():
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    atlas = os.path.join(root, "data", "studio_atlas.json")
    n = 0
    if os.path.isfile(atlas):
        n = json.load(open(atlas, encoding="utf-8")).get("count", 0)
    if "--self-test" not in sys.argv:
        print("studio director pipe ready. atlas cards", n or "not built")
        return 0
    out = os.path.join(os.path.dirname(__file__), "_sample_studio.jsonl")
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps({"shot": "wide 16:9 then the same beat in 9:16", "cards": n, "lora": "director_story"}) + "\n")
    print("studio sample", n)
    return 0

if __name__ == "__main__":
    sys.exit(main())
