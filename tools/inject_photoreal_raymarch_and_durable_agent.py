#!/usr/bin/env python3
"""tools/inject_photoreal_raymarch_and_durable_agent.py
Injects:
  1. Photorealistic GLSL ES 3.00 / WebGL2 Raymarching, Volumetric Clouds, Ocean, PBR Shading,
     21 GPU-verified GLSL library modules, Chained Canyon City, Submerged Temple Loop,
     Vesper-Beat v2 frame-pacing telemetry, and verified 3D production pipelines
     (Multiview-to-Real UV projection, Image-to-LowPoly 4-way budget, Image-to-Sculpt exact SDF,
     Reference-to-Game style-locked Three.js) into:
       - data/quartet_3loop_8k/kaizo_60m_train.jsonl
       - data/quartet_3loop_8k/kaizo_120m_train.jsonl
       - data/quartet_3loop_8k/kaizo_245m_train.jsonl
       - models/quartet_3loop_8k/kaizo.eshf & models/quartet_8k_bpe/kaizo.eshf
  2. Production Durable Agent Reliability Harness (js/evelyn_durable_agent_harness.js:
     PersonalWikiMemory anti-context-rot, DreamingRuleEngine, DurableTaskScheduler WAL,
     ProofOfWorkGate anti-reward-hacking, IntegrationCircuitBreaker, AtomicUpgradeManager +
     ModelAutopilot, VesperBeatMonitor) into:
       - data/quartet_3loop_8k/evelyn_60m_train.jsonl
       - data/quartet_3loop_8k/candor_60m_train.jsonl
       - data/quartet_3loop_8k/phillips_pp_60m_train.jsonl (plus core GLSL math & VesperBeat)
       - kaizo_*m_train.jsonl (anti-reward-hacking + VesperBeat + pinned invariants)
"""
import glob
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from build_kaizo_full_1475_viewer_mastery import sanitize_universe_terms, split_js_module_cleanly
from build_quartet_3loop_8k_suite import Fast8kTokWrap, OUT_DIR, VOCAB_8K_PATH, check_clean_row, write_kaizo_eshf

SCRATCH_BASE = os.environ.get("EVELYN_SCRATCH_BASE", os.path.join(ROOT, "data", "scratch"))
SHADERS_DIR = os.path.join(SCRATCH_BASE, "fetched_shaders")
LIB_DIR = os.path.join(SHADERS_DIR, "lib")
REPOS_DIR = os.path.join(SCRATCH_BASE, "fetched_repos")

BUCKET_TAG = "photoreal_raymarch_durable_v1"


def clean_text(s: str) -> str:
    s = sanitize_universe_terms(s)
    # Remove any accidental commercial brand leaks while preserving GLSL/math/API identifiers
    s = re.sub(r"\b(Claude|OpenAI|GPT-4o|ChatGPT|Cursor|Copilot|Slack|Gmail|Outlook|Uniqlo|Muji|Figma|AWS)\b", "ExternalService", s)
    return s


def make_code_rows(tok: Fast8kTokWrap, rel_name: str, lang: str, body: str, prompts_tpl: list[str],
                   group_prefix: str, max_toks: int = 2800, max_chunks: int = 8) -> tuple[list[dict], list[dict]]:
    body = clean_text(body.strip())
    if not body:
        return [], []
    chunks = split_js_module_cleanly(body, tok, max_toks=max_toks)[:max_chunks]
    rows = []
    shelf = []
    slug = re.sub(r"[^a-zA-Z0-9_]", "_", rel_name)
    for ci, ch in enumerate(chunks):
        part = f" (part {ci + 1}/{len(chunks)})" if len(chunks) > 1 else ""
        target_md = f"```{lang}\n// {rel_name}{part}\n{ch}\n```"
        for vi, ptpl in enumerate(prompts_tpl):
            pr = clean_text(ptpl.format(name=rel_name, part=part, lang=lang))
            cand = {
                "group": f"{group_prefix}_{slug}_c{ci}_s{vi % 4}",
                "bucket": BUCKET_TAG,
                "prompt": pr,
                "target": target_md,
                "heads": [0.62, 1.0, 1.0, 0.0, 0.96],
            }
            if check_clean_row(cand, tok, 7920):
                rows.append(cand)
        if ci == 0:
            shelf.append({
                "shelf": "photoreal_glsl",
                "topic": f"Photoreal GLSL / 3D Pipeline `{rel_name}`",
                "fullText": f"[KAIZO_GLSL_RAYMARCH] `{rel_name}` ({lang}, {len(chunks)} chunk(s)): " + ch[:600],
            })
    return rows, shelf


def collect_kaizo_photoreal_rows(tok: Fast8kTokWrap) -> tuple[list[dict], list[dict], list[dict]]:
    """Returns (kaizo_rows, phillips_glsl_rows, shelf_records)."""
    kaizo_rows = []
    phillips_glsl_rows = []
    shelf = []

    # 1. All 21+ GLSL library modules from shader-skills/glsl/
    lib_files = sorted(glob.glob(os.path.join(LIB_DIR, "*.glsl")))
    phillips_core = {"raymarch.glsl", "sdf3d.glsl", "shading.glsl", "hash.glsl", "intersect.glsl", "tonemap.glsl", "noise.glsl", "volume.glsl"}
    for fp in lib_files:
        fn = os.path.basename(fp)
        txt = open(fp, "r", encoding="utf-8", errors="replace").read()
        prompts = [
            "[KAIZO_GLSL_RAYMARCH] Write the GPU-verified GLSL ES 3.00 / WebGL2 library module `{name}`{part} with Lipschitz-safe SDFs, integer hashes (no sine hash), and physically based lighting/tonemapping:",
            "[KAIZO_PHOTOREAL_SHADER] Implement `{name}`{part} for procedural WebGL2 / Shadertoy raymarching and photorealistic rendering:",
            "Provide the complete `{lang}` source for procedural shader module `{name}`{part} ready for WebGL2 bundling:",
        ]
        r_list, s_list = make_code_rows(tok, f"glsl_lib/{fn}", "glsl", txt, prompts, "glsl_lib", max_toks=2800, max_chunks=6)
        kaizo_rows.extend(r_list)
        shelf.extend(s_list)
        if fn in phillips_core:
            phillips_glsl_rows.extend(r_list[:2])

    # 2. Key photorealistic gallery shaders (raymarch-sdf, terrain, volumetric-clouds, ocean, brass, agate, kelp, chamber, lensed-disk, observatory, forest)
    gallery_files = sorted(glob.glob(os.path.join(SHADERS_DIR, "shader-skills__gallery__*.glsl")))
    for fp in gallery_files:
        fn = os.path.basename(fp).replace("shader-skills__gallery__", "")
        txt = open(fp, "r", encoding="utf-8", errors="replace").read()
        prompts = [
            "[KAIZO_PHOTOREAL_SHADER] Write the complete photorealistic WebGL2 / GLSL ES 3.00 raymarching scene `{name}`{part} with physically based shading, soft shadows, AO, aerial perspective, and AgX tonemapping:",
            "[KAIZO_GLSL_RAYMARCH] Author `{name}`{part} as a self-contained procedural GLSL fragment shader:",
        ]
        r_list, s_list = make_code_rows(tok, f"gallery/{fn}", "glsl", txt, prompts, "glsl_gal", max_toks=3000, max_chunks=4)
        kaizo_rows.extend(r_list)
        shelf.extend(s_list)

    # 3. Chained Canyon City (83.5 KB endless procedural 3D raymarched city in pure GLSL ES 3.00)
    ccc_path = os.path.join(REPOS_DIR, "chained_canyon_city.glsl")
    if os.path.isfile(ccc_path):
        txt = open(ccc_path, "r", encoding="utf-8", errors="replace").read()
        prompts = [
            "[KAIZO_GLSL_RAYMARCH] Write the endless procedural 3D Chained Canyon City raymarching shader `{name}`{part} in pure GLSL ES 3.00 / WebGL2 (domain repetition, SDF architecture, atmospheric scattering, volumetric light, PBR + AgX):",
            "[KAIZO_PHOTOREAL_SHADER] Implement `{name}`{part} for real-time photorealistic procedural 3D megastructure raymarching:",
        ]
        r_list, s_list = make_code_rows(tok, "chained_canyon_city.glsl", "glsl", txt, prompts, "glsl_ccc", max_toks=3200, max_chunks=10)
        kaizo_rows.extend(r_list)
        shelf.extend(s_list)

    # 4. Submerged Temple Loop (one-minute procedural underwater temple film)
    stl_frag = os.path.join(SHADERS_DIR, "submerged-temple-loop__live.frag")
    if os.path.isfile(stl_frag):
        txt = open(stl_frag, "r", encoding="utf-8", errors="replace").read()
        prompts = [
            "[KAIZO_GLSL_RAYMARCH] Write the procedural underwater temple film fragment shader `{name}`{part} (underwater caustics, sun shafts, Beer-Lambert absorption, volumetric scattering, raymarched temple SDFs):",
            "[KAIZO_PHOTOREAL_SHADER] Implement `{name}`{part} for a looping procedural 3D underwater cinema scene in GLSL:",
        ]
        r_list, s_list = make_code_rows(tok, "submerged_temple_live.frag", "glsl", txt, prompts, "glsl_stl", max_toks=3000, max_chunks=6)
        kaizo_rows.extend(r_list)
        shelf.extend(s_list)

    # 5. Curated architectural & pipeline mastery cards (Multiview-to-Real, Image-to-LowPoly, Image-to-Sculpt, Reference-to-Game, Vesper-Beat v2)
    pipeline_cards = [
        (
            "multiview_to_real_pipeline",
            "[KAIZO_PHOTOREAL_3D] Explain and implement the verified Multiview-to-Real 3D scene texturing & relightable PBR pipeline (calibrated passes, visibility-aware UV atlas fusion, delighting, and anti-leak checks):",
            """### Multiview-to-Real Verified 3D Photoreal Pipeline
1. **Calibrated Exact Passes per Camera:** Render clay view + stable object IDs + camera-axis Z depth (not ray length) + world position + world normals; verify reprojection error before generating.
2. **Joint Multi-View Grid Generation:** Tile all N clay views into one calibrated grid and edit together so materials, faces, and lighting stay consistent; always read the actual returned image dimensions from disk instead of trusting API claims.
3. **Cross-View Agreement Gate:** Reproject pixels between views through known geometry and measure low-band (lighting/color) and high-band (detail alignment) agreement before fusing.
4. **Visibility-Aware UV Atlas Fusion:** Test every texel in every view and reject behind-camera, off-image, back-facing, grazing, occluded, wrong-object, and near-edge samples. Erode own-object masks and enforce a margin around nearer silhouettes. Detail-critical regions (faces, hands) take ONE primary camera to prevent double-feature ghosting.
5. **Two Honest Outputs & Leave-One-View-Out Scoring:**
   - **Baked-Appearance Diagnostic:** explicitly labeled as containing baked lighting.
   - **Relightable PBR Scene:** smooth delighting correction into Principled BSDF base color + roughness/metallic + fitted light rig, reporting residual baked shading.
   - Evaluate via leave-one-view-out prediction, seam visibility, cross-object texel leak count, per-object observed vs. inferred coverage, and native-resolution fixed-box crop review."""
        ),
        (
            "image_to_lowpoly_4way_budget",
            "[KAIZO_PHOTOREAL_3D] Describe the Image-to-LowPoly exact N-triangle mesh synthesis and 4-way anti-cheat verification workflow:",
            """### Image-to-LowPoly Exact N-Triangle Workflow
1. **Frozen Target Contract:** Hash the reference photo, binary silhouette mask, semantic landmarks, and evaluation code once; every metric table carries those hashes so the target never drifts.
2. **Locked Camera + Inferred Proxy Solid:** Fit camera jointly with a parametric 3D proxy solid, then lock it. Hidden-side geometry is inferred once in the proxy and explicitly labeled `inferred`.
3. **4-Way Independent Triangle Count Gate:** Export single-object welded manifolds (no hidden objects, no Subdivision/Mirror modifiers, no billboards) and count triangles 4 independent ways: (a) source mesh JSON, (b) evaluated Blender scene across all objects, (c) `.glb` re-imported into an empty scene, (d) raw binary `.glb` accessor parser. All 4 must match `<= N`; degenerate/duplicate triangles are hard failures.
4. **Allocation + Shared Seeded Optimizer:** Compare at least two explicit triangle allocations, then optimize vertex positions (never count) against silhouette IoU, symmetric boundary distance, landmark error, and inter-limb gap IoU, benchmarked against a plain decimation control."""
        ),
        (
            "image_to_sculpt_exact_sdf",
            "[KAIZO_PHOTOREAL_3D] Describe the Image-to-Sculpt exact-SDF multi-view sculpting and camera-registration pipeline:",
            """### Image-to-Sculpt Exact-SDF Multi-View Pipeline
1. **Photo Anchors Metric Scale:** Extract metric depth & focal length (MoGe), surface normals (Marigold), and clean silhouette mask; wherever the photo sees a surface, the photo governs.
2. **Register & Screen Generated Views (Never Trust Prompt Angles):** Search each generated view's true camera pose instead of assuming requested angles (e.g. +45/+90/-90); reject views that disagree with the visual hull so bad generations never carve away real volume.
3. **Held-Out View Validation:** Freeze one view's camera before fitting and never optimize against it; report its silhouette IoU, outline distance, and normal angle error separately.
4. **Exact SDF Volume + Recorded Passes:** Build visual hull -> forms -> surface -> detail using stiff outline solves and flexible normal solves, silhouette cuts for gaps, morphological opening to remove webs, and exact SDF re-evaluation after every edit to eliminate voxel staircases and moire rings. Record every step for Blender timelapse replay."""
        ),
        (
            "reference_to_game_style_lock",
            "[KAIZO_GAME_DEV] Describe the Reference-to-Game workflow for turning visual references into playable Three.js games without losing visual identity:",
            """### Reference-to-Game Style-Locked Three.js Workflow
1. **Separate Visual Identity & Playability Requirements:** Neither can hide failure in the other. Inspect references first and assign authority per dimension (palette, proportions, shadow softness, camera distance, motion, UI).
2. **Lock Style Before Expanding Scope:** Build one small, polished vertical slice, compare side-by-side against the reference, and fix the largest visual mismatch before multiplying assets or levels.
3. **Hybrid Representation:** Mix painted sprites, 2.5D layers, procedural geometry, procedural water/shaders, and cleaned GLB meshes rather than forcing full 3D where 2.5D is more faithful.
4. **Real Gameplay + Durable Asset Jobs + Evidence:** Implement real input, deterministic simulation rules, state-driven UI, recovery, and restart. Track generated asset jobs with durable IDs + duplicate-submission guards, and deliver unit rule tests, input-driven playtests, and frame-time telemetry."""
        ),
        (
            "glsl_shader_debugging_and_budgets",
            "[KAIZO_GLSL_RAYMARCH] What are the mandatory WebGL2 / GLSL ES 3.00 raymarching correctness rules, anti-pitfall checks, and frame-budget optimizations?",
            """### WebGL2 / GLSL ES 3.00 Photoreal Raymarching Rules
1. **Strict WebGL2 Hygiene:** Never emit `#version` inside Shadertoy bodies, never use struct ternaries, never use `sin()`-based hashes (GPU-dependent precision drift — always use integer PCG/xxHash bit-mixers), never double-gamma (work in linear light, apply AgX tonemap once, encode sRGB once).
2. **Lipschitz-Safe SDFs & Twist Correction:** Every SDF must satisfy `|grad f| <= 1` (divide by Lipschitz bound after non-uniform scale, bend, or twist so sphere-tracing never steps through surfaces and creates holes).
3. **Physical Sky-Matched Atmosphere & Clouds:** Match distance fog color to the physical Rayleigh/Mie sky in the ray direction. For volumetric clouds, use energy-conserving transmittance integration, Beer-Powder silver lining, and dual-lobe Henyey-Greenstein phase.
4. **Fixed Debug-Mode Convention:** Wire a `DEBUG_MODE` switch to inspect distance field slices, step-count heatmaps, normals, Fresnel, AO, and fog transmittance directly instead of guessing.
5. **Pixel & Frame Budgets:** Render expensive volumetric light shafts / cloud passes at half-resolution with temporal/spatial upsampling, use coarse-first distance culling and cached height/radiosity buffers, and verify responsiveness with Vesper-Beat v2 (`raf` vs 25ms `setTimeout` lateness > 50ms)."""
        ),
    ]

    for slug, pr, tg in pipeline_cards:
        for vi in range(4):
            cand = {
                "group": f"photoreal_pipe_{slug}_s{vi}",
                "bucket": BUCKET_TAG,
                "prompt": clean_text(pr),
                "target": clean_text(tg),
                "heads": [0.60, 1.0, 1.0, 0.0, 0.98],
            }
            if check_clean_row(cand, tok, 7920):
                kaizo_rows.append(cand)
        shelf.append({
            "shelf": "photoreal_3d_pipelines",
            "topic": f"Kaizo Photoreal 3D Pipeline: {slug}",
            "fullText": pr + "\n" + tg,
        })

    return kaizo_rows, phillips_glsl_rows, shelf


def collect_durable_agent_rows(tok: Fast8kTokWrap) -> tuple[list[dict], list[dict], list[dict]]:
    """Returns (evelyn_rows, candor_rows, phillips_rows)."""
    harness_path = os.path.join(ROOT, "js", "evelyn_durable_agent_harness.js")
    harness_src = open(harness_path, "r", encoding="utf-8").read()

    arch_card_prompt = (
        "[EVELYN_AGENT_RELIABILITY] How does Evelyn's Durable Agent Harness solve the 6 core production failure modes "
        "of long-running autonomous agents (context rot, memory loss, lost/misfired scheduled tasks, flaky 3rd-party integrations, "
        "reward hacking, and manual upgrade loops)?"
    )
    arch_card_target = """### Evelyn Production Durable Agent Harness (`js/evelyn_durable_agent_harness.js`)
1. **Context Rot -> `PersonalWikiMemory` Priority Context Packer:** Splits context into 4 strict tiers (`[PINNED_INVARIANTS]` -> `[ACTIVE_CONTRACT]` -> top-K 1-hop entity-graph `[WIKI_MEMORY]` -> `[RECENT_TURNS]`). Long-tail chatter is trimmed from the oldest recent turns first and can never evict pinned invariants or active contracts. Section-checked nightly/periodic consolidation keeps entity pages clean across all agents.
2. **Memory Loss -> Pinned Invariant Vault + `DreamingRuleEngine`:** Explicit `pin(key, value)` records are SHA-256 hashed and persisted atomically (`.tmp` + rename) across restarts. `DreamingRuleEngine` learns behavioral rules without retraining (2x implicit pushback -> rule; 1x direct instruction -> immediate rule) while respecting quiet hours.
3. **Lost/Misfired Scheduled Tasks -> `DurableTaskScheduler` (WAL + Leases):** Every schedule and state transition (`PENDING -> RUNNING -> VERIFIED | FAILED`) is appended to a disk Write-Ahead Log with an `idempotencyKey`. On boot or after an upgrade, `recoverOnBoot()` reclaims expired leases so zero tasks are dropped or double-executed, and a task cannot reach `VERIFIED` unless its `postCondition` passes.
4. **Flaky 3rd-Party Integrations -> `IntegrationCircuitBreaker`:** Wraps external software/hardware/API calls with `Closed/Open/Half-Open` circuit breaking, bounded retries, and mandatory returned-payload contract verification (checking real dimensions/schemas instead of trusting API claims).
5. **Reward Hacking -> `ProofOfWorkGate`:** Rejects any self-reported `DONE` claim (`REJECTED_UNPROVEN_CLAIM`) unless required disk artifacts exist with `bytes > 0` + SHA-256 hash AND all independent verification checks pass (`VERIFIED_PROOF_OF_WORK`).
6. **Manual Upgrade Debugging -> `AtomicUpgradeManager` + `selectModelAutopilot`:** Stages upgrades through `doctor()` + `realQuestionCanary()` + `schedulerContinuity()`, automatically rolling back to `lastKnownGood` on any failure. `VesperBeatMonitor` tracks unrounded `rAF` vs 25ms event-loop stalls (`>50/100/250ms`) with `complete: false` integrity flags."""

    evelyn_rows = []
    candor_rows = []
    phillips_rows = []

    # Architecture card for Evelyn, CandOR, Phillips++
    for vi in range(8):
        cand = {
            "group": f"durable_agent_arch_s{vi % 4}",
            "bucket": BUCKET_TAG,
            "prompt": arch_card_prompt if vi % 2 == 0 else "Design Evelyn's production anti-context-rot, WAL scheduler, anti-reward-hacking ProofOfWorkGate, circuit breaker, and atomic self-upgrade harness:",
            "target": arch_card_target,
            "heads": [0.55, 1.0, 1.0, 0.0, 0.99],
        }
        if check_clean_row(cand, tok, 7920):
            evelyn_rows.append(cand)
            if vi < 4:
                candor_rows.append(cand)
                phillips_rows.append(cand)

    # Full ES5 implementation chunks of js/evelyn_durable_agent_harness.js
    prompts = [
        "[EVELYN_AGENT_CODE] Write the plain-ES5 zero-dependency module `{name}`{part} implementing PersonalWikiMemory, DreamingRuleEngine, DurableTaskScheduler WAL, ProofOfWorkGate, IntegrationCircuitBreaker, AtomicUpgradeManager, and VesperBeatMonitor:",
        "[PHILLIPS_ES5_SYSTEMS] Implement `{name}`{part} for Evelyn's production durable agent harness (zero npm deps, Node + file:// browser compatible):",
    ]
    code_rows, _ = make_code_rows(tok, "js/evelyn_durable_agent_harness.js", "js", harness_src, prompts, "durable_js", max_toks=2800, max_chunks=6)
    evelyn_rows.extend(code_rows)
    phillips_rows.extend(code_rows)

    return evelyn_rows, candor_rows, phillips_rows


def inject_jsonl(path: str, new_rows: list[dict], seed: int) -> dict:
    if not os.path.isfile(path):
        return {"file": os.path.basename(path), "skipped": True}
    rng = random.Random(seed)
    existing = [
        json.loads(line)
        for line in open(path, "r", encoding="utf-8")
        if line.strip() and f'"{BUCKET_TAG}"' not in line
    ]
    merged = existing + list(new_rows)
    rng.shuffle(merged)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in merged:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"file": os.path.basename(path), "addedRows": len(new_rows), "totalRows": len(merged), "sizeBytes": os.path.getsize(path)}


def main():
    tok8 = Fast8kTokWrap(VOCAB_8K_PATH)
    kaizo_photoreal, phillips_glsl, photoreal_shelf = collect_kaizo_photoreal_rows(tok8)
    evelyn_dur, candor_dur, phillips_dur = collect_durable_agent_rows(tok8)

    # Kaizo gets all photoreal GLSL raymarching + 3D pipelines + anti-reward-hacking/durable agent summary
    kaizo_all = kaizo_photoreal + evelyn_dur[:4]

    res = {
        "counts": {
            "kaizoAdded": len(kaizo_all),
            "evelynAdded": len(evelyn_dur),
            "candorAdded": len(candor_dur),
            "phillipsAdded": len(phillips_dur) + len(phillips_glsl),
            "shelfAdded": len(photoreal_shelf),
        },
        "kaizo_60m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_60m_train.jsonl"), kaizo_all, 60123),
        "kaizo_120m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_120m_train.jsonl"), kaizo_all, 120123),
        "kaizo_245m": inject_jsonl(os.path.join(OUT_DIR, "kaizo_245m_train.jsonl"), kaizo_all, 245123),
        "evelyn_60m": inject_jsonl(os.path.join(OUT_DIR, "evelyn_60m_train.jsonl"), evelyn_dur, 50123),
        "candor_60m": inject_jsonl(os.path.join(OUT_DIR, "candor_60m_train.jsonl"), candor_dur, 40123),
        "phillips_pp_60m": inject_jsonl(os.path.join(OUT_DIR, "phillips_pp_60m_train.jsonl"), phillips_dur + phillips_glsl, 30123),
    }

    # Update kaizo.eshf shelf
    shelf_json = os.path.join(OUT_DIR, "kaizo_worldviewer_shelf_records.json")
    cur_shelf = json.load(open(shelf_json, "r", encoding="utf-8")) if os.path.isfile(shelf_json) else []
    seen = {r.get("topic") for r in cur_shelf}
    for sr in photoreal_shelf:
        if sr["topic"] not in seen:
            cur_shelf.append(sr)
            seen.add(sr["topic"])
    with open(shelf_json, "w", encoding="utf-8", newline="\n") as f:
        json.dump(cur_shelf, f, ensure_ascii=False, indent=2)
    res["kaizo_eshf"] = write_kaizo_eshf(
        cur_shelf,
        [os.path.join(ROOT, "models", "quartet_8k_bpe"), os.path.join(ROOT, "models", "quartet_3loop_8k")],
    )

    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
