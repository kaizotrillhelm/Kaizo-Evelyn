/* js/test/test_omnilink_bridge.js
 * Exhaustive unit & integration verification for EvelynOmniLink:
 *   1. Host Transport Discovery (All USB connectors, Serial, Parallel Brick-Guard, Infrared, Radio)
 *   2. Epistemic Device Comprehension Ladder (L0 Charge-Only Vape -> L5 Sovereign Evelyn Peer)
 *   3. Safe Non-Brick Vape & MCU Reprogrammer (ARM Thumb Cortex-M0+ & RISC-V RV32EC Heater-Kill Prologue,
 *      Intel HEX, UF2, LiPo/Coil Interlock, Mandatory Undo Vault Snapshot & 1-Click Rollback)
 *   4. Physical Codecs (IEEE-1284 Parallel SPI/SWD Bitbang, NEC + 38kHz Stereo Audio-Jack IR Round-Trip,
 *      433MHz ISM OOK + KISS TNC + Rate-1/2 K=5 Soft-Viterbi FEC AFSK Radio Round-Trip)
 *   5. Auto-Synthesized Knobs, Sliders, Toggles, XY Pads & Default Presets + Wire-Frame Encoding
 *   6. Master USB Controller Patchbay & Code API (USB Knob/Fader 0xB0/0x90/0xE0, USB HID Gamepad Axes/Buttons,
 *      Exponential/Stepped Curves, Soft-Takeover Pickup Lock, [USB Learn] Auto-Bind, Cross-Bus Bridging)
 *   7. Trinity Hub Integration & Zero Commercial Brand Leak Gate */
"use strict";

var fs = require("fs");
var path = require("path");
var Omni = require("../evelyn_omnilink_bridge.js");
var HubMod = require("../evelyn_trinity_hub.js");
var Song = require("../evelyn_kaizo_songwriter.js");

var passed = 0;
var failed = 0;

function check(cond, msg) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error("  FAIL:", msg);
  }
}

console.log("=== Evelyn Sovereign OmniLink Universal Hardware & Vape Salvage Suite ===");

/* 1. Host Transport Discovery & Brick-Guard Safety */
(function testHostDiscoveryAndBrickGuard() {
  var host = new Omni.OmniLinkHost();
  var caps = host.scanHostTransports({ skipOsProbe: true });
  check(caps && caps.transports && caps.transports.usb.available, "Host USB transport available in Node");
  check(caps.transports.usb.connectorsSupported.indexOf("usb_c") >= 0 &&
        caps.transports.usb.connectorsSupported.indexOf("mini_usb") >= 0 &&
        caps.transports.usb.connectorsSupported.indexOf("micro_usb") >= 0, "Supports USB-A, USB-B, Mini-USB, Micro-USB OTG, and USB-C");
  check(caps.transports.serial.available, "Host Serial transport available");
  check(caps.transports.infrared.available && caps.transports.infrared.audioJackDualLedBlasterAvailable, "Host 38kHz Audio-Jack Infrared available");
  check(caps.transports.radio.available && caps.transports.radio.acousticOrAuxWalkieTalkieAfskFec, "Host Viterbi-FEC AFSK Radio available");

  /* Hardware Brick-Prevention Port Guard */
  check(Omni.auditIoPortSafety(0x0378).safe === true, "Standard LPT1 0x378 is permitted");
  check(Omni.auditIoPortSafety(0x03F8).safe === true, "Standard COM1 0x3F8 is permitted");
  check(Omni.auditIoPortSafety(0x002E).safe === false, "SuperIO flash port 0x2E is blocked");
  check(Omni.auditIoPortSafety(0x0064).safe === false, "Laptop EC port 0x64 is blocked");
  check(Omni.auditIoPortSafety(0x0070).safe === false, "CMOS NVRAM port 0x70 is blocked");
  check(Omni.auditIoPortSafety(0x0CF8).safe === false, "Raw PCI config port 0xCF8 is blocked");

  var threwUnsafeLpt = false;
  try { new Omni.ParallelBitbangAdapter(0x002E); } catch (_e) { threwUnsafeLpt = true; }
  check(threwUnsafeLpt, "ParallelBitbangAdapter refuses forbidden port 0x2E");
})();

/* 2. Epistemic Device Comprehension Ladder (L0 -> L5) */
(function testComprehensionLadder() {
  /* L0: Charge-only disposable vape */
  var l0 = Omni.probeAndClassifyDevice({
    name: "Trash-Bin Charge-Only Vape",
    transport: "usb",
    connector: "usb_c",
    usbDataLinesActive: false,
    cellVolts: 3.80,
    coilConnected: true
  });
  check(l0.comprehensionLevel === 0 && l0.comprehensionCode === "L0_POWER_OR_CHARGE_ONLY", "Charge-only vape classified at L0");
  check(l0.salvageGuide && l0.salvageGuide.nonDestructiveBridge.length === 3, "L0 provides 2-pad SWD salvage wiring guide");
  check(l0.safetyAudit.safeToFlash === false, "Attached heater coil triggers safety interlock");

  /* L1: Read-only USB HID Gamepad/Sensor */
  var hidDesc = new Uint8Array([0x05, 0x01, 0x09, 0x04, 0x75, 0x08, 0x95, 0x04, 0x81, 0x02]); /* UsagePage GenericDesktop, Usage Joystick, 4x8-bit Input */
  var l1 = Omni.probeAndClassifyDevice({ transport: "usb", connector: "usb_a", hidReportDescriptor: hidDesc });
  check(l1.comprehensionLevel === 1 && l1.hidSummary.inputFields.length === 1, "USB HID input-only device classified at L1 with parsed HID fields");

  /* L2: G-Code CNC / 38kHz IR / Radio */
  var l2Cnc = Omni.probeAndClassifyDevice({ transport: "serial", connector: "mini_usb", uartBanner: "FIRMWARE_NAME:Grbl 1.1" });
  var l2Ir = Omni.probeAndClassifyDevice({ transport: "infrared", connector: "audio_ir_38khz" });
  check(l2Cnc.comprehensionLevel === 2 && l2Ir.comprehensionLevel === 2, "G-code motion & 38kHz IR targets classified at L2");

  /* L3: MicroPython Scriptable MCU */
  var l3 = Omni.probeAndClassifyDevice({ transport: "serial", connector: "micro_usb", uartBanner: "MicroPython v1.23 on RP2040" });
  check(l3.comprehensionLevel === 3 && l3.canRunScripts === true, "MicroPython REPL target classified at L3");

  /* L4: Smart Screen Vape (Puya PY32 Cortex-M0+ + 8MB W25Q64 Flash) */
  var l4 = Omni.probeAndClassifyDevice({
    transport: "serial",
    connector: "usb_c",
    swdDpidr: "0x0bc11477",
    jedecFlashId: "ef4017",
    cellVolts: 3.88,
    coilConnected: false
  });
  check(l4.comprehensionLevel === 4 && l4.canReflashFirmware === true, "Puya PY32 Vape w/ disconnected coil classified at L4 Reflashable");
  check(l4.externalSpiFlash && l4.externalSpiFlash.ternaryWeightCapacity === 41943040, "Detects 8MB W25Q64 vape animation flash = 41.9M ternary weights");

  /* L5: Sovereign Evelyn Peer */
  var l5 = Omni.probeAndClassifyDevice({ transport: "serial", connector: "db9_rs232", uartBanner: "EVELYN_PEER_V1 KAIZOS_TETHER READY" });
  check(l5.comprehensionLevel === 5 && l5.canJoinEvelynCluster === true, "Evelyn/KaizOS peer classified at L5 cluster node");
})();

/* 3. Safe Non-Brick Vape Reprogrammer (ARM Thumb + RISC-V + Heater-Kill + Undo Rollback) */
(function testSafeVapeReprogrammingAndRollback() {
  var host = new Omni.OmniLinkHost();
  var txPackets = [];
  var vapeArm = host.connectAndProbe({
    id: "vape_arm_01",
    transport: "serial",
    connector: "usb_c",
    swdDpidr: "0x0bc11477",
    jedecFlashId: "ef4015",
    initialFlashBytes: new Uint8Array(256).fill(0xAA),
    cellVolts: 3.90,
    coilConnected: false
  }, function (bytes, meta) { txPackets.push({ len: bytes.length, meta: meta }); });

  var origCrc = Omni.buildArmThumbVapeFirmware("vape_solar_agri_sensor").crc32;
  check(typeof origCrc === "number", "ARM Thumb vape firmware CRC32 computed");

  var flashRes = host.reprogramDevice(vapeArm.profile.id, "vape_wutaeb_pocket_synth");
  check(flashRes.ok === true && flashRes.arch === "arm_thumb_cm0p", "ARM Cortex-M0+ vape reflashed cleanly");
  check(flashRes.heaterMosfetKilledAtBoot === true, "Heater-MOSFET Hard-Kill prologue verified before flashing");
  check(flashRes.intelHexPreview.indexOf(":020000040800F2") === 0 && flashRes.intelHexPreview.indexOf(":00000001FF") > 0, "Valid Intel HEX @ 0x08000000 emitted");
  check(flashRes.uf2ByteLength === 512, "Valid 512-byte UF2 block emitted");
  check(txPackets.length >= 4, "Chunked flash pages transmitted over transport callback");

  /* Corrupting heater-kill opcode must be rejected by verifyFirmwareSafetyImage */
  var tampered = Omni.buildArmThumbVapeFirmware("vape_solar_agri_sensor");
  tampered.bytes[0x46] = 0xFF; /* break GPIOA_MODER=0 store */
  check(Omni.verifyFirmwareSafetyImage(tampered).ok === false, "Safety verifier rejects firmware missing Heater-Kill opcode");

  /* Test RISC-V WCH CH32V003 Smart Vape Reflashing */
  var vapeRv = host.connectAndProbe({
    id: "vape_rv_01",
    transport: "usb",
    connector: "usb_c",
    vidPid: "4348:55e0",
    cellVolts: 3.85,
    coilConnected: false
  });
  var rvRes = host.reprogramDevice(vapeRv.profile.id, "vape_4reg_ternary_reflex");
  check(rvRes.ok === true && rvRes.arch === "riscv_rv32ec", "RISC-V RV32EC WCH CH32V vape reflashed cleanly");

  /* Test 1-Click Undo Vault Rollback */
  var roll = host.rollbackDevice(vapeArm.profile.id);
  check(roll.ok === true && host.devices[vapeArm.profile.id].simulatedFlash[0] === 0xAA, "Undo Vault restores exact pre-flash bytes & verifies CRC32");

  /* Test LiPo Low-Voltage & Coil-Attached Interlock Block */
  var unsafeVape = host.connectAndProbe({
    id: "vape_unsafe",
    transport: "usb",
    vidPid: "4348:55e0",
    cellVolts: 2.50, /* Copper shunt hazard! */
    coilConnected: true
  });
  var blockedRes = host.reprogramDevice(unsafeVape.profile.id, "vape_solar_agri_sensor");
  check(blockedRes.ok === false && blockedRes.reason === "SAFETY_INTERLOCK_BLOCKED_FLASH", "Refuses to flash vape with 2.5V cell or attached coil");
})();

/* 4. Physical Layer Codecs: Parallel SPI/SWD, 38kHz Stereo Audio-Jack IR, & Radio Viterbi-FEC / OOK / KISS */
(function testPhysicalCodecsRoundTrip() {
  /* 4A. IEEE-1284 Parallel Port SPI & SWD Bit-Banging */
  var misoBits = [1, 1, 1, 0, 1, 1, 1, 1]; /* 0xEF Winbond/25Qxx JEDEC Mfg Byte */
  var bitCursor = 0;
  var lpt = new Omni.ParallelBitbangAdapter(0x0378, {
    outb: function (port, val, selfRef) { selfRef.txLog.push(val); },
    inb: function () {
      var bit = misoBits[(bitCursor++) % misoBits.length];
      return bit ? 0x40 : 0x00; /* Pin 10 ACK = bit 6 */
    }
  });
  var spiRx = lpt.spiTransferBytes([0x9F]);
  check(spiRx[0] === 0xEF && lpt.txLog.length >= 18, "Parallel Port bit-bangs SPI JEDEC 0x9F and reads MISO on ACK pin 10");
  var swdRes = lpt.swdReadDpIdr();
  check(typeof swdRes.dpidrHex === "string" && swdRes.dpidrHex.indexOf("0x") === 0, "Parallel Port executes ARM SWD 50-clock reset + 0xE79E switch + 0xA5 DPIDR read");

  /* 4B. Infrared NEC 32-Bit + Stereo Audio-Jack 19kHz->38kHz Dual-LED Waveform Round-Trip */
  var necPulses = Omni.InfraredCodec.encodeNecPulsesUs(0x12, 0x34);
  var necDec = Omni.InfraredCodec.decodeNecPulsesUs(necPulses);
  check(necDec && necDec.address === 0x12 && necDec.command === 0x34, "NEC 32-bit IR encode/decode round-trip exact");

  var stereoIr = Omni.InfraredCodec.pulsesToStereoAudioBlasterPcm(necPulses, 48000);
  check(stereoIr.effectiveIrCarrierHz === 38000 && stereoIr.left.length > 1000, "Generates 48kHz stereo anti-phase 38kHz LED waveform");
  var demodPulses = Omni.InfraredCodec.demodulateStereoAudioBlasterPcm(stereoIr.left, stereoIr.right, 48000);
  var demodNec = Omni.InfraredCodec.decodeNecPulsesUs(demodPulses);
  check(demodNec && demodNec.address === 0x12 && demodNec.command === 0x34, "Stereo Audio-Jack IR PCM demodulates back to exact NEC address & command");

  var evIrPulses = Omni.InfraredCodec.encodeEvelynIrPacketUs("VAPE_SYNC:42");
  var evIrOut = Omni.InfraredCodec.decodeEvelynIrPacketUs(evIrPulses);
  check(evIrOut && Buffer.from(evIrOut).toString("utf8") === "VAPE_SYNC:42", "Evelyn CRC16 custom IR packet round-trip exact");

  /* 4C. Radio: 433MHz OOK + KISS TNC Escaping + Walkie-Talkie Soft-Viterbi FEC AFSK */
  var ookPulses = Omni.RadioCodec.encodeIsmOokPulsesUs("SOLAR:3.92V", 350);
  var ookRx = Omni.RadioCodec.decodeIsmOokPulsesUs(ookPulses);
  check(ookRx && Buffer.from(ookRx).toString("utf8") === "SOLAR:3.92V", "433/868/915 MHz ISM OOK CRC16 packet round-trip exact");

  var kissPayload = new Uint8Array([0x01, 0xC0, 0xDB, 0x42]); /* includes FEND and FESC special bytes! */
  var kissFrame = Omni.RadioCodec.encodeKissFrame(kissPayload, 2);
  var kissRx = Omni.RadioCodec.decodeKissFrame(kissFrame);
  check(kissRx && kissRx.portIndex === 2 && kissRx.payload.length === 4 && kissRx.payload[1] === 0xC0 && kissRx.payload[2] === 0xDB, "LoRa/Amateur KISS TNC byte-stuffing round-trip exact");

  var afskPcm = Omni.RadioCodec.modulateWalkieTalkieFecPcm("MESH_KNOB:88", 24000, 300);
  var afskRx = Omni.RadioCodec.demodulateWalkieTalkieFecPcm(afskPcm, 24000, 300);
  check(afskRx && Buffer.from(afskRx).toString("utf8") === "MESH_KNOB:88", "Rate-1/2 K=5 Soft-Viterbi FEC AFSK Radio audio round-trip exact");
})();

/* 5. Auto-Synthesized Presets/Knobs/Sliders/XY + Master USB Controller Patchbay API */
(function testPresetsSurfaceAndMasterUsbPatchbay() {
  var host = new Omni.OmniLinkHost();
  var vape = host.connectAndProbe({
    id: "vape_synth",
    transport: "serial",
    connector: "usb_c",
    swdDpidr: "0x0bc11477",
    cellVolts: 3.95
  });
  check(vape.surface.presets.length >= 5 && vape.surface.controls.length >= 7, "Synthesizes 5 default presets + knobs/sliders/XY/toggles for vape");

  /* Apply preset */
  var pr = host.applyPreset("vape_synth", "wutaeb_harmonic_beacon");
  check(pr.ok && host.devices.vape_synth.values.tone_or_pace_hz === 330, "Preset menu updates all target controls");

  /* Heater MOSFET Safety Lock cannot be turned off */
  var lockAttempt = host.setControl("vape_synth", "coil_kill_lock", 0);
  check(lockAttempt.ok === false && lockAttempt.blockedBySafetyLock === true, "Safety lock blocks turning off Heater MOSFET Kill Lock");

  /* Attach a USB Knob/Fader Surface AND a USB HID Gamepad to the Master Device */
  host.attachMasterController({ id: "usb_surface_1", kind: "usb_knob_fader_surface", connector: "usb_a" });
  host.attachMasterController({ id: "usb_pad_1", kind: "usb_hid_gamepad", connector: "usb_c" });

  /* Bind USB Knob #7 (exponential curve) -> Vape Relic Synth Frequency (40..1760 Hz) */
  host.bindController({
    controllerId: "usb_surface_1",
    source: "knob:7",
    targetDeviceId: "vape_synth",
    targetControl: "tone_or_pace_hz",
    curve: "exponential"
  });
  host.ingestUsbKnobPadBytes("usb_surface_1", [0xB0, 7, 127]); /* max CC 127 -> 1760 Hz */
  check(Math.abs(host.devices.vape_synth.values.tone_or_pace_hz - 1760) < 0.01, "USB Knob 0xB0 packet drives exponential frequency to 1760 Hz");

  /* Test Soft-Takeover (Pickup Lock) on USB Slider #2 -> SPI Screen Brightness (currently 70% from preset) */
  host.bindController({
    controllerId: "usb_surface_1",
    source: "slider:2",
    targetDeviceId: "vape_synth",
    targetControl: "lcd_brightness",
    softTakeover: true,
    pickupThreshold: 0.06
  });
  /* Physical slider starts down at 10% (CC=12) while target is at 70% -> MUST NOT JUMP! */
  var jumpTry = host.ingestUsbKnobPadBytes("usb_surface_1", [0xB0, 2, 12]);
  check(jumpTry[0].waitingForSoftTakeoverPickup === true && host.devices.vape_synth.values.lcd_brightness === 70, "Soft-Takeover prevents sudden fader jump before pickup point");
  /* Move slider across 70% (CC=88 -> ~0.69) -> picks up lock, then smoothly moves to 90% (CC=114)! */
  host.ingestUsbKnobPadBytes("usb_surface_1", [0xB0, 2, 88]);
  host.ingestUsbKnobPadBytes("usb_surface_1", [0xB0, 2, 114]);
  check(host.devices.vape_synth.values.lcd_brightness > 85, "Soft-Takeover unlocks smoothly once physical fader crosses target value");

  /* Test [USB Learn] Mode + USB HID Gamepad Stick -> Parallel Port / IR Cross-Bus Patching! */
  var irTarget = host.connectAndProbe({ id: "ir_lamp", transport: "infrared", connector: "audio_ir_38khz" });
  var learnedBinding = null;
  host.startControllerLearn(irTarget.profile.id, "nec_command", { curve: "stepped" }, function (_err, b) { learnedBinding = b; });
  host.pollUsbGamepadSnapshot("usb_pad_1", { axes: [1.0, -0.5], buttons: [{ pressed: false, value: 0 }] });
  check(learnedBinding && learnedBinding.source === "axis:0" && host.devices.ir_lamp.values.nec_command === 255, "[USB Learn] auto-binds USB Gamepad stick axis:0 directly to 38kHz Infrared command!");
})();

/* 6. Trinity Hub Deterministic Integration & Zero Commercial Brand Leak Check */
(function testTrinityHubAndCanonGate() {
  var Hub = HubMod.EvelynTrinityHub || HubMod;
  var hub = new Hub({ defaultPersona: "evelyn", enableMetal: false });
  var cbRes = null;
  hub.ask("Probe and reprogram salvaged screen vape", {
    omnilinkTarget: { id: "hub_vape", transport: "serial", connector: "usb_c", swdDpidr: "0x0bc11477", cellVolts: 3.84 },
    omnilinkReprogram: "vape_medical_drip_metronome"
  }, function (_err, res) { cbRes = res; });
  check(cbRes && cbRes.verified === true && cbRes.data && cbRes.data.reprogram && cbRes.data.reprogram.ok === true, "EvelynTrinityHub deterministic OmniLink vape reprogrammer succeeds");

  var srcJs = fs.readFileSync(path.join(__dirname, "..", "evelyn_omnilink_bridge.js"), "utf8");
  var srcHtml = fs.readFileSync(path.join(__dirname, "..", "omnilink_studio.html"), "utf8");
  var bannedRe = Song.EXTENDED_BANNED_AUDIO_BRANDS;
  check(!bannedRe.test(srcJs) && !bannedRe.test(srcHtml), "Zero real-world commercial audio/synth brand names in OmniLink JS & HTML");
  check(srcHtml.indexOf('id="backupWarningModal"') >= 0 && srcHtml.indexOf('id="btnSentinelYes"') >= 0, "OmniLink Studio HTML includes YES button and post-YES Backup Warning Popup Modal");
})();

/* 7. Incursion Sentinel: Bootloader / Rootkit / Trojan / BadUSB Detection, Post-YES Backup Popup Gate, & Full-ROM Wipe */
(function testIncursionSentinelAndFullRomWipe() {
  var host = new Omni.OmniLinkHost();
  var wipePhases = [];

  /* Build a heavily compromised device image:
   *  - ARM Reset_Handler hooked into SRAM rootkit trampoline (0x20000101)
   *  - Hidden PE "MZ\x90\x00" dropper at offset 0x80
   *  - Hidden USB HID Keyboard masquerade (UsagePage 0x01, Usage 0x06) on a "Vape"
   *  - BadUSB PowerShell payload string */
  var infectedFlash = new Uint8Array(512);
  var dv = new DataView(infectedFlash.buffer);
  dv.setUint32(0x00, 0x20000C00, true);
  dv.setUint32(0x04, 0x20000101, true); /* SRAM bootkit trampoline! */
  infectedFlash[0x80] = 0x4D; infectedFlash[0x81] = 0x5A; infectedFlash[0x82] = 0x90; infectedFlash[0x83] = 0x00; /* MZ PE header */
  var badStr = "BOOTKIT_HOOK GUI+R powershell -enc SQBuAHYAbwBrAGUA";
  for (var i = 0; i < badStr.length; i++) infectedFlash[0xA0 + i] = badStr.charCodeAt(i);

  var compromised = host.connectAndProbe({
    id: "compromised_vape_01",
    name: "Found Parking-Lot Smart Vape",
    family: "smart_screen_vape",
    transport: "usb",
    connector: "usb_c",
    swdDpidr: "0x0bc11477",
    jedecFlashId: "ef4017",
    hidReportDescriptor: new Uint8Array([0x05, 0x01, 0x09, 0x06, 0x75, 0x08, 0x95, 0x08, 0x81, 0x02]),
    initialFlashBytes: infectedFlash,
    cellVolts: 3.87,
    coilConnected: false
  }, function (_bytes, meta) { if (meta && meta.phase) wipePhases.push(meta.phase); });

  /* Step A: Verify scanner catches ALL 4 rootkit / bootkit / PE trojan / BadUSB masquerade vectors */
  var rawScan = Omni.scanDeviceForIncursions(host.devices.compromised_vape_01.rawDescriptor, infectedFlash);
  check(rawScan.clean === false && rawScan.hostAtRisk === true && rawScan.threatCount >= 4, "Incursion Sentinel detects hooked bootloader vector, PE trojan, BadUSB script, and HID Keyboard masquerade");

  /* Step B: Clicking YES alone creates the Backup Warning Popup state and MUST NOT wipe until Popup is confirmed! */
  var popupState = host.createBackupWarningPopupState(true);
  check(popupState.userClickedYes === true && popupState.userConfirmedBackupWarningPopup === false, "Clicking YES opens unconfirmed Backup Warning Popup state");
  check(popupState.popupWarningText.indexOf("KaizOS") >= 0 && !/Evelyn\s+OS/i.test(popupState.popupWarningText), "Backup warning popup names KaizOS (never 'Evelyn OS')");

  var blockedBeforePopup = host.scanAndSanitizeIfCompromised(compromised.profile.id, popupState, "vape_solar_agri_sensor");
  check(blockedBeforePopup.ok === false && blockedBeforePopup.awaitingBackupWarningPopup === true && blockedBeforePopup.wipedAndReflashed === false, "Refuses to wipe device before user confirms the post-YES Backup Warning Popup");

  /* Step C: User confirms the Backup Warning Popup -> Device is completely wiped (0x00, 0xC7->0xFF) & reflashed to KaizOS ROM! */
  host.confirmBackupWarningPopup(popupState);
  var wiped = host.scanAndSanitizeIfCompromised(compromised.profile.id, popupState, "vape_solar_agri_sensor");
  check(wiped.ok === true && wiped.compromised === true && wiped.wipedAndReflashed === true && wiped.sanitization.osInstalled === "KaizOS", "After Backup Warning Popup confirmation, compromised device is completely wiped and reflashed with KaizOS");
  check(wipePhases.indexOf("sanitize_pass1_zero_wipe") >= 0 &&
        wipePhases.indexOf("spi_nor_full_chip_erase_0xC7") >= 0 &&
        wipePhases.indexOf("install_clean_kaizos_rom") >= 0, "Executes Pass 1 (0x00), Pass 2 (0xC7 SPI NOR Chip Erase -> 0xFF), and Pass 3 (Clean KaizOS ROM Install)");
  check(wiped.sanitization.postWipeThreatScanClean === true, "Post-wipe scan confirms 0 surviving threats in ROM or descriptors");

  /* Verify Undo Vault was purged so infected firmware can NEVER be rolled back onto the hardware! */
  var rollTry = host.rollbackDevice(compromised.profile.id);
  check(rollTry.ok === false && rollTry.reason === "NO_UNDO_SNAPSHOT_AVAILABLE", "Quarantine purges Undo Vault so wiped malware can never be restored");

  /* Step D: Live Runtime Mid-Session Incursion Watcher (clean device suddenly attempts BadUSB / unauthorized bootloader incursion) */
  var initiallyClean = host.connectAndProbe({
    id: "clean_then_rogue",
    name: "Initially Clean Serial Sensor",
    transport: "serial",
    connector: "micro_usb",
    swdDpidr: "0x0bc11477",
    cellVolts: 3.90
  });
  var cleanCheck = host.scanAndSanitizeIfCompromised(initiallyClean.profile.id, popupState, "vape_medical_drip_metronome");
  check(cleanCheck.ok === true && cleanCheck.compromised === false && cleanCheck.wipedAndReflashed === false, "Clean device is left untouched when 0 threats exist");

  var runtimeCatch = host.noticeRuntimeIncursion(
    initiallyClean.profile.id,
    " [autorun] open=dropper.exe REVERSE_SHELL ",
    popupState,
    "vape_medical_drip_metronome"
  );
  check(runtimeCatch.ok === true && runtimeCatch.wipedAndReflashed === true && runtimeCatch.sanitization.installedCleanRom === "vape_medical_drip_metronome", "Runtime incursion watcher catches mid-session trojan burst and immediately wipes & installs clean ROM");
})();

console.log("OmniLink tests: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
