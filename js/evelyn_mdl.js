/* evelyn_mdl.js - Minimum Description Length accounting for Evelyn.
   Ideas from Ryan Greene, "Compression and Intelligence" (greene.sh, 2026): a program bit
   earns its keep only when reused on later data. No source from that essay is copied.

   Charges (fixed, exact for tests; not a measured Shannon bit of the model):
     - Program cost of a note = its UTF-8 byte length.
     - One avoided checker fault is worth FAULT_CHARGE (8) bytes.
   Keep a note when faultsSaved * FAULT_CHARGE > noteBytes, and only when it helped at
   least two distinct tasks (a one-task restatement never shortens the complete description).

   noteSeen(id, taskId) records retrievals for the opt-in memSession hook: the first use
   stays in the prompt; a later use on a different task that would be kept may leave the
   prompt once MemTSession lands. Default Inkling chats are unchanged. */
(function (root) {
  "use strict";

  var FAULT_CHARGE = 8;
  var HELDOUT_TASK_IDS = {
    cube: 1, solar: 1, island: 1,
    web_landing: 1, web_dashboard: 1, three_lighthouse: 1, three_orrery: 1
  };

  function utf8Bytes(text) {
    var s = String(text || "");
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s).length;
    var n = 0, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  function descriptionCost(text) {
    return utf8Bytes(text);
  }

  /* noteBytes: cost of the program. tasksHelped: distinct task ids that improved after the note.
     faultsSaved: count of failing checks that later rounds on other tasks no longer report.
     Returns { keep, profit, programBytes, tasksHelped, faultsSaved }. */
  function reuseProfit(noteBytes, tasksHelped, faultsSaved) {
    var bytes = noteBytes | 0;
    var tasks = tasksHelped | 0;
    var faults = faultsSaved | 0;
    if (faults < 0) faults = 0;
    if (tasks < 0) tasks = 0;
    var profit = faults * FAULT_CHARGE - bytes;
    var keep = tasks >= 2 && faults * FAULT_CHARGE > bytes;
    return {
      keep: keep,
      profit: profit,
      programBytes: bytes,
      tasksHelped: tasks,
      faultsSaved: faults,
      charge: FAULT_CHARGE
    };
  }

  /* Decide whether a harvested note should become a skill / shelf entry. */
  function shouldKeepNote(opts) {
    opts = opts || {};
    var text = opts.text || "";
    var bytes = opts.programBytes !== undefined ? (opts.programBytes | 0) : descriptionCost(text);
    var tasks = opts.taskIds || opts.tasksHelped;
    var nTasks = Array.isArray(tasks) ? uniqueCount(tasks) : (tasks | 0);
    var faults = opts.faultsSaved | 0;
    var sourceTask = opts.sourceTaskId || opts.harvestedFrom || null;
    if (sourceTask !== null && sourceTask !== undefined && nTasks === 1) {
      var only = Array.isArray(tasks) ? String(tasks[0]) : String(tasks);
      if (only === String(sourceTask)) {
        return {
          keep: false,
          reason: "one-task",
          profit: faults * FAULT_CHARGE - bytes,
          programBytes: bytes,
          tasksHelped: nTasks,
          faultsSaved: faults,
          charge: FAULT_CHARGE
        };
      }
    }
    var r = reuseProfit(bytes, nTasks, faults);
    if (!r.keep) r.reason = nTasks < 2 ? "one-task" : "not-profitable";
    else r.reason = "reuse";
    return r;
  }

  function uniqueCount(arr) {
    var seen = Object.create(null), n = 0, i, k;
    for (i = 0; i < arr.length; i++) {
      k = String(arr[i]);
      if (!seen[k]) { seen[k] = 1; n++; }
    }
    return n;
  }

  /* Inside one niche: replace the current entry when the candidate passes the same checks
     (score at least as high) in fewer bytes. Score still breaks a size tie. */
  function nicheShouldReplace(current, candidate) {
    if (!candidate) return false;
    if (!current) return true;
    var cScore = candidate.score;
    var oScore = current.score;
    var cBytes = candidate.bytes !== undefined ? candidate.bytes : descriptionCost(candidate.code);
    var oBytes = current.bytes !== undefined ? current.bytes : descriptionCost(current.code);
    if (cScore > oScore) return true;
    if (cScore < oScore) return false;
    if (cBytes < oBytes) return true;
    if (cBytes > oBytes) return false;
    return false;
  }

  /* Retrieval ledger for the memSession hook. First sighting of a note stays in the prompt.
     A later sighting on a different task returns { omitFromPrompt: true } when the note would
     be kept by reuseProfit (caller supplies faultsSaved / tasksHelped when known). */
  function NoteSeenLedger() {
    this.byId = Object.create(null);
  }

  NoteSeenLedger.prototype.noteSeen = function (id, taskId, opts) {
    opts = opts || {};
    var key = String(id);
    var task = String(taskId || "");
    var entry = this.byId[key];
    if (!entry) {
      this.byId[key] = { tasks: Object.create(null), count: 1, firstTask: task };
      this.byId[key].tasks[task] = 1;
      return { first: true, omitFromPrompt: false, tasksHelped: 1, count: 1 };
    }
    if (!entry.tasks[task]) {
      entry.tasks[task] = 1;
      entry.count++;
    } else {
      entry.tasks[task]++;
      entry.count++;
    }
    var nTasks = 0, t;
    for (t in entry.tasks) if (Object.prototype.hasOwnProperty.call(entry.tasks, t)) nTasks++;
    var faults = opts.faultsSaved !== undefined ? (opts.faultsSaved | 0) : Math.max(0, nTasks - 1);
    var bytes = opts.programBytes !== undefined ? (opts.programBytes | 0) : (opts.noteBytes | 0);
    var profit = reuseProfit(bytes, nTasks, faults);
    var omit = nTasks >= 2 && profit.keep && task !== entry.firstTask;
    return {
      first: false,
      omitFromPrompt: omit,
      tasksHelped: nTasks,
      count: entry.count,
      keep: profit.keep,
      profit: profit.profit
    };
  };

  NoteSeenLedger.prototype.tasksFor = function (id) {
    var entry = this.byId[String(id)], out = [], t;
    if (!entry) return out;
    for (t in entry.tasks) if (Object.prototype.hasOwnProperty.call(entry.tasks, t)) out.push(t);
    return out;
  };

  function isHeldOutTaskId(id) {
    if (!id) return false;
    if (HELDOUT_TASK_IDS[String(id)]) return true;
    return false;
  }

  function markHeldOut(task) {
    if (!task || typeof task !== "object") return task;
    if (task.heldOut || isHeldOutTaskId(task.id) || isHeldOutTaskId(task.task)) {
      task.heldOut = true;
    }
    return task;
  }

  function filterTrainingRows(rows, opts) {
    opts = opts || {};
    var held = opts.heldOutIds || HELDOUT_TASK_IDS;
    var out = [], i, r, id;
    for (i = 0; i < (rows || []).length; i++) {
      r = rows[i];
      id = r && (r.taskId || r.task || r.id);
      if (r && (r.heldOut || (id && held[String(id)]))) continue;
      out.push(r);
    }
    return out;
  }

  /* Sum of min(8, errors.length) over history rounds; a green round adds 0. */
  function prequentialFaults(history) {
    var sum = 0, i, h, n;
    for (i = 0; i < (history || []).length; i++) {
      h = history[i];
      if (!h || h.ok) continue;
      if (h.stage === "stall") continue;
      n = (h.errors && h.errors.length) ? h.errors.length : 0;
      if (n > 8) n = 8;
      sum += n;
    }
    return sum;
  }

  function programBytesFromHits(hits) {
    var n = 0, i, h;
    for (i = 0; i < (hits || []).length; i++) {
      h = hits[i];
      if (!h) continue;
      if (h.fullText) n += descriptionCost(h.fullText);
      else if (typeof h === "string") n += descriptionCost(h);
    }
    return n;
  }

  var API = {
    FAULT_CHARGE: FAULT_CHARGE,
    HELDOUT_TASK_IDS: HELDOUT_TASK_IDS,
    utf8Bytes: utf8Bytes,
    descriptionCost: descriptionCost,
    reuseProfit: reuseProfit,
    shouldKeepNote: shouldKeepNote,
    nicheShouldReplace: nicheShouldReplace,
    NoteSeenLedger: NoteSeenLedger,
    noteSeen: function (ledger, id, taskId, opts) {
      if (!ledger || typeof ledger.noteSeen !== "function") {
        ledger = new NoteSeenLedger();
      }
      return ledger.noteSeen(id, taskId, opts);
    },
    isHeldOutTaskId: isHeldOutTaskId,
    markHeldOut: markHeldOut,
    filterTrainingRows: filterTrainingRows,
    prequentialFaults: prequentialFaults,
    programBytesFromHits: programBytesFromHits
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynMdl = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
