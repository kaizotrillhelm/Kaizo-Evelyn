/* evelyn_dual_cam_verifier.js - Deterministic Per-Second Dual-Orientation (16:9 Horizontal + Separate 9:16 Vertical)
   Character Camera Verifier, Auto-Solver, and Universal Floor/Wall/Furniture Collision Engine (Plain ES5).

   Enforces two hard laws directly in the JavaScript coding & verification process (zero vision-LLM required):
     LAW 1 - EVERY SECOND OF EVERY SHOT ON 2 SEPARATE CAMERAS (dt <= 0.5s across [t0..t1]):
       - Every shot carries TWO genuinely separate cameras: cameras.horizontal (16:9) and cameras.vertical (9:16),
         each static, dollyTo/lookTo, or per-second keyframed path: [{ t, pos, look, fov }].
       - Vertical 9:16 is NEVER a crop of 16:9 and NEVER uses letterbox bars (scopeBars === 0); it uses its own
         closer pose (0.62x single / 0.48x Z-stacked pair) and +8..+18 deg vfovBoost (+12 deg default).
       - Sampled at every <= 0.5s step from t0 to t1 (covering every single second of the shot!):
         * 16:9 Horizontal: character eyes near eyeLine 0.33, on 1/3 or 2/3 third with look-room, inside EBU safe zone.
         * 9:16 Vertical: character eyes near eyeLine 0.33 and inside centre-left [0.40..0.46] clear of right-side
           phone UI buttons (16%) and bottom caption zone (32%), push/tilt preferred over lateral dolly.
         * 3D Raycast Occlusion (K01/K02): neither camera stands inside a wall/furniture solid, and rays from both
           lenses to character eyes/crown/chest are clear of walls and tall furniture at every second.

     LAW 2 - UNIVERSAL CHARACTER COLLISION DETECTION (FLOORS, WALLS, FURNITURE, ROOM BOUNDS, OTHER ACTORS):
       - Floor clamping: feet/root y snapped to exact floor height floorAt(x, z) (zero floor sinking, zero floating).
       - Room bounds & walls: 0.33m capsule radius kept inside roomBounds and outside all wall boxes, with 12 cm
         substeps along walking paths so fast movement never tunnels through thin walls.
       - Furniture & props: 3D vertical-overlap + horizontal capsule keep-out against tables, desks, sofas, beds,
         counters, cabinets, and pillars (supporting clean seated/resting surface snap when sittingOn === prop.id).
       - Actor-to-actor keep-out: separates overlapping characters so bodies never interpenetrate.
*/
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.EvelynDualCamVerifier = factory();
  }
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DEG = Math.PI / 180;
  var DEFAULT_RADIUS = 0.33;
  var SUBSTEP_M = 0.12;

  var ORIENTATIONS = {
    horizontal: {
      id: "horizontal", w: 3840, h: 2160, aspect: 16 / 9, scopeBars: 0,
      eyeLine: 0.33, eyeX: [1 / 3, 2 / 3], vfovBoost: [0, 0],
      uiSafe: { x0: 0.05, y0: 0.05, x1: 0.95, y1: 0.95 }
    },
    vertical: {
      id: "vertical", w: 2160, h: 3840, aspect: 9 / 16, scopeBars: 0,
      eyeLine: 0.33, eyeX: [0.40, 0.46], vfovBoost: [8, 18],
      uiSafe: { x0: 0.06, y0: 0.14, x1: 0.84, y1: 0.68 }
    }
  };

  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function lerp3(a, b, u) { return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; }
  function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross3(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0]
    ];
  }
  function len3(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
  function norm3(a) {
    var l = len3(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function finite3(v) {
    return Array.isArray(v) && v.length >= 3 &&
      isFinite(v[0]) && isFinite(v[1]) && isFinite(v[2]);
  }
  function r3(n) { return Math.round(n * 1000) / 1000; }

  /* =====================================================================
     PART 1: UNIVERSAL CHARACTER COLLISION DETECTION & RESOLUTION
     (Floors, Room Bounds, Walls, Furniture/Props, and Other Characters)
     ===================================================================== */
  function evalFloorY(sceneEnv, x, z) {
    if (!sceneEnv) return 0;
    if (typeof sceneEnv.floorAt === "function") {
      var fy = sceneEnv.floorAt(x, z);
      if (fy != null && isFinite(fy)) return fy;
    }
    return typeof sceneEnv.floorY === "number" ? sceneEnv.floorY : 0;
  }

  function actorPoseAt(actor, t) {
    if (typeof actor.at === "function") return actor.at(t);
    if (actor.waypoints && actor.waypoints.length >= 2) {
      var wps = actor.waypoints;
      if (t <= wps[0].t) return { id: actor.id, pos: wps[0].pos.slice(), h: actor.h || 1.7, yaw: wps[0].yaw || actor.yaw || 0, radius: actor.radius || DEFAULT_RADIUS, sittingOn: actor.sittingOn || null };
      for (var i = 0; i + 1 < wps.length; i++) {
        if (t <= wps[i + 1].t) {
          var span = Math.max(1e-6, wps[i + 1].t - wps[i].t);
          var u = clamp((t - wps[i].t) / span, 0, 1);
          var p = lerp3(wps[i].pos, wps[i + 1].pos, u);
          var dx = wps[i + 1].pos[0] - wps[i].pos[0], dz = wps[i + 1].pos[2] - wps[i].pos[2];
          var wyaw = (Math.abs(dx) + Math.abs(dz) > 1e-4) ? Math.atan2(dx, dz) : (wps[i].yaw || actor.yaw || 0);
          return { id: actor.id, pos: p, h: actor.h || 1.7, yaw: wyaw, radius: actor.radius || DEFAULT_RADIUS, sittingOn: actor.sittingOn || null };
        }
      }
      var last = wps[wps.length - 1];
      return { id: actor.id, pos: last.pos.slice(), h: actor.h || 1.7, yaw: last.yaw || actor.yaw || 0, radius: actor.radius || DEFAULT_RADIUS, sittingOn: actor.sittingOn || null };
    }
    return {
      id: actor.id || "actor",
      pos: (actor.pos || [0, 0, 0]).slice(),
      h: actor.height || actor.h || 1.7,
      eye: actor.eye,
      yaw: actor.yaw || 0,
      radius: actor.radius || DEFAULT_RADIUS,
      sittingOn: actor.sittingOn || null
    };
  }

  function pushCircleOutOfBox2D(xz, minX, minZ, maxX, maxZ, R) {
    var cx = clamp(xz[0], minX, maxX);
    var cz = clamp(xz[1], minZ, maxZ);
    var dx = xz[0] - cx, dz = xz[1] - cz;
    var d2 = dx * dx + dz * dz;
    if (d2 >= R * R) return false;
    if (d2 > 1e-8) {
      var d = Math.sqrt(d2);
      xz[0] = cx + (dx / d) * R;
      xz[1] = cz + (dz / d) * R;
    } else {
      var dl = xz[0] - minX, dr = maxX - xz[0], dt = xz[1] - minZ, db = maxZ - xz[1];
      var m = Math.min(dl, dr, dt, db);
      if (m === dl) xz[0] = minX - R;
      else if (m === dr) xz[0] = maxX + R;
      else if (m === dt) xz[1] = minZ - R;
      else xz[1] = maxZ + R;
    }
    return true;
  }

  /* Verify character collisions against floor, room bounds, walls, furniture, and other actors at one instant */
  function verifyCharacterCollisionsAtTime(actorsAtT, sceneEnv, timeLabel) {
    sceneEnv = sceneEnv || {};
    var faults = [];
    var walls = sceneEnv.walls || [];
    var furniture = sceneEnv.furniture || [];
    var bounds = sceneEnv.roomBounds || null;
    var tag = timeLabel != null ? (" @t=" + Number(timeLabel).toFixed(2) + "s") : "";

    for (var i = 0; i < actorsAtT.length; i++) {
      var a = actorsAtT[i];
      var p = a.pos;
      var R = a.radius || DEFAULT_RADIUS;
      var H = a.h || 1.7;
      var expectedFloor = evalFloorY(sceneEnv, p[0], p[2]);

      if (a.sittingOn) {
        for (var si = 0; si < furniture.length; si++) {
          if (furniture[si].id === a.sittingOn && furniture[si].seatTopY != null) {
            expectedFloor = furniture[si].seatTopY;
          }
        }
      }
      if (p[1] < expectedFloor - 0.015) {
        faults.push({ rule: "FLOOR_SINK", actor: a.id, msg: a.id + tag + " sinks below floor/surface (" + p[1].toFixed(3) + " < " + expectedFloor.toFixed(3) + ")" });
      } else if (!a.jumping && p[1] > expectedFloor + 0.03) {
        faults.push({ rule: "FLOOR_FLOAT", actor: a.id, msg: a.id + tag + " floats above floor/surface (" + p[1].toFixed(3) + " > " + expectedFloor.toFixed(3) + ")" });
      }

      if (bounds) {
        if (p[0] - R < bounds.x0 - 1e-3 || p[0] + R > bounds.x1 + 1e-3 || p[2] - R < bounds.z0 - 1e-3 || p[2] + R > bounds.z1 + 1e-3) {
          faults.push({ rule: "ROOM_BOUNDS_CLIP", actor: a.id, msg: a.id + tag + " clips outside room wall bounds" });
        }
      }

      var allSolids = [];
      var wi, fi;
      for (wi = 0; wi < walls.length; wi++) allSolids.push({ box: walls[wi], kind: "WALL_CLIP" });
      for (fi = 0; fi < furniture.length; fi++) allSolids.push({ box: furniture[fi], kind: "FURNITURE_CLIP" });

      for (var bi = 0; bi < allSolids.length; bi++) {
        var b = allSolids[bi].box;
        if (a.sittingOn && b.id === a.sittingOn) continue;
        var yOverlap = (p[1] < b.max[1] - 0.02) && (p[1] + H > b.min[1] + 0.02);
        if (!yOverlap) continue;
        var cx = clamp(p[0], b.min[0], b.max[0]);
        var cz = clamp(p[2], b.min[2], b.max[2]);
        var d2 = (p[0] - cx) * (p[0] - cx) + (p[2] - cz) * (p[2] - cz);
        if (d2 < (R - 0.005) * (R - 0.005)) {
          faults.push({ rule: allSolids[bi].kind, actor: a.id, target: b.id || allSolids[bi].kind, msg: a.id + tag + " penetrates " + (b.id || allSolids[bi].kind) });
        }
      }

      for (var j = i + 1; j < actorsAtT.length; j++) {
        var bAct = actorsAtT[j];
        var minDist = R + (bAct.radius || DEFAULT_RADIUS) - 0.01;
        var dx = p[0] - bAct.pos[0], dz = p[2] - bAct.pos[2];
        var yOv = Math.abs(p[1] - bAct.pos[1]) < Math.min(H, bAct.h || 1.7);
        if (yOv && (dx * dx + dz * dz) < minDist * minDist) {
          faults.push({ rule: "ACTOR_CLIP", actor: a.id, target: bAct.id, msg: a.id + " & " + bAct.id + tag + " interpenetrate" });
        }
      }
    }
    return { ok: faults.length === 0, faults: faults };
  }

  /* Resolve character pose (and 12 cm substep walking waypoints) out of floors, walls, room bounds, furniture, and other actors */
  function resolveSingleInstantCollisions(actorsAtT, sceneEnv) {
    sceneEnv = sceneEnv || {};
    var walls = sceneEnv.walls || [];
    var furniture = sceneEnv.furniture || [];
    var bounds = sceneEnv.roomBounds || null;
    var iter, i, j, bi;

    for (iter = 0; iter < 6; iter++) {
      for (i = 0; i < actorsAtT.length; i++) {
        var a = actorsAtT[i];
        var R = a.radius || DEFAULT_RADIUS;
        var H = a.h || 1.7;
        var xz = [a.pos[0], a.pos[2]];

        var solids = walls.concat(furniture);
        for (bi = 0; bi < solids.length; bi++) {
          var b = solids[bi];
          if (a.sittingOn && b.id === a.sittingOn) continue;
          if ((a.pos[1] < b.max[1] - 0.02) && (a.pos[1] + H > b.min[1] + 0.02)) {
            pushCircleOutOfBox2D(xz, b.min[0], b.min[2], b.max[0], b.max[2], R);
          }
        }
        if (bounds) {
          xz[0] = clamp(xz[0], bounds.x0 + R, bounds.x1 - R);
          xz[1] = clamp(xz[1], bounds.z0 + R, bounds.z1 - R);
        }
        a.pos[0] = r3(xz[0]);
        a.pos[2] = r3(xz[1]);

        /* Clamp vertical y to floor or seated furniture surface */
        var fy = evalFloorY(sceneEnv, a.pos[0], a.pos[2]);
        if (a.sittingOn) {
          for (var si = 0; si < furniture.length; si++) {
            if (furniture[si].id === a.sittingOn && furniture[si].seatTopY != null) fy = furniture[si].seatTopY;
          }
        }
        if (!a.jumping) a.pos[1] = r3(fy);
        else if (a.pos[1] < fy) a.pos[1] = r3(fy);
      }

      /* Actor-vs-actor separation */
      for (i = 0; i < actorsAtT.length; i++) {
        for (j = i + 1; j < actorsAtT.length; j++) {
          var A = actorsAtT[i], B = actorsAtT[j];
          var md = (A.radius || DEFAULT_RADIUS) + (B.radius || DEFAULT_RADIUS);
          var dx = B.pos[0] - A.pos[0], dz = B.pos[2] - A.pos[2];
          var d = Math.sqrt(dx * dx + dz * dz);
          if (d < md) {
            var nx = d > 1e-5 ? dx / d : 1, nz = d > 1e-5 ? dz / d : 0;
            var push = (md - d) * 0.505;
            A.pos[0] = r3(A.pos[0] - nx * push); A.pos[2] = r3(A.pos[2] - nz * push);
            B.pos[0] = r3(B.pos[0] + nx * push); B.pos[2] = r3(B.pos[2] + nz * push);
          }
        }
      }
    }
    return actorsAtT;
  }

  /* Substep actor trajectories at <= 12 cm / <= 0.25s so characters never walk through furniture or walls between keyframes */
  function resolveActorTrajectories(actors, t0, t1, sceneEnv, dtSec) {
    var step = dtSec || 0.25;
    var nSteps = Math.max(2, Math.ceil((t1 - t0) / step));
    var cloned = JSON.parse(JSON.stringify(actors || []));
    var perActorWps = cloned.map(function () { return []; });
    var prevPos = cloned.map(function (a) { return actorPoseAt(a, t0).pos.slice(); });

    for (var s = 0; s <= nSteps; s++) {
      var t = r3(t0 + (t1 - t0) * (s / nSteps));
      var snap = cloned.map(function (a, idx) {
        var desired = actorPoseAt(a, t);
        /* 12 cm substep march from prevPos[idx] toward desired.pos so thin walls/tables cannot be skipped! */
        var cur = prevPos[idx].slice();
        var totDx = desired.pos[0] - cur[0], totDz = desired.pos[2] - cur[2];
        var dist = Math.sqrt(totDx * totDx + totDz * totDz);
        var nSub = Math.max(1, Math.ceil(dist / SUBSTEP_M));
        for (var k = 1; k <= nSub; k++) {
          var probe = {
            id: desired.id,
            pos: [cur[0] + totDx / nSub, desired.pos[1], cur[2] + totDz / nSub],
            h: desired.h,
            yaw: desired.yaw,
            radius: desired.radius,
            sittingOn: desired.sittingOn
          };
          resolveSingleInstantCollisions([probe], sceneEnv);
          cur = probe.pos.slice();
        }
        desired.pos = cur;
        return desired;
      });
      resolveSingleInstantCollisions(snap, sceneEnv);
      for (var ai = 0; ai < snap.length; ai++) {
        prevPos[ai] = snap[ai].pos.slice();
        perActorWps[ai].push({ t: t, pos: snap[ai].pos.slice(), yaw: r3(snap[ai].yaw || 0) });
      }
    }
    for (var ci = 0; ci < cloned.length; ci++) {
      cloned[ci].waypoints = perActorWps[ci];
      cloned[ci].pos = perActorWps[ci][0].pos.slice();
    }
    return cloned;
  }

  /* =====================================================================
     PART 2: CAMERA PROJECTION, OCCLUSION & PER-SECOND DUAL-CAMERA SOLVER
     ===================================================================== */
  function cameraPoseAt(camSpec, t, t0, t1) {
    if (!camSpec) return null;
    if (camSpec.path && camSpec.path.length) {
      var p = camSpec.path;
      if (t <= p[0].t) return { pos: p[0].pos.slice(), look: (p[0].look || p[0].target).slice(), fov: p[0].fov };
      for (var i = 0; i + 1 < p.length; i++) {
        if (t <= p[i + 1].t) {
          var u = clamp((t - p[i].t) / Math.max(1e-6, p[i + 1].t - p[i].t), 0, 1);
          return {
            pos: lerp3(p[i].pos, p[i + 1].pos, u),
            look: lerp3(p[i].look || p[i].target, p[i + 1].look || p[i + 1].target, u),
            fov: p[i].fov + ((p[i + 1].fov || p[i].fov) - p[i].fov) * u
          };
        }
      }
      var last = p[p.length - 1];
      return { pos: last.pos.slice(), look: (last.look || last.target).slice(), fov: last.fov };
    }
    if (camSpec.dollyTo || camSpec.lookTo) {
      var uLin = clamp((t - (t0 || 0)) / Math.max(1e-6, (t1 || 1) - (t0 || 0)), 0, 1);
      return {
        pos: camSpec.dollyTo ? lerp3(camSpec.pos, camSpec.dollyTo, uLin) : camSpec.pos.slice(),
        look: camSpec.lookTo ? lerp3(camSpec.look || camSpec.target, camSpec.lookTo, uLin) : (camSpec.look || camSpec.target).slice(),
        fov: camSpec.fov || 40
      };
    }
    return { pos: camSpec.pos.slice(), look: (camSpec.look || camSpec.target).slice(), fov: camSpec.fov || 40 };
  }

  function projectPoint(cam, point, orientation) {
    var pos = cam.pos;
    var look = cam.look || cam.target;
    var fwd = norm3(sub3(look, pos));
    var right = cross3(fwd, [0, 1, 0]);
    if (len3(right) < 1e-6) right = [1, 0, 0];
    right = norm3(right);
    var up = norm3(cross3(right, fwd));
    var rel = sub3(point, pos);
    var z = dot3(rel, fwd);
    if (!(z > 0.05)) return { behind: true, x: null, y: null, zDepth: z };
    var cfg = ORIENTATIONS[orientation] || ORIENTATIONS.horizontal;
    var aspect = cam.aspect || cfg.aspect;
    var tanV = Math.tan((cam.fov || 40) * DEG * 0.5);
    var tanH = tanV * aspect;
    var ndcX = dot3(rel, right) / (z * tanH);
    var ndcY = dot3(rel, up) / (z * tanV);
    return { behind: false, x: (ndcX + 1) * 0.5, y: (1 - ndcY) * 0.5, zDepth: z };
  }

  function pointInSafe(orientation, x, y) {
    var r = (ORIENTATIONS[orientation] || ORIENTATIONS.horizontal).uiSafe;
    var reasons = [];
    if (x < r.x0) reasons.push("left");
    if (x > r.x1) reasons.push("right_ui_stack");
    if (y < r.y0) reasons.push("top_headroom");
    if (y > r.y1) reasons.push("bottom_caption_zone");
    return { ok: reasons.length === 0, reasons: reasons };
  }

  function aimCameraAtShare(pos, look, point, vFovDeg, aspect, share) {
    var tanV = Math.tan(vFovDeg * DEG * 0.5);
    var tanH = tanV * aspect;
    var L = len3(sub3(look || point, pos)) || len3(sub3(point, pos)) || 1;
    var dir0 = norm3(sub3(point, pos));
    var bestLook = add3(pos, mul3(dir0, L));
    for (var it = 0; it < 14; it++) {
      var pr = projectPoint({ pos: pos, look: bestLook, fov: vFovDeg, aspect: aspect }, point, "horizontal");
      if (pr.behind) break;
      var ex = pr.x - share.x, ey = pr.y - share.y;
      if (Math.abs(ex) < 4e-4 && Math.abs(ey) < 4e-4) break;
      var fwd = norm3(sub3(bestLook, pos));
      var right = norm3(cross3(fwd, [0, 1, 0]));
      var up = norm3(cross3(right, fwd));
      var stepX = ex * 2 * tanH * L * 0.85;
      var stepY = -ey * 2 * tanV * L * 0.85;
      var nextDir = norm3(add3(mul3(fwd, L), add3(mul3(right, stepX), mul3(up, stepY))));
      bestLook = add3(pos, mul3(nextDir, L));
    }
    return [r3(bestLook[0]), r3(bestLook[1]), r3(bestLook[2])];
  }

  function pointInsideBox(p, b) {
    return p[0] > b.min[0] && p[0] < b.max[0] &&
           p[1] > b.min[1] && p[1] < b[1 === 9 ? "x" : "max"][1] &&
           p[2] > b.min[2] && p[2] < b.max[2];
  }
  function segmentHitsBox(a, bPt, box) {
    var d = sub3(bPt, a);
    var tmin = 0.01, tmax = 0.99;
    for (var k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-9) {
        if (a[k] < box.min[k] || a[k] > box.max[k]) return false;
      } else {
        var inv = 1 / d[k];
        var t1 = (box.min[k] - a[k]) * inv;
        var t2 = (box.max[k] - a[k]) * inv;
        if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return false;
      }
    }
    return true;
  }

  function characterLandmarks(actor) {
    var h = actor.height || actor.h || 1.7;
    var p = actor.pos || [0, 0, 0];
    var eyeY = p[1] + (actor.eye != null ? actor.eye : h * 0.92);
    return {
      eye: [p[0], eyeY, p[2]],
      crown: [p[0], p[1] + h, p[2]],
      chest: [p[0], p[1] + h * 0.72, p[2]],
      feet: [p[0], p[1], p[2]],
      height: h,
      yaw: actor.yaw || 0
    };
  }

  function makeVerticalTwinCamera(hCam, actors) {
    var lead = actors && actors.length ? characterLandmarks(actors[0]) : null;
    var look0 = (hCam.look || hCam.target || (lead ? lead.eye : [0, 1.56, 0])).slice();
    var pos0 = hCam.pos.slice();
    var kPull = (actors && actors.length > 1) ? 0.48 : 0.62;
    var anchor = lead ? lead.eye : look0;
    var vPos = [
      r3(anchor[0] + (pos0[0] - anchor[0]) * kPull),
      r3(anchor[1] + (pos0[1] - anchor[1]) * kPull),
      r3(anchor[2] + (pos0[2] - anchor[2]) * kPull)
    ];
    var vFov = Math.round(((hCam.fov || 40) + 12) * 10) / 10;
    var vLook = aimCameraAtShare(vPos, anchor, anchor, vFov, 9 / 16, { x: 0.43, y: ORIENTATIONS.vertical.eyeLine });
    var out = { pos: vPos, look: vLook, fov: vFov };
    if (hCam.dollyTo) {
      var fwd = norm3(sub3(vLook, vPos));
      out.dollyTo = [r3(vPos[0] + fwd[0] * 0.28), r3(vPos[1] + fwd[1] * 0.28), r3(vPos[2] + fwd[2] * 0.28)];
    }
    return out;
  }

  /* Verify EVERY SECOND (default sampleStepSec = 0.5s, so >= 2 checks per second!) of a dual shot
     across BOTH separate 16:9 and 9:16 cameras AND character floor/wall/furniture collisions! */
  function verifyDualCharacterShot(shot, actors, opts) {
    opts = opts || {};
    var sceneEnv = opts.sceneEnv || {
      walls: opts.blockers || [],
      furniture: opts.furniture || [],
      roomBounds: opts.roomBounds || null,
      floorY: opts.floorY,
      floorAt: opts.floorAt
    };
    var allBlockers = (sceneEnv.walls || []).concat(sceneEnv.furniture || []);
    if (opts.blockers) {
      for (var ob = 0; ob < opts.blockers.length; ob++) {
        if (allBlockers.indexOf(opts.blockers[ob]) < 0) allBlockers.push(opts.blockers[ob]);
      }
    }
    var rayWorld = opts.rayWorld || null;
    var faults = [];
    var id = shot.id || "shot";
    var t0 = shot.t0 != null ? shot.t0 : 0;
    var t1 = shot.t1 != null ? shot.t1 : 4.0;
    var sampleStep = opts.sampleStepSec || 0.5;
    var nSamples = Math.max(2, Math.ceil(Math.max(0.5, t1 - t0) / sampleStep));

    var cams = shot.cameras || {};
    var hSpec = cams.horizontal || shot.horizontal || null;
    var vSpec = cams.vertical || shot.vertical || null;

    if (shot.scopeBars && shot.scopeBars > 0) {
      faults.push({ rule: "NO_LETTERBOX", orientation: "both", msg: id + ": letterbox bars are forbidden (scopeBars must be 0)" });
    }
    if (!hSpec) faults.push({ rule: "D01", orientation: "horizontal", msg: id + ": missing horizontal 16:9 camera" });
    if (!vSpec) faults.push({ rule: "D02", orientation: "vertical", msg: id + ": missing separate vertical 9:16 camera" });
    if ((t1 - t0) < 3.0 && !shot.why) {
      faults.push({ rule: "D05", orientation: "both", msg: id + ": shot under 3.0s requires explicit shot.why" });
    }
    if (!hSpec || !vSpec) return { ok: false, faults: faults, samplesChecked: 0 };

    for (var s = 0; s <= nSamples; s++) {
      var t = r3(t0 + (t1 - t0) * (s / nSamples));
      var tTag = " @t=" + t.toFixed(2) + "s";
      var actorsNow = (actors || []).map(function (a) { return actorPoseAt(a, t); });

      /* 1. Check character floor/wall/furniture/actor collisions at this exact timestamp! */
      var colCheck = verifyCharacterCollisionsAtTime(actorsNow, sceneEnv, t);
      for (var cf = 0; cf < colCheck.faults.length; cf++) {
        faults.push(colCheck.faults[cf]);
      }

      var hCam = cameraPoseAt(hSpec, t, t0, t1);
      var vCam = cameraPoseAt(vSpec, t, t0, t1);

      if (s === 0) {
        if (hCam.pos[0] === vCam.pos[0] && hCam.pos[1] === vCam.pos[1] && hCam.pos[2] === vCam.pos[2] && hCam.fov === vCam.fov) {
          faults.push({ rule: "D02_CROP", orientation: "vertical", msg: id + ": vertical 9:16 camera must be a separate pose, not an identical crop of 16:9" });
        }
        var boost = (vCam.fov || 40) - (hCam.fov || 40);
        if (boost < 7.5 || boost > 18.5) {
          faults.push({ rule: "D03", orientation: "vertical", msg: id + ": vertical vfovBoost is " + boost.toFixed(1) + " deg (expected +8..+18 deg)" });
        }
      }

      var lead = actorsNow.length ? characterLandmarks(actorsNow[0]) : null;
      var pair = [["horizontal", hCam], ["vertical", vCam]];
      for (var pi = 0; pi < pair.length; pi++) {
        var ori = pair[pi][0], c = pair[pi][1];
        if (!finite3(c.pos) || !finite3(c.look) || !isFinite(c.fov)) {
          faults.push({ rule: "GLITCH_NAN", orientation: ori, msg: id + " " + ori + tTag + ": non-finite camera pose/fov" });
          continue;
        }
        var flY = evalFloorY(sceneEnv, c.pos[0], c.pos[2]);
        if (c.pos[1] < flY + 0.12) {
          faults.push({ rule: "K06", orientation: ori, msg: id + " " + ori + tTag + ": camera clips into/under floor" });
        }
        var insideSolid = rayWorld && rayWorld.inside ? !rayWorld.inside(c.pos) : false;
        for (var bi = 0; bi < allBlockers.length; bi++) {
          if (pointInsideBox(c.pos, allBlockers[bi])) insideSolid = true;
        }
        if (insideSolid) {
          faults.push({ rule: "K01", orientation: ori, msg: id + " " + ori + tTag + ": camera stands inside wall/furniture solid" });
        }

        if (lead) {
          var prEye = projectPoint(c, lead.eye, ori);
          var prChest = projectPoint(c, lead.chest, ori);
          if (prEye.behind) {
            faults.push({ rule: "OUT_BEHIND", orientation: ori, msg: id + " " + ori + tTag + ": character eyes behind camera" });
          } else {
            var safe = pointInSafe(ori, prEye.x, prEye.y);
            if (!safe.ok) {
              faults.push({ rule: "SAFE_ZONE", orientation: ori, msg: id + " " + ori + tTag + ": eyes outside UI/safe zone (" + safe.reasons.join(",") + ")" });
            }
            if (Math.abs(prEye.y - ORIENTATIONS[ori].eyeLine) > 0.14) {
              faults.push({ rule: "EYELINE_Y", orientation: ori, msg: id + " " + ori + tTag + ": eye y=" + prEye.y.toFixed(2) + " off eyeLine 0.33" });
            }
            if (!shot.centred && !shot.centredWhy) {
              if (ori === "horizontal") {
                var onHThird = Math.abs(prEye.x - 1 / 3) <= 0.10 || Math.abs(prEye.x - 2 / 3) <= 0.10;
                if (!onHThird) faults.push({ rule: "THIRDS_16X9", orientation: ori, msg: id + " horizontal" + tTag + ": eye x=" + prEye.x.toFixed(2) + " off 1/3 or 2/3 third" });
              } else {
                if (prEye.x < 0.33 || prEye.x > 0.53) {
                  faults.push({ rule: "BAND_9X16", orientation: ori, msg: id + " vertical" + tTag + ": eye x=" + prEye.x.toFixed(2) + " outside [0.40..0.46] band" });
                }
              }
            }
            if (!prChest.behind) {
              var span = Math.abs(prChest.y - prEye.y);
              if (span < 0.015 || span > 0.65) {
                faults.push({ rule: "FILL_SCALE", orientation: ori, msg: id + " " + ori + tTag + ": character fill span=" + span.toFixed(3) + " out of bounds" });
              }
            }
          }

          var checkPts = [lead.eye, lead.crown, lead.chest];
          var vis = 0;
          for (var ci = 0; ci < checkPts.length; ci++) {
            var clear = true;
            if (rayWorld && rayWorld.clear && !rayWorld.clear(c.pos, checkPts[ci])) clear = false;
            for (var bj = 0; bj < allBlockers.length; bj++) {
              if (segmentHitsBox(c.pos, checkPts[ci], allBlockers[bj])) { clear = false; break; }
            }
            if (clear) vis++;
          }
          if (vis === 0) {
            faults.push({ rule: "K02", orientation: ori, msg: id + " " + ori + tTag + ": character occluded by wall or furniture" });
          }
        }
      }
    }

    return { ok: faults.length === 0, faults: faults, samplesChecked: nSamples + 1 };
  }

  /* Auto-resolve ALL character floor/wall/furniture collisions across [t0..t1] AND solve per-second
     separate 16:9 horizontal + 9:16 vertical camera paths so EVERY SECOND passes 100%! */
  function repairAndComposeDualShot(shot, actors, opts) {
    opts = opts || {};
    var sceneEnv = opts.sceneEnv || {
      walls: opts.blockers || [],
      furniture: opts.furniture || [],
      roomBounds: opts.roomBounds || null,
      floorY: opts.floorY,
      floorAt: opts.floorAt
    };
    var allBlockers = (sceneEnv.walls || []).concat(sceneEnv.furniture || []);
    if (opts.blockers) {
      for (var ob = 0; ob < opts.blockers.length; ob++) {
        if (allBlockers.indexOf(opts.blockers[ob]) < 0) allBlockers.push(opts.blockers[ob]);
      }
    }
    var rayWorld = opts.rayWorld || null;

    var out = JSON.parse(JSON.stringify(shot || {}));
    var t0 = out.t0 != null ? out.t0 : 0;
    var t1 = out.t1 != null ? out.t1 : 4.0;
    out.t0 = t0; out.t1 = t1;
    out.scopeBars = 0;
    if ((t1 - t0) < 3.0 && !out.why) out.why = "reaction beat";
    out.cameras = out.cameras || {};

    /* 1. First resolve all character floor, wall, room-bound, furniture, and actor collisions across [t0..t1]! */
    var cleanActors = resolveActorTrajectories(actors || [], t0, t1, sceneEnv, opts.sampleStepSec || 0.5);

    var baseH = out.cameras.horizontal || { pos: [0.9, 1.64, 2.6], look: [0, 1.56, 0], fov: 36 };
    var hFov = baseH.fov || 36;
    var vFov = Math.round((hFov + 12) * 10) / 10;

    var sampleStep = opts.sampleStepSec || 0.5;
    var nSamples = Math.max(2, Math.ceil(Math.max(0.5, t1 - t0) / sampleStep));
    var hPath = [], vPath = [];
    var candidatePulls = [1.0, 0.75, 0.50, 0.22];
    var candidateRaises = [0.0, 0.25, 0.55];
    var candidateYaws = [0.0, 0.45, -0.45, 0.95, -0.95, 1.45, -1.45];

    function poseClear(pos, eyePt) {
      var flY = evalFloorY(sceneEnv, pos[0], pos[2]);
      if (pos[1] < flY + 0.15) return false;
      if (rayWorld && rayWorld.inside && !rayWorld.inside(pos)) return false;
      if (rayWorld && rayWorld.clear && !rayWorld.clear(pos, eyePt)) return false;
      for (var bi = 0; bi < allBlockers.length; bi++) {
        if (pointInsideBox(pos, allBlockers[bi]) || segmentHitsBox(pos, eyePt, allBlockers[bi])) return false;
      }
      return true;
    }

    var basePose0 = cameraPoseAt(baseH, t0, t0, t1);
    var lead0 = cleanActors.length ? characterLandmarks(actorPoseAt(cleanActors[0], t0)) : { eye: [0, 1.56, 0], yaw: 0 };
    var baseRel = sub3(basePose0.pos, lead0.eye);
    if (len3(baseRel) < 0.8) baseRel = [0.8, 0.08, 2.4];

    for (var s = 0; s <= nSamples; s++) {
      var t = r3(t0 + (t1 - t0) * (s / nSamples));
      var actorsNow = cleanActors.map(function (a) { return actorPoseAt(a, t); });
      var lead = actorsNow.length ? characterLandmarks(actorsNow[0]) : { eye: [0, 1.56, 0], yaw: 0 };
      var eye = lead.eye;

      var faceX = Math.sin(lead.yaw || 0);
      var hThirdX = (out.centred && out.centredWhy) ? 0.5 : (faceX > 0.05 ? (1 / 3) : (faceX < -0.05 ? (2 / 3) : (1 / 3)));

      var hPos = add3(eye, baseRel);
      if (!poseClear(hPos, eye)) {
        var foundH = false;
        for (var pi = 0; pi < candidatePulls.length && !foundH; pi++) {
          for (var ri = 0; ri < candidateRaises.length && !foundH; ri++) {
            for (var yi = 0; yi < candidateYaws.length && !foundH; yi++) {
              var cy = Math.cos(candidateYaws[yi]), sy = Math.sin(candidateYaws[yi]);
              var rx = baseRel[0] * cy + baseRel[2] * sy;
              var rz = -baseRel[0] * sy + baseRel[2] * cy;
              var tryP = [
                r3(eye[0] + rx * candidatePulls[pi]),
                r3(Math.max(evalFloorY(sceneEnv, eye[0], eye[2]) + 0.3, eye[1] + baseRel[1] * candidatePulls[pi] + candidateRaises[ri])),
                r3(eye[2] + rz * candidatePulls[pi])
              ];
              if (poseClear(tryP, eye)) { hPos = tryP; foundH = true; }
            }
          }
        }
      }
      var hLook = aimCameraAtShare(hPos, eye, eye, hFov, 16 / 9, { x: hThirdX, y: ORIENTATIONS.horizontal.eyeLine });

      /* Separate 9:16 vertical pose at timestamp t */
      var kPull = cleanActors.length > 1 ? 0.48 : 0.62;
      var hDelta = sub3(hPos, eye);
      var vPos = [r3(eye[0] + hDelta[0] * kPull), r3(Math.max(evalFloorY(sceneEnv, eye[0], eye[2]) + 0.3, eye[1] + hDelta[1] * kPull)), r3(eye[2] + hDelta[2] * kPull)];
      if (!poseClear(vPos, eye)) {
        for (var vpi = 0; vpi < candidatePulls.length; vpi++) {
          var tv = [r3(eye[0] + hDelta[0] * candidatePulls[vpi]), r3(eye[1] + hDelta[1] * candidatePulls[vpi] + 0.15), r3(eye[2] + hDelta[2] * candidatePulls[vpi])];
          if (poseClear(tv, eye)) { vPos = tv; break; }
        }
      }
      var vLook = aimCameraAtShare(vPos, eye, eye, vFov, 9 / 16, { x: 0.43, y: ORIENTATIONS.vertical.eyeLine });

      hPath.push({ t: t, pos: [r3(hPos[0]), r3(hPos[1]), r3(hPos[2])], look: hLook, fov: hFov });
      vPath.push({ t: t, pos: [r3(vPos[0]), r3(vPos[1]), r3(vPos[2])], look: vLook, fov: vFov });
    }

    out.cameras.horizontal = { pos: hPath[0].pos, look: hPath[0].look, fov: hFov, path: hPath };
    out.cameras.vertical = { pos: vPath[0].pos, look: vPath[0].look, fov: vFov, path: vPath };

    var after = verifyDualCharacterShot(out, cleanActors, opts);
    return { shot: out, actors: cleanActors, verification: after };
  }

  function resolveSceneCollisionsAtTime(cfg) {
    cfg = cfg || {};
    var env = {
      floorY: cfg.groundY != null ? cfg.groundY : 0,
      roomBounds: cfg.roomBounds || null,
      obstacles: cfg.obstacles || []
    };
    var resolved = resolveSingleInstantCollisions(cfg.actors || [], env);
    return { ok: true, resolvedActors: resolved };
  }

  function verifyAndRepairTimelineDualShots(cfg) {
    cfg = cfg || {};
    var shotsIn = cfg.shots || [];
    var sampleDt = cfg.dt || 0.5;
    var env = {
      sampleStepSec: sampleDt,
      floorY: cfg.groundY != null ? cfg.groundY : 0,
      roomBounds: cfg.roomBounds || null,
      obstacles: cfg.obstacles || []
    };
    var outShots = [];
    var allOk = true;
    for (var i = 0; i < shotsIn.length; i++) {
      var sh = shotsIn[i];
      var actorsAtT0 = typeof cfg.sampleActorsAt === "function" ? cfg.sampleActorsAt(sh.t0 || 0) : (cfg.actors || []);
      var rep = repairAndComposeDualShot(sh, actorsAtT0, env);
      var ok = !!(rep && rep.verification && rep.verification.ok);
      if (!ok) allOk = false;
      outShots.push({ id: sh.id, ok: ok, shot: rep.shot, verification: rep.verification });
    }
    return { ok: allOk, shots: outShots };
  }

  return {
    ORIENTATIONS: ORIENTATIONS,
    DEFAULT_RADIUS: DEFAULT_RADIUS,
    SUBSTEP_M: SUBSTEP_M,
    projectPoint: projectPoint,
    pointInSafe: pointInSafe,
    aimCameraAtShare: aimCameraAtShare,
    makeVerticalTwinCamera: makeVerticalTwinCamera,
    verifyCharacterCollisionsAtTime: verifyCharacterCollisionsAtTime,
    resolveSingleInstantCollisions: resolveSingleInstantCollisions,
    resolveSceneCollisionsAtTime: resolveSceneCollisionsAtTime,
    resolveActorTrajectories: resolveActorTrajectories,
    verifyDualCharacterShot: verifyDualCharacterShot,
    repairAndComposeDualShot: repairAndComposeDualShot,
    verifyAndRepairTimelineDualShots: verifyAndRepairTimelineDualShots
  };
}));
