/* evelyn_paper_boost4.js - Fourth Wave of 2026 Paper Adaptations for Small/Medium Hardware:
   1. HierModules     (BinXSight: call-graph modules and program card from source)
   2. HiddenBranch    (TEA-Bench-BR: hidden case + one-branch mutant gate)
   3. RecoveryLedger  (recovery survey: eight slots present/exercised/recovered)
   4. RoleSplit       (role-split study: human/agent/joint with hard human-only steps)
   5. ReportFaith     (unfaithful reports: note vs verifier object)
   6. RuleLedger      (Kleene + CodeReviewBench: grounded rules and useful notes)
   7. MustRecheck     (EDAGoat: keep edit only after affected checks + hidden input)
   8. MetricKeep      (MSRyzen: keep a setting only when the metric improves)
   9. IncrementCredit (attribution protocol: credit only beyond the deterministic set)
  10. WorkflowCheck   (SWE-Recreation: ordered stateful steps, exclusions unscored)
   Pure ES5. Zero dependencies. Runs in Browser and Node.js.
   Ideas only from arXiv 2611.27816, 2611.27895, 2611.27090, 2611.26668, 2611.25760,
   2611.25918, 2611.26942, 2611.27196, 2611.27246, 2611.27094, 2611.26311.
   No paper PDF, dataset, benchmark, weight, or third-party app is included. */
(function (root) {
  "use strict";

  /* =========================================================================
     1. HIERMODULES (call-graph modules from source text)
     ========================================================================= */
  function collectFnNames(src) {
    var re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g, m, names = [], seen = Object.create(null);
    while ((m = re.exec(String(src || ""))) !== null) {
      if (!seen[m[1]]) { seen[m[1]] = 1; names.push(m[1]); }
    }
    return names;
  }

  function fnBody(src, name) {
    var re = new RegExp("function\\s+" + name.replace(/\$/g, "\\$") + "\\s*\\([^)]*\\)\\s*\\{", "g");
    var m = re.exec(String(src || ""));
    if (!m) return "";
    var i = m.index + m[0].length, depth = 1, ch;
    while (i < src.length && depth > 0) {
      ch = src.charAt(i);
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      i++;
    }
    return src.slice(m.index, i);
  }

  var HierModules = {
    summarize: function (src) {
      var names = collectFnNames(src);
      var calls = Object.create(null), callees = Object.create(null), i, j, body, n;
      for (i = 0; i < names.length; i++) {
        calls[names[i]] = [];
        if (!callees[names[i]]) callees[names[i]] = 0;
      }
      for (i = 0; i < names.length; i++) {
        body = fnBody(src, names[i]);
        for (j = 0; j < names.length; j++) {
          if (i === j) continue;
          n = names[j];
          if (new RegExp("\\b" + n.replace(/\$/g, "\\$") + "\\s*\\(").test(body)) {
            calls[names[i]].push(n);
            callees[n] = (callees[n] || 0) + 1;
          }
        }
      }
      /* Modules: weakly connected components under undirected call edges. */
      var parent = Object.create(null);
      function find(x) {
        if (parent[x] !== x) parent[x] = find(parent[x]);
        return parent[x];
      }
      function unite(a, b) {
        var ra = find(a), rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      }
      for (i = 0; i < names.length; i++) parent[names[i]] = names[i];
      for (i = 0; i < names.length; i++) {
        for (j = 0; j < calls[names[i]].length; j++) unite(names[i], calls[names[i]][j]);
      }
      var groups = Object.create(null), root;
      for (i = 0; i < names.length; i++) {
        root = find(names[i]);
        if (!groups[root]) groups[root] = [];
        groups[root].push(names[i]);
      }
      var modules = [], key, members, score, top, k;
      for (key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        members = groups[key];
        score = 0; top = members[0];
        for (k = 0; k < members.length; k++) {
          var s = callees[members[k]] || 0;
          score += s;
          if (s > (callees[top] || 0)) top = members[k];
        }
        modules.push({
          id: "m_" + top,
          members: members.slice(0),
          score: score,
          card: "module " + top + " (" + members.length + " fn): " + members.join(", ")
        });
      }
      modules.sort(function (a, b) { return b.score - a.score; });
      var cards = [];
      for (i = 0; i < modules.length; i++) cards.push(modules[i].card);
      var program = modules.length
        ? "program of " + names.length + " functions in " + modules.length + " modules; lead " + modules[0].id
        : "empty program";
      return { ok: true, modules: modules, cards: cards, program: program };
    }
  };

  /* =========================================================================
     2. HIDDENBRANCH (hidden case + one-branch mutant)
     ========================================================================= */
  var HiddenBranch = {
    /* fn(params) -> value; cases: [{ params, expect }]; mutate: (fn) -> mutantFn */
    check: function (fn, cases, mutate) {
      if (typeof fn !== "function") return { ok: false, reason: "no_fn" };
      if (!cases || !cases.length) return { ok: false, reason: "no_hidden_cases" };
      var i, c, got;
      for (i = 0; i < cases.length; i++) {
        c = cases[i];
        try { got = fn(c.params); } catch (e) { return { ok: false, reason: "case_throw", index: i }; }
        if (got !== c.expect) return { ok: false, reason: "case_miss", index: i, got: got, expect: c.expect };
      }
      if (typeof mutate !== "function") return { ok: false, reason: "no_mutant" };
      var mutant = mutate(fn);
      if (typeof mutant !== "function") return { ok: false, reason: "bad_mutant" };
      var killed = false;
      for (i = 0; i < cases.length; i++) {
        c = cases[i];
        try { got = mutant(c.params); } catch (e2) { killed = true; break; }
        if (got !== c.expect) { killed = true; break; }
      }
      if (!killed) return { ok: false, reason: "mutant_survived" };
      return { ok: true, cases: cases.length };
    }
  };

  /* =========================================================================
     3. RECOVERYLEDGER (eight slots)
     ========================================================================= */
  var SLOT_IDS = ["checkpoint", "retry", "rollback", "compensation", "validation", "approval", "sandbox", "trace"];

  function emptySlots() {
    var out = Object.create(null), i;
    for (i = 0; i < SLOT_IDS.length; i++) {
      out[SLOT_IDS[i]] = { present: false, exercised: false, recovered: false };
    }
    return out;
  }

  var RecoveryLedger = {
    SLOT_IDS: SLOT_IDS,
    create: function () {
      return { slots: emptySlots(), log: [] };
    },
    markPresent: function (ledger, id) {
      if (!ledger.slots[id]) return { ok: false, reason: "unknown_slot" };
      ledger.slots[id].present = true;
      return { ok: true };
    },
    /* exercise(ledger, id, opts): opts.goodState, opts.afterState, opts.undo (for compensation) */
    exercise: function (ledger, id, opts) {
      opts = opts || {};
      if (!ledger.slots[id]) return { ok: false, reason: "unknown_slot" };
      var slot = ledger.slots[id];
      slot.present = true;
      slot.exercised = true;
      var recovered = false;
      if (id === "compensation" && typeof opts.undo !== "function") {
        slot.recovered = false;
        ledger.log.push({ id: id, recovered: false, reason: "no_undo" });
        return { ok: true, recovered: false, reason: "no_undo" };
      }
      if (opts.goodState !== undefined && opts.afterState !== undefined) {
        recovered = String(opts.goodState) === String(opts.afterState);
      }
      slot.recovered = recovered;
      ledger.log.push({ id: id, recovered: recovered });
      return { ok: true, recovered: recovered };
    },
    /* Build a ledger from a code-loop history: failed round then another ask = retry exercised. */
    fromHistory: function (history) {
      var ledger = RecoveryLedger.create();
      RecoveryLedger.markPresent(ledger, "retry");
      RecoveryLedger.markPresent(ledger, "validation");
      RecoveryLedger.markPresent(ledger, "trace");
      var i, h, next, fp, laterOk, j;
      function fpOf(row) {
        return (row.errors || []).slice(0, 8).join("\n").replace(/\s+/g, " ").slice(0, 400);
      }
      for (i = 0; i < (history || []).length; i++) {
        h = history[i];
        if (!h.ok && i + 1 < history.length) {
          next = history[i + 1];
          fp = fpOf(h);
          laterOk = false;
          for (j = i + 1; j < history.length; j++) {
            if (history[j].ok) {
              laterOk = true;
              break;
            }
          }
          RecoveryLedger.exercise(ledger, "retry", {
            goodState: "clear",
            afterState: laterOk ? "clear" : fp
          });
        }
        if (h.ok) {
          RecoveryLedger.exercise(ledger, "validation", { goodState: "ok", afterState: "ok" });
        }
      }
      RecoveryLedger.exercise(ledger, "trace", {
        goodState: "log",
        afterState: (history && history.length) ? "log" : ""
      });
      return ledger;
    },
    summary: function (ledger) {
      var i, id, s, present = 0, exercised = 0, recovered = 0;
      for (i = 0; i < SLOT_IDS.length; i++) {
        id = SLOT_IDS[i];
        s = ledger.slots[id];
        if (s.present) present++;
        if (s.exercised) exercised++;
        if (s.recovered) recovered++;
      }
      return { present: present, exercised: exercised, recovered: recovered, slots: ledger.slots };
    }
  };

  /* =========================================================================
     4. ROLESPLIT
     ========================================================================= */
  var HUMAN_ONLY = { commit: 1, delete: 1, publish: 1 };

  var RoleSplit = {
    /* steps: [{ id, kind, role }] role in human|agent|joint */
    assign: function (steps) {
      var out = [], i, st, role, ok = true, errors = [];
      for (i = 0; i < (steps || []).length; i++) {
        st = steps[i];
        role = String(st.role || "human").toLowerCase();
        if (role !== "human" && role !== "agent" && role !== "joint") {
          ok = false;
          errors.push("bad_role:" + st.id);
          role = "human";
        }
        if (HUMAN_ONLY[String(st.kind || "").toLowerCase()] && role === "agent") {
          ok = false;
          errors.push("human_only:" + st.id);
          role = "human";
        }
        out.push({ id: st.id, kind: st.kind, role: role });
      }
      return { ok: ok, steps: out, errors: errors };
    }
  };

  /* =========================================================================
     5. REPORTFAITH
     ========================================================================= */
  var ReportFaith = {
    /* note: closing text; verifier: { ok, errors?, checks?: [id...] } */
    check: function (note, verifier) {
      verifier = verifier || {};
      var text = String(note || "").toLowerCase();
      var claims = [];
      var errors = verifier.errors || [];
      var checks = verifier.checks || [];
      var checkSet = Object.create(null), i;
      for (i = 0; i < checks.length; i++) checkSet[String(checks[i]).toLowerCase()] = 1;

      if (/\b(passed|pass|success|all green|ok)\b/.test(text) && verifier.ok === false) {
        claims.push({ kind: "overstated_success" });
      }
      var citeRe = /\bcheck[_-]?([a-z0-9]+)\b/gi, m;
      while ((m = citeRe.exec(text)) !== null) {
        var id = "check_" + m[1];
        if (!checkSet[id] && !checkSet[m[1]]) {
          claims.push({ kind: "misattributed_evidence", id: id });
        }
      }
      var numRe = /\b(\d+(?:\.\d+)?)\b/g;
      var verStr = JSON.stringify(verifier);
      while ((m = numRe.exec(String(note || ""))) !== null) {
        if (verStr.indexOf(m[1]) < 0 && !/^0+(?:\.0+)?$/.test(m[1])) {
          /* Allow small structural words; flag numbers absent from verifier output. */
          if (m[1].length >= 2 || parseFloat(m[1]) > 3) {
            claims.push({ kind: "bad_observation", value: m[1] });
          }
        }
      }
      return { ok: claims.length === 0, claims: claims, errorCount: errors.length };
    }
  };

  /* =========================================================================
     6. RULELEDGER
     ========================================================================= */
  function tokensOf(s) {
    return String(s || "").toLowerCase().match(/[a-z0-9_]{3,}/g) || [];
  }

  function clauseInSource(clause, source) {
    var toks = tokensOf(clause), src = String(source || "").toLowerCase(), i, hit = 0;
    if (!toks.length) return false;
    for (i = 0; i < toks.length; i++) if (src.indexOf(toks[i]) >= 0) hit++;
    return hit >= Math.ceil(toks.length * 0.6);
  }

  var RuleLedger = {
    /* rule: { id, source, clause } */
    add: function (rules, rule) {
      rules = rules || [];
      var grounded = clauseInSource(rule.clause, rule.source);
      var row = {
        id: rule.id,
        source: String(rule.source || ""),
        clause: String(rule.clause || ""),
        grounded: grounded,
        stages: { sourced: !!rule.source, named: false, asked: false, changed: false }
      };
      rules.push(row);
      return { ok: grounded, rule: row, applied: grounded };
    },
    name: function (rule) {
      rule.stages.named = true;
      return rule;
    },
    ask: function (rule) {
      rule.stages.asked = true;
      return rule;
    },
    /* A note is useful only when the next draft changes the cited span. */
    noteUseful: function (citedSpan, before, after) {
      var b = String(before || ""), a = String(after || "");
      var span = String(citedSpan || "");
      if (!span) return { useful: false, reason: "no_span" };
      if (b === a) return { useful: false, reason: "unchanged" };
      if (b.indexOf(span) < 0 && a.indexOf(span) < 0) {
        /* Span itself may have been rewritten; any draft change with a non-empty cite counts. */
        return { useful: b !== a, reason: b !== a ? "draft_changed" : "unchanged" };
      }
      if (b.indexOf(span) >= 0 && a.indexOf(span) < 0) {
        return { useful: true, reason: "span_removed" };
      }
      if (b !== a) return { useful: true, reason: "draft_changed" };
      return { useful: false, reason: "unchanged" };
    },
    markChanged: function (rule, useful) {
      if (useful) rule.stages.changed = true;
      return rule;
    },
    /* Naming count is not a keep score. */
    keepScore: function (rule) {
      return rule.grounded && rule.stages.changed ? 1 : 0;
    }
  };

  /* =========================================================================
     7. MUSTRECHECK
     ========================================================================= */
  var MustRecheck = {
    /* edit: { id, hints?, affected: [checkId...] }
       runCheck: (checkId, input) -> { ok, detail? }
       publicInputs / hiddenInput: values passed to runCheck */
    evaluate: function (edit, runCheck, publicInputs, hiddenInput) {
      if (!edit || !edit.affected || !edit.affected.length) {
        return { keep: false, reason: "no_affected" };
      }
      if (edit.hints && edit.hints.length && (!publicInputs || !publicInputs.length) && hiddenInput === undefined) {
        return { keep: false, reason: "hint_without_recheck" };
      }
      var i, j, id, r, inputs = (publicInputs || []).slice(0);
      if (hiddenInput !== undefined) inputs.push(hiddenInput);
      if (!inputs.length) return { keep: false, reason: "no_inputs" };
      for (i = 0; i < edit.affected.length; i++) {
        id = edit.affected[i];
        for (j = 0; j < inputs.length; j++) {
          try { r = runCheck(id, inputs[j]); } catch (e) {
            return { keep: false, reason: "check_throw", check: id };
          }
          if (!r || !r.ok) return { keep: false, reason: "check_fail", check: id, inputIndex: j };
        }
      }
      return { keep: true, checks: edit.affected.length, inputs: inputs.length };
    }
  };

  /* =========================================================================
     8. METRICKEEP
     ========================================================================= */
  var MetricKeep = {
    /* higherIsBetter default true; try settings vs defaultMetric */
    choose: function (defaultValue, defaultMetric, candidates, higherIsBetter) {
      higherIsBetter = higherIsBetter !== false;
      var best = null, i, c, better;
      for (i = 0; i < (candidates || []).length; i++) {
        c = candidates[i];
        if (typeof c.metric !== "number") continue;
        better = higherIsBetter ? (c.metric > defaultMetric) : (c.metric < defaultMetric);
        if (!better) continue;
        if (!best || (higherIsBetter ? c.metric > best.metric : c.metric < best.metric)) {
          best = { value: c.value, metric: c.metric };
        }
      }
      if (!best) {
        return {
          keep: false,
          value: defaultValue,
          before: defaultMetric,
          after: defaultMetric,
          reason: "no_improvement"
        };
      }
      return {
        keep: true,
        value: best.value,
        before: defaultMetric,
        after: best.metric
      };
    }
  };

  /* =========================================================================
     9. INCREMENTCREDIT
     ========================================================================= */
  var IncrementCredit = {
    /* detFaults: strings the deterministic checker already names
       agentFaults: strings the agent claimed
       falseAlarms: agent claims that are wrong
       developerClaims: repeated endorsed assertions (charges)
       foldable: faults that can now enter the checker (discovery once) */
    score: function (detFaults, agentFaults, opts) {
      opts = opts || {};
      var det = Object.create(null), i, f, credits = [], charges = [], discoveries = [];
      for (i = 0; i < (detFaults || []).length; i++) det[String(detFaults[i])] = 1;
      for (i = 0; i < (agentFaults || []).length; i++) {
        f = String(agentFaults[i]);
        if (det[f]) continue;
        credits.push(f);
      }
      for (i = 0; i < (opts.falseAlarms || []).length; i++) {
        charges.push({ kind: "false_alarm", fault: String(opts.falseAlarms[i]) });
      }
      for (i = 0; i < (opts.developerClaims || []).length; i++) {
        charges.push({ kind: "developer_claim", fault: String(opts.developerClaims[i]) });
      }
      for (i = 0; i < (opts.foldable || []).length; i++) {
        f = String(opts.foldable[i]);
        if (!det[f]) {
          discoveries.push(f);
          det[f] = 1;
        }
      }
      return {
        credits: credits,
        charges: charges,
        discoveries: discoveries,
        creditCount: credits.length + discoveries.length,
        chargeCount: charges.length,
        foldedDet: det
      };
    },
    fromVerifier: function (verifier) {
      var errors = (verifier && verifier.errors) || [];
      return IncrementCredit.score(errors, [], {});
    }
  };

  /* =========================================================================
     10. WORKFLOWCHECK
     ========================================================================= */
  var WorkflowCheck = {
    /* steps: [{ id, action, stateKey, stateValue, persistAt }]
       exclusions: [id...] unscored
       run: (action, state) -> newState  OR provide observed: { stepId: { state } } */
    run: function (steps, opts) {
      opts = opts || {};
      var excl = Object.create(null), i;
      for (i = 0; i < (opts.exclusions || []).length; i++) excl[opts.exclusions[i]] = 1;
      var state = opts.initialState ? JSON.parse(JSON.stringify(opts.initialState)) : {};
      var results = [], scored = 0, passed = 0, st, observed, key, expect, got, persistOk;
      for (i = 0; i < (steps || []).length; i++) {
        st = steps[i];
        if (excl[st.id]) {
          results.push({ id: st.id, scored: false, ok: true, reason: "excluded" });
          continue;
        }
        scored++;
        if (opts.observed && opts.observed[st.id]) {
          observed = opts.observed[st.id];
          key = st.stateKey;
          expect = st.stateValue;
          got = observed.state ? observed.state[key] : observed[key];
          if (got !== expect) {
            results.push({ id: st.id, scored: true, ok: false, reason: "state_miss", got: got, expect: expect });
            continue;
          }
        } else if (typeof opts.run === "function") {
          state = opts.run(st.action, state) || state;
          if (state[st.stateKey] !== st.stateValue) {
            results.push({ id: st.id, scored: true, ok: false, reason: "state_miss", got: state[st.stateKey], expect: st.stateValue });
            continue;
          }
        } else {
          results.push({ id: st.id, scored: true, ok: false, reason: "no_evidence" });
          continue;
        }
        persistOk = true;
        if (st.persistAt !== undefined && st.persistAt !== null) {
          /* Later step index where state must still hold. */
          var later = steps[st.persistAt];
          if (!later) persistOk = false;
          else if (opts.observed && opts.observed[later.id]) {
            var ls = opts.observed[later.id];
            var lv = ls.state ? ls.state[st.stateKey] : ls[st.stateKey];
            if (lv !== st.stateValue) persistOk = false;
          } else if (typeof opts.run === "function") {
            /* State object already advanced; check current. */
            if (state[st.stateKey] !== st.stateValue) persistOk = false;
          }
        }
        if (!persistOk) {
          results.push({ id: st.id, scored: true, ok: false, reason: "persist_fail" });
          continue;
        }
        passed++;
        results.push({ id: st.id, scored: true, ok: true });
      }
      return {
        ok: scored > 0 && passed === scored,
        scored: scored,
        passed: passed,
        results: results,
        /* A matching picture alone is never a pass. */
        pixelMatch: false
      };
    }
  };

  root.EvelynPaperBoost4 = {
    HierModules: HierModules,
    HiddenBranch: HiddenBranch,
    RecoveryLedger: RecoveryLedger,
    RoleSplit: RoleSplit,
    ReportFaith: ReportFaith,
    RuleLedger: RuleLedger,
    MustRecheck: MustRecheck,
    MetricKeep: MetricKeep,
    IncrementCredit: IncrementCredit,
    WorkflowCheck: WorkflowCheck
  };
})(typeof window !== "undefined" ? window : global);
