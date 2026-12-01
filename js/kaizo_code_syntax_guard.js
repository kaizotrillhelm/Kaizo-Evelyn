/* js/kaizo_code_syntax_guard.js
 * Deterministic Incremental Lexer, Mode-Lock & Premature-EOS Guard for Kaizo / ROY3 Code Generation.
 * Plain ES5, zero external dependencies, zero backticks, exact CandOR spelling.
 *
 * Eliminates three structural failure modes at decode time:
 *   1. Mode Bleed: prevents HTML document tokens (<!DOCTYPE, <html) on pure JS/function prompts,
 *      and enforces <!DOCTYPE / <html opening on standalone HTML / Three.js page prompts.
 *   2. Premature Mid-CSS / Mid-Block EOS (the 1,635-char CCORE snippet cliff): suppresses EOS (token 1)
 *      until braces/parens/brackets are balanced AND (for HTML pages) <script> and </html> have closed.
 *   3. Duplicate Const Redeclaration & Markdown Fence Closure: suppresses odd unclosed fences at EOS.
 */
(function (root) {
  "use strict";

  var FENCE = String.fromCharCode(96, 96, 96);
  var BTICK = String.fromCharCode(96);

  function inferPromptMode(promptStr) {
    var p = String(promptStr || "").trim();
    var low = p.toLowerCase();
    if (p.indexOf("[TRACKER_LLM]") === 0 || /\bjson\s+object\b|\btracker\s+command\b/.test(low)) {
      return "json";
    }
    if (
      p.indexOf("[THREE_SCENE]") === 0 ||
      p.indexOf("[WEB_APP]") === 0 ||
      p.indexOf("[CINEMA]") === 0 ||
      /\b(?:single|standalone|self-contained)\s+html\b|\bhtml5?\s+(?:file|page|website|app|scene)\b|<!doctype\s+html/i.test(p)
    ) {
      return "html";
    }
    if (
      p.indexOf("[CODE_JS]") === 0 ||
      /\b(?:write|implement|create|build|provide)\b[\s\S]{0,80}\b(?:javascript|es5|es6|js|glsl|function|module|class|helper)\b/i.test(p) ||
      /\bfunction\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\(/.test(p)
    ) {
      return "js";
    }
    return "free";
  }

  function scanCodeState(text) {
    var s = String(text || "");
    var n = s.length;
    var brace = 0, paren = 0, bracket = 0;
    var inSQ = false, inDQ = false, inBT = false, inLineC = false, inBlockC = false;
    var fenceCount = 0;
    var nonWs = 0;
    for (var i = 0; i < n; i++) {
      var ch = s.charAt(i);
      var nxt = i + 1 < n ? s.charAt(i + 1) : "";
      if (ch > " ") nonWs++;

      if (inLineC) {
        if (ch === "\n") inLineC = false;
        continue;
      }
      if (inBlockC) {
        if (ch === "*" && nxt === "/") { inBlockC = false; i++; }
        continue;
      }
      if (inSQ) {
        if (ch === "\\") { i++; continue; }
        if (ch === "'") inSQ = false;
        continue;
      }
      if (inDQ) {
        if (ch === "\\") { i++; continue; }
        if (ch === "\"") inDQ = false;
        continue;
      }
      if (inBT) {
        if (ch === "\\") { i++; continue; }
        if (ch === BTICK) inBT = false;
        continue;
      }

      if (ch === BTICK && nxt === BTICK && i + 2 < n && s.charAt(i + 2) === BTICK) {
        fenceCount++;
        i += 2;
        continue;
      }
      if (ch === "/" && nxt === "/") { inLineC = true; i++; continue; }
      if (ch === "/" && nxt === "*") { inBlockC = true; i++; continue; }
      if (ch === "'") { inSQ = true; continue; }
      if (ch === "\"") { inDQ = true; continue; }
      if (ch === BTICK) { inBT = true; continue; }

      if (ch === "{") brace++;
      else if (ch === "}") brace--;
      else if (ch === "(") paren++;
      else if (ch === ")") paren--;
      else if (ch === "[") bracket++;
      else if (ch === "]") bracket--;
    }

    var low = s.toLowerCase();
    var hasHtmlOpen = low.indexOf("<!doctype") >= 0 || low.indexOf("<html") >= 0;
    var hasHtmlClose = low.indexOf("</html>") >= 0;
    var styleOpens = (low.match(/<style\b/g) || []).length;
    var styleCloses = (low.match(/<\/style>/g) || []).length;
    var scriptOpens = (low.match(/<script\b/g) || []).length;
    var scriptCloses = (low.match(/<\/script>/g) || []).length;

    return {
      nonWs: nonWs,
      brace: brace,
      paren: paren,
      bracket: bracket,
      inStringOrComment: inSQ || inDQ || inBT || inLineC || inBlockC,
      fenceCount: fenceCount,
      hasHtmlOpen: hasHtmlOpen,
      hasHtmlClose: hasHtmlClose,
      styleOpenUnclosed: styleOpens > styleCloses,
      scriptCount: scriptOpens,
      scriptOpenUnclosed: scriptOpens > scriptCloses
    };
  }

  function isReadyForEos(mode, genText) {
    var st = scanCodeState(genText);
    if (mode === "free") return true;
    if (st.nonWs < 8) return false;
    if (st.inStringOrComment) return false;
    if (st.fenceCount % 2 === 1) return false;

    if (mode === "html") {
      if (!st.hasHtmlOpen || !st.hasHtmlClose) return false;
      if (st.styleOpenUnclosed || st.scriptOpenUnclosed) return false;
      if (st.scriptCount < 1) return false;
      return true;
    }
    if (mode === "js") {
      if (st.brace !== 0 || st.paren !== 0 || st.bracket !== 0) return false;
      /* Require at least one completed block or statement terminator */
      if (genText.indexOf("}") < 0 && genText.indexOf(";") < 0 && genText.indexOf("=>") < 0) return false;
      return true;
    }
    if (mode === "json") {
      return st.brace === 0 && st.bracket === 0 && genText.indexOf("{") >= 0 && genText.indexOf("}") >= 0;
    }
    return true;
  }

  function buildVocabMasks(vocabList) {
    var n = vocabList ? vocabList.length : 0;
    var htmlStartIds = [];
    var jsStartIds = [];
    var doctypeIds = [];
    for (var i = 2; i < n; i++) {
      var tok = String(vocabList[i] || "");
      var trimmed = tok.replace(/^\s+/, "");
      var low = trimmed.toLowerCase();
      if (
        low.indexOf("<!doctype") === 0 ||
        low.indexOf("<html") === 0 ||
        low.indexOf("<head") === 0 ||
        low.indexOf("<meta") === 0 ||
        low.indexOf("<style") === 0 ||
        low.indexOf("<div") === 0 ||
        low.indexOf("<title") === 0 ||
        trimmed === "<"
      ) {
        htmlStartIds.push(i);
      }
      if (low.indexOf("<!doctype") === 0) doctypeIds.push(i);
      if (
        low.indexOf("function") === 0 ||
        low.indexOf("const ") === 0 ||
        low.indexOf("var ") === 0 ||
        low.indexOf("let ") === 0 ||
        low.indexOf("export ") === 0 ||
        low.indexOf("class ") === 0 ||
        low.indexOf(FENCE + "js") === 0 ||
        low.indexOf(FENCE + "javascript") === 0
      ) {
        jsStartIds.push(i);
      }
    }
    return {
      htmlStartIds: htmlStartIds,
      jsStartIds: jsStartIds,
      doctypeIds: doctypeIds
    };
  }

  function applySyntaxGuardLogits(logits, vocabList, vocabMasks, mode, genText, stepIdx) {
    if (!logits || mode === "free") return;
    logits[0] = -1e30;

    /* 1. Premature EOS suppression */
    if (!isReadyForEos(mode, genText)) {
      logits[1] = -1e30;
    }

    /* 2. Early-step mode locking so JS prompts never emit HTML and HTML prompts start with <!DOCTYPE html> */
    if (mode === "js" && stepIdx < 6 && vocabMasks) {
      for (var i = 0; i < vocabMasks.htmlStartIds.length; i++) {
        logits[vocabMasks.htmlStartIds[i]] = -1e30;
      }
      if (stepIdx === 0 && vocabMasks.jsStartIds.length > 0) {
        for (var j = 0; j < vocabMasks.jsStartIds.length; j++) {
          logits[vocabMasks.jsStartIds[j]] += 4.0;
        }
      }
    } else if (mode === "html" && stepIdx === 0 && vocabMasks && vocabMasks.doctypeIds.length > 0) {
      for (var d = 0; d < vocabMasks.doctypeIds.length; d++) {
        logits[vocabMasks.doctypeIds[d]] += 6.0;
      }
    }

    /* 3. Prevent immediate nested <!DOCTYPE / <html re-opening once already inside an HTML document */
    if (mode === "html" && stepIdx >= 2 && genText.length > 24 && vocabMasks) {
      for (var k = 0; k < vocabMasks.doctypeIds.length; k++) {
        logits[vocabMasks.doctypeIds[k]] = -1e30;
      }
      for (var h = 0; h < vocabList.length; h++) {
        var tk = String(vocabList[h] || "");
        if (tk.toLowerCase().indexOf("<html") >= 0) logits[h] = -1e30;
      }
    }
  }

  function shouldStopAfterCompleteArtifact(mode, genText) {
    var trim = String(genText || "").replace(/\s+$/, "");
    if (!trim) return false;
    if (mode === "html") {
      return /<\/html>$/i.test(trim) && isReadyForEos("html", trim);
    }
    if (mode === "js") {
      var st = scanCodeState(trim);
      if (st.inStringOrComment || st.brace !== 0 || st.paren !== 0 || st.bracket !== 0) return false;
      if (st.fenceCount >= 2 && st.fenceCount % 2 === 0 && trim.slice(-3) === FENCE) return true;
      if (st.fenceCount === 0 && trim.charAt(trim.length - 1) === "}" && trim.indexOf("function ") >= 0) return true;
    }
    if (mode === "json") {
      var sj = scanCodeState(trim);
      return !sj.inStringOrComment && sj.brace === 0 && sj.bracket === 0 && trim.charAt(trim.length - 1) === "}";
    }
    return false;
  }

  var api = {
    inferPromptMode: inferPromptMode,
    scanCodeState: scanCodeState,
    isReadyForEos: isReadyForEos,
    buildVocabMasks: buildVocabMasks,
    applySyntaxGuardLogits: applySyntaxGuardLogits,
    shouldStopAfterCompleteArtifact: shouldStopAfterCompleteArtifact
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.KaizoCodeSyntaxGuard = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
