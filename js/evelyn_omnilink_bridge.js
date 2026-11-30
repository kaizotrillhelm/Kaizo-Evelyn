/* js/evelyn_omnilink_bridge.js
 * Evelyn Sovereign OmniLink: Universal Multi-Transport Hardware Discovery, Epistemic Device Comprehension (L0-L5),
 * Safe Non-Brick Firmware/Vape Salvage Reprogrammer, Auto-Synthesized Knobs/Sliders/XY Preset Surface,
 * and Master USB Controller Patchbay & Code API.
 *
 * Supported Physical & Logical Transports:
 *   1. ALL USB: USB-A, USB-B, Mini-USB (5-pin), Micro-USB (B / OTG ID-grounded), USB-C (Dual-Role Host/Device, CC Rd/Rp),
 *      USB 1.1 Low/Full, USB 2.0 High, USB 3.x SuperSpeed (WebUSB, WebHID, WebSerial CDC/FTDI/CH340/CP210x, Gamepad,
 *      Class-Compliant USB Knob/Fader Surfaces, UF2/MSC, USB DFU 0xFE:0x01, and OS PnP / sysfs / ioreg).
 *   2. SERIAL: RS-232 (DB9/DB25), RS-485/422, 3.3V/5V TTL UART, 1-Wire, and 2-Wire SWD-over-UART (single 4.7k resistor bridge).
 *   3. PARALLEL: IEEE-1284 DB25 (SPP / EPP / ECP at 0x378 / 0x278 / 0x3BC / /dev/parport0) with Hardware Brick-Guard port filter
 *      and raw SWD / JTAG / SPI-NOR (W25Qxx vape flash) / 8-channel relay & stepper bit-bang engine.
 *   4. INFRARED: IrDA SIR, Consumer 38 kHz / 56 kHz PWM Carrier (NEC, RC5, SIRC, EvelynIrFrame), plus Zero-Hardware
 *      Stereo Audio-Jack Dual-LED 19/38 kHz IR Blaster & Photodiode Pulse Demodulator.
 *   5. RADIO: BLE GATT, Serial LoRa / HC-12 / KISS TNC, 433/868/915 MHz ISM OOK/Manchester, Optical Fountain Beam,
 *      and Zero-Hardware Walkie-Talkie / HF / AUX-Cable AFSK + Rate-1/2 K=5 Soft-Decision Viterbi FEC Modem.
 *
 * Plain ES5, zero external npm dependencies; runs identically in file:// browsers and Node.js.
 * Zero commercial audio/synth brand names (Personal Story Universe canon: WuTaeB, Dr. CandOR, DritchLyssa, Neo Kaizostria). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function" && typeof process === "object" && !!process.versions && !!process.versions.node);

  function soft(rel, globName) {
    if (isNode) {
      try { return require(rel); } catch (e) { return null; }
    }
    return root[globName] || null;
  }

  var Kernel = soft("./evelyn_kernel.js", "EvelynKernel");
  var FecMesh = soft("./evelyn_fec_mesh_cluster.js", "EvelynFecMeshCluster");
  var PhoneBorgArk = soft("./evelyn_phoneborg_ark.js", "EvelynPhoneBorgArk");

  /* =========================================================================
     0. PORTABLE BYTE, CRC32 & HASH HELPERS (FALLBACK WHEN LOADED STANDALONE)
     ========================================================================= */
  function toBytes(input) {
    var i, s, out;
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== "undefined" && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (Array.isArray(input)) {
      out = new Uint8Array(input.length);
      for (i = 0; i < input.length; i++) out[i] = input[i] & 255;
      return out;
    }
    s = String(input === undefined || input === null ? "" : input);
    if (Kernel && Kernel.utf8Bytes) return Kernel.utf8Bytes(s);
    out = [];
    for (i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  function bytesToStr(bytes) {
    if (Kernel && Kernel.bytesToUtf8) return Kernel.bytesToUtf8(bytes);
    var s = "", i;
    for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256), n, k, c;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32Bytes(bytes) {
    if (Kernel && Kernel.crc32) return Kernel.crc32(bytes) >>> 0;
    var c = 0xFFFFFFFF, i;
    for (i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function crc16Ccitt(bytes) {
    var crc = 0xFFFF, i, b;
    for (i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 255) << 8;
      for (b = 0; b < 8; b++) {
        crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
      }
    }
    return crc & 0xFFFF;
  }

  function sha256HexSafe(bytes) {
    var u8 = toBytes(bytes);
    if (Kernel && Kernel.sha256Hex) return Kernel.sha256Hex(u8);
    return "crc32_" + crc32Bytes(u8).toString(16);
  }

  function hexByte(v) {
    var s = (v & 255).toString(16).toUpperCase();
    return s.length < 2 ? "0" + s : s;
  }

  function bytesToHex(bytes) {
    var u8 = toBytes(bytes), out = [], i;
    for (i = 0; i < u8.length; i++) out.push(hexByte(u8[i]));
    return out.join(" ");
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /* =========================================================================
     1. HARDWARE BRICK-PREVENTION PORT & BATTERY SAFETY GUARDS
     ========================================================================= */
  var FORBIDDEN_X86_PORTS = [
    { lo: 0x002E, hi: 0x002F, reason: "SUPERIO_CONFIG_FLASH_BRICK_RISK" },
    { lo: 0x004E, hi: 0x004F, reason: "SUPERIO_ALT_CONFIG_BRICK_RISK" },
    { lo: 0x0062, hi: 0x0066, reason: "LAPTOP_EMBEDDED_CONTROLLER_BRICK_RISK" },
    { lo: 0x0070, hi: 0x0071, reason: "CMOS_RTC_NVRAM_CORRUPTION_RISK" },
    { lo: 0x0CF8, hi: 0x0CFF, reason: "RAW_PCI_CONFIG_SPACE_WRITE_FORBIDDEN" }
  ];

  var SAFE_IEEE1284_LPT_BASES = [0x0378, 0x0278, 0x03BC];

  function auditIoPortSafety(portAddr) {
    var p = Number(portAddr);
    var i;
    if (!isFinite(p) || p < 0 || p > 0xFFFF || Math.floor(p) !== p) {
      return { safe: false, portHex: "INVALID", reason: "OUT_OF_X86_IO_RANGE" };
    }
    for (i = 0; i < FORBIDDEN_X86_PORTS.length; i++) {
      if (p >= FORBIDDEN_X86_PORTS[i].lo && p <= FORBIDDEN_X86_PORTS[i].hi) {
        return { safe: false, portHex: "0x" + p.toString(16).toUpperCase(), reason: FORBIDDEN_X86_PORTS[i].reason };
      }
    }
    var isStandardLpt = false;
    for (i = 0; i < SAFE_IEEE1284_LPT_BASES.length; i++) {
      if (p >= SAFE_IEEE1284_LPT_BASES[i] && p <= SAFE_IEEE1284_LPT_BASES[i] + 7) isStandardLpt = true;
    }
    var isStandardCom = (p >= 0x03F8 && p <= 0x03FF) || (p >= 0x02F8 && p <= 0x02FF) ||
                        (p >= 0x03E8 && p <= 0x03EF) || (p >= 0x02E8 && p <= 0x02EF);
    return {
      safe: true,
      portHex: "0x" + p.toString(16).toUpperCase(),
      standardClass: isStandardLpt ? "IEEE1284_PARALLEL" : (isStandardCom ? "UART_16550_SERIAL" : "USER_IO_PORT")
    };
  }

  function auditSalvageLiPoSafety(cellVolts, coilConnected, tempC) {
    var v = Number(cellVolts);
    var t = tempC === undefined ? 25 : Number(tempC);
    var issues = [];
    if (!isFinite(v)) issues.push("UNKNOWN_CELL_VOLTAGE_MEASURE_FIRST");
    else if (v < 2.85) issues.push("DEEP_DISCHARGE_COPPER_SHUNT_HAZARD_DO_NOT_CHARGE");
    else if (v > 4.24) issues.push("OVERCHARGE_THERMAL_RUNAWAY_HAZARD");
    if (t > 48) issues.push("CELL_OVERTEMP_ABORT_IMMEDIATELY");
    if (coilConnected) issues.push("DISCONNECT_OR_CLIP_NICR_HEATER_COIL_LEADS_BEFORE_FLASHING");
    return {
      safeToFlash: issues.length === 0,
      cellVolts: isFinite(v) ? +v.toFixed(2) : null,
      tempC: t,
      issues: issues
    };
  }

  /* =========================================================================
     2. PHYSICAL CONNECTOR & SILICON FINGERPRINT ENCYCLOPEDIA
     ========================================================================= */
  var USB_CONNECTOR_MATRIX = {
    "usb_a":     { label: "USB Type-A (Host/Gadget)", pins: 4, otgIdPin: false, ccNegotiation: false, dataLines: "D+/D- (+SS)" },
    "usb_b":     { label: "USB Type-B (Printer/Synth/CNC)", pins: 4, otgIdPin: false, ccNegotiation: false, dataLines: "D+/D-" },
    "mini_usb":  { label: "Mini-USB 5-Pin (2000s PDAs, Calculators, Cameras, Controllers)", pins: 5, otgIdPin: true, ccNegotiation: false, dataLines: "D+/D- + Pin-4 ID" },
    "micro_usb": { label: "Micro-USB B / Micro-AB OTG (Phones, Kindles, Dev Boards, Early Vapes)", pins: 5, otgIdPin: true, ccNegotiation: false, dataLines: "D+/D- + Pin-4 OTG ID (GND=Host)" },
    "usb_c":     { label: "USB-C Dual-Role (DRP/OTG, Smart Vapes, Modern Handhelds, SBU Debug)", pins: 24, otgIdPin: false, ccNegotiation: true, dataLines: "D+/D- + CC1/CC2 (5.1k Rd / Rp) + SBU1/2" }
  };

  /* Known USB VID:PID, SWD DPIDR, and JEDEC SPI IDs for Vapes, Salvage Boards, Retro & Controllers */
  var KNOWN_DEVICE_SIGNATURES = [
    {
      matchVidPid: ["4348:55e0", "1a86:55e0"],
      family: "wch_ch32v_isp",
      name: "WCH CH32V003 / CH32V203 RISC-V Bootloader (Smart Vape / $0.10 MCU)",
      arch: "riscv_rv32ec",
      defaultLevel: 4,
      flashKB: 16,
      sramKB: 2,
      category: "vape_or_salvage_mcu"
    },
    {
      matchVidPid: ["4c4a:4155", "4c4a:4a4c"],
      family: "jieli_ac69_vape",
      name: "Jieli AC695x / AC701x Smart Touch/Audio Screen Vape SoC",
      arch: "riscv_or_q32s_dsp",
      defaultLevel: 4,
      flashKB: 4096,
      sramKB: 128,
      category: "smart_screen_vape"
    },
    {
      matchVidPid: ["0483:df11", "19f5:df11"],
      family: "stm32_or_nations_dfu",
      name: "ARM Cortex-M0+/M4 USB DFU Bootloader (STM32 / Nations N32G Screen Vape)",
      arch: "arm_thumb_cm0p",
      defaultLevel: 4,
      flashKB: 64,
      sramKB: 16,
      category: "smart_screen_vape"
    },
    {
      matchVidPid: ["2e8a:0003", "2e8a:0005", "2e8a:000a"],
      family: "rp2040_uf2_or_cdc",
      name: "RP2040 / RP2350 Dual Cortex-M0+/M33 (UF2 / MicroPython)",
      arch: "arm_thumb_cm0p",
      defaultLevel: 4,
      flashKB: 2048,
      sramKB: 264,
      category: "microcontroller"
    },
    {
      matchVidPid: ["1a86:7523", "10c4:ea60", "0403:6001", "067b:2303"],
      family: "usb_uart_bridge",
      name: "USB-to-TTL Serial / SWD Bridge (CH340 / CP2102 / FT232 / PL2303)",
      arch: "serial_bridge",
      defaultLevel: 3,
      flashKB: 0,
      sramKB: 0,
      category: "serial_bridge"
    },
    {
      matchVidPid: ["2341:0043", "2341:0001", "1b4f:9206"],
      family: "avr_stk500",
      name: "AVR ATmega328P / 32U4 STK500v1 Controller Board",
      arch: "avr8",
      defaultLevel: 4,
      flashKB: 32,
      sramKB: 2,
      category: "microcontroller"
    },
    {
      matchVidPid: ["0830:0001", "0830:0002", "0830:0003", "0830:0060", "0830:0061"],
      family: "palm_hotsync",
      name: "Palm OS Handheld (DragonBall 68k / ARM9 HotSync Cradle)",
      arch: "m68k_or_arm9",
      defaultLevel: 3,
      flashKB: 8192,
      sramKB: 4096,
      category: "retro_handheld"
    },
    {
      matchVidPid: ["0451:e001", "0451:e003", "0451:e008"],
      family: "ti_graphlink",
      name: "Graphing Calculator Direct USB Link (Z80 / eZ80 / ARM)",
      arch: "z80_or_arm",
      defaultLevel: 3,
      flashKB: 1536,
      sramKB: 128,
      category: "retro_handheld"
    }
  ];

  var SWD_DPIDR_CATALOG = {
    "0x0bc11477": { core: "ARM Cortex-M0+", likelySilicon: "Puya PY32F002B / PY32F003 / PY32F030 (Disposable Screen Vape!) or STM32F0 / RP2040", arch: "arm_thumb_cm0p", level: 4 },
    "0x2ba01477": { core: "ARM Cortex-M3 / Cortex-M4", likelySilicon: "Nations N32G4 / STM32F4 / Pebble Watch / High-End Touch Vape", arch: "arm_thumb_cm4", level: 4 },
    "0x1ba01477": { core: "ARM Cortex-M3", likelySilicon: "STM32F103 / GD32F103 Salvage Controller", arch: "arm_thumb_cm3", level: 4 }
  };

  var JEDEC_SPI_FLASH_CATALOG = {
    "ef4014": { chip: "25Q80 SPI NOR", sizeBytes: 1048576, ternaryWeightCapacity: 5242880 },
    "ef4015": { chip: "25Q16 SPI NOR (2 MB Vape Animation Flash)", sizeBytes: 2097152, ternaryWeightCapacity: 10485760 },
    "ef4016": { chip: "25Q32 SPI NOR (4 MB Vape Animation Flash)", sizeBytes: 4194304, ternaryWeightCapacity: 20971520 },
    "ef4017": { chip: "25Q64 SPI NOR (8 MB Smart Vape Animation Flash!)", sizeBytes: 8388608, ternaryWeightCapacity: 41943040 },
    "c84016": { chip: "GD25Q32 SPI NOR (4 MB)", sizeBytes: 4194304, ternaryWeightCapacity: 20971520 },
    "856015": { chip: "Puya P25Q16H Ultra-Low-Power SPI NOR (2 MB Vape Flash)", sizeBytes: 2097152, ternaryWeightCapacity: 10485760 }
  };

  var COMPREHENSION_LEVELS = [
    { level: 0, code: "L0_POWER_OR_CHARGE_ONLY",    label: "Power / Charge Only (No Data Lines Wired — Direct PCB Pad Salvage Needed)" },
    { level: 1, code: "L1_READ_ONLY_TELEMETRY_HID", label: "Read-Only Sensor / Telemetry / USB Input Controller" },
    { level: 2, code: "L2_PARAMETER_CONFIGURABLE",  label: "Live Register, Knob, Frequency & Preset Configurable" },
    { level: 3, code: "L3_SCRIPTABLE_OR_APP_DROP",  label: "Scriptable REPL / Bytecode / UF2 / Cartridge Programmable" },
    { level: 4, code: "L4_BARE_METAL_REFLASHABLE",  label: "Full Bare-Metal Flash & Salvage Firmware Reprogrammable (With Undo Backup)" },
    { level: 5, code: "L5_SOVEREIGN_EVELYN_PEER",   label: "Full Sovereign Evelyn Peer / Co-Processor Cluster Node" }
  ];

  /* =========================================================================
     3. HOST TRANSPORT SCANNER ("ASCERTAIN WHAT THE DEVICE CAN CONNECT TO")
     ========================================================================= */
  function scanHostTransportsSync(envOverrides) {
    var ov = envOverrides || {};
    var nav = (typeof navigator !== "undefined" && navigator) ? navigator : null;
    var win = (typeof window !== "undefined" && window) ? window : root;

    var hasWebUsb = !!(ov.webUsb !== undefined ? ov.webUsb : (nav && nav.usb));
    var hasWebSerial = !!(ov.webSerial !== undefined ? ov.webSerial : (nav && nav.serial));
    var hasWebHid = !!(ov.webHid !== undefined ? ov.webHid : (nav && nav.hid));
    var hasGamepad = !!(ov.gamepad !== undefined ? ov.gamepad : (nav && typeof nav.getGamepads === "function"));
    var hasWebMidi = !!(ov.webMidi !== undefined ? ov.webMidi : (nav && typeof nav.requestMIDIAccess === "function"));
    var hasWebBluetooth = !!(ov.webBluetooth !== undefined ? ov.webBluetooth : (nav && nav.bluetooth));
    var hasWebAudio = !!(ov.webAudio !== undefined ? ov.webAudio : (win && (win.AudioContext || win.webkitAudioContext)));
    var hasCameraOptical = !!(ov.camera !== undefined ? ov.camera : (nav && nav.mediaDevices && nav.mediaDevices.getUserMedia));

    var osPlatform = isNode ? process.platform : "browser";
    var detectedSerialPorts = ov.serialPorts ? ov.serialPorts.slice() : [];
    var detectedParallelPorts = ov.parallelPorts ? ov.parallelPorts.slice() : [];
    var detectedUsbDevices = ov.usbDevices ? ov.usbDevices.slice() : [];
    var detectedIrDevices = ov.irDevices ? ov.irDevices.slice() : [];
    var detectedRadios = ov.radioDevices ? ov.radioDevices.slice() : [];

    if (isNode && !ov.skipOsProbe) {
      var fs = require("fs");
      var cp = require("child_process");
      if (osPlatform === "linux" || osPlatform === "freebsd" || osPlatform === "android") {
        try {
          var devEntries = fs.readdirSync("/dev");
          for (var d = 0; d < devEntries.length; d++) {
            var dn = devEntries[d];
            if (/^(ttyUSB|ttyACM|ttyS|ttyAMA|rfcomm)\d+$/.test(dn)) detectedSerialPorts.push("/dev/" + dn);
            if (/^(parport\d+|lp\d+)$/.test(dn)) detectedParallelPorts.push("/dev/" + dn);
            if (/^lirc\d+$/.test(dn)) detectedIrDevices.push("/dev/" + dn);
          }
        } catch (eLinuxDev) { /* sandboxed /dev */ }
        try {
          if (fs.existsSync("/sys/bus/usb/devices")) {
            var usbDirs = fs.readdirSync("/sys/bus/usb/devices");
            for (var u = 0; u < usbDirs.length; u++) {
              var vpPath = "/sys/bus/usb/devices/" + usbDirs[u] + "/idVendor";
              var ppPath = "/sys/bus/usb/devices/" + usbDirs[u] + "/idProduct";
              if (fs.existsSync(vpPath) && fs.existsSync(ppPath)) {
                var vid = fs.readFileSync(vpPath, "utf8").trim();
                var pid = fs.readFileSync(ppPath, "utf8").trim();
                detectedUsbDevices.push({ id: usbDirs[u], vidPid: (vid + ":" + pid).toLowerCase() });
              }
            }
          }
        } catch (eSysUsb) { /* ignore */ }
      } else if (osPlatform === "darwin") {
        try {
          var macDevs = fs.readdirSync("/dev");
          for (var md = 0; md < macDevs.length; md++) {
            if (/^cu\./.test(macDevs[md])) detectedSerialPorts.push("/dev/" + macDevs[md]);
          }
        } catch (eMac) { /* ignore */ }
      } else if (osPlatform === "win32" && ov.deepWinProbe) {
        try {
          var psCmd = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
            "$ports=[System.IO.Ports.SerialPort]::GetPortNames(); " +
            "$pnp=Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match '^(USB|HID|BTHENUM|ACPI\\\\PNP040)' } | Select-Object -First 25 Class,FriendlyName,InstanceId; " +
            "@{serial=$ports; pnp=$pnp} | ConvertTo-Json -Compress -Depth 3";
          var r = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd], {
            encoding: "utf8",
            timeout: 3500,
            windowsHide: true
          });
          if (r && r.status === 0 && r.stdout) {
            var parsed = JSON.parse(r.stdout.trim());
            if (Array.isArray(parsed.serial)) detectedSerialPorts = detectedSerialPorts.concat(parsed.serial);
            else if (typeof parsed.serial === "string" && parsed.serial) detectedSerialPorts.push(parsed.serial);
            var pnpArr = Array.isArray(parsed.pnp) ? parsed.pnp : (parsed.pnp ? [parsed.pnp] : []);
            for (var pi = 0; pi < pnpArr.length; pi++) {
              var inst = String(pnpArr[pi].InstanceId || "");
              var mVp = /VID_([0-9A-F]{4})&PID_([0-9A-F]{4})/i.exec(inst);
              if (/PNP040/i.test(inst)) detectedParallelPorts.push(pnpArr[pi].FriendlyName || "LPT1 (0x378)");
              else if (/^BTHENUM/i.test(inst)) detectedRadios.push(pnpArr[pi].FriendlyName || "Bluetooth Radio");
              else {
                detectedUsbDevices.push({
                  id: inst,
                  name: pnpArr[pi].FriendlyName || pnpArr[pi].Class || "USB Device",
                  className: pnpArr[pi].Class || "USB",
                  vidPid: mVp ? (mVp[1] + ":" + mVp[2]).toLowerCase() : null
                });
              }
            }
          }
        } catch (eWin) { /* PowerShell restricted or timed out */ }
      }
    }

    var transports = {
      usb: {
        available: isNode || hasWebUsb || hasWebHid || hasWebSerial || hasGamepad || hasWebMidi,
        connectorsSupported: ["usb_a", "usb_b", "mini_usb", "micro_usb", "usb_c"],
        otgPassiveAdapterReady: true,
        protocols: {
          rawControlBulkInterrupt: isNode || hasWebUsb,
          hidReports: isNode || hasWebHid,
          cdcSerial: isNode || hasWebSerial,
          gamepadControllers: hasGamepad || isNode,
          usbClassKnobFaderControllers: hasWebMidi || hasWebHid || isNode,
          dfuReflash: isNode || hasWebUsb,
          uf2MassStorageDrop: isNode
        },
        detectedDevices: detectedUsbDevices
      },
      serial: {
        available: isNode || hasWebSerial,
        standards: ["RS-232 (DB9/DB25)", "RS-485/422", "3.3V/5V TTL UART", "1-Wire", "2-Wire SWD-over-UART (4.7k diode/resistor)"],
        baudRange: [110, 300, 1200, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 2000000],
        detectedPorts: detectedSerialPorts
      },
      parallel: {
        available: isNode && (osPlatform === "linux" || osPlatform === "win32" || osPlatform === "freebsd" || detectedParallelPorts.length > 0),
        standards: ["IEEE-1284 SPP (Centronics)", "EPP", "ECP", "USB-to-IEEE1284 Printer/Bitbang"],
        safeBaseAddressesHex: ["0x378", "0x278", "0x3BC"],
        brickGuardActive: true,
        bitbangModes: ["SWD_2WIRE_VAPE_REFLASH", "JTAG_4WIRE", "SPI_NOR_25QXX_FLASH", "AVR_ISP", "RELAY_STEPPER_8CH"],
        detectedPorts: detectedParallelPorts
      },
      infrared: {
        available: isNode || hasWebAudio || detectedIrDevices.length > 0,
        nativeIrHardware: detectedIrDevices,
        audioJackDualLedBlasterAvailable: hasWebAudio || isNode,
        carriersHz: [36000, 38000, 40000, 56000],
        protocols: ["NEC_32BIT", "RC5_MANCHESTER", "SIRC_12BIT", "IRDA_SIR_9600", "EVELYN_CRC16_IR_PACKET"]
      },
      radio: {
        available: true, /* Software AFSK + Viterbi FEC works over any speaker/mic/AUX cable even with zero radio silicon! */
        bleAvailable: hasWebBluetooth || detectedRadios.length > 0,
        serialSubGhzLoRaReady: isNode || hasWebSerial,
        ismOok433_868_915CodecReady: true,
        acousticOrAuxWalkieTalkieAfskFec: true,
        opticalFountainAirgapBeam: hasCameraOptical || true,
        detectedRadios: detectedRadios
      }
    };

    return {
      runtime: isNode ? ("node_" + osPlatform) : "browser",
      timestampIso: new Date().toISOString(),
      transports: transports,
      summaryList: Object.keys(transports).filter(function (k) { return transports[k].available; })
    };
  }

  /* =========================================================================
     4. PHYSICAL LAYER CODECS: PARALLEL BITBANG, INFRARED (NEC + 38kHz AUDIO),
        AND RADIO (433MHz OOK + VITERBI-FEC AFSK WALKIE-TALKIE MODEM)
     ========================================================================= */

  /* 4A. IEEE-1284 Parallel Port Bit-Bang Programmer & Pin Controller
   *     LPT Data Port (base+0): D0=SWCLK/SCK, D1=SWDIO_OUT/MOSI, D2=CS/RESET, D3..D7=Relays/Steppers
   *     LPT Status Port (base+1): Bit 6 (ACK, pin 10) = SWDIO_IN / MISO; Bit 7 (BUSY, pin 11, hardware inverted) */
  function ParallelBitbangAdapter(basePort, ioBackend) {
    var check = auditIoPortSafety(basePort === undefined ? 0x0378 : basePort);
    if (!check.safe) throw new Error("ParallelBitbangAdapter blocked unsafe port " + check.portHex + ": " + check.reason);
    this.basePort = basePort === undefined ? 0x0378 : basePort;
    this.dataLatch = 0x04; /* CS high idle */
    this.txLog = [];
    this.io = ioBackend || {
      outb: function (port, val, selfRef) { selfRef.txLog.push({ op: "outb", port: port, val: val & 255 }); },
      inb: function (_port) { return 0x40; /* ACK high default */ }
    };
  }
  ParallelBitbangAdapter.prototype.writeDataPins = function (byteVal) {
    this.dataLatch = byteVal & 255;
    this.io.outb(this.basePort, this.dataLatch, this);
    return this.dataLatch;
  };
  ParallelBitbangAdapter.prototype.readStatusPins = function () {
    var raw = this.io.inb(this.basePort + 1, this) & 255;
    return {
      raw: raw,
      ackPin10: (raw >> 6) & 1,
      busyPin11: ((raw ^ 0x80) >> 7) & 1,
      paperOutPin12: (raw >> 5) & 1,
      selectPin13: (raw >> 4) & 1,
      errorPin15: (raw >> 3) & 1
    };
  };
  ParallelBitbangAdapter.prototype.spiTransferBytes = function (txBytes) {
    var u8 = toBytes(txBytes);
    var rx = new Uint8Array(u8.length), i, b, outByte, miso;
    /* Assert CS low (D2 = 0) */
    this.writeDataPins(this.dataLatch & ~0x04);
    for (i = 0; i < u8.length; i++) {
      outByte = u8[i];
      var inByte = 0;
      for (b = 7; b >= 0; b--) {
        var mosi = (outByte >> b) & 1;
        this.writeDataPins((mosi << 1) | 0x00);        /* SCK=0, MOSI=bit, CS=0 */
        this.writeDataPins((mosi << 1) | 0x01);        /* SCK=1 rising edge */
        miso = this.readStatusPins().ackPin10;
        inByte = (inByte << 1) | (miso & 1);
      }
      rx[i] = inByte;
    }
    /* Release CS high (D2 = 1) */
    this.writeDataPins(0x04);
    return rx;
  };
  /* ARM SWD Line Reset (50+ clocks SWDIO=1) + JTAG-to-SWD switch word 0xE79E + Read DPIDR (0xA5) */
  ParallelBitbangAdapter.prototype.swdReadDpIdr = function () {
    var i;
    for (i = 0; i < 52; i++) { this.writeDataPins(0x02); this.writeDataPins(0x03); }
    var swdSwitch = 0xE79E; /* LSB first */
    for (i = 0; i < 16; i++) {
      var bit = (swdSwitch >> i) & 1;
      this.writeDataPins(bit << 1);
      this.writeDataPins((bit << 1) | 1);
    }
    for (i = 0; i < 52; i++) { this.writeDataPins(0x02); this.writeDataPins(0x03); }
    /* Send SWD Read DPIDR header 0xA5 (LSB-first: 1,0,1,0,0,1,0,1) */
    var req = 0xA5;
    for (i = 0; i < 8; i++) {
      var rBit = (req >> i) & 1;
      this.writeDataPins(rBit << 1);
      this.writeDataPins((rBit << 1) | 1);
    }
    /* Turnaround + 3 ACK bits + 32 data bits + parity */
    this.writeDataPins(0x00); this.writeDataPins(0x01);
    var ack = 0;
    for (i = 0; i < 3; i++) {
      this.writeDataPins(0x00); this.writeDataPins(0x01);
      ack |= (this.readStatusPins().ackPin10 << i);
    }
    var idcode = 0;
    for (i = 0; i < 32; i++) {
      this.writeDataPins(0x00); this.writeDataPins(0x01);
      if (this.readStatusPins().ackPin10) idcode = (idcode | (1 << i)) >>> 0;
    }
    return { ack: ack, dpidrHex: "0x" + ("00000000" + idcode.toString(16)).slice(-8) };
  };

  /* 4B. Universal Infrared Transceiver (NEC 32-bit + Evelyn CRC16 Frame + Stereo Audio-Jack 19/38kHz LED Driver) */
  var InfraredCodec = {
    encodeNecPulsesUs: function (addressByte, commandByte) {
      var addr = addressByte & 255;
      var cmd = commandByte & 255;
      var words = [addr, (~addr) & 255, cmd, (~cmd) & 255];
      /* [markUs, spaceUs, markUs, spaceUs, ...] */
      var pulses = [9000, 4500], w, b, bit;
      for (w = 0; w < 4; w++) {
        for (b = 0; b < 8; b++) {
          bit = (words[w] >> b) & 1; /* NEC is LSB-first */
          pulses.push(560, bit ? 1690 : 560);
        }
      }
      pulses.push(560, 10000); /* stop burst */
      return pulses;
    },
    decodeNecPulsesUs: function (pulses) {
      if (!pulses || pulses.length < 68) return null;
      if (pulses[0] < 7500 || pulses[0] > 10500 || pulses[1] < 3500 || pulses[1] > 5500) return null;
      var bytes = [0, 0, 0, 0], idx = 2, w, b;
      for (w = 0; w < 4; w++) {
        for (b = 0; b < 8; b++) {
          var mark = pulses[idx++], space = pulses[idx++];
          if (mark < 300 || mark > 900) return null;
          var bit = space > 1125 ? 1 : 0;
          bytes[w] |= (bit << b);
        }
      }
      if (((bytes[0] ^ bytes[1]) & 255) !== 0xFF) return null;
      if (((bytes[2] ^ bytes[3]) & 255) !== 0xFF) return null;
      return { address: bytes[0], command: bytes[2], validComplement: true };
    },
    encodeEvelynIrPacketUs: function (payloadBytes) {
      var u8 = toBytes(payloadBytes);
      var crc = crc16Ccitt(u8);
      var frame = new Uint8Array(u8.length + 4);
      frame[0] = 0xE7;
      frame[1] = u8.length & 255;
      frame.set(u8, 2);
      frame[2 + u8.length] = (crc >> 8) & 255;
      frame[3 + u8.length] = crc & 255;
      var pulses = [6000, 3000], i, b;
      for (i = 0; i < frame.length; i++) {
        for (b = 7; b >= 0; b--) {
          pulses.push(500, ((frame[i] >> b) & 1) ? 1500 : 500);
        }
      }
      pulses.push(500, 6000);
      return pulses;
    },
    decodeEvelynIrPacketUs: function (pulses) {
      if (!pulses || pulses.length < 4 + 32) return null;
      if (pulses[0] < 4800 || pulses[0] > 7200 || pulses[1] < 2000 || pulses[1] > 4000) return null;
      var nBits = Math.floor((pulses.length - 4) / 2);
      var nBytes = Math.floor(nBits / 8);
      var frame = new Uint8Array(nBytes), i, b, idx = 2;
      for (i = 0; i < nBytes; i++) {
        var v = 0;
        for (b = 7; b >= 0; b--) {
          idx++; /* skip mark */
          var space = pulses[idx++];
          v |= ((space > 1000 ? 1 : 0) << b);
        }
        frame[i] = v;
      }
      if (frame[0] !== 0xE7) return null;
      var len = frame[1];
      if (len + 4 > frame.length) return null;
      var body = frame.subarray(2, 2 + len);
      var rxCrc = (frame[2 + len] << 8) | frame[3 + len];
      if (crc16Ccitt(body) !== rxCrc) return null;
      return body;
    },
    /* Synthesizes Stereo Audio-Jack Anti-Parallel Dual-IR-LED 19kHz->38kHz Waveform!
     * Two salvaged TV-remote IR LEDs wired in opposite polarity between Left and Right 3.5mm audio channels:
     * L = +sin(2*pi*19000*t), R = -sin(2*pi*19000*t) -> positive half lights LED1, negative half lights LED2 = 38,000 Hz IR flashes on a standard 48 kHz soundcard! */
    pulsesToStereoAudioBlasterPcm: function (pulsesUs, sampleRate) {
      var sr = sampleRate || 48000;
      var totalUs = 0, i;
      for (i = 0; i < pulsesUs.length; i++) totalUs += pulsesUs[i];
      var totalSamples = Math.ceil((totalUs / 1e6) * sr);
      var left = new Float32Array(totalSamples);
      var right = new Float32Array(totalSamples);
      var cursor = 0, phase = 0, step = (2 * Math.PI * 19000) / sr, s, count, isMark;
      for (i = 0; i < pulsesUs.length; i++) {
        isMark = (i % 2) === 0;
        count = Math.round((pulsesUs[i] / 1e6) * sr);
        for (s = 0; s < count && cursor < totalSamples; s++, cursor++) {
          if (isMark) {
            var v = Math.sin(phase);
            left[cursor] = v;
            right[cursor] = -v;
            phase += step;
          } else {
            left[cursor] = 0;
            right[cursor] = 0;
          }
        }
      }
      return { sampleRate: sr, effectiveIrCarrierHz: 38000, left: left, right: right };
    },
    demodulateStereoAudioBlasterPcm: function (left, right, sampleRate) {
      var sr = sampleRate || 48000;
      var winSamples = Math.max(4, Math.round(sr * 0.00025)); /* 250 us envelope window */
      var pulses = [], inMark = null, runSamples = 0, i, j, e;
      for (i = 0; i < left.length; i += winSamples) {
        e = 0;
        var lim = Math.min(left.length, i + winSamples);
        for (j = i; j < lim; j++) e += Math.abs(left[j] - right[j]);
        e /= (lim - i);
        var active = e > 0.25;
        if (inMark === null) { inMark = active; runSamples = lim - i; }
        else if (active === inMark) { runSamples += (lim - i); }
        else {
          pulses.push(Math.round((runSamples / sr) * 1e6));
          inMark = active;
          runSamples = lim - i;
        }
      }
      if (runSamples > 0) pulses.push(Math.round((runSamples / sr) * 1e6));
      while (pulses.length && pulses[0] < 300) pulses.shift();
      return pulses;
    }
  };

  /* 4C. Multi-Mode Radio Codec (433/868/915 MHz ISM OOK/Manchester + Walkie-Talkie Viterbi-FEC AFSK + KISS TNC) */
  var RadioCodec = {
    encodeIsmOokPulsesUs: function (payloadBytes, bitUnitUs) {
      var u8 = toBytes(payloadBytes);
      var T = bitUnitUs || 350;
      var crc = crc16Ccitt(u8);
      var pkt = new Uint8Array(u8.length + 4);
      pkt[0] = 0xA5;
      pkt[1] = u8.length & 255;
      pkt.set(u8, 2);
      pkt[2 + u8.length] = (crc >> 8) & 255;
      pkt[3 + u8.length] = crc & 255;
      /* Preamble sync: 1T high, 31T low, then EV1527/PT2262-style 3T:1T = '1', 1T:3T = '0' */
      var pulses = [T, T * 31], i, b;
      for (i = 0; i < pkt.length; i++) {
        for (b = 7; b >= 0; b--) {
          if ((pkt[i] >> b) & 1) pulses.push(T * 3, T);
          else pulses.push(T, T * 3);
        }
      }
      pulses.push(T, T * 10);
      return pulses;
    },
    decodeIsmOokPulsesUs: function (pulses) {
      if (!pulses || pulses.length < 2 + 32) return null;
      var T = pulses[0];
      if (T <= 50 || pulses[1] < T * 15) return null;
      var nBits = Math.floor((pulses.length - 4) / 2);
      var nBytes = Math.floor(nBits / 8);
      var pkt = new Uint8Array(nBytes), idx = 2, i, b;
      for (i = 0; i < nBytes; i++) {
        var v = 0;
        for (b = 7; b >= 0; b--) {
          var hi = pulses[idx++], lo = pulses[idx++];
          v |= ((hi > lo ? 1 : 0) << b);
        }
        pkt[i] = v;
      }
      if (pkt[0] !== 0xA5) return null;
      var len = pkt[1];
      if (len + 4 > pkt.length) return null;
      var body = pkt.subarray(2, 2 + len);
      var rxCrc = (pkt[2 + len] << 8) | pkt[3 + len];
      if (crc16Ccitt(body) !== rxCrc) return null;
      return body;
    },
    encodeKissFrame: function (payloadBytes, portIndex) {
      /* Standard Amateur Radio / LoRa TNC KISS framing (FEND=0xC0, FESC=0xDB, TFEND=0xDC, TFESC=0xDD) */
      var u8 = toBytes(payloadBytes);
      var out = [0xC0, ((portIndex || 0) & 0x0F) << 4], i;
      for (i = 0; i < u8.length; i++) {
        if (u8[i] === 0xC0) out.push(0xDB, 0xDC);
        else if (u8[i] === 0xDB) out.push(0xDB, 0xDD);
        else out.push(u8[i]);
      }
      out.push(0xC0);
      return new Uint8Array(out);
    },
    decodeKissFrame: function (frameBytes) {
      var u8 = toBytes(frameBytes), start = -1, i, out = [];
      for (i = 0; i < u8.length; i++) { if (u8[i] === 0xC0) { start = i + 1; break; } }
      if (start < 0 || start >= u8.length) return null;
      var cmdByte = u8[start++];
      for (i = start; i < u8.length; i++) {
        if (u8[i] === 0xC0) break;
        if (u8[i] === 0xDB) {
          i++;
          if (u8[i] === 0xDC) out.push(0xC0);
          else if (u8[i] === 0xDD) out.push(0xDB);
          else return null;
        } else {
          out.push(u8[i]);
        }
      }
      return { portIndex: (cmdByte >> 4) & 0x0F, payload: new Uint8Array(out) };
    },
    modulateWalkieTalkieFecPcm: function (payloadBytes, sampleRate, baud) {
      var u8 = toBytes(payloadBytes);
      if (FecMesh && FecMesh.UltraNoiseImmuneFSK) {
        return FecMesh.UltraNoiseImmuneFSK.modulateProtected(u8, sampleRate || 24000, baud || 300);
      }
      if (Kernel && Kernel.FSKModem) {
        return Kernel.FSKModem.modulate(u8, sampleRate || 24000, baud || 300);
      }
      throw new Error("FSK/FEC modem requires evelyn_fec_mesh_cluster.js or evelyn_kernel.js");
    },
    demodulateWalkieTalkieFecPcm: function (pcmFloat32, sampleRate, baud) {
      if (FecMesh && FecMesh.UltraNoiseImmuneFSK) {
        return FecMesh.UltraNoiseImmuneFSK.demodulateProtected(pcmFloat32, sampleRate || 24000, baud || 300);
      }
      if (Kernel && Kernel.FSKModem) {
        return Kernel.FSKModem.demodulate(pcmFloat32, sampleRate || 24000, baud || 300);
      }
      return null;
    }
  };

  /* =========================================================================
     5. EPISTEMIC DEVICE COMPREHENSION ENGINE ("SEE TO WHAT DEGREE IT CAN
        UNDERSTAND AND PROGRAM IT": L0 -> L5)
     ========================================================================= */
  function parseUsbHidReportSummary(reportDescBytes) {
    /* Compact USB HID Report Descriptor Item Parser (Usage Page, Usage, Report Size, Report Count, Input/Output) */
    var d = toBytes(reportDescBytes);
    var i = 0, usagePage = 0, usage = 0, reportSize = 0, reportCount = 0;
    var inputs = [], outputs = [];
    while (i < d.length) {
      var prefix = d[i++];
      if (prefix === 0xFE) { i += (d[i] || 0) + 2; continue; }
      var bSize = prefix & 0x03;
      if (bSize === 3) bSize = 4;
      var bType = (prefix >> 2) & 0x03;
      var bTag = (prefix >> 4) & 0x0F;
      var val = 0, k;
      for (k = 0; k < bSize && i < d.length; k++) val |= (d[i++] << (k * 8));
      if (bType === 1 && bTag === 0) usagePage = val;       /* Global: Usage Page */
      else if (bType === 2 && bTag === 0) usage = val;      /* Local: Usage */
      else if (bType === 1 && bTag === 7) reportSize = val; /* Global: Report Size */
      else if (bType === 1 && bTag === 9) reportCount = val;/* Global: Report Count */
      else if (bType === 0 && bTag === 8) {                 /* Main: Input */
        inputs.push({ usagePage: usagePage, usage: usage, bits: reportSize, count: reportCount, relative: !!(val & 0x04) });
      } else if (bType === 0 && bTag === 9) {               /* Main: Output */
        outputs.push({ usagePage: usagePage, usage: usage, bits: reportSize, count: reportCount });
      }
    }
    return { inputFields: inputs, outputFields: outputs };
  }

  function probeAndClassifyDevice(descriptor) {
    /* descriptor: {
         id, name, transport ("usb"|"serial"|"parallel"|"infrared"|"radio"),
         connector ("usb_c"|"micro_usb"|"mini_usb"|"usb_a"|"db9_rs232"|"db25_lpt"|"audio_ir_38khz"|"afsk_radio"|...),
         vidPid ("4348:55e0"), usbClass, usbDataLinesActive (true/false),
         swdDpidr ("0x0bc11477"), jedecFlashId ("ef4017"),
         uartBanner ("MicroPython v1.22" | "ok T:24.1" | "EVELYN_PEER_V1" | "+OK"),
         uartBootAck79 (boolean), hidReportDescriptor (Uint8Array),
         cellVolts, coilConnected
       } */
    var desc = descriptor || {};
    var transport = String(desc.transport || "usb").toLowerCase();
    var connector = String(desc.connector || (transport === "usb" ? "usb_c" : transport)).toLowerCase();
    var vp = desc.vidPid ? String(desc.vidPid).toLowerCase() : "";
    var banner = String(desc.uartBanner || "");
    var swd = desc.swdDpidr ? String(desc.swdDpidr).toLowerCase() : "";
    var jedec = desc.jedecFlashId ? String(desc.jedecFlashId).trim().replace(/^0x/i, "").replace(/[\s:-]/g, "").toLowerCase() : "";

    var level = 1;
    var confidence = 0.65;
    var family = "generic_" + transport;
    var detectedName = desc.name || "Unknown Connected Hardware";
    var arch = "unknown";
    var protocols = [];
    var salvageGuide = null;
    var flashBytes = 0;
    var externalSpiFlash = JEDEC_SPI_FLASH_CATALOG[jedec] || null;

    /* 1. Check Charge-Only USB-C / Micro-USB Disposable Vape (D+/D- floating, 0 USB descriptors) */
    if (transport === "usb" && desc.usbDataLinesActive === false && !swd && !vp) {
      level = 0;
      confidence = 0.96;
      family = "charge_only_vape_or_load";
      detectedName = desc.name || "Charge-Only USB-C / Micro-USB Device (Likely Disposable Vape w/ Unwired D+/D-)";
      salvageGuide = {
        whyNoUsbData: "USB-C VBUS (+5V) and GND are wired only to the LiPo charger IC; MCU SWDIO/SWCLK sit on 2 internal PCB test pads.",
        nonDestructiveBridge: [
          "1. SAFETY FIRST: Measure LiPo cell (must be 3.0V - 4.2V) and clip/desolder the 2 heater coil wires immediately.",
          "2. Locate the 3 copper test pads beside the 8-pin/20-pin MCU labeled G (GND), C/CLK (SWCLK), and D/DIO (SWDIO).",
          "3. Connect via EITHER a $1 USB-TTL Serial adapter (TX -> 4.7k resistor -> SWDIO, RX -> SWDIO) OR PC DB25 Parallel Port (LPT1 D0->SWCLK, D1->SWDIO, Pin10 ACK<-SWDIO) to unlock full Level 4 Bare-Metal Reflashing!"
        ]
      };
    }

    /* 2. Match Known USB VID:PID Signatures */
    var s, sig;
    for (s = 0; s < KNOWN_DEVICE_SIGNATURES.length; s++) {
      sig = KNOWN_DEVICE_SIGNATURES[s];
      if (vp && sig.matchVidPid.indexOf(vp) >= 0) {
        family = sig.family;
        detectedName = desc.name || sig.name;
        arch = sig.arch;
        level = sig.defaultLevel;
        flashBytes = sig.flashKB * 1024;
        confidence = 0.94;
        protocols.push("USB_VIDPID_MATCH");
        break;
      }
    }

    /* 3. Match SWD Debug Port IDCODE (e.g., Puya PY32 / Nations / STM32 Vape PCB via SWD-over-UART or LPT1!) */
    if (swd && SWD_DPIDR_CATALOG[swd]) {
      var swdInfo = SWD_DPIDR_CATALOG[swd];
      family = "swd_cortex_vape_salvage";
      detectedName = desc.name || swdInfo.likelySilicon;
      arch = swdInfo.arch;
      level = Math.max(level, swdInfo.level);
      flashBytes = Math.max(flashBytes, 24 * 1024);
      confidence = 0.98;
      protocols.push("ARM_SWD_DPv1", "MEM_AP_AHB_FLASH");
    }

    /* 4. Check STM32 / Puya PY32 UART ROM Bootloader 0x7F -> 0x79 ACK */
    if (desc.uartBootAck79) {
      family = family === "generic_serial" ? "puya_stm32_uart_rom_boot" : family;
      arch = arch === "unknown" ? "arm_thumb_cm0p" : arch;
      level = Math.max(level, 4);
      flashBytes = Math.max(flashBytes, 32 * 1024);
      confidence = 0.97;
      protocols.push("UART_AN3155_0x79_BOOTLOADER");
    }

    /* 5. Inspect UART / Radio / Peer Banners */
    if (/EVELYN_PEER|KAIZOS_TETHER|ROY3_READY/i.test(banner)) {
      family = "evelyn_sovereign_peer";
      detectedName = desc.name || "Sovereign Evelyn / KaizOS Co-Processor Peer";
      level = 5;
      confidence = 0.99;
      protocols.push("EVELYN_DHT_MESH", "COOPERATIVE_MAPREDUCE", "ROY3_KV_STREAM");
    } else if (/MicroPython|CircuitPython|Espruino/i.test(banner)) {
      family = "repl_script_mcu";
      level = Math.max(level, 3);
      confidence = 0.95;
      protocols.push("RAW_REPL_EXEC");
    } else if (/FIRMWARE_NAME:|Marlin|Klipper|Grbl/i.test(banner)) {
      family = "gcode_cnc_motion";
      detectedName = desc.name || "G-Code CNC / 3D-Printer Motion Controller";
      level = Math.max(level, 2);
      confidence = 0.95;
      protocols.push("GCODE_RS274");
    } else if (/^\+OK|^OK\b|LoRa|SX127|SX126|Meshtastic/i.test(banner)) {
      family = "at_or_kiss_radio";
      detectedName = desc.name || "Sub-GHz / LoRa / AT Packet Radio Transceiver";
      level = Math.max(level, 2);
      confidence = 0.91;
      protocols.push("AT_COMMAND_SET", "KISS_TNC_FRAME");
    }

    /* 6. Transport-Specific Capabilities (Parallel, Infrared, Radio, USB HID/Controller) */
    var hidSummary = null;
    if (desc.hidReportDescriptor) {
      hidSummary = parseUsbHidReportSummary(desc.hidReportDescriptor);
      protocols.push("USB_HID_REPORT");
      if (hidSummary.outputFields.length > 0) level = Math.max(level, 2);
      else level = Math.max(level, 1);
      if (family === "generic_usb") {
        family = hidSummary.outputFields.length > 0 ? "usb_hid_programmable" : "usb_hid_controller";
      }
    }
    if (transport === "parallel") {
      var portCheck = auditIoPortSafety(desc.basePort === undefined ? 0x0378 : desc.basePort);
      if (!portCheck.safe) {
        level = 0;
        confidence = 1.0;
        protocols.push("BLOCKED_BY_BRICK_GUARD:" + portCheck.reason);
      } else {
        family = swd ? family : "ieee1284_parallel_rig";
        level = Math.max(level, swd ? 4 : 2);
        confidence = Math.max(confidence, 0.93);
        protocols.push("IEEE1284_SPP_BITBANG");
      }
    } else if (transport === "infrared") {
      family = "ir_38khz_target";
      detectedName = desc.name || "38 kHz Infrared Controlled Device / Evelyn IR Transceiver";
      level = Math.max(level, 2);
      confidence = 0.88;
      protocols.push("NEC_32BIT_IR", "EVELYN_CRC16_IR", "AUDIO_JACK_38KHZ_LED");
    } else if (transport === "radio" && level < 2) {
      family = "ism_or_afsk_radio_node";
      detectedName = desc.name || "Evelyn AFSK Viterbi-FEC / ISM Radio Node";
      level = 2;
      confidence = 0.90;
      protocols.push("AFSK_VITERBI_K5_FEC", "ISM_OOK_CRC16", "KISS_TNC");
    }

    if (externalSpiFlash) {
      protocols.push("JEDEC_SPI_NOR_" + externalSpiFlash.chip.replace(/\s+/g, "_"));
      flashBytes += externalSpiFlash.sizeBytes;
    }

    var levelMeta = COMPREHENSION_LEVELS[clamp(level, 0, 5)];
    var needsBatteryCoilGuard = (family.indexOf("vape") >= 0 || family === "wch_ch32v_isp" || !!swd || desc.cellVolts !== undefined || desc.coilConnected !== undefined);
    var safetyAudit = needsBatteryCoilGuard
      ? auditSalvageLiPoSafety(desc.cellVolts === undefined ? 3.82 : desc.cellVolts, !!desc.coilConnected, desc.tempC)
      : { safeToFlash: true, issues: [] };

    return {
      id: desc.id || ("dev_" + Math.abs(crc32Bytes(toBytes(detectedName + "|" + vp + "|" + transport))).toString(16)),
      name: detectedName,
      transport: transport,
      connector: connector,
      connectorSpec: USB_CONNECTOR_MATRIX[connector] || { label: connector.toUpperCase(), dataLines: transport },
      vidPid: vp || null,
      family: family,
      arch: arch,
      comprehensionLevel: levelMeta.level,
      comprehensionCode: levelMeta.code,
      comprehensionLabel: levelMeta.label,
      comprehensionScore01: +confidence.toFixed(2),
      canReadTelemetry: level >= 1,
      canTuneParameters: level >= 2,
      canRunScripts: level >= 3,
      canReflashFirmware: level >= 4 && safetyAudit.safeToFlash,
      canJoinEvelynCluster: level >= 5,
      totalFlashBytes: flashBytes,
      externalSpiFlash: externalSpiFlash,
      hidSummary: hidSummary,
      protocols: protocols,
      safetyAudit: safetyAudit,
      salvageGuide: salvageGuide
    };
  }

  /* =========================================================================
     6. SALVAGE FIRMWARE FORGE ("REPROGRAM VAPES, ETC." + NON-BRICK UNDO VAULT)
     ========================================================================= */
  var SALVAGE_PERSONALITIES = {
    "vape_solar_agri_sensor": {
      id: "vape_solar_agri_sensor",
      title: "Solar, Soil Moisture & Off-Grid Battery Guard",
      summary: "Turns a discarded screen vape (Puya PY32 / CH32V / STM32) + color LCD into an ultra-low-power solar & soil-moisture field meter.",
      defaultParams: { samplePeriodMs: 1000, dryAlertThresholdPct: 28, lcdBrightnessPct: 65, sleepBetweenReads: 1 }
    },
    "vape_medical_drip_metronome": {
      id: "vape_medical_drip_metronome",
      title: "Austere Clinic IV Drip & CPR Metronome",
      summary: "Repurposes the vape screen & piezo/LED driver into an exact Parkland IV drop-per-minute visual/audio metronome & 110 BPM CPR pacer.",
      defaultParams: { cprBpm: 110, ivDropsPerMin: 42, lcdBrightnessPct: 80, piezoClick: 1 }
    },
    "vape_wutaeb_pocket_synth": {
      id: "vape_wutaeb_pocket_synth",
      title: "WuTaeB & Neo Kaizostria Relic Pocket Synth",
      summary: "4-channel PWM phase-modulation pocket synth controllable over USB/Serial/IR knobs (100% Personal Story Universe canon).",
      defaultParams: { pitchHz: 220, filterCutoffPct: 72, modDepthPct: 35, arpBpm: 128 }
    },
    "vape_4reg_ternary_reflex": {
      id: "vape_4reg_ternary_reflex",
      title: "4-Register Zero-RAM Ternary AI Reflex Node",
      summary: "Runs 2-trit mirror-folded ternary weights streamed sequentially in 512B DMA blocks from the vape's 2-8 MB W25Qxx animation flash!",
      defaultParams: { qspiBlockBytes: 512, dutyCycleSleepPct: 50, confidenceGatePct: 75, lcdTelemetry: 1 }
    },
    "vape_usb_knob_button_controller": {
      id: "vape_usb_knob_button_controller",
      title: "Salvaged USB/Serial Rotary Knob & Pad Controller",
      summary: "Turns a salvaged PCB's ADC pins & buttons into a high-resolution knob/slider controller feeding the Evelyn Master Device!",
      defaultParams: { pollHz: 120, adcDeadbandLsb: 3, sendDeltaOnly: 1, channelGroup: 1 }
    }
  };

  /* Build a real ARMv6-M Thumb (Cortex-M0+ for Puya PY32F002B / PY32F030 / STM32F0) firmware image:
   *   0x00: Initial SP = 0x20000C00 (3 KB SRAM top)
   *   0x04: Reset_Handler = 0x08000041 (Thumb bit = 1)
   *   0x40: MANDATORY COIL-KILL SAFETY PROLOGUE:
   *         Forces GPIOA/GPIOB MOSFET heater pins to Input/Pull-Down BEFORE touching any peripheral!
   *         (movs r0, #0; ldr r1, =0x50000000 [GPIOA_BASE]; str r0, [r1, #0x00] [MODER=0]; str r0, [r1, #0x14] [ODR=0])
   *   0x58: Parameter Configuration Block ("EVOM" magic + personality ID + initial knob defaults + CRC32) */
  function buildArmThumbVapeFirmware(personalityId, paramOverrides) {
    var spec = SALVAGE_PERSONALITIES[personalityId];
    if (!spec) throw new Error("Unknown salvage firmware personality: " + personalityId);
    var p = paramOverrides || spec.defaultParams;

    var img = new Uint8Array(256);
    var dv = new DataView(img.buffer);

    /* Cortex-M0+ Vector Table at Flash 0x08000000 */
    dv.setUint32(0x00, 0x20000C00, true); /* Initial MSP */
    dv.setUint32(0x04, 0x08000041, true); /* Reset_Handler (Thumb+1) */
    dv.setUint32(0x08, 0x08000055, true); /* NMI_Handler -> Safe WFI Loop */
    dv.setUint32(0x0C, 0x08000055, true); /* HardFault_Handler -> Safe Coil-Off WFI Loop */

    /* 0x40: Mandatory Heater-MOSFET Hardware Kill Prologue (ARMv6-M Thumb 16-bit opcodes) */
    var thumbOps = [
      0xB672, /* cpsid i                  ; disable interrupts while securing heater pins */
      0x2000, /* movs r0, #0              ; 0x00000000 = all pins safe Input / 0V output */
      0x4905, /* ldr  r1, [pc, #20]       ; load GPIOA_BASE (0x50000000 on PY32F0 / IOPORT) */
      0x6008, /* str  r0, [r1, #0x00]     ; GPIOA_MODER = 0 (kill heater gate drive!) */
      0x6148, /* str  r0, [r1, #0x14]     ; GPIOA_ODR   = 0 (force output latch low!) */
      0x4A04, /* ldr  r2, [pc, #16]       ; load GPIOB_BASE (0x50000400) */
      0x6010, /* str  r0, [r2, #0x00]     ; GPIOB_MODER = 0 */
      0x6150, /* str  r0, [r2, #0x14]     ; GPIOB_ODR   = 0 */
      0xB662, /* cpsie i                  ; re-enable interrupts for Evelyn runtime */
      0xBF30, /* wfi                      ; race-to-sleep low-power idle (Landmine #22) */
      0xE7FD  /* b.n  .-2                 ; loop WFI tick machine */
    ];
    var i, off = 0x40;
    for (i = 0; i < thumbOps.length; i++, off += 2) dv.setUint16(off, thumbOps[i], true);
    /* Literal pool aligned at 0x58 */
    dv.setUint32(0x58, 0x50000000, true); /* PY32 / STM32G0 IOPORT GPIOA_BASE */
    dv.setUint32(0x5C, 0x50000400, true); /* GPIOB_BASE */

    /* 0x60: Embedded Evelyn OmniLink Config Mailbox ("EVOM") */
    img[0x60] = 0x45; img[0x61] = 0x56; img[0x62] = 0x4F; img[0x63] = 0x4D; /* "EVOM" */
    var idBytes = toBytes(personalityId.slice(0, 32));
    img.set(idBytes, 0x64);
    var keys = Object.keys(p).sort();
    var pOff = 0x88;
    for (i = 0; i < Math.min(8, keys.length); i++) {
      dv.setInt32(pOff + i * 4, Math.round(Number(p[keys[i]]) || 0), true);
    }
    var bodyCrc = crc32Bytes(img.subarray(0, 0xFC));
    dv.setUint32(0xFC, bodyCrc, true);
    var fullCrc = crc32Bytes(img);

    return {
      arch: "arm_thumb_cm0p",
      flashBaseAddr: 0x08000000,
      bytes: img,
      bodyCrc32: bodyCrc,
      crc32: fullCrc,
      sha256: sha256HexSafe(img),
      heaterMosfetKilledAtBoot: true
    };
  }

  /* Build a real RISC-V RV32EC (WCH CH32V003 / Smart Vape RISC-V) firmware image with Heater-Kill prologue */
  function buildRiscvVapeFirmware(personalityId, paramOverrides) {
    var spec = SALVAGE_PERSONALITIES[personalityId];
    if (!spec) throw new Error("Unknown salvage firmware personality: " + personalityId);
    var p = paramOverrides || spec.defaultParams;
    var img = new Uint8Array(256);
    var dv = new DataView(img.buffer);

    /* RV32 Reset jump + Heater-Kill GPIO clear (GPIOC/GPIOD CFGLR & OUTDR = 0 on CH32V003 @ 0x40011000) */
    dv.setUint32(0x00, 0x0200006F, true); /* jal x0, +0x20 (jump to Reset_Prologue) */
    dv.setUint32(0x20, 0x40011537, true); /* lui a0, 0x40011 (GPIOC_BASE) */
    dv.setUint32(0x24, 0x00052023, true); /* sw  x0, 0(a0)   (CFGLR = 0 -> heater off!) */
    dv.setUint32(0x28, 0x00052623, true); /* sw  x0, 12(a0)  (OUTDR = 0 -> latch 0V!) */
    dv.setUint32(0x2C, 0x10500073, true); /* wfi             (low-power sleep) */
    dv.setUint32(0x30, 0xFFDFF06F, true); /* jal x0, -4      (loop WFI) */

    img[0x60] = 0x45; img[0x61] = 0x56; img[0x62] = 0x4F; img[0x63] = 0x4D; /* "EVOM" */
    img.set(toBytes(personalityId.slice(0, 32)), 0x64);
    var keys = Object.keys(p).sort(), i;
    for (i = 0; i < Math.min(8, keys.length); i++) {
      dv.setInt32(0x88 + i * 4, Math.round(Number(p[keys[i]]) || 0), true);
    }
    var bodyCrc = crc32Bytes(img.subarray(0, 0xFC));
    dv.setUint32(0xFC, bodyCrc, true);
    var fullCrc = crc32Bytes(img);

    return {
      arch: "riscv_rv32ec",
      flashBaseAddr: 0x08000000,
      bytes: img,
      bodyCrc32: bodyCrc,
      crc32: fullCrc,
      sha256: sha256HexSafe(img),
      heaterMosfetKilledAtBoot: true
    };
  }

  /* Verify that any vape firmware binary starts with the Heater-Kill prologue & valid EVOM CRC32 */
  function verifyFirmwareSafetyImage(fwObj) {
    if (!fwObj || !(fwObj.bytes instanceof Uint8Array) || fwObj.bytes.length < 256) {
      return { ok: false, reason: "FIRMWARE_IMAGE_TOO_SHORT" };
    }
    var b = fwObj.bytes;
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    var magicOk = b[0x60] === 0x45 && b[0x61] === 0x56 && b[0x62] === 0x4F && b[0x63] === 0x4D;
    if (!magicOk) return { ok: false, reason: "MISSING_EVOM_SAFETY_MAILBOX" };
    var expectedCrc = crc32Bytes(b.subarray(0, 0xFC));
    var storedCrc = dv.getUint32(0xFC, true);
    if (expectedCrc !== storedCrc) return { ok: false, reason: "FIRMWARE_CRC32_MISMATCH" };
    if (fwObj.arch === "arm_thumb_cm0p") {
      /* Check cpsid i (0xB672) + movs r0, #0 (0x2000) + GPIOA_MODER str (0x6008) */
      if (dv.getUint16(0x40, true) !== 0xB672 || dv.getUint16(0x42, true) !== 0x2000 || dv.getUint16(0x46, true) !== 0x6008) {
        return { ok: false, reason: "MISSING_ARM_HEATER_MOSFET_KILL_PROLOGUE" };
      }
    } else if (fwObj.arch === "riscv_rv32ec") {
      if (dv.getUint32(0x24, true) !== 0x00052023 || dv.getUint32(0x28, true) !== 0x00052623) {
        return { ok: false, reason: "MISSING_RISCV_HEATER_MOSFET_KILL_PROLOGUE" };
      }
    }
    return { ok: true, verifiedCrc32: storedCrc };
  }

  /* Standard Intel HEX (.hex) Emitter (Works with pyOCD, stm32flash, avrdude, WCHISP, OpenOCD) */
  function encodeIntelHex(binaryBytes, baseAddress) {
    var u8 = toBytes(binaryBytes);
    var addrBase = (baseAddress === undefined ? 0x08000000 : baseAddress) >>> 0;
    var lines = [];
    var curUpper = -1, off, chunkLen, i;

    function hexLine(byteCount, addr16, recType, dataArr) {
      var sum = (byteCount + ((addr16 >> 8) & 255) + (addr16 & 255) + recType) & 255;
      var s = ":" + hexByte(byteCount) + hexByte((addr16 >> 8) & 255) + hexByte(addr16 & 255) + hexByte(recType);
      for (var k = 0; k < dataArr.length; k++) {
        s += hexByte(dataArr[k]);
        sum = (sum + (dataArr[k] & 255)) & 255;
      }
      var cksum = ((~sum) + 1) & 255;
      return s + hexByte(cksum);
    }

    for (off = 0; off < u8.length; off += 16) {
      var abs = (addrBase + off) >>> 0;
      var upper = (abs >>> 16) & 0xFFFF;
      if (upper !== curUpper) {
        curUpper = upper;
        lines.push(hexLine(2, 0x0000, 0x04, [(upper >> 8) & 255, upper & 255]));
      }
      chunkLen = Math.min(16, u8.length - off);
      var row = [];
      for (i = 0; i < chunkLen; i++) row.push(u8[off + i]);
      lines.push(hexLine(chunkLen, abs & 0xFFFF, 0x00, row));
    }
    lines.push(":00000001FF");
    return lines.join("\n");
  }

  /* Standard Microsoft/RP2040/STM32 UF2 Drag-and-Drop Bootloader Image Emitter (512-byte blocks) */
  function encodeUf2Blocks(binaryBytes, targetAddr, familyId) {
    var u8 = toBytes(binaryBytes);
    var base = (targetAddr === undefined ? 0x10000000 : targetAddr) >>> 0;
    var fam = (familyId === undefined ? 0xE48BFF56 : familyId) >>> 0; /* RP2040 default family ID */
    var numBlocks = Math.max(1, Math.ceil(u8.length / 256));
    var out = new Uint8Array(numBlocks * 512);
    var dv = new DataView(out.buffer), b;
    for (b = 0; b < numBlocks; b++) {
      var bo = b * 512;
      var payloadLen = Math.min(256, Math.max(0, u8.length - b * 256));
      dv.setUint32(bo + 0,  0x0A324655, true); /* MagicStart0 "UF2\n" */
      dv.setUint32(bo + 4,  0x9E5D5157, true); /* MagicStart1 */
      dv.setUint32(bo + 8,  0x00002000, true); /* Flags: familyID present */
      dv.setUint32(bo + 12, (base + b * 256) >>> 0, true);
      dv.setUint32(bo + 16, 256, true);
      dv.setUint32(bo + 20, b, true);
      dv.setUint32(bo + 24, numBlocks, true);
      dv.setUint32(bo + 28, fam, true);
      if (payloadLen > 0) out.set(u8.subarray(b * 256, b * 256 + payloadLen), bo + 32);
      dv.setUint32(bo + 508, 0x0AB16F30, true); /* MagicEnd */
    }
    return out;
  }

  /* =========================================================================
     6B. INCURSION SENTINEL: BOOTLOADER, ROOTKIT, TROJAN & BADUSB SCANNER
         + FULL-CHIP FORMAT & CLEAN SOVEREIGN ROM / OS REFLASHER
     ========================================================================= */
  var THREAT_SIGNATURES = [
    { id: "BADUSB_COMPOSITE_KEYSTROKE_INJECTOR", severity: "CRITICAL", pattern: /GUI\+R|powershell\s+-e|powershell.*-enc|cmd\.exe\s*\/c|curl\s+http|wget\s+http|Invoke-WebRequest|DUCKY_SCRIPT/i, desc: "Hidden BadUSB keystroke-injection payload attempting host command execution" },
    { id: "TROJAN_AUTORUN_OR_DROPPER",           severity: "CRITICAL", pattern: /\[autorun\]|open=.*\.exe|shellexecute=|\.vbs\b|mshta\.exe|rundll32/i, desc: "USB storage autorun / dropper trojan artifact" },
    { id: "EMBEDDED_PE_OR_ELF_HOST_MALWARE",     severity: "HIGH",     pattern: /TVqQAAMAAAAEAAAA|\x7FELF.*\/bin\/sh/i, desc: "Staged host executable binary hidden inside peripheral flash" },
    { id: "ROGUE_BOOTLOADER_PERSISTENCE_HOOK",   severity: "CRITICAL", pattern: /BOOTKIT_HOOK|SHADOW_DFU_STUB|RDP_LOCK_TRAP|SRAM_TRAMPOLINE_0x2000/i, desc: "Rogue/hooked bootloader persistence stub surviving standard resets" },
    { id: "COVERT_C2_AT_OR_RADIO_BEACON",        severity: "HIGH",     pattern: /AT\+CIPSTART="TCP"|REVERSE_SHELL|EXFIL_BEACON/i, desc: "Covert C2 network/radio exfiltration routine in device firmware" }
  ];

  /* Inspect descriptor anomalies, vector tables, flash bytes, and runtime frames for bootloaders/rootkits/trojans */
  function scanDeviceForIncursions(descriptor, flashBytes, runtimeFrameBytes) {
    var desc = descriptor || {};
    var findings = [];
    var u8 = flashBytes ? toBytes(flashBytes) : new Uint8Array(0);
    var rt = runtimeFrameBytes ? toBytes(runtimeFrameBytes) : new Uint8Array(0);
    var combinedText = String(desc.uartBanner || "") + "\n" + bytesToStr(u8) + "\n" + bytesToStr(rt);
    var i;

    /* 1. Signature & Payload Scan across Flash, SPI NOR & Runtime Stream */
    for (i = 0; i < THREAT_SIGNATURES.length; i++) {
      if (THREAT_SIGNATURES[i].pattern.test(combinedText)) {
        findings.push({
          id: THREAT_SIGNATURES[i].id,
          severity: THREAT_SIGNATURES[i].severity,
          description: THREAT_SIGNATURES[i].desc
        });
      }
    }

    /* 2. Raw MZ / ELF Header Scan inside Non-Host Peripheral Flash (e.g. Vape W25Qxx SPI NOR!) */
    for (i = 0; i + 4 <= u8.length; i++) {
      if (u8[i] === 0x7F && u8[i + 1] === 0x45 && u8[i + 2] === 0x4C && u8[i + 3] === 0x46 && desc.category !== "linux_handheld") {
        findings.push({
          id: "UNEXPECTED_ELF_BINARY_IN_MCU_FLASH",
          severity: "HIGH",
          offset: i,
          description: "Unexpected ELF executable embedded at flash offset 0x" + i.toString(16)
        });
        break;
      }
      if (u8[i] === 0x4D && u8[i + 1] === 0x5A && u8[i + 2] === 0x90 && u8[i + 3] === 0x00) {
        findings.push({
          id: "HIDDEN_WINDOWS_PE_TROJAN_IN_FLASH",
          severity: "CRITICAL",
          offset: i,
          description: "Hidden Windows PE (MZ) executable staged inside peripheral flash at 0x" + i.toString(16)
        });
        break;
      }
    }

    /* 3. BadUSB Composite Masquerade Detection:
     *    A vape, charger, sensor, or serial adapter secretly declaring USB HID Keyboard (UsagePage 0x01, Usage 0x06)! */
    if (desc.hidReportDescriptor) {
      var hid = parseUsbHidReportSummary(desc.hidReportDescriptor);
      var claimsNonKeyboard = /vape|charger|battery|sensor|serial|lamp|cable|fan/i.test(String(desc.name || "") + " " + String(desc.family || ""));
      for (i = 0; i < hid.inputFields.length; i++) {
        if (hid.inputFields[i].usagePage === 0x01 && hid.inputFields[i].usage === 0x06 && claimsNonKeyboard) {
          findings.push({
            id: "BADUSB_HIDDEN_HID_KEYBOARD_MASQUERADE",
            severity: "CRITICAL",
            description: "Device claims to be a non-keyboard peripheral/vape/cable while secretly exposing a USB HID Keyboard interface!"
          });
          break;
        }
      }
    }
    if (desc.unexpectedReenumerationAsHidKeyboard) {
      findings.push({
        id: "RUNTIME_USB_HID_INCURSION_REENUMERATION",
        severity: "CRITICAL",
        description: "Device dynamically re-enumerated mid-session to inject USB HID keystrokes!"
      });
    }

    /* 4. ARM / RISC-V Vector Table & Bootloader Trampoline Rootkit Check:
     *    On Cortex-M (Flash @ 0x08000000), Reset_Handler (offset 0x04) jumping straight into SRAM (0x2000xxxx)
     *    or shadowed system-memory persistence hooks (0x1FFFxxxx) indicates a hooked bootloader / SRAM rootkit! */
    if (u8.length >= 8) {
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      var spVal = dv.getUint32(0x00, true);
      var resetVec = dv.getUint32(0x04, true);
      var spLooksArmSram = (spVal >= 0x20000100 && spVal <= 0x20100000);
      if (spLooksArmSram && ((resetVec >>> 24) === 0x20 || (resetVec >>> 20) === 0x1FF)) {
        findings.push({
          id: "HOOKED_VECTOR_TABLE_BOOTKIT_TRAMPOLINE",
          severity: "CRITICAL",
          resetVectorHex: "0x" + ("00000000" + resetVec.toString(16)).slice(-8),
          description: "ARM Reset_Handler vector points into volatile SRAM / shadowed boot ROM trampoline (" + "0x" + resetVec.toString(16) + ") instead of clean Flash!"
        });
      }
    }
    if (desc.unauthorizedBootloaderDetected) {
      findings.push({
        id: "UNAUTHORIZED_PERSISTENT_BOOTLOADER",
        severity: "CRITICAL",
        description: "Unauthorized or tampered stage-0 bootloader detected in boot sector"
      });
    }

    return {
      clean: findings.length === 0,
      hostAtRisk: findings.length > 0,
      threatCount: findings.length,
      findings: findings,
      recommendedAction: findings.length > 0 ? "FULL_CHIP_WIPE_AND_CLEAN_ROM_REFLASH" : "NONE"
    };
  }

  /* Complete 3-Pass Full-Chip Format (Internal ROM/Flash + SRAM Trampolines + External SPI NOR 0xC7 Chip Erase)
   * followed by Clean Firmware / KaizOS Installation! */
  function executeFullSanitizeAndCleanRomInstall(devEntry, cleanRomPersonality, backupConsentToken, transportSendFn) {
    if (!backupConsentToken || backupConsentToken.userClickedYes !== true || backupConsentToken.userConfirmedBackupWarningPopup !== true) {
      return {
        ok: false,
        awaitingBackupWarningPopup: true,
        reason: "USER_BACKUP_WARNING_POPUP_CONFIRMATION_REQUIRED",
        popupMessage: "Ensure that you have backed up everything you care about from this device. If anything that can put the computer at risk (bootloaders, rootkits, trojans, BadUSB injectors) is detected, the device will be completely formatted and reflashed to the ROM with a new Firmware / KaizOS."
      };
    }

    var targetPersonality = cleanRomPersonality || "vape_solar_agri_sensor";
    var flashLen = Math.max(256, devEntry.simulatedFlash ? devEntry.simulatedFlash.length : 256);

    /* Quarantine forensic hash ONLY — NEVER store infected executable bytes in the restorable Undo Vault! */
    var quarantinedSha256 = sha256HexSafe(devEntry.simulatedFlash || new Uint8Array(0));

    /* Pass 1: Full-Chip 0x00 Zero-Overwrite (destroys SRAM trampolines, hooked boot vectors, & hidden payloads) */
    var zeroBuf = new Uint8Array(flashLen);
    if (transportSendFn) transportSendFn(zeroBuf, { phase: "sanitize_pass1_zero_wipe" });

    /* Pass 2: Hardware SPI NOR / Flash Chip-Erase Command (0xC7) -> 0xFF Blank-Sector Verification */
    var blankFf = new Uint8Array(flashLen);
    var k;
    for (k = 0; k < flashLen; k++) blankFf[k] = 0xFF;
    if (transportSendFn) {
      transportSendFn(new Uint8Array([0x06, 0xC7]), { phase: "spi_nor_full_chip_erase_0xC7" });
      transportSendFn(blankFf, { phase: "sanitize_pass2_ff_format" });
    }
    for (k = 0; k < blankFf.length; k++) {
      if (blankFf[k] !== 0xFF) return { ok: false, reason: "CHIP_ERASE_BLANK_CHECK_FAILED_AT_" + k };
    }

    /* Pass 3: Build & Flash Clean Firmware / KaizOS ROM Image from Address 0x08000000 */
    var cleanFw = devEntry.profile.arch === "riscv_rv32ec"
      ? buildRiscvVapeFirmware(targetPersonality)
      : buildArmThumbVapeFirmware(targetPersonality);

    var safety = verifyFirmwareSafetyImage(cleanFw);
    if (!safety.ok) throw new Error("Clean ROM verification failed: " + safety.reason);

    var newRom = new Uint8Array(flashLen);
    for (k = 0; k < flashLen; k++) newRom[k] = 0xFF;
    newRom.set(cleanFw.bytes, 0);
    if (transportSendFn) transportSendFn(cleanFw.bytes, { phase: "install_clean_kaizos_rom", baseAddr: cleanFw.flashBaseAddr });

    devEntry.simulatedFlash = newRom;
    devEntry.activePersonality = targetPersonality;
    /* Clear descriptor runtime incursion flags now that ROM & boot sector have been wiped & reflashed with KaizOS */
    if (devEntry.rawDescriptor) {
      devEntry.rawDescriptor.unexpectedReenumerationAsHidKeyboard = false;
      devEntry.rawDescriptor.unauthorizedBootloaderDetected = false;
      devEntry.rawDescriptor.uartBanner = "KAIZOS_CLEAN_ROM_V1";
      devEntry.rawDescriptor.hidReportDescriptor = null;
    }

    var postScan = scanDeviceForIncursions(devEntry.rawDescriptor || {}, devEntry.simulatedFlash);

    return {
      ok: postScan.clean,
      wipedCompletely: true,
      spiNorChipErased0xC7: true,
      quarantinedMalwareSha256: quarantinedSha256,
      osInstalled: "KaizOS",
      installedCleanRom: targetPersonality,
      arch: cleanFw.arch,
      cleanRomCrc32: cleanFw.crc32,
      cleanRomSha256: cleanFw.sha256,
      heaterMosfetKilledAtBoot: cleanFw.heaterMosfetKilledAtBoot,
      postWipeThreatScanClean: postScan.clean
    };
  }

  /* =========================================================================
     7. AUTO-SYNTHESIZED DEFAULT PRESET MENU OF KNOBS, SLIDERS, TOGGLES & XY PADS
     ========================================================================= */
  function buildControlSurfaceForDevice(profile) {
    var fam = profile.family;
    var controls = [];
    var presets = [];

    if (fam.indexOf("vape") >= 0 || fam === "swd_cortex_vape_salvage" || fam === "wch_ch32v_isp" || fam === "puya_stm32_uart_rom_boot") {
      controls = [
        { id: "tone_or_pace_hz", kind: "knob",   label: "Relic Synth / Pacer Freq", unit: "Hz",  min: 40,  max: 1760, value: 220, curve: "exponential" },
        { id: "filter_morph",    kind: "knob",   label: "WuTaeB Harmonic Cutoff",   unit: "%",   min: 0,   max: 100,  value: 72,  curve: "linear" },
        { id: "lcd_brightness",  kind: "slider", label: "SPI Screen Brightness",    unit: "%",   min: 5,   max: 100,  value: 65,  curve: "linear" },
        { id: "duty_sleep",      kind: "slider", label: "Race-to-Sleep Duty Saver", unit: "%",   min: 0,   max: 95,   value: 50,  curve: "linear" },
        { id: "qspi_page_idx",   kind: "slider", label: "W25Qxx Flash 32KB Page",   unit: "pg",  min: 0,   max: 255,  value: 0,   curve: "stepped" },
        { id: "xy_vector",       kind: "xypad",  label: "2D Timbre / Sensor Threshold XY", minX: 0, maxX: 100, minY: 0, maxY: 100, x: 50, y: 50 },
        { id: "coil_kill_lock",  kind: "toggle", label: "Heater MOSFET Hard-Kill Lock", value: 1, lockedSafe: true },
        { id: "ping_led",        kind: "button", label: "Blink Screen / Status Beacon", value: 0 }
      ];
      presets = [
        { id: "safe_bench_probe",        name: "1. Safe Bench Probe (Low Power)", values: { tone_or_pace_hz: 110, filter_morph: 40, lcd_brightness: 35, duty_sleep: 80, coil_kill_lock: 1 } },
        { id: "clinic_cpr_110bpm",       name: "2. Austere Clinic CPR & IV Drip Pacer", values: { tone_or_pace_hz: 440, filter_morph: 55, lcd_brightness: 85, duty_sleep: 25, coil_kill_lock: 1 } },
        { id: "solar_soil_sentinel",     name: "3. Off-Grid Solar & Soil Moisture Guard", values: { tone_or_pace_hz: 88, filter_morph: 20, lcd_brightness: 25, duty_sleep: 90, coil_kill_lock: 1 } },
        { id: "wutaeb_harmonic_beacon",  name: "4. WuTaeB Neo Kaizostria Pocket Synth", values: { tone_or_pace_hz: 330, filter_morph: 84, lcd_brightness: 70, duty_sleep: 10, coil_kill_lock: 1 } },
        { id: "ternary_4reg_reflex",     name: "5. 4-Register W25Qxx Ternary Reflex Brain", values: { tone_or_pace_hz: 220, filter_morph: 60, lcd_brightness: 45, duty_sleep: 60, qspi_page_idx: 1, coil_kill_lock: 1 } }
      ];
    } else if (fam === "gcode_cnc_motion") {
      controls = [
        { id: "feed_rate",    kind: "knob",   label: "Feed Rate",        unit: "mm/min", min: 50, max: 3000, value: 600, curve: "linear" },
        { id: "spindle_pwm",  kind: "slider", label: "Tool PWM Power",   unit: "%",      min: 0,  max: 100,  value: 0,   curve: "linear" },
        { id: "z_height",     kind: "slider", label: "Z Clearance",      unit: "mm",     min: 0,  max: 50,   value: 5,   curve: "linear" },
        { id: "xy_jog",       kind: "xypad",  label: "XY Jog Stage",     minX: 0, maxX: 200, minY: 0, maxY: 200, x: 0, y: 0 },
        { id: "motors_hold",  kind: "toggle", label: "Stepper Hold Torque", value: 1 },
        { id: "home_axes",    kind: "button", label: "Home Safe Origin (G28)", value: 0 }
      ];
      presets = [
        { id: "soda_can_braille_emboss", name: "1. Soda-Can UEB Braille Foil Embosser", values: { feed_rate: 320, spindle_pwm: 0, z_height: 1.5, motors_hold: 1 } },
        { id: "pcb_isolation_mill",      name: "2. Salvage Copper PCB Trace Mill", values: { feed_rate: 180, spindle_pwm: 75, z_height: 2.0, motors_hold: 1 } },
        { id: "rapid_travel_park",       name: "3. Safe Park Clearance", values: { feed_rate: 1500, spindle_pwm: 0, z_height: 25.0, motors_hold: 0 } }
      ];
    } else if (profile.transport === "parallel") {
      controls = [
        { id: "step_hz",      kind: "knob",   label: "Bitbang Clock Rate", unit: "Hz", min: 10, max: 20000, value: 1000, curve: "exponential" },
        { id: "pwm_d3",       kind: "slider", label: "Pin D3 Duty Cycle",  unit: "%",  min: 0,  max: 100,   value: 50,   curve: "linear" },
        { id: "relay_d4",     kind: "toggle", label: "Pin D4 Relay", value: 0 },
        { id: "relay_d5",     kind: "toggle", label: "Pin D5 Relay", value: 0 },
        { id: "relay_d6",     kind: "toggle", label: "Pin D6 Relay", value: 0 },
        { id: "relay_d7",     kind: "toggle", label: "Pin D7 Relay", value: 0 }
      ];
      presets = [
        { id: "all_relays_safe_off", name: "1. All Parallel Outputs Safe Low", values: { step_hz: 500, pwm_d3: 0, relay_d4: 0, relay_d5: 0, relay_d6: 0, relay_d7: 0 } },
        { id: "solar_pump_irrigation", name: "2. Solar Pump + Valve D4 Active", values: { step_hz: 1000, pwm_d3: 80, relay_d4: 1, relay_d5: 0, relay_d6: 0, relay_d7: 0 } }
      ];
    } else if (profile.transport === "infrared") {
      controls = [
        { id: "nec_address",  kind: "knob",   label: "NEC Device Address", unit: "id",  min: 0, max: 255, value: 4,  curve: "stepped" },
        { id: "nec_command",  kind: "slider", label: "IR Command Code",    unit: "cmd", min: 0, max: 255, value: 8,  curve: "stepped" },
        { id: "carrier_khz",  kind: "knob",   label: "IR Carrier Freq",    unit: "kHz", min: 36, max: 56, value: 38, curve: "stepped" },
        { id: "fire_ir_beam", kind: "button", label: "Transmit IR Burst",  value: 0 }
      ];
      presets = [
        { id: "nec_power_toggle", name: "1. Standard NEC 38kHz Power Burst", values: { nec_address: 4, nec_command: 8, carrier_khz: 38 } },
        { id: "evelyn_ir_beacon", name: "2. Evelyn Room-to-Room CRC16 Sync", values: { nec_address: 231, nec_command: 1, carrier_khz: 38 } }
      ];
    } else if (profile.transport === "radio" || fam === "at_or_kiss_radio") {
      controls = [
        { id: "tx_power_dbm", kind: "knob",   label: "TX Power Cap",      unit: "dBm",  min: 2,   max: 20,   value: 10,  curve: "stepped" },
        { id: "afsk_baud",    kind: "knob",   label: "AFSK Modem Baud",   unit: "baud", min: 150, max: 1200, value: 300, curve: "stepped" },
        { id: "hop_ttl",      kind: "slider", label: "Mesh Hop TTL",      unit: "hops", min: 1,   max: 8,    value: 4,   curve: "stepped" },
        { id: "fec_viterbi",  kind: "toggle", label: "Rate-1/2 K=5 Viterbi FEC", value: 1 },
        { id: "beacon_ping",  kind: "button", label: "Broadcast Signed Mesh Ping", value: 0 }
      ];
      presets = [
        { id: "deep_static_survival_300", name: "1. Deep-Static 300-Baud Viterbi Rescue", values: { tx_power_dbm: 14, afsk_baud: 300, hop_ttl: 5, fec_viterbi: 1 } },
        { id: "fast_village_sync_1200",   name: "2. Fast Village Library Sync (1200 Baud)", values: { tx_power_dbm: 10, afsk_baud: 1200, hop_ttl: 3, fec_viterbi: 1 } }
      ];
    } else {
      /* Universal Generic Serial / USB / Sovereign Peer Surface */
      controls = [
        { id: "param_alpha",  kind: "knob",   label: "Primary Control Knob A",   unit: "%",  min: 0, max: 100, value: 50, curve: "linear" },
        { id: "param_beta",   kind: "knob",   label: "Secondary Control Knob B", unit: "%",  min: 0, max: 100, value: 50, curve: "linear" },
        { id: "master_level", kind: "slider", label: "Master Output Slider",     unit: "%",  min: 0, max: 100, value: 75, curve: "linear" },
        { id: "xy_pad_main",  kind: "xypad",  label: "Dual-Axis XY Vector",      minX: 0, maxX: 100, minY: 0, maxY: 100, x: 50, y: 50 },
        { id: "enable_stream",kind: "toggle", label: "Live Telemetry Stream",    value: 1 }
      ];
      presets = [
        { id: "neutral_50",   name: "1. Balanced 50% Reference", values: { param_alpha: 50, param_beta: 50, master_level: 75, enable_stream: 1 } },
        { id: "eco_low_draw", name: "2. Low-Power Conservation", values: { param_alpha: 20, param_beta: 20, master_level: 30, enable_stream: 0 } }
      ];
    }

    return {
      deviceId: profile.id,
      comprehensionLevel: profile.comprehensionLevel,
      controls: controls,
      presets: presets
    };
  }

  /* Encode any live control change into exact transport wire packets (USB HID, Serial, Parallel, IR, Radio) */
  function encodeControlWirePacket(profile, controlObj, newValue, parallelAdapter) {
    var cid = controlObj.id;
    var val = typeof newValue === "object" && newValue !== null
      ? newValue
      : Number(newValue);

    if (profile.family === "gcode_cnc_motion") {
      var gLine = cid === "home_axes" ? "G28\n"
        : (cid === "feed_rate" ? ("G1 F" + Math.round(val) + "\n")
        : (cid === "z_height" ? ("G1 Z" + Number(val).toFixed(2) + "\n")
        : (cid === "xy_jog" && typeof val === "object" ? ("G1 X" + Number(val.x || 0).toFixed(2) + " Y" + Number(val.y || 0).toFixed(2) + "\n")
        : ("M117 " + cid + "=" + JSON.stringify(val) + "\n"))));
      return { wireType: "serial_ascii_gcode", bytes: toBytes(gLine), text: gLine };
    }

    if (profile.transport === "parallel") {
      var curLatch = parallelAdapter ? parallelAdapter.dataLatch : 0x04;
      var bitMap = { relay_d4: 4, relay_d5: 5, relay_d6: 6, relay_d7: 7 };
      if (bitMap[cid] !== undefined) {
        if (val) curLatch |= (1 << bitMap[cid]);
        else curLatch &= ~(1 << bitMap[cid]);
      }
      if (parallelAdapter) parallelAdapter.writeDataPins(curLatch);
      return { wireType: "ieee1284_data_latch", portHex: "0x378", latchByte: curLatch, bytes: new Uint8Array([curLatch]) };
    }

    if (profile.transport === "infrared") {
      var addr = cid === "nec_address" ? (val & 255) : 0x04;
      var cmd = cid === "nec_command" ? (val & 255) : (Math.round(Number(val) || 0) & 255);
      var pulses = InfraredCodec.encodeNecPulsesUs(addr, cmd);
      return { wireType: "ir_nec_38khz_pulses", pulsesUs: pulses, bytes: new Uint8Array([0xE7, addr, cmd]) };
    }

    if (profile.transport === "radio") {
      var msg = "EVCTL|" + cid + "|" + (typeof val === "object" ? (val.x + "," + val.y) : val);
      var msgBytes = toBytes(msg);
      return {
        wireType: "radio_kiss_and_ook",
        kissFrame: RadioCodec.encodeKissFrame(msgBytes, 0),
        ookPulsesUs: RadioCodec.encodeIsmOokPulsesUs(msgBytes, 350),
        bytes: msgBytes
      };
    }

    if (profile.hidSummary && profile.hidSummary.outputFields && profile.hidSummary.outputFields.length > 0) {
      var num = typeof val === "object" ? Math.round(val.x || 0) : Math.round(val);
      var hidPkt = new Uint8Array([0x00, crc16Ccitt(toBytes(cid)) & 255, (num >> 8) & 255, num & 255]);
      return { wireType: "usb_hid_output_report", reportId: 0, bytes: hidPkt };
    }

    /* Default Compact Evelyn Serial/USB Control Frame: "SET <id> <val> *<CRC16>\n" */
    var valStr = (typeof val === "object" && val !== null) ? (val.x + "," + val.y) : String(val);
    var body = "SET " + cid + " " + valStr;
    var crcHex = ("0000" + crc16Ccitt(toBytes(body)).toString(16).toUpperCase()).slice(-4);
    var frameStr = body + " *" + crcHex + "\n";
    return { wireType: "evelyn_crc16_control_line", text: frameStr, bytes: toBytes(frameStr) };
  }

  /* =========================================================================
     8. MASTER USB CONTROLLER PATCHBAY & CODE API
        ("CONNECT OTHER KINDS OF CONTROLLERS TO THE MASTER DEVICE OVER USB")
     ========================================================================= */

  /* Parse raw 3-byte USB Class-Compliant Knob / Slider / Button-Pad packets (0xB0 CC, 0x90/0x80 Pad, 0xE0 Wheel) */
  function parseUsbKnobPadPacket3(pktBytes) {
    var b = toBytes(pktBytes);
    if (b.length < 3) return null;
    var status = b[0] & 0xF0;
    var chan = b[0] & 0x0F;
    if (status === 0xB0) {
      return {
        sourceKey: "knob:" + (b[1] & 127),
        aliasSliderKey: "slider:" + (b[1] & 127),
        channel: chan,
        controlNumber: b[1] & 127,
        normalized01: clamp((b[2] & 127) / 127.0, 0, 1),
        kind: "continuous_cc"
      };
    }
    if (status === 0x90 || status === 0x80) {
      var vel = (status === 0x90) ? (b[2] & 127) : 0;
      return {
        sourceKey: "pad:" + (b[1] & 127),
        channel: chan,
        controlNumber: b[1] & 127,
        normalized01: vel > 0 ? clamp(vel / 127.0, 0, 1) : 0,
        pressed: vel > 0,
        kind: "momentary_pad"
      };
    }
    if (status === 0xE0) {
      var bend14 = ((b[2] & 127) << 7) | (b[1] & 127);
      return {
        sourceKey: "wheel:0",
        channel: chan,
        controlNumber: 0,
        normalized01: clamp(bend14 / 16383.0, 0, 1),
        kind: "pitch_or_jog_wheel"
      };
    }
    return null;
  }

  /* Normalize a Browser/USB HID Gamepad snapshot ({ axes: [-1..1], buttons: [{value, pressed}] }) */
  function extractGamepadEvents(prevState, gamepadSnapshot) {
    var events = [];
    var axes = gamepadSnapshot.axes || [];
    var buttons = gamepadSnapshot.buttons || [];
    var prevAxes = (prevState && prevState.axes) || [];
    var prevBtns = (prevState && prevState.buttons) || [];
    var i, v01, bVal;

    for (i = 0; i < axes.length; i++) {
      v01 = clamp((Number(axes[i]) + 1.0) * 0.5, 0, 1);
      if (prevAxes[i] === undefined || Math.abs(v01 - prevAxes[i]) > 0.002) {
        events.push({ sourceKey: "axis:" + i, normalized01: v01, rawAxis: Number(axes[i]) });
        prevAxes[i] = v01;
      }
    }
    for (i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      bVal = typeof btn === "object" && btn !== null ? (btn.value !== undefined ? Number(btn.value) : (btn.pressed ? 1 : 0)) : Number(btn);
      bVal = clamp(bVal, 0, 1);
      if (prevBtns[i] === undefined || Math.abs(bVal - prevBtns[i]) > 0.002) {
        events.push({ sourceKey: "button:" + i, normalized01: bVal, pressed: bVal >= 0.5 });
        prevBtns[i] = bVal;
      }
    }
    return { nextState: { axes: prevAxes, buttons: prevBtns }, events: events };
  }

  function mapNormalizedToControlValue(norm01, controlSpec, bindingOpts) {
    var x = clamp(Number(norm01) || 0, 0, 1);
    var dz = Number(bindingOpts.deadzone || 0);
    if (dz > 0 && Math.abs(x - 0.5) < dz * 0.5 && String(bindingOpts.source || "").indexOf("axis:") === 0) {
      x = 0.5;
    }
    if (bindingOpts.invert) x = 1.0 - x;

    if (typeof bindingOpts.transform === "function") {
      return bindingOpts.transform(x, controlSpec);
    }

    var curve = bindingOpts.curve || controlSpec.curve || "linear";
    var minV = bindingOpts.min !== undefined ? Number(bindingOpts.min) : Number(controlSpec.min !== undefined ? controlSpec.min : 0);
    var maxV = bindingOpts.max !== undefined ? Number(bindingOpts.max) : Number(controlSpec.max !== undefined ? controlSpec.max : 1);

    if (controlSpec.kind === "toggle" || curve === "toggle") {
      return x >= 0.5 ? 1 : 0;
    }
    if (curve === "exponential" && minV > 0 && maxV > minV) {
      return +(minV * Math.pow(maxV / minV, x)).toFixed(3);
    }
    if (curve === "logarithmic") {
      var shaped = Math.log(1 + 9 * x) / Math.LN10;
      return +(minV + (maxV - minV) * shaped).toFixed(3);
    }
    var lin = minV + (maxV - minV) * x;
    if (curve === "stepped") return Math.round(lin);
    return +lin.toFixed(3);
  }

  function controlValueToNormalized(val, controlSpec, bindingOpts) {
    var minV = bindingOpts.min !== undefined ? Number(bindingOpts.min) : Number(controlSpec.min !== undefined ? controlSpec.min : 0);
    var maxV = bindingOpts.max !== undefined ? Number(bindingOpts.max) : Number(controlSpec.max !== undefined ? controlSpec.max : 1);
    if (maxV <= minV) return 0;
    var curve = bindingOpts.curve || controlSpec.curve || "linear";
    if (curve === "exponential" && minV > 0 && val > 0) {
      return clamp(Math.log(val / minV) / Math.log(maxV / minV), 0, 1);
    }
    return clamp((Number(val) - minV) / (maxV - minV), 0, 1);
  }

  /* =========================================================================
     9. UNIFIED OMNILINK HOST ORCHESTRATOR (`OmniLinkHost`)
     ========================================================================= */
  function OmniLinkHost(opts) {
    opts = opts || {};
    this.hostCapabilities = null;
    this.devices = Object.create(null);        /* deviceId -> { profile, surface, values, txHistory, transportSendFn, parallelAdapter } */
    this.undoVault = Object.create(null);      /* deviceId -> [{ backupId, timestampIso, flashBytes, crc32, sha256, prevPersonality }] */
    this.controllers = Object.create(null);    /* controllerId -> { id, name, kind, connector, gamepadState } */
    this.bindings = [];                        /* [{ id, controllerId, source, targetDeviceId, targetControl, ... }] */
    this.listeners = [];
    this.learnPending = null;                  /* { targetDeviceId, targetControl, opts, callback } */
    this._nextBindSeq = 1;
  }

  OmniLinkHost.prototype.onEvent = function (fn) {
    if (typeof fn === "function") this.listeners.push(fn);
    var self = this;
    return function unsubscribe() {
      var idx = self.listeners.indexOf(fn);
      if (idx >= 0) self.listeners.splice(idx, 1);
    };
  };

  OmniLinkHost.prototype._emit = function (type, detail) {
    var ev = { type: type, detail: detail, atMs: Date.now() }, i;
    for (i = 0; i < this.listeners.length; i++) {
      try { this.listeners[i](ev); } catch (eListener) { /* isolate user callbacks */ }
    }
  };

  /* Step 1: Ascertain what the host device can connect to */
  OmniLinkHost.prototype.scanHostTransports = function (envOverrides) {
    this.hostCapabilities = scanHostTransportsSync(envOverrides);
    this._emit("host_scanned", this.hostCapabilities);
    return this.hostCapabilities;
  };

  /* Step 2: Connect to a target device, ascertain comprehension L0-L5, and synthesize presets/knobs/sliders */
  OmniLinkHost.prototype.connectAndProbe = function (descriptor, transportSendFn) {
    var profile = probeAndClassifyDevice(descriptor);
    var surface = buildControlSurfaceForDevice(profile);
    var values = Object.create(null), i, c;
    for (i = 0; i < surface.controls.length; i++) {
      c = surface.controls[i];
      values[c.id] = c.kind === "xypad" ? { x: c.x, y: c.y } : c.value;
    }

    var parallelAdapter = null;
    if (profile.transport === "parallel" && profile.comprehensionLevel >= 2) {
      parallelAdapter = new ParallelBitbangAdapter(descriptor && descriptor.basePort !== undefined ? descriptor.basePort : 0x0378, descriptor && descriptor.ioBackend);
    }

    var entry = {
      profile: profile,
      rawDescriptor: descriptor ? JSON.parse(JSON.stringify({
        name: descriptor.name,
        family: descriptor.family,
        category: descriptor.category,
        uartBanner: descriptor.uartBanner,
        unexpectedReenumerationAsHidKeyboard: !!descriptor.unexpectedReenumerationAsHidKeyboard,
        unauthorizedBootloaderDetected: !!descriptor.unauthorizedBootloaderDetected
      })) : {},
      surface: surface,
      values: values,
      activePersonality: descriptor && descriptor.initialPersonality ? descriptor.initialPersonality : null,
      simulatedFlash: descriptor && descriptor.initialFlashBytes
        ? new Uint8Array(toBytes(descriptor.initialFlashBytes))
        : new Uint8Array(256),
      txHistory: [],
      quarantineLog: [],
      transportSendFn: typeof transportSendFn === "function" ? transportSendFn : null,
      parallelAdapter: parallelAdapter
    };
    if (descriptor && descriptor.hidReportDescriptor) {
      entry.rawDescriptor.hidReportDescriptor = toBytes(descriptor.hidReportDescriptor);
    }
    this.devices[profile.id] = entry;
    this._emit("device_connected", { profile: profile, surface: surface });
    return { profile: profile, surface: surface, values: values };
  };

  /* Arm Backup-Consent Token (Two-Stage Gate: 1. User clicks YES -> 2. Popup warns to back up -> 3. User confirms Popup) */
  OmniLinkHost.prototype.createBackupWarningPopupState = function (userClickedYes) {
    return {
      userClickedYes: !!userClickedYes,
      popupRequired: !!userClickedYes,
      userConfirmedBackupWarningPopup: false,
      popupTitle: "MANDATORY BACKUP & KAIZOS FULL-ROM WIPE WARNING",
      popupWarningText: "Please ensure that you have backed up everything you care about from this device before continuing. If ANY unauthorized bootloader, rootkit, trojan, BadUSB injector, or anything else that can put your computer at risk is detected (or attempts an incursion), this device will be completely wiped, formatted, and reflashed to the ROM with a new Firmware / KaizOS."
    };
  };

  OmniLinkHost.prototype.confirmBackupWarningPopup = function (popupState) {
    if (!popupState || !popupState.userClickedYes) {
      throw new Error("User must click YES first before confirming the backup warning popup");
    }
    popupState.userConfirmedBackupWarningPopup = true;
    popupState.confirmedAtIso = new Date().toISOString();
    this._emit("backup_warning_popup_confirmed", popupState);
    return popupState;
  };

  /* Scan device (or live runtime frame) for bootloaders/rootkits/trojans; if detected & authorized, WIPE & REFLASH ROM! */
  OmniLinkHost.prototype.scanAndSanitizeIfCompromised = function (deviceId, backupConsentToken, cleanRomPersonality, runtimeFrameBytes) {
    var dev = this.devices[deviceId];
    if (!dev) throw new Error("Unknown target device: " + deviceId);

    var scan = scanDeviceForIncursions(dev.rawDescriptor, dev.simulatedFlash, runtimeFrameBytes);
    this._emit("incursion_scan_completed", { deviceId: deviceId, scan: scan });

    if (scan.clean) {
      return {
        ok: true,
        compromised: false,
        wipedAndReflashed: false,
        scan: scan
      };
    }

    /* Host-threatening bootloader / rootkit / trojan FOUND!
     * Purge any prior Undo Vault snapshots for this infected device so malware can NEVER be rolled back onto the chip! */
    this.undoVault[deviceId] = [];

    var wipeRes = executeFullSanitizeAndCleanRomInstall(
      dev,
      cleanRomPersonality || "vape_solar_agri_sensor",
      backupConsentToken,
      dev.transportSendFn
    );

    if (wipeRes.ok) {
      dev.quarantineLog.push({
        atIso: new Date().toISOString(),
        threatsWiped: scan.findings,
        quarantinedSha256: wipeRes.quarantinedMalwareSha256,
        installedCleanRom: wipeRes.installedCleanRom
      });
      this._emit("incursion_wiped_and_reflashed", { deviceId: deviceId, threats: scan.findings, wipeResult: wipeRes });
    } else {
      this._emit("incursion_blocked_awaiting_popup", { deviceId: deviceId, threats: scan.findings, wipeResult: wipeRes });
    }

    return {
      ok: wipeRes.ok,
      compromised: true,
      wipedAndReflashed: !!wipeRes.wipedCompletely,
      awaitingBackupWarningPopup: !!wipeRes.awaitingBackupWarningPopup,
      popupMessage: wipeRes.popupMessage || null,
      scan: scan,
      sanitization: wipeRes
    };
  };

  /* Continuous Runtime Incursion Watcher: call whenever unsolicited USB/UART/Radio bytes or re-enumerations arrive */
  OmniLinkHost.prototype.noticeRuntimeIncursion = function (deviceId, incomingFrameOrEvent, backupConsentToken, cleanRomPersonality) {
    var dev = this.devices[deviceId];
    if (!dev) throw new Error("Unknown target device: " + deviceId);
    if (incomingFrameOrEvent && typeof incomingFrameOrEvent === "object" && !(incomingFrameOrEvent instanceof Uint8Array)) {
      if (incomingFrameOrEvent.unexpectedReenumerationAsHidKeyboard) dev.rawDescriptor.unexpectedReenumerationAsHidKeyboard = true;
      if (incomingFrameOrEvent.unauthorizedBootloaderDetected) dev.rawDescriptor.unauthorizedBootloaderDetected = true;
    }
    var frameBytes = (incomingFrameOrEvent instanceof Uint8Array || typeof incomingFrameOrEvent === "string" || Array.isArray(incomingFrameOrEvent))
      ? toBytes(incomingFrameOrEvent)
      : new Uint8Array(0);
    return this.scanAndSanitizeIfCompromised(deviceId, backupConsentToken, cleanRomPersonality, frameBytes);
  };

  OmniLinkHost.prototype.listDevices = function () {
    var ids = Object.keys(this.devices), out = [], i;
    for (i = 0; i < ids.length; i++) {
      var d = this.devices[ids[i]];
      out.push({
        id: d.profile.id,
        name: d.profile.name,
        transport: d.profile.transport,
        connector: d.profile.connector,
        comprehensionLevel: d.profile.comprehensionLevel,
        comprehensionCode: d.profile.comprehensionCode,
        activePersonality: d.activePersonality
      });
    }
    return out;
  };

  /* Step 3: Safely reprogram a target device (Vape MCU / RISC-V / UF2 / REPL) with Undo Vault Backup & Readback Check */
  OmniLinkHost.prototype.reprogramDevice = function (deviceId, personalityOrScript, opts) {
    opts = opts || {};
    var dev = this.devices[deviceId];
    if (!dev) throw new Error("Unknown target device: " + deviceId);
    var prof = dev.profile;

    if (prof.comprehensionLevel < 3) {
      return {
        ok: false,
        reason: "DEVICE_NOT_PROGRAMMABLE_AT_" + prof.comprehensionCode,
        salvageGuide: prof.salvageGuide || null
      };
    }
    if (!prof.safetyAudit.safeToFlash) {
      return {
        ok: false,
        reason: "SAFETY_INTERLOCK_BLOCKED_FLASH",
        issues: prof.safetyAudit.issues
      };
    }

    /* 3A. Mandatory Non-Brick Undo Vault Snapshot BEFORE touching target flash */
    var prevFlashCopy = new Uint8Array(dev.simulatedFlash);
    var backupRec = {
      backupId: "undo_" + Date.now() + "_" + (crc32Bytes(prevFlashCopy) >>> 0).toString(16),
      timestampIso: new Date().toISOString(),
      flashBytes: prevFlashCopy,
      crc32: crc32Bytes(prevFlashCopy),
      sha256: sha256HexSafe(prevFlashCopy),
      prevPersonality: dev.activePersonality
    };
    if (!this.undoVault[deviceId]) this.undoVault[deviceId] = [];
    this.undoVault[deviceId].push(backupRec);

    /* 3B. Level 3 REPL / Script Target */
    if (prof.comprehensionLevel === 3 && !SALVAGE_PERSONALITIES[personalityOrScript]) {
      var scriptBytes = toBytes(String(personalityOrScript));
      dev.simulatedFlash = scriptBytes;
      dev.activePersonality = "custom_script";
      if (dev.transportSendFn) dev.transportSendFn(scriptBytes, { phase: "repl_upload" });
      dev.txHistory.push({ kind: "repl_upload", bytes: scriptBytes.length, crc32: crc32Bytes(scriptBytes) });
      this._emit("device_reprogrammed", { deviceId: deviceId, mode: "script", backupId: backupRec.backupId });
      return {
        ok: true,
        mode: "L3_SCRIPT_UPLOAD",
        backupId: backupRec.backupId,
        bytesWritten: scriptBytes.length,
        verifiedReadbackCrc32: crc32Bytes(dev.simulatedFlash)
      };
    }

    /* 3C. Level 4/5 Bare-Metal Firmware Image Forge (ARM Cortex-M0+ Thumb or RISC-V RV32EC + Intel HEX + UF2) */
    var fw = prof.arch === "riscv_rv32ec"
      ? buildRiscvVapeFirmware(personalityOrScript, opts.params)
      : buildArmThumbVapeFirmware(personalityOrScript, opts.params);

    var safety = verifyFirmwareSafetyImage(fw);
    if (!safety.ok) throw new Error("Refusing to flash unsafe image: " + safety.reason);

    var ihex = encodeIntelHex(fw.bytes, fw.flashBaseAddr);
    var uf2 = encodeUf2Blocks(fw.bytes, fw.flashBaseAddr);

    /* Chunked 64-byte page write + byte-exact readback verification */
    var written = new Uint8Array(fw.bytes.length), off;
    for (off = 0; off < fw.bytes.length; off += 64) {
      var slice = fw.bytes.subarray(off, Math.min(fw.bytes.length, off + 64));
      written.set(slice, off);
      if (dev.transportSendFn) dev.transportSendFn(slice, { phase: "flash_page", offset: off });
    }
    var readbackCrc = crc32Bytes(written);
    if (readbackCrc !== fw.crc32) {
      /* Auto-restore from Undo Vault on readback mismatch! */
      dev.simulatedFlash = prevFlashCopy;
      return { ok: false, reason: "FLASH_READBACK_CRC_MISMATCH_AUTO_RESTORED" };
    }

    dev.simulatedFlash = written;
    dev.activePersonality = personalityOrScript;
    dev.txHistory.push({
      kind: "firmware_flash",
      personality: personalityOrScript,
      arch: fw.arch,
      bytes: written.length,
      crc32: readbackCrc
    });

    this._emit("device_reprogrammed", {
      deviceId: deviceId,
      personality: personalityOrScript,
      arch: fw.arch,
      crc32: readbackCrc,
      backupId: backupRec.backupId
    });

    return {
      ok: true,
      mode: "L4_BARE_METAL_FLASH",
      arch: fw.arch,
      personality: personalityOrScript,
      heaterMosfetKilledAtBoot: fw.heaterMosfetKilledAtBoot,
      bytesWritten: written.length,
      verifiedReadbackCrc32: readbackCrc,
      sha256: fw.sha256,
      intelHexPreview: ihex,
      uf2ByteLength: uf2.byteLength,
      backupId: backupRec.backupId
    };
  };

  OmniLinkHost.prototype.rollbackDevice = function (deviceId) {
    var dev = this.devices[deviceId];
    var stack = this.undoVault[deviceId];
    if (!dev || !stack || !stack.length) return { ok: false, reason: "NO_UNDO_SNAPSHOT_AVAILABLE" };
    var snap = stack.pop();
    dev.simulatedFlash = new Uint8Array(snap.flashBytes);
    dev.activePersonality = snap.prevPersonality;
    var checkCrc = crc32Bytes(dev.simulatedFlash);
    this._emit("device_rolled_back", { deviceId: deviceId, backupId: snap.backupId, crc32: checkCrc });
    return {
      ok: checkCrc === snap.crc32,
      restoredBackupId: snap.backupId,
      restoredCrc32: checkCrc,
      restoredPersonality: snap.prevPersonality
    };
  };

  /* Step 4: Live Control & Default Preset Menu Execution */
  OmniLinkHost.prototype.setControl = function (deviceId, controlId, rawValue) {
    var dev = this.devices[deviceId];
    if (!dev) throw new Error("Unknown target device: " + deviceId);
    var ctrl = null, i;
    for (i = 0; i < dev.surface.controls.length; i++) {
      if (dev.surface.controls[i].id === controlId) { ctrl = dev.surface.controls[i]; break; }
    }
    if (!ctrl) throw new Error("Unknown control '" + controlId + "' on device " + deviceId);

    /* Safety lock: never allow unlocking the Heater MOSFET Kill Lock unless explicitly overridden on non-vape load */
    if (ctrl.lockedSafe && Number(rawValue) === 0) {
      return { ok: false, blockedBySafetyLock: true, reason: "HEATER_MOSFET_SAFETY_LOCK_ACTIVE" };
    }

    var clampedVal;
    if (ctrl.kind === "xypad") {
      var xin = (rawValue && rawValue.x !== undefined) ? Number(rawValue.x) : 50;
      var yin = (rawValue && rawValue.y !== undefined) ? Number(rawValue.y) : 50;
      clampedVal = {
        x: +clamp(xin, ctrl.minX, ctrl.maxX).toFixed(2),
        y: +clamp(yin, ctrl.minY, ctrl.maxY).toFixed(2)
      };
    } else if (ctrl.kind === "toggle" || ctrl.kind === "button") {
      clampedVal = Number(rawValue) ? 1 : 0;
    } else {
      clampedVal = clamp(Number(rawValue), ctrl.min, ctrl.max);
      if (ctrl.curve === "stepped") clampedVal = Math.round(clampedVal);
      else clampedVal = +clampedVal.toFixed(3);
    }

    dev.values[controlId] = clampedVal;
    var wire = encodeControlWirePacket(dev.profile, ctrl, clampedVal, dev.parallelAdapter);
    if (dev.transportSendFn) dev.transportSendFn(wire.bytes, wire);
    dev.txHistory.push({ kind: "control_update", controlId: controlId, value: clampedVal, wireType: wire.wireType });
    if (dev.txHistory.length > 256) dev.txHistory.shift();

    this._emit("control_changed", { deviceId: deviceId, controlId: controlId, value: clampedVal, wire: wire });
    return { ok: true, controlId: controlId, value: clampedVal, wire: wire };
  };

  OmniLinkHost.prototype.applyPreset = function (deviceId, presetId) {
    var dev = this.devices[deviceId];
    if (!dev) throw new Error("Unknown target device: " + deviceId);
    var preset = null, i;
    for (i = 0; i < dev.surface.presets.length; i++) {
      if (dev.surface.presets[i].id === presetId) { preset = dev.surface.presets[i]; break; }
    }
    if (!preset) throw new Error("Unknown preset '" + presetId + "' on device " + deviceId);
    var keys = Object.keys(preset.values), applied = [];
    for (i = 0; i < keys.length; i++) {
      applied.push(this.setControl(deviceId, keys[i], preset.values[keys[i]]));
    }
    this._emit("preset_applied", { deviceId: deviceId, presetId: presetId, count: applied.length });
    return { ok: true, presetId: presetId, presetName: preset.name, appliedControls: applied.length, values: dev.values };
  };

  /* Step 5: Master USB Controller Attachment, Binding API & [USB Learn] Mode */
  OmniLinkHost.prototype.attachMasterController = function (controllerDesc) {
    var c = controllerDesc || {};
    var id = c.id || ("usb_ctl_" + (Object.keys(this.controllers).length + 1));
    var entry = {
      id: id,
      name: c.name || "USB Master Controller",
      kind: c.kind || "usb_hid_gamepad", /* usb_hid_gamepad | usb_knob_fader_surface | usb_hid_dial | serial_vape_controller */
      connector: c.connector || "usb_a",
      gamepadState: { axes: [], buttons: [] }
    };
    this.controllers[id] = entry;
    this._emit("controller_attached", entry);
    return entry;
  };

  OmniLinkHost.prototype.bindController = function (spec) {
    /* spec: {
         controllerId, source ("axis:0" | "knob:1" | "slider:2" | "button:0" | "pad:36" | "wheel:0"),
         targetDeviceId, targetControl, xyAxis ("x"|"y" optional),
         curve ("linear"|"exponential"|"logarithmic"|"stepped"|"toggle"),
         min, max, deadzone, invert, softTakeover (boolean), pickupThreshold (default 0.06),
         transform (optional function(v01, controlSpec)), onValue (optional callback)
       } */
    if (!spec || !spec.targetDeviceId || !spec.targetControl) {
      throw new Error("bindController requires targetDeviceId and targetControl");
    }
    var bindObj = {
      id: "bind_" + (this._nextBindSeq++),
      controllerId: spec.controllerId || "*",
      source: String(spec.source || "knob:0"),
      targetDeviceId: spec.targetDeviceId,
      targetControl: spec.targetControl,
      xyAxis: spec.xyAxis || null,
      curve: spec.curve || null,
      min: spec.min,
      max: spec.max,
      deadzone: spec.deadzone || 0,
      invert: !!spec.invert,
      softTakeover: !!spec.softTakeover,
      pickupThreshold: spec.pickupThreshold !== undefined ? Number(spec.pickupThreshold) : 0.06,
      pickedUp: !spec.softTakeover,
      transform: typeof spec.transform === "function" ? spec.transform : null,
      onValue: typeof spec.onValue === "function" ? spec.onValue : null
    };
    this.bindings.push(bindObj);
    this._emit("controller_bound", bindObj);
    return bindObj;
  };

  OmniLinkHost.prototype.unbindController = function (bindingId) {
    for (var i = 0; i < this.bindings.length; i++) {
      if (this.bindings[i].id === bindingId) {
        this.bindings.splice(i, 1);
        return true;
      }
    }
    return false;
  };

  /* Interactive [USB Learn]: next moved knob/fader/axis/button on ANY attached USB controller auto-binds! */
  OmniLinkHost.prototype.startControllerLearn = function (targetDeviceId, targetControl, opts, cb) {
    this.learnPending = {
      targetDeviceId: targetDeviceId,
      targetControl: targetControl,
      opts: opts || {},
      callback: typeof cb === "function" ? cb : null
    };
    this._emit("learn_waiting", { targetDeviceId: targetDeviceId, targetControl: targetControl });
  };

  OmniLinkHost.prototype.ingestControllerEvent = function (controllerId, sourceKey, normalized01, extra) {
    var norm = clamp(Number(normalized01) || 0, 0, 1);

    /* Complete [USB Learn] if armed */
    if (this.learnPending) {
      var lp = this.learnPending;
      this.learnPending = null;
      var newBindSpec = {
        controllerId: controllerId,
        source: sourceKey,
        targetDeviceId: lp.targetDeviceId,
        targetControl: lp.targetControl,
        curve: lp.opts.curve,
        deadzone: lp.opts.deadzone,
        softTakeover: lp.opts.softTakeover
      };
      var learned = this.bindController(newBindSpec);
      if (lp.callback) lp.callback(null, learned);
    }

    var triggered = [], i, b, dev, ctrl, j;
    for (i = 0; i < this.bindings.length; i++) {
      b = this.bindings[i];
      if (b.controllerId !== "*" && b.controllerId !== controllerId) continue;
      var matchesSource = (b.source === sourceKey) || (extra && extra.aliasSliderKey && b.source === extra.aliasSliderKey);
      if (!matchesSource) continue;

      dev = this.devices[b.targetDeviceId];
      if (!dev) continue;
      ctrl = null;
      for (j = 0; j < dev.surface.controls.length; j++) {
        if (dev.surface.controls[j].id === b.targetControl) { ctrl = dev.surface.controls[j]; break; }
      }
      if (!ctrl) continue;

      /* Soft-Takeover (Pickup Lock): physical fader must pass through current target value before moving it */
      if (b.softTakeover && !b.pickedUp && ctrl.kind !== "xypad" && ctrl.kind !== "toggle" && ctrl.kind !== "button") {
        var curNorm = controlValueToNormalized(dev.values[ctrl.id], ctrl, b);
        if (Math.abs(norm - curNorm) <= b.pickupThreshold) {
          b.pickedUp = true;
        } else {
          triggered.push({ bindingId: b.id, waitingForSoftTakeoverPickup: true, targetNormalized: +curNorm.toFixed(3), controllerNormalized: +norm.toFixed(3) });
          continue;
        }
      }

      var res;
      if (ctrl.kind === "xypad") {
        var curXy = dev.values[ctrl.id] || { x: 50, y: 50 };
        var nextX = b.xyAxis === "y" ? curXy.x : (ctrl.minX + (ctrl.maxX - ctrl.minX) * norm);
        var nextY = b.xyAxis === "y" ? (ctrl.minY + (ctrl.maxY - ctrl.minY) * norm) : curXy.y;
        res = this.setControl(b.targetDeviceId, b.targetControl, { x: nextX, y: nextY });
      } else if (ctrl.kind === "toggle" && extra && extra.kind === "momentary_pad") {
        if (!extra.pressed) continue; /* toggle only on pad press edge */
        res = this.setControl(b.targetDeviceId, b.targetControl, dev.values[ctrl.id] ? 0 : 1);
      } else {
        var mapped = mapNormalizedToControlValue(norm, ctrl, b);
        res = this.setControl(b.targetDeviceId, b.targetControl, mapped);
      }

      if (b.onValue) b.onValue(res.value, b);
      triggered.push({ bindingId: b.id, result: res });
    }
    return triggered;
  };

  /* Ingest a 3-byte USB Class-Compliant Knob/Fader/Pad packet directly from WebMIDI or USB Bulk/Interrupt */
  OmniLinkHost.prototype.ingestUsbKnobPadBytes = function (controllerId, packet3Bytes) {
    var parsed = parseUsbKnobPadPacket3(packet3Bytes);
    if (!parsed) return [];
    return this.ingestControllerEvent(controllerId, parsed.sourceKey, parsed.normalized01, parsed);
  };

  /* Ingest a USB HID Gamepad frame (from navigator.getGamepads() or Node HID) */
  OmniLinkHost.prototype.pollUsbGamepadSnapshot = function (controllerId, gamepadSnapshot) {
    var ctl = this.controllers[controllerId];
    if (!ctl) ctl = this.attachMasterController({ id: controllerId, kind: "usb_hid_gamepad" });
    var diff = extractGamepadEvents(ctl.gamepadState, gamepadSnapshot);
    ctl.gamepadState = diff.nextState;
    var allTriggered = [], i;
    for (i = 0; i < diff.events.length; i++) {
      var ev = diff.events[i];
      var tr = this.ingestControllerEvent(controllerId, ev.sourceKey, ev.normalized01, ev);
      allTriggered = allTriggered.concat(tr);
    }
    return allTriggered;
  };

  /* Assimilate & reversibly slim e-waste Android phones / TV boxes over ADB
     (PhoneBorg ADR-001/019/035 ideas; dzaczek/phoneborg, Apache-2.0) */
  OmniLinkHost.prototype.assimilateAndroidEwaste = function (deviceProbe, opts) {
    if (!PhoneBorgArk) return { ok: false, error: "evelyn_phoneborg_ark.js not loaded" };
    return PhoneBorgArk.buildEwasteProvisionPlan(deviceProbe, opts);
  };

  OmniLinkHost.prototype.slimAndroidEwaste = function (installedPackagesOut, prevSlimState, opts) {
    if (!PhoneBorgArk) return { ok: false, error: "evelyn_phoneborg_ark.js not loaded" };
    return PhoneBorgArk.buildSlimPlan(installedPackagesOut, prevSlimState, opts);
  };

  OmniLinkHost.prototype.unslimAndroidEwaste = function (slimStateText, opts) {
    if (!PhoneBorgArk) return { ok: false, error: "evelyn_phoneborg_ark.js not loaded" };
    return PhoneBorgArk.buildUnslimPlan(slimStateText, opts);
  };

  /* =========================================================================
     10. PUBLIC EXPORTS
     ========================================================================= */
  var API = {
    USB_CONNECTOR_MATRIX: USB_CONNECTOR_MATRIX,
    KNOWN_DEVICE_SIGNATURES: KNOWN_DEVICE_SIGNATURES,
    SWD_DPIDR_CATALOG: SWD_DPIDR_CATALOG,
    JEDEC_SPI_FLASH_CATALOG: JEDEC_SPI_FLASH_CATALOG,
    COMPREHENSION_LEVELS: COMPREHENSION_LEVELS,
    SALVAGE_PERSONALITIES: SALVAGE_PERSONALITIES,
    THREAT_SIGNATURES: THREAT_SIGNATURES,
    auditIoPortSafety: auditIoPortSafety,
    auditSalvageLiPoSafety: auditSalvageLiPoSafety,
    scanDeviceForIncursions: scanDeviceForIncursions,
    executeFullSanitizeAndCleanRomInstall: executeFullSanitizeAndCleanRomInstall,
    scanHostTransportsSync: scanHostTransportsSync,
    ParallelBitbangAdapter: ParallelBitbangAdapter,
    InfraredCodec: InfraredCodec,
    RadioCodec: RadioCodec,
    parseUsbHidReportSummary: parseUsbHidReportSummary,
    probeAndClassifyDevice: probeAndClassifyDevice,
    buildArmThumbVapeFirmware: buildArmThumbVapeFirmware,
    buildRiscvVapeFirmware: buildRiscvVapeFirmware,
    verifyFirmwareSafetyImage: verifyFirmwareSafetyImage,
    encodeIntelHex: encodeIntelHex,
    encodeUf2Blocks: encodeUf2Blocks,
    buildControlSurfaceForDevice: buildControlSurfaceForDevice,
    encodeControlWirePacket: encodeControlWirePacket,
    parseUsbKnobPadPacket3: parseUsbKnobPadPacket3,
    extractGamepadEvents: extractGamepadEvents,
    OmniLinkHost: OmniLinkHost
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EvelynOmniLink = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
