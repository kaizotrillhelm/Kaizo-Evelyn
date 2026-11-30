/* js/evelyn_kaizos_shell.js
 * Clean-room, zero-dependency ES5 KaizOS Shell-First & Unrooted Android/Termux Bootstrap Module.
 *
 * Adapts the user-space Android survival, conflict-safe package resolution, hardware-property GPU detection,
 * and Android 10+ network-sandbox workarounds from mayukh4/linux-android (MIT License, Copyright 2026 Mayukh Bagchi)
 * into a lightweight (<10 MB C-only / <100 MB Node+ROY3), zero-X11-bloat KaizOS command-line environment where:
 *   1. Opening the terminal gives immediate access to Evelyn and the Sovereign Quartet:
 *      - `evelyn`, `kaizo`, `candor` (CandOR), `phillips` (Phillips++) global shims (one-shot CLI, UNIX pipe, or REPL)
 *      - `? <question>` shell prefix + `command_not_found_handle` natural-language fallback
 *   2. Android's built-in touch on-screen keyboard works natively in Termux & Android WebView, augmented by a
 *      2-row `~/.termux/termux.properties` touch Extra Keys bar (`?`, `evelyn`, `/gui`, Quartet keys, arrows, TAB/CTRL).
 *   3. `/gui` opens `evelyn_matrix_gui.html` in the phone's built-in Android browser via `termux-open-url` (0 MB X11 bloat).
 *   4. Android 10+ `getifaddrs()` / `os.networkInterfaces()` EACCES restrictions fall back cleanly to `ip addr show wlan0`.
 *   5. Hardware-property GPU probe (`ro.hardware.egl` + `ro.hardware`, ignoring unreliable `ro.product.brand`) selects
 *      Adreno Turnip Vulkan (`mesa-vulkan-icd-freedreno`) vs Zink/SwRast on stock `mesa` + `vulkan-loader-generic`.
 *
 * Plain ES5, zero external dependencies; runs identically in file:// browsers and Node.js.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function" &&
    typeof process === "object" && !!process.versions && !!process.versions.node);

  var fs = isNode ? require("fs") : null;
  var path = isNode ? require("path") : null;
  var os = isNode ? require("os") : null;
  var cp = isNode ? require("child_process") : null;

  var DEFAULT_TERMUX_PREFIX = "/data/data/com.termux/files/usr";
  var DEFAULT_TERMUX_HOME = "/data/data/com.termux/files/home";

  /* Canonical Sovereign Quartet CLI profiles (exact spelling per AGENTS.md: Kaizo, CandOR, Evelyn, Phillips++) */
  var QUARTET_PROFILES = {
    evelyn: {
      cli: "evelyn",
      canonicalName: "Evelyn",
      mode: "M",
      tloraHint: "evelyn_humanitarian.tlora",
      domainSummary: "Universal Humanitarian, Austere Medicine, Water/Ag/Energy, Junk Sensors, Poverty Shields, Socratic/Braille Accessibility & Disaster Mesh Ark"
    },
    kaizo: {
      cli: "kaizo",
      canonicalName: "Kaizo",
      mode: "D",
      tloraHint: "kaizo_3d_music.tlora",
      domainSummary: "JavaScript 3D Scene / Movie / Gaming / Photorealism / Hit Songwriting & Universal Genre Pop-ifier / Personal Story Universe Music / Procedural Art / Tool Calling"
    },
    candor: {
      cli: "candor",
      canonicalName: "CandOR",
      mode: "R",
      tloraHint: "candor_encyclopedia.tlora",
      domainSummary: "General Knowledge Encyclopedia + Verbatim Religious/Scripture & Conscience Open-Source Castle Defense"
    },
    phillips: {
      cli: "phillips",
      canonicalName: "Phillips++",
      mode: "D",
      tloraHint: "phillips_polyglot_systems.tlora",
      domainSummary: "Pure Polyglot Systems & Machine-Level Programming Engine (Raw Hex Opcodes, Assembly, C89/C11, SIMD C++, no_std Rust, ES5/WASM JS)"
    }
  };

  function normalizeQuartetId(name) {
    var s = String(name || "evelyn").toLowerCase().replace(/[^a-z0-9+]/g, "");
    if (s === "kaizo") return "kaizo";
    if (s === "candor" || s === "drcandor") return "candor";
    if (s === "phillips" || s === "phillips++" || s === "phillipspp") return "phillips";
    return "evelyn";
  }

  function getQuartetProfile(name) {
    return QUARTET_PROFILES[normalizeQuartetId(name)];
  }

  /* =========================================================================
     1. ANDROID / TERMUX DETECTION & ANDROID 10+ SAFE LAN IP DISCOVERY
     ========================================================================= */
  function detectTermuxEnv(env, fsCheck) {
    var e = env || (isNode ? process.env : {}) || {};
    var prefix = e.PREFIX || DEFAULT_TERMUX_PREFIX;
    var home = e.HOME || e.USERPROFILE || DEFAULT_TERMUX_HOME;
    var hasPrefixDir = false;
    if (typeof fsCheck === "function") {
      hasPrefixDir = !!fsCheck(prefix);
    } else if (fs) {
      try { hasPrefixDir = fs.existsSync(prefix); } catch (_eP) { hasPrefixDir = false; }
    }
    var isTermux = !!(e.TERMUX_VERSION || (e.PREFIX && e.PREFIX.indexOf("com.termux") >= 0) || hasPrefixDir);
    var isAndroid = isTermux || (isNode && process.platform === "android");
    return {
      isTermux: isTermux,
      isAndroid: isAndroid,
      prefix: prefix,
      home: home,
      termuxVersion: e.TERMUX_VERSION || null
    };
  }

  function parseIpAddrOutput(text) {
    var raw = String(text || "");
    var lines = raw.split(/\r?\n/);
    var preferred = null;
    var fallback = null;
    var curIface = "";
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var hdr = line.match(/^\d+:\s+([^:@\s]+)/);
      if (hdr) curIface = hdr[1];
      var m = line.match(/\binet\s+(\d{1,3}(?:\.\d{1,3}){3})(?:\/\d+)?/);
      if (!m) continue;
      var ip = m[1];
      if (ip.indexOf("127.") === 0 || ip.indexOf("169.254.") === 0 || ip === "0.0.0.0") continue;
      if (/^(wlan|eth|en|ap|rndis)/i.test(curIface)) {
        preferred = ip;
        break;
      }
      if (!fallback) fallback = ip;
    }
    return preferred || fallback || null;
  }

  /* Android 10+ blocks getifaddrs() / /proc/net/dev in unrooted user-space, causing
   * os.networkInterfaces() to throw EACCES or return empty. Guard it cleanly and
   * fall back to `ip addr show wlan0` / `ip addr` before returning 127.0.0.1. */
  function safeDetectLanIp(opts) {
    var o = opts || {};
    var netFn = o.networkInterfacesFn || (os ? function () { return os.networkInterfaces(); } : null);
    var execFn = o.execFn || (cp ? function (cmd, args) {
      var r = cp.spawnSync(cmd, args, { encoding: "utf8", timeout: 1500 });
      return (r && r.status === 0) ? String(r.stdout || "") : "";
    } : null);

    var hadSandboxError = false;
    if (netFn) {
      try {
        var ifs = netFn() || {};
        var names = Object.keys(ifs);
        var best = null, anyIp = null;
        for (var i = 0; i < names.length; i++) {
          var iface = names[i];
          var list = ifs[iface] || [];
          for (var j = 0; j < list.length; j++) {
            var entry = list[j];
            var fam = entry && (entry.family === "IPv4" || entry.family === 4);
            if (!fam || entry.internal) continue;
            var addr = String(entry.address || "");
            if (!addr || addr.indexOf("127.") === 0 || addr.indexOf("169.254.") === 0) continue;
            if (/^(wlan|wi-fi|wifi|eth|en)/i.test(iface) && !best) best = addr;
            if (!anyIp) anyIp = addr;
          }
        }
        if (best || anyIp) {
          return { ip: best || anyIp, source: "os.networkInterfaces", androidSandboxBlocked: false };
        }
      } catch (_eIf) {
        hadSandboxError = true;
      }
    }

    if (execFn) {
      try {
        var wlanOut = execFn("ip", ["addr", "show", "wlan0"]);
        var ipW = parseIpAddrOutput("2: wlan0:\n" + wlanOut);
        if (ipW) return { ip: ipW, source: "ip_addr_wlan0", androidSandboxBlocked: hadSandboxError };
        var allOut = execFn("ip", ["addr"]);
        var ipA = parseIpAddrOutput(allOut);
        if (ipA) return { ip: ipA, source: "ip_addr", androidSandboxBlocked: hadSandboxError };
      } catch (_eIp) {}
    }

    return { ip: "127.0.0.1", source: "loopback_fallback", androidSandboxBlocked: hadSandboxError };
  }

  /* =========================================================================
     2. HARDWARE-PROPERTY GPU STACK DETECTION (ADRENO TURNIP vs ZINK/SWRAST)
     ========================================================================= */
  /* Never inspect ro.product.brand (vendors ship both Adreno and Mali under one brand).
   * Inspect ro.hardware.egl and ro.hardware, and prefer stock Mesa (with zink_dri.so) +
   * vulkan-loader-generic over legacy TUR mesa-zink to prevent libvulkan_freedreno.so overwrite. */
  function detectAndroidGpuStack(props, fsState) {
    var p = props || {};
    var f = fsState || {};
    var egl = String(p.egl || p["ro.hardware.egl"] || "").toLowerCase();
    var hw = String(p.hardware || p["ro.hardware"] || "").toLowerCase();
    var abi = String(p.abi || p["ro.product.cpu.abi"] || "arm64-v8a");
    var arch = String(p.arch || "aarch64");
    var isArm64 = (arch === "aarch64" || arch === "arm64" || abi.indexOf("arm64") === 0);

    var isAdreno = (egl.indexOf("adreno") >= 0 || hw.indexOf("adreno") >= 0 ||
      hw.indexOf("msm") >= 0 || hw.indexOf("qcom") >= 0 || hw.indexOf("sdm") >= 0 || hw.indexOf("sm") === 0);

    var gpuDriver = isAdreno ? "freedreno" : "zink_native";
    var stack = "stock";
    if (f.mesaZinkInstalled) {
      stack = "tur";
    } else if (f.hasStockZinkDri === false) {
      stack = "tur";
    }

    var packages = ["vulkan-loader-generic"];
    if (stack === "tur") {
      packages.unshift("mesa-zink");
      packages.push(isAdreno ? "mesa-zink-vulkan-icd-freedreno" : "mesa-zink-vulkan-icd-swrast");
    } else {
      packages.unshift("mesa");
      packages.push(isAdreno ? "mesa-vulkan-icd-freedreno" : "mesa-vulkan-icd-swrast");
    }

    return {
      isArm64: isArm64,
      isAdreno: isAdreno,
      gpuDriver: gpuDriver,
      gpuStack: stack,
      packages: packages,
      turnipIcdRelPath: isAdreno ? "share/vulkan/icd.d/freedreno_icd.aarch64.json" : null
    };
  }

  /* =========================================================================
     3. CONFLICT-SAFE PACKAGE RESOLVER (DEBIAN/TERMUX VERSION & PROVIDES LOGIC)
     ========================================================================= */
  function stripDepList(csv) {
    var parts = String(csv || "").split(",");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var name = parts[i].replace(/\(.*$/, "").replace(/\s+/g, "");
      if (name) out.push(name);
    }
    return out;
  }

  function parseDebianVersionConstraint(item) {
    var raw = String(item || "").replace(/^\s+|\s+$/g, "");
    if (!raw) return null;
    var m = raw.match(/^([^\s(]+)\s*(?:\(\s*([<>=]{1,2})\s*([^)\s]+)\s*\))?/);
    if (!m) return null;
    return {
      name: m[1],
      op: m[2] || null,
      version: m[3] || null
    };
  }

  function splitDebVerTokens(s) {
    var out = [];
    var re = /(\d+|\D+)/g, m;
    while ((m = re.exec(String(s || "")))) {
      out.push(/^\d+$/.test(m[1]) ? parseInt(m[1], 10) : m[1]);
    }
    return out;
  }

  function charOrderDeb(ch) {
    if (!ch) return 0;
    if (ch === "~") return -1;
    var c = ch.charCodeAt(0);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return c;
    return c + 256;
  }

  function compareDebNonDigit(a, b) {
    var len = Math.max(a.length, b.length);
    for (var i = 0; i < len; i++) {
      var oa = charOrderDeb(a.charAt(i));
      var ob = charOrderDeb(b.charAt(i));
      if (oa !== ob) return oa < ob ? -1 : 1;
    }
    return 0;
  }

  function compareDebPart(a, b) {
    var ta = splitDebVerTokens(a);
    var tb = splitDebVerTokens(b);
    var n = Math.max(ta.length, tb.length);
    for (var i = 0; i < n; i++) {
      var va = i < ta.length ? ta[i] : "";
      var vb = i < tb.length ? tb[i] : "";
      if (typeof va === "number" && typeof vb === "number") {
        if (va !== vb) return va < vb ? -1 : 1;
      } else if (typeof va === "number") {
        if (vb !== "") {
          var c1 = compareDebNonDigit("", String(vb));
          if (c1 !== 0) return c1;
        }
        if (va !== 0) return 1;
      } else if (typeof vb === "number") {
        if (va !== "") {
          var c2 = compareDebNonDigit(String(va), "");
          if (c2 !== 0) return c2;
        }
        if (vb !== 0) return -1;
      } else {
        var c3 = compareDebNonDigit(String(va), String(vb));
        if (c3 !== 0) return c3;
      }
    }
    return 0;
  }

  function splitEpochUpstreamRev(v) {
    var s = String(v || "0");
    var epoch = 0;
    var colon = s.indexOf(":");
    if (colon >= 0) {
      epoch = parseInt(s.slice(0, colon), 10) || 0;
      s = s.slice(colon + 1);
    }
    var dash = s.lastIndexOf("-");
    var upstream = dash >= 0 ? s.slice(0, dash) : s;
    var rev = dash >= 0 ? s.slice(dash + 1) : "0";
    return { epoch: epoch, upstream: upstream, rev: rev };
  }

  function compareDebianVersions(vA, op, vB) {
    var a = splitEpochUpstreamRev(vA);
    var b = splitEpochUpstreamRev(vB);
    var cmp = 0;
    if (a.epoch !== b.epoch) cmp = a.epoch < b.epoch ? -1 : 1;
    else {
      cmp = compareDebPart(a.upstream, b.upstream);
      if (cmp === 0) cmp = compareDebPart(a.rev, b.rev);
    }
    if (op === "<<" || op === "lt") return cmp < 0;
    if (op === "<=" || op === "<" || op === "le") return cmp <= 0;
    if (op === "=" || op === "eq") return cmp === 0;
    if (op === ">=" || op === ">" || op === "ge") return cmp >= 0;
    if (op === ">>" || op === "gt") return cmp > 0;
    return false;
  }

  /* Evaluates whether installing `candidatePkg` is already satisfied, safely swappable, or blocked.
   * `installedDb`: map of pkgName -> { status: "installed"|"config-files", version: "26b", provides: ["..."] } */
  function evaluatePackageInstall(candidatePkg, installedDb) {
    var db = installedDb || {};
    var pkgName = candidatePkg.name;
    if (db[pkgName] && db[pkgName].status === "installed") {
      return { action: "skip_installed", reason: "already installed" };
    }
    var dbKeys = Object.keys(db);
    for (var p = 0; p < dbKeys.length; p++) {
      var inst = db[dbKeys[p]];
      if (!inst || inst.status !== "installed") continue;
      var prov = Array.isArray(inst.provides) ? inst.provides : stripDepList(inst.provides || "");
      if (prov.indexOf(pkgName) >= 0) {
        return { action: "skip_provided", provider: dbKeys[p], reason: "provided by " + dbKeys[p] };
      }
    }

    var swappable = stripDepList((candidatePkg.replaces || "") + "," + (candidatePkg.provides || ""));
    var conflictItems = String(candidatePkg.conflicts || "").split(",");
    var swaps = [];
    for (var i = 0; i < conflictItems.length; i++) {
      var parsed = parseDebianVersionConstraint(conflictItems[i]);
      if (!parsed) continue;
      var target = db[parsed.name];
      if (!target || target.status !== "installed") continue;
      var violated = !parsed.op ? true : compareDebianVersions(target.version || "0", parsed.op, parsed.version || "0");
      if (!violated) continue;
      if (swappable.indexOf(parsed.name) >= 0) {
        swaps.push(parsed.name);
      } else {
        return { action: "skip_conflict", conflictWith: parsed.name, reason: "conflicts with " + parsed.name };
      }
    }

    return { action: "install", swaps: swaps };
  }

  /* =========================================================================
     4. TERMUX ON-SCREEN TOUCH KEYBOARD BAR & SHELL SCRIPTS GENERATOR
     ========================================================================= */
  /* Configures Termux's Extra Keys bar right above Android's native touch keyboard:
   * Row 1: ESC, `? ` (ask Evelyn immediately), `evelyn `, `/gui`, UP, TAB, CTRL
   * Row 2: `kaizo `, `candor `, `phillips `, `/quit`, LEFT, DOWN, RIGHT */
  function buildTermuxProperties(opts) {
    var o = opts || {};
    var rows = o.extraKeys || [
      [
        "ESC",
        { key: "? ", display: "? Ask" },
        { key: "evelyn ", display: "Evelyn" },
        { key: "/gui", display: "/gui" },
        "UP",
        "TAB",
        "CTRL"
      ],
      [
        { key: "kaizo ", display: "Kaizo" },
        { key: "candor ", display: "CandOR" },
        { key: "phillips ", display: "Phillips++" },
        { key: "/mode ", display: "/mode" },
        "LEFT",
        "DOWN",
        "RIGHT"
      ]
    ];
    var lines = [
      "# KaizOS Touch On-Screen Keyboard Bar (~/.termux/termux.properties)",
      "# Works with Android's built-in touch keyboard (0 MB X11/desktop bloat).",
      "extra-keys-style = default",
      "soft-keyboard-toggle-behavior = enable/disable",
      "bell-character = ignore",
      "extra-keys = " + JSON.stringify(rows),
      ""
    ];
    return lines.join("\n");
  }

  function buildKaizosGpuEnvScript(gpuInfo, prefix) {
    var pfx = prefix || "${PREFIX:-" + DEFAULT_TERMUX_PREFIX + "}";
    var g = gpuInfo || { gpuDriver: "zink_native" };
    var lines = [
      "#!" + pfx + "/bin/bash",
      "# KaizOS GPU & Vulkan environment (~/.config/kaizos-gpu.sh)",
      "export MESA_NO_ERROR=1",
      "export MESA_GL_VERSION_OVERRIDE=4.6",
      "export MESA_GLES_VERSION_OVERRIDE=3.2",
      "export GALLIUM_DRIVER=zink",
      "export MESA_LOADER_DRIVER_OVERRIDE=zink",
      "export TU_DEBUG=noconform",
      "export MESA_VK_WSI_PRESENT_MODE=immediate",
      "export ZINK_DESCRIPTORS=lazy"
    ];
    if (g.gpuDriver === "freedreno") {
      lines.push("export VK_ICD_FILENAMES=\"" + pfx + "/share/vulkan/icd.d/freedreno_icd.aarch64.json\"");
    }
    lines.push("");
    return lines.join("\n");
  }

  function buildQuartetShimScript(quartetKey, evelynRootExpr, shebangBin) {
    var q = getQuartetProfile(quartetKey);
    var sb = shebangBin || "/usr/bin/env sh";
    var rootRef = evelynRootExpr || "${KAIZOS_EVELYN_ROOT:-$HOME/evelyn}";
    var lines = [
      "#!" + sb,
      "# KaizOS instant CLI shim for " + q.canonicalName + " (" + q.cli + ")",
      "EVELYN_ROOT=\"" + rootRef + "\"",
      "DATA_DIR=\"${KAIZOS_DATA_DIR:-$HOME/.kaizos/evelyn_data}\"",
      "mkdir -p \"$DATA_DIR\" 2>/dev/null || true",
      "",
      "# Find default .roy3 model if present (ROY3 sovereign format only)",
      "ROY3_ARGS=\"\"",
      "if [ -f \"$EVELYN_ROOT/models/evelyn_coding_echo.roy3\" ]; then",
      "  ROY3_ARGS=\"--bin $EVELYN_ROOT/models/evelyn_coding_echo.roy3\"",
      "elif [ -f \"$EVELYN_ROOT/models/evelyn_coding_echo_micro.roy3\" ]; then",
      "  ROY3_ARGS=\"--bin $EVELYN_ROOT/models/evelyn_coding_echo_micro.roy3\"",
      "fi",
      "",
      "if command -v node >/dev/null 2>&1 && [ -f \"$EVELYN_ROOT/js/evelyn_cli.js\" ]; then",
      "  # shellcheck disable=SC2086",
      "  exec node \"$EVELYN_ROOT/js/evelyn_cli.js\" --data \"$DATA_DIR\" --quartet " + q.cli + " $ROY3_ARGS \"$@\"",
      "elif [ -x \"$EVELYN_ROOT/c/out/evelyn\" ]; then",
      "  if [ $# -gt 0 ]; then",
      "    printf '%s\\n/quit\\n' \"$*\" | \"$EVELYN_ROOT/c/out/evelyn\"",
      "    exit $?",
      "  fi",
      "  exec \"$EVELYN_ROOT/c/out/evelyn\"",
      "else",
      "  echo \"KaizOS: neither node nor compiled c/out/evelyn found in $EVELYN_ROOT\" >&2",
      "  exit 1",
      "fi",
      ""
    ];
    return lines.join("\n");
  }

  function buildKaizosShellRc(opts) {
    var o = opts || {};
    var evelynRoot = o.evelynRoot || "$HOME/evelyn";
    var binDir = o.binDir || "$HOME/.kaizos/bin";
    var lines = [
      "# KaizOS Shell-First Profile (~/.config/kaizos-shell.sh)",
      "# Immediate command-line access to Evelyn & the Sovereign Quartet (Kaizo, CandOR, Evelyn, Phillips++).",
      "export KAIZOS_EVELYN_ROOT=\"${KAIZOS_EVELYN_ROOT:-" + evelynRoot + "}\"",
      "export KAIZOS_DATA_DIR=\"${KAIZOS_DATA_DIR:-$HOME/.kaizos/evelyn_data}\"",
      "case \":$PATH:\" in",
      "  *\":\"" + binDir + "\":\"*) ;;",
      "  *) export PATH=\"" + binDir + ":$PATH\" ;;",
      "esac",
      "[ -f \"$HOME/.config/kaizos-gpu.sh\" ] && . \"$HOME/.config/kaizos-gpu.sh\" 2>/dev/null || true",
      "",
      "# `? <question>` asks Evelyn immediately from the raw shell prompt (no quotes needed for plain words)",
      "'?'() {",
      "  if [ $# -eq 0 ]; then",
      "    evelyn",
      "  else",
      "    evelyn --ask \"$*\"",
      "  fi",
      "}",
      "",
      "# Open Evelyn Matrix GUI in Android's native built-in browser (0 MB X11 bloat)",
      "kaizos-gui() {",
      "  evelyn --ask \"/gui ${1:-8787}\"",
      "}",
      "",
      "# Route unknown natural-language shell lines to Evelyn when interactive",
      "command_not_found_handle() {",
      "  if [ $# -ge 2 ] && command -v evelyn >/dev/null 2>&1; then",
      "    printf '[KaizOS -> Evelyn] '",
      "    evelyn --ask \"$*\"",
      "    return 0",
      "  fi",
      "  printf 'kaizos: %s: command not found (tip: prefix questions with ? or run evelyn)\\n' \"$1\" >&2",
      "  return 127",
      "}",
      "",
      "if [ -n \"${PS1:-}\" ] && [ -z \"${KAIZOS_BANNER_SHOWN:-}\" ]; then",
      "  export KAIZOS_BANNER_SHOWN=1",
      "  printf '\\033[0;36m[KaizOS]\\033[0m Evelyn ready: type \\033[1;32mevelyn\\033[0m (REPL), \\033[1;32m? <question>\\033[0m, \\033[1;32mkaizo\\033[0m, \\033[1;32mcandor\\033[0m, \\033[1;32mphillips\\033[0m, or \\033[1;32mkaizos-gui\\033[0m\\n'",
      "fi",
      ""
    ];
    return lines.join("\n");
  }

  function buildStartStopScripts(opts) {
    var o = opts || {};
    var pfx = o.prefix || "${PREFIX:-" + DEFAULT_TERMUX_PREFIX + "}";
    var evelynRoot = o.evelynRoot || "$HOME/evelyn";
    var port = Number(o.port) || 8787;
    var lanFlag = o.lan ? " --lan" : "";

    var startLines = [
      "#!" + pfx + "/bin/bash",
      "# KaizOS Background Ark & Evelyn Matrix Server Launcher",
      "EVELYN_ROOT=\"${KAIZOS_EVELYN_ROOT:-" + evelynRoot + "}\"",
      "PORT=\"${1:-" + port + "}\"",
      "",
      "if command -v termux-wake-lock >/dev/null 2>&1; then",
      "  termux-wake-lock",
      "  echo \"[*] Termux wake-lock acquired.\"",
      "fi",
      "",
      "# Clean up any stale D-Bus socket left behind by an Android SIGKILL",
      "rm -f \"" + pfx + "/var/run/dbus/session_bus_socket\" 2>/dev/null || true",
      "",
      "# Time-bounded optional PulseAudio start (wedged Android audio HAL must never hang boot)",
      "if command -v pulseaudio >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then",
      "  timeout 10 pulseaudio --start --exit-idle-time=-1 2>/dev/null || true",
      "  timeout 5 pactl load-module module-native-protocol-tcp auth-ip-acl=127.0.0.1 auth-anonymous=1 2>/dev/null || true",
      "fi",
      "",
      "# Optional SSH server (Termux unprivileged port 8022)",
      "if command -v sshd >/dev/null 2>&1; then",
      "  pgrep -x sshd >/dev/null 2>&1 || sshd 2>/dev/null || true",
      "fi",
      "",
      "pkill -f \"evelyn_gui_server.js\" 2>/dev/null || true",
      "nohup node \"$EVELYN_ROOT/tools/evelyn_gui_server.js\" --port \"$PORT\"" + lanFlag + " > \"$HOME/.kaizos/gui_server.log\" 2>&1 &",
      "sleep 1",
      "PHONE_IP=$(ip addr show wlan0 2>/dev/null | awk '/inet / {sub(/\\/.*/, \"\", $2); print $2; exit}')",
      "echo \"[KaizOS] Evelyn Matrix Studio running on http://${PHONE_IP:-127.0.0.1}:$PORT/js/evelyn_matrix_gui.html\"",
      "if command -v termux-open-url >/dev/null 2>&1; then",
      "  termux-open-url \"http://127.0.0.1:$PORT/js/evelyn_matrix_gui.html\" >/dev/null 2>&1 || true",
      "fi",
      ""
    ];

    var stopLines = [
      "#!" + pfx + "/bin/bash",
      "# Stop KaizOS Background Ark Server",
      "pkill -f \"evelyn_gui_server.js\" 2>/dev/null || true",
      "if command -v termux-wake-unlock >/dev/null 2>&1; then",
      "  termux-wake-unlock 2>/dev/null || true",
      "fi",
      "echo \"[KaizOS] Background server stopped (CLI `evelyn` and `?` remain active).\"",
      ""
    ];

    return {
      startScript: startLines.join("\n"),
      stopScript: stopLines.join("\n")
    };
  }

  /* Opens a local URL in the platform's built-in browser (Termux `termux-open-url` / Android Intent on phones,
   * avoiding 2+ GB X11/Firefox desktop installs). */
  function openUrlCrossPlatform(url, opts) {
    var o = opts || {};
    var spawnFn = o.spawnFn || (cp ? function (cmd, args) {
      var child = cp.spawn(cmd, args, { detached: true, stdio: "ignore" });
      if (child && typeof child.unref === "function") child.unref();
      return true;
    } : null);
    var hasCmdFn = o.hasCmdFn || (cp ? function (bin) {
      var probe = cp.spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore", timeout: 1000 });
      return !!(probe && probe.status === 0);
    } : function () { return false; });

    var tEnv = detectTermuxEnv(o.env, o.fsCheck);
    var plat = o.platform || (isNode ? process.platform : "browser");

    if (!spawnFn) return { launched: false, method: "none" };

    try {
      if (tEnv.isTermux || tEnv.isAndroid) {
        var termuxOpenBin = tEnv.prefix + "/bin/termux-open-url";
        if ((fs && fs.existsSync(termuxOpenBin)) || hasCmdFn("termux-open-url")) {
          spawnFn("termux-open-url", [url]);
          return { launched: true, method: "termux-open-url" };
        }
        spawnFn("am", ["start", "-a", "android.intent.action.VIEW", "-d", url]);
        return { launched: true, method: "android-am-view" };
      }
      if (plat === "win32") {
        spawnFn("cmd.exe", ["/c", "start", "", url]);
        return { launched: true, method: "win32-start" };
      }
      if (plat === "darwin") {
        spawnFn("open", [url]);
        return { launched: true, method: "darwin-open" };
      }
      if (hasCmdFn("xdg-open")) {
        spawnFn("xdg-open", [url]);
        return { launched: true, method: "xdg-open" };
      }
    } catch (_eLaunch) {}
    return { launched: false, method: "unavailable" };
  }

  /* Materializes the complete KaizOS shell, shim, GPU, launcher, and Termux touch-keyboard kit into `targetDir`. */
  function installKaizosKit(targetDir, opts) {
    if (!fs || !path) throw new Error("installKaizosKit requires Node.js fs/path");
    var o = opts || {};
    var outRoot = path.resolve(targetDir);
    var binDir = path.join(outRoot, "bin");
    var cfgDir = path.join(outRoot, "config");
    var termuxDir = path.join(outRoot, "termux");
    var evelynRoot = o.evelynRoot || path.resolve(__dirname, "..");

    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(termuxDir, { recursive: true });

    var written = [];
    function writeItem(filePath, content, executable) {
      fs.writeFileSync(filePath, content, "utf8");
      if (executable && process.platform !== "win32") {
        try { fs.chmodSync(filePath, 493); } catch (_eCh) {} /* 0755 */
      }
      written.push({ path: filePath, bytes: Buffer.byteLength(content, "utf8") });
    }

    var qKeys = ["evelyn", "kaizo", "candor", "phillips"];
    for (var i = 0; i < qKeys.length; i++) {
      writeItem(path.join(binDir, qKeys[i]), buildQuartetShimScript(qKeys[i], evelynRoot, o.shebangBin), true);
    }

    var gpuInfo = detectAndroidGpuStack(o.gpuProps || {}, o.gpuFsState || {});
    writeItem(path.join(cfgDir, "kaizos-gpu.sh"), buildKaizosGpuEnvScript(gpuInfo, o.prefix || "/usr/bin/env"), true);
    writeItem(path.join(cfgDir, "kaizos-shell.sh"), buildKaizosShellRc({ evelynRoot: evelynRoot, binDir: binDir }), false);
    writeItem(path.join(termuxDir, "termux.properties"), buildTermuxProperties(o), false);

    var launchers = buildStartStopScripts({ prefix: o.prefix || "/usr", evelynRoot: evelynRoot, port: o.port || 8787, lan: !!o.lan });
    writeItem(path.join(outRoot, "start-kaizos.sh"), launchers.startScript, true);
    writeItem(path.join(outRoot, "stop-kaizos.sh"), launchers.stopScript, true);

    var totalBytes = 0;
    for (var w = 0; w < written.length; w++) totalBytes += written[w].bytes;

    return {
      ok: true,
      targetDir: outRoot,
      binDir: binDir,
      termuxPropertiesPath: path.join(termuxDir, "termux.properties"),
      shellRcPath: path.join(cfgDir, "kaizos-shell.sh"),
      gpuInfo: gpuInfo,
      totalBytes: totalBytes,
      files: written
    };
  }

  function statusSummary(opts) {
    var o = opts || {};
    var tEnv = detectTermuxEnv(o.env, o.fsCheck);
    var lan = safeDetectLanIp(o);
    var gpu = detectAndroidGpuStack(o.gpuProps || {}, o.gpuFsState || {});
    return {
      os: "KaizOS Shell-First",
      isTermux: tEnv.isTermux,
      isAndroid: tEnv.isAndroid,
      prefix: tEnv.prefix,
      lanIp: lan.ip,
      lanIpSource: lan.source,
      androidSandboxBlocked: lan.androidSandboxBlocked,
      gpuDriver: gpu.gpuDriver,
      gpuStack: gpu.gpuStack,
      quartetCommands: ["evelyn", "kaizo", "candor", "phillips", "?"],
      onScreenKeyboardExtraKeys: true,
      x11BloatRequiredBytes: 0
    };
  }

  var API = {
    DEFAULT_TERMUX_PREFIX: DEFAULT_TERMUX_PREFIX,
    DEFAULT_TERMUX_HOME: DEFAULT_TERMUX_HOME,
    QUARTET_PROFILES: QUARTET_PROFILES,
    normalizeQuartetId: normalizeQuartetId,
    getQuartetProfile: getQuartetProfile,
    detectTermuxEnv: detectTermuxEnv,
    parseIpAddrOutput: parseIpAddrOutput,
    safeDetectLanIp: safeDetectLanIp,
    detectAndroidGpuStack: detectAndroidGpuStack,
    parseDebianVersionConstraint: parseDebianVersionConstraint,
    compareDebianVersions: compareDebianVersions,
    evaluatePackageInstall: evaluatePackageInstall,
    buildTermuxProperties: buildTermuxProperties,
    buildKaizosGpuEnvScript: buildKaizosGpuEnvScript,
    buildQuartetShimScript: buildQuartetShimScript,
    buildKaizosShellRc: buildKaizosShellRc,
    buildStartStopScripts: buildStartStopScripts,
    openUrlCrossPlatform: openUrlCrossPlatform,
    installKaizosKit: installKaizosKit,
    statusSummary: statusSummary
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynKaizosShell = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
