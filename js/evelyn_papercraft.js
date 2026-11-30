/* evelyn_papercraft.js - pop-up papercraft cartridge notes and source checks for Evelyn.
   Ideas only from xikhar/papercraft (MIT). No skill files or three.js library copied.
   Plain ES5, zero dependencies. Pair with EvelynCartridges domain "papercraft". */
(function (root) {
  "use strict";

  var PAPERCRAFT_NOTES = [
    {
      shelf: "papercraft",
      topic: "papercraft material matte cut edge hinge shadow tilt-shift",
      fullText:
        "Pop-up papercraft look: every piece is printed cardstock with a thin dark cut edge and a pale highlight on the lit side. " +
        "Use matte MeshStandardMaterial (roughness 0.85-1.0, metalness 0). Soft shadows tinted by the ground colour, not pure black. " +
        "Pieces fold up from the printed ground on hinges; motion is calm and driven only from update(t). " +
        "Lens: tilt-shift macro looking down into the diorama; measure framing on the short side of the frame."
    },
    {
      shelf: "papercraft",
      topic: "papercraft structures slotted cross layered flat folded box dome water deck",
      fullText:
        "Build every subject from paper structure types: slotted crosses, layered flats, folded boxes and prisms, domes, printed water, " +
        "and decks, bridges and stairs for anything walked on. Dense chunky pieces beat sparse thin props. " +
        "A character is a stack of cards whose edges never cut into each other; leave a small paper gap between overlapping cards."
    },
    {
      shelf: "papercraft",
      topic: "papercraft horizontal vertical both frames 16:9 9:16 caption safe",
      fullText:
        "Every papercraft scene must work as 16:9 and as 9:16. Keep the lens FOV tied to the short side of the frame. " +
        "In the tall frame, move closer and keep the subject clear of the lower caption band (about the bottom 18% of the frame). " +
        "Prefer buildScene(THREE) returning { scene, camera, update(t), cameraVertical } or an orientation helper that sets both poses from the same subject."
    },
    {
      shelf: "papercraft",
      topic: "papercraft deterministic video no wall clock headless datatexture",
      fullText:
        "Papercraft animations are video-harness safe: all motion from update(t), never Date.now, performance.now, or requestAnimationFrame inside buildScene. " +
        "No document or window. Procedural print patterns use THREE.DataTexture. Soft paper sound is optional and never required for the checker."
    }
  ];

  var PAPER_SYSTEM =
    "You are building a handcrafted pop-up papercraft diorama in three.js. " +
    "Matte cardstock, thin dark cut edges with a pale lit-side highlight, soft world-tinted shadows, hinge motion from update(t), " +
    "tilt-shift macro lens on the short side of the frame. Support both 16:9 and 9:16. " +
    "Never access document or window. Reply with the complete code in one fenced block.";

  var PAPERCRAFT_SKILL = {
    name: "papercraft-diorama",
    description: "Pop-up papercraft three.js dioramas: matte card, hinges, tilt-shift, both 16:9 and 9:16",
    triggers: ["papercraft", "paper craft", "pop-up", "popup diorama", "paper diorama", "cardstock"],
    anchors: ["paper", "papercraft", "diorama", "hinge", "tilt-shift", "cardstock"],
    effortWithNotes: 0.20, effortNoNotes: 0.35,
    invariants: [
      "Matte paper materials (high roughness), thin cut edges, soft tinted shadows, hinge motion only from update(t).",
      "Plan both 16:9 and 9:16; keep the subject clear of the tall-frame caption band.",
      "Headless safe: no document/window; use THREE.DataTexture for prints."
    ],
    records: PAPERCRAFT_NOTES
  };

  function verifyPaperCode(code) {
    var src = String(code || ""), errors = [];
    if (!/\bfunction\s+buildScene\s*\(/.test(src) && !/\b(?:var|let|const)\s+buildScene\s*=/.test(src)) {
      errors.push("Paper check: code must define buildScene(THREE).");
    }
    if (/\b(Date\.now|new\s+Date|performance\.now)\s*\(/.test(src)) {
      errors.push("Paper check: wall-clock time breaks deterministic paper motion; drive hinges from update(t).");
    }
    if (/\brequestAnimationFrame\s*\(/.test(src)) {
      errors.push("Paper check: do not call requestAnimationFrame inside buildScene; the harness drives update(t).");
    }
    if (/\bdocument\.(createElement|getElementById|querySelector|body)\b/.test(src)) {
      errors.push("Paper check: DOM access crashes headless verification; use THREE.DataTexture for prints.");
    }
    if (!/\bupdate\b/.test(src)) {
      errors.push("Paper check: buildScene must return update(t) for hinge and camera motion.");
    }
    if (!/\b(MeshStandardMaterial|MeshPhysicalMaterial|roughness)\b/.test(src)) {
      errors.push("Paper check: use MeshStandardMaterial/MeshPhysicalMaterial with high roughness for matte cardstock.");
    }
    if (!/\b(cameraVertical|orient|orientation|aspect|9\s*:\s*16|vertical)\b/i.test(src)) {
      errors.push("Paper check: name a vertical/9:16 camera pose (cameraVertical, orientation helper, or aspect handling) beside the wide shot.");
    }
    try { new Function("THREE", src); } catch (e) {
      errors.push("Paper check: JS syntax error: " + String(e && e.message || e).slice(0, 140));
    }
    return { ok: errors.length === 0, errors: errors };
  }

  var DOMAIN = {
    id: "papercraft",
    bit: 32,
    label: "Pop-up Papercraft Dioramas",
    kvPrefix: "DOM:PAPER|CONTRACT:buildScene(THREE)->{scene,camera,update(t),cameraVertical?}|",
    invariants: [
      "Matte cardstock pieces with thin dark cut edges and a pale lit-side highlight; soft shadows tinted by the ground.",
      "Hinge motion and camera only from update(t); headless-safe (no document); DataTexture for prints.",
      "Every scene plans 16:9 and 9:16; tall frame keeps the subject above the caption band."
    ],
    records: PAPERCRAFT_NOTES,
    verifierName: "verifyPaperCode"
  };

  var API = {
    PAPERCRAFT_NOTES: PAPERCRAFT_NOTES,
    PAPER_SYSTEM: PAPER_SYSTEM,
    PAPERCRAFT_SKILL: PAPERCRAFT_SKILL,
    DOMAIN: DOMAIN,
    verifyPaperCode: verifyPaperCode
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynPapercraft = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
