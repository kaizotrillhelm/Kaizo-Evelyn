"""Preference rows for GRPO/DPO. Reward is a local stand-in until a teacher is configured."""
import json, os, sys

def reward(text):
    score = 0
    if "function" in text:
        score += 1
    if "eval(" in text or "TODO" in text:
        score -= 2
    return score

def main():
    chosen = "function add(a,b){ return a+b; }"
    rejected = "function add(a,b){ return eval(a); }"
    delta = reward(chosen) - reward(rejected)
    if "--self-test" not in sys.argv:
        print("preference pipe ready. delta example", delta)
        return 0
    out = os.path.join(os.path.dirname(__file__), "_sample_pref.jsonl")
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps({"prompt": "add two numbers", "chosen": chosen, "rejected": rejected, "reward_delta": delta}) + "\n")
    print("preference", delta)
    return 0 if delta > 0 else 1

if __name__ == "__main__":
    sys.exit(main())
