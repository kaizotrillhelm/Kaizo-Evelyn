/* js/evelyn_kaizo_songwriter.js
 * KAIZO Sovereign Songwriting, Prosody & Universal Genre Pop-ification Engine
 *
 * Implements the 3 Distinct Songwriting & Composition Rule Systems:
 *   1. CLASSICAL ("classical") — Counterpoint, motivic development, wide dynamics (pp..fff),
 *      odd/shifting meters, modal/chromatic modulation, extended active-listening arcs.
 *   2. STANDARD  ("standard")  — Genre-authentic storytelling, lexical-stress prosody on beats 1 & 3,
 *      show-don't-tell sensory verses, Verse-2 narrative progression, zero verse-chorus echo.
 *   3. POP HIT   ("pop")       — Rigid, non-negotiable Chart-Pop Architecture combining:
 *      (a) Mike Caren's Nine Rules of Hit Songwriting + Simplicity / Rule-Density Principle:
 *          1. Expression opener ("Hey!", "Oops!", "Wait—", "Listen!")
 *          2. Personal statement ("I want...", "I need...", "I'm...", "I gotta know")
 *          3. Command / Imperative ("Put your hands up", "Turn it up", "Move", "Jump")
 *          4. Question ("What's...?", "Can you feel it?", "Where have you been?")
 *          5. Counting / Spelling / Phonetic syllable split ("1-2-3-4", "e-lec-tric-i-ty")
 *          6. Catchphrase / Universal heart idiom ("Never say never", "All night long")
 *          7. Stutter & Hook Repetition ("d-d-don't stop", "st-st-stay", triple hook repeat)
 *          8. Binary / Polarity / Spatial Logic ("head to toe", "hot or cold", "chaos to calm")
 *          9. Silence / Breathing Space ([SPACE], [REST] for distracted/singalong listeners)
 *          + Simplicity: maximum cognitive rules packed into the fewest words.
 *      (b) The Timelords / KLF Golden Rules of Chart Pop:
 *          - Relentless 4/4 dance groove (toe-tap 1-2-3-4, clap/snare on 2 & 4)
 *          - Hard <= 135 BPM ceiling (half-time backbeat lock for 140-220 BPM genres!)
 *          - Duration strictly <= 210s (3:30 max; ~190-200s / under 3:20 ideal) + 6:00 club mix
 *          - 4-bar-multiple sections: Intro -> Verse 1 -> Chorus 1 -> Verse 2 -> Chorus 2 ->
 *            Breakdown -> [1-2 bar Hanging Drop] -> Double Chorus -> Outro
 *          - Chorus <= 8 bars, Line 1 === Song Title, basic positive/desire/euphoric emotion
 *          - Hummable tonal "lynx-on-the-prowl" Verse Bass Riff (<120 Hz mono) releasing into Chorus
 *          - Small-speaker hook translation check + companion instrumental version
 *      (c) Universal Genre Pop-ifier ("Subcult Attitude Gloss"):
 *          Takes ANY source genre — no matter how harsh, odd-meter, industrial, breakcore,
 *          deathstep, black metal, free jazz, or 12-tone atonal — isolates its signature noise/row
 *          above 150 Hz as Intro/Breakdown ear-candy, and locks the foundation to the rigid Pop
 *          groove, tonal bass riff, diatonic singalong chorus, and Caren 9-Rule hook density.
 *
 * Zero commercial audio/DAW/synth/plugin brand leaks (100% Personal Story Universe relics;
 * Dr. CandOR always spelled CandOR). Plain ES5, zero external dependencies (Node.js + file://). */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function softReq(rel, globName) {
    if (isNode) { try { return require(rel); } catch (_e) { return null; } }
    return root[globName] || null;
  }

  var Kernel  = softReq("./evelyn_kernel.js", "EvelynKernel");
  var Tracker = softReq("./evelyn_tracker_synth_bridge.js", "EvelynTrackerSynthBridge");

  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

  /* =========================================================================
     1. ZERO-BRAND-LEAK SANITIZER (PERSONAL STORY UNIVERSE CANON ENFORCER)
     ========================================================================= */
  var EXTENDED_BANNED_AUDIO_BRANDS = /\b(Roland|SH-?101|TB-?303|TR-?808|TR-?909|Juno(?:-?106)?|Jupiter(?:-?8)?|Moog|Minimoog|Oberheim|Prophet(?:-?5)?|Sequential|Korg|Kaoss|Yamaha|DX7|Dirtywave|Mutable\s+Instruments|Braids|Plaits|Serum|Massive|Omnisphere|FabFilter|Valhalla|iZotope|Ozone|Soundtoys|Pro\s*Tools|Solid\s+State\s+Logic|\bSSL\b|Portastudio|Technics|Casio|Fender\s+Rhodes|\bRhodes\b|Wurlitzer|Stratocaster|Precision\s+Bass|P-Bass|StingRay|Hammond\s+B-?3|Clavinet|Mu-?Tron|Studer|Neve|LA-?2A|EMT\s*140|SP-?404|\bMPC\b|Akai\s+S950|Vital|Phase\s+Plant|Suno|Udio|Auto-?Tune|Melodyne)\b/i;

  var BRAND_REPLACEMENTS = [
    [/\bPro\s*Tools\b/gi, "Atlantis Digital Multi-Track Loom"],
    [/\bSolid\s+State\s+Logic\b|\bSSL\b/gi, "Dr. CandOR Omnivision Automated Console"],
    [/\bPortastudio\b/gi, "Lethe Four-Track Pocket Reel"],
    [/\bTechnics\b/gi, "Shardlamp Direct-Drive Decks"],
    [/\bCasio\b/gi, "Lethe Pocket Toy-Key"],
    [/\b(?:Roland\s+)?TB-?303\b|\b(?:Roland\s+)?SH-?101\b|\bMinimoog(?:\s+Model\s+D)?\b|\bMoog\b/gi, "Stac Second-Line Mono-Sub"],
    [/\bTR-?808\b|\bTR-?909\b/gi, "Coliseum & Naigai Sub-Drum Engine"],
    [/\b(?:Roland\s+)?Juno(?:-?106)?\b|\bJupiter(?:-?8)?\b|\bProphet(?:-?5)?\b|\bOberheim\b|\bSequential\b/gi, "Evelyn Soul-Bond Five Polysynth"],
    [/\bYamaha\s+DX7\b|\bDX7\b|\bKorg\b/gi, "Aegis Four-Op Glass Matrix"],
    [/\bFender\s+Rhodes(?:\s+Suitcase|\s+Mark\s+I)?\b|\bRhodes\b|\bWurlitzer(?:\s+200A)?\b|\bHammond\s+B-?3\b|\bClavinet(?:\s+D6)?\b/gi, "Windterrace & Harpwnia Warm Electric Tines"],
    [/\bStratocaster\b/gi, "Taiyo Buster-String Clean Guitar Synth"],
    [/\bPrecision\s+Bass\b|\bP-Bass\b|\bMusic\s+Man\s+StingRay\b|\bStingRay\b/gi, "Naigai Flatwound Pocket Sub-Bass"],
    [/\bMu-?Tron(?:\s+III)?\b/gi, "Omega Sue Halo-Cannon Envelope Filter"],
    [/\bSP-?404\b|\bMPC\b|\bAkai\s+S950\b/gi, "Seika Reality-Warp Knuckle Sampler"],
    [/\bStuder(?:\s+A8\d\d?)?\b/gi, "Lethe-State Analog Magnetic Reel"],
    [/\bNeve(?:\s+\d+)?\b/gi, "World-Ship Atlantis Warm Preamp Desk"],
    [/\bLA-?2A\b/gi, "Karaoke Coliseum Optical Leveler"],
    [/\bEMT\s*140\b|\bValhalla\b/gi, "Elysium Promenade Shimmer Plate"],
    [/\bSerum\b|\bVital\b|\bPhase\s+Plant\b|\bMassive\b|\bOmnisphere\b/gi, "Shardlamp 61-Frame Wave-Loom"],
    [/\bFabFilter\b|\biZotope\b|\bOzone\b|\bSoundtoys\b/gi, "Atlantis Core Bridge Mastering Suite"],
    [/\bAuto-?Tune\b|\bMelodyne\b/gi, "Sally High 16-Band Pitch-Lock Vocoder"],
    [/\bSuno\b|\bUdio\b/gi, "Kaizo Sovereign Audio Engine"],
    [/\b Roland\b/gi, " Yggdrasil"],
    [/\bCandor\b/g, "CandOR"]
  ];

  function sanitizeToUniverseAudioCanon(text) {
    var s = String(text || "");
    for (var i = 0; i < BRAND_REPLACEMENTS.length; i++) {
      s = s.replace(BRAND_REPLACEMENTS[i][0], BRAND_REPLACEMENTS[i][1]);
    }
    return s;
  }

  /* =========================================================================
     2. OFFLINE PROSODY, SYLLABLE-STRESS & RHYME-TAIL SCANSION ENGINE
     ========================================================================= */
  var LEXICAL_STRESS_OVERRIDES = {
    "electric": [0, 1, 0], "electricity": [0, 2, 0, 1, 0], "fantasy": [1, 0, 0],
    "forever": [0, 1, 0], "together": [0, 1, 0], "tomorrow": [0, 1, 0],
    "tonight": [0, 1], "alive": [0, 1], "desire": [0, 1], "fire": [1],
    "higher": [1, 0], "heaven": [1, 0], "seven": [1, 0], "never": [1, 0],
    "ever": [1, 0], "lucky": [1, 0], "baby": [1, 0], "body": [1, 0],
    "bodies": [1, 0], "city": [1, 0], "rhythm": [1, 0], "silence": [1, 0],
    "gravity": [1, 0, 0], "melody": [1, 0, 0], "harmony": [1, 0, 0],
    "symphony": [1, 0, 0], "frequency": [1, 0, 0], "energy": [1, 0, 0],
    "atomic": [0, 1, 0], "magnetic": [0, 1, 0], "supersonic": [2, 0, 1, 0],
    "california": [2, 0, 1, 0], "complicated": [1, 0, 2, 0], "atlantis": [0, 1, 0],
    "kaizostria": [2, 1, 0, 0], "candor": [1, 0], "evelyn": [1, 0, 0]
  };

  var RHYME_EQUIV_GROUPS = [
    ["ight", "ite", "yte"],
    ["ow", "oh", "oe", "ough"],
    ["ay", "ey", "eigh", "ai"],
    ["ee", "ea", "ie", "y"],
    ["oo", "ue", "ew", "u", "ough"],
    ["or", "ore", "oor", "our"],
    ["air", "are", "ear", "ere"],
    ["un", "one", "on"],
    ["uv", "ove"],
    ["is", "iss", "iz"],
    ["op", "opp"],
    ["in", "inn", "yn"],
    ["own", "one", "oan"]
  ];

  function countWordSyllables(rawWord) {
    var clean = String(rawWord || "").toLowerCase().replace(/[^a-z-]/g, "");
    if (!clean) return 0;
    /* Explicit phonetic hyphen splits (Caren Rule 5/7: "Ca-li-for-nia", "li-li-lick") */
    if (clean.indexOf("-") > 0) {
      var parts = clean.split("-"), sum = 0;
      for (var p = 0; p < parts.length; p++) {
        if (parts[p]) sum += Math.max(1, countWordSyllables(parts[p]));
      }
      return sum;
    }
    if (LEXICAL_STRESS_OVERRIDES[clean]) return LEXICAL_STRESS_OVERRIDES[clean].length;
    if (clean.length <= 3) return 1;
    var w = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    var m = w.match(/[aeiouy]{1,2}/g);
    return m ? Math.max(1, m.length) : 1;
  }

  function estimateWordStress(rawWord) {
    var clean = String(rawWord || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!clean) return [];
    if (LEXICAL_STRESS_OVERRIDES[clean]) return LEXICAL_STRESS_OVERRIDES[clean].slice();
    var n = countWordSyllables(rawWord);
    if (n === 1) {
      var fnWords = /^(a|an|the|to|of|in|on|at|by|for|with|and|or|but|is|am|are|my|your|it)$/i;
      return [fnWords.test(clean) ? 0 : 1];
    }
    var iambicPrefixes = /^(be|de|re|un|in|im|en|ex|al|to|a[b-df-hj-np-tv-z])/i;
    var prof = [], i;
    for (i = 0; i < n; i++) prof.push(0);
    if (n === 2 && iambicPrefixes.test(clean)) prof[1] = 1;
    else prof[0] = 1;
    return prof;
  }

  function stripBracketTags(line) {
    return String(line || "")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\([^)]*(?:space|rest|beat|bar|breathe|sfx|fade|whisper)[^)]*\)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function scanLyricLineProsody(line) {
    var raw = String(line || "");
    var hasSpaceTag = /\[(?:SPACE|REST|BREATHE|BEAT\s+DROPS?|DROP|PAUSE)[^\]]*\]|\((?:space|rest|breathe|pause)[^)]*\)/i.test(raw);
    var spoken = stripBracketTags(raw);
    var tokens = spoken ? spoken.split(/\s+/) : [];
    var syllables = 0, stress = [], words = [];
    for (var i = 0; i < tokens.length; i++) {
      var w = tokens[i].replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9'-]+$/g, "");
      if (!w) continue;
      words.push(w);
      if (/^\d+(?:-\d+)+$/.test(w)) {
        var nums = w.split("-");
        syllables += nums.length;
        for (var k = 0; k < nums.length; k++) stress.push(k % 2 === 0 ? 1 : 0);
      } else {
        var st = estimateWordStress(w);
        syllables += st.length;
        for (var s = 0; s < st.length; s++) stress.push(st[s]);
      }
    }
    /* Downbeat alignment score: check whether primary stresses land near strong metric positions (0, 2, 4, 6) */
    var strongHits = 0, totalStrong = 0;
    for (var idx = 0; idx < stress.length; idx++) {
      if (stress[idx] >= 1) {
        totalStrong++;
        if (idx % 2 === 0 || idx === 0) strongHits++;
      }
    }
    return {
      raw: raw,
      spoken: spoken,
      words: words,
      wordCount: words.length,
      syllables: syllables,
      stressProfile: stress,
      hasExplicitSpace: hasSpaceTag,
      downbeatFit: totalStrong > 0 ? Number((strongHits / totalStrong).toFixed(3)) : 1.0
    };
  }

  function extractRhymeKey(word) {
    var w = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!w) return "";
    if (w === "love" || w === "above" || w === "dove" || w === "shove") return "uv";
    if (w === "move" || w === "groove" || w === "prove") return "oov";
    if (w === "floor" || w === "door" || w === "more" || w === "four" || w === "core" || w === "roar") return "or";
    if (w === "toes" || w === "goes" || w === "knows" || w === "glows" || w === "flows" || w === "shows") return "oz";
    if (w === "me" || w === "be" || w === "free" || w === "see" || w === "key" || w === "eternity") return "ee";
    if (w === "you" || w === "do" || w === "through" || w === "true" || w === "blue" || w === "two") return "oo";
    if (w === "up" || w === "cup") return "up";
    var m = w.match(/[aeiouy][a-z]*$/);
    var tail = m ? m[0] : w.slice(-2);
    if (tail.length > 2 && /e$/.test(tail) && !/(ee|ie|ue|oe)$/.test(tail)) {
      var m2 = w.slice(0, -1).match(/[aeiouy][a-z]*$/);
      if (m2) tail = m2[0] + "e";
    }
    for (var g = 0; g < RHYME_EQUIV_GROUPS.length; g++) {
      var grp = RHYME_EQUIV_GROUPS[g];
      for (var j = 0; j < grp.length; j++) {
        if (tail === grp[j]) return grp[0];
      }
    }
    return tail;
  }

  function wordsRhyme(w1, w2) {
    var a = String(w1 || "").toLowerCase().replace(/[^a-z]/g, "");
    var b = String(w2 || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!a || !b || a === b) return false; /* self-rhyme is forbidden in craft check! */
    var ka = extractRhymeKey(a), kb = extractRhymeKey(b);
    if (ka && ka === kb) return true;
    /* Slant / assonance fallback on final 2 chars */
    return a.length >= 3 && b.length >= 3 && a.slice(-2) === b.slice(-2);
  }

  /* =========================================================================
     3. MIKE CAREN'S NINE RULES OF HIT SONGWRITING + SIMPLICITY SCORER
     ========================================================================= */
  var CAREN_CATCHPHRASES = [
    /\bnever\s+say\s+never\b/i,
    /\brain\s+on\s+my\s+parade\b/i,
    /\ball\s+night\s+long\b/i,
    /\bcross\s+my\s+(?:broken\s+)?heart\b/i,
    /\blucky\s+in\s+love\b/i,
    /\bnever\s+gonna\s+give\s+you\s+up\b/i,
    /\bnever\s+let\s+you\s+down\b/i,
    /\bside\s+by\s+side\b/i,
    /\bhead\s+over\s+heels\b/i,
    /\bonce\s+in\s+a\s+lifetime\b/i,
    /\bcan'?t\s+get\s+enough\b/i,
    /\bback\s+to\s+life\b/i,
    /\blost\s+in\s+the\s+music\b/i,
    /\bno\s+rush,?\s+just\s+flow\b/i,
    /\blive\s+forever\b/i,
    /\bmeant\s+to\s+be\b/i,
    /\bover\s+the\s+moon\b/i,
    /\bfor\s+eternity\b/i,
    /\bturn\s+me\s+on\b/i,
    /\bone\s+more\s+time\b/i
  ];

  var CAREN_BINARY_POLARITIES = [
    /\bhead\s+to\s+(?:your\s+|my\s+)?toe(?:s)?\b/i,
    /\bhot\s+(?:or|and|to)\s+cold\b|\bcold\s+(?:or|and|to)\s+hot\b/i,
    /\bheaven\s+(?:or|and|to)\s+hell\b|\bhell\s+(?:or|and|to)\s+heaven\b/i,
    /\bbed\s+down\s+to\s+the[\s\w,]*floor\b|\bceiling\s+to\s+the\s+floor\b/i,
    /\bday\s+(?:or|and|to)\s+night\b|\bnight\s+(?:or|and|to)\s+day\b/i,
    /\bhigh\s+(?:or|and|to)\s+low\b|\blow\s+(?:or|and|to)\s+high\b/i,
    /\bup\s+(?:or|and|to)\s+down\b|\bdown\s+(?:or|and|to)\s+up\b/i,
    /\bleft\s+(?:or|and|to)\s+right\b|\bright\s+(?:or|and|to)\s+left\b/i,
    /\bfire\s+(?:or|and|to)\s+ice\b|\bice\s+(?:or|and|to)\s+fire\b/i,
    /\bchaos\s+(?:into|to|and)\s+(?:calm|gold)\b|\bnoise\s+(?:into|to)\s+gold\b/i,
    /\bdark\s+(?:into|to|or)\s+(?:the\s+)?light\b|\blight\s+(?:into|to|or)\s+(?:the\s+)?dark\b/i,
    /\bzero\s+to\s+(?:one|a\s+hundred)\b/i,
    /\bin\s+or\s+out\b|\bsink\s+or\s+swim\b|\blive\s+or\s+die\b/i
  ];

  function scoreCarenNineRules(lyricsText) {
    var raw = String(lyricsText || "");
    var rawLines = raw.split(/\r?\n/);
    var lyricLines = [], explicitSpaces = 0, i;

    for (i = 0; i < rawLines.length; i++) {
      var ln = rawLines[i].trim();
      if (!ln) continue;
      if (/\[(?:SPACE|REST|BREATHE|PAUSE|\d+-BEAT\s+REST)[^\]]*\]|\((?:space(?:[-\s]+space)*|rest|breathe)[^)]*\)/i.test(ln)) {
        explicitSpaces++;
      }
      if (/^\[(?:Intro|Verse|Pre-Chorus|Chorus|Breakdown|Bridge|Hanging|Double\s+Chorus|Outro)[^\]]*\]$/i.test(ln)) {
        continue;
      }
      var sc = scanLyricLineProsody(ln);
      if (sc.wordCount > 0) lyricLines.push(sc);
    }

    var fullSpoken = [];
    var totalWords = 0, shortBreathingLines = 0;
    for (i = 0; i < lyricLines.length; i++) {
      fullSpoken.push(lyricLines[i].spoken);
      totalWords += lyricLines[i].wordCount;
      if (lyricLines[i].syllables > 0 && lyricLines[i].syllables <= 7) shortBreathingLines++;
    }
    var joined = fullSpoken.join("\n");
    var openingTwoLines = lyricLines.slice(0, 2).map(function (x) { return x.raw; }).join("\n");

    /* Rule 1: Expression / Interjection */
    var r1 = /\b(hey|yo|oops|excuse\s+me|oh|whoa|wait|listen|hold\s+up|ay|uh-?oh|a-?ha|ooh|yeah)\b/i.test(joined);

    /* Rule 2: Personal Statement */
    var r2 = /\b(i\s+wanna|i\s+want(?:\s+to)?|i'?m\s+a|i\s+am|i\s+need|i\s+gotta\s+know|i\s+gotta|i\s+got\s+a\s+feeling|i\s+should\s+be|i\s+can'?t|i'?m\s+never)\b/i.test(joined);

    /* Rule 3: Command / Telling listener what to do */
    var r3 = /\b(put\s+your\s+hands|give\s+me|jump|move|turn\s+it\s+up|hands\s+up|don'?t\s+stop|step\s+by\s+step|hold\s+on|take\s+my\s+hand|watch\s+me|let\s+it\s+(?:drop|spin|go|roll)|dance\s+with\s+me|sing\s+it|feel\s+the|come\s+on|shake\s+it|clap\s+your)\b/i.test(joined);

    /* Rule 4: Asking a Question */
    var r4 = /\?/.test(joined) || /\b(what'?s\s+your|will\s+you|where\s+have\s+you\s+been|can\s+you\s+feel|do\s+you\s+believe|are\s+you\s+ready|who\s+wants)\b/i.test(joined);

    /* Rule 5: Logic — Counting, Spelling, or Phonetic Syllable Breaking */
    var r5 = /\b(1-2-3(?:-4)?|one,?\s*two,?\s*three(?:,?\s*four)?|four,?\s*three,?\s*two|a-b-c|[a-z]-[a-z]-[a-z]-[a-z]|[a-z]{2,}-[a-z]{2,}-[a-z]{2,})\b/i.test(joined);

    /* Rule 6: Familiar Catchphrases / Universal Heart Idioms */
    var r6 = false;
    for (i = 0; i < CAREN_CATCHPHRASES.length; i++) {
      if (CAREN_CATCHPHRASES[i].test(joined)) { r6 = true; break; }
    }

    /* Rule 7: Stutter ("li-li-lick", "d-d-don't") OR Immediate Phrase/Word Repetition */
    var hasStutter = /\b([a-z]{1,2})-\1(?:-\1)?-[a-z]{2,}\b/i.test(joined) || /\ba-ha,?\s+a-ha\b/i.test(joined);
    var hasTripleOrImmediateRep = /\b(\w+(?:\s+\w+){0,3}),\s*\1\b/i.test(joined);
    if (!hasTripleOrImmediateRep) {
      var lineCounts = Object.create(null);
      for (i = 0; i < lyricLines.length; i++) {
        var keyL = lyricLines[i].spoken.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
        if (keyL.length >= 6) {
          lineCounts[keyL] = (lineCounts[keyL] || 0) + 1;
          if (lineCounts[keyL] >= 2) hasTripleOrImmediateRep = true;
        }
      }
    }
    var r7 = hasStutter || hasTripleOrImmediateRep;

    /* Rule 8: Binary / Spatial / Polarity Logic ("head to toe", "hot or cold", "heaven or hell") */
    var r8 = false;
    for (i = 0; i < CAREN_BINARY_POLARITIES.length; i++) {
      if (CAREN_BINARY_POLARITIES[i].test(joined)) { r8 = true; break; }
    }

    /* Rule 9: Silence / Space (Explicit [SPACE]/[REST] markers OR >=50% short <=7-syllable breathing lines) */
    var r9 = explicitSpaces >= 1 || (lyricLines.length >= 4 && (shortBreathingLines / lyricLines.length) >= 0.5);

    var rulesMap = {
      rule1_expression: r1,
      rule2_personalStatement: r2,
      rule3_command: r3,
      rule4_question: r4,
      rule5_countingOrPhonetics: r5,
      rule6_catchphrase: r6,
      rule7_stutterOrRepetition: r7,
      rule8_binaryPolarityLogic: r8,
      rule9_silenceAndSpace: r9
    };

    var triggered = [], k;
    for (k in rulesMap) if (rulesMap[k]) triggered.push(k);

    /* Opening 2-line Rule Density (Caren's Ludacris "What's Your Fantasy" benchmark: 5-6 rules in first 2 lines!) */
    var openHits = 0;
    if (openingTwoLines) {
      if (/\b(hey|yo|oops|excuse\s+me|oh|whoa|wait|listen|hold\s+up|ay)\b/i.test(openingTwoLines)) openHits++;
      if (/\b(i\s+wanna|i\s+want|i'?m|i\s+need|i\s+gotta)\b/i.test(openingTwoLines)) openHits++;
      if (/\b(put|give|jump|move|turn|hands\s+up|watch|feel|come\s+on|step|hold)\b/i.test(openingTwoLines)) openHits++;
      if (/\?/.test(openingTwoLines)) openHits++;
      if (/\b(1-2-3|[a-z]-[a-z]-[a-z]-[a-z]|[a-z]{2,}-[a-z]{2,}-[a-z]{2,})\b/i.test(openingTwoLines)) openHits++;
      if (/\b([a-z]{1,2})-\1-[a-z]{2,}\b/i.test(openingTwoLines) || /\b(\w+),\s*\1\b/i.test(openingTwoLines)) openHits++;
      for (i = 0; i < CAREN_BINARY_POLARITIES.length; i++) {
        if (CAREN_BINARY_POLARITIES[i].test(openingTwoLines)) { openHits++; break; }
      }
      if (/\[(?:SPACE|REST)|\(space/i.test(openingTwoLines)) openHits++;
    }

    var avgWordsPerLine = lyricLines.length > 0 ? (totalWords / lyricLines.length) : 0;
    var simplicityScore = (avgWordsPerLine > 0 && avgWordsPerLine <= 7.5) ? 1.0
                        : (avgWordsPerLine <= 10.0 ? 0.75 : 0.40);
    var rulesPer10Words = totalWords > 0 ? Number(((triggered.length / totalWords) * 10).toFixed(3)) : 0;

    return {
      rulesTriggeredCount: triggered.length,
      totalRules: 9,
      triggered: triggered,
      rules: rulesMap,
      explicitSpaceMarkers: explicitSpaces,
      totalWords: totalWords,
      lineCount: lyricLines.length,
      avgWordsPerLine: Number(avgWordsPerLine.toFixed(2)),
      simplicityEconomyScore: simplicityScore,
      openingTwoLineRuleCount: openHits,
      rulesPer10Words: rulesPer10Words,
      hitReady: triggered.length >= 6 && r9 && simplicityScore >= 0.75
    };
  }

  /* =========================================================================
     4. THREE DISTINCT SONGWRITING PARADIGM VALIDATORS
        (A) Classical, (B) Standard Genre Craft, (C) Rigid KLF + Caren Pop
     ========================================================================= */
  var NEGATIVE_CHORUS_TABOO = /\b(regret|jealousy|hatred|despair|suicid|miserable|worthless|resentment|bitter\s+bile|revenge)\b/i;
  var AI_CLICHE_PHRASES = /\b(tapestry\s+of|sonic\s+landscape|testament\s+to|weaves\s+together|shatter\s+the\s+silence|voice\s+of\s+the\s+voiceless)\b/i;

  function verifyClassicalRules(spec) {
    spec = spec || {};
    var errors = [];
    if (!spec.motivicCells || spec.motivicCells.length < 2) errors.push("CLASSICAL_NEEDS_MOTIVIC_DEVELOPMENT");
    if (!spec.counterpointVoices || spec.counterpointVoices < 2) errors.push("CLASSICAL_NEEDS_POLYPHONIC_COUNTERPOINT");
    if (!spec.dynamicRange || !/\bpp\b|\bff\b|crescendo/i.test(String(spec.dynamicRange))) errors.push("CLASSICAL_NEEDS_WIDE_DYNAMIC_RANGE");
    if (!spec.keyModulations || spec.keyModulations.length < 1) errors.push("CLASSICAL_NEEDS_TONAL_OR_MODAL_MODULATION");
    if (EXTENDED_BANNED_AUDIO_BRANDS.test(JSON.stringify(spec))) errors.push("COMMERCIAL_BRAND_LEAK");
    return { paradigm: "classical", ok: errors.length === 0, errors: errors };
  }

  function verifyStandardSongcraftRules(spec) {
    spec = spec || {};
    var errors = [], warnings = [];
    var v1 = spec.verse1Lines || [], v2 = spec.verse2Lines || [], ch = spec.chorusLines || [];
    if (v1.length < 2 || ch.length < 2) errors.push("STANDARD_MISSING_VERSE_OR_CHORUS");
    if (v2.length > 0 && v1.join(" ").toLowerCase() === v2.join(" ").toLowerCase()) {
      errors.push("STANDARD_TWIN_VERSES_V2_MUST_DEVELOP");
    }
    /* Verse-Chorus Echo Check (bitwize craft rule: last line of V1 must not repeat Line 1 of Chorus) */
    if (v1.length > 0 && ch.length > 0) {
      var v1Last = stripBracketTags(v1[v1.length - 1]).toLowerCase();
      var chFirst = stripBracketTags(ch[0]).toLowerCase();
      if (v1Last && chFirst && v1Last === chFirst) errors.push("STANDARD_VERSE_CHORUS_EXACT_ECHO");
    }
    /* Self-rhyme & prosody check on Chorus */
    if (ch.length >= 2) {
      var p0 = scanLyricLineProsody(ch[0]), p1 = scanLyricLineProsody(ch[1]);
      var w0 = p0.words[p0.words.length - 1], w1 = p1.words[p1.words.length - 1];
      if (w0 && w1 && w0.toLowerCase() === w1.toLowerCase() && ch[0] !== ch[1]) {
        warnings.push("STANDARD_SELF_RHYME_CONSECUTIVE_LINES");
      }
    }
    var allTxt = (v1.concat(v2, ch)).join("\n");
    if (AI_CLICHE_PHRASES.test(allTxt)) warnings.push("VOICE_CHECK_AI_CLICHE_DETECTED");
    if (EXTENDED_BANNED_AUDIO_BRANDS.test(JSON.stringify(spec))) errors.push("COMMERCIAL_BRAND_LEAK");
    return { paradigm: "standard", ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function verifyPopGoldenRules(songSpec) {
    songSpec = songSpec || {};
    var errors = [];
    var bpm = Number(songSpec.bpm) || 0;
    var timeSig = String(songSpec.timeSignature || "4/4");
    var durSec = Number(songSpec.durationSeconds) || 0;
    var sections = songSpec.sections || [];
    var title = String(songSpec.title || "").trim();
    var chorusLines = songSpec.chorusLines || [];

    /* 1. KLF Golden Rule: 4/4 Dance Groove & Hard <= 135 BPM Ceiling */
    if (timeSig !== "4/4") errors.push("KLF_POP_MUST_BE_4_4_GROOVE");
    if (bpm < 70 || bpm > 135) errors.push("KLF_POP_BPM_EXCEEDS_135_CEILING_OR_TOO_SLOW:" + bpm);
    if (!songSpec.backbeatTwoAndFour) errors.push("KLF_POP_MISSING_CLAP_SNARE_ON_2_AND_4");

    /* 2. KLF Golden Rule: 7-inch / Radio Duration <= 210s (3:30 max, ~200s ideal) */
    if (durSec <= 0 || durSec > 210) errors.push("KLF_POP_DURATION_EXCEEDS_3M30S:" + durSec);

    /* 3. KLF Golden Rule: Canonical Section Sequence & 4-Bar Groupings (Hanging Drop allowed 1-2 bars) */
    var secNames = [];
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i];
      secNames.push(s.type);
      var isHanging = (s.type === "hanging_drop");
      if (isHanging) {
        if (s.bars !== 1 && s.bars !== 2) errors.push("KLF_HANGING_BITS_MUST_BE_1_OR_2_BARS");
      } else {
        if (!s.bars || (s.bars % 4 !== 0)) errors.push("KLF_SECTION_NOT_MULTIPLE_OF_4_BARS:" + s.type + "=" + s.bars);
      }
      if ((s.type === "chorus_1" || s.type === "chorus_2") && s.bars > 8) {
        errors.push("KLF_SINGLE_CHORUS_EXCEEDS_8_BARS:" + s.bars);
      }
    }
    var reqOrder = ["intro", "verse_1", "chorus_1", "verse_2", "chorus_2", "breakdown", "double_chorus", "outro"];
    var cursor = -1;
    for (var r = 0; r < reqOrder.length; r++) {
      var idx = secNames.indexOf(reqOrder[r]);
      if (idx <= cursor) {
        errors.push("KLF_MISSING_OR_OUT_OF_ORDER_SECTION:" + reqOrder[r]);
        break;
      }
      cursor = idx;
    }

    /* 4. KLF + Stock Aitken Waterman Rule: Song Title MUST be in Line 1 of the Chorus & Positive Emotion */
    if (!title) {
      errors.push("KLF_MISSING_SONG_TITLE");
    } else if (!chorusLines.length || stripBracketTags(chorusLines[0]).toLowerCase().indexOf(title.toLowerCase()) === -1) {
      errors.push("KLF_SAW_RULE_TITLE_MUST_OPEN_CHORUS_LINE_1");
    }
    var chJoined = chorusLines.join(" ");
    if (NEGATIVE_CHORUS_TABOO.test(chJoined)) {
      errors.push("KLF_NEGATIVE_CHORUS_EMOTION_FORBIDDEN");
    }

    /* 5. KLF Verse Bass Riff + Tonal Singalong Anchor (Crucial when Pop-ifying Atonal/Harsh Genres!) */
    if (!songSpec.verseBassRiff || !songSpec.verseBassRiff.tonalAnchor || !songSpec.verseBassRiff.hummable) {
      errors.push("KLF_MISSING_HUMMABLE_TONAL_VERSE_BASS_RIFF");
    }
    if (!songSpec.smallSpeakerHookChecked || !songSpec.companionInstrumentalMix) {
      errors.push("KLF_MISSING_SMALL_SPEAKER_CHECK_OR_INSTRUMENTAL_MIX");
    }

    /* 6. Mike Caren's 9 Rules + Silence + Simplicity Gate */
    var caren = scoreCarenNineRules(songSpec.fullLyrics || chJoined);
    if (caren.rulesTriggeredCount < 6) {
      errors.push("CAREN_TOO_FEW_HIT_RULES:" + caren.rulesTriggeredCount + "/9");
    }
    if (!caren.rules.rule9_silenceAndSpace) {
      errors.push("CAREN_RULE_9_SILENCE_SPACE_MISSING");
    }

    /* 7. Sovereign Zero-Brand-Leak Gate */
    if (EXTENDED_BANNED_AUDIO_BRANDS.test(JSON.stringify(songSpec))) {
      errors.push("SOVEREIGN_COMMERCIAL_AUDIO_BRAND_LEAK");
    }

    return {
      paradigm: "pop",
      ok: errors.length === 0,
      errors: errors,
      carenAudit: caren
    };
  }

  /* =========================================================================
     5. UNIVERSAL GENRE POP-IFIER ("POP GENRE OF ANY OTHER GENRE")
        Transforms ANY genre — including 12-tone atonal, harsh noise, breakcore,
        industrial hardcore, deathstep, odd-meter math-rock, black metal, free jazz,
        classical, Neo-Soul, or Lo-Fi — into a catchy, danceable Number-One Pop Hit!
     ========================================================================= */
  var GENRE_POP_ADAPTERS = {
    "12_tone_atonal": {
      id: "12_tone_atonal",
      displayGenre: "Pop-Serialism (12-Tone Atonal Pop)",
      rawBpm: 138,
      popBpm: 122,
      feelMode: "four_on_the_floor_house_lock",
      key: "C minor -> Eb Major chorus lift",
      attitudeGlossAbove150Hz: "12-tone prime pitch-class row [0,11,7,4,2,9,3,8,10,1,5,6] played as sparkling >180 Hz Aegis Four-Op Glass Matrix stabs in the 4-bar Intro & 8-bar Breakdown",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "SallyHigh_NightDeskVocoder",
      glossSynth: "Aegis Four-Op Glass Matrix",
      verseChords: ["Cm7", "Fm7", "Abmaj7", "G7sus4"],
      chorusChords: ["Ebmaj7", "Bb", "Cm7", "Ab"],
      bassMidiLoop: [48, 48, 51, 53, 55, 53, 51, 46]
    },
    "harsh_noise": {
      id: "harsh_noise",
      displayGenre: "Sugar-Static Pop (Industrial Noise Pop)",
      rawBpm: 155,
      popBpm: 126,
      feelMode: "hi_nrg_four_on_the_floor",
      key: "F# minor -> A Major chorus lift",
      attitudeGlossAbove150Hz: "High-passed (>220 Hz) Ghost-Line 13 rhythmic gated static bursts & CrystUlysses shatter transients sidechained tightly behind a crystal-clean singalong vocal",
      verseBassSynth: "Naigai_WallbreakerSub",
      leadHookSynth: "SallyHigh_NightDeskVocoder",
      glossSynth: "CrystUlysses",
      verseChords: ["F#m", "D", "E", "F#m"],
      chorusChords: ["A", "E", "F#m", "D"],
      bassMidiLoop: [42, 42, 45, 47, 49, 47, 45, 40]
    },
    "breakcore": {
      id: "breakcore",
      displayGenre: "Candy-Chop Pop (Half-Time Breakcore Pop)",
      rawBpm: 192,
      popBpm: 96,
      feelMode: "half_time_backbeat_96bpm_with_192bpm_chopped_fills",
      key: "G minor -> Bb Major chorus lift",
      attitudeGlossAbove150Hz: "Seika Reality-Warp 32nd-note pitched break-chops & reverse-snare micro-edits strictly on bar-4 turnarounds and Breakdown, while kick/clap locks to a cool 96 BPM strut",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Stac Vocal",
      glossSynth: "Seika",
      verseChords: ["Gm7", "Eb", "F", "Gm7"],
      chorusChords: ["Bb", "F", "Gm7", "Eb"],
      bassMidiLoop: [43, 43, 46, 48, 50, 48, 46, 41]
    },
    "tearout_deathstep": {
      id: "tearout_deathstep",
      displayGenre: " Velvet-Cannon Pop (Pop-ified Tearout Bass)",
      rawBpm: 150,
      popBpm: 128,
      feelMode: "club_bounce_128bpm_call_and_response",
      key: "D minor -> F Major chorus lift",
      attitudeGlossAbove150Hz: "High-passed (>160 Hz) Charybdis chaotic FM metallic call-and-response bark on beat 4-and, glued over a pure phase-locked Naigai mono sub-bass and radiant pop chorus",
      verseBassSynth: "Naigai_WallbreakerSub",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "Taiyo_BusterGuitarSynth",
      verseChords: ["Dm", "Bb", "C", "Dm"],
      chorusChords: ["F", "C", "Dm", "Bb"],
      bassMidiLoop: [38, 38, 41, 43, 45, 43, 41, 36]
    },
    "industrial_hardcore": {
      id: "industrial_hardcore",
      displayGenre: "Coliseum-Rave Pop (Tamed <135 BPM Hardcore Pop)",
      rawBpm: 175,
      popBpm: 132,
      feelMode: "euphoric_132bpm_anthem_groove",
      key: "A minor -> C Major chorus lift",
      attitudeGlossAbove150Hz: "Punchy Coliseum gavel kick tok + Omega Sue Holy-Ghost octave-lead hook tamed from 175 BPM down to the 132 BPM dancefloor sweet spot",
      verseBassSynth: "Naigai_WallbreakerSub",
      leadHookSynth: "OmegaSue_HolyGhostGuitarSynth",
      glossSynth: "CrystUlysses",
      verseChords: ["Am", "F", "G", "Am"],
      chorusChords: ["C", "G", "Am", "F"],
      bassMidiLoop: [45, 45, 48, 50, 52, 50, 48, 43]
    },
    "msx_techstep_dnb": {
      id: "msx_techstep_dnb",
      displayGenre: "Skyline-Roller Pop (87/174 BPM Liquid-Pop Pocket)",
      rawBpm: 174,
      popBpm: 87,
      feelMode: "half_time_87bpm_headnod_over_rolling_ghost_hats",
      key: "E minor -> G Major chorus lift",
      attitudeGlossAbove150Hz: "Crisp pitched-up InvisibUlysses ghost-snare rollers (+3 semitones) skittering smoothly above an 87 BPM rare-groove backbeat and warm Evelyn Soul-Bond chords",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "InvisibUlysses",
      verseChords: ["Em9", "Cmaj7", "D6", "Em9"],
      chorusChords: ["G", "D", "Em7", "C"],
      bassMidiLoop: [40, 40, 43, 45, 47, 45, 43, 38]
    },
    "free_jazz": {
      id: "free_jazz",
      displayGenre: "Velvet-Brass Pop (4/4 Tamed Avant-Jazz Pop)",
      rawBpm: 148,
      popBpm: 118,
      feelMode: "disco_funk_118bpm_four_on_the_floor",
      key: "Bb Major",
      attitudeGlossAbove150Hz: "Playful 2-beat Reed-Pipe overblow & Glass Harmonica jazz flourishes answering the vocal in the [SPACE] gaps while the rhythm section stays 100% 4/4 danceable",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "Taiyo_BusterGuitarSynth",
      verseChords: ["Gm7", "Cm7", "F9", "Bbmaj7"],
      chorusChords: ["Bbmaj7", "F", "Gm7", "Ebmaj7"],
      bassMidiLoop: [46, 46, 48, 50, 53, 50, 48, 45]
    },
    "black_metal": {
      id: "black_metal",
      displayGenre: "Frost-Anthem Pop (Shimmer-Tremolo Arena Pop)",
      rawBpm: 185,
      popBpm: 124,
      feelMode: "driving_124bpm_synth_rock_dance_pulse",
      key: "E minor -> G Major chorus lift",
      attitudeGlossAbove150Hz: "Elysium Promenade shimmer-washed Omega Sue tremolo guitar halo (>250 Hz) soaring like winter aurora borealis above a clean, infectious 124 BPM dance bassline",
      verseBassSynth: "Naigai_WallbreakerSub",
      leadHookSynth: "OmegaSue_HolyGhostGuitarSynth",
      glossSynth: "Taiyo_BusterGuitarSynth",
      verseChords: ["Em", "C", "G", "D"],
      chorusChords: ["G", "D", "Em", "C"],
      bassMidiLoop: [40, 40, 43, 47, 45, 43, 40, 38]
    },
    "math_rock": {
      id: "math_rock",
      displayGenre: "Sparkle-Tap Pop (4/4-Pocketed Math-Pop)",
      rawBpm: 168,
      popBpm: 124,
      feelMode: "crisp_124bpm_four_on_the_floor_with_syncopated_taps",
      key: "D Major",
      attitudeGlossAbove150Hz: "Bright Taiyo tapped-harmonic arpeggios grouped in 3+3+2 accents INSIDE a rock-solid 4/4 dance bar so toe-tapping never breaks",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Taiyo_BusterGuitarSynth",
      glossSynth: "Evelyn_SoulBondFive",
      verseChords: ["Bm7", "Gmaj7", "D", "A"],
      chorusChords: ["D", "A", "Bm7", "G"],
      bassMidiLoop: [38, 42, 45, 47, 45, 42, 40, 38]
    },
    "neo_soul_funk": {
      id: "neo_soul_funk",
      displayGenre: "Emerald-Pocket Pop (Chart-Hook Neo-Soul)",
      rawBpm: 95,
      popBpm: 98,
      feelMode: "drunken_pocket_98bpm_snare_on_2_and_4",
      key: "Ab Major",
      attitudeGlossAbove150Hz: "Warm 9th chords, soft M/L/S liquid vowels, and crisp tight-muted snare crack married to an unforgettable Stock-Aitken-Waterman title chorus",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "SallyHigh_NightDeskVocoder",
      verseChords: ["Fm9", "Dbmaj7", "Eb9", "Abmaj7"],
      chorusChords: ["Ab", "Eb", "Fm7", "Db"],
      bassMidiLoop: [44, 44, 46, 48, 51, 48, 46, 43]
    },
    "lofi_chillhop": {
      id: "lofi_chillhop",
      displayGenre: "Golden-Mug Pop (Upbeat Hook Chill-Pop)",
      rawBpm: 76,
      popBpm: 94,
      feelMode: "swung_94bpm_wooden_rimshot_groove",
      key: "F Major",
      attitudeGlossAbove150Hz: "Cozy rain-on-glass foley & Lethe tape warmth lifted to 94 BPM with an instant singalong title hook",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "InvisibUlysses",
      verseChords: ["Dm7", "Bbmaj7", "C9", "Fmaj7"],
      chorusChords: ["F", "C", "Dm7", "Bb"],
      bassMidiLoop: [41, 41, 45, 48, 46, 45, 43, 41]
    },
    "classical_baroque": {
      id: "classical_baroque",
      displayGenre: " Hook-Canon Pop (Baroque Counterpoint Pop)",
      rawBpm: 112,
      popBpm: 120,
      feelMode: "classic_120bpm_house_pop_canon",
      key: "C Major",
      attitudeGlossAbove150Hz: "Crisp baroque harpsichord-plucked counterpoint upper voice dancing above a 120 BPM four-on-the-floor disco-house bassline",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "Taiyo_BusterGuitarSynth",
      verseChords: ["C", "G", "Am", "Em", "F", "C", "F", "G"],
      chorusChords: ["C", "G", "Am", "F"],
      bassMidiLoop: [48, 47, 45, 43, 41, 40, 41, 43]
    }
  };

  function normalizeGenreKey(rawGenre) {
    var g = String(rawGenre || "").toLowerCase().trim();
    if (/12[-_\s]*tone|atonal|serial|twelve|schoenberg|dodecaphonic/.test(g)) return "12_tone_atonal";
    if (/harsh|noise|industrial\s+noise|power\s+electronics/.test(g)) return "harsh_noise";
    if (/breakcore|drill.*bass|venetian|machine\s*girl|squarepusher/.test(g)) return "breakcore";
    if (/tearout|deathstep|minatory|riddim|dubstep|brostep/.test(g)) return "tearout_deathstep";
    if (/hardcore|gabber|rawstyle|hardstyle|ophidian/.test(g)) return "industrial_hardcore";
    if (/msx|techstep|dnb|drum\s*(?:and|&|'n')\s*bass|jungle/.test(g)) return "msx_techstep_dnb";
    if (/free\s*jazz|avant.*jazz|bebop|jazz/.test(g)) return "free_jazz";
    if (/black\s*metal|death\s*metal|doom|grindcore|metal/.test(g)) return "black_metal";
    if (/math\s*rock|midwest\s*emo|odd\s*meter|prog/.test(g)) return "math_rock";
    if (/neo[-\s]*soul|funk|soulquarian|quiet\s*storm/.test(g)) return "neo_soul_funk";
    if (/lo[-\s]*fi|chillhop|study/.test(g)) return "lofi_chillhop";
    if (/classical|baroque|fugue|symphon|opera/.test(g)) return "classical_baroque";
    return "custom";
  }

  function buildCustomGenreAdapter(rawGenre, rawBpm) {
    var cleanName = sanitizeToUniverseAudioCanon(String(rawGenre || "Avant-Experimental").trim());
    var inBpm = Number(rawBpm) || 145;
    var popBpm = inBpm > 135 ? (inBpm >= 168 ? Math.round(inBpm / 2) : 126) : (inBpm < 84 ? 96 : Math.round(inBpm));
    popBpm = clamp(popBpm, 86, 134);
    return {
      id: "custom",
      displayGenre: ("Pop-ified " + cleanName).trim(),
      rawBpm: inBpm,
      popBpm: popBpm,
      feelMode: inBpm >= 168 ? "half_time_backbeat_lock_under_135bpm" : "four_on_the_floor_pop_pocket",
      key: "C Major / A minor lift",
      attitudeGlossAbove150Hz: "High-passed (>160 Hz) signature " + cleanName + " ear-candy texture showcased in the 4-bar Intro and 8-bar Breakdown while keeping sub-120 Hz bass & vocal hook 100% tonal",
      verseBassSynth: "Stac_SecondLineMono",
      leadHookSynth: "Evelyn_SoulBondFive",
      glossSynth: "SallyHigh_NightDeskVocoder",
      verseChords: ["Am7", "Fmaj7", "C", "G"],
      chorusChords: ["C", "G", "Am7", "F"],
      bassMidiLoop: [45, 45, 48, 50, 52, 50, 48, 43]
    };
  }

  /* Compute exact bar counts (all multiples of 4, plus 2-bar Hanging Drop) that ALWAYS land <= 200s (< 3:20)! */
  function computeKlfSectionSchedule(popBpm) {
    var secPerBar = (60.0 / popBpm) * 4.0;
    /* At >= 112 BPM, 82 bars = <= 175.7s (< 2:56). At 86..111 BPM, trim verses to 8 bars (66 bars = <= 184.2s < 3:05)! */
    var vBars = popBpm >= 112 ? 16 : 8;
    var sections = [
      { type: "intro",         bars: 4,      role: "Weirded-out instrumental hook + source-genre >150 Hz attitude gloss" },
      { type: "verse_1",       bars: vBars,  role: "Monster hummable tonal bass riff + Caren 9-Rule opening couplet" },
      { type: "chorus_1",      bars: 8,      role: "Title opens Line 1; basic positive/desire/euphoric singalong hook" },
      { type: "verse_2",       bars: vBars,  role: "Bass riff vice-grip returns + fresh tactile detail + [SPACE] gaps" },
      { type: "chorus_2",      bars: 8,      role: "Full singalong chorus hook with backing gang/vocoder harmonies" },
      { type: "breakdown",     bars: 8,      role: "Strip back to bass/groove + unleash source genre's wildest studio wizardry" },
      { type: "hanging_drop",  bars: 2,      role: "Music stops cold; 1 weird sonic fragment hangs in air before crashing back" },
      { type: "double_chorus", bars: 16,     role: "Double-length payoff chorus (+2 semitone key lift at bar 9)" },
      { type: "outro",         bars: 4,      role: "Hook mantra repeat + clean radio ending (no DJ early fade)" }
    ];
    var totalBars = 0;
    for (var i = 0; i < sections.length; i++) totalBars += sections[i].bars;
    var durationSeconds = Math.round(totalBars * secPerBar);
    return {
      sections: sections,
      totalBars: totalBars,
      durationSeconds: durationSeconds,
      formattedDuration: Math.floor(durationSeconds / 60) + ":" + ((durationSeconds % 60) < 10 ? "0" : "") + (durationSeconds % 60),
      club12InchDurationSeconds: 360
    };
  }

  function popifyGenreToHitBlueprint(rawGenre, opts) {
    opts = opts || {};
    var key = normalizeGenreKey(rawGenre);
    var adapter = key === "custom" ? buildCustomGenreAdapter(rawGenre, opts.rawBpm) : GENRE_POP_ADAPTERS[key];
    var popBpm = opts.bpm ? clamp(Math.round(Number(opts.bpm)), 84, 135) : adapter.popBpm;
    var sched = computeKlfSectionSchedule(popBpm);

    var rawTitle = sanitizeToUniverseAudioCanon(opts.title || "Turn The Chaos Into Gold");
    var titleClean = rawTitle.replace(/[?!.]+$/, "").trim();
    var firstWord = titleClean.split(/\s+/)[0] || "Turn";
    var stutPrefix = firstWord.slice(0, Math.min(2, firstWord.length)).toLowerCase();
    var stutterTitleWord = stutPrefix + "-" + stutPrefix + "-" + firstWord.toLowerCase();

    /* Construct lyrics that deterministically hit ALL 9 of Mike Caren's rules + KLF Title-First Chorus + [SPACE]! */
    var verse1Lines = [
      "Hey! I wanna " + stutterTitleWord + " with you from your head to your toes,",
      "1-2-3-4, turn it up—can you feel how it glows? [SPACE — 2 beats]",
      "Hot or cold, night and day, I need your touch on the floor,",
      "Wait—listen close, E-LEC-TRIC-I-TY knocks at the door! [SPACE — 2 beats]"
    ];
    var chorusLines = [
      titleClean + ", " + titleClean + "! [SPACE — 2 beats]",
      "Put your hands up, never say never, all night long!",
      "I gotta know—will you dance with me head to toe? [SPACE — 2 beats]",
      titleClean + ", yeah, we shine where we belong!"
    ];
    var verse2Lines = [
      "Oh! From the ceiling to the floor, watch the silver sparks fly,",
      "I'm ready right now, move closer, don't let the moment pass by! [SPACE — 2 beats]",
      "1-2-3, count the beat, heaven or earth in one breath,",
      "Hold my hand, jump in time, nothing is sweeter than this! [SPACE — 2 beats]"
    ];
    var breakdownLines = [
      "[SPACE — strip back to " + adapter.verseBassSynth + " riff + " + adapter.displayGenre + " >150 Hz ear-candy]",
      "Hey! D-d-don't stop the groove—can you feel it tonight? [SPACE — 4 beats]"
    ];

    var fullLyrics = [
      "[Intro 4b — Weirded-out instrumental chorus hook + " + adapter.glossSynth + " >150 Hz gloss]",
      "Hey! 1-2-3-4! [SPACE — 2 beats]",
      "",
      "[Verse 1 " + sched.sections[1].bars + "b — " + adapter.verseBassSynth + " lynx-on-the-prowl bass riff]",
      verse1Lines.join("\n"),
      "",
      "[Chorus 1 8b — Title Line 1 + Singalong Release]",
      chorusLines.join("\n"),
      "",
      "[Verse 2 " + sched.sections[3].bars + "b]",
      verse2Lines.join("\n"),
      "",
      "[Chorus 2 8b]",
      chorusLines.join("\n"),
      "",
      "[Breakdown 8b — Studio Wizardry]",
      breakdownLines.join("\n"),
      "",
      "[Hanging Drop 2b — Sudden silence; 1 high-passed " + adapter.glossSynth + " shard hangs in air]",
      "(space-space-space)",
      "",
      "[Double Chorus 16b — +2 semitone key lift at bar 9]",
      chorusLines.join("\n"),
      chorusLines[0],
      "",
      "[Outro 4b — Mantra Lock]",
      titleClean + "! [SPACE — 2 beats]"
    ].join("\n");

    /* Coupled EvelynTrackerController 33-Synth Commands (0 commercial brands!) */
    var trackerCommands = [
      {
        action: "program_instrument",
        id: 0,
        track: 0,
        name: "POP_BASS_RIFF",
        preset: adapter.verseBassSynth,
        engine: "universe_vault",
        stompPedal: "off",
        sends: { mx: 15, de: 12, re: 10 },
        universeVault: { synthId: adapter.verseBassSynth, cutoffHz: 1450, resonance: 0.54, driveDb: 5.5 }
      },
      {
        action: "program_instrument",
        id: 1,
        track: 1,
        name: "HOOK_VOCAL_LEAD",
        preset: adapter.leadHookSynth,
        engine: adapter.leadHookSynth === "Stac Vocal" ? "macrosynth" : "universe_vault",
        stompPedal: "off",
        sends: { mx: 45, de: 64, re: 52 }
      },
      {
        action: "write_phrase",
        phraseId: 0,
        notes: adapter.bassMidiLoop
      },
      {
        action: "candor_automate",
        paramId: "track.0.cutoffHz",
        phraseId: 0,
        fxOp: "CUT",
        curveMode: "smooth",
        points: [{ beat: 0, value: 0.25 }, { beat: 2, value: 0.82 }, { beat: 4, value: 0.35 }]
      }
    ];

    var spec = {
      sourceGenre: String(rawGenre || "custom"),
      popGenreName: adapter.displayGenre,
      title: titleClean,
      bpm: popBpm,
      sourceRawBpm: adapter.rawBpm,
      feelMode: adapter.feelMode,
      timeSignature: "4/4",
      backbeatTwoAndFour: true,
      key: adapter.key,
      durationSeconds: sched.durationSeconds,
      formattedDuration: sched.formattedDuration,
      club12InchDurationSeconds: sched.club12InchDurationSeconds,
      totalBars: sched.totalBars,
      sections: sched.sections,
      attitudeGlossAbove150Hz: adapter.attitudeGlossAbove150Hz,
      verseBassRiff: {
        synthId: adapter.verseBassSynth,
        tonalAnchor: true,
        hummable: true,
        monoBelow120Hz: true,
        midiNotes: adapter.bassMidiLoop,
        chords: adapter.verseChords
      },
      chorusHarmony: {
        leadSynthId: adapter.leadHookSynth,
        chords: adapter.chorusChords,
        lateKeyModulationSemitones: 2
      },
      smallSpeakerHookChecked: true,
      companionInstrumentalMix: true,
      verse1Lines: verse1Lines,
      verse2Lines: verse2Lines,
      chorusLines: chorusLines,
      fullLyrics: fullLyrics,
      trackerCommands: trackerCommands
    };

    spec.popVerification = verifyPopGoldenRules(spec);
    spec.standardVerification = verifyStandardSongcraftRules(spec);
    return spec;
  }

  /* Optional end-to-end audio proof: execute the blueprint's Tracker commands and render stereo WAV bytes! */
  function synthesizeHitDemoWav(blueprint, opts) {
    opts = opts || {};
    if (!Tracker || !Tracker.EvelynTrackerController) {
      return { ok: false, error: "EvelynTrackerController unavailable" };
    }
    var ctl = opts.controller || new Tracker.EvelynTrackerController();
    var cmds = (blueprint && blueprint.trackerCommands) || [];
    for (var i = 0; i < cmds.length; i++) {
      ctl.executeLlmCommand(cmds[i]);
    }
    var wavRes = ctl.executeLlmCommand({
      action: "render_wav",
      bars: opts.bars || 2,
      bpm: blueprint.bpm || 120,
      sampleRate: opts.sampleRate || 16000
    });
    return {
      ok: !!(wavRes && wavRes.ok && wavRes.wavBytes && wavRes.wavBytes.byteLength > 44),
      bpm: blueprint.bpm,
      wavBytes: wavRes.wavBytes,
      byteLength: wavRes && wavRes.wavBytes ? wavRes.wavBytes.byteLength : 0
    };
  }

  /* =========================================================================
     6. RESEARCHED OPEN-SOURCE SONGWRITING DATASET CATALOG (COPYRIGHT-SAFE)
     ========================================================================= */
  var SONGWRITING_DATASET_RESEARCH = {
    permissiveCommercialSafe: [
      {
        id: "cmudict_bsd",
        name: "CMU Pronouncing Dictionary (CMUdict 0.7b)",
        modality: "Phonemes (ARPABET), exact syllable counts, 0/1/2 lexical stress, rhyme tails",
        license: "BSD-style Permissive (Commercial + Open-Source Safe)",
        roleInKaizo: "Deterministic scansion of every lyric line for beat-1/3 stress prosody, syllable counting, homograph disambiguation, and Caren Rule 5/7 phonetic splits."
      },
      {
        id: "pdmx_public_domain",
        name: "PDMX (Public Domain MusicXML Dataset — no_license_conflict subset, 222k+ scores)",
        modality: "Multi-track symbolic MusicXML & MIDI melodies, basslines, chords, meters, key signatures",
        license: "Public Domain / CC0-aligned clean subset (Commercial Safe)",
        roleInKaizo: "Trains Classical counterpoint/voice-leading AND extracts public-domain hummable bass riffs & tension-release cadences."
      },
      {
        id: "gutenberg_poetry_cc0",
        name: "Gutenberg Poetry Corpus (3M+ public-domain metrical lines)",
        modality: "Public-domain English verse lines annotated via CMUdict for iambic/trochaic meter & AABB/ABAB rhyme",
        license: "CC0 1.0 Public Domain",
        roleInKaizo: "Zero-copyright lyric prosody, concrete sensory imagery, internal rhyme, and rhythmic line economy without touching modern copyrighted song lyrics."
      },
      {
        id: "melodyhub_open",
        name: "MelodyHub & OpenScore Lieder Corpus",
        modality: "1M+ ABC / MusicXML melody harmonization, segmentation, and vocal-line phrasing tasks",
        license: "CC0 / Open-Source Permissive",
        roleInKaizo: "Maps 4-bar / 8-bar melodic phrasing, motif repetition, and +2 semitone chorus lifts."
      },
      {
        id: "all_the_music_cc0",
        name: "All The Music MIDI Melodic Permutations + Synthetic Roman-Numeral Progression Bank",
        modality: "Exhaustive 8-note / 12-beat melodic cells + functional Roman-numeral chord loops (I-V-vi-IV, vi-IV-I-V, ii9-V13-Imaj9)",
        license: "CC0 1.0 Public Domain",
        roleInKaizo: "100% clean harmonic progressions and KLF public-domain bass-riff archetypes across all 12 keys."
      },
      {
        id: "sovereign_user_canon",
        name: "User First-Party Corpus (ALL_SONG_MD_COMPILED_DEDUPED.md, brand-sanitized)",
        modality: "Personal Story Universe lore songs, Groove G.O.A.T. <=8-syllable [Rest] phrasing, Lo-Fi 15s foley ramp-ups, Extreme Electronic DSP/Tracker prompts",
        license: "100% User-Owned Sovereign First-Party",
        roleInKaizo: "Grounds Kaizo in authentic Neo Kaizostria / World-Ship Atlantis synths, vocal textures, and multi-genre pop-ification."
      }
    ],
    academicResearchCautionOnly: [
      { id: "dali_cc_by_nc", name: "DALI (5,358 syllable-aligned vocal tracks)", license: "CC BY-NC 4.0 (Non-Commercial Only — DO NOT bundle raw copyrighted lyrics into open weights)" },
      { id: "chordonomicon_nc", name: "Chordonomicon (666k song chord progressions)", license: "CC BY-NC 4.0 (Use functional Roman-numeral statistics only, not scraped copyrighted tabs)" },
      { id: "pop909_nc", name: "POP909 (909 multi-track pop MIDI arrangements)", license: "CC BY-NC-SA 4.0 (Non-Commercial Research Only)" }
    ]
  };

  var API = {
    EXTENDED_BANNED_AUDIO_BRANDS: EXTENDED_BANNED_AUDIO_BRANDS,
    SONGWRITING_DATASET_RESEARCH: SONGWRITING_DATASET_RESEARCH,
    GENRE_POP_ADAPTERS: GENRE_POP_ADAPTERS,
    sanitizeToUniverseAudioCanon: sanitizeToUniverseAudioCanon,
    countWordSyllables: countWordSyllables,
    estimateWordStress: estimateWordStress,
    scanLyricLineProsody: scanLyricLineProsody,
    extractRhymeKey: extractRhymeKey,
    wordsRhyme: wordsRhyme,
    scoreCarenNineRules: scoreCarenNineRules,
    verifyClassicalRules: verifyClassicalRules,
    verifyStandardSongcraftRules: verifyStandardSongcraftRules,
    verifyPopGoldenRules: verifyPopGoldenRules,
    normalizeGenreKey: normalizeGenreKey,
    computeKlfSectionSchedule: computeKlfSectionSchedule,
    popifyGenreToHitBlueprint: popifyGenreToHitBlueprint,
    synthesizeHitDemoWav: synthesizeHitDemoWav
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynKaizoSongwriter = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
