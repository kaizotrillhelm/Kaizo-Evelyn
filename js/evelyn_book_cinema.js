/* evelyn_book_cinema.js - Icon-driven book theater & Hybrid Painterly Book-Cinema Compiler.
   Verbatim text only. A parent supplies the translation. The engine does not invent spoken lines.
   Plain ES5, file:// and Node. Preserves all classic EvelynBookCinema APIs + adds Painterly Atlas & Chapter Compiler. */
(function (root) {
  "use strict";

  var GENRE = { narrative: "narrative", poetry: "poetry", law: "law" };

  function fnv1aLocal(str) {
    var h = 0x811c9dc5, i;
    var s = String(str || "");
    for (i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i) & 0xff;
      h = ((h * 0x01000193) >>> 0);
    }
    return h >>> 0;
  }

  function classifyGenre(text) {
    var t = String(text || "");
    if (/psalm|selah|blessed is|o lord|hallelujah|praise ye/i.test(t) && t.length < 4000) return GENRE.poetry;
    if (/begat|thou shalt|statute|genealog|cubits|ordinance/i.test(t)) return GENRE.law;
    return GENRE.narrative;
  }

  /* Alias for new compiler callers returning uppercase enum */
  function classifyPassageGenre(text) {
    var g = classifyGenre(text);
    if (g === GENRE.poetry) return "POETRY_HYMN";
    if (g === GENRE.law) return "GENEALOGY_LAW";
    return "NARRATIVE";
  }

  /* USFM: \c chapter, \v verse. OSIS: verse osisID="Book.C.V". Plain text stays parseVerses. */
  function parseUSFM(text) {
    var lines = String(text || "").split(/\r?\n/);
    var out = [], chapter = 1, book = "", i, m;
    for (i = 0; i < lines.length; i++) {
      m = /^\\id\s+([A-Za-z0-9]+)/.exec(lines[i]);
      if (m) { book = m[1]; continue; }
      m = /^\\c\s+(\d+)/.exec(lines[i]);
      if (m) { chapter = parseInt(m[1], 10); continue; }
      m = /^\\v\s+(\d+)\s+(.*)$/.exec(lines[i]);
      if (m) out.push({ book: book, chapter: chapter, verse: parseInt(m[1], 10), ref: (book ? book + " " : "") + chapter + ":" + m[1], text: m[2].trim() });
    }
    return out;
  }

  function parseOSIS(text) {
    var src = String(text || "");
    var re = /<verse\b[^>]*osisID="([^"]+)"[^>]*>([\s\S]*?)<\/verse>/g;
    var out = [], m, parts;
    while ((m = re.exec(src)) !== null) {
      parts = m[1].split(".");
      out.push({
        book: parts[0] || "",
        chapter: parseInt(parts[1] || "1", 10),
        verse: parseInt(parts[2] || "1", 10),
        ref: m[1],
        text: m[2].replace(/<[^>]+>/g, "").trim()
      });
    }
    return out;
  }

  function parseVerses(text) {
    var lines = String(text || "").split(/\r?\n/);
    var out = [], i, m, chapter = 1, verse = 1, buf = "";
    function push() {
      if (!buf.trim()) return;
      out.push({ chapter: chapter, verse: verse, ref: chapter + ":" + verse, text: buf.trim() });
      buf = "";
    }
    for (i = 0; i < lines.length; i++) {
      m = /^([A-Za-z0-9 ]+)\s+(\d+):(\d+)\s+(.*)$/.exec(lines[i]);
      if (m) {
        push();
        chapter = parseInt(m[2], 10);
        verse = parseInt(m[3], 10);
        buf = m[4];
        out.push({ book: m[1].trim(), chapter: chapter, verse: verse, ref: m[1].trim() + " " + chapter + ":" + verse, text: buf.trim() });
        buf = "";
        continue;
      }
      m = /^(\d+):(\d+)\s+(.*)$/.exec(lines[i]);
      if (m) {
        push();
        chapter = parseInt(m[1], 10);
        verse = parseInt(m[2], 10);
        out.push({ chapter: chapter, verse: verse, ref: chapter + ":" + verse, text: m[3].trim() });
        continue;
      }
      if (lines[i].trim()) buf += (buf ? " " : "") + lines[i].trim();
    }
    push();
    return out;
  }

  function parseBook(text) {
    var src = String(text || "");
    if (/\\v\s+\d+/.test(src)) return parseUSFM(src);
    if (/<verse\b/i.test(src)) return parseOSIS(src);
    return parseVerses(src);
  }

  function parseChapterUnits(rawText) {
    var raw = String(rawText || "").trim();
    if (!raw) return [];
    var parsed = parseBook(raw);
    var out = [], i;
    for (i = 0; i < parsed.length; i++) {
      out.push({
        ref: parsed[i].ref || ((parsed[i].book ? parsed[i].book + " " : "") + parsed[i].chapter + ":" + parsed[i].verse),
        text: parsed[i].text
      });
    }
    return out;
  }

  /* Every narration line must be an exact slice of the loaded source. */
  function verifyVerseFidelity(source, line) {
    var src = String(source || "");
    var bit = String(line || "").trim();
    if (!bit) return false;
    return src.indexOf(bit) >= 0;
  }

  function numbersIn(text) {
    var m = String(text || "").match(/\d+/g);
    return m || [];
  }

  /* Counts named in a beat must occur in the source chapter. */
  function verifyCounts(source, beatText) {
    var need = numbersIn(beatText), i;
    for (i = 0; i < need.length; i++) {
      if (String(source).indexOf(need[i]) < 0) return false;
    }
    return true;
  }

  function EntityLedger() {
    this.rows = {};
  }
  EntityLedger.prototype.remember = function (name, patch) {
    var key = String(name || "").toLowerCase();
    var row = this.rows[key] || { name: name };
    var k;
    for (k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) row[k] = patch[k];
    this.rows[key] = row;
    return row;
  };
  EntityLedger.prototype.get = function (name) {
    return this.rows[String(name || "").toLowerCase()] || null;
  };
  EntityLedger.prototype.ensureActor = function (name, roleHint) {
    var key = String(name || "").trim().toLowerCase();
    if (!this.rows[key]) {
      var h = fnv1aLocal(key);
      var palettes = ["#7c5836", "#3d5a73", "#6d7b47", "#8a4b38", "#5b4a72", "#9c7c44"];
      this.rows[key] = {
        id: "actor_" + key.replace(/[^a-z0-9]+/g, "_"),
        name: name,
        role: roleHint || "villager",
        garmentColor: palettes[h % palettes.length],
        trimColor: palettes[(h >>> 4) % palettes.length],
        heightScale: 0.94 + ((h >>> 8) % 12) * 0.01
      };
    }
    return this.rows[key];
  };
  EntityLedger.prototype.toJSON = function () { return this.rows; };
  EntityLedger.prototype.loadJSON = function (rows) {
    this.rows = rows || {};
    return this;
  };

  var PLACES = {
    galilee: { biome: "lake", weather: "clear", note: "fresh water, limestone hills, wooden boats" },
    wilderness: { biome: "desert", weather: "harsh_sun", note: "pale stone, little shade" },
    nineveh: { biome: "city", weather: "dry", note: "mudbrick walls" },
    golgotha: { biome: "ridge", weather: "storm", note: "rocky ridge outside a wall" }
  };

  var BUILTIN_WORLD_ATLAS = {
    galilee:    { biome: "coastal_hills", skyKey: "warm_dawn", water: "calm_lake", props: ["wooden_boat", "olive_trees", "reeds"] },
    storm_sea:  { biome: "deep_water", skyKey: "storm_slate", water: "choppy_swells", props: ["wooden_boat", "rain_sheets"] },
    wilderness: { biome: "arid_canyon", skyKey: "ochre_noon", water: "none", props: ["sandstone_ridge", "acacia_scrub"] },
    jerusalem:  { biome: "limestone_city", skyKey: "golden_dusk", water: "courtyard_well", props: ["stone_arch", "oil_lamps", "steps"] },
    garden:     { biome: "olive_grove", skyKey: "indigo_night", water: "brook", props: ["ancient_olives", "stone_wall", "lantern"] },
    nineveh:    { biome: "walled_plaza", skyKey: "dust_amber", water: "canal", props: ["mudbrick_gate", "banners"] }
  };

  var HYBRID_PAINTERLY_PRESETS = {
    storybook_watercolor: {
      geometryRig: "stylized_proportions_3d",
      lightingRig: "3_point_warm_rim",
      shaderPasses: ["soft_cel_2band", "parchment_paper_grain", "ink_contour_depth", "warm_bloom_low"],
      frameRate: 24,
      shutterAngle: 180
    },
    illuminated_fresco: {
      geometryRig: "classical_drapery_3d",
      lightingRig: "directional_chiaroscuro",
      shaderPasses: ["gouache_brush_normal", "gold_leaf_rim_accent", "linen_canvas_tooth"],
      frameRate: 24,
      shutterAngle: 172.8
    },
    solemn_nocturne: {
      geometryRig: "classical_drapery_3d",
      lightingRig: "single_oil_lamp_falloff",
      shaderPasses: ["deep_indigo_shadow_lift", "soft_charcoal_edge", "zero_slapstick_lock"],
      frameRate: 24,
      shutterAngle: 180
    }
  };

  function compileHybridPainterlyLook(presetName, isSolemn) {
    var key = isSolemn ? "solemn_nocturne" : (presetName || "storybook_watercolor");
    return HYBRID_PAINTERLY_PRESETS[key] || HYBRID_PAINTERLY_PRESETS.storybook_watercolor;
  }

  function placeCard(name) {
    var key = String(name || "").toLowerCase();
    var k;
    for (k in PLACES) if (key.indexOf(k) >= 0) return PLACES[k];
    return { biome: "plain", weather: "clear", note: "unspecified ground" };
  }

  var VERBS = [
    "walk_normal", "walk_burdened", "walk_child", "run_message", "stand_still", "kneel_pray",
    "sit_teach", "sit_ground", "break_and_hand_bread", "hand_loaves", "hand_fish", "push_pillars",
    "rise_from_tomb", "row_stormy_boat", "crowd_listen", "crowd_listen_instanced", "solemn_arms_outstretched",
    "look_up", "bow_head", "open_scroll", "close_scroll", "light_lamp", "pour_oil", "draw_water",
    "carry_jar", "lead_animal", "ride_donkey", "climb_hill", "descend_path", "enter_gate", "wait_at_door",
    "speak_quiet", "listen", "weep", "comfort", "point_road", "beckon", "turn_away", "cover_face",
    "wash_hands", "wash_feet", "anoint", "lay_hands", "lift_child", "set_down_child", "count_loaves",
    "count_fish", "cast_net", "pull_net", "steer_boat", "bail_water", "sleep", "wake", "watch_night"
  ];
  var PROPS = [
    "loaves", "fish", "basket", "boat", "oar", "net", "tomb", "boulder", "scroll", "lamp", "oil",
    "staff", "jar", "cup", "basin", "towel", "cloak", "sandals", "rope", "beam", "cross", "nails",
    "crown_thorns", "pillar", "altar", "incense", "harp", "lyre", "trumpet", "cymbal", "table",
    "bench", "mat", "cushion", "well", "bucket", "bread_oven", "millstone", "olive_press", "vine",
    "fig_tree", "palm", "stone", "sling", "sword_sheathed", "shield", "tent", "peg", "camel",
    "donkey", "sheep", "goat", "dove", "raven", "great_fish", "coin", "purse", "seal", "signet",
    "letter", "ink", "pen", "map", "star", "cloud", "fire_pillar", "bush", "rainbow", "ark",
    "door", "key", "window", "roof", "ladder", "manger", "swaddle", "myrrh", "frankincense",
    "gold_box", "spices", "linen", "crown", "ring", "chain", "yoke", "plow", "seed_bag"
  ];

  var DEFAULT_CHARTER = Object.freeze({
    ageTier: "young_child",
    depictDivineAs: "warm_radiance",
    allowInventedDialogue: false,
    solemnZeroComedyPassages: ["crucifixion", "gethsemane", "passion", "job", "lamentations"]
  });

  function defaultCharter() {
    return {
      divine: "light",
      intensity: "young-child",
      unlocked: false,
      solemnBan: ["job", "samson", "lazarus", "gethsemane", "cross", "crucifix"]
    };
  }

  /* Adult math gate. The product is not shown to the child theater. */
  function parentMath() { return { a: 12, b: 8 }; }
  function unlockCharter(charter, answer) {
    var m = parentMath();
    if (Number(answer) !== m.a * m.b) return { ok: false, reason: "pin" };
    var next = defaultCharter();
    var k;
    charter = charter || {};
    for (k in charter) if (Object.prototype.hasOwnProperty.call(charter, k)) next[k] = charter[k];
    next.unlocked = true;
    return { ok: true, charter: next };
  }

  function karaokeSpans(line) {
    var words = String(line || "").split(/\s+/), out = [], i;
    for (i = 0; i < words.length; i++) if (words[i]) out.push({ i: i, word: words[i] });
    return out;
  }

  function buildKaraokeWordTimings(narrationText, wordsPerMinute) {
    var wpm = wordsPerMinute || 125;
    var msPerWord = 60000 / wpm;
    var words = String(narrationText || "").trim().split(/\s+/).filter(Boolean);
    var cursorMs = 0, out = [], i, w, dur;
    for (i = 0; i < words.length; i++) {
      w = words[i];
      dur = Math.round(msPerWord * (/[.,;:!?]$/.test(w) ? 1.35 : 1.0));
      out.push({ word: w, startMs: cursorMs, endMs: cursorMs + dur });
      cursorMs += dur;
    }
    return { totalDurationMs: cursorMs, timings: out };
  }

  function isSolemn(text, charter) {
    var t = String(text || "").toLowerCase(), i, words = (charter && (charter.solemnBan || charter.solemnZeroComedyPassages)) || [];
    for (i = 0; i < words.length; i++) if (t.indexOf(words[i]) >= 0) return true;
    return false;
  }

  /* Four gates. A scene plays only when every gate passes. */
  function verifyScene(scene, source, charter) {
    charter = charter || defaultCharter();
    var reasons = [];
    var line = scene.line || scene.narration || "";
    if (line && !verifyVerseFidelity(source, line)) reasons.push("verbatim");
    if (!verifyCounts(source, (scene.countsText || line))) reasons.push("counts");
    if (charter.intensity === "young-child" && scene.gore) reasons.push("intensity");
    if (isSolemn(line, charter) && scene.comedy) reasons.push("reverence");
    if (scene.taste && scene.taste < 0.5) reasons.push("taste");
    return { ok: reasons.length === 0, reasons: reasons };
  }

  function verifySceneFidelity(sourceText, sceneSpec, charter) {
    var cfg = charter || DEFAULT_CHARTER;
    var errors = [];
    var normSource = String(sourceText || "").replace(/\s+/g, " ").trim();
    var normCaption = String(sceneSpec.verbatimNarration || "").replace(/\s+/g, " ").trim();
    if (!normCaption || normSource.indexOf(normCaption) === -1) {
      errors.push("VERBATIM_VIOLATION: Narration is not an exact substring of the user-provided text.");
    }
    if (!cfg.allowInventedDialogue && sceneSpec.inventedSpeech && sceneSpec.inventedSpeech.length > 0) {
      errors.push("DIALOGUE_VIOLATION: Invented character speech is forbidden by Charter.");
    }
    if (sceneSpec.isSolemn && sceneSpec.hasComicMotion) {
      errors.push("REVERENCE_VIOLATION: Comic/slapstick motion forbidden on solemn passage.");
    }
    if (cfg.ageTier === "young_child" && sceneSpec.graphicIntensity > 1) {
      errors.push("INTENSITY_VIOLATION: Exceeds young_child silhouette/shadow safety threshold.");
    }
    return { valid: errors.length === 0, errors: errors };
  }

  function compileChapterToCinema(rawChapterText, options) {
    options = options || {};
    var charter = options.charter || DEFAULT_CHARTER;
    var ledger = options.ledger || new EntityLedger();
    var units = parseChapterUnits(rawChapterText);
    var lowerAll = String(rawChapterText || "").toLowerCase();

    var solemnFlag = false, i;
    var solemnList = charter.solemnZeroComedyPassages || [];
    for (i = 0; i < solemnList.length; i++) {
      if (lowerAll.indexOf(solemnList[i]) >= 0) { solemnFlag = true; break; }
    }

    var settingKey = "galilee";
    if (/storm|waves|wind|tempest/i.test(rawChapterText)) settingKey = "storm_sea";
    else if (/desert|wilderness/i.test(rawChapterText)) settingKey = "wilderness";
    else if (/temple|city|gate/i.test(rawChapterText)) settingKey = "jerusalem";
    else if (/garden|olive/i.test(rawChapterText)) settingKey = "garden";
    else if (/nineveh/i.test(rawChapterText)) settingKey = "nineveh";

    var scenes = [], u, genre, karaoke, sceneSpec, check;
    for (i = 0; i < units.length; i++) {
      u = units[i];
      genre = classifyPassageGenre(u.text);
      karaoke = buildKaraokeWordTimings(u.text, options.wpm || 125);
      sceneSpec = {
        ref: u.ref,
        genre: genre,
        setting: BUILTIN_WORLD_ATLAS[settingKey],
        look: compileHybridPainterlyLook(options.lookPreset, solemnFlag),
        verbatimNarration: u.text,
        inventedSpeech: [],
        isSolemn: solemnFlag,
        hasComicMotion: false,
        graphicIntensity: charter.ageTier === "young_child" ? 1 : 2,
        karaoke: karaoke
      };
      check = verifySceneFidelity(rawChapterText, sceneSpec, charter);
      if (!check.valid) throw new Error("BookCinema Fidelity Gate Blocked Scene " + u.ref + ": " + check.errors.join("; "));
      scenes.push(sceneSpec);
    }
    return {
      settingKey: settingKey,
      solemnLock: solemnFlag,
      actorCount: Object.keys(ledger.rows).length,
      scenes: scenes
    };
  }

  function beatsFromVerses(verses, ledger) {
    var beats = [], i, v, genre;
    for (i = 0; i < verses.length; i++) {
      v = verses[i];
      genre = classifyGenre(v.text);
      if (ledger && v.text) ledger.remember("narrator", { lastVerse: v.chapter + ":" + v.verse });
      beats.push({
        verses: (v.book ? v.book + " " : "") + v.chapter + ":" + v.verse,
        genre: genre,
        line: v.text,
        place: placeCard(v.text),
        verbs: genre === GENRE.narrative ? ["walk_normal"] : [],
        solemn: isSolemn(v.text, defaultCharter())
      });
    }
    return beats;
  }

  function iconFor(text) {
    var t = String(text || "").toLowerCase();
    if (t.indexOf("fish") >= 0 && t.indexOf("loav") >= 0) return "loaves-fish";
    if (t.indexOf("whale") >= 0 || t.indexOf("great fish") >= 0) return "whale";
    if (t.indexOf("desert") >= 0 || t.indexOf("wilderness") >= 0) return "desert";
    if (t.indexOf("tomb") >= 0) return "tomb";
    if (t.indexOf("cross") >= 0) return "cross";
    return "scroll";
  }

  var API = {
    GENRE: GENRE,
    VERBS: VERBS,
    PROPS: PROPS,
    DEFAULT_CHARTER: DEFAULT_CHARTER,
    BUILTIN_WORLD_ATLAS: BUILTIN_WORLD_ATLAS,
    compileHybridPainterlyLook: compileHybridPainterlyLook,
    parseVerses: parseVerses,
    parseUSFM: parseUSFM,
    parseOSIS: parseOSIS,
    parseBook: parseBook,
    parseChapterUnits: parseChapterUnits,
    parentMath: parentMath,
    unlockCharter: unlockCharter,
    karaokeSpans: karaokeSpans,
    buildKaraokeWordTimings: buildKaraokeWordTimings,
    classifyGenre: classifyGenre,
    classifyPassageGenre: classifyPassageGenre,
    verifyVerseFidelity: verifyVerseFidelity,
    verifyCounts: verifyCounts,
    verifyScene: verifyScene,
    verifySceneFidelity: verifySceneFidelity,
    compileChapterToCinema: compileChapterToCinema,
    EntityLedger: EntityLedger,
    placeCard: placeCard,
    defaultCharter: defaultCharter,
    beatsFromVerses: beatsFromVerses,
    iconFor: iconFor
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynBookCinema = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
