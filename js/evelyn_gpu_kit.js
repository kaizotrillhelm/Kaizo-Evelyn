/* evelyn_gpu_kit.js - Tutor-scale GPU kit lesson: CPU spatial hash, three steering rules,
   and a map from TypeGPU Kit module names onto CalderaWorld parts that already exist.
   Written fresh from the TypeGPU Kit module list (Software Mansion). No TypeGPU import,
   no second WebGPU renderer. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  /* Which Caldera / Evelyn surface already covers each kit module name. A missing
     world-renderer piece is listed as gap; a tutor-scale piece is implemented here. */
  var CALDERA_MAP = {
    grid: { where: "this module (SpatialHash)", status: "tutor" },
    table: { where: "this module (BirdTable)", status: "tutor" },
    lighting: { where: "CalderaWorld lightkit / ovalook", status: "caldera" },
    bloom: { where: "CalderaWorld drawpipe / fx_pass", status: "caldera" },
    particles: { where: "CalderaWorld weatherfx / abilityfx", status: "caldera" },
    trails: { where: "CalderaWorld brush trails (fx_pass)", status: "caldera" },
    ocean: { where: "CalderaWorld waterfx (FFT)", status: "caldera" },
    dof: { where: "CalderaWorld look stack", status: "caldera" },
    taa: { where: "opt-in WebGPU/TSL tone path", status: "caldera" },
    fxaa: { where: "opt-in WebGPU/TSL", status: "caldera" },
    shadow: { where: "CalderaWorld lightkit", status: "caldera" },
    meshPool: { where: "CalderaWorld mesh pool / cvox", status: "caldera" },
    impostors: { where: "gap: world impostors", status: "gap" },
    poses: { where: "stagekit / ida_rig", status: "caldera" },
    cameras: { where: "episode_show / orientation", status: "caldera" },
    passes: { where: "drawpipe / ovalook composite", status: "caldera" },
    profiler: { where: "evelyn_cpu_probe / bud overlay", status: "tutor" },
    sorter: { where: "gap: GPU radix sort", status: "gap" },
    text: { where: "wordflow captions", status: "caldera" },
    gltf: { where: "mt/glb_parse", status: "caldera" }
  };

  function mapModule(name) {
    var key = String(name || "").toLowerCase();
    return CALDERA_MAP[key] || { where: "unknown", status: "gap" };
  }

  function listCoverage() {
    var out = [], k;
    for (k in CALDERA_MAP) {
      if (Object.prototype.hasOwnProperty.call(CALDERA_MAP, k)) {
        out.push({ module: k, where: CALDERA_MAP[k].where, status: CALDERA_MAP[k].status });
      }
    }
    return out;
  }

  /* ---------- spatial hash ---------- */
  function SpatialHash(opts) {
    opts = opts || {};
    this.cell = opts.cell > 0 ? opts.cell : 1.4;
    this.cells = Object.create(null);
  }

  SpatialHash.prototype._key = function (x, z) {
    var c = this.cell;
    return ((Math.floor(x / c) | 0) + "," + (Math.floor(z / c) | 0));
  };

  SpatialHash.prototype.clear = function () {
    this.cells = Object.create(null);
  };

  SpatialHash.prototype.insert = function (id, x, y, z) {
    var k = this._key(x, z);
    if (!this.cells[k]) this.cells[k] = [];
    this.cells[k].push({ id: id, x: x, y: y || 0, z: z });
  };

  SpatialHash.prototype.neighbours = function (x, z, sight) {
    var c = this.cell, r = sight > 0 ? sight : c, out = [], ix, iz, dx, dz, k, list, i, p, d2, lim;
    lim = Math.ceil(r / c);
    ix = Math.floor(x / c) | 0;
    iz = Math.floor(z / c) | 0;
    for (dx = -lim; dx <= lim; dx++) {
      for (dz = -lim; dz <= lim; dz++) {
        k = (ix + dx) + "," + (iz + dz);
        list = this.cells[k];
        if (!list) continue;
        for (i = 0; i < list.length; i++) {
          p = list[i];
          d2 = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
          if (d2 <= r * r) out.push(p);
        }
      }
    }
    return out;
  };

  /* ---------- bird table + steering ---------- */
  function BirdTable(capacity) {
    this.capacity = capacity || 448;
    this.count = 0;
    this.x = new Float32Array(this.capacity);
    this.y = new Float32Array(this.capacity);
    this.z = new Float32Array(this.capacity);
    this.vx = new Float32Array(this.capacity);
    this.vy = new Float32Array(this.capacity);
    this.vz = new Float32Array(this.capacity);
  }

  BirdTable.prototype.add = function (b) {
    var i = this.count;
    if (i >= this.capacity) return -1;
    b = b || {};
    this.x[i] = b.x || 0; this.y[i] = b.y || 0; this.z[i] = b.z || 0;
    this.vx[i] = b.vx || 0; this.vy[i] = b.vy || 0; this.vz[i] = b.vz || 0;
    this.count = i + 1;
    return i;
  };

  function nearStats(me, near) {
    var n = near.length, i, awayX = 0, awayZ = 0, cx = 0, cz = 0, hx = 0, hz = 0, mates = 0, d, w;
    for (i = 0; i < n; i++) {
      if (near[i].id === me.id) continue;
      mates++;
      cx += near[i].x; cz += near[i].z;
      hx += near[i].vx || 0; hz += near[i].vz || 0;
      d = Math.sqrt((near[i].x - me.x) * (near[i].x - me.x) + (near[i].z - me.z) * (near[i].z - me.z)) || 1e-3;
      w = 1 / d;
      awayX += (me.x - near[i].x) * w;
      awayZ += (me.z - near[i].z) * w;
    }
    if (mates > 0) { cx /= mates; cz /= mates; hx /= mates; hz /= mates; }
    else { cx = me.x; cz = me.z; }
    return {
      mates: mates,
      centre: { x: cx - me.x, z: cz - me.z },
      heading: { x: hx - me.vx, z: hz - me.vz },
      away: { x: awayX, z: awayZ }
    };
  }

  /* Separate from nearby birds, align, move toward the flock. */
  function flock(me, near) {
    var s = nearStats(me, near);
    return {
      fx: s.away.x * 1.1 + s.heading.x + s.centre.x,
      fz: s.away.z * 1.1 + s.heading.z + s.centre.z
    };
  }

  /* Follow a ring and avoid nearby birds. */
  function orbit(me, near) {
    var s = nearStats(me, near);
    var outX = me.x, outZ = me.z, from = Math.max(Math.sqrt(outX * outX + outZ * outZ), 1e-3);
    var aroundX = -outZ / from, aroundZ = outX / from;
    var back = ((4.0 - from) * 3);
    return {
      fx: (aroundX * 4 - me.vx) * 2 + (outX / from) * back + s.away.x,
      fz: (aroundZ * 4 - me.vz) * 2 + (outZ / from) * back + s.away.z
    };
  }

  /* Slow near neighbours and move toward them. */
  function huddle(me, near) {
    var s = nearStats(me, near);
    var crowded = Math.max(0, Math.min(1, s.mates / 6));
    var wanted = 4 * (1 - crowded);
    return {
      fx: (wanted - me.vx) * 2 + s.centre.x * (crowded * 3) + s.away.x * 0.6,
      fz: (wanted - me.vz) * 2 + s.centre.z * (crowded * 3) + s.away.z * 0.6
    };
  }

  var RULES = { flock: flock, orbit: orbit, huddle: huddle };

  function stepSteering(birds, ruleName, sight) {
    var rule = RULES[ruleName] || flock;
    var hash = new SpatialHash({ cell: sight || 1.4 });
    var i, me, near, f, forces = [];
    for (i = 0; i < birds.count; i++) {
      hash.insert(i, birds.x[i], birds.y[i], birds.z[i]);
    }
    for (i = 0; i < birds.count; i++) {
      me = {
        id: i, x: birds.x[i], y: birds.y[i], z: birds.z[i],
        vx: birds.vx[i], vy: birds.vy[i], vz: birds.vz[i]
      };
      near = hash.neighbours(me.x, me.z, sight || 1.4).map(function (p) {
        return {
          id: p.id, x: p.x, y: p.y, z: p.z,
          vx: birds.vx[p.id], vz: birds.vz[p.id]
        };
      });
      f = rule(me, near);
      forces.push(f);
    }
    for (i = 0; i < birds.count; i++) {
      birds.vx[i] += forces[i].fx * 0.05;
      birds.vz[i] += forces[i].fz * 0.05;
      birds.x[i] += birds.vx[i] * 0.05;
      birds.z[i] += birds.vz[i] * 0.05;
    }
    return forces;
  }

  var API = {
    CALDERA_MAP: CALDERA_MAP,
    mapModule: mapModule,
    listCoverage: listCoverage,
    SpatialHash: SpatialHash,
    BirdTable: BirdTable,
    RULES: RULES,
    flock: flock,
    orbit: orbit,
    huddle: huddle,
    stepSteering: stepSteering
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynGpuKit = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
