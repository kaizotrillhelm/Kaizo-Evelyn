/* evelyn_book_film_data.js - the tables the book film planner reads (2026-11-30).
   Plain ES5 data, no code that decides anything: evelyn_book_film.js decides, these say what words mean.
   Loads by <script> (sets root.EvelynBookFilmData), by require, or by file:// with no fetch.

   What is here, and where it will come from at scale:
     books      book code -> display names per language          (later: a canon table per tradition)
     entities   persons, groups, deities, places, vehicles,       (later: generated from open proper-name data,
                environments and creatures, with names per            one record per id, aliases per language;
                language, number, sex and whether a figure is         the seed below covers Jonah 1 only)
                ever drawn
     language   the words a language uses for speech, motion,
                pronouns, time words and narrative connectives
     verbs      action patterns -> a book verb, its stage verb and the route that plays it
   A name the planner meets that is in no table is reported (unknownNames), never guessed. */
(function (root) {
  "use strict";

  var DATA = {
    version: 1,

    books: {
      JON: { order: 32, names: { en: "Jonah", la: "Ionas", es: "Jonás", de: "Jona" } }
    },

    /* kind: deity | person | group | place | vehicle | environment | creature
       figure:false  never drawn (the charter); voice names who speaks its words
       number: one | many; sex: m | f (pronoun resolution only) */
    entities: [
      { id: "deity:lord", kind: "deity", number: "one", sex: "m", figure: false, voice: "narrator",
        names: { en: ["the LORD", "LORD", "the God of heaven", "God"], la: ["Dominus", "Deus"] } },
      { id: "person:jonah", kind: "person", number: "one", sex: "m",
        names: { en: ["Jonah", "Jonas"], la: ["Ionas"], es: ["Jonás"], de: ["Jona"] },
        xref: ["2KI 14:25"] },
      { id: "person:amittai", kind: "person", number: "one", sex: "m",
        names: { en: ["Amittai", "Amathi"], la: ["Amathi"] } },
      { id: "person:shipmaster", kind: "person", number: "one", sex: "m",
        names: { en: ["the shipmaster", "shipmaster"] } },
      { id: "group:mariners", kind: "group", number: "many",
        names: { en: ["the mariners", "mariners", "the men", "every man", "every one"] } },
      { id: "place:nineveh", kind: "place", names: { en: ["Nineveh", "Ninive", "Ninevah"], la: ["Nineve"], es: ["Nínive"] } },
      { id: "place:tarshish", kind: "place", disputed: true, names: { en: ["Tarshish", "Tharsis"], es: ["Tarsis"] } },
      { id: "place:joppa", kind: "place", names: { en: ["Joppa", "Joppe", "Japho"], la: ["Ioppe"], es: ["Jope"] } },
      { id: "vehicle:ship", kind: "vehicle", number: "one", names: { en: ["a ship", "the ship"] } },
      { id: "env:sea", kind: "environment", names: { en: ["the sea"] } },
      { id: "env:land", kind: "environment", names: { en: ["the land", "the dry land"] } },
      { id: "creature:great_fish", kind: "creature", number: "one", names: { en: ["a great fish", "the fish"] } }
    ],

    language: {
      en: {
        /* a speech starts after one of these and a comma, at a capital letter */
        speechVerbs: ["said", "saith", "spake", "cried", "answered", "called", "asked", "commanded"],
        speechOpen: ["saying"],
        /* "the word of the LORD came unto Jonah, saying," -> the LORD speaks */
        speechSourceWords: ["word of"],
        /* a sentence inside a speech that starts with one of these and has no first or second person goes back to the narrator */
        connectives: ["For", "So", "Then", "And", "But", "Now", "Nevertheless", "Wherefore", "Therefore", "And it came to pass"],
        firstSecondPerson: ["I", "me", "my", "mine", "we", "us", "our", "thou", "thee", "thy", "thine", "ye", "you", "your"],
        timeWords: ["Then", "Now", "So", "Nevertheless", "Wherefore", "And it came to pass", "After", "Afterward", "In those days", "On the morrow"],
        /* words before a name that make it not the subject of its clause */
        prepositions: ["to", "unto", "into", "upon", "of", "from", "with", "in", "by", "for", "at", "against", "before", "on"],
        pronouns: {
          he: { number: "one", sex: "m" }, him: { number: "one", sex: "m" },
          she: { number: "one", sex: "f" }, her: { number: "one", sex: "f" },
          they: { number: "many" }, them: { number: "many" },
          it: { number: "one", thing: true }
        },
        /* a subject moves itself */
        motion: ["went", "came", "fled", "was gone", "were gone", "returned", "departed", "entered"],
        motionWays: ["down", "up", "out", "forth", "away", "over", "back"],
        motionTo: ["to", "unto", "into"],
        /* a subject moves someone else */
        carry: ["cast", "threw", "thrust", "carried", "brought", "took", "led"],
        /* a subject is somewhere */
        location: ["was", "were", "lay", "abode", "dwelt", "sat", "stood"],
        /* the infinitive before a motion verb makes it a purpose, not a journey */
        intentMark: "to",
        /* "the men knew that he fled": what follows is reported, not staged */
        reportMarks: ["knew that", "because"],
        /* a clause's subject is among its first words */
        subjectWithinWords: 4,
        /* past-tense words that are not actions to stage (so the gap list stays short) */
        notActions: ["was", "were", "had", "hath", "did", "could", "would", "should", "might", "pleased", "wrought", "prepared", "made", "done", "said", "saith", "spake", "answered", "asked", "called", "saying", "told", "knew", "need", "indeed", "red", "bed", "seed", "hundred", "kindred", "wicked", "naked", "sacred", "blessed", "beloved", "dried", "tempestuous", "exceedingly", "upon", "unto"],
        irregularPast: ["went", "came", "fled", "rose", "found", "paid", "sent", "lay", "cast", "fell", "took", "made", "brought", "led", "sat", "stood", "spake", "ate", "drank", "slept", "wept", "smote", "bare", "gave", "saw", "heard", "knew", "told", "ran", "built", "kept", "left", "slew", "spread", "struck", "threw", "thrust", "wrote"],
        sentenceSplit: "[.?!]"
      }
    },

    /* re: an English pattern on narration text (never on spoken words).
       stage: the stage verb of STAGE_FORMAT.md that carries it.
       route: library (a clip exists for the verb) | motionbricks (a pose change) | stage (a stage verb, no clip needed)
              | keyed (a clip has to be keyed on the control rig) | model (a prop, animal or creature model is missing)
       needs: what is missing, said in words. solemn: the charter's quiet staging applies. */
    verbs: [
      { id: "walk_normal", re: "\\b(?:went|came|rose up)\\b", stage: "walk", route: "library", body: true },
      { id: "flee", re: "\\bto flee\\b", stage: "none", route: "stage", note: "purpose only: nothing is staged for it" },
      { id: "find_ship", re: "\\bfound a ship\\b", stage: "gaze", route: "stage" },
      { id: "pay_fare", re: "\\bpaid the fare\\b", stage: "give", route: "model", needs: "coin purse prop", body: true },
      { id: "board_vehicle", re: "\\bwent down into it\\b", stage: "walk", route: "keyed", needs: "keyed clip: down a gangplank onto a moored ship", body: true },
      { id: "storm_wind", re: "\\bsent out a great wind\\b|\\bgreat wind\\b|\\bmighty tempest\\b", stage: "weather", route: "stage", note: "weather slot, not a person" },
      { id: "fear", re: "\\bafraid\\b|\\bfeared\\b", stage: "mood", route: "stage" },
      { id: "cry_out", re: "\\bcried every man unto his god\\b", stage: "act look_up", route: "library", body: true },
      { id: "throw_cargo", re: "\\bcast forth the wares\\b", stage: "act", route: "keyed", needs: "keyed clip: lift a storage jar over the rail; jar props", body: true },
      { id: "go_below", re: "\\bgone down into the sides of\\b", stage: "walk", route: "keyed", needs: "keyed clip: down a ladder into a hold", body: true },
      { id: "sleep", re: "\\bhe lay\\b|\\bfast asleep\\b", stage: "pose lie", route: "motionbricks", body: true },
      { id: "approach", re: "\\bcame to him\\b", stage: "walk", route: "library", body: true },
      { id: "cast_lots", re: "\\bcast lots\\b", stage: "act", route: "keyed", needs: "keyed clip: shake and cast lots; lot stones prop", body: true },
      { id: "lot_falls", re: "\\bthe lot fell upon\\b", stage: "act show", route: "stage", note: "the lot stone is shown; the crew turns to the one it names" },
      { id: "row_stormy_boat", re: "\\browed hard\\b", stage: "act", route: "keyed", needs: "keyed clip: rowing a heavy oar in a swell; oars on the ship", body: true },
      { id: "pray", re: "\\bcried unto the LORD\\b", stage: "pose kneel", route: "motionbricks", solemn: true, body: true },
      { id: "lift_person", re: "\\btook up\\b", stage: "act", route: "keyed", needs: "keyed clip: several men lift a man", solemn: true, body: true },
      { id: "cast_overboard", re: "\\bcast him forth into the sea\\b", stage: "act", route: "keyed", needs: "keyed clip: a man goes over the rail into the sea", solemn: true, body: true },
      { id: "sea_calms", re: "\\bceased from her raging\\b", stage: "weather", route: "stage" },
      { id: "offer_sacrifice", re: "\\boffered a sacrifice\\b", stage: "act offer", route: "model", needs: "a ship-board offering: brazier or altar prop", solemn: true, body: true },
      { id: "make_vows", re: "\\bmade vows\\b", stage: "pose kneel", route: "motionbricks", solemn: true, body: true },
      { id: "swallow", re: "\\bto swallow up\\b", stage: "act", route: "model", needs: "creature model: the great fish", solemn: true },
      { id: "in_fish", re: "\\bin the belly of the fish\\b", stage: "pose", route: "model", needs: "interior set: inside the great fish" }
    ],

    /* the scene-cut weights; the planner explains every cut with these names */
    cuts: {
      placeChange: 3,
      timeWord: 1,
      newSpeakerGroup: 2,
      threshold: 3,
      longEnoughSec: 40,
      softThreshold: 2,
      maxSceneSec: 170,
      minSceneSec: 8,
      wordsPerMinute: 125,
      verseBreathSec: 0.4
    }
  };

  if (typeof module !== "undefined" && module.exports) module.exports = DATA;
  else root.EvelynBookFilmData = DATA;
})(typeof window !== "undefined" ? window : this);
