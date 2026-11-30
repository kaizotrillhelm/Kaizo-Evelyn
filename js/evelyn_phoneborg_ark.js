/* js/evelyn_phoneborg_ark.js
 * Clean-room, zero-dependency ES5 Sovereign Computing Ark adaptation of the
 * empirically validated edge-cluster mechanisms from dzaczek/phoneborg:
 *   Reference: https://github.com/dzaczek/phoneborg (Apache License 2.0, Copyright 2026 dzaczek)
 *   No Go code is included; all algorithms, state machines, and empirical formulas
 *   are rewritten fresh in portable ES5 for file:// browsers and Node.js, with
 *   explicit citations to PhoneBorg's Architecture Decision Records (ADR-001..037):
 *
 *   1. Zero-APK ADB E-Waste Phone & TV-Box Assimilator + Link Healer
 *      (ADR-001, ADR-003, ADR-019, ADR-035; provisioner/devices.go, heal.go, netscan.go)
 *      - Static binary push to /data/local/tmp as shell user (zero APK/Gradle/root)
 *      - 32-bit Android userland on 64-bit aarch64 kernel rescue via uname -m (TV boxes)
 *      - Placeholder serial rejection (0123456789ABCDEF) -> android_id -> hostname
 *      - Duplicate USB hub serial guard, 30s..10m exponential backoff, replug reset
 *      - IPv4 / CIDR / range scanner (<= 4096 hosts) + ChaCha20/HMAC LAN warning
 *      - 15s adb reverse + adb forward link healer preserving advertised host port
 *
 *   2. Idempotent Reversible Android & TV-Box RAM Slimmer
 *      (ADR-035; provisioner/slim.go, docs/TVBOXES.md)
 *      - Disables non-essential phone & TV packages behind hard neverDisableSubstrings
 *        and protectedPackages brick-guards; records slim.state for 1-step unslim
 *      - Lowers activity_manager max_cached_processes to 4 (doubled 3 GB Shield TV budget)
 *
 *   3. RssAnon + Sparse-Embedding Memory Planner & Effective-Bandwidth Speed Predictor
 *      (ADR-011, ADR-012, ADR-015; internal/memplan/memplan.go, node-agent/sizing.go, controller/models/perf.go)
 *      - Switch budget = MemAvailable + RssAnon(current_runtime) - Reserve (never double-counts mmap weights)
 *      - Sparse row-streamed embedding accounting (residentBytes + 0.10 * sparseBytes) for ROY3 / Gemma 3n
 *      - Deterministic fit cascade: f16 KV -> q8_0 KV (1.0625 B/elem) -> halve ctx to 4096 -> 1 slot
 *      - Hardware bandwidth fingerprint (gen_gbps = gen_tok_s * resident_bytes / 1e9), tiers t1..t4,
 *        and pre-load predicted tok/s gate
 *
 *   4. Zero-Decode 1-Token Logprobs Semantic Router with Probability-Mass Gate
 *      (ADR-033; controller/gateway/router.go)
 *      - Constant cached system prompt + max_tokens:1 + top_logprobs:20 + enable_thinking:false
 *      - Maps Sovereign Quartet (Kaizo, CandOR, Evelyn, Phillips++) + difficulty classes to single-token A..L
 *      - routerMinMass = 0.5 safety gate catches small models answering instead of classifying
 *
 *   5. Constant-Context Stateless Job Runner with Small-Model Guards
 *      (ADR-021; controller/gateway/jobs.go)
 *      - Externalizes tasks[], docs[], recent[6] so orchestrator context never balloons
 *      - Two-strike FinishAsked verification gate (first finish forces goal audit; cleared on new doc)
 *      - Language lock captured at plan_tasks and injected into every worker delegation
 *      - 3-step noTool circuit breaker for non-tool-capable models
 *
 *   6. Epoch-Synchronized Single-Tunnel Layer-Window Pipeline Ring
 *      (ADR-037; node-agent/prima.go, controller/bigbrain.go)
 *      - Monotonic controller Epoch barrier prevents hung pipeline rings on worker restart
 *      - Port-offset trick (data = servePort - rank, signal = servePort + 2 - rank) + single-link splice map
 *      - Proportional layer-window split (rank 0 = 1 block, ranks 1..N proportional to freeRam - 900 MiB)
 *
 *   7. Two-Phase Streaming Timeout, 1s Active Reaping & 75 C Thermal Spill
 *      (ADR-006, ADR-010, ADR-024; controller/registry.go, controller/gateway)
 *      - Separates retryable firstTokenTimeoutMs (prefill) from non-retryable idleChunkTimeoutMs (stream silence)
 *      - Node heartbeat state machine (BENCHMARKING -> ACTIVE -> SUSPECT -> OFFLINE), 75 C thermal spill,
 *        spillDelta = 2, drain flag, and 1s reaper cancelling pre-first-byte requests on SUSPECT nodes
 *
 *   8. ARM64 /proc/cpuinfo Feature Dispatch & big.LITTLE core_ctl Thread Selector
 *      (ADR-007, ADR-009, ADR-034; provisioner/llama_variant.go, node-agent/cpu.go)
 *      - Selects armv8.2-a+dotprod+fp16 -> armv8.2-a+fp16 -> armv8-a without SIGILL on Snapdragon 845 / Tegra X1
 *      - Parses Cpus_allowed_list and selects all / big (>=90% peak freq) / rpc (prime+gold, drop silver)
 *        without taskset hard-pinning onto Qualcomm core_ctl parked cores.
 *
 * Plain ES5, zero external dependencies. Runs identically in file:// browsers and Node.js.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function" && typeof process === "object" && !!process.versions && !!process.versions.node);

  function soft(rel, globName) {
    if (isNode) {
      try { return require(rel); } catch (e) { return null; }
    }
    return root[globName] || null;
  }

  var FecMesh = soft("./evelyn_fec_mesh_cluster.js", "EvelynFecMeshCluster");

  var MIB = 1024 * 1024;
  var GIB = 1024 * 1024 * 1024;

  function trimStr(s) {
    return String(s === undefined || s === null ? "" : s).replace(/^\s+|\s+$/g, "");
  }

  function oneLine(s) {
    return trimStr(s).replace(/\s+/g, " ");
  }

  function clipBytes(s, maxChars) {
    var str = String(s === undefined || s === null ? "" : s);
    if (str.length <= maxChars) return str;
    return str.slice(0, Math.max(0, maxChars)) + "...";
  }

  /* =========================================================================
     1. ZERO-APK ADB E-WASTE PHONE & TV-BOX ASSIMILATOR + LINK HEALER
        (PhoneBorg ADR-001, ADR-003, ADR-019, ADR-035)
     ========================================================================= */
  var BACKOFF_MIN_MS = 30 * 1000;
  var BACKOFF_MAX_MS = 10 * 60 * 1000;
  var DEFAULT_REMOTE_DIR = "/data/local/tmp/evelyn_ark";

  var PLACEHOLDER_SERIALS = {
    "0123456789ABCDEF": true,
    "UNKNOWN": true,
    "0000000000000000": true,
    "1234567890ABCDEF": true,
    "EMULATOR": true
  };

  function isPlaceholderSerial(serial) {
    var u = trimStr(serial).toUpperCase();
    if (!u) return true;
    return !!PLACEHOLDER_SERIALS[u];
  }

  /* ADR-035: Cheap Android TV boxes often report 0123456789ABCDEF; fall back to android_id, then hostname. */
  function pickNodeId(serial, androidId, hostname) {
    var s = trimStr(serial);
    if (s && !isPlaceholderSerial(s)) return s;
    var aid = trimStr(androidId);
    if (aid && aid.toLowerCase() !== "null" && !isPlaceholderSerial(aid)) return "aid-" + aid;
    var h = trimStr(hostname);
    if (h && h.toLowerCase() !== "localhost") return "host-" + h;
    return "";
  }

  /* ADR-019: Two devices reporting identical USB serials make `adb -s <serial>` ambiguous; refuse both. */
  function duplicateSerials(devices) {
    var counts = Object.create(null);
    var dup = Object.create(null);
    var i, s;
    for (i = 0; i < (devices || []).length; i++) {
      s = trimStr(devices[i] && devices[i].serial);
      if (!s) continue;
      counts[s] = (counts[s] || 0) + 1;
    }
    for (s in counts) {
      if (counts[s] > 1) dup[s] = true;
    }
    return dup;
  }

  /* ADR-035: Many cheap TV boxes ship a 32-bit Android userland (`abilist` = armeabi-v7a) on a
     64-bit Linux kernel (`uname -m` = aarch64). Static ARM64 binaries run natively on that kernel! */
  function resolveDeviceArch(abiListStr, unameMStr) {
    var abi = trimStr(abiListStr).toLowerCase();
    var km = trimStr(unameMStr).toLowerCase();
    var hasArm64Abi = abi.indexOf("arm64-v8a") >= 0;
    var hasArm64Kernel = (km === "aarch64" || km === "arm64" || km === "armv8l" && hasArm64Abi);
    if (hasArm64Abi) {
      return { supported: true, arch: "arm64", userland32Bit: false, warning: null };
    }
    if (km === "aarch64" || km === "arm64") {
      return {
        supported: true,
        arch: "arm64",
        userland32Bit: true,
        warning: "32-bit Android userland over 64-bit aarch64 kernel detected; static arm64 binary supported (baseline armv8-a recommended)."
      };
    }
    if (abi.indexOf("x86_64") >= 0 || km === "x86_64") {
      return { supported: true, arch: "x86_64", userland32Bit: false, warning: null };
    }
    return {
      supported: false,
      arch: km || abi || "unknown",
      userland32Bit: false,
      warning: "Unsupported 32-bit kernel (" + (km || abi || "unknown") + "); requires aarch64 or x86_64 kernel."
    };
  }

  function nextBackoffMs(prevMs) {
    var p = Number(prevMs) || 0;
    if (p < BACKOFF_MIN_MS) return BACKOFF_MIN_MS;
    if (p >= BACKOFF_MAX_MS / 2) return BACKOFF_MAX_MS;
    return p * 2;
  }

  function hintForAdbState(state) {
    var st = trimStr(state).toLowerCase();
    if (st === "unauthorized") {
      return "Unlock the phone and tap 'Always allow USB debugging'; on an Android TV box accept 'Allow network debugging' with the remote.";
    }
    if (st === "offline") {
      return "Run 'adb disconnect <ip>' (or 'adb kill-server && adb start-server') or replug the USB cable.";
    }
    return "";
  }

  /* Pure per-tick provisioning planner (ADR-019). */
  function planDevice(rec, opts) {
    rec = rec || {};
    opts = opts || {};
    var nowMs = opts.nowMs !== undefined ? opts.nowMs : Date.now();
    if (opts.duplicate || opts.placeholder) {
      return { attempt: false, status: "failed", reason: opts.duplicate ? "duplicate_serial" : "placeholder_serial" };
    }
    if (opts.forced) {
      return { attempt: true, status: "provisioning", reason: "forced_operator_retry" };
    }
    if (rec.provisioned) {
      return { attempt: false, status: "provisioned", reason: "already_provisioned" };
    }
    if (opts.autoProvision && nowMs >= (rec.nextAttemptMs || 0)) {
      return { attempt: true, status: "provisioning", reason: "auto_provision" };
    }
    if (rec.status === "failed") {
      return { attempt: false, status: "failed", reason: "backoff_waiting" };
    }
    return { attempt: false, status: "new", reason: "awaiting_operator" };
  }

  function parseIpv4ToU32(ipStr) {
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimStr(ipStr));
    if (!m) return null;
    var a = Number(m[1]), b = Number(m[2]), c = Number(m[3]), d = Number(m[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) return null;
    return (((a << 24) >>> 0) + (b << 16) + (c << 8) + d) >>> 0;
  }

  function formatU32ToIpv4(u) {
    return ((u >>> 24) & 255) + "." + ((u >>> 16) & 255) + "." + ((u >>> 8) & 255) + "." + (u & 255);
  }

  /* ADR-035: Expand IPv4, IP:port, CIDR, a.b.c.d-e, or a.b.c.d-a.b.c.e up to 4096 hosts. */
  function expandScanTargets(spec, defaultPort) {
    var port = defaultPort || 5555;
    var raw = trimStr(spec);
    var MAX_HOSTS = 4096;
    if (!raw || raw.indexOf(":") >= 0 && raw.split(":").length > 2) {
      return { ok: false, error: "Invalid or IPv6 scan spec: " + raw, targets: [] };
    }
    if (raw.indexOf(":") >= 0 && raw.indexOf("/") < 0 && raw.indexOf("-") < 0) {
      var parts = raw.split(":");
      var singleIp = parseIpv4ToU32(parts[0]);
      var pNum = Number(parts[1]);
      if (singleIp === null || !isFinite(pNum) || pNum < 1 || pNum > 65535) {
        return { ok: false, error: "Malformed host:port spec: " + raw, targets: [] };
      }
      return { ok: true, targets: [formatU32ToIpv4(singleIp) + ":" + pNum], securityNotice: buildLanAdbSecurityNotice() };
    }
    if (raw.indexOf("/") >= 0) {
      var cp = raw.split("/");
      var base = parseIpv4ToU32(cp[0]);
      var bits = Number(cp[1]);
      if (base === null || !isFinite(bits) || bits < 0 || bits > 32 || Math.floor(bits) !== bits) {
        return { ok: false, error: "Malformed CIDR spec: " + raw, targets: [] };
      }
      var count = bits === 32 ? 1 : Math.pow(2, 32 - bits);
      if (count > MAX_HOSTS) {
        return { ok: false, error: "Scan spec expands to " + count + " hosts (max " + MAX_HOSTS + "): " + raw, targets: [] };
      }
      var mask = bits === 0 ? 0 : ((0xFFFFFFFF << (32 - bits)) >>> 0);
      var netStart = (base & mask) >>> 0;
      var outCidr = [], i;
      var lo = bits <= 30 ? 1 : 0;
      var hi = bits <= 30 ? (count - 2) : (count - 1);
      for (i = lo; i <= hi; i++) {
        outCidr.push(formatU32ToIpv4((netStart + i) >>> 0) + ":" + port);
      }
      return { ok: true, targets: outCidr, securityNotice: buildLanAdbSecurityNotice() };
    }
    if (raw.indexOf("-") >= 0) {
      var rp = raw.split("-");
      if (rp.length !== 2) return { ok: false, error: "Malformed range spec: " + raw, targets: [] };
      var startU = parseIpv4ToU32(rp[0]);
      if (startU === null) return { ok: false, error: "Malformed range start: " + raw, targets: [] };
      var endU = null;
      if (/^\d{1,3}$/.test(trimStr(rp[1]))) {
        var endOct = Number(trimStr(rp[1]));
        if (endOct > 255) return { ok: false, error: "Invalid last octet in range: " + raw, targets: [] };
        endU = ((startU & 0xFFFFFF00) >>> 0) + endOct;
      } else {
        endU = parseIpv4ToU32(rp[1]);
      }
      if (endU === null || endU < startU) return { ok: false, error: "Invalid IPv4 range bounds: " + raw, targets: [] };
      var span = (endU - startU) + 1;
      if (span > MAX_HOSTS) return { ok: false, error: "Range spans " + span + " hosts (max " + MAX_HOSTS + ")", targets: [] };
      var outRange = [], u;
      for (u = startU; u <= endU; u++) outRange.push(formatU32ToIpv4(u >>> 0) + ":" + port);
      return { ok: true, targets: outRange, securityNotice: buildLanAdbSecurityNotice() };
    }
    var plainU = parseIpv4ToU32(raw);
    if (plainU === null) return { ok: false, error: "Malformed IPv4 target: " + raw, targets: [] };
    return { ok: true, targets: [formatU32ToIpv4(plainU) + ":" + port], securityNotice: buildLanAdbSecurityNotice() };
  }

  function buildLanAdbSecurityNotice() {
    var hasChaCha = !!(FecMesh && FecMesh.ChaCha20PolyLite || FecMesh);
    return "Legacy network adb (:5555) is unencrypted: isolate TV boxes on a dedicated VLAN and wrap payload traffic with Evelyn ChaCha20+HMAC (" + (hasChaCha ? "available" : "load evelyn_fec_mesh_cluster.js") + ").";
  }

  /* Parse `adb devices` output into [{ serial, state, hint }] */
  function parseAdbDevices(text) {
    var lines = String(text || "").split(/\r?\n/);
    var out = [], i, line, fields;
    for (i = 0; i < lines.length; i++) {
      line = trimStr(lines[i]);
      if (!line || /^List of devices/i.test(line) || line.charAt(0) === "*") continue;
      fields = line.split(/\s+/);
      if (fields.length >= 2) {
        out.push({
          serial: fields[0],
          state: fields[1],
          hint: hintForAdbState(fields[1])
        });
      }
    }
    return out;
  }

  /* ADR-006/019 heal helpers: detect dropped `adb reverse` and `adb forward` after USB re-enumeration. */
  function isReverseListed(reverseListOut, port) {
    var want = "tcp:" + port + " tcp:" + port;
    var lines = String(reverseListOut || "").split(/\r?\n/), i, line;
    for (i = 0; i < lines.length; i++) {
      line = trimStr(lines[i]);
      if (line.length >= want.length && line.slice(line.length - want.length) === want) return true;
    }
    return false;
  }

  function parseForwardPort(forwardListOut, serial, servePort) {
    var wantRemote = "tcp:" + servePort;
    var lines = String(forwardListOut || "").split(/\r?\n/), i, f, m;
    for (i = 0; i < lines.length; i++) {
      f = trimStr(lines[i]).split(/\s+/);
      if (f.length >= 3 && f[0] === serial && f[2] === wantRemote) {
        m = /^tcp:(\d+)$/.exec(f[1]);
        if (m) return Number(m[1]);
      }
    }
    return 0;
  }

  function isAgentRunning(cmdline, binaryName) {
    var target = binaryName || "evelyn";
    return String(cmdline || "").indexOf(target) >= 0 || String(cmdline || "").indexOf("node-agent") >= 0;
  }

  function parseAdvertisePort(cmdline) {
    var clean = String(cmdline || "").replace(/\0/g, " ");
    var f = trimStr(clean).split(/\s+/), i, a, eq, val, p;
    for (i = 0; i < f.length; i++) {
      a = f[i].replace(/^-+/, "");
      eq = a.indexOf("=");
      if (eq >= 0) {
        if (a.slice(0, eq) !== "advertise-port") continue;
        val = a.slice(eq + 1);
      } else {
        if (a !== "advertise-port") continue;
        if (i + 1 >= f.length) return 0;
        val = f[i + 1];
      }
      p = Number(val);
      return (isFinite(p) && p > 0 && Math.floor(p) === p) ? p : 0;
    }
    return 0;
  }

  /* Pure heal planner: returns exact adb recovery commands without disturbing live sessions. */
  function planAdbLinkHeal(state) {
    state = state || {};
    var serial = state.serial;
    var ctlPort = state.controllerPort || 18080;
    var servePort = state.servePort || 18090;
    var commands = [];
    var restored = [];

    if (!isReverseListed(state.reverseListOut, ctlPort)) {
      commands.push(["adb", "-s", serial, "reverse", "tcp:" + ctlPort, "tcp:" + ctlPort]);
      restored.push("reverse tcp:" + ctlPort);
    }
    if (!isAgentRunning(state.procCmdline, state.binaryName)) {
      return { ok: false, error: "agent_not_running_needs_reprovision", commands: commands, restored: restored };
    }
    var advPort = parseAdvertisePort(state.procCmdline);
    if (advPort > 0) {
      var curFwd = parseForwardPort(state.forwardListOut, serial, servePort);
      if (curFwd !== advPort) {
        commands.push(["adb", "-s", serial, "forward", "tcp:" + advPort, "tcp:" + servePort]);
        restored.push("forward tcp:" + advPort + "->" + servePort);
      }
    }
    return { ok: true, error: null, commands: commands, restored: restored, advertisePort: advPort };
  }

  /* Build zero-APK provisioning plan for pushing Evelyn bare-metal ROY3 (or llama-server) to an Android device. */
  function buildEwasteProvisionPlan(deviceProbe, opts) {
    deviceProbe = deviceProbe || {};
    opts = opts || {};
    var remoteDir = opts.remoteDir || DEFAULT_REMOTE_DIR;
    var ctlPort = opts.controllerPort || 18080;
    var servePort = opts.servePort || 18090;
    var archRes = resolveDeviceArch(deviceProbe.abiList, deviceProbe.unameM);
    if (!archRes.supported) {
      return { ok: false, error: archRes.warning, steps: [] };
    }
    var nodeId = pickNodeId(deviceProbe.serial, deviceProbe.androidId, deviceProbe.hostname);
    if (!nodeId) {
      return { ok: false, error: "Could not establish unique non-placeholder node identity.", steps: [] };
    }
    var features = parseCpuFeatures(deviceProbe.cpuinfo || "");
    var availVariants = opts.availableVariants || ["armv8.2-a+dotprod+fp16", "armv8.2-a+fp16", "armv8-a"];
    var variantRes = archRes.userland32Bit
      ? { ok: true, variant: "armv8-a" }
      : selectArmVariant(features, availVariants);
    if (!variantRes.ok) {
      return { ok: false, error: variantRes.error, steps: [] };
    }
    var modelFile = opts.roy3ModelPath || opts.modelPath || "models/evelyn_quartet.roy3";
    var binLocal = opts.binaryPath || ("bin/arm64/" + variantRes.variant + "/evelyn_metal");
    var serial = deviceProbe.serial;
    var steps = [
      { kind: "mkdir", cmd: ["adb", "-s", serial, "shell", "mkdir -p " + remoteDir + "/bin " + remoteDir + "/models"] },
      { kind: "reverse", cmd: ["adb", "-s", serial, "reverse", "tcp:" + ctlPort, "tcp:" + ctlPort] },
      { kind: "push_runtime", cmd: ["adb", "-s", serial, "push", binLocal, remoteDir + "/bin/evelyn_metal"] },
      { kind: "chmod", cmd: ["adb", "-s", serial, "shell", "chmod 0755 " + remoteDir + "/bin/evelyn_metal"] },
      { kind: "push_model", cmd: ["adb", "-s", serial, "push", modelFile, remoteDir + "/models/active.roy3"] },
      { kind: "forward", cmd: ["adb", "-s", serial, "forward", "tcp:0", "tcp:" + servePort] },
      { kind: "start_detached", cmd: ["adb", "-s", serial, "shell", "nohup " + remoteDir + "/bin/evelyn_metal --daemon --port " + servePort + " --model " + remoteDir + "/models/active.roy3 >" + remoteDir + "/agent.log 2>&1 & echo $! >" + remoteDir + "/agent.pid"] }
    ];
    return {
      ok: true,
      nodeId: nodeId,
      arch: archRes.arch,
      userland32Bit: archRes.userland32Bit,
      armVariant: variantRes.variant,
      warning: archRes.warning,
      remoteDir: remoteDir,
      steps: steps
    };
  }

  /* =========================================================================
     2. IDEMPOTENT REVERSIBLE ANDROID & TV-BOX RAM SLIMMER
        (PhoneBorg provisioner/slim.go + docs/TVBOXES.md)
     ========================================================================= */
  var SLIM_TARGETS = [
    { name: "camera", telephony: false, packages: ["org.lineageos.aperture", "com.android.camera2", "org.codeaurora.snapcam"] },
    { name: "gallery", telephony: false, packages: ["org.lineageos.glimpse", "com.android.gallery3d"] },
    { name: "music", telephony: false, packages: ["org.lineageos.twelve", "com.android.music"] },
    { name: "browser", telephony: false, packages: ["org.lineageos.jelly", "com.android.browser"] },
    { name: "calendar", telephony: false, packages: ["org.lineageos.etar", "com.android.calendar"] },
    { name: "clock", telephony: false, packages: ["com.android.deskclock"] },
    { name: "recorder", telephony: false, packages: ["org.lineageos.recorder"] },
    { name: "messaging", telephony: false, packages: ["com.android.messaging"] },
    { name: "email", telephony: false, packages: ["com.android.email"] },
    { name: "telephony", telephony: true, packages: ["com.android.contacts", "com.android.dialer"] },
    { name: "tv-streaming", telephony: false, packages: [
      "com.netflix.ninja", "com.amazon.amazonvideo.livingroom", "com.amazon.amazonvideo.livingroom.nvidia",
      "com.google.android.youtube.tv", "com.google.android.videos", "com.plexapp.android",
      "com.plexapp.mediaserver.smb", "com.zattoo.player"
    ] },
    { name: "tv-games", telephony: false, packages: ["com.google.android.play.games", "com.nvidia.tegrazone3", "com.nvidia.nvgamecast"] },
    { name: "tv-assistant", telephony: false, packages: [
      "com.google.android.katniss", "com.android.hotwordenrollment.okgoogle",
      "com.android.hotwordenrollment.xgoogle", "com.nvidia.hotwordsetup"
    ] },
    { name: "tv-livetv", telephony: false, packages: ["com.android.tv"] },
    { name: "tv-nas", telephony: false, packages: ["com.nvidia.shield.nas", "com.nvidia.shield.smbserver"] },
    { name: "tv-deep-telemetry", telephony: false, deepTv: true, packages: [
      "com.android.vending", "com.google.android.tvrecommendations",
      "com.nvidia.stats", "com.nvidia.NvCPLUpdater", "com.google.android.apps.nbu.smartconnect.tv"
    ] }
  ];

  var SETUP_WIZARD_PACKAGES = ["org.lineageos.setupwizard", "com.google.android.setupwizard"];

  var NEVER_DISABLE_SUBSTRINGS = [
    "systemui", "launcher", "settings", "telephony", "provider",
    "permissioncontroller", "packageinstaller", "shell", "networkstack",
    "bluetooth", "wifi", "nfc", "setupwizard", "inputmethod"
  ];

  var PROTECTED_PACKAGES = { "com.android.phone": true };

  function isProtectedPackage(pkg) {
    var s = trimStr(pkg);
    if (!s) return true;
    if (PROTECTED_PACKAGES[s]) return true;
    var low = s.toLowerCase(), i;
    for (i = 0; i < NEVER_DISABLE_SUBSTRINGS.length; i++) {
      if (low.indexOf(NEVER_DISABLE_SUBSTRINGS[i]) >= 0) return true;
    }
    return false;
  }

  function parseEnabledPackages(listOut) {
    var lines = String(listOut || "").split(/\r?\n/);
    var out = [], i, line;
    for (i = 0; i < lines.length; i++) {
      line = trimStr(lines[i]);
      if (line.indexOf("package:") === 0 && line.length > 8) {
        out.push(line.slice(8));
      }
    }
    return out;
  }

  function computeDisableSet(installedEnabled, opts) {
    opts = opts || {};
    var includeTelephony = !!opts.telephony;
    var includeDeepTv = !!opts.deepTv;
    var inst = Object.create(null), i, j, cat, pkg;
    for (i = 0; i < (installedEnabled || []).length; i++) inst[installedEnabled[i]] = true;
    var out = [], seen = Object.create(null);
    for (i = 0; i < SLIM_TARGETS.length; i++) {
      cat = SLIM_TARGETS[i];
      if (cat.telephony && !includeTelephony) continue;
      if (cat.deepTv && !includeDeepTv) continue;
      for (j = 0; j < cat.packages.length; j++) {
        pkg = cat.packages[j];
        if (inst[pkg] && !isProtectedPackage(pkg) && !seen[pkg]) {
          seen[pkg] = true;
          out.push(pkg);
        }
      }
    }
    out.sort();
    return out;
  }

  function parseSlimState(stateText) {
    var lines = String(stateText || "").split(/\r?\n/);
    var out = [], i, l;
    for (i = 0; i < lines.length; i++) {
      l = trimStr(lines[i]);
      if (l) out.push(l);
    }
    return out;
  }

  function mergeSlimState(recorded, newlyDisabled) {
    var seen = Object.create(null), out = [], i, p;
    var all = (recorded || []).concat(newlyDisabled || []);
    for (i = 0; i < all.length; i++) {
      p = trimStr(all[i]);
      if (p && !seen[p]) { seen[p] = true; out.push(p); }
    }
    out.sort();
    return out;
  }

  function formatSlimState(pkgs) {
    if (!pkgs || !pkgs.length) return "";
    return pkgs.join("\n") + "\n";
  }

  function parseMemAvailableBytes(meminfoText) {
    var lines = String(meminfoText || "").split(/\r?\n/), i, f, v;
    for (i = 0; i < lines.length; i++) {
      f = trimStr(lines[i]).split(/\s+/);
      if (f.length >= 2 && f[0].replace(/:$/, "") === "MemAvailable") {
        v = Number(f[1]);
        if (!isFinite(v) || v < 0) return null;
        if (f.length > 2 && f[2] === "kB") v *= 1024;
        return v;
      }
    }
    return null;
  }

  function buildSlimPlan(installedPackagesOut, prevSlimStateText, opts) {
    opts = opts || {};
    var remoteDir = opts.remoteDir || DEFAULT_REMOTE_DIR;
    var statePath = remoteDir + "/slim.state";
    var installed = Array.isArray(installedPackagesOut) ? installedPackagesOut : parseEnabledPackages(installedPackagesOut);
    var toDisable = computeDisableSet(installed, opts);
    var merged = mergeSlimState(parseSlimState(prevSlimStateText), toDisable);
    var shellCmds = [], i;

    for (i = 0; i < toDisable.length; i++) {
      shellCmds.push("pm disable-user --user 0 " + toDisable[i]);
    }
    if (merged.length > 0) {
      shellCmds.push("mkdir -p " + remoteDir + " && printf '%s\\n' " + merged.join(" ") + " > " + statePath);
    }
    shellCmds.push("settings put secure user_setup_complete 1");
    shellCmds.push("settings put global device_provisioned 1");
    for (i = 0; i < SETUP_WIZARD_PACKAGES.length; i++) {
      if (installed.indexOf(SETUP_WIZARD_PACKAGES[i]) >= 0) {
        shellCmds.push("am force-stop " + SETUP_WIZARD_PACKAGES[i]);
      }
    }
    shellCmds.push("am force-stop com.android.settings");
    if (opts.capCachedProcesses !== false) {
      /* docs/TVBOXES.md: capping cached background apps to 4 freed ~0.5 GB on 3 GB Shield TV */
      var maxCached = opts.maxCachedProcesses || 4;
      shellCmds.push("device_config put activity_manager max_cached_processes " + maxCached);
    }
    return {
      disabledNow: toDisable,
      mergedState: merged,
      slimStateText: formatSlimState(merged),
      statePath: statePath,
      shellCommands: shellCmds
    };
  }

  function buildUnslimPlan(slimStateText, opts) {
    opts = opts || {};
    var remoteDir = opts.remoteDir || DEFAULT_REMOTE_DIR;
    var statePath = remoteDir + "/slim.state";
    var pkgs = parseSlimState(slimStateText);
    var shellCmds = [], i;
    for (i = 0; i < pkgs.length; i++) {
      if (!isProtectedPackage(pkgs[i])) shellCmds.push("pm enable " + pkgs[i]);
    }
    if (opts.restoreCachedProcesses !== false) {
      shellCmds.push("device_config delete activity_manager max_cached_processes");
    }
    shellCmds.push("rm -f " + statePath);
    return { restoredPackages: pkgs, statePath: statePath, shellCommands: shellCmds };
  }

  /* =========================================================================
     3. RSSANON + SPARSE-EMBEDDING MEMORY PLANNER & BANDWIDTH SPEED PREDICTOR
        (PhoneBorg ADR-011, ADR-012, ADR-015; internal/memplan/memplan.go, perf.go)
     ========================================================================= */
  var MIN_CTX = 4096;
  var SPARSE_ALLOWANCE_FRAC = 0.10;
  var DEFAULT_RESERVE_BYTES = 600 * MIB;
  var SERVER_OVERHEAD_BYTES = 150 * MIB;

  /* ADR-012: MemAvailable already includes reclaimable file-backed mmap weight pages!
     Adding full VmRSS double-counts weights; only RssAnon becomes newly free on process exit. */
  function computeSwitchBudgetBytes(memAvailableBytes, currentRuntimeRssAnonBytes, reserveBytes) {
    var avail = Number(memAvailableBytes) || 0;
    var anon = Number(currentRuntimeRssAnonBytes) || 0;
    var res = reserveBytes !== undefined ? Number(reserveBytes) : DEFAULT_RESERVE_BYTES;
    /* Scale reserve proportionally on tiny <= 3 GB boxes if requested (ADR-035 open note resolved!) */
    return Math.floor(avail + anon - res);
  }

  function adaptiveReserveBytes(totalRamBytes) {
    var tot = Number(totalRamBytes) || 0;
    if (tot > 0 && tot <= 3.2 * GIB) return 384 * MIB;
    return DEFAULT_RESERVE_BYTES;
  }

  function residentWeightBytes(fileSizeBytes, residentBytes) {
    var f = Number(fileSizeBytes) || 0;
    var r = Number(residentBytes) || 0;
    if (r <= 0 || r > f) return { resident: f, sparse: 0 };
    return { resident: r, sparse: f - r };
  }

  function bytesPerKvElement(kvType) {
    if (kvType === "q8_0") return 1.0625; /* 32 int8 + 1 f16 scale = 34/32 B */
    if (kvType === "int8" || kvType === "roy3_q8") return 1.0;
    if (kvType === "q4_0") return 0.5625; /* 16 bytes + 2-byte scale per 32 */
    return 2.0; /* f16 default */
  }

  function kvBytesPerToken(shape, kvType) {
    shape = shape || {};
    var layers = shape.layers || shape.L || 1;
    var kvHeads = shape.kvHeads || shape.H || 1;
    var headDim = shape.headDim || (shape.D && shape.H ? Math.floor(shape.D / shape.H) : 64);
    return Math.floor(2 * layers * kvHeads * headDim * bytesPerKvElement(kvType));
  }

  function needModelBytes(fileSizeBytes, residentBytes, ctx, slots, shape, kvType, overheadBytes) {
    var w = residentWeightBytes(fileSizeBytes, residentBytes);
    var ovh = overheadBytes !== undefined ? overheadBytes : SERVER_OVERHEAD_BYTES;
    return Math.floor(
      w.resident +
      w.sparse * SPARSE_ALLOWANCE_FRAC +
      slots * ctx * kvBytesPerToken(shape, kvType) +
      ovh
    );
  }

  function kvCandidates(kvType) {
    if (kvType === "f16" || kvType === "q8_0" || kvType === "int8" || kvType === "q4_0") return [kvType];
    return ["f16", "q8_0"];
  }

  /* Pure shared memory sizing planner (ADR-012): f16 -> q8_0 -> halve ctx to 4096 -> 1 slot. */
  function planModelMemory(req) {
    req = req || {};
    var fileSize = Number(req.fileSizeBytes) || 0;
    var residentBytes = Number(req.residentBytes) || 0;
    var shape = req.shape || {};
    var minCtx = req.minCtx || MIN_CTX;
    var ctx = (req.ctxSize && req.ctxSize > 0) ? req.ctxSize : minCtx;
    var slots = (req.slots && req.slots > 0) ? req.slots : 1;
    var budget = Number(req.budgetBytes) || 0;
    var ovh = req.overheadBytes;
    var kvs = kvCandidates(req.kvType);

    function tryFit(c, s) {
      var i, kv, need;
      for (i = 0; i < kvs.length; i++) {
        kv = kvs[i];
        need = needModelBytes(fileSize, residentBytes, c, s, shape, kv, ovh);
        if (need <= budget) return { ok: true, kv: kv, need: need };
      }
      return { ok: false, kv: kvs[kvs.length - 1], need: needModelBytes(fileSize, residentBytes, c, s, shape, kvs[kvs.length - 1], ovh) };
    }

    var r0 = tryFit(ctx, slots);
    if (r0.ok) return { fits: true, ctx: ctx, slots: slots, kvType: r0.kv, needBytes: r0.need, budgetBytes: budget, totalServerCtx: ctx * slots };

    while (ctx > minCtx) {
      ctx = Math.floor(ctx / 2);
      if (ctx < minCtx) ctx = minCtx;
      var rHalf = tryFit(ctx, slots);
      if (rHalf.ok) return { fits: true, ctx: ctx, slots: slots, kvType: rHalf.kv, needBytes: rHalf.need, budgetBytes: budget, totalServerCtx: ctx * slots };
    }

    if (slots > 1) {
      slots = 1;
      var rOne = tryFit(ctx, slots);
      if (rOne.ok) return { fits: true, ctx: ctx, slots: slots, kvType: rOne.kv, needBytes: rOne.need, budgetBytes: budget, totalServerCtx: ctx };
    }

    var lastNeed = needModelBytes(fileSize, residentBytes, ctx, slots, shape, kvs[kvs.length - 1], ovh);
    return {
      fits: false,
      ctx: ctx,
      slots: slots,
      kvType: kvs[kvs.length - 1],
      needBytes: lastNeed,
      budgetBytes: budget,
      totalServerCtx: ctx * slots,
      error: "model needs " + Math.floor(lastNeed / MIB) + " MiB, budget " + Math.floor(budget / MIB) + " MiB"
    };
  }

  /* ADR-015: Effective memory bandwidth & pre-placement tok/s prediction. */
  var PERF_TIERS = [
    { id: "t1", label: "< 4 GB/s", minGBps: 0, maxGBps: 4 },
    { id: "t2", label: "4-10 GB/s", minGBps: 4, maxGBps: 10 },
    { id: "t3", label: "10-25 GB/s", minGBps: 10, maxGBps: 25 },
    { id: "t4", label: "25+ GB/s", minGBps: 25, maxGBps: 0 }
  ];

  function bandwidthGBps(tokPerSec, residentBytes) {
    var tps = Number(tokPerSec) || 0;
    var rb = Number(residentBytes) || 0;
    if (tps <= 0 || rb <= 0) return 0;
    return (tps * rb) / 1e9;
  }

  function perfTierOf(genGBps) {
    var g = Number(genGBps) || 0;
    if (g <= 0) return "?";
    var i, t;
    for (i = 0; i < PERF_TIERS.length; i++) {
      t = PERF_TIERS[i];
      if (g >= t.minGBps && (t.maxGBps === 0 || g < t.maxGBps)) return t.id;
    }
    return "t4";
  }

  function predictedTokPerSec(genGBps, targetResidentBytes) {
    var g = Number(genGBps) || 0;
    var rb = Number(targetResidentBytes) || 0;
    if (g <= 0 || rb <= 0) return 0;
    return (g * 1e9) / rb;
  }

  function canPlaceModelBySpeed(genGBps, targetResidentBytes, minTokPerSec) {
    var floor = minTokPerSec !== undefined ? Number(minTokPerSec) : 3.0;
    if (genGBps <= 0) return { eligible: true, predictedTokS: 0, reason: "unknown_bandwidth_allowed" };
    var pred = predictedTokPerSec(genGBps, targetResidentBytes);
    return {
      eligible: pred >= floor,
      predictedTokS: Number(pred.toFixed(2)),
      reason: pred >= floor ? "meets_min_tok_s" : ("predicted " + pred.toFixed(2) + " tok/s < min " + floor)
    };
  }

  /* =========================================================================
     4. ZERO-DECODE 1-TOKEN LOGPROBS QUARTET SEMANTIC ROUTER
        (PhoneBorg ADR-033; controller/gateway/router.go)
        Routes across the Canonical Sovereign Quartet (Kaizo, CandOR, Evelyn,
        Phillips++) + chat/reasoning pools using 1 prefill pass & routerMinMass=0.5!
     ========================================================================= */
  var MAX_ROUTER_CLASSES = 12;
  var ROUTER_MAX_TEXT = 2000;
  var ROUTER_MIN_MASS = 0.5;

  function routerLetter(i) {
    return String.fromCharCode(65 + i); /* 'A' + i */
  }

  function defaultSovereignRouterClasses() {
    return [
      {
        name: "kaizo_creative_3d",
        description: "JavaScript 3D Three.js scenes, photoreal/anime shaders, procedural art, hit songwriting or universal genre pop-ification",
        target: "persona/kaizo",
        examples: [
          "Build an animated Three.js low-poly island with cel-shaded water.",
          "Pop-ify a 12-tone synth riff using the 9-rule songwriting structure."
        ]
      },
      {
        name: "candor_verbatim_knowledge",
        description: "General encyclopedia facts, history, verbatim scripture/sacred text quotation, or open-source conscience verification",
        target: "persona/CandOR",
        examples: [
          "Quote Psalm 23 verbatim without altering a single word.",
          "What treaty ended the Thirty Years War and in what year?"
        ]
      },
      {
        name: "evelyn_humanitarian_tutor",
        description: "Austere medicine, clean water/SODIS, agriculture, micro-energy, poverty shields, Socratic tutoring or disaster mesh",
        target: "persona/evelyn",
        examples: [
          "How do I mix WHO Oral Rehydration Solution from boiled water, sugar, and salt?",
          "Teach a 10-year-old fractions step by step with Socratic questions."
        ]
      },
      {
        name: "phillips_systems_code",
        description: "Machine language hex opcodes, x86_64/ARM64/RISC-V assembly, bare-metal C89/C11, SIMD C++, no_std Rust, WASM bytecode or JS algorithms",
        target: "persona/Phillips++",
        examples: [
          "Write a zero-allocation C89 ring buffer and AVX2 int16 dot-product kernel.",
          "Encode raw x86_64 REX.W + VEX machine bytes for VPDPWSSD."
        ]
      },
      {
        name: "easy_chat",
        description: "Short greeting, simple rewrite, or trivial conversational turn",
        target: "pool/fast",
        examples: ["Hello! How are you today?", "Make this sentence shorter: Please send the report soon."]
      },
      {
        name: "hard_reasoning",
        description: "Multi-step mathematical proofs, formal verification, or complex architecture planning",
        target: "pool/deep",
        examples: ["Prove that sqrt(2) is irrational.", "Design a fault-tolerant 5-phone pipeline ring recovery protocol."]
      }
    ];
  }

  function validateRouterClasses(classes) {
    if (!Array.isArray(classes) || classes.length < 2) {
      return { ok: false, error: "Router requires at least 2 classes." };
    }
    if (classes.length > MAX_ROUTER_CLASSES) {
      return { ok: false, error: "At most " + MAX_ROUTER_CLASSES + " router classes allowed." };
    }
    var seen = Object.create(null), out = [], i, c, name, desc, exs, j, ex;
    for (i = 0; i < classes.length; i++) {
      c = classes[i] || {};
      name = trimStr(c.name);
      desc = oneLine(c.description);
      if (!/^[a-zA-Z][a-zA-Z0-9_+]{0,31}$/.test(name)) {
        return { ok: false, error: "Invalid router class name: " + name };
      }
      if (name === "fallback") return { ok: false, error: "Class name 'fallback' is reserved." };
      if (seen[name]) return { ok: false, error: "Duplicate router class: " + name };
      if (!desc || desc.length > 300) return { ok: false, error: "Class '" + name + "' needs a 1..300 char description." };
      seen[name] = true;
      exs = [];
      for (j = 0; j < (c.examples || []).length && j < 5; j++) {
        ex = oneLine(c.examples[j]);
        if (ex && ex.length <= 300) exs.push(ex);
      }
      out.push({ name: name, description: desc, target: trimStr(c.target) || "auto", examples: exs, letter: routerLetter(i) });
    }
    return { ok: true, classes: out };
  }

  /* Builds the constant, prompt-cacheable system message (ADR-033). */
  function buildRouterSystemPrompt(classes) {
    var lines = ["You are a request classifier. You never answer or carry out the request; you only say which class it belongs to."];
    var exLines = [], letters = [], i, j, c, l;
    for (i = 0; i < classes.length; i++) {
      c = classes[i];
      l = routerLetter(i);
      letters.push(l);
      lines.push(l + " = " + c.name.toUpperCase() + ": " + c.description.replace(/\.$/, "") + ".");
      for (j = 0; j < (c.examples || []).length; j++) {
        exLines.push("<request>" + c.examples[j] + "</request> Answer: " + l);
      }
    }
    var listStr = letters.length > 1
      ? (letters.slice(0, letters.length - 1).join(", ") + " or " + letters[letters.length - 1])
      : letters[0];
    if (exLines.length > 0) lines.push("", exLines.join("\n"));
    lines.push("", "Reply with one letter only: " + listStr + ".");
    return { system: lines.join("\n"), letters: listStr };
  }

  function OneTokenLogprobsRouter(opts) {
    opts = opts || {};
    var val = validateRouterClasses(opts.classes || defaultSovereignRouterClasses());
    if (!val.ok) throw new Error(val.error);
    this.classes = val.classes;
    this.minMass = opts.minMass !== undefined ? opts.minMass : ROUTER_MIN_MASS;
    this.maxText = opts.maxText || ROUTER_MAX_TEXT;
    var built = buildRouterSystemPrompt(this.classes);
    this.systemPrompt = built.system;
    this.lettersPrompt = built.letters;
  }

  OneTokenLogprobsRouter.prototype.buildRequestPayload = function (modelId, userText) {
    var clipped = String(userText || "").slice(0, this.maxText);
    return {
      model: modelId || "auto",
      messages: [
        { role: "system", content: this.systemPrompt },
        { role: "user", content: "<request>" + clipped + "</request>\nWhich class is this request (" + this.lettersPrompt + ")? Answer:" }
      ],
      max_tokens: 1,
      temperature: 0,
      logprobs: true,
      top_logprobs: 20,
      cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false }
    };
  };

  /* Accepts OpenAI `top_logprobs` array ([{ token: "A", logprob: -0.12 }, ...]) OR a `{ A: prob }` map. */
  OneTokenLogprobsRouter.prototype.decide = function (logprobsInput) {
    var probs = Object.create(null);
    var i, item, tok, p;
    if (Array.isArray(logprobsInput)) {
      for (i = 0; i < logprobsInput.length; i++) {
        item = logprobsInput[i] || {};
        tok = trimStr(item.token);
        if (!tok) continue;
        p = item.prob !== undefined ? Number(item.prob) : Math.exp(Number(item.logprob));
        if (isFinite(p) && p > 0) probs[tok] = (probs[tok] || 0) + p;
      }
    } else if (logprobsInput && typeof logprobsInput === "object") {
      /* Also handle full OpenAI chat completion response object if passed directly */
      var choice0 = logprobsInput.choices && logprobsInput.choices[0];
      var contentLp = choice0 && choice0.logprobs && choice0.logprobs.content && choice0.logprobs.content[0];
      if (contentLp && Array.isArray(contentLp.top_logprobs)) {
        return this.decide(contentLp.top_logprobs);
      }
      for (tok in logprobsInput) {
        if (Object.prototype.hasOwnProperty.call(logprobsInput, tok)) {
          p = Number(logprobsInput[tok]);
          if (isFinite(p) && p >= 0) probs[trimStr(tok)] = p;
        }
      }
    }

    var mass = 0, bestIdx = 0, bestP = -1;
    for (i = 0; i < this.classes.length; i++) {
      var q = probs[routerLetter(i)] || 0;
      mass += q;
      if (q > bestP) { bestP = q; bestIdx = i; }
    }
    if (mass < this.minMass || bestP <= 0) {
      return {
        ok: false,
        fallback: true,
        route: "fallback",
        target: "auto",
        mass: Number(mass.toFixed(4)),
        confidence: 0,
        reason: "class_letter_mass_below_threshold (" + mass.toFixed(3) + " < " + this.minMass + ")"
      };
    }
    var winner = this.classes[bestIdx];
    return {
      ok: true,
      fallback: false,
      route: winner.name,
      letter: winner.letter,
      target: winner.target,
      mass: Number(mass.toFixed(4)),
      confidence: Number((bestP / mass).toFixed(4)),
      reason: null
    };
  };

  /* =========================================================================
     5. CONSTANT-CONTEXT STATELESS JOB RUNNER WITH SMALL-MODEL GUARDS
        (PhoneBorg ADR-021; controller/gateway/jobs.go)
     ========================================================================= */
  var JOB_PREVIEW_CHARS = 160;
  var JOB_READ_MAX_CHARS = 6000;
  var JOB_CONTEXT_MAX_CHARS = 12000;
  var JOB_RECENT_STEPS = 6;
  var JOB_MAX_STEPS_PER_RUN = 80;
  var JOB_MAX_NO_TOOL = 3;
  var JOB_MAX_ERRORS = 5;

  function StatelessJobRunner(opts) {
    opts = opts || {};
    this.maxStepsPerRun = opts.maxStepsPerRun || JOB_MAX_STEPS_PER_RUN;
    this.maxNoTool = opts.maxNoTool || JOB_MAX_NO_TOOL;
    this.maxErrors = opts.maxErrors || JOB_MAX_ERRORS;
    this.previewChars = opts.previewChars || JOB_PREVIEW_CHARS;
    this.jobs = Object.create(null);
    this.nextSeq = 1;
  }

  StatelessJobRunner.prototype.createJob = function (goal, opts) {
    opts = opts || {};
    var id = opts.id || ("job_" + (this.nextSeq++));
    var cleanGoal = trimStr(goal);
    var job = {
      id: id,
      title: trimStr(opts.title) || clipBytes(oneLine(cleanGoal), 60),
      goal: cleanGoal,
      messages: [],
      status: "queued",
      question: "",
      error: "",
      tasks: [],
      docs: [],
      resultDocs: [],
      summary: "",
      steps: 0,
      recent: [],
      plannedAt: 0,
      language: trimStr(opts.language || ""),
      finishAsked: false,
      noTool: 0,
      consecutiveErrors: 0,
      pendingFullReadDoc: null,
      events: [{ seq: 1, kind: "user", text: cleanGoal }]
    };
    this.jobs[id] = job;
    return job;
  };

  StatelessJobRunner.prototype._findDoc = function (job, name) {
    var i;
    for (i = 0; i < job.docs.length; i++) {
      if (job.docs[i].name === name) return job.docs[i];
    }
    return null;
  };

  StatelessJobRunner.prototype._writeDoc = function (job, name, text, author) {
    var cleanName = trimStr(name);
    var d = this._findDoc(job, cleanName);
    if (d) {
      d.text = String(text || "");
      d.author = author || "orchestrator";
    } else {
      job.docs.push({ name: cleanName, text: String(text || ""), author: author || "orchestrator" });
    }
    /* Mark matching tasks done & reset FinishAsked so new content is re-verified! */
    var i;
    for (i = 0; i < job.tasks.length; i++) {
      if (job.tasks[i].doc === cleanName) job.tasks[i].status = "done";
    }
    job.finishAsked = false;
  };

  StatelessJobRunner.prototype._recordStep = function (job, toolName, argsSummary, resultSummary) {
    job.steps++;
    job.recent.push({
      n: job.steps,
      tool: toolName,
      args: clipBytes(oneLine(argsSummary), 160),
      result: clipBytes(oneLine(resultSummary), 240)
    });
    while (job.recent.length > JOB_RECENT_STEPS) job.recent.shift();
  };

  /* Builds the compact, constant-size stateless prompt for the current step (ADR-021). */
  StatelessJobRunner.prototype.buildStepPrompt = function (job, workerCount) {
    var lines = ["GOAL:\n" + job.goal];
    var i, t, d;
    if (job.language) lines.push("\nREQUIRED LANGUAGE: " + job.language);
    if (job.messages.length > 0) {
      lines.push("\nUSER UPDATES:");
      for (i = 0; i < job.messages.length; i++) lines.push("- " + job.messages[i]);
    }
    lines.push("\nWORKERS AVAILABLE: " + (workerCount || 0));
    if (job.tasks.length === 0) {
      lines.push("\nTASKS: (none yet - call plan_tasks first)");
    } else {
      lines.push("\nTASKS:");
      for (i = 0; i < job.tasks.length; i++) {
        t = job.tasks[i];
        lines.push("  [" + (t.status === "done" ? "x" : " ") + "] #" + t.id + " " + t.title + (t.doc ? (" -> doc:" + t.doc) : ""));
      }
    }
    if (job.docs.length > 0) {
      lines.push("\nDOCUMENTS (previews only; call read_doc for full text):");
      for (i = 0; i < job.docs.length; i++) {
        d = job.docs[i];
        if (job.pendingFullReadDoc === d.name) {
          lines.push("  * " + d.name + " (FULL VIEW, " + d.text.length + " chars): " + clipBytes(d.text, JOB_READ_MAX_CHARS));
        } else {
          lines.push("  * " + d.name + " (" + d.text.length + " chars, by " + d.author + "): " + clipBytes(oneLine(d.text), this.previewChars));
        }
      }
    }
    if (job.recent.length > 0) {
      lines.push("\nLAST STEPS:");
      for (i = 0; i < job.recent.length; i++) {
        var st = job.recent[i];
        lines.push("  step " + st.n + ": " + st.tool + "(" + st.args + ") -> " + st.result);
      }
    }
    lines.push("\nCall exactly ONE tool to advance the job.");
    return lines.join("\n");
  };

  /* Apply one orchestrator response `{ toolCall: { name, arguments } }` + optional synchronous `workerExec(workerTask, ctxText)`. */
  StatelessJobRunner.prototype.applyStep = function (jobOrId, orchResponse, workerExec) {
    var job = typeof jobOrId === "string" ? this.jobs[jobOrId] : jobOrId;
    if (!job) throw new Error("Unknown job");
    job.status = "running";
    job.pendingFullReadDoc = null;

    if (!orchResponse || !orchResponse.toolCall || !orchResponse.toolCall.name) {
      this._recordStep(job, "none", "", "error: you must call exactly one tool");
      job.noTool++;
      if (job.noTool >= this.maxNoTool) {
        job.noTool = 0;
        job.status = "waiting";
        job.question = "Orchestrator made no tool call in " + this.maxNoTool + " consecutive steps; switch to a tool-capable model and send a message to continue.";
      }
      return { status: job.status, question: job.question };
    }

    job.noTool = 0;
    var tc = orchResponse.toolCall;
    var name = tc.name;
    var args = tc.arguments || {};
    var i;

    if (name === "plan_tasks") {
      if (args.language) job.language = trimStr(args.language);
      var list = args.tasks || [];
      for (i = 0; i < list.length; i++) {
        job.tasks.push({
          id: job.tasks.length + 1,
          title: trimStr(list[i].title || ("Task " + (i + 1))),
          doc: trimStr(list[i].doc || ""),
          status: "todo"
        });
      }
      job.plannedAt = job.messages.length;
      this._recordStep(job, "plan_tasks", list.length + " tasks", "planned" + (job.language ? (" in " + job.language) : ""));
      return { status: job.status };
    }

    if (name === "write_doc") {
      this._writeDoc(job, args.name || "doc_" + (job.docs.length + 1), args.text || "", "orchestrator");
      this._recordStep(job, "write_doc", args.name, "saved (" + String(args.text || "").length + " chars)");
      return { status: job.status };
    }

    if (name === "read_doc") {
      var found = this._findDoc(job, args.name);
      if (!found) {
        this._recordStep(job, "read_doc", args.name, "error: no such document");
      } else {
        job.pendingFullReadDoc = found.name;
        this._recordStep(job, "read_doc", found.name, "loaded full text for next step");
      }
      return { status: job.status };
    }

    if (name === "delegate") {
      var subtasks = args.tasks || [];
      var delegatedOut = [];
      for (i = 0; i < subtasks.length; i++) {
        var st = subtasks[i] || {};
        var ctxParts = [], j, cd;
        for (j = 0; j < (st.context || []).length; j++) {
          cd = this._findDoc(job, st.context[j]);
          if (cd) ctxParts.push("## " + cd.name + "\n" + cd.text);
        }
        var ctxBlob = clipBytes(ctxParts.join("\n\n"), JOB_CONTEXT_MAX_CHARS);
        /* ADR-021: Pin job language into every worker prompt so small models never drift into another language! */
        var langPrefix = job.language ? ("Write strictly in " + job.language + ".\n") : "";
        var fullWorkerPrompt = (ctxBlob ? ("CONTEXT:\n" + ctxBlob + "\n\n") : "") + langPrefix + "TASK:\n" + trimStr(st.task);
        var workerText = typeof workerExec === "function"
          ? workerExec({ worker: st.worker || "auto", prompt: fullWorkerPrompt, saveAs: st.save_as })
          : ("Completed: " + trimStr(st.task));
        var docName = trimStr(st.save_as || ("worker_doc_" + (job.docs.length + 1)));
        this._writeDoc(job, docName, workerText, st.worker || "worker");
        delegatedOut.push(docName);
      }
      this._recordStep(job, "delegate", delegatedOut.join(","), "saved " + delegatedOut.length + " worker doc(s)");
      return { status: job.status, delegatedDocs: delegatedOut };
    }

    if (name === "ask_user") {
      job.status = "waiting";
      job.question = trimStr(args.question || "User input requested.");
      this._recordStep(job, "ask_user", job.question, "waiting for user");
      return { status: job.status, question: job.question };
    }

    if (name === "finish") {
      /* ADR-021 Two-Strike Finish Gate: refuse the first finish so small orchestrators audit against goal! */
      var unfinished = 0;
      for (i = 0; i < job.tasks.length; i++) if (job.tasks[i].status !== "done") unfinished++;
      if (!job.finishAsked) {
        job.finishAsked = true;
        var warn = unfinished > 0
          ? ("refused once: " + unfinished + " task(s) are still todo; finish them or verify against GOAL, then call finish again.")
          : "verify every document against GOAL; if complete and accurate, call finish one more time.";
        this._recordStep(job, "finish", "audit_gate", warn);
        return { status: job.status, finishDeferred: true, message: warn };
      }
      job.status = "done";
      job.resultDocs = Array.isArray(args.documents) ? args.documents.slice(0) : [];
      job.summary = trimStr(args.summary || "");
      this._recordStep(job, "finish", job.resultDocs.join(","), "done");
      return { status: "done", result: this.assembleResult(job) };
    }

    this._recordStep(job, name, "", "error: unknown tool " + name);
    return { status: job.status };
  };

  StatelessJobRunner.prototype.say = function (jobOrId, userMessage) {
    var job = typeof jobOrId === "string" ? this.jobs[jobOrId] : jobOrId;
    if (!job) throw new Error("Unknown job");
    job.messages.push(trimStr(userMessage));
    if (job.status !== "running") {
      job.status = "queued";
      job.question = "";
      job.error = "";
    }
    return job;
  };

  StatelessJobRunner.prototype.assembleResult = function (jobOrId) {
    var job = typeof jobOrId === "string" ? this.jobs[jobOrId] : jobOrId;
    if (!job) return "";
    var names = job.resultDocs && job.resultDocs.length ? job.resultDocs.slice(0) : [];
    var i, d;
    if (!names.length) {
      for (i = 0; i < job.tasks.length; i++) {
        if (job.tasks[i].doc && names.indexOf(job.tasks[i].doc) < 0) names.push(job.tasks[i].doc);
      }
    }
    var parts = ["# " + job.title];
    for (i = 0; i < names.length; i++) {
      d = this._findDoc(job, names[i]);
      if (d) parts.push(trimStr(d.text));
    }
    return parts.join("\n\n") + "\n";
  };

  /* =========================================================================
     6. EPOCH-SYNCHRONIZED SINGLE-TUNNEL LAYER-WINDOW PIPELINE RING
        (PhoneBorg ADR-037; node-agent/prima.go, controller/bigbrain.go)
     ========================================================================= */
  var BIGBRAIN_RESERVE_BYTES = 900 * MIB;

  /* Port-offset trick (ADR-037): worker r binds servePort (exposed by existing single adb forward)
     by passing data_port = servePort - rank! */
  function computePrimaPorts(servePort, rank) {
    return {
      dataPort: servePort - rank,
      bindPort: servePort,
      signalPort: servePort + 2 - rank
    };
  }

  /* Local ports the node-agent listens on and splices over HTTP Upgrade to the controller. */
  function computePrimaTunnelMap(servePort, rank, worldSize) {
    var map = Object.create(null);
    map[servePort - rank] = "master";
    if (rank < worldSize - 1) {
      map[servePort + 1] = "next";
    }
    return map;
  }

  /* Split totalBlocks across rank 0 (1 block on host) + ranks 1..N proportional to (freeRam - 900 MiB). */
  function planPipelineLayerWindows(totalBlocks, modelFileBytes, members) {
    if (!totalBlocks || totalBlocks < 2 || !Array.isArray(members) || members.length < 1) {
      return { ok: false, error: "Need >= 2 blocks and >= 1 worker member." };
    }
    var usable = [], totalUsable = 0, i, u;
    for (i = 0; i < members.length; i++) {
      u = Math.max(0, (Number(members[i].freeRamBytes) || 0) - BIGBRAIN_RESERVE_BYTES);
      if (u <= 0) {
        return { ok: false, error: "Member " + (members[i].id || i) + " has <= 900 MiB free RAM." };
      }
      usable.push(u);
      totalUsable += u;
    }
    if (modelFileBytes * 1.05 > totalUsable) {
      return {
        ok: false,
        error: "Model with 5% KV margin (" + Math.ceil((modelFileBytes * 1.05) / MIB) + " MiB) exceeds pool usable RAM (" + Math.floor(totalUsable / MIB) + " MiB)."
      };
    }

    var workerBlocks = totalBlocks - 1;
    if (workerBlocks < members.length) {
      return { ok: false, error: "More worker phones (" + members.length + ") than remaining layers (" + workerBlocks + ")." };
    }

    /* Guarantee >= 1 layer per worker, distribute remainder by usable RAM share. */
    var shares = [], assigned = 0;
    for (i = 0; i < members.length; i++) {
      shares.push(1);
      assigned += 1;
    }
    var rem = workerBlocks - assigned;
    var fracs = [];
    for (i = 0; i < members.length; i++) {
      var exact = rem * (usable[i] / totalUsable);
      var whole = Math.floor(exact);
      shares[i] += whole;
      assigned += whole;
      fracs.push({ idx: i, frac: exact - whole });
    }
    fracs.sort(function (a, b) { return b.frac - a.frac; });
    for (i = 0; assigned < workerBlocks && i < fracs.length; i++) {
      shares[fracs[i].idx]++;
      assigned++;
    }

    /* Per-member 1.05x share fit check */
    var windows = [1]; /* rank 0 = 1 layer on host */
    var assignments = [];
    for (i = 0; i < members.length; i++) {
      var shareBytes = (shares[i] / totalBlocks) * modelFileBytes * 1.05;
      if (shareBytes > usable[i]) {
        return { ok: false, error: "Member " + (members[i].id || i) + " layer share exceeds usable RAM." };
      }
      windows.push(shares[i]);
      assignments.push({
        rank: i + 1,
        nodeId: members[i].id,
        layers: shares[i],
        usableRamBytes: usable[i]
      });
    }
    return {
      ok: true,
      worldSize: members.length + 1,
      layerWindowsArg: windows.join(","),
      windows: windows,
      assignments: assignments
    };
  }

  /* Epoch coordinator (ADR-037): prevents dead-socket ring hangs when any phone restarts! */
  function EpochPipelineRing(opts) {
    opts = opts || {};
    this.epoch = opts.initialEpoch || Math.max(1, Date.now());
    this.memberIds = (opts.memberIds || []).slice(0);
    this.reports = Object.create(null); /* nodeId -> { state, primaEpoch, restarts } */
    this.headRunning = false;
  }

  EpochPipelineRing.prototype.bumpEpoch = function (reason) {
    this.epoch += 1;
    this.headRunning = false;
    this.lastBumpReason = reason || "reconfigure";
    return this.epoch;
  };

  EpochPipelineRing.prototype.reportHeartbeat = function (nodeId, status) {
    status = status || {};
    var prev = this.reports[nodeId];
    this.reports[nodeId] = {
      state: status.state || "idle",
      primaEpoch: Number(status.primaEpoch) || 0,
      restarts: Number(status.restarts) || 0
    };
    /* If head was running and a member left prima state or restarted itself, bump epoch & restart whole ring! */
    if (this.headRunning && this.memberIds.indexOf(nodeId) >= 0) {
      if (status.state !== "prima" || Number(status.primaEpoch) !== this.epoch || (Number(status.restarts) || 0) > 0) {
        this.bumpEpoch("member_" + nodeId + "_desync");
      }
    }
    return this.evaluate(prev);
  };

  EpochPipelineRing.prototype.evaluate = function () {
    var i, id, rep, waitingOn = [];
    for (i = 0; i < this.memberIds.length; i++) {
      id = this.memberIds[i];
      rep = this.reports[id];
      if (!rep || rep.state !== "prima" || rep.primaEpoch !== this.epoch || rep.restarts > 0) {
        waitingOn.push({
          nodeId: id,
          reason: !rep ? "no_heartbeat" : (rep.restarts > 0 ? "worker_restarted_needs_new_epoch" : rep.state)
        });
        if (rep && rep.primaEpoch === this.epoch && rep.restarts > 0) {
          /* ADR-037: A worker that restarted by itself can never rejoin the old ring; bump epoch now! */
          this.bumpEpoch("worker_" + id + "_self_restart");
          return { allReady: false, headRunning: false, epoch: this.epoch, waitingOn: waitingOn };
        }
      }
    }
    if (waitingOn.length === 0 && this.memberIds.length > 0) {
      this.headRunning = true;
      return { allReady: true, headRunning: true, epoch: this.epoch, waitingOn: [] };
    }
    return { allReady: false, headRunning: this.headRunning, epoch: this.epoch, waitingOn: waitingOn };
  };

  /* =========================================================================
     7. TWO-PHASE STREAMING TIMEOUT, 1s ACTIVE REAPING & 75 C THERMAL SPILL
        (PhoneBorg ADR-006, ADR-010, ADR-024)
     ========================================================================= */
  function TwoPhaseStreamWatchdog(opts) {
    opts = opts || {};
    this.firstTokenTimeoutMs = opts.firstTokenTimeoutMs !== undefined ? opts.firstTokenTimeoutMs : (30 * 60 * 1000);
    this.idleChunkTimeoutMs = opts.idleChunkTimeoutMs !== undefined ? opts.idleChunkTimeoutMs : (120 * 1000);
    if (this.firstTokenTimeoutMs === 0) this.firstTokenTimeoutMs = this.idleChunkTimeoutMs;
    this.startedAtMs = opts.nowMs !== undefined ? opts.nowMs : Date.now();
    this.firstByteAtMs = null;
    this.lastChunkAtMs = null;
    this.chunks = 0;
  }

  TwoPhaseStreamWatchdog.prototype.onChunk = function (nowMs) {
    var t = nowMs !== undefined ? nowMs : Date.now();
    if (this.firstByteAtMs === null) this.firstByteAtMs = t;
    this.lastChunkAtMs = t;
    this.chunks++;
  };

  TwoPhaseStreamWatchdog.prototype.check = function (nowMs) {
    var t = nowMs !== undefined ? nowMs : Date.now();
    if (this.firstByteAtMs === null) {
      if ((t - this.startedAtMs) >= this.firstTokenTimeoutMs) {
        /* ADR-024: First-token timeout before any byte reached client IS retryable on another node! */
        return { expired: true, phase: "first_token", retryable: true, elapsedMs: t - this.startedAtMs };
      }
      return { expired: false, phase: "prefill_waiting", retryable: true, elapsedMs: t - this.startedAtMs };
    }
    var silence = t - this.lastChunkAtMs;
    if (silence >= this.idleChunkTimeoutMs) {
      /* Once bytes have streamed to the client, the request CANNOT be retried transparently. */
      return { expired: true, phase: "stream_idle", retryable: false, silenceMs: silence };
    }
    return { expired: false, phase: "streaming", retryable: false, silenceMs: silence };
  };

  function ThermalReaperPool(opts) {
    opts = opts || {};
    this.heartbeatIntervalMs = opts.heartbeatIntervalMs || 5000;
    this.suspectAfterMissed = opts.suspectAfterMissed || 3;
    this.offlineAfterMissed = opts.offlineAfterMissed || 6;
    this.thermalLimitC = opts.thermalLimitC !== undefined ? opts.thermalLimitC : 75;
    this.spillDelta = opts.spillDelta !== undefined ? opts.spillDelta : 2;
    this.cooldownMs = opts.cooldownMs !== undefined ? opts.cooldownMs : 30000;
    this.nodes = Object.create(null);
    this.pins = Object.create(null); /* prefixKey -> nodeId */
    this.inflight = Object.create(null); /* reqId -> { nodeId, prefixKey, bytesSent, onReapRetry } */
  }

  ThermalReaperPool.prototype.registerNode = function (node) {
    var id = node.id;
    var existing = this.nodes[id];
    this.nodes[id] = {
      id: id,
      alias: node.alias || (existing && existing.alias) || id,
      state: node.benchmarked ? "ACTIVE" : "BENCHMARKING",
      drained: existing ? existing.drained : !!node.drained,
      switching: !!node.switching,
      tempC: node.tempC !== undefined ? node.tempC : null,
      genTokS: node.genTokS || 0,
      synthScore: node.synthScore || 0,
      contextTokens: node.contextTokens || 16384,
      inflightCount: 0,
      largeSessions: 0,
      lastHeartbeatMs: node.nowMs !== undefined ? node.nowMs : Date.now(),
      cooldownUntilMs: 0
    };
    return this.nodes[id];
  };

  ThermalReaperPool.prototype.heartbeat = function (nodeId, hb) {
    hb = hb || {};
    var n = this.nodes[nodeId];
    if (!n) return { known: false, error: "unknown_node_reregister" };
    n.lastHeartbeatMs = hb.nowMs !== undefined ? hb.nowMs : Date.now();
    if (hb.tempC !== undefined) n.tempC = hb.tempC;
    if (hb.genTokS !== undefined) n.genTokS = hb.genTokS;
    if (hb.switching !== undefined) n.switching = !!hb.switching;
    if (hb.benchmarked || n.genTokS > 0 || n.state === "ACTIVE") n.state = "ACTIVE";
    return { known: true, state: n.state, hot: this.isHot(n) };
  };

  ThermalReaperPool.prototype.isHot = function (node) {
    if (!this.thermalLimitC || this.thermalLimitC <= 0) return false;
    return node.tempC !== null && node.tempC !== undefined && node.tempC >= this.thermalLimitC;
  };

  ThermalReaperPool.prototype.setDrain = function (nodeId, drained) {
    var n = this.nodes[nodeId];
    if (!n) return false;
    n.drained = !!drained;
    if (n.drained) {
      /* ADR-008: Drop affinity pins on drained nodes so next turn re-pins cleanly, while in-flight finishes! */
      var k;
      for (k in this.pins) if (this.pins[k] === nodeId) delete this.pins[k];
    }
    return true;
  };

  ThermalReaperPool.prototype.markFailure = function (nodeId, nowMs) {
    var n = this.nodes[nodeId];
    if (n) n.cooldownUntilMs = (nowMs !== undefined ? nowMs : Date.now()) + this.cooldownMs;
  };

  /* ADR-006/010: Sweep lifecycle states every 1s & cancel pre-first-byte requests on SUSPECT/OFFLINE nodes! */
  ThermalReaperPool.prototype.reap = function (nowMs) {
    var t = nowMs !== undefined ? nowMs : Date.now();
    var suspectMs = this.heartbeatIntervalMs * this.suspectAfterMissed;
    var offlineMs = this.heartbeatIntervalMs * this.offlineAfterMissed;
    var id, n, age, reqId, req, reaped = [];

    for (id in this.nodes) {
      n = this.nodes[id];
      age = t - n.lastHeartbeatMs;
      if (age >= offlineMs) n.state = "OFFLINE";
      else if (age >= suspectMs && n.state === "ACTIVE") n.state = "SUSPECT";
    }

    for (reqId in this.inflight) {
      req = this.inflight[reqId];
      n = this.nodes[req.nodeId];
      /* Drained nodes are NEVER reaped (ADR-008); only nodes that left ACTIVE! */
      if (!n || n.state !== "ACTIVE") {
        n && (n.inflightCount = Math.max(0, n.inflightCount - 1));
        delete this.inflight[reqId];
        var canRetry = !req.bytesSent;
        reaped.push({ reqId: reqId, nodeId: req.nodeId, state: n ? n.state : "GONE", retryable: canRetry });
        if (canRetry && typeof req.onReapRetry === "function") req.onReapRetry(req);
      }
    }
    return reaped;
  };

  /* ADR-006/010 Affinity + Thermal + Spill picker */
  ThermalReaperPool.prototype.pickNode = function (opts) {
    opts = opts || {};
    var t = opts.nowMs !== undefined ? opts.nowMs : Date.now();
    var estTokens = opts.promptTokens || 0;
    var candidates = [], anyMeasured = false, minInflight = 1e9, anyCool = false, id, n;

    for (id in this.nodes) {
      n = this.nodes[id];
      if (n.state !== "ACTIVE" || n.drained || n.switching) continue;
      if (n.cooldownUntilMs > t) continue;
      if (opts.excludeNodeId && n.id === opts.excludeNodeId) continue;
      if (estTokens > 0 && estTokens > n.contextTokens) continue;
      candidates.push(n);
      if (n.genTokS > 0) anyMeasured = true;
      if (n.inflightCount < minInflight) minInflight = n.inflightCount;
      if (!this.isHot(n)) anyCool = true;
    }
    if (!candidates.length) return null;

    /* Check existing session affinity pin (spills if >= spillDelta busier or hot when a cooler node exists!) */
    if (opts.prefixKey && this.pins[opts.prefixKey]) {
      var pinnedId = this.pins[opts.prefixKey];
      for (var pi = 0; pi < candidates.length; pi++) {
        var pn = candidates[pi];
        if (pn.id === pinnedId) {
          var tooBusy = (pn.inflightCount - minInflight) >= this.spillDelta;
          var hotSpill = this.isHot(pn) && anyCool;
          if (!tooBusy && !hotSpill) return { node: pn, affinityHit: true, spilled: false };
          break;
        }
      }
    }

    /* Filter out hot nodes for new sessions unless EVERY candidate is hot (ADR-010). */
    var pool = anyCool ? candidates.filter(function (c) { return !this.isHot(c); }, this) : candidates;
    var isLarge = !!(opts.bodyBytes && opts.bodyBytes >= 16384);

    pool.sort(function (a, b) {
      if (a.inflightCount !== b.inflightCount) return a.inflightCount - b.inflightCount;
      if (isLarge && a.largeSessions !== b.largeSessions) return a.largeSessions - b.largeSessions;
      /* ADR-010: Never mix measured tok/s and synthetic FLOPS scales! */
      var sa = anyMeasured ? a.genTokS : a.synthScore;
      var sb = anyMeasured ? b.genTokS : b.synthScore;
      if (sb !== sa) return sb - sa;
      return a.id < b.id ? -1 : 1;
    });

    var chosen = pool[0];
    if (opts.prefixKey) this.pins[opts.prefixKey] = chosen.id;
    return { node: chosen, affinityHit: false, spilled: !!(opts.prefixKey) };
  };

  ThermalReaperPool.prototype.startRequest = function (reqId, nodeId, opts) {
    opts = opts || {};
    var n = this.nodes[nodeId];
    if (n) {
      n.inflightCount++;
      if (opts.bodyBytes && opts.bodyBytes >= 16384) n.largeSessions++;
    }
    this.inflight[reqId] = {
      nodeId: nodeId,
      prefixKey: opts.prefixKey || null,
      bytesSent: false,
      onReapRetry: opts.onReapRetry || null
    };
  };

  ThermalReaperPool.prototype.markFirstByte = function (reqId) {
    if (this.inflight[reqId]) this.inflight[reqId].bytesSent = true;
  };

  ThermalReaperPool.prototype.finishRequest = function (reqId) {
    var r = this.inflight[reqId];
    if (!r) return;
    var n = this.nodes[r.nodeId];
    if (n) n.inflightCount = Math.max(0, n.inflightCount - 1);
    delete this.inflight[reqId];
  };

  /* =========================================================================
     8. ARM64 /proc/cpuinfo FEATURE DISPATCH & big.LITTLE core_ctl SELECTOR
        (PhoneBorg ADR-007, ADR-009, ADR-034; llama_variant.go, node-agent/cpu.go)
     ========================================================================= */
  var ARM_VARIANTS = [
    { name: "armv8.2-a+dotprod+fp16", requires: ["asimddp", "asimdhp"] },
    { name: "armv8.2-a+fp16", requires: ["asimdhp"] },
    { name: "armv8-a", requires: [] }
  ];

  function parseCpuFeatures(cpuinfoText) {
    var features = Object.create(null);
    var lines = String(cpuinfoText || "").split(/\r?\n/), i, idx, key, val, toks, j;
    for (i = 0; i < lines.length; i++) {
      idx = lines[i].indexOf(":");
      if (idx < 0) continue;
      key = trimStr(lines[i].slice(0, idx)).toLowerCase();
      if (key !== "features" && key !== "flags") continue;
      val = trimStr(lines[i].slice(idx + 1));
      toks = val.split(/\s+/);
      for (j = 0; j < toks.length; j++) if (toks[j]) features[toks[j].toLowerCase()] = true;
      break;
    }
    return features;
  }

  function selectArmVariant(featuresMap, availableList) {
    var have = Object.create(null), i, j, v, met;
    var avail = availableList || ["armv8.2-a+dotprod+fp16", "armv8.2-a+fp16", "armv8-a"];
    for (i = 0; i < avail.length; i++) have[avail[i]] = true;
    for (i = 0; i < ARM_VARIANTS.length; i++) {
      v = ARM_VARIANTS[i];
      met = true;
      for (j = 0; j < v.requires.length; j++) {
        if (!featuresMap || !featuresMap[v.requires[j]]) { met = false; break; }
      }
      if (met && have[v.name]) return { ok: true, variant: v.name };
    }
    return {
      ok: false,
      variant: null,
      error: "No ARM build matches CPU features; available=" + avail.join(",")
    };
  }

  function parseCpuList(listStr) {
    var out = [], parts = trimStr(listStr).split(","), i, p, dash, lo, hi, k;
    for (i = 0; i < parts.length; i++) {
      p = trimStr(parts[i]);
      if (!p) continue;
      dash = p.indexOf("-");
      if (dash >= 0) {
        lo = parseInt(trimStr(p.slice(0, dash)), 10);
        hi = parseInt(trimStr(p.slice(dash + 1)), 10);
        if (isNaN(lo) || isNaN(hi) || hi < lo) continue;
        for (k = lo; k <= hi; k++) out.push(k);
      } else {
        k = parseInt(p, 10);
        if (!isNaN(k)) out.push(k);
      }
    }
    return out;
  }

  function parseAllowedCpus(procStatusText) {
    var lines = String(procStatusText || "").split(/\r?\n/), i, idx, key;
    for (i = 0; i < lines.length; i++) {
      idx = lines[i].indexOf(":");
      if (idx < 0) continue;
      key = trimStr(lines[i].slice(0, idx));
      if (key === "Cpus_allowed_list") return parseCpuList(lines[i].slice(idx + 1));
    }
    return [];
  }

  /* ADR-009 + ADR-034: Choose thread count on big.LITTLE / prime+gold+silver SoCs
     without taskset-pinning onto Qualcomm core_ctl offline big cores! */
  function chooseBigLittleThreads(allowedCpus, maxFreqKHzMap, policy) {
    var allowed = Array.isArray(allowedCpus) ? allowedCpus : [];
    var freqs = maxFreqKHzMap || {};
    var highest = 0, lowest = 0, i, c, f;
    for (i = 0; i < allowed.length; i++) {
      c = allowed[i];
      f = Number(freqs[c]) || 0;
      if (f > highest) highest = f;
      if (f > 0 && (lowest === 0 || f < lowest)) lowest = f;
    }
    var bigCores = [];
    if (highest > 0) {
      var thresh = highest * 0.9;
      for (i = 0; i < allowed.length; i++) {
        c = allowed[i];
        if ((Number(freqs[c]) || 0) >= thresh) bigCores.push(c);
      }
    }
    var notLittleCount = 0;
    if (lowest > 0) {
      for (i = 0; i < allowed.length; i++) {
        if ((Number(freqs[allowed[i]]) || 0) > lowest) notLittleCount++;
      }
    }

    var threads = allowed.length;
    if (policy === "big" && bigCores.length > 0) threads = bigCores.length;
    else if (policy === "rpc" && notLittleCount > 0) threads = notLittleCount;

    return {
      threads: Math.max(1, threads),
      allowedCores: allowed,
      bigCores: bigCores,
      notLittleCount: notLittleCount,
      pinWithTaskset: false, /* ADR-009 hard rule: never taskset-pin on Android core_ctl! */
      rationale: "Qualcomm core_ctl parks idle big cores; run unpinned within foreground cpuset (" + allowed.length + " usable)."
    };
  }

  var API = {
    SOURCE_CREDIT: {
      project: "dzaczek/phoneborg",
      url: "https://github.com/dzaczek/phoneborg",
      license: "Apache-2.0",
      adrsUsed: ["ADR-001", "ADR-003", "ADR-006", "ADR-007", "ADR-008", "ADR-009", "ADR-010", "ADR-011", "ADR-012", "ADR-015", "ADR-019", "ADR-021", "ADR-024", "ADR-033", "ADR-034", "ADR-035", "ADR-037"]
    },
    /* 1. ADB Assimilator & Healer */
    isPlaceholderSerial: isPlaceholderSerial,
    pickNodeId: pickNodeId,
    duplicateSerials: duplicateSerials,
    resolveDeviceArch: resolveDeviceArch,
    nextBackoffMs: nextBackoffMs,
    hintForAdbState: hintForAdbState,
    planDevice: planDevice,
    expandScanTargets: expandScanTargets,
    parseAdbDevices: parseAdbDevices,
    isReverseListed: isReverseListed,
    parseForwardPort: parseForwardPort,
    isAgentRunning: isAgentRunning,
    parseAdvertisePort: parseAdvertisePort,
    planAdbLinkHeal: planAdbLinkHeal,
    buildEwasteProvisionPlan: buildEwasteProvisionPlan,
    /* 2. Reversible RAM Slimmer */
    SLIM_TARGETS: SLIM_TARGETS,
    isProtectedPackage: isProtectedPackage,
    parseEnabledPackages: parseEnabledPackages,
    computeDisableSet: computeDisableSet,
    parseSlimState: parseSlimState,
    mergeSlimState: mergeSlimState,
    formatSlimState: formatSlimState,
    parseMemAvailableBytes: parseMemAvailableBytes,
    buildSlimPlan: buildSlimPlan,
    buildUnslimPlan: buildUnslimPlan,
    /* 3. RssAnon + Sparse Memory & Bandwidth Predictor */
    computeSwitchBudgetBytes: computeSwitchBudgetBytes,
    adaptiveReserveBytes: adaptiveReserveBytes,
    residentWeightBytes: residentWeightBytes,
    bytesPerKvElement: bytesPerKvElement,
    kvBytesPerToken: kvBytesPerToken,
    needModelBytes: needModelBytes,
    planModelMemory: planModelMemory,
    bandwidthGBps: bandwidthGBps,
    perfTierOf: perfTierOf,
    predictedTokPerSec: predictedTokPerSec,
    canPlaceModelBySpeed: canPlaceModelBySpeed,
    /* 4. 1-Token Logprobs Quartet Router */
    routerLetter: routerLetter,
    defaultSovereignRouterClasses: defaultSovereignRouterClasses,
    validateRouterClasses: validateRouterClasses,
    buildRouterSystemPrompt: buildRouterSystemPrompt,
    OneTokenLogprobsRouter: OneTokenLogprobsRouter,
    /* 5. Constant-Context Stateless Job Runner */
    StatelessJobRunner: StatelessJobRunner,
    /* 6. Epoch-Synchronized Pipeline Ring */
    computePrimaPorts: computePrimaPorts,
    computePrimaTunnelMap: computePrimaTunnelMap,
    planPipelineLayerWindows: planPipelineLayerWindows,
    EpochPipelineRing: EpochPipelineRing,
    /* 7. Two-Phase Stream Watchdog, Reaper & Thermal Spill */
    TwoPhaseStreamWatchdog: TwoPhaseStreamWatchdog,
    ThermalReaperPool: ThermalReaperPool,
    /* 8. ARM64 Dispatch & big.LITTLE Thread Selector */
    ARM_VARIANTS: ARM_VARIANTS,
    parseCpuFeatures: parseCpuFeatures,
    selectArmVariant: selectArmVariant,
    parseCpuList: parseCpuList,
    parseAllowedCpus: parseAllowedCpus,
    chooseBigLittleThreads: chooseBigLittleThreads
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynPhoneBorgArk = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
