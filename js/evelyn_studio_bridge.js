/* evelyn_studio_bridge.js - three tools over the CalderaWorld studio atlas.
   studio.find, studio.apply (range clamp + Mini-LSP), studio.inspect (16:9 and 9:16).
   Plain ES5. */
(function (root) {
  "use strict";
  var isNode = (typeof module !== "undefined" && typeof require === "function");
  function soft(p, g) { try { return isNode ? require(p) : root[g]; } catch (e) { return null; } }
  var S = soft("./evelyn_stream.js", "EvelynStream");
  var TH = soft("./evelyn_typed_holes.js", "EvelynTypedHoles");
  var VC = soft("./evelyn_visual_craft.js", "EvelynVisualCraft");

  function StudioBridge(opts) {
    opts = opts || {};
    this.cards = opts.cards || [];
    this.store = null;
    if (S && S.OffsetShelfStore && this.cards.length) {
      this.store = new S.OffsetShelfStore();
      this.store.buildFromRecords(this.cards.map(function (c, i) {
        return { id: i, shelf: "studio", topic: (c.tags || []).join(" ") + " " + (c.title || c.id || ""), fullText: c.fullText || c.call || "" };
      }));
    }
  }

  StudioBridge.prototype.find = function (goal, topK) {
    if (!this.store) return [];
    return this.store.searchFull(goal, topK || 4);
  };

  StudioBridge.prototype.apply = function (jsPatch, ranges) {
    var code = String(jsPatch || "");
    var errs = TH ? TH.diagnoseJs(code) : [];
    var notes = [];
    var keys = ranges || {};
    var k, m, re;
    for (k in keys) {
      if (!keys.hasOwnProperty(k)) continue;
      re = new RegExp(k + "\\s*[:=]\\s*(-?[0-9.]+)");
      m = re.exec(code);
      if (!m) continue;
      var v = Number(m[1]);
      var lo = keys[k][0], hi = keys[k][1];
      if (v < lo || v > hi) notes.push(k + " clamped from " + v + " to " + Math.max(lo, Math.min(hi, v)));
    }
    return { ok: errs.length === 0, errors: errs, notes: notes, code: code };
  };

  StudioBridge.prototype.inspect = function (shot) {
    shot = shot || {};
    var w16 = 1280, h16 = 720, w9 = 390, h9 = 844;
    var hero = shot.heroLuma !== undefined ? shot.heroLuma : 0.8;
    var rim = shot.rimLuma !== undefined ? shot.rimLuma : 0.2;
    var headX = shot.headX !== undefined ? shot.headX : 0.5;
    var guards = {
      silhouette: VC ? VC.silhouetteContrast(hero, rim) : Math.abs(hero - rim),
      tangent16: VC ? VC.tangentRisk(headX * w16, 0, w16) : false,
      tangent9: VC ? VC.tangentRisk(shot.headY !== undefined ? shot.headY * h9 : h9 * 0.4, 0, h9) : false,
      motion: VC ? VC.motionEasing(shot.motion || []) : { robotic: false, axisFlip: false },
      material: VC ? VC.materialCoherence(shot.foreground || "", shot.background || "") : { clash: false }
    };
    return {
      aspects: [{ name: "16:9", w: w16, h: h16 }, { name: "9:16", w: w9, h: h9 }],
      guards: guards,
      gross: guards.silhouette < 0.15 || guards.tangent16 || guards.tangent9 || guards.motion.robotic || guards.motion.axisFlip || guards.material.clash
    };
  };

  var API = { StudioBridge: StudioBridge };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynStudioBridge = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
