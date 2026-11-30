/* Offline lessons Evelyn can read back. Kids, teens, adults. */
(function (root) {
  "use strict";
  var LESSONS = [
    { id: "run", title: "How to run Evelyn", kids: "Open js/index.html from the folder. No install.", teens: "Open index.html, or run node js/evelyn_cli.js. Commands: /holes /ctx /ring /learn /write /agent /run /runtimes /exec /omnilink /synth /fleet /gui /app /kaizos /mode /adv /code /profile /llm /effort /bins /metrics /quit.", adults: "Zero dependencies first. Optional GPU and Colab are faster paths that write the same .roy3 and .tlora files. /ctx auto grows the window until RAM says stop. /ctx 1m spills cold pages. /holes fills typed holes. /run and /exec run local code through evelyn_code_exec.js. /omnilink scans USB, Serial, Parallel, Infrared and Radio transports and reprograms salvage hardware safely. /synth generates verified synthetic training data from seed files for Evelyn's own GPU or a stronger GPU. /fleet runs Evelyn across multi-core CPU workers and all GPUs simultaneously, or pairs CPU Evelyn with GPU Evelyn and specialist GPU models. /gui launches evelyn_matrix_gui.html with the live Matrix selector, system resource gauges, and context sliders. /app lists and runs the built-in Sovereign application catalog. /kaizos configures the unrooted Android/Termux KaizOS shell kit and on-screen touch keyboard Extra Keys bar. /learn repeats this shelf." },
    { id: "mix", title: "What she studies", kids: "Mostly English, and some JavaScript so she can do things.", teens: "The mix is 75 percent English and 25 percent JavaScript.", adults: "Pretrain, then a longer-context mid-train, then small .tlora cartridges for kids, adults, skeletons, holes and repairs. Held-out web and three tasks never enter the training file." },
    { id: "context", title: "Long memory", kids: "She keeps the start of the chat and lets the middle rest.", teens: "Pages of 64 tokens. The first tokens stay. Cold pages are compressed.", adults: "YaRN rescales RoPE when the window grows past the training length. The active set is sinks plus a local window plus a few distant pages, not the whole million." },
    { id: "studio", title: "Animation studio", kids: "Find a tool, change a number, look at the picture.", teens: "studio.find, studio.apply, studio.inspect. Check 16:9 and 9:16.", adults: "Guards: silhouette contrast, a head on the frame edge, a robotic move, a toon object in a photographic scene. Gross frames are labels, not a new model, until a disk is named." },
    { id: "book", title: "Book cinema", kids: "Tap a picture. The story uses the words from the book your grown-up chose.", teens: "A parent loads a translation file. The film only speaks lines that are already in that file.", adults: "evelyn_book_cinema.js locks narration to verbatim slices, keeps a parent charter, and compiles a chapter pack with node tools/compile_book_cinema.mjs. No denomination is shipped in the engine." },
    { id: "grpo", title: "GRPO", kids: "She tries a few answers and keeps the ones that pass the test.", teens: "Eight tries, score them, teach from the better ones. No second critic network.", adults: "Critic-free GRPO: advantage is (reward - mean) / std over the group. Dr. GRPO divides by length. tools/train_lora_rlvr.py --grpo. The held-out tasks stay sealed." },
    { id: "tmac", title: "T-MAC", kids: "Looking up a sum is faster than multiplying.", teens: "Four small weights share one lookup of the activations.", adults: "js/evelyn_turbo.js packs four ternary weights per byte and gathers a 256-entry activation LUT. The i8x16.swizzle module is used when the browser validates it; otherwise the same LUT runs in ES5." }
  ];
  var COMMANDS = ["/mode", "/adv", "/code", "/run", "/runtimes", "/exec", "/omnilink", "/synth", "/fleet", "/gui", "/app", "/kaizos", "/profile", "/llm", "/agent", "/write", "/holes", "/ctx", "/learn", "/effort", "/ring", "/bins", "/metrics", "/quit"];

  function explain(audience, topic) {
    var who = audience === "adults" || audience === "teens" ? audience : "kids";
    var text = topic ? String(topic).toLowerCase() : "";
    var i, hit = LESSONS[0];
    for (i = 0; i < LESSONS.length; i++) {
      if (text && (LESSONS[i].title.toLowerCase().indexOf(text) >= 0 || LESSONS[i].id.indexOf(text) >= 0 || text.indexOf(LESSONS[i].id) >= 0)) hit = LESSONS[i];
    }
    return hit[who];
  }

  var API = { LESSONS: LESSONS, COMMANDS: COMMANDS, explain: explain };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynLessons = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
