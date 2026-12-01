/* js/kaizo_trillhelm_matrix_win.js
 * Unified Subagent & N-Dimensional (2D-12D + 13D+ Diagnostic) Model Matrix GUI Submenu,
 * Movable / Resizable / Expandable / Side-Snappable Inspector Window,
 * Immutable Preset Tweaker ("Name-1/2/3"), Pre-Flight Simulator & Gem Hunter UI,
 * and Persistent Bottom Conversational Cross-Window Chat Controller.
 *
 * Plain ES5, zero external dependencies, zero backticks, zero commercial brand leaks.
 */
(function (root) {
  "use strict";

  var isNode = (typeof module !== "undefined" && typeof require === "function");
  var STORAGE_WIN_GEOM_KEY = "kaizo_trillhelm_subagent_win_geom_v1";

  function getNd() {
    if (isNode) {
      try { return require("./kaizo_trillhelm_nd_matrix.js"); } catch (_e) { return null; }
    }
    return root.KaizoTrillhelmNdMatrix || null;
  }

  function getSubagents() {
    if (isNode) {
      try { return require("./kaizo_trillhelm_subagents.js"); } catch (_e) { return null; }
    }
    return root.KaizoTrillhelmSubagents || null;
  }

  function getThreeOrgans() {
    if (isNode) {
      try { return require("./kaizo_trillhelm_three_organs.js"); } catch (_e) { return null; }
    }
    return root.KaizoTrillhelmThreeOrgans || null;
  }

  function getSpatialLattice() {
    if (isNode) {
      try { return require("./kaizo_trillhelm_spatial_lattice.js"); } catch (_e) { return null; }
    }
    return root.KaizoTrillhelmSpatialLattice || null;
  }

  function computeSnappedGeometry(snapMode, viewportW, viewportH) {
    var vw = Math.max(640, Number(viewportW) || 1280);
    var vh = Math.max(480, Number(viewportH) || 800);
    var topBarReserve = 56;
    var bottomChatReserve = 78; /* Always leave the main bottom chat composer visible & clickable! */
    var availH = Math.max(300, vh - topBarReserve - bottomChatReserve);

    if (snapMode === "snap_left") {
      return { left: 4, top: topBarReserve, width: Math.floor(vw * 0.5) - 6, height: availH, snapMode: "snap_left" };
    }
    if (snapMode === "snap_right") {
      var wRight = Math.floor(vw * 0.5) - 6;
      return { left: vw - wRight - 4, top: topBarReserve, width: wRight, height: availH, snapMode: "snap_right" };
    }
    if (snapMode === "maximize") {
      return { left: 6, top: topBarReserve, width: vw - 12, height: availH, snapMode: "maximize" };
    }
    return {
      left: Math.max(24, Math.floor(vw * 0.08)),
      top: topBarReserve + 12,
      width: Math.min(1060, vw - 48),
      height: Math.min(620, availH - 12),
      snapMode: "float"
    };
  }

  function mountUnifiedSubagentMatrixGui(opts) {
    if (typeof document === "undefined") return null;
    opts = opts || {};
    var ND = getNd();
    var SA = getSubagents();
    var TO = getThreeOrgans();
    var SL = getSpatialLattice();
    if (!ND) return null;

    var getHwProfile = opts.getHwProfile || function () {
      return ND.probeHostHardwareProfile();
    };
    var onChatEcho = opts.onChatEcho || function () {};
    var getBridgeBase = opts.getBridgeBase || function () {
      return (window.location && /^https?:/i.test(window.location.protocol)) ? window.location.origin : "http://127.0.0.1:8787";
    };

    var vault = new ND.UnifiedPresetVault();
    var currentPreset = vault.listAll(getHwProfile())[0];
    var workingDraft = JSON.parse(JSON.stringify(currentPreset));
    var lastGemHunt = null;
    var latticeState = {
      rank: 3,
      shape: "voxel_cube",
      sideLength: 4,
      wFilter: -1,
      yaw: 0.62,
      pitch: 0.42,
      instance: null,
      selectedKey: null,
      lastBench: null,
      lastProjNodes: []
    };

    function ensureLatticeInstance(forceRebuild) {
      if (!SL || !SL.SparseSpatialLattice) return null;
      if (!latticeState.instance || forceRebuild) {
        var inst = new SL.SparseSpatialLattice({
          rank: latticeState.rank,
          shape: latticeState.shape,
          sideLength: latticeState.sideLength,
          perModelFull: !!workingDraft.perModelFull,
          hwProfile: getHwProfile()
        });
        inst.populateDefaultShape();
        latticeState.instance = inst;
        latticeState.selectedKey = inst.voxelList[0] ? inst.voxelList[0].key : null;
      }
      return latticeState.instance;
    }

    /* 1. Inject Unified Subagent + ND Matrix CSS */
    var style = document.createElement("style");
    style.id = "ktSubagentMatrixStyles";
    style.textContent = [
      ".kt-menu-wrap{position:relative;display:inline-flex;align-items:center;gap:5px}",
      ".kt-btn-main{background:#132b24;border:1px solid #3fb950;color:#7ee787;font-weight:bold;padding:4px 10px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:11.5px}",
      ".kt-btn-main:hover,.kt-btn-main.active{background:#1b4337;color:#fff;box-shadow:0 0 0 1px #58d68d}",
      ".kt-dropdown{display:none;position:absolute;top:100%;left:0;margin-top:4px;min-width:320px;max-height:74vh;overflow-y:auto;background:#0e1520;border:1px solid #3fb950;border-radius:5px;box-shadow:0 12px 32px rgba(0,0,0,0.75);z-index:5600;padding:6px}",
      ".kt-dropdown.open{display:block}",
      ".kt-dd-hdr{font-size:10.5px;font-weight:bold;color:#9ecbff;padding:4px 8px;text-transform:uppercase;letter-spacing:0.4px}",
      ".kt-dropdown button{display:block;width:100%;text-align:left;background:transparent;border:0;color:#e6edf3;padding:5px 9px;font-family:inherit;font-size:11.5px;border-radius:3px;cursor:pointer}",
      ".kt-dropdown button:hover{background:#172a3a;color:#7ee787}",
      ".kt-dropdown hr{border:0;border-top:1px solid #223042;margin:5px 0}",
      ".kt-win{display:none;position:fixed;background:#0b1119;border:1px solid #3fb950;border-radius:7px;box-shadow:0 18px 50px rgba(0,0,0,0.82);flex-direction:column;overflow:hidden;z-index:4350;font-family:Consolas,'JetBrains Mono',monospace;color:#e6edf3}",
      ".kt-win.open{display:flex}",
      ".kt-titlebar{display:flex;align-items:center;justify-content:space-between;background:linear-gradient(90deg,#10261e,#152536);border-bottom:1px solid #2b443c;padding:6px 10px;cursor:move;user-select:none;gap:8px}",
      ".kt-title{font-weight:bold;font-size:12.5px;color:#7ee787;display:flex;align-items:center;gap:8px}",
      ".kt-wbtns{display:flex;align-items:center;gap:4px}",
      ".kt-wbtn{background:#172331;border:1px solid #334960;color:#d6e3f3;border-radius:3px;padding:2px 7px;font-size:11px;cursor:pointer;font-family:inherit}",
      ".kt-wbtn:hover,.kt-wbtn.on{background:#22384f;border-color:#58d68d;color:#fff}",
      ".kt-wclose{background:#3a1b1f;border-color:#8b343c;color:#ffa198;font-weight:bold}",
      ".kt-tabs{display:flex;flex-wrap:wrap;gap:5px;padding:6px 10px;background:#101824;border-bottom:1px solid #223144}",
      ".kt-tab{background:#162130;border:1px solid #2d3f56;color:#9ecbff;padding:4px 10px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:11.5px;font-weight:bold}",
      ".kt-tab.active{background:#173b2c;border-color:#58d68d;color:#7ee787}",
      ".kt-body{flex:1;overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:10px;min-height:0;font-size:11.5px}",
      ".kt-card{background:#0f1722;border:1px solid #233346;border-radius:5px;padding:9px 11px}",
      ".kt-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:8px}",
      ".kt-row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin:4px 0}",
      ".kt-body select,.kt-body input[type='text'],.kt-body input[type='number']{background:#090f17;border:1px solid #30445c;color:#e6edf3;padding:3px 7px;border-radius:3px;font-family:inherit;font-size:11.5px}",
      ".kt-pill{display:inline-block;padding:2px 7px;border-radius:3px;font-size:10.5px;background:#14283a;border:1px solid #305274;color:#9ecbff}",
      ".kt-pill.good{background:#123322;border-color:#2ea043;color:#7ee787}",
      ".kt-pill.warn{background:#3b2e14;border-color:#d29922;color:#f2cc60}",
      ".kt-tbl{width:100%;border-collapse:collapse;font-size:11px}",
      ".kt-tbl th,.kt-tbl td{border:1px solid #202f42;padding:4px 6px;text-align:left}",
      ".kt-tbl th{background:#131e2c;color:#9ecbff}",
      ".kt-chatbar{display:flex;align-items:center;gap:6px;padding:7px 10px;background:#0e1722;border-top:1px solid #2a4058}",
      ".kt-chatinput{flex:1;background:#080d14;border:1px solid #35506e;color:#7ee787;padding:6px 9px;border-radius:4px;font-family:inherit;font-size:12px}",
      ".kt-chatsend{background:#185a3b;border:1px solid #58d68d;color:#fff;font-weight:bold;padding:6px 12px;border-radius:4px;cursor:pointer;font-family:inherit;font-size:12px}",
      ".kt-grip{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;z-index:25;background:linear-gradient(135deg,transparent 50%,#3fb950 50%,transparent 65%,#7ee787 65%)}"
    ].join("\n");
    document.head.appendChild(style);

    /* 2. Mount Unified Submenu + Direct Window Button in Top Bar */
    var hostBar = opts.topBarContainer || document.querySelector(".bridge-controls") || document.body;
    var wrap = document.createElement("span");
    wrap.className = "kt-menu-wrap";
    wrap.innerHTML = [
      "<button id='btnKtSubagentMenu' type='button' class='kt-btn-main' title='Unified Subagent &amp; 3D-12D Model Matrix Presets (Hardware-Trimmed)'>Subagents &amp; ND Matrix &#9662;</button>",
      "<button id='btnKtOpenMatrixWin' type='button' class='kt-btn-main' title='Open movable, resizable &amp; side-snappable Subagent + ND Matrix screen'>&#9883; Subagent Screen</button>",
      "<div id='ktSubagentDropdown' class='kt-dropdown' role='menu'></div>"
    ].join("");
    if (hostBar.firstChild) hostBar.insertBefore(wrap, hostBar.firstChild);
    else hostBar.appendChild(wrap);

    /* Also link into Studio dropdown if present */
    var studioDd = document.getElementById("kzTopStudioDropdown");
    if (studioDd) {
      var hrEl = document.createElement("hr");
      var stBtn = document.createElement("button");
      stBtn.type = "button";
      stBtn.innerHTML = "&#9883; Unified Subagent &amp; 3D-12D Matrix Screen";
      stBtn.onclick = function () { studioDd.classList.remove("open"); openWindow("float"); };
      studioDd.appendChild(hrEl);
      studioDd.appendChild(stBtn);
    }

    /* 3. Build Movable, Resizable, Expandable & Side-Snappable Window */
    var win = document.createElement("div");
    win.id = "ktSubagentMatrixWin";
    win.className = "kt-win";
    win.setAttribute("role", "dialog");
    win.setAttribute("aria-label", "Kaizo Trillhelm Unified Subagent & ND Matrix Screen");
    win.innerHTML = [
      "<div id='ktWinTitleBar' class='kt-titlebar'>",
      "  <div class='kt-title'><span>&#9883; KAIZO TRILLHELM — UNIFIED SUBAGENT &amp; 3D-12D HYPER-MATRIX</span><span id='ktActivePresetPill' class='kt-pill good'>3D Balanced</span></div>",
      "  <div class='kt-wbtns'>",
      "    <button type='button' id='ktBtnSnapLeft' class='kt-wbtn' title='Snap window to Left Half (keeps bottom chat visible)'>&#9703; Snap L</button>",
      "    <button type='button' id='ktBtnSnapRight' class='kt-wbtn' title='Snap window to Right Half (keeps bottom chat visible)'>&#9704; Snap R</button>",
      "    <button type='button' id='ktBtnFloat' class='kt-wbtn' title='Restore floating window'>&#10697; Float</button>",
      "    <button type='button' id='ktBtnExpand' class='kt-wbtn' title='Expand across workspace (keeps bottom chat visible)'>&#9633; Expand</button>",
      "    <button type='button' id='ktBtnClose' class='kt-wbtn kt-wclose' title='Hide Subagent Matrix Screen'>&#10005;</button>",
      "  </div>",
      "</div>",
      "<div class='kt-tabs'>",
      "  <button type='button' class='kt-tab active' data-tab='matrix'>1. Unified 2D-12D Matrix &amp; Presets</button>",
      "  <button type='button' class='kt-tab' data-tab='tree'>2. Recursive Subagent Tree &amp; Fast-Tongue</button>",
      "  <button type='button' class='kt-tab' data-tab='gems'>3. Simulator &amp; Random Gem Hunter Lab</button>",
      "  <button type='button' class='kt-tab' data-tab='lattice'>4. N-D Spatial Voxel Lattice &amp; 100x Bench</button>",
      "  <span id='ktWinStatus' style='margin-left:auto;color:#7ee787;align-self:center;font-size:11px'>Hardware-Trimmed Ready</span>",
      "</div>",
      "<div id='ktWinBody' class='kt-body'></div>",
      "<div class='kt-chatbar'>",
      "  <input type='text' id='ktConvInput' class='kt-chatinput' placeholder=\"Conversational Control &amp; Advice: 'switch to 12D', 'hunt random preset gems', 'save preset', 'dritch: 138 bpm', 'in studio load kelp'...\">",
      "  <button type='button' id='ktConvSend' class='kt-chatsend'>Command / Ask</button>",
      "</div>",
      "<div id='ktWinGrip' class='kt-grip' title='Drag to resize'></div>"
    ].join("\n");
    document.body.appendChild(win);

    var activeTab = "matrix";
    var geom = computeSnappedGeometry("float", window.innerWidth, window.innerHeight);
    try {
      var savedG = JSON.parse(localStorage.getItem(STORAGE_WIN_GEOM_KEY) || "null");
      if (savedG && savedG.width > 260) geom = savedG;
    } catch (_eG) {}

    function applyGeom(g) {
      geom = g;
      win.style.left = Math.max(0, g.left) + "px";
      win.style.top = Math.max(0, g.top) + "px";
      win.style.width = Math.max(360, g.width) + "px";
      win.style.height = Math.max(280, g.height) + "px";
      try { localStorage.setItem(STORAGE_WIN_GEOM_KEY, JSON.stringify(geom)); } catch (_eSg) {}
    }
    applyGeom(geom);

    /* Drag & Resize Mechanics (auto-snaps to left/right edge when dragged within 18px of screen side!) */
    (function bindDragAndResize() {
      var titleBar = document.getElementById("ktWinTitleBar");
      var grip = document.getElementById("ktWinGrip");
      var dragging = false, resizing = false, sx = 0, sy = 0, sl = 0, st = 0, sw = 0, sh = 0;

      titleBar.addEventListener("mousedown", function (e) {
        if (e.target && e.target.tagName === "BUTTON") return;
        dragging = true; sx = e.clientX; sy = e.clientY; sl = geom.left; st = geom.top;
        e.preventDefault();
      });
      grip.addEventListener("mousedown", function (e) {
        resizing = true; sx = e.clientX; sy = e.clientY; sw = geom.width; sh = geom.height;
        e.preventDefault();
      });
      window.addEventListener("mousemove", function (e) {
        if (dragging) {
          applyGeom({ left: sl + (e.clientX - sx), top: Math.max(36, st + (e.clientY - sy)), width: geom.width, height: geom.height, snapMode: "float" });
        } else if (resizing) {
          applyGeom({ left: geom.left, top: geom.top, width: Math.max(420, sw + (e.clientX - sx)), height: Math.max(300, sh + (e.clientY - sy)), snapMode: "float" });
        }
      });
      window.addEventListener("mouseup", function (e) {
        if (dragging) {
          dragging = false;
          if (e.clientX <= 16) applyGeom(computeSnappedGeometry("snap_left", window.innerWidth, window.innerHeight));
          else if (e.clientX >= window.innerWidth - 16) applyGeom(computeSnappedGeometry("snap_right", window.innerWidth, window.innerHeight));
        }
        resizing = false;
      });
    })();

    function setStatus(txt) {
      var el = document.getElementById("ktWinStatus");
      if (el) el.textContent = txt;
    }

    function openWindow(snapMode) {
      win.classList.add("open");
      if (snapMode) applyGeom(computeSnappedGeometry(snapMode, window.innerWidth, window.innerHeight));
      renderBody();
    }

    function closeWindow() {
      win.classList.remove("open");
    }

    function selectPresetObj(presetObj) {
      currentPreset = ND.trimPresetToHardware(presetObj, getHwProfile());
      workingDraft = JSON.parse(JSON.stringify(currentPreset));
      var pill = document.getElementById("ktActivePresetPill");
      if (pill) pill.textContent = workingDraft.name + " (" + workingDraft.dimension + "D)";
      renderDropdown();
      if (win.classList.contains("open")) renderBody();
    }

    function renderDropdown() {
      var dd = document.getElementById("ktSubagentDropdown");
      if (!dd) return;
      var all = vault.listAll(getHwProfile());
      var html = [];
      html.push("<button type='button' data-act='open_win' style='font-weight:bold;color:#7ee787'>&#9883; Open Movable / Snappable Subagent &amp; ND Matrix Screen...</button>");
      html.push("<div style='display:flex;gap:4px;padding:3px 6px'>");
      html.push("  <button type='button' data-act='snap_left' style='border:1px solid #2b443c;text-align:center'>&#9703; Snap Left</button>");
      html.push("  <button type='button' data-act='snap_right' style='border:1px solid #2b443c;text-align:center'>&#9704; Snap Right</button>");
      html.push("  <button type='button' data-act='hunt_gems' style='border:1px solid #388bfd;color:#79c0ff;text-align:center'>&#10024; Hunt Gems</button>");
      html.push("</div><hr>");

      var dims = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      for (var d = 0; d < dims.length; d++) {
        var dimVal = dims[d];
        var list = all.filter(function (p) { return p.dimension === dimVal; });
        if (!list.length) continue;
        html.push("<div class='kt-dd-hdr'>" + dimVal + "D Unified Subagent + Model Presets</div>");
        for (var i = 0; i < list.length; i++) {
          var pr = list[i];
          var mark = pr.id === workingDraft.id ? "&#10003; " : "";
          var tag = pr.builtin ? "[Factory]" : "[Saved]";
          html.push("<button type='button' data-pid='" + pr.id + "'>" + mark + pr.name + " <span style='color:#8b949e;font-size:10.5px'>" + tag + "</span></button>");
        }
      }
      dd.innerHTML = html.join("");

      var btns = dd.querySelectorAll("button");
      for (var b = 0; b < btns.length; b++) {
        (function (btn) {
          btn.onclick = function () {
            dd.classList.remove("open");
            var act = btn.getAttribute("data-act");
            var pid = btn.getAttribute("data-pid");
            if (act === "open_win") openWindow();
            else if (act === "snap_left") openWindow("snap_left");
            else if (act === "snap_right") openWindow("snap_right");
            else if (act === "hunt_gems") { activeTab = "gems"; openWindow(); triggerGemHunt(); }
            else if (pid) {
              var picked = vault.getByIdOrName(pid, getHwProfile());
              selectPresetObj(picked);
              setStatus("Applied hardware-trimmed preset: " + picked.name);
            }
          };
        })(btns[b]);
      }
    }

    function triggerGemHunt() {
      lastGemHunt = ND.huntPresetGems({ hwProfile: getHwProfile(), candidateCount: 18, liveTopK: 5 });
      setStatus("Gem Hunt complete: " + lastGemHunt.gemsFoundCount + " gem(s) beat preapproved baseline!");
      renderBody();
    }

    function renderBody() {
      var host = document.getElementById("ktWinBody");
      if (!host) return;
      var hw = getHwProfile();
      var sim = ND.simulatePreset(workingDraft, hw);
      var nextSafeName = vault.nextNonDestructiveName(workingDraft.name);

      if (activeTab === "matrix") {
        var dimSpec = ND.getDimensionSpec(workingDraft.dimension);
        var allPresets = vault.listAll(hw);
        var optsHtml = allPresets.map(function (p) {
          return "<option value='" + p.id + "'" + (p.id === workingDraft.id ? " selected" : "") + ">" + p.name + " (" + p.dimension + "D" + (p.builtin ? " - Immutable Factory" : " - Saved Variant") + ")</option>";
        }).join("");

        var cutsHtml = (sim.cuts && sim.cuts.length)
          ? sim.cuts.map(function (c) { return "<div style='color:#f2cc60'>&#8226; " + c + "</div>"; }).join("")
          : "<div style='color:#7ee787'>&#10003; Fits host RAM/CPU/VRAM cleanly with 0 emergency cuts required.</div>";

        var modelsRoster = SA ? SA.PANTHEON_MODEL_MATRIX : [];
        var mRows = modelsRoster.map(function (m) {
          var onCpu = (workingDraft.cpuModels || []).indexOf(m.id) >= 0;
          var onG0 = (workingDraft.gpu0Models || []).indexOf(m.id) >= 0;
          var onG1 = (workingDraft.gpu1Models || []).indexOf(m.id) >= 0;
          return "<tr>" +
            "<td><b>" + m.coreName + "</b> <span style='color:#8b949e'>(" + m.id + ", " + m.scaleMB + "MB)</span></td>" +
            "<td><input type='checkbox' data-mdev='cpu' data-mid='" + m.id + "'" + (onCpu ? " checked" : "") + "> CPU</td>" +
            "<td><input type='checkbox' data-mdev='gpu0' data-mid='" + m.id + "'" + (onG0 ? " checked" : "") + "> GPU0</td>" +
            "<td><input type='checkbox' data-mdev='gpu1' data-mid='" + m.id + "'" + (onG1 ? " checked" : "") + "> GPU1</td>" +
            "<td style='color:#8b949e'>" + m.domains.slice(0, 4).join(", ") + "</td>" +
          "</tr>";
        }).join("");

        host.innerHTML = [
          "<div class='kt-card'>",
          "  <div class='kt-row' style='justify-content:space-between'>",
          "    <div><b>Unified Preset:</b> <select id='ktSelPreset'>" + optsHtml + "</select></div>",
          "    <div>",
          "      <button type='button' id='ktBtnSimNow' class='kt-wbtn'>Simulate Tweaks</button>",
          "      <button type='button' id='ktBtnSaveSafe' class='kt-wbtn on' title='Project Rule #3: Never overwrites original presets!'>Save As '" + nextSafeName + "'</button>",
          "    </div>",
          "  </div>",
          "  <div class='kt-row'>",
          "    <span class='kt-pill good'>Est Speed: " + sim.estimatedTokPerSec + " tok/s</span>",
          "    <span class='kt-pill good'>Est Accuracy: " + sim.estimatedAccuracyPct + "%</span>",
          "    <span class='kt-pill'>Sim Score: " + sim.compositeSimScore + "</span>",
          "    <span class='kt-pill'>Pool: " + sim.poolMode + " [" + sim.poolRange[0].toLocaleString() + " .. " + sim.poolRange[1].toLocaleString() + "]</span>",
          "  </div>",
          "  <div style='margin-top:5px;font-size:11px'>" + cutsHtml + "</div>",
          "</div>",
          "<div class='kt-grid2'>",
          "  <div class='kt-card'>",
          "    <b style='color:#9ecbff'>Hyper-Matrix Dimension &amp; Axes (" + dimSpec.label + ")</b>",
          "    <div class='kt-row'>",
          "      <label>Dimension:</label>",
          "      <select id='ktSelDim'>",
          [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(function (d) { return "<option value='" + d + "'" + (workingDraft.dimension === d ? " selected" : "") + ">" + (d === 13 ? "13D+ (Over-Fragmented Zone)" : (d + "D Matrix")) + "</option>"; }).join(""),
          "      </select>",
          "      <label>Morphology:</label>",
          "      <select id='ktSelMorph'>",
          ["MITOTIC_BIFURCATION", "SWARM_CONVERGE", "SURFACE_EROSION", "POLYMORPHIC_FLUX"].map(function (mp) {
            return "<option value='" + mp + "'" + (workingDraft.morphology === mp ? " selected" : "") + ">" + mp + "</option>";
          }).join(""),
          "      </select>",
          "    </div>",
          "    <div style='color:#8b949e;margin-top:4px'><b>Active Axes:</b> " + dimSpec.axes.join(" &times; ") + "</div>",
          "    <div style='color:#7ee787;margin-top:4px'>" + dimSpec.mechanism + "</div>",
          "  </div>",
          "  <div class='kt-card'>",
          "    <b style='color:#9ecbff'>Subagent Tree, Loops, KV &amp; Pool Mode</b>",
          "    <div class='kt-row'>",
          "      <label>Max Depth: <input type='number' id='ktInpDepth' min='1' max='10' value='" + (workingDraft.maxDepth || 2) + "' style='width:52px'></label>",
          "      <label>Branch: <input type='number' id='ktInpBranch' min='2' max='5' value='" + (workingDraft.branchFactor || 2) + "' style='width:48px'></label>",
          "      <label>CPU Workers: <input type='number' id='ktInpWorkers' min='1' max='32' value='" + (workingDraft.cpuWorkers || 4) + "' style='width:54px'></label>",
          "    </div>",
          "    <div class='kt-row'>",
          "      <label>Leaf Loops: <select id='ktSelLeafLoop'><option value='1'" + (workingDraft.leafBanachLoops===1?" selected":"") + ">1 (Fast)</option><option value='2'" + (workingDraft.leafBanachLoops===2?" selected":"") + ">2</option><option value='3'" + (workingDraft.leafBanachLoops===3?" selected":"") + ">3</option></select></label>",
          "      <label>Leaf KV: <select id='ktSelLeafKv'><option value='q4'" + (workingDraft.leafKvQuant==="q4"?" selected":"") + ">q4</option><option value='int8'" + (workingDraft.leafKvQuant==="int8"?" selected":"") + ">int8</option><option value='f16'" + (workingDraft.leafKvQuant==="f16"?" selected":"") + ">f16</option></select></label>",
          "      <label><input type='checkbox' id='ktChkWarm'" + (workingDraft.warmPrefixPinning?" checked":"") + "> Warm Prefix Pin</label>",
          "    </div>",
          "    <div class='kt-row'>",
          "      <label><input type='checkbox' id='ktChkSpec'" + (workingDraft.speculativeCascade?" checked":"") + "> Speculative Micro->Macro</label>",
          "      <label><input type='checkbox' id='ktChkPerModel'" + (workingDraft.perModelFull?" checked":"") + "> Special perModelFull (256K..1M each)</label>",
          "    </div>",
          "  </div>",
          "</div>",
          "<div class='kt-card'>",
          "  <b style='color:#9ecbff'>12+ Pantheon Specialist Placement (Unified with Subagent Pool)</b>",
          "  <table class='kt-tbl' style='margin-top:6px'><thead><tr><th>Specialist Model</th><th>CPU</th><th>GPU 0</th><th>GPU 1</th><th>Primary Domains</th></tr></thead><tbody>" + mRows + "</tbody></table>",
          "</div>"
        ].join("\n");

        document.getElementById("ktSelPreset").onchange = function (ev) {
          selectPresetObj(vault.getByIdOrName(ev.target.value, getHwProfile()));
        };
        document.getElementById("ktSelDim").onchange = function (ev) { workingDraft.dimension = Number(ev.target.value); renderBody(); };
        document.getElementById("ktSelMorph").onchange = function (ev) { workingDraft.morphology = ev.target.value; renderBody(); };
        document.getElementById("ktInpDepth").onchange = function (ev) { workingDraft.maxDepth = Number(ev.target.value) || 2; renderBody(); };
        document.getElementById("ktInpBranch").onchange = function (ev) { workingDraft.branchFactor = Number(ev.target.value) || 2; renderBody(); };
        document.getElementById("ktInpWorkers").onchange = function (ev) { workingDraft.cpuWorkers = Number(ev.target.value) || 4; renderBody(); };
        document.getElementById("ktSelLeafLoop").onchange = function (ev) { workingDraft.leafBanachLoops = Number(ev.target.value) || 1; renderBody(); };
        document.getElementById("ktSelLeafKv").onchange = function (ev) { workingDraft.leafKvQuant = ev.target.value; renderBody(); };
        document.getElementById("ktChkWarm").onchange = function (ev) { workingDraft.warmPrefixPinning = !!ev.target.checked; renderBody(); };
        document.getElementById("ktChkSpec").onchange = function (ev) { workingDraft.speculativeCascade = !!ev.target.checked; renderBody(); };
        document.getElementById("ktChkPerModel").onchange = function (ev) { workingDraft.perModelFull = !!ev.target.checked; renderBody(); };

        var cbs = host.querySelectorAll("input[data-mdev]");
        for (var ci = 0; ci < cbs.length; ci++) {
          (function (cb) {
            cb.onchange = function () {
              var dev = cb.getAttribute("data-mdev");
              var mid = cb.getAttribute("data-mid");
              var arrName = dev === "cpu" ? "cpuModels" : (dev === "gpu0" ? "gpu0Models" : "gpu1Models");
              var arr = workingDraft[arrName] || [];
              var idx = arr.indexOf(mid);
              if (cb.checked && idx < 0) arr.push(mid);
              else if (!cb.checked && idx >= 0) arr.splice(idx, 1);
              workingDraft[arrName] = arr;
              renderBody();
            };
          })(cbs[ci]);
        }

        document.getElementById("ktBtnSimNow").onclick = function () {
          workingDraft = ND.trimPresetToHardware(workingDraft, getHwProfile());
          setStatus("Simulated & trimmed: " + sim.estimatedTokPerSec + " tok/s, " + sim.estimatedAccuracyPct + "% acc");
          renderBody();
        };
        document.getElementById("ktBtnSaveSafe").onclick = function () {
          var sv = vault.saveTweakedPreset(workingDraft, workingDraft, getHwProfile());
          selectPresetObj(sv.preset);
          setStatus("Saved non-destructively as '" + sv.savedName + "'!");
        };
        return;
      }

      if (activeTab === "tree") {
        var orch = SA ? new SA.KaizoTrillhelmOrchestrator({ perModelFull: !!workingDraft.perModelFull }) : null;
        var treePlan = orch ? orch.buildRecursiveMitoticTree("Three.js 7-organ scene + physics + audio", {
          maxDepth: workingDraft.maxDepth || 2,
          branchFactor: workingDraft.branchFactor || 2,
          perModelFull: !!workingDraft.perModelFull
        }) : { shares: [], poolMinimum: 262144, poolMaximum: 1048576 };

        var samplePkt = SA ? SA.FastTongueCodec.encodePacket({
          sender: "kaizo_trillhelm",
          target: "kaizo_245m",
          domain: "three_scene",
          morph: workingDraft.morphology,
          depth: 1,
          ctxMin: treePlan.shares[0] ? treePlan.shares[0].minimumCtx : 65536,
          ctxMax: treePlan.shares[0] ? treePlan.shares[0].maximumCtx : 262144,
          split: { parentId: "kaizo_trillhelm", childIds: ["refinery_foundation", "refinery_world"], furrowCrc: "9f4b21c0" },
          shelves: [{ shelf: "three_r170", id: "4", crc: "81a0c211", fact: "Mirror normal = normalize(S + T)" }],
          verdict: { beadId: "organ_sim", ok: true, passed: 7, total: 7 }
        }) : "";

        var shareRows = treePlan.shares.slice(0, 16).map(function (s) {
          return "<tr><td>" + s.id + "</td><td>d=" + s.depth + " (" + s.role + ")</td><td>" + s.modelId + "</td><td>" + s.minimumCtx.toLocaleString() + "</td><td>" + s.maximumCtx.toLocaleString() + "</td></tr>";
        }).join("");

        var sceneBtns = TO ? TO.listSceneCatalog().map(function (sc) {
          return "<button type='button' class='kt-wbtn' data-scid='" + sc.id + "'>Synthesize &amp; Send to Studio: " + sc.title + "</button>";
        }).join(" ") : "";

        host.innerHTML = [
          "<div class='kt-card'>",
          "  <b style='color:#7ee787'>Recursive Subagent Context Apportionment (" + treePlan.nodeCount + " Active Nodes, Pool " + treePlan.mode + ")</b>",
          "  <table class='kt-tbl' style='margin-top:6px'><thead><tr><th>Agent Node</th><th>Depth / Role</th><th>Routed Specialist</th><th>Min Share</th><th>Max Share</th></tr></thead><tbody>" + shareRows + "</tbody></table>",
          "</div>",
          "<div class='kt-card'>",
          "  <b style='color:#9ecbff'>Live 4-Tier Fast-Tongue Wire Packet (@OP + HDC + PLK1 + TLPJ)</b>",
          "  <pre style='background:#070b11;padding:8px;border-radius:4px;color:#ffd580;overflow-x:auto;margin:6px 0 0 0'>" + samplePkt + "</pre>",
          "</div>",
          "<div class='kt-card'>",
          "  <b style='color:#9ecbff'>One-Click Three.js Subagent Synthesis -> Kaizo .js Studio</b>",
          "  <div class='kt-row' style='margin-top:6px'>" + sceneBtns + "</div>",
          "</div>"
        ].join("\n");

        var scEls = host.querySelectorAll("button[data-scid]");
        for (var si = 0; si < scEls.length; si++) {
          (function (bEl) {
            bEl.onclick = function () {
              var scId = bEl.getAttribute("data-scid");
              if (orch) {
                var built = orch.synthesizeThreeScene(scId, { perModelFull: !!workingDraft.perModelFull });
                if (window.kaizoStudioApp && typeof window.kaizoStudioApp.loadHtmlIntoStudio === "function") {
                  window.kaizoStudioApp.loadHtmlIntoStudio(built.title, built.html);
                }
                setStatus("Synthesized '" + built.title + "' (" + built.htmlBytes + " B, verified=" + built.ok + ")");
                onChatEcho("assistant", "[Kaizo Trillhelm] Synthesized & verified Three.js scene '" + built.title + "' across " + built.modelsEngaged.length + " specialists (" + built.wireCompression.byteCompressionRatio + "x Fast-Tongue compression).");
              }
            };
          })(scEls[si]);
        }
        return;
      }

      if (activeTab === "lattice") {
        var lat = ensureLatticeInstance(false);
        if (!lat) {
          host.innerHTML = "<div class='kt-card'>kaizo_trillhelm_spatial_lattice.js is not loaded.</div>";
          return;
        }
        var snap = lat.getSnapshot();
        var proj = SL.projectLatticeFor2DCanvas(snap, {
          width: 740,
          height: 300,
          yaw: latticeState.yaw,
          pitch: latticeState.pitch,
          wFilter: latticeState.wFilter
        });
        latticeState.lastProjNodes = proj.nodes;

        var selVoxel = null;
        for (var vi = 0; vi < snap.voxels.length; vi++) {
          if (snap.voxels[vi].key === latticeState.selectedKey) { selVoxel = snap.voxels[vi]; break; }
        }
        if (!selVoxel && snap.voxels.length) selVoxel = snap.voxels[0];

        var rankOpts = [
          { r: 1, lbl: "1D Line (Array[x])" },
          { r: 2, lbl: "2D Grid (Array[x][y])" },
          { r: 3, lbl: "3D Minecraft Voxel Cube (Array[x][y][z])" },
          { r: 4, lbl: "4D Tesseract (Parallel Cubes W)" },
          { r: 5, lbl: "5D Penteract (Coupled Modalities V)" },
          { r: 6, lbl: "6D Sparse Hexeract" },
          { r: 12, lbl: "12D Sparse Hypercube" },
          { r: 45, lbl: "45D Sparse Hypercube (Hamming-1)" }
        ].map(function (o) {
          return "<option value='" + o.r + "'" + (latticeState.rank === o.r ? " selected" : "") + ">" + o.lbl + "</option>";
        }).join("");

        var shapeOpts = SL.LATTICE_SHAPES.map(function (sh) {
          return "<option value='" + sh.id + "'" + (latticeState.shape === sh.id ? " selected" : "") + ">" + sh.label + "</option>";
        }).join("");

        var b = latticeState.lastBench;
        var benchHtml = b ? [
          "<div class='kt-card'>",
          "  <b style='color:#7ee787'>Head-to-Head Empirical Speedup vs Naive Dense All-to-All English Baseline (" + b.workload.rank + "D " + b.workload.shape + ", " + b.workload.denseSlots + " dense slots -> " + b.workload.sparseActiveVoxels + " sparse voxels)</b>",
          "  <div class='kt-row' style='margin-top:6px'>",
          "    <span class='kt-pill good'>Measured Wall-Clock Speedup: " + b.measuredOrchestrationSpeedupX + "x (" + b.latticeWallMs + " ms vs " + b.naiveWallMs + " ms)</span>",
          "    <span class='kt-pill good'>Wire Byte Compression: " + b.wireCompressionSpeedupX + "x (" + b.latticeWireBytes + " B vs " + b.naiveWireBytes + " B)</span>",
          "    <span class='kt-pill'>Message Reduction: " + b.messageReductionX + "x</span>",
          "    <span class='kt-pill'>GPU Wave Batch Gain: " + b.effectiveBatchSpeedupX + "x (" + b.latticeGpuWaves + " vs " + b.naiveGpuWaves + " waves)</span>",
          "    <span class='kt-pill good'>Projected End-to-End Gain: " + b.combinedProjectedInferenceSpeedupX + "x</span>",
          "  </div>",
          "</div>"
        ].join("\n") : "<div class='kt-card' style='color:#8b949e'>Click <b>Run 100x Head-to-Head Benchmark</b> to measure real orchestration wall-clock speedup &amp; wire compression against a naive dense all-to-all English baseline.</div>";

        var voxHtml = selVoxel ? (
          "<div><b>Coord:</b> [" + selVoxel.coord.slice(0, 8).join(", ") + (selVoxel.coord.length > 8 ? ", ... (" + selVoxel.coord.length + "D)" : "") + "] " +
          "| <b>Status:</b> <span class='kt-pill " + (selVoxel.status === "VERIFIED" ? "good" : "warn") + "'>" + selVoxel.status + "</span> " +
          "| <b>Parity Wave:</b> " + selVoxel.parity + " | <b>Neighbors:</b> " + selVoxel.neighbors.length + "</div>" +
          "<div style='margin-top:4px;color:#9ecbff'><b>Model:</b> " + selVoxel.coreName + " (" + selVoxel.modelId + " @ " + selVoxel.device + ", KV=" + selVoxel.kvQuant + ") " +
          "| <b>Organ:</b> " + selVoxel.organSlot + " | <b>HDC:</b> <code>" + selVoxel.hdcDigest + "</code> | <b>Lease:</b> " + selVoxel.tokenLease.toLocaleString() + " tok</div>"
        ) : "<div>No active voxels.</div>";

        host.innerHTML = [
          "<div class='kt-card'>",
          "  <div class='kt-row'>",
          "    <label>Rank: <select id='ktLatRank'>" + rankOpts + "</select></label>",
          "    <label>Shape: <select id='ktLatShape'>" + shapeOpts + "</select></label>",
          "    <label>Yaw: <input type='range' id='ktLatYaw' min='-3.14' max='3.14' step='0.08' value='" + latticeState.yaw + "' style='width:90px'></label>",
          latticeState.rank >= 4 ? "<label>W-Slice: <select id='ktLatWFilter'><option value='-1'" + (latticeState.wFilter < 0 ? " selected" : "") + ">All W Cubes</option><option value='0'" + (latticeState.wFilter === 0 ? " selected" : "") + ">W=0</option><option value='1'" + (latticeState.wFilter === 1 ? " selected" : "") + ">W=1</option><option value='2'" + (latticeState.wFilter === 2 ? " selected" : "") + ">W=2</option></select></label>" : "",
          "  </div>",
          "  <div class='kt-row'>",
          "    <button type='button' id='ktLatRebuild' class='kt-wbtn'>Rebuild Lattice</button>",
          "    <button type='button' id='ktLatStep' class='kt-wbtn'>Step Red-Black Wavefront</button>",
          "    <button type='button' id='ktLatRun' class='kt-wbtn on'>Run to Convergence</button>",
          "    <button type='button' id='ktLatBench' class='kt-wbtn on' style='border-color:#79c0ff;color:#79c0ff'>&#9889; Run 100x Head-to-Head Benchmark</button>",
          "  </div>",
          "  <div class='kt-row'>",
          "    <span class='kt-pill'>Virtual Volume: " + snap.virtualVolumeStr + "</span>",
          "    <span class='kt-pill good'>Sparse Active Voxels: " + snap.activeCount + " / cap " + snap.maxActiveVoxels + "</span>",
          "    <span class='kt-pill'>Degree: " + snap.minDegree + ".." + snap.maxDegree + "</span>",
          "    <span class='kt-pill'>Ticks: " + snap.tickCount + " | Quiescent Skips: " + snap.stats.quiescentSkips + " | CPU Short-Circuits: " + snap.stats.cpuShortCircuits + "</span>",
          "    <span class='kt-pill'>GPU Batches: " + snap.stats.gpuWavesBatched + " | Reclaimed Tok: " + snap.stats.reclaimedTokens.toLocaleString() + "</span>",
          "  </div>",
          "</div>",
          "<div class='kt-card' style='padding:6px;background:#070c13'>",
          "  <canvas id='ktLatticeCanvas' width='740' height='300' style='width:100%;max-width:740px;height:auto;display:block;margin:0 auto;cursor:pointer;border:1px solid #1e2d3d;border-radius:4px'></canvas>",
          "  <div style='margin-top:6px;font-size:11px;color:#8b949e'>Legend: <span style='color:#3fb950'>&#9632; VERIFIED</span> | <span style='color:#58a6ff'>&#9632; DIRTY (Even Wave)</span> | <span style='color:#f2cc60'>&#9632; DIRTY (Odd Wave)</span> | <span style='color:#8b949e'>&#9632; CORTICAL_ABORT</span> (Click any voxel to inspect)</div>",
          "</div>",
          "<div class='kt-card'>" + voxHtml + "</div>",
          benchHtml
        ].join("\n");

        var cv = document.getElementById("ktLatticeCanvas");
        if (cv && cv.getContext) {
          var ctx2 = cv.getContext("2d");
          ctx2.fillStyle = "#060b12";
          ctx2.fillRect(0, 0, cv.width, cv.height);
          ctx2.lineWidth = 1;
          for (var ei = 0; ei < proj.edges.length; ei++) {
            var ed = proj.edges[ei];
            ctx2.strokeStyle = ed.axis === 3 ? "rgba(210,153,34,0.45)" : "rgba(88,166,255,0.28)";
            ctx2.beginPath();
            ctx2.moveTo(ed.x1, ed.y1);
            ctx2.lineTo(ed.x2, ed.y2);
            ctx2.stroke();
          }
          for (var ni = 0; ni < proj.nodes.length; ni++) {
            var nd = proj.nodes[ni];
            var vx = nd.voxel;
            var fill = vx.status === "VERIFIED" ? "#3fb950"
              : (vx.status === "CORTICAL_ABORT" ? "#6e7681"
                : (vx.status === "TMB_FAILED" ? "#f85149"
                  : (vx.parity === 0 ? "#58a6ff" : "#f2cc60")));
            ctx2.beginPath();
            ctx2.arc(nd.x, nd.y, nd.radius, 0, Math.PI * 2);
            ctx2.fillStyle = fill;
            ctx2.fill();
            ctx2.lineWidth = (vx.key === (selVoxel && selVoxel.key)) ? 2.5 : 1;
            ctx2.strokeStyle = (vx.key === (selVoxel && selVoxel.key)) ? "#ffffff" : "#0b1119";
            ctx2.stroke();
          }
          cv.onclick = function (ev) {
            var rect = cv.getBoundingClientRect();
            var mx = (ev.clientX - rect.left) * (cv.width / Math.max(1, rect.width));
            var my = (ev.clientY - rect.top) * (cv.height / Math.max(1, rect.height));
            var bestK = null, bestD = 999999;
            for (var k = 0; k < latticeState.lastProjNodes.length; k++) {
              var pn = latticeState.lastProjNodes[k];
              var dd = (pn.x - mx) * (pn.x - mx) + (pn.y - my) * (pn.y - my);
              if (dd < bestD && dd <= 400) { bestD = dd; bestK = pn.key; }
            }
            if (bestK) { latticeState.selectedKey = bestK; renderBody(); }
          };
        }

        document.getElementById("ktLatRank").onchange = function (ev) {
          latticeState.rank = Number(ev.target.value) || 3;
          latticeState.shape = SL.defaultShapeForRank(latticeState.rank);
          latticeState.wFilter = -1;
          ensureLatticeInstance(true);
          renderBody();
        };
        document.getElementById("ktLatShape").onchange = function (ev) {
          latticeState.shape = ev.target.value;
          ensureLatticeInstance(true);
          renderBody();
        };
        document.getElementById("ktLatYaw").oninput = function (ev) {
          latticeState.yaw = Number(ev.target.value) || 0;
          renderBody();
        };
        var wfEl = document.getElementById("ktLatWFilter");
        if (wfEl) {
          wfEl.onchange = function (ev) { latticeState.wFilter = Number(ev.target.value); renderBody(); };
        }
        document.getElementById("ktLatRebuild").onclick = function () {
          ensureLatticeInstance(true);
          setStatus("Rebuilt " + latticeState.rank + "D " + latticeState.shape + " sparse lattice");
          renderBody();
        };
        document.getElementById("ktLatStep").onclick = function () {
          var tr = lat.stepWavefront();
          setStatus("Wavefront tick #" + tr.tick + ": eval=" + tr.evaluated + ", skip=" + tr.quiescentSkipped + ", verified=" + tr.verifiedNow);
          renderBody();
        };
        document.getElementById("ktLatRun").onclick = function () {
          var rr = lat.runToConvergence();
          setStatus("Converged " + rr.rank + "D " + rr.shape + " in " + rr.elapsedMs + " ms (" + rr.verifiedVoxels + "/" + rr.activeVoxels + " verified)");
          renderBody();
        };
        document.getElementById("ktLatBench").onclick = function () {
          latticeState.lastBench = SL.benchmarkLatticeVsNaiveBaseline({
            rank: latticeState.rank >= 3 && latticeState.rank <= 5 ? latticeState.rank : 4,
            sideLength: 4,
            shape: (latticeState.rank === 3) ? "voxel_cube" : "tesseract",
            ticks: 5,
            hwProfile: getHwProfile()
          });
          setStatus("100x Bench: " + latticeState.lastBench.measuredOrchestrationSpeedupX + "x wall-clock, " + latticeState.lastBench.wireCompressionSpeedupX + "x wire!");
          renderBody();
        };
        return;
      }

      /* Tab 3: Simulator & Random Gem Hunter Lab */
      var gemRows = "";
      if (lastGemHunt) {
        gemRows = lastGemHunt.liveLeaderboard.map(function (r, idx) {
          return "<tr>" +
            "<td>#" + (idx + 1) + " <b>" + r.presetName + "</b> " + (r.isGem ? "<span class='kt-pill good'>GEM (+" + r.beatBaselineBy + ")</span>" : "") + "</td>" +
            "<td>" + r.dimension + "D</td>" +
            "<td>" + r.morphology + "</td>" +
            "<td>" + r.estimatedTokPerSec + " tok/s</td>" +
            "<td>" + r.estimatedAccuracyPct + "%</td>" +
            "<td><b>" + r.compositeLiveScore + "</b> (base " + lastGemHunt.baseline.compositeLiveScore + ")</td>" +
            "<td><button type='button' class='kt-wbtn on' data-savegem='" + idx + "'>Save As Gem Variant</button></td>" +
          "</tr>";
        }).join("");
      }

      host.innerHTML = [
        "<div class='kt-card'>",
        "  <div class='kt-row' style='justify-content:space-between'>",
        "    <div><b style='color:#7ee787'>Preset Pre-Flight Simulator &amp; Random 3D-12D Gem Hunter</b><div style='color:#8b949e'>Simulates random hardware-trimmed presets first, then live-benchmarks top finalists against the preapproved baseline.</div></div>",
        "    <div class='kt-row'>",
        "      <button type='button' id='ktBtnRunGemHunt' class='kt-wbtn on'>&#10024; Simulate 18 Random + Live-Test Top 5</button>",
        "      <button type='button' id='ktBtnBenchCurrent' class='kt-wbtn'>Live-Test Current Preset</button>",
        "    </div>",
        "  </div>",
        "</div>",
        lastGemHunt ? (
          "<div class='kt-card'>" +
          "  <b style='color:#9ecbff'>Live Benchmark Leaderboard (" + lastGemHunt.gemsFoundCount + " Gems Beat Preapproved '" + lastGemHunt.baseline.presetName + "')</b>" +
          "  <table class='kt-tbl' style='margin-top:6px'><thead><tr><th>Candidate</th><th>Dim</th><th>Morphology</th><th>Est Speed</th><th>Est Acc</th><th>Live Score</th><th>Save (Non-Destructive)</th></tr></thead><tbody>" + gemRows + "</tbody></table>" +
          "</div>"
        ) : "<div class='kt-card'>Click <b>Simulate 18 Random + Live-Test Top 5</b> above (or type <code>hunt random preset gems</code> in the chat bar below) to discover hardware-specific gems!</div>"
      ].join("\n");

      document.getElementById("ktBtnRunGemHunt").onclick = triggerGemHunt;
      document.getElementById("ktBtnBenchCurrent").onclick = function () {
        var bRes = ND.benchmarkPresetLive(workingDraft, { hwProfile: getHwProfile() });
        setStatus("Live Benchmark '" + bRes.presetName + "': " + bRes.verifiedChecks + " checks in " + bRes.liveElapsedMs + " ms (score " + bRes.compositeLiveScore + ")");
      };
      var gemSaveBtns = host.querySelectorAll("button[data-savegem]");
      for (var gi = 0; gi < gemSaveBtns.length; gi++) {
        (function (gb) {
          gb.onclick = function () {
            var idx = Number(gb.getAttribute("data-savegem"));
            var cand = lastGemHunt.liveLeaderboard[idx];
            if (!cand) return;
            var sv = vault.saveTweakedPreset(cand.preset, { name: "Discovered " + cand.dimension + "D Gem" }, getHwProfile());
            selectPresetObj(sv.preset);
            setStatus("Saved discovered gem as '" + sv.savedName + "'!");
          };
        })(gemSaveBtns[gi]);
      }
    }

    /* Wire Window Controls & Tabs */
    document.getElementById("btnKtSubagentMenu").onclick = function () {
      renderDropdown();
      document.getElementById("ktSubagentDropdown").classList.toggle("open");
    };
    document.getElementById("btnKtOpenMatrixWin").onclick = function () {
      if (win.classList.contains("open")) closeWindow();
      else openWindow();
    };
    document.getElementById("ktBtnSnapLeft").onclick = function () { openWindow("snap_left"); };
    document.getElementById("ktBtnSnapRight").onclick = function () { openWindow("snap_right"); };
    document.getElementById("ktBtnFloat").onclick = function () { openWindow("float"); };
    document.getElementById("ktBtnExpand").onclick = function () { openWindow("maximize"); };
    document.getElementById("ktBtnClose").onclick = closeWindow;

    var tabBtns = win.querySelectorAll(".kt-tab");
    for (var ti = 0; ti < tabBtns.length; ti++) {
      (function (tb) {
        tb.onclick = function () {
          for (var j = 0; j < tabBtns.length; j++) tabBtns[j].classList.remove("active");
          tb.classList.add("active");
          activeTab = tb.getAttribute("data-tab") || "matrix";
          renderBody();
        };
      })(tabBtns[ti]);
    }

    function executeConversationalText(txt) {
      var res = ND.handleConversationalCommand(txt, {
        vault: vault,
        hwProfile: getHwProfile(),
        currentPreset: workingDraft,
        onWindowAction: function (_target, act) {
          if (act === "close") closeWindow();
          else openWindow(act === "open" ? null : act);
        },
        onSelectPreset: function (p) { selectPresetObj(p); },
        onPresetSaved: function (sv) { selectPresetObj(sv.preset); },
        onGemHuntResult: function (hr) { lastGemHunt = hr; activeTab = "gems"; openWindow(); },
        onTrackerCommand: function (cmd) {
          var dtBtn = document.getElementById("btnTopDritchTracker");
          var dtWin = document.getElementById("dritchTrackerWin");
          if (dtBtn && dtWin && !dtWin.classList.contains("open")) dtBtn.click();
          setStatus("Sent DAW command (" + cmd.tempo + " BPM) to Dritch Tracker");
        },
        onStudioCommand: function (cmd) {
          var orch = SA ? new SA.KaizoTrillhelmOrchestrator({ perModelFull: !!workingDraft.perModelFull }) : null;
          if (orch) {
            var sc = orch.synthesizeThreeScene(cmd.prompt, { perModelFull: !!workingDraft.perModelFull });
            var kzBtn = document.getElementById("btnQuickKaizoStudio");
            var kzWin = document.getElementById("kaizoJsStudioWin");
            if (kzBtn && kzWin && !kzWin.classList.contains("open")) kzBtn.click();
            var ed = document.getElementById("kzCodeEditor");
            var applyBtn = document.getElementById("kzBtnApplyCode");
            if (ed) ed.value = sc.html;
            if (applyBtn) applyBtn.click();
          }
        },
        onLatticeCommand: function (cmd) {
          latticeState.rank = cmd.rank || 3;
          latticeState.shape = cmd.shape || "voxel_cube";
          if (cmd.benchmark) latticeState.lastBench = cmd.benchmark;
          ensureLatticeInstance(true);
          if (cmd.runNow && latticeState.instance) latticeState.instance.runToConvergence();
          activeTab = "lattice";
          var tBtns = win.querySelectorAll(".kt-tab");
          for (var j = 0; j < tBtns.length; j++) {
            if (tBtns[j].getAttribute("data-tab") === "lattice") tBtns[j].classList.add("active");
            else tBtns[j].classList.remove("active");
          }
          openWindow();
        }
      });
      if (res && res.handled) {
        setStatus(res.reply.slice(0, 92));
        onChatEcho("user", txt);
        onChatEcho("assistant", res.reply);
        return true;
      }
      return false;
    }

    document.getElementById("ktConvSend").onclick = function () {
      var inp = document.getElementById("ktConvInput");
      var v = String(inp.value || "").trim();
      if (!v) return;
      inp.value = "";
      if (!executeConversationalText(v)) {
        /* Forward general chat questions to the main bottom chat composer */
        var mainInp = document.getElementById("chatInput");
        var mainSend = document.getElementById("btnSendChat");
        if (mainInp && mainSend) {
          mainInp.value = v;
          mainSend.click();
        }
      }
    };
    document.getElementById("ktConvInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); document.getElementById("ktConvSend").click(); }
    });

    renderDropdown();

    return {
      vault: vault,
      openWindow: openWindow,
      closeWindow: closeWindow,
      selectPresetObj: selectPresetObj,
      getCurrentPreset: function () { return workingDraft; },
      handleConversationalInput: executeConversationalText,
      getBridgeBase: getBridgeBase
    };
  }

  var API = {
    computeSnappedGeometry: computeSnappedGeometry,
    mountUnifiedSubagentMatrixGui: mountUnifiedSubagentMatrixGui
  };

  if (isNode && module.exports) module.exports = API;
  else root.KaizoTrillhelmMatrixWin = API;
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this));
