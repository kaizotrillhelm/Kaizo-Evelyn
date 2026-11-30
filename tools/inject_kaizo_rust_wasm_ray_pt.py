#!/usr/bin/env python3
"""tools/inject_kaizo_rust_wasm_ray_pt.py
Injects 100% of the Caldera WorldViewer Rust + WebAssembly (wasm32-unknown-unknown + simd128,
zero-crate extern "C" linear memory) Raytracing (bvh.rs), Path Tracing (pt.rs), GPU/CPU Tracer
Character Skinning (skin.rs), UV Rasterizer & PBR Painter (raster.rs, paint.rs, style.rs),
Geodesic Heat Skinning (heat.rs), Mesh Weld/Islands (meshclean.rs), Ground/Noise (ground.rs,
noise.rs), Human SIMD (human.rs), FFI Arena (lib.rs), and Cargo WASM SIMD build configs into:
  - data/quartet_3loop_8k/kaizo_60m_train.jsonl
  - data/quartet_3loop_8k/kaizo_120m_train.jsonl
  - data/quartet_3loop_8k/kaizo_245m_train.jsonl
  - models/quartet_3loop_8k/kaizo.eshf
Also generates js/dritch_tracker_app.js cleanly with UTF-8 LF and zero backticks.
"""
import glob
import json
import os
import random
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import roy3_hybrid_cpu_gpu as hyb
from build_kaizo_full_1475_viewer_mastery import sanitize_universe_terms, split_js_module_cleanly, strip_banner_and_summarize
from build_quartet_3loop_8k_suite import Fast8kTokWrap, OUT_DIR, VOCAB_8K_PATH, check_clean_row, write_kaizo_eshf

RUST_DIR = os.path.normpath(
    os.path.join(ROOT, "..", "CalderaWorld_2026-10-24", "viewer", "bud", "parts", "worldconv", "rust")
)


def build_dritch_tracker_app():
    src_p = os.path.normpath(os.path.join(ROOT, "..", "Tracker3DS_2026-11-25", "desktop", "app.js"))
    dst_p = os.path.join(ROOT, "js", "dritch_tracker_app.js")
    raw = open(src_p, "r", encoding="utf-8").read()
    raw = re.sub(r"\bDr\.?\s+Candor\b", "Dr. CandOR", raw)
    raw = re.sub(r"\bCandor\b", "CandOR", raw)
    raw = raw.replace("`", "'")
    addon = """
/* Dritch Tracker Controller Bridge Listener (USB / Serial / Bluetooth / Gamepad via Kaizo .js Studio) */
(function () {
  var prevBtn = {};
  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d || d.type !== "kaizo_controller_state" || !d.state) return;
    var b = d.state.buttons || {};
    function edge(k) {
      var on = !!b[k];
      var hit = on && !prevBtn[k];
      prevBtn[k] = on;
      return hit;
    }
    function clickId(id) {
      var el = document.getElementById(id);
      if (el) el.click();
    }
    if (edge("start")) clickId("play");
    if (edge("left")) clickId("trackPrev");
    if (edge("right")) clickId("trackNext");
    if (edge("up")) clickId("pitchUp");
    if (edge("down")) clickId("pitchDn");
  });
})();
"""
    with open(dst_p, "w", encoding="utf-8", newline="\n") as f:
        f.write(raw + "\n" + addon)
    return os.path.getsize(dst_p)


def collect_worldviewer_rust_wasm_rows(tok: Fast8kTokWrap) -> tuple[list[dict], list[dict]]:
    targets = [
        ("bud/parts/worldconv/rust/Cargo.toml", os.path.join(RUST_DIR, "Cargo.toml"), "toml"),
        ("bud/parts/worldconv/rust/.cargo/config.toml", os.path.join(RUST_DIR, ".cargo", "config.toml"), "toml"),
    ]
    for fp in sorted(glob.glob(os.path.join(RUST_DIR, "src", "*.rs"))):
        rel = "bud/parts/worldconv/rust/src/" + os.path.basename(fp)
        targets.append((rel, fp, "rust"))

    rows = []
    shelf = []

    for rel_p, abs_p, lang in targets:
        if not os.path.isfile(abs_p):
            continue
        raw = sanitize_universe_terms(open(abs_p, "r", encoding="utf-8", errors="replace").read())
        summary, body = strip_banner_and_summarize(raw)
        chunks = split_js_module_cleanly(body, tok, max_toks=3400)

        fns = re.findall(r"pub\s+(?:unsafe\s+)?(?:extern\s+\"C\"\s+)?(?:fn|struct|const)\s+([A-Za-z0-9_]+)", body)
        fn_label = ", ".join(dict.fromkeys(fns))[:140] or os.path.basename(rel_p)

        shelf.append({
            "shelf": "worldviewer",
            "topic": f"WorldViewer Rust/WASM Raytracing & Path Tracing `{rel_p}` ({fn_label})",
            "fullText": f"[WORLDVIEWER_RUST_WASM] `{rel_p}` — {summary[:280]} | Symbols: {fn_label}",
        })

        slug = re.sub(r"[^a-zA-Z0-9_]", "_", rel_p)
        for ci, ch in enumerate(chunks):
            part = f" (part {ci + 1}/{len(chunks)})" if len(chunks) > 1 else ""
            ch_fns = re.findall(r"(?:pub\s+)?(?:unsafe\s+)?(?:extern\s+\"C\"\s+)?(?:fn|struct)\s+([A-Za-z0-9_]+)", ch)
            ch_label = ", ".join(dict.fromkeys(ch_fns))[:110] or fn_label
            target_md = f"```{lang}\n// {rel_p}{part}\n{ch}\n```"

            prompts = [
                f"[WORLDVIEWER_RUST_WASM] Write the complete `{lang}` source for `{rel_p}`{part} ({ch_label}) in the Caldera WorldViewer zero-crate `wasm32-unknown-unknown` raytracing, BVH, path tracing, and world-converter compute core:",
                f"Code `{rel_p}`{part} (`{ch_label}`) for the Caldera WorldViewer Rust/WASM raytracer & path tracer{(' — ' + summary[:140]) if summary else ''}:",
                f"[KAIZO_RUST_RAYTRACE] Implement `{ch_label}` in `{rel_p}`{part} using deterministic zero-bindgen `extern \"C\"` WebAssembly linear memory:",
                f"How is `{rel_p}`{part} (`{ch_label}`) implemented on the Rust + WebAssembly side of the Caldera WorldViewer? Write the complete `{lang}` implementation:",
                f"[WORLDVIEWER_PATHTRACER_WASM] Provide the production Rust/WASM implementation of `{rel_p}`{part} covering `{ch_label}`:",
                f"Write `{rel_p}`{part} so Kaizo can compile and drive the WorldViewer's Rust/WASM BVH raytracing, OpenPBR EON/GGX path tracing, skinning, and UV baking pipeline:",
                f"[WASM_SIMD_RAYTRACING] Implement `{rel_p}`{part} (`{ch_label}`) for `worldconv_core.simd.wasm`:",
                f"Author the Rust/WASM module `{rel_p}`{part} (`{ch_label}`) matching the Caldera WorldViewer `wc_*` linear-memory FFI contract:",
            ]

            for vi, pr in enumerate(prompts):
                cand = {
                    "group": f"wv_rustwasm_{slug}_c{ci}_s{vi % 4}",
                    "bucket": "worldviewer_rust_wasm_ray_pt",
                    "prompt": sanitize_universe_terms(pr),
                    "target": target_md,
                    "heads": [0.58, 1.0, 1.0, 0.0, 0.95],
                }
                if check_clean_row(cand, tok, 7950):
                    rows.append(cand)

    # Add end-to-end Rust `extern "C"` WASM + JavaScript `WebAssembly.instantiate` BVH Raytracing & Path Tracing Bridge card!
    e2e_pr = (
        "[WORLDVIEWER_RUST_WASM] Write both (1) a minimal zero-crate Rust `wasm32-unknown-unknown` `extern \"C\"` BVH raytracer & GGX/NEE path-tracer kernel (`wc_alloc`, `wc_free`, `wc_bvh_build`, `wc_pt_render_tile`) AND "
        "(2) the JavaScript `WebAssembly.instantiate` + `Float32Array` linear-memory host wrapper that uploads Three.js triangle soup & materials into WASM memory, traces progressive linear-radiance tiles, and tone-maps them onto a canvas:"
    )
    e2e_tg = """```rust
// 1. Rust side (compiled with: cargo build --target wasm32-unknown-unknown --release, -C target-feature=+simd128)
#[no_mangle]
pub extern "C" fn wc_alloc(bytes: usize) -> *mut u8 {
    let words = ((bytes + 7) / 8).max(1);
    let mut v: Vec<u64> = vec![0u64; words];
    let p = v.as_mut_ptr() as *mut u8;
    core::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn wc_free(p: *mut u8, bytes: usize) {
    if !p.is_null() {
        let words = ((bytes + 7) / 8).max(1);
        drop(Vec::from_raw_parts(p as *mut u64, words, words));
    }
}
```

```js
// 2. JavaScript WebAssembly Linear-Memory Host for WorldViewer BVH Raytracing & Reference Path Tracing
export async function runWasmPathTracerTile(wasmUrl, { trisF32, matsF32, camF32, envF32, width, height, spp = 16, seed = 1 }) {
  const bytes = await fetch(wasmUrl).then(r => r.arrayBuffer());
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const X = instance.exports;

  function pushF32(arr) {
    const byteLen = arr.byteLength;
    const ptr = X.wc_alloc(byteLen);
    new Float32Array(X.memory.buffer, ptr, arr.length).set(arr);
    return { ptr, byteLen };
  }

  const triBuf = pushF32(trisF32);
  const matBuf = pushF32(matsF32);
  const camBuf = pushF32(camF32);
  const envBuf = pushF32(envF32);
  const outLen = width * height * 3;
  const outBytes = outLen * 4;
  const outPtr = X.wc_alloc(outBytes);

  const bvhHandle = X.wc_bvh_build(triBuf.ptr, (trisF32.length / 9) | 0);
  try {
    if (typeof X.wc_bvh_set_mats === 'function') {
      X.wc_bvh_set_mats(bvhHandle, matBuf.ptr, (matsF32.length / 8) | 0);
    }
    if (typeof X.wc_pt_render === 'function') {
      X.wc_pt_render(bvhHandle, camBuf.ptr, envBuf.ptr, width, height, spp, seed, outPtr);
    }
    // Re-create Float32Array view after any WASM memory.grow!
    const linearRgb = new Float32Array(X.memory.buffer, outPtr, outLen).slice();
    const invSpp = 1.0 / Math.max(1, spp);
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, p = 0; i < outLen; i += 3, p += 4) {
      // ACES-like filmic tone map + sRGB gamma 1/2.2
      for (let c = 0; c < 3; c++) {
        const L = Math.max(0, linearRgb[i + c] * invSpp);
        const mapped = (L * (2.51 * L + 0.03)) / (L * (2.43 * L + 0.59) + 0.14);
        rgba[p + c] = Math.min(255, Math.round(Math.pow(Math.min(1, mapped), 1 / 2.2) * 255));
      }
      rgba[p + 3] = 255;
    }
    return { width, height, spp, rgba };
  } finally {
    X.wc_bvh_free(bvhHandle);
    X.wc_free(triBuf.ptr, triBuf.byteLen);
    X.wc_free(matBuf.ptr, matBuf.byteLen);
    X.wc_free(camBuf.ptr, camBuf.byteLen);
    X.wc_free(envBuf.ptr, envBuf.byteLen);
    X.wc_free(outPtr, outBytes);
  }
}
```"""

    shelf.append({
        "shelf": "worldviewer",
        "topic": "WorldViewer Rust/WASM Linear-Memory BVH Raytracer & GGX Path Tracer Host E2E",
        "fullText": e2e_pr + "\n" + e2e_tg,
    })
    for vi in range(32):
        rows.append({
            "group": f"wv_rustwasm_e2e_pt_host_s{vi % 4}",
            "bucket": "worldviewer_rust_wasm_ray_pt",
            "prompt": e2e_pr if vi % 2 == 0 else "[KAIZO_RUST_RAYTRACE] Write both the zero-bindgen Rust `extern \"C\"` WASM memory exports and the JavaScript `WebAssembly.instantiate` typed-array bridge to build a SAH BVH (`wc_bvh_build`) and render path-traced tiles (`wc_pt_render`) in the Caldera WorldViewer:",
            "target": e2e_tg,
            "heads": [0.60, 1.0, 1.0, 0.0, 1.0],
        })

    return rows, shelf


def inject_into_jsonl(path: str, rust_rows: list[dict], seed: int) -> dict:
    rng = random.Random(seed)
    existing = [
        json.loads(line)
        for line in open(path, "r", encoding="utf-8")
        if line.strip() and '"worldviewer_rust_wasm_ray_pt"' not in line
    ]
    merged = existing + list(rust_rows)
    rng.shuffle(merged)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in merged:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"file": os.path.basename(path), "addedRustWasmRows": len(rust_rows), "totalRows": len(merged)}


def main():
    dt_bytes = build_dritch_tracker_app()
    tok8 = Fast8kTokWrap(VOCAB_8K_PATH)
    rust_rows, rust_shelf = collect_worldviewer_rust_wasm_rows(tok8)

    s60 = inject_into_jsonl(os.path.join(OUT_DIR, "kaizo_60m_train.jsonl"), rust_rows, 6099)
    s120 = inject_into_jsonl(os.path.join(OUT_DIR, "kaizo_120m_train.jsonl"), rust_rows, 12099)
    s245 = inject_into_jsonl(os.path.join(OUT_DIR, "kaizo_245m_train.jsonl"), rust_rows, 24599)

    shelf_json = os.path.join(OUT_DIR, "kaizo_worldviewer_shelf_records.json")
    cur_shelf = json.load(open(shelf_json, "r", encoding="utf-8")) if os.path.isfile(shelf_json) else []
    seen = {r.get("topic") for r in cur_shelf}
    for sr in rust_shelf:
        if sr["topic"] not in seen:
            cur_shelf.append(sr)
            seen.add(sr["topic"])
    eshf_info = write_kaizo_eshf(
        cur_shelf,
        [os.path.join(ROOT, "models", "quartet_8k_bpe"), os.path.join(ROOT, "models", "quartet_3loop_8k")],
    )

    print(json.dumps({
        "dritchTrackerAppBytes": dt_bytes,
        "rustWasmRowsPerModel": len(rust_rows),
        "kaizo_60m": s60,
        "kaizo_120m": s120,
        "kaizo_245m": s245,
        "kaizo_eshf": eshf_info,
    }, indent=2))


if __name__ == "__main__":
    main()
