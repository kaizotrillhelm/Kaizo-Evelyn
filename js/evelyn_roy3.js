/* evelyn_roy3.js - ROY3: any vocabulary, any context length, rotary positions and optional assistant heads, with the engine that runs it.

   TNY2 fixes VOCAB = 97 and CTX = 128 in the code. ROY3 writes both in the file, so one reader serves a model whose tokens are
   letters, raw bytes (VOCAB 256: newlines, tabs and the punctuation of code are tokens), a subword table, or the ids of another
   model, and whose context is 256, 1,024 or more with rotary positions instead of a fixed position table.

   Header, 24 bytes, little endian:
     0..3   "ROY3"
     4..7   VOCAB   uint32
     8..11  CTX     uint32
     12..13 D       uint16   width of a token
     14..15 L       uint16   layers
     16..17 H       uint16   attention heads (D must divide by H; with rotary positions D / H must be even)
     18..19 HID     uint16   feed-forward width
     20..21 FLAGS   uint16   bit 0 rotary, bit 1 assistant heads, bit 2 loop-pretrained;
                            bits 8..12 = trainLoops (1..16) when bit 2 is set; bit 15 = custom RoPE base; else one pass
     22..23 NHEADS  uint16   number of scalar outputs of the assistant heads (effort, one per audience, one per shelf ...)

   Body, in this order (a "table" is, for each row: float32 scale, then int8 weights of the row; the scale times the weight is the value):
     token table [VOCAB, D]              (the output layer shares it, as TNY2 does)
     position table [CTX, D]             only when the rotary flag is off
     for each layer: g1 float32[D], Wq [D,D], Wk [D,D], Wv [D,D], Wo [D,D], g2 float32[D], F1 [HID,D], F2 [D,HID]
     gf float32[D]
     assistant heads, when the flag is set: head table [NHEADS, D], head bias float32[NHEADS]

   Extensions (Yokoi phase 1, 2026-11-24). A DENSE file is byte for byte what it was: no flag above bit 2, no extra header bytes.
     bit 3 FLAG_MOE   = 8   Top-K micro mixture of experts. 8 extension bytes follow the 24-byte header (little endian):
                            NE u16 experts per MoE layer (2..64), TOPK u16 (1..NE), EH u16 expert hidden width, FIRST u16 first MoE layer (0..L-1).
                            Layers FIRST..L-1 replace F1 / F2 with, in this order: router table [NE, D], router bias float32[NE] (the
                            load-balance bias, used only to PICK experts, never to weigh them), then for each expert e: F1e [EH, D], F2e [D, EH].
                            Layers 0..FIRST-1 stay dense. The gate of a picked expert is a softmax over the raw router logits of the TOPK picked.
     bit 4 FLAG_LOOPX = 16  How the shared layers are revisited (needs bit 2). 4 extension bytes follow the MoE bytes (or the header):
                            FROM u8, TO u8 (SMELT: passes after the first run only layers FROM..TO-1; 0,0 = every layer),
                            SCALE u8 (0 none, 1 DeepLoop: the residual added by pass k is multiplied by 1/sqrt(k+1)), reserved u8.
     The body starts at HEADER_BYTES + 8 (MoE) + 4 (LOOPX); parseRoy3Header returns it as h.headerBytes.
   The same layout is written by js/evelyn_train.js (pure JavaScript) and tools/train_roy3.py (PyTorch), so a file from either loads here.

   Written from a design in an AI Studio chat (see CREDITS.md). Changes made on reading it: a header that asks for more than
   limits allow is refused (a damaged file must not ask for a 4-billion-entry table), the FLAGS bits that are not defined are refused,
   NHEADS must be 0 unless the heads flag is set, and a file shorter than its header says is refused before any weight is read.
   The header reader, the writer and the parameter estimate are as before; the engine below is new (2026-11-23) and is tested in
   js/test/evelyn_upgrade_tests.js and js/test/evelyn_phase2_tests.js. Plain ES5. */
(function (root) {
  "use strict";

  var HEADER_BYTES = 24;
  var FLAG_ROPE = 1, FLAG_HEADS = 2, FLAG_LOOP = 4, FLAG_MOE = 8, FLAG_LOOPX = 16;
  var FLAG_GQA = 32, FLAG_RELU2 = 64, FLAG_ENGRAM = 128, FLAG_ROPEBASE = 0x8000;
  var LOOP_SCALE_UNIFORM = 0, LOOP_SCALE_DEEPLOOP = 1, LOOP_SCALE_BANACH = 2;
  var LOOP_SCALE_MOLT_R = 3, LOOP_SCALE_MOLT_KV = 4, LOOP_SCALE_U_MOLT = 5;
  var MOE_EXT_BYTES = 8, LOOPX_EXT_BYTES = 4, GQA_EXT_BYTES = 4, RELU2_EXT_BYTES = 2, ENGRAM_EXT_BYTES = 8, ROPEBASE_EXT_BYTES = 4;
  /* ceilings for a model that sits beside a large one: far above the sweet spot, far below a damaged field */
  var LIMITS = { vocab: 1048576, ctx: 1048576, d: 4096, l: 128, hid: 65535, nheads: 4096, experts: 64 };
  /* Bits 8..12 are the loop count (1..16) only when FLAG_LOOP is set. Bit 15 is the RoPE-base flag.
     Those two used to share bit 8, so a looped model with a custom RoPE base read one extra pass. */
  var FLAG_KNOWN_LOW = FLAG_ROPE | FLAG_HEADS | FLAG_LOOP | FLAG_MOE | FLAG_LOOPX | FLAG_GQA | FLAG_RELU2 | FLAG_ENGRAM | FLAG_ROPEBASE;

  function tableBytes(rows, cols) { return rows * (4 + cols); }

  /* bytes before the body: the 24-byte header plus the extension blocks the header names */
  function headerBytesOf(h) {
    return HEADER_BYTES + (h.moe ? MOE_EXT_BYTES : 0) + (h.loopx ? LOOPX_EXT_BYTES : 0) +
      (h.gqa ? GQA_EXT_BYTES : 0) + (h.relu2 ? RELU2_EXT_BYTES : 0) + (h.engram ? ENGRAM_EXT_BYTES : 0) +
      (h.ropeBase ? ROPEBASE_EXT_BYTES : 0);
  }

  /* count of trailing zero bits of a non-zero 32-bit word (the engine's one ctz; evelyn_turbo.js uses this one) */
  var CTZ8 = (function () {
    var t = new Uint8Array(256), i, n, b;
    for (i = 1; i < 256; i++) { n = 0; b = i; while ((b & 1) === 0) { n++; b >>= 1; } t[i] = n; }
    return t;
  })();
  function ctz32(x) {
    if ((x & 0xFF) !== 0) return CTZ8[x & 0xFF];
    if ((x & 0xFF00) !== 0) return 8 + CTZ8[(x >>> 8) & 0xFF];
    if ((x & 0xFF0000) !== 0) return 16 + CTZ8[(x >>> 16) & 0xFF];
    return 24 + CTZ8[(x >>> 24) & 0xFF];
  }

  function parseRoy3Header(buf, limits) {
    if (!buf || buf.byteLength < HEADER_BYTES) throw new Error("ROY3 buffer too short");
    var lim = limits || LIMITS;
    var v = new DataView(buf.buffer ? buf.buffer : buf, buf.byteOffset || 0, buf.byteLength);
    var magic = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    if (magic !== "ROY3") throw new Error("Not a ROY3 file");

    var VOCAB = v.getUint32(4, true), CTX = v.getUint32(8, true);
    var D = v.getUint16(12, true), L = v.getUint16(14, true), H = v.getUint16(16, true), HID = v.getUint16(18, true);
    var FLAGS = v.getUint16(20, true), NHEADS = v.getUint16(22, true);

    if (VOCAB < 2 || CTX < 16 || D < 8 || L < 1 || H < 1 || HID < 1 || D % H !== 0) throw new Error("Invalid ROY3 dimensions");
    if (VOCAB > lim.vocab || CTX > lim.ctx || D > lim.d || L > lim.l || HID > lim.hid || NHEADS > lim.nheads) {
      throw new Error("ROY3 header asks for more than the limits allow");
    }
    var known = FLAG_KNOWN_LOW | ((FLAGS & FLAG_LOOP) ? 0x1F00 : 0);
    if (FLAGS & ~known) throw new Error("ROY3 header has flag bits that are not defined");
    if (!(FLAGS & FLAG_HEADS) && NHEADS !== 0) throw new Error("ROY3 header has assistant outputs but not the heads flag");
    if ((FLAGS & FLAG_HEADS) && NHEADS === 0) throw new Error("ROY3 header has the heads flag but no outputs");
    var trainLoops = 1;
    if (FLAGS & FLAG_LOOP) {
      trainLoops = (FLAGS >> 8) & 0x1f;
      if (trainLoops < 1 || trainLoops > 16) throw new Error("ROY3 loop flag needs trainLoops 1..16 in the FLAGS high byte");
    }
    var HD = (D / H) | 0;
    if ((FLAGS & FLAG_ROPE) && (HD % 2 !== 0)) throw new Error("ROY3 with rotary positions needs an even head width (D / H)");

    /* extension blocks (only when their flag is set: a dense header is exactly 24 bytes) */
    var ext = HEADER_BYTES, moe = null, loopx = null;
    if (FLAGS & FLAG_MOE) {
      if (buf.byteLength < ext + MOE_EXT_BYTES) throw new Error("ROY3 buffer too short for the MoE extension");
      moe = { experts: v.getUint16(ext, true), topK: v.getUint16(ext + 2, true), expHid: v.getUint16(ext + 4, true), first: v.getUint16(ext + 6, true) };
      ext += MOE_EXT_BYTES;
      var maxE = lim.experts || LIMITS.experts;
      if (moe.experts < 2 || moe.experts > maxE || moe.topK < 1 || moe.topK > moe.experts || moe.expHid < 1 || moe.expHid > lim.hid || moe.first >= L) {
        throw new Error("ROY3 MoE extension is invalid or asks for more than the limits allow");
      }
    }
    if (FLAGS & FLAG_LOOPX) {
      if (!(FLAGS & FLAG_LOOP)) throw new Error("ROY3 loopx flag needs the loop flag");
      if (buf.byteLength < ext + LOOPX_EXT_BYTES) throw new Error("ROY3 buffer too short for the loopx extension");
      var lxMode = v.getUint8(ext + 2), lxGammaByte = v.getUint8(ext + 3);
      loopx = { from: v.getUint8(ext), to: v.getUint8(ext + 1), scaleMode: lxMode };
      if (lxMode >= 2 || lxGammaByte > 0) {
        loopx.gammaByte = lxGammaByte;
        loopx.gamma = (lxGammaByte >= 16 && lxGammaByte <= 248) ? (lxGammaByte / 256.0) : (lxMode >= 3 ? 0.50 : 0.75);
      }
      ext += LOOPX_EXT_BYTES;
      if (loopx.scaleMode > 5 || loopx.to > L || (loopx.to > 0 && loopx.from >= loopx.to) || (loopx.to === 0 && loopx.from !== 0)) {
        throw new Error("ROY3 loopx extension is invalid");
      }
    }
    var gqa = null, relu2 = null, engram = null, ropeBase = 0;
    if (FLAGS & FLAG_GQA) {
      if (buf.byteLength < ext + GQA_EXT_BYTES) throw new Error("ROY3 buffer too short for the GQA extension");
      gqa = { kvHeads: v.getUint16(ext, true) };
      ext += GQA_EXT_BYTES;
      if (gqa.kvHeads < 1 || H % gqa.kvHeads !== 0) throw new Error("ROY3 GQA kvHeads must divide H");
    }
    if (FLAGS & FLAG_RELU2) {
      if (buf.byteLength < ext + RELU2_EXT_BYTES) throw new Error("ROY3 buffer too short for the ReLU2 extension");
      relu2 = { mode: v.getUint16(ext, true) };
      ext += RELU2_EXT_BYTES;
    }
    if (FLAGS & FLAG_ENGRAM) {
      if (buf.byteLength < ext + ENGRAM_EXT_BYTES) throw new Error("ROY3 buffer too short for the Engram extension");
      engram = { ngram: v.getUint16(ext, true), slots: v.getUint16(ext + 2, true), dim: v.getUint16(ext + 4, true) };
      ext += ENGRAM_EXT_BYTES;
    }
    if (FLAGS & FLAG_ROPEBASE) {
      if (buf.byteLength < ext + ROPEBASE_EXT_BYTES) throw new Error("ROY3 buffer too short for the RoPE base extension");
      ropeBase = v.getFloat32(ext, true);
      ext += ROPEBASE_EXT_BYTES;
    }
    return {
      VOCAB: VOCAB, CTX: CTX, D: D, L: L, H: H, HD: HD, HID: HID,
      useRoPE: (FLAGS & FLAG_ROPE) !== 0,
      hasAssistantHeads: (FLAGS & FLAG_HEADS) !== 0,
      assistantOutputs: NHEADS,
      trainLoops: trainLoops,
      moe: moe, loopx: loopx, gqa: gqa, relu2: relu2, engram: engram, ropeBase: ropeBase, headerBytes: ext
    };
  }

  function buildRoy3Header(spec) {
    var loops = spec.trainLoops || 1;
    if (loops < 1) loops = 1;
    if (loops > 16) loops = 16;
    if (spec.loopx && loops <= 1) throw new Error("ROY3 loopx needs trainLoops > 1");
    var buf = new ArrayBuffer(headerBytesOf(spec)), v = new DataView(buf);
    v.setUint8(0, 82); v.setUint8(1, 79); v.setUint8(2, 89); v.setUint8(3, 51);
    v.setUint32(4, spec.VOCAB, true); v.setUint32(8, spec.CTX, true);
    v.setUint16(12, spec.D, true); v.setUint16(14, spec.L, true); v.setUint16(16, spec.H, true); v.setUint16(18, spec.HID, true);
    var flags = (spec.useRoPE ? FLAG_ROPE : 0) | (spec.hasAssistantHeads ? FLAG_HEADS : 0);
    if (loops > 1) flags |= FLAG_LOOP | ((loops & 0x1f) << 8);
    var ext = HEADER_BYTES;
    if (spec.moe) {
      flags |= FLAG_MOE;
      v.setUint16(ext, spec.moe.experts, true); v.setUint16(ext + 2, spec.moe.topK, true);
      v.setUint16(ext + 4, spec.moe.expHid, true); v.setUint16(ext + 6, spec.moe.first || 0, true);
      ext += MOE_EXT_BYTES;
    }
    if (spec.loopx) {
      flags |= FLAG_LOOPX;
      var gByte = 0;
      if (spec.loopx.gammaByte !== undefined) gByte = spec.loopx.gammaByte & 0xFF;
      else if (spec.loopx.gamma !== undefined) gByte = Math.max(16, Math.min(248, Math.round(Number(spec.loopx.gamma) * 256))) & 0xFF;
      else if ((spec.loopx.scaleMode | 0) === 2) gByte = 192; /* 192 / 256 = 0.75 default Banach contraction */
      else if ((spec.loopx.scaleMode | 0) >= 3) gByte = 128;  /* 128 / 256 = 0.50 default MoLA cross-loop KV gate */
      v.setUint8(ext, spec.loopx.from || 0); v.setUint8(ext + 1, spec.loopx.to || 0);
      v.setUint8(ext + 2, spec.loopx.scaleMode || 0); v.setUint8(ext + 3, gByte);
      ext += LOOPX_EXT_BYTES;
    }
    if (spec.gqa) { flags |= FLAG_GQA; v.setUint16(ext, spec.gqa.kvHeads | 0, true); ext += GQA_EXT_BYTES; }
    if (spec.relu2) { flags |= FLAG_RELU2; v.setUint16(ext, spec.relu2.mode | 0, true); ext += RELU2_EXT_BYTES; }
    if (spec.engram) {
      flags |= FLAG_ENGRAM;
      v.setUint16(ext, spec.engram.ngram || 2, true);
      v.setUint16(ext + 2, spec.engram.slots || 256, true);
      v.setUint16(ext + 4, spec.engram.dim || spec.D, true);
      ext += ENGRAM_EXT_BYTES;
    }
    if (spec.ropeBase) { flags |= FLAG_ROPEBASE; v.setFloat32(ext, Number(spec.ropeBase), true); ext += ROPEBASE_EXT_BYTES; }
    v.setUint16(20, flags, true); v.setUint16(22, spec.assistantOutputs || 0, true);
    return buf;
  }

  /* Grouped-query K and V are [kvHeads * HD, D]. A dense file (no gqa) stays [D, D]. */
  function kvDimOf(h) {
    if (h.gqa && h.gqa.kvHeads && h.H) return ((h.D / h.H) * h.gqa.kvHeads) | 0;
    return h.D;
  }

  /* The file's CTX is the training window (8,192 or 4,096 on the quartet files). The live window
     does not use that number as its floor.
     The floor and the ceiling are one pool for every agent and every model in use.
     A stronger modern computer (16 GiB or more, and 8 or more logical processors when the count is known)
     gives that pool a minimum of 256k and a maximum of LIMITS.ctx (1,048,576) when free RAM allows.
     A weaker or older computer sizes the pool from one tenth of total system RAM.
     One model may use the whole pool. Two or five models split the same pool.
     perModelFull is a separate mode that gives each model its own floor and its own ceiling. */
  var STRONG_MIN_CTX = 262144;
  var STRONG_RAM_BYTES = 16 * 1024 * 1024 * 1024;
  var STRONG_MIN_CPUS = 8;

  function alignCtx64(n) {
    if (n >= LIMITS.ctx) return LIMITS.ctx;
    var a = n >> 6 << 6;
    if (a < 256) return 256;
    return a;
  }

  function readMachine(opts) {
    opts = opts || {};
    var total = (typeof opts.totalBytes === "number") ? opts.totalBytes : 0;
    var cpus = (typeof opts.cpuCount === "number") ? opts.cpuCount : 0;
    var synthetic = typeof opts.freeBytes === "number" && typeof opts.totalBytes !== "number" && !opts.machineClass;
    if (!synthetic && typeof require === "function") {
      try {
        var osMod = require("os");
        if (total <= 0) total = osMod.totalmem();
        if (cpus <= 0) cpus = (osMod.cpus() || []).length;
      } catch (eOsRead) { /* caller figures stand */ }
    }
    if (!synthetic && cpus <= 0 && typeof navigator !== "undefined" && navigator.hardwareConcurrency) {
      cpus = navigator.hardwareConcurrency | 0;
    }
    return { totalBytes: Math.max(0, Math.floor(total)), cpuCount: Math.max(0, Math.floor(cpus)), synthetic: !!synthetic };
  }

  function isStrongModernMachine(machine) {
    if (!machine || machine.totalBytes < STRONG_RAM_BYTES) return false;
    if (machine.cpuCount > 0 && machine.cpuCount < STRONG_MIN_CPUS) return false;
    return true;
  }

  function minimumLiveContext(bytesPerToken, opts) {
    opts = opts || {};
    var machine = readMachine(opts);
    var bpt = Math.max(1, bytesPerToken | 0);
    var strong = opts.machineClass === "weak" ? false : (opts.machineClass === "strong" || isStrongModernMachine(machine));
    var modelCount = Math.max(1, (opts.modelCount || opts.models || 1) | 0);
    if (strong) {
      return { machineClass: "strong", minimumCtx: STRONG_MIN_CTX, maximumCtx: LIMITS.ctx, budgetBytes: 0, totalBytes: machine.totalBytes, cpuCount: machine.cpuCount, modelCount: modelCount };
    }
    var budget = Math.floor(machine.totalBytes / 10);
    var toks = Math.floor(budget / bpt);
    var ctx = alignCtx64(Math.max(0, Math.min(LIMITS.ctx, toks)));
    return { machineClass: "weak", minimumCtx: ctx, maximumCtx: LIMITS.ctx, budgetBytes: budget, totalBytes: machine.totalBytes, cpuCount: machine.cpuCount, modelCount: modelCount };
  }

  /* Split a token budget across weights so the pieces sum to the budget.
     Pieces are multiples of 64 when the budget is. */
  function splitExact(total, weights) {
    var n = weights.length;
    var out = [];
    var i;
    if (n === 0) return out;
    var sum = 0;
    for (i = 0; i < n; i++) sum += (weights[i] > 0 ? weights[i] : 0);
    if (!(total > 0) || !(sum > 0)) {
      for (i = 0; i < n; i++) out.push(0);
      return out;
    }
    var used = 0;
    for (i = 0; i < n; i++) {
      var w = weights[i] > 0 ? weights[i] : 0;
      var piece = Math.floor((total * w) / sum);
      piece = Math.floor(piece / 64) * 64;
      out.push(piece);
      used += piece;
    }
    var rem = total - used;
    var order = [];
    for (i = 0; i < n; i++) order.push(i);
    order.sort(function (a, b) { return (weights[b] - weights[a]) || (a - b); });
    var k = 0;
    while (rem >= 64) {
      out[order[k % n]] += 64;
      rem -= 64;
      k++;
    }
    if (rem > 0) out[order[0]] += rem;
    return out;
  }

  /* The 256k floor (or one tenth of RAM) and the 1,048,576 ceiling are ONE pool for every
     agent and every model alive at once, including sub-agents at any depth. The root agent
     holds that pool and portions it down as the task splits. An assembler keeps a larger
     share than each simple worker under it. The shares always add back to the pool.
     perModelFull is the separate mode: each model gets its own 256k-or-tenth floor and its
     own 1,048,576 ceiling. That mode is off unless asked for. */
  function apportionAgentTree(poolMin, poolMax, node) {
    function walk(cur, minBudget, maxBudget) {
      var children = cur.children || [];
      var holdsModel = !!(cur.model || (cur.models && cur.models.length));
      cur.holdsModel = holdsModel;
      if (!children.length) {
        cur.minimumCtx = minBudget;
        cur.maximumCtx = maxBudget;
        cur.ctx = maxBudget;
        return;
      }
      var weights = [];
      if (holdsModel) weights.push(Math.max(1, children.length));
      var c;
      for (c = 0; c < children.length; c++) weights.push(1);
      var mins = splitExact(minBudget, weights);
      var maxs = splitExact(maxBudget, weights);
      var off = 0;
      if (holdsModel) {
        cur.minimumCtx = mins[0];
        cur.maximumCtx = maxs[0];
        cur.ctx = maxs[0];
        off = 1;
      } else {
        cur.minimumCtx = 0;
        cur.maximumCtx = 0;
        cur.ctx = 0;
      }
      for (c = 0; c < children.length; c++) walk(children[c], mins[off + c], maxs[off + c]);
    }
    walk(node, poolMin, poolMax);
    return node;
  }

  function collectModelShares(node, acc) {
    if (!node) return acc;
    if (node.holdsModel) {
      acc.push({
        id: node.id || node.model || ("agent_" + acc.length),
        minimumCtx: node.minimumCtx,
        maximumCtx: node.maximumCtx,
        ctx: node.ctx
      });
    }
    var children = node.children || [];
    var i;
    for (i = 0; i < children.length; i++) collectModelShares(children[i], acc);
    return acc;
  }

  function planContextPool(bytesPerToken, opts) {
    opts = opts || {};
    var floor = minimumLiveContext(bytesPerToken, opts);
    var hardwareMax = (typeof opts.hardwareMaxCtx === "number") ? opts.hardwareMaxCtx : floor.maximumCtx;
    var poolMax = Math.max(0, Math.min(LIMITS.ctx, hardwareMax));
    var policyMin = floor.minimumCtx;
    var poolMin = Math.min(policyMin, poolMax);
    var perModelFull = !!opts.perModelFull;
    var modelCount = Math.max(1, (opts.modelCount || opts.models || 1) | 0);
    if (opts.agents) {
      modelCount = 0;
      (function countHeld(n) {
        if (!n) return;
        if (n.model || (n.models && n.models.length)) modelCount++;
        var cs = n.children || [];
        var i;
        for (i = 0; i < cs.length; i++) countHeld(cs[i]);
      })(opts.agents);
      if (modelCount < 1) modelCount = 1;
    }
    var shares;
    var agents = null;
    if (perModelFull) {
      var fitTokens = (typeof opts.hardwareFitTokens === "number") ? opts.hardwareFitTokens : hardwareMax;
      var grant = Math.min(LIMITS.ctx, Math.floor(fitTokens / Math.max(1, modelCount)));
      grant = grant >= LIMITS.ctx ? LIMITS.ctx : (Math.floor(grant / 64) * 64);
      if (grant < 256) grant = Math.min(256, Math.max(0, Math.floor(fitTokens)));
      var eachMax = Math.min(LIMITS.ctx, grant);
      var eachMin = Math.min(policyMin, eachMax);
      shares = [];
      var s;
      for (s = 0; s < modelCount; s++) {
        shares.push({ id: "model_" + s, minimumCtx: eachMin, maximumCtx: eachMax, ctx: eachMax });
      }
      if (opts.agents) {
        agents = opts.agents;
        (function stamp(n) {
          if (!n) return;
          if (n.model || (n.models && n.models.length)) {
            n.holdsModel = true;
            n.minimumCtx = eachMin;
            n.maximumCtx = eachMax;
            n.ctx = eachMax;
          }
          var cs = n.children || [];
          var i;
          for (i = 0; i < cs.length; i++) stamp(cs[i]);
        })(agents);
        shares = collectModelShares(agents, []);
      }
    } else if (opts.agents) {
      agents = apportionAgentTree(poolMin, poolMax, opts.agents);
      shares = collectModelShares(agents, []);
    } else {
      var weights = [];
      var w;
      for (w = 0; w < modelCount; w++) weights.push(1);
      var mins = splitExact(poolMin, weights);
      var maxs = splitExact(poolMax, weights);
      shares = [];
      for (w = 0; w < modelCount; w++) {
        shares.push({ id: "model_" + w, minimumCtx: mins[w], maximumCtx: maxs[w], ctx: maxs[w] });
      }
    }
    var totalMin = 0;
    var totalMax = 0;
    var t;
    for (t = 0; t < shares.length; t++) {
      totalMin += shares[t].minimumCtx;
      totalMax += shares[t].maximumCtx;
    }
    return {
      mode: perModelFull ? "perModelFull" : "shared",
      machineClass: floor.machineClass,
      policyMinimum: policyMin,
      poolMinimum: perModelFull ? policyMin : poolMin,
      poolMaximum: perModelFull ? LIMITS.ctx : poolMax,
      fitsMinimum: perModelFull ? (shares.length === 0 || shares[0].maximumCtx >= policyMin) : poolMax >= policyMin,
      modelCount: shares.length || modelCount,
      shares: shares,
      agents: agents,
      totalMinimumTokens: perModelFull ? policyMin * (shares.length || modelCount) : totalMin,
      totalMaximumTokens: perModelFull ? LIMITS.ctx * (shares.length || modelCount) : totalMax,
      bytesPerToken: Math.max(1, bytesPerToken | 0)
    };
  }

  function agentContextBounds(bytesPerToken, opts) {
    return planContextPool(bytesPerToken, opts);
  }

  /* Live hardware-state probe for maximum safe ROY3 token window with an anti-freeze OS reserve:
     - Reserves 8% of total RAM clamped to [512 MiB, 2048 MiB] (smoothly 20% of free RAM >= 16 MiB
       on low-RAM/e-waste machines) so OS page tables, desktop compositor, and V8 GC never freeze.
     - Computes exact per-token Int8 KV + Float32 scale + RoPE cost and caps at LIMITS.ctx (1,048,576). */
  function probeHardwareMaxCtx(spec, opts) {
    spec = spec || {};
    opts = opts || {};
    var MB = 1024 * 1024;
    var nominal = Math.max(16, (spec.nominalCtx || spec.CTX || 256) | 0);
    var freeBytes = 0, totalBytes = 0;
    if (typeof opts.freeBytes === "number") {
      freeBytes = Math.max(0, opts.freeBytes);
      totalBytes = typeof opts.totalBytes === "number" ? Math.max(freeBytes, opts.totalBytes) : 0;
    } else if (typeof module !== "undefined" && typeof require === "function") {
      try {
        var osMod = require("os");
        freeBytes = osMod.freemem();
        totalBytes = osMod.totalmem();
      } catch (eOs) { freeBytes = 512 * MB; totalBytes = 0; }
    } else if (root && root.navigator && root.navigator.deviceMemory) {
      totalBytes = root.navigator.deviceMemory * 1024 * MB;
      freeBytes = Math.floor(totalBytes * 0.5);
    } else {
      freeBytes = 512 * MB;
    }

    var reserveBytes;
    if (typeof opts.reserveBytes === "number" && opts.reserveBytes >= 0) {
      reserveBytes = Math.floor(opts.reserveBytes);
    } else if (totalBytes > 0) {
      reserveBytes = Math.round(totalBytes * 0.08);
      if (reserveBytes < 512 * MB) reserveBytes = 512 * MB;
      if (reserveBytes > 2048 * MB) reserveBytes = 2048 * MB;
      if (freeBytes <= reserveBytes + 64 * MB) {
        reserveBytes = Math.max(16 * MB, Math.floor(freeBytes * 0.20));
      }
    } else {
      reserveBytes = Math.min(2048 * MB, Math.max(16 * MB, Math.floor(freeBytes * 0.15)));
    }
    var usableBytes = Math.max(0, freeBytes - reserveBytes);
    var workers = Math.max(1, (opts.workers || 1) | 0);
    if (workers > 1) usableBytes = Math.floor(usableBytes / workers);
    var modelCount = Math.max(1, (opts.modelCount || opts.models || 1) | 0);

    var L = Math.max(1, (spec.L || 1) | 0);
    var loops = Math.max(1, (spec.loops || spec.inferenceLoops || spec.trainLoops || 1) | 0);
    var kd = Math.max(8, (spec.kvDim || spec.D || 64) | 0);
    var hd = Math.max(2, (spec.HD || 32) | 0);
    /* Per token: (L * loops) * (2 * kd int8 + 8 float32 scales) + RoPE cos/sin (4 * hd) + score scratch (4) */
    var bytesPerTok = (L * loops) * (2 * kd + 8) + 4 * hd + 4;
    var fitToks = Math.floor(usableBytes / Math.max(1, bytesPerTok));
    var maxCtx;
    if (fitToks >= LIMITS.ctx) {
      maxCtx = LIMITS.ctx;
    } else if (fitToks <= nominal) {
      /* Tight memory: do not fall back to the 4k/8k training window. Use what still fits. */
      maxCtx = usableBytes >= nominal * bytesPerTok ? nominal : Math.max(16, Math.min(nominal, (fitToks >> 4) << 4));
    } else {
      maxCtx = Math.min(LIMITS.ctx, (fitToks >> 6) << 6);
    }
    var pool = null;
    var shareMin = maxCtx;
    var shareMax = maxCtx;
    if (!readMachine(opts).synthetic) {
      pool = planContextPool(bytesPerTok, {
        totalBytes: opts.totalBytes || totalBytes,
        cpuCount: opts.cpuCount,
        machineClass: opts.machineClass,
        hardwareMaxCtx: maxCtx,
        hardwareFitTokens: fitToks,
        modelCount: modelCount,
        perModelFull: !!opts.perModelFull,
        agents: opts.agents
      });
      var shareAt = Math.max(0, (opts.shareIndex || 0) | 0);
      var share = pool.shares[shareAt] || pool.shares[0];
      if (share) {
        shareMin = share.minimumCtx;
        shareMax = share.maximumCtx;
        maxCtx = share.ctx;
      }
    }
    return {
      maxCtx: maxCtx,
      minimumCtx: shareMin,
      maximumCtx: shareMax,
      pool: pool,
      modelCount: modelCount,
      machineClass: pool ? pool.machineClass : "",
      nominalCtx: nominal,
      bytesPerToken: bytesPerTok,
      freeBytes: freeBytes,
      totalBytes: totalBytes,
      reserveBytes: reserveBytes,
      usableBytes: usableBytes
    };
  }

  function engramBytesOf(h) {
    if (!h.engram) return 0;
    var slots = h.engram.slots || 256, dim = h.engram.dim || h.D;
    return slots * (4 + dim);
  }

  /* bytes of the tables and gains of one layer (dense layers and MoE layers differ in the feed-forward part only) */
  function layerBytesOf(h, l) {
    var kd = kvDimOf(h);
    var attn = 4 * h.D + tableBytes(h.D, h.D) + tableBytes(kd, h.D) + tableBytes(kd, h.D) + tableBytes(h.D, h.D) + 4 * h.D;
    if (h.moe && l >= h.moe.first) {
      var m = h.moe;
      return attn + tableBytes(m.experts, h.D) + 4 * m.experts + m.experts * (tableBytes(m.expHid, h.D) + tableBytes(h.D, m.expHid));
    }
    return attn + tableBytes(h.HID, h.D) + tableBytes(h.D, h.HID);
  }

  /* the exact size of a file with this header */
  function roy3FileBytes(h) {
    var sz = headerBytesOf(h) + tableBytes(h.VOCAB, h.D), l;
    if (!h.useRoPE) sz += tableBytes(h.CTX, h.D);
    for (l = 0; l < h.L; l++) sz += layerBytesOf(h, l);
    sz += 4 * h.D;
    if (h.hasAssistantHeads && h.assistantOutputs > 0) sz += tableBytes(h.assistantOutputs, h.D) + 4 * h.assistantOutputs;
    sz += engramBytesOf(h);
    return sz;
  }

  /* Weights of the layers and the token table, counted from the header (no biases except the heads'; gains of 2 per layer plus one).
     The output layer shares the token table, as TNY2 does. A fixed position table (no rotary) adds CTX x D. */
  function roy3ParamEstimate(h) {
    var perLayer = 4 * h.D * h.D + 2 * h.D * h.HID + 2 * h.D;
    var emb = h.VOCAB * h.D, pos = h.useRoPE ? 0 : h.CTX * h.D;
    var heads = h.hasAssistantHeads ? h.assistantOutputs * (h.D + 1) : 0;
    var layers = h.L * perLayer, active = layers;
    if (h.moe) {
      var m = h.moe, nMoe = h.L - m.first;
      var moeLayer = 4 * h.D * h.D + m.experts * h.D + m.experts + m.experts * 2 * h.D * m.expHid + 2 * h.D;
      var moeActive = 4 * h.D * h.D + m.experts * h.D + m.topK * 2 * h.D * m.expHid + 2 * h.D;
      layers = m.first * perLayer + nMoe * moeLayer;
      active = m.first * perLayer + nMoe * moeActive;
    }
    var r = { embedding: emb, positions: pos, layers: layers, heads: heads, total: emb + pos + layers + h.D + heads };
    if (h.moe) r.activeLayers = active;
    return r;
  }

  /* One tokenizer for the engine, the JavaScript trainer and the PyTorch trainer.
     VOCAB 97 (the TNY2 alphabet): printable ASCII is code - 30, a newline or tab is 2 (a space), 1 is the end token.
     any larger VOCAB: raw bytes (0 is padding, 1 the end token, 2..255 the byte itself; a stray 0 or 1 byte becomes a space). */
  function encodeTokens(text, vocab) {
    var s = String(text === undefined || text === null ? "" : text), out = [], i, c;
    if (vocab === 97) {
      for (i = 0; i < s.length; i++) {
        c = s.charCodeAt(i);
        if (c === 10 || c === 9) out.push(2);
        else if (c >= 32 && c <= 126) out.push(c - 30);
      }
      return out;
    }
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i) & 0xFF;
      if (c <= 1) c = 32;
      if (c < vocab) out.push(c);
    }
    return out;
  }

  function decodeTokens(toks, vocab) {
    var out = [], i, t;
    for (i = 0; i < toks.length; i++) {
      t = toks[i];
      if (t <= 1) continue;
      out.push(String.fromCharCode(vocab === 97 ? (t + 30) : t));
    }
    return out.join("");
  }

  /* ======================================================================
     THE ENGINE
     ====================================================================== */
  /* Optional CodeSubwordTokenizer (or anything with encode/decode + vocab[]):
     when set, prime / thinkWithMargin / predictHeads use it; VOCAB should equal
     tokenizer.vocab.length (setTokenizer warns on mismatch after load). null = byte/legacy encodeTokens. */
  function Roy3Model(opts) {
    opts = opts || {};
    this.loaded = false;
    this.meta = null;
    this.kvPrefixLen = 0;
    this.tokenizer = opts.tokenizer || null;
  }

  Roy3Model.prototype.setTokenizer = function (tok) {
    this.tokenizer = tok || null;
    if (this.tokenizer && this.loaded && this.tokenizer.vocab &&
        this.tokenizer.vocab.length !== this.VOCAB &&
        typeof console !== "undefined" && console.warn) {
      console.warn("Roy3Model tokenizer vocab length (" + this.tokenizer.vocab.length +
        ") != model VOCAB (" + this.VOCAB + ")");
    }
    return this;
  };

  Roy3Model.prototype._encode = function (text) {
    if (this.tokenizer) return this.tokenizer.encode(text);
    return encodeTokens(text, this.VOCAB);
  };

  Roy3Model.prototype._decode = function (toks) {
    if (this.tokenizer) return this.tokenizer.decode(toks);
    return decodeTokens(toks, this.VOCAB);
  };

  Roy3Model.prototype._readTable = function (view, buf, byteOffset, off, rows, cols) {
    var scale = new Float32Array(rows), w = new Int8Array(rows * cols), r;
    for (r = 0; r < rows; r++) {
      scale[r] = view.getFloat32(off.v, true);
      off.v += 4;
      w.set(new Int8Array(buf, byteOffset + off.v, cols), r * cols);
      off.v += cols;
    }
    return { scale: scale, w: w, rows: rows, cols: cols };
  };

  Roy3Model.prototype._readGains = function (view, off, n) {
    var g = new Float32Array(n), i;
    for (i = 0; i < n; i++) { g[i] = view.getFloat32(off.v, true); off.v += 4; }
    return g;
  };

  /* On-demand token-embedding row reader (Atomic Engine style).
     Row layout: float32 scale + D int8 weights at byte offset HEADER + tok * (4 + D).
     Keeps only active prompt/decode rows in RAM when VOCAB is large. */
  function StreamingTokenEmb(buf, byteOffset, VOCAB, D, opts) {
    opts = opts || {};
    this.ab = buf;
    this.bo = byteOffset || 0;
    this.VOCAB = VOCAB;
    this.D = D;
    this.stride = 4 + D;
    this.base = opts.headerBytes || HEADER_BYTES;
    this.view = new DataView(buf, byteOffset || 0);
    this.cache = Object.create(null);   /* tok -> { scale, w: Int8Array view or copy } */
    this.maxCached = opts.maxCached || 64;
    this.order = [];
    this.rows = VOCAB;
    this.cols = D;
    /* Compatibility shims used by Roy3Model.step / _matvec: scale[] and w flat Int8Array of active rows only via row(). */
    this.scale = new Float32Array(VOCAB); /* filled on demand; unread rows stay 0 */
    this.w = null;                       /* when streaming, step uses row() instead of flat w */
    this.streaming = true;
    this.stats = { rowReads: 0, cacheHits: 0 };
  }
  StreamingTokenEmb.prototype.row = function (tok) {
    if (tok < 0 || tok >= this.VOCAB) throw new Error("StreamingTokenEmb tok out of range");
    if (this.cache[tok]) {
      this.stats.cacheHits++;
      return this.cache[tok];
    }
    var off = this.bo + this.base + tok * this.stride;
    var scale = this.view.getFloat32(off, true);
    var w = new Int8Array(this.ab, off + 4, this.D);
    var entry = { scale: scale, w: w };
    this.scale[tok] = scale;
    if (this.order.length >= this.maxCached) {
      var drop = this.order.shift();
      delete this.cache[drop];
    }
    this.cache[tok] = entry;
    this.order.push(tok);
    this.stats.rowReads++;
    return entry;
  };
  /* Materialize the full flat table (for parity tests against eager Roy3Model). */
  StreamingTokenEmb.prototype.materialize = function () {
    var w = new Int8Array(this.VOCAB * this.D), r, row;
    for (r = 0; r < this.VOCAB; r++) {
      row = this.row(r);
      w.set(row.w, r * this.D);
      this.scale[r] = row.scale;
    }
    return { scale: this.scale, w: w, rows: this.VOCAB, cols: this.D };
  };

  /* buf: an ArrayBuffer or a typed array. Returns the header (h.VOCAB ...).
     opts.streamEmb = true keeps only on-demand token rows (large VOCAB / potato RAM).
     opts.tokenizer = optional CodeSubwordTokenizer (also set via constructor / setTokenizer).
     When a tokenizer is set, its vocab.length should match the file's VOCAB. */
  Roy3Model.prototype.loadFromArrayBuffer = function (inputBuf, opts) {
    opts = opts || {};
    var ab = inputBuf.buffer ? inputBuf.buffer : inputBuf;
    var bo = inputBuf.byteOffset || 0;
    var bl = inputBuf.byteLength;
    var h = parseRoy3Header(inputBuf);
    var need = roy3FileBytes(h);
    if (bl < need) throw new Error("ROY3 file truncated: expected " + need + " bytes, got " + bl);

    this.meta = h;
    this.VOCAB = h.VOCAB; this.D = h.D; this.L = h.L;
    this.H = h.H; this.HD = h.HD; this.HID = h.HID;
    this.nominalCtx = h.CTX; /* training window; RoPE models auto-expand CTX to safe hardware max */
    this.useRoPE = h.useRoPE; this.hasAssistantHeads = h.hasAssistantHeads; this.NHEADS = h.assistantOutputs;
    this.trainLoops = h.trainLoops || 1;
    this.inferenceLoops = this.trainLoops;
    this._origLoopControl = null;
    this.attDiv = Math.sqrt(this.HD);
    this.streamEmb = !!opts.streamEmb;
    var kdInit = kvDimOf(h);
    if (h.useRoPE && opts.fixedCtx !== true) {
      var hwPlan = probeHardwareMaxCtx({
        L: h.L, loops: this.trainLoops, kvDim: kdInit, HD: h.HD, nominalCtx: h.CTX
      }, opts);
      this.hwContextPlan = hwPlan;
      this.CTX = opts.maxCtx
        ? Math.max(16, Math.min(LIMITS.ctx, opts.maxCtx | 0))
        : hwPlan.maxCtx;
      this.minimumCtx = hwPlan.minimumCtx || this.CTX;
      this.maximumCtx = hwPlan.maximumCtx || this.CTX;
      this.machineClass = hwPlan.machineClass || "";
      this.contextPool = hwPlan.pool || null;
    } else {
      this.CTX = h.CTX;
      this.hwContextPlan = { maxCtx: h.CTX, nominalCtx: h.CTX, reserveBytes: 0, usableBytes: 0 };
    }
    /* Demand-grown physical capacity: start at nominalCtx (instant <1ms load, 0 GB wasted in unit tests,
       exact nominal RoPE for 0..nominalCtx-1) and transparently grow up to this.CTX on demand! */
    var initCap = h.useRoPE ? Math.min(this.CTX, Math.max(h.CTX, 256)) : h.CTX;
    this._kvCap = initCap;
    this._kvHighWater = 0;
    this._autoSketch = opts.autoSketch !== false;
    if (opts.tokenizer) this.setTokenizer(opts.tokenizer);
    else if (this.tokenizer) this.setTokenizer(this.tokenizer);

    var hb = h.headerBytes || HEADER_BYTES;
    var view = new DataView(ab, bo, bl), off = { v: hb }, l;
    this.moe = h.moe || null;
    this.loopx = null;
    this.moeL = [];
    this._passLimit = 0;          /* 0 = run every pass; k > 0 = stop after k passes (halting; set by a policy hook) */
    this._passHook = null;        /* function (uncertainty, p) -> passes for the next generated token (0 = all) */
    this._layerHook = null;       /* optional Plato's Key hook: function (pass, layer, pos, bx) */
    this._uncertainty = { lastMargin: 0 };
    var kd = kvDimOf(h);
    this._kvDim = kd;
    this._gqaNative = !!(h.gqa && kd !== h.D);
    this.relu2 = !!h.relu2;
    if (h.gqa) this._gqaKvHeads = h.gqa.kvHeads;
    if (h.ropeBase) this._ropeTheta = h.ropeBase;
    if (h.engram) this._engramSpec = h.engram;
    if (this.streamEmb) {
      this.emb = new StreamingTokenEmb(ab, bo, h.VOCAB, h.D, { maxCached: opts.embCacheRows || 64, headerBytes: hb });
      this._embBuf = ab; this._embBo = bo;
      off.v = hb + tableBytes(h.VOCAB, h.D);
    } else {
      this.emb = this._readTable(view, ab, bo, off, h.VOCAB, h.D);
    }
    this.pos = h.useRoPE ? null : this._readTable(view, ab, bo, off, h.CTX, h.D);
    this.wq = []; this.wk = []; this.wv = []; this.wo = [];
    this.f1 = []; this.f2 = []; this.g1 = []; this.g2 = [];
    this.kc = []; this.vc = []; this.ks = []; this.vs = [];
    for (l = 0; l < h.L; l++) {
      this.g1.push(this._readGains(view, off, h.D));
      this.wq.push(this._readTable(view, ab, bo, off, h.D, h.D));
      this.wk.push(this._readTable(view, ab, bo, off, kd, h.D));
      this.wv.push(this._readTable(view, ab, bo, off, kd, h.D));
      this.wo.push(this._readTable(view, ab, bo, off, h.D, h.D));
      this.g2.push(this._readGains(view, off, h.D));
      if (h.moe && l >= h.moe.first) {
        var mo = h.moe, ent = { router: null, bias: null, f1: [], f2: [] }, ex;
        ent.router = this._readTable(view, ab, bo, off, mo.experts, h.D);
        ent.bias = this._readGains(view, off, mo.experts);
        for (ex = 0; ex < mo.experts; ex++) {
          ent.f1.push(this._readTable(view, ab, bo, off, mo.expHid, h.D));
          ent.f2.push(this._readTable(view, ab, bo, off, h.D, mo.expHid));
        }
        this.f1.push(null); this.f2.push(null);
        this.moeL.push(ent);
      } else {
        this.f1.push(this._readTable(view, ab, bo, off, h.HID, h.D));
        this.f2.push(this._readTable(view, ab, bo, off, h.D, h.HID));
        this.moeL.push(null);
      }
    }
    if (h.loopx) {
      var defGm = h.loopx.scaleMode >= 3 ? 0.50 : 0.75;
      var scales = new Float32Array(this.trainLoops), pp, gm = h.loopx.gamma !== undefined ? h.loopx.gamma : defGm;
      for (pp = 0; pp < this.trainLoops; pp++) {
        var sm0 = h.loopx.scaleMode;
        scales[pp] = sm0 === 2 ? Math.pow(gm, pp) : ((sm0 === 1 || sm0 === 3 || sm0 === 5) ? 1.0 / Math.sqrt(pp + 1) : 1.0);
      }
      this.loopx = { from: h.loopx.from, to: h.loopx.to, scaleMode: h.loopx.scaleMode, gamma: gm, scales: scales };
    }
    /* One KV bank per (pass, layer): pass k must not overwrite pass 0 at position p.
       Physical backing starts at _kvCap (nominalCtx) and demand-grows up to this.CTX. */
    var totalKV = h.L * (this.trainLoops || 1), vl;
    for (vl = 0; vl < totalKV; vl++) {
      this.kc.push(new Int8Array(initCap * kd));
      this.vc.push(new Int8Array(initCap * kd));
      this.ks.push(new Float32Array(initCap));
      this.vs.push(new Float32Array(initCap));
    }
    this.gf = this._readGains(view, off, h.D);
    if (h.hasAssistantHeads && h.assistantOutputs > 0) {
      this.headW = this._readTable(view, ab, bo, off, h.assistantOutputs, h.D);
      this.headB = this._readGains(view, off, h.assistantOutputs);
      this.headOut = new Float32Array(h.assistantOutputs);
    } else {
      this.headW = null; this.headB = null; this.headOut = new Float32Array(0);
    }
    if (h.engram) {
      var egSlots = h.engram.slots || 256, egDim = h.engram.dim || h.D, es, ei, erow, evec;
      var egVecs = new Array(egSlots);
      for (es = 0; es < egSlots; es++) {
        erow = this._readTable(view, ab, bo, off, 1, egDim);
        evec = new Float32Array(egDim);
        for (ei = 0; ei < egDim; ei++) evec[ei] = erow.w[ei] * erow.scale[0];
        egVecs[es] = evec;
      }
      this.engram = { slots: egSlots, ngram: h.engram.ngram || 2, dim: egDim, vecs: egVecs, scale: 1 };
    }
    this._baseCrc = crc32Bytes(new Uint8Array(ab, bo, off.v));

    /* the sine and cosine of every rotary angle up to initCap (grows via NTK RoPE when p >= _kvCap) */
    if (h.useRoPE) {
      var half = h.HD >> 1, p, i, ropeTh = h.ropeBase || 10000.0;
      this._ropeTheta = ropeTh;
      this._ropeBase = ropeTh;
      this.ropeCos = new Float32Array(initCap * half);
      this.ropeSin = new Float32Array(initCap * half);
      for (p = 0; p < initCap; p++) {
        for (i = 0; i < half; i++) {
          var theta = p * Math.pow(ropeTh, (-2.0 * i) / h.HD);
          this.ropeCos[p * half + i] = Math.cos(theta);
          this.ropeSin[p * half + i] = Math.sin(theta);
        }
      }
    } else {
      this.ropeCos = null; this.ropeSin = null;
    }

    this.bx = new Float32Array(h.D); this.bh = new Float32Array(h.D);
    this.bq = new Float32Array(h.D); this.bt = new Float32Array(h.D);
    this.ba = new Float32Array(h.D); this.bm = new Float32Array(h.HID);
    this.bs = new Float32Array(Math.max(initCap, h.VOCAB));
    this.score = new Float32Array(h.VOCAB);
    if (h.moe) {
      this.bRoute = new Float32Array(h.moe.experts);
      this.bmE = new Float32Array(h.moe.expHid);
      this.btE = new Float32Array(h.D);
      this._selIdx = new Int32Array(h.moe.topK);
      this._selG = new Float64Array(h.moe.topK);
      this.moeUse = [];
      for (l = 0; l < h.L; l++) this.moeUse.push(h.moe && l >= h.moe.first ? new Float64Array(h.moe.experts) : null);
    } else {
      this.bRoute = null; this.bmE = null; this.btE = null; this._selIdx = null; this._selG = null; this.moeUse = null;
    }
    this.kvPrefixLen = 0;
    this.loaded = true;
    return h;
  };

  /* Top-K sparse mixture of experts for layer l: reads this.bh (normed residual), leaves the FFN output in this.bt.
     The router bias only decides WHICH experts are picked (aux-loss-free load balancing); the gate of a picked expert is the
     softmax over the raw router logits of the picked ones. Only the TOPK picked experts' tables are touched. */
  Roy3Model.prototype._moeRoute = function (l) {
    var m = this.moeL[l], cfg = this.moe, NE = cfg.experts, K = cfg.topK;
    var lg = this.bRoute, sel = this._selIdx, gt = this._selG;
    var k, e, j, best, bv, v, taken, mx, sum;
    this._matvec(m.router, this.bh, lg);
    for (k = 0; k < K; k++) {
      best = -1; bv = -1e30;
      for (e = 0; e < NE; e++) {
        taken = false;
        for (j = 0; j < k; j++) if (sel[j] === e) { taken = true; break; }
        if (taken) continue;
        v = lg[e] + m.bias[e];
        if (best < 0 || v > bv) { bv = v; best = e; }
      }
      sel[k] = best;
    }
    mx = -1e30;
    for (k = 0; k < K; k++) if (lg[sel[k]] > mx) mx = lg[sel[k]];
    sum = 0.0;
    for (k = 0; k < K; k++) { gt[k] = Math.exp(lg[sel[k]] - mx); sum += gt[k]; }
    for (k = 0; k < K; k++) gt[k] = gt[k] / sum;      /* gates, summing to 1 */
    for (k = 0; k < K; k++) this.moeUse[l][sel[k]] += 1;   /* load counters (what a trainer or a monitor reads) */
    return K;
  };

  Roy3Model.prototype._moeFfn = function (l) {
    var m = this.moeL[l], cfg = this.moe, K = cfg.topK, D = this.D, EH = cfg.expHid;
    var sel = this._selIdx, gt = this._selG;
    var k, e, i, g;
    this._moeRoute(l);
    for (i = 0; i < D; i++) this.bt[i] = 0.0;
    for (k = 0; k < K; k++) {
      e = sel[k]; g = gt[k];
      this._matvec(m.f1[e], this.bh, this.bmE);
      for (i = 0; i < EH; i++) if (this.bmE[i] < 0) this.bmE[i] = 0;
      this._matvecSparse(m.f2[e], this.bmE, this.btE);
      for (i = 0; i < D; i++) this.bt[i] += g * this.btE[i];
    }
  };

  /* copy the banks of the passes that did not run (halting) from the last pass that visited each layer, so later tokens see
     a full set of per-loop banks: totalKV = L * activeLoops stays true and no bank is left stale at position p */
  Roy3Model.prototype._fillSkippedKV = function (p, nRun) {
    var L = this.L, nLoops = this.inferenceLoops || this.trainLoops || 1, lx = this.loopx, kd = this._kvDim || this.D;
    var pass, l, src, dst, a = p * kd, b = (p + 1) * kd, smelt = !!(lx && lx.to > 0);
    for (pass = nRun; pass < nLoops; pass++) {
      for (l = 0; l < L; l++) {
        if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
        src = (nRun - 1) * L + l;
        if (smelt && nRun - 1 > 0 && (l < lx.from || l >= lx.to)) src = l;
        dst = pass * L + l;
        this.kc[dst].set(this.kc[src].subarray(a, b), a);
        this.vc[dst].set(this.vc[src].subarray(a, b), a);
        this.ks[dst][p] = this.ks[src][p];
        this.vs[dst][p] = this.vs[src][p];
      }
    }
  };

  /* Override loop passes at inference time (e.g. pushing a 3-pass model to 4 or 5 passes with Banach damping).
     Allocates per-(pass, layer) KV banks cleanly without touching base weights. */
  Roy3Model.prototype.setInferenceLoops = function (maxPasses, opts) {
    opts = opts || {};
    if (!this.loaded) throw new Error("Roy3Model.setInferenceLoops: not loaded");
    maxPasses = maxPasses | 0;
    if (maxPasses < 1 || maxPasses > 16) throw new Error("Roy3Model.setInferenceLoops: passes must be 1..16");
    var prevLoops = this.inferenceLoops || this.trainLoops || 1;
    var L = this.L, kd = this._kvDim || this.D, cap = this._kvCap || this.CTX, neededKV = L * maxPasses, vl, l, pass;
    var keep = Math.min(this.kvPrefixLen || 0, cap);
    for (vl = this.kc.length; vl < neededKV; vl++) {
      this.kc.push(new Int8Array(cap * kd));
      this.vc.push(new Int8Array(cap * kd));
      this.ks.push(new Float32Array(cap));
      this.vs.push(new Float32Array(cap));
    }
    if (keep > 0 && maxPasses > prevLoops) {
      var lx0 = this.loopx, smelt0 = !!(lx0 && lx0.to > 0);
      for (pass = prevLoops; pass < maxPasses; pass++) {
        for (l = 0; l < L; l++) {
          if (smelt0 && pass > 0 && (l < lx0.from || l >= lx0.to)) continue;
          var src = (prevLoops - 1) * L + l;
          if (smelt0 && prevLoops - 1 > 0 && (l < lx0.from || l >= lx0.to)) src = l;
          var dst = pass * L + l;
          this.kc[dst].set(this.kc[src].subarray(0, keep * kd), 0);
          this.vc[dst].set(this.vc[src].subarray(0, keep * kd), 0);
          this.ks[dst].set(this.ks[src].subarray(0, keep), 0);
          this.vs[dst].set(this.vs[src].subarray(0, keep), 0);
        }
      }
    }
    this.kc.length = neededKV; this.vc.length = neededKV;
    this.ks.length = neededKV; this.vs.length = neededKV;
    this.inferenceLoops = maxPasses;

    if (opts.banachGamma !== undefined || opts.molaGate !== undefined || opts.scaleMode !== undefined || this.loopx) {
      var from = opts.from !== undefined ? (opts.from | 0) : (this.loopx ? this.loopx.from : 0);
      var to = opts.to !== undefined ? (opts.to | 0) : (this.loopx ? this.loopx.to : 0);
      var sm = opts.scaleMode !== undefined ? (opts.scaleMode | 0) : (this.loopx ? this.loopx.scaleMode : (opts.banachGamma !== undefined ? 2 : 0));
      var defG = sm >= 3 ? 0.50 : 0.75;
      var gm = opts.molaGate !== undefined ? Number(opts.molaGate)
        : (opts.banachGamma !== undefined ? Number(opts.banachGamma) : (this.loopx && this.loopx.gamma !== undefined ? this.loopx.gamma : defG));
      var sc = new Float32Array(maxPasses), pp;
      for (pp = 0; pp < maxPasses; pp++) {
        sc[pp] = sm === 2 ? Math.pow(gm, pp) : ((sm === 1 || sm === 3 || sm === 5) ? 1.0 / Math.sqrt(pp + 1) : 1.0);
      }
      this.loopx = { from: from, to: to, scaleMode: sm, gamma: gm, scales: sc };
    }
    if (this._turbo && typeof this._turbo.onResizeLoops === "function") {
      try { this._turbo.onResizeLoops(maxPasses); } catch (eTl) { /* best-effort */ }
    }
    return maxPasses;
  };

  /* rotate each head's pairs (2i, 2i+1) by the angle of position p */
  Roy3Model.prototype._applyRoPE = function (vec, p, nHeads) {
    var H = nHeads || this.H, HD = this.HD, half = HD >> 1, base = p * half, h, i, ho, a, b, c, s;
    for (h = 0; h < H; h++) {
      ho = h * HD;
      for (i = 0; i < half; i++) {
        c = this.ropeCos[base + i]; s = this.ropeSin[base + i];
        a = vec[ho + 2 * i]; b = vec[ho + 2 * i + 1];
        vec[ho + 2 * i]     = a * c - b * s;
        vec[ho + 2 * i + 1] = a * s + b * c;
      }
    }
  };

  Roy3Model.prototype._matvec = function (t, x, y) {
    var rows = t.rows, cols = t.cols, r, c, s, base, row;
    if (t.streaming) {
      for (r = 0; r < rows; r++) {
        row = t.row(r);
        s = 0.0;
        for (c = 0; c < cols; c++) s += row.w[c] * x[c];
        y[r] = s * row.scale;
      }
      return;
    }
    var w = t.w, sc = t.scale;
    for (r = 0; r < rows; r++) {
      s = 0.0; base = r * cols;
      for (c = 0; c < cols; c++) s += w[base + c] * x[c];
      y[r] = s * sc[r];
    }
    if (t.lora) this._loraAdd(t.lora, x, y, cols, rows);
  };

  /* y += scale * B(Ax). A is rank x cols, B is rows x rank, both float32. Base int8 W is not modified. */
  Roy3Model.prototype._loraAdd = function (lr, x, y, cols, rows) {
    var rank = lr.rank, A = lr.A, B = lr.B, k, c, r, s, ax = this._loraAx;
    if (!ax || ax.length < rank) this._loraAx = ax = new Float32Array(Math.max(64, rank));
    for (k = 0; k < rank; k++) {
      s = 0.0;
      for (c = 0; c < cols; c++) s += A[k * cols + c] * x[c];
      ax[k] = s;
    }
    for (r = 0; r < rows; r++) {
      s = 0.0;
      for (k = 0; k < rank; k++) s += B[r * rank + k] * ax[k];
      y[r] += lr.scale * s;
    }
  };

  /* Drop KV so a mid-chat adapter swap cannot reuse keys written under the previous adapter. */
  Roy3Model.prototype._invalidateKv = function () {
    var i, p, n;
    var dirty = Math.max(this._kvHighWater || 0, this.kvPrefixLen || 0, 1);
    this.kvPrefixLen = 0;
    this._kvHighWater = 0;
    this.loraGen = (this.loraGen || 0) + 1;
    if (this._nmSealed) {
      for (i = 0; i < this._nmSealed.length; i++) this._nmSealed[i] = 0;
    }
    if (!this.ks) return;
    for (i = 0; i < this.ks.length; i++) {
      n = Math.min(this.ks[i].length, dirty);
      for (p = 0; p < n; p++) { this.ks[i][p] = 0; this.vs[i][p] = 0; }
    }
  };

  /* the same product when many entries of x are zero (the output of a ReLU): the zero columns are skipped, the result is identical */
  Roy3Model.prototype._matvecSparse = function (t, x, y) {
    var rows = t.rows, cols = t.cols, w = t.w, sc = t.scale, c, r, k = 0;
    if (!this._nz || this._nz.length < cols) { this._nz = new Int32Array(cols); this._nzv = new Float32Array(cols); }
    var idx = this._nz, val = this._nzv;
    for (c = 0; c < cols; c++) if (x[c] !== 0) { idx[k] = c; val[k] = x[c]; k++; }
    if (k > (cols >> 1)) { this._matvec(t, x, y); return; }
    for (r = 0; r < rows; r++) {
      var s = 0.0, base = r * cols;
      for (c = 0; c < k; c++) s += w[base + idx[c]] * val[c];
      y[r] = s * sc[r];
    }
    if (t.lora) this._loraAdd(t.lora, x, y, cols, rows);
  };

  Roy3Model.prototype._norm = function (x, g, y) {
    var D = this.D, s = 0.0, i;
    for (i = 0; i < D; i++) s += x[i] * x[i];
    var inv = 1.0 / Math.sqrt(s / D + 1e-5);
    for (i = 0; i < D; i++) y[i] = x[i] * inv * g[i];
  };

  /* quantise a vector to int8 with one scale, into dst at dstOff; returns the scale */
  Roy3Model.prototype._store = function (dst, dstOff, src, n) {
    var D = n || this.D, big = 0.0, i, v;
    for (i = 0; i < D; i++) { v = src[i] < 0 ? -src[i] : src[i]; if (v > big) big = v; }
    if (big < 1e-20) big = 1e-20;
    var k = 127.0 / big;
    for (i = 0; i < D; i++) { v = src[i] * k; dst[dstOff + i] = (v < 0 ? v - 0.5 : v + 0.5) | 0; }
    return big / 127.0;
  };

  Roy3Model.prototype._embedInto = function (tok, p, dst) {
    var D = this.D, i, es, row;
    if (this.emb && this.emb.streaming) {
      row = this.emb.row(tok);
      es = row.scale;
      if (this.useRoPE) {
        for (i = 0; i < D; i++) dst[i] = row.w[i] * es;
      } else {
        var pBase = p * D, ps = this.pos.scale[p];
        for (i = 0; i < D; i++) dst[i] = row.w[i] * es + this.pos.w[pBase + i] * ps;
      }
      return;
    }
    var eBase = tok * D;
    es = this.emb.scale[tok];
    if (this.useRoPE) {
      for (i = 0; i < D; i++) dst[i] = this.emb.w[eBase + i] * es;
    } else {
      var pb = p * D, psc = this.pos.scale[p];
      for (i = 0; i < D; i++) dst[i] = this.emb.w[eBase + i] * es + this.pos.w[pb + i] * psc;
    }
  };

  /* one token at position p: fills this.score (the logits for the next token) and, with heads, this.headOut.
     When trainLoops > 1 (loop-pretrained Echo), the same L layers run N times with shared weights. */
  /* needLogits: true (default) | false (skip LM head, leave bx) | "headsOnly" */
  Roy3Model.prototype.step = function (tok, p, needLogits) {
    if (!this.loaded) throw new Error("No ROY3 model loaded");
    if (tok < 0 || tok >= this.VOCAB || p < 0 || p >= this.CTX) throw new Error("ROY3 step out of range");
    if (p >= this._kvCap) this._ensureKvCapacity(p + 1);
    else if (p + 1 > this._kvHighWater) this._kvHighWater = p + 1;
    var D = this.D, L = this.L, H = this.H, HD = this.HD, HID = this.HID, i, j, l, h;
    var kd = this._kvDim || D, kvH = this._gqaKvHeads || H, kvGroup = (H / kvH) | 0;
    var nLoops = this.inferenceLoops || this.trainLoops || 1, pass;
    var nRun = (this._passLimit > 0 && this._passLimit < nLoops) ? this._passLimit : nLoops;
    var lx = this.loopx, lMode = lx ? (lx.scaleMode | 0) : 0;
    var smelt = !!(lx && lx.to > 0 && lMode < 3), moeCfg = this.moe, vsc;
    var uMoltSplit = (lMode === LOOP_SCALE_U_MOLT) ? ((lx && lx.to > 0) ? lx.to : Math.max(1, L >> 1)) : L;
    var molaGate = (lx && lx.gamma !== undefined) ? lx.gamma : 0.50;
    this._lastSkippedLayerRuns = 0;
    this._prevTok = this._lastTok || 0;
    this._lastTok = tok;
    if (this._pointerCopy) this._pointerCopyTrack(tok, p);
    this._embedInto(tok, p, this.bx);

    for (pass = 0; pass < nRun; pass++) {
      /* MoLT-KV restarts secondary passes from clean token embeddings (zero same-pos residual dependency) */
      if (lMode === LOOP_SCALE_MOLT_KV && pass > 0) {
        this._embedInto(tok, p, this.bx);
      }
      vsc = lx ? lx.scales[pass] : 1;
      for (l = 0; l < L; l++) {
        if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
        /* U-MoLT skips readout layers on intermediate memory-construction passes */
        if (lMode === LOOP_SCALE_U_MOLT && pass < nRun - 1 && l >= uMoltSplit) {
          this._lastSkippedLayerRuns++;
          continue;
        }
        if (this._layerHook) this._layerHook(pass, l, p, this.bx);
        var vl = pass * L + l;
        this._norm(this.bx, this.g1[l], this.bh);
        this._matvec(this.wk[l], this.bh, this.bt);
        if (this.useRoPE) this._applyRoPE(this.bt, p, kvH);
        this.ks[vl][p] = this._store(this.kc[vl], p * kd, this.bt, kd);

        this._matvec(this.wv[l], this.bh, this.bt);
        this.vs[vl][p] = this._store(this.vc[vl], p * kd, this.bt, kd);

        this._matvec(this.wq[l], this.bh, this.bq);
        if (this.useRoPE) this._applyRoPE(this.bq, p, H);

        var kcl = this.kc[vl], vcl = this.vc[vl], ksl = this.ks[vl], vsl = this.vs[vl];
        if (this._nmSealed) this._nmSealed[vl * this._nmMaxBlocks + ((p / this._nmCfg.blockSize) | 0)] = 0;
        var useNm = !!(this._nmCfg && p >= this._nmMinPosTrigger);
        if (useNm) this._nmEnsureSealed(vl, p);
        for (h = 0; h < H; h++) {
          var hOff = h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
          if (useNm) {
            var nmMask = this._nmSelectBlocks(vl, p, this.bq, hOff, kvOff);
            var bsSz = this._nmCfg.blockSize, nb = ((p / bsSz) | 0) + 1, bi, jStart, jEnd;
            for (bi = 0; bi < nb; bi++) {
              if (!nmMask[bi]) continue;
              jStart = bi * bsSz;
              jEnd = Math.min(p, jStart + bsSz - 1);
              for (j = jStart; j <= jEnd; j++) {
                if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
                var kpN = j * kd + kvOff, sN = 0.0;
                for (i = 0; i < HD; i++) sN += this.bq[hOff + i] * kcl[kpN + i];
                sN = (sN * ksl[j]) / this.attDiv;
                if (this._yarnMscale && this._yarnMscale !== 1) sN = sN / this._yarnMscale;
                this.bs[j] = sN;
                if (sN > big) big = sN;
              }
            }
            var sumN = 0.0;
            for (bi = 0; bi < nb; bi++) {
              if (!nmMask[bi]) continue;
              jStart = bi * bsSz;
              jEnd = Math.min(p, jStart + bsSz - 1);
              for (j = jStart; j <= jEnd; j++) {
                var diffN = this.bs[j] - big;
                this.bs[j] = diffN < -60 ? 0.0 : Math.exp(diffN);
                sumN += this.bs[j];
              }
            }
            for (i = 0; i < HD; i++) this.ba[hOff + i] = 0.0;
            for (bi = 0; bi < nb; bi++) {
              if (!nmMask[bi]) continue;
              jStart = bi * bsSz;
              jEnd = Math.min(p, jStart + bsSz - 1);
              for (j = jStart; j <= jEnd; j++) {
                if (this.bs[j] === 0.0) continue;
                var vpN = j * kd + kvOff, wgtN = (this.bs[j] * vsl[j]) / sumN;
                for (i = 0; i < HD; i++) this.ba[hOff + i] += wgtN * vcl[vpN + i];
              }
            }
            if (lMode >= 3 && pass > 0) {
              this._molaBlendHead(pass, l, p, hOff, kvOff, lMode === LOOP_SCALE_MOLT_KV, molaGate);
            }
            continue;
          }
          for (j = 0; j <= p; j++) {
            if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
            var kp = j * kd + kvOff, s = 0.0;
            for (i = 0; i < HD; i++) s += this.bq[hOff + i] * kcl[kp + i];
            s = (s * ksl[j]) / this.attDiv;
            if (this._yarnMscale && this._yarnMscale !== 1) s = s / this._yarnMscale;
            this.bs[j] = s;
            if (s > big) big = s;
          }
          var sum = 0.0;
          for (j = 0; j <= p; j++) {
            var diff = this.bs[j] - big;
            this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
            sum += this.bs[j];
          }
          for (i = 0; i < HD; i++) this.ba[hOff + i] = 0.0;
          for (j = 0; j <= p; j++) {
            if (this.bs[j] === 0.0) continue;
            var vp = j * kd + kvOff, wgt = (this.bs[j] * vsl[j]) / sum;
            for (i = 0; i < HD; i++) this.ba[hOff + i] += wgt * vcl[vp + i];
          }
          if (lMode >= 3 && pass > 0) {
            this._molaBlendHead(pass, l, p, hOff, kvOff, lMode === LOOP_SCALE_MOLT_KV, molaGate);
          }
        }
        this._matvec(this.wo[l], this.ba, this.bt);
        if (vsc !== 1) for (i = 0; i < D; i++) this.bt[i] *= vsc;
        for (i = 0; i < D; i++) this.bx[i] += this.bt[i];

        this._norm(this.bx, this.g2[l], this.bh);
        if (moeCfg && this.moeL[l]) {
          this._moeFfn(l);
        } else {
          this._matvec(this.f1[l], this.bh, this.bm);
          for (i = 0; i < HID; i++) {
            if (this.bm[i] < 0) this.bm[i] = 0;
            else if (this.relu2) this.bm[i] = this.bm[i] * this.bm[i];
          }
          if (this.engram && l <= 1) this._engramAdd(l);
          this._matvecSparse(this.f2[l], this.bm, this.bt);
        }
        if (vsc !== 1) for (i = 0; i < D; i++) this.bt[i] *= vsc;
        for (i = 0; i < D; i++) this.bx[i] += this.bt[i];
      }
    }
    if (nRun < nLoops) this._fillSkippedKV(p, nRun);

    if (needLogits === false) return;
    this._norm(this.bx, this.gf, this.bh);
    if (needLogits !== "headsOnly") {
      this._matvec(this.emb, this.bh, this.score);
      if (this._pointerCopy) this._pointerCopyApply(p);
    }
    if (this.headW) {
      this._matvec(this.headW, this.bh, this.headOut);
      for (i = 0; i < this.NHEADS; i++) this.headOut[i] += this.headB[i];
    }
  };

  /* MoLA (Mixture-of-Loops Attention): blends local head output ba[hOff..hOff+HD-1] with
     cross-loop KV memory cached in preceding passes 0..curPass-1 at layer l.
     In MoLT-KV (strictEarlierPos=true), attends strictly to j < p (zero same-position cross-loop dependency). */
  Roy3Model.prototype._molaBlendHead = function (curPass, l, p, hOff, kvOff, strictEarlierPos, gate) {
    var maxJ = strictEarlierPos ? (p - 1) : p;
    if (maxJ < 0 || gate <= 0) return;
    var L = this.L, HD = this.HD, kd = this._kvDim || this.D;
    if (!this._molaAcc || this._molaAcc.length < HD) {
      this._molaAcc = new Float32Array(HD);
      this._molaTmp = new Float32Array(HD);
    }
    var acc = this._molaAcc, tmp = this._molaTmp;
    var mp, i, j, validBanks = 0;
    for (i = 0; i < HD; i++) acc[i] = 0.0;

    for (mp = 0; mp < curPass; mp++) {
      var mvl = mp * L + l;
      var kcm = this.kc[mvl], vcm = this.vc[mvl], ksm = this.ks[mvl], vsm = this.vs[mvl];
      if (!ksm || (ksm[0] === 0 && ksm[maxJ] === 0)) continue;
      var big = -1e30, sum = 0.0;
      for (j = 0; j <= maxJ; j++) {
        if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
        var kp = j * kd + kvOff, s = 0.0;
        for (i = 0; i < HD; i++) s += this.bq[hOff + i] * kcm[kp + i];
        s = (s * ksm[j]) / this.attDiv;
        if (this._yarnMscale && this._yarnMscale !== 1) s = s / this._yarnMscale;
        this.bs[j] = s;
        if (s > big) big = s;
      }
      for (j = 0; j <= maxJ; j++) {
        var diff = this.bs[j] - big;
        this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
        sum += this.bs[j];
      }
      if (sum <= 0) continue;
      for (i = 0; i < HD; i++) tmp[i] = 0.0;
      for (j = 0; j <= maxJ; j++) {
        if (this.bs[j] === 0.0) continue;
        var vp = j * kd + kvOff, wgt = (this.bs[j] * vsm[j]) / sum;
        for (i = 0; i < HD; i++) tmp[i] += wgt * vcm[vp + i];
      }
      for (i = 0; i < HD; i++) acc[i] += tmp[i];
      validBanks++;
    }
    if (validBanks > 0) {
      var invB = 1.0 / validBanks, oneMinusG = 1.0 - gate;
      for (i = 0; i < HD; i++) {
        this.ba[hOff + i] = oneMinusG * this.ba[hOff + i] + gate * (acc[i] * invB);
      }
    }
  };

  /* MoL-Hybrid Single-Traversal Decoder: matches non-looped 1-pass latency by running L layers ONCE per token
     while reading preceding-position memory KV (0..p-1) from bank 1 and updating bank 1 inline for p+1. */
  Roy3Model.prototype.stepMoLHybrid = function (tok, p, needLogits) {
    if (!this.loaded) throw new Error("No ROY3 model loaded");
    var nLoops = this.inferenceLoops || this.trainLoops || 1;
    if (nLoops < 2) return this.step(tok, p, needLogits);
    if (p >= this._kvCap) this._ensureKvCapacity(p + 1);
    else if (p + 1 > this._kvHighWater) this._kvHighWater = p + 1;

    var D = this.D, L = this.L, H = this.H, HD = this.HD, HID = this.HID, i, j, l, h;
    var kd = this._kvDim || D, kvH = this._gqaKvHeads || H, kvGroup = (H / kvH) | 0;
    var molaGate = (this.loopx && this.loopx.gamma !== undefined) ? this.loopx.gamma : 0.50;
    this._prevTok = this._lastTok || 0;
    this._lastTok = tok;
    this._embedInto(tok, p, this.bx);

    for (l = 0; l < L; l++) {
      var vl0 = l, vlMem = L + l;
      this._norm(this.bx, this.g1[l], this.bh);
      this._matvec(this.wk[l], this.bh, this.bt);
      if (this.useRoPE) this._applyRoPE(this.bt, p, kvH);
      this.ks[vl0][p] = this._store(this.kc[vl0], p * kd, this.bt, kd);

      this._matvec(this.wv[l], this.bh, this.bt);
      this.vs[vl0][p] = this._store(this.vc[vl0], p * kd, this.bt, kd);

      this._matvec(this.wq[l], this.bh, this.bq);
      if (this.useRoPE) this._applyRoPE(this.bq, p, H);

      var kcl = this.kc[vl0], vcl = this.vc[vl0], ksl = this.ks[vl0], vsl = this.vs[vl0];
      for (h = 0; h < H; h++) {
        var hOff = h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30, sum = 0.0;
        for (j = 0; j <= p; j++) {
          var kp = j * kd + kvOff, s = 0.0;
          for (i = 0; i < HD; i++) s += this.bq[hOff + i] * kcl[kp + i];
          s = (s * ksl[j]) / this.attDiv;
          this.bs[j] = s;
          if (s > big) big = s;
        }
        for (j = 0; j <= p; j++) {
          var diff = this.bs[j] - big;
          this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
          sum += this.bs[j];
        }
        for (i = 0; i < HD; i++) this.ba[hOff + i] = 0.0;
        for (j = 0; j <= p; j++) {
          if (this.bs[j] === 0.0) continue;
          var vp = j * kd + kvOff, wgt = (this.bs[j] * vsl[j]) / sum;
          for (i = 0; i < HD; i++) this.ba[hOff + i] += wgt * vcl[vp + i];
        }
        /* Read preceding-position memory KV from bank 1 (vlMem) at 0..p-1 */
        if (p > 0 && this.ks[vlMem]) {
          this._molaBlendHead(2, l, p, hOff, kvOff, true, molaGate);
        }
      }
      /* Mirror enriched K/V into memory bank 1 for future positions > p */
      if (this.ks[vlMem]) {
        this.kc[vlMem].set(this.kc[vl0].subarray(p * kd, (p + 1) * kd), p * kd);
        this.vc[vlMem].set(this.vc[vl0].subarray(p * kd, (p + 1) * kd), p * kd);
        this.ks[vlMem][p] = this.ks[vl0][p];
        this.vs[vlMem][p] = this.vs[vl0][p];
      }

      this._matvec(this.wo[l], this.ba, this.bt);
      for (i = 0; i < D; i++) this.bx[i] += this.bt[i];

      this._norm(this.bx, this.g2[l], this.bh);
      this._matvec(this.f1[l], this.bh, this.bm);
      for (i = 0; i < HID; i++) {
        if (this.bm[i] < 0) this.bm[i] = 0;
        else if (this.relu2) this.bm[i] = this.bm[i] * this.bm[i];
      }
      this._matvecSparse(this.f2[l], this.bm, this.bt);
      for (i = 0; i < D; i++) this.bx[i] += this.bt[i];
    }

    if (needLogits === false) return;
    this._norm(this.bx, this.gf, this.bh);
    if (needLogits !== "headsOnly") this._matvec(this.emb, this.bh, this.score);
    if (this.headW) {
      this._matvec(this.headW, this.bh, this.headOut);
      for (i = 0; i < this.NHEADS; i++) this.headOut[i] += this.headB[i];
    }
  };

  Roy3Model.prototype.reset = function () {
    this.kvPrefixLen = 0;
    if (this._nmSealed) {
      for (var i = 0; i < this._nmSealed.length; i++) this._nmSealed[i] = 0;
    }
  };

  /* ======================================================================
     IN-STACK NEAR-MEMORY KV BLOCK SKETCHING (WoW-HBM / Quest style)
     Maintains lazy Int8 per-channel [kMin, kMax] bounding boxes per KV block.
     When p exceeds (sinkBlocks + recentBlocks + topKBlocks) * blockSize,
     each query head scores middle blocks via their 2-byte/dim sketch upper bound
     sum_i max(q_i * kMin_i, q_i * kMax_i) BEFORE touching full token KV rows.
     ====================================================================== */
  Roy3Model.prototype.enableNearMemorySketch = function (opts) {
    opts = opts || {};
    if (!this.loaded) throw new Error("Roy3Model.enableNearMemorySketch: not loaded");
    var bs = Math.max(4, opts.blockSize || 16);
    var topK = opts.topKBlocks !== undefined ? Math.max(1, opts.topKBlocks | 0) : 4;
    var sinks = opts.sinkBlocks !== undefined ? Math.max(0, opts.sinkBlocks | 0) : 1;
    var recent = opts.recentBlocks !== undefined ? Math.max(1, opts.recentBlocks | 0) : 2;
    var kd = this._kvDim || this.D;
    var totalKV = this.kc.length;
    var capCtx = opts.requiredPos ? Math.max(this._kvCap || 256, opts.requiredPos + bs) : Math.max(this._kvCap || 256, Math.min(this.CTX, 16384));
    var maxBlocks = Math.ceil(capCtx / bs) + 2;

    this._nmCfg = { blockSize: bs, topKBlocks: topK, sinkBlocks: sinks, recentBlocks: recent };
    this._nmMaxBlocks = maxBlocks;
    this._nmKd = kd;
    this._nmMinPosTrigger = (sinks + recent + topK) * bs;
    this._nmMin = new Int8Array(totalKV * maxBlocks * kd);
    this._nmMax = new Int8Array(totalKV * maxBlocks * kd);
    this._nmMinSc = new Float32Array(totalKV * maxBlocks);
    this._nmMaxSc = new Float32Array(totalKV * maxBlocks);
    this._nmSealed = new Uint8Array(totalKV * maxBlocks);
    this._nmMaskScratch = new Uint8Array(maxBlocks);
    this._nmScoreScratch = new Float32Array(maxBlocks);
    this._nmIdxScratch = new Int32Array(maxBlocks);
    this._nmFMin = new Float32Array(kd);
    this._nmFMax = new Float32Array(kd);
    this._nmStats = { queries: 0, blocksScored: 0, blocksAttended: 0, blocksSkipped: 0, tokenDotsSaved: 0 };
    return this._nmCfg;
  };

  Roy3Model.prototype.disableNearMemorySketch = function () {
    this._nmCfg = null;
    this._nmSealed = null;
    this._autoSketch = false;
    return this;
  };

  Roy3Model.prototype._nmEnsureSealed = function (vl, p) {
    if (!this._nmCfg) return;
    var kd = this._kvDim || this.D;
    if (kd !== this._nmKd || p >= (this._nmMaxBlocks - 1) * this._nmCfg.blockSize || this.kc.length > (this._nmSealed.length / this._nmMaxBlocks)) {
      this.enableNearMemorySketch({
        blockSize: this._nmCfg.blockSize,
        topKBlocks: this._nmCfg.topKBlocks,
        sinkBlocks: this._nmCfg.sinkBlocks,
        recentBlocks: this._nmCfg.recentBlocks,
        requiredPos: Math.max(this._kvCap || 256, p + 64)
      });
    }
    var bs = this._nmCfg.blockSize;
    var fullBlocks = (p / bs) | 0; /* blocks 0 .. fullBlocks-1 are complete */
    var sealBase = vl * this._nmMaxBlocks;
    var kcl = this.kc[vl], ksl = this.ks[vl];
    var fMin = this._nmFMin, fMax = this._nmFMax;
    var b, t, tStart, tEnd, i, sc, v, a0, a1, absMin, absMax, minSc, maxSc, dstOff, q0, q1;

    for (b = 0; b < fullBlocks; b++) {
      if (this._nmSealed[sealBase + b]) continue;
      for (i = 0; i < kd; i++) { fMin[i] = 1e30; fMax[i] = -1e30; }
      tStart = b * bs;
      tEnd = tStart + bs;
      for (t = tStart; t < tEnd; t++) {
        sc = ksl[t];
        var rowOff = t * kd;
        for (i = 0; i < kd; i++) {
          v = kcl[rowOff + i] * sc;
          if (v < fMin[i]) fMin[i] = v;
          if (v > fMax[i]) fMax[i] = v;
        }
      }
      absMin = 0.0; absMax = 0.0;
      for (i = 0; i < kd; i++) {
        a0 = fMin[i] < 0 ? -fMin[i] : fMin[i]; if (a0 > absMin) absMin = a0;
        a1 = fMax[i] < 0 ? -fMax[i] : fMax[i]; if (a1 > absMax) absMax = a1;
      }
      minSc = absMin > 1e-20 ? (absMin / 127.0) : 1e-20;
      maxSc = absMax > 1e-20 ? (absMax / 127.0) : 1e-20;
      this._nmMinSc[sealBase + b] = minSc;
      this._nmMaxSc[sealBase + b] = maxSc;
      dstOff = (sealBase + b) * kd;
      for (i = 0; i < kd; i++) {
        q0 = Math.floor(fMin[i] / minSc);
        q1 = Math.ceil(fMax[i] / maxSc);
        this._nmMin[dstOff + i] = q0 < -127 ? -127 : (q0 > 127 ? 127 : q0);
        this._nmMax[dstOff + i] = q1 < -127 ? -127 : (q1 > 127 ? 127 : q1);
      }
      this._nmSealed[sealBase + b] = 1;
    }
  };

  Roy3Model.prototype._nmSelectBlocks = function (vl, p, qVec, qOff, kvOff) {
    var cfg = this._nmCfg, bs = cfg.blockSize, HD = this.HD, kd = this._nmKd;
    var nb = ((p / bs) | 0) + 1;
    var mask = this._nmMaskScratch, scores = this._nmScoreScratch, idxs = this._nmIdxScratch;
    var b, i, candCount = 0;
    for (b = 0; b < nb; b++) mask[b] = 0;

    var sinkEnd = Math.min(nb, cfg.sinkBlocks);
    var recStart = Math.max(0, nb - cfg.recentBlocks);
    for (b = 0; b < sinkEnd; b++) mask[b] = 1;
    for (b = recStart; b < nb; b++) mask[b] = 1;

    var sealBase = vl * this._nmMaxBlocks;
    this._nmStats.queries++;
    for (b = sinkEnd; b < recStart; b++) {
      if (mask[b]) continue;
      var minSc = this._nmMinSc[sealBase + b], maxSc = this._nmMaxSc[sealBase + b];
      var skOff = (sealBase + b) * kd + kvOff;
      var sPos = 0.0, sNeg = 0.0, qv;
      for (i = 0; i < HD; i++) {
        qv = qVec[qOff + i];
        if (qv >= 0) sPos += qv * this._nmMax[skOff + i];
        else sNeg += qv * this._nmMin[skOff + i];
      }
      scores[candCount] = sPos * maxSc + sNeg * minSc;
      idxs[candCount] = b;
      candCount++;
    }
    this._nmStats.blocksScored += candCount;

    var take = Math.min(cfg.topKBlocks, candCount), k, bestPos, tmpS, tmpI;
    /* Partial selection sort for top-K (zero allocations!) */
    for (k = 0; k < take; k++) {
      bestPos = k;
      for (i = k + 1; i < candCount; i++) {
        if (scores[i] > scores[bestPos]) bestPos = i;
      }
      if (bestPos !== k) {
        tmpS = scores[k]; scores[k] = scores[bestPos]; scores[bestPos] = tmpS;
        tmpI = idxs[k]; idxs[k] = idxs[bestPos]; idxs[bestPos] = tmpI;
      }
      mask[idxs[k]] = 1;
    }

    var skipped = candCount - take;
    this._nmStats.blocksAttended += (nb - skipped);
    if (skipped > 0) {
      this._nmStats.blocksSkipped += skipped;
      this._nmStats.tokenDotsSaved += skipped * bs;
    }
    return mask;
  };

  /* Register or clear a residual-stream layer hook: fn(pass, layer, pos, bx). Zero cost when null. */
  Roy3Model.prototype.setLayerHook = function (fn) {
    this._layerHook = typeof fn === "function" ? fn : null;
    return this;
  };

  /* Attention sinks stay; a local window drops the middle. Unset window attends to every token. */
  Roy3Model.prototype._keepPos = function (j, p) {
    var win = this.localWindow | 0, sinks = this.sinkTokens | 0;
    if (!win || p < win + sinks) return true;
    if (j < sinks) return true;
    return j > p - win;
  };

  /* Hashed n-gram residual. No matmul. Table is attached, never required on a dense file. */
  Roy3Model.prototype.attachEngram = function (table) {
    this.engram = table || null;
    return this;
  };
  Roy3Model.prototype._engramAdd = function (layer) {
    var eg = this.engram;
    if (!eg || !eg.vecs || !this._lastTok) return;
    var slots = eg.slots || 1;
    var key = ((this._prevTok || 0) * 131 + this._lastTok) & (slots - 1);
    if ((slots & (slots - 1)) !== 0) key = ((this._prevTok || 0) * 131 + this._lastTok) % slots;
    var vec = eg.vecs[key];
    if (!vec) return;
    var i, n = Math.min(vec.length, this.bx.length);
    for (i = 0; i < n; i++) this.bx[i] += vec[i] * (eg.scale || 0.05);
  };

  Roy3Model.prototype.allocStepArena = function () {
    if (!this._arena) this._arena = new ArrayBuffer(Math.max(4096, (this.VOCAB + this.D + this.HID) * 4));
    return this._arena;
  };

  /* NTK-aware RoPE base for extending past the training window.
     base' = 10000 * (newCtx / nominalCtx)^(HD/(HD-2)) */
  function ntkRopeBase(newCtx, nominalCtx, HD, theta) {
    var base = theta || 10000.0;
    var ratio = newCtx / Math.max(1, nominalCtx);
    if (ratio <= 1 || HD <= 2) return base;
    return base * Math.pow(ratio, HD / (HD - 2));
  }

  /* Demand-grow physical KV & RoPE buffers up to this.CTX while re-checking live RAM headroom
     so neither memory exhaustion nor O(N^2) attention ever freezes the host. */
  Roy3Model.prototype._ensureKvCapacity = function (needLen, ropeOpts) {
    needLen = needLen | 0;
    if (needLen <= this._kvCap) {
      if (needLen > this._kvHighWater) this._kvHighWater = needLen;
      return this._kvCap;
    }
    if (needLen > this.CTX) throw new Error("ROY3 step out of range");
    var kd = this._kvDim || this.D, L = this.L, nLoops = this.inferenceLoops || this.trainLoops || 1;
    var livePlan = probeHardwareMaxCtx({
      L: L, loops: nLoops, kvDim: kd, HD: this.HD, nominalCtx: this.nominalCtx || 256
    });
    if (needLen > livePlan.maxCtx && !(ropeOpts && ropeOpts.ignoreHardwareCap)) {
      this.CTX = Math.max(this._kvCap, livePlan.maxCtx);
      if (needLen > this.CTX) {
        throw new Error("ROY3 hardware safety reserve reached at " + this.CTX + " tokens (free RAM buffer protected)");
      }
    }
    var nextCap = Math.max(256, this._kvCap || this.nominalCtx || 256);
    while (nextCap < needLen) {
      nextCap = nextCap < 65536 ? (nextCap * 2) : (nextCap + 65536);
    }
    if (nextCap > this.CTX) nextCap = this.CTX;

    var totalKV = this.kc.length, keep = Math.min(this._kvHighWater || 0, this._kvCap || 0, nextCap);
    var l, oldK, oldV, oldKs, oldVs, newK, newV, newKs, newVs;
    for (l = 0; l < totalKV; l++) {
      oldK = this.kc[l]; oldV = this.vc[l]; oldKs = this.ks[l]; oldVs = this.vs[l];
      newK = new Int8Array(nextCap * kd);
      newV = new Int8Array(nextCap * kd);
      newKs = new Float32Array(nextCap);
      newVs = new Float32Array(nextCap);
      if (keep > 0 && oldK) {
        newK.set(oldK.subarray(0, Math.min(keep * kd, oldK.length)));
        newV.set(oldV.subarray(0, Math.min(keep * kd, oldV.length)));
        newKs.set(oldKs.subarray(0, Math.min(keep, oldKs.length)));
        newVs.set(oldVs.subarray(0, Math.min(keep, oldVs.length)));
      }
      this.kc[l] = newK; this.vc[l] = newV; this.ks[l] = newKs; this.vs[l] = newVs;
    }

    if (this.useRoPE) {
      var th0 = (ropeOpts && ropeOpts.ropeBase) || this._ropeTheta || (this.meta && this.meta.ropeBase) || 10000;
      var half = this.HD >> 1, p, i;
      var base = ntkRopeBase(nextCap, this.nominalCtx, this.HD, th0);
      if (!ropeOpts || ropeOpts.yarn !== false) {
        var yscale = nextCap / Math.max(1, this.nominalCtx);
        if (yscale > 1) this._yarnMscale = 0.1 * Math.log(yscale) + 1;
      }
      this.ropeCos = new Float32Array(nextCap * half);
      this.ropeSin = new Float32Array(nextCap * half);
      this._ropeBase = base;
      for (p = 0; p < nextCap; p++) {
        for (i = 0; i < half; i++) {
          var th = p * Math.pow(base, (-2.0 * i) / this.HD);
          this.ropeCos[p * half + i] = Math.cos(th);
          this.ropeSin[p * half + i] = Math.sin(th);
        }
      }
    }

    if (!this.bs || this.bs.length < Math.max(nextCap, this.VOCAB)) {
      this.bs = new Float32Array(Math.max(nextCap, this.VOCAB));
    }
    this._kvCap = nextCap;
    if (needLen > this._kvHighWater) this._kvHighWater = needLen;

    /* Auto-activate O(N) Near-Memory KV Block Sketching past 4096 tokens so long contexts never freeze CPU threads. */
    if (this._autoSketch && !this._nmCfg && !this.localWindow && nextCap >= Math.max(4096, (this.nominalCtx || 2048) * 2)) {
      this.enableNearMemorySketch({ blockSize: 32, sinkBlocks: 2, recentBlocks: 8, topKBlocks: 16, requiredPos: nextCap });
    }
    if (this._turbo && typeof this._turbo.onResizeContext === "function") {
      try { this._turbo.onResizeContext(this.CTX, nextCap); } catch (eTrCap) { /* best-effort */ }
    }
    return nextCap;
  };

  /* Elastic KV + RoPE resize. FLAG_ROPE models have no fixed position table, so CTX can
     grow/shrink at runtime. Preserves prefix 0..kvPrefixLen when growing; truncates when shrinking. */
  Roy3Model.prototype.resizeContext = function (newCtx, opts) {
    opts = opts || {};
    if (!this.loaded) throw new Error("Roy3Model.resizeContext: not loaded");
    newCtx = newCtx | 0;
    if (newCtx < 16) throw new Error("Roy3Model.resizeContext: CTX must be >= 16");
    if (newCtx > LIMITS.ctx) throw new Error("Roy3Model.resizeContext: CTX above limit");
    if (!this.nominalCtx) this.nominalCtx = this.CTX;
    if (!this.useRoPE && this.pos && newCtx > this.nominalCtx) {
      throw new Error("Roy3Model.resizeContext: non-RoPE model cannot grow past nominal CTX");
    }

    var oldCtx = this.CTX, kd = this._kvDim || this.D, L = this.L, nLoops = this.inferenceLoops || this.trainLoops || 1;
    if (opts.respectHardwareCap && this.useRoPE) {
      var hw = probeHardwareMaxCtx({ L: L, loops: nLoops, kvDim: kd, HD: this.HD, nominalCtx: this.nominalCtx });
      if (newCtx > hw.maxCtx) newCtx = hw.maxCtx;
    }
    /* RoPE-native demand paging by default: when growing logical CTX past 65,536 (e.g. 1,048,576),
       keep initial physical & RoPE cap at nominalCtx (unless already higher) so positions 0..nominalCtx-1
       preserve 100% exact trained RoPE angles (theta=10000, mscale=1) until a contiguous sequence
       actually steps beyond nominalCtx! */
    var ropeNativeDefault = opts.ropeNative !== false && !opts.yarn && !opts.ropeBase;
    var physCap;
    if (newCtx <= 65536 && (!ropeNativeDefault || newCtx <= this.nominalCtx)) {
      physCap = newCtx;
    } else if (ropeNativeDefault && (this.kvPrefixLen || 0) + 64 <= this.nominalCtx && (this._kvHighWater || 0) <= this.nominalCtx) {
      physCap = Math.min(newCtx, Math.max(256, this.nominalCtx));
    } else {
      physCap = newCtx <= 65536 ? newCtx : Math.min(newCtx, Math.max(this._kvCap || 2048, (this.kvPrefixLen || 0) + 1024, 8192));
    }
    var totalKV = L * nLoops, keep = Math.min(this.kvPrefixLen || 0, newCtx - 2, this._kvCap || oldCtx);
    var copyLen = Math.min(Math.max(keep, this._kvHighWater || 0), physCap, this._kvCap || oldCtx);
    var l, a, oldK, oldV, oldKs, oldVs, newK, newV, newKs, newVs;

    for (l = 0; l < totalKV; l++) {
      oldK = this.kc[l]; oldV = this.vc[l]; oldKs = this.ks[l]; oldVs = this.vs[l];
      newK = new Int8Array(physCap * kd);
      newV = new Int8Array(physCap * kd);
      newKs = new Float32Array(physCap);
      newVs = new Float32Array(physCap);
      if (copyLen > 0 && oldK) {
        a = copyLen * kd;
        newK.set(oldK.subarray(0, Math.min(a, oldK.length)));
        newV.set(oldV.subarray(0, Math.min(a, oldV.length)));
        newKs.set(oldKs.subarray(0, Math.min(copyLen, oldKs.length)));
        newVs.set(oldVs.subarray(0, Math.min(copyLen, oldVs.length)));
      }
      this.kc[l] = newK; this.vc[l] = newV; this.ks[l] = newKs; this.vs[l] = newVs;
    }
    this.kvPrefixLen = Math.max(0, keep);
    this._kvCap = physCap;
    this._kvHighWater = Math.min(this._kvHighWater || 0, physCap);

    /* Rebuild RoPE tables up to physCap (RoPE-native exact nominal angles while active sequence <= nominalCtx). */
    if (this.useRoPE) {
      var theta0 = opts.ropeBase || this._ropeTheta || (this.meta && this.meta.ropeBase) || 10000;
      var ropeSpan = ropeNativeDefault ? Math.max(this.nominalCtx, this.kvPrefixLen || 0, this._kvHighWater || 0) : newCtx;
      var half = this.HD >> 1, p, i, base = opts.ropeBase ? Number(opts.ropeBase) : ntkRopeBase(ropeSpan, this.nominalCtx, this.HD, theta0);
      if (opts.yarn || (!ropeNativeDefault && ropeSpan > this.nominalCtx)) {
        var yscale = ropeSpan / Math.max(1, this.nominalCtx);
        this._yarnMscale = yscale <= 1 ? 1 : (0.1 * Math.log(yscale) + 1);
      } else if (ropeSpan <= this.nominalCtx) {
        this._yarnMscale = 1;
      }
      this.ropeCos = new Float32Array(physCap * half);
      this.ropeSin = new Float32Array(physCap * half);
      this._ropeBase = base;
      for (p = 0; p < physCap; p++) {
        for (i = 0; i < half; i++) {
          var theta = p * Math.pow(base, (-2.0 * i) / this.HD);
          this.ropeCos[p * half + i] = Math.cos(theta);
          this.ropeSin[p * half + i] = Math.sin(theta);
        }
      }
    }

    this.bs = new Float32Array(Math.max(physCap, this.VOCAB));
    this.CTX = newCtx;

    /* Notify EvelynTurbo WASM arena if installed. */
    if (this._turbo && typeof this._turbo.onResizeContext === "function") {
      try { this._turbo.onResizeContext(newCtx, physCap); } catch (eTr) { /* best-effort */ }
    }
    if (opts && typeof opts.onResize === "function") {
      try { opts.onResize(newCtx, oldCtx); } catch (eCb) { /* ignore */ }
    }
    return newCtx;
  };

  /* run text through the model after the current prefix and keep it in the cache; returns the new prefix length */
  Roy3Model.prototype.prime = function (text) {
    if (!this.loaded) return 0;
    var toks = this._encode(text), p = this.kvPrefixLen;
    var n = Math.max(0, Math.min(toks.length, (this.CTX - 2) - p));
    if (n > 0) this.prefill(toks, p, n);
    this.kvPrefixLen = p + n;
    return this.kvPrefixLen;
  };

  /* 4-token register-blocked GEMM tile: Y[0..T-1, rows] = X[0..T-1, cols] * W^T.
     Accumulates each token in the exact same c = 0..cols-1 order as _matvec / _matvecSparse,
     so outputs are bit-for-bit identical while cutting weight table memory reads by up to 4x. */
  Roy3Model.prototype._matmulTile = function (t, X, xStride, Y, yStride, T, sparseReLU) {
    var rows = t.rows, cols = t.cols, r, c, q, row;
    if (t.streaming) {
      for (q = 0; q < T; q++) {
        for (r = 0; r < rows; r++) {
          row = t.row(r);
          var ss = 0.0, xo = q * xStride;
          for (c = 0; c < cols; c++) ss += row.w[c] * X[xo + c];
          Y[q * yStride + r] = ss * row.scale;
        }
      }
      return;
    }
    var w = t.w, sc = t.scale, base, wv;
    var qLim = T - 3;
    for (r = 0; r < rows; r++) {
      base = r * cols;
      var sr = sc[r];
      q = 0;
      for (; q < qLim; q += 4) {
        var o0 = q * xStride, o1 = o0 + xStride, o2 = o1 + xStride, o3 = o2 + xStride;
        var s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
        if (sparseReLU) {
          for (c = 0; c < cols; c++) {
            var x0 = X[o0 + c], x1 = X[o1 + c], x2 = X[o2 + c], x3 = X[o3 + c];
            if (x0 === 0 && x1 === 0 && x2 === 0 && x3 === 0) continue;
            wv = w[base + c];
            s0 += wv * x0; s1 += wv * x1; s2 += wv * x2; s3 += wv * x3;
          }
        } else {
          for (c = 0; c < cols; c++) {
            wv = w[base + c];
            s0 += wv * X[o0 + c]; s1 += wv * X[o1 + c]; s2 += wv * X[o2 + c]; s3 += wv * X[o3 + c];
          }
        }
        Y[q * yStride + r] = s0 * sr;
        Y[(q + 1) * yStride + r] = s1 * sr;
        Y[(q + 2) * yStride + r] = s2 * sr;
        Y[(q + 3) * yStride + r] = s3 * sr;
      }
      for (; q < T; q++) {
        var oq = q * xStride, sq = 0.0;
        if (sparseReLU) {
          for (c = 0; c < cols; c++) { var xv = X[oq + c]; if (xv !== 0) sq += w[base + c] * xv; }
        } else {
          for (c = 0; c < cols; c++) sq += w[base + c] * X[oq + c];
        }
        Y[q * yStride + r] = sq * sr;
      }
    }
    if (t.lora) {
      if (!this._tileVecX || this._tileVecX.length < cols) this._tileVecX = new Float32Array(cols);
      if (!this._tileVecY || this._tileVecY.length < rows) this._tileVecY = new Float32Array(rows);
      for (q = 0; q < T; q++) {
        var xSub = X.subarray(q * xStride, q * xStride + cols);
        var ySub = Y.subarray(q * yStride, q * yStride + rows);
        this._loraAdd(t.lora, xSub, ySub, cols, rows);
      }
    }
  };

  /* Compute-bound prefill over tokens[0..count-1] starting at startPos, skipping the LM head.
     Uses 32-token GEMM tiles so Wq/Wk/Wv/Wo/F1/F2 stay hot in L1/L2 across the prompt instead of
     streaming weights per token. Falls back to step(..., false) when custom hooks/turbo/MoE are active. */
  Roy3Model.prototype.prefill = function (tokens, startPos, count) {
    if (!this.loaded) throw new Error("No ROY3 model loaded");
    var p0 = startPos === undefined ? this.kvPrefixLen : (startPos | 0);
    var n = count === undefined ? tokens.length : Math.min(count | 0, tokens.length);
    if (n <= 0) return p0;
    if (p0 < 0 || p0 + n > this.CTX) throw new Error("ROY3 prefill out of range");
    if (p0 + n > this._kvCap) this._ensureKvCapacity(p0 + n);
    else if (p0 + n > this._kvHighWater) this._kvHighWater = p0 + n;

    if (n === 1 || this.step !== Roy3Model.prototype.step || this._layerHook || this._pointerCopy || this.engram || this.moe || (this.loopx && this.loopx.scaleMode >= 3)) {
      var si;
      for (si = 0; si < n; si++) this.step(tokens[si], p0 + si, false);
      return p0 + n;
    }

    var TILE = 32, D = this.D, L = this.L, H = this.H, HD = this.HD, HID = this.HID;
    var kd = this._kvDim || D, kvH = this._gqaKvHeads || H, kvGroup = (H / kvH) | 0;
    var nLoops = this.inferenceLoops || this.trainLoops || 1;
    var nRun = (this._passLimit > 0 && this._passLimit < nLoops) ? this._passLimit : nLoops;
    var lx = this.loopx, smelt = !!(lx && lx.to > 0);

    if (!this._pfX || this._pfX.length < TILE * D) {
      this._pfX = new Float32Array(TILE * D);
      this._pfH = new Float32Array(TILE * D);
      this._pfQ = new Float32Array(TILE * D);
      this._pfA = new Float32Array(TILE * D);
      this._pfT = new Float32Array(TILE * D);
    }
    if (!this._pfKV || this._pfKV.length < TILE * kd) this._pfKV = new Float32Array(TILE * kd);
    if (!this._pfM || this._pfM.length < TILE * HID) this._pfM = new Float32Array(TILE * HID);

    var X = this._pfX, Hbuf = this._pfH, Q = this._pfQ, A = this._pfA, Tbuf = this._pfT, KV = this._pfKV, M = this._pfM;
    var baseIdx = 0, t, i, j, l, h, pass, p, tok, vsc;

    while (baseIdx < n) {
      var T = Math.min(TILE, n - baseIdx);
      for (t = 0; t < T; t++) {
        tok = tokens[baseIdx + t];
        p = p0 + baseIdx + t;
        if (tok < 0 || tok >= this.VOCAB) throw new Error("ROY3 step out of range");
        this._prevTok = this._lastTok || 0;
        this._lastTok = tok;
        this._embedInto(tok, p, X.subarray(t * D, (t + 1) * D));
      }

      for (pass = 0; pass < nRun; pass++) {
        vsc = lx ? lx.scales[pass] : 1;
        for (l = 0; l < L; l++) {
          if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
          var vl = pass * L + l;

          for (t = 0; t < T; t++) {
            this._norm(X.subarray(t * D, (t + 1) * D), this.g1[l], Hbuf.subarray(t * D, (t + 1) * D));
          }

          /* Batched K, V, Q projections across all T tokens */
          this._matmulTile(this.wk[l], Hbuf, D, KV, kd, T, false);
          for (t = 0; t < T; t++) {
            p = p0 + baseIdx + t;
            var kSlice = KV.subarray(t * kd, (t + 1) * kd);
            if (this.useRoPE) this._applyRoPE(kSlice, p, kvH);
            this.ks[vl][p] = this._store(this.kc[vl], p * kd, kSlice, kd);
            if (this._nmSealed) this._nmSealed[vl * this._nmMaxBlocks + ((p / this._nmCfg.blockSize) | 0)] = 0;
          }

          this._matmulTile(this.wv[l], Hbuf, D, KV, kd, T, false);
          for (t = 0; t < T; t++) {
            p = p0 + baseIdx + t;
            this.vs[vl][p] = this._store(this.vc[vl], p * kd, KV.subarray(t * kd, (t + 1) * kd), kd);
          }

          this._matmulTile(this.wq[l], Hbuf, D, Q, D, T, false);
          if (this.useRoPE) {
            for (t = 0; t < T; t++) this._applyRoPE(Q.subarray(t * D, (t + 1) * D), p0 + baseIdx + t, H);
          }

          /* Causal attention per token in the tile against quantized KV[0..p] */
          var kcl = this.kc[vl], vcl = this.vc[vl], ksl = this.ks[vl], vsl = this.vs[vl];
          for (t = 0; t < T; t++) {
            p = p0 + baseIdx + t;
            var qBase = t * D, aBase = t * D;
            for (h = 0; h < H; h++) {
              var hOff = qBase + h * HD, aOff = aBase + h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
              for (j = 0; j <= p; j++) {
                if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
                var kp = j * kd + kvOff, s = 0.0;
                for (i = 0; i < HD; i++) s += Q[hOff + i] * kcl[kp + i];
                s = (s * ksl[j]) / this.attDiv;
                if (this._yarnMscale && this._yarnMscale !== 1) s = s / this._yarnMscale;
                this.bs[j] = s;
                if (s > big) big = s;
              }
              var sum = 0.0;
              for (j = 0; j <= p; j++) {
                var diff = this.bs[j] - big;
                this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
                sum += this.bs[j];
              }
              for (i = 0; i < HD; i++) A[aOff + i] = 0.0;
              for (j = 0; j <= p; j++) {
                if (this.bs[j] === 0.0) continue;
                var vp = j * kd + kvOff, wgt = (this.bs[j] * vsl[j]) / sum;
                for (i = 0; i < HD; i++) A[aOff + i] += wgt * vcl[vp + i];
              }
            }
          }

          /* Batched O projection + residual */
          this._matmulTile(this.wo[l], A, D, Tbuf, D, T, false);
          for (t = 0; t < T * D; t++) X[t] += (vsc !== 1 ? Tbuf[t] * vsc : Tbuf[t]);

          /* Batched MLP (F1 -> ReLU/ReLU^2 -> sparse F2) + residual */
          for (t = 0; t < T; t++) {
            this._norm(X.subarray(t * D, (t + 1) * D), this.g2[l], Hbuf.subarray(t * D, (t + 1) * D));
          }
          this._matmulTile(this.f1[l], Hbuf, D, M, HID, T, false);
          for (t = 0; t < T * HID; t++) {
            if (M[t] < 0) M[t] = 0;
            else if (this.relu2) M[t] = M[t] * M[t];
          }
          this._matmulTile(this.f2[l], M, HID, Tbuf, D, T, true);
          for (t = 0; t < T * D; t++) X[t] += (vsc !== 1 ? Tbuf[t] * vsc : Tbuf[t]);
        }
      }

      if (nRun < nLoops) {
        for (t = 0; t < T; t++) this._fillSkippedKV(p0 + baseIdx + t, nRun);
      }
      baseIdx += T;
    }

    var lastOff = ((n - 1) % TILE) * D;
    for (i = 0; i < D; i++) this.bx[i] = X[lastOff + i];
    return p0 + n;
  };

  /* Deterministic 128-bit Rademacher hyperplane SimHash projection of a continuous vector.
     Maps any D-dim vector into 4 uint32 words (16 bytes) where Pr[bit_b(u)==bit_b(v)] = 1 - theta/pi,
     so cosine similarity maps monotonically to XOR + popcnt32 Hamming similarity in .eshf shelves. */
  function projectBinary128(vec, out4, outOff, seed) {
    var D = vec.length, b, w, i, acc, s0 = (seed === undefined ? 0x9E3779B9 : seed) >>> 0;
    outOff = outOff || 0;
    for (w = 0; w < 4; w++) {
      var word = 0;
      for (b = 0; b < 32; b++) {
        var bitIdx = (w << 5) + b;
        var st = (s0 ^ ((bitIdx + 1) * 0x85EBCA6B)) >>> 0;
        acc = 0.0;
        for (i = 0; i < D; i++) {
          /* xorshift32 step per dimension -> deterministic +-1 Rademacher sign without allocation */
          st ^= (st << 13); st = st >>> 0;
          st ^= (st >>> 17);
          st ^= (st << 5);  st = st >>> 0;
          acc += (st & 1) ? vec[i] : -vec[i];
        }
        if (acc >= 0) word |= (1 << b);
      }
      out4[outOff + w] = word >>> 0;
    }
    return out4;
  }

  function cosineSimilarity(a, b) {
    var n = Math.min(a.length, b.length), dot = 0.0, na = 0.0, nb = 0.0, i;
    for (i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    var denom = Math.sqrt(na) * Math.sqrt(nb);
    return denom > 1e-20 ? dot / denom : 0.0;
  }

  /* Single-forward-pass dense + 128-bit binary embedding (Qwen3-Embedding [EOS] architecture):
     runs batched prefill over input tokens + [EOS] (tok 1) with needLogits = false (skipping the
     VOCAB x D LM head), takes the final RMSNormed hidden state (with optional Matryoshka dims),
     L2-normalizes it, and packs a 128-bit binary signature for .eshf / SemanticSimHashCache.
     Preserves this.kvPrefixLen so back-to-back embed() calls never pollute each other. */
  Roy3Model.prototype.embed = function (input, opts) {
    if (!this.loaded) throw new Error("Roy3Model not loaded");
    opts = opts || {};
    var savedPrefix = this.kvPrefixLen;
    var savedPassLimit = this._passLimit;
    this._passLimit = 0;
    var toks = (typeof input === "string" || input === null || input === undefined)
      ? this._encode(input)
      : input;
    var p = savedPrefix;
    var maxPrompt = Math.max(0, (this.CTX - 1) - p);
    var n = Math.min(toks.length, maxPrompt);
    if (n > 0) p = this.prefill(toks, p, n);
    /* Append [EOS] token (id 1) and run final forward step WITHOUT LM head */
    this.step(1, p, false);
    this._norm(this.bx, this.gf, this.bh);
    this._passLimit = savedPassLimit;
    this.kvPrefixLen = savedPrefix;

    var dims = opts.dims ? Math.max(1, Math.min(this.D, opts.dims | 0)) : this.D;
    var vec = new Float32Array(dims), normSq = 0.0, i;
    for (i = 0; i < dims; i++) { vec[i] = this.bh[i]; normSq += vec[i] * vec[i]; }
    var invNorm = normSq > 1e-24 ? (1.0 / Math.sqrt(normSq)) : 0.0;
    if (opts.normalize !== false && invNorm > 0) {
      for (i = 0; i < dims; i++) vec[i] *= invNorm;
    }
    var sig128 = new Uint32Array(4);
    projectBinary128(vec, sig128, 0, opts.seed);
    return {
      vector: vec,
      sig128: sig128,
      dims: dims,
      tokensProcessed: n + 1,
      skippedLmHeadFlops: 2 * this.D * this.VOCAB
    };
  };

  function window95Bounds(ctxLen) {
    var c = Math.max(4, ctxLen | 0);
    var ctx95 = Math.max(2, Math.floor(c * 0.95));
    if (ctx95 >= c) ctx95 = c - 1;
    return { ctx95: ctx95, rem5: Math.max(1, c - ctx95) };
  }

  function condenseOverflowTokens(overflowIds, targetLen) {
    var cap = Math.max(1, targetLen | 0);
    var n = overflowIds ? overflowIds.length : 0;
    if (n === 0) return [];
    var i;
    if (n <= cap) {
      var cp = new Array(n);
      for (i = 0; i < n; i++) {
        var cv = overflowIds[i] | 0;
        cp[i] = cv > 1 ? cv : 32;
      }
      return cp;
    }
    var spanW = cap >= 8 ? Math.min(4, Math.max(1, Math.floor(cap / 8))) : 1;
    var nGroups = Math.max(1, Math.floor(cap / spanW));
    var out = [], seen = Object.create(null);
    for (var g = 0; g < nGroups; g++) {
      var regLo = Math.floor((g * n) / nGroups);
      var regHi = Math.floor(((g + 1) * n) / nGroups);
      if (regHi <= regLo) regHi = Math.min(n, regLo + 1);
      var w = Math.min(spanW, regHi - regLo, cap - out.length);
      if (w <= 0) break;
      var maxStart = Math.max(regLo, regHi - w);
      var bestPos = regLo;
      if (g === nGroups - 1 && maxStart > regLo) {
        bestPos = maxStart;
      } else {
        var stride = Math.max(1, Math.floor((maxStart - regLo) / 16));
        var bestSc = -1;
        for (var pos = regLo; pos <= maxStart; pos += stride) {
          var sc = 0;
          for (var k = 0; k < w; k++) {
            var tk = overflowIds[pos + k] | 0;
            sc += tk <= 32 ? 0 : (tk >= 256 ? 4 : (((tk >= 48 && tk <= 57) || (tk >= 65 && tk <= 90) || (tk >= 97 && tk <= 122) || tk === 95) ? 3 : (tk < 127 ? 2 : 1)));
          }
          if (!seen[overflowIds[pos]] && overflowIds[pos] > 32) sc += 2;
          if (sc > bestSc) { bestSc = sc; bestPos = pos; }
        }
      }
      seen[overflowIds[bestPos]] = 1;
      for (var c2 = 0; c2 < w; c2++) {
        var tv = overflowIds[bestPos + c2] | 0;
        out.push(tv > 1 ? tv : 32);
      }
      if (out.length >= cap) break;
    }
    while (out.length < cap) {
      var midIdx = Math.floor(n / 3) + (out.length % Math.max(1, Math.floor(n / 3)));
      var mv = overflowIds[Math.min(n - 1, midIdx)] | 0;
      out.push(mv > 1 ? mv : 32);
    }
    return out.slice(0, cap);
  }

  function preparePromptForWindow(rawIds, ctxLen, opts) {
    opts = opts || {};
    var b = window95Bounds(ctxLen);
    var ctx95 = b.ctx95, rem5 = b.rem5;
    var nRaw = rawIds ? rawIds.length : 0;
    var clean = new Array(nRaw);
    for (var i = 0; i < nRaw; i++) {
      var tid = rawIds[i] | 0;
      clean[i] = tid > 1 ? tid : 32;
    }
    if (nRaw < ctx95) {
      return {
        ids: clean,
        windowCase: "under_95",
        ctx95: ctx95,
        rem5: rem5,
        submittedTokens: nRaw,
        uncondensedTokens: nRaw,
        overflowTokens: 0,
        condensedTokens: 0,
        answerBudget: Math.max(0, (ctxLen | 0) - nRaw)
      };
    }
    if (nRaw === ctx95) {
      return {
        ids: clean,
        windowCase: "at_95",
        ctx95: ctx95,
        rem5: rem5,
        submittedTokens: nRaw,
        uncondensedTokens: nRaw,
        overflowTokens: 0,
        condensedTokens: 0,
        answerBudget: rem5
      };
    }
    var head95 = clean.slice(0, ctx95);
    var overflow = clean.slice(ctx95);
    var reserveGen = opts.reserveGen !== false;
    var condBudget = reserveGen ? Math.max(1, Math.min(overflow.length, Math.max(1, Math.floor(rem5 / 2)))) : rem5;
    var condensed = condenseOverflowTokens(overflow, condBudget);
    var joined = head95.concat(condensed);
    return {
      ids: joined,
      windowCase: "past_95",
      ctx95: ctx95,
      rem5: rem5,
      submittedTokens: nRaw,
      uncondensedTokens: ctx95,
      overflowTokens: overflow.length,
      condensedTokens: condensed.length,
      answerBudget: Math.max(0, (ctxLen | 0) - joined.length)
    };
  }

  /* Reads input after the current prefix, then writes up to maxChars tokens. Returns { text, minMargin, avgMargin, steps, headsRaw, headsProb }:
     the margin of a step is the best score minus the second best (a model that is unsure has a small one); the heads are read at the end token,
     before any token is written, and headsProb is their sigmoid. The cache after the call holds the input and the output. */
  Roy3Model.prototype.thinkWithMargin = function (input, maxChars, opts) {
    if (!this.loaded) throw new Error("Roy3Model not loaded");
    opts = opts || {};
    var rawToks = Array.isArray(input) ? input : this._encode(input), p = this.kvPrefixLen, i;
    this._passLimit = 0;   /* the prompt always runs every pass: its banks are what later tokens read */
    var oneBody = opts.oneBody === true;
    var availCtx = Math.max(4, this.CTX - p - (oneBody ? 0 : 1));
    var prep = preparePromptForWindow(rawToks, availCtx, { reserveGen: maxChars !== 0 });
    var toks = prep.ids;
    var nPrompt = Math.max(0, Math.min(toks.length, availCtx));
    if (oneBody) {
      if (nPrompt === 0) {
        this.step(32, p++, maxChars === 0 ? "headsOnly" : true);
      } else {
        if (nPrompt > 1) p = this.prefill(toks, p, nPrompt - 1);
        this.step(toks[nPrompt - 1], p++, maxChars === 0 ? "headsOnly" : true);
      }
    } else {
      if (nPrompt > 0) p = this.prefill(toks, p, nPrompt);
      this.step(1, p++, maxChars === 0 ? "headsOnly" : true);
    }

    var headsRaw = [], headsProb = [];
    for (i = 0; i < this.NHEADS; i++) {
      var hv = this.headOut[i];
      headsRaw.push(hv);
      headsProb.push(1.0 / (1.0 + Math.exp(-Math.max(-30, Math.min(30, hv)))));
    }

    var outToks = [], minMargin = 1e9, sumMargin = 0, steps = 0;
    var reqMax = maxChars === undefined ? 32 : maxChars;
    var capMax = prep.windowCase === "at_95" ? Math.min(reqMax, prep.rem5) : reqMax;
    var limit = Math.min(this.CTX, p + capMax);
    for (; p < limit; p++) {
      var best = 0, second = 1, sc = this.score;
      if (sc[1] > sc[0]) { best = 1; second = 0; }
      for (i = 2; i < this.VOCAB; i++) {
        var s = sc[i];
        if (s > sc[best]) { second = best; best = i; }
        else if (s > sc[second]) { second = i; }
      }
      var margin = sc[best] - sc[second];
      this._uncertainty.lastMargin = margin;
      if (margin < minMargin) minMargin = margin;
      sumMargin += margin; steps++;
      if (best <= 1) break;
      outToks.push(best);
      if (this._passHook) this._passLimit = this._passHook(this._uncertainty, p) | 0;
      this.step(best, p);
    }
    this._passLimit = 0;
    return {
      text: this._decode(outToks),
      minMargin: steps ? minMargin : 0,
      avgMargin: steps ? sumMargin / steps : 0,
      steps: steps,
      headsRaw: headsRaw,
      headsProb: headsProb,
      windowCase: prep.windowCase,
      submittedTokens: prep.submittedTokens,
      condensedTokens: prep.condensedTokens
    };
  };

  /* 2026-11-30 One-Body Continuation API: prefills input whole (<95% untouched, ==95% + 5% answer,
     >95% condensed overflow) with zero end-token splitting the prompt body before generation. */
  Roy3Model.prototype.continueBody = function (input, maxChars, opts) {
    var o = {};
    if (opts) for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    o.oneBody = true;
    return this.thinkWithMargin(input, maxChars, o);
  };

  Roy3Model.prototype.think = function (input, creativity, maxChars) {
    return this.thinkWithMargin(input, maxChars === undefined ? 48 : maxChars).text;
  };

  /* the assistant heads for a prompt with no generation at all: one pass over the prompt. Same result object as thinkWithMargin with no text.
     Like thinkWithMargin it starts after the current prefix (reset() for none, an imported KV31 for a cartridge) and leaves the prefix as it was,
     so two calls in a row do not see each other. */
  Roy3Model.prototype.predictHeads = function (input) {
    return this.thinkWithMargin(input, 0);
  };

  /* ======================================================================
     SELF-SPECULATIVE MTP-4 + stepBatch4 PARALLEL VERIFIER LOOP
     1. stepBatch4(batchToks, startPos, needLogits): evaluates up to 4 causal tokens
        [t0, t1, t2, t3] at positions [startPos .. startPos + B - 1] in a SINGLE weight
        sweep (_matmulTile / WASM SIMD b4 / Ternary Batch4), returning exact per-lane
        logit views [S0..S_{B-1}] and optional MTP head views [H0..H_{B-1}].
     2. thinkMtpBatch4(input, maxChars, opts): drafts up to 3 tokens ahead using
        (a) native ROY3 MTP heads (when NHEADS >= VOCAB),
        (b) zero-FLOP online prompt/history n-gram & suffix drafter, or
        (c) 1-pass early-exit self-draft on multi-loop models,
        then verifies [curTok, d1, d2, d3] in ONE stepBatch4 weight sweep.
        100% lossless greedy equivalence: produces the exact same text, steps,
        minMargin, avgMargin, final score, and KV state as thinkWithMargin!
     ====================================================================== */
  Roy3Model.prototype._ensureBatch4Scratch = function () {
    var D = this.D, HID = this.HID, VOCAB = this.VOCAB, kd = this._kvDim || D, nh = Math.max(1, this.NHEADS || 0);
    if (!this._b4X || this._b4X.length < 4 * D) {
      this._b4X = new Float32Array(4 * D);
      this._b4H = new Float32Array(4 * D);
      this._b4Q = new Float32Array(4 * D);
      this._b4A = new Float32Array(4 * D);
      this._b4T = new Float32Array(4 * D);
    }
    if (!this._b4KV || this._b4KV.length < 4 * kd) this._b4KV = new Float32Array(4 * kd);
    if (!this._b4M || this._b4M.length < 4 * HID) this._b4M = new Float32Array(4 * HID);
    if (!this._b4ScoresFlat || this._b4ScoresFlat.length < 4 * VOCAB) {
      this._b4ScoresFlat = new Float32Array(4 * VOCAB);
      this._b4ScoreViews = [
        this._b4ScoresFlat.subarray(0, VOCAB),
        this._b4ScoresFlat.subarray(VOCAB, 2 * VOCAB),
        this._b4ScoresFlat.subarray(2 * VOCAB, 3 * VOCAB),
        this._b4ScoresFlat.subarray(3 * VOCAB, 4 * VOCAB)
      ];
    }
    if (this.NHEADS > 0 && (!this._b4HeadsFlat || this._b4HeadsFlat.length < 4 * nh)) {
      this._b4HeadsFlat = new Float32Array(4 * nh);
      this._b4HeadViews = [
        this._b4HeadsFlat.subarray(0, nh),
        this._b4HeadsFlat.subarray(nh, 2 * nh),
        this._b4HeadsFlat.subarray(2 * nh, 3 * nh),
        this._b4HeadsFlat.subarray(3 * nh, 4 * nh)
      ];
    }
  };

  Roy3Model.prototype.stepBatch4 = function (batchToks, startPos, needLogits) {
    if (!this.loaded) throw new Error("No ROY3 model loaded");
    var B = Math.min(4, batchToks ? batchToks.length : 0);
    if (B <= 0) return { count: 0, scores: [], heads: [] };
    var p0 = startPos | 0;
    if (p0 < 0 || p0 + B > this.CTX) throw new Error("ROY3 stepBatch4 out of range");
    if (p0 + B > this._kvCap) this._ensureKvCapacity(p0 + B);
    else if (p0 + B > this._kvHighWater) this._kvHighWater = p0 + B;
    this._ensureBatch4Scratch();

    var t, i, j, l, h, pass, p, tok;
    /* Fallback to sequential step() when B === 1 or stateful token hooks are active */
    if (B === 1 || this._layerHook || this._pointerCopy || this.engram || this.moe || (this.loopx && this.loopx.scaleMode >= 3)) {
      for (t = 0; t < B; t++) {
        this.step(batchToks[t], p0 + t, needLogits);
        if (needLogits !== false && needLogits !== "headsOnly") {
          this._b4ScoreViews[t].set(this.score);
        }
        if (needLogits !== false && this.NHEADS > 0) {
          this._b4HeadViews[t].set(this.headOut);
        }
      }
      return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };
    }

    var D = this.D, L = this.L, H = this.H, HD = this.HD, HID = this.HID, VOCAB = this.VOCAB;
    var kd = this._kvDim || D, kvH = this._gqaKvHeads || H, kvGroup = (H / kvH) | 0;
    var nLoops = this.inferenceLoops || this.trainLoops || 1;
    var nRun = (this._passLimit > 0 && this._passLimit < nLoops) ? this._passLimit : nLoops;
    var lx = this.loopx, smelt = !!(lx && lx.to > 0), vsc;

    var X = this._b4X, Hbuf = this._b4H, Q = this._b4Q, A = this._b4A, Tbuf = this._b4T, KV = this._b4KV, M = this._b4M;
    for (t = 0; t < B; t++) {
      tok = batchToks[t];
      p = p0 + t;
      if (tok < 0 || tok >= VOCAB) throw new Error("ROY3 stepBatch4 tok out of range");
      this._prevTok = this._lastTok || 0;
      this._lastTok = tok;
      this._embedInto(tok, p, X.subarray(t * D, (t + 1) * D));
    }

    for (pass = 0; pass < nRun; pass++) {
      vsc = lx ? lx.scales[pass] : 1;
      for (l = 0; l < L; l++) {
        if (smelt && pass > 0 && (l < lx.from || l >= lx.to)) continue;
        var vl = pass * L + l;
        for (t = 0; t < B; t++) {
          this._norm(X.subarray(t * D, (t + 1) * D), this.g1[l], Hbuf.subarray(t * D, (t + 1) * D));
        }

        this._matmulTile(this.wk[l], Hbuf, D, KV, kd, B, false);
        for (t = 0; t < B; t++) {
          p = p0 + t;
          var kSl = KV.subarray(t * kd, (t + 1) * kd);
          if (this.useRoPE) this._applyRoPE(kSl, p, kvH);
          this.ks[vl][p] = this._store(this.kc[vl], p * kd, kSl, kd);
          if (this._nmSealed) this._nmSealed[vl * this._nmMaxBlocks + ((p / this._nmCfg.blockSize) | 0)] = 0;
        }

        this._matmulTile(this.wv[l], Hbuf, D, KV, kd, B, false);
        for (t = 0; t < B; t++) {
          p = p0 + t;
          this.vs[vl][p] = this._store(this.vc[vl], p * kd, KV.subarray(t * kd, (t + 1) * kd), kd);
        }

        this._matmulTile(this.wq[l], Hbuf, D, Q, D, B, false);
        if (this.useRoPE) {
          for (t = 0; t < B; t++) this._applyRoPE(Q.subarray(t * D, (t + 1) * D), p0 + t, H);
        }

        var kcl = this.kc[vl], vcl = this.vc[vl], ksl = this.ks[vl], vsl = this.vs[vl];
        for (t = 0; t < B; t++) {
          p = p0 + t;
          var qBase = t * D, aBase = t * D;
          var useNm = !!(this._nmCfg && p >= this._nmMinPosTrigger);
          if (useNm) this._nmEnsureSealed(vl, p);
          for (h = 0; h < H; h++) {
            var hOff = qBase + h * HD, aOff = aBase + h * HD, kvOff = ((h / kvGroup) | 0) * HD, big = -1e30;
            if (useNm) {
              var nmMask = this._nmSelectBlocks(vl, p, Q, hOff, kvOff);
              var bsSz = this._nmCfg.blockSize, nb = ((p / bsSz) | 0) + 1, bi, jStart, jEnd;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
                  var kpN = j * kd + kvOff, sN = 0.0;
                  for (i = 0; i < HD; i++) sN += Q[hOff + i] * kcl[kpN + i];
                  sN = (sN * ksl[j]) / this.attDiv;
                  if (this._yarnMscale && this._yarnMscale !== 1) sN = sN / this._yarnMscale;
                  this.bs[j] = sN;
                  if (sN > big) big = sN;
                }
              }
              var sumN = 0.0;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  var diffN = this.bs[j] - big;
                  this.bs[j] = diffN < -60 ? 0.0 : Math.exp(diffN);
                  sumN += this.bs[j];
                }
              }
              for (i = 0; i < HD; i++) A[aOff + i] = 0.0;
              for (bi = 0; bi < nb; bi++) {
                if (!nmMask[bi]) continue;
                jStart = bi * bsSz; jEnd = Math.min(p, jStart + bsSz - 1);
                for (j = jStart; j <= jEnd; j++) {
                  if (this.bs[j] === 0.0) continue;
                  var vpN = j * kd + kvOff, wgtN = (this.bs[j] * vsl[j]) / sumN;
                  for (i = 0; i < HD; i++) A[aOff + i] += wgtN * vcl[vpN + i];
                }
              }
              continue;
            }
            for (j = 0; j <= p; j++) {
              if (this.localWindow && !this._keepPos(j, p)) { this.bs[j] = -1e30; continue; }
              var kp = j * kd + kvOff, s = 0.0;
              for (i = 0; i < HD; i++) s += Q[hOff + i] * kcl[kp + i];
              s = (s * ksl[j]) / this.attDiv;
              if (this._yarnMscale && this._yarnMscale !== 1) s = s / this._yarnMscale;
              this.bs[j] = s;
              if (s > big) big = s;
            }
            var sum = 0.0;
            for (j = 0; j <= p; j++) {
              var diff = this.bs[j] - big;
              this.bs[j] = diff < -60 ? 0.0 : Math.exp(diff);
              sum += this.bs[j];
            }
            for (i = 0; i < HD; i++) A[aOff + i] = 0.0;
            for (j = 0; j <= p; j++) {
              if (this.bs[j] === 0.0) continue;
              var vp = j * kd + kvOff, wgt = (this.bs[j] * vsl[j]) / sum;
              for (i = 0; i < HD; i++) A[aOff + i] += wgt * vcl[vp + i];
            }
          }
        }

        this._matmulTile(this.wo[l], A, D, Tbuf, D, B, false);
        for (t = 0; t < B * D; t++) X[t] += (vsc !== 1 ? Tbuf[t] * vsc : Tbuf[t]);

        for (t = 0; t < B; t++) {
          this._norm(X.subarray(t * D, (t + 1) * D), this.g2[l], Hbuf.subarray(t * D, (t + 1) * D));
        }
        this._matmulTile(this.f1[l], Hbuf, D, M, HID, B, false);
        for (t = 0; t < B * HID; t++) {
          if (M[t] < 0) M[t] = 0;
          else if (this.relu2) M[t] = M[t] * M[t];
        }
        this._matmulTile(this.f2[l], M, HID, Tbuf, D, B, true);
        for (t = 0; t < B * D; t++) X[t] += (vsc !== 1 ? Tbuf[t] * vsc : Tbuf[t]);
      }
    }

    if (nRun < nLoops) {
      for (t = 0; t < B; t++) this._fillSkippedKV(p0 + t, nRun);
    }

    var lastOff = (B - 1) * D;
    for (i = 0; i < D; i++) this.bx[i] = X[lastOff + i];
    if (needLogits === false) return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };

    for (t = 0; t < B; t++) {
      this._norm(X.subarray(t * D, (t + 1) * D), this.gf, Hbuf.subarray(t * D, (t + 1) * D));
    }
    this.bh.set(Hbuf.subarray(lastOff, lastOff + D));

    if (needLogits !== "headsOnly") {
      this._matmulTile(this.emb, Hbuf, D, this._b4ScoresFlat, VOCAB, B, false);
      this.score.set(this._b4ScoreViews[B - 1]);
    }
    if (this.headW) {
      this._matmulTile(this.headW, Hbuf, D, this._b4HeadsFlat, this.NHEADS, B, false);
      for (t = 0; t < B; t++) {
        var hv = this._b4HeadViews[t];
        for (i = 0; i < this.NHEADS; i++) hv[i] += this.headB[i];
      }
      this.headOut.set(this._b4HeadViews[B - 1]);
    }
    return { count: B, scores: this._b4ScoreViews, heads: this._b4HeadViews || [] };
  };

  /* Helper: pick greedy best token + margin from a logit slice [off .. off + VOCAB - 1]. */
  function argmaxAndMargin(arr, off, VOCAB) {
    var best = 0, second = 1, i, s;
    var s0 = arr[off], s1 = arr[off + 1];
    if (s1 > s0) { best = 1; second = 0; }
    for (i = 2; i < VOCAB; i++) {
      s = arr[off + i];
      if (s > arr[off + best]) { second = best; best = i; }
      else if (s > arr[off + second]) { second = i; }
    }
    return { best: best, second: second, margin: arr[off + best] - arr[off + second] };
  }

  /* Confidence-tiered zero-FLOP token-ID 16/8/4/3/2-gram suffix & chain drafter for self-speculative MTP-4.
     Tiers max draft depth by suffix match order (16/8/4-gram -> full maxK, 3-gram -> <=2, 2-gram -> <=1)
     so cold/unseen zones never waste multi-lane verification passes on low-order n-gram collisions. */
  function TokenRingDrafter(seedTokens) {
    this.hist = [];
    this.hex = Object.create(null);
    this.oct = Object.create(null);
    this.quad = Object.create(null);
    this.tri = Object.create(null);
    this.bi = Object.create(null);
    if (seedTokens && seedTokens.length) this.ingest(seedTokens);
  }
  TokenRingDrafter.prototype._spanKey = function (endExclusive, len) {
    var s = "", j;
    for (j = endExclusive - len; j < endExclusive; j++) {
      s += (j > endExclusive - len ? ":" : "") + this.hist[j];
    }
    return s;
  };
  TokenRingDrafter.prototype._indexAt = function (i) {
    var c = this.hist[i];
    if (c <= 1 || i < 1) return;
    var b = this.hist[i - 1];
    /* Keep an earlier occurrence if it has >=3 continuation tokens and the new one is at the very tail */
    if (this.bi[b] === undefined || i - this.bi[b] > 4) this.bi[b] = i;
    if (i >= 2) {
      var a = this.hist[i - 2];
      var tk = a + ":" + b;
      if (this.tri[tk] === undefined || i - this.tri[tk] > 4) this.tri[tk] = i;
      if (i >= 3) {
        var z = this.hist[i - 3];
        var qk = z + ":" + a + ":" + b;
        if (this.quad[qk] === undefined || i - this.quad[qk] > 4) this.quad[qk] = i;
        if (i >= 7) {
          var ok8 = this._spanKey(i, 7);
          this.oct[ok8] = i;
          if (i >= 15) {
            this.hex[this._spanKey(i, 15)] = i;
          }
        }
      }
    }
  };
  TokenRingDrafter.prototype.ingest = function (toks) {
    var i, n = toks.length, baseLen = this.hist.length;
    for (i = 0; i < n; i++) this.hist.push(toks[i] | 0);
    for (i = Math.max(1, baseLen); i < this.hist.length; i++) this._indexAt(i);
  };
  TokenRingDrafter.prototype.pushOne = function (tok) {
    this.hist.push(tok | 0);
    this._indexAt(this.hist.length - 1);
  };
  TokenRingDrafter.prototype._lookupTiered = function (n) {
    var idx = -1;
    if (n >= 15) {
      var h16 = this.hex[this._spanKey(n, 15)];
      if (h16 !== undefined && h16 < n) return { idx: h16, tier: 16 };
    }
    if (n >= 7) {
      var h8 = this.oct[this._spanKey(n, 7)];
      if (h8 !== undefined && h8 < n) return { idx: h8, tier: 8 };
    }
    var z = n >= 3 ? this.hist[n - 3] : -1;
    var a = n >= 2 ? this.hist[n - 2] : -1;
    var b = this.hist[n - 1];
    if (z >= 0 && a >= 0) {
      var h4 = this.quad[z + ":" + a + ":" + b];
      if (h4 !== undefined && h4 < n) return { idx: h4, tier: 4 };
    }
    if (a >= 0) {
      var h3 = this.tri[a + ":" + b];
      if (h3 !== undefined && h3 < n) return { idx: h3, tier: 3 };
    }
    var h2 = this.bi[b];
    if (h2 !== undefined && h2 < n) return { idx: h2, tier: 2 };
    return { idx: idx, tier: 0 };
  };
  TokenRingDrafter.prototype._lookupNext = function (z, a, b, n) {
    var idx = -1;
    if (z >= 0 && a >= 0) {
      var h4 = this.quad[z + ":" + a + ":" + b];
      if (h4 !== undefined && h4 < n) idx = h4;
    }
    if (idx < 0 && a >= 0) {
      var h3 = this.tri[a + ":" + b];
      if (h3 !== undefined && h3 < n) idx = h3;
    }
    if (idx < 0) {
      var h2 = this.bi[b];
      if (h2 !== undefined && h2 < n) idx = h2;
    }
    return idx;
  };
  TokenRingDrafter.prototype.propose = function (maxK) {
    var n = this.hist.length, out = [], k;
    if (n < 1 || maxK <= 0) return out;
    var hit = this._lookupTiered(n);
    var idx = hit.idx;
    if (idx < 0) return out;
    /* Tiered draft horizon: high-order matches draft full maxK; low-order matches stay conservative. */
    var capK = hit.tier >= 4 ? maxK : (hit.tier === 3 ? Math.min(maxK, 2) : Math.min(maxK, 1));
    var z = n >= 3 ? this.hist[n - 3] : -1;
    var a = n >= 2 ? this.hist[n - 2] : -1;
    var b = this.hist[n - 1];
    for (k = 0; k < capK; k++) {
      var cand;
      if (idx + k < n) {
        cand = this.hist[idx + k];
      } else {
        var nextIdx = this._lookupNext(z, a, b, n);
        if (nextIdx < 0) break;
        idx = nextIdx - k;
        cand = this.hist[nextIdx];
      }
      if (cand === undefined || cand <= 1) break;
      out.push(cand);
      z = a; a = b; b = cand;
    }
    return out;
  };

  /* Attach or synthesize K (1..3) Multi-Token Prediction (MTP) heads onto a loaded Roy3Model
     from an example token sequence / corpus (or ridge-copied shifted token projections),
     turning headOut into [K * VOCAB] future-token (+2..+1+K) predictors for zero-pass drafting! */
  Roy3Model.prototype.attachMtpHeads = function (headTable, headBias) {
    if (!this.loaded) throw new Error("Roy3Model.attachMtpHeads: not loaded");
    if (!headTable || headTable.cols !== this.D || (headTable.rows % this.VOCAB) !== 0) {
      throw new Error("Roy3Model.attachMtpHeads: headTable must have cols=D and rows=K*VOCAB");
    }
    this.headW = headTable;
    this.headB = headBias || new Float32Array(headTable.rows);
    this.NHEADS = headTable.rows;
    this.hasAssistantHeads = true;
    this.headOut = new Float32Array(this.NHEADS);
    this._b4HeadsFlat = null;
    if (this._turbo && this._turbo.pinHeadTable) {
      try { this._turbo.pinHeadTable(this.headW); } catch (ePin) { /* optional WASM pin */ }
    }
    return (this.NHEADS / this.VOCAB) | 0;
  };

  /* Self-Speculative MTP-4 Decode with stepBatch4 parallel verification.
     Guarantees 100% exact greedy parity with thinkWithMargin (text, steps, minMargin,
     avgMargin, KV cache, and final score), plus telemetry in res.mtpStats:
       { weightSweeps, stepCallsSaved, draftedTokens, acceptedTokens, bonusTokens, speedupRatio }. */
  Roy3Model.prototype.thinkMtpBatch4 = function (input, maxChars, opts) {
    if (!this.loaded) throw new Error("Roy3Model not loaded");
    opts = opts || {};
    if (this._passHook || (typeof this._rng === "function")) {
      var fb = this.thinkWithMargin(input, maxChars);
      fb.mtpStats = { weightSweeps: fb.steps, stepCallsSaved: 0, draftedTokens: 0, acceptedTokens: 0, bonusTokens: 0, speedupRatio: 1 };
      return fb;
    }

    var VOCAB = this.VOCAB, ctxNow = this.CTX | 0;
    var rawToksB4 = Array.isArray(input) ? input : this._encode(input), p = this.kvPrefixLen, i;
    var prepB4 = preparePromptForWindow(rawToksB4, Math.max(4, (ctxNow - 1) - p), { reserveGen: maxChars !== 0 });
    var toks = prepB4.ids;
    this._passLimit = 0;
    var nPrompt = Math.max(0, Math.min(toks.length, (ctxNow - 1) - p));
    if (nPrompt > 0) p = this.prefill(toks, p, nPrompt);
    this.step(1, p++, maxChars === 0 ? "headsOnly" : true);

    var headsRaw = [], headsProb = [];
    for (i = 0; i < this.NHEADS; i++) {
      var hv = this.headOut[i];
      headsRaw.push(hv);
      headsProb.push(1.0 / (1.0 + Math.exp(-Math.max(-30, Math.min(30, hv)))));
    }

    var maxGen = maxChars === undefined ? 32 : maxChars;
    var limit = Math.min(ctxNow, p + maxGen);
    if (maxGen === 0 || p >= limit) {
      return {
        text: "", minMargin: 0, avgMargin: 0, steps: 0, headsRaw: headsRaw, headsProb: headsProb,
        mtpStats: { weightSweeps: 0, stepCallsSaved: 0, draftedTokens: 0, acceptedTokens: 0, bonusTokens: 0, speedupRatio: 1 }
      };
    }

    var maxDraft = opts.maxDraft !== undefined ? Math.max(0, Math.min(3, opts.maxDraft | 0)) : 3;
    var mtpSlices = (opts.useMtpHeads !== false && this.headW && this.NHEADS >= VOCAB && (this.NHEADS % VOCAB) === 0)
      ? Math.min(3, (this.NHEADS / VOCAB) | 0)
      : 0;
    var mtpMarginGate = opts.mtpMarginGate !== undefined ? Number(opts.mtpMarginGate) : 0.15;
    var mtpDraftsTried = 0, mtpDraftsAccepted = 0;

    var seedToks = opts.corpus ? this._encode(opts.corpus).concat(toks) : toks.slice(0);
    var ring = opts.useNgramDraft !== false ? new TokenRingDrafter(seedToks) : null;
    var curHeadVec = mtpSlices > 0 ? new Float32Array(this.headOut) : null;

    var outToks = [], minMargin = 1e9, sumMargin = 0, steps = 0;
    var weightSweeps = 0, serialEquivalentSteps = 0, draftedTokens = 0, acceptedTokens = 0, bonusTokens = 0;

    /* Token 1 from the prompt's [EOS] step */
    var am0 = argmaxAndMargin(this.score, 0, VOCAB);
    this._uncertainty.lastMargin = am0.margin;
    minMargin = am0.margin;
    sumMargin += am0.margin;
    steps++;
    if (am0.best <= 1) {
      return {
        text: "", minMargin: minMargin, avgMargin: sumMargin, steps: steps, headsRaw: headsRaw, headsProb: headsProb,
        mtpStats: { weightSweeps: 0, stepCallsSaved: 0, draftedTokens: 0, acceptedTokens: 0, bonusTokens: 0, speedupRatio: 1 }
      };
    }
    outToks.push(am0.best);
    var curTok = am0.best;
    if (ring) ring.pushOne(curTok);

    var batchBuf = [0, 0, 0, 0];
    while (p < limit) {
      var remSteps = limit - p;
      var wantK = Math.min(maxDraft, remSteps - 1);
      var drafts = [];

      /* Source 1: Native ROY3 MTP heads (zero extra transformer passes!) */
      if (wantK > 0 && mtpSlices > 0 && curHeadVec) {
        var allowMtp = opts.forceMtpHeads || mtpDraftsTried < 6 || (mtpDraftsAccepted / Math.max(1, mtpDraftsTried)) >= 0.25;
        if (allowMtp) {
          for (var ms = 0; ms < Math.min(wantK, mtpSlices); ms++) {
            var hm = argmaxAndMargin(curHeadVec, ms * VOCAB, VOCAB);
            if (!opts.forceMtpHeads && hm.margin < mtpMarginGate) break;
            if (hm.best <= 1) break;
            drafts.push(hm.best);
          }
        }
      }

      /* Source 2: Zero-FLOP online prompt/corpus/output n-gram suffix drafter */
      var fromMtp = drafts.length;
      if (drafts.length < wantK && ring) {
        var ng = ring.propose(wantK - drafts.length);
        if (drafts.length === 0) drafts = ng;
      }

      /* Source 3: Optional 1-pass early-exit self-draft on multi-loop models (inferenceLoops >= 3) */
      var nLoopsNow = this.inferenceLoops || this.trainLoops || 1;
      if (drafts.length === 0 && wantK > 0 && opts.earlyExitDraft && nLoopsNow >= 3) {
        var savedLim = this._passLimit;
        this._passLimit = 1;
        var tmpTok = curTok, dp;
        for (dp = 0; dp < wantK; dp++) {
          this.step(tmpTok, p + dp, true);
          var dm = argmaxAndMargin(this.score, 0, VOCAB);
          if (dm.best <= 1) break;
          drafts.push(dm.best);
          tmpTok = dm.best;
        }
        this._passLimit = savedLim;
      }

      var K = drafts.length;
      if (K === 0) {
        /* Single-token fallback: zero wasted lanes when no confident draft exists */
        this.step(curTok, p, true);
        weightSweeps++;
        serialEquivalentSteps++;
        p++;
        if (curHeadVec && this.headOut.length >= mtpSlices * VOCAB) curHeadVec.set(this.headOut);
        if (p >= limit) break;
        var am1 = argmaxAndMargin(this.score, 0, VOCAB);
        this._uncertainty.lastMargin = am1.margin;
        if (am1.margin < minMargin) minMargin = am1.margin;
        sumMargin += am1.margin;
        steps++;
        if (am1.best <= 1) break;
        outToks.push(am1.best);
        curTok = am1.best;
        if (ring) ring.pushOne(curTok);
        continue;
      }

      /* Parallel Batch-4 Verification: sweep every weight matrix ONCE for [curTok, d1..dK]! */
      batchBuf[0] = curTok;
      for (i = 0; i < K; i++) batchBuf[i + 1] = drafts[i];
      var bSlice = batchBuf.slice(0, 1 + K);
      var bRes = this.stepBatch4(bSlice, p, true);
      weightSweeps++;
      draftedTokens += K;
      if (fromMtp > 0) mtpDraftsTried += fromMtp;

      /* Lane 0 (curTok at p) is always committed */
      p++;
      serialEquivalentSteps++;
      var stopGen = false, allMatched = true, j;

      for (j = 0; j < K; j++) {
        var scView = bRes.scores[j];
        var am = argmaxAndMargin(scView, 0, VOCAB);
        this._uncertainty.lastMargin = am.margin;
        if (am.margin < minMargin) minMargin = am.margin;
        sumMargin += am.margin;
        steps++;

        if (am.best <= 1) {
          this.score.set(scView);
          if (curHeadVec && bRes.heads && bRes.heads[j]) curHeadVec.set(bRes.heads[j]);
          stopGen = true;
          allMatched = false;
          break;
        }

        outToks.push(am.best);
        if (ring) ring.pushOne(am.best);

        if (am.best === drafts[j]) {
          /* Draft j matched! Lane j+1 already computed the exact KV and logits at position p! */
          acceptedTokens++;
          if (j < fromMtp) mtpDraftsAccepted++;
          p++;
          serialEquivalentSteps++;
        } else {
          /* Mismatch at draft j: keep verified replacement am.best as curTok for position p */
          curTok = am.best;
          this.score.set(scView);
          if (curHeadVec && bRes.heads && bRes.heads[j]) curHeadVec.set(bRes.heads[j]);
          allMatched = false;
          break;
        }
      }

      if (stopGen) break;

      if (allMatched) {
        /* All K drafts matched! Lane K sits at p-1 and ALREADY computed bonus token logits S_K! */
        var lastSc = bRes.scores[K];
        this.score.set(lastSc);
        if (curHeadVec && bRes.heads && bRes.heads[K]) curHeadVec.set(bRes.heads[K]);
        if (p >= limit) break;

        var amBonus = argmaxAndMargin(lastSc, 0, VOCAB);
        this._uncertainty.lastMargin = amBonus.margin;
        if (amBonus.margin < minMargin) minMargin = amBonus.margin;
        sumMargin += amBonus.margin;
        steps++;
        if (amBonus.best <= 1) break;
        outToks.push(amBonus.best);
        bonusTokens++;
        curTok = amBonus.best;
        if (ring) ring.pushOne(curTok);
      }
    }

    this._lastTok = outToks.length ? outToks[outToks.length - 1] : 1;
    this._passLimit = 0;
    var savedCalls = Math.max(0, serialEquivalentSteps - weightSweeps);
    return {
      text: this._decode(outToks),
      minMargin: steps ? minMargin : 0,
      avgMargin: steps ? sumMargin / steps : 0,
      steps: steps,
      headsRaw: headsRaw,
      headsProb: headsProb,
      mtpStats: {
        weightSweeps: weightSweeps,
        serialSteps: serialEquivalentSteps,
        stepCallsSaved: savedCalls,
        draftedTokens: draftedTokens,
        acceptedTokens: acceptedTokens,
        bonusTokens: bonusTokens,
        speedupRatio: weightSweeps > 0 ? Number((serialEquivalentSteps / weightSweeps).toFixed(2)) : 1
      }
    };
  };

  /* KV31 cache of the first seqLen positions: "KV31", D u16, totalKV u16, len u32,
     then for each virtual layer (pass * L + l) and position: ks f32, K int8[D], vs f32, V int8[D].
     When trainLoops === 1, totalKV === L (exact backward compatibility with older caches). */
  Roy3Model.prototype.exportKVCache = function (seqLen) {
    seqLen = Math.max(0, Math.min(seqLen | 0, this.CTX));
    var totalKV = this.L * (this.inferenceLoops || this.trainLoops || 1);
    var perToken = 4 + this.D;
    var buf = new ArrayBuffer(12 + totalKV * seqLen * 2 * perToken);
    var view = new DataView(buf);
    view.setUint8(0, 75); view.setUint8(1, 86); view.setUint8(2, 51); view.setUint8(3, 49);
    view.setUint16(4, this.D, true);
    view.setUint16(6, totalKV, true);
    view.setUint32(8, seqLen, true);
    var off = 12, l, t;
    for (l = 0; l < totalKV; l++) {
      for (t = 0; t < seqLen; t++) {
        view.setFloat32(off, this.ks[l][t], true); off += 4;
        new Int8Array(buf, off, this.D).set(this.kc[l].subarray(t * this.D, (t + 1) * this.D)); off += this.D;
        view.setFloat32(off, this.vs[l][t], true); off += 4;
        new Int8Array(buf, off, this.D).set(this.vc[l].subarray(t * this.D, (t + 1) * this.D)); off += this.D;
      }
    }
    return new Uint8Array(buf);
  };

  Roy3Model.prototype.importKVCache = function (u8) {
    var ab = u8.buffer ? u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) : u8;
    if (ab.byteLength < 12) throw new Error("KV31 cache too short");
    var view = new DataView(ab);
    if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== "KV31") throw new Error("Not a KV31 file");
    var d = view.getUint16(4, true), l = view.getUint16(6, true), len = view.getUint32(8, true);
    var totalKV = this.L * (this.inferenceLoops || this.trainLoops || 1);
    /* Accept older L-layer caches when trainLoops === 1, or matching totalKV. */
    if (d !== this.D || (l !== totalKV && l !== this.L)) throw new Error("KV31 dimensions mismatch");
    if (len > this.CTX) throw new Error("KV31 longer than context");
    if (len > this._kvCap) this._ensureKvCapacity(len);
    else if (len > this._kvHighWater) this._kvHighWater = len;
    if (ab.byteLength < 12 + l * len * 2 * (4 + d)) throw new Error("KV31 truncated");
    var off = 12, layer, t;
    for (layer = 0; layer < l; layer++) {
      for (t = 0; t < len; t++) {
        this.ks[layer][t] = view.getFloat32(off, true); off += 4;
        this.kc[layer].set(new Int8Array(ab, off, d), t * d); off += d;
        this.vs[layer][t] = view.getFloat32(off, true); off += 4;
        this.vc[layer].set(new Int8Array(ab, off, d), t * d); off += d;
      }
    }
    this.kvPrefixLen = len;
    return len;
  };

  /* ======================================================================
     BITCOS: presence bitmap + sign stream ternary table (about 1 + density bits per weight; density 0.485 -> 1.485 bpw)
     Row r: the presence words say which columns hold a weight (1 = non-zero); the sign stream holds one bit for each non-zero of
     the table in row order (1 = minus). The product walks the set bits with ctz32, so zero weights cost nothing.
     packBitcosTable(table, opts): table = { rows, cols, w: Int8Array, scale: Float32Array }.
       opts.density: share of weights kept per row, the largest |w| first (default 0.485); null / 0 keeps every non-zero (use it for a
       table that is already ternary). The kept weights are +-1 and the row scale becomes scale[r] * mean |w| of the kept ones.
     ====================================================================== */
  function packBitcosTable(t, opts) {
    opts = opts || {};
    var rows = t.rows, cols = t.cols, words = (cols + 31) >>> 5, r, c, k, n;
    var density = opts.density === undefined ? 0.485 : opts.density;
    var pres = new Uint32Array(rows * words), nzOff = new Int32Array(rows + 1), scale = new Float32Array(rows);
    var signRows = [], total = 0, base, a, idx, keep, sumAbs, cmp = function (i, j) {
      var ai = cur[i] < 0 ? -cur[i] : cur[i], aj = cur[j] < 0 ? -cur[j] : cur[j];
      if (ai !== aj) return aj - ai;
      return i - j;
    };
    var cur = null, signBits;
    for (r = 0; r < rows; r++) {
      base = r * cols;
      cur = t.w.subarray(base, base + cols);
      idx = [];
      if (density && density > 0) {
        for (c = 0; c < cols; c++) if (cur[c] !== 0) idx.push(c);
        idx.sort(cmp);
        n = Math.round(density * cols);
        if (n < idx.length) idx.length = n;
        idx.sort(function (i, j) { return i - j; });
      } else {
        for (c = 0; c < cols; c++) if (cur[c] !== 0) idx.push(c);
      }
      sumAbs = 0;
      signBits = [];
      for (k = 0; k < idx.length; k++) {
        c = idx[k]; a = cur[c];
        sumAbs += a < 0 ? -a : a;
        pres[r * words + (c >>> 5)] |= (1 << (c & 31));
        signBits.push(a < 0 ? 1 : 0);
      }
      for (k = 0; k < words; k++) pres[r * words + k] = pres[r * words + k] >>> 0;
      scale[r] = idx.length ? t.scale[r] * (sumAbs / idx.length) : 0;
      nzOff[r] = total;
      signRows.push(signBits);
      total += idx.length;
    }
    nzOff[rows] = total;
    var signs = new Uint32Array((total + 31) >>> 5), pos = 0, sb;
    for (r = 0; r < rows; r++) {
      sb = signRows[r];
      for (k = 0; k < sb.length; k++, pos++) if (sb[k]) signs[pos >>> 5] |= (1 << (pos & 31));
    }
    for (k = 0; k < signs.length; k++) signs[k] = signs[k] >>> 0;
    var cells = rows * cols;
    return {
      rows: rows, cols: cols, words: words, pres: pres, signs: signs, nzOff: nzOff, scale: scale, nnz: total,
      bitsPerWeight: cells ? (cells + total) / cells : 0,
      bytes: pres.byteLength + signs.byteLength + 4 * rows + 4 * (rows + 1)
    };
  }

  /* y = B x for a BITCOS table (x is a Float32Array / Array of length cols) */
  function matvecBitcos(t, x, y) {
    var rows = t.rows, words = t.words, pres = t.pres, signs = t.signs, nz = t.nzOff, sc = t.scale;
    var r, wd, m, c, k, s, rb;
    for (r = 0; r < rows; r++) {
      s = 0.0; k = nz[r]; rb = r * words;
      for (wd = 0; wd < words; wd++) {
        m = pres[rb + wd];
        while (m !== 0) {
          c = (wd << 5) + ctz32(m);
          if ((signs[k >>> 5] >>> (k & 31)) & 1) s -= x[c]; else s += x[c];
          k++;
          m = (m & (m - 1)) >>> 0;
        }
      }
      y[r] = s * sc[r];
    }
  }

  /* ======================================================================
     PrefixKVTree: a radix tree of KV31 / KV3G prefix slices (shared prompts are stored once)
     Each node owns the KV of the token positions its edge covers, as a DELTA (positions start .. start + edge.length - 1 of
     every per-loop bank, totalKV = L * trainLoops banks), so two prompts that share a system prefix share its bytes.
     insert(model, tokens, len): record the first len positions that are in the model's banks now.
     match(tokens): { len } the longest stored prefix. restore(model, tokens): copy it back into the banks, set kvPrefixLen.
     Works for the plain engine (kvDim = D) and for evelyn_turbo (kvDim = the GQA width) through model._kvDim.
     ====================================================================== */
  function PrefixKVTree(opts) {
    opts = opts || {};
    this.maxNodes = opts.maxNodes || 256;
    this.root = { parent: null, edge: [], start: 0, delta: null, children: {}, last: 0 };
    this.count = 1; this.tick = 0; this.inserted = 0; this.banks = 0; this.kd = 0;
    this.adapterHash = opts.adapterHash || "base";
  }
  PrefixKVTree.prototype._capture = function (model, a, b) {
    var kd = model._kvDim || model.D, banks = model.kc.length, vl;
    var d = { n: b - a, kc: [], vc: [], ks: [], vs: [] };
    this.banks = banks; this.kd = kd;
    for (vl = 0; vl < banks; vl++) {
      d.kc.push(new Int8Array(model.kc[vl].subarray(a * kd, b * kd)));
      d.vc.push(new Int8Array(model.vc[vl].subarray(a * kd, b * kd)));
      d.ks.push(new Float32Array(model.ks[vl].subarray(a, b)));
      d.vs.push(new Float32Array(model.vs[vl].subarray(a, b)));
    }
    return d;
  };
  PrefixKVTree.prototype._slice = function (d, from, to) {
    var kd = this.kd, o = { n: to - from, kc: [], vc: [], ks: [], vs: [] }, vl;
    for (vl = 0; vl < d.kc.length; vl++) {
      o.kc.push(new Int8Array(d.kc[vl].subarray(from * kd, to * kd)));
      o.vc.push(new Int8Array(d.vc[vl].subarray(from * kd, to * kd)));
      o.ks.push(new Float32Array(d.ks[vl].subarray(from, to)));
      o.vs.push(new Float32Array(d.vs[vl].subarray(from, to)));
    }
    return o;
  };
  PrefixKVTree.prototype.insert = function (model, tokens, len) {
    len = Math.min(len === undefined ? tokens.length : len, tokens.length);
    var node = this.root, pos = 0, key, child, m, el, mid, i;
    if (w.len > model._kvCap && model._ensureKvCapacity) model._ensureKvCapacity(w.len);
    else if (w.len > (model._kvHighWater || 0)) model._kvHighWater = w.len;
    this.tick++; this.inserted += len;
    while (pos < len) {
      key = tokens[pos]; child = node.children[key];
      if (!child) {
        child = { parent: node, edge: tokens.slice(pos, len), start: pos, delta: this._capture(model, pos, len), children: {}, last: this.tick };
        node.children[key] = child; this.count++;
        break;
      }
      el = child.edge.length; m = 0;
      while (m < el && pos + m < len && child.edge[m] === tokens[pos + m]) m++;
      if (m < el) {
        mid = { parent: node, edge: child.edge.slice(0, m), start: child.start, delta: this._slice(child.delta, 0, m), children: {}, last: this.tick };
        child.delta = this._slice(child.delta, m, el);
        child.edge = child.edge.slice(m); child.start += m; child.parent = mid;
        mid.children[child.edge[0]] = child;
        node.children[key] = mid; this.count++;
        child = mid;
      }
      child.last = this.tick;
      pos += m; node = child;
    }
    while (this.count > this.maxNodes) { if (!this._evict()) break; }
    return this;
  };
  PrefixKVTree.prototype._leaves = function () {
    var out = [], stack = [this.root], n, k, any;
    while (stack.length) {
      n = stack.pop(); any = false;
      for (k in n.children) { any = true; stack.push(n.children[k]); }
      if (!any && n !== this.root) out.push(n);
    }
    return out;
  };
  PrefixKVTree.prototype._evict = function () {
    var leaves = this._leaves(), i, old = null;
    for (i = 0; i < leaves.length; i++) if (!old || leaves[i].last < old.last) old = leaves[i];
    if (!old) return false;
    delete old.parent.children[old.edge[0]];
    this.count--;
    return true;
  };
  /* walk the stored path of tokens: [{ node, take }] and the matched length */
  PrefixKVTree.prototype._walk = function (tokens) {
    var node = this.root, pos = 0, path = [], child, m, el;
    while (pos < tokens.length) {
      child = node.children[tokens[pos]];
      if (!child) break;
      el = child.edge.length; m = 0;
      while (m < el && pos + m < tokens.length && child.edge[m] === tokens[pos + m]) m++;
      path.push({ node: child, take: m });
      pos += m;
      if (m < el) break;
      node = child;
    }
    return { len: pos, path: path };
  };
  PrefixKVTree.prototype.match = function (tokens) { return { len: this._walk(tokens).len }; };
  PrefixKVTree.prototype.restore = function (model, tokens) {
    var w = this._walk(tokens), kd = model._kvDim || model.D, i, vl, e, d;
    if (!w.len) return 0;
    if (this.banks !== model.kc.length || this.kd !== kd) throw new Error("PrefixKVTree: the model's KV banks differ from the stored ones");
    if (w.len > model._kvCap && model._ensureKvCapacity) model._ensureKvCapacity(w.len);
    else if (w.len > (model._kvHighWater || 0)) model._kvHighWater = w.len;
    this.tick++;
    for (i = 0; i < w.path.length; i++) {
      e = w.path[i]; d = e.node.delta; e.node.last = this.tick;
      for (vl = 0; vl < this.banks; vl++) {
        model.kc[vl].set(d.kc[vl].subarray(0, e.take * kd), e.node.start * kd);
        model.vc[vl].set(d.vc[vl].subarray(0, e.take * kd), e.node.start * kd);
        model.ks[vl].set(d.ks[vl].subarray(0, e.take), e.node.start);
        model.vs[vl].set(d.vs[vl].subarray(0, e.take), e.node.start);
      }
    }
    model.kvPrefixLen = w.len;
    return w.len;
  };
  PrefixKVTree.prototype.stats = function () {
    var stack = [this.root], n, k, stored = 0;
    while (stack.length) { n = stack.pop(); if (n.delta) stored += n.delta.n; for (k in n.children) stack.push(n.children[k]); }
    var perPos = this.banks * (2 * this.kd + 8);
    return { nodes: this.count, storedPositions: stored, insertedPositions: this.inserted, bytes: stored * perPos, bytesWithoutSharing: this.inserted * perPos };
  };

  /* ======================================================================
     TLORA: a standalone adapter file. The base .roy3 is not modified.
     Header 40 bytes, little endian:
       0..3   "TLRA"
       4      version = 1
       5      reserved
       6..7   rank uint16
       8..11  alpha float32
       12..15 crc32 of the 16 dimension bytes that follow (VOCAB..HID)
       16..19 VOCAB uint32
       20..23 CTX   uint32
       24..25 D uint16   26..27 L uint16   28..29 H uint16   30..31 HID uint16
       32..33 adapter count uint16
       34..39 reserved
     Each adapter: layer uint16, target uint8 (0 wq, 1 wk, 2 wv, 3 wo, 4 f1, 5 f2), pad uint8,
     then A (rank rows, cols int8-with-scale rows) and B (out rows, rank cols), same row layout as ROY3.
     ====================================================================== */
  var TLORA_HEADER = 40;
  var TLORA_TARGETS = ["wq", "wk", "wv", "wo", "f1", "f2", "router"];

  function crc32Bytes(u8) {
    var crc = 0xFFFFFFFF, i, b, bit;
    for (i = 0; i < u8.length; i++) {
      crc ^= u8[i];
      for (bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function tloraDimsBytes(d) {
    var ab = new ArrayBuffer(16), v = new DataView(ab);
    v.setUint32(0, d.VOCAB, true); v.setUint32(4, d.CTX, true);
    v.setUint16(8, d.D, true); v.setUint16(10, d.L, true);
    v.setUint16(12, d.H, true); v.setUint16(14, d.HID, true);
    return new Uint8Array(ab);
  }

  function tloraTargetShape(name, D, HID, spec) {
    if (name === "f1") return { rows: HID, cols: D };
    if (name === "f2") return { rows: D, cols: HID };
    if (name === "router") return { rows: (spec && spec.moeExperts) ? (spec.moeExperts | 0) : 2, cols: D };
    if (spec && spec.kvHeads && (name === "wk" || name === "wv") && spec.H) {
      return { rows: (spec.kvHeads * (D / spec.H)) | 0, cols: D };
    }
    return { rows: D, cols: D };
  }

  function quantRows(weight, rows, cols) {
    var parts = [], r, c, big, scale, q, row = new Uint8Array(4 + cols), view;
    for (r = 0; r < rows; r++) {
      big = 0;
      for (c = 0; c < cols; c++) { var a = Math.abs(weight[r * cols + c]); if (a > big) big = a; }
      scale = big > 1e-20 ? big / 127.0 : 1e-20;
      view = new DataView(row.buffer);
      view.setFloat32(0, scale, true);
      for (c = 0; c < cols; c++) {
        q = Math.round(weight[r * cols + c] / scale);
        if (q > 127) q = 127; else if (q < -127) q = -127;
        row[4 + c] = q & 0xFF;
      }
      parts.push(new Uint8Array(row));
    }
    return parts;
  }

  function dequantRows(view, off, rows, cols) {
    var out = new Float32Array(rows * cols), r, c, scale, o = off;
    for (r = 0; r < rows; r++) {
      scale = view.getFloat32(o, true); o += 4;
      for (c = 0; c < cols; c++) out[r * cols + c] = view.getInt8(o++) * scale;
    }
    return { w: out, off: o };
  }

  /* spec.adapters: { layer, name, A: Float32Array rank*cols, B: Float32Array rows*rank, rows, cols } */
  function buildTlora(spec) {
    var rank = spec.rank | 0, alpha = Number(spec.alpha), ads = spec.adapters || [];
    var dims = tloraDimsBytes(spec), crc = crc32Bytes(dims);
    var chunks = [], i, ad, name, sh, ai;
    var head = new ArrayBuffer(TLORA_HEADER), hv = new DataView(head), hu = new Uint8Array(head);
    hu[0] = 84; hu[1] = 76; hu[2] = 82; hu[3] = 65; /* TLRA */
    hu[4] = (spec.meta || spec.baseCrc || spec.kvHeads || spec.moeExperts || spec.loopControl) ? 2 : 1;
    hv.setUint16(6, rank, true);
    hv.setFloat32(8, alpha, true);
    hv.setUint32(12, crc, true);
    hu.set(dims, 16);
    hv.setUint16(32, ads.length, true);
    if (hu[4] >= 2) {
      hv.setUint16(34, spec.kvHeads || 0, true);
      hv.setUint16(36, spec.moeExperts || 0, true);
    }
    chunks.push(hu);
    for (i = 0; i < ads.length; i++) {
      ad = ads[i];
      name = ad.name;
      ai = TLORA_TARGETS.indexOf(name);
      if (ai < 0) throw new Error("TLORA target " + name);
      sh = tloraTargetShape(name, spec.D, spec.HID, spec);
      var meta = new Uint8Array(4);
      meta[0] = ad.layer & 0xFF; meta[1] = (ad.layer >> 8) & 0xFF;
      meta[2] = ai;
      chunks.push(meta);
      var Ap = quantRows(ad.A, rank, sh.cols), Bp = quantRows(ad.B, sh.rows, rank), p;
      for (p = 0; p < Ap.length; p++) chunks.push(Ap[p]);
      for (p = 0; p < Bp.length; p++) chunks.push(Bp[p]);
    }
    if (hu[4] >= 2) {
      var metaObj = {}, mk;
      if (spec.meta) for (mk in spec.meta) if (Object.prototype.hasOwnProperty.call(spec.meta, mk)) metaObj[mk] = spec.meta[mk];
      if (spec.baseCrc) metaObj.baseCrc = spec.baseCrc >>> 0;
      if (spec.kvHeads) metaObj.kvHeads = spec.kvHeads | 0;
      if (spec.moeExperts) metaObj.moeExperts = spec.moeExperts | 0;
      if (spec.loopControl) metaObj.loopControl = spec.loopControl;
      if (spec.id) metaObj.id = spec.id;
      if (spec.parent) metaObj.parent = spec.parent;
      if (spec.shelf) metaObj.shelf = spec.shelf;
      if (spec.licence) metaObj.licence = spec.licence;
      var json = unescape(encodeURIComponent(JSON.stringify(metaObj)));
      var jb = new Uint8Array(4 + json.length), jv = new DataView(jb.buffer);
      jv.setUint32(0, json.length, true);
      for (i = 0; i < json.length; i++) jb[4 + i] = json.charCodeAt(i) & 255;
      chunks.push(jb);
    }
    var n = 0;
    for (i = 0; i < chunks.length; i++) n += chunks[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < chunks.length; i++) { out.set(chunks[i], o); o += chunks[i].length; }
    return out;
  }

  function parseTlora(buf) {
    var ab = buf.buffer ? buf.buffer : buf;
    var bo = buf.byteOffset || 0;
    var bl = buf.byteLength;
    if (bl < TLORA_HEADER) throw new Error("TLORA buffer too short");
    var view = new DataView(ab, bo, bl);
    var magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    if (magic !== "TLRA") throw new Error("Not a TLORA file");
    var ver = view.getUint8(4);
    if (ver !== 1 && ver !== 2) throw new Error("TLORA version");
    var rank = view.getUint16(6, true), alpha = view.getFloat32(8, true), crc = view.getUint32(12, true);
    var dimsU = new Uint8Array(ab, bo + 16, 16);
    if (crc32Bytes(dimsU) !== crc) throw new Error("TLORA dimension checksum");
    var spec = {
      VOCAB: view.getUint32(16, true), CTX: view.getUint32(20, true),
      D: view.getUint16(24, true), L: view.getUint16(26, true),
      H: view.getUint16(28, true), HID: view.getUint16(30, true)
    };
    var nAd = view.getUint16(32, true), o = TLORA_HEADER, adapters = [], i, layer, ti, name, sh, A, B;
    if (ver === 2) {
      spec.kvHeads = view.getUint16(34, true);
      spec.moeExperts = view.getUint16(36, true);
    }
    for (i = 0; i < nAd; i++) {
      if (o + 4 > bl) throw new Error("TLORA truncated adapter");
      layer = view.getUint16(o, true); ti = view.getUint8(o + 2); o += 4;
      name = TLORA_TARGETS[ti];
      if (!name) throw new Error("TLORA target id");
      sh = tloraTargetShape(name, spec.D, spec.HID, spec);
      A = dequantRows(view, o, rank, sh.cols); o = A.off;
      B = dequantRows(view, o, sh.rows, rank); o = B.off;
      adapters.push({ layer: layer, name: name, rows: sh.rows, cols: sh.cols, rank: rank, A: A.w, B: B.w });
    }
    var meta = null;
    if (ver === 2 && o + 4 <= bl) {
      var mlen = view.getUint32(o, true); o += 4;
      if (o + mlen <= bl) {
        var chars = "";
        for (i = 0; i < mlen; i++) chars += String.fromCharCode(view.getUint8(o + i));
        try { meta = JSON.parse(decodeURIComponent(escape(chars))); } catch (eM) { meta = null; }
        if (meta && meta.kvHeads) spec.kvHeads = meta.kvHeads;
        if (meta && meta.moeExperts) spec.moeExperts = meta.moeExperts;
      }
    }
    return { version: ver, rank: rank, alpha: alpha, scale: alpha / rank, spec: spec, adapters: adapters, meta: meta };
  }

  Roy3Model.prototype._pointerCopyTrack = function (tok, p) {
    if (!this._pcSeq || this._pcSeq.length <= p) {
      var pcCap = Math.min(this.CTX, Math.max(this._kvCap || 512, p + 256));
      var nextPc = new Int32Array(pcCap);
      if (this._pcSeq) nextPc.set(this._pcSeq.subarray(0, Math.min(this._pcSeq.length, pcCap)));
      this._pcSeq = nextPc;
    }
    this._pcSeq[p] = tok | 0;
    if (p === 0) {
      this._pcBos = -1;
      this._pcSpans = null;
      this._pcGenStr = "";
      return;
    }
    if (tok === 1 && p > 0) {
      this._pcBos = p;
      this._pcGenStr = "";
      var promptIds = new Array(p), i;
      for (i = 0; i < p; i++) promptIds[i] = this._pcSeq[i];
      var promptStr = this._decode(promptIds);
      var spans = [], m, encSpan;
      var reDbl = /"([^"\r\n]{6,140})"/g;
      while ((m = reDbl.exec(promptStr)) !== null) {
        encSpan = this._encode(m[1]);
        if (encSpan && encSpan.length >= 4) spans.push({ str: m[1], ids: encSpan });
      }
      var reSgl = /(?:^|[\s(])'([^'\r\n]{6,140})'/g;
      while ((m = reSgl.exec(promptStr)) !== null) {
        encSpan = this._encode(m[1]);
        if (encSpan && encSpan.length >= 4) spans.push({ str: m[1], ids: encSpan });
      }
      this._pcSpans = spans.length ? spans : null;
      if (this._pcSpans && !this._pcOpenSeqs) {
        this._pcOpenSeqs = [this._encode("<title>"), this._encode("<h1>")];
      }
      return;
    }
    if (this._pcBos > 0 && p > this._pcBos) {
      this._pcGenStr = (this._pcGenStr || "") + this._decode([tok]);
    }
  };

  Roy3Model.prototype._pointerCopyApply = function (p) {
    var cfg = this._pointerCopy, spans = this._pcSpans, bos = this._pcBos;
    if (!cfg || !spans || !spans.length || bos < 1 || p < bos) return;
    var boost = Number(cfg.boost) || 32.0;
    var spObj = spans[0];
    var span = spObj.ids || spObj;
    var spanStr = spObj.str || this._decode(span);
    var sLen = span.length;
    var gStr = this._pcGenStr || "";
    var tagList = ["<title>", "<h1>"], ti, tag, idxTag, afterTag;
    for (ti = 0; ti < tagList.length; ti++) {
      tag = tagList[ti];
      idxTag = gStr.lastIndexOf(tag);
      if (idxTag >= 0) {
        afterTag = gStr.slice(idxTag + tag.length);
        var fullTarget = spanStr + (tag === "<title>" ? "</title>" : "</h1>");
        if (afterTag.length < fullTarget.length && fullTarget.indexOf(afterTag) === 0) {
          var remIds = this._encode(fullTarget.slice(afterTag.length));
          if (remIds && remIds.length > 0 && remIds[0] >= 0 && remIds[0] < this.VOCAB) {
            this.score[remIds[0]] += (afterTag.length < spanStr.length ? boost : boost * 0.75);
            return;
          }
        }
      }
    }
    if (spans.length >= 2) {
      var spSub = spans[1];
      var subStr = spSub.str || this._decode(spSub.ids || spSub);
      var subOpen = '<p class="sub">';
      var idxSub = gStr.lastIndexOf(subOpen);
      if (idxSub >= 0) {
        var afterSub = gStr.slice(idxSub + subOpen.length);
        var fullSub = subStr + "</p>";
        if (afterSub.length < fullSub.length && fullSub.indexOf(afterSub) === 0) {
          var remSub = this._encode(fullSub.slice(afterSub.length));
          if (remSub && remSub.length > 0 && remSub[0] >= 0 && remSub[0] < this.VOCAB) {
            this.score[remSub[0]] += (afterSub.length < subStr.length ? boost : boost * 0.75);
            return;
          }
        }
      }
    }
  };

  Roy3Model.prototype._snapshotLoopControl = function () {
    var snap = {
      g1: [], g2: [], gf: new Float32Array(this.gf), moeBias: [],
      inferenceLoops: this.inferenceLoops || this.trainLoops || 1,
      pointerCopy: this._pointerCopy ? {
        boost: this._pointerCopy.boost,
        gate1: this._pointerCopy.gate1,
        gateMargin: this._pointerCopy.gateMargin
      } : null,
      loopx: this.loopx ? {
        from: this.loopx.from, to: this.loopx.to, scaleMode: this.loopx.scaleMode,
        gamma: this.loopx.gamma, scales: new Float32Array(this.loopx.scales)
      } : null
    }, l;
    for (l = 0; l < this.L; l++) {
      snap.g1.push(new Float32Array(this.g1[l]));
      snap.g2.push(new Float32Array(this.g2[l]));
      snap.moeBias.push(this.moeL && this.moeL[l] && this.moeL[l].bias ? new Float32Array(this.moeL[l].bias) : null);
    }
    return snap;
  };

  Roy3Model.prototype._restoreLoopControl = function (snap) {
    if (!snap) return;
    var l;
    for (l = 0; l < this.L; l++) {
      if (snap.g1[l]) this.g1[l].set(snap.g1[l]);
      if (snap.g2[l]) this.g2[l].set(snap.g2[l]);
      if (snap.moeBias[l] && this.moeL && this.moeL[l] && this.moeL[l].bias) this.moeL[l].bias.set(snap.moeBias[l]);
    }
    if (snap.gf) this.gf.set(snap.gf);
    this.loopx = snap.loopx ? {
      from: snap.loopx.from, to: snap.loopx.to, scaleMode: snap.loopx.scaleMode,
      gamma: snap.loopx.gamma, scales: new Float32Array(snap.loopx.scales)
    } : null;
    if (snap.inferenceLoops !== (this.inferenceLoops || this.trainLoops || 1)) {
      this.setInferenceLoops(snap.inferenceLoops);
      if (!snap.loopx) this.loopx = null;
    }
    this._pointerCopy = snap.pointerCopy || null;
    if (!this._pointerCopy) { this._pcSpans = null; this._pcBos = -1; }
  };

  Roy3Model.prototype._applyLoopControl = function (lc) {
    if (!lc) return;
    if (lc.resizeContext && (lc.resizeContext | 0) > this.CTX) {
      this.resizeContext(lc.resizeContext | 0);
    }
    if (lc.pointerCopy && typeof lc.pointerCopy === "object") {
      this._pointerCopy = {
        boost: Number(lc.pointerCopy.boost) || 32.0,
        gate1: Number(lc.pointerCopy.gate1) || 4.5,
        gateMargin: Number(lc.pointerCopy.gateMargin) || 8.5
      };
      this._pcOpenSeqs = null;
    }
    var l, i, d;
    if (lc.g1) {
      for (l = 0; l < Math.min(this.L, lc.g1.length); l++) {
        d = lc.g1[l];
        if (d) for (i = 0; i < Math.min(this.D, d.length); i++) this.g1[l][i] += Number(d[i]) || 0;
      }
    }
    if (lc.g2) {
      for (l = 0; l < Math.min(this.L, lc.g2.length); l++) {
        d = lc.g2[l];
        if (d) for (i = 0; i < Math.min(this.D, d.length); i++) this.g2[l][i] += Number(d[i]) || 0;
      }
    }
    if (lc.gf) {
      for (i = 0; i < Math.min(this.D, lc.gf.length); i++) this.gf[i] += Number(lc.gf[i]) || 0;
    }
    if (lc.moeBias && this.moeL) {
      for (l = 0; l < Math.min(this.L, lc.moeBias.length); l++) {
        d = lc.moeBias[l];
        if (d && this.moeL[l] && this.moeL[l].bias) {
          for (i = 0; i < Math.min(this.moeL[l].bias.length, d.length); i++) this.moeL[l].bias[i] += Number(d[i]) || 0;
        }
      }
    }
    if (lc.inferenceLoops || lc.banachGamma !== undefined || lc.scaleMode !== undefined) {
      var targetLoops = lc.inferenceLoops ? (lc.inferenceLoops | 0) : (this.inferenceLoops || this.trainLoops || 1);
      var lOpts = {};
      if (lc.banachGamma !== undefined) lOpts.banachGamma = Number(lc.banachGamma);
      if (lc.scaleMode !== undefined) lOpts.scaleMode = lc.scaleMode | 0;
      if (lc.from !== undefined) lOpts.from = lc.from | 0;
      if (lc.to !== undefined) lOpts.to = lc.to | 0;
      this.setInferenceLoops(targetLoops, lOpts);
    }
  };

  Roy3Model.prototype.detachLora = function () {
    var keys = ["wq", "wk", "wv", "wo", "f1", "f2"], l, k, t;
    if (!this.loaded) return this;
    for (l = 0; l < this.L; l++) {
      for (k = 0; k < keys.length; k++) {
        t = this[keys[k]][l];
        if (t) t.lora = null;
      }
      if (this.moeL && this.moeL[l] && this.moeL[l].router) this.moeL[l].router.lora = null;
    }
    if (this._origLoopControl) {
      this._restoreLoopControl(this._origLoopControl);
      this._origLoopControl = null;
    } else {
      this._pointerCopy = null;
      this._pcSpans = null;
      this._pcBos = -1;
    }
    this.lora = null;
    this._invalidateKv();
    return this;
  };

  /* Hot-swap: pointer-level replace of the side branch + optional rse_looper loopControl deltas. Base int8 tables stay put. */
  Roy3Model.prototype.attachLora = function (buf) {
    if (!this.loaded) throw new Error("attachLora needs a loaded model");
    var parsed = parseTlora(buf);
    var s = parsed.spec, i, ad, table;
    var shapeCtx = this.nominalCtx || this.CTX;
    var ctxOk = this.useRoPE ? (s.CTX === shapeCtx || s.CTX === this.CTX) : (s.CTX === shapeCtx);
    if (s.VOCAB !== this.VOCAB || !ctxOk || s.D !== this.D || s.L !== this.L || s.H !== this.H || s.HID !== this.HID) {
      throw new Error("TLORA was trained for a different ROY3 shape");
    }
    if (parsed.meta && parsed.meta.baseCrc && this._baseCrc && (parsed.meta.baseCrc >>> 0) !== (this._baseCrc >>> 0)) {
      throw new Error("TLORA base-weight CRC does not match this model");
    }
    for (i = 0; i < parsed.adapters.length; i++) {
      ad = parsed.adapters[i];
      if (ad.layer < 0 || ad.layer >= this.L) throw new Error("TLORA layer");
      if (ad.name === "router") {
        table = this.moeL && this.moeL[ad.layer] && this.moeL[ad.layer].router;
      } else {
        table = this[ad.name] && this[ad.name][ad.layer];
      }
      if (!table || table.streaming) throw new Error("TLORA target missing");
    }
    this.detachLora();
    for (i = 0; i < parsed.adapters.length; i++) {
      ad = parsed.adapters[i];
      table = (ad.name === "router") ? this.moeL[ad.layer].router : this[ad.name][ad.layer];
      table.lora = { A: ad.A, B: ad.B, rank: parsed.rank, scale: parsed.scale, name: ad.name, layer: ad.layer };
    }
    if (parsed.meta && parsed.meta.loopControl) {
      this._origLoopControl = this._snapshotLoopControl();
      this._applyLoopControl(parsed.meta.loopControl);
      this._invalidateKv();
    }
    this.lora = parsed;
    this.loraGen = (this.loraGen || 0) + 1;
    return parsed;
  };

  /* Older callers (hole coder, cartridges) use load(); the file reader is loadFromArrayBuffer. */
  Roy3Model.prototype.load = Roy3Model.prototype.loadFromArrayBuffer;

  var API = {
    parseRoy3Header: parseRoy3Header,
    buildRoy3Header: buildRoy3Header,
    roy3FileBytes: roy3FileBytes,
    kvDimOf: kvDimOf,
    probeHardwareMaxCtx: probeHardwareMaxCtx,
    minimumLiveContext: minimumLiveContext,
    planContextPool: planContextPool,
    apportionAgentTree: apportionAgentTree,
    splitExact: splitExact,
    agentContextBounds: agentContextBounds,
    STRONG_MIN_CTX: STRONG_MIN_CTX,
    engramBytesOf: engramBytesOf,
    roy3ParamEstimate: roy3ParamEstimate,
    encodeTokens: encodeTokens,
    decodeTokens: decodeTokens,
    window95Bounds: window95Bounds,
    condenseOverflowTokens: condenseOverflowTokens,
    preparePromptForWindow: preparePromptForWindow,
    Roy3Model: Roy3Model,
    StreamingTokenEmb: StreamingTokenEmb,
    TokenRingDrafter: TokenRingDrafter,
    argmaxAndMargin: argmaxAndMargin,
    HEADER_BYTES: HEADER_BYTES,
    FLAG_ROPE: FLAG_ROPE,
    FLAG_HEADS: FLAG_HEADS,
    FLAG_LOOP: FLAG_LOOP,
    FLAG_MOE: FLAG_MOE,
    FLAG_LOOPX: FLAG_LOOPX,
    LOOP_SCALE_UNIFORM: LOOP_SCALE_UNIFORM,
    LOOP_SCALE_DEEPLOOP: LOOP_SCALE_DEEPLOOP,
    LOOP_SCALE_BANACH: LOOP_SCALE_BANACH,
    LOOP_SCALE_MOLT_R: LOOP_SCALE_MOLT_R,
    LOOP_SCALE_MOLT_KV: LOOP_SCALE_MOLT_KV,
    LOOP_SCALE_U_MOLT: LOOP_SCALE_U_MOLT,
    FLAG_GQA: FLAG_GQA,
    FLAG_RELU2: FLAG_RELU2,
    FLAG_ENGRAM: FLAG_ENGRAM,
    FLAG_ROPEBASE: FLAG_ROPEBASE,
    MOE_EXT_BYTES: MOE_EXT_BYTES,
    LOOPX_EXT_BYTES: LOOPX_EXT_BYTES,
    headerBytesOf: headerBytesOf,
    layerBytesOf: layerBytesOf,
    ctz32: ctz32,
    packBitcosTable: packBitcosTable,
    matvecBitcos: matvecBitcos,
    PrefixKVTree: PrefixKVTree,
    LIMITS: LIMITS,
    TLORA_TARGETS: TLORA_TARGETS,
    buildTlora: buildTlora,
    parseTlora: parseTlora,
    crc32Bytes: crc32Bytes,
    projectBinary128: projectBinary128,
    cosineSimilarity: cosineSimilarity
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else { root.EvelynRoy3 = API; root.EvelynROY3 = API; }
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
