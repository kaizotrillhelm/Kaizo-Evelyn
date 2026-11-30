/* evelyn_bigo_lesson.js - Stepped Big-O lesson for the tutor: count steps, double n,
   name constant / log / linear / quadratic. Written fresh (not a copy of any web lesson).
   The Caldarium AST profiler already times O(n) vs O(n^2); this module teaches the shapes.
   Plain ES5, zero dependencies, file:// and Node. */
(function (root) {
  "use strict";

  var STEPS = [
    {
      id: 1,
      title: "Count steps, not seconds",
      body: "How fast is a procedure? Seconds change with the machine. Count the steps it takes, and ask how that count grows with the size of the input, called n."
    },
    {
      id: 2,
      title: "Double the input",
      body: "Give the same four kinds of work 4 items instead of 2. One kind stays the same size. One gains a single step. One doubles. One grows four times."
    },
    {
      id: 3,
      title: "Double it again",
      body: "At 8 items the same pattern repeats. Big-O names the shape of that growth and drops constant factors: 2n and n+5 are both O(n)."
    },
    {
      id: 4,
      title: "O(1): constant",
      body: "The work does not depend on n. Reading one cell by index, or pushing onto a stack, is one step for 8 items or 8 million."
    },
    {
      id: 5,
      title: "O(log n): logarithmic",
      body: "Each step throws away half of what is left, as binary search does. Doubling the input adds about one step. A million items take about 20 steps."
    },
    {
      id: 6,
      title: "O(n): linear",
      body: "Every item is looked at once: summing a list, or searching one that is not sorted. Twice the input, twice the work."
    },
    {
      id: 7,
      title: "O(n^2): quadratic",
      body: "Every item is compared with every other: a loop inside a loop. Twice the input, four times the work. Fine for 8 items; for a million it is a trillion steps."
    }
  ];

  function stepCount(kind, n) {
    n = Math.max(0, n | 0);
    if (kind === "constant") return 1;
    if (kind === "log") return n <= 1 ? 1 : Math.ceil(Math.log(n) / Math.LN2);
    if (kind === "linear") return n;
    if (kind === "quadratic") return n * n;
    throw new Error("unknown kind: " + kind);
  }

  function growthTable(ns) {
    ns = ns || [2, 4, 8, 16];
    var kinds = ["constant", "log", "linear", "quadratic"], out = [], i, j, row;
    for (i = 0; i < ns.length; i++) {
      row = { n: ns[i], steps: {} };
      for (j = 0; j < kinds.length; j++) row.steps[kinds[j]] = stepCount(kinds[j], ns[i]);
      out.push(row);
    }
    return out;
  }

  function lessonAt(i) {
    if (i < 0 || i >= STEPS.length) return null;
    return STEPS[i];
  }

  function allLessons() { return STEPS.slice(0); }

  /* Tiny checkers used by the tutor quizzes. */
  function classifyGrowth(at2, at4) {
    if (at4 === at2) return "constant";
    if (at4 === at2 + 1) return "log";
    if (at4 === at2 * 2) return "linear";
    if (at4 === at2 * 4) return "quadratic";
    return "other";
  }

  var API = {
    STEPS: STEPS,
    stepCount: stepCount,
    growthTable: growthTable,
    lessonAt: lessonAt,
    allLessons: allLessons,
    classifyGrowth: classifyGrowth
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynBigoLesson = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
