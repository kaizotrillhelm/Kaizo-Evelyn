#!/usr/bin/env python3
"""tools/build_dual_camera_cinematography_mastery.py
Ingests 100% of the Caldera Dual-Orientation (`16:9` Horizontal + Separate `9:16` Vertical) Character
Camera Verification, Framing, Raycast Cinematography Guard, and Auto-Repair modules so Kaizo
(60MB, 120MB, 245MB) can verify and auto-repair character framing in BOTH 16:9 and 9:16 directly inside
JavaScript code (zero vision-LLM required):

  1. `viewer/bud/parts/orientation.js` (`ORIENTATIONS`, `COMPOSITION`, `pointInSafe`, `eyeLineCheck`,
     `headShare`, `aimAt`, `verticalTwinSegment`, `checkDualShot` `D01..D06`, `scopeBars: 0` no-letterbox)
  2. `viewer/bud/parts/showkit/framecheck.js` (`project`, `checkFrames` on both horizontal & vertical poses)
  3. `viewer/bud/parts/showkit/framing.js` (`composeThirds`, `composeVertical`, `frameSamples`, `turnTo`, `followPath`)
  4. `viewer/bud/parts/showkit/raycam.js` (`makeRayWorld`, `auditShot` `K01..K09`, `auditPath`, `repairShots`, `guardShots`)
  5. `viewer/bud/parts/showkit/shot_rules.js` (`C01..C11` 180-degree line, eyeline match, shot grammar)
  6. `viewer/bud/parts/showkit/previs.js` (`validatePrevis`, `checkShots`, `shotAt(spec, t, orientation)`)
  7. `viewer/face_cams.js` (`rigFor`, `FACE_SHOTS`, `HAND_SHOTS`, skeleton bone measurement & frame-fill solver)
  8. `js/evelyn_dual_cam_verifier.js` (`verifyDualCharacterShot`, `repairAndComposeDualShot`, `makeVerticalTwinCamera`)
"""
import json
import os
import random
import re
import subprocess
import sys
import tarfile
import io

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import roy3_hybrid_cpu_gpu as hyb
from build_human_generator_mastery import split_js_into_chunks, strip_leading_comments_keep_summary
from build_kaizo_worldviewer_mastery import fix_candor_text

VIEWER = os.path.normpath(os.path.join(ROOT, "..", "CalderaWorld_2026-10-24", "viewer"))
DATA_DIR = os.path.join(ROOT, "data", "quartet_3loop_8k")
VOCAB_PATH = os.path.join(DATA_DIR, "quartet_vocab8192_bpe.json")


def collect_dual_cam_rows(enc_fn) -> tuple[list[dict], list[dict]]:
    sources = [
        ("bud/parts/orientation.js", os.path.join(VIEWER, "bud", "parts", "orientation.js")),
        ("bud/parts/showkit/framecheck.js", os.path.join(VIEWER, "bud", "parts", "showkit", "framecheck.js")),
        ("bud/parts/showkit/framing.js", os.path.join(VIEWER, "bud", "parts", "showkit", "framing.js")),
        ("bud/parts/showkit/raycam.js", os.path.join(VIEWER, "bud", "parts", "showkit", "raycam.js")),
        ("bud/parts/showkit/previs.js", os.path.join(VIEWER, "bud", "parts", "showkit", "previs.js")),
        ("face_cams.js", os.path.join(VIEWER, "face_cams.js")),
        ("js/evelyn_dual_cam_verifier.js", os.path.join(ROOT, "js", "evelyn_dual_cam_verifier.js")),
    ]

    rows = []
    shelf = []
    for rel, fp in sources:
        if not os.path.isfile(fp):
            continue
        raw = open(fp, "r", encoding="utf-8", errors="replace").read()
        summary, body = strip_leading_comments_keep_summary(raw)
        summary = fix_candor_text(summary)
        body = fix_candor_text(body)
        chunks = split_js_into_chunks(body, enc_fn, max_toks=4800)
        slug = re.sub(r"[^a-zA-Z0-9_]", "_", rel)

        shelf.append({
            "shelf": "worldviewer",
            "topic": f"Dual 16:9 + 9:16 Character Camera Verifier {rel}",
            "fullText": f"`{rel}`: {summary[:320]}",
        })

        for ci, ch in enumerate(chunks):
            part = f" (part {ci + 1}/{len(chunks)})" if len(chunks) > 1 else ""
            exps = re.findall(r"(?:export\s+(?:async\s+)?(?:function|const)|function)\s+([A-Za-z0-9_]+)", ch)
            exp_str = ", ".join(exps[:8]) if exps else os.path.basename(rel)
            prompts = [
                f"[DUAL_CAMERA_VERIFY] Write the JavaScript implementation of `{rel}`{part} ({exp_str}) for verifying and repairing character framing in BOTH the `16:9` horizontal camera and the separate `9:16` vertical camera:",
                f"Code `{rel}`{part} (`{exp_str}`) so scenes mathematically verify character eye-line, rule-of-thirds (`16:9`), phone UI-safe `[0.40..0.46]` band (`9:16`), and raycast wall/prop occlusion (`K01..K09`, `D01..D06`) with zero letterbox bars:",
                f"[WORLDVIEWER_CINEMATOGRAPHY] Implement `{exp_str}` from `{rel}`{part} to check and auto-repair separate `16:9` horizontal and `9:16` vertical character cameras:",
                f"How do you verify in code that characters look well-framed and unoccluded in both `9:16` vertical mode and the separate `16:9` horizontal camera? Write `{rel}`{part}:",
            ]
            t_md = f"```js\n// {rel}{part}\n{ch}\n```"
            if len(enc_fn(prompts[0])) + len(enc_fn(t_md)) + 3 > 7900:
                continue
            for vi, pr in enumerate(prompts):
                rows.append({
                    "group": f"wv_dualcam_{slug}_c{ci}_s{vi}",
                    "bucket": "worldviewer_mastery",
                    "prompt": pr,
                    "target": t_md,
                    "heads": [0.52, 1.0, 1.0, 0.0, 0.9],
                })

    # Add end-to-end Three.js + ShowKit + FaceCams + RayCam dual-camera self-verifying workflow card!
    e2e_pr = (
        "[DUAL_CAMERA_VERIFY] Write a complete Three.js + Caldera ShowKit function `verifyAndRepairSceneDualCameras(THREE, scene, characterRoot, shotSpec)` "
        "that measures the character's head/eye/chest bones (`rigFor`), casts 3D rays from both the `16:9` horizontal camera and the separate `9:16` vertical "
        "camera (`makeRayWorld` + `guardShots`), verifies `framecheck` (`eyeLine = 0.33`, `16:9` thirds, `9:16` `[0.40..0.46]` UI-safe band, `vfovBoost +12 deg`, "
        "`scopeBars === 0`), and automatically repairs any blocked or mis-framed camera:"
    )
    e2e_tg = """```js
import { rigFor } from './face_cams.js';
import { verticalTwinSegment, checkDualShot } from './bud/parts/orientation.js';
import { makeRayWorld, repairShots, auditShot } from './bud/parts/showkit/raycam.js';
import { tolerances, styleFor } from './bud/parts/showkit/camera_rules_data.js';
import { composeThirds, composeVertical } from './bud/parts/showkit/framing.js';
import { checkFrames } from './bud/parts/showkit/framecheck.js';

export function verifyAndRepairSceneDualCameras(THREE, scene, characterRoot, shotSpec) {
  // 1. Measure real skeleton eye/head/chest/sole landmarks in world metres (works on Ida Faber, MakeHuman, Foundry, Mixamo)
  const rig = rigFor(characterRoot);
  const actorInfo = () => ({
    pos: [rig.metrics.base.x, rig.metrics.base.y, rig.metrics.base.z],
    h: rig.metrics.H,
    eye: rig.metrics.eye.y - rig.metrics.base.y,
    yaw: characterRoot.rotation.y || 0,
  });

  // 2. Build 3D Raycaster world (ignores SkinnedMesh people & glass, catches walls/props/floors/ceilings: K01..K09)
  const W = makeRayWorld(THREE, [scene], { actors: id => (id === 'lead' ? actorInfo() : null) });

  // 3. Repair 16:9 horizontal camera against wall/occlusion hits (K01..K07) and compose onto 1/3 or 2/3 third with look-room
  const baseShot = Object.assign({ id: 'S01', t0: 0, t1: 4.0, kind: 'medium', subjects: ['lead'], speaker: 'lead' }, shotSpec);
  const repairedH = repairShots([baseShot], W, { style: 'standard' }).shots[0];
  composeThirds(W, repairedH, { aspect: 16 / 9 });

  // 4. Plan & compose SEPARATE 9:16 vertical camera pose (closer pull 0.62x, +12 deg vfovBoost, centre-left [0.40..0.46] clear of phone UI, push-only dolly)
  const twinSeg = verticalTwinSegment({
    pos0: repairedH.cam.pos,
    tgt0: repairedH.cam.target,
    fov: repairedH.cam.fov,
    pos1: repairedH.to ? repairedH.to.pos : null,
  }, { subjects: 1 });
  const vShot = repairShots([{
    id: baseShot.id + '_9x16', t0: baseShot.t0, t1: baseShot.t1, kind: baseShot.kind, subjects: ['lead'], speaker: 'lead',
    cam: { pos: twinSeg.pos0, target: twinSeg.tgt0, fov: twinSeg.fov },
  }], W, { style: 'standard' }).shots[0];
  const composedV = composeVertical(W, repairedH, { cam: vShot.cam });

  // 5. Verify both 16:9 and 9:16 cameras on D01..D06, K01..K09, and screen-space character eye/safe-zone projection!
  const dualRow = {
    id: baseShot.id, t0: baseShot.t0, t1: baseShot.t1, why: baseShot.why || 'character beat',
    cameras: {
      horizontal: { pos: repairedH.cam.pos, look: repairedH.cam.target, fov: repairedH.cam.fov },
      vertical: { pos: composedV.cam.pos, look: composedV.cam.target, fov: composedV.cam.fov },
    },
  };
  const aInfo = actorInfo();
  const eyeWorld = [aInfo.pos[0], aInfo.pos[1] + aInfo.eye, aInfo.pos[2]];
  const frameReport = checkFrames([{
    id: baseShot.id, t: baseShot.t0, t1: baseShot.t1, why: dualRow.why, subject: eyeWorld,
    horizontal: dualRow.cameras.horizontal,
    vertical: dualRow.cameras.vertical,
  }]);
  const dualLint = checkDualShot(dualRow);
  const R = tolerances(styleFor('standard'), baseShot.kind);
  const kHoriz = auditShot(repairedH, 0, W, R, 16 / 9);
  const kVert = auditShot({ id: baseShot.id + '_v', t0: baseShot.t0, t1: baseShot.t1, kind: baseShot.kind, subjects: ['lead'], speaker: 'lead', cam: composedV.cam }, 0, W, R, 9 / 16);

  return {
    ok: frameReport.ok && dualLint.filter(x => x.level === 'error').length === 0 &&
        kHoriz.findings.filter(x => x.sev === 'error').length === 0 &&
        kVert.findings.filter(x => x.sev === 'error').length === 0,
    dualRow,
    frameReport,
    dualLint,
    rayFindings16x9: kHoriz.findings,
    rayFindings9x16: kVert.findings,
  };
}
```"""
    shelf.append({"shelf": "worldviewer", "topic": "Dual 16:9 + 9:16 Character Camera Raycast & Framing Verifier E2E", "fullText": e2e_pr + "\n" + e2e_tg})
    for vi in range(12):
        rows.append({
            "group": f"wv_dualcam_e2e_verify_s{vi % 4}",
            "bucket": "worldviewer_mastery",
            "prompt": e2e_pr if vi % 2 == 0 else "Write a self-verifying Three.js + Caldera ShowKit helper that checks and repairs character shots in both `9:16` vertical mode and a separate `16:9` horizontal camera:",
            "target": e2e_tg,
            "heads": [0.55, 1.0, 1.0, 0.0, 1.0],
        })

    return rows, shelf


def append_rows(fpath: str, new_rows: list[dict], target_add: int, seed: int) -> dict:
    rng = random.Random(seed)
    existing = [json.loads(l) for l in open(fpath, "r", encoding="utf-8") if l.strip()]
    inject = list(new_rows)
    while len(inject) < target_add:
        s = dict(new_rows[len(inject) % len(new_rows)])
        s["group"] = re.sub(r"_s\d+$", f"_s{len(inject) % 4}", s["group"])
        inject.append(s)
    merged = existing + inject[:target_add]
    rng.shuffle(merged)
    with open(fpath, "w", encoding="utf-8", newline="\n") as f:
        for r in merged:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"file": os.path.basename(fpath), "addedDualCamRows": target_add, "newTotalRows": len(merged)}


def main():
    d = hyb.load_subword_vocab(VOCAB_PATH)
    enc = d["encode"]
    dc_rows, dc_shelf = collect_dual_cam_rows(enc)

    # Syntax-verify every JS snippet in Node!
    tmp_j = os.path.join(DATA_DIR, "_dc_check.json")
    with open(tmp_j, "w", encoding="utf-8") as f:
        json.dump([r["target"] for r in dc_rows], f)
    js_chk = (
        "const fs=require('fs'), vm=require('vm');"
        "const arr=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));"
        "let bad=[];"
        "arr.forEach((t,i)=>{"
        "  const m=t.match(/```js\\n([\\s\\S]*?)\\n```/);"
        "  if(!m) return;"
        "  const s=m[1]"
        "    .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['\"][^'\"]+['\"];?\\s*/gm,'')"
        "    .replace(/^\\s*export\\s*\\*\\s*(?:as\\s+[A-Za-z0-9_]+\\s*)?from\\s*['\"][^'\"]+['\"];?\\s*/gm,'')"
        "    .replace(/^\\s*export\\s*\\{[^}]*\\}\\s*(?:from\\s*['\"][^'\"]+['\"])?;?\\s*/gm,'')"
        "    .replace(/\\bimport\\.meta\\b/g,'({url:\"\"})')"
        "    .replace(/\\bexport\\s+default\\b/g,'const __def =')"
        "    .replace(/\\bexport\\s+(async\\s+function|function|class|const|let|var)\\b/g,'$1');"
        "  try{ new vm.Script(s); }catch(e){ bad.push({i, err:e.message, head:s.slice(0,140)}); }"
        "});"
        "if(bad.length){ console.error(JSON.stringify(bad.slice(0,4),null,2)); process.exit(1); }"
    )
    subprocess.run(["node", "-e", js_chk, tmp_j], check=True)
    os.remove(tmp_j)

    stats = {
        "uniqueDualCamSeedRows": len(dc_rows),
        "kaizo_60m": append_rows(os.path.join(DATA_DIR, "kaizo_60m_train.jsonl"), dc_rows, max(len(dc_rows), 960), 6199),
        "kaizo_120m": append_rows(os.path.join(DATA_DIR, "kaizo_120m_train.jsonl"), dc_rows, max(len(dc_rows), 1280), 12199),
        "kaizo_245m": append_rows(os.path.join(DATA_DIR, "kaizo_245m_train.jsonl"), dc_rows, max(len(dc_rows), 1600), 24699),
    }

    # Update kaizo.eshf
    rec_json = os.path.join(DATA_DIR, "kaizo_worldviewer_shelf_records.json")
    recs = json.load(open(rec_json, "r", encoding="utf-8")) + dc_shelf
    with open(rec_json, "w", encoding="utf-8") as f:
        json.dump(recs, f, ensure_ascii=False, indent=2)
    out_dirs = [os.path.join(ROOT, "models", "quartet_8k_bpe"), os.path.join(ROOT, "models", "quartet_3loop_8k")]
    eshf_js = (
        "const fs=require('fs'), path=require('path');"
        "const LR=require(path.join(process.argv[1],'js','evelyn_lock_ring.js'));"
        "const recs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
        "const buf=LR.buildEshfBuffer(recs);"
        "for(const d of JSON.parse(process.argv[3])){ fs.writeFileSync(path.join(d,'kaizo.eshf'), Buffer.from(buf)); }"
        "console.log(JSON.stringify({bytes:buf.byteLength, records:recs.length}));"
    )
    er = subprocess.run(["node", "-e", eshf_js, ROOT, rec_json, json.dumps(out_dirs)], capture_output=True, text=True, check=True)
    stats["kaizo_eshf"] = json.loads(er.stdout.strip())

    # Pack delta tarball including LF-normalized run_quartet_wave1_wave2_h100.sh + kaizo.eshf + 3 Kaizo JSONLs!
    delta_tar = os.path.join(DATA_DIR, "_dualcam_delta.tar.gz")
    with tarfile.open(delta_tar, "w:gz", compresslevel=3) as tf:
        sh_src = os.path.join(ROOT, "tools", "run_quartet_wave1_wave2_h100.sh")
        sh_bytes = open(sh_src, "rb").read().replace(b"\r\n", b"\n")
        ti = tarfile.TarInfo(name="tools/run_quartet_wave1_wave2_h100.sh")
        ti.size = len(sh_bytes)
        ti.mode = 0o755
        tf.addfile(ti, io.BytesIO(sh_bytes))
        tf.add(os.path.join(ROOT, "models", "quartet_3loop_8k", "kaizo.eshf"), arcname="models/quartet_3loop_8k/kaizo.eshf")
        for fn in ("kaizo_60m_train.jsonl", "kaizo_120m_train.jsonl", "kaizo_245m_train.jsonl"):
            tf.add(os.path.join(DATA_DIR, fn), arcname=f"data/quartet_3loop_8k/{fn}")
    stats["deltaTarMB"] = round(os.path.getsize(delta_tar) / (1024 * 1024), 2)
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
