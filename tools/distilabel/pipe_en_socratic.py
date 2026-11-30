"""Optional English Socratic rows. No download. --self-test writes three local rows.
   python tools/distilabel/pipe_en_socratic.py --teacher http://127.0.0.1:8000/v1 --out data/en_socratic.jsonl
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import evelyn_steps

ROWS = [
    {"audience": "kids", "source": "Gravity pulls a ball to the ground.", "prompt": "Why does a ball fall?", "target": "The ground pulls it. That pull is gravity. [shelf#gravity]"},
    {"audience": "teens", "source": "Mass bends the path of the ball toward Earth.", "prompt": "Why does a ball fall?", "target": "Mass bends the path of the ball toward Earth. [shelf#gravity]"},
    {"audience": "adults", "source": "The local acceleration is about 9.8 m/s^2.", "prompt": "Why does a ball fall?", "target": "In the local frame the acceleration is about 9.8 m/s^2. [shelf#gravity]"}
]

def arg(flag):
    if flag in sys.argv:
        i = sys.argv.index(flag)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return ""

def main():
    out = arg("--out") or os.path.join(os.path.dirname(__file__), "_sample_en.jsonl")
    if "--self-test" not in sys.argv and not arg("--teacher") and not arg("--out"):
        print("Set EVELYN_DATA_DISK and a local teacher before a full run. --self-test writes the sample.")
        return 0
    rows = list(ROWS)
    teacher = arg("--teacher")
    if teacher:
        for extra in evelyn_steps.teacher_complete(teacher, "Explain gravity for a child in one sentence. Use only the number 9.8 if you use a number.", 1):
            rows.append({"audience": "kids", "source": "9.8", "prompt": "Why does a ball fall?", "target": extra})
    evelyn_steps.write_jsonl(out, rows)
    print("wrote", out)
    return 0

if __name__ == "__main__":
    sys.exit(main())
