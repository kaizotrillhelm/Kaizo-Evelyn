/* evelyn_world_steer.js - Steerable text-world transition card for book games / invention loop.
   A transition is: initial state, task, tool schema, domain rules, steering note.
   A deterministic checker accepts the next state before commit.
   Tiny masked-token fill demo (bidirectional) on the card — not an MDLM train loop.
   Written fresh from Patronus world-modeling / arXiv:2607.16204 ideas.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  function WorldCard(spec) {
    spec = spec || {};
    this.initial = spec.initial || {};
    this.task = String(spec.task || "");
    this.tools = spec.tools || [];
    this.rules = spec.rules || [];
    this.steer = String(spec.steer || "");
    this.state = copyObj(this.initial);
    this.history = [];
  }

  function copyObj(o) {
    var out = {}, k;
    for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k];
    return out;
  }

  WorldCard.prototype.snapshot = function () {
    return {
      initial: copyObj(this.initial),
      task: this.task,
      tools: this.tools.slice(0),
      rules: this.rules.slice(0),
      steer: this.steer,
      state: copyObj(this.state)
    };
  };

  /* Rules are { key, op, value } or a function(state, action) -> { ok, reason }. */
  function checkRules(rules, state, action) {
    var i, r, v, got;
    for (i = 0; i < rules.length; i++) {
      r = rules[i];
      if (typeof r === "function") {
        got = r(state, action);
        if (!got || !got.ok) return { ok: false, reason: (got && got.reason) || ("rule " + i) };
        continue;
      }
      v = state[r.key];
      if (r.op === "eq" && v !== r.value) return { ok: false, reason: r.key + " must equal " + r.value };
      if (r.op === "neq" && v === r.value) return { ok: false, reason: r.key + " must not equal " + r.value };
      if (r.op === "gte" && !(v >= r.value)) return { ok: false, reason: r.key + " must be >= " + r.value };
      if (r.op === "lte" && !(v <= r.value)) return { ok: false, reason: r.key + " must be <= " + r.value };
      if (r.op === "in" && r.value.indexOf(v) < 0) return { ok: false, reason: r.key + " not in allow-list" };
      if (r.op === "has" && !state[r.key]) return { ok: false, reason: "missing " + r.key };
    }
    return { ok: true };
  }

  WorldCard.prototype.propose = function (action, nextPartial) {
    var next = copyObj(this.state), k;
    action = action || {};
    if (nextPartial) for (k in nextPartial) if (Object.prototype.hasOwnProperty.call(nextPartial, k)) next[k] = nextPartial[k];
    if (action.set) for (k in action.set) if (Object.prototype.hasOwnProperty.call(action.set, k)) next[k] = action.set[k];
    if (action.inc) for (k in action.inc) if (Object.prototype.hasOwnProperty.call(action.inc, k)) next[k] = (Number(next[k]) || 0) + action.inc[k];
    return next;
  };

  WorldCard.prototype.commit = function (action, nextPartial) {
    var next = this.propose(action, nextPartial);
    var gate = checkRules(this.rules, next, action || {});
    if (!gate.ok) return { ok: false, reason: gate.reason, state: copyObj(this.state) };
    this.history.push({ action: action || {}, before: copyObj(this.state), after: copyObj(next) });
    this.state = next;
    return { ok: true, state: copyObj(this.state) };
  };

  /* Bidirectional fill: tokens array with null / "[MASK]" holes; fill from known anchors. */
  function maskedFill(tokens, vocab) {
    tokens = tokens.slice(0);
    vocab = vocab || {};
    var i, changed = true, rounds = 0, t, left, right;
    while (changed && rounds < tokens.length + 2) {
      changed = false; rounds++;
      for (i = 0; i < tokens.length; i++) {
        t = tokens[i];
        if (t !== null && t !== undefined && t !== "[MASK]") continue;
        left = i > 0 ? tokens[i - 1] : null;
        right = i < tokens.length - 1 ? tokens[i + 1] : null;
        if (left && vocab[left + ">*"]) { tokens[i] = vocab[left + ">*"]; changed = true; }
        else if (right && vocab["*>" + right]) { tokens[i] = vocab["*>" + right]; changed = true; }
        else if (left && right && vocab[left + ">*<" + right]) { tokens[i] = vocab[left + ">*<" + right]; changed = true; }
      }
    }
    return tokens;
  }

  var API = {
    WorldCard: WorldCard,
    checkRules: checkRules,
    maskedFill: maskedFill,
    copyObj: copyObj
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynWorldSteer = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
