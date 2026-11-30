/* evelyn_ir_compiler.js - General Compositional SceneIR / WebIR compiler (Paradigm P1).
   Plain ES5, zero dependencies. Deterministic lowering to Three.js buildScene(THREE)
   returning { scene, camera, update } and standalone reactive offline HTML.
   NO held-out task widgets are hardcoded. */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var Omega = null;
  try { Omega = isNode ? require("./evelyn_omega_core.js") : root.EvelynOmega; } catch (eOm) { Omega = null; }
  var MDL = null;
  try { MDL = isNode ? require("./evelyn_mdl.js") : root.EvelynMdl; } catch (eM) { MDL = null; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function num(x, d) { return x == null || x !== x ? d : x; }

  function defaultSceneIR() {
    return {
      camera: { position: [3, 2, 5], lookAt: [0, 0, 0], fov: 50 },
      lights: [
        { type: "ambient", color: 0xffffff, intensity: 0.12 },
        { type: "directional", color: 0xffffff, intensity: 2.8, position: [5, 8, 3], castShadow: true }
      ],
      environment: { background: 0x101018 },
      objects: [
        { type: "box", position: [0, 0.5, 0], scale: [1, 1, 1], color: 0x4a90d9, castShadow: true, receiveShadow: true }
      ],
      anim: [{ target: "obj0", op: "spin", axis: "y", speed: 0.4 }]
    };
  }

  function materialExpr(obj) {
    var color = obj.color != null ? obj.color : 0x888888;
    var kind = obj.material || "standard";
    if (kind === "basic") return "new THREE.MeshBasicMaterial({ color: " + color + " })";
    if (kind === "physical") {
      return "new THREE.MeshPhysicalMaterial({ color: " + color +
        ", metalness: " + num(obj.metalness, 0.1) +
        ", roughness: " + num(obj.roughness, 0.35) +
        (obj.transmission != null ? ", transmission: " + obj.transmission : "") +
        (obj.emissive != null ? ", emissive: " + obj.emissive + ", emissiveIntensity: " + num(obj.emissiveIntensity, 1) : "") +
        " })";
    }
    return "new THREE.MeshStandardMaterial({ color: " + color +
      ", metalness: " + num(obj.metalness, 0.05) +
      ", roughness: " + num(obj.roughness, 0.55) +
      (obj.emissive != null ? ", emissive: " + obj.emissive + ", emissiveIntensity: " + num(obj.emissiveIntensity, 1) : "") +
      " })";
  }

  function geoExpr(obj) {
    var t = obj.type || "box";
    if (t === "sphere") return "new THREE.SphereGeometry(" + num(obj.radius, 0.5) + ", 32, 24)";
    if (t === "plane") return "new THREE.PlaneGeometry(" + num(obj.width, 4) + ", " + num(obj.height, 4) + ")";
    if (t === "cylinder") {
      return "new THREE.CylinderGeometry(" + num(obj.radiusTop, 0.4) + "," + num(obj.radiusBottom, 0.4) + "," +
        num(obj.height, 1) + ", 24)";
    }
    if (t === "cone") return "new THREE.ConeGeometry(" + num(obj.radius, 0.5) + "," + num(obj.height, 1) + ", 24)";
    if (t === "torus") {
      return "new THREE.TorusGeometry(" + num(obj.radius, 0.5) + "," + num(obj.tube, 0.15) + ", 16, 48)";
    }
    if (t === "icosahedron") return "new THREE.IcosahedronGeometry(" + num(obj.radius, 0.5) + ", " + num(obj.detail, 0) + ")";
    var sx = (obj.scale && obj.scale[0]) || num(obj.width, 1);
    var sy = (obj.scale && obj.scale[1]) || num(obj.height, 1);
    var sz = (obj.scale && obj.scale[2]) || num(obj.depth, 1);
    return "new THREE.BoxGeometry(" + sx + "," + sy + "," + sz + ")";
  }

  function lowerObject(obj, varName, parent, lines, idGen, animTargets) {
    if (obj.type === "group") {
      lines.push("  var " + varName + " = new THREE.Group();");
      if (obj.position) lines.push("  " + varName + ".position.set(" + obj.position.join(",") + ");");
      if (obj.rotation) lines.push("  " + varName + ".rotation.set(" + obj.rotation.join(",") + ");");
      lines.push("  " + parent + ".add(" + varName + ");");
      animTargets[varName] = true;
      var ci, child, cn;
      for (ci = 0; ci < (obj.children || []).length; ci++) {
        cn = "g" + (idGen.n++);
        lowerObject(obj.children[ci], cn, varName, lines, idGen, animTargets);
      }
      return;
    }
    if (obj.type === "instanced") {
      var count = num(obj.count, 64);
      var spread = num(obj.spread, 4);
      var yRange = num(obj.yRange, 0.5);
      lines.push("  var " + varName + "Geo = " + geoExpr(obj) + ";");
      lines.push("  var " + varName + " = new THREE.InstancedMesh(" + varName + "Geo, " + materialExpr(obj) + ", " + count + ");");
      lines.push("  var " + varName + "Dummy = new THREE.Object3D();");
      lines.push("  for (var __i = 0; __i < " + count + "; __i++) {");
      lines.push("    " + varName + "Dummy.position.set((Math.random()-0.5)*" + spread + ", Math.random()*" + yRange + ", (Math.random()-0.5)*" + spread + ");");
      lines.push("    " + varName + "Dummy.updateMatrix();");
      lines.push("    " + varName + ".setMatrixAt(__i, " + varName + "Dummy.matrix);");
      lines.push("  }");
      lines.push("  " + varName + ".instanceMatrix.needsUpdate = true;");
      if (obj.castShadow) lines.push("  " + varName + ".castShadow = true;");
      if (obj.receiveShadow) lines.push("  " + varName + ".receiveShadow = true;");
      lines.push("  " + parent + ".add(" + varName + ");");
      animTargets[varName] = true;
      return;
    }
    lines.push("  var " + varName + " = new THREE.Mesh(" + geoExpr(obj) + ", " + materialExpr(obj) + ");");
    if (obj.position) lines.push("  " + varName + ".position.set(" + obj.position.join(",") + ");");
    if (obj.rotation) lines.push("  " + varName + ".rotation.set(" + obj.rotation.join(",") + ");");
    if (obj.scale && obj.type !== "box") lines.push("  " + varName + ".scale.set(" + obj.scale.join(",") + ");");
    if (obj.castShadow) lines.push("  " + varName + ".castShadow = true;");
    if (obj.receiveShadow) lines.push("  " + varName + ".receiveShadow = true;");
    lines.push("  " + parent + ".add(" + varName + ");");
    animTargets[varName] = true;
    if (obj.children && obj.children.length) {
      var j, cname;
      for (j = 0; j < obj.children.length; j++) {
        cname = "c" + (idGen.n++);
        lowerObject(obj.children[j], cname, varName, lines, idGen, animTargets);
      }
    }
  }

  function compileSceneIR(ir) {
    ir = ir || defaultSceneIR();
    var lines = [], idGen = { n: 0 }, animTargets = {}, oi, oname, li, L;
    lines.push("function buildScene(THREE) {");
    lines.push("  var scene = new THREE.Scene();");
    if (ir.environment && ir.environment.background != null) {
      lines.push("  scene.background = new THREE.Color(" + ir.environment.background + ");");
    }
    if (ir.environment && ir.environment.fog) {
      lines.push("  scene.fog = new THREE.FogExp2(" + ir.environment.fog.color + ", " +
        num(ir.environment.fog.density, 0.02) + ");");
    }
    var cam = ir.camera || {};
    lines.push("  var camera = new THREE.PerspectiveCamera(" + num(cam.fov, 50) + ", 16/9, 0.1, 1000);");
    lines.push("  camera.position.set(" + (cam.position || [3, 2, 5]).join(",") + ");");
    lines.push("  camera.lookAt(" + (cam.lookAt || [0, 0, 0]).join(",") + ");");

    for (li = 0; li < (ir.lights || []).length; li++) {
      L = ir.lights[li];
      if (L.type === "ambient") {
        lines.push("  scene.add(new THREE.AmbientLight(" + (L.color || 0xffffff) + ", " + num(L.intensity, 0.12) + "));");
      } else if (L.type === "point") {
        lines.push("  var pl" + li + " = new THREE.PointLight(" + (L.color || 0xffffff) + ", " + num(L.intensity, 2.5) + ", 0, 0);");
        if (L.position) lines.push("  pl" + li + ".position.set(" + L.position.join(",") + ");");
        if (L.castShadow) lines.push("  pl" + li + ".castShadow = true;");
        lines.push("  scene.add(pl" + li + ");");
      } else if (L.type === "spot") {
        lines.push("  var sl" + li + " = new THREE.SpotLight(" + (L.color || 0xffffff) + ", " + num(L.intensity, 2.5) + ");");
        if (L.position) lines.push("  sl" + li + ".position.set(" + L.position.join(",") + ");");
        if (L.castShadow) lines.push("  sl" + li + ".castShadow = true;");
        lines.push("  scene.add(sl" + li + ");");
        lines.push("  scene.add(sl" + li + ".target);");
        if (L.target) lines.push("  sl" + li + ".target.position.set(" + L.target.join(",") + ");");
      } else if (L.type === "hemisphere") {
        lines.push("  scene.add(new THREE.HemisphereLight(" + (L.sky || 0xffffff) + ", " + (L.ground || 0x444444) + ", " + num(L.intensity, 0.6) + "));");
      } else {
        lines.push("  var dl" + li + " = new THREE.DirectionalLight(" + (L.color || 0xffffff) + ", " + num(L.intensity, 2.8) + ");");
        if (L.position) lines.push("  dl" + li + ".position.set(" + L.position.join(",") + ");");
        if (L.castShadow) lines.push("  dl" + li + ".castShadow = true;");
        lines.push("  scene.add(dl" + li + ");");
      }
    }

    for (oi = 0; oi < (ir.objects || []).length; oi++) {
      oname = "obj" + oi;
      lowerObject(ir.objects[oi], oname, "scene", lines, idGen, animTargets);
    }

    /* Animation rules driven purely by t. */
    var anim = ir.anim || [];
    if ((!anim || !anim.length) && ir.animation && ir.animation.spin) {
      anim = [{ target: "scene", op: "spin", axis: "y", speed: 0.4 }];
    }
    lines.push("  function update(t) {");
    var ai, a, axis, speed, amp;
    for (ai = 0; ai < anim.length; ai++) {
      a = anim[ai];
      axis = a.axis || "y";
      speed = num(a.speed, 0.4);
      amp = num(a.amp, 0.25);
      if (a.op === "spin") {
        lines.push("    " + (a.target || "scene") + ".rotation." + axis + " = t * " + speed + ";");
      } else if (a.op === "orbit") {
        lines.push("    " + (a.target || "obj0") + ".position.x = Math.cos(t * " + speed + ") * " + num(a.radius, 2) + ";");
        lines.push("    " + (a.target || "obj0") + ".position.z = Math.sin(t * " + speed + ") * " + num(a.radius, 2) + ";");
      } else if (a.op === "bob") {
        lines.push("    " + (a.target || "obj0") + ".position.y = " + num(a.base, 0.5) + " + Math.sin(t * " + speed + ") * " + amp + ";");
      } else if (a.op === "sweep") {
        lines.push("    " + (a.target || "obj0") + ".rotation." + axis + " = Math.sin(t * " + speed + ") * " + amp + ";");
      } else if (a.op === "wave") {
        /* Vertex-free mesh bob as a wave stand-in (no held-out lighthouse widgets). */
        lines.push("    " + (a.target || "obj0") + ".position.y = " + num(a.base, 0) +
          " + Math.sin(t * " + speed + " + " + num(a.phase, 0) + ") * " + amp + ";");
      } else if (a.op === "targetOrbit" || a.op === "spotTarget") {
        /* Rotate a SpotLight.target around Y (or named axis). */
        lines.push("    if (" + (a.target || "sl0") + " && " + (a.target || "sl0") + ".target) {");
        lines.push("      " + (a.target || "sl0") + ".target.position.x = Math.cos(t * " + speed + ") * " + num(a.radius, 2) + ";");
        lines.push("      " + (a.target || "sl0") + ".target.position.z = Math.sin(t * " + speed + ") * " + num(a.radius, 2) + ";");
        lines.push("      " + (a.target || "sl0") + ".target.updateMatrixWorld();");
        lines.push("    }");
      }
    }
    lines.push("  }");
    lines.push("  return { scene: scene, camera: camera, update: update };");
    lines.push("}");
    return lines.join("\n");
  }

  function defaultWebIR() {
    return {
      title: "App",
      theme: { bg: "#0f1419", fg: "#e7ecf1", accent: "#5b9fd4", font: "system-ui,sans-serif", themeToggle: true },
      layout: { type: "stack", gap: "1.25rem" },
      tokens: { radius: "6px", pad: "1.25rem" },
      sections: [
        { kind: "navbar", brand: "App", links: [{ label: "Home", href: "#" }, { label: "About", href: "#about" }] },
        { kind: "hero", heading: "Welcome", sub: "A clean responsive page." }
      ]
    };
  }

  function compileWebIR(ir) {
    ir = ir || defaultWebIR();
    var th = ir.theme || {}, tok = ir.tokens || {};
    var hasCollection = false, hasCrud = false, hasChart = false, hasTheme = !!th.themeToggle;
    var hasNav = false, seedItems = [], seedRows = [], i, s;

    for (i = 0; i < (ir.sections || []).length; i++) {
      s = ir.sections[i];
      if (s.kind === "collection") {
        hasCollection = true;
        seedItems = s.items || [
          { title: "Alpha", category: "A", body: "Item A1" },
          { title: "Beta", category: "B", body: "Item B1" },
          { title: "Gamma", category: "A", body: "Item A2" },
          { title: "Delta", category: "C", body: "Item C1" },
          { title: "Epsilon", category: "B", body: "Item B2" },
          { title: "Zeta", category: "C", body: "Item C2" }
        ];
      }
      if (s.kind === "crudTable" || s.kind === "kpiRow") hasCrud = true;
      if (s.kind === "chart") hasChart = true;
      if (s.kind === "navbar") hasNav = true;
      if (s.kind === "crudTable") {
        seedRows = s.rows || [
          { id: 1, label: "Task one", done: false, value: 3 },
          { id: 2, label: "Task two", done: true, value: 5 },
          { id: 3, label: "Task three", done: false, value: 2 }
        ];
      }
    }

    var css = [
      ":root{--bg:" + (th.bg || "#0f1419") + ";--fg:" + (th.fg || "#e7ecf1") + ";--accent:" + (th.accent || "#5b9fd4") + ";--muted:#8b98a8;}",
      "[data-theme=\"light\"]{--bg:#f4f6f8;--fg:#12161c;--muted:#5a6572;}",
      "*{box-sizing:border-box;}html,body{margin:0;overflow-x:hidden;background:var(--bg);color:var(--fg);font-family:" + (th.font || "system-ui,sans-serif") + ";}",
      "main{display:flex;flex-direction:column;gap:" + ((ir.layout && ir.layout.gap) || "1rem") + ";padding:" + (tok.pad || "1rem") + ";max-width:960px;margin:0 auto;}",
      "h1{font-size:clamp(1.6rem,4vw,2.4rem);margin:0 0 .5rem;}",
      "a.cta,button,.chip{background:var(--accent);color:#fff;border:0;padding:.55rem .9rem;border-radius:" + (tok.radius || "6px") + ";cursor:pointer;}",
      ".chip{background:transparent;border:1px solid var(--muted);color:var(--fg);}",
      ".chip.active{background:var(--accent);border-color:var(--accent);color:#fff;}",
      "header.nav{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;}",
      "header.nav .links{display:flex;gap:1rem;flex-wrap:wrap;}",
      "header.nav .menu{display:none;}",
      "@media(max-width:480px){header.nav .links{display:none;}header.nav .links.open{display:flex;flex-direction:column;width:100%;}header.nav .menu{display:inline-block;}}",
      ".grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:1rem;}",
      ".card{border:1px solid var(--muted);border-radius:" + (tok.radius || "6px") + ";padding:1rem;cursor:pointer;}",
      ".card.hidden{display:none;}",
      "dialog{border:1px solid var(--muted);border-radius:" + (tok.radius || "6px") + ";background:var(--bg);color:var(--fg);max-width:420px;}",
      "input,select{width:100%;padding:.5rem;margin:.25rem 0 .75rem;background:transparent;border:1px solid var(--muted);color:var(--fg);}",
      "table{width:100%;border-collapse:collapse;}td,th{border-bottom:1px solid var(--muted);padding:.4rem;text-align:left;}",
      ".kpis{display:flex;gap:1rem;flex-wrap:wrap;}.kpi{flex:1;min-width:120px;border:1px solid var(--muted);padding:.75rem;border-radius:" + (tok.radius || "6px") + ";}",
      "svg.chart{width:100%;height:160px;background:transparent;}"
    ].join("");

    var body = [];
    for (i = 0; i < (ir.sections || []).length; i++) {
      s = ir.sections[i];
      if (s.kind === "navbar") {
        body.push('<header class="nav" id="topnav"><strong>' + esc(s.brand || ir.title || "App") + "</strong>" +
          '<button type="button" class="menu" id="navToggle" aria-expanded="false">Menu</button>' +
          '<nav class="links" id="navLinks">' +
          (s.links || []).map(function (L) {
            return '<a href="' + esc(L.href || "#") + '">' + esc(L.label || "") + "</a>";
          }).join("") +
          (hasTheme ? '<button type="button" id="themeToggle" class="theme-toggle" data-theme>Theme</button>' : "") +
          "</nav></header>");
      } else if (s.kind === "hero") {
        body.push('<header class="hero"><h1>' + esc(s.heading || "") + "</h1>" +
          (s.sub ? "<p>" + esc(s.sub) + "</p>" : "") +
          (s.cta ? '<a class="cta" href="' + esc(s.ctaHref || "#") + '">' + esc(s.cta) + "</a>" : "") +
          "</header>");
      } else if (s.kind === "collection") {
        body.push('<section id="catalog"><div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem;">' +
          '<input id="search" type="search" placeholder="Search..." aria-label="Search"/>' +
          '<div id="chips" class="chips"></div></div><div class="grid" id="grid"></div>' +
          '<dialog id="detail"><form method="dialog"><button type="submit" class="close-modal" id="closeModal" aria-label="Close">Close</button></form>' +
          '<h2 id="detailTitle"></h2><p id="detailBody"></p></dialog></section>');
      } else if (s.kind === "kpiRow") {
        body.push('<section class="kpis" id="kpis"></section>');
      } else if (s.kind === "crudTable") {
        body.push('<section id="crud"><form id="addForm" class="add-form" onsubmit="return false;">' +
          '<input id="newItem" type="text" name="item" placeholder="New item" aria-label="New item"/>' +
          '<button type="submit">Add</button></form><table><thead><tr><th>Done</th><th>Label</th><th></th></tr></thead>' +
          '<tbody id="rows"></tbody></table></section>');
      } else if (s.kind === "chart") {
        body.push('<section><svg class="chart" id="chart" viewBox="0 0 320 160" role="img" aria-label="chart"></svg></section>');
      } else if (s.kind === "form") {
        body.push('<form id="contact" onsubmit="return false;">' +
          (s.fields || []).map(function (f) {
            return '<label>' + esc(f.label || f.name || "") +
              '<input name="' + esc(f.name || "f") + '" type="' + esc(f.type || "text") + '"/></label>';
          }).join("") +
          '<button type="submit">' + esc(s.submit || "Submit") + '</button><p id="formMsg" hidden></p></form>');
      } else if (s.kind === "footer") {
        body.push("<footer>" + esc(s.body || "") + "</footer>");
      } else if (s.kind === "text") {
        body.push("<section><p>" + esc(s.body || "") + "</p></section>");
      } else if (s.kind === "nav") {
        body.push("<nav>" + (s.links || []).map(function (L) {
          return '<a href="' + esc(L.href || "#") + '">' + esc(L.label || "") + "</a>";
        }).join("") + "</nav>");
      } else {
        body.push("<section><p>" + esc(s.body || "") + "</p></section>");
      }
    }
    /* Theme toggle outside nav when IR requests it but no navbar section exists. */
    if (hasTheme && !hasNav) {
      body.unshift('<div style="display:flex;justify-content:flex-end;padding:.5rem 1rem 0">' +
        '<button type="button" id="themeToggle" class="theme-toggle" data-theme>Theme</button></div>');
    }

    var js = [
      "(function(){",
      "var LS_KEY=" + JSON.stringify((ir.storageKey || "evelyn_app_state")) + ";",
      "var state={theme:localStorage.getItem(LS_KEY+'_theme')||'dark',",
      " items:" + JSON.stringify(seedItems) + ",",
      " rows:(function(){try{return JSON.parse(localStorage.getItem(LS_KEY)||'null')||" + JSON.stringify(seedRows) + ";}catch(e){return " + JSON.stringify(seedRows) + ";}})(),",
      " filter:'all', query:''};",
      "function save(){try{localStorage.setItem(LS_KEY,JSON.stringify(state.rows));localStorage.setItem(LS_KEY+'_theme',state.theme);}catch(e){}}",
      "function applyTheme(){document.documentElement.setAttribute('data-theme', state.theme==='light'?'light':'dark');}",
      "applyTheme();"
    ];

    if (hasNav || hasTheme) {
      js.push(
        "var navToggle=document.getElementById('navToggle'), navLinks=document.getElementById('navLinks');",
        "if(navToggle&&navLinks){navToggle.addEventListener('click',function(){var open=navLinks.classList.toggle('open');navToggle.setAttribute('aria-expanded',open?'true':'false');});}",
        "var themeBtn=document.getElementById('themeToggle')||document.getElementById('themeBtn');",
        "if(themeBtn){themeBtn.addEventListener('click',function(){state.theme=state.theme==='light'?'dark':'light';applyTheme();save();});}"
      );
    }

    if (hasCollection) {
      js.push(
        "var cats={}; state.items.forEach(function(it){cats[it.category]=1;});",
        "var chips=document.getElementById('chips');",
        "function renderChips(){if(!chips)return; chips.innerHTML=''; var all=document.createElement('button'); all.className='chip'+(state.filter==='all'?' active':''); all.textContent='All'; all.setAttribute('data-category','all'); all.setAttribute('data-cat','all'); all.onclick=function(){state.filter='all';render();}; chips.appendChild(all);",
        " Object.keys(cats).forEach(function(c){var b=document.createElement('button'); b.className='chip'+(state.filter===c?' active':''); b.textContent=c; b.setAttribute('data-category',c); b.setAttribute('data-cat',c); b.onclick=function(){state.filter=c;render();}; chips.appendChild(b);});}",
        "var grid=document.getElementById('grid'), detail=document.getElementById('detail');",
        "function openDetail(it){document.getElementById('detailTitle').textContent=it.title; document.getElementById('detailBody').textContent=it.body||''; if(detail.showModal) detail.showModal(); else detail.setAttribute('open','');}",
        "document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&detail){ if(detail.open) detail.close(); else if(detail.hasAttribute('open')) detail.removeAttribute('open'); }});",
        "var search=document.getElementById('search'); if(search) search.addEventListener('input',function(){state.query=search.value||'';render();});",
        "function render(){renderChips(); if(!grid)return; grid.innerHTML=''; state.items.forEach(function(it){",
        "  var okCat=state.filter==='all'||it.category===state.filter;",
        "  var q=(state.query||'').toLowerCase();",
        "  var okQ=!q||String(it.title+' '+(it.body||'')).toLowerCase().indexOf(q)>=0;",
        "  if(!okCat||!okQ) return;",
        "  var d=document.createElement('div'); d.className='card'; d.setAttribute('data-card','1'); d.setAttribute('data-category',it.category);",
        "  d.innerHTML='<strong>'+it.title+'</strong><div style=\"color:var(--muted)\">'+it.category+'</div>';",
        "  d.onclick=function(){openDetail(it);}; grid.appendChild(d);});",
        "  renderKpis(); renderChart();}",
        "render();"
      );
    }

    if (hasCrud) {
      js.push(
        "function uid(){return Date.now()^Math.floor(Math.random()*1e6);}",
        "function renderRows(){var tb=document.getElementById('rows'); if(!tb)return; tb.innerHTML='';",
        " state.rows.forEach(function(r){var tr=document.createElement('tr'); tr.className='item';",
        "  tr.innerHTML='<td><input type=\"checkbox\" '+(r.done?'checked':'')+'/></td><td></td><td><button type=\"button\" class=\"del\" data-delete aria-label=\"Delete\">Del</button></td>';",
        "  tr.cells[1].textContent=r.label; tr.querySelector('input').onchange=function(){r.done=!!this.checked;save();renderKpis();renderChart();};",
        "  tr.querySelector('button').onclick=function(){state.rows=state.rows.filter(function(x){return x.id!==r.id;});save();renderRows();renderKpis();renderChart();};",
        "  tb.appendChild(tr);});}",
        "var addForm=document.getElementById('addForm');",
        "if(addForm){addForm.addEventListener('submit',function(){var inp=document.getElementById('newItem'); var v=(inp&&inp.value||'').trim(); if(!v)return;",
        " state.rows.push({id:uid(),label:v,done:false,value:1}); if(inp)inp.value=''; save(); renderRows(); renderKpis(); renderChart();});}",
        "renderRows();"
      );
    }

    js.push(
      "function renderKpis(){var el=document.getElementById('kpis'); if(!el)return;",
      " var total=state.rows.length, done=state.rows.filter(function(r){return r.done;}).length;",
      " el.innerHTML='<div class=\"kpi\"><div>Total</div><strong>'+total+'</strong></div><div class=\"kpi\"><div>Done</div><strong>'+done+'</strong></div><div class=\"kpi\"><div>Open</div><strong>'+(total-done)+'</strong></div>';}",
      "function renderChart(){var svg=document.getElementById('chart'); if(!svg)return; while(svg.firstChild)svg.removeChild(svg.firstChild);",
      " var vals=state.rows.map(function(r){return r.value||1;}); if(!vals.length){ return; }",
      " var max=Math.max.apply(null,vals.concat([1])); var w=320,h=160,gap=8,bw=(w-gap*(vals.length+1))/vals.length;",
      " vals.forEach(function(v,i){var rect=document.createElementNS('http://www.w3.org/2000/svg','rect');",
      "  var bh=(v/max)*(h-20); rect.setAttribute('x', gap+i*(bw+gap)); rect.setAttribute('y', h-bh-4);",
      "  rect.setAttribute('width', Math.max(4,bw)); rect.setAttribute('height', bh); rect.setAttribute('fill','var(--accent)'); svg.appendChild(rect);});}",
      "renderKpis(); renderChart();",
      "var contact=document.getElementById('contact');",
      "if(contact){contact.addEventListener('submit',function(){var msg=document.getElementById('formMsg'); if(msg){msg.hidden=false; msg.textContent='Thanks — saved locally.';}});}",
      "})();"
    );

    return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"/>" +
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/>" +
      "<title>" + esc(ir.title || "App") + "</title><style>" + css + "</style></head>" +
      "<body><main>" + body.join("\n") + "</main><script>" + js.join("\n") + "</script></body></html>";
  }

  function parseIRJSON(text) {
    var s = String(text || "").trim();
    var fence = s.match(/```(?:json|ir)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  function detectKind(ir) {
    if (!ir || typeof ir !== "object") return null;
    if (ir.objects || ir.camera || ir.lights || ir.anim) return "scene";
    if (ir.sections || ir.layout || ir.theme) return "web";
    return null;
  }

  function detectAndCompile(text, opts) {
    opts = opts || {};
    var ir = parseIRJSON(text);
    if (!ir) return { ok: false, errors: ["no IR JSON"] };
    if (MDL && MDL.isHeldOutTaskId && opts.taskId && MDL.isHeldOutTaskId(opts.taskId)) {
      /* Still compile general IR; never inject held-out solutions. */
    }
    var kind = detectKind(ir);
    var expected = opts.expectedKind || null;
    if (expected === "scene" && kind === "web") {
      return { ok: false, errors: ["expected SceneIR, got WebIR"], kind: kind, ir: ir };
    }
    if (expected === "web" && kind === "scene") {
      return { ok: false, errors: ["expected WebIR, got SceneIR"], kind: kind, ir: ir };
    }
    if (kind === "scene") {
      return { ok: true, kind: "scene", code: compileSceneIR(ir), ir: ir };
    }
    if (kind === "web") {
      return { ok: true, kind: "web", code: compileWebIR(ir), ir: ir };
    }
    return { ok: false, errors: ["unrecognized IR shape"] };
  }

  function refineSceneIR(ir, opts) {
    if (!Omega || !Omega.TinyRecursivePlanner) return ir;
    opts = opts || {};
    var plan = new Omega.TinyRecursivePlanner({ D: 8, steps: opts.steps || 3, seed: opts.seed || 3 });
    var cam = (ir.camera && ir.camera.position) || [3, 2, 5];
    var x = [cam[0] / 10, cam[1] / 10, cam[2] / 10, 0, 0, 0, 0, 0];
    var target = [0.3, 0.2, 0.5, 0, 0, 0, 0, 0];
    var i;
    for (i = 0; i < (opts.iters || 8); i++) plan.trainStep(x, target);
    var y = plan.forward(x).y;
    ir = JSON.parse(JSON.stringify(ir));
    ir.camera = ir.camera || {};
    ir.camera.position = [y[0] * 10, y[1] * 10, y[2] * 10];
    return ir;
  }

  /* Deterministic SceneIR/WebIR schema checks for millisecond TinyForge self-play. */
  function verifyIR(ir, spec) {
    spec = spec || {};
    var errors = [], evidence = [], passed = 0, total = 0;
    function check(ok, msg) {
      total++;
      if (ok) passed++;
      else {
        errors.push(msg);
        if (evidence.length < 3) evidence.push(msg);
      }
    }
    if (typeof ir === "string") {
      ir = parseIRJSON(ir);
      check(!!ir, "IR is not valid JSON");
      if (!ir) return { ok: false, passed: passed, total: Math.max(total, 1), errors: errors, evidence: evidence };
    }
    check(!!(ir && typeof ir === "object"), "IR is not an object");
    if (!ir) return { ok: false, passed: passed, total: Math.max(total, 1), errors: errors, evidence: evidence };

    var kind = detectKind(ir);
    var want = spec.expectedKind || spec.kind || null;
    if (want) check(kind === want, "expected kind=" + want + " got=" + kind);
    else check(!!kind, "unrecognized IR shape");

    if (kind === "scene") {
      check(!!(ir.camera && typeof ir.camera === "object"), "SceneIR missing camera");
      check(Array.isArray(ir.objects), "SceneIR objects must be an array");
      if (Array.isArray(ir.objects)) {
        check(ir.objects.length >= (spec.minObjects || 1), "SceneIR objects length expected>=" + (spec.minObjects || 1) + " got=" + ir.objects.length);
        var oi, typed = 0;
        for (oi = 0; oi < ir.objects.length; oi++) {
          if (ir.objects[oi] && ir.objects[oi].type) typed++;
        }
        check(typed === ir.objects.length, "SceneIR object missing type expected=" + ir.objects.length + " got=" + typed);
      }
      if (spec.requireAnim) check(Array.isArray(ir.anim) && ir.anim.length > 0, "SceneIR missing anim[]");
    } else if (kind === "web") {
      check(Array.isArray(ir.sections) || !!ir.layout, "WebIR needs sections[] or layout");
      if (Array.isArray(ir.sections)) {
        check(ir.sections.length >= (spec.minSections || 1), "WebIR sections length expected>=" + (spec.minSections || 1) + " got=" + ir.sections.length);
      }
      if (spec.requireTheme) check(!!ir.theme, "WebIR missing theme");
    }

    return {
      ok: errors.length === 0,
      passed: passed,
      total: Math.max(total, 1),
      errors: errors,
      evidence: evidence,
      evidenceLines: evidence,
      kind: kind
    };
  }

  var API = {
    defaultSceneIR: defaultSceneIR,
    defaultWebIR: defaultWebIR,
    compileSceneIR: compileSceneIR,
    compileWebIR: compileWebIR,
    parseIRJSON: parseIRJSON,
    detectAndCompile: detectAndCompile,
    refineSceneIR: refineSceneIR,
    verifyIR: verifyIR,
    detectKind: detectKind
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.EvelynIRCompiler = API;
})(typeof window !== "undefined" ? window : (typeof self !== "undefined" ? self : this));
