/* evelyn_session_pin.js - Pin charter + task text for the whole session while the
   rest of the context window slides. Loaded in one pass. Text turn states only
   (listening / speaking / overlap). Written fresh from PersonaPlex pinning ideas;
   no speech-to-speech weights. Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var TURN = { listening: "listening", speaking: "speaking", overlap: "overlap" };

  function SessionPin(opts) {
    opts = opts || {};
    this.maxPinnedChars = opts.maxPinnedChars || 4000;
    this.maxWindowChars = opts.maxWindowChars || 12000;
    this.charter = "";
    this.task = "";
    this.pinned = [];
    this.sliding = [];
    this.turn = TURN.listening;
    this.sinkTokens = opts.sinkTokens || 8;
  }

  SessionPin.prototype.sinkText = function () {
    var parts = [], i, n = Math.min(this.sinkTokens, this.pinned.length);
    for (i = 0; i < n; i++) parts.push(this.pinned[i].text);
    return parts.join("\n");
  };

  SessionPin.prototype.prefill = function (charter, task) {
    this.charter = String(charter || "");
    this.task = String(task || "");
    this.pinned = [];
    if (this.charter) this.pinned.push({ role: "system", text: this.charter, pinned: true });
    if (this.task) this.pinned.push({ role: "user", text: this.task, pinned: true });
    this._trimPinned();
    return this.snapshot();
  };

  SessionPin.prototype._trimPinned = function () {
    var total = 0, i, keep = [];
    for (i = 0; i < this.pinned.length; i++) total += this.pinned[i].text.length;
    if (total <= this.maxPinnedChars) return;
    /* Keep charter first, then task; drop extras from the end of pinned extras. */
    keep.push(this.pinned[0]);
    if (this.pinned[1]) keep.push(this.pinned[1]);
    this.pinned = keep;
  };

  SessionPin.prototype.push = function (role, text) {
    this.sliding.push({ role: role || "user", text: String(text || ""), pinned: false });
    this._trimSliding();
    return this.snapshot();
  };

  SessionPin.prototype._trimSliding = function () {
    var pinChars = 0, i, budget, total;
    for (i = 0; i < this.pinned.length; i++) pinChars += this.pinned[i].text.length;
    budget = Math.max(0, this.maxWindowChars - pinChars);
    total = 0;
    for (i = 0; i < this.sliding.length; i++) total += this.sliding[i].text.length;
    while (total > budget && this.sliding.length > 0) {
      total -= this.sliding[0].text.length;
      this.sliding.shift();
    }
  };

  SessionPin.prototype.setTurn = function (state) {
    if (state === TURN.listening || state === TURN.speaking || state === TURN.overlap) {
      this.turn = state;
    }
    return this.turn;
  };

  SessionPin.prototype.messages = function () {
    return this.pinned.concat(this.sliding);
  };

  SessionPin.prototype.snapshot = function () {
    var msgs = this.messages(), pinStill = true, i;
    for (i = 0; i < this.pinned.length; i++) {
      if (msgs[i] !== this.pinned[i] && msgs[i].text !== this.pinned[i].text) pinStill = false;
    }
    return {
      turn: this.turn,
      pinnedCount: this.pinned.length,
      slidingCount: this.sliding.length,
      messages: msgs,
      pinIntact: pinStill,
      charter: this.charter,
      task: this.task
    };
  };

  /* Stress: push many sliding turns; pin must survive. */
  function pinSurvivesSlide(charter, task, n, filler) {
    var pin = new SessionPin({ maxPinnedChars: 2000, maxWindowChars: 5000 });
    pin.prefill(charter, task);
    var i;
    for (i = 0; i < (n || 40); i++) pin.push("user", (filler || "note ") + i);
    var snap = pin.snapshot();
    return {
      ok: snap.pinIntact && snap.messages[0] && snap.messages[0].text === charter,
      snapshot: snap
    };
  }

  var API = {
    TURN: TURN,
    SessionPin: SessionPin,
    pinSurvivesSlide: pinSurvivesSlide
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynSessionPin = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
