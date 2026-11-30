"""Mini-language card to code. The interpreter is the checker. --self-test runs one program."""
import json, os, sys

CARD = "INC x adds 1. HALT stops. Numbers are integers."
CODE = "function run(ops){ var x=0,i; for(i=0;i<ops.length;i++){ if(ops[i]==='INC') x++; else if(ops[i]==='HALT') return x; } return x; }"

def interpret(ops):
    x = 0
    for op in ops:
        if op == "INC":
            x += 1
        elif op == "HALT":
            return x
    return x

def main():
    got = interpret(["INC", "INC", "HALT"])
    if got != 2:
        print("interpreter failed", got)
        return 1
    if "--self-test" in sys.argv:
        out = os.path.join(os.path.dirname(__file__), "_sample_meta.jsonl")
        with open(out, "w", encoding="utf-8") as f:
            f.write(json.dumps({"card": CARD, "code": CODE, "ops": ["INC", "INC", "HALT"], "got": got}) + "\n")
        print("meta ok", got)
    else:
        print("meta interpreter ready. --self-test writes one verified row.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
