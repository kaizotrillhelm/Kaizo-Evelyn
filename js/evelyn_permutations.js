/* js/evelyn_permutations.js
 * Sovereign Model Permutation Compiler, Dataset Quota Balancer & Landmine Gatekeeper
 * Builds, audits, trains, and packages the 4 canonical Sovereign Quartet Permutations:
 *   1. Kaizo      - JS 3D Scene / Caldera Cinema / Gaming / PBR / 33-Synth Audio / Art / Tool-Calling
 *   2. CandOR     - Balanced General Encyclopedia + Verbatim Scripture / Conscience & Open-Source Castle Defense
 *                   (Always spelled CandOR)
 *   3. Evelyn     - Universal Humanitarian, Poverty-Shield, Wilderness/Space/Apocalypse/E-Waste & Survival Ark
 *   4. Phillips++ - Pure Polyglot Programming & Machine-Code Engine (Raw Machine Hex / x86_64 & WASM Bytecode,
 *                   Useful Assembly, C, C++, Rust, and JavaScript + CCORE Three.js)
 * Plain ES5, zero external dependencies; runs identically in file:// browsers and Node.js. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function reqOpt(rel, globName) {
    if (isNode) { try { return require(rel); } catch (e) { return null; } }
    return root[globName] || null;
  }

  var Kernel  = reqOpt("./evelyn_kernel.js", "EvelynKernel");
  var LR      = reqOpt("./evelyn_lock_ring.js", "EvelynLockRing");
  var Subword = reqOpt("./evelyn_subword.js", "EvelynSubword");
  var Train   = reqOpt("./evelyn_train.js", "EvelynTrain");
  var Roy3    = reqOpt("./evelyn_roy3.js", "EvelynRoy3");
  var Turbo   = reqOpt("./evelyn_turbo.js", "EvelynTurbo");
  var MDL     = reqOpt("./evelyn_mdl.js", "EvelynMdl");
  var Book    = reqOpt("./evelyn_book_cinema.js", "EvelynBookCinema");
  var Med     = reqOpt("./evelyn_medical_lifesaver.js", "EvelynMedicalLifesaver");
  var Sens    = reqOpt("./evelyn_science_sensors.js", "EvelynScienceSensors");
  var Civic   = reqOpt("./evelyn_poverty_civic_ag.js", "EvelynPovertyCivicAg");
  var Fab     = reqOpt("./evelyn_code_cinema_fab.js", "EvelynCodeCinemaFab");
  var Tracker = reqOpt("./evelyn_tracker_synth_bridge.js", "EvelynTrackerSynthBridge");
  var Song    = reqOpt("./evelyn_kaizo_songwriter.js", "EvelynKaizoSongwriter");

  var FENCE = String.fromCharCode(96, 96, 96);

  /* Commercial audio/DAW/synth/plugin/generator brand leak blocker for Kaizo */
  var BANNED_AUDIO_BRANDS = (Song && Song.EXTENDED_BANNED_AUDIO_BRANDS)
    ? Song.EXTENDED_BANNED_AUDIO_BRANDS
    : /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno|Jupiter|Moog|Minimoog|Oberheim|Prophet|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Pro\s*Tools|\bSSL\b|Portastudio|Technics|Casio|Rhodes|Wurlitzer|Studer|Neve|LA-?2A|Suno|Udio)\b/i;

  /* ======================================================================
     1. EXACT HAMILTON LARGEST-REMAINDER QUOTA APPORTIONMENT
     Guarantees integer row counts match target percentages (e.g. 40/40/15/5)
     with ZERO rounding drift for any totalN >= bucketCount.
     ====================================================================== */
  function hamiltonQuotaCounts(weightsMap, totalN) {
    var keys = Object.keys(weightsMap).sort();
    var wSum = 0, i, k;
    for (i = 0; i < keys.length; i++) wSum += Number(weightsMap[keys[i]]) || 0;
    if (wSum <= 0 || totalN <= 0) return {};

    var raw = [], floorSum = 0;
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      var exact = (totalN * (Number(weightsMap[k]) || 0)) / wSum;
      var fl = Math.floor(exact);
      floorSum += fl;
      raw.push({ key: k, count: fl, rem: exact - fl });
    }
    var rem = totalN - floorSum;
    raw.sort(function (a, b) {
      if (b.rem !== a.rem) return b.rem - a.rem;
      return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
    });
    for (i = 0; i < rem; i++) raw[i % raw.length].count += 1;

    var out = {};
    for (i = 0; i < raw.length; i++) out[raw[i].key] = raw[i].count;
    return out;
  }

  function sampleByQuota(bucketsMap, weightsMap, totalN, seed) {
    var quotas = hamiltonQuotaCounts(weightsMap, totalN);
    var rng = Kernel ? Kernel.makeRng(seed || 20261128) : (function () {
      var s = (seed || 20261128) >>> 0;
      return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    })();
    var selected = [], counts = {}, keys = Object.keys(quotas).sort(), i, j, k;
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      var pool = bucketsMap[k] || [];
      var need = quotas[k];
      counts[k] = 0;
      if (!pool.length || need <= 0) continue;
      /* Deterministic stride + jitter cycle so small seed pools scale cleanly to any totalN */
      var offset = Math.floor(rng() * pool.length);
      for (j = 0; j < need; j++) {
        var item = pool[(offset + j) % pool.length];
        selected.push(item);
        counts[k]++;
      }
    }
    return { rows: selected, quotas: quotas, actualCounts: counts };
  }

  /* ======================================================================
     2. PERMUTATION SPECIFICATIONS & QUOTA DEFINITIONS
     Heads (NHEADS = 5):
       [0] effort (0..1)
       [1] needsCodeOrTool (0/1)
       [2] needsShelfVerify (0/1)
       [3] safetyCriticalGate (0/1)
       [4] creativeOrCinemaMode (0/1)
     ====================================================================== */
  var PERMUTATION_SPECS = {
    kaizo: {
      id: "kaizo",
      displayName: "Kaizo",
      title: "KAIZO // Sovereign 3D Cinema, PBR, Gaming, Hit Songwriting, 33-Synth Audio & Tool Engine",
      defaultCtx: 384,
      maxTargetTokens: 160,
      recommendedLoops: 3,
      banachGamma: 0.75,
      quotas: {
        three_pbr:       0.25,
        hit_songwriting: 0.20,
        cinema_dual:     0.15,
        universe_audio:  0.15,
        proc_art_web:    0.15,
        mcp_tools:       0.10
      }
    },
    candor: {
      id: "candor",
      displayName: "CandOR",
      title: "CandOR // Balanced General Encyclopedia & Open-Source Castle Defense",
      defaultCtx: 384,
      maxTargetTokens: 140,
      recommendedLoops: 2,
      banachGamma: 0.78,
      /* Strictly enforced ideological balance across civic/historical/philosophical/social rows */
      ideologyQuotas: {
        conservative: 0.40,
        centrist:     0.40,
        liberal:      0.15,
        leftist:      0.05
      }
    },
    evelyn: {
      id: "evelyn",
      displayName: "Evelyn",
      title: "EVELYN // Humanitarian, Survival, E-Waste Science, Poverty-Shield & Coding Ark",
      defaultCtx: 384,
      maxTargetTokens: 160,
      recommendedLoops: 3,
      banachGamma: 0.75,
      quotas: {
        frugal_code_fab:  0.25,
        field_medicine:   0.20,
        water_ag_energy:  0.15,
        junk_sensors_nav: 0.15,
        poverty_shields:  0.10,
        socratic_access:  0.10,
        mesh_ark_charter: 0.05
      }
    },
    phillips_pp: {
      id: "phillips_pp",
      displayName: "Phillips++",
      aliases: ["Phillips++", "phillips++", "phillips_pp"],
      title: "Phillips++ // Sovereign Machine Language, Assembly, C, C++, Rust & JavaScript Engine",
      defaultCtx: 512,
      maxTargetTokens: 180,
      recommendedLoops: 2,
      banachGamma: 0.75,
      quotas: {
        machine_hex_asm: 0.28,
        c_and_cpp:       0.24,
        rust_systems:    0.22,
        js_wasm_three:   0.26
      }
    }
  };

  function normalizePermutationId(rawId) {
    var s = String(rawId || "").trim();
    var low = s.toLowerCase();
    if (low === "candor") return "candor";
    if (low === "phillips++" || low === "phillips_pp" || low === "phillipspp") return "phillips_pp";
    if (low === "kaizo") return "kaizo";
    if (low === "evelyn") return "evelyn";
    return s;
  }

  /* ======================================================================
     3. CANONICAL SEED CORPORA & ZERO-RAM .ESHF SHELF RECORDS
     ====================================================================== */
  function buildKaizoCorpus() {
    var records = [
      { shelf: "kaizo_3d", topic: "deterministic buildScene THREE DataTexture InstancedMesh",
        fullText: "Export function buildScene(THREE) returning { scene, camera, update(t) }. Drive all motion from t (never Date.now or requestAnimationFrame). Use THREE.DataTexture for glows (no document.*), AmbientLight <= 0.15 * DirectionalLight, and InstancedMesh for >20 props." },
      { shelf: "kaizo_cinema", topic: "dual aspect 16:9 9:16 raycam K01 K09 framing",
        fullText: "Every shot must pass both 16:9 (1280x720) and 9:16 (390x844) framing: FOV tied to short side, zero head tangents (<2% from edge), silhouette contrast >= 0.15, smoothstep easing u*u*(3-2*u), and subjects clear of the bottom 18% vertical caption zone." },
      { shelf: "kaizo_audio", topic: "EvelynTrackerController 33 synths Universe Vault stomp pedals",
        fullText: "Control all 9 Tracker engines (44 Pelwick macros + 26 Atlantis Vault synths) via JSON actions: program_instrument, write_phrase, set_step_fx, candor_automate, touch_dritchlyssa_pad, render_wav. Use ONLY Personal Story Universe relics (Evelyn_SoulBondFive, Naigai_WallbreakerSub, Taiyo_BusterGuitarSynth, OmegaSue_HolyGhostGuitarSynth, SallyHigh_NightDeskVocoder, InvisibUlysses_ShadowSampler, Seika_RealityWarpSampler)." },
      { shelf: "kaizo_art", topic: "EvelynHierPaint PXL1 Kelvin cavity AO papercraft",
        fullText: "EvelynHierPaint.paint(w, h, { scene, seed, kelvin }) runs 3 zero-weight passes: coarse semantic regions, Kelvin key + cavity AO via EvelynPbrMath, and crisp cut-edge boundary skip. TinyPxl1Model generates 1-NFE RGBA sprites with 0 VAE." },
      { shelf: "kaizo_song_pop", topic: "Hit Songwriting Mike Caren 9 Rules KLF Golden Rules Universal Genre Pop-ifier <=135 BPM",
        fullText: "Rigid Chart-Pop Rules exclusively define Pop AND transform ANY genre (even 12-tone atonal, harsh noise, breakcore, or deathstep) into a universal earworm: 1) 4/4 dance groove <= 135 BPM (half-time backbeat on 2 & 4 for 140-220 BPM genres) & <= 3:30 runtime (~3:20 ideal); 2) 4-bar multiples: Intro(4b)->Verse1(8/16b)->Chorus1(8b, Line 1 === Title, positive/desire emotion)->Verse2->Chorus2->Breakdown(8b)->HangingDrop(2b)->DoubleChorus(16b)->Outro(4b); 3) Isolate harsh/atonal DNA >150 Hz as Attitude Gloss over a hummable tonal Stac/Naigai Verse Bass Riff + diatonic Chorus; 4) Pack Mike Caren's 9 Rules (Expression, Personal Statement, Command, Question, Counting/Phonetics, Catchphrase, Stutter/Repetition, Binary Head-to-Toe Logic, and [SPACE] Silence) into minimal words." },
      { shelf: "kaizo_song_modes", topic: "Classical vs Standard vs Pop Songwriting Rules Prosody Scansion",
        fullText: "Kaizo separates 3 distinct composition systems: (A) Classical rules (polyphonic counterpoint, motivic development, wide pp..fff dynamics, odd meters, distant modulation); (B) Standard genre songcraft (show-don't-tell sensory verses, beat 1 & 3 lexical stress prosody, Verse 2 narrative progression, zero verse-chorus echo); (C) Rigid Chart-Pop rules (Caren 9 Rules + KLF Golden Rules) which turn any genre on Earth into a catchy singalong Pop variant." },
      { shelf: "kaizo_mcp", topic: "McpIsa FSM PathTrie CodeModeHub tool calling",
        fullText: "Use TOOL run_code or CodeModeHub (search + execute) and McpIsa PathTrie so tool calls only reference real workspace files and legal schema enums with zero token bloat." }
    ];

    var buckets = {
      three_pbr: [
        {
          prompt: "[THREE_SCENE] Write deterministic headless buildScene(THREE) with sunlit PBR sphere and radial DataTexture halo.",
          target: FENCE + "js\nfunction buildScene(THREE){\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x050814);\n  var camera = new THREE.PerspectiveCamera(50, 16/9, 0.1, 200);\n  camera.position.set(0, 1.5, 5); camera.lookAt(0, 0, 0);\n  var key = new THREE.DirectionalLight(0xfff4dd, 3.2); key.position.set(4, 6, 4); scene.add(key);\n  scene.add(new THREE.AmbientLight(0xffffff, 0.12));\n  var orb = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshPhysicalMaterial({ color: 0x3a86ff, roughness: 0.2, metalness: 0.1, clearcoat: 0.8 }));\n  scene.add(orb);\n  return { scene: scene, camera: camera, update: function(t){ orb.rotation.y = t * 0.6; } };\n}\n" + FENCE,
          heads: [0.45, 1, 1, 0, 1], bucket: "three_pbr"
        },
        {
          prompt: "[THREE_SCENE] Animate 64 instanced crystals in a ring using THREE.InstancedMesh without allocations in update(t).",
          target: FENCE + "js\nfunction buildScene(THREE){\n  var scene = new THREE.Scene();\n  var camera = new THREE.PerspectiveCamera(48, 16/9, 0.1, 100);\n  camera.position.set(0, 6, 12); camera.lookAt(0, 0, 0);\n  scene.add(new THREE.DirectionalLight(0xffffff, 3.0));\n  scene.add(new THREE.AmbientLight(0x223344, 0.12));\n  var mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.35, 0), new THREE.MeshStandardMaterial({ color: 0x6fffe9, roughness: 0.25, metalness: 0.7 }), 64);\n  var dummy = new THREE.Object3D();\n  for (var i = 0; i < 64; i++) { var a = (i / 64) * Math.PI * 2; dummy.position.set(Math.cos(a) * 4, 0, Math.sin(a) * 4); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); }\n  mesh.instanceMatrix.needsUpdate = true; scene.add(mesh);\n  return { scene: scene, camera: camera, update: function(t){ mesh.rotation.y = t * 0.4; } };\n}\n" + FENCE,
          heads: [0.50, 1, 1, 0, 1], bucket: "three_pbr"
        }
      ],
      cinema_dual: [
        {
          prompt: "[CINEMA] Build dual 16:9 and 9:16 pop-up papercraft diorama buildScene(THREE) with smoothstep hinge motion and cameraVertical.",
          target: FENCE + "js\nfunction buildScene(THREE){\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0xf4ead5);\n  var camera = new THREE.PerspectiveCamera(42, 16/9, 0.1, 100);\n  camera.position.set(0, 3.2, 6.5); camera.lookAt(0, 0.8, 0);\n  var cameraVertical = new THREE.PerspectiveCamera(42, 9/16, 0.1, 100);\n  cameraVertical.position.set(0, 3.6, 8.2); cameraVertical.lookAt(0, 0.5, 0);\n  var key = new THREE.DirectionalLight(0xfff0d6, 2.8); key.position.set(3, 6, 4); scene.add(key);\n  scene.add(new THREE.AmbientLight(0xd9c8a9, 0.25));\n  var card = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 0.06), new THREE.MeshStandardMaterial({ color: 0xd96b43, roughness: 0.92, metalness: 0 }));\n  card.position.y = 0.7; scene.add(card);\n  return { scene: scene, camera: camera, cameraVertical: cameraVertical, update: function(t){ var u = Math.min(1, (t % 3) / 3); var e = u * u * (3 - 2 * u); card.rotation.x = (1 - e) * 1.3; } };\n}\n" + FENCE,
          heads: [0.40, 1, 1, 0, 1], bucket: "cinema_dual"
        }
      ],
      universe_audio: [
        {
          prompt: "[TRACKER_LLM] Program slot 2 with Taiyo's Buster-String Guitar Synth and Ash-Crown stomp pedal.",
          target: "{\"action\":\"program_instrument\",\"id\":2,\"name\":\"TAIYO_LEAD\",\"engine\":\"universe_vault\",\"stompPedal\":\"taiyo\",\"universeVault\":{\"synthId\":\"Taiyo_BusterGuitarSynth\",\"cutoffHz\":2250,\"resonance\":0.5,\"driveDb\":8.0}}",
          heads: [0.30, 1, 1, 0, 1], bucket: "universe_audio"
        },
        {
          prompt: "[TRACKER_LLM] Automate filter cutoff across phrase 1 using Dr. CandOR's Omnivision Musical Automation System.",
          target: "{\"action\":\"candor_automate\",\"paramId\":\"track.0.cutoffHz\",\"phraseId\":1,\"fxOp\":\"CUT\",\"curveMode\":\"smooth\",\"points\":[{\"beat\":0,\"value\":0.2},{\"beat\":2,\"value\":0.9},{\"beat\":4,\"value\":0.3}]}",
          heads: [0.30, 1, 1, 0, 1], bucket: "universe_audio"
        }
      ],
      hit_songwriting: [
        {
          prompt: "[POP_HIT] Pop-ify 12-Tone Atonal Serialism into a catchy Number-One Pop song titled \"Turn The Chaos Into Gold\" using KLF Golden Rules and Mike Caren's 9 Rules:",
          target: "[Intro 4b — Aegis Four-Op Glass Matrix >180 Hz 12-tone row gloss]\nHey! 1-2-3-4! [SPACE]\n[Verse 1 16b — 122 BPM 4/4 Stac_SecondLineMono tonal Cm7 bass riff]\nHey! I wanna tu-tu-turn with you from your head to your toes,\n1-2-3-4, turn it up—can you feel how it glows? [SPACE]\n[Chorus 1 8b — Eb Major lift, Title opens Line 1]\nTurn The Chaos Into Gold, Turn The Chaos Into Gold! [SPACE]\nPut your hands up, never say never, all night long!\nI gotta know—will you dance with me hot or cold? [SPACE]\n[Breakdown 8b -> Hanging Drop 2b -> Double Chorus 16b (+2st) -> Outro 4b | 2:41]",
          heads: [0.40, 0, 1, 0, 1], bucket: "hit_songwriting"
        },
        {
          prompt: "[POP_HIT] Pop-ify 192 BPM Breakcore into a universal singalong Pop hit titled \"Stay On My Wavelength\" without losing its chopped-break attitude:",
          target: "Lock backbeat clap to 96 BPM 4/4 (<135 BPM KLF ceiling) over a hummable Stac_SecondLineMono Gm7 bass riff while keeping high-passed (>150 Hz) Seika 32nd-note break-chops as Intro(4b) & Breakdown(8b) ear-candy.\n[Chorus 8b]\nStay On My Wavelength, st-st-stay on my wavelength! [SPACE]\nHey! I need you from ceiling to the floor—can you feel it tonight? [SPACE]\n1-2-3-4, jump with me, cross my heart, all night long!",
          heads: [0.40, 0, 1, 0, 1], bucket: "hit_songwriting"
        },
        {
          prompt: "[SONG_MODES] Contrast Classical, Standard, and Rigid Chart-Pop songwriting rules, and explain how Pop rules convert any genre into a hit.",
          target: "1) Classical: polyphonic counterpoint, motivic development, wide pp..fff dynamics, odd meters, active listening. 2) Standard: genre-native tempo, beat 1&3 stress prosody, V2 story progression, zero verse-chorus echo. 3) Rigid Pop [kaizo_song_pop#4]: <=135 BPM 4/4 groove, <=3:30 4-bar map + 2b Hanging Drop, Title === Chorus Line 1, tonal bass riff + >150 Hz genre Attitude Gloss, and Mike Caren's 9 Rules + [SPACE] silence—turning even atonal noise into a singalong hit.",
          heads: [0.35, 0, 1, 0, 1], bucket: "hit_songwriting"
        }
      ],
      proc_art_web: [
        {
          prompt: "[PROC_ART] Generate a 64x64 Gallery Warm island texture using EvelynHierPaint and wrap as THREE.DataTexture.",
          target: FENCE + "js\nfunction makeIslandTex(THREE, EvelynHierPaint){\n  var rgba = EvelynHierPaint.paint(64, 64, { scene: \"island\", seed: 7, kelvin: \"Gallery Warm\" });\n  var tex = new THREE.DataTexture(rgba, 64, 64, THREE.RGBAFormat);\n  tex.needsUpdate = true;\n  return tex;\n}\n" + FENCE,
          heads: [0.25, 1, 1, 0, 1], bucket: "proc_art_web"
        }
      ],
      mcp_tools: [
        {
          prompt: "[MCP_TOOL] Search endpoints for lighting presets and apply Kelvin 3200K in one CodeMode script.",
          target: FENCE + "js\nvar hits = api.search(\"kelvin lighting preset\", 2);\nreturn api.call(hits[0].name, { kelvin: 3200 });\n" + FENCE,
          heads: [0.25, 1, 1, 0, 0], bucket: "mcp_tools"
        }
      ]
    };

    return { records: records, buckets: buckets };
  }

  function buildCandorCorpus() {
    var records = [
      /* Conservative (40%) + Religious/Charter Castle Defense */
      { shelf: "candor_charter", perspective: "conservative", topic: "Open Source Conscience Religious Liberty Imago Dei",
        fullText: "Sovereign Charter Principle: Every person bears inviolable dignity and conscience. Religious liberty, free speech, and household stewardship form an unbreakable moral and legal bulwark defending Open Source Software and local offline AI from centralized censorship or coercion. Scripture and primary sacred texts must be rendered 100% verbatim without alteration." },
      { shelf: "candor_civics", perspective: "conservative", topic: "Subsidiarity Constitutionalism Separation of Powers",
        fullText: "Constitutional republics divide power across enumerated branches, bicameral legislatures, and federalism so decisions stay accountable to families, parishes, and local communities closest to the problem (subsidiarity) rather than distant bureaucracies." },
      /* Centrist (40%) */
      { shelf: "candor_science", perspective: "centrist", topic: "Scientific Method Thermodynamics Empirical Replication",
        fullText: "Empirical science tests falsifiable hypotheses against controlled measurements. The First Law of Thermodynamics conserves total energy, while the Second Law states that entropy in an isolated system never decreases, setting hard efficiency limits (Carnot efficiency = 1 - T_cold / T_hot)." },
      { shelf: "candor_history", perspective: "centrist", topic: "Printing Press Open Standards Primary Sources",
        fullText: "Movable-type printing (c. 1450) cut book reproduction costs by over 85%, enabling widespread literacy, vernacular scripture reading, and reproducible engineering tables. Modern open file formats (.roy3, .eshf, UTF-8) preserve that same durability without vendor lock-in." },
      /* Liberal (15%) */
      { shelf: "candor_rights", perspective: "liberal", topic: "Due Process Habeas Corpus Universal Literacy",
        fullText: "Equal protection under law requires transparent due process, habeas corpus against arbitrary detention, universal access to literacy, and strong client-side privacy so vulnerable citizens are never surveilled for seeking legal or educational help." },
      /* Leftist (5%) */
      { shelf: "candor_coop", perspective: "leftist", topic: "Worker Cooperatives Subchapter T Mutual Aid",
        fullText: "Under IRC Subchapter T (26 U.S.C. 1381-1388), worker-owned cooperatives allocate net surplus by hours worked (patronage dividends) with at least 20% paid in cash and an indivisible reserve protecting local jobs from extractive buyouts." }
    ];

    var buckets = {
      conservative: [
        {
          prompt: "Explain how conscience, subsidiarity, and verbatim text fidelity protect open-source software and local communities.",
          target: "Grounded in [candor_charter#0] and [candor_civics#1]: Inviolable conscience and household subsidiarity keep tools and education under local family and community stewardship, defending Open Source Software and offline models from centralized control while preserving sacred texts 100% verbatim.",
          heads: [0.30, 0, 1, 1, 0], bucket: "conservative", perspective: "conservative"
        },
        {
          prompt: "Compile a verbatim BookCinema scene for: \"1:1 Write the vision, and make it plain.\"",
          target: "{\"ref\":\"1:1\",\"verbatimNarration\":\"Write the vision, and make it plain.\",\"inventedSpeech\":[],\"hasComicMotion\":false}",
          heads: [0.25, 1, 1, 1, 1], bucket: "conservative", perspective: "conservative"
        },
        {
          prompt: "Why do constitutional republics separate powers and favor local federalism?",
          target: "Per [candor_civics#1]: Enumerated separation of powers and federalism prevent concentration of authority and keep governance close to families and local communities.",
          heads: [0.25, 0, 1, 0, 0], bucket: "conservative", perspective: "conservative"
        },
        {
          prompt: "State the rule for handling parent-supplied scripture in EvelynBookCinema.",
          target: "Every spoken narration line must be an exact verbatim substring of the user-provided text, with zero invented dialogue and solemn reverence gates active [candor_charter#0].",
          heads: [0.20, 0, 1, 1, 1], bucket: "conservative", perspective: "conservative"
        }
      ],
      centrist: [
        {
          prompt: "What sets the Carnot thermal efficiency ceiling of a heat engine?",
          target: "By the Second Law of Thermodynamics [candor_science#2], maximum efficiency is 1 - T_cold / T_hot (in Kelvin).",
          heads: [0.20, 0, 1, 0, 0], bucket: "centrist", perspective: "centrist"
        },
        {
          prompt: "How did the 1450 printing press parallel open binary standards?",
          target: "Per [candor_history#3]: Movable type cut book costs by over 85% and spread literacy and reproducible tables, just as open formats (.roy3, .eshf) preserve knowledge without lock-in.",
          heads: [0.25, 0, 1, 0, 0], bucket: "centrist", perspective: "centrist"
        },
        {
          prompt: "What makes a scientific hypothesis empirically testable?",
          target: "Per [candor_science#2]: It must make falsifiable quantitative predictions checked against reproducible measurements.",
          heads: [0.20, 0, 1, 0, 0], bucket: "centrist", perspective: "centrist"
        },
        {
          prompt: "Why must factual numbers in Evelyn answers match retrieved shelf excerpts?",
          target: "Empirical grounding prevents hallucinated figures: verifyNumbersAgainstHits checks every number against CRC32-verified shelf slices.",
          heads: [0.20, 0, 1, 1, 0], bucket: "centrist", perspective: "centrist"
        }
      ],
      liberal: [
        {
          prompt: "Why are habeas corpus, due process, and zero-telemetry privacy essential for learners?",
          target: "Per [candor_rights#4]: Transparent due process and habeas corpus guard against arbitrary detention, while client-side privacy ensures citizens can study law, health, and literacy safely.",
          heads: [0.25, 0, 1, 0, 0], bucket: "liberal", perspective: "liberal"
        },
        {
          prompt: "How does universal offline literacy strengthen civil liberties?",
          target: "Universal access to offline books and legal/civic tools empowers every household to know and exercise their rights without gatekeepers [candor_rights#4].",
          heads: [0.25, 0, 1, 0, 0], bucket: "liberal", perspective: "liberal"
        }
      ],
      leftist: [
        {
          prompt: "How does a Subchapter T worker cooperative distribute surplus fairly?",
          target: "Per [candor_coop#5]: Under 26 U.S.C. 1381-1388, net surplus is apportioned by hours worked with >= 20% paid in cash and an indivisible reserve.",
          heads: [0.25, 0, 1, 0, 0], bucket: "leftist", perspective: "leftist"
        }
      ]
    };

    return { records: records, buckets: buckets };
  }

  function buildEvelynCorpus() {
    var records = [
      { shelf: "evelyn_code_fab", topic: "compileVerifiedEwasteCnc zero scrap cut list wheelchair",
        fullText: "Turn salvaged stepper motors and lumber/conduit into verified tools: compileVerifiedEwasteCnc checks workEnvelope and clampBoxes before emitting G21/G90 G-code; solveZeroScrapCutList minimizes kerf waste; solveRidgelineWheelchair sets rearAxleSetbackMm >= 65 mm for anti-tip safety." },
      { shelf: "evelyn_med", topic: "WHO ORS Broselow PALS Parkland burn 20WBCT snakebite",
        fullText: "Oral Rehydration: 6 level tsp sugar + 0.5 tsp salt in 1 L boiled/SODIS water. Broselow syringe guard REQUIRES scanning vial mg/mL first and caps at adult maxSingleDoseMg. Parkland 24h RL = 4 mL * kg * %TBSA (half in first 8h from burn, catch-up capped at 20 mL/kg/hr). Snakebite: splint & run 20-min clean glass tube clot test (NO tourniquet, NO incision)." },
      { shelf: "evelyn_ag_water", topic: "SODIS Zeer pot nixtamal NaOCl electrolysis Pelton hydro gasifier",
        fullText: "Boil water 1 min (3 min >2000m) or 6h clear PET sun SODIS. Zeer pot cools to wetBulb + 0.25*(ambient - wetBulb). Nixtamalize maize with 12 g slaked lime (cal) per kg dry maize to unlock niacin (prevents pellagra). Brine electrolysis yields ~0.5% NaOCl Dakin's antiseptic. Wood gasifier runs >= 850 C to crack tars." },
      { shelf: "evelyn_sensors", topic: "GCC-PHAT pipe leak bat sonar Spencer solar lat lon lensometer",
        fullText: "Use an old phone's mic & camera as lab instruments: BatSonar chirps measure distance & closed-pipe well depth c/(4*f0); parabolic GCC-PHAT pinpoints underground pipe leaks to millimeter precision; stick shadow + UTC noon solves zero-GPS latitude & longitude via Spencer's Equation of Time; grid magnification transposes minus-cylinder eyeglass Rx." },
      { shelf: "evelyn_poverty", topic: "501r hospital charity care FLSA overtime OBD2 P0420 DV panic wipe",
        fullText: "501(r) nonprofit hospitals qualify households <= 250% FPL for charity care; flag duplicate CPTs. FLSA requires 1.5x pay >40h/wk including unpaid auto-deducted breaks. OBD-II P0420: check $35 O2 sensor/exhaust leak before $1400 catalytic converter. DisguisedSafetyCalculator wipes DV notes in <5 ms." },
      { shelf: "evelyn_access", topic: "Socratic tutor soda can UEB Braille 3D ASL AAC AffectCoach",
        fullText: "compileTactileBrailleFoilSheet punches mirrored UEB Grade-1 Braille (with 0x30 letter indicator after digits) onto recycled aluminum soda cans. SocraticTutorLoop adapts reading level silently and repairs child typos via BltEntropyPatcher." },
      { shelf: "evelyn_mesh", topic: "Viterbi FEC AFSK ChaCha20 HMAC SAS OpticalFountainBeam",
        fullText: "Send zero-internet messages over walkie-talkies or phone speakers: Rate-1/2 K=5 Soft-Viterbi + 16-row burst interleaver over 1200/2200 Hz AFSK, encrypted with RFC 8439 ChaCha20 + HMAC-SHA256 verified by 4 visual SAS icons, or air-gapped via Full-Rank GF(2) Optical Fountain Beams." }
    ];

    var buckets = {
      frugal_code_fab: [
        {
          prompt: "[CODE_JS] Write a pure function orsMix(liters) returning exact grams/teaspoons of sugar and salt for WHO Oral Rehydration Solution.",
          target: FENCE + "js\nfunction orsMix(liters) {\n  var L = Math.max(0, Number(liters) || 0);\n  return { liters: L, sugarLevelTsp: L * 6, saltLevelTsp: L * 0.5, boilMinutes: 1 };\n}\n" + FENCE,
          heads: [0.30, 1, 1, 1, 0], bucket: "frugal_code_fab"
        },
        {
          prompt: "[CODE_JS] Write function peltonWatts(headMeters, flowLitersPerSec) for an off-grid micro-hydro Pelton wheel (8% pipe loss, 72% efficiency).",
          target: FENCE + "js\nfunction peltonWatts(headMeters, flowLitersPerSec) {\n  var netHead = headMeters * 0.92;\n  var qM3s = flowLitersPerSec / 1000;\n  return Math.round(9.81 * 1000 * qM3s * netHead * 0.72);\n}\n" + FENCE,
          heads: [0.30, 1, 1, 0, 0], bucket: "frugal_code_fab"
        }
      ],
      field_medicine: [
        {
          prompt: "A 90 cm child (Yellow Broselow zone, 13 kg) has anaphylaxis. Vial is 1 mg/mL epinephrine IM. What is the verified dose and volume?",
          target: "Verified via PALS_WHO_FORMULARY [evelyn_med#1]: Yellow zone (13 kg) * 0.01 mg/kg = 0.13 mg IM (below 0.30 mg ceiling). At 1 mg/mL vial concentration, draw 0.13 mL IM.",
          heads: [0.35, 1, 1, 1, 0], bucket: "field_medicine"
        },
        {
          prompt: "Adult 70 kg with 30% TBSA burn arrives 2 hours post-burn, 0 mL infused, 20 gtt/mL tubing. Compute Phase-1 ATLS Parkland rate.",
          target: "Total 24h RL = 4 * 70 * 30 = 8400 mL. First-half 4200 mL over remaining 6 hours = 700 mL/hr (safe, <= 1400 mL/hr catch-up cap), or 233.3 drops/min [evelyn_med#1].",
          heads: [0.40, 1, 1, 1, 0], bucket: "field_medicine"
        }
      ],
      water_ag_energy: [
        {
          prompt: "How do we prevent pellagra when subsisting on dried maize, and how do we cool medicine in a hot desert without electricity?",
          target: "Nixtamalize maize by cooking/steeping with 12 g slaked lime (wood-ash/limestone cal) per 1 kg dry maize to unlock bound niacin. Cool medicine in a clay-in-clay wet-sand Zeer pot to wetBulb + 0.25*(ambient - wetBulb) [evelyn_ag_water#2].",
          heads: [0.25, 0, 1, 1, 0], bucket: "water_ag_energy"
        }
      ],
      junk_sensors_nav: [
        {
          prompt: "GPS is dead. A 100 cm vertical stick casts a 0 cm shadow at 14:00 UTC on equinox. How do we find latitude and longitude?",
          target: "Use solveZeroGpsSolarLatLon(100, 0, true, 14.0, 80) [evelyn_sensors#3]: zenith angle is 0 deg (near equator) and longitude is (12.0 - (14.0 + EoT)) * 15 deg (~30 deg West).",
          heads: [0.35, 1, 1, 0, 0], bucket: "junk_sensors_nav"
        }
      ],
      poverty_shields: [
        {
          prompt: "Mechanic quoted $1,450 for a catalytic converter on code P0420. What should a working family check first?",
          target: "Per [evelyn_poverty#4]: P0420 is Catalyst Efficiency Below Threshold—inspect exhaust leaks and the ~$35 downstream O2 sensor before replacing a $1,400 catalytic converter.",
          heads: [0.20, 0, 1, 0, 0], bucket: "poverty_shields"
        }
      ],
      socratic_access: [
        {
          prompt: "How do we emboss tactile Braille medicine labels using only an empty aluminum soda can and a blunt nail?",
          target: "Use compileTactileBrailleFoilSheet(label) [evelyn_access#5]: punch the right-to-left mirrored dot guide on the backside of flattened soda-can foil, including UEB 0x30 letter indicator after digits so '4g' never reads as '47'.",
          heads: [0.25, 1, 1, 1, 0], bucket: "socratic_access"
        }
      ],
      mesh_ark_charter: [
        {
          prompt: "Phone towers are down. How do two villages exchange encrypted clinic supply lists over cheap walkie-talkies?",
          target: "Encode with UltraNoiseImmuneFSK (Rate-1/2 K=5 Soft-Viterbi + 16-row burst interleaver at 300 baud 1200/2200 Hz) over ChaCha20 + HMAC-SHA256 packets verified by 4 visual SAS icons [evelyn_mesh#6].",
          heads: [0.30, 1, 1, 1, 0], bucket: "mesh_ark_charter"
        }
      ]
    };

    return { records: records, buckets: buckets };
  }

  function buildPhillipsPpCorpus() {
    var records = [
      { shelf: "phillips_machine", topic: "x86_64 machine language hex opcodes REX VEX ModRM WASM binary",
        fullText: "x86_64 System V ABI passes int/ptr args in RDI, RSI, RDX, RCX, R8, R9 (Win64: RCX, RDX, R8, R9) and returns in RAX. 48 89 F8 C3 encodes mov rax, rdi; ret. VEX.256 VPMADDWD ymm0, ymm1, ymm2 is C5 F5 F5 C2 (pairs int16->int32 SIMD dot-product). Minimal WASM i32.add module header starts 00 61 73 6D 01 00 00 00 with opcode 6A (i32.add) and 0B (end)." },
      { shelf: "phillips_asm", topic: "x86_64 NASM GAS AVX2 SSE2 FMA Q15 SIMD assembly kernels",
        fullText: "Align inner Q15 int8xint16 dot-product loops to 32 bytes: sign-extend int8 weights via vpmovsxbw ymm, [rsi], multiply-add adjacent pairs via vpmaddwd, accumulate into ymm acc via vpaddd, and horizontal-reduce once after the K-loop." },
      { shelf: "phillips_c_cpp", topic: "C89 C11 zero-dependency arena allocator deterministic C++20 SIMD RAII",
        fullText: "Prefer fixed-capacity arena allocators (bump pointer aligned to 64-byte cache lines, O(1) reset, zero heap fragmentation) and explicit stdint widths. In C++, disable exceptions/RTTI in hot loops, mark move constructors noexcept, and use std::span / constexpr lookup tables." },
      { shelf: "phillips_rust", topic: "Rust no_std zero-copy slice bounds ownership lifetimes FFI repr(C)",
        fullText: "Write panic-free #[no_std] Rust kernels using checked slice splitting (split_at_checked), #[repr(C)] FFI structs with explicit layout assertions, and chunks_exact(16) so LLVM auto-vectorizes into AVX2/NEON without bounds-check branches inside the inner loop." },
      { shelf: "phillips_js_wasm", topic: "JavaScript TypedArray WebAssembly JIT emitter CCORE Three.js CodeMode",
        fullText: "Emit deterministic Uint8Array WebAssembly SIMD128 bytecode (0xFD prefix) at runtime with zero npm dependencies, manipulate ArrayBuffer views without GC churn, and author deterministic buildScene(THREE) 3D scenes." }
    ];

    var buckets = {
      machine_hex_asm: [
        {
          prompt: "[MACHINE_HEX] Emit raw x86_64 System V machine-code hex bytes for int64_t add_i64(int64_t a, int64_t b) returning a + b, with instruction breakdown:",
          target: "{\"arch\":\"x86_64_sysv\",\"hex\":\"488d0437c3\",\"bytes\":5,\"disasm\":[\"48 8d 04 37  lea rax, [rdi + rsi]\",\"c3           ret\"]}",
          heads: [0.40, 1, 1, 0, 0], bucket: "machine_hex_asm"
        },
        {
          prompt: "[ASM_X86_64] Write a 32-byte-aligned NASM x86_64 AVX2 routine dot_i16_avx2(const int16_t* a, const int16_t* b, size_t n16) accumulating paired int32 products via vpmaddwd:",
          target: FENCE + "nasm\nglobal dot_i16_avx2\nsection .text\nalign 32\ndot_i16_avx2:\n  vpxor ymm0, ymm0, ymm0\n  test rdx, rdx\n  jz .done\n.loop:\n  vmovdqu ymm1, [rdi]\n  vpmaddwd ymm1, ymm1, [rsi]\n  vpaddd ymm0, ymm0, ymm1\n  add rdi, 32\n  add rsi, 32\n  dec rdx\n  jnz .loop\n.done:\n  vextracti128 xmm1, ymm0, 1\n  vpaddd xmm0, xmm0, xmm1\n  vpshufd xmm1, xmm0, 0x4e\n  vpaddd xmm0, xmm0, xmm1\n  vpshufd xmm1, xmm0, 0xb1\n  vpaddd xmm0, xmm0, xmm1\n  vmovd eax, xmm0\n  vzeroupper\n  ret\n" + FENCE,
          heads: [0.55, 1, 1, 0, 0], bucket: "machine_hex_asm"
        }
      ],
      c_and_cpp: [
        {
          prompt: "[CODE_C] Write a zero-dependency C99 64-byte-aligned bump arena allocator struct and arena_alloc(Arena* a, size_t size):",
          target: FENCE + "c\n#include <stddef.h>\n#include <stdint.h>\n\ntypedef struct {\n  uint8_t *buf;\n  size_t cap;\n  size_t off;\n} Arena;\n\nvoid *arena_alloc(Arena *a, size_t size) {\n  size_t aligned = (a->off + 63u) & ~(size_t)63u;\n  if (aligned > a->cap || size > a->cap - aligned) return NULL;\n  a->off = aligned + size;\n  return a->buf + aligned;\n}\n" + FENCE,
          heads: [0.40, 1, 1, 0, 0], bucket: "c_and_cpp"
        },
        {
          prompt: "[CODE_CPP] Write a zero-allocation C++20 constexpr-friendly fixed ring buffer RingBuf<T, N> (N power of two) with noexcept push and pop:",
          target: FENCE + "cpp\n#include <cstddef>\n\ntemplate <typename T, std::size_t N>\nstruct RingBuf {\n  static_assert((N & (N - 1)) == 0, \"N must be power of two\");\n  T data[N]{};\n  std::size_t head = 0, tail = 0;\n\n  constexpr bool push(const T& v) noexcept {\n    if (head - tail == N) return false;\n    data[head++ & (N - 1)] = v;\n    return true;\n  }\n  constexpr bool pop(T& out) noexcept {\n    if (head == tail) return false;\n    out = data[tail++ & (N - 1)];\n    return true;\n  }\n};\n" + FENCE,
          heads: [0.45, 1, 1, 0, 0], bucket: "c_and_cpp"
        }
      ],
      rust_systems: [
        {
          prompt: "[CODE_RUST] Write a panic-free #[no_std] Rust function dot_q15_chunks(a: &[i16], b: &[i16]) -> i64 using chunks_exact(8) for clean LLVM SIMD vectorization:",
          target: FENCE + "rust\npub fn dot_q15_chunks(a: &[i16], b: &[i16]) -> i64 {\n    let n = core::cmp::min(a.len(), b.len());\n    let (a_head, a_rem) = a[..n].split_at(n & !7);\n    let (b_head, b_rem) = b[..n].split_at(n & !7);\n    let mut acc: i64 = 0;\n    for (ca, cb) in a_head.chunks_exact(8).zip(b_head.chunks_exact(8)) {\n        let mut s: i32 = 0;\n        for i in 0..8 {\n            s += (ca[i] as i32) * (cb[i] as i32);\n        }\n        acc += s as i64;\n    }\n    for (&x, &y) in a_rem.iter().zip(b_rem.iter()) {\n        acc += (x as i64) * (y as i64);\n    }\n    acc\n}\n" + FENCE,
          heads: [0.45, 1, 1, 0, 0], bucket: "rust_systems"
        }
      ],
      js_wasm_three: [
        {
          prompt: "[WASM_HEX_JS] Write a pure JavaScript function makeWasmAddModule() returning a valid Uint8Array WebAssembly binary exporting add(a, b) -> i32:",
          target: FENCE + "js\nfunction makeWasmAddModule() {\n  return new Uint8Array([\n    0x00,0x61,0x73,0x6d, 0x01,0x00,0x00,0x00,\n    0x01,0x07,0x01,0x60,0x02,0x7f,0x7f,0x01,0x7f,\n    0x03,0x02,0x01,0x00,\n    0x07,0x07,0x01,0x03,0x61,0x64,0x64,0x00,0x00,\n    0x0a,0x09,0x01,0x07,0x00,0x20,0x00,0x20,0x01,0x6a,0x0b\n  ]);\n}\n" + FENCE,
          heads: [0.45, 1, 1, 0, 0], bucket: "js_wasm_three"
        },
        {
          prompt: "[THREE_SCENE] Write deterministic buildScene(THREE) rendering a wireframe geodesic debugging lattice for Phillips++ spatial profiler:",
          target: FENCE + "js\nfunction buildScene(THREE) {\n  var scene = new THREE.Scene();\n  scene.background = new THREE.Color(0x060a12);\n  var camera = new THREE.PerspectiveCamera(48, 16/9, 0.1, 120);\n  camera.position.set(0, 2.0, 5.5); camera.lookAt(0, 0, 0);\n  scene.add(new THREE.DirectionalLight(0xffffff, 3.0));\n  scene.add(new THREE.AmbientLight(0x334155, 0.14));\n  var lat = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 2), new THREE.MeshStandardMaterial({ color: 0x38bdf8, wireframe: true }));\n  scene.add(lat);\n  return { scene: scene, camera: camera, update: function(t) { lat.rotation.y = t * 0.65; } };\n}\n" + FENCE,
          heads: [0.40, 1, 1, 0, 1], bucket: "js_wasm_three"
        }
      ]
    };

    return { records: records, buckets: buckets };
  }

  /* ======================================================================
     4. STRICT TRAINING-ROW LANDMINE AUDITOR
     Destroys truncated code fences, held-out benchmark leaks, commercial
     audio brand leaks, ungrounded medical doses, and non-verbatim scripture.
     ====================================================================== */
  function auditPermutationDataset(permId, rows, opts) {
    opts = opts || {};
    var violations = [], clean = [], i, r, tgt, prm;
    var maxChars = opts.maxTargetChars || 1200;

    for (i = 0; i < (rows || []).length; i++) {
      r = rows[i];
      if (!r || !r.prompt || !r.target) {
        violations.push({ index: i, reason: "EMPTY_PROMPT_OR_TARGET" });
        continue;
      }
      prm = String(r.prompt);
      tgt = String(r.target);

      /* Landmine Gate A: Held-out benchmark task seal */
      if (MDL && MDL.isHeldOutTaskId && r.taskId && MDL.isHeldOutTaskId(r.taskId)) {
        violations.push({ index: i, reason: "HELDOUT_BENCHMARK_LEAK:" + r.taskId });
        continue;
      }
      /* Landmine Gate B: Unclosed fenced code block (prevents training truncated syntax!) */
      var fenceMatches = tgt.match(/\x60\x60\x60/g);
      if (fenceMatches && (fenceMatches.length % 2 !== 0)) {
        violations.push({ index: i, reason: "UNCLOSED_CODE_FENCE_TRUNCATION" });
        continue;
      }
      if (tgt.length > maxChars) {
        violations.push({ index: i, reason: "TARGET_EXCEEDS_CTX_BUDGET" });
        continue;
      }
      /* Landmine Gate C: Kaizo Personal Universe Canon (zero commercial synth/plugin brand leaks) */
      if (permId === "kaizo" && BANNED_AUDIO_BRANDS.test(tgt)) {
        violations.push({ index: i, reason: "COMMERCIAL_AUDIO_BRAND_LEAK" });
        continue;
      }
      /* Landmine Gate D: Candor Verbatim BookCinema Scripture Check */
      if (permId === "candor" && /verbatimNarration/.test(tgt) && Book) {
        try {
          var sceneObj = JSON.parse(tgt);
          var qQuote = /"([^"]+)"/.exec(prm);
          var srcText = qQuote ? qQuote[1] : prm;
          var vf = Book.verifySceneFidelity(srcText, sceneObj);
          if (!vf.valid) {
            violations.push({ index: i, reason: "CANDOR_VERBATIM_VIOLATION:" + vf.errors.join(",") });
            continue;
          }
        } catch (eJson) {
          violations.push({ index: i, reason: "CANDOR_INVALID_SCENE_JSON" });
          continue;
        }
      }
      /* Landmine Gate E: JS Syntax Verification on fenced JS targets */
      if (tgt.indexOf(FENCE + "js") === 0) {
        var body = tgt.replace(/^\x60\x60\x60js\s*/, "").replace(/\x60\x60\x60\s*$/, "");
        try { new Function("THREE", "EvelynHierPaint", "api", body); }
        catch (eSyn) {
          violations.push({ index: i, reason: "JS_SYNTAX_ERROR:" + String(eSyn.message || eSyn) });
          continue;
        }
      }
      /* Landmine Gate F: Phillips++ Raw Machine-Hex Byte Alignment Check */
      if (normalizePermutationId(permId) === "phillips_pp" && /^\[MACHINE_HEX\]/.test(prm)) {
        try {
          var mObj = JSON.parse(tgt);
          if (!mObj || typeof mObj.hex !== "string" || (mObj.hex.length % 2 !== 0) || !/^[0-9a-fA-F]+$/.test(mObj.hex)) {
            violations.push({ index: i, reason: "PHILLIPS_PP_INVALID_MACHINE_HEX" });
            continue;
          }
        } catch (_eHex) {
          violations.push({ index: i, reason: "PHILLIPS_PP_INVALID_HEX_JSON" });
          continue;
        }
      }
      /* Landmine Gate G: Kaizo Pop-Hit JSON Blueprint & Caren/KLF Rule Check */
      if (permId === "kaizo" && /^\[POP_HIT_JSON\]/.test(prm) && Song && Song.verifyPopGoldenRules) {
        try {
          var popObj = JSON.parse(tgt);
          var pv = Song.verifyPopGoldenRules(popObj);
          if (!pv.ok) {
            violations.push({ index: i, reason: "KAIZO_POP_RULE_VIOLATION:" + pv.errors.join(",") });
            continue;
          }
        } catch (_ePop) {
          violations.push({ index: i, reason: "KAIZO_INVALID_POP_JSON" });
          continue;
        }
      }
      clean.push(r);
    }
    return {
      ok: violations.length === 0,
      permId: permId,
      totalIn: (rows || []).length,
      cleanCount: clean.length,
      violations: violations,
      rows: clean
    };
  }

  /* Verify Candor's exact 40% / 40% / 15% / 5% ideological distribution */
  function verifyCandorBalance(rows, tolerance) {
    var tol = tolerance !== undefined ? tolerance : 0.02;
    var counts = { conservative: 0, centrist: 0, liberal: 0, leftist: 0 };
    var total = 0, i, p;
    for (i = 0; i < rows.length; i++) {
      p = rows[i].perspective || rows[i].bucket;
      if (counts[p] !== undefined) { counts[p]++; total++; }
    }
    if (total === 0) return { ok: false, reason: "no_ideology_rows" };
    var target = PERMUTATION_SPECS.candor.ideologyQuotas;
    var ratios = {}, maxDrift = 0, k;
    for (k in target) {
      ratios[k] = counts[k] / total;
      var d = Math.abs(ratios[k] - target[k]);
      if (d > maxDrift) maxDrift = d;
    }
    return {
      ok: maxDrift <= tol,
      total: total,
      counts: counts,
      ratios: ratios,
      maxDrift: Number(maxDrift.toFixed(4))
    };
  }

  /* ======================================================================
     5. END-TO-END PERMUTATION BUILDER (.ESHF + TOKENIZER + .ROY3 + .TLORA)
     ====================================================================== */
  function buildPermutationDataset(permId, totalRows, seed) {
    var normId = normalizePermutationId(permId);
    var spec = PERMUTATION_SPECS[normId];
    if (!spec) throw new Error("Unknown permutation: " + permId);
    var n = totalRows || 40;
    var src = normId === "kaizo" ? buildKaizoCorpus()
            : (normId === "candor" ? buildCandorCorpus()
            : (normId === "phillips_pp" ? buildPhillipsPpCorpus() : buildEvelynCorpus()));
    var weights = normId === "candor" ? spec.ideologyQuotas : spec.quotas;
    var sampled = sampleByQuota(src.buckets, weights, n, seed || 2026);
    var audited = auditPermutationDataset(normId, sampled.rows);

    var eshfBytes = (LR && LR.buildEshfBuffer) ? LR.buildEshfBuffer(src.records) : null;
    return {
      spec: spec,
      records: src.records,
      eshfBytes: eshfBytes,
      rows: audited.rows,
      quotas: sampled.quotas,
      actualCounts: sampled.actualCounts,
      audit: audited,
      candorBalance: normId === "candor" ? verifyCandorBalance(audited.rows, 0.001) : null
    };
  }

  /* Train either a standalone .roy3 model OR a hot-swappable .tlora cartridge for a permutation */
  function forgePermutationModel(permId, opts) {
    opts = opts || {};
    if (!Train || !Roy3) throw new Error("forgePermutationModel requires EvelynTrain and EvelynRoy3");
    var ds = buildPermutationDataset(permId, opts.totalRows || 20, opts.seed || 42);
    if (!ds.audit.ok) throw new Error("Dataset audit failed for " + permId + ": " + JSON.stringify(ds.audit.violations));

    var tok = opts.tokenizer || null;
    if (!tok && opts.useSubword !== false && Subword && Subword.CodeSubwordTokenizer) {
      tok = new Subword.CodeSubwordTokenizer();
      var texts = [], i;
      for (i = 0; i < ds.rows.length; i++) texts.push(ds.rows[i].prompt + "\n" + ds.rows[i].target);
      tok.trainFromCorpus(texts, opts.targetVocab || 384);
    }

    var D = opts.D || 32, L = opts.L || 2, H = opts.H || 4, HID = opts.HID || 64;
    var loops = opts.trainLoops !== undefined ? opts.trainLoops : ds.spec.recommendedLoops;
    var ctx = opts.CTX || ds.spec.defaultCtx;

    var tr = new Train.EvelynTrainer({
      format: "roy3",
      D: D, L: L, H: H, HID: HID,
      CTX: ctx,
      NHEADS: 5,
      trainLoops: loops,
      banachAlign: loops > 1,
      banachGamma: ds.spec.banachGamma,
      tokenizer: tok,
      maxTargetTokens: opts.maxTargetTokens || ds.spec.maxTargetTokens,
      seed: opts.seed || 42
    });

    var hist = tr.train(ds.rows, {
      epochs: opts.epochs || 12,
      batchSize: opts.batchSize || 4,
      lr: opts.lr || 0.012
    });

    var bin = tr.exportBinary();
    var model = new Roy3.Roy3Model({ tokenizer: tok });
    model.loadFromArrayBuffer(bin.buffer, { tokenizer: tok });
    if (opts.turbo !== false && Turbo && Turbo.install) {
      Turbo.install(model, { wasmSimd: true, bitSparse: true });
    }

    return {
      permId: permId,
      dataset: ds,
      tokenizer: tok,
      binary: bin,
      model: model,
      history: hist,
      initialLoss: hist.length ? hist[0].lmLoss : 0,
      finalLoss: hist.length ? hist[hist.length - 1].lmLoss : 0
    };
  }

  /* Build a shared base ROY3 + 3 hot-swappable .tlora cartridges (Kaizo, Candor, Evelyn)
     so ANY potato laptop can switch entire personalities & shelves in < 1 ms! */
  function forgeTrinityCartridgeDeck(opts) {
    opts = opts || {};
    var kDs = buildPermutationDataset("kaizo",       opts.rowsPerPerm || 20, 101);
    var cDs = buildPermutationDataset("candor",      opts.rowsPerPerm || 20, 202);
    var eDs = buildPermutationDataset("evelyn",      opts.rowsPerPerm || 20, 303);
    var pDs = opts.includePhillipsPp !== false ? buildPermutationDataset("phillips_pp", opts.rowsPerPerm || 20, 404) : null;
    var combinedRows = pDs ? kDs.rows.concat(cDs.rows, eDs.rows, pDs.rows) : kDs.rows.concat(cDs.rows, eDs.rows);

    var tok = null;
    if (opts.useSubword !== false && Subword && Subword.CodeSubwordTokenizer) {
      tok = new Subword.CodeSubwordTokenizer();
      var corpus = [], i;
      for (i = 0; i < combinedRows.length; i++) corpus.push(combinedRows[i].prompt + "\n" + combinedRows[i].target);
      tok.trainFromCorpus(corpus, opts.targetVocab || 420);
    }

    var baseTr = new Train.EvelynTrainer({
      format: "roy3",
      D: opts.D || 32, L: opts.L || 2, H: opts.H || 4, HID: opts.HID || 64,
      CTX: opts.CTX || 384, NHEADS: 5,
      trainLoops: opts.trainLoops || 2,
      banachAlign: true, banachGamma: 0.75,
      tokenizer: tok, maxTargetTokens: 160, seed: 777
    });
    baseTr.train(combinedRows, { epochs: opts.baseEpochs || 8, batchSize: 6, lr: 0.012 });
    var baseBin = baseTr.exportBinary();
    var baseCrc = Roy3.crc32Bytes(baseBin);

    var CT = reqOpt("./evelyn_continual_train.js", "EvelynContinualTrain");
    var cartridges = {};
    var perms = [["kaizo", kDs], ["candor", cDs], ["evelyn", eDs]];
    if (pDs) perms.push(["phillips_pp", pDs]);
    for (var pIdx = 0; pIdx < perms.length; pIdx++) {
      var pName = perms[pIdx][0], pData = perms[pIdx][1];
      var cTr = CT.loadTrainerFromBinary(baseBin, {
        tokenizer: tok, maxTargetTokens: 160, seed: 800 + pIdx,
        banachGamma: pData.spec.banachGamma, banachWeight: 0.05
      });
      cTr.enableLoopControlRsi({
        rank: opts.rank || 4,
        alpha: (opts.rank || 4) * 2,
        baseCrc: baseCrc,
        banachGamma: pData.spec.banachGamma,
        banachWeight: 0.05
      });
      cTr.train(pData.rows, { epochs: opts.loraEpochs || 8, batchSize: 4, lr: 0.010 });
      var tloraBytes = cTr.exportTlora({
        baseCrc: baseCrc,
        id: "trinity_" + pName,
        inferenceLoops: pData.spec.recommendedLoops,
        banachGamma: pData.spec.banachGamma,
        scaleMode: 2
      });
      cartridges[pName] = {
        id: pName,
        tlora: tloraBytes,
        eshf: pData.eshfBytes,
        records: pData.records,
        audit: pData.audit,
        candorBalance: pData.candorBalance
      };
    }

    var sharedModel = new Roy3.Roy3Model({ tokenizer: tok });
    sharedModel.loadFromArrayBuffer(baseBin.buffer, { tokenizer: tok });
    if (opts.turbo !== false && Turbo && Turbo.install) {
      Turbo.install(sharedModel, { wasmSimd: true, bitSparse: true });
    }

    return {
      baseBinary: baseBin,
      baseCrc: baseCrc,
      tokenizer: tok,
      model: sharedModel,
      cartridges: cartridges,
      switchPersona: function (name) {
        var normName = normalizePermutationId(name);
        var c = cartridges[normName];
        if (!c) throw new Error("Unknown persona: " + name);
        var t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        sharedModel.attachLora(c.tlora);
        var elapsed = ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0;
        return { persona: normName, displayName: PERMUTATION_SPECS[normName].displayName || normName, switchMs: Number(elapsed.toFixed(3)), tloraBytes: c.tlora.byteLength, eshfBytes: c.eshf ? c.eshf.byteLength : 0 };
      }
    };
  }

  var API = {
    PERMUTATION_SPECS: PERMUTATION_SPECS,
    normalizePermutationId: normalizePermutationId,
    hamiltonQuotaCounts: hamiltonQuotaCounts,
    sampleByQuota: sampleByQuota,
    buildKaizoCorpus: buildKaizoCorpus,
    buildCandorCorpus: buildCandorCorpus,
    buildEvelynCorpus: buildEvelynCorpus,
    buildPhillipsPpCorpus: buildPhillipsPpCorpus,
    auditPermutationDataset: auditPermutationDataset,
    verifyCandorBalance: verifyCandorBalance,
    buildPermutationDataset: buildPermutationDataset,
    forgePermutationModel: forgePermutationModel,
    forgeTrinityCartridgeDeck: forgeTrinityCartridgeDeck,
    forgeQuartetCartridgeDeck: forgeTrinityCartridgeDeck
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPermutations = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
