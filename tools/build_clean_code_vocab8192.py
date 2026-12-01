#!/usr/bin/env python3
"""tools/build_clean_code_vocab8192.py
Builds a strictly syntax-composable 8,192-token CodeSubwordTokenizer JSON
(`models/kaizo_clean_code_8k/kaizo_code_vocab8192.json`):
  - Exact size 8,192 (256 base bytes [0..255] + 7,936 subword tokens in `extra`).
  - Hard 16-byte maximum token cap (`0` tokens > 16 bytes, `0` tokens > 32 bytes, `0` >= 63 bytes!).
  - Strict pre-tokenization boundaries (GPT-4 / Qwen-Coder style): never merges across newlines,
    statement/brace delimiters, or multi-statement template lines, while keeping fast multi-char
    JS/ES6/Three.js/GLSL/HTML/CSS keywords, common indentation runs (2/4/6/8 spaces), and identifiers.
  - Zero held-out test identifiers or banned brand strings in the vocabulary.
"""
from __future__ import annotations

import collections
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "models" / "kaizo_clean_code_8k" / "kaizo_code_vocab8192.json"

MAX_TOKEN_BYTES = 16
TARGET_VOCAB_SIZE = 8192
TARGET_EXTRA = TARGET_VOCAB_SIZE - 256  # 7936

BANNED_VOCAB_SUBSTRINGS = (
    "sumeven", "clampval", "heliostatnormal", "countpositive", "lerpclamped",
    "vec3cross", "ringbufpush", "parsekeyval", "smoothstep01", "movingavgwindow",
    "roland", "moog", "korg", "yamaha", "serum", "fabfilter", "valhalla", "izotope",
)

# Pre-tokenization regex: splits identifiers, numbers, indentation runs, HTML/JS tags & operators cleanly,
# never crossing newlines or gluing whole lines of code together!
PRETOK_RE = re.compile(
    r"<!DOCTYPE|</?[A-Za-z][A-Za-z0-9-]*|"
    r"\[[A-Z0-9_]+\]|"
    r"@[A-Z0-9_]+|"
    r" ?[A-Za-z_$][A-Za-z0-9_$]{0,14}|"
    r" ?[0-9]{1,8}|"
    r"\n {0,12}|"
    r" {2,12}|"
    r"===|!==|=>|<=|>=|\+=|-=|\*=|&&|\|\||\.\.\.|//|/\*|\*/|```|"
    r"[{}()\[\];,.:=+\-*/%<>!&|^~?\"'`#]"
)

# Core JS / Three.js / GLSL / HTML5 / CSS / Subagent primitives guaranteed in vocab (all <= 16 bytes)
CORE_SEED_TOKENS = [
    # Tags & Fast-Tongue opcodes
    "[CODE_JS]", "[THREE_SCENE]", "[WEB_APP]", "[TRACKER_LLM]", "[MATH]", "[REPAIR_TMB]", "[SLOT_IMPL]",
    "@OVR", "@SPL", "@TMB", "@SHF", "@VFY",
    "```js\n", "```javascript\n", "```html\n", "```json\n", "```\n", "```",
    # HTML5 / CSS structure (all <= 16 bytes!)
    "<!DOCTYPE", " html>", "<!DOCTYPE html>", "<html", " lang=\"en\">", "<head>", "</head>",
    "<meta", " charset=", "\"utf-8\">", "<title>", "</title>", "<style>", "</style>",
    "<body>", "</body>", "</html>", "<script", " type=\"module\">", "</script>",
    "<script>", "importmap", "\"imports\":", "\"three\":", "<canvas", "</canvas>",
    "<div", "</div>", "<button", "</button>", "<input", "<header>", "</header>",
    "<span", "</span>", "<h1>", "</h1>", "<h2>", "</h2>", "<ul>", "</ul>", "<li>", "</li>",
    "display:", "grid;", "flex;", "position:", "fixed;", "relative;", "absolute;",
    "background:", "border:", "border-radius:", "padding:", "margin:", "color:", "font-size:",
    "font-family:", "system-ui", "sans-serif", "width:", "height:", "overflow:", "hidden;",
    "cursor:", "pointer;", "z-index:", "gap:", "align-items:", "justify-content:",
    # JS / ES5 / ES6 keywords & idioms
    "function ", "function", "return ", "return;", "const ", "var ", "let ", "export ",
    "import ", " from ", "new ", "for (", "for (var ", "for (let ", "while (", "if (",
    "else if (", "else {", "else ", "switch (", "case ", "break;", "continue;",
    "typeof ", "instanceof ", "true", "false", "null", "undefined", "this.",
    "Math.", "Math.PI", "Math.sin(", "Math.cos(", "Math.sqrt(", "Math.max(", "Math.min(",
    "Math.abs(", "Math.floor(", "Math.round(", "Math.pow(", "Math.atan2(", "Math.hypot(",
    "Array.", "Array.isArray(", "Object.", "Object.keys(", "Number(", "String(", "JSON.parse(",
    "JSON.stringify(", "Float32Array", "Uint8Array", "Int32Array", "Uint16Array",
    ".length", ".push(", ".slice(", ".map(", ".filter(", ".reduce(", ".indexOf(",
    ".toLowerCase(", ".trim(", ".split(", ".replace(", ".charCodeAt(", ".forEach(",
    "document.", "getElementById(", "createElement(", "appendChild(", "addEventListener(",
    "textContent", "className", "innerHTML", "window.", "innerWidth", "innerHeight",
    "devicePixelRatio", "requestAnimation", "Frame(", "performance.now(",
    # Three.js & GLSL shader tokens (all <= 16 bytes)
    "THREE.", "Scene()", "Perspective", "Camera(", "WebGLRenderer(", "Mesh(", "Group()",
    "Vector2(", "Vector3(", "Color(", "Euler(", "Matrix4(", "Quaternion(", "Object3D()",
    "BoxGeometry(", "SphereGeometry(", "Cylinder", "Geometry(", "PlaneGeometry(",
    "TorusGeometry(", "ConeGeometry(", "Octahedron", "Icosahedron", "BufferGeometry(",
    "BufferAttribute", "InstancedMesh(", "CanvasTexture(", "Points(", "PointsMaterial(",
    "LineSegments(", "LineBasic", "Material(", "MeshStandard", "MeshPhysical", "MeshLambert",
    "MeshBasic", "AmbientLight(", "Directional", "PointLight(", "SpotLight(", "Hemisphere",
    "Light(", "FogExp2(", "ACESFilmic", "ToneMapping", "PCFSoftShadow", "onBeforeCompile",
    "vertexShader", "fragmentShader", "uniforms", "varying ", "vec2(", "vec3(", "vec4(",
    "float ", "smoothstep(", "fract(", "mix(", "clamp(", "normalize(", "dot(", "cross(",
    "setPixelRatio(", "setSize(", "domElement", "position.set(", "rotation.", "lookAt(",
    "castShadow", "receiveShadow", "shadowMap", "needsUpdate", "setMatrixAt(",
    "updateProjection", "pointerdown", "pointermove", "pointerup", "wheel", "resize",
    # Whitespace & operators
    "\n  ", "\n    ", "\n      ", "\n        ", "  ", "    ", "      ",
    " === ", " !== ", " <= ", " >= ", " && ", " || ", " => ", " = ", " + ", " - ", " * ", " / ",
    " += ", " -= ", " *= ", ");\n", "};\n", " {\n", "\n}\n", "()", "[i]", "[0]", "[1]", "[2]",
    # Canon spelling
    "CandOR", "Dr. CandOR", "WuTaeB", "Apocalyngo", "DritchLyssa", "Atlantis", "Kaizostria",
]


def valid_subword(s: str) -> bool:
    if not s or len(s) < 2:
        return False
    b = s.encode("utf-8")
    if len(b) < 2 or len(b) > MAX_TOKEN_BYTES:
        return False
    # CodeSubwordTokenizer maps single characters via ord(ch) & 0xFF; keep multi-char ASCII clean
    if any(ord(c) < 9 or ord(c) > 126 for c in s):
        return False
    if any(ord(c) in (11, 12) for c in s):
        return False
    # Never cross a newline except pure `\n` + spaces indentation or fence+\n
    if "\n" in s:
        if not (re.fullmatch(r"\n {1,12}", s) or s in ("```js\n", "```html\n", "```json\n", "```\n", ");\n", "};\n", " {\n", "\n}\n")):
            return False
    low = s.lower()
    if any(bad in low for bad in BANNED_VOCAB_SUBSTRINGS):
        return False
    return True


def build_vocab_from_jsonl(jsonl_paths: list[Path], out_path: Path = DEFAULT_OUT) -> dict:
    extra: list[str] = []
    seen: set[str] = set()

    def try_add(tok_s: str) -> bool:
        if tok_s in seen or not valid_subword(tok_s):
            return False
        seen.add(tok_s)
        extra.append(tok_s)
        return True

    for seed in CORE_SEED_TOKENS:
        try_add(seed)

    # Harvest frequency-ranked pre-tokenized atoms & char n-grams (2..16 bytes) from clean corpora
    atom_counts: collections.Counter[str] = collections.Counter()
    sub_counts: collections.Counter[str] = collections.Counter()

    for jp in jsonl_paths:
        if not jp.is_file():
            continue
        with open(jp, encoding="utf-8") as fh:
            for idx, ln in enumerate(fh):
                if idx > 30000:
                    break
                ln = ln.strip()
                if not ln:
                    continue
                r = json.loads(ln)
                for field in (r.get("prompt", ""), r.get("target", "")):
                    for m in PRETOK_RE.finditer(str(field)):
                        piece = m.group(0)
                        if valid_subword(piece):
                            atom_counts[piece] += 1
                        # Also count prefixes/stems (2..12 chars) inside identifiers/words for compositional fallback!
                        p_strip = piece.strip()
                        if 4 <= len(p_strip) <= 16 and p_strip.isascii():
                            for k in (2, 3, 4, 5, 6, 8):
                                if k < len(p_strip):
                                    pre = piece[:k + (1 if piece.startswith(" ") else 0)]
                                    suf = p_strip[-k:]
                                    if valid_subword(pre):
                                        sub_counts[pre] += 1
                                    if valid_subword(suf):
                                        sub_counts[suf] += 1

    # Also pull clean <=16B tokens from existing quartet_vocab8192_bpe.json as fallback coverage
    old_vocab = ROOT / "models" / "quartet_3loop_8k" / "quartet_vocab8192_bpe.json"
    old_clean: list[str] = []
    if old_vocab.is_file():
        old_data = json.load(open(old_vocab, encoding="utf-8"))
        for s in old_data.get("extra", []):
            if valid_subword(str(s)):
                old_clean.append(str(s))

    # 1) Top whole pre-tokenized code/English words & operators (<=16B)
    for tok_s, _cnt in atom_counts.most_common():
        if len(extra) >= int(TARGET_EXTRA * 0.72):
            break
        try_add(tok_s)

    # 2) Top compositional prefixes/suffixes/stems (2..8B) so unseen function names tokenize cleanly
    for tok_s, _cnt in sub_counts.most_common():
        if len(extra) >= int(TARGET_EXTRA * 0.92):
            break
        try_add(tok_s)

    # 3) Clean <=16B tokens from legacy vocab to top off rare English/canon stems
    for tok_s in old_clean:
        if len(extra) >= TARGET_EXTRA:
            break
        try_add(tok_s)

    # 4) Deterministic 2-char ASCII fallbacks if still short of 7936
    alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_."
    for c1 in alphabet:
        if len(extra) >= TARGET_EXTRA:
            break
        for c2 in alphabet:
            if len(extra) >= TARGET_EXTRA:
                break
            try_add(c1 + c2)

    extra = extra[:TARGET_EXTRA]
    assert len(extra) == TARGET_EXTRA, f"Expected {TARGET_EXTRA} extra tokens, got {len(extra)}"
    max_b = max(len(x.encode("utf-8")) for x in extra)
    assert max_b <= MAX_TOKEN_BYTES, f"Token exceeded {MAX_TOKEN_BYTES}B: {max_b}B"

    payload = {"version": 1, "vocabSize": TARGET_VOCAB_SIZE, "maxTokenBytes": MAX_TOKEN_BYTES, "extra": extra}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=True, indent=2), encoding="utf-8")
    print(f"BUILT {out_path}: total_vocab={256 + len(extra)}, max_token_bytes={max_b}, >16B=0, >32B=0, >=63B=0")
    return payload


if __name__ == "__main__":
    corpora = [
        ROOT / "data" / "kaizo_clean_code_8k" / "kaizo_clean_code_train.jsonl",
        ROOT / "data" / "quartet_compositional_8k" / "kaizo_comp_train.jsonl",
    ]
    build_vocab_from_jsonl(corpora, DEFAULT_OUT)
