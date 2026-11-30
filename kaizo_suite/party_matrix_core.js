/*
 * party_matrix_core.js — Kaizo Evelyn Auto-Optimal Multi-Model Matrix,
 * Presets, Live Auto-Tuner, COW KV, PLK1 Q15 Bridge, KTN SHA-256 & Bank/Burst Scheduler.
 * Zero external dependencies. Zero third-party brand names.
 */
(function (root) {
  'use strict';

  var IS_NODE = (typeof module !== 'undefined' && module.exports && typeof require === 'function');
  var fs = IS_NODE ? require('fs') : null;
  var os = IS_NODE ? require('os') : null;
  var Q15_ONE = 32768;

  function clampI32(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  /* Fix Landmine #3: 53-bit overflow-proof exact Q15 multiply via 16-bit Math.imul split */
  function q15Mul(a, b) {
    var a0 = a | 0, b0 = b | 0;
    var aLo = a0 & 0xFFFF, aHi = a0 >> 16;
    var bLo = b0 & 0xFFFF, bHi = b0 >> 16;
    var lo = aLo * bLo;
    var mid = Math.imul(aHi, bLo) + Math.imul(aLo, bHi) + Math.floor(lo / 65536);
    var hi = Math.imul(aHi, bHi) + (mid >> 16);
    var remMid = mid & 0xFFFF;
    return ((hi << 17) | (remMid << 1) | ((lo & 0xFFFF) >>> 15)) | 0;
  }
  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function popcnt32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }
  function makeRng(seed) {
    var s = (seed >>> 0) || 0x9E3779B9;
    return function () { s ^= (s << 13) >>> 0; s ^= (s >>> 17) >>> 0; s ^= (s << 5) >>> 0; return s >>> 0; };
  }

  /* FIPS 180-4 SHA-256 */
  var SHA256_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);

  function sha256Hex(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 128) bytes.push(c);
      else if (c < 2048) bytes.push(192 | (c >> 6), 128 | (c & 63));
      else bytes.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
    }
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    for (var b = 7; b >= 0; b--) bytes.push(b < 4 ? ((bitLen >>> (b * 8)) & 0xFF) : 0);
    var h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    var w = new Uint32Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = ((bytes[off+t*4]<<24)|(bytes[off+t*4+1]<<16)|(bytes[off+t*4+2]<<8)|bytes[off+t*4+3]) >>> 0;
      for (var t2 = 16; t2 < 64; t2++) {
        var s0 = ((w[t2-15]>>>7)|(w[t2-15]<<25))^((w[t2-15]>>>18)|(w[t2-15]<<14))^(w[t2-15]>>>3);
        var s1 = ((w[t2-2]>>>17)|(w[t2-2]<<15))^((w[t2-2]>>>19)|(w[t2-2]<<13))^(w[t2-2]>>>10);
        w[t2] = (w[t2-16] + s0 + w[t2-7] + s1) >>> 0;
      }
      var a=h[0],bb=h[1],cc=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
      for (var j = 0; j < 64; j++) {
        var S1 = ((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (hh + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
        var S0 = ((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));
        var maj = (a & bb) ^ (a & cc) ^ (bb & cc);
        var t2v = (S0 + maj) >>> 0;
        hh=g; g=f; f=e; e=(d+t1)>>>0; d=cc; cc=bb; bb=a; a=(t1+t2v)>>>0;
      }
      h[0]=(h[0]+a)>>>0; h[1]=(h[1]+bb)>>>0; h[2]=(h[2]+cc)>>>0; h[3]=(h[3]+d)>>>0;
      h[4]=(h[4]+e)>>>0; h[5]=(h[5]+f)>>>0; h[6]=(h[6]+g)>>>0; h[7]=(h[7]+hh)>>>0;
    }
    var out = '';
    for (var k = 0; k < 8; k++) out += ('00000000' + h[k].toString(16)).slice(-8);
    return out;
  }

  function KtnBlackboard() {
    this.records = [];
    this.index = {};
    this.chainHead = '0000000000000000000000000000000000000000000000000000000000000000';
  }
  KtnBlackboard.prototype.append = function (key, valFixed, unit, srcModel, riskTier) {
    var rec = {
      seq: this.records.length + 1, key: String(key), valFixed: valFixed | 0,
      unit: String(unit || ''), srcModel: String(srcModel || 'es5_alu'),
      riskTier: riskTier | 0, prevHash: this.chainHead, ts: Date.now()
    };
    rec.hash = sha256Hex(rec.prevHash + '|' + rec.key + '|' + rec.valFixed + '|' + rec.unit + '|' + rec.srcModel + '|' + rec.riskTier);
    this.chainHead = rec.hash;
    this.records.push(rec);
    this.index[rec.key] = rec;
    return rec;
  };
  KtnBlackboard.prototype.query = function (key) { return this.index[key] || null; };
  KtnBlackboard.prototype.authorityGate = function (key, userConfirmedHash) {
    var rec = this.query(key);
    if (!rec) return { allowed: false, reason: 'MATHEMATICAL_ABSTENTION_NO_SUPPORT', hash: null };
    if (rec.riskTier >= 2 && userConfirmedHash !== rec.hash) {
      return { allowed: false, reason: 'TIER2_HOLD_TO_CONFIRM_REQUIRED', hash: rec.hash, record: rec };
    }
    return { allowed: true, reason: 'VERIFIED', hash: rec.hash, record: rec };
  };

  function CowKvPager(maxPages) {
    this.pages = [];
    for (var i = 0; i < (maxPages || 64); i++) this.pages.push({ ref: 0, used: 0, data: new Int16Array(64) });
  }
  CowKvPager.prototype.alloc = function () {
    for (var i = 0; i < this.pages.length; i++) if (this.pages[i].ref === 0) { this.pages[i].ref = 1; this.pages[i].used = 0; return i; }
    return -1;
  };
  CowKvPager.prototype.fork = function (handle) {
    var dst = { pageIds: handle.pageIds.slice() };
    for (var i = 0; i < dst.pageIds.length; i++) this.pages[dst.pageIds[i]].ref++;
    return dst;
  };

  function Plk1Bridge(dimSrc, dimDst, seed) {
    this.dimSrc = dimSrc; this.dimDst = dimDst;
    this.Q = new Int32Array(dimSrc * dimDst);
    var rng = makeRng(seed || 0x13579BDF), s = (Q15_ONE / 16) | 0;
    for (var i = 0; i < this.Q.length; i++) this.Q[i] = (rng() & 1) ? s : -s;
  }
  Plk1Bridge.prototype.projectQ15 = function (srcVec, dstVec) {
    var out = dstVec || new Int32Array(this.dimDst);
    for (var o = 0; o < this.dimDst; o++) {
      var acc = 0, base = o * this.dimSrc;
      for (var i = 0; i < this.dimSrc; i++) acc += this.Q[base + i] * srcVec[i];
      out[o] = Math.floor(acc / 32768) | 0;
    }
    return out;
  };

  function WeightBank(name, sizeMb, dim, seed) {
    this.name = name; this.sizeMb = sizeMb; this.dim = (dim + 31) & ~31;
    this.wordsPerRow = this.dim >> 5;
    this.posMask = new Uint32Array(this.dim * this.wordsPerRow);
    this.negMask = new Uint32Array(this.dim * this.wordsPerRow);
    var rng = makeRng(seed || 0xCAFEBABE);
    for (var r = 0; r < this.dim; r++) {
      for (var w = 0; w < this.wordsPerRow; w++) {
        var pm = 0, nm = 0;
        for (var b = 0; b < 32; b++) { var v = rng() % 3; if (v === 1) pm |= (1 << b); else if (v === 2) nm |= (1 << b); }
        this.posMask[r * this.wordsPerRow + w] = pm >>> 0;
        this.negMask[r * this.wordsPerRow + w] = nm >>> 0;
      }
    }
  }

  function TlraCartridge(name, dim, rank, loops, seed) {
    this.name = name; this.dim = dim; this.rank = rank || 8; this.loops = loops || 2; this.gammaQ15 = 24576;
    this.A = new Int32Array(this.rank * dim); this.B = new Int32Array(dim * this.rank);
    var rng = makeRng(seed || 777);
    for (var i = 0; i < this.A.length; i++) this.A[i] = (rng() % 513) - 256;
    for (var j = 0; j < this.B.length; j++) this.B[j] = (rng() % 513) - 256;
  }

  function roy3BatchedMoltStep(wb, states, carts, maxLoops) {
    var B = states.length, D = wb.dim, W = wb.wordsPerRow;
    var actPos = [], actNeg = [], tmp = [], mid = [];
    for (var b = 0; b < B; b++) { actPos.push(new Uint32Array(W)); actNeg.push(new Uint32Array(W)); tmp.push(new Int32Array(D)); mid.push(new Int32Array(32)); }
    for (var lp = 0; lp < maxLoops; lp++) {
      for (var b1 = 0; b1 < B; b1++) {
        actPos[b1].fill(0); actNeg[b1].fill(0);
        var st = states[b1];
        for (var i = 0; i < D; i++) {
          if (st[i] > 256) actPos[b1][i >> 5] |= (1 << (i & 31));
          else if (st[i] < -256) actNeg[b1][i >> 5] |= (1 << (i & 31));
        }
        var c = carts[b1];
        if (c) {
          for (var r = 0; r < c.rank; r++) {
            var aAcc = 0, aBase = r * D;
            for (var k = 0; k < D; k++) aAcc += c.A[aBase + k] * st[k];
            mid[b1][r] = Math.floor(aAcc / 32768) | 0;
          }
        }
      }
      for (var row = 0; row < D; row++) {
        var rBase = row * W;
        for (var b2 = 0; b2 < B; b2++) {
          var dot = 0, ap = actPos[b2], an = actNeg[b2];
          for (var w = 0; w < W; w++) {
            var pm = wb.posMask[rBase + w], nm = wb.negMask[rBase + w];
            dot += popcnt32(pm & ap[w]) + popcnt32(nm & an[w]) - popcnt32(pm & an[w]) - popcnt32(nm & ap[w]);
          }
          var y = dot * 512, c2 = carts[b2];
          if (c2) {
            var lAcc = 0, bBase = row * c2.rank;
            for (var r2 = 0; r2 < c2.rank; r2++) lAcc += c2.B[bBase + r2] * mid[b2][r2];
            y += Math.floor(lAcc / 32768) | 0;
          }
          tmp[b2][row] = clampI32(y, -Q15_ONE * 4, Q15_ONE * 4);
        }
      }
      for (var b3 = 0; b3 < B; b3++) {
        if (carts[b3] && lp >= carts[b3].loops) continue;
        var g = carts[b3] ? carts[b3].gammaQ15 : 24576, ig = Q15_ONE - g;
        for (var d = 0; d < D; d++) states[b3][d] = q15Mul(ig, states[b3][d]) + q15Mul(g, tmp[b3][d]);
      }
    }
    return states;
  }

  function probeHardware() {
    var cores = 4, ramMb = 4096, hasWebGPU = false, gpus = 0, vramMb = 0;
    if (IS_NODE && os) {
      cores = os.cpus().length || 4;
      ramMb = Math.floor(os.totalmem() / (1024 * 1024));
      if (process.env.EVELYN_GPUS) gpus = parseInt(process.env.EVELYN_GPUS, 10) || 0;
      if (process.env.EVELYN_VRAM_MB) vramMb = parseInt(process.env.EVELYN_VRAM_MB, 10) || 0;
    } else if (typeof navigator !== 'undefined') {
      cores = navigator.hardwareConcurrency || 4;
      ramMb = (navigator.deviceMemory || 4) * 1024;
      hasWebGPU = !!navigator.gpu;
      if (hasWebGPU) { gpus = 1; vramMb = 4096; }
    }
    return { cores: cores, ramMb: ramMb, gpus: gpus, vramMb: vramMb, hasWebGPU: hasWebGPU };
  }

  var BUILTIN_PRESETS = {
    ultra_lite_2gb_60m: {
      name: 'ultra_lite_2gb_60m',
      label: 'Ultra-Lite 2GB Handset (1x 60m Turn-Based)',
      cpuDdrPolicy: 'turn_based_single_slot', maxRamMb: 120,
      banks: { evelyn_60: { sizeMb: 63, device: 'cpu', pin: true } },
      instances: [{ id: 'lifeline_main', bank: 'evelyn_60', count: 1, tlra: 'lifeline_safety', loops: 1, kvMb: 4, batchGroup: 'cpu_0' }],
      routes: { 'creative.paint':['lifeline_main','es5:hier_paint'], 'code.edge':['lifeline_main','es5:wgsl_alu'], 'exact.verify':['lifeline_main','es5:ktn_alu'], 'tool.speech':['lifeline_main','es5:schema'] }
    },
    budget_4gb_60m_swarm4: {
      name: 'budget_4gb_60m_swarm4',
      label: 'Budget 4GB Laptop — 1x 60m Shared-Weight Swarm (B=4 in ~95MB)',
      cpuDdrPolicy: 'batch_same_base_timeslice_different', maxRamMb: 256,
      banks: { kaizo_60: { sizeMb: 63, device: 'cpu', pin: true } },
      instances: [
        { id: 'creator_a', bank: 'kaizo_60', count: 2, tlra: 'code_paint',    loops: 2, kvMb: 4, batchGroup: 'cpu_kaizo' },
        { id: 'critic_b',  bank: 'kaizo_60', count: 1, tlra: 'edge_critic',   loops: 2, kvMb: 4, batchGroup: 'cpu_kaizo' },
        { id: 'ui_router', bank: 'kaizo_60', count: 1, tlra: 'tool_ui_route', loops: 1, kvMb: 2, batchGroup: 'cpu_kaizo' }
      ],
      routes: { 'creative.paint':['creator_a','es5:hier_paint'], 'code.edge':['critic_b','creator_a','es5:wgsl_alu'], 'exact.verify':['critic_b','es5:ktn_alu'], 'tool.speech':['ui_router','es5:schema'] }
    },
    browser_studio_120m: {
      name: 'browser_studio_120m',
      label: 'Zero-Server Browser Studio (120m + 60m Scout)',
      cpuDdrPolicy: 'batch_same_base_timeslice_different', maxRamMb: 512,
      banks: { kaizo_120: { sizeMb: 124, device: 'webgpu', pin: true }, phillips_60: { sizeMb: 63, device: 'cpu', pin: true } },
      instances: [
        { id: 'studio_lead', bank: 'kaizo_120',   count: 2, tlra: 'scene_pbr',       loops: 3, kvMb: 8, batchGroup: 'gpu_kaizo' },
        { id: 'edge_scout',  bank: 'phillips_60', count: 2, tlra: 'tool_edge_critic',loops: 2, kvMb: 4, batchGroup: 'cpu_code' }
      ],
      routes: { 'creative.paint':['studio_lead','edge_scout','es5:hier_paint'], 'code.edge':['edge_scout','studio_lead','es5:wgsl_alu'], 'exact.verify':['edge_scout','es5:ktn_alu'], 'tool.speech':['edge_scout','es5:schema'] }
    },
    office_15seat_shared: {
      name: 'office_15seat_shared',
      label: '15-Seat Local Office Box (~280MB Shared Weights)',
      cpuDdrPolicy: 'batch_same_base_timeslice_different', maxRamMb: 512,
      banks: { candor_120: { sizeMb: 124, device: 'cpu', pin: true }, phillips_60: { sizeMb: 63, device: 'cpu', pin: true } },
      instances: [
        { id: 'staff_cfo',   bank: 'candor_120',  count: 10, tlra: 'biz_cfo_ktn', loops: 2, kvMb: 4, batchGroup: 'cpu_biz' },
        { id: 'staff_tools', bank: 'phillips_60', count: 5,  tlra: 'api_ops',     loops: 1, kvMb: 3, batchGroup: 'cpu_ops' }
      ],
      routes: { 'creative.paint':['staff_tools','es5:hier_paint'], 'code.edge':['staff_tools','es5:wgsl_alu'], 'exact.verify':['staff_cfo','es5:ktn_alu'], 'tool.speech':['staff_tools','es5:schema'] }
    },
    dual_gpu_burst4: {
      name: 'dual_gpu_burst4',
      label: 'Dual-GPU + Multi-Core Workstation (24GB + 16GB BURST x4)',
      cpuDdrPolicy: 'tri_silicon_parallel', maxRamMb: 16384,
      banks: {
        kaizo_245:   { sizeMb: 247, device: 'gpu:0', pin: true },
        kaizo_120:   { sizeMb: 124, device: 'gpu:1', pin: true },
        candor_120:  { sizeMb: 124, device: 'gpu:1', pin: true },
        phillips_60: { sizeMb: 63,  device: 'cpu',   pin: true },
        evelyn_60:   { sizeMb: 63,  device: 'cpu',   pin: true }
      },
      instances: [
        { id: 'director_245', bank: 'kaizo_245',   count: 2, tlra: 'cinema_pbr_24fps', loops: 3, kvMb: 16, batchGroup: 'gpu0_main' },
        { id: 'cel_swarm',    bank: 'kaizo_120',   count: 4, tlra: 'cel_paint',        loops: 3, kvMb: 8,  batchGroup: 'gpu1_art' },
        { id: 'stem_auditor', bank: 'candor_120',  count: 2, tlra: 'stem_ktn_verify',  loops: 3, kvMb: 8,  batchGroup: 'gpu1_stem' },
        { id: 'voice_tool',   bank: 'phillips_60', count: 2, tlra: 'tool_speech_route',loops: 1, kvMb: 4,  batchGroup: 'cpu_scout' },
        { id: 'safety_guard', bank: 'evelyn_60',   count: 1, tlra: 'lifeline_safety',  loops: 2, kvMb: 4,  batchGroup: 'cpu_guard' }
      ],
      routes: { 'creative.paint':['director_245','cel_swarm','es5:hier_paint'], 'code.edge':['voice_tool','director_245','es5:wgsl_alu'], 'exact.verify':['stem_auditor','safety_guard','es5:ktn_alu'], 'tool.speech':['voice_tool','es5:schema'] }
    }
  };

  function PresetStore(filePath) {
    this.filePath = filePath || 'kaizo_matrix_presets.json';
    this.custom = this._load();
  }
  PresetStore.prototype._load = function () {
    try {
      if (IS_NODE && fs && fs.existsSync(this.filePath)) return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!IS_NODE && typeof localStorage !== 'undefined') {
        var raw = localStorage.getItem('kaizo_matrix_presets_v2');
        return raw ? JSON.parse(raw) : {};
      }
    } catch (e) {}
    return {};
  };
  PresetStore.prototype._persist = function () {
    try {
      var json = JSON.stringify(this.custom, null, 2);
      if (IS_NODE && fs) fs.writeFileSync(this.filePath, json, 'utf8');
      else if (!IS_NODE && typeof localStorage !== 'undefined') localStorage.setItem('kaizo_matrix_presets_v2', json);
    } catch (e) {}
  };
  PresetStore.prototype.list = function () {
    var out = {};
    for (var k in BUILTIN_PRESETS) if (BUILTIN_PRESETS.hasOwnProperty(k)) out[k] = BUILTIN_PRESETS[k];
    for (var c in this.custom) if (this.custom.hasOwnProperty(c)) out[c] = this.custom[c];
    return out;
  };
  PresetStore.prototype.get = function (name) { return this.custom[name] || BUILTIN_PRESETS[name] || null; };
  PresetStore.prototype.save = function (name, cfg) {
    var copy = JSON.parse(JSON.stringify(cfg));
    copy.name = name; copy.savedAt = new Date().toISOString();
    this.custom[name] = copy; this._persist(); return copy;
  };
  PresetStore.prototype.remove = function (name) {
    if (this.custom[name]) { delete this.custom[name]; this._persist(); return true; }
    return false;
  };

  function PartyMatrix(presetOrCfg) {
    this.hw = probeHardware();
    this.store = new PresetStore();
    this.ktn = new KtnBlackboard();
    this.pager = new CowKvPager(64);
    this.banks = {}; this.carts = {}; this.bridges = {};
    this.reservePts = 0; /* Banked tactical reserve points (0..3) */
    this.config = null;
    if (!presetOrCfg || presetOrCfg === 'auto_optimal') this.loadPreset(this.selectBestDefaultPreset());
    else if (typeof presetOrCfg === 'string') this.loadPreset(presetOrCfg);
    else this.applyConfig(presetOrCfg);
  }
  PartyMatrix.prototype.selectBestDefaultPreset = function () {
    var hw = this.hw;
    if (hw.gpus >= 2 && hw.vramMb >= 32000) return 'dual_gpu_burst4';
    if (hw.hasWebGPU || (hw.gpus >= 1 && hw.vramMb >= 4000)) return 'browser_studio_120m';
    if (hw.ramMb >= 3000) return 'budget_4gb_60m_swarm4';
    return 'ultra_lite_2gb_60m';
  };
  PartyMatrix.prototype.loadPreset = function (name) {
    var cfg = this.store.get(name) || BUILTIN_PRESETS[this.selectBestDefaultPreset()];
    return this.applyConfig(cfg);
  };
  PartyMatrix.prototype.estimateRamMb = function (cfg) {
    var total = 0;
    for (var bk in cfg.banks) if (cfg.banks.hasOwnProperty(bk)) total += cfg.banks[bk].sizeMb;
    for (var i = 0; i < cfg.instances.length; i++) total += (cfg.instances[i].count || 1) * (cfg.instances[i].kvMb || 4);
    return total;
  };
  PartyMatrix.prototype.applyConfig = function (cfg) {
    var safe = JSON.parse(JSON.stringify(cfg));
    if (this.estimateRamMb(safe) > this.hw.ramMb * 0.65 && this.hw.gpus === 0) {
      safe = JSON.parse(JSON.stringify(BUILTIN_PRESETS.ultra_lite_2gb_60m));
      safe.demotedFrom = cfg.name;
    }
    this.config = safe; this.banks = {}; this.carts = {};
    var idx = 1;
    for (var bk in safe.banks) if (safe.banks.hasOwnProperty(bk)) this.banks[bk] = new WeightBank(bk, safe.banks[bk].sizeMb, 128, 0x1000 * idx++);
    for (var i = 0; i < safe.instances.length; i++) this.carts[safe.instances[i].tlra] = new TlraCartridge(safe.instances[i].tlra, 128, 8, safe.instances[i].loops || 2, 100 + i * 37);
    this.bridges.default = new Plk1Bridge(128, 128, 0x55AA33CC);
    return this.config;
  };
  PartyMatrix.prototype.routeCapability = function (capability, preferExactEs5) {
    if (preferExactEs5) return { target: 'es5:' + capability, mode: 'deterministic_zero_weight', estMs: 0.05 };
    var chain = (this.config.routes && this.config.routes[capability]) || [];
    for (var i = 0; i < chain.length; i++) {
      var cand = chain[i];
      if (cand.indexOf('es5:') === 0) return { target: cand, mode: 'es5_fallback', estMs: 0.1 };
      for (var j = 0; j < this.config.instances.length; j++) {
        var inst = this.config.instances[j];
        if (inst.id === cand && this.banks[inst.bank]) {
          var dev = this.config.banks[inst.bank].device;
          var estMs = (dev.indexOf('gpu') === 0 ? 1.5 : (dev === 'webgpu' ? 4.0 : 9.0)) * inst.loops;
          return { target: inst.id, bank: inst.bank, device: dev, tlra: inst.tlra, count: inst.count, loops: inst.loops, mode: inst.count > 1 ? 'weight_stationary_batch' : 'single_slot', estMs: estMs };
        }
      }
    }
    return { target: 'es5:fallback', mode: 'es5_circuit', estMs: 0.1 };
  };
  PartyMatrix.prototype.autoTuneMatrix = function (options) {
    var goal = (options && options.goal) || 'balanced';
    var wb = new WeightBank('tune_probe_60m', 63, 128, 0x7777), results = [];
    var batches = (goal === 'min_ram') ? [1, 2] : [1, 2, 4, 8];
    var loopChoices = (goal === 'max_speed') ? [1, 2] : [1, 2, 3];
    for (var bi = 0; bi < batches.length; bi++) {
      for (var li = 0; li < loopChoices.length; li++) {
        var B = batches[bi], L = loopChoices[li], states = [], carts = [];
        for (var b = 0; b < B; b++) {
          var st = new Int32Array(128); for (var d = 0; d < 128; d++) st[d] = ((d + b) % 7) * 512 - 1500;
          states.push(st); carts.push(new TlraCartridge('p_' + b, 128, 8, L, 50 + b));
        }
        var iters = 25, t0 = nowMs();
        for (var it = 0; it < iters; it++) roy3BatchedMoltStep(wb, states, carts, L);
        var msPerStep = Math.max(0.05, nowMs() - t0) / iters;
        var instStepsPerSec = (B * 1000) / msPerStep, ramMb = 63 + B * 4;
        var quality = (L === 3 ? 1.35 : (L === 2 ? 1.18 : 1.0)) * (B >= 2 ? 1.15 : 1.0);
        var score = goal === 'max_speed' ? (instStepsPerSec / msPerStep)
                  : goal === 'max_accuracy' ? ((quality * quality * instStepsPerSec) / Math.sqrt(msPerStep))
                  : goal === 'min_ram' ? ((quality * instStepsPerSec) / (ramMb * ramMb))
                  : ((quality * instStepsPerSec) / (Math.sqrt(msPerStep) * Math.sqrt(ramMb)));
        results.push({ batch: B, loops: L, msPerStep: +msPerStep.toFixed(3), instStepsPerSec: Math.round(instStepsPerSec), ramMb: ramMb, score: +score.toFixed(2) });
      }
    }
    results.sort(function (a, b) { return b.score - a.score; });
    var best = results[0], tuned = JSON.parse(JSON.stringify(BUILTIN_PRESETS[this.selectBestDefaultPreset()]));
    tuned.name = 'autotuned_' + goal;
    tuned.label = 'Auto-Tuned (' + goal + ': B=' + best.batch + ', Loops=' + best.loops + ')';
    if (tuned.instances.length) { tuned.instances[0].count = best.batch; tuned.instances[0].loops = best.loops; }
    tuned.tuningReport = { best: best, allCandidates: results, hardware: this.hw };
    this.applyConfig(tuned);
    return tuned;
  };
  PartyMatrix.prototype.bankPrefetch = function (hintKey, valFixed, unit) {
    this.reservePts = Math.min(3, this.reservePts + 1);
    return this.ktn.append(hintKey, valFixed, unit, 'bank_prefetch', 0);
  };
  PartyMatrix.prototype.burstCombo = function (jobs) {
    var t0 = nowMs(), outputs = [];
    for (var i = 0; i < jobs.length; i++) {
      var job = jobs[i], route = this.routeCapability(job.capability, job.exactEs5), ktnRec = null;
      if (job.aluResult) ktnRec = this.ktn.append(job.aluResult.key, job.aluResult.valFixed, job.aluResult.unit, route.target, job.riskTier || 0);
      var st = new Int32Array(128); for (var d = 0; d < 128; d++) st[d] = ((d + i * 11) % 9) * 400 - 1600;
      var plkOut = this.bridges.default.projectQ15(st);
      outputs.push({ job: job.name, route: route, ktnHash: ktnRec ? ktnRec.hash.slice(0, 12) : null, plk1Checksum: plkOut[0], reserveUsed: this.reservePts > 0 ? 1 : 0 });
      if (this.reservePts > 0) this.reservePts--;
    }
    return { elapsedMs: +(nowMs() - t0).toFixed(3), results: outputs, chainHead: this.ktn.chainHead.slice(0, 16) };
  };

  var API = { PartyMatrix: PartyMatrix, PresetStore: PresetStore, BUILTIN_PRESETS: BUILTIN_PRESETS, KtnBlackboard: KtnBlackboard, CowKvPager: CowKvPager, Plk1Bridge: Plk1Bridge, sha256Hex: sha256Hex, probeHardware: probeHardware };
  if (IS_NODE) module.exports = API; else root.KaizoPartyMatrix = API;
})(typeof window !== 'undefined' ? window : global);
