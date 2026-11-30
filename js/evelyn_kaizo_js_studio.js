/* js/evelyn_kaizo_js_studio.js
 * Movable & Resizable "Kaizo .js Studio" Browser Game/Animation Vibe-Coding Window,
 * Universal USB / WebHID / WebSerial / WebBluetooth / Gamepad Controller Mapper,
 * and Top-Bar "Dritch Tracker" Launcher & Floating Window.
 *
 * Plain ES5, zero external dependencies, zero backticks, zero commercial audio/synth brand leaks.
 * Runs identically in browser (file:// and http://127.0.0.1:8787) and Node.js unit suites.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.EvelynKaizoJsStudio = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var STORAGE_PROJECTS_KEY = "evelyn_kaizo_studio_projects_v1";
  var STORAGE_ACTIVE_KEY = "evelyn_kaizo_studio_active_id_v1";
  var STORAGE_CTRL_MAP_KEY = "evelyn_kaizo_studio_ctrl_map_v1";
  var STORAGE_WIN_KAIZO_KEY = "evelyn_kaizo_studio_win_geom_v1";
  var STORAGE_WIN_DRITCH_KEY = "evelyn_dritch_tracker_win_geom_v1";
  var STORAGE_SETTINGS_KEY = "evelyn_kaizo_studio_settings_v1";

  var VIRTUAL_BUTTONS = [
    { id: "up",      label: "D-Pad Up",       defaultKey: "ArrowUp",    defaultGpBtn: 12 },
    { id: "down",    label: "D-Pad Down",     defaultKey: "ArrowDown",  defaultGpBtn: 13 },
    { id: "left",    label: "D-Pad Left",     defaultKey: "ArrowLeft",  defaultGpBtn: 14 },
    { id: "right",   label: "D-Pad Right",    defaultKey: "ArrowRight", defaultGpBtn: 15 },
    { id: "jump",    label: "A / Jump / Fire",defaultKey: "Space",      defaultGpBtn: 0  },
    { id: "action",  label: "B / Secondary",  defaultKey: "KeyZ",       defaultGpBtn: 1  },
    { id: "special", label: "X / Special",    defaultKey: "KeyX",       defaultGpBtn: 2  },
    { id: "dash",    label: "Y / Dash",       defaultKey: "ShiftLeft",  defaultGpBtn: 3  },
    { id: "L1",      label: "L1 Shoulder",    defaultKey: "KeyQ",       defaultGpBtn: 4  },
    { id: "R1",      label: "R1 Shoulder",    defaultKey: "KeyE",       defaultGpBtn: 5  },
    { id: "select",  label: "Select / Mode",  defaultKey: "Tab",        defaultGpBtn: 8  },
    { id: "start",   label: "Start / Pause",  defaultKey: "Enter",      defaultGpBtn: 9  }
  ];

  var VIRTUAL_AXES = [
    { id: "moveX", label: "Left Stick X",  defaultAxis: 0 },
    { id: "moveY", label: "Left Stick Y",  defaultAxis: 1 },
    { id: "lookX", label: "Right Stick X", defaultAxis: 2 },
    { id: "lookY", label: "Right Stick Y", defaultAxis: 3 },
    { id: "knob1", label: "Serial/BLE Knob 1", defaultAxis: 4 },
    { id: "knob2", label: "Serial/BLE Knob 2", defaultAxis: 5 }
  ];

  function createDefaultControllerMap() {
    var btns = {};
    var axes = {};
    var i;
    for (i = 0; i < VIRTUAL_BUTTONS.length; i++) {
      var vb = VIRTUAL_BUTTONS[i];
      btns[vb.id] = {
        key: vb.defaultKey,
        gpBtn: vb.defaultGpBtn,
        hidByte: i < 8 ? 0 : 1,
        hidMask: 1 << (i % 8),
        serialBtn: i,
        bleBit: i
      };
    }
    for (i = 0; i < VIRTUAL_AXES.length; i++) {
      var va = VIRTUAL_AXES[i];
      axes[va.id] = {
        gpAxis: va.defaultAxis,
        hidAxisByte: 2 + i,
        serialAxis: i,
        bleAxis: i,
        invert: false,
        deadzone: 0.12
      };
    }
    return { version: 1, buttons: btns, axes: axes };
  }

  /* Parses USB/TTL Serial controller lines:
   *   1) JSON: {"buttons":[1,0,1],"axes":[0.25,-0.5]}
   *   2) Key-value: "BTN:0=1 BTN:2=0 AX:0=0.45 AX:1=-0.80"
   *   3) CSV joystick: "512,512,1,0,0,1" (0..1023 ADC or -1..1 float for first 2 axes, rest buttons)
   */
  function parseSerialControllerLine(rawLine) {
    var line = String(rawLine == null ? "" : rawLine).replace(/^\s+|\s+$/g, "");
    var out = { buttons: {}, axes: {}, matched: false };
    if (!line) return out;

    if (line.charAt(0) === "{") {
      try {
        var obj = JSON.parse(line);
        if (obj && typeof obj === "object") {
          if (Array.isArray(obj.buttons)) {
            for (var bi = 0; bi < obj.buttons.length; bi++) out.buttons[bi] = obj.buttons[bi] ? 1 : 0;
            out.matched = true;
          }
          if (Array.isArray(obj.axes)) {
            for (var ai = 0; ai < obj.axes.length; ai++) {
              var av = Number(obj.axes[ai]) || 0;
              out.axes[ai] = Math.max(-1, Math.min(1, av));
            }
            out.matched = true;
          }
          return out;
        }
      } catch (_eJson) {}
    }

    var kvRe = /\b(BTN|B|AX|A|KNOB|K):?(\d+)\s*[=:]\s*([+-]?\d+(?:\.\d+)?)/gi;
    var m;
    while ((m = kvRe.exec(line)) !== null) {
      var kind = m[1].toUpperCase();
      var idx = parseInt(m[2], 10);
      var num = parseFloat(m[3]);
      if (kind === "BTN" || kind === "B") {
        out.buttons[idx] = num > 0.5 ? 1 : 0;
      } else {
        var norm = (num > 1.5 || num < -1.5) ? ((num - 512) / 512) : num;
        out.axes[idx] = Math.max(-1, Math.min(1, norm));
      }
      out.matched = true;
    }
    if (out.matched) return out;

    if (/^[+-]?\d+(?:\.\d+)?(?:\s*,\s*[+-]?\d+(?:\.\d+)?)+$/.test(line)) {
      var parts = line.split(",");
      var p0 = parseFloat(parts[0]), p1 = parseFloat(parts[1]);
      var isAdc10Bit = (Math.abs(p0) > 1.5 || Math.abs(p1) > 1.5);
      for (var p = 0; p < parts.length; p++) {
        var v = parseFloat(parts[p]);
        if (isNaN(v)) continue;
        if (p < 2) {
          var nAx = isAdc10Bit ? ((v - 511.5) / 511.5) : v;
          out.axes[p] = Math.max(-1, Math.min(1, nAx));
        } else {
          out.buttons[p - 2] = v > 0.5 ? 1 : 0;
        }
      }
      out.matched = parts.length >= 2;
    }
    return out;
  }

  /* Parses raw WebHID or BLE GATT Uint8Array controller input packet */
  function parseHidOrBlePacket(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    var buttons = {};
    var axes = {};
    if (u8.length >= 1) {
      for (var b = 0; b < 8; b++) buttons[b] = (u8[0] & (1 << b)) ? 1 : 0;
    }
    if (u8.length >= 2) {
      for (var b2 = 0; b2 < 8; b2++) buttons[8 + b2] = (u8[1] & (1 << b2)) ? 1 : 0;
    }
    for (var a = 2; a < Math.min(u8.length, 8); a++) {
      axes[a - 2] = Math.max(-1, Math.min(1, (u8[a] - 128) / 127));
    }
    return { buttons: buttons, axes: axes, byteLength: u8.length };
  }

  /* Injected inside every game/animation iframe so window.KaizoInput works with zero boilerplate */
  function buildIframeControllerBridgeScript() {
    return [
      "<script>",
      "(function(){",
      "  var state = { buttons: {}, axes: { moveX:0, moveY:0, lookX:0, lookY:0, knob1:0, knob2:0 }, prev: {}, devices: [] };",
      "  var listeners = [];",
      "  var keyAlias = { ArrowUp:'up', KeyW:'up', ArrowDown:'down', KeyS:'down', ArrowLeft:'left', KeyA:'left', ArrowRight:'right', KeyD:'right', Space:'jump', KeyZ:'action', KeyX:'special', ShiftLeft:'dash', ShiftRight:'dash', KeyQ:'L1', KeyE:'R1', Enter:'start', Tab:'select' };",
      "  var localKeys = {};",
      "  function recomputeLocalAxes(){",
      "    if (!state._fromHost) {",
      "      state.axes.moveX = (localKeys.right ? 1 : 0) - (localKeys.left ? 1 : 0);",
      "      state.axes.moveY = (localKeys.down ? 1 : 0) - (localKeys.up ? 1 : 0);",
      "    }",
      "  }",
      "  window.addEventListener('keydown', function(e){ var a = keyAlias[e.code]; if (a) { localKeys[a] = true; state.buttons[a] = true; recomputeLocalAxes(); } });",
      "  window.addEventListener('keyup', function(e){ var a = keyAlias[e.code]; if (a) { localKeys[a] = false; state.buttons[a] = false; recomputeLocalAxes(); } });",
      "  window.addEventListener('message', function(ev){",
      "    var d = ev && ev.data;",
      "    if (!d || d.type !== 'kaizo_controller_state' || !d.state) return;",
      "    state.prev = {};",
      "    for (var k in state.buttons) state.prev[k] = !!state.buttons[k];",
      "    for (var bk in d.state.buttons) state.buttons[bk] = !!(d.state.buttons[bk] || localKeys[bk]);",
      "    for (var ak in d.state.axes) {",
      "      var hv = Number(d.state.axes[ak]) || 0;",
      "      if (ak === 'moveX' && Math.abs(hv) < 0.05) hv = (localKeys.right ? 1 : 0) - (localKeys.left ? 1 : 0);",
      "      if (ak === 'moveY' && Math.abs(hv) < 0.05) hv = (localKeys.down ? 1 : 0) - (localKeys.up ? 1 : 0);",
      "      state.axes[ak] = hv;",
      "    }",
      "    state.devices = d.state.devices || [];",
      "    state._fromHost = true;",
      "    for (var i = 0; i < listeners.length; i++) { try { listeners[i](state); } catch(_e){} }",
      "  });",
      "  window.KaizoInput = {",
      "    state: state,",
      "    pressed: function(name){ return !!state.buttons[name]; },",
      "    justPressed: function(name){ return !!state.buttons[name] && !state.prev[name]; },",
      "    axis: function(name){ return Number(state.axes[name]) || 0; },",
      "    onState: function(fn){ if (typeof fn === 'function') listeners.push(fn); }",
      "  };",
      "  /* Live Game/Animation -> Dritch Tracker Bridge so Kaizo games can drive Dritch Tracker synths, save/load, & beats! */",
      "  window.KaizoDritch = {",
      "    cmd: function(command){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'cmd', command: command }, '*'); } catch(_e){} },",
      "    script: function(steps){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'autonomous_script', steps: steps }, '*'); } catch(_e){} },",
      "    play: function(){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'play' }, '*'); } catch(_e){} },",
      "    stop: function(){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'stop' }, '*'); } catch(_e){} },",
      "    pad: function(x, y){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'pad', x: x, y: y }, '*'); } catch(_e){} },",
      "    save: function(title){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'cmd', command: { action: 'save_song', title: title } }, '*'); } catch(_e){} },",
      "    saveAs: function(title, id){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'cmd', command: { action: 'save_song_as', title: title, id: id } }, '*'); } catch(_e){} },",
      "    load: function(id){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'cmd', command: { action: 'load_saved_song', id: id } }, '*'); } catch(_e){} },",
      "    autosave: function(enabled){ try { window.parent.postMessage({ type: 'kaizo_to_dritch', action: 'cmd', command: { action: 'set_autosave', enabled: enabled !== false } }, '*'); } catch(_e){} }",
      "  };",
      "})();",
      "<\/script>"
    ].join("\n");
  }

  function injectControllerBridgeIntoHtml(htmlStr) {
    var src = String(htmlStr || "");
    if (src.indexOf("kaizo_controller_state") >= 0) return src;
    var tag = buildIframeControllerBridgeScript();
    if (/<head[^>]*>/i.test(src)) {
      return src.replace(/<head[^>]*>/i, function (m) { return m + "\n" + tag; });
    }
    if (/<body[^>]*>/i.test(src)) {
      return src.replace(/<body[^>]*>/i, function (m) { return m + "\n" + tag; });
    }
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" + tag + "</head><body style=\"margin:0;background:#090d14;color:#e6edf3;overflow:hidden\">\n" + src + "\n</body></html>";
  }

  /* =========================================================================
     BUILT-IN STARTER GAMES & ANIMATIONS + VIBE-CODE SYNTHESIZER
     ========================================================================= */
  var STARTER_PROJECTS = [
    {
      id: "starfighter_dodge",
      title: "Neo Kaizostria Starfighter",
      kind: "game",
      code: [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Neo Kaizostria Starfighter</title>",
        "<style>html,body{margin:0;height:100%;background:#070b12;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:#7ee787;font-size:13px;pointer-events:none;text-shadow:0 1px 4px #000}</style></head><body>",
        "<div id='hud'>SCORE: <b id='sc'>0</b> &middot; WAVE: <b id='wv'>1</b> &middot; Move: Stick/WASD/Arrows &middot; Fire: Space/A &middot; Dash: Shift/Y</div>",
        "<canvas id='cv'></canvas>",
        "<script>",
        "(function(){",
        "  var cv=document.getElementById('cv'), ctx=cv.getContext('2d');",
        "  function fit(){ cv.width=window.innerWidth||640; cv.height=window.innerHeight||420; } fit(); window.addEventListener('resize',fit);",
        "  var ship={x:320,y:340,vx:0,vy:0,cd:0,hp:3}, bullets=[], rocks=[], sparks=[], stars=[], score=0, t=0;",
        "  for(var i=0;i<70;i++) stars.push({x:Math.random()*1200,y:Math.random()*800,s:0.6+Math.random()*2.2});",
        "  var ac=null; function beep(f,d){ try{ if(!ac) ac=new (window.AudioContext||window.webkitAudioContext)(); var o=ac.createOscillator(),g=ac.createGain(); o.type='triangle'; o.frequency.value=f; g.gain.setValueAtTime(0.08,ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001,ac.currentTime+d); o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime+d); }catch(_e){} }",
        "  function loop(){",
        "    requestAnimationFrame(loop); t++;",
        "    var W=cv.width, H=cv.height, K=window.KaizoInput;",
        "    var ax=K?K.axis('moveX'):0, ay=K?K.axis('moveY'):0;",
        "    var spd=(K&&K.pressed('dash'))?8.5:5.2;",
        "    ship.x=Math.max(22,Math.min(W-22, ship.x+ax*spd));",
        "    ship.y=Math.max(28,Math.min(H-26, ship.y+ay*spd));",
        "    if(ship.cd>0) ship.cd--;",
        "    if(K&&(K.pressed('jump')||K.pressed('action'))&&ship.cd<=0){ bullets.push({x:ship.x-7,y:ship.y-14,vy:-10}); bullets.push({x:ship.x+7,y:ship.y-14,vy:-10}); ship.cd=8; beep(660,0.06); }",
        "    var wave=1+Math.floor(score/250);",
        "    if(t%Math.max(12,34-wave*3)===0) rocks.push({x:24+Math.random()*(W-48),y:-24,r:14+Math.random()*16,vy:2.1+Math.random()*1.8+wave*0.25,a:0,va:(Math.random()-0.5)*0.08});",
        "    ctx.fillStyle='#070b12'; ctx.fillRect(0,0,W,H);",
        "    ctx.fillStyle='#58a6ff'; for(var si=0;si<stars.length;si++){ var st=stars[si]; st.y+=st.s; if(st.y>H){st.y=0;st.x=Math.random()*W;} ctx.fillRect(st.x%W,st.y,st.s,st.s); }",
        "    ctx.fillStyle='#ffdf5d'; for(var bi=bullets.length-1;bi>=0;bi--){ var b=bullets[bi]; b.y+=b.vy; ctx.fillRect(b.x-2,b.y-8,4,12); if(b.y<-20) bullets.splice(bi,1); }",
        "    for(var ri=rocks.length-1;ri>=0;ri--){",
        "      var r=rocks[ri]; r.y+=r.vy; r.a+=r.va;",
        "      ctx.save(); ctx.translate(r.x,r.y); ctx.rotate(r.a); ctx.strokeStyle='#ff7b72'; ctx.lineWidth=2; ctx.beginPath();",
        "      for(var p=0;p<7;p++){ var ang=p*Math.PI*2/7, rad=r.r*(p%2?0.78:1); if(!p) ctx.moveTo(Math.cos(ang)*rad,Math.sin(ang)*rad); else ctx.lineTo(Math.cos(ang)*rad,Math.sin(ang)*rad); }",
        "      ctx.closePath(); ctx.stroke(); ctx.restore();",
        "      var hit=false;",
        "      for(var bj=bullets.length-1;bj>=0;bj--){ var dx=bullets[bj].x-r.x, dy=bullets[bj].y-r.y; if(dx*dx+dy*dy<r.r*r.r){ bullets.splice(bj,1); hit=true; score+=25; beep(240,0.09); for(var sp=0;sp<10;sp++) sparks.push({x:r.x,y:r.y,vx:(Math.random()-0.5)*6,vy:(Math.random()-0.5)*6,l:22}); break; } }",
        "      var sx=ship.x-r.x, sy=ship.y-r.y;",
        "      if(!hit && sx*sx+sy*sy<(r.r+12)*(r.r+12)){ score=Math.max(0,score-50); hit=true; beep(110,0.18); }",
        "      if(hit||r.y>H+40) rocks.splice(ri,1);",
        "    }",
        "    for(var ki=sparks.length-1;ki>=0;ki--){ var k=sparks[ki]; k.x+=k.vx; k.y+=k.vy; k.l--; ctx.fillStyle='#ffa657'; ctx.fillRect(k.x,k.y,3,3); if(k.l<=0) sparks.splice(ki,1); }",
        "    ctx.save(); ctx.translate(ship.x,ship.y); ctx.fillStyle='#58d68d'; ctx.beginPath(); ctx.moveTo(0,-18); ctx.lineTo(15,14); ctx.lineTo(0,8); ctx.lineTo(-15,14); ctx.closePath(); ctx.fill(); ctx.restore();",
        "    document.getElementById('sc').textContent=score; document.getElementById('wv').textContent=wave;",
        "  }",
        "  loop();",
        "})();",
        "<\/script></body></html>"
      ].join("\n")
    },
    {
      id: "crystal_platformer",
      title: "Caldera Crystal Platformer",
      kind: "game",
      code: [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Caldera Crystal Platformer</title>",
        "<style>html,body{margin:0;height:100%;background:#0c121c;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:#9ecbff;font-size:13px;pointer-events:none}</style></head><body>",
        "<div id='hud'>CRYSTALS: <b id='gems'>0</b> &middot; Move: Stick/Arrows/AD &middot; Jump: Space/A &middot; Dash: Shift/Y</div>",
        "<canvas id='cv'></canvas>",
        "<script>",
        "(function(){",
        "  var cv=document.getElementById('cv'), ctx=cv.getContext('2d');",
        "  function fit(){ cv.width=window.innerWidth||640; cv.height=window.innerHeight||420; } fit(); window.addEventListener('resize',fit);",
        "  var pl={x:80,y:200,w:24,h:32,vx:0,vy:0,grounded:false}, gems=0, jumpLatch=false;",
        "  var plats=[{x:0,y:360,w:2000,h:60},{x:150,y:280,w:130,h:16},{x:340,y:215,w:140,h:16},{x:530,y:270,w:130,h:16},{x:240,y:140,w:120,h:16}];",
        "  var crystal={x:390,y:185};",
        "  function respawnCrystal(){ var p=plats[1+Math.floor(Math.random()*(plats.length-1))]; crystal.x=p.x+p.w*0.5; crystal.y=p.y-22; }",
        "  function loop(){",
        "    requestAnimationFrame(loop);",
        "    var W=cv.width, H=cv.height, K=window.KaizoInput;",
        "    plats[0].y=H-44; plats[0].w=Math.max(1200,W);",
        "    var ax=K?K.axis('moveX'):0, dash=K&&K.pressed('dash')?1.55:1.0;",
        "    pl.vx=ax*4.8*dash;",
        "    var wantJump=K&&(K.pressed('jump')||K.pressed('up'));",
        "    if(wantJump && !jumpLatch && pl.grounded){ pl.vy=-11.6; pl.grounded=false; }",
        "    jumpLatch=!!wantJump;",
        "    pl.vy=Math.min(14, pl.vy+0.52);",
        "    pl.x=Math.max(8, Math.min(W-pl.w-8, pl.x+pl.vx));",
        "    var prevBottom=pl.y+pl.h; pl.y+=pl.vy; pl.grounded=false;",
        "    for(var i=0;i<plats.length;i++){",
        "      var p=plats[i];",
        "      if(pl.x+pl.w>p.x && pl.x<p.x+p.w && prevBottom<=p.y+8 && pl.y+pl.h>=p.y && pl.vy>=0){ pl.y=p.y-pl.h; pl.vy=0; pl.grounded=true; }",
        "    }",
        "    var dx=(pl.x+pl.w*0.5)-crystal.x, dy=(pl.y+pl.h*0.5)-crystal.y;",
        "    if(dx*dx+dy*dy<625){ gems++; document.getElementById('gems').textContent=gems; respawnCrystal(); }",
        "    ctx.fillStyle='#0c121c'; ctx.fillRect(0,0,W,H);",
        "    ctx.fillStyle='#24364d'; for(var j=0;j<plats.length;j++){ ctx.fillRect(plats[j].x,plats[j].y,plats[j].w,plats[j].h); ctx.fillStyle='#3fb950'; ctx.fillRect(plats[j].x,plats[j].y,plats[j].w,3); ctx.fillStyle='#24364d'; }",
        "    ctx.fillStyle='#58d68d'; ctx.beginPath(); ctx.arc(crystal.x,crystal.y,10,0,Math.PI*2); ctx.fill();",
        "    ctx.fillStyle='#f2cc60'; ctx.fillRect(pl.x,pl.y,pl.w,pl.h);",
        "    ctx.fillStyle='#0c121c'; ctx.fillRect(pl.x+(pl.vx>=0?14:4),pl.y+8,5,5);",
        "  }",
        "  loop();",
        "})();",
        "<\/script></body></html>"
      ].join("\n")
    },
    {
      id: "atlantis_3d_prism",
      title: "World-Ship Atlantis 3D Prism",
      kind: "animation",
      code: [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>World-Ship Atlantis 3D Prism</title>",
        "<style>html,body{margin:0;height:100%;background:#060910;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:#d2a8ff;font-size:12.5px;pointer-events:none}</style></head><body>",
        "<div id='hud'>WORLD-SHIP ATLANTIS 3D PRISM &middot; Stick/Arrows rotate &middot; Knob1/A zoom &amp; pulse</div>",
        "<canvas id='cv'></canvas>",
        "<script>",
        "(function(){",
        "  var cv=document.getElementById('cv'), ctx=cv.getContext('2d');",
        "  function fit(){ cv.width=window.innerWidth||640; cv.height=window.innerHeight||420; } fit(); window.addEventListener('resize',fit);",
        "  var rx=0.4, ry=0.6, t=0, verts=[], edges=[];",
        "  var phi=(1+Math.sqrt(5))/2;",
        "  var raw=[[0,1,phi],[0,-1,phi],[0,1,-phi],[0,-1,-phi],[1,phi,0],[-1,phi,0],[1,-phi,0],[-1,-phi,0],[phi,0,1],[-phi,0,1],[phi,0,-1],[-phi,0,-1]];",
        "  for(var i=0;i<raw.length;i++){ for(var j=i+1;j<raw.length;j++){ var dx=raw[i][0]-raw[j][0],dy=raw[i][1]-raw[j][1],dz=raw[i][2]-raw[j][2]; if(dx*dx+dy*dy+dz*dz<4.2) edges.push([i,j]); } }",
        "  function proj(v,W,H,scale){",
        "    var x=v[0], y=v[1]*Math.cos(rx)-v[2]*Math.sin(rx), z=v[1]*Math.sin(rx)+v[2]*Math.cos(rx);",
        "    var x2=x*Math.cos(ry)+z*Math.sin(ry), z2=-x*Math.sin(ry)+z*Math.cos(ry)+5.2;",
        "    var f=scale/Math.max(1.2,z2); return [W*0.5+x2*f, H*0.5+y*f, z2];",
        "  }",
        "  function loop(){",
        "    requestAnimationFrame(loop); t+=0.02;",
        "    var W=cv.width, H=cv.height, K=window.KaizoInput;",
        "    var ax=K?K.axis('moveX'):0, ay=K?K.axis('moveY'):0, k1=K?K.axis('knob1'):0;",
        "    ry+=0.012+ax*0.045; rx+=0.007+ay*0.045;",
        "    var pulse=(K&&K.pressed('jump')?1.28:1.0)*(1+k1*0.25+Math.sin(t*2)*0.06);",
        "    ctx.fillStyle='rgba(6,9,16,0.32)'; ctx.fillRect(0,0,W,H);",
        "    var pts=[]; for(var i=0;i<raw.length;i++) pts.push(proj(raw[i],W,H,Math.min(W,H)*0.72*pulse));",
        "    for(var e=0;e<edges.length;e++){",
        "      var a=pts[edges[e][0]], b=pts[edges[e][1]];",
        "      ctx.strokeStyle='hsl('+((t*45+e*12)%360)+',85%,66%)'; ctx.lineWidth=2.2;",
        "      ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.stroke();",
        "    }",
        "  }",
        "  loop();",
        "})();",
        "<\/script></body></html>"
      ].join("\n")
    },
    {
      id: "dritch_wave_anim",
      title: "DritchLyssa Harmonic Visualizer",
      kind: "animation",
      code: [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>DritchLyssa Harmonic Visualizer</title>",
        "<style>html,body{margin:0;height:100%;background:#080c12;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:#ffb15a;font-size:12.5px;pointer-events:none}</style></head><body>",
        "<div id='hud'>DRITCHLYSSA HARMONIC RIBBONS &middot; Stick/Knobs morph harmonics &middot; A/Space triggers chord</div>",
        "<canvas id='cv'></canvas>",
        "<script>",
        "(function(){",
        "  var cv=document.getElementById('cv'), ctx=cv.getContext('2d'), phase=0;",
        "  function fit(){ cv.width=window.innerWidth||640; cv.height=window.innerHeight||420; } fit(); window.addEventListener('resize',fit);",
        "  function loop(){",
        "    requestAnimationFrame(loop); phase+=0.03;",
        "    var W=cv.width, H=cv.height, K=window.KaizoInput;",
        "    var fx=3+Math.round(((K?K.axis('moveX'):0)+1)*2.5), fy=2+Math.round(((K?K.axis('moveY'):0)+1)*2.5);",
        "    var amp=Math.min(W,H)*(K&&K.pressed('jump')?0.42:0.32);",
        "    ctx.fillStyle='rgba(8,12,18,0.18)'; ctx.fillRect(0,0,W,H);",
        "    ctx.beginPath();",
        "    for(var i=0;i<=240;i++){",
        "      var u=i/240*Math.PI*2;",
        "      var x=W*0.5+Math.sin(u*fx+phase)*amp;",
        "      var y=H*0.5+Math.cos(u*fy+phase*0.7)*amp*0.85;",
        "      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);",
        "    }",
        "    ctx.strokeStyle=K&&K.pressed('jump')?'#7ee787':'#ffb15a'; ctx.lineWidth=2.5; ctx.stroke();",
        "  }",
        "  loop();",
        "})();",
        "<\/script></body></html>"
      ].join("\n")
    }
  ];

  /* Instant Offline / Fallback Vibe-Code Synthesizer & Mutator so Vibe Coding ALWAYS produces
   * a real playable controller-ready HTML5 game/animation even offline on file://! */
  function synthesizeVibeGameHtml(promptText, currentCode) {
    var p = String(promptText || "").toLowerCase();
    var accent = "#58d68d";
    if (p.indexOf("purple") >= 0 || p.indexOf("violet") >= 0) accent = "#d2a8ff";
    else if (p.indexOf("red") >= 0 || p.indexOf("crimson") >= 0) accent = "#ff7b72";
    else if (p.indexOf("gold") >= 0 || p.indexOf("amber") >= 0 || p.indexOf("orange") >= 0) accent = "#ffb15a";
    else if (p.indexOf("blue") >= 0 || p.indexOf("cyan") >= 0) accent = "#58a6ff";

    if (p.indexOf("snake") >= 0) {
      return [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Vibe Snake</title>",
        "<style>html,body{margin:0;height:100%;background:#080d14;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:" + accent + ";font-size:13px}</style></head><body>",
        "<div id='hud'>KAIZO VIBE SNAKE &middot; SCORE: <b id='sc'>0</b> &middot; D-Pad / Stick / Arrows</div><canvas id='cv'></canvas>",
        "<script>(function(){",
        "  var cv=document.getElementById('cv'),ctx=cv.getContext('2d'); function fit(){cv.width=window.innerWidth||640;cv.height=window.innerHeight||420;} fit(); window.addEventListener('resize',fit);",
        "  var gs=20, snake=[{x:8,y:8},{x:7,y:8},{x:6,y:8}], dir={x:1,y:0}, food={x:14,y:10}, score=0, tick=0;",
        "  function loop(){ requestAnimationFrame(loop); var K=window.KaizoInput; if(K){ var ax=K.axis('moveX'), ay=K.axis('moveY'); if((K.pressed('up')||ay<-0.5)&&dir.y===0) dir={x:0,y:-1}; else if((K.pressed('down')||ay>0.5)&&dir.y===0) dir={x:0,y:1}; else if((K.pressed('left')||ax<-0.5)&&dir.x===0) dir={x:-1,y:0}; else if((K.pressed('right')||ax>0.5)&&dir.x===0) dir={x:1,y:0}; }",
        "    if(++tick%6!==0) return; var cols=Math.max(12,Math.floor(cv.width/gs)), rows=Math.max(10,Math.floor(cv.height/gs));",
        "    var head={x:(snake[0].x+dir.x+cols)%cols, y:(snake[0].y+dir.y+rows)%rows};",
        "    for(var i=0;i<snake.length;i++){ if(snake[i].x===head.x&&snake[i].y===head.y){ snake=[{x:8,y:8},{x:7,y:8},{x:6,y:8}]; score=0; break; } }",
        "    snake.unshift(head); if(head.x===food.x&&head.y===food.y){ score+=10; food={x:Math.floor(Math.random()*cols),y:Math.floor(Math.random()*rows)}; } else snake.pop();",
        "    document.getElementById('sc').textContent=score; ctx.fillStyle='#080d14'; ctx.fillRect(0,0,cv.width,cv.height);",
        "    ctx.fillStyle='#ff7b72'; ctx.fillRect(food.x*gs+2,food.y*gs+2,gs-4,gs-4);",
        "    ctx.fillStyle='" + accent + "'; for(var s=0;s<snake.length;s++) ctx.fillRect(snake[s].x*gs+1,snake[s].y*gs+1,gs-2,gs-2);",
        "  } loop();",
        "})();<\/script></body></html>"
      ].join("\n");
    }

    if (p.indexOf("pong") >= 0 || p.indexOf("paddle") >= 0 || p.indexOf("brick") >= 0 || p.indexOf("breakout") >= 0) {
      return [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><title>Vibe Cyber Breaker</title>",
        "<style>html,body{margin:0;height:100%;background:#070b12;overflow:hidden;font-family:Consolas,monospace}canvas{display:block;width:100%;height:100%}#hud{position:fixed;left:12px;top:10px;color:" + accent + ";font-size:13px}</style></head><body>",
        "<div id='hud'>KAIZO CYBER BREAKER &middot; SCORE: <b id='sc'>0</b> &middot; Stick / Arrows to steer paddle</div><canvas id='cv'></canvas>",
        "<script>(function(){",
        "  var cv=document.getElementById('cv'),ctx=cv.getContext('2d'); function fit(){cv.width=window.innerWidth||640;cv.height=window.innerHeight||420;} fit(); window.addEventListener('resize',fit);",
        "  var pad={x:260,w:110,h:14}, ball={x:320,y:260,vx:4.2,vy:-4.4,r:8}, bricks=[], score=0;",
        "  function resetBricks(){ bricks=[]; for(var r=0;r<4;r++) for(var c=0;c<8;c++) bricks.push({r:r,c:c,alive:true}); } resetBricks();",
        "  function loop(){ requestAnimationFrame(loop); var W=cv.width, H=cv.height, K=window.KaizoInput;",
        "    pad.x=Math.max(10,Math.min(W-pad.w-10, pad.x+(K?K.axis('moveX'):0)*8));",
        "    ball.x+=ball.vx; ball.y+=ball.vy;",
        "    if(ball.x<ball.r||ball.x>W-ball.r) ball.vx*=-1; if(ball.y<ball.r) ball.vy*=-1;",
        "    if(ball.y>H-34-ball.r && ball.x>=pad.x && ball.x<=pad.x+pad.w && ball.vy>0){ ball.vy*=-1; ball.vx+=((ball.x-(pad.x+pad.w*0.5))/(pad.w*0.5))*2.2; }",
        "    if(ball.y>H+20){ ball.x=W*0.5; ball.y=H*0.6; ball.vy=-4.4; }",
        "    ctx.fillStyle='#070b12'; ctx.fillRect(0,0,W,H); var bw=(W-80)/8, aliveAny=false;",
        "    for(var i=0;i<bricks.length;i++){ var b=bricks[i]; if(!b.alive) continue; aliveAny=true; var bx=40+b.c*bw, by=44+b.r*24;",
        "      if(ball.x>bx&&ball.x<bx+bw-6&&ball.y>by&&ball.y<by+18){ b.alive=false; ball.vy*=-1; score+=20; document.getElementById('sc').textContent=score; }",
        "      else { ctx.fillStyle='hsl('+(150+b.r*35)+',75%,58%)'; ctx.fillRect(bx,by,bw-6,18); } }",
        "    if(!aliveAny) resetBricks();",
        "    ctx.fillStyle='" + accent + "'; ctx.fillRect(pad.x,H-34,pad.w,pad.h); ctx.fillStyle='#fff'; ctx.beginPath(); ctx.arc(ball.x,ball.y,ball.r,0,Math.PI*2); ctx.fill();",
        "  } loop();",
        "})();<\/script></body></html>"
      ].join("\n");
    }

    if (p.indexOf("3d") >= 0 || p.indexOf("tunnel") >= 0 || p.indexOf("cube") >= 0 || p.indexOf("vortex") >= 0 || p.indexOf("prism") >= 0) {
      return STARTER_PROJECTS[2].code.replace("#d2a8ff", accent);
    }
    if (p.indexOf("platform") >= 0 || p.indexOf("jump") >= 0 || p.indexOf("mario") >= 0) {
      return STARTER_PROJECTS[1].code.replace("#f2cc60", accent);
    }
    if (p.indexOf("wave") >= 0 || p.indexOf("music") >= 0 || p.indexOf("synth") >= 0 || p.indexOf("anim") >= 0) {
      return STARTER_PROJECTS[3].code.replace("#ffb15a", accent);
    }
    if (currentCode && (p.indexOf("color") >= 0 || p.indexOf("purple") >= 0 || p.indexOf("red") >= 0 || p.indexOf("gold") >= 0 || p.indexOf("blue") >= 0)) {
      return String(currentCode).replace(/#58d68d|#f2cc60|#ffb15a/g, accent);
    }
    return STARTER_PROJECTS[0].code.replace("#58d68d", accent);
  }

  function extractRunnableHtmlFromModelReply(replyText, fallbackPrompt, currentCode) {
    var txt = String(replyText || "");
    var mHtml = txt.match(/\x60\x60\x60(?:html)?\s*(<!DOCTYPE html[\s\S]*?<\/html>)\s*\x60\x60\x60/i) ||
                txt.match(/(<!DOCTYPE html[\s\S]*?<\/html>)/i) ||
                txt.match(/\x60\x60\x60(?:html)?\s*(<html[\s\S]*?<\/html>)\s*\x60\x60\x60/i);
    if (mHtml && mHtml[1]) return mHtml[1];
    var mJs = txt.match(/\x60\x60\x60(?:javascript|js)\s*([\s\S]*?)\x60\x60\x60/i);
    if (mJs && mJs[1] && mJs[1].length > 60) {
      return [
        "<!DOCTYPE html><html><head><meta charset='utf-8'></head>",
        "<body style='margin:0;background:#080c14;color:#e6edf3;overflow:hidden'><canvas id='cv' style='display:block;width:100vw;height:100vh'></canvas>",
        "<script>\n" + mJs[1] + "\n<\/script></body></html>"
      ].join("\n");
    }
    return synthesizeVibeGameHtml(fallbackPrompt, currentCode);
  }

  /* =========================================================================
     UNIVERSAL CONTROLLER MANAGER (USB / WebHID / WebSerial / BLE / Gamepad)
     ========================================================================= */
  function KaizoControllerManager(opts) {
    opts = opts || {};
    this.map = createDefaultControllerMap();
    this.loadSavedMap();
    this.state = {
      buttons: {},
      axes: { moveX: 0, moveY: 0, lookX: 0, lookY: 0, knob1: 0, knob2: 0 },
      devices: []
    };
    this._keysDown = {};
    this._serialRaw = { buttons: {}, axes: {}, connected: false, label: "" };
    this._hidRaw = { buttons: {}, axes: {}, connected: false, label: "" };
    this._bleRaw = { buttons: {}, axes: {}, connected: false, label: "" };
    this._learnTarget = null; /* { kind: 'button'|'axis', id: string, cb: fn } */
    this._subscribers = [];
    this._rafId = 0;
    this._serialPort = null;
  }

  KaizoControllerManager.prototype.loadSavedMap = function () {
    if (typeof localStorage === "undefined") return;
    try {
      var raw = localStorage.getItem(STORAGE_CTRL_MAP_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.buttons && parsed.axes) this.map = parsed;
      }
    } catch (_e) {}
  };

  KaizoControllerManager.prototype.saveMap = function () {
    if (typeof localStorage === "undefined") return;
    try { localStorage.setItem(STORAGE_CTRL_MAP_KEY, JSON.stringify(this.map)); } catch (_e) {}
  };

  KaizoControllerManager.prototype.resetMap = function () {
    this.map = createDefaultControllerMap();
    this.saveMap();
    return this.map;
  };

  KaizoControllerManager.prototype.armLearn = function (kind, id, cb) {
    this._learnTarget = { kind: kind, id: id, cb: cb || null };
  };

  KaizoControllerManager.prototype.cancelLearn = function () {
    this._learnTarget = null;
  };

  KaizoControllerManager.prototype.onState = function (fn) {
    if (typeof fn === "function") this._subscribers.push(fn);
  };

  KaizoControllerManager.prototype.bindBrowserEvents = function () {
    var self = this;
    if (typeof window === "undefined") return;
    window.addEventListener("keydown", function (e) {
      var ae = document.activeElement;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT")) {
        if (!self._learnTarget) return;
      }
      self._keysDown[e.code] = true;
      if (self._learnTarget && self._learnTarget.kind === "button") {
        var tid = self._learnTarget.id;
        var doneCb = self._learnTarget.cb;
        self.map.buttons[tid].key = e.code;
        self.saveMap();
        self._learnTarget = null;
        if (doneCb) doneCb({ source: "keyboard", code: e.code, action: tid });
        e.preventDefault();
      }
    });
    window.addEventListener("keyup", function (e) {
      self._keysDown[e.code] = false;
    });

    /* Hook EvelynOmniLink if loaded in the GUI */
    if (window.EvelynOmniLink && typeof window.EvelynOmniLink.onPacket === "function") {
      try {
        window.EvelynOmniLink.onPacket(function (pkt) {
          if (pkt && pkt.bytes) {
            var parsed = parseHidOrBlePacket(pkt.bytes);
            self._serialRaw.buttons = parsed.buttons;
            self._serialRaw.axes = parsed.axes;
            self._serialRaw.connected = true;
            self._serialRaw.label = "OmniLink Bridge";
          }
        });
      } catch (_eOmni) {}
    }

    function stepLoop() {
      self.pollTick();
      self._rafId = window.requestAnimationFrame(stepLoop);
    }
    this._rafId = window.requestAnimationFrame(stepLoop);
  };

  KaizoControllerManager.prototype.connectWebHid = function (cb) {
    var self = this;
    if (typeof navigator === "undefined" || !navigator.hid || !navigator.hid.requestDevice) {
      if (cb) cb(new Error("WebHID not supported in this browser (use Chromium/Edge or Gamepad/Serial)"));
      return;
    }
    navigator.hid.requestDevice({ filters: [] }).then(function (devices) {
      var dev = devices && devices[0];
      if (!dev) { if (cb) cb(new Error("No USB HID controller selected")); return; }
      return dev.open().then(function () {
        self._hidRaw.connected = true;
        self._hidRaw.label = dev.productName || "USB HID Controller";
        dev.addEventListener("inputreport", function (ev) {
          var u8 = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
          var p = parseHidOrBlePacket(u8);
          self._hidRaw.buttons = p.buttons;
          self._hidRaw.axes = p.axes;
          self._checkLearnFromRaw("hid", p);
        });
        if (cb) cb(null, { label: self._hidRaw.label });
      });
    })["catch"](function (err) { if (cb) cb(err); });
  };

  KaizoControllerManager.prototype.connectWebSerial = function (baudRate, cb) {
    var self = this;
    if (typeof navigator === "undefined" || !navigator.serial || !navigator.serial.requestPort) {
      if (cb) cb(new Error("WebSerial not supported in this browser"));
      return;
    }
    var baud = Number(baudRate) || 115200;
    navigator.serial.requestPort().then(function (port) {
      self._serialPort = port;
      return port.open({ baudRate: baud }).then(function () {
        self._serialRaw.connected = true;
        self._serialRaw.label = "USB/TTL Serial (" + baud + " baud)";
        var decoder = new TextDecoder();
        var buf = "";
        var reader = port.readable.getReader();
        function pump() {
          reader.read().then(function (res) {
            if (res.done) return;
            buf += decoder.decode(res.value, { stream: true });
            var lines = buf.split(/\r?\n/);
            buf = lines.pop() || "";
            for (var i = 0; i < lines.length; i++) {
              var p = parseSerialControllerLine(lines[i]);
              if (p.matched) {
                for (var bk in p.buttons) self._serialRaw.buttons[bk] = p.buttons[bk];
                for (var ak in p.axes) self._serialRaw.axes[ak] = p.axes[ak];
                self._checkLearnFromRaw("serial", p);
              }
            }
            pump();
          })["catch"](function () {});
        }
        pump();
        if (cb) cb(null, { label: self._serialRaw.label });
      });
    })["catch"](function (err) { if (cb) cb(err); });
  };

  KaizoControllerManager.prototype.connectWebBluetooth = function (cb) {
    var self = this;
    if (typeof navigator === "undefined" || !navigator.bluetooth || !navigator.bluetooth.requestDevice) {
      if (cb) cb(new Error("WebBluetooth not available (note: Bluetooth gamepads paired in OS work automatically via Gamepad API!)"));
      return;
    }
    navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ["00001812-0000-1000-8000-00805f9b34fb", "6e400001-b5a3-f393-e0a9-e50e24dcca9e", "0000ffe0-0000-1000-8000-00805f9b34fb"]
    }).then(function (device) {
      self._bleRaw.label = device.name || "BLE Controller";
      return device.gatt.connect().then(function (server) {
        self._bleRaw.connected = true;
        return server.getPrimaryServices().then(function (services) {
          if (!services || !services.length) return;
          return services[0].getCharacteristics().then(function (chars) {
            for (var c = 0; c < chars.length; c++) {
              if (chars[c].properties && chars[c].properties.notify) {
                chars[c].startNotifications().then((function (ch) {
                  return function () {
                    ch.addEventListener("characteristicvaluechanged", function (ev) {
                      var val = ev.target.value;
                      var u8 = new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
                      var asTxt = "";
                      for (var ti = 0; ti < u8.length; ti++) asTxt += String.fromCharCode(u8[ti]);
                      var lineP = parseSerialControllerLine(asTxt);
                      var p = lineP.matched ? lineP : parseHidOrBlePacket(u8);
                      for (var bk in p.buttons) self._bleRaw.buttons[bk] = p.buttons[bk];
                      for (var ak in p.axes) self._bleRaw.axes[ak] = p.axes[ak];
                      self._checkLearnFromRaw("ble", p);
                    });
                  };
                })(chars[c]))["catch"](function () {});
                break;
              }
            }
          });
        });
      }).then(function () {
        if (cb) cb(null, { label: self._bleRaw.label });
      });
    })["catch"](function (err) { if (cb) cb(err); });
  };

  KaizoControllerManager.prototype._checkLearnFromRaw = function (source, pkt) {
    if (!this._learnTarget) return;
    var lt = this._learnTarget;
    if (lt.kind === "button") {
      for (var bk in pkt.buttons) {
        if (pkt.buttons[bk]) {
          if (source === "serial") this.map.buttons[lt.id].serialBtn = parseInt(bk, 10);
          else if (source === "ble") this.map.buttons[lt.id].bleBit = parseInt(bk, 10);
          else if (source === "hid") {
            var bi = parseInt(bk, 10);
            this.map.buttons[lt.id].hidByte = bi < 8 ? 0 : 1;
            this.map.buttons[lt.id].hidMask = 1 << (bi % 8);
          }
          this.saveMap();
          this._learnTarget = null;
          if (lt.cb) lt.cb({ source: source, index: parseInt(bk, 10), action: lt.id });
          return;
        }
      }
    } else if (lt.kind === "axis") {
      for (var ak in pkt.axes) {
        if (Math.abs(pkt.axes[ak]) > 0.45) {
          var ai = parseInt(ak, 10);
          if (source === "serial") this.map.axes[lt.id].serialAxis = ai;
          else if (source === "ble") this.map.axes[lt.id].bleAxis = ai;
          else if (source === "hid") this.map.axes[lt.id].hidAxisByte = 2 + ai;
          this.saveMap();
          this._learnTarget = null;
          if (lt.cb) lt.cb({ source: source, index: ai, action: lt.id });
          return;
        }
      }
    }
  };

  KaizoControllerManager.prototype.pollTick = function () {
    var pads = (typeof navigator !== "undefined" && navigator.getGamepads) ? navigator.getGamepads() : [];
    var activePad = null;
    var devList = [];
    for (var pi = 0; pads && pi < pads.length; pi++) {
      if (pads[pi] && pads[pi].connected) {
        if (!activePad) activePad = pads[pi];
        devList.push("Gamepad: " + String(pads[pi].id || "Controller").slice(0, 28));
      }
    }
    if (this._hidRaw.connected) devList.push(this._hidRaw.label);
    if (this._serialRaw.connected) devList.push(this._serialRaw.label);
    if (this._bleRaw.connected) devList.push(this._bleRaw.label);
    this.state.devices = devList;

    /* Check interactive Learn/Map from Gamepad */
    if (this._learnTarget && activePad) {
      var lt = this._learnTarget;
      if (lt.kind === "button" && activePad.buttons) {
        for (var gbi = 0; gbi < activePad.buttons.length; gbi++) {
          var gb = activePad.buttons[gbi];
          if (gb && (gb.pressed || gb.value > 0.6)) {
            this.map.buttons[lt.id].gpBtn = gbi;
            this.saveMap();
            this._learnTarget = null;
            if (lt.cb) lt.cb({ source: "gamepad", index: gbi, action: lt.id });
            break;
          }
        }
      } else if (lt.kind === "axis" && activePad.axes) {
        for (var gai = 0; gai < activePad.axes.length; gai++) {
          if (Math.abs(activePad.axes[gai]) > 0.55) {
            this.map.axes[lt.id].gpAxis = gai;
            this.saveMap();
            this._learnTarget = null;
            if (lt.cb) lt.cb({ source: "gamepad_axis", index: gai, action: lt.id });
            break;
          }
        }
      }
    }

    for (var i = 0; i < VIRTUAL_BUTTONS.length; i++) {
      var id = VIRTUAL_BUTTONS[i].id;
      var bm = this.map.buttons[id] || {};
      var on = false;
      if (bm.key && this._keysDown[bm.key]) on = true;
      if (!on && activePad && activePad.buttons && bm.gpBtn != null && activePad.buttons[bm.gpBtn]) {
        var btnObj = activePad.buttons[bm.gpBtn];
        if (btnObj.pressed || btnObj.value > 0.5) on = true;
      }
      if (!on && bm.serialBtn != null && this._serialRaw.buttons[bm.serialBtn]) on = true;
      if (!on && bm.bleBit != null && this._bleRaw.buttons[bm.bleBit]) on = true;
      if (!on && this._hidRaw.connected && bm.hidByte != null) {
        var flatBit = bm.hidByte * 8 + Math.round(Math.log(bm.hidMask || 1) / Math.LN2);
        if (this._hidRaw.buttons[flatBit]) on = true;
      }
      this.state.buttons[id] = on;
    }

    for (var j = 0; j < VIRTUAL_AXES.length; j++) {
      var aid = VIRTUAL_AXES[j].id;
      var am = this.map.axes[aid] || {};
      var dz = Number(am.deadzone) || 0.12;
      var val = 0;
      if (activePad && activePad.axes && am.gpAxis != null && activePad.axes[am.gpAxis] !== undefined) {
        var gv = Number(activePad.axes[am.gpAxis]) || 0;
        if (Math.abs(gv) >= dz) val = gv;
      }
      if (val === 0 && am.serialAxis != null && this._serialRaw.axes[am.serialAxis] !== undefined) {
        var sv = Number(this._serialRaw.axes[am.serialAxis]) || 0;
        if (Math.abs(sv) >= dz) val = sv;
      }
      if (val === 0 && am.bleAxis != null && this._bleRaw.axes[am.bleAxis] !== undefined) {
        var bv = Number(this._bleRaw.axes[am.bleAxis]) || 0;
        if (Math.abs(bv) >= dz) val = bv;
      }
      if (val === 0 && am.hidAxisByte != null && this._hidRaw.axes[am.hidAxisByte - 2] !== undefined) {
        var hv = Number(this._hidRaw.axes[am.hidAxisByte - 2]) || 0;
        if (Math.abs(hv) >= dz) val = hv;
      }
      if (val === 0 && aid === "moveX") val = (this.state.buttons.right ? 1 : 0) - (this.state.buttons.left ? 1 : 0);
      if (val === 0 && aid === "moveY") val = (this.state.buttons.down ? 1 : 0) - (this.state.buttons.up ? 1 : 0);
      if (am.invert) val = -val;
      this.state.axes[aid] = Number(val.toFixed(3));
    }

    for (var si = 0; si < this._subscribers.length; si++) {
      try { this._subscribers[si](this.state); } catch (_eSub) {}
    }
    return this.state;
  };

  /* =========================================================================
     MOVABLE & RESIZABLE FLOATING WINDOW HELPER
     ========================================================================= */
  var topZIndex = 4200;

  function makeMovableResizableWindow(winEl, headerEl, resizeGripEl, storageKey, defaultGeom) {
    var geom = {
      left: defaultGeom.left || 90,
      top: defaultGeom.top || 72,
      width: defaultGeom.width || 860,
      height: defaultGeom.height || 580,
      maximized: false
    };
    var prevGeom = null;

    try {
      var saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (saved && saved.width >= 340 && saved.height >= 260) {
        geom.left = saved.left;
        geom.top = saved.top;
        geom.width = saved.width;
        geom.height = saved.height;
      }
    } catch (_eG) {}

    function clampAndApply(save) {
      var vw = window.innerWidth || 1280;
      var vh = window.innerHeight || 800;
      if (geom.maximized) {
        winEl.style.left = "10px";
        winEl.style.top = "48px";
        winEl.style.width = Math.max(360, vw - 20) + "px";
        winEl.style.height = Math.max(280, vh - 58) + "px";
        return;
      }
      geom.width = Math.max(380, Math.min(vw - 16, Math.round(geom.width)));
      geom.height = Math.max(280, Math.min(vh - 24, Math.round(geom.height)));
      geom.left = Math.max(4, Math.min(vw - 120, Math.round(geom.left)));
      geom.top = Math.max(4, Math.min(vh - 54, Math.round(geom.top)));
      winEl.style.left = geom.left + "px";
      winEl.style.top = geom.top + "px";
      winEl.style.width = geom.width + "px";
      winEl.style.height = geom.height + "px";
      if (save) {
        try { localStorage.setItem(storageKey, JSON.stringify(geom)); } catch (_eS) {}
      }
    }

    function bringToFront() {
      topZIndex += 1;
      winEl.style.zIndex = String(topZIndex);
    }

    winEl.addEventListener("mousedown", bringToFront);

    var dragState = null;
    headerEl.addEventListener("mousedown", function (e) {
      var tg = e.target;
      if (tg && (tg.tagName === "BUTTON" || tg.tagName === "SELECT" || tg.tagName === "INPUT")) return;
      if (geom.maximized) return;
      bringToFront();
      dragState = { mode: "move", sx: e.clientX, sy: e.clientY, l0: geom.left, t0: geom.top };
      winEl.classList.add("kz-dragging");
      e.preventDefault();
    });

    resizeGripEl.addEventListener("mousedown", function (e) {
      if (geom.maximized) return;
      bringToFront();
      dragState = { mode: "resize", sx: e.clientX, sy: e.clientY, w0: geom.width, h0: geom.height };
      winEl.classList.add("kz-dragging");
      e.preventDefault();
      e.stopPropagation();
    });

    window.addEventListener("mousemove", function (e) {
      if (!dragState) return;
      if (dragState.mode === "move") {
        geom.left = dragState.l0 + (e.clientX - dragState.sx);
        geom.top = dragState.t0 + (e.clientY - dragState.sy);
      } else if (dragState.mode === "resize") {
        geom.width = dragState.w0 + (e.clientX - dragState.sx);
        geom.height = dragState.h0 + (e.clientY - dragState.sy);
      }
      clampAndApply(false);
    });

    window.addEventListener("mouseup", function () {
      if (!dragState) return;
      dragState = null;
      winEl.classList.remove("kz-dragging");
      clampAndApply(true);
    });

    window.addEventListener("resize", function () { clampAndApply(false); });
    clampAndApply(false);

    return {
      bringToFront: bringToFront,
      toggleMaximize: function () {
        if (!geom.maximized) {
          prevGeom = { left: geom.left, top: geom.top, width: geom.width, height: geom.height };
          geom.maximized = true;
        } else {
          geom.maximized = false;
          if (prevGeom) {
            geom.left = prevGeom.left; geom.top = prevGeom.top;
            geom.width = prevGeom.width; geom.height = prevGeom.height;
          }
        }
        clampAndApply(true);
      },
      resetGeometry: function () {
        geom.maximized = false;
        geom.left = defaultGeom.left || 90;
        geom.top = defaultGeom.top || 72;
        geom.width = defaultGeom.width || 860;
        geom.height = defaultGeom.height || 580;
        clampAndApply(true);
      }
    };
  }

  /* =========================================================================
     MOUNT FULL KAIZO .JS STUDIO + DRITCH TRACKER IN ANY EVELYN GUI PAGE
     ========================================================================= */
  function mountKaizoStudioAndDritchGui(opts) {
    if (typeof document === "undefined") return null;
    opts = opts || {};
    var getBridgeBase = opts.getBridgeBase || function () {
      return (window.location && /^https?:/i.test(window.location.protocol)) ? window.location.origin : "http://127.0.0.1:8787";
    };
    var dritchUrl = opts.dritchTrackerUrl || "dritch_tracker.html";

    /* 1. Inject Studio + Dritch Tracker CSS */
    var style = document.createElement("style");
    style.id = "kaizoJsStudioStyles";
    style.textContent = [
      ".kz-top-menu-wrap{position:relative;display:inline-flex;align-items:center;gap:6px}",
      ".kz-btn-studio{background:#182438;border:1px solid #58a6ff;color:#9ecbff;font-weight:bold;padding:4px 10px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:11.5px}",
      ".kz-btn-studio:hover,.kz-btn-studio.active{background:#1f3a5f;color:#fff}",
      ".kz-btn-dritch{background:#2d1f14;border:1px solid #ffb15a;color:#ffd580;font-weight:bold;padding:4px 11px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:11.5px}",
      ".kz-btn-dritch:hover,.kz-btn-dritch.active{background:#4d3219;color:#fff;box-shadow:0 0 0 1px #ffb15a}",
      ".kz-dropdown{display:none;position:absolute;top:100%;left:0;margin-top:4px;min-width:240px;background:#101722;border:1px solid #38506b;border-radius:5px;box-shadow:0 10px 28px rgba(0,0,0,0.65);z-index:5500;padding:4px}",
      ".kz-dropdown.open{display:block}",
      ".kz-dropdown button{display:block;width:100%;text-align:left;background:transparent;border:0;color:#e6edf3;padding:6px 10px;font-family:inherit;font-size:12px;border-radius:3px;cursor:pointer}",
      ".kz-dropdown button:hover{background:#1c2b3d;color:#7ee787}",
      ".kz-dropdown hr{border:0;border-top:1px solid #243242;margin:4px 0}",
      ".kz-float-win{display:none;position:fixed;background:#0d131c;border:1px solid #3c526e;border-radius:7px;box-shadow:0 18px 48px rgba(0,0,0,0.75);flex-direction:column;overflow:hidden;z-index:4200;font-family:Consolas,'JetBrains Mono',monospace;color:#e6edf3}",
      ".kz-float-win.open{display:flex}",
      ".kz-float-win.kz-dragging iframe{pointer-events:none !important}",
      ".kz-win-titlebar{display:flex;align-items:center;justify-content:space-between;background:linear-gradient(90deg,#142030,#18283c);border-bottom:1px solid #2d3f56;padding:6px 10px;cursor:move;user-select:none;-webkit-user-select:none;gap:8px}",
      ".kz-win-title{font-weight:bold;font-size:12.5px;color:#7ee787;display:flex;align-items:center;gap:8px}",
      ".kz-win-btns{display:flex;align-items:center;gap:5px}",
      ".kz-win-btn{background:#1b2636;border:1px solid #364960;color:#e6edf3;border-radius:4px;padding:2px 8px;font-size:12px;cursor:pointer;font-family:inherit}",
      ".kz-win-btn:hover{background:#28384f;border-color:#79c0ff}",
      ".kz-win-close{background:#3a1b1f;border-color:#8b343c;color:#ffa198;font-weight:bold}",
      ".kz-win-close:hover{background:#da3633;border-color:#ff7b72;color:#fff}",
      ".kz-menubar{display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:5px 8px;background:#111924;border-bottom:1px solid #243243;font-size:11.5px}",
      ".kz-mbtn{background:#172231;border:1px solid #2f4056;color:#d6e3f3;padding:3px 8px;border-radius:3px;cursor:pointer;font-family:inherit;font-size:11.5px}",
      ".kz-mbtn:hover,.kz-mbtn.on{background:#213349;border-color:#58d68d;color:#fff}",
      ".kz-urlbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 8px;background:#0b1018;border-bottom:1px solid #202d3d;font-size:11.5px}",
      ".kz-urlbar select,.kz-urlbar input{background:#131c28;border:1px solid #314359;color:#e6edf3;padding:3px 7px;border-radius:3px;font-family:inherit;font-size:11.5px}",
      ".kz-body-split{flex:1;display:flex;min-height:0;position:relative;background:#070a10}",
      ".kz-stage-wrap{flex:1;display:flex;align-items:center;justify-content:center;min-width:0;min-height:0;position:relative;background:#05080d}",
      ".kz-game-frame{width:100%;height:100%;border:0;background:#070b12;display:block}",
      ".kz-game-frame.aspect-16x9{width:min(100%,calc(100vh * 16 / 9));aspect-ratio:16/9;max-height:100%;border:1px solid #29384b}",
      ".kz-game-frame.aspect-9x16{height:100%;width:auto;aspect-ratio:9/16;max-width:100%;border:1px solid #29384b}",
      ".kz-side-drawer{width:360px;max-width:52%;background:#0f1621;border-left:1px solid #273649;display:none;flex-direction:column;min-height:0}",
      ".kz-side-drawer.open{display:flex}",
      ".kz-code-area{flex:1;width:100%;background:#090d14;color:#ffd580;border:0;padding:8px;font-family:Consolas,monospace;font-size:11.5px;line-height:1.38;resize:none;outline:none}",
      ".kz-drawer-pad{padding:8px 10px;overflow-y:auto;flex:1;font-size:11.5px}",
      ".kz-vibebar{display:flex;align-items:center;gap:6px;padding:7px 8px;background:#111925;border-top:1px solid #263649}",
      ".kz-vibe-input{flex:1;background:#090e15;border:1px solid #334861;color:#ffd580;padding:6px 9px;border-radius:4px;font-family:inherit;font-size:12px}",
      ".kz-vibe-go{background:#185a3b;border:1px solid #58d68d;color:#fff;font-weight:bold;padding:6px 12px;border-radius:4px;cursor:pointer;font-family:inherit;font-size:12px}",
      ".kz-vibe-go:hover{background:#21764e}",
      ".kz-resize-grip{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;z-index:20;background:linear-gradient(135deg,transparent 50%,#4f6b8a 50%,transparent 65%,#79c0ff 65%)}",
      ".kz-ctrl-row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0;border-bottom:1px dashed #1f2c3b}",
      ".kz-led{display:inline-block;width:8px;height:8px;border-radius:50%;background:#394656;margin-right:4px}",
      ".kz-led.on{background:#58d68d;box-shadow:0 0 6px #58d68d}"
    ].join("\n");
    document.head.appendChild(style);

    /* 2. Add Top-Bar "Studio v" Menu + Direct "Kaizo .js Studio" + "Dritch Tracker" Buttons */
    var hostBar = opts.topBarContainer ||
                  document.querySelector(".bridge-controls") ||
                  document.querySelector(".tabs") ||
                  document.getElementById("bar") ||
                  document.body;

    var topWrap = document.createElement("span");
    topWrap.className = "kz-top-menu-wrap";
    topWrap.innerHTML = [
      "<button id='btnStudioMenuTrigger' type='button' class='kz-btn-studio' title='Summon or hide Kaizo .js Studio, Controller Mapper, and Dritch Tracker'>Studio &#9662;</button>",
      "<button id='btnQuickKaizoStudio' type='button' class='kz-btn-studio' title='Open or hide resizable Kaizo .js Studio window'>&#127918; Kaizo .js Studio</button>",
      "<button id='btnTopDritchTracker' type='button' class='kz-btn-dritch' title='Open Dritch Tracker (8-Track Sovereign Synth &amp; Sampler)'>&#9835; Dritch Tracker</button>",
      "<div id='kzTopStudioDropdown' class='kz-dropdown' role='menu'>",
      "  <button type='button' data-cmd='toggle_kaizo'>&#127918; Summon / Hide Kaizo .js Studio</button>",
      "  <button type='button' data-cmd='new_kaizo'>&#10024; New Vibe Game in Kaizo .js Studio</button>",
      "  <button type='button' data-cmd='open_controllers'>&#128268; Map USB / Serial / Bluetooth Controllers</button>",
      "  <hr>",
      "  <button type='button' data-cmd='toggle_dritch'>&#9835; Summon / Hide Dritch Tracker</button>",
      "  <button type='button' data-cmd='popout_dritch'>&#8599; Open Dritch Tracker in Full Tab</button>",
      "</div>"
    ].join("");
    if (hostBar.firstChild) hostBar.insertBefore(topWrap, hostBar.firstChild);
    else hostBar.appendChild(topWrap);

    /* 3. Build Movable & Resizable "Kaizo .js Studio" Window */
    var kzWin = document.createElement("div");
    kzWin.id = "kaizoJsStudioWin";
    kzWin.className = "kz-float-win";
    kzWin.setAttribute("role", "dialog");
    kzWin.setAttribute("aria-label", "Kaizo .js Studio");
    kzWin.innerHTML = [
      "<div id='kzTitleBar' class='kz-win-titlebar'>",
      "  <div class='kz-win-title'><span>&#127918; KAIZO .JS STUDIO</span><span id='kzProjectBadge' style='font-size:11px;color:#9ecbff;font-weight:normal'>Neo Kaizostria Starfighter</span></div>",
      "  <div class='kz-win-btns'>",
      "    <button type='button' id='kzBtnMax' class='kz-win-btn' title='Maximize or restore window'>&#9633;</button>",
      "    <button type='button' id='kzBtnCloseX' class='kz-win-btn kz-win-close' title='Close / Hide Kaizo .js Studio'>&#10005;</button>",
      "  </div>",
      "</div>",
      "<div class='kz-menubar'>",
      "  <div style='position:relative'>",
      "    <button type='button' id='kzFileMenuBtn' class='kz-mbtn'>File &#9662;</button>",
      "    <div id='kzFileDropdown' class='kz-dropdown'>",
      "      <button type='button' data-fcmd='new'>New Blank / Template Game</button>",
      "      <button type='button' data-fcmd='load'>Load Saved Project...</button>",
      "      <button type='button' data-fcmd='save'>Save (Ctrl+S)</button>",
      "      <button type='button' data-fcmd='save_as'>Save As...</button>",
      "      <hr>",
      "      <button type='button' data-fcmd='import_file'>Import Local .html / .js File...</button>",
      "      <button type='button' data-fcmd='export_html'>Export Standalone .html...</button>",
      "    </div>",
      "  </div>",
      "  <button type='button' id='kzBtnSave' class='kz-mbtn' title='Save current game/animation'>Save</button>",
      "  <button type='button' id='kzBtnLoad' class='kz-mbtn' title='Load saved project or cartridge'>Load</button>",
      "  <button type='button' id='kzBtnSaveAs' class='kz-mbtn' title='Save copy under a new title'>Save As</button>",
      "  <button type='button' id='kzBtnToggleCode' class='kz-mbtn' title='Show or hide live JS/HTML source editor'>&lt;/&gt; Code</button>",
      "  <button type='button' id='kzBtnToggleCtrl' class='kz-mbtn' title='Connect &amp; map USB, Serial, Bluetooth, and Gamepad controllers'>&#127918; Controllers</button>",
      "  <button type='button' id='kzBtnToggleSettings' class='kz-mbtn' title='Studio display, model, &amp; orientation settings'>&#9881; Settings</button>",
      "  <button type='button' id='kzBtnOpenDritchFromStudio' class='kz-mbtn' style='border-color:#ffb15a;color:#ffd580' title='Open Dritch Tracker'>&#9835; Dritch Tracker</button>",
      "  <input type='file' id='kzHiddenFileInput' accept='.html,.htm,.js,.json' style='display:none'>",
      "  <span id='kzStatusMsg' style='margin-left:auto;color:#7ee787;font-size:11px'>Ready</span>",
      "</div>",
      "<div class='kz-urlbar'>",
      "  <span style='color:#8b949e'>Game / Scene:</span>",
      "  <select id='kzGameSelector' style='min-width:210px'></select>",
      "  <button type='button' id='kzBtnRun' class='kz-mbtn' style='border-color:#3fb950;color:#7ee787'>&#9654; Run / Reload</button>",
      "  <button type='button' id='kzBtnStop' class='kz-mbtn'>&#9632; Stop</button>",
      "  <label style='color:#8b949e;margin-left:4px'>Screen:</label>",
      "  <select id='kzAspectSelect' title='Preview frame aspect ratio (zero letterbox bars)'>",
      "    <option value='free'>Free Fill</option>",
      "    <option value='16x9'>16:9 Horizontal</option>",
      "    <option value='9x16'>9:16 Vertical</option>",
      "  </select>",
      "  <span style='margin-left:auto;display:inline-flex;align-items:center;font-size:11px;color:#9ecbff' id='kzCtrlBadge'><span id='kzCtrlLed' class='kz-led'></span>Keyboard + Pad Ready</span>",
      "</div>",
      "<div class='kz-body-split'>",
      "  <div class='kz-stage-wrap'>",
      "    <iframe id='kzPreviewFrame' class='kz-game-frame' sandbox='allow-scripts allow-same-origin allow-pointer-lock allow-modals'></iframe>",
      "  </div>",
      "  <div id='kzCodeDrawer' class='kz-side-drawer'>",
      "    <div style='padding:5px 8px;background:#141e2b;border-bottom:1px solid #263649;display:flex;justify-content:space-between;align-items:center'>",
      "      <b style='color:#9ecbff'>Live Game / Animation HTML+JS</b>",
      "      <button type='button' id='kzBtnApplyCode' class='kz-mbtn' style='border-color:#3fb950;color:#7ee787'>Apply (Ctrl+Enter)</button>",
      "    </div>",
      "    <textarea id='kzCodeEditor' class='kz-code-area' spellcheck='false'></textarea>",
      "  </div>",
      "  <div id='kzCtrlDrawer' class='kz-side-drawer'>",
      "    <div style='padding:6px 8px;background:#141e2b;border-bottom:1px solid #263649;display:flex;justify-content:space-between;align-items:center'>",
      "      <b style='color:#7ee787'>USB / Serial / BLE / Gamepad Mapper</b>",
      "      <button type='button' id='kzBtnResetCtrlMap' class='kz-mbtn'>Reset</button>",
      "    </div>",
      "    <div class='kz-drawer-pad'>",
      "      <div style='display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px'>",
      "        <button type='button' id='kzBtnConnHid' class='kz-mbtn'>+ USB HID</button>",
      "        <button type='button' id='kzBtnConnSerial' class='kz-mbtn'>+ USB Serial</button>",
      "        <button type='button' id='kzBtnConnBle' class='kz-mbtn'>+ Bluetooth LE</button>",
      "      </div>",
      "      <div id='kzConnStatus' style='color:#9ecbff;margin-bottom:8px;font-size:11px'>OS USB/Bluetooth Gamepads auto-detect on button press. Click <b>Map</b> then press any button, stick, knob, or key.</div>",
      "      <div id='kzCtrlMapRows'></div>",
      "    </div>",
      "  </div>",
      "  <div id='kzSettingsDrawer' class='kz-side-drawer'>",
      "    <div style='padding:6px 8px;background:#141e2b;border-bottom:1px solid #263649'><b style='color:#9ecbff'>Kaizo .js Studio Settings</b></div>",
      "    <div class='kz-drawer-pad' style='display:flex;flex-direction:column;gap:8px'>",
      "      <label><input type='checkbox' id='kzChkUseLiveModel' checked> Route Vibe Prompts through Live Kaizo ROY3 Bridge when online (instant synth fallback offline)</label>",
      "      <label><input type='checkbox' id='kzChkAutoRun' checked> Auto-run preview on Vibe Code &amp; Load</label>",
      "      <label>Serial Baud Rate: <select id='kzSerialBaud' style='background:#131c28;color:#e6edf3;border:1px solid #314359'><option value='115200' selected>115200</option><option value='57600'>57600</option><option value='9600'>9600</option></select></label>",
      "      <div><button type='button' id='kzBtnResetWinGeom' class='kz-mbtn'>Reset Studio Window Size &amp; Position</button></div>",
      "      <div id='kzSavedProjectsListBox' style='margin-top:6px;border-top:1px solid #243242;padding-top:8px'></div>",
      "    </div>",
      "  </div>",
      "</div>",
      "<div class='kz-vibebar'>",
      "  <input type='text' id='kzVibeInput' class='kz-vibe-input' placeholder=\"Vibe code game/anim OR prefix 'dritch:' to program Dritch Tracker (e.g. 'dritch: Taiyo on track 1, play')...\">",
      "  <button type='button' id='kzBtnVibeSend' class='kz-vibe-go'>Vibe Code &#10024;</button>",
      "  <button type='button' id='kzBtnSendDritch' class='kz-mbtn' style='border-color:#ffb15a;color:#ffd580;padding:6px 9px' title='Ask Kaizo to program or trigger Dritch Tracker with this prompt'>&#9835; To Dritch</button>",
      "</div>",
      "<div id='kzResizeGrip' class='kz-resize-grip' title='Drag to resize Kaizo .js Studio'></div>"
    ].join("\n");
    document.body.appendChild(kzWin);

    /* 4. Build Movable & Resizable "Dritch Tracker" Window */
    var dtWin = document.createElement("div");
    dtWin.id = "dritchTrackerWin";
    dtWin.className = "kz-float-win";
    dtWin.setAttribute("role", "dialog");
    dtWin.setAttribute("aria-label", "Dritch Tracker");
    dtWin.innerHTML = [
      "<div id='dtTitleBar' class='kz-win-titlebar' style='background:linear-gradient(90deg,#2b1d14,#3b2618);border-bottom-color:#6a4c35'>",
      "  <div class='kz-win-title' style='color:#ffb15a'><span>&#9835; DRITCH TRACKER</span><span style='font-size:11px;color:#f3d7c0;font-weight:normal'>8-Track Sovereign Synth, Sampler &amp; DritchLyssa Pad</span></div>",
      "  <div class='kz-win-btns'>",
      "    <button type='button' id='dtBtnPopout' class='kz-win-btn' title='Open Dritch Tracker in separate browser tab'>&#8599; Tab</button>",
      "    <button type='button' id='dtBtnMax' class='kz-win-btn' title='Maximize or restore Dritch Tracker'>&#9633;</button>",
      "    <button type='button' id='dtBtnCloseX' class='kz-win-btn kz-win-close' title='Close / Hide Dritch Tracker'>&#10005;</button>",
      "  </div>",
      "</div>",
      "<div style='flex:1;min-height:0;background:#11161f;position:relative'>",
      "  <iframe id='dtTrackerFrame' class='kz-game-frame' style='width:100%;height:100%;border:0'></iframe>",
      "</div>",
      "<div id='dtResizeGrip' class='kz-resize-grip' title='Drag to resize Dritch Tracker'></div>"
    ].join("\n");
    document.body.appendChild(dtWin);

    var kzWinCtrl = makeMovableResizableWindow(
      kzWin,
      document.getElementById("kzTitleBar"),
      document.getElementById("kzResizeGrip"),
      STORAGE_WIN_KAIZO_KEY,
      { left: 110, top: 68, width: 920, height: 610 }
    );
    var dtWinCtrl = makeMovableResizableWindow(
      dtWin,
      document.getElementById("dtTitleBar"),
      document.getElementById("dtResizeGrip"),
      STORAGE_WIN_DRITCH_KEY,
      { left: 150, top: 76, width: 980, height: 640 }
    );

    /* 5. Project Library State (Built-in + localStorage + HTTP Disk Bridge) */
    var projects = {};
    for (var sp = 0; sp < STARTER_PROJECTS.length; sp++) {
      var stProj = STARTER_PROJECTS[sp];
      projects[stProj.id] = { id: stProj.id, title: stProj.title, code: stProj.code, builtin: true };
    }
    try {
      var userSaved = JSON.parse(localStorage.getItem(STORAGE_PROJECTS_KEY) || "{}");
      for (var uk in userSaved) {
        if (userSaved[uk] && userSaved[uk].code) projects[uk] = userSaved[uk];
      }
    } catch (_eLoadP) {}

    var currentId = STARTER_PROJECTS[0].id;
    try {
      var lastId = localStorage.getItem(STORAGE_ACTIVE_KEY);
      if (lastId && projects[lastId]) currentId = lastId;
    } catch (_eAct) {}

    function persistLocalProjects() {
      var customOnly = {};
      for (var k in projects) {
        if (!projects[k].builtin || projects[k].modified) customOnly[k] = projects[k];
      }
      try {
        localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(customOnly));
        localStorage.setItem(STORAGE_ACTIVE_KEY, currentId);
      } catch (_ePers) {}
    }

    function setStatus(msg) {
      var el = document.getElementById("kzStatusMsg");
      if (el) el.textContent = msg;
    }

    function refreshSelector() {
      var sel = document.getElementById("kzGameSelector");
      sel.innerHTML = "";
      for (var pid in projects) {
        var o = document.createElement("option");
        o.value = pid;
        o.textContent = projects[pid].title + (projects[pid].builtin && !projects[pid].modified ? " [Starter]" : "");
        if (pid === currentId) o.selected = true;
        sel.appendChild(o);
      }
      var cur = projects[currentId];
      if (cur) document.getElementById("kzProjectBadge").textContent = cur.title;
    }

    function runPreview(codeOverride) {
      var cur = projects[currentId];
      var rawHtml = codeOverride != null ? codeOverride : (cur ? cur.code : "");
      document.getElementById("kzCodeEditor").value = rawHtml;
      var withBridge = injectControllerBridgeIntoHtml(rawHtml);
      var frame = document.getElementById("kzPreviewFrame");
      frame.srcdoc = withBridge;
      setStatus("Running: " + (cur ? cur.title : currentId));
    }

    function stopPreview() {
      var frame = document.getElementById("kzPreviewFrame");
      frame.srcdoc = "<!DOCTYPE html><html><body style='margin:0;background:#070a10;color:#8b949e;display:flex;align-items:center;justify-content:center;height:100vh;font-family:Consolas,monospace'>Stopped. Click &#9654; Run / Reload to start.</body></html>";
      setStatus("Stopped");
    }

    function selectProject(id) {
      if (!projects[id]) return;
      currentId = id;
      refreshSelector();
      persistLocalProjects();
      if (document.getElementById("kzChkAutoRun").checked) runPreview();
      else document.getElementById("kzCodeEditor").value = projects[currentId].code;
    }

    function slugify(s) {
      return String(s || "game").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || ("game_" + Date.now());
    }

    function saveCurrentProject(asNewName) {
      var codeNow = document.getElementById("kzCodeEditor").value || (projects[currentId] && projects[currentId].code) || "";
      var cur = projects[currentId] || { id: currentId, title: "Untitled Game" };
      var title = cur.title;
      var id = currentId;
      if (asNewName) {
        var asked = window.prompt("Save As project title:", cur.title + " Copy");
        if (!asked) return;
        title = asked.replace(/^\s+|\s+$/g, "") || "Custom Vibe Game";
        id = slugify(title);
      }
      projects[id] = { id: id, title: title, code: codeNow, builtin: false, modified: true, updatedAt: Date.now() };
      currentId = id;
      persistLocalProjects();
      refreshSelector();
      setStatus("Saved '" + title + "' locally");

      /* Also persist to disk via GUI server bridge when available */
      var xhr = new XMLHttpRequest();
      xhr.open("POST", getBridgeBase() + "/api/kaizo-studio/save", true);
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
          setStatus("Saved '" + title + "' to disk & Studio");
        }
      };
      try { xhr.send(JSON.stringify({ id: id, title: title, code: codeNow })); } catch (_eSv) {}
    }

    function loadProjectsFromServer(showDrawer) {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", getBridgeBase() + "/api/kaizo-studio/list", true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4 && xhr.status >= 200 && xhr.status < 300) {
          try {
            var d = JSON.parse(xhr.responseText);
            if (d && Array.isArray(d.projects)) {
              for (var i = 0; i < d.projects.length; i++) {
                var p = d.projects[i];
                if (p && p.id && p.code) projects[p.id] = p;
              }
              refreshSelector();
            }
          } catch (_eL) {}
        }
        if (showDrawer) renderLoadListInSettings();
      };
      try { xhr.send(); } catch (_eS) { if (showDrawer) renderLoadListInSettings(); }
    }

    function renderLoadListInSettings() {
      openSideDrawer("kzSettingsDrawer");
      var box = document.getElementById("kzSavedProjectsListBox");
      box.innerHTML = "<b style='color:#7ee787'>Saved &amp; Starter Cartridges (Click to Load):</b>";
      for (var pid in projects) {
        (function (p) {
          var row = document.createElement("div");
          row.className = "kz-ctrl-row";
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "kz-mbtn";
          btn.style.flex = "1";
          btn.style.textAlign = "left";
          btn.textContent = p.title;
          btn.onclick = function () { selectProject(p.id); };
          row.appendChild(btn);
          box.appendChild(row);
        })(projects[pid]);
      }
    }

    function exportStandaloneHtml() {
      var cur = projects[currentId] || { title: "kaizo_game", code: "" };
      var fullHtml = injectControllerBridgeIntoHtml(document.getElementById("kzCodeEditor").value || cur.code);
      var blob = new Blob([fullHtml], { type: "text/html;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = slugify(cur.title) + ".html";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setStatus("Exported " + a.download);
    }

    /* 6. Side Drawers & Controller Mapper UI */
    var ctrlMgr = new KaizoControllerManager();
    ctrlMgr.bindBrowserEvents();

    function openSideDrawer(drawerId) {
      var ids = ["kzCodeDrawer", "kzCtrlDrawer", "kzSettingsDrawer"];
      for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (ids[i] === drawerId) el.classList.toggle("open");
        else el.classList.remove("open");
      }
    }

    function renderControllerMapperRows() {
      var host = document.getElementById("kzCtrlMapRows");
      if (!host) return;
      host.innerHTML = "";
      for (var i = 0; i < VIRTUAL_BUTTONS.length; i++) {
        (function (vb) {
          var bm = ctrlMgr.map.buttons[vb.id] || {};
          var row = document.createElement("div");
          row.className = "kz-ctrl-row";
          var lbl = document.createElement("span");
          lbl.innerHTML = "<span id='kzLed_" + vb.id + "' class='kz-led'></span><b>" + vb.label + "</b> <span style='color:#8b949e'>(" + (bm.key || "-") + " / GP" + bm.gpBtn + ")</span>";
          var mapBtn = document.createElement("button");
          mapBtn.type = "button";
          mapBtn.className = "kz-mbtn";
          mapBtn.textContent = "Map";
          mapBtn.onclick = function () {
            mapBtn.textContent = "Press...";
            mapBtn.classList.add("on");
            ctrlMgr.armLearn("button", vb.id, function (res) {
              document.getElementById("kzConnStatus").textContent = "Mapped " + vb.label + " -> " + res.source + " (" + (res.code !== undefined ? res.code : res.index) + ")";
              renderControllerMapperRows();
            });
          };
          row.appendChild(lbl);
          row.appendChild(mapBtn);
          host.appendChild(row);
        })(VIRTUAL_BUTTONS[i]);
      }
      for (var j = 0; j < VIRTUAL_AXES.length; j++) {
        (function (va) {
          var am = ctrlMgr.map.axes[va.id] || {};
          var row = document.createElement("div");
          row.className = "kz-ctrl-row";
          var lbl = document.createElement("span");
          lbl.innerHTML = "<b>" + va.label + "</b> <span id='kzAxVal_" + va.id + "' style='color:#79c0ff'>0.00</span> <span style='color:#8b949e'>(Ax" + am.gpAxis + ")</span>";
          var mapBtn = document.createElement("button");
          mapBtn.type = "button";
          mapBtn.className = "kz-mbtn";
          mapBtn.textContent = "Map Axis";
          mapBtn.onclick = function () {
            mapBtn.textContent = "Move...";
            mapBtn.classList.add("on");
            ctrlMgr.armLearn("axis", va.id, function (res) {
              document.getElementById("kzConnStatus").textContent = "Mapped " + va.label + " -> " + res.source + " #" + res.index;
              renderControllerMapperRows();
            });
          };
          row.appendChild(lbl);
          row.appendChild(mapBtn);
          host.appendChild(row);
        })(VIRTUAL_AXES[j]);
      }
    }
    renderControllerMapperRows();

    /* Stream controller state at 60 Hz into BOTH Kaizo .js Studio iframe AND Dritch Tracker iframe */
    ctrlMgr.onState(function (st) {
      var anyBtn = false;
      for (var k in st.buttons) {
        if (st.buttons[k]) anyBtn = true;
        var led = document.getElementById("kzLed_" + k);
        if (led) led.className = st.buttons[k] ? "kz-led on" : "kz-led";
      }
      for (var a in st.axes) {
        if (Math.abs(st.axes[a]) > 0.15) anyBtn = true;
        var axLbl = document.getElementById("kzAxVal_" + a);
        if (axLbl) axLbl.textContent = Number(st.axes[a]).toFixed(2);
      }
      var topLed = document.getElementById("kzCtrlLed");
      if (topLed) topLed.className = anyBtn ? "kz-led on" : "kz-led";

      var msg = { type: "kaizo_controller_state", state: st };
      var kzFrame = document.getElementById("kzPreviewFrame");
      if (kzFrame && kzFrame.contentWindow && kzWin.classList.contains("open")) {
        try { kzFrame.contentWindow.postMessage(msg, "*"); } catch (_eP1) {}
      }
      var dtFrame = document.getElementById("dtTrackerFrame");
      if (dtFrame && dtFrame.contentWindow && dtWin.classList.contains("open")) {
        try { dtFrame.contentWindow.postMessage(msg, "*"); } catch (_eP2) {}
      }
    });

    /* 7. Vibe-Coding Action */
    function runVibePrompt() {
      var inp = document.getElementById("kzVibeInput");
      var promptStr = String(inp.value || "").replace(/^\s+|\s+$/g, "");
      if (!promptStr) return;
      if (/^dritch\s*:/i.test(promptStr)) {
        sendCommandToDritchTracker(promptStr.replace(/^dritch\s*:\s*/i, ""));
        return;
      }
      var curCode = document.getElementById("kzCodeEditor").value;
      setStatus("Synthesizing vibe code...");

      function applyGenerated(htmlCode, sourceLabel) {
        var newId = "vibe_" + slugify(promptStr.slice(0, 28));
        var title = "Vibe: " + promptStr.slice(0, 34);
        projects[newId] = { id: newId, title: title, code: htmlCode, builtin: false, modified: true, updatedAt: Date.now() };
        currentId = newId;
        persistLocalProjects();
        refreshSelector();
        runPreview(htmlCode);
        setStatus("Live (" + sourceLabel + ")");
      }

      if (document.getElementById("kzChkUseLiveModel").checked) {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", getBridgeBase() + "/api/chat", true);
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.timeout = 12000;
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) return;
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              var data = JSON.parse(xhr.responseText);
              var htmlOut = extractRunnableHtmlFromModelReply(data && data.answer, promptStr, curCode);
              applyGenerated(htmlOut, "Kaizo ROY3 + Studio");
              return;
            } catch (_eV) {}
          }
          applyGenerated(synthesizeVibeGameHtml(promptStr, curCode), "Offline Kaizo Synth");
        };
        xhr.onerror = function () { applyGenerated(synthesizeVibeGameHtml(promptStr, curCode), "Offline Kaizo Synth"); };
        xhr.ontimeout = function () { applyGenerated(synthesizeVibeGameHtml(promptStr, curCode), "Offline Kaizo Synth"); };
        try {
          xhr.send(JSON.stringify({
            message: "Build a complete self-contained single-file HTML5 canvas/3D game or animation using window.KaizoInput controller axes/buttons for: " + promptStr,
            mode: "paired_islands_1cpu_2gpu",
            maxTokens: 900
          }));
          return;
        } catch (_eSend) {}
      }
      applyGenerated(synthesizeVibeGameHtml(promptStr, curCode), "Instant Kaizo Synth");
    }

    /* 8. Show / Hide / Menu Wiring */
    var dritchLoadedOnce = false;
    var pendingDritchQueue = [];

    function flushDritchQueue() {
      var dtFrame = document.getElementById("dtTrackerFrame");
      if (!dtFrame || !dtFrame.contentWindow || !dritchLoadedOnce) return;
      while (pendingDritchQueue.length > 0) {
        var msg = pendingDritchQueue.shift();
        try { dtFrame.contentWindow.postMessage(msg, "*"); } catch (_eDq) {}
      }
    }

    document.getElementById("dtTrackerFrame").addEventListener("load", function () {
      setTimeout(flushDritchQueue, 120);
    });

    function sendCommandToDritchTracker(payload) {
      toggleDritchTracker(true);
      var msg = (typeof payload === "string")
        ? { type: "dritch_tracker_command", action: "cmd", command: payload }
        : {
            type: "dritch_tracker_command",
            action: payload.action || "cmd",
            command: payload.command,
            x: payload.x,
            y: payload.y
          };
      var dtFrame = document.getElementById("dtTrackerFrame");
      if (dtFrame && dtFrame.contentWindow && dritchLoadedOnce) {
        try { dtFrame.contentWindow.postMessage(msg, "*"); } catch (_ePost) { pendingDritchQueue.push(msg); }
      } else {
        pendingDritchQueue.push(msg);
      }
      setStatus("Sent to Dritch Tracker: " + (msg.command || msg.action));
    }

    /* Relay KaizoDritch messages from running Vibe Games straight into Dritch Tracker! */
    window.addEventListener("message", function (ev) {
      var d = ev && ev.data;
      if (!d || d.type !== "kaizo_to_dritch") return;
      sendCommandToDritchTracker(d);
    });
    function toggleKaizoStudio(forceOpen) {
      var want = forceOpen !== undefined ? forceOpen : !kzWin.classList.contains("open");
      kzWin.classList.toggle("open", want);
      document.getElementById("btnQuickKaizoStudio").classList.toggle("active", want);
      if (want) {
        kzWinCtrl.bringToFront();
        if (!document.getElementById("kzCodeEditor").value) selectProject(currentId);
      }
    }

    function toggleDritchTracker(forceOpen) {
      var want = forceOpen !== undefined ? forceOpen : !dtWin.classList.contains("open");
      dtWin.classList.toggle("open", want);
      document.getElementById("btnTopDritchTracker").classList.toggle("active", want);
      if (want) {
        dtWinCtrl.bringToFront();
        if (!dritchLoadedOnce) {
          document.getElementById("dtTrackerFrame").src = dritchUrl;
          dritchLoadedOnce = true;
        }
      }
    }

    var topDrop = document.getElementById("kzTopStudioDropdown");
    var fileDrop = document.getElementById("kzFileDropdown");
    document.getElementById("btnStudioMenuTrigger").onclick = function (e) {
      e.stopPropagation();
      topDrop.classList.toggle("open");
      fileDrop.classList.remove("open");
    };
    document.getElementById("kzFileMenuBtn").onclick = function (e) {
      e.stopPropagation();
      fileDrop.classList.toggle("open");
      topDrop.classList.remove("open");
    };
    window.addEventListener("click", function () {
      topDrop.classList.remove("open");
      fileDrop.classList.remove("open");
    });

    topDrop.onclick = function (e) {
      var cmd = e.target && e.target.getAttribute("data-cmd");
      if (!cmd) return;
      if (cmd === "toggle_kaizo") toggleKaizoStudio();
      else if (cmd === "new_kaizo") { toggleKaizoStudio(true); document.getElementById("kzVibeInput").focus(); }
      else if (cmd === "open_controllers") { toggleKaizoStudio(true); openSideDrawer("kzCtrlDrawer"); }
      else if (cmd === "toggle_dritch") toggleDritchTracker();
      else if (cmd === "popout_dritch") window.open(dritchUrl, "_blank");
    };

    fileDrop.onclick = function (e) {
      var fcmd = e.target && e.target.getAttribute("data-fcmd");
      if (!fcmd) return;
      if (fcmd === "new") {
        var title = window.prompt("New Game / Animation title:", "My Kaizo Game");
        if (!title) return;
        var nid = slugify(title);
        projects[nid] = { id: nid, title: title, code: STARTER_PROJECTS[0].code, builtin: false, modified: true };
        selectProject(nid);
      } else if (fcmd === "load") loadProjectsFromServer(true);
      else if (fcmd === "save") saveCurrentProject(false);
      else if (fcmd === "save_as") saveCurrentProject(true);
      else if (fcmd === "import_file") document.getElementById("kzHiddenFileInput").click();
      else if (fcmd === "export_html") exportStandaloneHtml();
    };

    document.getElementById("kzHiddenFileInput").onchange = function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var txt = String(reader.result || "");
        var nid = slugify(f.name.replace(/\.[^.]+$/, ""));
        projects[nid] = { id: nid, title: f.name, code: txt, builtin: false, modified: true };
        selectProject(nid);
      };
      reader.readAsText(f);
    };

    document.getElementById("btnQuickKaizoStudio").onclick = function () { toggleKaizoStudio(); };
    document.getElementById("btnTopDritchTracker").onclick = function () { toggleDritchTracker(); };
    document.getElementById("kzBtnOpenDritchFromStudio").onclick = function () { toggleDritchTracker(true); };

    document.getElementById("kzBtnCloseX").onclick = function () { toggleKaizoStudio(false); };
    document.getElementById("kzBtnMax").onclick = function () { kzWinCtrl.toggleMaximize(); };
    document.getElementById("dtBtnCloseX").onclick = function () { toggleDritchTracker(false); };
    document.getElementById("dtBtnMax").onclick = function () { dtWinCtrl.toggleMaximize(); };
    document.getElementById("dtBtnPopout").onclick = function () { window.open(dritchUrl, "_blank"); };

    document.getElementById("kzBtnSave").onclick = function () { saveCurrentProject(false); };
    document.getElementById("kzBtnLoad").onclick = function () { loadProjectsFromServer(true); };
    document.getElementById("kzBtnSaveAs").onclick = function () { saveCurrentProject(true); };
    document.getElementById("kzBtnToggleCode").onclick = function () { openSideDrawer("kzCodeDrawer"); };
    document.getElementById("kzBtnToggleCtrl").onclick = function () { openSideDrawer("kzCtrlDrawer"); };
    document.getElementById("kzBtnToggleSettings").onclick = function () { openSideDrawer("kzSettingsDrawer"); };
    document.getElementById("kzBtnRun").onclick = function () {
      projects[currentId].code = document.getElementById("kzCodeEditor").value;
      runPreview(projects[currentId].code);
    };
    document.getElementById("kzBtnStop").onclick = stopPreview;
    document.getElementById("kzBtnApplyCode").onclick = function () {
      projects[currentId].code = document.getElementById("kzCodeEditor").value;
      runPreview(projects[currentId].code);
    };
    document.getElementById("kzGameSelector").onchange = function () {
      selectProject(this.value);
    };
    document.getElementById("kzAspectSelect").onchange = function () {
      var fr = document.getElementById("kzPreviewFrame");
      fr.className = "kz-game-frame" + (this.value === "16x9" ? " aspect-16x9" : (this.value === "9x16" ? " aspect-9x16" : ""));
    };
    document.getElementById("kzBtnVibeSend").onclick = runVibePrompt;
    document.getElementById("kzBtnSendDritch").onclick = function () {
      var inp = document.getElementById("kzVibeInput");
      var txt = String(inp.value || "").replace(/^\s+|\s+$/g, "").replace(/^dritch\s*:\s*/i, "");
      sendCommandToDritchTracker(txt || "Taiyo on track 1");
    };
    document.getElementById("kzVibeInput").onkeydown = function (e) {
      if (e.key === "Enter" || e.keyCode === 13) { e.preventDefault(); runVibePrompt(); }
    };
    document.getElementById("kzCodeEditor").onkeydown = function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) {
        e.preventDefault();
        projects[currentId].code = this.value;
        runPreview(this.value);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S" || e.keyCode === 83)) {
        e.preventDefault();
        saveCurrentProject(false);
      }
    };

    document.getElementById("kzBtnConnHid").onclick = function () {
      ctrlMgr.connectWebHid(function (err, info) {
        document.getElementById("kzConnStatus").textContent = err ? String(err.message || err) : ("Connected: " + info.label);
      });
    };
    document.getElementById("kzBtnConnSerial").onclick = function () {
      var baud = document.getElementById("kzSerialBaud").value;
      ctrlMgr.connectWebSerial(baud, function (err, info) {
        document.getElementById("kzConnStatus").textContent = err ? String(err.message || err) : ("Connected: " + info.label);
      });
    };
    document.getElementById("kzBtnConnBle").onclick = function () {
      ctrlMgr.connectWebBluetooth(function (err, info) {
        document.getElementById("kzConnStatus").textContent = err ? String(err.message || err) : ("Connected: " + info.label);
      });
    };
    document.getElementById("kzBtnResetCtrlMap").onclick = function () {
      ctrlMgr.resetMap();
      renderControllerMapperRows();
      document.getElementById("kzConnStatus").textContent = "Reset controller bindings to defaults.";
    };
    document.getElementById("kzBtnResetWinGeom").onclick = function () {
      kzWinCtrl.resetGeometry();
    };

    refreshSelector();
    loadProjectsFromServer(false);

    return {
      toggleKaizoStudio: toggleKaizoStudio,
      toggleDritchTracker: toggleDritchTracker,
      sendCommandToDritchTracker: sendCommandToDritchTracker,
      controllerManager: ctrlMgr,
      projects: projects
    };
  }

  return {
    VIRTUAL_BUTTONS: VIRTUAL_BUTTONS,
    VIRTUAL_AXES: VIRTUAL_AXES,
    STARTER_PROJECTS: STARTER_PROJECTS,
    createDefaultControllerMap: createDefaultControllerMap,
    parseSerialControllerLine: parseSerialControllerLine,
    parseHidOrBlePacket: parseHidOrBlePacket,
    buildIframeControllerBridgeScript: buildIframeControllerBridgeScript,
    injectControllerBridgeIntoHtml: injectControllerBridgeIntoHtml,
    synthesizeVibeGameHtml: synthesizeVibeGameHtml,
    extractRunnableHtmlFromModelReply: extractRunnableHtmlFromModelReply,
    KaizoControllerManager: KaizoControllerManager,
    mountKaizoStudioAndDritchGui: mountKaizoStudioAndDritchGui
  };
});
