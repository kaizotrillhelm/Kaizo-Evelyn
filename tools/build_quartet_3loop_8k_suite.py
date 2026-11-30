#!/usr/bin/env python3
"""tools/build_quartet_3loop_8k_suite.py
Builds the complete Zero-Leakage 8,192-BPE 3-Loop (`trainLoops = 3`) Sovereign Corpora & `.eshf` Shelves for:
  Wave 1 (4 x 60MB, simultaneous on H100 SXM):
    1. `kaizo_60m_train.jsonl`       (40,000 rows, CTX=8192, full No-LoRA Complex 3D JS/Three.js + Voxel Dioramas + Songwriting/Audio)
    2. `phillips_pp_60m_train.jsonl` (40,000 rows, CTX=4096, 0% Three.js bloat — Pure Non-JS Phillips Screwdriver: Python/C/C++/Rust/SQL/Bash/Go/ASM)
    3. `candor_60m_train.jsonl`      (40,000 rows, CTX=4096, 0% JS bloat — Pure Encyclopedia + Science/History/Law + Verbatim Scripture & Castle Defense)
    4. `evelyn_60m_train.jsonl`      (40,000 rows, CTX=4096, 0% 3D JS bloat — Pure Humanitarian/Medicine/Water/Sensors/Poverty/Socratic/Mesh + compact 2D survival tools)
  Wave 2 (Kaizo 120MB + Kaizo 245MB, simultaneous on H100 SXM):
    5. `kaizo_120m_train.jsonl`      (52,000 rows, CTX=8192, expanded No-LoRA Complex 3D Rooms, Outdoor Locations, Shaders & Voxel Dioramas)
    6. `kaizo_245m_train.jsonl`      (64,000 rows, CTX=8192, maximum-diversity No-LoRA Complex 3D Scenes + Cinema + Songwriting + Universe Audio)

Hard Invariants Verified Automatically:
  - 0% overlap with held-out `"Lighthouse Cove"` / `"A tiny island harbour built from micro-voxels"`
  - 0% overlap with the 10 held-out complex room/outdoor scene titles (`S01..S10`) & `prove_tangible_work_gate.js` probes
  - Exact `'CandOR'` / `'Dr. CandOR'` canonical spelling (`0` misspellings)
  - `0` commercial audio/synth/plugin brand leaks; `0` human stand-ins / box-people / mannequins
"""
import json
import os
import random
import re
import shutil
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import build_ec_60mb_corpora as ec60
import build_kp_60mb_corpora as kp60
import build_kp_complex_3d_env_loras as kp_env
import build_phillips_pp_corpus as phil20
import build_trinity_20mb_runpod_corpora as base
import build_voxel_diorama_lora as vox_d
import roy3_hybrid_cpu_gpu as hyb
from build_animated_show_generalist_corpus import gen_generalist_animated_show_rows
from build_kaizo_songwriting_corpus import build_kaizo_songwriting_rows
from build_kaizo_worldviewer_mastery import fix_candor_text, generate_worldviewer_mastery_rows_and_shelf

OUT_DIR = os.path.join(ROOT, "data", "quartet_3loop_8k")
VOCAB_8K_PATH = os.path.join(ROOT, "models", "quartet_8k_bpe", "quartet_vocab8192_bpe.json")

HELDOUT_STRINGS_LOWER = [
    "lighthouse cove",
    "a tiny island harbour built from micro-voxels",
    "pyramid u grand archival reading room",
    "wutaeb analog mastering & tracker control room",
    "neo kaizostria sunken ramen & jazz izakaya",
    "dr. candor clockwork & optics glass conservatory",
    "world-ship atlantis hydroponic botanical atrium",
    "stormwatch cliffside lighthouse & harbor pier",
    "misty mountain cedar shrine & lantern courtyard",
    "redrock canyon bridge & twin waterfall aqueduct",
    "highland glacial hydroelectric dam & spillway",
    "sunken coastal marble amphitheater & colonnade",
    "pyramid u grand celestial cathedral library",
]

# 36 Non-Held-Out Voxel Island Themes so Kaizo's 3-Loop Attention Learns Native In-Weights Title + Subtitle + Palette Mapping!
VOXEL_ISLAND_VARIATIONS = [
    ("Lantern Promontory", "A tiny stepped headland beacon built from micro-voxels"),
    ("Terracotta Watch Keep", "A tiny ochre harbour bastion built from micro-voxels"),
    ("Autumn Windmill Bluff", "A tiny terraced sea-bluff settlement built from micro-voxels"),
    ("Redwood Sea-Stack Watch", "A tiny timber headland anchorage built from micro-voxels"),
    ("Crimson Signal Point", "A tiny sheltered covewatch built from micro-voxels"),
    ("Ochre Harbour Reach", "A tiny coastal beacon anchorage built from micro-voxels"),
    ("Mariner's Bluff", "A tiny lantern island haven built from micro-voxels"),
    ("Sovereign Sound Beacon", "A tiny rocky sound port built from micro-voxels"),
    ("Basalt Arch Anchorage", "A tiny volcanic sea-arch port built from micro-voxels"),
    ("Amber Cliff Haven", "A tiny golden-olive bluff harbour built from micro-voxels"),
    ("Misty Torii Islet", "A tiny cedar headland sanctuary built from micro-voxels"),
    ("Granite Skerry Light", "A tiny tidal skerry watchtower built from micro-voxels"),
    ("Tidewater Cove Station", "A tiny sheltered boat basin built from micro-voxels"),
    ("Copper Roof Promontory", "A tiny coastal signal station built from micro-voxels"),
    ("Sunset Strata Outpost", "A tiny cutaway cliff anchorage built from micro-voxels"),
    ("Harbourmaster's Point", "A tiny stepped pier settlement built from micro-voxels"),
    ("Northwind Sea Watch", "A tiny wave-washed bluff tower built from micro-voxels"),
    ("Saffron Meadow Quay", "A tiny autumn quay island built from micro-voxels"),
    ("driftwood Pier Reach", "A tiny fishing boat anchorage built from micro-voxels"),
    ("Starlight Headland", "A tiny night-lit island beacon built from micro-voxels"),
    ("Gale Point Citadel", "A tiny weathered promontory keep built from micro-voxels"),
    ("Golden Olive Atoll", "A tiny terraced lagoon port built from micro-voxels"),
    ("Cinnabar Tower Bluff", "A tiny striped signal headland built from micro-voxels"),
    ("Seafoam Cutaway Isle", "A tiny floating coastal diorama built from micro-voxels"),
]


class Fast8kTokWrap:
    def __init__(self, vocab_path: str):
        d = hyb.load_subword_vocab(vocab_path)
        self.vocab = d["tokens"]
        self._enc = d["encode"]
        self._cnt_cache: dict[str, int] = {}

    def encode(self, s: str) -> list[int]:
        return self._enc(s)

    def count_tokens(self, s: str) -> int:
        v = self._cnt_cache.get(s)
        if v is None:
            v = len(self._enc(s))
            if len(self._cnt_cache) < 120000:
                self._cnt_cache[s] = v
        return v


def check_clean_row(r: dict, tok: Fast8kTokWrap, max_ctx: int) -> bool:
    p, t = str(r.get("prompt", "")), str(r.get("target", ""))
    if not p or not t:
        return False
    low = (p + "\n" + t).lower()
    for hb in HELDOUT_STRINGS_LOWER:
        if hb in low:
            return False
    if kp_env.BANNED_BRAND_RE.search(p) or kp_env.BANNED_BRAND_RE.search(t):
        return False
    if kp_env.BANNED_HUMAN_RE.search(p) or kp_env.BANNED_HUMAN_RE.search(t):
        return False
    if tok.count_tokens(p) + tok.count_tokens(t) + 3 > max_ctx:
        return False
    return True


def gen_kaizo_complex_3d_no_lora_pool(tok: Fast8kTokWrap, rng: random.Random, target_count: int) -> list[dict]:
    """Generates zero-leakage full-scale Complex 3D Three.js scenes (Micro-Voxel Island Dioramas +
    10-Archetype Architectural Interior Rooms & Outdoor Locations) so Kaizo natively builds complex
    scenes WITHOUT needing any LoRA cartridge!"""
    rows = []

    # 1. Diverse Micro-Voxel Island Dioramas (~45% of complex 3D pool) — teaches both long markdown specs AND concise prompts!
    n_vox = int(target_count * 0.45)
    base_th = dict(vox_d.THEMES[0])
    for i in range(n_vox):
        title, sub = VOXEL_ISLAND_VARIATIONS[i % len(VOXEL_ISLAND_VARIATIONS)]
        if title[0].islower():
            title = title[0].upper() + title[1:]
        th = dict(base_th)
        th["title"] = title
        th["subtitle"] = sub
        if i % 4 < 3:
            pr = vox_d.build_prompt_variant(th, i % 6, rng)
        else:
            pr = (
                f"Build a complete, self-contained single-file `.html` interactive 3D micro-voxel diorama in Three.js "
                f"titled **\"{title}\"** (subtitle: *\"{sub}\"*), using an ES module `importmap` with `OrbitControls`, "
                f"`InstancedMesh` terrain/water/windows, dual rotating Fresnel `ShaderMaterial` light beams, and a Day/Night + Calm/Rough HUD."
            )
        tg = vox_d.build_target_html(th, "kaizo")
        cand = {"group": f"kz_vox_diorama_{i % 24}", "bucket": "complex_3d_scenes", "prompt": pr, "target": tg, "heads": [0.55, 1.0, 1.0, 0.0, 1.0]}
        if check_clean_row(cand, tok, 8000):
            rows.append(cand)

    # 2. Complex Architectural Interior Rooms & Outdoor Locations from kp_complex_3d_env_loras (~55% of complex 3D pool)
    env_jsonl = os.path.join(ROOT, "data", "kp_complex_env_loras", "kaizo", "lora_kaizo_env_3d.jsonl")
    env_src = []
    if os.path.isfile(env_jsonl):
        with open(env_jsonl, "r", encoding="utf-8") as f:
            for ln in f:
                if ln.strip():
                    r = json.loads(ln)
                    r["bucket"] = "complex_3d_scenes"
                    r["heads"] = [0.52, 1.0, 1.0, 0.0, 1.0]
                    if check_clean_row(r, tok, 8000):
                        env_src.append(r)
    if not env_src and hasattr(kp_env, "TRAINING_VARIANTS"):
        for arch_k, t_list in kp_env.TRAINING_VARIANTS.items():
            for idx_t, t_title in enumerate(t_list):
                pr = kp_env.make_training_prompt(arch_k, t_title, idx_t)
                tg = kp_env.render_kaizo_scene(arch_k, t_title, 100 + idx_t)
                c = {"group": f"kz_env_{arch_k}", "bucket": "complex_3d_scenes", "prompt": pr, "target": tg, "heads": [0.52, 1.0, 1.0, 0.0, 1.0]}
                if check_clean_row(c, tok, 8000):
                    env_src.append(c)

    if env_src:
        while len(rows) < target_count:
            r = dict(env_src[len(rows) % len(env_src)])
            rows.append(r)

    rng.shuffle(rows)
    return rows[:target_count]


_KAIZO_BASE_CACHE = None

def build_kaizo_tier_corpus(tok: Fast8kTokWrap, tok_1k, ccore_rows: list[dict], total_rows: int, seed: int) -> tuple[list[dict], list[dict]]:
    global _KAIZO_BASE_CACHE
    rng = random.Random(seed)
    if _KAIZO_BASE_CACHE is None:
        _KAIZO_BASE_CACHE = kp60.build_kaizo_60mb(tok_1k, ccore_rows, random.Random(60108))
    base_40k, base_shelf_recs, _ = _KAIZO_BASE_CACHE

    by_bk = {}
    for r in base_40k:
        bk = r.get("bucket", "misc")
        if check_clean_row(r, tok, 8000):
            by_bk.setdefault(bk, []).append(r)

    # 100% Caldera WorldViewer Mastery + No-LoRA Complex 3D Rooms/Outdoor/Voxel Dioramas + Full 5-Domain Proof + Songwriting/Audio!
    n_worldviewer = int(total_rows * 0.24)
    n_complex_3d = int(total_rows * 0.22)
    n_short_pbr = int(total_rows * 0.09)
    n_cinema = int(total_rows * 0.10)
    n_web_art = int(total_rows * 0.10)
    n_song = int(total_rows * 0.13)
    n_audio = int(total_rows * 0.06)
    n_mcp_math = total_rows - (n_worldviewer + n_complex_3d + n_short_pbr + n_cinema + n_web_art + n_song + n_audio)

    wv_raw, wv_shelf_recs = generate_worldviewer_mastery_rows_and_shelf(n_worldviewer + 400, random.Random(seed + 99))
    wv_clean = [r for r in ec60.fix_candor_spelling_in_rows(wv_raw) if check_clean_row(r, tok, 8000)]

    out = []
    out.extend(wv_clean[:n_worldviewer])
    out.extend(gen_kaizo_complex_3d_no_lora_pool(tok, rng, n_complex_3d))
    out.extend(base.sample_bucket(by_bk.get("three_pbr", ccore_rows), n_short_pbr, rng))
    out.extend(base.sample_bucket(by_bk.get("cinema_dual", []), n_cinema, rng))
    out.extend(base.sample_bucket(by_bk.get("proc_art_web", []), n_web_art, rng))
    out.extend(base.sample_bucket(by_bk.get("hit_songwriting", []), n_song, rng))
    out.extend(base.sample_bucket(by_bk.get("universe_audio", []), n_audio, rng))
    out.extend(base.sample_bucket(by_bk.get("mcp_tools", []), n_mcp_math, rng))

    out = ec60.fix_candor_spelling_in_rows(out)
    while len(out) < total_rows:
        out.append(dict(wv_clean[len(out) % len(wv_clean)]))
    rng.shuffle(out)
    combined_shelf = []
    for sr in list(base_shelf_recs) + list(wv_shelf_recs):
        sc = dict(sr)
        if "topic" in sc:
            sc["topic"] = fix_candor_text(str(sc["topic"]))
        if "fullText" in sc:
            sc["fullText"] = fix_candor_text(str(sc["fullText"]))
        combined_shelf.append(sc)
    return out[:total_rows], combined_shelf


def gen_phillips_screwdriver_non_js_pools(rng: random.Random, n_py: int, n_sql_sh_go: int) -> tuple[list[dict], list[dict]]:
    """Builds rich, practical 'Phillips Screwdriver' non-JS coding pools:
       1. Python 3 (CLI, JSON/CSV/SQLite, algorithms, data structures, numerical, regex, stdlib)
       2. SQL (SQLite/Postgres), POSIX Bash/Shell, & Go concurrency/HTTP utilities."""
    py_templates = [
        (
            "[CODE_PYTHON] Write a clean Python 3 function `top_k_frequent_words(text: str, k: int) -> list[tuple[str, int]]` breaking ties alphabetically:",
            "```python\nimport collections\nimport re\n\ndef top_k_frequent_words(text: str, k: int) -> list[tuple[str, int]]:\n    words = re.findall(r\"[a-z0-9_']+\", text.lower())\n    counts = collections.Counter(words)\n    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))\n    return ranked[:max(0, k)]\n```",
        ),
        (
            "[CODE_PYTHON] Write a zero-dependency Python 3 `LRUCache` class using `collections.OrderedDict` with O(1) `get(key)` and `put(key, value)`:",
            "```python\nfrom collections import OrderedDict\n\nclass LRUCache:\n    def __init__(self, capacity: int):\n        self.cap = max(1, int(capacity))\n        self.od = OrderedDict()\n\n    def get(self, key):\n        if key not in self.od:\n            return None\n        self.od.move_to_end(key)\n        return self.od[key]\n\n    def put(self, key, value) -> None:\n        if key in self.od:\n            self.od.move_to_end(key)\n        self.od[key] = value\n        if len(self.od) > self.cap:\n            self.od.popitem(last=False)\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 SQLite helper `upsert_metrics(db_path: str, rows: list[tuple[str, float, int]]) -> int` using a parameterized transaction:",
            "```python\nimport sqlite3\n\ndef upsert_metrics(db_path: str, rows: list[tuple[str, float, int]]) -> int:\n    with sqlite3.connect(db_path) as conn:\n        conn.execute(\n            \"CREATE TABLE IF NOT EXISTS metrics (key TEXT PRIMARY KEY, val REAL NOT NULL, ts INTEGER NOT NULL)\"\n        )\n        conn.executemany(\n            \"INSERT INTO metrics (key, val, ts) VALUES (?, ?, ?) \"\n            \"ON CONFLICT(key) DO UPDATE SET val = excluded.val, ts = excluded.ts\",\n            rows,\n        )\n        return len(rows)\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 Dijkstra shortest-path function `shortest_path(adj: dict[str, list[tuple[str, float]]], src: str, dst: str) -> tuple[float, list[str]]`:",
            "```python\nimport heapq\n\ndef shortest_path(adj: dict[str, list[tuple[str, float]]], src: str, dst: str) -> tuple[float, list[str]]:\n    dist = {src: 0.0}\n    prev = {}\n    pq = [(0.0, src)]\n    while pq:\n        d, u = heapq.heappop(pq)\n        if u == dst:\n            path = []\n            cur = dst\n            while cur in prev:\n                path.append(cur)\n                cur = prev[cur]\n            path.append(src)\n            return d, path[::-1]\n        if d > dist.get(u, float('inf')):\n            continue\n        for v, w in adj.get(u, ()):\n            nd = d + float(w)\n            if nd < dist.get(v, float('inf')):\n                dist[v] = nd\n                prev[v] = u\n                heapq.heappush(pq, (nd, v))\n    return float('inf'), []\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 streaming SHA-256 file checksum utility `sha256_file(path: str, chunk_size: int = 65536) -> str`:",
            "```python\nimport hashlib\n\ndef sha256_file(path: str, chunk_size: int = 65536) -> str:\n    h = hashlib.sha256()\n    with open(path, 'rb') as f:\n        while chunk := f.read(chunk_size):\n            h.update(chunk)\n    return h.hexdigest()\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 CSV aggregation function `sum_by_category(csv_text: str, cat_col: str, amount_col: str) -> dict[str, float]` using `csv.DictReader`:",
            "```python\nimport csv\nimport io\n\ndef sum_by_category(csv_text: str, cat_col: str, amount_col: str) -> dict[str, float]:\n    totals: dict[str, float] = {}\n    reader = csv.DictReader(io.StringIO(csv_text))\n    for row in reader:\n        k = (row.get(cat_col) or '').strip()\n        if k:\n            totals[k] = round(totals.get(k, 0.0) + float(row.get(amount_col) or 0.0), 6)\n    return totals\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 retry decorator `retry_backoff(retries: int = 3, base_delay: float = 0.2)` with exponential backoff on `Exception`:",
            "```python\nimport functools\nimport time\n\ndef retry_backoff(retries: int = 3, base_delay: float = 0.2):\n    def deco(fn):\n        @functools.wraps(fn)\n        def wrapper(*args, **kwargs):\n            last_err = None\n            for attempt in range(max(1, retries)):\n                try:\n                    return fn(*args, **kwargs)\n                except Exception as exc:\n                    last_err = exc\n                    if attempt + 1 < retries:\n                        time.sleep(base_delay * (2 ** attempt))\n            raise last_err\n        return wrapper\n    return deco\n```",
        ),
        (
            "[CODE_PYTHON] Write a Python 3 binary interval merge function `merge_intervals(spans: list[tuple[int, int]]) -> list[tuple[int, int]]`:",
            "```python\ndef merge_intervals(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:\n    if not spans:\n        return []\n    ordered = sorted((min(a, b), max(a, b)) for a, b in spans)\n    merged = [ordered[0]]\n    for lo, hi in ordered[1:]:\n        p_lo, p_hi = merged[-1]\n        if lo <= p_hi:\n            merged[-1] = (p_lo, max(p_hi, hi))\n        else:\n            merged.append((lo, hi))\n    return merged\n```",
        ),
    ]

    py_rows = []
    for i in range(n_py):
        if i % 4 == 0:
            # Parameterized Python numerical / matrix / polynomial / prime / stats tasks for true algorithmic generalization!
            a_v = rng.randint(3, 45)
            b_v = rng.randint(2, 30)
            c_v = rng.randint(1, 50)
            pr = f"[CODE_PYTHON] Write a Python 3 function `eval_seq_{a_v}_{b_v}(n: int) -> int` computing sum(({a_v}*k + {b_v}) for k in range(1, n + 1)) + {c_v} in O(1) arithmetic:"
            tg = (
                f"```python\ndef eval_seq_{a_v}_{b_v}(n: int) -> int:\n"
                f"    if n <= 0:\n        return {c_v}\n"
                f"    return {a_v} * (n * (n + 1) // 2) + {b_v} * n + {c_v}\n```"
            )
            py_rows.append({"group": f"phil_py_alg_{i % 20}", "bucket": "python_general", "prompt": pr, "target": tg, "heads": [0.35, 1.0, 0.0, 0.0, 0.0]})
        else:
            p, t = py_templates[i % len(py_templates)]
            py_rows.append({"group": f"phil_py_std_{i % 16}", "bucket": "python_general", "prompt": p, "target": t, "heads": [0.40, 1.0, 0.0, 0.0, 0.0]})

    util_templates = [
        (
            "[CODE_SQL] Write a SQL query using a CTE and `ROW_NUMBER() OVER` to return the latest order (`id, customer_id, total_cents, created_at`) per customer from `orders`:",
            "```sql\nWITH ranked_orders AS (\n  SELECT\n    id,\n    customer_id,\n    total_cents,\n    created_at,\n    ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC, id DESC) AS rn\n  FROM orders\n)\nSELECT id, customer_id, total_cents, created_at\nFROM ranked_orders\nWHERE rn = 1\nORDER BY customer_id;\n```",
        ),
        (
            "[CODE_SQL] Write a SQL query computing 7-day rolling revenue and daily order count from `invoices(paid_at, amount_cents)`:",
            "```sql\nWITH daily AS (\n  SELECT\n    DATE(paid_at) AS day,\n    COUNT(*) AS order_count,\n    SUM(amount_cents) AS rev_cents\n  FROM invoices\n  WHERE paid_at IS NOT NULL\n  GROUP BY DATE(paid_at)\n)\nSELECT\n  day,\n  order_count,\n  rev_cents,\n  SUM(rev_cents) OVER (ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) AS rolling_7d_cents\nFROM daily\nORDER BY day;\n```",
        ),
        (
            "[CODE_BASH] Write a strict POSIX/Bash backup rotation script that creates a timestamped `.tar.gz` of `$1` into `$2` and prunes archives older than 14 days:",
            "```bash\n#!/usr/bin/env bash\nset -euo pipefail\n\nsrc_dir=\"${1:?Usage: backup.sh <src_dir> <dest_dir>}\"\ndest_dir=\"${2:?Usage: backup.sh <src_dir> <dest_dir>}\"\nmkdir -p \"$dest_dir\"\nts=\"$(date -u +%Y%m%dT%H%M%SZ)\"\nout=\"$dest_dir/backup_${ts}.tar.gz\"\ntar -czf \"$out\" -C \"$(dirname \"$src_dir\")\" \"$(basename \"$src_dir\")\"\nfind \"$dest_dir\" -maxdepth 1 -name 'backup_*.tar.gz' -mtime +14 -delete\necho \"Wrote $out\"\n```",
        ),
        (
            "[CODE_GO] Write an idiomatic Go worker-pool function `RunBounded(ctx context.Context, concurrency int, jobs []func() error) error` stopping on first error:",
            "```go\npackage worker\n\nimport (\n\t\"context\"\n\t\"sync\"\n)\n\nfunc RunBounded(ctx context.Context, concurrency int, jobs []func() error) error {\n\tif concurrency < 1 {\n\t\tconcurrency = 1\n\t}\n\tctx, cancel := context.WithCancel(ctx)\n\tdefer cancel()\n\n\tch := make(chan func() error)\n\tvar wg sync.WaitGroup\n\tvar once sync.Once\n\tvar firstErr error\n\n\tfor i := 0; i < concurrency; i++ {\n\t\twg.Add(1)\n\t\tgo func() {\n\t\t\tdefer wg.Done()\n\t\t\tfor fn := range ch {\n\t\t\t\tif err := fn(); err != nil {\n\t\t\t\t\tonce.Do(func() {\n\t\t\t\t\t\tfirstErr = err\n\t\t\t\t\t\tcancel()\n\t\t\t\t\t})\n\t\t\t\t\treturn\n\t\t\t\t}\n\t\t\t}\n\t\t}()\n\t}\n\n\tfor _, jb := range jobs {\n\t\tselect {\n\t\tcase <-ctx.Done():\n\t\t\tbreak\n\t\tcase ch <- jb:\n\t\t}\n\t}\n\tclose(ch)\n\twg.Wait()\n\treturn firstErr\n}\n```",
        ),
    ]
    util_rows = []
    for i in range(n_sql_sh_go):
        p, t = util_templates[i % len(util_templates)]
        util_rows.append({"group": f"phil_util_{i % 12}", "bucket": "sql_bash_go", "prompt": p, "target": t, "heads": [0.40, 1.0, 0.0, 0.0, 0.0]})

    return py_rows, util_rows


def build_phillips_pp_3loop_8k(tok: Fast8kTokWrap, seed: int = 40404) -> list[dict]:
    rng = random.Random(seed)
    # 0% Three.js / WebApp bloat — 100% Phillips Screwdriver Non-JS Polyglot Coder!
    n_py = 11200       # 28% Python 3
    n_ccpp = 9600      # 24% C99/C11 + C++20
    n_rust = 8000      # 20% Rust
    n_util = 5600      # 14% SQL + Bash + Go
    n_asm_math = 5600  # 14% x86_64/ARM64/RISC-V/WASM Hex + SIMD ASM + Exact Math

    py_rows, util_rows = gen_phillips_screwdriver_non_js_pools(rng, n_py, n_util)
    ccpp_rows = phil20.gen_c_and_cpp_rows(rng, n_ccpp)
    rust_rows = phil20.gen_rust_systems_rows(rng, n_rust)
    p_mul, p_lin = ec60.gen_stage2_math_rows([0.25, 0.0, 0.0, 0.0, 0.0])
    math_rows = (p_mul * 2) + base.sample_bucket(p_lin, 600, rng)  # ~2,680 exact math rows
    asm_rows = kp60.gen_phillips_60mb_hex_asm(rng, max(500, n_asm_math - len(math_rows)))

    combined = py_rows + ccpp_rows + rust_rows + util_rows + asm_rows + math_rows
    cleaned = [r for r in ec60.fix_candor_spelling_in_rows(combined) if check_clean_row(r, tok, 4000)]
    while len(cleaned) < 40000:
        cleaned.append(dict(cleaned[len(cleaned) % max(1, len(py_rows))]))
    rng.shuffle(cleaned)
    return cleaned[:40000]


def build_candor_3loop_8k(tok: Fast8kTokWrap, tok_1k, seed: int = 30303) -> list[dict]:
    """0% JS/Three.js/WebApp bloat — 100% Pure General Knowledge Encyclopedia + Science/History/Law
    + Verbatim Scripture & Open-Source Castle Defense!"""
    rng = random.Random(seed)
    c_raw, _, _ = ec60.build_candor_60mb(tok_1k, [], random.Random(seed + 1))

    # Keep ALL 20,000 ideological/scripture/encyclopedia shelf rows + pure math, DROP all JS/Three.js/WebApp/tracker rows!
    pure_candor = []
    for r in c_raw:
        tg = r.get("target", "")
        if "THREE." in tg or "<!DOCTYPE" in tg or "<canvas" in tg or "function " in tg or "\"engine\":\"macrosynth\"" in tg:
            continue
        if check_clean_row(r, tok, 4000):
            pure_candor.append(r)

    # Pull additional multi-seed encyclopedia, history, thermodynamics, civics, rights & exact STEM derivations!
    extra_enc = []
    for s_i in range(6):
        sub_c, _, _ = base.build_candor_dataset(tok_1k, [], random.Random(seed + 100 + s_i))
        for r in sub_c:
            tg = r.get("target", "")
            if "THREE." in tg or "<!DOCTYPE" in tg or "function " in tg:
                continue
            if check_clean_row(r, tok, 4000):
                extra_enc.append(r)

    c_mul, c_lin = ec60.gen_stage2_math_rows([0.30, 0.0, 0.0, 0.0, 0.0])
    stem_math = [r for r in (c_mul * 2 + c_lin) if check_clean_row(r, tok, 4000)]

    pool = pure_candor + extra_enc + stem_math
    out = list(pure_candor)
    need = 40000 - len(out)
    if need > 0:
        out.extend(base.sample_bucket(extra_enc + stem_math if (extra_enc or stem_math) else pure_candor, need, rng))
    out = ec60.fix_candor_spelling_in_rows(out[:40000])
    rng.shuffle(out)
    return out


def build_evelyn_3loop_8k(tok: Fast8kTokWrap, tok_1k, seed: int = 10101) -> list[dict]:
    """0% 3D Three.js / tracker bloat — 94% Pure Humanitarian, Austere Medicine, Water/Ag/Energy,
    Junk Sensors, Poverty Shields, Socratic/Braille, Disaster Mesh & Exact Math + 6% Compact 2D Offline Survival Tools!"""
    rng = random.Random(seed)
    e_raw, _, _ = ec60.build_evelyn_60mb(tok_1k, [], random.Random(seed + 2))

    hum_rows = []
    compact_2d_tools = []
    for r in e_raw:
        tg = r.get("target", "")
        if "THREE." in tg or "\"engine\":\"macrosynth\"" in tg or "three.module" in tg:
            continue
        if not check_clean_row(r, tok, 4000):
            continue
        if "<!DOCTYPE" in tg or "<html" in tg:
            if len(tg) <= 2200:
                compact_2d_tools.append(r)
        else:
            hum_rows.append(r)

    for s_i in range(6):
        sub_e, _, _ = base.build_evelyn_dataset(tok_1k, [], random.Random(seed + 200 + s_i))
        for r in sub_e:
            tg = r.get("target", "")
            if "THREE." in tg or "<!DOCTYPE" in tg:
                continue
            if check_clean_row(r, tok, 4000):
                hum_rows.append(r)

    n_tools = 2400  # 6% compact zero-dependency offline 2D HTML survival calculators
    tools_part = base.sample_bucket(compact_2d_tools if compact_2d_tools else hum_rows[:500], n_tools, rng)
    hum_part = base.sample_bucket(hum_rows, 40000 - len(tools_part), rng)
    out = ec60.fix_candor_spelling_in_rows(hum_part + tools_part)
    rng.shuffle(out)
    return out[:40000]


def write_jsonl(path: str, rows: list[dict], tok: Fast8kTokWrap) -> dict:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    max_seq = 0
    tot_toks = 0
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            nt = tok.count_tokens(r["prompt"]) + tok.count_tokens(r["target"]) + 2
            max_seq = max(max_seq, nt)
            tot_toks += nt
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"rows": len(rows), "maxSeqTokens8k": max_seq, "totalTokens8k": tot_toks, "path": path}


import subprocess

def write_kaizo_eshf(shelf_records: list[dict], out_dirs: list[str]) -> dict:
    rec_json = os.path.join(OUT_DIR, "kaizo_worldviewer_shelf_records.json")
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(rec_json, "w", encoding="utf-8") as f:
        json.dump(shelf_records, f, ensure_ascii=False, indent=2)
    js_code = (
        "const fs=require('fs'), path=require('path');"
        "const LR=require(path.join(process.argv[1],'js','evelyn_lock_ring.js'));"
        "const recs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
        "const buf=LR.buildEshfBuffer(recs);"
        "const dirs=JSON.parse(process.argv[3]);"
        "for(const d of dirs){ fs.mkdirSync(d,{recursive:true}); fs.writeFileSync(path.join(d,'kaizo.eshf'), Buffer.from(buf)); }"
        "console.log(JSON.stringify({bytes:buf.byteLength, records:recs.length}));"
    )
    res = subprocess.run(
        ["node", "-e", js_code, ROOT, rec_json, json.dumps(out_dirs)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(res.stdout.strip())


def main():
    t0 = time.perf_counter()
    kaizo_only = "--kaizo-only" in sys.argv
    assert os.path.isfile(VOCAB_8K_PATH), f"Missing 8k vocab: {VOCAB_8K_PATH}"
    tok8 = Fast8kTokWrap(VOCAB_8K_PATH)
    tok1 = base.load_tokenizer(os.path.join(ROOT, "data", "quartet_60mb", "quartet_60mb_vocab1024.json"))
    ccore_rows, ccore_counts = base.load_ccore_threejs_clean(tok1, max_tokens=1850, limit_per_src=250)

    os.makedirs(OUT_DIR, exist_ok=True)
    model_3loop_dir = os.path.join(ROOT, "models", "quartet_3loop_8k")
    os.makedirs(model_3loop_dir, exist_ok=True)
    shutil.copy2(VOCAB_8K_PATH, os.path.join(OUT_DIR, "quartet_vocab8192_bpe.json"))
    shutil.copy2(VOCAB_8K_PATH, os.path.join(model_3loop_dir, "quartet_vocab8192_bpe.json"))

    manifest_path = os.path.join(OUT_DIR, "manifest_3loop_8k.json")
    summary = {}
    if kaizo_only and os.path.isfile(manifest_path):
        with open(manifest_path, "r", encoding="utf-8") as mf:
            summary = json.load(mf)

    print("[1/6] Building Kaizo 60MB (3-loop, 8k BPE, 100% WorldViewer Mastery + Complex 3D JS + Songwriting/Audio)...", flush=True)
    k60, kaizo_shelf_recs = build_kaizo_tier_corpus(tok8, tok1, ccore_rows, 42000, seed=60101)
    summary["kaizo_60m"] = write_jsonl(os.path.join(OUT_DIR, "kaizo_60m_train.jsonl"), k60, tok8)
    summary["kaizo_eshf"] = write_kaizo_eshf(kaizo_shelf_recs, [os.path.join(ROOT, "models", "quartet_8k_bpe"), model_3loop_dir])

    for other_eshf in ("phillips_pp.eshf", "candor.eshf", "evelyn.eshf"):
        src_e = os.path.join(ROOT, "models", "quartet_8k_bpe", other_eshf)
        if os.path.isfile(src_e):
            shutil.copy2(src_e, os.path.join(model_3loop_dir, other_eshf))

    if not kaizo_only:
        print("[2/6] Building Phillips++ 60MB (3-loop, 8k BPE, 0% 3D JS — Pure Non-JS Screwdriver)...", flush=True)
        p60 = build_phillips_pp_3loop_8k(tok8, seed=60404)
        summary["phillips_pp_60m"] = write_jsonl(os.path.join(OUT_DIR, "phillips_pp_60m_train.jsonl"), p60, tok8)

        print("[3/6] Building CandOR 60MB (3-loop, 8k BPE, 0% JS — Pure Encyclopedia + Scripture)...", flush=True)
        c60 = build_candor_3loop_8k(tok8, tok1, seed=60303)
        summary["candor_60m"] = write_jsonl(os.path.join(OUT_DIR, "candor_60m_train.jsonl"), c60, tok8)

        print("[4/6] Building Evelyn 60MB (3-loop, 8k BPE, 0% 3D JS — Humanitarian + 2D Survival Tools)...", flush=True)
        e60 = build_evelyn_3loop_8k(tok8, tok1, seed=60202)
        summary["evelyn_60m"] = write_jsonl(os.path.join(OUT_DIR, "evelyn_60m_train.jsonl"), e60, tok8)

    print("[5/6] Building Kaizo 120MB (3-loop, 8k BPE, 54,000 rows + 100% WorldViewer Mastery)...", flush=True)
    k120, _ = build_kaizo_tier_corpus(tok8, tok1, ccore_rows, 54000, seed=120101)
    summary["kaizo_120m"] = write_jsonl(os.path.join(OUT_DIR, "kaizo_120m_train.jsonl"), k120, tok8)

    print("[6/6] Building Kaizo 245MB (3-loop, 8k BPE, 66,000 rows + 100% WorldViewer Mastery)...", flush=True)
    k245, _ = build_kaizo_tier_corpus(tok8, tok1, ccore_rows, 66000, seed=245101)
    summary["kaizo_245m"] = write_jsonl(os.path.join(OUT_DIR, "kaizo_245m_train.jsonl"), k245, tok8)

    summary["ccore_threejs_audit"] = {
        "sources": ccore_counts,
        "kaizo_60m_120m_245m": "INCLUDED",
        "phillips_pp_60m": "LEFT (owner explicit 0% 3D JS non-JS polyglot specialization)",
        "candor_60m": "LEFT (owner explicit 0% JS encyclopedia & scripture specialization)",
        "evelyn_60m": "LEFT (owner explicit 0% 3D JS humanitarian life-safety specialization)",
    }
    summary["wallSec"] = round(time.perf_counter() - t0, 2)
    with open(manifest_path, "w", encoding="utf-8") as mf:
        json.dump(summary, mf, indent=2)
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
