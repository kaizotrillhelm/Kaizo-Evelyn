/* evelyn_typed_holes.js - Zero-dependency ES5 Mini-LSP, typed-hole extractor, surgical slicer.
   Lexer-safe JS/JSDoc types, "." completions, member/arity checks, TODO holes, function-only slices.
   Plain ES5, file:// and Node. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var MF = null;
  try { MF = isNode ? require("./evelyn_manual_forge.js") : root.EvelynManualForge; } catch (e0) { MF = null; }

  var BUILTIN_MEMBERS = {
    Map: {
      methods: {
        get: { min: 1, max: 1, ret: "$V" }, set: { min: 2, max: 2, ret: "Map" },
        has: { min: 1, max: 1, ret: "boolean" }, "delete": { min: 1, max: 1, ret: "boolean" },
        clear: { min: 0, max: 0, ret: "void" }, keys: { min: 0, max: 0, ret: "Iterator" },
        values: { min: 0, max: 0, ret: "Iterator" }, entries: { min: 0, max: 0, ret: "Iterator" },
        forEach: { min: 1, max: 2, ret: "void" }
      },
      props: { size: "number" }
    },
    Set: {
      methods: {
        add: { min: 1, max: 1, ret: "Set" }, has: { min: 1, max: 1, ret: "boolean" },
        "delete": { min: 1, max: 1, ret: "boolean" }, clear: { min: 0, max: 0, ret: "void" },
        values: { min: 0, max: 0, ret: "Iterator" }, forEach: { min: 1, max: 2, ret: "void" }
      },
      props: { size: "number" }
    },
    Array: {
      methods: {
        push: { min: 1, max: 99, ret: "number" }, pop: { min: 0, max: 0, ret: "$T" },
        shift: { min: 0, max: 0, ret: "$T" }, unshift: { min: 1, max: 99, ret: "number" },
        slice: { min: 0, max: 2, ret: "Array" }, splice: { min: 1, max: 99, ret: "Array" },
        indexOf: { min: 1, max: 2, ret: "number" }, map: { min: 1, max: 2, ret: "Array" },
        filter: { min: 1, max: 2, ret: "Array" }, forEach: { min: 1, max: 2, ret: "void" },
        join: { min: 0, max: 1, ret: "string" }, sort: { min: 0, max: 1, ret: "Array" }
      },
      props: { length: "number" }
    },
    String: {
      methods: {
        charAt: { min: 1, max: 1, ret: "string" }, indexOf: { min: 1, max: 2, ret: "number" },
        slice: { min: 1, max: 2, ret: "string" }, split: { min: 0, max: 2, ret: "Array" },
        replace: { min: 2, max: 2, ret: "string" }, toLowerCase: { min: 0, max: 0, ret: "string" },
        trim: { min: 0, max: 0, ret: "string" }
      },
      props: { length: "number" }
    },
    Math: {
      methods: {
        abs: { min: 1, max: 1, ret: "number" }, floor: { min: 1, max: 1, ret: "number" },
        min: { min: 1, max: 99, ret: "number" }, max: { min: 1, max: 99, ret: "number" },
        sqrt: { min: 1, max: 1, ret: "number" }, random: { min: 0, max: 0, ret: "number" }
      },
      props: { PI: "number" }
    },
    Object: { methods: { keys: { min: 1, max: 1, ret: "Array" } }, props: {} },
    JSON: { methods: { parse: { min: 1, max: 2, ret: "any" }, stringify: { min: 1, max: 3, ret: "string" } }, props: {} }
  };

  var KEYWORDS = Object.create(null);
  ("if else for while return throw new var function this true false null undefined").split(" ").forEach(function (w) { KEYWORDS[w] = 1; });

  function trim(s) { return String(s || "").replace(/^\s+|\s+$/g, ""); }

  function editDistance(a, b) {
    if (MF && typeof MF.editDistance === "function") return MF.editDistance(a, b);
    a = String(a || "").toLowerCase(); b = String(b || "").toLowerCase();
    var m = a.length, n = b.length, i, j;
    if (Math.abs(m - n) > 6) return 99;
    var prev = new Int32Array(n + 1), curr = new Int32Array(n + 1);
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      curr[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var d1 = prev[j] + 1, d2 = curr[j - 1] + 1, d3 = prev[j - 1] + cost;
        curr[j] = d1 < d2 ? (d1 < d3 ? d1 : d3) : (d2 < d3 ? d2 : d3);
      }
      var tmp = prev; prev = curr; curr = tmp;
    }
    return prev[n];
  }

  function buildCodeMask(src) {
    var n = src.length, mask = new Uint8Array(n), i = 0, ch, nxt, inStr = 0;
    while (i < n) {
      ch = src.charAt(i);
      nxt = i + 1 < n ? src.charAt(i + 1) : "";
      if (inStr) {
        mask[i] = 1;
        if (ch === "\\" && i + 1 < n) { mask[i + 1] = 1; i += 2; continue; }
        if (ch === inStr) inStr = 0;
        i++; continue;
      }
      if (ch === "/" && nxt === "/") {
        while (i < n && src.charAt(i) !== "\n") { mask[i] = 2; i++; }
        continue;
      }
      if (ch === "/" && nxt === "*") {
        mask[i] = 2; mask[i + 1] = 2; i += 2;
        while (i < n) {
          mask[i] = 2;
          if (src.charAt(i) === "*" && i + 1 < n && src.charAt(i + 1) === "/") { mask[i + 1] = 2; i += 2; break; }
          i++;
        }
        continue;
      }
      if (ch === "\"" || ch === "'") { inStr = ch; mask[i] = 1; i++; continue; }
      i++;
    }
    return mask;
  }

  function findMatchingBrace(src, mask, openPos) {
    var depth = 0, i, ch;
    for (i = openPos; i < src.length; i++) {
      if (mask[i] !== 0) continue;
      ch = src.charAt(i);
      if (ch === "{") depth++;
      else if (ch === "}") { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  function findMatchingParen(src, mask, openPos) {
    var depth = 0, i, ch;
    for (i = openPos; i < src.length; i++) {
      if (mask[i] !== 0) continue;
      ch = src.charAt(i);
      if (ch === "(") depth++;
      else if (ch === ")") { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  function lineOfPos(src, pos) {
    var line = 1, i;
    for (i = 0; i < pos && i < src.length; i++) if (src.charAt(i) === "\n") line++;
    return line;
  }

  function posOfLine(src, lineNum) {
    if (lineNum <= 1) return 0;
    var cur = 1, i;
    for (i = 0; i < src.length; i++) {
      if (src.charAt(i) === "\n") { cur++; if (cur === lineNum) return i + 1; }
    }
    return src.length;
  }

  function splitArgsTopLevel(argStr) {
    var s = trim(argStr);
    if (!s) return [];
    var out = [], cur = "", depth = 0, inStr = 0, i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (inStr) { cur += ch; if (ch === inStr && s.charAt(i - 1) !== "\\") inStr = 0; continue; }
      if (ch === "\"" || ch === "'") { inStr = ch; cur += ch; continue; }
      if (ch === "(" || ch === "[" || ch === "{") { depth++; cur += ch; continue; }
      if (ch === ")" || ch === "]" || ch === "}") { depth--; cur += ch; continue; }
      if (ch === "," && depth === 0) { out.push(trim(cur)); cur = ""; continue; }
      cur += ch;
    }
    if (trim(cur)) out.push(trim(cur));
    return out;
  }

  function parseTypeSpec(raw) {
    var s = trim(String(raw || "")).replace(/\s*\|\s*(undefined|null)\b/g, "");
    var m;
    m = /^Map<\s*([^,>]+)\s*,\s*([^>]+)\s*>$/.exec(s);
    if (m) return { base: "Map", k: trim(m[1]), v: trim(m[2]) };
    m = /^Set<\s*([^>]+)\s*>$/.exec(s);
    if (m) return { base: "Set", t: trim(m[1]) };
    m = /^Array<\s*([^>]+)\s*>$/.exec(s);
    if (m) return { base: "Array", t: trim(m[1]) };
    m = /^([A-Za-z_$][A-Za-z0-9_$]*)\[\]$/.exec(s);
    if (m) return { base: "Array", t: trim(m[1]) };
    if (/^string$/i.test(s)) return { base: "String" };
    if (/^number$/i.test(s)) return { base: "Number" };
    if (/^boolean$/i.test(s)) return { base: "Boolean" };
    return { base: s || "any" };
  }

  function parseJsDocTypes(src) {
    var typedefs = Object.create(null), m, i;
    var tdRe = /\/\*\*[\s\S]*?@typedef\s+\{\{\s*([^}]+)\s*\}\}\s+([A-Za-z_$][A-Za-z0-9_$]*)[\s\S]*?\*\//g;
    while ((m = tdRe.exec(src)) !== null) {
      var fields = Object.create(null);
      var parts = m[1].split(",");
      for (i = 0; i < parts.length; i++) {
        var fm = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*([^,]+)\s*$/.exec(parts[i]);
        if (fm) fields[fm[1]] = parseTypeSpec(fm[2]);
      }
      typedefs[m[2]] = { name: m[2], props: fields, raw: m[0] };
    }
    return typedefs;
  }

  function parseJsDocBefore(src, fnStart) {
    var i = fnStart - 1;
    while (i >= 0 && /[ \t\r\n]/.test(src.charAt(i))) i--;
    if (i < 1 || src.slice(i - 1, i + 1) !== "*/") return { text: "", start: fnStart, params: Object.create(null), returns: null };
    var open = src.lastIndexOf("/**", i - 1);
    if (open < 0) return { text: "", start: fnStart, params: Object.create(null), returns: null };
    var doc = src.slice(open, i + 1);
    var params = Object.create(null), ret = null, m;
    var pRe = /@param\s+\{([^}]+)\}\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
    while ((m = pRe.exec(doc)) !== null) params[m[2]] = parseTypeSpec(m[1]);
    m = /@returns?\s+\{([^}]+)\}/.exec(doc);
    if (m) ret = parseTypeSpec(m[1]);
    return { text: doc, start: open, params: params, returns: ret };
  }

  function inferExprType(expr, env, model) {
    expr = trim(expr);
    if (!expr) return { base: "any" };
    if (/^new\s+Map\b/.test(expr)) return { base: "Map", k: "any", v: "any" };
    if (/^new\s+Set\b/.test(expr)) return { base: "Set", t: "any" };
    var nm = /^new\s+([A-Z][A-Za-z0-9_$]*)\b/.exec(expr);
    if (nm) return { base: nm[1] };
    if (expr.charAt(0) === "[") return { base: "Array", t: "any" };
    if (expr.charAt(0) === "\"" || expr.charAt(0) === "'") return { base: "String" };
    if (/^-?\d+(?:\.\d+)?$/.test(expr)) return { base: "Number" };
    if (expr === "true" || expr === "false") return { base: "Boolean" };
    if (env && env[expr]) return env[expr];
    var callM = /^([A-Za-z_$][A-Za-z0-9_$.]*)\.([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(expr);
    if (callM && env) {
      var recvT = resolveReceiverType(callM[1], env, model);
      var mem = lookupMember(recvT, callM[2], model);
      if (mem && mem.ret) return parseTypeSpec(mem.ret);
    }
    var propM = /^([A-Za-z_$][A-Za-z0-9_$.]*)\.([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(expr);
    if (propM && env) {
      var rT = resolveReceiverType(propM[1], env, model);
      var pm = lookupMember(rT, propM[2], model);
      if (pm && pm.propType) return pm.propType;
    }
    return { base: "any" };
  }

  function inferThisFields(ctorBody) {
    var fields = Object.create(null), m;
    var re = /(?:\/\*\*[\s\S]*?@type\s+\{([^}]+)\}[\s\S]*?\*\/\s*)?this\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^;\n]+)/g;
    while ((m = re.exec(ctorBody)) !== null) {
      if (m[1]) fields[m[2]] = parseTypeSpec(m[1]);
      else fields[m[2]] = inferExprType(trim(m[3]), null, null);
    }
    return fields;
  }

  function parseFileModel(src) {
    src = String(src || "");
    var mask = buildCodeMask(src);
    var typedefs = parseJsDocTypes(src);
    var classes = Object.create(null);
    var functions = [];
    var m;

    var fnRe = /\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*\{/g;
    while ((m = fnRe.exec(src)) !== null) {
      if (mask[m.index] !== 0) continue;
      var openBrace = m.index + m[0].length - 1;
      var closeBrace = findMatchingBrace(src, mask, openBrace);
      if (closeBrace < 0) continue;
      var doc = parseJsDocBefore(src, m.index);
      var body = src.slice(openBrace, closeBrace + 1);
      var isHole = /Error\(["']TODO["']\)|\/\*\s*TODO\s*\*\/|\/\/\s*TODO\b/.test(body);
      functions.push({
        name: m[1], className: null, start: m.index, docStart: doc.start,
        header: trim(src.slice(doc.start, openBrace + 1)),
        sigLine: "function " + m[1] + "(" + trim(m[2]) + ")",
        bodyStart: openBrace, bodyEnd: closeBrace + 1,
        params: doc.params, paramNames: splitArgsTopLevel(m[2]), returns: doc.returns,
        isHole: isHole
      });
      if (/^[A-Z]/.test(m[1])) {
        classes[m[1]] = {
          name: m[1], start: doc.start, end: closeBrace + 1,
          ctorText: trim(src.slice(doc.start, closeBrace + 1)),
          fields: inferThisFields(body), methods: Object.create(null)
        };
      }
    }

    var protoRe = /\b([A-Z][A-Za-z0-9_$]*)\.prototype\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*function\s*\(([^)]*)\)\s*\{/g;
    while ((m = protoRe.exec(src)) !== null) {
      if (mask[m.index] !== 0) continue;
      var cName = m[1], mName = m[2];
      var ob = m.index + m[0].length - 1;
      var cb = findMatchingBrace(src, mask, ob);
      if (cb < 0) continue;
      var pDoc = parseJsDocBefore(src, m.index);
      var pBody = src.slice(ob, cb + 1);
      var pmNames = splitArgsTopLevel(m[3]);
      if (!classes[cName]) classes[cName] = { name: cName, start: m.index, end: cb + 1, ctorText: "", fields: Object.create(null), methods: Object.create(null) };
      classes[cName].methods[mName] = { min: pmNames.length, max: pmNames.length, ret: pDoc.returns ? pDoc.returns.base : "any", sig: mName + "(" + trim(m[3]) + ")" };
      functions.push({
        name: cName + "." + mName, methodName: mName, className: cName,
        start: m.index, docStart: pDoc.start,
        header: trim(src.slice(pDoc.start, ob + 1)),
        sigLine: cName + ".prototype." + mName + " = function (" + trim(m[3]) + ")",
        bodyStart: ob, bodyEnd: cb + 1,
        params: pDoc.params, paramNames: pmNames, returns: pDoc.returns,
        isHole: /Error\(["']TODO["']\)|\/\*\s*TODO\s*\*\/|\/\/\s*TODO\b/.test(pBody)
      });
    }
    return { src: src, mask: mask, typedefs: typedefs, classes: classes, functions: functions };
  }

  function lookupMember(typeSpec, memberName, model) {
    if (!typeSpec || !typeSpec.base || typeSpec.base === "any") return null;
    var base = typeSpec.base;
    if (BUILTIN_MEMBERS[base]) {
      var bm = BUILTIN_MEMBERS[base];
      if (bm.methods[memberName]) {
        var md = bm.methods[memberName];
        var ret = md.ret === "$V" ? (typeSpec.v || "any") : (md.ret === "$T" ? (typeSpec.t || "any") : md.ret);
        return { kind: "method", min: md.min, max: md.max, ret: ret };
      }
      if (bm.props[memberName]) return { kind: "prop", propType: parseTypeSpec(bm.props[memberName]) };
      return { unknown: true, owner: base };
    }
    if (model && model.typedefs && model.typedefs[base]) {
      var td = model.typedefs[base];
      if (td.props[memberName]) return { kind: "prop", propType: td.props[memberName] };
      return { unknown: true, owner: base };
    }
    if (model && model.classes && model.classes[base]) {
      var cl = model.classes[base];
      if (cl.fields[memberName]) return { kind: "prop", propType: cl.fields[memberName] };
      if (cl.methods[memberName]) return { kind: "method", min: cl.methods[memberName].min, max: cl.methods[memberName].max, ret: cl.methods[memberName].ret };
      return { unknown: true, owner: base };
    }
    return null;
  }

  function validMembersForType(typeSpec, model) {
    if (!typeSpec || !typeSpec.base || typeSpec.base === "any") return [];
    var base = typeSpec.base, out = [], k;
    if (BUILTIN_MEMBERS[base]) {
      for (k in BUILTIN_MEMBERS[base].methods) out.push(k);
      for (k in BUILTIN_MEMBERS[base].props) out.push(k);
    } else if (model && model.typedefs && model.typedefs[base]) {
      for (k in model.typedefs[base].props) out.push(k);
    } else if (model && model.classes && model.classes[base]) {
      for (k in model.classes[base].fields) out.push(k);
      for (k in model.classes[base].methods) out.push(k);
    }
    return out;
  }

  function resolveReceiverType(recv, env, model) {
    if (recv === "Math" || recv === "Object" || recv === "JSON") return { base: recv };
    if (env && env[recv]) return env[recv];
    var dot = recv.lastIndexOf(".");
    if (dot > 0) {
      var parent = resolveReceiverType(recv.slice(0, dot), env, model);
      var mem = lookupMember(parent, recv.slice(dot + 1), model);
      if (mem && mem.propType) return mem.propType;
    }
    return { base: "any" };
  }

  function buildLexicalScopeTable(model, fn, upToPos) {
    var env = Object.create(null), k;
    if (fn && fn.className && model.classes[fn.className]) {
      env["this"] = { base: fn.className };
      var cls = model.classes[fn.className];
      for (k in cls.fields) env["this." + k] = cls.fields[k];
    }
    if (fn && fn.params) for (k in fn.params) env[k] = fn.params[k];
    if (fn) {
      var slice = model.src.slice(fn.bodyStart, Math.min(upToPos, fn.bodyEnd));
      var varRe = /\bvar\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^;,\n]+)/g, m;
      while ((m = varRe.exec(slice)) !== null) env[m[1]] = inferExprType(m[2], env, model);
    }
    return env;
  }

  function findEnclosingFn(model, pos) {
    var best = null, i, f;
    for (i = 0; i < model.functions.length; i++) {
      f = model.functions[i];
      if (f.start <= pos && pos <= f.bodyEnd) {
        if (!best || (f.bodyEnd - f.start) < (best.bodyEnd - best.start)) best = f;
      }
    }
    return best;
  }

  function getCompletionsAtDot(code, cursorOffset) {
    var model = parseFileModel(code);
    var pos = cursorOffset === undefined ? code.length : cursorOffset;
    var look = pos;
    while (look > 0 && /[\s};]/.test(code.charAt(look - 1))) look--;
    var before = code.slice(0, pos);
    /* A spliced hole body may have a closing brace added so the file still parses.
       Completion looks at the member being typed, just before that closer. */
    var tail = before.replace(/\s+$/, "").replace(/\n\}[;]?\s*$/, "");
    var m = /([A-Za-z_$][A-Za-z0-9_$.]*)\.\s*([A-Za-z0-9_$]*)$/.exec(tail);
    if (!m) return { receiver: null, receiverType: "any", prefix: "", members: [] };
    var fn = findEnclosingFn(model, look) || findEnclosingFn(model, pos);
    var env = buildLexicalScopeTable(model, fn, look > 0 ? look : pos);
    var recvType = resolveReceiverType(m[1], env, model);
    var all = validMembersForType(recvType, model);
    var prefix = m[2] || "", filtered = [], i;
    for (i = 0; i < all.length; i++) if (!prefix || all[i].indexOf(prefix) === 0) filtered.push(all[i]);
    return { receiver: m[1], receiverType: recvType.base, prefix: prefix, members: filtered };
  }

  function diagnoseJs(code) {
    var errors = [], src = String(code || "");
    try { new Function(src); }
    catch (e) {
      return [{ code: "EVL_SYNTAX", message: "JS syntax error: " + String(e && e.message || e).slice(0, 160), pos: 0, line: 1 }];
    }
    var model = parseFileModel(src), i, fn, m;
    for (i = 0; i < model.functions.length; i++) {
      fn = model.functions[i];
      if (fn.isHole) {
        errors.push({ code: "EVL_TODO", message: "Function '" + fn.name + "' still contains an unfilled TODO stub.", pos: fn.bodyStart, line: lineOfPos(src, fn.bodyStart) });
        continue;
      }
      var body = src.slice(fn.bodyStart, fn.bodyEnd);
      var accessRe = /\b([A-Za-z_$][A-Za-z0-9_$.]*)\.([A-Za-z_$][A-Za-z0-9_$]*)(\s*\()?/g;
      while ((m = accessRe.exec(body)) !== null) {
        var absPos = fn.bodyStart + m.index;
        if (model.mask[absPos] !== 0) continue;
        var recv = m[1], memName = m[2], isCall = !!m[3];
        if (KEYWORDS[recv] || recv === "prototype" || recv.indexOf(".prototype") >= 0) continue;
        var localEnv = buildLexicalScopeTable(model, fn, absPos);
        var recvType = resolveReceiverType(recv, localEnv, model);
        if (!recvType || recvType.base === "any") continue;
        var info = lookupMember(recvType, memName, model);
        if (info && info.unknown) {
          var valid = validMembersForType(recvType, model), best = null, bestD = 99, k;
          for (k = 0; k < valid.length; k++) {
            var d = editDistance(memName, valid[k]);
            if (d < bestD) { bestD = d; best = valid[k]; }
          }
          errors.push({
            code: "EVL_BAD_MEMBER",
            message: "Unknown member '" + memName + "' on " + info.owner + " '" + recv + "'" +
              (best && bestD <= 4 ? ("; did you mean '" + best + "'?") : ("; valid: " + valid.slice(0, 6).join(", "))),
            pos: absPos, line: lineOfPos(src, absPos), symbol: info.owner + "." + memName
          });
        } else if (info && info.kind === "method" && isCall) {
          var pOpen = absPos + m[0].length - 1;
          var pClose = findMatchingParen(src, model.mask, pOpen);
          if (pClose > pOpen) {
            var args = splitArgsTopLevel(src.slice(pOpen + 1, pClose));
            if (args.length < info.min || args.length > info.max) {
              errors.push({
                code: "EVL_BAD_ARITY",
                message: "Method '" + recvType.base + "." + memName + "' expects " +
                  (info.min === info.max ? info.min : (info.min + ".." + info.max)) + " arg(s), got " + args.length + ".",
                pos: absPos, line: lineOfPos(src, absPos), symbol: recvType.base + "." + memName
              });
            }
          }
        }
      }
    }
    return errors;
  }

  function extractHoles(code) {
    var model = parseFileModel(code), holes = [], i, k, fn;
    var typedefBlock = [];
    for (k in model.typedefs) typedefBlock.push(model.typedefs[k].raw);
    var tdText = typedefBlock.join("\n");
    for (i = 0; i < model.functions.length; i++) {
      fn = model.functions[i];
      if (!fn.isHole) continue;
      var typeLines = [];
      if (tdText) typeLines.push(tdText);
      if (fn.className && model.classes[fn.className]) {
        var cl = model.classes[fn.className];
        if (cl.ctorText) typeLines.push(cl.ctorText);
        var sibs = [];
        for (k in cl.methods) if (k !== fn.methodName) sibs.push("// sibling method " + cl.methods[k].sig);
        if (sibs.length) typeLines.push(sibs.join("\n"));
      }
      holes.push({
        name: fn.name, methodName: fn.methodName || fn.name, className: fn.className,
        header: fn.header, sigLine: fn.sigLine, bodyStart: fn.bodyStart, bodyEnd: fn.bodyEnd,
        typeContext: typeLines.join("\n\n")
      });
    }
    return holes;
  }

  function spliceBody(sourceCode, bodyStart, bodyEnd, generatedBody) {
    var b = String(generatedBody || "").replace(/^\s*\{/, "");
    b = b.replace(/\s+$/, "");
    if (b.slice(-1) !== "}") b += "\n}";
    return sourceCode.slice(0, bodyStart + 1) + "\n" + b + sourceCode.slice(bodyEnd);
  }

  function sliceEnclosingFunction(code, posOrLine, isLine) {
    var model = parseFileModel(code);
    var pos = isLine ? posOfLine(code, posOrLine) : (posOrLine || 0);
    var fn = findEnclosingFn(model, pos);
    if (!fn) return null;
    return {
      name: fn.name, header: fn.header,
      fullSlice: trim(code.slice(fn.docStart, fn.bodyEnd)),
      bodyStart: fn.bodyStart, bodyEnd: fn.bodyEnd,
      startLine: lineOfPos(code, fn.docStart), endLine: lineOfPos(code, fn.bodyEnd)
    };
  }

  function validateSkeletonContracts(code) {
    return diagnoseJs(code).filter(function (d) { return d.code !== "EVL_TODO"; });
  }

  function detectUnfilledHolesRemaining(code) { return extractHoles(code).length; }

  function verifyHoleSpanBoundaries(src, hole) {
    return src.charAt(hole.bodyStart) === "{" && src.charAt(hole.bodyEnd - 1) === "}";
  }

  var API = {
    BUILTIN_MEMBERS: BUILTIN_MEMBERS,
    buildCodeMask: buildCodeMask,
    parseFileModel: parseFileModel,
    parseJsDocTypes: parseJsDocTypes,
    parseTypeSpec: parseTypeSpec,
    getCompletionsAtDot: getCompletionsAtDot,
    diagnoseJs: diagnoseJs,
    extractHoles: extractHoles,
    spliceBody: spliceBody,
    sliceEnclosingFunction: sliceEnclosingFunction,
    validateSkeletonContracts: validateSkeletonContracts,
    detectUnfilledHolesRemaining: detectUnfilledHolesRemaining,
    verifyHoleSpanBoundaries: verifyHoleSpanBoundaries,
    editDistance: editDistance,
    buildLexicalScopeTable: buildLexicalScopeTable,
    inferExpressionType: inferExprType
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynTypedHoles = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
